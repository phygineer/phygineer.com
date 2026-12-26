'use strict';
/*
 * Checkers: board rendering, animation, input, the turn loop and the computer
 * opponent.  The rules live in rules.js and the search in ai.js.
 */
(async () => {
  const $ = (selector) => document.querySelector(selector);
  const NS = 'http://www.w3.org/2000/svg';
  const REDUCED =
    typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)').matches : false;

  const SIDES = Rules.SIDES;
  const NAME = { dark: 'Dark', light: 'Light' };
  const MARK = { dark: '◆', light: '○' };
  const LEVEL_LABEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
  const SPEEDS = { calm: 1.55, normal: 1, fast: 0.55 };
  const SPEED_LABEL = { calm: 'Speed · Calm', normal: 'Speed · Normal', fast: 'Speed · Fast' };
  const GOLD = '#f0cf8a';
  const HINT_COLOR = '#68dcbf';
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ---------- storage ----------
  // Settings are read once, before the page is drawn, from the desktop's storage for this app.
  const kept = Object.fromEntries(await Promise.all(['speed', 'sound'].map(async (k) => [k, await Phy.store.get(k)])));
  const store = {
    get: (key, fallback) => kept[key] ?? fallback,
    set: (key, value) => Phy.store.set(key, value),
  };

  // ---------- setup settings ----------
  const SETUP = {
    type: { dark: 'human', light: 'computer' },
    difficulty: 'medium',
    speed: ['calm', 'normal', 'fast'].includes(store.get('speed', 'normal'))
      ? store.get('speed', 'normal')
      : 'normal',
    rules: { ...Rules.DEFAULT_RULES },
  };
  let gameSpeed = SETUP.speed;
  const pace = () => SPEEDS[gameSpeed] || 1;

  // ---------- sound ----------
  let audioCtx = null;
  let soundOn = store.get('sound', '1') !== '0';
  let gestured = false;

  function initAudio() {
    gestured = true;
    if (audioCtx) {
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return;
    }
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    } catch {
      audioCtx = null;
    }
  }
  document.addEventListener(
    'pointerdown',
    () => {
      initAudio();
    },
    true
  );
  document.addEventListener(
    'keydown',
    () => {
      if (!gestured) initAudio();
    },
    true
  );

  function beep(freq, dur = 0.07, type = 'triangle', vol = 0.04, delay = 0) {
    if (!soundOn || !audioCtx) return;
    try {
      const t = audioCtx.currentTime + delay;
      const oscillator = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(vol, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      oscillator.connect(gain).connect(audioCtx.destination);
      oscillator.start(t);
      oscillator.stop(t + dur + 0.03);
    } catch {
      /* audio is optional */
    }
  }
  const buzz = (ms) => {
    if (gestured) {
      try {
        navigator.vibrate?.(ms);
      } catch {
        /* optional */
      }
    }
  };
  const sfx = {
    select: () => beep(520, 0.05, 'sine', 0.028),
    hop: () => beep(300 + Math.random() * 70, 0.04, 'triangle', 0.026),
    capture: () => {
      beep(185, 0.09, 'sawtooth', 0.05);
      beep(115, 0.15, 'sawtooth', 0.04, 0.055);
    },
    king: () => [523, 659, 784].forEach((f, i) => beep(f, 0.16, 'sine', 0.04, i * 0.085)),
    win: () => [523, 659, 784, 1046].forEach((f, i) => beep(f, 0.22, 'sine', 0.045, i * 0.12)),
    draw: () => [392, 494].forEach((f, i) => beep(f, 0.22, 'sine', 0.04, i * 0.14)),
    lose: () => [330, 262, 196].forEach((f, i) => beep(f, 0.24, 'sine', 0.04, i * 0.15)),
    error: () => beep(150, 0.11, 'square', 0.028),
    click: () => beep(420, 0.035, 'square', 0.018),
  };

  // ---------- svg helpers ----------
  function el(tag, attrs = {}, parent = null) {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value != null) node.setAttribute(key, String(value));
    }
    if (parent) parent.append(node);
    return node;
  }
  const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
  function tween(ms, draw) {
    return new Promise((resolve) => {
      const start = performance.now();
      const frame = (now) => {
        const t = Math.min(1, (now - start) / Math.max(1, ms));
        draw(t);
        if (t < 1) requestAnimationFrame(frame);
        else resolve();
      };
      requestAnimationFrame(frame);
    });
  }
  function setTransform(node, x, y, scale = 1) {
    node.setAttribute('transform', `translate(${x.toFixed(3)} ${y.toFixed(3)}) scale(${scale.toFixed(3)})`);
  }

  // ---------- geometry ----------
  let orientation = 'dark'; // the side shown at the bottom of the board
  const isFlipped = () => orientation === 'dark';

  function visualFor(n, flip = isFlipped()) {
    const row = Rules.rowOf(n);
    const col = Rules.colOf(n);
    return flip ? { vr: 7 - row, vc: 7 - col, row, col } : { vr: row, vc: col, row, col };
  }
  function squarePoint(n, flip = isFlipped()) {
    const v = visualFor(n, flip);
    return { x: v.vc + 0.5, y: v.vr + 0.5, vr: v.vr, vc: v.vc };
  }
  function squareFromVisual(vr, vc) {
    const flip = isFlipped();
    return Rules.squareAt(flip ? 7 - vr : vr, flip ? 7 - vc : vc);
  }
  function squareFromEvent(event) {
    const svg = $('#board');
    if (!svg || !svg.getScreenCTM) return { square: 0, inside: false };
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const q = point.matrixTransform(svg.getScreenCTM().inverse());
    const vc = Math.floor(q.x);
    const vr = Math.floor(q.y);
    const inside = q.x >= 0 && q.x < 8 && q.y >= 0 && q.y < 8;
    return { square: inside ? squareFromVisual(vr, vc) : 0, inside, x: q.x, y: q.y };
  }
  function svgPointOf(clientX, clientY) {
    const svg = $('#board');
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    return point.matrixTransform(svg.getScreenCTM().inverse());
  }

  // ---------- board art ----------
  function drawBoard(svg, options = {}) {
    svg.replaceChildren();
    const id = svg.id || 'board';
    const flip = options.flip != null ? !!options.flip : isFlipped();
    const numbers = options.numbers !== false;
    const defs = el('defs', {}, svg);

    const wood = el('linearGradient', { id: `${id}-wood`, x1: '0', y1: '0', x2: '1', y2: '1' }, defs);
    [
      ['0', '#a97948'],
      ['0.45', '#7d4f2b'],
      ['1', '#4d2c16'],
    ].forEach(([offset, color]) => el('stop', { offset, 'stop-color': color }, wood));

    const light = el('linearGradient', { id: `${id}-light`, x1: '0', y1: '0', x2: '.35', y2: '1' }, defs);
    [
      ['0', '#f0e3c8'],
      ['0.55', '#e4d1aa'],
      ['1', '#d5bd8f'],
    ].forEach(([offset, color]) => el('stop', { offset, 'stop-color': color }, light));

    const dark = el('linearGradient', { id: `${id}-dark`, x1: '0', y1: '0', x2: '.4', y2: '1' }, defs);
    [
      ['0', '#8d5b37'],
      ['0.55', '#734323'],
      ['1', '#5b321a'],
    ].forEach(([offset, color]) => el('stop', { offset, 'stop-color': color }, dark));

    const discDark = el(
      'radialGradient',
      { id: `${id}-disc-dark`, cx: '0.34', cy: '0.26', r: '0.86' },
      defs
    );
    [
      ['0', '#8b6648'],
      ['0.32', '#56361f'],
      ['1', '#1d0f06'],
    ].forEach(([offset, color]) => el('stop', { offset, 'stop-color': color }, discDark));

    const discLight = el(
      'radialGradient',
      { id: `${id}-disc-light`, cx: '0.34', cy: '0.26', r: '0.86' },
      defs
    );
    [
      ['0', '#fffaf0'],
      ['0.38', '#f0ddb5'],
      ['1', '#b48f55'],
    ].forEach(([offset, color]) => el('stop', { offset, 'stop-color': color }, discLight));

    const gold = el('linearGradient', { id: `${id}-gold`, x1: '0', y1: '0', x2: '0', y2: '1' }, defs);
    [
      ['0', '#ffe9b2'],
      ['0.5', '#e5b65a'],
      ['1', '#a87520'],
    ].forEach(([offset, color]) => el('stop', { offset, 'stop-color': color }, gold));

    const vignette = el(
      'radialGradient',
      { id: `${id}-vignette`, cx: '0.5', cy: '0.45', r: '0.72' },
      defs
    );
    el('stop', { offset: '0.55', 'stop-color': '#000000', 'stop-opacity': '0' }, vignette);
    el('stop', { offset: '1', 'stop-color': '#000000', 'stop-opacity': '0.26' }, vignette);

    // wooden frame
    el(
      'rect',
      {
        x: -0.47,
        y: -0.47,
        width: 8.94,
        height: 8.94,
        rx: 0.36,
        fill: `url(#${id}-wood)`,
        stroke: '#2a1709',
        'stroke-width': 0.025,
      },
      svg
    );
    for (let i = 0; i < 5; i++) {
      const y = -0.33 + i * 0.055;
      el(
        'path',
        {
          d: `M-0.34 ${y} Q1 ${y - 0.02} 2.3 ${y + 0.01} T5.6 ${y - 0.01} T8.34 ${y}`,
          fill: 'none',
          stroke: '#2d1a0b',
          'stroke-opacity': 0.14 + i * 0.012,
          'stroke-width': 0.012,
        },
        svg
      );
    }
    for (const [cx, cy] of [
      [-0.25, -0.25],
      [8.25, -0.25],
      [-0.25, 8.25],
      [8.25, 8.25],
    ]) {
      el('circle', { cx, cy, r: 0.055, fill: '#2b1809', stroke: '#c69a66', 'stroke-opacity': 0.35, 'stroke-width': 0.012 }, svg);
    }
    el(
      'rect',
      {
        x: -0.035,
        y: -0.035,
        width: 8.07,
        height: 8.07,
        rx: 0.1,
        fill: 'none',
        stroke: '#1d0f05',
        'stroke-width': 0.11,
        opacity: 0.82,
      },
      svg
    );

    const squares = el('g', { class: 'squares', 'aria-hidden': 'true' }, svg);
    for (let vr = 0; vr < 8; vr++) {
      for (let vc = 0; vc < 8; vc++) {
        const row = flip ? 7 - vr : vr;
        const col = flip ? 7 - vc : vc;
        const darkSquare = ((row + col) & 1) === 1;
        const square = darkSquare ? Rules.squareAt(row, col) : 0;
        el(
          'rect',
          {
            x: vc,
            y: vr,
            width: 1,
            height: 1,
            fill: `url(#${id}-${darkSquare ? 'dark' : 'light'})`,
            'data-square': darkSquare ? square : null,
            class: darkSquare ? 'sq dark' : 'sq light',
          },
          squares
        );
        el(
          'path',
          {
            d: `M${vc + 0.035} ${vr + 0.965} L${vc + 0.035} ${vr + 0.035} L${vc + 0.965} ${vr + 0.035}`,
            fill: 'none',
            stroke: darkSquare ? 'rgba(255,244,214,0.09)' : 'rgba(255,255,255,0.32)',
            'stroke-width': 0.022,
          },
          squares
        );
        if (numbers && darkSquare) {
          const text = el(
            'text',
            {
              x: vc + 0.09,
              y: vr + 0.235,
              'font-size': 0.155,
              'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fill: '#f8eacb',
              opacity: 0.38,
              'pointer-events': 'none',
            },
            squares
          );
          text.textContent = String(square);
        }
      }
    }
    el('rect', { x: 0, y: 0, width: 8, height: 8, fill: `url(#${id}-vignette)`, 'pointer-events': 'none' }, svg);

    const marks = el('g', { class: 'marks', 'pointer-events': 'none', 'aria-hidden': 'true' }, svg);
    const pieces = el('g', { class: 'pieces', 'aria-hidden': 'true' }, svg);
    const fx = el('g', { class: 'fx', 'pointer-events': 'none', 'aria-hidden': 'true' }, svg);
    return { svg, marks, pieces, fx };
  }

  function makePiece(svgId, code) {
    const side = Rules.colorOf(code);
    const king = Rules.isKing(code);
    const group = el('g', { class: 'piece', 'data-code': code });
    group._code = code;

    el(
      'circle',
      {
        cx: 0,
        cy: 0,
        r: 0.455,
        fill: 'none',
        class: 'halo',
        stroke: GOLD,
        'stroke-width': 0.055,
      },
      group
    );
    el('ellipse', { cx: 0, cy: 0.125, rx: 0.335, ry: 0.115, fill: '#000000', 'fill-opacity': 0.34, class: 'pshadow' }, group);
    el('circle', { cx: 0, cy: 0, r: 0.405, fill: side === 'dark' ? '#231307' : '#9c7a45', stroke: '#00000045', 'stroke-width': 0.012 }, group);
    el(
      'circle',
      {
        cx: 0,
        cy: 0,
        r: 0.372,
        fill: `url(#${svgId}-disc-${side})`,
        stroke: side === 'dark' ? 'rgba(255,240,210,0.28)' : 'rgba(255,255,255,0.6)',
        'stroke-width': 0.018,
      },
      group
    );
    el(
      'path',
      {
        d: 'M-0.19 -0.245 A0.3 0.3 0 0 1 0.225 -0.205',
        fill: 'none',
        stroke: side === 'dark' ? 'rgba(255,244,220,0.3)' : 'rgba(255,255,255,0.65)',
        'stroke-width': 0.032,
        'stroke-linecap': 'round',
      },
      group
    );
    el(
      'circle',
      {
        cx: 0,
        cy: 0,
        r: 0.245,
        fill: 'none',
        stroke: side === 'dark' ? 'rgba(0,0,0,0.4)' : 'rgba(120,84,40,0.34)',
        'stroke-width': 0.026,
      },
      group
    );

    if (king) {
      el(
        'circle',
        {
          cx: 0,
          cy: 0,
          r: 0.335,
          fill: 'none',
          stroke: `url(#${svgId}-gold)`,
          'stroke-width': 0.026,
          opacity: 0.95,
        },
        group
      );
      el(
        'path',
        {
          d: 'M-0.155 0.105 L-0.155 -0.055 L-0.075 0.012 L0 -0.145 L0.075 0.012 L0.155 -0.055 L0.155 0.105 Z',
          fill: `url(#${svgId}-gold)`,
          stroke: '#6f4a17',
          'stroke-width': 0.012,
          'stroke-linejoin': 'round',
        },
        group
      );
      for (const [x, y] of [
        [-0.155, -0.072],
        [0, -0.162],
        [0.155, -0.072],
      ]) {
        el('circle', { cx: x, cy: y, r: 0.026, fill: `url(#${svgId}-gold)`, stroke: '#6f4a17', 'stroke-width': 0.01 }, group);
      }
      el('rect', { x: -0.15, y: 0.112, width: 0.3, height: 0.032, rx: 0.015, fill: `url(#${svgId}-gold)`, stroke: '#6f4a17', 'stroke-width': 0.008 }, group);
    } else if (side === 'dark') {
      el(
        'path',
        {
          d: 'M0 -0.115 L0.09 0 L0 0.115 L-0.09 0 Z',
          fill: '#e9c98f',
          stroke: '#7a5527',
          'stroke-width': 0.008,
        },
        group
      );
      el('path', { d: 'M0 -0.05 L0.04 0 L0 0.05 L-0.04 0 Z', fill: 'rgba(90,60,25,0.55)' }, group);
    } else {
      el('circle', { cx: 0, cy: 0, r: 0.088, fill: 'none', stroke: '#8a6330', 'stroke-width': 0.03 }, group);
      el('circle', { cx: 0, cy: 0, r: 0.026, fill: '#8a6330' }, group);
    }

    if (king) {
      if (side === 'dark') {
        el('path', { d: 'M0 0.24 L0.035 0.278 L0 0.316 L-0.035 0.278 Z', fill: '#e9c98f', opacity: 0.7 }, group);
      } else {
        el('circle', { cx: 0, cy: 0.278, r: 0.032, fill: 'none', stroke: '#8a6330', 'stroke-width': 0.012, opacity: 0.8 }, group);
      }
    }
    return group;
  }

  function positionPiece(piece, square) {
    const point = squarePoint(square);
    setTransform(piece, point.x, point.y, 1);
    piece._square = square;
  }

  // ---------- game state ----------
  let G = null;
  let U = null;
  let layers = null;
  let pieceEls = new Map();
  let epoch = 0;
  let toastTimer = 0;

  const humanSides = () => (G ? SIDES.filter((side) => !G.players[side].computer) : []);
  const isHumanTurn = () => !!G && !G.ended && !G.players[G.state.turn].computer;
  const isComputerTurn = () => !!G && !G.ended && G.players[G.state.turn].computer;

  function freshUI() {
    return {
      selected: null,
      pieceMoves: [],
      preview: null,
      hint: null,
      hintTimer: 0,
      cursor: null,
      drag: null,
      busy: false,
    };
  }

  function displayBoard() {
    if (!G) return null;
    if (!U || !U.selected || !U.preview) return G.state.board;
    const board = G.state.board.slice();
    const code = board[U.selected - 1];
    if (!code) return G.state.board;
    board[U.selected - 1] = Rules.EMPTY;
    for (const square of U.preview.captured) board[square - 1] = Rules.EMPTY;
    const to = U.preview.hops.length ? U.preview.hops[U.preview.hops.length - 1] : U.selected;
    board[to - 1] = code;
    return board;
  }

  function buildPieces() {
    if (!layers || !G) return;
    layers.pieces.replaceChildren();
    pieceEls = new Map();
    const board = displayBoard();
    for (let square = 1; square <= 32; square++) {
      const code = board[square - 1];
      if (!code) continue;
      const piece = makePiece('board', code);
      positionPiece(piece, square);
      layers.pieces.append(piece);
      pieceEls.set(square, piece);
    }
    paintPieces();
  }

  function paintPieces() {
    if (!G) return;
    const movable = new Set();
    const mandatory = new Set();
    if (isHumanTurn() && !U.busy) {
      for (const move of G.legal) {
        movable.add(move.from);
        if (!G.state.rules.capturesOptional && move.captured.length) mandatory.add(move.from);
      }
    }
    const selected = U.selected
      ? U.preview && U.preview.hops.length
        ? U.preview.hops[U.preview.hops.length - 1]
        : U.selected
      : 0;
    for (const [square, piece] of pieceEls) {
      piece.classList.toggle('movable', movable.has(square));
      piece.classList.toggle('mandatory', mandatory.has(square));
      piece.classList.toggle('selected', square === selected);
    }
  }

  // ---------- marks ----------
  function markLastMove(marks) {
    if (!G.lastMove) return;
    const move = G.lastMove;
    const group = el('g', { class: 'last-move' }, marks);
    for (const square of [move.from].concat(move.path)) {
      const v = visualFor(square);
      el(
        'rect',
        {
          x: v.vc + 0.05,
          y: v.vr + 0.05,
          width: 0.9,
          height: 0.9,
          rx: 0.1,
          fill: square === move.to ? 'rgba(255,214,140,0.13)' : 'rgba(255,214,140,0.07)',
          stroke: 'rgba(255,222,165,0.5)',
          'stroke-width': square === move.to ? 0.045 : 0.028,
          class: square === move.to ? 'lm lm-to' : 'lm',
        },
        group
      );
    }
    for (const square of move.path.slice(0, -1)) {
      const point = squarePoint(square);
      el('circle', { cx: point.x, cy: point.y, r: 0.055, fill: 'rgba(255,225,165,0.6)' }, group);
    }
  }

  function nextOptions() {
    if (!G || !U || !U.selected || !U.preview) return [];
    const prefix = U.preview.hops;
    const candidates = Rules.movesWithPrefix(U.pieceMoves, U.selected, prefix);
    const bySquare = new Map();
    for (const move of candidates) {
      const to = move.path[prefix.length];
      if (to == null) continue;
      if (!bySquare.has(to)) {
        bySquare.set(to, { to, capture: move.captured[prefix.length] || 0 });
      }
    }
    return [...bySquare.values()];
  }

  function renderMarks() {
    if (!layers || !G) return;
    const marks = layers.marks;
    marks.replaceChildren();

    markLastMove(marks);

    if (U.hint && !G.ended) {
      const hint = U.hint;
      const points = [hint.from].concat(hint.path).map((square) => squarePoint(square));
      el(
        'polyline',
        {
          points: points.map((p) => `${p.x},${p.y}`).join(' '),
          fill: 'none',
          stroke: HINT_COLOR,
          'stroke-width': 0.065,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          'stroke-dasharray': '0.13 0.1',
          opacity: 0.9,
          class: 'hint-line',
        },
        marks
      );
      hint.path.forEach((square, index) => {
        const point = squarePoint(square);
        el('circle', { cx: point.x, cy: point.y, r: 0.19, fill: HINT_COLOR, opacity: 0.92 }, marks);
        const label = el(
          'text',
          {
            x: point.x,
            y: point.y + 0.07,
            'text-anchor': 'middle',
            'font-size': 0.19,
            'font-weight': 800,
            fill: '#203932',
            'font-family': 'ui-sans-serif, system-ui',
          },
          marks
        );
        label.textContent = String(index + 1);
      });
      const start = squarePoint(hint.from);
      el('circle', { cx: start.x, cy: start.y, r: 0.46, fill: 'none', stroke: HINT_COLOR, 'stroke-width': 0.06, 'stroke-dasharray': '0.1 0.06' }, marks);
      for (const square of hint.captured) {
        const point = squarePoint(square);
        el('circle', { cx: point.x, cy: point.y, r: 0.45, fill: 'rgba(255,130,90,0.1)', stroke: '#ffad7a', 'stroke-width': 0.05, 'stroke-dasharray': '0.08 0.055' }, marks);
      }
    }

    if (U.selected && !G.ended && isHumanTurn()) {
      const from = U.preview.hops.length ? U.preview.hops[U.preview.hops.length - 1] : U.selected;
      const fromPoint = squarePoint(from);
      el('circle', { cx: fromPoint.x, cy: fromPoint.y, r: 0.46, fill: 'none', stroke: 'rgba(255,247,224,0.75)', 'stroke-width': 0.04, 'stroke-dasharray': '0.06 0.06' }, marks);
      const options = nextOptions();
      for (const option of options) {
        const toPoint = squarePoint(option.to);
        const group = el('g', { class: 'target-group', 'data-to': option.to }, marks);
        el(
          'line',
          {
            x1: fromPoint.x,
            y1: fromPoint.y,
            x2: toPoint.x,
            y2: toPoint.y,
            stroke: GOLD,
            'stroke-width': 0.025,
            'stroke-dasharray': '0.07 0.07',
            opacity: 0.5,
          },
          group
        );
        if (option.capture) {
          const capPoint = squarePoint(option.capture);
          el(
            'circle',
            {
              cx: capPoint.x,
              cy: capPoint.y,
              r: 0.465,
              fill: 'rgba(255,120,80,0.10)',
              stroke: '#ffad7a',
              'stroke-width': 0.055,
              'stroke-dasharray': '0.09 0.06',
              class: 'victim-ring',
            },
            group
          );
          el(
            'path',
            {
              d: `M${capPoint.x - 0.11} ${capPoint.y - 0.11} L${capPoint.x + 0.11} ${capPoint.y + 0.11} M${capPoint.x + 0.11} ${capPoint.y - 0.11} L${capPoint.x - 0.11} ${capPoint.y + 0.11}`,
              stroke: '#ffd2b4',
              'stroke-width': 0.035,
              'stroke-linecap': 'round',
              opacity: 0.9,
            },
            group
          );
        }
        el('circle', { cx: toPoint.x, cy: toPoint.y, r: 0.31, fill: 'none', stroke: GOLD, 'stroke-width': 0.035, class: 'target-ring' }, group);
        el('circle', { cx: toPoint.x, cy: toPoint.y, r: 0.18, fill: GOLD, stroke: '#5b3a18', 'stroke-width': 0.022, class: 'target-dot' }, group);
        if (option.capture) {
          el(
            'path',
            {
              d: `M${toPoint.x - 0.075} ${toPoint.y - 0.075} L${toPoint.x + 0.075} ${toPoint.y + 0.075} M${toPoint.x + 0.075} ${toPoint.y - 0.075} L${toPoint.x - 0.075} ${toPoint.y + 0.075}`,
              stroke: '#4b2f12',
              'stroke-width': 0.03,
              'stroke-linecap': 'round',
            },
            group
          );
        }
      }
    }

    if (U.cursor && document.activeElement === $('#board') && !G.ended) {
      const v = visualFor(U.cursor);
      el(
        'rect',
        {
          x: v.vc + 0.085,
          y: v.vr + 0.085,
          width: 0.83,
          height: 0.83,
          rx: 0.09,
          fill: 'none',
          stroke: 'rgba(255,252,240,0.92)',
          'stroke-width': 0.045,
          'stroke-dasharray': '0.1 0.07',
          class: 'cursor',
        },
        marks
      );
    }
  }

  // ---------- chrome ----------
  const sideAtBottom = () => orientation;

  function boardLabel() {
    if (!G) return 'Checkers board';
    const dark = Rules.counts(G.state.board, 'dark');
    const light = Rules.counts(G.state.board, 'light');
    const side = G.state.turn;
    const position = `Dark has ${dark.pieces} discs and ${dark.kings} kings. Light has ${light.pieces} discs and ${light.kings} kings.`;
    if (G.ended) {
      return `Checkers board. Game over. ${
        G.outcome.type === 'draw' ? 'The game is a draw.' : `${NAME[G.outcome.winner]} wins.`
      } ${position}`;
    }
    const mandatory =
      !G.state.rules.capturesOptional && G.legal.some((move) => move.captured.length) ? ' Captures are mandatory.' : '';
    return `Checkers board. ${NAME[sideAtBottom()]} at the bottom. ${NAME[side]} to move. ${position}${mandatory}`;
  }

  function describeOutcome(outcome) {
    if (!outcome) return '';
    if (outcome.type === 'draw') {
      if (outcome.reason === 'repetition') return 'The same position appeared three times.';
      if (outcome.reason === 'forty') return '40 moves each with no capture and no man advancing.';
      return 'Both players agreed to a draw.';
    }
    if (outcome.reason === 'resign') return `${NAME[outcome.loser]} resigned.`;
    const left = Rules.counts(G.state.board, outcome.loser).pieces;
    return left === 0
      ? `All of ${NAME[outcome.loser]}'s discs have been captured.`
      : `${NAME[outcome.loser]} has no legal move left.`;
  }

  function turnMessage() {
    if (!G) return '';
    if (G.ended) {
      if (G.outcome.type === 'draw') return 'Game drawn';
      return `${NAME[G.outcome.winner]} wins`;
    }
    const side = G.state.turn;
    const player = G.players[side];
    if (player.computer) return `${NAME[side]} is thinking…`;
    if (!G.state.rules.capturesOptional && G.legal.some((move) => move.captured.length)) {
      return `${NAME[side]} must capture`;
    }
    return `${NAME[side]} to move`;
  }

  function turnAnnouncement(side) {
    const player = G.players[side];
    if (player.computer) return `The computer playing ${NAME[side]} is thinking.`;
    const counts = Rules.counts(G.state.board, side);
    const mustCapture =
      !G.state.rules.capturesOptional && G.legal.some((move) => move.captured.length);
    return `${NAME[side]} to move. ${counts.pieces} discs and ${counts.kings} kings.${
      mustCapture ? ' Captures are mandatory.' : ''
    }`;
  }

  function renderChrome() {
    if (!G) return;
    const side = G.state.turn;
    const screen = $('#screen-game');
    screen.dataset.turn = G.ended && G.outcome.type === 'win' ? G.outcome.winner : side;
    const status = turnMessage();
    $('#status').textContent = status;
    $('#tray-title').textContent = status;
    $('#board').setAttribute('aria-label', boardLabel());

    let sub = 'Tap a glowing disc, then a marked square.';
    if (G.ended) {
      sub = describeOutcome(G.outcome);
    } else if (U.busy) {
      sub = 'Playing the move…';
    } else if (G.players[side].computer) {
      sub = 'The computer is choosing a move.';
    } else if (U.selected) {
      sub = U.preview && U.preview.hops.length
        ? 'Keep jumping: tap the next marked square. Esc starts over.'
        : 'Tap a marked landing square, or drag the disc.';
    } else if (!G.state.rules.capturesOptional && G.legal.some((move) => move.captured.length)) {
      sub = 'Captures are mandatory — choose a disc with a dashed ring.';
    } else if (G.state.rules.capturesOptional && G.legal.some((move) => move.captured.length)) {
      sub = 'Captures are optional here — jump or slide as you please.';
    }
    $('#tray-sub').textContent = sub;

    const humanTurn = isHumanTurn();
    $('#btn-undo').disabled = U.busy || G.timeline.length <= 1 || G.ended;
    $('#btn-hint').disabled = !humanTurn || U.busy;
    $('#btn-flip').disabled = U.busy;
    $('#btn-draw').disabled = G.ended || U.busy || !humanTurn || humanSides().length === 0;
    $('#btn-resign').disabled = G.ended || U.busy || humanSides().length === 0;
  }

  function renderPlayers() {
    if (!G) return;
    $('#players').innerHTML = SIDES.map((side) => {
      const player = G.players[side];
      const mine = Rules.counts(G.state.board, side);
      const theirs = Rules.counts(G.state.board, Rules.other(side));
      const captured = 12 - theirs.pieces;
      const active = !G.ended && G.state.turn === side;
      const won = G.ended && G.outcome.type === 'win' && G.outcome.winner === side;
      const minis = Array.from({ length: Math.min(captured, 8) }, () => `<span class="mini ${Rules.other(side)}"></span>`).join('');
      const more = captured > 8 ? `<span class="more">+${captured - 8}</span>` : '';
      const captureTray = captured
        ? `<span class="cap-label">Took</span>${minis}${more}`
        : '<span class="cap-label">Took</span><span class="more">none yet</span>';
      return `<div class="player${active ? ' on' : ''}${won ? ' won' : ''}" data-side="${side}" aria-label="${NAME[side]}, ${
        player.computer ? 'computer, ' + LEVEL_LABEL[G.difficulty] : 'human'
      }, ${mine.pieces} discs left, ${captured} captured, ${active ? 'to move' : won ? 'winner' : ''}">
        <span class="emblem" aria-hidden="true">${MARK[side]}</span>
        <b>${NAME[side]} <span class="tag">${player.computer ? 'Computer · ' + LEVEL_LABEL[G.difficulty] : 'Human'}</span></b>
        <span class="left"><b>${mine.pieces}</b><small>${mine.pieces === 1 ? 'disc' : 'discs'}</small></span>
        <span class="meta">${mine.kings} king${mine.kings === 1 ? '' : 's'} · took ${captured}</span>
        <span class="captured">${captureTray}</span>
      </div>`;
    }).join('');
  }

  function renderLog() {
    if (!G) return;
    const entries = G.timeline.slice(1);
    const list = $('#log');
    list.replaceChildren();
    $('#log-empty').hidden = entries.length > 0;
    const rows = [];
    entries.forEach((entry, index) => {
      const number = Math.floor(index / 2) + 1;
      if (!rows[number - 1]) rows[number - 1] = { number, dark: null, light: null };
      rows[number - 1][entry.side] = entry;
    });
    rows.forEach((row, index) => {
      const li = document.createElement('li');
      if (index === rows.length - 1) li.className = 'current';
      const cell = (entry) => {
        if (!entry) return '<span></span>';
        const crown = entry.move.promoted ? '<span class="crown-mark" title="Crowned king">♛</span>' : '';
        return `<span class="ply ${entry.side}" title="${Rules.capitalize(entry.side)}: ${Rules.notation(entry.move)}${
          entry.move.captured.length ? `, ${entry.move.captured.length} captured` : ''
        }${entry.move.promoted ? ', crowned' : ''}">${Rules.notation(entry.move)}${crown}</span>`;
      };
      li.innerHTML = `<span class="n">${row.number}.</span>${cell(row.dark)}${cell(row.light)}`;
      list.append(li);
    });
    const scroller = $('#log-scroll');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }

  function renderAll() {
    if (!G) return;
    renderChrome();
    renderPlayers();
    renderLog();
    renderMarks();
    paintPieces();
  }

  function announce(message) {
    const live = $('#live');
    if (!live) return;
    live.textContent = '';
    setTimeout(() => {
      live.textContent = message;
    }, 30);
  }

  function toast(message, options = {}) {
    const node = $('#toast');
    if (!node) return;
    node.textContent = message;
    node.classList.toggle('warn', !!options.warn);
    node.style.color = options.warn ? '' : options.side ? `var(--side-${options.side})` : '';
    node.style.borderColor = options.warn ? '' : options.side ? `var(--side-${options.side})` : '';
    node.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('show'), options.duration || 1700);
  }

  function hideToast() {
    clearTimeout(toastTimer);
    const node = $('#toast');
    if (node) node.classList.remove('show');
  }

  function say(message, options = {}) {
    announce(message);
    toast(message, options);
    if (options.warn) sfx.error();
  }

  // ---------- selection and moves ----------
  function explainNoMove(square) {
    const code = G.state.board[square - 1];
    const side = G.state.turn;
    if (!code) {
      say('Choose one of your discs — the ones with a glowing ring.', { warn: true });
      return;
    }
    if (Rules.colorOf(code) !== side) {
      say(`That is a ${NAME[Rules.colorOf(code)]} disc. You play ${NAME[side]}.`, { warn: true });
      return;
    }
    if (!G.state.rules.capturesOptional && G.legal.some((move) => move.captured.length)) {
      say('Captures are mandatory. Choose one of the discs with a dashed ring.', { warn: true });
    } else if (Rules.isKing(code)) {
      say('That king has no free square just now.', { warn: true });
    } else {
      say('That disc is blocked. Men move one square diagonally forward.', { warn: true });
    }
  }

  function selectPiece(square) {
    const moves = G.legal.filter((move) => move.from === square);
    if (!moves.length) {
      explainNoMove(square);
      return false;
    }
    U.selected = square;
    U.pieceMoves = moves;
    U.preview = { from: square, hops: [], captured: [] };
    U.hint = null;
    clearTimeout(U.hintTimer);
    hideToast();
    sfx.select();
    paintPieces();
    renderMarks();
    renderChrome();
    const destinations = new Set(moves.map((move) => move.path[0])).size;
    const must = !G.state.rules.capturesOptional && moves.some((move) => move.captured.length);
    announce(
      `${NAME[G.state.turn]} disc on square ${square} selected. ${destinations} landing square${
        destinations === 1 ? '' : 's'
      }${must ? '. This disc must capture.' : '.'}`
    );
    return true;
  }

  function clearSelection(options = {}) {
    if (!G || !U) return;
    U.selected = null;
    U.pieceMoves = [];
    U.preview = null;
    U.drag = null;
    if (!options.keepHint) {
      U.hint = null;
      clearTimeout(U.hintTimer);
    }
    if (!options.silent) {
      buildPieces();
      renderMarks();
      renderChrome();
    }
  }

  async function commitHop(to) {
    if (!G || !U || U.busy || !isHumanTurn() || !U.selected) return;
    const prefix = U.preview.hops.concat(to);
    const candidates = Rules.movesWithPrefix(U.pieceMoves, U.selected, prefix);
    if (!candidates.length) {
      say('That square is not a landing for this disc. Marked squares are your options.', { warn: true });
      return;
    }
    const from = U.preview.hops.length ? U.preview.hops[U.preview.hops.length - 1] : U.selected;
    const capture = candidates[0].captured[U.preview.hops.length] || 0;
    const code = G.state.board[U.selected - 1];
    const my = epoch;
    U.busy = true;
    U.hint = null;
    clearTimeout(U.hintTimer);
    renderChrome();
    const ok = await animateHop(from, to, capture, code, my);
    if (!ok || !G || my !== epoch || !U.selected || !U.preview) {
      if (G && U) {
        U.busy = false;
        renderChrome();
      }
      return;
    }
    U.preview.hops.push(to);
    if (capture) U.preview.captured.push(capture);
    U.busy = false;
    buildPieces();
    const complete = candidates.find((move) => move.path.length === U.preview.hops.length);
    if (complete) {
      U.busy = true;
      renderChrome();
      const pending = G.pending;
      G.pending = null;
      if (pending) {
        pending.resolve({ move: complete, preanimated: true });
      } else {
        U.busy = false;
        clearSelection();
      }
      return;
    }
    renderMarks();
    renderChrome();
    const remaining = candidates.reduce(
      (best, move) => Math.max(best, move.path.length - U.preview.hops.length),
      0
    );
    const captures = U.preview.captured.length;
    announce(
      `Jump to square ${to}. Continue the jump${
        remaining > 1 ? ` — ${remaining} more landing squares to choose` : ' — one more landing'
      }. ${captures} disc${captures === 1 ? '' : 's'} captured so far.`
    );
  }

  // ---------- animation ----------
  function burst(point, side, count = 10, size = 0.9) {
    if (REDUCED || !layers) return;
    const group = el('g', {}, layers.fx);
    const colors =
      side === 'dark'
        ? ['#e7c48b', '#b98c56', '#fff1d1', '#8a6330']
        : ['#fff6e0', '#e2c99a', '#c9a568', '#ffffff'];
    const ring = el('circle', { cx: point.x, cy: point.y, r: 0.16, fill: 'none', stroke: colors[0], 'stroke-width': 0.06 }, group);
    const dots = Array.from({ length: count }, (_, index) => {
      const angle = (index / count) * Math.PI * 2 + Math.random() * 0.5;
      const dot = el('circle', { cx: point.x, cy: point.y, r: 0.045 + Math.random() * 0.03, fill: colors[index % colors.length] }, group);
      return { angle, dot, speed: 0.6 + Math.random() * 0.9 };
    });
    tween(460, (t) => {
      ring.setAttribute('r', String(0.16 + t * size));
      ring.setAttribute('opacity', String(1 - t));
      for (const entry of dots) {
        entry.dot.setAttribute('cx', String(point.x + Math.cos(entry.angle) * t * size * entry.speed));
        entry.dot.setAttribute('cy', String(point.y + Math.sin(entry.angle) * t * size * entry.speed));
        entry.dot.setAttribute('opacity', String(1 - t));
      }
    }).then(() => group.remove());
  }

  async function animateHop(from, to, capture, code, my) {
    if (!layers) return false;
    const moving = pieceEls.get(from);
    if (!moving) return true;
    const a = squarePoint(from);
    const b = squarePoint(to);
    const lift = Math.min(0.3, 0.16 + Math.abs(b.y - a.y) * 0.1);
    const duration = REDUCED ? 0 : Math.max(70, 165 * pace());
    if (duration) {
      await tween(duration, (t) => {
        const e = easeInOut(t);
        setTransform(
          moving,
          a.x + (b.x - a.x) * e,
          a.y + (b.y - a.y) * e - Math.sin(Math.PI * t) * lift,
          1 + Math.sin(Math.PI * t) * 0.07
        );
      });
    } else {
      setTransform(moving, b.x, b.y, 1);
    }
    if (my !== epoch || !G || G.ended) return false;
    pieceEls.delete(from);
    pieceEls.set(to, moving);
    moving._square = to;
    sfx.hop();
    if (capture) {
      const victim = pieceEls.get(capture);
      if (victim) {
        pieceEls.delete(capture);
        const point = squarePoint(capture);
        burst(point, Rules.colorOf(victim._code) || 'light', 13, 0.95);
        sfx.capture();
        buzz(24);
        if (!REDUCED) {
          await tween(Math.max(90, 220 * pace()), (t) => {
            victim.setAttribute('opacity', String(1 - t));
            setTransform(victim, point.x, point.y, 1 - t * 0.55);
          });
        }
        victim.remove();
        if (my !== epoch || !G) return false;
      }
      await sleep(REDUCED ? 0 : 60);
    }
    return true;
  }

  async function animateFullMove(move, before, my) {
    const code = before.board[move.from - 1];
    for (let index = 0; index < move.path.length; index++) {
      const from = index === 0 ? move.from : move.path[index - 1];
      const to = move.path[index];
      const capture = move.captured[index] || 0;
      const ok = await animateHop(from, to, capture, code, my);
      if (!ok) return false;
    }
    return true;
  }

  // ---------- applying moves ----------
  async function applyAndShow(move, preanimated, my) {
    if (!G || my !== epoch) return;
    const before = G.state;
    const result = Rules.applyMove(before, move);
    U.busy = true;
    renderChrome();
    if (!preanimated) {
      const ok = await animateFullMove(move, before, my);
      if (!ok || my !== epoch || !G || G.ended) return;
    }
    G.state = result;
    G.legal = Rules.legalMoves(result);
    G.lastMove = move;
    G.timeline.push({ state: result, move, side: before.turn, at: Date.now() });
    G.thinking = false;
    U.busy = false;
    U.selected = null;
    U.pieceMoves = [];
    U.preview = null;
    U.drag = null;
    U.hint = null;
    clearTimeout(U.hintTimer);
    buildPieces();
    renderAll();

    const side = before.turn;
    const captured = move.captured.length;
    const note = Rules.notation(move);
    const outcome = Rules.outcome(result);
    let message = `${NAME[side]} played ${note}.`;
    if (captured) message += ` ${captured} disc${captured === 1 ? '' : 's'} captured.`;
    if (move.promoted) message += ' A king was crowned.';
    if (!outcome) {
      const next = result.turn;
      if (G.players[next].computer) {
        message += ` The computer playing ${NAME[next]} is thinking.`;
      } else {
        const nextCounts = Rules.counts(result.board, next);
        const mustCapture =
          !result.rules.capturesOptional && G.legal.some((candidate) => candidate.captured.length);
        message += ` ${NAME[next]} to move. ${nextCounts.pieces} discs and ${nextCounts.kings} kings.${
          mustCapture ? ' Captures are mandatory.' : ''
        }`;
      }
    }
    G.turnAnnounced = true;
    announce(message);

    if (move.promoted) {
      sfx.king();
      buzz(30);
      const point = squarePoint(move.to);
      burst(point, side, 18, 1.2);
      toast('King crowned!', { side });
    } else if (captured >= 2) {
      toast(`${captured} discs captured!`, { side });
      buzz(28);
    } else if (captured === 1) {
      toast('Capture!', { side });
    } else {
      sfx.click();
    }

    if (outcome) {
      U.busy = true;
      hideToast();
      // Say the game is over during the short beat before the result card.
      $('#status').textContent = 'Game over';
      $('#tray-title').textContent = 'Game over';
      $('#tray-sub').textContent =
        outcome.type === 'draw' ? 'The game ends in a draw.' : `${NAME[outcome.winner]} wins.`;
      await sleep(REDUCED ? 120 : 520 * pace());
      if (my !== epoch || !G) return;
      finishGame(outcome);
    }
  }

  function cancelPending() {
    if (!G || !G.pending) return;
    const pending = G.pending;
    G.pending = null;
    pending.resolve(null);
  }

  function waitForHumanMove() {
    return new Promise((resolve) => {
      G.pending = { resolve };
    });
  }

  // ---------- turn loop ----------
  async function runTurn() {
    const my = epoch;
    const alive = () => !!G && !G.ended && my === epoch;
    while (alive()) {
      if (G.pending) cancelPending();
      const state = G.state;
      const side = state.turn;
      const player = G.players[side];
      G.thinking = player.computer;
      U.busy = false;
      renderAll();

      const early = Rules.outcome(state);
      if (early) {
        finishGame(early);
        return;
      }

      if (!G.turnAnnounced) {
        announce(turnAnnouncement(side));
        G.turnAnnounced = true;
      }

      if (player.computer) {
        await sleep(REDUCED ? 40 : 330 * pace());
        if (!alive()) return;
        const legalBefore = G.legal;
        let move = null;
        try {
          move = await AI.chooseMove(state, G.difficulty, { rng: Math.random });
        } catch {
          move = null;
        }
        if (!alive()) return;
        if (!move || !legalBefore.some((candidate) => Rules.moveId(candidate) === Rules.moveId(move))) {
          move = legalBefore[0] || null;
        }
        G.thinking = false;
        if (!move) {
          finishGame(
            Rules.outcome(state) || {
              over: true,
              type: 'win',
              winner: Rules.other(side),
              loser: side,
              reason: 'no-moves',
            }
          );
          return;
        }
        await applyAndShow(move, false, my);
        if (!alive()) return;
      } else {
        G.thinking = false;
        renderChrome();
        const picked = await waitForHumanMove();
        if (!alive() || !picked) return;
        await applyAndShow(picked.move, picked.preanimated, my);
        if (!alive()) return;
      }
    }
  }

  // ---------- finish ----------
  let confettiFrame = 0;

  function stopConfetti() {
    cancelAnimationFrame(confettiFrame);
    const canvas = $('#confetti');
    if (!canvas) return;
    try {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    } catch {
      /* optional */
    }
  }

  function confetti() {
    if (REDUCED) return;
    const canvas = $('#confetti');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(innerWidth * dpr);
    canvas.height = Math.floor(innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = ['#d7a648', '#f0cf8a', '#8a5c36', '#fff4da', '#6c8f7e', '#c05a44'];
    const pieces = Array.from({ length: 150 }, () => ({
      x: Math.random() * innerWidth,
      y: -30 - Math.random() * innerHeight * 0.6,
      vx: (Math.random() - 0.5) * 3,
      vy: 1.6 + Math.random() * 3.2,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.28,
      width: 5 + Math.random() * 6,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));
    const start = performance.now();
    cancelAnimationFrame(confettiFrame);
    const frame = (now) => {
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (const piece of pieces) {
        piece.x += piece.vx;
        piece.y += piece.vy;
        piece.vy += 0.026;
        piece.angle += piece.spin;
        ctx.save();
        ctx.translate(piece.x, piece.y);
        ctx.rotate(piece.angle);
        ctx.fillStyle = piece.color;
        ctx.fillRect(-piece.width / 2, -piece.width / 4, piece.width, piece.width / 2);
        ctx.restore();
      }
      if (now - start < 4600) confettiFrame = requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, innerWidth, innerHeight);
    };
    confettiFrame = requestAnimationFrame(frame);
  }

  function finishGame(outcome) {
    if (!G || G.ended) return;
    hideToast();
    G.ended = true;
    G.outcome = outcome;
    G.thinking = false;
    epoch++;
    cancelPending();
    clearTimeout(U.hintTimer);
    U.busy = false;
    U.selected = null;
    U.preview = null;
    U.drag = null;
    U.hint = null;
    buildPieces();
    renderAll();

    const winner = outcome.type === 'win' ? outcome.winner : null;
    const humans = humanSides();
    const humanWon = winner && humans.includes(winner);
    const title = winner ? `${NAME[winner]} wins!` : 'A draw';
    $('#result-title').textContent = title;
    $('#result-title').style.color = winner ? `var(--side-${winner})` : 'var(--ink)';
    $('#result-icon').textContent = winner ? '👑' : '🤝';
    const turns = G.timeline.length - 1;
    $('#result-kicker').textContent =
      `${turns} turn${turns === 1 ? '' : 's'} · ${Math.max(1, Math.round((Date.now() - G.startedAt) / 1000))}s`;
    $('#result-reason').textContent = describeOutcome(outcome);

    $('#result-list').innerHTML = SIDES.map((side) => {
      const mine = Rules.counts(G.state.board, side);
      const theirs = Rules.counts(G.state.board, Rules.other(side));
      const captured = 12 - theirs.pieces;
      const player = G.players[side];
      const discLabel = `${mine.pieces} disc${mine.pieces === 1 ? '' : 's'}`;
      const kingLabel = `${mine.kings} king${mine.kings === 1 ? '' : 's'}`;
      return `<li class="${winner === side ? 'winner' : ''}">
        <span class="rank">${winner === side ? '1' : outcome.type === 'draw' ? '=' : '2'}</span>
        <span class="res-disc ${side}" aria-hidden="true">${MARK[side]}</span>
        <span><b>${NAME[side]}</b><br><small>${player.computer ? 'Computer · ' + LEVEL_LABEL[G.difficulty] : 'Human'}</small></span>
        <span class="res-meta">${discLabel} · ${kingLabel}<br>${captured} taken</span>
      </li>`;
    }).join('');

    const result = $('#result');
    result.classList.add('open');
    result.setAttribute('aria-hidden', 'false');
    announce(`${title}. ${describeOutcome(outcome)}`);
    if (winner) {
      if (humanWon || humans.length === 0) {
        sfx.win();
        confetti();
      } else {
        sfx.lose();
      }
    } else {
      sfx.draw();
      if (humans.length) confetti();
    }
    setTimeout(() => {
      if (result.classList.contains('open')) $('#btn-again').focus();
    }, 80);
  }

  function closeResult() {
    const result = $('#result');
    result.classList.remove('open');
    result.setAttribute('aria-hidden', 'true');
    stopConfetti();
  }

  // ---------- dialogs ----------
  let dialogAction = null;
  let dialogOpener = null;

  function openDialog(options) {
    if (!G) return;
    if ($('#dialog').classList.contains('open')) return;
    hideToast();
    dialogAction = options.onAccept || null;
    dialogOpener = document.activeElement;
    $('#dialog-title').textContent = options.title;
    $('#dialog-body').textContent = options.body;
    const accept = $('#dialog-accept');
    const cancel = $('#dialog-cancel');
    accept.textContent = options.acceptText || 'Accept';
    cancel.textContent = options.cancelText || 'Cancel';
    accept.classList.toggle('danger-cta', !!options.danger);
    const dialog = $('#dialog');
    dialog.classList.add('open');
    dialog.setAttribute('aria-hidden', 'false');
    setTimeout(() => accept.focus(), 40);
  }

  function closeDialog() {
    const dialog = $('#dialog');
    dialog.classList.remove('open');
    dialog.setAttribute('aria-hidden', 'true');
    dialogAction = null;
    const back = dialogOpener;
    dialogOpener = null;
    if (back && typeof back.focus === 'function') {
      try {
        back.focus();
      } catch {
        /* detached */
      }
    }
  }

  function accepted() {
    const action = dialogAction;
    closeDialog();
    if (action) action();
  }

  function offerDraw() {
    if (!G || G.ended || !isHumanTurn() || U.busy) return;
    const offerer = G.state.turn;
    const opponent = Rules.other(offerer);
    if (G.players[opponent].computer) {
      const replyMoves = Rules.generateMoves(G.state.board, opponent, G.state.rules);
      const evaluation = AI.evaluate(G.state.board, opponent, replyMoves);
      const ply = G.timeline.length - 1;
      const losing = evaluation < -60;
      const late = ply >= 30 || G.state.quiet > 30;
      if (losing || (late && evaluation <= 45)) {
        toast('The computer accepts the draw.', { side: opponent });
        announce('The computer accepts the draw.');
        finishGame(Rules.outcome(Rules.agreeDraw(G.state)));
      } else {
        toast('The computer declines the draw.', { warn: true });
        announce('The computer declines the draw offer.');
      }
      return;
    }
    openDialog({
      title: 'Draw offer',
      body: `${NAME[opponent]}, do you accept ${NAME[offerer]}'s offer of a draw?`,
      acceptText: 'Accept draw',
      cancelText: 'Play on',
      onAccept: () => {
        toast('Draw agreed.');
        finishGame(Rules.outcome(Rules.agreeDraw(G.state)));
      },
    });
  }

  function resign() {
    if (!G || G.ended || U.busy) return;
    const humans = humanSides();
    if (!humans.length) return;
    const side = humans.length === 1 ? humans[0] : G.state.turn;
    openDialog({
      title: 'Resign this game?',
      body: `${NAME[side]} will resign and ${NAME[Rules.other(side)]} will win.`,
      acceptText: 'Resign',
      cancelText: 'Keep playing',
      danger: true,
      onAccept: () => {
        epoch++;
        cancelPending();
        finishGame(Rules.outcome(Rules.resign(G.state, side)));
      },
    });
  }

  // ---------- undo / flip / hint ----------
  function undo() {
    if (!G || !U || U.busy || G.ended) {
      if (G && G.ended) say('The game has finished. Start a new one to play on.', { warn: true });
      return;
    }
    if (G.timeline.length <= 1) {
      say('Nothing to undo yet.', { warn: true });
      return;
    }
    epoch++;
    cancelPending();
    closeDialog();
    const humans = humanSides();
    let timeline = G.timeline.slice();
    timeline.pop();
    if (humans.length === 1) {
      const human = humans[0];
      while (timeline.length > 1 && timeline[timeline.length - 1].state.turn !== human) timeline.pop();
    }
    G.timeline = timeline;
    const top = timeline[timeline.length - 1];
    G.state = top.state;
    G.lastMove = top.move;
    G.legal = Rules.legalMoves(G.state);
    G.ended = false;
    G.outcome = null;
    G.thinking = false;
    G.pending = null;
    G.turnAnnounced = false;
    U = freshUI();
    buildPieces();
    renderAll();
    $('.log').scrollTop = 0;
    toast('Move taken back.');
    announce('Move taken back.');
    runTurn();
  }

  function flip() {
    if (!G || !U || U.busy) return;
    clearTimeout(U.hintTimer);
    orientation = Rules.other(orientation);
    U = freshUI();
    layers = drawBoard($('#board'), { numbers: true });
    buildPieces();
    renderAll();
    announce(`${NAME[sideAtBottom()]} is now at the bottom of the board.`);
  }

  async function hint() {
    if (!G || !isHumanTurn() || U.busy) {
      if (G && !G.ended) say('Wait for your turn to ask for a hint.', { warn: true });
      return;
    }
    const my = epoch;
    const state = G.state;
    if (U.selected) clearSelection();
    toast('Looking for a good move…');
    let move = null;
    try {
      move = await AI.chooseMove(state, 'hard', { time: 160, depth: 6 });
    } catch {
      move = null;
    }
    if (!G || my !== epoch || G.ended || G.state !== state || U.busy || U.selected) return;
    if (!move) {
      say('There is no move to suggest.', { warn: true });
      return;
    }
    U.hint = move;
    clearTimeout(U.hintTimer);
    const hintUI = U;
    const hintState = G.state;
    U.hintTimer = setTimeout(() => {
      if (!G || U !== hintUI || G.state !== hintState || !U.hint) return;
      U.hint = null;
      renderMarks();
    }, 6500);
    buildPieces();
    renderMarks();
    const text = `Hint: ${Rules.notation(move)}`;
    announce(text);
    toast(text, { side: G.state.turn, duration: 2100 });
    sfx.select();
  }

  // ---------- starting and resetting ----------
  function pickBottom(players, rules) {
    const humans = SIDES.filter((side) => !players[side].computer);
    if (humans.length === 1) return humans[0];
    return rules.lightFirst ? 'light' : 'dark';
  }

  function showScreen(name) {
    $('#screen-setup').classList.toggle('active', name === 'setup');
    $('#screen-game').classList.toggle('active', name === 'game');
  }

  function beginGame(config) {
    epoch++;
    cancelPending();
    hideToast();
    stopConfetti();
    closeResult();
    closeDialog();
    const players = {
      dark: { computer: !!config.players.dark.computer },
      light: { computer: !!config.players.light.computer },
    };
    const rules = { ...config.rules };
    const state = Rules.createState({ rules });
    orientation = pickBottom(players, rules);
    gameSpeed = config.speed || SETUP.speed;
    G = {
      players,
      difficulty: config.difficulty || 'medium',
      speed: gameSpeed,
      rules,
      state,
      initialTurn: state.turn,
      timeline: [{ state, move: null, side: null, at: Date.now() }],
      lastMove: null,
      legal: Rules.legalMoves(state),
      thinking: false,
      pending: null,
      ended: false,
      outcome: null,
      turnAnnounced: false,
      startedAt: Date.now(),
      config: {
        players: { dark: { ...players.dark }, light: { ...players.light } },
        rules: { ...rules },
        difficulty: config.difficulty || 'medium',
        speed: gameSpeed,
      },
    };
    U = freshUI();
    layers = drawBoard($('#board'), { numbers: true });
    buildPieces();
    showScreen('game');
    renderAll();
    $('#speed-btn').textContent = SPEED_LABEL[gameSpeed];
    toast(`${NAME[state.turn]} moves first.`);
    announce(`New game. ${NAME[state.turn]} moves first.`);
    setTimeout(() => {
      try {
        $('#board').focus({ preventScroll: true });
      } catch {
        /* focus is optional */
      }
    }, 120);
    runTurn();
  }

  function toSetup() {
    epoch++;
    cancelPending();
    hideToast();
    G = null;
    U = null;
    stopConfetti();
    closeResult();
    closeDialog();
    showScreen('setup');
    renderSeats();
    renderSetupNote();
    updateSoundUI();
    announce('Checkers setup.');
    setTimeout(() => {
      if ($('#screen-setup').classList.contains('active')) {
        try {
          $('#btn-start').focus({ preventScroll: true });
        } catch {
          /* focus is optional */
        }
      }
    }, 120);
  }

  function requestMenu() {
    if (!G || G.ended || G.timeline.length <= 1) {
      toSetup();
      return;
    }
    openDialog({
      title: 'Leave this game?',
      body: 'The current game will be lost. The computer will stop thinking right away.',
      acceptText: 'Leave game',
      cancelText: 'Keep playing',
      danger: true,
      onAccept: toSetup,
    });
  }

  // ---------- pointer and keyboard input ----------
  function onPointerDown(event) {
    if (!G || !U) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const info = squareFromEvent(event);
    if (!info.inside) return;
    if (G.ended) {
      say('The game is over. Choose Play again or New setup.', { warn: true });
      return;
    }
    if (U.busy) {
      say('Wait for the move to finish.', { warn: true });
      return;
    }
    if (!isHumanTurn()) {
      say(`It is ${NAME[G.state.turn]}'s turn.`, { warn: true });
      return;
    }
    const square = info.square;
    if (!square) {
      say('Checkers uses only the dark squares.', { warn: true });
      return;
    }

    if (U.selected && U.preview.hops.length) {
      if (nextOptions().some((option) => option.to === square)) {
        event.preventDefault();
        commitHop(square);
      } else {
        say('Finish the jump first: tap a marked square, or press Esc to start over.', { warn: true });
      }
      return;
    }

    if (U.selected && nextOptions().some((option) => option.to === square)) {
      event.preventDefault();
      commitHop(square);
      return;
    }

    const code = G.state.board[square - 1];
    if (code && Rules.colorOf(code) === G.state.turn) {
      const wasSelected = U.selected === square;
      if (!selectPiece(square)) return;
      const piece = pieceEls.get(square);
      U.drag = {
        square,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        piece,
        moved: false,
        wasSelected,
      };
      if (piece) {
        try {
          $('#board').setPointerCapture?.(event.pointerId);
        } catch {
          /* optional */
        }
      }
      event.preventDefault();
      return;
    }

    if (code) {
      say(`That is a ${NAME[Rules.colorOf(code)]} disc. You play ${NAME[G.state.turn]}.`, { warn: true });
    } else if (U.selected) {
      say('That square is not a landing for this disc. Marked squares are your options.', { warn: true });
    } else {
      say('Choose one of your discs — the ones with a glowing ring.', { warn: true });
    }
  }

  function onPointerMove(event) {
    if (!G || !U || !U.drag) return;
    const drag = U.drag;
    if (event.pointerId !== drag.pointerId) return;
    const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
    if (!drag.moved && distance < 10) return;
    drag.moved = true;
    event.preventDefault();
    if (drag.piece) {
      const start = svgPointOf(drag.startX, drag.startY);
      const now = svgPointOf(event.clientX, event.clientY);
      const base = squarePoint(drag.square);
      drag.piece.classList.add('dragging');
      $('#board').classList.add('dragging');
      setTransform(drag.piece, base.x + now.x - start.x, base.y + now.y - start.y, 1.06);
    }
    const info = squareFromEvent(event);
    const options = nextOptions();
    for (const marker of layers.marks.querySelectorAll('.target-group')) {
      marker.classList.toggle('hot', info.inside && Number(marker.dataset.to) === info.square && options.some((o) => o.to === info.square));
    }
  }

  function endDrag(event, cancelled) {
    if (!U || !U.drag) return;
    const drag = U.drag;
    if (event && event.pointerId != null && drag.pointerId != null && event.pointerId !== drag.pointerId) return;
    U.drag = null;
    if (drag.piece) drag.piece.classList.remove('dragging');
    $('#board').classList.remove('dragging');
    for (const marker of layers.marks.querySelectorAll('.target-group.hot')) marker.classList.remove('hot');
    if (cancelled) {
      if (drag.piece) {
        const point = squarePoint(drag.square);
        setTransform(drag.piece, point.x, point.y, 1);
      }
      return;
    }
    if (!drag.moved) {
      if (drag.wasSelected) {
        clearSelection();
        announce('Selection cleared.');
      }
      return;
    }
    const info = squareFromEvent(event);
    if (info.inside && nextOptions().some((option) => option.to === info.square)) {
      if (drag.piece) {
        const point = squarePoint(drag.square);
        setTransform(drag.piece, point.x, point.y, 1);
      }
      commitHop(info.square);
    } else {
      if (drag.piece) {
        const point = squarePoint(drag.square);
        setTransform(drag.piece, point.x, point.y, 1);
      }
      say('Drop the disc on one of the marked squares.', { warn: true });
    }
  }

  function cancelPreview() {
    if (!G || !U || U.busy) return;
    if (U.drag) {
      endDrag(null, true);
    }
    if (U.selected) {
      clearSelection();
      announce('Selection cleared.');
    } else if (U.hint) {
      U.hint = null;
      renderMarks();
    }
  }

  function moveCursor(stepSize) {
    if (!G || !U) return;
    let square = U.cursor || 29;
    if (stepSize === -1) {
      if ((square - 1) % 4 !== 0) square -= 1;
    } else if (stepSize === 1) {
      if ((square - 1) % 4 !== 3) square += 1;
    } else if (stepSize === -4) {
      if (square > 4) square -= 4;
    } else if (stepSize === 4) {
      if (square <= 28) square += 4;
    }
    U.cursor = square;
    renderMarks();
    const code = G.state.board[square - 1];
    const description = code ? `${NAME[Rules.colorOf(code)]} ${Rules.isKing(code) ? 'king' : 'man'}` : 'empty';
    announce(`Square ${square}, ${description}.`);
  }

  function keyboardActivate() {
    if (!G || !U || !isHumanTurn() || U.busy) return;
    const square = U.cursor;
    if (!square) return;
    if (U.selected && nextOptions().some((option) => option.to === square)) {
      commitHop(square);
      return;
    }
    const code = G.state.board[square - 1];
    if (code && Rules.colorOf(code) === G.state.turn) {
      selectPiece(square);
    } else {
      explainNoMove(square);
    }
  }

  // ---------- setup screen ----------
  function syncPressed(container) {
    for (const button of container.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.classList.contains('on')));
    }
  }

  function bindSegment(selector, attribute, callback) {
    const container = $(selector);
    if (!container) return;
    syncPressed(container);
    container.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      for (const other of container.querySelectorAll('button')) other.classList.toggle('on', other === button);
      syncPressed(container);
      callback(button.dataset[attribute]);
    });
  }

  function renderSetupNote() {
    const note = document.querySelector('.setup-note');
    if (!note) return;
    note.textContent = `${SETUP.rules.lightFirst ? 'Light' : 'Dark'} moves first. ${
      SETUP.rules.capturesOptional ? 'Captures are optional.' : 'Captures are mandatory.'
    }`;
  }

  function renderSeats() {
    const seats = $('#seats');
    if (!seats) return;
    seats.innerHTML = SIDES.map((side) => {
      const first = (side === 'light') === !!SETUP.rules.lightFirst;
      return `<div class="seat" data-side="${side}">
        <span class="seat-disc" aria-hidden="true">${MARK[side]}</span>
        <div class="seat-name"><b>${NAME[side]}</b><small>${first ? 'Moves first' : 'Moves second'}</small></div>
        <div class="seg" role="group" aria-label="${NAME[side]} player">
          <button type="button" data-type="human" class="${SETUP.type[side] === 'human' ? 'on' : ''}">Human</button><button type="button" data-type="computer" class="${SETUP.type[side] === 'computer' ? 'on' : ''}">Computer</button>
        </div>
      </div>`;
    }).join('');
    syncPressed(seats);
  }

  function soundIcon() {
    const waves = soundOn
      ? '<path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.2 6a9 9 0 0 1 0 12"/>'
      : '<path d="M16 9.5l5 5M21 9.5l-5 5"/>';
    return `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 9.5h3.4L12 6.2v11.6L7.4 14.5H4z" fill="currentColor" stroke="none"/>
      ${waves}
    </svg>`;
  }

  function updateSoundUI() {
    for (const selector of ['#btn-sound-setup', '#btn-sound-game']) {
      const button = $(selector);
      if (!button) continue;
      button.innerHTML = soundIcon();
      button.setAttribute('aria-pressed', String(soundOn));
      button.setAttribute('aria-label', soundOn ? 'Sound on' : 'Sound off');
    }
  }

  function setSpeed(value) {
    if (!SPEEDS[value]) return;
    SETUP.speed = value;
    gameSpeed = value;
    store.set('speed', value);
    $('#speed-btn').textContent = SPEED_LABEL[value];
    for (const button of document.querySelectorAll('#seg-speed button')) {
      button.classList.toggle('on', button.dataset.speed === value);
    }
    syncPressed($('#seg-speed'));
  }

  function drawHero() {
    const svg = $('#hero-board');
    if (!svg) return;
    const heroLayers = drawBoard(svg, { numbers: false, flip: true });
    const board = Rules.initialBoard();
    for (let square = 1; square <= 32; square++) {
      const code = board[square - 1];
      if (!code) continue;
      const piece = makePiece('hero-board', code);
      const point = squarePoint(square, true);
      setTransform(piece, point.x, point.y, 1);
      heroLayers.pieces.append(piece);
    }
  }

  // ---------- boot ----------
  let guide = null;
  function boot() {
    $('#result').setAttribute('aria-hidden', 'true');
    $('#dialog').setAttribute('aria-hidden', 'true');
    updateSoundUI();
    renderSeats();
    renderSetupNote();
    drawHero();
    setSpeed(SETUP.speed);

    bindSegment('#seg-difficulty', 'difficulty', (value) => {
      SETUP.difficulty = value;
    });
    bindSegment('#seg-speed', 'speed', (value) => {
      setSpeed(value);
      if (G) G.speed = value;
    });

    $('#seats').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-type]');
      if (!button) return;
      const seat = button.closest('.seat');
      SETUP.type[seat.dataset.side] = button.dataset.type;
      const group = button.closest('.seg');
      for (const other of group.querySelectorAll('button')) other.classList.toggle('on', other === button);
      syncPressed(group);
    });

    for (const box of document.querySelectorAll('[data-rule]')) {
      box.checked = !!SETUP.rules[box.dataset.rule];
      box.addEventListener('change', () => {
        SETUP.rules[box.dataset.rule] = box.checked;
        renderSeats();
        renderSetupNote();
      });
    }

    $('#btn-start').addEventListener('click', () => {
      const players = {
        dark: { computer: SETUP.type.dark === 'computer' },
        light: { computer: SETUP.type.light === 'computer' },
      };
      beginGame({
        players,
        rules: { ...SETUP.rules },
        difficulty: SETUP.difficulty,
        speed: SETUP.speed,
      });
    });

    for (const selector of ['#btn-sound-setup', '#btn-sound-game']) {
      $(selector).addEventListener('click', () => {
        soundOn = !soundOn;
        store.set('sound', soundOn ? '1' : '0');
        updateSoundUI();
        if (soundOn) sfx.click();
      });
    }

    $('#speed-btn').addEventListener('click', () => {
      const order = ['calm', 'normal', 'fast'];
      const next = order[(order.indexOf(gameSpeed) + 1) % order.length];
      setSpeed(next);
      toast(`Speed: ${next.charAt(0).toUpperCase() + next.slice(1)}`);
    });

    $('#btn-menu').addEventListener('click', requestMenu);
    $('#btn-again').addEventListener('click', () => {
      if (!G) {
        toSetup();
        return;
      }
      const config = {
        players: G.config.players,
        rules: G.config.rules,
        difficulty: G.config.difficulty,
        speed: gameSpeed,
      };
      beginGame(config);
    });
    $('#btn-setup2').addEventListener('click', toSetup);
    $('#btn-undo').addEventListener('click', undo);
    $('#btn-hint').addEventListener('click', hint);
    $('#btn-flip').addEventListener('click', flip);
    $('#btn-draw').addEventListener('click', offerDraw);
    $('#btn-resign').addEventListener('click', resign);

    $('#dialog-accept').addEventListener('click', accepted);
    $('#dialog-cancel').addEventListener('click', closeDialog);
    $('#dialog').addEventListener('click', (event) => {
      if (event.target === $('#dialog')) closeDialog();
    });
    $('#dialog').addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeDialog();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = [$('#dialog-accept'), $('#dialog-cancel')];
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    $('#result').addEventListener('keydown', (event) => {
      if (event.key !== 'Tab') return;
      const focusables = [$('#btn-again'), $('#btn-setup2')];
      const first = focusables[0];
      const last = focusables[1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    const board = $('#board');
    board.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', (event) => endDrag(event, false));
    window.addEventListener('pointercancel', (event) => endDrag(event, true));
    board.addEventListener('focus', () => {
      if (!G || !U) return;
      if (!U.cursor) U.cursor = G.legal.length ? G.legal[0].from : 29;
      renderMarks();
    });
    board.addEventListener('blur', () => {
      renderMarks();
    });

    document.addEventListener('keydown', (event) => {
      const dialogOpen = $('#dialog').classList.contains('open');
      const resultOpen = $('#result').classList.contains('open');
      const helpOpen = document.querySelector('.gh[open]');
      if (dialogOpen || resultOpen || helpOpen) return;
      const target = event.target;
      if (target && target.closest && target.closest('input, select, textarea, button, summary, [contenteditable="true"]')) return;
      const boardFocused = document.activeElement === board;
      if (boardFocused && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        if (event.key === 'ArrowLeft') moveCursor(-1);
        else if (event.key === 'ArrowRight') moveCursor(1);
        else if (event.key === 'ArrowUp') moveCursor(-4);
        else moveCursor(4);
        return;
      }
      if (boardFocused && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        keyboardActivate();
        return;
      }
      if (event.key === 'Escape') {
        cancelPreview();
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'u') {
        event.preventDefault();
        undo();
      } else if (key === 'h') {
        event.preventDefault();
        hint();
      } else if (key === 'f') {
        event.preventDefault();
        flip();
      } else if (key === '?' || (event.key === '/' && event.shiftKey)) {
        event.preventDefault();
        guide.open();
      }
    });

    guide = GameHelp.init(window.CheckersHelp(() => (G ? G.state.rules : SETUP.rules)));

    renderAll();
  }

  boot();
})();
