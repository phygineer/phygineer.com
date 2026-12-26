import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodePhyDocPath,
  extractCitations,
  formatCitation,
  formatPhyDocHref,
  parsePhyDocHref,
  citationToOpenDocument,
  NOTES_COMMANDS,
  PDF_COMMANDS,
} from '../public/os/citations.js';

test('formatCitation encodes the workspace-relative path and page', () => {
  assert.equal(formatCitation('Brief p. 2', 'Research/a05-brief.pdf', 2), '[Brief p. 2](phy-doc:Research%2Fa05-brief.pdf#page=2)');
  assert.equal(formatPhyDocHref('Notes/plan.md'), 'phy-doc:Notes%2Fplan.md');
});

test('parsePhyDocHref rejects traversal and bad pages', () => {
  assert.deepEqual(parsePhyDocHref('phy-doc:Research%2Fa05-brief.pdf#page=3'), { path: 'Research/a05-brief.pdf', page: 3 });
  assert.equal(parsePhyDocHref('phy-doc:../secret.pdf#page=1'), null);
  assert.equal(parsePhyDocHref('https://example.com'), null);
  assert.equal(parsePhyDocHref('phy-doc:ok.pdf#page=0'), null);
});

test('extractCitations finds escaped labels', () => {
  const md = 'See [A](phy-doc:src.pdf#page=1) and [B](phy-doc:folder%2Ffile.pdf#page=9).';
  const found = extractCitations(md);
  assert.equal(found.length, 2);
  assert.equal(found[0].path, 'src.pdf');
  assert.equal(found[1].path, 'folder/file.pdf');
  assert.equal(found[1].page, 9);
});

test('citationToOpenDocument uses the host opener shape', () => {
  const req = citationToOpenDocument({ path: 'Research/a.pdf', page: 4 }, { workspaceId: 'ws1' });
  assert.deepEqual(req, {
    workspaceId: 'ws1',
    path: 'Research/a.pdf',
    appId: 'pdf-studio',
    page: 4,
    mode: 'read',
    placement: 'split',
  });
});

test('a citation of something other than a PDF leaves the app to the desktop', () => {
  assert.equal(citationToOpenDocument({ path: 'Inbox/rain.md' }).appId, undefined);
  assert.equal(citationToOpenDocument({ path: 'Papers/Survey.PDF', page: 2 }).appId, 'pdf-studio');
});

test('encodePhyDocPath escapes spaces and parentheses', () => {
  assert.equal(encodePhyDocPath('Inbox/My file (1).pdf'), encodeURIComponent('Inbox/My file (1).pdf'));
});

test('app commands declare id, title, params schema and effect', () => {
  for (const cmd of [...NOTES_COMMANDS, ...PDF_COMMANDS]) {
    assert.equal(typeof cmd.id, 'string');
    assert.equal(typeof cmd.title, 'string');
    assert.equal(cmd.params.type, 'object');
    assert.ok(cmd.effect === 'read' || cmd.effect === 'write');
  }
});
