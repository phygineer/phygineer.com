Reels.chapter('python', {
  id: 'loops',
  title: 'Loops',
  summary: 'for, range, while, enumerate, zip',
  cards: [
    {
      t: 'for walks through anything iterable',
      b: 'A `for` loop takes the items of a list, string, range, dict or file one at a time. There is no C-style counter loop.',
      code: `for fruit in ["apple", "fig"]:
    print(fruit)
for ch in "hi":
    print(ch)`,
      out: 'apple\nfig\nh\ni',
    },
    {
      t: 'range',
      b: '`range(stop)`, `range(start, stop)` and `range(start, stop, step)` produce numbers lazily. `stop` is never included.',
      code: `print(list(range(5)))
print(list(range(2, 8, 2)))
print(list(range(5, 0, -1)))`,
      out: '[0, 1, 2, 3, 4]\n[2, 4, 6]\n[5, 4, 3, 2, 1]',
    },
    {
      t: 'enumerate: index and item',
      b: 'Need the position too? Use `enumerate` rather than `range(len(...))`. Pass `start=` to count from 1.',
      code: `for i, name in enumerate(["ada", "alan"], start=1):
    print(i, name)`,
      out: '1 ada\n2 alan',
    },
    {
      t: 'zip: walk lists side by side',
      b: '`zip` pairs up items from several iterables and stops at the shortest. `strict=True` raises an error if their lengths differ.',
      code: `names = ["ada", "alan", "grace"]
ages = [36, 41]
for name, age in zip(names, ages):
    print(name, age)
print(dict(zip(names, ages)))`,
      out: "ada 36\nalan 41\n{'ada': 36, 'alan': 41}",
    },
    {
      t: 'while',
      b: '`while` repeats as long as its condition is true. Make sure something inside the loop eventually makes it false.',
      code: `n = 1
while n < 100:
    n *= 2
print(n)`,
      out: '128',
    },
    {
      t: 'break and continue',
      b: '`continue` skips to the next pass of the loop. `break` leaves the loop entirely.',
      code: `for i in range(10):
    if i % 2:
        continue
    if i > 6:
        break
    print(i)`,
      out: '0\n2\n4\n6',
    },
    {
      t: 'else on a loop',
      b: 'A loop\'s `else` block runs only if the loop finished **without** hitting `break`. It is perfect for "searched everything and found nothing".',
      code: `def find(items, target):
    for i, item in enumerate(items):
        if item == target:
            print("found at", i)
            break
    else:
        print("not found")

find([3, 7, 9], 7)
find([3, 7, 9], 4)`,
      out: 'found at 1\nnot found',
    },
    {
      t: 'Looping over a dict',
      b: 'Looping over a dict gives its keys. Use `.items()` for key–value pairs and `.values()` for just the values.',
      code: `prices = {"tea": 3, "cake": 5}
for item in prices:
    print(item)
for item, price in prices.items():
    print(item, price)`,
      out: 'tea\ncake\ntea 3\ncake 5',
    },
    {
      t: 'reversed and sorted',
      b: '`reversed()` walks a sequence backwards. `sorted()` returns a new sorted list and leaves the original alone.',
      code: `nums = [3, 1, 2]
for n in reversed(nums):
    print(n, end=" ")
print()
print(sorted(nums), sorted(nums, reverse=True), nums)`,
      out: '2 1 3 \n[1, 2, 3] [3, 2, 1] [3, 1, 2]',
    },
    {
      t: "Don't change a list while looping over it",
      b: 'Removing items from a list while looping over it skips elements. Loop over a copy instead, or build a new list.',
      code: `nums = [1, 2, 2, 3]
for n in nums:
    if n == 2:
        nums.remove(n)
print(nums)

nums = [1, 2, 2, 3]
nums = [n for n in nums if n != 2]
print(nums)`,
      out: '[1, 2, 3]\n[1, 3]',
    },
    {
      t: 'Nested loops',
      b: 'Loops can sit inside loops. `break` exits only the innermost one; to leave both, move the loops into a function and `return`.',
      code: `for row in range(1, 4):
    print(" ".join(str(row * col) for col in range(1, 4)))`,
      out: '1 2 3\n2 4 6\n3 6 9',
    },
    {
      t: 'The underscore name',
      b: 'When you do not need the loop variable, call it `_` by convention.',
      code: `for _ in range(3):
    print("hip hip")
print("hooray!")`,
      out: 'hip hip\nhip hip\nhip hip\nhooray!',
    },
    {
      quiz: {
        ask: 'What does `list(range(1, 10, 3))` give?',
        options: ['[1, 4, 7]', '[1, 4, 7, 10]', '[1, 3, 6, 9]', '[3, 6, 9]'],
        answer: 0,
        why: 'Start at 1 and step by 3: 1, 4, 7. The next value, 10, is not below the stop value, so it is left out.',
      },
      code: `print(list(range(1, 10, 3)))`,
      out: '[1, 4, 7]',
    },
    {
      quiz: {
        ask: "When does a `for` loop's `else` block run?",
        options: ['Always, after the loop', 'Only if the loop ran zero times', 'Only if the loop ended without `break`', 'Only after a `break`'],
        answer: 2,
        why: 'Read it as "no break". It runs when the loop runs out of items normally, including when there were no items at all.',
      },
    },
    {
      quiz: {
        ask: 'What does `zip([1, 2, 3], "ab")` produce?',
        options: ["[(1, 'a'), (2, 'b')]", "[(1, 'a'), (2, 'b'), (3, None)]", 'An error', "[1, 'a', 2, 'b']"],
        answer: 0,
        why: 'zip stops at the shortest input, so the 3 is dropped. Use `itertools.zip_longest` to keep it.',
      },
      code: `print(list(zip([1, 2, 3], "ab")))`,
      out: "[(1, 'a'), (2, 'b')]",
    },
  ],
});
