'use strict';

// Ludo rules — pure data and functions. No DOM, no randomness.
//
// A token position is "rel":
//   -1        home yard
//   0..50     the shared track, relative to the colour's start square. The ring has 52 squares,
//             but a pawn turns into its home column one short of a full lap.
//   51..55    the colour's 5-square home column
//   56        centre — finished
//
// Board geometry uses a 15x15 grid, cell = [row, col]; each unit maps 1:1 to
// SVG user units with (0,0) at the top-left. Play runs clockwise: tokens go
// up the left column of an arm, down its right column.

const COLORS = ['red', 'green', 'yellow', 'blue'];
const TRACK = 52;
const LAP = TRACK - 1;
const HOME = 5;
const FINISH = LAP + HOME;
const START = { red: 0, green: 13, yellow: 26, blue: 39 };
// start squares + the star squares 8 steps past each start
const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const STARTS = new Set(Object.values(START));

// House rules a table can change before a game.
const DEFAULT_RULES = { threeSixes: true, captureBonus: true, homeBonus: true, safeStars: true };

// clockwise ring of track cells, index 0 = red's start square (6, 1), one in from the arm's tip
const RING = (() => {
  const ring = [];
  for (let c = 1; c <= 5; c++) ring.push([6, c]);      // left arm, top row
  for (let r = 5; r >= 0; r--) ring.push([r, 6]);      // top arm, left column
  ring.push([0, 7]);                                   // top arm, middle gate
  for (let r = 0; r <= 5; r++) ring.push([r, 8]);      // top arm, right column
  for (let c = 9; c <= 14; c++) ring.push([6, c]);     // right arm, top row
  ring.push([7, 14]);                                  // right arm, middle gate
  for (let c = 14; c >= 9; c--) ring.push([8, c]);     // right arm, bottom row
  for (let r = 9; r <= 14; r++) ring.push([r, 8]);     // bottom arm, right column
  ring.push([14, 7]);                                  // bottom arm, middle gate
  for (let r = 14; r >= 9; r--) ring.push([r, 6]);     // bottom arm, left column
  for (let c = 5; c >= 0; c--) ring.push([8, c]);      // left arm, bottom row
  ring.push([7, 0]);                                   // left arm, middle gate
  ring.push([6, 0]);                                   // the arm's tip, just behind red's start
  return ring;
})();

// home columns, entered from each arm's middle gate (rel 50 -> rel 51)
const HOME_COL = {
  red: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  green: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  yellow: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
  blue: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
};

const CENTER = [7, 7];
// which side of the centre each colour finishes on
const CENTER_OFFSET = { red: [-1, 0], green: [0, -1], yellow: [1, 0], blue: [0, 1] };

// [row, col] of each 6x6 home yard's top-left corner
const YARD_ORIGIN = { red: [0, 0], green: [0, 9], yellow: [9, 9], blue: [9, 0] };

// Resting spots for the 4 tokens still in the yard: board points, [y, x], one unit either side
// of the yard's own centre.
const YARD_SLOTS = {
  red: [[2, 2], [2, 4], [4, 2], [4, 4]],
  green: [[2, 11], [2, 13], [4, 11], [4, 13]],
  yellow: [[11, 11], [11, 13], [13, 11], [13, 13]],
  blue: [[11, 2], [11, 4], [13, 2], [13, 4]],
};

function absTrack(color, rel) {
  return (START[color] + rel) % TRACK;
}

function cellPoint(cell) {
  return { x: cell[1] + 0.5, y: cell[0] + 0.5 };
}

// Centre of the cell a token sits on; yard tokens sit on their own slot.
function pointAt(color, rel, token) {
  if (rel < 0) return { x: YARD_SLOTS[color][token][1], y: YARD_SLOTS[color][token][0] };
  if (rel < LAP) return cellPoint(RING[absTrack(color, rel)]);
  if (rel < FINISH) return cellPoint(HOME_COL[color][rel - LAP]);
  const off = CENTER_OFFSET[color];
  return { x: CENTER[1] + 0.5 + off[0] * 0.8, y: CENTER[0] + 0.5 + off[1] * 0.8 };
}

function isSafe(state, abs) {
  return STARTS.has(abs) || (state.rules.safeStars && SAFE.has(abs));
}

function createState(order, rules = {}) {
  const tokens = {};
  for (const c of COLORS) tokens[c] = [-1, -1, -1, -1];
  return { order: order.slice(), turn: order[0], tokens, sixes: 0, finishOrder: [], rules: { ...DEFAULT_RULES, ...rules } };
}

function hasWon(state, color) {
  return state.tokens[color].every(p => p === FINISH);
}

function legalMoves(state, roll) {
  const color = state.turn;
  const moves = [];
  state.tokens[color].forEach((from, token) => {
    if (from === FINISH) return;
    if (from < 0) {
      if (roll === 6) moves.push({ color, token, from, to: 0 });
      return;
    }
    const to = from + roll;
    // the centre needs the exact roll
    if (to > FINISH) return;
    moves.push({ color, token, from, to });
  });
  return moves;
}

function applyMove(state, move, roll) {
  const tokens = {};
  for (const c of COLORS) tokens[c] = state.tokens[c].slice();
  const next = {
    order: state.order, tokens, sixes: state.sixes,
    finishOrder: state.finishOrder.slice(), turn: state.turn, rules: state.rules,
  };
  tokens[move.color][move.token] = move.to;
  const captured = [];
  if (move.to < LAP) {
    const abs = absTrack(move.color, move.to);
    if (!isSafe(state, abs)) {
      for (const c of state.order) {
        if (c === move.color) continue;
        const rel = (abs - START[c] + TRACK) % TRACK;
        if (rel >= LAP) continue; // the square behind a colour's start: its pawns never stand there
        // two or more tokens of one colour share the square as a block: nothing there can be taken
        const there = [];
        state.tokens[c].forEach((p, t) => { if (p === rel) there.push(t); });
        if (there.length === 1) { tokens[c][there[0]] = -1; captured.push({ color: c, token: there[0] }); }
      }
    }
  }
  const finished = move.to === FINISH;
  if (finished && !next.finishOrder.includes(move.color) && hasWon(next, move.color)) {
    next.finishOrder.push(move.color);
  }
  return {
    state: next, captured, finished,
    extraRoll: roll === 6 || (state.rules.captureBonus && captured.length > 0) || (state.rules.homeBonus && finished),
  };
}

// Three sixes in a row forfeit the roll: no move is made for the third six.
function isForfeit(state, roll) {
  return state.rules.threeSixes && roll === 6 && state.sixes >= 2;
}

// result may be null when no move was made (forfeit or no legal move).
function endTurn(state, roll, result) {
  // a player whose last token just came home gets no bonus roll: pass on
  if (hasWon(state, state.turn)) return advance(state, 0);
  if (roll === 6) {
    if (isForfeit(state, roll)) return advance(state, 0);
    return { ...state, sixes: state.sixes + 1 };
  }
  if (result && result.extraRoll) return { ...state, sixes: 0 };
  return advance(state, 0);
}

// Next colour in order that has not finished all four tokens.
function advance(state, sixes) {
  let i = state.order.indexOf(state.turn);
  for (let n = 0; n < state.order.length; n++) {
    i = (i + 1) % state.order.length;
    if (!hasWon(state, state.order[i])) return { ...state, turn: state.order[i], sixes };
  }
  return { ...state, sixes };
}

function progress(state, color) {
  return state.tokens[color].reduce((sum, p) => sum + (p < 0 ? 0 : p + 1), 0);
}

// seats for smaller games sit on opposite corners
const SEATS = { 2: ['red', 'yellow'], 3: ['red', 'green', 'yellow'], 4: COLORS.slice() };

// true when every legal move lands on the same square, so the player need not choose
function allEquivalent(moves) {
  return moves.length > 0 && moves.every(m => m.to === moves[0].to);
}

const Rules = {
  COLORS, TRACK, LAP, HOME, FINISH, START, SAFE, DEFAULT_RULES, RING, HOME_COL, CENTER, CENTER_OFFSET,
  YARD_ORIGIN, YARD_SLOTS, SEATS,
  absTrack, pointAt, isSafe, createState, hasWon, legalMoves, applyMove, isForfeit, endTurn, progress,
  allEquivalent,
};

if (typeof module !== 'undefined') module.exports = Rules; else window.Rules = Rules;
