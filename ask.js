// The popup that asks for the person. Closes itself once nothing is needed.
const $ = id => document.getElementById(id);
let job = null;
const send = type => chrome.runtime.sendMessage({ type, id: job?.id });
$('accept').onclick = () => { $('accept').disabled = true; $('accept').textContent = 'Accepting'; send('accept'); };
$('show').onclick = () => send('show');
$('hold').onclick = () => send('hold');
$('skip').onclick = () => send('skip');

function render(state) {
  job = state?.jobs.find(j => j.id === state.current && j.attention) || null;
  if (!job) return window.close();
  $('title').textContent = job.note;
  $('file').textContent = job.name || job.url.split('#')[0];
  $('read').hidden = $('accept').hidden = !job.terms;
  $('show').classList.toggle('go', !job.terms);
  tick();
}
function tick() {
  const on = !!job?.acceptAt;
  $('timer').hidden = $('hold').hidden = !on;
  if (on) $('timer').textContent = `Accepting for you in ${Math.max(0, Math.ceil((job.acceptAt - Date.now()) / 1000))} seconds, as you chose in settings.`;
}
setInterval(tick, 500);
chrome.storage.onChanged.addListener(c => { if (c.state) render(c.state.newValue); });
chrome.storage.local.get('state').then(r => render(r.state));
