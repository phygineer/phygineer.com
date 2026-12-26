import test from 'node:test';
import assert from 'node:assert/strict';
import './drafts.js';
import './documents.js';

const { NoteDrafts, NoteDocuments } = globalThis;

test('draft recovery keeps crash text that differs from disk', () => {
  const map = NoteDrafts.putDraft({}, 'h:doc:1', { text: 'typed', rev: '1', path: 'a.md' });
  const draft = map['h:doc:1'];
  assert.equal(NoteDrafts.shouldRecover(draft, 'typed'), false);
  assert.equal(NoteDrafts.shouldRecover(draft, 'from disk'), true);
  const cleared = NoteDrafts.clearDraft(map, 'h:doc:1');
  assert.equal(cleared['h:doc:1'], undefined);
});

test('mergeTexts keeps a single-sided edit and marks a real conflict', () => {
  assert.equal(NoteDrafts.mergeTexts({ local: 'abX', remote: 'ab', base: 'ab' }).text, 'abX');
  assert.equal(NoteDrafts.mergeTexts({ local: 'ab', remote: 'abY', base: 'ab' }).ok, true);
  const both = NoteDrafts.mergeTexts({ local: 'left', remote: 'right', base: 'origin' });
  assert.equal(both.ok, false);
  assert.match(both.text, /<<<<<<< Mine/);
  assert.match(both.text, />>>>>>> Theirs/);
});

test('conflictRecord uses expected and actual from the host', () => {
  const rec = NoteDrafts.conflictRecord(
    { code: 'conflict', path: 'a.md', expected: '1', actual: '2' },
    { rev: '1', path: 'a.md' },
  );
  assert.equal(rec.code, 'conflict');
  assert.equal(rec.path, 'a.md');
  assert.equal(rec.expected, '1');
  assert.equal(rec.actual, '2');
});

test('existing Notes files stay editable through payloadText', async () => {
  assert.equal(await NoteDocuments.payloadText('# old note'), '# old note');
  assert.equal(await NoteDocuments.payloadText({ content: 'obsidian vault' }), 'obsidian vault');
});

test('applyConflict stores path, expected and actual', () => {
  const session = NoteDocuments.bind(NoteDocuments.emptySession(), { handle: 'h', name: 'a.md', rev: '1' });
  NoteDocuments.applyConflict(session, { code: 'conflict', path: 'ws/a.md', expected: '1', actual: '9' });
  assert.equal(session.conflict.path, 'ws/a.md');
  assert.equal(session.conflict.expected, '1');
  assert.equal(session.conflict.actual, '9');
});
