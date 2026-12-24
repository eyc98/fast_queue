// Finds fuckingfast.co file links in any pasted text or HTML.
const RESERVED = new Set(['speedtest', 'help', 'privacy', 'terms', 'contact', 'login', 'index', 'static', 'assets', 'dl']);

function parseLinks(text) {
  const out = new Map();
  const re = /(?:https?:\/\/)?(?:www\.)?fuckingfast\.co\/(?:f\/)?([A-Za-z0-9_-]+)(?:#([^\s"'<>]+))?/gi;
  for (const m of text.matchAll(re)) {
    const id = m[1];
    if (id.length < 5 || RESERVED.has(id.toLowerCase())) continue;
    let name = m[2] || '';
    try { name = decodeURIComponent(name); } catch { /* keep the raw name */ }
    if (!out.has(id) || (name && !out.get(id).name)) {
      out.set(id, { id, name, url: `https://fuckingfast.co/${id}${m[2] ? '#' + m[2] : ''}` });
    }
  }
  return [...out.values()];
}
if (typeof module !== 'undefined') module.exports = { parseLinks };
