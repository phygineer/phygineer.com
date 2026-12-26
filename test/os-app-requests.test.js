import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { createFs } from '../public/os/fs.js';
import { clipFields, createAppRequests, pathCandidates } from '../public/os/app-requests.js';

const project = { id: 'w1', roots: ['/Projects/Wells'] };
const code = (expected) => (err) => err.code === expected;

async function setup() {
  const fs = createFs(createStore(createMemoryBackend()));
  const write = (path, text) => fs.writeFile(path, text, { createParents: true });
  await write('/Projects/Wells/notes.md', 'hello');
  await write('/Projects/Wells/Inbox/clip.md', '---\ntitle: "A: page"\nurl: "https://example.org/a"\ncaptured_at: "2026-12-26T10:00:00Z"\n---\nText');
  await write('/Projects/Wells/Inbox/survey.pdf', '%PDF');
  await write('/Projects/Wells/Sources/survey.pdf', 'an older one');
  await write('/Projects/Other/secret.md', 'not yours');
  const opened = [];
  const sent = [];
  let editor = true;
  const ask = createAppRequests({
    fs,
    workspaces: { get: (id) => (id === project.id ? project : null), getActive: () => null },
    openDocument: async (input) => { opened.push(input); return { ok: true }; },
    insertText: (_id, text) => { if (editor) sent.push(text); return editor; },
    addAgentContext: async (item) => item,
  });
  return { fs, ask, opened, sent, closeEditor: () => { editor = false; } };
}

test('a path has to be inside the project', () => {
  assert.deepEqual(pathCandidates(project, 'notes.md'), ['/Projects/Wells/notes.md']);
  assert.deepEqual(pathCandidates(project, '/Projects/Wells/notes.md')[0], '/Projects/Wells/notes.md');
  for (const bad of ['', '../Other/secret.md', '/Projects/Wells/../Other/secret.md', null]) assert.deepEqual(pathCandidates(project, bad), [], String(bad));
});

test('opening: only files of the project the app is in, and only known options', async () => {
  const { ask, opened } = await setup();
  await ask('os.openDocument', { path: 'notes.md', page: 2, line: -1, mode: 'admin', placement: 'popup' }, 'w1');
  assert.deepEqual(opened, [{ workspaceId: 'w1', path: '/Projects/Wells/notes.md', appId: undefined, page: 2, line: undefined, mode: 'read', placement: 'tab' }]);
  await assert.rejects(ask('os.openDocument', { path: '/Projects/Other/secret.md' }, 'w1'), code('not_found'));
  await assert.rejects(ask('os.openDocument', { path: 'Inbox' }, 'w1'), code('not_found'));
  await assert.rejects(ask('os.openDocument', { path: 'notes.md' }, 'gone'), code('unavailable'));
  await assert.rejects(ask('os.openDocument', { path: 'notes.md' }, null), code('unavailable'));
  await assert.rejects(ask('constructor', {}, 'w1'), code('unavailable'));
});

test('inserting text needs text and an open document', async () => {
  const { ask, sent, closeEditor } = await setup();
  await ask('os.insertText', { text: 'a quote' }, 'w1');
  assert.deepEqual(sent, ['a quote']);
  await assert.rejects(ask('os.insertText', { text: '' }, 'w1'), code('invalid_args'));
  closeEditor();
  await assert.rejects(ask('os.insertText', { text: 'x' }, 'w1'), code('unavailable'));
});

test('sources: clips and PDFs in the inbox, filed without replacing anything', async () => {
  const { fs, ask } = await setup();
  assert.deepEqual((await ask('os.sources', {}, 'w1')).map(({ kind, title, url, path }) => ({ kind, title, url, path })), [
    { kind: 'clip', title: 'A: page', url: 'https://example.org/a', path: 'Inbox/clip.md' },
    { kind: 'pdf', title: 'survey.pdf', url: '', path: 'Inbox/survey.pdf' },
  ]);
  const { path } = await ask('os.fileSource', { from: 'Inbox/survey.pdf', to: 'Sources/survey.pdf' }, 'w1');
  assert.notEqual(path, 'Sources/survey.pdf');
  assert.equal((await fs.readFile('/Projects/Wells/Sources/survey.pdf')).content, 'an older one');
  assert.equal((await fs.readFile(`/Projects/Wells/${path}`)).content, '%PDF');
  await assert.rejects(ask('os.fileSource', { from: 'Inbox/clip.md', to: '../../Other/clip.md' }, 'w1'));
  assert.ok(await fs.stat('/Projects/Wells/Inbox/clip.md'), 'still where it was');
});

test('agent context: a file or excerpt of this project, cut to a sane size', async () => {
  const { ask } = await setup();
  const item = await ask('os.agentContext', { item: { kind: 'excerpt', path: 'notes.md', text: 'x'.repeat(200_000), workspaceId: 'other' } }, 'w1');
  assert.equal(item.workspaceId, 'w1');
  assert.equal(item.text.length, 100_000);
  await assert.rejects(ask('os.agentContext', { item: { kind: 'grant', path: 'notes.md' } }, 'w1'), code('invalid_args'));
  await assert.rejects(ask('os.agentContext', { item: { kind: 'file', path: '/Projects/Other/secret.md' } }, 'w1'), code('not_found'));
});

test('front matter from another tool is ignored', () => {
  assert.deepEqual(clipFields('---\ntitle: plain words\nurl: "https://example.org"\n---\n'), { url: 'https://example.org' });
  assert.deepEqual(clipFields('no front matter'), {});
});
