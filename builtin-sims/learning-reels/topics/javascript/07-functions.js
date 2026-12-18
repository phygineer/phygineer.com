Reels.chapter('javascript', {
  id: 'functions',
  title: 'Functions',
  summary: 'Parameters, arrows, closures, recursion',
  cards: [
    {
      t: 'Declaring a function',
      b: 'A function is a reusable block of code. It takes **parameters**, and `return` sends a value back to the caller.',
      code: `function add(a, b) {
  return a + b;
}
console.log(add(2, 3), add(10, -4));`,
      out: '5 6',
    },
    {
      t: 'No return means undefined',
      b: 'A function without a `return`, or with a bare `return;`, gives back `undefined`. `return` also ends the function immediately.',
      code: `function log(msg) {
  console.log(msg);
}
const result = log('hi');
console.log(result);`,
      out: 'hi\nundefined',
    },
    {
      t: 'Declarations are hoisted',
      b: 'A `function` declaration can be called **before** the line where it is written: the engine sets it up while preparing the scope.',
      code: `console.log(square(4));

function square(x) {
  return x * x;
}`,
      out: '16',
      more: 'Function **expressions** (`const f = function…` or `const f = () => …`) are not hoisted this way. They follow `const` rules, so calling one early throws a ReferenceError.',
    },
    {
      t: 'Arrow functions',
      b: '`x => x * 2` is a short function. With one expression and no braces, its value is returned automatically. With braces, you write `return` yourself.',
      code: `const double = x => x * 2;
const sum = (a, b) => {
  return a + b;
};
console.log(double(4), sum(1, 2));`,
      out: '8 3',
      more: 'Arrows differ from regular functions in more than syntax: they have no `this` of their own (they use the surrounding one), no `arguments` object, and they cannot be called with `new`. That makes them ideal for callbacks and less suited to object methods.',
    },
    {
      t: 'Returning an object from an arrow',
      b: 'Wrap the object in parentheses. Without them, `{` is read as the start of a function body.',
      code: `const make = name => ({ name, active: true });
const broken = name => { name };
console.log(make('Ada'));
console.log(broken('Ada'));`,
      out: "{ name: 'Ada', active: true }\nundefined",
    },
    {
      t: 'Default parameters',
      b: 'A default is used when the argument is missing or `undefined`. Passing `null` does **not** trigger it.',
      code: `function greet(name = 'friend') {
  return \`Hi, \${name}\`;
}
console.log(greet(), greet('Ada'), greet(null));`,
      out: 'Hi, friend Hi, Ada Hi, null',
    },
    {
      t: 'Rest parameters',
      b: '`...args` collects any number of arguments into a real array.',
      code: `function total(...nums) {
  return nums.reduce((sum, n) => sum + n, 0);
}
console.log(total(1, 2, 3), total());`,
      out: '6 0',
    },
    {
      t: 'Missing and extra arguments',
      b: 'JavaScript does not check how many arguments you pass. Missing ones are `undefined`, and extra ones are ignored.',
      code: `function f(a, b) {
  console.log(a, b);
}
f(1);
f(1, 2, 3);`,
      out: '1 undefined\n1 2',
    },
    {
      t: 'Functions are values',
      b: 'Functions can be stored in variables, objects and arrays, passed as arguments and returned from other functions. They are **first-class** values.',
      code: `const ops = {
  add: (a, b) => a + b,
  mul: (a, b) => a * b,
};
console.log(ops.mul(3, 4));
console.log(typeof ops.add, ops.add.length);`,
      out: '12\nfunction 2',
    },
    {
      t: 'Callbacks',
      b: 'A **callback** is a function you hand to another function, to be called later or once per item.',
      code: `function repeat(n, fn) {
  for (let i = 0; i < n; i++) fn(i);
}
repeat(3, i => console.log('tick', i));`,
      out: 'tick 0\ntick 1\ntick 2',
    },
    {
      t: 'Closures',
      b: 'A function remembers the variables of the scope where it was created, even after that scope has finished. That memory is a **closure**. Each call to `counter()` makes a fresh, private `count`.',
      code: `function counter() {
  let count = 0;
  return () => ++count;
}
const next = counter();
next();
next();
console.log(next());
const other = counter();
console.log(other());`,
      out: '3\n1',
      more: 'Closures are how JavaScript gives you private state without classes. Nothing outside `counter` can read or reset `count`; the only way in is the function it returned.\n\nThe same idea powers event handlers, memoisation, React hooks and the module pattern.',
    },
    {
      t: 'Closures in loops',
      b: '`let` creates a new binding for **each** loop pass, so every function remembers its own `i`. `var` shares a single variable, and by the time the functions run it is 3.',
      code: `const fns = [];
for (let i = 0; i < 3; i++) fns.push(() => i);
console.log(fns.map(f => f()));

const old = [];
for (var j = 0; j < 3; j++) old.push(() => j);
console.log(old.map(f => f()));`,
      out: '[0, 1, 2]\n[3, 3, 3]',
    },
    {
      t: 'Functions that make functions',
      b: 'A function can return a new function that is configured by its arguments. This is sometimes called a **factory**.',
      code: `const multiplier = factor => x => x * factor;
const triple = multiplier(3);
const half = multiplier(0.5);
console.log(triple(5), half(5));`,
      out: '15 2.5',
    },
    {
      t: 'Recursion',
      b: 'A function can call itself. Every recursive function needs a **base case** that stops the chain.',
      code: `function factorial(n) {
  return n <= 1 ? 1 : n * factorial(n - 1);
}
console.log(factorial(5), factorial(10));`,
      out: '120 3628800',
      more: 'Each call takes a frame on the **call stack**. Recurse too deeply (tens of thousands of levels) and you get `RangeError: Maximum call stack size exceeded`. Deep work usually goes in a loop instead.',
    },
    {
      t: 'Pure functions',
      b: 'A **pure** function returns the same output for the same input and changes nothing outside itself. Pure functions are easy to test and to reason about.',
      code: `let total = 0;
function addImpure(x) {
  total += x;
  return total;
}
function addPure(a, b) {
  return a + b;
}
console.log(addImpure(5), addImpure(5));
console.log(addPure(5, 5), addPure(5, 5));`,
      out: '5 10\n10 10',
    },
    {
      t: 'Run once, right away',
      b: 'An **IIFE** (immediately invoked function expression) runs as soon as it is defined. It was the classic way to keep variables private before modules.',
      code: `(() => {
  const secret = 42;
  console.log('ran once', secret);
})();
console.log(typeof secret);`,
      out: 'ran once 42\nundefined',
    },
    {
      quiz: {
        ask: 'What does `(x => { x * 2 })(4)` return?',
        options: ['`8`', '`undefined`', 'A SyntaxError', '`NaN`'],
        answer: 1,
        why: 'With braces, an arrow needs an explicit `return`. The body computes `x * 2` and then throws the result away.',
      },
    },
    {
      quiz: {
        ask: 'Calling `const f = () => 1` on a line **before** its declaration…',
        options: ['returns 1', 'returns undefined', 'throws a ReferenceError', 'throws a TypeError'],
        answer: 2,
        why: 'Only `function` declarations are hoisted ready to call. A `const` sits in the temporal dead zone until its line runs.',
      },
    },
    {
      quiz: {
        ask: "What does `greet(undefined)` return, given `function greet(n = 'you') { return n; }`?",
        options: ['`undefined`', "`'you'`", '`null`', "`'undefined'`"],
        answer: 1,
        why: 'Passing `undefined` counts as "missing", so the default is used. Only `null` and other values bypass it.',
      },
    },
  ],
});
