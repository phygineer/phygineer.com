import { test } from 'node:test';
import assert from 'node:assert/strict';
import './timeline.js';
const T = globalThis.Timeline;
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, m || `${a} is not ${b}`);
const make = (...lens) => ({ ...T.fresh(), main: lens.map((n) => T.clip({ media: 'm', in: 10, out: 10 + n })) });

test('clips follow each other, and a transition overlaps its neighbours', () => {
  const p = make(4, 6);
  near(T.total(p), 10);
  p.main[1].trans = { type: 'fade', dur: 1 };
  near(T.total(p), 9);
  const mid = T.at(p, 3.5);
  assert.equal(mid.clips.length, 2);
  near(mid.mix, 0.5);
  assert.equal(T.at(p, 9).clips.length, 1, 'the last frame still shows something');
});

test('a transition is never longer than half of either clip', () => {
  const p = make(1, 6);
  p.main[1].trans = { type: 'fade', dur: 3 };
  near(T.place(p.main)[1].overlap, 0.5);
});

test('speed changes how long a clip lasts and which moment it shows', () => {
  const p = make(4);
  p.main[0].speed = 2;
  near(T.total(p), 2);
  near(T.sourceTime(p.main[0], 0, 1), 12);
});

test('splitting keeps every frame', () => {
  const p = make(4, 4);
  const [made] = T.split(p, 5.5);
  assert.equal(p.main.length, 3);
  near(p.main[1].out, 11.5);
  near(p.main[2].in, 11.5);
  assert.equal(p.main[2].id, made);
  near(T.total(p), 8);
});

test('splitting something on top or a sound', () => {
  const p = make(9);
  p.over.push(T.over({ start: 1, dur: 4 }));
  p.audio.push(T.sound({ start: 2, in: 5, out: 9, speed: 2 }));
  T.split(p, 3, [p.over[0].id, p.audio[0].id]);
  assert.equal(p.main.length, 1);
  assert.deepEqual(p.over.map((o) => [o.start, o.dur]), [[1, 2], [3, 2]]);
  assert.deepEqual(p.audio.map((o) => [o.start, o.in, o.out]), [[2, 5, 7], [3, 7, 9]]);
});

test('text follows its clip when an intro goes in front, music at the start stays', () => {
  const p = make(4, 4);
  p.over.push(T.over({ start: 5 }));
  p.audio.push(T.sound({ start: 0 }), T.sound({ start: 5 }));
  T.insertAt(p, 0, [T.clip({ in: 0, out: 3 })]);
  near(T.total(p), 11);
  near(p.over[0].start, 8);
  near(p.audio[0].start, 0);
  near(p.audio[1].start, 8);
});

test('inserting inside a clip cuts it there', () => {
  const p = make(10);
  const i = T.insertAt(p, 4, [T.clip({ in: 0, out: 2 })]);
  assert.equal(i, 1);
  assert.deepEqual(p.main.map(T.len), [4, 2, 6]);
});

test('text stays on the same picture when the start of its clip is trimmed', () => {
  const p = make(6);
  p.over.push(T.over({ start: 4, dur: 1 }));
  T.editMain(p, (m) => { m[0].in += 2; });
  near(p.over[0].start, 2);
});

test('cutting out a range closes the gap across clips', () => {
  const p = make(4, 4, 4);
  T.cutRange(p, 3, 9);
  near(T.total(p), 6);
  assert.equal(p.main.length, 2);
  near(p.main[1].in, 11);
  const q = make(8);
  T.cutRange(q, 2, 3);
  assert.deepEqual(q.main.map((c) => [c.in, c.out]), [[10, 12], [13, 18]]);
  assert.notEqual(q.main[0].id, q.main[1].id);
});

test('things that overlap get their own rows', () => {
  const a = T.over({ start: 0, dur: 4 }), b = T.over({ start: 2, dur: 4 }), c = T.over({ start: 4, dur: 1 });
  const { rows, count } = T.lanes([a, b, c]);
  assert.equal(count, 2);
  assert.equal(rows.get(c.id), rows.get(a.id));
});

test('snapping picks the nearest edge within reach', () => {
  assert.equal(T.snap(3.96, [0, 4, 8], 0.1), 4);
  assert.equal(T.snap(3.5, [0, 4, 8], 0.1), 3.5);
});

test('things on top arrive, stay and leave', () => {
  for (const anim of ['fade', 'up', 'left', 'pop']) {
    const o = T.over({ start: 1, dur: 4, anim });
    assert.ok(T.motion(o, 1).alpha < 0.01, anim);
    assert.deepEqual(T.motion(o, 3), { alpha: 1, dx: 0, dy: 0, scale: 1 });
    assert.ok(T.motion(o, 4.99).alpha < 0.2, anim);
  }
});

test('captions survive writing and reading, in both formats', () => {
  const list = [{ start: 1.25, dur: 2, text: 'Hello\nthere' }, { start: 3725.5, dur: 1.5, text: 'नमस्ते' }];
  for (const kind of ['srt', 'vtt']) assert.deepEqual(T.parseCaptions(T.writeCaptions(list, kind)), list);
  assert.deepEqual(T.parseCaptions('WEBVTT\n\n00:01.000 --> 00:02.500 align:start\n<v Ann>Hi</v>'), [{ start: 1, dur: 1.5, text: 'Hi' }]);
});

test('chapters start at 0:00', () => {
  assert.equal(T.chapters([{ t: 65, name: 'Build' }, { t: 12.7, name: 'Plan' }]), '0:00 Start\n0:12 Plan\n1:05 Build');
  assert.equal(T.chapters([]), '');
});
