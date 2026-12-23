import test from 'node:test';
import assert from 'node:assert/strict';
import { createCapture } from '../public/os/capture.js';
import { createAppMessageHandler } from '../public/os/app-frame.js';

const track = () => ({ stopped: false, stop() { this.stopped = true; }, addEventListener() {} });

test('capture: closing the app while permission is asked turns the camera off again', async () => {
  const t = track();
  let allow;
  const cap = createCapture({ title: 'X', getFrameWindow: () => frame, media: { getUserMedia: () => new Promise((ok) => { allow = ok; }) }, doc: {} });
  const frame = { postMessage() {} };
  const asked = cap.start({ id: 'a', kind: 'camera' });
  cap.stop();
  allow({ getTracks: () => [t] });
  await assert.rejects(asked, { code: 'ECANCELED' });
  assert.equal(t.stopped, true);
  await assert.rejects(cap.start({ id: 'b', kind: 'keyboard' }), { code: 'EINVAL' });
});

test('capture: refusing the microphone during a screen recording also ends the screen', async () => {
  const t = track(), frame = { postMessage() {} };
  const media = { getDisplayMedia: async () => ({ getTracks: () => [t], addTrack() {} }), getUserMedia: async () => { throw new Error('no'); } };
  const cap = createCapture({ title: 'X', getFrameWindow: () => frame, media, doc: {} });
  await assert.rejects(cap.start({ id: 'a', kind: 'screen', withMic: true }), /no/);
  assert.equal(t.stopped, true);
});

test('bridge: an app without a capture service is refused, and an answer reaches the one that has it', async () => {
  const sent = [];
  const frame = { postMessage: (m) => sent.push(m) };
  const none = createAppMessageHandler({ slug: 'my-app', getFrameWindow: () => frame });
  await none({ source: frame, data: { phy: 'capture.start', id: 1, kind: 'camera' } });
  assert.equal(sent.at(-1).ok, false);
  const has = createAppMessageHandler({ slug: 'image-studio', getFrameWindow: () => frame, capture: { start: async (r) => ({ kind: r.kind }), ack() {}, stopById() {} } });
  await has({ source: frame, data: { phy: 'capture.start', id: 2, kind: 'mic' } });
  assert.deepEqual(sent.at(-1), { phy: 'fs.result', id: 2, ok: true, data: { kind: 'mic' } });
  const count = sent.length;
  await has({ source: {}, data: { phy: 'capture.start', id: 3, kind: 'mic' } });
  assert.equal(sent.length, count, 'other windows are ignored');
});
