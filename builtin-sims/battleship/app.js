'use strict';
/* Battleship UI, SVG rendering, animations, audio, placement, and turn loop. */
(() => {
  const $ = (s) => document.querySelector(s);
  const NS = 'http://www.w3.org/2000/svg';
  const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SPEEDS = { slow: 1.5, normal: 1.0, fast: 0.35 };
  const SPEED_LABELS = { slow: 'Speed · Calm', normal: 'Speed · Normal', fast: 'Speed · Fast' };
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  const pace = () => SPEEDS[SETUP.speed] * (REDUCED ? 0.35 : 1);

  const SETUP = {
    speed: 'normal',
    rules: { ...Rules.DEFAULT_RULES },
    seats: [
      { name: 'Player 1', type: 'human', difficulty: 'medium' },
      { name: 'Computer', type: 'computer', difficulty: 'medium' },
    ],
  };

  let gameGen = 0;
  let state = null;
  let soundOn = true;
  let gestured = false;
  let audioCtx = null;

  // Placement state
  let placePlayerIdx = 0;
  let placedShips = [];
  let selectedShipId = 'carrier';
  let placeDir = 'H';
  let placeCursor = { r: 0, c: 0 };
  let hoverCell = null;
  let draggingShipId = null;

  // Game UI state
  let radarCursor = { r: 4, c: 4 };
  let pendingSalvo = [];
  let twoTapAim = null;
  let twoTapMode = false;
  let hintOn = false;
  let busy = false;
  let coverResolver = null;
  let logEntries = [];

  // ---------- Audio ----------
  function unlockAudio() {
    gestured = true;
    if (!audioCtx) {
      try {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      } catch { /* ignore */ }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  }
  document.addEventListener('pointerdown', unlockAudio, true);
  document.addEventListener('keydown', unlockAudio, true);

  function tone(freq, dur = 0.08, type = 'triangle', vol = 0.04, delay = 0) {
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
      o.stop(t + dur + 0.02);
    } catch { /* ignore */ }
  }

  const sfx = {
    place: () => tone(440, 0.06, 'triangle', 0.04),
    rotate: () => tone(580, 0.05, 'sine', 0.03),
    error: () => tone(160, 0.12, 'sawtooth', 0.035),
    fire: () => {
      tone(140, 0.14, 'sawtooth', 0.05);
      tone(90, 0.18, 'triangle', 0.05, 0.03);
    },
    miss: () => {
      tone(340, 0.08, 'sine', 0.03);
      tone(220, 0.14, 'sine', 0.025, 0.05);
    },
    hit: () => {
      tone(180, 0.16, 'sawtooth', 0.06);
      tone(110, 0.22, 'square', 0.05, 0.04);
    },
    sunk: () => {
      tone(220, 0.15, 'sawtooth', 0.06);
      tone(165, 0.2, 'sawtooth', 0.05, 0.1);
      tone(110, 0.3, 'triangle', 0.06, 0.22);
    },
    win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'sine', 0.05, i * 0.12)),
  };

  function updateSoundButtons() {
    document.querySelectorAll('#btn-sound-setup, #btn-sound-place, #btn-sound-game').forEach((b) => {
      b.textContent = soundOn ? '🔊' : '🔇';
      b.setAttribute('aria-pressed', String(soundOn));
    });
  }

  // ---------- SVG Helpers ----------
  function el(tag, attrs = {}, parent = null) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (parent) parent.append(n);
    return n;
  }

  function showScreen(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    $(`#${id}`).classList.add('active');
  }

  function drawGridBase(svg, theme = 'ocean') {
    svg.replaceChildren();
    const defs = el('defs', {}, svg);
    const bgGrad = el('linearGradient', { id: `${svg.id}-bg`, x1: 0, y1: 0, x2: 1, y2: 1 }, defs);
    if (theme === 'radar') {
      el('stop', { offset: 0, 'stop-color': '#10352d' }, bgGrad);
      el('stop', { offset: 1, 'stop-color': '#071b16' }, bgGrad);
    } else {
      el('stop', { offset: 0, 'stop-color': '#164559' }, bgGrad);
      el('stop', { offset: 1, 'stop-color': '#0b2533' }, bgGrad);
    }

    const shipGrad = el('linearGradient', { id: `${svg.id}-ship`, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el('stop', { offset: 0, 'stop-color': '#7e99a3' }, shipGrad);
    el('stop', { offset: 1, 'stop-color': '#425963' }, shipGrad);

    const sunkGrad = el('linearGradient', { id: `${svg.id}-sunk`, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el('stop', { offset: 0, 'stop-color': '#9c4c47' }, sunkGrad);
    el('stop', { offset: 1, 'stop-color': '#5c2320' }, sunkGrad);

    // Outer frame
    el('rect', {
      x: -0.82, y: -0.82, width: 11.02, height: 11.02, rx: 0.45,
      fill: `url(#${svg.id}-bg)`, stroke: 'rgba(255,255,255,0.14)', 'stroke-width': 0.04,
    }, svg);

    // Axis labels
    for (let i = 0; i < 10; i++) {
      const colT = el('text', {
        x: i + 0.5, y: -0.25, 'text-anchor': 'middle', 'dominant-baseline': 'central',
        fill: 'rgba(255,255,255,0.72)', 'font-size': 0.42, 'font-weight': '700',
      }, svg);
      colT.textContent = String(Rules.COLS[i]);

      const rowT = el('text', {
        x: -0.35, y: i + 0.5, 'text-anchor': 'middle', 'dominant-baseline': 'central',
        fill: 'rgba(255,255,255,0.72)', 'font-size': 0.42, 'font-weight': '700',
      }, svg);
      rowT.textContent = Rules.ROWS[i];
    }

    // Subtle radar rings on radar theme
    if (theme === 'radar') {
      const rg = el('g', { stroke: 'rgba(110, 235, 190, 0.1)', 'stroke-width': 0.03, fill: 'none' }, svg);
      el('circle', { cx: 5, cy: 5, r: 2.2 }, rg);
      el('circle', { cx: 5, cy: 5, r: 4.3 }, rg);
      el('line', { x1: 5, y1: 0, x2: 5, y2: 10 }, rg);
      el('line', { x1: 0, y1: 5, x2: 10, y2: 5 }, rg);
    }

    const cellsLayer = el('g', { class: 'cells-layer' }, svg);
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 10; c++) {
        el('rect', {
          x: c + 0.04, y: r + 0.04, width: 0.92, height: 0.92, rx: 0.12,
          fill: theme === 'radar' ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.06)',
          stroke: theme === 'radar' ? 'rgba(120,240,195,0.16)' : 'rgba(255,255,255,0.12)',
          'stroke-width': 0.03,
          'data-r': r, 'data-c': c,
        }, cellsLayer);
      }
    }

    return {
      heatLayer: el('g', { class: 'heat-layer' }, svg),
      shipsLayer: el('g', { class: 'ships-layer' }, svg),
      marksLayer: el('g', { class: 'marks-layer' }, svg),
      overlayLayer: el('g', { class: 'overlay-layer' }, svg),
      fxLayer: el('g', { class: 'fx-layer' }, svg),
    };
  }

  function drawShipGraphic(parent, svgId, ship, sunk = false, ghost = null) {
    const horiz = ship.dir === 'H';
    const x = ship.c + 0.1;
    const y = ship.r + 0.1;
    const w = (horiz ? ship.length : 1) - 0.2;
    const h = (horiz ? 1 : ship.length) - 0.2;

    let fill = sunk ? `url(#${svgId}-sunk)` : `url(#${svgId}-ship)`;
    let stroke = sunk ? '#ff9d94' : 'rgba(255,255,255,0.55)';
    let opacity = 1;
    if (ghost === 'valid') {
      fill = 'rgba(42, 200, 140, 0.55)';
      stroke = '#7af5c4';
      opacity = 0.95;
    } else if (ghost === 'invalid') {
      fill = 'rgba(224, 79, 62, 0.55)';
      stroke = '#ff9d94';
      opacity = 0.95;
    }

    const g = el('g', { opacity, 'data-ship-id': ship.id }, parent);
    // Main hull
    el('rect', {
      x, y, width: w, height: h, rx: 0.36,
      fill, stroke, 'stroke-width': 0.05,
    }, g);

    // Bridge / deck detail
    if (horiz) {
      el('rect', {
        x: x + w * 0.18, y: y + h * 0.22,
        width: w * 0.64, height: h * 0.56, rx: 0.16,
        fill: 'rgba(255,255,255,0.18)',
      }, g);
      el('circle', { cx: x + w * 0.3, cy: y + h * 0.5, r: 0.12, fill: 'rgba(255,255,255,0.4)' }, g);
    } else {
      el('rect', {
        x: x + w * 0.22, y: y + h * 0.18,
        width: w * 0.56, height: h * 0.64, rx: 0.16,
        fill: 'rgba(255,255,255,0.18)',
      }, g);
      el('circle', { cx: x + w * 0.5, cy: y + h * 0.3, r: 0.12, fill: 'rgba(255,255,255,0.4)' }, g);
    }
    return g;
  }

  function drawShotMark(parent, shot, withSmoke = true) {
    const cx = shot.c + 0.5;
    const cy = shot.r + 0.5;
    if (shot.hit) {
      el('circle', {
        cx, cy, r: 0.32,
        fill: '#e04f3e', stroke: '#ffd166', 'stroke-width': 0.05,
      }, parent);
      el('path', {
        d: `M${cx - 0.15} ${cy - 0.15}L${cx + 0.15} ${cy + 0.15}M${cx + 0.15} ${cy - 0.15}L${cx - 0.15} ${cy + 0.15}`,
        stroke: '#fff', 'stroke-width': 0.08, 'stroke-linecap': 'round',
      }, parent);
      if (withSmoke && !REDUCED) {
        el('circle', {
          cx: cx + 0.05, cy: cy - 0.15, r: 0.12,
          fill: 'rgba(235, 240, 245, 0.45)', class: 'smoke-puff',
        }, parent);
      }
    } else {
      el('circle', {
        cx, cy, r: 0.26,
        fill: 'none', stroke: '#7cc6eb', 'stroke-width': 0.06,
      }, parent);
      el('circle', {
        cx, cy, r: 0.09,
        fill: '#bfe6fa',
      }, parent);
    }
  }

  function drawHeroBoard() {
    const svg = $('#hero-board');
    const layers = drawGridBase(svg, 'radar');
    const demoFleet = [
      { id: 'carrier', length: 5, r: 1, c: 1, dir: 'H' },
      { id: 'battleship', length: 4, r: 3, c: 6, dir: 'V' },
      { id: 'cruiser', length: 3, r: 6, c: 2, dir: 'H' },
      { id: 'destroyer', length: 2, r: 8, c: 7, dir: 'H' },
    ];
    for (const s of demoFleet) drawShipGraphic(layers.shipsLayer, svg.id, s, s.id === 'cruiser');
    const demoShots = [
      { r: 1, c: 2, hit: true }, { r: 1, c: 3, hit: true },
      { r: 6, c: 2, hit: true }, { r: 6, c: 3, hit: true }, { r: 6, c: 4, hit: true },
      { r: 2, c: 4, hit: false }, { r: 4, c: 2, hit: false }, { r: 7, c: 6, hit: false },
    ];
    for (const sh of demoShots) drawShotMark(layers.marksLayer, sh, false);
  }

  // ---------- Setup Screen ----------
  function renderSeats() {
    const wrap = $('#seats');
    wrap.innerHTML = SETUP.seats.map((seat, idx) => `
      <div class="seat" data-seat="${idx}">
        <div class="seat-badge ${idx === 1 ? 'p2' : ''}">P${idx + 1}</div>
        <div>
          <div class="seat-top">
            <span class="seat-name">${idx === 0 ? 'Commander 1' : 'Commander 2'}</span>
            <div class="seat-controls">
              <div class="seg" role="group" aria-label="Seat ${idx + 1} type">
                <button type="button" data-type="human" class="${seat.type === 'human' ? 'on' : ''}">Human</button>
                <button type="button" data-type="computer" class="${seat.type === 'computer' ? 'on' : ''}">Computer</button>
              </div>
              <select class="diff-select" aria-label="Seat ${idx + 1} difficulty" ${seat.type === 'computer' ? '' : 'hidden'}>
                <option value="easy" ${seat.difficulty === 'easy' ? 'selected' : ''}>Easy</option>
                <option value="medium" ${seat.difficulty === 'medium' ? 'selected' : ''}>Medium</option>
                <option value="hard" ${seat.difficulty === 'hard' ? 'selected' : ''}>Hard</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    `).join('');

    wrap.querySelectorAll('.seat').forEach((row) => {
      const idx = Number(row.dataset.seat);
      row.querySelectorAll('[data-type]').forEach((btn) => {
        btn.addEventListener('click', () => {
          SETUP.seats[idx].type = btn.dataset.type;
          SETUP.seats[idx].name = btn.dataset.type === 'human'
            ? `Player ${idx + 1}`
            : `Computer ${idx === 0 && SETUP.seats[1].type === 'computer' ? '1' : idx === 1 && SETUP.seats[0].type === 'computer' ? '2' : ''}`.trim();
          renderSeats();
        });
      });
      row.querySelector('.diff-select').addEventListener('change', (e) => {
        SETUP.seats[idx].difficulty = e.target.value;
      });
    });
  }

  function initSetup() {
    drawHeroBoard();
    renderSeats();

    $('#seg-speed').querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        SETUP.speed = btn.dataset.speed;
        $('#seg-speed').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
        $('#speed-btn').textContent = SPEED_LABELS[SETUP.speed];
      });
    });

    const ruleCheckboxes = document.querySelectorAll('[data-rule]');
    const note = $('#rule-conflict-note');
    ruleCheckboxes.forEach((cb) => {
      cb.checked = Boolean(SETUP.rules[cb.dataset.rule]);
      cb.addEventListener('change', () => {
        const key = cb.dataset.rule;
        if (key === 'shootAgainOnHit' && cb.checked && SETUP.rules.salvoMode) {
          SETUP.rules.salvoMode = false;
          document.querySelector('[data-rule="salvoMode"]').checked = false;
          note.classList.add('show');
        } else if (key === 'salvoMode' && cb.checked && SETUP.rules.shootAgainOnHit) {
          SETUP.rules.shootAgainOnHit = false;
          document.querySelector('[data-rule="shootAgainOnHit"]').checked = false;
          note.classList.add('show');
        } else {
          note.classList.remove('show');
        }
        SETUP.rules[key] = cb.checked;
      });
    });

    $('#btn-start').addEventListener('click', startNewMatch);
  }

  // ---------- Privacy Cover ----------
  function showPrivacyCover(title, msg) {
    $('#cover-title').textContent = title;
    $('#cover-msg').textContent = msg;
    $('#privacy-cover').classList.add('open');
    $('#btn-cover-ready').focus();
    return new Promise((resolve) => {
      coverResolver = resolve;
    });
  }

  $('#btn-cover-ready').addEventListener('click', () => {
    $('#privacy-cover').classList.remove('open');
    if (coverResolver) {
      const r = coverResolver;
      coverResolver = null;
      r();
    }
  });

  // ---------- Match Lifecycle ----------
  function cancelPending() {
    gameGen++;
    busy = false;
    coverResolver = null;
    $('#privacy-cover').classList.remove('open');
    $('#result').classList.remove('open');
  }

  function backToMenu() {
    cancelPending();
    showScreen('screen-setup');
  }

  async function startNewMatch() {
    cancelPending();
    const myGen = gameGen;
    const players = SETUP.seats.map((s, i) => ({
      id: i,
      name: s.type === 'human' ? `Player ${i + 1}` : (SETUP.seats[0].type === 'computer' && SETUP.seats[1].type === 'computer' ? `CPU ${i + 1} (${s.difficulty})` : `Computer (${s.difficulty})`),
      type: s.type,
      difficulty: s.difficulty,
    }));

    state = Rules.createState(players, SETUP.rules, [null, null]);
    logEntries = [];
    pendingSalvo = [];
    twoTapAim = null;
    hintOn = false;
    $('#btn-hint').setAttribute('aria-pressed', 'false');
    $('#btn-hint').classList.remove('on');

    const bothHuman = players[0].type === 'human' && players[1].type === 'human';

    // Handle placement for each player
    for (let i = 0; i < 2; i++) {
      if (myGen !== gameGen) return;
      if (players[i].type === 'computer') {
        const fleet = Rules.randomFleet(state.rules);
        state = Rules.setFleet(state, i, fleet).state;
      } else {
        if (bothHuman) {
          // Clear placement board before cover
          $('#place-board').replaceChildren();
          await showPrivacyCover(
            `Pass device to ${players[i].name}`,
            `Only ${players[i].name} should view the screen to place their fleet.`
          );
          if (myGen !== gameGen) return;
        }
        const fleet = await runPlacementForPlayer(i, myGen);
        if (myGen !== gameGen || !fleet) return;
        state = Rules.setFleet(state, i, fleet).state;
      }
    }

    if (myGen !== gameGen) return;
    beginPlayPhase(myGen);
  }

  // ---------- Placement Screen ----------
  let placementResolve = null;

  function runPlacementForPlayer(playerIdx, myGen) {
    placePlayerIdx = playerIdx;
    placedShips = [];
    selectedShipId = 'carrier';
    placeDir = 'H';
    placeCursor = { r: 0, c: 0 };
    hoverCell = null;
    draggingShipId = null;

    $('#place-who').textContent = `${state.players[playerIdx].name} · Place Fleet`;
    $('#place-rule-badge').textContent = state.rules.shipsMayTouch
      ? 'Ships may touch'
      : 'Ships cannot touch';
    $('#btn-rotate').textContent = 'Rotate (R) · Horiz';
    setPlaceReason('Select a ship and tap or drag onto the grid.', '');
    showScreen('screen-placement');
    renderPlacement();

    return new Promise((resolve) => {
      placementResolve = (fleet) => {
        if (myGen !== gameGen) resolve(null);
        else resolve(fleet);
      };
    });
  }

  function setPlaceReason(msg, kind = '') {
    const elReason = $('#place-reason');
    elReason.textContent = msg;
    elReason.className = `place-reason${kind ? ` ${kind}` : ''}`;
  }

  function getPlacedShip(id) {
    return placedShips.find((s) => s.id === id);
  }

  function selectNextUnplaced() {
    const next = Rules.SHIPS.find((s) => !getPlacedShip(s.id));
    if (next) selectedShipId = next.id;
  }

  function tryPlaceAt(shipId, r, c, dir) {
    const spec = Rules.SHIPS.find((s) => s.id === shipId);
    if (!spec) return false;
    const cand = { ...spec, r, c, dir };
    const check = Rules.validatePlacement(placedShips, cand, state.rules);
    if (!check.valid) {
      sfx.error();
      setPlaceReason(check.reason, 'err');
      return false;
    }
    placedShips = placedShips.filter((s) => s.id !== shipId);
    placedShips.push({ ...cand, cells: check.cells });
    sfx.place();
    setPlaceReason(`Placed ${spec.name} at ${Rules.coordLabel(r, c)}.`, 'ok');
    selectNextUnplaced();
    renderPlacement();
    return true;
  }

  function renderPlacement() {
    const dock = $('#ship-dock');
    dock.innerHTML = Rules.SHIPS.map((s, i) => {
      const placed = Boolean(getPlacedShip(s.id));
      const sel = selectedShipId === s.id;
      const pips = Array.from({ length: s.length }, () => '<i></i>').join('');
      return `
        <button type="button" class="dock-item${sel ? ' selected' : ''}${placed ? ' placed' : ''}" data-ship="${s.id}" role="option" aria-selected="${sel}">
          <span><b>${i + 1}. ${s.name}</b> (${s.length})</span>
          <span class="pips">${pips}</span>
        </button>
      `;
    }).join('');

    dock.querySelectorAll('.dock-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedShipId = btn.dataset.ship;
        renderPlacement();
      });
      btn.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        selectedShipId = btn.dataset.ship;
        draggingShipId = btn.dataset.ship;
      });
    });

    const svg = $('#place-board');
    const layers = drawGridBase(svg, 'ocean');

    for (const s of placedShips) {
      const g = drawShipGraphic(layers.shipsLayer, svg.id, s, false);
      g.style.cursor = 'grab';
    }

    // Preview ghost at hoverCell or placeCursor
    const previewCell = hoverCell || placeCursor;
    if (previewCell && selectedShipId) {
      const spec = Rules.SHIPS.find((s) => s.id === selectedShipId);
      const cand = { ...spec, r: previewCell.r, c: previewCell.c, dir: placeDir };
      const check = Rules.validatePlacement(placedShips, cand, state.rules);
      drawShipGraphic(layers.overlayLayer, svg.id, cand, false, check.valid ? 'valid' : 'invalid');
      if (hoverCell && !check.valid) {
        setPlaceReason(check.reason, 'err');
      }
    }

    // Keyboard cursor outline
    el('rect', {
      x: placeCursor.c + 0.03, y: placeCursor.r + 0.03, width: 0.94, height: 0.94, rx: 0.12,
      fill: 'none', stroke: '#ffca80', 'stroke-width': 0.07, 'stroke-dasharray': '0.16 0.1',
    }, layers.overlayLayer);

    const complete = Rules.isFleetComplete(placedShips, state.rules);
    $('#btn-ready').disabled = !complete;
  }

  function svgPointToCell(svg, clientX, clientY) {
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const vb = svg.viewBox.baseVal;
    const x = vb.x + ((clientX - rect.left) / rect.width) * vb.width;
    const y = vb.y + ((clientY - rect.top) / rect.height) * vb.height;
    const c = Math.floor(x);
    const r = Math.floor(y);
    return Rules.inBounds(r, c) ? { r, c } : null;
  }

  function initPlacementEvents() {
    const svg = $('#place-board');

    svg.addEventListener('pointermove', (e) => {
      const cell = svgPointToCell(svg, e.clientX, e.clientY);
      if (!cell) {
        if (hoverCell) {
          hoverCell = null;
          renderPlacement();
        }
        return;
      }
      if (!hoverCell || hoverCell.r !== cell.r || hoverCell.c !== cell.c) {
        hoverCell = cell;
        placeCursor = { ...cell };
        renderPlacement();
      }
    });

    svg.addEventListener('pointerleave', () => {
      hoverCell = null;
      renderPlacement();
    });

    svg.addEventListener('pointerdown', (e) => {
      const cell = svgPointToCell(svg, e.clientX, e.clientY);
      if (!cell) return;
      placeCursor = { ...cell };

      // Check if clicking an already placed ship to pick it up
      const existing = placedShips.find((s) => s.cells.some((p) => p.r === cell.r && p.c === cell.c));
      if (existing && !draggingShipId) {
        selectedShipId = existing.id;
        placeDir = existing.dir;
        placedShips = placedShips.filter((s) => s.id !== existing.id);
        draggingShipId = existing.id;
        $('#btn-rotate').textContent = `Rotate (R) · ${placeDir === 'H' ? 'Horiz' : 'Vert'}`;
        setPlaceReason(`Moving ${existing.name}. Tap or drop to place.`, '');
        renderPlacement();
        return;
      }

      if (selectedShipId) {
        tryPlaceAt(selectedShipId, cell.r, cell.c, placeDir);
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (!draggingShipId) return;
      const shipId = draggingShipId;
      draggingShipId = null;
      if ($('#screen-placement').classList.contains('active')) {
        const cell = svgPointToCell(svg, e.clientX, e.clientY);
        if (cell) {
          tryPlaceAt(shipId, cell.r, cell.c, placeDir);
        }
      }
    });

    $('#btn-rotate').addEventListener('click', () => {
      placeDir = placeDir === 'H' ? 'V' : 'H';
      $('#btn-rotate').textContent = `Rotate (R) · ${placeDir === 'H' ? 'Horiz' : 'Vert'}`;
      sfx.rotate();
      renderPlacement();
    });

    $('#btn-randomize').addEventListener('click', () => {
      placedShips = Rules.randomFleet(state.rules);
      sfx.place();
      setPlaceReason('Fleet randomized. Ready when you are!', 'ok');
      renderPlacement();
    });

    $('#btn-clear').addEventListener('click', () => {
      placedShips = [];
      selectedShipId = 'carrier';
      setPlaceReason('Cleared fleet. Place all 5 ships.', '');
      renderPlacement();
    });

    $('#btn-ready').addEventListener('click', () => {
      if (!Rules.isFleetComplete(placedShips, state.rules)) return;
      if (placementResolve) {
        const res = placementResolve;
        placementResolve = null;
        res(placedShips);
      }
    });

    $('#btn-place-menu').addEventListener('click', backToMenu);
  }

  // ---------- Game Play & Rendering ----------
  async function beginPlayPhase(myGen) {
    showScreen('screen-game');
    await prepareTurn(myGen);
  }

  async function prepareTurn(myGen) {
    if (myGen !== gameGen || !state) return;
    if (state.phase === 'finished') {
      showResults();
      return;
    }

    pendingSalvo = [];
    twoTapAim = null;
    const activePlayer = state.players[state.turn];
    const bothHuman = state.players[0].type === 'human' && state.players[1].type === 'human';

    if (bothHuman) {
      // Clear boards before showing privacy cover so no fleet data is in the DOM
      $('#radar-board').replaceChildren();
      $('#ocean-board').replaceChildren();
      await showPrivacyCover(
        `Pass device to ${activePlayer.name}`,
        `Tap Ready when ${activePlayer.name} is looking at the screen.`
      );
      if (myGen !== gameGen) return;
    }

    renderGame();

    if (activePlayer.type === 'computer') {
      await runComputerTurn(myGen);
    }
  }

  function getViewerIndex() {
    if (!state) return 0;
    const p0 = state.players[0].type;
    const p1 = state.players[1].type;
    if (p0 === 'human' && p1 === 'computer') return 0;
    if (p0 === 'computer' && p1 === 'human') return 1;
    return state.turn; // 2 humans -> active player; 2 CPUs -> spectator
  }

  function isSpectator() {
    return state && state.players[0].type === 'computer' && state.players[1].type === 'computer';
  }

  function renderGame() {
    if (!state) return;
    const spectator = isSpectator();
    const viewer = getViewerIndex();
    const active = state.players[state.turn];

    $('#status').textContent = state.phase === 'finished'
      ? `${state.players[state.winner].name} wins!`
      : `${active.name}'s turn`;

    // Player cards
    const playersEl = $('#players');
    playersEl.innerHTML = state.players.map((p, idx) => {
      const isTurn = state.phase === 'play' && state.turn === idx;
      const st = state.stats[idx];
      const acc = st.shots > 0 ? Math.round((st.hits / st.shots) * 100) : 0;

      // Only reveal opponent's sunk status if announceSunk is on (or if it's our own fleet, or spectator/finished)
      const oppIdx = 1 - idx;
      const canSeeSunk = idx === viewer || spectator || state.phase === 'finished' || state.rules.announceSunk;
      const shipsHtml = Rules.SHIPS.map((sp) => {
        let sunk = false;
        if (canSeeSunk) {
          const shipObj = state.fleets[idx].find((s) => s.id === sp.id);
          sunk = shipObj ? Rules.isShipSunk(shipObj) : false;
        }
        return `<span class="ship-pip${sunk ? ' sunk' : ''}" title="${sp.name} (${sp.length})">${sp.name.slice(0, 3)} <i></i></span>`;
      }).join('');

      return `
        <div class="player-card${isTurn ? ' on' : ''}">
          <div class="player-top">
            <b>${p.name}</b>
            <small>${st.hits}/${st.shots} hits (${acc}%)</small>
          </div>
          <div class="fleet-pips">${shipsHtml}</div>
        </div>
      `;
    }).join('');

    // Tray status & controls
    const expected = Rules.getExpectedSalvoSize(state, state.turn);
    const isHumanTurn = state.phase === 'play' && active.type === 'human';
    if (state.phase === 'finished') {
      $('#tray-title').textContent = `${state.players[state.winner].name} wins!`;
      $('#tray-sub').textContent = 'Fleet eliminated.';
      $('#btn-fire').disabled = true;
    } else if (!isHumanTurn) {
      $('#tray-title').textContent = `${active.name} thinking…`;
      $('#tray-sub').textContent = state.rules.salvoMode ? `Preparing ${expected}-shot salvo` : 'Scanning radar…';
      $('#btn-fire').disabled = true;
    } else if (state.rules.salvoMode) {
      $('#tray-title').textContent = `${active.name} · Salvo (${pendingSalvo.length}/${expected})`;
      $('#tray-sub').textContent = pendingSalvo.length === expected
        ? 'Salvo ready! Press Fire Salvo.'
        : `Select ${expected - pendingSalvo.length} more target${expected - pendingSalvo.length === 1 ? '' : 's'}.`;
      $('#btn-fire').textContent = `Fire Salvo (${pendingSalvo.length}/${expected})`;
      $('#btn-fire').disabled = pendingSalvo.length !== expected || busy;
    } else {
      $('#tray-title').textContent = `${active.name}'s turn`;
      $('#tray-sub').textContent = twoTapAim
        ? `Aiming at ${Rules.coordLabel(twoTapAim.r, twoTapAim.c)} — tap again or Fire.`
        : 'Click or tap a square on the radar.';
      $('#btn-fire').textContent = twoTapAim ? `Fire ${Rules.coordLabel(twoTapAim.r, twoTapAim.c)}` : 'Fire';
      $('#btn-fire').disabled = !twoTapAim || busy;
    }

    $('#btn-hint').disabled = !isHumanTurn || busy;
    $('#btn-twotap').textContent = `2-Tap: ${twoTapMode ? 'On' : 'Off'}`;
    $('#btn-twotap').setAttribute('aria-pressed', String(twoTapMode));
    $('#btn-twotap').classList.toggle('on', twoTapMode);

    if (spectator) {
      renderSpectatorBoards();
    } else {
      renderHumanBoards(viewer);
    }

    renderLog();
  }

  function renderHumanBoards(viewer) {
    const pub = Rules.getPublicView(state, viewer);
    $('#radar-title').textContent = `Target Radar (${state.players[1 - viewer].name})`;
    $('#radar-sub').textContent = state.rules.salvoMode
      ? `Mark ${Rules.getExpectedSalvoSize(state, viewer)} targets`
      : 'Click or tap to fire';
    $('#ocean-title').textContent = `Your Fleet (${state.players[viewer].name})`;
    $('#ocean-sub').textContent = 'Incoming enemy fire';

    // 1. Radar Board (ONLY public info!)
    const rSvg = $('#radar-board');
    const rLayers = drawGridBase(rSvg, 'radar');

    // Optional probability heatmap hint (public info only!)
    if (hintOn && state.phase === 'play' && state.players[state.turn].type === 'human') {
      const { grid, maxScore } = AI.computeHeatmap(pub.myShots, state.rules);
      if (maxScore > 0) {
        for (let r = 0; r < 10; r++) {
          for (let c = 0; c < 10; c++) {
            const val = grid[r][c];
            if (val <= 0) continue;
            const norm = val / maxScore;
            el('rect', {
              x: c + 0.06, y: r + 0.06, width: 0.88, height: 0.88, rx: 0.1,
              fill: norm > 0.75 ? '#ffca80' : '#3dd6a3',
              'fill-opacity': (0.12 + norm * 0.48).toFixed(2),
            }, rLayers.heatLayer);
            if (norm >= 0.72) {
              const t = el('text', {
                x: c + 0.5, y: r + 0.5, 'text-anchor': 'middle', 'dominant-baseline': 'central',
                fill: '#fff', 'font-size': 0.28, 'font-weight': '700', opacity: 0.9,
              }, rLayers.heatLayer);
              t.textContent = `${Math.round(norm * 100)}%`;
            }
          }
        }
      }
    }

    // Draw my shots on radar
    for (const sh of pub.myShots) {
      drawShotMark(rLayers.marksLayer, sh, true);
    }

    // Pending salvo reticles
    pendingSalvo.forEach((pt, idx) => {
      el('circle', {
        cx: pt.c + 0.5, cy: pt.r + 0.5, r: 0.34,
        fill: 'rgba(255, 202, 128, 0.24)', stroke: '#ffca80', 'stroke-width': 0.07,
      }, rLayers.overlayLayer);
      const t = el('text', {
        x: pt.c + 0.5, y: pt.r + 0.5, 'text-anchor': 'middle', 'dominant-baseline': 'central',
        fill: '#ffca80', 'font-size': 0.38, 'font-weight': '800',
      }, rLayers.overlayLayer);
      t.textContent = String(idx + 1);
    });

    // Crosshair on radarCursor / twoTapAim
    const aim = twoTapAim || radarCursor;
    if (aim && state.phase === 'play' && state.players[state.turn].type === 'human') {
      const cx = aim.c + 0.5;
      const cy = aim.r + 0.5;
      el('line', { x1: cx, y1: 0, x2: cx, y2: 10, stroke: 'rgba(255, 202, 128, 0.35)', 'stroke-width': 0.04, 'stroke-dasharray': '0.15 0.12' }, rLayers.overlayLayer);
      el('line', { x1: 0, y1: cy, x2: 10, y2: cy, stroke: 'rgba(255, 202, 128, 0.35)', 'stroke-width': 0.04, 'stroke-dasharray': '0.15 0.12' }, rLayers.overlayLayer);
      el('circle', { cx, cy, r: 0.42, fill: 'none', stroke: '#ffca80', 'stroke-width': 0.06 }, rLayers.overlayLayer);
    }

    // 2. Ocean Board (viewer's own fleet + enemy shots)
    const oSvg = $('#ocean-board');
    const oLayers = drawGridBase(oSvg, 'ocean');
    for (const s of pub.selfFleet || []) {
      drawShipGraphic(oLayers.shipsLayer, oSvg.id, s, Rules.isShipSunk(s));
    }
    for (const sh of pub.oppShots) {
      drawShotMark(oLayers.marksLayer, sh, true);
    }
  }

  function renderSpectatorBoards() {
    $('#radar-title').textContent = `${state.players[0].name}'s Fleet`;
    $('#radar-sub').textContent = 'Spectator view';
    $('#ocean-title').textContent = `${state.players[1].name}'s Fleet`;
    $('#ocean-sub').textContent = 'Spectator view';

    const svg0 = $('#radar-board');
    const l0 = drawGridBase(svg0, 'ocean');
    for (const s of state.fleets[0]) drawShipGraphic(l0.shipsLayer, svg0.id, s, Rules.isShipSunk(s));
    for (const sh of state.shots[1]) drawShotMark(l0.marksLayer, sh, true);

    const svg1 = $('#ocean-board');
    const l1 = drawGridBase(svg1, 'ocean');
    for (const s of state.fleets[1]) drawShipGraphic(l1.shipsLayer, svg1.id, s, Rules.isShipSunk(s));
    for (const sh of state.shots[0]) drawShotMark(l1.marksLayer, sh, true);
  }

  function renderLog() {
    const ol = $('#log');
    ol.innerHTML = logEntries.slice(0, 60).map((entry) => `
      <li class="${entry.cls}">
        <i class="dot"></i>
        <span>${entry.text}</span>
        <small>${entry.meta}</small>
      </li>
    `).join('');
  }

  let toastTimer = null;
  function showToast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 1700);
  }

  // ---------- Shell & Impact Animations ----------
  async function animateShell(svg, target, isHit, myGen) {
    if (REDUCED) return;
    const fx = svg.querySelector('.fx-layer');
    if (!fx) return;
    const sx = 5;
    const sy = 10.6;
    const tx = target.c + 0.5;
    const ty = target.r + 0.5;

    const shell = el('circle', { cx: sx, cy: sy, r: 0.16, fill: '#ffca80', stroke: '#fff', 'stroke-width': 0.04 }, fx);
    const steps = 10;
    const dur = Math.max(90, Math.round(240 * pace()));
    for (let i = 1; i <= steps; i++) {
      if (myGen !== gameGen) return;
      const t = i / steps;
      const arc = Math.sin(t * Math.PI) * 1.4;
      shell.setAttribute('cx', (sx + (tx - sx) * t).toFixed(2));
      shell.setAttribute('cy', (sy + (ty - sy) * t - arc).toFixed(2));
      await sleep(dur / steps);
    }
    shell.remove();
    if (myGen !== gameGen) return;

    if (isHit) {
      const burst = el('circle', { cx: tx, cy: ty, r: 0.45, fill: '#ff8552', opacity: 0.85 }, fx);
      await sleep(Math.round(140 * pace()));
      burst.remove();
    } else {
      el('circle', {
        cx: tx, cy: ty, r: 0.15, fill: 'none', stroke: '#9be0ff', 'stroke-width': 0.07, class: 'splash-ring',
      }, fx);
      await sleep(Math.round(160 * pace()));
    }
  }

  // ---------- Firing Execution ----------
  async function executeSalvo(targets, myGen) {
    if (busy || myGen !== gameGen) return;
    busy = true;
    const shooterIdx = state.turn;
    const shooter = state.players[shooterIdx];
    const res = Rules.fireSalvo(state, shooterIdx, targets);
    if (!res.ok) {
      busy = false;
      sfx.error();
      showToast(res.reason);
      return;
    }

    const animSvg = isSpectator()
      ? (shooterIdx === 0 ? $('#ocean-board') : $('#radar-board'))
      : (shooter.type === 'human' ? $('#radar-board') : $('#ocean-board'));

    sfx.fire();
    for (const r of res.results) {
      if (myGen !== gameGen) return;
      await animateShell(animSvg, r, r.hit, myGen);
      if (myGen !== gameGen) return;
      if (r.sunkName) sfx.sunk();
      else if (r.hit) sfx.hit();
      else sfx.miss();
    }

    state = res.state;
    pendingSalvo = [];
    twoTapAim = null;

    // Log results
    for (const r of res.results) {
      const sunkTxt = r.sunkName ? ` — ${r.sunkName} sunk!` : '';
      logEntries.unshift({
        cls: r.sunkName ? 'sunk' : (r.hit ? 'hit' : 'miss'),
        text: `${shooter.name} → ${r.label}: ${r.hit ? 'Hit!' : 'Miss'}${sunkTxt}`,
        meta: `#${res.state.turnNumber}`,
      });
    }

    if (res.sunkShips.length > 0) {
      showToast(`${res.sunkShips.map((s) => s.name).join(', ')} sunk!`);
    } else if (res.anyHit && state.rules.shootAgainOnHit && !state.rules.salvoMode && !res.gameOver) {
      showToast(`${shooter.name} shoots again!`);
    }

    busy = false;
    renderGame();

    if (res.gameOver) {
      sfx.win();
      showResults();
      return;
    }

    await sleep(Math.round(320 * pace()));
    if (myGen !== gameGen) return;
    await prepareTurn(myGen);
  }

  async function runComputerTurn(myGen) {
    if (myGen !== gameGen || !state || state.phase !== 'play') return;
    const cpuIdx = state.turn;
    const cpu = state.players[cpuIdx];
    await sleep(Math.round(450 * pace()));
    if (myGen !== gameGen) return;

    const pub = Rules.getPublicView(state, cpuIdx);
    const count = Rules.getExpectedSalvoSize(state, cpuIdx);
    const targets = AI.chooseSalvo(pub, state.rules, cpu.difficulty, count);
    await executeSalvo(targets, myGen);
  }

  function handleRadarCellClick(cell) {
    if (!state || state.phase !== 'play' || busy) return;
    if (state.players[state.turn].type !== 'human') return;

    const viewer = state.turn;
    const already = state.shots[viewer].some((s) => s.r === cell.r && s.c === cell.c);
    if (already) {
      sfx.error();
      showToast(`${Rules.coordLabel(cell.r, cell.c)} already targeted`);
      return;
    }

    if (state.rules.salvoMode) {
      const expected = Rules.getExpectedSalvoSize(state, viewer);
      const idx = pendingSalvo.findIndex((p) => p.r === cell.r && p.c === cell.c);
      if (idx !== -1) {
        pendingSalvo.splice(idx, 1);
      } else if (pendingSalvo.length < expected) {
        pendingSalvo.push(cell);
      } else {
        sfx.error();
        showToast(`Salvo full (${expected} shots max)`);
      }
      renderGame();
      return;
    }

    if (twoTapMode) {
      if (twoTapAim && twoTapAim.r === cell.r && twoTapAim.c === cell.c) {
        executeSalvo([cell], gameGen);
      } else {
        twoTapAim = cell;
        radarCursor = { ...cell };
        renderGame();
      }
    } else {
      executeSalvo([cell], gameGen);
    }
  }

  function initGameEvents() {
    const rSvg = $('#radar-board');

    rSvg.addEventListener('pointermove', (e) => {
      if (!state || state.phase !== 'play' || state.players[state.turn].type !== 'human') return;
      const cell = svgPointToCell(rSvg, e.clientX, e.clientY);
      if (cell && (radarCursor.r !== cell.r || radarCursor.c !== cell.c)) {
        radarCursor = { ...cell };
        if (!twoTapAim) renderGame();
      }
    });

    rSvg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const cell = svgPointToCell(rSvg, e.clientX, e.clientY);
      if (cell) handleRadarCellClick(cell);
    });

    $('#btn-fire').addEventListener('click', () => {
      if (!state || state.phase !== 'play' || busy) return;
      if (state.rules.salvoMode) {
        executeSalvo([...pendingSalvo], gameGen);
      } else if (twoTapAim) {
        executeSalvo([twoTapAim], gameGen);
      }
    });

    $('#btn-hint').addEventListener('click', () => {
      hintOn = !hintOn;
      $('#btn-hint').setAttribute('aria-pressed', String(hintOn));
      $('#btn-hint').classList.toggle('on', hintOn);
      renderGame();
    });

    $('#btn-twotap').addEventListener('click', () => {
      twoTapMode = !twoTapMode;
      twoTapAim = null;
      renderGame();
    });

    $('#btn-swap-grid').addEventListener('click', () => {
      const stage = $('#stage');
      const showingOcean = stage.classList.toggle('show-ocean');
      $('#mobile-grid-label').textContent = showingOcean ? 'Viewing: My Fleet' : 'Viewing: Target Radar';
      $('#btn-swap-grid').textContent = showingOcean ? 'Show Target Radar' : 'Show My Fleet';
    });

    $('#speed-btn').addEventListener('click', () => {
      const order = ['slow', 'normal', 'fast'];
      const next = order[(order.indexOf(SETUP.speed) + 1) % order.length];
      SETUP.speed = next;
      $('#speed-btn').textContent = SPEED_LABELS[next];
      $('#seg-speed').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.speed === next));
    });

    $('#btn-menu').addEventListener('click', backToMenu);

    $('#btn-again').addEventListener('click', startNewMatch);
    $('#btn-setup2').addEventListener('click', backToMenu);
  }

  // ---------- Keyboard Controls ----------
  function initKeyboard() {
    document.addEventListener('keydown', (e) => {
      if ($('#privacy-cover').classList.contains('open') || document.querySelector('.gh[open]')) return;

      if ($('#screen-placement').classList.contains('active')) {
        if (e.key === 'r' || e.key === 'R') {
          e.preventDefault();
          $('#btn-rotate').click();
        } else if (['1', '2', '3', '4', '5'].includes(e.key)) {
          selectedShipId = Rules.SHIPS[Number(e.key) - 1].id;
          renderPlacement();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          placeCursor.r = Math.max(0, placeCursor.r - 1);
          hoverCell = null;
          renderPlacement();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          placeCursor.r = Math.min(9, placeCursor.r + 1);
          hoverCell = null;
          renderPlacement();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          placeCursor.c = Math.max(0, placeCursor.c - 1);
          hoverCell = null;
          renderPlacement();
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          placeCursor.c = Math.min(9, placeCursor.c + 1);
          hoverCell = null;
          renderPlacement();
        } else if (e.key === 'Enter' || e.key === ' ') {
          if (document.activeElement && document.activeElement.tagName === 'BUTTON') return;
          e.preventDefault();
          const existing = placedShips.find((s) => s.cells.some((p) => p.r === placeCursor.r && p.c === placeCursor.c));
          if (existing && !selectedShipId) {
            selectedShipId = existing.id;
            placedShips = placedShips.filter((s) => s.id !== existing.id);
            renderPlacement();
          } else if (selectedShipId) {
            tryPlaceAt(selectedShipId, placeCursor.r, placeCursor.c, placeDir);
          }
        }
      } else if ($('#screen-game').classList.contains('active') && state && state.phase === 'play') {
        if (state.players[state.turn].type !== 'human') return;
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          radarCursor.r = Math.max(0, radarCursor.r - 1);
          renderGame();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          radarCursor.r = Math.min(9, radarCursor.r + 1);
          renderGame();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          radarCursor.c = Math.max(0, radarCursor.c - 1);
          renderGame();
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          radarCursor.c = Math.min(9, radarCursor.c + 1);
          renderGame();
        } else if (e.key === 'Enter' || e.key === ' ') {
          if (document.activeElement && document.activeElement.tagName === 'BUTTON') return;
          e.preventDefault();
          handleRadarCellClick({ ...radarCursor });
        }
      }
    });
  }

  // ---------- Results & Confetti ----------
  function showResults() {
    if (!state || state.winner === null) return;
    $('#result-title').textContent = `${state.players[state.winner].name} Wins!`;

    $('#result-stats').innerHTML = state.players.map((p, idx) => {
      const st = state.stats[idx];
      const acc = st.shots > 0 ? Math.round((st.hits / st.shots) * 100) : 0;
      return `
        <div class="stat-box">
          <h3>${p.name}</h3>
          <p>Shots fired: <b>${st.shots}</b> (${st.hits} hits)</p>
          <p>Accuracy: <b>${acc}%</b></p>
          <p>Longest hit streak: <b>${st.bestStreak}</b></p>
          <p>Turns taken: <b>${st.turns}</b></p>
        </div>
      `;
    }).join('');

    const rev = $('#reveal-grids');
    rev.innerHTML = state.players.map((p, idx) => `
      <div>
        <small>${p.name}'s Fleet</small>
        <svg id="reveal-svg-${idx}" viewBox="-0.85 -0.85 11.1 11.1"></svg>
      </div>
    `).join('');

    state.players.forEach((_, idx) => {
      const svg = $(`#reveal-svg-${idx}`);
      const layers = drawGridBase(svg, 'ocean');
      for (const s of state.fleets[idx]) drawShipGraphic(layers.shipsLayer, svg.id, s, Rules.isShipSunk(s));
      for (const sh of state.shots[1 - idx]) drawShotMark(layers.marksLayer, sh, false);
    });

    $('#result').classList.add('open');
    if (!REDUCED) launchConfetti();
  }

  function launchConfetti() {
    const canvas = $('#confetti');
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = ['#ffca80', '#195c47', '#e04f3e', '#5698bd', '#fff9ea'];
    const parts = Array.from({ length: 70 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * 120,
      vx: (Math.random() - 0.5) * 3.5,
      vy: 2.5 + Math.random() * 4,
      r: 4 + Math.random() * 5,
      c: colors[Math.floor(Math.random() * colors.length)],
      rot: Math.random() * Math.PI * 2,
    }));

    let frame = 0;
    function tick() {
      frame++;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of parts) {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += 0.08;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.r / 2, -p.r / 2, p.r, p.r * 0.6);
        ctx.restore();
      }
      if (frame < 130) requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    requestAnimationFrame(tick);
  }

  // ---------- Boot ----------
  document.querySelectorAll('#btn-sound-setup, #btn-sound-place, #btn-sound-game').forEach((b) => {
    b.addEventListener('click', () => {
      soundOn = !soundOn;
      updateSoundButtons();
    });
  });

  initSetup();
  initPlacementEvents();
  initGameEvents();
  initKeyboard();
  updateSoundButtons();
  GameHelp.init(window.BattleshipHelp(() => (state ? state.rules : SETUP.rules)));
})();
