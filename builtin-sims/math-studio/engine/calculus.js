// Calculus: definite integral, tangent line, area between curves, limits, Taylor series.
import { MathError, roundNum, fmtNum, getNerdamer, normalizeExpr, pickVariable, compileFunction, findNumericRoots, simpsonIntegrate } from './utils.js';

function checkDiscontinuity(fn, a, b) {
  const N = 400;
  let maxAbs = 0;
  for (let i = 1; i < N; i++) {
    const x = a + ((b - a) * i) / N;
    const y = fn(x);
    if (!Number.isFinite(y) || Math.abs(y) > 1e8) {
      throw new MathError('The function appears unbounded or discontinuous inside [a, b].');
    }
    if (Math.abs(y) > maxAbs) maxAbs = Math.abs(y);
  }
  return maxAbs;
}

export function definiteIntegral({ fn: funcStr, a: aRaw, b: bRaw, variable = 'x' }) {
  const nerdamer = getNerdamer();
  const a = Number(aRaw), b = Number(bRaw);
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new MathError('Bounds a and b must be finite numbers.');
  if (b <= a) throw new MathError('Upper bound b must be greater than lower bound a.');

  const clean = normalizeExpr(funcStr);
  const expr = nerdamer(clean);
  const v = pickVariable(expr, variable);
  const jsFn = compileFunction(clean, v);
  checkDiscontinuity(jsFn, a, b);

  let antiderivTex = null;
  let exactTex = null;
  let val = null;
  try {
    const anti = nerdamer(`integrate(${clean}, ${v})`);
    if (!anti.toString().includes('integrate(')) {
      antiderivTex = anti.toTeX();
      const fB = anti.evaluate({ [v]: b });
      const fA = anti.evaluate({ [v]: a });
      const diff = nerdamer(`(${fB.toString()}) - (${fA.toString()})`);
      const num = Number(diff.text('decimals'));
      if (Number.isFinite(num)) {
        val = roundNum(num, 6);
        exactTex = diff.toTeX();
      }
    }
  } catch {
    // Fall back to numerical integration below
  }

  if (val === null) {
    const num = simpsonIntegrate(jsFn, a, b, 600);
    if (!Number.isFinite(num)) throw new MathError('Could not evaluate this definite integral.');
    val = roundNum(num, 6);
    exactTex = fmtNum(val, 6);
  }

  const inputTex = `\\int_{${fmtNum(a)}}^{${fmtNum(b)}} ${expr.toTeX()}\\, d${v}`;
  const steps = [
    { title: 'Set up the definite integral', latex: inputTex, note: '' },
  ];
  if (antiderivTex) {
    steps.push({ title: `Find the antiderivative F(${v})`, latex: `F(${v}) = ${antiderivTex}`, note: '' });
    steps.push({
      title: 'Evaluate F(b) − F(a)',
      latex: `F(${fmtNum(b)}) - F(${fmtNum(a)}) = ${exactTex}`,
      note: 'Fundamental Theorem of Calculus.',
    });
  } else {
    steps.push({
      title: 'Numerical integration (Simpson’s rule)',
      latex: `${inputTex} \\approx ${fmtNum(val, 6)}`,
      note: 'No closed-form elementary antiderivative was found; computed numerically.',
    });
  }

  return {
    input_latex: inputTex,
    result_latex: exactTex,
    value: val,
    steps,
    draw: { kind: 'integral', expr: clean, variable: v, a, b, value: val },
  };
}

export function tangentLine({ fn: funcStr, a: aRaw, variable = 'x' }) {
  const nerdamer = getNerdamer();
  const a = Number(aRaw);
  if (!Number.isFinite(a)) throw new MathError('Point a must be a finite number.');

  const clean = normalizeExpr(funcStr);
  const expr = nerdamer(clean);
  const v = pickVariable(expr, variable);
  const fprime = nerdamer(`diff(${clean}, ${v})`);
  const y0 = Number(expr.evaluate({ [v]: a }).text('decimals'));
  const slope = Number(fprime.evaluate({ [v]: a }).text('decimals'));
  if (!Number.isFinite(y0) || !Number.isFinite(slope)) {
    throw new MathError(`Function or derivative is undefined at ${v} = ${a}.`);
  }

  const intercept = y0 - slope * a;
  const tanExpr = `${slope}*${v} + (${intercept})`;
  const tanLatex = `y = ${fmtNum(slope, 4)}${v} ${intercept >= 0 ? '+' : '-'} ${fmtNum(Math.abs(intercept), 4)}`;

  const steps = [
    { title: 'Differentiate', latex: `\\frac{d}{d${v}}\\left(${expr.toTeX()}\\right) = ${fprime.toTeX()}`, note: '' },
    { title: `Slope at ${v} = ${fmtNum(a)}`, latex: `f'(${fmtNum(a)}) = ${fmtNum(slope, 4)}`, note: 'The derivative evaluated at the point gives the tangent slope.' },
    { title: 'Point on the curve', latex: `f(${fmtNum(a)}) = ${fmtNum(y0, 4)}`, note: '' },
    { title: `Tangent line: y = f(a) + f'(a)(${v} − a)`, latex: tanLatex, note: '' },
  ];

  return {
    input_latex: expr.toTeX(),
    result_latex: tanLatex,
    slope: roundNum(slope, 6),
    point: [roundNum(a, 6), roundNum(y0, 6)],
    steps,
    draw: { kind: 'tangent', expr: clean, tangent_expr: tanExpr, variable: v, a, y0 },
  };
}

export function areaBetween({ f: fStr, g: gStr, a: aRaw, b: bRaw, variable = 'x' }) {
  const nerdamer = getNerdamer();
  const fClean = normalizeExpr(fStr);
  const gClean = normalizeExpr(gStr);
  const fExpr = nerdamer(fClean);
  const gExpr = nerdamer(gClean);
  const v = pickVariable(fExpr, variable);
  const diffStr = `(${fClean}) - (${gClean})`;
  const diffFn = compileFunction(diffStr, v);

  let a = aRaw != null && aRaw !== '' ? Number(aRaw) : null;
  let b = bRaw != null && bRaw !== '' ? Number(bRaw) : null;
  if (a === null || b === null) {
    const roots = findNumericRoots(diffFn, -20, 20, 1200);
    if (roots.length < 2) {
      throw new MathError('Could not find two intersection points — provide bounds a and b explicitly.');
    }
    if (a === null) a = roots[0];
    if (b === null) b = roots[roots.length - 1];
  }
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) {
    throw new MathError('Bounds must be finite numbers with b > a.');
  }

  checkDiscontinuity(diffFn, a, b);
  const crossings = findNumericRoots(diffFn, a + 1e-6, b - 1e-6, 400);
  const pts = [a, ...crossings, b];
  let totalArea = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const seg = simpsonIntegrate(diffFn, pts[i], pts[i + 1], 300);
    totalArea += Math.abs(seg);
  }
  const signedTotal = simpsonIntegrate(diffFn, a, b, 400);
  const warnings = [];
  if (crossings.length > 0 && Math.abs(totalArea - Math.abs(signedTotal)) > 1e-4) {
    warnings.push('The curves cross inside this interval; the area sums the absolute value of each region.');
  } else if (signedTotal < -1e-6) {
    warnings.push('g(x) is above f(x) on this interval — the area is reported as a positive magnitude.');
  }

  const val = roundNum(totalArea, 6);
  const steps = [
    { title: 'Area between curves', latex: `A = \\int_{${fmtNum(a)}}^{${fmtNum(b)}} \\left|(${fExpr.toTeX()}) - (${gExpr.toTeX()})\\right|\\, d${v}`, note: '' },
    { title: 'Result', latex: `A = ${fmtNum(val, 6)}`, note: crossings.length ? `Split at crossing(s): ${crossings.map((c) => fmtNum(c, 3)).join(', ')}.` : '' },
  ];

  return {
    input_latex: `f(${v}) = ${fExpr.toTeX()},\\ g(${v}) = ${gExpr.toTeX()}`,
    result_latex: fmtNum(val, 6),
    value: val,
    a: roundNum(a, 6),
    b: roundNum(b, 6),
    steps,
    warnings,
    draw: { kind: 'area_between', f_expr: fClean, g_expr: gClean, variable: v, a, b, value: val },
  };
}

const INF_MAP = {
  inf: 'Infinity', '+inf': 'Infinity', infinity: 'Infinity', '+infinity': 'Infinity', '∞': 'Infinity', '+∞': 'Infinity',
  '-inf': '-Infinity', '-infinity': '-Infinity', '-∞': '-Infinity',
};

export function evaluateLimit({ fn: funcStr, point, variable = 'x', direction = null }) {
  const nerdamer = getNerdamer();
  const clean = normalizeExpr(funcStr);
  const expr = nerdamer(clean);
  const v = pickVariable(expr, variable);
  const ptRaw = String(point ?? '0').trim();
  const ptKey = ptRaw.toLowerCase().replace(/\s+/g, '');
  const ptNorm = INF_MAP[ptKey] || normalizeExpr(ptRaw);
  const dir = direction === 'left' || direction === 'right' ? direction : null;

  let resultTex = null;
  let value = null;

  // Symbolic attempt (for two-sided limits)
  if (!dir) {
    try {
      const lim = nerdamer(`limit(${clean}, ${v}, ${ptNorm})`);
      const s = lim.toString();
      if (!s.includes('limit(')) {
        resultTex = lim.toTeX();
        const num = Number(lim.text('decimals'));
        if (Number.isFinite(num)) value = roundNum(num, 6);
      }
    } catch {
      // fall through to numerical probe
    }
  }

  // Numerical probe for one-sided limits or fallback
  if (resultTex === null) {
    const jsFn = compileFunction(clean, v);
    if (ptNorm === 'Infinity' || ptNorm === '-Infinity') {
      const sign = ptNorm === 'Infinity' ? 1 : -1;
      const y1 = jsFn(sign * 1e5);
      const y2 = jsFn(sign * 1e6);
      if (Number.isFinite(y2) && Math.abs(y2 - y1) < 1e-3 * (1 + Math.abs(y2))) {
        value = roundNum(y2, 6);
        resultTex = fmtNum(value, 6);
      } else if (Math.abs(y2) > Math.abs(y1) * 2) {
        resultTex = y2 > 0 ? '\\infty' : '-\\infty';
      } else {
        throw new MathError('Limit does not converge to a finite value.');
      }
    } else {
      const pNum = Number(nerdamer(ptNorm).text('decimals'));
      if (!Number.isFinite(pNum)) throw new MathError(`Could not parse limit point '${point}'.`);
      const probe = (s) => {
        const y1 = jsFn(pNum + s * 1e-6);
        const y2 = jsFn(pNum + s * 1e-8);
        return { y1, y2 };
      };
      const left = probe(-1);
      const right = probe(1);
      const pick = dir === 'left' ? left : dir === 'right' ? right : null;
      if (pick) {
        if (Math.abs(pick.y2) > 1e6 && Math.abs(pick.y2) > Math.abs(pick.y1) * 5) {
          resultTex = pick.y2 > 0 ? '\\infty' : '-\\infty';
        } else if (Number.isFinite(pick.y2)) {
          value = roundNum(pick.y2, 6);
          resultTex = fmtNum(value, 6);
        } else {
          throw new MathError('Could not evaluate one-sided limit.');
        }
      } else if (Number.isFinite(left.y2) && Number.isFinite(right.y2) && Math.abs(left.y2 - right.y2) < 1e-3) {
        value = roundNum(0.5 * (left.y2 + right.y2), 6);
        resultTex = fmtNum(value, 6);
      } else {
        resultTex = '\\text{Does not exist}';
      }
    }
  }

  const ptLatex = ptNorm === 'Infinity' ? '\\infty' : ptNorm === '-Infinity' ? '-\\infty' : nerdamer(ptNorm).toTeX();
  const dirTex = dir === 'left' ? '^-' : dir === 'right' ? '^+' : '';
  const steps = [
    { title: 'Limit expression', latex: `\\lim_{${v} \\to ${ptLatex}${dirTex}} ${expr.toTeX()}`, note: '' },
    { title: 'Result', latex: resultTex, note: '' },
  ];

  return { input_latex: expr.toTeX(), result_latex: resultTex, value, steps };
}

export function taylorSeries({ fn: funcStr, a: aRaw = 0, order: orderRaw = 5, variable = 'x' }) {
  const nerdamer = getNerdamer();
  const a = Number(aRaw);
  const order = Math.max(1, Math.min(12, Math.floor(Number(orderRaw) || 5)));
  if (!Number.isFinite(a)) throw new MathError('Expansion point a must be a finite number.');

  const clean = normalizeExpr(funcStr);
  const expr = nerdamer(clean);
  const v = pickVariable(expr, variable);

  let approxStr;
  let approxTex;
  try {
    const ser = nerdamer(`taylor(${clean}, ${v}, ${a}, ${order})`);
    approxStr = ser.toString();
    approxTex = ser.toTeX();
  } catch (e) {
    throw new MathError(`Could not compute Taylor series: ${e.message || e}`);
  }

  const steps = [
    {
      title: `Taylor polynomial of order ${order} about ${v} = ${fmtNum(a)}`,
      latex: `P_{${order}}(${v}) = ${approxTex}`,
      note: 'Each term uses a higher derivative of f evaluated at a, divided by that term’s factorial.',
    },
  ];

  return {
    input_latex: expr.toTeX(),
    result_latex: approxTex,
    steps,
    draw: { kind: 'taylor', expr: clean, approx_expr: approxStr, variable: v, a, order },
  };
}

const api = { definiteIntegral, tangentLine, areaBetween, evaluateLimit, taylorSeries };
globalThis.MathCalculus = api;
export default api;
