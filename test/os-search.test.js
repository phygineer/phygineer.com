import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rankItems, scoreItem } from '../public/os/search.js';
import { switchOrder } from '../public/os/switcher.js';
import { describePath } from '../public/os/desktop-tools.js';
import { resolveSearchRoots } from '../public/os/search-index.js';

const items = [
  { id: 'a', group: 'Apps', title: 'PDF Studio', keywords: 'sign merge document' },
  { id: 'b', group: 'Apps', title: 'Image Studio', keywords: 'photo crop' },
  { id: 'c', group: 'Settings', title: 'Wallpaper', keywords: 'background photo' },
  { id: 'd', group: 'Files', title: 'plan.md', subtitle: 'Notes › ideas', found: true },
];
const ids = (query) => rankItems(items, query).flatMap((g) => g.items.map((i) => i.id));

test('search: ranks exact, then starts, then words, initials and keywords', () => {
  const title = 'Audio Studio';
  const scores = ['audio studio', 'aud', 'stud', 'as', 'udio'].map((q) => scoreItem({ title }, q));
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
  assert.ok(scoreItem({ title, keywords: 'record music' }, 'music') > 0);
  assert.equal(scoreItem({ title }, 'zebra'), 0);
  assert.equal(scoreItem({ title: 'Café' }, 'cafe'), 100, 'accents do not matter');
});

test('search: groups follow their best match, and matches found inside a file stay', () => {
  assert.deepEqual(ids('studio'), ['a', 'b', 'd']);
  assert.deepEqual(ids('photo').slice(0, 2).sort(), ['b', 'c']);
  assert.equal(ids('wall')[0], 'c');
  assert.deepEqual(ids('zebra'), ['d']);
  assert.deepEqual(rankItems(items, '', { perGroup: 1 }).map((g) => g.items.length), [1, 1, 1]);
});

test('switcher: newest first, minimized last', () => {
  const windows = [{ id: 'old' }, { id: 'away', minimized: true }, { id: 'front', focused: true }].map((w) => ({ minimized: false, ...w }));
  assert.deepEqual(switchOrder(windows).map((w) => w.id), ['front', 'old', 'away']);
});

test('search: palette file scope follows workspace roots', () => {
  assert.deepEqual(resolveSearchRoots(undefined, { getActive: () => ({ id: 'p', roots: ['/apps/notes'] }) }), ['/apps/notes']);
  assert.deepEqual(resolveSearchRoots([]), []);
});

test('search: a file says which app and folder it is in', () => {
  const titleOf = (slug) => ({ notes: 'Notes' })[slug];
  assert.equal(describePath('/apps/notes/ideas/plan.md', titleOf), 'Notes › ideas');
  assert.equal(describePath('/apps/gone/plan.md', titleOf), 'apps › gone');
  assert.equal(describePath('/plan.md', titleOf), 'Files');
});
