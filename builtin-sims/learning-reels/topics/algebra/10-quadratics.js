Reels.chapter('algebra', {
  id: 'quadratics',
  title: 'Quadratics',
  summary: 'Parabolas, roots, the quadratic formula',
  cards: [
    {
      t: 'The parabola',
      b: "`y = ax² + bx + c` makes a U-shaped curve called a **parabola**. If a > 0 it opens up; if a < 0 it opens down. Play with all three numbers.",
      graph: { fns: [{ f: 'a*x*x + b*x + c', label: '`y = ax² + bx + c`' }], params: { a: [-2, 2, 0.1, 1], b: [-6, 6, 0.5, 0], c: [-6, 6, 0.5, -2] }, points: [['a === 0 ? NaN : -b/(2*a)', 'a === 0 ? NaN : c - b*b/(4*a)', 'vertex']], x: [-8, 8], y: [-8, 8], readout: 'vertex at x = −b/2a = {a === 0 ? NaN : -b/(2*a)}' },
    },
    {
      t: 'Vertex form',
      b: "`y = a(x − h)² + k` puts the vertex at (h, k), where you can read it straight off. h shifts the parabola sideways, k shifts it up and down, and a stretches it.",
      graph: { fns: [{ f: 'a*(x-h)**2 + k', label: '`y = a(x − h)² + k`' }], params: { a: [-2, 2, 0.25, 1], h: [-5, 5, 0.5, 2], k: [-5, 5, 0.5, -3] }, points: [['h', 'k', '(h, k)']], x: [-8, 8], y: [-8, 8] },
    },
    {
      t: 'Roots, zeros and x-intercepts',
      b: "The **roots** of `ax² + bx + c = 0` are where the parabola crosses the x-axis. A quadratic can have 2 roots, 1 root (touching the axis), or none (missing it entirely).",
    },
    {
      t: 'Solving by factoring',
      b: "If a product is zero, one of its factors must be zero.\n\n`x² − x − 12 = 0`\n`(x − 4)(x + 3) = 0`\n`x = 4` or `x = −3`",
    },
    {
      t: 'Solving by square roots',
      b: "When there is no x term, isolate x² and take the square root, remembering the **±**.\n\n`2x² − 18 = 0` → `x² = 9` → `x = ±3`",
    },
    {
      t: 'The quadratic formula',
      b: "It solves **every** quadratic `ax² + bx + c = 0`:\n\n`x = (−b ± √(b² − 4ac)) / 2a`\n\nFor `x² − 4x + 1 = 0`: `x = (4 ± √12)/2 = 2 ± √3`.",
      more: "The formula comes from completing the square on the general equation. The `−b/2a` part is the x-coordinate of the vertex, and the `± √…/2a` part is how far each root sits on either side of it.",
    },
    {
      t: 'The discriminant',
      b: "`D = b² − 4ac` tells you how many real roots there are before you solve anything.\n\nD > 0: two roots.\nD = 0: one repeated root.\nD < 0: no real roots.",
      graph: { fns: [{ f: 'x*x - 2*x + c', label: '`y = x² − 2x + c`' }], params: { c: [-4, 4, 0.25, -1] }, x: [-4, 6], y: [-6, 8], readout: 'D = 4 − 4c = {4 - 4*c}  →  {4-4*c > 0 ? 2 : 4-4*c === 0 ? 1 : 0} real roots' },
    },
    {
      t: 'Completing the square',
      b: "Rewrite `x² + bx` as a perfect square minus a correction: `x² + bx = (x + b/2)² − (b/2)²`.\n\n`x² + 6x + 5 = (x + 3)² − 9 + 5 = (x + 3)² − 4`\n\nThe vertex is (−3, −4).",
    },
    {
      t: 'Axis of symmetry',
      b: "A parabola is a mirror image of itself across the vertical line `x = −b/2a`. Both roots sit the same distance from that line.",
    },
    {
      t: 'Max and min problems',
      b: "The vertex is the highest or lowest point, which makes it the answer to \"maximum\" questions.\n\nA ball's height is `h = −5t² + 20t`. Its peak is at `t = −20/(2·−5) = 2` s, where `h = 20` m.",
      graph: { fns: [{ f: '-5*x*x + 20*x', label: '`h = −5t² + 20t`' }], x: [-0.5, 4.5], y: [-3, 24], points: [[2, 20, 'peak'], [0, 0, ''], [4, 0, 'lands']] },
    },
    {
      t: 'Sum and product of roots',
      b: "For `ax² + bx + c = 0`, the roots r₁ and r₂ satisfy:\n\n`r₁ + r₂ = −b/a` and `r₁ · r₂ = c/a`\n\nUse these to check your answers quickly.",
    },
    {
      quiz: {
        ask: 'Solve `x² + 2x − 15 = 0`.',
        options: ['x = 3 or x = −5', 'x = −3 or x = 5', 'x = 15', 'x = ±√15'],
        answer: 0,
        why: 'It factors as (x + 5)(x − 3) = 0.',
      },
    },
    {
      quiz: {
        ask: 'How many real roots does `x² + 4x + 5 = 0` have?',
        options: ['2', '1', '0', '4'],
        answer: 2,
        why: 'D = 16 − 20 = −4 < 0, so the parabola never touches the x-axis.',
      },
    },
    {
      quiz: {
        ask: 'What is the vertex of `y = 2(x + 1)² − 7`?',
        options: ['(1, −7)', '(−1, −7)', '(−1, 7)', '(2, −7)'],
        answer: 1,
        why: '`x + 1 = x − (−1)`, so h = −1 and k = −7.',
      },
    },
    {
      quiz: {
        ask: 'Where is the axis of symmetry of `y = x² − 8x + 3`?',
        options: ['x = 8', 'x = −4', 'x = 4', 'x = 3'],
        answer: 2,
        why: '`x = −b/2a = 8/2 = 4`.',
      },
    },
  ],
});
