// PDF Studio: pdf.js shows the pages, marks.js holds what is added, write.js saves with pdf-lib.
(() => {
  'use strict';
  const { $, $$, h, icon, toast, task, pick, onDrop, download, fmtBytes, baseName, host } = Studio;
  const { bounds, moveBy, fitTo, textBox, svg } = Marks;

  const ACCEPT = 'application/pdf,.pdf,image/jpeg,image/png,image/webp,image/gif,image/bmp';
  const COLORS = ['#e8590c', '#1c7ed6', '#2f9e44', '#ae3ec9', '#f08c00', '#0c8599', '#c2255c', '#5c7cfa'];
  const INKS = ['#111111', '#e03131', '#1c7ed6', '#2f9e44', '#f08c00', '#ae3ec9', '#ffffff'];
  const MARKERS = ['#ffe066', '#8ce99a', '#99e9f2', '#ffa8a8', '#eebefa'];

  // ---------- State ----------
  // A source is a PDF, a picture or a blank sheet. A page shows one source page, plus rotation, crop and marks.
  const sources = new Map(); // id -> { id, name, kind, bytes, color, pdf?, sizes[[w, h] in points] }
  const assets = new Map();  // id -> { bytes, mime, url, w, h }: pictures and signatures
  const emptyDoc = () => ({ pages: [], setup: {}, info: { title: '', author: '', subject: '', keywords: '' }, forms: {} });
  let doc = emptyDoc();
  let firstInfo = JSON.stringify(doc.info);
  let selected = new Set(), anchor = null; // Page keys chosen in the strip or grid.
  let current = null;                      // The page in view.
  let picked = null;                       // { key, id }: the mark being edited.
  let mode = 'edit', tool = 'select', zoom = 1, thumbWidth = 150, found = [], foundAt = -1;
  let keySeq = 0, srcSeq = 0, markSeq = 0, assetSeq = 0;
  const undoStack = [], redoStack = [];
  const thumbs = new Map();
  const style = {
    text: { color: '#111111', size: 14, font: 'sans', bold: false }, highlight: { color: '#ffe066', style: 'marker' },
    ink: { color: '#1c7ed6', width: 2 }, rect: { color: '#e03131', width: 2, fill: '' }, ellipse: { color: '#e03131', width: 2, fill: '' },
    arrow: { color: '#e03131', width: 2 }, line: { color: '#e03131', width: 2 }, note: { color: '#ffe066' },
  };
  const DRAW = new Set(['text', 'ink', 'rect', 'ellipse', 'arrow', 'line', 'note', 'redact', 'crop']);

  const el = {
    grid: $('#grid'), papers: $('#papers'), stage: $('#stage'), side: $('#side'), name: $('#name'), docName: $('#doc-name'), options: $('#options'),
  };
  el.stage.dataset.mode = mode;
  el.papers.dataset.tool = tool;

  const pageOf = (key) => doc.pages.find((p) => p.key === key);
  const marksOf = (p) => (p.marks ||= []);
  const pickedMark = () => picked && pageOf(picked.key)?.marks?.find((m) => m.id === picked.id);
  const inUse = () => [...sources.values()].filter((s) => s.kind !== 'blank' && doc.pages.some((p) => p.src === s.id));
  const newPage = (src, index) => ({ key: ++keySeq, src, index, rot: 0, marks: [] });

  // ---------- Loading ----------
  let workerReady;
  function ensureWorker() {
    workerReady ||= Studio.workerFromAsset('assets/pdf.worker.js')
      .then((worker) => { pdfjsLib.GlobalWorkerOptions.workerPort = worker; });
    return workerReady;
  }
  const openPdf = async (bytes) => { await ensureWorker(); return pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise; };

  let pdfTextApi;
  async function loadPdfText() {
    if (pdfTextApi) return pdfTextApi;
    try {
      pdfTextApi = await import('/os/pdf-text.js');
    } catch {
      pdfTextApi = { extract: async () => [] };
    }
    return pdfTextApi;
  }

  async function addFiles(files) {
    if (!files.length) return;
    await task('Could not open', async (progress) => {
      const fresh = !doc.pages.length, before = snapshot();
      for (let i = 0; i < files.length; i++) {
        progress(i / files.length);
        await addFile(files[i]);
      }
      if (!el.name.dataset.touched) el.name.value = baseName(files[0].name) + (inUse().length > 1 ? '-merged' : '');
      if (fresh) {
        undoStack.length = redoStack.length = 0;
        current = doc.pages[0]?.key;
        Studio.unsaved(files.length > 1 || inUse()[0]?.kind !== 'pdf');
      } else pushUndo(before);
      render();
      if (fresh) el.papers.scrollTop = 0;
      loadContents();
    });
  }
  async function addFile(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const id = 's' + (++srcSeq), color = COLORS[(srcSeq - 1) % COLORS.length];
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name) || String.fromCharCode(...bytes.slice(0, 4)) === '%PDF';
    if (isPdf) {
      const pdf = await openPdf(bytes).catch((err) => {
        throw new Error(file.name + (err?.name === 'PasswordException' ? ' is password protected' : ' is not a readable PDF'));
      });
      const sizes = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const vp = (await pdf.getPage(n)).getViewport({ scale: 1 });
        sizes.push([vp.width, vp.height]);
      }
      sources.set(id, { id, name: file.name, kind: 'pdf', bytes, color, pdf, sizes, size: file.size });
      if (!doc.pages.length) {
        const { info } = await pdf.getMetadata().catch(() => ({ info: {} }));
        const text = (v) => (typeof v === 'string' ? v : '');
        doc.info = { title: text(info.Title), author: text(info.Author), subject: text(info.Subject), keywords: text(info.Keywords) };
        firstInfo = JSON.stringify(doc.info);
      }
      doc.pages.push(...sizes.map((_, i) => newPage(id, i)));
      return;
    }
    const bitmap = await createImageBitmap(file).catch(() => null);
    if (!bitmap) throw new Error(file.name + ' is not a supported file');
    const plain = await plainImage(file, bytes, bitmap);
    sources.set(id, { id, name: file.name, kind: 'image', ...plain, color, sizes: [[bitmap.width * 0.75, bitmap.height * 0.75]], size: file.size, bitmap });
    doc.pages.push(newPage(id, 0));
  }
  /** Bytes pdf-lib can embed: PNG and unrotated JPEG as they are, the rest as PNG. */
  async function plainImage(file, bytes, bitmap) {
    if (file.type === 'image/png') return { bytes, mime: 'image/png' };
    const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    if (type === 'image/jpeg') {
      const raw = await createImageBitmap(file, { imageOrientation: 'none' });
      const hasTurn = raw.width !== bitmap.width || /Exif/.test(String.fromCharCode(...bytes.slice(0, 40)));
      if (!hasTurn) return { bytes, mime: type };
    }
    const c = h('canvas', { width: bitmap.width, height: bitmap.height });
    c.getContext('2d').drawImage(bitmap, 0, 0);
    return { bytes: await canvasBytes(c, type, 0.95), mime: type };
  }
  const toBlob = (canvas, type, quality) => new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('The picture is too large'))), type, quality));
  const canvasBytes = async (canvas, type = 'image/png', quality) => new Uint8Array(await (await toBlob(canvas, type, quality)).arrayBuffer());
  async function addAsset(blob) {
    const bitmap = await createImageBitmap(blob).catch(() => { throw new Error('That picture cannot be read'); });
    const plain = await plainImage(blob, new Uint8Array(await blob.arrayBuffer()), bitmap);
    const id = 'a' + (++assetSeq);
    assets.set(id, { ...plain, w: bitmap.width, h: bitmap.height, url: await Studio.blobToDataUrl(new Blob([plain.bytes], { type: plain.mime })) });
    return id;
  }
  const assetUrl = (id) => assets.get(id)?.url;

  // ---------- Undo ----------
  const snapshot = () => structuredClone({ doc, selected: [...selected], current });
  let lastTag = null, lastTime = 0;
  function pushUndo(snap) {
    undoStack.push(snap);
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
    Studio.unsaved(true);
  }
  function restore(snap) {
    const s = structuredClone(snap), forms = JSON.stringify(doc.forms);
    doc = s.doc; selected = new Set(s.selected); current = s.current; picked = null; lastTag = null;
    Studio.unsaved(true);
    render();
    if (JSON.stringify(doc.forms) !== forms) refreshFields();
  }
  function closeAll() {
    for (const s of sources.values()) s.pdf?.cleanup(); // Not destroy(): that would stop the shared worker.
    doc = emptyDoc(); firstInfo = JSON.stringify(doc.info);
    sources.clear(); assets.clear(); thumbs.clear(); textItems.clear(); selected.clear();
    current = picked = null; found = []; undoStack.length = redoStack.length = 0;
    delete el.name.dataset.touched;
    $('#toc-sec').hidden = $('#find').hidden = true;
    setTool('select');
    render();
  }
  function undo() { if (undoStack.length) { redoStack.push(snapshot()); restore(undoStack.pop()); } }
  function redo() { if (redoStack.length) { undoStack.push(snapshot()); restore(redoStack.pop()); } }
  /** Change the document. Quick changes with the same tag, like dragging a slider, undo as one. */
  function change(fn, tag = null) {
    const now = Date.now();
    if (!tag || tag !== lastTag || now - lastTime > 900) pushUndo(snapshot());
    lastTag = tag; lastTime = now;
    fn();
    render();
  }

  // ---------- Page operations ----------
  /** Chosen pages; without a choice, the page in view while editing or every page while arranging. */
  const targets = () => (selected.size ? doc.pages.filter((p) => selected.has(p.key)) : mode === 'edit' ? doc.pages.filter((p) => p.key === current) : doc.pages);
  function rotate(by, list = targets()) {
    const keys = new Set(list.map((p) => p.key));
    change(() => { for (const p of doc.pages) if (keys.has(p.key)) p.rot = ((p.rot + by) % 360 + 360) % 360; });
  }
  function remove(list = targets()) {
    if (!list.length) return;
    if (list.length === doc.pages.length) return toast('A document needs at least one page');
    const keys = new Set(list.map((p) => p.key));
    change(() => {
      const at = doc.pages.findIndex((p) => keys.has(p.key));
      doc.pages = doc.pages.filter((p) => !keys.has(p.key));
      if (keys.has(current)) current = doc.pages[Math.min(at, doc.pages.length - 1)].key;
      for (const k of keys) selected.delete(k);
    });
  }
  const copyOf = (p) => ({ ...structuredClone(p), key: ++keySeq, marks: marksOf(p).map((m) => ({ ...structuredClone(m), id: 'm' + (++markSeq) })) });
  function duplicate(list = targets()) {
    const keys = new Set(list.map((p) => p.key));
    change(() => { doc.pages = doc.pages.flatMap((p) => (keys.has(p.key) ? [p, copyOf(p)] : [p])); });
  }
  function addBlank(after = targets().at(-1), size = null) {
    const id = 's' + (++srcSeq);
    const like = after ? sources.get(after.src).sizes[after.index] : [595, 842];
    sources.set(id, { id, name: 'Blank page', kind: 'blank', color: '#888', sizes: [size || [...like]] });
    const page = newPage(id, 0);
    change(() => { doc.pages.splice(after ? doc.pages.indexOf(after) + 1 : doc.pages.length, 0, page); current = page.key; });
    goTo(page.key);
    return page;
  }
  function moveTo(keys, beforeKey) {
    change(() => {
      const moving = doc.pages.filter((p) => keys.has(p.key)), rest = doc.pages.filter((p) => !keys.has(p.key));
      const at = beforeKey == null ? -1 : rest.findIndex((p) => p.key === beforeKey);
      rest.splice(at < 0 ? rest.length : at, 0, ...moving);
      doc.pages = rest;
    });
  }

  // ---------- Geometry ----------
  const fullSize = (p) => sources.get(p.src).sizes[p.index];
  /** Matrix from page points to the page as turned. */
  function turnMatrix(p) {
    const [w, hgt] = fullSize(p);
    return { 0: [1, 0, 0, 1, 0, 0], 90: [0, 1, -1, 0, hgt, 0], 180: [-1, 0, 0, -1, w, hgt], 270: [0, -1, 1, 0, 0, w] }[p.rot];
  }
  const turnedSize = (p) => { const [w, hgt] = fullSize(p); return p.rot % 180 ? [hgt, w] : [w, hgt]; };
  /** The visible part, in turned points. */
  function viewRect(p, whole = false) {
    const [w, hgt] = turnedSize(p);
    if (!p.crop || whole) return { x: 0, y: 0, w, h: hgt };
    const m = turnMatrix(p), a = Marks.apply(m, p.crop.x, p.crop.y), b = Marks.apply(m, p.crop.x + p.crop.w, p.crop.y + p.crop.h);
    return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) };
  }
  const sheetSize = (p) => { const v = viewRect(p); return [v.w, v.h]; };
  const place = (node, p, v) => {
    const [w, hgt] = turnedSize(p), pc = (n, d) => `${(n / d) * 100}%`;
    Object.assign(node.style, { left: pc(-v.x, v.w), top: pc(-v.y, v.h), width: pc(w, v.w), height: pc(hgt, v.h) });
  };
  function overlay(p, { live = false } = {}) {
    const [w, hgt] = turnedSize(p);
    const g = svg('g', { transform: `matrix(${turnMatrix(p).join(' ')})` }, ...marksOf(p).map((m) => Marks.draw(m, assetUrl)));
    const node = svg('svg', { class: 'over', viewBox: `0 0 ${w} ${hgt}`, preserveAspectRatio: 'none' }, g);
    if (live) {
      found.forEach((f, i) => { if (f.key === p.key) for (const r of f.rects) g.append(svg('rect', { x: r.x, y: r.y, width: r.w, height: r.h, class: i === foundAt ? 'found on' : 'found' })); });
      const m = picked?.key === p.key && pickedMark();
      if (m) g.append(handles(m));
      if (tool === 'crop' && p.crop) {
        const [fw, fh] = fullSize(p), c = p.crop;
        g.append(svg('path', { class: 'shade', 'fill-rule': 'evenodd', d: `M0 0H${fw}V${fh}H0ZM${c.x} ${c.y}h${c.w}v${c.h}h${-c.w}Z` }));
      }
    }
    return node;
  }
  /** Header, numbers and watermark, shown about as they will be saved. */
  function dressing(p, i) {
    const v = viewRect(p), s = doc.setup, w = s.watermark, out = svg('svg', { class: 'over dress', viewBox: `0 0 ${v.w} ${v.h}` });
    const say = (t) => t.replace(/\{page\}/g, i + (s.start || 1)).replace(/\{pages\}/g, doc.pages.length + (s.start || 1) - 1).replace(/\{date\}/g, new Date().toLocaleDateString()).replace(/\{name\}/g, fileName());
    const put = (text, across, down) => out.append(svg('text', { x: 28 + (v.w - 56) * across, y: down ? v.h - 28 + 7 : 28 + 2, 'font-size': 10, 'font-family': Marks.FONTS.sans, fill: '#444', 'text-anchor': ['start', 'middle', 'end'][across * 2] }, say(text)));
    if (w?.text) {
      const box = textBox({ text: w.text, size: 100, bold: true });
      out.append(svg('text', { 'font-size': (v.w * w.size) / box.w, 'font-weight': 700, 'font-family': Marks.FONTS.sans, fill: '#888', opacity: w.opacity, 'text-anchor': 'middle', 'dominant-baseline': 'central', transform: `translate(${v.w / 2} ${v.h / 2}) rotate(${-w.angle})` }, w.text));
    } else if (w?.asset) {
      const a = assets.get(w.asset), wide = (v.w * w.size) / 100, high = (wide * a.h) / a.w;
      out.append(svg('image', { href: a.url, x: -wide / 2, y: -high / 2, width: wide, height: high, opacity: w.opacity, transform: `translate(${v.w / 2} ${v.h / 2}) rotate(${-w.angle})` }));
    }
    if (s.header) put(s.header, 0.5, 0);
    if (s.footer) put(s.footer, s.numbers === 'bottom-center' ? 0 : 0.5, 1);
    if (s.numbers) put(s.numberText || '{page}', ...PdfWrite.POSITIONS[s.numbers]);
    return out;
  }

  // ---------- Drawing pages ----------
  async function renderPage(p, width, { forms = false } = {}) {
    const src = sources.get(p.src), [w, hgt] = turnedSize(p), scale = width / w;
    const c = h('canvas', { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(hgt * scale)) });
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    if (src.kind === 'image') {
      const [fw, fh] = fullSize(p);
      g.setTransform(new DOMMatrix([scale, 0, 0, scale, 0, 0]).multiply(new DOMMatrix(turnMatrix(p))));
      g.drawImage(src.bitmap, 0, 0, fw, fh);
    } else if (src.kind === 'pdf') {
      const page = await src.pdf.getPage(p.index + 1);
      await page.render({ canvasContext: g, viewport: page.getViewport({ scale, rotation: (page.rotate + p.rot) % 360 }), annotationMode: forms ? 2 : 1 }).promise;
    }
    return c;
  }
  const pixels = Math.min(devicePixelRatio || 1, 2);

  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { seen.unobserve(e.target); drawThumb(e.target); }
  }, { root: $('#strip'), rootMargin: '400px' });
  async function drawThumb(sheet) {
    const p = pageOf(+sheet.dataset.key);
    if (!p) return;
    const key = `${p.src}:${p.index}:${p.rot}@${thumbWidth}`;
    try {
      if (!thumbs.has(key)) thumbs.set(key, await renderPage(p, thumbWidth * pixels));
    } catch { return; }
    const base = thumbs.get(key), copy = h('canvas', { width: base.width, height: base.height });
    copy.getContext('2d').drawImage(base, 0, 0);
    sheet.firstChild.prepend(copy);
    sheet.classList.remove('loading');
  }

  function render() {
    const has = doc.pages.length > 0;
    $('#empty').hidden = has;
    Studio.needsDoc(has);
    $('#tools').hidden = $('#desk').hidden = el.side.hidden = $('#edit-tools').hidden = !has;
    $('#work').classList.toggle('no-side', !has);
    for (const k of [...selected]) if (!pageOf(k)) selected.delete(k);
    if (!pageOf(current)) current = doc.pages[0]?.key ?? null;
    if (picked && !pickedMark()) picked = null;

    seen.disconnect();
    el.grid.replaceChildren(...doc.pages.map(pageCard));
    renderPapers();
    const n = doc.pages.length, s = selected.size;
    $('#sel-count').textContent = s ? `${s} of ${n} selected` : `${n} page${n === 1 ? '' : 's'} · click to select, drag to reorder`;
    $('#save-sel').disabled = !s;
    $('#undo').disabled = !undoStack.length;
    $('#redo').disabled = !redoStack.length;
    el.docName.textContent = inUse().length > 1 ? `${inUse().length} files` : '';
    showTarget();
    renderOptions();
    renderSetup();
    renderSources();
  }
  function showTarget() {
    const n = doc.pages.length, s = selected.size;
    $('#page-target').textContent = !n ? '' : s ? `${s} selected page${s === 1 ? '' : 's'}` : mode === 'edit' ? `Page ${doc.pages.findIndex((p) => p.key === current) + 1} of ${n}` : `All ${n} pages`;
    for (const card of el.grid.children) card.classList.toggle('now', +card.dataset.key === current);
  }
  function pageCard(p, i) {
    const v = viewRect(p), inner = h('div', { class: 'inner' }, overlay(p));
    place(inner, p, v);
    const sheet = h('div', { class: 'sheet loading', 'data-key': p.key, style: { aspectRatio: `${v.w} / ${v.h}` } }, inner);
    const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
    const card = h('div', { class: 'page' + (selected.has(p.key) ? ' sel' : ''), tabindex: 0, draggable: true, 'data-key': p.key, 'aria-label': `Page ${i + 1}` },
      sheet, h('div', { class: 'tick' }, icon('check')),
      h('div', { class: 'hover' }, h('button', { title: 'Rotate', onclick: stop(() => rotate(90, [p])) }, icon('rotr')), h('button', { title: 'Delete', onclick: stop(() => remove([p])) }, icon('trash'))),
      h('div', { class: 'label' }, inUse().length > 1 ? h('span', { class: 'src', style: { background: sources.get(p.src).color }, title: sources.get(p.src).name }) : null, String(i + 1)));
    seen.observe(sheet);
    return card;
  }

  // The large pages. Each keeps its drawn canvas while only its marks change.
  const papers = new Map(); // key -> { node, full, look, drawn }
  const near = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const paper = papers.get(+e.target.dataset.key);
      if (!paper) continue;
      paper.near = e.isIntersecting;
      if (e.isIntersecting) drawPaper(paper);
      else { paper.full.querySelector('canvas')?.remove(); paper.drawn = null; } // Free the memory.
    }
  }, { root: el.papers, rootMargin: '900px' });
  const scaleOf = () => {
    const widest = Math.max(1, ...doc.pages.map((p) => sheetSize(p)[0]));
    const room = Math.max(200, (el.papers.clientWidth || 700) - (innerWidth <= 760 ? 20 : 48));
    return Math.min(room / widest, 1.7) * zoom;
  };
  function renderPapers() {
    if (mode !== 'edit') return;
    const scale = scaleOf(), keep = new Set(doc.pages.map((p) => p.key));
    for (const [key, paper] of papers) if (!keep.has(key)) { near.unobserve(paper.node); paper.node.remove(); papers.delete(key); }
    let before = null;
    doc.pages.forEach((p, i) => {
      const v = viewRect(p, tool === 'crop'), look = [p.src, p.index, p.rot, scale.toFixed(4), JSON.stringify(v)].join();
      let paper = papers.get(p.key);
      if (paper?.look !== look) {
        const full = h('div', { class: 'full' }), node = h('div', { class: 'paper', 'data-key': p.key, style: { width: `${v.w * scale}px`, height: `${v.h * scale}px` } }, full);
        place(full, p, v);
        if (paper) { near.unobserve(paper.node); paper.node.replaceWith(node); }
        paper = { key: p.key, node, full, look, scale };
        papers.set(p.key, paper);
        near.observe(node);
      }
      if (before ? before.nextSibling !== paper.node : el.papers.firstChild !== paper.node) before ? before.after(paper.node) : el.papers.prepend(paper.node);
      before = paper.node;
      refresh(p, i, paper);
    });
  }
  /** Redraw only the marks of one page. */
  function refresh(p, i = doc.pages.indexOf(p), paper = papers.get(p.key)) {
    if (!paper) return;
    paper.full.querySelector('.over')?.remove();
    paper.full.append(overlay(p, { live: true }));
    paper.node.querySelector(':scope > .dress')?.remove();
    if (tool !== 'crop') paper.node.append(dressing(p, i));
  }
  async function drawPaper(paper) {
    const p = pageOf(paper.key), look = paper.look;
    if (!p || paper.drawn === look) return;
    paper.drawn = look;
    const src = sources.get(p.src), canvas = await renderPage(p, turnedSize(p)[0] * paper.scale * pixels, { forms: true }).catch(() => null);
    if (!canvas || papers.get(p.key) !== paper || !paper.near) { paper.drawn = null; return; }
    paper.full.querySelector('canvas')?.remove();
    paper.full.prepend(canvas);
    if (src.kind !== 'pdf' || paper.full.querySelector('.textLayer')) return;
    const page = await src.pdf.getPage(p.index + 1), viewport = page.getViewport({ scale: paper.scale, rotation: (page.rotate + p.rot) % 360 });
    const layer = h('div', { class: 'textLayer', style: { '--total-scale-factor': paper.scale } });
    layer.style.setProperty('--total-scale-factor', paper.scale);
    canvas.after(layer);
    await new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport }).render().catch(() => {});
    const fields = await formFields(src, p.index);
    if (fields.length) layer.after(h('div', { class: 'fields' }, ...fields.map((f) => fieldInput(src, f, viewport))));
  }
  new ResizeObserver(() => { if (doc.pages.length && !document.activeElement?.closest('.paper')) renderPapers(); }).observe(el.papers);

  function goTo(key, rect = null) {
    current = key;
    if (mode !== 'edit') setMode('edit');
    showTarget();
    const paper = papers.get(key);
    if (!paper) return;
    const v = viewRect(pageOf(key)), y = rect ? (Marks.apply(turnMatrix(pageOf(key)), rect.x, rect.y)[1] - v.y) * paper.scale - 160 : -12;
    el.papers.scrollTo({ top: paper.node.offsetTop + y });
  }
  el.papers.addEventListener('scroll', () => {
    const middle = el.papers.scrollTop + el.papers.clientHeight / 2;
    let best = current, gap = Infinity;
    for (const { key, node } of papers.values()) {
      const d = Math.max(node.offsetTop - middle, middle - node.offsetTop - node.offsetHeight, 0);
      if (d < gap) { gap = d; best = key; }
    }
    if (best === current) return;
    current = best;
    showTarget();
    el.grid.querySelector('.now')?.scrollIntoView({ block: 'nearest' });
  }, { passive: true });

  // ---------- Forms ----------
  async function formFields(src, index) {
    src.fields ||= new Map();
    if (!src.fields.has(index)) src.fields.set(index, (async () => (await (await src.pdf.getPage(index + 1)).getAnnotations()).filter((a) => a.subtype === 'Widget' && a.fieldName && !a.readOnly && !a.pushButton && ['Tx', 'Btn', 'Ch'].includes(a.fieldType)))());
    return src.fields.get(index);
  }
  const fieldKind = (f) => (f.fieldType === 'Tx' ? 'text' : f.fieldType === 'Ch' ? 'choice' : f.radioButton ? 'radio' : 'check');
  const fieldValue = (src, f) => {
    const set = doc.forms[src.id]?.[f.fieldName], kind = fieldKind(f);
    if (set !== undefined) return set;
    const now = Array.isArray(f.fieldValue) ? f.fieldValue[0] : f.fieldValue;
    return kind === 'check' ? Boolean(now) && now !== 'Off' : now === 'Off' ? '' : now ?? '';
  };
  function fieldInput(src, f, viewport) {
    const [[x1, y1], [x2, y2]] = [f.rect.slice(0, 2), f.rect.slice(2)].map(([x, y]) => viewport.convertToViewportPoint(x, y)), kind = fieldKind(f), value = fieldValue(src, f);
    const height = Math.abs(y2 - y1), box = { left: `${Math.min(x1, x2)}px`, top: `${Math.min(y1, y2)}px`, width: `${Math.abs(x2 - x1)}px`, height: `${height}px`, fontSize: `${Math.max(8, Math.min(height * 0.62, 12 * viewport.scale))}px` };
    const label = { 'aria-label': f.alternativeText || f.fieldName, title: f.alternativeText || f.fieldName, style: box };
    const save = (v) => setField(src, f.fieldName, v);
    if (kind === 'check') return h('input', { type: 'checkbox', checked: value === true, onchange: (e) => save(e.target.checked), ...label });
    if (kind === 'radio') return h('input', { type: 'radio', name: `${src.id}:${f.fieldName}`, checked: value === f.buttonValue, onchange: () => save(f.buttonValue), ...label });
    if (kind === 'choice') return h('select', { onchange: (e) => save(e.target.value), ...label }, h('option', { value: '' }, ''), ...(f.options || []).map((o) => h('option', { value: o.displayValue, selected: o.displayValue === value || o.exportValue === value }, o.displayValue)));
    const input = h(f.multiLine ? 'textarea' : 'input', { onchange: (e) => save(e.target.value), ...label });
    if (f.maxLen) input.maxLength = f.maxLen;
    input.value = value;
    return input;
  }
  const setField = (src, name, value) => change(() => { (doc.forms[src.id] ||= {})[name] = value; });
  /** Show form values that changed other than by typing, as after undo. */
  function refreshFields() {
    for (const paper of papers.values()) {
      paper.full.querySelector('.fields')?.remove();
      paper.full.querySelector('.textLayer')?.remove();
      paper.drawn = null;
      if (paper.near) drawPaper(paper);
    }
  }
  async function allFields() {
    const out = new Map();
    for (const src of inUse()) if (src.kind === 'pdf') for (const index of new Set(doc.pages.filter((p) => p.src === src.id).map((p) => p.index))) {
      for (const f of await formFields(src, index)) {
        const kind = fieldKind(f), have = out.get(f.fieldName);
        if (have) { if (kind === 'radio') have.options.push(f.buttonValue); continue; }
        out.set(f.fieldName, { src, name: f.fieldName, kind, label: f.alternativeText || undefined, value: fieldValue(src, f), options: kind === 'radio' ? [f.buttonValue] : f.options?.map((o) => o.displayValue) });
      }
    }
    return [...out.values()];
  }
  async function loadContents() {
    const fields = await allFields().catch(() => []);
    $('#form-sec').hidden = !fields.length;
    $('#form-info').textContent = `${fields.length} field${fields.length === 1 ? '' : 's'} to fill in. Click them on the page.`;
    const src = inUse().find((s) => s.kind === 'pdf'), entries = [];
    const walk = async (items, depth) => {
      for (const it of items || []) {
        if (entries.length >= 300) return;
        const dest = typeof it.dest === 'string' ? await src.pdf.getDestination(it.dest) : it.dest;
        const index = dest?.[0] ? await src.pdf.getPageIndex(dest[0]).catch(() => null) : null;
        entries.push(h('button', { style: { paddingLeft: `${6 + depth * 12}px` }, onclick: () => { const p = doc.pages.find((q) => q.src === src.id && q.index === index); if (p) goTo(p.key); } }, it.title));
        await walk(it.items, depth + 1);
      }
    };
    if (src) await walk(await src.pdf.getOutline().catch(() => null), 0).catch(() => {});
    $('#toc').replaceChildren(...entries);
    $('#toc-sec').hidden = !entries.length;
  }

  // ---------- Strip and grid ----------
  el.grid.addEventListener('click', (e) => {
    const card = e.target.closest('.page');
    if (!card) return;
    const key = +card.dataset.key, multi = e.metaKey || e.ctrlKey;
    if (mode === 'edit' && !e.shiftKey && !multi) { selected.clear(); anchor = key; goTo(key); render(); return; }
    if (e.shiftKey && anchor != null) {
      const a = doc.pages.findIndex((p) => p.key === anchor), b = doc.pages.findIndex((p) => p.key === key);
      if (!multi) selected.clear();
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (doc.pages[i]) selected.add(doc.pages[i].key);
    } else {
      selected.has(key) ? selected.delete(key) : selected.add(key);
      anchor = key;
    }
    render();
  });
  el.grid.addEventListener('dblclick', (e) => { const card = e.target.closest('.page'); if (card) goTo(+card.dataset.key); });
  el.grid.addEventListener('keydown', (e) => {
    const card = e.target.closest('.page');
    if (!card) return;
    if (e.key === 'Enter') goTo(+card.dataset.key);
    if (e.key === ' ') { e.preventDefault(); card.click(); }
  });

  // Drag to reorder (moves the whole selection when dragging a selected page).
  let dragKeys = null;
  el.grid.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.page');
    if (!card) return;
    const key = +card.dataset.key;
    dragKeys = selected.has(key) ? new Set(selected) : new Set([key]);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'pages');
    requestAnimationFrame(() => {
      for (const c of el.grid.children) if (dragKeys.has(+c.dataset.key)) c.classList.add('dragging');
    });
  });
  const clearMarks = () => { for (const c of el.grid.children) c.classList.remove('drop-before', 'drop-after'); };
  function dropTarget(e) {
    const card = e.target.closest('.page');
    if (!card) return null;
    const r = card.getBoundingClientRect();
    return { card, after: mode === 'edit' ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2 };
  }
  el.grid.addEventListener('dragover', (e) => {
    if (!dragKeys) return;
    e.preventDefault();
    clearMarks();
    const t = dropTarget(e);
    if (t) t.card.classList.add(t.after ? 'drop-after' : 'drop-before');
  });
  el.grid.addEventListener('drop', (e) => {
    if (!dragKeys) return;
    e.preventDefault();
    e.stopPropagation();
    const t = dropTarget(e);
    clearMarks();
    if (t) {
      const idx = doc.pages.findIndex((p) => p.key === +t.card.dataset.key) + (t.after ? 1 : 0);
      let before = null;
      for (let i = idx; i < doc.pages.length; i++) if (!dragKeys.has(doc.pages[i].key)) { before = doc.pages[i].key; break; }
      moveTo(dragKeys, before);
    }
    dragKeys = null;
  });
  el.grid.addEventListener('dragend', () => { dragKeys = null; clearMarks(); render(); });


  // ---------- Marks on the page ----------
  function handles(m) {
    const paper = papers.get(picked.key), r = 5 / (paper?.scale || 1), b = bounds(m), ends = m.type === 'line' || m.type === 'arrow';
    const g = svg('g', m.angle ? { transform: `rotate(${m.angle} ${m.x} ${m.y})` } : {});
    if (!ends) g.append(svg('rect', { x: b.x - r / 2, y: b.y - r / 2, width: b.w + r, height: b.h + r, class: 'frame' }));
    const grip = (x, y, name) => g.append(svg('rect', { x: x - r, y: y - r, width: r * 2, height: r * 2, class: 'grip', 'data-grip': name }));
    if (ends) { grip(m.x, m.y, 'start'); grip(m.x2, m.y2, 'end'); }
    else if (!['highlight', 'note'].includes(m.type)) grip(b.x + b.w, b.y + b.h, 'corner');
    return g;
  }
  const at = (paper, e) => {
    const g = paper.full.querySelector('.over > g');
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(g.getScreenCTM().inverse());
    return [q.x, q.y];
  };
  const clampTo = (p, [x, y]) => { const [w, hgt] = fullSize(p); return [Math.max(0, Math.min(w, x)), Math.max(0, Math.min(hgt, y))]; };
  const boxOf = ([ax, ay], [bx, by]) => ({ x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(ax - bx), h: Math.abs(ay - by) });
  function choose(key, id) {
    const old = picked;
    picked = id ? { key, id } : null;
    if (old && old.key !== key) { const p = pageOf(old.key); if (p) refresh(p); }
    const p = pageOf(key);
    if (p) refresh(p);
    renderOptions();
  }
  function addMark(p, m, { edit = false } = {}) {
    const mark = { id: 'm' + (++markSeq), ...m };
    change(() => { marksOf(p).push(mark); picked = { key: p.key, id: mark.id }; });
    if (edit) writeIn(p, mark, true);
    return mark;
  }
  function setTool(next) {
    const cropping = tool === 'crop' || next === 'crop';
    tool = next;
    el.papers.dataset.tool = tool;
    el.papers.toggleAttribute('data-draw', DRAW.has(tool));
    for (const b of $$('#tool-set button')) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
    if (tool !== 'select') picked = null;
    if (cropping) renderPapers(); else for (const p of doc.pages) if (papers.get(p.key)?.near) refresh(p);
    renderOptions();
  }

  el.papers.addEventListener('pointerdown', (e) => {
    const node = e.target.closest('.paper');
    if (!node || e.button || e.target.closest('textarea.write, .fields > *')) return;
    const paper = papers.get(+node.dataset.key), p = pageOf(paper.key), from = at(paper, e);
    if (current !== p.key) { current = p.key; showTarget(); }
    if (tool === 'select') {
      const grip = e.target.dataset?.grip, hit = e.target.closest?.('[data-mark]');
      if (!grip && !hit) { if (picked) choose(p.key, null); return; }
      if (hit) choose(p.key, hit.dataset.mark);
      dragMark(paper, p, pickedMark(), grip, from, e);
      return;
    }
    if (tool === 'highlight' && e.target.closest('.textLayer span')) return; // Select the words; see pointerup.
    e.preventDefault();
    if (tool === 'text') return void addText(p, clampTo(p, from));
    if (tool === 'note') return void addMark(p, { type: 'note', x: from[0] - 10, y: from[1] - 10, text: '', ...style.note });
    drawMark(paper, p, clampTo(p, from), e);
  });
  function follow(e, move, done) {
    const on = (ev) => { if (ev.pointerId === e.pointerId) move(ev); };
    const end = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      removeEventListener('pointermove', on); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      done(ev);
    };
    addEventListener('pointermove', on); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  }
  function drawMark(paper, p, from, e) {
    const m = { id: 'draft', type: tool, ...style[tool] };
    if (tool === 'ink') m.strokes = [[from]];
    else if (tool === 'arrow' || tool === 'line') Object.assign(m, { x: from[0], y: from[1], x2: from[0], y2: from[1] });
    else if (tool === 'highlight') m.rects = [{ x: from[0], y: from[1], w: 0, h: 0 }];
    else Object.assign(m, { x: from[0], y: from[1], w: 0, h: 0 });
    const g = paper.full.querySelector('.over > g');
    const kind = tool;
    if (kind === 'crop') Object.assign(m, { type: 'rect', color: '#1c7ed6', width: 1.5, fill: '' });
    let draft = null;
    follow(e, (ev) => {
      const to = clampTo(p, at(paper, ev));
      if (kind === 'ink') { const s = m.strokes[0], last = s.at(-1); if (Math.hypot(to[0] - last[0], to[1] - last[1]) > 0.8) s.push(to); }
      else if (kind === 'arrow' || kind === 'line') {
        const a = ev.shiftKey ? Math.round(Math.atan2(to[1] - from[1], to[0] - from[0]) / (Math.PI / 4)) * (Math.PI / 4) : null, d = Math.hypot(to[0] - from[0], to[1] - from[1]);
        [m.x2, m.y2] = a === null ? to : [from[0] + Math.cos(a) * d, from[1] + Math.sin(a) * d];
      } else if (kind === 'highlight') {
        const r = boxOf(from, to);
        m.rects = [r.h < 8 ? { ...r, y: r.y + r.h / 2 - 7, h: 14 } : r]; // A sideways stroke is one line high.
      }
      else {
        const b = boxOf(from, to);
        if (ev.shiftKey && kind !== 'crop') b.w = b.h = Math.min(b.w, b.h);
        Object.assign(m, b);
      }
      draft?.remove();
      draft = Marks.draw(m);
      g.append(draft);
    }, (ev) => {
      draft?.remove();
      const b = bounds(m);
      if (ev.type === 'pointercancel' || (kind !== 'ink' && Math.max(b.w, b.h) < 3)) return;
      if (kind === 'crop') { if (b.w > 20 && b.h > 20) change(() => { p.crop = b; }); return; }
      delete m.id;
      addMark(p, m);
      if (kind !== 'ink' && kind !== 'highlight' && kind !== 'redact') setToolKeep('select');
      else { picked = null; refresh(p); renderOptions(); }
    });
  }
  /** Back to Select while keeping the new mark selected. */
  function setToolKeep(next) { const keep = picked; setTool(next); if (keep) choose(keep.key, keep.id); }

  function dragMark(paper, p, m, grip, from, e) {
    if (!m) return;
    const start = structuredClone(m), box = bounds(start), before = snapshot();
    let moved = false;
    follow(e, (ev) => {
      const to = at(paper, ev), dx = to[0] - from[0], dy = to[1] - from[1];
      if (!moved && Math.hypot(dx, dy) * paper.scale < 3) return;
      moved = true;
      for (const k of Object.keys(m)) delete m[k];
      Object.assign(m, structuredClone(start));
      if (!grip) moveBy(m, dx, dy);
      else if (grip === 'start') { m.x += dx; m.y += dy; } else if (grip === 'end') { m.x2 += dx; m.y2 += dy; }
      else {
        // Measure along the mark's own sides when it is turned.
        const a = (-(m.angle || 0) * Math.PI) / 180, ax = dx * Math.cos(a) - dy * Math.sin(a), ay = dx * Math.sin(a) + dy * Math.cos(a);
        let w = Math.max(4, box.w + ax), hgt = Math.max(4, box.h + ay);
        if (m.type === 'image' && !ev.shiftKey) hgt = (w * box.h) / box.w;
        if (m.type === 'text') { m.size = Math.max(4, Math.min(300, Math.round(start.size * (w / box.w) * 2) / 2)); Object.assign(m, textBox(m)); } else fitTo(m, { x: box.x, y: box.y, w, h: hgt });
      }
      refresh(p);
    }, () => { if (moved) { pushUndo(before); render(); } });
  }

  // Highlight, underline or strike the words that were selected.
  el.papers.addEventListener('pointerup', () => {
    if (tool !== 'highlight') return;
    setTimeout(() => { const n = markSelection(); if (n) getSelection().removeAllRanges(); });
  });
  function markSelection() {
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return 0;
    const range = sel.getRangeAt(0), per = new Map();
    for (const paper of papers.values()) {
      const layer = paper.full.querySelector('.textLayer');
      if (!layer || !range.intersectsNode(layer)) continue;
      const g = paper.full.querySelector('.over > g'), inverse = g.getScreenCTM().inverse(), rects = [];
      for (const span of layer.querySelectorAll('span:not(.markedContent)')) {
        if (!span.firstChild || !range.intersectsNode(span)) continue;
        const part = document.createRange();
        part.selectNodeContents(span);
        if (span.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset);
        if (span.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
        const r = part.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        const a = new DOMPoint(r.left, r.top).matrixTransform(inverse), b = new DOMPoint(r.right, r.bottom).matrixTransform(inverse);
        rects.push(boxOf([a.x, a.y], [b.x, b.y]));
      }
      if (rects.length) per.set(paper.key, rects);
    }
    if (per.size) change(() => { for (const [key, rects] of per) marksOf(pageOf(key)).push({ id: 'm' + (++markSeq), type: 'highlight', rects, ...style.highlight }); });
    return per.size;
  }

  // Typing on the page.
  function addText(p, [x, y]) {
    const turn = (360 - p.rot) % 360;
    addMark(p, { type: 'text', x, y, text: '', w: 10, h: style.text.size * 1.2, ...style.text, ...(turn ? { angle: turn } : {}) }, { edit: true });
  }
  function writeIn(p, m, isNew = false) {
    const paper = papers.get(p.key);
    if (!paper) return;
    const g = paper.full.querySelector('.over > g'), spot = new DOMPoint(m.x, m.y).matrixTransform(g.getScreenCTM()), home = paper.node.getBoundingClientRect();
    const area = h('textarea', { class: 'write', spellcheck: 'false', 'aria-label': 'Text' });
    area.value = m.text;
    const fit = () => {
      const b = textBox({ ...m, text: area.value || ' ' });
      Object.assign(area.style, { left: `${spot.x - home.left}px`, top: `${spot.y - home.top}px`, width: `${(b.w + m.size) * paper.scale}px`, height: `${b.h * paper.scale}px`, font: `${m.bold ? 700 : 400} ${m.size * paper.scale}px ${Marks.FONTS[m.font]}`, lineHeight: 1.2, color: m.color, transform: `rotate(${(p.rot + (m.angle || 0)) % 360}deg)` });
    };
    fit();
    paper.node.append(area);
    paper.full.querySelector(`[data-mark="${m.id}"]`)?.setAttribute('visibility', 'hidden');
    area.focus();
    if (!isNew) area.select();
    area.addEventListener('input', fit);
    area.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); area.blur(); } });
    area.addEventListener('blur', () => {
      const text = area.value.replace(/\s+$/, '');
      area.remove();
      const live = pageOf(p.key), mark = live?.marks.find((k) => k.id === m.id);
      if (!mark) return;
      if (!text) {
        live.marks = live.marks.filter((k) => k !== mark);
        if (isNew) undoStack.pop();
      } else if (text !== mark.text) {
        if (!isNew) pushUndo(snapshot());
        mark.text = text;
        Object.assign(mark, textBox(mark));
      }
      if (isNew && tool === 'text') setToolKeep('select');
      render();
    }, { once: true });
  }
  el.papers.addEventListener('dblclick', (e) => {
    const hit = e.target.closest?.('[data-mark]'), key = +e.target.closest('.paper')?.dataset.key;
    const m = hit && pageOf(key)?.marks.find((k) => k.id === hit.dataset.mark);
    if (m?.type === 'text') writeIn(pageOf(key), m);
    if (m?.type === 'note') $('#opt-note')?.focus();
  });
  /** Put a picture in the middle of the page in view. */
  function placeAsset(id, width = null, p = pageOf(current)) {
    const a = assets.get(id), v = viewRect(p), turned = (360 - p.rot) % 360;
    const w = width || Math.min(v.w * 0.4, a.w * 0.75), hgt = (w * a.h) / a.w;
    // Work out the top left as shown, then bring it back to page points.
    const m = new DOMMatrix(turnMatrix(p)).inverse(), q = new DOMPoint(v.x + (v.w - w) / 2, v.y + (v.h - hgt) / 2).matrixTransform(m);
    setTool('select');
    return addMark(p, { type: 'image', asset: id, x: q.x, y: q.y, w, h: hgt, opacity: 1, ...(turned ? { angle: turned } : {}) });
  }
  const placePicture = async () => { const [f] = await pick({ accept: 'image/*' }); if (f) await task('Could not add the picture', async () => placeAsset(await addAsset(f))); };

  // ---------- Options for the tool or the selected mark ----------
  const NAMES = { select: 'Select', text: 'Text', highlight: 'Highlight', ink: 'Pen', rect: 'Box', ellipse: 'Oval', arrow: 'Arrow', line: 'Line', note: 'Sticky note', image: 'Picture', redact: 'Redact', crop: 'Crop' };
  const HINTS = {
    select: 'Click anything you added to move or change it. Drag over the page to select its text.',
    text: 'Click the page and type.', highlight: 'Drag over words, or over any area.', ink: 'Draw on the page.',
    redact: 'Drag over what must go. When you save, the page becomes a picture, so what is under the box is really gone.',
    crop: 'Drag over the part to keep. What is outside is hidden, not deleted.', note: 'Click where the note should go.',
  };
  function renderOptions() {
    const m = pickedMark(), kind = m ? m.type : tool, now = m || style[tool] || {};
    const set = (patch, tag) => {
      if (style[kind]) for (const k of Object.keys(patch)) if (k in style[kind]) style[kind][k] = patch[k];
      if (m) change(() => { const live = pickedMark(); Object.assign(live, patch); if (live.type === 'text') Object.assign(live, textBox(live)); }, tag && `${m.id}:${tag}`);
      else renderOptions();
    };
    if (m && el.options.contains(document.activeElement) && el.options.dataset.mark === m.id) return; // Keep the control being used.
    el.options.dataset.mark = m?.id ?? '';
    const swatches = (list, key, none = false) => h('div', { class: 'swatches' },
      none ? h('button', { title: 'No fill', 'aria-pressed': String(!now[key]), style: { background: 'linear-gradient(135deg, #fff 46%, #e03131 46% 54%, #fff 54%)' }, onclick: (e) => { e.currentTarget.blur(); set({ [key]: '' }); } }) : null,
      ...list.map((c) => h('button', { title: c, 'aria-label': `Colour ${c}`, 'aria-pressed': String(now[key] === c), style: { background: c }, onclick: (e) => { e.currentTarget.blur(); set({ [key]: c }); } })),
      h('input', { type: 'color', value: now[key] || '#000000', title: 'Other colour', oninput: (e) => set({ [key]: e.target.value }, key) }));
    const range = (label, key, min, max, step, unit, scale = 1) => {
      const out = h('output', {}, `${Math.round(now[key] * scale * 10) / 10}${unit}`);
      return h('div', { class: 'field' }, h('label', {}, label, out), h('input', { type: 'range', min, max, step, value: now[key] * scale, 'aria-label': label, oninput: (e) => { out.textContent = e.target.value + unit; set({ [key]: e.target.value / scale }, key); } }));
    };
    const choices = (key, list) => h('div', { class: 'chips' }, ...list.map(([v, label]) => h('button', { 'aria-pressed': String(now[key] === v), onclick: (e) => { e.currentTarget.blur(); set({ [key]: v }); } }, label)));
    const parts = [h('h3', {}, NAMES[kind] || kind)];
    if (!m && HINTS[kind]) parts.push(h('p', { class: 'hint' }, HINTS[kind]));
    if (kind === 'text') parts.push(swatches(INKS, 'color'), range('Size', 'size', 6, 96, 1, ' pt'), choices('font', [['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono']]), choices('bold', [[false, 'Regular'], [true, 'Bold']]));
    if (kind === 'highlight') parts.push(choices('style', [['marker', 'Marker'], ['underline', 'Underline'], ['strike', 'Strike']]), swatches(now.style === 'marker' ? MARKERS : INKS, 'color'));
    if (['ink', 'rect', 'ellipse', 'arrow', 'line'].includes(kind)) parts.push(swatches(INKS, 'color'), range('Thickness', 'width', 0.5, 20, 0.5, ' pt'));
    if (kind === 'rect' || kind === 'ellipse') parts.push(h('div', { class: 'field' }, h('div', { class: 'label' }, 'Fill'), swatches(INKS, 'fill', true)));
    if (kind === 'note') parts.push(swatches(MARKERS, 'color'), m ? h('textarea', { class: 'input', id: 'opt-note', placeholder: 'Write a note', oninput: (e) => set({ text: e.target.value }, 'text'), text: m.text }) : null);
    if (kind === 'image') parts.push(range('Strength', 'opacity', 10, 100, 5, '%', 100));
    if (kind === 'crop') {
      const p = pageOf(current);
      parts.push(h('button', { class: 'btn block', disabled: !p?.crop, onclick: () => change(() => { for (const q of doc.pages) q.crop = { ...p.crop }; }) }, 'Use for all pages'),
        h('button', { class: 'btn block', disabled: !doc.pages.some((q) => q.crop), onclick: () => change(() => { for (const q of selected.size ? targets() : doc.pages) delete q.crop; }) }, 'Remove crop'),
        h('button', { class: 'btn primary block', onclick: () => setTool('select') }, 'Done'));
    }
    if (m) parts.push(h('div', { class: 'row2' }, h('button', { class: 'btn', onclick: copyMark }, icon('copy'), 'Copy'), h('button', { class: 'btn danger', onclick: dropMark }, icon('trash'), 'Delete')));
    el.options.replaceChildren(...parts.filter(Boolean));
  }
  function dropMark() { const { key, id } = picked; change(() => { const p = pageOf(key); p.marks = p.marks.filter((m) => m.id !== id); picked = null; }); }
  function copyMark() { const p = pageOf(picked.key), { id, ...rest } = structuredClone(pickedMark()); addMark(p, moveBy(rest, 12, 12)); }

  // ---------- Document settings ----------
  const SETUP = { '#s-numbers': 'numbers', '#s-number-text': 'numberText', '#s-start': 'start', '#s-header': 'header', '#s-footer': 'footer', '#s-paper': 'paper', '#s-margin': 'margin' };
  for (const [id, key] of Object.entries(SETUP)) $(id).addEventListener('input', (e) => { const v = key === 'start' ? Math.max(1, Math.floor(+e.target.value) || 1) : key === 'margin' ? +e.target.value : e.target.value; change(() => { doc.setup[key] = v; }, key); });
  for (const key of ['title', 'author', 'subject', 'keywords']) $(`#i-${key}`).addEventListener('input', (e) => change(() => { doc.info[key] = e.target.value; }, `info-${key}`));
  const watermark = () => ({ size: 70, opacity: 0.2, angle: 45, ...doc.setup.watermark });
  const setWatermark = (patch, tag) => change(() => { doc.setup.watermark = { ...watermark(), ...patch }; }, tag);
  $('#w-text').addEventListener('input', (e) => setWatermark({ text: e.target.value, asset: null }, 'w-text'));
  $('#w-size').addEventListener('input', (e) => setWatermark({ size: +e.target.value }, 'w-size'));
  $('#w-opacity').addEventListener('input', (e) => setWatermark({ opacity: e.target.value / 100 }, 'w-opacity'));
  $('#w-angle').addEventListener('input', (e) => setWatermark({ angle: +e.target.value }, 'w-angle'));
  $('#w-logo').onclick = async () => {
    if (doc.setup.watermark?.asset) return setWatermark({ asset: null });
    const [f] = await pick({ accept: 'image/*' });
    if (f) await task('Could not use the picture', async () => { const asset = await addAsset(f); setWatermark({ asset, text: '' }); });
  };
  // Presets shared with the other studios. Here a watermark is always in the middle, and angles turn the other way.
  Studio.watermarkPresets({
    mount: $('#w-presets'),
    get() {
      const w = watermark(), a = w.asset && assets.get(w.asset);
      if (!a) return w.text ? { ...w, angle: -w.angle, place: 'center', color: '#888888' } : null;
      const id = `pdf-${w.asset}`;
      Watermark.logos.set(id, { url: a.url });
      return { ...w, angle: -w.angle, place: 'center', logo: id };
    },
    apply: (m) => task('Could not use it', async () => {
      const logo = m.logo && Watermark.logos.get(m.logo), asset = logo ? await addAsset(new Blob([Studio.b64ToBytes(logo.url.split(',')[1])], { type: 'image/png' })) : null;
      setWatermark({ text: m.text, asset, size: m.size, opacity: m.opacity, angle: -m.angle });
    }),
  });
  function renderSetup() {
    const put = (id, v) => { const node = $(id); if (node !== document.activeElement && node.value !== String(v)) { node.value = v; if (node.type === 'range') node.dispatchEvent(new Event('change')); } };
    const s = doc.setup, w = watermark();
    put('#s-numbers', s.numbers || ''); put('#s-number-text', s.numberText || '{page}'); put('#s-start', s.start || 1); put('#s-header', s.header || ''); put('#s-footer', s.footer || ''); put('#s-paper', s.paper || ''); put('#s-margin', s.margin || 0); $('#s-margin').closest('.field').hidden = !s.paper;
    put('#w-text', w.text || ''); put('#w-size', w.size); put('#w-opacity', Math.round(w.opacity * 100)); put('#w-angle', w.angle);
    $('#o-w-size').textContent = `${w.size}%`; $('#o-w-opacity').textContent = `${Math.round(w.opacity * 100)}%`; $('#o-w-angle').textContent = `${w.angle}°`;
    $('#w-logo span').textContent = w.asset ? 'Remove the picture' : 'Use a picture';
    for (const key of ['title', 'author', 'subject', 'keywords']) put(`#i-${key}`, doc.info[key]);
  }
  function renderSources() {
    const list = inUse();
    $('#sources').replaceChildren(...(list.length < 2 ? [] : list.map((s) => h('div', { class: 'file' },
      h('div', { class: 'thumb' }, h('span', { class: 'dot', style: { background: s.color } })),
      h('div', { class: 'meta' }, h('b', { text: s.name }), h('span', { text: `${doc.pages.filter((p) => p.src === s.id).length} of ${s.sizes.length} pages · ${fmtBytes(s.size)}` })),
      h('button', { class: 'btn sm ghost icon', title: 'Take this file out', onclick: () => remove(doc.pages.filter((p) => p.src === s.id)) }, icon('x'))))));
  }

  // ---------- Find ----------
  const textItems = new Map();
  let measurer;
  const measure = (s) => { measurer ||= h('canvas').getContext('2d'); measurer.font = '100px Helvetica, Arial, sans-serif'; return measurer.measureText(s).width; };
  async function itemsOf(p) {
    const src = sources.get(p.src), key = `${p.src}:${p.index}`;
    if (src.kind !== 'pdf') return [];
    if (!textItems.has(key)) {
      const page = await src.pdf.getPage(p.index + 1), view = page.getViewport({ scale: 1 }).transform;
      const { items } = await page.getTextContent();
      textItems.set(key, items.filter((it) => 'str' in it).map((it) => ({ str: it.str, tx: pdfjsLib.Util.transform(view, it.transform), width: it.width, eol: it.hasEOL })));
    }
    return textItems.get(key);
  }
  async function search(query, list = doc.pages, options = {}) {
    const out = [];
    for (const p of list) for (const hit of Marks.findText(await itemsOf(p), query, { measure, ...options })) out.push({ key: p.key, ...hit });
    return out;
  }
  let findRun = 0;
  async function find() {
    const run = ++findRun, query = $('#find-text').value, hits = query.trim() ? await search(query) : [];
    if (run !== findRun) return;
    found = hits; foundAt = hits.length ? 0 : -1;
    showFound();
  }
  function showFound() {
    $('#find-count').textContent = found.length ? `${foundAt + 1} of ${found.length}` : $('#find-text').value.trim() ? 'Nothing found' : '';
    for (const id of ['#find-prev', '#find-next', '#find-mark', '#find-redact']) $(id).disabled = !found.length;
    renderPapers();
    if (found[foundAt]) goTo(found[foundAt].key, found[foundAt].rects[0]);
  }
  const step = (by) => { if (found.length) { foundAt = (foundAt + by + found.length) % found.length; showFound(); } };
  function markFound(make) {
    const hits = found;
    change(() => { for (const f of hits) marksOf(pageOf(f.key)).push(...make(f.rects).map((m) => ({ id: 'm' + (++markSeq), ...m }))); found = []; foundAt = -1; });
    $('#find-count').textContent = `${hits.length} marked`;
  }
  // A little wider than the letters, because the exact place inside a line is estimated.
  const redactions = (rects) => rects.map((r) => ({ type: 'redact', x: r.x - r.h * 0.15, y: r.y - 1, w: r.w + r.h * 0.3, h: r.h + 2 }));
  const highlights = (rects) => [{ type: 'highlight', rects, ...style.highlight }];
  const openFind = () => { if (mode !== 'edit') setMode('edit'); $('#find').hidden = false; $('#find-text').focus(); $('#find-text').select(); showFound(); };
  const closeFind = () => { $('#find').hidden = true; found = []; foundAt = -1; renderPapers(); };
  let findTimer;
  $('#find-text').addEventListener('input', () => { clearTimeout(findTimer); findTimer = setTimeout(find, 200); });
  $('#find-text').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); } if (e.key === 'Escape') closeFind(); });
  $('#find-open').onclick = openFind;
  $('#find-close').onclick = closeFind;
  $('#find-prev').onclick = () => step(-1);
  $('#find-next').onclick = () => step(1);
  $('#find-mark').onclick = () => markFound(highlights);
  $('#find-redact').onclick = () => markFound(redactions);

  // ---------- Signature ----------
  const pad = $('#sign-pad'), ink = pad.getContext('2d');
  let signed = false;
  const clearPad = () => { ink.clearRect(0, 0, pad.width, pad.height); signed = false; $('#sign-text').value = ''; };
  pad.addEventListener('pointerdown', (e) => {
    if (signMode.get() !== 'draw') return;
    const spot = (ev) => { const r = pad.getBoundingClientRect(); return [((ev.clientX - r.left) / r.width) * pad.width, ((ev.clientY - r.top) / r.height) * pad.height]; };
    let last = spot(e);
    signed = true;
    Object.assign(ink, { strokeStyle: '#14213d', lineWidth: 7, lineCap: 'round', lineJoin: 'round' });
    follow(e, (ev) => { const to = spot(ev); ink.beginPath(); ink.moveTo(...last); ink.lineTo(...to); ink.stroke(); last = to; }, () => {});
  });
  const signMode = Studio.seg($('#sign-mode'), (v) => { clearPad(); $('#sign-text').hidden = v !== 'type'; if (v === 'type') $('#sign-text').focus(); });
  $('#sign-text').addEventListener('input', (e) => {
    ink.clearRect(0, 0, pad.width, pad.height);
    signed = Boolean(e.target.value.trim());
    let size = 170;
    const face = () => { ink.font = `italic ${size}px "Snell Roundhand", "Segoe Script", "Brush Script MT", "Dancing Script", cursive`; };
    for (face(); size > 30 && ink.measureText(e.target.value).width > pad.width - 80; size -= 6) face();
    Object.assign(ink, { fillStyle: '#14213d', textBaseline: 'middle', textAlign: 'center' });
    ink.fillText(e.target.value, pad.width / 2, pad.height / 2);
  });
  $('#sign-clear').onclick = clearPad;
  $('#sign-close').onclick = () => $('#sign').close();
  $('#sign-upload').onclick = async () => { $('#sign').close(); await placePicture(); };
  $('#sign-add').onclick = () => task('Could not add the signature', async () => {
    if (!signed) return toast('Draw or type your signature first');
    const { data, width, height } = ink.getImageData(0, 0, pad.width, pad.height);
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const cut = h('canvas', { width: x1 - x0 + 9, height: y1 - y0 + 9 });
    cut.getContext('2d').drawImage(pad, 4 - x0, 4 - y0);
    $('#sign').close();
    placeAsset(await addAsset(await toBlob(cut, 'image/png')), Math.min(180, viewRect(pageOf(current)).w * 0.4));
  });

  // ---------- Saving ----------
  const fileName = () => (el.name.value.trim() || 'document').replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, '_');
  async function drawPdf(pdf, n, width) {
    const page = await pdf.getPage(n), base = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: width(base) / base.width });
    const c = h('canvas', { width: Math.round(viewport.width), height: Math.round(viewport.height) }), g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: g, viewport }).promise;
    return { canvas: c, scale: viewport.scale };
  }
  async function raster(bytes, rects) {
    const pdf = await openPdf(bytes), { canvas, scale } = await drawPdf(pdf, 1, (b) => Math.min(3600, (b.width * 200) / 72)), g = canvas.getContext('2d');
    pdf.cleanup();
    g.fillStyle = '#000';
    for (const r of rects) g.fillRect(Math.floor(r.x * scale), Math.floor(r.y * scale), Math.ceil(r.w * scale) + 1, Math.ceil(r.h * scale) + 1);
    return { bytes: await canvasBytes(canvas, 'image/jpeg', 0.92), mime: 'image/jpeg' };
  }
  /** Text in scripts the PDF standard fonts lack (Hindi, emoji) goes in as a sharp picture. */
  async function textImage(m) {
    const box = textBox(m), scale = Math.min(4, 3000 / Math.max(box.w, 1)), c = h('canvas', { width: Math.ceil(box.w * scale) + 2, height: Math.ceil(box.h * scale) }), g = c.getContext('2d');
    g.scale(scale, scale);
    g.font = `${m.bold ? 'bold ' : ''}${m.size}px ${Marks.FONTS[m.font] || Marks.FONTS.sans}`;
    g.fillStyle = m.color;
    m.text.split('\n').forEach((line, i) => g.fillText(line, 0, m.size * (Marks.ASCENT + 0.1 + i * Marks.LINE)));
    return { bytes: await canvasBytes(c), w: c.width / scale, h: c.height / scale };
  }
  const SMALL = { small: [1200, 0.55], medium: [1800, 0.75] };
  const recoder = (level) => async (bytes) => {
    const [side, quality] = SMALL[level], pic = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }), { imageOrientation: 'none' });
    const k = Math.min(1, side / Math.max(pic.width, pic.height)), c = h('canvas', { width: Math.max(1, Math.round(pic.width * k)), height: Math.max(1, Math.round(pic.height * k)) });
    c.getContext('2d').drawImage(pic, 0, 0, c.width, c.height);
    return { bytes: await canvasBytes(c, 'image/jpeg', quality), w: c.width, h: c.height };
  };
  async function buildPdf(list, progress, { cache, small } = {}) {
    const filled = new Map([...sources].map(([id, s]) => [id, { ...s, form: doc.forms[id] }]));
    const bytes = await PdfWrite.build(PDFLib, {
      pages: list, sources: filled, assets, setup: doc.setup, info: doc.info, infoChanged: JSON.stringify(doc.info) !== firstInfo, name: fileName(),
      raster, textImage, cache, progress, shrink: small ? recoder(small) : null,
    });
    return new Blob([bytes], { type: 'application/pdf' });
  }
  async function save(list = doc.pages, suffix = '') {
    if (!list.length) return toast('There are no pages to save');
    await task('Could not save', async (progress) => {
      const blob = await buildPdf(list, progress);
      await Studio.output(blob, fileName() + suffix + '.pdf', { document: !suffix });
    });
  }

  // Groups of pages for splitting, from the current page order.
  function splitGroups(mode, n, ranges) {
    if (mode === 'each') return doc.pages.map((p) => [p]);
    if (mode === 'every') {
      const size = Math.max(1, Math.floor(n) || 1), out = [];
      for (let i = 0; i < doc.pages.length; i += size) out.push(doc.pages.slice(i, i + size));
      return out;
    }
    return parseRanges(ranges, doc.pages.length).map((r) => r.map((i) => doc.pages[i]));
  }
  // "1-3, 5, 8-" -> [[0,1,2],[4],[7..last]]
  function parseRanges(text, count) {
    const groups = [];
    for (const part of String(text || '').split(/[,;]+/).map((s) => s.trim()).filter(Boolean)) {
      const m = part.match(/^(\d*)\s*-\s*(\d*)$|^(\d+)$/);
      if (!m) throw new Error(`"${part}" is not a page range`);
      let a, b;
      if (m[3]) a = b = +m[3];
      else { a = m[1] ? +m[1] : 1; b = m[2] ? +m[2] : count; }
      if (a < 1 || b > count || a > b) throw new Error(`"${part}" is outside 1–${count}`);
      groups.push(Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i));
    }
    if (!groups.length) throw new Error('Type page ranges such as 1-3, 4-8');
    return groups;
  }


  async function splitToZip(groups, progress) {
    const files = {}, pad = String(groups.length).length, cache = new Map();
    for (let i = 0; i < groups.length; i++) {
      const blob = await buildPdf(groups[i], (f) => progress?.((i + f) / groups.length), { cache });
      files[`${fileName()}-${String(i + 1).padStart(pad, '0')}.pdf`] = new Uint8Array(await blob.arrayBuffer());
    }
    return new Blob([fflate.zipSync(files, { level: 0 })], { type: 'application/zip' });
  }
  /** Pictures of pages exactly as they would be saved, one at a time. */
  async function* pagePictures(list, width) {
    // Build the whole document so numbers match, then draw only the wanted pages.
    const plain = !Object.values(doc.setup).some(Boolean), pdf = await openPdf(new Uint8Array(await (await buildPdf(plain ? list : doc.pages)).arrayBuffer()));
    try {
      for (const [i, p] of list.entries()) yield (await drawPdf(pdf, plain ? i + 1 : doc.pages.indexOf(p) + 1, width)).canvas;
    } finally { pdf.cleanup(); }
  }
  const dpiWidth = (dpi) => (base) => Math.min(12000, (base.width / 72) * dpi);

  async function print() {
    await task('Could not print', async (progress) => {
      const area = $('#print-area'), list = selected.size ? targets() : doc.pages, urls = [];
      let i = 0;
      for await (const canvas of pagePictures(list, dpiWidth(200))) { urls.push(URL.createObjectURL(await toBlob(canvas, 'image/jpeg', 0.92))); progress(++i / list.length); }
      area.replaceChildren(...urls.map((src) => h('img', { src, alt: '' })));
      await Promise.all([...area.children].map((img) => img.decode()));
      window.print();
      area.replaceChildren();
      urls.forEach((u) => URL.revokeObjectURL(u));
    });
  }

  // ---------- Buttons and keys ----------
  function setMode(next) {
    mode = next;
    el.stage.dataset.mode = mode;
    if (modeSeg.get() !== mode) modeSeg.set(mode);
    if (mode === 'arrange') { setTool('select'); $('#find').hidden = true; found = []; } else selected.clear();
    render();
    if (mode === 'edit' && current) goTo(current);
  }
  const modeSeg = Studio.seg($('#mode'), (v) => { if (v !== mode) setMode(v); });
  $('#tool-set').addEventListener('click', (e) => {
    const next = e.target.closest('[data-tool]')?.dataset.tool;
    if (next === 'image') placePicture();
    else if (next === 'sign') { clearPad(); $('#sign').showModal(); }
    else if (next) setTool(next);
  });
  const openPicker = async () => addFiles(await pick({ accept: ACCEPT, multiple: true }));
  $('#open').onclick = openPicker;
  $('#add').onclick = openPicker;
  $('#undo').onclick = undo;
  $('#redo').onclick = redo;
  $('#rot-l').onclick = () => rotate(-90);
  $('#rot-r').onclick = () => rotate(90);
  $('#dup').onclick = () => duplicate();
  $('#blank').onclick = () => addBlank();
  $('#del').onclick = () => remove();
  $('#print').onclick = print;
  $('#sel-all').onclick = () => { selected = new Set(doc.pages.map((p) => p.key)); render(); };
  $('#sel-none').onclick = () => { selected.clear(); render(); };
  function setZoom(f) {
    if (mode === 'arrange') {
      thumbWidth = f ? Math.max(90, Math.min(320, Math.round(thumbWidth * f))) : 150;
      document.documentElement.style.setProperty('--thumb', thumbWidth + 'px');
      render();
      return;
    }
    const box = el.papers, middle = (box.scrollTop + box.clientHeight / 2) / box.scrollHeight;
    zoom = f ? Math.max(0.25, Math.min(6, zoom * f)) : 1;
    renderPapers();
    box.scrollTop = middle * box.scrollHeight - box.clientHeight / 2;
  }
  $('#zoom-in').onclick = () => setZoom(1.25);
  $('#zoom-out').onclick = () => setZoom(0.8);
  $('#zoom-fit').onclick = () => setZoom(0);
  el.papers.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(Math.exp(-e.deltaY * 0.006)); } }, { passive: false });
  el.name.addEventListener('input', () => { el.name.dataset.touched = '1'; });
  $('#save').onclick = () => save();
  $('#save-sel').onclick = () => save(doc.pages.filter((p) => selected.has(p.key)), '-selection');
  async function markdownBrief({ fromPage, toPage, maxChars = 20000, signal } = {}) {
    need();
    const list = fromPage != null
      ? pageList(Array.from({ length: (toPage ?? fromPage) - fromPage + 1 }, (_, i) => fromPage + i))
      : (selected.size ? doc.pages.filter((p) => selected.has(p.key)) : doc.pages);
    if (!list.length) throw new Error('Select at least one page');
    const src = sources.get(list[0].src);
    const nums = list.map((p) => p.index + 1);
    const start = fromPage ?? Math.min(...nums);
    const end = toPage ?? Math.max(...nums);
    const { extractPdfText, formatPdfBrief } = await loadPdfText();
    let extracted;
    if (src?.kind === 'pdf' && src.bytes) {
      extracted = await extractPdfText(src.bytes, { fromPage: start, toPage: end, maxChars, signal, onProgress: () => {} });
    } else {
      const parts = [];
      for (const p of list) parts.push(await textOf(p));
      extracted = { text: parts.join('\n\n'), pages: doc.pages.length, truncated: false };
    }
    const title = `${fileName()} brief`;
    const md = formatPdfBrief({
      title, sourceName: src?.name || `${fileName()}.pdf`, fromPage: start, toPage: end,
      pages: extracted.pages, text: extracted.text, truncated: extracted.truncated,
    });
    const name = `${fileName()}-brief.md`;
    const saved = await Studio.output(new Blob([md], { type: 'text/markdown' }), name, { document: false });
    if (saved?.path) await host.openIn('notes', saved.path).catch(() => {});
    return { name, path: saved?.path, fromPage: start, toPage: end, truncated: extracted.truncated, text: extracted.text };
  }
  const runBrief = () => task('Could not make a brief', () => markdownBrief());
  $('#md-brief').onclick = runBrief;
  $('#md-brief-side').onclick = runBrief;
  $('#small').onclick = () => task('Could not save', async (progress) => {
    const before = (await buildPdf(doc.pages)).size, blob = await buildPdf(doc.pages, progress, { small: $('#small-level').value });
    if (blob.size > before * 0.97) return toast('This PDF is already about as small as it gets');
    await Studio.output(blob, fileName() + '-small.pdf', { document: false });
    toast(`${fmtBytes(before)} became ${fmtBytes(blob.size)}`);
  });

  const splitMode = Studio.seg($('#split-mode'), (v) => { $('#split-n-row').hidden = v !== 'every'; $('#split-r-row').hidden = v !== 'ranges'; });
  $('#split').onclick = () => task('Could not split', async (progress) => {
    const groups = splitGroups(splitMode.get(), +$('#split-n').value, $('#split-r').value), zip = await splitToZip(groups, progress);
    download(zip, fileName() + '-split.zip');
    toast(`${groups.length} files · ${fmtBytes(zip.size)}`);
  });
  $('#to-images').onclick = () => task('Could not export pictures', async (progress) => {
    const list = selected.size ? targets() : doc.pages, fmt = $('#img-fmt').value, ext = fmt === 'jpeg' ? 'jpg' : fmt, pad = String(list.length).length, files = {};
    let i = 0;
    for await (const canvas of pagePictures(list, dpiWidth(+$('#img-dpi').value))) {
      progress(i / list.length);
      const blob = await toBlob(canvas, 'image/' + fmt, 0.9);
      if (list.length === 1) return download(blob, `${fileName()}.${ext}`);
      files[`${fileName()}-${String(++i).padStart(pad, '0')}.${ext}`] = new Uint8Array(await blob.arrayBuffer());
    }
    download(new Blob([fflate.zipSync(files, { level: 0 })], { type: 'application/zip' }), fileName() + '-images.zip');
  });

  const KEYS = { v: 'select', t: 'text', h: 'highlight', d: 'ink', b: 'rect', o: 'ellipse', a: 'arrow', l: 'line', n: 'note', x: 'redact', c: 'crop' };
  addEventListener('keydown', (e) => {
    if (!doc.pages.length || $('#sign').open) return;
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
    if (mod && key === 'f') { e.preventDefault(); return openFind(); }
    if (mod && key === 'p') { e.preventDefault(); return print(); }
    if (e.target.closest('input:not([type="range"], [type="checkbox"], [type="radio"], [type="color"]), textarea, select')) return;
    const nudge = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (mod && key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && key === 'y') { e.preventDefault(); redo(); }
    else if (mod && key === 'a' && mode === 'arrange') { e.preventDefault(); $('#sel-all').click(); }
    else if (mod && key === 'd' && picked) { e.preventDefault(); copyMark(); }
    else if (mod) return;
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (picked) { e.preventDefault(); dropMark(); } else if (selected.size) { e.preventDefault(); remove(); }
    } else if (nudge && picked && !e.target.closest('input')) { e.preventDefault(); const n = e.shiftKey ? 10 : 1; change(() => moveBy(pickedMark(), nudge[0] * n, nudge[1] * n), `nudge-${picked.id}`); }
    else if (e.key === 'Escape') { if (picked) choose(picked.key, null); else if (tool !== 'select') setTool('select'); else { selected.clear(); render(); } }
    else if (key === 'r') rotate(e.shiftKey ? -90 : 90);
    else if (KEYS[key] && mode === 'edit') setTool(KEYS[key]);
  });

  onDrop((files) => addFiles(files), { accept: ACCEPT, label: 'Drop PDFs or pictures to add them' });
  host.onOpen((file) => addFiles([file]));

  // ---------- Research: citations, agent context, source inbox ----------
  let openDoc = { handle: null, path: '', workspaceId: null, revision: null, name: '' };
  let lastExcerpt = { text: '', page: 1 };
  function researchKit() {
    const kit = globalThis.ResearchKit;
    if (!kit) throw new Error('Research helpers are not loaded');
    return kit;
  }
  function currentPageNumber() {
    if (!current) return 1;
    return doc.pages.findIndex((p) => p.key === current) + 1 || 1;
  }
  function goToPageNumber(n) {
    const page = doc.pages[Number(n) - 1];
    if (page) goTo(page.key);
  }
  function sendAgentContext(item) {
    if (typeof Phy?.addAgentContext === 'function') return Phy.addAgentContext(item);
    parent.postMessage({ phy: 'os.agentContext', item }, '*');
    return Promise.resolve({ ok: true, fixture: true, item });
  }
  function sendOpenDocument(req) {
    if (typeof Phy?.openDocument === 'function') return Phy.openDocument(req);
    parent.postMessage({ phy: 'os.openDocument', ...req }, '*');
    return Promise.resolve({ sessionId: null, appId: req.appId, revision: null, fixture: true });
  }
  function selectedPassage() {
    const sel = getSelection();
    if (!sel || sel.isCollapsed) return '';
    return String(sel.toString() || '').replace(/\s+/g, ' ').trim();
  }
  function hideCitePop() { $('#cite-pop').hidden = true; }
  function placeCitePop() {
    const pop = $('#cite-pop');
    const sel = getSelection();
    if (!sel?.rangeCount) return hideCitePop();
    const r = sel.getRangeAt(0).getBoundingClientRect();
    pop.hidden = false;
    pop.style.left = Math.max(8, Math.min(innerWidth - 220, r.left)) + 'px';
    pop.style.top = Math.max(8, r.bottom + 8) + 'px';
  }
  async function excerptActions(kind) {
    const research = researchKit();
    const text = lastExcerpt.text || selectedPassage();
    const page = lastExcerpt.page || currentPageNumber();
    const path = openDoc.path || inUse()[0]?.name || 'document.pdf';
    if (kind === 'copy') {
      const md = research.copyWithCitation({ text, path, page, label: openDoc.name || path });
      try { await navigator.clipboard.writeText(md); } catch { download(new Blob([md], { type: 'text/markdown' }), 'citation.md'); }
      toast('Copied with citation');
      return md;
    }
    if (kind === 'insert') {
      const md = research.copyWithCitation({ text, path, page, label: openDoc.name || path });
      await sendOpenDocument({
        workspaceId: openDoc.workspaceId,
        path: openDoc.path,
        appId: 'notes',
        mode: 'readwrite',
        placement: 'split',
      }).catch(() => {});
      parent.postMessage({ phy: 'os.insertText', text: md, workspaceId: openDoc.workspaceId }, '*');
      toast('Insert into the open document');
      return md;
    }
    const item = research.excerptContextItem({
      workspaceId: openDoc.workspaceId,
      path,
      revision: openDoc.revision,
      page,
      text,
      label: `${openDoc.name || path} p. ${page}`,
    });
    await sendAgentContext(item);
    toast('Added to Agent context');
    return item;
  }
  document.addEventListener('selectionchange', () => {
    const text = selectedPassage();
    if (!text || tool === 'highlight') { if (!$('#cite-pop').hidden && !text) hideCitePop(); return; }
    lastExcerpt = { text: text.slice(0, 4000), page: currentPageNumber() };
    placeCitePop();
  });
  $('#cite-copy-sel').onclick = () => task('Could not copy', () => excerptActions('copy')).then(hideCitePop);
  $('#cite-insert').onclick = () => task('Could not insert', () => excerptActions('insert')).then(hideCitePop);
  $('#cite-agent').onclick = () => task('Could not add context', () => excerptActions('agent')).then(hideCitePop);
  $('#cite-copy').onclick = () => task('Could not copy', () => excerptActions('copy'));
  async function pagesAsRecords() {
    const out = [];
    for (const p of doc.pages) out.push({ page: numberOf(p), text: await textOf(p) });
    return out;
  }
  async function previewRange() {
    const research = researchKit();
    const fromPage = Math.max(1, +$('#ctx-from').value || 1);
    const toPage = Math.max(fromPage, +$('#ctx-to').value || fromPage);
    const bound = research.pageRangeContext({
      pages: await pagesAsRecords(),
      fromPage,
      toPage,
      workspaceId: openDoc.workspaceId,
      path: openDoc.path || inUse()[0]?.name,
      revision: openDoc.revision,
      label: `${openDoc.name || fileName()} pp. ${fromPage}–${toPage}`,
    });
    $('#ctx-preview').textContent = `${bound.chars} characters` + (bound.truncated ? ' (truncated)' : '') + (bound.preview ? ` · ${bound.preview.slice(0, 180)}` : '');
    return bound;
  }
  $('#ctx-preview-btn').onclick = () => task('Could not preview', previewRange);
  $('#ctx-add').onclick = () => task('Could not add context', async () => {
    const bound = await previewRange();
    await sendAgentContext(bound.item);
    toast('Page range added to Agent');
  });
  async function refreshInbox() {
    const research = researchKit();
    const clipsRaw = typeof Phy !== 'undefined' && Phy.store
      ? await Phy.store.get('research.clips').catch(() => null)
      : null;
    let clips = [];
    try { clips = clipsRaw ? JSON.parse(clipsRaw) : []; } catch { clips = []; }
    const pdfs = inUse().filter((s) => s.kind === 'pdf').map((s) => ({ name: s.name, path: openDoc.path || s.name, capturedAt: null }));
    const items = research.listSourceInbox({ clips: Array.isArray(clips) ? clips : [], pdfs });
    const box = $('#source-inbox');
    box.replaceChildren(...(items.length ? items.map((item) => {
      const row = h('div', { class: 'src-item' });
      row.append(h('b', {}, item.title));
      if (item.url) row.append(h('small', {}, item.url));
      row.append(h('small', {}, item.provenance + (item.capturedAt ? ` · ${item.capturedAt}` : '')));
      const fileBtn = h('button', { class: 'btn sm', type: 'button' }, item.filed ? 'Filed' : 'File into project');
      fileBtn.onclick = () => {
        const plan = research.fileSourcePlan(item, 'Sources');
        parent.postMessage({ phy: 'os.fileSource', ...plan }, '*');
        toast(`File to ${plan.to}`);
      };
      row.append(fileBtn);
      return row;
    }) : [h('p', { class: 'hint' }, 'Clips and imported PDFs appear here.')]));
    try {
      const listed = await host.list('').catch(() => []);
      const media = research.listProjectMedia(listed);
      $('#media-list').replaceChildren(...(media.length ? media.map((m) => {
        const row = h('div', { class: 'src-item' });
        row.append(h('b', {}, m.name));
        row.append(h('small', {}, `${m.kind}${m.size ? ` · ${fmtBytes(m.size)}` : ''}`));
        return row;
      }) : [h('p', { class: 'hint' }, 'No images or media in this folder yet.')]));
    } catch {
      $('#media-list').replaceChildren(h('p', { class: 'hint' }, 'Media listing needs a project folder.'));
    }
  }
  function applyOpenedDocument(opened) {
    if (!opened) return;
    openDoc = {
      handle: opened.handle || null,
      path: opened.relPath || opened.path || opened.name || '',
      workspaceId: opened.workspaceId || null,
      revision: opened.rev || opened.revision || null,
      name: opened.name || '',
    };
    if (opened.page) goToPageNumber(opened.page);
  }
  async function openFromHandle(opened) {
    applyOpenedDocument(opened);
    const docs = Phy.documents;
    let file;
    if (docs && opened?.handle && typeof docs.read === 'function') {
      const payload = await docs.read(opened.handle);
      const bytes = payload.bytes || payload.data;
      const name = payload.name || opened.name || 'document.pdf';
      const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: 'application/pdf' });
      file = new File([blob], name, { type: 'application/pdf' });
    }
    if (file) {
      closeAll();
      await addFiles([file]);
      if (opened.page) goToPageNumber(opened.page);
    }
    refreshInbox();
  }
  globalThis.PdfResearch = {
    goToPageNumber,
    excerptActions,
    previewRange,
    applyOpenedDocument,
    currentPageNumber,
    setExcerpt(text, page) { lastExcerpt = { text, page: page || currentPageNumber() }; },
  };
  if (typeof Phy !== 'undefined' && Phy.documents?.onOpen) {
    Phy.documents.onOpen((opened) => task('Could not open the PDF', () => openFromHandle(opened)));
  }
  refreshInbox();
  Studio.useLibrary({
    accept: ['pdf'],
    async open(file) { closeAll(); await addFiles([file]); },
    close: closeAll,
    onRename: (name) => { el.name.value = name; PhyTitlebar.refresh(); },
    async thumb(file) {
      const pdf = await openPdf(new Uint8Array(await file.arrayBuffer()));
      const { canvas } = await drawPdf(pdf, 1, (b) => (96 * b.width) / Math.min(b.width, b.height));
      pdf.cleanup();
      return canvas.toDataURL('image/webp', 0.8);
    },
  });
  Studio.useFileInfo({
    file: () => { const s = inUse()[0]; return s && new File([s.bytes], s.name, { type: s.kind === 'pdf' ? 'application/pdf' : s.mime }); },
    fields: () => doc.info,
    apply: (c) => change(() => { for (const k of ['title', 'author', 'subject', 'keywords']) if (c[k] !== undefined) doc.info[k] = c[k]; }),
  });
  render();

  // ---------- Agent tools (see mcp.json) ----------
  const pageList = (nums) => {
    if (nums == null || nums === 'all') return doc.pages.slice();
    const arr = Array.isArray(nums) ? nums : parseRanges(String(nums), doc.pages.length).flat().map((i) => i + 1);
    return arr.map((n) => {
      if (!Number.isInteger(n) || n < 1 || n > doc.pages.length) throw new Error(`Page ${n} does not exist (1–${doc.pages.length})`);
      return doc.pages[n - 1];
    });
  };
  const numberOf = (p) => doc.pages.findIndex((q) => q.key === p.key) + 1;
  const describePages = () => doc.pages.map((p, i) => {
    const [w, hgt] = fullSize(p), s = sources.get(p.src);
    return { page: i + 1, file: s.name, source_page: p.index + 1, rotation: p.rot, width_pt: Math.round(w), height_pt: Math.round(hgt), marks: marksOf(p).length, ...(p.crop ? { crop: p.crop } : {}) };
  });
  const textOf = async (p) => (await itemsOf(p)).map((it) => it.str + (it.eol ? '\n' : '')).join('').replace(/[ \t]+\n/g, '\n').trim();
  const outName = (name, ext) => (String(name || fileName()).replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|]+/g, '_') || 'document') + ext;
  const num = (v, name, min = -1e5, max = 1e5) => { const n = Number(v); if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${name} must be a number from ${min} to ${max}`); return n; };
  const hex = (v, fallback) => { if (v == null) return fallback; if (!/^#[0-9a-f]{6}$/i.test(v)) throw new Error('Colours look like #1c7ed6'); return v; };
  async function markFrom(input) {
    const { type } = input;
    if (type === 'text') {
      const m = { type, x: num(input.x, 'x'), y: num(input.y, 'y'), text: String(input.text ?? '').slice(0, 5000), size: num(input.size ?? 14, 'size', 4, 300), font: ['serif', 'mono'].includes(input.font) ? input.font : 'sans', bold: Boolean(input.bold), color: hex(input.color, '#111111') };
      if (!m.text.trim()) throw new Error('Text needs text');
      return { ...m, ...textBox(m) };
    }
    if (type === 'note') return { type, x: num(input.x, 'x'), y: num(input.y, 'y'), text: String(input.text ?? '').slice(0, 5000), color: hex(input.color, '#ffe066') };
    if (type === 'line' || type === 'arrow') return { type, x: num(input.x, 'x'), y: num(input.y, 'y'), x2: num(input.x2, 'x2'), y2: num(input.y2, 'y2'), color: hex(input.color, '#e03131'), width: num(input.width ?? 2, 'width', 0.25, 50) };
    if (!['rect', 'ellipse', 'highlight', 'redact', 'image'].includes(type)) throw new Error(`Unknown mark type: ${type}`);
    const box = { x: num(input.x, 'x'), y: num(input.y, 'y'), w: num(input.w, 'w', 1), h: input.h == null && type === 'image' ? 0 : num(input.h, 'h', 1) };
    if (type === 'highlight') return { type, rects: [box], color: hex(input.color, '#ffe066'), style: 'marker' };
    if (type === 'redact') return { type, ...box };
    if (type === 'image') { const asset = await addAsset(await Studio.fileArg(input.path)), a = assets.get(asset); return { type, asset, ...box, h: box.h || (box.w * a.h) / a.w, opacity: num(input.opacity ?? 1, 'opacity', 0.05, 1) }; }
    return { type, ...box, color: hex(input.color, '#e03131'), width: num(input.width ?? 2, 'width', 0.25, 50), fill: hex(input.fill, '') };
  }
  const listMarks = (list = doc.pages) => list.flatMap((p) => marksOf(p).map((m) => ({ id: m.id, page: numberOf(p), type: m.type, ...Object.fromEntries(Object.entries(bounds(m)).map(([k, v]) => [k, Math.round(v * 10) / 10])), ...(m.text ? { text: m.text.slice(0, 200) } : {}) })));
  const need = () => { if (!doc.pages.length) throw new Error('No document is open. Use open first.'); };

  Studio.tools({
    describe: () => ({
      files: inUse().map((s) => ({ name: s.name, kind: s.kind, pages: s.sizes.length, bytes: s.size })),
      page_count: doc.pages.length, selected: doc.pages.flatMap((p, i) => (selected.has(p.key) ? [i + 1] : [])),
      pages: describePages(), setup: doc.setup, details: doc.info,
    }),
    async open({ path }) { await addFiles([await Studio.fileArg(path)]); return { page_count: doc.pages.length, files: inUse().map((s) => s.name) }; },
    clear() { closeAll(); Studio.unsaved(false); return { page_count: 0 }; },
    reorder({ order }) {
      const seenKeys = new Set(), list = pageList(order);
      if (!list.length) throw new Error('A document needs at least one page');
      change(() => { doc.pages = list.map((p) => { const twice = seenKeys.has(p.key); seenKeys.add(p.key); return twice ? copyOf(p) : p; }); selected.clear(); });
      return { page_count: doc.pages.length, pages: describePages() };
    },
    rotate({ pages: nums, degrees: deg = 90 }) {
      if (deg % 90) throw new Error('Rotation must be a multiple of 90');
      rotate(deg, pageList(nums));
      return { pages: describePages() };
    },
    delete({ pages: nums }) {
      const list = pageList(nums);
      if (new Set(list).size >= doc.pages.length) throw new Error('That would delete every page');
      remove(list);
      return { page_count: doc.pages.length };
    },
    add_blank_page({ after, width_pt, height_pt } = {}) {
      const size = width_pt && height_pt ? [num(width_pt, 'width_pt', 36, 5000), num(height_pt, 'height_pt', 36, 5000)] : null;
      return { page: numberOf(addBlank(after == null ? doc.pages.at(-1) : pageList([after])[0], size)), page_count: doc.pages.length };
    },
    crop({ pages: nums, x, y, w, h: high, remove: clear }) {
      const list = pageList(nums), box = clear ? null : { x: num(x, 'x', 0), y: num(y, 'y', 0), w: num(w, 'w', 20), h: num(high, 'h', 20) };
      for (const p of list) { const [fw, fh] = fullSize(p); if (box && (box.x + box.w > fw + 0.5 || box.y + box.h > fh + 0.5)) throw new Error(`The crop is larger than page ${numberOf(p)} (${Math.round(fw)} x ${Math.round(fh)} pt)`); }
      change(() => { for (const p of list) { if (box) p.crop = { ...box }; else delete p.crop; } });
      return { pages: describePages() };
    },
    async extract_text({ pages: nums, max_chars = 20000 }) {
      const out = [];
      let total = 0;
      for (const p of pageList(nums).slice(0, 500)) {
        const text = await textOf(p);
        out.push({ page: numberOf(p), text: text.slice(0, Math.max(0, max_chars - total)) });
        total += text.length;
        if (total >= max_chars) break;
      }
      return { pages: out, truncated: total > max_chars };
    },
    async extract_brief({ pages: nums, max_chars = 20000 } = {}) {
      const list = pageList(nums);
      const first = numberOf(list[0]);
      const last = numberOf(list.at(-1));
      return markdownBrief({ fromPage: first, toPage: last, maxChars: max_chars });
    },
    async find_text({ query, pages: nums }) {
      const hits = await search(String(query ?? ''), pageList(nums));
      return { count: hits.length, matches: hits.slice(0, 200).map((f) => ({ page: numberOf(pageOf(f.key)), context: f.context, boxes: f.rects.map((r) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) })) })) };
    },
    async mark_text({ query, pages: nums, as = 'highlight', color }) {
      if (!['highlight', 'underline', 'strike', 'redact'].includes(as)) throw new Error('as must be highlight, underline, strike or redact');
      const paint = hex(color, as === 'highlight' ? '#ffe066' : '#e03131'), hits = await search(String(query ?? ''), pageList(nums));
      if (!hits.length) return { marked: 0 };
      change(() => { for (const f of hits) marksOf(pageOf(f.key)).push(...(as === 'redact' ? redactions(f.rects) : [{ type: 'highlight', style: as === 'highlight' ? 'marker' : as, color: paint, rects: f.rects }]).map((m) => ({ id: 'm' + (++markSeq), ...m }))); });
      return { marked: hits.length, pages: [...new Set(hits.map((f) => numberOf(pageOf(f.key))))] };
    },
    async add_marks({ marks }) {
      need();
      if (!Array.isArray(marks) || !marks.length || marks.length > 200) throw new Error('Give 1 to 200 marks');
      const ready = [];
      for (const m of marks) ready.push([pageList([m.page ?? 1])[0].key, { id: 'm' + (++markSeq), ...(await markFrom(m)) }]);
      change(() => { for (const [key, m] of ready) marksOf(pageOf(key)).push(m); });
      return { added: ready.map(([, m]) => m.id) };
    },
    list_marks: ({ pages: nums } = {}) => ({ marks: listMarks(pageList(nums)) }),
    remove_marks({ ids }) {
      const gone = new Set(ids), before = listMarks().length;
      change(() => { for (const p of doc.pages) p.marks = marksOf(p).filter((m) => !gone.has(m.id)); });
      return { removed: before - listMarks().length };
    },
    async form_fields() { return { fields: (await allFields()).map(({ src, ...f }) => ({ ...f, file: src.name })) }; },
    async fill_form({ values }) {
      const fields = new Map((await allFields()).map((f) => [f.name, f])), entries = Object.entries(values || {});
      for (const [name, value] of entries) {
        const f = fields.get(name);
        if (!f) throw new Error(`There is no field called "${name}". See form_fields.`);
        if (f.options && value && !f.options.includes(value)) throw new Error(`"${name}" must be one of: ${f.options.join(', ')}`);
      }
      change(() => { for (const [name, value] of entries) { const f = fields.get(name); (doc.forms[f.src.id] ||= {})[name] = f.kind === 'check' ? Boolean(value) : String(value ?? ''); } });
      refreshFields();
      return { filled: entries.length };
    },
    async page_setup({ paper, margin, header, footer, page_numbers, number_style, start, watermark: w }) {
      need();
      if (page_numbers && page_numbers !== 'none' && !PdfWrite.POSITIONS[page_numbers]) throw new Error(`page_numbers must be none or one of: ${Object.keys(PdfWrite.POSITIONS).join(', ')}`);
      if (paper && paper !== 'original' && !PdfWrite.PAPERS[paper]) throw new Error(`paper must be original or one of: ${Object.keys(PdfWrite.PAPERS).join(', ')}`);
      const asset = w?.path ? await addAsset(await Studio.fileArg(w.path)) : null;
      change(() => {
        const s = doc.setup;
        if (paper != null) s.paper = paper === 'original' ? '' : paper;
        if (margin != null) s.margin = num(margin, 'margin', 0, 144);
        if (header != null) s.header = String(header).slice(0, 200);
        if (footer != null) s.footer = String(footer).slice(0, 200);
        if (page_numbers != null) s.numbers = page_numbers === 'none' ? '' : page_numbers;
        if (number_style != null) s.numberText = String(number_style).slice(0, 60);
        if (start != null) s.start = num(start, 'start', 1);
        if (w === null || w === false) delete s.watermark;
        else if (w) s.watermark = { ...watermark(), text: asset ? '' : String(w.text ?? '').slice(0, 100), asset, ...(w.size != null ? { size: num(w.size, 'size', 5, 100) } : {}), ...(w.opacity != null ? { opacity: num(w.opacity, 'opacity', 0.02, 1) } : {}), ...(w.angle != null ? { angle: num(w.angle, 'angle', -180, 180) } : {}) };
      });
      return { setup: doc.setup };
    },
    set_details(input) { need(); change(() => { for (const k of ['title', 'author', 'subject', 'keywords']) if (input[k] != null) doc.info[k] = String(input[k]).slice(0, 2000); }); return { details: doc.info }; },
    undo() { undo(); return { page_count: doc.pages.length, can_undo: undoStack.length }; },
    async render_page({ page = 1, width = 900 }) {
      const [p] = pageList([page]);
      for await (const canvas of pagePictures([p], () => Math.min(2000, width))) return { page, image: await Studio.blobToDataUrl(await toBlob(canvas, 'image/png')) };
    },
    async save({ name, pages: nums, smaller }) {
      need();
      if (smaller && !SMALL[smaller]) throw new Error('smaller must be medium or small');
      return Studio.saveResult(await buildPdf(pageList(nums), null, { small: smaller }), outName(name, '.pdf'));
    },
    async split({ mode: how = 'each', every = 2, ranges, name }) {
      const base = outName(name, ''), saved = [], cache = new Map();
      for (const [i, group] of splitGroups(how, every, ranges).entries()) saved.push(await Studio.saveResult(await buildPdf(group, null, { cache }), `${base}-${i + 1}.pdf`));
      return { files: saved };
    },
    async export_images({ pages: nums, format = 'png', dpi = 150, name }) {
      if (!['png', 'jpeg', 'webp'].includes(format)) throw new Error('format must be png, jpeg or webp');
      const list = pageList(nums), saved = [];
      for await (const canvas of pagePictures(list, dpiWidth(Math.min(600, dpi)))) saved.push(await Studio.saveResult(await toBlob(canvas, 'image/' + format, 0.9), `${outName(name, '')}-p${numberOf(list[saved.length])}.${format === 'jpeg' ? 'jpg' : format}`));
      return { files: saved };
    },
  });
})();
