Reels.chapter('javascript', {
  id: 'numbers',
  title: 'Numbers & Math',
  summary: 'Floats, rounding, BigInt, Math',
  cards: [
    {
      t: 'One number type',
      b: 'JavaScript has one `number` type for both whole numbers and fractions: a 64-bit floating-point value. That is why `7 / 2` is `3.5`, not `3`.',
      code: `console.log(7 / 2, 2 ** 10, 10 % 4);
console.log(typeof 3, typeof 3.5);`,
      out: '3.5 1024 2\nnumber number',
    },
    {
      t: 'Why 0.1 + 0.2 ≠ 0.3',
      b: 'Fractions are stored in binary, and 0.1 cannot be written exactly in binary, just as ⅓ cannot be written exactly in decimal. Tiny errors appear, so compare floats with a tolerance.',
      code: `console.log(0.1 + 0.2);
console.log(0.1 + 0.2 === 0.3);
console.log(Math.abs(0.1 + 0.2 - 0.3) < Number.EPSILON);`,
      out: '0.30000000000000004\nfalse\ntrue',
      more: 'This is not a JavaScript bug: every language that uses IEEE 754 doubles (Python, Java, C) gives the same answer.\n\nFor money, store whole **cents** as integers (1999 rather than 19.99) and format only when you display the value.',
    },
    {
      t: 'Rounding',
      b: '`Math.round` goes to the nearest integer, and halves round **up** (towards +∞). `floor` always goes down, `ceil` always goes up, and `trunc` drops the fraction.',
      code: `console.log(Math.round(2.5), Math.round(-2.5));
console.log(Math.floor(-2.5), Math.ceil(2.1), Math.trunc(-2.5));`,
      out: '3 -2\n-3 3 -2',
    },
    {
      t: 'toFixed gives a string',
      b: '`toFixed(n)` rounds to n decimal places for display, and it returns a **string**. Convert back with `Number()` if you need to do maths with it.',
      code: `const price = 19.999;
console.log(price.toFixed(2), typeof price.toFixed(2));
console.log(Number((1.005).toFixed(2)));`,
      out: '20.00 string\n1',
      more: 'Why is `(1.005).toFixed(2)` `\'1.00\'`? The stored double is really 1.00499999999999989…, which rounds down. Rounding errors in floating point show up in surprising places.',
    },
    {
      t: 'The safe-integer limit',
      b: 'Integers are exact only up to 2⁵³ − 1. Beyond that, neighbouring integers share the same representation and maths silently goes wrong.',
      code: `console.log(Number.MAX_SAFE_INTEGER);
console.log(2 ** 53 === 2 ** 53 + 1);
console.log(Number.isSafeInteger(2 ** 53));`,
      out: '9007199254740991\ntrue\nfalse',
    },
    {
      t: 'BigInt for huge integers',
      b: 'Add `n` to an integer literal to make a **BigInt**, which has no size limit. You cannot mix BigInt and number in arithmetic without converting one of them.',
      code: `const big = 2n ** 64n;
console.log(big);
console.log(typeof big, 7n / 2n);
try {
  big + 1;
} catch (err) {
  console.log(err.name);
}`,
      out: '18446744073709551616n\nbigint 3n\nTypeError',
      more: 'BigInt division drops the fraction (`7n / 2n` is `3n`). Convert with `BigInt(5)` and `Number(5n)`; the second loses precision above the safe-integer limit.\n\nYou see BigInt with database IDs, cryptography and anything that counts past 9 quadrillion.',
    },
    {
      t: 'Infinity and NaN',
      b: 'Dividing by zero does not throw. It gives `Infinity` or `-Infinity`, and `0 / 0` gives `NaN`. Use `Number.isFinite` to reject all three.',
      code: `console.log(1 / 0, -1 / 0, 0 / 0);
console.log(Number.isFinite(1 / 0), Number.isFinite(42));`,
      out: 'Infinity -Infinity NaN\nfalse true',
    },
    {
      t: 'Parsing numbers from text',
      b: '`parseInt` can read other bases. `Number` is stricter: the whole string must be a number, though surrounding spaces are allowed, and an empty string becomes 0.',
      code: `console.log(parseInt('08', 10), parseInt('ff', 16));
console.log(parseFloat('3.14abc'), Number(''), Number(' 12 '));`,
      out: '8 255\n3.14 0 12',
    },
    {
      t: 'The Math toolbox',
      b: '`Math` holds the usual functions and constants. `max` and `min` take any number of arguments, so spread an array into them.',
      code: `console.log(Math.max(3, 9, 2), Math.min(...[4, 1, 7]));
console.log(Math.sqrt(16), Math.hypot(3, 4), Math.PI.toFixed(4));
console.log(Math.sign(-8), Math.abs(-8), Math.cbrt(27));`,
      out: '9 1\n4 5 3.1416\n-1 8 3',
    },
    {
      t: 'Random integers',
      b: '`Math.random()` gives a float from 0 (inclusive) to 1 (exclusive). Scale it and floor it to get an integer in a range. Run this a few times.',
      code: `function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}
const rolls = Array.from({ length: 6 }, () => randInt(1, 6));
console.log(rolls);
console.log(rolls.every(r => r >= 1 && r <= 6));`,
      more: '`Math.random` is fine for games and sampling but **not** for anything secret. For tokens and passwords use `crypto.getRandomValues()` or `crypto.randomUUID()`.',
    },
    {
      t: 'Formatting for humans',
      b: '`toLocaleString` and `Intl.NumberFormat` add thousands separators, currency symbols and percentages, following the rules of each language and region.',
      code: `console.log((1234567.891).toLocaleString('en-US'));
console.log(new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(1234.5));
console.log(new Intl.NumberFormat('en-US', { style: 'percent' }).format(0.256));`,
      out: '1,234,567.891\n$1,234.50\n26%',
    },
    {
      t: 'Number literals',
      b: 'Underscores make long numbers readable. `0x`, `0b` and `0o` write hexadecimal, binary and octal. `toString(base)` converts the other way.',
      code: `console.log(1_000_000, 0xff, 0b1010, 0o17);
console.log((255).toString(2), (255).toString(16));`,
      out: '1000000 255 10 15\n11111111 ff',
    },
    {
      t: 'Increment: before or after?',
      b: '`n++` gives the **old** value, then adds one. `++n` adds one, then gives the **new** value. On a line of its own the difference does not matter.',
      code: `let n = 5;
console.log(n++, n, ++n);`,
      out: '5 6 7',
    },
    {
      quiz: {
        ask: 'Is `0.1 * 3 === 0.3`?',
        options: ['`true`', '`false`', 'It throws', 'It gives `NaN`'],
        answer: 1,
        why: '`0.1 * 3` is `0.30000000000000004`. Compare floats with a small tolerance instead of `===`.',
      },
    },
    {
      quiz: {
        ask: 'What is `typeof NaN`?',
        options: ["`'NaN'`", "`'undefined'`", "`'number'`", "`'object'`"],
        answer: 2,
        why: 'NaN is a special value **of the number type**: the result of a calculation that has no meaningful number.',
      },
    },
    {
      quiz: {
        ask: 'Which gives `-3`?',
        options: ['`Math.trunc(-2.5)`', '`Math.round(-2.5)`', '`Math.floor(-2.5)`', '`Math.ceil(-2.5)`'],
        answer: 2,
        why: '`floor` always rounds towards −∞. `trunc` and `ceil` give −2, and `round` sends halves up, also to −2.',
      },
    },
  ],
});
