// Algebra: exact rational matrices, sequences & series, polynomial analysis, number theory.
import { MathError, Rational, gcdBig, lcmBig, roundNum, fmtNum, getNerdamer, normalizeExpr, pickVariable, compileFunction, findNumericRoots } from './utils.js';

const MAX_MATRIX_DIM = 8;
const MAX_TERMS = 200;

// ── Matrices (exact BigInt Rational) ─────────────────────────────────────────

function toMatrix(rows) {
  if (!Array.isArray(rows) || rows.length === 0 || !rows.every(Array.isArray)) {
    throw new MathError('Provide a matrix as a list of rows, e.g. [[1,2],[3,4]].');
  }
  const cols = rows[0].length;
  if (cols === 0 || rows.some((r) => r.length !== cols)) {
    throw new MathError('All rows must have the same non-zero length.');
  }
  if (rows.length > MAX_MATRIX_DIM || cols > MAX_MATRIX_DIM) {
    throw new MathError(`Matrix too large (max ${MAX_MATRIX_DIM}×${MAX_MATRIX_DIM}).`);
  }
  return rows.map((r) => r.map((v) => Rational.from(v)));
}

function matLatex(M) {
  const body = M.map((row) => row.map((c) => c.toLatex()).join(' & ')).join(' \\\\ ');
  return `\\begin{bmatrix} ${body} \\end{bmatrix}`;
}

function matToNumbers(M) {
  return M.map((row) => row.map((c) => roundNum(c.toNumber(), 6)));
}

function cloneMat(M) {
  return M.map((row) => [...row]);
}

function matMul(A, B) {
  const r = A.length, k = A[0].length, c = B[0].length;
  const out = Array.from({ length: r }, () => Array.from({ length: c }, () => new Rational(0n)));
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) {
      let sum = new Rational(0n);
      for (let t = 0; t < k; t++) sum = sum.add(A[i][t].mul(B[t][j]));
      out[i][j] = sum;
    }
  }
  return out;
}

function matRref(A) {
  const M = cloneMat(A);
  const rows = M.length, cols = M[0].length;
  const pivots = [];
  let r = 0;
  for (let c = 0; c < cols && r < rows; c++) {
    let pivotRow = -1;
    for (let i = r; i < rows; i++) {
      if (!M[i][c].isZero()) { pivotRow = i; break; }
    }
    if (pivotRow === -1) continue;
    [M[r], M[pivotRow]] = [M[pivotRow], M[r]];
    const pv = M[r][c];
    for (let j = 0; j < cols; j++) M[r][j] = M[r][j].div(pv);
    for (let i = 0; i < rows; i++) {
      if (i !== r && !M[i][c].isZero()) {
        const factor = M[i][c];
        for (let j = 0; j < cols; j++) M[i][j] = M[i][j].sub(factor.mul(M[r][j]));
      }
    }
    pivots.push(c);
    r++;
  }
  return { rref: M, pivots };
}

function matDet(A) {
  const n = A.length;
  const M = cloneMat(A);
  let det = new Rational(1n);
  for (let i = 0; i < n; i++) {
    let piv = -1;
    for (let r = i; r < n; r++) {
      if (!M[r][i].isZero()) { piv = r; break; }
    }
    if (piv === -1) return new Rational(0n);
    if (piv !== i) {
      [M[i], M[piv]] = [M[piv], M[i]];
      det = det.neg();
    }
    const pv = M[i][i];
    det = det.mul(pv);
    for (let r = i + 1; r < n; r++) {
      if (!M[r][i].isZero()) {
        const factor = M[r][i].div(pv);
        for (let c = i; c < n; c++) M[r][c] = M[r][c].sub(factor.mul(M[i][c]));
      }
    }
  }
  return det;
}

function matInverse(A) {
  const n = A.length;
  const aug = A.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => new Rational(i === j ? 1n : 0n)),
  ]);
  const { rref, pivots } = matRref(aug);
  if (pivots.length < n || pivots[n - 1] >= n) {
    throw new MathError('This matrix is singular (determinant = 0) — it has no inverse.');
  }
  return rref.map((row) => row.slice(n));
}

function matTrace(A) {
  let tr = new Rational(0n);
  for (let i = 0; i < A.length; i++) tr = tr.add(A[i][i]);
  return tr;
}

/** Faddeev-LeVerrier algorithm: returns characteristic polynomial coeffs [c_n, c_{n-1}, ..., c_0] for det(λI - A). */
function charPolyCoeffs(A) {
  const n = A.length;
  const I = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => new Rational(i === j ? 1n : 0n)));
  let M = Array.from({ length: n }, () => Array.from({ length: n }, () => new Rational(0n)));
  const coeffs = [new Rational(1n)]; // leading λ^n
  let c = new Rational(1n);
  for (let k = 1; k <= n; k++) {
    // M_k = A * M_{k-1} + c_{k-1} * I
    const AM = matMul(A, M);
    M = AM.map((row, i) => row.map((val, j) => val.add(c.mul(I[i][j]))));
    const tr = matTrace(matMul(A, M));
    c = tr.div(new Rational(-BigInt(k)));
    coeffs.push(c);
  }
  return coeffs;
}

function polyLatex(coeffs, sym = '\\lambda') {
  const n = coeffs.length - 1;
  const parts = [];
  for (let i = 0; i <= n; i++) {
    const c = coeffs[i];
    if (c.isZero()) continue;
    const deg = n - i;
    const neg = c.n < 0n;
    const absC = c.abs();
    const sign = parts.length === 0 ? (neg ? '-' : '') : (neg ? ' - ' : ' + ');
    let term = '';
    if (deg === 0) term = absC.toLatex();
    else {
      const coeffStr = absC.isOne() ? '' : absC.toLatex();
      term = deg === 1 ? `${coeffStr}${sym}` : `${coeffStr}${sym}^{${deg}}`;
    }
    parts.push(sign + term);
  }
  return parts.length ? parts.join('') : '0';
}

function polyToPlain(coeffs, sym = 'x') {
  const n = coeffs.length - 1;
  const parts = [];
  for (let i = 0; i <= n; i++) {
    const c = coeffs[i];
    if (c.isZero()) continue;
    const deg = n - i;
    parts.push(`(${c.toString()})*${sym}^${deg}`);
  }
  return parts.join('+') || '0';
}

export function matrixOp(operation, a, b = null) {
  const op = String(operation || '').trim().toLowerCase();
  const A = toMatrix(a);
  const rows = A.length, cols = A[0].length;
  const aTex = matLatex(A);

  if (op === 'determinant') {
    if (rows !== cols) throw new MathError(`Determinant requires a square matrix (got ${rows}×${cols}).`);
    const det = matDet(A);
    return { operation: op, matrix_latex: aTex, matrix_b_latex: null, result_latex: det.toLatex(), result_matrix: null, value: roundNum(det.toNumber(), 6) };
  }
  if (op === 'inverse') {
    if (rows !== cols) throw new MathError(`Inverse requires a square matrix (got ${rows}×${cols}).`);
    const inv = matInverse(A);
    return { operation: op, matrix_latex: aTex, matrix_b_latex: null, result_latex: matLatex(inv), result_matrix: matToNumbers(inv), value: null };
  }
  if (op === 'transpose') {
    const T = Array.from({ length: cols }, (_, j) => Array.from({ length: rows }, (_, i) => A[i][j]));
    return { operation: op, matrix_latex: aTex, matrix_b_latex: null, result_latex: matLatex(T), result_matrix: matToNumbers(T), value: null };
  }
  if (op === 'rank') {
    const { pivots } = matRref(A);
    return { operation: op, matrix_latex: aTex, matrix_b_latex: null, result_latex: String(pivots.length), result_matrix: null, value: pivots.length };
  }
  if (op === 'trace') {
    if (rows !== cols) throw new MathError(`Trace requires a square matrix (got ${rows}×${cols}).`);
    const tr = matTrace(A);
    return { operation: op, matrix_latex: aTex, matrix_b_latex: null, result_latex: tr.toLatex(), result_matrix: null, value: roundNum(tr.toNumber(), 6) };
  }
  if (op === 'rref') {
    const { rref, pivots } = matRref(A);
    const pivotTxt = pivots.length ? pivots.map((p) => p + 1).join(', ') : '\\varnothing';
    return {
      operation: op, matrix_latex: aTex, matrix_b_latex: null,
      result_latex: `${matLatex(rref)}\\quad \\text{pivot columns: } ${pivotTxt}`,
      result_matrix: matToNumbers(rref), value: null,
    };
  }
  if (op === 'characteristic_polynomial' || op === 'eigenvalues') {
    if (rows !== cols) throw new MathError(`${op.replace('_', ' ')} requires a square matrix (got ${rows}×${cols}).`);
    if (rows > 5) throw new MathError('Eigenvalue and characteristic-polynomial analysis is limited to 5×5 matrices.');
    const coeffs = charPolyCoeffs(A);
    if (op === 'characteristic_polynomial') {
      return {
        operation: op, matrix_latex: aTex, matrix_b_latex: null,
        result_latex: `p_A(\\lambda) = ${polyLatex(coeffs, '\\lambda')}`,
        result_matrix: null, value: null,
      };
    }
    // Solve charpoly roots using Nerdamer (or quadratic formula for 2×2)
    let rootStrs = [];
    try {
      const nerdamer = getNerdamer();
      const expr = polyToPlain(coeffs, 'x');
      const solved = nerdamer.solve(expr, 'x');
      const elems = solved.elements || solved.symbol?.elements || [];
      rootStrs = elems.map((el) => el.toTeX ? el.toTeX() : String(el));
    } catch {
      // Numeric fallback
      const fn = (x) => coeffs.reduce((acc, c) => acc * x + c.toNumber(), 0);
      rootStrs = findNumericRoots(fn, -100, 100, 2000).map((r) => fmtNum(r, 4));
    }
    const resTex = rootStrs.length
      ? `\\left\\{ ${rootStrs.join(',\\; ')} \\right\\}`
      : '\\text{No closed-form eigenvalues found}';
    return { operation: op, matrix_latex: aTex, matrix_b_latex: null, result_latex: resTex, result_matrix: null, value: null };
  }
  if (op === 'multiply' || op === 'add' || op === 'subtract') {
    if (b == null) throw new MathError('Provide a second matrix B for this operation.');
    const B = toMatrix(b);
    let R;
    if (op === 'multiply') {
      if (cols !== B.length) throw new MathError(`Cannot multiply: A is ${rows}×${cols}, B is ${B.length}×${B[0].length}.`);
      R = matMul(A, B);
    } else {
      if (rows !== B.length || cols !== B[0].length) {
        throw new MathError(`Matrices must have the same shape to ${op} (A is ${rows}×${cols}, B is ${B.length}×${B[0].length}).`);
      }
      R = A.map((row, i) => row.map((v, j) => (op === 'add' ? v.add(B[i][j]) : v.sub(B[i][j]))));
    }
    return {
      operation: op, matrix_latex: aTex, matrix_b_latex: matLatex(B),
      result_latex: matLatex(R), result_matrix: matToNumbers(R), value: null,
    };
  }
  throw new MathError('Unsupported matrix operation.');
}

// ── Sequences & Series ───────────────────────────────────────────────────────

export function computeSequence({ kind, a1, step, n, want_sum = true }) {
  const k = String(kind || '').trim().toLowerCase();
  const a1Num = Number(a1);
  const stepNum = Number(step);
  const nInt = Math.floor(Number(n));
  if (!Number.isFinite(a1Num) || !Number.isFinite(stepNum)) throw new MathError('a₁ and step must be finite numbers.');
  if (!Number.isFinite(nInt) || nInt < 1 || nInt > MAX_TERMS) throw new MathError(`n must be an integer between 1 and ${MAX_TERMS}.`);

  const previewCount = Math.min(nInt, 20);
  if (k === 'arithmetic') {
    const an = a1Num + (nInt - 1) * stepNum;
    const terms = Array.from({ length: previewCount }, (_, i) => roundNum(a1Num + i * stepNum, 6));
    const res = {
      kind: 'arithmetic', a1: a1Num, step: stepNum, n: nInt,
      an: roundNum(an, 6),
      an_latex: `a_n = a_1 + (n-1)d = ${fmtNum(a1Num)} + (${nInt}-1)(${fmtNum(stepNum)}) = ${fmtNum(an)}`,
      terms_preview: terms,
      sum: null, sum_latex: null, sum_to_infinity: null, sum_to_infinity_latex: null,
      draw: { kind: 'sequence', seqKind: 'arithmetic', terms },
    };
    if (want_sum) {
      const sn = (nInt / 2) * (2 * a1Num + (nInt - 1) * stepNum);
      res.sum = roundNum(sn, 6);
      res.sum_latex = `S_n = \\tfrac{n}{2}\\big(2a_1 + (n-1)d\\big) = ${fmtNum(sn)}`;
    }
    return res;
  }

  if (k === 'geometric') {
    const an = a1Num * (stepNum ** (nInt - 1));
    if (!Number.isFinite(an)) throw new MathError('The terms are too large to compute.');
    const terms = Array.from({ length: previewCount }, (_, i) => roundNum(a1Num * (stepNum ** i), 6));
    const res = {
      kind: 'geometric', a1: a1Num, step: stepNum, n: nInt,
      an: roundNum(an, 6),
      an_latex: `a_n = a_1 r^{n-1} = ${fmtNum(a1Num)} \\cdot ${fmtNum(stepNum)}^{${nInt}-1} = ${fmtNum(an)}`,
      terms_preview: terms,
      sum: null, sum_latex: null, sum_to_infinity: null, sum_to_infinity_latex: null,
      draw: { kind: 'sequence', seqKind: 'geometric', terms },
    };
    if (want_sum) {
      const sn = stepNum === 1 ? a1Num * nInt : a1Num * (1 - stepNum ** nInt) / (1 - stepNum);
      if (!Number.isFinite(sn)) throw new MathError('The sum is too large to compute.');
      res.sum = roundNum(sn, 6);
      res.sum_latex = stepNum === 1
        ? `S_n = n \\cdot a_1 = ${fmtNum(sn)}`
        : `S_n = a_1 \\dfrac{1-r^n}{1-r} = ${fmtNum(sn)}`;
      if (Math.abs(stepNum) < 1) {
        const sInf = a1Num / (1 - stepNum);
        res.sum_to_infinity = roundNum(sInf, 6);
        res.sum_to_infinity_latex = `S_\\infty = \\dfrac{a_1}{1-r} = ${fmtNum(sInf)}`;
      }
    }
    return res;
  }

  throw new MathError("kind must be 'arithmetic' or 'geometric'.");
}

// ── Polynomial Analysis ──────────────────────────────────────────────────────

export function analyzePolynomial(funcStr, variable = 'x') {
  const nerdamer = getNerdamer();
  const clean = normalizeExpr(funcStr);
  const expr = nerdamer(clean);
  const v = pickVariable(expr, variable);
  const expanded = nerdamer(`expand(${clean})`);

  let coeffList;
  try {
    const cVec = nerdamer.coeffs(expanded.toString(), v);
    coeffList = (cVec.elements || cVec.symbol?.elements || []).map((el) => Number(nerdamer(el.toString()).text('decimals')));
    if (!coeffList.length || coeffList.some((c) => !Number.isFinite(c))) {
      throw new Error('non-numeric');
    }
  } catch {
    throw new MathError('This is not a polynomial in a single variable.');
  }

  const degree = coeffList.length - 1;
  const yInt = roundNum(coeffList[0], 6);

  // Roots via Nerdamer + numeric fallback
  const roots = [];
  try {
    const solved = nerdamer.solve(expanded.toString(), v);
    const elems = solved.symbol?.elements || [];
    for (const el of elems) {
      const str = el.toString();
      const isComplex = str.includes('i');
      let val = null;
      if (!isComplex) {
        const num = Number(nerdamer(str).text('decimals'));
        if (Number.isFinite(num)) val = roundNum(num, 6);
      }
      roots.push({ latex: el.toTeX ? el.toTeX() : str, value: val, real: !isComplex });
    }
  } catch {
    const fn = compileFunction(clean, v);
    for (const r of findNumericRoots(fn, -20, 20, 1200)) {
      roots.push({ latex: fmtNum(r, 4), value: r, real: true });
    }
  }

  const realRoots = roots.filter((r) => r.real && r.value !== null).map((r) => r.value);
  const res = {
    input_latex: expr.toTeX(),
    degree,
    roots,
    y_intercept: yInt,
    y_intercept_latex: fmtNum(yInt),
    vertex: null,
    axis_of_symmetry_latex: null,
    discriminant: null,
    discriminant_latex: null,
    draw: { kind: 'polynomial', expr: clean, variable: v, roots: realRoots, vertex: null },
  };

  if (degree === 2) {
    const [c, b, a] = coeffList;
    const vx = -b / (2 * a);
    const vy = a * vx * vx + b * vx + c;
    const disc = b * b - 4 * a * c;
    res.vertex = { x: roundNum(vx, 6), y: roundNum(vy, 6), x_latex: fmtNum(vx), y_latex: fmtNum(vy) };
    res.axis_of_symmetry_latex = `x = ${fmtNum(vx)}`;
    res.discriminant = roundNum(disc, 6);
    res.discriminant_latex = fmtNum(disc);
    res.draw.vertex = [vx, vy];
  }

  return res;
}

// ── Number Theory ────────────────────────────────────────────────────────────

function isPrimeInt(n) {
  if (n < 2) return false;
  if (n === 2 || n === 3) return true;
  if (n % 2 === 0 || n % 3 === 0) return false;
  for (let i = 5; i * i <= n; i += 6) {
    if (n % i === 0 || n % (i + 2) === 0) return false;
  }
  return true;
}

function factorizeInt(n) {
  const factors = [];
  let rem = n;
  let d = 2;
  while (d * d <= rem) {
    let exp = 0;
    while (rem % d === 0) { rem /= d; exp++; }
    if (exp > 0) factors.push({ prime: d, exponent: exp });
    d = d === 2 ? 3 : d + 2;
  }
  if (rem > 1) factors.push({ prime: rem, exponent: 1 });
  return factors;
}

export function numberTheory(operation, aRaw, bRaw = null) {
  const op = String(operation || '').trim().toLowerCase();
  const a = Math.trunc(Number(aRaw));
  if (!Number.isFinite(a)) throw new MathError('a must be an integer.');
  if (Math.abs(a) > 1e12) throw new MathError('Number too large (max 10¹²).');

  if (op === 'gcd' || op === 'lcm') {
    if (bRaw == null || bRaw === '') throw new MathError(`Provide b for ${op}.`);
    const b = Math.trunc(Number(bRaw));
    if (!Number.isFinite(b) || Math.abs(b) > 1e12) throw new MathError('b must be an integer within ±10¹².');
    if (op === 'gcd') {
      const val = Number(gcdBig(BigInt(a), BigInt(b)));
      return { operation: 'gcd', result_latex: `\\gcd(${a}, ${b}) = ${val}`, value: val, is_prime: null, factors: null };
    }
    const val = Number(lcmBig(BigInt(a), BigInt(b)));
    return { operation: 'lcm', result_latex: `\\mathrm{lcm}(${a}, ${b}) = ${val}`, value: val, is_prime: null, factors: null };
  }

  if (op === 'prime_factors' || op === 'factorize') {
    if (a < 2) throw new MathError('Provide an integer ≥ 2 to factorize.');
    const factors = factorizeInt(a);
    const parts = factors.map(({ prime, exponent }) => (exponent > 1 ? `${prime}^{${exponent}}` : String(prime)));
    return {
      operation: 'prime_factors',
      result_latex: `${a} = ${parts.join(' \\times ')}`,
      value: null, is_prime: null, factors,
    };
  }

  if (op === 'is_prime') {
    const prime = isPrimeInt(a);
    return {
      operation: 'is_prime',
      result_latex: `${a}\\text{ is ${prime ? 'prime' : 'not prime'}}`,
      value: null, is_prime: prime, factors: null,
    };
  }

  throw new MathError("operation must be 'gcd', 'lcm', 'prime_factors', or 'is_prime'.");
}

const api = { matrixOp, computeSequence, analyzePolynomial, numberTheory };
globalThis.MathAlgebra = api;
export default api;
