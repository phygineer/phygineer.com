Reels.chapter('javascript', {
  id: 'variables',
  title: 'Variables',
  summary: 'let, const, scope',
  cards: [
    {
      t: 'let: a name for a value',
      b: 'A variable is a labelled box for a value. `let` creates one that you can reassign later.',
      code: `let score = 0;
score = score + 10;
score += 5;
console.log(score);`,
      out: '15',
      more: '`score += 5` is shorthand for `score = score + 5`. The same pattern works with other operators: `-=`, `*=`, `/=`, `%=`, `**=`.',
    },
    {
      t: 'const: a name that stays put',
      b: '`const` creates a variable that can never be reassigned. Trying to reassign it throws a **TypeError**. Use `const` by default and switch to `let` only when the value really has to change.',
      code: `const pi = 3.14159;
try {
  pi = 3;
} catch (err) {
  console.log(err.name);
}
console.log(pi);`,
      out: 'TypeError\n3.14159',
    },
    {
      t: 'const does not freeze the value',
      b: '`const` locks the **name**, not the thing it points to. An array or object held in a `const` can still change inside.',
      code: `const list = [1, 2];
list.push(3);
console.log(list);

const user = { name: 'Ada' };
user.name = 'Grace';
console.log(user);`,
      out: "[1, 2, 3]\n{ name: 'Grace' }",
      more: 'To stop an object from changing, use `Object.freeze(obj)`. It is shallow: objects nested inside it can still change.\n\nIn practice most code relies on habit rather than freezing: create new objects instead of changing old ones.',
    },
    {
      t: 'Naming rules',
      b: 'Names may contain letters, digits, `$` and `_`, but may not start with a digit. They are **case-sensitive**. The convention is `camelCase` for variables and functions, and `UPPER_SNAKE_CASE` for fixed configuration values.',
      code: `let userName = 'Ada';
let username = 'Grace';
const MAX_USERS = 100;
console.log(userName, username, MAX_USERS);`,
      out: 'Ada Grace 100',
      more: 'Reserved words such as `class`, `return` and `new` cannot be used as variable names.\n\nGood names do most of the work of documentation: `elapsedMs` beats `t`, and `isVisible` reads naturally in `if (isVisible)`.',
    },
    {
      t: 'Block scope',
      b: '`let` and `const` live inside the nearest `{ }` block. An inner variable with the same name **shadows** the outer one only inside its block.',
      code: `let x = 'outer';
{
  let x = 'inner';
  console.log(x);
}
console.log(x);`,
      out: 'inner\nouter',
    },
    {
      t: 'Scope reaches outward, never inward',
      b: 'Code can read variables from the blocks around it, but not from blocks inside it. Each `{ }` is like a one-way mirror.',
      code: `const greeting = 'hi';
function speak() {
  const who = 'Ada';
  return greeting + ' ' + who;
}
console.log(speak());
console.log(typeof who);`,
      out: 'hi Ada\nundefined',
      more: '`typeof` is the one safe way to ask about a name that may not exist: it returns `\'undefined\'` instead of throwing.\n\nThe chain of enclosing scopes is called the **scope chain**. It is fixed by where code is written, not where it is called from. That is **lexical scope**, and it is what makes closures work.',
    },
    {
      t: 'var: the old way',
      b: '`var` predates `let`. It ignores blocks (it is scoped to the whole function) and its declaration is **hoisted**: it exists, as `undefined`, from the top of the function.',
      code: `console.log(typeof early);
var early = 1;

for (var i = 0; i < 3; i++) {}
console.log(i);`,
      out: 'undefined\n3',
      more: 'Because `var` leaks out of loops and `if` blocks, it causes subtle bugs, especially with closures in loops. Modern code uses `let` and `const` only. You will still meet `var` in older code.',
    },
    {
      t: 'The temporal dead zone',
      b: '`let` and `const` are hoisted too, but you cannot touch them before their line runs. That stretch is the **temporal dead zone**, and reading the variable there throws a ReferenceError instead of giving `undefined`.',
      code: `try {
  console.log(later);
  let later = 1;
} catch (err) {
  console.log(err.name);
}`,
      out: 'ReferenceError',
    },
    {
      t: 'Declared but not assigned',
      b: 'A `let` with no value starts as `undefined`. A `const` must be given its value straight away.',
      code: `let result;
console.log(result);
result = 42;
console.log(result);`,
      out: 'undefined\n42',
    },
    {
      t: 'Swap with destructuring',
      b: 'You can assign several variables at once from an array. That makes swapping two values a one-liner, with no temporary variable.',
      code: `let a = 1;
let b = 2;
[a, b] = [b, a];
console.log(a, b);`,
      out: '2 1',
    },
    {
      quiz: {
        ask: 'Which keyword should you reach for first?',
        options: ['`var`', '`let`', '`const`', 'No keyword at all'],
        answer: 2,
        why: 'Start with `const`. It tells the reader the name never changes, and it catches accidental reassignment. Use `let` only when you must reassign.',
      },
    },
    {
      code: `let n = 1;
{
  let n = 2;
}
console.log(n);`,
      out: '1',
      quiz: {
        ask: 'What does this print?',
        options: ['1', '2', 'undefined', 'An error'],
        answer: 0,
        why: 'The inner `n` is a different variable that only lives inside the braces. The outer `n` is still 1.',
      },
    },
    {
      quiz: {
        ask: 'After `const items = []; items.push(\'a\');`, what is `items`?',
        options: ["`['a']`", '`[]`, the push was blocked', 'A TypeError is thrown', '`undefined`'],
        answer: 0,
        why: '`const` only stops `items = something else`. Changing the array\'s contents is allowed.',
      },
    },
  ],
});
