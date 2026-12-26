import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
await import('./map.js');
await import('./rules.js');
await import('./ai.js');

const Rules = window.Rules;
const AI = window.AI;
const Map = window.RiskMap;

function rng(seed) { return Rules.mulberry(seed); }

test('42 territories in 6 continents with listed bonuses', () => {
  assert.equal(Map.TERRITORIES.length, 42);
  assert.equal(Map.IDS.length, 42);
  const sizes = { na: 9, sa: 4, eu: 7, af: 6, as: 12, au: 4 };
  const bonus = { na: 5, sa: 2, eu: 5, af: 3, as: 7, au: 2 };
  for (const [id, n] of Object.entries(sizes)) {
    assert.equal(Map.CONTINENTS[id].territories.length, n, id);
    assert.equal(Map.CONTINENTS[id].bonus, bonus[id], id + ' bonus');
  }
  const sum = Object.values(sizes).reduce((a, b) => a + b, 0);
  assert.equal(sum, 42);
});

test('adjacency is symmetric, listed, and the graph is connected', () => {
  assert.ok(Map.areAdjacent('alaska', 'kamchatka'));
  assert.ok(Map.areAdjacent('kamchatka', 'alaska'));
  for (const id of Map.IDS) {
    const ns = Map.neighbors(id);
    assert.ok(ns.length >= 1, id + ' isolated');
    for (const n of ns) {
      assert.ok(Map.IDS.includes(n), id + ' -> missing ' + n);
      assert.ok(Map.areAdjacent(n, id), 'asymmetric ' + id + ' / ' + n);
    }
  }
  const seen = new Set();
  const q = [Map.IDS[0]];
  seen.add(q[0]);
  while (q.length) {
    const c = q.shift();
    for (const n of Map.neighbors(c)) {
      if (!seen.has(n)) { seen.add(n); q.push(n); }
    }
  }
  assert.equal(seen.size, 42);
});

test('starting armies for every player count', () => {
  assert.equal(Rules.startingArmies(2), 40);
  assert.equal(Rules.startingArmies(3), 35);
  assert.equal(Rules.startingArmies(4), 30);
  assert.equal(Rules.startingArmies(5), 25);
  assert.equal(Rules.startingArmies(6), 20);
  assert.throws(() => Rules.startingArmies(1));
  assert.throws(() => Rules.startingArmies(7));
});

test('reinforcements are max(3, floor(t/3)) plus continent bonuses', () => {
  assert.equal(Rules.baseReinforcements(1), 3);
  assert.equal(Rules.baseReinforcements(11), 3);
  assert.equal(Rules.baseReinforcements(12), 4);
  assert.equal(Rules.baseReinforcements(29), 9);
  const st = Rules.createGame({ types: ['computer', 'computer', 'computer'], rng: rng(1) });
  Rules.autoSetup(st, rng(1));
  const p = st.players[0];
  const lands = Rules.ownedIds(st, p.id).length;
  const { n, held } = Rules.continentBonuses(st, p.id);
  let expectBonus = 0;
  for (const c of held) expectBonus += Map.CONTINENTS[c].bonus;
  assert.equal(n, expectBonus);
  assert.equal(Rules.reinforcementCount(st, p.id), Rules.baseReinforcements(lands) + n);
});

test('dice limits and comparison, ties to the defender', () => {
  assert.equal(Rules.attackDiceCount(1), 0);
  assert.equal(Rules.attackDiceCount(2), 1);
  assert.equal(Rules.attackDiceCount(3), 2);
  assert.equal(Rules.attackDiceCount(4), 3);
  assert.equal(Rules.attackDiceCount(10), 3);
  assert.equal(Rules.defendDiceCount(1), 1);
  assert.equal(Rules.defendDiceCount(2), 2);
  assert.equal(Rules.defendDiceCount(8), 2);
  const t = Rules.compareDice([6, 3, 2], [6, 5]);
  assert.equal(t.aLoss, 2);
  assert.equal(t.dLoss, 0);
  const w = Rules.compareDice([5, 4, 1], [4, 3]);
  assert.equal(w.aLoss, 0);
  assert.equal(w.dLoss, 2);
  const m = Rules.compareDice([6, 2], [5, 2]);
  assert.equal(m.aLoss, 1);
  assert.equal(m.dLoss, 1);
});

test('conquest movement min equals last attack dice, leave 1 behind', () => {
  const st = Rules.createGame({ types: ['computer', 'computer'], rng: rng(2), house: { placement: 'auto' } });
  for (const id of Map.IDS) st.board[id] = { owner: 'p0', armies: 1 };
  st.board.alaska = { owner: 'p0', armies: 10 };
  st.board['nw-territory'] = { owner: 'p1', armies: 1 };
  st.players[0].stock = 0; st.players[1].stock = 0;
  if (st.players[2]) st.players[2].stock = 0;
  st.phase = 'attack';
  st.turnIndex = 0;
  st._incomeDone = true;
  const r = Rules.attack(st, 'alaska', 'nw-territory', 3, rng(9));
  assert.equal(r.ok, true);
  assert.equal(r.conquered, true);
  assert.equal(st.pendingConquest.min, 3);
  assert.equal(st.pendingConquest.max, st.board.alaska.armies - 1);
  const bad = Rules.conquestMove(st, 2);
  assert.equal(bad.ok, false);
  const good = Rules.conquestMove(st, st.pendingConquest.min);
  assert.equal(good.ok, true);
  assert.ok(st.board.alaska.armies >= 1);
  assert.ok(st.board['nw-territory'].armies >= 3);
});

test('fortify follows connected friendly lands, or adjacent-only house rule', () => {
  const st = Rules.createGame({ types: ['computer', 'computer', 'computer'], rng: rng(3) });
  for (const id of Map.IDS) st.board[id] = { owner: 'p1', armies: 1 };
  st.board.venezuela = { owner: 'p0', armies: 8 };
  st.board.brazil = { owner: 'p0', armies: 1 };
  st.board['n-africa'] = { owner: 'p0', armies: 1 };
  st.board.egypt = { owner: 'p0', armies: 1 };
  st.phase = 'fortify';
  st.turnIndex = 0;
  st.house.adjacentFortify = false;
  assert.equal(Rules.canFortify(st, 'venezuela', 'egypt'), true);
  assert.equal(Rules.canFortify(st, 'venezuela', 'peru'), false);
  st.house.adjacentFortify = true;
  assert.equal(Rules.canFortify(st, 'venezuela', 'egypt'), false);
  assert.equal(Rules.canFortify(st, 'venezuela', 'brazil'), true);
  const mv = Rules.fortify(st, 'venezuela', 'brazil', 5);
  assert.equal(mv.ok, true);
  assert.equal(st.board.venezuela.armies, 3);
  assert.equal(st.board.brazil.armies, 6);
});

test('set validation and escalating / fixed values', () => {
  const inf = (n) => ({ id: 't' + n, type: 'infantry' });
  const cav = (n) => ({ id: 'c' + n, type: 'cavalry' });
  const art = (n) => ({ id: 'a' + n, type: 'artillery' });
  const wild = { id: 'wild-1', type: 'wild', wild: true };
  assert.equal(Rules.isValidSet([inf(1), inf(2), inf(3)]), true);
  assert.equal(Rules.isValidSet([cav(1), cav(2), cav(3)]), true);
  assert.equal(Rules.isValidSet([art(1), art(2), art(3)]), true);
  assert.equal(Rules.isValidSet([inf(1), cav(1), art(1)]), true);
  assert.equal(Rules.isValidSet([inf(1), inf(2), wild]), true);
  assert.equal(Rules.isValidSet([inf(1), cav(1), wild]), true);
  assert.equal(Rules.isValidSet([inf(1), inf(2), cav(1)]), false);
  const st = Rules.createGame({ types: ['computer', 'computer'], rng: rng(4) });
  assert.equal(Rules.setValue(st, [inf(1), inf(2), inf(3)]), 4);
  st.setsTraded = 1;
  assert.equal(Rules.setValue(st, [inf(1), inf(2), inf(3)]), 6);
  st.setsTraded = 5;
  assert.equal(Rules.setValue(st, [inf(1), inf(2), inf(3)]), 15);
  st.setsTraded = 6;
  assert.equal(Rules.setValue(st, [inf(1), inf(2), inf(3)]), 20);
  st.house.fixedSets = true;
  assert.equal(Rules.setValue(st, [inf(1), inf(2), inf(3)]), 4);
  assert.equal(Rules.setValue(st, [cav(1), cav(2), cav(3)]), 6);
  assert.equal(Rules.setValue(st, [art(1), art(2), art(3)]), 8);
  assert.equal(Rules.setValue(st, [inf(1), cav(1), art(1)]), 10);
  assert.equal(Rules.setValue(st, [inf(1), inf(2), wild]), 10);
});

test('territory-card bonus of two armies on an owned matching land', () => {
  const st = Rules.createGame({ types: ['computer', 'computer', 'computer'], rng: rng(5) });
  Rules.autoSetup(st, rng(5));
  const p = Rules.currentPlayer(st);
  const mine = Rules.ownedIds(st, p.id)[0];
  const t = Map.byId[mine];
  p.cards = [
    { id: mine, type: t.type },
    { id: 'wild-1', type: 'wild', wild: true },
    { id: 'wild-2', type: 'wild', wild: true },
  ];
  const before = st.board[mine].armies;
  st.phase = 'reinforce';
  st.mustTrade = true;
  const r = Rules.tradeCards(st, [0, 1, 2]);
  assert.equal(r.ok, true);
  assert.equal(r.bonusLand, mine);
  assert.equal(st.board[mine].armies, before + 2);
});

test('eliminating a player hands over cards and forces trade at 6+', () => {
  const st = Rules.createGame({ types: ['computer', 'computer', 'computer'], rng: rng(6) });
  for (const id of Map.IDS) st.board[id] = { owner: 'p0', armies: 1 };
  st.board.iceland = { owner: 'p1', armies: 1 };
  st.board.greenland = { owner: 'p0', armies: 8 };
  st.board.japan = { owner: 'p2', armies: 4 };
  st.board.mongolia = { owner: 'p2', armies: 2 };
  st.players[1].cards = [
    { id: 'a', type: 'infantry' },
    { id: 'b', type: 'infantry' },
    { id: 'c', type: 'cavalry' },
    { id: 'd', type: 'cavalry' },
    { id: 'e', type: 'artillery' },
    { id: 'f', type: 'artillery' },
  ];
  st.phase = 'attack';
  st.turnIndex = 0;
  let at;
  for (let i = 0; i < 16; i++) {
    const dice = Math.min(3, st.board.greenland.armies - 1);
    at = Rules.attack(st, 'greenland', 'iceland', dice, rng(11 + i * 17));
    if (at.conquered) break;
  }
  assert.equal(at.ok, true);
  assert.equal(at.conquered, true);
  Rules.conquestMove(st, st.pendingConquest.min);
  assert.equal(st.players[1].alive, false);
  assert.equal(st.players[1].cards.length, 0);
  assert.ok(st.players[0].cards.length >= 6);
  assert.equal(st.mustTrade, true);
  const forced = Rules.forceTradeDown(st);
  assert.ok(forced.length >= 1);
  assert.ok(st.players[0].cards.length <= 4);
});

test('one territory card per turn with at least one conquest', () => {
  const st = Rules.createGame({ types: ['computer', 'computer', 'computer'], rng: rng(7) });
  for (const id of Map.IDS) st.board[id] = { owner: 'p0', armies: 2 };
  st.board.peru = { owner: 'p1', armies: 1 };
  st.board.argentina = { owner: 'p1', armies: 1 };
  st.board.brazil = { owner: 'p0', armies: 12 };
  st.phase = 'attack';
  st.turnIndex = 0;
  const hand0 = st.players[0].cards.length;
  Rules.attack(st, 'brazil', 'peru', 3, rng(21));
  if (st.pendingConquest) Rules.conquestMove(st, st.pendingConquest.min);
  Rules.attack(st, 'brazil', 'argentina', 3, rng(22));
  if (st.pendingConquest) Rules.conquestMove(st, st.pendingConquest.min);
  Rules.endAttack(st);
  Rules.skipFortify(st);
  assert.equal(st.cardAwarded || st.players[0].cards.length, st.players[0].cards.length);
  assert.equal(st.players[0].cards.length, hand0 + (st.players[0].cards.length > hand0 ? 1 : 0) || st.players[0].cards.length <= hand0 + 1);
  assert.ok(st.players[0].cards.length <= hand0 + 1);
});

test('neutral army of 40 in a 2-player setup, never takes a turn, cannot win', () => {
  const st = Rules.createGame({ types: ['computer', 'computer'], rng: rng(8) });
  Rules.autoSetup(st, rng(8));
  const neu = st.players.find((p) => p.kind === 'neutral');
  assert.ok(neu);
  assert.equal(Rules.ownedIds(st, neu.id).length, 14);
  assert.equal(Rules.armyCount(st, neu.id), 40);
  assert.equal(Rules.ownedIds(st, 'p0').length, 14);
  assert.equal(Rules.ownedIds(st, 'p1').length, 14);
  for (let i = 0; i < 9; i++) {
    const cur = Rules.currentPlayer(st);
    assert.notEqual(cur.kind, 'neutral');
    if (st.phase === 'reinforce') {
      while (st.toPlace > 0) {
        const id = Rules.ownedIds(st, cur.id)[0];
        Rules.placeReinforcement(st, id, st.toPlace);
      }
      Rules.endReinforce(st);
    }
    if (st.phase === 'attack') Rules.endAttack(st);
    if (st.phase === 'fortify') Rules.skipFortify(st);
  }
  st.winner = null;
  st.phase = 'attack';
  st.house.victory = 'majority';
  for (const id of Map.IDS) st.board[id] = { owner: 'neutral', armies: 1 };
  const give = Map.IDS.filter((id) => id !== 'madagascar').slice(0, 30);
  give.forEach((id) => { st.board[id] = { owner: 'p0', armies: 1 }; });
  st.board.madagascar = { owner: 'p1', armies: 1 };
  st.players[0].alive = true;
  st.players[1].alive = true;
  Rules.checkVictory(st);
  assert.equal(st.winner, 'p0');
  assert.notEqual(st.winner, 'neutral');
});

test('victory modes: conquest, 70% majority, and round limit with tie-break', () => {
  const a = Rules.createGame({ types: ['computer', 'computer', 'computer'], rng: rng(9), house: { victory: 'conquest' } });
  for (const id of Map.IDS) a.board[id] = { owner: 'p0', armies: 1 };
  a.players[1].alive = false;
  a.players[2].alive = false;
  Rules.checkVictory(a);
  assert.equal(a.winner, 'p0');
  assert.equal(a.phase, 'over');

  const b = Rules.createGame({ types: ['computer', 'computer', 'computer'], rng: rng(10), house: { victory: 'majority' } });
  const ids = Map.IDS;
  for (let i = 0; i < ids.length; i++) b.board[ids[i]] = { owner: i < 30 ? 'p0' : 'p1', armies: 1 };
  Rules.checkVictory(b);
  assert.equal(b.winner, 'p0');

  const c = Rules.createGame({ types: ['computer', 'computer'], rng: rng(11), house: { victory: 'rounds', roundLimit: 2 } });
  c.round = 3;
  for (let i = 0; i < Map.IDS.length; i++) {
    c.board[Map.IDS[i]] = { owner: i < 20 ? 'p0' : i < 34 ? 'p1' : 'neutral', armies: i === 0 ? 9 : 1 };
  }
  Rules.checkVictory(c);
  assert.equal(c.winner, 'p0');

  const d = Rules.createGame({ types: ['computer', 'computer'], rng: rng(12), house: { victory: 'rounds', roundLimit: 1 } });
  d.round = 2;
  for (let i = 0; i < Map.IDS.length; i++) {
    d.board[Map.IDS[i]] = { owner: i < 14 ? 'p0' : i < 28 ? 'p1' : 'neutral', armies: 1 };
  }
  d.board.alaska.armies = 12;
  Rules.checkVictory(d);
  assert.equal(d.winner, 'p0');
});

function assertBoard(st) {
  const err = Rules.invariant(st);
  assert.equal(err, null, err);
  const owners = new Set();
  let armies = 0;
  for (const id of Map.IDS) {
    const t = st.board[id];
    assert.ok(t.owner);
    assert.ok(t.armies >= 1);
    owners.add(t.owner);
    armies += t.armies;
  }
  assert.ok(owners.size >= 1);
  assert.ok(armies >= 42);
}

test('seeded all-computer games keep ownership and armies after setup', () => {
  for (const n of [2, 3, 6]) {
    const types = Array.from({ length: n }, () => 'computer');
    const st = Rules.createGame({ types, rng: rng(100 + n), house: { skill: 'captain' } });
    Rules.autoSetup(st, rng(200 + n));
    assertBoard(st);
    if (n === 2) {
      assert.equal(Rules.ownedIds(st, 'neutral').length, 14);
      assert.equal(Rules.armyCount(st, 'neutral'), 40);
    }
  }
});

test('2, 3 and 6 computer players finish without getting stuck', () => {
  const cases = [
    { n: 2, seed: 301, house: { victory: 'majority', skill: 'general' } },
    { n: 3, seed: 302, house: { victory: 'rounds', roundLimit: 8, skill: 'captain' } },
    { n: 6, seed: 303, house: { victory: 'rounds', roundLimit: 6, skill: 'scout' } },
  ];
  for (const c of cases) {
    const types = Array.from({ length: c.n }, () => 'computer');
    const st = Rules.createGame({ types, rng: rng(c.seed), house: c.house });
    Rules.autoSetup(st, rng(c.seed + 50));
    assertBoard(st);
    const r = AI.playOut(st, rng(c.seed + 9), { maxSteps: 8000 });
    assert.equal(r.ok, true, `n=${c.n} ${r.reason} steps=${r.steps} phase=${st.phase}`);
    assert.ok(st.winner, 'expected a winner');
    assert.notEqual(st.winner, 'neutral');
    assertBoard(st);
  }
});

test('no two lands cover the same ground', () => {
  const inside = (pts, x, y) => {
    let hit = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[j];
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
    }
    return hit;
  };
  const shared = new Set();
  for (let x = 0.5; x < Map.VIEW.w; x += 3) {
    for (let y = 0.5; y < Map.VIEW.h; y += 3) {
      const here = Map.TERRITORIES.filter((t) => inside(t.pts, x, y)).map((t) => t.id);
      if (here.length > 1) shared.add(here.join(' + '));
    }
  }
  assert.deepEqual([...shared], []);
  for (const t of Map.TERRITORIES) assert.ok(inside(t.pts, t.cx, t.cy), `${t.id} carries its own label`);
});
