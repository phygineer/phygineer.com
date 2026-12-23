// Waveform and ruler maths for Audio Studio. Tested in wave.test.js.
(() => {
  'use strict';
  const BASE = 256, STEP = 4;

  /** Lowest, highest and mean-square level at several block sizes, so any zoom draws quickly. */
  function buildLevels(data) {
    const levels = [];
    let n = Math.ceil(data.length / BASE), size = BASE;
    let lo = new Float32Array(n), hi = new Float32Array(n), sq = new Float32Array(n);
    for (let b = 0; b < n; b++) {
      const end = Math.min(data.length, (b + 1) * BASE);
      let min = Infinity, max = -Infinity, sum = 0;
      for (let i = b * BASE; i < end; i++) { const v = data[i]; if (v < min) min = v; if (v > max) max = v; sum += v * v; }
      lo[b] = min; hi[b] = max; sq[b] = sum / (end - b * BASE);
    }
    levels.push({ size, lo, hi, sq });
    while (n > 512) {
      const m = Math.ceil(n / STEP), l2 = new Float32Array(m), h2 = new Float32Array(m), s2 = new Float32Array(m);
      for (let b = 0; b < m; b++) {
        const end = Math.min(n, (b + 1) * STEP);
        let min = Infinity, max = -Infinity, sum = 0;
        for (let i = b * STEP; i < end; i++) { if (lo[i] < min) min = lo[i]; if (hi[i] > max) max = hi[i]; sum += sq[i]; }
        l2[b] = min; h2[b] = max; s2[b] = sum / (end - b * STEP);
      }
      [lo, hi, sq, n, size] = [l2, h2, s2, m, size * STEP];
      levels.push({ size, lo, hi, sq });
    }
    return levels;
  }

  /** { min, max, rms } of data between two sample positions. */
  function measure(data, levels, from, to) {
    const s = Math.max(0, Math.floor(from)), e = Math.min(data.length, Math.max(s + 1, Math.ceil(to)));
    if (s >= e) return { min: 0, max: 0, rms: 0 };
    let level = null;
    for (const l of levels) if (l.size * 2 <= e - s) level = l;
    let min = Infinity, max = -Infinity, sum = 0, n = 0;
    if (!level) {
      for (let i = s; i < e; i++) { const v = data[i]; if (v < min) min = v; if (v > max) max = v; sum += v * v; n++; }
    } else {
      const a = Math.floor(s / level.size), b = Math.min(level.lo.length, Math.ceil(e / level.size));
      for (let i = a; i < b; i++) { if (level.lo[i] < min) min = level.lo[i]; if (level.hi[i] > max) max = level.hi[i]; sum += level.sq[i]; n++; }
    }
    return { min, max, rms: Math.sqrt(sum / n) };
  }

  /** Seconds between labelled ruler marks, so labels stay at least minGap pixels apart. */
  function tickStep(pxPerSec, minGap = 84) {
    const want = minGap / pxPerSec;
    for (const s of [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800]) if (s >= want) return s;
    return Math.ceil(want / 3600) * 3600;
  }
  function tickLabel(t, step) {
    const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
    const whole = Math.floor(t + 1e-6), hours = Math.floor(whole / 3600), min = Math.floor(whole / 60) % 60;
    const sec = (Math.max(0, t - whole) + whole % 60).toFixed(digits).padStart(digits ? digits + 3 : 2, '0');
    return `${hours ? `${hours}:${String(min).padStart(2, '0')}` : min}:${sec}`;
  }

  globalThis.Wave = { buildLevels, measure, tickStep, tickLabel };
})();
