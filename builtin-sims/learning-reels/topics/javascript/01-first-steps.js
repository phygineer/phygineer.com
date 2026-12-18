Reels.chapter('javascript', {
  id: 'start',
  title: 'First steps',
  summary: 'Programs, output, expressions',
  cards: [
    {
      t: 'Your first line of JavaScript',
      b: 'JavaScript runs in every web browser, and on servers through Node.js. A program is a list of **statements** that run from top to bottom.\n\n`console.log` prints whatever you give it. Tap **Run**.',
      code: `console.log('Hello, world!');`,
      out: 'Hello, world!',
      more: 'Browsers each ship a JavaScript **engine**: V8 in Chrome and Edge, SpiderMonkey in Firefox, JavaScriptCore in Safari. Node.js is V8 with access to files and the network instead of a web page.\n\nThe language itself is defined by a standard called **ECMAScript**, and a new edition comes out every year. "ES2015" (also called ES6) was the big modernising release that brought `let`, `const`, arrow functions, classes and modules.',
    },
    {
      t: 'console.log takes many values',
      b: 'Separate values with commas and they print on one line, separated by spaces. Each call starts a new line.',
      code: `console.log('Sum:', 2 + 3);
console.log(1, 'two', true);`,
      out: 'Sum: 5\n1 two true',
    },
    {
      t: 'Comments are notes for humans',
      b: '`//` comments out the rest of a line. `/* … */` can span several lines. The engine ignores both.',
      code: `// This line is ignored
console.log('runs'); // so is this part
/*
  A longer note
  across lines
*/`,
      out: 'runs',
      more: 'Good comments explain **why**, not what. The code already says what it does; a comment is for the reason that is not obvious, such as a workaround, a unit or a business rule.\n\n`/** … */` comments above a function are **JSDoc**. Editors read them to show types and hints.',
    },
    {
      t: 'Statements and semicolons',
      b: 'Statements end with `;`. If you leave it out, JavaScript inserts one at most line breaks for you. This is called **automatic semicolon insertion**.',
      code: `const a = 1
const b = 2
console.log(a + b)`,
      out: '3',
      more: 'ASI has one classic trap. A line that starts with `(`, `[` or a backtick continues the line before it, so the two lines are read as one statement:\n\n`const x = y` followed by `[1, 2].forEach(…)` becomes `y[1, 2].forEach(…)`.\n\nPick a style and let a formatter such as Prettier enforce it. Most teams write semicolons.',
    },
    {
      t: 'Expressions produce values',
      b: 'An **expression** is any piece of code that produces a value: `3 * (4 + 1)`, `\'ab\' + \'cd\'`, or even just `42`. A statement does something with values.',
      code: `console.log(3 * (4 + 1));
console.log('ab' + 'cd');
console.log(10 > 3);`,
      out: '15\nabcd\ntrue',
    },
    {
      t: 'Operator precedence',
      b: 'As in maths, `*` and `/` bind tighter than `+` and `-`. Use parentheses whenever the order matters, even when you think the default is right.',
      code: `console.log(2 + 3 * 4);
console.log((2 + 3) * 4);
console.log(2 ** 3 ** 2);`,
      out: '14\n20\n512',
      more: '`**` is exponentiation, and it groups **right to left**: `2 ** 3 ** 2` is `2 ** 9`, not `8 ** 2`.\n\nMost other operators group left to right: `10 - 4 - 3` is `(10 - 4) - 3` = 3.',
    },
    {
      quiz: {
        ask: 'What does `console.log(10 % 3)` print?',
        options: ['3', '1', '3.33', '0'],
        answer: 1,
        why: '`%` is the **remainder** operator. 10 ÷ 3 is 3 with 1 left over.',
      },
    },
    {
      t: 'Arithmetic operators',
      b: '`+ - * /` work as you expect. `%` gives the remainder and `**` raises to a power. Dividing integers can give a fraction: there is only one number type.',
      code: `console.log(7 + 2, 7 - 2, 7 * 2, 7 / 2);
console.log(7 % 2, 7 ** 2);`,
      out: '9 5 14 3.5\n1 49',
    },
    {
      t: 'Strict mode',
      b: 'Put `\'use strict\';` at the top of a script or function and the engine turns silent mistakes into errors. For example, assigning to a variable you never declared throws instead of quietly creating a global.',
      code: `'use strict';
try {
  undeclared = 5;
} catch (err) {
  console.log(err.name);
}`,
      out: 'ReferenceError',
      more: 'Strict mode is **always on** inside classes and ES modules, so most modern code runs strict without writing the directive.\n\nIt also changes `this`: in a plain function call, `this` is `undefined` in strict mode instead of the global object.',
    },
    {
      t: 'Where your code runs',
      b: 'In a browser, JavaScript can change the page (the **DOM**), respond to clicks and fetch data. In Node.js it can read files and run servers. The language is the same; the available APIs differ.',
      code: `// Both environments have globalThis
console.log(typeof globalThis);
console.log(typeof console.log);`,
      out: 'object\nfunction',
      more: '`globalThis` is the global object everywhere: `window` in browsers, `global` in Node.js, `self` in web workers.\n\nThe cards in this course run inside a sandboxed browser frame, so they can use the language and timers but not the page around them.',
    },
    {
      quiz: {
        ask: 'What does `console.log(\'5\' + 3)` print?',
        options: ['8', '53', 'An error', 'NaN'],
        answer: 1,
        why: 'When either side of `+` is a string, `+` joins text. The number 3 is turned into `\'3\'`, giving `\'53\'`. You will see more of this in **Types**.',
      },
    },
    {
      quiz: {
        ask: 'Which line prints `20`?',
        options: ['`console.log(2 + 3 * 4)`', '`console.log((2 + 3) * 4)`', '`console.log(2 * 3 + 4)`', '`console.log(2 ** 4 + 3)`'],
        answer: 1,
        why: 'The parentheses force `2 + 3` first, then `5 * 4` = 20. Without them, `*` runs first.',
      },
    },
  ],
});
