import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
await import('./rules.js');
await import('./ai.js');
const Rules = window.Rules;
const AI = window.AI;

function rng(seed) {
  return Rules.mulberry32(seed);
}

function play(state, action, r = Math.random) {
  const res = Rules.applyAction(state, action, r);
  assert.equal(res.ok, true, res.error || action.type);
  return res.state;
}

function assertConserved(state) {
  const c = Rules.conservation(state);
  for (const r of Rules.RESOURCES) {
    assert.equal(c.res[r], Rules.BANK_EACH, `${r} leaked (${c.res[r]})`);
  }
  for (const p of c.pieces) {
    assert.equal(p.roads, 15);
    assert.equal(p.settlements, 5);
    assert.equal(p.cities, 4);
  }
  assert.equal(c.devs, 25, `dev cards ${c.devs}`);
}

test('board has 19 hexes, 54 vertices, 72 edges and 18 number tokens', () => {
  const b = Rules.makeBoard({ board: 'beginner' }, rng(1));
  assert.equal(b.hexes.length, 19);
  assert.equal(b.vertices.length, 54);
  assert.equal(b.edges.length, 72);
  const terrains = {};
  for (const h of b.hexes) terrains[h.terrain] = (terrains[h.terrain] || 0) + 1;
  assert.equal(terrains.forest, 4);
  assert.equal(terrains.field, 4);
  assert.equal(terrains.pasture, 4);
  assert.equal(terrains.hill, 3);
  assert.equal(terrains.mountain, 3);
  assert.equal(terrains.desert, 1);
  const nums = b.hexes.map((h) => h.number).filter((n) => n != null).sort((a, b) => a - b);
  assert.deepEqual(nums, [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12]);
  assert.equal(b.hexes.filter((h) => h.terrain === 'desert')[0].number, null);
});

test('nine ports: four 3:1 and one 2:1 of each resource, on coastal vertices', () => {
  const b = Rules.makeBoard({ board: 'beginner' }, rng(2));
  assert.equal(b.ports.length, 9);
  const any = b.ports.filter((p) => p.kind === 'any' && p.ratio === 3);
  assert.equal(any.length, 4);
  for (const r of Rules.RESOURCES) {
    const hit = b.ports.filter((p) => p.kind === 'resource' && p.resource === r && p.ratio === 2);
    assert.equal(hit.length, 1, r);
  }
  const used = new Set();
  for (const p of b.ports) {
    assert.equal(p.vertices.length, 2);
    for (const vid of p.vertices) {
      assert.ok(!used.has(vid), 'port vertices overlap');
      used.add(vid);
      assert.ok(b.vertices[vid].hexes.length < 3, 'port inland');
    }
  }
});

test('6 and 8 are not adjacent by default', () => {
  for (const seed of [1, 2, 3, 7, 11, 42, 99, 1234]) {
    const b = Rules.makeBoard({ board: seed % 2 ? 'beginner' : 'random', avoidRed: true }, rng(seed));
    assert.equal(Rules.redsAdjacent(b.hexes), false, `seed ${seed}`);
  }
});

test('setup uses snake order and the second settlement grants starting resources', () => {
  let s = Rules.createGame(3, { board: 'beginner' }, rng(5));
  const order = [];
  while (s.phase.startsWith('setup')) {
    order.push(s.actor);
    const act = AI.choose(s, rng(10 + order.length));
    s = play(s, act, rng(3));
  }
  assert.deepEqual(order.filter((_, i) => i % 2 === 0), [0, 1, 2, 2, 1, 0]);
  for (const p of s.players) {
    assert.equal(p.settlements.length, 2);
    assert.equal(p.roads.length, 2);
    assert.ok(Rules.resCount(p.resources) >= 1, 'starting resources');
    assert.equal(p.supply.settlements, 3);
    assert.equal(p.supply.roads, 13);
  }
  assert.equal(s.phase, 'preRoll');
  assert.equal(s.turn, 0);
});

test('production pays cities twice, skips the robber, and withholds on multi-player shortage', () => {
  let s = Rules.createGame(3, { board: 'beginner' }, rng(1));
  const hex = s.board.hexes.find((h) => h.number && Rules.TERRAIN_RESOURCE[h.terrain]);
  const res = Rules.TERRAIN_RESOURCE[hex.terrain];
  const vA = hex.vertices[0];
  const vB = hex.vertices[1];
  s.players[0].settlements = [vA];
  s.players[1].cities = [vB];
  s.board.robber = s.board.hexes.find((h) => h.id !== hex.id).id;
  s.bank[res] = 19;
  const events = Rules.produce(s, hex.number);
  assert.equal(s.players[0].resources[res], 1);
  assert.equal(s.players[1].resources[res], 2);
  assert.ok(events.length >= 2);

  s.players[0].resources[res] = 0;
  s.players[1].resources[res] = 0;
  s.bank[res] = 2;
  const short = Rules.produce(s, hex.number);
  assert.equal(s.players[0].resources[res], 0);
  assert.equal(s.players[1].resources[res], 0);
  assert.ok(short.some((e) => e.type === 'shortage'));

  s.players[1].cities = [];
  s.bank[res] = 1;
  Rules.produce(s, hex.number);
  assert.equal(s.players[0].resources[res], 1);
  assert.equal(s.bank[res], 0);

  const blocked = s.board.hexes.find((h) => h.id !== hex.id && h.number && Rules.TERRAIN_RESOURCE[h.terrain]);
  s.board.robber = blocked.id;
  const before = { ...s.players[0].resources };
  s.players[0].settlements = [blocked.vertices[0]];
  Rules.produce(s, blocked.number);
  assert.deepEqual(s.players[0].resources, before);
});

test('hands over seven discard half, rounded down', () => {
  let s = Rules.createGame(3, {}, rng(1));
  s.phase = 'discard';
  s.turn = 0;
  s.actor = 0;
  s.players[0].resources = { lumber: 4, brick: 3, wool: 2, grain: 0, ore: 0 };
  s.discardNeed = Rules.playersToDiscard(s);
  assert.equal(s.discardNeed[0], 4);
  const bad = Rules.applyAction(s, { type: 'discard', resources: { lumber: 1 } });
  assert.equal(bad.ok, false);
  s = play(s, { type: 'discard', resources: { lumber: 2, brick: 2 } });
  assert.equal(Rules.resCount(s.players[0].resources), 5);
});

test('stealing takes a random card from an adjacent opponent', () => {
  let s = Rules.createGame(3, {}, rng(4));
  const hex = s.board.hexes[0];
  s.board.robber = hex.id;
  s.phase = 'steal';
  s.turn = 0;
  s.actor = 0;
  s.rolled = true;
  s.players[1].settlements = [hex.vertices[0]];
  s.players[1].resources.wool = 2;
  s.players[2].resources.ore = 5;
  const r = rng(9);
  s = play(s, { type: 'steal', from: 1 }, r);
  assert.equal(Rules.resCount(s.players[1].resources), 1);
  assert.equal(s.players[0].resources.wool, 1);
  assert.equal(s.phase, 'main');
});

test('distance rule forbids neighbouring settlements', () => {
  const s = Rules.createGame(3, {}, rng(1));
  const v = 0;
  s.players[0].settlements = [v];
  assert.equal(Rules.distanceOk(s, v), false);
  for (const n of Rules.vertexNeighbors(s, v)) {
    assert.equal(Rules.distanceOk(s, n), false);
  }
});

test("an opponent's settlement blocks road continuation through that vertex", () => {
  const s = Rules.createGame(3, {}, rng(1));
  const e0 = s.board.edges[0];
  s.players[0].roads = [e0.id];
  s.players[0].supply.roads = 14;
  s.players[1].settlements = [e0.v2];
  const onward = s.board.vertices[e0.v2].edges.filter((id) => id !== e0.id);
  for (const eid of onward) {
    assert.equal(Rules.roadConnects(s, 0, eid), false, 'blocked through rival');
  }
  const other = s.board.vertices[e0.v1].edges.find((id) => id !== e0.id);
  if (other != null) assert.equal(Rules.roadConnects(s, 0, other), true);
});

test('Longest Road handles loops, branches, breaks and ties', () => {
  const s = Rules.createGame(3, {}, rng(1));
  const v = s.board.vertices.find((x) => x.edges.length === 3);
  const loopVerts = [];
  const hex = s.board.hexes[v.hexes[0]];
  const loopEdges = [];
  for (let i = 0; i < 6; i++) {
    const a = hex.vertices[i];
    const b = hex.vertices[(i + 1) % 6];
    const e = s.board.edges.find((ed) => (ed.v1 === a && ed.v2 === b) || (ed.v1 === b && ed.v2 === a));
    loopEdges.push(e.id);
    loopVerts.push(a);
  }
  s.players[0].roads = loopEdges.slice();
  assert.equal(Rules.longestRoadLength(s, 0), 6);

  const spurV = hex.vertices[0];
  const spurE = s.board.vertices[spurV].edges.find((id) => !loopEdges.includes(id));
  s.players[0].roads = loopEdges.concat([spurE]);
  assert.ok(Rules.longestRoadLength(s, 0) >= 6);

  s.players[1].settlements = [hex.vertices[2]];
  const broken = Rules.longestRoadLength(s, 0);
  assert.ok(broken < 6, `break should split loop, got ${broken}`);

  function ring(hexId) {
    const hex = s.board.hexes[hexId];
    const ids = [];
    for (let i = 0; i < 6; i++) {
      const a = hex.vertices[i];
      const b = hex.vertices[(i + 1) % 6];
      ids.push(s.board.edges.find((ed) => (ed.v1 === a && ed.v2 === b) || (ed.v1 === b && ed.v2 === a)).id);
    }
    return ids;
  }
  const r0 = ring(0);
  const r1 = ring(18);
  const r2 = ring(2);
  s.players[1].settlements = [];
  s.players[0].roads = r0.slice(0, 5);
  s.players[1].roads = r1.slice(0, 5);
  s.longestRoad = 0;
  Rules.updateLongestRoad(s);
  assert.equal(s.longestRoad, 0, 'holder keeps a tie');
  assert.equal(Rules.longestRoadLength(s, 0), 5);
  assert.equal(Rules.longestRoadLength(s, 1), 5);

  s.players[0].roads = r0.slice(0, 3);
  Rules.updateLongestRoad(s);
  assert.equal(s.longestRoad, 1, 'unique longer road takes it');

  s.players[0].roads = r0.slice(0, 5);
  s.players[1].roads = r1.slice(0, 5);
  s.players[2].roads = r2.slice(0, 5);
  s.longestRoad = 2;
  s.players[2].roads = [];
  Rules.updateLongestRoad(s);
  assert.equal(s.longestRoad, null, 'set aside when the holder drops and others tie');
});

test('Largest Army needs three knights and a strict lead', () => {
  const s = Rules.createGame(3, {}, rng(1));
  s.players[0].knightsPlayed = 3;
  Rules.updateLargestArmy(s);
  assert.equal(s.largestArmy, 0);
  s.players[1].knightsPlayed = 3;
  Rules.updateLargestArmy(s);
  assert.equal(s.largestArmy, 0, 'tie keeps holder');
  s.players[1].knightsPlayed = 4;
  Rules.updateLargestArmy(s);
  assert.equal(s.largestArmy, 1);
  s.players[0].knightsPlayed = 2;
  s.players[1].knightsPlayed = 2;
  s.players[2].knightsPlayed = 2;
  s.largestArmy = 1;
  Rules.updateLargestArmy(s);
  assert.equal(s.largestArmy, null);
});

test('development cards: not on the turn they were bought, at most one, VP counts at once', () => {
  let s = Rules.createGame(3, {}, rng(8));
  s.phase = 'main';
  s.rolled = true;
  s.turn = 0;
  s.actor = 0;
  s.players[0].resources = { lumber: 0, brick: 0, wool: 5, grain: 5, ore: 5 };
  s.deck = ['knight', 'vp', 'knight'];
  s = play(s, { type: 'buyDev' });
  const bought = s.players[0].devHand[0];
  if (bought === 'knight') {
    const bad = Rules.applyAction(s, { type: 'playKnight' });
    assert.equal(bad.ok, false);
  }
  s.players[0].devHand = ['knight', 'knight'];
  s.players[0].newDev = [];
  s = play(s, { type: 'playKnight' });
  assert.equal(s.playedDevThisTurn, true);
  s.phase = 'main';
  s.actor = 0;
  const second = Rules.applyAction(s, { type: 'playKnight' });
  assert.equal(second.ok, false);

  s.phase = 'main';
  s.playedDevThisTurn = false;
  s.deck = ['vp'];
  s.players[0].vpCards = 0;
  s.players[0].resources = { lumber: 0, brick: 0, wool: 1, grain: 1, ore: 1 };
  const before = Rules.totalVP(s, 0);
  s = play(s, { type: 'buyDev' });
  assert.equal(s.players[0].vpCards, 1);
  assert.equal(Rules.totalVP(s, 0), before + 1);
});

test('ports change the bank rate and domestic trades need both sides to give cards they hold', () => {
  let s = Rules.createGame(3, { board: 'beginner' }, rng(1));
  s.phase = 'main';
  s.rolled = true;
  s.turn = 0;
  s.actor = 0;
  s.players[0].resources = { lumber: 4, brick: 0, wool: 0, grain: 0, ore: 0 };
  assert.equal(Rules.tradeRate(s, 0, 'lumber'), 4);
  s = play(s, { type: 'bankTrade', give: 'lumber', get: 'ore', n: 4 });
  assert.equal(s.players[0].resources.ore, 1);
  assert.equal(s.players[0].resources.lumber, 0);

  const port = s.board.ports.find((p) => p.kind === 'any');
  s.players[0].settlements = [port.vertices[0]];
  s.players[0].resources.brick = 3;
  assert.equal(Rules.tradeRate(s, 0, 'brick'), 3);

  const spec = s.board.ports.find((p) => p.kind === 'resource' && p.resource === 'wool');
  s.players[0].settlements = [spec.vertices[0]];
  s.players[0].resources.wool = 2;
  assert.equal(Rules.tradeRate(s, 0, 'wool'), 2);

  s.players[0].resources = { lumber: 1, brick: 0, wool: 0, grain: 0, ore: 0 };
  s.players[1].resources = { lumber: 0, brick: 1, wool: 0, grain: 0, ore: 0 };
  const empty = Rules.applyAction(s, { type: 'offerTrade', to: 1, give: { lumber: 1 }, get: {} });
  assert.equal(empty.ok, false);
  s = play(s, { type: 'offerTrade', to: 1, give: { lumber: 1 }, get: { brick: 1 } });
  assert.equal(s.phase, 'tradeReply');
  s = play(s, { type: 'acceptTrade' });
  assert.equal(s.players[0].resources.brick, 1);
  assert.equal(s.players[1].resources.lumber, 1);
});

test('a player wins only on their own turn', () => {
  const s = Rules.createGame(3, { victory: 8 }, rng(1));
  s.players[1].settlements = [1, 2, 3, 4, 5];
  s.players[1].cities = [10, 11];
  s.turn = 0;
  s.actor = 0;
  s.phase = 'main';
  s.rolled = true;
  Rules.maybeWin(s, 1);
  assert.equal(s.winner, null);
  s.turn = 1;
  Rules.maybeWin(s, 1);
  assert.equal(s.winner, 1);
});

function runComputerGame(players, seed, house = {}) {
  const r = rng(seed);
  let s = Rules.createGame(players, { board: 'random', victory: house.victory || 10, friendlyRobber: !!house.friendlyRobber, ...house }, r);
  let steps = 0;
  const max = 8000;
  while (s.winner == null && s.phase !== 'ended' && steps++ < max) {
    assertConserved(s);
    const acts = Rules.legalActions(s);
    assert.ok(acts.length > 0, `stuck in ${s.phase} actor ${s.actor} at ${steps}`);
    let action = AI.choose(s, r);
    if (action && action.type === 'roll') action = { type: 'roll', d1: 1 + Math.floor(r() * 6), d2: 1 + Math.floor(r() * 6) };
    if (action && action.type === 'playYearOfPlenty' && (!action.resources || action.resources.length !== 2)) {
      action = { type: 'roll', d1: 3, d2: 4 };
      if (s.phase === 'main') action = { type: 'endTurn' };
    }
    let res = Rules.applyAction(s, action, r);
    if (!res.ok) {
      if (s.phase === 'main') res = Rules.applyAction(s, { type: 'endTurn' }, r);
      else if (s.phase === 'preRoll') res = Rules.applyAction(s, { type: 'roll', d1: 2, d2: 3 }, r);
      else if (s.phase === 'tradeReply') res = Rules.applyAction(s, { type: 'declineTrade' }, r);
      else if (s.phase === 'roadBuilding') res = Rules.applyAction(s, { type: 'skipRoads' }, r);
    }
    assert.equal(res.ok, true, `step ${steps} ${s.phase}: ${res.error} action=${JSON.stringify(action)}`);
    s = res.state;
  }
  assert.ok(s.winner != null || s.phase === 'ended', `no winner after ${steps} steps`);
  assertConserved(s);
  return s;
}

test('seeded 3-player all-computer game conserves pieces and reaches a winner', () => {
  const s = runComputerGame(3, 2026, { victory: 8 });
  assert.ok(s.winner != null);
  assert.ok(Rules.totalVP(s, s.winner) >= 8);
});

test('seeded 4-player all-computer game conserves pieces and reaches a winner', () => {
  const s = runComputerGame(4, 27, { victory: 8, friendlyRobber: true });
  assert.ok(s.winner != null);
  assert.ok(Rules.totalVP(s, s.winner) >= 8);
});
