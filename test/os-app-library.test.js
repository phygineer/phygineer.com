/* The life of installed apps: manifests, consent, interrupted changes, rollback, uninstall, commands. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createDefaultHandlers } from '../public/os/app-handlers.js';
import { schemaProblem } from '../public/os/app-commands.js';
import { createAppPlatform } from '../public/os/app-platform.js';
import { createDispatcher, createGrants } from '../public/os/dispatch.js';
import { createDocuments, createFileHandlerRegistry } from '../public/os/documents.js';
import { createDocStore } from '../public/os/doc-store.js';
import { createFs } from '../public/os/fs.js';
import { DESKTOP, KV } from '../public/os/keys.js';
import { buildPackageSandboxDocument, createPackageRegistry, parsePackageArchive, parsePackageFiles, requestedPermissions } from '../public/os/packages.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { registerWorkspaceTools } from '../public/os/workspace-tools.js';
import { packApp } from '../scripts/pack-app.mjs';

const ID = 'org.phygineer.checklist';
const SLUG = 'pkg-org-phygineer-checklist';
const fixture = async (version) => new Uint8Array(await readFile(new URL(`fixtures/packages/checklist-${version}.zip`, import.meta.url)));
const V1 = await fixture('1.0.0');
const V2 = await fixture('2.0.0');
const manifest = (extra) => ({ format: 'phygineer-package@1', id: 'org.example.demo', version: '1.0.0', title: 'Demo', entry: 'index.html', ...extra });
const pack = (extra, files = {}) => ({ 'manifest.json': JSON.stringify(manifest(extra)), 'index.html': '<p>hi</p>', ...files });

/** A desktop without a screen. `answer` plays the app: it runs when a command reaches its window. */
async function desktop({ store = createStore(createMemoryBackend()), answer = async () => ({}), ask = async () => false } = {}) {
  const fs = createFs(store);
  const docStore = createDocStore(fs, { store });
  const documents = createDocuments({ docStore });
  const fileHandlers = createFileHandlerRegistry();
  const grants = createGrants();
  const dispatcher = createDispatcher({ grants });
  const list = [{ id: 'w1', name: 'Home', roots: ['/Projects/Home'] }, { id: 'w2', name: 'Work', roots: ['/Projects/Work'] }];
  const workspaces = { get: (id) => list.find((item) => item.id === id) ?? null, list: () => list, getActive: () => list[0] };
  registerWorkspaceTools(dispatcher, { docStore, workspaces });
  const windows = new Map();
  const events = [];
  const platform = createAppPlatform({
    store, catalog: { apps: [], categories: [] }, documents, docStore, fileHandlers, grants, dispatcher, workspaces,
    suggestApp: (file) => (/\.txt$/.test(file.name) ? 'notes' : null),
    shell: {
      openApp(slug) {
        if (!windows.has(slug)) {
          const win = { appInstanceId: `win-${slug}`, callSim: (command, args) => answer(command, args, { documents, win }), opened: [],
            openFile: (record, options) => win.opened.push([record.path, options]),
            close: () => { documents.revoke(win.appInstanceId); windows.delete(slug); events.push('closed'); },
            requestClose: async () => { win.close(); return true; },
            reloadApp: () => { documents.revoke(win.appInstanceId); events.push('reloaded'); } };
          windows.set(slug, win);
        }
        return windows.get(slug);
      },
      getWindow: (slug) => windows.get(slug) ?? null, refreshCatalog() {}, trash: async (path) => events.push(`trash ${path}`), ask,
    },
  });
  await platform.load();
  await fs.writeFile('/Projects/Home/a.todo', '[x] milk\n[ ] bread\n', { createParents: true });
  await fs.writeFile('/Projects/Work/b.todo', '[ ] report\n', { createParents: true });
  return { store, fs, docStore, documents, fileHandlers, grants, dispatcher, platform, registry: platform.registry, windows, events };
}
const text = async (d, path) => (await d.fs.readFile(path)).content;
const code = (want) => (err) => err.code === want;

test('manifest: packages from before this version still parse, and both command spellings agree', async () => {
  const old = await parsePackageArchive(new Uint8Array(await readFile(new URL('fixtures/packages/csv-helper-v1.zip', import.meta.url))));
  assert.deepEqual(old.manifest.commands.map(({ id, name, title, effect }) => [id, name, title, effect]), [['open', 'open', 'Open a CSV document', 'read'], ['summarize', 'summarize', 'Summarize rows in a CSV document', 'read']]);
  assert.equal(old.manifest.commands[0].params, old.manifest.commands[0].inputSchema);
  const { manifest: now } = parsePackageFiles(pack({ permissions: ['documents.write'], commands: [{ id: 'a', title: 'A' }, { id: 'b', effect: 'read' }] }));
  assert.deepEqual(now.commands.map((command) => command.effect), ['write', 'read'], 'without an effect, an app that may write is taken to write');
  assert.deepEqual(requestedPermissions(parsePackageFiles(pack({ fileHandlers: [{ mime: 'text/csv', extensions: ['csv'] }] })).manifest), ['documents.read'], 'a handler needs to read, declared or not');
});

test('manifest: every mistake is reported at once, in words that name it', () => {
  const problems = (files) => { try { parsePackageFiles(files); } catch (err) { return err.problems; } return []; };
  const found = problems(pack({ version: '1', title: '', permissions: ['BAD!'], commands: [{ id: 'a', effect: 'delete' }], fileHandlers: [{ mime: 'csv', extensions: ['.csv'] }] }));
  assert.equal(found.length, 5);
  assert.match(found.join('\n'), /semantic version: 1\n.*title is required\n?.*\n?.*BAD!/s);
  assert.match(found.join('\n'), /"read" or "write"/);
  assert.deepEqual(problems(pack({ assets: ['a.js', 'b.js'] }, { 'c.js': '' })).length, 3);
});

test('sandbox document: scripts keep their order, and pictures and style files come along', () => {
  const parsed = parsePackageFiles({
    'manifest.json': JSON.stringify(manifest({ entry: 'app/index.html', assets: ['app/late.js', 'app/now.js', 'app/a.css', 'img/dot.png'] })),
    'app/index.html': '<head><script src="late.js" defer></script><script src="./now.js"></script><link rel="stylesheet" href="a.css"></head><img src=\'../img/dot.png\'><p>end</p>',
    'app/late.js': 'late()', 'app/now.js': 'now()', 'app/a.css': 'p{background:url(../img/dot.png)}', 'img/dot.png': new Uint8Array([137, 80, 0, 255]),
  });
  const page = JSON.parse(/frame\.srcdoc = (".*");/.exec(buildPackageSandboxDocument(parsed, {}))[1]);
  assert.ok(page.indexOf('now()') < page.indexOf('<p>end</p>') && page.indexOf('late()') > page.indexOf('<p>end</p>'), 'a deferred script runs after the page');
  assert.equal(page.split('data:image/png;base64,iVAA/w==').length, 3);
  assert.ok(page.includes(`src='data:image`), 'the quotes of the page stay');
});

test('install: shows what is asked, grants only what was approved, and ignores a shared storage name', async () => {
  const d = await desktop();
  const info = await d.registry.inspect(V1);
  assert.deepEqual([info.action, info.permissions.map((p) => p.id), info.handlers.map((h) => h.extension), info.commands.map((c) => c.id)], ['install', ['documents.read'], ['.todo'], ['count']]);
  await d.registry.install(info, { approvedPermissions: [] });
  assert.equal(d.registry.permissionState(ID, 'documents.read'), 'revoked', 'an unticked box is a no');
  await assert.rejects(d.registry.install(V2, { approvedPermissions: ['camera'] }), code('invalid_args'));
  const other = await d.registry.install(pack({ id: 'org-phygineer.checklist' }));
  assert.notEqual(other.storageSlug, SLUG, 'two ids never share saved data');
});

test('update: a new capability needs a fresh yes, and an earlier no stays a no', async () => {
  const d = await desktop();
  await d.registry.install(V1, { approvedPermissions: ['documents.read'] });
  const info = await d.registry.inspect(V2);
  assert.deepEqual(info.permissions.map((p) => [p.id, p.state, p.isNew]), [['documents.read', 'granted', false], ['documents.write', 'undecided', true]]);
  assert.deepEqual([info.dataVersionChange, info.handlers.filter((h) => h.isNew).map((h) => h.extension)], [{ from: 1, to: 2 }, ['.tasks']]);
  await d.registry.update(V2);
  assert.equal(d.registry.permissionState(ID, 'documents.write'), 'undecided');
  assert.equal((await d.registry.invokeCommand({ appId: ID, commandId: 'tidy', params: { path: '/Projects/Home/a.todo' }, workspaceId: 'w1' })).error.code, 'denied');
  assert.deepEqual(d.registry.listCommands({ workspaceId: 'w1' }).map((c) => [c.id, c.available]), [['count', true], ['tidy', false]]);
});

test('interrupted changes: the version and its data are as they were after a restart', async () => {
  const store = createStore(createMemoryBackend());
  const start = async () => { const registry = createPackageRegistry({ store }); return { registry, ...await registry.load() }; };
  let { registry } = await start();
  await registry.install(V1);
  await store.appSet(SLUG, 'recent', 'one.todo');
  for (const at of ['staged', 'snapshot', 'migrated']) {
    await assert.rejects(registry.update(V2, { simulateInterruptAt: at, migrateData: () => ({ recents: '[]' }) }), code('unavailable'));
    const next = await start();
    registry = next.registry;
    assert.deepEqual(next.recovered.map((r) => [r.action, r.activeVersion]), [['reverted_updating', '1.0.0']], at);
    assert.deepEqual([await store.appGet(SLUG, 'recent'), await store.appGet(SLUG, 'recents')], ['one.todo', null], `${at}: data`);
    assert.deepEqual(await store.keys(DESKTOP, 'pkg-bundle:'), [`pkg-bundle:${ID}:1.0.0`], `${at}: no leftovers`);
  }
  await registry.update(V2, { migrateData: () => ({ recents: '["one.todo"]' }) });
  await assert.rejects(registry.rollback(ID, { simulateInterruptAt: 'data' }), code('unavailable'));
  ({ registry } = await start());
  assert.equal(registry.get(ID).activeVersion, '2.0.0');
  assert.equal(await store.appGet(SLUG, 'recents'), '["one.todo"]', 'the newer data returned with the newer version');
  await assert.rejects(registry.uninstall(ID, { removeData: true, simulateInterruptAt: 'marked' }), code('unavailable'));
  const last = await start();
  assert.equal(last.recovered[0].action, 'completed_uninstall');
  assert.deepEqual([...await store.keys(DESKTOP, 'pkg'), ...await store.keys(KV)], []);
});

test('a failed update without a restart leaves the current version in use', async () => {
  const d = await desktop();
  await d.registry.install(V1);
  await d.store.appSet(SLUG, 'recent', 'one.todo');
  await assert.rejects(d.registry.update(V2, { migrateData: () => { throw new Error('no'); } }), /no/);
  assert.equal(d.registry.get(ID).activeVersion, '1.0.0');
  assert.equal(await d.store.appGet(SLUG, 'recent'), 'one.todo');
  assert.equal((await d.registry.update(V2)).activeVersion, '2.0.0', 'and the next try works');
});

test('two tabs: a starting tab leaves a running install alone, and a revoke reaches the other tab', async () => {
  const store = createStore(createMemoryBackend());
  const channels = [];
  const channel = () => { const c = { postMessage: (data) => { for (const other of channels) if (other !== c) for (const fn of other.fns) fn({ data }); }, fns: [], addEventListener: (_type, fn) => c.fns.push(fn) }; channels.push(c); return c; };
  const a = createPackageRegistry({ store, broadcast: channel() });
  const b = createPackageRegistry({ store, broadcast: channel() });
  await a.load();
  const [, { recovered }] = await Promise.all([a.install(V1, { approvedPermissions: ['documents.read'] }), b.load()]);
  assert.deepEqual(recovered, []);
  await b.load();
  const seen = [];
  b.subscribe((event) => seen.push([event.type, event.lost]));
  await a.setPermission(ID, 'documents.read', false);
  await b.load();
  assert.equal(b.permissionState(ID, 'documents.read'), 'revoked');
  assert.ok(seen.some(([type, lost]) => type === 'permissions' && lost.includes('documents.read')));
});

test('rollback: says what is missing before it changes anything', async () => {
  const d = await desktop();
  await d.registry.install(V1, { approvedPermissions: ['documents.read'] });
  await d.store.appSet(SLUG, 'recent', 'one.todo');
  await d.registry.update(V2, { approvedPermissions: ['documents.write'] });
  await d.store.appSet(SLUG, 'recent', '');
  const plan = await d.registry.planRollback(ID);
  assert.deepEqual([plan.missingFiles, plan.missingCapabilities, plan.data], [[], ['documents.read'], 'restored_snapshot']);

  const key = `pkg-bundle:${ID}:1.0.0`;
  const bundle = await d.store.get(DESKTOP, key);
  const { 'app.js': _gone, ...files } = bundle.files;
  await d.store.set(DESKTOP, key, { ...bundle, files });
  assert.deepEqual((await d.registry.planRollback(ID)).missingFiles, ['app.js']);
  await assert.rejects(d.registry.rollback(ID), (err) => err.missingFiles.includes('app.js'));
  assert.equal(d.registry.get(ID).activeVersion, '2.0.0');

  await d.store.set(DESKTOP, key, bundle);
  const done = await d.registry.rollback(ID);
  assert.deepEqual([done.activeVersion, done.dataMigration, done.missingCapabilities], ['1.0.0', 'restored_snapshot', ['documents.read']]);
  assert.deepEqual(done.grantedPermissions, [], 'the newer permission does not survive');
  assert.equal(await d.store.appGet(SLUG, 'recent'), 'one.todo');
  await assert.rejects(d.registry.planRollback(ID), code('conflict'));
});

test('rollback without a snapshot refuses to empty an app unless told to', async () => {
  const d = await desktop();
  await d.registry.install(V1);
  await d.registry.update(V2);
  await d.store.appSet(SLUG, 'recents', '["x"]');
  await d.store.delete(DESKTOP, `pkg-data-snapshot:${ID}:1.0.0`);
  await assert.rejects(d.registry.rollback(ID), code('conflict'));
  assert.equal(await d.store.appGet(SLUG, 'recents'), '["x"]');
  assert.equal((await d.registry.rollback(ID, { allowDataReset: true })).dataMigration, 'reset_incompatible');
});

test('uninstall: takes handlers, commands, grants, handles and default apps along; data is a choice', async () => {
  const d = await desktop({ answer: async (_command, [, context]) => ({ handle: context.document.handle }) });
  await d.registry.install(V1, { approvedPermissions: ['documents.read'] });
  await d.platform.defaults.set('.todo', SLUG);
  await d.store.appSet(SLUG, 'recent', 'one.todo');
  const answer = await d.registry.invokeCommand({ appId: SLUG, commandId: 'count', params: { path: '/Projects/Home/a.todo' }, workspaceId: 'w1' });
  assert.equal(answer.ok, true, answer.error?.message);
  const { handle } = answer.result;
  await d.documents.read(`win-${SLUG}`, handle);
  await d.registry.uninstall(ID);
  assert.deepEqual(d.grants.list({ callerId: ID, includeExpired: true }), []);
  assert.equal(d.dispatcher.getTool(`pkg.${ID}.count`), null);
  assert.equal(d.fileHandlers.list().some((h) => h.appId === SLUG), false);
  assert.equal(d.platform.defaults.resolve({ name: 'a.todo' }), null);
  assert.equal(d.windows.size, 0);
  await assert.rejects(d.documents.read(`win-${SLUG}`, handle), code('denied'));
  assert.equal((await d.registry.invokeCommand({ appId: ID, commandId: 'count', params: {}, workspaceId: 'w1' })).error.code, 'not_found');

  assert.equal((await d.registry.listKeptData())[0].slug, SLUG);
  assert.notEqual((await d.registry.install(pack({ id: 'org-phygineer.checklist' }))).storageSlug, SLUG, 'nobody else inherits kept data');
  assert.equal((await d.registry.inspect(V1)).keptData, true);
  await d.registry.install(V1);
  assert.equal(d.registry.permissionState(ID, 'documents.read'), 'undecided', 'a new install starts without permissions');
  assert.equal(await d.store.appGet(SLUG, 'recent'), 'one.todo');
  await d.registry.uninstall(ID, { removeData: true });
  assert.equal(await d.store.appGet(SLUG, 'recent'), null);
  assert.ok(d.events.includes(`trash /apps/${SLUG}`));
});

test('commands: read inside the project only, and with parameters that fit', async () => {
  const d = await desktop({ answer: async (command, [, { document }], { documents, win }) => `${command}: ${new TextDecoder().decode((await documents.read(win.appInstanceId, document.handle)).bytes).length}` });
  await d.registry.install(V1, { approvedPermissions: ['documents.read'] });
  const run = (params, workspaceId = 'w1') => d.registry.invokeCommand({ appId: ID, commandId: 'count', params, workspaceId });
  assert.deepEqual(await run({ path: '/Projects/Home/a.todo' }), { ok: true, result: 'count: 19' });
  assert.equal((await run({ path: '/Projects/Work/b.todo' })).error.code, 'denied', 'another project');
  assert.equal((await run({ path: '/Projects/Home/../Work/b.todo' })).error.code, 'invalid_args');
  assert.match((await run({})).error.message, /params\.path is required/);
  assert.match((await run({ path: '/x', extra: 1 })).error.message, /extra is not a parameter/);
  assert.equal((await run({ path: '/Projects/Home/a.todo' }, 'gone')).error.code, 'denied');
});

test('commands: a write waits for review, keeps a manual edit, and is never applied twice', async () => {
  const d = await desktop({ answer: async (_command, [{ path }]) => ({ changes: [{ path, content: '[ ] bread\n[x] milk\n' }] }) });
  await d.registry.install(V2, { approvedPermissions: ['documents.read', 'documents.write'] });
  const path = '/Projects/Home/a.todo';
  const propose = async () => (await d.registry.invokeCommand({ appId: ID, commandId: 'tidy', params: { path }, workspaceId: 'w1' })).result;
  const first = await propose();
  assert.equal(first.status, 'proposed');
  assert.equal(await text(d, path), '[x] milk\n[ ] bread\n', 'nothing is written yet');
  await d.fs.writeFile(path, 'mine');
  assert.equal((await d.platform.proposals.apply(first.proposalId)).status, 'conflict');
  assert.equal(await text(d, path), 'mine');

  const second = await propose();
  const answers = await Promise.allSettled([d.platform.proposals.apply(second.proposalId), d.platform.proposals.apply(second.proposalId)]);
  assert.deepEqual(answers.map((a) => a.value?.status ?? a.reason.code).sort(), ['applied', 'conflict']);

  const third = await propose();
  await d.registry.setPermission(ID, 'documents.write', false);
  assert.equal((await d.platform.proposals.apply(third.proposalId)).changes[0].status, 'failed', 'revoked during review');
});

test('commands: an app cannot propose a change outside the project', async () => {
  let path;
  const d = await desktop({ answer: async () => ({ changes: [{ path, content: 'x' }] }) });
  await d.registry.install(V2, { approvedPermissions: ['documents.read', 'documents.write'] });
  for (const [target, refusal] of [['/Projects/Work/b.todo', 'denied'], ['/Projects/Homework.todo', 'denied'], ['/Projects/Home/../Work/b.todo', 'invalid_args']]) {
    path = target;
    const answer = await d.registry.invokeCommand({ appId: ID, commandId: 'tidy', params: { path: '/Projects/Home/a.todo' }, workspaceId: 'w1' });
    assert.equal(answer.error?.code, refusal, target);
  }
  assert.deepEqual(d.platform.proposals.list(), []);
});

test('revoking: stops a running command, restarts the app and closes its documents at once', async () => {
  let started;
  const running = new Promise((resolve) => { started = resolve; });
  const d = await desktop({ answer: async (_c, [, { document }]) => { started(document.handle); return new Promise(() => {}); } });
  await d.registry.install(V1, { approvedPermissions: ['documents.read'] });
  const call = d.registry.invokeCommand({ appId: ID, commandId: 'count', params: { path: '/Projects/Home/a.todo' }, workspaceId: 'w1' });
  const handle = await running;
  await d.registry.setPermission(ID, 'documents.read', false);
  // The dispatcher stops the call because its grant is gone, and says so.
  assert.equal((await call).error.code, 'denied');
  assert.ok(d.events.includes('reloaded'));
  assert.deepEqual(d.grants.list({ callerId: ID }), []);
  await assert.rejects(d.documents.read(`win-${SLUG}`, handle), code('denied'));
});

test('documents: an installed app is asked for once, opens read-only without the right to write', async () => {
  const asked = [];
  const d = await desktop({ ask: async ({ capability }) => { asked.push(capability.id); return capability.id === 'documents.read'; } });
  const record = await d.registry.install(V2);
  const app = { packaged: true, packageId: ID, slug: record.storageSlug };
  const gate = d.platform.documentsFor(app);
  const opened = await gate.open('win', '/Projects/Home/a.todo', 'readwrite');
  assert.equal(opened.mode, 'read');
  await gate.open('win', '/Projects/Home/a.todo', 'read');
  await assert.rejects(gate.saveAs('win', 'x', { path: '/x.todo' }), code('denied'));
  await assert.rejects(gate.saveAs('win', 'x', { path: '/x.todo' }), code('denied'));
  assert.deepEqual(asked, ['documents.read', 'documents.write'], 'one question each, and a no is remembered');
  await d.registry.setPermission(ID, 'documents.read', false);
  await assert.rejects(gate.read('win', opened.handle), code('denied'));
  assert.equal(d.platform.documentsFor({ slug: 'notes' }), d.documents);
});

test('default apps: a choice wins, is saved, and ends with the app', async () => {
  const d = await desktop();
  await d.registry.install(V1);
  const { defaults } = d.platform;
  assert.equal(defaults.resolve({ name: 'a.todo' }), SLUG, 'the only app that can');
  assert.equal(defaults.resolve({ name: 'a.txt' }), 'notes');
  d.fileHandlers.register('x', [{ appId: 'other', title: 'Other', extensions: ['.todo'], mimeTypes: [] }]);
  await defaults.set('.todo', 'other');
  const again = createDefaultHandlers({ store: d.store, fileHandlers: d.fileHandlers });
  await again.load();
  assert.equal(again.resolve({ name: 'B.TODO' }), 'other');
  await assert.rejects(defaults.set('.todo', 'notes'), /cannot open/);
});

test('schema checks cover what command forms use', () => {
  const schema = { type: 'object', properties: { n: { type: 'integer', minimum: 1 }, k: { enum: ['a', 'b'] }, l: { type: 'array', items: { type: 'string' } } } };
  assert.equal(schemaProblem({ n: 1, k: 'a', l: ['x'] }, schema), '');
  for (const [value, words] of [[{ n: 1.5 }, 'integer'], [{ n: 0 }, 'at least 1'], [{ k: 'c' }, 'one of'], [{ l: [1] }, 'l[0]'], [[], 'object']]) assert.ok(schemaProblem(value, schema).includes(words), words);
});

test('the example packages match their folders', async () => {
  for (const version of ['1.0.0', '2.0.0']) assert.deepEqual((await packApp(new URL(`fixtures/packages/checklist-${version}/`, import.meta.url).pathname)).zip, Buffer.from(await fixture(version)));
});
