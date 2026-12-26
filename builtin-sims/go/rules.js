/* Go: the pure rules. No DOM, no timers, no randomness.
   Points are numbers p = y * size + x, with y = 0 the top row. Colours: 1 Black, 2 White, 0 empty.
   Every function returns a new frozen state and never changes the one it is given. */
(function () {
  'use strict';

  const EMPTY = 0;
  const BLACK = 1;
  const WHITE = 2;
  const SIZES = [9, 13, 19];
  const LETTERS = 'ABCDEFGHJKLMNOPQRST';
  const NAME = { 1: 'Black', 2: 'White' };
  const other = (c) => 3 - c;

  const maxHandicap = (size) => (size === 9 ? 5 : 9);
  const defaultKomi = (handicap) => (handicap >= 2 ? 0.5 : 7.5);

  // ---------- geometry ----------
  const nbrCache = {};
  function neighbors(size) {
    if (nbrCache[size]) return nbrCache[size];
    const list = [];
    for (let p = 0; p < size * size; p++) {
      const x = p % size;
      const y = (p - x) / size;
      const n = [];
      if (y > 0) n.push(p - size);
      if (x > 0) n.push(p - 1);
      if (x < size - 1) n.push(p + 1);
      if (y < size - 1) n.push(p + size);
      list.push(n);
    }
    nbrCache[size] = list;
    return list;
  }

  /** Human coordinate such as "D4": letters skip I, rows count up from the bottom. */
  function coord(size, p) {
    if (p === null || p === undefined || p < 0) return 'pass';
    const x = p % size;
    const y = (p - x) / size;
    return `${LETTERS[x]}${size - y}`;
  }
  function parseCoord(size, s) {
    const m = /^([A-HJ-T])(\d{1,2})$/i.exec(String(s).trim());
    if (!m) return -1;
    const x = LETTERS.indexOf(m[1].toUpperCase());
    const y = size - Number(m[2]);
    if (x < 0 || x >= size || y < 0 || y >= size) return -1;
    return y * size + x;
  }
  const sgfCoord = (size, p) => {
    const x = p % size;
    return String.fromCharCode(97 + x) + String.fromCharCode(97 + (p - x) / size);
  };

  /** Star points, drawn as dots on the board. */
  function starPoints(size) {
    const e = size >= 13 ? 3 : 2;
    const m = (size - 1) / 2;
    const f = size - 1 - e;
    const pts = [[e, e], [f, e], [e, f], [f, f], [m, m]];
    if (size === 19) pts.push([e, m], [f, m], [m, e], [m, f]);
    return pts.map(([x, y]) => y * size + x);
  }

  /** The traditional handicap points, in the order they are added. */
  function handicapPoints(size, n) {
    if (n < 2) return [];
    n = Math.min(n, maxHandicap(size));
    const e = size >= 13 ? 3 : 2;
    const m = (size - 1) / 2;
    const f = size - 1 - e;
    const P = (x, y) => y * size + x;
    const tr = P(f, e), bl = P(e, f), br = P(f, f), tl = P(e, e), c = P(m, m);
    const l = P(e, m), r = P(f, m), t = P(m, e), b = P(m, f);
    const table = {
      2: [tr, bl], 3: [tr, bl, br], 4: [tr, bl, br, tl], 5: [tr, bl, br, tl, c],
      6: [tr, bl, br, tl, l, r], 7: [tr, bl, br, tl, l, r, c], 8: [tr, bl, br, tl, l, r, t, b], 9: [tr, bl, br, tl, l, r, t, b, c],
    };
    return table[n].slice();
  }

  // ---------- groups ----------
  /** The chain of stones containing p and its liberties. */
  function groupAt(board, size, p) {
    const color = board[p];
    if (!color) return { color: EMPTY, stones: [], liberties: [] };
    const nb = neighbors(size);
    const seen = new Uint8Array(board.length);
    const libSeen = new Uint8Array(board.length);
    const stones = [p];
    const liberties = [];
    seen[p] = 1;
    for (let i = 0; i < stones.length; i++) {
      for (const q of nb[stones[i]]) {
        if (board[q] === color && !seen[q]) { seen[q] = 1; stones.push(q); }
        else if (board[q] === EMPTY && !libSeen[q]) { libSeen[q] = 1; liberties.push(q); }
      }
    }
    return { color, stones, liberties };
  }

  /** All chains on the board, each listed once. */
  function chains(board, size) {
    const seen = new Uint8Array(board.length);
    const out = [];
    for (let p = 0; p < board.length; p++) {
      if (!board[p] || seen[p]) continue;
      const g = groupAt(board, size, p);
      for (const s of g.stones) seen[s] = 1;
      out.push(g);
    }
    return out;
  }

  const positionKey = (board) => board.join('');
  const keySets = new WeakMap();
  function historySet(state) {
    let set = keySets.get(state.history);
    if (!set) { set = new Set(state.history); keySets.set(state.history, set); }
    return set;
  }

  function deepFreeze(o) {
    Object.freeze(o);
    for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v);
    return o;
  }

  // ---------- creating a game ----------
  function createState(opts = {}) {
    const size = SIZES.includes(opts.size) ? opts.size : 9;
    let handicap = Math.floor(opts.handicap || 0);
    handicap = handicap < 2 ? 0 : Math.min(handicap, maxHandicap(size));
    const komi = typeof opts.komi === 'number' && Number.isFinite(opts.komi) ? opts.komi : defaultKomi(handicap);
    const scoring = opts.scoring === 'territory' ? 'territory' : 'area';
    const board = new Array(size * size).fill(EMPTY);
    const stones = handicapPoints(size, handicap);
    for (const p of stones) board[p] = BLACK;
    return deepFreeze({
      size, komi, handicap, scoring,
      board,
      toPlay: handicap ? WHITE : BLACK,
      captures: [0, 0, 0], // captures[c] = stones captured by colour c during play
      history: [positionKey(board)],
      moves: [],
      passes: 0,
      phase: 'play', // 'play' | 'scoring' | 'over'
      dead: [],
      result: null,
      handicapStones: stones,
      lastMove: null,
      lastCaptured: [],
    });
  }

  /** A position drawn as text rows: X or B black, O or W white, anything else empty. For tests and the guide. */
  function fromDiagram(rows, opts = {}) {
    const size = rows.length;
    const base = createState({ ...opts, size, handicap: 0 });
    const board = [];
    for (const row of rows) {
      const cells = row.replace(/\s+/g, '');
      if (cells.length !== size) throw new Error(`Row "${row}" should have ${size} points`);
      for (const ch of cells) board.push(ch === 'X' || ch === 'B' ? BLACK : ch === 'O' || ch === 'W' ? WHITE : EMPTY);
    }
    return deepFreeze({ ...base, board, toPlay: opts.toPlay || BLACK, history: [positionKey(board)], komi: typeof opts.komi === 'number' ? opts.komi : base.komi, captures: opts.captures ? opts.captures.slice() : [0, 0, 0] });
  }

  // ---------- moves ----------
  const MESSAGES = {
    over: 'The game is not in the playing phase.',
    bounds: 'That is not a point on the board.',
    occupied: 'That point already has a stone on it.',
    suicide: 'Suicide: that stone would have no liberties and would capture nothing.',
    ko: 'Ko: that move would bring back the board position from just before your opponent’s last move. Play somewhere else first.',
    superko: 'Superko: that move would recreate an earlier whole-board position, which is not allowed.',
  };

  /** Try a move. Returns { ok, reason, message } and, when legal, the resulting board and captured stones. */
  function check(state, p) {
    const fail = (reason, detail) => ({ ok: false, reason, message: MESSAGES[detail || reason] });
    if (state.phase !== 'play') return fail('over');
    if (!Number.isInteger(p) || p < 0 || p >= state.board.length) return fail('bounds');
    if (state.board[p] !== EMPTY) return fail('occupied');
    const c = state.toPlay;
    const o = other(c);
    const nb = neighbors(state.size);
    const board = state.board.slice();
    board[p] = c;
    const captured = [];
    for (const q of nb[p]) {
      if (board[q] !== o) continue;
      const g = groupAt(board, state.size, q);
      if (g.liberties.length === 0) for (const s of g.stones) { board[s] = EMPTY; captured.push(s); }
    }
    // captures are resolved first, so a move that captures is never suicide
    if (groupAt(board, state.size, p).liberties.length === 0) return fail('suicide');
    const key = positionKey(board);
    if (historySet(state).has(key)) {
      const h = state.history;
      const simple = h.length >= 2 && h[h.length - 2] === key;
      return fail('ko', simple ? 'ko' : 'superko');
    }
    return { ok: true, board, captured, key };
  }

  const isLegal = (state, p) => check(state, p).ok;

  function legalMoves(state) {
    const out = [];
    if (state.phase !== 'play') return out;
    for (let p = 0; p < state.board.length; p++) if (state.board[p] === EMPTY && check(state, p).ok) out.push(p);
    return out;
  }

  class RuleError extends Error {
    constructor(res) { super(res.message); this.reason = res.reason; }
  }

  /** Play a stone for the side to move. Throws a RuleError (with .reason) if the move is not allowed. */
  function play(state, p) {
    const res = check(state, p);
    if (!res.ok) throw new RuleError(res);
    const c = state.toPlay;
    const captures = state.captures.slice();
    captures[c] += res.captured.length;
    return deepFreeze({
      ...state,
      board: res.board,
      toPlay: other(c),
      captures,
      history: [...state.history, res.key],
      moves: [...state.moves, { color: c, point: p, captured: res.captured.length }],
      passes: 0,
      lastMove: p,
      lastCaptured: res.captured,
    });
  }

  /** Pass. A second pass in a row moves the game to the scoring phase. */
  function pass(state) {
    if (state.phase !== 'play') throw new RuleError({ reason: 'over', message: MESSAGES.over });
    const c = state.toPlay;
    const passes = state.passes + 1;
    return deepFreeze({
      ...state,
      toPlay: other(c),
      moves: [...state.moves, { color: c, point: null, captured: 0 }],
      passes,
      phase: passes >= 2 ? 'scoring' : 'play',
      dead: [],
      lastMove: 'pass',
      lastCaptured: [],
    });
  }

  /** Leave the scoring phase and keep playing; the player whose turn it would be moves next. */
  function resume(state) {
    if (state.phase !== 'scoring') return state;
    return deepFreeze({ ...state, phase: 'play', passes: 0, dead: [] });
  }

  function resign(state, color = state.toPlay) {
    if (state.phase === 'over') return state;
    const winner = other(color);
    return deepFreeze({
      ...state,
      phase: 'over',
      result: { winner, reason: 'resign', margin: null, text: `${winner === BLACK ? 'B' : 'W'}+R`, loser: color },
    });
  }

  // ---------- scoring ----------
  function setDead(state, points) {
    const set = new Set();
    for (const p of points) if (state.board[p]) set.add(p);
    return deepFreeze({ ...state, dead: [...set].sort((a, b) => a - b) });
  }

  /** Toggle the whole chain at p between dead and alive. */
  function toggleDead(state, p) {
    if (state.phase !== 'scoring' || !state.board[p]) return state;
    const g = groupAt(state.board, state.size, p);
    const dead = new Set(state.dead);
    const allDead = g.stones.every((s) => dead.has(s));
    for (const s of g.stones) (allDead ? dead.delete(s) : dead.add(s));
    return setDead(state, [...dead]);
  }

  /**
   * Score the position. Dead stones are taken off; every empty region (including the points where dead stones
   * stood) that touches only one colour belongs to that colour, everything else is neutral.
   * owner[p]: 1 or 2 when the point counts for that colour, 0 when it counts for nobody.
   * kind[p]: 'stone' | 'dead' | 'territory' | 'neutral'.
   */
  function score(state, deadList = state.dead) {
    const { size } = state;
    const nb = neighbors(size);
    const dead = new Set(deadList);
    const board = state.board.map((c, p) => (dead.has(p) ? EMPTY : c));
    const n = board.length;
    const owner = new Array(n).fill(0);
    const kind = new Array(n).fill('neutral');
    const seen = new Uint8Array(n);
    const tally = { 1: { stones: 0, territory: 0, prisoners: 0, dead: 0, komi: 0, total: 0 }, 2: { stones: 0, territory: 0, prisoners: 0, dead: 0, komi: 0, total: 0 } };
    for (let p = 0; p < n; p++) {
      if (board[p]) { owner[p] = board[p]; kind[p] = 'stone'; tally[board[p]].stones++; continue; }
      if (seen[p]) continue;
      const region = [p];
      seen[p] = 1;
      let borders = 0;
      for (let i = 0; i < region.length; i++) {
        for (const q of nb[region[i]]) {
          if (board[q]) borders |= board[q];
          else if (!seen[q]) { seen[q] = 1; region.push(q); }
        }
      }
      const who = borders === 1 || borders === 2 ? borders : 0;
      for (const r of region) {
        owner[r] = who;
        kind[r] = dead.has(r) ? 'dead' : who ? 'territory' : 'neutral';
        if (who) tally[who].territory++;
      }
    }
    for (const p of dead) if (state.board[p]) tally[other(state.board[p])].dead++;
    tally[WHITE].komi = state.komi;
    const area = state.scoring !== 'territory';
    for (const c of [BLACK, WHITE]) {
      const t = tally[c];
      t.prisoners = state.captures[c];
      t.total = area ? t.stones + t.territory + t.komi : t.territory + t.prisoners + t.dead + t.komi;
    }
    const margin = tally[BLACK].total - tally[WHITE].total;
    const winner = margin > 0 ? BLACK : margin < 0 ? WHITE : 0;
    const text = winner ? `${winner === BLACK ? 'B' : 'W'}+${fmt(Math.abs(margin))}` : 'Draw';
    return { black: tally[BLACK], white: tally[WHITE], margin, winner, text, owner, kind, scoring: area ? 'area' : 'territory' };
  }
  const fmt = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

  /** Accept the marked dead stones and end the game with a score. */
  function finish(state) {
    if (state.phase !== 'scoring') return state;
    const s = score(state);
    return deepFreeze({
      ...state,
      phase: 'over',
      result: { winner: s.winner, reason: 'score', margin: Math.abs(s.margin), text: s.text, black: s.black, white: s.white, scoring: s.scoring },
    });
  }

  /** Rebuild the position after the first `count` moves of a move list, starting from `initial`. */
  function replay(initial, moves, count = moves.length) {
    let s = initial;
    for (let i = 0; i < count && i < moves.length; i++) {
      if (s.phase === 'scoring') s = resume(s);
      const m = moves[i];
      s = m.point === null ? pass(s) : play(s, m.point);
    }
    return s;
  }

  // ---------- SGF ----------
  function sgfText(s) { return String(s).replace(/\\/g, '\\\\').replace(/]/g, '\\]'); }

  function toSGF(state, meta = {}) {
    const { size } = state;
    const props = [
      'GM[1]', 'FF[4]', 'CA[UTF-8]', `AP[${sgfText(meta.app || 'Phygineer Go:1')}]`,
      `SZ[${size}]`, `KM[${state.komi}]`, `RU[${state.scoring === 'territory' ? 'Japanese' : 'Chinese'}]`,
    ];
    if (state.handicap) props.push(`HA[${state.handicap}]`);
    if (meta.black) props.push(`PB[${sgfText(meta.black)}]`);
    if (meta.white) props.push(`PW[${sgfText(meta.white)}]`);
    if (meta.date) props.push(`DT[${sgfText(meta.date)}]`);
    if (state.result) props.push(`RE[${state.result.text === 'Draw' ? '0' : state.result.text}]`);
    if (state.handicapStones.length) {
      props.push(`AB${state.handicapStones.map((p) => `[${sgfCoord(size, p)}]`).join('')}`);
      props.push('PL[W]');
    }
    const moves = state.moves.map((m) => `;${m.color === BLACK ? 'B' : 'W'}[${m.point === null ? '' : sgfCoord(size, m.point)}]`).join('');
    return `(;${props.join('')}${moves})\n`;
  }

  const Rules = {
    EMPTY, BLACK, WHITE, SIZES, LETTERS, NAME, MESSAGES,
    other, maxHandicap, defaultKomi, neighbors, coord, parseCoord, sgfCoord, starPoints, handicapPoints,
    groupAt, chains, positionKey, createState, fromDiagram, check, isLegal, legalMoves, play, pass, resume, resign,
    setDead, toggleDead, score, finish, replay, toSGF, RuleError,
  };
  if (typeof window !== 'undefined') window.Rules = Rules;
  if (typeof module !== 'undefined') module.exports = Rules;
})();
