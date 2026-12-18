Reels.chapter('algebra', {
  id: 'lines',
  title: 'Lines & slope',
  summary: 'y = mx + b, slope, parallel and perpendicular',
  cards: [
    {
      t: 'Slope: rise over run',
      b: "Slope measures steepness: how much y changes for every step of 1 in x.\n\n`m = (y₂ − y₁) / (x₂ − x₁)`\n\nFrom (1, 2) to (4, 8): `m = 6/3 = 2`.",
    },
    {
      t: 'y = mx + b',
      b: "In **slope-intercept form**, m is the slope and b is where the line crosses the y-axis. Drag both sliders.",
      graph: { fns: [{ f: 'm*x + b', label: '`y = mx + b`' }], params: { m: [-4, 4, 0.25, 1], b: [-6, 6, 0.5, 2] }, points: [[0, 'b', 'y-intercept'], ['m === 0 ? NaN : -b/m', 0, 'x-intercept']], x: [-8, 8], y: [-8, 8], readout: 'slope m = {m}, intercept b = {b}' },
    },
    {
      t: 'Positive, negative, zero, undefined',
      b: "A positive slope rises to the right and a negative slope falls. A slope of 0 is a flat, horizontal line (`y = 3`). A vertical line (`x = 3`) has an **undefined** slope, because its run is zero.",
    },
    {
      t: 'Intercepts',
      b: "To find the **y-intercept**, set x = 0. To find the **x-intercept**, set y = 0.\n\nFor `2x + 3y = 12`: the y-intercept is (0, 4) and the x-intercept is (6, 0). Two points are enough to draw the line.",
    },
    {
      t: 'Point-slope form',
      b: "If you know a point (x₁, y₁) and the slope m:\n\n`y − y₁ = m(x − x₁)`\n\nThrough (2, 5) with slope 3: `y − 5 = 3(x − 2)` → `y = 3x − 1`.",
    },
    {
      t: 'The line through two points',
      b: "1. Find the slope from the two points.\n2. Use point-slope form with either point.\n\nThrough (1, 1) and (3, 7): m = 6/2 = 3, so `y − 1 = 3(x − 1)` → `y = 3x − 2`.",
    },
    {
      t: 'Standard form',
      b: "`Ax + By = C`, with whole-number coefficients, is called **standard form**. Rearrange it for y to read off the slope:\n\n`3x + 2y = 8` → `y = −(3/2)x + 4`",
    },
    {
      t: 'Parallel lines',
      b: "Parallel lines have the **same slope** but different intercepts, so they never meet.",
      graph: { fns: [{ f: '0.5*x + 1', label: '`y = ½x + 1`' }, { f: '0.5*x + c', label: '`y = ½x + c`', color: '#60a5fa' }], params: { c: [-6, 6, 0.5, -3] }, x: [-8, 8], y: [-7, 7] },
    },
    {
      t: 'Perpendicular lines',
      b: "Perpendicular lines meet at a right angle. Their slopes are **negative reciprocals**, so they multiply to −1: 2 and −½, or −3 and ⅓.",
      graph: { fns: [{ f: 'm*x', label: '`y = mx`' }, { f: '-x/m', label: '`y = −x/m`', color: '#60a5fa' }], params: { m: [-4, 4, 0.25, 2] }, x: [-6, 6], y: [-4, 4] },
      more: "The graph only looks square-cornered when the x and y axes use the same scale. Here they are close, so the right angle is easy to see.",
    },
    {
      t: 'Slope as a rate',
      b: "In real life, slope is a **rate of change**. If a phone plan costs `C = 15 + 0.1m` for m minutes, the slope 0.1 is the cost per minute and the intercept 15 is the fixed fee.",
    },
    {
      t: 'Distance and midpoint',
      b: "**Distance** between two points: `d = √((x₂ − x₁)² + (y₂ − y₁)²)`, which is Pythagoras.\n**Midpoint**: `((x₁ + x₂)/2, (y₁ + y₂)/2)`.\n\nFrom (1, 2) to (4, 6): d = √(9 + 16) = 5, and the midpoint is (2.5, 4).",
    },
    {
      quiz: {
        ask: 'What is the slope through (−1, 4) and (3, −4)?',
        options: ['2', '−2', '−1/2', '0'],
        answer: 1,
        why: '`(−4 − 4)/(3 − (−1)) = −8/4 = −2`.',
      },
    },
    {
      quiz: {
        ask: 'Which line is parallel to `y = 3x − 5`?',
        options: ['`y = −3x + 1`', '`y = (1/3)x`', '`y = 3x + 7`', '`y = −(1/3)x + 2`'],
        answer: 2,
        why: 'Parallel lines share a slope, here 3.',
      },
    },
    {
      quiz: {
        ask: 'A line is perpendicular to one with slope 4. What is its slope?',
        options: ['4', '−4', '1/4', '−1/4'],
        answer: 3,
        why: 'Take the negative reciprocal: 4 × (−1/4) = −1.',
      },
    },
    {
      quiz: {
        ask: 'What is the y-intercept of `4x − 2y = 10`?',
        options: ['(0, 5)', '(0, −5)', '(2.5, 0)', '(0, 10)'],
        answer: 1,
        why: 'Set x = 0: `−2y = 10`, so y = −5.',
      },
    },
  ],
});
