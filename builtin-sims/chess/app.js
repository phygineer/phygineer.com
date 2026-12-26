'use strict';
/* Chess: board drawing, animation, input, clocks, the computer's turn and the turn loop.
   The rules live in rules.js and the computer player in ai.js. */
(async () => {
const $ = (s) => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const SPEEDS = { slow: 1.6, normal: 1, fast: 0.45 };
const SPEED_LABEL = { slow: 'Calm', normal: 'Normal', fast: 'Fast' };
const LEVEL_LABEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const CLOCKS = { none: null, '3+2': [3, 2], '5+0': [5, 0], '10+0': [10, 0], '15+10': [15, 10] };
const NAME = Rules.COLOR_NAME;
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// ---------- saved preferences ----------
// Settings are read once, before the page is drawn, from the desktop's storage for this app.
const kept = Object.fromEntries(await Promise.all(['setup', 'sound'].map(async (k) => [k, await Phy.store.get(k)])));
const store = {
  get(k) { try { return JSON.parse(kept[k]); } catch { return null; } },
  set(k, v) { Phy.store.set(k, JSON.stringify(v)); },
};
const SETUP = Object.assign({
  type: { w: 'human', b: 'computer' }, level: 'medium', speed: 'normal', clock: 'none', fen: '',
  rules: { takebacks: true, hints: true, showMoves: true, autoQueen: false, autoFlip: false },
}, store.get('setup') || {});
SETUP.rules = Object.assign({ takebacks: true, hints: true, showMoves: true, autoQueen: false, autoFlip: false }, SETUP.rules);
if (!LEVEL_LABEL[SETUP.level]) SETUP.level = 'medium';
if (!SPEEDS[SETUP.speed]) SETUP.speed = 'normal';
if (!(SETUP.clock in CLOCKS)) SETUP.clock = 'none';
const saveSetup = () => store.set('setup', SETUP);

// ---------- sound ----------
let audioCtx = null;
let soundOn = store.get('sound') !== false;
const wakeAudio = () => {
  if (!audioCtx) try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* no audio */ }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
};
document.addEventListener('pointerdown', wakeAudio, true);
document.addEventListener('keydown', wakeAudio, true);
function beep(freq, dur = 0.07, type = 'triangle', vol = 0.05, delay = 0) {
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
function knock(vol = 0.09, delay = 0) {
  if (!soundOn || !audioCtx) return;
  try {
    const t = audioCtx.currentTime + delay;
    const len = Math.floor(audioCtx.sampleRate * 0.06);
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    const src = audioCtx.createBufferSource();
    const f = audioCtx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 1400;
    const g = audioCtx.createGain();
    g.gain.value = vol;
    src.buffer = buf;
    src.connect(f).connect(g).connect(audioCtx.destination);
    src.start(t);
  } catch { /* optional */ }
}
const sfx = {
  move: () => { knock(0.1); beep(180, 0.05, 'sine', 0.03); },
  capture: () => { knock(0.16); knock(0.1, 0.05); beep(140, 0.1, 'triangle', 0.04); },
  castle: () => { knock(0.1); knock(0.1, 0.11); },
  check: () => { beep(660, 0.09, 'sine', 0.05); beep(880, 0.12, 'sine', 0.045, 0.09); },
  promote: () => [523, 659, 784].forEach((f, i) => beep(f, 0.12, 'sine', 0.045, i * 0.07)),
  illegal: () => beep(150, 0.12, 'square', 0.03),
  select: () => beep(420, 0.03, 'sine', 0.025),
  tick: () => beep(1000, 0.03, 'square', 0.02),
  win: () => [523, 659, 784, 1046].forEach((f, i) => beep(f, 0.22, 'sine', 0.05, i * 0.13)),
  draw: () => [392, 392, 523].forEach((f, i) => beep(f, 0.18, 'sine', 0.04, i * 0.14)),
  lose: () => [392, 330, 262].forEach((f, i) => beep(f, 0.22, 'triangle', 0.045, i * 0.15)),
};

// ---------- svg helpers and the Staunton pieces ----------
function el(tag, attrs = {}, parent = null) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.append(n);
  return n;
}
const FOOT = '<path d="M27 83 C28 79 31 77 35 77 H65 C69 77 72 79 73 83 Z"/><path d="M19 91 C19 86 23 83 28 83 H72 C77 83 81 86 81 91 Z"/><path d="M17 91 H83 V93 C83 95 81 96.5 79 96.5 H21 C19 96.5 17 95 17 93 Z"/>';
const SHAPES = {
  p: '<path d="M33 83 C35 73 40 66 43 60 H57 C60 66 65 73 67 83 Z"/>' + FOOT + '<ellipse cx="50" cy="59" rx="14" ry="4.4"/><circle cx="50" cy="42" r="13.5"/>',
  r: '<path d="M31 83 L35 47 H65 L69 83 Z"/>' + FOOT + '<rect x="30" y="72" width="40" height="6" rx="2.5"/><path d="M28 43 V20 H38 V27 H45 V20 H55 V27 H62 V20 H72 V43 Z"/><rect x="29" y="41" width="42" height="7" rx="2.5"/>',
  n: '<path d="M33 79 C31 66 37 57 46 50 C40 52 33 54 28 52 C22 50 20 44 24 39 C28 33 34 28 40 22 L41 12 L48 18 C53 16 58 16 62 18 C73 23 79 36 78 50 C77 62 73 71 71 79 Z"/>' + FOOT,
  b: '<path d="M35 83 C37 72 41 64 44 58 H56 C59 64 63 72 65 83 Z"/>' + FOOT + '<circle cx="50" cy="13" r="5"/><path d="M50 17 C38 27 33 38 37 47 Q40 53 50 53 Q60 53 63 47 C67 38 62 27 50 17 Z"/><ellipse cx="50" cy="56" rx="15" ry="4.6"/>',
  q: '<path d="M34 83 C37 72 41 62 42 54 H58 C59 62 63 72 66 83 Z"/>' + FOOT + '<path d="M28 25 L36 50 H64 L72 25 L61 39 L58 19 L52.5 36 L50 13 L47.5 36 L42 19 L39 39 Z"/><circle cx="28" cy="24" r="4"/><circle cx="42" cy="18" r="4"/><circle cx="50" cy="12" r="4.2"/><circle cx="58" cy="18" r="4"/><circle cx="72" cy="24" r="4"/><ellipse cx="50" cy="53" rx="16" ry="4.6"/>',
  k: '<path d="M34 83 C37 72 41 62 42 55 H58 C59 62 63 72 66 83 Z"/>' + FOOT + '<path d="M47 7 H53 V13 H59 V19 H53 V30 H47 V19 H41 V13 H47 Z"/><path d="M35 51 C29 41 33 30 43 29 C46.5 29 48.8 31 50 33.5 C51.2 31 53.5 29 57 29 C67 30 71 41 65 51 Z"/><ellipse cx="50" cy="54" rx="16" ry="4.6"/>',
};
const DETAILS = {
  p: '',
  r: '<path d="M37 56 H63 M36 64 H64"/>',
  n: '<path d="M58 21 C68 28 72 40 70 58 M27 47 H33 M44 50 C48 47 51 44 52 40"/>',
  b: '<path d="M55 28 L46 41"/>',
  q: '<path d="M38 47 H62"/>',
  k: '<path d="M38 46 H62 M50 34 V46"/>',
};
function pieceSymbol(color, t) {
  const W = color === 'w';
  const eye = t === 'n' ? `<circle cx="43" cy="30" r="2.8" fill="${W ? '#2b241c' : '#efe5cf'}"/><circle cx="30.5" cy="44" r="1.7" fill="${W ? '#2b241c' : '#efe5cf'}"/>` : '';
  return `<symbol id="pc-${color}${t}" viewBox="0 0 100 100" overflow="visible">
    <ellipse cx="50" cy="95" rx="32" ry="4.5" fill="#000" opacity=".22"/>
    <g fill="url(#grad-${color})" stroke="${W ? '#2b241c' : '#040302'}" stroke-width="2.6" stroke-linejoin="round">${SHAPES[t]}</g>
    <g fill="none" stroke="${W ? '#5b4a37' : '#d9cdb5'}" stroke-width="2.2" stroke-linecap="round" opacity="${W ? 0.75 : 0.6}">${DETAILS[t]}</g>${eye}
    <g fill="url(#gloss)" stroke="none" opacity="${W ? 0.5 : 0.35}">${SHAPES[t]}</g>
  </symbol>`;
}
function buildDefs() {
  $('#defs').innerHTML = `<defs>
    <linearGradient id="grad-w" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#f4ecda"/><stop offset="1" stop-color="#c7b796"/></linearGradient>
    <linearGradient id="grad-b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6d655c"/><stop offset=".4" stop-color="#36302a"/><stop offset="1" stop-color="#0e0c0a"/></linearGradient>
    <linearGradient id="gloss" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".22" stop-color="#fff" stop-opacity=".55"/><stop offset=".34" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <linearGradient id="frame" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7a5434"/><stop offset=".5" stop-color="#5b3c23"/><stop offset="1" stop-color="#3b2614"/></linearGradient>
    <linearGradient id="sq-light" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6ead0"/><stop offset="1" stop-color="#ead8b4"/></linearGradient>
    <linearGradient id="sq-dark" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#bf9168"/><stop offset="1" stop-color="#a87b52"/></linearGradient>
    <radialGradient id="check-glow"><stop offset="0" stop-color="#ff2d2d" stop-opacity=".95"/><stop offset=".55" stop-color="#e02020" stop-opacity=".55"/><stop offset="1" stop-color="#e02020" stop-opacity="0"/></radialGradient>
    <pattern id="grain" width="120" height="14" patternUnits="userSpaceOnUse"><path d="M0 4 Q30 1 60 5 T120 4 M0 10 Q40 13 80 9 T120 11" fill="none" stroke="#000" stroke-opacity=".05" stroke-width="1.4"/></pattern>
    <marker id="arrowhead" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="#1f6fd1"/></marker>
    <filter id="lift" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="10" stdDeviation="6" flood-color="#000" flood-opacity=".35"/></filter>
    ${['w', 'b'].map((c) => 'pnbrqk'.split('').map((t) => pieceSymbol(c, t)).join('')).join('')}
  </defs>`;
}
const pieceUse = (p, size = 100) => `<svg viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true"><use href="#pc-${Rules.colorOf(p)}${p.toLowerCase()}"/></svg>`;

/** Draw an empty board with frame into an svg and return its layers. */
function drawBoard(svg) {
  svg.replaceChildren();
  el('rect', { x: -34, y: -34, width: 868, height: 868, rx: 26, fill: 'url(#frame)' }, svg);
  el('rect', { x: -34, y: -34, width: 868, height: 868, rx: 26, fill: 'url(#grain)' }, svg);
  el('rect', { x: -6, y: -6, width: 812, height: 812, rx: 6, fill: '#2a1a0d', opacity: 0.55 }, svg);
  const squares = el('g', {}, svg);
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    el('rect', { x: c * 100, y: r * 100, width: 100, height: 100, fill: (r + c) % 2 ? 'url(#sq-dark)' : 'url(#sq-light)' }, squares);
  }
  el('rect', { x: 0, y: 0, width: 800, height: 800, fill: 'url(#grain)' }, squares);
  const layers = {
    coords: el('g', { 'font-family': 'Georgia, serif', 'font-size': 21, 'font-weight': 700, fill: '#f3e5c8', 'text-anchor': 'middle', 'aria-hidden': 'true' }, svg),
    marks: el('g', {}, svg),
    pieces: el('g', {}, svg),
    dots: el('g', { 'pointer-events': 'none' }, svg),
    arrows: el('g', { 'pointer-events': 'none' }, svg),
    fx: el('g', { 'pointer-events': 'none' }, svg),
    cursor: el('g', { 'pointer-events': 'none' }, svg),
    drag: el('g', { 'pointer-events': 'none' }, svg),
  };
  return layers;
}
function drawCoords(L, orient) {
  L.coords.replaceChildren();
  for (let i = 0; i < 8; i++) {
    const file = orient === 'w' ? Rules.FILES[i] : Rules.FILES[7 - i];
    const rank = orient === 'w' ? 8 - i : i + 1;
    el('text', { x: i * 100 + 50, y: 825 }, L.coords).textContent = file;
    el('text', { x: i * 100 + 50, y: -12 }, L.coords).textContent = file;
    el('text', { x: -18, y: i * 100 + 57 }, L.coords).textContent = rank;
    el('text', { x: 818, y: i * 100 + 57 }, L.coords).textContent = rank;
  }
}
const xyOf = (sq, orient) => {
  const r = sq >> 3, c = sq & 7;
  return orient === 'w' ? [c * 100, r * 100] : [(7 - c) * 100, (7 - r) * 100];
};
function pieceNode(p, sq, orient, parent) {
  const g = el('g', { class: 'pc', 'data-sq': sq }, parent);
  el('use', { href: `#pc-${Rules.colorOf(p)}${p.toLowerCase()}`, width: 100, height: 100 }, g);
  const [x, y] = xyOf(sq, orient);
  g.style.transform = `translate(${x}px, ${y}px)`;
  return g;
}

// ---------- game state ----------
let S = null; // the game in progress
let gen = 0; // bumped whenever pending work (computer turns, animations) must be abandoned
const board = $('#board');
let L = null;

const current = () => Rules.current(S.game);
const shownIndex = () => (S.view === null ? S.game.moves.length : S.view);
const shownPos = () => S.game.positions[shownIndex()];
const isComputer = (c) => S.players[c] === 'computer';
const humans = () => ['w', 'b'].filter((c) => !isComputer(c));
const pace = () => SPEEDS[SETUP.speed] * (REDUCED ? 0.3 : 1);
const live = () => S && !S.over && S.view === null;
const humanToMove = () => live() && !isComputer(current().turn) && !S.busy;

// ---------- feedback ----------
let toastT = 0;
function toast(text, ms = 1400) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), ms);
}
const say = (text) => { $('#sr').textContent = ''; setTimeout(() => { $('#sr').textContent = text; }, 30); };
function explain(text) {
  if (!text) return;
  $('#tray-sub').textContent = text;
  say(text);
  sfx.illegal();
  board.animate?.([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(0)' }], { duration: REDUCED ? 1 : 220 });
}
function describeMove(m) {
  const who = NAME[m.color];
  if (m.flag === Rules.CASTLE_K) return `${who} castles king side`;
  if (m.flag === Rules.CASTLE_Q) return `${who} castles queen side`;
  let s = `${who} ${Rules.NAMES[m.piece.toLowerCase()]} ${Rules.sqName(m.from)} to ${Rules.sqName(m.to)}`;
  if (m.captured) s += `, takes ${Rules.NAMES[m.captured.toLowerCase()]}${m.flag === Rules.EP ? ' en passant' : ''}`;
  if (m.promo) s += `, promotes to ${Rules.NAMES[m.promo]}`;
  if (m.san.endsWith('#')) s += ', checkmate';
  else if (m.san.endsWith('+')) s += ', check';
  return s;
}

// ---------- rendering ----------
function renderPieces(anim) {
  const pos = shownPos();
  L.pieces.replaceChildren();
  if (!drag) L.drag.replaceChildren(); // a piece lifted by a finished drag
  const nodes = {};
  const mine = humanToMove() ? current().turn : null;
  for (let s = 0; s < 64; s++) {
    const p = pos.board[s];
    if (!p) continue;
    nodes[s] = pieceNode(p, s, S.orient, L.pieces);
    if (mine && Rules.colorOf(p) === mine) nodes[s].classList.add('mine');
  }
  if (!anim || REDUCED) return Promise.resolve();
  const dur = anim.duration;
  const slide = (node, from, to) => {
    const [x0, y0] = xyOf(from, S.orient), [x1, y1] = xyOf(to, S.orient);
    node.parentNode.append(node); // moving piece on top
    return node.animate([{ transform: `translate(${x0}px, ${y0}px)` }, { transform: `translate(${x1}px, ${y1}px)` }], { duration: dur, easing: 'cubic-bezier(.3,.7,.3,1)' }).finished.catch(() => {});
  };
  const m = anim.move;
  const jobs = [];
  if (nodes[m.to]) jobs.push(slide(nodes[m.to], m.from, m.to));
  if (m.flag === Rules.CASTLE_K || m.flag === Rules.CASTLE_Q) {
    const hop = { 62: [63, 61], 58: [56, 59], 6: [7, 5], 2: [0, 3] }[m.to];
    if (nodes[hop[1]]) jobs.push(slide(nodes[hop[1]], hop[0], hop[1]));
  }
  if (m.captured) {
    const cs = m.flag === Rules.EP ? m.to + (m.color === 'w' ? 8 : -8) : m.to;
    const ghost = pieceNode(m.captured, cs, S.orient, L.fx);
    if (m.flag !== Rules.EP) L.pieces.append(nodes[m.to]);
    const [x, y] = xyOf(cs, S.orient);
    jobs.push(ghost.animate([{ opacity: 1, transform: `translate(${x}px, ${y}px)` }, { opacity: 1, offset: 0.55, transform: `translate(${x}px, ${y}px)` }, { opacity: 0, transform: `translate(${x + 10}px, ${y + 30}px) scale(.8)` }], { duration: dur * 1.3, easing: 'ease-in' }).finished.catch(() => {}).then(() => ghost.remove()));
  }
  return Promise.all(jobs);
}

function renderMarks() {
  const pos = shownPos();
  const idx = shownIndex();
  L.marks.replaceChildren();
  L.dots.replaceChildren();
  L.arrows.replaceChildren();
  const box = (sq, attrs) => { const [x, y] = xyOf(sq, S.orient); return el('rect', Object.assign({ x, y, width: 100, height: 100 }, attrs), L.marks); };
  const last = S.game.moves[idx - 1];
  if (last) {
    for (const sq of [last.from, last.to]) {
      box(sq, { fill: '#f6c94c', 'fill-opacity': 0.5 });
      const [x, y] = xyOf(sq, S.orient);
      el('path', { d: `M${x} ${y} h18 L${x} ${y + 18} Z`, fill: '#8a6410', 'fill-opacity': 0.55 }, L.marks); // a corner tag, not only colour
    }
  }
  if (Rules.inCheck(pos)) {
    const k = pos.kings[pos.turn];
    const [x, y] = xyOf(k, S.orient);
    el('circle', { cx: x + 50, cy: y + 50, r: 52, fill: 'url(#check-glow)' }, L.marks);
    el('rect', { x: x + 4, y: y + 4, width: 92, height: 92, rx: 8, fill: 'none', stroke: '#b3261e', 'stroke-width': 5, 'stroke-dasharray': '14 8' }, L.marks);
  }
  if (S.selected !== null && S.view === null) {
    box(S.selected, { fill: '#195c47', 'fill-opacity': 0.42 });
    const [x, y] = xyOf(S.selected, S.orient);
    el('rect', { x: x + 3, y: y + 3, width: 94, height: 94, fill: 'none', stroke: '#fffdf7', 'stroke-width': 4, rx: 4 }, L.marks);
    if (S.rules.showMoves) {
      for (const m of S.legal.filter((mm) => mm.from === S.selected)) {
        if (m.promo && m.promo !== 'q') continue;
        const [tx, ty] = xyOf(m.to, S.orient);
        if (m.captured) el('circle', { cx: tx + 50, cy: ty + 50, r: 44, fill: 'none', stroke: '#14261f', 'stroke-opacity': 0.42, 'stroke-width': 8 }, L.dots);
        else el('circle', { cx: tx + 50, cy: ty + 50, r: 15, fill: '#14261f', 'fill-opacity': 0.32 }, L.dots);
      }
    }
  }
  if (S.hover !== null && S.hover !== undefined) {
    const [x, y] = xyOf(S.hover, S.orient);
    el('rect', { x: x + 3, y: y + 3, width: 94, height: 94, fill: 'none', stroke: '#fffdf7', 'stroke-width': 6, 'stroke-opacity': 0.8 }, L.dots);
  }
  if (S.hint && S.view === null && S.hint.ply === S.game.moves.length) {
    const [x0, y0] = xyOf(S.hint.from, S.orient), [x1, y1] = xyOf(S.hint.to, S.orient);
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
    el('line', { x1: x0 + 50, y1: y0 + 50, x2: x1 + 50 - (dx / len) * 22, y2: y1 + 50 - (dy / len) * 22, stroke: '#1f6fd1', 'stroke-width': 16, 'stroke-linecap': 'round', 'stroke-opacity': 0.82, 'marker-end': 'url(#arrowhead)' }, L.arrows);
  }
  renderCursor();
}
function renderCursor() {
  L.cursor.replaceChildren();
  const [x, y] = xyOf(S.cursor, S.orient);
  el('rect', { class: 'cursor', x: x + 4, y: y + 4, width: 92, height: 92, rx: 6, fill: 'none', stroke: '#1f6fd1', 'stroke-width': 7 }, L.cursor);
}

function capturedBy(color) {
  return S.game.moves.slice(0, shownIndex()).filter((m) => m.color === color && m.captured).map((m) => m.captured)
    .sort((a, b) => Rules.VALUE[b.toLowerCase()] - Rules.VALUE[a.toLowerCase()]);
}
const fmtClock = (ms) => {
  ms = Math.max(0, ms);
  if (ms < 20000) return `${Math.floor(ms / 1000)}.${Math.floor((ms % 1000) / 100)}`;
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
function renderPlayers() {
  const pos = shownPos();
  const mat = Rules.material(pos);
  const st = S.status;
  const order = S.orient === 'w' ? ['b', 'w'] : ['w', 'b'];
  $('#players').innerHTML = order.map((c) => {
    const who = isComputer(c) ? `Computer · ${LEVEL_LABEL[S.level]}` : (humans().length === 1 ? 'You' : 'Player');
    const caps = capturedBy(c);
    const diff = mat[c] - mat[Rules.other(c)];
    const toMove = !S.over && current().turn === c;
    const tag = toMove ? (st && st.check ? '<span class="tag check">in check</span>' : '<span class="tag">to move</span>') : '';
    const clock = S.clock ? `<span class="clock${toMove && S.clock.started ? ' run' : ''}${S.clock[c] < 20000 ? ' low' : ''}" id="clock-${c}" aria-label="${NAME[c]} clock">${fmtClock(S.clock[c])}</span>` : '';
    return `<div class="player${toMove ? ' on' : ''}" aria-label="${NAME[c]}, ${who}${toMove ? ', to move' : ''}">
      <svg class="avatar" viewBox="0 0 100 100" aria-hidden="true"><use href="#pc-${c}k"/></svg>
      <b>${NAME[c]} · ${who}${tag}</b>
      ${clock}
      <span class="caps" aria-label="Captured: ${caps.length ? caps.map((p) => Rules.NAMES[p.toLowerCase()]).join(', ') : 'nothing'}">${caps.map((p) => pieceUse(p, 18)).join('')}${diff > 0 ? `<em>+${diff}</em>` : ''}</span>
    </div>`;
  }).join('');
}
function updateClocks() {
  if (!S || !S.clock) return;
  for (const c of ['w', 'b']) {
    const n = document.getElementById(`clock-${c}`);
    if (!n) continue;
    n.textContent = fmtClock(S.clock[c]);
    n.classList.toggle('low', S.clock[c] < 20000);
    n.classList.toggle('run', !S.over && S.clock.started && current().turn === c);
  }
}

function renderMoves() {
  const ol = $('#moves');
  const moves = S.game.moves;
  const idx = shownIndex();
  if (!moves.length) {
    ol.innerHTML = '<li><span class="empty">No moves yet.</span></li>';
  } else {
    const start = S.game.positions[0];
    // one row per move number: number, White's move, Black's move
    const html = [];
    let n = start.fullmove;
    let k = 0;
    const btn = (j) => (j < moves.length ? `<button type="button" data-ply="${j + 1}" aria-label="Move ${Math.floor((j + (start.turn === 'b' ? 1 : 0)) / 2) + start.fullmove}, ${NAME[moves[j].color]}: ${moves[j].san}"${idx === j + 1 ? ' aria-current="true"' : ''}>${moves[j].san}</button>` : '<span></span>');
    if (start.turn === 'b') { html.push(`<li><span class="n">${n}.</span><span class="n">…</span>${btn(0)}</li>`); k = 1; n++; }
    for (; k < moves.length; k += 2) { html.push(`<li><span class="n">${n}.</span>${btn(k)}${btn(k + 1)}</li>`); n++; }
    ol.innerHTML = html.join('');
    const cur = ol.querySelector('[aria-current=true]');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
    else ol.scrollTop = ol.scrollHeight;
  }
  $('#nav-first').disabled = idx === 0;
  $('#nav-prev').disabled = idx === 0;
  $('#nav-next').disabled = idx === moves.length;
  $('#nav-last').disabled = idx === moves.length;
}

function renderStatus() {
  const pos = current();
  const st = S.status;
  let title, sub = '';
  if (S.over) {
    title = S.over.result === '*' ? 'Game stopped' : S.over.winner ? `${NAME[S.over.winner]} wins` : 'Draw';
    sub = S.over.text;
  } else if (S.thinking) {
    title = `${NAME[pos.turn]} is thinking`;
    sub = st.check ? 'Its king is in check.' : `Computer · ${LEVEL_LABEL[S.level]}`;
  } else {
    title = `${st.check ? 'Check! ' : ''}${NAME[pos.turn]} to move`;
    sub = isComputer(pos.turn) ? '' : st.check ? 'Your king is in check: move it, block, or capture the attacker.' : S.hintText || 'Drag a piece, or tap it and then tap a square.';
  }
  $('#tray-title').innerHTML = title + (S.thinking ? '<span class="thinking" aria-hidden="true"><i></i><i></i><i></i></span>' : '');
  if (!S.keepSub) $('#tray-sub').textContent = sub;
  S.keepSub = false;
  $('#pill-text').textContent = S.over ? `${title} · ${S.over.result}` : title;
  const dot = $('#turn-pill i');
  dot.className = S.over ? (S.over.winner || 'w') : pos.turn;
  $('#turn-pill').classList.toggle('check', !S.over && !!st.check);
  // review banner
  $('#review').hidden = S.view === null;
  if (S.view !== null) $('#review-text').textContent = S.view === 0 ? 'Starting position' : `After ${S.game.moves[S.view - 1].san}`;
  renderActions();
}

function renderActions() {
  const st = S.status;
  const pos = current();
  const hs = humans();
  const myTurn = humanToMove();
  // Undo
  let undoOk = S.rules.takebacks && !S.over && hs.length > 0 && !S.busy;
  if (undoOk && hs.length === 1) undoOk = S.game.moves.some((m) => m.color === hs[0]);
  else if (undoOk) undoOk = S.game.moves.length > 0;
  $('#btn-undo').disabled = !undoOk;
  $('#btn-undo').hidden = !S.rules.takebacks;
  $('#btn-hint').disabled = !(S.rules.hints && myTurn && !S.hinting);
  $('#btn-hint').hidden = !S.rules.hints;
  // Draw: claim if entitled, otherwise offer
  const claim = !S.over && st.claim && !isComputer(pos.turn) && S.view === null;
  const drawBtn = $('#btn-draw');
  drawBtn.innerHTML = claim ? '<span aria-hidden="true">½</span>Claim' : '<span aria-hidden="true">½</span>Draw';
  drawBtn.title = claim ? `Claim a draw (${st.claim})` : 'Offer a draw';
  drawBtn.classList.toggle('on', !!claim);
  drawBtn.disabled = S.over || hs.length === 0 || (!claim && (!myTurn || S.game.moves.length < 2 || S.offerBlockedUntil > S.game.moves.length));
  const res = $('#btn-resign');
  res.disabled = !!S.over;
  if (!S.resignArmed) res.innerHTML = hs.length ? '<span aria-hidden="true">⚑</span>Resign' : '<span aria-hidden="true">■</span>Stop';
  // claim offer strip
  const offer = $('#offer');
  if (claim && !S.offer) {
    offer.hidden = false;
    offer.innerHTML = `<span>${NAME[pos.turn]} may claim a draw by the ${st.claim}.</span><span class="grow"></span><button class="btn" type="button" data-claim>Claim draw</button>`;
  } else if (S.offer && !S.over) {
    offer.hidden = false;
    offer.innerHTML = `<span>${NAME[S.offer]} offers a draw. ${NAME[Rules.other(S.offer)]}, do you accept?</span><span class="grow"></span><button class="btn" type="button" data-accept>Accept</button><button class="btn" type="button" data-decline>Decline</button>`;
  } else offer.hidden = true;
}

function renderAll(anim) {
  S.status = Rules.status(S.game);
  S.legal = Rules.legalMoves(current());
  drawCoords(L, S.orient);
  const p = renderPieces(anim);
  renderMarks();
  renderPlayers();
  renderMoves();
  renderStatus();
  return p;
}

// ---------- the computer: a Worker built from the same source, or time slices on this page ----------
let worker = null, workerBroken = false, pending = null, reqId = 0, sliceToken = 0;
function getWorker() {
  if (worker || workerBroken) return worker;
  try {
    const src = `'use strict';\nconst Rules = ${Rules.factorySource}();\nconst AI = ${AI.fastSource()}(Rules);\nonmessage = (e) => { let res; try { res = AI.think(e.data.opts); } catch (err) { res = { error: String(err && err.message || err) }; } postMessage({ id: e.data.id, res }); };`;
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    worker = new Worker(url);
    worker.onmessage = (e) => {
      if (!pending || e.data.id !== pending.id) return;
      const p = pending;
      pending = null;
      if (e.data.res && e.data.res.error) { workerBroken = true; dropWorker(); runSliced(p.opts).then(p.resolve); } else p.resolve(e.data.res);
    };
    worker.onerror = (e) => {
      if (e && e.preventDefault) e.preventDefault();
      workerBroken = true;
      const p = pending;
      pending = null;
      dropWorker();
      if (p) runSliced(p.opts).then(p.resolve);
    };
  } catch {
    workerBroken = true;
    worker = null;
  }
  return worker;
}
function dropWorker() {
  if (worker) try { worker.terminate(); } catch { /* gone */ }
  worker = null;
}
/** Stop any search in progress (its promise resolves with null). */
function cancelThinking() {
  sliceToken++;
  if (pending) {
    const p = pending;
    pending = null;
    dropWorker();
    p.resolve(null);
  }
}
function runSliced(opts) {
  const token = ++sliceToken;
  const it = AI.searchGen(opts);
  return new Promise((resolve) => {
    const step = () => {
      if (token !== sliceToken) return resolve(null);
      const until = performance.now() + 12;
      let r;
      do r = it.next(); while (!r.done && performance.now() < until);
      if (r.done) resolve(r.value);
      else setTimeout(step, 0);
    };
    step();
  });
}
function think(opts) {
  cancelThinking();
  return new Promise((resolve) => {
    const w = getWorker();
    if (w) {
      pending = { id: ++reqId, resolve, opts };
      try { w.postMessage({ id: reqId, opts }); } catch { pending = null; workerBroken = true; dropWorker(); runSliced(opts).then(resolve); }
    } else runSliced(opts).then(resolve);
  });
}
function searchOpts(level, timeMs) {
  const pos = current();
  const prev = S.game.positions.slice(Math.max(0, S.game.positions.length - 1 - pos.halfmove), -1);
  return { fen: Rules.toFEN(pos), history: prev.map((p) => [p.hashLo, p.hashHi]), level, timeMs, seed: (Math.random() * 4294967296) >>> 0 };
}
function computerBudget(color) {
  const base = AI.LEVELS[S.level].time;
  if (!S.clock) return base;
  const left = S.clock[color], inc = S.clock.inc;
  return Math.max(120, Math.min(base, left / 30 + inc * 0.7));
}

// ---------- turn loop ----------
async function nextTurn() {
  if (!S || S.over) return;
  const g = gen;
  if (S.rules.autoFlip && humans().length === 2 && S.orient !== current().turn) {
    S.orient = current().turn;
  }
  await Promise.resolve();
  if (g !== gen) return;
  renderAll();
  const st = S.status;
  if (st.over) return finishGame({ result: st.result, winner: st.winner, reason: st.reason });
  const turn = current().turn;
  if (!isComputer(turn)) {
    say(`${NAME[turn]} to move${st.check ? ', in check' : ''}.`);
    return;
  }
  S.thinking = true;
  renderStatus();
  const t0 = performance.now();
  const res = await think(searchOpts(S.level, computerBudget(turn)));
  if (g !== gen || !S) return;
  const wait = { slow: 900, normal: 420, fast: 80 }[SETUP.speed] * (REDUCED ? 0.3 : 1) - (performance.now() - t0);
  if (wait > 0) await sleep(wait);
  if (g !== gen || !S) return;
  S.thinking = false;
  if (!res) return;
  S.lastScore[turn] = res.score;
  if (st.claim && res.score <= 0) {
    toast(`${NAME[turn]} claims a draw`);
    return finishGame({ result: '1/2-1/2', winner: null, reason: st.claim });
  }
  const m = S.legal.find((x) => x.from === res.from && x.to === res.to && (x.promo || '') === (res.promo || ''));
  if (!m) return; // cannot happen: the search only returns legal moves
  await commitMove(m, true);
}

async function commitMove(m, animate) {
  const g = gen;
  const mover = current().turn;
  S.busy = true;
  S.game = Rules.play(S.game, m);
  const rec = S.game.moves[S.game.moves.length - 1];
  S.selected = null;
  S.hover = null;
  S.hint = null;
  S.hintText = '';
  if (S.offer && S.offer !== mover) { S.offer = null; } // moving instead of answering declines the offer
  if (S.clock) {
    if (!S.clock.started) { S.clock.started = true; S.clock.last = performance.now(); } else S.clock[mover] += S.clock.inc;
    S.clock.last = performance.now();
  }
  // sound and words
  if (rec.san.includes('#')) sfx.check();
  else if (rec.san.includes('+')) { sfx.check(); toast('Check!', 900); } else if (rec.flag === Rules.CASTLE_K || rec.flag === Rules.CASTLE_Q) { sfx.castle(); toast('Castled', 800); } else if (rec.captured) sfx.capture();
  else sfx.move();
  if (rec.promo) { sfx.promote(); toast(`Promoted to a ${Rules.NAMES[rec.promo]}`, 1100); }
  if (rec.flag === Rules.EP) toast('En passant!', 1000);
  say(describeMove(rec));
  const dur = animate ? (isComputer(mover) ? 280 * pace() : 170) : 0;
  const wasViewing = S.view !== null;
  const p = renderAll(dur && !wasViewing ? { move: rec, duration: dur } : null);
  await p;
  if (g !== gen || !S) return;
  S.busy = false;
  renderActions();
  renderPieces(); // refresh grab cursors
  nextTurn();
}

/** A human tries from -> to. */
async function tryMove(from, to, animate) {
  if (!humanToMove()) return;
  const pos = current();
  const options = S.legal.filter((m) => m.from === from && m.to === to);
  if (!options.length) {
    explain(Rules.explainIllegal(pos, from, to));
    S.selected = null;
    renderMarks();
    return;
  }
  let move = options[0];
  if (options.length > 1) {
    let promo = 'q';
    if (!S.rules.autoQueen) {
      const g = gen;
      S.selected = from;
      renderMarks();
      promo = await pickPromotion(pos.turn);
      if (g !== gen || !S) return;
      if (!promo) { S.selected = null; renderAll(); return; }
    }
    move = options.find((m) => m.promo === promo);
  }
  await commitMove(move, animate);
}

function pickPromotion(color) {
  return new Promise((resolve) => {
    const box = $('#promo');
    const opts = $('#promo-opts');
    opts.innerHTML = 'qrbn'.split('').map((t) => `<button type="button" data-promo="${t}" aria-label="${Rules.NAMES[t]}">${pieceUse(color === 'w' ? t.toUpperCase() : t, 64)}</button>`).join('');
    box.hidden = false;
    opts.querySelector('button').focus();
    const done = (v) => {
      box.hidden = true;
      box.removeEventListener('click', onClick);
      box.removeEventListener('keydown', onKey);
      S && (S.promoCancel = null);
      board.focus({ preventScroll: true });
      resolve(v);
    };
    const onClick = (e) => {
      const b = e.target.closest('[data-promo]');
      if (b) done(b.dataset.promo);
      else if (e.target.closest('#promo-cancel') || e.target === box) done(null);
    };
    const onKey = (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') done(null);
      else if (/^[qrbn]$/i.test(e.key)) done(e.key.toLowerCase());
    };
    box.addEventListener('click', onClick);
    box.addEventListener('keydown', onKey);
    S.promoCancel = () => done(null);
  });
}

// ---------- pointer input: drag and drop, or tap then tap ----------
let drag = null;
function svgPoint(e) {
  const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(board.getScreenCTM().inverse());
  return [pt.x, pt.y];
}
function squareAt(x, y) {
  if (x < 0 || y < 0 || x >= 800 || y >= 800) return -1;
  const c = Math.floor(x / 100), r = Math.floor(y / 100);
  return S.orient === 'w' ? r * 8 + c : (7 - r) * 8 + (7 - c);
}
function select(sq) {
  S.selected = sq;
  S.cursor = sq;
  if (!S.legal.some((m) => m.from === sq)) {
    const p = current().board[sq];
    const name = Rules.NAMES[p.toLowerCase()];
    const pinned = Rules.pseudoMoves(current()).some((m) => m.from === sq);
    const why = Rules.inCheck(current()) ? `Your king is in check, and this ${name} cannot help. Move the king, block or capture the attacker.`
      : pinned ? `That ${name} is pinned: any move would leave your king in check.` : `That ${name} has no legal moves right now.`;
    S.keepSub = true;
    $('#tray-sub').textContent = why;
    say(why);
  } else sfx.select();
  renderMarks();
}
function notReadyReason() {
  if (!S) return '';
  if (S.over) return 'The game is over. Use Play again or the move list to look back.';
  if (S.view !== null) return 'You are looking at an earlier position. Press "Back to game" to play on.';
  if (S.busy) return '';
  if (isComputer(current().turn)) return 'Please wait: the computer is thinking.';
  return '';
}
board.addEventListener('pointerdown', (e) => {
  if (!S || e.button > 0) return;
  board.classList.remove('kbd');
  const [x, y] = svgPoint(e);
  const sq = squareAt(x, y);
  if (sq < 0) return;
  if (!humanToMove()) { const why = notReadyReason(); if (why) explain(why); return; }
  e.preventDefault();
  board.focus({ preventScroll: true });
  const pos = current();
  const p = pos.board[sq];
  if (S.selected !== null && S.selected !== sq && !(p && Rules.colorOf(p) === pos.turn)) {
    tryMove(S.selected, sq, true);
    return;
  }
  if (p && Rules.colorOf(p) === pos.turn) {
    const wasSelected = S.selected === sq;
    select(sq);
    const node = L.pieces.querySelector(`[data-sq="${sq}"]`);
    if (node) {
      drag = { from: sq, node, x0: x, y0: y, moved: false, wasSelected, id: e.pointerId };
      try { board.setPointerCapture(e.pointerId); } catch { /* fine */ }
    }
    return;
  }
  if (p) explain(`That is a ${NAME[Rules.colorOf(p)]} piece. It is ${NAME[pos.turn]}'s turn.`);
  else if (S.selected === null) { S.keepSub = true; S.cursor = sq; renderMarks(); }
});
board.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const [x, y] = svgPoint(e);
  if (!drag.moved && Math.hypot(x - drag.x0, y - drag.y0) < 10) return;
  if (!drag.moved) {
    drag.moved = true;
    L.drag.append(drag.node);
    drag.node.classList.add('lifted');
    drag.node.setAttribute('filter', 'url(#lift)');
  }
  drag.node.style.transform = `translate(${x - 50}px, ${y - 62}px) scale(1.08)`;
  const sq = squareAt(x, y);
  const hover = sq >= 0 && S.legal.some((m) => m.from === drag.from && m.to === sq) ? sq : null;
  if (hover !== S.hover) { S.hover = hover; renderMarks(); }
});
function endDrag(e, cancelled) {
  if (!drag || (e && e.pointerId !== drag.id)) return;
  const d = drag;
  drag = null;
  S.hover = null;
  if (!d.moved) {
    if (d.wasSelected) { S.selected = null; renderMarks(); }
    return;
  }
  const [x, y] = svgPoint(e);
  const sq = cancelled ? -1 : squareAt(x, y);
  if (sq === d.from || sq < 0) { renderPieces(); renderMarks(); return; }
  if (S.legal.some((m) => m.from === d.from && m.to === sq)) {
    renderPieces();
    tryMove(d.from, sq, false);
  } else {
    // slide back and explain
    const [fx, fy] = xyOf(d.from, S.orient);
    d.node.removeAttribute('filter');
    const back = d.node.animate([{ transform: d.node.style.transform }, { transform: `translate(${fx}px, ${fy}px)` }], { duration: REDUCED ? 1 : 160 });
    back.finished.catch(() => {}).then(() => { if (S) { renderPieces(); renderMarks(); } });
    d.node.style.transform = `translate(${fx}px, ${fy}px)`;
    explain(Rules.explainIllegal(current(), d.from, sq));
    S.selected = null;
  }
}
board.addEventListener('pointerup', (e) => endDrag(e, false));
board.addEventListener('pointercancel', (e) => endDrag(e, true));
board.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- keyboard ----------
function squareLabel(sq) {
  const p = shownPos().board[sq];
  return `${Rules.sqName(sq)}, ${p ? `${NAME[Rules.colorOf(p)]} ${Rules.NAMES[p.toLowerCase()]}` : 'empty'}`;
}
board.addEventListener('keydown', (e) => {
  if (!S) return;
  board.classList.add('kbd'); // show the keyboard cursor once the keyboard is in use
  const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  if (arrows[e.key]) {
    e.preventDefault();
    e.stopPropagation();
    let [dr, dc] = arrows[e.key];
    if (S.orient === 'b') { dr = -dr; dc = -dc; }
    const r = Math.min(7, Math.max(0, (S.cursor >> 3) + dr)), c = Math.min(7, Math.max(0, (S.cursor & 7) + dc));
    S.cursor = r * 8 + c;
    renderCursor();
    say(squareLabel(S.cursor) + (S.selected !== null && S.legal.some((m) => m.from === S.selected && m.to === S.cursor) ? ', legal move' : ''));
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    e.stopPropagation();
    if (!humanToMove()) { explain(notReadyReason()); return; }
    const pos = current();
    const p = pos.board[S.cursor];
    if (S.selected !== null && S.cursor === S.selected) { S.selected = null; renderMarks(); say('Put down.'); return; }
    if (p && Rules.colorOf(p) === pos.turn) {
      select(S.cursor);
      const n = S.legal.filter((m) => m.from === S.cursor && (!m.promo || m.promo === 'q')).length;
      say(`Picked up ${Rules.NAMES[p.toLowerCase()]} on ${Rules.sqName(S.cursor)}. ${n} legal move${n === 1 ? '' : 's'}.`);
    } else if (S.selected !== null) tryMove(S.selected, S.cursor, true);
    else explain(p ? `It is ${NAME[pos.turn]}'s turn.` : 'Pick up one of your pieces first.');
  } else if (e.key === 'Escape') {
    if (S.selected !== null) { S.selected = null; renderMarks(); say('Cancelled.'); }
  }
});
document.addEventListener('keydown', (e) => {
  if (!S || !$('#screen-game').classList.contains('active')) return;
  if (e.target.closest('input, textarea, select, dialog') || e.ctrlKey && e.key !== 'z' || e.metaKey || e.altKey) return;
  const k = e.key;
  if (k === 'ArrowLeft') { e.preventDefault(); review(shownIndex() - 1); } else if (k === 'ArrowRight') { e.preventDefault(); review(shownIndex() + 1); } else if (k === 'Home') { e.preventDefault(); review(0); } else if (k === 'End') { e.preventDefault(); review(S.game.moves.length); } else if (k === 'f' || k === 'F') flip();
  else if (k === 'u' || k === 'U' || (e.ctrlKey && k === 'z')) { e.preventDefault(); undoMove(); } else if (k === 'h' || k === 'H') hint();
});

// ---------- actions ----------
function review(i) {
  if (!S) return;
  const n = S.game.moves.length;
  i = Math.max(0, Math.min(n, i));
  const before = shownIndex();
  S.view = i === n ? null : i;
  S.selected = null;
  const anim = i === before + 1 && i > 0 ? { move: S.game.moves[i - 1], duration: 160 } : null;
  renderPieces(anim);
  renderMarks();
  renderPlayers();
  renderMoves();
  renderStatus();
  if (i !== before && i > 0) say(`Showing move ${i}: ${S.game.moves[i - 1].san}`);
  else if (i === 0) say('Showing the starting position.');
}
function flip() {
  if (!S) return;
  S.orient = Rules.other(S.orient);
  S.manualOrient = true;
  drawCoords(L, S.orient);
  renderPieces();
  renderMarks();
  renderPlayers();
}
function undoMove() {
  if (!S || S.over || !S.rules.takebacks || $('#btn-undo').disabled) return;
  const hs = humans();
  let plies = 1;
  if (hs.length === 1) {
    const me = hs[0];
    const moves = S.game.moves;
    let k = moves.length - 1;
    while (k >= 0 && moves[k].color !== me) k--;
    if (k < 0) return;
    plies = moves.length - k;
  }
  gen++;
  cancelThinking();
  if (S.promoCancel) S.promoCancel();
  S.game = Rules.undo(S.game, plies);
  S.view = null;
  S.selected = null;
  S.hint = null;
  S.hintText = '';
  S.thinking = false;
  S.busy = false;
  S.offer = null;
  if (S.clock) S.clock.last = performance.now();
  toast('Move taken back', 900);
  nextTurn();
}
async function hint() {
  if (!S || !S.rules.hints || !humanToMove() || S.hinting) return;
  const g = gen, ply = S.game.moves.length;
  S.hinting = true;
  S.hintText = 'Looking for a good move…';
  renderStatus();
  const res = await think(searchOpts('hard', 1200));
  if (!S) return;
  S.hinting = false;
  if (g !== gen || ply !== S.game.moves.length || !res) { renderActions(); return; }
  const m = S.legal.find((x) => x.from === res.from && x.to === res.to && (x.promo || '') === (res.promo || ''));
  if (!m) return;
  S.hint = { from: m.from, to: m.to, ply };
  S.hintText = `Hint: ${Rules.san(current(), m, S.legal)} — the arrow shows it.`;
  renderMarks();
  renderStatus();
  say(S.hintText);
}
function offerDraw() {
  if (!S || S.over) return;
  const st = S.status;
  const pos = current();
  if (st.claim && !isComputer(pos.turn)) return finishGame({ result: '1/2-1/2', winner: null, reason: st.claim, claimedBy: pos.turn });
  if (!humanToMove()) return;
  const opp = Rules.other(pos.turn);
  if (isComputer(opp)) {
    // the computer accepts when it is worse, or when the position is level and the game is long
    let score = S.lastScore[opp];
    if (score === undefined) { const p2 = Rules.clone(pos); Rules.makeNull(p2); score = AI.evaluate(p2); }
    const accept = score <= -60 || (Math.abs(score) <= 25 && S.game.moves.length >= 60);
    if (accept) return finishGame({ result: '1/2-1/2', winner: null, reason: 'agreement' });
    S.offerBlockedUntil = S.game.moves.length + 10;
    toast('Draw declined', 1100);
    S.keepSub = true;
    renderStatus();
    $('#tray-sub').textContent = 'The computer wants to play on. You can offer again in a few moves.';
    say('The computer declines the draw.');
    return;
  }
  S.offer = pos.turn;
  renderActions();
  say(`${NAME[pos.turn]} offers a draw.`);
}
function resign() {
  if (!S || S.over) return;
  const hs = humans();
  const btn = $('#btn-resign');
  if (!S.resignArmed) {
    S.resignArmed = true;
    btn.classList.add('confirm');
    btn.innerHTML = '<span aria-hidden="true">⚑</span>Sure?';
    say(hs.length ? 'Press Resign again to confirm.' : 'Press Stop again to end the game.');
    setTimeout(() => { if (S && S.resignArmed && !S.over) { S.resignArmed = false; btn.classList.remove('confirm'); renderActions(); } }, 3000);
    return;
  }
  S.resignArmed = false;
  btn.classList.remove('confirm');
  if (!hs.length) return finishGame({ result: '*', winner: null, reason: 'stopped' });
  const loser = hs.length === 1 ? hs[0] : current().turn;
  finishGame({ result: loser === 'w' ? '0-1' : '1-0', winner: Rules.other(loser), reason: 'resignation', loser });
}

// ---------- clocks ----------
let clockTimer = 0;
let lastTick = -1;
function tickClock() {
  if (!S || !S.clock || S.over || !S.clock.started) return;
  const now = performance.now();
  const side = current().turn;
  S.clock[side] -= now - S.clock.last;
  S.clock.last = now;
  if (S.clock[side] <= 0) {
    S.clock[side] = 0;
    updateClocks();
    const r = Rules.flagResult(S.game, side);
    return finishGame({ result: r.result, winner: r.winner, reason: r.winner ? 'time' : 'time-draw', loser: side, text: r.reason });
  }
  const secs = Math.ceil(S.clock[side] / 1000);
  if (secs <= 10 && secs !== lastTick && !isComputer(side)) { lastTick = secs; sfx.tick(); }
  updateClocks();
}

// ---------- the end ----------
const REASON_TEXT = {
  checkmate: 'by checkmate', stalemate: 'Stalemate: the player to move has no legal move but is not in check.',
  'insufficient material': 'Neither side has enough material left to checkmate.',
  'fivefold repetition': 'The same position appeared five times.',
  'seventy-five-move rule': 'Seventy-five moves each without a capture or a pawn move.',
  'threefold repetition': 'Claimed: the same position appeared three times.',
  'fifty-move rule': 'Claimed: fifty moves each without a capture or a pawn move.',
  agreement: 'Both players agreed to a draw.', resignation: 'by resignation', time: 'on time', stopped: 'The game was stopped.',
};
function finishGame(r) {
  if (!S || S.over) return;
  gen++;
  cancelThinking();
  if (S.promoCancel) S.promoCancel();
  S.thinking = false;
  S.busy = false;
  S.selected = null;
  let text = r.text || REASON_TEXT[r.reason] || r.reason;
  if (r.reason === 'resignation') text = `${NAME[r.loser]} resigned.`;
  if (r.reason === 'time') text = `${NAME[r.loser]} ran out of time.`;
  if (r.reason === 'checkmate') text = `Checkmate! ${NAME[r.winner]} trapped the enemy king.`;
  if (r.reason === 'time-draw') text = `${r.text}.`;
  S.over = { result: r.result, winner: r.winner, reason: r.reason, text };
  S.status = Rules.status(S.game);
  renderAll();
  updateClocks();
  const hs = humans();
  const title = r.result === '*' ? 'Game stopped' : r.winner ? `${NAME[r.winner]} wins` : 'Draw';
  $('#result-title').textContent = title;
  $('#result-reason').textContent = text;
  $('#result-score').textContent = r.result === '1/2-1/2' ? '½ – ½' : r.result === '*' ? '' : r.result.replace('-', ' – ');
  $('#result-badge').innerHTML = r.winner ? `<svg viewBox="0 0 100 100"><use href="#pc-${r.winner}k"/></svg>` : '<svg viewBox="0 0 100 100"><g transform="translate(-14 0)"><use href="#pc-wk" width="100" height="100"/></g><g transform="translate(14 0)"><use href="#pc-bk" width="100" height="100"/></g></svg>';
  const humanWon = r.winner && !isComputer(r.winner);
  const humanLost = r.winner && hs.length === 1 && isComputer(r.winner);
  if (humanLost) sfx.lose(); else if (r.winner) sfx.win(); else sfx.draw();
  say(`${title}. ${text}`);
  setTimeout(() => {
    if (!S || !S.over) return;
    $('#result').classList.add('open');
    $('#btn-again').focus();
    if (humanWon || (r.winner && hs.length === 0)) confetti();
  }, r.reason === 'checkmate' ? 700 : 250);
}

function pgnText() {
  const tags = {
    Event: 'Casual game', Site: 'Chess simulator', Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'), Round: '-',
    White: isComputer('w') ? `Computer (${LEVEL_LABEL[S.level]})` : 'Human', Black: isComputer('b') ? `Computer (${LEVEL_LABEL[S.level]})` : 'Human',
    Result: S.over ? S.over.result : '*',
  };
  if (S.clockSetting !== 'none') tags.TimeControl = (() => { const [m, i] = CLOCKS[S.clockSetting]; return `${m * 60}+${i}`; })();
  if (S.over) tags.Termination = { time: 'time forfeit', 'time-draw': 'time forfeit', checkmate: 'normal', resignation: 'normal', stopped: 'unterminated' }[S.over.reason] || 'normal';
  return Rules.toPGN(S.game, tags);
}
async function copyText(text, what) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    try {
      const ta = Object.assign(document.createElement('textarea'), { value: text });
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch { ok = false; }
  }
  toast(ok ? `${what} copied` : `Could not copy the ${what}`, 1200);
  say(ok ? `${what} copied to the clipboard.` : `Could not copy the ${what}.`);
  if (!ok) prompt(`Copy the ${what}:`, text);
}
function savePGN() {
  if (!S) return;
  const blob = new Blob([pgnText()], { type: 'application/x-chess-pgn' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `chess-${new Date().toISOString().slice(0, 10)}.pgn` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('PGN saved', 1000);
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
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cols = ['#195c47', '#ffca80', '#c58a12', '#fffdf7', '#203932', '#e86f4d'];
  const ps = Array.from({ length: 170 }, () => ({ x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * 0.5, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 3, r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3, c: cols[Math.floor(Math.random() * cols.length)], w: 6 + Math.random() * 6 }));
  const t0 = performance.now();
  cancelAnimationFrame(confT);
  const step = (now) => {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of ps) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.03; p.r += p.vr;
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

// ---------- starting and leaving ----------
function showScreen(name) {
  $('#screen-setup').classList.toggle('active', name === 'setup');
  $('#screen-game').classList.toggle('active', name === 'game');
}
function startGame() {
  let game;
  try { game = Rules.newGame(SETUP.fen.trim() || Rules.START_FEN); } catch (e) {
    $('#house').open = true;
    $('#fen-msg').textContent = e.message;
    $('#fen-msg').className = 'bad';
    $('#fen-input').focus();
    return;
  }
  gen++;
  cancelThinking();
  stopConfetti();
  AI.reset();
  $('#result').classList.remove('open');
  const players = { w: SETUP.type.w, b: SETUP.type.b };
  const hs = ['w', 'b'].filter((c) => players[c] === 'human');
  const tc = CLOCKS[SETUP.clock];
  S = {
    game, players, level: SETUP.level, rules: Object.assign({}, SETUP.rules), clockSetting: SETUP.clock,
    clock: tc ? { w: tc[0] * 60000, b: tc[0] * 60000, inc: tc[1] * 1000, started: false, last: 0 } : null,
    orient: hs.length === 1 ? hs[0] : 'w', view: null, selected: null, hover: null, cursor: 52, hint: null, hintText: '',
    over: null, busy: false, thinking: false, offer: null, offerBlockedUntil: 0, lastScore: {}, status: null, legal: [],
  };
  if (S.rules.autoFlip && hs.length === 2) S.orient = Rules.current(game).turn;
  S.cursor = S.orient === 'w' ? 52 : 12;
  showScreen('game');
  clearInterval(clockTimer);
  clockTimer = setInterval(tickClock, 100);
  nextTurn();
  if (hs.length) board.focus({ preventScroll: true });
}
function toSetup() {
  gen++;
  cancelThinking();
  if (S && S.promoCancel) S.promoCancel();
  clearInterval(clockTimer);
  S = null;
  drag = null;
  $('#result').classList.remove('open');
  stopConfetti();
  showScreen('setup');
  $('#btn-start').focus();
}

// ---------- setup screen ----------
function syncSeg(container, value) {
  for (const b of container.querySelectorAll('button')) {
    b.classList.toggle('on', b.dataset.v === value);
    b.setAttribute('aria-pressed', String(b.dataset.v === value));
  }
}
function seg(container, key, after) {
  syncSeg(container, SETUP[key]);
  container.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    SETUP[key] = b.dataset.v;
    syncSeg(container, b.dataset.v);
    saveSetup();
    if (after) after();
  });
}
function renderSeats() {
  $('#seats').innerHTML = ['w', 'b'].map((c) => `<div class="seat" data-color="${c}">
    <svg viewBox="0 0 100 100" aria-hidden="true"><use href="#pc-${c}k"/></svg><b>${NAME[c]}</b>
    <div class="seg" role="group" aria-label="${NAME[c]} player">${['human', 'computer'].map((t) => `<button type="button" data-v="${t}" class="${SETUP.type[c] === t ? 'on' : ''}" aria-pressed="${SETUP.type[c] === t}">${t === 'human' ? 'Human' : 'Computer'}</button>`).join('')}</div>
  </div>`).join('');
}
$('#seats').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  SETUP.type[b.closest('.seat').dataset.color] = b.dataset.v;
  syncSeg(b.closest('.seg'), b.dataset.v);
  saveSetup();
});
const speedText = () => `Speed · ${SPEED_LABEL[SETUP.speed]}`;
seg($('#seg-level'), 'level');
seg($('#seg-speed'), 'speed', () => { $('#speed-btn').textContent = speedText(); });
seg($('#seg-clock'), 'clock');
$('#speed-btn').textContent = speedText();
$('#speed-btn').addEventListener('click', () => {
  const keys = Object.keys(SPEEDS);
  SETUP.speed = keys[(keys.indexOf(SETUP.speed) + 1) % keys.length];
  $('#speed-btn').textContent = speedText();
  syncSeg($('#seg-speed'), SETUP.speed);
  saveSetup();
});
for (const box of document.querySelectorAll('[data-rule]')) {
  box.checked = !!SETUP.rules[box.dataset.rule];
  box.addEventListener('change', () => { SETUP.rules[box.dataset.rule] = box.checked; saveSetup(); });
}
const fenInput = $('#fen-input');
fenInput.value = SETUP.fen || '';
const checkFen = () => {
  const v = fenInput.value.trim();
  SETUP.fen = v;
  saveSetup();
  const msg = $('#fen-msg');
  if (!v) { msg.textContent = ''; msg.className = ''; return; }
  const r = Rules.validateFEN(v);
  msg.textContent = r.ok ? 'Position looks good.' : r.error;
  msg.className = r.ok ? '' : 'bad';
};
fenInput.addEventListener('input', checkFen);
if (SETUP.fen) { checkFen(); $('#house').open = true; }

function hero() {
  const svg = $('#hero-board');
  const H = drawBoard(svg);
  drawCoords(H, 'w');
  const pos = Rules.parseFEN('r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7');
  for (let s = 0; s < 64; s++) if (pos.board[s]) pieceNode(pos.board[s], s, 'w', H.pieces);
  for (const sq of [Rules.sqIndex('c8'), Rules.sqIndex('g4')]) {
    const [x, y] = xyOf(sq, 'w');
    el('rect', { x, y, width: 100, height: 100, fill: '#f6c94c', 'fill-opacity': 0.5 }, H.marks);
  }
  for (const t of ['g5', 'h6']) {
    const [x, y] = xyOf(Rules.sqIndex(t), 'w');
    el('circle', { cx: x + 50, cy: y + 50, r: 15, fill: '#14261f', 'fill-opacity': 0.3 }, H.dots);
  }
  const [x, y] = xyOf(Rules.sqIndex('c1'), 'w');
  el('rect', { x, y, width: 100, height: 100, fill: '#195c47', 'fill-opacity': 0.42 }, H.marks);
}

// ---------- buttons ----------
$('#btn-start').addEventListener('click', startGame);
$('#btn-menu').addEventListener('click', toSetup);
$('#btn-setup2').addEventListener('click', toSetup);
$('#btn-again').addEventListener('click', startGame);
$('#btn-review').addEventListener('click', () => { $('#result').classList.remove('open'); stopConfetti(); review(0); });
$('#btn-res-pgn').addEventListener('click', savePGN);
$('#btn-undo').addEventListener('click', undoMove);
$('#btn-hint').addEventListener('click', hint);
$('#btn-flip').addEventListener('click', flip);
$('#btn-draw').addEventListener('click', offerDraw);
$('#btn-resign').addEventListener('click', resign);
$('#btn-live').addEventListener('click', () => S && review(S.game.moves.length));
$('#nav-first').addEventListener('click', () => S && review(0));
$('#nav-prev').addEventListener('click', () => S && review(shownIndex() - 1));
$('#nav-next').addEventListener('click', () => S && review(shownIndex() + 1));
$('#nav-last').addEventListener('click', () => S && review(S.game.moves.length));
$('#moves').addEventListener('click', (e) => { const b = e.target.closest('[data-ply]'); if (b && S) review(Number(b.dataset.ply)); });
$('#btn-fen').addEventListener('click', () => S && copyText(Rules.toFEN(shownPos()), 'FEN'));
$('#btn-pgn').addEventListener('click', () => S && copyText(pgnText(), 'PGN'));
$('#btn-pgn-save').addEventListener('click', savePGN);
$('#offer').addEventListener('click', (e) => {
  if (!S || S.over) return;
  if (e.target.closest('[data-claim]')) offerDraw();
  else if (e.target.closest('[data-accept]')) finishGame({ result: '1/2-1/2', winner: null, reason: 'agreement' });
  else if (e.target.closest('[data-decline]')) {
    S.offer = null;
    S.offerBlockedUntil = S.game.moves.length + 2;
    toast('Draw declined', 1000);
    renderActions();
  }
});
for (const b of document.querySelectorAll('.sound-btn')) {
  b.addEventListener('click', () => {
    soundOn = !soundOn;
    store.set('sound', soundOn);
    syncSound();
    if (soundOn) { wakeAudio(); sfx.select(); }
  });
}
function syncSound() {
  for (const x of document.querySelectorAll('.sound-btn')) {
    x.textContent = soundOn ? '🔊' : '🔇';
    x.setAttribute('aria-pressed', String(soundOn));
    x.setAttribute('aria-label', soundOn ? 'Sound on' : 'Sound off');
  }
}
addEventListener('resize', () => { if (drag && S) { drag = null; renderPieces(); renderMarks(); } });

// ---------- go ----------
buildDefs();
renderSeats();
hero();
syncSound();
L = drawBoard(board);
GameHelp.init(window.ChessHelp(() => ({
  rules: S ? S.rules : SETUP.rules,
  clock: S ? S.clockSetting : SETUP.clock,
})));
})();
