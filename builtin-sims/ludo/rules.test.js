import test from 'node:test';
import assert from 'node:assert/strict';

/* This repo is `type: module`, so Node loads rules.js as an ES module: the CJS footer
   is skipped and the module publishes itself as window.Rules, as it does in the browser.
   Shim window first, then load it and read Rules off the global. */
globalThis.window = globalThis;
await import('./rules.js');
const Rules = window.Rules;

test('the track is a 52-cell ring and starts sit next to their yards', () => {
  const seen = new Set(Rules.RING.map(c => c.join(',')));
  assert.equal(Rules.RING.length, 52);
  assert.equal(seen.size, 52);
  for (const [row, col] of Rules.RING) {
    assert.ok(row >= 0 && row <= 14 && col >= 0 && col <= 14);
    // every track cell belongs to the cross (an arm row/col or its middle gate)
    const horizontal = (row === 6 || row === 8) && (col < 6 || col > 8);
    const vertical = (col === 6 || col === 8) && (row < 6 || row > 8);
    const gate = (row === 7 && (col === 0 || col === 14)) ||
      (col === 7 && (row === 0 || row === 14));
    assert.ok(horizontal || vertical || gate, `cell ${row},${col} is outside the cross`);
  }
  assert.equal(Rules.RING[0].join(','), [6, 1].join(',')); // red starts one square in, as on a printed board
  const origs = Rules.COLORS.map(c => Rules.YARD_ORIGIN[c].join(','));
  assert.equal(origs.length !== new Set(origs).size, false); // yards in distinct corners
  for (const color of Rules.COLORS) {
    const [row, col] = Rules.RING[Rules.START[color]];
    const [or, oc] = Rules.YARD_ORIGIN[color];
    // the start square touches the colour's 6x6 yard
    const near = row >= or - 1 && row <= or + 6 && col >= oc - 1 && col <= oc + 6;
    assert.ok(near, `${color} start is far from its yard`);
  }
});

test('tokens need a six to leave the yard', () => {
  const s = Rules.createState(['red', 'green']);
  assert.deepEqual(Rules.legalMoves(s, 3), []);
  const moves = Rules.legalMoves(s, 6);
  assert.equal(moves.length, 4);
  assert.ok(moves.every(m => m.from === -1 && m.to === 0));
});

test('landing on a lone opponent on a normal square captures it', () => {
  const s = Rules.createState(['red', 'green']);
  s.tokens.red[0] = 0;    // red rel 0 = abs 0
  s.tokens.green[1] = 44; // green rel 44 = abs 5
  const res = Rules.applyMove(s, { color: 'red', token: 0, from: 0, to: 5 }, 5);
  assert.deepEqual(res.captured, [{ color: 'green', token: 1 }]);
  assert.equal(res.state.tokens.green[1], -1);
  assert.equal(res.state.tokens.red[0], 5);
  assert.equal(res.extraRoll, true);
  // the original state is untouched (rules are pure)
  assert.equal(s.tokens.green[1], 44);
  // a capture grants another roll
  const next = Rules.endTurn(res.state, 5, res);
  assert.equal(next.turn, 'red');
  assert.equal(next.sixes, 0);
});

test('safe squares block captures', () => {
  const s = Rules.createState(['red', 'green']);
  s.tokens.red[0] = 3;   // rolls 5 onto abs 8, a star square
  s.tokens.green[2] = 47; // green rel 47 = abs 8
  const res = Rules.applyMove(s, { color: 'red', token: 0, from: 3, to: 8 }, 5);
  assert.deepEqual(res.captured, []);
  assert.equal(res.state.tokens.green[2], 47);
});

test('reaching the centre needs the exact roll', () => {
  const s = Rules.createState(['red', 'green']);
  s.tokens.red = [51, 56, 56, 56];
  assert.deepEqual(Rules.legalMoves(s, 6), []); // 51 + 6 overshoots
  const moves = Rules.legalMoves(s, 5);         // 51 + 5 = 56 exactly
  assert.equal(moves.length, 1);
  const res = Rules.applyMove(s, moves[0], 5);
  assert.equal(res.finished, true);
  assert.equal(res.extraRoll, true);
  assert.equal(Rules.hasWon(res.state, 'red'), true);
  assert.deepEqual(res.state.finishOrder, ['red']);
  // a just-finished player gets no bonus roll; the turn skips finished red
  const next = Rules.endTurn(res.state, 5, res);
  assert.equal(next.turn, 'green');
  const after = Rules.endTurn(next, 3, { captured: [], finished: false, extraRoll: false });
  assert.equal(after.turn, 'green');
});

test('bringing the last token home with a six grants no extra roll', () => {
  const s = Rules.createState(['red', 'green']);
  s.tokens.red = [50, 56, 56, 56];
  const res = Rules.applyMove(s, { color: 'red', token: 0, from: 50, to: 56 }, 6);
  assert.equal(res.finished, true);
  assert.equal(Rules.hasWon(res.state, 'red'), true);
  const next = Rules.endTurn(res.state, 6, res);
  assert.equal(next.turn, 'green');
  assert.equal(next.sixes, 0);
});

test('a capture bonus cannot keep a finished player rolling either', () => {
  const s = Rules.createState(['red', 'green']);
  s.tokens.red = [51, 56, 56, 56];
  const res = Rules.applyMove(s, { color: 'red', token: 0, from: 51, to: 56 }, 5);
  assert.equal(res.finished, true);
  assert.equal(res.extraRoll, true);
  assert.equal(Rules.endTurn(res.state, 5, res).turn, 'green');
});

test('two tokens of a colour on one square form a block', () => {
  const s = Rules.createState(['red', 'green', 'yellow']);
  s.tokens.red[0] = 0;
  s.tokens.green[1] = 44; // green rel 44 = abs 5, red's landing square
  s.tokens.green[2] = 44;
  s.tokens.yellow[0] = 31; // yellow rel 31 = abs 5: a lone rival on the same square
  const res = Rules.applyMove(s, { color: 'red', token: 0, from: 0, to: 5 }, 5);
  // the green pair is a block and shares the square; the lone yellow is taken
  assert.deepEqual(res.captured, [{ color: 'yellow', token: 0 }]);
  assert.equal(res.state.tokens.green[1], 44);
  assert.equal(res.state.tokens.green[2], 44);
  assert.equal(res.state.tokens.yellow[0], -1);
  assert.equal(res.extraRoll, true);
});

test('moves are equivalent when they all land on the same square', () => {
  const s = Rules.createState(['red', 'green']);
  // every token still in the yard
  assert.equal(Rules.allEquivalent(Rules.legalMoves(s, 6)), true);
  // stacked on one square
  s.tokens.red[0] = 0;
  s.tokens.red[1] = 0;
  const stacked = Rules.legalMoves(s, 5);
  assert.equal(stacked.length, 2);
  assert.equal(Rules.allEquivalent(stacked), true);
  // a real choice between destinations is not
  s.tokens.red[2] = 40;
  assert.equal(Rules.allEquivalent(Rules.legalMoves(s, 5)), false);
  assert.equal(Rules.allEquivalent([]), false);
});

test('two-player seats are opposite corners, three players fill a side', () => {
  assert.deepEqual(Rules.SEATS[2], ['red', 'yellow']);
  assert.deepEqual(Rules.SEATS[3], ['red', 'green', 'yellow']);
  assert.deepEqual(Rules.SEATS[4], Rules.COLORS);
});

test('three sixes in a row forfeit the turn', () => {
  const s = Rules.createState(['red', 'green']);
  s.tokens.red[0] = 0; // a legal move exists, but the third six forfeits it
  assert.equal(Rules.isForfeit(s, 6), false);
  s.sixes = 2;
  assert.equal(Rules.isForfeit(s, 6), true);
  s.sixes = 0;
  // first six keeps the turn and counts it
  let next = Rules.endTurn(s, 6, null);
  assert.equal(next.turn, 'red');
  assert.equal(next.sixes, 1);
  // third six passes the turn and resets the count
  next.sixes = 2;
  const forfeited = Rules.endTurn(next, 6, null);
  assert.equal(forfeited.turn, 'green');
  assert.equal(forfeited.sixes, 0);
});

test('yard spots sit evenly around the middle of their yard', () => {
  for (const color of Rules.COLORS) {
    const [row, col] = Rules.YARD_ORIGIN[color];
    const spots = [0, 1, 2, 3].map(i => Rules.pointAt(color, -1, i));
    assert.deepEqual(spots.map(p => [p.x - col - 3, p.y - row - 3]), [[-1, -1], [1, -1], [-1, 1], [1, 1]], color);
  }
});

test('every pawn turns into its own home column after 51 squares', () => {
  for (const color of Rules.COLORS) {
    const gate = Rules.pointAt(color, Rules.LAP - 1, 0);
    const first = Rules.pointAt(color, Rules.LAP, 0);
    assert.equal(Math.abs(gate.x - first.x) + Math.abs(gate.y - first.y), 1, `${color} gate touches its column`);
  }
  // red's first home square must not be mistaken for the ring square behind red's start
  const s = Rules.createState(['green', 'red']);
  s.tokens.red[0] = Rules.LAP;
  const res = Rules.applyMove(s, { color: 'green', token: 0, from: 35, to: 38 }, 3); // abs 51
  assert.deepEqual(res.captured, []);
});

test('house rules change bonuses, safe stars and the third six', () => {
  const s = Rules.createState(['red', 'green'], { captureBonus: false, safeStars: false, threeSixes: false });
  s.tokens.red[0] = 3;
  s.tokens.green[2] = 47; // on the star at abs 8
  const res = Rules.applyMove(s, { color: 'red', token: 0, from: 3, to: 8 }, 5);
  assert.deepEqual(res.captured, [{ color: 'green', token: 2 }]);
  assert.equal(res.extraRoll, false);
  assert.equal(res.state.rules.safeStars, false);
  assert.equal(Rules.isSafe(s, Rules.START.green), true); // starts are always safe
  s.sixes = 2;
  assert.equal(Rules.isForfeit(s, 6), false);
});
