import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// The codec is a classic browser script; load it the same way the page does.
const ctx = vm.createContext({
  TextEncoder, TextDecoder, Blob, Response, CompressionStream, DecompressionStream,
  crypto: globalThis.crypto, performance, setTimeout,
});
vm.runInContext(readFileSync(new URL('../builtin-sims/chroma-construct/rules.js', import.meta.url), 'utf8'), ctx);
vm.runInContext(readFileSync(new URL('../builtin-sims/chroma-construct/codec.js', import.meta.url), 'utf8'), ctx);
vm.runInContext(readFileSync(new URL('../builtin-sims/chroma-construct/jobs.js', import.meta.url), 'utf8'), ctx);
const C = ctx.ChromaCodec;
const J = ctx.ChromaJobs;
const R = ctx.ChromaRules;

const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
function rand(n, seed = 1) {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) { seed = (Math.imul(seed, 1103515245) + 12345) | 0; out[i] = seed >>> 24; }
  return out;
}

test('byte layers round-trip exactly, including empty, tiny and random data', async () => {
  const text = new TextEncoder().encode('The guide colour steers every bit. '.repeat(400));
  for (const data of [new Uint8Array(0), new Uint8Array([7]), text, rand(50_000)]) {
    const e = await C.encodeByteLayer(data);
    const d = await C.decodeByteLayer(e.bytes, data.length);
    assert.ok(same(d.bytes, data));
  }
});

test('text shrinks a lot on layer 1, and a second layer gains nothing', async () => {
  const text = readFileSync(new URL('../README.md', import.meta.url));
  const l1 = await C.encodeByteLayer(new Uint8Array(text));
  assert.ok(l1.bytes.length < text.length * 0.5, `layer 1: ${l1.bytes.length} of ${text.length}`);
  const l2 = await C.encodeByteLayer(l1.bytes);
  assert.ok(l2.bytes.length >= l1.bytes.length, 'layer 2 should not shrink layer 1 output');
});

test('image layer round-trips RGB and RGBA pixels exactly', async () => {
  for (const ch of [3, 4]) {
    const w = 37, h = 23, px = new Uint8Array(w * h * 4), noise = rand(w * h * 4, ch);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      px[o] = x * 6; px[o + 1] = y * 9; px[o + 2] = (x * y) & 255;
      px[o + 3] = ch === 4 ? noise[o] : 255;
    }
    const e = await C.encodeImageLayer(px, w, h, ch, { record: true, sampleStep: 4 });
    assert.ok(e.samples.size > 0);
    const d = await C.decodeImageLayer(e.bytes, w, h, ch);
    assert.ok(same(d.bytes, px));
  }
});

test('a construct survives the PNG round trip and unfolds through several layers', async () => {
  const data = new TextEncoder().encode('layer upon layer of colour\n'.repeat(300));
  const l1 = await C.encodeByteLayer(data);
  const l2 = await C.encodeByteLayer(l1.bytes);
  const sha = await C.sha256(data);
  const cont = C.packConstruct({ mode: 'bytes', name: 'note.txt', mime: 'text/plain', origLen: data.length, sha, layerLens: [data.length, l1.bytes.length] }, l2.bytes);
  const png = await C.constructToPng(cont);
  assert.ok(C.isPng(png));
  const meta = C.unpackConstruct(await C.readConstructFile(png));
  assert.equal(meta.name, 'note.txt');
  assert.ok(meta.crcOk);
  const back = await C.unfold(meta);
  assert.ok(same(back, data));
  assert.equal(await C.sha256(back), sha);
});

test('a damaged construct is caught by its CRC', async () => {
  const data = rand(2000, 9);
  const cont = C.packConstruct({ mode: 'bytes', name: 'x.bin', origLen: data.length, sha: await C.sha256(data), layerLens: [] }, data);
  cont[cont.length - 10] ^= 1;
  assert.equal(C.unpackConstruct(cont).crcOk, false);
  assert.throws(() => C.unpackConstruct(new Uint8Array(100)), /not a Chroma construct/);
});

test('function spans unfold long repeats almost for free, and exactly', async () => {
  const data = new TextEncoder().encode('phygineer-'.repeat(50_000));
  const e = await C.encodeByteLayer(data);
  assert.ok(e.bytes.length < 100, `500 KB pattern became ${e.bytes.length} bytes`);
  assert.ok(e.spans.tokens >= 1);
  const d = await C.decodeByteLayer(e.bytes, data.length);
  assert.ok(same(d.bytes, data));
});

test('graphic images pick their own configuration and still round-trip exactly', async () => {
  const w = 160, h = 120, px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, band = ((x >> 4) + (y >> 3)) % 5;
    px[o] = band * 50; px[o + 1] = 255 - band * 40; px[o + 2] = (band * 97) & 255; px[o + 3] = 255;
  }
  const e = await C.encodeImageLayer(px, w, h, 3, {});
  assert.ok(e.mode);
  const d = await C.decodeImageLayer(e.bytes, w, h, 3);
  assert.ok(same(d.bytes, px));
});

test('rule language: integer maths, causal reads, and clear errors', () => {
  const px = new Uint8Array(4 * 4 * 4).map((_, i) => i & 255);
  const ev = (src, p, c = 0) => R.evaluator(R.compile(src), px, 4, 4).at(p, c);
  assert.equal(ev('7 / 2 + -7 % 3', 0), 3 + 2);
  assert.equal(ev('1 / 0 + 5 % 0', 0), 0);
  assert.equal(ev('a = x + y * w; a * 2', 6), 12);
  assert.equal(ev('get(x - 1, y)', 5, 1), px[4 * 4 + 1]); // W of pixel 5, green
  assert.equal(ev('get(x + 1, y)', 5), -1); // not unfolded yet
  assert.equal(ev('get(x, y)', 5), -1); // the pixel itself is not known yet
  assert.equal(ev('300', 0), 300 & 255);
  assert.equal(ev('cos(0) + sin(256)', 0), 2048 & 255);
  for (const bad of ['get(1)', 'foo(1)', 'x +', 'z', '1 2', 'x = 3; x']) assert.throws(() => R.compile(bad));
  assert.throws(() => R.compileAll(['x', 'y +']), /Rule 2/);
});

test('written rules unfold the puzzle exactly, shrink it, and travel inside the construct', async () => {
  const P = R.hallOfMirrors(128, 96);
  const base = await C.encodeImageLayer(P.rgba, P.w, P.h, 3);
  const rules = R.compileAll(R.PUZZLE_ANSWERS);
  const e = await C.encodeImageLayer(P.rgba, P.w, P.h, 3, { rules, forceMode: base.mode });
  assert.ok(e.bytes.length < base.bytes.length * 0.45, `with rules ${e.bytes.length}, without ${base.bytes.length}`);
  assert.ok(e.spans.perGroup[4] > 0.7 * ((P.w * P.h * 3) / 4), `rule spans cover ${e.spans.perGroup[4]} pixels`);
  const cont = C.packConstruct({ mode: 'image', name: 'p.png', mime: 'image/png', origLen: P.w * P.h * 3, w: P.w, h: P.h, channels: 3,
    sha: '00'.repeat(32), layerLens: [P.w * P.h], rules: R.PUZZLE_ANSWERS }, e.bytes);
  const meta = C.unpackConstruct(await C.readConstructFile(await C.constructToPng(cont)));
  assert.deepEqual([...meta.rules], [...R.PUZZLE_ANSWERS]);
  assert.ok(same(await C.unfold(meta), P.rgba));
  // a rule that is close but not exact still decodes exactly
  const near = R.compileAll(['x >= w/2 && y < h/2 ? get(w-1-x, y) + 1 : -1']);
  const n = await C.encodeImageLayer(P.rgba, P.w, P.h, 3, { rules: near });
  assert.ok(same((await C.decodeImageLayer(n.bytes, P.w, P.h, 3, { rules: near })).bytes, P.rgba));
});

test('constructs without rules keep format version 1', () => {
  const cont = C.packConstruct({ mode: 'bytes', name: 'a', origLen: 1, sha: '00'.repeat(32), layerLens: [] }, new Uint8Array([1]));
  assert.equal(cont[4], 1);
  assert.deepEqual(Array.from(C.unpackConstruct(cont).rules), []);
});

test('size helpers match what is built, and a big construct picture round-trips', async () => {
  const data = rand(1_500_000, 3);
  const meta = { mode: 'bytes', name: 'big.bin', mime: 'application/octet-stream', origLen: data.length, sha: '00'.repeat(32), layerLens: [] };
  const cont = C.packConstruct(meta, data);
  assert.equal(C.constructSize(meta, data.length), cont.length);
  const png = await C.constructToPng(cont);
  assert.equal(C.pngSizeFor(cont.length), png.length);
  const back = C.unpackConstruct(await C.readConstructFile(png));
  assert.ok(back.crcOk && same(back.payload, data));
});

test('the background jobs give the same construct as the codec, and unfold it with the same fingerprint', async () => {
  const w = 53, h = 31, px = new Uint8Array(w * h * 4), noise = rand(w * h, 5);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    px[o] = (x * 5 + noise[y * w + x] % 3) & 255; px[o + 1] = y * 7; px[o + 2] = (x ^ y) * 3; px[o + 3] = 255;
  }
  const events = [];
  const { sha, r } = await J.encode1({ mode: 'image', data: px, w, h, C: 3, record: true, sampleStep: 4, deflate: true }, (m) => events.push(m.ev), { aborted: false });
  assert.equal(sha, await C.sha256(C.hashInput('image', px, 3)));
  assert.ok(events.includes('sha') && events.includes('deflate') && events.includes('progress'));
  const direct = await C.encodeImageLayer(px, w, h, 3, {});
  assert.ok(same(r.bytes, direct.bytes), 'same bytes as encoding on the page');
  assert.equal(r.cost.length, w * h);
  const meta = { mode: 'image', name: 'p.png', mime: 'image/png', origLen: w * h * 3, w, h, channels: 3, sha, layerLens: [w * h], rules: [] };
  const { png } = await J.pack({ meta, payload: r.bytes, png: true, raw: false });
  const opened = (await J.open({ bytes: png })).meta;
  assert.ok(opened.crcOk);
  const back = await J.unfold({ meta: opened, payload: opened.payload, record: true, sampleStep: 4 }, () => {}, { aborted: false });
  assert.ok(same(back.data, px));
  assert.equal(back.sha, sha);
  assert.ok(back.rec.samples.size > 0);
  // a buffer is handed over once, even when several results share it
  const shared = new Uint8Array(8);
  assert.equal(J.buffersOf({ a: shared, b: shared.subarray(2), r: { c: new Uint8Array(2) } }).length, 2);
});

test('the plain JS SHA-256 matches crypto.subtle, so a worker without it seals the same fingerprint', async () => {
  // a worker started from the sandboxed page has no crypto.subtle
  const bare = vm.createContext({ TextEncoder, TextDecoder, Blob, Response, CompressionStream, DecompressionStream, performance, setTimeout });
  vm.runInContext(readFileSync(new URL('../builtin-sims/chroma-construct/rules.js', import.meta.url), 'utf8'), bare);
  vm.runInContext(readFileSync(new URL('../builtin-sims/chroma-construct/codec.js', import.meta.url), 'utf8'), bare);
  const B = bare.ChromaCodec;
  for (const n of [0, 1, 3, 55, 56, 63, 64, 65, 119, 120, 128, 1000, 70001]) {
    const u8 = new Uint8Array(n);
    for (let i = 0; i < n; i++) u8[i] = (i * 31 + 7) & 255;
    assert.equal(await B.sha256(u8), await C.sha256(u8), `length ${n}`);
  }
});
