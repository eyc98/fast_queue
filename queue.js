const $ = id => document.getElementById(id);
const send = m => chrome.runtime.sendMessage(m);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const LABEL = { queued: 'Waiting', opening: 'Opening the page', downloading: 'Downloading', done: 'Done', failed: 'Failed' };
const size = b => { const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (b >= 1000 && i < 4) { b /= 1000; i++; } return `${b.toFixed(i > 1 ? 1 : 0)} ${u[i]}`; };
const listOf = a => new Intl.ListFormat('en').format(a);
for (let n = 1; n <= 10; n++) $('limit').add(new Option(n, n));
const groups = new Map(), rows = new Map(), samples = new Map();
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
const HINT = 'Works with links from ' + listOf(Object.values(SITES).map(s => s.label)) + '. Other text is ignored.';
function count() {
  const links = parseLinks($('input').value), sites = new Map();
  for (const l of links) sites.set(l.site, (sites.get(l.site) || 0) + 1);
  const from = [...sites].map(([k, n]) => sites.size > 1 ? `${n} from ${SITES[k].label}` : SITES[k].label);
  $('msg').textContent = !$('input').value.trim() ? HINT
    : !links.length ? `No supported links found. ${HINT}`
    : sites.size > 1 ? `${plural(links.length, 'link')} found: ${listOf(from)}` : `${plural(links.length, 'link')} found from ${from}`;
  $('ready').hidden = !links.length;
  $('add').disabled = !links.length;
  $('add').textContent = links.length > 1 ? `Download ${links.length} links` : 'Download';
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
  $('msg').textContent = `Added ${plural(r.added, 'link')}` + (r.skipped ? `. ${r.skipped} already in the list` : '');
};
$('pause').onclick = () => send({ type: 'pause' });
$('retry').onclick = () => send({ type: 'retry' });
$('clear').onclick = () => send({ type: 'clear-done' });
$('show').onclick = () => send({ type: 'show' });

// Until the site gives a file name, a short stand-in rather than the whole ID.
const fileName = j => j.name || `${SITES[j.site]?.label || 'File'} ${j.id.split(':').pop().slice(-6)}`;
const left = s => s < 60 ? 'less than a minute left' : s < 3600 ? `${Math.round(s / 60)} min left` : `${(s / 3600).toFixed(1)} hours left`;
const looks = j => j.attention || j.held ? 'help' : j.status;

function makeRow(j) {
  const li = document.createElement('li');
  li.innerHTML = `${icon('queued')}<a target="_blank" rel="noopener"></a><span class="state num"></span><span class="acts"><button class="quiet icon" title="Retry">${icon('retry')}</button><button class="quiet icon" title="Remove">${icon('remove')}</button></span>`;
  const [again, remove] = li.querySelectorAll('button');
  again.onclick = () => send({ type: 'retry', id: j.id });
  remove.onclick = () => send({ type: 'remove', id: j.id });
  return li;
}
function makeGroup() {
  const box = document.createElement('details');
  box.className = 'batch';
  box.innerHTML = '<summary><h3></h3><span class="dim num"></span>' + icon('fold') + '</summary><ul class="files"></ul>';
  const segs = document.createElement('div');
  segs.className = 'segs';
  segs.setAttribute('role', 'img');
  const g = { box, title: box.querySelector('h3'), count: box.querySelector('summary span'), files: box.querySelector('ul'), segs, chosen: null };
  // Shown until everything is done, unless the person chose otherwise.
  box.querySelector('summary').onclick = e => {
    if (box.classList.contains('single')) return e.preventDefault();
    g.chosen = !box.open;
  };
  // Inside the summary, so the bar stays visible when the files are folded away.
  box.querySelector('summary').append(segs);
  return g;
}
function progressOf(j, live) {
  const d = live.get(j.downloadId);
  if (!d) return { part: 0 };
  const now = Date.now(), old = samples.get(d.id);
  let speed = old?.speed || 0;
  if (!old || now - old.t > 900) {
    if (old) speed = Math.max(0, (d.bytesReceived - old.b) / ((now - old.t) / 1000));
    samples.set(d.id, { t: now, b: d.bytesReceived, speed });
  }
  const known = d.totalBytes > 0;
  const text = d.paused ? 'Paused in Chrome' : [known ? `${size(d.bytesReceived)} of ${size(d.totalBytes)}` : size(d.bytesReceived),
    known && speed ? left((d.totalBytes - d.bytesReceived) / speed) : speed ? `${size(speed)}/s` : ''].filter(Boolean).join(', ');
  return { part: known ? d.bytesReceived / d.totalBytes : 0, text };
}
async function render() {
  const jobs = state.jobs;
  const live = new Map((await Promise.all(jobs.filter(j => j.status === 'downloading' && j.downloadId != null)
    .map(j => chrome.downloads.search({ id: j.downloadId })))).flat().map(d => [d.id, d]));
  if (jobs !== state.jobs) return; // a newer list arrived while waiting
  const batches = new Map();
  for (const j of jobs) batches.set(j.batch, [...(batches.get(j.batch) || []), j]);
  for (const [id, li] of rows) if (!jobs.some(j => j.id === id)) { li.remove(); rows.delete(id); }
  for (const [id, g] of groups) if (!batches.has(id)) { g.box.remove(); groups.delete(id); }

  for (const [id, mine] of batches) {
    let g = groups.get(id);
    if (!g) { groups.set(id, g = makeGroup()); $('list').append(g.box); }
    const b = history.find(x => x.id === id) || { id, name: '', auto: '', total: mine.length, files: [] };
    const cleared = b.files.filter(f => !mine.some(j => j.id === f.id)).length;
    const parts = [...Array(cleared).fill({ look: 'done', part: 1 })];
    for (const j of mine) {
      const p = progressOf(j, live);
      parts.push({ look: looks(j), part: p.part });
      let li = rows.get(j.id);
      if (!li) rows.set(j.id, li = makeRow(j));
      if (li.parentNode !== g.files) g.files.append(li);
      const look = looks(j);
      if (li.className !== look) { li.className = look; li.querySelector('use').setAttribute('href', `#i-${look === 'opening' ? 'downloading' : look}`); }
      const a = li.querySelector('a');
      a.textContent = a.title = fileName(j);
      a.href = j.url;
      li.querySelector('.state').textContent = !j.held && p.text || j.note || LABEL[j.status];
      const [again, remove] = li.querySelectorAll('button');
      again.hidden = j.status !== 'failed';
      again.setAttribute('aria-label', `Retry ${fileName(j)}`);
      remove.setAttribute('aria-label', `Remove ${fileName(j)}`);
    }
    const done = parts.filter(p => p.look === 'done').length, bad = parts.filter(p => p.look === 'failed').length;
    g.title.textContent = nameOf(b);
    g.count.textContent = done === parts.length ? `All ${plural(done, 'file')} done` : `${done} of ${parts.length} done${bad ? `, ${bad} failed` : ''}`;
    g.box.classList.toggle('single', parts.length === 1 && !b.name);
    const open = g.box.classList.contains('single') || (g.chosen ?? done < parts.length);
    if (g.box.open !== open) g.box.open = open;
    while (g.segs.children.length > parts.length) g.segs.lastChild.remove();
    while (g.segs.children.length < parts.length) g.segs.insertAdjacentHTML('beforeend', '<i><b></b></i>');
    parts.forEach((p, i) => { const s = g.segs.children[i]; s.className = p.look; s.firstChild.style.width = p.look === 'downloading' ? `${Math.round(p.part * 100)}%` : ''; });
    g.segs.classList.toggle('many', parts.length > 60);
    g.segs.setAttribute('aria-label', g.count.textContent);
  }

  const n = s => jobs.filter(j => j.status === s).length;
  const moving = jobs.filter(j => j.status === 'downloading' || (j.status === 'opening' && !j.attention)).length, more = n('queued');
  $('queue').hidden = !jobs.length;
  $('sum').textContent = state.paused && (more || moving) ? (moving ? `Paused after ${plural(moving, 'file')}` : `Paused, ${more} waiting`)
    : moving ? `Downloading ${plural(moving, 'file')}${more ? `, ${more} waiting` : ''}`
    : jobs.some(j => j.attention) ? `Waiting for you${more ? `, ${plural(more, 'file')} left` : ''}`
    : more ? `${plural(more, 'file')} waiting` : n('failed') ? `Finished, ${n('failed')} not downloaded` : 'All done';
  document.title = moving || more ? `${n('done')} of ${jobs.length} done, Fast Queue` : 'Fast Queue';
  $('pause').textContent = state.paused ? 'Resume' : 'Pause';
  $('pause').className = state.paused ? 'go' : '';
  $('pause').hidden = !more && !n('opening');
  $('retry').hidden = !n('failed');
  $('clear').hidden = !n('done');
  $('awake').checked = !!state.awake;
  $('awakenote').hidden = !state.awake;
  const until = new Date(state.awakeUntil || 0).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  $('awakenote').textContent = `Your computer stays awake until everything is done, or ${until} at the latest. Keep it plugged in, with the lid open and Chrome running.`;
  const help = jobs.find(j => j.attention);
  $('help').hidden = !help;
  if (help) $('helptext').textContent = `${fileName(help)}: ${help.note}`;
}

// ---- tabs ----
const TABS = ['queue', 'history', 'backup', 'settings'];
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
  return bits.join('. ');
}
let editing = null;
const midnight = t => new Date(t).setHours(0, 0, 0, 0);
function dayOf(t) {
  const ago = Math.round((midnight(Date.now()) - midnight(t)) / 864e5), year = new Date(t).getFullYear();
  return ago === 0 ? 'Today' : ago === 1 ? 'Yesterday'
    : new Date(t).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', ...(year !== new Date().getFullYear() && { year: 'numeric' }) });
}
const expanded = new Set();
function renderHistory() {
  // Don't pull a box or menu away while someone is using it.
  if (editing || document.querySelector('.menu[open]')) return;
  const q = $('find').value.trim().toLowerCase();
  const all = history.filter(b => b.files.length); // the rest is still in the queue
  const shown = all.filter(b => !q || [nameOf(b), ...b.files.map(f => f.name)].some(n => n.toLowerCase().includes(q)));
  let day = '';
  $('history').replaceChildren(...shown.flatMap(b => {
    const d = dayOf(b.at), row = historyRow(b);
    if (d === day) return [row];
    day = d;
    return [el('li', 'day', d), row];
  }));
  $('history').hidden = !shown.length;
  $('nohistory').textContent = shown.length ? '' : all.length ? 'Nothing matches your search.' : 'Finished downloads show up here. Paste some links on the Queue tab to start.';
  $('wipe').hidden = !all.length;
}
function historyRow(b) {
  const li = el('li', 'entry'), top = el('div', 'top'), info = el('div'), title = el('div', 'title', nameOf(b));
  const bytes = b.files.reduce((n, f) => n + f.size, 0);
  const sites = [...new Set(b.files.map(f => SITES[f.site]?.label))].filter(Boolean);
  const when = new Date(b.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const files = b.files.length < b.total ? `${b.files.length} of ${plural(b.total, 'file')}` : plural(b.total, 'file');
  info.append(title, el('div', 'meta dim num', `${[when, files, bytes ? size(bytes) : ''].filter(Boolean).join(', ')}${sites.length ? ` from ${listOf(sites)}` : ''}`));
  const text = backupText(b.files);
  if (text) info.append(el('div', `meta ${b.files.some(f => Object.values(f.backup).some(x => !x.ok)) ? 'bad' : 'ok'}`, text));
  const acts = el('div', 'btns'), menu = el('details', 'menu'), items = el('div');
  const waiting = pendingBackups([b], backup.dests).length;
  if (b.files.length && Object.keys(backup.dests).some(k => b.files.some(f => !f.backup[k]?.ok))) {
    const go = button(waiting ? 'Waiting to copy' : 'Back up', async () => { await send({ type: 'backup-want', batch: b.id }); });
    go.disabled = !!waiting;
    acts.append(go);
  }
  const item = (text, click) => items.append(button(text, () => { menu.open = false; click(); }));
  item('Rename', () => rename(b, title));
  item('Download again', async () => {
    const r = await send({ type: 'add', again: true, name: b.name || b.auto, links: b.files.map(({ id, site, url, name, pick }) => ({ id, site, url, name, pick })) });
    openTab('queue');
    $('msg').textContent = r ? `Added ${r.added}` : 'Could not add the links. Reload this page and try again.';
  });
  item('Remove from history', () => send({ type: 'history-remove', batch: b.id }));
  menu.innerHTML = `<summary title="More">${icon('more')}</summary>`;
  menu.firstChild.setAttribute('aria-label', `More for ${nameOf(b)}`);
  menu.append(items);
  menu.ontoggle = () => { if (!menu.open) renderHistory(); };
  acts.append(menu);
  top.append(info, acts);
  li.append(top);
  if (b.files.length) {
    const d = el('details', 'more'), ul = el('ul');
    d.open = expanded.has(b.id);
    d.ontoggle = () => d.open ? expanded.add(b.id) : expanded.delete(b.id);
    d.append(el('summary', '', b.files.length > 1 ? `Show ${b.files.length} files` : 'Show file'), ul);
    for (const f of b.files) {
      const row = el('li'), name = el('span', '', f.name), note = backupText([f]);
      name.append(el('div', 'meta dim num', [f.size ? size(f.size) : '', SITES[f.site]?.label, note].filter(Boolean).join(', ')));
      row.append(name);
      if (f.downloadId !== null) {
        const show = button('Show in folder', async () => {
          const [x] = await chrome.downloads.search({ id: f.downloadId });
          if (x?.exists && x.filename === f.path) chrome.downloads.show(f.downloadId);
          else { show.textContent = 'File moved or deleted'; show.disabled = true; }
        });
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
const closeMenus = except => document.querySelectorAll('.menu[open]').forEach(m => { if (m !== except) m.open = false; });
document.addEventListener('click', e => closeMenus(e.target.closest('.menu')));
document.addEventListener('keydown', e => {
  const m = e.key === 'Escape' && document.querySelector('.menu[open]');
  if (m) { m.open = false; }
});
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
  if (key === 'source' && dir.name !== want) { $('backupmsg').textContent = `You chose "${dir.name}", but Fast Queue saves to "${want}". Choose that folder, or change the folder in Settings.`; return; }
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
  $('sourcestate').className = moved ? 'bad' : backup.source ? 'ok' : 'dim';
  $('dests').replaceChildren(...Object.entries(DESTS).map(([k, d]) => {
    const li = el('div', 'set'), info = el('div'), acts = el('div', 'btns'), on = backup.dests[k];
    info.append(el('strong', '', d.label), el('p', on ? 'ok' : 'dim', on ? `Copying to "${on}"` : `Needs ${d.app}`));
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
  if (!state.jobs.length) $('input').focus();
  render(); renderHistory(); renderBackup(); work();
});
setInterval(() => { if (state.jobs.some(j => j.status === 'downloading')) render(); }, 1000);
