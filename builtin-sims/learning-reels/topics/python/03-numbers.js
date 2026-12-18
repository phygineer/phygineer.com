Reels.chapter('python', {
  id: 'numbers',
  title: 'Numbers',
  summary: 'int, float, rounding, math',
  cards: [
    {
      t: 'Integers never overflow',
      b: 'Python integers grow as big as memory allows. There is no maximum, and no separate type for big numbers.',
      code: `print(2 ** 100)
print(len(str(2 ** 1000)), "digits")`,
      out: '1267650600228229401496703205376\n302 digits',
    },
    {
      t: 'Floats are approximate',
      b: 'Floats are binary fractions, so 0.1 cannot be stored exactly. Compare floats with `math.isclose`, never with `==`.',
      code: `import math
print(0.1 + 0.2)
print(0.1 + 0.2 == 0.3)
print(math.isclose(0.1 + 0.2, 0.3))`,
      out: '0.30000000000000004\nFalse\nTrue',
    },
    {
      t: "round() is banker's rounding",
      b: '`round()` sends exact halves to the nearest **even** number, so `round(2.5)` is 2 and `round(3.5)` is 4. This avoids a bias when many values are rounded.',
      code: `print(round(2.5), round(3.5), round(-0.5))
print(round(3.14159, 2), round(1234, -2))`,
      out: '2 4 0\n3.14 1200',
      more: 'Floats add another twist: `round(2.675, 2)` gives `2.67`, because the stored value is really 2.67499999…\n\nFor money, use the `decimal` module, which stores decimal digits exactly.',
    },
    {
      t: 'Floor division and modulo',
      b: '`//` rounds down and `%` gives a remainder with the **same sign as the divisor**. Together they always satisfy `a == (a // b) * b + a % b`.',
      code: `print(17 // 5, 17 % 5)
print(-17 // 5, -17 % 5)
print(divmod(17, 5))`,
      out: '3 2\n-4 3\n(3, 2)',
    },
    {
      t: 'The math module',
      b: '`import math` gives you square roots, trigonometry, logarithms and constants.',
      code: `import math
print(math.sqrt(16), math.pi)
print(math.floor(-2.5), math.ceil(2.1), math.trunc(-2.5))
print(math.gcd(12, 18), math.factorial(5))`,
      out: '4.0 3.141592653589793\n-3 3 -2\n6 120',
    },
    {
      t: 'Built-in helpers',
      b: '`abs`, `min`, `max`, `sum` and `pow` need no import.',
      code: `print(abs(-7), min(3, 1, 2), max([4, 9, 2]))
print(sum([1, 2, 3]), pow(2, 8), pow(2, 8, 5))`,
      out: '7 1 9\n6 256 1',
    },
    {
      t: 'Readable numbers',
      b: 'Underscores in number literals are ignored, so write them where they help. `0x`, `0b` and `0o` write hexadecimal, binary and octal.',
      code: `print(1_000_000, 0xff, 0b1010, 0o17)
print(bin(10), hex(255), int("ff", 16))`,
      out: '1000000 255 10 15\n0b1010 0xff 255',
    },
    {
      t: 'Formatting numbers',
      b: 'Inside an f-string, a format spec after `:` controls how a number is shown: decimal places, thousands separators, percentages and padding.',
      code: `x = 1234567.891
print(f"{x:,.2f}")
print(f"{0.256:.1%}")
print(f"{42:05d}", f"{7:>4}|")`,
      out: '1,234,567.89\n25.6%\n00042    7|',
    },
    {
      t: 'Exact decimals',
      b: '`Decimal` stores decimal digits exactly, which is right for money. Create one from a **string**: a float would bring its binary error along.',
      code: `from decimal import Decimal
print(Decimal("0.1") + Decimal("0.2"))
print(Decimal(0.1))`,
      out: '0.3\n0.1000000000000000055511151231257827021181583404541015625',
    },
    {
      t: 'Fractions',
      b: '`Fraction` does exact rational arithmetic, with no rounding at all.',
      code: `from fractions import Fraction
print(Fraction(1, 3) + Fraction(1, 6))
print(Fraction("0.75"))`,
      out: '1/2\n3/4',
    },
    {
      t: 'Random numbers',
      b: 'The `random` module picks numbers and items. Seed it to get the same sequence every time, which is useful for tests and simulations.',
      code: `import random
random.seed(1)
print(random.randint(1, 6), random.choice(["a", "b", "c"]))
print(round(random.random(), 3))`,
      out: '2 c\n0.847',
      more: 'For anything secret, such as passwords or tokens, use the `secrets` module instead: `secrets.token_hex(16)`.',
    },
    {
      t: 'Infinity and NaN',
      b: 'Floats can be infinite or "not a number". Dividing by zero raises an error rather than giving infinity.',
      code: `import math
inf = float("inf")
print(inf > 10**100, -inf)
print(math.isnan(float("nan")))
try:
    1 / 0
except ZeroDivisionError as e:
    print("ZeroDivisionError:", e)`,
      out: 'True -inf\nTrue\nZeroDivisionError: division by zero',
    },
    {
      quiz: {
        ask: 'What is `round(4.5)`?',
        options: ['5', '4', '4.0', '5.0'],
        answer: 1,
        why: "Banker's rounding: exact halves go to the even neighbour, and 4 is even.",
      },
      code: `print(round(4.5))`,
      out: '4',
    },
    {
      quiz: {
        ask: 'What is `-7 % 3`?',
        options: ['-1', '1', '2', '-2'],
        answer: 2,
        why: "Python's `%` takes the sign of the divisor (3), so the result is in 0..2. And `-7 // 3` is −3, since −3 × 3 + 2 = −7.",
      },
      code: `print(-7 % 3)`,
      out: '2',
    },
    {
      quiz: {
        ask: 'Why write `Decimal("0.1")` instead of `Decimal(0.1)`?',
        options: ['Strings are faster', 'The float 0.1 is already inexact before Decimal sees it', 'Decimal only accepts strings', 'There is no difference'],
        answer: 1,
        why: 'By the time `Decimal(0.1)` runs, 0.1 has already become a binary approximation. The string keeps the exact digits you typed.',
      },
    },
  ],
});
