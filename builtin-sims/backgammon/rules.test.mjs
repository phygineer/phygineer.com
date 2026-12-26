import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
await import('./rules.js');
await import('./ai.js');
const Rules = window.Rules;
const AI = window.BackgammonAI;

// ---------- helpers ----------
/** Build a position from { point: count } maps in each player's own numbering. */
function posFrom(ivory, ebony) {
  const pos = Rules.emptyPos();
  for (const [p, map] of [[0, ivory], [1, ebony]]) {
    let n = 0;
    for (const [k, v] of Object.entries(map)) {
      const i = k === 'bar' ? 25 : k === 'off' ? 0 : +k;
      pos[p][i] += v;
      n += v;
    }
    pos[p][0] += 15 - n; // the rest are borne off
  }
  return pos;
}
function game(pos, turn, d1, d2, rules = {}, match = Rules.newMatch(0)) {
  const s = { ...Rules.newGame(match, rules), pos, turn, phase: 'roll' };
  return Rules.roll(s, d1, d2);
}
function rollState(pos, turn, rules = {}, match = Rules.newMatch(0)) {
  return { ...Rules.newGame(match, rules), pos, turn, phase: 'roll' };
}
const key = (m) => `${m.from}/${m.to}:${m.die}`;
const keys = (ms) => ms.map(key).sort();
function mulberry(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- setup ----------
test('starting position: 2-5-3-5 for both sides, 15 checkers and 167 pips each', () => {
  const pos = Rules.startPos();
  for (const p of [0, 1]) {
    assert.equal(pos[p][24], 2);
    assert.equal(pos[p][13], 5);
    assert.equal(pos[p][8], 3);
    assert.equal(pos[p][6], 5);
    assert.equal(Rules.countCheckers(pos, p), 15);
    assert.equal(Rules.pips(pos, p), 167);
  }
  // the two armies never share a point: Ivory's 24 is Ebony's 1, which is empty
  for (let i = 1; i <= 24; i++) assert.ok(!(pos[0][i] && pos[1][25 - i]), `point ${i} shared`);
  const s = Rules.newGame();
  assert.equal(s.phase, 'opening');
  assert.deepEqual(s.cube, { value: 1, owner: -1 });
});

test('opening roll: ties are rerolled, the higher die starts and plays both dice', () => {
  let s = Rules.newGame();
  s = Rules.rollOpening(s, 4, 4);
  assert.equal(s.phase, 'opening');
  assert.deepEqual(s.opening, [4, 4]);
  s = Rules.rollOpening(s, 2, 5);
  assert.equal(s.phase, 'move');
  assert.equal(s.turn, 1);
  assert.deepEqual(s.left.slice().sort(), [2, 5]);
  const t = Rules.rollOpening(Rules.newGame(), 6, 1);
  assert.equal(t.turn, 0);
  assert.deepEqual(t.dice, [6, 1]);
  assert.throws(() => Rules.rollOpening(t, 3, 2));
  assert.throws(() => Rules.rollOpening(Rules.newGame(), 0, 2));
});

test('direction: Ivory and Ebony move in opposite directions on the board', () => {
  const s0 = game(Rules.startPos(), 0, 6, 5);
  for (const m of Rules.legalMoves(s0)) assert.ok(m.to < m.from);
  // Ivory 24/18 lands on absolute 18; Ebony 24/18 lands on absolute 7
  assert.equal(Rules.toAbs(0, 18), 18);
  assert.equal(Rules.toAbs(1, 18), 7);
  assert.equal(Rules.toAbs(1, Rules.toAbs(1, 9)), 9);
  const s1 = game(Rules.startPos(), 1, 6, 5);
  const after = Rules.move(s1, { from: 24, die: 6 });
  assert.equal(after.pos[1][18], 1);
  assert.equal(after.pos[1][24], 1);
  assert.equal(after.pos[0][7], 0); // Ivory's own point 7 is the absolute 7
});

test('blocked points cannot be landed on, also not in the middle of a combined move', () => {
  // Ivory on 10, Ebony holds Ivory's 7 (Ebony's 18) and 4 (Ebony's 21)
  const pos = posFrom({ 13: 1, 10: 1, 1: 13 }, { 18: 2, 21: 2, 13: 11 });
  const s = game(pos, 0, 3, 3);
  assert.ok(!Rules.legalMoves(s).some((m) => m.from === 10));
  assert.match(Rules.whyNot(s, 10), /blocked/);
  // 6-3 from 10: 10/4 is blocked, 10/7 is blocked
  const t = game(pos, 0, 6, 3);
  assert.ok(Rules.legalMoves(t).every((m) => m.from !== 10));
  assert.equal(Rules.isOpen(pos, 0, 7), false);
  assert.equal(Rules.isOpen(pos, 0, 8), true);
});

test('hitting a blot sends it to the bar', () => {
  const pos = posFrom({ 24: 2, 13: 13 }, { 6: 1, 13: 14 }); // Ebony blot on its 6 = Ivory's 19
  const s = game(pos, 0, 5, 1);
  const m = Rules.legalMoves(s).find((x) => x.from === 24 && x.die === 5);
  assert.equal(m.hit, true);
  const after = Rules.move(s, { from: 24, die: 5 });
  assert.equal(after.pos[1][25], 1);
  assert.equal(after.pos[1][6], 0);
  assert.equal(after.pos[0][19], 1);
  assert.equal(Rules.formatTurn(after.moved), '24/19*');
});

test('a checker on the bar must enter first; dancing when the entry points are blocked', () => {
  const pos = posFrom({ bar: 1, 13: 14 }, { 6: 2, 5: 2, 13: 11 }); // Ebony holds Ivory's 19 and 20
  let s = game(pos, 0, 6, 5);
  assert.deepEqual(Rules.legalMoves(s), []);
  assert.match(Rules.explainNoMove(s), /cannot enter from the bar/);
  const passed = Rules.confirm(s);
  assert.equal(passed.turn, 1);
  assert.equal(passed.phase, 'roll');
  s = game(pos, 0, 6, 2);
  const legal = Rules.legalMoves(s);
  assert.ok(legal.length > 0 && legal.every((m) => m.from === 25));
  assert.equal(legal[0].to, 23);
  assert.match(Rules.whyNot(s, 13), /bar/);
  const after = Rules.move(s, { from: 25, die: 2 });
  assert.equal(Rules.formatTurn(after.moved), 'bar/23');
  // now the 6 can be played by any checker
  assert.ok(Rules.legalMoves(after).some((m) => m.from === 13));
});

test('two checkers on the bar with one entry point open: one enters, the rest of the roll is lost', () => {
  const pos = posFrom({ bar: 2, 13: 13 }, { 6: 2, 13: 13 });
  const s = game(pos, 0, 6, 3);
  const turns = Rules.legalTurns(s.pos, 0, s.left);
  assert.ok(turns.every((t) => t.moves.length === 1 && t.moves[0].from === 25 && t.moves[0].to === 22));
});

test('doubles give four moves', () => {
  const s = game(Rules.startPos(), 0, 3, 3);
  assert.equal(s.left.length, 4);
  assert.equal(s.need, 4);
  let t = s;
  for (let i = 0; i < 3; i++) t = Rules.move(t, { from: 8, die: 3 });
  t = Rules.move(t, { from: 5, die: 3 });
  assert.ok(Rules.turnComplete(t));
  assert.equal(t.pos[0][5], 2);
  assert.equal(t.pos[0][2], 1);
  assert.equal(Rules.formatTurn(t.moved), '8/2 8/5(2)');
  const turns = Rules.legalTurns(Rules.startPos(), 0, [3, 3, 3, 3]);
  assert.ok(turns.every((x) => x.moves.length === 4));
});

test('both dice must be used when possible', () => {
  // Ivory 9 and 1-point checkers; Ebony blocks Ivory's 3 (Ebony's 22).
  // 6-2: 9/3 is blocked, 9/7 then 7/1 uses both; so 9/7 first is the only start.
  const pos = posFrom({ 9: 1, 1: 14 }, { 22: 2, 13: 13 });
  const s = game(pos, 0, 6, 2);
  assert.equal(s.need, 2);
  assert.deepEqual(keys(Rules.legalMoves(s)), ['9/7:2']);
  // A case where a first move would kill the second die
  // Ivory 20 and 14; Ebony holds Ivory 8 (Ebony 17) and Ivory 12 (Ebony 13).
  // Roll 6-2: 20/14 then 14/12? 12 blocked. 14/8 blocked. 20/18 then 18/12 blocked, 14/12 blocked, 18/12 blocked...
  const pos2 = posFrom({ 20: 1, 16: 1, 1: 13 }, { 17: 2, 13: 2, 1: 11 });
  const t = game(pos2, 0, 6, 2);
  const turns = Rules.legalTurns(pos2, 0, [6, 2]);
  const max = Math.max(...turns.map((x) => x.moves.length));
  assert.equal(t.need, max);
  for (const m of Rules.legalMoves(t)) {
    const after = Rules.move(t, m);
    assert.equal(Rules.maxPlayable(after.pos, 0, after.left), t.need - 1, `first move ${key(m)} keeps the full turn`);
  }
});

test('a first move that would leave a playable die unused is refused with an explanation', () => {
  // Ivory: 8 and 7. Ebony holds Ivory's 2 and 3 (Ebony's 23 and 22).
  // Roll 5-1: 8/3 blocked; 8/7 then 7/2 blocked... set up so 7/6 (1) then 8/3? blocked.
  // Use: Ivory 13 and 10, Ebony holds Ivory 7 (Ebony 18). Roll 6-3:
  //   13/7 blocked; 13/10 ok, 10/4 ok, 10/7 blocked, 13/4 via 10 ok.
  // Playing 10/4 (6) first leaves 3: 13/10 ok -> both used. Fine.
  // Build a sharp case instead: Ivory single checker on 10, Ebony holds Ivory 5 (Ebony 20).
  // Roll 5-4: 10/5 blocked; 10/6 (4) then 6/1 (5) uses both. So the 4 must be played first.
  const pos = posFrom({ 10: 1, 1: 14 }, { 20: 2, 13: 13 });
  const s = game(pos, 0, 5, 4);
  assert.equal(s.need, 2);
  assert.deepEqual(keys(Rules.legalMoves(s)), ['10/6:4']);
  assert.throws(() => Rules.move(s, { from: 10, die: 5 }));
  // with a second checker: Ivory 10 and 2, the 2/off needs all home... not home yet.
  const pos2 = posFrom({ 10: 1, 3: 1, 1: 13 }, { 20: 2, 13: 13 });
  const t = game(pos2, 0, 5, 4);
  // 3/off is not allowed (10 is outside home), so the 4 then 5 sequence through 10/6/1 is forced
  assert.equal(t.need, 2);
  for (const m of Rules.legalMoves(t)) {
    const after = Rules.move(t, m);
    assert.equal(Rules.legalMoves(after).length > 0, true);
  }
  assert.match(Rules.whyNot(s, 10, 5), /blocked/);
  assert.match(Rules.whyNot(t, 3, 0), /not all your checkers are home/);
});

test('larger-die rule: if only one die can be played, it must be the larger one', () => {
  // Ivory one checker on 10. Ebony holds Ivory's 4 (Ebony 21) and 1 (Ebony 24) and 5 (Ebony 20).
  // Roll 6-3: 10/4 blocked. 10/7 (3) then 7/1 blocked; 10/7 then 7/4? that is 3 again (no).
  // 6 first: 10/4 blocked. So only the 3 can be played: allowed.
  // To test the larger rule: Ivory on 10. Ebony holds Ivory 1 and 5 and 2.
  // Roll 6-3: 10/4 (6) ok, then 4/1 (3) blocked. 10/7 (3) ok, then 7/1 (6) blocked. Only one die each way -> must play the 6.
  const pos = posFrom({ 10: 1, 0: 0, off: 14 }, { 24: 2, 20: 2, 23: 2, 13: 9 });
  const s = game(pos, 0, 6, 3);
  assert.equal(s.need, 1);
  assert.deepEqual(keys(Rules.legalMoves(s)), ['10/4:6']);
  assert.throws(() => Rules.move(s, { from: 10, die: 3 }));
  const turns = Rules.legalTurns(pos, 0, [6, 3]);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].moves[0].die, 6);
  // when the larger die cannot be played at all, the smaller one is fine
  const pos2 = posFrom({ 10: 1, off: 14 }, { 21: 2, 20: 2, 24: 2, 13: 9 }); // Ivory 4 blocked
  const t = game(pos2, 0, 6, 3);
  assert.deepEqual(keys(Rules.legalMoves(t)), ['10/7:3']);
});

test('the larger-die explanation names the rule', () => {
  const pos = posFrom({ 10: 1, 9: 1, off: 13 }, { 24: 2, 20: 2, 23: 2, 13: 9 });
  // 9/6 then 6/? ... check what is legal and that refusing a small-die move explains the rule when it applies
  const s = game(pos, 0, 6, 3);
  if (s.need === 1) {
    const small = Rules.dieMoves(s.pos, 0, 3)[0];
    assert.match(Rules.whyNot(s, small.from), /larger/);
  } else {
    assert.ok(s.need === 2);
  }
  const one = posFrom({ 10: 1, off: 14 }, { 24: 2, 20: 2, 23: 2, 13: 9 });
  const t = game(one, 0, 6, 3);
  assert.equal(Rules.whyNot(t, 10), '');
  assert.match(Rules.whyNot(t, 10, 7), /larger one \(6\)/);
  assert.match(Rules.whyNot(t, 10, 8), /No die moves/);
  assert.match(Rules.whyNot(t, 10, 5), /blocked/);
});

test('bearing off: only with every checker home, exact dice and higher dice from the highest point', () => {
  // not all home: no bearing off
  const notHome = posFrom({ 7: 1, 3: 14 }, { 1: 15 });
  let s = game(notHome, 0, 3, 1);
  assert.ok(!Rules.legalMoves(s).some((m) => m.to === 0 && m.from === 3 && m.die === 3 && notHome[0][7]));
  assert.ok(Rules.legalMoves(s).every((m) => m.to !== 0));
  // exact
  const home = posFrom({ 6: 2, 4: 2, 2: 1 }, { 1: 15 });
  s = game(home, 0, 4, 2);
  const legal = Rules.legalMoves(s);
  assert.ok(legal.some((m) => m.from === 4 && m.to === 0 && m.die === 4));
  assert.ok(legal.some((m) => m.from === 2 && m.to === 0 && m.die === 2));
  // a larger die cannot bear off from a lower point while a checker is higher
  s = game(posFrom({ 5: 1, 3: 1 }, { 1: 15 }), 0, 6, 4);
  const big = Rules.dieMoves(s.pos, 0, 6);
  assert.deepEqual(big.map((m) => `${m.from}/${m.to}`), ['5/0']);
  assert.ok(!Rules.dieMoves(s.pos, 0, 4).some((m) => m.from === 3 && m.to === 0));
  // the highest point can be cleared by a larger die
  s = game(posFrom({ 3: 1, 2: 1 }, { 1: 15 }), 0, 6, 5);
  const after = Rules.move(s, { from: 3, die: 6 });
  assert.equal(after.pos[0][0], 14);
  assert.equal(Rules.formatTurn(after.moved), '3/off');
  // must move inside the home board if the die cannot bear off but can move
  s = game(posFrom({ 6: 1, 2: 1 }, { 1: 15 }), 0, 5, 1);
  assert.ok(Rules.legalMoves(s).some((m) => m.from === 6 && m.to === 1));
  assert.ok(!Rules.legalMoves(s).some((m) => m.from === 2 && m.die === 5));
});

test('a hit checker stops the bear-off until it comes home again', () => {
  const p2 = posFrom({ 6: 3, 5: 3, 4: 3, 3: 3, 2: 2, bar: 1 }, { 1: 2, 13: 13 });
  const s = game(p2, 0, 6, 6);
  // on the bar: must enter (Ebony's 1 = Ivory's 24 is blocked? Ebony holds its own 1 = Ivory 24; entering with 6 goes to Ivory 19, open)
  const legal = Rules.legalMoves(s);
  assert.ok(legal.every((m) => m.from === 25));
  const after = Rules.move(s, { from: 25, die: 6 });
  assert.ok(Rules.legalMoves(after).every((m) => m.to !== 0), 'no bearing off while a checker is outside');
});

test('gammon and backgammon scoring, multiplied by the cube', () => {
  const near = (ebony) => game(posFrom({ 1: 1 }, ebony), 0, 2, 1);
  // single: Ebony has borne off one checker
  let s = Rules.move(near({ 6: 14 }), { from: 1, die: 2 });
  assert.equal(s.phase, 'over');
  assert.equal(s.result.kind, 'single');
  assert.equal(s.result.points, 1);
  // gammon: Ebony has borne off none, nothing in Ivory's home or on the bar
  s = Rules.move(near({ 6: 10, 12: 5, off: 0 }), { from: 1, die: 2 });
  assert.equal(s.result.kind, 'gammon');
  assert.equal(s.result.points, 2);
  // backgammon: a checker in the winner's home board (Ebony's 19-24)
  s = Rules.move(near({ 6: 14, 20: 1 }), { from: 1, die: 2 });
  assert.equal(s.result.kind, 'backgammon');
  assert.equal(s.result.points, 3);
  // backgammon: a checker on the bar
  s = Rules.move(near({ 6: 14, bar: 1 }), { from: 1, die: 2 });
  assert.equal(s.result.kind, 'backgammon');
  // the cube multiplies
  const g = { ...near({ 6: 10, 12: 5 }), cube: { value: 4, owner: 1 } };
  s = Rules.move(g, { from: 1, die: 2 });
  assert.equal(s.result.points, 8);
  assert.equal(Rules.gameKind(posFrom({ off: 15 }, { 6: 15 }), 0), 'gammon');
});

test('cube: offer only before rolling when centred or owned; take and pass', () => {
  let s = rollState(Rules.startPos(), 0);
  assert.ok(Rules.canDouble(s));
  s = Rules.offerDouble(s);
  assert.equal(s.phase, 'offer');
  assert.equal(s.offeredBy, 0);
  const taken = Rules.takeDouble(s);
  assert.deepEqual(taken.cube, { value: 2, owner: 1 });
  assert.equal(taken.phase, 'roll');
  assert.equal(taken.turn, 0);
  // Ivory no longer owns the cube: cannot redouble
  assert.ok(!Rules.canDouble(taken));
  assert.match(Rules.whyNoDouble(taken), /owns the cube/);
  // after Ivory's turn, Ebony owns it and may redouble
  const ebonyTurn = { ...taken, turn: 1 };
  assert.ok(Rules.canDouble(ebonyTurn));
  const re = Rules.takeDouble(Rules.offerDouble(ebonyTurn));
  assert.deepEqual(re.cube, { value: 4, owner: 0 });
  // pass: the doubler wins the current value
  const passed = Rules.passDouble(Rules.offerDouble(ebonyTurn));
  assert.equal(passed.phase, 'over');
  assert.equal(passed.result.winner, 1);
  assert.equal(passed.result.kind, 'pass');
  assert.equal(passed.result.points, 2);
  // not after rolling, and not with the cube switched off
  assert.ok(!Rules.canDouble(Rules.roll(rollState(Rules.startPos(), 0), 3, 1)));
  assert.ok(!Rules.canDouble(rollState(Rules.startPos(), 0, { cube: false })));
  assert.throws(() => Rules.offerDouble(rollState(Rules.startPos(), 0, { cube: false })));
});

test('Crawford rule: no doubling in the game after someone first reaches match point minus one', () => {
  const rules = { cube: true, crawford: true };
  let m = Rules.newMatch(5);
  m = Rules.scoreMatch(m, { winner: 0, points: 2 }, rules);
  assert.equal(m.crawfordGame, false);
  m = Rules.scoreMatch(m, { winner: 0, points: 2 }, rules); // 4-0: Ivory one point short
  assert.equal(m.crawfordGame, true);
  const g = rollState(Rules.startPos(), 1, rules, m);
  assert.ok(!Rules.canDouble(g));
  assert.match(Rules.whyNoDouble(g), /Crawford/);
  m = Rules.scoreMatch(m, { winner: 1, points: 1 }, rules); // 4-1, post-Crawford
  assert.equal(m.crawfordGame, false);
  assert.ok(Rules.canDouble(rollState(Rules.startPos(), 1, rules, m)));
  m = Rules.scoreMatch(m, { winner: 1, points: 3 }, rules); // 4-4: no second Crawford game
  assert.equal(m.crawfordGame, false);
  m = Rules.scoreMatch(m, { winner: 1, points: 1 }, rules);
  assert.equal(m.over, true);
  assert.equal(m.winner, 1);
  // with the rule off there is never a Crawford game
  let n = Rules.newMatch(3);
  n = Rules.scoreMatch(n, { winner: 0, points: 2 }, { cube: true, crawford: false });
  assert.equal(n.crawfordGame, false);
  // a single game ends the match at once
  const one = Rules.scoreMatch(Rules.newMatch(1), { winner: 1, points: 2 }, rules);
  assert.equal(one.over, true);
  // money play never ends
  const money = Rules.scoreMatch(Rules.newMatch(0), { winner: 0, points: 64 }, rules);
  assert.equal(money.over, false);
});

test('Jacoby rule: gammons count single with the cube unturned, in money play only', () => {
  const near = (rules, match, cube = { value: 1, owner: -1 }) => ({ ...game(posFrom({ 1: 1 }, { 6: 10, 12: 5 }), 0, 2, 1, rules, match), cube });
  let s = Rules.move(near({ jacoby: true }, Rules.newMatch(0)), { from: 1, die: 2 });
  assert.equal(s.result.kind, 'gammon');
  assert.equal(s.result.points, 1);
  assert.equal(s.result.jacoby, true);
  s = Rules.move(near({ jacoby: true }, Rules.newMatch(0), { value: 2, owner: 1 }), { from: 1, die: 2 });
  assert.equal(s.result.points, 4);
  s = Rules.move(near({ jacoby: true }, Rules.newMatch(5)), { from: 1, die: 2 });
  assert.equal(s.result.points, 2, 'Jacoby does not apply in match play');
  s = Rules.move(near({ jacoby: false }, Rules.newMatch(0)), { from: 1, die: 2 });
  assert.equal(s.result.points, 2);
});

test('notation: hits, bar, off, combined and repeated moves', () => {
  assert.equal(Rules.formatTurn([{ from: 24, to: 18, hit: true }]), '24/18*');
  assert.equal(Rules.formatTurn([{ from: 25, to: 22 }]), 'bar/22');
  assert.equal(Rules.formatTurn([{ from: 6, to: 0 }]), '6/off');
  assert.equal(Rules.formatTurn([{ from: 13, to: 7 }, { from: 13, to: 7 }]), '13/7(2)');
  assert.equal(Rules.formatTurn([{ from: 24, to: 18 }, { from: 18, to: 13 }]), '24/13');
  assert.equal(Rules.formatTurn([{ from: 24, to: 18, hit: true }, { from: 18, to: 13 }]), '24/18*/13');
  assert.equal(Rules.formatTurn([{ from: 8, to: 5 }, { from: 6, to: 5 }]), '8/5 6/5');
  assert.equal(Rules.formatTurn([]), 'no move');
});

test('state is never changed in place', () => {
  const s = Rules.rollOpening(Rules.newGame(), 3, 1);
  const snap = JSON.stringify(s);
  const legal = Rules.legalMoves(s);
  const next = Rules.move(s, legal[0]);
  Rules.legalTurns(s.pos, s.turn, s.left);
  Rules.whyNot(s, 13);
  assert.equal(JSON.stringify(s), snap);
  assert.notEqual(next.pos, s.pos);
  const r = rollState(Rules.startPos(), 0);
  const rs = JSON.stringify(r);
  Rules.takeDouble(Rules.offerDouble(r));
  Rules.passDouble(Rules.offerDouble(r));
  assert.equal(JSON.stringify(r), rs);
  const m = Rules.newMatch(5);
  Rules.scoreMatch(m, { winner: 0, points: 2 });
  assert.deepEqual(m.score, [0, 0]);
});

test('legalTurns and legalMoves agree on the opening rolls', () => {
  for (let a = 1; a <= 6; a++) {
    for (let b = 1; b <= 6; b++) {
      const s = game(Rules.startPos(), 0, a, b);
      const turns = Rules.legalTurns(s.pos, 0, s.left);
      const firsts = new Set(Rules.legalMoves(s).map((m) => `${m.from}/${m.die}`));
      assert.ok(turns.length > 0);
      for (const t of turns) {
        assert.equal(t.moves.length, a === b ? 4 : 2);
        // every complete turn can be played move by move through the state API
        let st = s;
        for (const m of t.moves) st = Rules.move(st, m);
        assert.ok(Rules.turnComplete(st));
        assert.equal(Rules.posKey(st.pos), Rules.posKey(t.pos));
      }
      for (const f of firsts) assert.ok(f);
    }
  }
});

function selfPlay(seed, levels, cube = true) {
  const rng = mulberry(seed);
  let match = Rules.newMatch(3);
  const rules = { cube, crawford: true };
  let s = Rules.newGame(match, rules);
  let turns = 0;
  while (s.phase === 'opening') s = Rules.rollOpening(s, Rules.rollDie(rng), Rules.rollDie(rng));
  while (s.phase !== 'over' && turns < 600) {
    if (s.phase === 'roll') {
      if (Rules.canDouble(s) && AI.shouldDouble(s, levels[s.turn])) {
        s = Rules.offerDouble(s);
        s = AI.shouldTake(s, levels[1 - s.offeredBy]) ? Rules.takeDouble(s) : Rules.passDouble(s);
        continue;
      }
      s = Rules.roll(s, Rules.rollDie(rng), Rules.rollDie(rng));
    }
    const allowed = new Set(Rules.legalTurns(s.pos, s.turn, s.left).map((t) => Rules.posKey(t.pos)));
    const moves = AI.chooseTurn(s, levels[s.turn], { rng, budget: 40 });
    for (const m of moves) {
      assert.ok(Rules.legalMoves(s).some((x) => x.from === m.from && x.die === m.die), 'computer move is legal');
      s = Rules.move(s, m);
      for (const p of [0, 1]) assert.equal(Rules.countCheckers(s.pos, p), 15, 'checkers conserved');
    }
    if (s.phase === 'over') break;
    assert.ok(allowed.has(Rules.posKey(s.pos)), 'the computer played a complete legal turn');
    s = Rules.confirm(s);
    turns++;
  }
  assert.equal(s.phase, 'over', 'the game finished');
  return s;
}

test('seeded computer games: legal complete turns, 15 checkers each, a correct result', () => {
  const kinds = new Set();
  for (let seed = 1; seed <= 12; seed++) {
    const s = selfPlay(seed, seed % 3 === 0 ? ['easy', 'medium'] : ['medium', 'easy'], seed % 2 === 0);
    const r = s.result;
    if (r.kind !== 'pass') {
      assert.equal(s.pos[r.winner][0], 15);
      assert.equal(r.kind, Rules.gameKind(s.pos, r.winner));
    }
    assert.equal(r.points, (r.kind === 'pass' ? 1 : { single: 1, gammon: 2, backgammon: 3 }[r.kind]) * r.cube);
    kinds.add(r.kind);
  }
  assert.ok(kinds.size >= 1);
});

test('hard computer plays legal turns within its time budget', () => {
  const rng = mulberry(77);
  let s = Rules.newGame(Rules.newMatch(0), { cube: false });
  while (s.phase === 'opening') s = Rules.rollOpening(s, Rules.rollDie(rng), Rules.rollDie(rng));
  for (let i = 0; i < 10 && s.phase !== 'over'; i++) {
    if (s.phase === 'roll') s = Rules.roll(s, Rules.rollDie(rng), Rules.rollDie(rng));
    const t0 = Date.now();
    const moves = AI.chooseTurn(s, 'hard', { budget: 150 });
    assert.ok(Date.now() - t0 < 2000);
    for (const m of moves) s = Rules.move(s, m);
    if (s.phase !== 'over') s = Rules.confirm(s);
  }
});

test('the computer only sees the dice already rolled', () => {
  const s = Rules.rollOpening(Rules.newGame(), 6, 1);
  let calls = 0;
  const moves = AI.chooseTurn(s, 'easy', { rng: () => { calls++; return 0.5; } });
  assert.equal(moves.length, 2);
  assert.ok(moves.every((m) => m.die === 6 || m.die === 1));
  // a typical opening: 6-1 makes the 7-point (13/7 8/7)
  assert.equal(Rules.formatTurn(AI.chooseTurn(s, 'medium')), '13/7 8/7');
});

test('cube decisions follow the position and the match score', () => {
  // Ivory far ahead in a race: should double; Ebony should pass
  const race = rollState(posFrom({ 1: 3, 2: 3, 3: 3 }, { 1: 2, 6: 5, 7: 5, 8: 3 }), 0);
  assert.ok(Rules.isRace(race.pos));
  assert.ok(AI.shouldDouble(race, 'medium'));
  assert.equal(AI.shouldTake(Rules.offerDouble(race), 'medium'), false);
  // the starting position is no double
  assert.equal(AI.shouldDouble(rollState(Rules.startPos(), 0), 'medium'), false);
  // the 21 rolls carry 36 chances
  assert.equal(AI.ROLLS.length, 21);
  assert.ok(Math.abs(AI.ROLLS.reduce((t, r) => t + r.w, 0) - 1) < 1e-9);
  // match equity is symmetric and sensible
  assert.ok(Math.abs(AI.met(3, 3) - 0.5) < 1e-9);
  assert.ok(AI.met(1, 5) > 0.8);
  // trailer at 4-away facing a double when the leader needs 1: a dead cube for the doubler
  const crawfordish = rollState(posFrom({ 1: 3, 2: 3, 3: 3 }, { 1: 2, 6: 5, 7: 5, 8: 3 }), 0, { cube: true }, { ...Rules.newMatch(5), score: [4, 1] });
  assert.equal(AI.shouldDouble(crawfordish, 'medium'), false, 'no point doubling when one point already wins the match');
  // post-Crawford: the trailer doubles at once
  const post = rollState(Rules.startPos(), 1, { cube: true }, { ...Rules.newMatch(5), score: [4, 1], crawfordUsed: true });
  assert.equal(AI.shouldDouble(post, 'medium'), true);
  // at double match point a double must always be taken, at every level
  const dmp = Rules.offerDouble(rollState(posFrom({ 1: 3, 2: 3, 3: 3 }, { 1: 2, 6: 5, 7: 5, 8: 3 }), 0, { cube: true }, { ...Rules.newMatch(5), score: [4, 4], crawfordUsed: true }));
  for (const lv of AI.LEVELS) assert.equal(AI.shouldTake(dmp, lv), true, lv);
});
