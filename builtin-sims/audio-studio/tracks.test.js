import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../public/kit/sound.js';
import './assets/dsp.js';
import './tracks.js';
const T = globalThis.Tracks, RATE = 48000;
const near = (a, b, d = 1e-6) => assert.ok(Math.abs(a - b) <= d, `${a} is not ${b}`);
const one = (...clips) => ({ ...T.fresh(), tracks: [T.track({ clips: clips.map((c) => T.clip(c)) })] });
const at = (p, i = 0) => p.tracks[i].clips.map((c) => [c.start, c.in, c.out].map((v) => +v.toFixed(3)));
const rec = (fn, secs = 10) => ({ channels: [Float32Array.from({ length: secs * RATE }, (_, i) => fn(i / RATE))], rate: RATE, length: secs, whole: true });
const sine = (hz, amp = 0.5) => rec((t) => amp * Math.sin(2 * Math.PI * hz * t));
const run = (p, sources, { from = 0, secs, block = 7000, ...o } = {}) => { const m = T.mixer(p, { rate: RATE, from, sound: (c) => sources[c.src], ...o }), out = [[], []]; let left = Math.round(secs * RATE); while (left > 0) { const n = Math.min(block, left), x = m.next(n); for (const c of [0, 1]) for (const v of x[c]) out[c].push(v); left -= n; } return out; };
const rms = (d, a, b) => { const s = d.slice(a * RATE, b * RATE); return Math.sqrt(s.reduce((x, v) => x + v * v, 0) / s.length); };

test('splitting keeps every part of the recording and the volume line', () => {
  const p = one({ src: 'a', out: 8, speed: 2, fadeIn: 1, fadeOut: 1, points: [{ t: 0, v: 0 }, { t: 4, v: 1 }] });
  assert.equal(T.split(p, 1).length, 1);
  assert.deepEqual(at(p), [[0, 0, 2], [1, 2, 8]]);
  const [a, b] = p.tracks[0].clips;
  near(a.points.at(-1).v, 0.25); near(b.points[0].v, 0.25); near(b.points.at(-1).v, 1);
  assert.equal(a.fadeOut, 0); assert.equal(b.fadeIn, 0); assert.equal(b.fadeOut, 1);
  assert.equal(T.split(p, 9).length, 0);
});

test('removing a part closes the gap on every track, and moves chapters', () => {
  const p = one({ src: 'a', out: 10 });
  p.tracks.push(T.track({ clips: [T.clip({ src: 'b', start: 5, out: 3 })] }));
  p.marks = [{ t: 1, name: 'A' }, { t: 3, name: 'B' }, { t: 6, name: 'C' }];
  T.remove(p, 2, 4);
  assert.deepEqual(at(p), [[0, 0, 2], [2, 4, 10]]);
  assert.deepEqual(at(p, 1), [[3, 0, 3]]);
  assert.deepEqual(p.marks.map((m) => m.t), [1, 4]);
  T.remove(p, 0, 1, { close: false, only: [p.tracks[0].id] });
  assert.deepEqual(at(p), [[1, 1, 2], [2, 4, 10]]);
});

test('keep, many removals, gaps, copy and paste', () => {
  const p = one({ src: 'a', out: 10 });
  T.keep(p, 2, 8);
  assert.deepEqual(at(p), [[0, 2, 8]]);
  T.removeAll(p, [[1, 2], [3, 4]]);
  assert.deepEqual(at(p), [[0, 2, 3], [1, 4, 5], [2, 6, 8]]);
  const items = T.copy(p, 0.5, 1.5);
  assert.equal(items.length, 2); near(T.total(p), 4);
  T.paste(p, 1, items, 1, { push: true });
  near(T.total(p), 5);
  assert.deepEqual(at(p).map((c) => c[0]), [0, 1, 1.5, 2, 3]);
});

test('trimming stays inside the recording', () => {
  const c = T.clip({ start: 3, in: 1, out: 4 });
  T.trim(c, 'a', 0, 10); near(c.start, 2); near(c.in, 0);
  T.trim(c, 'b', 99, 10); near(c.out, 10);
  T.trim(c, 'a', 99, 10); near(T.len(c), T.MIN);
});

test('an untouched recording comes out exactly as it went in, whatever the block size', () => {
  const src = rec((t) => 0.6 * Math.sin(700 * t) + 0.2 * Math.cos(5000 * t), 2), p = one({ src: 'a', out: 2 });
  for (const block of [2 * RATE, 1000, 333]) { const [l, r] = run(p, { a: src }, { secs: 2, block }); assert.ok(l.every((v, i) => Math.abs(v - src.channels[0][i]) < 1e-6 && v === r[i])); }
  T.split(p, 0.777);
  const [l] = run(p, { a: src }, { secs: 2 });
  assert.ok(l.every((v, i) => Math.abs(v - src.channels[0][i]) < 1e-6), 'a cut alone changes nothing');
  const [mid] = run(p, { a: src }, { from: 1, secs: 0.5 });
  assert.ok(mid.every((v, i) => Math.abs(v - src.channels[0][RATE + i]) < 1e-6), 'starting in the middle is in time');
});

test('overlapping clips cross-fade at even loudness, and cuts do not click', () => {
  const noise = () => rec(() => Math.random() - 0.5), p = one({ src: 'a', out: 4 }, { src: 'b', start: 3, out: 4 }), [l] = run(p, { a: noise(), b: noise() }, { secs: 7 });
  near(rms(l, 3.3, 3.7) / rms(l, 1, 2), 1, 0.05);
  const q = one({ src: 's', in: 0.00125, out: 1 }), [d] = run(q, { s: sine(200, 1) }, { secs: 1 });
  assert.ok(Math.abs(d[0]) < 0.01);
});

test('track volume, balance, mute and solo', () => {
  const p = one({ src: 'a', out: 2 }), s = { a: sine(400) };
  Object.assign(p.tracks[0], { vol: 0.5, pan: 1 });
  p.tracks.push(T.track({ clips: [T.clip({ src: 'a', out: 2 })], mute: true }));
  const [l, r] = run(p, s, { secs: 1 });
  near(rms(l, 0, 1), 0); near(rms(r, 0, 1), 0.25 * Math.SQRT1_2, 1e-3);
  p.tracks[1].mute = false; p.tracks[1].solo = true;
  near(rms(run(p, s, { secs: 1 })[0], 0, 1), 0.5 * Math.SQRT1_2, 1e-3);
});

test('music drops under speech only while someone speaks', () => {
  const p = { ...one({ src: 'm', out: 9 }), duck: 0.8 };
  p.tracks.push(T.track({ role: 'voice', clips: [T.clip({ src: 'v', start: 3, out: 3 })] }));
  const silent = rec((t) => (Math.floor(t * 2000) % 2 ? 0.2 : -0.2)), s = { m: sine(100, 0.4), v: silent };
  const [with_] = run(p, s, { secs: 9 }), tone = (d, a, b) => { let x = 0, y = 0; for (let i = a * RATE; i < b * RATE; i++) { x += d[i] * Math.cos((2 * Math.PI * 100 * i) / RATE); y += d[i] * Math.sin((2 * Math.PI * 100 * i) / RATE); } return (2 * Math.hypot(x, y)) / ((b - a) * RATE); };
  near(tone(with_, 1, 2), 0.4, 0.01); near(tone(with_, 4, 5), 0.08, 0.01); near(tone(with_, 7, 8), 0.4, 0.01);
});

test('too loud a mix is held below full scale instead of clipping', () => {
  const p = one({ src: 'a', out: 2 });
  p.tracks.push(T.track({ clips: [T.clip({ src: 'a', out: 2 })] }));
  const [l] = run(p, { a: sine(300, 0.9) }, { secs: 2 });
  assert.ok(l.every((v) => Math.abs(v) <= 1.0001)); assert.ok(rms(l, 0.5, 1.5) > 0.6);
});

test('fades of the whole mix, and level changes of a part', () => {
  const p = { ...one({ src: 'a', out: 4 }), fadeOut: 2 }, [l] = run(p, { a: sine(500) }, { secs: 4 });
  assert.ok(rms(l, 3.8, 4) < 0.06); near(rms(l, 0.5, 1.5), 0.5 * Math.SQRT1_2, 1e-3);
  T.level(p, 1, 2, 0.5);
  assert.deepEqual(p.tracks[0].clips.map((c) => c.vol), [1, 0.5, 1]);
});

test('chapters read the way YouTube and podcast apps want them', () => {
  assert.equal(T.chapters([{ t: 75.4, name: 'Two' }]), '0:00 Start\n1:15 Two');
});
