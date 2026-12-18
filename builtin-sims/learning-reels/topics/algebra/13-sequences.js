Reels.chapter('algebra', {
  id: 'sequences',
  title: 'Sequences & series',
  summary: 'Arithmetic, geometric, sums, sigma',
  cards: [
    {
      t: 'Sequences',
      b: "A **sequence** is an ordered list of numbers: a₁, a₂, a₃, … Each one is a **term**, and the subscript gives its position.",
    },
    {
      t: 'Arithmetic sequences',
      b: "Each term adds the same **common difference** d: 3, 7, 11, 15, … (d = 4).\n\n`aₙ = a₁ + (n − 1)d`\n\nThe 20th term is 3 + 19·4 = 79.",
      graph: { fns: [], params: { d: [-3, 3, 0.5, 1.5] }, points: [[1, '1', ''], [2, '1 + d', ''], [3, '1 + 2*d', ''], [4, '1 + 3*d', ''], [5, '1 + 4*d', ''], [6, '1 + 5*d', ''], [7, '1 + 6*d', '']], x: [0, 8], y: [-18, 20] },
      more: "Plotted against n, an arithmetic sequence's points lie on a straight line. It is a linear function sampled at whole numbers, with slope d.",
    },
    {
      t: 'Geometric sequences',
      b: "Each term multiplies by the same **common ratio** r: 2, 6, 18, 54, … (r = 3).\n\n`aₙ = a₁ · rⁿ⁻¹`\n\nThe 8th term is 2·3⁷ = 4374.",
    },
    {
      t: 'Which kind is it?',
      b: "Check the differences and the ratios between neighbouring terms.\n\n5, 10, 20, 40: the ratio is always 2 → geometric.\n5, 10, 15, 20: the difference is always 5 → arithmetic.\n1, 4, 9, 16: neither (these are the squares).",
    },
    {
      t: 'Sum of an arithmetic series',
      b: "`Sₙ = n(a₁ + aₙ)/2`: the number of terms times the average of the first and last.\n\n1 + 2 + … + 100 = 100(1 + 100)/2 = 5050.",
      more: "The story goes that a young Gauss paired the numbers from both ends: 1 + 100, 2 + 99, … gives 50 pairs, each summing to 101.",
    },
    {
      t: 'Sum of a geometric series',
      b: "`Sₙ = a₁(1 − rⁿ)/(1 − r)`, for r ≠ 1.\n\n1 + 2 + 4 + … + 512 has 10 terms: `(1 − 2¹⁰)/(1 − 2) = 1023`.",
    },
    {
      t: 'Infinite geometric series',
      b: "If |r| < 1, the terms shrink fast enough that the infinite sum is finite:\n\n`S = a₁/(1 − r)`\n\n`1/2 + 1/4 + 1/8 + … = (1/2)/(1 − 1/2) = 1`",
      graph: { fns: [], params: { r: [0.1, 0.9, 0.1, 0.5] }, points: [[1, '1', ''], [2, '1 + r', ''], [3, '1 + r + r**2', ''], [4, '(1 - r**4)/(1 - r)', ''], [5, '(1 - r**5)/(1 - r)', ''], [6, '(1 - r**6)/(1 - r)', ''], [8, '(1 - r**8)/(1 - r)', ''], [10, '(1 - r**10)/(1 - r)', ''], [12, '(1 - r**12)/(1 - r)', '']], x: [0, 13], y: [0, 11], readout: 'partial sums of 1 + r + r² + … approach 1/(1 − r) = {1/(1-r)}' },
    },
    {
      t: 'Sigma notation',
      b: "`Σ` means \"add up\". `Σ_{k=1}^{5} k²` means `1 + 4 + 9 + 16 + 25 = 55`. The variable below the sigma counts from its start value up to the number on top.",
    },
    {
      t: 'Recursive definitions',
      b: "A sequence can be defined by how each term follows from the one before: `a₁ = 1, aₙ = aₙ₋₁ + 2n − 1` gives 1, 4, 9, 16, …\n\nThe Fibonacci numbers: each term is the sum of the two before it: 1, 1, 2, 3, 5, 8, 13, …",
    },
    {
      t: 'Repeating decimals as series',
      b: "`0.333… = 3/10 + 3/100 + 3/1000 + …`, a geometric series with r = 1/10. Its sum is `(3/10)/(1 − 1/10) = 1/3`.\n\nThe same reasoning shows that 0.999… = 1 exactly.",
    },
    {
      quiz: {
        ask: 'What is the 10th term of 4, 7, 10, 13, …?',
        options: ['31', '34', '28', '40'],
        answer: 0,
        why: 'a₁₀ = 4 + 9·3 = 31.',
      },
    },
    {
      quiz: {
        ask: 'Find the sum 2 + 4 + 8 + … + 64.',
        options: ['126', '128', '64', '254'],
        answer: 0,
        why: 'There are 6 terms with r = 2: 2(2⁶ − 1)/(2 − 1) = 2·63 = 126.',
      },
    },
    {
      quiz: {
        ask: 'What is `3 + 1 + 1/3 + 1/9 + …` (forever)?',
        options: ['4', '4.5', '∞', '6'],
        answer: 1,
        why: 'a₁ = 3 and r = 1/3, so S = 3/(1 − 1/3) = 3/(2/3) = 4.5.',
      },
    },
  ],
});
