Reels.chapter('algebra', {
  id: 'exponentials',
  title: 'Exponentials & logarithms',
  summary: 'Growth, decay, interest, logs',
  cards: [
    {
      t: 'Exponential functions',
      b: "In `y = a·bˣ`, the variable is in the **exponent**. If b > 1 the function grows; if 0 < b < 1 it decays. Each step in x **multiplies** y by b.",
      graph: { fns: [{ f: 'a*b**x', label: '`y = a·bˣ`' }], params: { a: [0.5, 3, 0.5, 1], b: [0.2, 3, 0.1, 2] }, points: [[0, 'a', '(0, a)']], x: [-4, 4], y: [-1, 10] },
    },
    {
      t: 'Linear adds, exponential multiplies',
      b: "Linear growth adds the same amount at every step: 2, 4, 6, 8. Exponential growth multiplies by the same factor at every step: 2, 4, 8, 16. Sooner or later, exponential growth always wins.",
    },
    {
      t: 'Growth and decay rates',
      b: "Growing by r% per period gives `y = a(1 + r)ᵗ`. Decaying gives `y = a(1 − r)ᵗ`.\n\nA population of 500 growing 3% a year: `P = 500 · 1.03ᵗ`.",
    },
    {
      t: 'Compound interest',
      b: "`A = P(1 + r/n)ⁿᵗ`: principal P, annual rate r, compounded n times a year, for t years.\n\n1000 at 5% compounded monthly for 10 years: `1000(1 + 0.05/12)¹²⁰ ≈ 1647`.",
      graph: { fns: [{ f: '1000*(1 + r/100)**x', label: '`1000(1 + r)ᵗ`' }, { f: '1000 + 10*r*x', label: 'simple interest', color: '#60a5fa', dashed: true }], params: { r: [1, 15, 1, 7] }, x: [0, 30], y: [0, 8000], readout: 'after 30 years: {1000*(1+r/100)**30} vs {1000 + 300*r}' },
    },
    {
      t: 'Half-life',
      b: "Radioactive decay halves the amount every half-life T: `A = A₀ · (1/2)^(t/T)`. After 3 half-lives, 1/8 remains.",
    },
    {
      t: 'The number e',
      b: "`e ≈ 2.71828` is what `(1 + 1/n)ⁿ` approaches as n grows: compounding continuously. `y = eˣ` is the growth function whose slope at every point equals its own height.",
    },
    {
      t: 'Logarithms undo exponents',
      b: "`log_b(x) = y` means `bʸ = x`. A log answers the question \"what power?\".\n\n`log₂(8) = 3` because 2³ = 8.\n`log₁₀(1000) = 3`.",
    },
    {
      t: 'Log graphs mirror exponentials',
      b: "`y = log₂(x)` is the inverse of `y = 2ˣ`, so its graph is the reflection in `y = x`. It is defined only for x > 0 and grows very slowly.",
      graph: { fns: [{ f: '2**x', label: '`2ˣ`', color: '#60a5fa' }, { f: 'log2(x)', label: '`log₂x`' }, { f: 'x', color: '#6b6b73', dashed: true }], x: [-4, 8], y: [-4, 6] },
    },
    {
      t: 'Log rules',
      b: "`log(ab) = log a + log b`\n`log(a/b) = log a − log b`\n`log(aⁿ) = n·log a`\n\nThese mirror the exponent rules: multiplying powers adds their exponents.",
    },
    {
      t: 'Change of base',
      b: "`log_b(x) = ln(x)/ln(b)` lets a calculator with only `ln` or `log` work out any base.\n\n`log₃(20) = ln 20 / ln 3 ≈ 2.727`",
    },
    {
      t: 'Solving exponential equations',
      b: "Take the log of both sides to bring the exponent down.\n\n`3ˣ = 50` → `x·ln 3 = ln 50` → `x = ln 50/ln 3 ≈ 3.56`",
    },
    {
      t: 'Doubling time',
      b: "At a growth rate of r% per period, the doubling time is `ln 2 / ln(1 + r)`. A handy shortcut is the **rule of 72**: about 72/r periods.\n\nAt 6% a year, money doubles in about 12 years.",
    },
    {
      quiz: {
        ask: 'What is `log₅(125)`?',
        options: ['3', '25', '5', '1/3'],
        answer: 0,
        why: '5³ = 125.',
      },
    },
    {
      quiz: {
        ask: 'Which models 8% yearly decay from 200?',
        options: ['200 · 0.08ᵗ', '200 · 1.08ᵗ', '200 · 0.92ᵗ', '200 − 0.08t'],
        answer: 2,
        why: 'Losing 8% leaves 92% each year, so the factor is 1 − 0.08 = 0.92.',
      },
    },
    {
      quiz: {
        ask: 'Simplify `log 4 + log 25` (base 10).',
        options: ['log 29', '2', '100', '1'],
        answer: 1,
        why: 'log 4 + log 25 = log(4 × 25) = log 100 = 2.',
      },
    },
  ],
});
