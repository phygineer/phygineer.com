import test from 'node:test';
import assert from 'node:assert/strict';

/* This repo is `type: module`, so Node loads rules.js as an ES module: the CJS footer
   is skipped and the module publishes itself as window.Rules, as it does in the browser.
   Shim window first, then load it and read Rules off the global. */
globalThis.window = globalThis;
await import('./rules.js');
const Rules = window.Rules;

const mulberry32 = (seed) => {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
};

// Repeats the last value once the list is exhausted — handy for scripted rng.
const rngFrom = (values) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
};

const samePair = (p, q) => Math.min(p.a, p.b) === Math.min(q.a, q.b)
  && Math.max(p.a, p.b) === Math.max(q.a, q.b);

test('level settings ramp cups, swap count and speed', () => {
  assert.deepEqual(Rules.levelSettings(1), { level: 1, cups: 3, swaps: 6, swapMs: 520 });
  assert.equal(Rules.levelSettings(3).cups, 3);
  assert.equal(Rules.levelSettings(4).cups, 4);
  assert.equal(Rules.levelSettings(6).cups, 4);
  assert.equal(Rules.levelSettings(7).cups, 5);
  assert.equal(Rules.levelSettings(10).swaps, 24);
  assert.equal(Rules.levelSettings(30).swaps, 24);
  assert.equal(Rules.levelSettings(1).swapMs, 520);
  assert.equal(Rules.levelSettings(12).swapMs, 170);
  assert.equal(Rules.levelSettings(0).level, 1);
});

test('swap sequences are adjacent, in range and never repeat a pair thrice', () => {
  for (const [cups, count] of [[3, 6], [4, 14], [5, 24]]) {
    const swaps = Rules.makeSwaps(count, cups, mulberry32(7));
    assert.equal(swaps.length, count);
    for (let i = 0; i < swaps.length; i++) {
      const s = swaps[i];
      assert.ok(Number.isInteger(s.a) && s.b === s.a + 1, `swap ${i} is a self or non-adjacent swap`);
      assert.ok(s.a >= 0 && s.b <= cups - 1, `swap ${i} out of range for ${cups} cups`);
      if (i >= 2) {
        assert.ok(!(samePair(s, swaps[i - 1]) && samePair(swaps[i - 1], swaps[i - 2])),
          `swaps ${i - 2}..${i} repeat the same pair three times`);
      }
    }
  }
});

test('swap generation is deterministic for a given rng', () => {
  assert.deepEqual(Rules.makeSwaps(8, 5, mulberry32(99)), Rules.makeSwaps(8, 5, mulberry32(99)));
});

test('below level 4 swaps stay strictly adjacent', () => {
  for (const level of [1, 2, 3]) {
    const swaps = Rules.makeSwaps(20, 5, mulberry32(2), level);
    for (const s of swaps) assert.ok(s.b === s.a + 1, `level ${level} swap hops (${s.a},${s.b})`);
  }
});

test('from level 4 swaps may hop over cups but stay legal', () => {
  for (const level of [4, 5, 7]) {
    const swaps = Rules.makeSwaps(40, 5, mulberry32(11), level);
    let hops = 0;
    for (let i = 0; i < swaps.length; i++) {
      const s = swaps[i];
      assert.ok(Number.isInteger(s.a) && s.a >= 0 && s.b > s.a && s.b <= 4,
        `level ${level} swap ${i} is a self or out-of-range swap`);
      if (s.b - s.a >= 2) hops += 1;
      if (i >= 2) {
        assert.ok(!(samePair(s, swaps[i - 1]) && samePair(swaps[i - 1], swaps[i - 2])),
          `swaps ${i - 2}..${i} repeat the same pair three times`);
      }
    }
    assert.ok(hops > 0, `level ${level} should include non-adjacent swaps`);
    assert.ok(hops < swaps.length, `level ${level} should keep some adjacent swaps`);
  }
});

test('non-adjacent swaps still track the ball and can never be self swaps with 3 cups', () => {
  const swaps = Rules.makeSwaps(12, 4, mulberry32(4), 6);
  let manual = 2;
  for (const { a, b } of swaps) {
    if (manual === a) manual = b;
    else if (manual === b) manual = a;
  }
  assert.equal(Rules.applySwaps(2, swaps), manual);
  // 3 cups stay adjacent-only even at a high level (a hop has nowhere to go)
  for (const s of Rules.makeSwaps(20, 3, mulberry32(6), 8)) assert.ok(s.b === s.a + 1);
});

test('applySwaps tracks the ball through every swap', () => {
  assert.equal(Rules.applySwaps(2, []), 2);
  assert.equal(Rules.applySwaps(0, [{ a: 0, b: 1 }, { a: 1, b: 2 }]), 2);
  assert.equal(Rules.applySwaps(2, [{ a: 0, b: 1 }, { a: 1, b: 2 }]), 1);

  const swaps = Rules.makeSwaps(12, 4, mulberry32(3));
  let manual = 1;
  for (const { a, b } of swaps) {
    if (manual === a) manual = b;
    else if (manual === b) manual = a;
  }
  assert.equal(Rules.applySwaps(1, swaps), manual);
});

test('pickBall stays in range and isCorrect checks the guess', () => {
  for (const cups of [3, 4, 5]) {
    const rng = mulberry32(42);
    for (let i = 0; i < 50; i++) {
      const p = Rules.pickBall(cups, rng);
      assert.ok(p >= 0 && p < cups);
    }
  }
  assert.equal(Rules.isCorrect(2, 2), true);
  assert.equal(Rules.isCorrect(1, 2), false);
});

test('fake-outs only appear from level 5 and never lift the ball cup', () => {
  const swaps = Rules.makeSwaps(10, 3, mulberry32(5));
  assert.equal(Rules.fakeOut(4, 3, swaps, 0, mulberry32(1)), null);
  assert.equal(Rules.fakeOut(6, 3, swaps, 0, rngFrom([1])), null);

  const fo = Rules.fakeOut(8, 3, swaps, 0, rngFrom([0, 0.9, 0]));
  assert.ok(fo, 'a level 8 round with a passing rng gets a fake-out');
  assert.ok(fo.after >= 1 && fo.after <= swaps.length - 1);
  assert.ok(fo.cup >= 0 && fo.cup < 3);
  const ballNow = Rules.applySwaps(0, swaps.slice(0, fo.after));
  assert.notEqual(fo.cup, ballNow, 'the bluffing cup must not be the one hiding the ball');
});
