import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boundText,
  copyWithCitation,
  excerptContextItem,
  fileSourcePlan,
  listProjectMedia,
  listSourceInbox,
  MAX_CONTEXT_CHARS,
  normalizePdfPages,
  pageRangeContext,
} from '../public/os/research.js';

test('normalizePdfPages accepts Worker 2 [{page,text}] records', () => {
  assert.deepEqual(normalizePdfPages([{ page: 2, text: 'b' }, { page: 1, text: 'a' }]), [
    { page: 1, text: 'a' },
    { page: 2, text: 'b' },
  ]);
});

test('pageRangeContext bounds size and shows what will be sent', () => {
  const pages = [
    { page: 1, text: 'one '.repeat(100) },
    { page: 2, text: 'two '.repeat(100) },
    { page: 3, text: 'three '.repeat(100) },
  ];
  const result = pageRangeContext({
    pages,
    fromPage: 1,
    toPage: 3,
    maxChars: 80,
    workspaceId: 'ws',
    path: 'Research/a.pdf',
    revision: 'rev-1',
  });
  assert.equal(result.item.kind, 'excerpt');
  assert.equal(result.item.workspaceId, 'ws');
  assert.equal(result.item.path, 'Research/a.pdf');
  assert.equal(result.item.revision, 'rev-1');
  assert.equal(result.item.page, 1);
  assert.deepEqual(result.item.range, { from: 1, to: 3 });
  assert.equal(result.truncated, true);
  assert.ok(result.chars <= 80);
  assert.ok(result.preview.includes('page 1'));
  assert.match(result.citation, /phy-doc:Research%2Fa\.pdf#page=1/);
});

test('excerptContextItem truncates long passages', () => {
  const item = excerptContextItem({
    workspaceId: 'ws',
    path: 'a.pdf',
    revision: 3,
    page: 2,
    text: 'x'.repeat(5000),
    label: 'a.pdf p. 2',
  });
  assert.equal(item.kind, 'excerpt');
  assert.equal(item.truncated, true);
  assert.ok(item.text.length < 5000);
});

test('source inbox lists clips and PDFs with provenance', () => {
  const items = listSourceInbox({
    clips: [{
      id: 'clipid012345',
      title: 'Article',
      url: 'https://example.com/a',
      capturedAt: '2026-12-26T10:00:00.000Z',
    }],
    pdfs: [{ name: 'brief.pdf', path: 'Inbox/brief.pdf' }],
  });
  assert.equal(items[0].kind, 'clip');
  assert.equal(items[0].url, 'https://example.com/a');
  assert.match(items[0].provenance, /Clipped/);
  assert.equal(items.some((i) => i.kind === 'pdf'), true);
});

test('fileSourcePlan files a clip into Sources/', () => {
  assert.deepEqual(fileSourcePlan({ path: 'Inbox/clip.md', title: 'Clip' }, 'Sources'), {
    from: 'Inbox/clip.md',
    to: 'Sources/clip.md',
    title: 'Clip',
  });
});

test('listProjectMedia classifies images and video', () => {
  const media = listProjectMedia([
    { path: 'shots/a.png', type: 'file', size: 12 },
    { path: 'clip.webm', type: 'file' },
    { path: 'notes.md', type: 'file' },
  ]);
  assert.equal(media.length, 2);
  assert.equal(media[0].kind, 'image');
  assert.equal(media[1].kind, 'video');
});

test('copyWithCitation uses phy-doc links', () => {
  const md = copyWithCitation({ text: 'hello', path: 'a.pdf', page: 2, label: 'A' });
  assert.match(md, /> hello/);
  assert.match(md, /phy-doc:a\.pdf#page=2/);
});

test('boundText respects MAX_CONTEXT_CHARS default for files', () => {
  const { truncated } = boundText('y'.repeat(MAX_CONTEXT_CHARS + 10), MAX_CONTEXT_CHARS);
  assert.equal(truncated, true);
});
