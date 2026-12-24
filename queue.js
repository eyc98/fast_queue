const $ = id => document.getElementById(id);
const send = m => chrome.runtime.sendMessage(m);
const LABEL = { queued: 'Waiting', opening: 'Opening page', downloading: 'Downloading', done: 'Done', failed: 'Failed' };
const size = b => { const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (b >= 1000 && i < 4) { b /= 1000; i++; } return `${b.toFixed(i > 1 ? 1 : 0)} ${u[i]}`; };
$('sites').textContent = 'Works with ' + new Intl.ListFormat('en').format(Object.values(SITES).map(s => s.label)) + '.';
const rows = new Map(), samples = new Map();
let state = { jobs: [] };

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

const settings = () => send({ type: 'settings', limit: $('limit').value, folder: $('folder').value });
$('limit').onchange = $('folder').onchange = settings;
$('add').onclick = async () => {
  await settings();
  const r = await send({ type: 'add', links: parseLinks($('input').value) });
  if (!r) { $('msg').textContent = 'Could not add the links. Reload this page and try again.'; return; }
  $('input').value = '';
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
    li.querySelector('.state').textContent = `${SITES[j.site]?.label || 'FuckingFast'}: ${text}`;
    li.querySelector('button').hidden = j.status !== 'failed';
  }
  const n = s => jobs.filter(j => j.status === s).length;
  $('queue').hidden = !jobs.length;
  $('sum').textContent = `${n('done')} of ${jobs.length} done` + (n('failed') ? `, ${n('failed')} failed` : '');
  $('pause').textContent = state.paused ? 'Resume queue' : 'Pause queue';
  $('pause').hidden = !n('queued') && !n('opening');
  $('retry').hidden = !n('failed');
  $('clear').hidden = !n('done');
  const help = jobs.find(j => j.attention);
  $('help').hidden = !help;
  if (help) $('helptext').textContent = `${help.name || help.id}: ${help.note}`;
}
chrome.storage.onChanged.addListener(c => { if (c.state) { state = c.state.newValue || { jobs: [] }; render(); } });
chrome.storage.local.get('state').then(r => {
  state = r.state || state;
  $('limit').value = state.limit || 3;
  $('folder').value = state.folder || '';
  render();
});
setInterval(() => { if (state.jobs.some(j => j.status === 'downloading')) render(); }, 1000);
