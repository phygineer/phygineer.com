Reels.chapter('algebra', {
  id: 'polynomials',
  title: 'Polynomials & factoring',
  summary: 'Multiplying, special products, factoring',
  cards: [
    {
      t: 'What a polynomial is',
      b: "A sum of terms of the form `a·xⁿ`, where n is a whole number. The **degree** is the highest power.\n\n`4x³ − 2x + 7` has degree 3. `1/x` and `√x` are not polynomials.",
    },
    {
      t: 'Adding and subtracting',
      b: "Combine like terms. When subtracting, distribute the minus sign first.\n\n`(3x² + 2x) − (x² − 5x + 1) = 2x² + 7x − 1`",
    },
    {
      t: 'Multiplying: FOIL',
      b: "To multiply two binomials, multiply every term by every term: **F**irst, **O**uter, **I**nner, **L**ast.\n\n`(x + 3)(x + 5) = x² + 5x + 3x + 15 = x² + 8x + 15`",
    },
    {
      t: 'Square of a sum',
      b: "`(a + b)² = a² + 2ab + b²`, **not** `a² + b²`. The middle term is the one people forget.\n\n`(x + 4)² = x² + 8x + 16`",
      more: "Picture a square of side a + b. It splits into an a×a square, a b×b square, and two a×b rectangles. Those two rectangles are the 2ab.",
    },
    {
      t: 'Difference of squares',
      b: "`(a + b)(a − b) = a² − b²`. The middle terms cancel.\n\n`(x + 7)(x − 7) = x² − 49`\n\nThis also lets you multiply in your head: `21 × 19 = (20 + 1)(20 − 1) = 400 − 1 = 399`.",
    },
    {
      t: 'Factoring: take out the GCF first',
      b: "Always look for a common factor before anything else.\n\n`6x³ + 9x² = 3x²(2x + 3)`",
    },
    {
      t: 'Factoring x² + bx + c',
      b: "Find two numbers that **multiply to c** and **add to b**.\n\n`x² + 7x + 12`: 3 × 4 = 12 and 3 + 4 = 7, so the answer is `(x + 3)(x + 4)`.\n\n`x² − x − 6`: −3 × 2 = −6 and −3 + 2 = −1, so it is `(x − 3)(x + 2)`.",
    },
    {
      t: 'Factoring ax² + bx + c',
      b: "Use the **ac method**: find two numbers that multiply to ac and add to b, split the middle term with them, then group.\n\n`2x² + 7x + 3`: ac = 6, and 6 + 1 = 7.\n`2x² + 6x + x + 3 = 2x(x + 3) + 1(x + 3) = (2x + 1)(x + 3)`",
    },
    {
      t: 'Recognise the special forms',
      b: "`x² − 25 = (x − 5)(x + 5)` (difference of squares)\n`x² + 10x + 25 = (x + 5)²` (perfect square)\n`x² + 25` does **not** factor over the real numbers.",
    },
    {
      t: 'Factors are where the graph crosses zero',
      b: "If `p(x) = (x − 1)(x + 2)(x − 3)`, then p is 0 at x = 1, −2 and 3. Each factor `(x − r)` puts a **root** at r.",
      graph: { fns: [{ f: '(x-1)*(x+2)*(x-3)/2', label: '`(x − 1)(x + 2)(x − 3)/2`' }], x: [-4, 5], y: [-8, 8], points: [[1, 0, '1'], [-2, 0, '−2'], [3, 0, '3']] },
    },
    {
      t: 'End behaviour',
      b: "For large |x|, the leading term decides everything. An odd degree with a positive leading coefficient goes down on the left and up on the right. An even degree goes the same way on both sides.",
      graph: { fns: [{ f: 'a*x**n', label: '`y = a·xⁿ`' }], params: { n: [1, 6, 1, 3], a: [-1, 1, 2, 1] }, x: [-2, 2], y: [-5, 5] },
    },
    {
      t: 'Dividing polynomials',
      b: "Long division works just as it does with numbers. Dividing `x² + 5x + 6` by `x + 2` gives `x + 3` exactly, which confirms that `(x + 2)` is a factor.\n\nIf `p(r) = 0`, then `(x − r)` is a factor. This is the **factor theorem**.",
    },
    {
      quiz: {
        ask: 'Expand `(x − 3)²`.',
        options: ['x² − 9', 'x² + 9', 'x² − 6x + 9', 'x² − 6x − 9'],
        answer: 2,
        why: '`(a − b)² = a² − 2ab + b²`: x² − 6x + 9.',
      },
    },
    {
      quiz: {
        ask: 'Factor `x² − 5x + 6`.',
        options: ['(x − 2)(x − 3)', '(x + 2)(x + 3)', '(x − 1)(x − 6)', '(x + 1)(x − 6)'],
        answer: 0,
        why: 'You need numbers that multiply to 6 and add to −5: −2 and −3.',
      },
    },
    {
      quiz: {
        ask: 'Factor `4x² − 9`.',
        options: ['(2x − 3)²', '(2x + 3)(2x − 3)', '(4x − 3)(x + 3)', 'It does not factor'],
        answer: 1,
        why: 'A difference of squares: (2x)² − 3².',
      },
    },
    {
      quiz: {
        ask: 'What is the degree of `5x⁴ − x⁷ + 2`?',
        options: ['4', '5', '7', '2'],
        answer: 2,
        why: 'The degree is the highest power, whatever order the terms are written in.',
      },
    },
  ],
});
