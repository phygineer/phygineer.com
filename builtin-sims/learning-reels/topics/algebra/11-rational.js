Reels.chapter('algebra', {
  id: 'rational',
  title: 'Rational & radical functions',
  summary: 'Asymptotes, simplifying, extraneous roots',
  cards: [
    {
      t: 'Rational expressions',
      b: "A **rational expression** is one polynomial divided by another, such as `(x + 1)/(x − 2)`. It is undefined wherever the denominator is zero.",
    },
    {
      t: 'y = 1/x',
      b: "As x approaches 0, 1/x shoots off to ±∞. That is a **vertical asymptote**. As x grows huge, 1/x approaches 0, a **horizontal asymptote**. The curve gets ever closer to both lines but never reaches them.",
      graph: { fns: [{ f: '1/x', label: '`y = 1/x`' }], x: [-6, 6], y: [-5, 5] },
    },
    {
      t: 'Shifting the asymptotes',
      b: "`y = 1/(x − h) + k` moves the vertical asymptote to x = h and the horizontal one to y = k.",
      graph: { fns: [{ f: '1/(x-h) + k', label: '`y = 1/(x − h) + k`' }, { f: 'k', color: '#6b6b73', dashed: true }], params: { h: [-4, 4, 0.5, 2], k: [-3, 3, 0.5, 1] }, x: [-7, 7], y: [-6, 6] },
    },
    {
      t: 'Simplifying',
      b: "Factor the top and the bottom, then cancel **factors** (never individual terms).\n\n`(x² − 9)/(x + 3) = (x − 3)(x + 3)/(x + 3) = x − 3`, valid for x ≠ −3.",
      more: "Cancelling a factor leaves a **hole** in the graph rather than an asymptote. The simplified line `y = x − 3` is missing the single point at x = −3.",
    },
    {
      t: "Don't cancel terms",
      b: "`(x + 5)/5` is **not** x. You may only cancel something that multiplies the whole numerator and the whole denominator.",
    },
    {
      t: 'Multiplying and dividing',
      b: "Multiply tops and bottoms, factoring first so that you can cancel. To divide, flip the second fraction and multiply.\n\n`(x/(x + 1)) ÷ (x²/(x + 1)) = (x/(x + 1)) · ((x + 1)/x²) = 1/x`",
    },
    {
      t: 'Adding rational expressions',
      b: "Find a common denominator, exactly as with numbers.\n\n`1/x + 1/(x + 1) = (x + 1)/(x(x + 1)) + x/(x(x + 1)) = (2x + 1)/(x(x + 1))`",
    },
    {
      t: 'Solving rational equations',
      b: "Multiply both sides by the common denominator to clear the fractions, solve, then **check** that no answer makes a denominator zero.\n\n`3/x + 1 = 4` → `3 + x = 4x` → `x = 1` ✓",
    },
    {
      t: 'Extraneous solutions',
      b: "`x/(x − 2) = 2/(x − 2)` → `x = 2`, but x = 2 makes the denominator zero. That answer is **extraneous**, so the equation has no solution.",
    },
    {
      t: 'Square root functions',
      b: "`y = √(x − h) + k` starts at the point (h, k) and grows ever more slowly.",
      graph: { fns: [{ f: 'sqrt(x - h) + k', label: '`y = √(x − h) + k`' }], params: { h: [-4, 4, 0.5, -2], k: [-3, 3, 0.5, 0] }, points: [['h', 'k', 'start']], x: [-6, 8], y: [-4, 5] },
    },
    {
      t: 'Solving radical equations',
      b: "Isolate the radical, square both sides, solve, then **check**, because squaring can create false answers.\n\n`√(x + 3) = x − 3` → `x + 3 = x² − 6x + 9` → `x² − 7x + 6 = 0` → x = 6 or x = 1.\n\nChecking: x = 6 gives 3 = 3 ✓, but x = 1 gives 2 = −2 ✗.",
    },
    {
      t: 'Inverse variation',
      b: "y varies **inversely** with x when `y = k/x`: double x and y halves. For a fixed distance, speed and travel time vary inversely.",
    },
    {
      quiz: {
        ask: 'Simplify `(x² − 4)/(x − 2)`.',
        options: ['x − 2', 'x + 2', 'x² − 2', 'It cannot be simplified'],
        answer: 1,
        why: 'Factor the top as (x − 2)(x + 2), then cancel the (x − 2), for x ≠ 2.',
      },
    },
    {
      quiz: {
        ask: 'Where is the vertical asymptote of `y = 3/(x + 4)`?',
        options: ['x = 4', 'x = −4', 'y = 3', 'x = 3'],
        answer: 1,
        why: 'The denominator is zero at x = −4.',
      },
    },
    {
      quiz: {
        ask: 'Solve `√(2x + 1) = 3`.',
        options: ['x = 1', 'x = 4', 'x = 5', 'No solution'],
        answer: 1,
        why: 'Square both sides: 2x + 1 = 9, so x = 4. Check: √9 = 3 ✓',
      },
    },
  ],
});
