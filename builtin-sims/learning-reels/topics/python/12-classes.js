Reels.chapter('python', {
  id: 'classes',
  title: 'Classes',
  summary: 'Objects, inheritance, dataclasses',
  cards: [
    {
      t: 'Defining a class',
      b: '`__init__` sets up each new object. Every method takes `self`, the instance it was called on, as its first parameter.',
      code: `class Dog:
    def __init__(self, name):
        self.name = name

    def speak(self):
        return f"{self.name} says woof"

rex = Dog("Rex")
print(rex.speak(), rex.name)`,
      out: 'Rex says woof Rex',
    },
    {
      t: '__repr__ makes objects readable',
      b: 'Without `__repr__`, printing an object shows something like `<__main__.Point object at 0x…>`. Define it to show something useful.',
      code: `class Point:
    def __init__(self, x, y):
        self.x, self.y = x, y

    def __repr__(self):
        return f"Point({self.x}, {self.y})"

print(Point(3, 4), [Point(0, 0)])`,
      out: 'Point(3, 4) [Point(0, 0)]',
      more: '`__repr__` is meant for developers: ideally it reads like code that recreates the object. `__str__` is the friendly version that `print` uses when it exists. If you only write one, write `__repr__`.',
    },
    {
      t: 'Class vs instance attributes',
      b: 'An attribute assigned in the class body is shared by every instance. An attribute assigned to `self` belongs to that one object.',
      code: `class Counter:
    created = 0

    def __init__(self):
        Counter.created += 1
        self.count = 0

a, b = Counter(), Counter()
a.count += 5
print(Counter.created, a.count, b.count)`,
      out: '2 5 0',
    },
    {
      t: 'Inheritance',
      b: 'A subclass inherits everything from its parent and can override methods. `super()` calls the parent\'s version.',
      code: `class Animal:
    def __init__(self, name):
        self.name = name

    def speak(self):
        return f"{self.name} makes a sound"

class Cat(Animal):
    def speak(self):
        return super().speak() + " (meow)"

tom = Cat("Tom")
print(tom.speak(), isinstance(tom, Animal))`,
      out: 'Tom makes a sound (meow) True',
    },
    {
      t: 'Properties',
      b: '`@property` makes a method behave like an attribute. Add a setter to validate values when they are assigned.',
      code: `class Temperature:
    def __init__(self, celsius):
        self.celsius = celsius

    @property
    def fahrenheit(self):
        return self.celsius * 9 / 5 + 32

    @fahrenheit.setter
    def fahrenheit(self, f):
        self.celsius = (f - 32) * 5 / 9

t = Temperature(100)
print(t.fahrenheit)
t.fahrenheit = 32
print(t.celsius)`,
      out: '212.0\n0.0',
    },
    {
      t: 'Dataclasses',
      b: '`@dataclass` writes `__init__`, `__repr__` and `__eq__` for you, based on the fields you declare. It is the go-to choice for classes that mainly hold data.',
      code: `from dataclasses import dataclass, field

@dataclass
class Item:
    name: str
    price: float
    tags: list[str] = field(default_factory=list)

a = Item("tea", 3.5)
print(a, a == Item("tea", 3.5))`,
      out: "Item(name='tea', price=3.5, tags=[]) True",
    },
    {
      t: 'Frozen dataclasses',
      b: '`frozen=True` makes instances immutable and hashable, so they can be dict keys and set members.',
      code: `from dataclasses import dataclass, FrozenInstanceError

@dataclass(frozen=True)
class Point:
    x: int
    y: int

p = Point(1, 2)
try:
    p.x = 5
except FrozenInstanceError:
    print("immutable")
print({p: "home"}[Point(1, 2)])`,
      out: 'immutable\nhome',
    },
    {
      t: 'Dunder methods',
      b: '"Dunder" (double underscore) methods let your objects work with Python\'s operators and built-ins: `len()`, `+`, `==`, `in`, iteration and more.',
      code: `class Vector:
    def __init__(self, x, y):
        self.x, self.y = x, y
    def __add__(self, other):
        return Vector(self.x + other.x, self.y + other.y)
    def __eq__(self, other):
        return (self.x, self.y) == (other.x, other.y)
    def __len__(self):
        return 2
    def __repr__(self):
        return f"Vector({self.x}, {self.y})"

print(Vector(1, 2) + Vector(3, 4), len(Vector(0, 0)))
print(Vector(1, 1) == Vector(1, 1))`,
      out: 'Vector(4, 6) 2\nTrue',
    },
    {
      t: 'classmethod and staticmethod',
      b: 'A `@classmethod` receives the class itself, which makes it ideal for alternative constructors. A `@staticmethod` is just a function grouped with the class.',
      code: `class Color:
    def __init__(self, r, g, b):
        self.rgb = (r, g, b)

    @classmethod
    def from_hex(cls, text):
        n = int(text.lstrip("#"), 16)
        return cls(n >> 16, (n >> 8) & 255, n & 255)

    @staticmethod
    def clamp(v):
        return max(0, min(255, v))

print(Color.from_hex("#ff8800").rgb, Color.clamp(300))`,
      out: '(255, 136, 0) 255',
    },
    {
      t: 'Private by convention',
      b: 'Python has no truly private attributes. A leading `_` means "internal, please don\'t touch". A leading `__` triggers name mangling, which makes clashes in subclasses unlikely.',
      code: `class Account:
    def __init__(self):
        self._balance = 0

    def deposit(self, amount):
        if amount <= 0:
            raise ValueError("amount must be positive")
        self._balance += amount
        return self._balance

acc = Account()
print(acc.deposit(50), acc.deposit(25))`,
      out: '50 75',
    },
    {
      t: 'Duck typing',
      b: '"If it walks like a duck…": Python cares whether an object has the methods you call, not what class it is.',
      code: `class Duck:
    def sound(self):
        return "quack"

class Robot:
    def sound(self):
        return "beep"

for thing in [Duck(), Robot()]:
    print(thing.sound())`,
      out: 'quack\nbeep',
    },
    {
      quiz: {
        ask: 'What is `self` in a method?',
        options: ['A keyword like `this`', 'The class', 'The instance the method was called on', 'The parent class'],
        answer: 2,
        why: '`obj.method()` is really `Class.method(obj)`. `self` is just the conventional name for that first argument.',
      },
    },
    {
      quiz: {
        ask: 'What does `@dataclass` generate for you?',
        options: ['Only `__init__`', '`__init__`, `__repr__` and `__eq__`', 'A database table', 'Getter and setter methods'],
        answer: 1,
        why: 'Those three by default. `order=True` adds comparison methods and `frozen=True` makes instances immutable.',
      },
    },
    {
      quiz: {
        ask: 'Without `__repr__`, what does `print(Point(1, 2))` show?',
        options: ['Point(1, 2)', '{x: 1, y: 2}', 'Something like <__main__.Point object at 0x…>', 'An error'],
        answer: 2,
        why: 'The default representation shows the class name and a memory address. That is why most classes define `__repr__`, or use a dataclass.',
      },
    },
  ],
});
