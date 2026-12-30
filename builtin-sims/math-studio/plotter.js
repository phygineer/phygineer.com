// HiDPI Canvas renderers for all Math Studio visualizations (theme-aware).
import { compileFunction, fmtNum } from './engine/utils.js';

const PALETTE = ['#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea580c', '#0891b2'];

function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const dark = document.documentElement.dataset.theme === 'dark' ||
    (document.documentElement.dataset.theme !== 'light' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  return {
    bg: cs.getPropertyValue('--surface').trim() || (dark ? '#17191d' : '#ffffff'),
    grid: dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
    axis: dark ? 'rgba(255,255,255,0.45)' : 'rgba(15,23,42,0.48)',
    text: cs.getPropertyValue('--ink').trim() || (dark ? '#e5e7eb' : '#1e293b'),
    muted: cs.getPropertyValue('--ink-2').trim() || (dark ? '#9ca3af' : '#64748b'),
    accent: cs.getPropertyValue('--accent').trim() || '#2563eb',
    fill: dark ? 'rgba(59,130,246,0.22)' : 'rgba(37,99,235,0.16)',
    fillAlt: dark ? 'rgba(22,163,74,0.22)' : 'rgba(22,163,74,0.16)',
    shapeFill: dark ? 'rgba(59,130,246,0.22)' : '#dbeafe',
    shapeStroke: dark ? '#60a5fa' : '#1d4ed8',
  };
}

function setupCanvas(canvas, w = 640, h = 380) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const cw = Math.max(280, Math.round(rect.width || w));
  const ch = Math.max(200, Math.round(rect.height || h));
  canvas.width = cw * dpr;
  canvas.height = ch * dpr;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const colors = themeColors();
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, cw, ch);
  ctx.font = '12px Inter, system-ui, sans-serif';
  return { ctx, w: cw, h: ch, colors };
}

function niceStep(range, targetTicks = 6) {
  if (range <= 0 || !Number.isFinite(range)) return 1;
  const rough = range / targetTicks;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  if (norm < 1.5) return mag;
  if (norm < 3) return 2 * mag;
  if (norm < 7) return 5 * mag;
  return 10 * mag;
}

function drawAxes(ctx, pad, w, h, xMin, xMax, yMin, yMax, colors, { xLabel = '', yLabel = '' } = {}) {
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  const toX = (x) => pad.l + ((x - xMin) / (xMax - xMin)) * pw;
  const toY = (y) => pad.t + ph - ((y - yMin) / (yMax - yMin)) * ph;

  // Grid
  const xStep = niceStep(xMax - xMin, 7);
  const yStep = niceStep(yMax - yMin, 6);
  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1;
  ctx.fillStyle = colors.muted;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  const x0 = Math.ceil(xMin / xStep) * xStep;
  for (let x = x0; x <= xMax + xStep * 1e-6; x += xStep) {
    const px = toX(x);
    ctx.beginPath(); ctx.moveTo(px, pad.t); ctx.lineTo(px, pad.t + ph); ctx.stroke();
    ctx.fillText(fmtNum(x, 3), px, pad.t + ph + 6);
  }

  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const y0 = Math.ceil(yMin / yStep) * yStep;
  for (let y = y0; y <= yMax + yStep * 1e-6; y += yStep) {
    const py = toY(y);
    ctx.beginPath(); ctx.moveTo(pad.l, py); ctx.lineTo(pad.l + pw, py); ctx.stroke();
    ctx.fillText(fmtNum(y, 3), pad.l - 7, py);
  }

  // Zero axes
  ctx.strokeStyle = colors.axis;
  ctx.lineWidth = 1.4;
  if (xMin <= 0 && xMax >= 0) {
    const zx = toX(0);
    ctx.beginPath(); ctx.moveTo(zx, pad.t); ctx.lineTo(zx, pad.t + ph); ctx.stroke();
  }
  if (yMin <= 0 && yMax >= 0) {
    const zy = toY(0);
    ctx.beginPath(); ctx.moveTo(pad.l, zy); ctx.lineTo(pad.l + pw, zy); ctx.stroke();
  }

  // Border
  ctx.strokeStyle = colors.grid;
  ctx.strokeRect(pad.l, pad.t, pw, ph);

  if (xLabel) {
    ctx.fillStyle = colors.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(xLabel, pad.l + pw / 2, h - 4);
  }
  if (yLabel) {
    ctx.save();
    ctx.fillStyle = colors.muted;
    ctx.translate(14, pad.t + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();
  }

  return { toX, toY, pw, ph };
}

function sampleCurve(fn, xMin, xMax, count = 600) {
  const pts = [];
  for (let i = 0; i <= count; i++) {
    const x = xMin + ((xMax - xMin) * i) / count;
    const y = fn(x);
    pts.push([x, Number.isFinite(y) && Math.abs(y) < 1e6 ? y : NaN]);
  }
  return pts;
}

function computeYRange(allPts, fallback = [-5, 5]) {
  const ys = [];
  for (const pts of allPts) {
    for (const [, y] of pts) {
      if (Number.isFinite(y)) ys.push(y);
    }
  }
  if (!ys.length) return fallback;
  ys.sort((a, b) => a - b);
  // Trim extreme asymptote tails (2%..98%)
  const lo = ys[Math.floor(ys.length * 0.02)];
  const hi = ys[Math.min(ys.length - 1, Math.ceil(ys.length * 0.98))];
  let yMin = lo, yMax = hi;
  if (Math.abs(yMax - yMin) < 1e-6) { yMin -= 2; yMax += 2; }
  const margin = (yMax - yMin) * 0.14;
  return [yMin - margin, yMax + margin];
}

function drawCurve(ctx, pts, toX, toY, color, { dashed = false, lineWidth = 2.2, yMin, yMax } = {}) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  if (dashed) ctx.setLineDash([6, 4]);
  const span = yMax - yMin;
  ctx.beginPath();
  let pen = false;
  let prevY = NaN;
  for (const [x, y] of pts) {
    if (!Number.isFinite(y) || y < yMin - span * 2 || y > yMax + span * 2) {
      pen = false; prevY = NaN; continue;
    }
    if (pen && Math.abs(y - prevY) > span * 1.2) {
      pen = false;
    }
    const px = toX(x), py = toY(y);
    if (!pen) { ctx.moveTo(px, py); pen = true; }
    else ctx.lineTo(px, py);
    prevY = y;
  }
  ctx.stroke();
  ctx.restore();
}

function drawLegend(ctx, items, x, y, colors) {
  ctx.save();
  ctx.font = '12px Inter, system-ui, sans-serif';
  let curY = y;
  for (const item of items) {
    ctx.strokeStyle = item.color;
    ctx.lineWidth = 2.4;
    if (item.dashed) ctx.setLineDash([5, 3]); else ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(x, curY + 6); ctx.lineTo(x + 18, curY + 6); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = colors.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.label, x + 24, curY + 6);
    curY += 18;
  }
  ctx.restore();
}

// ── 1. Function / Calculus / Polynomial Plotter ──────────────────────────────

export function renderFunctionPlot(canvas, spec) {
  const { ctx, w, h, colors } = setupCanvas(canvas);
  const pad = { l: 52, r: 20, t: 22, b: 38 };
  const variable = spec.variable || 'x';

  let xMin = spec.x_min ?? -10;
  let xMax = spec.x_max ?? 10;
  const curves = [];

  if (spec.kind === 'integral') {
    const span = Math.max(2, (spec.b - spec.a) * 0.6);
    xMin = spec.a - span; xMax = spec.b + span;
    curves.push({ label: `f(${variable})`, fn: compileFunction(spec.expr, variable), color: PALETTE[0] });
  } else if (spec.kind === 'tangent') {
    xMin = spec.a - 5; xMax = spec.a + 5;
    curves.push({ label: `f(${variable})`, fn: compileFunction(spec.expr, variable), color: PALETTE[0] });
    curves.push({ label: 'Tangent', fn: compileFunction(spec.tangent_expr, variable), color: PALETTE[1], dashed: true });
  } else if (spec.kind === 'area_between') {
    const span = Math.max(1.5, (spec.b - spec.a) * 0.5);
    xMin = spec.a - span; xMax = spec.b + span;
    curves.push({ label: `f(${variable})`, fn: compileFunction(spec.f_expr, variable), color: PALETTE[0] });
    curves.push({ label: `g(${variable})`, fn: compileFunction(spec.g_expr, variable), color: PALETTE[1] });
  } else if (spec.kind === 'taylor') {
    xMin = spec.a - 5; xMax = spec.a + 5;
    curves.push({ label: `f(${variable})`, fn: compileFunction(spec.expr, variable), color: PALETTE[0] });
    curves.push({ label: `Taylor P_${spec.order}`, fn: compileFunction(spec.approx_expr, variable), color: PALETTE[1], dashed: true });
  } else if (spec.kind === 'polynomial') {
    const xs = [...(spec.roots || [])];
    if (spec.vertex) xs.push(spec.vertex[0]);
    if (xs.length) {
      const lo = Math.min(...xs), hi = Math.max(...xs);
      const padX = Math.max(3, (hi - lo) * 0.6);
      xMin = lo - padX; xMax = hi + padX;
    }
    curves.push({ label: `p(${variable})`, fn: compileFunction(spec.expr, variable), color: PALETTE[0] });
  } else {
    (spec.functions || []).forEach((f, idx) => {
      curves.push({
        label: f.label || f.expr,
        fn: compileFunction(f.expr, variable),
        color: PALETTE[idx % PALETTE.length],
      });
    });
  }

  const sampled = curves.map((c) => sampleCurve(c.fn, xMin, xMax, 600));
  const [yMin, yMax] = computeYRange(sampled);
  const { toX, toY, pw, ph } = drawAxes(ctx, pad, w, h, xMin, xMax, yMin, yMax, colors, { xLabel: variable });

  // Clip to plot area
  ctx.save();
  ctx.beginPath();
  ctx.rect(pad.l, pad.t, pw, ph);
  ctx.clip();

  // Shading for integral
  if (spec.kind === 'integral') {
    const fn = curves[0].fn;
    const steps = 200;
    ctx.fillStyle = colors.fill;
    ctx.beginPath();
    ctx.moveTo(toX(spec.a), toY(0));
    for (let i = 0; i <= steps; i++) {
      const x = spec.a + ((spec.b - spec.a) * i) / steps;
      const y = fn(x);
      if (Number.isFinite(y)) ctx.lineTo(toX(x), toY(y));
    }
    ctx.lineTo(toX(spec.b), toY(0));
    ctx.closePath();
    ctx.fill();
  }

  // Shading for area between curves
  if (spec.kind === 'area_between') {
    const fFn = curves[0].fn, gFn = curves[1].fn;
    const steps = 200;
    ctx.fillStyle = colors.fill;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const x = spec.a + ((spec.b - spec.a) * i) / steps;
      const y = fFn(x);
      if (i === 0) ctx.moveTo(toX(x), toY(y)); else ctx.lineTo(toX(x), toY(y));
    }
    for (let i = steps; i >= 0; i--) {
      const x = spec.a + ((spec.b - spec.a) * i) / steps;
      ctx.lineTo(toX(x), toY(gFn(x)));
    }
    ctx.closePath();
    ctx.fill();
  }

  // Draw curves
  curves.forEach((c, idx) => drawCurve(ctx, sampled[idx], toX, toY, c.color, { dashed: c.dashed, yMin, yMax }));

  // Roots
  for (const r of (spec.roots || [])) {
    if (r >= xMin && r <= xMax) {
      ctx.fillStyle = PALETTE[1];
      ctx.beginPath(); ctx.arc(toX(r), toY(0), 4.5, 0, Math.PI * 2); ctx.fill();
    }
  }

  // Tangent point
  if (spec.kind === 'tangent' && Number.isFinite(spec.y0)) {
    ctx.fillStyle = PALETTE[2];
    ctx.beginPath(); ctx.arc(toX(spec.a), toY(spec.y0), 5, 0, Math.PI * 2); ctx.fill();
  }

  // Polynomial vertex
  if (spec.kind === 'polynomial' && spec.vertex) {
    const [vx, vy] = spec.vertex;
    ctx.fillStyle = PALETTE[2];
    ctx.beginPath(); ctx.arc(toX(vx), toY(vy), 5, 0, Math.PI * 2); ctx.fill();
  }

  ctx.restore();

  if (curves.length) drawLegend(ctx, curves, pad.l + 10, pad.t + 8, colors);
}

// ── 2. Geometry Diagrams (20 shapes) ─────────────────────────────────────────

export function renderGeometry(canvas, draw) {
  const { ctx, w, h, colors } = setupCanvas(canvas, 560, 340);
  const cx = w / 2, cy = h / 2;
  const maxR = Math.min(w, h) * 0.34;
  ctx.strokeStyle = colors.shapeStroke;
  ctx.fillStyle = colors.shapeFill;
  ctx.lineWidth = 2;

  const label = (txt, x, y, align = 'center') => {
    ctx.save();
    ctx.fillStyle = colors.text;
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, x, y);
    ctx.restore();
  };

  const dashedLine = (x1, y1, x2, y2) => {
    ctx.save();
    ctx.strokeStyle = colors.muted;
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.restore();
  };

  const k = draw.kind;
  if (k === 'rectangle') {
    const aspect = Math.max(0.35, Math.min(2.6, draw.width / draw.height));
    const rw = aspect >= 1 ? maxR * 1.9 : maxR * 1.9 * aspect;
    const rh = aspect >= 1 ? (maxR * 1.9) / aspect : maxR * 1.9;
    ctx.fillRect(cx - rw / 2, cy - rh / 2, rw, rh);
    ctx.strokeRect(cx - rw / 2, cy - rh / 2, rw, rh);
    label(`w = ${fmtNum(draw.width)}`, cx, cy + rh / 2 + 16);
    label(`h = ${fmtNum(draw.height)}`, cx + rw / 2 + 10, cy, 'left');
  } else if (k === 'triangle') {
    const bw = maxR * 1.9, bh = maxR * 1.5;
    const x1 = cx - bw / 2, y1 = cy + bh / 2;
    const x2 = cx + bw / 2, y2 = y1;
    const x3 = cx - bw * 0.1, y3 = cy - bh / 2;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.closePath();
    ctx.fill(); ctx.stroke();
    dashedLine(x3, y3, x3, y1);
    label(`b = ${fmtNum(draw.base)}`, cx, y1 + 16);
    label(`h = ${fmtNum(draw.height)}`, x3 + 8, cy, 'left');
  } else if (k === 'circle') {
    ctx.beginPath(); ctx.arc(cx, cy, maxR, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    dashedLine(cx, cy, cx + maxR, cy);
    ctx.fillStyle = colors.shapeStroke;
    ctx.beginPath(); ctx.arc(cx, cy, 3, 0, Math.PI * 2); ctx.fill();
    label(`r = ${fmtNum(draw.radius)}`, cx + maxR / 2, cy - 12);
  } else if (k === 'parallelogram') {
    const bw = maxR * 1.6, bh = maxR * 1.2, sk = maxR * 0.45;
    const pts = [[cx - bw / 2 - sk / 2, cy + bh / 2], [cx + bw / 2 - sk / 2, cy + bh / 2], [cx + bw / 2 + sk / 2, cy - bh / 2], [cx - bw / 2 + sk / 2, cy - bh / 2]];
    ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
    ctx.fill(); ctx.stroke();
    dashedLine(pts[3][0], pts[3][1], pts[3][0], pts[0][1]);
    label(`b = ${fmtNum(draw.base)}`, cx - sk / 2, pts[0][1] + 16);
    label(`h = ${fmtNum(draw.height)}`, pts[3][0] + 8, cy, 'left');
  } else if (k === 'trapezoid') {
    const maxS = Math.max(draw.a, draw.b);
    const aw = (draw.a / maxS) * maxR * 1.9, bw = (draw.b / maxS) * maxR * 1.9, bh = maxR * 1.3;
    ctx.beginPath();
    ctx.moveTo(cx - bw / 2, cy + bh / 2); ctx.lineTo(cx + bw / 2, cy + bh / 2);
    ctx.lineTo(cx + aw / 2, cy - bh / 2); ctx.lineTo(cx - aw / 2, cy - bh / 2);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    dashedLine(cx - aw / 2, cy - bh / 2, cx - aw / 2, cy + bh / 2);
    label(`a = ${fmtNum(draw.a)}`, cx, cy - bh / 2 - 14);
    label(`b = ${fmtNum(draw.b)}`, cx, cy + bh / 2 + 16);
    label(`h = ${fmtNum(draw.height)}`, cx - aw / 2 + 8, cy, 'left');
  } else if (k === 'regular_polygon') {
    const n = Math.min(24, draw.n);
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      const x = cx + maxR * Math.cos(ang), y = cy + maxR * Math.sin(ang);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
    label(`n = ${draw.n}, s = ${fmtNum(draw.side)}`, cx, cy + maxR + 18);
  } else if (k === 'rhombus') {
    const m = Math.max(draw.p, draw.q);
    const rx = (draw.p / m) * maxR * 1.1, ry = (draw.q / m) * maxR * 1.1;
    ctx.beginPath();
    ctx.moveTo(cx, cy - ry); ctx.lineTo(cx + rx, cy); ctx.lineTo(cx, cy + ry); ctx.lineTo(cx - rx, cy);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    dashedLine(cx - rx, cy, cx + rx, cy); dashedLine(cx, cy - ry, cx, cy + ry);
    label(`p = ${fmtNum(draw.p)}`, cx + rx * 0.45, cy - 12);
    label(`q = ${fmtNum(draw.q)}`, cx + 10, cy + ry * 0.45, 'left');
  } else if (k === 'ellipse') {
    const m = Math.max(draw.a, draw.b);
    const rx = (draw.a / m) * maxR * 1.2, ry = (draw.b / m) * maxR * 1.2;
    ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    dashedLine(cx, cy, cx + rx, cy); dashedLine(cx, cy, cx, cy - ry);
    label(`a = ${fmtNum(draw.a)}`, cx + rx / 2, cy + 14);
    label(`b = ${fmtNum(draw.b)}`, cx + 8, cy - ry / 2, 'left');
  } else if (k === 'sector') {
    const rad = (draw.angle_deg * Math.PI) / 180;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, maxR, -rad, 0); ctx.closePath();
    ctx.fill(); ctx.stroke();
    label(`r = ${fmtNum(draw.radius)}`, cx + maxR / 2, cy + 16);
    label(`${fmtNum(draw.angle_deg)}°`, cx + maxR * 0.35, cy - maxR * 0.2);
  } else if (k === 'annulus') {
    const rIn = (draw.inner_radius / draw.outer_radius) * maxR;
    ctx.beginPath(); ctx.arc(cx, cy, maxR, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = colors.bg;
    ctx.beginPath(); ctx.arc(cx, cy, rIn, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    dashedLine(cx, cy, cx + maxR, cy);
    label(`R = ${fmtNum(draw.outer_radius)}, r = ${fmtNum(draw.inner_radius)}`, cx, cy + maxR + 18);
  } else if (k === 'cuboid') {
    const m = Math.max(draw.length, draw.width, draw.height);
    const l = (draw.length / m) * maxR * 1.5;
    const ht = (draw.height / m) * maxR * 1.3;
    const dx = (draw.width / m) * maxR * 0.55, dy = -dx * 0.55;
    const x0 = cx - l / 2 - dx / 2, y0 = cy - ht / 2 - dy / 2;
    ctx.fillRect(x0, y0, l, ht); ctx.strokeRect(x0, y0, l, ht);
    ctx.beginPath();
    ctx.moveTo(x0, y0); ctx.lineTo(x0 + dx, y0 + dy); ctx.lineTo(x0 + l + dx, y0 + dy); ctx.lineTo(x0 + l, y0); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x0 + l, y0); ctx.lineTo(x0 + l + dx, y0 + dy); ctx.lineTo(x0 + l + dx, y0 + ht + dy); ctx.lineTo(x0 + l, y0 + ht); ctx.closePath();
    ctx.fill(); ctx.stroke();
    dashedLine(x0 + dx, y0 + dy, x0 + dx, y0 + ht + dy);
    dashedLine(x0, y0 + ht, x0 + dx, y0 + ht + dy);
    dashedLine(x0 + dx, y0 + ht + dy, x0 + l + dx, y0 + ht + dy);
    label(`l=${fmtNum(draw.length)}  w=${fmtNum(draw.width)}  h=${fmtNum(draw.height)}`, cx, y0 + ht + 20);
  } else if (k === 'sphere') {
    ctx.beginPath(); ctx.arc(cx, cy, maxR, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.save(); ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.ellipse(cx, cy, maxR, maxR * 0.32, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    dashedLine(cx, cy, cx + maxR, cy);
    label(`r = ${fmtNum(draw.radius)}`, cx + maxR / 2, cy - 14);
  } else if (k === 'cylinder') {
    const rx = maxR * 0.72, ry = rx * 0.32, ht = maxR * 1.45;
    ctx.fillRect(cx - rx, cy - ht / 2, rx * 2, ht);
    ctx.beginPath(); ctx.ellipse(cx, cy + ht / 2, rx, ry, 0, 0, Math.PI); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx, cy - ht / 2, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - rx, cy - ht / 2); ctx.lineTo(cx - rx, cy + ht / 2); ctx.moveTo(cx + rx, cy - ht / 2); ctx.lineTo(cx + rx, cy + ht / 2); ctx.stroke();
    label(`r = ${fmtNum(draw.radius)}`, cx, cy - ht / 2 - ry - 12);
    label(`h = ${fmtNum(draw.height)}`, cx + rx + 10, cy, 'left');
  } else if (k === 'cone') {
    const rx = maxR * 0.8, ry = rx * 0.3, ht = maxR * 1.5;
    ctx.beginPath(); ctx.moveTo(cx, cy - ht / 2); ctx.lineTo(cx - rx, cy + ht / 2); ctx.lineTo(cx + rx, cy + ht / 2); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx, cy + ht / 2, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    dashedLine(cx, cy - ht / 2, cx, cy + ht / 2);
    label(`r = ${fmtNum(draw.radius)}`, cx + rx / 2, cy + ht / 2 + ry + 14);
    label(`h = ${fmtNum(draw.height)}`, cx + 8, cy, 'left');
  } else if (k === 'pyramid') {
    const bw = maxR * 1.4, bh = maxR * 0.45, ht = maxR * 1.45;
    const apex = [cx, cy - ht / 2];
    const p1 = [cx - bw / 2, cy + ht / 2], p2 = [cx + bw * 0.3, cy + ht / 2], p3 = [cx + bw / 2, cy + ht / 2 - bh], p4 = [cx - bw * 0.3, cy + ht / 2 - bh];
    ctx.beginPath(); ctx.moveTo(...apex); ctx.lineTo(...p1); ctx.lineTo(...p2); ctx.lineTo(...p3); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(...apex); ctx.lineTo(...p2); ctx.stroke();
    dashedLine(...apex, ...p4); dashedLine(...p1, ...p4); dashedLine(...p4, ...p3);
    label(`b = ${fmtNum(draw.base_side)}, h = ${fmtNum(draw.height)}`, cx, cy + ht / 2 + 18);
  } else if (k === 'triangular_prism') {
    const bw = maxR * 1.1, ht = maxR * 0.9, dx = maxR * 0.85, dy = -maxR * 0.45;
    const a = [cx - bw, cy + ht / 2], b = [cx, cy + ht / 2], c = [cx - bw / 2, cy - ht / 2];
    const a2 = [a[0] + dx, a[1] + dy], b2 = [b[0] + dx, b[1] + dy], c2 = [c[0] + dx, c[1] + dy];
    ctx.beginPath(); ctx.moveTo(...b); ctx.lineTo(...c); ctx.lineTo(...c2); ctx.lineTo(...b2); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.lineTo(...c); ctx.closePath(); ctx.fill(); ctx.stroke();
    dashedLine(...a, ...a2); dashedLine(...a2, ...b2); dashedLine(...a2, ...c2);
    label(`b=${fmtNum(draw.base)}  h=${fmtNum(draw.height_tri)}  ℓ=${fmtNum(draw.length)}`, cx, cy + ht / 2 + 18);
  } else if (k === 'hemisphere') {
    ctx.beginPath(); ctx.arc(cx, cy + maxR * 0.25, maxR, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx, cy + maxR * 0.25, maxR, maxR * 0.28, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    dashedLine(cx, cy + maxR * 0.25, cx + maxR, cy + maxR * 0.25);
    label(`r = ${fmtNum(draw.radius)}`, cx + maxR / 2, cy + maxR * 0.25 - 14);
  } else if (k === 'tetrahedron') {
    const a = [cx, cy - maxR], b = [cx - maxR * 0.9, cy + maxR * 0.65], c = [cx + maxR * 0.35, cy + maxR * 0.8], d = [cx + maxR * 0.9, cy + maxR * 0.2];
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.lineTo(...c); ctx.lineTo(...d); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...c); ctx.stroke();
    dashedLine(...b, ...d);
    label(`e = ${fmtNum(draw.edge)}`, cx, cy + maxR + 14);
  }
}

// ── 3. Statistics Renderers ──────────────────────────────────────────────────

export function renderHistogram(canvas, data) {
  const { ctx, w, h, colors } = setupCanvas(canvas, 560, 260);
  const pad = { l: 46, r: 18, t: 18, b: 34 };
  const min = Math.min(...data), max = Math.max(...data);
  const bins = Math.min(20, Math.max(5, Math.ceil(Math.sqrt(data.length))));
  const span = max === min ? 1 : max - min;
  const binW = span / bins;
  const counts = new Array(bins).fill(0);
  for (const v of data) {
    const idx = Math.min(bins - 1, Math.floor((v - min) / binW));
    counts[idx]++;
  }
  const maxC = Math.max(...counts, 1);
  const { toX, toY } = drawAxes(ctx, pad, w, h, min, min + span, 0, maxC * 1.15, colors, { xLabel: 'Value', yLabel: 'Count' });

  ctx.fillStyle = colors.fill;
  ctx.strokeStyle = PALETTE[0];
  ctx.lineWidth = 1.5;
  for (let i = 0; i < bins; i++) {
    const x1 = toX(min + i * binW), x2 = toX(min + (i + 1) * binW);
    const y1 = toY(counts[i]), y0 = toY(0);
    ctx.fillRect(x1 + 1, y1, Math.max(2, x2 - x1 - 2), y0 - y1);
    ctx.strokeRect(x1 + 1, y1, Math.max(2, x2 - x1 - 2), y0 - y1);
  }
}

export function renderBoxplot(canvas, five) {
  const { ctx, w, h, colors } = setupCanvas(canvas, 560, 120);
  const pad = { l: 46, r: 24, t: 16, b: 30 };
  const span = Math.max(1e-6, five.max - five.min);
  const xMin = five.min - span * 0.1, xMax = five.max + span * 0.1;
  const pw = w - pad.l - pad.r;
  const toX = (x) => pad.l + ((x - xMin) / (xMax - xMin)) * pw;
  const cy = pad.t + (h - pad.t - pad.b) / 2;
  const bh = 32;

  ctx.strokeStyle = PALETTE[0];
  ctx.fillStyle = colors.fill;
  ctx.lineWidth = 2;
  // Whiskers
  ctx.beginPath();
  ctx.moveTo(toX(five.min), cy); ctx.lineTo(toX(five.q1), cy);
  ctx.moveTo(toX(five.q3), cy); ctx.lineTo(toX(five.max), cy);
  ctx.moveTo(toX(five.min), cy - 10); ctx.lineTo(toX(five.min), cy + 10);
  ctx.moveTo(toX(five.max), cy - 10); ctx.lineTo(toX(five.max), cy + 10);
  ctx.stroke();
  // Box
  const bx1 = toX(five.q1), bx2 = toX(five.q3);
  ctx.fillRect(bx1, cy - bh / 2, Math.max(2, bx2 - bx1), bh);
  ctx.strokeRect(bx1, cy - bh / 2, Math.max(2, bx2 - bx1), bh);
  // Median
  ctx.strokeStyle = PALETTE[1];
  ctx.beginPath(); ctx.moveTo(toX(five.median), cy - bh / 2); ctx.lineTo(toX(five.median), cy + bh / 2); ctx.stroke();

  ctx.fillStyle = colors.muted;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const [lbl, val] of [['Min', five.min], ['Q1', five.q1], ['Med', five.median], ['Q3', five.q3], ['Max', five.max]]) {
    ctx.fillText(`${lbl}: ${fmtNum(val, 2)}`, toX(val), cy + bh / 2 + 6);
  }
}

export function renderDistribution(canvas, draw) {
  const { ctx, w, h, colors } = setupCanvas(canvas);
  const pad = { l: 54, r: 20, t: 20, b: 36 };

  if (draw.kind === 'normal') {
    const { mu, sigma, x } = draw;
    const xMin = mu - 4 * sigma, xMax = mu + 4 * sigma;
    const pdf = (v) => Math.exp(-0.5 * ((v - mu) / sigma) ** 2) / (sigma * Math.sqrt(2 * Math.PI));
    const yMax = pdf(mu) * 1.18;
    const { toX, toY } = drawAxes(ctx, pad, w, h, xMin, xMax, 0, yMax, colors, { xLabel: 'x', yLabel: 'Density' });

    if (x != null && x >= xMin) {
      const hi = Math.min(x, xMax);
      ctx.fillStyle = colors.fill;
      ctx.beginPath();
      ctx.moveTo(toX(xMin), toY(0));
      for (let i = 0; i <= 160; i++) {
        const xi = xMin + ((hi - xMin) * i) / 160;
        ctx.lineTo(toX(xi), toY(pdf(xi)));
      }
      ctx.lineTo(toX(hi), toY(0));
      ctx.closePath(); ctx.fill();
    }

    const pts = sampleCurve(pdf, xMin, xMax, 400);
    drawCurve(ctx, pts, toX, toY, PALETTE[0], { yMin: 0, yMax });
  } else if (draw.kind === 'discrete') {
    const bars = draw.bars || [];
    if (!bars.length) return;
    const xMin = bars[0].k - 0.8, xMax = bars[bars.length - 1].k + 0.8;
    const yMax = Math.max(...bars.map((b) => b.p), 0.05) * 1.18;
    const { toX, toY, pw } = drawAxes(ctx, pad, w, h, xMin, xMax, 0, yMax, colors, { xLabel: 'k', yLabel: 'P(X = k)' });
    const bw = Math.max(4, Math.min(28, (pw / bars.length) * 0.65));
    for (const b of bars) {
      const highlight = draw.x != null && b.k === draw.x;
      ctx.fillStyle = highlight ? PALETTE[1] : PALETTE[0];
      const px = toX(b.k) - bw / 2, py = toY(b.p);
      ctx.fillRect(px, py, bw, toY(0) - py);
    }
  }
}

export function renderRegression(canvas, draw) {
  const { ctx, w, h, colors } = setupCanvas(canvas);
  const pad = { l: 52, r: 20, t: 20, b: 36 };
  const xMin0 = Math.min(...draw.x), xMax0 = Math.max(...draw.x);
  const yMin0 = Math.min(...draw.y), yMax0 = Math.max(...draw.y);
  const xPad = Math.max(1, (xMax0 - xMin0) * 0.15);
  const yPad = Math.max(1, (yMax0 - yMin0) * 0.18);
  const xMin = xMin0 - xPad, xMax = xMax0 + xPad;
  const yMin = yMin0 - yPad, yMax = yMax0 + yPad;
  const { toX, toY } = drawAxes(ctx, pad, w, h, xMin, xMax, yMin, yMax, colors, { xLabel: 'x', yLabel: 'y' });

  // Regression line
  ctx.strokeStyle = PALETTE[1];
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(toX(xMin), toY(draw.slope * xMin + draw.intercept));
  ctx.lineTo(toX(xMax), toY(draw.slope * xMax + draw.intercept));
  ctx.stroke();

  // Points
  ctx.fillStyle = PALETTE[0];
  for (let i = 0; i < draw.x.length; i++) {
    ctx.beginPath(); ctx.arc(toX(draw.x[i]), toY(draw.y[i]), 4.5, 0, Math.PI * 2); ctx.fill();
  }
}

// ── 4. Sequence Stem Plot ────────────────────────────────────────────────────

export function renderSequence(canvas, draw) {
  const { ctx, w, h, colors } = setupCanvas(canvas);
  const pad = { l: 52, r: 20, t: 20, b: 36 };
  const terms = draw.terms || [];
  if (!terms.length) return;
  const yMin0 = Math.min(0, ...terms), yMax0 = Math.max(0, ...terms);
  const padY = Math.max(1, (yMax0 - yMin0) * 0.15);
  const { toX, toY } = drawAxes(ctx, pad, w, h, 0.5, terms.length + 0.5, yMin0 - padY, yMax0 + padY, colors, { xLabel: 'n', yLabel: 'aₙ' });

  ctx.strokeStyle = PALETTE[0];
  ctx.fillStyle = PALETTE[0];
  ctx.lineWidth = 2;
  terms.forEach((v, i) => {
    const px = toX(i + 1), py = toY(v), py0 = toY(0);
    ctx.beginPath(); ctx.moveTo(px, py0); ctx.lineTo(px, py); ctx.stroke();
    ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fill();
  });
}

// ── 5. Trigonometry Renderers ────────────────────────────────────────────────

export function renderUnitCircle(canvas, draw) {
  const { ctx, w, h, colors } = setupCanvas(canvas, 460, 340);
  const cx = w / 2, cy = h / 2;
  const R = Math.min(w, h) * 0.36;
  const rad = (draw.angle_deg * Math.PI) / 180;
  const px = cx + R * Math.cos(rad);
  const py = cy - R * Math.sin(rad);

  // Axes
  ctx.strokeStyle = colors.axis;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(cx - R * 1.25, cy); ctx.lineTo(cx + R * 1.25, cy);
  ctx.moveTo(cx, cy - R * 1.25); ctx.lineTo(cx, cy + R * 1.25);
  ctx.stroke();

  // Circle
  ctx.strokeStyle = colors.muted;
  ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();

  // Angle arc
  ctx.strokeStyle = PALETTE[3];
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.24, 0, -rad, true); ctx.stroke();

  // cos (blue) & sin (green) legs
  ctx.strokeStyle = PALETTE[0]; ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(px, cy); ctx.stroke();
  ctx.strokeStyle = PALETTE[2]; ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.moveTo(px, cy); ctx.lineTo(px, py); ctx.stroke();

  // Radius vector
  ctx.strokeStyle = PALETTE[1]; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(px, py); ctx.stroke();
  ctx.fillStyle = PALETTE[1];
  ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill();

  ctx.fillStyle = colors.text;
  ctx.font = '600 12px Inter, system-ui, sans-serif';
  ctx.textAlign = Math.cos(rad) >= 0 ? 'left' : 'right';
  ctx.fillText(`(${Math.cos(rad).toFixed(3)}, ${Math.sin(rad).toFixed(3)})`, px + (Math.cos(rad) >= 0 ? 10 : -10), py - 8);
}

export function renderTriangle(canvas, draw) {
  const { ctx, w, h, colors } = setupCanvas(canvas, 500, 320);
  const { a, b, c } = draw.sides;
  const { A, B, C } = draw.angles;
  const radA = (A * Math.PI) / 180;
  // Place C at (0,0), B at (c, 0)... wait standard: A at (0,0), B at (c,0), C at (b cos A, b sin A)
  const pA = [0, 0];
  const pB = [c, 0];
  const pC = [b * Math.cos(radA), b * Math.sin(radA)];
  const xs = [pA[0], pB[0], pC[0]], ys = [pA[1], pB[1], pC[1]];
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const pad = 56;
  const scale = Math.min((w - pad * 2) / Math.max(1e-6, maxX - minX), (h - pad * 2) / Math.max(1e-6, maxY - minY));
  const ox = (w - (maxX - minX) * scale) / 2 - minX * scale;
  const oy = h - ((h - (maxY - minY) * scale) / 2) + minY * scale;
  const tx = (p) => [ox + p[0] * scale, oy - p[1] * scale];

  const [Ax, Ay] = tx(pA), [Bx, By] = tx(pB), [Cx, Cy] = tx(pC);
  ctx.fillStyle = colors.shapeFill;
  ctx.strokeStyle = colors.shapeStroke;
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(Ax, Ay); ctx.lineTo(Bx, By); ctx.lineTo(Cx, Cy); ctx.closePath();
  ctx.fill(); ctx.stroke();

  ctx.fillStyle = colors.text;
  ctx.font = '600 12px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`A (${fmtNum(A, 1)}°)`, Ax - 16, Ay + 18);
  ctx.fillText(`B (${fmtNum(B, 1)}°)`, Bx + 16, By + 18);
  ctx.fillText(`C (${fmtNum(C, 1)}°)`, Cx, Cy - 14);
  ctx.fillStyle = colors.muted;
  ctx.fillText(`c = ${fmtNum(c, 2)}`, (Ax + Bx) / 2, Ay + 18);
  ctx.fillText(`b = ${fmtNum(b, 2)}`, (Ax + Cx) / 2 - 22, (Ay + Cy) / 2);
  ctx.fillText(`a = ${fmtNum(a, 2)}`, (Bx + Cx) / 2 + 22, (By + Cy) / 2);
}

// ── 6. Finance Renderers ─────────────────────────────────────────────────────

export function renderFinance(canvas, draw) {
  const { ctx, w, h, colors } = setupCanvas(canvas);
  const pad = { l: 64, r: 20, t: 22, b: 36 };

  if (draw.kind === 'interest') {
    const s = draw.series;
    const xMax = draw.years;
    const yMax = Math.max(...s.map((p) => Math.max(p.simple, p.compound))) * 1.12;
    const { toX, toY } = drawAxes(ctx, pad, w, h, 0, xMax, 0, yMax, colors, { xLabel: 'Years' });
    drawCurve(ctx, s.map((p) => [p.t, p.compound]), toX, toY, PALETTE[0], { yMin: 0, yMax });
    drawCurve(ctx, s.map((p) => [p.t, p.simple]), toX, toY, PALETTE[2], { dashed: true, yMin: 0, yMax });
    drawLegend(ctx, [
      { label: 'Compound', color: PALETTE[0] },
      { label: 'Simple', color: PALETTE[2], dashed: true },
    ], pad.l + 10, pad.t + 8, colors);
  } else if (draw.kind === 'loan') {
    const s = draw.schedule;
    const yMax = Math.max(draw.principal, ...s.map((p) => Math.max(p.balance, p.paidPrincipal + p.paidInterest))) * 1.1;
    const { toX, toY } = drawAxes(ctx, pad, w, h, 0, draw.months, 0, yMax, colors, { xLabel: 'Months' });
    drawCurve(ctx, s.map((p) => [p.month, p.balance]), toX, toY, PALETTE[0], { yMin: 0, yMax });
    drawCurve(ctx, s.map((p) => [p.month, p.paidInterest]), toX, toY, PALETTE[1], { dashed: true, yMin: 0, yMax });
    drawLegend(ctx, [
      { label: 'Remaining balance', color: PALETTE[0] },
      { label: 'Cumulative interest', color: PALETTE[1], dashed: true },
    ], pad.l + 10, pad.t + 8, colors);
  } else if (draw.kind === 'cagr') {
    const s = draw.series;
    const yMax = Math.max(...s.map((p) => p.value)) * 1.15;
    const { toX, toY } = drawAxes(ctx, pad, w, h, 0, draw.years, 0, yMax, colors, { xLabel: 'Years' });
    drawCurve(ctx, s.map((p) => [p.t, p.value]), toX, toY, PALETTE[0], { yMin: 0, yMax });
  } else if (draw.kind === 'annuity') {
    const s = draw.series;
    const yMax = Math.max(...s.map((p) => p.value)) * 1.12;
    const { toX, toY } = drawAxes(ctx, pad, w, h, 0, draw.periods, 0, yMax, colors, { xLabel: 'Periods' });
    drawCurve(ctx, s.map((p) => [p.k, p.value]), toX, toY, PALETTE[0], { yMin: 0, yMax });
    drawCurve(ctx, s.map((p) => [p.k, p.deposited]), toX, toY, PALETTE[2], { dashed: true, yMin: 0, yMax });
    drawLegend(ctx, [
      { label: 'Future value', color: PALETTE[0] },
      { label: 'Total deposited', color: PALETTE[2], dashed: true },
    ], pad.l + 10, pad.t + 8, colors);
  }
}

const api = {
  renderFunctionPlot, renderGeometry, renderHistogram, renderBoxplot,
  renderDistribution, renderRegression, renderSequence, renderUnitCircle,
  renderTriangle, renderFinance,
};
globalThis.MathPlotter = api;
export default api;
