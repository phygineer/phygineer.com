'use strict';
/*
 * Checkers (English draughts) — pure rules, no DOM, no timers, no randomness.
 *
 * The 32 playable dark squares are numbered 1..32 in reading order, the way a
 * printed draughts board is numbered: square 1 is the dark square nearest the
 * top-left corner and square 32 the dark square nearest the bottom-right.
 *
 * A board is a plain array of 32 piece codes, index = square - 1:
 *   0 empty, 1 dark man, 2 dark king, 3 light man, 4 light king.
 *
 * A move is { from, path, captured, to, promoted }:
 *   from      the square the piece starts on
 *   path      each square the piece lands on, in order, after `from`
 *   captured  the square of each piece taken, one per hop (same length as path
 *             for jumps, empty for a simple move)
 *   to        the last square of path (a convenience copy)
 *   promoted  true when a man finishes on the far row and becomes a king
 * A complete multi-jump is one move. Simple move 11-15 is
 * { from: 11, path: [15], captured: [] }; the jump 22x15x8 is
 * { from: 22, path: [15, 8], captured: [18, 11] }.
 */
(function () {
  const SIDES = ['dark', 'light'];
  const SIDE_LABEL = { dark: 'Dark', light: 'Light' };

  const EMPTY = 0;
  const DARK_MAN = 1;
  const DARK_KING = 2;
  const LIGHT_MAN = 3;
  const LIGHT_KING = 4;

  const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const FORWARD = { dark: 1, light: -1 };
  const KING_ROW = { dark: 7, light: 0 };

  // 40 moves by each side without a capture or a man advancing = 80 plies.
  const DRAW_PLIES = 80;

  const DEFAULT_RULES = Object.freeze({
    capturesOptional: false,
    lightFirst: false,
  });

  const other = (side) => (side === 'dark' ? 'light' : 'dark');
  const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  /** Logical row (0 at the top) of square number n (1..32). */
  function rowOf(n) {
    return (n - 1) >> 2;
  }

  /** Logical column (0 at the left) of square number n (1..32). */
  function colOf(n) {
    const r = (n - 1) >> 2;
    return (((n - 1) & 3) << 1) + (r % 2 === 0 ? 1 : 0);
  }

  /** Square number at row r, column c, or 0 when that isn't a dark square. */
  function squareAt(r, c) {
    if (r < 0 || r > 7 || c < 0 || c > 7) return 0;
    if (((r + c) & 1) === 0) return 0; // only dark squares are playable
    return r * 4 + (((c - (r % 2 === 0 ? 1 : 0)) >> 1) + 1);
  }

  function colorOf(code) {
    if (code === DARK_MAN || code === DARK_KING) return 'dark';
    if (code === LIGHT_MAN || code === LIGHT_KING) return 'light';
    return null;
  }
  function isKing(code) {
    return code === DARK_KING || code === LIGHT_KING;
  }
  function isMan(code) {
    return code === DARK_MAN || code === LIGHT_MAN;
  }
  function manCode(side) {
    return side === 'dark' ? DARK_MAN : LIGHT_MAN;
  }
  function kingCode(side) {
    return side === 'dark' ? DARK_KING : LIGHT_KING;
  }
  function pieceOn(state, square) {
    const code = state.board[square - 1];
    return code === undefined ? EMPTY : code;
  }

  function initialBoard() {
    const board = new Array(32).fill(EMPTY);
    for (let n = 1; n <= 12; n++) board[n - 1] = DARK_MAN;
    for (let n = 21; n <= 32; n++) board[n - 1] = LIGHT_MAN;
    return board;
  }

  function createState(options = {}) {
    const rules = Object.freeze({ ...DEFAULT_RULES, ...(options.rules || {}) });
    const board = options.board ? options.board.slice() : initialBoard();
    return {
      board,
      turn: options.turn || (rules.lightFirst ? 'light' : 'dark'),
      rules,
      quiet: options.quiet || 0,
      history: options.history ? options.history.slice() : [],
      status: options.status || null,
    };
  }

  function makeMove(from, path, captured, promoted) {
    return {
      from,
      path: path.slice(),
      captured: captured.slice(),
      to: path[path.length - 1],
      promoted: !!promoted,
    };
  }

  /**
   * Collect every complete jump sequence that starts at `from`.  Captured
   * pieces are lifted as the sequence goes, so the same piece can never be
   * jumped twice.  A man that lands on the far row is crowned and the move
   * stops there, even if more jumps would otherwise be available.
   */
  function collectJumps(board, start, code, from, path, captured, out) {
    const row = rowOf(from);
    const col = colOf(from);
    const king = isKing(code);
    const side = colorOf(code);
    let found = false;

    for (const [dr, dc] of DIRS) {
      if (!king && dr !== FORWARD[side]) continue;
      const midRow = row + dr;
      const midCol = col + dc;
      const landRow = row + dr * 2;
      const landCol = col + dc * 2;
      if (landRow < 0 || landRow > 7 || landCol < 0 || landCol > 7) continue;
      const mid = squareAt(midRow, midCol);
      const land = squareAt(landRow, landCol);
      if (!mid || !land) continue;
      if (board[land - 1] !== EMPTY) continue;
      const victim = board[mid - 1];
      if (!victim || colorOf(victim) === side) continue;

      found = true;
      const nextBoard = board.slice();
      nextBoard[mid - 1] = EMPTY;
      nextBoard[from - 1] = EMPTY;
      const nextPath = path.concat(land);
      const nextCaptured = captured.concat(mid);
      const promoted = !king && rowOf(land) === KING_ROW[side];

      if (promoted) {
        // Crowning ends the turn at once.
        out.push(makeMove(start, nextPath, nextCaptured, true));
        continue;
      }

      nextBoard[land - 1] = code;
      const before = out.length;
      collectJumps(nextBoard, start, code, land, nextPath, nextCaptured, out);
      if (out.length === before) {
        // No further jump from this landing: the sequence is complete.
        out.push(makeMove(start, nextPath, nextCaptured, false));
      }
    }
    return found;
  }

  function simpleMovesFor(board, square, code, out) {
    const row = rowOf(square);
    const col = colOf(square);
    const king = isKing(code);
    const side = colorOf(code);
    for (const [dr, dc] of DIRS) {
      if (!king && dr !== FORWARD[side]) continue;
      const to = squareAt(row + dr, col + dc);
      if (!to || board[to - 1] !== EMPTY) continue;
      const promoted = !king && rowOf(to) === KING_ROW[side];
      out.push(makeMove(square, [to], [], promoted));
    }
  }

  /**
   * Every legal move for `turn`.  Captures are mandatory unless the rules
   * make them optional; a sequence must be carried through to its end.
   */
  function generateMoves(board, turn, rules = DEFAULT_RULES) {
    const captures = [];
    for (let n = 1; n <= 32; n++) {
      const code = board[n - 1];
      if (colorOf(code) !== turn) continue;
      collectJumps(board, n, code, n, [], [], captures);
    }

    const out = [];
    if (captures.length) out.push(...captures);

    // With mandatory captures, a jump silences every quiet move.
    const simpleAllowed = !captures.length || !!rules.capturesOptional;
    if (simpleAllowed) {
      for (let n = 1; n <= 32; n++) {
        const code = board[n - 1];
        if (colorOf(code) !== turn) continue;
        simpleMovesFor(board, n, code, out);
      }
    }
    return out;
  }

  function legalMoves(state) {
    return generateMoves(state.board, state.turn, state.rules || DEFAULT_RULES);
  }

  function positionKey(state) {
    return state.board.join('') + (state.turn === 'dark' ? 'd' : 'l');
  }

  function repetitionCount(state) {
    const key = positionKey(state);
    let n = 1; // the current position
    for (const old of state.history || []) if (old === key) n++;
    return n;
  }

  /**
   * A new state after a complete move.  The old state is never changed: the
   * board, history and counters are all fresh copies.
   */
  function applyMove(state, move) {
    if (!move || !Number.isInteger(move.from) || !Array.isArray(move.path) || move.path.length === 0) {
      throw new TypeError('applyMove needs a move with a from square and a path');
    }
    const board = state.board.slice();
    const code = board[move.from - 1];
    if (!code) throw new Error(`No piece on square ${move.from}`);
    const side = colorOf(code);
    const to = move.path[move.path.length - 1];

    for (const taken of move.captured || []) {
      const n = Number(taken);
      if (n >= 1 && n <= 32) board[n - 1] = EMPTY;
    }
    board[move.from - 1] = EMPTY;

    const promoted = !isKing(code) && rowOf(to) === KING_ROW[side];
    board[to - 1] = promoted ? kingCode(side) : code;

    // The draw clock only pauses for a capture or a man moving forward.
    const progress = (move.captured || []).length > 0 || !isKing(code);

    return {
      board,
      turn: other(side),
      rules: state.rules || DEFAULT_RULES,
      quiet: progress ? 0 : (state.quiet || 0) + 1,
      history: (state.history || []).concat([positionKey(state)]),
      status: null,
    };
  }

  /**
   * null while the game is running, otherwise
   * { over, type: 'win'|'draw', winner, loser, reason }.
   * Stored statuses (resignation, agreed draw) win over a fresh calculation.
   */
  function outcome(state) {
    if (state.status && state.status.over) return state.status;
    if (!legalMoves(state).length) {
      return {
        over: true,
        type: 'win',
        winner: other(state.turn),
        loser: state.turn,
        reason: 'no-moves',
      };
    }
    if (repetitionCount(state) >= 3) {
      return { over: true, type: 'draw', winner: null, loser: null, reason: 'repetition' };
    }
    if ((state.quiet || 0) >= DRAW_PLIES) {
      return { over: true, type: 'draw', winner: null, loser: null, reason: 'forty' };
    }
    return null;
  }

  function withStatus(state, status) {
    return {
      board: state.board,
      turn: state.turn,
      rules: state.rules,
      quiet: state.quiet,
      history: state.history,
      status,
    };
  }

  function resign(state, side) {
    return withStatus(state, {
      over: true,
      type: 'win',
      winner: other(side),
      loser: side,
      reason: 'resign',
    });
  }

  function agreeDraw(state) {
    return withStatus(state, { over: true, type: 'draw', winner: null, loser: null, reason: 'agreement' });
  }

  /** "11-15" for a quiet move, "22x15x8" for a double jump. */
  function notation(move) {
    const sep = (move.captured || []).length ? 'x' : '-';
    return [move.from].concat(move.path).join(sep);
  }

  function pathSquares(move) {
    return [move.from].concat(move.path);
  }

  function moveId(move) {
    return move.from + ':' + move.path.join(',');
  }

  /** Moves that start on a particular square. */
  function movesFrom(state, square) {
    return legalMoves(state).filter((m) => m.from === square);
  }

  /** Moves whose path begins with the given sequence of landing squares. */
  function movesWithPrefix(moves, from, prefix) {
    return moves.filter((m) => {
      if (m.from !== from || m.path.length < prefix.length) return false;
      for (let i = 0; i < prefix.length; i++) if (m.path[i] !== prefix[i]) return false;
      return true;
    });
  }

  function pieces(board, side) {
    const list = [];
    for (let n = 1; n <= 32; n++) {
      const code = board[n - 1];
      if (colorOf(code) === side) list.push({ square: n, code, king: isKing(code) });
    }
    return list;
  }

  function counts(board, side) {
    let men = 0;
    let kings = 0;
    for (let n = 0; n < 32; n++) {
      const code = board[n];
      if (colorOf(code) !== side) continue;
      if (isKing(code)) kings++;
      else men++;
    }
    return { men, kings, pieces: men + kings };
  }

  const Rules = {
    SIDES,
    SIDE_LABEL,
    EMPTY,
    DARK_MAN,
    DARK_KING,
    LIGHT_MAN,
    LIGHT_KING,
    DIRS,
    FORWARD,
    KING_ROW,
    DRAW_PLIES,
    DEFAULT_RULES,
    other,
    capitalize,
    rowOf,
    colOf,
    squareAt,
    colorOf,
    isKing,
    isMan,
    manCode,
    kingCode,
    pieceOn,
    initialBoard,
    createState,
    generateMoves,
    legalMoves,
    positionKey,
    repetitionCount,
    applyMove,
    outcome,
    withStatus,
    resign,
    agreeDraw,
    notation,
    pathSquares,
    moveId,
    movesFrom,
    movesWithPrefix,
    pieces,
    counts,
    makeMove,
  };

  if (typeof window !== 'undefined') window.Rules = Rules;
  if (typeof module !== 'undefined') module.exports = Rules;
})();
