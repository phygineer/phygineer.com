/* Cups & Ball — pure game rules. No DOM, no randomness: pass an rng() in. */
'use strict';

const Rules = {
  /* Level n: cup count, swap count and per-swap duration (ms). */
  levelSettings(level) {
    const n = Math.max(1, Math.floor(level));
    return {
      level: n,
      cups: n <= 3 ? 3 : n <= 6 ? 4 : 5,
      swaps: Math.min(4 + 2 * n, 24),
      swapMs: Math.max(170, 520 - (n - 1) * 35),
    };
  },

  /* Random position for the ball at the start of a round. */
  pickBall(cups, rng) {
    return Math.floor(rng() * cups);
  },

  /* A sequence of swaps: adjacent pairs like before, but from level 4 (with
     4+ cups) the pool also holds non-adjacent pairs — the renderer sails those
     on a higher arc. Adjacent pairs are weighted double so long hops stay the
     exception. Never swaps a cup with itself and never walks the same pair
     three times in a row. */
  makeSwaps(count, cups, rng, level = 1) {
    const wild = Math.max(1, Math.floor(level)) >= 4 && cups >= 4;
    const pool = []; // unique pairs [a, b] with a < b
    for (let a = 0; a < cups - 1; a++) pool.push([a, a + 1]);
    if (wild) {
      for (let a = 0; a < cups - 2; a++) {
        for (let b = a + 2; b < cups; b++) pool.push([a, b]);
      }
    }
    const weight = (i) => (wild && i < cups - 1 ? 2 : 1);
    const total = pool.reduce((s, _, i) => s + weight(i), 0);

    const pickIndex = (except) => {
      let r = rng() * (total - (except >= 0 ? weight(except) : 0));
      let best = -1;
      for (let i = 0; i < pool.length; i++) {
        if (i === except) continue;
        best = i;
        r -= weight(i);
        if (r < 0) return i;
      }
      return best; // guard against rounding at the tail of the range
    };

    const swaps = [];
    let last = -1; // index into `pool`
    let run = 0;
    for (let i = 0; i < Math.max(0, count); i++) {
      let pi = pickIndex(-1);
      if (pi === last && run >= 2) {
        // pick any pair except the one already used twice in a row
        pi = pickIndex(pi);
      }
      if (pi === last) run += 1;
      else { last = pi; run = 1; }
      swaps.push({ a: pool[pi][0], b: pool[pi][1] });
    }
    return swaps;
  },

  /* Where the ball ends up after the swaps. */
  applySwaps(ballPos, swaps) {
    let pos = ballPos;
    for (const s of swaps) {
      if (pos === s.a) pos = s.b;
      else if (pos === s.b) pos = s.a;
    }
    return pos;
  },

  /* True when the guess matches the ball's position. */
  isCorrect(guessPos, ballPos) {
    return guessPos === ballPos;
  },

  /* From level 5, occasionally schedule a bluff: after `after` swaps a cup
     (never the one holding the ball at that moment) lifts briefly.
     Returns null when no fake-out should happen. */
  fakeOut(level, cups, swaps, ballPos, rng) {
    if (level < 5 || swaps.length < 3 || rng() >= 0.35) return null;
    const after = 1 + Math.floor(rng() * (swaps.length - 1));
    const ballNow = Rules.applySwaps(ballPos, swaps.slice(0, after));
    let cup = Math.floor(rng() * cups);
    if (cup === ballNow) cup = (cup + 1 + Math.floor(rng() * (cups - 1))) % cups;
    return { after, cup };
  },
};

if (typeof module !== 'undefined') module.exports = Rules;
else window.Rules = Rules;
