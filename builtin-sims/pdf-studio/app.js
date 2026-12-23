// PDF Studio: pdf.js draws the pages, pdf-lib writes the result.
(() => {
  'use strict';
  const { $, h, icon, toast, task, pick, onDrop, download, fmtBytes, baseName, host } = Studio;
  const { PDFDocument, degrees } = PDFLib;

  const ACCEPT = 'application/pdf,.pdf,image/jpeg,image/png,image/webp,image/gif,image/bmp';
  const COLORS = ['#e8590c', '#1c7ed6', '#2f9e44', '#ae3ec9', '#f08c00', '#0c8599', '#c2255c', '#5c7cfa'];

  // ---------- State ----------
  // A source is a PDF or an image. A page points at one source page plus an added rotation.
  const sources = new Map(); // id -> { id, name, kind, bytes, color, pdf?, pageCount, sizes[] }
  let pages = [];            // [{ key, src, index, rot }]
  let selected = new Set();  // keys
  let anchor = null;         // last clicked key for shift-select
  let keySeq = 0, srcSeq = 0;
  const undoStack = [], redoStack = [];
  const thumbs = new Map();  // `${src}:${index}` -> canvas/img element (reused across renders)
  let thumbWidth = 150;

  const el = {
    grid: $('#grid'), empty: $('#empty'), side: $('#side'), selbar: $('#selbar'),
    edit: $('#edit-tools'), name: $('#name'), docName: $('#doc-name'),
  };

  // ---------- pdf.js setup ----------
  let workerReady;
  function ensureWorker() {
    workerReady ||= Studio.workerFromAsset('assets/pdf.worker.js')
      .then((worker) => { pdfjsLib.GlobalWorkerOptions.workerPort = worker; });
    return workerReady;
  }

  // ---------- Loading ----------
  async function addFiles(files) {
    if (!files.length) return;
    await task('Could not open', async (progress) => {
      await ensureWorker();
      const before = snapshot();
      let added = 0;
      for (let i = 0; i < files.length; i++) {
        progress(i / files.length);
        added += await addFile(files[i]);
      }
      if (added) {
        pushUndo(before);
        if (!el.name.dataset.touched) el.name.value = baseName(files[0].name) + (sources.size > 1 ? '-merged' : '');
      }
      render();
    });
  }

  async function addFile(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const id = 's' + (++srcSeq);
    const color = COLORS[(srcSeq - 1) % COLORS.length];
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name) || isPdfBytes(bytes);
    if (isPdf) {
      let pdf;
      try {
        pdf = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
      } catch (err) {
        if (err?.name === 'PasswordException') throw new Error(file.name + ' is password protected');
        throw new Error(file.name + ' is not a readable PDF');
      }
      const sizes = [];
      for (let p = 1; p <= pdf.numPages; p++) {
        const vp = (await pdf.getPage(p)).getViewport({ scale: 1 });
        sizes.push([vp.width, vp.height]);
      }
      sources.set(id, { id, name: file.name, kind: 'pdf', bytes, color, pdf, pageCount: pdf.numPages, sizes, size: file.size });
      for (let p = 0; p < pdf.numPages; p++) pages.push({ key: ++keySeq, src: id, index: p, rot: 0 });
      return pdf.numPages;
    }
    const bmp = await createImageBitmap(file).catch(() => null);
    if (!bmp) throw new Error(file.name + ' is not a supported file');
    sources.set(id, { id, name: file.name, kind: 'image', bytes, mime: file.type, color, pageCount: 1, sizes: [[bmp.width, bmp.height]], size: file.size, bitmap: bmp });
    pages.push({ key: ++keySeq, src: id, index: 0, rot: 0 });
    return 1;
  }
  const isPdfBytes = (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

  // ---------- Undo ----------
  const snapshot = () => ({ pages: pages.map((p) => ({ ...p })), selected: [...selected] });
  function pushUndo(snap) {
    undoStack.push(snap);
    Studio.unsaved(true);
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
  }
  function restore(snap) { pages = snap.pages.map((p) => ({ ...p })); selected = new Set(snap.selected); render(); }
  // Leaves an empty workspace, for the library's Delete.
  function closeAll() { pages = []; selected.clear(); sources.clear(); undoStack.length = redoStack.length = 0; delete el.name.dataset.touched; render(); }
  function undo() { if (undoStack.length) { redoStack.push(snapshot()); restore(undoStack.pop()); } }
  function redo() { if (redoStack.length) { undoStack.push(snapshot()); restore(redoStack.pop()); } }
  function change(fn) { const before = snapshot(); fn(); pushUndo(before); render(); }

  // ---------- Page operations ----------
  const targets = () => (selected.size ? pages.filter((p) => selected.has(p.key)) : pages);
  function rotate(by, list = targets()) {
    const keys = new Set(list.map((p) => p.key));
    change(() => { for (const p of pages) if (keys.has(p.key)) p.rot = ((p.rot + by) % 360 + 360) % 360; });
  }
  function remove(list = targets()) {
    if (!list.length) return;
    if (list.length === pages.length && !selected.size) return toast('Select pages to delete first');
    const keys = new Set(list.map((p) => p.key));
    change(() => { pages = pages.filter((p) => !keys.has(p.key)); for (const k of keys) selected.delete(k); });
  }
  function duplicate(list = targets()) {
    const keys = new Set(list.map((p) => p.key));
    change(() => {
      const out = [];
      for (const p of pages) { out.push(p); if (keys.has(p.key)) out.push({ ...p, key: ++keySeq }); }
      pages = out;
    });
  }
  function moveTo(keys, beforeKey) {
    change(() => {
      const moving = pages.filter((p) => keys.has(p.key));
      const rest = pages.filter((p) => !keys.has(p.key));
      let at = beforeKey == null ? rest.length : rest.findIndex((p) => p.key === beforeKey);
      if (at < 0) at = rest.length;
      rest.splice(at, 0, ...moving);
      pages = rest;
    });
  }

  // ---------- Rendering ----------
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); drawThumb(e.target); }
  }, { root: $('#stage'), rootMargin: '400px' });

  function sheetSize(p) {
    const [w, hgt] = sources.get(p.src).sizes[p.index];
    const turned = p.rot % 180 !== 0;
    return turned ? [hgt, w] : [w, hgt];
  }

  function render() {
    const has = pages.length > 0 || sources.size > 0;
    el.empty.hidden = has;
    Studio.needsDoc(has);
    el.grid.hidden = el.side.hidden = el.edit.hidden = el.selbar.hidden = !has;
    $('#work').classList.toggle('no-side', !has);
    for (const k of [...selected]) if (!pages.some((p) => p.key === k)) selected.delete(k);

    const frag = document.createDocumentFragment();
    pages.forEach((p, i) => frag.append(pageCard(p, i)));
    el.grid.replaceChildren(frag);

    const n = pages.length, s = selected.size;
    $('#st-pages').textContent = n;
    $('#st-sel').textContent = s;
    $('#sel-count').textContent = s ? `${s} of ${n} selected` : `${n} page${n === 1 ? '' : 's'} · click to select, drag to reorder`;
    $('#save-sel').disabled = !s;
    $('#undo').disabled = !undoStack.length;
    $('#redo').disabled = !redoStack.length;
    el.docName.textContent = has && sources.size > 1 ? `${sources.size} files` : '';
    renderSources();
  }

  function pageCard(p, i) {
    const src = sources.get(p.src);
    const [w, hgt] = sheetSize(p);
    const sheet = h('div', { class: 'sheet loading', style: { aspectRatio: `${w} / ${hgt}` } });
    sheet.dataset.thumb = `${p.src}:${p.index}`;
    sheet.dataset.rot = p.rot;
    const card = h('div', {
      class: 'page' + (selected.has(p.key) ? ' sel' : ''),
      tabindex: 0, draggable: true, 'data-key': p.key,
      'aria-label': `Page ${i + 1}`,
    },
    sheet,
    h('div', { class: 'tick' }, icon('check')),
    h('div', { class: 'hover' },
      h('button', { title: 'Rotate', onclick: (e) => { e.stopPropagation(); rotate(90, [p]); } }, icon('rotr')),
      h('button', { title: 'Delete', onclick: (e) => { e.stopPropagation(); remove([p]); } }, icon('trash'))),
    h('div', { class: 'label' },
      sources.size > 1 ? h('span', { class: 'src', style: { background: src.color }, title: src.name }) : null,
      String(i + 1)));
    io.observe(sheet);
    return card;
  }

  async function drawThumb(sheet) {
    const [id, idx] = sheet.dataset.thumb.split(':');
    const key = sheet.dataset.thumb + '@' + thumbWidth;
    let node = thumbs.get(key);
    if (!node) {
      node = await renderPage(id, +idx, thumbWidth * Math.min(devicePixelRatio || 1, 2)).catch(() => null);
      if (!node) return;
      thumbs.set(key, node);
    }
    const copy = node.tagName === 'CANVAS' ? cloneCanvas(node) : node.cloneNode();
    copy.style.transform = `rotate(${sheet.dataset.rot}deg)`;
    const turned = sheet.dataset.rot % 180 !== 0;
    if (turned) { copy.style.width = sheet.clientHeight + 'px'; copy.style.height = sheet.clientWidth + 'px'; copy.style.maxWidth = 'none'; }
    sheet.replaceChildren(copy);
    sheet.classList.remove('loading');
  }
  function cloneCanvas(c) {
    const out = document.createElement('canvas');
    out.width = c.width; out.height = c.height;
    out.getContext('2d').drawImage(c, 0, 0);
    return out;
  }

  // Render one source page to a canvas about `width` pixels wide.
  async function renderPage(id, index, width) {
    const src = sources.get(id);
    if (src.kind === 'image') {
      const c = document.createElement('canvas');
      const scale = Math.min(1, width / src.bitmap.width);
      c.width = Math.round(src.bitmap.width * scale);
      c.height = Math.round(src.bitmap.height * scale);
      c.getContext('2d').drawImage(src.bitmap, 0, 0, c.width, c.height);
      return c;
    }
    const page = await src.pdf.getPage(index + 1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    const c = document.createElement('canvas');
    c.width = Math.ceil(viewport.width);
    c.height = Math.ceil(viewport.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return c;
  }

  function renderSources() {
    const list = $('#sources');
    list.replaceChildren(...[...sources.values()].map((s) => {
      const count = pages.filter((p) => p.src === s.id).length;
      return h('div', { class: 'file' },
        h('div', { class: 'thumb' }, h('span', { class: 'dot', style: { background: s.color } })),
        h('div', { class: 'meta' }, h('b', { text: s.name }), h('span', { text: `${count} of ${s.pageCount} page${s.pageCount === 1 ? '' : 's'} · ${fmtBytes(s.size)}` })),
        h('button', { class: 'btn sm ghost icon', title: 'Remove file', onclick: () => removeSource(s.id) }, icon('x')));
    }));
  }
  function removeSource(id) {
    change(() => { pages = pages.filter((p) => p.src !== id); });
    if (!pages.some((p) => p.src === id)) {
      sources.get(id)?.pdf?.destroy();
      sources.delete(id);
      if (!sources.size) { undoStack.length = redoStack.length = 0; }
      render();
    }
  }

  // ---------- Selection & pointer ----------
  el.grid.addEventListener('click', (e) => {
    const card = e.target.closest('.page');
    if (!card) return;
    const key = +card.dataset.key;
    if (e.shiftKey && anchor != null) {
      const a = pages.findIndex((p) => p.key === anchor), b = pages.findIndex((p) => p.key === key);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      if (!(e.metaKey || e.ctrlKey)) selected.clear();
      for (let i = lo; i <= hi; i++) selected.add(pages[i].key);
    } else {
      selected.has(key) ? selected.delete(key) : selected.add(key);
      anchor = key;
    }
    render();
  });
  el.grid.addEventListener('dblclick', (e) => {
    const card = e.target.closest('.page');
    if (card) openViewer(pages.findIndex((p) => p.key === +card.dataset.key));
  });
  el.grid.addEventListener('keydown', (e) => {
    const card = e.target.closest('.page');
    if (!card) return;
    if (e.key === 'Enter') openViewer(pages.findIndex((p) => p.key === +card.dataset.key));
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
    return { card, after: e.clientX > r.left + r.width / 2 };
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
      const idx = pages.findIndex((p) => p.key === +t.card.dataset.key) + (t.after ? 1 : 0);
      let before = null;
      for (let i = idx; i < pages.length; i++) if (!dragKeys.has(pages[i].key)) { before = pages[i].key; break; }
      moveTo(dragKeys, before);
    }
    dragKeys = null;
  });
  el.grid.addEventListener('dragend', () => { dragKeys = null; clearMarks(); render(); });

  // ---------- Viewer ----------
  let viewIndex = 0;
  async function openViewer(i) {
    if (i < 0 || i >= pages.length) return;
    viewIndex = i;
    const p = pages[i];
    const dlg = $('#viewer');
    $('#viewer-title').textContent = `Page ${i + 1} of ${pages.length}`;
    if (!dlg.open) dlg.showModal();
    const width = Math.min(1600, dlg.clientWidth * (devicePixelRatio || 1));
    const c = await renderPage(p.src, p.index, width);
    const out = $('#viewer-canvas');
    const turned = p.rot % 180 !== 0;
    out.width = turned ? c.height : c.width;
    out.height = turned ? c.width : c.height;
    const ctx = out.getContext('2d');
    ctx.save();
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate((p.rot * Math.PI) / 180);
    ctx.drawImage(c, -c.width / 2, -c.height / 2);
    ctx.restore();
  }
  $('#viewer-close').onclick = () => $('#viewer').close();
  $('#viewer-prev').onclick = () => openViewer(viewIndex - 1);
  $('#viewer-next').onclick = () => openViewer(viewIndex + 1);
  $('#viewer').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') openViewer(viewIndex - 1);
    if (e.key === 'ArrowRight') openViewer(viewIndex + 1);
  });

  // ---------- Export ----------
  const libDocs = new Map();
  async function libDoc(id) {
    if (!libDocs.has(id)) libDocs.set(id, PDFDocument.load(sources.get(id).bytes, { ignoreEncryption: true, updateMetadata: false }));
    return libDocs.get(id);
  }
  async function imageBytes(src) {
    if (src.mime === 'image/jpeg' || src.mime === 'image/png') return { bytes: src.bytes, kind: src.mime };
    const c = document.createElement('canvas');
    c.width = src.bitmap.width; c.height = src.bitmap.height;
    c.getContext('2d').drawImage(src.bitmap, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), kind: 'image/png' };
  }

  async function buildPdf(list, progress) {
    const out = await PDFDocument.create();
    out.setProducer('Phygineer PDF Studio');
    out.setCreator('Phygineer PDF Studio');
    for (let i = 0; i < list.length; i++) {
      progress?.(i / list.length);
      const p = list[i];
      const src = sources.get(p.src);
      if (src.kind === 'pdf') {
        const [copied] = await out.copyPages(await libDoc(p.src), [p.index]);
        const base = copied.getRotation().angle || 0;
        copied.setRotation(degrees((base + p.rot) % 360));
        out.addPage(copied);
      } else {
        const img = await imageBytes(src);
        const embedded = img.kind === 'image/jpeg' ? await out.embedJpg(img.bytes) : await out.embedPng(img.bytes);
        const w = embedded.width * 0.75, hgt = embedded.height * 0.75;
        const page = out.addPage([w, hgt]);
        page.drawImage(embedded, { x: 0, y: 0, width: w, height: hgt });
        if (p.rot) page.setRotation(degrees(p.rot));
      }
    }
    const bytes = await out.save({ useObjectStreams: true });
    return new Blob([bytes], { type: 'application/pdf' });
  }

  const fileName = () => (el.name.value.trim() || 'document').replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, '_');

  async function save(list = pages, suffix = '') {
    if (!list.length) return toast('There are no pages to save');
    await task('Could not save', async (progress) => {
      const blob = await buildPdf(list, progress);
      await Studio.output(blob, fileName() + suffix + '.pdf', { document: !suffix });
    });
  }

  // Groups of pages for splitting, from the current page order.
  function splitGroups(mode, n, ranges) {
    if (mode === 'each') return pages.map((p) => [p]);
    if (mode === 'every') {
      const size = Math.max(1, Math.floor(n) || 1), out = [];
      for (let i = 0; i < pages.length; i += size) out.push(pages.slice(i, i + size));
      return out;
    }
    return parseRanges(ranges, pages.length).map((r) => r.map((i) => pages[i]));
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
    const files = {};
    const pad = String(groups.length).length;
    for (let i = 0; i < groups.length; i++) {
      const blob = await buildPdf(groups[i], (f) => progress?.((i + f) / groups.length));
      files[`${fileName()}-${String(i + 1).padStart(pad, '0')}.pdf`] = new Uint8Array(await blob.arrayBuffer());
    }
    return new Blob([fflate.zipSync(files, { level: 0 })], { type: 'application/zip' });
  }

  async function pageImage(p, dpi, fmt, quality = 0.9) {
    const [w] = sources.get(p.src).sizes[p.index];
    const c = await renderPage(p.src, p.index, Math.round((w / 72) * dpi));
    const turned = p.rot % 180 !== 0;
    const out = document.createElement('canvas');
    out.width = turned ? c.height : c.width;
    out.height = turned ? c.width : c.height;
    const ctx = out.getContext('2d');
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate((p.rot * Math.PI) / 180);
    ctx.drawImage(c, -c.width / 2, -c.height / 2);
    return new Promise((r) => out.toBlob(r, 'image/' + fmt, quality));
  }

  // ---------- Toolbar & side panel ----------
  const openPicker = async () => addFiles(await pick({ accept: ACCEPT, multiple: true }));
  $('#open').onclick = openPicker;
  $('#add').onclick = openPicker;
  $('#undo').onclick = undo;
  $('#redo').onclick = redo;
  $('#rot-l').onclick = () => rotate(-90);
  $('#rot-r').onclick = () => rotate(90);
  $('#dup').onclick = () => duplicate();
  $('#del').onclick = () => remove();
  $('#sel-all').onclick = () => { selected = new Set(pages.map((p) => p.key)); render(); };
  $('#sel-none').onclick = () => { selected.clear(); render(); };
  const zoom = (f) => {
    thumbWidth = Math.max(90, Math.min(320, Math.round(thumbWidth * f)));
    document.documentElement.style.setProperty('--thumb', thumbWidth + 'px');
    render();
  };
  $('#zoom-in').onclick = () => zoom(1.25);
  $('#zoom-out').onclick = () => zoom(0.8);
  el.name.addEventListener('input', () => { el.name.dataset.touched = '1'; });
  $('#save').onclick = () => save();
  $('#save-sel').onclick = () => save(pages.filter((p) => selected.has(p.key)), '-selection');

  const splitMode = Studio.seg($('#split-mode'), (v) => {
    $('#split-n-row').hidden = v !== 'every';
    $('#split-r-row').hidden = v !== 'ranges';
  });
  $('#split').onclick = () => task('Could not split', async (progress) => {
    const groups = splitGroups(splitMode.get(), +$('#split-n').value, $('#split-r').value);
    const zip = await splitToZip(groups, progress);
    download(zip, fileName() + '-split.zip');
    toast(`${groups.length} files · ${fmtBytes(zip.size)}`);
  });
  $('#to-images').onclick = () => task('Could not export images', async (progress) => {
    const list = targets();
    const fmt = $('#img-fmt').value, dpi = +$('#img-dpi').value;
    const ext = fmt === 'jpeg' ? 'jpg' : fmt;
    const pad = String(list.length).length;
    if (list.length === 1) {
      download(await pageImage(list[0], dpi, fmt), `${fileName()}.${ext}`);
      return;
    }
    const files = {};
    for (let i = 0; i < list.length; i++) {
      progress(i / list.length);
      const blob = await pageImage(list[i], dpi, fmt);
      files[`${fileName()}-${String(i + 1).padStart(pad, '0')}.${ext}`] = new Uint8Array(await blob.arrayBuffer());
    }
    download(new Blob([fflate.zipSync(files, { level: 0 })], { type: 'application/zip' }), fileName() + '-images.zip');
  });

  addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select') || $('#viewer').open || !pages.length) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    else if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); selected = new Set(pages.map((p) => p.key)); render(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selected.size) { e.preventDefault(); remove(); }
    else if (e.key === 'Escape') { selected.clear(); render(); }
    else if (e.key === 'r' && !mod) rotate(e.shiftKey ? -90 : 90);
  });

  onDrop((files) => addFiles(files), { accept: ACCEPT, label: 'Drop PDFs or images to add them' });
  host.onOpen((file) => addFiles([file]));
  Studio.useLibrary({
    accept: ['pdf'],
    async open(file) { closeAll(); await addFiles([file]); },
    close: closeAll,
    onRename: (name) => { el.name.value = name; PhyTitlebar.refresh(); },
    async thumb(file) {
      await ensureWorker();
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
      const page = await pdf.getPage(1);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 96 / Math.min(size.width, size.height) });
      const canvas = h('canvas', { width: Math.round(viewport.width), height: Math.round(viewport.height) });
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      pdf.cleanup(); // Not destroy(): that would stop the worker every open document shares.
      return canvas.toDataURL('image/webp', 0.8);
    },
  });
  render();

  // ---------- Agent tools (see mcp.json) ----------
  const pageList = (nums) => {
    if (nums == null || nums === 'all') return pages.slice();
    const arr = Array.isArray(nums) ? nums : parseRanges(String(nums), pages.length).flat().map((i) => i + 1);
    return arr.map((n) => {
      if (!Number.isInteger(n) || n < 1 || n > pages.length) throw new Error(`Page ${n} does not exist (1–${pages.length})`);
      return pages[n - 1];
    });
  };
  const describePages = () => pages.map((p, i) => {
    const [w, hgt] = sheetSize(p);
    return { page: i + 1, file: sources.get(p.src).name, source_page: p.index + 1, rotation: p.rot, width_pt: Math.round(w), height_pt: Math.round(hgt) };
  });
  async function textOf(p) {
    const src = sources.get(p.src);
    if (src.kind !== 'pdf') return '';
    const content = await (await src.pdf.getPage(p.index + 1)).getTextContent();
    return content.items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join('').replace(/[ \t]+\n/g, '\n').trim();
  }
  const outName = (name, ext) => (String(name || fileName()).replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|]+/g, '_') || 'document') + ext;

  Studio.tools({
    describe: () => ({
      files: [...sources.values()].map((s) => ({ name: s.name, kind: s.kind, pages: s.pageCount, bytes: s.size })),
      page_count: pages.length,
      selected: pages.flatMap((p, i) => (selected.has(p.key) ? [i + 1] : [])),
      pages: describePages(),
    }),
    async open({ path }) {
      await addFiles([await Studio.fileArg(path)]);
      return { page_count: pages.length, files: [...sources.values()].map((s) => s.name) };
    },
    clear() {
      for (const s of sources.values()) s.pdf?.destroy();
      sources.clear(); pages = []; selected.clear(); libDocs.clear(); thumbs.clear();
      undoStack.length = redoStack.length = 0;
      render();
      return { page_count: 0 };
    },
    reorder({ order }) {
      const list = pageList(order);
      change(() => { pages = list.map((p) => ({ ...p, key: ++keySeq })); selected.clear(); });
      return { page_count: pages.length, pages: describePages() };
    },
    rotate({ pages: nums, degrees: deg = 90 }) {
      if (deg % 90) throw new Error('Rotation must be a multiple of 90');
      rotate(deg, pageList(nums));
      return { pages: describePages() };
    },
    delete({ pages: nums }) {
      const list = pageList(nums);
      if (list.length >= pages.length) throw new Error('That would delete every page');
      const keys = new Set(list.map((p) => p.key));
      change(() => { pages = pages.filter((p) => !keys.has(p.key)); });
      return { page_count: pages.length };
    },
    async extract_text({ pages: nums, max_chars = 20000 }) {
      const out = [];
      let total = 0;
      for (const [i, p] of pageList(nums).entries()) {
        const text = await textOf(p);
        out.push({ page: pages.indexOf(p) + 1, text: text.slice(0, Math.max(0, max_chars - total)) });
        total += text.length;
        if (total >= max_chars) break;
        if (i > 500) break;
      }
      return { pages: out, truncated: total > max_chars };
    },
    async render_page({ page = 1, width = 900 }) {
      const [p] = pageList([page]);
      const blob = await pageImage(p, (Math.min(2000, width) / sheetSize(p)[0]) * 72, 'png');
      return { page, image: await Studio.blobToDataUrl(blob) };
    },
    async save({ name, pages: nums }) {
      const blob = await buildPdf(pageList(nums));
      return Studio.saveResult(blob, outName(name, '.pdf'));
    },
    async split({ mode = 'each', every = 2, ranges, name }) {
      const groups = splitGroups(mode, every, ranges);
      const base = outName(name, '');
      const saved = [];
      for (let i = 0; i < groups.length; i++) {
        saved.push(await Studio.saveResult(await buildPdf(groups[i]), `${base}-${i + 1}.pdf`));
      }
      return { files: saved };
    },
    async export_images({ pages: nums, format = 'png', dpi = 150, name }) {
      if (!['png', 'jpeg', 'webp'].includes(format)) throw new Error('format must be png, jpeg or webp');
      const ext = format === 'jpeg' ? '.jpg' : '.' + format;
      const saved = [];
      for (const p of pageList(nums)) {
        const n = pages.indexOf(p) + 1;
        saved.push(await Studio.saveResult(await pageImage(p, Math.min(600, dpi), format), `${outName(name, '')}-p${n}${ext}`));
      }
      return { files: saved };
    },
  });
})();
