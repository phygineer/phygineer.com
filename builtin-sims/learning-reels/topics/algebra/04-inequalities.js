Reels.chapter('algebra', {
  id: 'inequalities',
  title: 'Inequalities',
  summary: 'Solving, flipping, graphing',
  cards: [
    {
      t: 'The four symbols',
      b: "`<` less than, `>` greater than, `≤` less than or equal to, `≥` greater than or equal to. The open end of the symbol faces the bigger number: `3 < 8`.",
    },
    {
      t: 'Solving works like equations…',
      b: "Add, subtract, multiply or divide both sides by the same number.\n\n`2x + 3 < 11`\n`2x < 8`\n`x < 4`\n\nThe answer is a whole range of numbers, not just one.",
    },
    {
      t: '…except for one rule',
      b: "When you multiply or divide both sides by a **negative** number, flip the inequality sign.\n\n`−3x ≤ 12` → divide by −3 → `x ≥ −4`",
      more: "Why? Multiplying by −1 mirrors the number line: 2 < 5, but −2 > −5. The order of every pair of numbers reverses, so the sign must too.",
    },
    {
      t: 'Seeing a solution on the graph',
      b: "`2x + 3 < 11` asks: where is the line **below** the height 11? Move the slider to see the boundary `x = (c − 3) ÷ 2` follow the target.",
      graph: { fns: [{ f: '2*x + 3', label: '`y = 2x + 3`' }, { f: 'c', label: '`y = c`', color: '#60a5fa' }], params: { c: [-3, 15, 1, 11] }, points: [['(c-3)/2', 'c', 'boundary']], x: [-5, 8], y: [-4, 16], readout: 'solution: x < {(c-3)/2}' },
    },
    {
      t: 'Graphing on a number line',
      b: "An **open** circle means the endpoint is excluded (< or >). A **filled** circle means it is included (≤ or ≥). Then shade the side where the solutions lie.\n\n`x < 4`: open circle at 4, shaded to the left.",
    },
    {
      t: 'Interval notation',
      b: "`x < 4` is written `(−∞, 4)`, and `x ≥ −2` is written `[−2, ∞)`. A round bracket excludes the endpoint and a square bracket includes it. Infinity always gets a round bracket.",
    },
    {
      t: 'Compound inequalities: and',
      b: "`−1 < 2x + 1 ≤ 7` means both conditions must hold. Do the same thing to all **three** parts:\n\n`−2 < 2x ≤ 6`\n`−1 < x ≤ 3`",
    },
    {
      t: 'Compound inequalities: or',
      b: "`x < −2 or x > 5` holds when **either** condition is true. On the number line it is two separate rays pointing away from each other.",
    },
    {
      t: 'Absolute value inequalities',
      b: "`|x| < 3` means \"within 3 of zero\": `−3 < x < 3`.\n`|x| > 3` means \"more than 3 away\": `x < −3 or x > 3`.",
      graph: { fns: [{ f: 'abs(x)', label: '`y = |x|`' }, { f: 'k', label: '`y = k`', color: '#60a5fa' }], params: { k: [0, 6, 0.5, 3] }, points: [['-k', 'k', ''], ['k', 'k', '']], x: [-7, 7], y: [-1, 7], readout: '|x| < {k}  ⇔  −{k} < x < {k}' },
    },
    {
      t: 'Solving |x − a| < b',
      b: "`|x − 5| < 2` means \"x is within 2 of 5\", so `3 < x < 7`. In general, `|x − a| < b` gives `a − b < x < a + b`.",
    },
    {
      t: 'Inequalities in real life',
      b: "\"You must be at least 120 cm tall\" → `h ≥ 120`\n\"Spend less than 50\" → `c < 50`\n\"Between 18 and 65 inclusive\" → `18 ≤ age ≤ 65`",
    },
    {
      quiz: {
        ask: 'Solve `−2x + 1 > 9`.',
        options: ['x > −4', 'x < −4', 'x > 4', 'x < 4'],
        answer: 1,
        why: 'Subtract 1: `−2x > 8`. Divide by −2 **and flip**: `x < −4`.',
      },
    },
    {
      quiz: {
        ask: 'Which interval means `x ≥ 3`?',
        options: ['(3, ∞)', '[3, ∞)', '(−∞, 3]', '[3, ∞]'],
        answer: 1,
        why: 'Square bracket because 3 is included; infinity always gets a round bracket.',
      },
    },
    {
      quiz: {
        ask: 'Solve `|x| ≤ 4`.',
        options: ['x ≤ 4', '−4 ≤ x ≤ 4', 'x ≤ −4 or x ≥ 4', 'x = ±4'],
        answer: 1,
        why: 'Being within 4 of zero means lying between −4 and 4, endpoints included.',
      },
    },
    {
      quiz: {
        ask: 'Solve `3 ≤ x + 2 < 7`.',
        options: ['1 ≤ x < 5', '5 ≤ x < 9', '1 < x ≤ 5', '3 ≤ x < 7'],
        answer: 0,
        why: 'Subtract 2 from all three parts: `1 ≤ x < 5`.',
      },
    },
  ],
});
