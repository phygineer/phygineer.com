Reels.chapter('algebra', {
  id: 'functions',
  title: 'Functions',
  summary: 'f(x), domain, range, composition, inverses',
  cards: [
    {
      t: 'A function is a machine',
      b: "A **function** takes an input and gives exactly **one** output. `f(x) = 2x + 1` means: take x, double it, add 1.\n\n`f(3) = 7` and `f(−1) = −1`.",
    },
    {
      t: 'Function notation',
      b: "`f(x)` is read \"f of x\". It is **not** f times x. You can put anything into the brackets:\n\n`f(a + 1) = 2(a + 1) + 1 = 2a + 3`",
    },
    {
      t: 'The graph of a function',
      b: "Every point on the graph is a pair `(x, f(x))`. Drag the slider to move along the curve and read off the output.",
      graph: { fns: [{ f: 'x*x/2 - 2', label: '`f(x) = x²/2 − 2`' }], params: { a: [-4, 4, 0.5, 2] }, points: [['a', 'a*a/2 - 2', 'f(a)']], x: [-5, 5], y: [-3, 7], readout: 'f({a}) = {a*a/2 - 2}' },
    },
    {
      t: 'The vertical line test',
      b: "A curve is the graph of a function only if every vertical line crosses it **at most once**. A circle fails the test: one x would give two y values.",
    },
    {
      t: 'Domain',
      b: "The **domain** is the set of inputs a function accepts. Watch for two things that break: dividing by zero, and square roots of negative numbers.\n\n`f(x) = 1/(x − 2)` has domain x ≠ 2.\n`g(x) = √(x + 3)` has domain x ≥ −3.",
    },
    {
      t: 'Range',
      b: "The **range** is the set of outputs the function actually produces. `f(x) = x²` accepts every real number, but its outputs are only `y ≥ 0`.",
      graph: { fns: [{ f: 'x*x', label: '`y = x²`, range y ≥ 0' }], x: [-4, 4], y: [-2, 9] },
    },
    {
      t: 'Composition',
      b: "`(f ∘ g)(x) = f(g(x))`: apply g first, then f.\n\nWith `f(x) = x²` and `g(x) = x + 1`:\n`f(g(x)) = (x + 1)²`, but `g(f(x)) = x² + 1`. The order matters.",
    },
    {
      t: 'Inverse functions',
      b: "The inverse `f⁻¹` undoes f: if `f(3) = 7`, then `f⁻¹(7) = 3`. To find it, swap x and y, then solve for y.\n\n`y = 2x + 1` → `x = 2y + 1` → `f⁻¹(x) = (x − 1)/2`",
    },
    {
      t: 'Inverses mirror across y = x',
      b: "The graph of an inverse is the original graph **reflected** in the line `y = x`.",
      graph: { fns: [{ f: '2*x + 1', label: '`f(x) = 2x + 1`' }, { f: '(x - 1)/2', label: '`f⁻¹(x)`', color: '#60a5fa' }, { f: 'x', label: '`y = x`', color: '#6b6b73', dashed: true }], x: [-6, 6], y: [-6, 6] },
    },
    {
      t: 'Even and odd functions',
      b: "**Even**: `f(−x) = f(x)`, so the graph is symmetric about the y-axis (like x²).\n**Odd**: `f(−x) = −f(x)`, so it is symmetric about the origin (like x³).",
      graph: { fns: [{ f: 'x*x', label: 'even: `x²`' }, { f: 'x*x*x/3', label: 'odd: `x³/3`', color: '#60a5fa' }], x: [-4, 4], y: [-6, 6] },
    },
    {
      t: 'Piecewise functions',
      b: "A piecewise function uses different rules for different inputs. Absolute value is one:\n\n`|x| = x` when x ≥ 0, and `|x| = −x` when x < 0.",
    },
    {
      t: 'Increasing and decreasing',
      b: "A function is **increasing** where its graph rises from left to right, and **decreasing** where it falls. The turning points in between are local maxima and minima.",
      graph: { fns: [{ f: 'x*x*x/4 - 3*x', label: '`x³/4 − 3x`' }], x: [-5, 5], y: [-7, 7], points: [[-2, 4, 'max'], [2, -4, 'min']] },
    },
    {
      quiz: {
        ask: 'If `f(x) = 3x − 4`, what is `f(−2)`?',
        options: ['−10', '2', '−2', '10'],
        answer: 0,
        why: '`3(−2) − 4 = −6 − 4 = −10`.',
      },
    },
    {
      quiz: {
        ask: 'What is the domain of `f(x) = 1/(x + 5)`?',
        options: ['All real numbers', 'x ≠ 5', 'x ≠ −5', 'x > −5'],
        answer: 2,
        why: 'The denominator is zero when x = −5, so that one input is excluded.',
      },
    },
    {
      quiz: {
        ask: 'If `f(x) = x + 3` and `g(x) = 2x`, what is `f(g(4))`?',
        options: ['14', '11', '10', '24'],
        answer: 1,
        why: 'Inside first: g(4) = 8. Then f(8) = 11.',
      },
    },
    {
      quiz: {
        ask: 'Find the inverse of `f(x) = (x − 3)/2`.',
        options: ['`2x + 3`', '`2x − 3`', '`(x + 3)/2`', '`2/(x − 3)`'],
        answer: 0,
        why: 'Swap x and y: `x = (y − 3)/2`. Then `2x = y − 3`, so `y = 2x + 3`.',
      },
    },
  ],
});
