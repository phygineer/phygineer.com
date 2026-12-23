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
    adj: { bright: 0, contrast: 0, sat: 0, warm: 0, blur: 0, bw: false, sepia: false },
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
  function outputSize(img, ops = img.ops) {
    const c = cropRect(img, ops);
    const s = ops.size;
    if (s.mode === 'exact') return [Math.max(1, Math.round(s.w)), Math.max(1, Math.round(s.h))];
    let k = s.mode === 'max' ? Math.min(1, s.px / Math.max(c.w, c.h)) : s.s;
    return [Math.max(1, Math.round(c.w * k)), Math.max(1, Math.round(c.h * k))];
  }
  function rotate(by) {
    edit((o) => {
      o.rot = ((o.rot + by) % 360 + 360) % 360;
      o.crop = null;
      if (o.size.mode === 'exact') o.size = { mode: 'exact', w: o.size.h, h: o.size.w };
    });
  }

  // ---------- Rendering ----------
  // Draw the oriented (rotated/flipped) source at `scale` onto a new canvas.
  function oriented(img, ops, scale) {
    const [w, hgt] = orientedSize(img, ops);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(hgt * scale));
    const ctx = c.getContext('2d');
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((ops.rot * Math.PI) / 180);
    ctx.scale(ops.flipH ? -1 : 1, ops.flipV ? -1 : 1);
    const bw = img.bitmap.width * scale, bh = img.bitmap.height * scale;
    ctx.drawImage(img.bitmap, -bw / 2, -bh / 2, bw, bh);
    return c;
  }
  function filterString(a, pxScale) {
    const parts = [];
    if (a.bright) parts.push(`brightness(${1 + a.bright / 100})`);
    if (a.contrast) parts.push(`contrast(${1 + a.contrast / 100})`);
    if (a.sat) parts.push(`saturate(${1 + a.sat / 100})`);
    if (a.bw) parts.push('grayscale(1)');
    if (a.sepia) parts.push('sepia(0.85)');
    if (a.blur) parts.push(`blur(${(a.blur * pxScale).toFixed(2)}px)`);
    return parts.join(' ') || 'none';
  }
  // Compose the final picture: oriented source -> crop -> adjust -> resize to (tw, th).
  function compose(img, ops, tw, th, { opaque = null, skipCrop = false, plain = false } = {}) {
    const crop = skipCrop ? { ...cropRect(img, { ...ops, crop: null }) } : cropRect(img, ops);
    const k = Math.min(1, (tw / crop.w) * 1.0001);
    const src = oriented(img, ops, k);
    const out = document.createElement('canvas');
    out.width = tw; out.height = th;
    const ctx = out.getContext('2d');
    if (opaque) { ctx.fillStyle = opaque; ctx.fillRect(0, 0, tw, th); }
    if (!plain) ctx.filter = filterString(ops.adj, tw / crop.w);
    ctx.drawImage(src, crop.x * k, crop.y * k, crop.w * k, crop.h * k, 0, 0, tw, th);
    ctx.filter = 'none';
    if (!plain && ops.adj.warm) {
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = Math.abs(ops.adj.warm) / 160;
      ctx.fillStyle = ops.adj.warm > 0 ? '#ff8a1f' : '#1f7bff';
      ctx.fillRect(0, 0, tw, th);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.globalAlpha = 1;
      ctx.drawImage(src, crop.x * k, crop.y * k, crop.w * k, crop.h * k, 0, 0, tw, th); // keep transparency
      ctx.globalCompositeOperation = 'source-over';
    }
    if (!plain && !skipCrop) Watermark.draw(ctx, tw, th, ops.wm);
    return out;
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
    $('#doc-name').textContent = current ? `${current.bitmap.width}×${current.bitmap.height}` : '';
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
    const full = cropping ? cropRect(current, { ...ops, crop: null }) : cropRect(current, ops);
    const fit = Math.min(1, maxW / full.w, maxH / full.h);
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const tw = Math.max(1, Math.round(full.w * fit * dpr)), th = Math.max(1, Math.round(full.h * fit * dpr));
    const pic = compose(current, ops, tw, th, { skipCrop: !!cropping, plain: showOriginal });
    el.view.width = tw; el.view.height = th;
    el.view.style.width = tw / dpr + 'px';
    el.view.style.height = th / dpr + 'px';
    el.view.getContext('2d').drawImage(pic, 0, 0);
    placeCropBox();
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
  const sliders = { bright: 'a-bright', contrast: 'a-contrast', sat: 'a-sat', warm: 'a-warm', blur: 'a-blur' };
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
  $('#f-reset').onclick = () => edit((o) => { o.adj = freshOps().adj; });

  const wIn = $('#w'), hIn = $('#hgt');
  function onSizeInput(which) {
    const c = cropRect(current);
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
    if (e.target.closest('input, textarea, select') || !current) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (e.key === 'c' && !mod) cropping ? applyCrop() : startCrop();
    else if (e.key === 'Enter' && cropping) applyCrop();
    else if (e.key === 'Escape' && cropping) { cropping = null; render(); }
  });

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
        for (const k of ['brightness', 'contrast', 'saturation', 'warmth']) {
          if (input[k] != null) o.adj[{ brightness: 'bright', contrast: 'contrast', saturation: 'sat', warmth: 'warm' }[k]] = Math.max(-100, Math.min(100, +input[k]));
        }
        if (input.blur != null) o.adj.blur = Math.max(0, Math.min(20, +input.blur));
        if (input.black_and_white != null) o.adj.bw = !!input.black_and_white;
        if (input.sepia != null) o.adj.sepia = !!input.sepia;
      });
      return info();
    },
    resize({ width, height, percent, max_side }) {
      const img = need();
      const c = cropRect(img);
      edit((o) => {
        if (percent) o.size = { mode: 'scale', s: percent / 100 };
        else if (max_side) o.size = { mode: 'max', px: max_side };
        else if (width && height) o.size = { mode: 'exact', w: width, h: height };
        else if (width) o.size = { mode: 'scale', s: width / c.w };
        else if (height) o.size = { mode: 'scale', s: height / c.h };
      });
      return info();
    },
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
