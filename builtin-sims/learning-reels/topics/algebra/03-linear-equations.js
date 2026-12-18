Reels.chapter('algebra', {
  id: 'linear-equations',
  title: 'Linear equations',
  summary: 'Solving for x, step by step',
  cards: [
    {
      t: 'An equation is a balance',
      b: "Whatever you do to one side, do to the other, and the two sides stay equal. Solving means getting x alone on one side.",
    },
    {
      t: 'One-step equations',
      b: "Undo the operation with its opposite.\n\n`x + 7 = 12` → subtract 7 → `x = 5`\n`4x = 28` → divide by 4 → `x = 7`\n`x/3 = 5` → multiply by 3 → `x = 15`",
    },
    {
      t: 'Two-step equations',
      b: "Undo addition and subtraction first, then multiplication and division: the reverse of the order of operations.\n\n`3x + 5 = 20`\n`3x = 15`\n`x = 5`",
    },
    {
      t: 'Always check your answer',
      b: "Substitute the answer back into the **original** equation.\n\n`3(5) + 5 = 15 + 5 = 20` ✓",
    },
    {
      t: 'Variables on both sides',
      b: "Collect the x-terms on one side and the numbers on the other.\n\n`5x − 4 = 2x + 11`\n`3x − 4 = 11` (subtract 2x)\n`3x = 15` (add 4)\n`x = 5`",
    },
    {
      t: 'Equations with parentheses',
      b: "Distribute first, then solve as usual.\n\n`2(x − 3) = x + 4`\n`2x − 6 = x + 4`\n`x = 10`",
    },
    {
      t: 'Clearing fractions',
      b: "Multiply every term by the least common denominator so that the fractions disappear.\n\n`x/2 + x/3 = 10` → multiply by 6 → `3x + 2x = 60` → `x = 12`",
    },
    {
      t: 'Solving = finding where lines meet',
      b: "Solving `2x + 1 = 7` is the same as asking where the line `y = 2x + 1` reaches the height `y = 7`. Move the slider to change the target and watch the solution move.",
      graph: { fns: [{ f: '2*x + 1', label: '`y = 2x + 1`' }, { f: 'c', label: '`y = c`', color: '#60a5fa' }], params: { c: [-5, 11, 1, 7] }, points: [['(c-1)/2', 'c', 'solution']], x: [-4, 8], y: [-6, 12], readout: 'x = (c − 1) ÷ 2 = {(c-1)/2}' },
    },
    {
      t: 'No solution',
      b: "Sometimes the x-terms cancel and leave something false, such as `x + 2 = x + 5` → `2 = 5`. Then **no** value of x works: the lines are parallel and never meet.",
    },
    {
      t: 'Infinitely many solutions',
      b: "If everything cancels into something true, as in `2(x + 1) = 2x + 2` → `2 = 2`, then **every** x works. The two sides are the same expression written differently.",
    },
    {
      t: 'Rearranging formulas',
      b: "The same moves solve for any letter. From the perimeter formula `P = 2l + 2w`, solve for w:\n\n`P − 2l = 2w`\n`w = (P − 2l)/2`",
    },
    {
      t: 'Word problems: a recipe',
      b: "1. Name the unknown (let x be …).\n2. Write an equation from the sentences.\n3. Solve it.\n4. Check that the answer makes sense in the story.\n\n\"A taxi charges 3 plus 2 per km. The fare was 19.\" → `3 + 2x = 19` → `x = 8` km.",
    },
    {
      quiz: {
        ask: 'Solve `4x − 7 = 13`.',
        options: ['x = 1.5', 'x = 5', 'x = 20', 'x = 6'],
        answer: 1,
        why: 'Add 7: `4x = 20`. Divide by 4: `x = 5`.',
      },
    },
    {
      quiz: {
        ask: 'Solve `3(x + 2) = 2x + 10`.',
        options: ['x = 4', 'x = 8', 'x = 16', 'x = 2'],
        answer: 0,
        why: '`3x + 6 = 2x + 10` → `x = 4`. Check: 3(6) = 18 and 2(4) + 10 = 18 ✓',
      },
    },
    {
      quiz: {
        ask: 'How many solutions does `2x + 3 = 2x − 1` have?',
        options: ['One', 'None', 'Infinitely many', 'Two'],
        answer: 1,
        why: 'Subtracting 2x leaves `3 = −1`, which is false whatever x is. The lines are parallel.',
      },
    },
    {
      quiz: {
        ask: 'Solve `x/4 − 1 = 2`.',
        options: ['x = 4', 'x = 12', 'x = 3/4', 'x = 8'],
        answer: 1,
        why: 'Add 1: `x/4 = 3`. Multiply by 4: `x = 12`.',
      },
    },
  ],
});
