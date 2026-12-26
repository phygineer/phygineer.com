import test from 'node:test';
import assert from 'node:assert/strict';

/* The repo is `type: module`, so Node loads rules.js and ai.js as ES modules.
   Shim window first, then load them and read the globals they publish. */
globalThis.window = globalThis;
await import('./rules.js');
await import('./ai.js');
const Rules = window.Rules;
const AI = window.AI;

const EMPTY_BOARD = () => new Array(32).fill(Rules.EMPTY);

function boardWith(pieces) {
  const board = EMPTY_BOARD();
  for (const [square, code] of pieces) board[square - 1] = code;
  return board;
}

function stateFor(pieces, turn = 'dark', rules = {}) {
  return Rules.createState({ board: boardWith(pieces), turn, rules });
}

function findMove(state, notation) {
  const move = Rules.legalMoves(state).find((candidate) => Rules.notation(candidate) === notation);
  assert.ok(
    move,
    `expected ${notation}; legal moves were ${Rules.legalMoves(state)
      .map((candidate) => Rules.notation(candidate))
      .join(', ')}`
  );
  return move;
}

function perft(state, depth) {
  if (depth === 0) return 1;
  const moves = Rules.legalMoves(state);
  if (depth === 1) return moves.length;
  let total = 0;
  for (const move of moves) total += perft(Rules.applyMove(state, move), depth - 1);
  return total;
}

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('the starting layout has twelve men a side on the dark squares, Dark to move', () => {
  const state = Rules.createState();
  assert.equal(state.turn, 'dark');
  assert.deepEqual(state.rules, Rules.DEFAULT_RULES);
  assert.deepEqual(Rules.counts(state.board, 'dark'), { men: 12, kings: 0, pieces: 12 });
  assert.deepEqual(Rules.counts(state.board, 'light'), { men: 12, kings: 0, pieces: 12 });

  for (let square = 1; square <= 12; square++) {
    assert.equal(state.board[square - 1], Rules.DARK_MAN, `square ${square} starts as a dark man`);
  }
  for (let square = 13; square <= 20; square++) {
    assert.equal(state.board[square - 1], Rules.EMPTY, `square ${square} starts empty`);
  }
  for (let square = 21; square <= 32; square++) {
    assert.equal(state.board[square - 1], Rules.LIGHT_MAN, `square ${square} starts as a light man`);
  }

  // Every numbered square is one of the dark squares; the two lower-left
  // corners of the players are dark and sit on the board.
  const bottomLeft = Rules.squareAt(7, 0);
  const topPlayersLeft = Rules.squareAt(0, 7);
  assert.equal(bottomLeft, 29);
  assert.equal(topPlayersLeft, 4);
  for (const square of [bottomLeft, topPlayersLeft]) {
    assert.equal(Rules.rowOf(square) + Rules.colOf(square), 7);
    assert.equal((Rules.rowOf(square) + Rules.colOf(square)) % 2, 1);
  }

  // The numbering is a clean row-major map from 1..32 to the dark squares.
  const seen = new Set();
  for (let square = 1; square <= 32; square++) {
    const row = Rules.rowOf(square);
    const col = Rules.colOf(square);
    assert.ok(row >= 0 && row <= 7 && col >= 0 && col <= 7);
    assert.equal((row + col) % 2, 1);
    assert.equal(Rules.squareAt(row, col), square);
    seen.add(`${row},${col}`);
  }
  assert.equal(seen.size, 32);
});

test('perft from the opening matches the standard English draughts counts', () => {
  const start = Rules.createState();
  assert.equal(perft(start, 1), 7);
  assert.equal(perft(start, 2), 49);
  assert.equal(perft(start, 3), 302);
  assert.equal(perft(start, 4), 1469);
  assert.equal(perft(start, 5), 7361);
});

test('captures are mandatory when a jump is available', () => {
  // The man on 15 can jump 15x24; the king on 32 has quiet moves.
  const state = stateFor([
    [15, Rules.DARK_MAN],
    [19, Rules.LIGHT_MAN],
    [32, Rules.DARK_KING],
    [1, Rules.LIGHT_KING],
  ]);
  const moves = Rules.legalMoves(state);
  assert.ok(moves.length > 0);
  assert.ok(moves.every((move) => move.captured.length > 0), 'every legal move is a capture');
  assert.deepEqual(moves.map(Rules.notation), ['15x24']);
  assert.equal(Rules.outcome(state), null);
});

test('a player may choose a shorter capture sequence, not only the longest', () => {
  // The king on 18 can take one man (18x25) or two (18x9x2).
  const state = stateFor([
    [18, Rules.DARK_KING],
    [14, Rules.LIGHT_MAN],
    [22, Rules.LIGHT_MAN],
    [6, Rules.LIGHT_MAN],
    [1, Rules.LIGHT_KING],
  ]);
  const moves = Rules.legalMoves(state);
  const short = moves.find((move) => Rules.notation(move) === '18x25');
  const long = moves.find((move) => Rules.notation(move) === '18x9x2');
  assert.ok(short, 'the single capture is offered');
  assert.ok(long, 'the double capture is offered');
  assert.equal(short.captured.length, 1);
  assert.equal(long.captured.length, 2);
  assert.equal(Rules.notation(short), '18x25');

  const after = Rules.applyMove(state, short);
  assert.equal(Rules.counts(after.board, 'light').men, 2);
  assert.equal(Rules.counts(after.board, 'dark').kings, 1);
  assert.equal(after.board[25 - 1], Rules.DARK_KING);
});

test('branching multi-jumps are all complete moves, and shared start/end paths can be chosen', () => {
  // The king on 18 can sweep all four men in either direction and come back
  // to 18: same start, same end, different path.  Both are complete moves.
  const state = stateFor([
    [18, Rules.DARK_KING],
    [14, Rules.LIGHT_MAN],
    [15, Rules.LIGHT_MAN],
    [6, Rules.LIGHT_MAN],
    [7, Rules.LIGHT_MAN],
    [1, Rules.LIGHT_KING],
  ]);
  const moves = Rules.legalMoves(state);
  const paths = moves.map((move) => ({ notation: Rules.notation(move), move, path: move.path, captured: move.captured }));
  const viaLeft = paths.find((entry) => entry.notation === '18x9x2x11x18');
  const viaRight = paths.find((entry) => entry.notation === '18x11x2x9x18');
  assert.ok(viaLeft, 'the upward-left route exists');
  assert.ok(viaRight, 'the upward-right route exists');
  assert.deepEqual(viaLeft.path, [9, 2, 11, 18]);
  assert.deepEqual(viaRight.path, [11, 2, 9, 18]);
  assert.deepEqual(viaLeft.captured, [14, 6, 7, 15]);
  assert.deepEqual(viaRight.captured, [15, 7, 6, 14]);
  assert.equal(viaLeft.move.from, viaRight.move.from);
  assert.equal(viaLeft.move.to, viaRight.move.to);
  assert.notDeepEqual(viaLeft.path, viaRight.path);
  for (const entry of [viaLeft, viaRight]) {
    assert.equal(new Set(entry.captured).size, 4, 'each man is taken exactly once');
  }

  // The player can pick either path explicitly, and both empty Light's men.
  for (const notation of ['18x9x2x11x18', '18x11x2x9x18']) {
    const move = findMove(state, notation);
    const after = Rules.applyMove(state, move);
    assert.equal(after.board[18 - 1], Rules.DARK_KING);
    assert.equal(Rules.counts(after.board, 'light').pieces, 1);
    assert.equal(after.turn, 'light');
  }
});

test('a man is crowned on the far row and the turn ends there', () => {
  const state = stateFor([
    [22, Rules.DARK_MAN],
    [26, Rules.LIGHT_MAN],
    [32, Rules.DARK_KING],
    [1, Rules.LIGHT_KING],
  ]);
  const move = findMove(state, '22x31');
  assert.equal(move.promoted, true);
  assert.deepEqual(move.path, [31]);
  assert.deepEqual(move.captured, [26]);
  assert.equal(Rules.rowOf(move.to), 7);

  const after = Rules.applyMove(state, move);
  assert.equal(after.board[31 - 1], Rules.DARK_KING);
  assert.equal(after.turn, 'light');
  assert.equal(Rules.counts(after.board, 'dark').kings, 2);
  assert.equal(Rules.counts(after.board, 'dark').men, 0);

  // Ordinary promotion without a capture behaves the same way.
  const simple = stateFor([
    [26, Rules.DARK_MAN],
    [1, Rules.LIGHT_KING],
    [32, Rules.DARK_KING],
  ]);
  const promo = findMove(simple, '26-31');
  assert.equal(promo.promoted, true);
  const crowned = Rules.applyMove(simple, promo);
  assert.equal(crowned.board[31 - 1], Rules.DARK_KING);
  assert.equal(crowned.turn, 'light');

  // The turn ends on promotion even when the new king could jump back out
  // again: 22x31 crowns on 31, and 31 could then take the man on 27 and land
  // on 24.  That continuation must not be part of the move.
  const endsHere = stateFor([
    [22, Rules.DARK_MAN],
    [26, Rules.LIGHT_MAN],
    [27, Rules.LIGHT_MAN],
    [1, Rules.LIGHT_KING],
  ]);
  const moves = Rules.legalMoves(endsHere);
  assert.deepEqual(moves.map(Rules.notation), ['22x31']);
  assert.equal(moves[0].promoted, true);
  assert.equal(moves[0].path.length, 1);
});

test('kings move and capture one step in all four diagonal directions, and do not fly', () => {
  const plain = stateFor([
    [18, Rules.DARK_KING],
    [1, Rules.LIGHT_KING],
  ]);
  const kingMoves = Rules.legalMoves(plain)
    .filter((move) => move.from === 18)
    .map((move) => move.to)
    .sort((a, b) => a - b);
  assert.deepEqual(kingMoves, [14, 15, 22, 23]);
  assert.ok(Rules.legalMoves(plain).every((move) => move.path.length === 1 && move.captured.length === 0));
  assert.equal(Rules.legalMoves(plain).some((move) => move.to === 9), false, 'no flying along the diagonal');

  // Backward jumps (up the board for Dark) are legal for a king.
  const capture = stateFor([
    [18, Rules.DARK_KING],
    [14, Rules.LIGHT_MAN],
    [22, Rules.LIGHT_MAN],
    [1, Rules.LIGHT_KING],
  ]);
  const notations = Rules.legalMoves(capture).map(Rules.notation).sort();
  assert.deepEqual(notations, ['18x25', '18x9']);
});

test('a piece cannot jump the same man twice', () => {
  const state = stateFor([
    [18, Rules.DARK_KING],
    [14, Rules.LIGHT_MAN],
    [1, Rules.LIGHT_KING],
  ]);
  const moves = Rules.legalMoves(state);
  assert.deepEqual(moves.map(Rules.notation), ['18x9']);
  for (const move of moves) {
    assert.equal(new Set(move.captured).size, move.captured.length, 'captured squares are unique');
    assert.equal(move.path.includes(18), false, 'the move does not return over the removed man');
  }
  // In a longer sequence every captured square is still unique.
  const longer = stateFor([
    [18, Rules.DARK_KING],
    [14, Rules.LIGHT_MAN],
    [6, Rules.LIGHT_MAN],
    [1, Rules.LIGHT_KING],
  ]);
  for (const move of Rules.legalMoves(longer)) {
    assert.equal(new Set(move.captured).size, move.captured.length);
  }
});

test('a player with no pieces or no legal move loses', () => {
  // Dark's only man is walled in by Light's men.
  const blocked = stateFor([
    [1, Rules.DARK_MAN],
    [5, Rules.LIGHT_MAN],
    [6, Rules.LIGHT_MAN],
    [9, Rules.LIGHT_MAN],
    [10, Rules.LIGHT_MAN],
    [32, Rules.LIGHT_KING],
  ]);
  assert.deepEqual(Rules.legalMoves(blocked), []);
  assert.deepEqual(Rules.outcome(blocked), {
    over: true,
    type: 'win',
    winner: 'light',
    loser: 'dark',
    reason: 'no-moves',
  });

  const bare = stateFor([[32, Rules.LIGHT_KING]], 'dark');
  assert.deepEqual(Rules.legalMoves(bare), []);
  assert.equal(Rules.outcome(bare).winner, 'light');
});

test('threefold repetition and the 40-move rule are draws', () => {
  let state = stateFor([
    [32, Rules.DARK_KING],
    [1, Rules.LIGHT_KING],
  ]);
  const cycle = ['32-28', '1-6', '28-32', '6-1'];
  for (let round = 0; round < 2; round++) {
    for (const notation of cycle) {
      const move = findMove(state, notation);
      state = Rules.applyMove(state, move);
    }
  }
  assert.equal(Rules.outcome(state).type, 'draw');
  assert.equal(Rules.outcome(state).reason, 'repetition');

  // 79 quiet plies then one more king move reaches the 80-ply limit.
  const quiet = Rules.createState({
    board: boardWith([
      [32, Rules.DARK_KING],
      [1, Rules.LIGHT_KING],
    ]),
    turn: 'dark',
    quiet: 79,
  });
  const afterKing = Rules.applyMove(quiet, findMove(quiet, '32-28'));
  assert.equal(afterKing.quiet, 80);
  assert.equal(Rules.outcome(afterKing).reason, 'forty');

  // A man advancing (or any capture) resets the clock.
  const fresh = Rules.createState({
    board: boardWith([
      [9, Rules.DARK_MAN],
      [32, Rules.DARK_KING],
      [1, Rules.LIGHT_KING],
    ]),
    turn: 'dark',
    quiet: 79,
  });
  const afterMan = Rules.applyMove(fresh, findMove(fresh, '9-13'));
  assert.equal(afterMan.quiet, 0);
  assert.notEqual(Rules.outcome(afterMan)?.reason, 'forty');

  // A capture resets the clock too, even for a king.
  const captureState = Rules.createState({
    board: boardWith([
      [32, Rules.DARK_KING],
      [27, Rules.LIGHT_MAN],
      [1, Rules.LIGHT_KING],
    ]),
    turn: 'dark',
    quiet: 79,
  });
  const afterCapture = Rules.applyMove(captureState, findMove(captureState, '32x23'));
  assert.equal(afterCapture.quiet, 0);
  assert.equal(afterCapture.board[27 - 1], Rules.EMPTY);
  assert.notEqual(Rules.outcome(afterCapture)?.reason, 'forty');

  // Agreement and resignation are explicit stored results.
  const agreed = Rules.outcome(Rules.agreeDraw(state));
  assert.equal(agreed.type, 'draw');
  assert.equal(agreed.reason, 'agreement');
  const resigned = Rules.outcome(Rules.resign(state, 'dark'));
  assert.equal(resigned.type, 'win');
  assert.equal(resigned.winner, 'light');
  assert.equal(resigned.loser, 'dark');
  assert.equal(resigned.reason, 'resign');
});

test('the optional-capture house rule allows a quiet move beside a jump', () => {
  const pieces = [
    [15, Rules.DARK_MAN],
    [19, Rules.LIGHT_MAN],
    [32, Rules.DARK_KING],
    [1, Rules.LIGHT_KING],
  ];
  const optional = stateFor(pieces, 'dark', { capturesOptional: true });
  const moves = Rules.legalMoves(optional);
  assert.ok(moves.some((move) => move.captured.length > 0), 'the jump is still offered');
  assert.ok(moves.some((move) => move.captured.length === 0), 'quiet moves are offered too');
  const quiet = moves.find((move) => Rules.notation(move) === '15-18');
  assert.ok(quiet);
  const after = Rules.applyMove(optional, quiet);
  assert.equal(after.board[18 - 1], Rules.DARK_MAN, 'the jump was declined without penalty');

  // Once a jump is chosen, its sequence still has to finish.
  const jump = moves.find((move) => Rules.notation(move) === '15x24');
  assert.ok(jump);
  assert.equal(jump.captured.length, 1);

  // Even with captures optional, stopping a jump halfway is not a move.
  const branch = stateFor(
    [
      [18, Rules.DARK_KING],
      [14, Rules.LIGHT_MAN],
      [6, Rules.LIGHT_MAN],
      [1, Rules.LIGHT_KING],
    ],
    'dark',
    { capturesOptional: true }
  );
  const branchNotations = Rules.legalMoves(branch).map(Rules.notation);
  assert.ok(branchNotations.includes('18x9x2'), 'the whole jump is offered');
  assert.equal(branchNotations.includes('18x9'), false, 'half a jump is never offered');
  assert.ok(branchNotations.includes('18-15'), 'quiet moves are still allowed');
});

test('the light-first house rule changes who opens, and only that', () => {
  const lightFirst = Rules.createState({ rules: { lightFirst: true } });
  assert.equal(lightFirst.turn, 'light');
  assert.deepEqual(Rules.counts(lightFirst.board, 'dark'), { men: 12, kings: 0, pieces: 12 });
  assert.deepEqual(Rules.counts(lightFirst.board, 'light'), { men: 12, kings: 0, pieces: 12 });
  assert.equal(Rules.legalMoves(lightFirst).length, 7);
  assert.equal(Rules.createState().turn, 'dark');
});

test('moves are pure: applyMove never changes the state or the move', () => {
  const state = stateFor([
    [18, Rules.DARK_KING],
    [14, Rules.LIGHT_MAN],
    [6, Rules.LIGHT_MAN],
    [1, Rules.LIGHT_KING],
  ]);
  const move = findMove(state, '18x9x2');
  const boardBefore = state.board.slice();
  const historyBefore = state.history.slice();
  const turnBefore = state.turn;
  const quietBefore = state.quiet;
  const moveBefore = JSON.parse(JSON.stringify(move));

  const next = Rules.applyMove(state, move);

  assert.notEqual(next, state);
  assert.notEqual(next.board, state.board);
  assert.notEqual(next.history, state.history);
  assert.deepEqual(state.board, boardBefore, 'the old board is untouched');
  assert.deepEqual(state.history, historyBefore, 'the old history is untouched');
  assert.equal(state.turn, turnBefore);
  assert.equal(state.quiet, quietBefore);
  assert.deepEqual(move, moveBefore, 'the move object is untouched');

  assert.equal(next.turn, 'light');
  assert.equal(next.board[move.to - 1], Rules.DARK_KING);
  assert.equal(next.board[14 - 1], Rules.EMPTY);
  assert.equal(next.board[6 - 1], Rules.EMPTY);
  assert.equal(next.history.length, state.history.length + 1);
  assert.equal(next.history[next.history.length - 1], Rules.positionKey(state));

  // Applying the same move twice produces the same result, not a mutation.
  const again = Rules.applyMove(state, move);
  assert.deepEqual(again.board, next.board);
  assert.equal(again.turn, next.turn);
});

test('the computer returns a legal move in every position of several seeded games', async () => {
  for (const seed of [3, 17, 2026]) {
    let state = Rules.createState();
    const rng = seeded(seed);
    for (let ply = 0; ply < 40; ply++) {
      const legal = Rules.legalMoves(state);
      if (!legal.length) break;
      const move = await AI.chooseMove(state, 'medium', { time: 8, depth: 2, rng });
      assert.ok(move, `seed ${seed} ply ${ply}: the computer produced a move`);
      assert.ok(
        legal.some((candidate) => Rules.moveId(candidate) === Rules.moveId(move)),
        `seed ${seed} ply ${ply}: ${Rules.notation(move)} is legal`
      );
      state = Rules.applyMove(state, move);
      const outcome = Rules.outcome(state);
      if (outcome) break;
    }
    if (!Rules.legalMoves(state).length) {
      assert.equal(await AI.chooseMove(state, 'easy', { time: 5, depth: 1, rng }), null);
    }
  }
});

test('the computer finds a forced capture and prefers a faster win', () => {
  const state = stateFor([
    [15, Rules.DARK_MAN],
    [19, Rules.LIGHT_MAN],
    [32, Rules.DARK_KING],
    [1, Rules.LIGHT_KING],
  ]);
  const move = AI.bestMove(state, 'hard', { time: 120, depth: 5, rng: seeded(5) });
  assert.equal(Rules.notation(move), '15x24');

  // A position where Dark has one immediate capture and can take the last
  // Light piece: the score must be a mate score, and sooner is better.
  const winning = stateFor([
    [18, Rules.DARK_KING],
    [22, Rules.LIGHT_MAN],
  ]);
  const best = AI.bestMove(winning, 'hard', { time: 120, depth: 4, rng: seeded(9) });
  const next = Rules.applyMove(winning, best);
  assert.deepEqual(Rules.counts(next.board, 'light'), { men: 0, kings: 0, pieces: 0 });
  assert.equal(Rules.outcome(next).winner, 'dark');
});

test('notation writes quiet moves with a dash and jumps with an x', () => {
  const state = Rules.createState();
  const quiet = Rules.legalMoves(state).find((move) => Rules.notation(move) === '11-15');
  assert.ok(quiet);
  assert.equal(Rules.notation(quiet), '11-15');

  const jump = findMove(
    stateFor([
      [18, Rules.DARK_KING],
      [14, Rules.LIGHT_MAN],
      [6, Rules.LIGHT_MAN],
      [1, Rules.LIGHT_KING],
    ]),
    '18x9x2'
  );
  assert.deepEqual(Rules.pathSquares(jump), [18, 9, 2]);
  assert.equal(Rules.notation(jump), '18x9x2');
});
