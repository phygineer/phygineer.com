/* Pure Snakes & Ladders rules: board geometry, layouts, roll resolution and turn flow.
   No DOM, no randomness of its own — every random choice takes an `rng` function. */

const SIZE = 10; // board is 10x10
const LAST = 100;

/* Classic board: 8 ladders and 8 snakes (foot -> top / head -> tail), designed so the
   ladders occupy one row each (rows 1-8) while all but one snake drops 1-2 rows; the single
   long snake (85 -> 36) runs the free column-4 corridor, so bodies barely overlap. */
const CLASSIC = {
  ladders: [[4, 25], [12, 30], [23, 39], [35, 55], [48, 67], [57, 78], [61, 79], [72, 93]],
  snakes: [[19, 2], [33, 13], [60, 40], [70, 49], [95, 74], [97, 84], [81, 80], [85, 36]],
};

/* Square number <-> row (1 = bottom row) / column (0 = left). Odd rows run left->right. */
function rc(square) {
  const i = square - 1;
  const row = Math.floor(i / SIZE) + 1;
  const k = i % SIZE;
  const col = row % 2 === 1 ? k : SIZE - 1 - k;
  return { row, col };
}

function squareAt(row, col) {
  const k = row % 2 === 1 ? col : SIZE - 1 - col;
  return (row - 1) * SIZE + k + 1;
}

/** Center of a square in SVG board coords (100-unit board, y pointing down). */
function centre(square) {
  const { row, col } = rc(square);
  return { x: col * SIZE + 5, y: (SIZE - row) * SIZE + 5 };
}

/** Maps of feet->tops and heads->tails for a layout. */
function layoutMaps(layout) {
  return {
    feet: new Map(layout.ladders),
    heads: new Map(layout.snakes),
  };
}

/**
 * Apply a dice roll. Returns the resolved move:
 *   path: squares hopped through, starting at `from` (up to 100, back down on bounce)
 *   jump: null, or {kind:'ladder'|'snake', from, to, points} with `points` a list of
 *         fractional {x,y} sample points along the snake/ladder for animation
 *   final, win.
 */
function applyRoll(from, roll, layout, exactFinish) {
  const target = from + roll;
  const bounced = exactFinish && target > LAST;
  const land = bounced ? 2 * LAST - target : Math.min(target, LAST);
  const path = [from];
  if (bounced) {
    for (let s = from + 1; s <= LAST; s++) path.push(s);
    for (let s = LAST - 1; s >= land; s--) path.push(s);
  } else {
    for (let s = from + 1; s <= land; s++) path.push(s);
  }

  const { feet, heads } = layoutMaps(layout);
  let jump = null;
  if (land < LAST) {
    if (heads.has(land)) jump = { kind: 'snake', from: land, to: heads.get(land) };
    else if (feet.has(land)) jump = { kind: 'ladder', from: land, to: feet.get(land) };
  }
  if (jump) {
    jump.points = jumpPathPoints(jump);
  }
  const final = jump ? jump.to : land;
  return { from, roll, path, bounced, land, jump, final, win: final === LAST };
}

/* Sample points along a jump, in drawing coords (x, y-down). */
function jumpPathPoints(jump) {
  const a = centre(jump.from);
  const b = centre(jump.to);
  const steps = 10;
  const points = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    points.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return points;
}

/* A die value from an rng in [0,1). */
function rollDie(rng) {
  return 1 + Math.floor(rng() * 6);
}

/* Next player index; an extra roll stays with the same player. */
function nextIndex(index, count, again) {
  return again ? index : (index + 1) % count;
}

/** Validate a layout structurally. Returns a list of problems (empty when valid). */
function validateLayout(layout) {
  const bad = [];
  const used = new Set([1, LAST]);
  const claim = (square, what) => {
    if (square < 2 || square > LAST) bad.push(`${what} out of range: ${square}`);
    else if (used.has(square)) bad.push(`${what} overlaps another endpoint: ${square}`);
    else used.add(square);
  };
  layout.ladders.forEach(([f, t]) => {
    claim(f, 'ladder foot');
    claim(t, 'ladder top');
    if (rc(t).row <= rc(f).row) bad.push(`ladder ${f}->${t} does not climb a row`);
  });
  layout.snakes.forEach(([h, t]) => {
    claim(h, 'snake head');
    claim(t, 'snake tail');
    if (h === LAST) bad.push('snake head on 100');
    if (rc(t).row >= rc(h).row) bad.push(`snake ${h}->${t} does not drop a row`);
  });
  return bad;
}

/**
 * Random layout with an rng: 7-9 ladders and 7-9 snakes, every endpoint distinct,
 * nothing on square 1, no snake head on 100, ladders climb and snakes drop at least a row.
 */
function randomLayout(rng) {
  for (let attempt = 0; attempt < 500; attempt++) {
    const built = attemptLayout(rng);
    if (built) return built;
  }
  return CLASSIC; // unreachable in practice with a real rng
}

function attemptLayout(rng) {
  const used = new Set([1, LAST]);
  const ladders = [];
  const snakes = [];
  const laddersWanted = 7 + Math.floor(rng() * 3);
  const snakesWanted = 7 + Math.floor(rng() * 3);
  for (let i = 0; i < laddersWanted; i++) {
    const pair = pickUphill(rng, used);
    if (!pair) return null;
    ladders.push(pair);
  }
  for (let i = 0; i < snakesWanted; i++) {
    const pair = pickDownhill(rng, used);
    if (!pair) return null;
    snakes.push(pair);
  }
  return { ladders, snakes };
}

/* Find a ladder foot/top pair both free. The top starts on the next row up. */
function pickUphill(rng, used) {
  for (let t = 0; t < 100; t++) {
    const foot = 2 + Math.floor(rng() * 98); // 2..99
    const { row } = rc(foot);
    if (row >= SIZE) continue; // top row has nowhere to climb
    const lo = row * SIZE + 1; // first square of the next row
    const top = lo + Math.floor(rng() * (LAST - lo + 1));
    if (used.has(foot) || used.has(top)) continue;
    used.add(foot);
    used.add(top);
    return [foot, top];
  }
  return null;
}

/* Find a free snake head/tail pair. The tail ends on or above the row below the head. */
function pickDownhill(rng, used) {
  for (let t = 0; t < 100; t++) {
    const head = 2 + Math.floor(rng() * 98); // 2..99, never 100
    const { row } = rc(head);
    if (row < 2) continue;
    const hi = (row - 1) * SIZE; // last square of the row below
    const tail = 2 + Math.floor(rng() * (hi - 1));
    if (used.has(head) || used.has(tail)) continue;
    used.add(head);
    used.add(tail);
    return [head, tail];
  }
  return null;
}

const Rules = {
  SIZE,
  LAST,
  CLASSIC,
  rc,
  squareAt,
  centre,
  layoutMaps,
  applyRoll,
  jumpPathPoints,
  rollDie,
  nextIndex,
  validateLayout,
  randomLayout,
};

if (typeof module !== 'undefined') module.exports = Rules; else window.Rules = Rules;
