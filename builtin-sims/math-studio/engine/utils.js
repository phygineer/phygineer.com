// Shared math utilities: errors, formatting, exact BigInt rationals, and CAS access.

export class MathError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MathError';
  }
}

export function roundNum(x, nd = 6) {
  if (x == null || !Number.isFinite(x)) return null;
  const f = 10 ** nd;
  const r = Math.round(x * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

export function fmtNum(x, nd = 4) {
  if (x == null || !Number.isFinite(x)) return '—';
  const r = roundNum(x, nd);
  if (r === null) return '—';
  if (Math.abs(r) >= 1e9 || (Math.abs(r) > 0 && Math.abs(r) < 1e-6)) {
    return r.toExponential(4);
  }
  return String(r);
}

export function gcdBig(a, b) {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b !== 0n) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

export function lcmBig(a, b) {
  if (a === 0n || b === 0n) return 0n;
  const g = gcdBig(a, b);
  const res = (a / g) * b;
  return res < 0n ? -res : res;
}

/** Exact rational number backed by BigInt for lossless matrix & geometry math. */
export class Rational {
  constructor(num, den = 1n) {
    if (den === 0n) throw new MathError('Division by zero.');
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    const g = gcdBig(num, den);
    this.n = num / g;
    this.d = den / g;
  }

  static from(v) {
    if (v instanceof Rational) return v;
    if (typeof v === 'bigint') return new Rational(v, 1n);
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new MathError('Value must be a finite number.');
      if (Number.isInteger(v)) return new Rational(BigInt(v), 1n);
      const s = v.toPrecision(12);
      return Rational.parse(s);
    }
    if (typeof v === 'string') return Rational.parse(v);
    throw new MathError(`Invalid number: ${v}`);
  }

  static parse(str) {
    const s = String(str).trim();
    if (!s) throw new MathError('Empty number.');
    if (s.includes('/')) {
      const [a, b] = s.split('/');
      return Rational.parse(a).div(Rational.parse(b));
    }
    const m = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
    if (!m) {
      const f = Number(s);
      if (!Number.isFinite(f)) throw new MathError(`Invalid number: ${s}`);
      return Rational.from(f);
    }
    const sign = m[1] === '-' ? -1n : 1n;
    const intPart = m[2] || '0';
    const fracPart = m[3] || '';
    const exp = m[4] ? parseInt(m[4], 10) : 0;
    let digits = BigInt(intPart + fracPart);
    let pow10 = exp - fracPart.length;
    if (pow10 >= 0) {
      return new Rational(sign * digits * (10n ** BigInt(pow10)), 1n);
    }
    return new Rational(sign * digits, 10n ** BigInt(-pow10));
  }

  isZero() { return this.n === 0n; }
  isOne() { return this.n === 1n && this.d === 1n; }
  neg() { return new Rational(-this.n, this.d); }
  abs() { return new Rational(this.n < 0n ? -this.n : this.n, this.d); }
  add(o) { o = Rational.from(o); return new Rational(this.n * o.d + o.n * this.d, this.d * o.d); }
  sub(o) { o = Rational.from(o); return new Rational(this.n * o.d - o.n * this.d, this.d * o.d); }
  mul(o) { o = Rational.from(o); return new Rational(this.n * o.n, this.d * o.d); }
  div(o) { o = Rational.from(o); return new Rational(this.n * o.d, this.d * o.n); }
  eq(o) { o = Rational.from(o); return this.n === o.n && this.d === o.d; }
  toNumber() { return Number(this.n) / Number(this.d); }
  toLatex() {
    if (this.d === 1n) return this.n.toString();
    if (this.n < 0n) return `-\\frac{${(-this.n).toString()}}{${this.d.toString()}}`;
    return `\\frac{${this.n.toString()}}{${this.d.toString()}}`;
  }
  toString() {
    return this.d === 1n ? this.n.toString() : `${this.n}/${this.d}`;
  }
}

let _injectedNerdamer = null;

export function setNerdamer(lib) {
  _injectedNerdamer = lib;
}

export function getNerdamer() {
  if (_injectedNerdamer) return _injectedNerdamer;
  const g = globalThis.NerdamerLib;
  if (g) return g.default || g;
  if (typeof globalThis.nerdamer === 'function') return globalThis.nerdamer;
  throw new MathError('Symbolic CAS engine (Nerdamer) is not loaded.');
}

/** Normalize user math text for Nerdamer (unicode operators, implicit signs). */
export function normalizeExpr(raw) {
  if (raw == null || !String(raw).trim()) throw new MathError('Enter a mathematical expression.');
  let s = String(raw).trim()
    .replace(/[−–—]/g, '-')
    .replace(/[×·]/g, '*')
    .replace(/÷/g, '/')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/π/g, 'pi')
    .replace(/√\(/g, 'sqrt(')
    .replace(/\bln\(/gi, 'log(');
  if (s.length > 400) throw new MathError('Expression is too long.');
  return s;
}

/** Compile a 1-variable expression string into a fast JS function f(x). */
export function compileFunction(exprStr, variable = 'x') {
  const nerdamer = getNerdamer();
  const clean = normalizeExpr(exprStr);
  try {
    const fn = nerdamer(clean).buildFunction([variable]);
    return (x) => {
      try {
        const y = fn(x);
        return typeof y === 'number' && Number.isFinite(y) ? y : NaN;
      } catch {
        return NaN;
      }
    };
  } catch (e) {
    throw new MathError(`Could not parse '${exprStr}': ${e.message || e}`);
  }
}

/** Pick the primary plotting variable from a Nerdamer expression. */
export function pickVariable(exprObj, prefer) {
  const vars = (exprObj.variables ? exprObj.variables() : []).filter((v) => v !== 'e' && v !== 'pi' && v !== 'i');
  if (prefer && vars.includes(prefer)) return prefer;
  if (vars.includes('x')) return 'x';
  if (vars.includes('t')) return 't';
  if (vars.length > 0) return vars[0];
  return prefer || 'x';
}

/** Numerical root finder on [xMin, xMax] via sign-change + bisection. */
export function findNumericRoots(fn, xMin = -10, xMax = 10, steps = 600) {
  const roots = [];
  const dx = (xMax - xMin) / steps;
  let prevX = xMin;
  let prevY = fn(prevX);

  const pushRoot = (r) => {
    const rounded = roundNum(r, 6);
    if (rounded === null) return;
    if (!roots.some((e) => Math.abs(e - rounded) < 1e-3)) roots.push(rounded);
  };

  for (let i = 1; i <= steps; i++) {
    const x = xMin + i * dx;
    const y = fn(x);
    if (Number.isFinite(y) && Math.abs(y) < 1e-9) {
      pushRoot(x);
    } else if (Number.isFinite(prevY) && Number.isFinite(y) && prevY * y < 0) {
      // Avoid vertical asymptotes by checking jump size
      if (Math.abs(y - prevY) < 1e4) {
        let lo = prevX, hi = x, yLo = prevY;
        for (let k = 0; k < 48; k++) {
          const mid = 0.5 * (lo + hi);
          const yMid = fn(mid);
          if (!Number.isFinite(yMid)) break;
          if (Math.abs(yMid) < 1e-12) { lo = hi = mid; break; }
          if (yLo * yMid <= 0) { hi = mid; } else { lo = mid; yLo = yMid; }
        }
        const candidate = 0.5 * (lo + hi);
        if (Math.abs(fn(candidate)) < 1e-3) pushRoot(candidate);
      }
    }
    prevX = x;
    prevY = y;
  }
  return roots.sort((a, b) => a - b);
}

/** Adaptive Simpson's numerical integration on [a, b]. */
export function simpsonIntegrate(fn, a, b, n = 400) {
  const m = n % 2 === 0 ? n : n + 1;
  const h = (b - a) / m;
  let sum = 0;
  for (let i = 0; i <= m; i++) {
    const x = a + i * h;
    const y = fn(x);
    if (!Number.isFinite(y)) return NaN;
    const w = (i === 0 || i === m) ? 1 : (i % 2 === 0 ? 2 : 4);
    sum += w * y;
  }
  return (h / 3) * sum;
}

const api = {
  MathError, roundNum, fmtNum, gcdBig, lcmBig, Rational,
  setNerdamer, getNerdamer, normalizeExpr, compileFunction,
  pickVariable, findNumericRoots, simpsonIntegrate,
};
globalThis.MathUtils = api;
export default api;
