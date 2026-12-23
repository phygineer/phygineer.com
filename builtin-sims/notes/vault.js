/*
 * What a folder of Markdown notes means: links, tags, properties, headings and tasks.
 * Pure logic with no page or storage, following the same rules as Obsidian so its vaults open as they are.
 */
(function () {
  'use strict';
  const NOTE = /\.(md|markdown|txt)$/i;
  const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1);
  const folderOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
  const stem = (path) => nameOf(path).replace(NOTE, '');
  const bare = (path) => path.replace(NOTE, '').toLowerCase();

  // ---------- Reading one note ----------
  /** The same text with code blanked out, so nothing inside it counts. Positions do not change. */
  function withoutCode(text) {
    const blank = (s) => s.replace(/[^\n]/g, ' ');
    let out = '', fence = null;
    for (const line of text.split(/(?<=\n)/)) {
      const m = /^ {0,3}(`{3,}|~{3,})(.*)/.exec(line);
      if (fence) { out += blank(line); if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null; } else if (m && !(m[1][0] === '`' && m[2].includes('`'))) { fence = m[1]; out += blank(line); } else out += line;
    }
    return out.replace(/(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/g, blank);
  }
  const scalar = (s) => {
    const v = s.trim(), q = /^(["'])(.*)\1$/.exec(v);
    if (q) return q[1] === '"' ? q[2].replace(/\\(["\\])/g, '$1') : q[2].replace(/''/g, "'");
    if (v === 'true' || v === 'false') return v === 'true';
    return /^-?(0|[1-9]\d*)(\.\d+)?$/.test(v) ? Number(v) : v;
  };
  const items = (s) => (s.match(/"(?:\\.|[^"])*"|'[^']*'|[^,]+/g) || []).map((x) => x.trim()).filter(Boolean).map(scalar);
  /** The properties block at the top. Lines this does not understand make it read-only (simple: false). */
  function properties(text) {
    const m = /^---[ \t]*\r?\n([\s\S]*?)(?:^|\n)---[ \t]*(?:\r?\n|$)/.exec(text);
    if (!m) return { props: {}, end: 0, simple: true };
    const props = Object.create(null);
    let list = null, simple = true;
    for (const line of m[1].split(/\r?\n/)) {
      if (!line.trim()) continue;
      const item = /^\s*-\s+(.*)$/.exec(line), pair = /^([^\s:#-][^:]*):(?:\s+(.*))?$/.exec(line);
      if (item && list) { if (!Array.isArray(props[list])) props[list] = []; props[list].push(scalar(item[1])); continue; }
      if (!pair) { simple = false; continue; }
      const key = pair[1].trim(), v = (pair[2] || '').trim();
      list = v ? null : key;
      if (/^[|>&*{!]/.test(v)) simple = false;
      props[key] = /^\[(?!\[).*\]$/.test(v) ? items(v.slice(1, -1)) : v ? scalar(v) : '';
    }
    return { props: { ...props }, end: m[0].length, simple };
  }
  const write = (v) => (typeof v !== 'string' ? String(v) : v === '' || typeof scalar(v) !== 'string' || /^[\s\-?:,[\]{}#&*!|>'"%@`]|: |\s#|\s$/.test(v) ? `"${v.replace(/(["\\])/g, '\\$1')}"` : v);
  /** The text with its properties replaced. An empty set removes the block. */
  function setProperties(text, props) {
    const old = properties(text);
    if (!old.simple) throw new Error('These properties are too complex to change here. Edit them as text.');
    const keys = Object.keys(props).filter((k) => props[k] !== undefined), body = text.slice(old.end);
    if (!keys.length) return body;
    return `---\n${keys.map((k) => (Array.isArray(props[k]) ? `${k}:${props[k].map((v) => `\n  - ${write(v)}`).join('') || ' []'}` : `${k}:${props[k] === '' ? '' : ` ${write(props[k])}`}`)).join('\n')}\n---\n${body}`;
  }
  const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
  /** Every link to another note or file: [[Note#Heading|shown]], ![[embed]] and [shown](Note.md). */
  function links(text, clean = withoutCode(text)) {
    const out = [];
    for (const m of clean.matchAll(/(!?)\[\[([^[\]\n|#]*)(#[^[\]\n|]*)?(?:\|([^[\]\n]*))?\]\]/g)) {
      const target = m[2].trim().replace(/\\$/, '');
      if (target || m[3]) out.push({ target, heading: (m[3] || '').slice(1).trim(), alias: m[4]?.trim() || '', embed: Boolean(m[1]), wiki: true, from: m.index, to: m.index + m[0].length });
    }
    for (const m of clean.matchAll(/(!?)\[([^[\]\n]*)\]\((<[^<>\n]+>|[^\s()]+)(?:\s+"[^"\n]*")?\)/g)) {
      const url = m[3].replace(/^<|>$/g, '');
      if (/^([a-z][a-z\d+.-]*:|\/\/|#)/i.test(url)) continue;
      const [target, heading = ''] = url.split('#');
      out.push({ target: decode(target), heading: decode(heading), alias: m[2], embed: Boolean(m[1]), wiki: false, from: m.index, to: m.index + m[0].length });
    }
    return out.sort((a, b) => a.from - b.from);
  }
  function parse(text) {
    const { props, end } = properties(text), clean = (end ? ' '.repeat(end - 1) + '\n' : '') + withoutCode(text.slice(end)), found = links(text, clean), tags = new Set();
    for (const v of [props.tags, props.tag].flat()) for (const t of String(v ?? '').split(/[\s,]+/)) if (t) tags.add(t.replace(/^#/, ''));
    let plain = clean;
    for (const l of found) plain = plain.slice(0, l.from) + ' '.repeat(l.to - l.from) + plain.slice(l.to);
    for (const m of plain.matchAll(/(?<![^\s(,;])#([\p{L}\p{N}_/-]+)/gu)) if (!/^[\d/-]+$/.test(m[1])) tags.add(m[1].replace(/\/+$/, ''));
    const headings = [...clean.matchAll(/^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm)].map((m) => ({ level: m[1].length, text: m[2], at: m.index }));
    const tasks = [...clean.matchAll(/^([ \t]*(?:[-*+]|\d+[.)])[ \t]+\[)([ xX])\][ \t]+(.*)$/gm)].map((m) => ({ done: m[2] !== ' ', text: m[3].trim(), at: m.index + m[1].length }));
    const aliases = [props.aliases, props.alias].flat().filter((v) => v != null && v !== '').map(String);
    return { props, bodyAt: end, links: found, tags: [...tags], headings, tasks, aliases };
  }

  // ---------- A whole vault ----------
  class Vault {
    notes = new Map(); // path -> { path, text, ...parse(text) }
    files = new Set(); // everything else: pictures, sound, PDFs
    #lookup = null;
    set(path, text) { const n = { path, text, ...parse(text) }; this.notes.set(path, n); this.#lookup = null; return n; }
    addFile(path) { this.files.add(path); this.#lookup = null; }
    delete(path) { this.notes.delete(path); this.files.delete(path); this.#lookup = null; }
    #names() {
      if (this.#lookup) return this.#lookup;
      const full = new Map(), short = new Map(), alias = new Map(), add = (map, k, p) => (map.has(k) ? map.get(k).push(p) : map.set(k, [p]));
      for (const n of this.notes.values()) { add(full, bare(n.path), n.path); add(short, bare(nameOf(n.path)), n.path); for (const a of n.aliases) add(alias, a.toLowerCase(), n.path); }
      for (const f of this.files) { add(full, f.toLowerCase(), f); add(short, nameOf(f).toLowerCase(), f); }
      return (this.#lookup = { full, short, alias });
    }
    /** The path a link leads to, or null. The same folder wins, then the shortest path. */
    resolve(target, from = '') {
      if (!target) return from || null;
      const { full, short, alias } = this.#names(), here = folderOf(from);
      let t = target.replace(/^\/+/, '');
      const relative = /^\.\.?\//.test(t);
      if (relative) { const parts = here ? here.split('/') : []; for (const s of t.split('/')) if (s === '..') parts.pop(); else if (s !== '.') parts.push(s); t = parts.join('/'); }
      const k = bare(t), raw = t.toLowerCase();
      if (relative || t.includes('/')) {
        const exact = full.get(k) || full.get(raw);
        if (exact) return exact[0];
        return [...this.notes.keys()].find((p) => bare(p).endsWith(`/${k}`)) || [...this.files].find((p) => p.toLowerCase().endsWith(`/${raw}`)) || null;
      }
      const list = short.get(k) || short.get(raw) || alias.get(raw);
      if (!list) return null;
      return [...list].sort((a, b) => (folderOf(b) === here) - (folderOf(a) === here) || a.split('/').length - b.split('/').length || a.localeCompare(b))[0];
    }
    /** Notes that link here, with the line each link is on. */
    backlinks(path) {
      const out = [];
      for (const n of this.notes.values()) {
        if (n.path === path) continue;
        const hits = n.links.filter((l) => this.resolve(l.target, n.path) === path).map((l) => ({ at: l.from, line: lineAt(n.text, l.from) }));
        if (hits.length) out.push({ path: n.path, hits });
      }
      return out;
    }
    /** Places that name this note without linking to it. */
    mentions(path) {
      const n = this.notes.get(path), names = [stem(path), ...(n?.aliases || [])].filter((s) => s.length > 2);
      if (!names.length) return [];
      const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'giu'), out = [];
      for (const o of this.notes.values()) {
        if (o.path === path) continue;
        const clean = withoutCode(o.text), hits = [...clean.matchAll(re)].filter((m) => m.index >= o.bodyAt && !o.links.some((l) => m.index >= l.from && m.index < l.to)).map((m) => ({ at: m.index, length: m[0].length, line: lineAt(o.text, m.index) }));
        if (hits.length) out.push({ path: o.path, hits });
      }
      return out;
    }
    /** [{ tag, count }], where a/b also counts for a. */
    tags() {
      const count = new Map();
      for (const n of this.notes.values()) {
        const seen = new Set();
        for (const t of n.tags) { const parts = t.split('/'); for (let i = 1; i <= parts.length; i++) seen.add(parts.slice(0, i).join('/')); }
        for (const t of seen) count.set(t, (count.get(t) || 0) + 1);
      }
      return [...count].map(([tag, n]) => ({ tag, count: n })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    }
    /** Dots and lines for the map of notes. Missing notes appear too, marked. */
    graph() {
      const nodes = new Map([...this.notes.keys()].map((p) => [p, { id: p, name: stem(p), links: 0 }])), lines = new Map();
      for (const n of this.notes.values()) for (const l of n.links) {
        let to = this.resolve(l.target, n.path);
        if (to === n.path || (to && !this.notes.has(to))) continue;
        if (!to) { to = `?${l.target.toLowerCase()}`; if (!nodes.has(to)) nodes.set(to, { id: to, name: l.target, links: 0, missing: true }); }
        const key = [n.path, to].sort().join('\n');
        if (lines.has(key)) continue;
        lines.set(key, { source: n.path, target: to });
        nodes.get(n.path).links++; nodes.get(to).links++;
      }
      return { nodes: [...nodes.values()], links: [...lines.values()] };
    }
    /** The shortest link text that still leads to a note from everywhere. */
    linkTo(path) {
      const isNote = this.notes.has(path), same = this.#names().short.get(isNote ? bare(nameOf(path)) : nameOf(path).toLowerCase()) || [];
      return same.length > 1 ? (isNote ? path.replace(NOTE, '') : path) : isNote ? stem(path) : nameOf(path);
    }
    /** Moves or renames a note or file and mends every link to it. Returns the paths of notes whose text changed. */
    rename(old, path) {
      if (old === path) return [];
      if (this.notes.has(path) || this.files.has(path)) throw new Error(`${path} already exists`);
      const led = new Map(); // note -> its links as they lead now
      for (const n of this.notes.values()) led.set(n.path, n.links.map((l) => this.resolve(l.target, n.path)));
      if (this.notes.has(old)) { const { text } = this.notes.get(old); this.notes.delete(old); this.set(path, text); led.set(path, led.get(old)); led.delete(old); } else { this.files.delete(old); this.addFile(path); }
      const changed = [];
      for (const [from, targets] of led) {
        const n = this.notes.get(from);
        let text = n.text;
        for (let i = n.links.length - 1; i >= 0; i--) {
          const l = n.links[i], goal = targets[i] === old ? path : targets[i];
          if (!goal || !l.target || this.resolve(l.target, from) === goal) continue;
          const isNote = this.notes.has(goal), to = this.linkTo(goal), head = l.heading ? `#${l.heading}` : '';
          const url = (s) => encodeURI(s).replace(/[()#?]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
          text = text.slice(0, l.from) + (l.wiki ? `${l.embed ? '!' : ''}[[${to}${head}${l.alias ? `|${l.alias}` : ''}]]` : `${l.embed ? '!' : ''}[${l.alias}](${url(isNote ? `${to}.md` : to)}${l.heading ? `#${url(l.heading)}` : ''})`) + text.slice(l.to);
        }
        if (text !== n.text) { this.set(from, text); changed.push(from); }
      }
      return changed;
    }
  }
  function lineAt(text, at) { const a = text.lastIndexOf('\n', at - 1) + 1, b = text.indexOf('\n', at); return text.slice(a, b < 0 ? undefined : b).trim().slice(0, 240); }
  /** The part of a note under one heading, up to the next of the same level. */
  function section(text, heading) {
    const { headings } = parse(text), norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(), i = headings.findIndex((h) => norm(h.text) === norm(heading));
    if (i < 0) return null;
    const next = headings.slice(i + 1).find((h) => h.level <= headings[i].level);
    return { from: headings[i].at, to: next ? next.at : text.length };
  }
  /** Fills {{title}}, {{date}}, {{time}} and {{date:YYYY-MM-DD}} in a template. */
  function fill(template, { title = '', now = new Date() } = {}) {
    return template.replace(/\{\{\s*(title|date|time)(?::([^}]+))?\s*\}\}/gi, (_, k, f) => (k.toLowerCase() === 'title' ? title : date(now, f?.trim() || (k.toLowerCase() === 'date' ? 'YYYY-MM-DD' : 'HH:mm'))));
  }
  function date(d, format = 'YYYY-MM-DD') {
    const z = (n) => String(n).padStart(2, '0'), word = (o) => d.toLocaleDateString('en-GB', o);
    const v = { YYYY: d.getFullYear(), MMMM: word({ month: 'long' }), MMM: word({ month: 'short' }), MM: z(d.getMonth() + 1), M: d.getMonth() + 1, DD: z(d.getDate()), D: d.getDate(), dddd: word({ weekday: 'long' }), ddd: word({ weekday: 'short' }), HH: z(d.getHours()), mm: z(d.getMinutes()), ss: z(d.getSeconds()) };
    return format.replace(/YYYY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|mm|ss/g, (k) => v[k]);
  }
  /** A name every system can store as a file. */
  const fileName = (title) => title.replace(/[\\/:*?"<>|#^[\]%]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 100).trim() || 'Untitled';

  globalThis.Vault = Object.assign(Vault, { parse, links, properties, setProperties, section, fill, date, fileName, nameOf, folderOf, stem, NOTE });
})();
