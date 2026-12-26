// Studio UI: shared helpers for the file tools. Classic script, exposes window.Studio.
// Apps run in an opaque sandbox: files come from the picker, drag and drop, or the
// desktop (file-open / fs.* messages), and results leave as downloads or saves to Files.
(function () {
  'use strict';
  const embedded = window.parent !== window;

  // ---------- DOM ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }

  // ---------- Icons (Lucide-style strokes) ----------
  const P = {
    upload: '<path d="M12 15V3m0 0L7 8m5-5 5 5"/><path d="M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>',
    download: '<path d="M12 3v12m0 0-5-5m5 5 5-5"/><path d="M5 19h14"/>',
    save: '<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"/><path d="M8 3v5h8M8 21v-7h8v7"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
    rotl: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
    rotr: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    fliph: '<path d="M12 3v18" stroke-dasharray="3 2.4"/><path d="M8.5 6.500v11H2.500z"/><path d="M15.500 6.500v11h6z" fill="currentColor"/>',
    flipv: '<path d="M3 12h18" stroke-dasharray="3 2.4"/><path d="M6.500 8.500h11v-6z"/><path d="M6.500 15.500h11v6z" fill="currentColor"/>',
    crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
    scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>',
    play: '<path d="M7 4v16l13-8z"/>',
    pause: '<path d="M7 4h4v16H7zM13 4h4v16h-4z"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    pdf: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
    music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    video: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3"/>',
    note: '<path d="M4 4h16v16H4z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 17h4v4h-4"/>',
    scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10"/>',
    zoomin: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M11 8v6M8 11h6"/>',
    zoomout: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6"/>',
    sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    split: '<path d="M8 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3M16 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3M12 4v16"/>',
    merge: '<path d="M8 6h8M8 12h8M8 18h8"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    up: '<path d="m6 15 6-6 6 6"/>',
    grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    wand: '<path d="m15 4 1 2 2 1-2 1-1 2-1-2-2-1 2-1zM4 20 14 10"/>',
    print: '<path d="M7 8V3h10v5M7 17H4v-7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7h-3"/><path d="M7 14h10v7H7z"/>',
    cursor: '<path d="m5 3 14 8-6 2-3 6z"/>',
    text: '<path d="M5 7V4h14v3M12 4v16M9 20h6"/>',
    marker: '<path d="m9 14 8-10 4 3-8 10-5 1z"/><path d="M3 21h10"/>',
    square: '<rect x="4" y="5" width="16" height="14" rx="1"/>',
    oval: '<ellipse cx="12" cy="12" rx="9" ry="7"/>',
    arrow: '<path d="M5 19 19 5m0 0h-8m8 0v8"/>',
    line: '<path d="M5 19 19 5"/>',
    sign: '<path d="M3 17c3-9 6-13 7-11s-4 11-2 11 3-5 5-5 0 4 2 4 2-1 3-2"/><path d="M3 21h18"/>',
    redact: '<path d="M4 5h16M4 19h9"/><path d="M4 10h16v5H4z" fill="currentColor"/>',
    dice: '<rect x="4" y="4" width="16" height="16" rx="3.5"/><circle cx="8.6" cy="8.6" r=".7"/><circle cx="15.4" cy="8.6" r=".7"/><circle cx="12" cy="12" r=".7"/><circle cx="8.6" cy="15.4" r=".7"/><circle cx="15.4" cy="15.4" r=".7"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.7-1.5"/>',
    face: '<rect x="4.5" y="4" width="15" height="16" rx="5"/><path d="M9 10.500h.01M15 10.500h.01" stroke-width="2.6"/><path d="M9.5 15c1.5 1.2 3.5 1.2 5 0"/>', smile: '<circle cx="12" cy="12" r="8.5"/><circle cx="9" cy="10" r=".7"/><circle cx="15" cy="10" r=".7"/><path d="M8.5 14c1.8 2.4 5.2 2.4 7 0"/>',
    hair: '<path d="M5 13c-1-6 3-9 7-9s8 3 7 9"/><path d="M5 13c2.5 0 4-1.5 4.5-3.5 2 1.5 5 2 9.5 3.500M5 13v5M19 13v5"/>', lips: '<path d="M3 12c3-1 5-4 7-4 .9 0 1.4.7 2 .7s1.1-.7 2-.7c2 0 4 3 7 4-3 4-6 5-9 5s-6-1-9-5z"/><path d="M3 12c5 1 13 1 18 0"/>',
    glasses: '<circle cx="7" cy="13.5" r="3.5"/><circle cx="17" cy="13.5" r="3.5"/><path d="M10.5 13c1-.8 2-.8 3 0M3.5 13 5 7M20.5 13 19 7"/>', shirt: '<path d="M8.5 4 3.5 7l2 4 2-1v10h9V10l2 1 2-4-5-3c-1 2-6 2-7 0z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.400M5.6 18.4 7 17M17 7l1.4-1.4"/>', robot: '<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 8V4.500M9.5 13h.01M14.5 13h.01M2.5 12v3M21.5 12v3"/>', person: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20c.7-4.5 3.7-6 7.5-6s6.8 1.5 7.5 6"/>', heart: '<path d="M12 20C5 15 3.5 11.5 3.5 9A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8.5 2c0 2.5-1.5 6-8.5 11z"/>',
    film: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M8 5v14M16 5v14M3.5 9.700H8M3.5 14.300H8M16 9.700h4.500M16 14.300h4.500"/>', keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.500"/><path d="M6.500 10h.01M10 10h.01M14 10h.01M17.500 10h.01M7.500 14h9"/>', balance: '<path d="M12 4v16M8 20h8M5 7.500h14M5 7.500 2.500 13.500h5zM19 7.500l-2.500 6h5z"/>',
    box: '<path d="m12 3 8.500 4.500v9L12 21l-8.500-4.500v-9z"/><path d="m3.500 7.500 8.500 4.500 8.500-4.500M12 12v9"/>', gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.200 2.200M16.200 16.200l2.200 2.200M5.600 18.400l2.200-2.200M16.200 7.800l2.200-2.200"/>', hand: '<path d="M7 12V6.500a1.500 1.500 0 0 1 3 0V11M10 11V4.500a1.500 1.500 0 0 1 3 0V11M13 11V5.500a1.500 1.500 0 0 1 3 0V12M16 12V8.500a1.500 1.500 0 0 1 3 0V15a6 6 0 0 1-6 6h-1c-2.500 0-4-1.300-5.200-3.500L4.300 13.500a1.500 1.500 0 0 1 2.500-1.600L8 13.500"/>', battery: '<rect x="3" y="8" width="16" height="8.500" rx="2"/><path d="M21.500 11v2.500M6.500 11v2.500M10 11v2.500"/>', steps: '<path d="M8 4c2 0 2.500 2 2.500 4S9.500 12 8 12s-2.500-2-2.500-4S6 4 8 4zM6.500 14.500h3M16 9c2 0 2.500 2 2.500 4s-1 4-2.500 4-2.500-2-2.500-4 .5-4 2.500-4zM14.500 19.500h3"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 2.8v4M16 2.8v4"/>',
    graph: '<circle cx="6" cy="17" r="2.6"/><circle cx="17.5" cy="18" r="2"/><circle cx="13" cy="6" r="2.8"/><path d="m7.2 14.7 4.5-6.2M13.8 8.7l3 7.3M8.6 17.2l6.9.6"/>',
    hash: '<path d="M9.5 4 7.5 20M16.5 4l-2 16M4.5 9h15.5M4 15h15.5"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3.1-3.1a4 4 0 0 0-5.7-5.7L12 6.300"/><path d="M14 10a4 4 0 0 0-5.700 0L5.200 13.100a4 4 0 0 0 5.700 5.700L12 17.700"/>',
    volume: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
  };
  function icon(name, cls = '') {
    const span = document.createElement('span');
    span.innerHTML = `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[name] || P.file}</svg>`;
    return span.firstChild;
  }
  // Fill <i data-i="name"></i> placeholders in static markup.
  function hydrateIcons(root = document) {
    for (const el of $$('i[data-i]', root)) el.replaceWith(icon(el.dataset.i));
  }

  // ---------- Formatting ----------
  const fmtBytes = (n) => {
    if (!Number.isFinite(n)) return '';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(n < 10485760 ? 2 : 1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  };
  const fmtTime = (s, ms = false) => {
    if (!Number.isFinite(s)) return '0:00';
    const sign = s < 0 ? '-' : '';
    s = Math.abs(s);
    const hr = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const ss = ms ? sec.toFixed(2).padStart(5, '0') : String(Math.floor(sec)).padStart(2, '0');
    return sign + (hr ? hr + ':' + String(m).padStart(2, '0') : m) + ':' + ss;
  };
  const baseName = (name) => String(name || 'file').replace(/\.[^./]+$/, '').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 100) || 'file';
  const extOf = (name) => (String(name).match(/\.([^./]+)$/) || [, ''])[1].toLowerCase();

  // ---------- Feedback ----------
  let toastEl, toastTimer;
  // toast('Deleted', null, { label: 'Undo', run }) adds a button.
  function toast(msg, kind, action) {
    // The desktop passes this on only when this window is not in front.
    if (kind === 'error' && typeof msg === 'string') notify({ title: msg, kind: 'error' });
    toastEl ||= document.body.appendChild(h('div', { class: 'toast', role: 'status' }));
    toastEl.replaceChildren(msg);
    if (action) toastEl.append(h('button', { type: 'button', onclick: () => { toastEl.classList.remove('show'); action.run(); } }, action.label));
    toastEl.classList.toggle('err', kind === 'error');
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), action ? 7000 : kind === 'error' ? 4000 : 2200);
  }
  // Tell the desktop, for its notifications: { title, body, kind: 'info' | 'saved' | 'error', path }.
  function notify(notice) { if (embedded) parent.postMessage({ ...notice, phy: 'notify' }, '*'); }
  let jobAt = 0, jobOn = false;
  function tellJob(value) {
    const on = value != null && value !== false;
    if (!embedded || (!on && !jobOn) || (on && jobOn && performance.now() - jobAt < 250)) return;
    jobOn = on;
    jobAt = performance.now();
    parent.postMessage({ phy: 'job', value: on ? value : null }, '*');
  }
  // progress(null) hides, progress(true) is indeterminate, progress(0..1) is a fraction.
  function progress(value) {
    tellJob(value);
    // On the page, not in the header: on the desktop the header moves into the window's title bar.
    let el = $('body > .progress');
    if (!el) el = document.body.appendChild(h('div', { class: 'progress' }, h('i')));
    el.hidden = value == null || value === false;
    el.classList.toggle('indeterminate', value === true);
    if (typeof value === 'number') el.firstChild.style.width = Math.round(Math.max(0, Math.min(1, value)) * 100) + '%';
  }
  // Run an async job with progress and error reporting.
  async function task(label, fn) {
    progress(true);
    try {
      return await fn((f) => progress(f));
    } catch (err) {
      console.error(err);
      toast((label ? label + ': ' : '') + (err?.message || err), 'error');
      throw err;
    } finally {
      progress(null);
    }
  }

  // ---------- Files in ----------
  function pick({ accept = '', multiple = false } = {}) {
    return new Promise((resolve) => {
      const input = h('input', { type: 'file', accept, multiple, hidden: true });
      input.addEventListener('change', () => { resolve(Array.from(input.files || [])); input.remove(); });
      input.addEventListener('cancel', () => { resolve([]); input.remove(); });
      document.body.append(input);
      input.click();
    });
  }
  const accepts = (file, accept) => {
    if (!accept) return true;
    return accept.split(',').map((s) => s.trim().toLowerCase()).some((rule) =>
      rule.startsWith('.') ? file.name.toLowerCase().endsWith(rule)
        : rule.endsWith('/*') ? (file.type || '').startsWith(rule.slice(0, -1))
          : file.type === rule);
  };
  // Whole-window drag and drop.
  function onDrop(handler, { accept = '', label = 'Drop files to open' } = {}) {
    let depth = 0;
    const root = document.documentElement;
    root.dataset.drop = label;
    const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
    addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; root.classList.add('dropping'); });
    addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; root.classList.remove('dropping'); } });
    addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); depth = 0; root.classList.remove('dropping');
      const files = Array.from(e.dataTransfer.files || []);
      const ok = files.filter((f) => accepts(f, accept));
      if (files.length && !ok.length) toast('That file type is not supported here', 'error');
      if (ok.length) handler(ok);
    });
  }

  // ---------- Desktop bridge (fs.*, file-open) ----------
  let seq = 0;
  const pending = new Map();
  const openHandlers = [];
  const captures = new Map();
  const progressing = new Map();
  function request(type, payload, wait = 60000) {
    if (!embedded) return Promise.reject(new Error('Files are only available on the Phygineer desktop'));
    return new Promise((resolve, reject) => {
      const id = 'studio-' + (++seq);
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('The desktop did not answer')); }, wait);
      if (payload.sent) payload.sent(id);
      delete payload.sent;
      pending.set(id, { resolve, reject, timer });
      parent.postMessage({ ...payload, phy: type, id }, '*');
    });
  }
  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  // A desktop file record (with content) as a browser File.
  function recordToFile(rec) {
    if (rec.encoding === 'blob') return new File([rec.content], rec.name || 'file', { type: rec.mime || '' });
    const bytes = rec.encoding === 'base64' ? b64ToBytes(rec.content || '') : new TextEncoder().encode(rec.content || '');
    return new File([bytes], rec.name || 'file', { type: rec.mime || '' });
  }
  const host = {
    embedded,
    read: (path, as) => request('fs.read', { path, as }),
    list: (path = '') => request('fs.list', { path }),
    remove: (path) => request('fs.delete', { path }),
    write: (path, content, opts = {}) => request('fs.write', { path, content, ...opts }),
    move: (path, to) => request('fs.move', { path, to }),
    mkdir: (path) => request('fs.mkdir', { path }),
    /** Load a public web page through the desktop. Only the Browser app may. */
    webFetch: (req) => request('web.fetch', { request: req }),
    /** Open a file from this app's own folder in another app. */
    openIn: (app, path) => request('fs.open-in', { app, path }),
    /** Small settings kept for this app on this device (text, at most 512 KB). */
    recall: (key) => new Promise((resolve) => { if (!embedded) return resolve(null); const id = `keep-${++seq}`, on = (e) => { if (e.source === parent && e.data?.phy === 'store-value' && e.data.id === id) done(e.data.value); }, done = (v) => { clearTimeout(timer); removeEventListener('message', on); resolve(v); }, timer = setTimeout(done, 3000, null); addEventListener('message', on); parent.postMessage({ phy: 'store-get', id, key }, '*'); }),
    keep(key, value) { if (embedded) parent.postMessage({ phy: 'store-set', key, value }, '*'); },
    restore: (trashId) => request('fs.restore', { trashId }),
    /** Speech recognition models kept by the desktop. Use kit/speech.js, which runs them. */
    speech(action, payload = {}, onProgress = null) {
      let id;
      return request('speech', { action, ...payload, sent(v) { id = v; if (onProgress) progressing.set(id, onProgress); } }, 3600000).finally(() => progressing.delete(id));
    },
    brand: (value) => request('brand', value === undefined ? {} : { value }),
    /**
     * The camera ('camera'), microphone ('mic') or screen ('screen'), opened by the desktop.
     * withMic adds the microphone to the camera or screen.
     * onframe gets an ImageBitmap to use at once; onsound gets one Float32Array per channel.
     */
    async capture(kind, { facing, withMic, onframe, onsound, onend } = {}) {
      let id;
      const cap = { ended: false, stop() { if (!cap.ended) parent.postMessage({ phy: 'capture.stop', capture: id }, '*'); } };
      try {
        Object.assign(cap, await request('capture.start', { kind, facing, withMic, sent(v) { id = v; captures.set(id, { onframe, onsound, end() { cap.ended = true; onend?.(); } }); } }, 600000));
      } catch (err) { captures.delete(id); throw err; }
      return cap;
    },
    async readFile(path) { return recordToFile(await host.read(path, 'blob')); },
    onOpen(fn) { openHandlers.push(fn); },
  };
  addEventListener('message', (e) => {
    if (e.source !== parent) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.phy === 'fs.result' && pending.has(d.id)) {
      const p = pending.get(d.id);
      pending.delete(d.id);
      clearTimeout(p.timer);
      d.ok ? p.resolve(d.data) : p.reject(Object.assign(new Error(d.error?.message || 'File error'), { code: d.error?.code }));
    } else if (d.phy === 'speech.progress') {
      progressing.get(d.id)?.(d.value);
    } else if (d.phy === 'capture.data' && captures.has(d.capture)) {
      const c = captures.get(d.capture);
      if (d.samples) return void c.onsound?.(d.samples);
      Promise.resolve(c.onframe?.(d.frame)).catch(() => {}).finally(() => { d.frame.close(); parent.postMessage({ phy: 'capture.ack', capture: d.capture }, '*'); });
    } else if (d.phy === 'capture.end' && captures.has(d.capture)) {
      const c = captures.get(d.capture);
      captures.delete(d.capture);
      c.end();
    } else if (d.phy === 'file-open' && d.file?.path) {
      // An app that takes documents gets this file with a handle it can save to, so it must not import a copy too.
      const taken = d.file.hasDocument && window.Phy?.documents?.takesOpens ? window.Phy.documents.takesOpens() : Promise.resolve(false);
      taken.then((skip) => (skip ? null : host.readFile(d.file.path))).then((file) => {
        if (file) for (const fn of openHandlers) fn(file, d.file.path);
      }, (err) => toast('Could not open ' + d.file.name + ': ' + err.message, 'error'));
    }
  });
  if (embedded) {
    const hello = () => parent.postMessage({ phy: 'hello' }, '*');
    document.readyState === 'loading' ? addEventListener('DOMContentLoaded', hello) : hello();
  }

  // ---------- Files out ----------
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name, hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  // Save into this app's own folder on the desktop (Files > apps > <app>).
  async function saveToFiles(blob, name) {
    const rec = await host.write(name, blob, { mime: blob.type || undefined, overwrite: true });
    return rec?.path || name;
  }
  // A header button with data-save="files" keeps results on the desktop. One with
  // data-save="download" data-press="id" presses button #id but sends its result to the computer.
  let destination = 'files';
  let pressing = false;
  document.addEventListener('click', (e) => {
    const el = e.target.closest?.('[data-save]');
    if (!el || pressing) return;
    destination = el.dataset.save;
    const target = el.dataset.press && document.getElementById(el.dataset.press);
    if (!target) return;
    pressing = true;
    try { target.click(); } finally { pressing = false; }
  }, true);
  /** Deliver a finished file: into the app's folder on the desktop, or as a download. */
  async function output(blob, name, { document: isDoc = true } = {}) {
    if (!embedded || destination === 'download') {
      download(blob, name);
      toast(`Downloaded ${name} · ${fmtBytes(blob.size)}`);
      if (isDoc) unsaved(false);
      return { name, size: blob.size };
    }
    try {
      const path = window.Studio.library ? await window.Studio.library.save(blob, name, { isDoc }) : await saveToFiles(blob, name);
      if (isDoc) unsaved(false);
      notify({ title: `Saved ${path.split('/').pop()}`, body: fmtBytes(blob.size), kind: 'saved', path });
      toast(`Saved ${path.split('/').pop()} · ${fmtBytes(blob.size)}`);
      return { name, path, size: blob.size };
    } catch (err) {
      if (err.code !== 'EFBIG') throw err;
      download(blob, name);
      toast(`${fmtBytes(blob.size)} is too large for browser storage, so it was downloaded instead`);
      if (isDoc) unsaved(false);
      return { name, size: blob.size };
    }
  }
  /** Show or clear the unsaved dot. The desktop asks before closing while it shows. */
  function unsaved(on) { $('[data-titlebar]')?.toggleAttribute('data-unsaved', Boolean(on)); }

  /** Show the header parts marked data-needs-doc only while something is open. */
  function needsDoc(has) {
    for (const el of $$('[data-needs-doc]')) el.hidden = !has;
    window.PhyTitlebar?.refresh(); // The file name is set from code.
  }

  // ---------- Assets (work online and in the packaged offline copy) ----------
  async function asset(path) {
    const res = await fetch(path);
    if (!res.ok) throw new Error('Could not load ' + path);
    return res;
  }
  async function workerFromAsset(path, opts) {
    const src = await (await asset(path)).text();
    // Sandboxed pages can start classic workers from blob URLs, not module workers.
    return new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), opts);
  }

  const lib = () => {
    if (!window.Studio.library) throw new Error('The library is only available on the Phygineer desktop');
    return window.Studio.library;
  };
  const sharedTools = {
    async library_list({ query = '' } = {}) {
      const q = String(query).toLowerCase();
      return { files: (await lib().list()).filter((f) => f.name.toLowerCase().includes(q)).map((f) => ({ ...f, updatedAt: new Date(f.updatedAt).toISOString() })) };
    },
    async library_open({ path }) {
      if (typeof path !== 'string' || !path) throw new Error('Give a path from library_list');
      if ($('[data-titlebar]')?.hasAttribute('data-unsaved')) throw new Error('The open file has unsaved changes. Save it first.');
      await lib().open(path, { rethrow: true });
      return { opened: path };
    },
  };

  // ---------- Agent tools (sim_call protocol used by mcp.json) ----------
  function tools(api) {
    addEventListener('message', (e) => {
      const d = e.data;
      if (!d || d.sim_call == null || e.source !== parent) return; // Never a page shown inside the app.
      const reply = (msg) => e.source.postMessage({ sim_result: d.sim_call, ...msg }, '*');
      if (d.method === '__phygineer_ping') return reply({ result: true });
      const fn = api[d.method] || sharedTools[d.method];
      if (typeof fn !== 'function') return reply({ error: `Unknown tool "${d.method}"` });
      Promise.resolve()
        .then(() => fn(...(Array.isArray(d.args) ? d.args : [])))
        .then((result) => reply({ result: result === undefined ? { ok: true } : result }),
          (err) => reply({ error: String(err?.message || err) }));
    });
  }
  // Tools that take a file: a path the user opened in this app or a file in its own folder.
  async function fileArg(path) {
    if (typeof path !== 'string' || !path) throw new Error('Give a file path. Use files.open_in_app first for files outside this app\'s folder.');
    return host.readFile(path);
  }
  // Tools that produce a file: save it to the app's folder so the agent can find it.
  async function saveResult(blob, name) {
    const path = await saveToFiles(blob, name);
    return { path, name, size: blob.size, type: blob.type };
  }
  async function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  // ---------- Segmented controls & menus ----------
  function seg(el, onChange) {
    const buttons = $$('button', el);
    const set = (val) => {
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.v === val));
      onChange?.(val);
    };
    for (const b of buttons) b.addEventListener('click', () => set(b.dataset.v));
    return { set, get: () => buttons.find((b) => b.getAttribute('aria-pressed') === 'true')?.dataset.v };
  }
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('.menu > .btn');
    for (const m of $$('.menu > .pop')) {
      if (trigger && m.parentElement === trigger.parentElement) m.hidden = !m.hidden;
      else m.hidden = true;
    }
  });

  window.Studio = {
    $, $$, h, icon, hydrateIcons, fmtBytes, fmtTime, baseName, extOf,
    toast, notify, progress, task, unsaved, needsDoc, pick, onDrop, accepts, host, download, saveToFiles, output,
    asset, workerFromAsset, tools, sharedTools, fileArg, saveResult, blobToDataUrl, seg, b64ToBytes,
  };
  document.readyState === 'loading' ? addEventListener('DOMContentLoaded', () => hydrateIcons()) : hydrateIcons();
})();
