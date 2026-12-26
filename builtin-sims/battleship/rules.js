'use strict';
/* Pure Battleship game rules: no DOM, no timers, deterministic with injected rng. */
(() => {
  const GRID_SIZE = 10;
  const ROWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
  const COLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  const SHIPS = [
    { id: 'carrier', name: 'Carrier', length: 5 },
    { id: 'battleship', name: 'Battleship', length: 4 },
    { id: 'cruiser', name: 'Cruiser', length: 3 },
    { id: 'submarine', name: 'Submarine', length: 3 },
    { id: 'destroyer', name: 'Destroyer', length: 2 },
  ];

  const DEFAULT_RULES = {
    shipsMayTouch: true,
    announceSunk: true,
    shootAgainOnHit: false,
    salvoMode: false,
  };

  /**
   * Normalize house rules. Shoot-again and salvo mode cannot both be enabled;
   * if both are passed as true, salvoMode takes precedence and shootAgainOnHit is disabled.
   */
  function normalizeRules(rules = {}) {
    const out = { ...DEFAULT_RULES, ...rules };
    out.shipsMayTouch = Boolean(out.shipsMayTouch);
    out.announceSunk = Boolean(out.announceSunk);
    out.salvoMode = Boolean(out.salvoMode);
    out.shootAgainOnHit = Boolean(out.shootAgainOnHit);
    if (out.salvoMode && out.shootAgainOnHit) {
      out.shootAgainOnHit = false;
    }
    return out;
  }

  /** Validate a rules object and explain any conflict. */
  function validateRules(rules = {}) {
    if (rules.salvoMode && rules.shootAgainOnHit) {
      return {
        valid: false,
        reason: 'Shoot again after a hit and Salvo mode cannot both be enabled.',
      };
    }
    return { valid: true, reason: '' };
  }

  function inBounds(r, c) {
    return Number.isInteger(r) && Number.isInteger(c) && r >= 0 && r < GRID_SIZE && c >= 0 && c < GRID_SIZE;
  }

  function coordLabel(r, c) {
    if (!inBounds(r, c)) return '?';
    return `${ROWS[r]}${COLS[c]}`;
  }

  function parseCoord(label) {
    if (typeof label !== 'string') return null;
    const m = /^([A-Ja-j])(10|[1-9])$/.exec(label.trim());
    if (!m) return null;
    const r = ROWS.indexOf(m[1].toUpperCase());
    const c = parseInt(m[2], 10) - 1;
    return { r, c };
  }

  function shipCells(ship) {
    const cells = [];
    const dr = ship.dir === 'V' ? 1 : 0;
    const dc = ship.dir === 'H' ? 1 : 0;
    for (let i = 0; i < ship.length; i++) {
      cells.push({ r: ship.r + dr * i, c: ship.c + dc * i });
    }
    return cells;
  }

  function cellsTouch(a, b) {
    return Math.abs(a.r - b.r) <= 1 && Math.abs(a.c - b.c) <= 1;
  }

  /**
   * Validate placing `candidate` alongside `existingShips` (ignoring any ship with the same id).
   * Returns { valid: true, cells } or { valid: false, code, reason }.
   */
  function validatePlacement(existingShips, candidate, rules = DEFAULT_RULES) {
    const normRules = normalizeRules(rules);
    if (!candidate || (candidate.dir !== 'H' && candidate.dir !== 'V')) {
      return { valid: false, code: 'dir', reason: 'Invalid ship orientation.' };
    }
    const spec = SHIPS.find((s) => s.id === candidate.id);
    const length = spec ? spec.length : candidate.length;
    const name = spec ? spec.name : candidate.name || 'Ship';
    const cells = shipCells({ ...candidate, length });

    for (const cell of cells) {
      if (!inBounds(cell.r, cell.c)) {
        return {
          valid: false,
          code: 'bounds',
          reason: `${name} extends outside the 10×10 grid.`,
        };
      }
    }

    const others = (existingShips || []).filter((s) => s.id !== candidate.id);
    for (const other of others) {
      const oCells = other.cells || shipCells(other);
      for (const c1 of cells) {
        for (const c2 of oCells) {
          if (c1.r === c2.r && c1.c === c2.c) {
            return {
              valid: false,
              code: 'overlap',
              reason: `Overlaps ${other.name}.`,
            };
          }
        }
      }
    }

    if (!normRules.shipsMayTouch) {
      for (const other of others) {
        const oCells = other.cells || shipCells(other);
        for (const c1 of cells) {
          for (const c2 of oCells) {
            if (cellsTouch(c1, c2)) {
              return {
                valid: false,
                code: 'touch',
                reason: `Too close to ${other.name} (ships cannot touch).`,
              };
            }
          }
        }
      }
    }

    return { valid: true, cells };
  }

  /** Check whether a fleet contains all 5 standard ships and satisfies all placement rules. */
  function isFleetComplete(fleet, rules = DEFAULT_RULES) {
    if (!Array.isArray(fleet) || fleet.length !== SHIPS.length) return false;
    const seenIds = new Set();
    const placed = [];
    for (const ship of fleet) {
      const spec = SHIPS.find((s) => s.id === ship.id);
      if (!spec || seenIds.has(spec.id)) return false;
      seenIds.add(spec.id);
      const check = validatePlacement(placed, { ...ship, length: spec.length, name: spec.name }, rules);
      if (!check.valid) return false;
      placed.push({ ...spec, r: ship.r, c: ship.c, dir: ship.dir, cells: check.cells });
    }
    return true;
  }

  function shuffleInPlace(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  /**
   * Generate a random valid fleet obeying `rules.shipsMayTouch`.
   * Uses randomized backtracking with a node budget so it never loops forever.
   */
  function randomFleet(rules = DEFAULT_RULES, rng = Math.random) {
    const normRules = normalizeRules(rules);
    const ordered = [...SHIPS].sort((a, b) => b.length - a.length);
    const placed = [];
    let steps = 0;
    const MAX_STEPS = 500;

    function backtrack(idx) {
      if (idx === ordered.length) return true;
      if (steps >= MAX_STEPS) return false;
      const spec = ordered[idx];
      const candidates = [];
      for (const dir of ['H', 'V']) {
        const maxR = dir === 'V' ? GRID_SIZE - spec.length : GRID_SIZE - 1;
        const maxC = dir === 'H' ? GRID_SIZE - spec.length : GRID_SIZE - 1;
        for (let r = 0; r <= maxR; r++) {
          for (let c = 0; c <= maxC; c++) {
            const cand = { ...spec, r, c, dir };
            const res = validatePlacement(placed, cand, normRules);
            if (res.valid) {
              candidates.push({ ...cand, cells: res.cells });
            }
          }
        }
      }
      shuffleInPlace(candidates, rng);
      for (const cand of candidates) {
        steps++;
        placed.push(cand);
        if (backtrack(idx + 1)) return true;
        placed.pop();
        if (steps >= MAX_STEPS) return false;
      }
      return false;
    }

    if (backtrack(0)) {
      // Return in canonical SHIPS order
      return SHIPS.map((s) => placed.find((p) => p.id === s.id));
    }

    // Deterministic non-touching fallback layout (guaranteed valid for both touch rules)
    const fallback = [
      { id: 'carrier', name: 'Carrier', length: 5, r: 0, c: 0, dir: 'H' },
      { id: 'battleship', name: 'Battleship', length: 4, r: 2, c: 0, dir: 'H' },
      { id: 'cruiser', name: 'Cruiser', length: 3, r: 4, c: 0, dir: 'H' },
      { id: 'submarine', name: 'Submarine', length: 3, r: 6, c: 0, dir: 'H' },
      { id: 'destroyer', name: 'Destroyer', length: 2, r: 8, c: 0, dir: 'H' },
    ];
    return fallback.map((s) => ({ ...s, cells: shipCells(s) }));
  }

  function hydrateFleet(fleet) {
    if (!fleet) return null;
    return SHIPS.map((spec) => {
      const src = fleet.find((s) => s.id === spec.id);
      const cells = src.cells ? src.cells.map((c) => ({ r: c.r, c: c.c })) : shipCells({ ...src, length: spec.length });
      return {
        id: spec.id,
        name: spec.name,
        length: spec.length,
        r: src.r,
        c: src.c,
        dir: src.dir,
        cells,
        hits: src.hits ? [...src.hits] : Array(spec.length).fill(false),
      };
    });
  }

  function cloneFleet(fleet) {
    if (!fleet) return null;
    return fleet.map((s) => ({
      ...s,
      cells: s.cells.map((c) => ({ ...c })),
      hits: [...s.hits],
    }));
  }

  function isShipSunk(ship) {
    return ship.hits.every(Boolean);
  }

  function createEmptyStats() {
    return { shots: 0, hits: 0, currentStreak: 0, bestStreak: 0, turns: 0 };
  }

  function createState(players, rules = DEFAULT_RULES, fleets = [null, null]) {
    const normRules = normalizeRules(rules);
    const pList = (players || [
      { id: 0, name: 'Player 1', type: 'human', difficulty: 'medium' },
      { id: 1, name: 'Computer', type: 'computer', difficulty: 'medium' },
    ]).map((p, i) => ({
      id: i,
      name: p.name || `Player ${i + 1}`,
      type: p.type === 'computer' ? 'computer' : 'human',
      difficulty: p.difficulty || 'medium',
    }));

    const hydrated = [hydrateFleet(fleets[0]), hydrateFleet(fleets[1])];
    const bothReady = Boolean(hydrated[0] && hydrated[1]);

    return {
      rules: normRules,
      players: pList,
      fleets: hydrated,
      phase: bothReady ? 'play' : 'placement',
      turn: 0,
      turnNumber: 1,
      shots: [[], []],
      stats: [createEmptyStats(), createEmptyStats()],
      winner: null,
    };
  }

  function setFleet(state, playerIndex, fleet) {
    if (playerIndex !== 0 && playerIndex !== 1) {
      return { ok: false, reason: 'Invalid player index.' };
    }
    if (!isFleetComplete(fleet, state.rules)) {
      return { ok: false, reason: 'Fleet is incomplete or invalid.' };
    }
    const nextFleets = [cloneFleet(state.fleets[0]), cloneFleet(state.fleets[1])];
    nextFleets[playerIndex] = hydrateFleet(fleet);
    const bothReady = Boolean(nextFleets[0] && nextFleets[1]);
    return {
      ok: true,
      state: {
        ...state,
        fleets: nextFleets,
        phase: bothReady ? 'play' : 'placement',
      },
    };
  }

  function getSurvivingShips(state, playerIndex) {
    const fleet = state.fleets[playerIndex];
    if (!fleet) return [];
    return fleet.filter((s) => !isShipSunk(s));
  }

  function getRemainingTargets(state, playerIndex) {
    const fired = new Set(state.shots[playerIndex].map((s) => `${s.r},${s.c}`));
    const out = [];
    for (let r = 0; r < GRID_SIZE; r++) {
      for (let c = 0; c < GRID_SIZE; c++) {
        if (!fired.has(`${r},${c}`)) out.push({ r, c });
      }
    }
    return out;
  }

  function getExpectedSalvoSize(state, playerIndex) {
    const remaining = getRemainingTargets(state, playerIndex).length;
    if (remaining === 0) return 0;
    if (!state.rules.salvoMode) return 1;
    const surviving = getSurvivingShips(state, playerIndex).length;
    return Math.min(surviving, remaining);
  }

  /**
   * Fire one shot (single-shot mode) or a list of targets (salvo mode).
   * Pure: does not mutate `state`.
   */
  function fireSalvo(state, playerIndex, targets) {
    if (state.phase !== 'play') {
      return { ok: false, reason: 'Game is not in play phase.' };
    }
    if (state.turn !== playerIndex) {
      return { ok: false, reason: 'It is not your turn.' };
    }
    if (!Array.isArray(targets) || targets.length === 0) {
      return { ok: false, reason: 'Select at least one target square.' };
    }

    const expected = getExpectedSalvoSize(state, playerIndex);
    if (targets.length !== expected) {
      return {
        ok: false,
        reason: state.rules.salvoMode
          ? `Select ${expected} target${expected === 1 ? '' : 's'} for your salvo.`
          : 'Select exactly 1 target square.',
      };
    }

    const alreadyFired = new Set(state.shots[playerIndex].map((s) => `${s.r},${s.c}`));
    const batchKeys = new Set();
    for (const t of targets) {
      if (!t || !inBounds(t.r, t.c)) {
        return { ok: false, reason: 'Target is outside the grid.' };
      }
      const key = `${t.r},${t.c}`;
      if (alreadyFired.has(key)) {
        return { ok: false, reason: `${coordLabel(t.r, t.c)} has already been targeted.` };
      }
      if (batchKeys.has(key)) {
        return { ok: false, reason: `Duplicate target ${coordLabel(t.r, t.c)} in salvo.` };
      }
      batchKeys.add(key);
    }

    const oppIndex = 1 - playerIndex;
    const oppFleet = cloneFleet(state.fleets[oppIndex]);
    const myShots = state.shots[playerIndex].map((s) => ({ ...s }));
    const myStats = { ...state.stats[playerIndex] };
    const results = [];
    const sunkShips = [];
    let anyHit = false;

    for (const t of targets) {
      let hit = false;
      let sunkId = null;
      let sunkName = null;
      let sunkLength = null;

      for (const ship of oppFleet) {
        const idx = ship.cells.findIndex((cell) => cell.r === t.r && cell.c === t.c);
        if (idx !== -1) {
          hit = true;
          anyHit = true;
          ship.hits[idx] = true;
          if (isShipSunk(ship)) {
            sunkId = ship.id;
            sunkName = ship.name;
            sunkLength = ship.length;
            sunkShips.push({ id: ship.id, name: ship.name, length: ship.length });
          }
          break;
        }
      }

      myStats.shots += 1;
      if (hit) {
        myStats.hits += 1;
        myStats.currentStreak += 1;
        if (myStats.currentStreak > myStats.bestStreak) {
          myStats.bestStreak = myStats.currentStreak;
        }
      } else {
        myStats.currentStreak = 0;
      }

      const shotRecord = {
        r: t.r,
        c: t.c,
        hit,
        sunkId,
        sunkName,
        sunkLength,
        turnNumber: state.turnNumber,
      };
      myShots.push(shotRecord);

      results.push({
        r: t.r,
        c: t.c,
        label: coordLabel(t.r, t.c),
        hit,
        sunkId: state.rules.announceSunk ? sunkId : null,
        sunkName: state.rules.announceSunk ? sunkName : null,
        sunkLength: state.rules.announceSunk ? sunkLength : null,
      });
    }

    myStats.turns += 1;

    const allOppSunk = oppFleet.every(isShipSunk);
    const nextFleets = [
      playerIndex === 0 ? cloneFleet(state.fleets[0]) : oppFleet,
      playerIndex === 1 ? cloneFleet(state.fleets[1]) : oppFleet,
    ];
    const nextShots = [
      playerIndex === 0 ? myShots : state.shots[0].map((s) => ({ ...s })),
      playerIndex === 1 ? myShots : state.shots[1].map((s) => ({ ...s })),
    ];
    const nextStats = [
      playerIndex === 0 ? myStats : { ...state.stats[0] },
      playerIndex === 1 ? myStats : { ...state.stats[1] },
    ];

    let nextTurn = oppIndex;
    let nextTurnNumber = state.turnNumber + 1;
    if (!allOppSunk && state.rules.shootAgainOnHit && !state.rules.salvoMode && anyHit) {
      nextTurn = playerIndex;
      nextTurnNumber = state.turnNumber + 1;
    }

    const nextState = {
      ...state,
      fleets: nextFleets,
      shots: nextShots,
      stats: nextStats,
      phase: allOppSunk ? 'finished' : 'play',
      turn: allOppSunk ? playerIndex : nextTurn,
      turnNumber: allOppSunk ? state.turnNumber : nextTurnNumber,
      winner: allOppSunk ? playerIndex : null,
    };

    return {
      ok: true,
      state: nextState,
      results,
      anyHit,
      sunkShips: state.rules.announceSunk ? sunkShips : [],
      gameOver: allOppSunk,
      winner: allOppSunk ? playerIndex : null,
    };
  }

  function fireShot(state, playerIndex, target) {
    return fireSalvo(state, playerIndex, [target]);
  }

  /**
   * Return a sanitized public view for `viewerIndex` (0 or 1).
   * Never exposes the opponent's hidden fleet positions while the game is in progress.
   */
  function getPublicView(state, viewerIndex) {
    const oppIndex = 1 - viewerIndex;
    const revealAll = state.phase === 'finished';
    const maskShot = (s) => ({
      r: s.r,
      c: s.c,
      hit: s.hit,
      turnNumber: s.turnNumber,
      sunkId: revealAll || state.rules.announceSunk ? s.sunkId : null,
      sunkName: revealAll || state.rules.announceSunk ? s.sunkName : null,
      sunkLength: revealAll || state.rules.announceSunk ? s.sunkLength : null,
    });

    const myShots = state.shots[viewerIndex].map(maskShot);
    const oppShots = state.shots[oppIndex].map(maskShot);

    let announcedSunkShips = [];
    if (revealAll || state.rules.announceSunk) {
      const oppFleet = state.fleets[oppIndex] || [];
      announcedSunkShips = oppFleet
        .filter(isShipSunk)
        .map((s) => ({
          id: s.id,
          name: s.name,
          length: s.length,
          ...(revealAll ? { r: s.r, c: s.c, dir: s.dir, cells: s.cells.map((c) => ({ ...c })) } : {}),
        }));
    }

    return {
      phase: state.phase,
      turn: state.turn,
      turnNumber: state.turnNumber,
      winner: state.winner,
      rules: { ...state.rules },
      players: state.players.map((p) => ({ ...p })),
      viewerIndex,
      selfFleet: cloneFleet(state.fleets[viewerIndex]),
      opponentFleet: revealAll ? cloneFleet(state.fleets[oppIndex]) : null,
      myShots,
      oppShots,
      announcedSunkShips,
      expectedSalvoSize: state.phase === 'play' && state.turn === viewerIndex
        ? getExpectedSalvoSize(state, viewerIndex)
        : 0,
      stats: state.stats.map((st) => ({ ...st })),
    };
  }

  const Rules = {
    GRID_SIZE,
    ROWS,
    COLS,
    SHIPS,
    DEFAULT_RULES,
    normalizeRules,
    validateRules,
    inBounds,
    coordLabel,
    parseCoord,
    shipCells,
    cellsTouch,
    validatePlacement,
    isFleetComplete,
    randomFleet,
    isShipSunk,
    createState,
    setFleet,
    getSurvivingShips,
    getRemainingTargets,
    getExpectedSalvoSize,
    fireShot,
    fireSalvo,
    getPublicView,
  };

  if (typeof window !== 'undefined') window.Rules = Rules;
  if (typeof module !== 'undefined') module.exports = Rules;
})();
