Reels.chapter('python', {
  id: 'errors-files',
  title: 'Errors & files',
  summary: 'try/except, raise, with, pathlib',
  cards: [
    {
      t: 'try and except',
      b: 'Put risky code in `try`. If it raises an exception, the matching `except` block runs instead of the program crashing.',
      code: `try:
    number = int("abc")
except ValueError as e:
    print("Not a number:", e)`,
      out: "Not a number: invalid literal for int() with base 10: 'abc'",
    },
    {
      t: 'else and finally',
      b: '`else` runs only if the `try` block raised nothing. `finally` always runs, which makes it the place for clean-up.',
      code: `def parse(text):
    try:
        n = int(text)
    except ValueError:
        print("bad input")
    else:
        print("got", n)
    finally:
        print("done")

parse("42")
parse("x")`,
      out: 'got 42\ndone\nbad input\ndone',
    },
    {
      t: 'Catch specific exceptions',
      b: 'Name the exceptions you expect. A bare `except:` also catches typos and Ctrl+C, which hides real bugs.',
      code: `def safe_div(a, b):
    try:
        return a / b
    except ZeroDivisionError:
        return float("inf")
    except TypeError:
        return None

print(safe_div(1, 0), safe_div(1, "x"), safe_div(6, 3))`,
      out: 'inf None 2.0',
    },
    {
      t: 'Common exceptions',
      b: '**ValueError**: the right type but a bad value. **TypeError**: the wrong type. **KeyError** and **IndexError**: missing keys and positions. **AttributeError**: no such attribute.',
      code: `tests = [lambda: int("x"), lambda: "a" + 1, lambda: {}["k"], lambda: [][0], lambda: None.upper()]
for test in tests:
    try:
        test()
    except Exception as e:
        print(type(e).__name__)`,
      out: 'ValueError\nTypeError\nKeyError\nIndexError\nAttributeError',
    },
    {
      t: 'raise',
      b: 'Raise an exception yourself to reject bad input early, with a clear message.',
      code: `def set_age(age):
    if not isinstance(age, int) or age < 0:
        raise ValueError(f"bad age: {age!r}")
    return age

try:
    set_age(-3)
except ValueError as e:
    print(e)`,
      out: 'bad age: -3',
    },
    {
      t: 'Custom exceptions',
      b: 'Subclass `Exception` to give callers something specific to catch.',
      code: `class InsufficientFunds(Exception):
    def __init__(self, needed):
        super().__init__(f"need {needed} more")
        self.needed = needed

try:
    raise InsufficientFunds(25)
except InsufficientFunds as e:
    print(e, e.needed)`,
      out: 'need 25 more 25',
    },
    {
      t: 'Chaining with from',
      b: '`raise NewError(...) from err` keeps the original exception attached as `__cause__`, so the traceback tells the whole story.',
      code: `import json

def load_config(text):
    try:
        return json.loads(text)
    except json.JSONDecodeError as err:
        raise ValueError("config is broken") from err

try:
    load_config("{oops")
except ValueError as e:
    print(e, "<-", type(e.__cause__).__name__)`,
      out: 'config is broken <- JSONDecodeError',
    },
    {
      t: 'EAFP: ask forgiveness',
      b: 'Python style often just tries the operation and handles the failure ("Easier to Ask Forgiveness than Permission"), rather than checking everything first.',
      code: `config = {"port": "8080"}
try:
    port = int(config["port"])
except (KeyError, ValueError):
    port = 80
print(port)`,
      out: '8080',
    },
    {
      t: 'Reading and writing files',
      b: '`with open(...)` opens a file and closes it automatically, even if an error happens. Mode `"w"` writes, `"a"` appends and `"r"` reads (the default).',
      code: `with open("notes.txt", "w", encoding="utf-8") as f:
    f.write("first line\\n")
    f.write("second line\\n")

with open("notes.txt", encoding="utf-8") as f:
    for line in f:
        print(line.rstrip())`,
      out: 'first line\nsecond line',
      more: 'Always pass `encoding="utf-8"` for text files: the default depends on the operating system, which is a classic source of bugs that appear on one machine only.\n\nFor binary data, such as images, use `"rb"` and `"wb"`.',
    },
    {
      t: 'pathlib',
      b: '`pathlib.Path` treats file paths as objects: join them with `/`, read and write in one call, and inspect names and extensions.',
      code: `from pathlib import Path
p = Path("reports") / "2024" / "summary.txt"
print(p.name, p.suffix, p.stem)
print(p.parent)`,
      out: 'summary.txt .txt summary\nreports/2024',
    },
    {
      t: 'Context managers',
      b: '`with` works with any context manager: an object that sets something up and always tears it down. `contextlib.contextmanager` turns a generator into one.',
      code: `from contextlib import contextmanager

@contextmanager
def tag(name):
    print(f"<{name}>")
    yield
    print(f"</{name}>")

with tag("b"):
    print("bold text")`,
      out: '<b>\nbold text\n</b>',
    },
    {
      t: 'CSV files',
      b: 'The `csv` module handles quoting and commas inside values. `DictReader` gives you each row as a dict keyed by the header.',
      code: `import csv, io
data = io.StringIO("name,city\\nAda,London\\n\\"Lee, Jr\\",Paris\\n")
for row in csv.DictReader(data):
    print(row["name"], "|", row["city"])`,
      out: 'Ada | London\nLee, Jr | Paris',
    },
    {
      quiz: {
        ask: 'What does this print?',
        options: ['A then C', 'B then C', 'A, B then C', 'Only C'],
        answer: 1,
        why: 'int("x") raises ValueError, so the except block prints B. `else` is skipped because there was an error, and `finally` always prints C.',
      },
      code: `try:
    int("x")
except ValueError:
    print("B")
else:
    print("A")
finally:
    print("C")`,
      out: 'B\nC',
    },
    {
      quiz: {
        ask: 'Why use `with open(...) as f`?',
        options: ['It reads faster', 'The file is closed automatically, even after an error', 'It is the only way to open files', 'It locks the file'],
        answer: 1,
        why: 'The with-block guarantees clean-up. Forgetting `f.close()` can lose data that has not been written to disk yet.',
      },
    },
    {
      quiz: {
        ask: 'Which exception does `[1, 2][5]` raise?',
        options: ['KeyError', 'ValueError', 'IndexError', 'TypeError'],
        answer: 2,
        why: 'An out-of-range position in a sequence raises IndexError. A missing key in a dict raises KeyError.',
      },
    },
  ],
});
