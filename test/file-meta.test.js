import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import '../public/kit/file-meta.js';

const { FileMeta } = globalThis;
const cat = (...p) => Uint8Array.from(p.flatMap((x) => (typeof x === 'string' ? [...Buffer.from(x, 'latin1')] : [...x])));
const has = (bytes, s) => Buffer.from(bytes).includes(Buffer.from(s));
const u16 = (n) => [n & 255, n >> 8], u32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];

/** A little-endian Exif block: camera, author, orientation, date, maker notes with a position, and a location. */
function exif() {
  const out = [], put = (at, b) => { for (let i = 0; i < b.length; i++) out[at + i] = b[i]; };
  const dir = (at, list, next = 0) => put(at, [...u16(list.length), ...list.flatMap(([t, k, n, v]) => [...u16(t), ...u16(k), ...u32(n), ...(Array.isArray(v) ? v : u32(v))]), ...u32(next)]);
  put(0, [0x49, 0x49, 42, 0, ...u32(8)]);
  dir(8, [[0x010f, 2, 8, 100], [0x0112, 3, 1, 6], [0x013b, 2, 9, 110], [0x8769, 4, 1, 130], [0x8825, 4, 1, 220]]);
  put(100, cat('TestCam\0')); put(110, cat('Old Name\0'));
  dir(130, [[0x829a, 5, 1, 180], [0x9003, 2, 20, 190], [0x927c, 7, 8, 212]]);
  put(180, [...u32(1), ...u32(125)]); put(190, cat('2026:01:02 03:04:05\0')); put(212, cat('MAKERNOT'));
  dir(220, [[1, 2, 2, [78, 0, 0, 0]], [2, 5, 3, 280], [3, 2, 2, [87, 0, 0, 0]], [4, 5, 3, 304]]);
  put(280, [18, 1, 30, 1, 0, 1].flatMap(u32)); put(304, [73, 1, 51, 1, 0, 1].flatMap(u32));
  return Uint8Array.from(Array.from({ length: 328 }, (_, i) => out[i] || 0));
}
const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="r"><rdf:Description exif:GPSLatitude="18,30N" xmp:Rating="4"><dc:creator><rdf:Seq><rdf:li>Old Name</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>';
const seg = (m, ...d) => { const b = cat(...d); return cat([0xff, m, (b.length + 2) >> 8, (b.length + 2) & 255], b); };
const iptc = cat('8BIM', [4, 4, 0, 0], [0, 0, 0, 20], [0x1c, 2, 90, 0, 4], 'Pune', [0x1c, 2, 80, 0, 6], 'Oldies');
const scan = cat([0xff, 0xda, 0, 4, 1, 2], [9, 9, 0xff, 0, 9, 0xff, 0xd0, 7]);
const jpeg = cat([0xff, 0xd8], seg(0xe0, 'JFIF\0', [1, 1, 1, 0, 72, 0, 72, 0, 0]), seg(0xe1, 'Exif\0\0', exif()), seg(0xe1, 'http://ns.adobe.com/xap/1.0/\0', XMP), seg(0xe2, 'ICC_PROFILE\0', [1, 1], 'colours'),
  seg(0xed, 'Photoshop 3.0\0', iptc), seg(0xfe, 'secret note'), seg(0xc0, [8, 0, 60, 0, 80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]), scan, [0xff, 0xd9], 'second picture with GPS');

let crcTable;
const crc = (b) => { crcTable ||= Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }); let c = -1; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const be = (n) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const chunk = (t, d) => { const b = cat(t, d); return cat(be(d.length), b, be(crc(b))); };
const png = cat([0x89], 'PNG\r\n\x1a\n', chunk('IHDR', [...be(3), ...be(2), 8, 6, 0, 0, 0]), chunk('tEXt', cat('Author\0Old Name')), chunk('eXIf', exif()), chunk('IDAT', deflateSync(Buffer.alloc(26))), chunk('IEND', []));
const riffChunk = (t, d) => cat(t, u32(d.length), d, new Uint8Array(d.length % 2));
const vp8l = [0x2f, 79, (59 & 3) << 6, 59 >> 2, 0x10, 1, 2];
const webpBody = cat('WEBP', riffChunk('VP8L', vp8l));
const webp = cat('RIFF', u32(webpBody.length), webpBody);
const rows = (info) => Object.fromEntries(info.groups.flatMap((g) => g.rows.map((r) => [r.label, r.value])));

test('reads every kind of detail in a JPEG', () => {
  const info = FileMeta.read(jpeg), all = rows(info);
  assert.equal(info.kind, 'JPEG');
  assert.deepEqual([info.width, info.height], [80, 60]);
  assert.deepEqual(info.location, { lat: 18.5, lon: -73.85 });
  assert.equal(all['Camera maker'], 'TestCam');
  assert.equal(all['Exposure time'], '1/125 s');
  assert.equal(all.Orientation, 'Turned right');
  assert.equal(all.City, 'Pune');
  assert.equal(all['xmp:Rating'], '4');
  assert.equal(all['Colour detail'], '4:2:0');
  assert.equal(info.fields.author, 'Old Name');
  assert.equal(info.fields.date, '2026-01-02T03:04:05');
  assert.equal(info.fields.comment, 'secret note');
});

const changes = { title: 'Lake & <hills>', author: 'आशा Rao', description: '', copyright: '© 2026', date: '2025-05-06T07:08', removeLocation: true };
for (const [name, file, pixels] of [['JPEG', jpeg, scan], ['PNG', png, deflateSync(Buffer.alloc(26))], ['WebP', webp, vp8l]]) {
  test(`edits ${name} details without touching the picture`, () => {
    const out = FileMeta.write(file, changes), info = FileMeta.read(out);
    assert.deepEqual({ ...info.fields, comment: '' }, { title: changes.title, author: changes.author, description: '', copyright: changes.copyright, date: '2025-05-06T07:08:00', comment: '' });
    assert.equal(info.location, null);
    assert.ok(has(out, pixels), 'the picture data is unchanged');
    assert.ok(!has(out, 'Old Name'), 'the old value is gone');
    assert.deepEqual(FileMeta.read(FileMeta.write(out, { title: 'Again' })).fields, { ...info.fields, title: 'Again' });
  });
  test(`cleaning a ${name} leaves only the picture`, () => {
    const out = FileMeta.clean(FileMeta.write(file, { title: 'Private title', author: 'Someone', comment: 'c' })), info = FileMeta.read(out);
    assert.deepEqual(info.fields, { title: '', author: '', description: '', copyright: '', comment: '', date: '' });
    for (const s of ['Someone', 'TestCam', 'MAKERNOT', 'Private', 'GPS', 'Pune']) assert.ok(!has(out, s), s);
    assert.ok(has(out, pixels));
    if (name !== 'WebP') assert.equal(rows(info).Orientation, 'Turned right');
  });
}

test('removing the location keeps the rest, including maker notes in place', () => {
  const out = FileMeta.write(jpeg, { removeLocation: true }), info = FileMeta.read(out), all = rows(info);
  assert.equal(info.location, null);
  assert.equal(all.City, undefined);
  assert.ok(!has(out, 'GPS'));
  assert.equal(all['Camera maker'], 'TestCam');
  assert.equal(all['Exposure time'], '1/125 s');
  assert.equal(all['Maker notes'], '8 bytes');
  const start = Buffer.from(jpeg).indexOf('Exif\0\0'), again = Buffer.from(out).indexOf('Exif\0\0');
  assert.equal(Buffer.from(out).indexOf('MAKERNOT') - again, Buffer.from(jpeg).indexOf('MAKERNOT') - start);
  // The coordinates are blanked, not just unlinked.
  assert.ok(!has(out.subarray(again), Uint8Array.from([18, 1, 30, 1].flatMap(u32))));
});

test('damaged files give a clear error and unknown files give nothing', () => {
  assert.throws(() => FileMeta.read(jpeg.subarray(0, 200)), /damaged/);
  assert.throws(() => FileMeta.read(png.subarray(0, 60)), /damaged/);
  assert.equal(FileMeta.read(cat('hello')), null);
  const bad = exif();
  bad.set(u32(0xfffffff0), 4);
  assert.ok(FileMeta.read(cat([0xff, 0xd8], seg(0xe1, 'Exif\0\0', bad), scan, [0xff, 0xd9])));
});
