/* Backgammon: board drawing, animation, input and the turn loop. Rules live in rules.js,
   the computer player in ai.js and the guide in help.js. */
(async () => {
  'use strict';
  const Rules = window.Rules;
  const AI = window.BackgammonAI;
  const $ = (s) => document.querySelector(s);
  const NS = 'http://www.w3.org/2000/svg';
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const NAMES = Rules.NAMES;
  const SPEEDS = { slow: 1.6, normal: 1, fast: 0.45 };
  const SPEED_LABEL = { slow: 'Calm', normal: 'Normal', fast: 'Fast' };
  const LEVEL_LABEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  // Settings are read once, before the page is drawn, from the desktop's storage for this app.
  const kept = Object.fromEntries(await Promise.all(['setup', 'sound'].map(async (k) => [k, await Phy.store.get(k)])));
  const store = {
    get(k, d) { try { return JSON.parse(kept[k]) ?? d; } catch { return d; } },
    set(k, v) { Phy.store.set(k, JSON.stringify(v)); },
  };

  // ---------- settings ----------
  const saved = store.get('setup', {});
  const SETUP = {
    seats: Array.isArray(saved.seats) && saved.seats.length === 2 ? saved.seats : ['human', 'computer'],
    level: LEVEL_LABEL[saved.level] ? saved.level : 'medium',
    speed: SPEEDS[saved.speed] ? saved.speed : 'normal',
    length: Rules.MATCH_LENGTHS.includes(saved.length) ? saved.length : 1,
    rules: { ...Rules.DEFAULT_RULES, ...(saved.rules || {}) },
  };
  const saveSetup = () => store.set('setup', SETUP);
  const cpuPace = () => SPEEDS[SETUP.speed] * (REDUCED ? 0.35 : 1);

  // ---------- sound ----------
  let audio = null;
  let soundOn = store.get('sound', true);
  document.addEventListener('pointerdown', () => {
    if (!audio) try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* no audio */ }
    if (audio && audio.state === 'suspended') audio.resume();
  }, true);
  document.addEventListener('keydown', () => {
    if (!audio) try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* no audio */ }
  }, true);
  function tone(freq, dur = 0.07, type = 'triangle', vol = 0.05, delay = 0, slide = 0) {
    if (!soundOn || !audio) return;
    try {
      const t = audio.currentTime + delay;
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(audio.destination);
      o.start(t);
      o.stop(t + dur + 0.03);
    } catch { /* optional */ }
  }
  const sfx = {
    roll: () => { for (let i = 0; i < 7; i++) tone(180 + Math.random() * 260, 0.03, 'square', 0.022, i * 0.06); },
    land: () => tone(240, 0.06, 'triangle', 0.06),
    place: () => { tone(420, 0.035, 'square', 0.03); tone(210, 0.06, 'triangle', 0.05, 0.01); },
    hit: () => tone(330, 0.25, 'sawtooth', 0.05, 0, 90),
    off: () => { tone(660, 0.08, 'sine', 0.05); tone(990, 0.12, 'sine', 0.04, 0.07); },
    cube: () => { tone(392, 0.12, 'sine', 0.05); tone(523, 0.16, 'sine', 0.05, 0.11); },
    err: () => tone(140, 0.14, 'square', 0.035),
    select: () => tone(760, 0.03, 'sine', 0.03),
    win: () => [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.24, 'sine', 0.05, i * 0.12)),
  };
  const buzz = (ms) => { try { navigator.vibrate && navigator.vibrate(ms); } catch { /* none */ } };

  // ---------- svg helpers ----------
  function el(tag, attrs = {}, parent = null) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (parent) parent.append(n);
    return n;
  }
  const f3 = (n) => (Math.round(n * 1000) / 1000).toString();

  // Board geometry in landscape units. Portrait boards swap x and y.
  const W = 15.35, H = 11.1, TOP = 0.35, BOT = 10.75, MID = 5.55, CR = 0.47, PL = 4.3;
  const BAR_X = 6.85, TRAY_X = 14.3;
  function pointX(a) {
    if (a <= 6) return 13.35 - (a - 0.5);
    if (a <= 12) return 6.35 - (a - 6.5);
    if (a <= 18) return 0.35 + (a - 12.5);
    return 7.35 + (a - 18.5);
  }
  const isTop = (a) => a >= 13;

  /** Where the k-th checker (0 = deepest) of player p at rel point `rel` sits, landscape units. */
  function locXY(p, rel, k) {
    if (rel === Rules.BAR) {
      const j = Math.min(k, 3);
      return { x: BAR_X, y: p === 0 ? MID - 0.9 - j * 0.94 : MID + 0.9 + j * 0.94 };
    }
    if (rel === Rules.OFF) return { x: TRAY_X, y: p === 0 ? BOT - 0.15 - k * 0.27 : TOP + 0.15 + k * 0.27 };
    const a = Rules.toAbs(p, rel);
    const j = Math.min(k, 4);
    return { x: pointX(a), y: isTop(a) ? TOP + CR + j * 2 * CR : BOT - CR - j * 2 * CR };
  }

  /** Make an svg into a board. Returns its layers and the coordinate mapping. */
  function drawBoard(svg, orient) {
    svg.replaceChildren();
    const P = orient === 'portrait';
    svg.setAttribute('viewBox', P ? `0 0 ${H} ${W}` : `0 0 ${W} ${H}`);
    const T = (x, y) => (P ? { x: y, y: x } : { x, y });
    const R = (x, y, w, h) => (P ? { x: y, y: x, width: h, height: w } : { x, y, width: w, height: h });
    const id = svg.id;
    const defs = el('defs', {}, svg);
    const grad = (gid, stops, attrs = {}, kind = 'linearGradient') => {
      const g = el(kind, { id: `${id}-${gid}`, ...attrs }, defs);
      stops.forEach(([o, c, op]) => el('stop', { offset: o, 'stop-color': c, ...(op != null ? { 'stop-opacity': op } : {}) }, g));
    };
    grad('wood', [[0, '#7a4e2c'], [0.5, '#5b391f'], [1, '#3d2614']], { x1: 0, y1: 0, x2: 1, y2: 1 });
    grad('felt', [[0, '#f5ead0'], [1, '#e7d6b1']], { x1: 0, y1: 0, x2: 0, y2: 1 });
    grad('ptA', [[0, '#c86a4c'], [1, '#93402b']], P ? { x1: 0, y1: 0, x2: 1, y2: 0 } : { x1: 0, y1: 0, x2: 0, y2: 1 });
    grad('ptB', [[0, '#3b7c6a'], [1, '#22503f']], P ? { x1: 0, y1: 0, x2: 1, y2: 0 } : { x1: 0, y1: 0, x2: 0, y2: 1 });
    grad('c0', [[0, '#ffffff'], [0.35, '#f6eddb'], [1, '#cbb88f']], { cx: 0.38, cy: 0.3, r: 0.8 }, 'radialGradient');
    grad('c1', [[0, '#7b848b'], [0.35, '#3c4349'], [1, '#121517']], { cx: 0.38, cy: 0.3, r: 0.8 }, 'radialGradient');
    grad('s0', [[0, '#fff8e8'], [1, '#c9b68c']], { x1: 0, y1: 0, x2: 0, y2: 1 });
    grad('s1', [[0, '#59616a'], [1, '#14171a']], { x1: 0, y1: 0, x2: 0, y2: 1 });
    grad('d0', [[0, '#ffffff'], [1, '#e8dcc0']], { x1: 0, y1: 0, x2: 1, y2: 1 });
    grad('d1', [[0, '#4d555c'], [1, '#1c2024']], { x1: 0, y1: 0, x2: 1, y2: 1 });
    const sh = el('filter', { id: `${id}-sh`, x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
    el('feDropShadow', { dx: 0.02, dy: 0.06, stdDeviation: 0.05, 'flood-color': '#000', 'flood-opacity': 0.45 }, sh);

    const base = el('g', {}, svg);
    el('rect', { ...R(0, 0, W, H), rx: 0.35, fill: `url(#${id}-wood)` }, base);
    el('rect', { ...R(0.08, 0.08, W - 0.16, H - 0.16), rx: 0.3, fill: 'none', stroke: '#ffffff', 'stroke-opacity': 0.12, 'stroke-width': 0.04 }, base);
    for (const x0 of [0.35, 7.35]) {
      el('rect', { ...R(x0, TOP, 6, BOT - TOP), fill: `url(#${id}-felt)` }, base);
      el('rect', { ...R(x0, TOP, 6, BOT - TOP), fill: 'none', stroke: '#2b1a0d', 'stroke-opacity': 0.5, 'stroke-width': 0.05 }, base);
    }
    el('rect', { ...R(6.35, 0, 1, H), fill: '#4a2f1a' }, base);
    el('rect', { ...R(6.8, 0.2, 0.1, H - 0.4), rx: 0.05, fill: '#2d1c0f', opacity: 0.6 }, base);
    // bear-off trays
    for (const [y0, h] of [[TOP, MID - TOP - 0.08], [MID + 0.08, BOT - MID - 0.08]]) {
      el('rect', { ...R(13.6, y0, 1.4, h), rx: 0.12, fill: '#2c1b0e' }, base);
      el('rect', { ...R(13.66, y0 + 0.06, 1.28, h - 0.12), rx: 0.1, fill: 'none', stroke: '#000', 'stroke-opacity': 0.35, 'stroke-width': 0.05 }, base);
    }
    // inlaid points
    const pts = (arr) => arr.map(([x, y]) => { const q = T(x, y); return `${f3(q.x)},${f3(q.y)}`; }).join(' ');
    for (let a = 1; a <= 24; a++) {
      const x = pointX(a);
      const top = isTop(a);
      const b = top ? TOP : BOT;
      const t = top ? TOP + PL : BOT - PL;
      const fill = `url(#${id}-${a % 2 ? 'ptA' : 'ptB'})`;
      el('polygon', { points: pts([[x - 0.49, b], [x + 0.49, b], [x, t]]), fill }, base);
      const ib = top ? b + 0.22 : b - 0.22;
      const it = top ? t - 0.5 : t + 0.5;
      el('polygon', { points: pts([[x - 0.33, ib], [x + 0.33, ib], [x, it]]), fill: 'none', stroke: '#fff4dc', 'stroke-opacity': 0.45, 'stroke-width': 0.035 }, base);
    }
    const labels = el('g', { 'font-size': 0.22, 'font-weight': 700, fill: '#f3e2c2', 'text-anchor': 'middle', 'font-family': 'ui-sans-serif, system-ui, sans-serif' }, svg);
    const marks = el('g', {}, svg);
    const checkers = el('g', {}, svg);
    const over = el('g', { 'pointer-events': 'none' }, svg);
    const dice = el('g', {}, svg);
    const cube = el('g', {}, svg);
    const fx = el('g', { 'pointer-events': 'none' }, svg);
    const hits = el('g', {}, svg);
    return { svg, orient, T, R, id, labels, marks, checkers, over, dice, cube, fx, hits };
  }

  /** A checker drawn at landscape point (x, y). */
  function checker(L, parent, p, x, y, opts = {}) {
    const q = L.T(x, y);
    const g = el('g', { transform: `translate(${f3(q.x)} ${f3(q.y)})` }, parent);
    const r = CR * 0.97;
    el('circle', { r, fill: p ? '#0b0d0e' : '#a8936a', filter: `url(#${L.id}-sh)` }, g);
    el('circle', { r: r * 0.9, fill: `url(#${L.id}-c${p})` }, g);
    el('circle', { r: r * 0.7, fill: 'none', stroke: p ? '#000' : '#b9a57c', 'stroke-opacity': 0.35, 'stroke-width': 0.03 }, g);
    if (p) el('path', { d: 'M0 -.2L.2 0 0 .2-.2 0Z', fill: '#c6ab72', stroke: '#7d6638', 'stroke-width': 0.02 }, g);
    else el('circle', { r: 0.17, fill: 'none', stroke: '#b0915c', 'stroke-width': 0.055 }, g);
    if (opts.count) {
      el('circle', { r: 0.23, fill: p ? '#f3e7cc' : '#2b2f33' }, g);
      const t = el('text', { y: 0.085, 'text-anchor': 'middle', 'font-size': 0.25, 'font-weight': 800, fill: p ? '#2b2f33' : '#fff8e8', 'font-family': 'ui-sans-serif, system-ui, sans-serif' }, g);
      t.textContent = opts.count;
    }
    return g;
  }
  function moveTo(L, g, x, y, scale = 1) {
    const q = L.T(x, y);
    g.setAttribute('transform', `translate(${f3(q.x)} ${f3(q.y)}) scale(${f3(scale)})`);
  }
  /** A borne-off checker, turned on its edge in the tray. */
  function slab(L, parent, p, x, y) {
    const P = L.orient === 'portrait';
    const w = 1.1, h = 0.22;
    const q = L.T(x, y);
    const g = el('g', { transform: `translate(${f3(q.x)} ${f3(q.y)})` }, parent);
    const box = P ? { x: -h / 2, y: -w / 2, width: h, height: w } : { x: -w / 2, y: -h / 2, width: w, height: h };
    el('rect', { ...box, rx: 0.07, fill: `url(#${L.id}-s${p})`, stroke: p ? '#000' : '#9c8660', 'stroke-width': 0.025 }, g);
    const line = P ? { x1: 0, y1: -w / 2 + 0.12, x2: 0, y2: w / 2 - 0.12 } : { x1: -w / 2 + 0.12, y1: 0, x2: w / 2 - 0.12, y2: 0 };
    el('line', { ...line, stroke: p ? '#c6ab72' : '#b0915c', 'stroke-width': 0.035, 'stroke-dasharray': p ? '0.06 0.06' : 'none' }, g);
    return g;
  }

  const PIPS = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] };
  function die(L, parent, p, x, y, v, opts = {}) {
    const q = L.T(x, y);
    const s = opts.size || 0.74;
    const g = el('g', { transform: `translate(${f3(q.x)} ${f3(q.y)}) rotate(${f3(opts.rot || 0)})`, opacity: opts.dim ? 0.32 : 1, class: 'die' }, parent);
    el('rect', { x: -s / 2, y: -s / 2, width: s, height: s, rx: s * 0.2, fill: `url(#${L.id}-d${p})`, stroke: p ? '#000' : '#bba57a', 'stroke-width': 0.025, filter: `url(#${L.id}-sh)` }, g);
    for (const [a, b] of PIPS[v]) el('circle', { cx: a * s * 0.27, cy: b * s * 0.27, r: s * 0.085, fill: p ? '#f3e7cc' : '#2a2421' }, g);
    if (opts.dim) el('line', { x1: -s * 0.36, y1: s * 0.36, x2: s * 0.36, y2: -s * 0.36, stroke: p ? '#f3e7cc' : '#2a2421', 'stroke-width': 0.04, 'stroke-linecap': 'round' }, g);
    return g;
  }

  // ---------- board rendering ----------
  let L = drawBoard($('#board'), 'landscape');
  const hero = drawBoard($('#hero-board'), 'landscape');

  function renderCheckers(Lr, pos) {
    Lr.checkers.replaceChildren();
    for (let a = 1; a <= 24; a++) {
      const n0 = pos[0][a];
      const n1 = pos[1][25 - a];
      const p = n0 ? 0 : 1;
      const n = n0 || n1;
      const rel = Rules.toAbs(p, a);
      for (let k = 0; k < Math.min(n, 5); k++) {
        const { x, y } = locXY(p, rel, k);
        checker(Lr, Lr.checkers, p, x, y, { count: k === 4 && n > 5 ? n : 0 });
      }
    }
    for (const p of [0, 1]) {
      const nb = pos[p][Rules.BAR];
      for (let k = 0; k < Math.min(nb, 4); k++) {
        const { x, y } = locXY(p, Rules.BAR, k);
        checker(Lr, Lr.checkers, p, x, y, { count: k === 3 && nb > 4 ? nb : 0 });
      }
      for (let k = 0; k < pos[p][Rules.OFF]; k++) {
        const { x, y } = locXY(p, Rules.OFF, k);
        slab(Lr, Lr.checkers, p, x, y);
      }
    }
  }

  function renderCube(Lr, s, extra = {}) {
    Lr.cube.replaceChildren();
    if (!s.rules.cube) return;
    const owner = s.cube.owner;
    const y = owner === -1 ? MID : owner === 0 ? BOT - 0.52 : TOP + 0.52;
    const q = Lr.T(BAR_X, y);
    const g = el('g', { transform: `translate(${f3(q.x)} ${f3(q.y)})`, class: 'cube' }, Lr.cube);
    el('rect', { x: -0.4, y: -0.4, width: 0.8, height: 0.8, rx: 0.12, fill: '#fbf3df', stroke: extra.offer ? '#ffbf3c' : '#7a6440', 'stroke-width': extra.offer ? 0.08 : 0.03, filter: `url(#${Lr.id}-sh)` }, g);
    const t = el('text', { y: 0.12, 'text-anchor': 'middle', 'font-size': 0.36, 'font-weight': 800, fill: '#3a2a14', 'font-family': 'Georgia, serif' }, g);
    t.textContent = extra.offer ? s.cube.value * 2 : owner === -1 ? 64 : s.cube.value;
    if (extra.offer && !REDUCED) el('animateTransform', { attributeName: 'transform', type: 'scale', values: '1;1.18;1', dur: '0.9s', repeatCount: 'indefinite', additive: 'sum' }, g);
  }

  function diceSpots(owner, n) {
    const cx = owner === 0 ? 10.35 : 3.35;
    const gap = n > 2 ? 0.74 : 0.95;
    return Array.from({ length: n }, (_, i) => ({ x: cx + (i - (n - 1) / 2) * gap, y: MID }));
  }

  function renderDice(Lr, s) {
    Lr.dice.replaceChildren();
    if (s.phase === 'opening' && s.opening) {
      die(Lr, Lr.dice, 0, 10.35, MID, s.opening[0]);
      die(Lr, Lr.dice, 1, 3.35, MID, s.opening[1]);
      return;
    }
    if (s.phase !== 'move' || !s.dice.length) return;
    const p = s.turn;
    const [a, b] = s.dice;
    if (a === b) {
      const used = 4 - s.left.length;
      diceSpots(p, 4).forEach((pt, i) => die(Lr, Lr.dice, p, pt.x, pt.y, a, { size: 0.62, dim: i < used }));
    } else {
      const order = diceOrder(s);
      diceSpots(p, 2).forEach((pt, i) => die(Lr, Lr.dice, p, pt.x, pt.y, order[i], { dim: !s.left.includes(order[i]) }));
    }
  }

  function viewer() {
    if (!S) return 0;
    const s = S.state;
    const cur = s.phase === 'offer' ? 1 - s.offeredBy : s.turn;
    if (cur >= 0 && SETUP_seat(cur) === 'human') return cur;
    const h = S.seats.indexOf('human');
    return h >= 0 ? h : 0;
  }
  const SETUP_seat = (p) => (S ? S.seats[p] : SETUP.seats[p]);

  function renderLabels(Lr, v) {
    Lr.labels.replaceChildren();
    for (let a = 1; a <= 24; a++) {
      const q = Lr.T(pointX(a), isTop(a) ? TOP - 0.13 : BOT + 0.21);
      const P = Lr.orient === 'portrait';
      const t = el('text', { x: f3(P ? (isTop(a) ? TOP - 0.17 : BOT + 0.17) : q.x), y: f3(P ? pointX(a) + 0.08 : q.y) }, Lr.labels);
      t.textContent = Rules.toAbs(v, a);
    }
  }

  // ---------- game state ----------
  let S = null;
  let gen = 0;
  const alive = (g) => S && g === gen && S.gen === g;
  const isCpu = (p) => S.seats[p] === 'computer';
  const nameOf = (p) => NAMES[p];

  function diceOrder(s) {
    const [a, b] = s.dice;
    const hi = Math.max(a, b), lo = Math.min(a, b);
    return S && S.swap ? [lo, hi] : [hi, lo];
  }

  function interactive() {
    return S && !S.busy && S.mode === 'move' && S.state.phase === 'move' && !isCpu(S.state.turn);
  }

  function legalNow() {
    return interactive() ? Rules.legalMoves(S.state) : [];
  }

  /** Every place the checker on `from` can reach this turn, with the moves that get it there. */
  function computeDests(state, from) {
    const res = new Map();
    const order = diceOrder(state);
    const rank = (m) => (m.to === Rules.OFF ? m.die : order.indexOf(m.die));
    const walk = (st, at, path) => {
      const legal = Rules.legalMoves(st).filter((m) => m.from === at).sort((x, y) => rank(x) - rank(y));
      for (const m of legal) {
        const p2 = path.concat([m]);
        const prev = res.get(m.to);
        if (!prev || prev.length > p2.length) res.set(m.to, p2);
        if (m.to !== Rules.OFF && st.left.length > 1) walk(Rules.move(st, m), m.to, p2);
      }
    };
    walk(state, from, []);
    return res;
  }

  function render() {
    if (!S) return;
    const s = S.state;
    renderLabels(L, viewer());
    renderCheckers(L, S.shownPos || s.pos);
    renderCube(L, s, { offer: s.phase === 'offer' });
    renderDice(L, s);
    renderMarks();
    renderHits();
  }

  function topIndex(pos, p, rel) {
    return Math.max(0, pos[p][rel] - 1);
  }

  function renderMarks() {
    L.marks.replaceChildren();
    L.over.replaceChildren();
    const s = S.state;
    const p = s.turn;
    const legal = legalNow();
    const glow = (x, y, attrs) => {
      const q = L.T(x, y);
      return el('circle', { cx: f3(q.x), cy: f3(q.y), r: CR + 0.06, fill: 'none', ...attrs }, L.over);
    };
    if (legal.length && !S.drag?.moved) {
      for (const from of new Set(legal.map((m) => m.from))) {
        const { x, y } = locXY(p, from, topIndex(s.pos, p, from));
        const sel = S.sel === from;
        const c = glow(x, y, { stroke: '#ffbf3c', 'stroke-width': sel ? 0.12 : 0.07, 'stroke-dasharray': sel ? 'none' : '0.16 0.09' });
        if (!sel && !REDUCED) el('animate', { attributeName: 'stroke-dashoffset', values: '0;0.5', dur: '1.2s', repeatCount: 'indefinite' }, c);
      }
    }
    if (S.sel != null && S.dests) {
      for (const [to, path] of S.dests) {
        const multi = path.length > 1;
        const hit = path.some((m) => m.hit);
        if (to === Rules.OFF) {
          const y0 = p === 0 ? MID + 0.08 : TOP;
          const r = L.R(13.6, y0, 1.4, MID - TOP - 0.08);
          el('rect', { ...r, rx: 0.12, fill: '#ffbf3c', 'fill-opacity': 0.22, stroke: '#ffbf3c', 'stroke-width': 0.07, 'stroke-dasharray': multi ? '0.16 0.09' : 'none' }, L.marks);
          const q = L.T(TRAY_X, p === 0 ? BOT - 4.6 : TOP + 4.6);
          const t = el('text', { x: f3(q.x), y: f3(q.y + 0.1), 'text-anchor': 'middle', 'font-size': 0.3, 'font-weight': 800, fill: '#ffbf3c' }, L.over);
          t.textContent = multi ? `OFF ${path.map((m) => m.die).join('+')}` : 'OFF';
          continue;
        }
        const k = hit && path[path.length - 1].hit ? 0 : s.pos[p][to];
        const { x, y } = locXY(p, to, k);
        const q = L.T(x, y);
        el('circle', { cx: f3(q.x), cy: f3(q.y), r: CR * 0.82, fill: '#ffbf3c', 'fill-opacity': multi ? 0.18 : 0.4, stroke: '#ffbf3c', 'stroke-width': 0.07, 'stroke-dasharray': multi ? '0.14 0.08' : 'none' }, L.over);
        const t = el('text', { x: f3(q.x), y: f3(q.y + 0.1), 'text-anchor': 'middle', 'font-size': 0.27, 'font-weight': 800, fill: '#3a2a14', stroke: '#fff7e2', 'stroke-width': 0.05, 'paint-order': 'stroke' }, L.over);
        t.textContent = (multi ? path.map((m) => m.die).join('+') : String(path[0].die)) + (path[path.length - 1].hit ? '*' : '');
      }
    }
    if (S.hint) drawHint(S.hint);
  }

  function drawHint(moves) {
    const p = S.state.turn;
    let pos = S.state.pos;
    for (const m of moves) {
      const a = locXY(p, m.from, topIndex(pos, p, m.from));
      const after = Rules.applyMove(pos, p, m);
      const b = m.to === Rules.OFF ? locXY(p, 0, pos[p][0]) : locXY(p, m.to, topIndex(after, p, m.to));
      const qa = L.T(a.x, a.y), qb = L.T(b.x, b.y);
      const mx = (qa.x + qb.x) / 2, my = (qa.y + qb.y) / 2;
      const dx = qb.x - qa.x, dy = qb.y - qa.y;
      const len = Math.hypot(dx, dy) || 1;
      const cx = mx - (dy / len) * 0.8, cy = my + (dx / len) * 0.8;
      el('path', { d: `M${f3(qa.x)} ${f3(qa.y)}Q${f3(cx)} ${f3(cy)} ${f3(qb.x)} ${f3(qb.y)}`, fill: 'none', stroke: '#ffbf3c', 'stroke-width': 0.09, 'stroke-linecap': 'round', 'stroke-dasharray': '0.05 0.16', opacity: 0.95 }, L.over);
      el('circle', { cx: f3(qb.x), cy: f3(qb.y), r: 0.16, fill: '#ffbf3c' }, L.over);
      pos = after;
    }
  }

  function renderHits() {
    L.hits.replaceChildren();
    const s = S.state;
    const legal = legalNow();
    const p = s.turn;
    const srcs = new Set(legal.map((m) => m.from));
    const dsts = S.sel != null && S.dests ? S.dests : new Map();
    const add = (rect, rel, label) => {
      const src = srcs.has(rel);
      const dst = dsts.has(rel);
      const r = el('rect', { ...rect, class: `hit${src ? ' src' : ''}${dst ? ' dst' : ''}`, 'data-rel': rel, role: 'button', tabindex: src || dst ? 0 : -1, 'aria-label': label + (dst ? ', move here' : src ? (S.sel === rel ? ', selected' : ', can move') : '') }, L.hits);
      return r;
    };
    if (interactive()) {
      const order = [];
      // tab order follows the player's own point numbers, bar first
      order.push(Rules.BAR);
      for (let r = 24; r >= 1; r--) order.push(r);
      order.push(Rules.OFF);
      for (const rel of order) {
        if (rel === Rules.BAR) {
          add(L.R(6.35, p === 0 ? 0 : MID, 1, MID), rel, `Bar, ${s.pos[p][25]} of your checkers`);
        } else if (rel === Rules.OFF) {
          add(L.R(13.6, p === 0 ? MID : 0, 1.75, MID), rel, `Bear off tray, ${s.pos[p][0]} off`);
        } else {
          const a = Rules.toAbs(p, rel);
          const mine = s.pos[p][rel];
          const theirs = s.pos[1 - p][25 - rel];
          const desc = mine ? `${mine} of yours` : theirs ? `${theirs} of ${nameOf(1 - p)}` : 'empty';
          add(L.R(pointX(a) - 0.5, isTop(a) ? TOP : MID, 1, MID - TOP), rel, `Point ${rel}, ${desc}`);
        }
      }
    }
  }

  // ---------- side panel ----------
  function miniChecker(p, cls = 'mini') {
    return `<svg class="${cls}" viewBox="-1 -1 2 2" aria-hidden="true"><circle r=".96" fill="${p ? '#0b0d0e' : '#a8936a'}"/><circle r=".84" fill="${p ? '#3a4046' : '#f6eedb'}"/>${p ? '<path d="M0 -.44L.44 0 0 .44-.44 0Z" fill="#c6ab72"/>' : '<circle r=".4" fill="none" stroke="#b0915c" stroke-width=".13"/>'}</svg>`;
  }

  function renderPlayers() {
    if (!S) return;
    const s = S.state;
    const len = S.match.length;
    const cur = s.phase === 'offer' ? 1 - s.offeredBy : s.turn;
    $('#players').innerHTML = [0, 1].map((p) => {
      const who = isCpu(p) ? `Computer · ${LEVEL_LABEL[S.level]}` : S.seats.every((x) => x === 'human') ? 'Human' : 'You';
      const bar = s.pos[p][25] ? `<span>Bar <strong>${s.pos[p][25]}</strong></span>` : '';
      const cube = s.rules.cube && s.cube.owner === p ? `<span>Cube <strong>${s.cube.value}</strong></span>` : '';
      return `<div class="player${cur === p && s.phase !== 'over' ? ' on' : ''}" aria-label="${nameOf(p)}, ${who}">
        ${miniChecker(p)}
        <b>${nameOf(p)} <small class="who">${who}</small></b>
        <span class="score">${S.match.score[p]}<small>${len ? `of ${len}` : 'points'}</small></span>
        <span class="stats"><span>Pips <strong>${Rules.pips(s.pos, p)}</strong></span><span class="offc">Off <strong>${s.pos[p][0]}</strong>/15</span>${bar}${cube}</span>
      </div>`;
    }).join('') + `<div class="match-line">${len ? (len === 1 ? 'Single game' : `Match to ${len}`) : 'Money play'} · game ${S.match.games + (s.phase === 'over' ? 0 : 1)}${S.match.crawfordGame ? ' · <span class="badge">Crawford game</span>' : ''}${s.rules.cube && s.cube.value > 1 ? ` · cube ${s.cube.value}` : ''}</div>`;
  }

  function setTray(mode, title, sub = '', note = false) {
    S.mode = mode;
    $('#tray-title').textContent = title;
    const subEl = $('#tray-sub');
    subEl.textContent = sub;
    subEl.style.color = note ? 'var(--ink)' : '';
    const p = S.state.phase === 'offer' ? 1 - S.state.offeredBy : S.state.turn;
    if (p >= 0) {
      $('#pill-chk').innerHTML = miniChecker(p).replace(/^<svg[^>]*>|<\/svg>$/g, '');
      $('#pill-text').textContent = title;
    } else {
      $('#pill-chk').innerHTML = '';
      $('#pill-text').textContent = title;
    }
    renderActions();
  }

  function renderActions() {
    const s = S.state;
    const box = $('#actions');
    const b = (act, label, key, cls = 'btn', disabled = false, title = '') => `<button type="button" class="${cls}" data-act="${act}"${disabled ? ' disabled' : ''}${title ? ` title="${title.replace(/"/g, '&quot;')}"` : ''}>${label}${key ? `<kbd>${key}</kbd>` : ''}</button>`;
    let html = '';
    if (S.mode === 'opening') html = b('roll', 'Roll to start', 'Space', 'cta');
    else if (S.mode === 'roll') {
      html = b('roll', 'Roll dice', 'Space', 'cta');
      if (s.rules.cube) {
        const why = Rules.whyNoDouble(s);
        html += b('double', `Double to ${s.cube.value * 2}`, 'D', 'btn', !!why, why);
      }
    } else if (S.mode === 'offer') {
      html = b('take', `Take at ${s.cube.value * 2}`, 'T', 'cta') + b('pass', `Pass (lose ${s.cube.value})`, 'P');
    } else if (S.mode === 'move') {
      const done = Rules.turnComplete(s);
      const twoDice = s.dice[0] !== s.dice[1] && s.left.length === 2;
      html = b('undo', 'Undo', 'U', 'btn', !S.undo.length || S.busy) + b('swap', 'Swap dice', 'S', 'btn', !twoDice || S.busy) + b('hint', 'Hint', 'H', 'btn', done || S.busy) + b('done', 'Done', 'Enter', 'cta', !done || S.busy);
    }
    box.innerHTML = html;
  }

  function refresh() {
    render();
    renderPlayers();
    renderActions();
  }

  function logLine(p, text, notation = '', big = false) {
    const li = document.createElement('li');
    if (big) li.className = 'big';
    li.innerHTML = `${p >= 0 ? miniChecker(p, '') : '<span></span>'}<span>${text}${notation ? ` <em>${notation}</em>` : ''}</span>`;
    $('#log').prepend(li);
    while ($('#log').children.length > 120) $('#log').lastChild.remove();
  }

  const live = (msg) => { $('#live').textContent = ''; setTimeout(() => { $('#live').textContent = msg; }, 30); };
  let toastT = 0;
  function toast(msg, ms = 1400) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), ms);
    live(msg);
  }
  function explain(msg) {
    if (!msg) return;
    sfx.err();
    buzz(30);
    $('#tray-sub').textContent = msg;
    $('#tray-sub').style.color = 'var(--ink)';
    live(msg);
  }

  // ---------- animation ----------
  function tween(ms, f) {
    return new Promise((res) => {
      if (ms <= 0) { f(1); res(); return; }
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
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

  async function fly(p, a, b, ms) {
    const g = checker(L, L.fx, p, a.x, a.y);
    await tween(REDUCED ? 0 : ms, (t) => {
      const e = ease(t);
      moveTo(L, g, a.x + (b.x - a.x) * e, a.y + (b.y - a.y) * e, 1 + Math.sin(Math.PI * t) * 0.18);
    });
    g.remove();
  }

  /** Animate one checker move from `before` to `after`. */
  async function animateMove(before, after, m, pace, startAt) {
    const p = before.turn;
    const o = 1 - p;
    const posA = Rules.clonePos(before.pos);
    posA[p][m.from]--;
    S.shownPos = posA;
    renderCheckers(L, posA);
    L.over.replaceChildren();
    const a = startAt || locXY(p, m.from, before.pos[p][m.from] - 1);
    const b = locXY(p, m.to, m.hit ? 0 : posA[p][m.to]);
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    await fly(p, a, b, (170 + dist * 38) * pace);
    if (m.to === Rules.OFF) sfx.off(); else sfx.place();
    if (m.hit) {
      const posB = Rules.clonePos(after.pos);
      posB[o][Rules.BAR]--;
      S.shownPos = posB;
      renderCheckers(L, posB);
      sfx.hit();
      buzz(25);
      const c = locXY(o, Rules.BAR, posB[o][Rules.BAR]);
      await fly(o, b, c, 420 * pace);
    }
    S.shownPos = null;
    renderCheckers(L, after.pos);
  }

  async function rollAnim(owner, vals, pace, g, opening = false) {
    sfx.roll();
    const frames = REDUCED ? 1 : Math.max(4, Math.round(9 * Math.min(1.2, pace)));
    for (let i = 0; i < frames; i++) {
      L.dice.replaceChildren();
      if (opening) {
        die(L, L.dice, 0, 10.35 + (Math.random() - 0.5) * 0.5, MID + (Math.random() - 0.5) * 0.4, 1 + Math.floor(Math.random() * 6), { rot: (Math.random() - 0.5) * 70 });
        die(L, L.dice, 1, 3.35 + (Math.random() - 0.5) * 0.5, MID + (Math.random() - 0.5) * 0.4, 1 + Math.floor(Math.random() * 6), { rot: (Math.random() - 0.5) * 70 });
      } else {
        diceSpots(owner, 2).forEach((pt) => die(L, L.dice, owner, pt.x + (Math.random() - 0.5) * 0.6, pt.y + (Math.random() - 0.5) * 0.5, 1 + Math.floor(Math.random() * 6), { rot: (Math.random() - 0.5) * 80 }));
      }
      await sleep(65);
      if (!alive(g)) return;
    }
    sfx.land();
    buzz(10);
  }

  // ---------- the turn loop ----------
  let waiter = null;
  function wait(types) {
    return new Promise((resolve) => { waiter = { types, resolve, gen }; });
  }
  function act(type) {
    if (!waiter || waiter.gen !== gen || !waiter.types.includes(type)) return false;
    const w = waiter;
    waiter = null;
    w.resolve(type);
    return true;
  }

  function startMatch() {
    const match = Rules.newMatch(SETUP.length);
    startGame(match);
  }

  function startGame(match) {
    gen++;
    waiter = null;
    S = {
      gen, seats: SETUP.seats.slice(), level: SETUP.level,
      match, state: Rules.newGame(match, gameRules()),
      undo: [], sel: null, dests: null, hint: null, busy: false, swap: false, mode: 'wait', shownPos: null, drag: null,
    };
    showScreen('game');
    closeResult();
    stopConfetti();
    $('#log').replaceChildren();
    L.fx.replaceChildren();
    const len = match.length;
    logLine(-1, `${len ? (len === 1 ? 'Single game' : `Match to ${len}, game ${match.games + 1}`) : `Money play, game ${match.games + 1}`}. Score ${match.score[0]}–${match.score[1]}.`, '', true);
    if (match.crawfordGame) {
      logLine(-1, 'Crawford game: the cube is out of play.', '', true);
      setTimeout(() => alive(gen) && toast('Crawford game: no doubling'), 300);
    }
    refresh();
    if (document.activeElement && document.activeElement !== document.body && !document.activeElement.closest('#screen-game .topbar')) document.activeElement.blur();
    loop(gen);
  }

  function gameRules() {
    const r = { ...SETUP.rules };
    if (SETUP.length !== 0) r.jacoby = false;
    return r;
  }

  async function loop(g) {
    while (alive(g)) {
      const s = S.state;
      if (s.phase === 'opening') await openingStep(g);
      else if (s.phase === 'over') { await gameOver(g); return; }
      else {
        const p = s.phase === 'offer' ? 1 - s.offeredBy : s.turn;
        if (isCpu(p)) await cpuStep(g);
        else await humanStep(g);
      }
    }
  }

  async function openingStep(g) {
    const s = S.state;
    if (S.seats.includes('human')) {
      setTray('opening', 'Opening roll', s.opening ? 'Tie — roll again. Each player rolls one die; the higher die moves first with both dice.' : 'Each player rolls one die. The higher die moves first and plays both dice.');
      refresh();
      await wait(['roll']);
    } else {
      setTray('wait', 'Opening roll', 'Each side rolls one die.');
      await sleep(700 * cpuPace());
    }
    if (!alive(g)) return;
    setTray('wait', 'Rolling…', '');
    const a = Rules.rollDie(Math.random);
    const b = Rules.rollDie(Math.random);
    await rollAnim(0, [a, b], cpuPace(), g, true);
    if (!alive(g)) return;
    const next = Rules.rollOpening(S.state, a, b);
    if (a === b) {
      S.state = next;
      render();
      logLine(-1, `Opening roll: both rolled ${a}. Roll again.`);
      toast(`Both rolled ${a} — roll again`);
      await sleep(1100 * cpuPace());
      return;
    }
    S.state = { ...next, phase: 'opening' };
    render();
    const w = a > b ? 0 : 1;
    logLine(w, `Opening roll: Ivory ${a}, Ebony ${b}. ${nameOf(w)} starts.`, '', true);
    toast(`${nameOf(w)} starts with ${Math.max(a, b)}-${Math.min(a, b)}`);
    await sleep(1150 * cpuPace());
    if (!alive(g)) return;
    S.state = next;
    S.undo = [];
    refresh();
  }

  async function doRoll(g, pace) {
    const p = S.state.turn;
    const d1 = Rules.rollDie(Math.random);
    const d2 = Rules.rollDie(Math.random);
    setTray('wait', `${nameOf(p)} rolls…`, '');
    await rollAnim(p, [d1, d2], pace, g);
    if (!alive(g)) return;
    S.state = Rules.roll(S.state, d1, d2);
    S.undo = [];
    S.swap = false;
    if (d1 === d2) toast(`Double ${d1}s — four moves`, 1100);
    refresh();
  }

  function finishTurn() {
    const s = S.state;
    const dice = `${s.dice[0]}-${s.dice[1]}`;
    const text = s.moved.length ? Rules.formatTurn(s.moved) : 'cannot move';
    logLine(s.turn, `${nameOf(s.turn)} ${dice}:`, text);
    live(`${nameOf(s.turn)} rolled ${dice} and played ${text}.`);
    S.state = Rules.confirm(s);
    S.undo = [];
    S.sel = null;
    S.dests = null;
    S.hint = null;
  }

  async function passNoMove(g, pace) {
    const s = S.state;
    const msg = Rules.explainNoMove(s);
    setTray('wait', `${nameOf(s.turn)} cannot move`, msg, true);
    toast('No legal move', 1500);
    refresh();
    await sleep(Math.max(1600, 2200 * pace));
    if (!alive(g)) return;
    finishTurn();
    refresh();
  }

  async function humanStep(g) {
    const s = S.state;
    const p = s.turn;
    if (s.phase === 'roll') {
      const sub = s.rules.cube && Rules.canDouble(s) ? `Roll, or offer to double the stakes to ${s.cube.value * 2} first.` : 'Roll the dice to start your turn.';
      setTray('roll', `${nameOf(p)} to roll`, sub);
      refresh();
      const a = await wait(['roll', 'double']);
      if (!alive(g)) return;
      if (a === 'roll') await doRoll(g, 1);
      else offer();
      return;
    }
    if (s.phase === 'offer') {
      const r = 1 - s.offeredBy;
      setTray('offer', `${nameOf(r)}: take or pass?`, `${nameOf(s.offeredBy)} offers the cube at ${s.cube.value * 2}. Take and play on for ${s.cube.value * 2}, or pass and lose ${s.cube.value}.`);
      refresh();
      const a = await wait(['take', 'pass']);
      if (!alive(g)) return;
      answer(a === 'take');
      return;
    }
    if (s.phase === 'move') {
      if (!Rules.legalMoves(s).length) { await passNoMove(g, 1); return; }
      if (s.rules.autoBearOff && Rules.isRace(s.pos) && Rules.allHome(s.pos[p])) {
        setTray('wait', `${nameOf(p)} bears off`, 'Automatic bear-off in a pure race.');
        refresh();
        await sleep(450);
        await playMoves(g, AI.chooseTurn(S.state, 'medium'), 0.8);
        if (!alive(g) || S.state.phase === 'over') return;
        await sleep(350);
        if (!alive(g)) return;
        finishTurn();
        refresh();
        return;
      }
      promptMove();
      const a = await wait(['done', 'over']);
      if (!alive(g)) return;
      if (a === 'done') {
        finishTurn();
        refresh();
      }
    }
  }

  function promptMove() {
    const s = S.state;
    const dice = s.dice[0] === s.dice[1] ? `double ${s.dice[0]}s` : `${s.dice[0]}-${s.dice[1]}`;
    if (Rules.turnComplete(s)) {
      setTray('move', `${nameOf(s.turn)}: turn complete`, `Played ${Rules.formatTurn(s.moved)}. Press Done to pass the dice, or Undo to change it.`);
    } else {
      const left = s.left.length;
      const bar = s.pos[s.turn][25] ? ' Enter from the bar first.' : '';
      setTray('move', `${nameOf(s.turn)} to move (${dice})`, `${left} ${left === 1 ? 'die' : 'dice'} to play. Tap or drag a highlighted checker.${bar}`);
    }
    refresh();
  }

  function offer() {
    const s = S.state;
    S.state = Rules.offerDouble(s);
    sfx.cube();
    logLine(s.turn, `${nameOf(s.turn)} doubles to ${s.cube.value * 2}.`, '', true);
    toast(`${nameOf(s.turn)} doubles to ${s.cube.value * 2}`);
    refresh();
  }

  function answer(take) {
    const s = S.state;
    const r = 1 - s.offeredBy;
    if (take) {
      S.state = Rules.takeDouble(s);
      sfx.cube();
      logLine(r, `${nameOf(r)} takes. Cube at ${S.state.cube.value}.`, '', true);
      toast(`${nameOf(r)} takes`);
    } else {
      S.state = Rules.passDouble(s);
      logLine(r, `${nameOf(r)} passes.`, '', true);
      toast(`${nameOf(r)} passes`);
    }
    refresh();
  }

  async function playMoves(g, moves, pace) {
    for (const m of moves) {
      const before = S.state;
      const after = Rules.move(before, m);
      const played = after.phase === 'over' ? m : after.moved[after.moved.length - 1];
      await animateMove(before, after, { ...m, hit: played.hit, to: played.to }, pace);
      if (!alive(g)) return;
      S.state = after;
      refresh();
      if (after.phase === 'over') return;
      await sleep(140 * pace);
      if (!alive(g)) return;
    }
  }

  async function cpuStep(g) {
    const s = S.state;
    const pace = cpuPace();
    const p = s.phase === 'offer' ? 1 - s.offeredBy : s.turn;
    setTray('wait', `${nameOf(p)} is thinking…`, `Computer · ${LEVEL_LABEL[S.level]}`);
    refresh();
    await sleep(450 * pace);
    if (!alive(g)) return;
    if (s.phase === 'roll') {
      if (s.rules.cube && Rules.canDouble(s) && AI.shouldDouble(s, S.level)) { offer(); await sleep(600 * pace); return; }
      await doRoll(g, pace);
      return;
    }
    if (s.phase === 'offer') {
      await sleep(500 * pace);
      if (!alive(g)) return;
      answer(AI.shouldTake(s, S.level));
      await sleep(700 * pace);
      return;
    }
    if (s.phase === 'move') {
      if (!Rules.legalMoves(s).length) { await passNoMove(g, pace); return; }
      const it = AI.plan(s, S.level, { budget: 1500 * Math.max(0.6, Math.min(1, pace)) });
      let r = it.next();
      let t0 = performance.now();
      while (!r.done) {
        if (performance.now() - t0 > 14) {
          await sleep(0);
          if (!alive(g)) return;
          t0 = performance.now();
        }
        r = it.next();
      }
      await playMoves(g, r.value, pace);
      if (!alive(g) || S.state.phase === 'over') return;
      await sleep(300 * pace);
      if (!alive(g)) return;
      finishTurn();
      refresh();
    }
  }

  async function gameOver(g) {
    const s = S.state;
    const r = s.result;
    S.match = Rules.scoreMatch(S.match, r, s.rules);
    setTray('wait', `${nameOf(r.winner)} wins`, Rules.describeResult(r));
    refresh();
    logLine(r.winner, Rules.describeResult(r), '', true);
    const big = { gammon: 'Gammon!', backgammon: 'Backgammon!' }[r.kind];
    toast(big ? `${big} ${r.points} points` : `${nameOf(r.winner)} wins ${r.points} point${r.points > 1 ? 's' : ''}`, 1600);
    sfx.win();
    await sleep(REDUCED ? 300 : 1300);
    if (!alive(g)) return;
    showResult(r);
  }

  function showResult(r) {
    const m = S.match;
    const len = m.length;
    const matchOver = len > 0 && m.over;
    $('#result-title').textContent = matchOver ? (len === 1 ? `${nameOf(r.winner)} wins` : `${nameOf(r.winner)} wins the match`) : `${nameOf(r.winner)} wins the game`;
    const extra = len > 1 && !matchOver && m.crawfordGame ? ' The next game is the Crawford game: no doubling.' : '';
    $('#result-text').textContent = Rules.describeResult(r) + extra;
    $('#result-score').innerHTML = [0, 1].map((p) => `<div>${miniChecker(p)}<span>${nameOf(p)}</span><strong>${m.score[p]}</strong></div>`).join('<span>–</span>');
    $('#btn-again').textContent = matchOver ? 'Play again' : 'Next game';
    $('#result').classList.add('open');
    setTimeout(() => $('#btn-again').focus(), 50);
    confetti();
  }
  function closeResult() { $('#result').classList.remove('open'); }

  // ---------- human input ----------
  function select(rel) {
    S.sel = rel;
    S.dests = computeDests(S.state, rel);
    S.hint = null;
    sfx.select();
    const opts = [...S.dests.keys()].map((t) => (t === 0 ? 'off' : t)).join(', ');
    live(`${rel === 25 ? 'Bar checker' : 'Point ' + rel} selected. Can move to ${opts}.`);
    render();
  }
  function deselect() {
    S.sel = null;
    S.dests = null;
    render();
  }
  function preferredMove(from) {
    const legal = Rules.legalMoves(S.state).filter((m) => m.from === from);
    const order = diceOrder(S.state);
    for (const d of order) {
      const m = legal.find((x) => x.die === d);
      if (m) return m;
    }
    return legal[0];
  }

  function tap(rel) {
    if (!interactive()) return;
    const s = S.state;
    const legal = Rules.legalMoves(s);
    const srcs = new Set(legal.map((m) => m.from));
    if (S.sel != null) {
      if (S.dests.has(rel)) return doPath(S.dests.get(rel));
      if (rel === S.sel) { const m = preferredMove(rel); if (m) return doPath([m]); }
      if (srcs.has(rel)) return select(rel);
      const why = Rules.whyNot(s, S.sel, rel);
      deselect();
      explain(why || 'That checker cannot go there.');
      return;
    }
    if (srcs.has(rel)) return select(rel);
    if (srcs.size === 1) {
      const d = computeDests(s, [...srcs][0]);
      if (d.has(rel)) return doPath(d.get(rel));
    }
    if (rel === Rules.OFF) return explain(Rules.allHome(s.pos[s.turn]) ? 'Pick a checker first, then the tray.' : 'You can only bear off once all your checkers are in your home board.');
    if (!s.pos[s.turn][rel]) return explain(srcs.has(Rules.BAR) ? 'You have a checker on the bar. Tap the bar first.' : 'Pick one of your highlighted checkers first.');
    explain(Rules.whyNot(s, rel) || 'That checker cannot move.');
  }

  async function doPath(path, startAt) {
    if (S.busy || !path || !path.length) return;
    const g = gen;
    S.busy = true;
    S.sel = null;
    S.dests = null;
    S.hint = null;
    renderActions();
    for (const m of path) {
      const before = S.state;
      let after;
      try { after = Rules.move(before, m); } catch (e) { explain(e.message); break; }
      S.undo.push(before);
      await animateMove(before, after, after.phase === 'over' ? m : after.moved[after.moved.length - 1], REDUCED ? 0.3 : 0.85, startAt);
      startAt = null;
      if (!alive(g)) return;
      S.state = after;
      render();
      if (after.phase === 'over') break;
    }
    S.busy = false;
    if (S.state.phase === 'over') { act('over'); return; }
    promptMove();
    if (S.keyboard) { S.keyboard = false; restoreFocus(null); }
  }

  /** After a keyboard action the hit areas are redrawn: put focus back somewhere useful. */
  function restoreFocus(rel) {
    requestAnimationFrame(() => {
      if (!S) return;
      const pick = (sel) => { const e = L.hits.querySelector(sel); return e && e.getAttribute('tabindex') === '0' ? e : null; };
      const next = (rel != null && pick(`.hit[data-rel="${rel}"]`)) || pick('.hit.dst') || pick('.hit.src');
      if (next) next.focus();
      else { const btn = document.querySelector('#actions button.cta:not(:disabled)') || document.querySelector('#actions button:not(:disabled)'); if (btn) btn.focus(); }
    });
  }

  function undo() {
    if (!interactive() || !S.undo.length) return;
    S.state = S.undo.pop();
    S.sel = null;
    S.dests = null;
    S.hint = null;
    sfx.select();
    promptMove();
  }
  function swapDice() {
    if (!interactive()) return;
    const s = S.state;
    if (s.dice[0] === s.dice[1] || s.left.length !== 2) return;
    S.swap = !S.swap;
    if (S.sel != null) S.dests = computeDests(s, S.sel);
    const o = diceOrder(s);
    live(`Dice order: ${o[0]} first, then ${o[1]}.`);
    sfx.select();
    refresh();
  }
  function hint() {
    if (!interactive() || Rules.turnComplete(S.state)) return;
    const moves = AI.chooseTurn(S.state, 'medium');
    S.sel = null;
    S.dests = null;
    S.hint = moves;
    $('#tray-sub').innerHTML = `Suggested: <span class="hint-text">${Rules.formatTurn(moves)}</span>`;
    live(`Hint: ${Rules.formatTurn(moves)}`);
    render();
  }

  function handleAction(a) {
    if (!S) return;
    if (a === 'undo') return undo();
    if (a === 'swap') return swapDice();
    if (a === 'hint') return hint();
    if (a === 'done') {
      if (interactive() && Rules.turnComplete(S.state)) act('done');
      return;
    }
    if (a === 'double') {
      const why = Rules.whyNoDouble(S.state);
      if (why) return explain(why);
    }
    act(a);
  }
  $('#actions').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (btn && !btn.disabled) handleAction(btn.dataset.act);
  });

  function svgPoint(e) {
    const svg = $('#board');
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const q = pt.matrixTransform(svg.getScreenCTM().inverse());
    return L.orient === 'portrait' ? { x: q.y, y: q.x } : { x: q.x, y: q.y };
  }
  /** Which of the current player's places is under a landscape point. */
  function relAtXY({ x, y }) {
    if (x < 0 || y < 0 || x > W || y > H) return null;
    const p = S.state.turn;
    if (x >= 13.5) return Rules.OFF;
    if (x >= 6.35 && x <= 7.35) return Rules.BAR;
    let col;
    let abs;
    const top = y < MID;
    if (x < 6.35) { col = Math.max(0, Math.min(5, Math.floor(x - 0.35))); abs = top ? 13 + col : 12 - col; }
    else { col = Math.max(0, Math.min(5, Math.floor(x - 7.35))); abs = top ? 19 + col : 6 - col; }
    return Rules.toAbs(p, abs);
  }

  const board = $('#board');
  board.addEventListener('pointerdown', (e) => {
    if (!interactive() || e.button > 0) return;
    S.keyboard = false;
    const xy = svgPoint(e);
    const rel = relAtXY(xy);
    if (rel == null) return;
    const srcs = new Set(Rules.legalMoves(S.state).map((m) => m.from));
    S.drag = { rel, x0: e.clientX, y0: e.clientY, id: e.pointerId, moved: false, canDrag: srcs.has(rel) && !(S.sel != null && S.dests && S.dests.has(rel)) };
    try { board.setPointerCapture(e.pointerId); } catch { /* fine */ }
    e.preventDefault();
  });
  board.addEventListener('pointermove', (e) => {
    const d = S && S.drag;
    if (!d || d.id !== e.pointerId || !d.canDrag) return;
    const xy = svgPoint(e);
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 8) return;
      d.moved = true;
      S.sel = d.rel;
      S.dests = computeDests(S.state, d.rel);
      S.hint = null;
      const p = S.state.turn;
      const pos = Rules.clonePos(S.state.pos);
      pos[p][d.rel]--;
      render();
      renderCheckers(L, pos);
      d.ghost = checker(L, L.fx, p, xy.x, xy.y);
    }
    d.at = xy;
    moveTo(L, d.ghost, xy.x, xy.y, 1.12);
  });
  function endDrag(e, cancel) {
    const d = S && S.drag;
    if (!d || d.id !== e.pointerId) return;
    S.drag = null;
    if (d.ghost) d.ghost.remove();
    if (cancel) { render(); return; }
    if (!d.moved) { tap(d.rel); return; }
    const target = relAtXY(svgPoint(e));
    if (target != null && target !== d.rel && S.dests && S.dests.has(target)) { doPath(S.dests.get(target), d.at); return; }
    const from = d.rel;
    render();
    if (target != null && target !== from) explain(Rules.whyNot(S.state, from, target) || 'That checker cannot go there.');
  }
  board.addEventListener('pointerup', (e) => endDrag(e, false));
  board.addEventListener('pointercancel', (e) => endDrag(e, true));
  board.addEventListener('keydown', (e) => {
    const t = e.target.closest && e.target.closest('.hit');
    if (!t) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      const rel = +t.dataset.rel;
      S.keyboard = true;
      tap(rel);
      if (!S.busy) restoreFocus(rel);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (!S || !$('#screen-game').classList.contains('active')) return;
    if (document.querySelector('dialog[open]') || $('#result').classList.contains('open')) return;
    if (e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const onButton = e.target.tagName === 'BUTTON';
    if ((e.ctrlKey && k === 'z') || (!e.ctrlKey && (k === 'u' || k === 'backspace'))) { e.preventDefault(); handleAction('undo'); return; }
    if (e.ctrlKey) return;
    if (k === 'escape') { if (S.sel != null || S.hint) { S.hint = null; deselect(); } return; }
    if ((k === ' ' || k === 'r') && !onButton) {
      if (S.mode === 'opening' || S.mode === 'roll') { e.preventDefault(); handleAction('roll'); }
      return;
    }
    if (k === 'enter' && !onButton) { if (S.mode === 'move') { e.preventDefault(); handleAction('done'); } return; }
    if (k === 'd' && S.mode === 'roll') handleAction('double');
    else if (k === 't' && S.mode === 'offer') handleAction('take');
    else if (k === 'p' && S.mode === 'offer') handleAction('pass');
    else if (k === 's' && S.mode === 'move') handleAction('swap');
    else if (k === 'h' && S.mode === 'move') handleAction('hint');
  });

  // ---------- orientation ----------
  const stage = $('#stage');
  function fitBoard() {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    // pick whichever orientation gives the larger checkers
    const unitP = Math.min(r.width / H, r.height / W);
    const unitL = Math.min(r.width / W, r.height / H);
    const want = unitP > unitL * 1.04 ? 'portrait' : 'landscape';
    if (want === L.orient) return;
    L = drawBoard($('#board'), want);
    $('#board-wrap').style.setProperty('--ar', want === 'portrait' ? (H / W).toFixed(4) : (W / H).toFixed(4));
    if (S) {
      if (S.drag) S.drag = null;
      refresh();
    }
  }
  if (window.ResizeObserver) new ResizeObserver(fitBoard).observe(stage);
  window.addEventListener('resize', fitBoard);

  // ---------- confetti ----------
  let confettiRaf = 0;
  function confetti() {
    if (REDUCED) return;
    const cv = $('#confetti');
    const ctx = cv.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = innerWidth * dpr;
    cv.height = innerHeight * dpr;
    const cols = ['#195c47', '#ffca80', '#c86a4c', '#3b7c6a', '#f6eedb', '#2b2f33'];
    const parts = Array.from({ length: 150 }, () => ({ x: Math.random() * cv.width, y: -Math.random() * cv.height * 0.5, vx: (Math.random() - 0.5) * 3 * dpr, vy: (2 + Math.random() * 3) * dpr, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, s: (5 + Math.random() * 6) * dpr, c: cols[Math.floor(Math.random() * cols.length)] }));
    const t0 = performance.now();
    cancelAnimationFrame(confettiRaf);
    const step = (now) => {
      ctx.clearRect(0, 0, cv.width, cv.height);
      for (const p of parts) {
        p.x += p.vx; p.y += p.vy; p.vy += 0.04 * dpr; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore();
      }
      if (now - t0 < 4200) confettiRaf = requestAnimationFrame(step);
      else ctx.clearRect(0, 0, cv.width, cv.height);
    };
    confettiRaf = requestAnimationFrame(step);
  }
  function stopConfetti() {
    cancelAnimationFrame(confettiRaf);
    const cv = $('#confetti');
    cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
  }

  // ---------- screens and setup ----------
  function showScreen(name) {
    for (const s of document.querySelectorAll('.screen')) s.classList.toggle('active', s.id === `screen-${name}`);
    if (name === 'game') requestAnimationFrame(fitBoard);
  }

  function toMenu() {
    gen++;
    waiter = null;
    S = null;
    closeResult();
    stopConfetti();
    L.fx.replaceChildren();
    showScreen('setup');
    renderSetup();
  }

  function renderSetup() {
    $('#seats').innerHTML = [0, 1].map((p) => `<div class="seat">${miniChecker(p)}<span><b>${NAMES[p]}</b><small>${p ? 'Dark checkers, diamond mark' : 'Light checkers, ring mark'}</small></span>
      <div class="seg" role="group" aria-label="${NAMES[p]} player">${['human', 'computer'].map((t) => `<button type="button" data-seat="${p}" data-v="${t}" class="${SETUP.seats[p] === t ? 'on' : ''}" aria-pressed="${SETUP.seats[p] === t}">${t === 'human' ? 'Human' : 'Computer'}</button>`).join('')}</div></div>`).join('');
    const segs = { '#seg-level': SETUP.level, '#seg-speed': SETUP.speed, '#seg-length': String(SETUP.length) };
    for (const [sel, v] of Object.entries(segs)) {
      for (const b of document.querySelectorAll(`${sel} button`)) { b.classList.toggle('on', b.dataset.v === v); b.setAttribute('aria-pressed', b.dataset.v === v); }
    }
    for (const cb of document.querySelectorAll('[data-rule]')) cb.checked = !!SETUP.rules[cb.dataset.rule];
    const cubeOn = SETUP.rules.cube;
    const crawfordOk = cubeOn && SETUP.length > 1;
    const jacobyOk = cubeOn && SETUP.length === 0;
    $('#lab-crawford').classList.toggle('off', !crawfordOk);
    $('#lab-crawford input').disabled = !crawfordOk;
    $('#lab-jacoby').classList.toggle('off', !jacobyOk);
    $('#lab-jacoby input').disabled = !jacobyOk;
    $('#btn-start').textContent = SETUP.length === 1 ? 'Start game' : SETUP.length ? `Start match to ${SETUP.length}` : 'Start money play';
    $('#speed-btn').textContent = `Speed · ${SPEED_LABEL[SETUP.speed]}`;
    renderCheckers(hero, Rules.startPos());
    renderLabels(hero, 0);
  }

  $('#seats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-seat]');
    if (!b) return;
    SETUP.seats[+b.dataset.seat] = b.dataset.v;
    saveSetup();
    renderSetup();
  });
  for (const [sel, key] of [['#seg-level', 'level'], ['#seg-speed', 'speed'], ['#seg-length', 'length']]) {
    $(sel).addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      SETUP[key] = key === 'length' ? +b.dataset.v : b.dataset.v;
      saveSetup();
      renderSetup();
    });
  }
  for (const cb of document.querySelectorAll('[data-rule]')) {
    cb.addEventListener('change', () => { SETUP.rules[cb.dataset.rule] = cb.checked; saveSetup(); renderSetup(); });
  }
  $('#btn-start').addEventListener('click', startMatch);
  $('#btn-menu').addEventListener('click', toMenu);
  $('#btn-setup2').addEventListener('click', toMenu);
  $('#btn-again').addEventListener('click', () => {
    if (!S) return;
    if (S.match.length > 0 && S.match.over) startMatch();
    else startGame(S.match);
  });
  $('#speed-btn').addEventListener('click', () => {
    const order = ['slow', 'normal', 'fast'];
    SETUP.speed = order[(order.indexOf(SETUP.speed) + 1) % 3];
    saveSetup();
    $('#speed-btn').textContent = `Speed · ${SPEED_LABEL[SETUP.speed]}`;
  });
  function syncSound() {
    for (const b of document.querySelectorAll('.snd')) { b.textContent = soundOn ? '🔊' : '🔇'; b.setAttribute('aria-pressed', soundOn); b.setAttribute('aria-label', soundOn ? 'Sound on' : 'Sound off'); }
  }
  for (const b of document.querySelectorAll('.snd')) b.addEventListener('click', () => { soundOn = !soundOn; store.set('sound', soundOn); syncSound(); if (soundOn) sfx.select(); });
  GameHelp.init(window.BackgammonHelp(() => (S ? { rules: S.state.rules, length: S.match.length } : { rules: gameRules(), length: SETUP.length })));
  syncSound();
  renderSetup();
})();
