import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
await import('./rules.js');
await import('./ai.js');
const Rules = window.Rules;
const AI = window.AI;

const playAll = (moves, fen) => moves.reduce((g, m) => Rules.play(g, m), Rules.newGame(fen));
const sans = (fen) => { const p = Rules.parseFEN(fen); const legal = Rules.legalMoves(p); return legal.map((m) => Rules.san(p, m, legal)); };

test('perft from the starting position: 20, 400, 8902, 197281', () => {
  const pos = Rules.parseFEN(Rules.START_FEN);
  assert.deepEqual([1, 2, 3, 4].map((d) => Rules.perft(pos, d)), [20, 400, 8902, 197281]);
  assert.equal(Rules.toFEN(pos), Rules.START_FEN, 'perft leaves the position untouched');
});

test('perft of the tricky middlegame position: 48, 2039, 97862', () => {
  const pos = Rules.parseFEN('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1');
  assert.deepEqual([1, 2, 3].map((d) => Rules.perft(pos, d)), [48, 2039, 97862]);
});

test('more perft positions (checks, pins, promotions)', () => {
  assert.deepEqual([1, 2, 3, 4].map((d) => Rules.perft(Rules.parseFEN('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1'), d)), [14, 191, 2812, 43238]);
  assert.deepEqual([1, 2, 3].map((d) => Rules.perft(Rules.parseFEN('rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8'), d)), [44, 1486, 62379]);
});

test("fool's mate is checkmate with SAN Qh4# and a valid PGN", () => {
  const g = playAll(['f3', 'e5', 'g4', 'Qh4#']);
  const st = Rules.status(g);
  assert.equal(st.over, true);
  assert.equal(st.reason, 'checkmate');
  assert.equal(st.result, '0-1');
  assert.equal(st.winner, 'b');
  assert.deepEqual(g.moves.map((m) => m.san), ['f3', 'e5', 'g4', 'Qh4#']);
  const pgn = Rules.toPGN(g, { Result: '0-1', White: 'A', Black: 'B', Date: '2026.12.25' });
  assert.match(pgn, /\[Result "0-1"\]/);
  assert.match(pgn, /\n\n1\. f3 e5 2\. g4 Qh4# 0-1\n$/);
  assert.doesNotMatch(pgn, /SetUp/);
});

test('stalemate is a draw, not a loss', () => {
  const g = Rules.newGame('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  const st = Rules.status(g);
  assert.equal(st.over, true);
  assert.equal(st.reason, 'stalemate');
  assert.equal(st.result, '1/2-1/2');
  assert.equal(st.check, false);
});

test('castling restrictions', () => {
  const has = (fen, san) => sans(fen).includes(san);
  // both sides allowed when everything is clear
  assert.ok(has('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'O-O'));
  assert.ok(has('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'O-O-O'));
  assert.ok(has('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1', 'O-O'));
  assert.ok(has('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1', 'O-O-O'));
  // no rights
  assert.ok(!has('r3k2r/8/8/8/8/8/8/R3K2R w kq - 0 1', 'O-O'));
  assert.ok(!has('r3k2r/8/8/8/8/8/8/R3K2R w Qkq - 0 1', 'O-O'));
  assert.ok(has('r3k2r/8/8/8/8/8/8/R3K2R w Qkq - 0 1', 'O-O-O'));
  // not out of check
  assert.ok(!has('4k3/8/8/8/4r3/8/8/R3K2R w KQ - 0 1', 'O-O+'));
  assert.deepEqual(sans('4k3/8/8/8/4r3/8/8/R3K2R w KQ - 0 1').filter((s) => s.startsWith('O-O')), []);
  // not through check (f1 attacked) but the other side is fine
  assert.deepEqual(sans('4k3/8/8/8/5r2/8/8/R3K2R w KQ - 0 1').filter((s) => s.startsWith('O-O')), ['O-O-O']);
  // not into check (g1 attacked)
  assert.deepEqual(sans('4k3/8/8/8/6r1/8/8/R3K2R w KQ - 0 1').filter((s) => s.startsWith('O-O')), ['O-O-O']);
  // queenside: d1 attacked blocks it, but an attacked b1 does not (the king never crosses b1)
  assert.deepEqual(sans('4k3/8/8/8/3r4/8/8/R3K2R w KQ - 0 1').filter((s) => s.startsWith('O-O')), ['O-O']);
  assert.ok(has('4k3/8/8/8/1r6/8/8/R3K2R w KQ - 0 1', 'O-O-O'));
  // pieces in the way
  assert.deepEqual(sans('4k3/8/8/8/8/8/8/RN2K1NR w KQ - 0 1').filter((s) => s.startsWith('O-O')), []);
  assert.deepEqual(sans('4k3/8/8/8/8/8/8/R2QK2R w KQ - 0 1').filter((s) => s.startsWith('O-O')), ['O-O']);
  // rights are lost when the king or a rook moves, or when a rook is captured
  let g = playAll(['Rh2', 'Ra7', 'Rh1', 'Ra8'], 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.equal(Rules.toFEN(Rules.current(g)).split(' ')[2], 'Qk', 'a rook that moves away and back loses its side');
  g = playAll(['Kf1', 'Kd8', 'Ke1', 'Ke8'], 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.equal(Rules.toFEN(Rules.current(g)).split(' ')[2], '-', 'a king that moves loses both sides');
  assert.deepEqual(sans(Rules.toFEN(Rules.current(g))).filter((s) => s.startsWith('O-O')), []);
  g = playAll(['Rxh8+'], 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.equal(Rules.toFEN(Rules.current(g)).split(' ')[2], 'Qq');
  // castling moves the rook too
  g = playAll(['O-O'], 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.equal(Rules.toFEN(Rules.current(g)), 'r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1');
  g = playAll(['O-O-O'], 'r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1');
  assert.equal(Rules.toFEN(Rules.current(g)), '2kr3r/8/8/8/8/8/8/R3K2R w KQ - 1 2');
});

test('en passant: legal capture, and an illegal one that would expose the king', () => {
  // a normal en passant
  let g = playAll(['e4', 'a6', 'e5', 'd5'], Rules.START_FEN);
  assert.equal(Rules.toFEN(Rules.current(g)).split(' ')[3], 'd6');
  g = Rules.play(g, 'exd6');
  const pos = Rules.current(g);
  assert.equal(pos.board[Rules.sqIndex('d5')], '', 'the captured pawn is removed from d5');
  assert.equal(pos.board[Rules.sqIndex('d6')], 'P');
  assert.equal(g.moves[4].flag, Rules.EP);
  // pawns on the king's rank: taking en passant would leave the king attacked by the rook
  const fen = '8/8/8/K2pP2r/8/8/8/7k w - d6 0 1';
  const p = Rules.parseFEN(fen);
  assert.equal(p.ep, Rules.sqIndex('d6'), 'the en passant square is read');
  assert.ok(!Rules.legalMoves(p).some((m) => m.flag === Rules.EP));
  assert.ok(Rules.pseudoMoves(p).some((m) => m.flag === Rules.EP), 'it is only ruled out by the king check');
  assert.match(Rules.explainIllegal(p, Rules.sqIndex('e5'), Rules.sqIndex('d6')), /pinned/);
  assert.equal(Rules.toFEN(p).split(' ')[3], '-', 'FEN only names a usable en passant square');
  // the chance lasts one move only
  g = playAll(['e4', 'a6', 'e5', 'd5', 'Nf3', 'Nf6'], Rules.START_FEN);
  assert.throws(() => Rules.play(g, 'exd6'));
});

test('promotion, including underpromotion', () => {
  const p = Rules.parseFEN('8/P1k5/8/8/8/8/8/7K w - - 0 1');
  const promos = Rules.legalMoves(p).filter((m) => m.promo);
  assert.deepEqual(promos.map((m) => m.promo).sort(), ['b', 'n', 'q', 'r']);
  const g = Rules.play(Rules.newGame('8/P1k5/8/8/8/8/8/7K w - - 0 1'), 'a8=N+');
  assert.equal(g.moves[0].san, 'a8=N+');
  assert.equal(Rules.current(g).board[0], 'N');
  const g2 = Rules.play(Rules.newGame('8/P1k5/8/8/8/8/8/7K w - - 0 1'), { from: 'a7', to: 'a8', promo: 'r' });
  assert.equal(Rules.current(g2).board[0], 'R');
  assert.equal(g2.moves[0].san, 'a8=R');
  // capture-promotion by black with mate
  const g3 = Rules.play(Rules.newGame('8/8/8/8/8/8/5p2/K5Nk b - - 0 1'), 'fxg1=Q');
  assert.equal(g3.moves[0].san, 'fxg1=Q+');
  assert.equal(Rules.current(g3).board[Rules.sqIndex('g1')], 'q');
});

test('threefold repetition can be claimed; fivefold ends the game', () => {
  const cycle = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
  let g = playAll(cycle);
  assert.equal(Rules.repetitions(g), 2);
  assert.equal(Rules.status(g).claim, null);
  g = playAll(cycle.concat(cycle));
  assert.equal(Rules.repetitions(g), 3);
  let st = Rules.status(g);
  assert.equal(st.over, false);
  assert.equal(st.claim, 'threefold repetition');
  g = playAll([].concat(cycle, cycle, cycle, cycle));
  st = Rules.status(g);
  assert.equal(st.over, true);
  assert.equal(st.reason, 'fivefold repetition');
  assert.equal(st.result, '1/2-1/2');
});

test('fifty-move claim and seventy-five-move automatic draw', () => {
  let g = playAll(['Kg2'], '7k/8/8/8/8/8/8/R6K w - - 99 80');
  assert.equal(Rules.status(g).claim, 'fifty-move rule');
  g = playAll(['Kb1'], '7k/8/8/8/8/8/8/K5R1 w - - 149 80');
  assert.equal(Rules.current(g).halfmove, 150);
  const st = Rules.status(g);
  assert.equal(st.over, true);
  assert.equal(st.reason, 'seventy-five-move rule');
  // checkmate on the 150th half move still wins
  g = playAll(['Ra8#'], '6k1/5ppp/8/8/8/8/8/R5K1 w - - 149 90');
  assert.equal(Rules.status(g).reason, 'checkmate');
});

test('insufficient material and the flag-fall rule', () => {
  const dead = (fen) => Rules.status(Rules.newGame(fen)).reason === 'insufficient material';
  assert.ok(dead('8/8/8/4k3/8/8/8/4K3 w - - 0 1'), 'king against king');
  assert.ok(dead('8/8/8/4k3/8/8/8/2B1K3 w - - 0 1'), 'king and bishop against king');
  assert.ok(dead('8/8/8/4k3/8/8/8/1N2K3 w - - 0 1'), 'king and knight against king');
  assert.ok(dead('8/8/1b6/4k3/8/8/8/2B1K3 w - - 0 1'), 'bishops on the same colour');
  assert.ok(!dead('8/8/2b5/4k3/8/8/8/2B1K3 w - - 0 1'), 'bishops on opposite colours can still mate');
  assert.ok(!dead('8/8/8/4k3/8/8/8/1NN1K3 w - - 0 1'), 'two knights (a mate exists)');
  assert.ok(!dead('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1'), 'a pawn');
  // time: a lone king cannot win on time
  const g = Rules.newGame('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1');
  assert.equal(Rules.flagResult(g, 'w').result, '1/2-1/2', 'a bare king cannot win on time');
  assert.equal(Rules.flagResult(g, 'b').result, '1-0');
  const g2 = Rules.newGame('8/8/8/4k3/8/8/8/1N2K3 w - - 0 1');
  assert.equal(Rules.flagResult(g2, 'b').result, '1/2-1/2', 'knight alone cannot mate a bare king');
  const g3 = Rules.newGame('8/8/8/4k3/4p3/8/8/1N2K3 w - - 0 1');
  assert.equal(Rules.flagResult(g3, 'b').result, '1-0', 'knight can mate when the other side has a pawn');
});

test('SAN disambiguation by file, by rank, by both, and pinned pieces ignored', () => {
  const s1 = sans('4k3/8/8/8/8/8/K7/R6R w - - 0 1');
  assert.ok(s1.includes('Rad1') && s1.includes('Rhd1') && s1.includes('Rab1'));
  const s2 = sans('7k/8/8/R7/8/8/8/R6K w - - 0 1');
  assert.ok(s2.includes('R1a3') && s2.includes('R5a3') && s2.includes('Rb1'));
  const s3 = sans('6k1/8/8/8/8/Q7/8/Q1Q4K w - - 0 1');
  assert.ok(s3.includes('Qa1b2') && s3.includes('Qcb2') && s3.includes('Q3b2'), s3.join(' '));
  const s4 = sans('4r1k1/8/8/1N6/8/8/4N3/4K3 w - - 0 1');
  assert.ok(s4.includes('Nd4'), 'the pinned knight on e2 does not count');
  assert.ok(!s4.includes('Nbd4'));
  // parsing SAN with and without suffixes, and UCI
  const g = playAll(['e4', 'e7e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'dxc6', 'O-O']);
  assert.deepEqual(g.moves.map((m) => m.san), ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'dxc6', 'O-O']);
});

test('FEN round trip and validation', () => {
  const fens = [
    Rules.START_FEN,
    'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    'rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3',
    '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    '2kr3r/8/8/8/8/8/8/R3K2R w KQ - 12 40',
  ];
  for (const f of fens) assert.equal(Rules.toFEN(Rules.parseFEN(f)), f);
  // after moves, export then import gives the same position and hash
  const g = playAll(['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4']);
  const fen = Rules.toFEN(Rules.current(g));
  const back = Rules.parseFEN(fen);
  assert.equal(Rules.toFEN(back), fen);
  assert.equal(back.hashLo, Rules.current(g).hashLo);
  assert.equal(back.hashHi, Rules.current(g).hashHi);
  for (const bad of ['', 'nonsense', '8/8/8/8/8/8/8/8 w - - 0 1', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN w KQkq - 0 1', 'k7/8/8/8/8/8/8/K6r b - - 0 1', 'P3k3/8/8/8/8/8/8/4K3 w - - 0 1']) {
    assert.equal(Rules.validateFEN(bad).ok, false, bad);
  }
});

test('explanations for refused moves', () => {
  const p = Rules.parseFEN('4k3/8/8/8/4r3/8/4B3/4K3 w - - 0 1');
  assert.match(Rules.explainIllegal(p, Rules.sqIndex('e2'), Rules.sqIndex('d3')), /pinned/);
  const c = Rules.parseFEN('4k3/8/8/8/4r3/8/8/R3K2R w KQ - 0 1');
  assert.match(Rules.explainIllegal(c, Rules.sqIndex('e1'), Rules.sqIndex('g1')), /in check/);
  const t = Rules.parseFEN('4k3/8/8/8/5r2/8/8/R3K2R w KQ - 0 1');
  assert.match(Rules.explainIllegal(t, Rules.sqIndex('e1'), Rules.sqIndex('g1')), /through/);
  const s = Rules.parseFEN(Rules.START_FEN);
  assert.match(Rules.explainIllegal(s, Rules.sqIndex('g1'), Rules.sqIndex('g3')), /L shape/);
  assert.match(Rules.explainIllegal(s, Rules.sqIndex('e7'), Rules.sqIndex('e5')), /White's turn/);
  assert.equal(Rules.explainIllegal(s, Rules.sqIndex('e2'), Rules.sqIndex('e4')), '');
});

test('undo returns to the earlier position', () => {
  const g = playAll(['e4', 'e5', 'Nf3']);
  const u = Rules.undo(g, 2);
  assert.equal(Rules.toFEN(Rules.current(u)), Rules.toFEN(Rules.current(playAll(['e4']))));
  assert.equal(u.moves.length, 1);
});

test('a PGN from a custom position carries SetUp and FEN and starts with Black', () => {
  const g = playAll(['Kd7'], 'r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1');
  const pgn = Rules.toPGN(g, { Result: '*' });
  assert.match(pgn, /\[SetUp "1"\]/);
  assert.match(pgn, /\[FEN "r3k2r\/8\/8\/8\/8\/8\/8\/R3K2R b KQkq - 0 1"\]/);
  assert.match(pgn, /\n1\.\.\. Kd7 \*\n$/);
});

test('the computer finds mate in one at every level and only plays legal moves', () => {
  const fen = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
  for (const level of ['easy', 'medium', 'hard']) {
    for (let seed = 1; seed <= 3; seed++) {
      AI.reset();
      const r = AI.think({ fen, level, seed, timeMs: 3000 });
      assert.equal(r.uci, 'a1a8', `${level} seed ${seed}`);
    }
  }
  const g = Rules.newGame();
  const r = AI.think({ fen: Rules.START_FEN, level: 'hard', timeMs: 300 });
  assert.ok(Rules.findMove(Rules.current(g), r.uci));
  assert.equal(AI.think({ fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', level: 'hard' }), null, 'no move when stalemated');
});

test('hard finds a two-move mate; easy usually takes a free queen but is not perfect', () => {
  AI.reset();
  // back-rank mate in two: 1. Rxd8+ and 2. Re8#
  const r = AI.think({ fen: '3r2k1/5ppp/8/8/8/8/5PPP/3RR1K1 w - - 0 1', level: 'hard', timeMs: 3000 });
  assert.ok(r.score > AI.MATE - 10, `hard sees the forced mate (score ${r.score})`);
  let took = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const e = AI.think({ fen: 'rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', level: 'easy', seed, timeMs: 2000 });
    if (e.uci === 'f3h4') took++;
  }
  assert.ok(took >= 14, `easy took the hanging queen ${took}/20 times`);
});

test('the Worker build of the computer (no generators) plays the same move', () => {
  const Fast = (0, eval)(AI.fastSource())(Rules);
  const src = AI.fastSource();
  assert.doesNotMatch(src, /function\*|yield/);
  const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
  AI.reset(); Fast.reset();
  const a = AI.think({ fen, level: 'hard', maxDepth: 4, timeMs: 60000 });
  const b = Fast.think({ fen, level: 'hard', maxDepth: 4, timeMs: 60000 });
  assert.equal(a.uci, 'h5f7');
  assert.equal(b.uci, a.uci);
  assert.equal(b.score, a.score);
  // the rules factory source rebuilds a working copy too
  const R2 = (0, eval)(Rules.factorySource)();
  assert.equal(R2.perft(R2.parseFEN(Rules.START_FEN), 3), 8902);
});

test('a whole computer-vs-computer game ends with a correct result', () => {
  let g = Rules.newGame();
  let st = Rules.status(g);
  let seed = 11;
  while (!st.over && g.moves.length < 400) {
    const pos = Rules.current(g);
    if (st.claim) break;
    const r = AI.think({ fen: Rules.toFEN(pos), history: g.positions.slice(0, -1).map((p) => [p.hashLo, p.hashHi]), level: g.moves.length % 2 ? 'easy' : 'medium', seed: seed++ });
    g = Rules.play(g, r.uci);
    st = Rules.status(g);
  }
  assert.ok(st.over || st.claim || g.moves.length === 400);
  if (st.over) assert.ok(['1-0', '0-1', '1/2-1/2'].includes(st.result));
  const pgn = Rules.toPGN(g, { Result: st.result || '*' });
  assert.match(pgn, /^\[Event /);
});
