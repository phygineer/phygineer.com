Reels.chapter('python', {
  id: 'tuples-sets',
  title: 'Tuples & sets',
  summary: 'Immutable sequences, unique values',
  cards: [
    {
      t: 'Tuples: fixed sequences',
      b: 'A tuple is an ordered collection that cannot change after it is created. Use one for a fixed group of values, such as a point or an RGB colour.',
      code: `point = (3, 4)
print(point[0], len(point))
try:
    point[0] = 9
except TypeError:
    print("tuples can't change")`,
      out: "3 2\ntuples can't change",
    },
    {
      t: 'The comma makes the tuple',
      b: 'Parentheses are optional: the **comma** is what creates a tuple. A one-item tuple therefore needs a trailing comma.',
      code: `a = 1, 2
b = (5)
c = (5,)
print(type(a).__name__, type(b).__name__, type(c).__name__)`,
      out: 'tuple int tuple',
    },
    {
      t: 'Returning several values',
      b: 'A function that returns `a, b` is returning one tuple, and the caller can unpack it straight into names.',
      code: `def min_max(nums):
    return min(nums), max(nums)

low, high = min_max([4, 1, 9])
print(low, high)
print(min_max([2, 3]))`,
      out: '1 9\n(2, 3)',
    },
    {
      t: 'Named tuples',
      b: '`namedtuple` creates a tuple whose fields can also be read by name: lightweight, immutable records.',
      code: `from collections import namedtuple
Point = namedtuple("Point", ["x", "y"])
p = Point(3, 4)
print(p.x, p[1], p)
print(p._replace(x=10))`,
      out: '3 4 Point(x=3, y=4)\nPoint(x=10, y=4)',
    },
    {
      t: 'Tuples can be dict keys',
      b: 'Because tuples cannot change, they are **hashable**, so they can be dict keys or set members. Lists cannot.',
      code: `distances = {("A", "B"): 5, ("B", "C"): 3}
print(distances[("A", "B")])
try:
    {[1, 2]: "x"}
except TypeError:
    print("lists are unhashable")`,
      out: '5\nlists are unhashable',
    },
    {
      t: 'Sets: unique, unordered',
      b: 'A set keeps one copy of each value and answers `in` very quickly. Sets have no order and no indexes.',
      code: `tags = {"python", "code", "python"}
print(len(tags), "code" in tags)
tags.add("fun")
tags.discard("missing")
print(sorted(tags))`,
      out: "2 True\n['code', 'fun', 'python']",
    },
    {
      t: 'Removing duplicates',
      b: '`set(items)` drops duplicates. To keep the original order, use `dict.fromkeys` instead: dicts remember insertion order.',
      code: `ids = [3, 1, 3, 2, 1]
print(sorted(set(ids)))
print(list(dict.fromkeys(ids)))`,
      out: '[1, 2, 3]\n[3, 1, 2]',
    },
    {
      t: 'Set operations',
      b: '`|` is union, `&` is intersection, `-` is difference and `^` is symmetric difference (in one set or the other, but not both).',
      code: `a = {1, 2, 3}
b = {2, 3, 4}
print(a | b, a & b)
print(a - b, a ^ b)
print({1, 2} <= a)`,
      out: '{1, 2, 3, 4} {2, 3}\n{1} {1, 4}\nTrue',
    },
    {
      t: 'Empty set syntax',
      b: '`{}` is an empty **dict**, not an empty set. Write `set()` for an empty set.',
      code: `print(type({}).__name__, type(set()).__name__)`,
      out: 'dict set',
    },
    {
      t: 'Fast membership',
      b: 'Checking `x in a_list` looks at every item. Checking `x in a_set` takes about the same time however big the set is. Convert to a set before testing many values.',
      code: `import time
big_list = list(range(1_000_000))
big_set = set(big_list)
t = time.perf_counter(); 999_999 in big_list; slow = time.perf_counter() - t
t = time.perf_counter(); 999_999 in big_set; fast = time.perf_counter() - t
print(slow > fast * 10)`,
      out: 'True',
    },
    {
      t: 'frozenset',
      b: 'A `frozenset` is an immutable set. Because it cannot change, it can be a dict key or sit inside another set.',
      code: `pair = frozenset({"a", "b"})
seen = {pair}
print(frozenset({"b", "a"}) in seen)`,
      out: 'True',
    },
    {
      t: 'Star unpacking anywhere',
      b: '`*` spreads any iterable into a list, a tuple, a set or a function call.',
      code: `a = [1, 2]
b = (3, 4)
print([*a, *b], (*a, 0), {*a, *a})
print(*a, sep=" + ")`,
      out: '[1, 2, 3, 4] (1, 2, 0) {1, 2}\n1 + 2',
    },
    {
      quiz: {
        ask: 'What is `type((7))`?',
        options: ['tuple', 'int', 'list', 'An error'],
        answer: 1,
        why: 'Parentheses around a single value are just grouping. `(7,)` with a comma is a tuple.',
      },
    },
    {
      quiz: {
        ask: 'What is `{1, 2, 3} & {2, 3, 4}`?',
        options: ['{1, 2, 3, 4}', '{2, 3}', '{1, 4}', '{1}'],
        answer: 1,
        why: '`&` is intersection: the values that are in both sets.',
      },
      code: `print({1, 2, 3} & {2, 3, 4})`,
      out: '{2, 3}',
    },
    {
      quiz: {
        ask: 'Which of these can be a dictionary key?',
        options: ['[1, 2]', '{1, 2}', '(1, 2)', '{"a": 1}'],
        answer: 2,
        why: 'Keys must be hashable (immutable). Tuples of immutable values qualify; lists, sets and dicts do not.',
      },
    },
  ],
});
