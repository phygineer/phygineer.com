// Math Studio UI & MCP command handler (runs offline inside sandboxed iframe).
(function () {
  'use strict';

  const RT = window.MathRuntime;
  const katex = window.Katex?.default || window.Katex;
  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, props, ...kids) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k in node && typeof v !== 'string') node[k] = v;
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat()) {
      if (kid != null && kid !== false) node.append(kid);
    }
    return node;
  };

  function texNode(latex, displayMode = false) {
    const span = el('span');
    try {
      katex.render(String(latex || ''), span, { displayMode, throwOnError: false, strict: false });
    } catch {
      span.textContent = String(latex || '');
    }
    return span;
  }

  function parseNumberList(str) {
    return String(str || '')
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map(Number);
  }

  function parseMatrixText(str) {
    const raw = String(str || '').trim();
    if (raw.startsWith('[')) return JSON.parse(raw);
    return raw
      .split(/\n|;/)
      .map((r) => r.trim())
      .filter(Boolean)
      .map((r) => r.split(/[\s,]+/).filter(Boolean).map(Number));
  }

  const MODES = [
    { id: 'solve', label: 'Graph & Solve' },
    { id: 'geometry', label: 'Geometry' },
    { id: 'stats', label: 'Statistics' },
    { id: 'calculus', label: 'Calculus' },
    { id: 'algebra', label: 'Algebra' },
    { id: 'trig', label: 'Trigonometry' },
    { id: 'finance', label: 'Finance' },
  ];

  const state = {
    mode: 'solve',
    sub: {
      stats: 'describe',
      calculus: 'integral',
      algebra: 'matrix',
      trig: 'unit_circle',
      finance: 'interest',
    },
    lastCanvas: null,
  };

  const tabsEl = $('#mode-tabs');
  const controlsEl = $('#controls-pane');
  const resultsEl = $('#results-pane');
  const exportBtn = $('#btn-export-png');

  exportBtn.addEventListener('click', () => {
    if (!state.lastCanvas) return;
    const url = state.lastCanvas.toDataURL('image/png');
    const a = el('a', { href: url, download: `math-studio-${state.mode}.png` });
    a.click();
  });

  function setResults(nodes, canvas = null) {
    resultsEl.innerHTML = '';
    for (const n of nodes.flat().filter(Boolean)) resultsEl.append(n);
    state.lastCanvas = canvas;
    exportBtn.hidden = !canvas;
  }

  function showError(err) {
    const msg = err?.message || String(err);
    setResults([el('div', { class: 'math-err', text: msg })], null);
  }

  function card(title, ...body) {
    return el('section', { class: 'card' }, el('h2', { text: title }), ...body);
  }

  function stepsCard(steps) {
    if (!steps || !steps.length) return null;
    return card(
      'Step-by-step derivation',
      el(
        'ol',
        { class: 'steps-list' },
        steps.map((s) =>
          el(
            'li',
            { class: 'step-item' },
            el('div', { class: 'step-title', text: s.title }),
            s.latex ? el('div', { class: 'step-math' }, texNode(s.latex, true)) : null,
            s.note ? el('div', { class: 'step-note', text: s.note }) : null,
          ),
        ),
      ),
    );
  }

  function warningsNodes(warnings) {
    return (warnings || []).map((w) => el('div', { class: 'math-warn', text: w }));
  }

  function makeCanvas(cls = 'plot-canvas') {
    return el('canvas', { class: cls });
  }

  function subTabs(mode, items, onPick) {
    const cur = state.sub[mode];
    return el(
      'div',
      { class: 'sub-tabs' },
      items.map((it) =>
        el('button', {
          type: 'button',
          class: `sub-tab${cur === it.id ? ' active' : ''}`,
          text: it.label,
          onclick: () => {
            state.sub[mode] = it.id;
            onPick(it.id);
          },
        }),
      ),
    );
  }

  function field(labelTxt, inputEl) {
    return el('div', { class: 'field' }, el('label', { text: labelTxt }), inputEl);
  }

  // ── Mode 1: Graph & Solve ──────────────────────────────────────────────────

  function renderSolveMode() {
    const probIn = el('input', { class: 'input mono', value: 'x^2 - 5x + 6 = 0', placeholder: 'e.g. x^2 - 5x + 6 = 0' });
    const opSel = el(
      'select',
      { class: 'input' },
      RT.solve.OPERATIONS.map((op) => el('option', { value: op, text: op[0].toUpperCase() + op.slice(1) })),
    );
    const varIn = el('input', { class: 'input mono', value: 'x' });
    const xMinIn = el('input', { class: 'input mono', type: 'number', value: '-10', step: 'any' });
    const xMaxIn = el('input', { class: 'input mono', type: 'number', value: '10', step: 'any' });

    const examples = [
      '2x + 3 = 7',
      'x^2 - 5x + 6 = 0',
      'x + y = 5; x - y = 1',
      'x^3 - 6x^2 + 11x - 6 = 0',
      'sin(x) + cos(x)',
      '(x+1)(x-3)',
    ];

    function run() {
      try {
        const res = RT.solve.solveProblem(probIn.value, {
          operation: opSel.value,
          variable: varIn.value.trim() || null,
          x_min: Number(xMinIn.value),
          x_max: Number(xMaxIn.value),
        });
        displaySolveResult(res);
      } catch (e) {
        showError(e);
      }
    }

    probIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });

    const multiIn = el('textarea', { class: 'input mono', rows: 3, placeholder: 'One function per line:\nsin(x)\ncos(x)' });
    function runPlot() {
      try {
        const fns = multiIn.value.split('\n').map((s) => s.trim()).filter(Boolean);
        const plot = RT.solve.plotFunctions({
          functions: fns,
          variable: varIn.value.trim() || 'x',
          x_min: Number(xMinIn.value),
          x_max: Number(xMaxIn.value),
        });
        const canvas = makeCanvas();
        setResults([
          card('Graph', canvas, plot.roots.length ? el('div', { class: 'step-note', text: `Roots: ${plot.roots.join(', ')}` }) : null),
        ], canvas);
        requestAnimationFrame(() => RT.plotter.renderFunctionPlot(canvas, plot));
      } catch (e) {
        showError(e);
      }
    }

    controlsEl.innerHTML = '';
    controlsEl.append(
      field('Equation or expression', probIn),
      el('div', { class: 'chips' }, examples.map((ex) => el('button', {
        type: 'button', class: 'chip', text: ex,
        onclick: () => { probIn.value = ex; opSel.value = 'auto'; run(); },
      }))),
      el('div', { class: 'row-2' }, field('Operation', opSel), field('Variable', varIn)),
      el('div', { class: 'row-2' }, field('x min', xMinIn), field('x max', xMaxIn)),
      el('button', { type: 'button', class: 'btn-primary', text: 'Solve & Graph', onclick: run }),
      el('hr', { style: 'border:0;border-top:1px solid var(--line);margin:4px 0' }),
      field('Multi-function plotter (one per line)', multiIn),
      el('button', { type: 'button', class: 'btn', text: 'Plot functions', onclick: runPlot }),
    );
    run();
  }

  function displaySolveResult(res) {
    const nodes = [
      ...warningsNodes(res.warnings),
      card(
        `Result (${res.operation})`,
        el('div', { class: 'result-hero' }, texNode(res.result_latex, true)),
        res.solutions?.length
          ? el('div', { class: 'kv-grid' }, res.solutions.map((s) =>
              el('div', { class: 'kv-box' },
                el('div', { class: 'kv-label', text: s.variable }),
                el('div', { class: 'kv-val' }, texNode(s.latex)),
              ),
            ))
          : null,
      ),
      stepsCard(res.steps),
    ];

    let canvas = null;
    if (res.plot) {
      canvas = makeCanvas();
      nodes.push(card('Graph', canvas));
    }
    setResults(nodes, canvas);
    if (canvas && res.plot) {
      requestAnimationFrame(() => RT.plotter.renderFunctionPlot(canvas, res.plot));
    }
  }

  // ── Mode 2: Geometry ───────────────────────────────────────────────────────

  function renderGeometryMode() {
    const shapes = RT.geometry.listShapes();
    const shapeSel = el(
      'select',
      { class: 'input' },
      shapes.map((s) => el('option', { value: s.key, text: `${s.name} (${s.dim})` })),
    );
    const paramsWrap = el('div', { class: 'field' });
    let inputs = {};

    function buildParams() {
      paramsWrap.innerHTML = '';
      inputs = {};
      const meta = shapes.find((s) => s.key === shapeSel.value) || shapes[0];
      for (const p of meta.params) {
        const inp = el('input', { class: 'input mono', type: 'number', step: 'any', value: String(p.def) });
        inp.addEventListener('input', run);
        inputs[p.name] = inp;
        paramsWrap.append(field(p.label, inp));
      }
      run();
    }

    function run() {
      try {
        const dims = {};
        for (const [k, inp] of Object.entries(inputs)) dims[k] = Number(inp.value);
        const res = RT.geometry.computeGeometry(shapeSel.value, dims);
        displayGeometryResult(res);
      } catch (e) {
        showError(e);
      }
    }

    shapeSel.addEventListener('change', buildParams);
    controlsEl.innerHTML = '';
    controlsEl.append(
      field('Shape (20 2D & 3D)', shapeSel),
      paramsWrap,
      el('button', { type: 'button', class: 'btn-primary', text: 'Compute', onclick: run }),
    );
    buildParams();
  }

  function displayGeometryResult(res) {
    const canvas = makeCanvas();
    const table = el(
      'table',
      { class: 'data-table' },
      el('thead', {}, el('tr', {}, el('th', { text: 'Measurement' }), el('th', { text: 'Formula' }), el('th', { text: 'Exact' }), el('th', { text: 'Value' }))),
      el(
        'tbody',
        {},
        res.measurements.map((m) =>
          el('tr', {},
            el('td', { text: m.label }),
            el('td', {}, texNode(m.formula_latex)),
            el('td', {}, texNode(m.result_latex)),
            el('td', { class: 'num', text: `${RT.utils.fmtNum(m.value, 4)} ${m.unit}` }),
          ),
        ),
      ),
    );
    setResults([
      card(`${res.name} (${res.dim})`, canvas),
      card('Measurements', table),
    ], canvas);
    requestAnimationFrame(() => RT.plotter.renderGeometry(canvas, res.draw));
  }

  // ── Mode 3: Statistics & Probability ───────────────────────────────────────

  function renderStatsMode() {
    controlsEl.innerHTML = '';
    const sub = state.sub.stats;
    controlsEl.append(subTabs('stats', [
      { id: 'describe', label: 'Describe' },
      { id: 'distribution', label: 'Distributions' },
      { id: 'combinatorics', label: 'Combinatorics' },
      { id: 'regression', label: 'Regression' },
    ], renderStatsMode));

    if (sub === 'describe') {
      const dataIn = el('textarea', { class: 'input mono', rows: 4, value: '12, 15, 14, 18, 22, 19, 15, 25, 30, 17, 21, 15' });
      const run = () => {
        try {
          const res = RT.stats.describeDataset(parseNumberList(dataIn.value));
          const hist = makeCanvas();
          const box = makeCanvas('plot-canvas short');
          const tbl = el('table', { class: 'data-table' },
            el('thead', {}, el('tr', {}, el('th', { text: 'Statistic' }), el('th', { text: 'Value' }), el('th', { text: 'Note' }))),
            el('tbody', {}, res.stats.map((r) => el('tr', {}, el('td', { text: r.label }), el('td', { class: 'num', text: r.value }), el('td', { text: r.note })))),
          );
          setResults([card('Histogram & Box Plot', hist, box), card('Descriptive Statistics', tbl)], hist);
          requestAnimationFrame(() => {
            RT.plotter.renderHistogram(hist, res.data);
            RT.plotter.renderBoxplot(box, res.five_number);
          });
        } catch (e) { showError(e); }
      };
      controlsEl.append(field('Dataset (comma or space separated)', dataIn), el('button', { type: 'button', class: 'btn-primary', text: 'Analyze', onclick: run }));
      run();
    } else if (sub === 'distribution') {
      const kindSel = el('select', { class: 'input' }, [
        el('option', { value: 'normal', text: 'Normal (μ, σ)' }),
        el('option', { value: 'binomial', text: 'Binomial (n, p)' }),
        el('option', { value: 'poisson', text: 'Poisson (λ)' }),
      ]);
      const p1 = el('input', { class: 'input mono', type: 'number', step: 'any', value: '0' });
      const p2 = el('input', { class: 'input mono', type: 'number', step: 'any', value: '1' });
      const xIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '1.5', placeholder: 'optional x' });
      const l1 = el('label', { text: 'Mean (μ)' });
      const l2 = el('label', { text: 'Std dev (σ)' });
      const p2Wrap = el('div', { class: 'field' }, l2, p2);

      const syncLabels = () => {
        if (kindSel.value === 'normal') { l1.textContent = 'Mean (μ)'; p1.value = '0'; l2.textContent = 'Std dev (σ)'; p2.value = '1'; p2Wrap.hidden = false; xIn.value = '1.5'; }
        else if (kindSel.value === 'binomial') { l1.textContent = 'Trials (n)'; p1.value = '20'; l2.textContent = 'Probability (p)'; p2.value = '0.4'; p2Wrap.hidden = false; xIn.value = '8'; }
        else { l1.textContent = 'Rate (λ)'; p1.value = '5'; p2Wrap.hidden = true; xIn.value = '4'; }
        run();
      };
      const run = () => {
        try {
          const k = kindSel.value;
          const params = k === 'normal' ? { mean: Number(p1.value), std: Number(p2.value) }
            : k === 'binomial' ? { n: Number(p1.value), p: Number(p2.value) }
            : { lam: Number(p1.value) };
          const res = RT.stats.evaluateDistribution(k, params, xIn.value === '' ? null : Number(xIn.value));
          const canvas = makeCanvas();
          setResults([
            card(`${k[0].toUpperCase() + k.slice(1)} Distribution`, canvas),
            card('Probabilities', el('div', { class: 'kv-grid' }, res.results.map((r) =>
              el('div', { class: 'kv-box' }, el('div', { class: 'kv-label', text: r.label }), el('div', { class: 'kv-val', text: String(r.value) })),
            ))),
          ], canvas);
          requestAnimationFrame(() => RT.plotter.renderDistribution(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      kindSel.addEventListener('change', syncLabels);
      controlsEl.append(field('Distribution', kindSel), el('div', { class: 'field' }, l1, p1), p2Wrap, field('Evaluate at x (optional)', xIn), el('button', { type: 'button', class: 'btn-primary', text: 'Evaluate', onclick: run }));
      run();
    } else if (sub === 'combinatorics') {
      const opSel = el('select', { class: 'input' }, [
        el('option', { value: 'combination', text: 'Combination (nCr)' }),
        el('option', { value: 'permutation', text: 'Permutation (nPr)' }),
        el('option', { value: 'factorial', text: 'Factorial (n!)' }),
      ]);
      const nIn = el('input', { class: 'input mono', type: 'number', value: '10' });
      const rIn = el('input', { class: 'input mono', type: 'number', value: '3' });
      const run = () => {
        try {
          const res = RT.stats.computeCombinatorics(opSel.value, Number(nIn.value), opSel.value === 'factorial' ? null : Number(rIn.value));
          setResults([card('Combinatorics', el('div', { class: 'result-hero' }, texNode(res.latex, true)))], null);
        } catch (e) { showError(e); }
      };
      controlsEl.append(field('Operation', opSel), el('div', { class: 'row-2' }, field('n', nIn), field('r', rIn)), el('button', { type: 'button', class: 'btn-primary', text: 'Compute', onclick: run }));
      run();
    } else {
      const xIn = el('textarea', { class: 'input mono', rows: 2, value: '1, 2, 3, 4, 5, 6, 7' });
      const yIn = el('textarea', { class: 'input mono', rows: 2, value: '2.1, 3.9, 6.2, 7.8, 10.1, 11.9, 14.2' });
      const confIn = el('input', { class: 'input mono', type: 'number', step: '0.01', value: '0.95' });
      const run = () => {
        try {
          const res = RT.stats.linearRegression(parseNumberList(xIn.value), parseNumberList(yIn.value), Number(confIn.value));
          const canvas = makeCanvas();
          setResults([
            card('OLS Linear Regression', el('div', { class: 'result-hero' }, texNode(res.equation_latex, true)), canvas),
            card('Diagnostics', el('div', { class: 'kv-grid' }, [
              ['R²', res.r_squared], ['r', res.r_value], ['Slope', res.slope], ['Intercept', res.intercept],
              ['p-value', res.p_value], ['Slope SE', res.std_error], ['Residual SE', res.residual_std_error],
              [`${Math.round(res.confidence * 100)}% Slope CI`, `[${res.slope_ci[0]}, ${res.slope_ci[1]}]`],
            ].map(([k, v]) => el('div', { class: 'kv-box' }, el('div', { class: 'kv-label', text: k }), el('div', { class: 'kv-val', text: String(v) }))))),
          ], canvas);
          requestAnimationFrame(() => RT.plotter.renderRegression(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      controlsEl.append(field('x values', xIn), field('y values', yIn), field('Confidence level', confIn), el('button', { type: 'button', class: 'btn-primary', text: 'Fit line', onclick: run }));
      run();
    }
  }

  // ── Mode 4: Calculus ───────────────────────────────────────────────────────

  function renderCalculusMode() {
    controlsEl.innerHTML = '';
    const sub = state.sub.calculus;
    controlsEl.append(subTabs('calculus', [
      { id: 'integral', label: 'Integral' },
      { id: 'tangent', label: 'Tangent' },
      { id: 'area_between', label: 'Area Between' },
      { id: 'limit', label: 'Limit' },
      { id: 'taylor', label: 'Taylor Series' },
    ], renderCalculusMode));

    if (sub === 'integral') {
      const fIn = el('input', { class: 'input mono', value: 'x^2 + 1' });
      const aIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '0' });
      const bIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '3' });
      const run = () => {
        try {
          const res = RT.calculus.definiteIntegral({ fn: fIn.value, a: Number(aIn.value), b: Number(bIn.value) });
          const canvas = makeCanvas();
          setResults([card('Definite Integral', el('div', { class: 'result-hero' }, texNode(`${res.input_latex} = ${res.result_latex}`, true)), canvas), stepsCard(res.steps)], canvas);
          requestAnimationFrame(() => RT.plotter.renderFunctionPlot(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      controlsEl.append(field('f(x)', fIn), el('div', { class: 'row-2' }, field('Lower a', aIn), field('Upper b', bIn)), el('button', { type: 'button', class: 'btn-primary', text: 'Integrate', onclick: run }));
      run();
    } else if (sub === 'tangent') {
      const fIn = el('input', { class: 'input mono', value: 'x^3 - 3x' });
      const aIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '1.5' });
      const run = () => {
        try {
          const res = RT.calculus.tangentLine({ fn: fIn.value, a: Number(aIn.value) });
          const canvas = makeCanvas();
          setResults([card('Tangent Line', el('div', { class: 'result-hero' }, texNode(res.result_latex, true)), canvas), stepsCard(res.steps)], canvas);
          requestAnimationFrame(() => RT.plotter.renderFunctionPlot(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      controlsEl.append(field('f(x)', fIn), field('Point x = a', aIn), el('button', { type: 'button', class: 'btn-primary', text: 'Find tangent', onclick: run }));
      run();
    } else if (sub === 'area_between') {
      const fIn = el('input', { class: 'input mono', value: 'x + 2' });
      const gIn = el('input', { class: 'input mono', value: 'x^2' });
      const aIn = el('input', { class: 'input mono', type: 'number', step: 'any', placeholder: 'auto' });
      const bIn = el('input', { class: 'input mono', type: 'number', step: 'any', placeholder: 'auto' });
      const run = () => {
        try {
          const res = RT.calculus.areaBetween({ f: fIn.value, g: gIn.value, a: aIn.value === '' ? null : Number(aIn.value), b: bIn.value === '' ? null : Number(bIn.value) });
          const canvas = makeCanvas();
          setResults([...warningsNodes(res.warnings), card('Area Between Curves', el('div', { class: 'result-hero' }, texNode(`A = ${res.result_latex}`, true)), canvas), stepsCard(res.steps)], canvas);
          requestAnimationFrame(() => RT.plotter.renderFunctionPlot(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      controlsEl.append(field('f(x)', fIn), field('g(x)', gIn), el('div', { class: 'row-2' }, field('a (optional)', aIn), field('b (optional)', bIn)), el('button', { type: 'button', class: 'btn-primary', text: 'Compute area', onclick: run }));
      run();
    } else if (sub === 'limit') {
      const fIn = el('input', { class: 'input mono', value: 'sin(x)/x' });
      const ptIn = el('input', { class: 'input mono', value: '0', placeholder: '0, inf, -inf' });
      const dirSel = el('select', { class: 'input' }, [
        el('option', { value: '', text: 'Two-sided' }),
        el('option', { value: 'left', text: 'Left (x → a⁻)' }),
        el('option', { value: 'right', text: 'Right (x → a⁺)' }),
      ]);
      const run = () => {
        try {
          const res = RT.calculus.evaluateLimit({ fn: fIn.value, point: ptIn.value, direction: dirSel.value || null });
          setResults([card('Limit', el('div', { class: 'result-hero' }, texNode(res.result_latex, true))), stepsCard(res.steps)], null);
        } catch (e) { showError(e); }
      };
      controlsEl.append(field('f(x)', fIn), el('div', { class: 'row-2' }, field('Approaches', ptIn), field('Direction', dirSel)), el('button', { type: 'button', class: 'btn-primary', text: 'Evaluate limit', onclick: run }));
      run();
    } else {
      const fIn = el('input', { class: 'input mono', value: 'sin(x)' });
      const aIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '0' });
      const ordIn = el('input', { class: 'input mono', type: 'number', min: 1, max: 12, value: '5' });
      const run = () => {
        try {
          const res = RT.calculus.taylorSeries({ fn: fIn.value, a: Number(aIn.value), order: Number(ordIn.value) });
          const canvas = makeCanvas();
          setResults([card('Taylor Approximation', el('div', { class: 'result-hero' }, texNode(res.result_latex, true)), canvas), stepsCard(res.steps)], canvas);
          requestAnimationFrame(() => RT.plotter.renderFunctionPlot(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      controlsEl.append(field('f(x)', fIn), el('div', { class: 'row-2' }, field('Center a', aIn), field('Order (1–12)', ordIn)), el('button', { type: 'button', class: 'btn-primary', text: 'Expand', onclick: run }));
      run();
    }
  }

  // ── Mode 5: Algebra ────────────────────────────────────────────────────────

  function renderAlgebraMode() {
    controlsEl.innerHTML = '';
    const sub = state.sub.algebra;
    controlsEl.append(subTabs('algebra', [
      { id: 'matrix', label: 'Matrix' },
      { id: 'sequence', label: 'Sequences' },
      { id: 'polynomial', label: 'Polynomial' },
      { id: 'number_theory', label: 'Number Theory' },
    ], renderAlgebraMode));

    if (sub === 'matrix') {
      const ops = ['determinant', 'inverse', 'transpose', 'rank', 'trace', 'rref', 'characteristic_polynomial', 'eigenvalues', 'multiply', 'add', 'subtract'];
      const opSel = el('select', { class: 'input' }, ops.map((o) => el('option', { value: o, text: o.replace(/_/g, ' ') })));
      const aIn = el('textarea', { class: 'input mono', rows: 3, value: '2 1\n1 3' });
      const bIn = el('textarea', { class: 'input mono', rows: 3, value: '1 0\n2 4' });
      const bWrap = field('Matrix B (for multiply/add/subtract)', bIn);
      const syncB = () => { bWrap.hidden = !['multiply', 'add', 'subtract'].includes(opSel.value); };
      opSel.addEventListener('change', () => { syncB(); run(); });
      const run = () => {
        try {
          const A = parseMatrixText(aIn.value);
          const B = bWrap.hidden ? null : parseMatrixText(bIn.value);
          const res = RT.algebra.matrixOp(opSel.value, A, B);
          setResults([
            card(`Matrix — ${res.operation.replace(/_/g, ' ')}`,
              el('div', { class: 'step-math' }, texNode(`A = ${res.matrix_latex}${res.matrix_b_latex ? `,\\quad B = ${res.matrix_b_latex}` : ''}`, true)),
              el('div', { class: 'result-hero' }, texNode(res.result_latex, true)),
            ),
          ], null);
        } catch (e) { showError(e); }
      };
      syncB();
      controlsEl.append(field('Operation', opSel), field('Matrix A (rows by newline or JSON)', aIn), bWrap, el('button', { type: 'button', class: 'btn-primary', text: 'Compute', onclick: run }));
      run();
    } else if (sub === 'sequence') {
      const kSel = el('select', { class: 'input' }, [el('option', { value: 'arithmetic', text: 'Arithmetic' }), el('option', { value: 'geometric', text: 'Geometric' })]);
      const a1In = el('input', { class: 'input mono', type: 'number', step: 'any', value: '2' });
      const stepIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '3' });
      const nIn = el('input', { class: 'input mono', type: 'number', value: '12' });
      const run = () => {
        try {
          const res = RT.algebra.computeSequence({ kind: kSel.value, a1: Number(a1In.value), step: Number(stepIn.value), n: Number(nIn.value) });
          const canvas = makeCanvas();
          setResults([
            card(`${res.kind[0].toUpperCase() + res.kind.slice(1)} Sequence`,
              el('div', { class: 'step-math' }, texNode(res.an_latex, true)),
              res.sum_latex ? el('div', { class: 'step-math' }, texNode(res.sum_latex, true)) : null,
              res.sum_to_infinity_latex ? el('div', { class: 'step-math' }, texNode(res.sum_to_infinity_latex, true)) : null,
              canvas,
            ),
          ], canvas);
          requestAnimationFrame(() => RT.plotter.renderSequence(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      controlsEl.append(field('Type', kSel), el('div', { class: 'row-3' }, field('a₁', a1In), field('d / r', stepIn), field('n', nIn)), el('button', { type: 'button', class: 'btn-primary', text: 'Compute', onclick: run }));
      run();
    } else if (sub === 'polynomial') {
      const fIn = el('input', { class: 'input mono', value: 'x^2 - 4x + 3' });
      const run = () => {
        try {
          const res = RT.algebra.analyzePolynomial(fIn.value);
          const canvas = makeCanvas();
          const items = [
            ['Degree', String(res.degree)],
            ['y-intercept', res.y_intercept_latex],
          ];
          if (res.vertex) items.push(['Vertex', `(${res.vertex.x_latex}, ${res.vertex.y_latex})`]);
          if (res.discriminant_latex != null) items.push(['Discriminant', res.discriminant_latex]);
          setResults([
            card('Polynomial Analysis',
              el('div', { class: 'result-hero' }, texNode(res.input_latex, true)),
              el('div', { class: 'kv-grid' }, items.map(([k, v]) => el('div', { class: 'kv-box' }, el('div', { class: 'kv-label', text: k }), el('div', { class: 'kv-val', text: v })))),
              el('div', { class: 'step-note' }, 'Roots: ', ...res.roots.map((r, i) => el('span', {}, i ? ', ' : '', texNode(r.latex)))),
              canvas,
            ),
          ], canvas);
          requestAnimationFrame(() => RT.plotter.renderFunctionPlot(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      controlsEl.append(field('Polynomial p(x)', fIn), el('button', { type: 'button', class: 'btn-primary', text: 'Analyze', onclick: run }));
      run();
    } else {
      const opSel = el('select', { class: 'input' }, [
        el('option', { value: 'prime_factors', text: 'Prime factorization' }),
        el('option', { value: 'is_prime', text: 'Primality test' }),
        el('option', { value: 'gcd', text: 'GCD(a, b)' }),
        el('option', { value: 'lcm', text: 'LCM(a, b)' }),
      ]);
      const aIn = el('input', { class: 'input mono', type: 'number', value: '360' });
      const bIn = el('input', { class: 'input mono', type: 'number', value: '48' });
      const bWrap = field('b', bIn);
      const syncB = () => { bWrap.hidden = !['gcd', 'lcm'].includes(opSel.value); };
      opSel.addEventListener('change', () => { syncB(); run(); });
      const run = () => {
        try {
          const res = RT.algebra.numberTheory(opSel.value, Number(aIn.value), bWrap.hidden ? null : Number(bIn.value));
          setResults([card('Number Theory', el('div', { class: 'result-hero' }, texNode(res.result_latex, true)))], null);
        } catch (e) { showError(e); }
      };
      syncB();
      controlsEl.append(field('Operation', opSel), field('a', aIn), bWrap, el('button', { type: 'button', class: 'btn-primary', text: 'Compute', onclick: run }));
      run();
    }
  }

  // ── Mode 6: Trigonometry ───────────────────────────────────────────────────

  function renderTrigMode() {
    controlsEl.innerHTML = '';
    const sub = state.sub.trig;
    controlsEl.append(subTabs('trig', [
      { id: 'unit_circle', label: 'Unit Circle' },
      { id: 'triangle', label: 'Triangle Solver' },
    ], renderTrigMode));

    if (sub === 'unit_circle') {
      const angIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '45' });
      const rangeIn = el('input', { type: 'range', min: '0', max: '360', value: '45', style: 'width:100%' });
      const run = () => {
        try {
          const res = RT.trig.unitCircle(Number(angIn.value));
          const canvas = makeCanvas();
          setResults([
            card('Unit Circle', el('div', { class: 'result-hero' }, texNode(res.point_latex, true)), canvas),
            card('Values', el('div', { class: 'kv-grid' }, [
              ['Angle (°)', `${res.angle_deg}°`], ['Radians', res.angle_rad],
              ['cos θ', res.cos], ['sin θ', res.sin], ['tan θ', res.tan ?? 'undefined'],
            ].map(([k, v]) => el('div', { class: 'kv-box' }, el('div', { class: 'kv-label', text: k }), el('div', { class: 'kv-val', text: String(v) }))))),
          ], canvas);
          requestAnimationFrame(() => RT.plotter.renderUnitCircle(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      angIn.addEventListener('input', () => { rangeIn.value = String(((Number(angIn.value) % 360) + 360) % 360); run(); });
      rangeIn.addEventListener('input', () => { angIn.value = rangeIn.value; run(); });
      controlsEl.append(
        field('Angle (degrees)', angIn),
        rangeIn,
        el('div', { class: 'chips' }, [0, 30, 45, 60, 90, 120, 135, 150, 180, 225, 270, 315].map((d) =>
          el('button', { type: 'button', class: 'chip', text: `${d}°`, onclick: () => { angIn.value = String(d); rangeIn.value = String(d); run(); } }),
        )),
      );
      run();
    } else {
      const aIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '5', placeholder: 'side a' });
      const bIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '7', placeholder: 'side b' });
      const cIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '8', placeholder: 'side c' });
      const AIn = el('input', { class: 'input mono', type: 'number', step: 'any', placeholder: 'angle A°' });
      const BIn = el('input', { class: 'input mono', type: 'number', step: 'any', placeholder: 'angle B°' });
      const CIn = el('input', { class: 'input mono', type: 'number', step: 'any', placeholder: 'angle C°' });
      const run = () => {
        try {
          const v = (inp) => (inp.value === '' ? null : Number(inp.value));
          const res = RT.trig.solveTriangle({ a: v(aIn), b: v(bIn), c: v(cIn), A: v(AIn), B: v(BIn), C: v(CIn) });
          const canvas = makeCanvas();
          setResults([
            ...warningsNodes(res.warnings),
            card('Solved Triangle', canvas),
            card('Sides, Angles & Area', el('div', { class: 'kv-grid' }, [
              ['a', res.sides.a], ['b', res.sides.b], ['c', res.sides.c],
              ['A', `${res.angles.A}°`], ['B', `${res.angles.B}°`], ['C', `${res.angles.C}°`],
              ['Perimeter', res.perimeter], ['Area', res.area],
            ].map(([k, val]) => el('div', { class: 'kv-box' }, el('div', { class: 'kv-label', text: k }), el('div', { class: 'kv-val', text: String(val) }))))),
          ], canvas);
          requestAnimationFrame(() => RT.plotter.renderTriangle(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      controlsEl.append(
        el('div', { class: 'step-note', text: 'Provide any 3 known values (at least 1 side).' }),
        el('div', { class: 'row-3' }, field('Side a', aIn), field('Side b', bIn), field('Side c', cIn)),
        el('div', { class: 'row-3' }, field('Angle A°', AIn), field('Angle B°', BIn), field('Angle C°', CIn)),
        el('button', { type: 'button', class: 'btn-primary', text: 'Solve triangle', onclick: run }),
      );
      run();
    }
  }

  // ── Mode 7: Finance & Banking ──────────────────────────────────────────────

  function renderFinanceMode() {
    controlsEl.innerHTML = '';
    const sub = state.sub.finance;
    controlsEl.append(subTabs('finance', [
      { id: 'interest', label: 'Interest' },
      { id: 'loan', label: 'Loan EMI' },
      { id: 'cagr', label: 'CAGR' },
      { id: 'annuity', label: 'Annuity / SIP' },
    ], renderFinanceMode));

    if (sub === 'interest') {
      const pIn = el('input', { class: 'input mono', type: 'number', value: '10000' });
      const rIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '8' });
      const yIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '10' });
      const nIn = el('input', { class: 'input mono', type: 'number', value: '12' });
      const modeSel = el('select', { class: 'input' }, [el('option', { value: 'compound', text: 'Compound' }), el('option', { value: 'simple', text: 'Simple' })]);
      const run = () => {
        try {
          const res = RT.finance.interestGrowth({ principal: Number(pIn.value), rate_pct: Number(rIn.value), years: Number(yIn.value), mode: modeSel.value, compounds_per_year: Number(nIn.value) });
          const canvas = makeCanvas();
          setResults([
            card('Interest Growth', el('div', { class: 'kv-grid' }, [
              ['Final amount', res.final_amount], ['Interest earned', res.interest], ['Simple final', res.simple_final], ['Compound final', res.compound_final],
            ].map(([k, v]) => el('div', { class: 'kv-box' }, el('div', { class: 'kv-label', text: k }), el('div', { class: 'kv-val', text: String(v) })))), canvas),
            stepsCard(res.steps),
          ], canvas);
          requestAnimationFrame(() => RT.plotter.renderFinance(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      controlsEl.append(field('Mode', modeSel), el('div', { class: 'row-2' }, field('Principal', pIn), field('Rate (% / yr)', rIn)), el('div', { class: 'row-2' }, field('Years', yIn), field('Compounds / yr', nIn)), el('button', { type: 'button', class: 'btn-primary', text: 'Calculate', onclick: run }));
      run();
    } else if (sub === 'loan') {
      const pIn = el('input', { class: 'input mono', type: 'number', value: '250000' });
      const rIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '6.5' });
      const mIn = el('input', { class: 'input mono', type: 'number', value: '360' });
      const run = () => {
        try {
          const res = RT.finance.loanEmi({ principal: Number(pIn.value), annual_rate_pct: Number(rIn.value), months: Number(mIn.value) });
          const canvas = makeCanvas();
          setResults([
            card('Loan EMI Breakdown', el('div', { class: 'kv-grid' }, [
              ['Monthly EMI', res.emi], ['Total payment', res.total_payment], ['Total interest', res.total_interest],
            ].map(([k, v]) => el('div', { class: 'kv-box' }, el('div', { class: 'kv-label', text: k }), el('div', { class: 'kv-val', text: String(v) })))), canvas),
            stepsCard(res.steps),
          ], canvas);
          requestAnimationFrame(() => RT.plotter.renderFinance(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      controlsEl.append(field('Loan principal', pIn), el('div', { class: 'row-2' }, field('Annual rate (%)', rIn), field('Term (months)', mIn)), el('button', { type: 'button', class: 'btn-primary', text: 'Calculate EMI', onclick: run }));
      run();
    } else if (sub === 'cagr') {
      const bIn = el('input', { class: 'input mono', type: 'number', value: '10000' });
      const eIn = el('input', { class: 'input mono', type: 'number', value: '22000' });
      const yIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '5' });
      const run = () => {
        try {
          const res = RT.finance.computeCagr({ begin_value: Number(bIn.value), end_value: Number(eIn.value), years: Number(yIn.value) });
          const canvas = makeCanvas();
          setResults([
            card('Compound Annual Growth Rate', el('div', { class: 'kv-grid' }, [
              ['CAGR', `${res.cagr_pct}%`], ['Start', res.begin_value], ['End', res.end_value],
            ].map(([k, v]) => el('div', { class: 'kv-box' }, el('div', { class: 'kv-label', text: k }), el('div', { class: 'kv-val', text: String(v) })))), canvas),
            stepsCard(res.steps),
          ], canvas);
          requestAnimationFrame(() => RT.plotter.renderFinance(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      controlsEl.append(el('div', { class: 'row-2' }, field('Begin value', bIn), field('End value', eIn)), field('Years', yIn), el('button', { type: 'button', class: 'btn-primary', text: 'Compute CAGR', onclick: run }));
      run();
    } else {
      const pmtIn = el('input', { class: 'input mono', type: 'number', value: '500' });
      const rIn = el('input', { class: 'input mono', type: 'number', step: 'any', value: '0.7' });
      const nIn = el('input', { class: 'input mono', type: 'number', value: '120' });
      const run = () => {
        try {
          const res = RT.finance.annuityFutureValue({ payment: Number(pmtIn.value), rate_pct_per_period: Number(rIn.value), periods: Number(nIn.value) });
          const canvas = makeCanvas();
          setResults([
            card('Annuity / SIP Future Value', el('div', { class: 'kv-grid' }, [
              ['Future value', res.future_value], ['Total deposited', res.total_deposited], ['Interest earned', res.interest_earned],
            ].map(([k, v]) => el('div', { class: 'kv-box' }, el('div', { class: 'kv-label', text: k }), el('div', { class: 'kv-val', text: String(v) })))), canvas),
            stepsCard(res.steps),
          ], canvas);
          requestAnimationFrame(() => RT.plotter.renderFinance(canvas, res.draw));
        } catch (e) { showError(e); }
      };
      controlsEl.append(field('Payment per period', pmtIn), el('div', { class: 'row-2' }, field('Rate % / period', rIn), field('Periods', nIn)), el('button', { type: 'button', class: 'btn-primary', text: 'Calculate', onclick: run }));
      run();
    }
  }

  // ── Mode Navigation ────────────────────────────────────────────────────────

  const RENDERERS = {
    solve: renderSolveMode,
    geometry: renderGeometryMode,
    stats: renderStatsMode,
    calculus: renderCalculusMode,
    algebra: renderAlgebraMode,
    trig: renderTrigMode,
    finance: renderFinanceMode,
  };

  function switchMode(id) {
    if (!RENDERERS[id]) return;
    state.mode = id;
    renderTabs();
    RENDERERS[id]();
  }

  function renderTabs() {
    tabsEl.innerHTML = '';
    for (const m of MODES) {
      tabsEl.append(el('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': String(state.mode === m.id),
        class: `mode-tab${state.mode === m.id ? ' active' : ''}`,
        text: m.label,
        onclick: () => switchMode(m.id),
      }));
    }
  }

  // ── MCP Agent Commands (Phy.commands.register) ─────────────────────────────

  if (window.Phy?.commands?.register) {
    const reg = (name, fn) => window.Phy.commands.register(name, fn);
    reg('solve', (args = {}) => {
      const res = RT.solve.solveProblem(args.problem, args);
      displaySolveResult(res);
      return res;
    });
    reg('plot', (args = {}) => {
      const plot = RT.solve.plotFunctions(args);
      const canvas = makeCanvas();
      setResults([card('Graph', canvas)], canvas);
      requestAnimationFrame(() => RT.plotter.renderFunctionPlot(canvas, plot));
      return plot;
    });
    reg('geometry', (args = {}) => {
      const res = RT.geometry.computeGeometry(args.shape, args.dimensions);
      displayGeometryResult(res);
      return res;
    });
    reg('statistics', ({ kind, params = {} } = {}) => {
      if (kind === 'describe') return RT.stats.describeDataset(params.values);
      if (kind === 'distribution') return RT.stats.evaluateDistribution(params.distribution, params.params, params.x);
      if (kind === 'combinatorics') return RT.stats.computeCombinatorics(params.operation, params.n, params.r);
      if (kind === 'regression') return RT.stats.linearRegression(params.x, params.y, params.confidence);
      throw new RT.utils.MathError(`Unknown statistics kind '${kind}'.`);
    });
    reg('calculus', ({ kind, params = {} } = {}) => {
      if (kind === 'integral') return RT.calculus.definiteIntegral(params);
      if (kind === 'tangent') return RT.calculus.tangentLine(params);
      if (kind === 'area_between') return RT.calculus.areaBetween(params);
      if (kind === 'limit') return RT.calculus.evaluateLimit(params);
      if (kind === 'taylor') return RT.calculus.taylorSeries(params);
      throw new RT.utils.MathError(`Unknown calculus kind '${kind}'.`);
    });
    reg('algebra', ({ kind, params = {} } = {}) => {
      if (kind === 'matrix') return RT.algebra.matrixOp(params.operation, params.a, params.b);
      if (kind === 'sequence') return RT.algebra.computeSequence(params);
      if (kind === 'polynomial') return RT.algebra.analyzePolynomial(params.function, params.variable);
      if (kind === 'number_theory') return RT.algebra.numberTheory(params.operation, params.a, params.b);
      throw new RT.utils.MathError(`Unknown algebra kind '${kind}'.`);
    });
    reg('trigonometry', ({ kind, params = {} } = {}) => {
      if (kind === 'unit_circle') return RT.trig.unitCircle(params.angle_deg);
      if (kind === 'triangle') return RT.trig.solveTriangle(params);
      throw new RT.utils.MathError(`Unknown trigonometry kind '${kind}'.`);
    });
    reg('finance', ({ kind, params = {} } = {}) => {
      if (kind === 'interest') return RT.finance.interestGrowth(params);
      if (kind === 'loan') return RT.finance.loanEmi(params);
      if (kind === 'cagr') return RT.finance.computeCagr(params);
      if (kind === 'annuity') return RT.finance.annuityFutureValue(params);
      throw new RT.utils.MathError(`Unknown finance kind '${kind}'.`);
    });
  }

  switchMode('solve');
})();
