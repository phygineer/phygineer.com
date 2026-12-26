/* Backgammon rules: pure data and functions. No DOM, no timers, no hidden randomness.
 *
 * A position is pos[p][i] for each player p (0 = Ivory, 1 = Ebony), counted from that
 * player's own view:
 *   i = 1..24  the player's own point numbers (they move from 24 down towards 1)
 *   i = 25     the bar
 *   i = 0      borne off
 * The opponent's point i is my point 25 - i. On the drawn board, Ivory's point n is
 * absolute point n and Ebony's point n is absolute point 25 - n.
 *
 * A move is { from, to, die, hit } in the mover's numbering (25 = bar, 0 = off).
 * Every function returns new objects; inputs are never changed.
 */
(function () {
  'use strict';

  const CHECKERS = 15;
  const BAR = 25;
  const OFF = 0;
  const NAMES = ['Ivory', 'Ebony'];
  const DEFAULT_RULES = { cube: true, crawford: true, jacoby: false, autoBearOff: false };
  const MATCH_LENGTHS = [1, 3, 5, 7, 0]; // 0 = unlimited money play

  // ---------- positions ----------
  function emptyPos() {
    return [new Array(26).fill(0), new Array(26).fill(0)];
  }
  function startPos() {
    const pos = emptyPos();
    for (const p of [0, 1]) {
      pos[p][24] = 2;
      pos[p][13] = 5;
      pos[p][8] = 3;
      pos[p][6] = 5;
    }
    return pos;
  }
  function clonePos(pos) {
    return [pos[0].slice(), pos[1].slice()];
  }
  function posKey(pos) {
    return pos[0].join(',') + '/' + pos[1].join(',');
  }
  function pips(pos, p) {
    let t = 0;
    for (let i = 1; i <= 25; i++) t += i * pos[p][i];
    return t;
  }
  function countCheckers(pos, p) {
    let t = 0;
    for (let i = 0; i <= 25; i++) t += pos[p][i];
    return t;
  }
  function allHome(side) {
    if (side[BAR]) return false;
    for (let i = 7; i <= 24; i++) if (side[i]) return false;
    return true;
  }
  function highest(side) {
    for (let i = 25; i >= 1; i--) if (side[i]) return i;
    return 0;
  }
  /** Absolute board point (Ivory's numbering) of player p's point n. Works both ways. */
  function toAbs(p, n) {
    if (n === BAR || n === OFF) return n;
    return p === 0 ? n : 25 - n;
  }
  /** True when the two armies have passed each other: no hitting is possible any more. */
  function isRace(pos) {
    return highest(pos[0]) + highest(pos[1]) <= 25;
  }
  /** Can player p land on their own point `to` (1..24)? */
  function isOpen(pos, p, to) {
    return pos[1 - p][25 - to] < 2;
  }

  // ---------- single-die moves (no turn-level restrictions) ----------
  function dieMoves(pos, p, d) {
    const me = pos[p];
    const op = pos[1 - p];
    const out = [];
    if (me[BAR]) {
      const to = 25 - d;
      if (op[25 - to] < 2) out.push({ from: BAR, to, die: d, hit: op[25 - to] === 1 });
      return out;
    }
    const home = allHome(me);
    const hi = highest(me);
    for (let from = 24; from >= 1; from--) {
      if (!me[from]) continue;
      const to = from - d;
      if (to >= 1) {
        if (op[25 - to] < 2) out.push({ from, to, die: d, hit: op[25 - to] === 1 });
      } else if (home && (to === 0 || from === hi)) {
        out.push({ from, to: OFF, die: d, hit: false });
      }
    }
    return out;
  }

  function applyMove(pos, p, m) {
    const me = pos[p].slice();
    const op = pos[1 - p].slice();
    if (!me[m.from]) throw new Error(`No ${NAMES[p]} checker on ${pointName(m.from)}`);
    me[m.from]--;
    me[m.to]++;
    if (m.to >= 1 && op[25 - m.to] === 1) {
      op[25 - m.to] = 0;
      op[BAR]++;
    }
    return p === 0 ? [me, op] : [op, me];
  }

  function without(dice, k) {
    return dice.slice(0, k).concat(dice.slice(k + 1));
  }

  /** The largest number of dice that can be played from here. */
  function maxPlayable(pos, p, dice, memo = new Map()) {
    if (!dice.length) return 0;
    const key = posKey(pos) + '|' + dice.join('');
    if (memo.has(key)) return memo.get(key);
    let best = 0;
    const tried = new Set();
    outer: for (let k = 0; k < dice.length; k++) {
      const d = dice[k];
      if (tried.has(d)) continue;
      tried.add(d);
      const rest = without(dice, k);
      for (const m of dieMoves(pos, p, d)) {
        const v = 1 + maxPlayable(applyMove(pos, p, m), p, rest, memo);
        if (v > best) best = v;
        if (best === dice.length) break outer;
      }
    }
    memo.set(key, best);
    return best;
  }

  /** Larger-die rule applies: two different dice, but only one of them can ever be played. */
  function largerDieOnly(pos, p, dice, need) {
    return need === 1 && dice.length === 2 && dice[0] !== dice[1];
  }

  /**
   * Single moves that may be played now: each must still allow the turn to use as many
   * dice as possible, and the larger die when only one die can be played.
   */
  function legalMovesFor(pos, p, dice) {
    const memo = new Map();
    const need = maxPlayable(pos, p, dice, memo);
    if (!need) return [];
    let out = [];
    const tried = new Set();
    for (let k = 0; k < dice.length; k++) {
      const d = dice[k];
      if (tried.has(d)) continue;
      tried.add(d);
      const rest = without(dice, k);
      for (const m of dieMoves(pos, p, d)) {
        if (1 + maxPlayable(applyMove(pos, p, m), p, rest, memo) === need) out.push(m);
      }
    }
    if (largerDieOnly(pos, p, dice, need)) {
      const big = Math.max(dice[0], dice[1]);
      if (out.some((m) => m.die === big)) out = out.filter((m) => m.die === big);
    }
    return out;
  }

  /** Every distinct complete turn: [{ moves, pos }], one entry per resulting position. */
  function legalTurns(pos, p, dice) {
    const need = maxPlayable(pos, p, dice);
    if (!need) return [{ moves: [], pos: clonePos(pos) }];
    const big = largerDieOnly(pos, p, dice, need) ? Math.max(dice[0], dice[1]) : 0;
    const res = new Map();
    const seen = new Set();
    const walk = (cur, rest, moves) => {
      if (moves.length === need) {
        const k = posKey(cur);
        if (!res.has(k)) res.set(k, { moves, pos: cur });
        return;
      }
      const tried = new Set();
      for (let k = 0; k < rest.length; k++) {
        const d = rest[k];
        if (tried.has(d)) continue;
        tried.add(d);
        const left = without(rest, k);
        for (const m of dieMoves(cur, p, d)) {
          const next = applyMove(cur, p, m);
          const sk = posKey(next) + '|' + left.join('');
          if (seen.has(sk)) continue;
          seen.add(sk);
          walk(next, left, moves.concat([m]));
        }
      }
    };
    // larger-die rule: when only one die can be played, play the larger one if it can be
    walk(pos, big && dieMoves(pos, p, big).length ? [big] : dice, []);
    return [...res.values()];
  }

  // ---------- notation ----------
  function pointName(n) {
    return n === BAR ? 'bar' : n === OFF ? 'off' : String(n);
  }
  /** Standard notation: 24/18*, bar/22, 6/off, 13/7(2), 24/18*\/13. */
  function formatTurn(moves) {
    if (!moves || !moves.length) return 'no move';
    const chains = [];
    for (const m of moves) {
      const c = m.from !== BAR && chains.find((ch) => ch.end === m.from && ch.end !== OFF);
      if (c) {
        c.steps.push({ to: m.to, hit: !!m.hit });
        c.end = m.to;
      } else {
        chains.push({ start: m.from, end: m.to, steps: [{ to: m.to, hit: !!m.hit }] });
      }
    }
    const texts = chains.map((c) => {
      let s = pointName(c.start);
      c.steps.forEach((st, i) => {
        const last = i === c.steps.length - 1;
        if (last) s += '/' + pointName(st.to) + (st.hit ? '*' : '');
        else if (st.hit) s += '/' + pointName(st.to) + '*';
      });
      return { s, start: c.start };
    });
    texts.sort((a, b) => b.start - a.start);
    const grouped = [];
    for (const t of texts) {
      const g = grouped.find((x) => x.s === t.s);
      if (g) g.n++;
      else grouped.push({ s: t.s, n: 1 });
    }
    return grouped.map((g) => (g.n > 1 ? `${g.s}(${g.n})` : g.s)).join(' ');
  }

  // ---------- game state ----------
  function newMatch(length = 1) {
    return { length, score: [0, 0], games: 0, crawfordGame: false, crawfordUsed: false, over: false, winner: -1 };
  }

  function newGame(match = newMatch(1), rules = {}) {
    return {
      pos: startPos(),
      turn: -1,
      phase: 'opening', // opening | roll | offer | move | over
      dice: [],
      left: [],
      moved: [],
      need: 0,
      cube: { value: 1, owner: -1 },
      offeredBy: -1,
      opening: null,
      rules: { ...DEFAULT_RULES, ...rules },
      match: { ...match, score: match.score.slice() },
      result: null,
      last: null,
    };
  }

  function rollDie(rng) {
    return 1 + Math.floor(rng() * 6);
  }

  function beginMove(s, d1, d2) {
    const dice = d1 === d2 ? [d1, d1, d1, d1] : [d1, d2];
    return { ...s, phase: 'move', dice: [d1, d2], left: dice, moved: [], need: maxPlayable(s.pos, s.turn, dice) };
  }

  /** Each player rolls one die (a for Ivory, b for Ebony). Ties stay in the opening. */
  function rollOpening(s, a, b) {
    if (s.phase !== 'opening') throw new Error('The opening roll is over');
    checkDie(a);
    checkDie(b);
    if (a === b) return { ...s, opening: [a, b] };
    const turn = a > b ? 0 : 1;
    return beginMove({ ...s, opening: [a, b], turn }, a, b);
  }

  function checkDie(d) {
    if (!Number.isInteger(d) || d < 1 || d > 6) throw new Error(`Bad die ${d}`);
  }

  function roll(s, d1, d2) {
    if (s.phase !== 'roll') throw new Error('Not time to roll');
    checkDie(d1);
    checkDie(d2);
    return beginMove(s, d1, d2);
  }

  function legalMoves(s) {
    if (s.phase !== 'move') return [];
    return legalMovesFor(s.pos, s.turn, s.left);
  }

  function sameMove(a, b) {
    return a.from === b.from && (b.die == null || a.die === b.die) && (b.to == null || a.to === b.to);
  }

  /** Play one checker. m needs from plus die and/or to. Throws on an illegal move. */
  function move(s, m) {
    const legal = legalMoves(s);
    const found = legal.filter((x) => sameMove(x, m)).sort((a, b) => a.die - b.die)[0];
    if (!found) throw new Error(whyNot(s, m.from, m.to) || 'That move is not allowed');
    const k = s.left.indexOf(found.die);
    const pos = applyMove(s.pos, s.turn, found);
    const next = { ...s, pos, left: without(s.left, k), moved: s.moved.concat([found]) };
    if (pos[s.turn][OFF] === CHECKERS) return finish(next, s.turn, false);
    return next;
  }

  function turnComplete(s) {
    return s.phase === 'move' && legalMoves(s).length === 0;
  }

  /** End the turn once no further die can be played (this also passes a dancing turn). */
  function confirm(s) {
    if (s.phase !== 'move') throw new Error('Nothing to confirm');
    if (legalMoves(s).length) throw new Error('You can still play a die');
    return {
      ...s,
      turn: 1 - s.turn,
      phase: 'roll',
      dice: [],
      left: [],
      moved: [],
      need: 0,
      last: { player: s.turn, dice: s.dice.slice(), moves: s.moved.slice() },
    };
  }

  // ---------- doubling cube ----------
  function whyNoDouble(s) {
    if (!s.rules.cube) return 'The doubling cube is switched off in this game.';
    if (s.phase !== 'roll') return 'You can only offer a double before rolling.';
    if (s.match.crawfordGame) return 'This is the Crawford game: nobody may double.';
    if (s.cube.owner === 1 - s.turn) return `${NAMES[1 - s.turn]} owns the cube, so only they can double.`;
    if (s.cube.value >= 64) return 'The cube is already at 64.';
    return '';
  }
  function canDouble(s) {
    return !whyNoDouble(s);
  }
  function offerDouble(s) {
    const why = whyNoDouble(s);
    if (why) throw new Error(why);
    return { ...s, phase: 'offer', offeredBy: s.turn };
  }
  function takeDouble(s) {
    if (s.phase !== 'offer') throw new Error('No double to take');
    return { ...s, phase: 'roll', cube: { value: s.cube.value * 2, owner: 1 - s.offeredBy }, offeredBy: -1 };
  }
  function passDouble(s) {
    if (s.phase !== 'offer') throw new Error('No double to pass');
    return finish({ ...s, offeredBy: -1 }, s.offeredBy, true);
  }

  // ---------- scoring ----------
  function gameKind(pos, winner) {
    const L = pos[1 - winner];
    if (L[OFF] > 0) return 'single';
    if (L[BAR]) return 'backgammon';
    for (let i = 19; i <= 24; i++) if (L[i]) return 'backgammon';
    return 'gammon';
  }
  const MULT = { single: 1, gammon: 2, backgammon: 3 };

  function finish(s, winner, passed) {
    let kind = passed ? 'pass' : gameKind(s.pos, winner);
    let mult = passed ? 1 : MULT[kind];
    let jacoby = false;
    if (!passed && mult > 1 && s.rules.jacoby && s.rules.cube && s.match.length === 0 && s.cube.value === 1) {
      mult = 1;
      jacoby = true;
    }
    const result = { winner, kind, mult, cube: s.cube.value, points: mult * s.cube.value, jacoby };
    return { ...s, phase: 'over', left: [], result };
  }

  /** Add a finished game to the match and work out whether the next game is the Crawford game. */
  function scoreMatch(match, result, rules = DEFAULT_RULES) {
    const score = match.score.slice();
    score[result.winner] += result.points;
    const m = { ...match, score, games: match.games + 1, crawfordGame: false };
    if (m.length > 0 && score[result.winner] >= m.length) {
      m.over = true;
      m.winner = result.winner;
      return m;
    }
    if (rules.crawford && rules.cube && m.length > 1 && !m.crawfordUsed && score.some((x) => x === m.length - 1)) {
      m.crawfordGame = true;
      m.crawfordUsed = true;
    }
    return m;
  }

  // ---------- explanations ----------
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  /** Why the checker on `from` (and optionally to `to`) cannot move now. '' when it can. */
  function whyNot(s, from, to) {
    if (s.phase === 'opening') return 'Roll for the first turn first.';
    if (s.phase === 'roll') return 'Roll the dice first.';
    if (s.phase === 'offer') return 'A double is waiting for an answer.';
    if (s.phase !== 'move') return 'The game is over.';
    const me = s.pos[s.turn];
    if (from == null || !me[from]) return from === BAR ? 'You have no checker on the bar.' : `You have no checker on ${from === OFF ? 'the tray' : 'point ' + from}.`;
    const legal = legalMoves(s);
    if (!legal.length) return 'No die can be played, so the turn passes.';
    if (me[BAR] && from !== BAR) return 'You have a checker on the bar. It must come back in before any other checker moves.';
    const fits = (m) => m.from === from && (to == null || m.to === to);
    if (legal.some(fits)) return '';
    const raw = [...new Set(s.left)].flatMap((d) => dieMoves(s.pos, s.turn, d)).filter(fits);
    if (raw.length) {
      if (largerDieOnly(s.pos, s.turn, s.left, s.need) && s.moved.length === 0) {
        const big = Math.max(s.left[0], s.left[1]);
        return `Only one die can be played this turn, so you must play the larger one (${big}).`;
      }
      return 'That move would leave a die unplayed. You must use as many dice as you can.';
    }
    if (to != null && legal.some((m) => m.from === from)) {
      if (to >= 1 && to <= 24 && !isOpen(s.pos, s.turn, to)) return `Point ${to} is blocked: two or more opposing checkers stand there.`;
      if (to === OFF && !allHome(me)) return 'You can only bear off once all your checkers are in your home board.';
      if (to === OFF) return 'To bear off with a larger number, the checker must be on your highest point.';
      return `No die moves this checker to ${to === BAR ? 'the bar' : 'point ' + to}. You have ${[...new Set(s.left)].join(' or ')} to play.`;
    }
    const reasons = [];
    for (const d of [...new Set(s.left)]) {
      const t = from === BAR ? 25 - d : from - d;
      if (t >= 1) reasons.push(`a ${d} lands on point ${t}, which is blocked`);
      else if (!allHome(me)) reasons.push(`a ${d} would bear off, but not all your checkers are home yet`);
      else if (t < 0) reasons.push(`a ${d} can only bear off from your highest point while checkers sit higher up`);
    }
    return reasons.length ? `This checker cannot move: ${reasons.join('; ')}.` : 'This checker cannot move.';
  }

  /** Why a whole roll cannot be played at all. */
  function explainNoMove(s) {
    const me = s.pos[s.turn];
    const dice = s.dice[0] === s.dice[1] ? `double ${s.dice[0]}s` : `${s.dice[0]}-${s.dice[1]}`;
    if (me[BAR]) {
      const pts = [...new Set(s.left)].map((d) => 25 - d).sort((a, b) => b - a);
      return `${NAMES[s.turn]} cannot enter from the bar with ${dice}: point${pts.length > 1 ? 's' : ''} ${pts.join(' and ')} ${pts.length > 1 ? 'are' : 'is'} blocked.`;
    }
    return `${NAMES[s.turn]} has no legal move with ${dice}: every landing point is blocked.`;
  }

  function describeResult(r) {
    if (r.kind === 'pass') return `${NAMES[1 - r.winner]} passed the double. ${NAMES[r.winner]} wins ${plural(r.points, 'point')}.`;
    const kind = { single: 'a single game', gammon: 'a gammon', backgammon: 'a backgammon' }[r.kind];
    const cube = r.cube > 1 ? ` with the cube at ${r.cube}` : '';
    const jac = r.jacoby ? ' (Jacoby rule: counts as single with the cube unturned)' : '';
    return `${NAMES[r.winner]} wins ${kind}${cube}: ${plural(r.points, 'point')}${jac}.`;
  }

  const Rules = {
    CHECKERS, BAR, OFF, NAMES, DEFAULT_RULES, MATCH_LENGTHS,
    emptyPos, startPos, clonePos, posKey, pips, countCheckers, allHome, highest, toAbs, isRace, isOpen,
    dieMoves, applyMove, maxPlayable, legalMovesFor, legalTurns,
    pointName, formatTurn,
    newMatch, newGame, rollDie, rollOpening, roll, legalMoves, move, turnComplete, confirm,
    canDouble, whyNoDouble, offerDouble, takeDouble, passDouble,
    gameKind, scoreMatch, whyNot, explainNoMove, describeResult,
  };

  if (typeof window !== 'undefined') window.Rules = Rules;
  if (typeof module !== 'undefined') module.exports = Rules;
})();
