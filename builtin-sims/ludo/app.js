'use strict';
/* Ludo: board rendering, animation, input, the computer players and the turn loop. The rules live in rules.js. */

(() => {
const $ = (s) => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const HEX = { red: '#ff4d5e', green: '#22d47b', yellow: '#ffc83d', blue: '#3b8bff' };
const DARK = { red: '#8f1626', green: '#0b6b3a', yellow: '#9a6a00', blue: '#123f96' };
const SPEEDS = { slow: 1.5, normal: 1, fast: 0.4 };
const SPEED_LABEL = { slow: 'Speed · Calm', normal: 'Speed · Normal', fast: 'Speed · Fast' };
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const rnd = (n) => Math.floor(Math.random() * n);
const ordinal = (n) => `${n}${['st', 'nd', 'rd'][n - 1] || 'th'}`;

const SETUP = { rules: { ...Rules.DEFAULT_RULES }, count: 2, speed: 'normal', type: { red: 'human', green: 'computer', yellow: 'computer', blue: 'computer' } };
const cpuPace = () => SPEEDS[SETUP.speed] * (REDUCED ? 0.4 : 1);
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// ---------- sound and touch feedback ----------
let audioCtx = null;
let soundOn = true;
let gestured = false;
document.addEventListener('pointerdown', () => {
  gestured = true;
  if (!audioCtx) try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* none */ }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
}, true);
const buzz = (ms) => { if (gestured) try { navigator.vibrate?.(ms); } catch { /* none */ } };
function beep(freq, dur = 0.07, type = 'triangle', vol = 0.045, delay = 0) {
  if (!soundOn || !audioCtx) return;
  try {
    const t = audioCtx.currentTime + delay;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(t);
    o.stop(t + dur + 0.03);
  } catch { /* optional */ }
}
const sfx = {
  roll: () => { for (let i = 0; i < 6; i++) beep(220 + rnd(200), 0.03, 'square', 0.02, i * 0.07); },
  land: () => beep(320, 0.06, 'square', 0.035),
  hop: () => beep(540 + rnd(60), 0.025, 'triangle', 0.02),
  capture: () => { beep(200, 0.12, 'sawtooth', 0.06); beep(120, 0.2, 'sawtooth', 0.05, 0.1); },
  home: () => { beep(660, 0.1); beep(880, 0.12, 'sine', 0.05, 0.1); beep(1100, 0.18, 'sine', 0.05, 0.2); },
  six: () => { beep(520, 0.08, 'sine', 0.04); beep(780, 0.1, 'sine', 0.04, 0.08); },
  win: () => [523, 659, 784, 1046].forEach((f, i) => beep(f, 0.22, 'sine', 0.05, i * 0.13)),
};

// ---------- svg ----------
function el(tag, attrs = {}, parent = null) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.append(n);
  return n;
}
function star(cx, cy, R, r) {
  const p = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const d = i % 2 ? r : R;
    p.push(`${(cx + Math.cos(a) * d).toFixed(3)} ${(cy + Math.sin(a) * d).toFixed(3)}`);
  }
  return `M${p.join('L')}Z`;
}

/** Draw the board into an svg. Returns its layers. Used for the game and the setup hero. */
function drawBoard(svg) {
  svg.replaceChildren();
  const defs = el('defs', {}, svg);
  for (const c of Rules.COLORS) {
    const yg = el('linearGradient', { id: `${svg.id}-yard-${c}`, x1: 0, y1: 0, x2: 1, y2: 1 }, defs);
    el('stop', { offset: 0, 'stop-color': HEX[c] }, yg);
    el('stop', { offset: 1, 'stop-color': DARK[c] }, yg);
    const tg = el('radialGradient', { id: `${svg.id}-tok-${c}`, cx: 0.38, cy: 0.32, r: 0.75 }, defs);
    el('stop', { offset: 0, 'stop-color': '#ffffff', 'stop-opacity': 0.95 }, tg);
    el('stop', { offset: 0.18, 'stop-color': HEX[c] }, tg);
    el('stop', { offset: 1, 'stop-color': DARK[c] }, tg);
  }
  const bg = el('linearGradient', { id: `${svg.id}-bg`, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  el('stop', { offset: 0, 'stop-color': '#49443d' }, bg);
  el('stop', { offset: 1, 'stop-color': '#26241f' }, bg);
  const sh = el('filter', { id: `${svg.id}-sh`, x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
  el('feDropShadow', { dx: 0, dy: 0.08, stdDeviation: 0.06, 'flood-color': '#000', 'flood-opacity': 0.6 }, sh);

  const base = el('g', {}, svg);
  el('rect', { x: -0.3, y: -0.3, width: 15.6, height: 15.6, rx: 0.9, fill: `url(#${svg.id}-bg)`, stroke: 'rgba(255,255,255,0.08)', 'stroke-width': 0.04 }, base);

  // yards: a coloured tile with a dark nest and four sockets
  const yards = {};
  for (const c of Rules.COLORS) {
    const [r0, c0] = Rules.YARD_ORIGIN[c];
    const g = el('g', { class: 'yard', 'data-color': c }, base);
    el('rect', { x: c0 + 0.12, y: r0 + 0.12, width: 5.76, height: 5.76, rx: 0.7, fill: `url(#${svg.id}-yard-${c})` }, g);
    const glow = el('rect', { x: c0 + 0.12, y: r0 + 0.12, width: 5.76, height: 5.76, rx: 0.7, fill: 'none', stroke: '#fff', 'stroke-width': 0.12, opacity: 0 }, g);
    el('rect', { x: c0 + 1, y: r0 + 1, width: 4, height: 4, rx: 0.55, fill: '#26241f', 'fill-opacity': 0.82 }, g);
    for (const [r, cc] of Rules.YARD_SLOTS[c]) {
      el('circle', { cx: cc, cy: r, r: 0.5, fill: HEX[c], 'fill-opacity': 0.12, stroke: HEX[c], 'stroke-opacity': 0.55, 'stroke-width': 0.05 }, g);
    }
    yards[c] = glow;
  }

  // the track
  for (let i = 0; i < Rules.TRACK; i++) {
    const [r, c] = Rules.RING[i];
    const startOf = Rules.COLORS.find((k) => Rules.START[k] === i);
    el('rect', { x: c + 0.05, y: r + 0.05, width: 0.9, height: 0.9, rx: 0.14, fill: startOf ? HEX[startOf] : '#e9edf3', 'fill-opacity': startOf ? 1 : 0.92 }, base);
    if (startOf) {
      const [nr, nc] = Rules.RING[(i + 1) % Rules.TRACK];
      const ux = nc - c;
      const uy = nr - r;
      const cx = c + 0.5;
      const cy = r + 0.5;
      el('path', { d: `M${cx + ux * 0.28} ${cy + uy * 0.28} L${cx - ux * 0.16 - uy * 0.22} ${cy - uy * 0.16 + ux * 0.22} L${cx - ux * 0.16 + uy * 0.22} ${cy - uy * 0.16 - ux * 0.22}Z`, fill: 'rgba(255,255,255,0.9)' }, base);
    } else if (Rules.SAFE.has(i)) {
      el('path', { d: star(c + 0.5, r + 0.5, 0.36, 0.15), fill: '#8a94a6' }, base);
    }
  }
  // home columns
  for (const c of Rules.COLORS) {
    Rules.HOME_COL[c].forEach(([r, cc], k) => {
      el('rect', { x: cc + 0.05, y: r + 0.05, width: 0.9, height: 0.9, rx: 0.14, fill: HEX[c], 'fill-opacity': 0.55 + k * 0.09 }, base);
    });
  }
  // centre: four triangles meeting in the middle
  const m = 7.5;
  const tris = { green: `6,6 9,6 ${m},${m}`, yellow: `9,6 9,9 ${m},${m}`, blue: `9,9 6,9 ${m},${m}`, red: `6,9 6,6 ${m},${m}` };
  for (const c of Rules.COLORS) el('polygon', { points: tris[c], fill: HEX[c], stroke: '#26241f', 'stroke-width': 0.06 }, base);
  el('circle', { cx: m, cy: m, r: 0.42, fill: '#26241f' }, base);
  el('path', { d: star(m, m, 0.3, 0.13), fill: '#ffd65c' }, base);

  const trail = el('g', {}, svg);
  const marks = el('g', {}, svg);
  const tokens = el('g', {}, svg);
  const fx = el('g', {}, svg);
  return { svg, yards, trail, marks, tokens, fx };
}

function makeToken(L, color, i, label = true) {
  const g = el('g', { class: 'token', 'data-color': color, 'data-i': i }, L.tokens);
  el('ellipse', { cx: 0, cy: 0.2, rx: 0.32, ry: 0.13, fill: '#000', opacity: 0.35 }, g);
  const body = el('g', { class: 'tb' }, g);
  const ring = el('circle', { r: 0.47, fill: 'none', stroke: '#fff', 'stroke-width': 0.07, opacity: 0 }, body);
  el('circle', { r: 0.36, fill: DARK[color] }, body);
  el('circle', { r: 0.33, fill: `url(#${L.svg.id}-tok-${color})`, stroke: 'rgba(255,255,255,0.85)', 'stroke-width': 0.04 }, body);
  el('circle', { r: 0.14, fill: 'none', stroke: 'rgba(255,255,255,0.45)', 'stroke-width': 0.035 }, body);
  if (label) {
    const t = el('text', { y: 0.085, 'text-anchor': 'middle', 'font-size': 0.24, 'font-weight': 800, fill: '#fff', opacity: 0, class: 'num' }, body);
    t.textContent = i + 1;
  }
  g._ring = ring;
  g._body = body;
  return g;
}
function place(tok, p, lift = 0, scale = 1) {
  tok._p = p;
  tok.setAttribute('transform', `translate(${p.x.toFixed(3)} ${(p.y - lift).toFixed(3)}) scale(${scale.toFixed(3)})`);
}

// ---------- the game ----------
const L = drawBoard($('#board'));
let S = null;
let gen = 0;

function startGame(players) {
  gen++;
  S = { gen, players: players.map((p) => ({ ...p })), state: Rules.createState(players.map((p) => p.color), SETUP.rules), tok: {}, waitRoll: null, waitMove: null, pending: [], ended: false, rolls: {}, caps: {} };
  showScreen('game');
  $('#btn-finish').hidden = true;
  $('#result').classList.remove('open');
  $('#log').replaceChildren();
  stopConfetti();
  for (const k of ['trail', 'marks', 'tokens', 'fx']) L[k].replaceChildren();
  for (const p of S.players) {
    S.tok[p.color] = [0, 1, 2, 3].map((i) => {
      const t = makeToken(L, p.color, i);
      place(t, Rules.pointAt(p.color, -1, i));
      return t;
    });
    S.caps[p.color] = 0;
  }
  document.querySelector('.players').style.setProperty('--n', S.players.length);
  renderPlayers();
  runTurn();
}

function renderPlayers() {
  if (!S) return;
  $('#players').innerHTML = S.players
    .map((p) => {
      const t = S.state.tokens[p.color];
      const home = t.filter((x) => x === Rules.FINISH).length;
      const pct = Math.round((100 * Rules.progress(S.state, p.color)) / (4 * (Rules.FINISH + 1)));
      const place = S.state.finishOrder.indexOf(p.color);
      const on = !S.ended && S.state.turn === p.color;
      return `<div class="player${on ? ' on' : ''}${place >= 0 ? ' done' : ''}" style="--c:${HEX[p.color]}">
        <span class="pawn">${p.computer ? '🤖' : ''}</span>
        <b>${cap(p.color)}</b>
        <span class="home">${[0, 1, 2, 3].map((i) => `<i class="${i < home ? 'in' : ''}"></i>`).join('')}</span>
        <small>${p.computer ? 'Computer' : 'Human'} <span class="stats">${place >= 0 ? `${ordinal(place + 1)} place` : `${home}/4 home`}</span></small>
        <span class="bar-p"><span style="width:${pct}%"></span></span>
      </div>`;
    })
    .join('');
}

function setTurnUI(color, title, sub) {
  document.documentElement.style.setProperty('--turn', HEX[color]);
  $('#status').textContent = title;
  $('#tray-title').textContent = title;
  $('#tray-sub').textContent = sub;
  for (const c of Rules.COLORS) {
    const y = L.yards[c];
    y.replaceChildren();
    y.setAttribute('opacity', c === color ? 1 : 0);
    if (c === color && !REDUCED) el('animate', { attributeName: 'stroke-opacity', values: '0.9;0.2;0.9', dur: '1.4s', repeatCount: 'indefinite' }, y);
  }
}

function log(color, text, value = '', big = false) {
  const li = document.createElement('li');
  li.style.setProperty('--c', HEX[color]);
  if (big) li.className = 'big';
  li.innerHTML = `<i></i><span>${text}</span><em>${value}</em>`;
  $('#log').prepend(li);
  while ($('#log').children.length > 60) $('#log').lastChild.remove();
}

let toastT = 0;
function toast(msg, color) {
  const t = $('#toast');
  t.textContent = msg;
  t.style.color = color ? HEX[color] : '';
  t.style.borderColor = color ? HEX[color] : '';
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), 1300);
}

// ---------- the die ----------
const FACE = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };
const dieEl = $('#die');
let spin = { x: 0, y: 0 };
function showFace(n, quick) {
  const [fx, fy] = FACE[n];
  // spin forward by whole turns, then land on the face
  const turnsX = quick ? 1 : 2 + rnd(2);
  const turnsY = quick ? 1 : 2 + rnd(2);
  spin.x = Math.ceil(spin.x / 360) * 360 + turnsX * 360 + fx;
  spin.y = Math.ceil(spin.y / 360) * 360 + turnsY * 360 + fy;
  dieEl.classList.toggle('quick', !!quick);
  dieEl.style.transform = `rotateX(${spin.x}deg) rotateY(${spin.y}deg)`;
}
async function rollAnim(n, pace) {
  setRollable(false);
  sfx.roll();
  showFace(n, pace < 0.6);
  await sleep(REDUCED ? 80 : pace < 0.6 ? 480 : 920);
  sfx.land();
  buzz(12);
  if (n === 6) sfx.six();
}
function setRollable(on) {
  $('#btn-dice').disabled = !on;
  $('#die-box').classList.toggle('ready', on);
}

// ---------- token movement ----------
async function animateMove(move, result, pace) {
  const tok = S.tok[move.color][move.token];
  L.tokens.append(tok);
  const steps = move.from < 0 ? [move.to] : Array.from({ length: move.to - move.from }, (_, k) => move.from + 1 + k);
  const hop = REDUCED ? 40 : Math.max(70, 140 * Math.min(1, pace));
  // leave a short trail of where it went
  L.trail.replaceChildren();
  const pts = [tok._p, ...steps.map((r) => Rules.pointAt(move.color, r, move.token))];
  el('polyline', { points: pts.map((p) => `${p.x},${p.y}`).join(' '), fill: 'none', stroke: HEX[move.color], 'stroke-width': 0.14, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0.55, 'stroke-dasharray': '0.05 0.25' }, L.trail);
  for (const rel of steps) {
    const a = tok._p;
    const b = Rules.pointAt(move.color, rel, move.token);
    await tween(hop, (t) => {
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      place(tok, { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e }, Math.sin(Math.PI * t) * 0.35, 1 + Math.sin(Math.PI * t) * 0.18);
    });
    sfx.hop();
  }
  burst(tok._p, HEX[move.color], 6, 0.5);
  if (result.captured.length) {
    await sleep(120);
    for (const v of result.captured) {
      const vt = S.tok[v.color][v.token];
      burst(vt._p, HEX[v.color], 14, 1.1);
      const a = vt._p;
      const b = Rules.pointAt(v.color, -1, v.token);
      tween(520, (t) => {
        const e = 1 - (1 - t) ** 3;
        place(vt, { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e }, Math.sin(Math.PI * t) * 1.4, 1 + Math.sin(Math.PI * t) * 0.4);
      });
    }
    await sleep(560);
  }
  syncTokens();
}
function tween(ms, f) {
  return new Promise((res) => {
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / ms);
      f(t);
      if (t < 1) requestAnimationFrame(step);
      else res();
    };
    requestAnimationFrame(step);
  });
}
function burst(p, color, n, size) {
  if (REDUCED) return;
  const g = el('g', {}, L.fx);
  const ring = el('circle', { cx: p.x, cy: p.y, r: 0.2, fill: 'none', stroke: color, 'stroke-width': 0.08 }, g);
  const dots = Array.from({ length: n }, (_, i) => ({ a: (i / n) * Math.PI * 2 + Math.random() * 0.4, d: el('circle', { cx: p.x, cy: p.y, r: 0.07, fill: color }, g) }));
  tween(480, (t) => {
    ring.setAttribute('r', 0.2 + t * size);
    ring.setAttribute('opacity', 1 - t);
    for (const { a, d } of dots) {
      d.setAttribute('cx', p.x + Math.cos(a) * t * size);
      d.setAttribute('cy', p.y + Math.sin(a) * t * size);
      d.setAttribute('opacity', 1 - t);
    }
  }).then(() => g.remove());
}

/** Put every token on its square; tokens sharing a square fan out so each stays tappable. */
function syncTokens() {
  const groups = new Map();
  for (const color in S.tok) {
    S.tok[color].forEach((tok, i) => {
      const rel = S.state.tokens[color][i];
      if (rel < 0) return place(tok, Rules.pointAt(color, -1, i));
      const key = rel < Rules.LAP ? `a${Rules.absTrack(color, rel)}` : rel < Rules.FINISH ? `h${color}${rel}` : `f${color}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ tok, base: Rules.pointAt(color, rel, i) });
    });
  }
  for (const list of groups.values()) {
    const n = list.length;
    list.forEach((it, j) => {
      const s = n === 1 ? 1 : n === 2 ? 0.78 : 0.64;
      const off = n === 1 ? [0, 0] : [[-0.2, -0.2], [0.2, 0.2], [0.2, -0.2], [-0.2, 0.2]][j % 4];
      place(it.tok, { x: it.base.x + off[0], y: it.base.y + off[1] }, 0, s);
    });
  }
  renderPlayers();
}

function markMovable(moves) {
  S.pending = moves;
  L.marks.replaceChildren();
  for (const color in S.tok) {
    S.tok[color].forEach((tok, i) => {
      const can = moves.some((m) => m.color === color && m.token === i);
      tok.classList.toggle('movable', can);
      tok._ring.replaceChildren();
      tok._ring.setAttribute('opacity', can ? 1 : 0);
      tok.querySelector('.num')?.setAttribute('opacity', can ? 1 : 0);
      if (can && !REDUCED) {
        el('animate', { attributeName: 'r', values: '0.42;0.56;0.42', dur: '0.9s', repeatCount: 'indefinite' }, tok._ring);
        el('animate', { attributeName: 'stroke-opacity', values: '1;0.3;1', dur: '0.9s', repeatCount: 'indefinite' }, tok._ring);
      }
    });
  }
  for (const m of moves) {
    const p = Rules.pointAt(m.color, m.to, m.token);
    const g = el('g', { class: 'target' }, L.marks);
    el('circle', { cx: p.x, cy: p.y, r: 0.3, fill: HEX[m.color], 'fill-opacity': 0.25, stroke: HEX[m.color], 'stroke-width': 0.06, 'stroke-dasharray': '0.12 0.08' }, g);
    const capture = m.to < Rules.LAP && Rules.applyMove(S.state, m, 1).captured.length;
    if (capture) el('path', { d: star(p.x, p.y, 0.22, 0.1), fill: '#fff' }, g);
  }
}

function pick(color, i) {
  if (!S || !S.waitMove || S.state.turn !== color) return;
  const move = S.pending.find((m) => m.color === color && m.token === i);
  if (!move) return;
  const w = S.waitMove;
  S.waitMove = null;
  markMovable([]);
  buzz(10);
  w(move);
}

// Tap anywhere near a movable token, or on its target square.
$('#board').addEventListener('pointerdown', (e) => {
  if (!S || !S.waitMove || !S.pending.length) return;
  const svg = $('#board');
  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const q = pt.matrixTransform(svg.getScreenCTM().inverse());
  const rect = svg.getBoundingClientRect();
  const radius = Math.max(0.6, 24 / (rect.width / 15.6));
  let best = null;
  let bd = Infinity;
  for (const m of S.pending) {
    for (const p of [S.tok[m.color][m.token]._p, Rules.pointAt(m.color, m.to, m.token)]) {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= radius && d < bd) {
        bd = d;
        best = m;
      }
    }
  }
  if (best) pick(best.color, best.token);
});

// ---------- the computer ----------
function inDanger(state, color, rel) {
  if (rel < 0 || rel >= Rules.LAP) return false;
  const abs = Rules.absTrack(color, rel);
  if (Rules.isSafe(state, abs)) return false;
  for (const c of state.order) {
    if (c === color) continue;
    for (const p of state.tokens[c]) {
      if (p < 0 || p >= Rules.LAP) continue;
      const d = (abs - Rules.absTrack(c, p) + Rules.TRACK) % Rules.TRACK;
      // a pawn about to turn into its home column cannot reach us
      if (d >= 1 && d <= 6 && p + d < Rules.LAP) return true;
    }
  }
  return false;
}
function computerChoose(state, roll, moves) {
  let best = moves[0];
  let bs = -Infinity;
  for (const m of moves) {
    const res = Rules.applyMove(state, m, roll);
    let s = Math.random() * 0.5;
    if (res.captured.length) s += 5000;
    if (res.finished) s += 4000;
    if (m.from < 0) s += 3000;
    if (inDanger(state, m.color, m.from)) s += 2200;
    s += m.to * 3;
    if (m.to >= Rules.LAP && m.from < Rules.LAP) s += 900;
    if (m.to < Rules.LAP && Rules.isSafe(state, Rules.absTrack(m.color, m.to))) s += 60;
    if (inDanger(res.state, m.color, m.to)) s -= 400;
    if (s > bs) {
      bs = s;
      best = m;
    }
  }
  return best;
}

// ---------- the turn loop ----------
/** Say why nothing can move, so a new player learns the rule from it. */
function noMoveReason(state, color) {
  const left = state.tokens[color].filter((p) => p !== Rules.FINISH);
  if (left.every((p) => p < 0)) return 'You need a 6 to leave home.';
  if (left.some((p) => p >= Rules.LAP)) return 'Too high: the centre needs the exact number.';
  return 'No move possible.';
}
async function runTurn() {
  const my = gen;
  const alive = () => S && !S.ended && S.gen === my;
  while (alive()) {
    const st = S.state;
    const color = st.turn;
    const player = S.players.find((p) => p.color === color);
    const pace = player.computer ? cpuPace() : 1;
    const again = st.sixes > 0;
    renderPlayers();
    markMovable([]);
    setTurnUI(color, `${cap(color)}${player.computer ? ' (computer)' : ''} ${again ? 'rolls again' : 'to roll'}`, player.computer ? 'Thinking…' : again ? 'You rolled a six: roll again.' : 'Tap the die, or press Space.');

    let roll;
    if (player.computer) {
      await sleep(550 * pace);
      if (!alive()) return;
      roll = 1 + rnd(6);
    } else {
      roll = await new Promise((res) => {
        S.waitRoll = res;
        setRollable(true);
      });
      if (!alive()) return;
    }
    await rollAnim(roll, pace);
    if (!alive()) return;

    if (Rules.isForfeit(st, roll)) {
      toast('Three sixes! Turn lost', color);
      log(color, `${cap(color)} rolled a third six: turn lost`, '6');
      sfx.capture();
      await sleep(1000 * Math.max(0.6, pace));
      if (!alive()) return;
      S.state = Rules.endTurn(S.state, roll, null);
      continue;
    }
    const moves = Rules.legalMoves(S.state, roll);
    if (!moves.length) {
      setTurnUI(color, `${cap(color)} rolled ${roll}`, noMoveReason(S.state, color));
      log(color, `${cap(color)}: no move`, roll);
      await sleep(850 * Math.max(0.6, pace));
      if (!alive()) return;
      S.state = Rules.endTurn(S.state, roll, null);
      continue;
    }
    let move;
    if (player.computer) {
      setTurnUI(color, `${cap(color)} rolled ${roll}`, 'Choosing a move…');
      await sleep(380 * pace);
      if (!alive()) return;
      move = computerChoose(S.state, roll, moves);
    } else if (Rules.allEquivalent(moves)) {
      await sleep(260);
      if (!alive()) return;
      move = moves[0];
    } else {
      setTurnUI(color, `${cap(color)} rolled ${roll}`, `Tap a glowing pawn (or press ${[...new Set(moves.map((m) => m.token + 1))].join('/')}).`);
      move = await new Promise((res) => {
        S.waitMove = res;
        markMovable(moves);
      });
      if (!alive()) return;
    }
    markMovable([]);
    const result = Rules.applyMove(S.state, move, roll);
    S.state = result.state;
    await animateMove(move, result, pace);
    if (!alive()) return;

    let what = move.from < 0 ? 'leaves the yard' : move.to >= Rules.LAP && move.from < Rules.LAP ? 'enters the home lane' : `moves pawn ${move.token + 1}`;
    if (result.captured.length) {
      const victims = [...new Set(result.captured.map((v) => cap(v.color)))].join(' & ');
      S.caps[color] += result.captured.length;
      toast(`${cap(color)} captures ${victims}!`, color);
      sfx.capture();
      buzz(30);
      what = `captures ${victims}`;
    }
    if (result.finished) {
      toast(`${cap(color)} pawn home!`, color);
      sfx.home();
      buzz(40);
      what = 'brings a pawn home';
      if (Rules.hasWon(S.state, color)) {
        $('#btn-finish').hidden = false;
        log(color, `${cap(color)} finishes ${ordinal(S.state.finishOrder.indexOf(color) + 1)}!`, '🏁', true);
      }
    }
    log(color, `${cap(color)} ${what}`, roll, !!(result.captured.length || result.finished));
    renderPlayers();
    if (S.players.filter((p) => !Rules.hasWon(S.state, p.color)).length <= 1) {
      await sleep(500);
      endGame();
      return;
    }
    S.state = Rules.endTurn(S.state, roll, result);
  }
}

function endGame() {
  if (!S || S.ended) return;
  S.ended = true;
  gen++;
  setRollable(false);
  markMovable([]);
  const finished = S.state.finishOrder.slice();
  const rest = S.players.map((p) => p.color).filter((c) => !finished.includes(c)).sort((a, b) => Rules.progress(S.state, b) - Rules.progress(S.state, a));
  const order = finished.concat(rest);
  $('#result-list').innerHTML = order
    .map((c, i) => {
      const p = S.players.find((x) => x.color === c);
      const pct = Math.round((100 * Rules.progress(S.state, c)) / (4 * (Rules.FINISH + 1)));
      return `<li><span class="rank">${i + 1}</span><span class="dot" style="background:${HEX[c]}"></span><span>${cap(c)} <small>${p.computer ? 'computer' : 'you'}</small></span><small>${i < finished.length ? 'all home' : `${pct}%`} · ${S.caps[c]} ⚔</small></li>`;
    })
    .join('');
  const winner = S.players.find((x) => x.color === order[0]);
  $('#result-title').textContent = `${cap(order[0])} wins!`;
  $('#result-title').style.color = HEX[order[0]];
  $('#result').classList.add('open');
  renderPlayers();
  sfx.win();
  if (!winner.computer || S.players.every((p) => p.computer)) confetti();
}

// ---------- confetti ----------
let confT = 0;
function confetti() {
  if (REDUCED) return;
  const cv = $('#confetti');
  const ctx = cv.getContext('2d');
  const dpr = devicePixelRatio || 1;
  cv.width = innerWidth * dpr;
  cv.height = innerHeight * dpr;
  ctx.scale(dpr, dpr);
  const cols = Object.values(HEX);
  const ps = Array.from({ length: 160 }, () => ({ x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * 0.5, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 3, r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3, c: cols[rnd(4)], w: 6 + Math.random() * 6 }));
  const t0 = performance.now();
  cancelAnimationFrame(confT);
  const step = (now) => {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of ps) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.03;
      p.r += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.r);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2, -p.w / 4, p.w, p.w / 2);
      ctx.restore();
    }
    if (now - t0 < 4500) confT = requestAnimationFrame(step);
    else ctx.clearRect(0, 0, innerWidth, innerHeight);
  };
  confT = requestAnimationFrame(step);
}
function stopConfetti() {
  cancelAnimationFrame(confT);
  const cv = $('#confetti');
  cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
}

// ---------- setup screen ----------
function showScreen(name) {
  $('#screen-setup').classList.toggle('active', name === 'setup');
  $('#screen-game').classList.toggle('active', name === 'game');
}
function syncSelection(group) {
  for (const button of group.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.classList.contains('on')));
  }
}
function renderSeats() {
  const seats = Rules.SEATS[SETUP.count];
  $('#seats').innerHTML = seats.map((c) => `<div class="seat" style="--c:${HEX[c]}" data-color="${c}">
      <span class="pawn"></span><b>${cap(c)}</b>
      <div class="seg" role="group" aria-label="${cap(c)} player"><button type="button" data-type="human" class="${SETUP.type[c] === 'human' ? 'on' : ''}">Human</button><button type="button" data-type="computer" class="${SETUP.type[c] === 'computer' ? 'on' : ''}">Computer</button></div>
    </div>`).join('');
  syncSelection($('#seats'));
}
function seg(container, attr, onPick) {
  syncSelection(container);
  container.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    for (const x of container.querySelectorAll('button')) x.classList.toggle('on', x === b);
    syncSelection(container);
    onPick(b.dataset[attr]);
  });
}
seg($('#seg-count'), 'count', (v) => {
  SETUP.count = +v;
  renderSeats();
});
seg($('#seg-speed'), 'speed', (v) => {
  SETUP.speed = v;
  $('#speed-btn').textContent = SPEED_LABEL[v];
});
$('#seats').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-type]');
  if (!b) return;
  SETUP.type[b.closest('.seat').dataset.color] = b.dataset.type;
  const group = b.closest('.seg');
  for (const button of group.querySelectorAll('button')) button.classList.toggle('on', button === b);
  syncSelection(group);
});
for (const box of document.querySelectorAll('[data-rule]')) {
  box.checked = SETUP.rules[box.dataset.rule];
  box.addEventListener('change', () => { SETUP.rules[box.dataset.rule] = box.checked; });
}
$('#speed-btn').addEventListener('click', () => {
  const keys = Object.keys(SPEEDS);
  SETUP.speed = keys[(keys.indexOf(SETUP.speed) + 1) % keys.length];
  $('#speed-btn').textContent = SPEED_LABEL[SETUP.speed];
  for (const b of document.querySelectorAll('#seg-speed button')) b.classList.toggle('on', b.dataset.speed === SETUP.speed);
  syncSelection($('#seg-speed'));
});

function hero() {
  const H = drawBoard($('#hero-board'));
  const demo = { red: [-1, 5, 20, 53], green: [-1, -1, 30, 10], yellow: [-1, 2, 44, 56], blue: [-1, -1, -1, 17] };
  for (const c of Rules.COLORS) demo[c].forEach((rel, i) => place(makeToken(H, c, i, false), Rules.pointAt(c, rel, i)));
}

$('#btn-start').addEventListener('click', () => startGame(Rules.SEATS[SETUP.count].map((c) => ({ color: c, computer: SETUP.type[c] === 'computer' }))));
const toSetup = () => {
  gen++;
  S = null;
  $('#result').classList.remove('open');
  stopConfetti();
  showScreen('setup');
};
$('#btn-menu').addEventListener('click', toSetup);
$('#btn-setup2').addEventListener('click', toSetup);
$('#btn-finish').addEventListener('click', endGame);
$('#btn-again').addEventListener('click', () => S && startGame(S.players));
for (const id of ['#btn-sound-setup', '#btn-sound-game']) {
  $(id).addEventListener('click', () => {
    soundOn = !soundOn;
    for (const x of ['#btn-sound-setup', '#btn-sound-game']) {
      $(x).textContent = soundOn ? '🔊' : '🔇';
      $(x).setAttribute('aria-pressed', String(soundOn));
    }
  });
}
function roll() {
  if (!S || !S.waitRoll) return;
  const w = S.waitRoll;
  S.waitRoll = null;
  w(1 + rnd(6));
}
$('#btn-dice').addEventListener('click', roll);
$('#die-box').addEventListener('click', roll);
document.addEventListener('keydown', (e) => {
  if (!S || e.target.closest('input, select, button')) return;
  if ((e.code === 'Space' || e.key === 'Enter') && S.waitRoll) {
    e.preventDefault();
    roll();
  } else if (/^[1-4]$/.test(e.key) && S.waitMove) {
    pick(S.state.turn, Number(e.key) - 1);
  }
});

renderSeats();
hero();
GameHelp.init(window.LudoHelp(() => (S ? S.state.rules : SETUP.rules)));
showFace(6, true);
})();
