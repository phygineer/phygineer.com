import assert from 'node:assert/strict';
import { test } from 'node:test';
import { zipSync, strToU8, unzipSync } from 'fflate';
import {
  ArchiveError,
  assertCreateSources,
  inspectZipEntries,
  isUnsafeZipName,
  normalizeZipEntryPath,
  planZipExtract,
  uniqueExtractName,
} from '../public/os/archive-zip.js';
import {
  BOARD_FORMAT,
  addCard,
  emptyBoard,
  moveCard,
  parseBoard,
  serializeBoard,
} from '../public/os/project-board.js';

test('ZIP path safety rejects traversal, absolute paths and unsafe names', () => {
  for (const bad of ['../secret.txt', '/etc/passwd', 'C:\\windows', 'a\\b.txt', 'ok/../x', 'con', 'a/\0b']) {
    assert.equal(isUnsafeZipName(bad) || bad.includes('..'), true, bad);
    assert.throws(() => normalizeZipEntryPath(bad.replace('\0', 'x/../y')), ArchiveError);
  }
  assert.equal(normalizeZipEntryPath('docs/readme.md'), 'docs/readme.md');
});

test('ZIP extract plans collisions, caps size, and honours cancellation selection', () => {
  const files = {
    'a.txt': strToU8('hello'),
    'nested/b.txt': strToU8('world'),
  };
  const inspected = inspectZipEntries(files);
  assert.equal(inspected.fileCount, 2);
  const planned = planZipExtract(files, { existing: ['a.txt'], selected: ['a.txt'] });
  assert.equal(planned.plan.length, 1);
  assert.equal(planned.plan[0].renamed, true);
  assert.equal(uniqueExtractName('a.txt', new Set(['a.txt'])), 'a (2).txt');
  assert.deepEqual(assertCreateSources(['src/a.js', '/src/a.js']), ['src/a.js']);
});

test('oversized expanded ZIP is rejected', () => {
  const huge = { 'big.bin': new Uint8Array(8 * 1024 * 1024 + 1) };
  assert.throws(() => inspectZipEntries(huge), (err) => err instanceof ArchiveError && err.code === 'too_large');
});

test('board format round-trips with document links and keyboard-style moves', () => {
  let board = emptyBoard({ title: 'Research' });
  const added = addCard(board, {
    title: 'Draft brief',
    description: 'Write the PDF brief',
    due: '2026-12-26',
    labels: ['docs'],
    links: [{ path: '/Research/brief.md', title: 'brief.md' }],
  });
  board = added.board;
  board = addCard(board, { title: 'Second', columnId: 'col-todo' }).board;
  board = moveCard(board, added.card.id, 'col-doing', 0);
  const json = serializeBoard(board);
  const again = parseBoard(json);
  assert.equal(again.format, BOARD_FORMAT);
  assert.equal(again.rev >= 1, true);
  const doing = again.cards.find((card) => card.id === added.card.id);
  assert.equal(doing.columnId, 'col-doing');
  assert.equal(doing.links[0].path, '/Research/brief.md');
  assert.throws(() => parseBoard({ format: 'nope' }), /Unsupported board format/);
});

test('created ZIP of selected files unzipSync round-trips', () => {
  const bytes = zipSync({ 'notes.md': strToU8('# hi'), 'data.csv': strToU8('a,b\n1,2\n') });
  const files = unzipSync(bytes);
  const listing = inspectZipEntries(files);
  assert.equal(listing.fileCount, 2);
  assert.equal(new TextDecoder().decode(files['notes.md']), '# hi');
});
