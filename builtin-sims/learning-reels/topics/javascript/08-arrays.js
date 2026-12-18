Reels.chapter('javascript', {
  id: 'arrays',
  title: 'Arrays',
  summary: 'map, filter, reduce, sorting, spreading',
  cards: [
    {
      t: 'Ordered lists',
      b: 'An array holds values in order, counting from **0**. Arrays can mix types and grow and shrink as needed.',
      code: `const fruits = ['apple', 'banana', 'cherry'];
console.log(fruits[1], fruits.length, fruits.at(-1));
console.log(fruits[5]);`,
      out: 'banana 3 cherry\nundefined',
    },
    {
      t: 'Adding and removing at the ends',
      b: '`push` and `pop` work at the end of the array. `unshift` and `shift` work at the start. All four change the array in place.',
      code: `const stack = [1, 2];
stack.push(3);
console.log(stack.pop(), stack);
stack.unshift(0);
console.log(stack.shift(), stack);`,
      out: '3 [1, 2]\n0 [1, 2]',
      more: '`push` and `pop` are fast whatever the size. `shift` and `unshift` have to renumber every element, so on large arrays they are slow. For a big queue, keep an index that moves forward instead of shifting.',
    },
    {
      t: 'map: transform every item',
      b: '`map` calls your function on each element and returns a **new** array of the results, the same length as the original. The original array is untouched.',
      code: `const nums = [1, 2, 3];
const squares = nums.map(n => n * n);
console.log(squares, nums);`,
      out: '[1, 4, 9] [1, 2, 3]',
    },
    {
      t: 'filter: keep what matches',
      b: '`filter` returns a new array containing only the items for which your function returns something truthy.',
      code: `const nums = [5, 12, 8, 130, 44];
console.log(nums.filter(n => n > 10));
console.log(['a', '', 'b', null].filter(Boolean));`,
      out: "[12, 130, 44]\n['a', 'b']",
    },
    {
      t: 'reduce: fold into one value',
      b: '`reduce` carries an **accumulator** through the array: each step combines it with the next item. The second argument is the starting value.',
      code: `const cart = [{ price: 5 }, { price: 12 }, { price: 3 }];
const total = cart.reduce((sum, item) => sum + item.price, 0);
console.log(total);`,
      out: '20',
      more: 'Always pass the starting value. Without it, reduce uses the first element as the start, and calling it on an empty array throws a TypeError.\n\nIf a reduce grows hard to read, a plain `for…of` loop with a variable is often clearer.',
    },
    {
      t: 'find, some and every',
      b: '`find` returns the first match (or `undefined`), and `findIndex` returns its position. `some` asks whether any item matches; `every` asks whether all do.',
      code: `const nums = [3, 8, 12, 5];
console.log(nums.find(n => n > 5), nums.findIndex(n => n > 5));
console.log(nums.some(n => n > 10), nums.every(n => n > 0));
console.log(nums.findLast(n => n > 5));`,
      out: '8 1\ntrue true\n12',
    },
    {
      t: 'includes vs indexOf',
      b: '`includes` answers yes or no, and it can find `NaN`. `indexOf` returns a position, and never finds `NaN`.',
      code: `const list = [1, 2, NaN];
console.log(list.includes(2), list.indexOf(2));
console.log(list.includes(NaN), list.indexOf(NaN));`,
      out: 'true 1\ntrue -1',
    },
    {
      t: 'The sort trap',
      b: 'By default, `sort` compares items **as strings**, so 100 comes before 9. Pass a compare function for numbers. `sort` also changes the array in place; `toSorted` returns a sorted copy.',
      code: `const nums = [10, 9, 1, 100];
console.log([...nums].sort());
console.log(nums.toSorted((a, b) => a - b));
console.log(nums);`,
      out: '[1, 10, 100, 9]\n[1, 9, 10, 100]\n[10, 9, 1, 100]',
      more: 'The compare function returns a negative number if `a` goes first, a positive number if `b` goes first, and 0 to keep their order. `a - b` sorts ascending and `b - a` descending.\n\nSorting is **stable**: items that compare equal keep their original order, so you can sort by a secondary key first and then by the main key.',
    },
    {
      t: 'Sorting objects',
      b: 'Compare a property. For text, `localeCompare` gives proper alphabetical order.',
      code: `const people = [{ name: 'Zoe', age: 30 }, { name: 'Ann', age: 25 }];
const byName = people.toSorted((a, b) => a.name.localeCompare(b.name));
const byAge = people.toSorted((a, b) => b.age - a.age);
console.log(byName.map(p => p.name), byAge.map(p => p.age));`,
      out: "['Ann', 'Zoe'] [30, 25]",
    },
    {
      t: 'Spread ...',
      b: '`...arr` unpacks an array\'s items in place. Use it to copy, join or extend arrays without changing the originals.',
      code: `const a = [1, 2];
const b = [...a, 3];
const c = [...a, ...b];
console.log(b, c);
console.log(Math.max(...c));`,
      out: '[1, 2, 3] [1, 2, 1, 2, 3]\n3',
    },
    {
      t: 'Array destructuring',
      b: 'Pull items out into variables by position. Leave a gap to skip an item, and use `...rest` to collect whatever is left.',
      code: `const [first, , third, ...rest] = [10, 20, 30, 40, 50];
console.log(first, third, rest);
const [x = 'none'] = [];
console.log(x);`,
      out: '10 30 [40, 50]\nnone',
    },
    {
      t: 'slice vs splice',
      b: '`slice(start, end)` **copies** a piece and leaves the original alone. `splice(start, count, ...items)` **cuts** items out in place and can insert new ones.',
      code: `const letters = ['a', 'b', 'c', 'd'];
console.log(letters.slice(1, 3), letters);
const removed = letters.splice(1, 2, 'X');
console.log(removed, letters);`,
      out: "['b', 'c'] ['a', 'b', 'c', 'd']\n['b', 'c'] ['a', 'X', 'd']",
    },
    {
      t: 'Building arrays',
      b: '`Array.from` builds an array from a length and a function, or from any iterable. `fill` sets every slot to one value.',
      code: `console.log(Array.from({ length: 5 }, (_, i) => i * 2));
console.log(new Array(3).fill(0));
console.log(Array.from('hey'));`,
      out: "[0, 2, 4, 6, 8]\n[0, 0, 0]\n['h', 'e', 'y']",
    },
    {
      t: 'flat and flatMap',
      b: '`flat` removes one level of nesting (pass a depth for more). `flatMap` maps each item and flattens the result by one level, so one item can become several.',
      code: `console.log([[1, 2], [3, [4]]].flat());
console.log(['hi there', 'yo'].flatMap(s => s.split(' ')));`,
      out: "[1, 2, 3, [4]]\n['hi', 'there', 'yo']",
    },
    {
      t: 'Chaining methods',
      b: 'Because `filter` and `map` return arrays, you can chain them into a pipeline that reads from top to bottom.',
      code: `const people = [
  { name: 'Ada', age: 36 },
  { name: 'Alan', age: 41 },
  { name: 'Grace', age: 85 },
];
const names = people
  .filter(p => p.age > 40)
  .map(p => p.name.toUpperCase())
  .join(', ');
console.log(names);`,
      out: 'ALAN, GRACE',
    },
    {
      t: 'forEach vs for…of',
      b: '`forEach` runs a function for each item and returns nothing. You cannot `break` out of it, and it does not wait for `await`. Prefer `for…of` when you need either.',
      code: `['a', 'b', 'c'].forEach((item, i) => console.log(i, item));`,
      out: '0 a\n1 b\n2 c',
    },
    {
      t: 'Grouping items',
      b: '`Object.groupBy` sorts items into buckets according to a key that your function returns.',
      code: `const items = [
  { type: 'fruit', name: 'apple' },
  { type: 'veg', name: 'leek' },
  { type: 'fruit', name: 'fig' },
];
const groups = Object.groupBy(items, item => item.type);
console.log(Object.keys(groups));
console.log(groups.fruit.map(i => i.name));`,
      out: "['fruit', 'veg']\n['apple', 'fig']",
    },
    {
      quiz: {
        ask: 'What is `[3, 20, 100].sort()`?',
        options: ['`[3, 20, 100]`', '`[100, 20, 3]`', '`[100, 3, 20]`', '`[20, 3, 100]`'],
        answer: 1,
        why: "Without a compare function, items are compared as strings: '100' < '20' < '3', because '1' < '2' < '3'.",
      },
    },
    {
      quiz: {
        ask: 'Which of these does **not** change the original array?',
        options: ['`push`', '`splice`', '`sort`', '`map`'],
        answer: 3,
        why: '`map` always returns a new array. `push`, `splice` and `sort` change the array in place.',
      },
    },
    {
      quiz: {
        ask: 'What does `[1, 2, 3, 4].filter(n => n % 2).map(n => n * 10)` give?',
        options: ['`[10, 30]`', '`[20, 40]`', '`[10, 20, 30, 40]`', '`[1, 3]`'],
        answer: 0,
        why: '`n % 2` is 1 (truthy) for odd numbers, so filter keeps 1 and 3, and map turns them into 10 and 30.',
      },
    },
  ],
});
