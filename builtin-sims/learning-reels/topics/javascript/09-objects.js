Reels.chapter('javascript', {
  id: 'objects',
  title: 'Objects',
  summary: 'Properties, destructuring, copying, JSON',
  cards: [
    {
      t: 'Objects are labelled values',
      b: 'An object maps **keys** to values. Read a property with a dot, or with brackets when the key is stored in a variable or is not a valid name.',
      code: `const book = { title: 'Dune', year: 1965, 'page count': 412 };
const field = 'year';
console.log(book.title, book[field], book['page count']);`,
      out: 'Dune 1965 412',
    },
    {
      t: 'Add, change, delete',
      b: 'Assigning to a new key adds it, and assigning to an existing key replaces the value. `delete` removes a key, and `in` checks whether one exists.',
      code: `const user = { name: 'Ada' };
user.age = 36;
user.name = 'Ada L.';
delete user.age;
console.log(user, 'age' in user);`,
      out: "{ name: 'Ada L.' } false",
    },
    {
      t: 'Shorthand and computed keys',
      b: '`{ name }` is short for `{ name: name }`. `[expression]` as a key computes the key\'s name at run time.',
      code: `const name = 'x';
const key = 'score';
const o = { name, [key + 'Max']: 10 };
console.log(o);`,
      out: "{ name: 'x', scoreMax: 10 }",
    },
    {
      t: 'Methods',
      b: 'A function stored on an object is a **method**. Inside it, `this` is the object the method was called on.',
      code: `const dog = {
  name: 'Rex',
  speak() {
    return \`\${this.name} says woof\`;
  },
};
console.log(dog.speak());`,
      out: 'Rex says woof',
    },
    {
      t: 'keys, values, entries',
      b: '`Object.keys`, `Object.values` and `Object.entries` turn an object into arrays, so you can loop over it with the array tools.',
      code: `const prices = { tea: 3, cake: 5 };
console.log(Object.keys(prices), Object.values(prices));
for (const [item, price] of Object.entries(prices)) {
  console.log(item, price);
}`,
      out: "['tea', 'cake'] [3, 5]\ntea 3\ncake 5",
      more: 'Going the other way, `Object.fromEntries` builds an object from pairs. Together they let you transform an object with array methods:\n\n`Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, v * 2]))` doubles every price.',
    },
    {
      t: 'Object destructuring',
      b: 'Pull properties out into variables by name. You can rename them (`year: published`) and give defaults (`author = …`).',
      code: `const { title, author = 'Unknown', year: published } = { title: 'Dune', year: 1965 };
console.log(title, author, published);`,
      out: 'Dune Unknown 1965',
    },
    {
      t: 'Destructuring parameters',
      b: 'A function can take one options object and destructure it in its parameter list. Callers name each option, and the order no longer matters.',
      code: `function area({ width, height = 1 }) {
  return width * height;
}
console.log(area({ width: 5, height: 2 }), area({ width: 7 }));`,
      out: '10 7',
    },
    {
      t: 'Spread to merge',
      b: '`{ ...a, ...b }` copies a\'s properties and then b\'s, so later keys win. It is the standard way to apply settings over defaults.',
      code: `const defaults = { theme: 'dark', size: 12 };
const prefs = { size: 16 };
console.log({ ...defaults, ...prefs });`,
      out: "{ theme: 'dark', size: 16 }",
    },
    {
      t: 'References, again',
      b: 'Assigning an object shares it. Spreading it makes a **new** object. `===` compares identity, not contents.',
      code: `const a = { n: 1 };
const b = a;
const c = { ...a };
b.n = 2;
console.log(a.n, c.n, a === b, a === c);`,
      out: '2 1 true false',
    },
    {
      t: 'Shallow vs deep copy',
      b: 'Spread copies only the top level: nested objects are still shared. `structuredClone` copies all the way down.',
      code: `const original = { tags: ['a'] };
const shallow = { ...original };
const deep = structuredClone(original);
original.tags.push('b');
console.log(shallow.tags, deep.tags);`,
      out: "['a', 'b'] ['a']",
      more: '`structuredClone` handles Dates, Maps, Sets, typed arrays and even circular references. It cannot copy functions, DOM nodes or class identity: an instance of a class comes back as a plain object.',
    },
    {
      t: 'JSON',
      b: 'JSON is text that looks like JavaScript objects. `JSON.stringify` turns a value into JSON, and `JSON.parse` turns JSON back into a value. It is how data travels between programs.',
      code: `const data = { name: 'Ada', langs: ['js'] };
const text = JSON.stringify(data);
console.log(text);
console.log(JSON.parse(text).langs[0]);
console.log(JSON.stringify({ a: 1, b: [2] }, null, 2));`,
      out: '{"name":"Ada","langs":["js"]}\njs\n{\n  "a": 1,\n  "b": [\n    2\n  ]\n}',
    },
    {
      t: 'What JSON leaves out',
      b: 'JSON has no undefined, functions, NaN or dates. `undefined` and functions are dropped, `NaN` becomes `null`, and dates become ISO strings, which do not turn back into dates when parsed.',
      code: `console.log(JSON.stringify({
  a: undefined,
  b: () => 1,
  c: NaN,
  d: new Date(0),
}));`,
      out: '{"c":null,"d":"1970-01-01T00:00:00.000Z"}',
    },
    {
      t: 'Freezing an object',
      b: '`Object.freeze` makes an object read-only. Outside strict mode, writes to it are silently ignored; in strict mode they throw.',
      code: `const config = Object.freeze({ debug: false });
config.debug = true;
console.log(config.debug, Object.isFrozen(config));`,
      out: 'false true',
    },
    {
      t: 'Own keys vs inherited keys',
      b: '`in` also sees inherited properties, such as `toString`. `Object.hasOwn` checks only the object\'s own keys. A key can exist and still hold `undefined`.',
      code: `const o = { x: undefined };
console.log('x' in o, Object.hasOwn(o, 'x'), o.x !== undefined);
console.log('toString' in o, Object.hasOwn(o, 'toString'));`,
      out: 'true true false\ntrue false',
    },
    {
      t: 'Safe deep access',
      b: 'Combine `?.` and `??` to read a deeply nested value that might be missing, with a fallback.',
      code: `const order = { customer: null };
const city = order.customer?.address?.city ?? 'no city';
console.log(city);`,
      out: 'no city',
    },
    {
      quiz: {
        ask: 'What is `{ a: 1 } === { a: 1 }`?',
        options: ['`true`', '`false`', 'A TypeError', '`undefined`'],
        answer: 1,
        why: 'These are two different objects that happen to look alike. `===` on objects asks "same object?", not "same contents?".',
      },
    },
    {
      quiz: {
        ask: 'What is `{ ...{ a: 1, b: 2 }, b: 3 }`?',
        options: ['`{ a: 1, b: 2 }`', '`{ a: 1, b: 3 }`', '`{ b: 3 }`', '`{ a: 1, b: 2, b: 3 }`'],
        answer: 1,
        why: 'Keys are unique. The later `b: 3` overwrites the spread-in `b: 2`.',
      },
    },
    {
      quiz: {
        ask: 'What does `JSON.stringify({ x: undefined, y: 1 })` give?',
        options: ['`\'{"x":undefined,"y":1}\'`', '`\'{"x":null,"y":1}\'`', '`\'{"y":1}\'`', 'It throws'],
        answer: 2,
        why: 'JSON has no `undefined`, so properties holding it are left out entirely. (In arrays, `undefined` becomes `null`.)',
      },
    },
  ],
});
