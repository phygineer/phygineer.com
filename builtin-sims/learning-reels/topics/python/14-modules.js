Reels.chapter('python', {
  id: 'modules',
  title: 'Modules & the standard library',
  summary: 'import, venv, datetime, re, habits',
  cards: [
    {
      t: 'import',
      b: 'Every `.py` file is a **module**. `import math` brings in the whole module; `from math import sqrt` brings in a single name; `as` renames.',
      code: `import math
from math import sqrt as root
from collections import Counter
print(math.floor(2.7), root(9), Counter("aab")["a"])`,
      out: '2 3.0 2',
      more: 'Avoid `from module import *`: it dumps unknown names into your file, and nobody can tell where a name came from.\n\nImports go at the top of the file, ordered standard library, then third-party packages, then your own modules.',
    },
    {
      t: 'if __name__ == "__main__"',
      b: 'Code under this check runs when the file is executed directly, but not when another file imports it. It lets a module be both a library and a script.',
      code: `def main():
    print("running as a script")

if __name__ == "__main__":
    main()`,
      out: 'running as a script',
    },
    {
      t: 'Virtual environments and pip',
      b: 'Give each project its own isolated set of packages. Create a virtual environment once, activate it, then install packages with `pip`.',
      code: `python3 -m venv .venv
source .venv/bin/activate      # Windows: .venv\\Scripts\\activate
pip install requests
pip freeze > requirements.txt`,
      run: false,
      more: 'Commit `requirements.txt` (or `pyproject.toml`), not the `.venv` folder. Another machine rebuilds the environment with `pip install -r requirements.txt`.\n\nTools such as **uv** and **poetry** do the same faster, with lock files.',
    },
    {
      t: 'Dates and times',
      b: '`datetime` handles dates, times and differences between them (`timedelta`). `strftime` formats a date, and `fromisoformat` parses ISO text.',
      code: `from datetime import date, datetime, timedelta
d = date(2024, 1, 31)
print(d + timedelta(days=30), d.strftime("%A %d %b"))
t = datetime.fromisoformat("2024-05-06T14:30")
print(t.hour, (date(2024, 12, 25) - date(2024, 12, 1)).days)`,
      out: '2024-03-01 Wednesday 31 Jan\n14 24',
    },
    {
      t: 'Regular expressions',
      b: 'The `re` module finds patterns in text. Write patterns as raw strings (`r"..."`) so that backslashes reach `re` unchanged.',
      code: `import re
text = "Call 555-1234 or 555-9876"
print(re.findall(r"\\d{3}-\\d{4}", text))
m = re.search(r"(\\d+)-(\\d+)", text)
print(m.group(1), m.groups())
print(re.sub(r"\\d", "#", "a1b22"))`,
      out: "['555-1234', '555-9876']\n555 ('555', '1234')\na#b##",
    },
    {
      t: 'Useful built-ins',
      b: 'Learn these by heart: `len`, `range`, `enumerate`, `zip`, `sorted`, `reversed`, `min`, `max`, `sum`, `any`, `all`, `isinstance`, `round`, `abs`, `divmod`, `map`, `filter`.',
      code: `data = [("ada", 9), ("bo", 7), ("cy", 9)]
print(max(data, key=lambda r: r[1]))
print(isinstance(3, (int, float)), divmod(17, 5))`,
      out: "('ada', 9)\nTrue (3, 2)",
    },
    {
      t: 'Type hints in practice',
      b: 'Hints document intent and let tools such as mypy and your editor catch mistakes before you run anything. Use `X | None` for "or None".',
      code: `def find_user(users: dict[str, int], name: str) -> int | None:
    return users.get(name)

print(find_user({"ada": 1}, "ada"), find_user({}, "bo"))`,
      out: '1 None',
    },
    {
      t: 'Logging instead of print',
      b: 'In real programs, use `logging`: messages carry levels, can be filtered, and can go to files without any code changes.',
      code: `import logging, sys
logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s", stream=sys.stdout)
log = logging.getLogger("app")
log.debug("hidden: below INFO")
log.info("server started")
log.warning("disk 90% full")`,
      out: 'INFO server started\nWARNING disk 90% full',
    },
    {
      t: 'Timing code',
      b: '`time.perf_counter()` gives a precise clock for timing a piece of code. For careful benchmarks, use `timeit`.',
      code: `import time
start = time.perf_counter()
total = sum(range(1_000_000))
elapsed = time.perf_counter() - start
print(total, elapsed < 5)`,
      out: '499999500000 True',
    },
    {
      t: 'PEP 8: the style guide',
      b: 'PEP 8 is Python\'s house style: four-space indents, `snake_case` names, spaces around operators, and lines kept reasonably short. A formatter such as **black** or **ruff format** applies it for you.',
      code: `# Not PEP 8
def CalcTotal( items,TAX=0.2 ):return sum(items)*(1+TAX)

# PEP 8
def calc_total(items, tax=0.2):
    return sum(items) * (1 + tax)

print(calc_total([10, 20]))`,
      out: '36.0',
    },
    {
      t: 'Testing with assert and pytest',
      b: '`assert condition` raises an `AssertionError` when the condition is false. pytest finds functions named `test_…` and runs them for you.',
      code: `def slugify(title):
    return "-".join(title.lower().split())

def test_slugify():
    assert slugify("Hello World") == "hello-world"
    assert slugify("  Many   spaces ") == "many-spaces"

test_slugify()
print("all tests passed")`,
      out: 'all tests passed',
    },
    {
      t: 'What to learn next',
      b: 'You now know the core language. Next, pick a direction: **requests** and **FastAPI** for the web, **pandas** and **matplotlib** for data, **pytest** for testing, or automate a chore you do every week.\n\nSwitch to **Mix** at the top to review everything in an endless shuffle.',
    },
    {
      quiz: {
        ask: 'When does code under `if __name__ == "__main__":` run?',
        options: ['Always', 'Only when the file is run directly', 'Only when it is imported', 'Never: it is a comment'],
        answer: 1,
        why: 'Run directly, the module\'s `__name__` is "__main__". When imported, it is the module\'s own name, so the block is skipped.',
      },
    },
    {
      quiz: {
        ask: 'Why use a virtual environment?',
        options: ['It makes Python faster', 'Each project gets its own isolated packages and versions', 'It is required to run any script', 'It hides your code'],
        answer: 1,
        why: 'Without one, every project shares the same installed packages, and one project upgrading a library can break another.',
      },
    },
    {
      quiz: {
        ask: 'What does `re.findall(r"\\d+", "a1b22c333")` return?',
        options: ["['1', '22', '333']", '[1, 22, 333]', "['1', '2', '2', '3', '3', '3']", "'122333'"],
        answer: 0,
        why: '`\\d+` matches runs of one or more digits, and findall returns every match as a string.',
      },
      code: `import re
print(re.findall(r"\\d+", "a1b22c333"))`,
      out: "['1', '22', '333']",
    },
  ],
});
