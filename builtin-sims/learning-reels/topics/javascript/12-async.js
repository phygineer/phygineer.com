Reels.chapter('javascript', {
  id: 'async',
  title: 'Async',
  summary: 'Event loop, promises, async/await',
  cards: [
    {
      t: 'One thread, many waits',
      b: 'JavaScript runs one piece of code at a time. Slow jobs, such as timers and network requests, are handed off, and their callbacks run **later**, once the current code has finished.',
      code: `console.log('1');
setTimeout(() => console.log('3'), 0);
console.log('2');`,
      out: '1\n2\n3',
      more: 'This is the **event loop**: run all the current code, then take the next waiting task and run it, and repeat. A timer of 0 ms only means "as soon as you are free", never "right now".\n\nBecause there is one thread, a long loop blocks everything: clicks, rendering and timers wait until it finishes.',
    },
    {
      t: 'Promises',
      b: 'A **Promise** is a placeholder for a value that is not ready yet. It ends up either **fulfilled** with a value or **rejected** with an error. `.then` runs when it is fulfilled.',
      code: `const wait = (ms, value) =>
  new Promise(resolve => setTimeout(() => resolve(value), ms));

wait(300, 'done').then(v => console.log(v));
console.log('waiting…');`,
      out: 'waiting…\ndone',
    },
    {
      t: 'async and await',
      b: '`await` pauses an `async` function until a promise settles, then gives you its value. Async code then reads like ordinary code, from top to bottom.',
      code: `const wait = ms => new Promise(r => setTimeout(r, ms));

async function brew() {
  console.log('boiling');
  await wait(300);
  console.log('steeping');
  await wait(300);
  return 'tea';
}
const drink = await brew();
console.log(drink);`,
      out: 'boiling\nsteeping\ntea',
      more: 'These cards run your code inside an async function, so `await` works at the top level. In real projects, top-level await works in ES modules; in classic scripts, `await` is allowed only inside an `async` function.',
    },
    {
      t: 'async functions return promises',
      b: 'Whatever an `async` function returns is wrapped in a promise. Forget the `await` and you are holding the promise, not the value.',
      code: `async function getScore() {
  return 42;
}
const score = getScore();
console.log(score instanceof Promise);
console.log(await score);`,
      out: 'true\n42',
    },
    {
      t: 'Errors in async code',
      b: 'A rejected promise behaves like a thrown error at the `await`, so ordinary `try/catch` handles it.',
      code: `async function fetchUser(id) {
  if (id < 0) throw new Error('No such user');
  return { id };
}
try {
  await fetchUser(-1);
} catch (err) {
  console.log('Failed:', err.message);
}
console.log(await fetchUser(7));`,
      out: 'Failed: No such user\n{ id: 7 }',
    },
    {
      t: 'Promise.all runs things in parallel',
      b: 'Start several jobs at once, then `await Promise.all` for every result. Three 300 ms waits take about 300 ms in total, not 900 ms.',
      code: `const wait = (ms, v) => new Promise(r => setTimeout(() => r(v), ms));
const start = Date.now();
const results = await Promise.all([wait(300, 'a'), wait(300, 'b'), wait(300, 'c')]);
const took = Date.now() - start;
console.log(results, took < 600 ? 'in parallel' : 'one by one');`,
      out: "['a', 'b', 'c'] in parallel",
      more: '`await` inside a `for` loop runs the jobs **one after another**. That is right when each step needs the one before, and slow when they are independent.\n\n`Promise.all` rejects as soon as **any** job fails. Use `Promise.allSettled` if you want every outcome.',
    },
    {
      t: 'allSettled: every outcome',
      b: '`Promise.allSettled` waits for everything and reports each result as fulfilled or rejected. It never rejects itself.',
      code: `const results = await Promise.allSettled([
  Promise.resolve(1),
  Promise.reject(new Error('nope')),
  Promise.resolve(3),
]);
console.log(results.map(r => r.status));
console.log(results[1].reason.message);`,
      out: "['fulfilled', 'rejected', 'fulfilled']\nnope",
    },
    {
      t: 'race: build a timeout',
      b: '`Promise.race` settles as soon as the **first** promise settles. Race a slow job against a timer to give up on it after a while.',
      code: `const wait = (ms, v) => new Promise(r => setTimeout(() => r(v), ms));
const timeout = ms =>
  new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out')), ms));
try {
  await Promise.race([wait(500, 'slow answer'), timeout(100)]);
} catch (err) {
  console.log(err.message);
}`,
      out: 'Timed out',
    },
    {
      t: 'Microtasks run first',
      b: 'Promise callbacks are **microtasks**, and they run before the next **macrotask**, such as a timer. That is why "promise" prints before "timeout" even though the timer was set first.',
      code: `setTimeout(() => console.log('timeout'), 0);
Promise.resolve().then(() => console.log('promise'));
queueMicrotask(() => console.log('microtask'));
console.log('sync');`,
      out: 'sync\npromise\nmicrotask\ntimeout',
    },
    {
      t: 'From callbacks to promises',
      b: 'Older APIs take a callback of the form `(err, result)`. Wrap one in a Promise once, and you can `await` it from then on.',
      code: `function oldApi(x, callback) {
  setTimeout(() => callback(null, x * 2), 50);
}
const newApi = x =>
  new Promise((resolve, reject) => {
    oldApi(x, (err, result) => (err ? reject(err) : resolve(result)));
  });
console.log(await newApi(21));`,
      out: '42',
    },
    {
      t: 'fetch: talking to servers',
      b: '`fetch` requests a URL and returns a promise for the response. Check `res.ok` yourself: HTTP errors such as 404 do **not** reject. Only network failures do.',
      code: `const res = await fetch('https://api.example.com/users/1');
if (!res.ok) throw new Error(\`HTTP \${res.status}\`);
const user = await res.json();
console.log(user.name);`,
      run: false,
      more: 'This card cannot run here, because the lesson frame has no network access. A typical POST request looks like this:\n\n`fetch(url, { method: \'POST\', headers: { \'Content-Type\': \'application/json\' }, body: JSON.stringify(data) })`\n\nTo cancel a request, pass `signal: AbortSignal.timeout(5000)`.',
    },
    {
      t: 'Async iteration',
      b: 'An `async function*` yields values over time, and `for await…of` consumes them as they arrive. It suits streams, paged APIs and countdowns.',
      code: `async function* countdown(n) {
  while (n > 0) {
    await new Promise(r => setTimeout(r, 150));
    yield n--;
  }
}
for await (const n of countdown(3)) console.log(n);
console.log('liftoff');`,
      out: '3\n2\n1\nliftoff',
    },
    {
      quiz: {
        ask: 'What order does this print in?',
        options: ['A B C', 'A C B', 'C A B', 'B A C'],
        answer: 1,
        why: 'The synchronous logs run first (A, then C). The `.then` callback is a microtask that runs only after the current code finishes, so B comes last.',
      },
      code: `console.log('A');
Promise.resolve().then(() => console.log('B'));
console.log('C');`,
      out: 'A\nC\nB',
    },
    {
      quiz: {
        ask: 'What does an `async` function always return?',
        options: ['Its return value, directly', 'A Promise', '`undefined`', 'A callback'],
        answer: 1,
        why: 'Even `async () => 42` returns a Promise that resolves to 42. Use `await` (or `.then`) to get the value.',
      },
    },
    {
      quiz: {
        ask: '`fetch` gets a 404 response. What happens?',
        options: ['The promise rejects', 'It resolves, and `res.ok` is false', 'It throws a TypeError', 'It retries automatically'],
        answer: 1,
        why: 'fetch rejects only when no response arrives at all (for example, the network is down). A 404 is still a response, so check `res.ok` or `res.status`.',
      },
    },
  ],
});
