// Copies finished downloads into the folders that Google Drive, OneDrive or iCloud Drive
// already sync on this computer. Their own apps do the uploading, so Fast Queue never
// signs in to anything. Runs in the queue page, because only a page may hold folder access.
const DESTS = {
  gdrive: { label: 'Google Drive', app: 'Google Drive for desktop' },
  onedrive: { label: 'OneDrive', app: 'the OneDrive app' },
  icloud: { label: 'iCloud Drive', app: 'iCloud for Windows, or a Mac' },
};

// Folder access can only be kept in IndexedDB.
const folders = (() => {
  const db = new Promise((ok, no) => {
    const r = indexedDB.open('fast-queue', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('folders');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  const run = async (mode, f) => {
    const store = (await db).transaction('folders', mode).objectStore('folders');
    return new Promise((ok, no) => { const r = f(store); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  };
  return { get: k => run('readonly', s => s.get(k)), set: (k, v) => run('readwrite', s => s.put(v, k)), del: k => run('readwrite', s => s.delete(k)) };
})();
const modeFor = key => ({ mode: key === 'source' ? 'read' : 'readwrite' });

// Chrome gives a folder's name but not its full path, so find where the two overlap.
async function locate(source, path) {
  const parts = path.split(/[\\/]/).filter(Boolean);
  for (let i = parts.length - 2; i >= 0; i--) {
    if (parts[i] !== source.name) continue;
    try {
      let dir = source;
      for (const p of parts.slice(i + 1, -1)) dir = await dir.getDirectoryHandle(p);
      return await (await dir.getFileHandle(parts.at(-1))).getFile();
    } catch (e) { if (!['NotFoundError', 'TypeMismatchError'].includes(e.name)) throw e; }
  }
  return null;
}
const safeName = s => s.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 100) || 'Download';

// Never overwrites: a name that is taken becomes "name (2)".
async function freeFile(dir, name) {
  const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 1; ; n++) {
    const tryName = n === 1 ? name : `${stem} (${n})${ext}`;
    try {
      const h = await dir.getFileHandle(tryName);
      if ((await h.getFile()).size === 0) return h; // left behind by an interrupted copy
    } catch (e) {
      if (e.name === 'NotFoundError') return dir.getFileHandle(tryName, { create: true });
      if (e.name !== 'TypeMismatchError') throw e;
    }
  }
}
async function copyFile(file, root, sub, onProgress) {
  const dir = sub ? await root.getDirectoryHandle(sub, { create: true }) : root;
  const target = await freeFile(dir, file.name);
  try {
    let done = 0;
    const count = new TransformStream({ transform(chunk, c) { done += chunk.byteLength; onProgress(done / file.size); c.enqueue(chunk); } });
    await file.stream().pipeThrough(count).pipeTo(await target.createWritable());
    if ((await target.getFile()).size !== file.size) throw new Error('The copy is incomplete');
  } catch (e) {
    await dir.removeEntry(target.name).catch(() => {});
    throw e;
  }
}
const explain = e => ({
  QuotaExceededError: 'Not enough space', NotFoundError: 'The backup folder is missing',
  NotReadableError: 'The file could not be read', AbortError: 'Chrome blocked this file type',
}[e.name] || e.message || 'Copy failed');

// Files asked for but not copied yet, for the cloud drives that are still switched on.
const pendingBackups = (history, dests) => history.flatMap(b => b.files.flatMap(f => (f.want || []).filter(k => dests[k] && !f.backup[k]).map(dest => ({ b, f, dest }))));

let copying = null; // { name, dest, part }
async function runBackups(getPending, nameOf, onChange) {
  // One copy at a time, even with two Fast Queue tabs open.
  await navigator.locks.request('fast-queue-backup', { ifAvailable: true }, async lock => {
    if (!lock) return;
    const skipped = new Set(), tried = new Set();
    for (;;) {
      const next = (await getPending()).find(p => !skipped.has(p.dest) && !tried.has(`${p.b.id} ${p.f.id} ${p.dest}`));
      if (!next) break;
      const { b, f, dest } = next;
      tried.add(`${b.id} ${f.id} ${dest}`);
      const [source, root] = [await folders.get('source'), await folders.get(dest)];
      const open = async (h, key) => !!h && await h.queryPermission(modeFor(key)) === 'granted';
      if (!await open(source, 'source') || !await open(root, dest)) { skipped.add(dest); continue; }
      copying = { name: f.name, dest, part: 0 };
      onChange();
      const result = { type: 'backup-result', batch: b.id, file: f.id, dest };
      try {
        if (!f.path) throw new Error(`${SITES[f.site].label} saved this file itself, so Fast Queue can't find it`);
        const file = await locate(source, f.path);
        if (!file) throw new Error(`Not found in the "${source.name}" folder`);
        const sub = b.total > 1 ? b.dir || safeName(nameOf(b)) : '';
        await copyFile(file, root, sub, part => { copying.part = part; });
        await chrome.runtime.sendMessage({ ...result, ok: true, dir: sub });
      } catch (e) {
        console.warn('Fast Queue backup:', e);
        await chrome.runtime.sendMessage({ ...result, ok: false, note: explain(e) });
      }
      copying = null;
      onChange();
    }
  });
}
