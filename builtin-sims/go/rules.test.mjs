import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
await import('./rules.js');
await import('./ai.js');
const R = window.Rules;
const AI = window.GoAI;
const { BLACK, WHITE } = R;

const at = (size, name) => R.parseCoord(size, name);
/** Play a list of coordinates ('pass' allowed) from a state. */
function seq(state, moves) {
  let s = state;
  for (const m of moves) s = m === 'pass' ? R.pass(s) : R.play(s, at(s.size, m));
  return s;
}

test('coordinates skip the letter I and count rows from the bottom', () => {
  assert.equal(R.coord(9, 0), 'A9');
  assert.equal(R.coord(9, 80), 'J1');
  assert.equal(at(9, 'J1'), 80);
  assert.equal(at(19, 'T19'), 18);
  assert.equal(at(9, 'I5'), -1);
});

test('corner, edge and centre stones have 2, 3 and 4 liberties', () => {
  const s = R.fromDiagram([
    'X.......X',
    '.........',
    '.........',
    '.........',
    'X...X....',
    '.........',
    '.........',
    '.........',
    '.........',
  ]);
  assert.equal(R.groupAt(s.board, 9, at(9, 'A9')).liberties.length, 2);
  assert.equal(R.groupAt(s.board, 9, at(9, 'J9')).liberties.length, 2);
  assert.equal(R.groupAt(s.board, 9, at(9, 'A5')).liberties.length, 3);
  assert.equal(R.groupAt(s.board, 9, at(9, 'E5')).liberties.length, 4);
});

test('a single stone is captured when its last liberty is filled', () => {
  const s0 = R.fromDiagram([
    '.........',
    '....X....',
    '...XOX...',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
  ]);
  const s1 = R.play(s0, at(9, 'E6'));
  assert.equal(s1.board[at(9, 'E7')], R.EMPTY);
  assert.deepEqual(s1.lastCaptured, [at(9, 'E7')]);
  assert.equal(s1.captures[BLACK], 1);
  assert.equal(s1.toPlay, WHITE);
});

test('one move can capture two separate groups at once', () => {
  // B8 and D8 are separate black stones whose only liberty is C8
  const m = R.fromDiagram([
    '.O.O.....',
    'OX.XO....',
    '.O.O.....',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
  ], { toPlay: WHITE });
  const after = R.play(m, at(9, 'C8'));
  assert.equal(after.board[at(9, 'B8')], R.EMPTY);
  assert.equal(after.board[at(9, 'D8')], R.EMPTY);
  assert.equal(after.lastCaptured.length, 2);
  assert.equal(after.captures[WHITE], 2);
  assert.equal(R.groupAt(after.board, 9, at(9, 'C8')).liberties.length, 4);
});

test('a large group in a corner is captured as a whole', () => {
  const s1 = R.fromDiagram([
    'XXX.O....',
    'XXXO.....',
    'OOO......',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
  ], { toPlay: WHITE });
  assert.deepEqual(R.groupAt(s1.board, 9, at(9, 'A9')).liberties, [at(9, 'D9')]);
  const s2 = R.play(s1, at(9, 'D9'));
  assert.equal(s2.lastCaptured.length, 6);
  assert.equal(s2.captures[WHITE], 6);
});

test('a move that captures is legal even when it would otherwise be suicide', () => {
  // A9 has no empty neighbour, but it takes the last liberty of B9 and of A8
  const s0 = R.fromDiagram([
    '.XO......',
    'XO.......',
    'O........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
  ], { toPlay: WHITE });
  assert.equal(R.check(s0, at(9, 'A9')).ok, true);
  const s1 = R.play(s0, at(9, 'A9'));
  assert.equal(s1.lastCaptured.length, 2);
  assert.equal(s1.board[at(9, 'A9')], WHITE);
});

test('suicide is refused with a reason, for one stone and for a group', () => {
  const s0 = R.fromDiagram([
    '.O.......',
    'O........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
  ]);
  const r = R.check(s0, at(9, 'A9'));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'suicide');
  assert.match(r.message, /liberties/);
  assert.throws(() => R.play(s0, at(9, 'A9')), (e) => e.reason === 'suicide');

  const s1 = R.fromDiagram([
    'X.XO.....',
    'XXO......',
    'OO.......',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
  ]);
  assert.equal(R.check(s1, at(9, 'B9')).reason, 'suicide');
  assert.equal(R.check(s1, at(9, 'A9')).reason, 'occupied');
});

const KO = [
  '.........',
  '.........',
  '...XO....',
  '..X.XO...',
  '...XO....',
  '.........',
  '.........',
  '.........',
  '.........',
];

test('simple ko: the immediate recapture is refused as ko', () => {
  const s0 = R.fromDiagram(KO, { toPlay: WHITE });
  const s1 = R.play(s0, at(9, 'D6')); // White captures the black stone on E6
  assert.deepEqual(s1.lastCaptured, [at(9, 'E6')]);
  const r = R.check(s1, at(9, 'E6'));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'ko');
  assert.match(r.message, /^Ko/);
});

test('ko becomes legal again after the position changes elsewhere', () => {
  const s0 = R.fromDiagram(KO, { toPlay: WHITE });
  const s1 = R.play(s0, at(9, 'D6'));
  const s2 = R.play(s1, at(9, 'H2')); // ko threat
  const s3 = R.play(s2, at(9, 'H3')); // answer
  const r = R.check(s3, at(9, 'E6'));
  assert.equal(r.ok, true);
  const s4 = R.play(s3, at(9, 'E6'));
  assert.equal(s4.lastCaptured[0], at(9, 'D6'));
});

test('positional superko refuses any earlier whole-board position, not just the last one', () => {
  const s0 = R.fromDiagram(KO, { toPlay: WHITE });
  const s3 = seq(R.play(s0, at(9, 'D6')), ['H2', 'H3']);
  const target = R.check(s3, at(9, 'E6'));
  assert.equal(target.ok, true);
  // the same game, but with the position that E6 would create already seen long ago
  const s = { ...s3, history: [R.positionKey(target.board), ...s3.history] };
  const r = R.check(s, at(9, 'E6'));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'ko');
  assert.match(r.message, /^Superko/);
});

test('handicap stones sit on the traditional points and White moves first', () => {
  const s = R.createState({ size: 9, handicap: 4 });
  assert.deepEqual(s.handicapStones.map((p) => R.coord(9, p)).sort(), ['C3', 'C7', 'G3', 'G7']);
  assert.equal(s.toPlay, WHITE);
  assert.equal(s.komi, 0.5);
  assert.equal(R.createState({ size: 9, handicap: 9 }).handicap, 5);
  const big = R.createState({ size: 19, handicap: 9 });
  assert.equal(big.handicapStones.length, 9);
  assert.ok(big.handicapStones.map((p) => R.coord(19, p)).includes('K10'));
  assert.deepEqual(R.createState({ size: 19, handicap: 2 }).handicapStones.map((p) => R.coord(19, p)), ['Q16', 'D4']);
  const even = R.createState({ size: 13 });
  assert.equal(even.toPlay, BLACK);
  assert.equal(even.komi, 7.5);
  assert.equal(R.createState({ size: 9, handicap: 3, komi: 2 }).komi, 2);
});

test('two passes begin scoring and play can resume', () => {
  let s = R.createState({ size: 9 });
  s = seq(s, ['E5', 'pass']);
  assert.equal(s.phase, 'play');
  s = R.pass(s);
  assert.equal(s.phase, 'scoring');
  assert.equal(s.toPlay, WHITE);
  assert.equal(R.check(s, at(9, 'D4')).reason, 'over');
  s = R.resume(s);
  assert.equal(s.phase, 'play');
  assert.equal(s.passes, 0);
  s = R.play(s, at(9, 'D4'));
  assert.equal(s.board[at(9, 'D4')], WHITE);
  // a pass after a stone does not end the game
  s = R.pass(s);
  assert.equal(s.phase, 'play');
});

test('resignation ends the game at once', () => {
  const s = R.resign(R.createState({ size: 9 }));
  assert.equal(s.phase, 'over');
  assert.equal(s.result.winner, WHITE);
  assert.equal(s.result.text, 'W+R');
});

// Black walls off the left, White the right; each side has one dead enemy stone inside its area.
const END = [
  '...XO....',
  '...XO....',
  '.O.XO....',
  '...XO....',
  '...XO....',
  '...XO..X.',
  '...XO....',
  '...XO....',
  '...XO....',
];

test('area scoring counts stones plus surrounded points, with dead stones and komi', () => {
  let s = R.fromDiagram(END, { komi: 7.5 });
  s = R.pass(R.pass(s));
  s = R.toggleDead(s, at(9, 'B7'));
  s = R.toggleDead(s, at(9, 'H4'));
  const sc = R.score(s);
  assert.equal(sc.black.stones, 9);
  assert.equal(sc.black.territory, 27); // 27 points left of the wall, B7 included
  assert.equal(sc.white.stones, 9);
  assert.equal(sc.white.territory, 36);
  assert.equal(sc.black.total, 36);
  assert.equal(sc.white.total, 52.5);
  assert.equal(sc.text, 'W+16.5');
  assert.equal(sc.kind[at(9, 'B7')], 'dead');
  assert.equal(sc.owner[at(9, 'B7')], BLACK);
  // toggling again brings a group back to life
  assert.deepEqual(R.toggleDead(s, at(9, 'B7')).dead, [at(9, 'H4')]);
});

test('neutral points count for nobody', () => {
  const s = R.fromDiagram([
    '...X.O...',
    '...X.O...',
    '...X.O...',
    '...X.O...',
    '...X.O...',
    '...X.O...',
    '...X.O...',
    '...X.O...',
    '...X.O...',
  ], { komi: 0 });
  const sc = R.score(s);
  assert.equal(sc.kind[at(9, 'E5')], 'neutral');
  assert.equal(sc.owner[at(9, 'E5')], 0);
  assert.equal(sc.black.total, 36);
  assert.equal(sc.white.total, 36);
  assert.equal(sc.winner, 0);
  assert.equal(sc.text, 'Draw');
});

test('territory scoring counts territory, prisoners and dead stones', () => {
  let s = R.fromDiagram(END, { komi: 6.5, scoring: 'territory', captures: [0, 3, 1] });
  s = R.pass(R.pass(s));
  s = R.setDead(s, [at(9, 'B7'), at(9, 'H4')]);
  const sc = R.score(s);
  assert.equal(sc.scoring, 'territory');
  assert.equal(sc.black.territory, 27);
  assert.equal(sc.black.prisoners, 3);
  assert.equal(sc.black.dead, 1);
  assert.equal(sc.black.total, 31);
  assert.equal(sc.white.total, 36 + 1 + 1 + 6.5);
  const done = R.finish(s);
  assert.equal(done.phase, 'over');
  assert.equal(done.result.text, 'W+13.5');
});

test('komi decides close games and belongs to White', () => {
  const rows = [
    '....XO...', '....XO...', '....XO...', '....XO...', '....XO...', '....XO...', '....XO...', '....XO...', '....XO...',
  ];
  const a = R.score(R.fromDiagram(rows, { komi: 7.5 }));
  assert.equal(a.black.total, 45);
  assert.equal(a.white.total, 43.5);
  assert.equal(a.text, 'B+1.5');
  const b = R.score(R.fromDiagram(rows, { komi: 9.5 }));
  assert.equal(b.text, 'W+0.5');
});

test('SGF records size, komi, handicap, moves, passes and result', () => {
  let s = R.createState({ size: 13, handicap: 2 });
  s = seq(s, ['C3', 'L11', 'pass', 'pass']);
  s = R.finish(s);
  const sgf = R.toSGF(s, { black: 'Ana', white: 'Computer [Hard]', date: '2026-12-26' });
  assert.match(sgf, /^\(;GM\[1\]FF\[4\]/);
  assert.match(sgf, /SZ\[13\]/);
  assert.match(sgf, /KM\[0\.5\]/);
  assert.match(sgf, /HA\[2\]/);
  assert.match(sgf, /AB\[jd\]\[dj\]/);
  assert.match(sgf, /PL\[W\]/);
  assert.match(sgf, /PL\[W\];W\[ck\];B\[kc\];W\[\];B\[\]\)/);
  assert.match(sgf, /PW\[Computer \[Hard\\\]\]/);
  assert.match(sgf, new RegExp(`RE\\[${s.result.text.replace('+', '\\+')}\\]`));
  assert.match(R.toSGF(R.resign(R.createState())), /RE\[W\+R\]/);
});

test('states are never changed in place', () => {
  const s0 = R.createState({ size: 9 });
  const snapshot = JSON.stringify(s0);
  const s1 = R.play(s0, at(9, 'E5'));
  R.pass(s1);
  R.resign(s1);
  assert.equal(JSON.stringify(s0), snapshot);
  assert.ok(Object.isFrozen(s0) && Object.isFrozen(s0.board) && Object.isFrozen(s1.moves));
  assert.throws(() => { s1.board[0] = 1; });
  assert.notEqual(s0.board, s1.board);
});

test('replay rebuilds a position from the move list, through a resumed scoring phase', () => {
  let s = R.createState({ size: 9 });
  s = seq(s, ['E5', 'pass']);
  s = R.pass(s);
  s = R.resume(s);
  s = seq(s, ['C3', 'G7']);
  const again = R.replay(R.createState({ size: 9 }), s.moves);
  assert.deepEqual([...again.board], [...s.board]);
  assert.equal(R.replay(R.createState({ size: 9 }), s.moves, 1).board[at(9, 'E5')], BLACK);
});

test('the computer only ever plays legal moves in seeded 9x9 games', () => {
  for (const seed of [1, 2, 3]) {
    let s = R.createState({ size: 9 });
    for (let i = 0; i < 70 && s.phase === 'play'; i++) {
      const d = AI.chooseMove(s, { level: 'easy', playouts: 150, seed: seed * 1000 + i });
      if (d.action === 'resign') { s = R.resign(s); break; }
      if (d.action === 'pass') { s = R.pass(s); continue; }
      assert.ok(R.isLegal(s, d.move), `seed ${seed} move ${i}: ${R.coord(9, d.move)} should be legal`);
      s = R.play(s, d.move);
    }
    assert.ok(s.moves.length > 20);
  }
});

// A close endgame: White's three stones on D4-D6 have one liberty, at E5. Taking them wins the game for Black;
// connecting them to the wall on F wins it for White.
const TACTIC = [
  '....XO...',
  '....XO...',
  '...XXO...',
  '..XOXO...',
  '..XO.O...',
  '..XOXO...',
  '...XXO...',
  '....XO...',
  '....XO...',
];

test('the computer captures a group that is in atari', () => {
  const s = R.fromDiagram(TACTIC, { toPlay: BLACK });
  assert.deepEqual(R.groupAt(s.board, 9, at(9, 'D5')).liberties, [at(9, 'E5')]);
  for (const seed of [3, 7]) {
    const d = AI.chooseMove(s, { level: 'medium', playouts: 1500, seed });
    assert.equal(d.action, 'play');
    assert.equal(R.coord(9, d.move), 'E5');
  }
});

test('the computer saves its own group from atari', () => {
  const s = R.fromDiagram(TACTIC, { toPlay: WHITE });
  for (const seed of [3, 7]) {
    const d = AI.chooseMove(s, { level: 'medium', playouts: 1500, seed });
    assert.equal(R.coord(9, d.move), 'E5');
    const after = R.play(s, d.move);
    assert.ok(R.groupAt(after.board, 9, at(9, 'D5')).liberties.length >= 2);
  }
});

test('dead stone suggestions find a lone stone inside the opponent’s area', () => {
  let s = R.fromDiagram(END, { komi: 7.5 });
  s = R.pass(R.pass(s));
  const dead = AI.suggestDead(s, 99).sort((a, b) => a - b);
  assert.deepEqual(dead, [at(9, 'B7'), at(9, 'H4')].sort((a, b) => a - b));
});

// A finished game: Black walls off four columns, White five; nothing is left to play.
const DONE = Array(9).fill('...XO....');

test('the computer passes when it is ahead and nothing useful is left', () => {
  const s = R.pass(R.fromDiagram(DONE, { toPlay: BLACK }));
  assert.equal(s.toPlay, WHITE);
  const d = AI.chooseMove(s, { level: 'medium', playouts: 2000, seed: 5 });
  assert.equal(d.action, 'pass');
});

test('the computer also passes when behind if every point is settled, rather than playing on', () => {
  const s = R.pass(R.fromDiagram(DONE, { toPlay: WHITE }));
  assert.equal(s.toPlay, BLACK);
  const d = AI.chooseMove(s, { level: 'medium', playouts: 2000, seed: 5 });
  assert.equal(d.action, 'pass');
});

test('without workers the search runs in time slices and can be cancelled', async () => {
  const s = R.createState({ size: 9 });
  const d = await AI.think(s, 'easy', { timeMs: 150, seed: 3 });
  assert.equal(d.action, 'play');
  assert.ok(R.isLegal(s, d.move));
  const pending = AI.think(s, 'hard', { timeMs: 5000, seed: 3 });
  AI.cancel();
  assert.equal(await pending, null);
});

test('the computer considers only nearby and opening points on 19x19 and answers in time', () => {
  let s = R.createState({ size: 19 });
  s = seq(s, ['D4', 'Q16', 'C16', 'R4']);
  const t = Date.now();
  const d = AI.chooseMove(s, { level: 'medium', timeMs: 800, seed: 9 });
  assert.ok(Date.now() - t < 3000);
  assert.equal(d.action, 'play');
  assert.ok(R.isLegal(s, d.move));
  const x = d.move % 19, y = Math.floor(d.move / 19);
  const line = Math.min(x, y, 18 - x, 18 - y);
  assert.ok(line >= 1, `first-line move ${R.coord(19, d.move)} in the opening`);
});

test('a group with two clear eyes is never suggested as dead', () => {
  const s = R.fromDiagram([
    'X.X.XO...',
    'XXXXXO...',
    'OOOOOO...',
    '.........',
    '.........',
    '.........',
    '.........',
    '.........',
    '.....X...',
  ]);
  // even if every playout handed the whole board to White, the eyed group stays alive; the lone stone does not
  const dead = AI.deadFromOwnership(s, new Array(81).fill(-1));
  assert.deepEqual(dead, [at(9, 'F1')]);
});
