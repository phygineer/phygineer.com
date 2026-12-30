// Statistics & Probability: descriptive stats, distributions, combinatorics, OLS regression.
import { MathError, roundNum, fmtNum } from './utils.js';

const MAX_POINTS = 10000;
const MAX_COUNT_PARAM = 1000000;

function cleanValues(values) {
  if (!Array.isArray(values) || values.length === 0) throw new MathError('Provide a list of numbers.');
  if (values.length > MAX_POINTS) throw new MathError(`Too many data points (max ${MAX_POINTS}).`);
  const out = [];
  for (const v of values) {
    const f = Number(v);
    if (!Number.isFinite(f)) throw new MathError(`'${v}' is not a valid finite number.`);
    out.push(f);
  }
  return out;
}

function percentile(sorted, p) {
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

// ── Special functions (erf, logGamma, regularized incomplete beta) ───────────

function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

function normalPdf(x, mu, sigma) {
  const z = (x - mu) / sigma;
  return Math.exp(-0.5 * z * z) / (sigma * Math.sqrt(2 * Math.PI));
}

function normalCdf(x, mu, sigma) {
  return 0.5 * (1 + erf((x - mu) / (sigma * Math.SQRT2)));
}

function logGamma(z) {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) x += p[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

function betacf(a, b, x) {
  const MAXIT = 200;
  const EPS = 3e-12;
  const FPMIN = 1e-30;
  let qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function regIncompleteBeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return bt * betacf(a, b, x) / a;
  return 1 - bt * betacf(b, a, 1 - x) / b;
}

function studentTCdf(t, df) {
  const x = df / (df + t * t);
  const ib = regIncompleteBeta(x, df / 2, 0.5);
  return t >= 0 ? 1 - 0.5 * ib : 0.5 * ib;
}

function studentTPpf(p, df) {
  // Bisection on monotonic studentTCdf
  let lo = -50, hi = 50;
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (studentTCdf(mid, df) < p) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}

// ── Descriptive Statistics ───────────────────────────────────────────────────

export function describeDataset(values) {
  const data = cleanValues(values);
  const n = data.length;
  const sorted = [...data].sort((a, b) => a - b);
  const sum = data.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const min = sorted[0];
  const max = sorted[n - 1];
  const q1 = percentile(sorted, 25);
  const median = percentile(sorted, 50);
  const q3 = percentile(sorted, 75);
  const sqDiff = data.reduce((acc, v) => acc + (v - mean) ** 2, 0);
  const popVar = sqDiff / n;
  const sampleVar = n > 1 ? sqDiff / (n - 1) : null;

  // Modes (only if at least one value repeats)
  const counts = new Map();
  let maxFreq = 0;
  for (const v of data) {
    const c = (counts.get(v) || 0) + 1;
    counts.set(v, c);
    if (c > maxFreq) maxFreq = c;
  }
  const modes = maxFreq > 1 ? [...counts.entries()].filter(([, c]) => c === maxFreq).map(([v]) => v).sort((a, b) => a - b) : null;

  const stats = [
    { label: 'Count', value: String(n), note: '' },
    { label: 'Sum', value: fmtNum(sum), note: '' },
    { label: 'Mean', value: fmtNum(mean), note: 'average' },
    { label: 'Median', value: fmtNum(median), note: 'middle value' },
    { label: 'Mode', value: modes ? modes.map((v) => fmtNum(v)).join(', ') : '—', note: 'most frequent' },
    { label: 'Minimum', value: fmtNum(min), note: '' },
    { label: 'Maximum', value: fmtNum(max), note: '' },
    { label: 'Range', value: fmtNum(max - min), note: 'max − min' },
    { label: 'Q1 (25%)', value: fmtNum(q1), note: 'first quartile' },
    { label: 'Q3 (75%)', value: fmtNum(q3), note: 'third quartile' },
    { label: 'IQR', value: fmtNum(q3 - q1), note: 'Q3 − Q1' },
    { label: 'Variance (sample)', value: sampleVar !== null ? fmtNum(sampleVar) : '—', note: 'spread' },
    { label: 'Std dev (sample)', value: sampleVar !== null ? fmtNum(Math.sqrt(sampleVar)) : '—', note: '√variance' },
    { label: 'Std dev (population)', value: fmtNum(Math.sqrt(popVar)), note: '' },
  ];

  return {
    n,
    stats,
    data,
    five_number: { min, q1, median, q3, max },
    draw: { kind: 'describe', data, five_number: { min, q1, median, q3, max } },
  };
}

// ── Probability Distributions ────────────────────────────────────────────────

function binomialPmf(k, n, p) {
  if (k < 0 || k > n || !Number.isInteger(k)) return 0;
  if (p === 0) return k === 0 ? 1 : 0;
  if (p === 1) return k === n ? 1 : 0;
  const logP = logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1) + k * Math.log(p) + (n - k) * Math.log(1 - p);
  return Math.exp(logP);
}

function poissonPmf(k, lam) {
  if (k < 0 || !Number.isInteger(k)) return 0;
  return Math.exp(k * Math.log(lam) - lam - logGamma(k + 1));
}

export function evaluateDistribution(kind, params = {}, x = null) {
  const k = String(kind || '').trim().toLowerCase();

  if (k === 'normal') {
    const mu = Number(params.mean ?? params.mu ?? 0);
    const sigma = Number(params.std ?? params.sigma ?? 1);
    if (!Number.isFinite(mu) || !Number.isFinite(sigma) || sigma <= 0) {
      throw new MathError('Normal distribution requires finite mean (μ) and positive std dev (σ).');
    }
    const results = [
      { label: 'Mean (μ)', value: roundNum(mu, 4) },
      { label: 'Std dev (σ)', value: roundNum(sigma, 4) },
      { label: 'Variance (σ²)', value: roundNum(sigma * sigma, 4) },
    ];
    let xVal = null;
    if (x != null && x !== '') {
      xVal = Number(x);
      if (!Number.isFinite(xVal)) throw new MathError('x must be a finite number.');
      const pdf = normalPdf(xVal, mu, sigma);
      const cdf = normalCdf(xVal, mu, sigma);
      results.push(
        { label: `PDF f(${xVal})`, value: roundNum(pdf, 6) },
        { label: `P(X ≤ ${xVal})`, value: roundNum(cdf, 6) },
        { label: `P(X > ${xVal})`, value: roundNum(1 - cdf, 6) },
        { label: 'z-score', value: roundNum((xVal - mu) / sigma, 4) },
      );
    }
    return { distribution: 'normal', results, draw: { kind: 'normal', mu, sigma, x: xVal } };
  }

  if (k === 'binomial') {
    const n = Math.floor(Number(params.n));
    const p = Number(params.p);
    if (!Number.isFinite(n) || n < 1 || n > MAX_COUNT_PARAM) throw new MathError(`n must be an integer between 1 and ${MAX_COUNT_PARAM.toLocaleString()}.`);
    if (!Number.isFinite(p) || p < 0 || p > 1) throw new MathError('p must be between 0 and 1.');
    const mean = n * p;
    const variance = n * p * (1 - p);
    const std = Math.sqrt(variance);
    const results = [
      { label: 'Mean (np)', value: roundNum(mean, 4) },
      { label: 'Variance', value: roundNum(variance, 4) },
      { label: 'Std dev', value: roundNum(std, 4) },
    ];
    const lo = Math.max(0, Math.floor(mean - 4.5 * Math.max(std, 1)));
    const hi = Math.min(n, Math.ceil(mean + 4.5 * Math.max(std, 1)));
    const bars = [];
    for (let i = lo; i <= hi; i++) bars.push({ k: i, p: binomialPmf(i, n, p) });
    let xVal = null;
    if (x != null && x !== '') {
      xVal = Math.floor(Number(x));
      if (!Number.isFinite(xVal)) throw new MathError('x must be an integer.');
      const pmf = binomialPmf(xVal, n, p);
      let cdf = 0;
      const start = Math.max(0, lo - 20);
      for (let i = start; i <= Math.min(n, xVal); i++) cdf += binomialPmf(i, n, p);
      results.push(
        { label: `P(X = ${xVal})`, value: roundNum(pmf, 6) },
        { label: `P(X ≤ ${xVal})`, value: roundNum(Math.min(1, cdf), 6) },
      );
    }
    return { distribution: 'binomial', results, draw: { kind: 'discrete', dist: 'binomial', n, p, bars, x: xVal } };
  }

  if (k === 'poisson') {
    const lam = Number(params.lam ?? params.lambda);
    if (!Number.isFinite(lam) || lam <= 0 || lam > MAX_COUNT_PARAM) {
      throw new MathError(`λ must be positive and at most ${MAX_COUNT_PARAM.toLocaleString()}.`);
    }
    const std = Math.sqrt(lam);
    const results = [
      { label: 'Mean (λ)', value: roundNum(lam, 4) },
      { label: 'Variance (λ)', value: roundNum(lam, 4) },
      { label: 'Std dev (√λ)', value: roundNum(std, 4) },
    ];
    const lo = Math.max(0, Math.floor(lam - 4.5 * Math.max(std, 1)));
    const hi = Math.ceil(lam + 4.5 * Math.max(std, 1));
    const bars = [];
    for (let i = lo; i <= hi; i++) bars.push({ k: i, p: poissonPmf(i, lam) });
    let xVal = null;
    if (x != null && x !== '') {
      xVal = Math.floor(Number(x));
      if (!Number.isFinite(xVal)) throw new MathError('x must be an integer.');
      const pmf = poissonPmf(xVal, lam);
      let cdf = 0;
      for (let i = 0; i <= xVal; i++) cdf += poissonPmf(i, lam);
      results.push(
        { label: `P(X = ${xVal})`, value: roundNum(pmf, 6) },
        { label: `P(X ≤ ${xVal})`, value: roundNum(Math.min(1, cdf), 6) },
      );
    }
    return { distribution: 'poisson', results, draw: { kind: 'discrete', dist: 'poisson', lam, bars, x: xVal } };
  }

  throw new MathError("distribution must be 'normal', 'binomial', or 'poisson'.");
}

// ── Combinatorics ────────────────────────────────────────────────────────────

function factorialBig(n) {
  let acc = 1n;
  for (let i = 2n; i <= BigInt(n); i++) acc *= i;
  return acc;
}

export function computeCombinatorics(operation, nRaw, rRaw = null) {
  const op = String(operation || '').trim().toLowerCase();
  const n = Math.floor(Number(nRaw));
  if (!Number.isFinite(n) || n < 0 || n > 170) throw new MathError('n must be an integer between 0 and 170.');

  if (op === 'factorial') {
    const val = factorialBig(n);
    const num = Number(val);
    return {
      operation: 'factorial',
      latex: `${n}! = ${val.toString()}`,
      value: Number.isFinite(num) ? num : val.toString(),
    };
  }

  if (rRaw == null || rRaw === '') throw new MathError(`Provide r for ${op}.`);
  const r = Math.floor(Number(rRaw));
  if (!Number.isFinite(r) || r < 0 || r > n) throw new MathError('r must be an integer with 0 ≤ r ≤ n.');

  if (op === 'combination') {
    const k = Math.min(r, n - r);
    let num = 1n, den = 1n;
    for (let i = 1; i <= k; i++) {
      num *= BigInt(n - k + i);
      den *= BigInt(i);
    }
    const val = num / den;
    return {
      operation: 'combination',
      latex: `\\binom{${n}}{${r}} = \\frac{${n}!}{${r}!(${n}-${r})!} = ${val.toString()}`,
      value: Number.isFinite(Number(val)) ? Number(val) : val.toString(),
    };
  }

  if (op === 'permutation') {
    let val = 1n;
    for (let i = 0; i < r; i++) val *= BigInt(n - i);
    return {
      operation: 'permutation',
      latex: `P(${n}, ${r}) = \\frac{${n}!}{(${n}-${r})!} = ${val.toString()}`,
      value: Number.isFinite(Number(val)) ? Number(val) : val.toString(),
    };
  }

  throw new MathError("operation must be 'combination', 'permutation', or 'factorial'.");
}

// ── OLS Linear Regression ────────────────────────────────────────────────────

export function linearRegression(xValues, yValues, confidence = 0.95) {
  const x = cleanValues(xValues);
  const y = cleanValues(yValues);
  if (x.length !== y.length) throw new MathError('x and y must have the same number of observations.');
  const n = x.length;
  if (n < 3) throw new MathError('Regression requires at least 3 paired observations.');
  if (new Set(x).size < 2) throw new MathError('Predictor x must contain at least two distinct values.');
  const conf = Number(confidence);
  if (!Number.isFinite(conf) || conf <= 0.5 || conf >= 1) throw new MathError('Confidence must be between 0.5 and 1.0.');

  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const rVal = syy === 0 ? 0 : sxy / Math.sqrt(sxx * syy);
  const rSq = rVal * rVal;

  let sse = 0;
  for (let i = 0; i < n; i++) {
    const resid = y[i] - (slope * x[i] + intercept);
    sse += resid * resid;
  }
  const df = n - 2;
  const residualSE = Math.sqrt(sse / df);
  const stdErr = residualSE / Math.sqrt(sxx);
  const tStat = stdErr === 0 ? (slope === 0 ? 0 : Infinity) : Math.abs(slope / stdErr);
  const pVal = Number.isFinite(tStat) ? 2 * (1 - studentTCdf(tStat, df)) : 0;
  const tCrit = studentTPpf((1 + conf) / 2, df);
  const margin = tCrit * stdErr;

  const sign = intercept >= 0 ? '+' : '-';
  const eqLatex = `\\hat{y} = ${roundNum(slope, 4)}x ${sign} ${roundNum(Math.abs(intercept), 4)}`;

  return {
    n,
    slope: roundNum(slope, 6),
    intercept: roundNum(intercept, 6),
    r_value: roundNum(rVal, 6),
    r_squared: roundNum(rSq, 6),
    p_value: roundNum(pVal, 6),
    std_error: roundNum(stdErr, 6),
    residual_std_error: roundNum(residualSE, 6),
    confidence: conf,
    slope_ci: [roundNum(slope - margin, 6), roundNum(slope + margin, 6)],
    equation_latex: eqLatex,
    draw: { kind: 'regression', x, y, slope, intercept },
  };
}

const api = { describeDataset, evaluateDistribution, computeCombinatorics, linearRegression };
globalThis.MathStats = api;
export default api;
