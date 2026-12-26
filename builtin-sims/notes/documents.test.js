import test from 'node:test';
import assert from 'node:assert/strict';
import './documents.js';

const { NoteDocuments } = globalThis;

test('documents API is used only when open/save/saveAs exist', () => {
  assert.equal(NoteDocuments.hasApi({}), false);
  assert.equal(NoteDocuments.hasApi({ documents: { open() {} } }), false);
  const phy = { documents: { open: async () => ({}), save: async () => ({}), saveAs: async () => ({}) } };
  assert.equal(NoteDocuments.hasApi(phy), true);
  assert.equal(NoteDocuments.api(phy), phy.documents);
});

test('saveWith records a visible conflict and does not clear dirty', async () => {
  const session = NoteDocuments.bind(NoteDocuments.emptySession(), {
    handle: 'h1', name: 'brief.md', rev: '1', mode: 'readwrite',
  });
  session.dirty = true;
  const docs = {
    async save() {
      throw Object.assign(new Error('Revision moved'), { code: 'conflict', current: { rev: '2' } });
    },
  };
  await assert.rejects(() => NoteDocuments.saveWith(docs, session, '# hi'), (err) => {
    assert.equal(err.code, 'conflict');
    return true;
  });
  assert.equal(session.dirty, true);
  assert.equal(session.conflict.code, 'conflict');
  assert.equal(session.conflict.current.rev, '2');
  assert.equal(session.conflict.actual, '2');
});

test('saveWith updates revision after a successful save', async () => {
  const session = NoteDocuments.bind(NoteDocuments.emptySession(), { handle: 'h1', rev: '1' });
  session.dirty = true;
  const docs = { async save(handle, data) { assert.equal(handle, 'h1'); assert.equal(data, 'x'); return { rev: '3' }; } };
  await NoteDocuments.saveWith(docs, session, 'x');
  assert.equal(session.rev, '3');
  assert.equal(session.dirty, false);
  assert.equal(session.conflict, null);
});

test('payloadText reads host-issued open results', async () => {
  assert.equal(await NoteDocuments.payloadText({ text: '# a' }), '# a');
  assert.equal(await NoteDocuments.payloadText({ data: new TextEncoder().encode('# b') }), '# b');
});
