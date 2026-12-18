Reels.chapter('python', {
  id: 'conditions',
  title: 'Conditions',
  summary: 'if/elif/else, comparisons, match',
  cards: [
    {
      t: 'if, elif, else',
      b: 'Python runs the first branch whose condition is true. `elif` is short for "else if".',
      code: `temp = 18
if temp > 25:
    print("hot")
elif temp > 15:
    print("mild")
else:
    print("cold")`,
      out: 'mild',
    },
    {
      t: 'Chained comparisons',
      b: 'Python lets you chain comparisons the way you would write them in maths: `0 < x < 10` means `0 < x and x < 10`.',
      code: `x = 5
print(0 < x < 10, 1 < x < 3)
print(1 == 1.0 == True)`,
      out: 'True False\nTrue',
    },
    {
      t: 'and / or return values',
      b: '`or` returns the first truthy value (or the last value); `and` returns the first falsy value (or the last). They short-circuit, just as in English.',
      code: `print("" or "default", "set" or "default")
print(0 and 5, 3 and 5)
name = None
print(name or "anonymous")`,
      out: 'default set\n0 5\nanonymous',
    },
    {
      t: 'The conditional expression',
      b: '`a if condition else b` chooses between two values in a single expression.',
      code: `n = 3
label = "item" if n == 1 else "items"
print(f"{n} {label}")`,
      out: '3 items',
    },
    {
      t: 'Membership tests',
      b: '`in` and `not in` work on strings, lists, tuples, sets and dicts (where they check the keys).',
      code: `print("a" in "cat", 3 in [1, 2, 3])
print("x" not in {"y": 1}, "y" in {"y": 1})`,
      out: 'True True\nTrue True',
    },
    {
      t: 'Empty means false',
      b: 'Idiomatic Python tests containers directly: `if items:` rather than `if len(items) > 0:`.',
      code: `items = []
if not items:
    print("nothing to do")
items.append("task")
if items:
    print(len(items), "task waiting")`,
      out: 'nothing to do\n1 task waiting',
    },
    {
      t: 'Nested conditions vs guard clauses',
      b: 'Deep nesting is hard to read. Handle the special cases first and return early, so the main path stays flat.',
      code: `def shipping(total, express):
    if total >= 50:
        return 0
    if express:
        return 15
    return 5

print(shipping(80, False), shipping(20, True), shipping(20, False))`,
      out: '0 15 5',
    },
    {
      t: 'match: pattern matching',
      b: '`match` (Python 3.10+) compares a value against **patterns**. `case _` is the catch-all, and `|` means "or".',
      code: `def describe(day):
    match day:
        case "sat" | "sun":
            return "weekend"
        case "mon":
            return "ugh"
        case _:
            return "weekday"

print(describe("sun"), describe("mon"), describe("wed"))`,
      out: 'weekend ugh weekday',
    },
    {
      t: 'match can unpack structure',
      b: 'Patterns can take tuples, lists and dicts apart and bind names to the pieces. An `if` after a pattern adds a guard.',
      code: `def where(point):
    match point:
        case (0, 0):
            return "origin"
        case (0, y):
            return f"on the y axis at {y}"
        case (x, y) if x == y:
            return "on the diagonal"
        case (x, y):
            return f"at {x}, {y}"

for p in [(0, 0), (0, 5), (3, 3), (2, 7)]:
    print(where(p))`,
      out: 'origin\non the y axis at 5\non the diagonal\nat 2, 7',
    },
    {
      t: 'Comparing strings',
      b: 'Strings compare character by character by code point, so every uppercase letter sorts before every lowercase one. Use `.lower()` or `.casefold()` to compare without regard to case.',
      code: `print("apple" < "banana", "Zebra" < "apple")
print("Ada".casefold() == "ADA".casefold())`,
      out: 'True True\nTrue',
    },
    {
      t: 'all and any',
      b: '`all()` is true if every item is truthy; `any()` is true if at least one is. Both stop as soon as the answer is known.',
      code: `scores = [72, 88, 95]
print(all(s >= 70 for s in scores), any(s > 90 for s in scores))
print(all([]), any([]))`,
      out: 'True True\nTrue False',
    },
    {
      t: 'Walrus operator :=',
      b: '`:=` assigns a value **and** uses it within the same expression. It is handy in a condition when you need the value afterwards.',
      code: `words = ["python", "is", "fun"]
if (n := len(words)) > 2:
    print(f"{n} words")`,
      out: '3 words',
    },
    {
      quiz: {
        ask: 'What does `print(3 < 5 < 4)` show?',
        options: ['True', 'False', 'An error', '4'],
        answer: 1,
        why: 'It means `3 < 5 and 5 < 4`. The second comparison is false, so the whole chain is False.',
      },
      code: `print(3 < 5 < 4)`,
      out: 'False',
    },
    {
      quiz: {
        ask: 'What is `None or 0 or "x"`?',
        options: ['None', '0', '"x"', 'True'],
        answer: 2,
        why: '`or` skips falsy values (None, then 0) and returns the first truthy one, "x".',
      },
    },
    {
      quiz: {
        ask: 'In a `match`, what does `case _:` do?',
        options: ['Matches only an underscore', 'Matches anything (the default)', 'Matches None', 'Raises an error'],
        answer: 1,
        why: '`_` is the wildcard pattern. It matches any value without binding it to a name, so it is the fallback case.',
      },
    },
  ],
});
