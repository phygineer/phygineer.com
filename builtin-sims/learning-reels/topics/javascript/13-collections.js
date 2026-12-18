Reels.chapter('javascript', {
  id: 'collections',
  title: 'Collections & iterators',
  summary: 'Map, Set, generators, symbols',
  cards: [
    {
      t: 'Map: a real dictionary',
      b: 'A `Map` stores key–value pairs. Unlike a plain object, its keys can be **any** type, it remembers insertion order, and it knows its own `size`.',
      code: `const ages = new Map();
ages.set('ada', 36).set('alan', 41);
console.log(ages.get('ada'), ages.size, ages.has('bob'));
console.log(ages);`,
      out: "36 2 false\nMap(2) { 'ada' => 36, 'alan' => 41 }",
    },
    {
      t: 'Objects as Map keys',
      b: 'A Map can use an object itself as a key. Lookups are by **identity**: an object that merely looks the same is a different key.',
      code: `const visits = new Map();
const page = { url: '/home' };
visits.set(page, 3);
console.log(visits.get(page), visits.get({ url: '/home' }));`,
      out: '3 undefined',
    },
    {
      t: 'Looping over a Map',
      b: 'A Map iterates over `[key, value]` pairs in insertion order. `Object.fromEntries` turns it into a plain object, for example to send as JSON.',
      code: `const stock = new Map([['apples', 4], ['pears', 0]]);
for (const [item, count] of stock) console.log(item, count);
console.log(Object.fromEntries(stock));`,
      out: 'apples 4\npears 0\n{ apples: 4, pears: 0 }',
    },
    {
      t: 'Set: unique values',
      b: 'A `Set` keeps each value only once. Adding a duplicate does nothing, and `has` checks membership quickly.',
      code: `const tags = new Set(['js', 'css', 'js']);
tags.add('html').add('css');
console.log(tags.size, tags.has('css'), [...tags]);`,
      out: "3 true ['js', 'css', 'html']",
    },
    {
      t: 'Remove duplicates in one line',
      b: 'Spread a Set built from an array to get the unique values, in first-seen order.',
      code: `const ids = [3, 1, 3, 2, 1];
console.log([...new Set(ids)]);`,
      out: '[3, 1, 2]',
    },
    {
      t: 'Set operations',
      b: 'Sets have built-in maths: `union`, `intersection`, `difference`, and checks such as `isSubsetOf`.',
      code: `const a = new Set([1, 2, 3]);
const b = new Set([2, 3, 4]);
console.log(a.intersection(b));
console.log(a.union(b));
console.log(a.difference(b), a.isSubsetOf(b));`,
      out: 'Set(2) { 2, 3 }\nSet(4) { 1, 2, 3, 4 }\nSet(1) { 1 } false',
      more: 'These methods arrived in browsers in 2024. On older engines, use arrays: `new Set([...a].filter(x => b.has(x)))` is the intersection.',
    },
    {
      t: 'WeakMap: memory-friendly links',
      b: 'A `WeakMap` uses objects as keys but does not keep them alive. When nothing else refers to a key object, its entry disappears automatically. It is ideal for caching extra data about objects you do not own.',
      code: `const meta = new WeakMap();
let node = { id: 1 };
meta.set(node, { clicks: 3 });
console.log(meta.get(node).clicks, meta.has({ id: 1 }));
node = null;`,
      out: '3 false',
    },
    {
      t: 'The iterator protocol',
      b: 'Every iterable has a `[Symbol.iterator]()` method that returns an **iterator**: an object whose `next()` returns `{ value, done }`. `for…of` and spread call it for you.',
      code: `const it = ['a', 'b'][Symbol.iterator]();
console.log(it.next());
console.log(it.next());
console.log(it.next());`,
      out: "{ value: 'a', done: false }\n{ value: 'b', done: false }\n{ value: undefined, done: true }",
    },
    {
      t: 'Generators',
      b: 'A `function*` can pause at each `yield` and resume later. Calling it returns an iterator, so values are produced lazily, one at a time. They can even go on forever.',
      code: `function* ids() {
  let id = 1;
  while (true) yield id++;
}
const gen = ids();
console.log(gen.next().value, gen.next().value, gen.next().value);`,
      out: '1 2 3',
    },
    {
      t: 'Make your own iterable',
      b: 'Give an object a generator method named `[Symbol.iterator]`, and it works with `for…of`, spread and `Array.from`.',
      code: `const range = {
  from: 1,
  to: 4,
  *[Symbol.iterator]() {
    for (let n = this.from; n <= this.to; n++) yield n;
  },
};
console.log([...range]);`,
      out: '[1, 2, 3, 4]',
    },
    {
      t: 'Iterator helpers',
      b: 'Iterators now have `map`, `filter`, `take` and `toArray`. They work lazily, so they can even process an endless generator.',
      code: `function* naturals() {
  let n = 1;
  while (true) yield n++;
}
const oddSquares = naturals()
  .map(n => n * n)
  .filter(n => n % 2)
  .take(4)
  .toArray();
console.log(oddSquares);`,
      out: '[1, 9, 25, 49]',
    },
    {
      t: 'Symbols: unique keys',
      b: 'Every `Symbol()` is unique, even when two have the same description. A symbol used as a key never clashes with other keys and is skipped by `Object.keys` and `JSON.stringify`.',
      code: `const id = Symbol('id');
const user = { name: 'Ada', [id]: 7 };
console.log(user[id], Object.keys(user), Symbol('id') === Symbol('id'));`,
      out: "7 ['name'] false",
    },
    {
      quiz: {
        ask: "What is `new Set('hello').size`?",
        options: ['5', '4', '1', 'It throws'],
        answer: 1,
        why: "A string is iterable, so the Set receives h, e, l, l, o. The duplicate l is dropped, leaving 4.",
      },
    },
    {
      quiz: {
        ask: 'When should you choose a Map over a plain object?',
        options: ['Never: they are identical', 'When keys are not strings, or entries are often added and removed', 'Only for JSON data', 'When you need methods on the object'],
        answer: 1,
        why: 'Maps take keys of any type, keep their order, report `size`, and are tuned for frequent additions and deletions. Objects suit fixed, named fields.',
      },
    },
    {
      quiz: {
        ask: 'What does calling a generator function return?',
        options: ['Its first yielded value', 'An array of all its values', 'An iterator that has not started running yet', 'A Promise'],
        answer: 2,
        why: 'The body does not run at all until you call `next()`. Each call runs it up to the next `yield`.',
      },
    },
  ],
});
