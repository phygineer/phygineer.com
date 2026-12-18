Reels.chapter('python', {
  id: 'functions',
  title: 'Functions',
  summary: 'def, arguments, scope, lambdas',
  cards: [
    {
      t: 'def',
      b: '`def` defines a function, and `return` sends a value back. Without a `return`, the function returns `None`.',
      code: `def area(width, height):
    return width * height

print(area(3, 4))`,
      out: '12',
    },
    {
      t: 'Keyword arguments',
      b: 'Callers can name arguments, in any order. Named arguments make calls with many options readable.',
      code: `def greet(greeting, name):
    return f"{greeting}, {name}!"

print(greet("Hi", "Ada"))
print(greet(name="Alan", greeting="Hello"))`,
      out: 'Hi, Ada!\nHello, Alan!',
    },
    {
      t: 'Default values',
      b: 'Parameters with a default value are optional. They must come after the parameters that have none.',
      code: `def power(base, exp=2):
    return base ** exp

print(power(5), power(2, 10))`,
      out: '25 1024',
    },
    {
      t: 'The mutable default trap',
      b: 'A default value is created **once**, when the function is defined. A list used as a default is therefore shared by every call. Use `None` and create the list inside the function.',
      code: `def add_bad(item, items=[]):
    items.append(item)
    return items

print(add_bad("a"), add_bad("b"))

def add_good(item, items=None):
    if items is None:
        items = []
    items.append(item)
    return items

print(add_good("a"), add_good("b"))`,
      out: "['a', 'b'] ['a', 'b']\n['a'] ['b']",
    },
    {
      t: '*args and **kwargs',
      b: '`*args` collects extra positional arguments into a tuple, and `**kwargs` collects extra keyword arguments into a dict.',
      code: `def report(*args, **kwargs):
    print(args, kwargs)

report(1, 2, mode="fast", debug=True)`,
      out: "(1, 2) {'mode': 'fast', 'debug': True}",
    },
    {
      t: 'Keyword-only and positional-only',
      b: 'Parameters after a bare `*` must be passed by name. Parameters before a `/` must be passed by position.',
      code: `def connect(host, /, *, timeout=5):
    return f"{host} (timeout {timeout}s)"

print(connect("example.com", timeout=10))
try:
    connect("example.com", 10)
except TypeError:
    print("timeout must be named")`,
      out: 'example.com (timeout 10s)\ntimeout must be named',
    },
    {
      t: 'Unpacking into a call',
      b: '`*` spreads a list into positional arguments, and `**` spreads a dict into keyword arguments.',
      code: `def move(x, y, speed=1):
    return f"to ({x}, {y}) at {speed}"

point = [3, 4]
options = {"speed": 9}
print(move(*point, **options))`,
      out: 'to (3, 4) at 9',
    },
    {
      t: 'Scope: LEGB',
      b: 'Python looks a name up in four places, in order: **L**ocal, **E**nclosing function, **G**lobal, then **B**uilt-in. Assigning to a name inside a function makes it local to that function.',
      code: `x = "global"

def outer():
    x = "enclosing"
    def inner():
        return x
    return inner()

print(outer(), x)`,
      out: 'enclosing global',
    },
    {
      t: 'global and nonlocal',
      b: 'To **assign** to an outer name from inside a function, declare it `nonlocal` (an enclosing function\'s name) or `global` (a module-level name).',
      code: `def make_counter():
    count = 0
    def increment():
        nonlocal count
        count += 1
        return count
    return increment

c = make_counter()
c()
print(c(), c())`,
      out: '2 3',
      more: 'Without `nonlocal`, `count += 1` would raise `UnboundLocalError`: the assignment makes `count` local, so reading it first fails.\n\nUse `global` sparingly. Passing values in and returning them out is easier to test.',
    },
    {
      t: 'Functions are objects',
      b: 'Functions can be stored in variables, kept in dicts and passed to other functions.',
      code: `def shout(s):
    return s.upper() + "!"

def apply(fn, value):
    return fn(value)

actions = {"shout": shout, "len": len}
print(apply(shout, "hi"), actions["len"]("hello"))`,
      out: 'HI! 5',
    },
    {
      t: 'lambda',
      b: '`lambda args: expression` is a small anonymous function. Use it for short `key=` functions. For anything longer, use `def`.',
      code: `square = lambda n: n * n
print(square(6))
pairs = [(1, "b"), (2, "a")]
print(sorted(pairs, key=lambda p: p[1]))`,
      out: "36\n[(2, 'a'), (1, 'b')]",
    },
    {
      t: 'Decorators',
      b: 'A decorator wraps a function to add behaviour. `@timer` above a `def` means `fn = timer(fn)`.',
      code: `import functools

def logged(fn):
    @functools.wraps(fn)
    def wrapper(*args):
        result = fn(*args)
        print(f"{fn.__name__}{args} -> {result}")
        return result
    return wrapper

@logged
def add(a, b):
    return a + b

add(2, 3)`,
      out: 'add(2, 3) -> 5',
    },
    {
      t: 'Memoise with lru_cache',
      b: '`@functools.cache` remembers the result for each set of arguments. It turns this naive Fibonacci from hopelessly slow into instant.',
      code: `from functools import cache

@cache
def fib(n):
    return n if n < 2 else fib(n - 1) + fib(n - 2)

print(fib(100))`,
      out: '354224848179261915075',
    },
    {
      t: 'Docstrings and type hints',
      b: 'A docstring explains what a function does. Type hints document what goes in and what comes out. Python does not enforce hints, but editors and checkers such as mypy use them.',
      code: `def mean(values: list[float]) -> float:
    """Return the average of a non-empty list."""
    return sum(values) / len(values)

print(mean([1, 2, 3, 4]))
print(mean.__doc__)`,
      out: '2.5\nReturn the average of a non-empty list.',
    },
    {
      quiz: {
        ask: 'What does the second call print?',
        options: ['[2]', '[1, 2]', '[]', 'An error'],
        answer: 1,
        why: 'The default list is created once and shared, so the second call appends to the same list. Use `items=None` instead.',
      },
      code: `def f(x, items=[]):
    items.append(x)
    return items

f(1)
print(f(2))`,
      out: '[1, 2]',
    },
    {
      quiz: {
        ask: 'Inside `def f(*args, **kwargs)`, what type is `args`?',
        options: ['list', 'tuple', 'dict', 'set'],
        answer: 1,
        why: 'Extra positional arguments arrive as a tuple. `kwargs` is a dict.',
      },
    },
    {
      quiz: {
        ask: 'What does a function with no `return` statement return?',
        options: ['0', 'An empty string', 'None', 'Nothing: calling it raises an error'],
        answer: 2,
        why: 'Every Python function returns something. Without `return`, that something is `None`.',
      },
    },
  ],
});
