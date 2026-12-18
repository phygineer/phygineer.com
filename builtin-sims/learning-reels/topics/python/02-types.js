Reels.chapter('python', {
  id: 'types',
  title: 'Values & types',
  summary: 'int, float, str, bool, None',
  cards: [
    {
      t: 'Every value has a type',
      b: 'The core types are `int`, `float`, `str`, `bool` and `None`. `type()` tells you which one a value is.',
      code: `print(type(42), type(3.14))
print(type("hi"), type(True), type(None))`,
      out: "<class 'int'> <class 'float'>\n<class 'str'> <class 'bool'> <class 'NoneType'>",
    },
    {
      t: 'Dynamic typing',
      b: 'A name is just a label. The same name can point at an int and later at a string. Types belong to **values**, not to variables.',
      code: `x = 10
print(x, type(x).__name__)
x = "ten"
print(x, type(x).__name__)`,
      out: '10 int\nten str',
    },
    {
      t: 'Strong typing',
      b: 'Python is dynamic but **strict**: it will not silently mix types. Adding a number to a string raises a `TypeError` instead of guessing what you meant.',
      code: `try:
    print("3" + 4)
except TypeError:
    print("can't add str and int")
print("3" + str(4), int("3") + 4)`,
      out: "can't add str and int\n34 7",
    },
    {
      t: 'None means "nothing here"',
      b: '`None` is Python\'s single "no value". A function with no `return` gives `None`. Check for it with `is None`, not with `==`.',
      code: `result = None
print(result is None)

def greet():
    pass

print(greet())`,
      out: 'True\nNone',
    },
    {
      t: 'Booleans are capitalised',
      b: '`True` and `False` start with a capital letter. Combine them with the words `and`, `or` and `not`, not with symbols.',
      code: `print(True and False, True or False, not True)
print(3 > 2 and 2 > 1)`,
      out: 'False True False\nTrue',
    },
    {
      t: 'bool is a kind of int',
      b: '`True` behaves like 1 and `False` like 0. That makes counting easy: `sum()` over booleans counts the `True` values.',
      code: `print(True + True, isinstance(True, int))
answers = [True, False, True, True]
print(sum(answers), "correct")`,
      out: '2 True\n3 correct',
    },
    {
      t: 'Truthy and falsy',
      b: 'In an `if`, these count as false: `False`, `None`, `0`, `0.0`, `""`, and empty containers such as `[]`, `{}`, `()` and `set()`. Everything else is true.',
      code: `for value in [0, "", [], None, "0", [0], " "]:
    print(repr(value), bool(value))`,
      out: "0 False\n'' False\n[] False\nNone False\n'0' True\n[0] True\n' ' True",
    },
    {
      t: 'Converting between types',
      b: '`int()`, `float()`, `str()` and `bool()` convert values. `int()` on a float **cuts off** the fraction instead of rounding.',
      code: `print(int("42"), float("2.5"), str(3.0))
print(int(3.99), int(-3.99))
print(bool(""), bool("False"))`,
      out: '42 2.5 3.0\n3 -3\nFalse True',
    },
    {
      t: 'Multiple assignment',
      b: 'Assign several names in one line. The right-hand side is evaluated completely first, which makes swapping two values a one-liner.',
      code: `a, b = 1, 2
a, b = b, a
print(a, b)
x = y = 0
print(x, y)`,
      out: '2 1\n0 0',
    },
    {
      t: 'Naming conventions',
      b: 'Use `snake_case` for variables and functions, `UPPER_CASE` for constants and `CamelCase` for classes. Names are case-sensitive and cannot start with a digit.',
      code: `user_name = "ada"
MAX_RETRIES = 3
print(user_name, MAX_RETRIES)`,
      out: 'ada 3',
      more: 'Python has no true constants: `UPPER_CASE` is a promise between programmers, not something the language enforces.\n\nA leading underscore, as in `_cache`, signals "internal, don\'t touch" to other code.',
    },
    {
      t: 'is vs ==',
      b: '`==` asks "do these have equal values?". `is` asks "is this the very same object?". Use `is` only for `None`, `True` and `False`.',
      code: `a = [1, 2]
b = [1, 2]
c = a
print(a == b, a is b, a is c)`,
      out: 'True False True',
    },
    {
      quiz: {
        ask: 'What is `int(-2.7)`?',
        options: ['-3', '-2', '-2.7', 'An error'],
        answer: 1,
        why: '`int()` truncates towards zero; it does not round. Use `round()` or `math.floor()` when you need those.',
      },
    },
    {
      quiz: {
        ask: 'Which of these is truthy?',
        options: ['`[]`', '`0.0`', '`"0"`', '`None`'],
        answer: 2,
        why: 'A non-empty string is truthy whatever it says. Empty containers, zero and None are falsy.',
      },
    },
    {
      quiz: {
        ask: 'How should you check whether `x` is None?',
        options: ['`x == None`', '`x is None`', '`x === None`', '`isNone(x)`'],
        answer: 1,
        why: 'There is only one `None` object, so check identity with `is`. `==` usually works too, but a class can redefine `==`; `is` cannot be fooled.',
      },
    },
  ],
});
