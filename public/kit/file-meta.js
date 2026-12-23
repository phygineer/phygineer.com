/*
 * Reads, edits and removes the details stored inside picture files (JPEG, PNG, WebP, GIF).
 * Works on bytes and never touches the picture itself, so nothing is compressed again.
 *
 *   FileMeta.read(bytes)            { kind, editable, fields, location, groups: [{ name, rows: [{ label, value, personal }] }], xmp }
 *   FileMeta.write(bytes, changes)  changes: { title, description, author, copyright, comment, date, removeLocation }
 *   FileMeta.clean(bytes)           removes everything except what is needed to show the picture
 */
(function () {
  'use strict';
  const latin = (b) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };
  const bytesOf = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
  const utf8 = (s) => new TextEncoder().encode(s);
  function text(b) {
    let end = b.length;
    while (end && !b[end - 1]) end--;
    b = b.subarray(0, end);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return latin(b); }
  }
  const join = (parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  };
  const starts = (b, s, at = 0) => { for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false; return b.length >= at + s.length; };
  const be32 = (n) => new Uint8Array([n >>> 24, n >>> 16, n >>> 8, n]);
  const le32 = (n) => new Uint8Array([n, n >>> 8, n >>> 16, n >>> 24]);
  const viewOf = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

  // ---------- Exif (a small TIFF file) ----------
  const TAGS = {
    0x0100: 'Width', 0x0101: 'Height', 0x0102: 'Bits per sample', 0x0103: 'Compression', 0x0106: 'Colour model', 0x010e: 'Description', 0x010f: 'Camera maker', 0x0110: 'Camera model',
    0x0112: 'Orientation', 0x0115: 'Samples per pixel', 0x011a: 'Horizontal resolution', 0x011b: 'Vertical resolution', 0x0128: 'Resolution unit', 0x0131: 'Software', 0x0132: 'Changed',
    0x013b: 'Author', 0x013c: 'Computer', 0x0201: 'Thumbnail position', 0x0202: 'Thumbnail size', 0x0213: 'YCbCr positioning', 0x4746: 'Rating', 0x8298: 'Copyright',
    0x829a: 'Exposure time', 0x829d: 'Aperture', 0x8822: 'Exposure program', 0x8827: 'ISO', 0x8830: 'Sensitivity type', 0x8832: 'Recommended exposure index', 0x9000: 'Exif version', 0x9003: 'Taken', 0x9004: 'Digitised',
    0x9010: 'Time zone (changed)', 0x9011: 'Time zone (taken)', 0x9012: 'Time zone (digitised)', 0x9101: 'Components', 0x9102: 'Compressed bits per pixel', 0x9201: 'Shutter speed value', 0x9202: 'Aperture value', 0x9203: 'Brightness value',
    0x9204: 'Exposure compensation', 0x9205: 'Largest aperture', 0x9206: 'Subject distance', 0x9207: 'Metering', 0x9208: 'Light source', 0x9209: 'Flash', 0x920a: 'Focal length', 0x9214: 'Subject area', 0x927c: 'Maker notes', 0x9286: 'Comment',
    0x9290: 'Fraction of a second (changed)', 0x9291: 'Fraction of a second (taken)', 0x9292: 'Fraction of a second (digitised)', 0x9c9b: 'Title', 0x9c9c: 'Windows comment', 0x9c9d: 'Windows author', 0x9c9e: 'Keywords', 0x9c9f: 'Subject',
    0xa000: 'FlashPix version', 0xa001: 'Colour space', 0xa002: 'Original width', 0xa003: 'Original height', 0xa20e: 'Focal plane horizontal resolution', 0xa20f: 'Focal plane vertical resolution', 0xa210: 'Focal plane unit', 0xa215: 'Exposure index', 0xa217: 'Sensor type', 0xa300: 'File source', 0xa301: 'Scene type',
    0xa401: 'Special processing', 0xa402: 'Exposure mode', 0xa403: 'White balance', 0xa404: 'Digital zoom', 0xa405: 'Focal length (35 mm)', 0xa406: 'Scene', 0xa407: 'Gain', 0xa408: 'Contrast', 0xa409: 'Saturation', 0xa40a: 'Sharpness', 0xa40c: 'Subject distance range',
    0xa420: 'Picture ID', 0xa430: 'Camera owner', 0xa431: 'Camera serial number', 0xa432: 'Lens range', 0xa433: 'Lens maker', 0xa434: 'Lens model', 0xa435: 'Lens serial number', 0xa460: 'Composite picture',
  };
  const GPS = {
    0: 'GPS version', 1: 'North or south', 2: 'Latitude', 3: 'East or west', 4: 'Longitude', 5: 'Above or below sea level', 6: 'Altitude', 7: 'Time (UTC)', 8: 'Satellites', 9: 'Status', 10: 'Measure mode', 11: 'Precision', 12: 'Speed unit', 13: 'Speed', 14: 'Track reference', 15: 'Track',
    16: 'Direction reference', 17: 'Direction', 18: 'Map datum', 19: 'Destination north or south', 20: 'Destination latitude', 21: 'Destination east or west', 22: 'Destination longitude', 23: 'Destination bearing reference', 24: 'Destination bearing', 25: 'Destination distance unit', 26: 'Destination distance', 27: 'Method', 28: 'Area', 29: 'Date', 31: 'Accuracy (m)',
  };
  const NAMES = {
    0x0112: { 1: 'Normal', 2: 'Mirrored', 3: 'Upside down', 4: 'Upside down, mirrored', 5: 'Turned left, mirrored', 6: 'Turned right', 7: 'Turned right, mirrored', 8: 'Turned left' },
    0x0128: { 1: 'None', 2: 'Per inch', 3: 'Per centimetre' }, 0xa210: { 1: 'None', 2: 'Per inch', 3: 'Per centimetre' }, 0x0213: { 1: 'Centred', 2: 'Co-sited' },
    0x8822: { 1: 'Manual', 2: 'Program', 3: 'Aperture priority', 4: 'Shutter priority', 5: 'Creative', 6: 'Action', 7: 'Portrait', 8: 'Landscape' },
    0x9207: { 1: 'Average', 2: 'Centre-weighted', 3: 'Spot', 4: 'Multi-spot', 5: 'Pattern', 6: 'Partial' },
    0x9208: { 0: 'Unknown', 1: 'Daylight', 2: 'Fluorescent', 3: 'Tungsten', 4: 'Flash', 9: 'Fine weather', 10: 'Cloudy', 11: 'Shade' },
    0xa001: { 1: 'sRGB', 65535: 'Other (see colour profile)' }, 0xa402: { 0: 'Auto', 1: 'Manual', 2: 'Auto bracket' }, 0xa403: { 0: 'Auto', 1: 'Manual' }, 0xa406: { 0: 'Standard', 1: 'Landscape', 2: 'Portrait', 3: 'Night' },
  };
  const PERSONAL = new Set([0x013b, 0x013c, 0x9c9d, 0xa420, 0xa430, 0xa431, 0xa435, 0x927c, 0x8298]);
  const SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

  function readTiff(b) {
    if (b.length < 8) return null;
    const le = b[0] === 0x49 && b[1] === 0x49;
    if (!le && !(b[0] === 0x4d && b[1] === 0x4d)) return null;
    const v = viewOf(b);
    if (v.getUint16(2, le) !== 42) return null;
    const dirs = [], seen = new Set();
    const dir = (at, name) => {
      if (!at || at + 2 > b.length || seen.has(at) || dirs.length > 12) return;
      seen.add(at);
      const n = v.getUint16(at, le), d = { name, at, entries: [], next: 0 };
      if (at + 2 + n * 12 > b.length) return;
      dirs.push(d);
      for (let i = 0; i < n; i++) {
        const e = at + 2 + i * 12, type = v.getUint16(e + 2, le), count = v.getUint32(e + 4, le), len = (SIZE[type] || 0) * count;
        const start = len <= 4 ? e + 8 : v.getUint32(e + 8, le);
        if (!len || start + len > b.length) continue;
        d.entries.push({ tag: v.getUint16(e, le), type, count, start, len, raw: b.slice(e, e + 12) });
      }
      if (at + 6 + n * 12 <= b.length) d.next = v.getUint32(at + 2 + n * 12, le);
      const link = (tag, to) => { const e = d.entries.find((x) => x.tag === tag); if (e) dir(numbers(b, le, e)[0], to); };
      if (name === 'image' || name === 'photo') { link(0x8769, 'photo'); link(0x8825, 'gps'); link(0xa005, 'interop'); }
      if (name === 'image') dir(d.next, 'thumbnail');
    };
    dir(v.getUint32(4, le), 'image');
    return dirs.length ? { b, le, dirs } : null;
  }
  function numbers(b, le, e) {
    const v = viewOf(b), out = [];
    for (let i = 0; i < Math.min(e.count, 64); i++) {
      const at = e.start + i * SIZE[e.type];
      out.push({ 1: () => v.getUint8(at), 3: () => v.getUint16(at, le), 4: () => v.getUint32(at, le), 5: () => v.getUint32(at, le) / v.getUint32(at + 4, le), 6: () => v.getInt8(at), 7: () => v.getUint8(at), 8: () => v.getInt16(at, le), 9: () => v.getInt32(at, le), 10: () => v.getInt32(at, le) / v.getInt32(at + 4, le), 11: () => v.getFloat32(at, le), 12: () => v.getFloat64(at, le), 13: () => v.getUint32(at, le) }[e.type]?.());
    }
    return out;
  }
  const neat = (n) => (Number.isFinite(n) ? String(Math.round(n * 10000) / 10000) : 'unknown');
  function show(t, e, gps) {
    const part = t.b.subarray(e.start, e.start + e.len);
    if (e.type === 2) return text(part);
    if (!gps && e.tag >= 0x9c9b && e.tag <= 0x9c9f) return new TextDecoder('utf-16le').decode(part).replace(/\0+$/, '');
    if (e.tag === 0x9286 && !gps || gps && (e.tag === 27 || e.tag === 28)) {
      const code = latin(part.subarray(0, 8));
      return code.startsWith('UNICODE') ? new TextDecoder(t.le ? 'utf-16le' : 'utf-16be').decode(part.subarray(8)).replace(/\0+$/, '').trim() : text(part.subarray(8)).trim();
    }
    if (!gps && (e.tag === 0x9000 || e.tag === 0xa000)) return latin(part).replace(/^0?(\d)(\d)(\d)?.*/, '$1.$2$3');
    if (e.type === 7 && e.len > 16 || !gps && e.tag === 0x927c) return `${e.len} bytes`;
    const n = numbers(t.b, t.le, e), one = n[0];
    if (gps) {
      if ([2, 4, 20, 22].includes(e.tag)) return `${neat(n[0])}° ${neat(n[1])}′ ${neat(n[2])}″`;
      if (e.tag === 7) return n.map((x) => String(Math.floor(x)).padStart(2, '0')).join(':');
      if (e.tag === 5) return one === 1 ? 'Below' : 'Above';
      if (e.tag === 6) return `${neat(one)} m`;
      if (e.tag === 0) return n.join('.');
    } else {
      if (NAMES[e.tag]) return NAMES[e.tag][one] || String(one);
      if (e.tag === 0x829a) return one > 0 && one < 0.4 ? `1/${Math.round(1 / one)} s` : `${neat(one)} s`;
      if (e.tag === 0x829d) return `f/${neat(one)}`;
      if (e.tag === 0x920a || e.tag === 0xa405) return `${neat(one)} mm`;
      if (e.tag === 0x9204) return `${one > 0 ? '+' : ''}${neat(one)} EV`;
      if (e.tag === 0x9209) return `${one & 1 ? 'Fired' : 'Did not fire'} (${one})`;
    }
    return n.map(neat).join(', ') + (e.count > 64 ? ` … (${e.count} values)` : '');
  }
  const hexTag = (n) => '0x' + n.toString(16).padStart(4, '0');
  const DIRS = { image: 'Picture', photo: 'Camera and exposure', gps: 'Location', interop: 'Compatibility', thumbnail: 'Small preview inside the file' };
  function tiffGroups(t) {
    return t.dirs.map((d) => ({
      name: DIRS[d.name],
      rows: d.entries.filter((e) => ![0x8769, 0x8825, 0xa005].includes(e.tag) || d.name === 'gps').map((e) => {
        const gps = d.name === 'gps', known = (gps ? GPS : TAGS)[e.tag];
        return { label: known || `Tag ${hexTag(e.tag)}`, value: show(t, e, gps), personal: gps || PERSONAL.has(e.tag) };
      }),
    }));
  }
  const entry = (t, dirName, tag) => t?.dirs.find((d) => d.name === dirName)?.entries.find((e) => e.tag === tag);
  const value = (t, dirName, tag) => { const e = entry(t, dirName, tag); return e ? show(t, e, dirName === 'gps') : ''; };
  function place(t) {
    const get = (tag) => { const e = entry(t, 'gps', tag); return e && numbers(t.b, t.le, e); };
    const lat = get(2), lon = get(4);
    if (!lat || !lon) return null;
    const deg = (n) => n[0] + (n[1] || 0) / 60 + (n[2] || 0) / 3600;
    const la = deg(lat) * (value(t, 'gps', 1).startsWith('S') ? -1 : 1), lo = deg(lon) * (value(t, 'gps', 3).startsWith('W') ? -1 : 1);
    return Number.isFinite(la) && Number.isFinite(lo) ? { lat: Math.round(la * 1e6) / 1e6, lon: Math.round(lo * 1e6) / 1e6 } : null;
  }
  const emptyTiff = () => new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const ascii = (s) => ({ type: 2, data: join([utf8(s), new Uint8Array(1)]) });
  const wide = (s) => { const d = new Uint8Array(s.length * 2 + 2); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); d[i * 2] = c; d[i * 2 + 1] = c >> 8; } return { type: 1, data: d }; };
  /**
   * Change entries of one directory. The new directory goes at the end so every other position,
   * including those in maker notes, stays valid. Replaced values are blanked.
   */
  function changeDir(b, name, changes) {
    const t = readTiff(b);
    if (!t) return b;
    const { le } = t, d = t.dirs.find((x) => x.name === name), u16 = (n) => (le ? [n & 255, n >> 8] : [n >> 8, n & 255]), u32 = (n) => [...(le ? le32(n) : be32(n))];
    b = b.slice();
    const gone = d.entries.filter((e) => e.tag in changes);
    for (const e of gone) b.fill(0, e.start, e.start + e.len);
    const base = b.length + (b.length % 2), kept = d.entries.filter((e) => !(e.tag in changes)).map((e) => ({ tag: e.tag, raw: e.raw }));
    const added = Object.entries(changes).filter(([, c]) => c).map(([tag, c]) => ({ tag: +tag, ...c }));
    const all = [...kept, ...added].sort((x, y) => x.tag - y.tag);
    const table = [...u16(all.length)], extra = [];
    let at = base + 2 + all.length * 12 + 4;
    for (const e of all) {
      if (e.raw) { table.push(...e.raw); continue; }
      const count = e.data.length / SIZE[e.type];
      table.push(...u16(e.tag), ...u16(e.type), ...u32(count));
      if (e.data.length <= 4) table.push(...e.data, ...new Array(4 - e.data.length).fill(0));
      else { table.push(...u32(at)); const even = e.data.length % 2 ? join([e.data, new Uint8Array(1)]) : e.data; extra.push(even); at += even.length; }
    }
    table.push(...u32(d.next));
    b.fill(0, d.at, d.at + 2 + viewOf(b).getUint16(d.at, le) * 12 + 4);
    const out = join([b, new Uint8Array(base - b.length), new Uint8Array(table), ...extra]);
    if (name === 'image') { out.set(u32(base), 4); return out; }
    return changeDir(out, 'image', { 0x8769: { type: 4, data: new Uint8Array(u32(base)) } });
  }
  function editTiff(b, c) {
    b ||= emptyTiff();
    const has = (k) => c[k] !== undefined, set = {}, put = (tag, v, make) => { set[tag] = v ? make(v) : null; };
    if (has('title')) put(0x9c9b, c.title, wide);
    if (has('description')) put(0x010e, c.description, ascii);
    if (has('author')) { put(0x013b, c.author, ascii); set[0x9c9d] = null; }
    if (has('copyright')) put(0x8298, c.copyright, ascii);
    if (has('comment')) put(0x9c9c, c.comment, wide);
    const t = readTiff(b);
    if (!t) return b;
    if (c.removeLocation) {
      const gps = t.dirs.find((d) => d.name === 'gps');
      if (gps) {
        b = b.slice();
        for (const e of gps.entries) b.fill(0, e.start, e.start + e.len);
        b.fill(0, gps.at, gps.at + 2 + viewOf(b).getUint16(gps.at, t.le) * 12);
      }
      set[0x8825] = null;
    }
    const photo = {};
    if (has('date')) photo[0x9003] = c.date ? ascii(exifDate(c.date)) : null;
    if (has('comment')) photo[0x9286] = null;
    if (Object.keys(photo).length) {
      if (t.dirs.some((d) => d.name === 'photo')) b = changeDir(b, 'photo', photo);
      else if (photo[0x9003]) {
        const at = b.length + (b.length % 2), le = t.le;
        b = join([b, new Uint8Array(at - b.length), new Uint8Array(6)]);
        b = changeDir(b, 'image', { 0x8769: { type: 4, data: le ? le32(at) : be32(at) } });
        b = changeDir(b, 'photo', photo);
      }
    }
    return Object.keys(set).length ? changeDir(b, 'image', set) : b;
  }
  const exifDate = (iso) => {
    const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d))?)?/.exec(iso);
    if (!m) throw new Error('A date looks like 2026-12-23T10:30');
    return `${m[1]}:${m[2]}:${m[3]} ${m[4] || '00'}:${m[5] || '00'}:${m[6] || '00'}`;
  };
  const isoDate = (s) => { const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(s); return m && m[1] !== '0000' ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : ''; };
  /** Only the orientation, which the picture needs. */
  const orientationOnly = (n) => new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, n, 0, 0, 0, 0, 0, 0, 0]);
  const orientation = (t) => { const e = entry(t, 'image', 0x0112); return e ? numbers(t.b, t.le, e)[0] : 1; };

  // ---------- XMP (text) ----------
  const unesc = (s) => s.replace(/&(lt|gt|quot|apos|amp|#x?[0-9a-f]+);/gi, (m, k) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[k.toLowerCase()] ?? String.fromCodePoint(Math.min(0x10ffff, parseInt(k.replace(/^#x?/i, ''), /^#x/i.test(k) ? 16 : 10) || 32)));
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const DC = { title: 'title', description: 'description', author: 'creator', copyright: 'rights' };
  const xmpItem = (x, name) => { const m = new RegExp(`<dc:${name}\\b[^>]*>([\\s\\S]*?)</dc:${name}>`).exec(x || ''); return m ? unesc([...m[1].matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/g)].map((k) => k[1]).join(', ') || m[1].replace(/<[^>]+>/g, '')).trim() : ''; };
  function xmpRows(x) {
    const rows = [];
    for (const [, name, v] of x.matchAll(/\s([\w-]+:[\w-]+)="([^"]*)"/g)) if (!/^(xmlns|rdf|x):/.test(name) && v) rows.push([name, v]);
    for (const [, name, v] of x.matchAll(/<([\w-]+:[\w-]+)(?:\s[^>]*)?>([^<]+)<\/\1>/g)) if (name !== 'rdf:li' && v.trim()) rows.push([name, v]);
    for (const [, name, v] of x.matchAll(/<((?!rdf:|x:)[\w-]+:[\w-]+)(?:\s[^>]*)?>\s*<rdf:(?:Bag|Seq|Alt)>([\s\S]*?)<\/rdf:/g)) rows.push([name, [...v.matchAll(/<rdf:li[^>]*>([^<]*)</g)].map((m) => m[1]).join(', ')]);
    return rows.slice(0, 400).map(([label, v]) => ({ label, value: unesc(v.trim()).slice(0, 2000), personal: /GPS|creator|Owner|Serial|DocumentID|InstanceID|City|Country|State|Location|Person|rights/i.test(label) }));
  }
  function editXmp(x, c) {
    const items = [];
    if (!x || !/<\/rdf:RDF>/.test(x)) x = '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
    for (const [key, name] of Object.entries(DC)) {
      if (c[key] === undefined) continue;
      x = x.replace(new RegExp(`<dc:${name}\\b[^>]*/>|<dc:${name}\\b[^>]*>[\\s\\S]*?</dc:${name}>`, 'g'), '');
      if (c[key]) items.push(name === 'creator' ? `<dc:creator><rdf:Seq><rdf:li>${esc(c[key])}</rdf:li></rdf:Seq></dc:creator>` : `<dc:${name}><rdf:Alt><rdf:li xml:lang="x-default">${esc(c[key])}</rdf:li></rdf:Alt></dc:${name}>`);
    }
    const drop = (names) => { x = x.replace(new RegExp(`\\s(?:${names})="[^"]*"`, 'g'), '').replace(new RegExp(`<(${names})\\b[^>]*/>|<(${names})\\b[^>]*>[\\s\\S]*?</\\2>`, 'g'), ''); };
    if (c.removeLocation) drop('exif:GPS\\w+|photoshop:(?:City|State|Country)|Iptc4xmpCore:(?:Location|CountryCode)|Iptc4xmpExt:Location\\w+');
    if (c.date !== undefined) drop('exif:DateTimeOriginal|photoshop:DateCreated');
    if (items.length) x = x.replace('</rdf:RDF>', () => `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">${items.join('')}</rdf:Description></rdf:RDF>`);
    return x;
  }

  // ---------- IPTC (press details inside JPEG) ----------
  const IPTC = { 5: 'Title', 25: 'Keyword', 40: 'Instructions', 55: 'Created', 60: 'Time created', 80: 'Author', 85: 'Author job', 90: 'City', 92: 'Place', 95: 'State', 100: 'Country code', 101: 'Country', 105: 'Headline', 110: 'Credit', 115: 'Source', 116: 'Copyright', 118: 'Contact', 120: 'Description', 122: 'Description writer' };
  function resources(b) { // Photoshop blocks: '8BIM' id name size data
    const out = [];
    let at = 0;
    while (at + 12 <= b.length && starts(b, '8BIM', at)) {
      const nameLen = b[at + 6] + 1, head = at + 6 + nameLen + (nameLen % 2);
      if (head + 4 > b.length) break;
      const size = viewOf(b).getUint32(head), end = head + 4 + size;
      if (end > b.length) break;
      out.push({ id: (b[at + 4] << 8) | b[at + 5], head: b.subarray(at, head), data: b.subarray(head + 4, end) });
      at = end + (size % 2);
    }
    return out;
  }
  function datasets(b) {
    const out = [];
    let at = 0;
    while (at + 5 <= b.length && b[at] === 0x1c) {
      const n = (b[at + 3] << 8) | b[at + 4];
      if (n & 0x8000 || at + 5 + n > b.length) break;
      out.push({ record: b[at + 1], id: b[at + 2], data: b.subarray(at + 5, at + 5 + n), all: b.subarray(at, at + 5 + n) });
      at += 5 + n;
    }
    return out;
  }
  function editIptc(b, c) {
    const drop = new Set([...(c.title !== undefined ? [5, 105] : []), ...(c.author !== undefined ? [80] : []), ...(c.copyright !== undefined ? [116] : []), ...(c.description !== undefined ? [120] : []), ...(c.date !== undefined ? [55, 60] : []), ...(c.removeLocation ? [90, 92, 95, 100, 101] : [])]);
    return join(resources(b).flatMap((r) => {
      const data = r.id === 0x0404 ? join(datasets(r.data).filter((d) => d.record !== 2 || !drop.has(d.id)).map((d) => d.all)) : r.data;
      return [r.head, be32(data.length), data, new Uint8Array(data.length % 2)];
    }));
  }

  // ---------- JPEG ----------
  const EXIF = 'Exif\0\0', XMP = 'http://ns.adobe.com/xap/1.0/\0', XMP_MORE = 'http://ns.adobe.com/xmp/extension/\0', PS = 'Photoshop 3.0\0';
  function jpegParts(b) {
    const parts = [];
    let at = 2;
    while (at + 4 <= b.length) {
      if (b[at] !== 0xff) throw new Error('This JPEG is damaged');
      const m = b[at + 1];
      if (m === 0xff) { at++; continue; }
      if (m === 0xd9) { at += 2; break; }
      const len = (b[at + 2] << 8) | b[at + 3];
      let end = at + 2 + len;
      if (len < 2 || end > b.length) throw new Error('This JPEG is damaged');
      const part = { m, data: b.subarray(at + 4, end) };
      if (m === 0xda) { // Picture data runs until the next real marker.
        while (end < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && !(b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7) && b[end + 1] !== 0xff)) end++;
      }
      part.all = b.subarray(at, end);
      parts.push(part);
      at = end;
    }
    return { parts, tail: b.subarray(at) };
  }
  const segment = (m, ...data) => { const d = join(data); if (d.length > 65533) throw new Error('These details are too long for a JPEG'); return { m, data: d, all: join([new Uint8Array([0xff, m, (d.length + 2) >> 8, (d.length + 2) & 255]), d]) }; };
  const isExif = (p) => p.m === 0xe1 && starts(p.data, EXIF), isXmp = (p) => p.m === 0xe1 && starts(p.data, XMP), isIcc = (p) => p.m === 0xe2 && starts(p.data, 'ICC_PROFILE\0');
  const jpegOut = (parts, tail = new Uint8Array()) => join([new Uint8Array([0xff, 0xd8]), ...parts.map((p) => p.all), new Uint8Array([0xff, 0xd9]), tail]);
  const JPEG = {
    read(b) {
      const { parts, tail } = jpegParts(b), frame = parts.find((p) => p.m >= 0xc0 && p.m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(p.m))?.data;
      const jfif = parts.find((p) => p.m === 0xe0 && starts(p.data, 'JFIF\0'))?.data, out = { rows: [], extra: [] };
      if (frame) {
        const n = frame[5], h = (i) => frame[7 + i * 3];
        out.width = (frame[3] << 8) | frame[4]; out.height = (frame[1] << 8) | frame[2];
        out.rows.push(['Bits per colour', String(frame[0])], ['Colours', { 1: 'Greyscale', 3: 'Colour', 4: 'CMYK' }[n] || String(n)]);
        if (n === 3) out.rows.push(['Colour detail', { '2,2': '4:2:0', '2,1': '4:2:2', '1,1': '4:4:4' }[[(h(0) >> 4) / (h(1) >> 4), (h(0) & 15) / (h(1) & 15)].join()] || 'Other']);
        out.rows.push(['Loading', parts.some((p) => p.m === 0xc2) ? 'Progressive' : 'Baseline']);
      }
      if (jfif) out.rows.push(['Density', `${(jfif[8] << 8) | jfif[9]} × ${(jfif[10] << 8) | jfif[11]}${{ 1: ' per inch', 2: ' per cm' }[jfif[7]] || ' (shape only)'}`]);
      const q = parts.filter((p) => p.m === 0xdb);
      if (q.length) out.rows.push(['Quantisation tables', String(q.length)]);
      if (tail.length) out.rows.push(['Extra data after the picture', `${tail.length} bytes`, true]);
      out.exif = parts.find(isExif)?.data.subarray(6);
      const x = parts.find(isXmp);
      if (x) out.xmp = text(x.data.subarray(XMP.length));
      const icc = parts.filter(isIcc);
      if (icc.length) out.icc = join(icc.map((p) => p.data.subarray(14)));
      const iptc = parts.filter((p) => p.m === 0xed && starts(p.data, PS)).flatMap((p) => resources(p.data.subarray(PS.length))).filter((r) => r.id === 0x0404).flatMap((r) => datasets(r.data)).filter((d) => d.record === 2 && d.id);
      if (iptc.length) out.extra.push({ name: 'Press details (IPTC)', rows: iptc.map((d) => ({ label: IPTC[d.id] || `Field ${d.id}`, value: text(d.data), personal: [80, 90, 92, 95, 100, 101, 116, 118, 122].includes(d.id) })) });
      const notes = parts.filter((p) => p.m === 0xfe);
      if (notes.length) { out.comment = text(notes[0].data); out.extra.push({ name: 'Notes in the file', rows: notes.map((p) => ({ label: 'Comment', value: text(p.data) })) }); }
      const other = parts.filter((p) => p.m >= 0xe1 && p.m <= 0xef && !isExif(p) && !isXmp(p) && !isIcc(p) && !(p.m === 0xed && starts(p.data, PS)));
      if (other.length) out.extra.push({ name: 'Other blocks', rows: other.map((p) => ({ label: `APP${p.m - 0xe0} ${(latin(p.data.subarray(0, 24)).match(/^[\x20-\x7e]+/) || [''])[0]}`.trim(), value: `${p.data.length} bytes` })) });
      return out;
    },
    write(b, c) {
      let { parts, tail } = jpegParts(b);
      const exif = editTiff(parts.find(isExif)?.data.subarray(6), c), x = parts.find(isXmp), xmp = editXmp(x && text(x.data.subarray(XMP.length)), c);
      parts = parts.filter((p) => !isExif(p) && !isXmp(p) && !(c.comment !== undefined && p.m === 0xfe) && !(c.removeLocation && p.m === 0xe1 && starts(p.data, XMP_MORE)))
        .map((p) => (p.m === 0xed && starts(p.data, PS) ? segment(0xed, bytesOf(PS), editIptc(p.data.subarray(PS.length), c)) : p));
      const at = parts[0]?.m === 0xe0 ? 1 : 0;
      parts.splice(at, 0, segment(0xe1, bytesOf(EXIF), exif), segment(0xe1, bytesOf(XMP), utf8(xmp)));
      return jpegOut(parts, c.removeLocation ? undefined : tail); // Phones append a second picture with its own location.
    },
    clean(b) {
      const { parts } = jpegParts(b), turn = orientation(readTiff(parts.find(isExif)?.data.subarray(6) || new Uint8Array()));
      const keep = parts.filter((p) => (p.m < 0xe0 || p.m > 0xef || (p.m === 0xe0 && starts(p.data, 'JFIF\0')) || p.m === 0xee || isIcc(p)) && p.m !== 0xfe);
      if (turn > 1) keep.splice(keep[0]?.m === 0xe0 ? 1 : 0, 0, segment(0xe1, bytesOf(EXIF), orientationOnly(turn)));
      return jpegOut(keep);
    },
  };

  // ---------- PNG ----------
  let table;
  function crc(b) {
    table ||= Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
    let c = -1;
    for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  }
  function pngChunks(b) {
    const out = [], v = viewOf(b);
    for (let at = 8; at + 12 <= b.length;) {
      const n = v.getUint32(at), end = at + 12 + n;
      if (end > b.length) throw new Error('This PNG is damaged');
      const type = latin(b.subarray(at + 4, at + 8));
      out.push({ type, data: b.subarray(at + 8, end - 4), all: b.subarray(at, end) });
      at = end;
      if (type === 'IEND') return out;
    }
    throw new Error('This PNG is damaged');
  }
  const chunk = (type, data) => { const body = join([bytesOf(type), data]); return { type, data, all: join([be32(data.length), body, be32(crc(body))]) }; };
  const itxt = (key, s) => chunk('iTXt', join([bytesOf(key), new Uint8Array(5), utf8(s)]));
  function pngText(c) {
    const zero = c.data.indexOf(0), key = latin(c.data.subarray(0, zero));
    if (c.type === 'tEXt') return { key, value: latin(c.data.subarray(zero + 1)) };
    if (c.type === 'zTXt') return { key, value: null, bytes: c.data.length };
    let at = zero + 3;
    at = c.data.indexOf(0, at) + 1;
    at = c.data.indexOf(0, at) + 1;
    return { key, value: c.data[zero + 1] ? null : text(c.data.subarray(at)), bytes: c.data.length };
  }
  const isText = (c) => ['tEXt', 'iTXt', 'zTXt'].includes(c.type), PNG_KEYS = { title: 'Title', description: 'Description', author: 'Author', copyright: 'Copyright', comment: 'Comment', date: 'Creation Time' }, XKEY = 'XML:com.adobe.xmp';
  const PNG = {
    read(b) {
      const list = pngChunks(b), head = list[0].data, v = viewOf(head), out = { width: v.getUint32(0), height: v.getUint32(4), rows: [], extra: [] };
      out.rows.push(['Bits per colour', String(head[8])], ['Colours', { 0: 'Greyscale', 2: 'Colour', 3: 'Palette', 4: 'Greyscale with transparency', 6: 'Colour with transparency' }[head[9]] || ''], ['Loading', head[12] ? 'Interlaced' : 'Normal']);
      const get = (t) => list.find((c) => c.type === t)?.data, phys = get('pHYs'), time = get('tIME'), frames = get('acTL');
      if (phys) { const p = viewOf(phys); out.rows.push(['Density', phys[8] ? `${Math.round(p.getUint32(0) * 0.0254)} × ${Math.round(p.getUint32(4) * 0.0254)} per inch` : `${p.getUint32(0)} : ${p.getUint32(4)}`]); }
      if (time) out.rows.push(['Changed', `${(time[0] << 8) | time[1]}-${[time[2], time[3]].map((n) => String(n).padStart(2, '0')).join('-')} ${[time[4], time[5], time[6]].map((n) => String(n).padStart(2, '0')).join(':')} UTC`]);
      if (frames) out.rows.push(['Animation frames', String(viewOf(frames).getUint32(0))]);
      if (get('sRGB')) out.rows.push(['Colour space', 'sRGB']);
      const profile = get('iCCP');
      if (profile) out.rows.push(['Colour profile', latin(profile.subarray(0, profile.indexOf(0)))]);
      out.exif = get('eXIf');
      const words = list.filter(isText).map(pngText);
      out.xmp = words.find((w) => w.key === XKEY)?.value || undefined;
      out.named = Object.fromEntries(words.filter((w) => w.value !== null).map((w) => [w.key, w.value]));
      const plain = words.filter((w) => w.key !== XKEY);
      if (plain.length) out.extra.push({ name: 'Text in the file', rows: plain.map((w) => ({ label: w.key, value: w.value ?? `Compressed, ${w.bytes} bytes`, personal: /author|copyright|source/i.test(w.key) })) });
      const known = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'fdAT', 'fcTL', 'tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME', 'pHYs', 'acTL', 'sRGB', 'iCCP']), other = list.filter((c) => !known.has(c.type));
      if (other.length) out.extra.push({ name: 'Other blocks', rows: other.map((c) => ({ label: c.type, value: `${c.data.length} bytes` })) });
      return out;
    },
    write(b, c) {
      let list = pngChunks(b);
      const old = list.find((k) => k.type === 'eXIf'), edited = Object.keys(PNG_KEYS).filter((k) => c[k] !== undefined);
      const xmp = list.filter(isText).map(pngText).find((w) => w.key === XKEY);
      const drop = new Set([XKEY, ...edited.map((k) => PNG_KEYS[k])]);
      list = list.filter((k) => k.type !== 'eXIf' && !(isText(k) && drop.has(pngText(k).key)));
      const add = [chunk('eXIf', editTiff(old?.data, c)), itxt(XKEY, editXmp(xmp?.value, c)), ...edited.filter((k) => c[k]).map((k) => itxt(PNG_KEYS[k], c[k]))];
      list.splice(1, 0, ...add);
      return join([b.subarray(0, 8), ...list.map((k) => k.all)]);
    },
    clean(b) {
      const list = pngChunks(b), turn = orientation(readTiff(list.find((k) => k.type === 'eXIf')?.data || new Uint8Array()));
      const keep = list.filter((k) => /^[A-Z]/.test(k.type) || ['tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'mDCV', 'cLLI', 'sBIT', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT'].includes(k.type));
      if (turn > 1) keep.splice(1, 0, chunk('eXIf', orientationOnly(turn)));
      return join([b.subarray(0, 8), ...keep.map((k) => k.all)]);
    },
  };

  // ---------- WebP ----------
  function riff(b) {
    const out = [], v = viewOf(b);
    for (let at = 12; at + 8 <= b.length;) {
      const n = v.getUint32(at + 4, true), end = at + 8 + n;
      if (end > b.length) throw new Error('This WebP is damaged');
      out.push({ type: latin(b.subarray(at, at + 4)), data: b.subarray(at + 8, end) });
      at = end + (n % 2);
    }
    return out;
  }
  function webpSize(list) {
    const x = list.find((c) => c.type === 'VP8X')?.data;
    if (x) return [1 + (x[4] | (x[5] << 8) | (x[6] << 16)), 1 + (x[7] | (x[8] << 8) | (x[9] << 16))];
    const l = list.find((c) => c.type === 'VP8L')?.data;
    if (l) return [1 + (l[1] | ((l[2] & 63) << 8)), 1 + ((l[2] >> 6) | (l[3] << 2) | ((l[4] & 15) << 10))];
    const y = list.find((c) => c.type === 'VP8 ')?.data;
    return y ? [(y[6] | (y[7] << 8)) & 0x3fff, (y[8] | (y[9] << 8)) & 0x3fff] : [0, 0];
  }
  function webpOut(list) {
    const has = (t) => list.some((c) => c.type === t), [w, h] = webpSize(list), l = list.find((c) => c.type === 'VP8L')?.data, x = list.find((c) => c.type === 'VP8X');
    if (x || has('EXIF') || has('XMP ')) {
      const alpha = x ? x.data[0] & 16 : l && l[4] & 16;
      const flags = (has('ICCP') ? 32 : 0) | (alpha ? 16 : 0) | (has('EXIF') ? 8 : 0) | (has('XMP ') ? 4 : 0) | (has('ANIM') ? 2 : 0);
      list = [{ type: 'VP8X', data: new Uint8Array([flags, 0, 0, 0, (w - 1) & 255, ((w - 1) >> 8) & 255, (w - 1) >> 16, (h - 1) & 255, ((h - 1) >> 8) & 255, (h - 1) >> 16]) }, ...list.filter((c) => c !== x)];
    }
    const body = join(list.flatMap((c) => [bytesOf(c.type), le32(c.data.length), c.data, new Uint8Array(c.data.length % 2)]));
    return join([bytesOf('RIFF'), le32(body.length + 4), bytesOf('WEBP'), body]);
  }
  const webpExif = (d) => (d && starts(d, EXIF) ? d.subarray(6) : d);
  const WEBP = {
    read(b) {
      const list = riff(b), [width, height] = webpSize(list), get = (t) => list.find((c) => c.type === t)?.data;
      const frames = list.filter((c) => c.type === 'ANMF').length, x = get('XMP ');
      return { width, height, exif: webpExif(get('EXIF')), xmp: x && text(x), icc: get('ICCP'), extra: [], rows: [['Compression', get('VP8L') ? 'Lossless' : get('VP8 ') ? 'Lossy' : 'Animated'], ...(frames ? [['Animation frames', String(frames)]] : [])] };
    },
    write(b, c) {
      const list = riff(b), x = list.find((k) => k.type === 'XMP ')?.data;
      return webpOut([...list.filter((k) => k.type !== 'EXIF' && k.type !== 'XMP '), { type: 'EXIF', data: editTiff(webpExif(list.find((k) => k.type === 'EXIF')?.data), c) }, { type: 'XMP ', data: utf8(editXmp(x && text(x), c)) }]);
    },
    clean(b) {
      const list = riff(b), turn = orientation(readTiff(webpExif(list.find((k) => k.type === 'EXIF')?.data) || new Uint8Array()));
      return webpOut([...list.filter((k) => ['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF', 'ICCP'].includes(k.type)), ...(turn > 1 ? [{ type: 'EXIF', data: orientationOnly(turn) }] : [])]);
    },
  };
  const GIF = { read(b) { return { width: b[6] | (b[7] << 8), height: b[8] | (b[9] << 8), rows: [['Version', latin(b.subarray(3, 6))]], extra: [] }; } };

  // ---------- Together ----------
  const kindOf = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'JPEG' : starts(b, '\x89PNG\r\n\x1a\n') ? 'PNG' : starts(b, 'RIFF') && starts(b, 'WEBP', 8) ? 'WebP' : starts(b, 'GIF8') ? 'GIF' : null);
  const CODE = { JPEG, PNG, WebP: WEBP, GIF };
  function iccName(b) {
    const v = viewOf(b);
    if (b.length < 132) return '';
    for (let i = 0, n = Math.min(100, v.getUint32(128)); i < n && 144 + i * 12 <= b.length; i++) {
      if (!starts(b, 'desc', 132 + i * 12)) continue;
      const at = v.getUint32(136 + i * 12);
      if (at + 28 > b.length) return '';
      if (starts(b, 'desc', at)) return latin(b.subarray(at + 12, at + 12 + v.getUint32(at + 8))).replace(/\0.*$/s, '');
      if (starts(b, 'mluc', at)) return new TextDecoder('utf-16be').decode(b.subarray(at + v.getUint32(at + 24), at + v.getUint32(at + 24) + v.getUint32(at + 20)));
    }
    return '';
  }
  function read(bytes) {
    const kind = kindOf(bytes);
    if (!kind) return null;
    const r = CODE[kind].read(bytes), t = r.exif?.length ? readTiff(r.exif) : null, named = r.named || {};
    const { width, height } = r, k = (() => { let a = width, b = height; while (b) [a, b] = [b, a % b]; return a || 1; })();
    const rows = [['Format', kind], ['Size', `${width} × ${height} pixels`], ['Megapixels', neat(Math.round((width * height) / 1e4) / 100)], ['Shape', `${width / k}:${height / k}`], ...r.rows];
    if (r.icc) rows.push(['Colour profile', iccName(r.icc) || `${r.icc.length} bytes`]);
    const location = t && place(t);
    const groups = [{ name: 'Picture file', rows: rows.map(([label, v, personal]) => ({ label, value: v, personal: Boolean(personal) })) }];
    if (t) groups.push(...tiffGroups(t));
    if (location) groups.find((g) => g.name === DIRS.gps).rows.unshift({ label: 'Coordinates', value: `${location.lat}, ${location.lon}`, personal: true });
    groups.push(...r.extra);
    if (r.xmp) groups.push({ name: 'Editing details (XMP)', rows: xmpRows(r.xmp) });
    return {
      kind, width, height, location, xmp: r.xmp || '', editable: kind !== 'GIF', groups: groups.filter((g) => g.rows.length),
      fields: {
        title: xmpItem(r.xmp, 'title') || named.Title || value(t, 'image', 0x9c9b), description: xmpItem(r.xmp, 'description') || named.Description || value(t, 'image', 0x010e),
        author: xmpItem(r.xmp, 'creator') || named.Author || value(t, 'image', 0x013b), copyright: xmpItem(r.xmp, 'rights') || named.Copyright || value(t, 'image', 0x8298),
        comment: named.Comment || r.comment || value(t, 'image', 0x9c9c) || value(t, 'photo', 0x9286), date: isoDate(value(t, 'photo', 0x9003)),
      },
    };
  }
  function run(name, bytes, changes) {
    const kind = kindOf(bytes);
    if (!CODE[kind]?.[name]) throw new Error('Details in this kind of file cannot be changed');
    return CODE[kind][name](bytes, changes);
  }
  globalThis.FileMeta = { read, write: (bytes, changes) => run('write', bytes, changes), clean: (bytes) => run('clean', bytes), kindOf };
})();
