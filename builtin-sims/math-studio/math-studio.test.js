import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import nerdamer from 'nerdamer';

import { setNerdamer } from './engine/utils.js';
import { solveProblem, plotFunctions } from './engine/solve.js';
import { listShapes, computeGeometry } from './engine/geometry.js';
import { describeDataset, evaluateDistribution, computeCombinatorics, linearRegression } from './engine/stats.js';
import { definiteIntegral, tangentLine, areaBetween, evaluateLimit, taylorSeries } from './engine/calculus.js';
import { matrixOp, computeSequence, analyzePolynomial, numberTheory } from './engine/algebra.js';
import { unitCircle, solveTriangle } from './engine/trig.js';
import { interestGrowth, loanEmi, computeCagr, annuityFutureValue } from './engine/finance.js';

setNerdamer(nerdamer);

describe('Math Studio — Solve & Plot', () => {
  it('solves linear and quadratic equations with steps', () => {
    const lin = solveProblem('2x + 3 = 7');
    assert.equal(lin.operation, 'solve');
    assert.deepEqual(lin.solutions.map((s) => s.value), [2]);
    assert.ok(lin.steps.length >= 2);

    const quad = solveProblem('x^2 - 5x + 6 = 0');
    assert.deepEqual(quad.solutions.map((s) => s.value).sort((a, b) => a - b), [2, 3]);
    assert.ok(quad.steps.some((s) => s.title.includes('Discriminant')));
  });

  it('solves 2-variable linear systems', () => {
    const sys = solveProblem('x + y = 5; x - y = 1');
    const byVar = Object.fromEntries(sys.solutions.map((s) => [s.variable, s.value]));
    assert.equal(byVar.x, 3);
    assert.equal(byVar.y, 2);
  });

  it('supports factor, expand, derivative, integrate, and multi-plot', () => {
    const exp = solveProblem('(x+1)(x-3)', { operation: 'expand' });
    assert.equal(exp.operation, 'expand');
    const der = solveProblem('x^3 + sin(x)', { operation: 'derivative' });
    assert.ok(der.result_latex.includes('3'));
    const plot = plotFunctions({ functions: ['x^2 - 4', 'x'], x_min: -5, x_max: 5 });
    assert.ok(plot.roots.includes(-2) && plot.roots.includes(2));
  });
});

describe('Math Studio — Geometry (20 shapes)', () => {
  it('lists and computes all 20 shapes', () => {
    const shapes = listShapes();
    assert.equal(shapes.length, 20);
    for (const s of shapes) {
      const dims = Object.fromEntries(s.params.map((p) => [p.name, p.def]));
      const res = computeGeometry(s.key, dims);
      assert.equal(res.shape, s.key);
      assert.ok(res.measurements.length >= 1);
      assert.ok(Number.isFinite(res.measurements[0].value));
    }
  });
});

describe('Math Studio — Statistics & Probability', () => {
  it('computes descriptive stats, distributions, combinatorics, and OLS regression', () => {
    const desc = describeDataset([10, 20, 20, 30, 40]);
    assert.equal(desc.n, 5);
    assert.equal(desc.five_number.median, 20);

    const norm = evaluateDistribution('normal', { mean: 0, std: 1 }, 0);
    const cdfRow = norm.results.find((r) => r.label.startsWith('P(X ≤'));
    assert.ok(Math.abs(cdfRow.value - 0.5) < 1e-4);

    const comb = computeCombinatorics('combination', 10, 3);
    assert.equal(comb.value, 120);

    const reg = linearRegression([1, 2, 3, 4, 5], [3, 5, 7, 9, 11], 0.95);
    assert.ok(Math.abs(reg.slope - 2) < 1e-6);
    assert.ok(Math.abs(reg.intercept - 1) < 1e-6);
    assert.ok(Math.abs(reg.r_squared - 1) < 1e-6);
  });
});

describe('Math Studio — Calculus', () => {
  it('computes definite integral, tangent, area between curves, limit, and Taylor series', () => {
    const integ = definiteIntegral({ fn: 'x^2', a: 0, b: 3 });
    assert.ok(Math.abs(integ.value - 9) < 1e-4);

    const tan = tangentLine({ fn: 'x^2', a: 2 });
    assert.equal(tan.slope, 4);
    assert.deepEqual(tan.point, [2, 4]);

    const area = areaBetween({ f: 'x + 2', g: 'x^2' });
    assert.ok(Math.abs(area.value - 4.5) < 1e-3);

    const lim = evaluateLimit({ fn: 'sin(x)/x', point: '0' });
    assert.equal(lim.value, 1);

    const tay = taylorSeries({ fn: 'sin(x)', a: 0, order: 5 });
    assert.ok(tay.result_latex.includes('x'));
  });
});

describe('Math Studio — Algebra', () => {
  it('computes exact rational matrix operations, sequences, polynomials, and number theory', () => {
    const det = matrixOp('determinant', [[2, 1], [1, 3]]);
    assert.equal(det.value, 5);
    const inv = matrixOp('inverse', [[2, 1], [1, 3]]);
    assert.ok(Math.abs(inv.result_matrix[0][0] - 0.6) < 1e-6);
    const cp = matrixOp('characteristic_polynomial', [[2, 1], [1, 3]]);
    assert.ok(cp.result_latex.includes('\\lambda^{2}'));

    const seq = computeSequence({ kind: 'geometric', a1: 1, step: 0.5, n: 5 });
    assert.equal(seq.sum_to_infinity, 2);

    const poly = analyzePolynomial('x^2 - 4x + 3');
    assert.equal(poly.degree, 2);
    assert.equal(poly.vertex.x, 2);
    assert.equal(poly.vertex.y, -1);

    assert.equal(numberTheory('gcd', 48, 18).value, 6);
    assert.equal(numberTheory('lcm', 12, 18).value, 36);
    assert.equal(numberTheory('is_prime', 97).is_prime, true);
    assert.deepEqual(numberTheory('prime_factors', 360).factors, [
      { prime: 2, exponent: 3 },
      { prime: 3, exponent: 2 },
      { prime: 5, exponent: 1 },
    ]);
  });
});

describe('Math Studio — Trigonometry & Finance', () => {
  it('computes unit circle and solves triangles', () => {
    const uc = unitCircle(60);
    assert.ok(Math.abs(uc.cos - 0.5) < 1e-5);
    const tri = solveTriangle({ a: 3, b: 4, c: 5 });
    assert.equal(tri.angles.C, 90);
    assert.equal(tri.area, 6);
  });

  it('computes interest, loan EMI, CAGR, and annuity', () => {
    const intr = interestGrowth({ principal: 1000, rate_pct: 10, years: 2, mode: 'compound', compounds_per_year: 1 });
    assert.equal(intr.compound_final, 1210);
    assert.equal(intr.simple_final, 1200);

    const loan = loanEmi({ principal: 12000, annual_rate_pct: 0, months: 12 });
    assert.equal(loan.emi, 1000);

    const c = computeCagr({ begin_value: 100, end_value: 121, years: 2 });
    assert.ok(Math.abs(c.cagr_pct - 10) < 1e-3);

    const ann = annuityFutureValue({ payment: 100, rate_pct_per_period: 0, periods: 12 });
    assert.equal(ann.future_value, 1200);
  });
});
