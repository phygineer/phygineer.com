/* Backgammon computer player. Pure logic: it only sees the dice already rolled.
 *
 * evaluate(pos, p) scores a position for player p just after p has moved (the opponent is
 * about to roll), in logit units: sigmoid(score) is a rough chance that p wins.
 * Easy adds noise to a one-ply search, Medium plays the best one-ply turn and Hard looks
 * one roll ahead: for its best candidates it averages the opponent's best reply over all
 * 21 distinct rolls (1/36 for doubles, 2/36 otherwise), within a time budget.
 */
(function () {
  'use strict';
  const Rules = (typeof window !== 'undefined' && window.Rules) || (typeof require === 'function' ? require('./rules.js') : null);

  const ROLLS = [];
  for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) ROLLS.push({ dice: a === b ? [a, a, a, a] : [a, b], w: a === b ? 1 / 36 : 2 / 36 });

  const sig = (x) => 1 / (1 + Math.exp(-x));
  // value of owning a made point, by the owner's own point number
  const POINT_VALUE = [0, 0.02, 0.06, 0.16, 0.26, 0.36, 0.34, 0.3, 0.14, 0.05, 0.04, 0.03, 0.02, 0.03, 0.03, 0.03, 0.05, 0.08, 0.18, 0.2, 0.28, 0.26, 0.12, 0.08, 0.06];
  const PRIME = [0, 0, 0.05, 0.15, 0.35, 0.6, 1.0];

  // ---------- features ----------
  function pipsOf(side) {
    let t = 0;
    for (let i = 1; i <= 25; i++) t += i * side[i];
    return t;
  }
  /** A Keith-style effective race count: pips plus bear-off wastage. */
  function raceCount(side) {
    let t = pipsOf(side);
    if (side[1] > 1) t += 2 * (side[1] - 1);
    if (side[2] > 1) t += side[2] - 1;
    if (side[3] > 3) t += side[3] - 3;
    for (const i of [4, 5, 6]) if (!side[i]) t += 1;
    return t * 8 / 7;
  }
  function homePoints(side) {
    let n = 0;
    for (let i = 1; i <= 6; i++) if (side[i] >= 2) n++;
    return n;
  }
  function structure(side) {
    let v = 0;
    let run = 0;
    let best = 0;
    for (let i = 1; i <= 24; i++) {
      if (side[i] >= 2) {
        v += POINT_VALUE[i];
        run++;
        if (run > best) best = run;
      } else run = 0;
      if (side[i] > 3) v -= 0.03 * (side[i] - 3);
    }
    return v + PRIME[Math.min(best, 6)];
  }

  /**
   * Chance (0..1) that the opponent of p hits at least one of p's blots on the next roll,
   * and the average pips such a hit would cost.
   */
  function shotRisk(pos, p) {
    const me = pos[p];
    const op = pos[1 - p];
    const targets = new Set();
    let loss = 0;
    for (let b = 1; b <= 24; b++) {
      if (me[b] === 1) {
        targets.add(25 - b);
        loss += 25 - b;
      }
    }
    if (!targets.size) return { prob: 0, loss: 0 };
    loss /= targets.size;
    const blocked = (x) => me[25 - x] >= 2;
    const sources = [];
    for (let q = 1; q <= 24; q++) if (op[q]) sources.push(q);
    const nb = op[25];
    let prob = 0;
    for (const { dice, w } of ROLLS) {
      const reach = new Set();
      const a = dice[0];
      const c = dice[1];
      if (dice.length === 4) {
        let free = 4;
        const from = [];
        if (nb) {
          if (blocked(25 - a)) continue;
          reach.add(25 - a);
          free = Math.max(0, 4 - nb);
          if (free) from.push(25 - a);
        } else from.push(...sources);
        if (nb && free) from.push(...sources);
        for (const q of from) {
          for (let k = 1; k <= free; k++) {
            const x = q - k * a;
            if (x < 1 || blocked(x)) break;
            reach.add(x);
          }
        }
      } else if (nb >= 2) {
        if (!blocked(25 - a)) reach.add(25 - a);
        if (!blocked(25 - c)) reach.add(25 - c);
      } else if (nb === 1) {
        for (const [e, o] of [[a, c], [c, a]]) {
          if (blocked(25 - e)) continue;
          reach.add(25 - e);
          for (const q of sources.concat([25 - e])) {
            const x = q - o;
            if (x >= 1 && !blocked(x)) reach.add(x);
          }
        }
      } else {
        for (const q of sources) {
          const xa = q - a;
          const xc = q - c;
          const oa = xa >= 1 && !blocked(xa);
          const oc = xc >= 1 && !blocked(xc);
          if (oa) reach.add(xa);
          if (oc) reach.add(xc);
          if ((oa || oc) && q - a - c >= 1 && !blocked(q - a - c)) reach.add(q - a - c);
        }
      }
      for (const t of targets) {
        if (reach.has(t)) {
          prob += w;
          break;
        }
      }
    }
    return { prob, loss };
  }

  function evaluate(pos, p) {
    const me = pos[p];
    const op = pos[1 - p];
    if (me[0] === 15) return 12;
    if (op[0] === 15) return -12;
    const myPips = pipsOf(me);
    const opPips = pipsOf(op);
    if (Rules.isRace(pos)) {
      const myE = raceCount(me);
      const opE = raceCount(op);
      const avg = (myE + opE) / 2;
      // the opponent is on roll: worth about four pips
      return (opE - myE - 4) / (0.08 * avg + 2.2) + 0.02 * (me[0] - op[0]);
    }
    const avg = (myPips + opPips) / 2;
    let s = 0.55 * (opPips - myPips - 4) / (0.1 * avg + 3);
    s += structure(me) - structure(op);
    const myHome = homePoints(me);
    const opHome = homePoints(op);
    s -= me[25] * (0.35 + 0.14 * opHome);
    s += op[25] * (0.3 + 0.14 * myHome);
    if (op[25] && myHome === 6) s += 0.6;
    const risk = shotRisk(pos, p);
    s -= risk.prob * (0.55 + 0.012 * risk.loss + 0.12 * opHome);
    // the opponent's blots are not under fire yet but are still a liability for them
    let opBlots = 0;
    for (let i = 1; i <= 24; i++) if (op[i] === 1) opBlots++;
    s += 0.025 * opBlots;
    // checkers buried deep in my own board are out of play while contact remains
    s -= 0.03 * (me[1] + Math.max(0, me[2] - 2));
    return s;
  }

  // ---------- turn choice ----------
  function rank(pos, p, dice) {
    const turns = Rules.legalTurns(pos, p, dice);
    for (const t of turns) t.score = evaluate(t.pos, p);
    turns.sort((a, b) => b.score - a.score);
    return turns;
  }

  /** Expected chance for p after the opponent replies with its best one-ply turn. Generator: yields per roll. */
  function* lookahead(pos, p) {
    const o = 1 - p;
    if (pos[p][0] === 15) return 1;
    let total = 0;
    for (const { dice, w } of ROLLS) {
      let best = -Infinity;
      for (const t of Rules.legalTurns(pos, o, dice)) {
        const v = evaluate(t.pos, o);
        if (v > best) best = v;
      }
      total += w * (1 - sig(best));
      yield;
    }
    return total;
  }

  const LEVELS = ['easy', 'medium', 'hard'];

  /**
   * Plan the rest of the current turn. A generator so the page can run it in slices:
   * it yields often and returns the chosen list of moves.
   * opts: { rng, now, budget } — rng only adds Easy's noise; it never rolls dice.
   */
  function* plan(state, level = 'medium', opts = {}) {
    const p = state.turn;
    const turns = rank(state.pos, p, state.left);
    if (turns.length <= 1) return turns[0] ? turns[0].moves : [];
    if (level === 'easy') {
      const rng = opts.rng || Math.random;
      let best = turns[0];
      let bv = -Infinity;
      for (const t of turns) {
        const v = t.score + (rng() - 0.5) * 1.6;
        if (v > bv) {
          bv = v;
          best = t;
        }
      }
      return best.moves;
    }
    if (level !== 'hard') return turns[0].moves;
    const now = opts.now || (() => Date.now());
    const deadline = now() + (opts.budget == null ? 1500 : opts.budget);
    const cands = turns.slice(0, 8).filter((t, i) => i === 0 || t.score > turns[0].score - 1.5);
    let best = null;
    for (const t of cands) {
      if (best && now() > deadline) break;
      const g = lookahead(t.pos, p);
      let r = g.next();
      while (!r.done) {
        yield;
        r = g.next();
      }
      t.ahead = r.value;
      if (!best || t.ahead > best.ahead) best = t;
    }
    return (best || turns[0]).moves;
  }

  /** Run plan() to the end at once. */
  function chooseTurn(state, level = 'medium', opts = {}) {
    const g = plan(state, level, opts);
    let r = g.next();
    while (!r.done) r = g.next();
    return r.value;
  }

  /** Chance that p, about to roll, wins (one-ply over all 21 rolls). */
  function preRollWin(pos, p) {
    let total = 0;
    for (const { dice, w } of ROLLS) {
      let best = -Infinity;
      for (const t of Rules.legalTurns(pos, p, dice)) {
        const v = evaluate(t.pos, p);
        if (v > best) best = v;
      }
      total += w * sig(best);
    }
    return total;
  }

  // ---------- match equity ----------
  // A simple match equity table from a cubeless game model: 70% single, 27% gammon, 3% backgammon.
  const GAME = [[1, 0.7], [2, 0.27], [3, 0.03]];
  const metMemo = new Map();
  function met(a, b) {
    if (a <= 0) return 1;
    if (b <= 0) return 0;
    const k = a + ',' + b;
    if (metMemo.has(k)) return metMemo.get(k);
    let v = 0;
    for (const [pts, pr] of GAME) v += 0.5 * pr * (met(a - pts, b) + met(a, b - pts));
    metMemo.set(k, v);
    return v;
  }

  /** Should the player on roll offer a double now? */
  function shouldDouble(state, level = 'medium') {
    if (!Rules.canDouble(state)) return false;
    const me = state.turn;
    const P = preRollWin(state.pos, me);
    const v = state.cube.value;
    const L = state.match.length;
    if (!L) return P >= (level === 'easy' ? 0.78 : 0.7);
    const nMe = L - state.match.score[me];
    const nOp = L - state.match.score[1 - me];
    // after the Crawford game the trailer loses nothing by doubling a leader who needs one point
    if (nOp === 1 && nMe > 1) return true;
    const nd = P * met(nMe - v, nOp) + (1 - P) * met(nMe, nOp - v);
    const dt = P * met(nMe - 2 * v, nOp) + (1 - P) * met(nMe, nOp - 2 * v);
    const dp = met(nMe - v, nOp);
    return P >= 0.62 && Math.min(dt, dp) > nd + 0.01;
  }

  /** Should the player facing a double take it? */
  function shouldTake(state, level = 'medium') {
    const d = state.offeredBy;
    const r = 1 - d;
    const Pr = 1 - preRollWin(state.pos, d);
    const v = state.cube.value;
    const L = state.match.length;
    if (!L) return Pr >= (level === 'easy' ? 0.3 : 0.24);
    const nR = L - state.match.score[r];
    const nD = L - state.match.score[d];
    const take = Pr * met(nR - 2 * v, nD) + (1 - Pr) * met(nR, nD - 2 * v);
    const pass = met(nR, nD - v);
    return take >= pass;
  }

  const AI = { LEVELS, ROLLS, evaluate, shotRisk, raceCount, rank, plan, chooseTurn, preRollWin, met, shouldDouble, shouldTake };
  if (typeof window !== 'undefined') window.BackgammonAI = AI;
  if (typeof module !== 'undefined') module.exports = AI;
})();
