Reels.chapter('javascript', {
  id: 'habits',
  title: 'Modules & good habits',
  summary: 'Modules, dates, regex, everyday patterns',
  cards: [
    {
      t: 'Modules: export and import',
      b: 'Each file can be a **module** with its own scope. It shares things with `export`, and other files bring them in with `import`. A file can also have one `default` export.',
      code: `// math.js
export const PI = 3.14159;
export function area(r) {
  return PI * r * r;
}
export default function circle(r) {
  return { r, area: area(r) };
}

// main.js
import circle, { area, PI } from './math.js';
console.log(area(2), circle(1));`,
      run: false,
      more: 'In a web page, load the entry file with `<script type="module" src="main.js"></script>`. Modules run in strict mode, run only once however many files import them, and are deferred until the HTML has been parsed.\n\nNamed exports are generally preferred: editors can find them, and renaming an import (`import { area as circleArea }`) stays explicit.',
    },
    {
      t: 'Dynamic import',
      b: '`import()` used as a function loads a module **on demand** and returns a promise. Use it to load heavy code only when it is needed.',
      code: `button.addEventListener('click', async () => {
  const { renderChart } = await import('./chart.js');
  renderChart(data);
});`,
      run: false,
    },
    {
      t: 'console beyond log',
      b: '`console.warn` and `console.error` stand out in the console. Logging an object shows its structure, and wrapping variables in braces labels them: `console.log({ x, y })`.',
      code: `const x = 3;
const y = 4;
console.warn('Low battery');
console.error('Disk full');
console.log({ x, y });`,
      out: 'Low battery\nDisk full\n{ x: 3, y: 4 }',
      more: 'Browser dev tools offer more: `console.table(rows)`, `console.time(\'label\')` with `console.timeEnd(\'label\')`, and the `debugger;` statement, which pauses execution at that line when dev tools are open.',
    },
    {
      t: 'Prefer methods that do not mutate',
      b: 'Newer array methods return copies: `toSorted`, `toReversed`, `with` and `toSpliced`. Code that never changes shared data in place has fewer surprises.',
      code: `const scores = [3, 1, 2];
const sorted = scores.toSorted();
const added = [...scores, 4];
const updated = scores.with(0, 99);
console.log(scores, sorted, added, updated);`,
      out: '[3, 1, 2] [1, 2, 3] [3, 1, 2, 4] [99, 1, 2]',
    },
    {
      t: 'Early returns',
      b: 'Deal with the special cases first and `return`. The main logic is then left unindented at the bottom, which keeps it easy to read.',
      code: `function shippingCost(order) {
  if (!order) return 0;
  if (order.total >= 50) return 0;
  if (order.express) return 15;
  return 5;
}
console.log(shippingCost({ total: 80 }), shippingCost({ total: 20, express: true }), shippingCost({ total: 20 }));`,
      out: '0 15 5',
    },
    {
      t: 'Name your magic numbers',
      b: 'A bare number in code makes the reader guess what it means. Give it a name that says what it is, and show how it is made up.',
      code: `// Unclear
const d = 86400000;
// Clear
const MS_PER_DAY = 24 * 60 * 60 * 1000;
console.log(d === MS_PER_DAY);`,
      out: 'true',
    },
    {
      t: 'Dates: months start at 0',
      b: 'In `Date`, months are numbered **0–11**, so January is 0. Days that overflow roll forward: adding one month to January 31st lands in March. Work in UTC or ISO strings to avoid time-zone surprises.',
      code: `const d = new Date(Date.UTC(2024, 0, 31));
console.log(d.toISOString().slice(0, 10));
d.setUTCMonth(d.getUTCMonth() + 1);
console.log(d.toISOString().slice(0, 10));`,
      out: '2024-01-31\n2024-03-02',
      more: 'For displaying dates, `Intl.DateTimeFormat` handles languages and time zones. A newer API called **Temporal** fixes most of Date\'s design problems; check that your target browsers support it before relying on it.',
    },
    {
      t: 'Regular expressions',
      b: 'A **regex** describes a pattern in text: `\\d` is a digit, `{3}` means "exactly three", `^` and `$` mark the start and end, and the `g` flag finds every match. Parentheses capture parts you can reuse as `$1`, `$2` and so on.',
      code: `const text = 'Call 555-1234 or 555-9876';
console.log(text.match(/\\d{3}-\\d{4}/g));
console.log(/^\\w+@\\w+\\.\\w+$/.test('ada@example.com'));
console.log('2024-05-06'.replace(/(\\d+)-(\\d+)-(\\d+)/, '$3/$2/$1'));`,
      out: "['555-1234', '555-9876']\ntrue\n06/05/2024",
    },
    {
      t: 'Debounce',
      b: 'A debounced function waits until calls **stop** for a moment, then runs once. Use it for search-as-you-type, autosave and resize handlers.',
      code: `function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}
const save = debounce(text => console.log('saved:', text), 100);
save('H');
save('He');
save('Hello');`,
      out: 'saved: Hello',
    },
    {
      t: 'Memoise expensive work',
      b: 'Cache the results of a pure function by its input. This naive Fibonacci would take ages without the cache, and with it the answer is instant.',
      code: `function memo(fn) {
  const cache = new Map();
  return n => {
    if (!cache.has(n)) cache.set(n, fn(n));
    return cache.get(n);
  };
}
const fib = memo(n => (n < 2 ? n : fib(n - 1) + fib(n - 2)));
console.log(fib(70));`,
      out: '190392490709135',
    },
    {
      t: 'Small functions, clear names',
      b: 'If you need a comment to explain what a block of code does, move the block into a function whose name says it.',
      code: `const isAdult = person => person.age >= 18;
const byName = (a, b) => a.name.localeCompare(b.name);

const people = [{ name: 'Zed', age: 30 }, { name: 'Amy', age: 12 }, { name: 'Bo', age: 45 }];
console.log(people.filter(isAdult).toSorted(byName).map(p => p.name));`,
      out: "['Bo', 'Zed']",
    },
    {
      t: 'What to learn next',
      b: 'You now know the core language. Next steps: the **DOM** (changing web pages), **npm** and Node.js, **TypeScript** (JavaScript with types), and testing. The fastest way to learn is to build something small you actually want.\n\nSwitch to **Mix** at the top to review everything in an endless shuffle.',
    },
    {
      quiz: {
        ask: 'Given `export default function f() {}` in a.js, which import is right?',
        options: ["`import { f } from './a.js'`", "`import f from './a.js'`", "`import * from './a.js'`", "`require('./a.js').f`"],
        answer: 1,
        why: 'A default export is imported without braces, under any name you like. Braces are for named exports.',
      },
    },
    {
      quiz: {
        ask: 'What is `new Date(2024, 1, 1)`?',
        options: ['January 1st, 2024', 'February 1st, 2024', 'January 2nd, 2024', 'An Invalid Date'],
        answer: 1,
        why: 'Months count from 0, so 1 means February. Days start at 1, though.',
      },
    },
    {
      quiz: {
        ask: 'A user types "hello" into a debounced search box (300 ms). How many searches run?',
        options: ['5, one per key', '1, after they pause', '0', '2'],
        answer: 1,
        why: 'Each keystroke cancels the pending timer and starts a new one. Only after 300 ms without typing does the search run, once.',
      },
    },
  ],
});
