import { test } from 'node:test';
import assert from 'node:assert/strict';
import './wave.js';

const { buildLevels, measure, tickStep, tickLabel, createPlayer } = globalThis.Wave;

test('measure: a single spike shows at every zoom', () => {
  const data = new Float32Array(1_000_000);
  data[700_123] = 0.9;
  data[20] = -0.4;
  const levels = buildLevels(data);
  for (const [a, b] of [[700_123, 700_124], [700_000, 701_000], [600_000, 800_000], [0, 1e6]]) {
    assert.ok(Math.abs(measure(data, levels, a, b).max - 0.9) < 1e-6, `${a}-${b}`);
  }
  assert.ok(Math.abs(measure(data, levels, 0, 1e6).min + 0.4) < 1e-6);
  assert.equal(measure(data, levels, 100_000, 100_010).max, 0);
});

test('measure: rms of a sine is about 0.707 of its peak, from fine to coarse', () => {
  const data = Float32Array.from({ length: 480_000 }, (_, i) => Math.sin(i / 7));
  const levels = buildLevels(data);
  for (const n of [500, 5_000, 480_000]) assert.ok(Math.abs(measure(data, levels, 0, n).rms - Math.SQRT1_2) < 0.01, String(n));
});

test('measure: ranges past the end and tiny clips are safe', () => {
  const data = new Float32Array([0.5, -0.5]);
  const levels = buildLevels(data);
  assert.deepEqual(measure(data, levels, 5, 9), { min: 0, max: 0, rms: 0 });
  assert.equal(measure(data, levels, 0, 50).max, 0.5);
});

test('ruler: marks keep their distance and labels suit the step', () => {
  for (const pps of [0.01, 0.5, 12, 300, 96_000]) assert.ok(tickStep(pps) * pps >= 84 * 0.99);
  assert.equal(tickLabel(65, 5), '1:05');
  assert.equal(tickLabel(65.25, 0.05), '1:05.25');
  assert.equal(tickLabel(3661, 60), '1:01:01');
  assert.equal(tickLabel(0.3, 0.1), '0:00.3');
});

test('player: seeking keeps playing, and play at the end starts again', async () => {
  globalThis.requestAnimationFrame ??= () => 0;
  globalThis.cancelAnimationFrame ??= () => {};
  const starts = [];
  const ctx = {
    currentTime: 0, destination: {}, resume: async () => {},
    createBufferSource: () => ({ connect() {}, disconnect() {}, stop() {}, start: (_w, offset) => starts.push(offset) }),
  };
  const states = [];
  const player = createPlayer(ctx, { onTick() {}, onState: (on) => states.push(on) });
  player.set({ duration: 10 });
  player.seek(4);
  assert.deepEqual(starts, []);
  await player.play();
  ctx.currentTime = 2;
  assert.equal(player.time(), 6);
  player.seek(1);
  assert.deepEqual(starts, [4, 1]);
  ctx.currentTime = 3;
  player.pause();
  assert.equal(player.time(), 2);
  player.seek(99);
  assert.equal(player.time(), 10);
  await player.play();
  assert.deepEqual(starts, [4, 1, 0]);
  assert.deepEqual(states, [true, false, true]);
});
