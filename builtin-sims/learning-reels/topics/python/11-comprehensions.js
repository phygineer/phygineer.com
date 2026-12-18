Reels.chapter('python', {
  id: 'comprehensions',
  title: 'Comprehensions & generators',
  summary: 'Building collections, lazy iteration',
  cards: [
    {
      t: 'List comprehensions',
      b: '`[expression for item in iterable]` builds a list in one readable line. It is usually clearer, and faster, than a loop with `append`.',
      code: `squares = [n * n for n in range(6)]
print(squares)`,
      out: '[0, 1, 4, 9, 16, 25]',
    },
    {
      t: 'Filtering with if',
      b: 'Add `if condition` at the end to keep only some items.',
      code: `words = ["apple", "kiwi", "banana", "fig"]
print([w.upper() for w in words if len(w) > 3])`,
      out: "['APPLE', 'KIWI', 'BANANA']",
    },
    {
      t: 'if/else inside a comprehension',
      b: 'To **transform** values conditionally rather than filter them, put a conditional expression at the front.',
      code: `nums = [1, 2, 3, 4]
print(["even" if n % 2 == 0 else "odd" for n in nums])`,
      out: "['odd', 'even', 'odd', 'even']",
    },
    {
      t: 'Dict and set comprehensions',
      b: 'Curly braces build dicts (`key: value`) and sets.',
      code: `words = ["apple", "kiwi", "fig"]
print({w: len(w) for w in words})
print({len(w) for w in words})`,
      out: "{'apple': 5, 'kiwi': 4, 'fig': 3}\n{3, 4, 5}",
    },
    {
      t: 'Nested comprehensions',
      b: 'Several `for` clauses run in the same order as nested loops would, outer first.',
      code: `pairs = [(x, y) for x in range(3) for y in range(x)]
print(pairs)
matrix = [[1, 2], [3, 4]]
print([n for row in matrix for n in row])`,
      out: '[(1, 0), (2, 0), (2, 1)]\n[1, 2, 3, 4]',
      more: 'Past two `for` clauses, comprehensions get hard to read. Switch to ordinary loops, or split the work into named steps.',
    },
    {
      t: 'Generator expressions',
      b: 'Round brackets make a **generator**: values are produced one at a time, on demand, so even huge sequences use almost no memory.',
      code: `total = sum(n * n for n in range(1_000_000))
print(total)
gen = (c.upper() for c in "abc")
print(next(gen), list(gen))`,
      out: "333332833333500000\nA ['B', 'C']",
    },
    {
      t: 'yield',
      b: 'A function containing `yield` is a generator function. Each `yield` hands out a value and pauses the function until the next value is asked for.',
      code: `def countdown(n):
    while n > 0:
        yield n
        n -= 1
    print("liftoff")

for i in countdown(3):
    print(i)`,
      out: '3\n2\n1\nliftoff',
    },
    {
      t: 'Infinite generators',
      b: 'Because generators are lazy, they can go on forever. Take as many values as you need with `itertools.islice`.',
      code: `from itertools import islice

def naturals():
    n = 1
    while True:
        yield n
        n += 1

print(list(islice(naturals(), 5)))`,
      out: '[1, 2, 3, 4, 5]',
    },
    {
      t: 'Generators run out',
      b: 'A generator can be consumed only once. After that it is empty. Make a new one, or store the results in a list, if you need them twice.',
      code: `gen = (n for n in range(3))
print(list(gen))
print(list(gen))`,
      out: '[0, 1, 2]\n[]',
    },
    {
      t: 'itertools essentials',
      b: '`itertools` has fast building blocks for iteration: `chain`, `product`, `permutations`, `combinations`, `groupby`, `accumulate` and more.',
      code: `from itertools import chain, combinations, accumulate
print(list(chain([1, 2], (3,))))
print(list(combinations("abc", 2)))
print(list(accumulate([1, 2, 3, 4])))`,
      out: "[1, 2, 3]\n[('a', 'b'), ('a', 'c'), ('b', 'c')]\n[1, 3, 6, 10]",
    },
    {
      t: 'map and filter',
      b: '`map` applies a function to every item and `filter` keeps the items that pass a test. Both are lazy. Comprehensions are usually more readable.',
      code: `nums = [1, 2, 3, 4]
print(list(map(str, nums)))
print(list(filter(lambda n: n > 2, nums)))`,
      out: "['1', '2', '3', '4']\n[3, 4]",
    },
    {
      t: 'Pipelines of generators',
      b: 'Chain generators so that each step feeds the next, one item at a time. This is how to process files bigger than memory.',
      code: `lines = ["10", "x", "25", "", "7"]
cleaned = (s.strip() for s in lines)
numbers = (int(s) for s in cleaned if s.isdigit())
big = (n for n in numbers if n > 8)
print(list(big))`,
      out: '[10, 25]',
    },
    {
      quiz: {
        ask: 'What is `[n for n in range(10) if n % 3 == 0]`?',
        options: ['[3, 6, 9]', '[0, 3, 6, 9]', '[0, 3, 6]', '[1, 4, 7]'],
        answer: 1,
        why: '0 % 3 is 0, so 0 is included along with 3, 6 and 9.',
      },
      code: `print([n for n in range(10) if n % 3 == 0])`,
      out: '[0, 3, 6, 9]',
    },
    {
      quiz: {
        ask: 'Why use `sum(x * x for x in data)` rather than `sum([x * x for x in data])`?',
        options: ['It gives a different answer', 'It never builds the whole list in memory', 'Lists cannot be summed', 'It is required syntax'],
        answer: 1,
        why: 'The generator feeds `sum` one value at a time, so a million items need no million-item list.',
      },
    },
    {
      quiz: {
        ask: 'What happens when you loop over the same generator twice?',
        options: ['It restarts', 'The second loop gets nothing', 'It raises an error', 'It repeats the last value'],
        answer: 1,
        why: 'Generators are one-shot. Once exhausted, they stay empty.',
      },
    },
  ],
});
