'use strict';
/* Monopoly — board, animation, input, turn loop. */

(() => {
const $ = (s) => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const SPEEDS = { slow: 1.55, normal: 1, fast: 0.38 };
const SPEED_LABEL = { slow: 'Speed · Calm', normal: 'Speed · Normal', fast: 'Speed · Fast' };
const TOKEN_COL = Object.fromEntries(Rules.TOKENS.map((t) => [t.id, t.color]));

const SETUP = {
  count: 2,
  speed: 'normal',
  type: Rules.TOKENS.map((_, i) => (i === 0 ? 'human' : 'computer')),
  rules: { ...Rules.DEFAULT_RULES },
};

const cpuPace = () => SPEEDS[SETUP.speed] * (REDUCED ? 0.35 : 1);
const sleep = (ms) => new Promise((res) => setTimeout(res, REDUCED ? Math.min(ms, 40) : ms));
const money = (n) => '$' + Math.round(n).toLocaleString('en-US');
const el = (tag, attrs = {}, parent = null) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    n.setAttribute(k, v);
  }
  if (parent) parent.append(n);
  return n;
};

let gen = 0;
let S = null;
let soundOn = true;
let audioCtx = null;
let gestured = false;
let confT = 0;
let waitHuman = null;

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
  roll: () => { for (let i = 0; i < 8; i++) beep(200 + Math.random() * 180, 0.03, 'square', 0.02, i * 0.05); },
  hop: () => beep(480 + Math.random() * 80, 0.03, 'triangle', 0.02),
  buy: () => { beep(520, 0.08); beep(720, 0.1, 'sine', 0.04, 0.08); },
  rent: () => beep(220, 0.12, 'sawtooth', 0.04),
  jail: () => { beep(180, 0.16, 'square', 0.05); beep(120, 0.2, 'square', 0.04, 0.12); },
  win: () => [523, 659, 784, 1046].forEach((f, i) => beep(f, 0.22, 'sine', 0.05, i * 0.13)),
  deny: () => beep(140, 0.12, 'square', 0.04),
};

function live(msg) {
  const n = $('#live');
  if (n) n.textContent = msg;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  live(msg);
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 1600);
}

function explain(msg) {
  sfx.deny();
  toast(msg);
  $('#tray-sub').textContent = msg;
}

/* ---------- dice cubes ---------- */
function makeDie(box) {
  box.innerHTML = `<div class="die">
    <div class="face f1"><i style="grid-area:2/2"></i></div>
    <div class="face f2"><i style="grid-area:1/1"></i><i style="grid-area:3/3"></i></div>
    <div class="face f3"><i style="grid-area:1/1"></i><i style="grid-area:2/2"></i><i style="grid-area:3/3"></i></div>
    <div class="face f4"><i style="grid-area:1/1"></i><i style="grid-area:1/3"></i><i style="grid-area:3/1"></i><i style="grid-area:3/3"></i></div>
    <div class="face f5"><i style="grid-area:1/1"></i><i style="grid-area:1/3"></i><i style="grid-area:2/2"></i><i style="grid-area:3/1"></i><i style="grid-area:3/3"></i></div>
    <div class="face f6"><i style="grid-area:1/1"></i><i style="grid-area:2/1"></i><i style="grid-area:3/1"></i><i style="grid-area:1/3"></i><i style="grid-area:2/3"></i><i style="grid-area:3/3"></i></div>
  </div>`;
}
makeDie($('#die-box-0'));
makeDie($('#die-box-1'));

const FACE_ROT = {
  1: 'rotateX(0) rotateY(0)',
  2: 'rotateY(-90deg)',
  3: 'rotateX(-90deg)',
  4: 'rotateX(90deg)',
  5: 'rotateY(90deg)',
  6: 'rotateY(180deg)',
};
function showDice(a, b, spin) {
  [a, b].forEach((n, i) => {
    const die = $(`#die-box-${i} .die`);
    if (!die) return;
    const extra = spin ? `rotateX(${360 * (2 + i)}deg) rotateY(${360 * (1 + i)}deg) ` : '';
    die.style.transform = extra + FACE_ROT[n] ;
  });
}
showDice(6, 1, false);

/* ---------- board ---------- */
const WOOD = '#c45c26';
const WOOD_D = '#7a3414';
const PAPER = '#fff8ea';
const INK = '#203932';

/* One word per line, shrunk when a long word would not fit across the space. */
function drawName(g, name) {
  const words = name.split(' ');
  words.forEach((word, i) => {
    el('text', {
      x: 0, y: (i - (words.length - 1) / 2) * 0.22 - 0.06, 'text-anchor': 'middle',
      'font-size': Math.min(0.2, 0.84 / (word.length * 0.6)), fill: INK,
    }, g).textContent = word;
  });
}

function drawBoard(svg, interactive) {
  svg.replaceChildren();
  const defs = el('defs', {}, svg);
  const wg = el('linearGradient', { id: svg.id + '-wood', x1: 0, y1: 0, x2: 1, y2: 1 }, defs);
  el('stop', { offset: 0, 'stop-color': '#d9783a' }, wg);
  el('stop', { offset: 1, 'stop-color': WOOD_D }, wg);
  const pg = el('linearGradient', { id: svg.id + '-paper', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  el('stop', { offset: 0, 'stop-color': '#fffdf7' }, pg);
  el('stop', { offset: 1, 'stop-color': '#f0e6d0' }, pg);
  const sh = el('filter', { id: svg.id + '-sh' }, defs);
  el('feDropShadow', { dx: 0.04, dy: 0.06, stdDeviation: 0.05, 'flood-opacity': 0.35 }, sh);

  el('rect', { x: 0.08, y: 0.08, width: 12.84, height: 12.84, rx: 0.28, fill: `url(#${svg.id}-wood)`, stroke: '#5c2a10', 'stroke-width': 0.06 }, svg);
  el('rect', { x: 2.08, y: 2.08, width: 8.84, height: 8.84, rx: 0.1, fill: `url(#${svg.id}-paper)` }, svg);
  el('text', { x: 6.5, y: 6.75, 'text-anchor': 'middle', 'font-size': 1.05, fill: WOOD_D, 'font-family': 'Georgia, serif', 'font-weight': 700 }, svg).textContent = 'MONOPOLY';
  el('text', { x: 6.5, y: 7.55, 'text-anchor': 'middle', 'font-size': 0.28, fill: '#586762' }, svg).textContent = 'Open Wharf pays $200';

  const spacesG = el('g', { id: svg.id + '-spaces' }, svg);
  const marks = el('g', { id: svg.id + '-marks', 'pointer-events': 'none' }, svg);
  const tokens = el('g', { id: svg.id + '-tokens', 'pointer-events': 'none' }, svg);

  for (const sp of Rules.BOARD) {
    const pt = Rules.spacePoint(sp.id);
    let x, y, w, h;
    if (pt.side === 'br') { x = 11; y = 11; w = 2; h = 2; }
    else if (pt.side === 'bl') { x = 0; y = 11; w = 2; h = 2; }
    else if (pt.side === 'tl') { x = 0; y = 0; w = 2; h = 2; }
    else if (pt.side === 'tr') { x = 11; y = 0; w = 2; h = 2; }
    else if (pt.side === 'bottom') { x = 10 - (sp.id - 1); y = 11; w = 1; h = 2; }
    else if (pt.side === 'left') { x = 0; y = 10 - (sp.id - 11); w = 2; h = 1; }
    else if (pt.side === 'top') { x = 2 + (sp.id - 21); y = 0; w = 1; h = 2; }
    else { x = 11; y = 2 + (sp.id - 31); w = 2; h = 1; }

    const g = el('g', { class: 'space', 'data-id': String(sp.id), tabindex: interactive ? '0' : null, role: interactive ? 'button' : null, 'aria-label': sp.name }, spacesG);
    el('rect', { x, y, width: w, height: h, fill: PAPER, stroke: '#5c2a1088', 'stroke-width': 0.03 }, g);
    if (sp.group && Rules.GROUPS[sp.group] && sp.type === 'street') {
      const c = Rules.GROUPS[sp.group].color;
      if (pt.side === 'bottom') el('rect', { x, y, width: w, height: 0.38, fill: c }, g);
      else if (pt.side === 'top') el('rect', { x, y: y + h - 0.38, width: w, height: 0.38, fill: c }, g);
      else if (pt.side === 'left') el('rect', { x: x + w - 0.38, y, width: 0.38, height: h, fill: c }, g);
      else if (pt.side === 'right') el('rect', { x, y, width: 0.38, height: h, fill: c }, g);
    }
    if (sp.type === 'rail') el('rect', { x: x + 0.08, y: y + 0.08, width: Math.min(w, 0.28), height: Math.min(h, 0.28), fill: '#4a5560', rx: 0.04 }, g);
    if (sp.type === 'util') el('circle', { cx: x + 0.22, cy: y + 0.22, r: 0.12, fill: '#6b7c59' }, g);
    if (sp.type === 'chance') el('text', { x: x + w / 2, y: y + h / 2 + 0.12, 'text-anchor': 'middle', 'font-size': 0.42, fill: '#c45c26', 'font-family': 'Georgia,serif' }, g).textContent = '?';
    if (sp.type === 'chest') el('text', { x: x + w / 2, y: y + h / 2 + 0.12, 'text-anchor': 'middle', 'font-size': 0.28, fill: '#2e7d4f' }, g).textContent = '▣';
    if (sp.type === 'tax') el('text', { x: x + w / 2, y: y + h / 2 + 0.1, 'text-anchor': 'middle', 'font-size': 0.22, fill: '#8a4a28' }, g).textContent = 'TAX';
    if (sp.type === 'go') {
      el('rect', { x, y, width: w, height: h, fill: '#2e7d4f22' }, g);
      el('text', { x: x + 1, y: y + 0.85, 'text-anchor': 'middle', 'font-size': 0.38, fill: '#2e7d4f', 'font-weight': 800 }, g).textContent = 'OPEN';
      el('text', { x: x + 1, y: y + 1.28, 'text-anchor': 'middle', 'font-size': 0.32, fill: '#2e7d4f' }, g).textContent = 'WHARF';
    }
    if (sp.type === 'jail') {
      el('rect', { x: x + 0.55, y: y + 0.2, width: 1.25, height: 1.25, fill: '#3a4a46' }, g);
      el('text', { x: x + 0.4, y: y + 1.85, 'font-size': 0.22, fill: INK }, g).textContent = 'LOCKUP';
    }
    if (sp.type === 'park') {
      el('text', { x: x + 1, y: y + 1.05, 'text-anchor': 'middle', 'font-size': 0.32, fill: '#2e7d4f' }, g).textContent = 'PLAZA';
    }
    if (sp.type === 'gotojail') {
      el('text', { x: x + 1, y: y + 1.05, 'text-anchor': 'middle', 'font-size': 0.26, fill: '#c62828' }, g).textContent = 'SENT AWAY';
    }
    if (sp.type === 'street' || sp.type === 'rail' || sp.type === 'util') {
      // Written around the middle of the space, with the colour bar always above the name.
      const turn = { left: 90, top: 180, right: -90 }[pt.side] || 0;
      const label = el('g', { transform: `translate(${x + w / 2} ${y + h / 2}) rotate(${turn})` }, g);
      drawName(label, sp.name);
      if (sp.price) el('text', { x: 0, y: 0.52, 'text-anchor': 'middle', 'font-size': 0.18, fill: '#586762' }, label).textContent = '$' + sp.price;
    }
    g._box = { x, y, w, h, side: pt.side };
  }
  return { svg, spacesG, marks, tokens };
}

function tokenXY(pos, slot, total) {
  const pt = Rules.spacePoint(pos);
  const spread = 0.22;
  const ox = ((slot % 3) - 1) * spread;
  const oy = (Math.floor(slot / 3) - 0.5) * spread;
  return { x: pt.x + ox, y: pt.y + oy };
}

function drawToken(parent, tok, color) {
  const g = el('g', { class: 'piece', 'data-token': tok }, parent);
  el('ellipse', { cx: 0, cy: 0.16, rx: 0.22, ry: 0.1, fill: '#000', opacity: 0.35 }, g);
  el('circle', { r: 0.22, fill: color, stroke: '#fff', 'stroke-width': 0.04, filter: `url(#${parent.ownerSVGElement.id}-sh)` }, g);
  el('circle', { cx: -0.06, cy: -0.07, r: 0.07, fill: '#fff', opacity: 0.45 }, g);
  return g;
}

let layers = { game: null, hero: null };

function paintBoardState() {
  if (!S || !layers.game) return;
  const L = layers.game;
  L.marks.replaceChildren();
  L.tokens.replaceChildren();
  const occ = {};
  S.state.players.forEach((p) => {
    if (p.bankrupt) return;
    occ[p.pos] = occ[p.pos] || [];
    occ[p.pos].push(p);
  });
  S.pieces = {};
  for (const p of S.state.players) {
    if (p.bankrupt) continue;
    const slot = occ[p.pos].indexOf(p);
    const xy = tokenXY(p.pos, slot, occ[p.pos].length);
    const g = drawToken(L.tokens, p.token, TOKEN_COL[p.token] || '#888');
    g.setAttribute('transform', `translate(${xy.x} ${xy.y})`);
    S.pieces[p.id] = g;
  }
  for (const id of Object.keys(S.state.deed).map(Number)) {
    const d = S.state.deed[id];
    const spEl = L.spacesG.querySelector(`[data-id="${id}"]`);
    if (!spEl || !spEl._box) continue;
    const { x, y, w, h, side } = spEl._box;
    if (d.owner != null) {
      const col = TOKEN_COL[S.state.players[d.owner].token];
      const cx = side === 'left' ? x + 0.18 : side === 'right' ? x + w - 0.18 : x + w / 2;
      const cy = side === 'bottom' ? y + h - 0.18 : side === 'top' ? y + 0.18 : y + h / 2;
      el('circle', { cx, cy, r: 0.1, fill: col, stroke: '#fff', 'stroke-width': 0.03 }, L.marks);
    }
    if (d.mortgaged) {
      el('text', { x: x + w / 2, y: y + h / 2, 'text-anchor': 'middle', 'font-size': 0.28, fill: '#c62828', opacity: 0.85 }, L.marks).textContent = 'M';
    }
    if (d.houses > 0) {
      const n = d.houses === 5 ? 1 : d.houses;
      const hotel = d.houses === 5;
      for (let i = 0; i < n; i++) {
        const hx = side === 'bottom' || side === 'top' ? x + 0.12 + i * 0.2 : x + (side === 'left' ? w - 0.32 : 0.08);
        const hy = side === 'bottom' ? y + 0.06 : side === 'top' ? y + h - 0.22 : y + 0.12 + i * 0.18;
        el('rect', { x: hx, y: hy, width: hotel ? 0.28 : 0.14, height: 0.16, rx: 0.02, fill: hotel ? '#c62828' : '#2e7d4f', stroke: '#fff', 'stroke-width': 0.015 }, L.marks);
      }
    }
  }
  const acts = Rules.legalActions(S.state);
  const buildable = new Set(acts.filter((a) => a.type === 'build').map((a) => a.space));
  const buy = S.state.phase === 'buy' && S.state.pending ? S.state.pending.space : null;
  for (const sp of Rules.BOARD) {
    const g = L.spacesG.querySelector(`[data-id="${sp.id}"]`);
    if (!g) continue;
    const hi = sp.id === buy || buildable.has(sp.id) || (S.state.players[S.state.current] && S.state.players[S.state.current].pos === sp.id);
    g.style.filter = hi ? 'url(#' + L.svg.id + '-sh)' : '';
    const rect = g.querySelector('rect');
    if (rect && (sp.id === buy || buildable.has(sp.id))) rect.setAttribute('stroke', '#ffca80');
  }
}

async function walkToken(pid, from, to, pace) {
  if (!S || !S.pieces[pid]) return;
  let steps = (to - from + 40) % 40;
  if (to === from) return;
  if (steps === 0) steps = 0;
  const g = S.pieces[pid];
  for (let s = 1; s <= steps; s++) {
    if (S.gen !== gen) return;
    const pos = (from + s) % 40;
    const xy = tokenXY(pos, pid % 3, 3);
    g.setAttribute('transform', `translate(${xy.x} ${xy.y})`);
    sfx.hop();
    await sleep(110 * pace);
  }
}

/* ---------- UI panels ---------- */
function renderPlayers() {
  if (!S) return;
  const n = S.state.players.length;
  $('#players').style.gridTemplateColumns = n > 4 ? '1fr 1fr' : n > 2 ? '1fr 1fr' : '1fr';
  $('#players').innerHTML = S.state.players.map((p) => {
    const on = p.id === S.state.current && S.state.phase !== 'over';
    const props = Rules.propertiesOf(S.state, p.id).length;
    return `<div class="player ${on ? 'on' : ''} ${p.bankrupt ? 'out' : ''}" style="--c:${TOKEN_COL[p.token]}">
      <span class="pawn"></span>
      <b>${p.name}</b>
      <span class="cash">${p.bankrupt ? 'Out' : money(p.cash)}</span>
      <small>${p.computer ? 'Computer' : 'Human'} · ${props} titles${p.jail ? ' · Lockup' : ''}${p.cards ? ' · pardon' : ''}</small>
    </div>`;
  }).join('');
}

function renderLog() {
  const ol = $('#log');
  const rows = (S.state.log || []).slice(-40).reverse();
  ol.innerHTML = rows.map((r) => `<li>${r.text}</li>`).join('');
}

function setTray(title, sub, rollable) {
  $('#tray-title').textContent = title;
  $('#tray-sub').textContent = sub;
  $('#status').textContent = title;
  live(title + ' — ' + sub);
  $('#btn-dice').disabled = !rollable;
  const p = S && S.state.players[S.state.current];
  if (p) {
    document.documentElement.style.setProperty('--turn', TOKEN_COL[p.token]);
    $('#turn-pill').style.setProperty('--turn', TOKEN_COL[p.token]);
  }
}

function trayButtons(html) {
  $('#tray-actions').innerHTML = html;
}

function closeDialog() {
  $('#dialog').classList.remove('open');
  $('#dialog').innerHTML = '';
}

function openSheet(html) {
  $('#dialog').innerHTML = `<div class="sheet">${html}</div>`;
  $('#dialog').classList.add('open');
}

function deedHTML(id) {
  const sp = Rules.space(id);
  const d = S.state.deed[id];
  const owner = d && d.owner != null ? S.state.players[d.owner].name : 'Unowned';
  const g = sp.group && Rules.GROUPS[sp.group];
  let body = `<p class="sub">${sp.type} · ${owner}${d && d.mortgaged ? ' · mortgaged' : ''}${d && d.houses ? (d.houses === 5 ? ' · hotel' : ' · ' + d.houses + ' houses') : ''}</p>`;
  if (sp.rent) {
    body += '<dl>';
    if (sp.type === 'street') {
      ['Base', '1 house', '2 houses', '3 houses', '4 houses', 'Hotel'].forEach((lab, i) => {
        body += `<dt>${lab}</dt><dd>${money(sp.rent[i])}</dd>`;
      });
      body += `<dt>House cost</dt><dd>${money(Rules.houseCost(id))}</dd><dt>Mortgage</dt><dd>${money(sp.mortgage)}</dd>`;
    } else if (sp.type === 'rail') {
      [1, 2, 3, 4].forEach((n, i) => { body += `<dt>${n} line${n > 1 ? 's' : ''}</dt><dd>${money(sp.rent[i])}</dd>`; });
    } else {
      body += `<dt>One works</dt><dd>4 × dice</dd><dt>Both works</dt><dd>10 × dice</dd>`;
    }
    body += '</dl>';
  } else {
    body += `<p>${sp.type === 'go' ? 'Collect $200 as you pass.' : sp.type === 'tax' ? 'Pay ' + money(sp.amount) : 'A board space.'}</p>`;
  }
  return `<div class="deed"><div class="deed-bar" style="background:${g ? g.color : '#4a5560'}"></div><h2 id="dialog-title">${sp.name}</h2>${body}<div class="row-btns"><button type="button" class="btn" data-close>Close</button></div></div>`;
}

function showDeed(id) {
  openSheet(deedHTML(id));
}

function showPortfolio() {
  if (!S) return;
  const p = S.state.players[S.state.current];
  let html = `<h2 id="dialog-title">${p.name}’s titles</h2>`;
  for (const [gid, g] of Object.entries(Rules.GROUPS)) {
    const ids = g.spaces.filter((id) => S.state.deed[id] && S.state.deed[id].owner === p.id);
    if (!ids.length) continue;
    html += `<p class="label" style="color:${g.color}">${g.label}</p>`;
    html += ids.map((id) => {
      const d = S.state.deed[id];
      return `<div>${Rules.space(id).name} ${d.mortgaged ? '(mortgaged)' : ''} ${d.houses === 5 ? 'hotel' : d.houses ? d.houses + '⌂' : ''}</div>`;
    }).join('');
  }
  html += `<div class="row-btns"><button type="button" class="btn" data-close>Close</button></div>`;
  openSheet(html);
}

function showDebt() {
  const pend = S.state.pending;
  const p = S.state.players[pend.player];
  const acts = Rules.legalActions(S.state);
  let html = `<h2 id="dialog-title">Raise funds</h2><p>${p.name} owes ${money(pend.amount)} (${pend.reason}). Cash ${money(p.cash)}.</p>`;
  html += '<div class="actions">';
  for (const a of acts) {
    if (a.type === 'sell') html += `<button class="btn" data-act='${JSON.stringify(a)}'>Sell building · ${Rules.space(a.space).name}</button>`;
    if (a.type === 'mortgage') html += `<button class="btn" data-act='${JSON.stringify(a)}'>Mortgage · ${Rules.space(a.space).name} (+${money(Rules.space(a.space).mortgage)})</button>`;
    if (a.type === 'payDebt') html += `<button class="cta" data-act='${JSON.stringify(a)}'>Pay ${money(pend.amount)}</button>`;
    if (a.type === 'bankrupt') html += `<button class="btn" data-act='${JSON.stringify(a)}'>Declare bankrupt</button>`;
  }
  html += '</div>';
  openSheet(html);
}

function showAuction() {
  const pend = S.state.pending;
  const sp = Rules.space(pend.space);
  const actor = S.state.players[pend.toAct];
  const high = pend.highBidder != null ? `${S.state.players[pend.highBidder].name} at ${money(pend.highBid)}` : 'No bids yet';
  let html = `<h2 id="dialog-title">Auction · ${sp.name}</h2><p>${high}. ${actor.name} to bid. Cash ${money(actor.cash)}.</p>`;
  if (!actor.computer) {
    html += `<div class="actions">
      <button class="btn" data-act='{"type":"auctionPass"}'>Pass</button>
      <button class="cta" data-act='{"type":"auctionBid","amount":${pend.highBid + 10}}'>+10</button>
      <button class="btn" data-act='{"type":"auctionBid","amount":${pend.highBid + 50}}'>+50</button>
    </div>`;
  } else html += '<p class="sub">Considering…</p>';
  openSheet(html);
}

function showTrade(offer) {
  const a = S.state.players[offer.from];
  const b = S.state.players[offer.to];
  const list = (side) => {
    const x = offer[side];
    const bits = [];
    if (x.cash) bits.push(money(x.cash));
    for (const id of x.properties || []) bits.push(Rules.space(id).name);
    if (x.cards) bits.push('pardon ×' + x.cards);
    return bits.join(', ') || '—';
  };
  const humanIsTo = !b.computer;
  let html = `<h2 id="dialog-title">Trade</h2>
    <p><b>${a.name} gives</b> ${list('give')}</p>
    <p><b>${a.name} wants</b> ${list('want')}</p>`;
  if (humanIsTo) {
    html += `<div class="row-btns">
      <button class="cta" data-act='{"type":"acceptTrade"}'>Accept</button>
      <button class="btn" data-act='{"type":"declineTrade"}'>Decline</button>
    </div>`;
  }
  openSheet(html);
}

function composeTrade() {
  const me = S.state.current;
  const others = S.state.players.filter((p) => !p.bankrupt && p.id !== me);
  const mine = Rules.propertiesOf(S.state, me);
  let html = `<h2 id="dialog-title">Propose a trade</h2>
    <label class="label">With</label>
    <select id="tr-to">${others.map((p) => `<option value="${p.id}">${p.name}</option>`).join('')}</select>
    <label class="label">You give cash</label>
    <input id="tr-gcash" type="number" min="0" step="10" value="0" style="width:100%;padding:8px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:inherit">
    <label class="label">You give titles</label>
    <div id="tr-gprop">${mine.map((id) => `<label><input type="checkbox" value="${id}"> ${Rules.space(id).name}</label>`).join('') || 'None'}</div>
    <label class="label">You want cash</label>
    <input id="tr-wcash" type="number" min="0" step="10" value="0" style="width:100%;padding:8px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:inherit">
    <label class="label">You want titles</label>
    <div id="tr-wprop"></div>
    <div class="row-btns">
      <button type="button" class="cta" id="tr-send">Offer</button>
      <button type="button" class="btn" data-close>Cancel</button>
    </div>`;
  openSheet(html);
  const fillWant = () => {
    const to = Number($('#tr-to').value);
    const theirs = Rules.propertiesOf(S.state, to);
    $('#tr-wprop').innerHTML = theirs.map((id) => `<label><input type="checkbox" value="${id}"> ${Rules.space(id).name}</label>`).join('') || 'None';
  };
  fillWant();
  $('#tr-to').onchange = fillWant;
  $('#tr-send').onclick = () => {
    const offer = {
      from: me,
      to: Number($('#tr-to').value),
      give: {
        cash: Number($('#tr-gcash').value) || 0,
        properties: [...$('#tr-gprop').querySelectorAll('input:checked')].map((i) => Number(i.value)),
        cards: 0,
      },
      want: {
        cash: Number($('#tr-wcash').value) || 0,
        properties: [...$('#tr-wprop').querySelectorAll('input:checked')].map((i) => Number(i.value)),
        cards: 0,
      },
    };
    closeDialog();
    resolveHuman({ type: 'proposeTrade', offer });
  };
}

function managementButtons() {
  const acts = Rules.legalActions(S.state);
  const p = S.state.players[S.state.current];
  if (p.computer) return;
  const bits = [];
  if (acts.some((a) => a.type === 'build')) bits.push(`<button class="btn" data-mode="build">Build</button>`);
  if (acts.some((a) => a.type === 'sell')) bits.push(`<button class="btn" data-mode="sell">Sell house</button>`);
  if (acts.some((a) => a.type === 'mortgage')) bits.push(`<button class="btn" data-mode="mortgage">Mortgage</button>`);
  if (acts.some((a) => a.type === 'unmortgage')) bits.push(`<button class="btn" data-mode="unmortgage">Lift mortgage</button>`);
  bits.push(`<button class="btn" data-mode="portfolio">Portfolio</button>`);
  bits.push(`<button class="btn" data-mode="trade">Trade</button>`);
  if (acts.some((a) => a.type === 'endTurn')) bits.push(`<button class="cta" data-act='{"type":"endTurn"}'>End turn</button>`);
  if (p.jail) {
    if (acts.some((a) => a.type === 'payJail')) bits.push(`<button class="btn" data-act='{"type":"payJail"}'>Pay $50</button>`);
    if (acts.some((a) => a.type === 'useJailCard')) bits.push(`<button class="btn" data-act='{"type":"useJailCard"}'>Use pardon</button>`);
  }
  trayButtons(bits.join(''));
}

/* ---------- apply + animate ---------- */
async function commit(action, opts) {
  if (!S || S.ended) return false;
  const res = Rules.apply(S.state, action, Math.random);
  if (res.error) {
    explain(res.error);
    return false;
  }
  const events = res.events || [];
  if (action.type === 'roll' && action._from != null) {
    const destP = res.state.players[action._who];
    const jailed = destP.jail && destP.pos === Rules.JAIL_POS && action._from !== Rules.JAIL_POS;
    if (!jailed) await walkToken(action._who, action._from, destP.pos, cpuPace());
    if (S.gen !== gen) return false;
  }
  S.state = res.state;
  for (const ev of events) {
    if (ev.toast) toast(ev.text);
    if (ev.type === 'roll') {
      showDice(ev.dice[0], ev.dice[1], true);
      sfx.roll();
    }
    if (ev.type === 'buy') sfx.buy();
    if (ev.type === 'rent') sfx.rent();
    if (ev.type === 'jail') sfx.jail();
  }
  paintBoardState();
  renderPlayers();
  renderLog();
  if (S.state.phase === 'over') {
    endGame();
    return false;
  }
  return true;
}

function resolveHuman(action) {
  if (waitHuman) {
    const w = waitHuman;
    waitHuman = null;
    w(action);
  }
}

/* ---------- turn loop ---------- */
async function loop() {
  const my = gen;
  const alive = () => S && !S.ended && S.gen === my;
  while (alive()) {
    const st = S.state;
    if (st.phase === 'over') {
      endGame();
      return;
    }
    const pid = st.phase === 'debt' && st.pending ? st.pending.player
      : st.phase === 'auction' && st.pending ? st.pending.toAct
      : st.phase === 'trade' && st.pending ? st.pending.offer.to
      : st.current;
    const p = st.players[pid];
    const acts = Rules.legalActions(st);
    const cur = st.players[st.current];

    if (st.phase === 'buy') {
      const sp = Rules.space(st.pending.space);
      setTray(`${cur.name}`, `Buy ${sp.name} for ${money(sp.price)}?`);
      paintBoardState();
      managementButtons();
      if (cur.computer) {
        await sleep(420 * cpuPace());
        if (!alive()) return;
        const act = AI.choose(st, Math.random, acts);
        trayButtons('');
        await commit(act || { type: 'decline' });
        continue;
      }
      trayButtons(`<button class="cta" data-act='{"type":"buy"}'>Buy ${money(sp.price)}</button>
        <button class="btn" data-act='{"type":"decline"}'>${st.rules.auctions ? 'Auction' : 'Pass'}</button>`);
      const act = await new Promise((res) => { waitHuman = res; });
      if (!alive()) return;
      await commit(act);
      continue;
    }

    if (st.phase === 'auction') {
      showAuction();
      setTray('Auction', Rules.space(st.pending.space).name);
      if (p.computer) {
        await sleep(280 * cpuPace());
        if (!alive()) return;
        closeDialog();
        await commit(AI.choose(st, Math.random, acts));
        continue;
      }
      const act = await new Promise((res) => { waitHuman = res; });
      if (!alive()) return;
      closeDialog();
      await commit(act);
      continue;
    }

    if (st.phase === 'debt') {
      showDebt();
      setTray('Raise funds', `${p.name} owes ${money(st.pending.amount)}`);
      if (p.computer) {
        await sleep(220 * cpuPace());
        if (!alive()) return;
        closeDialog();
        await commit(AI.choose(st, Math.random, acts) || { type: 'bankrupt' });
        continue;
      }
      const act = await new Promise((res) => { waitHuman = res; });
      if (!alive()) return;
      closeDialog();
      await commit(act);
      continue;
    }

    if (st.phase === 'trade') {
      showTrade(st.pending.offer);
      setTray('Trade offer', `${st.players[st.pending.offer.from].name} → ${p.name}`);
      if (p.computer) {
        await sleep(400 * cpuPace());
        if (!alive()) return;
        closeDialog();
        await commit(AI.choose(st, Math.random, acts) || { type: 'declineTrade' });
        continue;
      }
      const act = await new Promise((res) => { waitHuman = res; });
      if (!alive()) return;
      closeDialog();
      await commit(act);
      continue;
    }

    if (st.phase === 'start') {
      setTray(`${cur.name}’s turn`, cur.jail ? 'Lockup — pay, pardon, or roll' : 'Manage titles or roll', !cur.computer);
      managementButtons();
      paintBoardState();
      if (cur.computer) {
        await sleep(380 * cpuPace());
        if (!alive()) return;
        let act = AI.choose(st, Math.random, acts);
        let guard = 0;
        while (act && act.type !== 'roll' && act.type !== 'payJail' && act.type !== 'useJailCard' && guard++ < 12 && alive()) {
          await commit(act);
          if (!alive()) return;
          if (S.state.phase !== 'start') break;
          act = AI.choose(S.state, Math.random);
        }
        if (!alive()) return;
        if (S.state.phase !== 'start') continue;
        if (S.state.players[S.state.current].jail && act && (act.type === 'payJail' || act.type === 'useJailCard')) {
          await commit(act);
          continue;
        }
        const who = S.state.current;
        const from = S.state.players[who].pos;
        await commit({ type: 'roll', _from: from, _who: who });
        continue;
      }
      const act = await new Promise((res) => { waitHuman = res; });
      if (!alive()) return;
      if (act.type === 'roll') {
        const who = S.state.current;
        const from = S.state.players[who].pos;
        await commit({ type: 'roll', _from: from, _who: who });
      } else await commit(act);
      continue;
    }

    if (st.phase === 'post') {
      setTray(`${cur.name}`, st.dice[0] === st.dice[1] && !st.fromJail ? 'Doubles — you may build, then roll again' : 'Build, trade, or end the turn', false);
      managementButtons();
      if (st.dice[0] === st.dice[1] && !st.fromJail) {
        /* extra roll via endTurn converting to start, or roll if we set phase start in rules */
      }
      if (cur.computer) {
        await sleep(280 * cpuPace());
        if (!alive()) return;
        let act = AI.choose(st, Math.random, acts);
        let guard = 0;
        while (act && act.type !== 'endTurn' && guard++ < 10 && alive()) {
          await commit(act);
          if (!alive()) return;
          if (S.state.phase !== 'post') break;
          act = AI.choose(S.state, Math.random);
        }
        if (!alive()) return;
        if (S.state.phase === 'post') await commit({ type: 'endTurn' });
        continue;
      }
      const act = await new Promise((res) => { waitHuman = res; });
      if (!alive()) return;
      await commit(act);
      continue;
    }

    await sleep(80);
  }
}

function endGame() {
  if (!S || S.ended) return;
  S.ended = true;
  gen++;
  waitHuman = null;
  const st = S.state;
  const order = st.players.slice().sort((a, b) => Rules.netWorth(st, b.id) - Rules.netWorth(st, a.id));
  const w = st.winner != null ? st.players[st.winner] : order[0];
  $('#result-title').textContent = `${w.name} wins`;
  $('#result-reason').textContent = st.reason || 'Last solvent merchant';
  $('#result-list').innerHTML = order.map((p, i) =>
    `<li><span>${i + 1}</span><span class="dot" style="background:${TOKEN_COL[p.token]};width:12px;height:12px;border-radius:50%;display:inline-block"></span><span>${p.name} <small>${p.computer ? 'computer' : 'you'}</small></span><small>${p.bankrupt ? 'bankrupt' : money(Rules.netWorth(st, p.id))}</small></li>`
  ).join('');
  closeDialog();
  $('#result').classList.add('open');
  sfx.win();
  if (!w.computer || st.players.every((p) => p.computer)) confetti();
}

function confetti() {
  if (REDUCED) return;
  const cv = $('#confetti');
  const ctx = cv.getContext('2d');
  const dpr = devicePixelRatio || 1;
  cv.width = innerWidth * dpr;
  cv.height = innerHeight * dpr;
  ctx.scale(dpr, dpr);
  const cols = Rules.TOKENS.map((t) => t.color);
  const ps = Array.from({ length: 150 }, () => ({
    x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * 0.4,
    vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 3, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3,
    c: cols[Math.floor(Math.random() * cols.length)], w: 6 + Math.random() * 6,
  }));
  const t0 = performance.now();
  cancelAnimationFrame(confT);
  const step = (now) => {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of ps) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.03; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r);
      ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.w / 4, p.w, p.w / 2);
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
  if (cv) cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
}

function startGame(players) {
  gen++;
  waitHuman = null;
  closeDialog();
  $('#result').classList.remove('open');
  stopConfetti();
  const rng = Math.random;
  S = {
    gen,
    ended: false,
    state: Rules.createState({ players, rules: { ...SETUP.rules } }, rng),
    pieces: {},
  };
  showScreen('game');
  layers.game = drawBoard($('#board'), true);
  paintBoardState();
  renderPlayers();
  renderLog();
  showDice(6, 1, false);
  loop();
}

function showScreen(name) {
  $('#screen-setup').classList.toggle('active', name === 'setup');
  $('#screen-game').classList.toggle('active', name === 'game');
}

function renderSeats() {
  $('#seats').innerHTML = Rules.TOKENS.slice(0, SETUP.count).map((t, i) => `
    <div class="seat" style="--c:${t.color}" data-i="${i}">
      <span class="pawn"></span><b>${t.name}</b>
      <div class="seg" role="group" aria-label="${t.name}">
        <button type="button" data-type="human" class="${SETUP.type[i] === 'human' ? 'on' : ''}">Human</button>
        <button type="button" data-type="computer" class="${SETUP.type[i] === 'computer' ? 'on' : ''}">Computer</button>
      </div>
    </div>`).join('');
}

function seg(container, attr, onPick) {
  container.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !b.dataset[attr]) return;
    for (const x of container.querySelectorAll('button')) x.classList.toggle('on', x === b);
    onPick(b.dataset[attr]);
  });
}
seg($('#seg-count'), 'count', (v) => { SETUP.count = +v; renderSeats(); });
seg($('#seg-speed'), 'speed', (v) => {
  SETUP.speed = v;
  $('#speed-btn').textContent = SPEED_LABEL[v];
});
$('#seats').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-type]');
  if (!b) return;
  const i = +b.closest('.seat').dataset.i;
  SETUP.type[i] = b.dataset.type;
  for (const x of b.closest('.seg').querySelectorAll('button')) x.classList.toggle('on', x === b);
});
for (const box of document.querySelectorAll('[data-rule]')) {
  box.addEventListener('change', () => { SETUP.rules[box.dataset.rule] = box.checked; });
}
$('#round-limit').addEventListener('change', () => { SETUP.rules.roundLimit = Number($('#round-limit').value) || 0; });
$('#speed-btn').addEventListener('click', () => {
  const keys = Object.keys(SPEEDS);
  SETUP.speed = keys[(keys.indexOf(SETUP.speed) + 1) % keys.length];
  $('#speed-btn').textContent = SPEED_LABEL[SETUP.speed];
  for (const b of document.querySelectorAll('#seg-speed button')) b.classList.toggle('on', b.dataset.speed === SETUP.speed);
});

$('#btn-start').addEventListener('click', () => {
  const players = Rules.TOKENS.slice(0, SETUP.count).map((t, i) => ({
    name: t.name, token: t.id, computer: SETUP.type[i] === 'computer',
  }));
  startGame(players);
});

const toSetup = () => {
  gen++;
  waitHuman = null;
  S = null;
  closeDialog();
  $('#result').classList.remove('open');
  stopConfetti();
  showScreen('setup');
};
$('#btn-menu').addEventListener('click', toSetup);
$('#btn-setup2').addEventListener('click', toSetup);
$('#btn-again').addEventListener('click', () => {
  if (!S) return;
  const players = S.state.players.map((p) => ({ name: p.name, token: p.token, computer: p.computer }));
  startGame(players);
});

for (const id of ['#btn-sound-setup', '#btn-sound-game']) {
  $(id).addEventListener('click', () => {
    soundOn = !soundOn;
    for (const x of ['#btn-sound-setup', '#btn-sound-game']) {
      $(x).textContent = soundOn ? '🔊' : '🔇';
      $(x).setAttribute('aria-pressed', String(soundOn));
    }
  });
}

document.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) { closeDialog(); return; }
  const actBtn = e.target.closest('[data-act]');
  if (actBtn) {
    let act;
    try { act = JSON.parse(actBtn.getAttribute('data-act')); } catch { return; }
    resolveHuman(act);
    return;
  }
  const mode = e.target.closest('[data-mode]');
  if (mode && S) {
    const m = mode.dataset.mode;
    if (m === 'portfolio') showPortfolio();
    else if (m === 'trade') composeTrade();
    else {
      S.tapMode = m;
      toast(m === 'build' ? 'Tap a highlighted street to build' : 'Tap a title on the board');
    }
    return;
  }
});

$('#board').addEventListener('click', (e) => {
  const g = e.target.closest('[data-id]');
  if (!g || !S) return;
  const id = Number(g.getAttribute('data-id'));
  if (S.tapMode) {
    const act = { type: S.tapMode, space: id };
    S.tapMode = null;
    resolveHuman(act);
    return;
  }
  showDeed(id);
});
$('#board').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const g = e.target.closest('[data-id]');
  if (g) { e.preventDefault(); g.dispatchEvent(new Event('click', { bubbles: true })); }
});

function requestRoll() {
  if (!S || S.state.phase !== 'start') return;
  const p = S.state.players[S.state.current];
  if (p.computer) return;
  resolveHuman({ type: 'roll' });
}
$('#btn-dice').addEventListener('click', requestRoll);
$('#die-box-0').addEventListener('click', requestRoll);
$('#die-box-1').addEventListener('click', requestRoll);
document.addEventListener('keydown', (e) => {
  if (!S) return;
  if (e.target.closest('input, select, textarea')) return;
  if (e.code === 'Space' || e.key === 'Enter') {
    if (S.state.phase === 'start' && !S.state.players[S.state.current].computer) {
      e.preventDefault();
      requestRoll();
    }
  }
});

layers.hero = drawBoard($('#hero-board'), false);
/* demo tokens on hero */
[[0, 0], [1, 9], [2, 19], [3, 24]].forEach(([i, pos]) => {
  const t = Rules.TOKENS[i];
  const xy = tokenXY(pos, 0, 1);
  const g = drawToken(layers.hero.tokens, t.id, t.color);
  g.setAttribute('transform', `translate(${xy.x} ${xy.y})`);
});
renderSeats();
GameHelp.init(window.MonopolyHelp(() => SETUP.rules));
})();
