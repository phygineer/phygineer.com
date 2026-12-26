(function () {
  'use strict';

  const ROWS = 25;
  const COLS = 24;

  const SUSPECTS = [
    { id: 'crimson', name: 'Lady Crimson', short: 'Crimson', color: '#d63348', dark: '#7a1220', monogram: 'LC' },
    { id: 'ochre', name: 'Colonel Ochre', short: 'Ochre', color: '#d49b1a', dark: '#735004', monogram: 'CO' },
    { id: 'ivory', name: 'Doctor Ivory', short: 'Ivory', color: '#8a959e', dark: '#3e474f', monogram: 'DI' },
    { id: 'emerald', name: 'Reverend Emerald', short: 'Emerald', color: '#1d8f5a', dark: '#0b4a2c', monogram: 'RE' },
    { id: 'azure', name: 'Baroness Azure', short: 'Azure', color: '#2a6fdb', dark: '#113a7d', monogram: 'BA' },
    { id: 'violet', name: 'Professor Violet', short: 'Violet', color: '#8142b8', dark: '#441a69', monogram: 'PV' },
  ];

  const WEAPONS = [
    { id: 'candlestick', name: 'Candlestick' },
    { id: 'dagger', name: 'Dagger' },
    { id: 'lead_pipe', name: 'Lead Pipe' },
    { id: 'revolver', name: 'Revolver' },
    { id: 'rope', name: 'Rope' },
    { id: 'wrench', name: 'Wrench' },
  ];

  const ROOMS = [
    { id: 'study', name: 'Study', bounds: [0, 0, 3, 6], passage: 'kitchen' },
    { id: 'hall', name: 'Grand Hall', bounds: [0, 9, 6, 14], passage: null },
    { id: 'lounge', name: 'Lounge', bounds: [0, 17, 5, 23], passage: 'conservatory' },
    { id: 'library', name: 'Library', bounds: [6, 0, 10, 6], passage: null },
    { id: 'billiard', name: 'Billiard Room', bounds: [12, 0, 16, 5], passage: null },
    { id: 'dining', name: 'Dining Room', bounds: [9, 16, 15, 23], passage: null },
    { id: 'conservatory', name: 'Conservatory', bounds: [19, 0, 24, 5], passage: 'lounge' },
    { id: 'ballroom', name: 'Ballroom', bounds: [17, 8, 23, 15], passage: null },
    { id: 'kitchen', name: 'Kitchen', bounds: [18, 18, 24, 23], passage: 'study' },
  ];

  const CELLAR_BOUNDS = [9, 9, 14, 13];

  // Explicit door pairs: [[roomR, roomC], [corridorR, corridorC], roomId]
  const DOORS = [
    [[3, 6], [4, 6], 'study'],
    [[4, 9], [4, 8], 'hall'],
    [[6, 11], [7, 11], 'hall'],
    [[6, 12], [7, 12], 'hall'],
    [[5, 17], [6, 17], 'lounge'],
    [[8, 6], [8, 7], 'library'],
    [[10, 3], [11, 3], 'library'],
    [[12, 1], [11, 1], 'billiard'],
    [[15, 5], [15, 6], 'billiard'],
    [[9, 17], [8, 17], 'dining'],
    [[12, 16], [12, 15], 'dining'],
    [[19, 5], [19, 6], 'conservatory'],
    [[17, 9], [16, 9], 'ballroom'],
    [[17, 14], [16, 14], 'ballroom'],
    [[19, 8], [19, 7], 'ballroom'],
    [[19, 15], [19, 16], 'ballroom'],
    [[18, 19], [17, 19], 'kitchen'],
  ];

  const START_POSITIONS = {
    crimson: { r: 24, c: 7 },
    ochre: { r: 0, c: 16 },
    ivory: { r: 24, c: 16 },
    emerald: { r: 17, c: 0 },
    azure: { r: 17, c: 23 },
    violet: { r: 5, c: 0 },
  };

  const ALL_CARDS = [
    ...SUSPECTS.map((s) => ({ id: s.id, name: s.name, category: 'suspect' })),
    ...WEAPONS.map((w) => ({ id: w.id, name: w.name, category: 'weapon' })),
    ...ROOMS.map((r) => ({ id: r.id, name: r.name, category: 'room' })),
  ];

  const CARD_MAP = Object.fromEntries(ALL_CARDS.map((c) => [c.id, c]));
  const ROOM_MAP = Object.fromEntries(ROOMS.map((r) => [r.id, r]));
  const SUSPECT_MAP = Object.fromEntries(SUSPECTS.map((s) => [s.id, s]));
  const WEAPON_MAP = Object.fromEntries(WEAPONS.map((w) => [w.id, w]));

  const DEFAULT_RULES = {
    cpuAccuseCertain: true,
    quickMove: false,
    autoNotes: true,
  };

  // Build static 24x25 grid data
  const GRID = (() => {
    const g = Array.from({ length: ROWS }, () =>
      Array.from({ length: COLS }, () => ({ type: 'corridor', roomId: null }))
    );
    for (const room of ROOMS) {
      const [r1, c1, r2, c2] = room.bounds;
      for (let r = r1; r <= r2; r++) {
        for (let c = c1; c <= c2; c++) {
          g[r][c] = { type: 'room', roomId: room.id };
        }
      }
    }
    const [cr1, cc1, cr2, cc2] = CELLAR_BOUNDS;
    for (let r = cr1; r <= cr2; r++) {
      for (let c = cc1; c <= cc2; c++) {
        g[r][c] = { type: 'wall', roomId: null };
      }
    }
    return g;
  })();

  // Lookup maps for fast door traversal
  const DOOR_FROM_CORRIDOR = new Map();
  const DOORS_OF_ROOM = Object.fromEntries(ROOMS.map((r) => [r.id, []]));
  for (const [[rr, rc], [cr, cc], roomId] of DOORS) {
    const key = `${cr},${cc}`;
    if (!DOOR_FROM_CORRIDOR.has(key)) DOOR_FROM_CORRIDOR.set(key, []);
    DOOR_FROM_CORRIDOR.get(key).push({ roomId, roomCell: [rr, rc], corridorCell: [cr, cc] });
    DOORS_OF_ROOM[roomId].push({ roomCell: [rr, rc], corridorCell: [cr, cc] });
  }

  function shuffle(arr, rng = Math.random) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function normalizePlayers(playerSpecs) {
    if (!Array.isArray(playerSpecs) || playerSpecs.length < 3 || playerSpecs.length > 6) {
      throw new Error('Cluedo requires 3 to 6 players.');
    }
    return playerSpecs.map((spec, idx) => {
      if (typeof spec === 'string') {
        const s = SUSPECT_MAP[spec];
        if (!s) throw new Error(`Unknown suspect: ${spec}`);
        return { id: s.id, name: s.name, suspectId: s.id, type: 'human', difficulty: 'normal', seatIndex: idx };
      }
      const s = SUSPECT_MAP[spec.suspectId || spec.id];
      if (!s) throw new Error(`Unknown suspect: ${spec.suspectId || spec.id}`);
      return {
        id: s.id,
        name: spec.name || s.name,
        suspectId: s.id,
        type: spec.type === 'computer' ? 'computer' : 'human',
        difficulty: spec.difficulty || 'normal',
        seatIndex: idx,
      };
    });
  }

  function createState(playerSpecs, rules = {}, rng = Math.random) {
    const players = normalizePlayers(playerSpecs);
    const mergedRules = { ...DEFAULT_RULES, ...rules };

    const suspectsShuffled = shuffle(SUSPECTS.map((s) => s.id), rng);
    const weaponsShuffled = shuffle(WEAPONS.map((w) => w.id), rng);
    const roomsShuffled = shuffle(ROOMS.map((r) => r.id), rng);

    const solution = {
      suspect: suspectsShuffled[0],
      weapon: weaponsShuffled[0],
      room: roomsShuffled[0],
    };

    const remaining = shuffle([
      ...suspectsShuffled.slice(1),
      ...weaponsShuffled.slice(1),
      ...roomsShuffled.slice(1),
    ], rng);

    const hands = Array.from({ length: players.length }, () => []);
    remaining.forEach((cardId, i) => {
      hands[i % players.length].push(cardId);
    });

    const positions = {};
    for (const s of SUSPECTS) {
      const start = START_POSITIONS[s.id];
      positions[s.id] = { type: 'corridor', r: start.r, c: start.c };
    }

    // Place weapons in distinct rooms initially for visual richness
    const weaponRooms = {};
    WEAPONS.forEach((w, idx) => {
      weaponRooms[w.id] = ROOMS[idx].id;
    });

    return {
      players,
      rules: mergedRules,
      solution,
      hands,
      positions,
      weaponRooms,
      turn: 0,
      turnNum: 1,
      phase: 'action',
      dice: null,
      steps: 0,
      reachable: { cells: [], rooms: [], paths: {} },
      eliminated: players.map(() => false),
      movedBySuggestion: players.map(() => false),
      suggestedThisTurn: false,
      pendingSuggestion: null,
      publicEvents: [],
      privateReveals: [],
      winner: null,
      endReason: null,
    };
  }

  function cloneState(state) {
    return JSON.parse(JSON.stringify(state));
  }

  function isOccupiedCorridor(state, r, c, ignoreSuspectId = null) {
    for (const s of SUSPECTS) {
      if (s.id === ignoreSuspectId) continue;
      const pos = state.positions[s.id];
      if (pos.type === 'corridor' && pos.r === r && pos.c === c) return true;
    }
    return false;
  }

  function computeReachable(state, suspectId, maxSteps) {
    const startPos = state.positions[suspectId];
    const visited = new Map(); // "r,c" -> { dist, path }
    const queue = [];
    const reachableCells = [];
    const reachableRooms = new Set();
    const paths = {};
    const forbiddenRoom = startPos.type === 'room' ? startPos.roomId : null;

    if (startPos.type === 'corridor') {
      const key = `${startPos.r},${startPos.c}`;
      visited.set(key, { dist: 0, path: [[startPos.r, startPos.c]] });
      queue.push({ r: startPos.r, c: startPos.c, dist: 0, path: [[startPos.r, startPos.c]] });
    } else {
      // Starting in a room: step out through any door onto an unoccupied corridor cell at dist 1
      for (const door of DOORS_OF_ROOM[startPos.roomId]) {
        const [cr, cc] = door.corridorCell;
        if (isOccupiedCorridor(state, cr, cc, suspectId)) continue;
        const key = `${cr},${cc}`;
        const p = [[cr, cc]];
        if (!visited.has(key)) {
          visited.set(key, { dist: 1, path: p });
          reachableCells.push([cr, cc]);
          paths[key] = p;
          if (1 < maxSteps) {
            queue.push({ r: cr, c: cc, dist: 1, path: p });
          }
        }
      }
    }

    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      // Check doors from this corridor cell into rooms
      const curKey = `${cur.r},${cur.c}`;
      const doors = DOOR_FROM_CORRIDOR.get(curKey);
      if (doors && cur.dist < maxSteps) {
        for (const d of doors) {
          if (d.roomId === forbiddenRoom) continue;
          if (!reachableRooms.has(d.roomId)) {
            reachableRooms.add(d.roomId);
            paths[`room:${d.roomId}`] = cur.path;
          }
        }
      }

      if (cur.dist >= maxSteps) continue;

      for (const [dr, dc] of dirs) {
        const nr = cur.r + dr;
        const nc = cur.c + dc;
        if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
        const cell = GRID[nr][nc];
        if (cell.type !== 'corridor') continue;
        if (isOccupiedCorridor(state, nr, nc, suspectId)) continue;
        const nKey = `${nr},${nc}`;
        if (visited.has(nKey)) continue;
        const nextPath = [...cur.path, [nr, nc]];
        visited.set(nKey, { dist: cur.dist + 1, path: nextPath });
        reachableCells.push([nr, nc]);
        paths[nKey] = nextPath;
        queue.push({ r: nr, c: nc, dist: cur.dist + 1, path: nextPath });
      }
    }

    return {
      cells: reachableCells,
      rooms: Array.from(reachableRooms),
      paths,
    };
  }

  function canUsePassage(state) {
    if (state.phase !== 'action') return null;
    const player = state.players[state.turn];
    const pos = state.positions[player.suspectId];
    if (pos.type !== 'room') return null;
    return ROOM_MAP[pos.roomId].passage;
  }

  function canSuggestHere(state) {
    if (state.suggestedThisTurn) return false;
    const player = state.players[state.turn];
    const pos = state.positions[player.suspectId];
    if (pos.type !== 'room') return false;
    if (state.phase === 'post_move') return true;
    if (state.phase === 'action' && state.movedBySuggestion[state.turn]) return true;
    return false;
  }

  function rollDice(state, rngOrValues) {
    if (state.phase !== 'action') throw new Error('Cannot roll right now.');
    const next = cloneState(state);
    let d1, d2, steps;
    if (next.rules.quickMove) {
      d1 = 4;
      d2 = 4;
      steps = 8;
    } else if (Array.isArray(rngOrValues)) {
      d1 = rngOrValues[0];
      d2 = rngOrValues[1];
      steps = d1 + d2;
    } else {
      const r = typeof rngOrValues === 'function' ? rngOrValues : Math.random;
      d1 = Math.floor(r() * 6) + 1;
      d2 = Math.floor(r() * 6) + 1;
      steps = d1 + d2;
    }

    const player = next.players[next.turn];
    next.dice = [d1, d2];
    next.steps = steps;
    next.reachable = computeReachable(next, player.suspectId, steps);
    next.phase = 'move';
    next.publicEvents.push({
      turnNum: next.turnNum,
      type: 'roll',
      player: next.turn,
      dice: [d1, d2],
      steps,
    });
    return next;
  }

  function useSecretPassage(state) {
    const destRoom = canUsePassage(state);
    if (!destRoom) throw new Error('No secret passage available here.');
    const next = cloneState(state);
    const player = next.players[next.turn];
    const fromRoom = next.positions[player.suspectId].roomId;
    next.positions[player.suspectId] = { type: 'room', roomId: destRoom };
    next.movedBySuggestion[next.turn] = false;
    next.phase = 'post_move';
    next.reachable = { cells: [], rooms: [], paths: {} };
    next.publicEvents.push({
      turnNum: next.turnNum,
      type: 'passage',
      player: next.turn,
      from: fromRoom,
      to: destRoom,
    });
    return next;
  }

  function moveTo(state, target) {
    if (state.phase !== 'move') throw new Error('Not in move phase.');
    const player = state.players[state.turn];
    const next = cloneState(state);

    if (target.type === 'corridor') {
      const ok = next.reachable.cells.some(([r, c]) => r === target.r && c === target.c);
      if (!ok) throw new Error('That square is not reachable.');
      next.positions[player.suspectId] = { type: 'corridor', r: target.r, c: target.c };
      next.movedBySuggestion[next.turn] = false;
      next.phase = 'post_move';
      next.publicEvents.push({
        turnNum: next.turnNum,
        type: 'move',
        player: next.turn,
        to: { type: 'corridor', r: target.r, c: target.c },
      });
      return next;
    }

    if (target.type === 'room') {
      const ok = next.reachable.rooms.includes(target.roomId);
      if (!ok) throw new Error('That room is not reachable.');
      next.positions[player.suspectId] = { type: 'room', roomId: target.roomId };
      next.movedBySuggestion[next.turn] = false;
      next.phase = 'post_move';
      next.publicEvents.push({
        turnNum: next.turnNum,
        type: 'move',
        player: next.turn,
        to: { type: 'room', roomId: target.roomId },
      });
      return next;
    }

    throw new Error('Invalid move target.');
  }

  function makeSuggestion(state, suspectId, weaponId) {
    if (!canSuggestHere(state)) throw new Error('Cannot make a suggestion right now.');
    if (!SUSPECT_MAP[suspectId]) throw new Error('Invalid suspect.');
    if (!WEAPON_MAP[weaponId]) throw new Error('Invalid weapon.');

    const next = cloneState(state);
    const suggester = next.turn;
    const roomId = next.positions[next.players[suggester].suspectId].roomId;

    // Move suggested suspect and weapon into the room
    const prevSuspectPos = next.positions[suspectId];
    const movedFromOutside = prevSuspectPos.type !== 'room' || prevSuspectPos.roomId !== roomId;
    next.positions[suspectId] = { type: 'room', roomId };
    next.weaponRooms[weaponId] = roomId;

    // If that suspect belongs to another player and was moved from outside, mark movedBySuggestion
    const suspectOwner = next.players.findIndex((p) => p.suspectId === suspectId);
    if (suspectOwner !== -1 && suspectOwner !== suggester && movedFromOutside) {
      next.movedBySuggestion[suspectOwner] = true;
    }

    next.suggestedThisTurn = true;
    next.movedBySuggestion[suggester] = false;

    const n = next.players.length;
    const queried = [suspectId, weaponId, roomId];
    const passedPlayers = [];
    let responder = null;
    let matchingCards = [];

    for (let offset = 1; offset < n; offset++) {
      const idx = (suggester + offset) % n;
      const matches = next.hands[idx].filter((c) => queried.includes(c));
      if (matches.length > 0) {
        responder = idx;
        matchingCards = matches;
        break;
      }
      passedPlayers.push(idx);
    }

    if (responder !== null) {
      next.phase = 'await_show';
      next.pendingSuggestion = {
        suggester,
        suspect: suspectId,
        weapon: weaponId,
        room: roomId,
        responder,
        matchingCards,
        passedPlayers,
      };
    } else {
      next.phase = 'post_move';
      next.pendingSuggestion = null;
      next.publicEvents.push({
        turnNum: next.turnNum,
        type: 'suggestion',
        player: suggester,
        suspect: suspectId,
        weapon: weaponId,
        room: roomId,
        passedPlayers,
        responder: null,
        shown: false,
      });
    }

    return next;
  }

  function resolveShowCard(state, cardId) {
    if (state.phase !== 'await_show' || !state.pendingSuggestion) {
      throw new Error('No pending suggestion to answer.');
    }
    const pending = state.pendingSuggestion;
    if (!pending.matchingCards.includes(cardId)) {
      throw new Error('Chosen card does not match the suggestion.');
    }

    const next = cloneState(state);
    next.privateReveals.push({
      turnNum: next.turnNum,
      toPlayer: pending.suggester,
      fromPlayer: pending.responder,
      card: cardId,
    });
    next.publicEvents.push({
      turnNum: next.turnNum,
      type: 'suggestion',
      player: pending.suggester,
      suspect: pending.suspect,
      weapon: pending.weapon,
      room: pending.room,
      passedPlayers: pending.passedPlayers,
      responder: pending.responder,
      shown: true,
    });
    next.pendingSuggestion = null;
    next.phase = 'post_move';
    return next;
  }

  function makeAccusation(state, suspectId, weaponId, roomId) {
    if (state.phase === 'gameover' || state.phase === 'await_show') {
      throw new Error('Cannot accuse right now.');
    }
    if (state.eliminated[state.turn]) {
      throw new Error('Eliminated players cannot accuse.');
    }
    if (!SUSPECT_MAP[suspectId] || !WEAPON_MAP[weaponId] || !ROOM_MAP[roomId]) {
      throw new Error('Invalid accusation cards.');
    }

    const next = cloneState(state);
    const accuser = next.turn;
    const correct =
      next.solution.suspect === suspectId &&
      next.solution.weapon === weaponId &&
      next.solution.room === roomId;

    next.publicEvents.push({
      turnNum: next.turnNum,
      type: 'accusation',
      player: accuser,
      suspect: suspectId,
      weapon: weaponId,
      room: roomId,
      correct,
    });

    if (correct) {
      next.winner = accuser;
      next.endReason = 'accusation';
      next.phase = 'gameover';
      return next;
    }

    // Wrong accusation: player is eliminated, privately learns solution
    next.eliminated[accuser] = true;
    if (next.eliminated.every(Boolean)) {
      next.winner = null;
      next.endReason = 'all_eliminated';
      next.phase = 'gameover';
      return next;
    }

    // Advance turn immediately to next active player
    return advanceTurn(next);
  }

  function advanceTurn(state) {
    const next = cloneState(state);
    const n = next.players.length;
    let nextTurn = (next.turn + 1) % n;
    for (let i = 0; i < n; i++) {
      if (!next.eliminated[nextTurn]) break;
      nextTurn = (nextTurn + 1) % n;
    }
    next.turn = nextTurn;
    next.turnNum += 1;
    next.phase = 'action';
    next.dice = null;
    next.steps = 0;
    next.reachable = { cells: [], rooms: [], paths: {} };
    next.suggestedThisTurn = false;
    next.pendingSuggestion = null;
    return next;
  }

  function endTurn(state) {
    if (state.phase === 'gameover' || state.phase === 'await_show') {
      throw new Error('Cannot end turn right now.');
    }
    const next = cloneState(state);
    next.movedBySuggestion[next.turn] = false;
    return advanceTurn(next);
  }

  /**
   * Build a strictly sanitized observation for `playerIndex`.
   * Never exposes `solution`, other players' hands, or private reveals meant for other players.
   */
  function getObservation(state, playerIndex) {
    if (playerIndex < 0 || playerIndex >= state.players.length) {
      throw new Error('Invalid player index.');
    }
    return {
      playerIndex,
      playerCount: state.players.length,
      players: state.players.map((p, i) => ({
        id: p.id,
        name: p.name,
        suspectId: p.suspectId,
        type: p.type,
        difficulty: p.difficulty,
        eliminated: state.eliminated[i],
        handSize: state.hands[i].length,
      })),
      hand: state.hands[playerIndex].slice(),
      handSizes: state.hands.map((h) => h.length),
      positions: JSON.parse(JSON.stringify(state.positions)),
      weaponRooms: { ...state.weaponRooms },
      turn: state.turn,
      turnNum: state.turnNum,
      phase: state.phase,
      dice: state.dice ? state.dice.slice() : null,
      steps: state.steps,
      reachable: JSON.parse(JSON.stringify(state.reachable)),
      movedBySuggestion: state.movedBySuggestion[playerIndex],
      suggestedThisTurn: state.suggestedThisTurn,
      rules: { ...state.rules },
      publicEvents: state.publicEvents.map((e) => ({ ...e })),
      privateReveals: state.privateReveals
        .filter((r) => r.toPlayer === playerIndex || r.fromPlayer === playerIndex)
        .map((r) => ({ ...r })),
      pendingResponse:
        state.phase === 'await_show' &&
        state.pendingSuggestion &&
        state.pendingSuggestion.responder === playerIndex
          ? {
              suggester: state.pendingSuggestion.suggester,
              suspect: state.pendingSuggestion.suspect,
              weapon: state.pendingSuggestion.weapon,
              room: state.pendingSuggestion.room,
              matchingCards: state.pendingSuggestion.matchingCards.slice(),
            }
          : null,
      winner: state.winner,
      endReason: state.endReason,
    };
  }

  const Rules = {
    ROWS,
    COLS,
    SUSPECTS,
    WEAPONS,
    ROOMS,
    CELLAR_BOUNDS,
    DOORS,
    DOORS_OF_ROOM,
    DOOR_FROM_CORRIDOR,
    START_POSITIONS,
    ALL_CARDS,
    CARD_MAP,
    ROOM_MAP,
    SUSPECT_MAP,
    WEAPON_MAP,
    DEFAULT_RULES,
    GRID,
    createState,
    cloneState,
    computeReachable,
    canUsePassage,
    canSuggestHere,
    rollDice,
    useSecretPassage,
    moveTo,
    makeSuggestion,
    resolveShowCard,
    makeAccusation,
    endTurn,
    getObservation,
  };

  if (typeof window !== 'undefined') window.Rules = Rules;
  if (typeof module !== 'undefined') module.exports = Rules;
})();
