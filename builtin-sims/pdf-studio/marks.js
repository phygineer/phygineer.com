// Marks on PDF pages: text, highlights, drawings, shapes, notes, pictures and redactions.
// Positions are in points from the top left of the page as it is shown before added rotation.
(() => {
  'use strict';
  const LINE = 1.2, ASCENT = 0.8; // Shared by the screen and the saved file, so text lands in the same place.

  /** Matrix from "x right, y up, origin at the bottom left as shown" to a page's own space. */
  function toPage(rotation, box) {
    const { x, y, width: w, height: h } = box;
    switch (((rotation % 360) + 360) % 360) {
      case 90: return [0, 1, -1, 0, x + w, y];
      case 180: return [-1, 0, 0, -1, x + w, y + h];
      case 270: return [0, -1, 1, 0, x, y + h];
      default: return [1, 0, 0, 1, x, y];
    }
  }
  const apply = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];
  /** A rectangle (y down, in a view `height` tall) as a box in page space. */
  function rectToPage(matrix, r, height) {
    const [x1, y1] = apply(matrix, r.x, height - r.y), [x2, y2] = apply(matrix, r.x + r.w, height - r.y - r.h);
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
  }

  const around = (points) => {
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  };
  /** The box of a mark, before its own angle. */
  function bounds(m) {
    if (m.type === 'ink') return around(m.strokes.flat());
    if (m.type === 'line' || m.type === 'arrow') return around([[m.x, m.y], [m.x2, m.y2]]);
    if (m.type === 'highlight') return around(m.rects.flatMap((r) => [[r.x, r.y], [r.x + r.w, r.y + r.h]]));
    if (m.type === 'note') return { x: m.x, y: m.y, w: 20, h: 20 };
    return { x: m.x, y: m.y, w: m.w, h: m.h };
  }
  function moveBy(m, dx, dy) {
    if (m.type === 'ink') m.strokes = m.strokes.map((s) => s.map(([x, y]) => [x + dx, y + dy]));
    else if (m.type === 'highlight') m.rects = m.rects.map((r) => ({ ...r, x: r.x + dx, y: r.y + dy }));
    else {
      m.x += dx; m.y += dy;
      if ('x2' in m) { m.x2 += dx; m.y2 += dy; }
    }
    return m;
  }
  /** Scale a mark from its current box to a new one. */
  function fitTo(m, to) {
    const from = bounds(m);
    const sx = from.w ? to.w / from.w : 1, sy = from.h ? to.h / from.h : 1;
    const at = ([x, y]) => [to.x + (x - from.x) * sx, to.y + (y - from.y) * sy];
    if (m.type === 'ink') m.strokes = m.strokes.map((s) => s.map(at));
    else Object.assign(m, { x: to.x, y: to.y, w: to.w, h: to.h });
    return m;
  }
  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  /** The two short lines of an arrow head, as points around the tip. */
  function arrowHead(m) {
    const angle = Math.atan2(m.y2 - m.y, m.x2 - m.x), size = 6 + m.width * 3;
    const wing = (by) => [m.x2 - size * Math.cos(angle + by), m.y2 - size * Math.sin(angle + by)];
    return [wing(0.45), [m.x2, m.y2], wing(-0.45)];
  }

  /**
   * Find text on a page. items: { str, tx, width, eol } with tx the text matrix in view space (y down).
   * measure(text) gives any consistent width; it only decides where inside an item a match falls.
   */
  function findText(items, query, { measure = (s) => s.length, matchCase = false } = {}) {
    const words = String(query).trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const pattern = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), matchCase ? 'gu' : 'giu');
    let text = '';
    const starts = items.map((it) => { const at = text.length; text += it.str + (it.eol ? '\n' : ''); return at; });
    return [...text.matchAll(pattern)].map((match) => {
      const from = match.index, to = from + match[0].length, rects = [];
      items.forEach((it, i) => {
        const a = Math.max(0, from - starts[i]), b = Math.min(it.str.length, to - starts[i]);
        if (a >= b) return;
        const total = measure(it.str) || 1;
        rects.push(itemRect(it, (measure(it.str.slice(0, a)) / total) * it.width, (measure(it.str.slice(0, b)) / total) * it.width));
      });
      return { text: match[0], rects, context: text.slice(Math.max(0, from - 30), to + 30).replace(/\s+/g, ' ').trim() };
    });
  }
  function itemRect({ tx }, a, b) {
    const across = Math.hypot(tx[0], tx[1]) || 1, up = Math.hypot(tx[2], tx[3]) || across;
    const [ux, uy] = [tx[0] / across, tx[1] / across], [vx, vy] = [tx[2] / up, tx[3] / up];
    const corner = (along, rise) => [tx[4] + ux * along + vx * rise, tx[5] + uy * along + vy * rise];
    return around([corner(a, up * 0.95), corner(b, up * 0.95), corner(a, -up * 0.25), corner(b, -up * 0.25)]);
  }

  // ---------- Screen ----------
  const FONTS = { sans: 'Helvetica, Arial, sans-serif', serif: '"Times New Roman", Times, serif', mono: '"Courier New", Courier, monospace' };
  let measurer;
  function textBox(m) {
    measurer ||= document.createElement('canvas').getContext('2d');
    measurer.font = `${m.bold ? 'bold ' : ''}${m.size}px ${FONTS[m.font] || FONTS.sans}`;
    const lines = m.text.split('\n');
    return { w: Math.max(m.size / 2, ...lines.map((l) => measurer.measureText(l).width)), h: lines.length * m.size * LINE };
  }
  const svg = (tag, attrs = {}, ...children) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, v);
    node.append(...children);
    return node;
  };
  function draw(m, assetUrl) {
    const stroke = { stroke: m.color, 'stroke-width': m.width, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    const turn = m.angle ? { transform: `rotate(${m.angle} ${m.x} ${m.y})` } : {};
    const g = svg('g', { 'data-mark': m.id, class: `mark mark-${m.type}`, ...turn });
    const b = bounds(m);
    const path = (points) => svg('polyline', { points: points.map((p) => p.join()).join(' '), ...stroke });
    // An invisible wide area makes thin marks easy to click.
    const target = (shape) => { shape.setAttribute('stroke', 'transparent'); shape.setAttribute('stroke-width', Math.max(12, (m.width || 0) + 8)); return shape; };
    if (m.type === 'text') {
      const t = svg('text', { 'font-family': FONTS[m.font] || FONTS.sans, 'font-size': m.size, 'font-weight': m.bold ? 700 : 400, fill: m.color, 'xml:space': 'preserve', style: 'white-space:pre' });
      m.text.split('\n').forEach((line, i) => t.append(svg('tspan', { x: m.x, y: m.y + m.size * (ASCENT + 0.1 + i * LINE) }, line)));
      g.append(svg('rect', { x: b.x, y: b.y, width: b.w, height: b.h, fill: 'transparent' }), t);
    } else if (m.type === 'highlight') {
      for (const r of m.rects) {
        const flat = m.style === 'underline' ? { y: r.y + r.h * 0.9, height: Math.max(1, r.h * 0.07) } : m.style === 'strike' ? { y: r.y + r.h * 0.52, height: Math.max(1, r.h * 0.07) } : { y: r.y, height: r.h, style: 'mix-blend-mode:multiply', opacity: 0.55 };
        g.append(svg('rect', { x: r.x, width: r.w, fill: m.color, ...flat }));
      }
    } else if (m.type === 'ink') {
      for (const s of m.strokes) g.append(path(s), target(path(s)));
    } else if (m.type === 'line' || m.type === 'arrow') {
      const line = [[m.x, m.y], [m.x2, m.y2]];
      g.append(path(line), target(path(line)));
      if (m.type === 'arrow') g.append(path(arrowHead(m)));
    } else if (m.type === 'rect') {
      g.append(svg('rect', { x: m.x, y: m.y, width: m.w, height: m.h, ...stroke, fill: m.fill || 'transparent' }));
    } else if (m.type === 'ellipse') {
      g.append(svg('ellipse', { cx: m.x + m.w / 2, cy: m.y + m.h / 2, rx: m.w / 2, ry: m.h / 2, ...stroke, fill: m.fill || 'transparent' }));
    } else if (m.type === 'image') {
      g.append(svg('image', { x: m.x, y: m.y, width: m.w, height: m.h, href: assetUrl?.(m.asset), preserveAspectRatio: 'none', opacity: m.opacity }));
    } else if (m.type === 'note') {
      g.append(svg('path', { d: `M${m.x + 2} ${m.y + 2}h16v12h-9l-4 4v-4h-3z`, fill: m.color, stroke: '#0006', 'stroke-width': 0.8 }), svg('title', {}, m.text));
    } else if (m.type === 'redact') {
      g.append(svg('rect', { x: m.x, y: m.y, width: m.w, height: m.h, fill: '#000' }));
    }
    return g;
  }

  globalThis.Marks = { LINE, ASCENT, FONTS, toPage, apply, rectToPage, bounds, moveBy, fitTo, overlaps, arrowHead, findText, textBox, draw, svg };
})();
