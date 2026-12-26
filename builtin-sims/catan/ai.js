(function () {
'use strict';
const R = () => (typeof window !== 'undefined' ? window.Rules : (typeof module !== 'undefined' ? require('./rules.js') : null));

function pip(h) {
  return h.number ? (R().PIPS[h.number] || 0) : 0;
}

function vertexScore(state, vid, pid) {
  const Rules = R();
  const v = state.board.vertices[vid];
  const seen = new Set();
  let score = 0;
  let pips = 0;
  for (const hid of v.hexes) {
    const h = state.board.hexes[hid];
    const res = Rules.TERRAIN_RESOURCE[h.terrain];
    const pr = pip(h);
    pips += pr;
    if (res) {
      if (!seen.has(res)) { seen.add(res); score += 3; }
      score += pr * (res === 'ore' || res === 'grain' ? 1.2 : 1);
    }
  }
  if (v.port != null) {
    const port = state.board.ports[v.port];
    score += port.kind === 'any' ? 2.2 : 3.4;
  }
  score += pips * 0.15;
  for (const n of Rules.vertexNeighbors(state, vid)) {
    const b = Rules.buildingAt(state, n);
    if (b && b.player !== pid) score -= 0.4;
  }
  return score;
}

function needFor(p, kind) {
  const Rules = R();
  const cost = Rules.COSTS[kind];
  const miss = {};
  let n = 0;
  for (const r of Rules.RESOURCES) {
    const d = Math.max(0, (cost[r] || 0) - (p.resources[r] || 0));
    if (d) { miss[r] = d; n += d; }
  }
  return { miss, n };
}

function pickDiscard(state, pid, rng) {
  const Rules = R();
  const need = state.discardNeed[pid];
  const p = state.players[pid];
  const give = Rules.emptyRes();
  const keepPriority = { ore: 5, grain: 4, brick: 3, lumber: 3, wool: 2 };
  const bag = [];
  for (const r of Rules.RESOURCES) {
    for (let i = 0; i < p.resources[r]; i++) {
      bag.push({ r, keep: i === 0 ? keepPriority[r] + 20 : keepPriority[r] });
    }
  }
  bag.sort((a, b) => a.keep - b.keep || rng() - 0.5);
  for (let i = 0; i < need && i < bag.length; i++) give[bag[i].r] += 1;
  return { type: 'discard', resources: give };
}

function robberHex(state, pid) {
  const Rules = R();
  const hexes = Rules.legalRobberHexes(state, pid);
  let best = hexes[0];
  let bs = -Infinity;
  const myV = Rules.visibleVP(state, pid);
  for (const hid of hexes) {
    const h = state.board.hexes[hid];
    let s = pip(h);
    const adj = Rules.adjacentPlayers(state, hid);
    for (const o of adj) {
      if (o === pid) { s -= 6; continue; }
      const vp = Rules.visibleVP(state, o);
      const cards = Rules.resCount(state.players[o].resources);
      s += vp * 1.4 + Math.min(cards, 6) * 0.8;
      if (vp >= myV) s += 2;
    }
    if (!adj.some((o) => o !== pid)) s -= 2;
    if (h.id === state.board.robber) s = -999;
    if (s > bs) { bs = s; best = hid; }
  }
  return { type: 'moveRobber', hex: best };
}

function stealFrom(state, pid, rng) {
  const Rules = R();
  const cands = Rules.stealCandidates(state, state.board.robber, pid);
  if (!cands.length) return { type: 'steal', from: cands[0] };
  cands.sort((a, b) => {
    const da = Rules.visibleVP(state, b) - Rules.visibleVP(state, a);
    if (da) return da;
    return Rules.resCount(state.players[b].resources) - Rules.resCount(state.players[a].resources);
  });
  return { type: 'steal', from: cands[0] };
}

function yopPicks(state, pid) {
  const Rules = R();
  const p = state.players[pid];
  const want = [];
  const city = needFor(p, 'city');
  const setl = needFor(p, 'settlement');
  const road = needFor(p, 'road');
  const order = city.n && city.n <= 2 ? city.miss : setl.n && setl.n <= 2 ? setl.miss : road.miss;
  for (const r of Rules.RESOURCES) {
    while ((order[r] || 0) > 0 && want.length < 2 && state.bank[r] > want.filter((x) => x === r).length) {
      order[r] -= 1;
      want.push(r);
    }
  }
  const prefer = ['ore', 'grain', 'lumber', 'brick', 'wool'];
  for (const r of prefer) {
    while (want.length < 2 && state.bank[r] > want.filter((x) => x === r).length) want.push(r);
  }
  return want.slice(0, 2);
}

function monopolyRes(state, pid) {
  const Rules = R();
  let best = 'ore';
  let bs = -1;
  for (const r of Rules.RESOURCES) {
    let prod = 0;
    for (const h of state.board.hexes) {
      if (Rules.TERRAIN_RESOURCE[h.terrain] !== r) continue;
      if (h.id === state.board.robber) continue;
      prod += pip(h);
    }
    if (prod > bs) { bs = prod; best = r; }
  }
  return best;
}

function setupChoice(state, rng) {
  const Rules = R();
  const pid = state.actor;
  if (state.phase === 'setupSettlement') {
    const verts = Rules.legalSetupSettlements(state);
    let best = verts[0];
    let bs = -Infinity;
    for (const v of verts) {
      let s = vertexScore(state, v, pid) + rng() * 0.2;
      if (s > bs) { bs = s; best = v; }
    }
    return { type: 'setupSettlement', vertex: best };
  }
  const edges = Rules.legalSetupRoads(state, state.lastSetupVertex);
  let best = edges[0];
  let bs = -Infinity;
  for (const eid of edges) {
    const e = state.board.edges[eid];
    const other = e.v1 === state.lastSetupVertex ? e.v2 : e.v1;
    let s = vertexScore(state, other, pid);
    for (const n of Rules.vertexNeighbors(state, other)) {
      if (Rules.distanceOk(state, n)) s += 0.3 * vertexScore(state, n, pid);
    }
    s += rng() * 0.1;
    if (s > bs) { bs = s; best = eid; }
  }
  return { type: 'setupRoad', edge: best };
}

function expandRoad(state, pid) {
  const Rules = R();
  const edges = Rules.legalRoads(state, pid);
  if (!edges.length) return null;
  let best = edges[0];
  let bs = -Infinity;
  for (const eid of edges) {
    const e = state.board.edges[eid];
    let s = 0;
    for (const vid of [e.v1, e.v2]) {
      if (Rules.distanceOk(state, vid)) s += vertexScore(state, vid, pid);
    }
    s += Rules.longestRoadLength(state, pid) >= 4 ? 2 : 0;
    if (s > bs) { bs = s; best = eid; }
  }
  return best;
}

function chooseMain(state, rng) {
  const Rules = R();
  const pid = state.actor;
  const p = state.players[pid];
  const target = state.house.victory;

  if (Rules.totalVP(state, pid) >= target) return { type: 'endTurn' };

  const cities = Rules.legalCities(state, pid);
  if (Rules.canAfford(state, pid, 'city') && cities.length) {
    let best = cities[0];
    let bs = -1;
    for (const v of cities) {
      const sc = vertexScore(state, v, pid);
      if (sc > bs) { bs = sc; best = v; }
    }
    return { type: 'buildCity', vertex: best };
  }
  const sets = Rules.legalSettlements(state, pid);
  if (Rules.canAfford(state, pid, 'settlement') && sets.length) {
    let best = sets[0];
    let bs = -1;
    for (const v of sets) {
      const sc = vertexScore(state, v, pid);
      if (sc > bs) { bs = sc; best = v; }
    }
    return { type: 'buildSettlement', vertex: best };
  }

  if (!state.playedDevThisTurn && Rules.playableDev(state, pid, 'knight')) {
    const leader = Math.max(...state.players.filter((x) => x.id !== pid).map((x) => Rules.visibleVP(state, x.id)));
    if (p.knightsPlayed >= 2 || leader >= target - 3 || (state.dice && state.dice[0] + state.dice[1] === 7)) {
      return { type: 'playKnight' };
    }
  }
  if (!state.playedDevThisTurn && Rules.playableDev(state, pid, 'roadBuilding') && p.supply.roads >= 1) {
    if (Rules.longestRoadLength(state, pid) >= 3 || sets.length === 0) return { type: 'playRoadBuilding' };
  }
  if (!state.playedDevThisTurn && Rules.playableDev(state, pid, 'yearOfPlenty')) {
    const picks = yopPicks(state, pid);
    if (picks.length === 2) return { type: 'playYearOfPlenty', resources: picks };
  }
  if (!state.playedDevThisTurn && Rules.playableDev(state, pid, 'monopoly')) {
    return { type: 'playMonopoly', resource: monopolyRes(state, pid) };
  }

  if (Rules.canAfford(state, pid, 'dev') && state.deck.length && p.supply.settlements <= 1) {
    return { type: 'buyDev' };
  }
  if (Rules.canAfford(state, pid, 'road')) {
    const e = expandRoad(state, pid);
    if (e != null) return { type: 'buildRoad', edge: e };
  }
  if (Rules.canAfford(state, pid, 'dev') && state.deck.length) return { type: 'buyDev' };

  const trades = Rules.legalActions(state).filter((a) => a.type === 'bankTrade');
  if (trades.length) {
    const tryKinds = ['city', 'settlement', 'road', 'dev'];
    for (const kind of tryKinds) {
      const { miss, n } = needFor(p, kind);
      if (n !== 1) continue;
      const want = Object.keys(miss).find((r) => miss[r]);
      const t = trades.find((a) => a.get === want);
      if (t) return t;
    }
    if (needFor(p, 'city').n === 2 || needFor(p, 'settlement').n === 2) {
      const miss = needFor(p, 'city').n ? needFor(p, 'city').miss : needFor(p, 'settlement').miss;
      const want = Rules.RESOURCES.find((r) => miss[r]);
      const t = trades.find((a) => a.get === want);
      if (t) return t;
    }
  }

  if (state.tradeOffersThisTurn < 2) {
    const wantKind = cities.length ? null : sets.length ? 'settlement' : 'road';
    if (wantKind) {
      const { miss, n } = needFor(p, wantKind);
      if (n > 0 && n <= 2) {
        const get = Rules.emptyRes();
        const give = Rules.emptyRes();
        for (const r of Rules.RESOURCES) if (miss[r]) get[r] = miss[r];
        const extras = Rules.RESOURCES.filter((r) => !miss[r] && p.resources[r] > 1).sort((a, b) => p.resources[b] - p.resources[a]);
        if (extras.length && Rules.resCount(get)) {
          give[extras[0]] = 1;
          let to = -1;
          let hs = -1;
          for (const o of state.players) {
            if (o.id === pid) continue;
            const h = Rules.resCount(o.resources);
            if (h > hs) { hs = h; to = o.id; }
          }
          if (to >= 0 && hs > 0) return { type: 'offerTrade', to, give, get };
        }
      }
    }
  }

  return { type: 'endTurn' };
}

function choose(state, rng = Math.random) {
  const Rules = R();
  const pid = state.actor;
  if (state.winner != null) return null;
  if (state.phase === 'setupSettlement' || state.phase === 'setupRoad') return setupChoice(state, rng);
  if (state.phase === 'discard') return pickDiscard(state, pid, rng);
  if (state.phase === 'robber') return robberHex(state, pid);
  if (state.phase === 'steal') return stealFrom(state, pid, rng);
  if (state.phase === 'roadBuilding') {
    const e = expandRoad(state, pid);
    if (e == null) return { type: 'skipRoads' };
    return { type: 'freeRoad', edge: e };
  }
  if (state.phase === 'tradeReply') {
    const tr = state.pendingTrade;
    if (!tr) return { type: 'declineTrade' };
    const p = state.players[pid];
    if (!Rules.hasRes(p.resources, tr.get)) return { type: 'declineTrade' };
    const giveN = Rules.resCount(tr.get);
    const getN = Rules.resCount(tr.give);
    if (getN >= giveN && giveN <= 2) return { type: 'acceptTrade' };
    if (state.tradeOffersThisTurn < 3) {
      const extras = Rules.RESOURCES.filter((r) => p.resources[r] - (tr.get[r] || 0) > 1);
      const need = Rules.RESOURCES.filter((r) => p.resources[r] === 0);
      if (extras.length && need.length) {
        const give = Rules.emptyRes();
        const get = Rules.emptyRes();
        give[extras[0]] = 1;
        get[need[0]] = 1;
        return { type: 'counterTrade', give, get };
      }
    }
    return { type: 'declineTrade' };
  }
  if (state.phase === 'preRoll') {
    if (!state.playedDevThisTurn && Rules.playableDev(state, pid, 'knight') && Rules.visibleVP(state, pid) >= 5) {
      return { type: 'playKnight' };
    }
    if (!state.playedDevThisTurn && Rules.playableDev(state, pid, 'yearOfPlenty')) {
      const picks = yopPicks(state, pid);
      if (picks.length === 2 && needFor(state.players[pid], 'city').n <= 2) return { type: 'playYearOfPlenty', resources: picks };
    }
    return { type: 'roll' };
  }
  if (state.phase === 'main') return chooseMain(state, rng);
  const acts = Rules.legalActions(state);
  return acts[0] || { type: 'endTurn' };
}

const AI = { choose, vertexScore, publicOnly: true, maxTradeOffers: 2 };
if (typeof window !== 'undefined') window.AI = AI;
if (typeof module !== 'undefined') module.exports = AI;
})();
