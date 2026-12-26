import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
await import('./words.js');
await import('./rules.js');
await import('./ai.js');

const WORDS = window.WORDS;
const Rules = window.Rules;
const AI = window.AI;

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('dictionary has at least 50,000 words and includes common 2-letter words', () => {
  assert.ok(WORDS.size >= 50000, `Expected >= 50000 words, got ${WORDS.size}`);
  for (const w of ['AA', 'AB', 'AD', 'QI', 'XI', 'ZA', 'OK', 'CATS', 'PLAYED', 'WORDS']) {
    assert.ok(WORDS.has(w), `Missing expected word ${w}`);
  }
});

test('tile total is 100 with standard distribution and values', () => {
  const bag = Rules.createBag(makeRng(1));
  assert.equal(bag.length, 100);
  const counts = {};
  for (const t of bag) counts[t] = (counts[t] || 0) + 1;
  assert.deepEqual(counts, Rules.TILE_COUNTS);
  assert.equal(Rules.tileValue('A', false), 1);
  assert.equal(Rules.tileValue('D', false), 2);
  assert.equal(Rules.tileValue('B', false), 3);
  assert.equal(Rules.tileValue('F', false), 4);
  assert.equal(Rules.tileValue('K', false), 5);
  assert.equal(Rules.tileValue('J', false), 8);
  assert.equal(Rules.tileValue('Q', false), 10);
  assert.equal(Rules.tileValue('_', true), 0);
  assert.equal(Rules.tileValue('Q', true), 0);
});

test('premium board layout has 4-way symmetry', () => {
  const P = Rules.PREMIUM;
  assert.equal(P.length, 15);
  for (let r = 0; r < 15; r++) {
    assert.equal(P[r].length, 15);
    for (let c = 0; c < 15; c++) {
      assert.equal(P[r][c], P[14 - r][c], `vertical symmetry at (${r},${c})`);
      assert.equal(P[r][c], P[r][14 - c], `horizontal symmetry at (${r},${c})`);
      assert.equal(P[r][c], P[c][r], `diagonal symmetry at (${r},${c})`);
    }
  }
  assert.equal(P[7][7], 'DW');
  assert.equal(P[0][0], 'TW');
  assert.equal(P[0][7], 'TW');
  assert.equal(P[1][5], 'TL');
  assert.equal(P[0][3], 'DL');
});

test('first move must cover centre and use at least two tiles', () => {
  const s = Rules.createState(['Alice', 'Bob'], {}, makeRng(42));
  s.players[0].rack = ['C', 'A', 'T', 'S', 'E', 'R', 'N'];

  // Single tile on centre
  const one = Rules.validateMove(s, [{ r: 7, c: 7, tile: 'C', letter: 'C' }], WORDS);
  assert.equal(one.valid, false);

  // Two tiles not covering centre
  const offCenter = Rules.validateMove(s, [
    { r: 6, c: 7, tile: 'A', letter: 'A' },
    { r: 6, c: 8, tile: 'T', letter: 'T' }
  ], WORDS);
  assert.equal(offCenter.valid, false);

  // Valid first move covering centre: CAT -> (3 + 1 + 1) * 2 (DW at 7,7) = 10
  const ok = Rules.validateMove(s, [
    { r: 7, c: 6, tile: 'C', letter: 'C' },
    { r: 7, c: 7, tile: 'A', letter: 'A' },
    { r: 7, c: 8, tile: 'T', letter: 'T' }
  ], WORDS);
  assert.equal(ok.valid, true);
  assert.equal(ok.score, 10);
});

test('rejects gaps and disconnected plays', () => {
  const s = Rules.createState(['Alice', 'Bob'], {}, makeRng(10));
  s.players[0].rack = ['C', 'A', 'T', 'D', 'O', 'G', 'S'];
  const p1 = Rules.applyPlay(s, [
    { r: 7, c: 7, tile: 'C', letter: 'C' },
    { r: 7, c: 8, tile: 'A', letter: 'A' },
    { r: 7, c: 9, tile: 'T', letter: 'T' }
  ], WORDS);
  assert.equal(p1.ok, true);

  const s2 = p1.state;
  s2.players[1].rack = ['D', 'O', 'G', 'S', 'E', 'A', 'R'];

  // Disconnected play
  const disc = Rules.validateMove(s2, [
    { r: 2, c: 2, tile: 'D', letter: 'D' },
    { r: 2, c: 3, tile: 'O', letter: 'O' },
    { r: 2, c: 4, tile: 'G', letter: 'G' }
  ], WORDS);
  assert.equal(disc.valid, false);

  // Gap in placement
  const gap = Rules.validateMove(s2, [
    { r: 6, c: 7, tile: 'D', letter: 'D' },
    { r: 6, c: 9, tile: 'O', letter: 'O' }
  ], WORDS);
  assert.equal(gap.valid, false);
});

test('cross words and premium scoring apply only to newly placed tiles', () => {
  const s = Rules.createState(['Alice', 'Bob'], {}, makeRng(5));
  s.players[0].rack = ['A', 'T', 'E', 'S', 'R', 'N', 'L'];
  // Play AT at (7,7)-(7,8): (1+1)*2 = 4
  const r1 = Rules.applyPlay(s, [
    { r: 7, c: 7, tile: 'A', letter: 'A' },
    { r: 7, c: 8, tile: 'T', letter: 'T' }
  ], WORDS);
  assert.equal(r1.ok, true);

  // Bob plays S at (7,9) and O at (8,9)? No, single line: play TO vertically at (6,8)? Wait: (7,8) is T.
  // Play (8,7)=N and (8,8)=O horizontally: forms NO (8,7)-(8,8), AN (7,7)-(8,7), TO (7,8)-(8,8).
  // (8,8) is DL! So O(1)*2 = 2 in NO and 2 in TO!
  const s2 = r1.state;
  s2.players[1].rack = ['N', 'O', 'B', 'C', 'D', 'E', 'F'];
  const check = Rules.validateMove(s2, [
    { r: 8, c: 7, tile: 'N', letter: 'N' },
    { r: 8, c: 8, tile: 'O', letter: 'O' }
  ], WORDS);
  assert.equal(check.valid, true);
  // NO: N(1) + O(1*2) = 3; AN: A(1) + N(1) = 2; TO: T(1) + O(1*2) = 3 -> total 8
  // Note (7,7) DW does NOT trigger again!
  assert.equal(check.score, 8);
});

test('word crossing two word premiums multiplies by both (e.g. TW x TW = 9x)', () => {
  const s = Rules.createState(['Alice', 'Bob'], {}, makeRng(7));
  // Pre-seed board so (0,1)..(0,6) has T,A,N,D,I,N and player places 'S' at (0,0) TW and 'G' at (0,7) TW -> STANDING
  const letters = ['T', 'A', 'N', 'D', 'I', 'N'];
  for (let i = 0; i < letters.length; i++) {
    s.board[0][1 + i] = { letter: letters[i], blank: false, player: 1 };
  }
  s.players[0].rack = ['S', 'G', 'A', 'E', 'I', 'O', 'U'];
  const check = Rules.validateMove(s, [
    { r: 0, c: 0, tile: 'S', letter: 'S' },
    { r: 0, c: 7, tile: 'G', letter: 'G' }
  ], WORDS);
  assert.equal(check.valid, true);
  // S(1) + T(1)+A(1)+N(1)+D(2)+I(1)+N(1) + G(2) = 10; two TWs = 10 * 9 = 90
  assert.equal(check.score, 90);
});

test('blanks score 0 but still activate word premiums', () => {
  const s = Rules.createState(['Alice', 'Bob'], {}, makeRng(9));
  s.players[0].rack = ['C', '_', 'T', 'S', 'E', 'R', 'N'];
  // Play C(3) + blank-A(0) + T(1) across (7,6)-(7,8) with (7,7) DW
  const check = Rules.validateMove(s, [
    { r: 7, c: 6, tile: 'C', letter: 'C' },
    { r: 7, c: 7, tile: '_', letter: 'A' },
    { r: 7, c: 8, tile: 'T', letter: 'T' }
  ], WORDS);
  assert.equal(check.valid, true);
  // (3 + 0 + 1) * 2 = 8
  assert.equal(check.score, 8);
});

test('using all seven tiles adds 50-point bonus', () => {
  const s = Rules.createState(['Alice', 'Bob'], {}, makeRng(11));
  s.players[0].rack = ['P', 'L', 'A', 'Y', 'I', 'N', 'G'];
  // Play PLAYING across (7,4)..(7,10) covering (7,7) DW -> P(3)+L(1)+A(1)+Y(4)+I(1)+N(1)+G(2) = 13 * 2 = 26 + 50 = 76
  const check = Rules.validateMove(s, [
    { r: 7, c: 4, tile: 'P', letter: 'P' },
    { r: 7, c: 5, tile: 'L', letter: 'L' },
    { r: 7, c: 6, tile: 'A', letter: 'A' },
    { r: 7, c: 7, tile: 'Y', letter: 'Y' },
    { r: 7, c: 8, tile: 'I', letter: 'I' },
    { r: 7, c: 9, tile: 'N', letter: 'N' },
    { r: 7, c: 10, tile: 'G', letter: 'G' }
  ], WORDS);
  assert.equal(check.valid, true);
  assert.equal(check.bingo, true);
  assert.equal(check.score, 76);
});

test('exchange requires at least 7 tiles in bag', () => {
  const s = Rules.createState(['Alice', 'Bob'], {}, makeRng(12));
  assert.ok(s.bag.length >= 7);
  const okEx = Rules.applyExchange(s, [0, 1], makeRng(13));
  assert.equal(okEx.ok, true);

  s.bag = ['A', 'B', 'C', 'D', 'E', 'F']; // 6 tiles
  const badEx = Rules.applyExchange(s, [0], makeRng(14));
  assert.equal(badEx.ok, false);
});

test('end-game scoring: going out vs 6 consecutive scoreless turns', () => {
  // 1. Going out
  const s = Rules.createState(['Alice', 'Bob'], {}, makeRng(15));
  s.bag = [];
  s.players[0].rack = ['C', 'A'];
  s.players[0].score = 50;
  s.players[1].rack = ['Q', 'Z']; // value 20
  s.players[1].score = 40;
  const r = Rules.applyPlay(s, [
    { r: 7, c: 7, tile: 'C', letter: 'C' },
    { r: 7, c: 8, tile: 'A', letter: 'A' } // CA is in WORDS
  ], WORDS);
  assert.equal(r.ok, true);
  assert.equal(r.state.finished, true);
  assert.equal(r.state.endReason, 'out');
  // CA: (3+1)*2 = 8 -> 58 + 20 = 78; Bob: 40 - 20 = 20
  assert.equal(r.state.players[0].score, 78);
  assert.equal(r.state.players[1].score, 20);

  // 2. Six consecutive scoreless turns
  let s2 = Rules.createState(['Alice', 'Bob'], {}, makeRng(16));
  s2.players[0].rack = ['A', 'B']; // value 4
  s2.players[0].score = 30;
  s2.players[1].rack = ['K']; // value 5
  s2.players[1].score = 25;
  for (let i = 0; i < 6; i++) {
    const p = Rules.applyPass(s2);
    assert.equal(p.ok, true);
    s2 = p.state;
  }
  assert.equal(s2.finished, true);
  assert.equal(s2.endReason, 'scoreless');
  assert.equal(s2.players[0].score, 26);
  assert.equal(s2.players[1].score, 20);
});

test('challenge mode: upheld challenge undoes play; failed challenge forfeits turn', () => {
  const s = Rules.createState(['Alice', 'Bob'], { autoCheck: false }, makeRng(17));
  s.players[0].rack = ['X', 'Z', 'Q', 'A', 'B', 'C', 'D'];
  // Play invalid word XZQ
  const p1 = Rules.applyPlay(s, [
    { r: 7, c: 7, tile: 'X', letter: 'X' },
    { r: 7, c: 8, tile: 'Z', letter: 'Z' },
    { r: 7, c: 9, tile: 'Q', letter: 'Q' }
  ], WORDS);
  assert.equal(p1.ok, true);
  assert.ok(p1.state.players[0].score > 0);
  assert.equal(p1.state.turn, 1);

  // Bob challenges -> upheld!
  const ch1 = Rules.applyChallenge(p1.state, WORDS, makeRng(18));
  assert.equal(ch1.ok, true);
  assert.equal(ch1.upheld, true);
  assert.equal(ch1.state.players[0].score, 0);
  assert.equal(ch1.state.board[7][7], null);
  assert.equal(ch1.state.players[0].rack.length, 7);
  assert.equal(ch1.state.turn, 1); // Bob keeps turn

  // Now Bob plays valid word CAT
  const s2 = ch1.state;
  s2.players[1].rack = ['C', 'A', 'T', 'E', 'R', 'S', 'N'];
  const p2 = Rules.applyPlay(s2, [
    { r: 7, c: 6, tile: 'C', letter: 'C' },
    { r: 7, c: 7, tile: 'A', letter: 'A' },
    { r: 7, c: 8, tile: 'T', letter: 'T' }
  ], WORDS);
  assert.equal(p2.ok, true);
  assert.equal(p2.state.turn, 0);

  // Alice challenges CAT -> fails! Alice loses turn -> turn becomes 1 (Bob)
  const ch2 = Rules.applyChallenge(p2.state, WORDS, makeRng(19));
  assert.equal(ch2.ok, true);
  assert.equal(ch2.upheld, false);
  assert.equal(ch2.state.turn, 1);
  assert.equal(ch2.state.board[7][7].letter, 'A');
});

test('computer-generated moves always agree with rules validator over seeded games', () => {
  const levels = ['easy', 'medium', 'hard'];
  for (let g = 0; g < 3; g++) {
    const rng = makeRng(100 + g);
    let state = Rules.createState(['CPU-1', 'CPU-2'], { autoCheck: true }, rng);
    let turns = 0;
    while (!state.finished && turns < 40) {
      const level = levels[(turns + g) % levels.length];
      const move = AI.chooseMoveSync(state, WORDS, level, rng);
      if (move.type === 'play') {
        const val = Rules.validateMove(state, move.placements, WORDS);
        assert.equal(val.valid, true, `AI move invalid on turn ${turns}: ${val.reason}`);
        assert.equal(val.score, move.score, `AI score mismatch on turn ${turns}`);
        const res = Rules.applyPlay(state, move.placements, WORDS);
        assert.equal(res.ok, true);
        state = res.state;
      } else if (move.type === 'exchange') {
        const res = Rules.applyExchange(state, move.indices, rng);
        assert.equal(res.ok, true);
        state = res.state;
      } else {
        const res = Rules.applyPass(state);
        assert.equal(res.ok, true);
        state = res.state;
      }
      turns++;
    }
    assert.ok(turns > 0);
  }
});
