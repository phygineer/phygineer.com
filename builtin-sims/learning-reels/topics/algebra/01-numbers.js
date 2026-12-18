Reels.chapter('algebra', {
  id: 'numbers',
  title: 'Numbers & operations',
  summary: 'Order of operations, negatives, fractions',
  cards: [
    {
      t: 'The number line',
      b: "Every real number has a place on the number line: negatives on the left, positives on the right, and zero in the middle. Bigger means further to the **right**, so −2 > −5.",
      graph: { fns: [], x: [-8, 8], y: [-1.5, 1.5], points: [[-5, 0, '−5'], [-2, 0, '−2'], [0, 0, '0'], [3.5, 0, '3.5']], step: 1 },
    },
    {
      t: 'Order of operations',
      b: "Work out an expression in this order: **P**arentheses, **E**xponents, **M**ultiplication and **D**ivision (left to right), then **A**ddition and **S**ubtraction (left to right). Many people remember it as PEMDAS or BODMAS.\n\n`3 + 4 × 2 = 3 + 8 = 11`, not 14.",
      more: "Multiplication and division share the same rank, and so do addition and subtraction. Within a rank, work from **left to right**: `12 ÷ 3 × 2 = 4 × 2 = 8`, not `12 ÷ 6 = 2`.\n\nWhen in doubt, add parentheses. They cost nothing and remove all ambiguity.",
    },
    {
      t: 'Worked example: PEMDAS',
      b: "`2 × (3 + 5)² − 10 ÷ 2`\n\n1. Parentheses: `3 + 5 = 8`\n2. Exponent: `8² = 64`\n3. Multiply and divide: `2 × 64 = 128` and `10 ÷ 2 = 5`\n4. Subtract: `128 − 5 = 123`",
    },
    {
      t: 'Adding and subtracting negatives',
      b: "Subtracting a number is the same as adding its opposite: `5 − 8 = 5 + (−8) = −3`. And subtracting a negative means adding: `5 − (−3) = 8`.",
      more: "On the number line, adding a positive moves right and adding a negative moves left. Subtracting reverses the direction.\n\nThat is why two minus signs in a row, `− (−3)`, become `+ 3`.",
    },
    {
      t: 'Multiplying signs',
      b: "Same signs give a positive, different signs give a negative.\n\n`(−3) × (−4) = 12`\n`(−3) × 4 = −12`\n`(−12) ÷ (−3) = 4`",
    },
    {
      t: 'Watch the parentheses with powers',
      b: "`(−3)² = 9`, because the negative number is squared. But `−3² = −9`, because the exponent applies to the 3 first and the minus sign comes after.",
    },
    {
      t: 'Absolute value',
      b: "`|x|` is the distance from x to zero, so it is never negative. `|−7| = 7` and `|7| = 7`. Its graph is a V shape.",
      graph: { fns: [{ f: 'abs(x)', label: '`y = |x|`' }], x: [-6, 6], y: [-1, 6] },
    },
    {
      t: 'Fractions: adding',
      b: "To add fractions, first give them a **common denominator**, then add the numerators.\n\n`1/3 + 1/4 = 4/12 + 3/12 = 7/12`",
      more: "The least common denominator is the least common multiple of the denominators. For 3 and 4 it is 12.\n\nAny common denominator gives the right answer; the smallest just means less simplifying at the end.",
    },
    {
      t: 'Fractions: multiplying and dividing',
      b: "To multiply, multiply straight across: `2/3 × 3/5 = 6/15 = 2/5`.\n\nTo divide, multiply by the **reciprocal** of the second fraction: `2/3 ÷ 4/5 = 2/3 × 5/4 = 10/12 = 5/6`.",
    },
    {
      t: 'Simplifying fractions',
      b: "Divide the top and bottom by their greatest common factor. `18/24`: the GCF is 6, so `18/24 = 3/4`.",
    },
    {
      t: 'Decimals and percentages',
      b: "A percentage means \"per hundred\": `35% = 35/100 = 0.35`. To find 35% of 80, multiply: `0.35 × 80 = 28`.\n\nGoing the other way, `3/8 = 0.375 = 37.5%`.",
    },
    {
      t: 'Percentage change',
      b: "Percentage change = (new − old) ÷ old × 100%.\n\nA price going from 40 to 50 rises by `10/40 = 25%`. Going back from 50 to 40 is a fall of `10/50 = 20%`, not 25%.",
    },
    {
      quiz: {
        ask: 'What is `8 − 2 × 3`?',
        options: ['18', '2', '−2', '14'],
        answer: 1,
        why: 'Multiply first: `2 × 3 = 6`. Then `8 − 6 = 2`.',
      },
    },
    {
      quiz: {
        ask: 'What is `−4²`?',
        options: ['16', '−16', '8', '−8'],
        answer: 1,
        why: 'The exponent binds tighter than the minus sign: `−(4²) = −16`. Write `(−4)²` to square −4 and get 16.',
      },
    },
    {
      quiz: {
        ask: 'What is `1/2 + 1/3`?',
        options: ['2/5', '5/6', '1/6', '2/6'],
        answer: 1,
        why: 'Use the common denominator 6: `3/6 + 2/6 = 5/6`. Adding tops and bottoms separately is a classic mistake.',
      },
    },
    {
      quiz: {
        ask: 'A shirt costs 60 and goes on sale for 45. What is the discount?',
        options: ['15%', '25%', '33%', '45%'],
        answer: 1,
        why: 'The drop is 15, and `15 ÷ 60 = 0.25 = 25%`. Always divide by the **original** value.',
      },
    },
  ],
});
