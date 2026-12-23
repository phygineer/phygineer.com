import test from 'node:test';
import assert from 'node:assert/strict';
import './vault.js';
const { Vault } = globalThis;
const vault = (notes, files = []) => { const v = new Vault(); for (const [p, t] of Object.entries(notes)) v.set(p, t); files.forEach((f) => v.addFile(f)); return v; };

test('links: every form is found, and code and web addresses are not', () => {
  const l = Vault.links('[[A]] ![[b.png|200]] [[C#Part|see]] [x](My%20Note.md#Top) [w](https://a.b) `[[no]]`\n```\n[[no]]\n```\n[[#Here]]');
  assert.deepEqual(l.map((x) => [x.target, x.heading, x.alias, x.embed]), [['A', '', '', false], ['b.png', '', '200', true], ['C', 'Part', 'see', false], ['My Note', '', 'x', false].with(0, 'My Note.md').with(1, 'Top'), ['', 'Here', '', false]]);
});

test('note: tags, headings, tasks and aliases', () => {
  const n = Vault.parse('---\ntags: [work, "big plan"]\naliases:\n  - Boss\n---\n# One\n#idea/new and a#no #123 [[X#tag]]\n## Two ##\n- [ ] do\n- [x] done\n');
  assert.deepEqual(n.tags, ['work', 'big', 'plan', 'idea/new']);
  assert.deepEqual(n.headings.map((h) => [h.level, h.text]), [[1, 'One'], [2, 'Two']]);
  assert.deepEqual(n.tasks.map((t) => [t.done, t.text]), [[false, 'do'], [true, 'done']]);
  assert.deepEqual(n.aliases, ['Boss']);
});

test('properties: read, changed and removed without touching the text', () => {
  const text = '---\ndone: true\ncount: 3\nwhen: 2026-01-02\nlist:\n  - a\n  - "b: c"\n---\nBody\n---\nmore';
  const { props } = Vault.properties(text);
  assert.deepEqual(props, { done: true, count: 3, when: '2026-01-02', list: ['a', 'b: c'] });
  const next = Vault.setProperties(text, { ...props, count: 4, code: '007', note: 'a: b' });
  assert.deepEqual(Vault.properties(next).props, { ...props, count: 4, code: '007', note: 'a: b' });
  assert.ok(next.endsWith('---\nBody\n---\nmore'));
  assert.equal(Vault.setProperties(text, {}), 'Body\n---\nmore');
  assert.equal(Vault.properties('Hello\n---\nx: 1\n---').end, 0);
  assert.throws(() => Vault.setProperties('---\na:\n  b: 1\n---\nx', { a: 1 }), /too complex/);
});

test('vault: links lead to the nearest note, by name, path, alias or file', () => {
  const v = vault({ 'A.md': '', 'work/A.md': '', 'work/B.md': '', 'home/Long name.md': '---\naliases: Short\n---' }, ['img/cat.png']);
  assert.equal(v.resolve('a', 'work/B.md'), 'work/A.md');
  assert.equal(v.resolve('A', 'home/Long name.md'), 'A.md');
  assert.equal(v.resolve('work/A'), 'work/A.md');
  assert.equal(v.resolve('../A.md', 'work/B.md'), 'A.md');
  assert.equal(v.resolve('short'), 'home/Long name.md');
  assert.equal(v.resolve('cat.png'), 'img/cat.png');
  assert.equal(v.resolve('Nope'), null);
});

test('vault: backlinks, mentions, tags and the map', () => {
  const v = vault({ 'Sun.md': '#star', 'Moon.md': 'Near the [[sun]]. The Sun is hot. #sky/night', 'Mars.md': 'Sunny day, [[Nowhere]] `Sun`' });
  assert.deepEqual(v.backlinks('Sun.md').map((b) => [b.path, b.hits.length]), [['Moon.md', 1]]);
  assert.deepEqual(v.mentions('Sun.md').map((b) => [b.path, b.hits.length]), [['Moon.md', 1]]);
  assert.deepEqual(v.tags().map((t) => t.tag), ['sky', 'sky/night', 'star']);
  const g = v.graph();
  assert.equal(g.links.length, 2);
  assert.ok(g.nodes.some((n) => n.missing && n.name === 'Nowhere'));
});

test('vault: renaming mends links and leaves others alone', () => {
  const v = vault({ 'Old.md': 'self [[Old#x]]', 'B.md': '[[old|that]] ![[Old#Part]] [t](Old.md) [[C]] `[[Old]]`', 'C.md': '' }, ['p.png']);
  assert.deepEqual(v.rename('Old.md', 'sub/New (1).md').sort(), ['B.md', 'sub/New (1).md']);
  assert.equal(v.notes.get('B.md').text, '[[New (1)|that]] ![[New (1)#Part]] [t](New%20%281%29.md) [[C]] `[[Old]]`');
  assert.equal(v.notes.get('sub/New (1).md').text, 'self [[New (1)#x]]');
  assert.equal(v.backlinks('sub/New (1).md').length, 1);
  assert.throws(() => v.rename('C.md', 'B.md'), /already exists/);
});

test('vault: a rename that would steal another note\'s links writes out the path', () => {
  const v = vault({ 'x/A.md': '', 'Z.md': '', 'B.md': '[[A]]' });
  v.rename('Z.md', 'A.md');
  assert.equal(v.resolve(v.notes.get('B.md').links[0].target, 'B.md'), 'x/A.md');
});

test('sections, templates and file names', () => {
  const t = '# A\n1\n## B\n2\n### C\n3\n## D\n4', s = Vault.section(t, 'b');
  assert.equal(t.slice(s.from, s.to), '## B\n2\n### C\n3\n');
  assert.equal(Vault.section(t, 'zz'), null);
  assert.equal(Vault.fill('{{title}} {{date}} {{time}} {{date:D MMMM YYYY}}', { title: 'T', now: new Date(2026, 0, 5, 9, 7) }), 'T 2026-01-05 09:07 5 January 2026');
  assert.equal(Vault.fileName(' a/b: [c]? '), 'a b c');
  assert.equal(Vault.fileName('///'), 'Untitled');
});
