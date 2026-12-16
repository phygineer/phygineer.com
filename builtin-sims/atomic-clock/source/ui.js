// Atomic Clock Simulator page. Uses the engine functions inlined above it.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
const sup = (n) => String(n).split('').map((c) => SUP[c] ?? c).join('');
function sci(x, d = 2) {
  if (x == null || !isFinite(x)) return '—';
  if (x === 0) return '0';
  const e = Math.floor(Math.log10(Math.abs(x)));
  if (e >= -2 && e <= 3) return (+x.toPrecision(d + 1)).toString();
  const m = x / 10 ** e;
  return `${m.toFixed(d - 1 >= 0 ? d - 1 : 0)} × 10${sup(e)}`;
}
function groupDigits(s) {
  const [i, f] = s.split('.');
  const gi = i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return f ? `${gi}.${f.replace(/(\d{3})(?=\d)/g, '$1 ')}` : gi;
}
const YEAR = 365.25 * 86400, AGE = 1.38e10 * YEAR;
function dur(s) {
  if (!isFinite(s)) return 'never';
  if (s > AGE) return `${sci(s / AGE, 2)} times the age of the universe`;
  if (s >= 1e6 * YEAR) return `${sci(s / YEAR / 1e6, 3)} million years`;
  if (s >= YEAR) return `${sci(s / YEAR, 3)} years`;
  if (s >= 86400) return `${(s / 86400).toPrecision(3)} days`;
  if (s >= 3600) return `${(s / 3600).toPrecision(3)} hours`;
  if (s >= 60) return `${(s / 60).toPrecision(3)} minutes`;
  return `${s.toPrecision(3)} seconds`;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const srcTitle = (id) => (SOURCES[id] ? `Source: ${SOURCES[id].label}` : '');

// ---------- state ----------
const ATOM_TEMP = { maser: 313, fountain: 1e-6, lattice: 3e-6, ion: 5e-4 };
const custom = { id: 'custom', name: 'Custom atom', sym: 'X', kind: 'lattice', band: 'optical', nu: '500000000000000', u: 0, src: 'example', bbr: -1e-15, mass: 100, life: 10,
  line: 'Your own transition', note: 'Type your own values below. The same formulas run on them.' };
const st = {
  atom: ATOMS.find((a) => a.id === 'cs133'),
  p: { ...KIND_DEFAULTS.fountain, gain: 0.5, wander: 1e-15 },
  env: { h: 0, Troom: 296, Tatom: ATOM_TEMP.fountain },
  loop: null, running: false, phase: 0, rand: mulberry(7), ys: [], last: null, raceB: 'sr87', hB: 1,
};

function resetLoop() {
  st.loop = { lo: 2e-13 * nu0(st.atom) };
  st.ys = []; st.last = null; st.phase = 0; st.rand = mulberry(7);
}

function selectAtom(id) {
  st.atom = id === 'custom' ? custom : ATOMS.find((a) => a.id === id);
  const d = KIND_DEFAULTS[st.atom.kind];
  Object.assign(st.p, d);
  st.p.wander = st.atom.band === 'optical' ? 1e-17 : 1e-15;
  st.env.Tatom = ATOM_TEMP[st.atom.kind];
  $('#custom').classList.toggle('hidden', id !== 'custom');
  resetLoop();
  renderAll();
}

// ---------- controls ----------
function slider(host, { key, obj, label, min, max, log, step, fmt, onchange }) {
  const wrap = document.createElement('div'); wrap.className = 'ctl';
  const toPos = (v) => (log ? Math.log10(v) : v), fromPos = (x) => (log ? 10 ** x : x);
  wrap.innerHTML = `<div class="lab"><span>${label}</span><span class="val"></span></div><input type="range">`;
  const inp = $('input', wrap), val = $('.val', wrap);
  inp.min = toPos(min); inp.max = toPos(max); inp.step = step ?? (log ? 0.01 : (max - min) / 200);
  const sync = () => { inp.value = toPos(obj[key]); val.textContent = fmt(obj[key]); };
  inp.addEventListener('input', () => { let v = fromPos(+inp.value); if (key === 'N') v = Math.max(1, Math.round(v)); obj[key] = v; val.textContent = fmt(v); onchange?.(); });
  host.appendChild(wrap); sync();
  return sync;
}

let syncers = [];
function buildParams() {
  const host = $('#params'); host.innerHTML = ''; syncers = [];
  const on = () => { renderStatic(); };
  syncers.push(slider(host, { key: 'T', obj: st.p, label: 'Gap between probes, T', min: 0.001, max: 20, log: true, fmt: (v) => `${v < 0.1 ? (v * 1000).toPrecision(3) + ' ms' : v.toPrecision(3) + ' s'}`, onchange: () => { if (st.p.Tc < 1.2 * st.p.T) st.p.Tc = 1.2 * st.p.T; syncers.forEach((f) => f()); on(); } }));
  syncers.push(slider(host, { key: 'N', obj: st.p, label: 'Atoms per cycle, N', min: 1, max: 1e7, log: true, fmt: (v) => sci(v, 2), onchange: on }));
  syncers.push(slider(host, { key: 'Tc', obj: st.p, label: 'Cycle time', min: 0.01, max: 30, log: true, fmt: (v) => `${v.toPrecision(3)} s`, onchange: () => { if (st.p.Tc < 1.2 * st.p.T) st.p.T = st.p.Tc / 1.2; syncers.forEach((f) => f()); on(); } }));
  syncers.push(slider(host, { key: 'lo', obj: st.p, label: 'Oscillator / laser noise at 1 s', min: 1e-19, max: 1e-12, log: true, fmt: (v) => (v <= 1.01e-19 ? 'none' : sci(v)), onchange: () => { if (st.p.lo <= 1.01e-19) st.p.lo = 0; on(); } }));
  syncers.push(slider(host, { key: 'wander', obj: st.p, label: 'Free oscillator wander per cycle', min: 1e-19, max: 1e-12, log: true, fmt: (v) => sci(v), onchange: on }));
  syncers.push(slider(host, { key: 'gain', obj: st.p, label: 'Lock gain', min: 0.02, max: 1.5, fmt: (v) => v.toFixed(2), onchange: on }));
}

function buildEnv() {
  const host = $('#envctl'); host.innerHTML = '';
  const on = () => { renderBudget(); renderRace(); };
  slider(host, { key: 'h', obj: st.env, label: 'Height above the geoid', min: -500, max: 9000, step: 1, fmt: (v) => `${Math.round(v)} m`, onchange: on });
  slider(host, { key: 'Troom', obj: st.env, label: 'Room temperature', min: 4, max: 400, step: 1, fmt: (v) => `${Math.round(v)} K (${Math.round(v - 273.15)} °C)`, onchange: on });
  slider(host, { key: 'Tatom', obj: st.env, label: 'Atom temperature', min: 1e-8, max: 500, log: true, fmt: (v) => (v < 1e-3 ? `${(v * 1e6).toPrecision(3)} µK` : v < 1 ? `${(v * 1e3).toPrecision(3)} mK` : `${v.toPrecision(3)} K`), onchange: on });
}

function buildCustom() {
  const f = [
    ['name', 'Name', 'text'], ['nu', 'Tick rate (Hz)', 'text'], ['bbr', 'Blackbody shift at 300 K (fractional)', 'number'],
    ['mass', 'Mass number', 'number'], ['life', 'Excited state lifetime (s)', 'number'],
  ];
  const kinds = Object.keys(KIND_DEFAULTS).map((k) => `<option value="${k}" ${k === custom.kind ? 'selected' : ''}>${k}</option>`).join('');
  $('#custom').innerHTML = `<h2>Custom atom</h2><div class="grid">${f.map(([k, l, t]) => `<label class="ctl"><span class="lab">${l}</span><input type="${t}" data-k="${k}" value="${esc(custom[k])}" ${t === 'number' ? 'step="any"' : ''}></label>`).join('')}
    <label class="ctl"><span class="lab">Kind (sets starting settings)</span><select data-k="kind">${kinds}</select></label></div><p class="warn" id="customwarn"></p>`;
  $$('#custom [data-k]').forEach((el) => el.addEventListener('change', () => {
    const k = el.dataset.k; let v = el.value;
    if (k === 'nu') { v = v.replace(/[\s,]/g, ''); if (!(Number(v) > 0)) { $('#customwarn').textContent = 'The tick rate has to be a positive number of hertz.'; return; } }
    if (['bbr', 'mass', 'life'].includes(k)) v = Number(v);
    custom[k] = v;
    if (k === 'kind') { custom.band = v === 'maser' || v === 'fountain' ? 'microwave' : 'optical'; Object.assign(st.p, KIND_DEFAULTS[v]); st.env.Tatom = ATOM_TEMP[v]; }
    custom.sym = (custom.name || 'X').slice(0, 3);
    $('#customwarn').textContent = '';
    resetLoop(); renderAll();
  }));
}

// ---------- charts ----------
function ctx(cv) {
  const r = window.devicePixelRatio || 1, w = cv.width, h = cv.height;
  if (!cv.dataset.w) { cv.dataset.w = w; cv.dataset.h = h; }
  const W = +cv.dataset.w, H = +cv.dataset.h;
  if (cv.width !== W * r) { cv.width = W * r; cv.height = H * r; }
  const c = cv.getContext('2d'); c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, W, H);
  c.font = '11px system-ui, sans-serif'; return { c, W, H };
}
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

function logAxes(c, box, xr, yr, xl, yl) {
  const [x0, x1] = xr.map(Math.log10), [y0, y1] = yr.map(Math.log10);
  const X = (v) => box.l + ((Math.log10(v) - x0) / (x1 - x0)) * (box.r - box.l);
  const Y = (v) => box.b - ((Math.log10(v) - y0) / (y1 - y0)) * (box.b - box.t);
  c.strokeStyle = 'rgba(255,255,255,.08)'; c.fillStyle = css('--dim'); c.lineWidth = 1;
  const ys = Math.max(1, Math.ceil((y1 - y0) / 7));
  for (let e = Math.ceil(y0); e <= y1; e += ys) { const y = Y(10 ** e); c.beginPath(); c.moveTo(box.l, y); c.lineTo(box.r, y); c.stroke(); c.fillText(`10${sup(e)}`, 2, y + 4); }
  const xs = Math.max(1, Math.ceil((x1 - x0) / 7));
  for (let e = Math.ceil(x0); e <= x1; e += xs) { const x = X(10 ** e); c.beginPath(); c.moveTo(x, box.t); c.lineTo(x, box.b); c.stroke(); c.fillText(`10${sup(e)}`, x - 8, box.b + 14); }
  c.fillText(xl, box.r - c.measureText(xl).width, box.b + 26); c.save(); c.translate(10, box.t + 4); c.fillText(yl, 26, 0); c.restore();
  return { X, Y };
}

function drawStability() {
  const { c, W, H } = ctx($('#stabcv'));
  const nu = nu0(st.atom), p = st.p;
  const s1 = sigmaTotal(nu, p, 1), q1 = sigmaQPN(nu, p.T, p.N, p.Tc, 1);
  const tau0 = 2 * p.Tc, taus = [tau0, 1e6];
  const top = Math.max(s1 / Math.sqrt(tau0) * 3, 1e-12), bot = Math.min(s1 / 1e3 / 3, st.atom.u || 1, 1e-17) ;
  const box = { l: 44, r: W - 10, t: 18, b: H - 30 };
  const { X, Y } = logAxes(c, box, taus, [Math.max(bot, 1e-21), top], 'averaging time τ (s)', 'σ(τ)');
  c.save(); c.beginPath(); c.rect(box.l, box.t, box.r - box.l, box.b - box.t); c.clip();
  const line = (f, col, dash) => { c.strokeStyle = col; c.setLineDash(dash || []); c.lineWidth = 2; c.beginPath(); for (let i = 0; i <= 60; i++) { const t = tau0 * (1e6 / tau0) ** (i / 60); const y = f(t); i ? c.lineTo(X(t), Y(y)) : c.moveTo(X(t), Y(y)); } c.stroke(); c.setLineDash([]); };
  line((t) => q1 / Math.sqrt(t), css('--dim'), [4, 4]);
  line((t) => s1 / Math.sqrt(t), css('--cyan'));
  if (st.atom.u > 0) { c.strokeStyle = css('--gold'); c.setLineDash([2, 4]); c.beginPath(); c.moveTo(box.l, Y(st.atom.u)); c.lineTo(box.r, Y(st.atom.u)); c.stroke(); c.setLineDash([]); c.fillStyle = css('--gold'); c.fillText('how well this tick rate is known', box.l + 6, Y(st.atom.u) - 4); }
  const ad = st.ys.length > 30 ? allan(st.ys, tau0) : [];
  c.fillStyle = css('--green'); for (const pt of ad) { c.beginPath(); c.arc(X(pt.tau), Y(pt.sigma), 3.5, 0, 7); c.fill(); }
  c.restore();
  c.fillStyle = css('--cyan'); c.fillText('formula', box.r - 170, box.t + 12); c.fillStyle = css('--dim'); c.fillText('atom counting only', box.r - 120, box.t + 12);
  c.fillStyle = css('--green'); c.fillText('● your run', box.r - 170, box.t + 26);
  const to = (target) => (s1 / target) ** 2;
  $('#stabnote').innerHTML = `σ(τ) ≈ 1/(2π·ν₀·T) · √(T<sub>c</sub>/(N·τ)) gives <b>${sci(q1)}</b> at 1 s from atom counting${p.lo ? `, <b>${sci(s1)}</b> with the oscillator noise added` : ''}. Averaging to 10⁻¹⁶ takes ${dur(to(1e-16))}; to 10⁻¹⁸ takes ${dur(to(1e-18))}. ${st.atom.band === 'microwave' ? "For scale, PTB's cesium fountains run at 2.5 to 7.2 × 10⁻¹⁴ at 1 s." : ''}`;
}

function drawFringe() {
  const { c, W, H } = ctx($('#fringecv'));
  const T = st.p.T, span = 1.6 / T, box = { l: 34, r: W - 10, t: 14, b: H - 30 };
  const X = (d) => box.l + ((d + span) / (2 * span)) * (box.r - box.l), Y = (P) => box.b - P * (box.b - box.t);
  c.strokeStyle = 'rgba(255,255,255,.1)'; c.fillStyle = css('--dim');
  for (const P of [0, 0.5, 1]) { c.beginPath(); c.moveTo(box.l, Y(P)); c.lineTo(box.r, Y(P)); c.stroke(); c.fillText(P, 8, Y(P) + 4); }
  const unit = span > 2000 ? ['kHz', 1e3] : span > 2 ? ['Hz', 1] : ['mHz', 1e-3];
  for (const k of [-1, -0.5, 0, 0.5, 1]) { const d = k / T; c.fillText(`${(d / unit[1]).toPrecision(2)}`, X(d) - 8, box.b + 14); }
  c.fillText(`detuning δ (${unit[0]})`, box.r - 90, box.b + 26);
  c.strokeStyle = css('--violet'); c.lineWidth = 2; c.beginPath();
  for (let i = 0; i <= 300; i++) { const d = -span + (2 * span * i) / 300; const y = Y(ramsey(d, T)); i ? c.lineTo(X(d), y) : c.moveTo(X(d), y); }
  c.stroke();
  const off = st.loop ? st.loop.lo : 0, dm = 1 / (4 * T);
  for (const [sgn, col] of [[1, css('--gold')], [-1, css('--cyan')]]) {
    const d = Math.max(-span, Math.min(span, off + sgn * dm));
    c.fillStyle = col; c.beginPath(); c.arc(X(d), Y(ramsey(d, T)), 5, 0, 7); c.fill();
  }
  c.fillStyle = css('--text'); c.fillText(`fringe width 1/(2T) = ${sci(1 / (2 * T), 3)} Hz`, box.l + 6, box.t + 10);
}

function drawTrace() {
  const { c, W, H } = ctx($('#tracecv'));
  const ys = st.ys.slice(-300), box = { l: 52, r: W - 8, t: 10, b: H - 18 };
  if (!ys.length) { c.fillStyle = css('--dim'); c.fillText('Press Run to start the loop.', box.l, H / 2); return; }
  const m = Math.max(...ys.map(Math.abs)) || 1e-20;
  const X = (i) => box.l + (i / Math.max(1, 299)) * (box.r - box.l), Y = (v) => (box.t + box.b) / 2 - (v / m) * (box.b - box.t) / 2;
  c.strokeStyle = 'rgba(255,255,255,.15)'; c.beginPath(); c.moveTo(box.l, Y(0)); c.lineTo(box.r, Y(0)); c.stroke();
  c.fillStyle = css('--dim'); c.fillText(`+${sci(m)}`, 2, box.t + 8); c.fillText(`−${sci(m)}`, 2, box.b);
  c.strokeStyle = css('--cyan'); c.lineWidth = 1.5; c.beginPath(); ys.forEach((v, i) => (i ? c.lineTo(X(i), Y(v)) : c.moveTo(X(i), Y(v)))); c.stroke();
}

const PHASES = [['Cool', 0.18], ['Pulse 1', 0.07], ['Free gap T', 0.38], ['Pulse 2', 0.07], ['Count', 0.15], ['Correct', 0.15]];
function drawLoop() {
  const { c, W, H } = ctx($('#loopcv'));
  const ph = st.phase % 1, half = Math.floor(st.phase % 2);
  let acc = 0, cur = 0;
  PHASES.forEach(([, w], i) => { if (ph >= acc) cur = i; acc += w; });
  acc = 0; const y0 = 10, hh = 26;
  PHASES.forEach(([n, w], i) => {
    const x = 8 + acc * (W - 16), ww = w * (W - 16); acc += w;
    c.fillStyle = i === cur ? css('--cyan') : 'rgba(255,255,255,.08)'; c.fillRect(x + 1, y0, ww - 2, hh);
    c.fillStyle = i === cur ? '#04212a' : css('--dim'); c.fillText(n, x + 5, y0 + 17);
  });
  c.fillStyle = css('--gold'); c.fillRect(8 + ph * (W - 16) - 1, y0 - 4, 2, hh + 8);
  // the atom cloud
  const n = Math.min(160, st.p.N), P = st.last ? (half ? st.last.pMinus : st.last.pPlus) : 0.5;
  const rnd = mulberry(Math.floor(st.phase) + 1);
  const spread = cur === 0 ? 1 - (ph / 0.18) * 0.7 : 0.3 + (cur >= 2 ? 0.05 * (cur - 1) : 0);
  for (let i = 0; i < n; i++) {
    const a = rnd() * 7, r = Math.sqrt(rnd()) * 48 * spread * (n === 1 ? 0 : 1);
    const flipped = rnd() < P, x = W * 0.28 + Math.cos(a) * r * 1.6, y = 118 + Math.sin(a) * r * 0.9;
    c.fillStyle = cur >= 4 ? (flipped ? css('--gold') : css('--blue')) : cur >= 1 ? 'rgba(167,139,250,.9)' : 'rgba(255,255,255,.75)';
    c.beginPath(); c.arc(x, y, n === 1 ? 7 : 2.4, 0, 7); c.fill();
  }
  c.fillStyle = css('--dim');
  const L = st.last;
  const lines = [
    `Probe ${half ? 'below' : 'above'} the line by 1/(4T) = ${sci(1 / (4 * st.p.T), 3)} Hz`,
    L ? `Flipped fraction: above ${(L.pPlus * 100).toFixed(1)}%, below ${(L.pMinus * 100).toFixed(1)}%` : 'Flipped fraction: —',
    L ? `Measured error: ${sci(L.err, 3)} Hz, steer by ${sci(-st.p.gain * L.err, 3)} Hz` : '',
    `Oscillator now off by ${sci(st.loop.lo / nu0(st.atom), 3)} (fractional)`,
    `Pairs of probes run: ${st.ys.length}`,
  ];
  lines.forEach((t, i) => c.fillText(t, W * 0.5, 64 + i * 18));
  c.fillStyle = css('--dim'); c.fillText(`${st.p.N > 160 ? `160 of ${sci(st.p.N, 2)} atoms drawn` : `${st.p.N} atom${st.p.N > 1 ? 's' : ''}`}  ● flipped  ● not flipped`, 10, H - 8);
  c.fillStyle = css('--gold'); c.fillText('●', 10 + c.measureText(`${st.p.N > 160 ? `160 of ${sci(st.p.N, 2)} atoms drawn` : `${st.p.N} atom${st.p.N > 1 ? 's' : ''}`}  `).width, H - 8);
}

// ---------- panels ----------
function renderAtomCard() {
  const a = st.atom, nu = nu0(a);
  $('#atomcard').innerHTML = `<div class="atomhead"><span class="sym">${esc(a.sym)}</span><h2 style="margin:0">${esc(a.name)}</h2>
    <span class="pill ${a.band === 'microwave' ? 'mw' : 'op'}">${a.band}, ${a.kind}</span></div>
    <div class="atomhead" style="margin-top:6px"><span class="nu" data-src title="${esc(srcTitle(a.src))}">${groupDigits(a.nu)} Hz</span></div>
    <div class="facts"><span>One tick lasts <b>${sci(1 / nu, 4)} s</b></span>
    <span>Tick rate known to <b>${a.u ? sci(a.u) : a.id === 'custom' ? 'your value' : 'exact'}</b></span>
    <span>Wavelength <b>${sci(C / nu, 3)} m</b></span><span>${esc(a.line)}</span></div>
    <p class="muted small" style="margin:4px 0 0">${esc(a.note)}</p>`;
}

function renderBudget() {
  const a = st.atom, s = shifts(a, st.env), nu = nu0(a);
  const rows = [
    ['Gravity, g·h/c²', s.gravity, `h = ${Math.round(st.env.h)} m`],
    ['Motion, −⟨v²⟩/(2c²)', s.motion, `atoms move about ${sci(Math.sqrt(v2(st.env.Tatom, a.mass)), 3)} m/s`],
    ['Heat (blackbody)', s.bbr, s.bbr == null ? 'not in my sources for this atom' : `room at ${Math.round(st.env.Troom)} K`],
  ];
  const len = (x) => (x ? Math.max(0, Math.min(1, (Math.log10(Math.abs(x)) + 20) / 11)) : 0);
  const bar = ([n, x, note]) => {
    const w = len(x) * 50, col = x == null ? 'transparent' : x >= 0 ? css('--gold') : css('--blue');
    const left = x >= 0 ? 50 : 50 - w;
    return `<div class="bar"><div>${n}<div class="muted small">${note}</div></div><div class="track"><div class="mid"></div><div class="fill" style="left:${left}%;width:${w}%;background:${col}"></div></div>
      <div class="num">${x == null ? 'unknown' : `${x >= 0 ? '+' : ''}${sci(x, 3)}`}<div class="muted">${x == null ? '' : `${sci(x * nu, 3)} Hz`}</div></div></div>`;
  };
  const csNote = a.id === 'cs133' ? `<p class="muted small">Cesium's heat coefficient is β = −1.70 × 10⁻¹⁴ from theory, with a small (T/300 K)² term. A fountain measurement once found −1.43 × 10⁻¹⁴; the two disagreed for years, which shows how hard this one shift is to pin down. <span data-src title="${esc(srcTitle('csbbrMeas'))}">source</span></p>` : '';
  $('#budget').innerHTML = `<div class="bars">${rows.map(bar).join('')}</div>
    <p>Total shift <span class="big">${s.total >= 0 ? '+' : ''}${sci(s.total, 3)}</span> <span class="muted">(${sci(s.total * nu, 3)} Hz)</span>.
    Left uncorrected, this clock gains or loses 1 second every <b>${dur(timeToOneSecond(s.total))}</b>.</p>
    <p class="muted small">Bars use a log scale from 10⁻²⁰ to 10⁻⁹; right of centre is a faster tick, left is slower. Blackbody values are at 300 K from Safronova et al., scaled by (T/300 K)⁴. Raise the clock 1 m and gravity adds 1.09 × 10⁻¹⁶.</p>${csNote}`;
}

function renderRace() {
  const opts = [...ATOMS, custom].map((a) => `<option value="${a.id}" ${a.id === st.raceB ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  if (!$('#raceB')) {
    $('#racectl').innerHTML = `<label class="ctl"><span class="lab">Clock A</span><span id="raceA"></span></label>
      <label class="ctl"><span class="lab">Clock B atom</span><select id="raceB"></select></label><div id="hBslot"></div>`;
    $('#raceB').addEventListener('change', (e) => { st.raceB = e.target.value; renderRace(); });
    slider($('#hBslot'), { key: 'hB', obj: st, label: 'Clock B height above clock A', min: -100, max: 1000, step: 0.01, fmt: (v) => `${v.toFixed(2)} m`, onchange: renderRace });
  }
  $('#raceB').innerHTML = opts;
  const A = st.atom, B = st.raceB === 'custom' ? custom : ATOMS.find((a) => a.id === st.raceB);
  $('#raceA').textContent = `${A.name} at ${Math.round(st.env.h)} m (the Shifts tab)`;
  const envB = { ...st.env, h: st.env.h + st.hB, Tatom: ATOM_TEMP[B.kind] };
  const sA = shifts(A, st.env), sB = shifts(B, envB), dy = sA.total - sB.total;
  const pB = { ...KIND_DEFAULTS[B.kind] };
  const sigA = sigmaTotal(nu0(A), st.p, 1), sigB = sigmaTotal(nu0(B), pB, 1), sig = Math.hypot(sigA, sigB);
  const grav = shiftGravity(st.hB);
  $('#raceout').innerHTML = `<p>Uncorrected, A runs ${dy >= 0 ? 'faster' : 'slower'} than B by <b>${sci(Math.abs(dy), 3)}</b>, so they are <b>1 second apart after ${dur(timeToOneSecond(dy))}</b>.</p>
    <p>Height alone: B sits ${st.hB.toFixed(2)} m higher, so gravity makes B tick faster by ${sci(Math.abs(grav), 3)}. That alone puts them 1 s apart after ${dur(timeToOneSecond(grav))}.</p>
    <p>Once both are corrected for known shifts, only random noise remains: about ${sci(sig, 2)} at 1 s together, which builds up 1 s of error after ${dur(randomTimeToOneSecond(sig))}.</p>`;
  const { c, W, H } = ctx($('#racecv'));
  const box = { l: 44, r: W - 10, t: 14, b: H - 30 };
  const { X, Y } = logAxes(c, box, [1, AGE * 10], [1e-15, 1e8], 'time elapsed (s)', 'time apart (s)');
  c.save(); c.beginPath(); c.rect(box.l, box.t, box.r - box.l, box.b - box.t); c.clip();
  const plot = (f, col) => { c.strokeStyle = col; c.lineWidth = 2; c.beginPath(); for (let i = 0; i <= 80; i++) { const t = (AGE * 10) ** (i / 80); const v = Math.max(1e-16, f(t)); i ? c.lineTo(X(t), Y(v)) : c.moveTo(X(t), Y(v)); } c.stroke(); };
  plot((t) => Math.abs(dy) * t, css('--gold')); plot((t) => sig * Math.sqrt(t), css('--green'));
  c.strokeStyle = 'rgba(239,107,91,.8)'; c.setLineDash([4, 4]); c.beginPath(); c.moveTo(box.l, Y(1)); c.lineTo(box.r, Y(1)); c.stroke(); c.setLineDash([]);
  for (const [lab, t] of [['1 day', 86400], ['1 year', YEAR], ['age of the universe', AGE]]) { c.strokeStyle = 'rgba(255,255,255,.2)'; c.beginPath(); c.moveTo(X(t), box.t); c.lineTo(X(t), box.b); c.stroke(); c.fillStyle = css('--dim'); c.fillText(lab, X(t) + 3, box.t + 10); }
  c.restore();
  c.fillStyle = css('--gold'); c.fillText('uncorrected shifts', box.l + 8, box.b - 26); c.fillStyle = css('--green'); c.fillText('random noise only', box.l + 8, box.b - 12); c.fillStyle = css('--red'); c.fillText('1 second', box.r - 60, Y(1) - 4);
}

function renderTheory() {
  const a = st.atom, out = $('#theoryout');
  const step = (label, v, meas, cls = '') => `<div class="stepbox ${cls}"><span>${label}</span><span class="v">${groupDigits(v.toFixed(3))} MHz</span>${meas ? `<span class="off">${meas}</span>` : ''}</div>`;
  const rel = (v, m) => { const d = (v - m) / m; const ppm = d * 1e6; return Math.abs(ppm) < 1000 ? `${ppm >= 0 ? '+' : ''}${ppm.toFixed(1)} parts per million from measured` : `${d >= 0 ? '+' : ''}${(d * 100).toFixed(2)}% from measured`; };
  if (a.id === 'h') {
    const t = hydrogenTheory(), m = nu0(a);
    out.innerHTML = `<h2>Theory vs real: hydrogen</h2>
      <p class="small">Hydrogen is one electron around one proton, so its tick can be calculated almost from scratch. Each step adds more physics.</p>
      <div class="formula">ν_F = (16/3) · α² · R∞c · (μ_p/μ_N) · (m_e/m_p) · (1 + m_e/m_p)⁻³</div>
      <div class="steps">${step('1. Fermi formula (magnets of electron and proton touching)', t.fermi / 1e6, rel(t.fermi, m))}
      ${step('2. Add the electron\'s extra magnetism, × (1 + a_e)', t.withAe / 1e6, rel(t.withAe, m))}
      <div class="stepbox"><span>3. Full QED, recoil and the proton's size</span><span class="v">≈ 4 ppm</span><span class="off">The best published calculation stops about 4 parts per million from measured. The proton's inner structure (its charge and magnetism spread, and how it stretches) isn't known well enough to go further. <span data-src title="${esc(srcTitle('hmaser'))}">source</span></span></div>
      ${step('Measured (hydrogen masers)', m / 1e6, `known to ${sci(a.u)}`, 'real')}</div>
      <p class="muted small">Constants are CODATA 2018. Even the best theory here is about a million times rougher than a hydrogen maser and ten billion times rougher than an optical clock.</p>`;
  } else if (ALKALI[a.id]) {
    const k = ALKALI[a.id], r = fermiSegre(k), m = nu0(a);
    out.innerHTML = `<h2>Theory vs real: ${esc(a.name)}</h2>
      <p class="small">${a.name} has ${k.Z} electrons, so there is no exact formula. The textbook Fermi–Segrè formula treats the outer electron like hydrogen's, with an effective quantum number taken from the measured ionization energy and a relativistic boost for a heavy nucleus.</p>
      <div class="formula">A = (8/3) α² R∞c · (μ_I/I)(m_e/m_p) · Z/n*³ · F_rel ;  splitting = A·(I + ½) ;  n* = √(R∞ / E_ion)</div>
      <div class="facts"><span>Z = <b>${k.Z}</b></span><span>E_ion = <b data-src title="${esc(srcTitle(k.src[0]))}">${k.ionCm} cm⁻¹</b></span><span>n* = <b>${r.nstar.toFixed(4)}</b></span><span>F_rel = <b>${r.rel.toFixed(3)}</b></span><span>μ_I = <b data-src title="${esc(srcTitle(k.src[k.src.length - 1]))}">${k.muI} μ_N</b></span><span>I = <b>${k.I}</b></span></div>
      <div class="steps">${step('Fermi–Segrè estimate', r.split / 1e6, rel(r.split, m))}
      ${a.id === 'cs133' ? `<div class="stepbox"><span>Large many-body calculation (all-order, 1999)</span><span class="v">≈ 0.9% low</span><span class="off">The hyperfine constant came out 2278.5 MHz against 2298.2 MHz measured. <span data-src title="${esc(srcTitle('manybody'))}">source</span></span></div>` : `<div class="stepbox"><span>Large many-body calculation (all-order, 1999)</span><span class="v">≈ 0.08% low</span><span class="off">The hyperfine constant came out 1011.1 MHz against 1011.9 MHz measured. <span data-src title="${esc(srcTitle('manybody'))}">source</span></span></div>`}
      ${step('Measured', m / 1e6, a.u ? `known to ${sci(a.u)}` : 'exact, because it defines the second', 'real')}</div>
      <p class="muted small">This simple version leaves out the small (1 − dσ/dn) correction, so part of how close it lands is luck.</p>`;
  } else if (a.id === 'custom') {
    out.innerHTML = `<h2>Theory vs real: custom atom</h2><p class="small">A typed-in atom has no structure behind it, so there is nothing to calculate. Every formula on the other tabs still runs on your tick rate.</p>`;
  } else {
    out.innerHTML = `<h2>Theory vs real: ${esc(a.name)}</h2><p class="small">There is no short formula for this optical tick. It comes from how several electrons share energy in a heavy atom, and even large computer calculations of such energies are far rougher than the clock. The simulator shows the measured value only.</p>
      <div class="steps">${step('Measured', nu0(a) / 1e6, `known to ${sci(a.u)}`, 'real')}</div><p class="muted small">Pick hydrogen, rubidium or cesium to watch the calculation work step by step.</p>`;
  }
  drawGap();
}

function drawGap() {
  const { c, W, H } = ctx($('#gapcv'));
  const box = { l: 20, r: W - 20, t: 30, b: H - 40 };
  const x0 = -0.5, x1 = -19.5;
  const X = (v) => box.l + ((Math.log10(v) - x0) / (x1 - x0)) * (box.r - box.l);
  c.strokeStyle = 'rgba(255,255,255,.25)'; c.beginPath(); c.moveTo(box.l, box.b); c.lineTo(box.r, box.b); c.stroke();
  c.fillStyle = css('--dim');
  for (let e = -1; e >= -19; e -= 2) { c.fillText(`10${sup(e)}`, X(10 ** e) - 10, box.b + 16); c.beginPath(); c.moveTo(X(10 ** e), box.b - 4); c.lineTo(X(10 ** e), box.b + 4); c.stroke(); }
  c.fillText('rougher', box.l, box.b + 32); c.fillText('more precise', box.r - 70, box.b + 32);
  const rows = box.b - box.t - 10;
  LIMITS.forEach((L, i) => {
    const x = X(L.value), y = box.t + (i % 4) * (rows / 4);
    c.strokeStyle = 'rgba(255,255,255,.15)'; c.beginPath(); c.moveTo(x, y + 6); c.lineTo(x, box.b); c.stroke();
    c.fillStyle = L.kind === 'theory' ? css('--violet') : css('--green'); c.beginPath(); c.arc(x, y + 6, 5, 0, 7); c.fill();
    const t = `${L.label} (${sci(L.value, 2)})`, w = c.measureText(t).width;
    c.fillStyle = css('--text'); c.fillText(t, Math.min(Math.max(box.l, x - w / 2), box.r - w), y);
  });
  c.fillStyle = css('--violet'); c.fillText('● theory', box.l, 14); c.fillStyle = css('--green'); c.fillText('● clocks', box.l + 70, 14);
}

function renderSources() {
  $('#sourcelist').innerHTML = `<h2>Where every number comes from</h2><table class="src">${Object.entries(SOURCES).map(([, s]) => `<tr><td>${esc(s.label)}</td><td>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a>` : ''}</td></tr>`).join('')}</table>
    <p class="muted small">Hover any dotted number to see its source. Nothing on this page is sent anywhere; it all runs in your browser.</p>`;
}

function renderStatic() { drawFringe(); drawStability(); drawLoop(); drawTrace();
  const w = st.atom.id === 'custom' && custom.life && st.p.T > custom.life;
  $('#loopnote').innerHTML = (w ? `<span class="warn">The gap T is longer than the excited state lives (${custom.life} s), so most atoms would decay before the second probe. Real clocks keep T well below the lifetime.</span> ` : '') +
    'Each cycle cools the atoms, probes them twice with a gap T, counts how many flipped, and nudges the oscillator. Probing just above and just below the line and comparing the counts tells the loop which way to steer.';
}
function renderAll() { renderAtomCard(); buildParams(); renderStatic(); renderBudget(); renderRace(); renderTheory(); }

// ---------- loop ----------
let lastT = 0, frame = 0;
function tick(t) {
  const dt = Math.min(0.1, (t - lastT) / 1000 || 0); lastT = t;
  if (st.running) {
    const speed = +$('#speed').value;
    const before = Math.floor(st.phase / 2);
    st.phase += dt * (speed / 10);
    const steps = Math.min(4000, Math.floor(st.phase / 2) - before);
    for (let i = 0; i < steps; i++) advance();
    drawLoop();
    if (++frame % 6 === 0) { drawFringe(); drawTrace(); }
    if (frame % 30 === 0) drawStability();
  }
  requestAnimationFrame(tick);
}
function advance() {
  st.last = lockStep(st.loop, st.p, nu0(st.atom), st.rand);
  st.ys.push(st.last.y); if (st.ys.length > 20000) st.ys.splice(0, st.ys.length - 20000);
}

// ---------- start ----------
function init() {
  const groups = { microwave: [], optical: [] };
  ATOMS.forEach((a) => groups[a.band].push(`<option value="${a.id}">${esc(a.sym)} ${esc(a.name)}</option>`));
  $('#atompick').innerHTML = `<optgroup label="Microwave clocks">${groups.microwave.join('')}</optgroup><optgroup label="Optical clocks">${groups.optical.join('')}</optgroup><optgroup label="Your own"><option value="custom">Custom atom</option></optgroup>`;
  $('#atompick').value = 'cs133';
  $('#atompick').addEventListener('change', (e) => selectAtom(e.target.value));
  $$('#tabs button').forEach((b) => b.addEventListener('click', () => {
    $$('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
    $$('.tab').forEach((x) => x.classList.toggle('hidden', x.dataset.tab !== b.dataset.tab));
    if (b.dataset.tab === 'clock') renderStatic(); if (b.dataset.tab === 'race') renderRace(); if (b.dataset.tab === 'theory') renderTheory();
  }));
  $('#play').addEventListener('click', () => { st.running = !st.running; $('#play').textContent = st.running ? '❚❚ Pause' : '▶ Run'; });
  $('#step').addEventListener('click', () => { st.phase = Math.floor(st.phase / 2) * 2 + 2; advance(); renderStatic(); });
  $('#restart').addEventListener('click', () => { resetLoop(); renderStatic(); });
  buildEnv(); buildCustom(); renderSources(); resetLoop(); renderAll();
  window.addEventListener('resize', () => renderStatic());
  requestAnimationFrame(tick);
}
init();
