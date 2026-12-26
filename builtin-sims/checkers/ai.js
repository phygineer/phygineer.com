'use strict';
/*
 * Checkers computer player.
 *
 * Iterative-deepening alpha-beta with a time limit, a forced-capture extension
 * at the horizon and a positional evaluation.  The search runs in slices: it
 * yields to the event loop after each root move, so the page keeps painting
 * while the computer thinks.  The app checks a generation counter after every
 * await and throws a stale result away.
 *
 * chooseMove() is asynchronous; bestMove() is the synchronous core, handy for
 * tests.  Neither changes the state it is given.
 */
(function () {
  const RulesRef =
    typeof window !== 'undefined' && window.Rules
      ? window.Rules
      : typeof globalThis !== 'undefined' && globalThis.Rules
        ? globalThis.Rules
        : null;

  const MAN = 100;
  const KING = 178;
  const MATE = 1000000;

  const LEVELS = {
    easy: { depth: 2, time: 80, blunder: 0.28 },
    medium: { depth: 4, time: 220, blunder: 0 },
    hard: { depth: 9, time: 600, blunder: 0 },
  };

  const now = () =>
    typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  function rulesOf(state) {
    return state.rules || RulesRef.DEFAULT_RULES;
  }

  /** Copy the board with a move played. */
  function playOnBoard(board, move, code) {
    const next = board.slice();
    for (const square of move.captured) next[square - 1] = RulesRef.EMPTY;
    next[move.from - 1] = RulesRef.EMPTY;
    const side = RulesRef.colorOf(code);
    const promotes =
      !RulesRef.isKing(code) && RulesRef.rowOf(move.to) === RulesRef.KING_ROW[side];
    next[move.to - 1] = promotes ? RulesRef.kingCode(side) : code;
    return next;
  }

  function orderMoves(moves) {
    // Captures first, then the biggest capture, then promotions.  Checkers is
    // shallow enough that this cheap ordering buys more than it costs.
    return moves
      .map((move, index) => ({ move, index, caps: move.captured.length, promo: move.promoted ? 1 : 0 }))
      .sort((a, b) => b.caps - a.caps || b.promo - a.promo || a.index - b.index)
      .map((entry) => entry.move);
  }

  /**
   * Static evaluation from the point of view of the side to move.
   * Men and kings, advancement, back-row guards, central squares and mobility.
   */
  function evaluate(board, turn, moves) {
    let score = 0;
    for (let square = 1; square <= 32; square++) {
      const code = board[square - 1];
      if (!code) continue;
      const side = RulesRef.colorOf(code);
      const sign = side === turn ? 1 : -1;
      const row = RulesRef.rowOf(square);
      const col = RulesRef.colOf(square);
      let value;

      if (RulesRef.isKing(code)) {
        value = KING;
        // A king near the middle has more routes than one on the rim.
        if (row >= 2 && row <= 5 && col >= 2 && col <= 5) value += 8;
      } else {
        value = MAN;
        const advance = side === 'dark' ? row : 7 - row;
        value += advance * 5;
        // Keep something at home so the opponent cannot crown cheaply.
        if (row === (side === 'dark' ? 0 : 7)) value += 7;
        // A man with a clear step forward is worth a little more.
        const forward = RulesRef.FORWARD[side];
        for (const dc of [-1, 1]) {
          const next = RulesRef.squareAt(row + forward, col + dc);
          if (next && board[next - 1] === RulesRef.EMPTY) value += 2;
        }
      }

      // Central dark squares give a piece the most freedom.
      if (row >= 3 && row <= 4) value += 6;

      score += sign * value;
    }

    // Mobility plus a small tempo bonus for the side to move.
    score += moves.length * 2;
    return score;
  }

  function search(board, turn, depth, alpha, beta, ply, ext, ctx) {
    if (ctx.aborted) return 0;
    if (++ctx.nodes % 1024 === 0 && now() > ctx.deadline) {
      ctx.aborted = true;
      return 0;
    }

    const moves = RulesRef.generateMoves(board, turn, ctx.rules);
    if (!moves.length) {
      // Side to move is stuck or bare: a loss, and one found sooner is worse.
      return -(MATE - ply);
    }

    const captures = moves.filter((move) => move.captured.length > 0);
    if (depth <= 0) {
      if (captures.length && ext > 0) {
        // Capture extension: finish the forcing exchange before evaluating.
        return searchCaptures(board, turn, moves, alpha, beta, ply, ext - 1, ctx);
      }
      return evaluate(board, turn, moves);
    }

    const ordered = orderMoves(moves);
    let best = -Infinity;
    for (const move of ordered) {
      const code = board[move.from - 1];
      const child = playOnBoard(board, move, code);
      const score = -search(
        child,
        RulesRef.other(turn),
        depth - 1,
        -beta,
        -alpha,
        ply + 1,
        ext,
        ctx
      );
      if (ctx.aborted) return 0;
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }
    return best;
  }

  /** Quiescence for capture chains: only jumps are considered. */
  function searchCaptures(board, turn, allMoves, alpha, beta, ply, ext, ctx) {
    if (ctx.aborted) return 0;
    if (++ctx.nodes % 1024 === 0 && now() > ctx.deadline) {
      ctx.aborted = true;
      return 0;
    }
    const captures = allMoves.filter((move) => move.captured.length > 0);
    if (!captures.length) return evaluate(board, turn, allMoves);

    let best = -Infinity;
    for (const move of orderMoves(captures)) {
      const code = board[move.from - 1];
      const child = playOnBoard(board, move, code);
      const opponent = RulesRef.generateMoves(child, RulesRef.other(turn), ctx.rules);
      let score;
      if (!opponent.length) {
        // The opponent is stuck: from the mover's point of view this is a win.
        score = MATE - (ply + 1);
      } else if (ext > 0) {
        const replyCaptures = opponent.filter((m) => m.captured.length > 0);
        score = replyCaptures.length
          ? -searchCaptures(child, RulesRef.other(turn), opponent, -beta, -alpha, ply + 1, ext - 1, ctx)
          : -evaluate(child, RulesRef.other(turn), opponent);
      } else {
        score = -evaluate(child, RulesRef.other(turn), opponent);
      }
      if (ctx.aborted) return 0;
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }
    return best;
  }

  function shuffle(list, rng) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  function levelConfig(level) {
    return LEVELS[level] || LEVELS.medium;
  }

  /**
   * Synchronous search.  Returns a legal move, or null when the side to move
   * has none.  `opts` can override depth, time and rng (all explicit input).
   */
  function bestMove(state, level = 'medium', opts = {}) {
    const legal = RulesRef.legalMoves(state);
    if (!legal.length) return null;
    if (legal.length === 1) return legal[0];

    const cfg = { ...levelConfig(level), ...opts };
    const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
    const deadline = now() + (cfg.time == null ? 200 : cfg.time);
    const rules = rulesOf(state);

    let order = orderMoves(legal.slice());
    if (opts.shuffle !== false) shuffle(order, rng);

    let best = order[0];
    let bestScore = -Infinity;

    for (let depth = 1; depth <= (cfg.depth || 4); depth++) {
      let alpha = -Infinity;
      let roundBest = null;
      let roundScore = -Infinity;
      const scored = [];

      for (const move of order) {
        const code = state.board[move.from - 1];
        const child = playOnBoard(state.board, move, code);
        const ctx = { deadline, nodes: 0, aborted: false, rules };
        const score = -search(
          child,
          RulesRef.other(state.turn),
          depth - 1,
          -Infinity,
          -alpha,
          1,
          8,
          ctx
        );
        if (ctx.aborted) break;
        scored.push({ move, score });
        if (score > roundScore) {
          roundScore = score;
          roundBest = move;
        }
        if (score > alpha) alpha = score;
      }

      if (roundBest && scored.length === order.length) {
        best = roundBest;
        bestScore = roundScore;
        // Put the best line first next time: better pruning at the root.
        scored.sort((a, b) => b.score - a.score);
        order = scored.map((entry) => entry.move);
      }
      if (now() >= deadline) break;
    }

    // The easy level sometimes plays a plausible-looking but inferior move.
    if (cfg.blunder > 0 && rng() < cfg.blunder) {
      const others = legal.filter((move) => RulesRef.moveId(move) !== RulesRef.moveId(best));
      if (others.length) return others[Math.floor(rng() * others.length)];
    }

    if (bestScore === -Infinity) return legal[Math.floor(rng() * legal.length)];
    return best;
  }

  /**
   * Asynchronous iterative deepening: yields after each root move so input and
   * painting stay alive.  Returns a legal move or null.
   */
  async function chooseMove(state, level = 'medium', opts = {}) {
    const legal = RulesRef.legalMoves(state);
    if (!legal.length) return null;
    if (legal.length === 1) return legal[0];

    const cfg = { ...levelConfig(level), ...opts };
    const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
    const deadline = now() + (cfg.time == null ? 200 : cfg.time);
    const rules = rulesOf(state);

    let order = orderMoves(legal.slice());
    if (opts.shuffle !== false) shuffle(order, rng);

    let best = order[0];
    let bestScore = -Infinity;

    for (let depth = 1; depth <= (cfg.depth || 4); depth++) {
      let alpha = -Infinity;
      let roundBest = null;
      let roundScore = -Infinity;
      const scored = [];
      let aborted = false;

      // A time slice per root move: each await lets the browser breathe.
      for (const move of order) {
        const code = state.board[move.from - 1];
        const child = playOnBoard(state.board, move, code);
        const ctx = { deadline, nodes: 0, aborted: false, rules };
        const score = -search(
          child,
          RulesRef.other(state.turn),
          depth - 1,
          -Infinity,
          -alpha,
          1,
          8,
          ctx
        );
        if (ctx.aborted) {
          aborted = true;
          break;
        }
        scored.push({ move, score });
        if (score > roundScore) {
          roundScore = score;
          roundBest = move;
        }
        if (score > alpha) alpha = score;
        if (now() >= deadline) break;
        await tick();
      }

      if (roundBest && !aborted && scored.length === order.length) {
        best = roundBest;
        bestScore = roundScore;
        scored.sort((a, b) => b.score - a.score);
        order = scored.map((entry) => entry.move);
      }
      if (aborted || now() >= deadline) break;
      await tick();
    }

    if (cfg.blunder > 0 && rng() < cfg.blunder) {
      const others = legal.filter((move) => RulesRef.moveId(move) !== RulesRef.moveId(best));
      if (others.length) return others[Math.floor(rng() * others.length)];
    }

    if (bestScore === -Infinity && best == null) return legal[Math.floor(rng() * legal.length)];
    return best;
  }

  const AI = {
    LEVELS,
    MAN,
    KING,
    MATE,
    evaluate,
    playOnBoard,
    orderMoves,
    bestMove,
    chooseMove,
  };

  if (typeof window !== 'undefined') window.AI = AI;
  if (typeof module !== 'undefined') module.exports = AI;
})();
