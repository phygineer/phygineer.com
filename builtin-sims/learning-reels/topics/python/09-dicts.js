Reels.chapter('python', {
  id: 'dicts',
  title: 'Dictionaries',
  summary: 'Keys, get, merging, Counter',
  cards: [
    {
      t: 'Dicts map keys to values',
      b: 'A dict looks up values by key. Keys are unique, and the dict remembers the order in which keys were inserted.',
      code: `ages = {"ada": 36, "alan": 41}
print(ages["ada"])
ages["grace"] = 85
ages["ada"] = 37
print(ages, len(ages))`,
      out: "36\n{'ada': 37, 'alan': 41, 'grace': 85} 3",
    },
    {
      t: 'Missing keys',
      b: 'Reading a missing key with `[]` raises a `KeyError`. `get` returns `None`, or a default you supply.',
      code: `ages = {"ada": 36}
print(ages.get("bob"), ages.get("bob", 0))
try:
    ages["bob"]
except KeyError as e:
    print("KeyError:", e)`,
      out: "None 0\nKeyError: 'bob'",
    },
    {
      t: 'Removing keys',
      b: '`pop(key)` removes a key and returns its value. `del d[key]` removes a key without returning anything. `pop` with a default never raises an error.',
      code: `d = {"a": 1, "b": 2, "c": 3}
print(d.pop("a"), d.pop("zzz", None))
del d["b"]
print(d)`,
      out: "1 None\n{'c': 3}",
    },
    {
      t: 'keys, values, items',
      b: 'These return live **views** of the dict. Loop over `items()` to get key and value together.',
      code: `stock = {"apples": 4, "pears": 0}
print(list(stock.keys()), list(stock.values()))
for fruit, count in stock.items():
    print(f"{fruit}: {count}")`,
      out: "['apples', 'pears'] [4, 0]\napples: 4\npears: 0",
    },
    {
      t: 'Merging dicts',
      b: '`a | b` makes a new merged dict, and `a |= b` updates `a` in place. When a key appears in both, the right-hand value wins.',
      code: `defaults = {"theme": "dark", "size": 12}
prefs = {"size": 16}
print(defaults | prefs)
print({**defaults, **prefs})`,
      out: "{'theme': 'dark', 'size': 16}\n{'theme': 'dark', 'size': 16}",
    },
    {
      t: 'Counting with a dict',
      b: 'The classic pattern is `counts[k] = counts.get(k, 0) + 1`.',
      code: `counts = {}
for word in "the cat and the hat".split():
    counts[word] = counts.get(word, 0) + 1
print(counts)`,
      out: "{'the': 2, 'cat': 1, 'and': 1, 'hat': 1}",
    },
    {
      t: 'Counter does the counting for you',
      b: '`collections.Counter` counts anything iterable, and `most_common` ranks the results.',
      code: `from collections import Counter
c = Counter("mississippi")
print(c.most_common(2))
print(c["s"], c["z"])`,
      out: "[('i', 4), ('s', 4)]\n4 0",
    },
    {
      t: 'defaultdict',
      b: 'A `defaultdict` builds a missing value on first access, so grouping takes no setup code.',
      code: `from collections import defaultdict
groups = defaultdict(list)
for name in ["ada", "alan", "bo", "beth"]:
    groups[name[0]].append(name)
print(dict(groups))`,
      out: "{'a': ['ada', 'alan'], 'b': ['bo', 'beth']}",
    },
    {
      t: 'setdefault',
      b: '`d.setdefault(key, default)` returns the value for `key`, inserting `default` first if the key is missing.',
      code: `index = {}
for word in ["apple", "avocado", "banana"]:
    index.setdefault(word[0], []).append(word)
print(index)`,
      out: "{'a': ['apple', 'avocado'], 'b': ['banana']}",
    },
    {
      t: 'Nested dicts',
      b: 'Dicts can hold dicts and lists, which is exactly the shape of JSON data.',
      code: `user = {"name": "Ada", "langs": ["py", "js"], "address": {"city": "London"}}
print(user["address"]["city"], user["langs"][-1])
print(user.get("phone", {}).get("mobile", "none"))`,
      out: 'London js\nnone',
    },
    {
      t: 'JSON in and out',
      b: 'The `json` module turns dicts and lists into JSON text and back again.',
      code: `import json
data = {"name": "Ada", "active": True, "score": None}
text = json.dumps(data)
print(text)
print(json.loads(text)["active"])`,
      out: '{"name": "Ada", "active": true, "score": null}\nTrue',
    },
    {
      t: 'Sorting a dict',
      b: 'Dicts keep insertion order, so a sorted dict is just one built from sorted items.',
      code: `scores = {"bo": 7, "ada": 9, "cy": 4}
by_score = dict(sorted(scores.items(), key=lambda kv: kv[1], reverse=True))
print(by_score)
print(max(scores, key=scores.get))`,
      out: "{'ada': 9, 'bo': 7, 'cy': 4}\nada",
    },
    {
      quiz: {
        ask: 'What does `{"a": 1}.get("b")` return?',
        options: ['0', 'None', 'A KeyError', '"b"'],
        answer: 1,
        why: '`get` returns None for a missing key unless you pass a default. Only `d["b"]` raises a KeyError.',
      },
    },
    {
      quiz: {
        ask: 'What is `{"x": 1} | {"x": 2, "y": 3}`?',
        options: ["{'x': 1, 'y': 3}", "{'x': 2, 'y': 3}", "{'x': [1, 2], 'y': 3}", 'An error'],
        answer: 1,
        why: 'The right-hand dict wins when a key is in both.',
      },
      code: `print({"x": 1} | {"x": 2, "y": 3})`,
      out: "{'x': 2, 'y': 3}",
    },
    {
      quiz: {
        ask: 'Looping `for k in my_dict:` gives you…',
        options: ['the values', 'the keys', '(key, value) pairs', 'the indexes'],
        answer: 1,
        why: 'Iterating over a dict yields its keys. Use `.items()` for pairs.',
      },
    },
  ],
});
