// Charts UI & MCP command handler (Chart.js v4, offline).
(function () {
  'use strict';

  const CJS = window.ChartJS;
  const RT = window.ChartsRuntime;

  CJS.Chart.register(
    CJS.CategoryScale, CJS.LinearScale, CJS.LogarithmicScale, CJS.RadialLinearScale,
    CJS.PointElement, CJS.LineElement, CJS.BarElement, CJS.ArcElement,
    CJS.BarController, CJS.LineController, CJS.PieController, CJS.DoughnutController,
    CJS.RadarController, CJS.PolarAreaController, CJS.ScatterController, CJS.BubbleController,
    CJS.Title, CJS.Tooltip, CJS.Legend, CJS.Filler, CJS.Decimation,
  );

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
    for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid);
    return node;
  };

  const ZOOM_STEPS = [50, 75, 100, 125, 150, 200];

  const state = {
    config: structuredClone(RT.STARTER_CHARTS.revenue.config),
    palette: 'default',
    tab: 'data',
    zoomIdx: 2,
    undo: [],
    redo: [],
    statusNote: '',
    errorNote: '',
  };

  let chartInstance = null;

  const canvasEl = $('#chart-canvas');
  const viewportEl = $('#chart-viewport');
  const emptyEl = $('#empty-state');
  const inspBody = $('#insp-body');
  const undoBtn = $('#btn-undo');
  const redoBtn = $('#btn-redo');
  const zoomLabel = $('#zoom-label');
  const openInput = $('#file-open');

  function isDark() {
    const t = document.documentElement.dataset.theme;
    if (t === 'dark') return true;
    if (t === 'light') return false;
    return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  }

  function updateHistoryButtons() {
    undoBtn.disabled = state.undo.length === 0;
    redoBtn.disabled = state.redo.length === 0;
  }

  function commitConfig(next, { recordHistory = true } = {}) {
    if (recordHistory) {
      state.undo.push(structuredClone(state.config));
      if (state.undo.length > 50) state.undo.shift();
      state.redo = [];
    }
    state.config = structuredClone(next);
    updateHistoryButtons();
    renderChart();
    renderInspector();
  }

  function undo() {
    if (!state.undo.length) return;
    state.redo.push(structuredClone(state.config));
    state.config = state.undo.pop();
    updateHistoryButtons();
    renderChart();
    renderInspector();
  }

  function redo() {
    if (!state.redo.length) return;
    state.undo.push(structuredClone(state.config));
    state.config = state.redo.pop();
    updateHistoryButtons();
    renderChart();
    renderInspector();
  }

  function renderChart() {
    const hasData = RT.hasChartData(state.config);
    emptyEl.hidden = hasData;
    canvasEl.hidden = !hasData;
    if (chartInstance) {
      chartInstance.destroy();
      chartInstance = null;
    }
    if (!hasData) return;
    const normalized = RT.normalizeChartConfig(state.config, isDark(), false, state.palette);
    chartInstance = new CJS.Chart(canvasEl, normalized);
  }

  function setZoom(idx) {
    state.zoomIdx = Math.max(0, Math.min(ZOOM_STEPS.length - 1, idx));
    const pct = ZOOM_STEPS[state.zoomIdx];
    zoomLabel.textContent = `${pct}%`;
    viewportEl.style.transform = `scale(${pct / 100})`;
  }

  async function importFile(file) {
    state.errorNote = '';
    state.statusNote = '';
    if (file.size > 25 * 1024 * 1024) {
      state.errorNote = 'File is larger than 25 MB.';
      renderInspector();
      return;
    }
    try {
      const text = await file.text();
      const res = file.name.toLowerCase().endsWith('.json')
        ? RT.parseJsonData(text, state.config)
        : RT.parseDelimited(text, state.config);
      state.statusNote = res.total > RT.MAX_RENDER_ROWS
        ? `Imported ${res.total.toLocaleString()} rows (sampled ${RT.MAX_RENDER_ROWS.toLocaleString()}).`
        : `Imported ${res.total.toLocaleString()} rows from ${file.name}.`;
      commitConfig(res.config);
    } catch (err) {
      state.errorNote = err?.message || 'Could not import this file.';
      renderInspector();
    }
  }

  function exportPng() {
    if (!chartInstance) return;
    const src = canvasEl;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext('2d');
    ctx.fillStyle = isDark() ? '#111827' : '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, 0, 0);
    const a = el('a', { href: out.toDataURL('image/png'), download: 'chart.png' });
    a.click();
  }

  function saveJson() {
    const blob = new Blob([JSON.stringify(state.config, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: 'chart.json' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── Inspector Tabs ─────────────────────────────────────────────────────────

  function field(lbl, control) {
    return el('div', { class: 'field' }, el('label', { text: lbl }), control);
  }

  function renderInspector() {
    inspBody.innerHTML = '';

    if (state.tab === 'data') {
      const fileIn = el('input', {
        type: 'file',
        accept: '.csv,.tsv,.json,text/csv,text/tab-separated-values,application/json',
        hidden: true,
        onchange: (e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ''; },
      });
      const drop = el('label', { class: 'drop-import' },
        el('strong', { text: 'Import CSV, TSV, or JSON' }),
        el('span', { text: 'Click to pick a file (up to 25 MB)' }),
        fileIn,
      );
      const area = el('textarea', { class: 'input mono', rows: 11, value: RT.configToDelimited(state.config) });
      const applyBtn = el('button', {
        type: 'button', class: 'btn-primary', text: 'Apply data',
        onclick: () => {
          try {
            const res = RT.parseDelimited(area.value, state.config);
            state.errorNote = '';
            state.statusNote = res.total > RT.MAX_RENDER_ROWS
              ? `Sampled ${RT.MAX_RENDER_ROWS.toLocaleString()} of ${res.total.toLocaleString()} rows.`
              : 'Data applied.';
            commitConfig(res.config);
          } catch (err) {
            state.errorNote = err?.message || 'Could not parse data.';
            renderInspector();
          }
        },
      });
      inspBody.append(
        drop,
        state.statusNote ? el('div', { class: 'note-ok', text: state.statusNote }) : null,
        field('Spreadsheet data (tab or comma separated)', area),
        state.errorNote ? el('div', { class: 'note-err', text: state.errorNote }) : null,
        applyBtn,
      );
    } else if (state.tab === 'style') {
      const typeSel = el('select', { class: 'input', onchange: (e) => commitConfig({ ...state.config, type: e.target.value }) },
        RT.CHART_TYPES.map((t) => el('option', { value: t, text: t, selected: state.config.type === t })),
      );
      const titleIn = el('input', {
        class: 'input',
        value: state.config.options?.plugins?.title?.text || '',
        placeholder: 'What should readers notice?',
        onchange: (e) => {
          const text = e.target.value;
          const opts = structuredClone(state.config.options || {});
          opts.plugins = { ...(opts.plugins || {}), title: { ...(opts.plugins?.title || {}), text, display: Boolean(text) } };
          commitConfig({ ...state.config, options: opts });
        },
      });
      const legPos = state.config.options?.plugins?.legend?.display === false
        ? 'hidden'
        : (state.config.options?.plugins?.legend?.position || 'bottom');
      const legSel = el('select', {
        class: 'input',
        onchange: (e) => {
          const v = e.target.value;
          const opts = structuredClone(state.config.options || {});
          opts.plugins = { ...(opts.plugins || {}), legend: { ...(opts.plugins?.legend || {}), position: v === 'hidden' ? 'bottom' : v, display: v !== 'hidden' } };
          commitConfig({ ...state.config, options: opts });
        },
      }, ['bottom', 'top', 'left', 'right', 'hidden'].map((p) => el('option', { value: p, text: p[0].toUpperCase() + p.slice(1), selected: legPos === p })));

      const palSel = el('select', {
        class: 'input',
        onchange: (e) => { state.palette = e.target.value; renderChart(); renderInspector(); },
      }, Object.keys(RT.PALETTES).map((p) => el('option', { value: p, text: p[0].toUpperCase() + p.slice(1), selected: state.palette === p })));

      const beginZero = el('input', {
        type: 'checkbox',
        checked: Boolean(state.config.options?.scales?.y?.beginAtZero),
        onchange: (e) => {
          const opts = structuredClone(state.config.options || {});
          opts.scales = { ...(opts.scales || {}), y: { ...(opts.scales?.y || {}), beginAtZero: e.target.checked } };
          commitConfig({ ...state.config, options: opts });
        },
      });
      const stacked = el('input', {
        type: 'checkbox',
        checked: Boolean(state.config.options?.scales?.x?.stacked),
        onchange: (e) => {
          const opts = structuredClone(state.config.options || {});
          opts.scales = {
            ...(opts.scales || {}),
            x: { ...(opts.scales?.x || {}), stacked: e.target.checked },
            y: { ...(opts.scales?.y || {}), stacked: e.target.checked },
          };
          commitConfig({ ...state.config, options: opts });
        },
      });
      const horiz = el('input', {
        type: 'checkbox',
        checked: state.config.options?.indexAxis === 'y',
        onchange: (e) => {
          const opts = structuredClone(state.config.options || {});
          opts.indexAxis = e.target.checked ? 'y' : 'x';
          commitConfig({ ...state.config, options: opts });
        },
      });

      const swatches = el('div', { class: 'palette-swatches' },
        (RT.PALETTES[state.palette] || RT.CHART_PALETTE).map((c) => el('span', { style: `background:${c}`, title: c })),
      );

      inspBody.append(
        field('Chart type', typeSel),
        field('Chart title', titleIn),
        field('Legend', legSel),
        field('Color palette', palSel),
        swatches,
        el('label', { class: 'check-row' }, beginZero, 'Begin Y-axis at zero'),
        el('label', { class: 'check-row' }, stacked, 'Stack datasets'),
        el('label', { class: 'check-row' }, horiz, 'Horizontal bars'),
      );
    } else if (state.tab === 'templates') {
      const layoutCards = [
        { name: 'Comparison', desc: 'Vertical bar chart', apply: () => commitConfig(RT.applyTemplate(state.config, 'bar', { indexAxis: 'x' })) },
        { name: 'Trend', desc: 'Smooth line chart', apply: () => commitConfig(RT.applyTemplate(state.config, 'line')) },
        { name: 'Composition', desc: 'Doughnut share chart', apply: () => commitConfig(RT.applyTemplate(state.config, 'doughnut')) },
        { name: 'Stacked', desc: 'Stacked bar totals', apply: () => commitConfig(RT.applyTemplate(state.config, 'bar', { scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } } })) },
      ];
      const starterCards = Object.values(RT.STARTER_CHARTS).map((s) => ({
        name: s.title, desc: `${s.config.type} starter`, apply: () => commitConfig(s.config),
      }));
      inspBody.append(
        el('div', { class: 'field' }, el('label', { text: 'Convert current data' }),
          el('div', { class: 'tpl-grid' }, layoutCards.map((c) => el('button', { type: 'button', class: 'tpl-card', onclick: c.apply }, el('strong', { text: c.name }), el('span', { text: c.desc })))),
        ),
        el('div', { class: 'field' }, el('label', { text: 'Load sample dataset' }),
          el('div', { class: 'tpl-grid' }, starterCards.map((c) => el('button', { type: 'button', class: 'tpl-card', onclick: c.apply }, el('strong', { text: c.name }), el('span', { text: c.desc })))),
        ),
      );
    } else {
      const notes = RT.recommendations(state.config);
      inspBody.append(
        el('div', { class: 'note-ok', text: 'Automated checks for clarity and best practices.' }),
        el('div', { class: 'review-list' }, notes.map((n) => el('div', { class: `review-item ${n.tone}`, text: n.text }))),
      );
    }
  }

  // ── Events ─────────────────────────────────────────────────────────────────

  $('#insp-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.insp-tab');
    if (!btn) return;
    state.tab = btn.dataset.tab;
    for (const b of document.querySelectorAll('.insp-tab')) {
      const active = b.dataset.tab === state.tab;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    }
    renderInspector();
  });

  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);
  $('#btn-zoom-out').addEventListener('click', () => setZoom(state.zoomIdx - 1));
  $('#btn-zoom-in').addEventListener('click', () => setZoom(state.zoomIdx + 1));
  $('#btn-export-png').addEventListener('click', exportPng);
  $('#btn-save-json').addEventListener('click', saveJson);
  $('#btn-open').addEventListener('click', () => openInput.click());
  openInput.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (f) importFile(f);
    e.target.value = '';
  });

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    }
  });

  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) importFile(f);
  });

  // Re-render when OS theme toggles
  new MutationObserver(() => renderChart()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  // ── MCP Agent Commands ─────────────────────────────────────────────────────

  if (window.Phy?.commands?.register) {
    const reg = (name, fn) => window.Phy.commands.register(name, fn);
    reg('describe_chart', () => RT.describeChart(state.config));
    reg('create_chart', ({ type, title, labels, datasets, options } = {}) => {
      const cfg = {
        type: type || 'bar',
        data: { labels: labels || [], datasets: datasets || [] },
        options: options ? structuredClone(options) : {},
      };
      if (title) {
        cfg.options.plugins = { ...(cfg.options.plugins || {}), title: { ...(cfg.options.plugins?.title || {}), text: title, display: true } };
      }
      RT.validateChartConfig(cfg);
      commitConfig(cfg);
      return RT.describeChart(state.config);
    });
    reg('add_dataset', (ds = {}) => {
      const next = structuredClone(state.config);
      next.data = next.data || { labels: [], datasets: [] };
      next.data.datasets = next.data.datasets || [];
      next.data.datasets.push(ds);
      commitConfig(next);
      return RT.describeChart(state.config);
    });
    reg('update_dataset', ({ index, ...patch } = {}) => {
      const next = structuredClone(state.config);
      const list = next.data?.datasets || [];
      if (index < 0 || index >= list.length) throw new Error(`Dataset index ${index} out of range.`);
      list[index] = { ...list[index], ...patch };
      commitConfig(next);
      return RT.describeChart(state.config);
    });
    reg('set_options', ({ title, legend, stacked, beginAtZero, indexAxis, palette } = {}) => {
      const next = structuredClone(state.config);
      next.options = next.options || {};
      if (title !== undefined) {
        next.options.plugins = { ...(next.options.plugins || {}), title: { ...(next.options.plugins?.title || {}), text: title, display: Boolean(title) } };
      }
      if (legend !== undefined) {
        next.options.plugins = { ...(next.options.plugins || {}), legend: { ...(next.options.plugins?.legend || {}), position: legend === 'hidden' ? 'bottom' : legend, display: legend !== 'hidden' } };
      }
      if (stacked !== undefined) {
        next.options.scales = {
          ...(next.options.scales || {}),
          x: { ...(next.options.scales?.x || {}), stacked },
          y: { ...(next.options.scales?.y || {}), stacked },
        };
      }
      if (beginAtZero !== undefined) {
        next.options.scales = { ...(next.options.scales || {}), y: { ...(next.options.scales?.y || {}), beginAtZero } };
      }
      if (indexAxis !== undefined) next.options.indexAxis = indexAxis;
      if (palette && RT.PALETTES[palette]) state.palette = palette;
      commitConfig(next);
      return RT.describeChart(state.config);
    });
    reg('import_data', ({ text, format } = {}) => {
      const res = format === 'json' || String(text || '').trim().startsWith('{') || String(text || '').trim().startsWith('[')
        ? RT.parseJsonData(text, state.config)
        : RT.parseDelimited(text, state.config);
      commitConfig(res.config);
      return RT.describeChart(state.config);
    });
  }

  updateHistoryButtons();
  renderChart();
  renderInspector();
})();
