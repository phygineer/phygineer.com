Reels.chapter('algebra', {
  id: 'systems',
  title: 'Systems of equations',
  summary: 'Graphing, substitution, elimination',
  cards: [
    {
      t: 'Two equations, two unknowns',
      b: "A **system** asks for values that make every equation true at once. With two lines, the solution is the point where they **cross**.",
      graph: { fns: [{ f: '2*x - 1', label: '`y = 2x − 1`' }, { f: '-x + 5', label: '`y = −x + 5`', color: '#60a5fa' }], points: [[2, 3, '(2, 3)']], x: [-3, 7], y: [-4, 8] },
    },
    {
      t: 'Move a line, move the solution',
      b: "Change the second line's intercept and watch the crossing point slide along the first line.",
      graph: { fns: [{ f: '2*x - 1', label: '`y = 2x − 1`' }, { f: '-x + c', label: '`y = −x + c`', color: '#60a5fa' }], params: { c: [-4, 10, 0.5, 5] }, points: [['(c+1)/3', '2*(c+1)/3 - 1', 'solution']], x: [-4, 8], y: [-6, 10], readout: 'x = {(c+1)/3}, y = {2*(c+1)/3 - 1}' },
    },
    {
      t: 'Substitution',
      b: "Solve one equation for a variable, then substitute that into the other.\n\n`y = 2x − 1` and `x + y = 5`\n`x + (2x − 1) = 5` → `3x = 6` → `x = 2`\nThen `y = 2(2) − 1 = 3`.",
    },
    {
      t: 'Elimination',
      b: "Add or subtract the equations so that one variable cancels out.\n\n`3x + 2y = 16`\n`x − 2y = 0`\nAdd them: `4x = 16` → `x = 4`, and then `y = 2`.",
    },
    {
      t: 'Scaling before eliminating',
      b: "If nothing cancels yet, multiply one or both equations first.\n\n`2x + 3y = 12`\n`4x − y = 10` → multiply by 3 → `12x − 3y = 30`\nAdd to the first: `14x = 42` → `x = 3`, then `y = 2`.",
    },
    {
      t: 'Which method?',
      b: "Use **substitution** when a variable is already alone, or has a coefficient of 1. Use **elimination** when the coefficients line up. **Graphing** shows the picture but is rarely exact.",
    },
    {
      t: 'No solution: parallel lines',
      b: "If the equations reduce to something false, such as `0 = 7`, the lines are parallel and never meet. The system is **inconsistent**.",
      graph: { fns: [{ f: 'x + 1', label: '`y = x + 1`' }, { f: 'x - 3', label: '`y = x − 3`', color: '#60a5fa' }], x: [-5, 5], y: [-6, 6] },
    },
    {
      t: 'Infinitely many: the same line',
      b: "If the equations reduce to something always true, such as `0 = 0`, they describe the **same line**, and every point on it is a solution.\n\n`y = 2x + 1` and `4x − 2y = −2` are the same line in disguise.",
    },
    {
      t: 'Checking a solution',
      b: "Substitute into **both** original equations. (2, 3) in `y = 2x − 1`: 3 = 3 ✓. In `x + y = 5`: 5 = 5 ✓.",
    },
    {
      t: 'Word problem: mixture',
      b: "Tickets cost 5 for children and 8 for adults. 30 tickets sold for 186.\n\n`c + a = 30`\n`5c + 8a = 186`\n\nSubstitute `c = 30 − a`: `150 − 5a + 8a = 186` → `3a = 36` → a = 12 adults and c = 18 children.",
    },
    {
      t: 'Three unknowns',
      b: "Three variables need three equations. Use elimination twice to turn the system into two equations in two unknowns, then solve as before. Each equation is now a plane in 3D, and the solution is the point where all three planes meet.",
    },
    {
      quiz: {
        ask: 'Solve: `x + y = 10` and `x − y = 4`.',
        options: ['(7, 3)', '(3, 7)', '(6, 4)', '(5, 5)'],
        answer: 0,
        why: 'Add the equations: 2x = 14, so x = 7 and y = 3.',
      },
    },
    {
      quiz: {
        ask: 'How many solutions does `y = 3x + 2`, `y = 3x − 1` have?',
        options: ['One', 'None', 'Infinitely many', 'Two'],
        answer: 1,
        why: 'Same slope, different intercepts: parallel lines that never meet.',
      },
    },
    {
      quiz: {
        ask: 'Solve: `y = x + 1` and `2x + y = 10`.',
        options: ['(3, 4)', '(4, 3)', '(2, 6)', '(9/2, 1)'],
        answer: 0,
        why: 'Substitute: `2x + x + 1 = 10` → `x = 3`, then y = 4.',
      },
    },
  ],
});
