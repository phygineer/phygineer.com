Reels.chapter('javascript', {
  id: 'classes',
  title: 'Classes & this',
  summary: 'Classes, inheritance, private fields, prototypes',
  cards: [
    {
      t: 'A class is a blueprint',
      b: 'A `class` describes objects of one kind. `constructor` sets up each new instance, and methods are shared by every instance. Create one with `new`.',
      code: `class Point {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
  length() {
    return Math.hypot(this.x, this.y);
  }
}
const p = new Point(3, 4);
console.log(p.length(), p);`,
      out: '5 Point { x: 3, y: 4 }',
    },
    {
      t: 'Fields',
      b: 'Fields declared in the class body are set on every instance before the constructor runs. They make the shape of the object clear at a glance.',
      code: `class Timer {
  seconds = 0;
  running = false;
  start() {
    this.running = true;
  }
}
const t = new Timer();
t.start();
console.log(t);`,
      out: 'Timer { seconds: 0, running: true }',
    },
    {
      t: 'Getters and setters',
      b: '`get` and `set` define properties that **compute** a value on read, or react on write, while looking like plain fields from the outside.',
      code: `class Temperature {
  constructor(celsius) {
    this.celsius = celsius;
  }
  get fahrenheit() {
    return this.celsius * 9 / 5 + 32;
  }
  set fahrenheit(f) {
    this.celsius = (f - 32) * 5 / 9;
  }
}
const t = new Temperature(100);
console.log(t.fahrenheit);
t.fahrenheit = 32;
console.log(t.celsius);`,
      out: '212\n0',
    },
    {
      t: 'Inheritance with extends',
      b: '`extends` makes one class build on another. `super.method()` calls the parent\'s version of a method; in a constructor, `super(…)` must run before you use `this`.',
      code: `class Animal {
  constructor(name) {
    this.name = name;
  }
  speak() {
    return \`\${this.name} makes a sound\`;
  }
}
class Dog extends Animal {
  speak() {
    return super.speak() + ' (woof)';
  }
}
const rex = new Dog('Rex');
console.log(rex.speak());
console.log(rex instanceof Dog, rex instanceof Animal);`,
      out: 'Rex makes a sound (woof)\ntrue true',
    },
    {
      t: 'Private fields with #',
      b: 'Fields whose names start with `#` are truly private: code outside the class cannot read or write them, and they do not show up in `Object.keys`.',
      code: `class Account {
  #balance = 0;
  deposit(amount) {
    this.#balance += amount;
    return this;
  }
  get balance() {
    return this.#balance;
  }
}
const acc = new Account().deposit(50).deposit(25);
console.log(acc.balance, Object.keys(acc));`,
      out: '75 []',
      more: 'Returning `this` from `deposit` is what allows **method chaining**: `.deposit(50).deposit(25)`.\n\nTrying `acc.#balance` from outside the class is a **SyntaxError**: the engine rejects it before any code runs.',
    },
    {
      t: 'Static members',
      b: '`static` members belong to the class itself, not to its instances. Use them for helpers and factory functions.',
      code: `class Color {
  static fromHex(hex) {
    const n = parseInt(hex.slice(1), 16);
    return new Color(n >> 16, (n >> 8) & 255, n & 255);
  }
  constructor(r, g, b) {
    Object.assign(this, { r, g, b });
  }
}
console.log(Color.fromHex('#ff8800'));`,
      out: 'Color { r: 255, g: 136, b: 0 }',
    },
    {
      t: 'this depends on the call',
      b: 'In a regular function, `this` is whatever comes before the dot **when it is called**. Pull a method off its object and call it bare, and `this` is lost.',
      code: `'use strict';
const counter = {
  count: 0,
  inc() {
    this.count++;
    return this.count;
  },
};
console.log(counter.inc());
const inc = counter.inc;
try {
  inc();
} catch (err) {
  console.log(err.name);
}`,
      out: '1\nTypeError',
      more: 'The four rules for `this`, in order of priority:\n\n1. Called with `new`: the new object.\n2. Called with `call`, `apply` or `bind`: the object you passed.\n3. Called as `obj.method()`: `obj`.\n4. Called bare: `undefined` in strict mode, the global object otherwise.\n\nArrow functions skip these rules and use the `this` of the code around them.',
    },
    {
      t: 'Keeping this: bind, call and arrows',
      b: '`call` runs a function with a chosen `this`. `bind` returns a copy with `this` fixed. A class field holding an arrow function keeps its instance, which is ideal for event handlers.',
      code: `class Clicker {
  count = 0;
  handle = () => {
    this.count++;
  };
}
const c = new Clicker();
const fn = c.handle;
fn();
fn();
console.log(c.count);

const greet = function () {
  return 'hi ' + this.name;
};
console.log(greet.call({ name: 'Ada' }), greet.bind({ name: 'Bo' })());`,
      out: '2\nhi Ada hi Bo',
    },
    {
      t: 'Prototypes under the hood',
      b: 'Each object has a hidden link to a **prototype** object. When a property is missing, the engine looks it up along that chain. `Object.create(proto)` makes an object with the prototype you choose.',
      code: `const animal = { eats: true };
const rabbit = Object.create(animal);
rabbit.jumps = true;
console.log(rabbit.eats, Object.hasOwn(rabbit, 'eats'));
console.log(Object.getPrototypeOf(rabbit) === animal);`,
      out: 'true false\ntrue',
    },
    {
      t: 'Classes are built on prototypes',
      b: 'A class is a function, and its methods live on `ClassName.prototype`, shared by every instance. The `class` syntax is a clearer way to write the prototype pattern.',
      code: `class User {
  hi() {
    return 'hi';
  }
}
console.log(typeof User);
console.log(Object.getPrototypeOf(new User()) === User.prototype);
console.log(Object.getOwnPropertyNames(User.prototype));`,
      out: "function\ntrue\n['constructor', 'hi']",
    },
    {
      t: 'Custom string conversion',
      b: 'Define `toString` and your objects print nicely wherever a string is expected, such as in template literals and string concatenation.',
      code: `class Money {
  constructor(cents) {
    this.cents = cents;
  }
  toString() {
    return \`$\${(this.cents / 100).toFixed(2)}\`;
  }
}
console.log(\`Total: \${new Money(1999)}\`);`,
      out: 'Total: $19.99',
    },
    {
      t: 'Composition over inheritance',
      b: 'Deep class hierarchies get rigid. Often it is simpler to **compose** behaviour, adding abilities with small functions.',
      code: `const canFly = o => ({ ...o, fly: () => \`\${o.name} flies\` });
const canSwim = o => ({ ...o, swim: () => \`\${o.name} swims\` });
const duck = canSwim(canFly({ name: 'Duck' }));
console.log(duck.fly(), '/', duck.swim());`,
      out: 'Duck flies / Duck swims',
    },
    {
      quiz: {
        ask: 'What happens if you call a class without `new`, as in `Point(1, 2)`?',
        options: ['You get a new instance anyway', 'It returns `undefined`', 'It throws a TypeError', 'It creates global variables'],
        answer: 2,
        why: 'Class constructors refuse to be called as plain functions. That guards against an old bug where a forgotten `new` wrote properties onto the global object.',
      },
    },
    {
      quiz: {
        ask: 'Where do a class\'s methods live?',
        options: ['Copied onto every instance', 'On `ClassName.prototype`, shared by all instances', 'In a hidden global registry', 'Only inside the constructor'],
        answer: 1,
        why: 'Methods are stored once, on the prototype, and found through the prototype chain. Instance fields, by contrast, are per object.',
      },
    },
    {
      quiz: {
        ask: 'Inside an arrow function, what is `this`?',
        options: ['The arrow function itself', 'Always `undefined`', 'The `this` of the surrounding code', 'Whatever is before the dot when it is called'],
        answer: 2,
        why: 'Arrows have no `this` of their own; they capture the surrounding one when created. That is why they suit callbacks but not object-literal methods.',
      },
    },
  ],
});
