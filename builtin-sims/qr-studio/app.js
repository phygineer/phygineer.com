// QR Studio: QR codes (qrcode-generator), barcodes (JsBarcode), reading (ZXing WebAssembly).
(() => {
  'use strict';
  const { $, $$, h, toast, task, pick, onDrop, download, host } = Studio;
  const { qrcode, JsBarcode, readBarcodes, prepareZXingModule } = Codes;
  if (qrcode.stringToBytesFuncs?.['UTF-8']) qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

  // ---------- Content types ----------
  const TYPES = {
    url: { label: 'Link', fields: [['url', 'Web address', 'https://example.com', 'url']] },
    text: { label: 'Text', fields: [['text', 'Text', 'Anything you like', 'textarea']] },
    wifi: { label: 'Wi-Fi', fields: [['ssid', 'Network name'], ['password', 'Password'], ['security', 'Security', '', ['WPA', 'WEP', 'nopass']], ['hidden', 'Hidden network', '', 'checkbox']] },
    contact: { label: 'Contact', fields: [['name', 'Full name'], ['phone', 'Phone', '', 'tel'], ['email', 'Email', '', 'email'], ['org', 'Company'], ['title', 'Job title'], ['website', 'Website', '', 'url'], ['address', 'Address']] },
    email: { label: 'Email', fields: [['to', 'To', 'name@example.com', 'email'], ['subject', 'Subject'], ['body', 'Message', '', 'textarea']] },
    phone: { label: 'Phone', fields: [['number', 'Phone number', '+91 98765 43210', 'tel']] },
    sms: { label: 'SMS', fields: [['number', 'Phone number', '', 'tel'], ['message', 'Message', '', 'textarea']] },
    upi: { label: 'UPI payment', fields: [['pa', 'UPI ID', 'name@bank'], ['pn', 'Payee name'], ['am', 'Amount (₹, optional)', '', 'number'], ['tn', 'Note']] },
    geo: { label: 'Location', fields: [['lat', 'Latitude', '19.0760', 'number'], ['lng', 'Longitude', '72.8777', 'number'], ['label', 'Place name']] },
  };
  const esc = (s) => String(s ?? '').replace(/([\\;,:"])/g, '\\$1');
  const enc = encodeURIComponent;
  function payload(type, v) {
    switch (type) {
      case 'url': {
        const u = String(v.url || '').trim();
        return u && !/^[a-z][a-z0-9+.-]*:/i.test(u) ? 'https://' + u : u;
      }
      case 'text': return v.text || '';
      case 'wifi': return v.ssid ? `WIFI:T:${v.security || 'WPA'};S:${esc(v.ssid)};${v.security === 'nopass' ? '' : `P:${esc(v.password)};`}${v.hidden ? 'H:true;' : ''};` : '';
      case 'contact': {
        if (!v.name && !v.phone && !v.email) return '';
        const [first, ...rest] = String(v.name || '').trim().split(/\s+/);
        const last = rest.pop() || '';
        const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${last};${first || ''};${rest.join(' ')};;`, `FN:${v.name || ''}`];
        if (v.org) lines.push('ORG:' + v.org);
        if (v.title) lines.push('TITLE:' + v.title);
        if (v.phone) lines.push('TEL;TYPE=CELL:' + v.phone);
        if (v.email) lines.push('EMAIL:' + v.email);
        if (v.website) lines.push('URL:' + v.website);
        if (v.address) lines.push('ADR:;;' + v.address + ';;;;');
        return [...lines, 'END:VCARD'].join('\n');
      }
      case 'email': {
        if (!v.to) return '';
        const q = [v.subject && 'subject=' + enc(v.subject), v.body && 'body=' + enc(v.body)].filter(Boolean).join('&');
        return 'mailto:' + v.to + (q ? '?' + q : '');
      }
      case 'phone': return v.number ? 'tel:' + String(v.number).replace(/[^\d+]/g, '') : '';
      case 'sms': return v.number ? `SMSTO:${String(v.number).replace(/[^\d+]/g, '')}:${v.message || ''}` : '';
      case 'upi': {
        if (!v.pa) return '';
        const q = [['pa', v.pa], ['pn', v.pn], ['am', v.am && Number(v.am).toFixed(2)], ['cu', 'INR'], ['tn', v.tn]].filter(([, x]) => x).map(([k, x]) => k + '=' + enc(x));
        return 'upi://pay?' + q.join('&');
      }
      case 'geo': return v.lat && v.lng ? `geo:${v.lat},${v.lng}` + (v.label ? '?q=' + enc(v.label) : '') : '';
    }
    return '';
  }

  // ---------- State ----------
  const state = {
    mode: 'qr', type: 'url', values: { url: { url: 'https://phygineer.com' } },
    style: { shape: 'square', fg: '#111111', bg: '#ffffff', transparent: false, ecl: 'M', margin: 4, logo: null },
    barcode: { format: 'CODE128', value: 'PHY-2026-0001', text: true, fg: '#111111', bg: '#ffffff' },
  };
  let svgOut = null; // the latest rendered SVG element

  // ---------- QR rendering (SVG) ----------
  function qrMatrix(text, ecl) {
    const qr = qrcode(0, ecl);
    qr.addData(text, 'Byte');
    qr.make();
    const n = qr.getModuleCount();
    return { n, dark: (r, c) => r >= 0 && c >= 0 && r < n && c < n && qr.isDark(r, c) };
  }
  const inFinder = (r, c, n) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  function qrSvg(text, st) {
    const ecl = st.logo ? 'H' : st.ecl;
    const { n, dark } = qrMatrix(text, ecl);
    const m = st.margin, size = n + m * 2;
    const parts = [];
    const logoCells = st.logo ? Math.ceil(n * 0.22) | 1 : 0;
    const lo = (n - logoCells) / 2, hi = lo + logoCells;
    const underLogo = (r, c) => logoCells && r >= lo - 0.5 && r < hi + 0.5 && c >= lo - 0.5 && c < hi + 0.5;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!dark(r, c) || inFinder(r, c, n) || underLogo(r, c)) continue;
        const x = c + m, y = r + m;
        if (st.shape === 'dots') parts.push(`<circle cx="${x + 0.5}" cy="${y + 0.5}" r="0.42"/>`);
        else if (st.shape === 'rounded') parts.push(`<rect x="${x + 0.04}" y="${y + 0.04}" width="0.92" height="0.92" rx="0.32"/>`);
        else parts.push(`M${x} ${y}h1v1h-1z`);
      }
    }
    const body = st.shape === 'square' ? `<path d="${parts.join('')}"/>` : parts.join('');
    // Finder patterns drawn as whole shapes so they stay crisp in every style.
    const finder = (x, y) => {
      const r1 = st.shape === 'square' ? 0 : 1.6, r2 = st.shape === 'square' ? 0 : 0.9;
      return `<path fill-rule="evenodd" d="${roundRect(x, y, 7, 7, r1)}${roundRect(x + 1, y + 1, 5, 5, Math.max(0, r1 - 0.6))}"/>` +
        (st.shape === 'dots' ? `<circle cx="${x + 3.5}" cy="${y + 3.5}" r="1.5"/>` : `<rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="${r2}"/>`);
    };
    const bg = st.transparent ? '' : `<rect width="${size}" height="${size}" fill="${st.bg}"/>`;
    let logo = '';
    if (st.logo) {
      const pad = 0.6, s = logoCells + pad * 2, at = lo + m - pad;
      logo = `<rect x="${at}" y="${at}" width="${s}" height="${s}" rx="1" fill="${st.transparent ? '#fff' : st.bg}"/>` +
        `<image href="${st.logo}" x="${lo + m}" y="${lo + m}" width="${logoCells}" height="${logoCells}" preserveAspectRatio="xMidYMid meet"/>`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="${st.shape === 'square' ? 'crispEdges' : 'geometricPrecision'}">${bg}<g fill="${st.fg}">${body}${finder(m, m)}${finder(m + n - 7, m)}${finder(m, m + n - 7)}</g>${logo}</svg>`;
  }
  function roundRect(x, y, w, hh, r) {
    if (!r) return `M${x} ${y}h${w}v${hh}h${-w}z`;
    return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${hh - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(hh - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`;
  }

  function barcodeSvg(b) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    let valid = true;
    JsBarcode(svg, b.value, {
      format: b.format, displayValue: b.text, lineColor: b.fg, background: b.bg,
      width: 2, height: 90, margin: 14, font: 'Inter, system-ui, sans-serif', fontSize: 18, valid: (v) => { valid = v; },
    });
    if (!valid) throw new Error(BC_HINTS[b.format] || 'That value does not fit this barcode type');
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    return svg.outerHTML;
  }
  const BC_HINTS = {
    EAN13: 'EAN-13 needs 12 or 13 digits (the last is a check digit).',
    UPC: 'UPC-A needs 11 or 12 digits.',
    EAN8: 'EAN-8 needs 7 or 8 digits.',
    CODE39: 'Code 39 takes capital letters, digits, spaces and - . $ / + %.',
    ITF14: 'ITF-14 needs 13 or 14 digits.',
    CODE128: 'Code 128 takes any printable text.',
  };

  // ---------- UI ----------
  function renderFields() {
    const box = $('#fields');
    const vals = (state.values[state.type] ||= {});
    box.replaceChildren(...TYPES[state.type].fields.map(([key, label, ph, kind]) => {
      const id = 'f-' + key;
      if (kind === 'checkbox') {
        return h('label', { class: 'check' }, h('input', { type: 'checkbox', id, checked: !!vals[key], onchange: (e) => { vals[key] = e.target.checked; update(); } }), label);
      }
      let input;
      if (Array.isArray(kind)) {
        input = h('select', { class: 'input', id }, ...kind.map((o) => h('option', { value: o, text: o === 'nopass' ? 'None' : o, selected: (vals[key] || kind[0]) === o })));
        input.onchange = (e) => { vals[key] = e.target.value; update(); };
      } else {
        input = h(kind === 'textarea' ? 'textarea' : 'input', { class: 'input', id, placeholder: ph || '', type: kind && kind !== 'textarea' ? kind : 'text', autocomplete: 'off' });
        input.value = vals[key] || '';
        input.oninput = (e) => { vals[key] = e.target.value; update(); };
      }
      return h('div', { class: 'field' }, h('label', { for: id, text: label }), input);
    }));
  }

  function update() {
    const prev = $('#preview');
    prev.classList.toggle('bar', state.mode === 'barcode');
    try {
      let svg, caption;
      if (state.mode === 'barcode') {
        svg = barcodeSvg(state.barcode);
        caption = '';
        $('#bc-hint').textContent = BC_HINTS[state.barcode.format];
      } else {
        const text = payload(state.type, state.values[state.type] || {});
        if (!text) { prev.innerHTML = '<div class="err">Fill in the details to make a code.</div>'; $('#caption').textContent = ''; svgOut = null; return; }
        svg = qrSvg(text, state.style);
        caption = text.length > 160 ? text.slice(0, 160) + '…' : text;
      }
      prev.innerHTML = svg;
      svgOut = prev.firstElementChild;
      $('#caption').textContent = caption;
    } catch (err) {
      svgOut = null;
      prev.innerHTML = '';
      prev.append(h('div', { class: 'err', text: /too long|overflow|code length/i.test(err.message) ? 'That is too much text for one QR code.' : err.message }));
    }
  }

  function setMode(mode) {
    state.mode = mode;
    for (const el of $$('[data-for]')) el.hidden = !el.dataset.for.split(' ').includes(mode);
    $('#view-make').hidden = mode === 'scan';
    $('#view-scan').hidden = mode !== 'scan';
    if (mode !== 'scan') stopCamera();
    $('#name').value = mode === 'barcode' ? 'barcode' : 'qr-code';
    update();
  }
  const modeSeg = Studio.seg($('#mode'), setMode);

  $('#types').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $$('#types button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    state.type = b.dataset.t;
    renderFields();
    update();
  });
  $('#shape').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $$('#shape button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    state.style.shape = b.dataset.s;
    update();
  });
  const bindStyle = (id, key, get = (e) => e.target.value) => $(id).addEventListener('input', (e) => { state.style[key] = get(e); update(); });
  bindStyle('#fg', 'fg');
  bindStyle('#bgc', 'bg');
  bindStyle('#transparent', 'transparent', (e) => e.target.checked);
  bindStyle('#ecl', 'ecl');
  bindStyle('#margin', 'margin', (e) => +e.target.value);
  $('#logo-add').onclick = async () => {
    const [file] = await pick({ accept: 'image/*' });
    if (!file) return;
    state.style.logo = await Studio.blobToDataUrl(file);
    $('#logo-remove').hidden = false;
    $('#ecl').value = 'H';
    update();
    toast('Logo added. Error correction is set to highest so the code still scans.');
  };
  $('#logo-remove').onclick = () => { state.style.logo = null; $('#logo-remove').hidden = true; update(); };

  const bindBc = (id, key, get = (e) => e.target.value) => $(id).addEventListener('input', (e) => { state.barcode[key] = get(e); update(); });
  bindBc('#bc-format', 'format');
  bindBc('#bc-value', 'value');
  bindBc('#bc-text', 'text', (e) => e.target.checked);
  bindBc('#bc-fg', 'fg');
  bindBc('#bc-bg', 'bg');

  // ---------- Export ----------
  const svgText = () => {
    if (!svgOut) throw new Error('Make a code first');
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + svgOut.outerHTML;
  };
  async function pngBlob(size = 1024, svg = svgText()) {
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const ratio = img.naturalHeight / img.naturalWidth || 1;
    const c = document.createElement('canvas');
    c.width = size; c.height = Math.round(size * ratio);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return new Promise((r) => c.toBlob(r, 'image/png'));
  }
  const fileBase = () => ($('#name').value.trim() || 'code').replace(/[\\/:*?"<>|]+/g, '_');
  $('#save-png').onclick = () => task('Could not save', async () => Studio.output(await pngBlob(state.mode === 'barcode' ? 1200 : 1024), fileBase() + '.png'));
  $('#save-svg').onclick = () => task('Could not save', async () => Studio.output(new Blob([svgText()], { type: 'image/svg+xml' }), fileBase() + '.svg'));
  $('#copy-img').onclick = () => task('Could not copy', async () => {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob() })]);
    toast('Copied');
  });

  // ---------- Scanning ----------
  let zxingReady;
  function zxing() {
    zxingReady ||= Studio.asset('assets/zxing_reader.wasm')
      .then((r) => r.arrayBuffer())
      .then((wasmBinary) => prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true }));
    return zxingReady;
  }
  const READ_OPTS = { tryHarder: true, maxNumberOfSymbols: 8, formats: [] };
  async function decode(source) {
    await zxing();
    const found = await readBarcodes(source, READ_OPTS);
    return found.filter((r) => r.isValid).map((r) => ({ format: r.format, text: r.text }));
  }
  function showResults(list, where) {
    $('#scan-status').textContent = list.length ? `${list.length} found ${where}.` : `No code found ${where}. Try a sharper or closer picture.`;
    $('#results').replaceChildren(...list.map((r) => {
      const isLink = /^https?:\/\//i.test(r.text);
      return h('div', { class: 'result' },
        h('span', { class: 'fmt', text: r.format }),
        h('div', { class: 'txt', text: r.text }),
        h('div', { class: 'acts' },
          h('button', { class: 'btn sm', onclick: () => navigator.clipboard.writeText(r.text).then(() => toast('Copied'), () => toast('Copy blocked', 'error')) }, 'Copy'),
          isLink ? h('a', { class: 'btn sm', href: r.text, target: '_blank', rel: 'noopener noreferrer' }, 'Open link') : null));
    }));
  }
  async function scanFile(file) {
    modeSeg.set('scan');
    stopCamera();
    await task('Could not read', async () => {
      const bmp = await createImageBitmap(file);
      const c = $('#scan-canvas');
      c.width = bmp.width; c.height = bmp.height;
      c.getContext('2d').drawImage(bmp, 0, 0);
      c.hidden = false;
      $('#scan-empty').hidden = true;
      showResults(await decode(file), 'in ' + file.name);
    });
  }
  let stream = null, scanning = false;
  async function startCamera() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
    } catch {
      return toast('The camera is blocked or not available. You can still choose an image.', 'error');
    }
    await zxing();
    const v = $('#video');
    v.srcObject = stream;
    await v.play();
    v.hidden = false;
    $('#scan-canvas').hidden = true;
    $('#scan-empty').hidden = true;
    $('#scan-status').textContent = 'Point the camera at a code…';
    scanning = true;
    const c = document.createElement('canvas');
    const seen = new Map();
    const loop = async () => {
      if (!scanning) return;
      if (v.videoWidth) {
        c.width = v.videoWidth; c.height = v.videoHeight;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(v, 0, 0);
        const found = await readBarcodes(ctx.getImageData(0, 0, c.width, c.height), { ...READ_OPTS, tryHarder: false }).catch(() => []);
        let added = false;
        for (const r of found) if (r.isValid && !seen.has(r.text)) { seen.set(r.text, { format: r.format, text: r.text }); added = true; }
        if (added) showResults([...seen.values()].reverse(), 'with the camera');
      }
      setTimeout(loop, 180);
    };
    loop();
  }
  function stopCamera() {
    scanning = false;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    $('#video').hidden = true;
  }
  $('#scan-file').onclick = async () => { const [f] = await pick({ accept: 'image/*' }); if (f) scanFile(f); };
  $('#scan-cam').onclick = startCamera;
  onDrop(([f]) => scanFile(f), { accept: 'image/*', label: 'Drop an image to read its codes' });
  Studio.useLibrary({
    accept: ['png', 'svg', 'jpg', 'jpeg', 'webp'],
    async open(file) { modeSeg.set('scan'); await scanFile(file); },
    onRename: (name) => { $('#name').value = name; PhyTitlebar.refresh(); },
  });
  host.onOpen((file) => { if (/^image\//.test(file.type)) scanFile(file); });
  addEventListener('paste', (e) => {
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
    if (f) scanFile(f);
  });

  renderFields();
  setMode('qr');

  // ---------- Agent tools (see mcp.json) ----------
  const STYLE_KEYS = ['shape', 'fg', 'bg', 'transparent', 'ecl', 'margin'];
  Studio.tools({
    content_types: () => Object.fromEntries(Object.entries(TYPES).map(([k, t]) => [k, t.fields.map(([key, label, , kind]) => ({ key, label, options: Array.isArray(kind) ? kind : undefined }))])),
    async make_qr({ type = 'text', fields = {}, text, style = {}, name = 'qr-code', format = 'png', size = 1024 }) {
      if (!TYPES[type]) throw new Error('Unknown type. Use content_types to see them.');
      const values = text != null && (type === 'text' || type === 'url') ? { [type === 'url' ? 'url' : 'text']: text } : fields;
      const data = payload(type, values);
      if (!data) throw new Error('Those fields do not make a code. Use content_types to see which are needed.');
      const st = { ...state.style };
      for (const k of STYLE_KEYS) if (style[k] != null) st[k] = style[k];
      st.logo = null;
      const svg = qrSvg(data, st);
      // Show it in the window too.
      modeSeg.set('qr');
      state.type = type; state.values[type] = values; Object.assign(state.style, st);
      $$('#types button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.t === type)));
      renderFields(); update();
      const blob = format === 'svg' ? new Blob([svg], { type: 'image/svg+xml' }) : await pngBlob(Math.min(4096, Math.max(128, size)), svg);
      const saved = await Studio.saveResult(blob, `${String(name).replace(/\.[a-z]+$/i, '')}.${format === 'svg' ? 'svg' : 'png'}`).catch(() => null);
      return { content: data, saved, image: await Studio.blobToDataUrl(format === 'svg' ? await pngBlob(512, svg) : blob) };
    },
    async make_barcode({ value, format = 'CODE128', show_text = true, name = 'barcode', file_format = 'png' }) {
      const b = { ...state.barcode, value: String(value), format, text: show_text };
      const svg = barcodeSvg(b);
      modeSeg.set('barcode');
      Object.assign(state.barcode, b);
      $('#bc-value').value = b.value; $('#bc-format').value = format; update();
      const blob = file_format === 'svg' ? new Blob([svg], { type: 'image/svg+xml' }) : await pngBlob(1200, svg);
      const saved = await Studio.saveResult(blob, `${String(name).replace(/\.[a-z]+$/i, '')}.${file_format === 'svg' ? 'svg' : 'png'}`).catch(() => null);
      return { saved, image: await Studio.blobToDataUrl(file_format === 'svg' ? await pngBlob(800, svg) : blob) };
    },
    async scan({ path }) {
      const file = await Studio.fileArg(path);
      await scanFile(file);
      return { codes: await decode(file) };
    },
  });
})();
