Reels.chapter('algebra', {
  id: 'expressions',
  title: 'Expressions',
  summary: 'Variables, like terms, distributing',
  cards: [
    {
      t: 'Variables stand for numbers',
      b: "A **variable** is a letter that stands for a number you don't know yet, or one that can change. `3x` means 3 times x, and `xy` means x times y.",
    },
    {
      t: 'Evaluating an expression',
      b: "Substitute the values, then follow the order of operations.\n\nIf `x = 4` and `y = −2`:\n`3x² − 2y = 3(16) − 2(−2) = 48 + 4 = 52`",
      more: "Put substituted values in parentheses, especially negative ones. That prevents the classic sign errors with powers and subtraction.",
    },
    {
      t: 'Terms, coefficients and constants',
      b: "In `5x² − 3x + 7` there are three **terms**. 5 and −3 are **coefficients** (the numbers multiplying variables), and 7 is the **constant**.",
    },
    {
      t: 'Combining like terms',
      b: "Like terms have exactly the same variables raised to the same powers. Add their coefficients and keep the variable part.\n\n`4x + 2y − x + 5y = 3x + 7y`",
    },
    {
      t: 'Unlike terms stay separate',
      b: "`x²` and `x` are **not** like terms, so `3x² + 2x` cannot be simplified any further. It is like adding 3 apples and 2 oranges.",
    },
    {
      t: 'The distributive property',
      b: "Multiply the outside number by **every** term inside the parentheses.\n\n`3(x + 4) = 3x + 12`\n`−2(x − 5) = −2x + 10`",
      graph: { fns: [{ f: 'a*(x+4)', label: '`a(x + 4)`' }, { f: 'a*x + 4*a', label: '`ax + 4a`', color: '#60a5fa', dashed: true }], params: { a: [-3, 3, 0.5, 2] }, x: [-8, 4], y: [-8, 8] },
      more: "The graph shows the two forms are the same function for every value of a: the dashed line always sits exactly on top of the solid one.",
    },
    {
      t: 'Distributing a minus sign',
      b: "A minus in front of parentheses changes the sign of **every** term inside.\n\n`10 − (x − 3) = 10 − x + 3 = 13 − x`",
    },
    {
      t: 'Factoring out a common factor',
      b: "Factoring is distributing in reverse: pull out the greatest factor that every term shares.\n\n`6x + 9 = 3(2x + 3)`\n`4x² − 8x = 4x(x − 2)`",
    },
    {
      t: 'Writing expressions from words',
      b: "\"5 more than twice a number\" → `2n + 5`\n\"The product of x and 3, decreased by 7\" → `3x − 7`\n\"Half the sum of a and b\" → `(a + b)/2`",
    },
    {
      t: 'Simplify: a worked example',
      b: "`2(3x − 1) − 4(x + 2)`\n\n1. Distribute: `6x − 2 − 4x − 8`\n2. Combine like terms: `(6x − 4x) + (−2 − 8)`\n3. Result: `2x − 10`",
    },
    {
      t: 'Expressions vs equations',
      b: "An **expression** is a value, such as `3x + 2`, and has no equals sign: you simplify or evaluate it. An **equation** states that two expressions are equal, such as `3x + 2 = 11`: you solve it.",
    },
    {
      quiz: {
        ask: 'Simplify `5a − 2b + 3a + b`.',
        options: ['`8a − b`', '`8a − 3b`', '`7ab`', '`2a − b`'],
        answer: 0,
        why: 'a-terms: 5a + 3a = 8a. b-terms: −2b + b = −b.',
      },
    },
    {
      quiz: {
        ask: 'Expand `−3(2x − 4)`.',
        options: ['`−6x − 12`', '`−6x + 12`', '`6x − 12`', '`−6x − 4`'],
        answer: 1,
        why: '−3 × 2x = −6x, and −3 × −4 = +12. The minus must reach both terms.',
      },
    },
    {
      quiz: {
        ask: 'Evaluate `x² − 3x` when `x = −2`.',
        options: ['−2', '10', '2', '−10'],
        answer: 1,
        why: '`(−2)² − 3(−2) = 4 + 6 = 10`.',
      },
    },
    {
      quiz: {
        ask: 'Factor `12x + 18`.',
        options: ['`6(2x + 3)`', '`3(4x + 18)`', '`2(6x + 18)`', '`12(x + 18)`'],
        answer: 0,
        why: 'The greatest common factor of 12 and 18 is 6: 12x = 6·2x and 18 = 6·3.',
      },
    },
  ],
});
