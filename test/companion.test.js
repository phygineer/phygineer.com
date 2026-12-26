/* The browser companion without a browser: where a clip goes, what old copies get, and what waits. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { cleanDesktop, resolveDestination } from '../extension/features/destination.js';
import { deliverable, enqueuePendingClip, filterPendingClips, normalizeClip, safeFileName } from '../extension/features/clip.js';
import { formatClipFiles, parseClipFile } from '../public/os/clips.js';
import { createCompanion, createTabProject, parseTabList } from '../public/os/companion.js';
import { describeExtension } from '../public/os/extension.js';
import { createDocStore } from '../public/os/doc-store.js';
import { createFs } from '../public/os/fs.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { createWorkspaces } from '../public/os/workspaces.js';

const ALPHA = { id: 'a', name: 'Alpha' }, BETA = { id: 'b', name: 'Beta' };
const desk = (tabId, workspaceId, projects = [ALPHA, BETA], desktopId = 'd1') => ({ tabId, desktopId, workspaceId, projects });

test('destination: one open project is taken, two are asked about', () => {
  const one = resolveDestination({ desktops: [desk(1, 'a')] });
  assert.deepEqual([one.selected, one.reason], ['project:d1:a', 'only-open']);
  const two = resolveDestination({ desktops: [desk(1, 'a'), desk(2, 'b')] });
  assert.deepEqual([two.selected, two.reason], [null, 'ambiguous']);
  assert.deepEqual(two.options.map((option) => [option.name, option.tabIds]), [['Alpha', [1]], ['Beta', [2]]]);
  // The same project in two tabs is one answer.
  assert.equal(resolveDestination({ desktops: [desk(1, 'a'), desk(2, 'a')] }).selected, 'project:d1:a');
});

test('destination: a choice is kept while it fits, and asked again when it does not', () => {
  const desktops = [desk(1, 'a'), desk(2, 'b')];
  assert.equal(resolveDestination({ desktops, remembered: { desktopId: 'd1', workspaceId: 'b' } }).selected, 'project:d1:b');
  const gone = resolveDestination({ desktops, remembered: { desktopId: 'd1', workspaceId: 'deleted' } });
  assert.deepEqual([gone.selected, gone.reason], [null, 'gone']);
  // Beta was chosen before. Now only Alpha is open: Beta may not be meant.
  const other = resolveDestination({ desktops: [desk(1, 'a')], remembered: { desktopId: 'd1', workspaceId: 'b', open: ['project:d1:b'] } });
  assert.deepEqual([other.selected, other.reason], [null, 'ambiguous']);
  // Unless it was chosen while Alpha was open.
  assert.equal(resolveDestination({ desktops: [desk(1, 'a')], remembered: { desktopId: 'd1', workspaceId: 'b', open: ['project:d1:a'] } }).selected, 'project:d1:b');
});

test('destination: with every desktop closed, known projects can be chosen', () => {
  assert.equal(resolveDestination({ known: { d1: [ALPHA] } }).reason, 'choose');
  assert.equal(resolveDestination({ known: { d1: [ALPHA] }, remembered: { desktopId: 'd1', workspaceId: 'a', open: ['project:d1:a'] } }).selected, 'project:d1:a');
  assert.equal(resolveDestination({}).reason, 'none');
  // An open desktop is right about its own projects, whatever was remembered.
  assert.deepEqual(resolveDestination({ desktops: [desk(1, 'a', [ALPHA])], known: { d1: [ALPHA, BETA] } }).options.map((option) => option.name), ['Alpha']);
  // A desktop too old to name projects is offered as a tab.
  assert.equal(resolveDestination({ desktops: [{ tabId: 7, desktopId: 'd1', projects: null, title: 'Phygineer' }] }).selected, 'tab:7');
});

test('destination: what a desktop says is cleaned', () => {
  const said = cleanDesktop({ desktopId: 'd1', workspaceId: 'zzz', projects: [{ id: 'a', name: 'A\n\u202eB' }, { id: 'a', name: 'again' }, { id: 5 }, null] });
  assert.deepEqual(said, { desktopId: 'd1', label: '', workspaceId: null, projects: [{ id: 'a', name: 'A B' }] });
});

const draft = { url: 'https://example.com/x', title: 'X', text: 'words', capturedAt: '2026-12-26T10:00:00.000Z' };
const entry = (id, extra = {}, more = {}) => ({ clip: normalizeClip({ ...draft, id, ...extra }), targetDesktopId: null, ...more });

test('negotiation: a desktop from before gets only clips it cannot put in the wrong place', () => {
  const queue = [
    entry('clip_plain000'),
    entry('clip_project0', { kind: 'page' }, { workspaceId: 'b', workspaceName: 'Beta' }),
    entry('clip_nowhere0', { kind: 'page' }, { needsDestination: true }),
    entry('clip_file0000', { kind: 'download', file: { name: 'a.pdf', mime: 'application/pdf', size: 5 } }),
  ];
  assert.deepEqual(filterPendingClips(queue, { desktopId: 'd1' }).map((clip) => clip.id), ['clip_plain000']);
  assert.equal(filterPendingClips(queue, { desktopId: 'd1', kinds: ['page', 'download'] }).length, 4);
  assert.equal(deliverable(queue[1]).workspaceId, 'b');
});

test('negotiation: each older extension keeps what it can do', () => {
  assert.equal(describeExtension(null).state, 'none');
  const source = readFileSync(new URL('./fixtures/extension-1.1.0/background.js', import.meta.url), 'utf8');
  const methods = ['hello', ...[...source.matchAll(/^ {2}'([a-z]+\.[a-z]+)':/gm)].map((match) => match[1])];
  const old = describeExtension({ version: '1.1.0', methods });
  assert.equal(old.state, 'old');
  assert.deepEqual(old.features.filter((feature) => feature.available).map((feature) => feature.id), ['browse', 'clip']);
  const now = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
  for (const method of methods) assert.ok(method === 'hello' || now.includes(`'${method}':`), `${method} is still there`);
});

test('extension: a full queue refuses instead of forgetting the oldest clip', () => {
  const queue = [entry('clip_00000001')];
  assert.throws(() => enqueuePendingClip(queue, entry('clip_00000002'), 1), { code: 'EFULL' });
  assert.equal(queue.length, 1);
});

test('extension: file names and tab sets are cleaned, and new access is optional', () => {
  assert.equal(safeFileName('C:\\Users\\me\\..\\a:b?.pdf'), 'a b .pdf');
  assert.equal(safeFileName('/home/me/.htaccess'), 'htaccess');
  assert.equal(safeFileName('../..'), 'file');
  const clip = normalizeClip({ ...draft, kind: 'tabs', tabs: [{ url: 'https://a.com/', title: 'A' }, { url: 'javascript:1' }, { url: 'https://me:pw@b.com/' }, { url: 'chrome://settings' }] });
  assert.deepEqual(clip.tabs, [{ title: 'A', url: 'https://a.com/' }]);
  assert.throws(() => normalizeClip({ ...draft, kind: 'download', file: { name: 'x', size: 13 * 1024 * 1024 } }), /12 MB/);
  assert.deepEqual(JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8')).optional_permissions, ['downloads', 'tabs']);
});

/** One browser: shared storage, one extension queue, and any number of desktop tabs. */
async function browser({ version = '1.2.0', methods = ['hello', 'web.fetch', 'clip.list', 'clip.ack', 'desktop.register', 'desktop.projects', 'clip.file', 'tabs.restore'] } = {}) {
  const store = createStore(createMemoryBackend());
  const fs = createFs(store);
  const docStore = createDocStore(fs);
  const seen = new Map();
  const storage = { getItem: (key) => seen.get(key) ?? null, setItem: (key, value) => seen.set(key, value) };
  const state = { queue: [], files: {}, desktops: {}, listeners: [], events: [] };
  const channels = new Set();
  async function tab(name) {
    const channel = { listeners: [], addEventListener: (_type, fn) => channel.listeners.push(fn), postMessage: () => { for (const other of channels) if (other !== channel) for (const fn of other.listeners) fn({}); } };
    channels.add(channel);
    const workspaces = await createWorkspaces({ store, broadcast: channel });
    const extension = {
      info: async () => ({ version, methods }),
      on: (_event, fn) => { state.listeners.push(fn); return () => {}; },
      async call(method, params) {
        if (method === 'clip.list') return { clips: filterPendingClips(state.queue, params) };
        if (method === 'clip.ack') { state.queue = state.queue.filter((item) => !params.ids.includes(item.clip.id)); return { ok: true }; }
        if (method === 'desktop.projects') { state.desktops[name] = params; return { ok: true }; }
        if (method === 'clip.file') return { base64: state.files[params.id] };
        return { ok: true };
      },
    };
    const companion = createCompanion({ docStore, workspaces, desktopId: 'd1', extension, storage, onEvent: (event) => state.events.push(event) });
    return { workspaces, companion };
  }
  const paths = async (folder) => (await fs.list(folder).catch(() => [])).map((item) => item.path);
  return { state, tab, docStore, paths };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

async function twoTabs(options) {
  const all = await browser(options);
  const first = await all.tab('first');
  const alpha = await first.workspaces.create({ name: 'Alpha', roots: ['/Projects/Alpha'] });
  const second = await all.tab('second');
  const beta = await second.workspaces.create({ name: 'Beta', roots: ['/Projects/Beta'] });
  await second.workspaces.setActive(beta.id);
  await settle();
  return { ...all, first, second, alpha, beta };
}

test('routing: two tabs announce their own project, and a clip goes where it was sent', async () => {
  const { state, first, second, alpha, beta, paths } = await twoTabs();
  assert.equal(first.workspaces.getActive().id, beta.id, 'the shared record follows the other tab');
  await first.companion.start();
  await second.companion.start();
  assert.deepEqual([state.desktops.first.workspaceId, state.desktops.second.workspaceId], [alpha.id, beta.id]);

  state.queue = [entry('clip_toalpha0', { kind: 'page' }, { workspaceId: alpha.id }), entry('clip_tobeta00', { kind: 'link', source: { url: 'https://example.com/list', title: 'List' } }, { workspaceId: beta.id })];
  await Promise.all([first.companion.inbox.syncPending(), second.companion.inbox.syncPending()]);
  assert.equal((await paths('/Projects/Alpha/Inbox')).length, 1);
  assert.equal((await paths('/Projects/Beta/Inbox')).length, 1);
  assert.equal(state.queue.length, 0);
  assert.deepEqual((await first.companion.inbox.list({ workspaceId: beta.id })).map(({ path, ...clip }) => clip), [{
    id: 'clip_tobeta00', title: 'X', url: 'https://example.com/x', capturedAt: draft.capturedAt, workspaceId: beta.id, kind: 'link', content: 'words',
    source: { url: 'https://example.com/list', title: 'List' }, file: null,
  }]);
});

test('routing: a clip from an old extension goes to the project of the tab that gets it', async () => {
  const { state, first, alpha, paths } = await twoTabs({ version: '1.1.0', methods: ['hello', 'web.fetch', 'clip.list', 'clip.ack', 'desktop.register'] });
  await first.companion.start();
  assert.deepEqual(state.desktops, {});
  const { clip } = entry('clip_fromold0');
  for (const listener of state.listeners) listener({ v: 1, clip, targetDesktopId: 'd1' });
  await settle();
  assert.equal((await paths(`${alpha.roots[0]}/Inbox`)).length, 1);
  assert.equal((await paths('/Projects/Beta/Inbox')).length, 0);
});

test('routing: a clip for a deleted project waits, is not acknowledged, and goes where the person says', async () => {
  const { state, first, second, alpha, beta, paths } = await twoTabs();
  await first.companion.start();
  await second.workspaces.remove(beta.id);
  await settle();
  state.queue = [entry('clip_togone00', { kind: 'page' }, { workspaceId: beta.id, workspaceName: 'Beta' }), entry('clip_nowhere0', { kind: 'page' }, { needsDestination: true }), entry('clip_fine0000', { kind: 'page' }, { workspaceId: alpha.id })];
  const result = await first.companion.inbox.syncPending();
  assert.deepEqual([result.imported.length, result.waiting.map((item) => item.reason)], [1, ['gone', 'choose']]);
  assert.deepEqual(state.queue.map((item) => item.clip.id), ['clip_togone00', 'clip_nowhere0']);
  assert.match(state.events.find((event) => event.reason === 'gone').text, /not there any more/);

  await first.companion.inbox.resolve('clip_togone00', alpha.id);
  await first.companion.inbox.discard('clip_nowhere0');
  assert.equal(state.queue.length, 0);
  assert.equal(first.companion.inbox.waiting().length, 0);
  assert.equal((await paths('/Projects/Alpha/Inbox')).length, 2);
});

test('import: a bad clip does not stop the others, and files and tab sets are stored', async () => {
  const { state, first, alpha, docStore } = await twoTabs();
  const file = entry('clip_file0000', { kind: 'download', title: 'plan.pdf', file: { name: 'plan.pdf', mime: 'application/pdf', size: 5 } }, { workspaceId: alpha.id });
  state.queue = [
    { clip: { ...entry('clip_bad00000').clip, kind: 'page', url: 'ftp://example.com' }, workspaceId: alpha.id },
    file,
    entry('clip_tabs0000', { kind: 'tabs', title: 'Reading', tabs: [{ url: 'https://a.com/', title: 'A' }] }, { workspaceId: alpha.id }),
  ];
  await first.companion.start();
  assert.deepEqual(first.companion.inbox.waiting().map((item) => [item.id, item.reason]), [['clip_bad00000', 'error'], ['clip_file0000', 'error']], 'the file is not there yet');
  assert.deepEqual((await first.companion.inbox.listTabSets({ workspaceId: alpha.id })).map(({ title, tabs }) => [title, tabs]), [['Reading', [{ title: 'A', url: 'https://a.com/' }]]]);
  state.files.clip_file0000 = btoa('%PDF-');
  await first.companion.inbox.syncPending();
  assert.deepEqual(first.companion.inbox.waiting().map((item) => item.id), ['clip_bad00000']);
  const [saved] = await first.companion.inbox.list({ workspaceId: alpha.id });
  assert.deepEqual([saved.kind, saved.file], ['download', '2026-12-26-lip_file0000-plan.pdf']);
  assert.equal(new TextDecoder().decode((await docStore.read(`/Projects/Alpha/Inbox/${saved.file}`)).bytes), '%PDF-');
});

test('fallback: clips and tab sets can be added without the extension', async () => {
  const { first, beta } = await twoTabs({ version: null, methods: [] });
  await first.companion.inbox.add({ kind: 'link', url: 'https://example.com/a', title: 'By hand', text: '' }, beta.id);
  await first.companion.inbox.add({ kind: 'tabs', title: 'Set', tabs: parseTabList('- Docs https://docs.example.com/\nnothing\nhttps://b.com/') }, beta.id);
  assert.equal((await first.companion.inbox.list({ workspaceId: beta.id }))[0].title, 'By hand');
  assert.deepEqual((await first.companion.inbox.listTabSets({ workspaceId: beta.id }))[0].tabs, [{ title: 'Docs', url: 'https://docs.example.com/' }, { title: 'https://b.com/', url: 'https://b.com/' }]);
  await assert.rejects(first.companion.inbox.add({ kind: 'page', url: 'javascript:alert(1)' }, beta.id));
});

test('tab project: follows this tab only', async () => {
  const { first, second, alpha } = await twoTabs();
  const project = createTabProject(first.workspaces);
  await first.workspaces.setActive(alpha.id);
  await second.workspaces.update(alpha.id, { name: 'Alpha 2' });
  await settle();
  assert.equal(project.get().name, 'Alpha 2');
});

test('markdown: page text cannot make links or tags, and reads back as it was', () => {
  const text = '\\[a\\](https://evil.example) & <b>\n&lt;i&gt; [x](y)';
  const { markdown } = formatClipFiles({ ...draft, v: 1, id: 'clip_escape00', text }, '/p', { workspaceId: 'w' });
  assert.doesNotMatch(markdown, /(^|[^\\])(\\\\)*\]\(https:\/\/evil/m);
  assert.equal(markdown.includes('<b>'), false);
  assert.equal(parseClipFile(markdown).content, text);
  assert.equal(parseClipFile('# Just a note'), null);
});
