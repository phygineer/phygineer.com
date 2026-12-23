import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/kit/watermark.js';

const { Watermark } = globalThis;

test('a watermark stays inside the picture at every position and angle', () => {
  for (const place of Watermark.PLACES.slice(0, 9)) {
    for (const angle of [0, 30, 90, -45]) {
      const [[x, y]] = Watermark.centres(1000, 600, 200, 40, place, angle);
      const a = (angle * Math.PI) / 180, bw = Math.abs(200 * Math.cos(a)) + Math.abs(40 * Math.sin(a)), bh = Math.abs(200 * Math.sin(a)) + Math.abs(40 * Math.cos(a));
      assert.ok(x - bw / 2 >= 0 && x + bw / 2 <= 1000 && y - bh / 2 >= 0 && y + bh / 2 <= 600, `${place} ${angle}`);
    }
  }
});

test('repeating covers the whole picture and cannot run away', () => {
  const spots = Watermark.centres(1000, 600, 200, 40, 'tile', 30);
  assert.ok(spots.length > 6);
  assert.ok(spots.some(([x, y]) => x < 200 && y < 200) && spots.some(([x, y]) => x > 800 && y > 400));
  assert.ok(Watermark.centres(1e6, 1e6, 1, 1, 'tile', 0).length <= 2001);
});

test('odd values become safe ones', () => {
  assert.deepEqual(Watermark.normal({ size: 1e9, opacity: 'x', angle: 999, place: 'nowhere', color: 'red' }), { ...Watermark.DEFAULTS, size: 100, angle: 180 });
});
