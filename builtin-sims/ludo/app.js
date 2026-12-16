'use strict';
/* Ludo — UI, rendering, animation, input, and computer opponents. */

(() => {

const $ = s => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const SPEED = REDUCED ? 0.3 : 1; // animation time scale
const RGB = { red: '#ef4444', green: '#22c55e', yellow: '#facc15', blue: '#3b82f6' };

const sleep = ms => new Promise(res => setTimeout(res, ms * SPEED));
const rnd = n => Math.floor(Math.random() * n);
const cap = s => s[0].toUpperCase() + s.slice(1);
const ordinal = n => `${n}${['st', 'nd', 'rd'][n - 1] || 'th'}`;

// Chrome only allows vibration after a real user gesture, so gate it on the first input.
let gestured = false;
document.addEventListener('pointerdown', () => { gestured = true; }, true);
document.addEventListener('keydown', () => { gestured = true; }, true);
const buzz = ms => { if (!gestured) return; try { navigator.vibrate?.(ms); } catch { /* not available */ } };

// ---- audio ----------------------------------------------------------------
let audioCtx = null;
let soundOn = true;

function beep(freq, dur = 0.07, type = 'triangle', vol = 0.045) {
  if (!soundOn || !audioCtx) return;
  try {
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  } catch { /* audio is optional */ }
}
const chime = () => { beep(660, 0.1); setTimeout(() => beep(880, 0.15, 'sine', 0.05), 110); };

document.addEventListener('pointerdown', () => {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* none */ }
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
});

// ---- svg helpers ------------------------------------------------------------
const board = $('#board');
let layerStatic, layerMarks, layerTokens;

function svgEl(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.append(node);
  return node;
}

function starPath(cx, cy, outer, inner) {
  const pts = [];
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    const b = a + Math.PI / 5;
    pts.push([cx + Math.cos(a) * outer, cy + Math.sin(a) * outer]);
    pts.push([cx + Math.cos(b) * inner, cy + Math.sin(b) * inner]);
  }
  return 'M' + pts.map(p => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L') + 'Z';
}

// ---- board ------------------------------------------------------------------
function buildBoard() {
  board.replaceChildren();
  layerStatic = svgEl('g', {}, board);
  layerMarks = svgEl('g', {}, board);
  layerTokens = svgEl('g', {}, board);

  svgEl('rect', { x: 0, y: 0, width: 15, height: 15, rx: 1.4, fill: '#0c1119' }, layerStatic);

  // home yards with resting slots
  for (const color of Rules.COLORS) {
    const [row, col] = Rules.YARD_ORIGIN[color];
    const g = svgEl('g', { class: 'yard', 'data-color': color, style: `color:${RGB[color]}` }, layerStatic);
    svgEl('rect', {
      class: 'frame', x: col, y: row, width: 6, height: 6, rx: 1,
      fill: RGB[color], 'fill-opacity': 0.13,
      stroke: RGB[color], 'stroke-opacity': 0.5, 'stroke-width': 0.08,
    }, g);
    for (const [r, c] of Rules.YARD_SLOTS[color]) {
      svgEl('circle', {
        cx: c + 0.5, cy: r + 0.5, r: 0.34, fill: '#0a0f16',
        stroke: RGB[color], 'stroke-opacity': 0.45, 'stroke-width': 0.06, 'stroke-dasharray': '0.12 0.1',
      }, g);
    }
  }

  // shared track
  for (let i = 0; i < Rules.TRACK; i++) {
    const [r, c] = Rules.RING[i];
    const startColor = Rules.COLORS.find(k => Rules.START[k] === i);
    svgEl('rect', { x: c, y: r, width: 1, height: 1, class: 'cell', fill: '#1c2430' }, layerStatic);
    if (startColor) {
      // colour the start square and draw a chevron pointing along the travel
      svgEl('rect', { x: c + 0.06, y: r + 0.06, width: 0.88, height: 0.88, class: 'cell', fill: RGB[startColor] }, layerStatic);
      const [nr, nc] = Rules.RING[(i + 1) % Rules.TRACK];
      const dr = nr - r, dc = nc - c;
      const len = Math.hypot(dr, dc);
      const ux = dc / len, uy = dr / len;
      const cx = c + 0.5, cy = r + 0.5;
      const tip = `${cx + ux * 0.3},${cy + uy * 0.3}`;
      const b1 = `${cx - ux * 0.14 + -uy * 0.17},${cy - uy * 0.14 + ux * 0.17}`;
      const b2 = `${cx - ux * 0.14 + uy * 0.17},${cy - uy * 0.14 - ux * 0.17}`;
      svgEl('polygon', { points: `${tip} ${b1} ${b2}`, fill: 'rgba(10,14,21,0.5)' }, layerStatic);
    } else if (Rules.SAFE.has(i)) {
      svgEl('rect', { x: c + 0.06, y: r + 0.06, width: 0.88, height: 0.88, class: 'cell', fill: '#232e3d' }, layerStatic);
      svgEl('path', { d: starPath(c + 0.5, r + 0.5, 0.3, 0.13), fill: '#93a6bd' }, layerStatic);
    }
  }

  // home columns
  for (const color of Rules.COLORS) {
    for (const [r, c] of Rules.HOME_COL[color]) {
      svgEl('rect', { x: c, y: r, width: 1, height: 1, class: 'cell', fill: RGB[color], 'fill-opacity': 0.5 }, layerStatic);
    }
  }

  // centre finish: four triangles pointing in
  const m = 7.5;
  const tris = {
    green: `6,6 9,6 ${m},${m}`,
    yellow: `9,6 9,9 ${m},${m}`,
    blue: `9,9 6,9 ${m},${m}`,
    red: `6,9 6,6 ${m},${m}`,
  };
  for (const color of Rules.COLORS) {
    svgEl('polygon', { points: tris[color], fill: RGB[color], 'fill-opacity': 0.55, stroke: '#0c1119', 'stroke-width': 0.05 }, layerStatic);
  }
}

// ---- tokens -------------------------------------------------------------------
// Tokens are ~25px, so a finger needs a bigger target: tapping anywhere within a
// 44px circle of a movable token picks the nearest one (see onBoardPointerdown).
const TOKPOS = new WeakMap(); // token element -> its current board point

function setPos(el, p) {
  el.style.transform = `translate(${p.x}px, ${p.y}px)`;
  TOKPOS.set(el, p);
}

function makeToken(color, i) {
  const g = svgEl('g', { class: 'token', role: 'button', tabindex: '-1', 'aria-label': `${cap(color)} token ${i + 1}` }, layerTokens);
  svgEl('circle', { class: 'halo', r: 0.43 }, g);
  svgEl('circle', { r: 0.3, fill: RGB[color], stroke: '#0a0f16', 'stroke-width': 0.06 }, g);
  svgEl('circle', { r: 0.09, cx: -0.09, cy: -0.11, fill: 'rgba(255,255,255,0.85)' }, g);
  g.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTokenTap(color, i); }
  });
  setPos(g, Rules.pointAt(color, -1, i));
  return g;
}

// A tap on the board picks the nearest movable token within a 44px hit circle,
// so stacked tokens stay individually tappable no matter how close they sit.
function onBoardPointerdown(e) {
  if (!S || !S.waitMove || !S.pendingMoves.length) return;
  const rect = board.getBoundingClientRect();
  if (!rect.width) return;
  const px = (e.clientX - rect.left) / rect.width * 16.2 - 0.6;
  const py = (e.clientY - rect.top) / rect.height * 16.2 - 0.6;
  const radius = Math.max(0.5, 22 / (rect.width / 16.2)); // 22px in user units
  let best = null;
  let bestD = Infinity;
  for (const m of S.pendingMoves) {
    const p = TOKPOS.get(S.tokenEls[m.color][m.token]);
    const d = Math.hypot(px - p.x, py - p.y);
    if (d <= radius && d <= bestD) { bestD = d; best = m; } // ties favour the top token
  }
  if (best) onTokenTap(best.color, best.token);
}

// Place every token at its cell, spreading stacks so each stays tappable.
function syncTokens() {
  if (!S) return;
  const groups = new Map();
  for (const color in S.tokenEls) {
    for (let i = 0; i < 4; i++) {
      const rel = S.state.tokens[color][i];
      const el = S.tokenEls[color][i];
      el.classList.remove('moving');
      if (rel < 0) { setPos(el, Rules.pointAt(color, -1, i)); continue; }
      let key, base;
      if (rel < Rules.TRACK) {
        key = 'a' + Rules.absTrack(color, rel);
      } else if (rel < Rules.FINISH) {
        key = 'h' + color + rel;
      } else {
        key = 'f' + color;
      }
      base = Rules.pointAt(color, rel, i);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ el, base });
    }
  }
  for (const list of groups.values()) {
    list.forEach((it, j) => {
      const n = list.length;
      const dx = (j - (n - 1) / 2) * 0.3;
      const dy = n > 2 && j % 2 ? 0.1 : 0;
      setPos(it.el, { x: it.base.x + dx, y: it.base.y + dy });
    });
  }
}

function markMovable(moves) {
  S.pendingMoves = moves;
  for (const color in S.tokenEls) {
    for (let i = 0; i < 4; i++) {
      const el = S.tokenEls[color][i];
      const movable = moves.some(m => m.color === color && m.token === i);
      el.classList.toggle('movable', movable);
      el.setAttribute('tabindex', movable ? '0' : '-1');
      el.setAttribute('aria-label', movable ? `Move ${color} token ${i + 1}` : `${cap(color)} token ${i + 1}`);
    }
  }
}

function showTargets(moves) {
  layerMarks.replaceChildren();
  for (const m of moves) {
    const p = Rules.pointAt(m.color, m.to, m.token);
    svgEl('circle', {
      class: 'target', cx: p.x, cy: p.y, r: 0.4, fill: 'none',
      stroke: 'rgba(248,250,252,0.55)', 'stroke-width': 0.06, 'stroke-dasharray': '0.16 0.12',
    }, layerMarks);
  }
}
function clearTargets() { layerMarks.replaceChildren(); }

function setActiveYard(color) {
  board.querySelectorAll('.yard').forEach(g => g.classList.toggle('active', g.dataset.color === color));
}

// ---- dice -----------------------------------------------------------------------
const diceBtn = $('#btn-dice');
const dieSvg = $('#die');
const diceLabel = $('#dice-label');
const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

function drawDice(n) {
  dieSvg.replaceChildren();
  svgEl('rect', { x: 1, y: 1, width: 22, height: 22, rx: 5, fill: '#eef2f7' }, dieSvg);
  for (const idx of PIPS[n]) {
    svgEl('circle', { cx: 6.5 + (idx % 3) * 5.5, cy: 6.5 + Math.floor(idx / 3) * 5.5, r: 2, fill: '#10161f' }, dieSvg);
  }
}

async function animateDice(roll) {
  setDiceEnabled(false);
  dieSvg.classList.add('rolling');
  for (let i = 0; i < (REDUCED ? 2 : 8); i++) {
    drawDice(1 + rnd(6));
    await sleep(60);
  }
  dieSvg.classList.remove('rolling');
  drawDice(roll);
  beep(300, 0.06, 'square', 0.04);
  buzz(12);
  await sleep(240);
}

function setDiceEnabled(on) { diceBtn.disabled = !on; }
function setDiceLabel(text) { diceLabel.textContent = text; }

// ---- computer brain -----------------------------------------------------------------
// Would an opponent reach `rel` (abs track square) within one roll from behind?
function inDanger(state, color, rel) {
  if (rel < 0 || rel >= Rules.TRACK) return false;
  const abs = Rules.absTrack(color, rel);
  if (Rules.SAFE.has(abs)) return false;
  for (const c of state.order) {
    if (c === color) continue;
    for (const p of state.tokens[c]) {
      if (p < 0 || p >= Rules.TRACK) continue;
      const d = (abs - Rules.absTrack(c, p) + Rules.TRACK) % Rules.TRACK;
      if (d >= 1 && d <= 6) return true;
    }
  }
  return false;
}

function computerChoose(state, roll, moves) {
  let best = moves[0];
  let bestScore = -Infinity;
  for (const m of moves) {
    const res = Rules.applyMove(state, m, roll);
    let score = rnd(10) * 0.05; // tiny jitter so ties do not look mechanical
    if (res.captured.length) score += 5000;
    if (res.finished) score += 4000;
    if (m.from < 0) score += 3000; // get a token out when the six allows it
    if (inDanger(state, m.color, m.from)) score += 2200; // run from a hunter
    score += m.to * 3; // otherwise advance the furthest runner
    if (m.to < Rules.TRACK && Rules.SAFE.has(Rules.absTrack(m.color, m.to))) score += 60;
    if (inDanger(res.state, m.color, m.to)) score -= 400; // do not park in the firing line
    if (score > bestScore) { bestScore = score; best = m; }
  }
  return best;
}

// ---- game flow ------------------------------------------------------------------------
let S = null; // { gen, players, state, tokenEls, waitRoll, waitMove, pendingMoves, ended }
let gen = 0;

function startGame(players) {
  gen++;
  S = {
    gen,
    players: players.map(p => ({ ...p })),
    state: Rules.createState(players.map(p => p.color)),
    tokenEls: {},
    waitRoll: null,
    waitMove: null,
    pendingMoves: [],
    ended: false,
  };
  showScreen('game');
  $('#btn-finish').hidden = true;
  $('#result').classList.remove('open');
  buildBoard();
  for (const p of S.players) {
    S.tokenEls[p.color] = [];
    for (let i = 0; i < 4; i++) S.tokenEls[p.color].push(makeToken(p.color, i));
  }
  runTurn();
}

function onTokenTap(color, i) {
  if (!S || !S.waitMove || S.state.turn !== color) return;
  const move = S.pendingMoves.find(m => m.color === color && m.token === i);
  if (!move) return;
  const wait = S.waitMove;
  S.waitMove = null;
  markMovable([]);
  clearTargets();
  buzz(10);
  wait(move);
}

const die = n => 1 + rnd(n);

async function runTurn() {
  const myGen = gen;
  const alive = () => S && !S.ended && S.gen === myGen;

  while (alive()) {
    const state = S.state;
    const player = S.players.find(p => p.color === state.turn);
    const bonus = state.sixes > 0;
    setActiveYard(state.turn);
    diceBtn.style.borderColor = RGB[state.turn];
    setStatus(state.turn, player.computer ? `${cap(state.turn)} — computer's turn` : `${cap(state.turn)} — roll the dice`);
    setDiceLabel(player.computer ? 'Rolling…' : bonus ? 'Roll again' : 'Roll');

    let roll;
    if (player.computer) {
      await sleep(620);
      if (!alive()) return;
      roll = die(6);
    } else {
      roll = await new Promise(res => { S.waitRoll = res; setDiceEnabled(true); });
      if (!alive()) return;
    }
    await animateDice(roll);
    if (!alive()) return;
    setDiceLabel(`Rolled ${roll}`);

    // three sixes in a row: the third one is not played
    if (Rules.isForfeit(state, roll)) {
      setStatus(state.turn, `${cap(state.turn)} rolled three sixes — turn forfeited`);
      toast('Three sixes — no move, next player');
      buzz(35);
      beep(160, 0.15, 'sawtooth', 0.05);
      await sleep(950);
      if (!alive()) return;
      S.state = Rules.endTurn(S.state, roll, null);
      continue;
    }

    const moves = Rules.legalMoves(S.state, roll);
    if (!moves.length) {
      setStatus(state.turn, `${cap(state.turn)} rolled ${roll} — no legal move`);
      await sleep(900);
      if (!alive()) return;
      S.state = Rules.endTurn(S.state, roll, null);
      continue;
    }

    let move;
    if (player.computer) {
      setStatus(state.turn, `${cap(state.turn)} rolled ${roll} — choosing a move`);
      await sleep(500);
      if (!alive()) return;
      move = computerChoose(S.state, roll, moves);
    } else if (Rules.allEquivalent(moves)) {
      // every move lands on the same square (yard starts, a stack, …): just play it
      await sleep(350);
      if (!alive()) return;
      move = moves[0];
    } else {
      setStatus(state.turn, `${cap(state.turn)} rolled ${roll} — tap a token to move`);
      showTargets(moves);
      move = await new Promise(res => { S.waitMove = res; markMovable(moves); });
      if (!alive()) return;
      clearTargets();
    }
    markMovable([]);

    const result = Rules.applyMove(S.state, move, roll);
    S.state = result.state;
    await animateMove(move, result);
    if (!alive()) return;

    if (result.captured.length) {
      const victims = [...new Set(result.captured.map(c => cap(c.color)))].join(' and ');
      toast(`${cap(move.color)} captured ${victims}!`);
      buzz(25);
      beep(170, 0.12, 'sawtooth', 0.06);
    }
    if (result.finished) {
      const place = S.state.finishOrder.indexOf(move.color) + 1;
      toast(`${cap(move.color)} brought a token home — ${ordinal(place)} player done`);
      buzz(40);
      chime();
      $('#btn-finish').hidden = false;
    }
    if (isGameOver()) {
      await sleep(500);
      endGame();
      return;
    }
    S.state = Rules.endTurn(S.state, roll, result);
  }
}

function isGameOver() {
  return S.players.filter(p => !Rules.hasWon(S.state, p.color)).length <= 1;
}

async function animateMove(move, result) {
  const el = S.tokenEls[move.color][move.token];
  const steps = [];
  if (move.from < 0) {
    steps.push(move.to); // out of the yard, one hop onto the start square
  } else {
    for (let rel = move.from + 1; rel <= move.to; rel++) steps.push(rel);
  }
  layerTokens.append(el); // raise the moving token above the rest
  const hopMs = Math.round(90 * SPEED);
  el.style.transitionDuration = `${hopMs}ms`;
  el.classList.add('moving');
  for (const rel of steps) {
    setPos(el, Rules.pointAt(move.color, rel, move.token));
    beep(560, 0.025, 'square', 0.018);
    await sleep(90);
  }
  el.classList.remove('moving');
  el.style.transitionDuration = '';

  if (result.captured.length) {
    await sleep(120);
    for (const victim of result.captured) {
      const cel = S.tokenEls[victim.color][victim.token];
      cel.classList.add('flying');
      setPos(cel, Rules.pointAt(victim.color, -1, victim.token));
    }
    buzz(20);
    await sleep(430);
    for (const victim of result.captured) {
      S.tokenEls[victim.color][victim.token].classList.remove('flying');
    }
  }
  syncTokens();
}

// ---- status, toast, results ------------------------------------------------------------
function setStatus(color, msg) {
  $('#status').innerHTML = `<span class="dot" style="background:${RGB[color]}"></span><span>${msg}</span>`;
}

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1500);
}

function endGame() {
  if (!S || S.ended) return;
  S.ended = true;
  gen++;
  setDiceEnabled(false);
  setActiveYard(null);
  const finished = S.state.finishOrder.slice();
  const rest = S.players.map(p => p.color)
    .filter(c => !finished.includes(c))
    .sort((a, b) => Rules.progress(S.state, b) - Rules.progress(S.state, a));
  const list = $('#result-list');
  list.replaceChildren();
  finished.concat(rest).forEach((color, i) => {
    const li = document.createElement('li');
    const note = i < finished.length ? (i === 0 ? ' — winner' : ' — finished') : ` — ${Math.round(Rules.progress(S.state, color) / (4 * (Rules.FINISH + 1)) * 100)}% of the way`;
    li.innerHTML = `<span class="rank">${i + 1}</span><span class="dot" style="background:${RGB[color]}"></span><span>${cap(color)}${note}</span>`;
    list.append(li);
  });
  $('#result-title').textContent = `${cap(finished.concat(rest)[0])} wins!`;
  $('#result').classList.add('open');
}

// ---- screens + setup ------------------------------------------------------------------------
const SETUP = { count: 2, type: { red: 'human', green: 'computer', yellow: 'computer', blue: 'computer' } };

function showScreen(name) {
  $('#screen-setup').classList.toggle('active', name === 'setup');
  $('#screen-game').classList.toggle('active', name === 'game');
}

// A segmented control picks the button whose data-<attr> was clicked.
function bindSeg(container, attr, onPick) {
  container.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn || !container.contains(btn)) return;
    for (const b of container.querySelectorAll('button')) b.classList.toggle('on', b === btn);
    onPick(btn.dataset[attr]);
  });
}

function refreshSetup() {
  const seats = Rules.SEATS[SETUP.count];
  document.querySelectorAll('.row').forEach(row => {
    row.classList.toggle('off', !seats.includes(row.dataset.color));
  });
}

function renderSound() {
  const label = soundOn ? '🔊' : '🔇';
  $('#btn-sound-setup').textContent = label;
  $('#btn-sound-game').textContent = label;
}

bindSeg($('#seg-count'), 'count', v => { SETUP.count = +v; refreshSetup(); });
for (const row of document.querySelectorAll('.row')) {
  const color = row.dataset.color;
  bindSeg(row.querySelector('.seg'), 'type', v => { SETUP.type[color] = v; });
}
refreshSetup();

$('#btn-start').addEventListener('click', () => {
  const players = Rules.SEATS[SETUP.count]
    .map(c => ({ color: c, computer: SETUP.type[c] === 'computer' }));
  startGame(players);
});
$('#btn-menu').addEventListener('click', () => { gen++; S = null; $('#result').classList.remove('open'); showScreen('setup'); });
$('#btn-finish').addEventListener('click', endGame);
$('#btn-again').addEventListener('click', () => { if (S) startGame(S.players); });
$('#btn-setup2').addEventListener('click', () => { gen++; S = null; $('#result').classList.remove('open'); showScreen('setup'); });

for (const id of ['#btn-sound-setup', '#btn-sound-game']) {
  $(id).addEventListener('click', () => { soundOn = !soundOn; renderSound(); });
}

diceBtn.addEventListener('click', () => {
  if (!S || !S.waitRoll) return;
  const wait = S.waitRoll;
  S.waitRoll = null;
  wait(die(6)); // runTurn animates the roll once it has the value
});

drawDice(6);
renderSound();
board.addEventListener('pointerdown', onBoardPointerdown);

})();
