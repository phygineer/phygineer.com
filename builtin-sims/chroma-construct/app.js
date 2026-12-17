/* Chroma Construct: page logic (world view, layers, construct save/load). Codec: codec.js. */
(() => {
  'use strict';
  const Codec = window.ChromaCodec;
  const $ = (id) => document.getElementById(id);
  const MAX_LAYERS = 8;
  const TARGET_POINTS = 22000;

  const fmt = (n) => {
    if (n < 1024) return `${n.toLocaleString()} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1048576).toFixed(2)} MB`;
  };
  const pct = (a, b) => `${((a / b) * 100).toFixed(1)}%`;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const baseName = (n) => String(n || 'file').replace(/\.[^.]+$/, '') || 'file';
  function msg(el, text, kind = '') { el.textContent = text; el.className = `msg ${kind}`; }
  function download(bytes, name, type = 'application/octet-stream') {
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  function setProgress(el, f) { el.hidden = f >= 1; el.firstElementChild.style.width = `${Math.round(f * 100)}%`; }
  const abortErr = () => { const e = new Error('Cancelled.'); e.name = 'AbortError'; return e; };

  // ---------------- background worker ----------------
  // The heavy jobs (jobs.js) run in a worker so the page never freezes and Cancel always works: it ends the
  // worker outright. The page is sandboxed (no origin of its own), so the worker starts from a small Blob
  // script that imports this folder's files; where no worker can start, the same jobs run on the page.
  const Work = (() => {
    let worker = null, booting = null, off = false, seq = 0;
    const pending = new Map();
    const here = (f) => new URL(f, document.baseURI).href;
    function rebuild(m) {
      const e = m.oom || m.name === 'RangeError' ? new RangeError(m.message) : new Error(m.message);
      if (!(e instanceof RangeError)) e.name = m.name || 'Error';
      return e;
    }
    function onMsg(e) {
      const m = e.data || {}, p = pending.get(m.id);
      if (!p) return;
      if (m.done) { pending.delete(m.id); p.res(m.out); }
      else if (m.error) { pending.delete(m.id); const err = rebuild(m.error); if (m.keep) err.keep = m.keep; p.rej(err); }
      else if (p.onEvent) p.onEvent(m);
    }
    function kill(err) {
      if (worker) worker.terminate();
      worker = null;
      for (const p of pending.values()) p.rej(err);
      pending.clear();
    }
    function start(url) {
      return new Promise((res) => {
        let w;
        try { w = new Worker(url); } catch { res(null); return; }
        const t = setTimeout(() => { w.terminate(); res(null); }, 10000);
        w.onmessage = (e) => {
          if (!e.data || !e.data.ready) return;
          clearTimeout(t);
          w.onmessage = onMsg;
          w.onerror = (ev) => { ev.preventDefault(); kill(new RangeError('The background worker stopped, probably out of memory.')); };
          res(w);
        };
        w.onerror = (ev) => { ev.preventDefault(); clearTimeout(t); w.terminate(); res(null); };
      });
    }
    async function boot() {
      if (worker || off) return worker;
      if (!booting) {
        booting = (async () => {
          if (typeof Worker === 'undefined') return null;
          const src = `importScripts(${['rules.js', 'codec.js', 'jobs.js'].map((f) => JSON.stringify(here(f))).join(',')});`;
          let w = null;
          try {
            const u = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
            w = await start(u);
            URL.revokeObjectURL(u);
          } catch { w = null; }
          if (!w) w = await start(`data:text/javascript;charset=utf-8,${encodeURIComponent(src)}`);
          return w;
        })();
      }
      const w = await booting;
      booting = null;
      if (!w) off = true;
      worker = w;
      return w;
    }
    /**
     * Run a job: in the worker when there is one, otherwise on the page. o.transfer hands buffers over (the page loses
     * them), o.onEvent gets progress, o.signal cancels, o.local forces the page.
     */
    async function run(op, args, o = {}) {
      const sig = o.signal;
      if (sig && sig.aborted) throw abortErr();
      const w = o.local ? null : await boot();
      if (!w) return window.ChromaJobs[op](args, o.onEvent || (() => {}), sig || { aborted: false });
      if (sig && sig.aborted) throw abortErr();
      return new Promise((res, rej) => {
        const id = ++seq;
        pending.set(id, { res, rej, onEvent: o.onEvent });
        if (sig) sig.addEventListener('abort', () => { if (pending.has(id)) kill(abortErr()); }, { once: true });
        try { w.postMessage({ id, op, args }, o.transfer || []); } catch (err) { pending.delete(id); rej(err); }
      });
    }
    boot(); // start it early: the first job then needn't wait
    return { run, get inWorker() { return !!worker; }, get unavailable() { return off; } };
  })();

  // ---------------- pipeline strip ----------------
  const STAGES = ['read', 'plot', 'guide', 'super', 'layers', 'construct'];
  function stage(name, reverse = false) {
    const strip = $('pipeline');
    strip.classList.toggle('rev', reverse);
    const at = STAGES.indexOf(name);
    for (const li of strip.children) {
      const i = STAGES.indexOf(li.dataset.st);
      const done = reverse ? i > at : i < at;
      li.className = name === 'all' ? 'done' : i === at ? 'now' : done ? 'done' : '';
    }
  }

  // ---------------- the world (3D view) ----------------
  // mode: '3d' (the world of sampled blocks) or 'map' (a flat view of every pixel or byte, zoomable and pannable)
  const S = { view: 'data', height: 'surprise', spin: true, yaw: -0.7, pitch: 0.95, zoom: 1, dirty: true, world: null, reveal: 1,
    mode: '3d', map: { world: null, scale: 1, cx: 0, cy: 0 }, mapPick: null };
  const cv = $('world'), g = cv.getContext('2d');

  /**
   * kind 'image': src = RGBA, w x h pixels, C coded channels. kind 'bytes': src = bytes laid out in a square grid.
   */
  function buildWorld(kind, src, w, h, C) {
    const n = kind === 'image' ? w * h : src.length;
    const gw = kind === 'image' ? w : Codec.gridWidth(n);
    const gh = kind === 'image' ? h : Math.ceil(n / gw);
    const step = Math.max(1, Math.ceil(Math.sqrt((gw * gh) / TARGET_POINTS)));
    const idx = [];
    for (let y = 0; y < gh; y += step) for (let x = 0; x < gw; x += step) { const i = y * gw + x; if (i < n) idx.push(i); }
    const m = idx.length, span = Math.max(gw, gh);
    const W = { kind, src, w: gw, h: gh, n, C, step, idx: Int32Array.from(idx), m,
      x: new Float32Array(m), z: new Float32Array(m), hgt: new Float32Array(m), styles: new Array(m),
      sx: new Float32Array(m), sy: new Float32Array(m), dep: new Float32Array(m), order: new Uint32Array(m), drawn: 0,
      cell: (step / span) * 2, cost: null, guide: null, samples: null };
    for (let k = 0; k < m; k++) {
      const i = idx[k];
      W.x[k] = (((i % gw) - gw / 2) / span) * 2;
      W.z[k] = ((Math.floor(i / gw) - gh / 2) / span) * 2;
    }
    S.world = W;
    S.pick = S.mapPick = null;
    $('empty').hidden = true;
    $('inspector').hidden = true;
    restyle();
    return W;
  }
  const HEAT = [[11, 29, 58], [31, 111, 235], [34, 197, 94], [250, 204, 21], [255, 243, 196]];
  function heat(t) {
    t = Math.max(0, Math.min(1, t)) * (HEAT.length - 1);
    const i = Math.min(HEAT.length - 2, Math.floor(t)), f = t - i, a = HEAT[i], b = HEAT[i + 1];
    return `rgb(${(a[0] + (b[0] - a[0]) * f) | 0},${(a[1] + (b[1] - a[1]) * f) | 0},${(a[2] + (b[2] - a[2]) * f) | 0})`;
  }
  // function groups 0-3, colour-code hits (4), then written rules 1-6 (5 …)
  const RULE_COLS = ['#ff4fa3', '#ffe14d', '#00e0b0', '#7aa2ff', '#ff8c42', '#b388ff'];
  const FUNC_COLS = ['#43e97b', '#ffb547', '#4fd1ff', '#ff6bd6', '#c084fc'].concat(RULE_COLS);
  const FUNC_NAMES = ['near copy', 'period', 'gradient', 'far copy', 'colour-code hit'].concat(RULE_COLS.map((_, k) => `your rule ${k + 1}`));
  const hueOf = (v) => `hsl(${Math.round((v * 360) / 256)},78%,${v === 0 ? 22 : 56}%)`;
  function surpriseOf(W, i) { return W.cost ? W.cost[i] / (8 * (W.kind === 'image' ? W.C : 1)) : 0; }
  function valueOf(W, i) {
    if (W.kind === 'image') { const o = i * 4; return (W.src[o] + 2 * W.src[o + 1] + W.src[o + 2]) / 1020; }
    return W.src[i] / 255;
  }
  function restyle() {
    const W = S.world;
    if (!W) return;
    for (let k = 0; k < W.m; k++) {
      const i = W.idx[k];
      let st;
      if (S.view === 'guide' && W.guide) st = `rgb(${W.guide[i * 3]},${W.guide[i * 3 + 1]},${W.guide[i * 3 + 2]})`;
      else if (S.view === 'surprise' && W.cost) st = heat(surpriseOf(W, i));
      else if (S.view === 'func' && W.smap) st = W.smap[i] >= 0 ? FUNC_COLS[W.smap[i]] : `rgb(${(28 + 40 * Math.min(1, surpriseOf(W, i))) | 0},${(38 + 50 * Math.min(1, surpriseOf(W, i))) | 0},${(62 + 70 * Math.min(1, surpriseOf(W, i))) | 0})`;
      else if (W.kind === 'image') { const o = i * 4; st = `rgb(${W.src[o]},${W.src[o + 1]},${W.src[o + 2]})`; }
      else st = hueOf(W.src[i]);
      W.styles[k] = st;
      W.hgt[k] = S.height === 'flat' || (S.height === 'surprise' && !W.cost) ? 0
        : S.height === 'surprise' ? Math.min(1, surpriseOf(W, i)) : valueOf(W, i);
    }
    legend();
    S.dirty = true;
  }
  function legend() {
    const W = S.world, el = $('legend');
    if (!W) { el.innerHTML = ''; return; }
    let h = '';
    if (S.view === 'data') {
      h = W.kind === 'image' ? '<b>Data</b>: each block is a pixel in its own colour.'
        : '<b>Data</b>: each block is one byte; its value picks a hue on the colour wheel (0 → red … 255 → violet).';
    } else if (S.view === 'guide') {
      h = W.guide ? '<b>Guide colour</b>: R = closeness of neighbours, G = how much they change, B = direction of change. It steers each bit\'s prediction.'
        : pendingView(W, 'Guide colour');
    } else if (S.view === 'func') {
      if (!W.smap) h = pendingView(W, 'Function view');
      else {
        const counts = FUNC_COLS.map(() => 0);
        let lit = 0;
        for (let i = 0; i < W.n; i++) { const g = W.smap[i]; if (g >= 0) counts[g]++; else lit++; }
        const share = (c) => `${((c / W.n) * 100).toFixed(c && c / W.n < 0.001 ? 2 : 1)}%`;
        h = `<b>Function</b>: what unfolded each ${W.kind === 'image' ? 'pixel' : 'byte'}.<div class="keys">`
          + counts.map((c, g) => (c ? `<i style="background:${FUNC_COLS[g]}"></i><span>${FUNC_NAMES[g]}</span><span class="pc">${share(c)}</span>` : '')).join('')
          + `<i style="background:#3a4f86"></i><span>superposition (bit by bit)</span><span class="pc">${share(lit)}</span></div>`;
      }
    } else {
      h = W.cost ? `<b>Surprise</b>: bits spent per ${W.kind === 'image' ? 'pixel' : 'byte'} vs raw.<div class="ramp" style="background:linear-gradient(90deg,${HEAT.map((c) => `rgb(${c})`).join(',')})"></div><div class="ends"><span>0 · predicted</span><span>≥ raw · surprise</span></div>`
        : pendingView(W, 'Surprise');
    }
    const unitN = W.kind === 'image' ? 'pixel' : 'byte';
    if (S.mode === 'map') h += `<br/>Map: every ${unitN} at full detail. Scroll or pinch to zoom, drag to move, click one to inspect it.`;
    else {
      if (S.height !== 'flat') h += `<br/>Height: ${S.height === 'surprise' ? 'surprise (bits spent)' : 'value'}.`;
      if (W.step > 1) h += `<br/>Each block stands for one ${unitN} in every ${W.step}×${W.step}. <b>Map</b> shows them all.`;
    }
    el.innerHTML = h;
  }

  function pendingView(W, name) {
    return W.noDetail ? `<b>${name}</b> is not kept for data this big: it would need about 8 more bytes of memory per block. The data itself is all there.`
      : `<b>${name}</b> appears once layer 1 has run.`;
  }
  function resize() {
    const r = cv.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; S.dirty = true; }
  }
  function draw() {
    resize();
    const W = S.world, w = cv.width, h = cv.height;
    g.fillStyle = '#070b14';
    g.fillRect(0, 0, w, h);
    if (!W) return;
    if (S.mode === 'map') { drawMap(W, w, h); return; }
    const cy = Math.cos(S.yaw), sy = Math.sin(S.yaw), cp = Math.cos(S.pitch), sp = Math.sin(S.pitch);
    const D = 3.1 / S.zoom, f = Math.min(w, h) * 0.95, ox = w / 2, oy = h * 0.54;
    const count = Math.min(W.m, Math.ceil(W.m * S.reveal));
    const amp = 0.55;
    let k2 = 0;
    for (let k = 0; k < count; k++) {
      const X = W.x[k], Z = W.z[k], Y = W.hgt[k] * amp;
      const xr = X * cy - Z * sy, zr = X * sy + Z * cy;
      const yr = Y * cp + zr * sp, zz = -Y * sp + zr * cp;
      const dep = zz + D;
      if (dep < 0.1) continue;
      const s = f / dep;
      W.sx[k] = ox + xr * s; W.sy[k] = oy - yr * s; W.dep[k] = dep;
      W.order[k2++] = k;
    }
    W.drawn = k2;
    const ord = W.order.subarray(0, k2);
    const dep = W.dep;
    ord.sort((a, b) => dep[b] - dep[a]);
    for (let j = 0; j < k2; j++) {
      const k = ord[j], s = Math.max(1, (W.cell * f) / dep[k] * 1.08);
      g.fillStyle = W.styles[k];
      g.fillRect(W.sx[k] - s / 2, W.sy[k] - s / 2, s, s);
    }
    if (S.pick != null && S.pick < W.m) {
      const k = S.pick, s = Math.max(6, (W.cell * f) / W.dep[k] * 2.2);
      g.strokeStyle = '#fff'; g.lineWidth = 2;
      g.strokeRect(W.sx[k] - s / 2, W.sy[k] - s / 2, s, s);
    }
  }
  function frame() {
    if (S.spin && S.mode === '3d' && S.world && !S.dragging) { S.yaw += 0.0025; S.dirty = true; }
    if (S.dirty) { S.dirty = false; draw(); }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  window.addEventListener('resize', () => { S.dirty = true; });

  // ---------------- the map (flat view of every pixel) ----------------
  const pack = (r, gg, b) => (0xff000000 | (b << 16) | (gg << 8) | r) >>> 0; // ImageData as 32-bit words (little-endian)
  const hexRGB = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const HUE32 = new Uint32Array(256), HEAT32 = new Uint32Array(256), FUNC32 = Uint32Array.from(FUNC_COLS.map((c) => pack(...hexRGB(c))));
  for (let v = 0; v < 256; v++) {
    // hueOf(v) as packed RGB
    const hh = ((v * 360) / 256) / 60, l = v === 0 ? 0.22 : 0.56, c = (1 - Math.abs(2 * l - 1)) * 0.78, x = c * (1 - Math.abs((hh % 2) - 1)), m = l - c / 2;
    const [r1, g1, b1] = hh < 1 ? [c, x, 0] : hh < 2 ? [x, c, 0] : hh < 3 ? [0, c, x] : hh < 4 ? [0, x, c] : hh < 5 ? [x, 0, c] : [c, 0, x];
    HUE32[v] = pack(Math.round((r1 + m) * 255), Math.round((g1 + m) * 255), Math.round((b1 + m) * 255));
    const t = (v / 255) * (HEAT.length - 1), i = Math.min(HEAT.length - 2, Math.floor(t)), f = t - i, A = HEAT[i], B = HEAT[i + 1];
    HEAT32[v] = pack((A[0] + (B[0] - A[0]) * f) | 0, (A[1] + (B[1] - A[1]) * f) | 0, (A[2] + (B[2] - A[2]) * f) | 0);
  }
  let mapBuf = null;
  const MAP_MAX = 64; // device pixels per data pixel, at the closest
  function mapFit(W) {
    const w = cv.width, h = cv.height;
    S.map.world = W;
    S.map.min = Math.min(w / W.w, h / W.h) * 0.9;
    S.map.scale = S.map.min;
    S.map.cx = W.w / 2; S.map.cy = W.h / 2;
  }
  function mapZoom(factor, px, py) {
    const W = S.world, M = S.map;
    if (!W) return;
    if (M.world !== W) mapFit(W);
    const w = cv.width, h = cv.height;
    if (px == null) { px = w / 2; py = h / 2; }
    const ns = Math.max(M.min * 0.5, Math.min(MAP_MAX, M.scale * factor));
    // keep the data point under (px, py) where it is
    const dx = M.cx + (px - w / 2) / M.scale, dy = M.cy + (py - h / 2) / M.scale;
    M.cx = dx - (px - w / 2) / ns; M.cy = dy - (py - h / 2) / ns;
    M.scale = ns;
    S.dirty = true;
  }
  /** The colour of data point i in the current colour view, as a packed word. */
  function mapColour(W, i, view) {
    if (view === 'guide' && W.guide) { const o = i * 3; return pack(W.guide[o], W.guide[o + 1], W.guide[o + 2]); }
    if (view === 'surprise' && W.cost) return HEAT32[Math.min(255, (surpriseOf(W, i) * 255) | 0)];
    if (view === 'func' && W.smap) {
      if (W.smap[i] >= 0) return FUNC32[W.smap[i]];
      const t = Math.min(1, surpriseOf(W, i));
      return pack((28 + 40 * t) | 0, (38 + 50 * t) | 0, (62 + 70 * t) | 0);
    }
    if (W.kind === 'image') { const o = i * 4; return pack(W.src[o], W.src[o + 1], W.src[o + 2]); }
    return HUE32[W.src[i]];
  }
  function drawMap(W, w, h) {
    const M = S.map;
    if (M.world !== W) mapFit(W);
    const sc = M.scale, x0 = M.cx - w / (2 * sc), y0 = M.cy - h / (2 * sc);
    const sx0 = Math.max(0, Math.floor(-x0 * sc)), sx1 = Math.min(w, Math.ceil((W.w - x0) * sc));
    const sy0 = Math.max(0, Math.floor(-y0 * sc)), sy1 = Math.min(h, Math.ceil((W.h - y0) * sc));
    const iw = sx1 - sx0, ih = sy1 - sy0;
    if (iw > 0 && ih > 0) {
      if (!mapBuf || mapBuf.width !== iw || mapBuf.height !== ih) mapBuf = g.createImageData(iw, ih);
      const out = new Uint32Array(mapBuf.data.buffer), xs = new Int32Array(iw);
      for (let i = 0; i < iw; i++) xs[i] = Math.min(W.w - 1, Math.floor(x0 + (sx0 + i + 0.5) / sc));
      const view = S.view, bg = pack(7, 11, 20);
      let lastY = -1, rowStart = 0;
      for (let j = 0; j < ih; j++) {
        const y = Math.min(W.h - 1, Math.floor(y0 + (sy0 + j + 0.5) / sc)), o = j * iw;
        if (y === lastY) { out.copyWithin(o, rowStart, rowStart + iw); continue; } // a zoomed-in pixel spans several rows
        lastY = y; rowStart = o;
        const base = y * W.w;
        let lastX = -1, c = bg;
        for (let i = 0; i < iw; i++) {
          const x = xs[i];
          if (x !== lastX) { lastX = x; const k = base + x; c = k < W.n ? mapColour(W, k, view) : bg; }
          out[o + i] = c;
        }
      }
      g.putImageData(mapBuf, sx0, sy0);
      if (sc >= 12) { // pixel grid
        g.strokeStyle = 'rgba(7,11,20,0.55)'; g.lineWidth = 1;
        g.beginPath();
        for (let x = Math.ceil(x0); x <= Math.min(W.w, x0 + w / sc); x++) { const X = Math.round((x - x0) * sc) + 0.5; g.moveTo(X, sy0); g.lineTo(X, sy1); }
        for (let y = Math.ceil(y0); y <= Math.min(W.h, y0 + h / sc); y++) { const Y = Math.round((y - y0) * sc) + 0.5; g.moveTo(sx0, Y); g.lineTo(sx1, Y); }
        g.stroke();
      }
    }
    if (S.mapPick != null && S.mapPick < W.n) {
      const px = S.mapPick % W.w, py = Math.floor(S.mapPick / W.w), s = Math.max(8, sc);
      g.strokeStyle = '#fff'; g.lineWidth = 2;
      g.strokeRect((px + 0.5 - x0) * sc - s / 2, (py + 0.5 - y0) * sc - s / 2, s, s);
    }
    const z = $('map-zoom');
    if (z) z.textContent = sc >= 1 ? `${(sc / (cv.width / Math.max(1, cv.getBoundingClientRect().width))).toFixed(sc < 10 ? 1 : 0)}×` : `1:${Math.round(1 / sc)}`;
  }
  function mapPickAt(e) {
    const W = S.world, M = S.map;
    if (!W) return;
    const r = cv.getBoundingClientRect(), d = cv.width / r.width;
    const px = (e.clientX - r.left) * d, py = (e.clientY - r.top) * d;
    const x = Math.floor(M.cx + (px - cv.width / 2) / M.scale), y = Math.floor(M.cy + (py - cv.height / 2) / M.scale);
    if (x < 0 || y < 0 || x >= W.w || y >= W.h || y * W.w + x >= W.n) return;
    S.mapPick = y * W.w + x; S.dirty = true;
    inspect(S.mapPick);
  }

  // drag / zoom / pick (3D: turn and zoom; map: pan, wheel or pinch to zoom)
  let down = null;
  const touches = new Map();
  cv.addEventListener('pointerdown', (e) => {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cv.setPointerCapture(e.pointerId);
    if (touches.size === 2 && S.mode === 'map') {
      const [a, b] = [...touches.values()];
      down = { pinch: Math.hypot(a.x - b.x, a.y - b.y), moved: true };
      return;
    }
    down = { x: e.clientX, y: e.clientY, yaw: S.yaw, pitch: S.pitch, cx: S.map.cx, cy: S.map.cy, moved: false };
  });
  cv.addEventListener('pointermove', (e) => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!down) return;
    if (down.pinch) {
      if (touches.size < 2) return;
      const [a, b] = [...touches.values()], dist = Math.hypot(a.x - b.x, a.y - b.y);
      const r = cv.getBoundingClientRect(), d = cv.width / r.width;
      mapZoom(dist / Math.max(1, down.pinch), ((a.x + b.x) / 2 - r.left) * d, ((a.y + b.y) / 2 - r.top) * d);
      down.pinch = dist;
      return;
    }
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) { down.moved = true; S.dragging = true; cv.classList.add('drag'); }
    if (down.moved) {
      if (S.mode === 'map') {
        const d = cv.width / cv.getBoundingClientRect().width;
        S.map.cx = down.cx - (dx * d) / S.map.scale; S.map.cy = down.cy - (dy * d) / S.map.scale;
      } else {
        S.yaw = down.yaw + dx * 0.008;
        S.pitch = Math.max(0.12, Math.min(1.5, down.pitch + dy * 0.006));
      }
      S.dirty = true;
    }
  });
  const lift = (e) => {
    touches.delete(e.pointerId);
    if (down && !down.moved && e.type === 'pointerup') (S.mode === 'map' ? mapPickAt : pickAt)(e);
    if (down && down.pinch && touches.size) { const [t] = [...touches.values()]; down = { x: t.x, y: t.y, cx: S.map.cx, cy: S.map.cy, moved: true }; return; }
    down = null; S.dragging = false; cv.classList.remove('drag');
  };
  cv.addEventListener('pointerup', lift);
  cv.addEventListener('pointercancel', lift);
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (S.mode === 'map') {
      const r = cv.getBoundingClientRect(), d = cv.width / r.width;
      mapZoom(Math.exp(-e.deltaY * 0.0015), (e.clientX - r.left) * d, (e.clientY - r.top) * d);
      return;
    }
    S.zoom = Math.max(0.5, Math.min(10, S.zoom * Math.exp(-e.deltaY * 0.0012))); S.dirty = true;
  }, { passive: false });

  function pickAt(e) {
    const W = S.world;
    if (!W) return;
    const r = cv.getBoundingClientRect(), d = cv.width / r.width;
    const px = (e.clientX - r.left) * d, py = (e.clientY - r.top) * d;
    let best = -1, bestD = Infinity;
    const lim = (14 * d) ** 2;
    for (let j = 0; j < W.drawn; j++) {
      const k = W.order[j], dx = W.sx[k] - px, dy = W.sy[k] - py, dd = dx * dx + dy * dy;
      if (dd < lim && (best < 0 || W.dep[k] < W.dep[best] - 0.02 || (Math.abs(W.dep[k] - W.dep[best]) <= 0.02 && dd < bestD))) { best = k; bestD = dd; }
    }
    if (best < 0) return;
    S.pick = best; S.mapPick = W.idx[best]; S.dirty = true;
    inspect(W.idx[best]);
  }

  // ---------------- inspector ----------------
  const word = { R: (v) => (v > 200 ? 'very alike' : v > 120 ? 'alike' : v > 50 ? 'different' : 'very different'),
    G: (v) => (v < 8 ? 'flat' : v < 40 ? 'gentle' : v < 120 ? 'busy' : 'edge / noise') };
  function bitsHtml(probs, off, value) {
    let h = '<div class="bits">', cost = 0;
    for (let b = 0; b < 8; b++) {
      const p = probs[off + b], bit = (value >> (7 - b)) & 1, pAct = bit ? p : 4096 - p;
      cost += Codec.COST[pAct];
      h += `<div class="bit ${pAct < 2048 ? 'miss' : ''}" title="P(1) = ${(p / 4096).toFixed(3)} · real bit ${bit} · cost ${Codec.COST[pAct].toFixed(2)} bits"><div class="col"><i style="height:${(p / 40.96).toFixed(1)}%"></i></div><b>${bit}</b>${Codec.COST[pAct].toFixed(1)}</div>`;
    }
    return { html: `${h}</div>`, cost };
  }
  function inspect(i) {
    const W = S.world, rec = W.samples && W.samples.get(i);
    let h;
    if (W.kind === 'image') {
      const x = i % W.w, y = Math.floor(i / W.w), o = i * 4;
      h = `<h3>Pixel (${x}, ${y}) <span class="sw" style="background:rgb(${W.src[o]},${W.src[o + 1]},${W.src[o + 2]})"></span></h3>`;
      if (W.guide) {
        const R = W.guide[i * 3], G = W.guide[i * 3 + 1], B = W.guide[i * 3 + 2];
        h += `<p><span class="sw" style="background:rgb(${R},${G},${B})"></span><b>Guide colour</b> from the known neighbours:<br/>R ${R} closeness (${word.R(R)}) · G ${G} distance (${word.G(G)}) · B ${B} direction (${B > 170 ? 'changes across the row' : B < 85 ? 'changes down the column' : 'mixed'})</p>`;
      }
      if (rec && rec.span === 4) {
        h += `<p><b>Drawn by your rule ${rec.rule + 1}</b>: the rule's maths gave this pixel's exact colour from the pixels already unfolded, so it cost no bits of its own.</p>`;
      } else if (rec && rec.span !== undefined) {
        h += `<p><b>Unfolded by a function</b> from the <b>${Codec.GROUP_NAMES[rec.span]}</b> group: this pixel was regenerated as part of a span, so it cost no bits of its own.</p>`;
      } else if (rec && rec.hit !== undefined) {
        h += `<p><b>Colour-code hit</b>: this pixel is exactly known colour #${rec.hit} (a neighbour or a recent colour), stored as a short index instead of its channels.</p>`;
      } else if (rec) {
        const names = ['Red', 'Green', 'Blue', 'Alpha'];
        let total = 0;
        for (let c = 0; c < W.C; c++) {
          const v = rec.value[c], P = rec.pred[c], nb = rec.nb[c];
          const s = ((v - P + 128) & 255) - 128, z = s >= 0 ? 2 * s : -2 * s - 1;
          const b = bitsHtml(rec.probs, c * 8, z);
          total += b.cost;
          h += `<div class="ch"><b>${names[c]}</b>: neighbours W ${nb[0]} · N ${nb[1]} · NW ${nb[2]} · NE ${nb[3]} → blended prediction <b>${P}</b>, real <b>${v}</b> (miss ${s >= 0 ? '+' : ''}${s}).
            The 8 bits of the miss code, each a superposition P(1) that the real bit collapses:${b.html}<span class="hint">${b.cost.toFixed(2)} bits instead of 8</span></div>`;
        }
        h += `<p><b>${total.toFixed(2)} bits</b> stored for this pixel instead of ${8 * W.C}.</p>`;
      } else h += costLine(W, i) + detailNote(W, i);
    } else {
      const v = W.src[i];
      h = `<h3>Byte #${i.toLocaleString()} <span class="sw" style="background:${hueOf(v)}"></span></h3><p>Value <b>${v}</b> (0x${v.toString(16).padStart(2, '0')}${v >= 32 && v < 127 ? ` · "${esc(String.fromCharCode(v))}"` : ''})</p>`;
      if (W.guide) {
        const R = W.guide[i * 3], G = W.guide[i * 3 + 1], B = W.guide[i * 3 + 2];
        h += `<p><span class="sw" style="background:rgb(${R},${G},${B})"></span><b>Guide colour</b> from the bytes before it: R ${R} closeness (repeats) · G ${G} distance (jump size) · B ${B} direction (${B > 200 ? 'rising' : B < 60 ? 'falling' : 'flat'})</p>`;
      }
      if (rec && rec.span !== undefined) {
        h += `<p><b>Unfolded by a function</b> from the <b>${Codec.GROUP_NAMES[rec.span]}</b> group: regenerated as part of a span, no bits of its own.</p>`;
      } else if (rec) {
        const b = bitsHtml(rec.probs, 0, v);
        h += `<div class="ch">Previous bytes ${rec.prev[1]}, ${rec.prev[0]} → the 8 bits of this byte, each a superposition P(1) that the real bit collapses:${b.html}<p><b>${b.cost.toFixed(2)} bits</b> stored instead of 8.</p></div>`;
      } else h += costLine(W, i) + detailNote(W, i);
    }
    $('insp-body').innerHTML = h;
    $('inspector').hidden = false;
  }
  /** What a block cost and what unfolded it, kept for every block (not only the sampled ones). */
  function costLine(W, i) {
    if (!W.cost) return '';
    const unit = W.kind === 'image' ? 'pixel' : 'byte', raw = W.kind === 'image' ? 8 * W.C : 8, g = W.smap ? W.smap[i] : -1;
    return `<p><b>${W.cost[i].toFixed(2)} bits</b> stored for this ${unit} instead of ${raw}. Unfolded by: <b>${g >= 0 ? FUNC_NAMES[g] : 'superposition (bit by bit)'}</b>.</p>`;
  }
  /** Why a block has no bit-by-bit detail, and the nearest one that has. */
  function detailNote(W, i) {
    const unit = W.kind === 'image' ? 'pixel' : 'byte';
    if (W.noDetail) return `<p class="hint">Cost and bit-level detail aren't kept for data this big (it would need about 8 more bytes of memory per ${unit}). The colour shown is exact.</p>`;
    if (!W.cost) return `<p class="hint">Its cost and bit-by-bit superposition appear when layer 1 finishes.</p>`;
    if (!W.samples) return '';
    const x = i % W.w, y = Math.floor(i / W.w), st = W.step;
    let best = -1, bd = Infinity;
    for (const yy of [Math.floor(y / st) * st, Math.ceil(y / st) * st]) for (const xx of [Math.floor(x / st) * st, Math.ceil(x / st) * st]) {
      const j = yy * W.w + xx, dd = (xx - x) ** 2 + (yy - y) ** 2;
      if (xx < W.w && yy < W.h && W.samples.has(j) && dd < bd) { bd = dd; best = j; }
    }
    return `<p class="hint">Bit-by-bit detail is kept for one ${unit} in every ${st}×${st} (the 3D view's blocks).${best >= 0 ? ` <button type="button" class="link" data-jump="${best}">See the nearest one, (${best % W.w}, ${Math.floor(best / W.w)})</button>` : ''}</p>`;
  }
  $('insp-body').addEventListener('click', (e) => {
    const b = e.target.closest('[data-jump]'), W = S.world;
    if (!b || !W) return;
    const i = +b.dataset.jump;
    S.mapPick = i;
    // the 3D block for it: idx is in reading order, so search it
    let lo = 0, hi = W.m - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (W.idx[mid] < i) lo = mid + 1; else hi = mid; }
    S.pick = W.idx[lo] === i ? lo : null;
    S.dirty = true;
    inspect(i);
  });
  $('insp-close').addEventListener('click', () => { $('inspector').hidden = true; S.pick = null; S.mapPick = null; S.dirty = true; });

  // toolbar
  document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
    S.view = b.dataset.view;
    document.querySelectorAll('[data-view]').forEach((x) => x.classList.toggle('on', x === b));
    restyle();
  }));
  document.querySelectorAll('[data-height]').forEach((b) => b.addEventListener('click', () => {
    S.height = b.dataset.height;
    document.querySelectorAll('[data-height]').forEach((x) => x.classList.toggle('on', x === b));
    restyle();
  }));
  function setMode(mode) {
    S.mode = mode;
    document.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x.dataset.mode === mode));
    cv.closest('.stage').classList.toggle('mapping', mode === 'map');
    if (mode === 'map' && S.world && S.map.world !== S.world) mapFit(S.world);
    legend();
    S.dirty = true;
  }
  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  document.querySelectorAll('[data-mz]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.mz;
    if (k === 'fit') { if (S.world) mapFit(S.world); S.dirty = true; } else mapZoom(k === 'in' ? 2 : 0.5);
  }));
  $('btn-spin').addEventListener('click', (e) => {
    S.spin = !S.spin;
    e.currentTarget.classList.toggle('on', S.spin);
    e.currentTarget.setAttribute('aria-pressed', String(S.spin));
  });

  // tabs
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => { x.classList.toggle('on', x === t); x.setAttribute('aria-selected', String(x === t)); });
    for (const p of document.querySelectorAll('.tabpanel')) p.hidden = p.id !== `tab-${t.dataset.tab}`;
    if (window.ChromaLab) window.ChromaLab.onTab(t.dataset.tab);
  }));

  // ---------------- encode ----------------
  let E = null; // current encode job
  let busy = false;

  // ---------------- big files: memory, time, and asking first ----------------
  // There is no size cap of our own: it all runs on the visitor's device. What matters is whether this tab can
  // hold the work, and how long it takes here, so the page measures both and asks before anything big.
  const MB = 1048576;
  const RECORD_MAX = 16_000_000; // above this many bytes or pixels the world keeps no per-block detail (≈ 8 bytes each)
  const FORMAT_MAX = 0xffffffff; // the construct stores lengths in 32 bits: 4 GB at most
  const EAGER_MAX = 24 * MB; // bigger constructs are built when saved, not kept ready in memory
  const SLOW_S = 30; // ask before anything that takes longer than this
  const fmtTime = (s) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
  function memoryBudget() {
    const ua = navigator.userAgent || '';
    const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
    let gb = mobile ? 0.8 : 3;
    if (navigator.deviceMemory) gb = Math.min(gb, navigator.deviceMemory * (mobile ? 0.25 : 0.5));
    return gb * 1024 * MB;
  }
  /** Peak memory for a job: the input, the output, the construct and its picture, the download, the world detail. */
  function memoryNeed(kind, units, raw = false) {
    const rec = units <= RECORD_MAX ? 8 * units : 0;
    // the background worker works on its own copy of the input
    if (kind === 'image') return 28 * units + rec + 96 * MB;
    if (raw) return 4 * units + 32 * MB;
    return 6 * units + rec + 96 * MB;
  }
  let speed = null; // this device's pace: bytes and pixels per second
  async function calibrate() {
    if (speed) return speed;
    const txt = demoText().subarray(0, 32768);
    let t = performance.now();
    await Codec.encodeByteLayer(txt, {}); // two trial runs and the layer itself
    const bps = (3 * txt.length) / Math.max(0.01, (performance.now() - t) / 1000);
    // pixels: a fixed start-up cost per run (the model's tables) plus a pace per pixel, fitted from two sizes
    const img = (w, h) => {
      const px = new Uint8Array(w * h * 4);
      let r = 9;
      for (let i = 0; i < px.length; i++) { r = (Math.imul(r, 1103515245) + 12345) | 0; px[i] = (i & 3) === 3 ? 255 : (((i >> 2) % w) + ((r >>> 28) & 7)) & 255; }
      return px;
    };
    const fm = { forceMode: { graphic: 0, hits: 0, spans: 1 } };
    const timeRun = async (w, h) => { const px = img(w, h); const t1 = performance.now(); await Codec.encodeImageLayer(px, w, h, 3, fm); return (performance.now() - t1) / 1000; };
    await timeRun(64, 48); // warm-up: the first run is mostly compiling
    const small = await timeRun(64, 48), large = await timeRun(192, 144);
    const perPx = Math.max(1e-7, (large - small) / (192 * 144 - 64 * 48));
    const pps = 1 / perPx, runCost = Math.max(0, small - 64 * 48 * perPx);
    speed = { bps, pps, runCost };
    return speed;
  }
  const byteTime = (n, sp) => (n + (n > 98304 ? 6 * 32768 : 2 * n)) / sp.bps;
  function imageTime(w, h, sp) {
    let trial = 0, runs = 1;
    if (w * h > 4096) { const rows = Math.min(h, Math.max(4, Math.ceil(24576 / w))), bands = h <= rows * 3 ? 1 : 3; trial = 5 * bands * rows * w; runs += 5 * bands; }
    return (w * h + trial) / sp.pps + runs * sp.runCost;
  }
  // formats that are compressed already: encoding them again saves almost nothing
  const SIGS = [[[0xff, 0xd8, 0xff], 'a JPEG'], [[0x89, 0x50, 0x4e, 0x47], 'a PNG'], [[0x47, 0x49, 0x46, 0x38], 'a GIF'],
    [[0x50, 0x4b, 0x03, 0x04], 'a ZIP archive (DOCX, XLSX, APK and JAR files are ZIPs too)'], [[0x1f, 0x8b], 'a GZIP archive'],
    [[0x37, 0x7a, 0xbc, 0xaf], 'a 7-Zip archive'], [[0x52, 0x61, 0x72, 0x21], 'a RAR archive'], [[0xfd, 0x37, 0x7a, 0x58], 'an XZ archive'],
    [[0x42, 0x5a, 0x68], 'a BZIP2 archive'], [[0x28, 0xb5, 0x2f, 0xfd], 'a Zstandard archive'], [[0x66, 0x4c, 0x61, 0x43], 'a FLAC audio file'],
    [[0x4f, 0x67, 0x67, 0x53], 'an Ogg audio file'], [[0x1a, 0x45, 0xdf, 0xa3], 'a WebM/Matroska video'], [[0x49, 0x44, 0x33], 'an MP3']];
  function sniff(head) {
    for (const [sig, name] of SIGS) if (head.length >= sig.length && sig.every((v, i) => head[i] === v)) return name;
    const str = (a, b) => String.fromCharCode(...head.subarray(a, b));
    if (head.length > 12 && str(4, 8) === 'ftyp') return 'an MP4/MOV video or HEIC photo';
    if (head.length > 12 && str(0, 4) === 'RIFF' && str(8, 12) === 'WEBP') return 'a WebP image';
    if (head.length >= 4096) {
      const cnt = new Uint32Array(256);
      for (const b of head) cnt[b]++;
      let H = 0;
      for (const c of cnt) if (c) { const q = c / head.length; H -= q * Math.log2(q); }
      if (H > 7.9) return 'compressed or encrypted data (its bytes look random)';
    }
    return null;
  }
  /** Show a question in the Encode tab and resolve with the chosen button's value. */
  function ask(html, buttons) {
    const box = $('enc-ask');
    box.innerHTML = `<p>${html}</p><div class="btns">${buttons.map((b, i) => `<button type="button" data-i="${i}" class="${b.primary ? 'primary' : ''}">${esc(b.label)}</button>`).join('')}</div>`;
    box.hidden = false;
    box.scrollIntoView({ block: 'nearest' });
    return new Promise((res) => {
      box.onclick = (e) => {
        const b = e.target.closest('button[data-i]');
        if (!b) return;
        box.hidden = true; box.onclick = null;
        res(buttons[+b.dataset.i].value);
      };
    });
  }
  const memWarn = (budget) => `<span class="warn-t">That is more than this device can probably give one tab (≈ ${fmt(budget)}). If it runs out,
    the browser closes only this tab ("Aw, Snap"): your file and your other tabs are safe, but the work is lost.</span>`;
  function imageSize(file) {
    return new Promise((res, rej) => {
      const u = URL.createObjectURL(file), im = new Image();
      im.onload = () => { URL.revokeObjectURL(u); res({ w: im.naturalWidth, h: im.naturalHeight }); };
      im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('This image could not be read.')); };
      im.src = u;
    });
  }
  /** Decide how to take a file: as pixels or bytes, encoded or stored as is. Returns null when the person cancels. */
  async function planFile(file) {
    const budget = memoryBudget();
    if (!$('enc-asbytes').checked && file.type.startsWith('image/')) {
      let dim = null;
      try { dim = await imageSize(file); } catch { /* not decodable here: store its bytes */ }
      if (dim && dim.w * dim.h > 0) {
        const npx = dim.w * dim.h, need = memoryNeed('image', npx);
        msg($('enc-msg'), 'Measuring this device\'s pace…');
        const t = imageTime(dim.w, dim.h, await calibrate());
        msg($('enc-msg'), '');
        if (need <= budget && t <= SLOW_S) return { image: true };
        const lines = [`This image is <b>${dim.w}×${dim.h}</b> (${(npx / 1e6).toFixed(1)} MP). Encoding takes <b>about ${fmtTime(t)}</b> on this device (unfolding it again about as long) and needs <b>≈ ${fmt(need)}</b> of memory.`];
        if (need > budget) lines.push(memWarn(budget));
        if (npx > RECORD_MAX) lines.push('At this size the world keeps no per-pixel detail (to save memory), and the Rule Lab needs a smaller image. The Map view still shows every pixel.');
        const v = await ask(lines.join('<br/>'), [{ label: need > budget ? 'Try anyway' : `Encode (≈ ${fmtTime(t)})`, value: 'go', primary: need <= budget }, { label: 'Cancel', value: null }]);
        return v ? { image: true } : null;
      }
    }
    const n = file.size;
    if (n === 0) throw new Error('This file is empty.');
    if (n > FORMAT_MAX) throw new Error(`This file is ${fmt(n)}. A construct stores lengths in 32 bits, so it holds at most 4 GB.`);
    const kind = sniff(new Uint8Array(await file.slice(0, 65536).arrayBuffer()));
    msg($('enc-msg'), 'Measuring this device\'s pace…');
    const t = byteTime(n, await calibrate()), need = memoryNeed('bytes', n), needRaw = memoryNeed('bytes', n, true);
    msg($('enc-msg'), '');
    if (!kind && need <= budget && t <= SLOW_S) return { bytes: true };
    const lines = [];
    if (kind) lines.push(`This looks like <b>${esc(kind)}</b>, which is compressed already: encoding it again will save almost nothing.`);
    lines.push(`Encoding ${fmt(n)} takes <b>about ${fmtTime(t)}</b> on this device (unfolding it again about as long) and needs <b>≈ ${fmt(need)}</b> of memory. Storing it as is takes a moment (≈ ${fmt(needRaw)}).`);
    if (need > budget) lines.push(memWarn(budget));
    else if (n > RECORD_MAX) lines.push('At this size the world keeps no per-byte detail, to save memory.');
    const v = await ask(lines.join('<br/>'), [
      { label: `Encode (≈ ${fmtTime(t)})`, value: 'enc', primary: !kind && need <= budget },
      { label: 'Store as is (instant)', value: 'raw', primary: !!kind || need > budget },
      { label: 'Cancel', value: null }]);
    return v ? { bytes: true, raw: v === 'raw' } : null;
  }
  /** "… 40% · about 3 min left", from the time spent so far. */
  function eta(f, t0) {
    if (f < 0.03) return '';
    const el = (performance.now() - t0) / 1000;
    return el < 2 ? '' : ` ${Math.round(f * 100)}% · about ${fmtTime((el * (1 - f)) / f)} left`;
  }
  /** One cancellable job at a time; the Cancel links abort it. */
  let job = null;
  function startJob(cancelId) {
    job = new AbortController();
    const b = $(cancelId);
    b.hidden = false;
    b.onclick = () => { if (job) job.abort(); };
    return job.signal;
  }
  function endJob(cancelId) { job = null; $(cancelId).hidden = true; }
  const isAbort = (e) => e && e.name === 'AbortError';
  const oom = (e) => e instanceof RangeError || /alloc|memory|too large/i.test(String(e && e.message));

  /** Decode an image's pixels in the worker (the page stays responsive); fall back to the page if the worker can't. */
  async function readImage(file) {
    try { return await Work.run('readImage', { file }); } catch (err) {
      if (isAbort(err)) throw err;
      return Work.run('readImage', { file }, { local: true });
    }
  }

  async function encodeInput(input) {
    if (busy) return false;
    busy = true;
    let ok = false;
    const em = $('enc-msg'), prog = $('enc-prog');
    msg(em, '');
    $('enc-ask').hidden = true;
    $('enc-work').hidden = false;
    $('layers').innerHTML = '';
    msg($('layer-msg'), '');
    $('construct-preview').hidden = true;
    for (const id of ['btn-again', 'btn-auto', 'btn-save-png', 'btn-save-raw']) $(id).disabled = true;
    const signal = startJob('enc-cancel');
    const label = $('enc-stage');
    try {
      stage('read');
      E = { name: input.name, mime: input.mime || '', layers: [], rules: [] };
      if (input.image) {
        Object.assign(E, { mode: 'image', w: input.image.w, h: input.image.h, C: input.image.C, data: input.image.rgba });
        E.raw = E.w * E.h * E.C;
        $('enc-kind').textContent = `${E.w}×${E.h} pixels · ${E.C === 4 ? 'RGBA' : 'RGB'}`;
      } else {
        if (input.bytes.length === 0) throw new Error('This file is empty.');
        Object.assign(E, { mode: 'bytes', data: input.bytes, raw: input.bytes.length });
        $('enc-kind').textContent = input.storeRaw ? 'exact file bytes, stored as is' : 'exact file bytes';
      }
      const units = E.mode === 'image' ? E.w * E.h : E.raw;
      const record = units <= RECORD_MAX;
      $('enc-name').textContent = E.name;
      $('enc-raw').textContent = fmt(E.raw);
      // the fingerprint and the ZIP-style reference size are worked out in the background, with the layer
      const mine = E, deflate = E.raw <= 256 * MB;
      $('enc-deflate').textContent = deflate ? '…' : 'skipped for files this big';
      const onSeal = (m) => {
        if (m.ev === 'sha') mine.sha = m.sha;
        else if (m.ev === 'deflate' && E === mine) $('enc-deflate').textContent = m.n < 0 ? '—' : `${fmt(m.n)} (${pct(m.n, mine.raw)})`;
      };

      stage('plot');
      const W = E.mode === 'image' ? buildWorld('image', E.data, E.w, E.h, E.C) : buildWorld('bytes', E.data);
      W.noDetail = !record;
      S.reveal = 0;
      await new Promise((r) => setTimeout(r, 250));

      if (input.storeRaw) {
        label.textContent = 'Sealing its SHA-256 fingerprint…';
        let s;
        try {
          s = await Work.run('seal', { mode: E.mode, data: E.data, C: E.C, deflate }, { transfer: [E.data.buffer], signal, onEvent: onSeal });
        } catch (err) {
          if (err.keep) E.data = W.src = err.keep;
          throw err;
        }
        E.data = W.src = s.data;
        E.sha = s.sha;
        S.reveal = 1; S.dirty = true;
        label.textContent = '';
        restyle();
        renderLayers();
        msg(em, `Stored as is: the construct holds the file's ${fmt(E.raw)} exactly, with its fingerprint. Compress again still runs a layer if you want to try.`, 'ok');
        for (const id of ['btn-again', 'btn-auto', 'btn-save-png', 'btn-save-raw']) $(id).disabled = false;
        await refreshConstruct();
        ok = true;
        return ok;
      }

      stage('guide');
      label.textContent = 'Sealing its SHA-256 fingerprint…';
      let phase = 'layer', base = 0, labelBase = '', phaseT0 = performance.now();
      const t0 = performance.now();
      const onPhase = (p, a, b) => {
        phase = p; phaseT0 = performance.now();
        if (p === 'trials') { stage('guide'); labelBase = `Choosing the configuration: trying ${a} on ${b} sample${b > 1 ? 's' : ''} of the file…`; }
        else { base = E.mode === 'image' && E.w * E.h > 4096 ? 0.3 : 0; labelBase = 'Layer 1: predicting every bit from its guide colour, unfolding function spans…'; }
        label.textContent = labelBase;
      };
      const onProgress = (f) => {
        setProgress(prog, f);
        // time left is judged within the layer itself: the trials run at a different pace
        const lf = base < 1 ? Math.max(0, (f - base) / (1 - base)) : f;
        label.textContent = labelBase + (phase === 'layer' ? eta(lf, phaseT0) : '');
        if (input.onProgress) input.onProgress(f);
        if (phase === 'layer') { S.reveal = base < 1 ? Math.max(0, (f - base) / (1 - base)) : f; if (S.mode !== 'map') S.dirty = true; stage('super'); }
      };
      setProgress(prog, 0);
      // The page keeps its copy of the data (the map view shows it while the worker encodes), so it is copied, not handed over.
      const out = await Work.run('encode1', { mode: E.mode, data: E.data, w: E.w, h: E.h, C: E.C, record, sampleStep: record ? W.step : 0, deflate },
        { signal, onEvent: (m) => {
          if (m.ev === 'sha' || m.ev === 'deflate') onSeal(m);
          else if (m.ev === 'phase') onPhase(m.p, m.a, m.b);
          else if (m.ev === 'progress') onProgress(m.f);
        } });
      E.sha = out.sha;
      const r = out.r;
      E.l1ms = performance.now() - t0;
      // the baseline the Rule Lab measures against: the configuration chosen, and the bits each pixel cost
      E.l1mode = r.mode || null; E.baseSize = r.bytes.length; E.baseCost = r.cost; E.rules = [];
      S.reveal = 1;
      W.cost = r.cost; W.guide = r.guide; W.samples = r.samples; W.smap = r.smap;
      label.textContent = '';
      restyle();
      E.layers.push({ size: r.bytes.length, bytes: r.bytes, inLen: units, decl: null });
      stage('layers');
      renderLayers();
      const per = (r.bytes.length * 8) / units;
      const unit = E.mode === 'image' ? 'pixel' : 'byte';
      const sp = r.spans || { mask: 0, tokens: 0, covered: 0, perGroup: [0, 0, 0, 0] };
      const groups = Codec.GROUP_NAMES.filter((_, g) => sp.mask & (1 << g));
      const decl = [];
      if (r.mode) decl.push(r.mode.graphic ? 'graphic mode (exact colour codes)' : 'photo mode (prediction misses)');
      if (r.mode && r.mode.hits) decl.push('colour-code hits');
      decl.push(groups.length ? `function groups: ${groups.join(', ')}` : 'no function groups (none paid off)');
      const spanTxt = sp.tokens ? ` ${sp.tokens.toLocaleString()} function tokens regenerated ${pct(sp.covered, units)} of the ${unit}s without coding them one by one.` : '';
      E.layers[0].decl = decl.join(' · ');
      renderLayers();
      const secs = E.l1ms / 1000;
      msg(em, `Layer 1 done in ${secs < 90 ? `${secs.toFixed(1)} s` : fmtTime(secs)}: ${per.toFixed(2)} bits per ${unit} (raw: ${E.mode === 'image' ? 8 * E.C : 8}). Declared: ${decl.join(' · ')}.${spanTxt}${record ? ' Click any block in the world to see its superposition.' : ''}`, 'ok');
      for (const id of ['btn-again', 'btn-auto', 'btn-save-png', 'btn-save-raw']) $(id).disabled = false;
      await refreshConstruct();
      ok = true;
    } catch (err) {
      const lost = E && E.data && E.data.byteLength === 0 && E.raw > 0; // handed to a worker that stopped
      if (isAbort(err) || lost) { $('enc-work').hidden = true; E = null; S.world = null; S.dirty = true; $('empty').hidden = false; $('inspector').hidden = true; }
      if (isAbort(err)) msg(em, 'Cancelled. Nothing was kept.', 'warn');
      else msg(em, oom(err) ? 'This tab ran out of memory for that file. Try a smaller one, or Store as is.' : err.message || String(err), 'err');
      label.textContent = '';
      setProgress(prog, 1);
      if (input.onError) input.onError(err);
    } finally {
      endJob('enc-cancel');
      busy = false;
      if (window.ChromaLab) window.ChromaLab.onTargetChanged();
    }
    return ok;
  }

  /** Best layer count (0 = store raw, bytes mode only). */
  function bestCount() {
    let best = E.mode === 'image' ? 1 : 0, size = E.mode === 'image' ? E.layers[0].size : E.raw;
    E.layers.forEach((l, i) => { if (l.size < size) { size = l.size; best = i + 1; } });
    return best;
  }
  function renderLayers() {
    const el = $('layers'), best = bestCount();
    const rows = [{ n: 'raw', size: E.raw }].concat(E.layers.map((l, i) => ({ n: `layer ${i + 1}`, size: l.size, i, decl: l.decl })));
    const max = Math.max(...rows.map((r) => r.size));
    el.innerHTML = rows.map((r, j) => {
      const prev = j > 0 ? rows[j - 1].size : null;
      const grew = prev != null && r.size >= prev;
      const isBest = (j === 0 && best === 0) || (j > 0 && j === best);
      const delta = prev == null ? 'input' : `${grew ? '+' : '−'}${fmt(Math.abs(r.size - prev))}`;
      return `<div class="layer ${grew && j > 0 ? 'grew' : ''} ${isBest ? 'best' : ''}"><span class="n">${isBest ? '★ ' : ''}${r.n}</span><div class="bar"><i style="width:${((r.size / max) * 100).toFixed(1)}%"></i></div><span class="s">${fmt(r.size)}<small>${delta}</small></span>${r.decl ? `<span class="decl">${esc(r.decl)}</span>` : ''}</div>`;
    }).join('');
  }
  async function addLayer(signal) {
    const prev = E.layers.length ? E.layers[E.layers.length - 1] : { bytes: E.data, size: E.raw };
    const prog = $('enc-prog'), label = $('enc-stage'), t0 = performance.now();
    const n = E.layers.length + 1;
    stage('layers');
    setProgress(prog, 0);
    label.textContent = `Layer ${n}…`;
    // a copy goes to the worker: if Cancel ends it, the layers before stay whole
    const { r } = await Work.run('encodeByte', { data: prev.bytes }, { signal, onEvent: (m) => { if (m.ev === 'progress') { setProgress(prog, m.f); label.textContent = `Layer ${n}…${eta(m.f, t0)}`; } } });
    label.textContent = '';
    E.layers.push({ size: r.bytes.length, bytes: r.bytes, inLen: prev.bytes.length });
    renderLayers();
    return r.bytes.length < prev.size;
  }
  async function layerAction(auto) {
    if (busy || !E) return;
    busy = true;
    $('btn-again').disabled = $('btn-auto').disabled = true;
    const lm = $('layer-msg');
    const signal = startJob('enc-cancel');
    try {
      if (E.layers.length >= MAX_LAYERS) { msg(lm, `The simulator stops at ${MAX_LAYERS} layers.`, 'warn'); return; }
      if (!auto) {
        const shrank = await addLayer(signal);
        const L = E.layers, last = L[L.length - 1], beforeSize = L.length > 1 ? L[L.length - 2].size : E.raw;
        const what = L.length > 1 ? `layer ${L.length - 1}'s output` : 'the file';
        msg(lm, shrank ? `Layer ${L.length} found ${L.length > 1 ? 'a little more' : 'some'} pattern: ${fmt(beforeSize - last.size)} smaller.`
          : `Layer ${L.length} grew by ${fmt(last.size - beforeSize)}: ${what} had no pattern left to predict.`, shrank ? 'ok' : 'warn');
      } else {
        msg(lm, 'Running layers until one stops paying…');
        let shrank = true;
        while (shrank && E.layers.length < MAX_LAYERS) shrank = await addLayer(signal);
        const L = E.layers, best = bestCount();
        msg(lm, shrank ? `Reached ${MAX_LAYERS} layers.` : `Stopped automatically: layer ${L.length} was no smaller than ${L.length > 1 ? `layer ${L.length - 1}` : 'the file'}. The construct keeps the best, ${best === 0 ? 'the raw data' : `layer ${best}`}.`, 'ok');
      }
      await refreshConstruct();
    } catch (err) {
      $('enc-stage').textContent = '';
      setProgress($('enc-prog'), 1);
      if (isAbort(err)) msg(lm, 'Cancelled: the layers before it are kept.', 'warn');
      else msg(lm, oom(err) ? 'This tab ran out of memory for another layer.' : err.message || String(err), 'err');
    } finally {
      endJob('enc-cancel');
      busy = false;
      $('btn-again').disabled = $('btn-auto').disabled = E.layers.length >= MAX_LAYERS;
    }
  }
  $('btn-again').addEventListener('click', () => layerAction(false));
  $('btn-auto').addEventListener('click', () => layerAction(true));

  function constructParts() {
    const n = bestCount();
    const payload = n === 0 ? E.data : E.layers[n - 1].bytes;
    const meta = { mode: E.mode, name: E.name, mime: E.mime, origLen: E.raw, w: E.w || 0, h: E.h || 0, channels: E.C || 0, sha: E.sha,
      layerLens: E.layers.slice(0, n).map((l) => l.inLen), rules: n > 0 ? E.rules : [] };
    return { meta, payload };
  }
  /** Small constructs are built at once (with a preview); big ones only when saved, so they are never held twice. */
  async function refreshConstruct() {
    const { meta, payload } = constructParts();
    const contLen = Codec.constructSize(meta, payload.length), pngLen = Codec.pngSizeFor(contLen);
    E.container = null; E.png = null;
    const img = $('construct-preview');
    if (img.src) { URL.revokeObjectURL(img.src); img.removeAttribute('src'); }
    img.hidden = true;
    if (contLen <= EAGER_MAX) {
      const mine = E;
      const out = await Work.run('pack', { meta, payload, png: true });
      if (E !== mine) return;
      E.container = out.container; E.png = out.png;
      img.src = URL.createObjectURL(new Blob([E.png], { type: 'image/png' }));
      img.hidden = false;
    }
    stage('construct');
    $('btn-save-png').textContent = `Save construct (.png, ${fmt(pngLen)})`;
    $('btn-save-raw').textContent = `Save as .chroma (${fmt(contLen)})`;
  }
  async function save(png) {
    if (!E || busy) return;
    const lm = $('layer-msg');
    try {
      let cont = E.container, pic = E.png;
      if (!(png ? pic : cont)) {
        busy = true;
        msg(lm, `Building the construct${png ? ' picture' : ''}…`);
        const { meta, payload } = constructParts();
        const out = await Work.run('pack', { meta, payload, png, raw: !png });
        cont = out.container; pic = out.png;
      }
      if (png) download(pic, `${baseName(E.name)}.construct.png`, 'image/png');
      else download(cont, `${baseName(E.name)}.chroma`);
      if (!E.container) msg(lm, 'Saved.', 'ok');
    } catch (err) {
      msg(lm, oom(err) ? 'This tab ran out of memory building the construct. Try Save as .chroma: it needs less.' : err.message || String(err), 'err');
    } finally { busy = false; }
  }
  $('btn-save-png').addEventListener('click', () => save(true));
  $('btn-save-raw').addEventListener('click', () => save(false));

  async function onEncodeFile(file) {
    if (!file || busy) return;
    const em = $('enc-msg');
    msg(em, '');
    let plan = null;
    busy = true;
    try { plan = await planFile(file); } catch (e) { msg(em, e.message || String(e), 'err'); } finally { busy = false; }
    if (!plan) return;
    if (plan.image) {
      try {
        msg(em, 'Reading the pixels…');
        const image = await readImage(file);
        return encodeInput({ name: file.name, mime: file.type, image });
      } catch {
        msg(em, 'This browser could not read the image\'s pixels, so its exact bytes will be stored instead.', 'warn');
      }
    }
    let bytes;
    try {
      if (file.size > 64 * MB) msg(em, `Reading ${fmt(file.size)}…`);
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch (e) {
      msg(em, oom(e) || e instanceof RangeError ? `This browser could not hold ${fmt(file.size)} in one piece of memory. Browsers usually allow up to about 2–4 GB.` : e.message || String(e), 'err');
      return;
    }
    return encodeInput({ name: file.name, mime: file.type, bytes, storeRaw: !!plan.raw });
  }
  wireDrop($('enc-drop'), $('enc-file'), onEncodeFile);

  // demos
  function demoImage() {
    const w = 640, h = 420, c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    const sky = x.createLinearGradient(0, 0, 0, h * 0.7);
    sky.addColorStop(0, '#0b1d4a'); sky.addColorStop(0.6, '#e2627a'); sky.addColorStop(1, '#ffc46b');
    x.fillStyle = sky; x.fillRect(0, 0, w, h);
    x.fillStyle = '#fff1c1'; x.beginPath(); x.arc(w * 0.68, h * 0.5, 46, 0, 7); x.fill();
    const hills = [['#3a2350', 0.62, 40], ['#24173a', 0.72, 55], ['#140d24', 0.84, 30]];
    for (const [col, base, amp] of hills) {
      x.fillStyle = col; x.beginPath(); x.moveTo(0, h);
      for (let i = 0; i <= w; i += 4) x.lineTo(i, h * base - Math.sin(i / 70 + amp) * amp - Math.sin(i / 23) * 6);
      x.lineTo(w, h); x.fill();
    }
    const d = x.getImageData(0, 0, w, h);
    let s = 7;
    for (let i = 0; i < d.data.length; i += 4) {
      s = (Math.imul(s, 1103515245) + 12345) | 0;
      const n = ((s >>> 16) % 7) - 3;
      for (let k = 0; k < 3; k++) d.data[i + k] = Math.max(0, Math.min(255, d.data[i + k] + n));
    }
    return { w, h, rgba: new Uint8Array(d.data.buffer), C: 3 };
  }
  /** A flat-colour graphic: tiles, stripes, a gradient band and repeated badges, the kind functions unfold. */
  function demoGraphic() {
    const w = 640, h = 420, c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingEnabled = false;
    x.fillStyle = '#0d1526'; x.fillRect(0, 0, w, h);
    for (let ty = 0; ty < 5; ty++) for (let tx = 0; tx < 8; tx++) {
      x.fillStyle = (tx + ty) % 2 ? '#14213d' : '#101a30';
      x.fillRect(tx * 80, ty * 40, 80, 40);
    }
    for (let i = 0; i < 16; i++) { x.fillStyle = i % 2 ? '#ffb547' : '#ff6bd6'; x.fillRect(i * 40, 200, 40, 20); }
    const gr = x.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, '#22c55e'); gr.addColorStop(1, '#4fd1ff');
    x.fillStyle = gr; x.fillRect(0, 230, w, 40);
    for (let i = 0; i < 6; i++) {
      x.fillStyle = '#e2e9ff'; x.fillRect(24 + i * 100, 300, 76, 76);
      x.fillStyle = '#4fd1ff'; x.fillRect(36 + i * 100, 312, 52, 52);
      x.fillStyle = '#0d1526'; x.fillRect(50 + i * 100, 326, 24, 24);
    }
    const d = x.getImageData(0, 0, w, h);
    return { w, h, rgba: new Uint8Array(d.data.buffer), C: 3 };
  }
  function demoText() {
    const lines = ['Chroma Construct folds data into a world of colour and back again, exact to the last bit.',
      'Every block looks at the neighbours it already knows and mixes them into a guide colour:',
      'red for how close they are, green for how far they move, blue for the direction they move in.',
      'The guide colour steers a prediction for every bit; the real bit collapses it, and good guesses cost almost nothing.',
      'Layer after layer the patterns run out, and the world turns into even, silent noise.'];
    let t = '';
    for (let i = 0; i < 220; i++) t += `${String(i + 1).padStart(3, '0')} · ${lines[i % lines.length]} ${lines[(i * 3) % lines.length].split(' ').slice(0, 1 + (i % 9)).join(' ')}\n`;
    return new TextEncoder().encode(t);
  }
  document.querySelectorAll('[data-demo]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.demo;
    if (k === 'image') encodeInput({ name: 'sunset-sample.png', mime: 'image/png', image: demoImage() });
    else if (k === 'text') encodeInput({ name: 'sample.txt', mime: 'text/plain', bytes: demoText() });
    else if (k === 'graphic') encodeInput({ name: 'graphic-sample.png', mime: 'image/png', image: demoGraphic() });
    else { const r = new Uint8Array(120000); for (let o = 0; o < r.length; o += 65536) crypto.getRandomValues(r.subarray(o, o + 65536)); encodeInput({ name: 'noise.bin', mime: 'application/octet-stream', bytes: r }); }
  }));

  // ---------------- decode ----------------
  let D = null;
  async function onDecodeFile(file) {
    if (!file || busy) return;
    busy = true;
    const dm = $('dec-msg'), prog = $('dec-prog'), steps = $('dec-steps');
    msg(dm, '');
    $('dec-work').hidden = true;
    $('dec-verdict').hidden = true;
    $('dec-preview').hidden = true;
    $('btn-download').hidden = true;
    try {
      stage('construct', true);
      const budget = memoryBudget();
      if (3 * file.size > budget && !window.confirm(`This construct is ${fmt(file.size)}. Unfolding it needs several times that in memory, probably more than this device can give one tab (≈ ${fmt(budget)}).\n\nIf it runs out, the browser closes only this tab: the file and your other tabs are safe. Try anyway?`)) return;
      msg(dm, `Reading ${fmt(file.size)}…`);
      const { meta } = await Work.run('open', { file }, { signal: startJob('dec-cancel') });
      endJob('dec-cancel');
      msg(dm, '');
      const units = meta.mode === 'image' ? meta.w * meta.h : meta.origLen;
      const record = units <= RECORD_MAX;
      const need = memoryNeed(meta.mode === 'image' ? 'image' : 'bytes', units, !meta.layerLens.length);
      if (need > budget && !window.confirm(`Unfolding ${fmt(meta.origLen)} needs about ${fmt(need)} of memory, probably more than this device can give one tab (≈ ${fmt(budget)}).\n\nIf it runs out, the browser closes only this tab. Try anyway?`)) return;
      const signal = startJob('dec-cancel');
      $('dec-work').hidden = false;
      $('dec-name').textContent = `${meta.name} · ${fmt(meta.origLen)}`;
      $('dec-kind').textContent = meta.mode === 'image' ? `image ${meta.w}×${meta.h} · ${meta.channels === 4 ? 'RGBA' : 'RGB'}` : 'file bytes';
      $('dec-layers').textContent = (meta.layerLens.length ? `${meta.layerLens.length} (${fmt(meta.payload.length)} stored)` : 'none (stored raw)')
        + (meta.rules.length ? ` · ${meta.rules.length} written rule${meta.rules.length > 1 ? 's' : ''}` : '');
      $('dec-crc').textContent = meta.crcOk ? 'intact ✓' : 'damaged ✗';
      if (!meta.crcOk) throw new Error('The construct\'s colours have changed since it was saved (an app may have recompressed it), so it cannot be unfolded exactly.');
      const n = meta.layerLens.length;
      steps.innerHTML = '';
      for (let i = n; i >= 1; i--) steps.insertAdjacentHTML('beforeend', `<li data-l="${i}">Layer ${i} → ${i === 1 ? (meta.mode === 'image' ? 'pixels' : 'file bytes') : `layer ${i - 1}`}</li>`);
      steps.insertAdjacentHTML('beforeend', '<li data-l="0">Check the SHA-256 fingerprint</li>');
      const mark = (l, cls) => { const li = steps.querySelector(`[data-l="${l}"]`); if (li) li.className = cls; };

      stage('layers', true);
      const label = $('dec-stage');
      const step = Math.max(1, Math.ceil(Math.sqrt((meta.mode === 'image' ? meta.w * meta.h : (meta.layerLens[0] || 1)) / TARGET_POINTS)));
      let t0 = performance.now(), at = n;
      setProgress(prog, 0);
      if (n) label.textContent = `Layer ${n}…`;
      // the worker unfolds every layer and fingerprints the result; the stored payload is handed over, not copied
      const out = await Work.run('unfold', { meta: { mode: meta.mode, w: meta.w, h: meta.h, channels: meta.channels, layerLens: meta.layerLens, rules: meta.rules },
        payload: meta.payload, record, sampleStep: record ? step : 0 }, { transfer: [meta.payload.buffer], signal, onEvent: (m) => {
        if (m.ev === 'layer') {
          mark(m.i, m.state);
          if (m.state === 'now') { at = m.i; t0 = performance.now(); setProgress(prog, 0); label.textContent = `Layer ${at}…`; if (m.i === 1) stage('super', true); }
        } else if (m.ev === 'progress') { setProgress(prog, m.f); label.textContent = `Layer ${at}…${eta(m.f, t0)}`; }
      } });
      meta.payload = null;
      const data = out.data, rec = out.rec;
      label.textContent = '';
      endJob('dec-cancel');
      setProgress(prog, 1);
      stage('plot', true);
      const W = meta.mode === 'image' ? buildWorld('image', data, meta.w, meta.h, meta.channels) : buildWorld('bytes', data);
      W.noDetail = !record;
      if (rec) { W.cost = rec.cost; W.guide = rec.guide; W.samples = rec.samples; W.smap = rec.smap; }
      restyle();
      S.reveal = 0;
      const tr = performance.now();
      await new Promise((res) => { const tick = () => { S.reveal = Math.min(1, (performance.now() - tr) / 1200); S.dirty = true; if (S.reveal < 1) requestAnimationFrame(tick); else res(); }; tick(); });

      mark(0, 'now');
      const sha = out.sha;
      const good = sha === meta.sha;
      mark(0, good ? 'done' : '');
      stage('read', true);
      const v = $('dec-verdict');
      v.hidden = false;
      v.className = `card verdict ${good ? 'good' : 'bad'}`;
      v.innerHTML = good ? `<b>Exact match ✓</b> Every bit is back. SHA-256 of the result equals the one sealed in the construct:<br/><code>${sha}</code>`
        : `<b>Mismatch ✗</b> The result's fingerprint differs from the sealed one.<br/><code>${sha}</code>`;
      D = { meta, data };
      if (meta.mode === 'image' && units <= RECORD_MAX) {
        const c = $('dec-preview');
        c.width = meta.w; c.height = meta.h;
        c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), meta.w, meta.h), 0, 0);
        c.hidden = false;
      }
      if (meta.mode === 'image') {
        $('btn-download').textContent = 'Download the image (PNG, exact pixels)';
      } else {
        $('btn-download').textContent = `Download ${meta.name}`;
      }
      $('btn-download').hidden = false;
      stage('all', true);
    } catch (err) {
      $('dec-stage').textContent = '';
      msg(dm, isAbort(err) ? 'Cancelled.' : oom(err) ? 'This tab ran out of memory unfolding that construct.' : err.message || String(err), isAbort(err) ? 'warn' : 'err');
      setProgress(prog, 1);
    } finally {
      endJob('dec-cancel');
      busy = false;
    }
  }
  $('btn-download').addEventListener('click', async () => {
    if (!D || busy) return;
    const { meta, data } = D;
    if (meta.mode !== 'image') { download(data, meta.name, meta.mime || 'application/octet-stream'); return; }
    const dm = $('dec-msg');
    busy = true;
    msg(dm, 'Writing the PNG…');
    try {
      // the worker gets a copy: the page keeps showing these pixels meanwhile
      const out = await Work.run('restoredPng', { data, w: meta.w, h: meta.h, channels: meta.channels });
      download(out.png, `${baseName(meta.name)}.restored.png`, 'image/png');
      msg(dm, '');
    } catch (err) {
      msg(dm, oom(err) ? 'This tab ran out of memory writing the PNG.' : err.message || String(err), 'err');
    } finally { busy = false; }
  });
  wireDrop($('dec-drop'), $('dec-file'), onDecodeFile);

  function wireDrop(zone, input, fn) {
    input.addEventListener('change', () => { const f = input.files[0]; input.value = ''; fn(f); });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); fn(e.dataTransfer.files[0]); });
  }

  // ---------------- why it stops: counting ----------------
  function why() {
    const n = +$('why-n').value, k = Math.min(+$('why-k').value, n);
    $('why-n-v').textContent = `${n} bits`;
    $('why-k-v').textContent = `${k} bits`;
    const files = 2n ** BigInt(n), shorter = 2n ** BigInt(n - k) - 1n;
    const share = Number(shorter) / Number(files);
    $('why-out').innerHTML = `Files of ${n} bits: <b>${files.toLocaleString()}</b><br/>Constructs shorter than ${n - k} bits: <b>${shorter.toLocaleString()}</b><br/>So at most <b>${share < 1e-4 ? share.toExponential(2) : `${(share * 100).toFixed(share < 0.01 ? 4 : 2)}%`}</b> of all ${n}-bit files can shrink by ${k}+ bits; every other file stays the same size or grows.`;
  }
  $('why-n').addEventListener('input', why);
  $('why-k').addEventListener('input', why);
  why();

  // what the Rule Lab (lab.js) builds on
  window.ChromaApp = {
    get E() { return E; },
    get busy() { return busy; },
    set busy(v) { busy = v; },
    S, RULE_COLS, encodeInput, restyle, renderLayers, refreshConstruct, setProgress, msg, fmt, pct, esc, stage,
    demoImage, demoGraphic,
    selectTab(name) { const t = document.querySelector(`.tab[data-tab="${name}"]`); if (t) t.click(); },
  };
})();
