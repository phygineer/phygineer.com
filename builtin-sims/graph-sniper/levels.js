/* Graph Sniper: function families and the campaign levels.
 * Each level stores a secret solution; target points are computed from it, so every level is
 * solvable on the slider grid. Any other parameter set that passes through every target also wins. */
(function (root) {
  'use strict';

  const TAU = Math.PI * 2;

  /** Function families. params: [key, label, min, max, step]. */
  const FAMILIES = {
    linear: {
      name: 'Line',
      form: 'y = m·x + b',
      params: [
        ['m', 'm (slope)', -5, 5, 0.5],
        ['b', 'b (intercept)', -10, 10, 1],
      ],
      f: (p, x) => p.m * x + p.b,
      tip: 'The slope m is rise over run between any two targets. Then b is where the line crosses x = 0.',
      pretty: (p) => `y = ${num(p.m)}x ${sign(p.b)}`,
    },
    vertex: {
      name: 'Parabola (vertex form)',
      form: 'y = a(x − h)² + k',
      params: [
        ['a', 'a (stretch)', -3, 3, 0.25],
        ['h', 'h (shift x)', -8, 8, 1],
        ['k', 'k (shift y)', -10, 10, 1],
      ],
      f: (p, x) => p.a * (x - p.h) ** 2 + p.k,
      tip: 'The vertex (h, k) sits halfway between two targets at the same height. Then a = (y − k) / (x − h)².',
      pretty: (p) => `y = ${num(p.a)}(x ${sign(-p.h)})² ${sign(p.k)}`,
    },
    standard: {
      name: 'Parabola (standard form)',
      form: 'y = a·x² + b·x + c',
      params: [
        ['a', 'a', -2, 2, 0.25],
        ['b', 'b', -5, 5, 0.5],
        ['c', 'c', -10, 10, 1],
      ],
      f: (p, x) => p.a * x * x + p.b * x + p.c,
      tip: 'c is the height at x = 0. The axis of symmetry is x = −b / 2a, halfway between equal-height targets.',
      pretty: (p) => `y = ${num(p.a)}x² ${sign(p.b)}x ${sign(p.c)}`,
    },
    absolute: {
      name: 'Absolute value',
      form: 'y = a·|x − h| + k',
      params: [
        ['a', 'a (slope of arms)', -3, 3, 0.5],
        ['h', 'h (corner x)', -8, 8, 1],
        ['k', 'k (corner y)', -10, 10, 1],
      ],
      f: (p, x) => p.a * Math.abs(x - p.h) + p.k,
      tip: 'Both arms have slope ±a. The corner (h, k) is the highest or lowest target.',
      pretty: (p) => `y = ${num(p.a)}|x ${sign(-p.h)}| ${sign(p.k)}`,
    },
    sine: {
      name: 'Sine wave',
      form: 'y = A·sin(2π(x − h)/T) + k',
      params: [
        ['A', 'A (amplitude)', -6, 6, 0.5],
        ['T', 'T (period)', 2, 20, 1],
        ['h', 'h (phase shift)', -8, 8, 0.5],
        ['k', 'k (midline)', -8, 8, 0.5],
      ],
      f: (p, x) => p.A * Math.sin((TAU * (x - p.h)) / p.T) + p.k,
      tip: 'The midline k is halfway between peak and trough, A is half their gap, and T is the distance from one peak to the next.',
      pretty: (p) => `y = ${num(p.A)}·sin(2π(x ${sign(-p.h)})/${num(p.T)}) ${sign(p.k)}`,
    },
    exponential: {
      name: 'Exponential',
      form: 'y = a·2^(x/d) + c',
      params: [
        ['a', 'a (scale)', -4, 4, 0.5],
        ['d', 'd (doubling distance)', 1, 8, 1],
        ['c', 'c (asymptote)', -8, 8, 1],
      ],
      f: (p, x) => p.a * 2 ** (x / p.d) + p.c,
      tip: 'Far to the left the curve flattens onto y = c. Each step of d to the right doubles the gap above c.',
      pretty: (p) => `y = ${num(p.a)}·2^(x/${num(p.d)}) ${sign(p.c)}`,
    },
    cubic: {
      name: 'Cubic (factored)',
      form: 'y = a(x − p)(x − q)(x − r)',
      params: [
        ['a', 'a (stretch)', -0.5, 0.5, 0.05],
        ['p', 'p (root)', -9, 9, 1],
        ['q', 'q (root)', -9, 9, 1],
        ['r', 'r (root)', -9, 9, 1],
      ],
      f: (p, x) => p.a * (x - p.p) * (x - p.q) * (x - p.r),
      tip: 'Targets on the x-axis are roots. Set p, q, r to them, then solve a from one target off the axis.',
      pretty: (p) => `y = ${num(p.a)}(x ${sign(-p.p)})(x ${sign(-p.q)})(x ${sign(-p.r)})`,
    },
  };

  /** scope: share of the x-range (from the left edge) where the aiming preview is visible. */
  const LEVELS = [
    {
      id: 'first-light', title: 'First Light', family: 'linear', scope: 1,
      brief: 'Three targets on one straight line. Tune the slope and intercept, then fire.',
      start: { m: 0, b: 0 }, solution: { m: 2, b: -3 }, xs: [-2, 1, 4],
    },
    {
      id: 'downhill', title: 'Downhill', family: 'linear', scope: 0.55,
      brief: 'Your scope now fades out past the middle. Read the coordinates and trust the math.',
      start: { m: 1, b: 0 }, solution: { m: -0.5, b: 4 }, xs: [-6, 0, 6],
    },
    {
      id: 'the-arc', title: 'The Arc', family: 'vertex', scope: 1,
      brief: 'A parabola. Find its vertex first, then the stretch that bends it through the rest.',
      start: { a: 1, h: 0, k: 0 }, solution: { a: -0.5, h: 2, k: 6 }, xs: [-2, 0, 2, 6],
    },
    {
      id: 'valley-run', title: 'Valley Run', family: 'standard', scope: 0.5,
      brief: 'Same shape, standard form. The target at x = 0 gives you c for free.',
      start: { a: 1, b: 0, c: 0 }, solution: { a: 0.5, b: 1, c: -4 }, xs: [-6, -2, 2, 4],
    },
    {
      id: 'ricochet', title: 'Ricochet', family: 'absolute', scope: 0.45,
      brief: 'A shot that bends at a single corner. Find the corner, then the angle of the arms.',
      start: { a: 1, h: 0, k: 0 }, solution: { a: -1.5, h: -1, k: 7 }, xs: [-7, -3, -1, 3],
    },
    {
      id: 'signal', title: 'Signal', family: 'sine', scope: 0.4,
      brief: 'A wave. Spot the peak, trough and midline, then match the period.',
      start: { A: 1, T: 10, h: 0, k: 0 }, solution: { A: 3, T: 8, h: -2, k: 2 }, xs: [0, 2, 4, 8],
    },
    {
      id: 'blast-off', title: 'Blast Off', family: 'exponential', scope: 0.35,
      brief: 'Exponential growth. The left targets show the asymptote, the right ones the doubling.',
      start: { a: 1, d: 1, c: 0 }, solution: { a: 2, d: 3, c: -4 }, xs: [-6, 0, 3, 6],
    },
    {
      id: 'serpent', title: 'Serpent', family: 'cubic', scope: 0.3,
      brief: 'The final range. Three roots on the axis and two more targets to pin the stretch.',
      start: { a: 0.1, p: -1, q: 0, r: 1 }, solution: { a: 0.1, p: -5, q: -1, r: 4 }, xs: [-5, -3, -1, 2, 4],
    },
  ];

  function round(v, step) {
    const r = Math.round(v / step) * step;
    return Number(r.toFixed(4));
  }

  function num(v) {
    return String(Number(v.toFixed(3)));
  }

  function sign(v) {
    const n = Number(v.toFixed(3));
    return n < 0 ? `− ${String(-n)}` : `+ ${String(n)}`;
  }

  /** Targets for a level: [{x, y}] computed from its solution. */
  function targetsFor(level) {
    const fam = FAMILIES[level.family];
    return level.xs.map((x) => ({ x, y: Number(fam.f(level.solution, x).toFixed(4)) }));
  }

  /** A random practice level built on the slider grid. rng() returns [0, 1). */
  function randomLevel(rng, n) {
    const keys = Object.keys(FAMILIES);
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const family = keys[Math.floor(rng() * keys.length)];
      const fam = FAMILIES[family];
      const solution = {};
      const start = {};
      for (const [key, , min, max, step] of fam.params) {
        // Keep random solutions away from extreme slider values so curves stay on the board.
        const lo = min + (max - min) * 0.2;
        const hi = max - (max - min) * 0.2;
        solution[key] = round(lo + rng() * (hi - lo), step);
        start[key] = round((min + max) / 2, step);
      }
      if (family === 'cubic') {
        solution.a = round((rng() < 0.5 ? -1 : 1) * (0.05 + rng() * 0.15), 0.05);
        start.a = 0.1;
      }
      if (Object.values(solution).some((v) => v === 0) && family !== 'cubic' && family !== 'linear') continue;
      const xs = new Set();
      while (xs.size < 4) xs.add(Math.round(-8 + rng() * 16));
      const level = {
        id: `practice-${n}`, title: `Practice range ${n}`, family, scope: 0.5, practice: true,
        brief: `A random ${fam.name.toLowerCase()} target set. Fire as often as you like.`,
        start, solution, xs: [...xs].sort((a, b) => a - b),
      };
      const pts = targetsFor(level);
      const onBoard = pts.every((t) => Math.abs(t.y) <= 9.5);
      const spread = Math.max(...pts.map((t) => t.y)) - Math.min(...pts.map((t) => t.y));
      if (onBoard && spread >= 2) return level;
    }
    return { ...LEVELS[0], id: `practice-${n}`, title: `Practice range ${n}`, practice: true };
  }

  const api = { FAMILIES, LEVELS, targetsFor, randomLevel, round, num };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GraphSniper = api;
})(typeof window !== 'undefined' ? window : globalThis);
