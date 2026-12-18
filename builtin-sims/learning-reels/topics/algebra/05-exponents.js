Reels.chapter('algebra', {
  id: 'exponents',
  title: 'Exponents & roots',
  summary: 'Power rules, radicals, scientific notation',
  cards: [
    {
      t: 'What an exponent means',
      b: "`aⁿ` means a multiplied by itself n times: `2⁵ = 2·2·2·2·2 = 32`. Here a is the **base** and n the **exponent**.",
    },
    {
      t: 'Product rule',
      b: "Multiplying powers of the same base adds the exponents: `xᵃ · xᵇ = xᵃ⁺ᵇ`.\n\n`x³ · x⁴ = x⁷`, since there are 3 + 4 factors of x in all.",
    },
    {
      t: 'Quotient rule',
      b: "Dividing powers of the same base subtracts the exponents: `xᵃ / xᵇ = xᵃ⁻ᵇ`.\n\n`x⁸ / x³ = x⁵`",
    },
    {
      t: 'Power of a power',
      b: "Raising a power to a power multiplies the exponents: `(xᵃ)ᵇ = xᵃᵇ`.\n\n`(x³)² = x⁶`, and `(2x²)³ = 8x⁶`, because every factor inside is raised to the power.",
    },
    {
      t: 'Zero exponent',
      b: "Any non-zero number to the power 0 is **1**. It follows from the quotient rule: `x³ / x³ = x⁰`, and anything divided by itself is 1.",
    },
    {
      t: 'Negative exponents',
      b: "A negative exponent means a reciprocal: `x⁻ⁿ = 1/xⁿ`.\n\n`2⁻³ = 1/8`, and `1/x⁻² = x²`.",
    },
    {
      t: 'Square roots',
      b: "`√a` is the non-negative number whose square is a: `√49 = 7`. Both 7² and (−7)² equal 49, but the √ symbol means the positive root.",
      graph: { fns: [{ f: 'sqrt(x)', label: '`y = √x`' }, { f: 'x*x', label: '`y = x²`', color: '#60a5fa', dashed: true }], x: [-1, 6], y: [-0.5, 4.5] },
      more: "`√x` is only defined for x ≥ 0 in the real numbers, which is why its graph starts at the origin. Square roots of negative numbers lead to the **imaginary** numbers, built on i = √−1.",
    },
    {
      t: 'Simplifying radicals',
      b: "Pull out perfect squares: `√72 = √(36 · 2) = 6√2`.\n\nRules: `√(ab) = √a · √b` and `√(a/b) = √a / √b`. But `√(a + b)` is **not** `√a + √b`.",
    },
    {
      t: 'Fractional exponents',
      b: "Roots are exponents too: `x^(1/2) = √x` and `x^(1/3) = ∛x`. In general `x^(m/n) = (ⁿ√x)ᵐ`.\n\n`8^(2/3) = (∛8)² = 2² = 4`",
    },
    {
      t: 'Scientific notation',
      b: "Write very large or very small numbers as `a × 10ⁿ`, with 1 ≤ a < 10.\n\n`4 500 000 = 4.5 × 10⁶`\n`0.00032 = 3.2 × 10⁻⁴`",
    },
    {
      t: 'Calculating in scientific notation',
      b: "Multiply the front numbers and add the exponents, then tidy up:\n\n`(3 × 10⁴)(5 × 10³) = 15 × 10⁷ = 1.5 × 10⁸`",
    },
    {
      t: 'Exponents grow fast',
      b: "Compare `y = x²` with `y = 2ˣ`. The power function leads at first, but the exponential overtakes it for good after x = 4.",
      graph: { fns: [{ f: 'x*x', label: '`x²`' }, { f: '2**x', label: '`2ˣ`', color: '#60a5fa' }], x: [-1, 7], y: [-2, 50], points: [[2, 4, ''], [4, 16, '']] },
    },
    {
      quiz: {
        ask: 'Simplify `x⁵ · x³ / x²`.',
        options: ['x⁶', 'x¹⁰', 'x¹⁵/²', 'x⁴'],
        answer: 0,
        why: 'Add the exponents, then subtract: 5 + 3 − 2 = 6.',
      },
    },
    {
      quiz: {
        ask: 'What is `5⁻²`?',
        options: ['−25', '−10', '1/25', '1/10'],
        answer: 2,
        why: 'A negative exponent means a reciprocal: `1/5² = 1/25`. It never makes the number negative.',
      },
    },
    {
      quiz: {
        ask: 'Simplify `√50`.',
        options: ['25', '5√2', '2√5', '10√5'],
        answer: 1,
        why: '50 = 25 · 2, and √25 = 5, so √50 = 5√2.',
      },
    },
    {
      quiz: {
        ask: 'What is `27^(2/3)`?',
        options: ['18', '9', '3', '81'],
        answer: 1,
        why: 'Take the cube root first, ∛27 = 3, then square it: 3² = 9.',
      },
    },
  ],
});
