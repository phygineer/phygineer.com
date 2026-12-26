'use strict';
(function () {
  const R = (typeof window !== 'undefined' && window.Rules)
    || (typeof require === 'function' ? require('./rules.js') : null);
  if (!R) throw new Error('Rules missing — load rules.js first');
  const Map = R.Map;

  const LEVEL = {
    scout: { attack: 0.72, stack: 0.4, cardHunt: 0.15, maxAttacks: 8, name: 'scout' },
    captain: { attack: 0.55, stack: 0.7, cardHunt: 0.55, maxAttacks: 16, name: 'captain' },
    general: { attack: 0.42, stack: 0.9, cardHunt: 0.85, maxAttacks: 28, name: 'general' },
  };

  function cfg(p) {
    return LEVEL[p.skill] || LEVEL.captain;
  }

  function pick(arr, rng) {
    if (!arr.length) return null;
    return arr[Math.floor(rng() * arr.length)];
  }

  function borders(state, pid) {
    const out = [];
    for (const id of R.ownedIds(state, pid)) {
      for (const n of Map.neighbors(id)) {
        if (state.board[n].owner !== pid) out.push({ from: id, to: n });
      }
    }
    return out;
  }

  function continentProgress(state, pid, cid) {
    const ids = Map.CONTINENTS[cid].territories;
    let mine = 0, enemy = 0, empty = 0;
    for (const id of ids) {
      const o = state.board[id].owner;
      if (o === pid) mine++;
      else if (!o) empty++;
      else enemy++;
    }
    return { mine, enemy, empty, total: ids.length, frac: mine / ids.length };
  }

  function bestContinent(state, pid) {
    let best = null;
    for (const cid of Object.keys(Map.CONTINENTS)) {
      const g = continentProgress(state, pid, cid);
      if (g.mine === 0) continue;
      const score = g.frac * 10 + Map.CONTINENTS[cid].bonus - g.enemy * 0.6;
      if (!best || score > best.score) best = { cid, score, ...g };
    }
    return best;
  }

  function threat(state, id) {
    const t = state.board[id];
    let n = 0;
    for (const nb of Map.neighbors(id)) {
      const o = state.board[nb];
      if (o.owner !== t.owner) n += o.armies;
    }
    return n;
  }

  function placeScore(state, pid, id, C) {
    const t = state.board[id];
    const th = threat(state, id);
    const border = th > 0;
    if (!border) return C.stack * 0.05 * t.armies;
    let s = th + (8 - Math.min(t.armies, 8));
    const cont = Map.byId[id].continent;
    const g = continentProgress(state, pid, cont);
    s += g.frac * 6 + Map.CONTINENTS[cont].bonus * 0.4;
    if (g.frac >= 0.5) s += 4;
    return s;
  }

  function choosePlacement(state, rng) {
    const p = R.currentPlayer(state);
    const mine = R.ownedIds(state, p.id);
    let best = [], bestS = -1e9;
    for (const id of mine) {
      const s = placeScore(state, p.id, id, cfg(p));
      if (s > bestS + 0.01) { bestS = s; best = [id]; }
      else if (Math.abs(s - bestS) < 0.01) best.push(id);
    }
    return pick(best, rng) || pick(mine, rng);
  }

  function claimScore(state, pid, id) {
    const c = Map.byId[id].continent;
    const g = continentProgress(state, pid, c);
    let s = Map.CONTINENTS[c].bonus * 2 + g.mine * 3 - g.enemy;
    s += Map.neighbors(id).filter((n) => state.board[n].owner === pid).length * 2;
    return s;
  }

  function chooseClaim(state, rng) {
    const p = R.currentPlayer(state);
    const empty = R.unowned(state);
    let best = [], bestS = -1e9;
    for (const id of empty) {
      const s = claimScore(state, p.id, id);
      if (s > bestS) { bestS = s; best = [id]; }
      else if (s === bestS) best.push(id);
    }
    return pick(best, rng) || pick(empty, rng);
  }

  function attackValue(state, from, to, C, p) {
    const src = state.board[from];
    const dst = state.board[to];
    const pr = R.conquestProb(src.armies, dst.armies);
    if (pr < 0.08) return -1;
    let v = pr;
    const destC = Map.byId[to].continent;
    const g = continentProgress(state, p.id, destC);
    if (g.mine + 1 === g.total) v += 0.45;
    else v += g.frac * 0.12;
    if (dst.owner !== R.NEUTRAL && R.ownedIds(state, dst.owner).length === 1) v += 0.55;
    if (!state.conqueredThisTurn) v += C.cardHunt * 0.2;
    const remain = src.armies - 1 - dst.armies * 0.7;
    if (remain < 2) v -= 0.25;
    const exposure = Map.neighbors(to).filter((n) => state.board[n].owner !== p.id && n !== from).length;
    v -= exposure * 0.03;
    if (pr < C.attack) v -= (C.attack - pr);
    return v;
  }

  function bestAttack(state, rng) {
    const p = R.currentPlayer(state);
    const C = cfg(p);
    let best = null, bestV = C.attack - 0.05;
    for (const from of R.legalAttackSources(state)) {
      for (const to of R.legalAttackTargets(state, from)) {
        const v = attackValue(state, from, to, C, p);
        if (v > bestV) { bestV = v; best = { from, to, v }; }
      }
    }
    if (!best && !state.conqueredThisTurn && C.cardHunt > 0.5) {
      let easy = null, ep = 0;
      for (const from of R.legalAttackSources(state)) {
        for (const to of R.legalAttackTargets(state, from)) {
          const pr = R.conquestProb(state.board[from].armies, state.board[to].armies);
          if (pr > 0.78 && pr > ep) { ep = pr; easy = { from, to, v: pr }; }
        }
      }
      best = easy;
    }
    return best;
  }

  function diceFor(state, from) {
    return R.attackDiceCount(state.board[from].armies);
  }

  function chooseFortify(state) {
    const p = R.currentPlayer(state);
    const srcs = R.legalFortifySources(state);
    let best = null, bestS = 0;
    for (const from of srcs) {
      const interior = threat(state, from) === 0;
      if (!interior && state.board[from].armies < 8) continue;
      const tgs = R.legalFortifyTargets(state, from);
      for (const to of tgs) {
        const th = threat(state, to);
        if (th <= 0) continue;
        const s = th * 0.15 + (interior ? 4 : 0) + (8 - Math.min(state.board[to].armies, 8));
        const n = Math.max(1, state.board[from].armies - (interior ? 1 : 3));
        if (n < 1) continue;
        if (s > bestS) { bestS = s; best = { from, to, n: Math.min(n, state.board[from].armies - 1) }; }
      }
    }
    return bestS > 2 ? best : null;
  }

  function takeAction(state, rng) {
    if (state.phase === 'over') return { done: true };
    const p = R.currentPlayer(state);
    if (!p || p.kind === 'neutral') {
      R.setupTickNeutral(state, rng);
      return { kind: 'neutral' };
    }
    if (p.kind !== 'computer' && p.kind !== 'neutral') return { wait: true };

    if (state.phase === 'claim') {
      const id = chooseClaim(state, rng);
      return R.claimTerritory(state, id);
    }
    if (state.phase === 'place') {
      const id = choosePlacement(state, rng);
      return R.placeSetupArmy(state, id);
    }
    if (state.pendingConquest) {
      const pc = state.pendingConquest;
      const n = Math.min(pc.max, Math.max(pc.min, pc.max));
      return R.conquestMove(state, n);
    }
    if (state.mustTrade || p.cards.length >= 6) {
      const idx = R.pickAutoSet(p.cards);
      if (idx) return R.tradeCards(state, idx);
      state.mustTrade = false;
    }
    if (state.phase === 'reinforce') {
      if (p.cards.length >= 3 && cfg(p).name === 'general') {
        const idx = R.pickAutoSet(p.cards);
        if (idx && p.cards.length >= 4) R.tradeCards(state, idx);
      }
      if (state.toPlace > 0) {
        const id = choosePlacement(state, rng);
        const n = state.toPlace > 6 ? Math.ceil(state.toPlace * 0.5) : 1;
        return R.placeReinforcement(state, id, Math.min(n, state.toPlace));
      }
      return R.endReinforce(state);
    }
    if (state.phase === 'attack') {
      if (!state._aiAttacks) state._aiAttacks = 0;
      const C = cfg(p);
      if (state._aiAttacks >= C.maxAttacks) {
        state._aiAttacks = 0;
        return R.endAttack(state);
      }
      const at = bestAttack(state, rng);
      if (!at) {
        state._aiAttacks = 0;
        return R.endAttack(state);
      }
      state._aiAttacks++;
      return R.attack(state, at.from, at.to, diceFor(state, at.from), rng);
    }
    if (state.phase === 'fortify') {
      const f = chooseFortify(state);
      if (f) return R.fortify(state, f.from, f.to, f.n);
      return R.skipFortify(state);
    }
    return { ok: false, reason: 'stuck' };
  }

  function playOut(state, rng, opts) {
    const maxSteps = (opts && opts.maxSteps) || 12000;
    const notes = [];
    for (let i = 0; i < maxSteps; i++) {
      const bad = R.invariant(state);
      if (bad && state.phase !== 'claim' && state.phase !== 'setup') {
        return { ok: false, reason: bad, steps: i, state };
      }
      if (state.phase === 'over') return { ok: true, winner: state.winner, steps: i, state };
      const p = R.currentPlayer(state);
      if (p && p.kind === 'human') {
        notes.push('human-wait');
        return { ok: false, reason: 'human', steps: i, state };
      }
      const r = takeAction(state, rng);
      if (r && r.wait) return { ok: false, reason: 'wait', steps: i, state };
      if (r && r.ok === false && r.reason === 'stuck') {
        return { ok: false, reason: 'stuck ' + state.phase, steps: i, state };
      }
    }
    return { ok: false, reason: 'max-steps', steps: maxSteps, state };
  }

  const AI = { LEVEL, cfg, takeAction, playOut, choosePlacement, chooseClaim, bestAttack, chooseFortify, borders };

  if (typeof window !== 'undefined') window.AI = AI;
  if (typeof module !== 'undefined' && module.exports) module.exports = AI;
})();
