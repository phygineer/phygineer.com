Reels.chapter('python', {
  id: 'strings',
  title: 'Strings',
  summary: 'f-strings, slicing, methods',
  cards: [
    {
      t: 'Quotes',
      b: "Single and double quotes are the same, so pick whichever saves escaping. Triple quotes span several lines.",
      code: `a = 'single'
b = "it's easy"
c = """line one
line two"""
print(a, b)
print(c)`,
      out: "single it's easy\nline one\nline two",
    },
    {
      t: 'f-strings',
      b: 'f-strings insert any expression inside `{ }`. Add `=` after the expression to print its name too, which is handy for debugging.',
      code: `name, age = "Ada", 36
print(f"{name} is {age} years old")
print(f"{age * 2 = }")
print(f"{name!r:>8}")`,
      out: "Ada is 36 years old\nage * 2 = 72\n   'Ada'",
    },
    {
      t: 'Indexing',
      b: 'Characters are numbered from 0. Negative indexes count from the end, so `s[-1]` is the last character.',
      code: `s = "Python"
print(s[0], s[-1], len(s))
try:
    s[10]
except IndexError:
    print("IndexError")`,
      out: 'P n 6\nIndexError',
    },
    {
      t: 'Slicing',
      b: '`s[start:stop:step]` copies a piece. `stop` is not included, and any of the three can be left out. A step of −1 walks backwards.',
      code: `s = "Python"
print(s[0:2], s[2:], s[:3], s[-3:])
print(s[::2], s[::-1])`,
      out: 'Py thon Pyt hon\nPto nohtyP',
      more: 'Slicing never raises an IndexError: out-of-range bounds are simply clipped. `"abc"[1:100]` is `"bc"` and `"abc"[5:]` is `""`.\n\nThe same slice syntax works on lists and tuples.',
    },
    {
      t: 'Strings are immutable',
      b: 'Methods return **new** strings; the original never changes. Assigning to an index raises a `TypeError`.',
      code: `s = "hello"
s.upper()
print(s)
s = s.upper()
print(s)
try:
    s[0] = "J"
except TypeError:
    print("TypeError")`,
      out: 'hello\nHELLO\nTypeError',
    },
    {
      t: 'Case and whitespace',
      b: '`upper`, `lower`, `title` and `capitalize` change case. `strip` trims whitespace (or the characters you name) from both ends.',
      code: `print("hello world".title(), "PyThOn".lower())
print("  padded  ".strip() + "|")
print("xxhixx".strip("x"))`,
      out: 'Hello World python\npadded|\nhi',
    },
    {
      t: 'Searching',
      b: '`in` checks for a substring. `find` returns a position, or −1 if there is none. `count` counts matches, and `startswith`/`endswith` test the ends.',
      code: `s = "banana"
print("nan" in s, s.find("n"), s.find("z"))
print(s.count("a"), s.startswith("ba"), s.endswith(("a", "z")))`,
      out: 'True 2 -1\n3 True True',
    },
    {
      t: 'split and join',
      b: '`split` breaks a string into a list (on whitespace by default). `join` is a method of the **separator** and glues a list of strings together.',
      code: `words = "  the quick  brown fox ".split()
print(words)
print("-".join(words))
print("a,b,,c".split(","))`,
      out: "['the', 'quick', 'brown', 'fox']\nthe-quick-brown-fox\n['a', 'b', '', 'c']",
    },
    {
      t: 'replace',
      b: '`replace(old, new)` replaces every occurrence by default. Pass a third argument to limit how many.',
      code: `print("a-b-c".replace("-", "+"))
print("a-b-c".replace("-", "+", 1))`,
      out: 'a+b+c\na+b-c',
    },
    {
      t: 'Character tests',
      b: '`isdigit`, `isalpha`, `isalnum`, `isspace`, `isupper` and their relatives check what kind of characters a string contains.',
      code: `print("123".isdigit(), "abc".isalpha(), "a1".isalnum())
print(" ".isspace(), "ABC".isupper(), "".isdigit())`,
      out: 'True True True\nTrue True False',
    },
    {
      t: 'Repeating and padding',
      b: '`*` repeats a string. `center`, `ljust`, `rjust` and `zfill` pad it to a width.',
      code: `print("ab" * 3)
print("hi".center(8, "*"))
print("7".zfill(3), "x".rjust(4, "."))`,
      out: 'ababab\n***hi***\n007 ...x',
    },
    {
      t: 'Escapes and raw strings',
      b: 'A backslash starts an escape: `\\n` is a new line and `\\t` a tab. Prefix a string with `r` to make backslashes literal, which suits Windows paths and regular expressions.',
      code: `print("a\\tb\\nc")
print(r"C:\\new\\folder")
print(len("\\n"), len(r"\\n"))`,
      out: 'a\tb\nc\nC:\\new\\folder\n1 2',
    },
    {
      t: 'Unicode',
      b: 'Python strings are Unicode, so any language and emoji just work. `ord` gives a character\'s code point, and `chr` goes the other way.',
      code: `s = "héllo 😀"
print(len(s), s.upper())
print(ord("A"), chr(97), chr(0x1F600))`,
      out: '7 HÉLLO 😀\n65 a 😀',
    },
    {
      quiz: {
        ask: 'What is `"Python"[1:4]`?',
        options: ['`"Pyt"`', '`"yth"`', '`"ytho"`', '`"Pyth"`'],
        answer: 1,
        why: 'The slice starts at index 1 (`y`) and stops **before** index 4, giving y, t, h.',
      },
      code: `print("Python"[1:4])`,
      out: 'yth',
    },
    {
      quiz: {
        ask: 'Which joins `["a", "b"]` into `"a+b"`?',
        options: ['`["a", "b"].join("+")`', '`"+".join(["a", "b"])`', '`join(["a", "b"], "+")`', '`"a" + "b"`'],
        answer: 1,
        why: '`join` belongs to the separator string, and it works on any iterable of strings.',
      },
    },
    {
      quiz: {
        ask: 'What does `"abc"[::-1]` give?',
        options: ['`"abc"`', '`"cba"`', '`"c"`', 'An error'],
        answer: 1,
        why: 'A step of −1 walks the string backwards, which reverses it.',
      },
    },
  ],
});
