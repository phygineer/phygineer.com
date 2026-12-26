/* Chess rules: positions, legal moves, notation and game results. Pure logic: no DOM, no timers.
   Squares are numbered 0..63 from a8 (0) to h1 (63), row by row. Pieces are FEN letters
   (white upper case, black lower case) and an empty square is ''.
   The whole module is one factory function so the computer player can rebuild it inside a Worker. */
(function () {
'use strict';

function RulesFactory() {
  const FILES = 'abcdefgh';
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const NORMAL = 0, DOUBLE = 1, EP = 2, CASTLE_K = 3, CASTLE_Q = 4;
  const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
  const COLOR_NAME = { w: 'White', b: 'Black' };

  const sqName = (s) => FILES[s & 7] + (8 - (s >> 3));
  const sqIndex = (n) => (/^[a-h][1-8]$/.test(n) ? (8 - Number(n[1])) * 8 + FILES.indexOf(n[0]) : -1);
  const colorOf = (p) => (p ? (p < 'a' ? 'w' : 'b') : null);
  const other = (c) => (c === 'w' ? 'b' : 'w');
  const isLight = (s) => ((s >> 3) + (s & 7)) % 2 === 0;

  // ---------- precomputed attack tables ----------
  const DIRS = [[-1, 0], [1, 0], [0, 1], [0, -1], [-1, 1], [-1, -1], [1, 1], [1, -1]]; // 0-3 straight, 4-7 diagonal
  const KNIGHT_STEPS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  const KNIGHT = [], KING = [], RAYS = [];
  for (let s = 0; s < 64; s++) {
    const r = s >> 3, c = s & 7;
    const on = (rr, cc) => rr >= 0 && rr < 8 && cc >= 0 && cc < 8;
    KNIGHT[s] = KNIGHT_STEPS.filter(([dr, dc]) => on(r + dr, c + dc)).map(([dr, dc]) => (r + dr) * 8 + c + dc);
    KING[s] = DIRS.filter(([dr, dc]) => on(r + dr, c + dc)).map(([dr, dc]) => (r + dr) * 8 + c + dc);
    RAYS[s] = DIRS.map(([dr, dc]) => {
      const ray = [];
      for (let k = 1; on(r + dr * k, c + dc * k); k++) ray.push((r + dr * k) * 8 + c + dc * k);
      return ray;
    });
  }
  // castling rights: 1 = K, 2 = Q, 4 = k, 8 = q. Moving from or to a square keeps only these rights.
  const KEEP = new Array(64).fill(15);
  KEEP[60] = 15 & ~3; KEEP[63] = 15 & ~1; KEEP[56] = 15 & ~2;
  KEEP[4] = 15 & ~12; KEEP[7] = 15 & ~4; KEEP[0] = 15 & ~8;

  // ---------- Zobrist hashing (two 32-bit halves), from a fixed seed ----------
  const PIECES = 'PNBRQKpnbrqk';
  const PIDX = {};
  for (let i = 0; i < 12; i++) PIDX[PIECES[i]] = i;
  let seed = 0x9e3779b9;
  const rand32 = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) | 0;
  };
  const ZP = new Int32Array(12 * 64 * 2);
  for (let i = 0; i < ZP.length; i++) ZP[i] = rand32();
  const ZC = new Int32Array(16 * 2);
  for (let i = 0; i < ZC.length; i++) ZC[i] = rand32();
  const ZE = new Int32Array(8 * 2);
  for (let i = 0; i < ZE.length; i++) ZE[i] = rand32();
  const ZS = [rand32(), rand32()];

  function computeHash(pos) {
    let lo = 0, hi = 0;
    for (let s = 0; s < 64; s++) {
      const p = pos.board[s];
      if (p) { const k = (PIDX[p] * 64 + s) * 2; lo ^= ZP[k]; hi ^= ZP[k + 1]; }
    }
    lo ^= ZC[pos.castling * 2]; hi ^= ZC[pos.castling * 2 + 1];
    if (pos.ep >= 0) { lo ^= ZE[(pos.ep & 7) * 2]; hi ^= ZE[(pos.ep & 7) * 2 + 1]; }
    if (pos.turn === 'b') { lo ^= ZS[0]; hi ^= ZS[1]; }
    pos.hashLo = lo; pos.hashHi = hi;
    return pos;
  }

  // ---------- FEN ----------
  function parseFEN(fen) {
    if (typeof fen !== 'string') throw new Error('A FEN must be text.');
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4) throw new Error('A FEN needs at least four fields: pieces, side to move, castling and en passant.');
    const rows = parts[0].split('/');
    if (rows.length !== 8) throw new Error('The board part of a FEN needs 8 ranks separated by "/".');
    const board = new Array(64).fill('');
    const kings = { w: -1, b: -1 };
    rows.forEach((row, r) => {
      let c = 0;
      for (const ch of row) {
        if (/[1-8]/.test(ch)) c += Number(ch);
        else if (/[pnbrqkPNBRQK]/.test(ch)) {
          if (c > 7) throw new Error(`Rank ${8 - r} has more than 8 squares.`);
          board[r * 8 + c] = ch;
          if (ch === 'K' || ch === 'k') {
            const col = ch === 'K' ? 'w' : 'b';
            if (kings[col] >= 0) throw new Error(`${COLOR_NAME[col]} has more than one king.`);
            kings[col] = r * 8 + c;
          }
          if ((ch === 'p' || ch === 'P') && (r === 0 || r === 7)) throw new Error('Pawns cannot stand on the first or last rank.');
          c++;
        } else throw new Error(`Unknown piece letter "${ch}".`);
      }
      if (c !== 8) throw new Error(`Rank ${8 - r} must cover exactly 8 squares.`);
    });
    if (kings.w < 0 || kings.b < 0) throw new Error('Each side needs exactly one king.');
    if (parts[1] !== 'w' && parts[1] !== 'b') throw new Error('The side to move must be "w" or "b".');
    if (!/^(-|[KQkq]{1,4})$/.test(parts[2])) throw new Error('Castling must be "-" or letters from KQkq.');
    let castling = 0;
    if (parts[2].includes('K') && board[60] === 'K' && board[63] === 'R') castling |= 1;
    if (parts[2].includes('Q') && board[60] === 'K' && board[56] === 'R') castling |= 2;
    if (parts[2].includes('k') && board[4] === 'k' && board[7] === 'r') castling |= 4;
    if (parts[2].includes('q') && board[4] === 'k' && board[0] === 'r') castling |= 8;
    let ep = -1;
    if (parts[3] !== '-') {
      const s = sqIndex(parts[3]);
      if (s < 0) throw new Error('The en passant square is not a square.');
      // keep it only when it matches a pawn that has just made a double step
      const ok = parts[1] === 'w' ? (s >> 3) === 2 && board[s + 8] === 'p' && !board[s] && !board[s - 8]
        : (s >> 3) === 5 && board[s - 8] === 'P' && !board[s] && !board[s + 8];
      if (ok) ep = s;
    }
    const halfmove = parts[4] === undefined ? 0 : Number(parts[4]);
    const fullmove = parts[5] === undefined ? 1 : Number(parts[5]);
    if (!Number.isInteger(halfmove) || halfmove < 0) throw new Error('The halfmove clock must be a whole number.');
    if (!Number.isInteger(fullmove) || fullmove < 1) throw new Error('The move number must be 1 or more.');
    const pos = { board, turn: parts[1], castling, ep, halfmove, fullmove, kings, hashLo: 0, hashHi: 0 };
    if (attacked(pos, kings[other(pos.turn)], pos.turn)) throw new Error(`The side not to move (${COLOR_NAME[other(pos.turn)]}) is in check, which cannot happen.`);
    return computeHash(pos);
  }

  function placement(pos) {
    let out = '';
    for (let r = 0; r < 8; r++) {
      let empty = 0;
      for (let c = 0; c < 8; c++) {
        const p = pos.board[r * 8 + c];
        if (!p) empty++;
        else { if (empty) out += empty; empty = 0; out += p; }
      }
      if (empty) out += empty;
      if (r < 7) out += '/';
    }
    return out;
  }
  const castleText = (c) => (c & 1 ? 'K' : '') + (c & 2 ? 'Q' : '') + (c & 4 ? 'k' : '') + (c & 8 ? 'q' : '') || '-';

  /** The en passant square is written only when a legal en passant capture exists. */
  function toFEN(pos) {
    const ep = epCapturePossible(pos) ? sqName(pos.ep) : '-';
    return `${placement(pos)} ${pos.turn} ${castleText(pos.castling)} ${ep} ${pos.halfmove} ${pos.fullmove}`;
  }
  /** Identity of a position for repetition: placement, side, castling rights, real en passant chances. */
  function positionKey(pos) {
    return toFEN(pos).split(' ').slice(0, 4).join(' ');
  }

  function clone(pos) {
    return { board: pos.board.slice(), turn: pos.turn, castling: pos.castling, ep: pos.ep, halfmove: pos.halfmove, fullmove: pos.fullmove, kings: { w: pos.kings.w, b: pos.kings.b }, hashLo: pos.hashLo, hashHi: pos.hashHi };
  }

  // ---------- attacks ----------
  /** Is square `sq` attacked by side `by`? */
  function attacked(pos, sq, by) {
    const b = pos.board, r = sq >> 3, c = sq & 7;
    if (by === 'w') {
      if (r < 7) { if (c > 0 && b[sq + 7] === 'P') return true; if (c < 7 && b[sq + 9] === 'P') return true; }
    } else if (r > 0) { if (c > 0 && b[sq - 9] === 'p') return true; if (c < 7 && b[sq - 7] === 'p') return true; }
    const w = by === 'w';
    const N = w ? 'N' : 'n', K = w ? 'K' : 'k', Q = w ? 'Q' : 'q', R = w ? 'R' : 'r', B = w ? 'B' : 'b';
    const kn = KNIGHT[sq];
    for (let i = 0; i < kn.length; i++) if (b[kn[i]] === N) return true;
    const kg = KING[sq];
    for (let i = 0; i < kg.length; i++) if (b[kg[i]] === K) return true;
    const rays = RAYS[sq];
    for (let d = 0; d < 8; d++) {
      const ray = rays[d];
      const straight = d < 4;
      for (let i = 0; i < ray.length; i++) {
        const p = b[ray[i]];
        if (p) {
          if (p === Q || (straight ? p === R : p === B)) return true;
          break;
        }
      }
    }
    return false;
  }
  const inCheck = (pos) => attacked(pos, pos.kings[pos.turn], other(pos.turn));

  // ---------- move generation ----------
  const mv = (from, to, piece, captured, promo, flag) => ({ from, to, piece, captured, promo, flag });

  /** Moves that follow piece movement but may leave the own king in check. `tactical` keeps captures and promotions. */
  function pseudoMoves(pos, out = [], tactical = false) {
    const b = pos.board, w = pos.turn === 'w';
    for (let s = 0; s < 64; s++) {
      const p = b[s];
      if (!p || (p < 'a') !== w) continue;
      const t = w ? p.toLowerCase() : p;
      if (t === 'p') {
        const dir = w ? -8 : 8, r = s >> 3, c = s & 7;
        const one = s + dir, promoRow = w ? 0 : 7;
        const promotes = (one >> 3) === promoRow;
        if (!b[one]) {
          if (promotes) for (const q of 'qrbn') out.push(mv(s, one, p, '', q, NORMAL));
          else if (!tactical) {
            out.push(mv(s, one, p, '', '', NORMAL));
            if (r === (w ? 6 : 1) && !b[one + dir]) out.push(mv(s, one + dir, p, '', '', DOUBLE));
          }
        }
        for (let dc = -1; dc <= 1; dc += 2) {
          if (c + dc < 0 || c + dc > 7) continue;
          const to = one + dc, q = b[to];
          if (q && (q < 'a') !== w) {
            if (promotes) for (const pr of 'qrbn') out.push(mv(s, to, p, q, pr, NORMAL));
            else out.push(mv(s, to, p, q, '', NORMAL));
          } else if (to === pos.ep && !q) out.push(mv(s, to, p, w ? 'p' : 'P', '', EP));
        }
      } else if (t === 'n' || t === 'k') {
        const list = t === 'n' ? KNIGHT[s] : KING[s];
        for (let i = 0; i < list.length; i++) {
          const to = list[i], q = b[to];
          if (!q) { if (!tactical) out.push(mv(s, to, p, '', '', NORMAL)); } else if ((q < 'a') !== w) out.push(mv(s, to, p, q, '', NORMAL));
        }
        if (t === 'k' && !tactical) castleMoves(pos, s, out);
      } else {
        const d0 = t === 'b' ? 4 : 0, d1 = t === 'r' ? 4 : 8;
        for (let d = d0; d < d1; d++) {
          const ray = RAYS[s][d];
          for (let i = 0; i < ray.length; i++) {
            const to = ray[i], q = b[to];
            if (!q) { if (!tactical) out.push(mv(s, to, p, '', '', NORMAL)); } else {
              if ((q < 'a') !== w) out.push(mv(s, to, p, q, '', NORMAL));
              break;
            }
          }
        }
      }
    }
    return out;
  }

  /** Castling: right kept, rook in its corner, squares between empty, king not in check and not passing an attacked square.
      Whether the king lands in check is left to the legality test, like any other move. */
  function castleMoves(pos, s, out) {
    const b = pos.board;
    if (pos.turn === 'w' && s === 60) {
      if (pos.castling & 1 && b[63] === 'R' && !b[61] && !b[62] && !attacked(pos, 60, 'b') && !attacked(pos, 61, 'b')) out.push(mv(60, 62, 'K', '', '', CASTLE_K));
      if (pos.castling & 2 && b[56] === 'R' && !b[57] && !b[58] && !b[59] && !attacked(pos, 60, 'b') && !attacked(pos, 59, 'b')) out.push(mv(60, 58, 'K', '', '', CASTLE_Q));
    } else if (pos.turn === 'b' && s === 4) {
      if (pos.castling & 4 && b[7] === 'r' && !b[5] && !b[6] && !attacked(pos, 4, 'w') && !attacked(pos, 5, 'w')) out.push(mv(4, 6, 'k', '', '', CASTLE_K));
      if (pos.castling & 8 && b[0] === 'r' && !b[1] && !b[2] && !b[3] && !attacked(pos, 4, 'w') && !attacked(pos, 3, 'w')) out.push(mv(4, 2, 'k', '', '', CASTLE_Q));
    }
  }

  const ROOK_HOP = { 62: [63, 61], 58: [56, 59], 6: [7, 5], 2: [0, 3] };
  const zp = (p, s) => (PIDX[p] * 64 + s) * 2;

  /** Play a move on `pos` in place. Returns what unmake needs. */
  function make(pos, m) {
    const b = pos.board, w = pos.turn === 'w';
    const undo = { castling: pos.castling, ep: pos.ep, halfmove: pos.halfmove, fullmove: pos.fullmove, hashLo: pos.hashLo, hashHi: pos.hashHi };
    let lo = pos.hashLo, hi = pos.hashHi, k;
    k = zp(m.piece, m.from); lo ^= ZP[k]; hi ^= ZP[k + 1];
    if (m.flag === EP) {
      const cs = m.to + (w ? 8 : -8);
      k = zp(m.captured, cs); lo ^= ZP[k]; hi ^= ZP[k + 1];
      b[cs] = '';
    } else if (m.captured) { k = zp(m.captured, m.to); lo ^= ZP[k]; hi ^= ZP[k + 1]; }
    b[m.from] = '';
    const placed = m.promo ? (w ? m.promo.toUpperCase() : m.promo) : m.piece;
    b[m.to] = placed;
    k = zp(placed, m.to); lo ^= ZP[k]; hi ^= ZP[k + 1];
    if (m.flag === CASTLE_K || m.flag === CASTLE_Q) {
      const [rf, rt] = ROOK_HOP[m.to], rook = w ? 'R' : 'r';
      b[rf] = ''; b[rt] = rook;
      k = zp(rook, rf); lo ^= ZP[k]; hi ^= ZP[k + 1];
      k = zp(rook, rt); lo ^= ZP[k]; hi ^= ZP[k + 1];
    }
    if (m.piece === 'K' || m.piece === 'k') pos.kings[pos.turn] = m.to;
    const nc = pos.castling & KEEP[m.from] & KEEP[m.to];
    if (nc !== pos.castling) {
      lo ^= ZC[pos.castling * 2] ^ ZC[nc * 2]; hi ^= ZC[pos.castling * 2 + 1] ^ ZC[nc * 2 + 1];
      pos.castling = nc;
    }
    if (pos.ep >= 0) { lo ^= ZE[(pos.ep & 7) * 2]; hi ^= ZE[(pos.ep & 7) * 2 + 1]; }
    pos.ep = m.flag === DOUBLE ? (m.from + m.to) >> 1 : -1;
    if (pos.ep >= 0) { lo ^= ZE[(pos.ep & 7) * 2]; hi ^= ZE[(pos.ep & 7) * 2 + 1]; }
    pos.halfmove = m.captured || m.piece === 'P' || m.piece === 'p' ? 0 : pos.halfmove + 1;
    if (!w) pos.fullmove++;
    pos.turn = w ? 'b' : 'w';
    lo ^= ZS[0]; hi ^= ZS[1];
    pos.hashLo = lo; pos.hashHi = hi;
    return undo;
  }

  function unmake(pos, m, undo) {
    const b = pos.board;
    pos.turn = pos.turn === 'w' ? 'b' : 'w';
    const w = pos.turn === 'w';
    b[m.from] = m.piece;
    if (m.flag === EP) { b[m.to] = ''; b[m.to + (w ? 8 : -8)] = m.captured; } else b[m.to] = m.captured || '';
    if (m.flag === CASTLE_K || m.flag === CASTLE_Q) {
      const [rf, rt] = ROOK_HOP[m.to];
      b[rt] = ''; b[rf] = w ? 'R' : 'r';
    }
    if (m.piece === 'K' || m.piece === 'k') pos.kings[pos.turn] = m.from;
    pos.castling = undo.castling; pos.ep = undo.ep; pos.halfmove = undo.halfmove; pos.fullmove = undo.fullmove;
    pos.hashLo = undo.hashLo; pos.hashHi = undo.hashHi;
  }

  /** Pass the turn (used by the computer's null-move search). */
  function makeNull(pos) {
    const undo = { ep: pos.ep, hashLo: pos.hashLo, hashHi: pos.hashHi, halfmove: pos.halfmove };
    if (pos.ep >= 0) { pos.hashLo ^= ZE[(pos.ep & 7) * 2]; pos.hashHi ^= ZE[(pos.ep & 7) * 2 + 1]; }
    pos.ep = -1;
    pos.hashLo ^= ZS[0]; pos.hashHi ^= ZS[1];
    pos.turn = other(pos.turn);
    pos.halfmove = 0; // a passed turn breaks any repetition chain
    return undo;
  }
  function unmakeNull(pos, undo) {
    pos.turn = other(pos.turn);
    pos.ep = undo.ep; pos.hashLo = undo.hashLo; pos.hashHi = undo.hashHi; pos.halfmove = undo.halfmove;
  }

  /** All legal moves for the side to move. */
  function legalMoves(pos) {
    const us = pos.turn, them = other(us), out = [];
    for (const m of pseudoMoves(pos)) {
      const u = make(pos, m);
      if (!attacked(pos, pos.kings[us], them)) out.push(m);
      unmake(pos, m, u);
    }
    return out;
  }
  function hasLegalMove(pos) {
    const us = pos.turn, them = other(us);
    for (const m of pseudoMoves(pos)) {
      const u = make(pos, m);
      const ok = !attacked(pos, pos.kings[us], them);
      unmake(pos, m, u);
      if (ok) return true;
    }
    return false;
  }
  function epCapturePossible(pos) {
    if (pos.ep < 0) return false;
    return legalMoves(pos).some((m) => m.flag === EP);
  }

  function perft(pos, depth) {
    if (depth === 0) return 1;
    const us = pos.turn, them = other(us);
    let n = 0;
    for (const m of pseudoMoves(pos)) {
      const u = make(pos, m);
      if (!attacked(pos, pos.kings[us], them)) n += depth === 1 ? 1 : perft(pos, depth - 1);
      unmake(pos, m, u);
    }
    return n;
  }

  /** A new position with the move played (the original is untouched). */
  function applyMove(pos, m) {
    const next = clone(pos);
    make(next, m);
    return next;
  }

  // ---------- notation ----------
  const uci = (m) => sqName(m.from) + sqName(m.to) + (m.promo || '');

  /** Standard algebraic notation, with disambiguation and + or #. */
  function san(pos, m, legal) {
    let s;
    if (m.flag === CASTLE_K) s = 'O-O';
    else if (m.flag === CASTLE_Q) s = 'O-O-O';
    else {
      const t = m.piece.toLowerCase();
      if (t === 'p') {
        s = (m.captured ? FILES[m.from & 7] + 'x' : '') + sqName(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
      } else {
        s = t.toUpperCase();
        const rivals = (legal || legalMoves(pos)).filter((o) => o.piece === m.piece && o.to === m.to && o.from !== m.from);
        if (rivals.length) {
          const sameFile = rivals.some((o) => (o.from & 7) === (m.from & 7));
          const sameRank = rivals.some((o) => o.from >> 3 === m.from >> 3);
          if (!sameFile) s += FILES[m.from & 7];
          else if (!sameRank) s += 8 - (m.from >> 3);
          else s += sqName(m.from);
        }
        s += (m.captured ? 'x' : '') + sqName(m.to);
      }
    }
    const u = make(pos, m);
    if (inCheck(pos)) s += hasLegalMove(pos) ? '+' : '#';
    unmake(pos, m, u);
    return s;
  }

  /** Find a legal move from SAN ("Nf3", "exd5", "e8=Q+", "O-O"), UCI ("g1f3", "e7e8q") or {from, to, promo}. */
  function findMove(pos, input, legal = legalMoves(pos)) {
    if (input && typeof input === 'object') {
      const from = typeof input.from === 'string' ? sqIndex(input.from) : input.from;
      const to = typeof input.to === 'string' ? sqIndex(input.to) : input.to;
      const promo = (input.promo || '').toLowerCase();
      return legal.find((m) => m.from === from && m.to === to && (m.promo || '') === (m.promo ? promo || 'q' : '')) || null;
    }
    const text = String(input).trim().replace(/[+#!?]+$/, '').replace(/0/g, 'O');
    const u = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/i.exec(text);
    if (u) return findMove(pos, { from: u[1].toLowerCase(), to: u[2].toLowerCase(), promo: u[3] }, legal);
    return legal.find((m) => san(pos, m, legal).replace(/[+#]$/, '') === text) || null;
  }

  // ---------- material ----------
  function insufficient(pos, color) {
    const b = pos.board;
    let own = 0, knights = 0, bishops = 0, heavy = false, otherMinor = false, anyPawn = false, anyKnight = false;
    let lightB = false, darkB = false;
    for (let s = 0; s < 64; s++) {
      const p = b[s];
      if (!p) continue;
      const t = p.toLowerCase(), c = colorOf(p);
      if (t === 'p') anyPawn = true;
      if (t === 'n') anyKnight = true;
      if (t === 'b') { if (isLight(s)) lightB = true; else darkB = true; }
      if (c === color) {
        if (t !== 'k') own++;
        if (t === 'p' || t === 'r' || t === 'q') heavy = true;
        if (t === 'n') knights++;
        if (t === 'b') bishops++;
      } else if (t !== 'k' && t !== 'q') otherMinor = true;
    }
    if (heavy) return false;
    if (knights) return own <= 1 && !otherMinor;
    if (bishops) return !(lightB && darkB) && !anyPawn && !anyKnight;
    return true;
  }
  /** Could `color` ever checkmate, with any sequence of legal moves? */
  const canMate = (pos, color) => !insufficient(pos, color);
  const deadPosition = (pos) => insufficient(pos, 'w') && insufficient(pos, 'b');

  function material(pos) {
    const m = { w: 0, b: 0 };
    for (const p of pos.board) if (p) m[colorOf(p)] += VALUE[p.toLowerCase()];
    return m;
  }

  // ---------- game: positions with history ----------
  function newGame(fen = START_FEN) {
    const pos = parseFEN(fen);
    return { startFen: toFEN(pos), positions: [pos], moves: [], keys: [positionKey(pos)] };
  }
  const current = (game) => game.positions[game.positions.length - 1];

  function play(game, input) {
    const pos = current(game);
    const legal = legalMoves(pos);
    const m = findMove(pos, input, legal);
    if (!m) throw new Error(`Illegal move: ${typeof input === 'object' ? JSON.stringify(input) : input}`);
    const record = Object.assign({}, m, { san: san(pos, m, legal), uci: uci(m), color: pos.turn });
    const next = applyMove(pos, m);
    return { startFen: game.startFen, positions: game.positions.concat([next]), moves: game.moves.concat([record]), keys: game.keys.concat([positionKey(next)]) };
  }
  function undo(game, plies = 1) {
    const n = Math.max(0, game.moves.length - plies);
    return { startFen: game.startFen, positions: game.positions.slice(0, n + 1), moves: game.moves.slice(0, n), keys: game.keys.slice(0, n + 1) };
  }
  const repetitions = (game) => {
    const k = game.keys[game.keys.length - 1];
    return game.keys.filter((x) => x === k).length;
  };

  /** Where the game stands: automatic results first, then draws the side to move may claim. */
  function status(game) {
    const pos = current(game);
    const turn = pos.turn, check = inCheck(pos);
    const any = hasLegalMove(pos);
    const base = { over: false, result: null, winner: null, reason: '', check, turn, claim: null };
    if (!any) {
      if (check) return Object.assign(base, { over: true, result: turn === 'w' ? '0-1' : '1-0', winner: other(turn), reason: 'checkmate' });
      return Object.assign(base, { over: true, result: '1/2-1/2', reason: 'stalemate' });
    }
    if (deadPosition(pos)) return Object.assign(base, { over: true, result: '1/2-1/2', reason: 'insufficient material' });
    const reps = repetitions(game);
    if (reps >= 5) return Object.assign(base, { over: true, result: '1/2-1/2', reason: 'fivefold repetition' });
    if (pos.halfmove >= 150) return Object.assign(base, { over: true, result: '1/2-1/2', reason: 'seventy-five-move rule' });
    if (reps >= 3) base.claim = 'threefold repetition';
    else if (pos.halfmove >= 100) base.claim = 'fifty-move rule';
    base.repetitions = reps;
    return base;
  }

  /** The result when a clock runs out for `color`. */
  function flagResult(game, color) {
    const pos = current(game);
    const opp = other(color);
    if (!canMate(pos, opp)) return { over: true, result: '1/2-1/2', winner: null, reason: `${COLOR_NAME[color]} ran out of time, but ${COLOR_NAME[opp]} cannot checkmate` };
    return { over: true, result: opp === 'w' ? '1-0' : '0-1', winner: opp, reason: 'time' };
  }

  // ---------- PGN ----------
  function pgnMoves(game) {
    const start = game.positions[0];
    let num = start.fullmove, turn = start.turn;
    const out = [];
    game.moves.forEach((m, i) => {
      if (turn === 'w') out.push(`${num}.`);
      else if (i === 0) out.push(`${num}...`);
      out.push(m.san);
      if (turn === 'b') num++;
      turn = other(turn);
    });
    return out;
  }
  function toPGN(game, tags = {}) {
    const result = tags.Result || '*';
    const head = Object.assign({ Event: 'Casual game', Site: 'Board game simulator', Date: '????.??.??', Round: '-', White: 'White', Black: 'Black', Result: result }, tags);
    if (game.startFen !== START_FEN) { head.SetUp = '1'; head.FEN = game.startFen; }
    const esc = (v) => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const lines = Object.entries(head).map(([k, v]) => `[${k} "${esc(v)}"]`);
    const tokens = pgnMoves(game).concat([result]);
    const text = [];
    let line = '';
    for (const t of tokens) {
      if (line && line.length + 1 + t.length > 79) { text.push(line); line = t; } else line = line ? `${line} ${t}` : t;
    }
    if (line) text.push(line);
    return `${lines.join('\n')}\n\n${text.join('\n')}\n`;
  }

  // ---------- explaining a refused move ----------
  /** A plain sentence saying why from -> to is not allowed, or '' if it is legal. */
  function explainIllegal(pos, from, to) {
    const p = pos.board[from];
    const side = COLOR_NAME[pos.turn];
    if (!p) return 'There is no piece on that square.';
    if (colorOf(p) !== pos.turn) return `It is ${side}'s turn.`;
    const t = p.toLowerCase(), name = NAMES[t];
    const legal = legalMoves(pos);
    if (legal.some((m) => m.from === from && m.to === to)) return '';
    const target = pos.board[to];
    if (target && colorOf(target) === pos.turn) return 'You cannot capture your own piece.';
    const check = inCheck(pos), opp = other(pos.turn);
    // castling attempts
    if (t === 'k' && from === (pos.turn === 'w' ? 60 : 4) && Math.abs(to - from) === 2) {
      const kingSide = to > from;
      const right = pos.turn === 'w' ? (kingSide ? 1 : 2) : (kingSide ? 4 : 8);
      if (!(pos.castling & right)) return 'Castling on that side is no longer allowed: the king or that rook has already moved.';
      const between = kingSide ? [from + 1, from + 2] : [from - 1, from - 2, from - 3];
      if (between.some((s) => pos.board[s])) return 'To castle, every square between the king and the rook must be empty.';
      if (check) return 'You cannot castle while your king is in check.';
      if (attacked(pos, kingSide ? from + 1 : from - 1, opp)) return 'You cannot castle through a square the opponent attacks.';
      return 'You cannot castle into check.';
    }
    const pseudo = pseudoMoves(pos).find((m) => m.from === from && m.to === to);
    if (pseudo) {
      if (t === 'k') return 'Your king cannot move onto a square the opponent attacks.';
      if (check) return 'Your king is in check. This move does not get it out of check.';
      return `That ${name} is pinned: moving it would leave your king in check.`;
    }
    if (check && !legal.some((m) => m.from === from)) return `Your king is in check, and this ${name} cannot help. Move the king, block or capture the attacker.`;
    const how = {
      p: 'Pawns move straight forward one square (two from their first square) and capture one square diagonally forward.',
      n: 'Knights jump in an L shape: two squares one way, then one square to the side.',
      b: 'Bishops move any distance diagonally, but cannot jump over pieces.',
      r: 'Rooks move any distance in a straight line along a rank or file, but cannot jump over pieces.',
      q: 'The queen moves any distance in a straight line or diagonally, but cannot jump over pieces.',
      k: 'The king moves one square in any direction.',
    };
    return how[t];
  }

  const Rules = {
    START_FEN, FILES, VALUE, NAMES, COLOR_NAME, NORMAL, DOUBLE, EP, CASTLE_K, CASTLE_Q, KNIGHT, KING, RAYS, PIDX,
    sqName, sqIndex, colorOf, other, isLight,
    parseFEN, toFEN, positionKey, clone, computeHash,
    attacked, inCheck, pseudoMoves, legalMoves, hasLegalMove, make, unmake, makeNull, unmakeNull, applyMove, perft,
    san, uci, findMove, insufficient, canMate, deadPosition, material,
    newGame, current, play, undo, repetitions, status, flagResult, pgnMoves, toPGN, explainIllegal,
    validateFEN(fen) { try { parseFEN(fen); return { ok: true, error: '' }; } catch (e) { return { ok: false, error: e.message }; } },
  };
  return Rules;
}

const Rules = RulesFactory();
Rules.factorySource = `(${RulesFactory.toString()})`;
if (typeof window !== 'undefined') window.Rules = Rules;
if (typeof module !== 'undefined') module.exports = Rules;
})();
