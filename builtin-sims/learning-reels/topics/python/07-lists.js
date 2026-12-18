Reels.chapter('python', {
  id: 'lists',
  title: 'Lists',
  summary: 'Indexing, methods, sorting, copying',
  cards: [
    {
      t: 'Lists hold anything, in order',
      b: 'A list is an ordered, changeable collection. Index it from 0, or with negative numbers from the end.',
      code: `fruits = ["apple", "banana", "cherry"]
print(fruits[0], fruits[-1], len(fruits))
fruits[1] = "blueberry"
print(fruits)`,
      out: "apple cherry 3\n['apple', 'blueberry', 'cherry']",
    },
    {
      t: 'Adding items',
      b: '`append` adds one item to the end, `extend` adds every item from another iterable, and `insert` puts an item at a position.',
      code: `nums = [1, 2]
nums.append(3)
nums.extend([4, 5])
nums.insert(0, 0)
print(nums)
nums.append([6, 7])
print(nums)`,
      out: '[0, 1, 2, 3, 4, 5]\n[0, 1, 2, 3, 4, 5, [6, 7]]',
    },
    {
      t: 'Removing items',
      b: '`pop()` removes and returns the last item (or the one at an index you give). `remove(x)` deletes the first item equal to x. `del` deletes by index or slice.',
      code: `nums = [10, 20, 30, 20, 40]
print(nums.pop(), nums.pop(0))
nums.remove(20)
print(nums)
del nums[0]
print(nums)`,
      out: '40 10\n[30, 20]\n[20]',
    },
    {
      t: 'Slicing lists',
      b: 'Slices work as they do on strings, and they return **new** lists. Assigning to a slice replaces that whole stretch.',
      code: `nums = [0, 1, 2, 3, 4, 5]
print(nums[1:4], nums[::2], nums[::-1])
nums[1:3] = ["a", "b", "c"]
print(nums)`,
      out: "[1, 2, 3] [0, 2, 4] [5, 4, 3, 2, 1, 0]\n[0, 'a', 'b', 'c', 3, 4, 5]",
    },
    {
      t: 'sort vs sorted',
      b: '`list.sort()` sorts in place and returns `None`. `sorted(x)` returns a new list from any iterable. Mixing them up is a classic bug.',
      code: `nums = [3, 1, 2]
result = nums.sort()
print(result, nums)
print(sorted("banana"))`,
      out: "None [1, 2, 3]\n['a', 'a', 'a', 'b', 'n', 'n']",
    },
    {
      t: 'Sorting with key=',
      b: 'Pass `key=` a function that computes what to sort by. Sorting is stable, so items with equal keys keep their original order.',
      code: `words = ["banana", "Fig", "apple", "kiwi"]
print(sorted(words))
print(sorted(words, key=str.lower))
print(sorted(words, key=len))
people = [("ada", 36), ("bo", 25)]
print(sorted(people, key=lambda p: p[1]))`,
      out: "['Fig', 'apple', 'banana', 'kiwi']\n['apple', 'banana', 'Fig', 'kiwi']\n['Fig', 'kiwi', 'apple', 'banana']\n[('bo', 25), ('ada', 36)]",
    },
    {
      t: 'Searching a list',
      b: '`in` checks membership, `index` finds a position (and raises an error if the item is missing), and `count` counts matches.',
      code: `nums = [5, 3, 5, 1]
print(3 in nums, nums.index(5), nums.count(5))
print(min(nums), max(nums), sum(nums))`,
      out: 'True 0 2\n1 5 14',
    },
    {
      t: 'Aliasing: two names, one list',
      b: 'Assigning a list to another name does **not** copy it. Both names point at the same list, so a change through one is seen through the other.',
      code: `a = [1, 2, 3]
b = a
b.append(4)
print(a)
c = a.copy()
c.append(5)
print(a, c)`,
      out: '[1, 2, 3, 4]\n[1, 2, 3, 4] [1, 2, 3, 4, 5]',
      more: '`a.copy()`, `list(a)` and `a[:]` all make **shallow** copies: the new list holds the same inner objects. For lists of lists, use `copy.deepcopy(a)`.',
    },
    {
      t: 'The [[0] * 3] * 3 trap',
      b: 'Multiplying a list of lists repeats the **same** inner list, so changing one row changes them all. Build each row separately with a comprehension.',
      code: `grid = [[0] * 3] * 3
grid[0][0] = 1
print(grid)
grid = [[0] * 3 for _ in range(3)]
grid[0][0] = 1
print(grid)`,
      out: '[[1, 0, 0], [1, 0, 0], [1, 0, 0]]\n[[1, 0, 0], [0, 0, 0], [0, 0, 0]]',
    },
    {
      t: 'Joining and repeating',
      b: '`+` joins two lists into a new one and `*` repeats a list. `+=` extends a list in place.',
      code: `print([1, 2] + [3], [0] * 4)
nums = [1]
nums += [2, 3]
print(nums)`,
      out: '[1, 2, 3] [0, 0, 0, 0]\n[1, 2, 3]',
    },
    {
      t: 'Unpacking',
      b: 'Assign a list\'s items to names in one go. A starred name collects whatever is left over.',
      code: `first, second, *rest = [10, 20, 30, 40]
print(first, second, rest)
*init, last = "abc"
print(init, last)`,
      out: "10 20 [30, 40]\n['a', 'b'] c",
    },
    {
      t: 'Lists as stacks and queues',
      b: '`append` and `pop` make a fast stack. For a queue, use `collections.deque`: popping from the front of a plain list is slow.',
      code: `from collections import deque
stack = [1, 2]
stack.append(3)
print(stack.pop())
queue = deque(["a", "b"])
queue.append("c")
print(queue.popleft(), list(queue))`,
      out: "3\na ['b', 'c']",
    },
    {
      quiz: {
        ask: 'What does this print?',
        options: ['[1, 2, 3]', 'None', '[3, 2, 1]', 'An error'],
        answer: 1,
        why: '`sort()` sorts the list in place and returns `None`. You meant `sorted(nums)`.',
      },
      code: `nums = [3, 1, 2]
print(nums.sort())`,
      out: 'None',
    },
    {
      quiz: {
        ask: 'After `a = [1]; b = a; b.append(2)`, what is `a`?',
        options: ['[1]', '[1, 2]', '[2]', '[[1], 2]'],
        answer: 1,
        why: '`b = a` makes a second name for the same list, not a copy.',
      },
    },
    {
      quiz: {
        ask: "What's the difference between `append([4, 5])` and `extend([4, 5])`?",
        options: ['None', 'append adds one nested list; extend adds 4 and 5', 'extend adds one nested list; append adds 4 and 5', 'append is faster'],
        answer: 1,
        why: '`append` always adds exactly one item, which here is a list. `extend` adds each item of the iterable.',
      },
    },
  ],
});
