'use strict';
(() => {
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const NS = 'http://www.w3.org/2000/svg';
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const SPEEDS = { slow: 1.55, normal: 1, fast: 0.4 };
const SPEED_LABEL = { slow: 'Speed · Calm', normal: 'Speed · Normal', fast: 'Speed · Fast' };
const NAMES = { rose: 'Rose', sky: 'Sky', gold: 'Gold', cream: 'Cream' };
const RES_C = { lumber: '#2f7d4a', brick: '#c45c32', wool: '#8bc34a', grain: '#e4c04a', ore: '#8a93a3' };
const TER_C = { forest: ['#3f9a5c', '#245c38'], pasture: ['#b5d86a', '#6f9a32'], field: ['#f0d265', '#c9a227'], hill: ['#d57548', '#8c3a22'], mountain: ['#b0b8c6', '#5d6572'], desert: ['#ead29a', '#c9a86a'] };
const cap = (c) => NAMES[c] || c;
const sleep = (ms) => new Promise((res) => setTimeout(res, REDUCED ? 0 : ms));

const SETUP = {
  count: 3,
  speed: 'normal',
  type: { rose: 'human', sky: 'computer', gold: 'computer', cream: 'computer' },
  house: { board: 'beginner', victory: 10, friendlyRobber: false },
};

let audioCtx = null;
let soundOn = true;
let gestured = false;
document.addEventListener('pointerdown', () => {
  gestured = true;
  if (!audioCtx) try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* none */ }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
}, true);
function beep(freq, dur = 0.07, type = 'triangle', vol = 0.04, delay = 0) {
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
  roll: () => { for (let i = 0; i < 5; i++) beep(180 + Math.random() * 220, 0.04, 'square', 0.02, i * 0.05); },
  build: () => { beep(420, 0.08); beep(640, 0.1, 'sine', 0.04, 0.07); },
  card: () => beep(880, 0.06, 'sine', 0.03),
  steal: () => { beep(180, 0.12, 'sawtooth', 0.05); },
  win: () => [523, 659, 784, 1046].forEach((f, i) => beep(f, 0.22, 'sine', 0.05, i * 0.13)),
  no: () => beep(140, 0.12, 'square', 0.03),
};

function el(tag, attrs = {}, parent = null) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.append(n);
  return n;
}

function drawBoard(svg, board, opts = {}) {
  svg.replaceChildren();
  const defs = el('defs', {}, svg);
  for (const [t, [a, b]] of Object.entries(TER_C)) {
    const g = el('linearGradient', { id: `${svg.id}-${t}`, x1: 0, y1: 0, x2: 1, y2: 1 }, defs);
    el('stop', { offset: 0, 'stop-color': a }, g);
    el('stop', { offset: 1, 'stop-color': b }, g);
  }
  const water = el('radialGradient', { id: `${svg.id}-water`, cx: '50%', cy: '45%', r: '70%' }, defs);
  el('stop', { offset: 0, 'stop-color': '#7eb6c9' }, water);
  el('stop', { offset: 1, 'stop-color': '#2e6d82' }, water);
  const sh = el('filter', { id: `${svg.id}-sh` }, defs);
  el('feDropShadow', { dx: 0, dy: 0.08, stdDeviation: 0.08, 'flood-opacity': 0.35 }, sh);

  el('circle', { cx: 0, cy: 0.2, r: 6.35, fill: `url(#${svg.id}-water)` }, svg);
  const sea = el('g', { 'aria-hidden': 'true' }, svg);
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    el('ellipse', { cx: Math.cos(a) * 5.9, cy: Math.sin(a) * 5.15, rx: 0.55, ry: 0.22, fill: '#ffffff22', transform: `rotate(${a * 50} ${Math.cos(a) * 5.9} ${Math.sin(a) * 5.15})` }, sea);
  }

  const hexG = el('g', { id: `${svg.id}-hexes` }, svg);
  for (const h of board.hexes) {
    const pts = Rules.hexCorners(h.x, h.y).map((p) => `${p.x},${p.y}`).join(' ');
    const g = el('g', { class: 'hex', 'data-hid': h.id }, hexG);
    el('polygon', { points: pts, fill: `url(#${svg.id}-${h.terrain})`, stroke: '#1c2e2855', 'stroke-width': 0.04, filter: `url(#${svg.id}-sh)` }, g);
    if (h.number) {
      el('circle', { cx: h.x, cy: h.y, r: 0.32, fill: '#f7f1df', stroke: '#20393233', 'stroke-width': 0.03 }, g);
      const red = h.number === 6 || h.number === 8;
      el('text', { x: h.x, y: h.y + 0.08, 'text-anchor': 'middle', 'font-size': 0.28, 'font-weight': 800, fill: red ? '#c44536' : '#203932', 'font-family': 'Georgia, serif' }, g).textContent = h.number;
      const pips = Rules.PIPS[h.number];
      for (let i = 0; i < pips; i++) {
        const dx = (i - (pips - 1) / 2) * 0.09;
        el('circle', { cx: h.x + dx, cy: h.y + 0.2, r: 0.028, fill: red ? '#c44536' : '#203932' }, g);
      }
    }
    el('polygon', { class: 'hex-hit', points: pts, fill: 'transparent', 'data-hid': h.id, style: 'cursor:pointer' }, g);
  }

  const portG = el('g', {}, svg);
  for (const p of board.ports) {
    const a = board.vertices[p.vertices[0]];
    const b = board.vertices[p.vertices[1]];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const ox = mx * 1.22;
    const oy = my * 1.22;
    el('line', { x1: mx, y1: my, x2: ox, y2: oy, stroke: '#f7f1df', 'stroke-width': 0.08, 'stroke-linecap': 'round' }, portG);
    el('circle', { cx: ox, cy: oy, r: 0.22, fill: p.resource ? RES_C[p.resource] : '#f7f1df', stroke: '#20393255', 'stroke-width': 0.03 }, portG);
    el('text', { x: ox, y: oy + 0.07, 'text-anchor': 'middle', 'font-size': 0.16, 'font-weight': 800, fill: p.resource ? '#fff' : '#203932' }, portG).textContent = p.ratio === 3 ? '3:1' : '2:1';
  }

  const roadG = el('g', { id: `${svg.id}-roads` }, svg);
  const edgeHit = el('g', { id: `${svg.id}-edgehit` }, svg);
  for (const e of board.edges) {
    const a = board.vertices[e.v1];
    const b = board.vertices[e.v2];
    el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: 'transparent', 'stroke-width': 0.28, 'stroke-linecap': 'round', class: 'edge-hit', 'data-eid': e.id, style: 'cursor:pointer' }, edgeHit);
    el('line', { id: `${svg.id}-e${e.id}`, x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: 'transparent', 'stroke-width': 0.1, 'stroke-linecap': 'round' }, roadG);
  }
  const pieceG = el('g', { id: `${svg.id}-pieces` }, svg);
  const vertHit = el('g', { id: `${svg.id}-verthit` }, svg);
  for (const v of board.vertices) {
    el('circle', { cx: v.x, cy: v.y, r: 0.22, fill: 'transparent', class: 'vert-hit', 'data-vid': v.id, style: 'cursor:pointer' }, vertHit);
    el('g', { id: `${svg.id}-v${v.id}`, transform: `translate(${v.x} ${v.y})` }, pieceG);
  }
  const hl = el('g', { id: `${svg.id}-hl` }, svg);
  const rob = el('g', { id: `${svg.id}-robber` }, svg);
  return { svg, hexG, roadG, pieceG, hl, rob, edgeHit, vertHit };
}

function paintPieces(L, state) {
  for (const e of state.board.edges) {
    const line = L.svg.querySelector(`#${L.svg.id}-e${e.id}`);
    if (!line) continue;
    const own = Rules.roadOwner(state, e.id);
    if (own == null) {
      line.setAttribute('stroke', 'transparent');
      line.setAttribute('stroke-width', '0.1');
    } else {
      line.setAttribute('stroke', Rules.COLOR_HEX[state.players[own].color]);
      line.setAttribute('stroke-width', '0.12');
    }
  }
  for (const v of state.board.vertices) {
    const g = L.svg.querySelector(`#${L.svg.id}-v${v.id}`);
    if (!g) continue;
    g.replaceChildren();
    const b = Rules.buildingAt(state, v.id);
    if (!b) continue;
    const c = Rules.COLOR_HEX[state.players[b.player].color];
    if (b.kind === 'settlement') {
      el('path', { d: 'M-0.14 0.08 L0 -0.16 L0.14 0.08 V0.16 H-0.14Z', fill: c, stroke: '#fff', 'stroke-width': 0.03 }, g);
    } else {
      el('path', { d: 'M-0.16 0.16 V-0.02 H-0.02 V-0.16 H0.08 V-0.02 H0.16 V0.16Z', fill: c, stroke: '#fff', 'stroke-width': 0.03 }, g);
    }
  }
  const rob = L.rob;
  rob.replaceChildren();
  const h = state.board.hexes[state.board.robber];
  el('ellipse', { cx: h.x + 0.18, cy: h.y + 0.22, rx: 0.16, ry: 0.07, fill: '#000', opacity: 0.35 }, rob);
  el('circle', { cx: h.x + 0.16, cy: h.y + 0.02, r: 0.13, fill: '#2a2a2a', stroke: '#111', 'stroke-width': 0.02 }, rob);
  el('circle', { cx: h.x + 0.12, cy: h.y - 0.02, r: 0.04, fill: '#666' }, rob);
}

function highlight(L, state, maps) {
  L.hl.replaceChildren();
  if (!maps) return;
  if (maps.vertex) {
    const set = new Set(maps.vertex);
    for (const v of state.board.vertices) {
      if (!set.has(v.id)) continue;
      el('circle', { cx: v.x, cy: v.y, r: 0.2, fill: 'none', stroke: '#ffca80', 'stroke-width': 0.05, class: 'pulse' }, L.hl);
      el('circle', { cx: v.x, cy: v.y, r: 0.08, fill: '#fffdf7' }, L.hl);
    }
  }
  if (maps.edge) {
    const set = new Set(maps.edge);
    for (const e of state.board.edges) {
      if (!set.has(e.id)) continue;
      const a = state.board.vertices[e.v1];
      const b = state.board.vertices[e.v2];
      el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: '#ffca80', 'stroke-width': 0.16, 'stroke-linecap': 'round', opacity: 0.85 }, L.hl);
    }
  }
  if (maps.hex) {
    const set = new Set(maps.hex);
    for (const h of state.board.hexes) {
      if (!set.has(h.id)) continue;
      const pts = Rules.hexCorners(h.x, h.y).map((p) => `${p.x},${p.y}`).join(' ');
      el('polygon', { points: pts, fill: '#ffca8033', stroke: '#c44536', 'stroke-width': 0.07 }, L.hl);
    }
  }
}

(function paintHero() {
  const rng = Rules.mulberry32(27);
  let s = Rules.createGame(3, { board: 'beginner' }, rng);
  while (s.phase.startsWith('setup')) {
    const act = window.AI.choose(s, rng);
    const res = Rules.applyAction(s, act, rng);
    if (!res.ok) break;
    s = res.state;
  }
  paintPieces(drawBoard($('#hero-board'), s.board), s);
})();

const L = drawBoard($('#board'), Rules.makeBoard({ board: 'beginner' }, Rules.mulberry32(1)));
let S = null;
let gen = 0;
let wait = null;
let lastHuman = -1;

function showScreen(name) {
  $('#screen-setup').classList.toggle('active', name === 'setup');
  $('#screen-game').classList.toggle('active', name === 'game');
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2200);
}

function live(msg) {
  $('#status').textContent = msg;
  $('#live').textContent = msg;
  $('#tray-title').textContent = msg;
}

function logLine(state, text, color) {
  const li = document.createElement('li');
  li.style.setProperty('--c', Rules.COLOR_HEX[color] || '#888');
  li.innerHTML = `<i></i><span>${text}</span>`;
  $('#log').prepend(li);
}

function cpuPace() {
  return SPEEDS[SETUP.speed] * (REDUCED ? 0.35 : 1);
}

function humans() {
  return S.players.filter((p) => !p.computer).length;
}

function renderPlayers() {
  if (!S) return;
  const hide = humans() > 1;
  const actor = S.state.actor;
  const actorHuman = !S.players[actor].computer;
  $('#players').style.setProperty('--n', S.players.length);
  $('#players').innerHTML = S.players.map((pl) => {
    const p = S.state.players[pl.id];
    const showHand = !hide || (actorHuman && actor === pl.id && !pl.computer);
    const chips = showHand
      ? Rules.RESOURCES.map((r) => p.resources[r] ? `<span class="chip"><i style="--rc:${RES_C[r]}"></i>${p.resources[r]}</span>` : '').join('')
      : `<span class="chip">${Rules.resCount(p.resources)} cards</span>`;
    const on = S.state.actor === pl.id && S.state.winner == null;
    const awards = `${S.state.longestRoad === pl.id ? ' Road' : ''}${S.state.largestArmy === pl.id ? ' Army' : ''}`;
    return `<div class="player ${on ? 'on' : ''}" style="--c:${Rules.COLOR_HEX[pl.color]}" data-pid="${pl.id}">
      <span class="pawn"></span>
      <b>${cap(pl.color)} <small>${pl.computer ? 'computer' : 'you'}</small></b>
      <span class="vp">${Rules.visibleVP(S.state, pl.id)}${p.vpCards && showHand && !pl.computer ? `+${p.vpCards}` : ''}</span>
      <small>${chips}${awards}</small>
    </div>`;
  }).join('');
}

function renderCosts() {
  const c = Rules.COSTS;
  $('#costs').innerHTML = `
    <span>Road <b>wood brick</b></span>
    <span>Settlement <b>wood brick wool grain</b></span>
    <span>City <b>2 grain 3 ore</b></span>
    <span>Dev card <b>wool grain ore</b></span>
    <span>Bank default <b>4:1</b> · target <b>${SETUP.house.victory} VP</b></span>`;
}

function setDice(d1, d2) {
  $('#die1').textContent = d1 || '·';
  $('#die2').textContent = d2 || '·';
  $('#die1').classList.add('spin');
  $('#die2').classList.add('spin');
  setTimeout(() => { $('#die1').classList.remove('spin'); $('#die2').classList.remove('spin'); }, 400);
}

function renderBoard() {
  if (!S) return;
  paintPieces(L, S.state);
  const st = S.state;
  const acts = Rules.legalActions(st);
  const maps = {};
  if (S.players[st.actor].computer) {
    if (L.edgeHit) L.edgeHit.style.pointerEvents = 'none';
    if (L.vertHit) L.vertHit.style.pointerEvents = 'none';
    highlight(L, st, maps);
    return;
  }
  const hex = st.phase === 'robber';
  if (L.edgeHit) L.edgeHit.style.pointerEvents = !hex && (st.phase === 'setupRoad' || st.phase === 'roadBuilding' || st.phase === 'main') ? 'auto' : 'none';
  if (L.vertHit) L.vertHit.style.pointerEvents = !hex && (st.phase === 'setupSettlement' || st.phase === 'main') ? 'auto' : 'none';
  const verts = acts.filter((a) => a.vertex != null).map((a) => a.vertex);
  const edges = acts.filter((a) => a.edge != null).map((a) => a.edge);
  const hexes = acts.filter((a) => a.hex != null).map((a) => a.hex);
  if (verts.length) maps.vertex = verts;
  if (edges.length) maps.edge = edges;
  if (hexes.length) maps.hex = hexes;
  highlight(L, st, maps);
}

function actionButtons() {
  const box = $('#actions');
  box.replaceChildren();
  if (!S || S.ended) return;
  const st = S.state;
  const pl = S.players[st.actor];
  if (pl.computer) {
    $('#tray-sub').textContent = 'Thinking…';
    return;
  }
  const add = (label, fn, primary) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = primary ? 'cta' : 'btn';
    b.textContent = label;
    b.addEventListener('click', fn);
    box.append(b);
    return b;
  };
  if (st.phase === 'preRoll') {
    $('#tray-sub').textContent = 'Play a card or roll. Space rolls.';
    add('Roll', () => resolveWait({ type: 'roll' }), true);
    if (Rules.playableDev(st, st.actor, 'knight')) add('Knight', () => resolveWait({ type: 'playKnight' }));
    if (Rules.playableDev(st, st.actor, 'yearOfPlenty')) add('Year of Plenty', () => yopModal());
    if (Rules.playableDev(st, st.actor, 'monopoly')) add('Monopoly', () => monoModal());
    if (Rules.playableDev(st, st.actor, 'roadBuilding')) add('Road Building', () => resolveWait({ type: 'playRoadBuilding' }));
  } else if (st.phase === 'main') {
    $('#tray-sub').textContent = 'Trade, build, or end turn.';
    add('Trade bank', () => bankModal());
    add('Offer trade', () => offerModal());
    add('Buy card', () => resolveWait({ type: 'buyDev' }));
    if (Rules.playableDev(st, st.actor, 'knight')) add('Knight', () => resolveWait({ type: 'playKnight' }));
    if (Rules.playableDev(st, st.actor, 'yearOfPlenty')) add('Year of Plenty', () => yopModal());
    if (Rules.playableDev(st, st.actor, 'monopoly')) add('Monopoly', () => monoModal());
    if (Rules.playableDev(st, st.actor, 'roadBuilding')) add('Road Building', () => resolveWait({ type: 'playRoadBuilding' }));
    add('End turn', () => resolveWait({ type: 'endTurn' }), true);
  } else if (st.phase === 'setupSettlement') $('#tray-sub').textContent = 'Tap a glowing corner for a settlement.';
  else if (st.phase === 'setupRoad' || st.phase === 'roadBuilding') $('#tray-sub').textContent = 'Tap a glowing path for a road.';
  else if (st.phase === 'robber') $('#tray-sub').textContent = 'Tap a hex to park the robber.';
  else if (st.phase === 'steal') {
    $('#tray-sub').textContent = 'Choose whom to steal from.';
    for (const a of Rules.legalActions(st)) {
      add(`Steal from ${cap(S.players[a.from].color)}`, () => resolveWait(a));
    }
  } else if (st.phase === 'discard') $('#tray-sub').textContent = 'Discard half your cards.';
  else if (st.phase === 'tradeReply') {
    $('#tray-sub').textContent = 'A trade is on the table.';
    add('Accept', () => resolveWait({ type: 'acceptTrade' }), true);
    add('Decline', () => resolveWait({ type: 'declineTrade' }));
    add('Counter', () => counterModal());
  }
}

function resolveWait(action) {
  if (wait) {
    const w = wait;
    wait = null;
    w(action);
  }
}

function openModal(html) {
  $('#modal-body').innerHTML = html;
  $('#modal').classList.add('open');
}
function closeModal() {
  $('#modal').classList.remove('open');
}

function resButtons(id) {
  return Rules.RESOURCES.map((r) => `<button type="button" data-res="${r}" data-group="${id}" style="border-color:${RES_C[r]}"><b>${r}</b><span data-n="0">0</span></button>`).join('');
}

function discardModal() {
  const p = S.state.players[S.state.actor];
  const need = S.state.discardNeed[S.state.actor];
  openModal(`<h2>Discard ${need}</h2><p style="color:var(--mut)">You hold more than seven cards.</p>
    <div class="picker" id="disc-pick">${Rules.RESOURCES.map((r) => `<button type="button" data-res="${r}" ${p.resources[r] ? '' : 'disabled'}><b>${r}</b><small>${p.resources[r]}</small><span data-n="0">0</span></button>`).join('')}</div>
    <button class="cta" type="button" id="disc-ok">Discard</button>`);
  const give = Rules.emptyRes();
  $('#disc-pick').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-res]');
    if (!b) return;
    const r = b.dataset.res;
    if (Rules.resCount(give) >= need) return;
    if (give[r] >= p.resources[r]) return;
    give[r] += 1;
    b.querySelector('[data-n]').textContent = give[r];
  });
  $('#disc-ok').addEventListener('click', () => {
    if (Rules.resCount(give) !== need) { toast(`Discard exactly ${need} cards.`); sfx.no(); return; }
    closeModal();
    resolveWait({ type: 'discard', resources: give });
  });
}

function yopModal() {
  const bank = S.state.bank;
  openModal(`<h2>Year of Plenty</h2><p style="color:var(--mut)">Take two resources the bank still holds.</p>
    <div class="picker" id="yop-pick">${Rules.RESOURCES.map((r) => `<button type="button" data-res="${r}" ${bank[r] ? '' : 'disabled'}><b>${r}</b><small>bank ${bank[r]}</small></button>`).join('')}</div>
    <button class="cta" type="button" id="yop-ok">Take</button>`);
  const picks = [];
  $('#yop-pick').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-res]');
    if (!b || picks.length >= 2) return;
    picks.push(b.dataset.res);
    b.style.outline = '2px solid var(--accent)';
  });
  $('#yop-ok').addEventListener('click', () => {
    if (picks.length !== 2) { toast('Pick two resources.'); return; }
    closeModal();
    resolveWait({ type: 'playYearOfPlenty', resources: picks });
  });
}

function monoModal() {
  openModal(`<h2>Monopoly</h2><p style="color:var(--mut)">Name a resource. Everyone else hands theirs over.</p>
    <div class="picker">${Rules.RESOURCES.map((r) => `<button type="button" class="btn" data-mono="${r}"><b>${r}</b></button>`).join('')}</div>`);
  $('#modal-body').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mono]');
    if (!b) return;
    closeModal();
    resolveWait({ type: 'playMonopoly', resource: b.dataset.mono });
  });
}

function bankModal() {
  const st = S.state;
  const pid = st.actor;
  const opts = Rules.legalActions(st).filter((a) => a.type === 'bankTrade');
  if (!opts.length) { toast('You cannot meet a bank or harbour rate right now.'); sfx.no(); return; }
  openModal(`<h2>Bank trade</h2><div class="picker">${opts.map((a, i) => `<button type="button" class="btn" data-i="${i}">${a.n} ${a.give} → ${a.get}</button>`).join('')}</div>
    <button class="btn" type="button" id="m-cancel">Cancel</button>`);
  $('#modal-body').addEventListener('click', (e) => {
    if (e.target.id === 'm-cancel') { closeModal(); return; }
    const b = e.target.closest('[data-i]');
    if (!b) return;
    closeModal();
    resolveWait(opts[+b.dataset.i]);
  });
}

function offerModal() {
  const p = S.state.players[S.state.actor];
  const others = S.players.filter((x) => x.id !== S.state.actor);
  openModal(`<h2>Offer a trade</h2>
    <div class="trade-grid">
      <div><p class="label">You give</p><div class="picker" id="tg">${resButtons('g')}</div></div>
      <div><p class="label">You want</p><div class="picker" id="tw">${resButtons('w')}</div></div>
    </div>
    <p class="label">With</p>
    <div class="seg" id="tto">${others.map((o, i) => `<button type="button" data-to="${o.id}" class="${i === 0 ? 'on' : ''}">${cap(o.color)}</button>`).join('')}</div>
    <div class="row-btns" style="margin-top:12px"><button class="cta" id="toff">Offer</button><button class="btn" id="m-cancel">Cancel</button></div>`);
  const give = Rules.emptyRes();
  const get = Rules.emptyRes();
  let to = others[0].id;
  $('#modal-body').addEventListener('click', (e) => {
    if (e.target.id === 'm-cancel') { closeModal(); return; }
    const tb = e.target.closest('#tto button');
    if (tb) {
      $$('#tto button').forEach((x) => x.classList.remove('on'));
      tb.classList.add('on');
      to = +tb.dataset.to;
    }
    const rb = e.target.closest('button[data-res]');
    if (rb) {
      const r = rb.dataset.res;
      const bag = rb.dataset.group === 'g' ? give : get;
      if (rb.dataset.group === 'g' && bag[r] >= p.resources[r]) return;
      bag[r] += 1;
      rb.querySelector('[data-n]').textContent = bag[r];
    }
    if (e.target.id === 'toff') {
      closeModal();
      resolveWait({ type: 'offerTrade', to, give, get });
    }
  });
}

function counterModal() {
  const p = S.state.players[S.state.actor];
  openModal(`<h2>Counter-offer</h2>
    <div class="trade-grid">
      <div><p class="label">You give</p><div class="picker" id="tg">${resButtons('g')}</div></div>
      <div><p class="label">You want</p><div class="picker" id="tw">${resButtons('w')}</div></div>
    </div>
    <div class="row-btns" style="margin-top:12px"><button class="cta" id="toff">Counter</button><button class="btn" id="m-cancel">Cancel</button></div>`);
  const give = Rules.emptyRes();
  const get = Rules.emptyRes();
  $('#modal-body').addEventListener('click', (e) => {
    if (e.target.id === 'm-cancel') { closeModal(); return; }
    const rb = e.target.closest('button[data-res]');
    if (rb) {
      const r = rb.dataset.res;
      const bag = rb.dataset.group === 'g' ? give : get;
      if (rb.dataset.group === 'g' && bag[r] >= p.resources[r]) return;
      bag[r] += 1;
      rb.querySelector('[data-n]').textContent = bag[r];
    }
    if (e.target.id === 'toff') {
      closeModal();
      resolveWait({ type: 'counterTrade', give, get });
    }
  });
}

function passIfNeeded() {
  return new Promise((res) => {
    if (!S) return res();
    const actor = S.state.actor;
    const pl = S.players[actor];
    if (pl.computer || humans() < 2) { lastHuman = pl.computer ? lastHuman : actor; return res(); }
    if (lastHuman === actor) return res();
    lastHuman = actor;
    $('#pass-title').textContent = `Pass the device to ${cap(pl.color)}`;
    $('#pass').classList.add('open');
    const done = () => { $('#pass').classList.remove('open'); $('#btn-pass').removeEventListener('click', done); res(); };
    $('#btn-pass').addEventListener('click', done);
  });
}

function applyHumanOrCpu(action, rng) {
  const res = Rules.applyAction(S.state, action, rng);
  if (!res.ok) {
    toast(res.error);
    sfx.no();
    return false;
  }
  const prev = S.state;
  S.state = res.state;
  const last = S.state.log[S.state.log.length - 1];
  if (last) logLine(S.state, last.t, S.players[last.p]?.color || 'rose');
  if (res.events.some((e) => e.type === 'roll')) {
    sfx.roll();
    setDice(S.state.dice[0], S.state.dice[1]);
    const tot = S.state.dice[0] + S.state.dice[1];
    if (tot === 7) toast('Robber!');
    else toast(`${tot}`);
  }
  if (['buildRoad', 'freeRoad', 'buildSettlement', 'buildCity', 'setupSettlement', 'setupRoad'].includes(action.type)) sfx.build();
  if (action.type === 'buyDev') sfx.card();
  if (res.events.some((e) => e.type === 'steal')) sfx.steal();
  if (S.state.winner != null) toast(`${cap(S.players[S.state.winner].color)} wins!`);
  paintPieces(L, S.state);
  return true;
}

async function runLoop() {
  const my = gen;
  const alive = () => S && S.gen === my && !S.ended;
  while (alive()) {
    const st = S.state;
    if (st.winner != null || st.phase === 'ended') {
      endGame();
      return;
    }
    document.documentElement.style.setProperty('--turn', Rules.COLOR_HEX[S.players[st.actor].color]);
    live(`${cap(S.players[st.actor].color)} · ${st.phase.replace(/[A-Z]/g, (m) => ' ' + m.toLowerCase())}`);
    renderPlayers();
    renderBoard();
    actionButtons();
    await passIfNeeded();
    if (!alive()) return;

    const pl = S.players[S.state.actor];
    if (S.state.phase === 'discard' && !pl.computer) {
      discardModal();
    }

    let action;
    if (pl.computer) {
      await sleep(420 * cpuPace());
      if (!alive()) return;
      action = AI.choose(S.state, Math.random);
      if (action && action.type === 'roll') {
        action = { type: 'roll', d1: 1 + Math.floor(Math.random() * 6), d2: 1 + Math.floor(Math.random() * 6) };
      }
    } else {
      action = await new Promise((res) => { wait = res; });
      if (!alive()) return;
    }
    if (!action) continue;
    const ok = applyHumanOrCpu(action, Math.random);
    if (!ok && pl.computer) {
      const fb = S.state.phase === 'main' ? { type: 'endTurn' }
        : S.state.phase === 'preRoll' ? { type: 'roll', d1: 2, d2: 3 }
        : S.state.phase === 'tradeReply' ? { type: 'declineTrade' }
        : S.state.phase === 'roadBuilding' ? { type: 'skipRoads' }
        : S.state.phase === 'discard' ? AI.choose(S.state, Math.random)
        : null;
      if (fb) applyHumanOrCpu(fb, Math.random);
    }
    await sleep(pl.computer ? 180 * cpuPace() : 40);
  }
}

function endGame() {
  if (!S || S.ended) return;
  S.ended = true;
  gen += 1;
  wait = null;
  closeModal();
  const order = S.players.slice().sort((a, b) => Rules.totalVP(S.state, b.id) - Rules.totalVP(S.state, a.id));
  $('#result-title').textContent = `${cap(S.players[S.state.winner ?? order[0].id].color)} settles the island`;
  $('#result-list').innerHTML = order.map((pl, i) => `<li><span>${i + 1}</span><span class="dot" style="width:12px;height:12px;border-radius:50%;background:${Rules.COLOR_HEX[pl.color]}"></span><span>${cap(pl.color)} <small>${pl.computer ? 'computer' : 'you'}</small></span><small>${Rules.totalVP(S.state, pl.id)} VP</small></li>`).join('');
  $('#result').classList.add('open');
  sfx.win();
  confetti();
}

function startGame() {
  gen += 1;
  wait = null;
  lastHuman = -1;
  closeModal();
  $('#pass').classList.remove('open');
  $('#result').classList.remove('open');
  stopConfetti();
  $('#log').replaceChildren();
  const colors = Rules.COLORS.slice(0, SETUP.count);
  const rng = Math.random;
  const state = Rules.createGame(SETUP.count, SETUP.house, rng);
  const wrap = drawBoard($('#board'), state.board);
  Object.assign(L, wrap);
  S = {
    gen,
    ended: false,
    players: colors.map((c, i) => ({ id: i, color: c, computer: SETUP.type[c] === 'computer' })),
    state,
  };
  showScreen('game');
  renderCosts();
  setDice('·', '·');
  paintPieces(L, state);
  runLoop();
}

function goMenu() {
  gen += 1;
  wait = null;
  S = null;
  closeModal();
  $('#result').classList.remove('open');
  $('#pass').classList.remove('open');
  stopConfetti();
  showScreen('setup');
}

let confT = 0;
function confetti() {
  if (REDUCED) return;
  const cv = $('#confetti');
  const ctx = cv.getContext('2d');
  const dpr = devicePixelRatio || 1;
  cv.width = innerWidth * dpr;
  cv.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cols = Object.values(Rules.COLOR_HEX);
  const ps = Array.from({ length: 140 }, () => ({ x: Math.random() * innerWidth, y: -20 - Math.random() * 200, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 3, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, c: cols[Math.floor(Math.random() * 4)], w: 6 + Math.random() * 6 }));
  const t0 = performance.now();
  cancelAnimationFrame(confT);
  const step = (now) => {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of ps) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.03; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.w / 4, p.w, p.w / 2); ctx.restore();
    }
    if (now - t0 < 4200) confT = requestAnimationFrame(step);
  };
  confT = requestAnimationFrame(step);
}
function stopConfetti() {
  cancelAnimationFrame(confT);
  const cv = $('#confetti');
  cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
}

function renderSeats() {
  const seats = Rules.COLORS.slice(0, SETUP.count);
  $('#seats').innerHTML = seats.map((c) => `<div class="seat" style="--c:${Rules.COLOR_HEX[c]}">
    <span class="pawn"></span><b>${cap(c)}</b>
    <div class="seg" role="group" aria-label="${cap(c)} player">
      <button type="button" data-color="${c}" data-type="human" class="${SETUP.type[c] === 'human' ? 'on' : ''}">Human</button>
      <button type="button" data-color="${c}" data-type="computer" class="${SETUP.type[c] === 'computer' ? 'on' : ''}">Computer</button>
    </div></div>`).join('');
}

function bindSeg(id, attr, key) {
  $(id).addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $$(id + ' button').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    if (key === 'count') { SETUP.count = +b.dataset.count; renderSeats(); }
    if (key === 'speed') SETUP.speed = b.dataset.speed;
    if (key === 'board') SETUP.house.board = b.dataset.board;
    if (key === 'vp') SETUP.house.victory = +b.dataset.vp;
  });
}
bindSeg('#seg-count', 'count', 'count');
bindSeg('#seg-speed', 'speed', 'speed');
bindSeg('#seg-board', 'board', 'board');
bindSeg('#seg-vp', 'vp', 'vp');
$('#seats').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-type]');
  if (!b) return;
  SETUP.type[b.dataset.color] = b.dataset.type;
  renderSeats();
});
$('#rule-friendly').addEventListener('change', (e) => { SETUP.house.friendlyRobber = e.target.checked; });
$('#btn-start').addEventListener('click', startGame);
$('#btn-menu').addEventListener('click', goMenu);
$('#btn-again').addEventListener('click', () => { $('#result').classList.remove('open'); startGame(); });
$('#btn-setup2').addEventListener('click', goMenu);

function toggleSound() {
  soundOn = !soundOn;
  $$('#btn-sound-setup, #btn-sound-game').forEach((b) => {
    b.textContent = soundOn ? '🔊' : '🔇';
    b.setAttribute('aria-pressed', String(soundOn));
  });
}
$('#btn-sound-setup').addEventListener('click', toggleSound);
$('#btn-sound-game').addEventListener('click', toggleSound);
$('#speed-btn').addEventListener('click', () => {
  SETUP.speed = SETUP.speed === 'slow' ? 'normal' : SETUP.speed === 'normal' ? 'fast' : 'slow';
  $('#speed-btn').textContent = SPEED_LABEL[SETUP.speed];
  $$('#seg-speed button').forEach((b) => b.classList.toggle('on', b.dataset.speed === SETUP.speed));
});
$('#board').addEventListener('click', (e) => {
  if (!S || !wait) return;
  if (S.players[S.state.actor].computer) return;
  const v = e.target.closest('[data-vid]');
  const ed = e.target.closest('[data-eid]');
  const hx = e.target.closest('[data-hid]');
  const st = S.state;
  if (v) {
    const id = +v.getAttribute('data-vid');
    if (st.phase === 'setupSettlement') return resolveWait({ type: 'setupSettlement', vertex: id });
    if (st.phase === 'main') {
      const p = st.players[st.actor];
      if (p.settlements.includes(id)) return resolveWait({ type: 'buildCity', vertex: id });
      return resolveWait({ type: 'buildSettlement', vertex: id });
    }
  }
  if (ed) {
    const id = +ed.getAttribute('data-eid');
    if (st.phase === 'setupRoad') return resolveWait({ type: 'setupRoad', edge: id });
    if (st.phase === 'roadBuilding') return resolveWait({ type: 'freeRoad', edge: id });
    if (st.phase === 'main') return resolveWait({ type: 'buildRoad', edge: id });
  }
  if (hx && st.phase === 'robber') resolveWait({ type: 'moveRobber', hex: +hx.getAttribute('data-hid') });
});

document.addEventListener('keydown', (e) => {
  if (!S || S.ended) return;
  if (e.key === 'Escape') { closeModal(); if (S.state.phase === 'tradeReply') resolveWait({ type: 'declineTrade' }); }
  if (e.key === ' ' || e.code === 'Space') {
    if (S.state.phase === 'preRoll' && wait && !S.players[S.state.actor].computer) {
      e.preventDefault();
      resolveWait({ type: 'roll' });
    }
  }
  if (e.key === 'Enter' && S.state.phase === 'main' && wait && !e.target.closest('button')) {
    resolveWait({ type: 'endTurn' });
  }
});

$('#players').addEventListener('click', (e) => {
  const row = e.target.closest('[data-pid]');
  if (!row || !S || !wait) return;
  if (S.state.phase === 'steal') resolveWait({ type: 'steal', from: +row.dataset.pid });
});

renderSeats();
GameHelp.init(window.CatanHelp(() => SETUP.house));
})();
