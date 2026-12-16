/* Snakes & Ladders: UI, artwork, animation, input and computer players on top of window.Rules. */
(() => {
  'use strict';

  const COLORS = [
    { name: 'Sky', hex: '#38bdf8' },
    { name: 'Amber', hex: '#f59e0b' },
    { name: 'Green', hex: '#22c55e' },
    { name: 'Violet', hex: '#a855f7' },
  ];
  /* Muted snake palettes: [body, dark outline] — background art, never reading as a player token. */
  const SNAKE_TONES = [
    ['#64748b', '#39424f'],
    ['#5f8a8b', '#3b5758'],
    ['#8b7ba3', '#554a6b'],
    ['#87a374', '#526340'],
  ];

  const RM = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DICE_MS = RM ? 80 : 480;
  const HOP_MS = RM ? 25 : 125;
  const SNAKE_MS = RM ? 100 : 620;
  const LADDER_MS = RM ? 90 : 460;

  const $ = (id) => document.getElementById(id);
  const SVGNS = 'http://www.w3.org/2000/svg';
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function el(name, attrs, parent) {
    const node = document.createElementNS(SVGNS, name);
    for (const key in attrs) node.setAttribute(key, attrs[key]);
    if (parent) parent.appendChild(node);
    return node;
  }

  /* ---------- setup model ---------- */

  const setup = {
    count: 2,
    board: 'classic',
    exact: true,
    six: true,
    players: [
      { name: '', type: 'human', color: 0 },
      { name: '', type: 'cpu', color: 1 },
      { name: '', type: 'cpu', color: 2 },
      { name: '', type: 'cpu', color: 3 },
    ],
  };

  function defaultName(slope, i) {
    return `${slope.type === 'cpu' ? 'CPU' : 'Player'} ${i + 1}`;
  }

  /* ---------- sound and haptics ---------- */

  const sound = { ctx: null, on: false };

  document.addEventListener('pointerdown', () => {
    if (sound.ctx) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) sound.ctx = new Ctx();
    } catch { /* audio is optional */ }
  }, { capture: true, passive: true });

  function tone(freq, at, dur, type, gain) {
    if (!sound.on || !sound.ctx) return;
    try {
      const ctx = sound.ctx;
      if (ctx.state === 'suspended') ctx.resume();
      const t0 = ctx.currentTime + at;
      const osc = ctx.createOscillator();
      const vol = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      vol.gain.setValueAtTime(0.0001, t0);
      vol.gain.exponentialRampToValueAtTime(gain, t0 + 0.02);
      vol.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(vol).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    } catch { /* never break the game over sound */ }
  }

  const SFX = {
    roll: () => {
      tone(220, 0, 0.06, 'square', 0.07);
      tone(330, 0.09, 0.06, 'square', 0.07);
    },
    hop: () => tone(520 + Math.random() * 90, 0, 0.05, 'sine', 0.06),
    ladder: () => [392, 494, 587, 659].forEach((f, i) => tone(f, i * 0.07, 0.16, 'triangle', 0.1)),
    snake: () => [440, 349, 294, 233].forEach((f, i) => tone(f, i * 0.09, 0.2, 'sawtooth', 0.05)),
    bounce: () => tone(180, 0, 0.18, 'square', 0.09),
    win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.1, 0.25, 'triangle', 0.12)),
  };

  /* Chrome rejects vibrate() before any user gesture; only buzz from that point on. */
  let gestured = false;
  const markGesture = () => { gestured = true; };
  for (const type of ['pointerdown', 'keydown']) {
    document.addEventListener(type, markGesture, { capture: true, passive: true, once: true });
  }

  function buzz(pattern) {
    if (!gestured) return;
    try { navigator.vibrate?.(pattern); } catch { /* haptics are optional */ }
  }

  /* ---------- game state ---------- */

  const state = {
    seq: 0, // session id; every async chain aborts once it no longer matches
    players: [],
    turn: 0,
    layout: null,
    exact: true,
    sixAgain: true,
    rolling: false,
    over: false,
    animatingToken: -1,
  };

  const boardEl = $('board');
  let tokens = [];

  const TOKEN_OFFSETS = [[-1.8, -1.5], [1.8, -1.5], [-1.8, 1.5], [1.8, 1.5]];

  /* Size the board element as the largest square that fits its container, so the
     surface panel hugs the artwork instead of leaving dead space above and below. */
  const boardBox = document.querySelector('.board-box');
  function fitBoard() {
    const pad = getComputedStyle(boardBox);
    const w = boardBox.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
    const h = boardBox.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom);
    const side = Math.max(0, Math.min(w, h));
    boardEl.style.width = `${side}px`;
    boardEl.style.height = `${side}px`;
  }
  new ResizeObserver(fitBoard).observe(boardBox);

  /* Not-yet-started players wait on square 1. */
  function anchorFor(pos) {
    return Rules.centre(pos === 0 ? 1 : pos);
  }

  /* ---------- screens ---------- */

  function showScreen(name) {
    $('screen-setup').classList.toggle('active', name === 'setup');
    $('screen-game').classList.toggle('active', name === 'game');
    $('overlay').classList.remove('show');
    // In a game the toolbar shows the players; on the setup screen, its name.
    $('chips').hidden = name !== 'game';
    $('barTitle').hidden = name === 'game';
    if (name === 'game') $('history').textContent = '';
  }

  /* ---------- setup screen ---------- */

  function buildSeg(container, labels, isOn, onPick) {
    container.textContent = '';
    labels.forEach((label, value) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = label;
      btn.setAttribute('aria-pressed', String(isOn(value)));
      btn.addEventListener('click', () => onPick(value));
      container.appendChild(btn);
    });
  }

  function renderSetup() {
    buildSeg(
      $('segCount'),
      ['2 Players', '3 Players', '4 Players'],
      (v) => v + 2 === setup.count,
      (v) => { setup.count = v + 2; renderSetup(); }
    );
    const rows = $('prows');
    rows.textContent = '';
    for (let i = 0; i < setup.count; i++) rows.appendChild(buildPlayerRow(i));

    buildSeg(
      $('segBoard'),
      ['Classic', 'Random'],
      (v) => (v === 0) === (setup.board === 'classic'),
      (v) => { setup.board = v === 0 ? 'classic' : 'random'; renderSetup(); }
    );
    $('ckExact').checked = setup.exact;
    $('ckSix').checked = setup.six;
  }

  function buildPlayerRow(i) {
    const spec = setup.players[i];
    const row = document.createElement('div');
    row.className = 'prow';

    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'colordot';
    dot.style.background = COLORS[spec.color].hex;
    dot.setAttribute('aria-label', `Change colour for player ${i + 1}`);
    dot.addEventListener('click', () => {
      spec.color = nextColor(i);
      renderSetup();
    });

    const name = document.createElement('input');
    name.type = 'text';
    name.maxLength = 12;
    name.placeholder = defaultName(spec, i);
    name.value = spec.name;
    name.setAttribute('aria-label', `Name for player ${i + 1}`);
    name.addEventListener('input', () => { spec.name = name.value; });

    const seg = document.createElement('div');
    seg.className = 'seg';
    ['Human', 'CPU'].forEach((label, v) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = label;
      const want = (v === 1) === (spec.type === 'cpu');
      btn.setAttribute('aria-pressed', String(want));
      btn.addEventListener('click', () => {
        if (spec.name === defaultName(spec, i)) spec.name = ''; // refresh the ghost name
        spec.type = v === 1 ? 'cpu' : 'human';
        renderSetup();
      });
      seg.appendChild(btn);
    });

    row.append(dot, name, seg);
    return row;
  }

  /* Next palette colour that no other active player wears, if one is free. */
  function nextColor(i) {
    const taken = new Set(setup.players
      .filter((p, j) => j < setup.count && j !== i)
      .map((p) => p.color));
    for (let step = 1; step <= COLORS.length; step++) {
      const candidate = (setup.players[i].color + step) % COLORS.length;
      if (!taken.has(candidate)) return candidate;
    }
    return setup.players[i].color;
  }

  /* ---------- board artwork ---------- */

  function buildBoard() {
    boardEl.textContent = '';

    const gSquares = el('g', {}, boardEl);
    const labels = [];
    for (let n = 1; n <= 100; n++) {
      const { row, col } = Rules.rc(n);
      const x = col * 10;
      const y = (10 - row) * 10;
      el('rect', {
        x: x + 0.15, y: y + 0.15, width: 9.7, height: 9.7, rx: 1.1,
        fill: (row + col) % 2 ? '#0d131b' : '#111a24',
        stroke: 'rgba(230,237,243,0.05)', 'stroke-width': 0.12,
      }, gSquares);
      labels.push({ n, x, y });
    }
    // goal glow
    el('rect', {
      x: 0.15, y: 0.15, width: 9.7, height: 9.7, rx: 1.1,
      fill: 'rgba(34,197,94,0.1)', stroke: 'rgba(34,197,94,0.45)', 'stroke-width': 0.35,
    }, gSquares);

    const gArt = el('g', {}, boardEl);
    state.layout.ladders.forEach(([foot, top]) => drawLadder(gArt, foot, top));
    state.layout.snakes.forEach(([head, tail], i) => drawSnake(gArt, head, tail, i));

    // Square numbers sit above the snakes and ladders, outlined so they stay readable.
    const gLabels = el('g', { 'pointer-events': 'none' }, boardEl);
    for (const { n, x, y } of labels) {
      const label = el('text', {
        x: x + 1.05, y: y + 3.1, 'font-size': 2.35,
        fill: n === 100 ? 'rgba(34,197,94,0.95)' : 'rgba(200,209,218,0.82)',
        'font-weight': n === 100 ? 700 : 500,
        stroke: '#0b1017', 'stroke-width': 0.7, 'stroke-linejoin': 'round', 'paint-order': 'stroke',
      }, gLabels);
      label.textContent = n;
    }
    buildTokens();
  }

  function drawLadder(g, foot, top) {
    const a = Rules.centre(foot);
    const b = Rules.centre(top);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const px = -dy / len;
    const py = dx / len;
    const off = 1.9;

    const railAttrs = (side) => ({
      x1: a.x + px * off * side, y1: a.y + py * off * side,
      x2: b.x + px * off * side, y2: b.y + py * off * side,
    });
    for (const side of [-1, 1]) {
      el('line', { ...railAttrs(side), transform: 'translate(0.8 0.8)', stroke: 'rgba(0,0,0,0.35)', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, g);
      el('line', { ...railAttrs(side), stroke: '#52381b', 'stroke-width': 2, 'stroke-linecap': 'round' }, g);
      el('line', { ...railAttrs(side), stroke: '#c9974f', 'stroke-width': 1.2, 'stroke-linecap': 'round' }, g);
    }

    const rungs = Math.max(3, Math.floor(len / 3));
    for (let i = 1; i < rungs; i++) {
      const t = i / rungs;
      const cx = a.x + dx * t;
      const cy = a.y + dy * t;
      const attrs = {
        x1: cx - px * off, y1: cy - py * off,
        x2: cx + px * off, y2: cy + py * off,
      };
      el('line', { ...attrs, stroke: '#52381b', 'stroke-width': 1.7, 'stroke-linecap': 'round' }, g);
      el('line', { ...attrs, stroke: '#b28243', 'stroke-width': 0.95, 'stroke-linecap': 'round' }, g);
    }
  }

  function drawSnake(g, head, tail, index) {
    const a = Rules.centre(head);
    const b = Rules.centre(tail);
    const [body, dark] = SNAKE_TONES[index % SNAKE_TONES.length];

    // one gentle S-curve: two cubic controls on opposite sides of the head-to-tail line
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const px = -dy / len;
    const py = dx / len;
    const amp = Math.min(5.5, len * 0.22);
    const c1 = { x: a.x + dx * 0.25 - px * amp, y: a.y + dy * 0.25 - py * amp };
    const c2 = { x: a.x + dx * 0.75 + px * amp, y: a.y + dy * 0.75 + py * amp };
    const d = `M ${a.x} ${a.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${b.x} ${b.y}`;

    el('path', { d, transform: 'translate(0.9 0.9)', stroke: 'rgba(0,0,0,0.4)', 'stroke-width': 4.6, 'stroke-linecap': 'round', fill: 'none' }, g);
    el('path', { d, stroke: dark, 'stroke-width': 4.8, 'stroke-linecap': 'round', fill: 'none' }, g);
    el('path', { d, stroke: body, 'stroke-width': 3.4, 'stroke-linecap': 'round', fill: 'none' }, g);
    el('path', { d, stroke: 'rgba(255,255,255,0.2)', 'stroke-width': 1, 'stroke-dasharray': '1 2.4', fill: 'none' }, g);

    const angle = Math.atan2(a.y - c1.y, a.x - c1.x) * 180 / Math.PI;
    const headG = el('g', { transform: `translate(${a.x} ${a.y}) rotate(${angle})` }, g);
    el('ellipse', { rx: 3, ry: 2.3, fill: body, stroke: dark, 'stroke-width': 0.8 }, headG);
    for (const side of [-1, 1]) {
      el('circle', { cx: 0.7, cy: 1.15 * side, r: 0.55, fill: '#0d1117' }, headG);
      el('circle', { cx: 0.85, cy: (1.15 * side) - 0.18 * side, r: 0.17, fill: 'rgba(255,255,255,0.75)' }, headG);
    }
    el('path', {
      d: 'M 2.7 0 L 4.4 0 M 4.4 0 L 5.2 -0.55 M 4.4 0 L 5.2 0.55',
      stroke: '#f87171', 'stroke-width': 0.45, fill: 'none', 'stroke-linecap': 'round',
    }, headG);
  }

  function buildTokens() {
    const gTokens = el('g', { id: 'gTokens' }, boardEl);
    tokens = state.players.map((p) => {
      const g = el('g', { class: 'token' }, gTokens);
      el('circle', { class: 'token-ring', r: 4.7, fill: 'none', stroke: p.hex, 'stroke-width': 0.9 }, g);
      el('circle', { r: 3.2, fill: p.hex, stroke: 'rgba(7,10,15,0.65)', 'stroke-width': 0.9 }, g);
      el('circle', { cx: -1, cy: -1, r: 1.15, fill: 'rgba(255,255,255,0.4)' }, g);
      return g;
    });
  }

  /* Place every idle token, nudging tokens that share a square apart. */
  function refreshTokens() {
    const bySquare = new Map();
    state.players.forEach((p, i) => {
      if (!bySquare.has(p.pos)) bySquare.set(p.pos, []);
      bySquare.get(p.pos).push(i);
    });
    bySquare.forEach((playersAt) => {
      playersAt.forEach((pi, slot) => {
        if (pi === state.animatingToken) return; // its frame loop owns the transform
        const base = anchorFor(state.players[pi].pos);
        const [ox, oy] = TOKEN_OFFSETS[slot] || [0, 0];
        tokens[pi].setAttribute('transform', `translate(${base.x + ox} ${base.y + oy})`);
      });
    });
  }

  /* ---------- HUD ---------- */

  function updateChips() {
    const bar = $('chips');
    bar.textContent = '';
    state.players.forEach((p, i) => {
      const chip = document.createElement('span');
      chip.className = 'chip' + (i === state.turn && !state.over ? ' current' : '');
      const dot = document.createElement('i');
      dot.className = 'dot';
      dot.style.background = p.hex;
      const name = document.createElement('span');
      name.textContent = p.name;
      const pos = document.createElement('span');
      pos.className = 'pos';
      pos.textContent = p.pos === 0 ? 'start' : `sq ${p.pos}`;
      chip.append(dot, name, pos);
      bar.appendChild(chip);
    });
    tokens.forEach((token, i) => token.classList.toggle('current', !state.over && i === state.turn));
  }

  function setStatus(text, playerIndex) {
    const statusEl = $('status');
    statusEl.textContent = '';
    if (playerIndex >= 0) {
      const dot = document.createElement('i');
      dot.className = 'dot';
      dot.style.background = state.players[playerIndex].hex;
      statusEl.appendChild(dot);
    }
    statusEl.appendChild(document.createTextNode(text));
  }

  function setLog(text) {
    $('log').textContent = text;
    const item = document.createElement('li');
    item.textContent = text;
    const history = $('history');
    history.prepend(item);
    while (history.children.length > 80) history.lastChild.remove();
  }

  /* ---------- dice ---------- */

  const PIPS = {
    1: ['c'],
    2: ['tl', 'br'],
    3: ['tl', 'c', 'br'],
    4: ['tl', 'tr', 'bl', 'br'],
    5: ['tl', 'tr', 'c', 'bl', 'br'],
    6: ['tl', 'ml', 'bl', 'tr', 'mr', 'br'],
  };
  const PIP_AT = {
    tl: [13, 13], tr: [33, 13], bl: [13, 33], br: [33, 33],
    ml: [13, 23], mr: [33, 23], c: [23, 23],
  };

  function renderDice(value) {
    const dice = $('dice');
    dice.textContent = '';
    el('rect', { x: 3, y: 3, width: 40, height: 40, rx: 9, fill: '#e6edf3' }, dice);
    PIPS[value].forEach((slot) => {
      const [cx, cy] = PIP_AT[slot];
      el('circle', { cx, cy, r: 3.6, fill: '#11161d' }, dice);
    });
  }

  function animateDice(value, seq) {
    return new Promise((resolve) => {
      const button = $('btnRoll');
      button.classList.add('tumbling');
      SFX.roll();
      const t0 = performance.now();
      const tick = () => {
        button.classList.remove('tumbling');
        renderDice(value);
        buzz(15);
        resolve();
      };
      if (RM) { tick(); return; }
      (function jitter() {
        if (seq !== state.seq) { tick(); return; }
        if (performance.now() - t0 >= DICE_MS) { tick(); return; }
        renderDice(1 + Math.floor(Math.random() * 6));
        setTimeout(jitter, 70);
      })();
    });
  }

  /* ---------- movement animation ---------- */

  function easeInOut(t) {
    return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
  }

  function animateHop(pi, from, to, seq) {
    const token = tokens[pi];
    const a = anchorFor(from);
    const b = anchorFor(to);
    const t0 = performance.now();
    return new Promise((resolve) => {
      (function frame() {
        if (seq !== state.seq) return resolve();
        const t = Math.min(1, (performance.now() - t0) / HOP_MS);
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t - Math.sin(Math.PI * t) * 2.4;
        token.setAttribute('transform', `translate(${x} ${y})`);
        requestAnimationFrame(t < 1 ? frame : resolve);
      })();
    });
  }

  function animateJump(pi, jump, seq) {
    const token = tokens[pi];
    const points = jump.points;
    const dur = RM ? 100 : jump.kind === 'snake' ? SNAKE_MS : LADDER_MS;
    const t0 = performance.now();
    return new Promise((resolve) => {
      (function frame() {
        if (seq !== state.seq) return resolve();
        const t = Math.min(1, (performance.now() - t0) / dur);
        const u = easeInOut(t) * (points.length - 1);
        const i = Math.min(Math.floor(u), points.length - 2);
        const frac = u - i;
        const p0 = points[i];
        const p1 = points[i + 1];
        token.setAttribute('transform', `translate(${p0.x + (p1.x - p0.x) * frac} ${p0.y + (p1.y - p0.y) * frac})`);
        requestAnimationFrame(t < 1 ? frame : resolve);
      })();
    });
  }

  /* ---------- turns ---------- */

  function describeMove(p, res) {
    if (res.jump) {
      const what = res.jump.kind === 'ladder' ? 'climbed a ladder' : 'slid down a snake';
      return `${p.name} rolled ${res.roll} and ${what} ${res.land} → ${res.jump.to}`;
    }
    if (res.bounced) return `${p.name} rolled ${res.roll} — too far, bounced back to ${res.final}`;
    return `${p.name} rolled ${res.roll} — ${res.from} → ${res.final}`;
  }

  async function beginTurn() {
    if (state.over) return;
    const pi = state.turn;
    const p = state.players[pi];
    const seq = state.seq;
    updateChips();
    setStatus(`${p.name} to roll`, pi);
    $('btnRoll').disabled = p.computer;
    if (!p.computer) return;
    await sleep(RM ? 350 : 650);
    if (seq === state.seq && !state.over) doRoll();
  }

  async function doRoll() {
    if (state.rolling || state.over) return;
    state.rolling = true;
    const seq = state.seq;
    const pi = state.turn;
    const p = state.players[pi];
    $('btnRoll').disabled = true;

    const value = Rules.rollDie(Math.random);
    await animateDice(value, seq);
    if (seq !== state.seq) return;

    const res = Rules.applyRoll(p.pos, value, state.layout, state.exact);
    state.animatingToken = pi;
    for (let s = 1; s < res.path.length; s++) {
      p.pos = res.path[s];
      await animateHop(pi, res.path[s - 1], res.path[s], seq);
      if (seq !== state.seq) return;
      if (s % 2 === 1) SFX.hop();
      updateChips();
    }
    if (res.jump) {
      await animateJump(pi, res.jump, seq);
      if (seq !== state.seq) return;
      res.jump.kind === 'ladder' ? SFX.ladder() : SFX.snake();
      buzz(18);
    } else if (res.bounced) {
      SFX.bounce();
      buzz(12);
    }
    state.animatingToken = -1;
    p.pos = res.final;
    refreshTokens();
    updateChips();

    setLog(describeMove(p, res));

    if (res.win) {
      await sleep(RM ? 0 : 380);
      if (seq === state.seq) endGame(pi);
      return;
    }

    if (value === 6 && state.sixAgain) {
      setStatus(`${p.name} rolled a 6 — roll again`, pi);
      state.rolling = false;
      $('btnRoll').disabled = p.computer;
      if (p.computer) {
        await sleep(RM ? 350 : 700);
        if (seq === state.seq && !state.over) doRoll();
      }
      return;
    }

    state.rolling = false;
    state.turn = Rules.nextIndex(state.turn, state.players.length, false);
    beginTurn();
  }

  /* ---------- result ---------- */

  function endGame(winnerIndex) {
    state.over = true;
    SFX.win();
    buzz([25, 50, 25, 50, 60]);
    setStatus(`${state.players[winnerIndex].name} wins!`, winnerIndex);

    const ranked = state.players
      .map((p, i) => ({ p, i }))
      .sort((a, b) => b.p.pos - a.p.pos || a.i - b.i);

    $('resultTitle').textContent = `${state.players[winnerIndex].name} wins!`;
    $('resultSub').textContent = 'Ranked by square reached';
    const list = $('ranks');
    list.textContent = '';
    ranked.forEach(({ p, i }, place) => {
      const li = document.createElement('li');
      if (i === winnerIndex) li.className = 'winner';
      const medal = document.createElement('span');
      medal.className = 'medal';
      medal.textContent = ['1', '2', '3', '4'][place];
      const dot = document.createElement('i');
      dot.className = 'dot';
      dot.style.background = p.hex;
      const who = document.createElement('span');
      who.className = 'who';
      who.textContent = p.name;
      const sq = document.createElement('span');
      sq.className = 'sq';
      sq.textContent = i === winnerIndex ? '100 — won' : p.pos === 0 ? 'still at start' : `square ${p.pos}`;
      li.append(medal, dot, who, sq);
      list.appendChild(li);
    });
    const seq = state.seq;
    setTimeout(() => {
      if (seq === state.seq) $('overlay').classList.add('show');
    }, RM ? 0 : 450);
  }

  /* ---------- game lifecycle ---------- */

  function startGame() {
    state.seq++; // abort anything still animating
    state.players = setup.players.slice(0, setup.count).map((spec, i) => {
      const name = spec.name.trim() || defaultName(spec, i);
      return {
        name,
        hex: COLORS[spec.color].hex,
        computer: spec.type === 'cpu',
        pos: 0,
      };
    });
    state.turn = 0;
    state.exact = setup.exact;
    state.sixAgain = setup.six;
    state.layout = setup.board === 'classic' ? Rules.CLASSIC : Rules.randomLayout(Math.random);
    state.over = false;
    state.rolling = false;
    state.animatingToken = -1;

    showScreen('game');
    buildBoard();
    refreshTokens();
    updateChips();
    renderDice(6);
    setLog(state.layout === Rules.CLASSIC
      ? 'Classic board — 8 ladders, 8 snakes'
      : `New random board — ${state.layout.ladders.length} ladders, ${state.layout.snakes.length} snakes`);
    beginTurn();
  }

  /* ---------- wiring ---------- */

  $('btnStart').addEventListener('click', startGame);
  $('btnAgain').addEventListener('click', () => { $('overlay').classList.remove('show'); startGame(); });
  const exitToMenu = () => {
    state.seq++; // abort anything still animating
    state.rolling = false;
    showScreen('setup');
    renderSetup();
  };
  $('btnToMenu').addEventListener('click', exitToMenu);
  $('btnMenu').addEventListener('click', exitToMenu);
  $('btnRoll').addEventListener('click', () => {
    const p = state.players[state.turn];
    if (p && !p.computer) doRoll();
  });
  $('btnSound').addEventListener('click', () => {
    sound.on = !sound.on;
    $('btnSound').setAttribute('aria-pressed', String(sound.on));
    $('soundWaves').style.display = sound.on ? '' : 'none';
  });
  $('ckExact').addEventListener('change', (e) => { setup.exact = e.target.checked; });
  $('ckSix').addEventListener('change', (e) => { setup.six = e.target.checked; });

  renderSetup();
  renderDice(6);
  showScreen('setup');
})();
