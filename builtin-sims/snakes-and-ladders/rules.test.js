import test from 'node:test';
import assert from 'node:assert/strict';

/* This repo is `type: module`, so Node loads rules.js as an ES module: the CJS footer
   is skipped and the module publishes itself as window.Rules, as it does in the browser.
   Shim window first, then load it and read Rules off the global. */
globalThis.window = globalThis;
await import('./rules.js');
const Rules = window.Rules;

/* Deterministic rng for tests (mulberry32). */
function seeded(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('zigzag numbering', () => {
  assert.deepEqual(Rules.rc(1), { row: 1, col: 0 });
  assert.deepEqual(Rules.rc(10), { row: 1, col: 9 });
  assert.deepEqual(Rules.rc(11), { row: 2, col: 9 });
  assert.deepEqual(Rules.rc(20), { row: 2, col: 0 });
  assert.deepEqual(Rules.rc(21), { row: 3, col: 0 });
  assert.deepEqual(Rules.rc(55), { row: 6, col: 5 });
  assert.deepEqual(Rules.rc(90), { row: 9, col: 9 });
  assert.deepEqual(Rules.rc(91), { row: 10, col: 9 });
  assert.deepEqual(Rules.rc(100), { row: 10, col: 0 });
  assert.equal(Rules.squareAt(1, 0), 1);
  assert.equal(Rules.squareAt(1, 9), 10);
  assert.equal(Rules.squareAt(2, 9), 11);
  assert.equal(Rules.squareAt(2, 0), 20);
  for (let n = 1; n <= 100; n++) {
    const { row, col } = Rules.rc(n);
    assert.equal(Rules.squareAt(row, col), n, `round trip failed for ${n}`);
  }
});

test('classic layout is valid and balanced', () => {
  assert.deepEqual(Rules.validateLayout(Rules.CLASSIC), []);
  assert.equal(Rules.CLASSIC.ladders.length, 8);
  assert.equal(Rules.CLASSIC.snakes.length, 8);
});

test('landing on a ladder foot climbs to the top', () => {
  const res = Rules.applyRoll(3, 1, Rules.CLASSIC, true);
  assert.equal(res.land, 4);
  assert.equal(res.jump.kind, 'ladder');
  assert.equal(res.jump.to, 25);
  assert.equal(res.final, 25);
  assert.equal(res.win, false);
  assert.deepEqual(res.path, [3, 4]);
  assert.equal(res.jump.points.length, 11);
  assert.equal(res.jump.points[0].x, Rules.centre(4).x);
  assert.equal(res.jump.points[10].x, Rules.centre(25).x);
});

test('landing on a snake head slides to its tail', () => {
  const res = Rules.applyRoll(18, 1, Rules.CLASSIC, true);
  assert.equal(res.land, 19);
  assert.equal(res.jump.kind, 'snake');
  assert.equal(res.final, 2);
  assert.equal(res.win, false);
  assert.deepEqual(res.path, [18, 19]);
});

test('plain move steps square by square', () => {
  const res = Rules.applyRoll(5, 2, Rules.CLASSIC, true);
  assert.equal(res.jump, null);
  assert.equal(res.final, 7);
  assert.deepEqual(res.path, [5, 6, 7]);
  assert.equal(res.win, false);
});

test('exact finish: rolls past 100 bounce back', () => {
  const res = Rules.applyRoll(97, 5, Rules.CLASSIC, true);
  assert.equal(res.bounced, true);
  assert.equal(res.final, 98);
  assert.equal(res.win, false);
  assert.deepEqual(res.path, [97, 98, 99, 100, 99, 98]);
  const edge = Rules.applyRoll(99, 2, Rules.CLASSIC, true);
  assert.equal(edge.final, 99);
  assert.deepEqual(edge.path, [99, 100, 99]);
  const exact = Rules.applyRoll(97, 3, Rules.CLASSIC, true);
  assert.equal(exact.final, 100);
  assert.equal(exact.win, true);
  assert.equal(exact.bounced, false);
});

test('no exact finish: reaching 100 wins, without bounce', () => {
  const res = Rules.applyRoll(97, 5, Rules.CLASSIC, false);
  assert.equal(res.bounced, false);
  assert.equal(res.final, 100);
  assert.equal(res.win, true);
  assert.deepEqual(res.path, [97, 98, 99, 100]);
});

test('turn order', () => {
  assert.equal(Rules.nextIndex(0, 3, false), 1);
  assert.equal(Rules.nextIndex(2, 3, false), 0);
  assert.equal(Rules.nextIndex(1, 4, true), 1);
  for (let i = 0; i < 50; i++) {
    const v = Rules.rollDie(seeded(i));
    assert.ok(v >= 1 && v <= 6, `die out of range: ${v}`);
  }
});

test('200 seeded random boards are always valid', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rng = seeded(seed);
    const layout = Rules.randomLayout(rng);
    const problems = Rules.validateLayout(layout);
    assert.deepEqual(problems, [], `seed ${seed}: ${problems.join('; ')}`);
    assert.ok(
      layout.ladders.length >= 7 && layout.ladders.length <= 9,
      `seed ${seed}: ${layout.ladders.length} ladders`
    );
    assert.ok(
      layout.snakes.length >= 7 && layout.snakes.length <= 9,
      `seed ${seed}: ${layout.snakes.length} snakes`
    );
    const { feet, heads } = Rules.layoutMaps(layout);
    assert.equal(feet.size, layout.ladders.length);
    assert.equal(heads.size, layout.snakes.length);
  }
});
