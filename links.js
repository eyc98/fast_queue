// The sites Fast Queue supports, and how to find their links in pasted text or HTML.
// Shared by the background worker, the queue page and the page script.
const part = (u, n) => u.pathname.split('/').filter(Boolean)[n] || '';
const decode = s => { try { return decodeURIComponent(s); } catch { return s; } };
const RESERVED = new Set(['speedtest', 'help', 'privacy', 'terms', 'contact', 'login', 'index', 'static', 'assets', 'dl']);
// DataNodes and FileKeeper links are both /<12 characters>/<optional file name>.
const twelve = u => {
  const id = part(u, 0);
  return /^[a-z0-9]{12}$/.test(id) ? { id, name: decode(part(u, 1)).replace(/\.html$/i, ''), url: u.origin + u.pathname } : null;
};
const subdomain = (u, host) => u.hostname.endsWith('.' + host) && u.hostname !== 'www.' + host;

// parse(url): the file a link points to, or null.
// isFile(url): true when the address is the file itself rather than a page.
// also: other hosts with the same links. stay: the page itself delivers the file,
// so the helper tab must not leave it until the download is finished.
const SITES = {
  fuckingfast: {
    label: 'FuckingFast', host: 'fuckingfast.co',
    parse(u) {
      const id = part(u, 0) === 'f' ? part(u, 1) : part(u, 0);
      if (!/^[A-Za-z0-9_-]{5,}$/.test(id) || RESERVED.has(id.toLowerCase())) return null;
      return { id, name: decode(u.hash.slice(1)), url: `https://fuckingfast.co/${id}${u.hash}` };
    },
    isFile: u => u.pathname.startsWith('/dl/'),
  },
  mediafire: {
    label: 'MediaFire', host: 'mediafire.com',
    parse(u) {
      if (/^(file|file_premium|download|view)$/.test(part(u, 0)) && /^[a-z0-9]{8,}$/i.test(part(u, 1))) {
        const name = part(u, 2) === 'file' ? '' : decode(part(u, 2).replace(/\+/g, ' '));
        return { id: part(u, 1).toLowerCase(), name, url: `https://www.mediafire.com${u.pathname}` };
      }
      const old = u.pathname === '/' && u.search.match(/^\?([a-z0-9]{11}|[a-z0-9]{15})$/i); // 13 characters is a folder
      return old ? { id: old[1].toLowerCase(), name: '', url: `https://www.mediafire.com/file/${old[1]}` } : null;
    },
    isFile: u => /^download\d*\./.test(u.hostname),
  },
  pixeldrain: {
    label: 'Pixeldrain', host: 'pixeldrain.com',
    parse(u) {
      const [kind, id] = part(u, 0) === 'api' && part(u, 1) === 'file' ? ['u', part(u, 2)] : [part(u, 0), part(u, 1)];
      if (!/^[ul]$/.test(kind) || !/^[A-Za-z0-9_-]{6,}$/.test(id)) return null;
      return { id: kind === 'l' ? `list-${id}` : id, name: '', url: `https://pixeldrain.com/${kind}/${id}` };
    },
    isFile: u => u.pathname.startsWith('/api/file/'),
  },
  gofile: {
    label: 'Gofile', host: 'gofile.io',
    parse(u) {
      const id = part(u, 1);
      return part(u, 0) === 'd' && /^[A-Za-z0-9-]{5,}$/.test(id) ? { id, name: '', url: `https://gofile.io/d/${id}` } : null;
    },
    isFile: u => subdomain(u, 'gofile.io') && u.pathname.startsWith('/download/'),
  },
  wetransfer: {
    label: 'WeTransfer', host: 'wetransfer.com', also: ['we.tl'], stay: true,
    parse(u) {
      if (u.hostname === 'we.tl') return /^t-[A-Za-z0-9]+$/.test(part(u, 0)) ? { id: part(u, 0), name: '', url: `https://we.tl/${part(u, 0)}` } : null;
      return /^(downloads|previews)$/.test(part(u, 0)) && /^[a-f0-9]{20,}$/i.test(part(u, 1)) && part(u, 2) ? { id: part(u, 1), name: '', url: u.origin + u.pathname } : null;
    },
    isFile: u => u.pathname.startsWith('/download/'),
  },
  mega: {
    label: 'MEGA', host: 'mega.nz', also: ['mega.co.nz'], stay: true,
    // The part after # is the key that unlocks the file, so it has to be kept.
    parse(u) {
      const old = u.hash.match(/^#(F?)!([\w-]{8})(?:!([\w-]+))?/);
      if (old) return { id: `${old[1] ? 'folder-' : ''}${old[2]}`, name: '', url: `https://mega.nz/${old[1] ? 'folder' : 'file'}/${old[2]}${old[3] ? `#${old[3]}` : ''}` };
      const [kind, id] = [part(u, 0), part(u, 1)];
      if (!/^(file|folder)$/.test(kind) || !/^[\w-]{8}$/.test(id)) return null;
      const inside = u.hash.split('/').slice(1).join('-');
      return { id: kind === 'file' ? id : `folder-${id}${inside && `-${inside}`}`, name: '', url: `https://mega.nz/${kind}/${id}${u.hash}` };
    },
    isFile: () => false, // MEGA hands Chrome a blob: address, which is recognised by its origin
  },
  datanodes: { label: 'DataNodes', host: 'datanodes.to', parse: twelve, isFile: u => subdomain(u, 'datanodes.to') },
  filekeeper: { label: 'FileKeeper', host: 'filekeeper.net', parse: twelve, isFile: u => subdomain(u, 'filekeeper.net') },
};

const parseUrl = s => { try { return new URL(String(s).replace(/^blob:/, '')); } catch { return null; } };
// The key of the site an address belongs to, or null.
function siteOf(s) {
  const u = parseUrl(s);
  if (!u || !/^https?:$/.test(u.protocol)) return null;
  return Object.keys(SITES).find(k => [SITES[k].host, ...(SITES[k].also || [])].some(h => u.hostname === h || u.hostname.endsWith('.' + h))) || null;
}
const isFileUrl = s => { const k = siteOf(s); return !!k && SITES[k].isFile(parseUrl(s)); };

function parseLinks(text) {
  const out = new Map();
  const hosts = Object.values(SITES).flatMap(s => [s.host, ...(s.also || [])]).map(h => h.replaceAll('.', '\\.')).join('|');
  const re = new RegExp(`(?:https?://|(?<![\\w.@/-]))((?:[a-z0-9-]+\\.)*(?:${hosts})/[^\\s"'<>]+)`, 'gi');
  for (const m of text.matchAll(re)) {
    const url = parseUrl('https://' + m[1].replace(/[.,;!?]+$/, ''));
    const site = url && siteOf(url.href);
    const file = site && SITES[site].parse(url);
    if (!file) continue;
    const link = { ...file, id: `${site}:${file.id}`, site };
    if (!out.has(link.id) || (link.name && !out.get(link.id).name)) out.set(link.id, link);
  }
  return [...out.values()];
}
if (typeof module !== 'undefined') module.exports = { SITES, parseLinks, siteOf, isFileUrl };
