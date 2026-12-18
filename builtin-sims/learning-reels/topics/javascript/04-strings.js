Reels.chapter('javascript', {
  id: 'strings',
  title: 'Strings',
  summary: 'Text, templates and string methods',
  cards: [
    {
      t: 'Three kinds of quotes',
      b: "`'single'` and `\"double\"` quotes are the same. Backticks make a **template literal**, which can drop values into text with `${…}`.",
      code: `const name = 'Ada';
console.log(\`Hello, \${name}! 2 + 2 = \${2 + 2}\`);`,
      out: 'Hello, Ada! 2 + 2 = 4',
      more: 'Anything inside `${ }` is an expression: a variable, a function call, even a ternary such as `${n === 1 ? \'item\' : \'items\'}`.\n\nWhatever it evaluates to is converted to a string.',
    },
    {
      t: 'Multi-line text',
      b: 'Template literals keep line breaks exactly as you type them, so you do not need `\\n`.',
      code: `const poem = \`roses are red
violets are blue\`;
console.log(poem);`,
      out: 'roses are red\nviolets are blue',
    },
    {
      t: 'Escape characters',
      b: 'A backslash gives the next character a special meaning: `\\n` is a new line, `\\t` a tab, `\\\'` a quote inside a single-quoted string, and `\\\\` a backslash.',
      code: `console.log('line one\\nline two');
console.log('It\\'s', "say \\"hi\\"", 'C:\\\\temp');`,
      out: 'line one\nline two\nIt\'s say "hi" C:\\temp',
    },
    {
      t: 'Length and characters',
      b: '`.length` counts characters. `s[0]` reads the first character, and `s.at(-1)` reads from the end.',
      code: `const s = 'hello';
console.log(s.length, s[0], s.at(-1));
console.log(s[10]);`,
      out: '5 h o\nundefined',
    },
    {
      t: 'Strings never change',
      b: 'Strings are **immutable**. Methods like `toUpperCase` return a **new** string, and writing to an index is silently ignored.',
      code: `let s = 'hello';
s[0] = 'J';
console.log(s);
console.log(s.toUpperCase(), s);`,
      out: 'hello\nHELLO hello',
      more: 'To "change" a string, build a new one and reassign: `s = \'J\' + s.slice(1)`.\n\nIn strict mode, writing to `s[0]` throws a TypeError instead of being ignored.',
    },
    {
      t: 'Searching inside text',
      b: '`includes`, `startsWith` and `endsWith` answer yes or no. `indexOf` returns the position of the first match, or −1 if there is none.',
      code: `const url = 'https://phygineer.com/learn';
console.log(url.includes('learn'), url.startsWith('https'));
console.log(url.indexOf('/', 8), url.indexOf('zzz'));`,
      out: 'true true\n21 -1',
    },
    {
      t: 'slice: cut out a piece',
      b: '`slice(start, end)` copies characters from `start` up to, but **not including**, `end`. Negative numbers count from the end.',
      code: `const word = 'JavaScript';
console.log(word.slice(0, 4), word.slice(4), word.slice(-6));`,
      out: 'Java Script Script',
    },
    {
      t: 'split and join',
      b: '`split` breaks a string into an array at each separator. `join` glues an array back into a string.',
      code: `const parts = 'red,green,blue'.split(',');
console.log(parts);
console.log(parts.join(' | '));
console.log('abc'.split(''));`,
      out: "['red', 'green', 'blue']\nred | green | blue\n['a', 'b', 'c']",
    },
    {
      t: 'Trimming and padding',
      b: '`trim` removes whitespace from both ends. `padStart` and `padEnd` fill a string to a set width, which is handy for times and tables. `repeat` copies a string several times.',
      code: `console.log('  hi  '.trim() + '!');
console.log('7'.padStart(3, '0'), '5'.padEnd(4, '.'));
console.log('ab'.repeat(3));`,
      out: 'hi!\n007 5...\nababab',
    },
    {
      t: 'replace and replaceAll',
      b: '`replace` with a string changes only the **first** match. `replaceAll` changes every match.',
      code: `console.log('a-b-c'.replace('-', '+'));
console.log('a-b-c'.replaceAll('-', '+'));`,
      out: 'a+b-c\na+b+c',
      more: 'Both also accept a **regular expression**. With a regex, `replace` changes every match if the pattern has the `g` flag: `\'a-b-c\'.replace(/-/g, \'+\')`.',
    },
    {
      t: 'Comparing and sorting strings',
      b: 'Strings compare by character code, so every capital letter comes before every lowercase letter. For human-friendly order, use `localeCompare`.',
      code: `console.log('apple' < 'banana', 'Zebra' < 'apple');
console.log(['b', 'a', 'C'].sort());
console.log(['b', 'a', 'C'].sort((x, y) => x.localeCompare(y)));`,
      out: "true true\n['C', 'a', 'b']\n['a', 'b', 'C']",
    },
    {
      t: 'Emoji count as two',
      b: '`.length` counts UTF-16 **code units**, and many emoji take two. Spreading a string into an array splits it by real characters (code points).',
      code: `const s = 'hi😀';
console.log(s.length, [...s].length);`,
      out: '4 3',
      more: 'Some emoji are several code points joined together: a family emoji or a flag can be 5 to 11 of them. To count what a person sees as one character, use `Intl.Segmenter`, which splits text into graphemes.',
    },
    {
      quiz: {
        ask: "What does `'abc'.at(-1)` return?",
        options: ["`'a'`", "`'c'`", '`undefined`', 'An error'],
        answer: 1,
        why: '`at` accepts negative positions: −1 is the last character.',
      },
    },
    {
      quiz: {
        ask: "What is `'hello'.slice(1, 3)`?",
        options: ["`'el'`", "`'ell'`", "`'he'`", "`'ello'`"],
        answer: 0,
        why: 'The slice starts at index 1 (`e`) and stops **before** index 3, so you get `e` and `l`.',
      },
    },
    {
      quiz: {
        ask: "After `const s = 'cat'; s.toUpperCase();`, what is `s`?",
        options: ["`'CAT'`", "`'cat'`", "`'Cat'`", 'A TypeError is thrown'],
        answer: 1,
        why: 'Strings never change. `toUpperCase` returned a new string, which this code threw away.',
      },
    },
  ],
});
