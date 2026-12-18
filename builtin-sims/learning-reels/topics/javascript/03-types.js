Reels.chapter('javascript', {
  id: 'types',
  title: 'Types',
  summary: 'Primitives, typeof, equality, truthiness',
  cards: [
    {
      t: 'Seven primitives and objects',
      b: 'Every value is either a **primitive** (number, string, boolean, undefined, null, bigint, symbol) or an **object**. Arrays, functions, dates and maps are all objects.\n\n`typeof` tells you which kind of value you have.',
      code: `console.log(typeof 42, typeof 'hi', typeof true);
console.log(typeof undefined, typeof 10n, typeof Symbol('id'));`,
      out: 'number string boolean\nundefined bigint symbol',
    },
    {
      t: 'The typeof null bug',
      b: '`typeof null` is `\'object\'`. It is a bug from the very first version of JavaScript, kept so that old websites keep working. Arrays also report `\'object\'`, and functions get their own answer.',
      code: `console.log(typeof null);
console.log(typeof {}, typeof []);
console.log(typeof function () {});`,
      out: 'object\nobject object\nfunction',
      more: 'To test for null, compare directly: `value === null`.\n\nTo test for "a real object", use `value !== null && typeof value === \'object\'`.',
    },
    {
      t: 'Is it an array?',
      b: 'Because `typeof []` is `\'object\'`, use `Array.isArray` to check for arrays.',
      code: `console.log(Array.isArray([1, 2]));
console.log(Array.isArray({ length: 2 }));
console.log(Array.isArray('ab'));`,
      out: 'true\nfalse\nfalse',
    },
    {
      t: 'undefined vs null',
      b: '`undefined` means **no value was ever set**: a missing property, an unassigned variable, or a function with no `return`. `null` means **deliberately empty**, a value you chose.',
      code: `let a;
const b = null;
const obj = {};
console.log(a, b, obj.missing);
console.log(a == b, a === b);`,
      out: 'undefined null undefined\ntrue false',
    },
    {
      t: '=== vs ==',
      b: '`===` (strict equality) is true only if the type **and** the value match. `==` converts types first, with rules that surprise everyone. Use `===` everywhere.',
      code: `console.log(0 == '', 1 == '1', null == 0);
console.log(0 === '', 1 === '1');`,
      out: 'true true false\nfalse false',
      more: 'The one common use of `==` is `x == null`, which is true for both `null` and `undefined`. Many style guides allow that exception and forbid every other `==`.\n\n`!==` is the strict "not equal". Its loose twin `!=` has the same conversion quirks as `==`.',
    },
    {
      t: 'Truthy and falsy',
      b: 'In an `if` or `&&`, any value is treated as true or false. Exactly eight values are **falsy**: `false`, `0`, `-0`, `0n`, `\'\'`, `null`, `undefined` and `NaN`. Everything else is **truthy**, including `\'0\'`, `\' \'`, `[]` and `{}`.',
      code: `console.log(Boolean(0), Boolean(''), Boolean(null), Boolean(NaN));
console.log(Boolean('0'), Boolean(' '), Boolean([]), Boolean({}));`,
      out: 'false false false false\ntrue true true true',
      more: 'A common bug: `if (items.length)` is fine, but `if (count)` skips the case where count is legitimately `0`. When 0 or an empty string is a valid value, compare explicitly: `if (count !== undefined)`.',
    },
    {
      t: 'Type coercion with operators',
      b: '`+` joins strings if either side is a string. The other arithmetic operators convert both sides to numbers.',
      code: `console.log('3' + 4, '3' - 4, '3' * '4', true + 1);`,
      out: '34 -1 12 2',
    },
    {
      t: 'Converting on purpose',
      b: 'Be explicit: `Number(x)`, `String(x)` and `Boolean(x)`. `parseInt` and `parseFloat` read a number from the **start** of a string and stop at the first character that does not fit.',
      code: `console.log(Number('42'), Number('42px'), parseInt('42px'));
console.log(String(42) + '!', Boolean(1));`,
      out: '42 NaN 42\n42! true',
      more: 'Always pass a radix to parseInt when the input might start with zeros or letters: `parseInt(\'08\', 10)`.\n\nThe unary plus `+x` also converts to a number, so `+\'42\'` is 42. It is short but easy to miss when reading code.',
    },
    {
      t: 'NaN is not equal to itself',
      b: '`NaN` ("not a number") is what failed maths gives you. It is the only value that is not equal to itself, so test for it with `Number.isNaN`. The older global `isNaN` converts its argument first, which gives misleading answers.',
      code: `console.log(NaN === NaN);
console.log(Number.isNaN(NaN), Number.isNaN('hello'));
console.log(isNaN('hello'));`,
      out: 'false\ntrue false\ntrue',
    },
    {
      t: 'Object.is: sameness with no exceptions',
      b: '`Object.is` is like `===` but handles two edge cases: it says `NaN` is the same as `NaN`, and that `0` and `-0` are different.',
      code: `console.log(Object.is(NaN, NaN), NaN === NaN);
console.log(Object.is(0, -0), 0 === -0);`,
      out: 'true false\nfalse true',
    },
    {
      t: 'Values vs references',
      b: 'Primitives are copied when you assign them. Objects are not: assigning an object copies a **reference**, so both names point at the same object.',
      code: `let a = 'hi';
let b = a;
b = 'bye';
console.log(a, b);

const o1 = { n: 1 };
const o2 = o1;
o2.n = 2;
console.log(o1.n);`,
      out: 'hi bye\n2',
      more: 'This is why comparing two separate objects with `===` gives `false` even when they look identical: `===` asks "is this the same object?", not "do they contain the same things?".',
    },
    {
      quiz: {
        ask: 'What is `typeof []`?',
        options: ["`'array'`", "`'object'`", "`'list'`", "`'undefined'`"],
        answer: 1,
        why: 'Arrays are objects. Use `Array.isArray(value)` to check for one.',
      },
    },
    {
      quiz: {
        ask: 'Which of these values is truthy?',
        options: ['`0`', "`''`", "`'false'`", '`NaN`'],
        answer: 2,
        why: "Any non-empty string is truthy, even `'false'` and `'0'`.",
      },
    },
    {
      quiz: {
        ask: "What is `'10' - 3`?",
        options: ["`'103'`", '`7`', '`NaN`', "`'7'`"],
        answer: 1,
        why: 'Only `+` joins strings. `-` converts both sides to numbers: 10 − 3 = 7.',
      },
    },
  ],
});
