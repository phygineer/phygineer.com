/* The computer player: iterative-deepening alpha-beta (principal variation search) with a transposition
   table, move ordering (hash move, captures by value, killers, history), quiescence search, null-move
   pruning and a tapered evaluation (material + piece-square tables + pawn structure + mobility).
   The search is written as generators so the page can run it in small time slices when Workers are not
   available; fastSource() strips the generator syntax for the Worker, where it runs straight through.
   Randomness comes only from the seed passed in. */
(function () {
'use strict';

function AIFactory(Rules) {
  const { make, unmake, pseudoMoves, attacked, makeNull, unmakeNull } = Rules;
  const TYPE = { p: 0, n: 1, b: 2, r: 3, q: 4, k: 5 };
  const MGV = [82, 337, 365, 477, 1025, 0];
  const EGV = [94, 281, 297, 512, 936, 0];
  const PHASE = [0, 1, 1, 2, 4, 0];
  const ORDER_VAL = [100, 320, 330, 500, 900, 2000];
  const MATE = 30000, INF = 32000, MATE_SOON = MATE - 500;

  // ---------- piece-square tables, built from simple shapes (white's view, index 0 = a8) ----------
  const PST_MG = [[], [], [], [], [], []], PST_EG = [[], [], [], [], [], []];
  for (let s = 0; s < 64; s++) {
    const r = s >> 3, c = s & 7, rank = 8 - r;
    const md = Math.abs(c - 3.5) + Math.abs(r - 3.5); // 1 (centre) .. 7 (corner)
    const centreFile = c === 3 || c === 4, edgeFile = c === 0 || c === 7;
    PST_MG[0][s] = [0, 0, -2, 4, 12, 22, 45, 80, 0][rank] + (centreFile ? [0, 0, -14, 6, 22, 18, 8, 0, 0][rank] : 0) - (edgeFile ? 4 : 0);
    PST_EG[0][s] = [0, 0, 4, 8, 18, 34, 60, 100, 0][rank];
    PST_MG[1][s] = 30 - 8 * md - (rank === 1 ? 8 : 0);
    PST_EG[1][s] = 20 - 7 * md;
    PST_MG[2][s] = 14 - 4 * md + (r === c || r + c === 7 ? 8 : 0) - (rank === 1 ? 6 : 0);
    PST_EG[2][s] = 10 - 3 * md;
    PST_MG[3][s] = (rank === 7 ? 18 : 0) + (centreFile ? 6 : 0) - (edgeFile ? 3 : 0);
    PST_EG[3][s] = rank === 7 ? 12 : 0;
    PST_MG[4][s] = 6 - 2 * md - (rank === 1 ? 4 : 0);
    PST_EG[4][s] = 18 - 4 * md;
    PST_MG[5][s] = rank === 1 ? [16, 26, 10, -6, -8, 8, 28, 16][c] : rank === 2 ? [-6, -4, -14, -22, -22, -14, -4, -6][c] : Math.max(-70, -30 - 10 * (rank - 3));
    PST_EG[5][s] = 36 - 9 * md;
  }
  const PASSED_MG = [0, 0, 4, 8, 16, 28, 48, 0];
  const PASSED_EG = [0, 0, 12, 22, 38, 62, 100, 0];

  /** Static score in centipawns from the side to move's point of view. */
  function evaluate(pos) {
    const b = pos.board;
    let mg = 0, eg = 0, phase = 0;
    const pawnCount = [new Int8Array(8), new Int8Array(8)];
    const minRowB = new Int8Array(8).fill(8), maxRowW = new Int8Array(8).fill(-1);
    const maxRowB = new Int8Array(8).fill(-1), minRowW = new Int8Array(8).fill(8);
    const pawns = [], rooks = [];
    let bishopsW = 0, bishopsB = 0, pieceMatW = 0, pieceMatB = 0, pawnsW = 0, pawnsB = 0;
    for (let s = 0; s < 64; s++) {
      const p = b[s];
      if (!p) continue;
      const white = p < 'a';
      const t = TYPE[white ? p.toLowerCase() : p];
      const idx = white ? s : s ^ 56;
      const sign = white ? 1 : -1;
      mg += sign * (MGV[t] + PST_MG[t][idx]);
      eg += sign * (EGV[t] + PST_EG[t][idx]);
      phase += PHASE[t];
      const r = s >> 3, c = s & 7;
      if (t === 0) {
        pawns.push(s);
        if (white) { pawnsW++; pawnCount[0][c]++; if (r > maxRowW[c]) maxRowW[c] = r; if (r < minRowW[c]) minRowW[c] = r; } else { pawnsB++; pawnCount[1][c]++; if (r < minRowB[c]) minRowB[c] = r; if (r > maxRowB[c]) maxRowB[c] = r; }
      } else if (t !== 5) {
        if (white) pieceMatW += MGV[t]; else pieceMatB += MGV[t];
        if (t === 2) { if (white) bishopsW++; else bishopsB++; }
        if (t === 3) rooks.push(s);
        if (t >= 2) {
          // mobility: squares reachable along the rays
          let mob = 0;
          const rays = Rules.RAYS[s];
          const d0 = t === 2 ? 4 : 0, d1 = t === 3 ? 4 : 8;
          for (let d = d0; d < d1; d++) {
            const ray = rays[d];
            for (let i = 0; i < ray.length; i++) {
              const q = b[ray[i]];
              if (!q) mob++;
              else { if ((q < 'a') !== white) mob++; break; }
            }
          }
          const w1 = t === 2 ? 4 : t === 3 ? 2 : 1, w2 = t === 2 ? 4 : t === 3 ? 4 : 2;
          mg += sign * (mob - (t === 2 ? 6 : t === 3 ? 7 : 13)) * w1;
          eg += sign * (mob - (t === 2 ? 6 : t === 3 ? 7 : 13)) * w2;
        } else {
          const kn = Rules.KNIGHT[s];
          let mob = 0;
          for (let i = 0; i < kn.length; i++) { const q = b[kn[i]]; if (!q || (q < 'a') !== white) mob++; }
          mg += sign * (mob - 4) * 4; eg += sign * (mob - 4) * 4;
        }
      }
    }
    if (bishopsW >= 2) { mg += 28; eg += 50; }
    if (bishopsB >= 2) { mg -= 28; eg -= 50; }
    // pawn structure
    for (const s of pawns) {
      const white = b[s] === 'P', r = s >> 3, c = s & 7, me = white ? 0 : 1, sign = white ? 1 : -1;
      const left = c > 0 ? pawnCount[me][c - 1] : 0, right = c < 7 ? pawnCount[me][c + 1] : 0;
      if (!left && !right) { mg -= sign * 10; eg -= sign * 14; }
      let passed = true;
      for (let f = Math.max(0, c - 1); f <= Math.min(7, c + 1); f++) {
        if (white ? minRowB[f] < r : maxRowW[f] > r) { passed = false; break; }
      }
      if (passed) {
        const rel = white ? 7 - r : r; // 1..6 steps from own back rank
        mg += sign * PASSED_MG[rel]; eg += sign * PASSED_EG[rel];
      }
    }
    for (let f = 0; f < 8; f++) {
      if (pawnCount[0][f] > 1) { mg -= 12 * (pawnCount[0][f] - 1); eg -= 20 * (pawnCount[0][f] - 1); }
      if (pawnCount[1][f] > 1) { mg += 12 * (pawnCount[1][f] - 1); eg += 20 * (pawnCount[1][f] - 1); }
    }
    for (const s of rooks) {
      const white = b[s] === 'R', c = s & 7, sign = white ? 1 : -1;
      const own = pawnCount[white ? 0 : 1][c], opp = pawnCount[white ? 1 : 0][c];
      if (!own) { mg += sign * (opp ? 10 : 22); eg += sign * (opp ? 4 : 10); }
    }
    // king shelter (middlegame only)
    for (const color of ['w', 'b']) {
      const k = pos.kings[color], kr = k >> 3, kc = k & 7, sign = color === 'w' ? 1 : -1;
      const home = color === 'w' ? kr >= 6 : kr <= 1;
      if (!home) continue;
      let shield = 0;
      for (let f = Math.max(0, kc - 1); f <= Math.min(7, kc + 1); f++) {
        for (let dr = 1; dr <= 2; dr++) {
          const rr = color === 'w' ? kr - dr : kr + dr;
          if (rr >= 0 && rr < 8 && b[rr * 8 + f] === (color === 'w' ? 'P' : 'p')) { shield++; break; }
        }
      }
      mg += sign * (shield * 12 - 18);
    }
    // mop-up: with a clearly won ending and no pawns left for the loser, herd the king to the edge
    const ph = Math.min(phase, 24);
    if (ph <= 8) {
      const diff = pieceMatW + 100 * pawnsW - pieceMatB - 100 * pawnsB;
      if (Math.abs(diff) >= 300) {
        const winner = diff > 0 ? 'w' : 'b', loser = diff > 0 ? 'b' : 'w';
        if ((loser === 'w' ? pawnsW : pawnsB) === 0) {
          const lk = pos.kings[loser], wk = pos.kings[winner];
          const edge = Math.abs((lk & 7) - 3.5) + Math.abs((lk >> 3) - 3.5);
          const dist = Math.abs((lk & 7) - (wk & 7)) + Math.abs((lk >> 3) - (wk >> 3));
          const bonus = Math.round(edge * 14 + (14 - dist) * 6);
          eg += winner === 'w' ? bonus : -bonus;
        }
      }
    }
    const tempo = 10;
    let score = Math.round((mg * ph + eg * (24 - ph)) / 24);
    if (pos.turn === 'b') score = -score;
    return score + tempo;
  }

  // ---------- transposition table ----------
  const TT_BITS = 18, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
  const ttLo = new Int32Array(TT_SIZE), ttHi = new Int32Array(TT_SIZE), ttScore = new Int32Array(TT_SIZE), ttMove = new Int32Array(TT_SIZE);
  const ttDepth = new Int8Array(TT_SIZE), ttFlag = new Int8Array(TT_SIZE);
  const EXACT = 1, LOWER = 2, UPPER = 3;
  const PROMO_IDX = { '': 0, q: 1, r: 2, b: 3, n: 4 };
  const encode = (m) => m.from | (m.to << 6) | (PROMO_IDX[m.promo || ''] << 12);
  const toTT = (s, ply) => (s > MATE_SOON ? s + ply : s < -MATE_SOON ? s - ply : s);
  const fromTT = (s, ply) => (s > MATE_SOON ? s - ply : s < -MATE_SOON ? s + ply : s);
  function ttStore(pos, depth, flag, score, move, ply) {
    const i = pos.hashLo & TT_MASK;
    if (ttFlag[i] && ttDepth[i] > depth && ttLo[i] === pos.hashLo && ttHi[i] === pos.hashHi && flag !== EXACT) return;
    ttLo[i] = pos.hashLo; ttHi[i] = pos.hashHi; ttDepth[i] = depth; ttFlag[i] = flag; ttScore[i] = toTT(score, ply); ttMove[i] = move;
  }
  function reset() {
    ttFlag.fill(0);
    history.fill(0);
  }

  // ---------- search state ----------
  const MAX_PLY = 128;
  const killer1 = new Int32Array(MAX_PLY), killer2 = new Int32Array(MAX_PLY);
  const history = new Int32Array(12 * 64);
  const repLo = new Int32Array(2048), repHi = new Int32Array(2048);
  let sp = 0, nodes = 0, deadline = 0, stop = false;
  const now = () => Date.now();

  function pushHash(pos) { repLo[sp] = pos.hashLo; repHi[sp] = pos.hashHi; sp++; }
  function isRepetition(pos) {
    const limit = Math.max(0, sp - 1 - pos.halfmove);
    for (let i = sp - 3; i >= limit; i -= 2) if (repLo[i] === pos.hashLo && repHi[i] === pos.hashHi) return true;
    return false;
  }
  function hasPieces(pos, color) {
    const b = pos.board;
    for (let s = 0; s < 64; s++) {
      const p = b[s];
      if (p && (p < 'a') === (color === 'w') && 'nbrqNBRQ'.includes(p)) return true;
    }
    return false;
  }

  function orderScores(moves, ttm, ply) {
    const sc = new Int32Array(moves.length);
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i], e = encode(m);
      if (e === ttm) sc[i] = 2000000;
      else if (m.captured || m.promo) sc[i] = 1000000 + (m.captured ? ORDER_VAL[TYPE[m.captured.toLowerCase()]] * 10 - ORDER_VAL[TYPE[m.piece.toLowerCase()]] : 0) + (m.promo === 'q' ? 9000 : m.promo ? -500 : 0);
      else if (e === killer1[ply]) sc[i] = 900000;
      else if (e === killer2[ply]) sc[i] = 800000;
      else sc[i] = history[Rules.PIDX[m.piece] * 64 + m.to];
    }
    return sc;
  }
  function pickNext(moves, sc, i) {
    let best = i;
    for (let j = i + 1; j < moves.length; j++) if (sc[j] > sc[best]) best = j;
    if (best !== i) {
      const tm = moves[i]; moves[i] = moves[best]; moves[best] = tm;
      const ts = sc[i]; sc[i] = sc[best]; sc[best] = ts;
    }
    return moves[i];
  }

  function* quiesce(pos, alpha, beta, ply) {
    if ((++nodes & 1023) === 0) { if (now() > deadline) stop = true; yield 0; }
    if (stop) return 0;
    const stand = evaluate(pos);
    if (ply >= MAX_PLY - 1) return stand;
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    const us = pos.turn, them = us === 'w' ? 'b' : 'w';
    const moves = pseudoMoves(pos, [], true);
    const sc = orderScores(moves, -1, ply);
    for (let i = 0; i < moves.length; i++) {
      const m = pickNext(moves, sc, i);
      if (!m.promo && stand + EGV[TYPE[m.captured.toLowerCase()]] + 200 < alpha) continue;
      const u = make(pos, m);
      if (attacked(pos, pos.kings[us], them)) { unmake(pos, m, u); continue; }
      const s = -(yield* quiesce(pos, -beta, -alpha, ply + 1));
      unmake(pos, m, u);
      if (stop) return 0;
      if (s >= beta) return s;
      if (s > alpha) alpha = s;
    }
    return alpha;
  }

  function* negamax(pos, depth, alpha, beta, ply, allowNull) {
    if ((++nodes & 1023) === 0) { if (now() > deadline) stop = true; yield 0; }
    if (stop) return 0;
    const us = pos.turn, them = us === 'w' ? 'b' : 'w';
    if (ply > 0 && (pos.halfmove >= 100 || isRepetition(pos))) return 0;
    const check = attacked(pos, pos.kings[us], them);
    if (check && ply < MAX_PLY - 8) depth++;
    if (depth <= 0 || ply >= MAX_PLY - 2) return yield* quiesce(pos, alpha, beta, ply);
    // mate distance pruning
    alpha = Math.max(alpha, -MATE + ply);
    beta = Math.min(beta, MATE - ply - 1);
    if (alpha >= beta) return alpha;

    const i = pos.hashLo & TT_MASK;
    let ttm = -1;
    if (ttFlag[i] && ttLo[i] === pos.hashLo && ttHi[i] === pos.hashHi) {
      ttm = ttMove[i];
      if (ttDepth[i] >= depth) {
        const s = fromTT(ttScore[i], ply), f = ttFlag[i];
        if (f === EXACT || (f === LOWER && s >= beta) || (f === UPPER && s <= alpha)) return s;
      }
    }
    const pv = beta - alpha > 1;
    if (allowNull && !pv && !check && depth >= 3 && beta < MATE_SOON && hasPieces(pos, us) && evaluate(pos) >= beta) {
      const u = makeNull(pos);
      pushHash(pos);
      const s = -(yield* negamax(pos, depth - 3, -beta, -beta + 1, ply + 1, false));
      sp--;
      unmakeNull(pos, u);
      if (stop) return 0;
      if (s >= beta) return beta;
    }

    const moves = pseudoMoves(pos);
    const sc = orderScores(moves, ttm, ply);
    const alpha0 = alpha;
    let best = -INF, bestMove = 0, legal = 0;
    for (let k = 0; k < moves.length; k++) {
      const m = pickNext(moves, sc, k);
      const u = make(pos, m);
      if (attacked(pos, pos.kings[us], them)) { unmake(pos, m, u); continue; }
      legal++;
      pushHash(pos);
      const quiet = !m.captured && !m.promo;
      let s;
      if (legal === 1) s = -(yield* negamax(pos, depth - 1, -beta, -alpha, ply + 1, true));
      else {
        const red = depth >= 3 && legal > 3 && quiet && !check ? (legal > 10 ? 2 : 1) : 0;
        s = -(yield* negamax(pos, depth - 1 - red, -alpha - 1, -alpha, ply + 1, true));
        if (!stop && s > alpha && (red || s < beta)) s = -(yield* negamax(pos, depth - 1, -beta, -alpha, ply + 1, true));
      }
      sp--;
      unmake(pos, m, u);
      if (stop) return 0;
      if (s > best) {
        best = s; bestMove = encode(m);
        if (s > alpha) {
          alpha = s;
          if (s >= beta) {
            if (quiet) {
              if (killer1[ply] !== bestMove) { killer2[ply] = killer1[ply]; killer1[ply] = bestMove; }
              const h = Rules.PIDX[m.piece] * 64 + m.to;
              history[h] = Math.min(history[h] + depth * depth, 700000);
            }
            break;
          }
        }
      }
    }
    if (!legal) return check ? -MATE + ply : 0;
    ttStore(pos, depth, best >= beta ? LOWER : best > alpha0 ? EXACT : UPPER, best, bestMove, ply);
    return best;
  }

  // ---------- levels ----------
  const LEVELS = {
    easy: { exact: true, depth: 2, shallowChance: 0.3, temperature: 55, window: 140, blunderChance: 0.1, time: 900 },
    medium: { exact: true, depth: 3, shallowChance: 0, temperature: 12, window: 28, blunderChance: 0, time: 1500 },
    hard: { exact: false, maxDepth: 40, time: 2200 },
  };

  function mulberry(a) {
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rootOrder(pos, legal) {
    const i = pos.hashLo & TT_MASK;
    const ttm = ttFlag[i] && ttLo[i] === pos.hashLo && ttHi[i] === pos.hashHi ? ttMove[i] : -1;
    const sc = orderScores(legal, ttm, 0);
    return legal.map((m, k) => [m, sc[k]]).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  }

  /** Score every root move with a full window (used by the friendlier levels). */
  function* exactRoot(pos, legal, depth) {
    const out = [];
    for (const m of rootOrder(pos, legal)) {
      const u = make(pos, m);
      pushHash(pos);
      const s = -(yield* negamax(pos, depth - 1, -INF, INF, 1, true));
      sp--;
      unmake(pos, m, u);
      if (stop && out.length) break;
      out.push({ m, s });
    }
    return out;
  }

  function* iterate(pos, legal, maxDepth, budget, start) {
    let moves = rootOrder(pos, legal);
    let best = moves[0], bestScore = -INF, reached = 0;
    for (let d = 1; d <= maxDepth; d++) {
      let alpha = -INF, iterBest = null, iterScore = -INF;
      const scored = [];
      for (let k = 0; k < moves.length; k++) {
        const m = moves[k];
        const u = make(pos, m);
        pushHash(pos);
        let s;
        if (k === 0) s = -(yield* negamax(pos, d - 1, -INF, -alpha, 1, true));
        else {
          s = -(yield* negamax(pos, d - 1, -alpha - 1, -alpha, 1, true));
          if (!stop && s > alpha) s = -(yield* negamax(pos, d - 1, -INF, -alpha, 1, true));
        }
        sp--;
        unmake(pos, m, u);
        if (stop) break;
        scored.push([m, s]);
        if (s > iterScore) { iterScore = s; iterBest = m; }
        if (s > alpha) alpha = s;
      }
      if (stop) {
        // keep a move from the unfinished iteration only if it beat the previous best
        if (iterBest && iterBest !== best && iterScore > bestScore) { best = iterBest; bestScore = iterScore; }
        break;
      }
      best = iterBest; bestScore = iterScore; reached = d;
      ttStore(pos, d, EXACT, bestScore, encode(best), 0);
      const rest = moves.filter((m) => !scored.some((x) => x[0] === m));
      moves = scored.sort((a, b) => b[1] - a[1]).map((x) => x[0]).concat(rest);
      if (Math.abs(bestScore) > MATE_SOON && d >= 2) break;
      if (now() - start > budget * 0.5) break;
    }
    return { move: best, score: bestScore, depth: reached };
  }

  /**
   * opts: { fen, history: [[hashLo, hashHi], ...] earlier positions of the game, level: 'easy'|'medium'|'hard',
   *         timeMs, maxDepth, seed }
   * Returns { from, to, promo, uci, score, depth, nodes, ms } or null when there is no legal move.
   */
  function* searchGen(opts) {
    const pos = Rules.parseFEN(opts.fen);
    const level = LEVELS[opts.level] || LEVELS.hard;
    const rng = mulberry((opts.seed >>> 0) || 1);
    const start = now();
    const budget = opts.timeMs || level.time;
    deadline = start + budget;
    stop = false; nodes = 0; sp = 0;
    killer1.fill(0); killer2.fill(0);
    for (let i = 0; i < history.length; i++) history[i] >>= 2;
    for (const h of opts.history || []) { repLo[sp] = h[0]; repHi[sp] = h[1]; sp++; if (sp > 1500) sp = 0; }
    pushHash(pos);
    const legal = Rules.legalMoves(pos);
    if (!legal.length) return null;
    const done = (m, score, depth) => ({ from: m.from, to: m.to, promo: m.promo || '', uci: Rules.uci(m), score, depth, nodes, ms: now() - start });
    if (legal.length === 1) return done(legal[0], evaluate(pos), 0);

    if (!level.exact) {
      const r = yield* iterate(pos, legal, Math.min(opts.maxDepth || level.maxDepth, 60), budget, start);
      return done(r.move, r.score, r.depth);
    }
    const depth = Math.min(opts.maxDepth || 99, rng() < level.shallowChance ? 1 : level.depth);
    const scored = yield* exactRoot(pos, legal, depth);
    scored.sort((a, b) => b.s - a.s);
    const top = scored[0].s;
    if (top > MATE_SOON) return done(scored[0].m, top, depth); // never miss a forced mate it has seen
    const floor = top - (rng() < level.blunderChance ? 320 : level.window);
    const pool = scored.filter((x) => x.s >= floor && x.s > -MATE_SOON);
    const weights = pool.map((x) => Math.exp((x.s - top) / level.temperature));
    let pick = rng() * weights.reduce((a, w) => a + w, 0);
    let chosen = pool[0];
    for (let k = 0; k < pool.length; k++) { pick -= weights[k]; if (pick <= 0) { chosen = pool[k]; break; } }
    return done(chosen.m, chosen.s, depth);
  }

  /** Run a whole search at once. */
  function think(opts) {
    const g = searchGen(opts);
    if (g && typeof g.next === 'function') {
      let r = g.next();
      while (!r.done) r = g.next();
      return r.value;
    }
    return g;
  }

  return { evaluate, think, searchGen, reset, LEVELS, MATE };
}

/** The same factory without generators, for running inside a Worker at full speed. */
function fastSource() {
  return `(${AIFactory.toString().replace(/function\* /g, 'function ').replace(/yield\* /g, '').replace(/yield 0;/g, ';')})`;
}

const RulesRef = (typeof window !== 'undefined' && window.Rules) || (typeof require === 'function' ? require('./rules.js') : null);
const AI = AIFactory(RulesRef);
AI.factorySource = `(${AIFactory.toString()})`;
AI.fastSource = fastSource;
if (typeof window !== 'undefined') window.AI = AI;
if (typeof module !== 'undefined') module.exports = AI;
})();
