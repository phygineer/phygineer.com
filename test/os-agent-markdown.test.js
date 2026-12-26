import assert from 'node:assert/strict';
import { test } from 'node:test';
import { citation, parseCitation } from '../public/os/agent-citations.js';
import { parseInline, parseMarkdown } from '../public/os/agent-markdown.js';

test('citations keep the path and page, whatever the file is called', () => {
  assert.deepEqual(parseCitation('phy-doc:my%20papers/a%23b.pdf#page=3'), { path: 'my papers/a#b.pdf', page: 3 });
  assert.deepEqual(parseCitation('phy-doc:100%.md'), { path: '100%.md', page: null });
  assert.equal(parseCitation('https://example.com'), null);
  assert.equal(parseCitation('phy-doc:'), null);
  const [before, cite, after] = parseInline('See [Smith, p. 2](phy-doc:Smith (2020) final.pdf#page=2).');
  assert.equal(before.text, 'See ');
  assert.deepEqual(cite, { type: 'cite', text: 'Smith, p. 2', path: 'Smith (2020) final.pdf', page: 2 });
  assert.equal(after.text, '.');
  for (const path of ['a b/c (1).pdf', 'x[1]#2%.md', 'é.md']) {
    const [found] = parseInline(citation(path, 4));
    assert.deepEqual([found.type, found.path, found.page], ['cite', path, 4]);
  }
});

test('only web links become links, and HTML stays text', () => {
  const kinds = (text) => parseInline(text).map((part) => part.type);
  assert.deepEqual(kinds('[a](https://a.b/c_(d))'), ['link']);
  for (const bad of ['[a](javascript:alert(1))', '[a](data:text/html,x)', '<img src=x onerror=alert(1)>', '[a](//evil.example)']) {
    assert.deepEqual(kinds(bad), ['text'], bad);
  }
  assert.deepEqual(kinds('![x](https://a.b/c.png)'), ['text', 'link']);
});

test('blocks', () => {
  const blocks = parseMarkdown('# T\ntext **b** and `c*d*`\nmore\n\n- a\n  - b\n1. x\n\n```js\n# not a heading\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> q\n\n---');
  assert.deepEqual(blocks.map((b) => b.type), ['heading', 'p', 'list', 'list', 'pre', 'table', 'quote', 'hr']);
  assert.deepEqual(blocks[2].items.map((i) => i.depth), [0, 1]);
  assert.equal(blocks[4].text, '# not a heading');
  assert.equal(blocks[5].rows.length, 1);
  assert.deepEqual(blocks[1].children.map((c) => c.type), ['text', 'strong', 'text', 'code', 'text']);
  assert.deepEqual(parseInline('snake_case_name 2 * 3 * 4').map((c) => c.type), ['text']);
});

test('unfinished and hostile text stays quick', () => {
  const started = Date.now();
  for (const text of ['`'.repeat(5000), '['.repeat(5000), '**a'.repeat(3000), '*a '.repeat(3000), '[a](phy-doc:('.repeat(1500), '```\nopen']) parseMarkdown(text);
  assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
});
