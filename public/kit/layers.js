/* Things placed on top of a picture. Positions are fractions of the picture, so they survive resizing. */
(function () {
  'use strict';
  const FONTS = {
    Clean: '700 1px Inter, "Helvetica Neue", Arial, sans-serif', Light: '400 1px Inter, "Helvetica Neue", Arial, sans-serif', Meme: '400 1px Impact, "Arial Narrow Bold", sans-serif',
    Serif: '700 1px Georgia, "Times New Roman", serif', Hand: '400 1px "Bradley Hand", "Segoe Print", "Comic Sans MS", cursive', Type: '700 1px "Courier New", monospace', Round: '700 1px "Arial Rounded MT Bold", "Nunito", system-ui, sans-serif',
  };
  const assets = new Map(); // id -> canvas
  let seq = 0;
  const probe = document.createElement('canvas').getContext('2d');
  const fontAt = (name, px) => (FONTS[name] || FONTS.Clean).replace('1px', `${px}px`);

  function textLines(l, W) {
    const px = l.size * W;
    probe.font = fontAt(l.font, px);
    const out = [], max = W * 0.94;
    for (const para of String(l.text || ' ').split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        const next = line ? `${line} ${word}` : word;
        if (line && probe.measureText(next).width > max) { out.push(line); line = word; } else line = next;
      }
      out.push(line);
    }
    return { px, lines: out, width: Math.max(px * 0.4, ...out.map((t) => probe.measureText(t).width)) };
  }
  /** The box of a layer in pixels, before turning it. */
  function box(l, W, H) {
    const cx = l.x * W, cy = l.y * H;
    if (l.type === 'text') { const t = textLines(l, W), pad = l.bg ? t.px * 0.35 : t.px * 0.08; return { cx, cy, w: t.width + pad * 2, h: t.lines.length * t.px * 1.2 + pad, ...t }; }
    if (l.type === 'image') { const a = assets.get(l.asset); return { cx, cy, w: l.w * W, h: a ? (l.w * W * a.height) / a.width : l.w * W }; }
    return { cx, cy, w: l.w * W, h: l.h * H };
  }
  function draw(ctx, W, H, layers, { skip } = {}) {
    for (const l of layers || []) {
      if (l.hidden || l.id === skip) continue;
      const b = box(l, W, H), line = Math.max(1, (l.line || 0.008) * W);
      ctx.save();
      ctx.globalAlpha = l.opacity ?? 1;
      ctx.translate(b.cx, b.cy);
      ctx.rotate(((l.rot || 0) * Math.PI) / 180);
      Object.assign(ctx, { lineWidth: line, lineCap: 'round', lineJoin: 'round', strokeStyle: l.color, fillStyle: l.color });
      if (l.type === 'text') {
        if (l.bg) { ctx.fillStyle = l.bg; ctx.beginPath(); ctx.roundRect(-b.w / 2, -b.h / 2, b.w, b.h, b.px * 0.25); ctx.fill(); }
        Object.assign(ctx, { font: fontAt(l.font, b.px), textBaseline: 'middle', textAlign: 'center' });
        b.lines.forEach((t, i) => {
          const y = (i - (b.lines.length - 1) / 2) * b.px * 1.2;
          if (l.outline) { ctx.lineWidth = b.px * 0.14; ctx.strokeStyle = l.outline; ctx.strokeText(t, 0, y); }
          ctx.fillStyle = l.color; ctx.fillText(t, 0, y);
        });
      } else if (l.type === 'image') { const a = assets.get(l.asset); if (a) ctx.drawImage(a, -b.w / 2, -b.h / 2, b.w, b.h); }
      else if (l.type === 'rect' || l.type === 'ellipse') {
        ctx.beginPath();
        l.type === 'rect' ? ctx.roundRect(-b.w / 2, -b.h / 2, b.w, b.h, Math.min(line, b.w / 4, b.h / 4)) : ctx.ellipse(0, 0, b.w / 2, b.h / 2, 0, 0, 7);
        l.fill ? ctx.fill() : ctx.stroke();
      } else if (l.type === 'arrow' || l.type === 'line') {
        ctx.beginPath(); ctx.moveTo(-b.w / 2, 0); ctx.lineTo(b.w / 2, 0);
        if (l.type === 'arrow') { const a = Math.min(b.w * 0.5, line * 4); ctx.moveTo(b.w / 2 - a, -a * 0.7); ctx.lineTo(b.w / 2, 0); ctx.lineTo(b.w / 2 - a, a * 0.7); }
        ctx.stroke();
      } else if (l.type === 'ink') {
        ctx.beginPath();
        l.points.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo']((x - 0.5) * b.w, (y - 0.5) * b.h));
        if (l.points.length === 1) ctx.lineTo((l.points[0][0] - 0.5) * b.w + 0.1, (l.points[0][1] - 0.5) * b.h);
        ctx.stroke();
      } else if (l.type === 'blur' || l.type === 'pixel') hide(ctx, l, b, W);
      ctx.restore();
    }
  }
  // Cover part of the picture with a coarse copy of itself. Averaged first, so nothing readable is left.
  function hide(ctx, l, b, W) {
    const a = ((l.rot || 0) * Math.PI) / 180, bw = Math.abs(b.w * Math.cos(a)) + Math.abs(b.h * Math.sin(a)), bh = Math.abs(b.w * Math.sin(a)) + Math.abs(b.h * Math.cos(a));
    const x = b.cx - bw / 2, y = b.cy - bh / 2, cell = Math.max(2, (W * (l.strength ?? 50)) / 1600);
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(bw / cell)); small.height = Math.max(1, Math.round(bh / cell));
    const g = small.getContext('2d');
    // Halve repeatedly: one big step would sample single pixels.
    let from = ctx.canvas, sx = x, sy = y, sw = bw, sh = bh;
    while (sw / 2 > small.width * 1.01 || sh / 2 > small.height * 1.01) {
      const c = document.createElement('canvas'); c.width = Math.max(small.width, Math.ceil(sw / 2)); c.height = Math.max(small.height, Math.ceil(sh / 2));
      c.getContext('2d').drawImage(from, sx, sy, sw, sh, 0, 0, c.width, c.height);
      from = c; sx = sy = 0; sw = c.width; sh = c.height;
    }
    g.drawImage(from, sx, sy, sw, sh, 0, 0, small.width, small.height);
    ctx.beginPath();
    l.round ? ctx.ellipse(0, 0, b.w / 2, b.h / 2, 0, 0, 7) : ctx.rect(-b.w / 2, -b.h / 2, b.w, b.h);
    ctx.clip();
    ctx.rotate(-a);
    ctx.imageSmoothingEnabled = l.type === 'blur'; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, -bw / 2, -bh / 2, bw, bh);
  }
  /** The top layer under a point in pixels. */
  function hit(layers, W, H, x, y) {
    for (const l of [...(layers || [])].reverse()) {
      if (l.hidden) continue;
      const b = box(l, W, H), a = (-(l.rot || 0) * Math.PI) / 180, dx = x - b.cx, dy = y - b.cy, slack = 8;
      if (Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= b.w / 2 + slack && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= b.h / 2 + slack) return l;
    }
    return null;
  }
  async function addAsset(blob, max = 2400) {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }).catch(() => { throw new Error('That picture cannot be read'); });
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const id = `a${Date.now().toString(36)}${++seq}`; // Projects saved earlier keep their own ids.
    assets.set(id, c);
    return id;
  }
  const DEFAULTS = {
    text: { text: 'Your text', font: 'Clean', size: 0.09, color: '#ffffff', outline: null, bg: null }, image: { w: 0.35 },
    rect: { w: 0.4, h: 0.25, color: '#ff3b30', line: 0.008 }, ellipse: { w: 0.4, h: 0.25, color: '#ff3b30', line: 0.008 },
    arrow: { w: 0.35, h: 0.06, color: '#ff3b30', line: 0.01 }, line: { w: 0.35, h: 0.03, color: '#ff3b30', line: 0.008 },
    blur: { w: 0.35, h: 0.2, strength: 50 }, pixel: { w: 0.35, h: 0.2, strength: 50 }, ink: { color: '#ff3b30', line: 0.01 },
  };
  let ids = 0;
  const make = (type, props = {}) => ({ id: `l${Date.now().toString(36)}${++ids}`, type, x: 0.5, y: 0.5, rot: 0, opacity: 1, ...DEFAULTS[type], ...props });
  globalThis.Layers = { FONTS, DEFAULTS, assets, box, draw, hit, addAsset, make };
})();
