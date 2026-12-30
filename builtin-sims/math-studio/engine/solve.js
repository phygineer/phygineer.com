// Core Graph & Solve engine: classify problem, solve/transform with Nerdamer, emit grounded steps.
import { MathError, roundNum, fmtNum, getNerdamer, normalizeExpr, pickVariable, compileFunction, findNumericRoots } from './utils.js';

export const OPERATIONS = ['auto', 'solve', 'simplify', 'factor', 'expand', 'derivative', 'integrate', 'evaluate'];

function step(title, latex = '', note = '') {
  return { title, latex, note };
}

function solveLinearOrQuadraticSteps(lhsMinusRhs, v) {
  const nerdamer = getNerdamer();
  try {
    const expanded = nerdamer(`expand(${lhsMinusRhs})`);
    const cVec = nerdamer.coeffs(expanded.toString(), v);
    const coeffs = (cVec.elements || cVec.symbol?.elements || []).map((el) => Number(nerdamer(el.toString()).text('decimals')));
    if (coeffs.some((c) => !Number.isFinite(c))) return [];
    const deg = coeffs.length - 1;
    if (deg === 1) {
      const [b, a] = coeffs;
      const steps = [step('Standard linear form', `${expanded.toTeX()} = 0`, 'Move every term to one side.')];
      if (b !== 0) steps.push(step(`Subtract ${fmtNum(b)} from both sides`, `${fmtNum(a)}${v} = ${fmtNum(-b)}`, 'Isolate the variable term.'));
      if (a !== 1) steps.push(step(`Divide by ${fmtNum(a)}`, `${v} = ${fmtNum(-b / a)}`, 'Divide by the coefficient of the variable.'));
      return steps;
    }
    if (deg === 2) {
      const [c, b, a] = coeffs;
      const disc = b * b - 4 * a * c;
      const discNote = disc > 0 ? 'D > 0 → two distinct real roots.'
        : disc === 0 ? 'D = 0 → one repeated real root.'
        : 'D < 0 → two complex conjugate roots.';
      const steps = [
        step('Standard quadratic form a·x² + b·x + c = 0', `${expanded.toTeX()} = 0`, `a = ${fmtNum(a)}, b = ${fmtNum(b)}, c = ${fmtNum(c)}.`),
        step('Quadratic formula', `${v} = \\frac{-b \\pm \\sqrt{b^{2} - 4ac}}{2a}`, 'Applies to every quadratic equation.'),
        step('Discriminant D = b² − 4ac', `D = ${fmtNum(disc)}`, discNote),
      ];
      try {
        const fac = nerdamer(`factor(${expanded.toString()})`);
        if (fac.toString() !== expanded.toString()) {
          steps.push(step('Factored form', `${fac.toTeX()} = 0`, 'Setting each factor to zero yields a root.'));
        }
      } catch { /* ignore */ }
      return steps;
    }
  } catch { /* not a polynomial */ }
  return [];
}

function solveSystem(parts) {
  const nerdamer = getNerdamer();
  const eqs = parts.map((p) => {
    const clean = normalizeExpr(p);
    if (!clean.includes('=')) throw new MathError(`System entry '${p}' must be an equation containing '='.`);
    return clean;
  });
  const res = nerdamer.solveEquations(eqs);
  const first = res.elements?.[0];
  const entries = first?._entries ? [...first._entries.entries()] : [];
  if (!entries.length) throw new MathError('No unique solution found for this system.');

  const solutions = entries.map(([v, sym]) => {
    const tex = sym.toTeX ? sym.toTeX() : String(sym);
    let val = null;
    try {
      const n = Number(nerdamer(sym.toString()).text('decimals'));
      if (Number.isFinite(n)) val = roundNum(n, 6);
    } catch { /* ignore */ }
    return { variable: v, latex: tex, value: val };
  });

  const inputLatex = eqs.map((e) => {
    const [l, r] = e.split('=');
    return `${nerdamer(l).toTeX()} = ${nerdamer(r).toTeX()}`;
  }).join(',\\; ');

  const resultLatex = solutions.map((s) => `${s.variable} = ${s.latex}`).join(',\\; ');
  const steps = [
    step('System of equations', inputLatex, `${eqs.length} equations to satisfy simultaneously.`),
    step('Solve simultaneously', resultLatex, 'Exact solution of the system.'),
  ];

  // If 2-variable linear system in x and y, also plot both lines y = f(x)
  let plot = null;
  if (eqs.length === 2 && solutions.some((s) => s.variable === 'x') && solutions.some((s) => s.variable === 'y')) {
    try {
      const fns = eqs.map((e) => {
        const ySol = nerdamer.solve(e, 'y');
        const yExpr = (ySol.elements || ySol.symbol?.elements || [])[0]?.toString();
        return yExpr ? { label: e, expr: yExpr } : null;
      }).filter(Boolean);
      if (fns.length) {
        const xSol = solutions.find((s) => s.variable === 'x')?.value;
        plot = { variable: 'x', functions: fns, roots: xSol != null ? [xSol] : [] };
      }
    } catch { /* non-fatal */ }
  }

  return { operation: 'solve', input_latex: inputLatex, result_latex: resultLatex, solutions, steps, plot, warnings: [] };
}

export function solveProblem(problemRaw, { operation = 'auto', variable = null, x_min = -10, x_max = 10 } = {}) {
  const nerdamer = getNerdamer();
  const raw = String(problemRaw || '').trim();
  if (!raw) throw new MathError('Enter an equation or expression.');

  const op = String(operation || 'auto').trim().toLowerCase();
  if (!OPERATIONS.includes(op)) throw new MathError(`Unsupported operation '${operation}'.`);

  // System of equations separated by ';'
  if (raw.includes(';')) {
    const parts = raw.split(';').map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) return solveSystem(parts);
  }

  const clean = normalizeExpr(raw);
  const hasEq = clean.includes('=');
  const resolvedOp = op === 'auto' ? (hasEq ? 'solve' : 'simplify') : op;

  if (resolvedOp === 'solve') {
    let lhs, rhs, exprStr, inputLatex;
    if (hasEq) {
      const idx = clean.indexOf('=');
      lhs = clean.slice(0, idx).trim();
      rhs = clean.slice(idx + 1).trim();
      exprStr = `(${lhs}) - (${rhs})`;
      inputLatex = `${nerdamer(lhs).toTeX()} = ${nerdamer(rhs).toTeX()}`;
    } else {
      exprStr = clean;
      inputLatex = `${nerdamer(clean).toTeX()} = 0`;
    }
    const exprObj = nerdamer(exprStr);
    const v = pickVariable(exprObj, variable);
    const steps = solveLinearOrQuadraticSteps(exprStr, v);

    let solutions = [];
    try {
      const solved = nerdamer.solve(exprStr, v);
      const elems = solved.elements || solved.symbol?.elements || [];
      solutions = elems.map((el) => {
        const s = el.toString();
        const isComplex = s.includes('i');
        let val = null;
        if (!isComplex) {
          try {
            const n = Number(nerdamer(s).text('decimals'));
            if (Number.isFinite(n)) val = roundNum(n, 6);
          } catch { /* ignore */ }
        }
        return { variable: v, latex: el.toTeX ? el.toTeX() : s, value: val };
      });
    } catch {
      const fn = compileFunction(exprStr, v);
      solutions = findNumericRoots(fn, x_min, x_max, 800).map((r) => ({
        variable: v, latex: fmtNum(r, 4), value: r,
      }));
    }

    const resultLatex = solutions.length
      ? solutions.map((s) => `${s.variable} = ${s.latex}`).join(',\\; ')
      : '\\text{No solutions found}';
    if (!steps.length) {
      steps.push(step('Equation', inputLatex, ''));
      steps.push(step(`Solve for ${v}`, resultLatex, ''));
    } else {
      steps.push(step('Solution', resultLatex, ''));
    }

    const realRoots = solutions.filter((s) => s.value !== null).map((s) => s.value);
    const vars = exprObj.variables ? exprObj.variables().filter((k) => k !== 'e' && k !== 'pi') : [v];
    const plot = vars.length <= 1 ? {
      variable: v, x_min, x_max, roots: realRoots,
      functions: [{ label: `y = ${exprStr}`, expr: exprStr }],
    } : null;

    return { operation: 'solve', input_latex: inputLatex, result_latex: resultLatex, solutions, steps, plot, warnings: [] };
  }

  if (hasEq) throw new MathError(`'${resolvedOp}' expects an expression (without '='). Use 'Solve' for equations.`);

  const exprObj = nerdamer(clean);
  const v = pickVariable(exprObj, variable);
  const inputLatex = exprObj.toTeX();
  let resObj;
  let stepTitle;
  let extraPlotFn = null;

  if (resolvedOp === 'simplify') {
    resObj = nerdamer(`simplify(${clean})`);
    stepTitle = 'Simplified form';
  } else if (resolvedOp === 'factor') {
    resObj = nerdamer(`factor(${clean})`);
    stepTitle = 'Factored form';
  } else if (resolvedOp === 'expand') {
    resObj = nerdamer(`expand(${clean})`);
    stepTitle = 'Expanded form';
  } else if (resolvedOp === 'derivative') {
    resObj = nerdamer(`diff(${clean}, ${v})`);
    stepTitle = `Derivative with respect to ${v}`;
    extraPlotFn = { label: `f'(${v})`, expr: resObj.toString() };
  } else if (resolvedOp === 'integrate') {
    resObj = nerdamer(`integrate(${clean}, ${v})`);
    stepTitle = `Indefinite integral with respect to ${v}`;
  } else if (resolvedOp === 'evaluate') {
    const dec = exprObj.text('decimals');
    const num = Number(dec);
    const tex = Number.isFinite(num) ? fmtNum(num, 8) : exprObj.toTeX();
    return {
      operation: 'evaluate',
      input_latex: inputLatex,
      result_latex: tex,
      solutions: Number.isFinite(num) ? [{ variable: 'value', latex: tex, value: roundNum(num, 8) }] : [],
      steps: [step('Input', inputLatex), step('Evaluated value', tex)],
      plot: null, warnings: [],
    };
  }

  const resultLatex = resolvedOp === 'integrate' ? `${resObj.toTeX()} + C` : resObj.toTeX();
  const steps = [
    step('Input expression', inputLatex, ''),
    step(stepTitle, resultLatex, ''),
  ];

  const vars = exprObj.variables ? exprObj.variables().filter((k) => k !== 'e' && k !== 'pi') : [];
  let plot = null;
  if (vars.length === 1) {
    const functions = [{ label: `f(${v})`, expr: clean }];
    if (extraPlotFn) functions.push(extraPlotFn);
    const roots = findNumericRoots(compileFunction(clean, v), x_min, x_max, 500);
    plot = { variable: v, x_min, x_max, roots, functions };
  }

  return { operation: resolvedOp, input_latex: inputLatex, result_latex: resultLatex, solutions: [], steps, plot, warnings: [] };
}

export function plotFunctions({ functions, variable = 'x', x_min = -10, x_max = 10, mark_roots = true }) {
  if (!Array.isArray(functions) || !functions.length) throw new MathError('Provide at least one function.');
  if (functions.length > 10) throw new MathError('Plot at most 10 functions at once.');
  if (!Number.isFinite(x_min) || !Number.isFinite(x_max) || x_min >= x_max) {
    throw new MathError('x_min must be less than x_max.');
  }
  const fns = [];
  const roots = [];
  for (const raw of functions) {
    const clean = normalizeExpr(raw);
    const fn = compileFunction(clean, variable);
    fns.push({ label: `y = ${raw}`, expr: clean });
    if (mark_roots) {
      for (const r of findNumericRoots(fn, x_min, x_max, 600)) {
        if (!roots.some((e) => Math.abs(e - r) < 1e-3)) roots.push(r);
      }
    }
  }
  return { variable, x_min, x_max, roots: roots.sort((a, b) => a - b), functions: fns };
}

const api = { OPERATIONS, solveProblem, plotFunctions };
globalThis.MathSolve = api;
export default api;
