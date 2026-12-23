// Image Studio: non-destructive edits (orient, crop, adjust, resize) rendered with canvas.
(() => {
  'use strict';
  const { $, $$, h, icon, toast, task, pick, onDrop, download, fmtBytes, baseName, host } = Studio;
  const ACCEPT = 'image/*';

  // ---------- State ----------
  // Each image keeps its source bitmap and a list of edits; nothing is baked until you save.
  const images = []; // { id, name, file, bitmap, url, ops, undo[], redo[] }
  let current = null;
  let idSeq = 0;
  const freshOps = () => ({
    rot: 0, flipH: false, flipV: false, crop: null,
    adj: { bright: 0, contrast: 0, sat: 0, warm: 0, high: 0, shadow: 0, sharp: 0, vig: 0, grain: 0, blur: 0, bw: false, sepia: false },
    look: null, // { id, k }
    straight: 0, tiltV: 0, tiltH: 0,
    heal: [], // [x, y, r] as fractions of the picture as it was opened
    bg: null, // { mode: 'cut' | 'blur' | 'color' | 'image', color, amount, asset }
    canvas: null, // See Pixels.layout; plus { bg, a, b, radius, shadow }
    layers: [], // See /kit/layers.js
    wm: null, // See kit/watermark.js
    size: { mode: 'scale', s: 1 }, // or { mode: 'max', px } or { mode: 'exact', w, h }
  });
  const exportOpts = { type: 'image/jpeg', quality: 0.85, bg: '#ffffff' };
  let cropping = null; // { x, y, w, h } in oriented pixels while the crop tool is open
  let cropAspect = null;
  let showOriginal = false;

  const el = { view: $('#view'), empty: $('#empty'), wrap: $('#canvas-wrap'), side: $('#side'), edit: $('#edit-tools'), name: $('#name') };

  // ---------- Loading ----------
  async function addFiles(files) {
    if (!files.length) return;
    await task('Could not open', async () => {
      let first = null;
      for (const file of files) {
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
        if (!bitmap) { toast(`${file.name} is not an image this browser can open`, 'error'); continue; }
        const img = { id: ++idSeq, name: file.name, file, bitmap, url: URL.createObjectURL(file), ops: freshOps(), undo: [], redo: [] };
        images.push(img);
        first ||= img;
      }
      if (first) select(first);
    });
  }
  function select(img) {
    current = img;
    cropping = null;
    selected = null;
    el.name.value = baseName(img.name) + (images.length > 1 || /-edited( \d+)?$/.test(baseName(img.name)) ? '' : '-edited');
    const t = img.file.type;
    if (t === 'image/png' || t === 'image/webp') fmt.set(t);
    syncControls();
    render();
  }
  function closeImage(img) {
    const i = images.indexOf(img);
    if (i < 0) return;
    images.splice(i, 1);
    img.bitmap.close?.();
    URL.revokeObjectURL(img.url);
    if (current === img) current = images[Math.min(i, images.length - 1)] || null;
    current ? select(current) : render();
  }

  // ---------- Edits with undo ----------
  const clone = (o) => JSON.parse(JSON.stringify(o));
  function edit(fn, { merge = false } = {}) {
    if (!current) return;
    const before = clone(current.ops);
    fn(current.ops);
    if (JSON.stringify(before) === JSON.stringify(current.ops)) return;
    const last = current.undo[current.undo.length - 1];
    if (!(merge && last && last.merge === merge)) current.undo.push({ ops: before, merge });
    Studio.unsaved(true);
    current.redo.length = 0;
    syncControls();
    render();
  }
  function undo() { if (current?.undo.length) { current.redo.push({ ops: clone(current.ops) }); current.ops = current.undo.pop().ops; syncControls(); render(); } }
  function redo() { if (current?.redo.length) { current.undo.push({ ops: clone(current.ops) }); current.ops = current.redo.pop().ops; syncControls(); render(); } }

  const orientedSize = (img, ops = img.ops) => (ops.rot % 180 ? [img.bitmap.height, img.bitmap.width] : [img.bitmap.width, img.bitmap.height]);
  const cropRect = (img, ops = img.ops) => {
    const [w, hgt] = orientedSize(img, ops);
    return ops.crop ? { ...ops.crop } : { x: 0, y: 0, w, h: hgt };
  };
  /** The finished picture at full size: the crop plus its canvas. */
  const natural = (img, ops = img.ops) => { const c = cropRect(img, ops); return Pixels.layout(ops.canvas, c.w, c.h); };
  function outputSize(img, ops = img.ops) {
    const { W, H } = natural(img, ops), s = ops.size;
    if (s.mode === 'exact') return [Math.max(1, Math.round(s.w)), Math.max(1, Math.round(s.h))];
    const k = s.mode === 'max' ? Math.min(1, s.px / Math.max(W, H)) : s.s;
    return [Math.max(1, Math.round(W * k)), Math.max(1, Math.round(H * k))];
  }
  function rotate(by) {
    edit((o) => {
      o.rot = ((o.rot + by) % 360 + 360) % 360;
      o.crop = null;
      if (o.size.mode === 'exact') o.size = { mode: 'exact', w: o.size.h, h: o.size.w };
    });
  }

  // ---------- Rendering ----------
  const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  /** The opened picture with retouching and a changed background. Kept until those edits change. */
  function source(img, ops) {
    if (!ops.heal.length && !(ops.bg && img.mask)) return img.bitmap;
    const { width: w, height: hgt } = img.bitmap;
    let base = img.bitmap;
    if (ops.heal.length) {
      const done = img.healed?.list || [];
      if (!img.healed || done.some((d, i) => String(d) !== String(ops.heal[i]))) {
        img.healed = { canvas: canvasOf(w, hgt), list: [] };
        img.healed.canvas.getContext('2d').drawImage(img.bitmap, 0, 0);
      }
      const ctx = img.healed.canvas.getContext('2d', { willReadFrequently: true });
      for (const spot of ops.heal.slice(img.healed.list.length)) {
        const x = spot[0] * w, y = spot[1] * hgt, rad = Math.max(2, spot[2] * w), R = Math.ceil(rad * 5.6);
        const x0 = Math.max(0, Math.floor(x - R)), y0 = Math.max(0, Math.floor(y - R)), x1 = Math.min(w, Math.ceil(x + R)), y1 = Math.min(hgt, Math.ceil(y + R));
        if (x1 > x0 && y1 > y0) {
          const px = ctx.getImageData(x0, y0, x1 - x0, y1 - y0);
          if (Pixels.heal(px.data, px.width, px.height, x - x0, y - y0, rad)) ctx.putImageData(px, x0, y0);
        }
        img.healed.list.push(spot);
      }
      base = img.healed.canvas;
    }
    if (!(ops.bg && img.mask)) return base;
    const key = JSON.stringify([ops.heal, ops.bg]) + (img.maskSeq || 0);
    if (img.cut?.key === key) return img.cut.canvas;
    const out = canvasOf(w, hgt), ctx = out.getContext('2d'), b = ops.bg;
    ctx.drawImage(base, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(marked(img.mask, b.marks), 0, 0, w, hgt);
    ctx.globalCompositeOperation = 'destination-over';
    if (b.mode === 'color') { ctx.fillStyle = b.color; ctx.fillRect(0, 0, w, hgt); }
    if (b.mode === 'image' && Layers.assets.get(b.asset)) cover(ctx, Layers.assets.get(b.asset), w, hgt);
    if (b.mode === 'blur') { ctx.filter = `blur(${((w * (b.amount ?? 40)) / 2500).toFixed(1)}px)`; ctx.drawImage(base, -w * 0.03, -hgt * 0.03, w * 1.06, hgt * 1.06); }
    img.cut = { key, canvas: out };
    return out;
  }
  /** The found mask with what was brushed back in or out by hand. */
  function marked(mask, marks) {
    if (!marks?.length) return mask;
    const c = canvasOf(mask.width, mask.height), g = c.getContext('2d');
    g.drawImage(mask, 0, 0);
    for (const [x, y, r, keep] of marks) {
      const px = x * c.width, py = y * c.height, rad = Math.max(1, r * c.width), soft = g.createRadialGradient(px, py, rad * 0.7, px, py, rad);
      soft.addColorStop(0, '#000'); soft.addColorStop(1, '#0000');
      g.globalCompositeOperation = keep ? 'source-over' : 'destination-out';
      g.fillStyle = soft; g.beginPath(); g.arc(px, py, rad, 0, 7); g.fill();
    }
    return c;
  }
  function cover(ctx, pic, w, hgt, x = 0, y = 0, grow = 1) {
    const k = Math.max(w / pic.width, hgt / pic.height) * grow;
    ctx.drawImage(pic, x + (w - pic.width * k) / 2, y + (hgt - pic.height * k) / 2, pic.width * k, pic.height * k);
  }
  const straightZoom = (w, hgt, deg) => { const a = Math.abs((deg * Math.PI) / 180); return Math.cos(a) + Math.max(w / hgt, hgt / w) * Math.sin(a); };
  const tiltAt = (p, t) => 1 + (Math.abs(p) / 100) * 0.7 * (p > 0 ? 1 - t : t);
  // Draw the oriented (rotated, flipped, straightened) source at `scale` onto a new canvas.
  function oriented(img, ops, scale) {
    const [w, hgt] = orientedSize(img, ops);
    let c = canvasOf(w * scale, hgt * scale);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(c.width / 2, c.height / 2);
    if (ops.straight) { const z = straightZoom(w, hgt, ops.straight); ctx.scale(z, z); }
    ctx.rotate(((ops.rot + ops.straight) * Math.PI) / 180);
    ctx.scale(ops.flipH ? -1 : 1, ops.flipV ? -1 : 1);
    const bw = img.bitmap.width * scale, bh = img.bitmap.height * scale;
    ctx.drawImage(source(img, ops), -bw / 2, -bh / 2, bw, bh);
    // Perspective: every row (then every column) is widened by its own amount.
    for (const side of ['tiltV', 'tiltH']) {
      if (!ops[side]) continue;
      const out = canvasOf(c.width, c.height), g = out.getContext('2d'), n = side === 'tiltV' ? c.height : c.width;
      for (let i = 0; i < n; i++) {
        const k = tiltAt(ops[side], i / n);
        if (side === 'tiltV') g.drawImage(c, 0, i, c.width, 1, (c.width * (1 - k)) / 2, i, c.width * k, 1);
        else g.drawImage(c, i, 0, 1, c.height, i, (c.height * (1 - k)) / 2, 1, c.height * k);
      }
      c = out;
    }
    return c;
  }
  /** From a point on the finished picture (0 to 1) back to the picture as it was opened (0 to 1). */
  function toSource(img, ops, fx, fy) {
    const crop = cropRect(img, ops), lay = Pixels.layout(ops.canvas, crop.w, crop.h), [w, hgt] = orientedSize(img, ops);
    let x = fx * lay.W - lay.x + crop.x, y = fy * lay.H - lay.y + crop.y;
    if (ops.tiltH) y = hgt / 2 + (y - hgt / 2) / tiltAt(ops.tiltH, x / w);
    if (ops.tiltV) x = w / 2 + (x - w / 2) / tiltAt(ops.tiltV, y / hgt);
    const z = ops.straight ? straightZoom(w, hgt, ops.straight) : 1, a = (-(ops.rot + ops.straight) * Math.PI) / 180;
    x = (x - w / 2) / z; y = (y - hgt / 2) / z;
    const bx = (x * Math.cos(a) - y * Math.sin(a)) * (ops.flipH ? -1 : 1), by = (x * Math.sin(a) + y * Math.cos(a)) * (ops.flipV ? -1 : 1);
    return [bx / img.bitmap.width + 0.5, by / img.bitmap.height + 0.5, img.bitmap.width * z];
  }
  /** Adjustments with the chosen look mixed in. */
  function tones(ops) {
    const a = { ...ops.adj, gray: ops.adj.bw ? 1 : 0, sepiaK: ops.adj.sepia ? 0.85 : 0 }, look = ops.look && Pixels.LOOKS.find((l) => l.id === ops.look.id);
    if (look) for (const [k, v] of Object.entries(look.adj)) a[k] = k === 'gray' || k === 'sepiaK' ? Math.max(a[k], v * ops.look.k) : (a[k] || 0) + v * ops.look.k;
    return a;
  }
  function filterString(a, pxScale) {
    const parts = [], k = (v) => Math.max(0, 1 + v / 100).toFixed(3);
    if (a.bright) parts.push(`brightness(${k(a.bright)})`);
    if (a.contrast) parts.push(`contrast(${k(a.contrast)})`);
    if (a.sat) parts.push(`saturate(${k(a.sat)})`);
    if (a.gray) parts.push(`grayscale(${a.gray})`);
    if (a.sepiaK) parts.push(`sepia(${a.sepiaK})`);
    if (a.blur) parts.push(`blur(${(a.blur * pxScale).toFixed(2)}px)`);
    return parts.join(' ') || 'none';
  }
  // Compose the final picture: source -> crop -> adjust -> canvas -> layers -> watermark, at (tw, th).
  function compose(img, ops, tw, th, { opaque = null, skipCrop = false, skipLayer = null } = {}) {
    const crop = skipCrop ? cropRect(img, { ...ops, crop: null }) : cropRect(img, ops), deco = skipCrop ? null : ops.canvas;
    const lay = Pixels.layout(deco, crop.w, crop.h), fx = tw / lay.W, fy = th / lay.H;
    const pic = canvasOf(lay.w * fx, lay.h * fy), pw = pic.width, ph = pic.height, ctx = pic.getContext('2d', { willReadFrequently: true });
    const k = Math.min(1, (pw / crop.w) * 1.0001), src = oriented(img, ops, k), a = tones(ops);
    const put = () => ctx.drawImage(src, crop.x * k, crop.y * k, crop.w * k, crop.h * k, 0, 0, pw, ph);
    ctx.imageSmoothingQuality = 'high';
    ctx.filter = filterString(a, pw / crop.w);
    put();
    ctx.filter = 'none';
    if (a.warm) {
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = Math.min(1, Math.abs(a.warm) / 160);
      ctx.fillStyle = a.warm > 0 ? '#ff8a1f' : '#1f7bff';
      ctx.fillRect(0, 0, pw, ph);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.globalAlpha = 1;
      put(); // keep transparency
      ctx.globalCompositeOperation = 'source-over';
    }
    if (a.high || a.shadow || a.sharp || a.vig || a.grain) {
      const px = ctx.getImageData(0, 0, pw, ph);
      Pixels.adjust(px.data, pw, ph, a);
      ctx.putImageData(px, 0, 0);
    }
    const out = canvasOf(tw, th), g = out.getContext('2d');
    if (opaque) { g.fillStyle = opaque; g.fillRect(0, 0, tw, th); }
    if (deco) decorate(g, pic, deco, lay, tw, th, fx, fy); else g.drawImage(pic, 0, 0, tw, th);
    if (!skipCrop) { Layers.draw(g, tw, th, ops.layers, { skip: skipLayer }); Watermark.draw(g, tw, th, ops.wm); }
    return out;
  }
  function decorate(g, pic, c, lay, tw, th, fx, fy) {
    const x = lay.x * fx, y = lay.y * fy, w = lay.w * fx, hgt = lay.h * fy, edge = lay.edge * fx, top = lay.top * fy;
    const rad = c.chrome === 'phone' ? w * 0.09 : ((c.radius || 0) / 100) * Math.min(w, hgt);
    if (c.bg === 'blur') { g.filter = `blur(${(tw * 0.025).toFixed(1)}px) brightness(0.85)`; cover(g, pic, tw, th, 0, 0, 1.15); g.filter = 'none'; }
    else if (c.bg !== 'none') {
      const grad = g.createLinearGradient(0, 0, tw, th);
      grad.addColorStop(0, c.a || '#ffffff'); grad.addColorStop(1, c.bg === 'gradient' ? c.b || '#000000' : c.a || '#ffffff');
      g.fillStyle = grad; g.fillRect(0, 0, tw, th);
    }
    const bx = x - edge, by = y - top, bw = w + 2 * edge, bh = hgt + top + edge, outer = c.chrome === 'phone' ? rad + edge : c.chrome === 'browser' ? Math.max(rad, top * 0.3) : rad;
    if (c.shadow) { g.save(); Object.assign(g, { shadowColor: '#0008', shadowBlur: tw * 0.03, shadowOffsetY: tw * 0.01, fillStyle: '#000' }); g.beginPath(); g.roundRect(bx, by, bw, bh, outer); g.fill(); g.restore(); }
    g.save();
    g.beginPath(); g.roundRect(bx, by, bw, bh, outer); g.clip();
    if (c.chrome) {
      g.fillStyle = c.chrome === 'phone' ? '#111316' : '#e9ebee'; g.fillRect(bx, by, bw, bh);
      if (c.chrome === 'browser') {
        ['#ff5f57', '#febc2e', '#28c840'].forEach((col, i) => { g.fillStyle = col; g.beginPath(); g.arc(bx + top * (0.6 + i * 0.6), by + top / 2, top * 0.17, 0, 7); g.fill(); });
        g.fillStyle = '#fff'; g.beginPath(); g.roundRect(bx + bw * 0.22, by + top * 0.2, bw * 0.56, top * 0.6, top * 0.3); g.fill();
      }
    }
    if (c.chrome === 'phone') { g.beginPath(); g.roundRect(x, y, w, hgt, rad); g.clip(); }
    g.drawImage(pic, x, y, w, hgt);
    g.restore();
  }

  let raf = 0;
  function render() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(draw);
    const has = images.length > 0;
    el.empty.hidden = has;
    Studio.needsDoc(has);
    el.wrap.hidden = el.side.hidden = el.edit.hidden = !has;
    $('#work').classList.toggle('no-side', !has);
    $('#cropbar').hidden = !cropping;
    $('#strip').hidden = images.length < 2;
    $('#save-all').hidden = images.length < 2;
    $('#save-all').textContent = `Apply to all ${images.length} and save ZIP`;
    $('#doc-name').textContent = current ? outputSize(current).join('×') : '';
    $('#undo').disabled = !current?.undo.length;
    $('#redo').disabled = !current?.redo.length;
    $('#crop').classList.toggle('on', !!cropping);
    renderStrip();
    estimate();
  }

  function draw() {
    if (!current) return;
    const stage = el.wrap.getBoundingClientRect();
    const maxW = Math.max(100, stage.width - 48), maxH = Math.max(100, stage.height - 48);
    const ops = showOriginal ? freshOps() : current.ops;
    const [fw, fh] = cropping ? orientedSize(current) : outputSize(current, { ...ops, size: ops.size.mode === 'exact' ? ops.size : { mode: 'scale', s: 1 } });
    const fit = Math.min(1, maxW / fw, maxH / fh);
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const tw = Math.max(1, Math.round(fw * fit * dpr)), th = Math.max(1, Math.round(fh * fit * dpr));
    const pic = compose(current, ops, tw, th, { skipCrop: !!cropping });
    el.view.width = tw; el.view.height = th;
    el.view.style.width = tw / dpr + 'px';
    el.view.style.height = th / dpr + 'px';
    el.view.getContext('2d').drawImage(pic, 0, 0);
    placeCropBox();
    placeLayerBox();
  }
  addEventListener('resize', () => render());

  function renderStrip() {
    const strip = $('#strip');
    if (images.length < 2) return strip.replaceChildren();
    strip.replaceChildren(...images.map((img) => {
      const b = h('button', { class: 'it', title: img.name, 'aria-current': String(img === current), onclick: () => select(img) },
        h('img', { src: img.url, alt: '' }),
        h('span', { class: 'x', title: 'Close', onclick: (e) => { e.stopPropagation(); closeImage(img); } }, icon('x')));
      return b;
    }));
  }

  // ---------- Crop tool ----------
  function startCrop() {
    if (!current) return;
    cropping = cropRect(current);
    cropAspect = null;
    selected = null; setTool('move');
    $$('#aspects button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.a === 'free')));
    render();
  }
  function placeCropBox() {
    const box = $('#crop-box');
    box.hidden = !cropping;
    if (!cropping) return;
    const [ow] = orientedSize(current);
    const k = parseFloat(el.view.style.width) / ow;
    Object.assign(box.style, { left: cropping.x * k + 'px', top: cropping.y * k + 'px', width: cropping.w * k + 'px', height: cropping.h * k + 'px' });
    $('#crop-size').textContent = `${Math.round(cropping.w)} × ${Math.round(cropping.h)}`;
  }
  function setAspect(a) {
    const [ow, oh] = orientedSize(current);
    cropAspect = a === 'free' ? null : a === 'orig' ? ow / oh : +a;
    if (cropAspect) {
      let w = ow, hgt = w / cropAspect;
      if (hgt > oh) { hgt = oh; w = hgt * cropAspect; }
      cropping = { x: (ow - w) / 2, y: (oh - hgt) / 2, w, h: hgt };
    }
    placeCropBox();
  }
  $('#aspects').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $$('#aspects button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    setAspect(b.dataset.a);
  });
  $('#crop-box').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const box = $('#crop-box');
    box.setPointerCapture(e.pointerId);
    const handle = e.target.dataset.h || 'move';
    const [ow, oh] = orientedSize(current);
    const k = parseFloat(el.view.style.width) / ow;
    const start = { ...cropping }, sx = e.clientX, sy = e.clientY;
    const min = 16;
    const move = (ev) => {
      const dx = (ev.clientX - sx) / k, dy = (ev.clientY - sy) / k;
      let { x, y, w, h: hh } = start;
      if (handle === 'move') {
        x = Math.min(Math.max(0, x + dx), ow - w);
        y = Math.min(Math.max(0, y + dy), oh - hh);
      } else {
        if (handle.includes('w')) { const nx = Math.min(Math.max(0, x + dx), x + w - min); w += x - nx; x = nx; }
        if (handle.includes('e')) w = Math.min(Math.max(min, w + dx), ow - x);
        if (handle.includes('n')) { const ny = Math.min(Math.max(0, y + dy), y + hh - min); hh += y - ny; y = ny; }
        if (handle.includes('s')) hh = Math.min(Math.max(min, hh + dy), oh - y);
        if (cropAspect) {
          if (handle === 'n' || handle === 's') w = hh * cropAspect; else hh = w / cropAspect;
          if (x + w > ow) { w = ow - x; hh = w / cropAspect; }
          if (y + hh > oh) { hh = oh - y; w = hh * cropAspect; }
          if (handle.includes('n')) y = start.y + start.h - hh;
          if (handle.includes('w')) x = start.x + start.w - w;
        }
      }
      cropping = { x, y, w, h: hh };
      placeCropBox();
    };
    const up = () => { box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', up); };
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', up);
  });
  function applyCrop() {
    const [ow, oh] = orientedSize(current);
    const c = cropping;
    cropping = null;
    const full = c.x <= 0.5 && c.y <= 0.5 && Math.abs(c.w - ow) < 1 && Math.abs(c.h - oh) < 1;
    edit((o) => {
      o.crop = full ? null : { x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.w), h: Math.round(c.h) };
      if (o.size.mode === 'exact') o.size = { mode: 'scale', s: 1 };
    });
    render();
  }
  $('#crop').onclick = () => (cropping ? applyCrop() : startCrop());
  $('#crop-apply').onclick = applyCrop;
  $('#crop-cancel').onclick = () => { cropping = null; render(); };

  // ---------- Controls ----------
  const sliders = { bright: 'a-bright', contrast: 'a-contrast', high: 'a-high', shadow: 'a-shadow', sat: 'a-sat', warm: 'a-warm', sharp: 'a-sharp', vig: 'a-vig', grain: 'a-grain', blur: 'a-blur' };
  for (const [key, id] of Object.entries(sliders)) {
    $('#' + id).addEventListener('input', (e) => {
      const v = +e.target.value;
      $('#o-' + id.slice(2)).textContent = v;
      edit((o) => { o.adj[key] = v; }, { merge: key });
    });
    $('#' + id).addEventListener('dblclick', () => edit((o) => { o.adj[key] = 0; }));
  }
  $('#f-bw').onclick = () => edit((o) => { o.adj.bw = !o.adj.bw; if (o.adj.bw) o.adj.sepia = false; });
  $('#f-sepia').onclick = () => edit((o) => { o.adj.sepia = !o.adj.sepia; if (o.adj.sepia) o.adj.bw = false; });
  $('#f-reset').onclick = () => edit((o) => { o.adj = freshOps().adj; o.straight = o.tiltV = o.tiltH = 0; });

  const wIn = $('#w'), hIn = $('#hgt');
  function onSizeInput(which) {
    const { W, H } = natural(current), c = { w: W, h: H };
    let w = +wIn.value, hh = +hIn.value;
    if ($('#lock').checked) {
      if (which === 'w') hh = Math.round((w * c.h) / c.w); else w = Math.round((hh * c.w) / c.h);
    }
    if (!(w > 0 && hh > 0)) return;
    if (w > 20000 || hh > 20000) return toast('That is too large (20000 px at most)', 'error');
    edit((o) => { o.size = $('#lock').checked ? { mode: 'scale', s: w / c.w } : { mode: 'exact', w, h: hh }; }, { merge: 'size' });
  }
  wIn.addEventListener('change', () => onSizeInput('w'));
  hIn.addEventListener('change', () => onSizeInput('h'));
  $('#scales').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    edit((o) => { o.size = b.dataset.max ? { mode: 'max', px: +b.dataset.max } : { mode: 'scale', s: +b.dataset.s }; });
  });

  const wm = Studio.useWatermark({ mount: $('#wm-sec'), get: () => current?.ops.wm, set: (m, tag) => edit((o) => { o.wm = m; }, tag ? { merge: `wm-${tag}` } : {}) });

  function syncControls() {
    if (!current) return;
    wm.sync();
    syncPanels();
    const o = current.ops;
    for (const [key, id] of Object.entries(sliders)) { $('#' + id).value = o.adj[key]; $('#o-' + id.slice(2)).textContent = o.adj[key]; }
    $('#f-bw').setAttribute('aria-pressed', String(o.adj.bw));
    $('#f-sepia').setAttribute('aria-pressed', String(o.adj.sepia));
    const [w, hh] = outputSize(current);
    wIn.value = w; hIn.value = hh;
    $$('#scales button').forEach((b) => b.setAttribute('aria-pressed', String(
      (b.dataset.s && o.size.mode === 'scale' && +b.dataset.s === o.size.s) || (b.dataset.max && o.size.mode === 'max' && +b.dataset.max === o.size.px))));
    $('#st-orig').textContent = `${fmtBytes(current.file.size)} · ${current.bitmap.width}×${current.bitmap.height}`;
  }

  const fmt = Studio.seg($('#fmt'), (v) => {
    exportOpts.type = v;
    $('#q-row').hidden = v === 'image/png';
    $('#bg-row').hidden = v !== 'image/jpeg';
    estimate();
  });
  $('#q').addEventListener('input', (e) => { exportOpts.quality = e.target.value / 100; $('#o-q').textContent = e.target.value; estimate(); });
  $('#bg').addEventListener('input', (e) => { exportOpts.bg = e.target.value; estimate(); });
  // Show AVIF only where the browser can encode it.
  (() => {
    const c = document.createElement('canvas'); c.width = c.height = 2;
    c.toBlob((b) => { if (b?.type === 'image/avif') $('#fmt-avif').hidden = false; }, 'image/avif');
  })();

  // ---------- Export ----------
  const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' };
  async function encode(img, ops = img.ops, opts = exportOpts) {
    const [tw, th] = outputSize(img, ops);
    const pic = compose(img, ops, tw, th, { opaque: opts.type === 'image/jpeg' ? opts.bg : null });
    const blob = await new Promise((r) => pic.toBlob(r, opts.type, opts.type === 'image/png' ? undefined : opts.quality));
    if (!blob) throw new Error('This browser cannot save that format');
    return blob;
  }
  let estTimer = 0, estSeq = 0;
  function estimate() {
    clearTimeout(estTimer);
    if (!current) return;
    const seq = ++estSeq;
    $('#st-new').textContent = '…';
    estTimer = setTimeout(async () => {
      try {
        const blob = await encode(current);
        if (seq !== estSeq) return;
        const [w, hh] = outputSize(current);
        const pct = Math.round((blob.size / current.file.size - 1) * 100);
        $('#st-new').textContent = `${fmtBytes(blob.size)} · ${w}×${hh}` + (Number.isFinite(pct) ? ` (${pct > 0 ? '+' : ''}${pct}%)` : '');
      } catch { $('#st-new').textContent = '–'; }
    }, 350);
  }
  const outName = () => (el.name.value.trim() || 'image').replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|]+/g, '_');
  $('#save').onclick = () => current && task('Could not save', async () => {
    const blob = await encode(current);
    await Studio.output(blob, `${outName()}.${EXT[exportOpts.type]}`);
  });
  // Batch: apply this image's orientation, adjustments, size rule and format to every image.
  function opsFor(img, template) {
    const o = clone(template);
    if (img !== current) Object.assign(o, { heal: [], bg: null, straight: 0, tiltV: 0, tiltH: 0 }); // These belong to one photo.
    o.crop = img === current ? o.crop : null;
    if (o.size.mode === 'exact' && img !== current) o.size = { mode: 'scale', s: 1 };
    return o;
  }
  $('#save-all').onclick = () => task('Could not save', async (progress) => {
    const files = {}, used = new Set();
    for (let i = 0; i < images.length; i++) {
      progress(i / images.length);
      const img = images[i];
      const blob = await encode(img, opsFor(img, current.ops));
      let name = `${baseName(img.name)}.${EXT[exportOpts.type]}`;
      for (let n = 2; used.has(name); n++) name = `${baseName(img.name)}-${n}.${EXT[exportOpts.type]}`;
      used.add(name);
      files[name] = new Uint8Array(await blob.arrayBuffer());
    }
    const zip = new Blob([fflate.zipSync(files, { level: 0 })], { type: 'application/zip' });
    await Studio.output(zip, 'images.zip');
  });

  // ---------- Toolbar ----------
  const openPicker = async () => addFiles(await pick({ accept: ACCEPT, multiple: true }));
  $('#open').onclick = openPicker;
  $('#add').onclick = openPicker;
  $('#undo').onclick = undo;
  $('#redo').onclick = redo;
  $('#rot-l').onclick = () => rotate(-90);
  $('#rot-r').onclick = () => rotate(90);
  $('#flip-h').onclick = () => edit((o) => { o.rot % 180 ? (o.flipV = !o.flipV) : (o.flipH = !o.flipH); o.crop = null; });
  $('#flip-v').onclick = () => edit((o) => { o.rot % 180 ? (o.flipH = !o.flipH) : (o.flipV = !o.flipV); o.crop = null; });
  const cmp = $('#compare');
  const hold = (on) => { showOriginal = on; cmp.classList.toggle('on', on); render(); };
  cmp.addEventListener('pointerdown', () => hold(true));
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) cmp.addEventListener(ev, () => showOriginal && hold(false));

  addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select, dialog') || !current) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (e.key === 'c' && !mod) cropping ? applyCrop() : startCrop();
    else if (e.key === 'Enter' && cropping) applyCrop();
    else if (e.key === 'Escape' && cropping) { cropping = null; render(); }
    else layerKey(e);
  });

  // ---------- Side panel tabs ----------
  let tab = 'adjust';
  function showTab(id) {
    tab = id;
    for (const b of $$('#tabs button')) b.setAttribute('aria-pressed', String(b.dataset.tab === id));
    for (const p of $$('#side [data-panel]')) p.hidden = p.dataset.panel !== id;
    if (id !== 'retouch' && ['heal', 'erase', 'restore'].includes(tool)) setTool('move');
    if (id !== 'add' && tool === 'ink') setTool('move');
    $('#side').scrollTop = 0;
    if (id === 'looks') drawLooks();
  }
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); });

  // ---------- Looks ----------
  const lookBox = $('#looks'), lookK = $('#look-k');
  let looksOf = '';
  function drawLooks() {
    if (!current || tab !== 'looks') return;
    const key = `${current.id}:${JSON.stringify([current.ops.crop, current.ops.rot, current.ops.flipH, current.ops.flipV])}`;
    if (looksOf !== key) {
      looksOf = key;
      const c = cropRect(current), k = 110 / Math.max(c.w, c.h);
      lookBox.replaceChildren(...[{ id: '', name: 'None' }, ...Pixels.LOOKS].map((l) => {
        const pic = compose(current, { ...freshOps(), rot: current.ops.rot, flipH: current.ops.flipH, flipV: current.ops.flipV, crop: current.ops.crop, look: l.id ? { id: l.id, k: 1 } : null }, c.w * k, c.h * k);
        return h('button', { 'data-look': l.id, onclick: () => edit((o) => { o.look = l.id ? { id: l.id, k: +lookK.value / 100 } : null; }) }, pic, h('span', {}, l.name));
      }));
    }
    for (const b of lookBox.children) b.setAttribute('aria-pressed', String(b.dataset.look === (current.ops.look?.id || '')));
  }
  lookK.addEventListener('input', () => { $('#o-look-k').textContent = lookK.value; edit((o) => { if (o.look) o.look.k = +lookK.value / 100; }, { merge: 'look' }); });
  function autoEnhance() {
    const c = canvasOf(...(([w, hh]) => { const k = Math.min(1, 300 / Math.max(w, hh)); return [w * k, hh * k]; })([current.bitmap.width, current.bitmap.height])), g = c.getContext('2d');
    g.drawImage(current.bitmap, 0, 0, c.width, c.height);
    edit((o) => Object.assign(o.adj, Pixels.auto(g.getImageData(0, 0, c.width, c.height).data)));
  }
  $('#auto').onclick = autoEnhance;
  for (const [id, key] of [['g-straight', 'straight'], ['g-tiltv', 'tiltV'], ['g-tilth', 'tiltH']]) $('#' + id).addEventListener('input', (e) => edit((o) => { o[key] = +e.target.value; }, { merge: key }));

  // ---------- Things on the picture ----------
  let selected = null, tool = 'move', live = null; // live: a stroke being drawn, in fractions
  const layerOf = (id = selected, ops = current?.ops) => ops?.layers.find((l) => l.id === id);
  const box = $('#layer-box'), props = $('#layer-props');
  function setTool(t) {
    tool = t;
    el.view.dataset.tool = t;
    if (t !== 'move') selected = null;
    $('#draw').setAttribute('aria-pressed', String(t === 'ink'));
    for (const id of ['heal', 'erase', 'restore']) $('#' + id).setAttribute('aria-pressed', String(t === id));
    $('#brush-dot').hidden = true;
    placeLayerBox(); syncLayers();
  }
  function addLayer(type, more) {
    const l = Layers.make(type, more);
    edit((o) => o.layers.push(l));
    setTool('move');
    selected = l.id;
    showTab('add'); syncLayers(); render();
    return l;
  }
  const patch = (id, change, merge) => edit((o) => { const l = layerOf(id, o); if (l) Object.assign(l, change); }, merge ? { merge: `${id}-${merge}` } : {});
  function removeLayer(id) { edit((o) => { o.layers = o.layers.filter((l) => l.id !== id); }); if (selected === id) selected = null; syncLayers(); render(); }
  function placeLayerBox() {
    const l = !cropping && !showOriginal && tool === 'move' && layerOf();
    box.hidden = !l || l.hidden;
    if (box.hidden) return;
    const W = parseFloat(el.view.style.width), H = parseFloat(el.view.style.height), b = Layers.box(l, W, H);
    Object.assign(box.style, { left: `${b.cx - b.w / 2}px`, top: `${b.cy - b.h / 2}px`, width: `${b.w}px`, height: `${b.h}px`, transform: `rotate(${l.rot || 0}deg)` });
  }
  const at = (e) => { const b = el.view.getBoundingClientRect(); return [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height, b.width, b.height]; };
  function dragging(target, e, move, up) {
    target.setPointerCapture(e.pointerId);
    const end = (ev) => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', end); target.removeEventListener('pointercancel', end); up?.(ev); };
    target.addEventListener('pointermove', move); target.addEventListener('pointerup', end); target.addEventListener('pointercancel', end);
  }
  let drags = 0;
  function moveLayer(e, target) {
    const l = layerOf(), [x0, y0] = at(e), from = { x: l.x, y: l.y }, tag = `move${++drags}`;
    dragging(target, e, (ev) => {
      const [x, y] = at(ev);
      let nx = from.x + x - x0, ny = from.y + y - y0;
      if (!ev.altKey) { if (Math.abs(nx - 0.5) < 0.012) nx = 0.5; if (Math.abs(ny - 0.5) < 0.012) ny = 0.5; }
      patch(l.id, { x: Math.max(-0.2, Math.min(1.2, nx)), y: Math.max(-0.2, Math.min(1.2, ny)) }, tag);
    });
  }
  el.view.addEventListener('pointerdown', (e) => {
    if (!current || cropping || showOriginal || e.button) return;
    document.activeElement?.blur();
    const [x, y, W, H] = at(e);
    if (tool === 'move') {
      const l = Layers.hit(current.ops.layers, W, H, x * W, y * H);
      selected = l?.id || null;
      if (l) { showTab('add'); moveLayer(e, el.view); }
      syncLayers(); placeLayerBox();
      return;
    }
    e.preventDefault();
    live = [[x, y]];
    const view = el.view.getContext('2d'), k = el.view.width, kh = el.view.height, wide = tool !== 'ink' ? +$(tool === 'heal' ? '#heal-size' : '#mask-size').value / 400 : +$('#ink-size').value / 1000;
    const paint = () => { const [a, b] = [live.at(-2) || live[0], live.at(-1)]; Object.assign(view, { lineCap: 'round', lineWidth: wide * k * (tool === 'ink' ? 1 : 2), strokeStyle: tool === 'restore' ? '#34c75966' : tool !== 'ink' ? '#ff3b3066' : $('#ink-color').value }); view.beginPath(); view.moveTo(a[0] * k, a[1] * kh); view.lineTo(b[0] * k + 0.1, b[1] * kh); view.stroke(); };
    paint();
    dragging(el.view, e, (ev) => { const [px, py] = at(ev), last = live.at(-1); if (Math.hypot((px - last[0]) * W, (py - last[1]) * H) > 2) { live.push([px, py]); paint(); } }, () => {
      const pts = live; live = null;
      if (tool === 'ink') {
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(0.002, Math.max(...xs) - x0), hh = Math.max(0.002, Math.max(...ys) - y0);
        edit((o) => o.layers.push(Layers.make('ink', { x: x0 + w / 2, y: y0 + hh / 2, w, h: hh, line: wide, color: $('#ink-color').value, points: pts.map((p) => [+((p[0] - x0) / w).toFixed(4), +((p[1] - y0) / hh).toFixed(4)]) })));
      } else if (tool === 'heal') healAlong(pts, wide);
      else { const keep = tool === 'restore', spots = sourceSpots(pts, wide, 0.3); if (spots.length) edit((o) => { if (o.bg) o.bg.marks = [...(o.bg.marks || []), ...spots.map((q) => [...q, keep ? 1 : 0])]; }); }
      render();
    });
  });
  function healAlong(pts, r) {
    const spots = sourceSpots(pts, r);
    if (!spots.length) return toast('Brush over the picture itself');
    edit((o) => o.heal.push(...spots));
  }
  function sourceSpots(pts, r, step = 0.6) {
    const spots = [], [w, hh] = [el.view.width, el.view.height];
    // Even spacing along the stroke, however fast the pointer moved.
    const gap = Math.max(1, r * w * step), path = [pts[0]];
    for (const p of pts.slice(1)) {
      const from = path.at(-1), d = Math.hypot((p[0] - from[0]) * w, (p[1] - from[1]) * hh), n = Math.floor(d / gap);
      for (let i = 1; i <= n; i++) path.push([from[0] + ((p[0] - from[0]) * i * gap) / d, from[1] + ((p[1] - from[1]) * i * gap) / d]);
    }
    for (const p of path) {
      const [sx, sy, scale] = toSource(current, current.ops, p[0], p[1]);
      if (sx > 0 && sy > 0 && sx < 1 && sy < 1) spots.push([+sx.toFixed(5), +sy.toFixed(5), +((r * natural(current).W) / scale).toFixed(5)]);
    }
    return spots;
  }
  el.view.addEventListener('pointermove', (e) => {
    const dot = $('#brush-dot');
    dot.hidden = tool === 'move' || e.pointerType === 'touch';
    if (dot.hidden) return;
    const [x, y, W, H] = at(e), d = tool !== 'ink' ? (+$(tool === 'heal' ? '#heal-size' : '#mask-size').value / 200) * W : (+$('#ink-size').value / 1000) * W;
    Object.assign(dot.style, { left: `${x * W - d / 2}px`, top: `${y * H - d / 2}px`, width: `${d}px`, height: `${d}px` });
  });
  el.view.addEventListener('pointerleave', () => { $('#brush-dot').hidden = true; });
  box.addEventListener('pointerdown', (e) => {
    const l = layerOf(), act = e.target.dataset.act;
    if (!l) return;
    document.activeElement?.blur(); // So arrow keys and Delete act on the picture, not in the text box.
    e.preventDefault(); e.stopPropagation();
    if (!act) {
      // A smaller thing on top of the selected one can still be picked.
      const [x, y, W, H] = at(e), over = Layers.hit(current.ops.layers, W, H, x * W, y * H);
      if (over && over.id !== l.id) { selected = over.id; syncLayers(); placeLayerBox(); }
      return moveLayer(e, box);
    }
    const start = clone(l), r = el.view.getBoundingClientRect(), cx = r.left + l.x * r.width, cy = r.top + l.y * r.height, d0 = Math.max(8, Math.hypot(e.clientX - cx, e.clientY - cy)), tag = `${act}${++drags}`;
    dragging(box, e, (ev) => {
      const dx = ev.clientX - cx, dy = ev.clientY - cy;
      if (act === 'turn') {
        let deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
        const step = ev.shiftKey ? 15 : 90, near = Math.round(deg / step) * step;
        if (ev.shiftKey || Math.abs(deg - near) < 3) deg = near;
        return patch(l.id, { rot: Math.round(((deg + 180 + 360) % 360) - 180) }, tag);
      }
      const k = Math.hypot(dx, dy) / d0;
      if (l.type === 'text') return patch(l.id, { size: Math.max(0.01, Math.min(0.6, start.size * k)) }, tag);
      if (l.type === 'image' || l.type === 'ink' || ev.shiftKey) return patch(l.id, { w: Math.max(0.01, start.w * k), ...(start.h ? { h: Math.max(0.005, start.h * k) } : {}) }, tag);
      const a = (-(l.rot || 0) * Math.PI) / 180, lx = Math.abs(dx * Math.cos(a) - dy * Math.sin(a)), ly = Math.abs(dx * Math.sin(a) + dy * Math.cos(a));
      patch(l.id, { w: Math.max(0.01, (2 * lx) / r.width), ...(l.type === 'arrow' || l.type === 'line' ? {} : { h: Math.max(0.01, (2 * ly) / r.height) }) }, tag);
    });
  });
  box.addEventListener('dblclick', () => $('#layer-props textarea')?.focus());
  function layerKey(e) {
    const l = layerOf();
    if (!l) { if (e.key === 'Escape' && tool !== 'move') setTool('move'); return; }
    const step = e.shiftKey ? 0.05 : 0.005, by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (by) { e.preventDefault(); patch(l.id, { x: l.x + by[0], y: l.y + by[1] }, 'nudge'); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeLayer(l.id); }
    else if (e.key === 'Escape') { selected = null; syncLayers(); placeLayerBox(); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateLayer(l.id); }
  }
  function duplicateLayer(id) { const l = clone(layerOf(id)); delete l.id; addLayer(l.type, { ...l, x: l.x + 0.04, y: l.y + 0.04 }); }
  const NAMES = { text: 'Text', image: 'Picture', rect: 'Box', ellipse: 'Oval', arrow: 'Arrow', line: 'Line', ink: 'Drawing', blur: 'Blur', pixel: 'Pixelate' };
  const ICON = { text: 'text', image: 'image', rect: 'square', ellipse: 'oval', arrow: 'arrow', line: 'line', ink: 'edit', blur: 'eye', pixel: 'grid' };
  let propsFor = null, syncProps = () => {};
  function syncLayers() {
    const list = current?.ops.layers || [], l = layerOf();
    if (selected && !l) selected = null;
    $('#layers').replaceChildren(...[...list].reverse().map((x) => h('div', { class: 'layer', 'aria-current': String(x.id === selected) },
      h('button', { class: 'pickit', onclick: () => { setTool('move'); selected = x.id; syncLayers(); placeLayerBox(); } }, icon(ICON[x.type]), h('span', {}, x.type === 'text' ? x.text.replace(/\n/g, ' ') : NAMES[x.type])),
      h('button', { class: 'btn ghost icon', title: 'Move up', 'aria-label': 'Move up', onclick: () => raise(x.id) }, icon('up')),
      h('button', { class: `btn ghost icon${x.hidden ? ' off' : ''}`, title: x.hidden ? 'Show' : 'Hide', 'aria-label': x.hidden ? 'Show' : 'Hide', onclick: () => { patch(x.id, { hidden: !x.hidden }); syncLayers(); } }, icon('eye')),
      h('button', { class: 'btn ghost icon', title: 'Delete', 'aria-label': 'Delete', onclick: () => removeLayer(x.id) }, icon('trash')))));
    $('#layers-sec').hidden = !list.length;
    if (propsFor !== selected) { propsFor = selected; buildProps(l); }
    if (l) syncProps(l);
    props.hidden = !l;
  }
  function raise(id) { edit((o) => { const i = o.layers.findIndex((l) => l.id === id); if (i < o.layers.length - 1) o.layers.splice(i + 1, 0, o.layers.splice(i, 1)[0]); }); syncLayers(); }
  function buildProps(l) {
    const syncs = [];
    syncProps = (now) => syncs.forEach((fn) => fn(now));
    if (!l) return props.replaceChildren();
    const id = l.id, rows = [];
    const slide = (label, key, min, max, k, unit = '') => {
      const out = h('output'), input = h('input', { type: 'range', min, max, 'aria-label': label, oninput: () => patch(id, { [key]: input.value / k }, key) });
      syncs.push((n) => { const v = Math.round((n[key] ?? 0) * k); if (+input.value !== v) { input.value = v; input.dispatchEvent(new Event('change')); } out.textContent = v + unit; });
      return h('div', { class: 'field' }, h('label', {}, label, out), input);
    };
    const colour = (label, key, start) => {
      const on = start && h('input', { type: 'checkbox', onchange: () => patch(id, { [key]: on.checked ? c.value : null }) }), c = h('input', { type: 'color', 'aria-label': label, oninput: () => patch(id, { [key]: c.value }, key) });
      c.value = l[key] || start || '#ffffff';
      syncs.push((n) => { if (n[key]) c.value = n[key]; if (on) on.checked = Boolean(n[key]); });
      return h('label', { class: 'check tint' }, on, c, label);
    };
    if (l.type === 'text') {
      const text = h('textarea', { class: 'input', rows: 2, 'aria-label': 'Text', oninput: () => patch(id, { text: text.value }, 'text') });
      const font = h('select', { class: 'input', 'aria-label': 'Font', onchange: () => patch(id, { font: font.value }) }, ...Object.keys(Layers.FONTS).map((f) => h('option', { value: f }, f)));
      syncs.push((n) => { if (document.activeElement !== text) text.value = n.text; font.value = n.font; });
      rows.push(text, font, h('div', { class: 'tints' }, colour('Colour', 'color'), colour('Outline', 'outline', '#000000'), colour('Behind', 'bg', '#000000')), slide('Size', 'size', 1, 40, 100, '%'));
    } else if (l.type === 'blur' || l.type === 'pixel') {
      const round = h('input', { type: 'checkbox', onchange: () => patch(id, { round: round.checked }) });
      syncs.push((n) => { round.checked = Boolean(n.round); });
      rows.push(slide('Strength', 'strength', 10, 100, 1), h('label', { class: 'check' }, round, 'Oval'));
    } else if (l.type !== 'image') {
      const row = [colour('Colour', 'color')];
      if (l.type === 'rect' || l.type === 'ellipse') { const f = h('input', { type: 'checkbox', onchange: () => patch(id, { fill: f.checked }) }); syncs.push((n) => { f.checked = Boolean(n.fill); }); row.push(h('label', { class: 'check' }, f, 'Filled')); }
      rows.push(h('div', { class: 'tints' }, ...row), slide('Thickness', 'line', 1, 60, 1000));
    }
    if (l.type !== 'blur' && l.type !== 'pixel') rows.push(slide('Strength', 'opacity', 5, 100, 100, '%'));
    rows.push(slide('Angle', 'rot', -180, 180, 1, '°'), h('div', { class: 'chips' }, h('button', { onclick: () => duplicateLayer(id) }, 'Duplicate'), h('button', { onclick: () => removeLayer(id) }, 'Delete')));
    props.replaceChildren(h('h3', {}, NAMES[l.type]), ...rows);
  }
  $('#add-text').onclick = () => { addLayer('text', { outline: '#000000' }); const t = $('#layer-props textarea'); t.focus(); t.select(); };
  $('#add-pic').onclick = async () => { const [f] = await pick({ accept: ACCEPT }); if (f) await task('Could not add the picture', async () => addLayer('image', { asset: await Layers.addAsset(f) })); };
  $('#shapes').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) addLayer(b.dataset.type); });
  $('#hiders').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) addLayer(b.dataset.type); });
  $('#draw').onclick = () => setTool(tool === 'ink' ? 'move' : 'ink');
  $('#heal').onclick = () => setTool(tool === 'heal' ? 'move' : 'heal');
  $('#stickers').append(...['😀', '😂', '😍', '😎', '🤔', '😱', '👍', '👏', '🙏', '💪', '🔥', '✨', '⭐', '❤️', '💯', '🎉', '✅', '❌', '⚠️', '➡️', '📍', '📸', '🎵', '☀️'].map((s) => h('button', { 'aria-label': `Add ${s}`, onclick: () => addLayer('text', { text: s, size: 0.18, font: 'Light' }) }, s)));
  const TEMPLATES = {
    meme: () => [['text', { text: 'TOP TEXT', font: 'Meme', size: 0.11, y: 0.1, outline: '#000000' }], ['text', { text: 'BOTTOM TEXT', font: 'Meme', size: 0.11, y: 0.9, outline: '#000000' }]],
    caption: () => [['rect', { x: 0.5, y: 0.93, w: 1.02, h: 0.15, fill: true, color: '#000000', opacity: 0.65, line: 0.001 }], ['text', { text: 'Your caption', size: 0.045, y: 0.93 }]],
    title: () => [['rect', { w: 1.02, h: 1.02, fill: true, color: '#000000', opacity: 0.4, line: 0.001 }], ['text', { text: 'Big title', font: 'Clean', size: 0.13, y: 0.46 }], ['text', { text: 'A short line below', font: 'Light', size: 0.045, y: 0.6 }]],
    quote: () => [['rect', { w: 0.86, h: 0.5, fill: true, color: '#ffffff', opacity: 0.9, line: 0.02 }], ['text', { text: '“Say something\nworth sharing.”', font: 'Serif', size: 0.07, y: 0.47, color: '#1c1c1e' }], ['text', { text: '— Your name', font: 'Light', size: 0.035, y: 0.66, color: '#1c1c1e' }]],
  };
  const useTemplate = (id) => { const made = TEMPLATES[id]().map(([t, p]) => Layers.make(t, p)); edit((o) => o.layers.push(...made)); setTool('move'); selected = made.find((l) => l.type === 'text').id; syncLayers(); render(); return made; };
  $('#templates').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) useTemplate(b.dataset.t); });

  // ---------- Canvas: shape for posting, background, frames ----------
  const SOCIAL = [
    { id: 'post', name: 'Portrait post', w: 1080, h: 1350 }, { id: 'square', name: 'Square', w: 1080, h: 1080 }, { id: 'story', name: 'Story, Reel, Short', w: 1080, h: 1920 },
    { id: 'thumb', name: 'YouTube thumbnail', w: 1280, h: 720 }, { id: 'wide', name: 'X post', w: 1600, h: 900 }, { id: 'link', name: 'Link preview', w: 1200, h: 630 }, { id: 'pin', name: 'Pinterest pin', w: 1000, h: 1500 },
  ];
  const CANVAS = { ratio: 0, pad: 0, bg: 'blur', a: '#ffffff', b: '#ffb347', radius: 0, shadow: false, chrome: '' };
  let fillMode = 'fit';
  function shaped(o, img, s, mode) {
    const ratio = s.w / s.h;
    if (mode === 'fill') {
      const [ow, oh] = orientedSize(img, o);
      let w = ow, hh = w / ratio;
      if (hh > oh) { hh = oh; w = hh * ratio; }
      o.crop = { x: Math.round((ow - w) / 2), y: Math.round((oh - hh) / 2), w: Math.round(w), h: Math.round(hh) };
    } else if (o.canvas?.ratio) o.crop = null; // Undo an earlier fill.
    o.canvas = { ...CANVAS, ...o.canvas, ratio };
    o.size = { mode: 'exact', w: s.w, h: s.h };
    return o;
  }
  const setCanvas = (change, tag) => edit((o) => { o.canvas = { ...CANVAS, ...o.canvas, ...change }; if (!o.canvas.ratio && o.size.mode === 'exact') o.size = { mode: 'scale', s: 1 }; }, tag ? { merge: `c-${tag}` } : {});
  $('#social').append(h('button', { 'data-s': '', onclick: () => edit((o) => { if (o.canvas) o.canvas.ratio = 0; o.crop = null; o.size = { mode: 'scale', s: 1 }; }) }, h('i', { style: { aspectRatio: '1.3', borderStyle: 'dashed' } }), 'Original'),
    ...SOCIAL.map((s) => h('button', { 'data-s': s.id, title: `${s.w} × ${s.h}`, onclick: () => edit((o) => shaped(o, current, s, fillMode)) }, h('i', { style: { aspectRatio: `${s.w} / ${s.h}` } }), s.name)));
  const fitSeg = Studio.seg($('#fit-mode'), (v) => { fillMode = v; const s = SOCIAL.find((x) => x.w === current?.ops.size.w && x.h === current?.ops.size.h); if (s) edit((o) => shaped(o, current, s, v)); });
  $('#c-bg').addEventListener('change', (e) => setCanvas({ bg: e.target.value }));
  $('#c-a').addEventListener('input', (e) => setCanvas({ a: e.target.value }, 'a'));
  $('#c-b').addEventListener('input', (e) => setCanvas({ b: e.target.value }, 'b'));
  $('#c-pad').addEventListener('input', (e) => setCanvas({ pad: +e.target.value }, 'pad'));
  $('#c-radius').addEventListener('input', (e) => setCanvas({ radius: +e.target.value }, 'radius'));
  $('#c-shadow').addEventListener('change', (e) => setCanvas({ shadow: e.target.checked }));
  $('#chrome').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setCanvas({ chrome: b.dataset.c, ...(b.dataset.c && !current.ops.canvas?.pad ? { pad: 6, shadow: true, bg: 'gradient', a: '#6a8dff', b: '#c26bff' } : {}) }); });

  function syncPanels() {
    if (!current) return;
    const o = current.ops, c = { ...CANVAS, ...o.canvas };
    const set = (id, v, unit = '') => { const e = $('#' + id); if (+e.value !== v) { e.value = v; e.dispatchEvent(new Event('change')); } const out = $('#o-' + id); if (out) out.textContent = v + unit; };
    set('g-straight', o.straight, '°'); set('g-tiltv', o.tiltV); set('g-tilth', o.tiltH);
    set('c-pad', c.pad, '%'); set('c-radius', c.radius);
    if (o.look) set('look-k', Math.round(o.look.k * 100));
    $('#look-row').hidden = !o.look;
    $('#c-bg').value = c.bg; $('#c-a').value = c.a; $('#c-b').value = c.b; $('#c-shadow').checked = c.shadow;
    $('#c-a').hidden = c.bg !== 'color' && c.bg !== 'gradient'; $('#c-b').hidden = c.bg !== 'gradient';
    for (const b of $('#chrome').children) b.setAttribute('aria-pressed', String(b.dataset.c === c.chrome));
    for (const b of $('#social').children) { const s = SOCIAL.find((x) => x.id === b.dataset.s); b.setAttribute('aria-pressed', String(s ? Boolean(c.ratio) && s.w === o.size.w && s.h === o.size.h : !c.ratio)); }
    $('#heal-undo').disabled = !o.heal.length;
    $('#bg-edit').hidden = !o.bg;
    if (!o.bg && (tool === 'erase' || tool === 'restore')) setTool('move');
    if (o.bg) { $('#bg-mode').value = o.bg.mode; $('#bg-color').value = o.bg.color; $('#bg-color').hidden = o.bg.mode !== 'color'; $('#bg-amount-row').hidden = o.bg.mode !== 'blur'; set('bg-amount', o.bg.amount); }
    $('#collage-open').hidden = images.length < 2;
    if (o.bg?.mode === 'cut' || (o.canvas?.bg === 'none')) { if (exportOpts.type === 'image/jpeg') fmt.set('image/png'); }
    drawLooks(); syncLayers();
  }
  $('#heal-undo').onclick = () => edit((o) => { o.heal = []; });

  // ---------- Background ----------
  let finder = null;
  /** MediaPipe's person finder. Its files load once, from this site, the first time it is used. */
  function personFinder() {
    finder ||= (async () => {
      const urls = {};
      await Promise.all(['selfie_segmentation.js', 'selfie_segmentation.tflite', 'selfie_segmentation.binarypb', 'selfie_segmentation_solution_simd_wasm_bin.js', 'selfie_segmentation_solution_simd_wasm_bin.wasm'].map(async (f) => {
        const type = f.endsWith('.js') ? 'text/javascript' : f.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
        urls[f] = URL.createObjectURL(new Blob([await (await Studio.asset(`assets/${f}`)).arrayBuffer()], { type }));
      }));
      await new Promise((ok, no) => document.head.append(h('script', { src: urls['selfie_segmentation.js'], onload: ok, onerror: () => no(new Error('The person finder could not start')) })));
      const seg = new window.SelfieSegmentation({ locateFile: (f) => urls[f] || f });
      seg.setOptions({ modelSelection: 0 });
      await seg.initialize();
      return seg;
    })().catch((err) => { finder = null; throw err; });
    return finder;
  }
  async function findSubject(img, how, tolerance = 30) {
    const { width, height } = img.bitmap, k = Math.min(1, 1400 / Math.max(width, height)), c = canvasOf(width * k, height * k), w = c.width, hh = c.height, g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img.bitmap, 0, 0, w, hh);
    const px = g.getImageData(0, 0, w, hh), light = new Float32Array(w * hh);
    for (let i = 0; i < light.length; i++) light[i] = (0.299 * px.data[i * 4] + 0.587 * px.data[i * 4 + 1] + 0.114 * px.data[i * 4 + 2]) / 255;
    let mask;
    if (how === 'plain') mask = Pixels.plain(px.data, w, hh, tolerance);
    else {
      const seg = await personFinder(), found = await new Promise((ok, no) => { seg.onResults((r) => ok(r.segmentationMask)); seg.send({ image: c }).catch(no); });
      const m = canvasOf(w, hh), q = m.getContext('2d');
      q.imageSmoothingQuality = 'high'; q.drawImage(found, 0, 0, w, hh);
      const d = q.getImageData(0, 0, w, hh).data;
      mask = new Float32Array(w * hh);
      for (let i = 0; i < mask.length; i++) mask[i] = d[i * 4 + 3] / 255;
    }
    const kept = mask.reduce((a, b) => a + b, 0) / mask.length;
    if (kept < 0.01) throw new Error(how === 'plain' ? 'Everything looked like background. Try a lower tolerance.' : 'No person was found. For things on a plain background, use Plain background.');
    if (kept > 0.995) throw new Error('No background was found');
    mask = Pixels.refine(mask, light, w, hh, how === 'plain' ? 2 : 6, how === 'plain' ? 1e-2 : 1e-3);
    for (let i = 0; i < mask.length; i++) px.data[i * 4 + 3] = Math.round(mask[i] * 255);
    g.putImageData(px, 0, 0);
    img.mask = c;
    img.maskSeq = (img.maskSeq || 0) + 1;
  }
  async function cutOut(how, tolerance) {
    const img = current;
    await findSubject(img, how, tolerance);
    if (img !== current) return;
    edit((o) => { o.bg = { mode: 'cut', color: '#ffffff', amount: 40, ...o.bg, marks: [] }; });
    render();
  }
  $('#bg-person').onclick = () => task('Could not find the person', () => cutOut('person'));
  $('#bg-plain').onclick = () => task('Could not remove the background', () => cutOut('plain', +$('#bg-tol').value));
  $('#bg-keep').onclick = () => { setTool('move'); edit((o) => { o.bg = null; }); };
  const setBg = (change, tag) => edit((o) => { if (o.bg) Object.assign(o.bg, change); }, tag ? { merge: `bg-${tag}` } : {});
  $('#bg-mode').addEventListener('change', async (e) => {
    const mode = e.target.value;
    if (mode !== 'image') return setBg({ mode });
    const [f] = await pick({ accept: ACCEPT });
    if (f) await task('Could not use the picture', async () => setBg({ mode, asset: await Layers.addAsset(f) })); else syncPanels();
  });
  $('#bg-color').addEventListener('input', (e) => setBg({ color: e.target.value }, 'color'));
  $('#bg-amount').addEventListener('input', (e) => setBg({ amount: +e.target.value }, 'amount'));
  for (const id of ['erase', 'restore']) $('#' + id).onclick = () => setTool(tool === id ? 'move' : id);

  // ---------- Capture, paste and new ----------
  const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '-');
  const toFile = async (canvas, name, type = 'image/png') => new File([await new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('The picture is too large'))), type, 0.95))], name, { type });
  function dialog(title, ...body) {
    const d = h('dialog', { class: 'info-dialog short', 'aria-label': title }, h('header', {}, h('b', {}, title), h('button', { class: 'btn ghost icon', 'aria-label': 'Close', onclick: () => d.close() }, icon('x'))), ...body);
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    d.showModal();
    return d;
  }
  async function camera() {
    let cap = null, facing = 'user', last = null, d = null;
    const view = h('canvas'), wait = h('select', { class: 'input', 'aria-label': 'Timer' }, h('option', { value: '0' }, 'No timer'), h('option', { value: '3' }, '3 seconds'), h('option', { value: '10' }, '10 seconds')), count = h('b', { class: 'count' });
    const start = async () => {
      cap = await host.capture('camera', {
        facing,
        onframe(frame) {
          if (view.width !== frame.width || view.height !== frame.height) { view.width = frame.width; view.height = frame.height; }
          const g = view.getContext('2d');
          g.setTransform(facing === 'user' ? -1 : 1, 0, 0, 1, facing === 'user' ? frame.width : 0, 0);
          g.drawImage(frame, 0, 0);
          last = true;
        },
        onend() { if (d?.open && !switching) d.close(); },
      });
    };
    let switching = false;
    await start();
    const turn = async () => {
      switching = true;
      facing = facing === 'user' ? 'environment' : 'user';
      try { await start(); } catch { d.close(); toast('There is no other camera'); } finally { switching = false; }
    };
    const shoot = async () => {
      for (let n = +wait.value; n > 0 && d.open; n--) { count.textContent = n; await new Promise((ok) => setTimeout(ok, 1000)); }
      count.textContent = '';
      if (!d.open || !last) return;
      const file = await toFile(view, `Photo ${stamp()}.jpg`, 'image/jpeg');
      d.close();
      await addFiles([file]);
    };
    d = dialog('Take a photo', h('div', { class: 'cam' }, view, count), h('footer', {}, wait, h('button', { class: 'btn', onclick: turn }, 'Switch camera'), h('span', { class: 'grow' }), h('button', { class: 'btn primary', onclick: () => shoot().catch((e) => toast(e.message, 'error')) }, icon('camera'), 'Take photo')));
    d.addEventListener('close', () => cap?.stop());
  }
  async function screen() {
    let n = 0, cap = null;
    const file = await new Promise((ok, no) => {
      host.capture('screen', {
        async onframe(frame) {
          if (++n !== 12) return; // Half a second, so the browser's own picker is off the screen.
          const c = canvasOf(frame.width, frame.height);
          c.getContext('2d').drawImage(frame, 0, 0);
          ok(await toFile(c, `Screenshot ${stamp()}.png`));
        },
        onend: () => ok(null),
      }).then((c) => { cap = c; }, no);
    }).finally(() => cap?.stop());
    if (file) await addFiles([file]);
  }
  const denied = (what) => (e) => (e.code === 'ECANCELED' ? null : e.code === 'EACCES' ? toast(`${what} was not allowed`) : toast(`${what} is not available here`, 'error'));
  const blank = async (w = 1080, hh = 1080, color = '#ffffff') => { const c = canvasOf(w, hh), g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, w, hh); await addFiles([await toFile(c, 'New picture.png')]); };
  for (const b of $$('[data-new]')) b.addEventListener('click', () => ({ camera: () => camera().catch(denied('The camera')), screen: () => screen().catch(denied('Screen capture')), blank: () => blank(), open: () => openPicker() })[b.dataset.new]());
  if (!navigator.mediaDevices?.getDisplayMedia) for (const b of $$('[data-new="screen"]')) b.hidden = true;
  addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length || e.target.closest?.('dialog')) return;
    e.preventDefault();
    if (!current) return addFiles(files.map((f) => new File([f], `Pasted ${stamp()}.png`, { type: f.type })));
    task('Could not paste', async () => { for (const f of files) addLayer('image', { asset: await Layers.addAsset(f) }); });
  });

  // ---------- Collage and carousel ----------
  function makeCollage({ style = 'grid', gap = 2, radius = 0, color = '#ffffff', ratio = 1, side = 2160 } = {}) {
    const list = images.slice(0, 9), W = ratio >= 1 ? side : side * ratio, H = W / ratio, c = canvasOf(W, H), g = c.getContext('2d'), pad = (gap / 100) * side;
    g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
    Pixels.collage(list.length, style).forEach((cell, i) => {
      const x = pad / 2 + cell.x * (W - pad) + pad / 2, y = pad / 2 + cell.y * (H - pad) + pad / 2, w = cell.w * (W - pad) - pad, hh = cell.h * (H - pad) - pad;
      if (w < 1 || hh < 1) return;
      const [ow, oh] = outputSize(list[i]), k = Math.min(1, Math.max(w / ow, hh / oh)), pic = compose(list[i], list[i].ops, Math.max(1, ow * k), Math.max(1, oh * k));
      g.save(); g.beginPath(); g.roundRect(x, y, w, hh, (radius / 100) * Math.min(w, hh)); g.clip(); cover(g, pic, w, hh, x, y); g.restore();
    });
    return c;
  }
  $('#collage-open').onclick = () => {
    const o = { style: 'grid', gap: 2, radius: 0, color: '#ffffff', ratio: 1 }, view = h('div', { class: 'collage' });
    const show = () => view.replaceChildren(makeCollage({ ...o, side: 640 }));
    const choose = (key, options) => h('select', { class: 'input', 'aria-label': key, onchange: (e) => { o[key] = key === 'ratio' ? +e.target.value : e.target.value; show(); } }, ...options.map(([v, t]) => h('option', { value: v }, t)));
    const slide = (label, key, max) => h('div', { class: 'field' }, h('label', {}, label), h('input', { type: 'range', min: 0, max, 'aria-label': label, oninput: (e) => { o[key] = +e.target.value; show(); }, value: String(o[key]) }));
    const d = dialog('Make a collage', view, h('footer', {}, choose('style', [['grid', 'Grid'], ['feature', 'One large'], ['row', 'Side by side'], ['column', 'Stacked']]), choose('ratio', [[1, 'Square'], [0.8, 'Portrait 4:5'], [0.5625, 'Story 9:16'], [1.7778, 'Wide 16:9']]),
      slide('Space', 'gap', 8), slide('Round corners', 'radius', 50), h('input', { type: 'color', 'aria-label': 'Background', value: '#ffffff', oninput: (e) => { o.color = e.target.value; show(); } }), h('span', { class: 'grow' }),
      h('button', { class: 'btn primary', onclick: () => task('Could not make the collage', async () => { const f = await toFile(makeCollage(o), 'Collage.png'); d.close(); await addFiles([f]); }) }, 'Make collage')));
    show();
  };
  const toBlob = (c, opts = exportOpts) => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('This browser cannot save that format'))), opts.type, opts.type === 'image/png' ? undefined : opts.quality));
  const zipOf = async (parts) => new Blob([fflate.zipSync(Object.fromEntries(await Promise.all(parts.map(async ([n, b]) => [n, new Uint8Array(await b.arrayBuffer())]))), { level: 0 })], { type: 'application/zip' });
  async function slides(n, opts = exportOpts) {
    const [tw, th] = outputSize(current), pic = compose(current, current.ops, tw, th, { opaque: opts.type === 'image/jpeg' ? opts.bg : null }), out = [];
    for (let i = 0; i < n; i++) { const x0 = Math.round((i * tw) / n), c = canvasOf(Math.round(((i + 1) * tw) / n) - x0, th); c.getContext('2d').drawImage(pic, -x0, 0); out.push([`${outName()}-${i + 1}.${EXT[opts.type]}`, await toBlob(c, opts)]); }
    return out;
  }
  async function sizes(ids, mode = fillMode, opts = exportOpts) {
    return Promise.all(SOCIAL.filter((s) => ids.includes(s.id)).map(async (s) => [`${outName()}-${s.id}-${s.w}x${s.h}.${EXT[opts.type]}`, await encode(current, shaped(clone(current.ops), current, s, mode), opts)]));
  }
  $('#split').onclick = () => task('Could not split', async () => Studio.output(await zipOf(await slides(Math.max(2, Math.min(10, +$('#split-n').value || 3)))), `${outName()}-slides.zip`, { document: false }));
  $('#sizes').append(...SOCIAL.map((s) => h('label', { class: 'check' }, h('input', { type: 'checkbox', value: s.id }), `${s.name} · ${s.w}×${s.h}`)));
  $('#sizes-save').onclick = () => {
    const ids = $$('#sizes input:checked').map((i) => i.value);
    if (!ids.length) return toast('Tick the sizes you want');
    task('Could not save the sizes', async () => Studio.output(await zipOf(await sizes(ids)), `${outName()}-sizes.zip`, { document: false }));
  };
  $('#copy').onclick = () => current && navigator.clipboard.write([new ClipboardItem({ 'image/png': encode(current, current.ops, { type: 'image/png' }) })]).then(() => toast('Copied'), () => toast('This browser does not allow copying pictures here', 'error'));
  const canShare = (() => { try { return navigator.canShare?.({ files: [new File(['x'], 'x.png', { type: 'image/png' })] }); } catch { return false; } })();
  $('#share').hidden = !canShare;
  $('#share').onclick = () => current && task('Could not share', async () => { const b = await encode(current); await navigator.share({ files: [new File([b], `${outName()}.${EXT[exportOpts.type]}`, { type: b.type })] }).catch((e) => { if (e.name !== 'AbortError') throw e; }); });
  onDrop((files) => addFiles(files), { accept: ACCEPT, label: 'Drop images to open them' });
  host.onOpen((file) => addFiles([file]));
  const closeAll = () => { while (images.length) closeImage(images[0]); };
  Studio.useLibrary({
    accept: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'svg', 'zip'],
    async open(file) { closeAll(); await addFiles([file]); },
    close: closeAll,
    onRename: (name) => { el.name.value = name; PhyTitlebar.refresh(); },
  });
  Studio.useFileInfo({ file: () => current?.file, onSaved(file) { current.file = file; current.name = file.name; render(); } });
  render();

  // ---------- Agent tools (see mcp.json) ----------
  const need = () => { if (!current) throw new Error('No image is open. Use open first.'); return current; };
  const info = (img = current) => img && {
    name: img.name, width: img.bitmap.width, height: img.bitmap.height, bytes: img.file.size, type: img.file.type,
    edits: img.ops, output_size: outputSize(img), current: img === current,
  };
  Studio.tools({
    describe: () => ({ images: images.map((i) => info(i)), export: exportOpts }),
    async open({ path }) {
      await addFiles([await Studio.fileArg(path)]);
      return info();
    },
    select({ index }) {
      const img = images[index - 1];
      if (!img) throw new Error(`There are ${images.length} images`);
      select(img);
      return info();
    },
    transform({ rotate: deg = 0, flip_horizontal, flip_vertical }) {
      need();
      if (deg % 90) throw new Error('rotate must be a multiple of 90');
      if (deg) rotate(deg);
      if (flip_horizontal) $('#flip-h').click();
      if (flip_vertical) $('#flip-v').click();
      return info();
    },
    crop({ x = 0, y = 0, width, height, aspect }) {
      const img = need();
      const [ow, oh] = orientedSize(img);
      let w = width ?? ow, hh = height ?? oh;
      if (aspect) {
        const [a, b] = String(aspect).split(':').map(Number);
        if (!(a > 0 && b > 0)) throw new Error('aspect looks like "16:9"');
        w = ow; hh = (w * b) / a;
        if (hh > oh) { hh = oh; w = (hh * a) / b; }
        x = (ow - w) / 2; y = (oh - hh) / 2;
      }
      if (x < 0 || y < 0 || w < 1 || hh < 1 || x + w > ow + 0.5 || y + hh > oh + 0.5) throw new Error(`The crop must fit inside ${ow}×${oh}`);
      cropping = null;
      edit((o) => { o.crop = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(hh) }; });
      return info();
    },
    adjust(input) {
      need();
      edit((o) => {
        for (const k of ['brightness', 'contrast', 'saturation', 'warmth', 'highlights', 'shadows']) {
          if (input[k] != null) o.adj[{ brightness: 'bright', contrast: 'contrast', saturation: 'sat', warmth: 'warm', highlights: 'high', shadows: 'shadow' }[k]] = Math.max(-100, Math.min(100, +input[k]));
        }
        for (const [k, key] of [['sharpness', 'sharp'], ['vignette', 'vig'], ['grain', 'grain']]) if (input[k] != null) o.adj[key] = Math.max(0, Math.min(100, +input[k]));
        if (input.straighten != null) o.straight = Math.max(-45, Math.min(45, +input.straighten));
        if (input.tilt_vertical != null) o.tiltV = Math.max(-100, Math.min(100, +input.tilt_vertical));
        if (input.tilt_horizontal != null) o.tiltH = Math.max(-100, Math.min(100, +input.tilt_horizontal));
        if (input.blur != null) o.adj.blur = Math.max(0, Math.min(20, +input.blur));
        if (input.black_and_white != null) o.adj.bw = !!input.black_and_white;
        if (input.sepia != null) o.adj.sepia = !!input.sepia;
      });
      return info();
    },
    resize({ width, height, percent, max_side }) {
      const img = need();
      const { W, H } = natural(img), c = { w: W, h: H };
      edit((o) => {
        if (percent) o.size = { mode: 'scale', s: percent / 100 };
        else if (max_side) o.size = { mode: 'max', px: max_side };
        else if (width && height) o.size = { mode: 'exact', w: width, h: height };
        else if (width) o.size = { mode: 'scale', s: width / c.w };
        else if (height) o.size = { mode: 'scale', s: height / c.h };
      });
      return info();
    },
    auto_enhance() { need(); autoEnhance(); return info(); },
    look({ name = '', strength = 100 }) {
      need();
      if (name && !Pixels.LOOKS.some((l) => l.id === name)) throw new Error(`name must be one of: ${Pixels.LOOKS.map((l) => l.id).join(', ')}`);
      edit((o) => { o.look = name ? { id: name, k: Math.max(0, Math.min(1, strength / 100)) } : null; });
      return info();
    },
    async add_layer({ type, text, path, x, y, size, width, height, rotate: rot, opacity, color, background, outline, font, fill, strength, thickness, round, points }) {
      need();
      if (!Layers.DEFAULTS[type]) throw new Error(`type must be one of: ${Object.keys(Layers.DEFAULTS).join(', ')}`);
      if (font && !Layers.FONTS[font]) throw new Error(`font must be one of: ${Object.keys(Layers.FONTS).join(', ')}`);
      const p = { text, x, y, size, w: width, h: height, rot, opacity, color, bg: background, outline, font, fill, strength, line: thickness, round };
      for (const k of Object.keys(p)) if (p[k] == null) delete p[k];
      if (type === 'image') { if (!path) throw new Error('A picture needs a path'); p.asset = await Layers.addAsset(await Studio.fileArg(path)); }
      if (type === 'ink') {
        if (!Array.isArray(points) || !points.length || !points.every((q) => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite))) throw new Error('ink needs points: [[x, y], …] from 0 to 1');
        const xs = points.map((q) => q[0]), ys = points.map((q) => q[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(0.002, Math.max(...xs) - x0), hh = Math.max(0.002, Math.max(...ys) - y0);
        Object.assign(p, { x: x0 + w / 2, y: y0 + hh / 2, w, h: hh, points: points.map((q) => [(q[0] - x0) / w, (q[1] - y0) / hh]) });
      }
      return { layer: addLayer(type, p) };
    },
    update_layer({ id, x, y, rotate: rot, opacity, text, size, width, height, color, hidden }) {
      need();
      if (!layerOf(id)) throw new Error('There is no layer with that id. describe lists them.');
      const p = { x, y, rot, opacity, text, size, w: width, h: height, color, hidden };
      for (const k of Object.keys(p)) if (p[k] == null) delete p[k];
      patch(id, p); syncLayers();
      return { layer: layerOf(id) };
    },
    remove_layer({ id }) { need(); if (!layerOf(id)) throw new Error('There is no layer with that id'); removeLayer(id); return info(); },
    template({ name }) { need(); if (!TEMPLATES[name]) throw new Error(`name must be one of: ${Object.keys(TEMPLATES).join(', ')}`); return { layers: useTemplate(name) }; },
    canvas({ size, fit, background, color, color2, padding, corner_radius, shadow, frame }) {
      const img = need(), s = size && SOCIAL.find((q) => q.id === size);
      if (size && size !== 'original' && !s) throw new Error(`size must be original or one of: ${SOCIAL.map((q) => q.id).join(', ')}`);
      edit((o) => {
        if (s) shaped(o, img, s, fit || 'fit');
        if (size === 'original') { o.canvas = null; o.crop = null; o.size = { mode: 'scale', s: 1 }; }
        const p = { bg: background, a: color, b: color2, pad: padding, radius: corner_radius, shadow, chrome: frame === 'none' ? '' : frame };
        for (const k of Object.keys(p)) if (p[k] == null) delete p[k];
        if (Object.keys(p).length) { o.canvas = { ...CANVAS, ...o.canvas, ...p }; if (!o.canvas.ratio && o.size.mode === 'exact') o.size = { mode: 'scale', s: 1 }; }
      });
      return info();
    },
    retouch({ x, y, radius = 0.02 }) { need(); if (![x, y].every((v) => v >= 0 && v <= 1)) throw new Error('x and y go from 0 to 1 on the finished picture'); healAlong([[x, y]], Math.max(0.002, Math.min(0.15, radius))); return info(); },
    async background({ find, mode, color, amount, path, tolerance = 30, remove }) {
      const img = need();
      if (remove) { edit((o) => { o.bg = null; }); return info(); }
      if (find && !['person', 'plain'].includes(find)) throw new Error('find must be person or plain');
      if (find || !img.mask) await findSubject(img, find || 'person', Math.max(5, Math.min(100, +tolerance || 30)));
      const asset = path ? await Layers.addAsset(await Studio.fileArg(path)) : undefined, m = mode || (path ? 'image' : undefined);
      if (m && !['cut', 'blur', 'color', 'image'].includes(m)) throw new Error('mode must be cut, blur, color or image');
      if (m === 'image' && !asset && !img.ops.bg?.asset) throw new Error('image needs a path');
      edit((o) => { o.bg = { mode: 'cut', color: '#ffffff', amount: 40, ...o.bg, ...(find ? { marks: [] } : {}), ...(m ? { mode: m } : {}), ...(color ? { color } : {}), ...(amount != null ? { amount: Math.max(5, Math.min(100, +amount)) } : {}), ...(asset ? { asset } : {}) }; });
      return info();
    },
    async collage(o) { if (images.length < 2) throw new Error('Open at least two pictures first'); await addFiles([await toFile(makeCollage({ ...o, ratio: Math.max(0.2, Math.min(5, +o.ratio || 1)) }), 'Collage.png')]); return info(); },
    async new_picture({ width = 1080, height = 1080, color = '#ffffff' }) { if (!(width >= 1 && height >= 1 && width <= 8000 && height <= 8000)) throw new Error('Sizes go from 1 to 8000'); await blank(width, height, color); return info(); },
    async split_carousel({ slides: n = 3 }) { need(); if (!(n >= 2 && n <= 10)) throw new Error('slides goes from 2 to 10'); const out = []; for (const [name, b] of await slides(Math.round(n))) out.push(await Studio.saveResult(b, name)); return { files: out }; },
    async export_sizes({ sizes: ids, fit = 'fit' }) { need(); const out = []; for (const [name, b] of await sizes(ids || [], fit)) out.push(await Studio.saveResult(b, name)); if (!out.length) throw new Error(`sizes must hold one or more of: ${SOCIAL.map((q) => q.id).join(', ')}`); return { files: out }; },
    async watermark(input) { need(); const m = await Studio.markFrom(input); edit((o) => { o.wm = m; }); return info(); },
    reset() { need(); edit((o) => Object.assign(o, freshOps())); return info(); },
    async preview({ width = 800 }) {
      const img = need();
      const [ow, oh] = outputSize(img);
      const k = Math.min(1, width / ow);
      const pic = compose(img, img.ops, Math.round(ow * k), Math.round(oh * k));
      return { image: await Studio.blobToDataUrl(await new Promise((r) => pic.toBlob(r, 'image/png'))) };
    },
    async save({ format = 'jpeg', quality = 85, name, all = false }) {
      const type = 'image/' + (format === 'jpg' ? 'jpeg' : format);
      if (!EXT[type]) throw new Error('format must be jpeg, png, webp or avif');
      const opts = { ...exportOpts, type, quality: quality / 100 };
      const list = all ? images : [need()];
      const saved = [];
      for (const img of list) {
        const blob = await encode(img, all ? opsFor(img, current.ops) : img.ops, opts);
        const base = !all && name ? String(name).replace(/\.[a-z0-9]+$/i, '') : baseName(img.name) + (all ? '' : '-edited');
        saved.push(await Studio.saveResult(blob, `${base}.${EXT[type]}`));
      }
      return { files: saved };
    },
  });
})();
