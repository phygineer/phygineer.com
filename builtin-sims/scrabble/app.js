'use strict';
/* Scrabble: rendering, SVG board, drag-and-drop, keyboard input, turn loop, and audio. */

(() => {
  const $ = (s) => document.querySelector(s);
  const NS = 'http://www.w3.org/2000/svg';
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SPEEDS = { slow: 1100, normal: 650, fast: 250 };
  const SPEED_NAMES = { slow: 'Calm', normal: 'Normal', fast: 'Fast' };
  const PLAYER_COLORS = ['var(--p0)', 'var(--p1)', 'var(--p2)', 'var(--p3)'];

  const PREM_STYLE = {
    TW: { fill: '#d9534f', label: 'TW', text: '#fff' },
    DW: { fill: '#e89b96', label: 'DW', text: '#4a1412' },
    TL: { fill: '#2b6cb0', label: 'TL', text: '#fff' },
    DL: { fill: '#8cc0e8', label: 'DL', text: '#103554' },
    '': { fill: '#e6dfd0', label: '', text: '#555' }
  };

  const SETUP = {
    count: 2,
    speed: 'normal',
    seats: [
      { type: 'human', level: 'medium' },
      { type: 'computer', level: 'medium' },
      { type: 'computer', level: 'hard' },
      { type: 'computer', level: 'easy' }
    ],
    rules: { autoCheck: true, turnTimer: 0 }
  };

  let state = null;
  let draft = []; // [{ r, c, rackIdx, tile, letter }]
  let selectedRackIdx = null;
  let cursor = null; // { r, c, dir: 'H' | 'V' }
  let generation = 0;
  let timerInterval = null;
  let timerRemaining = 0;
  let zoomed = false;
  let rackOrder = [0, 1, 2, 3, 4, 5, 6]; // permutation of rack indices for shuffle
  let pendingBlankPlacement = null; // { r, c, rackIdx, viaDrag }
  let exchangePicked = new Set();
  let handoffAckTurn = -1;

  // ---------- Audio ----------
  let audioCtx = null;
  let soundOn = true;
  document.addEventListener('pointerdown', () => {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* ignore */ }
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  }, true);

  function beep(freq, dur = 0.06, type = 'triangle', vol = 0.04, delay = 0) {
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
    place: () => beep(420, 0.045, 'triangle', 0.04),
    recall: () => beep(300, 0.04, 'sine', 0.03),
    play: () => { beep(520, 0.07, 'sine', 0.045); beep(680, 0.09, 'sine', 0.045, 0.07); },
    bingo: () => [523, 659, 784, 1046].forEach((f, i) => beep(f, 0.14, 'sine', 0.05, i * 0.08)),
    err: () => beep(190, 0.12, 'sawtooth', 0.035),
    win: () => [523, 659, 784, 1046].forEach((f, i) => beep(f, 0.22, 'sine', 0.05, i * 0.13))
  };

  function el(tag, attrs = {}, parent = null) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (parent) parent.append(n);
    return n;
  }

  function showToast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), 2100);
  }

  function sleep(ms) {
    return new Promise((res) => setTimeout(res, ms));
  }

  // ---------- Setup Screen ----------
  function renderSeats() {
    const box = $('#seats');
    box.innerHTML = '';
    for (let i = 0; i < SETUP.count; i++) {
      const seat = SETUP.seats[i];
      const row = document.createElement('div');
      row.className = 'seat';
      row.style.setProperty('--c', PLAYER_COLORS[i]);
      row.innerHTML = `
        <span class="seat-dot"></span>
        <span class="seat-name">Player ${i + 1}</span>
        <div class="seat-ctrl">
          <div class="seg" role="group" aria-label="Player ${i + 1} type">
            <button type="button" data-idx="${i}" data-type="human" class="${seat.type === 'human' ? 'on' : ''}">Human</button>
            <button type="button" data-idx="${i}" data-type="computer" class="${seat.type === 'computer' ? 'on' : ''}">CPU</button>
          </div>
          ${seat.type === 'computer' ? `
            <select class="seat-level" data-level-idx="${i}" aria-label="Player ${i + 1} CPU level">
              <option value="easy" ${seat.level === 'easy' ? 'selected' : ''}>Easy</option>
              <option value="medium" ${seat.level === 'medium' ? 'selected' : ''}>Medium</option>
              <option value="hard" ${seat.level === 'hard' ? 'selected' : ''}>Hard</option>
            </select>` : ''}
        </div>`;
      box.appendChild(row);
    }

    box.querySelectorAll('[data-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = +btn.dataset.idx;
        SETUP.seats[idx].type = btn.dataset.type;
        renderSeats();
      });
    });
    box.querySelectorAll('[data-level-idx]').forEach((sel) => {
      sel.addEventListener('change', () => {
        SETUP.seats[+sel.dataset.levelIdx].level = sel.value;
      });
    });
  }

  function drawSvgTile(parent, x, y, letter, blank, isDraft) {
    const g = el('g', { transform: `translate(${x}, ${y})` }, parent);
    el('rect', {
      x: 0.06, y: 0.08, width: 0.88, height: 0.88, rx: 0.14,
      fill: '#7d5b28', opacity: 0.45
    }, g);
    el('rect', {
      x: 0.06, y: 0.04, width: 0.88, height: 0.86, rx: 0.14,
      fill: `url(#${parent.ownerSVGElement.id}-tile-grad)`,
      stroke: isDraft ? '#195c47' : '#b48a48',
      'stroke-width': isDraft ? 0.07 : 0.04
    }, g);
    const t = el('text', {
      x: 0.47, y: 0.62, 'text-anchor': 'middle',
      'font-size': 0.54, 'font-weight': 800,
      fill: blank ? '#195c47' : '#271a09'
    }, g);
    t.textContent = letter;
    const val = blank ? 0 : (Rules.TILE_VALUES[letter] || 0);
    if (!blank) {
      const v = el('text', {
        x: 0.84, y: 0.81, 'text-anchor': 'end',
        'font-size': 0.22, 'font-weight': 800,
        fill: '#5a3f18'
      }, g);
      v.textContent = String(val);
    }
    return g;
  }

  function drawBoardGrid(svg, sampleTiles) {
    svg.replaceChildren();
    const defs = el('defs', {}, svg);
    // Named per board: a gradient inside the hidden setup board would leave these tiles unpainted.
    const tg = el('linearGradient', { id: `${svg.id}-tile-grad`, x1: 0, y1: 0, x2: 1, y2: 1 }, defs);
    el('stop', { offset: 0, 'stop-color': '#f9ebd0' }, tg);
    el('stop', { offset: 1, 'stop-color': '#e1bf84' }, tg);

    el('rect', { x: 0, y: 0, width: 15, height: 15, fill: '#3f362b', rx: 0.3 }, svg);

    const gridLayer = el('g', {}, svg);
    for (let r = 0; r < 15; r++) {
      for (let c = 0; c < 15; c++) {
        const prem = Rules.PREMIUM[r][c];
        const st = PREM_STYLE[prem];
        const isCenter = r === 7 && c === 7;
        el('rect', {
          x: c + 0.04, y: r + 0.04, width: 0.92, height: 0.92, rx: 0.1,
          fill: isCenter ? '#e89b96' : st.fill
        }, gridLayer);
        if (isCenter) {
          const star = el('text', {
            x: c + 0.5, y: r + 0.67, 'text-anchor': 'middle',
            'font-size': 0.58, fill: '#4a1412'
          }, gridLayer);
          star.textContent = '★';
        } else if (st.label) {
          const lbl = el('text', {
            x: c + 0.5, y: r + 0.61, 'text-anchor': 'middle',
            'font-size': 0.31, 'font-weight': 800, fill: st.text
          }, gridLayer);
          lbl.textContent = st.label;
        }
      }
    }

    const tileLayer = el('g', { id: `${svg.id}-tiles` }, svg);
    const cursorLayer = el('g', { id: `${svg.id}-cursor` }, svg);

    if (sampleTiles) {
      sampleTiles.forEach(([r, c, l]) => drawSvgTile(tileLayer, c, r, l, false, false));
    }
    return { tileLayer, cursorLayer };
  }

  // ---------- Game Loop & State ----------
  function activeHumanCount() {
    let n = 0;
    for (let i = 0; i < SETUP.count; i++) {
      if (SETUP.seats[i].type === 'human') n++;
    }
    return n;
  }

  function isCurrentHuman() {
    return state && !state.finished && SETUP.seats[state.turn].type === 'human';
  }

  function startGame() {
    generation++;
    clearTurnTimer();
    $('#result').classList.remove('open');
    $('#handoff-modal').classList.remove('open');
    $('#blank-modal').classList.remove('open');
    $('#exchange-modal').classList.remove('open');
    $('#unseen-modal').classList.remove('open');
    stopConfetti();

    SETUP.rules.autoCheck = $('#rule-autocheck').value === 'auto';
    SETUP.rules.turnTimer = +$('#rule-timer').value;

    const names = [];
    for (let i = 0; i < SETUP.count; i++) {
      const s = SETUP.seats[i];
      names.push(s.type === 'human' ? `Player ${i + 1}` : `CPU ${i + 1} (${s.level[0].toUpperCase() + s.level.slice(1)})`);
    }

    state = Rules.createState(names, SETUP.rules);
    draft = [];
    selectedRackIdx = null;
    cursor = null;
    zoomed = false;
    handoffAckTurn = -1;
    resetRackOrder();

    $('#log').innerHTML = '';
    $('#players').style.setProperty('--n', SETUP.count);
    $('#screen-setup').classList.remove('active');
    $('#screen-game').classList.add('active');

    renderAll();
    beginTurn(generation);
  }

  function returnToMenu() {
    generation++;
    clearTurnTimer();
    stopConfetti();
    $('#screen-game').classList.remove('active');
    $('#screen-setup').classList.add('active');
  }

  function resetRackOrder() {
    if (!state) return;
    const len = state.players[state.turn].rack.length;
    rackOrder = Array.from({ length: len }, (_, i) => i);
  }

  function clearTurnTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    const pill = $('#timer-pill');
    if (pill) pill.hidden = true;
  }

  function startTurnTimer(gen) {
    clearTurnTimer();
    const limit = state.rules.turnTimer;
    if (!limit || state.finished || !isCurrentHuman()) return;
    timerRemaining = limit;
    const pill = $('#timer-pill');
    pill.hidden = false;
    const update = () => {
      const m = Math.floor(timerRemaining / 60);
      const s = timerRemaining % 60;
      pill.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      pill.classList.toggle('low', timerRemaining <= 10);
    };
    update();
    timerInterval = setInterval(() => {
      if (gen !== generation || !state || state.finished) {
        clearTurnTimer();
        return;
      }
      timerRemaining--;
      update();
      if (timerRemaining <= 0) {
        clearTurnTimer();
        recallDraft(true);
        showToast('Time up — turn passed');
        const res = Rules.applyPass(state);
        if (res.ok) {
          addLog(state.turn, 'timed out (pass)', 0);
          state = res.state;
          afterMove(gen);
        }
      }
    }, 1000);
  }

  async function beginTurn(gen) {
    if (gen !== generation || !state) return;
    if (state.finished) {
      showResults();
      return;
    }
    draft = [];
    selectedRackIdx = null;
    cursor = null;
    resetRackOrder();
    renderAll();

    const pIdx = state.turn;
    const seat = SETUP.seats[pIdx];

    if (seat.type === 'human') {
      if (activeHumanCount() > 1 && handoffAckTurn !== pIdx) {
        $('#handoff-sub').textContent = `Pass the device to ${state.players[pIdx].name}.`;
        $('#handoff-modal').classList.add('open');
      } else {
        startTurnTimer(gen);
      }
      return;
    }

    // Computer turn
    clearTurnTimer();
    $('#status').textContent = `${state.players[pIdx].name} thinking…`;
    await sleep(SPEEDS[SETUP.speed] * (REDUCED ? 0.3 : 1));
    if (gen !== generation || !state || state.finished) return;

    // In challenge mode, check if CPU wants to challenge previous play
    if (!state.rules.autoCheck && state.lastMove && state.lastMove.challengeable) {
      if (AI.shouldChallenge(state, window.WORDS, seat.level)) {
        const ch = Rules.applyChallenge(state, window.WORDS);
        if (ch.ok && ch.upheld) {
          showToast(`${state.players[pIdx].name} challenged! Word rejected`);
          addLog(pIdx, `challenged (${ch.invalidWords.join(', ')}) — upheld!`, 0);
          state = ch.state;
          renderAll();
          await sleep(SPEEDS[SETUP.speed]);
          if (gen !== generation) return;
        }
      }
    }

    const move = await AI.chooseMove(state, window.WORDS, seat.level, {
      shouldCancel: () => gen !== generation
    });
    if (gen !== generation || !move || !state || state.finished) return;

    if (move.type === 'play') {
      const res = Rules.applyPlay(state, move.placements, window.WORDS);
      if (res.ok) {
        const wordsStr = res.result.words.map((w) => `${w.word} (${w.score})`).join(', ');
        addLog(pIdx, wordsStr + (res.result.bingo ? ' ★ BINGO' : ''), res.result.score);
        if (res.result.bingo) { sfx.bingo(); showToast(`BINGO! +${res.result.score}`); }
        else sfx.play();
        state = res.state;
      } else {
        const p = Rules.applyPass(state);
        state = p.state;
        addLog(pIdx, 'passed', 0);
      }
    } else if (move.type === 'exchange') {
      const res = Rules.applyExchange(state, move.indices);
      if (res.ok) {
        addLog(pIdx, `exchanged ${res.count} tile${res.count > 1 ? 's' : ''}`, 0);
        state = res.state;
      }
    } else {
      const res = Rules.applyPass(state);
      if (res.ok) {
        addLog(pIdx, 'passed', 0);
        state = res.state;
      }
    }

    afterMove(gen);
  }

  function afterMove(gen) {
    if (gen !== generation) return;
    clearTurnTimer();
    draft = [];
    selectedRackIdx = null;
    cursor = null;
    if (state.finished) {
      renderAll();
      showResults();
    } else {
      beginTurn(gen);
    }
  }

  // ---------- Rendering ----------
  function renderAll() {
    if (!state) return;
    renderHeader();
    renderPlayers();
    renderBoard();
    renderRack();
    renderPreview();
    renderChallengeBar();
  }

  function renderHeader() {
    const p = state.players[state.turn];
    document.documentElement.style.setProperty('--turn', PLAYER_COLORS[state.turn]);
    $('#status').textContent = state.finished ? 'Game Over' : `${p.name}’s turn`;
    $('#bag-btn').textContent = `Bag · ${state.bag.length}`;
    $('#speed-btn').textContent = SPEED_NAMES[SETUP.speed];
  }

  function renderPlayers() {
    const box = $('#players');
    box.innerHTML = '';
    state.players.forEach((p, idx) => {
      const div = document.createElement('div');
      div.className = 'player' + (idx === state.turn && !state.finished ? ' on' : '');
      div.style.setProperty('--c', PLAYER_COLORS[idx]);
      div.innerHTML = `
        <span class="player-dot"></span>
        <span class="player-name">${p.name}</span>
        <span class="player-score">${p.score}</span>
        <div class="player-meta"><span>${p.rack.length} tiles</span><span>${idx === state.turn && !state.finished ? 'Active' : ''}</span></div>`;
      box.appendChild(div);
    });
  }

  function renderBoard() {
    const svg = $('#board');
    if (!svg.querySelector('#board-tiles')) {
      drawBoardGrid(svg);
    }
    const tileLayer = svg.querySelector('#board-tiles');
    const cursorLayer = svg.querySelector('#board-cursor');
    tileLayer.replaceChildren();
    cursorLayer.replaceChildren();

    for (let r = 0; r < 15; r++) {
      for (let c = 0; c < 15; c++) {
        const cell = state.board[r][c];
        if (cell) {
          drawSvgTile(tileLayer, c, r, cell.letter, cell.blank, false);
        }
      }
    }

    for (const d of draft) {
      const g = drawSvgTile(tileLayer, d.c, d.r, d.letter, d.tile === '_', true);
      g.style.cursor = 'pointer';
      g.dataset.draftKey = `${d.r},${d.c}`;
    }

    if (cursor && isCurrentHuman()) {
      const g = el('g', { transform: `translate(${cursor.c}, ${cursor.r})`, 'pointer-events': 'none' }, cursorLayer);
      el('rect', {
        x: 0.05, y: 0.05, width: 0.9, height: 0.9, rx: 0.12,
        fill: 'rgba(25, 92, 71, 0.16)', stroke: '#195c47', 'stroke-width': 0.08
      }, g);
      const arrow = cursor.dir === 'H' ? 'M0.25 0.5 H0.75 M0.58 0.33 L0.75 0.5 L0.58 0.67' : 'M0.5 0.25 V0.75 M0.33 0.58 L0.5 0.75 L0.67 0.58';
      el('path', {
        d: arrow, fill: 'none', stroke: '#195c47', 'stroke-width': 0.09,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round'
      }, g);
    }

    const wrap = $('#board-wrap');
    if (zoomed) {
      const cr = cursor ? cursor.r : 7;
      const cc = cursor ? cursor.c : 7;
      const ox = (cc / 14) * 100;
      const oy = (cr / 14) * 100;
      wrap.style.transformOrigin = `${ox}% ${oy}%`;
      wrap.style.transform = 'scale(1.65)';
    } else {
      wrap.style.transform = '';
    }
  }

  function renderRack() {
    const rackEl = $('#rack');
    rackEl.innerHTML = '';
    const human = isCurrentHuman();
    const player = state.players[state.turn];
    const usedIndices = new Set(draft.map((d) => d.rackIdx));

    for (let slot = 0; slot < 7; slot++) {
      const slotEl = document.createElement('div');
      slotEl.className = 'rack-slot';
      const rIdx = rackOrder[slot];
      if (human && rIdx !== undefined && rIdx < player.rack.length && !usedIndices.has(rIdx)) {
        const ch = player.rack[rIdx];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tile-btn' + (ch === '_' ? ' blank-tile' : '') + (selectedRackIdx === rIdx ? ' sel' : '');
        btn.dataset.rackIdx = String(rIdx);
        btn.setAttribute('aria-label', ch === '_' ? 'Blank tile, 0 points' : `Tile ${ch}, ${Rules.TILE_VALUES[ch]} points`);
        btn.innerHTML = `${ch === '_' ? '★' : ch}<sub>${ch === '_' ? 0 : Rules.TILE_VALUES[ch]}</sub>`;
        attachTilePointer(btn, rIdx);
        slotEl.appendChild(btn);
      }
      rackEl.appendChild(slotEl);
    }

    $('#btn-recall').disabled = !human || draft.length === 0;
    $('#btn-shuffle').disabled = !human;
    $('#btn-exchange').disabled = !human || state.bag.length < Rules.MIN_BAG_EXCHANGE || draft.length > 0;
    $('#btn-pass').disabled = !human;
    $('#btn-hint').disabled = !human;
  }

  function renderPreview() {
    const box = $('#preview-box');
    const submitBtn = $('#btn-submit');
    if (!isCurrentHuman()) {
      box.className = 'preview-box';
      box.textContent = state.finished ? 'Game finished' : 'Waiting for computer…';
      submitBtn.disabled = true;
      return;
    }
    if (draft.length === 0) {
      box.className = 'preview-box';
      box.textContent = 'Drag, tap, or click a square & type';
      submitBtn.disabled = true;
      return;
    }
    const check = Rules.validateMove(state, draft, window.WORDS);
    if (check.valid) {
      box.className = 'preview-box ok';
      const wStr = check.words.map((w) => `${w.word} (${w.score})`).join(' · ');
      const warn = check.invalidWords && check.invalidWords.length > 0 ? ' ⚠ challengeable' : '';
      box.innerHTML = `<span>${wStr}${warn}</span><strong>+${check.score}${check.bingo ? ' ★' : ''}</strong>`;
      submitBtn.disabled = false;
    } else {
      box.className = 'preview-box err';
      box.textContent = check.reason;
      submitBtn.disabled = true;
    }
  }

  function renderChallengeBar() {
    const bar = $('#challenge-bar');
    const show = isCurrentHuman() && !state.rules.autoCheck && state.lastMove && state.lastMove.type === 'play' && state.lastMove.challengeable;
    bar.classList.toggle('show', !!show);
    if (show) {
      const words = state.lastMove.words.map((w) => w.word).join(', ');
      $('#challenge-text').textContent = `${state.players[state.lastMove.player].name} played ${words}`;
    }
  }

  function addLog(playerIdx, text, score) {
    const ol = $('#log');
    const li = document.createElement('li');
    li.style.setProperty('--c', PLAYER_COLORS[playerIdx]);
    li.innerHTML = `<i></i><div><strong>${state.players[playerIdx].name}</strong><small>${text}</small></div><em>${score > 0 ? '+' + score : '—'}</em>`;
    ol.prepend(li);
  }

  // ---------- Tile Placement & Drag-and-Drop ----------
  function placeTileAt(r, c, rackIdx, chosenLetter) {
    if (!isCurrentHuman()) return;
    if (state.board[r][c] || draft.some((d) => d.r === r && d.c === c)) return;
    const tile = state.players[state.turn].rack[rackIdx];
    if (tile === '_' && !chosenLetter) {
      pendingBlankPlacement = { r, c, rackIdx };
      openBlankModal();
      return;
    }
    draft.push({ r, c, rackIdx, tile, letter: chosenLetter || tile });
    selectedRackIdx = null;
    sfx.place();
    renderBoard();
    renderRack();
    renderPreview();
  }

  function recallOne(r, c) {
    const idx = draft.findIndex((d) => d.r === r && d.c === c);
    if (idx !== -1) {
      draft.splice(idx, 1);
      sfx.recall();
      renderBoard();
      renderRack();
      renderPreview();
    }
  }

  function recallDraft(silent) {
    if (draft.length === 0) return;
    draft = [];
    selectedRackIdx = null;
    if (!silent) sfx.recall();
    renderBoard();
    renderRack();
    renderPreview();
  }

  function attachTilePointer(btn, rackIdx) {
    let startX = 0, startY = 0, dragging = false, ghost = null;
    btn.addEventListener('pointerdown', (e) => {
      if (!isCurrentHuman()) return;
      startX = e.clientX;
      startY = e.clientY;
      dragging = false;
      btn.setPointerCapture(e.pointerId);
    });
    btn.addEventListener('pointermove', (e) => {
      if (!btn.hasPointerCapture(e.pointerId)) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!dragging && Math.hypot(dx, dy) > 8) {
        dragging = true;
        ghost = btn.cloneNode(true);
        ghost.style.position = 'fixed';
        ghost.style.width = '44px';
        ghost.style.height = '44px';
        ghost.style.zIndex = '60';
        ghost.style.pointerEvents = 'none';
        ghost.style.opacity = '0.92';
        ghost.style.transform = 'scale(1.1)';
        document.body.appendChild(ghost);
      }
      if (dragging && ghost) {
        ghost.style.left = `${e.clientX - 22}px`;
        ghost.style.top = `${e.clientY - 22}px`;
      }
    });
    btn.addEventListener('pointerup', (e) => {
      if (ghost) { ghost.remove(); ghost = null; }
      if (dragging) {
        const cell = boardCellFromPoint(e.clientX, e.clientY);
        if (cell) placeTileAt(cell.r, cell.c, rackIdx);
      } else {
        selectedRackIdx = selectedRackIdx === rackIdx ? null : rackIdx;
        renderRack();
      }
      dragging = false;
    });
    btn.addEventListener('pointercancel', () => {
      if (ghost) { ghost.remove(); ghost = null; }
      dragging = false;
    });
  }

  function boardCellFromPoint(clientX, clientY) {
    const svg = $('#board');
    const rect = svg.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
    const c = Math.floor(((clientX - rect.left) / rect.width) * 15);
    const r = Math.floor(((clientY - rect.top) / rect.height) * 15);
    if (r < 0 || r >= 15 || c < 0 || c >= 15) return null;
    return { r, c };
  }

  // Board click: recall draft tile, place selected rack tile, or set typing cursor
  $('#board').addEventListener('click', (e) => {
    if (!isCurrentHuman()) return;
    const cell = boardCellFromPoint(e.clientX, e.clientY);
    if (!cell) return;
    const { r, c } = cell;

    if (draft.some((d) => d.r === r && d.c === c)) {
      recallOne(r, c);
      return;
    }
    if (state.board[r][c]) return;

    if (selectedRackIdx !== null) {
      placeTileAt(r, c, selectedRackIdx);
      return;
    }

    if (cursor && cursor.r === r && cursor.c === c) {
      cursor.dir = cursor.dir === 'H' ? 'V' : 'H';
    } else {
      cursor = { r, c, dir: cursor ? cursor.dir : 'H' };
    }
    renderBoard();
  });

  // Keyboard typing on board
  document.addEventListener('keydown', (e) => {
    if (!isCurrentHuman()) return;
    if (document.querySelector('.overlay.open') || document.querySelector('.sh-backdrop.open')) return;

    if (e.key === 'Escape') {
      recallDraft();
      cursor = null;
      renderBoard();
      return;
    }
    if (e.key === 'Enter' && draft.length > 0) {
      e.preventDefault();
      submitDraft();
      return;
    }
    if (e.key === 'Backspace' && draft.length > 0) {
      e.preventDefault();
      const last = draft.pop();
      cursor = { r: last.r, c: last.c, dir: cursor ? cursor.dir : 'H' };
      sfx.recall();
      renderBoard();
      renderRack();
      renderPreview();
      return;
    }
    if ((e.key === ' ' || e.key === 'Tab') && cursor) {
      e.preventDefault();
      cursor.dir = cursor.dir === 'H' ? 'V' : 'H';
      renderBoard();
      return;
    }

    if (/^[a-zA-Z]$/.test(e.key) && cursor) {
      const ch = e.key.toUpperCase();
      const rack = state.players[state.turn].rack;
      const used = new Set(draft.map((d) => d.rackIdx));
      let rIdx = rack.findIndex((t, i) => t === ch && !used.has(i));
      let chosen = ch;
      if (rIdx === -1) {
        rIdx = rack.findIndex((t, i) => t === '_' && !used.has(i));
      }
      if (rIdx === -1) {
        sfx.err();
        showToast(`No ${ch} tile in rack`);
        return;
      }
      // Find next open square at or after cursor
      let { r, c, dir } = cursor;
      while (r < 15 && c < 15 && (state.board[r][c] || draft.some((d) => d.r === r && d.c === c))) {
        if (dir === 'H') c++; else r++;
      }
      if (r >= 15 || c >= 15) return;
      placeTileAt(r, c, rIdx, chosen);
      if (dir === 'H') c++; else r++;
      while (r < 15 && c < 15 && (state.board[r][c] || draft.some((d) => d.r === r && d.c === c))) {
        if (dir === 'H') c++; else r++;
      }
      if (r < 15 && c < 15) cursor = { r, c, dir };
      renderBoard();
    }
  });

  // ---------- Modals & Actions ----------
  function openBlankModal() {
    const grid = $('#blank-letters');
    grid.innerHTML = '';
    for (let i = 0; i < 26; i++) {
      const ch = String.fromCharCode(65 + i);
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = ch;
      b.addEventListener('click', () => {
        $('#blank-modal').classList.remove('open');
        if (pendingBlankPlacement) {
          const p = pendingBlankPlacement;
          pendingBlankPlacement = null;
          placeTileAt(p.r, p.c, p.rackIdx, ch);
        }
      });
      grid.appendChild(b);
    }
    $('#blank-modal').classList.add('open');
  }

  $('#blank-cancel').addEventListener('click', () => {
    pendingBlankPlacement = null;
    $('#blank-modal').classList.remove('open');
  });

  function submitDraft() {
    if (!isCurrentHuman() || draft.length === 0) return;
    const res = Rules.applyPlay(state, draft, window.WORDS);
    if (!res.ok) {
      sfx.err();
      showToast(res.reason);
      return;
    }
    const pIdx = state.turn;
    const wordsStr = res.result.words.map((w) => `${w.word} (${w.score})`).join(', ');
    addLog(pIdx, wordsStr + (res.result.bingo ? ' ★ BINGO' : ''), res.result.score);
    if (res.result.bingo) { sfx.bingo(); showToast(`BINGO! +${res.result.score}`); }
    else sfx.play();
    state = res.state;
    afterMove(generation);
  }

  $('#btn-submit').addEventListener('click', submitDraft);
  $('#btn-recall').addEventListener('click', () => recallDraft(false));
  $('#btn-shuffle').addEventListener('click', () => {
    for (let i = rackOrder.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rackOrder[i], rackOrder[j]] = [rackOrder[j], rackOrder[i]];
    }
    renderRack();
  });

  $('#btn-pass').addEventListener('click', () => {
    if (!isCurrentHuman()) return;
    recallDraft(true);
    const pIdx = state.turn;
    const res = Rules.applyPass(state);
    if (res.ok) {
      addLog(pIdx, 'passed', 0);
      state = res.state;
      afterMove(generation);
    }
  });

  $('#btn-exchange').addEventListener('click', () => {
    if (!isCurrentHuman() || state.bag.length < Rules.MIN_BAG_EXCHANGE) return;
    exchangePicked.clear();
    const rack = state.players[state.turn].rack;
    const box = $('#exchange-rack');
    box.innerHTML = '';
    rack.forEach((ch, idx) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tile-btn' + (ch === '_' ? ' blank-tile' : '');
      b.innerHTML = `${ch === '_' ? '★' : ch}<sub>${ch === '_' ? 0 : Rules.TILE_VALUES[ch]}</sub>`;
      b.addEventListener('click', () => {
        if (exchangePicked.has(idx)) exchangePicked.delete(idx);
        else exchangePicked.add(idx);
        b.classList.toggle('picked', exchangePicked.has(idx));
        $('#exchange-confirm').disabled = exchangePicked.size === 0;
      });
      box.appendChild(b);
    });
    $('#exchange-confirm').disabled = true;
    $('#exchange-modal').classList.add('open');
  });

  $('#exchange-cancel').addEventListener('click', () => $('#exchange-modal').classList.remove('open'));
  $('#exchange-confirm').addEventListener('click', () => {
    $('#exchange-modal').classList.remove('open');
    const pIdx = state.turn;
    const res = Rules.applyExchange(state, Array.from(exchangePicked));
    if (res.ok) {
      addLog(pIdx, `exchanged ${res.count} tile${res.count > 1 ? 's' : ''}`, 0);
      state = res.state;
      afterMove(generation);
    } else {
      showToast(res.reason);
    }
  });

  $('#btn-hint').addEventListener('click', async () => {
    if (!isCurrentHuman()) return;
    const gen = generation;
    recallDraft(true);
    showToast('Finding best word…');
    const move = await AI.chooseMove(state, window.WORDS, 'hard', { shouldCancel: () => gen !== generation });
    if (gen !== generation || !move) return;
    if (move.type !== 'play') {
      showToast('No word play found — try exchanging or passing');
      return;
    }
    const rack = state.players[state.turn].rack;
    const used = new Set();
    for (const p of move.placements) {
      const idx = rack.findIndex((t, i) => t === p.tile && !used.has(i));
      if (idx !== -1) {
        used.add(idx);
        draft.push({ r: p.r, c: p.c, rackIdx: idx, tile: p.tile, letter: p.letter });
      }
    }
    renderBoard();
    renderRack();
    renderPreview();
    showToast(`Hint: +${move.score} pts`);
  });

  $('#btn-challenge').addEventListener('click', () => {
    if (!isCurrentHuman()) return;
    const pIdx = state.turn;
    const res = Rules.applyChallenge(state, window.WORDS);
    if (!res.ok) { showToast(res.reason); return; }
    if (res.upheld) {
      sfx.play();
      showToast(`Challenge upheld! (${res.invalidWords.join(', ')})`);
      addLog(pIdx, `challenged (${res.invalidWords.join(', ')}) — upheld!`, 0);
      state = res.state;
      renderAll();
    } else {
      sfx.err();
      showToast('Challenge failed — turn lost');
      addLog(pIdx, 'challenged — failed (lost turn)', 0);
      state = res.state;
      afterMove(generation);
    }
  });

  $('#bag-btn').addEventListener('click', () => {
    if (!state) return;
    const viewer = isCurrentHuman() ? state.turn : null;
    const counts = Rules.unseenTiles(state, viewer);
    $('#unseen-bag-count').textContent = String(state.bag.length);
    const grid = $('#unseen-grid');
    grid.innerHTML = '';
    const keys = Object.keys(Rules.TILE_COUNTS);
    for (const k of keys) {
      const div = document.createElement('div');
      div.className = 'unseen-item' + (counts[k] === 0 ? ' zero' : '');
      div.innerHTML = `<strong>${k === '_' ? '★' : k}</strong><span>${counts[k]}</span>`;
      grid.appendChild(div);
    }
    $('#unseen-modal').classList.add('open');
  });
  $('#unseen-close').addEventListener('click', () => $('#unseen-modal').classList.remove('open'));

  $('#handoff-ready').addEventListener('click', () => {
    handoffAckTurn = state.turn;
    $('#handoff-modal').classList.remove('open');
    startTurnTimer(generation);
  });

  $('#zoom-btn').addEventListener('click', () => {
    zoomed = !zoomed;
    $('#zoom-btn').setAttribute('aria-pressed', String(zoomed));
    $('#zoom-btn').textContent = zoomed ? '🔍 Reset' : '🔍 Zoom';
    renderBoard();
  });

  // ---------- Results & Confetti ----------
  function showResults() {
    clearTurnTimer();
    sfx.win();
    const order = state.winnerOrder || [0];
    const winner = state.players[order[0]];
    const tie = order.length > 1 && state.players[order[0]].score === state.players[order[1]].score;
    $('#result-title').textContent = tie ? 'It’s a Tie!' : `${winner.name} Wins!`;
    $('#result-reason').textContent = state.endReason === 'out'
      ? 'Game ended when a player emptied their rack and the bag.'
      : 'Game ended after 6 consecutive scoreless turns.';
    const list = $('#result-list');
    list.innerHTML = '';
    order.forEach((pIdx, rank) => {
      const li = document.createElement('li');
      li.innerHTML = `
        <span>#${rank + 1}</span>
        <span class="seat-dot" style="background:${PLAYER_COLORS[pIdx]}"></span>
        <span>${state.players[pIdx].name}</span>
        <strong>${state.players[pIdx].score}</strong>`;
      list.appendChild(li);
    });
    $('#result').classList.add('open');
    if (!REDUCED) startConfetti();
  }

  let confettiAnim = null;
  function startConfetti() {
    const canvas = $('#confetti');
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const cols = ['#195c47', '#ffca80', '#d9534f', '#2b6cb0', '#f6e3ba'];
    const parts = Array.from({ length: 80 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * 200,
      vx: (Math.random() - 0.5) * 3,
      vy: 2 + Math.random() * 4,
      r: 4 + Math.random() * 5,
      c: cols[Math.floor(Math.random() * cols.length)]
    }));
    const tick = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;
      for (const p of parts) {
        p.x += p.vx;
        p.y += p.vy;
        if (p.y < canvas.height + 20) alive = true;
        ctx.fillStyle = p.c;
        ctx.fillRect(p.x, p.y, p.r, p.r * 0.6);
      }
      if (alive) confettiAnim = requestAnimationFrame(tick);
    };
    confettiAnim = requestAnimationFrame(tick);
  }
  function stopConfetti() {
    if (confettiAnim) cancelAnimationFrame(confettiAnim);
    confettiAnim = null;
    const c = $('#confetti');
    if (c) c.getContext('2d').clearRect(0, 0, c.width, c.height);
  }

  // ---------- Wire Setup & Global Controls ----------
  function syncSoundButtons() {
    const icon = soundOn ? '🔊' : '🔇';
    ['#btn-sound-setup', '#btn-sound-game'].forEach((id) => {
      const b = $(id);
      b.textContent = icon;
      b.setAttribute('aria-pressed', String(soundOn));
    });
  }
  $('#btn-sound-setup').addEventListener('click', () => { soundOn = !soundOn; syncSoundButtons(); });
  $('#btn-sound-game').addEventListener('click', () => { soundOn = !soundOn; syncSoundButtons(); });

  $('#seg-count').querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      SETUP.count = +b.dataset.count;
      $('#seg-count').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      renderSeats();
    });
  });

  $('#seg-speed').querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      SETUP.speed = b.dataset.speed;
      $('#seg-speed').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    });
  });

  $('#speed-btn').addEventListener('click', () => {
    const order = ['slow', 'normal', 'fast'];
    SETUP.speed = order[(order.indexOf(SETUP.speed) + 1) % order.length];
    $('#speed-btn').textContent = SPEED_NAMES[SETUP.speed];
  });

  $('#btn-start').addEventListener('click', startGame);
  $('#btn-again').addEventListener('click', startGame);
  $('#btn-menu').addEventListener('click', returnToMenu);
  $('#btn-setup2').addEventListener('click', returnToMenu);

  // Init
  drawBoardGrid($('#hero-board'), [
    [7, 4, 'S'], [7, 5, 'C'], [7, 6, 'R'], [7, 7, 'A'], [7, 8, 'B'], [7, 9, 'B'], [7, 10, 'L'], [7, 11, 'E'],
    [5, 7, 'P'], [6, 7, 'L'], [8, 7, 'Y']
  ]);
  renderSeats();
  syncSoundButtons();
  GameHelp.init(window.ScrabbleHelp(() => ({
    autoCheck: $('#rule-autocheck').value === 'auto',
    turnTimer: +$('#rule-timer').value,
  })));
})();
