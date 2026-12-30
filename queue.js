const $ = id => document.getElementById(id);
const send = m => chrome.runtime.sendMessage(m);
const LABEL = { queued: 'Waiting', opening: 'Opening page', downloading: 'Downloading', done: 'Done', failed: 'Failed' };
const size = b => { const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (b >= 1000 && i < 4) { b /= 1000; i++; } return `${b.toFixed(i > 1 ? 1 : 0)} ${u[i]}`; };
$('sites').textContent = 'Works with ' + new Intl.ListFormat('en').format(Object.values(SITES).map(s => s.label)) + '.';
const rows = new Map(), samples = new Map();
let state = { jobs: [] }, history = [], backup = { auto: false, dests: {} };

// Copying links from a web page keeps their addresses only in the HTML flavour.
$('input').addEventListener('paste', e => {
  const text = e.clipboardData.getData('text/plain');
  const html = e.clipboardData.getData('text/html');
  if (!html || parseLinks(text).length) return;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const found = parseLinks([...doc.querySelectorAll('a[href]')].map(a => a.getAttribute('href')).join('\n'));
  if (!found.length) return;
  e.preventDefault();
  $('input').setRangeText(found.map(l => l.url).join('\n') + '\n', $('input').selectionStart, $('input').selectionEnd, 'end');
  count();
});
function count() {
  const n = parseLinks($('input').value).length;
  $('msg').textContent = $('input').value.trim() ? `${n} link${n === 1 ? '' : 's'} found` : '';
  $('add').disabled = !n;
}
$('input').addEventListener('input', count);
count();

const settings = () => send({ type: 'settings', limit: $('limit').value, folder: $('folder').value, awake: $('awake').checked, notify: $('notify').checked, agreed: $('agreed').checked });
$('limit').onchange = $('folder').onchange = $('awake').onchange = $('notify').onchange = $('agreed').onchange = settings;
$('add').onclick = async () => {
  await settings();
  const r = await send({ type: 'add', links: parseLinks($('input').value), name: $('name').value });
  if (!r) { $('msg').textContent = 'Could not add the links. Reload this page and try again.'; return; }
  $('input').value = $('name').value = '';
  count();
  $('msg').textContent = `Added ${r.added}` + (r.skipped ? `, skipped ${r.skipped} already in the list` : '');
};
$('pause').onclick = () => send({ type: 'pause' });
$('retry').onclick = () => send({ type: 'retry' });
$('clear').onclick = () => send({ type: 'clear-done' });
$('show').onclick = () => send({ type: 'show' });

function makeRow(j) {
  const li = document.createElement('li');
  li.innerHTML = '<a class="name" target="_blank" rel="noopener"></a><span class="acts"><button>Retry</button><button>Remove</button></span><span class="state"></span><progress max="1" hidden></progress>';
  const [again, remove] = li.querySelectorAll('button');
  again.onclick = () => send({ type: 'retry', id: j.id });
  remove.onclick = () => send({ type: 'remove', id: j.id });
  return li;
}
async function render() {
  const jobs = state.jobs;
  const live = new Map((await Promise.all(jobs.filter(j => j.status === 'downloading' && j.downloadId != null)
    .map(j => chrome.downloads.search({ id: j.downloadId })))).flat().map(d => [d.id, d]));
  const named = new Map(history.filter(b => b.name).map(b => [b.id, b.name]));
  for (const [id, li] of rows) if (!jobs.some(j => j.id === id)) { li.remove(); rows.delete(id); }
  for (const j of jobs) {
    let li = rows.get(j.id);
    if (!li) { rows.set(j.id, li = makeRow(j)); $('list').append(li); }
    li.className = `${j.status}${j.attention || j.held ? ' help' : ''}`;
    const a = li.querySelector('.name');
    a.textContent = j.name || j.id;
    a.href = j.url;
    let text = j.note ? (j.status === 'failed' ? `Failed: ${j.note}` : j.note) : LABEL[j.status];
    const bar = li.querySelector('progress'), d = live.get(j.downloadId);
    bar.hidden = !d;
    if (d) {
      const now = Date.now(), old = samples.get(d.id);
      let speed = old?.speed || 0;
      if (!old || now - old.t > 900) {
        if (old) speed = Math.max(0, (d.bytesReceived - old.b) / ((now - old.t) / 1000));
        samples.set(d.id, { t: now, b: d.bytesReceived, speed });
      }
      if (!j.held) text = d.paused ? 'Paused in Chrome' : [`${size(d.bytesReceived)}${d.totalBytes > 0 ? ` of ${size(d.totalBytes)}` : ''}`, speed ? `${size(speed)}/s` : ''].filter(Boolean).join(', ');
      if (d.totalBytes > 0) bar.value = d.bytesReceived / d.totalBytes; else bar.removeAttribute('value');
    }
    li.querySelector('.state').textContent = `${named.has(j.batch) ? named.get(j.batch) + ' · ' : ''}${SITES[j.site]?.label || 'FuckingFast'}: ${text}`;
    li.querySelector('button').hidden = j.status !== 'failed';
  }
  const n = s => jobs.filter(j => j.status === s).length;
  $('queue').hidden = !jobs.length;
  $('sum').textContent = `${n('done')} of ${jobs.length} done` + (n('failed') ? `, ${n('failed')} failed` : '');
  $('pause').textContent = state.paused ? 'Resume queue' : 'Pause queue';
  $('pause').hidden = !n('queued') && !n('opening');
  $('retry').hidden = !n('failed');
  $('clear').hidden = !n('done');
  $('awake').checked = !!state.awake;
  $('awakenote').hidden = !state.awake;
  const until = new Date(state.awakeUntil || 0).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  $('awakenote').textContent = `Your computer stays awake while there are files left, until ${until} at the latest. Keep it plugged in, with the lid open and Chrome running. The screen can turn off. A file that needs you is set aside so the rest can carry on.`;
  const help = jobs.find(j => j.attention);
  $('help').hidden = !help;
  if (help) $('helptext').textContent = `${help.name || help.id}: ${help.note}`;
}

// ---- tabs ----
const TABS = ['queue', 'history', 'backup'];
function openTab(name) {
  for (const t of TABS) {
    $(`view-${t}`).hidden = t !== name;
    $(`tab-${t}`).setAttribute('aria-selected', t === name);
    $(`tab-${t}`).tabIndex = t === name ? 0 : -1;
  }
  window.history.replaceState(null, '', `#${name}`);
}
TABS.forEach((t, i) => {
  $(`tab-${t}`).onclick = () => openTab(t);
  $(`tab-${t}`).onkeydown = e => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const to = TABS[(i + step + TABS.length) % TABS.length];
    openTab(to);
    $(`tab-${to}`).focus();
  };
});
openTab(TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'queue');

// ---- history ----
// The name given, or the folder's title, or whatever the file names have in common.
function nameOf(b) {
  if (b.name || b.auto) return b.name || b.auto;
  const names = [...b.files, ...state.jobs.filter(j => j.batch === b.id && !b.files.some(f => f.id === j.id))].map(f => f.name).filter(Boolean);
  if (!names.length) return 'Untitled download';
  if (names.length === 1) return b.total > 1 ? `${names[0]} and ${b.total - 1} more` : names[0];
  let same = names[0];
  for (const n of names) while (!n.startsWith(same)) same = same.slice(0, -1);
  same = same.replace(/[\s._([-]*(part|pt|disc|cd|vol)?[\s._([-]*0*$/i, '');
  return same.length >= 4 ? same : `${names[0]} and ${b.total - 1} more`;
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const button = (text, click) => { const b = el('button', '', text); b.onclick = click; return b; };
function backupText(files) {
  const bits = [];
  for (const [k, { label }] of Object.entries(DESTS)) {
    const want = files.filter(f => f.want?.includes(k) || f.backup?.[k]);
    if (!want.length) continue;
    const ok = want.filter(f => f.backup[k]?.ok).length, bad = want.filter(f => f.backup[k]?.ok === false);
    bits.push(ok === files.length ? `Copied to ${label}` : bad.length ? `${label}: ${files.length === 1 ? bad[0].backup[k].note : `${bad.length} not copied`}` : `${label}: ${ok} of ${files.length} copied`);
  }
  return bits.join(' · ');
}
let editing = null;
const expanded = new Set();
function renderHistory() {
  if (editing) return; // don't pull the box away while someone is typing
  const q = $('find').value.trim().toLowerCase();
  const all = history.filter(b => b.files.length || state.jobs.some(j => j.batch === b.id && !['done', 'failed'].includes(j.status)));
  const shown = all.filter(b => !q || [nameOf(b), ...b.files.map(f => f.name)].some(n => n.toLowerCase().includes(q)));
  $('history').replaceChildren(...shown.map(historyRow));
  $('history').hidden = !shown.length;
  $('nohistory').textContent = shown.length ? '' : all.length ? 'Nothing matches your search.' : 'Your finished downloads will show up here.';
  $('wipe').hidden = !all.length;
}
function historyRow(b) {
  const li = el('li'), top = el('div', 'top'), info = el('div'), title = el('div', 'title', nameOf(b));
  const bytes = b.files.reduce((n, f) => n + f.size, 0);
  const sites = [...new Set(b.files.map(f => SITES[f.site]?.label))].filter(Boolean).join(', ');
  const when = new Date(b.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const files = b.files.length < b.total ? `${b.files.length} of ${plural(b.total, 'file')}` : plural(b.total, 'file');
  info.append(title, el('div', 'meta', [when, files, bytes ? size(bytes) : '', sites].filter(Boolean).join(' · ')));
  const text = backupText(b.files);
  if (text) info.append(el('div', `meta ${b.files.some(f => Object.values(f.backup).some(x => !x.ok)) ? 'bad' : 'ok'}`, text));
  const acts = el('div', 'small');
  const waiting = pendingBackups([b], backup.dests).length;
  if (b.files.length && Object.keys(backup.dests).some(k => b.files.some(f => !f.backup[k]?.ok))) {
    const go = button(waiting ? 'Waiting to copy' : 'Back up', async () => { await send({ type: 'backup-want', batch: b.id }); });
    go.disabled = !!waiting;
    acts.append(go);
  }
  acts.append(button('Rename', () => rename(b, title)));
  if (b.files.length) acts.append(button('Download again', async () => {
    const r = await send({ type: 'add', again: true, name: b.name || b.auto, links: b.files.map(({ id, site, url, name, pick }) => ({ id, site, url, name, pick })) });
    openTab('queue');
    $('msg').textContent = r ? `Added ${r.added}` : 'Could not add the links. Reload this page and try again.';
  }));
  acts.append(button('Remove', () => send({ type: 'history-remove', batch: b.id })));
  top.append(info, acts);
  li.append(top);
  if (b.files.length) {
    const d = el('details'), ul = el('ul');
    d.open = expanded.has(b.id);
    d.ontoggle = () => d.open ? expanded.add(b.id) : expanded.delete(b.id);
    d.append(el('summary', '', b.total > 1 ? 'Show files' : 'Show file'), ul);
    for (const f of b.files) {
      const row = el('li'), name = el('span', '', f.name), note = backupText([f]);
      name.append(el('div', 'meta', [f.size ? size(f.size) : '', SITES[f.site]?.label, note].filter(Boolean).join(' · ')));
      row.append(name);
      if (f.downloadId !== null) {
        const show = button('Show in folder', async () => {
          const [x] = await chrome.downloads.search({ id: f.downloadId });
          if (x?.exists && x.filename === f.path) chrome.downloads.show(f.downloadId);
          else { show.textContent = 'File moved or deleted'; show.disabled = true; }
        });
        show.className = 'small';
        row.append(show);
      }
      ul.append(row);
    }
    li.append(d);
  }
  return li;
}
function rename(b, title) {
  const box = el('input');
  box.value = nameOf(b);
  box.maxLength = 120;
  box.setAttribute('aria-label', 'New name');
  editing = b.id;
  title.replaceChildren(box);
  box.select();
  const end = async keep => {
    if (editing !== b.id) return;
    editing = null;
    if (keep && box.value.trim() && box.value.trim() !== nameOf(b)) await send({ type: 'history-rename', batch: b.id, name: box.value });
    renderHistory();
  };
  box.onblur = () => end(true);
  box.onkeydown = e => { if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); };
}
$('find').oninput = renderHistory;
$('wipe').onclick = () => { if (confirm('Clear your download history? Your files are not deleted.')) send({ type: 'history-remove' }); };

// ---- backup ----
const saveBackup = () => chrome.storage.local.set({ backup });
const lastPart = f => f.split('/').filter(Boolean).at(-1) || '';
async function choose(key) {
  $('backupmsg').textContent = '';
  if (key === 'source' && !$('folder').value.trim()) { $('folder').value = 'Fast Queue'; await settings(); }
  let dir;
  try { dir = await showDirectoryPicker({ id: key, startIn: 'downloads', ...modeFor(key) }); }
  catch (e) { if (e.name !== 'AbortError') $('backupmsg').textContent = `Could not open that folder: ${e.message}`; return; }
  const want = lastPart(state.folder || $('folder').value);
  if (key === 'source' && dir.name !== want) { $('backupmsg').textContent = `You chose "${dir.name}", but Fast Queue saves to "${want}". Choose that folder, or change the subfolder on the Queue tab.`; return; }
  const source = key === 'source' ? dir : await folders.get('source');
  if (key !== 'source' && source && await source.isSameEntry(dir)) { $('backupmsg').textContent = 'That is your downloads folder. Choose one inside your cloud drive.'; return; }
  await folders.set(key, dir);
  if (key === 'source') backup.source = dir.name; else backup.dests[key] = dir.name;
  await saveBackup();
}
$('pick-source').onclick = () => choose('source');
$('auto').onchange = () => { backup.auto = $('auto').checked; saveBackup(); };
$('allow').onclick = async () => {
  for (const key of ['source', ...Object.keys(backup.dests)]) await (await folders.get(key))?.requestPermission(modeFor(key)).catch(() => {});
  work();
};
function renderBackup() {
  const folder = state.folder || 'Fast Queue';
  $('sourcehelp').textContent = `Choose Downloads > ${folder.split('/').join(' > ')}. If it isn't there yet, create it in the window that opens.`;
  const moved = backup.source && backup.source !== lastPart(state.folder || '');
  $('sourcestate').textContent = !backup.source ? 'Not chosen' : moved ? `Set to "${backup.source}", but downloads are not saved there. Choose again` : `Using "${backup.source}"`;
  $('sourcestate').className = `meta ${moved ? 'bad' : backup.source ? 'ok' : ''}`;
  $('dests').replaceChildren(...Object.entries(DESTS).map(([k, d]) => {
    const li = el('li', 'top'), info = el('div'), acts = el('div', 'small'), on = backup.dests[k];
    info.append(el('div', 'title', d.label), el('div', `meta ${on ? 'ok' : ''}`, on ? `Copying to "${on}"` : `Needs ${d.app}`));
    acts.append(button(on ? 'Change folder' : 'Choose folder', () => choose(k)));
    if (on) acts.append(button('Turn off', async () => { delete backup.dests[k]; await folders.del(k); await saveBackup(); }));
    li.append(info, acts);
    return li;
  }));
  $('auto').checked = !!backup.auto;
  $('auto').disabled = !backup.source || !Object.keys(backup.dests).length;
}
async function work() {
  let blocked = false;
  for (const key of backup.source ? ['source', ...Object.keys(backup.dests)] : []) {
    const h = await folders.get(key);
    if (h && await h.queryPermission(modeFor(key)) !== 'granted') blocked = true;
  }
  $('reopen').hidden = !blocked;
  await runBackups(async () => pendingBackups((await chrome.storage.local.get('history')).history || [], backup.dests), nameOf, progress);
}
function progress() {
  const left = pendingBackups(history, backup.dests).length;
  $('backupmsg').textContent = copying ? `Copying ${copying.name} to ${DESTS[copying.dest].label}: ${Math.round((copying.part || 0) * 100)}%${left > 1 ? `, ${left - 1} more to go` : ''}` : '';
}
setInterval(() => { if (copying) progress(); }, 500);
addEventListener('beforeunload', e => { if (copying) e.preventDefault(); });

chrome.storage.onChanged.addListener(c => {
  if (c.state) state = c.state.newValue || { jobs: [] };
  if (c.history) history = c.history.newValue || [];
  if (c.backup) backup = c.backup.newValue || backup;
  if (c.state || c.history) render();
  if (c.history || c.backup) { renderHistory(); work(); }
  if (c.state || c.backup) renderBackup();
});
chrome.storage.local.get(['state', 'history', 'backup']).then(r => {
  state = r.state || state;
  history = r.history || history;
  backup = r.backup || backup;
  $('limit').value = state.limit || 3;
  $('folder').value = state.folder || '';
  $('awake').checked = !!state.awake;
  $('notify').checked = state.notify !== false;
  $('agreed').checked = !!state.agreed;
  render(); renderHistory(); renderBackup(); work();
});
setInterval(() => { if (state.jobs.some(j => j.status === 'downloading')) render(); }, 1000);
