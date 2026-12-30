// Charts pure-JS engine: config validation, normalization, palettes, gradients, CSV/JSON import, and review.

export const CHART_TYPES = ['bar', 'line', 'pie', 'doughnut', 'radar', 'polarArea', 'scatter', 'bubble'];
export const RADIAL_TYPES = new Set(['pie', 'doughnut', 'radar', 'polarArea']);
export const CARTESIAN_TYPES = new Set(['bar', 'line', 'scatter', 'bubble']);
export const SUPPORTED_TYPES = new Set(CHART_TYPES);

export const CHART_PALETTE = ['#2563eb', '#0f766e', '#7c3aed', '#d97706', '#dc2626', '#0891b2', '#4f46e5', '#65a30d'];

export const PALETTES = {
  default: CHART_PALETTE,
  ocean: ['#0284c7', '#0d9488', '#2563eb', '#06b6d4', '#4f46e5', '#0f766e', '#38bdf8', '#14b8a6'],
  warm: ['#dc2626', '#ea580c', '#d97706', '#ca8a04', '#e11d48', '#f59e0b', '#b91c1c', '#fb923c'],
  pastel: ['#60a5fa', '#34d399', '#a78bfa', '#fbbf24', '#f87171', '#22d3ee', '#818cf8', '#a3e635'],
  mono: ['#1e293b', '#334155', '#475569', '#64748b', '#94a3b8', '#cbd5e1', '#0f172a', '#475569'],
};

export const MAX_RENDER_ROWS = 5000;

export const STARTER_CHARTS = {
  revenue: {
    title: 'Quarterly Revenue vs Cost',
    config: {
      type: 'bar',
      data: {
        labels: ['Q1', 'Q2', 'Q3', 'Q4'],
        datasets: [
          { label: 'Revenue ($k)', data: [142, 168, 195, 224] },
          { label: 'Cost ($k)', data: [98, 108, 118, 132] },
        ],
      },
      options: {
        plugins: { title: { display: true, text: 'Quarterly Revenue vs Cost ($k)' } },
        scales: { y: { beginAtZero: true } },
      },
    },
  },
  trend: {
    title: 'Monthly Active Users',
    config: {
      type: 'line',
      data: {
        labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug'],
        datasets: [
          { label: 'Web', data: [1200, 1480, 1720, 1690, 2100, 2450, 2790, 3120] },
          { label: 'Mobile', data: [850, 940, 1180, 1350, 1620, 1980, 2210, 2640] },
        ],
      },
      options: {
        plugins: { title: { display: true, text: 'Monthly Active Users' } },
        scales: { y: { beginAtZero: true } },
      },
    },
  },
  composition: {
    title: 'Traffic Sources',
    config: {
      type: 'doughnut',
      data: {
        labels: ['Direct', 'Organic Search', 'Social', 'Referral', 'Email'],
        datasets: [{ label: 'Share (%)', data: [34, 29, 18, 12, 7] }],
      },
      options: {
        plugins: { title: { display: true, text: 'Traffic Sources (%)' } },
      },
    },
  },
  radar: {
    title: 'Product Comparison',
    config: {
      type: 'radar',
      data: {
        labels: ['Speed', 'Reliability', 'Usability', 'Features', 'Support', 'Value'],
        datasets: [
          { label: 'Product A', data: [88, 92, 85, 78, 90, 84] },
          { label: 'Product B', data: [76, 84, 91, 89, 75, 80] },
        ],
      },
      options: {
        plugins: { title: { display: true, text: 'Product Capability Radar' } },
      },
    },
  },
};

function rgba(hex, alpha) {
  const value = hex.replace('#', '');
  const numeric = Number.parseInt(value, 16);
  return `rgba(${(numeric >> 16) & 255}, ${(numeric >> 8) & 255}, ${numeric & 255}, ${alpha})`;
}

function withAlpha(color, alpha) {
  return /^#[0-9a-f]{6}$/i.test(color) ? rgba(color, alpha) : color;
}

function normalizeColor(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s) return null;
  if (/^[0-9a-f]{6}$/i.test(s) || /^[0-9a-f]{3}$/i.test(s)) return `#${s}`;
  return s;
}

function normalizeColorField(value) {
  if (typeof value === 'string') return normalizeColor(value);
  if (Array.isArray(value)) return value.map((item) => (typeof item === 'string' ? normalizeColor(item) : item));
  return value;
}

function gradientSpec(value) {
  if (!value || typeof value !== 'object') return null;
  const colors = value.colors;
  if (!Array.isArray(colors)) return null;
  const valid = colors.map(normalizeColor).filter(Boolean);
  return valid.length >= 2 ? { ...value, colors: valid } : null;
}

function buildCanvasGradient(ctx, spec, x, y, w, h) {
  try {
    const dir = String(spec.direction || 'vertical').toLowerCase();
    let grad;
    if (dir === 'horizontal') grad = ctx.createLinearGradient(x, y, x + w, y);
    else if (dir === 'diagonal') grad = ctx.createLinearGradient(x, y, x + w, y + h);
    else if (dir === 'radial') grad = ctx.createRadialGradient(x + w / 2, y + h / 2, 0, x + w / 2, y + h / 2, Math.max(w, h) / 2);
    else grad = ctx.createLinearGradient(x, y, x, y + h);
    const n = spec.colors.length;
    spec.colors.forEach((c, i) => {
      const stop = Array.isArray(spec.stops) && typeof spec.stops[i] === 'number'
        ? Math.max(0, Math.min(1, spec.stops[i]))
        : i / (n - 1);
      grad.addColorStop(stop, c);
    });
    return grad;
  } catch {
    return null;
  }
}

function gradientPaint(spec, radialChart) {
  const fallback = spec.colors.find((c) => c.toLowerCase() !== 'transparent') || spec.colors[0];
  return (context) => {
    const area = context.chart?.chartArea;
    if (!area) return fallback;
    let x = area.left, y = area.top, width = area.right - area.left, height = area.bottom - area.top;
    if (radialChart) {
      const size = Math.min(width, height);
      x += (width - size) / 2;
      y += (height - size) / 2;
      width = size;
      height = size;
    }
    return buildCanvasGradient(context.chart.ctx, spec, x, y, width, height) || fallback;
  };
}

function itemColorList(dataset) {
  const colors = dataset.segmentColors;
  return Array.isArray(colors) && colors.length > 0 ? colors.map(normalizeColor) : null;
}

function applyItemColors(dataset, points, fill, border) {
  const colors = itemColorList(dataset);
  if (!colors) return;
  if (!Array.isArray(dataset.backgroundColor)) {
    dataset.backgroundColor = Array.from({ length: points }, (_, i) => fill(i, colors[i] ?? null));
  }
  if (border && !Array.isArray(dataset.borderColor)) {
    dataset.borderColor = Array.from({ length: points }, (_, i) => border(i, colors[i] ?? null));
  }
}

function applySegmentColors(dataset, defaultColor) {
  const colors = itemColorList(dataset);
  if (!colors) return;
  const fallback = typeof dataset.borderColor === 'string' ? dataset.borderColor : defaultColor;
  const colorAt = (index) => colors[index] || fallback;
  const segment = dataset.segment || {};
  if (!segment.borderColor) segment.borderColor = (ctx) => colorAt(ctx.p0DataIndex);
  dataset.segment = segment;
  if (dataset.pointBackgroundColor === undefined) {
    const points = Array.isArray(dataset.data) ? dataset.data.length : 0;
    dataset.pointBackgroundColor = Array.from({ length: points }, (_, i) => colorAt(Math.max(0, Math.min(i, points - 2))));
  }
}

export function validateChartConfig(raw) {
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Chart config must be a JSON object.');
  }
  if (!SUPPORTED_TYPES.has(parsed.type)) {
    throw new Error(`Unsupported chart type '${parsed.type}'. Use one of: ${CHART_TYPES.join(', ')}.`);
  }
  if (!parsed.data || typeof parsed.data !== 'object' || !Array.isArray(parsed.data.datasets)) {
    throw new Error('Chart config needs data.datasets (an array).');
  }
  if (parsed.data.labels !== undefined && !Array.isArray(parsed.data.labels)) {
    throw new Error('data.labels must be an array.');
  }
  for (let i = 0; i < parsed.data.datasets.length; i++) {
    const ds = parsed.data.datasets[i];
    if (!ds || typeof ds !== 'object' || !Array.isArray(ds.data)) {
      throw new Error(`data.datasets[${i}] must be an object with a data array.`);
    }
  }
  return parsed;
}

export function parseChartConfig(raw) {
  const fallback = { type: 'bar', data: { labels: [], datasets: [] } };
  if (!raw) return { config: fallback, error: null };
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Configuration must be an object.');
    }
    return { config: parsed, error: null };
  } catch {
    return { config: fallback, error: 'This chart has an invalid configuration and cannot be displayed.' };
  }
}

export function hasChartData(config) {
  const datasets = config?.data?.datasets;
  return Boolean(Array.isArray(datasets) && datasets.some((d) => Array.isArray(d.data) && d.data.length > 0));
}

function styleDataset(dataset, type, index, points, palette = CHART_PALETTE) {
  const styled = { ...dataset };
  const color = palette[index % palette.length];
  const datasetType = String(styled.type ?? type);

  if (styled.backgroundColor !== undefined) styled.backgroundColor = normalizeColorField(styled.backgroundColor);
  if (styled.borderColor !== undefined) styled.borderColor = normalizeColorField(styled.borderColor);
  const bgGrad = gradientSpec(styled.backgroundGradient);
  const bdGrad = gradientSpec(styled.borderGradient);
  if (bgGrad && datasetType === 'line') styled.fill ??= 'origin';
  const plainFill = typeof styled.backgroundColor === 'string' ? styled.backgroundColor : null;
  const plainBorder = typeof styled.borderColor === 'string' ? styled.borderColor : null;

  if (datasetType === 'pie' || datasetType === 'doughnut' || datasetType === 'polarArea') {
    applyItemColors(styled, points, (i, item) => item ?? palette[i % palette.length]);
    styled.backgroundColor ??= Array.from({ length: points }, (_, i) => palette[i % palette.length]);
    styled.borderColor ??= '#ffffff';
    styled.borderWidth ??= 3;
    styled.hoverOffset ??= 8;
    styled.spacing ??= 2;
  } else if (datasetType === 'bar') {
    applyItemColors(
      styled, points,
      (_, item) => (item ? withAlpha(item, 0.82) : plainFill ?? rgba(color, 0.82)),
      (_, item) => item ?? plainBorder ?? color,
    );
    styled.backgroundColor ??= rgba(color, 0.82);
    styled.borderColor ??= color;
    styled.borderWidth ??= 1;
    styled.borderRadius ??= 8;
    styled.borderSkipped ??= false;
    styled.maxBarThickness ??= 54;
  } else if (datasetType === 'line') {
    applySegmentColors(styled, color);
    styled.borderColor ??= color;
    styled.backgroundColor ??= rgba(color, 0.12);
    styled.borderWidth ??= 3;
    styled.tension ??= 0.34;
    styled.pointRadius ??= points > 40 ? 0 : 3;
    styled.pointHoverRadius ??= 6;
    styled.pointBackgroundColor ??= color;
    styled.pointBorderColor ??= '#ffffff';
    styled.pointBorderWidth ??= 2;
    styled.fill ??= false;
  } else if (datasetType === 'radar') {
    const colors = itemColorList(styled);
    if (colors && styled.pointBackgroundColor === undefined) {
      styled.pointBackgroundColor = Array.from({ length: points }, (_, i) => colors[i] ?? plainBorder ?? color);
    }
    styled.borderColor ??= color;
    styled.backgroundColor ??= rgba(color, 0.15);
    styled.borderWidth ??= 2;
    styled.pointBackgroundColor ??= color;
    styled.pointRadius ??= 3;
  } else {
    applyItemColors(
      styled, points,
      (_, item) => (item ? withAlpha(item, 0.68) : plainFill ?? rgba(color, 0.68)),
      (_, item) => item ?? plainBorder ?? color,
    );
    styled.backgroundColor ??= rgba(color, 0.68);
    styled.borderColor ??= color;
    styled.pointRadius ??= 5;
    styled.pointHoverRadius ??= 8;
  }

  const radialChart = datasetType === 'pie' || datasetType === 'doughnut' || datasetType === 'polarArea';
  if (bgGrad) styled.backgroundColor = gradientPaint(bgGrad, radialChart);
  if (bdGrad) styled.borderColor = gradientPaint(bdGrad, radialChart);
  return styled;
}

export function normalizeChartConfig(source, dark = false, animate = false, paletteName = 'default') {
  const config = structuredClone(source || { type: 'bar', data: { labels: [], datasets: [] } });
  const requestedType = String(config.type || 'bar');
  const type = SUPPORTED_TYPES.has(requestedType) ? requestedType : 'bar';
  config.type = type;
  if (!config.data || typeof config.data !== 'object' || Array.isArray(config.data)) config.data = { labels: [], datasets: [] };
  if (!Array.isArray(config.data.labels)) config.data.labels = [];
  if (!Array.isArray(config.data.datasets)) config.data.datasets = [];

  const palette = PALETTES[paletteName] || CHART_PALETTE;
  const pointCount = Math.max(config.data.labels.length, ...config.data.datasets.map((d) => d.data?.length ?? 0), 0);
  config.data.datasets = config.data.datasets.map((d, i) => styleDataset(d, type, i, pointCount, palette));

  const text = dark ? '#e5e7eb' : '#1f2937';
  const muted = dark ? '#9ca3af' : '#64748b';
  const grid = dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)';
  const surface = dark ? '#111827' : '#ffffff';

  const options = (config.options ??= {});
  options.responsive ??= true;
  options.maintainAspectRatio ??= false;
  options.animation ??= animate ? { duration: 350, easing: 'easeOutQuart' } : false;
  options.normalized ??= pointCount > 1000;
  options.color ??= text;
  options.layout = { padding: { top: 18, right: 18, bottom: 12, left: 12 }, ...(options.layout ?? {}) };
  options.interaction = { mode: RADIAL_TYPES.has(type) ? 'nearest' : 'index', intersect: false, ...(options.interaction ?? {}) };

  const plugins = (options.plugins ??= {});
  plugins.title = {
    display: false, align: 'start', color: text,
    padding: { bottom: 20 }, font: { size: 19, weight: 700 },
    ...(plugins.title ?? {}),
  };
  plugins.legend = {
    display: config.data.datasets.length > 1 || RADIAL_TYPES.has(type),
    position: 'bottom',
    ...(plugins.legend ?? {}),
    labels: {
      color: text, usePointStyle: true, pointStyle: 'circle',
      padding: 16, boxWidth: 8, boxHeight: 8, font: { size: 12 },
      ...(plugins.legend?.labels ?? {}),
    },
  };
  plugins.tooltip = {
    enabled: true,
    backgroundColor: dark ? '#f8fafc' : '#0f172a',
    titleColor: dark ? '#0f172a' : '#f8fafc',
    bodyColor: dark ? '#334155' : '#e2e8f0',
    borderColor: grid, borderWidth: 1, padding: 11, cornerRadius: 10,
    displayColors: true, boxPadding: 5,
    ...(plugins.tooltip ?? {}),
  };

  if (type === 'doughnut') options.cutout ??= '64%';
  if (CARTESIAN_TYPES.has(type)) {
    const scales = (options.scales ??= {});
    for (const axisName of ['x', 'y']) {
      const axis = (scales[axisName] ??= {});
      axis.ticks = { color: muted, padding: 8, font: { size: 11 }, ...(axis.ticks ?? {}) };
      axis.grid = { color: axisName === 'x' ? 'transparent' : grid, drawTicks: false, ...(axis.grid ?? {}) };
      axis.border = { display: false, ...(axis.border ?? {}) };
      if (axis.title) axis.title = { color: muted, font: { size: 12, weight: 600 }, padding: 10, ...axis.title };
    }
  }
  if (type === 'radar' || type === 'polarArea') {
    const radial = ((options.scales ??= {}).r ??= {});
    radial.grid = { color: grid, ...(radial.grid ?? {}) };
    radial.angleLines = { color: grid, ...(radial.angleLines ?? {}) };
    radial.pointLabels = { color: text, font: { size: 11 }, ...(radial.pointLabels ?? {}) };
    radial.ticks = { color: muted, backdropColor: surface, ...(radial.ticks ?? {}) };
  }
  return config;
}

// ── Delimited / JSON Data Parsing ────────────────────────────────────────────

export function configToDelimited(config) {
  const labels = Array.isArray(config?.data?.labels) ? config.data.labels : [];
  const datasets = Array.isArray(config?.data?.datasets) ? config.data.datasets : [];
  const header = ['Label', ...datasets.map((d, i) => d.label || `Series ${i + 1}`)].join('\t');
  const rows = [header];
  labels.forEach((lbl, r) => {
    rows.push([lbl, ...datasets.map((d) => {
      const v = d.data?.[r];
      if (v && typeof v === 'object') return v.y ?? '';
      return v ?? '';
    })].join('\t'));
  });
  return rows.join('\n');
}

function splitDelimitedRow(row, delimiter) {
  if (delimiter === '\t') return row.split('\t').map((c) => c.trim());
  const cells = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < row.length; i++) {
    const ch = row[i];
    if (ch === '"' && quoted && row[i + 1] === '"') { cur += '"'; i++; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) { cells.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function sampledRows(rows) {
  if (rows.length <= MAX_RENDER_ROWS) return rows;
  const out = [];
  for (let i = 0; i < MAX_RENDER_ROWS; i++) {
    out.push(rows[Math.round((i * (rows.length - 1)) / (MAX_RENDER_ROWS - 1))]);
  }
  return out;
}

export function parseDelimited(text, previous = { type: 'bar', data: { labels: [], datasets: [] } }) {
  const lines = String(text || '').trim().split(/\r?\n/).filter(Boolean);
  const delimiter = lines[0]?.includes('\t') ? '\t' : ',';
  const rows = lines.map((r) => splitDelimitedRow(r, delimiter));
  if (rows.length < 2 || rows[0].length < 2) {
    throw new Error('Include a header row and at least one data row.');
  }
  const body = sampledRows(rows.slice(1));
  const labels = body.map((r) => r[0]);
  const datasets = rows[0].slice(1).map((label, col) => ({
    ...(previous.data?.datasets?.[col] ?? {}),
    label: label || `Series ${col + 1}`,
    data: body.map((r) => {
      const raw = r[col + 1] ?? '';
      const num = Number(String(raw).replace(/[%,$]/g, ''));
      return Number.isFinite(num) ? num : null;
    }),
  }));
  return {
    config: { ...previous, data: { ...(previous.data ?? {}), labels, datasets } },
    total: rows.length - 1,
  };
}

export function parseJsonData(text, previous = { type: 'bar', data: { labels: [], datasets: [] } }) {
  const parsed = JSON.parse(text);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.data?.datasets) {
    const total = Math.max(parsed.data.labels?.length ?? 0, ...parsed.data.datasets.map((d) => d.data?.length ?? 0));
    if (total <= MAX_RENDER_ROWS) return { config: { ...previous, ...parsed }, total };
    const idxs = sampledRows(Array.from({ length: total }, (_, i) => i));
    return {
      config: {
        ...previous, ...parsed,
        data: {
          ...parsed.data,
          labels: idxs.map((i) => parsed.data.labels?.[i] ?? i),
          datasets: parsed.data.datasets.map((d) => ({ ...d, data: idxs.map((i) => d.data?.[i] ?? null) })),
        },
      },
      total,
    };
  }
  if (!Array.isArray(parsed) || !parsed.length || typeof parsed[0] !== 'object') {
    throw new Error('JSON must be a Chart.js config or an array of objects.');
  }
  const keys = Object.keys(parsed[0]);
  if (keys.length < 2) throw new Error('JSON records need one label field and at least one value field.');
  const body = sampledRows(parsed);
  return {
    config: {
      ...previous,
      data: {
        labels: body.map((r) => String(r[keys[0]] ?? '')),
        datasets: keys.slice(1).map((k) => ({ label: k, data: body.map((r) => Number(r[k]) || 0) })),
      },
    },
    total: parsed.length,
  };
}

// ── Automated Review & Templates ─────────────────────────────────────────────

export function recommendations(config) {
  const type = config?.type ?? 'bar';
  const labels = config?.data?.labels ?? [];
  const datasets = config?.data?.datasets ?? [];
  const notes = [];
  if (!datasets.length) notes.push({ tone: 'warning', text: 'Add at least one dataset before presenting this chart.' });
  if (labels.length > 1000) notes.push({ tone: 'tip', text: `This chart contains ${labels.length.toLocaleString()} points. Consider summarizing or filtering for clarity.` });
  if (['pie', 'doughnut'].includes(type) && labels.length > 7) notes.push({ tone: 'warning', text: 'More than seven slices are hard to compare. A sorted bar chart will read better.' });
  if (datasets.length === 1 && config?.options?.plugins?.legend?.display !== false && !['pie', 'doughnut', 'polarArea'].includes(type)) {
    notes.push({ tone: 'tip', text: 'A legend usually adds little value for a single-series chart.' });
  }
  if (datasets.some((d) => Array.isArray(d.data) && labels.length && d.data.length !== labels.length)) {
    notes.push({ tone: 'warning', text: 'Some datasets do not have the same number of values as labels.' });
  }
  if (config?.options?.scales?.y?.min && config.options.scales.y.min !== 0) {
    notes.push({ tone: 'warning', text: 'The Y-axis is truncated. Make sure that is intentional.' });
  }
  if (!config?.options?.plugins?.title?.text) {
    notes.push({ tone: 'tip', text: 'Add a concise chart title to explain the takeaway.' });
  }
  if (!notes.length) {
    notes.push({ tone: 'tip', text: 'The chart structure looks clear. Verify units and labels before exporting.' });
  }
  return notes;
}

export function applyTemplate(config, type, optionsPatch = {}) {
  const datasets = (config?.data?.datasets ?? []).map((d) => {
    const clean = { ...d };
    for (const k of ['backgroundColor', 'borderColor', 'borderWidth', 'borderRadius', 'tension', 'fill', 'pointRadius']) {
      delete clean[k];
    }
    return clean;
  });
  return {
    ...config,
    type,
    data: { ...(config?.data ?? {}), datasets },
    options: { ...(config?.options ?? {}), ...optionsPatch },
  };
}

export function describeChart(config) {
  const labels = config?.data?.labels ?? [];
  const datasets = config?.data?.datasets ?? [];
  return {
    type: config?.type ?? 'bar',
    title: config?.options?.plugins?.title?.text || '',
    label_count: labels.length,
    labels: labels.slice(0, 50),
    datasets: datasets.map((d, i) => ({
      index: i,
      label: d.label || `Series ${i + 1}`,
      count: Array.isArray(d.data) ? d.data.length : 0,
    })),
    review: recommendations(config),
  };
}

const api = {
  CHART_TYPES, RADIAL_TYPES, CARTESIAN_TYPES, SUPPORTED_TYPES, CHART_PALETTE, PALETTES,
  STARTER_CHARTS, MAX_RENDER_ROWS, validateChartConfig, parseChartConfig, hasChartData,
  normalizeChartConfig, configToDelimited, parseDelimited, parseJsonData,
  recommendations, applyTemplate, describeChart,
};
globalThis.ChartsRuntime = api;
export default api;
