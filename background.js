const DEFAULTS = { jobs: [], paused: true, limit: 3, folder: '', current: null, workerTab: null, workerWindow: null };
const MAX_TRIES = 5;
let S = null;
const ready = (async () => {
  S = { ...DEFAULTS, ...(await chrome.storage.local.get('state')).state };
})();

const save = () => { badge(); return chrome.storage.local.set({ state: S }); };
const job = id => S.jobs.find(j => j.id === id);
const isHost = h => h === 'fuckingfast.co' || h.endsWith('.fuckingfast.co');
const parse = u => { try { return new URL(u); } catch { return null; } };
const onSite = u => { const p = parse(u); return !!p && isHost(p.hostname); };
const isFileUrl = u => onSite(u) && parse(u).pathname.startsWith('/dl/');
const isOurs = d => [d.finalUrl, d.url].some(isFileUrl) || onSite(d.referrer || '');

function badge() {
  const left = S.jobs.filter(j => !['done', 'failed'].includes(j.status)).length;
  const help = S.jobs.some(j => j.attention);
  chrome.action.setBadgeText({ text: help ? '!' : left ? String(left) : '' });
  chrome.action.setBadgeBackgroundColor({ color: help ? '#b45309' : '#1f6f54' });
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
  const next = S.jobs.find(j => j.status === 'queued');
  if (!next) return closeWorker();
  const active = S.jobs.filter(j => j.status === 'downloading').length;
  if (S.paused || active >= S.limit) return parkWorker();
  S.current = next.id;
  Object.assign(next, { status: 'opening', note: '', attention: false, since: Date.now(), asked: false });
  await save();
  await openWorker(next.url);
}

async function openWorker(url) {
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
  if (S.workerTab !== null) await chrome.tabs.update(S.workerTab, { url: 'about:blank' }).catch(() => {});
}
async function closeWorker() {
  const tab = S.workerTab;
  if (tab === null) return;
  S.workerTab = S.workerWindow = null;
  await save();
  await chrome.tabs.remove(tab).catch(() => {});
}

function finish(j, status, note = '') {
  Object.assign(j, { status, note, attention: false });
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
async function attention(j, reason) {
  Object.assign(j, { attention: true, note: reason });
  if (!j.asked) {
    j.asked = true;
    if (S.workerWindow !== null) chrome.windows.update(S.workerWindow, { focused: true }).catch(() => {});
  }
  await save();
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
  // Some ads replace the page itself instead of opening a tab.
  if (d.tabId === S.workerTab && S.current && /^https?:/.test(d.url) && !onSite(d.url)) {
    retry(job(S.current), 'An ad replaced the page');
  }
});
chrome.webNavigation.onErrorOccurred.addListener(async d => {
  if (d.frameId !== 0 || d.error === 'net::ERR_ABORTED') return;
  await ready;
  if (d.tabId === S.workerTab && S.current && onSite(d.url)) retry(job(S.current), 'Page did not load');
});
chrome.tabs.onRemoved.addListener(async id => {
  await ready;
  blankPopups.delete(id);
  if (id !== S.workerTab) return;
  S.workerTab = S.workerWindow = null;
  const j = S.current && job(S.current);
  if (j) {
    finish(j, 'queued', 'Helper window was closed');
    S.paused = true;
  }
  await save();
});

// ---- downloads ----
chrome.downloads.onCreated.addListener(async d => {
  await ready;
  if (!S.current || !isOurs(d)) return;
  const j = job(S.current);
  Object.assign(j, { downloadId: d.id, resumes: 0 });
  finish(j, 'downloading');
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
  if (c.state?.current === 'complete') finish(j, 'done');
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
    S.workerTab = S.workerWindow = null;
    if (S.current && job(S.current)) finish(job(S.current), 'queued');
    S.current = null;
  }
  for (const j of S.jobs.filter(x => x.status === 'downloading')) {
    const [d] = await chrome.downloads.search({ id: j.downloadId });
    if (d?.state === 'complete') finish(j, 'done');
    else if (!d || d.state === 'interrupted') await interrupted(j);
  }
  const cur = S.current && job(S.current);
  if (cur && !cur.attention && Date.now() - cur.since > 90000) await attention(cur, 'Taking a while. Check the page');
  await save();
  pump();
}
chrome.runtime.onStartup.addListener(() => reconcile(true));
chrome.runtime.onInstalled.addListener(() => {
  // Without this Chrome stops at the second file to ask about multiple downloads.
  for (const primaryPattern of ['https://fuckingfast.co/*', 'https://*.fuckingfast.co/*']) {
    chrome.contentSettings.automaticDownloads.set({ primaryPattern, setting: 'allow' });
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
    const work = !!j && sender.tab?.id === S.workerTab;
    if (work && m.type === 'page-ready') { j.attention = false; j.note = 'Waiting for the page'; await save(); }
    if (work && m.type === 'page-click') { j.note = 'Pressing Download'; await save(); }
    if (work && m.type === 'page-attention') await attention(j, m.reason);
    if (work && m.type === 'page-retry') await retry(j, m.reason);
    if (work && m.type === 'page-dead') { finish(j, 'failed', m.reason); await save(); pump(); }
    return { work };
  }
  if (sender.tab && !sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  const j = m.id && job(m.id);
  switch (m.type) {
    case 'add': {
      const fresh = m.links.filter(l => !job(l.id));
      S.jobs.push(...fresh.map(l => ({ ...l, status: 'queued', note: '' })));
      S.paused = false;
      await save(); pump();
      return { added: fresh.length, skipped: m.links.length - fresh.length };
    }
    case 'settings':
      S.limit = Math.min(10, Math.max(1, Number(m.limit) || 3));
      S.folder = cleanFolder(m.folder || '');
      break;
    case 'pause': S.paused = !S.paused; break;
    case 'show': if (S.workerWindow !== null) await chrome.windows.update(S.workerWindow, { focused: true }).catch(() => {}); break;
    case 'retry':
      for (const x of j ? [j] : S.jobs.filter(x => x.status === 'failed')) Object.assign(x, { status: 'queued', note: '', tries: 0, downloadId: null });
      S.paused = false;
      break;
    case 'remove':
      if (!j) break;
      if (j.status === 'downloading') await chrome.downloads.cancel(j.downloadId).catch(() => {});
      if (S.current === j.id) S.current = null;
      S.jobs = S.jobs.filter(x => x !== j);
      break;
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

chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('queue.html');
  const [open] = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] });
  if (open) {
    await chrome.tabs.update(open.tabId, { active: true });
    await chrome.windows.update(open.windowId, { focused: true });
  } else chrome.tabs.create({ url });
});
