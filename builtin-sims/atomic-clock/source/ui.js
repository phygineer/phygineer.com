// Atomic Clock Lab: build a fountain clock in five stages (cool, toss, tune, lock, race) on top of engine.js.
// The fountain on the left is drawn to scale from the same numbers the readouts use.

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const N0 = 1e6; // atoms loaded per toss (example setting)
const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
const sci = (x, d = 1) => {
  if (!isFinite(x)) return '∞';
  if (x === 0) return '0';
  const e = Math.floor(Math.log10(Math.abs(x)));
  if (e >= -2 && e <= 3) return x.toFixed(Math.max(0, d + 1 - e - 1 + (e < 0 ? 1 : 0)));
  const m = x / 10 ** e;
  return `${m.toFixed(d)} × 10${String(e).replace(/./g, (ch) => SUP[ch])}`;
};
const fmtK = (T) => (T >= 1 ? `${T.toFixed(T >= 100 ? 0 : 1)} K` : T >= 1e-3 ? `${(T * 1e3).toFixed(1)} mK` : T >= 1e-6 ? `${(T * 1e6).toFixed(T < 1e-5 ? 1 : 0)} µK` : `${(T * 1e9).toFixed(0)} nK`);
const YEAR = 3.15576e7;
function fmtDur(s) {
  const a = Math.abs(s);
  if (!isFinite(a)) return 'never';
  if (a < 1e-9) return `${(a * 1e12).toFixed(a < 1e-11 ? 2 : 0)} ps`;
  if (a < 1e-6) return `${(a * 1e9).toFixed(a < 1e-8 ? 1 : 0)} ns`;
  if (a < 1e-3) return `${(a * 1e6).toFixed(a < 1e-5 ? 1 : 0)} µs`;
  if (a < 1) return `${(a * 1e3).toFixed(a < 1e-2 ? 1 : 0)} ms`;
  if (a < 60) return `${a.toFixed(a < 10 ? 2 : 1)} s`;
  if (a < 3600) return `${(a / 60).toFixed(1)} min`;
  if (a < 86400) return `${(a / 3600).toFixed(1)} h`;
  if (a < YEAR) return `${(a / 86400).toFixed(1)} days`;
  if (a < 1e3 * YEAR) return `${(a / YEAR).toFixed(1)} years`;
  if (a < 1e6 * YEAR) return `${(a / YEAR / 1e3).toFixed(1)} thousand years`;
  if (a < 1e9 * YEAR) return `${(a / YEAR / 1e6).toFixed(1)} million years`;
  if (a < 1e3 * 1e9 * YEAR) return `${(a / YEAR / 1e9).toFixed(1)} billion years`;
  return `${sci(a / YEAR)} years`;
}
const fmtHz = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(Math.abs(x) < 10 ? 3 : 2)} Hz`;
const spaced = (n) => n.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
let rand = mulberry(Date.now() % 1e9);
const g = () => gauss(rand);

const STAGES = [
  { id: 'cool', n: 1, name: 'Cool', title: 'Cool the atoms' },
  { id: 'toss', n: 2, name: 'Toss', title: 'Toss them up the fountain' },
  { id: 'tune', n: 3, name: 'Tune', title: 'Find the atoms’ tick' },
  { id: 'lock', n: 4, name: 'Lock', title: 'Lock the clock' },
  { id: 'race', n: 5, name: 'Race', title: 'Race through time' },
];
const BADGES = {
  space: ['🌌', 'Colder than deep space'],
  doppler: ['❄️', 'Below the Doppler limit'],
  micro: ['🧊', 'A few microkelvin'],
  hang: ['🪂', 'Half a second of free fall'],
  fringe: ['🎯', 'Found the central fringe'],
  lock: ['🔒', 'Locked to the atoms'],
  e15: ['💎', 'The 10⁻¹⁵ club'],
  million: ['⏳', 'One second in a million years'],
  everest: ['🏔️', 'A clock on Everest'],
};

const A = {
  atom: 'cs133', stage: 0, open: 0, badges: new Set(),
  T: 300, lasers: false, molasses: false,
  v0: 4.2,
  delta: 0, knob: 0, fine: false, points: [], zoom: 'wide', found: false, scanning: false,
  lock: null,
  race: null,
};
const atom = () => ATOMS.find((a) => a.id === A.atom);
const nu = () => nu0(atom());
const mass = () => atom().mass;
const TD = () => dopplerLimit(FOUNTAIN[A.atom].gamma);
const Tfloor = () => (A.atom === 'cs133' ? 2.0e-6 : 3.0e-6);
const shot = () => toss(A.v0, A.T, mass());
const nDet = () => Math.max(1, Math.round(N0 * shot().kept));
const sigma1 = () => {
  const s = shot();
  return s.T > 0 && s.kept > 0 ? sigmaQPN(nu(), s.T, nDet(), s.cycle, 1) : Infinity;
};

function newDelta() {
  A.delta = (Math.random() < 0.5 ? -1 : 1) * (25 + Math.random() * 110);
  A.knob = 0;
  A.points = [];
  A.found = false;
}

// ---------- badges and toasts ----------
function award(id) {
  if (A.badges.has(id)) return;
  A.badges.add(id);
  toast(`${BADGES[id][0]} ${BADGES[id][1]}`, true);
  renderBadges();
}
function renderBadges() {
  $('#badges').innerHTML = Object.entries(BADGES).map(([id, [ic, label]]) => `<span class="badge${A.badges.has(id) ? ' got' : ''}" title="${label}">${ic}<b>${label}</b></span>`).join('');
}
let toastT = 0;
function toast(msg, gold) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('gold', !!gold);
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------- canvases ----------
function fit(cv) {
  const r = cv.getBoundingClientRect();
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = Math.max(1, Math.round(r.width));
  const h = Math.max(1, Math.round(r.height));
  if (cv.width !== w * dpr || cv.height !== h * dpr) {
    cv.width = w * dpr;
    cv.height = h * dpr;
  }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

// ---------- the fountain ----------
const P = Array.from({ length: 260 }, () => ({ x: g() * 0.01, y: g() * 0.01, vx: 0, vy: 0, flip: false, lost: false, miss: false }));
const F = { flying: false, t: 0, v0: 0, tUp: 0, tDown: 0, tDet: 0, tTop: Infinity, pulse: 0, det: 0, Pm: 0, onDone: null, flipped: false, detected: false };

function launch(onDone, Pm = null) {
  if (F.flying) return false;
  const s = shot();
  if (A.T > 1e-3) {
    toast('Too hot to toss: these atoms would fly straight into the walls. Cool them first.');
    return false;
  }
  const v0 = A.v0;
  const sv = Math.sqrt((KB * A.T) / (mass() * AMU));
  for (const p of P) {
    p.vx = g() * sv;
    p.vy = v0 + g() * sv;
    p.x = clamp(p.x, -FOUNTAIN.cloud * 2, FOUNTAIN.cloud * 2);
    p.y = clamp(p.y, -FOUNTAIN.cloud * 2, FOUNTAIN.cloud * 2);
    p.flip = false;
    p.lost = false;
    p.miss = false;
  }
  const disc = v0 * v0 - 2 * G0 * FOUNTAIN.cavity;
  Object.assign(F, {
    flying: true, t: 0, v0, pulse: 0, det: 0, flipped: false, detected: false, onDone, Pm,
    tUp: disc > 0 ? (v0 - Math.sqrt(disc)) / G0 : Infinity,
    tDown: disc > 0 ? (v0 + Math.sqrt(disc)) / G0 : Infinity,
    tDet: (v0 + Math.sqrt(v0 * v0 - 2 * G0 * 0.12)) / G0,
    tTop: s.hitsTop ? (v0 - Math.sqrt(v0 * v0 - 2 * G0 * FOUNTAIN.top)) / G0 : Infinity,
  });
  return true;
}

function stepFountain(dt) {
  const T = A.T;
  if (!F.flying) {
    // trapped cloud: an Ornstein–Uhlenbeck jiggle whose size grows with temperature
    const s = Math.min(0.055, 0.0016 + 0.002 * Math.sqrt(T / 2e-6));
    const k = A.lasers ? 7 : 3;
    for (const p of P) {
      p.x += -p.x * k * dt + s * Math.sqrt(2 * k * dt) * g();
      p.y += -p.y * k * dt + s * Math.sqrt(2 * k * dt) * g();
    }
    return;
  }
  F.t += dt;
  for (const p of P) {
    if (p.lost) continue;
    p.vy -= G0 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.y > FOUNTAIN.top) {
      p.y = FOUNTAIN.top;
      p.lost = true;
    }
    if (Math.abs(p.x) > 0.034 && p.y > 0.06) p.lost = true; // hit the tube wall
  }
  if (F.t >= F.tUp && F.t - dt < F.tUp) F.pulse = 1;
  if (F.t >= F.tDown && F.t - dt < F.tDown) {
    F.pulse = 1;
    if (F.Pm != null) for (const p of P) p.flip = Math.random() < F.Pm;
    F.flipped = true;
  }
  if (F.t >= F.tDet && !F.detected) {
    F.detected = true;
    F.det = 1;
    for (const p of P) if (Math.abs(p.x) > FOUNTAIN.aperture) p.miss = true;
    if (F.onDone && F.tTop === Infinity) F.onDone();
  }
  if (F.t >= F.tTop && F.t - dt < F.tTop) toast('The atoms hit the top of the tube! Lower the launch speed.');
  if (F.t > F.tDet + 0.35 || (F.tTop < Infinity && F.t > F.tTop + 0.4)) {
    F.flying = false;
    for (const p of P) {
      p.x = g() * FOUNTAIN.cloud;
      p.y = g() * FOUNTAIN.cloud;
      p.flip = p.lost = p.miss = false;
    }
    if (F.tTop < Infinity && F.onDone) F.onDone(true);
  }
  F.pulse = Math.max(0, F.pulse - dt * 4);
  F.det = Math.max(0, F.det - dt * 3);
}

function drawRig() {
  const { ctx, w, h } = fit($('#rig'));
  const yMin = -0.14;
  const yMax = 1.24;
  const sc = Math.min((h - 20) / (yMax - yMin), (w - 40) / 0.42);
  const cx = w / 2 + 10;
  const X = (x) => cx + x * sc;
  const Y = (y) => h - 10 - (y - yMin) * sc;
  ctx.clearRect(0, 0, w, h);
  const st = STAGES[A.stage].id;

  // ruler
  ctx.font = '10px ui-monospace, monospace';
  ctx.fillStyle = 'rgba(160,175,195,0.55)';
  ctx.strokeStyle = 'rgba(160,175,195,0.18)';
  for (let m = 0; m <= 1.2; m += 0.25) {
    ctx.beginPath();
    ctx.moveTo(X(-0.17), Y(m));
    ctx.lineTo(X(-0.14), Y(m));
    ctx.stroke();
    ctx.fillText(`${m.toFixed(2)} m`, X(-0.17) - 2 - ctx.measureText(`${m.toFixed(2)} m`).width, Y(m) + 3);
  }
  // flight tube
  const tg = ctx.createLinearGradient(X(-0.035), 0, X(0.035), 0);
  tg.addColorStop(0, 'rgba(120,170,255,0.10)');
  tg.addColorStop(0.5, 'rgba(120,170,255,0.03)');
  tg.addColorStop(1, 'rgba(120,170,255,0.10)');
  ctx.fillStyle = tg;
  ctx.fillRect(X(-0.035), Y(FOUNTAIN.top), 0.07 * sc, (FOUNTAIN.top - 0.05) * sc);
  ctx.strokeStyle = 'rgba(140,180,255,0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(X(-0.035), Y(FOUNTAIN.top), 0.07 * sc, (FOUNTAIN.top - 0.05) * sc);
  // magnetic shield rings
  ctx.strokeStyle = 'rgba(140,180,255,0.12)';
  for (let y = 0.4; y < FOUNTAIN.top; y += 0.1) {
    ctx.beginPath();
    ctx.moveTo(X(-0.045), Y(y));
    ctx.lineTo(X(0.045), Y(y));
    ctx.stroke();
  }
  // trap chamber and the six cooling beams
  ctx.beginPath();
  ctx.arc(X(0), Y(0), 0.07 * sc, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(30,40,60,0.6)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(160,180,210,0.4)';
  ctx.stroke();
  if (A.lasers && !F.flying) {
    const flick = 0.55 + 0.15 * Math.sin(performance.now() / 90);
    for (const ang of [0, Math.PI / 4, -Math.PI / 4]) {
      const dx = Math.cos(ang) * 0.13;
      const dy = Math.sin(ang) * 0.13;
      const lg = ctx.createLinearGradient(X(-dx), Y(-dy), X(dx), Y(dy));
      const col = A.molasses ? '255,120,200' : '255,70,70';
      lg.addColorStop(0, `rgba(${col},0)`);
      lg.addColorStop(0.5, `rgba(${col},${flick})`);
      lg.addColorStop(1, `rgba(${col},0)`);
      ctx.strokeStyle = lg;
      ctx.lineWidth = Math.max(3, 0.012 * sc);
      ctx.beginPath();
      ctx.moveTo(X(-dx), Y(-dy));
      ctx.lineTo(X(dx), Y(dy));
      ctx.stroke();
    }
  }
  // detection beam
  ctx.strokeStyle = `rgba(80,230,255,${0.25 + F.det * 0.7})`;
  ctx.lineWidth = 2 + F.det * 4;
  ctx.beginPath();
  ctx.moveTo(X(-0.1), Y(0.12));
  ctx.lineTo(X(0.1), Y(0.12));
  ctx.stroke();
  ctx.fillStyle = 'rgba(80,230,255,0.7)';
  ctx.fillText('detect', X(0.105), Y(0.12) + 3);
  // microwave cavity
  const cg = ctx.createLinearGradient(X(-0.06), 0, X(0.06), 0);
  cg.addColorStop(0, '#7a4a22');
  cg.addColorStop(0.5, '#d8935a');
  cg.addColorStop(1, '#7a4a22');
  ctx.fillStyle = cg;
  ctx.fillRect(X(-0.06), Y(FOUNTAIN.cavity + 0.025), 0.12 * sc, 0.05 * sc);
  ctx.fillStyle = '#0b0f17';
  ctx.fillRect(X(-0.02), Y(FOUNTAIN.cavity + 0.025), 0.04 * sc, 0.05 * sc);
  if (F.pulse > 0) {
    ctx.fillStyle = `rgba(190,120,255,${F.pulse * 0.6})`;
    ctx.fillRect(X(-0.09), Y(FOUNTAIN.cavity + 0.04), 0.18 * sc, 0.08 * sc);
  }
  ctx.fillStyle = 'rgba(230,180,140,0.85)';
  ctx.fillText('microwave cavity', X(0.065), Y(FOUNTAIN.cavity) + 3);
  // apex marker and the Ramsey time
  if (st !== 'cool' && A.T <= 1e-3) {
    const s = shot();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = s.hitsTop ? 'rgba(255,90,90,0.8)' : 'rgba(255,214,92,0.6)';
    ctx.beginPath();
    ctx.moveTo(X(-0.08), Y(Math.min(s.apex, yMax - 0.02)));
    ctx.lineTo(X(0.08), Y(Math.min(s.apex, yMax - 0.02)));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = s.hitsTop ? '#ff6b6b' : '#ffd65c';
    ctx.fillText(s.hitsTop ? 'hits the top!' : `apex ${s.apex.toFixed(2)} m`, X(0.085), Y(Math.min(s.apex, yMax - 0.02)) + 3);
    if (s.T > 0 && !s.hitsTop) {
      ctx.strokeStyle = 'rgba(190,120,255,0.6)';
      ctx.beginPath();
      ctx.moveTo(X(-0.11), Y(FOUNTAIN.cavity));
      ctx.lineTo(X(-0.11), Y(s.apex));
      ctx.stroke();
      ctx.save();
      ctx.translate(X(-0.12), Y((FOUNTAIN.cavity + s.apex) / 2));
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = 'rgba(210,160,255,0.9)';
      ctx.textAlign = 'center';
      ctx.fillText(`T = ${s.T.toFixed(2)} s above the cavity`, 0, 0);
      ctx.restore();
    }
  }
  // atoms
  ctx.globalCompositeOperation = 'lighter';
  const r = Math.max(1.4, Math.min(2.4, sc * 0.003));
  for (const p of P) {
    if (p.y < yMin || p.y > yMax) continue;
    ctx.fillStyle = p.lost ? 'rgba(120,130,150,0.25)' : p.miss ? 'rgba(130,140,160,0.35)' : p.flip ? 'rgba(255,181,71,0.95)' : 'rgba(94,231,255,0.9)';
    ctx.beginPath();
    ctx.arc(X(p.x), Y(p.y), r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  // temperature glow in the trap
  if (!F.flying) {
    const hot = clamp(Math.log10(A.T / 1e-6) / Math.log10(3e8), 0, 1);
    ctx.fillStyle = `rgba(${Math.round(255 * hot)},${Math.round(120 + 80 * (1 - hot))},${Math.round(255 * (1 - hot))},0.08)`;
    ctx.beginPath();
    ctx.arc(X(0), Y(0), 0.065 * sc, 0, Math.PI * 2);
    ctx.fill();
  }
}

function renderHud() {
  const st = STAGES[A.stage].id;
  const s = shot();
  const rows = [['Atoms', fmtK(A.T)]];
  if (st !== 'cool') rows.push(['Launch', `${A.v0.toFixed(2)} m/s`], ['Ramsey T', s.hitsTop ? '—' : `${s.T.toFixed(3)} s`], ['Back in the beam', `${(100 * s.kept).toFixed(1)}%`]);
  else rows.push(['Speed', `${Math.sqrt(v2(A.T, mass())).toPrecision(2)} m/s`]);
  $('#hud').innerHTML = rows.map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('') + '<div class="legend"><i class="c"></i>F=3 <i class="o"></i>flipped F=4</div>';
  $('#rig-dot').className = `dot ${A.lasers || F.flying || (A.lock && A.lock.on) ? 'live' : ''}`;
}

// ---------- stage panels ----------
function stepsBar() {
  $('#steps').innerHTML = STAGES.map((s, i) => `<button type="button" data-stage="${i}" class="${i === A.stage ? 'on' : ''}${i < A.open ? ' done' : ''}" ${i > A.open ? 'disabled' : ''}><i>${i < A.open ? '✓' : s.n}</i><span>${s.name}</span></button>`).join('');
}
function goStage(i) {
  A.stage = i;
  A.open = Math.max(A.open, i);
  if (STAGES[i].id === 'lock' && !A.lock) startLock();
  if (STAGES[i].id === 'race' && !A.race) startRace();
  stepsBar();
  renderCtrl();
}
function next(label = 'Next') {
  const i = A.stage + 1;
  return i < STAGES.length ? `<button type="button" class="next" data-go="${i}">${label}: ${STAGES[i].title} →</button>` : '';
}
const hdr = (k) => `<div class="stage-h"><small>Stage ${STAGES[A.stage].n} of 5</small><h2>${STAGES[A.stage].title}</h2><p>${k}</p></div>`;

function renderCtrl() {
  const id = STAGES[A.stage].id;
  $('#rig-title').textContent = id === 'race' ? 'Your clock' : 'Fountain';
  const c = $('#ctrl');
  if (id === 'cool') {
    const td = TD();
    c.innerHTML = `${hdr(`A cesium atom at room temperature moves at about 240 m/s. A clock can’t listen to something that fast, so first you stop it with light. Six laser beams, tuned just below the atoms’ colour, push back on any atom that moves toward them.`)}
      <div class="big-read"><small>Temperature of the cloud</small><b id="tread">${fmtK(A.T)}</b><div class="thermo"><span id="tbar"></span><i style="left:${tpos(td)}%" title="Doppler limit"></i><i style="left:${tpos(2.7)}%" title="Deep space"></i></div><div class="thermo-l"><span>300 K</span><span>space 2.7 K</span><span>Doppler ${fmtK(td)}</span><span>1 µK</span></div></div>
      <div class="toggles">
        <button type="button" class="tog${A.lasers ? ' on' : ''}" data-tog="lasers"><i></i><span><b>Cooling lasers</b><small>Doppler cooling: stops at ħΓ/2k<sub>B</sub> = ${fmtK(td)}</small></span></button>
        <button type="button" class="tog${A.molasses ? ' on' : ''}" data-tog="molasses" ${A.lasers ? '' : 'disabled'}><i></i><span><b>Optical molasses</b><small>Polarisation-gradient cooling gets below the Doppler limit</small></span></button>
      </div>
      <button type="button" class="ghost small" data-act="warm">Let them warm up</button>
      <div class="facts" id="cool-facts"></div>
      ${A.T < 1e-3 ? next() : '<p class="hint">Cool below 1 mK to toss the atoms.</p>'}`;
    coolFacts();
  } else if (id === 'toss') {
    c.innerHTML = `${hdr('Launch the cloud straight up. It passes the microwave cavity on the way up and again on the way down. The longer it spends above the cavity (the Ramsey time T), the sharper the clock. But throw too hard and the atoms hit the top, and the hotter they are the more of them spread out and miss the detector.')}
      <label class="slider"><span>Launch speed <b id="v0r">${A.v0.toFixed(2)} m/s</b></span><input type="range" id="v0" min="2.6" max="5.0" step="0.01" value="${A.v0}"></label>
      <div class="grid2" id="toss-read"></div>
      <button type="button" class="primary" data-act="toss">🚀 Toss!</button>
      <p class="hint">The chart shows how steady the clock would be at each launch speed. Lower is better.</p>
      ${shot().T > 0.3 && !shot().hitsTop ? next() : '<p class="hint">Get at least 0.3 s above the cavity to move on.</p>'}`;
    tossRead();
  } else if (id === 'tune') {
    c.innerHTML = `${hdr(`Your microwave source is set to ${spaced(String(Math.round(nu())))} Hz, but its quartz reference is off by an unknown amount. Turn the knob to correct it. Each toss tells you what fraction of atoms flipped: 100% means you’ve hit the atoms’ tick exactly.`)}
      <div class="knob-row">
        <div class="knob" id="knob" role="slider" aria-label="Frequency correction" tabindex="0"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" class="k-ring"/>${Array.from({ length: 40 }, (_, i) => `<line x1="60" y1="8" x2="60" y2="${i % 5 ? 13 : 17}" transform="rotate(${i * 9} 60 60)" class="k-tick"/>`).join('')}<g id="knob-g"><circle cx="60" cy="60" r="40" class="k-cap"/><line x1="60" y1="60" x2="60" y2="26" class="k-ptr"/></g></svg></div>
        <div class="knob-read"><small>Correction</small><b id="kread">${fmtHz(A.knob)}</b><div class="seg" id="finebtn"><button type="button" data-fine="0" class="${A.fine ? '' : 'on'}">Coarse · 100 Hz/turn</button><button type="button" data-fine="1" class="${A.fine ? 'on' : ''}">Fine · 1 Hz/turn</button></div></div>
      </div>
      <div class="row-btns"><button type="button" class="primary" data-act="measure">🚀 Toss & measure</button><button type="button" data-act="scan">〰 Scan this view</button></div>
      <div class="coach" id="coach"></div>
      ${A.found ? next('Locked on') : ''}`;
    setKnob();
    coach();
  } else if (id === 'lock') {
    const L = A.lock;
    c.innerHTML = `${hdr('Now let the clock correct itself. Every cycle it tosses twice, once just below and once just above the centre of the fringe, and nudges the frequency toward whichever side flipped fewer atoms. That keeps the quartz glued to the atoms.')}
      <div class="toggles"><button type="button" class="tog${L.on ? ' on' : ''}" data-tog="servo"><i></i><span><b>Servo lock</b><small>${L.on ? 'Steering the quartz to the atoms' : 'Free-running quartz: watch it wander'}</small></span></button></div>
      <label class="slider"><span>Servo gain <b>${L.gain.toFixed(2)}</b></span><input type="range" id="gain" min="0.05" max="1.5" step="0.05" value="${L.gain}"></label>
      <label class="slider"><span>Simulation speed <b>×${L.speed}</b></span><input type="range" id="lspeed" min="0" max="3" step="1" value="${[1, 10, 100, 1000].indexOf(L.speed)}"></label>
      <div class="row-btns"><button type="button" data-act="kick">💥 Kick the quartz</button><button type="button" data-act="relock">↺ Restart run</button></div>
      <div class="grid2" id="lock-read"></div>
      ${L.steps > 150 ? next() : '<p class="hint">Let it run for a while to see how steady it gets.</p>'}`;
    lockRead();
  } else {
    const R = A.race;
    c.innerHTML = `${hdr('Five clocks start together. Spin the time machine and watch how far each drifts from perfect time. Then carry your clock up a mountain: gravity is weaker there, so time runs faster (general relativity).')}
      <div class="row-btns tm">${R.speeds.map((s, i) => `<button type="button" data-speed="${i}" class="${R.si === i ? 'on' : ''}">${s[1]}</button>`).join('')}</div>
      <div class="row-btns"><button type="button" data-act="race-play">${R.play ? '⏸ Pause' : '▶ Play'}</button><button type="button" data-act="race-reset">↺ Start again</button></div>
      <div class="elapsed"><small>Time elapsed</small><b id="elapsed">0 s</b><span id="mile"></span></div>
      <label class="slider"><span>Your clock’s height <b id="hread">${R.h.toFixed(0)} m</b></span><input type="range" id="height" min="0" max="8849" step="1" value="${R.h}"></label>
      <p class="hint" id="hnote"></p>
      <div class="racers" id="racers"></div>`;
    raceRows();
  }
  setPlotTools();
}

// ---------- stage 1: cooling ----------
const tpos = (T) => clamp((100 * (Math.log10(300) - Math.log10(T))) / (Math.log10(300) - Math.log10(1e-6)), 0, 100);
function coolFacts() {
  const v = Math.sqrt(v2(A.T, mass()));
  const comp = v > 100 ? 'faster than a jet airliner' : v > 10 ? 'as fast as a car' : v > 1 ? 'about walking pace' : v > 0.1 ? 'slower than a snail sprinting' : v > 0.03 ? 'a few centimetres per second' : 'barely drifting';
  const el = $('#cool-facts');
  if (!el) return;
  el.innerHTML = `<div><small>Typical speed √(3k<sub>B</sub>T/m)</small><b>${v.toPrecision(2)} m/s</b><span>${comp}</span></div><div><small>Time slows for moving atoms, −v²/2c²</small><b>${sci(shiftMotion(A.T, mass()))}</b><span>fractional shift of the tick</span></div>`;
  $('#tread').textContent = fmtK(A.T);
  $('#tbar').style.width = `${tpos(A.T)}%`;
}
function stepCool(dt) {
  const floor = A.lasers ? (A.molasses ? Tfloor() : TD()) : 300;
  const rate = A.lasers ? (A.T > 1e-2 ? 2.2 : 1.4) : 0.35;
  const lt = Math.log(A.T);
  const lf = Math.log(floor);
  A.T = Math.exp(lf + (lt - lf) * Math.exp(-rate * dt));
  if (Math.abs(A.T - floor) / floor < 0.01) A.T = floor;
  if (A.T < 2.7) award('space');
  if (A.T < TD() * 0.9) award('doppler');
  if (A.T < 5e-6) award('micro');
}

// ---------- stage 2: tossing ----------
function tossRead() {
  const s = shot();
  const el = $('#toss-read');
  if (!el) return;
  $('#v0r').textContent = `${A.v0.toFixed(2)} m/s`;
  el.innerHTML = [
    ['Apex', s.hitsTop ? 'hits the top' : `${s.apex.toFixed(2)} m`, s.hitsTop ? 'bad' : ''],
    ['Ramsey time T', s.hitsTop ? '—' : `${s.T.toFixed(3)} s`, ''],
    ['Fringe width 1/2T', s.T > 0 && !s.hitsTop ? `${(1 / (2 * s.T)).toFixed(2)} Hz` : '—', ''],
    ['Atoms detected', s.hitsTop ? '0' : `${(100 * s.kept).toFixed(1)}%`, s.kept < 0.05 ? 'bad' : ''],
    ['Cycle time', `${s.cycle.toFixed(2)} s`, ''],
    ['Stability at 1 s', isFinite(sigma1()) ? sci(sigma1()) : '—', 'hl'],
  ].map(([k, v, cl]) => `<div class="${cl}"><small>${k}</small><b>${v}</b></div>`).join('');
  if (s.T > 0.5 && !s.hitsTop) award('hang');
}

// ---------- stage 3: tuning ----------
function measureP() {
  const s = shot();
  const Pt = ramseyPulse(A.delta + A.knob, s.T, FOUNTAIN.pulse);
  const n = nDet();
  return clamp(Pt + g() * Math.sqrt(Math.max(Pt * (1 - Pt), 1e-9) / n), 0, 1);
}
function addPoint(x, p) {
  A.points.push({ x, p });
  if (A.points.length > 1500) A.points.shift();
}
function checkFound(p) {
  const s = shot();
  if (!A.found && Math.abs(A.delta + A.knob) < 0.2 / s.T && p > 0.9) {
    A.found = true;
    award('fringe');
    toast('🎯 Central fringe! Your quartz is now within a fraction of a hertz of the atoms.', true);
    renderCtrl();
  }
}
function setKnob() {
  const turns = A.knob / (A.fine ? 1 : 100);
  const kg = $('#knob-g');
  if (kg) kg.setAttribute('transform', `rotate(${(turns * 360) % 360} 60 60)`);
  const r = $('#kread');
  if (r) r.textContent = fmtHz(A.knob);
}
function coach() {
  const el = $('#coach');
  if (!el) return;
  const s = shot();
  const last = A.points[A.points.length - 1];
  const err = Math.abs(A.delta + A.knob);
  let msg;
  if (!A.points.length) msg = 'Start with a wide scan to find the bump where the atoms respond at all (the Rabi pedestal, about 100 Hz wide).';
  else if (A.found) msg = `Locked onto the centre: the quartz is ${fmtHz(A.delta + A.knob).replace('+', '')} from the atoms, about ${sci(err / nu())} of the tick. Move on and let the servo hold it there.`;
  else if (!last || last.p < 0.05) msg = 'Hardly any atoms flip here. Turn the knob toward the bump, or scan the wide view.';
  else if (err > 10) msg = 'You’re on the pedestal. Put the line on its middle, then switch to the ±5 Hz view and fine control to see the fringes.';
  else if (last.p > 0.95 && err > 0.2 / s.T) msg = 'This fringe is high, but is it the tallest? The centre one is the only one that reaches 100%. Check its neighbours.';
  else msg = `Fringes ${(1 / s.T).toFixed(2)} Hz apart. Climb to the top of the tallest one.`;
  el.innerHTML = `<i>💡</i><span>${msg}</span>`;
}
function scan() {
  if (A.scanning) return;
  A.scanning = true;
  const [a, b] = viewRange();
  const n = 120;
  const k0 = A.knob;
  let i = 0;
  const tick = () => {
    for (let j = 0; j < 4 && i < n; j++, i++) {
      A.knob = a + ((b - a) * i) / (n - 1);
      addPoint(A.knob, measureP());
    }
    if (i < n) requestAnimationFrame(tick);
    else {
      A.knob = k0;
      A.scanning = false;
      setKnob();
      coach();
    }
  };
  tick();
  if (!F.flying) launch(null, ramseyPulse(A.delta + k0, shot().T, FOUNTAIN.pulse));
}
function viewRange() {
  const w = A.zoom === 'wide' ? 220 : A.zoom === 'mid' ? 5 : 1.2;
  const c = A.zoom === 'wide' ? 0 : A.knob;
  return [c - w, c + w];
}

// knob dragging
let kd = null;
document.addEventListener('pointerdown', (e) => {
  const k = e.target.closest('#knob');
  if (!k) return;
  const r = k.getBoundingClientRect();
  kd = { cx: r.left + r.width / 2, cy: r.top + r.height / 2, a: null };
  k.setPointerCapture?.(e.pointerId);
  e.preventDefault();
});
document.addEventListener('pointermove', (e) => {
  if (!kd) return;
  const a = Math.atan2(e.clientY - kd.cy, e.clientX - kd.cx);
  if (kd.a != null) {
    let d = a - kd.a;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    A.knob = clamp(A.knob + (d / (2 * Math.PI)) * (A.fine ? 1 : 100), -250, 250);
    setKnob();
  }
  kd.a = a;
});
document.addEventListener('pointerup', () => (kd = null));
document.addEventListener('keydown', (e) => {
  if (!e.target.closest('#knob')) return;
  const step = A.fine ? 0.01 : 1;
  if (e.key === 'ArrowRight' || e.key === 'ArrowUp') A.knob += step;
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') A.knob -= step;
  else return;
  e.preventDefault();
  setKnob();
});
document.addEventListener('wheel', (e) => {
  if (!e.target.closest('#knob')) return;
  e.preventDefault();
  A.knob = clamp(A.knob - Math.sign(e.deltaY) * (A.fine ? 0.01 : 1), -250, 250);
  setKnob();
}, { passive: false });

// ---------- stage 4: lock ----------
function startLock() {
  const s = shot();
  A.lock = { on: true, gain: 0.5, speed: 100, st: { lo: A.delta + A.knob }, ys: [], steps: 0, acc: 0, allan: [], view: 'freq', best: Infinity, p: null };
  A.lock.p = { T: s.T, N: nDet(), Tc: s.cycle, lo: 0, gain: 0.5, wander: 4e-15 };
}
function stepLock(dt) {
  const L = A.lock;
  if (!L) return;
  L.acc += dt * L.speed;
  const per = 2 * L.p.Tc;
  let n = 0;
  while (L.acc >= per && n < 400) {
    L.acc -= per;
    n++;
    L.p.gain = L.on ? L.gain : 0;
    const r = lockStep(L.st, L.p, nu(), rand);
    L.ys.push(r.y);
    L.steps++;
  }
  if (L.ys.length > 30000) L.ys.splice(0, L.ys.length - 30000);
  if (n && (L.steps % 20 < n || L.allan.length === 0) && L.ys.length > 12) {
    const tail = L.on ? L.ys.slice(-Math.min(L.ys.length, 8000)) : L.ys;
    L.allan = allan(tail, per);
    for (const a of L.allan) if (a.tau >= 20 && L.on) L.best = Math.min(L.best, a.sigma);
    if (L.on && L.steps > 200) award('lock');
    if (L.best < 1e-15) award('e15');
  }
}
function lockRead() {
  const L = A.lock;
  const el = $('#lock-read');
  if (!el || !L) return;
  const pred = sigmaQPN(nu(), L.p.T, L.p.N, L.p.Tc, 1);
  const lastA = L.allan[L.allan.length - 1];
  el.innerHTML = [
    ['Run time', fmtDur(L.steps * 2 * L.p.Tc)],
    ['Quartz offset now', fmtHz(L.st.lo)],
    ['Predicted σ(1 s)', sci(pred)],
    [`Measured σ(${lastA ? fmtDur(lastA.tau) : '—'})`, lastA ? sci(lastA.sigma) : '—'],
    ['Off by 1 s after', fmtDur(randomTimeToOneSecond(pred))],
    ['Atoms per shot', sci(L.p.N, 1)],
  ].map(([k, v], i) => `<div class="${i === 4 ? 'hl' : ''}"><small>${k}</small><b>${v}</b></div>`).join('');
}

// ---------- stage 5: race ----------
function startRace() {
  const sign = () => (Math.random() < 0.5 ? -1 : 1);
  const mine = A.lock ? sigmaQPN(nu(), A.lock.p.T, A.lock.p.N, A.lock.p.Tc, 1) : sigma1();
  const sr = ATOMS.find((a) => a.id === 'sr87');
  const clocks = [
    { id: 'pend', ic: '🕰️', name: 'Pendulum clock', note: 'a good grandfather clock', rate: sign() * (1 + Math.random()) * 1e-5, sig: 3e-6 },
    { id: 'quartz', ic: '⌚', name: 'Quartz watch', note: '±15 s a month', rate: sign() * (2 + 3 * Math.random()) * 1e-6, sig: 1e-9 },
    { id: 'rb', ic: '📡', name: 'Rubidium cell', note: 'the kind in cell towers', rate: sign() * (2 + 3 * Math.random()) * 1e-12, sig: 1e-11 },
    { id: 'me', ic: '⚛️', name: `Your ${A.atom === 'cs133' ? 'cesium' : 'rubidium'} fountain`, note: 'built in this lab', rate: sign() * 2e-16, sig: mine, mine: true },
    { id: 'sr', ic: '🔦', name: 'Strontium lattice clock', note: 'the best optical clocks', rate: sign() * 8e-19, sig: sigmaTotal(nu0(sr), KIND_DEFAULTS.lattice, 1) },
  ];
  for (const c of clocks) {
    c.err = 0;
    c.hist = [];
  }
  A.race = { clocks, t: 0, play: true, si: 3, h: A.race ? A.race.h : 0, speeds: [[1, '1 s/s'], [3600, '1 h/s'], [86400, '1 day/s'], [YEAR, '1 yr/s'], [1e3 * YEAR, '1k yr/s'], [1e6 * YEAR, '1 Myr/s'], [1e9 * YEAR, '1 Gyr/s']] };
}
function timeTo1s(rate, sig) {
  const a = Math.abs(rate);
  const b = sig;
  const u = a > 0 ? (-b + Math.sqrt(b * b + 4 * a)) / (2 * a) : 1 / b;
  return u * u;
}
function stepRace(dt) {
  const R = A.race;
  if (!R || !R.play) return;
  const d = R.speeds[R.si][0] * dt;
  if (R.t > 13.8e9 * YEAR) {
    R.play = false;
    toast('You’ve run the clocks for the age of the universe.');
    renderCtrl();
    return;
  }
  R.t += d;
  for (const c of R.clocks) {
    const rate = c.rate + (c.mine ? shiftGravity(R.h) : 0);
    c.err += rate * d + c.sig * Math.sqrt(d) * g();
    if (!c.hist.length || R.t > c.hist[c.hist.length - 1][0] * 1.08) c.hist.push([R.t, Math.abs(c.err)]);
  }
  const me = R.clocks.find((c) => c.mine);
  if (timeTo1s(me.rate + shiftGravity(R.h), me.sig) > 1e6 * YEAR) award('million');
}
function raceRows() {
  const R = A.race;
  const el = $('#racers');
  if (!R || !el) return;
  $('#elapsed').textContent = fmtDur(R.t);
  const y = R.t / YEAR;
  $('#mile').textContent = y > 13.8e9 ? 'the age of the universe' : y > 4.5e9 ? 'older than the Earth' : y > 66e6 ? 'since the dinosaurs died out' : y > 3e5 ? 'longer than humans have existed' : y > 4600 ? 'since the pyramids were built' : y > 80 ? 'longer than a human life' : '';
  el.innerHTML = R.clocks
    .map((c) => {
      const rate = c.rate + (c.mine ? shiftGravity(R.h) : 0);
      const e = Math.abs(c.err);
      const w = clamp(((Math.log10(Math.max(e, 1e-13)) + 13) / 21) * 100, 0, 100);
      const t1 = timeTo1s(rate, c.sig);
      return `<div class="racer${c.mine ? ' mine' : ''}${R.t > t1 ? ' over' : ''}"><span class="r-ic">${c.ic}</span><div><b>${c.name}</b><small>${c.note} · 1 s off after ${fmtDur(t1)}</small><i class="r-bar"><span style="width:${w}%"></span></i></div><em>${c.err >= 0 ? '+' : '−'}${fmtDur(e)}</em></div>`;
    })
    .join('');
  const sh = shiftGravity(R.h);
  $('#hread').textContent = `${R.h.toFixed(0)} m`;
  $('#hnote').innerHTML = R.h > 0 ? `At ${R.h.toFixed(0)} m your clock runs fast by g·h/c² = ${sci(sh)}: <b>${fmtDur(sh * 86400)} a day</b>. ${sh > R.clocks.find((c) => c.mine).sig / Math.sqrt(86400) ? 'Your clock can see that in a day of averaging.' : 'Too small for your clock to see in a day.'} A strontium clock notices a 1 cm lift (${sci(shiftGravity(0.01))}).` : 'Drag the slider to carry your clock uphill.';
  if (R.h > 8000) award('everest');
}

// ---------- plot ----------
function setPlotTools() {
  const id = STAGES[A.stage].id;
  const t = $('#plot-tools');
  if (id === 'tune') t.innerHTML = `<div class="seg">${[['wide', '±220 Hz'], ['mid', '±5 Hz'], ['near', '±1 Hz']].map(([k, l]) => `<button type="button" data-zoom="${k}" class="${A.zoom === k ? 'on' : ''}">${l}</button>`).join('')}</div><button type="button" class="ghost small" data-act="clear">Clear</button>`;
  else if (id === 'lock') t.innerHTML = `<div class="seg">${[['freq', 'Frequency'], ['allan', 'Stability']].map(([k, l]) => `<button type="button" data-view="${k}" class="${A.lock.view === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  else t.innerHTML = '';
  $('#plot-title').textContent = { cool: 'Temperature', toss: 'Stability vs launch speed', tune: 'Atoms flipped vs correction', lock: A.lock?.view === 'allan' ? 'Allan deviation' : 'Quartz frequency', race: 'How far each clock is off' }[id];
}
function axes(ctx, w, h, o) {
  const m = { l: 62, r: 14, t: 12, b: 30 };
  const X = (v) => m.l + ((o.logx ? Math.log10(v) : v) - o.x0) / (o.x1 - o.x0) * (w - m.l - m.r);
  const Y = (v) => h - m.b - ((o.logy ? Math.log10(v) : v) - o.y0) / (o.y1 - o.y0) * (h - m.t - m.b);
  ctx.clearRect(0, 0, w, h);
  const fitN = Math.max(2, Math.floor((w - m.l - m.r) / 78));
  if (o.xt.length > fitN) {
    const k = Math.ceil(o.xt.length / fitN);
    o.xt = o.xt.filter((_, i) => i % k === 0);
  }
  ctx.font = '10.5px ui-monospace, monospace';
  ctx.lineWidth = 1;
  for (const v of o.xt) {
    const x = X(v);
    ctx.strokeStyle = 'rgba(148,163,184,0.12)';
    ctx.beginPath();
    ctx.moveTo(x, m.t);
    ctx.lineTo(x, h - m.b);
    ctx.stroke();
    ctx.fillStyle = 'rgba(160,175,195,0.75)';
    const s = o.xf(v);
    ctx.fillText(s, x - ctx.measureText(s).width / 2, h - m.b + 15);
  }
  for (const v of o.yt) {
    const y = Y(v);
    ctx.strokeStyle = 'rgba(148,163,184,0.12)';
    ctx.beginPath();
    ctx.moveTo(m.l, y);
    ctx.lineTo(w - m.r, y);
    ctx.stroke();
    ctx.fillStyle = 'rgba(160,175,195,0.75)';
    const s = o.yf(v);
    ctx.fillText(s, m.l - 6 - ctx.measureText(s).width, y + 3);
  }
  ctx.fillStyle = 'rgba(160,175,195,0.9)';
  ctx.fillText(o.xl, w - m.r - ctx.measureText(o.xl).width, h - 3);
  ctx.save();
  ctx.translate(11, m.t + 4);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'right';
  ctx.fillText(o.yl, 0, 0);
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.rect(m.l, m.t, w - m.l - m.r, h - m.t - m.b);
  ctx.clip();
  return { X, Y, done: () => ctx.restore() };
}
const pow10 = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => 10 ** (a + i));
const expLbl = (v) => `10${String(Math.round(Math.log10(v))).replace(/./g, (ch) => SUP[ch])}`;
function line(ctx, pts, col, wid = 2, dash) {
  ctx.strokeStyle = col;
  ctx.lineWidth = wid;
  ctx.setLineDash(dash || []);
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
  ctx.setLineDash([]);
}
const hist = [];
function drawPlot() {
  const { ctx, w, h } = fit($('#plot'));
  const id = STAGES[A.stage].id;
  if (id === 'cool') {
    const now = performance.now() / 1000;
    if (!hist.length || now - hist[hist.length - 1][0] > 0.05) hist.push([now, A.T]);
    while (hist.length && now - hist[0][0] > 30) hist.shift();
    const a = axes(ctx, w, h, { x0: -30, x1: 0, y0: -6.5, y1: 3, logy: true, xt: [-30, -20, -10, 0], yt: pow10(-6, 2), xf: (v) => `${v}s`, yf: (v) => `${expLbl(v)} K`, xl: 'seconds ago', yl: 'temperature' });
    ctx.fillStyle = 'rgba(94,231,255,0.06)';
    ctx.fillRect(0, a.Y(TD()), w, h);
    line(ctx, [[0, a.Y(TD())], [w, a.Y(TD())]], 'rgba(94,231,255,0.6)', 1, [5, 5]);
    line(ctx, [[0, a.Y(2.7)], [w, a.Y(2.7)]], 'rgba(180,140,255,0.5)', 1, [5, 5]);
    ctx.fillStyle = 'rgba(94,231,255,0.8)';
    ctx.fillText(`Doppler limit ${fmtK(TD())}`, a.X(-29), a.Y(TD()) - 5);
    ctx.fillStyle = 'rgba(180,140,255,0.8)';
    ctx.fillText('deep space 2.7 K', a.X(-29), a.Y(2.7) - 5);
    line(ctx, hist.map(([t, T]) => [a.X(t - now), a.Y(T)]), '#ffd65c', 2.5);
    a.done();
  } else if (id === 'toss') {
    const xs = Array.from({ length: 200 }, (_, i) => 2.6 + (2.4 * i) / 199);
    const val = (v) => {
      const s = toss(v, A.T, mass());
      return s.T > 0 && s.kept > 0 ? sigmaQPN(nu(), s.T, Math.max(1, N0 * s.kept), s.cycle, 1) : null;
    };
    const a = axes(ctx, w, h, { x0: 2.6, x1: 5, y0: -15, y1: -10, logy: true, xt: [2.75, 3.25, 3.75, 4.25, 4.75], yt: pow10(-15, -10), xf: (v) => `${v} m/s`, yf: expLbl, xl: 'launch speed', yl: 'σ at 1 s (lower is better)' });
    const pts = xs.map((v) => [v, val(v)]).filter(([, y]) => y && y < 1e-10);
    const topV = Math.sqrt(2 * G0 * FOUNTAIN.top);
    ctx.fillStyle = 'rgba(255,90,90,0.1)';
    ctx.fillRect(a.X(topV), 0, w, h);
    ctx.fillStyle = 'rgba(255,120,120,0.9)';
    ctx.fillText('atoms hit the top', a.X(topV) + 6, 26);
    line(ctx, pts.map(([x, y]) => [a.X(x), a.Y(y)]), '#5ee7ff', 2.5);
    const cur = val(A.v0);
    if (cur) {
      ctx.fillStyle = '#ffd65c';
      ctx.beginPath();
      ctx.arc(a.X(A.v0), a.Y(cur), 6, 0, Math.PI * 2);
      ctx.fill();
    }
    a.done();
  } else if (id === 'tune') {
    const [x0, x1] = viewRange();
    const step = A.zoom === 'wide' ? 50 : A.zoom === 'mid' ? 1 : 0.25;
    const xt = [];
    for (let v = Math.ceil(x0 / step) * step; v <= x1; v += step) xt.push(+v.toFixed(3));
    const a = axes(ctx, w, h, { x0, x1, y0: -0.02, y1: 1.05, xt, yt: [0, 0.25, 0.5, 0.75, 1], xf: (v) => `${v > 0 ? '+' : ''}${v}`, yf: (v) => `${v * 100}%`, xl: 'correction (Hz)', yl: 'atoms flipped' });
    if (A.found) {
      const s = shot();
      const pts = Array.from({ length: 400 }, (_, i) => x0 + ((x1 - x0) * i) / 399).map((x) => [a.X(x), a.Y(ramseyPulse(A.delta + x, s.T, FOUNTAIN.pulse))]);
      line(ctx, pts, 'rgba(94,231,255,0.35)', 1.5);
    }
    for (const p of A.points) {
      if (p.x < x0 || p.x > x1) continue;
      ctx.fillStyle = p === A.points[A.points.length - 1] ? '#ffd65c' : 'rgba(255,181,71,0.75)';
      ctx.beginPath();
      ctx.arc(a.X(p.x), a.Y(p.p), p === A.points[A.points.length - 1] ? 5 : 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    line(ctx, [[a.X(A.knob), 0], [a.X(A.knob), h]], 'rgba(255,214,92,0.8)', 1.5, [4, 4]);
    a.done();
  } else if (id === 'lock') {
    const L = A.lock;
    if (L.view === 'allan') {
      const per = 2 * L.p.Tc;
      const tmax = Math.max(per * 1000, L.allan.length ? L.allan[L.allan.length - 1].tau * 4 : 0);
      const lx0 = Math.floor(Math.log10(per));
      const lx1 = Math.ceil(Math.log10(tmax));
      const a = axes(ctx, w, h, { x0: lx0, x1: lx1, y0: -17, y1: -11, logx: true, logy: true, xt: pow10(lx0, lx1), yt: pow10(-17, -11), xf: (v) => fmtDur(v).replace(' ', ''), yf: expLbl, xl: 'averaging time τ', yl: 'σ(τ)' });
      const pred = Array.from({ length: 60 }, (_, i) => 10 ** (lx0 + ((lx1 - lx0) * i) / 59)).map((t) => [a.X(t), a.Y(sigmaQPN(nu(), L.p.T, L.p.N, L.p.Tc, t))]);
      line(ctx, pred, 'rgba(94,231,255,0.7)', 1.5, [6, 5]);
      ctx.fillStyle = 'rgba(94,231,255,0.9)';
      ctx.fillText('atom-counting limit', pred[6][0] + 6, pred[6][1] - 6);
      line(ctx, L.allan.map((x) => [a.X(x.tau), a.Y(Math.max(1e-18, x.sigma))]), '#ffd65c', 2.5);
      for (const x of L.allan) {
        ctx.fillStyle = '#ffd65c';
        ctx.beginPath();
        ctx.arc(a.X(x.tau), a.Y(Math.max(1e-18, x.sigma)), 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      a.done();
    } else {
      const ys = L.ys.slice(-500);
      const m = Math.max(2e-14, ...ys.map(Math.abs)) * 1.15;
      const e = Math.floor(Math.log10(m));
      const unit = 10 ** e;
      const span = m / unit;
      const tickStep = span > 5 ? 2 : span > 2 ? 1 : 0.5;
      const yt = [];
      for (let v = -Math.floor(span / tickStep) * tickStep; v <= span; v += tickStep) yt.push(v * unit);
      const a = axes(ctx, w, h, { x0: 0, x1: 500, y0: -m, y1: m, xt: [0, 100, 200, 300, 400, 500], yt, xf: (v) => `${v - 500}`, yf: (v) => (v === 0 ? '0' : `${(v / unit).toFixed(1)}e${e}`), xl: 'cycles ago', yl: 'quartz − atoms (fractional)' });
      line(ctx, [[0, a.Y(0)], [w, a.Y(0)]], 'rgba(94,231,255,0.5)', 1);
      line(ctx, ys.map((v, i) => [a.X(500 - ys.length + i), a.Y(v)]), L.on ? '#ffd65c' : '#ff6b6b', 1.6);
      a.done();
    }
  } else {
    const R = A.race;
    const t1 = Math.max(10, R.t * 1.5);
    const lx1 = Math.ceil(Math.log10(t1));
    const a = axes(ctx, w, h, { x0: 0, x1: lx1, y0: -13, y1: 8, logx: true, logy: true, xt: pow10(0, lx1), yt: pow10(-12, 8).filter((_, i) => i % 2 === 0), xf: (v) => (v < 60 ? `${v}s` : fmtDur(v).replace(' thousand ', 'k ').replace(' million ', 'M ').replace(' billion ', 'G ')), yf: expLbl, xl: 'time elapsed', yl: 'clock error (s)' });
    line(ctx, [[0, a.Y(1)], [w, a.Y(1)]], 'rgba(255,90,90,0.5)', 1, [5, 5]);
    ctx.fillStyle = 'rgba(255,120,120,0.9)';
    ctx.fillText('1 second off', a.X(1.5), a.Y(1) - 5);
    const cols = { pend: '#c084fc', quartz: '#60a5fa', rb: '#34d399', me: '#ffd65c', sr: '#f472b6' };
    for (const c of R.clocks) line(ctx, c.hist.filter(([t]) => t >= 1).map(([t, e]) => [a.X(t), a.Y(Math.max(1e-13, e))]), cols[c.id], c.mine ? 3 : 2);
    a.done();
    let y = 16;
    ctx.font = '11px ui-sans-serif, system-ui';
    for (const c of R.clocks) {
      ctx.fillStyle = cols[c.id];
      ctx.fillRect(w - 150, y - 8, 10, 3);
      ctx.fillText(c.name.replace('Your ', 'Yours: '), w - 136, y - 3);
      y += 15;
    }
  }
}

// ---------- events ----------
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.stage) return goStage(Number(d.stage));
  if (d.go) return goStage(Number(d.go));
  if (d.tog === 'lasers') {
    A.lasers = !A.lasers;
    if (!A.lasers) A.molasses = false;
    return renderCtrl();
  }
  if (d.tog === 'molasses') {
    A.molasses = !A.molasses;
    return renderCtrl();
  }
  if (d.tog === 'servo') {
    A.lock.on = !A.lock.on;
    return renderCtrl();
  }
  if (d.fine) {
    A.fine = d.fine === '1';
    for (const x of $$('#finebtn button')) x.classList.toggle('on', x === b);
    return setKnob();
  }
  if (d.zoom) {
    A.zoom = d.zoom;
    return setPlotTools();
  }
  if (d.view) {
    A.lock.view = d.view;
    return setPlotTools();
  }
  if (d.speed) {
    A.race.si = Number(d.speed);
    A.race.play = true;
    return renderCtrl();
  }
  switch (d.act) {
    case 'warm':
      A.lasers = false;
      A.molasses = false;
      A.T = 300;
      return renderCtrl();
    case 'toss':
      return launch(() => toast(`T = ${shot().T.toFixed(2)} s · ${(100 * shot().kept).toFixed(1)}% of atoms came back through the detector`), ramseyPulse(A.delta + A.knob, shot().T, FOUNTAIN.pulse));
    case 'measure': {
      const p = measureP();
      const k = A.knob;
      launch((lost) => {
        if (lost) return;
        addPoint(k, p);
        checkFound(p);
        coach();
      }, p) || null;
      return;
    }
    case 'scan':
      return scan();
    case 'clear':
      A.points = [];
      return coach();
    case 'kick':
      A.lock.st.lo += 0.4 / A.lock.p.T;
      return toast('Kicked the quartz by a fraction of a fringe. Watch the servo pull it back.');
    case 'relock':
      startLock();
      return renderCtrl();
    case 'race-play':
      A.race.play = !A.race.play;
      return renderCtrl();
    case 'race-reset':
      startRace();
      return renderCtrl();
    default:
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'v0') {
    A.v0 = Number(e.target.value);
    tossRead();
    const nx = $('.next');
    const ok = shot().T > 0.3 && !shot().hitsTop;
    if (!!nx !== ok) renderCtrl();
  } else if (e.target.id === 'gain') {
    A.lock.gain = Number(e.target.value);
    e.target.previousElementSibling.querySelector('b').textContent = A.lock.gain.toFixed(2);
  } else if (e.target.id === 'lspeed') {
    A.lock.speed = [1, 10, 100, 1000][Number(e.target.value)];
    e.target.previousElementSibling.querySelector('b').textContent = `×${A.lock.speed}`;
  } else if (e.target.id === 'height') {
    A.race.h = Number(e.target.value);
  }
});
$('#atom').addEventListener('change', (e) => {
  A.atom = e.target.value;
  newDelta();
  A.lock = null;
  A.race = null;
  A.open = Math.min(A.open, 2);
  goStage(Math.min(A.stage, 2));
  toast(`Switched to ${atom().name}: ${spaced(String(Math.round(nu())))} ticks a second.`);
});

// ---------- main loop ----------
let last = performance.now();
let uiT = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  stepCool(dt);
  stepFountain(dt * 0.6); // flights are shown at 0.6× speed
  const id = STAGES[A.stage].id;
  if (A.lock) stepLock(id === 'lock' ? dt : 0);
  if (id === 'race') stepRace(dt);
  if (id === 'lock' && !F.flying && A.T <= 1e-3 && !shot().hitsTop) launch(null, 0.5);
  drawRig();
  drawPlot();
  uiT += dt;
  if (uiT > 0.12) {
    uiT = 0;
    renderHud();
    if (id === 'cool') {
      coolFacts();
      const nx = !!$('.next');
      if (nx !== A.T < 1e-3) renderCtrl();
    }
    if (id === 'lock') {
      lockRead();
      if (A.lock.steps > 150 && !$('.next')) renderCtrl();
    }
    if (id === 'race') raceRows();
  }
  requestAnimationFrame(frame);
}

window.lab = A; // for poking around in the console
newDelta();
renderBadges();
stepsBar();
renderCtrl();
requestAnimationFrame(frame);
