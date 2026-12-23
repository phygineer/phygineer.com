import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createSpeech, MODELS } from '../public/os/speech.js';
import { createAppMessageHandler } from '../public/os/app-frame.js';
import '../public/kit/speech.js';

function fakeCaches() {
  const kept = new Map();
  return { kept, open: async () => ({ match: async (u) => kept.get(u)?.clone(), put: async (u, r) => { kept.set(u, r); } }), delete: async () => kept.clear() };
}

test('speech: models come from pinned addresses and big files have a checksum', () => {
  for (const m of Object.values(MODELS)) {
    assert.match(m.base, /^https:\/\/huggingface\.co\/onnx-community\/[\w-]+\/resolve\/[0-9a-f]{40}\/$/);
    for (const f of m.files) if (f.path.endsWith('.onnx')) assert.match(f.sha256, /^[0-9a-f]{64}$/);
  }
});

test('speech: nothing is downloaded unless asked, a wrong file is refused, a right one is kept', async () => {
  const caches = fakeCaches(), asked = [];
  const good = (f) => new Uint8Array(f.size ?? 5);
  let wrong = true;
  const fetch = async (url) => {
    asked.push(url);
    if (url.startsWith('/os/')) return new Response('engine');
    const f = MODELS.small.files.find((x) => url.endsWith(`/${x.path}`));
    return new Response(good(f));
  };
  const crypto = { subtle: { digest: async (_n, b) => { const f = MODELS.small.files.find((x) => x.size === b.byteLength); return wrong ? createHash('sha256').update('x').digest() : Uint8Array.from(Buffer.from(f.sha256, 'hex')).buffer; } } };
  const s = createSpeech({ caches, fetch, crypto });
  await assert.rejects(s.load('small'), { code: 'ENOENT' });
  assert.equal(asked.length, 0);
  await assert.rejects(s.load('small', { download: true }), /not the expected file/);
  assert.equal((await s.state()).small, false);
  wrong = false;
  let seen = 0;
  const got = await s.load('small', { download: true, onProgress: (v) => { seen = v; } });
  assert.ok(seen > 0.99 && seen <= 1);
  assert.equal(Object.keys(got.files).length, MODELS.small.files.length);
  assert.deepEqual(await s.state(), { small: true, better: false });
  asked.length = 0;
  await s.load('small');
  assert.ok(asked.every((u) => u.startsWith('/os/speech/')), 'the second time only the engine is asked for');
  await assert.rejects(s.load('other'), { code: 'EINVAL' });
  await s.remove();
  assert.equal((await s.state()).small, false);
});

test('speech: only the studios may ask', async () => {
  const sent = [], frame = { postMessage: (m) => sent.push(m) }, speech = { state: async () => ({ small: true }) };
  await createAppMessageHandler({ slug: 'my-app', speech, getFrameWindow: () => frame })({ source: frame, data: { phy: 'speech', id: 1, action: 'state' } });
  assert.equal(sent.at(-1).error.code, 'EACCES');
  await createAppMessageHandler({ slug: 'audio-studio', speech, getFrameWindow: () => frame })({ source: frame, data: { phy: 'speech', id: 2, action: 'state' } });
  assert.deepEqual(sent.at(-1).data, { small: true });
});

test('speech: words become readable caption lines', () => {
  const w = (text, start, end) => ({ text, start, end });
  const lines = globalThis.Speech.lines([w('Hello', 0, 0.4), w('there.', 0.4, 0.8), w('How', 0.9, 1), w('are', 1, 1.2), w('you', 1.2, 1.4), w('now', 3, 3.2)]);
  assert.deepEqual(lines.map((l) => l.text), ['Hello there.', 'How are you', 'now']);
  assert.equal(lines[0].dur, 0.9);
  assert.equal(lines[2].dur, 1);
});
