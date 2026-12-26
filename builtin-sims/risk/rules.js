'use strict';
(function () {
  const RM = (typeof window !== 'undefined' && window.RiskMap)
    || (typeof module !== 'undefined' && typeof module.require === 'function' && module.require('./map.js'))
    || (typeof require === 'function' ? require('./map.js') : null);
  if (!RM) throw new Error('RiskMap missing — load map.js first');

  const STARTING = { 2: 40, 3: 35, 4: 30, 5: 25, 6: 20 };
  const NEUTRAL = 'neutral';
  const SET_STEPS = [4, 6, 8, 10, 12, 15];
  const CARD_TYPES = ['infantry', 'cavalry', 'artillery'];
  const PLAYERS_META = [
    { id: 'p0', name: 'Crimson', color: '#c4473a', symbol: 'circle' },
    { id: 'p1', name: 'Gold', color: '#d4a017', symbol: 'triangle' },
    { id: 'p2', name: 'Azure', color: '#2f6fbf', symbol: 'square' },
    { id: 'p3', name: 'Forest', color: '#2f8a5b', symbol: 'diamond' },
    { id: 'p4', name: 'Violet', color: '#7a4fb0', symbol: 'star' },
    { id: 'p5', name: 'Ivory', color: '#d8c9a3', symbol: 'cross' },
  ];
  const NEUTRAL_META = { id: NEUTRAL, name: 'Neutral', color: '#8a9088', symbol: 'hex' };

  const DEFAULT_HOUSE = {
    placement: 'auto',
    fixedSets: false,
    adjacentFortify: false,
    victory: 'conquest',
    roundLimit: 15,
    skill: 'captain',
  };

  function fail(reason) {
    return { ok: false, reason };
  }
  function ok(extra) {
    return { ok: true, ...(extra || {}) };
  }

  function startingArmies(nPlayers) {
    if (!STARTING[nPlayers]) throw new Error('players must be 2–6');
    return STARTING[nPlayers];
  }

  function mulberry(seed) {
    let s = seed | 0;
    return function rng() {
      s = s + 0x6D2B79F5 | 0;
      let t = Math.imul(s ^ s >>> 15, 1 | s);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function shuffle(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function makeDeck(rng) {
    const cards = RM.TERRITORIES.map((t) => ({ id: t.id, type: t.type, wild: false }));
    cards.push({ id: 'wild-1', type: 'wild', wild: true });
    cards.push({ id: 'wild-2', type: 'wild', wild: true });
    return shuffle(cards, rng);
  }

  function drawCard(state, rng) {
    if (!state.deck.length) {
      if (!state.discard.length) return null;
      state.deck = shuffle(state.discard, rng);
      state.discard = [];
    }
    return state.deck.pop();
  }

  function livingPlayers(state) {
    return state.players.filter((p) => p.kind !== 'neutral' && p.alive);
  }

  function playerById(state, id) {
    return state.players.find((p) => p.id === id);
  }

  function ownedIds(state, pid) {
    return RM.IDS.filter((id) => state.board[id].owner === pid);
  }

  function armyCount(state, pid) {
    return ownedIds(state, pid).reduce((n, id) => n + state.board[id].armies, 0);
  }

  function continentOwner(state, cid) {
    const ids = RM.CONTINENTS[cid].territories;
    const first = state.board[ids[0]].owner;
    if (!first) return null;
    return ids.every((id) => state.board[id].owner === first) ? first : null;
  }

  function continentBonuses(state, pid) {
    let n = 0;
    const held = [];
    for (const cid of Object.keys(RM.CONTINENTS)) {
      if (continentOwner(state, cid) === pid) {
        n += RM.CONTINENTS[cid].bonus;
        held.push(cid);
      }
    }
    return { n, held };
  }

  function baseReinforcements(territoryCount) {
    return Math.max(3, Math.floor(territoryCount / 3));
  }

  function reinforcementCount(state, pid) {
    const t = ownedIds(state, pid).length;
    return baseReinforcements(t) + continentBonuses(state, pid).n;
  }

  function attackDiceCount(armies) {
    return Math.max(0, Math.min(3, armies - 1));
  }
  function defendDiceCount(armies) {
    return Math.max(0, Math.min(2, armies));
  }

  function rollDice(n, rng) {
    const r = [];
    for (let i = 0; i < n; i++) r.push(1 + Math.floor(rng() * 6));
    return r;
  }

  function compareDice(aRolls, dRolls) {
    const a = aRolls.slice().sort((x, y) => y - x);
    const d = dRolls.slice().sort((x, y) => y - x);
    let aLoss = 0, dLoss = 0;
    const pairs = [];
    const n = Math.min(a.length, d.length);
    for (let i = 0; i < n; i++) {
      if (a[i] > d[i]) { dLoss++; pairs.push({ a: a[i], d: d[i], winner: 'attacker' }); }
      else { aLoss++; pairs.push({ a: a[i], d: d[i], winner: 'defender' }); }
    }
    return { attack: a, defend: d, aLoss, dLoss, pairs };
  }

  // Exact outcome frequencies for A dice vs D dice.
  const BATTLE = {};
  (function buildBattle() {
    function enumerate(n) {
      const out = [];
      function rec(cur) {
        if (cur.length === n) { out.push(cur.slice()); return; }
        for (let i = 1; i <= 6; i++) { cur.push(i); rec(cur); cur.pop(); }
      }
      rec([]);
      return out;
    }
    for (let a = 1; a <= 3; a++) {
      for (let d = 1; d <= 2; d++) {
        const A = enumerate(a), D = enumerate(d);
        const freq = {};
        let tot = 0;
        for (const ar of A) {
          for (const dr of D) {
            const c = compareDice(ar, dr);
            const k = c.aLoss + ',' + c.dLoss;
            freq[k] = (freq[k] || 0) + 1;
            tot++;
          }
        }
        const dist = Object.keys(freq).map((k) => {
          const [al, dl] = k.split(',').map(Number);
          return { aLoss: al, dLoss: dl, p: freq[k] / tot };
        });
        BATTLE[a + 'v' + d] = { tot, dist };
      }
    }
  })();

  const CQ = new Map();
  function conquestProb(attArmies, defArmies) {
    const aForce = attArmies - 1;
    if (aForce < 1) return 0;
    if (defArmies <= 0) return 1;
    const key = aForce + ':' + defArmies;
    if (CQ.has(key)) return CQ.get(key);
    const memo = new Map();
    function p(A, D) {
      if (D <= 0) return 1;
      if (A <= 0) return 0;
      const k = A + ',' + D;
      if (memo.has(k)) return memo.get(k);
      const ad = Math.min(3, A);
      const dd = Math.min(2, D);
      let s = 0;
      for (const o of BATTLE[ad + 'v' + dd].dist) {
        s += o.p * p(A - o.aLoss, D - o.dLoss);
      }
      memo.set(k, s);
      return s;
    }
    const v = p(aForce, defArmies);
    CQ.set(key, v);
    return v;
  }

  function expectedLosses(attDice, defDice) {
    let a = 0, d = 0;
    for (const o of BATTLE[attDice + 'v' + defDice].dist) {
      a += o.p * o.aLoss;
      d += o.p * o.dLoss;
    }
    return { a, d };
  }

  function isValidSet(cards) {
    if (!cards || cards.length !== 3) return false;
    const wilds = cards.filter((c) => c.wild || c.type === 'wild').length;
    if (wilds >= 1) return true;
    const types = cards.map((c) => c.type);
    if (types[0] === types[1] && types[1] === types[2]) return true;
    const set = new Set(types);
    return set.size === 3 && CARD_TYPES.every((t) => set.has(t));
  }

  function findSets(cards) {
    const sets = [];
    const n = cards.length;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        for (let k = j + 1; k < n; k++) {
          const trio = [cards[i], cards[j], cards[k]];
          if (isValidSet(trio)) sets.push([i, j, k]);
        }
      }
    }
    return sets;
  }

  function setKind(cards) {
    const wilds = cards.filter((c) => c.wild || c.type === 'wild').length;
    if (wilds) return 'mixed';
    const types = cards.map((c) => c.type);
    if (types[0] === types[1] && types[1] === types[2]) return types[0];
    return 'mixed';
  }

  function setValue(state, cards) {
    if (state.house.fixedSets) {
      const kind = setKind(cards);
      if (kind === 'infantry') return 4;
      if (kind === 'cavalry') return 6;
      if (kind === 'artillery') return 8;
      return 10;
    }
    const i = state.setsTraded;
    if (i < SET_STEPS.length) return SET_STEPS[i];
    return SET_STEPS[SET_STEPS.length - 1] + 5 * (i - (SET_STEPS.length - 1));
  }

  function nextSetValue(state) {
    const dummy = [{ type: 'mixed' }, { type: 'mixed' }, { type: 'wild', wild: true }];
    return setValue(state, dummy);
  }

  function createGame(opts) {
    const types = opts.types.slice();
    const n = types.length;
    if (n < 2 || n > 6) throw new Error('Need 2 to 6 commanders');
    const rng = opts.rng || Math.random;
    const house = { ...DEFAULT_HOUSE, ...(opts.house || {}) };
    const players = types.map((kind, i) => ({
      ...PLAYERS_META[i],
      kind,
      alive: true,
      cards: [],
      stock: startingArmies(n),
      skill: opts.skills ? opts.skills[i] : house.skill,
    }));
    if (n === 2) {
      players.push({
        ...NEUTRAL_META,
        kind: 'neutral',
        alive: true,
        cards: [],
        stock: 40,
        skill: 'none',
      });
    }
    const board = {};
    for (const id of RM.IDS) board[id] = { owner: null, armies: 0 };
    const state = {
      players,
      board,
      house,
      phase: house.placement === 'manual' ? 'claim' : 'setup',
      turnIndex: 0,
      round: 1,
      toPlace: 0,
      conqueredThisTurn: false,
      pendingConquest: null,
      lastBattle: null,
      lastAttackDice: 0,
      deck: makeDeck(rng),
      discard: [],
      setsTraded: 0,
      winner: null,
      finishOrder: [],
      mustTrade: false,
      turnCount: 0,
      cardAwarded: false,
      rng,
    };
    return state;
  }

  function currentPlayer(state) {
    return state.players[state.turnIndex];
  }

  function nextLivingIndex(state, from) {
    const n = state.players.length;
    for (let k = 1; k <= n; k++) {
      const i = (from + k) % n;
      const p = state.players[i];
      if (p.kind !== 'neutral' && p.alive) return i;
    }
    return from;
  }

  function invariant(state) {
    for (const id of RM.IDS) {
      const t = state.board[id];
      if (state.phase !== 'claim' && state.phase !== 'setup') {
        if (!t.owner) return 'unowned territory ' + id;
        const pendingEmpty = state.pendingConquest && state.pendingConquest.to === id && t.armies === 0;
        if (t.armies < 1 && !pendingEmpty) return 'empty territory ' + id;
      }
      if (t.armies < 0) return 'negative armies';
    }
    return null;
  }

  function placeOne(state, pid, tid) {
    const t = state.board[tid];
    t.owner = pid;
    t.armies = (t.armies || 0) + 1;
    const p = playerById(state, pid);
    p.stock -= 1;
  }

  function autoSetup(state, rng) {
    const seats = state.players.slice();
    const ids = shuffle(RM.IDS, rng);
    let i = 0;
    for (const id of ids) {
      const p = seats[i % seats.length];
      placeOne(state, p.id, id);
      i++;
    }
    let guard = 0;
    while (seats.some((p) => p.stock > 0) && guard++ < 400) {
      for (const p of seats) {
        if (p.stock <= 0) continue;
        const mine = ownedIds(state, p.id);
        const tid = mine[Math.floor(rng() * mine.length)];
        placeOne(state, p.id, tid);
      }
    }
    state.phase = 'reinforce';
    state.turnIndex = 0;
    while (state.players[state.turnIndex].kind === 'neutral') {
      state.turnIndex = nextLivingIndex(state, state.turnIndex);
    }
    beginTurn(state);
    return ok();
  }

  function unowned(state) {
    return RM.IDS.filter((id) => !state.board[id].owner);
  }

  function claimTerritory(state, tid) {
    if (state.phase !== 'claim') return fail('Claiming is over.');
    const p = currentPlayer(state);
    if (p.kind === 'neutral') return fail('The table places for the grey army.');
    if (!RM.byId[tid]) return fail('Unknown land.');
    if (state.board[tid].owner) return fail('That land is already taken.');
    placeOne(state, p.id, tid);
    advanceClaim(state);
    return ok({ territory: tid });
  }

  function claimForCurrent(state, tid) {
    const p = currentPlayer(state);
    if (!RM.byId[tid] || state.board[tid].owner) return fail('Cannot claim that land.');
    placeOne(state, p.id, tid);
    advanceClaim(state);
    return ok();
  }

  function advanceClaim(state) {
    if (unowned(state).length === 0) {
      state.phase = 'place';
      state.turnIndex = 0;
      skipNeutralsIfNeeded(state);
      return;
    }
    state.turnIndex = (state.turnIndex + 1) % state.players.length;
  }

  function skipNeutralsIfNeeded(state) {
    let hops = 0;
    while (state.phase === 'place') {
      const p = currentPlayer(state);
      if (p.stock > 0) return;
      state.turnIndex = (state.turnIndex + 1) % state.players.length;
      hops++;
      if (hops > state.players.length) {
        beginPlay(state);
        return;
      }
    }
  }

  function placeSetupArmy(state, tid) {
    if (state.phase !== 'place') return fail('Not the placement step.');
    const p = currentPlayer(state);
    if (p.kind === 'neutral') return fail('The grey army is placed automatically.');
    const t = state.board[tid];
    if (!t || t.owner !== p.id) return fail('Place on a land you already hold.');
    if (p.stock <= 0) return fail('No armies left to place.');
    placeOne(state, p.id, tid);
    state.turnIndex = (state.turnIndex + 1) % state.players.length;
    let guard = 0;
    while (guard++ < 12) {
      if (state.players.every((x) => x.stock <= 0)) {
        beginPlay(state);
        return ok({ done: true });
      }
      const cur = currentPlayer(state);
      if (cur.stock > 0 && cur.kind !== 'neutral') break;
      if (cur.stock > 0 && cur.kind === 'neutral') {
        const mine = ownedIds(state, cur.id);
        const pick = mine[0];
        placeOne(state, cur.id, pick);
      }
      state.turnIndex = (state.turnIndex + 1) % state.players.length;
    }
    return ok({ done: false });
  }

  function autoPlaceRemaining(state, rng) {
    let guard = 0;
    while (state.phase === 'place' && guard++ < 400) {
      const p = currentPlayer(state);
      const mine = ownedIds(state, p.id);
      if (!mine.length || p.stock <= 0) {
        state.turnIndex = (state.turnIndex + 1) % state.players.length;
        if (state.players.every((x) => x.stock <= 0)) { beginPlay(state); break; }
        continue;
      }
      const tid = mine[Math.floor((rng || Math.random)() * mine.length)];
      const r = placeSetupArmy(state, tid);
      if (r.ok && r.done) break;
    }
    if (state.phase === 'place' && state.players.every((x) => x.stock <= 0)) beginPlay(state);
  }

  function beginPlay(state) {
    state.turnIndex = 0;
    while (state.players[state.turnIndex].kind === 'neutral' || !state.players[state.turnIndex].alive) {
      state.turnIndex = nextLivingIndex(state, state.turnIndex);
    }
    state.phase = 'reinforce';
    beginTurn(state);
  }

  function beginTurn(state) {
    const p = currentPlayer(state);
    if (!p || !p.alive || p.kind === 'neutral') {
      endTurn(state);
      return;
    }
    state.turnCount++;
    state.conqueredThisTurn = false;
    state.pendingConquest = null;
    state.lastBattle = null;
    state.cardAwarded = false;
    state._midTrade = false;
    state.phase = 'reinforce';
    state.toPlace = reinforcementCount(state, p.id);
    state.mustTrade = p.cards.length >= 5;
    state._aiAttacks = 0;
  }

  function tradeCards(state, indices) {
    const p = currentPlayer(state);
    if (!p.alive) return fail('That commander is out.');
    if (state.pendingConquest) return fail('Move armies into the land you just took first.');
    const mustNow = p.cards.length >= 6;
    const can = state.phase === 'reinforce' || mustNow;
    if (!can) return fail('You cannot trade cards right now.');
    if (!indices || indices.length !== 3) return fail('Choose three cards.');
    const uniq = new Set(indices);
    if (uniq.size !== 3) return fail('Choose three different cards.');
    const cards = indices.map((i) => p.cards[i]);
    if (cards.some((c) => !c)) return fail('Those cards are not in your hand.');
    if (!isValidSet(cards)) return fail('That is not a valid set. Need three alike, one of each, or any two plus a wild.');
    const value = setValue(state, cards);
    const sorted = indices.slice().sort((a, b) => b - a);
    for (const i of sorted) state.discard.push(p.cards.splice(i, 1)[0]);
    state.setsTraded++;
    state.toPlace += value;
    if (state.phase === 'attack') {
      state.phase = 'reinforce';
      state._midTrade = true;
    }
    let bonusLand = null;
    for (const c of cards) {
      if (!c.wild && state.board[c.id] && state.board[c.id].owner === p.id) {
        state.board[c.id].armies += 2;
        bonusLand = c.id;
        break;
      }
    }
    state.mustTrade = p.cards.length >= 5;
    if (p.cards.length >= 6) state.mustTrade = true;
    if (state.phase === 'reinforce' && p.cards.length < 5) state.mustTrade = false;
    return ok({ value, bonusLand });
  }

  function placeReinforcement(state, tid, n) {
    n = n == null ? 1 : n;
    if (n < 1) return fail('Place at least one army.');
    if (state.phase !== 'reinforce') return fail('Place armies during the reinforce step.');
    if (state.mustTrade) return fail('Trade a set first — five or more cards must be turned in.');
    const p = currentPlayer(state);
    if (state.toPlace < n) return fail('You do not have that many armies waiting.');
    const t = state.board[tid];
    if (!t || t.owner !== p.id) return fail('Reinforce a land you hold.');
    t.armies += n;
    state.toPlace -= n;
    return ok({ left: state.toPlace });
  }

  function endReinforce(state) {
    if (state.phase !== 'reinforce') return fail('Not reinforcing.');
    if (state.mustTrade) return fail('Trade a set first.');
    if (state.toPlace > 0) return fail('Place every incoming army before attacking.');
    state._midTrade = false;
    state.phase = 'attack';
    return ok();
  }

  function legalAttackSources(state) {
    const p = currentPlayer(state);
    return ownedIds(state, p.id).filter((id) => {
      if (state.board[id].armies < 2) return false;
      return RM.neighbors(id).some((n) => state.board[n].owner !== p.id);
    });
  }

  function legalAttackTargets(state, from) {
    const p = currentPlayer(state);
    if (state.board[from].owner !== p.id) return [];
    if (state.board[from].armies < 2) return [];
    return RM.neighbors(from).filter((n) => state.board[n].owner !== p.id);
  }

  function attack(state, from, to, dice, rng) {
    if (state.phase !== 'attack') return fail('Attacks happen in the attack step.');
    if (state.pendingConquest) return fail('Move armies into the land you just took.');
    if (state.mustTrade && currentPlayer(state).cards.length >= 6) return fail('Turn in cards down to four or fewer.');
    const p = currentPlayer(state);
    const src = state.board[from];
    const dst = state.board[to];
    if (!src || src.owner !== p.id) return fail('Attack from a land you hold.');
    if (src.armies < 2) return fail('You need at least two armies to attack.');
    if (!RM.areAdjacent(from, to)) return fail('You can only attack a neighbouring land.');
    if (dst.owner === p.id) return fail('That land is already yours.');
    const maxD = attackDiceCount(src.armies);
    const use = dice == null ? maxD : dice;
    if (use < 1 || use > maxD) return fail('Roll between 1 and ' + maxD + ' dice.');
    rng = rng || state.rng || Math.random;
    const defN = defendDiceCount(dst.armies);
    const aRolls = rollDice(use, rng);
    const dRolls = rollDice(defN, rng);
    const cmp = compareDice(aRolls, dRolls);
    src.armies -= cmp.aLoss;
    dst.armies -= cmp.dLoss;
    state.lastBattle = {
      from, to, aRolls: cmp.attack, dRolls: cmp.defend, aLoss: cmp.aLoss, dLoss: cmp.dLoss, pairs: cmp.pairs,
      attacker: p.id, defender: dst.owner,
    };
    state.lastAttackDice = use;
    if (dst.armies <= 0) {
      const victim = dst.owner;
      dst.owner = p.id;
      dst.armies = 0;
      state.conqueredThisTurn = true;
      const min = use;
      const max = src.armies - 1;
      state.pendingConquest = { from, to, min, max, victim };
      return ok({ battle: state.lastBattle, conquered: true, min, max, victim });
    }
    return ok({ battle: state.lastBattle, conquered: false });
  }

  function conquestMove(state, n) {
    const pc = state.pendingConquest;
    if (!pc) return fail('No new land to occupy.');
    if (n < pc.min) return fail('Move at least ' + pc.min + ' armies — as many as the dice you just rolled.');
    if (n > pc.max) return fail('Leave at least one army behind.');
    const src = state.board[pc.from];
    const dst = state.board[pc.to];
    src.armies -= n;
    dst.armies += n;
    const victimId = pc.victim;
    state.pendingConquest = null;
    const elims = maybeEliminate(state, victimId);
    return ok({ moved: n, eliminated: elims });
  }

  function maybeEliminate(state, victimId) {
    if (!victimId) return null;
    if (victimId === NEUTRAL) return null;
    if (ownedIds(state, victimId).length > 0) return null;
    const v = playerById(state, victimId);
    if (!v || !v.alive) return null;
    v.alive = false;
    const winner = currentPlayer(state);
    winner.cards.push(...v.cards);
    v.cards = [];
    state.finishOrder.unshift(v.id);
    if (winner.cards.length >= 6) {
      state.mustTrade = true;
      state.phase = 'reinforce';
      state._midTrade = true;
    }
    checkVictory(state);
    return v.id;
  }

  function connectedOwned(state, pid, from, adjacentOnly) {
    if (adjacentOnly) {
      return new Set([from, ...RM.neighbors(from).filter((n) => state.board[n].owner === pid)]);
    }
    const seen = new Set([from]);
    const q = [from];
    while (q.length) {
      const cur = q.shift();
      for (const n of RM.neighbors(cur)) {
        if (seen.has(n)) continue;
        if (state.board[n].owner !== pid) continue;
        seen.add(n);
        q.push(n);
      }
    }
    return seen;
  }

  function canFortify(state, from, to) {
    const p = currentPlayer(state);
    if (from === to) return false;
    if (state.board[from].owner !== p.id || state.board[to].owner !== p.id) return false;
    if (state.board[from].armies < 2) return false;
    const reach = connectedOwned(state, p.id, from, state.house.adjacentFortify);
    return reach.has(to);
  }

  function legalFortifySources(state) {
    const p = currentPlayer(state);
    return ownedIds(state, p.id).filter((id) => {
      if (state.board[id].armies < 2) return false;
      const reach = connectedOwned(state, p.id, id, state.house.adjacentFortify);
      for (const t of reach) {
        if (t !== id) return true;
      }
      return false;
    });
  }

  function legalFortifyTargets(state, from) {
    const p = currentPlayer(state);
    const reach = connectedOwned(state, p.id, from, state.house.adjacentFortify);
    return [...reach].filter((id) => id !== from);
  }

  function endAttack(state) {
    if (state.phase !== 'attack') return fail('Not attacking.');
    if (state.pendingConquest) return fail('Occupy the land you took first.');
    if (state.mustTrade && currentPlayer(state).cards.length >= 6) return fail('Trade cards first.');
    state.phase = 'fortify';
    return ok();
  }

  function fortify(state, from, to, n) {
    if (state.phase !== 'fortify') return fail('Fortify after you finish attacking.');
    if (n < 1) return fail('Move at least one army.');
    if (!canFortify(state, from, to)) {
      return fail(state.house.adjacentFortify
        ? 'House rule: you may only fortify into a neighbouring land.'
        : 'Those lands are not linked through your own holdings.');
    }
    const src = state.board[from];
    if (n > src.armies - 1) return fail('Leave at least one army behind.');
    src.armies -= n;
    state.board[to].armies += n;
    return endTurn(state);
  }

  function skipFortify(state) {
    if (state.phase !== 'fortify') return fail('Not the fortify step.');
    return endTurn(state);
  }

  function awardCard(state, rng) {
    if (state.cardAwarded) return;
    if (!state.conqueredThisTurn) return;
    const p = currentPlayer(state);
    const c = drawCard(state, rng);
    if (c) {
      p.cards.push(c);
      state.cardAwarded = true;
    }
  }

  function territoryShare(state, pid) {
    return ownedIds(state, pid).length / RM.IDS.length;
  }

  function checkVictory(state) {
    const live = livingPlayers(state);
    const mode = state.house.victory;
    const scores = live.map((p) => ({
      id: p.id,
      lands: ownedIds(state, p.id).length,
      armies: armyCount(state, p.id),
      continents: continentBonuses(state, p.id).held.length,
    }));
    function setWin(id, why) {
      if (!id || id === NEUTRAL) return;
      const p = playerById(state, id);
      if (!p || p.kind === 'neutral') return;
      state.winner = id;
      state.winWhy = why;
      state.phase = 'over';
      if (!state.finishOrder.includes(id)) state.finishOrder.push(id);
      for (const o of live) {
        if (o.id !== id && !state.finishOrder.includes(o.id)) state.finishOrder.unshift(o.id);
      }
    }
    if (mode === 'conquest' || !mode) {
      if (live.length === 1) setWin(live[0].id, 'Last commander on the map');
      else {
        const full = scores.find((s) => s.lands === RM.IDS.length);
        if (full) setWin(full.id, 'World held');
      }
    } else if (mode === 'majority') {
      const need = Math.ceil(RM.IDS.length * 0.7);
      const hit = scores.filter((s) => s.lands >= need).sort((a, b) => b.lands - a.lands);
      if (hit.length) setWin(hit[0].id, 'Held 70% of the map');
    } else if (mode === 'rounds') {
      if (state.round > state.house.roundLimit) {
        scores.sort((a, b) => b.lands - a.lands || b.armies - a.armies || b.continents - a.continents || a.id.localeCompare(b.id));
        if (scores[0] && scores[0].id !== NEUTRAL) setWin(scores[0].id, 'Most lands after ' + state.house.roundLimit + ' rounds');
      }
    }
    if (live.length === 1 && state.phase !== 'over') setWin(live[0].id, 'Last commander on the map');
    return state.winner;
  }

  function endTurn(state, rng) {
    if (state.pendingConquest) return fail('Occupy the new land first.');
    awardCard(state, rng || state.rng || Math.random);
    checkVictory(state);
    if (state.phase === 'over') return ok({ over: true });
    const p = currentPlayer(state);
    const prevIndex = state.turnIndex;
    state._incomeDone = false;
    state._midTrade = false;
    state.toPlace = 0;
    state.mustTrade = false;
    state.pendingConquest = null;
    const next = nextLivingIndex(state, state.turnIndex);
    if (next <= prevIndex) state.round++;
    state.turnIndex = next;
    checkVictory(state);
    if (state.phase === 'over') return ok({ over: true });
    beginTurn(state);
    return ok({ next: currentPlayer(state).id });
  }

  function pickAutoSet(cards) {
    const sets = findSets(cards);
    if (!sets.length) return null;
    sets.sort((a, b) => {
      const ca = a.map((i) => cards[i]);
      const cb = b.map((i) => cards[i]);
      const wa = ca.filter((c) => c.wild).length;
      const wb = cb.filter((c) => c.wild).length;
      return wa - wb;
    });
    return sets[0];
  }

  function forceTradeDown(state) {
    const p = currentPlayer(state);
    const results = [];
    let guard = 0;
    while (p.cards.length >= 5 && (state.mustTrade || p.cards.length >= 6)) {
      const idx = pickAutoSet(p.cards);
      if (!idx) break;
      const r = tradeCards(state, idx);
      results.push(r);
      if (!r.ok) break;
      if (guard++ > 8) break;
    }
    return results;
  }

  function setupTickNeutral(state, rng) {
    let steps = 0;
    while (steps++ < 80) {
      const p = currentPlayer(state);
      if (!p || p.kind !== 'neutral') return;
      if (state.phase === 'claim') {
        const empty = unowned(state);
        if (!empty.length) return;
        placeOne(state, p.id, empty[Math.floor(rng() * empty.length)]);
        advanceClaim(state);
        continue;
      }
      if (state.phase === 'place') {
        if (p.stock <= 0) {
          state.turnIndex = (state.turnIndex + 1) % state.players.length;
          skipNeutralsIfNeeded(state);
          return;
        }
        const mine = ownedIds(state, p.id);
        const tid = mine[Math.floor(rng() * mine.length)];
        placeOne(state, p.id, tid);
        state.turnIndex = (state.turnIndex + 1) % state.players.length;
        if (state.players.every((x) => x.stock <= 0)) beginPlay(state);
        return;
      }
      return;
    }
  }

  const Rules = {
    Map: RM,
    STARTING,
    NEUTRAL,
    SET_STEPS,
    PLAYERS_META,
    NEUTRAL_META,
    DEFAULT_HOUSE,
    CARD_TYPES,
    BATTLE,
    startingArmies,
    mulberry,
    shuffle,
    createGame,
    autoSetup,
    claimTerritory,
    claimForCurrent,
    placeSetupArmy,
    autoPlaceRemaining,
    currentPlayer,
    livingPlayers,
    playerById,
    ownedIds,
    armyCount,
    continentOwner,
    continentBonuses,
    baseReinforcements,
    reinforcementCount,
    attackDiceCount,
    defendDiceCount,
    rollDice,
    compareDice,
    conquestProb,
    expectedLosses,
    isValidSet,
    findSets,
    setKind,
    setValue,
    nextSetValue,
    tradeCards,
    placeReinforcement,
    endReinforce,
    legalAttackSources,
    legalAttackTargets,
    attack,
    conquestMove,
    endAttack,
    canFortify,
    legalFortifySources,
    legalFortifyTargets,
    fortify,
    skipFortify,
    endTurn,
    beginTurn,
    checkVictory,
    invariant,
    connectedOwned,
    pickAutoSet,
    forceTradeDown,
    setupTickNeutral,
    unowned,
    drawCard,
    awardCard,
    territoryShare,
    nextLivingIndex,
  };

  if (typeof window !== 'undefined') window.Rules = Rules;
  if (typeof module !== 'undefined' && module.exports) module.exports = Rules;
})();
