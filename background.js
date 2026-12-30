importScripts('links.js');

const DEFAULTS = { jobs: [], cooldown: {}, paused: true, limit: 3, folder: '', awake: false, awakeUntil: 0, notify: true, agreed: false, askWindow: null, tally: null, current: null, workerTab: null, workerWindow: null };
const MAX_TRIES = 5;
const MAX_HISTORY = 1000;
let S = null, H = null; // the queue, and the history (newest first)
const ready = (async () => {
  S = { ...DEFAULTS, ...(await chrome.storage.local.get('state')).state };
  // Lists saved by version 1 only had one site.
  for (const j of S.jobs.filter(x => !x.site)) {
    if (S.current === j.id) S.current = `fuckingfast:${j.id}`;
    Object.assign(j, { site: 'fuckingfast', id: `fuckingfast:${j.id}` });
  }
  H = (await chrome.storage.local.get('history')).history || [];
  // Lists from before there was a history.
  const loose = S.jobs.filter(j => !H.some(b => b.id === j.batch));
  if (loose.length) {
    const b = newBatch('', loose.length);
    for (const j of loose) j.batch = b.id;
    for (const j of loose.filter(x => x.status === 'done')) await record(j);
    await chrome.storage.local.set({ state: S, history: H });
  }
})();

const save = () => { badge(); overnight(); return chrome.storage.local.set({ state: S }); };
const job = id => S.jobs.find(j => j.id === id);
// Addresses the helper tab opened, so a file on an unfamiliar server is still recognised.
const opened = new Set(), ads = new Set();
const remember = (set, url) => { set.add(url); if (set.size > 200) set.delete(set.values().next().value); };
function isOurs(d) {
  const urls = [d.finalUrl, d.url].filter(Boolean);
  if (urls.some(isFileUrl)) return true;
  if (urls.some(u => ads.has(u))) return false;
  return urls.some(u => siteOf(u) || opened.has(u)) || !!siteOf(d.referrer || '');
}

function badge() {
  const left = S.jobs.filter(j => !['done', 'failed'].includes(j.status)).length;
  const help = S.jobs.some(j => j.attention || j.held);
  chrome.action.setBadgeText({ text: help ? '!' : left ? String(left) : '' });
  chrome.action.setBadgeBackgroundColor({ color: help ? '#b45309' : '#1f6f54' });
}

// ---- running overnight, and notifications ----
const AWAKE_HOURS = 12, SET_ASIDE_MS = 5 * 60000, ACCEPT_MS = 60000;
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
function notify(id, title, message) {
  if (!S.notify) return;
  // Stays on screen until dismissed, so it is still there in the morning.
  chrome.notifications.create(id, { type: 'basic', iconUrl: 'icons/128.png', title, message, requireInteraction: S.awake })
    .catch(e => console.warn('Fast Queue notification:', e));
}
// Runs on every save: keeps the computer awake while there is work, and says when there is none.
function overnight() {
  const cur = S.current && job(S.current);
  const waiting = S.jobs.some(j => j.status === 'queued');
  const active = S.jobs.some(j => j.status === 'downloading' && !j.held);
  const stuck = !!cur?.attention && !cur.acceptAt && !waiting; // only the person can move this on
  if (S.awake && Date.now() > S.awakeUntil) {
    S.awake = false;
    if (waiting || active || cur) notify('awake', 'Your computer can sleep again', `Fast Queue kept it awake for ${AWAKE_HOURS} hours. Your list is not finished yet.`);
  }
  if (S.awake && !S.paused && (active || ((waiting || cur) && !stuck))) chrome.power.requestKeepAwake('system'); // the screen may still turn off
  else chrome.power.releaseKeepAwake();

  if (waiting || active || cur) { S.tally ||= { done: 0, failed: 0, limits: [] }; return; }
  const t = S.tally, held = S.jobs.filter(j => j.held).length;
  S.tally = null;
  if (!t || !(t.done || t.failed || held)) return;
  notify('finished', 'Your downloads are finished', [`${count(t.done, 'file')} downloaded`, t.failed && `${t.failed} not downloaded`, held && `${held} waiting for you to keep or discard`].filter(Boolean).join(', ') + '.');
}
const startAwake = () => { if (S.awake) S.awakeUntil = Date.now() + AWAKE_HOURS * 3600000; };
async function openQueue() {
  const url = chrome.runtime.getURL('queue.html');
  const [open] = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url, ...['queue', 'history', 'backup'].map(t => `${url}#${t}`)] });
  if (open) {
    await chrome.tabs.update(open.tabId, { active: true });
    await chrome.windows.update(open.windowId, { focused: true });
  } else await chrome.tabs.create({ url });
}
chrome.notifications.onClicked.addListener(id => { chrome.notifications.clear(id); openQueue(); });

// ---- history ----
// Everything added together is one entry: { id, name, auto, at, total, files, dir }.
const saveHistory = () => chrome.storage.local.set({ history: H });
const batchOf = j => H.find(b => b.id === j.batch);
function newBatch(name, total) {
  const b = { id: crypto.randomUUID(), name: String(name || '').trim().slice(0, 120), auto: '', at: Date.now(), total, files: [] };
  H.unshift(b);
  if (H.length > MAX_HISTORY) H = H.filter((x, i) => i < MAX_HISTORY || S.jobs.some(j => j.batch === x.id));
  return b;
}
async function record(j) {
  const b = batchOf(j);
  if (!b || b.files.some(f => f.id === j.id)) return;
  const f = { id: j.id, site: j.site, url: j.url, pick: j.pick, name: j.name, at: Date.now(), size: 0, path: '', downloadId: j.downloadId ?? null, want: [], backup: {} };
  b.files.push(f);
  const [d] = f.downloadId === null ? [] : await chrome.downloads.search({ id: f.downloadId });
  if (d) Object.assign(f, { name: d.filename.split(/[\\/]/).pop() || f.name, size: Math.max(d.fileSize, d.bytesReceived, 0), path: d.filename });
  const { backup } = await chrome.storage.local.get('backup');
  if (d && backup?.auto) f.want = Object.keys(backup.dests || {});
}
async function completed(j) {
  finish(j, 'done');
  await record(j);
  await saveHistory();
}
// A file taken off the list no longer counts towards its entry.
function forget(j) {
  const b = batchOf(j);
  if (!b || b.files.some(f => f.id === j.id)) return;
  b.total = Math.max(b.files.length, b.total - 1);
  if (!b.total) H = H.filter(x => x !== b);
}

// ---- queue ----
let pumping = false, again = false;
async function pump() {
  if (pumping) { again = true; return; }
  pumping = true;
  try {
    do { again = false; await step(); } while (again);
  } finally { pumping = false; }
}

async function step() {
  if (S.current) return;
  // Leaving these pages would cut the file off.
  if (S.jobs.some(j => j.status === 'downloading' && SITES[j.site].stay)) return;
  const queued = S.jobs.filter(j => j.status === 'queued');
  if (!queued.length) return closeWorker();
  // Files that tie up the helper tab go after the others, so those can download alongside.
  const open = queued.filter(j => !(S.cooldown[j.site] > Date.now()));
  const next = open.find(j => !SITES[j.site].stay) || open[0];
  const active = S.jobs.filter(j => j.status === 'downloading' && !j.held).length;
  if (!next || S.paused || active >= S.limit) return parkWorker();
  S.current = next.id;
  Object.assign(next, { status: 'opening', note: '', attention: false, since: Date.now(), asked: false, helpSince: 0, terms: false, accept: false, acceptAt: 0 });
  await save();
  await openWorker(next.url);
}

// Chrome blocks tabs opened by a scripted click, and some sites open the file that way.
// Allowed only for the site in use, and undone when the queue stops. Ad tabs are still closed.
async function allowPopups(site) {
  await chrome.contentSettings.popups.clear({});
  if (site) await chrome.contentSettings.popups.set({ primaryPattern: `https://*.${SITES[site].host}/*`, setting: 'allow' });
}

async function openWorker(url) {
  await allowPopups(siteOf(url));
  if (S.workerTab !== null) {
    try {
      // Through about:blank, so a retry of the same #link is a real reload.
      await chrome.tabs.update(S.workerTab, { url: 'about:blank' });
      await chrome.tabs.update(S.workerTab, { url, active: true });
      return;
    } catch { S.workerTab = S.workerWindow = null; }
  }
  const w = await chrome.windows.create({ url: 'about:blank', focused: false, width: 560, height: 680 });
  S.workerWindow = w.id;
  S.workerTab = w.tabs[0].id;
  await save();
  await chrome.tabs.update(S.workerTab, { url });
}
async function parkWorker() {
  await allowPopups(null);
  if (S.workerTab !== null) await chrome.tabs.update(S.workerTab, { url: 'about:blank' }).catch(() => {});
}
async function closeWorker() {
  await allowPopups(null);
  const tab = S.workerTab;
  if (tab === null) return;
  S.workerTab = S.workerWindow = null;
  await save();
  await chrome.tabs.remove(tab).catch(() => {});
}

function finish(j, status, note = '') {
  Object.assign(j, { status, note, attention: false, held: false });
  if (S.tally && (status === 'done' || status === 'failed')) S.tally[status]++;
  if (S.current === j.id) S.current = null;
}
async function retry(j, reason) {
  j.tries = (j.tries || 0) + 1;
  if (j.tries >= MAX_TRIES) {
    finish(j, 'failed', reason);
    await save();
    return pump();
  }
  j.note = `${reason}. Trying again`;
  await save();
  setTimeout(() => { if (S.current === j.id) openWorker(j.url); }, 2000 * j.tries);
}
// The site asked for a break. Its other files wait too, while other sites carry on.
async function limited(j, seconds) {
  const wait = Math.min(6 * 3600, Math.max(60, Number(seconds) || 900));
  const until = Date.now() + wait * 1000;
  S.cooldown[j.site] = until;
  const text = `${SITES[j.site].label} limit reached. Trying again at ${clock(until)}`;
  finish(j, 'queued', text);
  // Once per site per run, or an hourly retry would send one all night.
  if (S.tally && !S.tally.limits.includes(j.site)) {
    S.tally.limits.push(j.site);
    notify(`limit-${j.site}`, `${SITES[j.site].label} limit reached`, `Trying again at ${clock(until)}, and after that until it works. Your other sites carry on.`);
  }
  await save();
  pump();
}
// A link that turned out to hold several files becomes one entry per file.
async function expand(j, files, title) {
  const kids = files.slice(0, 500).map(f => ({ id: `${j.site}:${f.id}`, site: j.site, name: f.name || '', url: f.url, pick: f.pick, from: j.id, batch: j.batch, status: 'queued', note: '' }))
    .filter((k, i, all) => siteOf(k.url) === j.site && !job(k.id) && all.findIndex(x => x.id === k.id) === i);
  S.jobs.splice(S.jobs.indexOf(j), 1, ...kids);
  S.current = null;
  const b = batchOf(j);
  if (b) {
    if (b.total === 1) b.auto = String(title || '').trim().slice(0, 120);
    b.total += kids.length - 1;
    if (!b.total) H = H.filter(x => x !== b);
    await saveHistory();
  }
  await save();
  pump();
}
async function attention(j, reason) {
  Object.assign(j, { attention: true, note: reason, helpSince: j.helpSince || Date.now() });
  if (!j.asked) {
    j.asked = true;
    notify('help', 'A download needs you', `${j.name || SITES[j.site].label}: ${reason}`);
    await save();
    await popup();
  }
  await save();
}
// A small window in front of the others that says what is needed. It closes itself.
async function popup() {
  if (S.askWindow !== null && await chrome.windows.update(S.askWindow, { focused: true, drawAttention: true }).catch(() => null)) return;
  const w = await chrome.windows.create({ url: 'ask.html', type: 'popup', focused: true, width: 480, height: 420 });
  S.askWindow = w.id;
}

// ---- ad tabs opened by the helper tab ----
const blankPopups = new Set();
async function judge(tabId, url) {
  if (tabId === S.workerTab) return;
  if (!url || url === 'about:blank') {
    if (!blankPopups.has(tabId)) {
      blankPopups.add(tabId);
      setTimeout(() => { if (blankPopups.delete(tabId)) chrome.tabs.remove(tabId).catch(() => {}); }, 5000);
    }
    return;
  }
  blankPopups.delete(tabId);
  if (isFileUrl(url)) return; // the real file; Chrome closes this tab itself
  remember(ads, url);
  await chrome.tabs.remove(tabId).catch(() => {});
}
chrome.webNavigation.onCreatedNavigationTarget.addListener(async d => {
  await ready;
  if (S.workerTab !== null && d.sourceTabId === S.workerTab) judge(d.tabId, d.url);
});
chrome.tabs.onCreated.addListener(async t => {
  await ready;
  if (S.workerTab !== null && t.openerTabId === S.workerTab) judge(t.id, t.pendingUrl || t.url);
});
chrome.webNavigation.onBeforeNavigate.addListener(async d => {
  if (d.frameId !== 0) return;
  await ready;
  if (blankPopups.has(d.tabId)) return judge(d.tabId, d.url);
  if (d.tabId === S.workerTab && /^https?:/.test(d.url)) remember(opened, d.url);
});
// Some ads replace the page itself instead of opening a tab. A file never gets this far:
// it becomes a download before the page changes.
chrome.webNavigation.onCommitted.addListener(async d => {
  if (d.frameId !== 0 || !/^https?:/.test(d.url)) return;
  await ready;
  const j = S.current && job(S.current);
  if (j && d.tabId === S.workerTab && siteOf(d.url) !== j.site) retry(j, 'An ad replaced the page');
});
chrome.webNavigation.onErrorOccurred.addListener(async d => {
  if (d.frameId !== 0 || d.error === 'net::ERR_ABORTED') return;
  await ready;
  if (d.tabId === S.workerTab && S.current && siteOf(d.url)) retry(job(S.current), 'Page did not load');
});
chrome.tabs.onRemoved.addListener(async id => {
  await ready;
  blankPopups.delete(id);
  if (id !== S.workerTab) return;
  S.workerTab = S.workerWindow = null;
  allowPopups(null);
  const j = S.current && job(S.current);
  if (j) {
    finish(j, 'queued', 'Helper window was closed');
    S.paused = true;
  }
  await save();
});

// ---- downloads ----
// Chrome holds some file types until the person chooses Keep. That choice stays theirs,
// so the file is flagged and stops counting towards the limit.
const HELD = new Set(['file', 'url', 'content', 'uncommon', 'host', 'unwanted']);
function flagHeld(j, danger) {
  if (HELD.has(danger) && !j.held) notify('help', 'Keep this file?', `Chrome is asking about ${j.name || 'a download'}. Only keep files you trust.`);
  j.held = HELD.has(danger);
  j.note = j.held ? 'Chrome is asking whether to keep this file. Open your downloads (Ctrl+J)' : '';
}
chrome.downloads.onCreated.addListener(async d => {
  await ready;
  if (!S.current || !isOurs(d)) return;
  const j = job(S.current);
  Object.assign(j, { downloadId: d.id, resumes: 0 });
  finish(j, 'downloading');
  flagHeld(j, d.danger);
  await save();
  pump();
});
chrome.downloads.onDeterminingFilename.addListener((d, suggest) => {
  if (!isOurs(d)) return;
  ready.then(() => {
    const mine = S.jobs.some(j => j.downloadId === d.id);
    if (S.folder && mine) suggest({ filename: `${S.folder}/${d.filename}`, conflictAction: 'uniquify' });
    else suggest();
  });
  return true;
});
chrome.downloads.onChanged.addListener(async c => {
  await ready;
  const j = S.jobs.find(x => x.downloadId === c.id);
  if (!j) return;
  if (c.filename?.current) j.name = c.filename.current.split(/[\\/]/).pop();
  if (c.danger) flagHeld(j, c.danger.current);
  if (c.state?.current === 'complete') await completed(j);
  else if (c.state?.current === 'interrupted') await interrupted(j);
  else if (c.state?.current === 'in_progress') Object.assign(j, { status: 'downloading', note: '' });
  await save();
  pump();
});
async function interrupted(j) {
  const [d] = await chrome.downloads.search({ id: j.downloadId });
  if (!d || d.error === 'USER_CANCELED') return finish(j, 'failed', 'Cancelled');
  if (d.canResume && (j.resumes || 0) < 3) {
    j.resumes = (j.resumes || 0) + 1;
    j.note = 'Connection dropped. Resuming';
    try { await chrome.downloads.resume(j.downloadId); return; } catch { /* fall through */ }
  }
  j.tries = (j.tries || 0) + 1;
  if (j.tries >= MAX_TRIES || /^FILE_/.test(d.error || '')) return finish(j, 'failed', `Download stopped (${d.error || 'unknown'})`);
  Object.assign(j, { downloadId: null });
  finish(j, 'queued', 'Getting a new link');
}

// After a browser restart, or if an event was missed.
async function reconcile(restarted) {
  await ready;
  if (restarted) {
    await allowPopups(null);
    S.workerTab = S.workerWindow = null;
    if (S.current && job(S.current)) finish(job(S.current), 'queued');
    S.current = null;
  }
  for (const j of S.jobs.filter(x => x.status === 'downloading')) {
    const [d] = await chrome.downloads.search({ id: j.downloadId });
    if (d?.state === 'complete') await completed(j);
    else if (!d || d.state === 'interrupted') await interrupted(j);
  }
  const cur = S.current && job(S.current);
  if (cur && !cur.attention && Date.now() - cur.since > 120000) await attention(cur, 'Taking a while. Check the page');
  // Overnight, one file that needs the person must not hold up the rest.
  if (S.awake && cur?.attention && Date.now() - cur.helpSince > SET_ASIDE_MS && S.jobs.some(j => j.status === 'queued' && !(S.cooldown[j.site] > Date.now()))) {
    finish(cur, 'failed', `Needs you: ${cur.note}`);
  }
  await save();
  pump();
}
chrome.runtime.onStartup.addListener(() => reconcile(true));
chrome.runtime.onInstalled.addListener(() => {
  // Without this Chrome stops at the second file to ask about multiple downloads.
  for (const { host } of Object.values(SITES)) {
    chrome.contentSettings.automaticDownloads.set({ primaryPattern: `https://*.${host}/*`, setting: 'allow' });
  }
  chrome.alarms.create('check', { periodInMinutes: 0.5 });
  reconcile(true);
});
chrome.alarms.onAlarm.addListener(() => reconcile(false));

// ---- messages ----
const cleanFolder = f => f.split(/[\\/]+/).map(p => p.replace(/[<>:"|?*\x00-\x1f~]/g, '').replace(/^[.\s]+|[.\s]+$/g, '')).filter(Boolean).join('/');

async function handle(m, sender) {
  await ready;
  if (m.type.startsWith('page-')) {
    const j = S.current && job(S.current);
    const work = !!j && sender.tab?.id === S.workerTab && siteOf(sender.url || '') === j.site;
    if (work && m.type === 'page-ready') { j.attention = false; j.note = 'Waiting for the page'; await save(); }
    if (work && m.type === 'page-click') { j.note = 'Pressing Download'; await save(); }
    if (work && m.type === 'page-attention') await attention(j, m.reason);
    if (work && m.type === 'page-terms') {
      if (!j.terms) {
        j.terms = true;
        // Only with the person's agreement given beforehand in the settings.
        j.acceptAt = S.agreed ? Date.now() + ACCEPT_MS : 0;
        await attention(j, `${SITES[j.site].label} asks you to accept its terms`);
      }
      if (j.accept || (S.agreed && j.acceptAt && Date.now() >= j.acceptAt)) {
        Object.assign(j, { attention: false, terms: false, accept: false, acceptAt: 0, asked: false, note: 'Terms accepted' });
        await save();
        return { work, accept: true };
      }
    }
    if (work && m.type === 'page-retry') await retry(j, m.reason);
    if (work && m.type === 'page-dead') { finish(j, 'failed', m.reason); await save(); pump(); }
    if (work && m.type === 'page-open' && siteOf(m.url) === j.site && isFileUrl(m.url)) await chrome.tabs.update(S.workerTab, { url: m.url });
    if (work && m.type === 'page-progress') {
      Object.assign(j, { attention: false, since: Date.now(), note: m.part ? `Preparing the file: ${Math.round(m.part)}%` : 'Preparing the file' });
      if (m.name && !j.name) j.name = String(m.name).slice(0, 255);
      await save();
    }
    if (work && m.type === 'page-saved') {
      if (m.name) j.name = String(m.name).slice(0, 255);
      j.downloadId = null;
      await completed(j);
      await save(); pump();
    }
    if (work && m.type === 'page-limit') await limited(j, m.seconds);
    if (work && m.type === 'page-folder') await expand(j, m.files, m.title);
    return { work, pick: work ? j.pick : undefined };
  }
  if (sender.tab && !sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  const j = m.id && job(m.id);
  switch (m.type) {
    case 'add': {
      // "Download again" replaces finished entries instead of skipping them.
      if (m.again) S.jobs = S.jobs.filter(j => !(['done', 'failed'].includes(j.status) && m.links.some(l => l.id === j.id)));
      const fresh = m.links.filter(l => !S.jobs.some(j => j.id === l.id || j.from === l.id));
      if (fresh.length) {
        const b = newBatch(m.name, fresh.length);
        S.jobs.push(...fresh.map(l => ({ ...l, batch: b.id, status: 'queued', note: '' })));
        await saveHistory();
      }
      S.paused = false;
      startAwake();
      await save(); pump();
      return { added: fresh.length, skipped: m.links.length - fresh.length };
    }
    case 'settings':
      S.limit = Math.min(10, Math.max(1, Number(m.limit) || 3));
      S.folder = cleanFolder(m.folder || '');
      S.notify = m.notify !== false;
      S.agreed = !!m.agreed;
      if (!S.agreed) for (const x of S.jobs) x.acceptAt = 0;
      if (!!m.awake !== S.awake) { S.awake = !!m.awake; startAwake(); }
      break;
    case 'accept': if (j && j.terms) j.accept = true; break;
    case 'hold': if (j) j.acceptAt = 0; break;
    case 'skip': if (j && j.id === S.current) finish(j, 'failed', 'Skipped'); break;
    case 'pause': S.paused = !S.paused; startAwake(); break;
    case 'show': if (S.workerWindow !== null) await chrome.windows.update(S.workerWindow, { focused: true }).catch(() => {}); break;
    case 'retry':
      for (const x of j ? [j] : S.jobs.filter(x => x.status === 'failed')) Object.assign(x, { status: 'queued', note: '', tries: 0, downloadId: null });
      S.cooldown = {};
      S.paused = false;
      startAwake();
      break;
    case 'remove':
      if (!j) break;
      if (j.status === 'downloading') await chrome.downloads.cancel(j.downloadId).catch(() => {});
      if (S.current === j.id) S.current = null;
      S.jobs = S.jobs.filter(x => x !== j);
      forget(j);
      await saveHistory();
      break;
    case 'history-rename': {
      const b = H.find(x => x.id === m.batch);
      if (b) b.name = String(m.name || '').trim().slice(0, 120);
      await saveHistory();
      break;
    }
    // Entries that are still downloading stay, so their files have somewhere to go.
    case 'history-remove':
      H = H.filter(b => (m.batch && b.id !== m.batch) || S.jobs.some(j => j.batch === b.id && !['done', 'failed'].includes(j.status)));
      S.jobs = S.jobs.filter(j => H.some(b => b.id === j.batch));
      await saveHistory();
      break;
    case 'backup-want': {
      const { backup } = await chrome.storage.local.get('backup');
      for (const f of H.find(b => b.id === m.batch)?.files || []) {
        f.want = Object.keys(backup?.dests || {});
        for (const k of f.want) if (f.backup[k]?.ok === false) delete f.backup[k];
      }
      await saveHistory();
      break;
    }
    case 'backup-result': {
      const b = H.find(x => x.id === m.batch), f = b?.files.find(x => x.id === m.file);
      if (!f) break;
      f.backup[m.dest] = { ok: m.ok, note: m.note || '', at: Date.now() };
      if (m.dir) b.dir = m.dir;
      await saveHistory();
      break;
    }
    case 'clear-done': S.jobs = S.jobs.filter(x => x.status !== 'done'); break;
  }
  await save();
  pump();
  return {};
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  handle(m, sender).then(reply, e => { console.error(e); reply(null); });
  return true;
});

chrome.action.onClicked.addListener(openQueue);
