'use strict';
/* Go: board rendering, animation, input, the turn loop, scoring and review. The rules live in rules.js and the
   computer player in ai.js. */

(async () => {
const $ = (s) => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const { BLACK, WHITE } = Rules;
const NAME = Rules.NAME;
const PACE = { slow: 1300, normal: 550, fast: 120 };
const SPEED_LABEL = { slow: 'Calm', normal: 'Normal', fast: 'Fast' };
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const fmt = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Settings are read once, before the page is drawn, from the desktop's storage for this app.
const kept = Object.fromEntries(await Promise.all(['setup'].map(async (k) => [k, await Phy.store.get(k)])));
const store = {
  get(k, d) { try { return JSON.parse(kept[k]) ?? d; } catch { return d; } },
  set(k, v) { Phy.store.set(k, JSON.stringify(v)); },
};

const SETUP = Object.assign(
  { size: 9, handicap: 0, komi: 7.5, scoring: 'area', black: 'human', white: 'computer', level: 'medium', speed: 'normal', twoStep: 'auto', numbers: false, sound: true },
  store.get('setup', {}),
);
const saveSetup = () => store.set('setup', SETUP);

// ---------- sound ----------
let audioCtx = null;
let noise = null;
let gestured = false;
function wakeAudio(e) {
  if (e && e.isTrusted === false) return;
  gestured = true;
  if (!audioCtx) {
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const len = Math.floor(audioCtx.sampleRate * 0.08);
      noise = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    } catch (e) { audioCtx = null; }
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
}
document.addEventListener('pointerdown', wakeAudio, true);
document.addEventListener('keydown', wakeAudio, true);
function tone(freq, dur = 0.08, type = 'sine', vol = 0.05, delay = 0) {
  if (!SETUP.sound || !audioCtx) return;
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
  } catch (e) { /* sound is optional */ }
}
/** The click of a stone on wood: a short filtered noise burst over a soft low knock. */
function clack(delay = 0, bright = 1) {
  if (!SETUP.sound || !audioCtx || !noise) return;
  try {
    const t = audioCtx.currentTime + delay;
    const src = audioCtx.createBufferSource();
    src.buffer = noise;
    const f = audioCtx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 2300 * bright;
    f.Q.value = 2.2;
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.55, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    src.connect(f).connect(g).connect(audioCtx.destination);
    src.start(t);
    tone(190 * bright, 0.06, 'sine', 0.07, delay);
  } catch (e) { /* sound is optional */ }
}
const sfx = {
  stone: () => clack(),
  capture: (n) => { for (let i = 0; i < Math.min(n, 5); i++) clack(0.11 + i * 0.07, 1.4 + (i % 2) * 0.25); },
  pass: () => { tone(520, 0.09, 'sine', 0.04); tone(390, 0.14, 'sine', 0.04, 0.09); },
  bad: () => tone(150, 0.12, 'square', 0.03),
  tick: () => tone(880, 0.04, 'triangle', 0.03),
  win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.24, 'sine', 0.05, i * 0.13)),
  end: () => { tone(440, 0.2, 'sine', 0.04); tone(330, 0.3, 'sine', 0.04, 0.18); },
};
const buzz = (ms) => { if (!gestured) return; try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* none */ } };

// ---------- svg ----------
function el(tag, attrs = {}, parent = null) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.append(n);
  return n;
}
function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/** Draw a wooden board with its grid. Returns the layers that are filled later. */
function drawBoard(svg, size, { coords = true } = {}) {
  svg.replaceChildren();
  const id = svg.id;
  const m = coords ? 1 : 0.7;
  svg.setAttribute('viewBox', `${-m} ${-m} ${size - 1 + 2 * m} ${size - 1 + 2 * m}`);
  const defs = el('defs', {}, svg);
  const wood = el('linearGradient', { id: `${id}-wood`, x1: 0, y1: 0, x2: 1, y2: 1 }, defs);
  el('stop', { offset: 0, 'stop-color': '#ecc47e' }, wood);
  el('stop', { offset: 0.55, 'stop-color': '#dfae62' }, wood);
  el('stop', { offset: 1, 'stop-color': '#c9944a' }, wood);
  const sheen = el('radialGradient', { id: `${id}-sheen`, cx: 0.3, cy: 0.2, r: 0.9 }, defs);
  el('stop', { offset: 0, 'stop-color': '#fff', 'stop-opacity': 0.22 }, sheen);
  el('stop', { offset: 1, 'stop-color': '#fff', 'stop-opacity': 0 }, sheen);
  const bs = el('radialGradient', { id: `${id}-bs`, cx: 0.36, cy: 0.3, r: 0.75 }, defs);
  el('stop', { offset: 0, 'stop-color': '#80868f' }, bs);
  el('stop', { offset: 0.35, 'stop-color': '#2c2f34' }, bs);
  el('stop', { offset: 1, 'stop-color': '#050607' }, bs);
  const ws = el('radialGradient', { id: `${id}-ws`, cx: 0.36, cy: 0.3, r: 0.8 }, defs);
  el('stop', { offset: 0, 'stop-color': '#ffffff' }, ws);
  el('stop', { offset: 0.5, 'stop-color': '#f3efe5' }, ws);
  el('stop', { offset: 1, 'stop-color': '#c4bcaa' }, ws);

  const w = size - 1 + 2 * m;
  const base = el('g', {}, svg);
  el('rect', { x: -m, y: -m, width: w, height: w, rx: 0.35, fill: `url(#${id}-wood)` }, base);
  // grain: soft wavy lines, the same on every visit
  const rnd = seeded(size * 7919 + (coords ? 1 : 2));
  const grain = el('g', { fill: 'none', stroke: '#8a5a22', 'stroke-linecap': 'round' }, base);
  for (let i = 0; i < size * 2.2; i++) {
    const y = -m + rnd() * w;
    const a = 0.08 + rnd() * 0.25;
    let d = `M${-m} ${y.toFixed(2)}`;
    for (let x = -m; x < w - m; x += w / 6) d += ` Q${(x + w / 12).toFixed(2)} ${(y + (rnd() - 0.5) * a * 2).toFixed(2)} ${(x + w / 6).toFixed(2)} ${(y + (rnd() - 0.5) * a).toFixed(2)}`;
    el('path', { d, 'stroke-width': (0.02 + rnd() * 0.06).toFixed(3), opacity: (0.08 + rnd() * 0.14).toFixed(2) }, grain);
  }
  el('rect', { x: -m, y: -m, width: w, height: w, rx: 0.35, fill: `url(#${id}-sheen)` }, base);
  el('rect', { x: -m + 0.03, y: -m + 0.03, width: w - 0.06, height: w - 0.06, rx: 0.33, fill: 'none', stroke: '#6b4318', 'stroke-opacity': 0.35, 'stroke-width': 0.06 }, base);

  const ink = '#2d1e0e';
  const lines = el('g', { stroke: ink, 'stroke-opacity': 0.82, 'stroke-width': size >= 19 ? 0.04 : 0.035, 'stroke-linecap': 'square' }, base);
  for (let i = 0; i < size; i++) {
    el('line', { x1: 0, y1: i, x2: size - 1, y2: i }, lines);
    el('line', { x1: i, y1: 0, x2: i, y2: size - 1 }, lines);
  }
  el('rect', { x: 0, y: 0, width: size - 1, height: size - 1, fill: 'none', stroke: ink, 'stroke-width': 0.07, 'stroke-opacity': 0.9 }, base);
  for (const p of Rules.starPoints(size)) el('circle', { cx: p % size, cy: Math.floor(p / size), r: size >= 19 ? 0.13 : 0.11, fill: ink }, base);
  if (coords) {
    const t = el('g', { fill: ink, 'fill-opacity': 0.75, 'font-size': 0.34, 'font-family': 'ui-sans-serif, system-ui, sans-serif', 'font-weight': 600, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'aria-hidden': 'true' }, base);
    for (let i = 0; i < size; i++) {
      for (const y of [-0.62, size - 1 + 0.62]) el('text', { x: i, y }, t).textContent = Rules.LETTERS[i];
      for (const x of [-0.62, size - 1 + 0.62]) el('text', { x, y: i }, t).textContent = size - i;
    }
  }
  const terr = el('g', {}, svg);
  const stones = el('g', {}, svg);
  const marks = el('g', {}, svg);
  const top = el('g', { 'pointer-events': 'none' }, svg);
  return { svg, id, size, terr, stones, marks, top, els: new Map() };
}

function makeStone(L, color, p, parent = L.stones, extra = {}) {
  const x = p % L.size;
  const y = Math.floor(p / L.size);
  const g = el('g', { transform: `translate(${x} ${y})`, ...extra }, parent);
  const inner = el('g', {}, g);
  el('circle', { cx: 0.06, cy: 0.09, r: 0.47, fill: '#000', opacity: 0.28 }, inner);
  el('circle', { r: 0.475, fill: `url(#${L.id}-${color === BLACK ? 'bs' : 'ws'})` }, inner);
  if (color === WHITE) {
    // faint shell layers, turned a little differently on every stone
    const s = el('g', { transform: `rotate(${(p * 47) % 180})`, fill: 'none', stroke: '#a79f8d', 'stroke-width': 0.016, opacity: 0.45 }, inner);
    el('path', { d: 'M-.42 -.12Q0 -.2 .42 -.12' }, s);
    el('path', { d: 'M-.44 .04Q0 -.04 .44 .04' }, s);
    el('path', { d: 'M-.4 .2Q0 .13 .4 .2' }, s);
    el('circle', { r: 0.47, fill: 'none', stroke: '#8d8576', 'stroke-width': 0.02, opacity: 0.5 }, inner);
  } else {
    el('ellipse', { cx: -0.15, cy: -0.19, rx: 0.14, ry: 0.08, fill: '#fff', opacity: 0.16, transform: 'rotate(-30 -.15 -.19)' }, inner);
  }
  g._inner = inner;
  g._color = color;
  return g;
}

/** Make the stones on the board match `board`, animating additions and removals when asked. */
function syncStones(L, board, animate) {
  for (let p = 0; p < board.length; p++) {
    const have = L.els.get(p);
    const want = board[p];
    if (have && have._color === want) continue;
    if (have) {
      L.els.delete(p);
      if (animate && !REDUCED) { have._inner.classList.add('stone-out'); setTimeout(() => have.remove(), 460); } else have.remove();
    }
    if (want) {
      const g = makeStone(L, want, p);
      if (animate && !REDUCED) g._inner.classList.add('stone-in');
      L.els.set(p, g);
    }
  }
}

// ---------- the setup screen ----------
const SIZE_NOTE = {
  9: 'The computer is strongest on 9×9, which is also the best board for learning.',
  13: 'A middle-sized board. The computer plays well here, though not as sharply as on 9×9.',
  19: 'The full board. The computer is strongest on 9×9; on 19×19 it looks at fewer moves and plays more loosely.',
};
function renderSetup() {
  for (const b of document.querySelectorAll('#seg-size button')) b.classList.toggle('on', +b.dataset.size === SETUP.size);
  for (const b of document.querySelectorAll('#seg-speed button')) b.classList.toggle('on', b.dataset.speed === SETUP.speed);
  for (const b of document.querySelectorAll('#seg-level button')) b.classList.toggle('on', b.dataset.level === SETUP.level);
  for (const b of document.querySelectorAll('#seg-scoring button')) b.classList.toggle('on', b.dataset.scoring === SETUP.scoring);
  for (const b of document.querySelectorAll('#seg-twostep button')) b.classList.toggle('on', b.dataset.twostep === SETUP.twoStep);
  for (const b of document.querySelectorAll('#seg-size button, #seg-speed button, #seg-level button, #seg-scoring button, #seg-twostep button')) b.setAttribute('aria-pressed', b.classList.contains('on'));
  $('#size-note').textContent = SIZE_NOTE[SETUP.size];
  $('#seats').innerHTML = [BLACK, WHITE].map((c) => {
    const key = c === BLACK ? 'black' : 'white';
    return `<div class="seat"><span class="stone-dot ${c === BLACK ? 'b' : 'w'}"></span><b>${NAME[c]}${c === BLACK && !SETUP.handicap ? ' <small style="color:var(--mut);font-weight:500">moves first</small>' : ''}</b>
      <div class="seg" role="group" aria-label="${NAME[c]} is played by">
        <button type="button" data-seat="${key}" data-type="human" class="${SETUP[key] === 'human' ? 'on' : ''}" aria-pressed="${SETUP[key] === 'human'}">Human</button>
        <button type="button" data-seat="${key}" data-type="computer" class="${SETUP[key] === 'computer' ? 'on' : ''}" aria-pressed="${SETUP[key] === 'computer'}">Computer</button>
      </div></div>`;
  }).join('');
  const anyCpu = SETUP.black === 'computer' || SETUP.white === 'computer';
  $('#level-row').hidden = !anyCpu;
  $('#seg-speed').closest('div').style.opacity = anyCpu ? 1 : 0.55;
  $('#hc-val').textContent = SETUP.handicap ? `${SETUP.handicap} stones` : 'None';
  $('#komi-val').textContent = fmt(SETUP.komi);
  $('#hc-note').textContent = SETUP.handicap
    ? `Black starts with ${SETUP.handicap} stones on the star points, so White plays first. Usual komi with a handicap: 0.5.`
    : `An even game: Black plays first and White gets ${fmt(SETUP.komi)} points of komi to make up for it.`;
  $('#scoring-note').textContent = SETUP.scoring === 'area'
    ? 'Area: your living stones plus the empty points you surround.'
    : 'Territory: the empty points you surround plus the stones you captured, including dead stones removed at the end.';
  $('#opt-numbers').checked = !!SETUP.numbers;
  $('#hc-minus').disabled = SETUP.handicap === 0;
  $('#hc-plus').disabled = SETUP.handicap >= Rules.maxHandicap(SETUP.size);
  drawHero();
}
function setHandicap(h) {
  const max = Rules.maxHandicap(SETUP.size);
  h = h === 1 ? (SETUP.handicap === 0 ? 2 : 0) : Math.max(0, Math.min(max, h));
  SETUP.handicap = h;
  SETUP.komi = Rules.defaultKomi(h);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !$('#screen-setup').contains(b)) return;
  if (b.dataset.size) {
    SETUP.size = +b.dataset.size;
    if (SETUP.handicap > Rules.maxHandicap(SETUP.size)) setHandicap(Rules.maxHandicap(SETUP.size));
  } else if (b.dataset.speed) SETUP.speed = b.dataset.speed;
  else if (b.dataset.level) SETUP.level = b.dataset.level;
  else if (b.dataset.scoring) SETUP.scoring = b.dataset.scoring;
  else if (b.dataset.twostep) SETUP.twoStep = b.dataset.twostep;
  else if (b.dataset.seat) SETUP[b.dataset.seat] = b.dataset.type;
  else if (b.id === 'hc-minus') setHandicap(SETUP.handicap - 1);
  else if (b.id === 'hc-plus') setHandicap(SETUP.handicap + 1);
  else if (b.id === 'komi-minus') SETUP.komi = Math.max(-50, SETUP.komi - 0.5);
  else if (b.id === 'komi-plus') SETUP.komi = Math.min(50, SETUP.komi + 0.5);
  else return;
  saveSetup();
  const focusKey = b.id || null;
  renderSetup();
  if (b.dataset.seat) { const again = document.querySelector(`[data-seat="${b.dataset.seat}"][data-type="${b.dataset.type}"]`); if (again) again.focus(); } else if (focusKey) { const f = document.getElementById(focusKey); if (f && !f.disabled) f.focus(); }
});
$('#opt-numbers').addEventListener('change', (e) => { SETUP.numbers = e.target.checked; saveSetup(); });

function drawHero() {
  const L = drawBoard($('#hero-board'), 9, { coords: false });
  const pos = [
    '.........',
    '...O.....',
    '..XO.OX..',
    '..XXO.X..',
    '...XOO...',
    '..X.XO.O.',
    '.....X...',
    '.........',
    '.........',
  ].join('');
  const extra = SETUP.handicap ? Rules.handicapPoints(9, Math.min(SETUP.handicap, 5)) : [];
  for (let p = 0; p < 81; p++) {
    const c = pos[p] === 'X' || extra.includes(p) ? BLACK : pos[p] === 'O' ? WHITE : 0;
    if (c) makeStone(L, c, p);
  }
  el('circle', { cx: 5, cy: 6, r: 0.2, fill: 'none', stroke: '#fff', 'stroke-width': 0.07 }, L.marks);
}

// ---------- screens ----------
function showScreen(name) {
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('active', s.id === `screen-${name}`);
}

// ---------- the game ----------
let L = null;
let G = null;
let gen = 0;
const cur = () => G.states[G.states.length - 1];
const isHuman = (c) => G.players[c].type === 'human';
const vsComputer = () => G && (G.players[BLACK].type === 'computer' || G.players[WHITE].type === 'computer');

function startGame() {
  gen++;
  GoAI.cancel();
  stopConfetti();
  closeOverlay('#result');
  closeOverlay('#confirm');
  const init = Rules.createState({ size: SETUP.size, handicap: SETUP.handicap, komi: SETUP.komi, scoring: SETUP.scoring });
  const both = SETUP.black === 'human' && SETUP.white === 'human';
  const cpuName = `Computer · ${GoAI.LEVELS[SETUP.level].label}`;
  const nameOf = (type, c) => (type === 'computer' ? cpuName : both ? `Player ${c === BLACK ? 1 : 2}` : 'You');
  G = {
    gen, init, states: [init],
    players: { [BLACK]: { type: SETUP.black, name: nameOf(SETUP.black, BLACK) }, [WHITE]: { type: SETUP.white, name: nameOf(SETUP.white, WHITE) } },
    level: SETUP.level,
    view: null, cursor: Math.floor((SETUP.size * SETUP.size) / 2), kbd: false, preview: null, ghost: null, hint: null,
    thinking: false, marking: false, resultShown: false, viewCache: null, started: new Date(),
  };
  L = drawBoard($('#board'), SETUP.size);
  $('#game-numbers').checked = !!SETUP.numbers;
  showScreen('game');
  render();
  announce(`New ${SETUP.size} by ${SETUP.size} game. ${G.init.handicap ? `Black has ${G.init.handicap} handicap stones. ` : ''}${NAME[init.toPlay]} to play.`);
  schedule();
}

function toMenu() {
  gen++;
  GoAI.cancel();
  stopConfetti();
  closeOverlay('#result');
  closeOverlay('#confirm');
  if (G) { G.gen = -1; G.thinking = false; }
  renderSetup();
  showScreen('setup');
  $('#btn-start').focus();
}

/** The position being shown: the live game, or an earlier one when reviewing. */
function viewState() {
  if (G.view === null) return cur();
  const moves = cur().moves;
  if (!G.viewCache || G.viewCache.k !== G.view || G.viewCache.moves !== moves) G.viewCache = { k: G.view, moves, state: Rules.replay(G.init, moves, G.view) };
  return G.viewCache.state;
}
const reviewing = () => G.view !== null;
const twoStepFor = (pointerType) => SETUP.twoStep === 'on' || (SETUP.twoStep === 'auto' && G.init.size >= 13 && pointerType !== 'mouse');

function push(state) {
  if (G.hintBusy) { GoAI.cancel(); G.hintBusy = false; }
  G.states.push(state);
  G.hint = null;
  G.preview = null;
}
function replaceTop(state) { G.states[G.states.length - 1] = state; }

// ---------- drawing the position ----------
function render(opts = {}) {
  if (!G) return;
  const s = viewState();
  syncStones(L, s.board, !!opts.animate);
  const scoring = !reviewing() && (s.phase === 'scoring' || (s.phase === 'over' && s.result && s.result.reason === 'score'));
  const dead = new Set(scoring ? s.dead : []);
  for (const [p, g] of L.els) g.setAttribute('opacity', dead.has(p) ? 0.42 : 1);
  drawMarks(s, scoring);
  renderPlayers();
  renderTray();
  renderLog();
  renderStatus();
}

function shape(kind, x, y, parent) {
  if (kind === BLACK) return el('rect', { x: x - 0.17, y: y - 0.17, width: 0.34, height: 0.34, rx: 0.03, fill: '#17191c', stroke: '#fff', 'stroke-width': 0.03 }, parent);
  if (kind === WHITE) return el('path', { d: `M${x} ${y - 0.23}L${x + 0.23} ${y}L${x} ${y + 0.23}L${x - 0.23} ${y}Z`, fill: '#fbf8f0', stroke: '#2a2016', 'stroke-width': 0.035 }, parent);
  return el('path', { d: `M${x - 0.11} ${y - 0.11}L${x + 0.11} ${y + 0.11}M${x + 0.11} ${y - 0.11}L${x - 0.11} ${y + 0.11}`, stroke: '#6d4a1c', 'stroke-width': 0.055, 'stroke-linecap': 'round', opacity: 0.75 }, parent);
}

function drawMarks(s, scoring) {
  const N = s.size;
  L.terr.replaceChildren();
  L.marks.replaceChildren();
  L.top.replaceChildren();
  const xy = (p) => [p % N, Math.floor(p / N)];
  if (scoring) {
    const sc = Rules.score(s);
    for (let p = 0; p < N * N; p++) {
      const k = sc.kind[p];
      if (k === 'stone') continue;
      const [x, y] = xy(p);
      shape(sc.owner[p], x, y, k === 'dead' ? L.marks : L.terr);
    }
  }
  // move numbers, or the last-move marker
  const showNumbers = SETUP.numbers;
  if (showNumbers) {
    const num = new Map();
    s.moves.forEach((m, i) => { if (m.point !== null) num.set(m.point, i + 1); });
    for (const [p, n] of num) {
      if (!s.board[p] || (scoring && s.dead.includes(p))) continue;
      const [x, y] = xy(p);
      const t = el('text', { x, y: y + 0.015, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': n > 99 ? 0.33 : 0.42, 'font-weight': 700, 'font-family': 'ui-sans-serif, system-ui, sans-serif', fill: s.board[p] === BLACK ? '#f6f1e4' : '#1b1d20' }, L.marks);
      t.textContent = n;
      if (p === s.lastMove) el('circle', { cx: x, cy: y, r: 0.43, fill: 'none', stroke: '#d9452b', 'stroke-width': 0.06 }, L.marks);
    }
  } else if (typeof s.lastMove === 'number' && s.board[s.lastMove]) {
    const [x, y] = xy(s.lastMove);
    el('circle', { cx: x, cy: y, r: 0.2, fill: 'none', stroke: s.board[s.lastMove] === BLACK ? '#f6f1e4' : '#1b1d20', 'stroke-width': 0.065 }, L.marks);
  }
  if (reviewing()) return;
  // hint, preview, ghost and the keyboard cursor
  if (G.hint && G.hint.move !== null && s.phase === 'play') {
    const [x, y] = xy(G.hint.move);
    el('circle', { cx: x, cy: y, r: 0.42, fill: '#1f9d74', 'fill-opacity': 0.18, stroke: '#1f9d74', 'stroke-width': 0.08, class: 'hint-ring' }, L.top);
  }
  if (s.phase === 'play' && isHuman(s.toPlay)) {
    if (G.preview !== null) {
      const g = makeStone(L, s.toPlay, G.preview, L.top, { class: 'preview', opacity: 0.85 });
      g.setAttribute('aria-hidden', 'true');
      const [x, y] = xy(G.preview);
      el('circle', { cx: x, cy: y, r: 0.56, fill: 'none', stroke: '#d9452b', 'stroke-width': 0.06, 'stroke-dasharray': '0.18 0.1' }, L.top);
    } else if (G.ghost !== null && !s.board[G.ghost]) {
      makeStone(L, s.toPlay, G.ghost, L.top, { opacity: 0.42 });
    }
  }
  if (G.kbd) {
    const [x, y] = xy(G.cursor);
    el('rect', { x: x - 0.5, y: y - 0.5, width: 1, height: 1, rx: 0.14, fill: 'none', stroke: '#d9452b', 'stroke-width': 0.07 }, L.top);
  }
}

function renderPlayers() {
  const s = viewState();
  const scoreView = !reviewing() && (s.phase === 'scoring' || (s.phase === 'over' && s.result && s.result.reason === 'score'));
  const sc = scoreView ? Rules.score(s) : null;
  $('#players').innerHTML = [BLACK, WHITE].map((c) => {
    const p = G.players[c];
    const on = s.phase === 'play' && s.toPlay === c && !reviewing();
    const tag = on ? (G.thinking && !isHuman(c) ? 'thinking' : 'to play') : s.phase === 'over' && s.result && s.result.winner === c ? 'winner' : '';
    const caps = s.captures[c];
    const extra = c === WHITE ? ` · komi ${fmt(s.komi)}` : s.handicap ? ` · ${s.handicap} handicap` : '';
    const num = sc ? `${fmt(c === BLACK ? sc.black.total : sc.white.total)}<small>points</small>` : `${caps}<small>${caps === 1 ? 'prisoner' : 'prisoners'}</small>`;
    return `<div class="player${on ? ' on' : ''}">
      <span class="stone-dot ${c === BLACK ? 'b' : 'w'}" aria-hidden="true"></span>
      <b>${NAME[c]}${tag ? `<span class="tag">${tag}</span>` : ''}</b>
      <span class="num">${num}</span>
      <small>${p.name}${extra}</small>
    </div>`;
  }).join('');
}

function renderStatus() {
  const s = viewState();
  let text;
  let dot = s.toPlay;
  if (reviewing()) text = `Reviewing move ${G.view} of ${cur().moves.length}`;
  else if (s.phase === 'over') { text = resultHeadline(s); dot = s.result.winner || BLACK; }
  else if (s.phase === 'scoring') text = 'Counting: mark dead stones';
  else if (G.thinking) text = `${NAME[s.toPlay]} is thinking…`;
  else text = `${NAME[s.toPlay]} to play${vsComputer() && isHuman(s.toPlay) ? ' (you)' : ''}`;
  $('#status').textContent = text;
  $('#pill-dot').className = `stone-dot ${dot === WHITE ? 'w' : 'b'}`;
  $('#turn-pill').classList.toggle('thinking', !!G.thinking);
  const cursorInfo = G.kbd ? ` Cursor on ${Rules.coord(s.size, G.cursor)}, ${s.board[G.cursor] ? `${NAME[s.board[G.cursor]].toLowerCase()} stone` : 'empty'}.` : '';
  $('#board').setAttribute('aria-label', `Go board, ${s.size} by ${s.size}. ${text}.${cursorInfo}`);
}

const ICON = { pass: '⏭', undo: '↶', hint: '💡', resign: '⚑', ok: '✓', play: '▶', back: '◀', fwd: '▶', copy: '⧉', save: '⤓', again: '↻', exit: '⏏' };
function actionBtn(id, icon, label, opts = {}) {
  return `<button type="button" class="btn${opts.primary ? ' primary' : ''}${opts.cls ? ` ${opts.cls}` : ''}" data-act="${id}"${opts.disabled ? ' disabled' : ''}${opts.aria ? ` aria-label="${opts.aria}"` : ''}><i aria-hidden="true">${icon}</i>${label}</button>`;
}

function renderTray() {
  const s = viewState();
  const live = cur();
  let title = '';
  let sub = '';
  let body = '';
  if (reviewing()) {
    title = `Move ${G.view} of ${live.moves.length}`;
    const m = live.moves[G.view - 1];
    sub = G.view === 0 ? 'The starting position.' : `${NAME[m.color]} ${m.point === null ? 'passed' : `played ${Rules.coord(s.size, m.point)}${m.captured ? `, capturing ${plural(m.captured, 'stone')}` : ''}`}. Use ◀ ▶ or the arrow keys.`;
    body = `<div class="actions three">${actionBtn('rev-back', ICON.back, 'Back', { disabled: G.view === 0 })}${actionBtn('rev-fwd', ICON.fwd, 'Forward')}${actionBtn('rev-exit', ICON.exit, 'To game', { primary: true })}</div>`;
  } else if (s.phase === 'over') {
    title = resultHeadline(s);
    sub = s.result.reason === 'score' ? `${s.scoring === 'area' ? 'Area' : 'Territory'} scoring. The marks show who each point counts for.` : `After ${plural(s.moves.length, 'move')}.`;
    body = `<div class="actions">${actionBtn('show-result', '🏁', 'Result', { primary: true })}${actionBtn('copy-sgf', ICON.copy, 'Copy SGF')}${actionBtn('review', '⟲', 'Review')}${actionBtn('undo', ICON.undo, 'Undo', { disabled: !canUndo() })}</div>`;
  } else if (s.phase === 'scoring') {
    const sc = Rules.score(s);
    title = G.marking ? 'Looking for dead stones…' : `Count: ${scoreLine(sc)}`;
    sub = vsComputer()
      ? 'Tap any group to mark it dead or alive; the count updates as you go. Your marking decides. If you disagree with the end, resume play.'
      : 'Tap any group to mark it dead or alive. When you both agree, accept. If either player disagrees, resume play.';
    body = `<div class="legend" aria-label="Legend"><span><svg viewBox="-.3 -.3 .6 .6"><rect x="-.17" y="-.17" width=".34" height=".34" fill="#17191c" stroke="#fff" stroke-width=".03"/></svg>Black’s point</span><span><svg viewBox="-.3 -.3 .6 .6"><path d="M0 -.23L.23 0L0 .23L-.23 0Z" fill="#fbf8f0" stroke="#2a2016" stroke-width=".035"/></svg>White’s point</span><span><svg viewBox="-.3 -.3 .6 .6"><path d="M-.11 -.11L.11 .11M.11 -.11L-.11 .11" stroke="#6d4a1c" stroke-width=".055"/></svg>neutral</span><span>faded stones are dead</span></div>
      <div class="actions three" style="margin-top:8px">${actionBtn('accept', ICON.ok, 'Accept score', { primary: true, disabled: G.marking })}${actionBtn('resume', ICON.play, 'Resume play')}${actionBtn('undo', ICON.undo, 'Undo', { disabled: !canUndo() })}</div>`;
  } else {
    const me = s.toPlay;
    const human = isHuman(me);
    if (human) {
      title = `${NAME[me]} to play${vsComputer() ? ' — your move' : ''}`;
      const last = s.moves[s.moves.length - 1];
      sub = last && last.point === null
        ? `${NAME[last.color]} passed. If you pass too, the game moves to counting.`
        : G.hint ? G.hint.text : G.preview !== null ? 'Nudge the stone if needed, then press Place.' : 'Tap an empty point. Arrow keys and Enter work too.';
    } else {
      title = `${NAME[me]} is thinking…`;
      sub = `${G.players[me].name} is choosing a move.`;
    }
    if (G.preview !== null && human) {
      body = `<div class="nudge" role="group" aria-label="Adjust the preview stone">
        ${['←', '↑', '↓', '→'].map((a, i) => `<button type="button" class="btn icon-btn" data-nudge="${i}" aria-label="Move preview ${['left', 'up', 'down', 'right'][i]}">${a}</button>`).join('')}
        <button type="button" class="btn primary" data-act="place" style="background:var(--accent);color:var(--contrast);border:0;font-weight:750">Place ${Rules.coord(s.size, G.preview)}</button>
        <button type="button" class="btn icon-btn x" data-act="cancel-preview" aria-label="Cancel preview">✕</button></div>`;
    } else {
      body = `<div class="actions">${actionBtn('pass', ICON.pass, 'Pass', { disabled: !human })}${actionBtn('undo', ICON.undo, 'Undo', { disabled: !canUndo() })}${actionBtn('hint', ICON.hint, 'Hint', { disabled: !human || G.hintBusy })}${actionBtn('resign', ICON.resign, 'Resign', { disabled: !human })}</div>`;
    }
  }
  $('#tray-title').textContent = title;
  $('#tray-sub').textContent = sub;
  const a = document.activeElement;
  let keep = null;
  if (a && a.closest && a.closest('#tray-body')) keep = a.dataset.act ? `[data-act="${a.dataset.act}"]` : a.dataset.nudge !== undefined ? `[data-nudge="${a.dataset.nudge}"]` : null;
  $('#tray-body').innerHTML = body;
  if (keep) {
    const again = $(`#tray-body ${keep}`);
    if (again && !again.disabled) again.focus(); else $('#board').focus();
  }
}

function scoreLine(sc) {
  const lead = sc.winner ? `${NAME[sc.winner]} leads by ${fmt(Math.abs(sc.margin))}` : 'even';
  return `Black ${fmt(sc.black.total)}, White ${fmt(sc.white.total)} (${lead})`;
}
function resultHeadline(s) {
  const r = s.result;
  if (!r) return '';
  if (r.reason === 'resign') return `${NAME[r.winner]} wins by resignation`;
  if (!r.winner) return 'A draw';
  return `${NAME[r.winner]} wins by ${fmt(r.margin)} point${r.margin === 1 ? '' : 's'}`;
}

let logKey = '';
function renderLog() {
  const moves = cur().moves;
  const key = `${moves.length}|${G.view}|${G.init.size}`;
  if (key === logKey) return;
  logKey = key;
  const N = G.init.size;
  const list = $('#log');
  if (!moves.length) { list.innerHTML = '<li class="empty">No moves yet. Tap a move here later to look back at that position.</li>'; return; }
  const shown = G.view === null ? moves.length : G.view;
  list.innerHTML = moves.map((m, i) => `<li><button type="button" data-k="${i + 1}" class="${i + 1 === shown ? 'cur' : ''}" aria-label="Move ${i + 1}: ${NAME[m.color]} ${m.point === null ? 'passes' : Rules.coord(N, m.point)}${m.captured ? `, captures ${m.captured}` : ''}. Show this position.">
      <span class="n">${i + 1}</span><span class="stone-dot ${m.color === BLACK ? 'b' : 'w'}" aria-hidden="true"></span><span>${m.point === null ? 'pass' : Rules.coord(N, m.point)}</span>${m.captured ? `<em>×${m.captured}</em>` : '<span></span>'}</button></li>`).join('');
  const c = list.querySelector('.cur');
  if (c) c.scrollIntoView({ block: 'nearest' });
}

// ---------- messages ----------
let toastT = 0;
function toast(msg, warn = false, ms = 1400) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('warn', warn);
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), warn ? Math.max(ms, 2600) : ms);
}
function announce(msg) {
  const live = $('#live');
  live.textContent = '';
  setTimeout(() => { live.textContent = msg; }, 30);
}
function explain(msg, p = null) {
  toast(msg, true);
  announce(msg);
  sfx.bad();
  buzz(25);
  if (p !== null && L) {
    const g = L.els.get(p);
    const x = p % L.size;
    const y = Math.floor(p / L.size);
    const ring = el('circle', { cx: x, cy: y, r: 0.4, fill: 'none', stroke: '#d9452b', 'stroke-width': 0.09, class: 'shake' }, L.top);
    if (g) g._inner.classList.add('shake');
    setTimeout(() => { ring.remove(); if (g) g._inner.classList.remove('shake'); }, 600);
  }
}

// ---------- moves ----------
function doPlay(p) {
  const s = cur();
  const r = Rules.check(s, p);
  if (!r.ok) { explain(r.message, p); return false; }
  const ns = Rules.play(s, p);
  push(ns);
  sfx.stone();
  buzz(8);
  const n = ns.lastCaptured.length;
  const who = NAME[s.toPlay];
  let msg = `${who} plays ${Rules.coord(s.size, p)}`;
  if (n) {
    sfx.capture(n);
    msg += `, capturing ${plural(n, 'stone')}`;
    if (n >= 3) toast(`${who} captures ${n} stones!`);
  }
  // tell the players when a group of two or more stones is left with one liberty
  const nb = Rules.neighbors(s.size);
  const seen = new Set();
  for (const q of nb[p]) {
    if (ns.board[q] !== Rules.other(s.toPlay) || seen.has(q)) continue;
    const g = Rules.groupAt(ns.board, s.size, q);
    g.stones.forEach((x) => seen.add(x));
    if (g.liberties.length === 1 && g.stones.length >= 2) {
      msg += `. Atari on ${plural(g.stones.length, 'stone')}`;
      if (n < 3) toast(`Atari! ${g.stones.length} stones have one liberty left`, false, 1300);
      break;
    }
  }
  announce(`${msg}.`);
  G.cursor = p;
  render({ animate: true });
  schedule();
  return true;
}

async function doPass() {
  const s = cur();
  if (s.phase !== 'play') return;
  const ns = Rules.pass(s);
  push(ns);
  sfx.pass();
  if (ns.phase === 'scoring') {
    toast('Both players passed — time to count');
    announce(`${NAME[s.toPlay]} passes. Both players passed, so the game moves to counting. Dead stones are being suggested.`);
    await enterScoring();
  } else {
    toast(`${NAME[s.toPlay]} passes`);
    announce(`${NAME[s.toPlay]} passes. ${NAME[ns.toPlay]} to play; a second pass ends the game.`);
    render();
    schedule();
  }
}

async function enterScoring() {
  const myGen = G.gen;
  G.marking = true;
  render();
  const s = cur();
  const dead = await GoAI.suggestDeadAsync(s);
  if (myGen !== G.gen || cur() !== s) return;
  G.marking = false;
  replaceTop(Rules.setDead(s, dead || []));
  const sc = Rules.score(cur());
  const nDead = cur().dead.length;
  announce(`${nDead ? `${plural(nDead, 'stone')} suggested as dead.` : 'No dead stones suggested.'} ${scoreLine(sc)}. Tap a group to change its status, then accept or resume play.`);
  render();
  schedule();
}

function toggleDeadAt(p) {
  const s = cur();
  if (!s.board[p]) { explain('Tap a stone to mark its group dead or alive. Empty points are counted automatically.'); return; }
  const ns = Rules.toggleDead(s, p);
  replaceTop(ns);
  sfx.tick();
  const nowDead = ns.dead.includes(p);
  const g = Rules.groupAt(s.board, s.size, p);
  announce(`${NAME[s.board[p]]} group of ${plural(g.stones.length, 'stone')} marked ${nowDead ? 'dead' : 'alive'}. ${scoreLine(Rules.score(ns))}.`);
  render();
}

function acceptScore() {
  const s = cur();
  const sc = Rules.score(s);
  const verdict = sc.winner ? `${NAME[sc.winner]} wins by ${fmt(Math.abs(sc.margin))}.` : 'It is a draw.';
  confirmDialog(
    vsComputer() ? 'Finish with this count?' : 'Do both players agree?',
    `Black ${fmt(sc.black.total)}, White ${fmt(sc.white.total)}: ${verdict}${vsComputer() ? ' The computer accepts your marking.' : ' If either of you disagrees, choose Cancel and resume play.'}`,
    'Finish the game',
    () => {
      if (cur() !== s) return;
      push(Rules.finish(s));
      sfx.end();
      render();
      schedule();
    },
  );
}

function resumePlay() {
  const s = cur();
  if (s.phase !== 'scoring') return;
  gen++;
  G.gen = gen;
  GoAI.cancel();
  G.marking = false;
  push(Rules.resume(s));
  toast('Play resumes');
  announce(`Play resumes. ${NAME[cur().toPlay]} to play.`);
  render();
  schedule();
}

function resign() {
  const s = cur();
  const me = s.toPlay;
  confirmDialog('Resign this game?', `${NAME[Rules.other(me)]} will win by resignation.`, 'Resign', () => {
    if (cur() !== s) return;
    push(Rules.resign(s, me));
    announce(`${NAME[me]} resigns. ${NAME[Rules.other(me)]} wins.`);
    sfx.end();
    render();
    schedule();
  });
}

function canUndo() {
  if (!G || G.states.length <= 1) return false;
  if (!vsComputer()) return true;
  // in a game with the computer, undo needs an earlier position where a human was to move
  for (let i = G.states.length - 2; i >= 0; i--) if (G.states[i].phase !== 'play' || isHuman(G.states[i].toPlay)) return true;
  return false;
}
function undo() {
  if (!canUndo()) { explain('There is nothing to undo yet.'); return; }
  gen++;
  G.gen = gen;
  GoAI.cancel();
  G.thinking = false;
  G.marking = false;
  G.resultShown = false;
  G.view = null;
  closeOverlay('#result');
  stopConfetti();
  const popped = G.states.pop();
  if (!(popped.phase === 'over' && cur().phase === 'scoring')) {
    // go back to the last position where a human was to move, and never land half-way into counting
    while (G.states.length > 1 && cur().phase === 'play' && !isHuman(cur().toPlay)) G.states.pop();
    if (cur().phase === 'scoring' && G.states.length > 1) G.states.pop();
  }
  G.preview = null;
  G.hint = null;
  sfx.tick();
  announce(`Move taken back. ${NAME[cur().toPlay]} to play.`);
  render();
  schedule();
}

async function hint() {
  const s = cur();
  if (s.phase !== 'play' || !isHuman(s.toPlay) || G.hintBusy) return;
  const myGen = G.gen;
  G.hintBusy = true;
  G.hint = { move: null, text: 'Looking for a good move…' };
  render();
  const d = await GoAI.think(s, 'medium', { timeMs: 1000 });
  G.hintBusy = false;
  if (myGen !== G.gen || cur() !== s) return;
  if (!d) { G.hint = null; render(); return; }
  if (d.action === 'play') {
    const name = Rules.coord(s.size, d.move);
    G.hint = { move: d.move, text: `Hint: try ${name}. The computer gives ${NAME[s.toPlay]} about ${Math.round(d.winrate * 100)}% chances there.` };
    G.cursor = d.move;
  } else if (d.action === 'pass') G.hint = { move: null, text: 'Hint: nothing useful seems to be left. Passing is reasonable.' };
  else G.hint = { move: null, text: 'Hint: the computer thinks this game is very hard to save.' };
  announce(G.hint.text);
  render();
}

// ---------- the turn loop ----------
async function schedule() {
  if (!G) return;
  const myGen = G.gen;
  const s = cur();
  if (s.phase === 'over') {
    G.thinking = false;
    if (!G.resultShown) {
      G.resultShown = true;
      await sleep(REDUCED ? 150 : 650);
      if (myGen !== G.gen || cur() !== s) return;
      showResult();
    }
    return;
  }
  if (s.phase === 'scoring') {
    if (!G.marking && !isHuman(BLACK) && !isHuman(WHITE)) {
      await sleep(PACE[SETUP.speed] * 2);
      if (myGen !== G.gen || cur() !== s) return;
      push(Rules.finish(s));
      render();
      schedule();
    }
    return;
  }
  if (isHuman(s.toPlay)) { G.thinking = false; renderStatus(); return; }
  G.thinking = true;
  render();
  const t0 = performance.now();
  const d = await GoAI.think(s, G.level);
  if (myGen !== G.gen || cur() !== s) return;
  const wait = PACE[SETUP.speed] - (performance.now() - t0);
  if (wait > 0) await sleep(wait);
  if (myGen !== G.gen || cur() !== s) return;
  G.thinking = false;
  if (!d) { render(); return; }
  if (d.action === 'resign') {
    push(Rules.resign(s, s.toPlay));
    toast(`${NAME[s.toPlay]} resigns`);
    announce(`${G.players[s.toPlay].name} resigns.`);
    sfx.end();
    render();
    schedule();
  } else if (d.action === 'pass') {
    await doPass();
  } else {
    doPlay(d.move);
  }
}

// ---------- input on the board ----------
let pointerType = 'mouse';
function pointFromEvent(e) {
  const svg = L.svg;
  const m = svg.getScreenCTM();
  if (!m) return -1;
  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const q = pt.matrixTransform(m.inverse());
  const x = Math.round(q.x);
  const y = Math.round(q.y);
  const N = L.size;
  if (x < 0 || y < 0 || x >= N || y >= N || Math.abs(q.x - x) > 0.6 || Math.abs(q.y - y) > 0.6) return -1;
  return y * N + x;
}

function tapPoint(p, type) {
  if (!G || p < 0) return;
  const s = cur();
  if (reviewing()) { toast('You are looking at an earlier position. Press “To game” to continue.', true); return; }
  if (s.phase === 'scoring') { if (!G.marking) toggleDeadAt(p); return; }
  if (s.phase === 'over') return;
  if (!isHuman(s.toPlay)) { explain(`Please wait: ${G.players[s.toPlay].name} is choosing a move.`); return; }
  G.cursor = p;
  if (twoStepFor(type)) {
    if (G.preview === p) { placePreview(); return; }
    if (s.board[p]) { explain(Rules.MESSAGES.occupied, p); return; }
    G.preview = p;
    sfx.tick();
    announce(`Preview at ${Rules.coord(s.size, p)}. Press Place to play there.`);
    render();
    const place = $('#tray-body [data-act="place"]');
    if (place && type !== 'touch') place.focus();
    return;
  }
  G.preview = null;
  doPlay(p);
}
function placePreview() {
  if (G.preview === null) return;
  const p = G.preview;
  if (!doPlay(p)) render();
}
function nudge(dir) {
  const N = G.init.size;
  const key = G.preview !== null ? 'preview' : 'cursor';
  const p = G[key];
  let x = p % N;
  let y = Math.floor(p / N);
  if (dir === 0) x = Math.max(0, x - 1);
  if (dir === 1) y = Math.max(0, y - 1);
  if (dir === 2) y = Math.min(N - 1, y + 1);
  if (dir === 3) x = Math.min(N - 1, x + 1);
  G[key] = y * N + x;
  if (key === 'preview') G.cursor = G.preview;
  const s = viewState();
  const q = G[key];
  announce(`${Rules.coord(N, q)}, ${s.board[q] ? `${NAME[s.board[q]].toLowerCase()} stone` : 'empty'}`);
  render();
}

function bindBoard() {
  const svg = $('#board');
  svg.addEventListener('pointerdown', (e) => { pointerType = e.pointerType || 'mouse'; });
  svg.addEventListener('click', (e) => {
    if (!G) return;
    G.kbd = false;
    tapPoint(pointFromEvent(e), pointerType);
  });
  svg.addEventListener('pointermove', (e) => {
    if (!G || e.pointerType !== 'mouse') return;
    const p = pointFromEvent(e);
    const ng = p >= 0 ? p : null;
    if (ng !== G.ghost) {
      G.ghost = ng;
      const s = viewState();
      if (!reviewing()) drawMarks(s, s.phase === 'scoring' || (s.phase === 'over' && s.result && s.result.reason === 'score'));
    }
  });
  svg.addEventListener('pointerleave', () => {
    if (!G || G.ghost === null) return;
    G.ghost = null;
    const s = viewState();
    if (!reviewing()) drawMarks(s, s.phase === 'scoring' || (s.phase === 'over' && s.result && s.result.reason === 'score'));
  });
}

// ---------- review ----------
function setView(k) {
  const n = cur().moves.length;
  if (k === null || k >= n) G.view = null;
  else G.view = Math.max(0, k);
  G.preview = null;
  render();
  if (G.view !== null) announce(`Showing the position after move ${G.view}.`);
  else announce('Back to the live game.');
}

// ---------- dialogs ----------
let lastFocus = null;
function openOverlay(sel) {
  lastFocus = document.activeElement;
  $(sel).classList.add('open');
  const f = $(sel).querySelector('button');
  if (f) setTimeout(() => f.focus(), 50);
}
function closeOverlay(sel) {
  const o = $(sel);
  if (!o.classList.contains('open')) return;
  o.classList.remove('open');
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
}
let confirmYes = null;
function confirmDialog(title, text, yes, fn) {
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-yes').textContent = yes;
  confirmYes = fn;
  openOverlay('#confirm');
}
$('#confirm-yes').addEventListener('click', () => { const f = confirmYes; confirmYes = null; closeOverlay('#confirm'); if (f) f(); });
$('#confirm-no').addEventListener('click', () => { confirmYes = null; closeOverlay('#confirm'); });

function showResult() {
  const s = cur();
  const r = s.result;
  $('#result-title').textContent = resultHeadline(s);
  $('#result-stone').className = `big-stone stone-dot ${r.winner === WHITE ? 'w' : 'b'}`;
  const rules = `${s.size}×${s.size}${s.handicap ? `, ${s.handicap} handicap` : ''}, komi ${fmt(s.komi)}`;
  if (r.reason === 'resign') {
    $('#result-sub').textContent = `${G.players[r.loser].name === 'You' ? 'You' : NAME[r.loser]} resigned after ${plural(s.moves.length, 'move')}. ${rules}.`;
    $('#result-table').innerHTML = '';
  } else {
    const b = r.black;
    const w = r.white;
    const area = r.scoring === 'area';
    $('#result-sub').textContent = `${area ? 'Area scoring: stones on the board plus surrounded points' : 'Territory scoring: surrounded points plus prisoners'}. ${rules}.`;
    const row = (label, x, y, cls = '') => `<tr class="${cls}"><th scope="row">${label}</th><td>${x}</td><td>${y}</td></tr>`;
    $('#result-table').innerHTML = `<thead><tr><th></th><td><span class="stone-dot b"></span> Black</td><td><span class="stone-dot w"></span> White</td></tr></thead><tbody>${
      area ? row('Stones on the board', b.stones, w.stones) + row('Surrounded points', b.territory, w.territory)
        : row('Surrounded points', b.territory, w.territory) + row('Prisoners taken in play', b.prisoners, w.prisoners) + row('Dead stones removed', b.dead, w.dead)
    }${row('Komi', '—', fmt(w.komi))}${row('Total', fmt(b.total), fmt(w.total), 'total')}</tbody>`;
  }
  openOverlay('#result');
  const humanWon = r.winner && isHuman(r.winner);
  if (humanWon || (!vsComputer() && r.winner)) { sfx.win(); confetti(); } else sfx.end();
  announce(`${resultHeadline(s)}. ${$('#result-sub').textContent}`);
}

// ---------- SGF ----------
function sgf() {
  const s = cur();
  const d = G.started;
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const nm = (c) => (G.players[c].type === 'computer' ? G.players[c].name : G.players[c].name === 'You' ? 'Human' : G.players[c].name);
  return { text: Rules.toSGF(s, { black: nm(BLACK), white: nm(WHITE), date }), date };
}
async function copySGF() {
  const { text } = sgf();
  let ok = false;
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); ok = true; } } catch (e) { ok = false; }
  if (!ok) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch (e) { ok = false; }
  }
  if (ok) { toast('SGF copied to the clipboard'); announce('The game record (SGF) was copied to the clipboard.'); } else explain('Copying is blocked here. Use Save SGF instead.');
}
function saveSGF() {
  const { text, date } = sgf();
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/x-go-sgf' }));
    a.download = `go-${G.init.size}x${G.init.size}-${date}.sgf`;
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast('SGF saved');
  } catch (e) { explain('Saving files is blocked here. Try Copy SGF instead.'); }
}

// ---------- confetti ----------
let confettiRaf = 0;
function confetti() {
  if (REDUCED) return;
  const cv = $('#confetti');
  const ctx = cv.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  cv.width = innerWidth * dpr;
  cv.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const colors = ['#195c47', '#ffca80', '#d9452b', '#203932', '#f4f0e6', '#e0a84e'];
  const parts = Array.from({ length: 140 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 200, y: innerHeight * 0.35, vx: (Math.random() - 0.5) * 12, vy: -Math.random() * 13 - 4,
    r: 4 + Math.random() * 5, c: colors[Math.floor(Math.random() * colors.length)], a: Math.random() * 6, va: (Math.random() - 0.5) * 0.3, round: Math.random() < 0.4,
  }));
  const t0 = performance.now();
  cancelAnimationFrame(confettiRaf);
  const step = (now) => {
    const t = (now - t0) / 1000;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += 0.35; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.a += p.va;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t / 3);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.a);
      ctx.fillStyle = p.c;
      if (p.round) { ctx.beginPath(); ctx.arc(0, 0, p.r * 0.7, 0, Math.PI * 2); ctx.fill(); } else ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2);
      ctx.restore();
    }
    if (t < 3) confettiRaf = requestAnimationFrame(step); else ctx.clearRect(0, 0, innerWidth, innerHeight);
  };
  confettiRaf = requestAnimationFrame(step);
}
function stopConfetti() {
  cancelAnimationFrame(confettiRaf);
  const cv = $('#confetti');
  cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
}

// ---------- buttons and keys ----------
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !G || !$('#screen-game').classList.contains('active')) return;
  const act = b.dataset.act;
  if (b.dataset.nudge !== undefined) { nudge(+b.dataset.nudge); return; }
  if (b.dataset.k) { setView(+b.dataset.k); return; }
  if (!act) return;
  const s = cur();
  const myTurn = s.phase === 'play' && isHuman(s.toPlay) && !reviewing();
  if (act === 'pass') { if (myTurn) { G.preview = null; doPass(); } }
  else if (act === 'undo') undo();
  else if (act === 'hint') { if (myTurn) hint(); }
  else if (act === 'resign') { if (myTurn) resign(); }
  else if (act === 'place') placePreview();
  else if (act === 'cancel-preview') { G.preview = null; render(); }
  else if (act === 'accept') acceptScore();
  else if (act === 'resume') resumePlay();
  else if (act === 'rev-back') setView((G.view === null ? s.moves.length : G.view) - 1);
  else if (act === 'rev-fwd') setView((G.view === null ? s.moves.length : G.view) + 1);
  else if (act === 'rev-exit') setView(null);
  else if (act === 'review') setView(Math.max(0, s.moves.length - 1));
  else if (act === 'show-result') showResult();
  else if (act === 'copy-sgf') copySGF();
});

$('#btn-start').addEventListener('click', startGame);
$('#btn-menu').addEventListener('click', toMenu);
$('#btn-again').addEventListener('click', startGame);
$('#btn-setup2').addEventListener('click', toMenu);
$('#btn-copy-sgf').addEventListener('click', copySGF);
$('#btn-save-sgf').addEventListener('click', saveSGF);
$('#btn-view').addEventListener('click', () => { closeOverlay('#result'); stopConfetti(); $('#board').focus(); });
$('#game-numbers').addEventListener('change', (e) => { SETUP.numbers = e.target.checked; saveSetup(); render(); });
$('#speed-btn').addEventListener('click', () => {
  const order = ['slow', 'normal', 'fast'];
  SETUP.speed = order[(order.indexOf(SETUP.speed) + 1) % 3];
  saveSetup();
  updateSpeed();
  toast(`Computer speed: ${SPEED_LABEL[SETUP.speed]}`);
});
function updateSpeed() { $('#speed-btn').textContent = `Speed · ${SPEED_LABEL[SETUP.speed]}`; }
function updateSound() {
  for (const b of document.querySelectorAll('.sound-btn')) {
    b.textContent = SETUP.sound ? '🔊' : '🔇';
    b.setAttribute('aria-pressed', String(SETUP.sound));
    b.setAttribute('aria-label', SETUP.sound ? 'Sound on' : 'Sound off');
  }
}
for (const b of document.querySelectorAll('.sound-btn')) b.addEventListener('click', () => { SETUP.sound = !SETUP.sound; saveSetup(); updateSound(); if (SETUP.sound) { wakeAudio(); sfx.tick(); } });
document.addEventListener('keydown', (e) => {
  if (!G || !$('#screen-game').classList.contains('active')) return;
  if (e.target.closest && e.target.closest('input, select, textarea, dialog')) return;
  if (e.metaKey || e.altKey) return;
  if ($('#confirm').classList.contains('open')) { if (e.key === 'Escape') { confirmYes = null; closeOverlay('#confirm'); } return; }
  if ($('#result').classList.contains('open')) { if (e.key === 'Escape') { closeOverlay('#result'); stopConfetti(); } return; }
  const s = cur();
  const key = e.key;
  if (reviewing()) {
    if (key === 'ArrowLeft' || key === 'ArrowUp') { e.preventDefault(); setView(G.view - 1); }
    else if (key === 'ArrowRight' || key === 'ArrowDown') { e.preventDefault(); setView(G.view + 1); }
    else if (key === 'Escape') setView(null);
    return;
  }
  if ((key === 'z' || key === 'Z') && e.ctrlKey) { e.preventDefault(); undo(); return; }
  if (e.ctrlKey) return;
  const dirs = { ArrowLeft: 0, ArrowUp: 1, ArrowDown: 2, ArrowRight: 3 };
  if (key in dirs) {
    if (e.target.closest && e.target.closest('.log')) return; // let the move list scroll
    e.preventDefault();
    G.kbd = true;
    nudge(dirs[key]);
    return;
  }
  const onBoard = e.target === document.body || e.target === $('#board') || e.target.closest('#board');
  if ((key === 'Enter' || key === ' ') && onBoard) {
    e.preventDefault();
    G.kbd = true;
    if (s.phase === 'scoring') { if (!G.marking) toggleDeadAt(G.cursor); return; }
    if (s.phase !== 'play') return;
    if (!isHuman(s.toPlay)) { explain(`Please wait: ${G.players[s.toPlay].name} is choosing a move.`); return; }
    if (G.preview !== null) placePreview(); else doPlay(G.cursor);
    return;
  }
  const myTurn = s.phase === 'play' && isHuman(s.toPlay);
  if (key === 'Escape' && G.preview !== null) { G.preview = null; render(); }
  else if ((key === 'p' || key === 'P') && myTurn) doPass();
  else if (key === 'u' || key === 'U') undo();
  else if ((key === 'h' || key === 'H') && myTurn) hint();
  else if (key === 'n' || key === 'N') { SETUP.numbers = !SETUP.numbers; $('#game-numbers').checked = SETUP.numbers; saveSetup(); render(); }
});

// ---------- start ----------
bindBoard();
renderSetup();
updateSpeed();
updateSound();
GameHelp.init(window.GoHelp(() => {
  const src = G && $('#screen-game').classList.contains('active') ? G.init : SETUP;
  return { size: src.size, handicap: src.handicap, komi: src.komi, scoring: src.scoring };
}));
})();
