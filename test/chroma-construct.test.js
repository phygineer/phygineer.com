import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// The codec is a classic browser script; load it the same way the page does.
const ctx = vm.createContext({
  TextEncoder, TextDecoder, Blob, Response, CompressionStream, DecompressionStream,
  crypto: globalThis.crypto, performance, setTimeout,
});
vm.runInContext(readFileSync(new URL('../builtin-sims/chroma-construct/codec.js', import.meta.url), 'utf8'), ctx);
const C = ctx.ChromaCodec;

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
