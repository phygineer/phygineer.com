import test from 'node:test';
import assert from 'node:assert/strict';
import './vault.js';
import './views.js';
import './canvas.js';
const { Vault, Views, Boards } = globalThis;
const note = (path, text) => ({ path, text, ...Vault.parse(text) });
const notes = [note('A.md', '---\nstatus: Doing\nn: 10\n---\n- [x] a\n- [ ] b'), note('B.md', '---\nstatus: done\nn: 9\n---'), note('C.md', 'x')];

test('view: settings are read and unknown types become a table', () => {
  assert.deepEqual(Views.read('type: board\nfrom: #work\nshow: due, owner\nsort: -due'), { type: 'board', from: '#work', group: 'status', show: ['due', 'owner'], sort: '-due', columns: [] });
  assert.equal(Views.read('type: pie').type, 'table');
});
test('view: numbers sort as numbers and empty values stay last', () => {
  const names = (by) => Views.sort(notes, by).map((n) => n.path[0]).join('');
  assert.equal(names('n'), 'BAC'); assert.equal(names('-n'), 'ABC'); assert.equal(names('-name'), 'CBA');
  assert.equal(Views.value(notes[0], 'tasks'), '1/2');
});
test('view: board columns keep the asked order, whatever the letter case', () => {
  const c = Views.columns(notes, Views.read('type: board\ncolumns: Todo, Doing, Done'));
  assert.deepEqual(c.map((x) => [x.name, x.notes.length]), [['', 1], ['Todo', 0], ['Doing', 1], ['Done', 1]]);
});
test('canvas: unknown fields survive and arrows to nowhere are dropped', () => {
  const d = Boards.read(JSON.stringify({ extra: 1, nodes: [{ id: 'a', type: 'text', text: 'x', x: 0, y: 0, width: 100, height: 50, mine: true }, { id: 'b', type: 'text', x: 300, y: 0, width: 100, height: 50 }, { id: 'a' }], edges: [{ id: 'e', fromNode: 'a', toNode: 'b' }, { id: 'f', fromNode: 'a', toNode: 'zz' }] }));
  assert.equal(d.nodes.length, 2); assert.equal(d.edges.length, 1);
  const back = JSON.parse(Boards.write(d));
  assert.equal(back.extra, 1); assert.equal(back.nodes[0].mine, true);
  assert.equal(Boards.side(d.nodes[0], d.nodes[1]), 'right');
  assert.deepEqual(Boards.point(d.nodes[0], 'right'), [100, 25]);
  assert.deepEqual(Boards.read('').nodes, []);
});
