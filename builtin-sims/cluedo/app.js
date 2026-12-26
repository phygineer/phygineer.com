'use strict';

(() => {
  const $ = (s) => document.querySelector(s);
  const NS = 'http://www.w3.org/2000/svg';
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SPEEDS = { slow: 1.5, normal: 1, fast: 0.35 };
  const SPEED_LABEL = { slow: 'Calm', normal: 'Normal', fast: 'Fast' };

  const SETUP = {
    count: 4,
    speed: 'normal',
    rules: { ...Rules.DEFAULT_RULES },
    seats: Rules.SUSPECTS.map((s, i) => ({
      suspectId: s.id,
      name: s.name,
      type: i === 0 ? 'human' : 'computer',
      difficulty: 'normal',
    })),
  };

  let state = null;
  let gen = 0; // Incremented on menu/restart to cancel pending async AI turns & animations
  let soundOn = true;
  let audioCtx = null;
  let gestured = false;

  // Per-human notebook marks: { [playerIndex]: { [cardId]: { [colIdx]: ''|'yes'|'no'|'maybe' } } }
  let notebooks = {};
  let unlockedHuman = null; // For 2+ human pass-and-play privacy
  let pendingPrivacyAction = null;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pace = () => SPEEDS[SETUP.speed] * (REDUCED ? 0.3 : 1);

  // ---------- WebAudio ----------
  function unlockAudio() {
    gestured = true;
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* none */ }
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  }
  document.addEventListener('pointerdown', unlockAudio, true);
  document.addEventListener('keydown', unlockAudio, true);

  function beep(freq, dur = 0.07, type = 'triangle', vol = 0.04, delay = 0) {
    if (!soundOn || !audioCtx || !gestured) return;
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
    } catch { /* optional */ }
  }

  const sfx = {
    roll: () => { for (let i = 0; i < 5; i++) beep(240 + Math.random() * 180, 0.03, 'square', 0.02, i * 0.06); },
    step: () => beep(480, 0.03, 'triangle', 0.025),
    door: () => { beep(392, 0.08, 'sine', 0.04); beep(523, 0.1, 'sine', 0.04, 0.07); },
    suggest: () => { beep(440, 0.09, 'sine', 0.04); beep(554, 0.12, 'sine', 0.04, 0.08); },
    reveal: () => { beep(587, 0.09, 'sine', 0.045); beep(784, 0.15, 'sine', 0.045, 0.09); },
    elim: () => { beep(220, 0.15, 'sawtooth', 0.04); beep(165, 0.22, 'sawtooth', 0.04, 0.14); },
    win: () => [523, 659, 784, 1046].forEach((f, i) => beep(f, 0.2, 'sine', 0.05, i * 0.12)),
    err: () => beep(180, 0.1, 'square', 0.03),
  };

  // ---------- SVG Helpers & Artwork ----------
  function el(tag, attrs = {}, parent = null) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (parent) parent.append(n);
    return n;
  }

  function cardSVG(cardId) {
    const c = Rules.CARD_MAP[cardId];
    if (!c) return '';
    if (c.category === 'suspect') {
      const s = Rules.SUSPECT_MAP[cardId];
      return `<svg viewBox="0 0 60 60" aria-hidden="true">
        <circle cx="30" cy="30" r="26" fill="${s.color}" stroke="${s.dark}" stroke-width="2.5"/>
        <circle cx="30" cy="23" r="9" fill="#fff" fill-opacity="0.9"/>
        <path d="M15 47c2-9 9-13 15-13s13 4 15 13" fill="#fff" fill-opacity="0.9"/>
        <text x="30" y="26.5" text-anchor="middle" font-size="8" font-weight="800" fill="${s.dark}">${s.monogram}</text>
      </svg>`;
    }
    if (c.category === 'weapon') {
      const paths = {
        candlestick: '<path d="M27 14h6v5h-6zM23 21h14l-2 4h-10zM28 25h4v18h-4zM20 43h20v4H20z" fill="currentColor"/><circle cx="30" cy="10" r="3" fill="#d49b1a"/>',
        dagger: '<path d="M30 10l5 20-5 4-5-4zM22 33h16v3H22zM28 36h4v12h-4z" fill="currentColor"/>',
        lead_pipe: '<path d="M16 18h20a6 6 0 0 1 6 6v22h-6V24H16z" fill="currentColor"/>',
        revolver: '<path d="M14 22h28v6H28l-3 14h-6l2-14h-7zM32 18h6v4h-6z" fill="currentColor"/>',
        rope: '<path d="M22 14c8 0 16 6 16 14s-8 14-16 14c-5 0-8-3-8-7s4-7 9-7h10" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>',
        wrench: '<path d="M36 12a9 9 0 0 0-8 13L15 38l5 5 13-13a9 9 0 0 0 13-8l-6 4-4-4z" fill="currentColor"/>',
      };
      return `<svg viewBox="0 0 60 60" aria-hidden="true">${paths[cardId] || ''}</svg>`;
    }
    // room
    return `<svg viewBox="0 0 60 60" aria-hidden="true">
      <rect x="12" y="14" width="36" height="32" rx="4" fill="none" stroke="currentColor" stroke-width="3"/>
      <path d="M25 46V30h10v16" fill="currentColor" fill-opacity="0.35" stroke="currentColor" stroke-width="2"/>
      <circle cx="30" cy="22" r="3" fill="currentColor"/>
    </svg>`;
  }

  function drawBoard(svg, interactive = true) {
    svg.replaceChildren();
    const defs = el('defs', {}, svg);

    for (const s of Rules.SUSPECTS) {
      const g = el('radialGradient', { id: `${svg.id}-pawn-${s.id}`, cx: 0.35, cy: 0.3, r: 0.7 }, defs);
      el('stop', { offset: 0, 'stop-color': '#ffffff', 'stop-opacity': 0.9 }, g);
      el('stop', { offset: 0.25, 'stop-color': s.color }, g);
      el('stop', { offset: 1, 'stop-color': s.dark }, g);
    }

    const frame = el('linearGradient', { id: `${svg.id}-frame`, x1: 0, y1: 0, x2: 1, y2: 1 }, defs);
    el('stop', { offset: 0, 'stop-color': '#4c3d31' }, frame);
    el('stop', { offset: 1, 'stop-color': '#261e18' }, frame);

    const base = el('g', {}, svg);
    el('rect', { x: -0.3, y: -0.3, width: 24.6, height: 25.6, rx: 0.7, fill: `url(#${svg.id}-frame)` }, base);

    // Corridors
    for (let r = 0; r < Rules.ROWS; r++) {
      for (let c = 0; c < Rules.COLS; c++) {
        if (Rules.GRID[r][c].type === 'corridor') {
          el('rect', {
            x: c + 0.04, y: r + 0.04, width: 0.92, height: 0.92, rx: 0.12,
            fill: (r + c) % 2 === 0 ? 'var(--corridor)' : 'var(--corridor-alt)',
          }, base);
        }
      }
    }

    // Start squares
    for (const s of Rules.SUSPECTS) {
      const sp = Rules.START_POSITIONS[s.id];
      el('rect', {
        x: sp.c + 0.06, y: sp.r + 0.06, width: 0.88, height: 0.88, rx: 0.18,
        fill: s.color, 'fill-opacity': 0.88, stroke: '#fff', 'stroke-width': 0.06,
      }, base);
    }

    // Rooms
    const roomRects = {};
    for (const room of Rules.ROOMS) {
      const [r1, c1, r2, c2] = room.bounds;
      const w = c2 - c1 + 1;
      const h = r2 - r1 + 1;
      const g = el('g', {}, base);
      const rect = el('rect', {
        x: c1 + 0.08, y: r1 + 0.08, width: w - 0.16, height: h - 0.16, rx: 0.35,
        fill: 'var(--room-floor)', stroke: '#6c5a49', 'stroke-width': 0.14,
      }, g);
      roomRects[room.id] = rect;

      const cx = c1 + w / 2;
      const cy = r1 + h / 2;
      const txt = el('text', {
        x: cx, y: cy + 0.15, 'text-anchor': 'middle',
        fill: 'var(--ink)', 'font-size': Math.min(0.72, (w - 0.7) / (room.name.length * 0.8)), 'font-weight': 700,
        'font-family': 'Georgia, serif', opacity: 0.85, 'pointer-events': 'none',
      }, g);
      txt.textContent = room.name.toUpperCase();

      if (room.passage) {
        const destName = Rules.ROOM_MAP[room.passage].name;
        const pTxt = el('text', {
          x: cx, y: r2 - 0.35, 'text-anchor': 'middle',
          fill: 'var(--accent)', 'font-size': 0.48, 'font-weight': 700,
          'pointer-events': 'none',
        }, g);
        pTxt.textContent = `⇄ ${destName}`;
      }
    }

    // Central Cellar
    const [cr1, cc1, cr2, cc2] = Rules.CELLAR_BOUNDS;
    el('rect', {
      x: cc1 + 0.08, y: cr1 + 0.08, width: cc2 - cc1 + 0.84, height: cr2 - cr1 + 0.84, rx: 0.35,
      fill: '#231e19', stroke: '#8c6d46', 'stroke-width': 0.15,
    }, base);
    const cLabel = el('text', {
      x: (cc1 + cc2 + 1) / 2, y: (cr1 + cr2 + 1) / 2 + 0.2,
      'text-anchor': 'middle', fill: '#ffca80', 'font-size': 0.75,
      'font-weight': 800, 'font-family': 'Georgia, serif', 'letter-spacing': 0.08,
    }, base);
    cLabel.textContent = 'CASE FILE';

    // Doors
    for (const [[rr, rc], [cr, cc]] of Rules.DOORS) {
      const mx = (rc + cc + 1) / 2;
      const my = (rr + cr + 1) / 2;
      const horiz = rr !== cr;
      el('rect', {
        x: horiz ? mx - 0.38 : mx - 0.1,
        y: horiz ? my - 0.1 : my - 0.38,
        width: horiz ? 0.76 : 0.2,
        height: horiz ? 0.2 : 0.76,
        rx: 0.06,
        fill: '#d49b1a',
        stroke: '#fff',
        'stroke-width': 0.04,
      }, base);
    }

    const highlightLayer = el('g', {}, svg);
    const weaponLayer = el('g', { 'pointer-events': 'none' }, svg);
    const pawnLayer = el('g', { 'pointer-events': 'none' }, svg);

    return { roomRects, highlightLayer, weaponLayer, pawnLayer };
  }

  let boardLayers = null;

  function renderTokens() {
    if (!state || !boardLayers) return;
    const { weaponLayer, pawnLayer } = boardLayers;
    weaponLayer.replaceChildren();
    pawnLayer.replaceChildren();

    // Group pawns by room so multiple pawns in the same room arrange neatly
    const inRoom = {};
    for (const r of Rules.ROOMS) inRoom[r.id] = [];

    for (const s of Rules.SUSPECTS) {
      const pos = state.positions[s.id];
      if (pos.type === 'room') inRoom[pos.roomId].push(s.id);
    }

    // Draw weapon badges in rooms
    const weaponsInRoom = {};
    for (const r of Rules.ROOMS) weaponsInRoom[r.id] = [];
    for (const w of Rules.WEAPONS) {
      const rId = state.weaponRooms[w.id];
      if (rId) weaponsInRoom[rId].push(w);
    }
    for (const r of Rules.ROOMS) {
      const ws = weaponsInRoom[r.id];
      const [r1, c1] = r.bounds;
      ws.forEach((w, idx) => {
        const tx = c1 + 0.55 + (idx % 3) * 1.1;
        const ty = r1 + 0.55 + Math.floor(idx / 3) * 0.75;
        const g = el('g', {}, weaponLayer);
        el('rect', { x: tx - 0.35, y: ty - 0.25, width: 0.7, height: 0.5, rx: 0.12, fill: '#203932', opacity: 0.85 }, g);
        const t = el('text', { x: tx, y: ty + 0.1, 'text-anchor': 'middle', fill: '#ffca80', 'font-size': 0.32, 'font-weight': 700 }, g);
        t.textContent = w.name.slice(0, 3).toUpperCase();
      });
    }

    // Draw suspect pawns
    const activeSuspect = state.players[state.turn]?.suspectId;
    for (const s of Rules.SUSPECTS) {
      const pos = state.positions[s.id];
      let px, py;
      if (pos.type === 'corridor') {
        px = pos.c + 0.5;
        py = pos.r + 0.5;
      } else {
        const room = Rules.ROOM_MAP[pos.roomId];
        const [r1, c1, r2, c2] = room.bounds;
        const list = inRoom[pos.roomId];
        const idx = list.indexOf(s.id);
        const cols = Math.min(3, list.length);
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        px = (c1 + c2 + 1) / 2 + (col - (cols - 1) / 2) * 1.05;
        py = r1 + 1.15 + row * 1.05;
      }

      const g = el('g', { transform: `translate(${px}, ${py})` }, pawnLayer);
      if (s.id === activeSuspect && state.phase !== 'gameover') {
        el('circle', { r: 0.56, fill: 'none', stroke: '#fff', 'stroke-width': 0.1, opacity: 0.9 }, g);
      }
      el('circle', { r: 0.42, fill: `url(#board-pawn-${s.id})`, stroke: '#fff', 'stroke-width': 0.08 }, g);
      const t = el('text', { y: 0.13, 'text-anchor': 'middle', fill: '#fff', 'font-size': 0.33, 'font-weight': 800 }, g);
      t.textContent = s.monogram;
    }
  }

  function renderHighlights() {
    if (!state || !boardLayers) return;
    const { highlightLayer } = boardLayers;
    highlightLayer.replaceChildren();

    const p = state.players[state.turn];
    if (state.phase !== 'move' || p.type !== 'human') return;

    for (const [r, c] of state.reachable.cells) {
      const rect = el('rect', {
        x: c + 0.08, y: r + 0.08, width: 0.84, height: 0.84, rx: 0.16,
        fill: '#195c47', 'fill-opacity': 0.45, stroke: '#ffca80', 'stroke-width': 0.08,
        class: 'reach-cell',
      }, highlightLayer);
      rect.addEventListener('click', () => handleHumanMove({ type: 'corridor', r, c }));
    }

    for (const roomId of state.reachable.rooms) {
      const [r1, c1, r2, c2] = Rules.ROOM_MAP[roomId].bounds;
      const rect = el('rect', {
        x: c1 + 0.08, y: r1 + 0.08, width: c2 - c1 + 0.84, height: r2 - r1 + 0.84, rx: 0.35,
        fill: '#ffca80', 'fill-opacity': 0.28, stroke: '#ffca80', 'stroke-width': 0.18,
        class: 'reach-room',
      }, highlightLayer);
      rect.addEventListener('click', () => handleHumanMove({ type: 'room', roomId }));
    }
  }

  // ---------- Toast ----------
  let toastTimer = null;
  function showToast(msg, ms = 2200) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  // ---------- Setup UI ----------
  function renderSetup() {
    const seatsEl = $('#seats');
    seatsEl.replaceChildren();
    for (let i = 0; i < SETUP.count; i++) {
      const seat = SETUP.seats[i];
      const s = Rules.SUSPECT_MAP[seat.suspectId];
      const row = document.createElement('div');
      row.className = 'seat';
      row.style.setProperty('--c', s.color);
      row.innerHTML = `
        <div class="seat-badge">${s.monogram}</div>
        <div class="seat-name">${s.name}</div>
        <div class="seg" role="group" aria-label="${s.name} player type">
          <button type="button" data-val="human" class="${seat.type === 'human' ? 'on' : ''}">Human</button>
          <button type="button" data-val="easy" class="${seat.type === 'computer' && seat.difficulty === 'easy' ? 'on' : ''}">Easy</button>
          <button type="button" data-val="normal" class="${seat.type === 'computer' && seat.difficulty === 'normal' ? 'on' : ''}">Normal</button>
          <button type="button" data-val="hard" class="${seat.type === 'computer' && seat.difficulty === 'hard' ? 'on' : ''}">Hard</button>
        </div>
      `;
      row.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.dataset.val;
          if (val === 'human') {
            seat.type = 'human';
          } else {
            seat.type = 'computer';
            seat.difficulty = val;
          }
          renderSetup();
        });
      });
      seatsEl.append(row);
    }
  }

  // ---------- Privacy & Notebook ----------
  function humanCount() {
    return state ? state.players.filter((p) => p.type === 'human').length : 0;
  }

  function currentViewerIndex() {
    if (!state) return 0;
    const humans = state.players.map((p, i) => (p.type === 'human' ? i : -1)).filter((i) => i >= 0);
    if (humans.length === 0) return 0;
    if (humans.length === 1) return humans[0];
    if (unlockedHuman !== null) return unlockedHuman;
    return state.players[state.turn].type === 'human' ? state.turn : humans[0];
  }

  function needsPrivacyCover(targetPlayerIdx) {
    return humanCount() >= 2 && unlockedHuman !== targetPlayerIdx;
  }

  function requirePrivacy(targetPlayerIdx, title, desc, onUnlock) {
    if (!needsPrivacyCover(targetPlayerIdx)) {
      onUnlock();
      return;
    }
    const p = state.players[targetPlayerIdx];
    $('#priv-title').textContent = title || `Pass the device to ${p.name}`;
    $('#priv-desc').textContent = desc || `Make sure other players aren't looking before revealing ${p.name}'s private view.`;
    pendingPrivacyAction = () => {
      unlockedHuman = targetPlayerIdx;
      $('#privacy-overlay').classList.remove('open');
      onUnlock();
    };
    $('#privacy-overlay').classList.add('open');
  }

  function initNotebooks() {
    notebooks = {};
    state.players.forEach((_, idx) => {
      notebooks[idx] = {};
      for (const c of Rules.ALL_CARDS) {
        notebooks[idx][c.id] = {};
      }
    });
  }

  function syncAutoNotes(playerIdx) {
    if (!state.rules.autoNotes) return;
    const obs = Rules.getObservation(state, playerIdx);
    const nb = notebooks[playerIdx];

    // Own hand
    for (const c of Rules.ALL_CARDS) {
      if (obs.hand.includes(c.id)) {
        nb[c.id][playerIdx] = 'yes';
        for (let j = 0; j < obs.playerCount; j++) {
          if (j !== playerIdx) nb[c.id][j] = 'no';
        }
      } else {
        nb[c.id][playerIdx] = 'no';
      }
    }

    // Private reveals
    for (const rev of obs.privateReveals) {
      nb[rev.card][rev.fromPlayer] = 'yes';
      for (let j = 0; j < obs.playerCount; j++) {
        if (j !== rev.fromPlayer) nb[rev.card][j] = 'no';
      }
    }

    // Public passes
    for (const ev of obs.publicEvents) {
      if (ev.type === 'suggestion') {
        for (const p of ev.passedPlayers) {
          nb[ev.suspect][p] = 'no';
          nb[ev.weapon][p] = 'no';
          nb[ev.room][p] = 'no';
        }
      }
    }
  }

  function renderNotebook() {
    if (!state) return;
    const viewer = currentViewerIndex();
    const p = state.players[viewer];
    if (p.type === 'human') syncAutoNotes(viewer);

    $('#nb-owner').textContent = humanCount() >= 2 ? `${p.name}'s Notebook` : 'Detective Notebook';
    $('#chk-autonotes').checked = state.rules.autoNotes;

    if (humanCount() >= 2 && unlockedHuman !== viewer) {
      $('#nb-wrap').innerHTML = `<div style="text-align:center;padding:24px 10px;">
        <p style="color:var(--mut);margin-bottom:12px;">Private notebook hidden for pass-and-play.</p>
        <button class="cta" id="btn-unlock-nb" type="button">Unlock ${p.name}'s Notebook</button>
      </div>`;
      $('#btn-unlock-nb')?.addEventListener('click', () => {
        requirePrivacy(viewer, `Pass to ${p.name}`, null, () => { renderNotebook(); renderCards(); });
      });
      return;
    }

    const nb = notebooks[viewer];
    const markChar = { yes: '✓', no: '✕', maybe: '?' };
    const nextMark = { '': 'yes', yes: 'no', no: 'maybe', maybe: '' };

    const groups = [
      ['Suspects', Rules.SUSPECTS],
      ['Weapons', Rules.WEAPONS],
      ['Rooms', Rules.ROOMS],
    ];

    let html = `<table class="nb-table"><thead><tr><th>Card</th>`;
    state.players.forEach((pl) => {
      const s = Rules.SUSPECT_MAP[pl.suspectId];
      html += `<th title="${pl.name}" style="color:${s.color}">${s.monogram}</th>`;
    });
    html += `</tr></thead><tbody>`;

    for (const [label, list] of groups) {
      html += `<tr class="nb-cat"><td colspan="${state.players.length + 1}">${label}</td></tr>`;
      for (const item of list) {
        const rowMarks = state.players.map((_, i) => nb[item.id][i] || '');
        const hasYes = rowMarks.includes('yes');
        html += `<tr class="${hasYes ? 'nb-row-crossed' : ''}"><td>${item.name}</td>`;
        state.players.forEach((_, colIdx) => {
          const m = nb[item.id][colIdx] || '';
          html += `<td><button type="button" class="nb-cell" data-card="${item.id}" data-col="${colIdx}" data-mark="${m}" aria-label="${item.name} for ${state.players[colIdx].name}">${markChar[m] || ''}</button></td>`;
        });
        html += `</tr>`;
      }
    }
    html += `</tbody></table>`;
    const wrap = $('#nb-wrap');
    wrap.innerHTML = html;

    wrap.querySelectorAll('.nb-cell').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cardId = btn.dataset.card;
        const colIdx = Number(btn.dataset.col);
        const cur = nb[cardId][colIdx] || '';
        nb[cardId][colIdx] = nextMark[cur];
        renderNotebook();
      });
    });
  }

  function renderCards() {
    if (!state) return;
    const viewer = currentViewerIndex();
    const p = state.players[viewer];
    const wrap = $('#cards-wrap');

    if (p.type !== 'human') {
      wrap.innerHTML = `<p style="color:var(--mut);text-align:center;padding:20px;">All players are computers.</p>`;
      return;
    }

    if (humanCount() >= 2 && unlockedHuman !== viewer) {
      wrap.innerHTML = `<div style="text-align:center;padding:24px 10px;">
        <p style="color:var(--mut);margin-bottom:12px;">Private hand hidden for pass-and-play.</p>
        <button class="cta" id="btn-unlock-cards" type="button">Unlock ${p.name}'s Cards</button>
      </div>`;
      $('#btn-unlock-cards')?.addEventListener('click', () => {
        requirePrivacy(viewer, `Pass to ${p.name}`, null, () => { renderNotebook(); renderCards(); });
      });
      return;
    }

    const hand = state.hands[viewer];
    wrap.innerHTML = `<div class="hand-grid">${hand.map((id) => {
      const c = Rules.CARD_MAP[id];
      return `<div class="clue-card">${cardSVG(id)}<b>${c.name}</b><small>${c.category}</small></div>`;
    }).join('')}</div>`;
  }

  // ---------- HUD, Tray, Log ----------
  function renderHUD() {
    if (!state) return;
    const p = state.players[state.turn];
    const s = Rules.SUSPECT_MAP[p.suspectId];
    document.documentElement.style.setProperty('--turn', s.color);

    // Players list
    const plEl = $('#players');
    plEl.replaceChildren();
    state.players.forEach((pl, i) => {
      const ps = Rules.SUSPECT_MAP[pl.suspectId];
      const div = document.createElement('div');
      div.className = `player ${i === state.turn && state.phase !== 'gameover' ? 'on' : ''} ${state.eliminated[i] ? 'elim' : ''}`;
      div.style.setProperty('--c', ps.color);
      div.innerHTML = `
        <div class="dot">${ps.monogram}</div>
        <div class="pinfo"><b>${pl.name}</b><small>${pl.type === 'computer' ? `CPU (${pl.difficulty})` : 'Human'} · ${state.hands[i].length} cards</small></div>
      `;
      plEl.append(div);
    });

    // Dice display
    if (state.rules.quickMove) {
      $('#die1').textContent = '8';
      $('#die2').style.display = 'none';
    } else {
      $('#die2').style.display = 'grid';
      $('#die1').textContent = state.dice ? state.dice[0] : '•';
      $('#die2').textContent = state.dice ? state.dice[1] : '•';
    }

    // Status & tray
    let statusText = `${p.name}'s turn`;
    let subText = 'Choose an action';
    if (state.phase === 'gameover') {
      statusText = state.winner !== null ? `${state.players[state.winner].name} solved the case!` : 'Case unsolved';
      subText = 'Game over';
    } else if (state.phase === 'move') {
      const total = state.reachable.cells.length + state.reachable.rooms.length;
      statusText = `${p.name} rolled ${state.steps}`;
      subText = total > 0 ? 'Tap a highlighted square or room' : 'Blocked — no legal moves';
    } else if (state.phase === 'await_show') {
      const resp = state.players[state.pendingSuggestion.responder];
      statusText = `${resp.name} is checking cards`;
      subText = 'Waiting for a card to be shown';
    } else if (state.phase === 'post_move') {
      const pos = state.positions[p.suspectId];
      subText = pos.type === 'room' ? `In ${Rules.ROOM_MAP[pos.roomId].name}` : 'In corridor';
    }

    $('#status').textContent = statusText;
    $('#tray-title').textContent = `${p.name}'s turn`;
    $('#tray-sub').textContent = subText;

    // Tray actions
    const actEl = $('#tray-actions');
    actEl.replaceChildren();
    if (p.type === 'human' && state.phase !== 'gameover' && state.phase !== 'await_show') {
      const addBtn = (label, cls, fn) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = cls;
        b.textContent = label;
        b.addEventListener('click', fn);
        actEl.append(b);
      };

      if (state.phase === 'action') {
        addBtn(state.rules.quickMove ? 'Move 8 (Space)' : 'Roll Dice (Space)', 'cta', handleHumanRoll);
        const passage = Rules.canUsePassage(state);
        if (passage) {
          addBtn(`Passage → ${Rules.ROOM_MAP[passage].name}`, 'btn', handleHumanPassage);
        }
        if (Rules.canSuggestHere(state)) {
          addBtn('Suggest Here', 'btn', () => openPicker('suggest'));
        }
        addBtn('Accuse', 'btn', () => openPicker('accuse'));
      } else if (state.phase === 'move') {
        const total = state.reachable.cells.length + state.reachable.rooms.length;
        if (total === 0) {
          addBtn('No moves — End Turn', 'cta', handleHumanEndTurn);
        }
      } else if (state.phase === 'post_move') {
        if (Rules.canSuggestHere(state)) {
          addBtn('Make Suggestion', 'cta', () => openPicker('suggest'));
        }
        addBtn('Accuse', 'btn', () => openPicker('accuse'));
        addBtn('End Turn', Rules.canSuggestHere(state) ? 'btn' : 'cta', handleHumanEndTurn);
      }
    }

    // Public Log (never leaks private card names!)
    const logEl = $('#log');
    logEl.replaceChildren();
    const recent = state.publicEvents.slice(-30).reverse();
    for (const ev of recent) {
      const pl = state.players[ev.player];
      const ps = Rules.SUSPECT_MAP[pl.suspectId];
      const li = document.createElement('li');
      li.style.setProperty('--c', ps.color);
      let msg = '';
      if (ev.type === 'roll') msg = `${pl.name} rolled ${ev.steps}.`;
      else if (ev.type === 'passage') msg = `${pl.name} used the secret passage to ${Rules.ROOM_MAP[ev.to].name}.`;
      else if (ev.type === 'move') msg = ev.to.type === 'room' ? `${pl.name} entered ${Rules.ROOM_MAP[ev.to.roomId].name}.` : `${pl.name} moved along the corridor.`;
      else if (ev.type === 'suggestion') {
        const sName = Rules.SUSPECT_MAP[ev.suspect].name;
        const wName = Rules.WEAPON_MAP[ev.weapon].name;
        const rName = Rules.ROOM_MAP[ev.room].name;
        const ans = ev.shown ? `${state.players[ev.responder].name} showed a card.` : 'No one could show a card.';
        msg = `${pl.name} suggested ${sName}, ${wName}, ${rName}. ${ans}`;
      } else if (ev.type === 'accusation') {
        msg = ev.correct ? `${pl.name} made a CORRECT accusation!` : `${pl.name} made a wrong accusation and was eliminated.`;
      }
      li.innerHTML = `<i></i><span>${msg}</span>`;
      logEl.append(li);
    }
  }

  // ---------- Human Actions ----------
  async function handleHumanRoll() {
    if (!state || state.phase !== 'action' || state.players[state.turn].type !== 'human') return;
    const myGen = gen;
    sfx.roll();
    $('#die1').classList.add('rolling');
    $('#die2').classList.add('rolling');
    await sleep(REDUCED ? 60 : 320);
    if (myGen !== gen) return;
    $('#die1').classList.remove('rolling');
    $('#die2').classList.remove('rolling');

    state = Rules.rollDice(state);
    renderAll();
  }

  function handleHumanPassage() {
    if (!state || !Rules.canUsePassage(state)) return;
    sfx.door();
    state = Rules.useSecretPassage(state);
    showToast(`Used secret passage!`);
    renderAll();
  }

  function handleHumanMove(target) {
    if (!state || state.phase !== 'move') return;
    state = Rules.moveTo(state, target);
    if (target.type === 'room') sfx.door();
    else sfx.step();
    renderAll();
  }

  function handleHumanEndTurn() {
    if (!state || state.phase === 'gameover' || state.phase === 'await_show') return;
    state = Rules.endTurn(state);
    onTurnChanged();
  }

  // ---------- Picker Modal (Suggestion / Accusation) ----------
  let pickerMode = 'suggest';
  let pickSuspect = Rules.SUSPECTS[0].id;
  let pickWeapon = Rules.WEAPONS[0].id;
  let pickRoom = Rules.ROOMS[0].id;

  function openPicker(mode) {
    pickerMode = mode;
    const p = state.players[state.turn];
    const pos = state.positions[p.suspectId];
    $('#pick-title').textContent = mode === 'suggest' ? 'Make a Suggestion' : 'Final Accusation';
    $('#pick-desc').textContent = mode === 'suggest'
      ? `Suggesting in ${Rules.ROOM_MAP[pos.roomId].name}.`
      : 'Warning: a wrong accusation eliminates you from winning!';
    $('#pick-room-group').style.display = mode === 'accuse' ? 'grid' : 'none';

    const renderGrid = (containerId, items, current, onPick) => {
      const elGrid = $(containerId);
      elGrid.replaceChildren();
      for (const it of items) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `pick-btn ${it.id === current ? 'on' : ''}`;
        b.textContent = it.name;
        b.addEventListener('click', () => onPick(it.id));
        elGrid.append(b);
      }
    };

    const refresh = () => {
      renderGrid('#pick-suspects', Rules.SUSPECTS, pickSuspect, (id) => { pickSuspect = id; refresh(); });
      renderGrid('#pick-weapons', Rules.WEAPONS, pickWeapon, (id) => { pickWeapon = id; refresh(); });
      if (mode === 'accuse') {
        renderGrid('#pick-rooms', Rules.ROOMS, pickRoom, (id) => { pickRoom = id; refresh(); });
      }
    };
    refresh();
    $('#picker-overlay').classList.add('open');
  }

  $('#btn-pick-cancel').addEventListener('click', () => $('#picker-overlay').classList.remove('open'));
  $('#btn-pick-confirm').addEventListener('click', async () => {
    $('#picker-overlay').classList.remove('open');
    if (pickerMode === 'suggest') {
      sfx.suggest();
      state = Rules.makeSuggestion(state, pickSuspect, pickWeapon);
      renderAll();
      await handleSuggestionResolution();
    } else {
      await handleAccusation(pickSuspect, pickWeapon, pickRoom);
    }
  });

  // ---------- Suggestion Resolution & Card Reveal ----------
  async function handleSuggestionResolution() {
    const myGen = gen;
    if (state.phase !== 'await_show') {
      showToast('No one could show a card!');
      return;
    }

    const pending = state.pendingSuggestion;
    const resp = state.players[pending.responder];
    const sug = state.players[pending.suggester];

    if (resp.type === 'computer') {
      await sleep(500 * pace());
      if (myGen !== gen) return;
      const obs = Rules.getObservation(state, pending.responder);
      const card = AI.chooseShowCard(obs);
      state = Rules.resolveShowCard(state, card);
      renderAll();

      if (sug.type === 'human') {
        await showCardRevealModal(sug, resp, card);
      } else {
        showToast(`${resp.name} showed a card to ${sug.name}`);
      }
      return;
    }

    // Human responder must choose a card
    await new Promise((resolve) => {
      requirePrivacy(pending.responder, `Pass to ${resp.name}`, `${resp.name}, choose a card to show ${sug.name}.`, () => {
        const choices = $('#show-choices');
        choices.replaceChildren();
        $('#show-desc').textContent = `${sug.name} suggested ${Rules.SUSPECT_MAP[pending.suspect].name}, ${Rules.WEAPON_MAP[pending.weapon].name}, ${Rules.ROOM_MAP[pending.room].name}.`;
        for (const cardId of pending.matchingCards) {
          const c = Rules.CARD_MAP[cardId];
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'clue-card';
          btn.style.cursor = 'pointer';
          btn.innerHTML = `${cardSVG(cardId)}<b>${c.name}</b><small>${c.category}</small>`;
          btn.addEventListener('click', () => {
            $('#show-overlay').classList.remove('open');
            state = Rules.resolveShowCard(state, cardId);
            unlockedHuman = null; // Re-lock privacy before returning to suggester
            renderAll();
            resolve(cardId);
          });
          choices.append(btn);
        }
        $('#show-overlay').classList.add('open');
      });
    }).then(async (cardId) => {
      if (myGen !== gen) return;
      if (sug.type === 'human') {
        await showCardRevealModal(sug, resp, cardId);
      } else {
        showToast(`${resp.name} showed a card to ${sug.name}`);
      }
    });
  }

  function showCardRevealModal(suggester, responder, cardId) {
    const sugIdx = state.players.indexOf(suggester);
    return new Promise((resolve) => {
      requirePrivacy(sugIdx, `Pass back to ${suggester.name}`, `${responder.name} has a card to show you.`, () => {
        const c = Rules.CARD_MAP[cardId];
        $('#rev-title').textContent = 'Card Revealed';
        $('#rev-desc').textContent = `${responder.name} privately showed you:`;
        $('#flip-front').innerHTML = `<div class="clue-card" style="border:0;background:none;">${cardSVG(cardId)}<b>${c.name}</b><small>${c.category}</small></div>`;
        const fc = $('#flip-card');
        fc.classList.remove('flipped');
        $('#reveal-overlay').classList.add('open');
        setTimeout(() => { sfx.reveal(); fc.classList.add('flipped'); }, 120);

        const okBtn = $('#btn-rev-ok');
        const handler = () => {
          okBtn.removeEventListener('click', handler);
          $('#reveal-overlay').classList.remove('open');
          renderNotebook();
          resolve();
        };
        okBtn.addEventListener('click', handler);
      });
    });
  }

  async function handleAccusation(suspectId, weaponId, roomId) {
    const accuserIdx = state.turn;
    const accuser = state.players[accuserIdx];
    state = Rules.makeAccusation(state, suspectId, weaponId, roomId);
    renderAll();

    if (state.phase === 'gameover') {
      showResults();
      return;
    }

    // Wrong accusation
    sfx.elim();
    showToast(`${accuser.name} guessed wrong and is eliminated!`, 2600);
    if (accuser.type === 'human') {
      await new Promise((resolve) => {
        requirePrivacy(accuserIdx, `Private Reveal for ${accuser.name}`, 'You were eliminated. View the true Case File privately.', () => {
          $('#rev-title').textContent = 'Private Case File';
          $('#rev-desc').textContent = 'You are eliminated, but you still show cards when asked. The true solution is:';
          const sol = state.solution;
          $('#flip-front').innerHTML = `<div style="font-size:12px;display:grid;gap:4px;">
            <b>${Rules.SUSPECT_MAP[sol.suspect].name}</b>
            <b>${Rules.WEAPON_MAP[sol.weapon].name}</b>
            <b>${Rules.ROOM_MAP[sol.room].name}</b>
          </div>`;
          const fc = $('#flip-card');
          fc.classList.remove('flipped');
          $('#reveal-overlay').classList.add('open');
          setTimeout(() => fc.classList.add('flipped'), 120);
          const okBtn = $('#btn-rev-ok');
          const handler = () => {
            okBtn.removeEventListener('click', handler);
            $('#reveal-overlay').classList.remove('open');
            unlockedHuman = null;
            resolve();
          };
          okBtn.addEventListener('click', handler);
        });
      });
    }
    onTurnChanged();
  }

  // ---------- Turn Loop & AI ----------
  function onTurnChanged() {
    if (!state) return;
    const p = state.players[state.turn];
    if (humanCount() >= 2) {
      unlockedHuman = null;
    } else if (humanCount() === 1) {
      unlockedHuman = state.players.findIndex((pl) => pl.type === 'human');
    }
    renderAll();
    if (state.phase !== 'gameover' && p.type === 'computer') {
      runAITurn();
    }
  }

  async function runAITurn() {
    const myGen = gen;
    await sleep(450 * pace());
    if (myGen !== gen || !state || state.phase === 'gameover') return;

    const obs = Rules.getObservation(state, state.turn);
    const act = AI.chooseAction(obs);

    if (act.type === 'accuse') {
      await handleAccusation(act.suspect, act.weapon, act.room);
      return;
    }

    if (act.type === 'suggest') {
      sfx.suggest();
      state = Rules.makeSuggestion(state, act.suspect, act.weapon);
      renderAll();
      await handleSuggestionResolution();
      if (myGen !== gen || !state || state.phase === 'gameover') return;
    } else if (act.type === 'passage') {
      sfx.door();
      state = Rules.useSecretPassage(state);
      showToast(`${state.players[state.turn].name} used a secret passage!`);
      renderAll();
      await sleep(450 * pace());
      if (myGen !== gen) return;
    } else {
      sfx.roll();
      state = Rules.rollDice(state);
      renderAll();
      await sleep(500 * pace());
      if (myGen !== gen) return;

      const mv = AI.chooseMove(Rules.getObservation(state, state.turn));
      if (mv.type === 'endTurn') {
        state = Rules.endTurn(state);
        onTurnChanged();
        return;
      }
      state = Rules.moveTo(state, mv.target);
      if (mv.target.type === 'room') sfx.door();
      else sfx.step();
      renderAll();
      await sleep(450 * pace());
      if (myGen !== gen) return;
    }

    if (state.phase === 'post_move') {
      const post = AI.choosePostMove(Rules.getObservation(state, state.turn));
      if (post.type === 'accuse') {
        await handleAccusation(post.suspect, post.weapon, post.room);
        return;
      }
      if (post.type === 'suggest') {
        sfx.suggest();
        state = Rules.makeSuggestion(state, post.suspect, post.weapon);
        renderAll();
        await handleSuggestionResolution();
        if (myGen !== gen || !state || state.phase === 'gameover') return;
      }
      if (state.phase !== 'gameover' && state.phase !== 'action') {
        state = Rules.endTurn(state);
        onTurnChanged();
      }
    }
  }

  // ---------- Results & Confetti ----------
  function showResults() {
    if (state.winner !== null) {
      sfx.win();
      $('#result-title').textContent = `${state.players[state.winner].name} Solved It!`;
      $('#result-sub').textContent = 'The sealed Case File has been opened:';
      if (!REDUCED) launchConfetti();
    } else {
      sfx.elim();
      $('#result-title').textContent = 'Case Unsolved';
      $('#result-sub').textContent = 'All detectives were eliminated. Inside the Case File:';
    }

    const sol = state.solution;
    $('#case-cards').innerHTML = [sol.suspect, sol.weapon, sol.room].map((id) => {
      const c = Rules.CARD_MAP[id];
      return `<div class="clue-card">${cardSVG(id)}<b>${c.name}</b><small>${c.category}</small></div>`;
    }).join('');
    $('#result').classList.add('open');
  }

  function launchConfetti() {
    const canvas = $('#confetti');
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = Rules.SUSPECTS.map((s) => s.color);
    const parts = Array.from({ length: 90 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * 120,
      vx: (Math.random() - 0.5) * 4,
      vy: 2.5 + Math.random() * 4,
      r: 4 + Math.random() * 5,
      c: colors[Math.floor(Math.random() * colors.length)],
    }));
    const myGen = gen;
    let frames = 0;
    function tick() {
      if (myGen !== gen || frames++ > 180) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of parts) {
        p.x += p.vx;
        p.y += p.vy;
        ctx.fillStyle = p.c;
        ctx.fillRect(p.x, p.y, p.r, p.r * 1.4);
      }
      requestAnimationFrame(tick);
    }
    tick();
  }

  // ---------- Master Render & Lifecycle ----------
  function renderAll() {
    renderTokens();
    renderHighlights();
    renderHUD();
    renderNotebook();
    renderCards();
  }

  function startGame() {
    gen++;
    const specs = SETUP.seats.slice(0, SETUP.count);
    state = Rules.createState(specs, SETUP.rules);
    initNotebooks();
    unlockedHuman = humanCount() === 1 ? state.players.findIndex((p) => p.type === 'human') : null;

    $('#screen-setup').classList.remove('active');
    $('#screen-game').classList.add('active');
    $('#result').classList.remove('open');
    boardLayers = drawBoard($('#board'), true);
    onTurnChanged();
  }

  function backToMenu() {
    gen++;
    state = null;
    $('#privacy-overlay').classList.remove('open');
    $('#picker-overlay').classList.remove('open');
    $('#show-overlay').classList.remove('open');
    $('#reveal-overlay').classList.remove('open');
    $('#result').classList.remove('open');
    $('#screen-game').classList.remove('active');
    $('#screen-setup').classList.add('active');
  }

  // ---------- Wire Events ----------
  drawBoard($('#hero-board'), false);
  renderSetup();

  $('#seg-count').querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      SETUP.count = Number(b.dataset.count);
      $('#seg-count').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      renderSetup();
    });
  });

  $('#seg-speed').querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      SETUP.speed = b.dataset.speed;
      $('#seg-speed').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      $('#speed-btn').textContent = SPEED_LABEL[SETUP.speed];
    });
  });

  $('#speed-btn').addEventListener('click', () => {
    const order = ['slow', 'normal', 'fast'];
    SETUP.speed = order[(order.indexOf(SETUP.speed) + 1) % order.length];
    $('#speed-btn').textContent = SPEED_LABEL[SETUP.speed];
    $('#seg-speed').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.speed === SETUP.speed));
  });

  document.querySelectorAll('[data-rule]').forEach((chk) => {
    chk.checked = Boolean(SETUP.rules[chk.dataset.rule]);
    chk.addEventListener('change', () => {
      SETUP.rules[chk.dataset.rule] = chk.checked;
    });
  });

  $('#chk-autonotes').addEventListener('change', (e) => {
    if (state) {
      state.rules.autoNotes = e.target.checked;
      renderNotebook();
    }
  });

  const toggleSound = () => {
    soundOn = !soundOn;
    [$('#btn-sound-setup'), $('#btn-sound-game')].forEach((b) => {
      b.textContent = soundOn ? '🔊' : '🔇';
      b.setAttribute('aria-pressed', String(soundOn));
    });
  };
  $('#btn-sound-setup').addEventListener('click', toggleSound);
  $('#btn-sound-game').addEventListener('click', toggleSound);

  $('#btn-start').addEventListener('click', startGame);
  $('#btn-menu').addEventListener('click', backToMenu);
  $('#btn-again').addEventListener('click', startGame);
  $('#btn-setup2').addEventListener('click', backToMenu);
  $('#btn-priv-reveal').addEventListener('click', () => {
    if (pendingPrivacyAction) {
      const fn = pendingPrivacyAction;
      pendingPrivacyAction = null;
      fn();
    }
  });

  // Side tabs (desktop)
  $('#side-tabs').querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.stab;
      $('#side-tabs').querySelectorAll('button').forEach((b) => {
        b.classList.toggle('on', b === btn);
        b.setAttribute('aria-selected', String(b === btn));
      });
      document.querySelectorAll('.panel-pane').forEach((p) => p.classList.toggle('on', p.id === `pane-${tab}`));
    });
  });

  // Mobile tabs
  $('#mobile-tabs').querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.mview;
      $('#game-layout').dataset.mobileView = view;
      $('#mobile-tabs').querySelectorAll('button').forEach((b) => {
        b.classList.toggle('on', b === btn);
        b.setAttribute('aria-selected', String(b === btn));
      });
      if (view === 'notebook' || view === 'cards') {
        document.querySelectorAll('.panel-pane').forEach((p) => p.classList.toggle('on', p.id === `pane-${view}`));
      }
    });
  });

  // Keyboard play
  document.addEventListener('keydown', (e) => {
    if (!state || state.phase === 'gameover') return;
    if (e.key === ' ' && state.phase === 'action' && state.players[state.turn].type === 'human') {
      if (document.activeElement?.tagName !== 'BUTTON') {
        e.preventDefault();
        handleHumanRoll();
      }
    }
  });

  // Initialize Help Dialog
  GameHelp.init(window.CluedoHelp(() => (state ? state.rules : SETUP.rules)));
})();
