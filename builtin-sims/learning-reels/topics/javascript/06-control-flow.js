Reels.chapter('javascript', {
  id: 'flow',
  title: 'Control flow',
  summary: 'Conditions, loops, logical operators',
  cards: [
    {
      t: 'if, else if, else',
      b: 'The program runs the first branch whose condition is truthy and skips the rest.',
      code: `const temp = 30;
if (temp > 25) {
  console.log('hot');
} else if (temp > 15) {
  console.log('mild');
} else {
  console.log('cold');
}`,
      out: 'hot',
    },
    {
      t: 'The ternary operator',
      b: '`condition ? a : b` is an **expression** form of if/else. Use it to choose between two values, not to run two different actions.',
      code: `const age = 20;
const label = age >= 18 ? 'adult' : 'minor';
console.log(label);
console.log(\`\${3} item\${3 === 1 ? '' : 's'}\`);`,
      out: 'adult\n3 items',
    },
    {
      t: '&& and || return values',
      b: '`a || b` returns the first truthy value, or the last value if none is truthy. `a && b` returns the first falsy value, or the last one. Neither has to return a boolean.',
      code: `console.log('a' || 'b', '' || 'b');
console.log('a' && 'b', 0 && 'b');`,
      out: 'a b\nb 0',
      more: 'Both **short-circuit**: in `a && b`, if `a` is falsy then `b` is never evaluated. That is why `user && user.name` was the safe-access idiom before `?.` existed.\n\n`!` flips truthiness, and `!!x` turns any value into a real boolean.',
    },
    {
      t: '?? keeps real zeros',
      b: '`??` (nullish coalescing) falls back only when the left side is `null` or `undefined`. `||` also falls back on `0`, `\'\'` and `false`, which are often perfectly good values.',
      code: `const count = 0;
console.log(count || 10, count ?? 10);
const title = '';
console.log(title || 'Untitled', title ?? 'Untitled');`,
      out: '10 0\nUntitled ',
    },
    {
      t: 'Optional chaining ?.',
      b: '`a?.b` gives `undefined` instead of throwing when `a` is null or undefined. It also works for method calls (`?.()`) and brackets (`?.[ ]`).',
      code: `const user = { profile: { name: 'Ada' } };
console.log(user.profile?.name);
console.log(user.settings?.theme);
console.log(user.greet?.());`,
      out: 'Ada\nundefined\nundefined',
      more: 'Do not sprinkle `?.` everywhere. If a value should always exist, a loud error helps you find the real bug. Use `?.` where "missing" is a normal, expected state.',
    },
    {
      t: 'switch',
      b: '`switch` compares one value against several `case`s using `===`. Without `break` or `return`, execution **falls through** into the next case, which lets several cases share code.',
      code: `function kind(day) {
  switch (day) {
    case 'sat':
    case 'sun':
      return 'weekend';
    default:
      return 'weekday';
  }
}
console.log(kind('sun'), kind('mon'));`,
      out: 'weekend weekday',
    },
    {
      t: 'Lookup tables beat long switches',
      b: 'When each case just maps a key to a value, an object is shorter and easier to extend than a `switch`.',
      code: `const sounds = { cat: 'meow', dog: 'woof', cow: 'moo' };
const speak = animal => sounds[animal] ?? '…';
console.log(speak('dog'), speak('fish'));`,
      out: 'woof …',
    },
    {
      t: 'The for loop',
      b: '`for (start; condition; step)`: run `start` once, then repeat the body while `condition` is true, running `step` after each pass.',
      code: `let total = 0;
for (let i = 1; i <= 5; i++) {
  total += i;
}
console.log(total);`,
      out: '15',
    },
    {
      t: 'while and do…while',
      b: '`while` checks its condition before each pass, so the body may never run. `do…while` checks after, so the body always runs at least once.',
      code: `let n = 1;
while (n < 100) n *= 2;
console.log(n);

let tries = 0;
do {
  tries++;
} while (false);
console.log(tries);`,
      out: '128\n1',
    },
    {
      t: 'for…of walks through values',
      b: '`for…of` works on anything **iterable**: arrays, strings, Maps, Sets and more. It is the default loop for collections.',
      code: `for (const ch of 'hey') console.log(ch);
for (const [i, fruit] of ['fig', 'kiwi'].entries()) console.log(i, fruit);`,
      out: 'h\ne\ny\n0 fig\n1 kiwi',
    },
    {
      t: 'for…in walks through keys',
      b: '`for…in` loops over an object\'s property **names**. Avoid it for arrays: you get index strings, plus any inherited enumerable properties.',
      code: `const scores = { ada: 3, alan: 5 };
for (const key in scores) console.log(key, scores[key]);`,
      out: 'ada 3\nalan 5',
    },
    {
      t: 'break and continue',
      b: '`continue` skips to the next pass of the loop. `break` leaves the loop entirely.',
      code: `for (let i = 0; i < 10; i++) {
  if (i % 2) continue;
  if (i > 6) break;
  console.log(i);
}`,
      out: '0\n2\n4\n6',
    },
    {
      t: 'Breaking out of nested loops',
      b: 'A **label** names a loop, so `break label` can exit an outer loop from inside an inner one.',
      code: `outer: for (let i = 0; i < 3; i++) {
  for (let j = 0; j < 3; j++) {
    if (i * j === 2) break outer;
    console.log(i, j);
  }
}`,
      out: '0 0\n0 1\n0 2\n1 0\n1 1',
      more: 'Labels are rare in everyday code. Often the clearer move is to put the loops in a function and `return` from it.',
    },
    {
      t: 'Logical assignment',
      b: '`a ??= b` assigns only if `a` is null or undefined. `a ||= b` assigns if `a` is falsy, and `a &&= b` assigns if `a` is truthy.',
      code: `let a = null;
a ??= 'default';
let b = 1;
b ||= 99;
let c = 1;
c &&= 'set';
console.log(a, b, c);`,
      out: 'default 1 set',
    },
    {
      quiz: {
        ask: "What is `0 ?? 'x'`?",
        options: ["`'x'`", '`0`', '`null`', '`undefined`'],
        answer: 1,
        why: '`??` falls back only on null and undefined. 0 is a real value, so it is kept.',
      },
    },
    {
      quiz: {
        ask: 'What does `for…in` give you on an array?',
        options: ['The values', 'Index strings like `\'0\'`, `\'1\'`', '`[index, value]` pairs', 'Nothing: it throws'],
        answer: 1,
        why: '`for…in` lists property names, and array indexes are property names (strings). Use `for…of` for values.',
      },
    },
    {
      quiz: {
        ask: "What does `'' || 'b' || 'c'` return?",
        options: ["`''`", "`'b'`", "`'c'`", '`true`'],
        answer: 1,
        why: '`||` returns the first truthy value it meets and stops there, so it never looks at `\'c\'`.',
      },
    },
  ],
});
