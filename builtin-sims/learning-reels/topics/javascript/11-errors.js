Reels.chapter('javascript', {
  id: 'errors',
  title: 'Errors',
  summary: 'throw, try/catch, custom errors',
  cards: [
    {
      t: 'throw and catch',
      b: '`throw` stops normal execution and jumps to the nearest `catch`. Throw `Error` objects, not strings: an Error carries a `message` and a stack trace.',
      code: `function divide(a, b) {
  if (b === 0) throw new Error('Cannot divide by zero');
  return a / b;
}
try {
  divide(1, 0);
} catch (err) {
  console.log('Caught:', err.message);
}`,
      out: 'Caught: Cannot divide by zero',
    },
    {
      t: 'Uncaught errors stop everything',
      b: 'If nothing catches an error, the current script stops at that line and the error appears in the console. Code after it never runs.',
      code: `console.log('before');
throw new Error('boom');
console.log('after');`,
      out: 'before\nUncaught Error: boom',
    },
    {
      t: 'finally always runs',
      b: '`finally` runs whether the `try` succeeded, threw an error, or returned early. It is the place to close files, stop spinners and release locks.',
      code: `function load() {
  try {
    console.log('loading');
    return 'data';
  } finally {
    console.log('cleanup');
  }
}
console.log(load());`,
      out: 'loading\ncleanup\ndata',
    },
    {
      t: 'The built-in error types',
      b: '**TypeError**: the wrong kind of value, such as reading a property of `null`. **ReferenceError**: an unknown name. **RangeError**: a number out of range. **SyntaxError**: code or JSON that cannot be parsed.',
      code: `const attempts = [
  () => null.length,
  () => notDefinedAnywhere(),
  () => new Array(-1),
  () => JSON.parse('{bad json}'),
];
for (const attempt of attempts) {
  try {
    attempt();
  } catch (err) {
    console.log(err.name);
  }
}`,
      out: 'TypeError\nReferenceError\nRangeError\nSyntaxError',
    },
    {
      t: 'Custom error classes',
      b: 'Extend `Error` to add your own types and extra details. Callers can then use `instanceof` to handle each kind differently.',
      code: `class ValidationError extends Error {
  constructor(field, message) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}
try {
  throw new ValidationError('email', 'Email is required');
} catch (err) {
  console.log(err.name, err.field, err instanceof Error);
}`,
      out: 'ValidationError email true',
    },
    {
      t: 'Wrap with a cause',
      b: 'When you catch a low-level error and throw a clearer one, pass the original as `cause` so the full story is kept.',
      code: `try {
  try {
    JSON.parse('{');
  } catch (err) {
    throw new Error('Config is broken', { cause: err });
  }
} catch (err) {
  console.log(err.message, '←', err.cause.name);
}`,
      out: 'Config is broken ← SyntaxError',
    },
    {
      t: 'Catch narrowly, rethrow the rest',
      b: 'Handle only the errors you expect, and `throw` everything else again. Swallowing every error hides real bugs.',
      code: `function parse(text) {
  try {
    return JSON.parse(text);
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}
console.log(parse('[1, 2]'), parse('oops'));`,
      out: '[1, 2] null',
      more: 'An empty `catch {}` is almost always a bug waiting to happen. If you truly want to ignore an error, write a comment saying why, so the next reader knows it was deliberate.',
    },
    {
      t: 'catch without a variable',
      b: 'If you do not need the error object, you can leave out the `(err)`.',
      code: `function isJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
console.log(isJson('{"a":1}'), isJson('{a:1}'));`,
      out: 'true false',
    },
    {
      t: 'Validate early',
      b: 'Check inputs at the top of a function and throw a clear error straight away. That beats letting a bad value travel and fail somewhere far away.',
      code: `function setAge(age) {
  if (!Number.isInteger(age) || age < 0) {
    throw new RangeError(\`Bad age: \${age}\`);
  }
  return age;
}
try {
  setAge(-3);
} catch (err) {
  console.log(\`\${err.name}: \${err.message}\`);
}`,
      out: 'RangeError: Bad age: -3',
    },
    {
      t: 'Reading a stack trace',
      b: 'An error\'s `stack` lists the function calls that led to it, most recent first. Read it from the top: the first line that points into your own code is usually where to look.',
      code: `function a() { b(); }
function b() { c(); }
function c() { throw new Error('deep'); }
try {
  a();
} catch (err) {
  console.log(err.stack);
}`,
      more: 'Each browser formats stacks a little differently: Chrome writes `at c (file.js:3:22)` and Firefox writes `c@file.js:3:22`. Both list `c`, then `b`, then `a`, then the code that called them.\n\nThe numbers after the file name are the **line** and **column**. Dev tools make them clickable.',
    },
    {
      quiz: {
        ask: 'A `try` block runs `return 1;` and its `finally` block logs something. Does the log happen?',
        options: ['No, `return` exits immediately', 'Yes, `finally` runs before the function returns', 'Only if an error was thrown', 'It is a SyntaxError'],
        answer: 1,
        why: '`finally` runs on every way out of `try`: normal completion, `return`, `break` and thrown errors.',
      },
    },
    {
      quiz: {
        ask: 'What is `err.name` after `undefined.foo` throws?',
        options: ['`ReferenceError`', '`TypeError`', '`RangeError`', '`SyntaxError`'],
        answer: 1,
        why: 'You can only read properties from values that can have them, and `undefined` cannot. Using the wrong **type** of value is a TypeError.',
      },
    },
    {
      quiz: {
        ask: 'Why throw `new Error(\'x\')` rather than the string `\'x\'`?',
        options: ['Strings cannot be thrown', 'Errors carry a stack trace and a name', 'Strings are slower to throw', 'There is no difference'],
        answer: 1,
        why: 'Any value can be thrown, but only Error objects record where they came from. A thrown string leaves you guessing.',
      },
    },
  ],
});
