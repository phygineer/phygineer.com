import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
await import('./rules.js');
await import('./ai.js');
const { Rules } = window;
const { AI } = window;

function seats(n, computer = false) {
  return Array.from({ length: n }, (_, i) => ({
    name: Rules.TOKENS[i].name,
    token: Rules.TOKENS[i].id,
    computer,
  }));
}

function go(state, action, rng) {
  const res = Rules.apply(state, action, rng || (() => 0.1));
  assert.equal(res.error, null, res.error);
  return res.state;
}

test('board composition', () => {
  const c = Rules.boardComposition();
  assert.equal(c.length, 40);
  assert.equal(Rules.BOARD.length, 40);
  assert.equal(c.types.street, 22);
  assert.equal(c.types.rail, 4);
  assert.equal(c.types.util, 2);
  assert.equal(c.types.chance, 3);
  assert.equal(c.types.chest, 3);
  assert.equal(c.types.tax, 2);
  assert.equal(c.types.go, 1);
  assert.equal(c.types.jail, 1);
  assert.equal(c.types.park, 1);
  assert.equal(c.types.gotojail, 1);
  assert.equal(c.groups.brown, 2);
  assert.equal(c.groups.sky, 3);
  assert.equal(c.groups.rose, 3);
  assert.equal(c.groups.ember, 3);
  assert.equal(c.groups.crimson, 3);
  assert.equal(c.groups.gold, 3);
  assert.equal(c.groups.pine, 3);
  assert.equal(c.groups.navy, 2);
  assert.equal(Rules.CHANCE.length, 16);
  assert.equal(Rules.CHEST.length, 16);
});

test('movement and salary', () => {
  let s = Rules.createState({ players: seats(2) }, () => 0.4);
  s = go(s, { type: 'roll', dice: [2, 3] });
  assert.equal(s.players[0].pos, 5);
  assert.equal(s.players[0].cash, 1500);

  s = Rules.createState({ players: seats(2) }, () => 0.4);
  s.players[0].pos = 39;
  s = go(s, { type: 'roll', dice: [1, 1] });
  assert.equal(s.players[0].pos, 1);
  assert.equal(s.players[0].cash, 1700);

  s = Rules.createState({ players: seats(2), rules: { doubleGo: true } }, () => 0.4);
  s.players[0].pos = 38;
  s = go(s, { type: 'roll', dice: [1, 1] });
  assert.equal(s.players[0].pos, 0);
  assert.equal(s.players[0].cash, 1900);
});

function finishBuy(s) {
  if (s.phase === 'buy') {
    s.rules.auctions = false;
    const price = Rules.space(s.pending.space).price;
    s = go(s, s.players[s.current].cash >= price ? { type: 'buy' } : { type: 'decline' });
  }
  return s;
}

test('third doubles send to lockup', () => {
  let s = Rules.createState({ players: seats(2), rules: { auctions: false } }, () => 0.4);
  s.chest = ['k-fee', 'k-fee', 'k-fee'];
  s.chance = ['c-div', 'c-div', 'c-div'];
  s = finishBuy(go(s, { type: 'roll', dice: [1, 1] }));
  assert.equal(s.doubles, 1);
  assert.equal(s.current, 0);
  assert.equal(s.phase, 'start');
  s = finishBuy(go(s, { type: 'roll', dice: [2, 2] }));
  assert.equal(s.doubles, 2);
  assert.equal(s.phase, 'start');
  s = go(s, { type: 'roll', dice: [3, 3] });
  assert.equal(s.players[0].pos, 10);
  assert.equal(s.players[0].jail, true);
  assert.equal(s.current, 1);
});

test('every jail exit', () => {
  let s = Rules.createState({ players: seats(2) }, () => 0.4);
  s.players[0].jail = true;
  s.players[0].pos = 10;
  s = go(s, { type: 'roll', dice: [2, 2] });
  assert.equal(s.players[0].jail, false);
  assert.equal(s.players[0].pos, 14);
  assert.equal(s.phase === 'start' || s.phase === 'buy' || s.phase === 'post', true);

  s = Rules.createState({ players: seats(2) }, () => 0.4);
  s.players[0].jail = true;
  s.players[0].pos = 10;
  s = go(s, { type: 'payJail' });
  assert.equal(s.players[0].jail, false);
  assert.equal(s.players[0].cash, 1450);
  s = go(s, { type: 'roll', dice: [1, 2] });
  assert.equal(s.players[0].pos, 13);

  s = Rules.createState({ players: seats(2) }, () => 0.4);
  s.players[0].jail = true;
  s.players[0].pos = 10;
  s.players[0].cards = 1;
  s.players[0].cardOrigin = ['chance'];
  s = go(s, { type: 'useJailCard' });
  assert.equal(s.players[0].jail, false);
  assert.equal(s.players[0].cards, 0);
  assert.ok(s.chanceDiscard.includes('c-jailcard') || s.chance.includes('c-jailcard'));

  s = Rules.createState({ players: seats(2) }, () => 0.4);
  s.players[0].jail = true;
  s.players[0].pos = 10;
  s = go(s, { type: 'roll', dice: [1, 2] });
  assert.equal(s.players[0].jail, true);
  assert.equal(s.current, 1);
  s.current = 0;
  s.phase = 'start';
  s = go(s, { type: 'roll', dice: [1, 3] });
  s.current = 0;
  s.phase = 'start';
  s.players[0].jail = true;
  s.players[0].jailRolls = 2;
  s = go(s, { type: 'roll', dice: [1, 4] });
  assert.equal(s.players[0].jail, false);
  assert.equal(s.players[0].cash, 1450);
  assert.equal(s.players[0].pos, 15);
});

test('all rent types', () => {
  let s = Rules.createState({ players: seats(2) }, () => 0.4);
  s.deed[1].owner = 1;
  assert.equal(Rules.rentOn(s, 1, 7), 2);

  s.deed[3].owner = 1;
  assert.equal(Rules.rentOn(s, 1, 7), 4);

  s.deed[1].houses = 1;
  assert.equal(Rules.rentOn(s, 1, 7), 10);
  s.deed[1].houses = 4;
  assert.equal(Rules.rentOn(s, 1, 7), 160);
  s.deed[1].houses = 5;
  assert.equal(Rules.rentOn(s, 1, 7), 250);
  s.deed[1].mortgaged = true;
  assert.equal(Rules.rentOn(s, 1, 7), 0);
  s.deed[1].mortgaged = false;
  s.deed[1].houses = 0;

  s.deed[5].owner = 1;
  assert.equal(Rules.rentOn(s, 5, 7), 25);
  s.deed[15].owner = 1;
  assert.equal(Rules.rentOn(s, 5, 7), 50);
  s.deed[25].owner = 1;
  s.deed[35].owner = 1;
  assert.equal(Rules.rentOn(s, 5, 7), 200);

  s.dice = [2, 4];
  s.deed[12].owner = 1;
  assert.equal(Rules.rentOn(s, 12, 6), 24);
  s.deed[28].owner = 1;
  assert.equal(Rules.rentOn(s, 12, 6), 60);

  s.players[1].jail = true;
  s.rules.noRentInJail = true;
  assert.equal(Rules.rentOn(s, 12, 6), 0);
});

test('even building', () => {
  let s = Rules.createState({ players: seats(2) }, () => 0.4);
  s.deed[1].owner = 0;
  s.deed[3].owner = 0;
  s.players[0].cash = 2000;
  s = go(s, { type: 'build', space: 1 });
  assert.equal(s.deed[1].houses, 1);
  const bad = Rules.apply(s, { type: 'build', space: 1 });
  assert.ok(bad.error);
  s = go(s, { type: 'build', space: 3 });
  assert.equal(s.deed[3].houses, 1);
  s = go(s, { type: 'build', space: 1 });
  assert.equal(s.deed[1].houses, 2);
});

test('housing shortage', () => {
  let s = Rules.createState({ players: seats(2) }, () => 0.4);
  s.deed[1].owner = 0;
  s.deed[3].owner = 0;
  s.housesBank = 0;
  s.players[0].cash = 2000;
  const res = Rules.apply(s, { type: 'build', space: 1 });
  assert.match(res.error, /shortage|no houses/i);
  assert.equal(s.housesBank, 0);
});

test('mortgage interest', () => {
  let s = Rules.createState({ players: seats(2) }, () => 0.4);
  s.deed[1].owner = 0;
  s = go(s, { type: 'mortgage', space: 1 });
  assert.equal(s.deed[1].mortgaged, true);
  assert.equal(s.players[0].cash, 1500 + 30);
  assert.equal(Rules.liftCost(1), 33);
  s = go(s, { type: 'unmortgage', space: 1 });
  assert.equal(s.deed[1].mortgaged, false);
  assert.equal(s.players[0].cash, 1500 + 30 - 33);
});

test('auction result', () => {
  let s = Rules.createState({ players: seats(2) }, () => 0.4);
  s.phase = 'buy';
  s.pending = { kind: 'buy', space: 1 };
  s = go(s, { type: 'decline' });
  assert.equal(s.phase, 'auction');
  assert.equal(s.pending.toAct, 1);
  s = go(s, { type: 'auctionBid', amount: 40 });
  s = go(s, { type: 'auctionPass' });
  assert.equal(s.deed[1].owner, 1);
  assert.equal(s.players[1].cash, 1460);
});

test('trade validation', () => {
  let s = Rules.createState({ players: seats(2) }, () => 0.4);
  s.deed[1].owner = 0;
  s.deed[6].owner = 1;
  const ok = Rules.validateTrade(s, {
    from: 0, to: 1,
    give: { cash: 50, properties: [1], cards: 0 },
    want: { cash: 0, properties: [6], cards: 0 },
  });
  assert.equal(ok, null);

  s.deed[3].owner = 0;
  s.deed[1].houses = 1;
  const blocked = Rules.validateTrade(s, {
    from: 0, to: 1,
    give: { cash: 0, properties: [1], cards: 0 },
    want: { cash: 10, properties: [], cards: 0 },
  });
  assert.match(blocked, /buildings/i);

  const self = Rules.validateTrade(s, {
    from: 0, to: 0,
    give: { cash: 1, properties: [], cards: 0 },
    want: { cash: 0, properties: [], cards: 0 },
  });
  assert.ok(self);
});

test('bankruptcy to a player', () => {
  let s = Rules.createState({ players: seats(2) }, () => 0.4);
  s.deed[1].owner = 0;
  s.deed[3].owner = 0;
  s.players[0].cash = 3;
  s.phase = 'debt';
  s.pending = { kind: 'debt', player: 0, amount: 100, creditor: 1, reason: 'rent' };
  s = go(s, { type: 'mortgage', space: 1 });
  s = go(s, { type: 'mortgage', space: 3 });
  assert.equal(s.players[0].cash, 63);
  const still = Rules.apply(s, { type: 'payDebt' });
  assert.ok(still.error);
  s = go(s, { type: 'bankrupt' });
  assert.equal(s.players[0].bankrupt, true);
  assert.equal(s.deed[1].owner, 1);
  assert.equal(s.deed[3].owner, 1);
  assert.equal(s.phase, 'over');
  assert.equal(s.winner, 1);
});

test('bankruptcy to the bank auctions titles', () => {
  let s = Rules.createState({ players: seats(3) }, () => 0.4);
  s.deed[6].owner = 0;
  s.players[0].cash = 5;
  s.phase = 'debt';
  s.pending = { kind: 'debt', player: 0, amount: 200, creditor: 'bank', reason: 'tax' };
  s = go(s, { type: 'bankrupt' });
  assert.equal(s.players[0].bankrupt, true);
  assert.equal(s.phase, 'auction');
  assert.equal(s.pending.space, 6);
  assert.equal(s.deed[6].owner, null);
  s = go(s, { type: 'auctionBid', amount: 20 });
  while (s.phase === 'auction') {
    const acts = Rules.legalActions(s);
    const pass = acts.find((a) => a.type === 'auctionPass');
    s = go(s, pass || acts[0]);
  }
  assert.ok(s.deed[6].owner === 1 || s.deed[6].owner === 2);
});

test('seeded all-computer simulation conserves assets', () => {
  const rng = Rules.mulberry32(22);
  let s = Rules.createState({
    players: seats(4, true),
    rules: { auctions: true, roundLimit: 20, freeParkingJackpot: true },
  }, rng);
  let n = 0;
  while (s.phase !== 'over' && n < 8000) {
    const acts = Rules.legalActions(s);
    assert.ok(acts.length, `stuck at phase ${s.phase} turn ${s.turnIndex}`);
    const act = AI.choose(s, rng, acts) || acts[0];
    const res = Rules.apply(s, act, rng);
    assert.equal(res.error, null, res.error + ' ' + JSON.stringify(act));
    s = res.state;
    const issues = Rules.invariants(s);
    assert.deepEqual(issues, [], issues.join('; ') + ' after ' + act.type);
    n += 1;
  }
  assert.equal(s.phase, 'over');
  assert.ok(s.winner != null);
  assert.ok(n > 10);
});
