Reels.chapter('python', {
  id: 'start',
  title: 'First steps',
  summary: 'print, comments, indentation',
  cards: [
    {
      t: 'Your first line of Python',
      b: 'Python reads like plain English and runs line by line, top to bottom. `print` shows a value on the screen.',
      code: `print("Hello, world!")`,
      out: 'Hello, world!',
      more: 'Python is used for scripting, data science, machine learning, web back ends and automation. You run a file with `python3 hello.py`, or type `python3` on its own for an interactive prompt where every line runs as soon as you press Enter.\n\nThis course uses Python 3. Python 2 reached end of life in 2020.',
    },
    {
      t: 'print takes many values',
      b: '`print` separates values with spaces and ends with a new line. `sep=` and `end=` change both.',
      code: `print("Sum:", 2 + 3)
print(1, "two", True)
print("a", "b", "c", sep="-")
print("no newline", end="!\\n")`,
      out: 'Sum: 5\n1 two True\na-b-c\nno newline!',
    },
    {
      t: 'Comments',
      b: '`#` starts a comment that runs to the end of the line. Python has no separate block-comment syntax.',
      code: `# This whole line is ignored
print("runs")  # so is this part`,
      out: 'runs',
      more: 'A string on its own line at the very top of a function, class or file is a **docstring**. Tools such as `help()` and editors read it. That is the conventional place for longer explanations.',
    },
    {
      t: 'Indentation is the syntax',
      b: 'Where other languages use `{ }` for blocks, Python uses a colon and **indentation**. Every line in a block must be indented by the same amount. Four spaces is the standard.',
      code: `if 3 > 2:
    print("inside the block")
    print("still inside")
print("outside again")`,
      out: 'inside the block\nstill inside\noutside again',
      more: 'Mixing tabs and spaces raises a `TabError`. Let your editor insert four spaces for every Tab press, which most Python editors do by default.',
    },
    {
      t: 'Expressions and operators',
      b: 'Python does arithmetic with the usual precedence. `**` is a power, `//` divides and rounds down, and `%` gives the remainder.',
      code: `print(2 + 3 * 4)
print((2 + 3) * 4)
print(2 ** 10, 7 // 2, 7 % 2)`,
      out: '14\n20\n1024 3 1',
    },
    {
      t: '/ always gives a float',
      b: '`/` is true division and always returns a float, even when the result is a whole number. Use `//` for whole-number division.',
      code: `print(6 / 3, 7 / 2)
print(6 // 3, 7 // 2)`,
      out: '2.0 3.5\n2 3',
    },
    {
      t: 'Variables',
      b: 'Assign with `=`. There is no `let` or `var`: a name springs into existence the first time you assign it, and it can later hold a value of any type.',
      code: `score = 0
score = score + 10
score += 5
print(score)`,
      out: '15',
      more: 'Python has `+=`, `-=`, `*=`, `/=`, `//=`, `%=` and `**=`, but no `++` or `--`. Write `n += 1`.',
    },
    {
      t: 'Reading input',
      b: '`input()` waits for the user to type a line and returns it as a **string**. Convert it with `int()` or `float()` before doing maths with it.',
      code: `name = input("Your name? ")
age = int(input("Your age? "))
print(f"Hi {name}, next year you'll be {age + 1}")`,
      run: false,
      more: 'If the text cannot be converted, `int("abc")` raises a `ValueError`. Real programs wrap the conversion in `try`/`except` and ask again (see **Errors**).',
    },
    {
      t: 'Strings in one line',
      b: 'Put an `f` before the quotes to make an **f-string**: anything inside `{ }` is evaluated and inserted.',
      code: `name = "Ada"
print(f"Hello, {name}! 2 + 2 = {2 + 2}")`,
      out: 'Hello, Ada! 2 + 2 = 4',
    },
    {
      t: 'The Zen of Python',
      b: 'Python has a built-in poem of design principles. Its spirit: readable code wins, and there should be one obvious way to do things.',
      code: `import this`,
      out: `The Zen of Python, by Tim Peters

Beautiful is better than ugly.
Explicit is better than implicit.
Simple is better than complex.
Complex is better than complicated.
Flat is better than nested.
Sparse is better than dense.
Readability counts.
Special cases aren't special enough to break the rules.
Although practicality beats purity.
Errors should never pass silently.
Unless explicitly silenced.
In the face of ambiguity, refuse the temptation to guess.
There should be one-- and preferably only one --obvious way to do it.
Although that way may not be obvious at first unless you're Dutch.
Now is better than never.
Although never is often better than *right* now.
If the implementation is hard to explain, it's a bad idea.
If the implementation is easy to explain, it may be a good idea.
Namespaces are one honking great idea -- let's do more of those!`,
    },
    {
      quiz: {
        ask: 'What does `print(7 / 7)` show?',
        options: ['1', '1.0', '7', 'An error'],
        answer: 1,
        why: '`/` always produces a float in Python 3, so the result is `1.0`. Use `//` to get the integer `1`.',
      },
    },
    {
      quiz: {
        ask: 'How does Python know which lines belong to an `if`?',
        options: ['Curly braces `{ }`', 'The keyword `end`', 'Indentation after a colon', 'Semicolons'],
        answer: 2,
        why: 'The block is every line indented under the colon. When the indentation returns to the outer level, the block ends.',
      },
    },
    {
      quiz: {
        ask: 'What is `-7 // 2`?',
        options: ['-3', '-4', '-3.5', '3'],
        answer: 1,
        why: '`//` rounds **down** (towards −∞), not towards zero. −3.5 rounded down is −4.',
      },
      code: `print(-7 // 2)`,
      out: '-4',
    },
  ],
});
