/**
 * Chart data and SVG rendering from workbook ranges. Pure: no DOM.
 */

const Formula = () => globalThis.SheetsFormula;

export function parseRangeA1(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const parts = raw.split('!');
  const sheet = parts.length > 1 ? parts[0].replace(/^'|'$/g, '').replaceAll("''", "'") : null;
  const a1 = parts.length > 1 ? parts[1] : parts[0];
  const bits = a1.split(':');
  const a = Formula().parseA1(bits[0]);
  const b = Formula().parseA1(bits[1] || bits[0]);
  if (!a || !b) return null;
  return {
    sheet,
    c0: Math.min(a.col, b.col),
    r0: Math.min(a.row, b.row),
    c1: Math.max(a.col, b.col),
    r1: Math.max(a.row, b.row),
  };
}

function valuesIn(state, rangeText, sheetHint) {
  const spec = parseRangeA1(rangeText);
  if (!spec) return [];
  const sheet = state.sheet(spec.sheet || sheetHint) || state.active();
  const out = [];
  for (let r = spec.r0; r <= spec.r1; r++) {
    for (let c = spec.c0; c <= spec.c1; c++) {
      const cell = state.get(c, r, sheet.id);
      out.push(cell?.t === 'n' ? Number(cell.v) : cell?.v);
    }
  }
  return out;
}

export function chartModel(state, chart) {
  const sheet = state.sheet(chart.sheet) || state.active();
  const categories = valuesIn(state, chart.categories, sheet.id).map((v, i) =>
    v == null || v === '' ? String(i + 1) : String(v),
  );
  const series = (chart.series || []).map((s, i) => ({
    name: s.name || `Series ${i + 1}`,
    values: valuesIn(state, s.range, sheet.id).map((v) => {
      const n = typeof v === 'number' ? v : Number(v);
      return Number.isFinite(n) ? n : 0;
    }),
  }));
  const n = Math.max(categories.length, ...series.map((s) => s.values.length), 0);
  const cats = Array.from({ length: n }, (_, i) => categories[i] || String(i + 1));
  for (const s of series) while (s.values.length < n) s.values.push(0);
  const all = series.flatMap((s) => s.values);
  const max = Math.max(0, ...all);
  const min = Math.min(0, ...all);
  return {
    id: chart.id,
    type: chart.type === 'line' ? 'line' : 'bar',
    title: chart.title || '',
    xLabel: chart.xLabel || '',
    yLabel: chart.yLabel || '',
    categories: cats,
    series,
    min,
    max: max === min ? max + 1 : max,
  };
}

export function chartDescription(model) {
  const series = (model.series || [])
    .map((s) => `${s.name}: ${s.values.join(', ')}`)
    .join('; ');
  return `${model.type} chart${model.title ? ` ${model.title}` : ''}. Categories ${model.categories.join(', ')}. ${series}`;
}

export function renderChartSvg(model, { width = 640, height = 360 } = {}) {
  const pad = { l: 56, r: 20, t: 36, b: 56 };
  const w = width - pad.l - pad.r;
  const h = height - pad.t - pad.b;
  const span = model.max - model.min || 1;
  const yOf = (v) => pad.t + h - ((v - model.min) / span) * h;
  const n = Math.max(1, model.categories.length);
  const palette = ['#2563eb', '#16a34a', '#dc2626', '#d97706', '#7c3aed', '#0891b2'];
  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(
      chartDescription(model),
    )}">`,
  );
  parts.push(`<rect width="100%" height="100%" fill="#fff"/>`);
  if (model.title) {
    parts.push(
      `<text x="${width / 2}" y="22" text-anchor="middle" font-size="16" font-family="system-ui,sans-serif" fill="#111">${escapeXml(model.title)}</text>`,
    );
  }
  parts.push(
    `<line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + h}" stroke="#444"/>`,
    `<line x1="${pad.l}" y1="${yOf(0)}" x2="${pad.l + w}" y2="${yOf(0)}" stroke="#444"/>`,
  );
  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const v = model.min + (span * i) / ticks;
    const y = yOf(v);
    parts.push(
      `<line x1="${pad.l}" y1="${y}" x2="${pad.l + w}" y2="${y}" stroke="#eee"/>`,
      `<text x="${pad.l - 8}" y="${y + 4}" text-anchor="end" font-size="11" font-family="system-ui,sans-serif" fill="#444">${formatTick(v)}</text>`,
    );
  }
  model.categories.forEach((cat, i) => {
    const x = pad.l + ((i + 0.5) / n) * w;
    parts.push(
      `<text x="${x}" y="${pad.t + h + 18}" text-anchor="middle" font-size="11" font-family="system-ui,sans-serif" fill="#333">${escapeXml(cat)}</text>`,
    );
  });
  if (model.xLabel) {
    parts.push(
      `<text x="${pad.l + w / 2}" y="${height - 12}" text-anchor="middle" font-size="12" font-family="system-ui,sans-serif" fill="#222">${escapeXml(model.xLabel)}</text>`,
    );
  }
  if (model.yLabel) {
    parts.push(
      `<text transform="translate(16 ${pad.t + h / 2}) rotate(-90)" text-anchor="middle" font-size="12" font-family="system-ui,sans-serif" fill="#222">${escapeXml(model.yLabel)}</text>`,
    );
  }
  if (model.type === 'bar') {
    const group = w / n;
    const barW = Math.max(4, (group * 0.7) / Math.max(1, model.series.length));
    model.series.forEach((s, si) => {
      const color = palette[si % palette.length];
      s.values.forEach((v, i) => {
        const x = pad.l + i * group + group * 0.15 + si * barW;
        const y1 = yOf(v);
        const y0 = yOf(0);
        const y = Math.min(y0, y1);
        const bh = Math.max(1, Math.abs(y1 - y0));
        parts.push(`<rect x="${x}" y="${y}" width="${barW - 2}" height="${bh}" fill="${color}"/>`);
      });
    });
  } else {
    model.series.forEach((s, si) => {
      const color = palette[si % palette.length];
      const d = s.values
        .map((v, i) => {
          const x = pad.l + ((i + 0.5) / n) * w;
          return `${i ? 'L' : 'M'}${x},${yOf(v)}`;
        })
        .join(' ');
      parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="2"/>`);
      s.values.forEach((v, i) => {
        const x = pad.l + ((i + 0.5) / n) * w;
        parts.push(`<circle cx="${x}" cy="${yOf(v)}" r="3" fill="${color}"/>`);
      });
    });
  }
  model.series.forEach((s, si) => {
    const x = pad.l + si * 110;
    const y = pad.t - 8;
    parts.push(
      `<rect x="${x}" y="${y - 8}" width="10" height="10" fill="${palette[si % palette.length]}"/>`,
      `<text x="${x + 14}" y="${y}" font-size="11" font-family="system-ui,sans-serif" fill="#222">${escapeXml(s.name)}</text>`,
    );
  });
  parts.push('</svg>');
  return parts.join('');
}

function formatTick(v) {
  if (Math.abs(v) >= 1000) return String(Math.round(v));
  return String(Math.round(v * 100) / 100);
}

function escapeXml(s) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

const api = { parseRangeA1, chartModel, chartDescription, renderChartSvg };
globalThis.SheetsCharts = api;
export default api;
