import test from 'node:test';
import assert from 'node:assert/strict';
import './pixels.js';

const { adjust, auto, heal, collage, layout } = globalThis.Pixels;
const flat = (w, h, fn) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) d.set([...fn(i % w, (i / w) | 0), 255], i * 4); return d; };

test('shadows lift dark parts, highlights change bright parts', () => {
  const d = flat(2, 1, (x) => (x ? [240, 240, 240] : [20, 20, 20]));
  adjust(d, 2, 1, { shadow: 100 });
  assert.ok(d[0] > 70 && d[4] < 245);
  adjust(d, 2, 1, { high: -100 });
  assert.ok(d[4] < 190);
});

test('a vignette darkens corners and leaves the middle and transparency alone', () => {
  const d = flat(41, 41, () => [200, 200, 200]);
  adjust(d, 41, 41, { vig: 100 });
  assert.ok(d[0] < 60 && d[(20 * 41 + 20) * 4] > 198 && d[3] === 255);
});

test('auto enhance stretches a dull picture and leaves a full-range one nearly alone', () => {
  const dull = auto(flat(100, 1, (x) => [90 + x / 2, 90 + x / 2, 90 + x / 2]));
  assert.ok(dull.contrast > 20);
  const full = auto(flat(256, 1, (x) => [x, x, x]));
  assert.ok(Math.abs(full.bright) < 4 && full.contrast < 4);
  assert.deepEqual(auto(new Uint8ClampedArray(16)), { bright: 0, contrast: 0, sat: 0 });
});

test('retouch removes a spot and matches a gradient around it', () => {
  const d = flat(120, 120, (x, y) => (Math.hypot(x - 60, y - 60) < 6 ? [0, 0, 0] : [100 + x, 120, 90]));
  assert.equal(heal(d, 120, 120, 60, 60, 10), true);
  const p = (60 * 120 + 60) * 4;
  assert.ok(Math.abs(d[p] - 160) < 8 && Math.abs(d[p + 1] - 120) < 4, `${d[p]}`);
  assert.equal(heal(flat(8, 8, () => [1, 1, 1]), 8, 8, 4, 4, 4), false);
});

test('collage cells fill the whole without overlap', () => {
  for (const style of ['grid', 'row', 'column', 'feature']) {
    for (let n = 1; n <= 9; n++) {
      const cells = collage(n, style);
      assert.equal(cells.length, n);
      assert.ok(Math.abs(cells.reduce((s, c) => s + c.w * c.h, 0) - 1) < 1e-9, `${style} ${n}`);
    }
  }
});

test('the canvas has the chosen shape and holds the whole picture', () => {
  for (const chrome of ['', 'browser', 'phone']) {
    for (const ratio of [0, 1, 0.5625, 1.7778]) {
      const l = layout({ ratio, pad: 8, chrome }, 800, 500);
      if (ratio) assert.ok(Math.abs(l.W / l.H - ratio) < 1e-6);
      assert.ok(l.x > 0 && l.y > 0 && l.x + l.w < l.W && l.y + l.h < l.H);
    }
  }
  assert.deepEqual(layout(null, 10, 20), { W: 10, H: 20, x: 0, y: 0, w: 10, h: 20, edge: 0, top: 0 });
});

test('a plain background is found, and the same colour inside the subject is kept', () => {
  const w = 60, h = 60, inside = (x, y) => Math.hypot(x - 30, y - 30) < 20, hole = (x, y) => Math.hypot(x - 30, y - 30) < 5;
  const d = flat(w, h, (x, y) => (inside(x, y) && !hole(x, y) ? [200, 40, 40] : [240 - x / 6, 240, 240]));
  const m = globalThis.Pixels.plain(d, w, h, 30);
  assert.equal(m[0], 0);
  assert.equal(m[30 * w + 15], 1);
  assert.equal(m[30 * w + 30], 1);
});

test('refining moves a sloppy mask edge onto the edge in the picture', () => {
  const w = 80, h = 40, light = new Float32Array(w * h), rough = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { const x = i % w; light[i] = x < 40 ? 0.1 : 0.9; rough[i] = Math.max(0, Math.min(1, (x - 32) / 16)); }
  const m = globalThis.Pixels.refine(rough, light, w, h);
  const row = 20 * w;
  assert.ok(m[row + 36] < 0.3 && m[row + 43] > 0.7, `${m[row + 36]} ${m[row + 43]}`);
});
