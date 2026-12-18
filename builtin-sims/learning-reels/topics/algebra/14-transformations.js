Reels.chapter('algebra', {
  id: 'transformations',
  title: 'Transforming graphs',
  summary: 'Shifts, stretches, reflections',
  cards: [
    {
      t: 'One rule moves every graph',
      b: "Learn the transformations once and they work on every function: lines, parabolas, roots, exponentials and trig functions.\n\n`y = a·f(b(x − h)) + k`",
    },
    {
      t: 'Vertical shift: + k',
      b: "`f(x) + k` moves the whole graph **up** by k (down if k is negative).",
      graph: { fns: [{ f: 'x*x', label: '`x²`', color: '#6b6b73', dashed: true }, { f: 'x*x + k', label: '`x² + k`' }], params: { k: [-5, 5, 0.5, 2] }, x: [-5, 5], y: [-6, 8] },
    },
    {
      t: 'Horizontal shift: x − h',
      b: "`f(x − h)` moves the graph **right** by h. The minus sign means `(x − 3)` shifts right, which surprises many people.",
      graph: { fns: [{ f: 'x*x', label: '`x²`', color: '#6b6b73', dashed: true }, { f: '(x-h)**2', label: '`(x − h)²`' }], params: { h: [-4, 4, 0.5, 2] }, x: [-6, 6], y: [-2, 8] },
      more: "Why right? The new graph reaches the old graph's height at x = 0 only when x − h = 0, that is when x = h. Every feature arrives h units later.",
    },
    {
      t: 'Vertical stretch: a·f(x)',
      b: "Multiplying the output by a stretches the graph vertically (|a| > 1) or squashes it (|a| < 1). A negative a flips it upside down.",
      graph: { fns: [{ f: 'sin(x)', label: '`sin x`', color: '#6b6b73', dashed: true }, { f: 'a*sin(x)', label: '`a·sin x`' }], params: { a: [-3, 3, 0.25, 2] }, x: [-7, 7], y: [-4, 4] },
    },
    {
      t: 'Horizontal stretch: f(bx)',
      b: "Multiplying the input by b **squeezes** the graph horizontally by a factor of b. Bigger b gives faster wiggles.",
      graph: { fns: [{ f: 'sin(x)', label: '`sin x`', color: '#6b6b73', dashed: true }, { f: 'sin(b*x)', label: '`sin(bx)`' }], params: { b: [0.25, 4, 0.25, 2] }, x: [-7, 7], y: [-2, 2] },
    },
    {
      t: 'Reflections',
      b: "`−f(x)` reflects the graph across the **x-axis** (up and down swap). `f(−x)` reflects it across the **y-axis** (left and right swap).",
      graph: { fns: [{ f: '2**x', label: '`2ˣ`' }, { f: '-(2**x)', label: '`−2ˣ`', color: '#60a5fa' }, { f: '2**(-x)', label: '`2⁻ˣ`', color: '#f472b6' }], x: [-4, 4], y: [-8, 8] },
    },
    {
      t: 'All together',
      b: "Combine them all and watch how each slider changes one thing about the shape.",
      graph: { fns: [{ f: 'abs(x)', color: '#6b6b73', dashed: true }, { f: 'a*abs(b*(x-h)) + k', label: '`a·|b(x − h)| + k`' }], params: { a: [-2, 2, 0.25, 1], b: [0.25, 3, 0.25, 1], h: [-4, 4, 0.5, 1], k: [-4, 4, 0.5, -2] }, points: [['h', 'k', '(h, k)']], x: [-7, 7], y: [-6, 6] },
    },
    {
      t: 'Order matters',
      b: "To graph `y = 2(x + 1)² − 3` from `y = x²`:\n\n1. Shift left by 1.\n2. Stretch vertically by 2.\n3. Shift down by 3.\n\nThe vertex goes from (0, 0) to (−1, −3).",
    },
    {
      t: 'Reading a transformation',
      b: "`y = −√(x − 4) + 1` is `√x` shifted right 4, flipped upside down, then shifted up 1. It starts at (4, 1) and heads downwards.",
      graph: { fns: [{ f: 'sqrt(x)', color: '#6b6b73', dashed: true }, { f: '-sqrt(x-4) + 1', label: '`−√(x − 4) + 1`' }], x: [-1, 12], y: [-4, 4], points: [[4, 1, '(4, 1)']] },
    },
    {
      t: 'Even and odd, revisited',
      b: "If `f(−x) = f(x)` (even), reflecting across the y-axis changes nothing. If `f(−x) = −f(x)` (odd), reflecting across both axes changes nothing.",
    },
    {
      t: 'Where to go next',
      b: "You now have the core of algebra: expressions, equations, functions and their graphs. Natural next steps are **trigonometry**, then **calculus**, which studies rates of change (slopes of curves) and accumulation (areas).\n\nSwitch to **Mix** at the top to review everything in an endless shuffle.",
    },
    {
      quiz: {
        ask: 'How does `y = (x + 2)²` relate to `y = x²`?',
        options: ['Shifted right 2', 'Shifted left 2', 'Shifted up 2', 'Stretched by 2'],
        answer: 1,
        why: '`x + 2 = x − (−2)`, so h = −2: a shift to the left.',
      },
    },
    {
      quiz: {
        ask: 'Which equation is `|x|` flipped upside down and moved up 3?',
        options: ['`|x| − 3`', '`−|x| + 3`', '`|−x| + 3`', '`−|x + 3|`'],
        answer: 1,
        why: 'A minus sign outside reflects across the x-axis, and + 3 outside shifts the graph up.',
      },
    },
    {
      quiz: {
        ask: 'Compared with `sin x`, the graph of `sin(3x)`…',
        options: ['is 3 times taller', 'repeats 3 times as often', 'is shifted 3 right', 'is flipped'],
        answer: 1,
        why: 'Multiplying the input squeezes the graph horizontally, so each cycle is one third as long.',
      },
    },
  ],
});
