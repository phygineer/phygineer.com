import { createDispatcher } from '../public/os/dispatch.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { exportBackup, importBackup } from '../public/os/backup.js';
import { DESKTOP } from '../public/os/keys.js';
import {
  PACKAGE_ARCHIVE_MAX,
  PACKAGE_BUNDLE_PREFIX,
  PACKAGE_EXPANDED_MAX,
  PACKAGE_FILES_MAX,
  PACKAGE_KEY_PREFIX,
  PackageError,
  buildPackageSandboxDocument,
  compareSemver,
  createPackageRegistry,
  normalizePackagePath,
  parsePackageArchive,
  parsePackageFiles,
  parseSemver,
  verifyCapabilities,
} from '../public/os/packages.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { USER_APP_CSP, USER_APP_SANDBOX, createUserApps } from '../public/os/user-apps.js';

const FIXTURE_ZIP = path.resolve(import.meta.dirname, 'fixtures/packages/csv-helper-v1.zip');

async function loadCsvFixtureZip() {
  return new Uint8Array(await readFile(FIXTURE_ZIP));
}

async function loadCsvFixtureFiles() {
  const zipBytes = await loadCsvFixtureZip();
  return unzipSync(zipBytes);
}

function makeZip(fileMap, opts) {
  const encoded = {};
  for (const [k, v] of Object.entries(fileMap)) {
    encoded[k] = typeof v === 'string' ? strToU8(v) : v;
  }
  return zipSync(encoded, opts);
}

function makeManifest(overrides = {}) {
  return {
    format: 'phygineer-package@1',
    id: 'org.example.demo',
    version: '1.0.0',
    title: 'Demo App',
    entry: 'index.html',
    assets: [],
    fileHandlers: [],
    commands: [],
    permissions: [],
    ...overrides,
  };
}

function createFixtureDocuments() {
  const handlers = new Map(); // appId -> handler[]
  const handles = new Map(); // handleId -> { appId, path, mode }
  let seq = 0;
  return {
    handlers,
    handles,
    registerFileHandler(spec) {
      const list = handlers.get(spec.appId) ?? [];
      list.push(spec);
      handlers.set(spec.appId, list);
    },
    unregisterFileHandlers(appId) {
      handlers.delete(appId);
    },
    issueHandle(appId, filePath, mode = 'read') {
      const id = `doc-${++seq}`;
      handles.set(id, { id, appId, path: filePath, mode });
      return id;
    },
    resolveHandle(id, callerAppId) {
      const h = handles.get(id);
      if (!h || h.appId !== callerAppId) return null;
      return h;
    },
  };
}

function createFixtureDispatch() {
  const tools = new Map();
  return {
    tools,
    registerTool(name, def) {
      tools.set(name, def);
    },
    unregisterTool(name) {
      tools.delete(name);
    },
  };
}

const newCatalog = () => ({ categories: [{ slug: 'tools' }], apps: [{ slug: 'notes', title: 'Notes' }] });

test('semver parsing and comparison follow SemVer 2.0.0', () => {
  assert.equal(parseSemver('1.2.3-alpha.1+build.5').major, 1);
  assert.ok(compareSemver('1.0.0', '1.0.1') < 0);
  assert.ok(compareSemver('1.0.0-alpha', '1.0.0') < 0);
  assert.ok(compareSemver('1.0.0-alpha.1', '1.0.0-alpha.beta') < 0);
  assert.ok(compareSemver('2.0.0', '1.9.9') > 0);
  assert.throws(() => parseSemver('1.2'), (err) => err instanceof PackageError && err.code === 'invalid_args');
});

test('unsafe package paths are rejected', () => {
  for (const bad of ['../secret.js', 'a/../b.js', '/etc/passwd', 'a\\b.js', 'C:foo.js', './index.html', 'a//b.js', 'bad\0.js', '']) {
    assert.throws(() => normalizePackagePath(bad), (err) => err instanceof PackageError && err.code === 'invalid_args', bad);
  }
  assert.equal(normalizePackagePath('assets/app.js'), 'assets/app.js');
});

test('offline ZIP archive fixture parses with built-in reader and with fflate unzipSync', async () => {
  const files = await loadCsvFixtureFiles();
  const zipBytes = makeZip(files);

  const parsedBuiltIn = await parsePackageArchive(zipBytes);
  assert.equal(parsedBuiltIn.manifest.id, 'org.phygineer.csv-helper');
  assert.equal(parsedBuiltIn.manifest.version, '1.0.0');
  assert.deepEqual(parsedBuiltIn.manifest.fileHandlers[0].extensions, ['.csv', '.tsv']);

  const parsedFflate = await parsePackageArchive(zipBytes, { unzip: unzipSync });
  assert.equal(parsedFflate.manifest.id, parsedBuiltIn.manifest.id);
  assert.equal(parsedFflate.files['app.js'].encoding, 'utf8');
});

test('oversized archive, oversized expansion (zip bomb), and too many files are rejected with too_large', async () => {
  const tooBigArchive = new Uint8Array(PACKAGE_ARCHIVE_MAX + 1);
  await assert.rejects(
    parsePackageArchive(tooBigArchive),
    (err) => err instanceof PackageError && err.code === 'too_large',
  );

  // Highly compressible payload (> 25 MiB expanded, < 100 KiB compressed) -> zip bomb test.
  const bombBytes = makeZip({
    'manifest.json': JSON.stringify(makeManifest({ assets: ['big.txt'] })),
    'index.html': '<p>hi</p>',
    'big.txt': new Uint8Array(PACKAGE_EXPANDED_MAX + 1024),
  });
  assert.ok(bombBytes.byteLength < PACKAGE_ARCHIVE_MAX, 'compressed bomb fits under archive limit');
  await assert.rejects(
    parsePackageArchive(bombBytes),
    (err) => err instanceof PackageError && err.code === 'too_large',
  );

  // Too many files (> 200).
  const many = {
    'manifest.json': JSON.stringify(makeManifest({ assets: Array.from({ length: PACKAGE_FILES_MAX }, (_, i) => `f${i}.txt`) })),
    'index.html': '<p>hi</p>',
  };
  for (let i = 0; i < PACKAGE_FILES_MAX; i++) many[`f${i}.txt`] = 'x';
  assert.throws(() => parsePackageFiles(many), (err) => err instanceof PackageError && err.code === 'too_large');
});

test('undeclared files, missing assets, and iframe tags are rejected', () => {
  assert.throws(
    () =>
      parsePackageFiles({
        'manifest.json': JSON.stringify(makeManifest()),
        'index.html': '<p>ok</p>',
        'extra.js': 'alert(1)',
      }),
    (err) => err instanceof PackageError && err.code === 'invalid_args',
  );
  assert.throws(
    () =>
      parsePackageFiles({
        'manifest.json': JSON.stringify(makeManifest({ assets: ['missing.js'] })),
        'index.html': '<p>ok</p>',
      }),
    (err) => err instanceof PackageError && err.code === 'invalid_args',
  );
  assert.throws(
    () =>
      parsePackageFiles({
        'manifest.json': JSON.stringify(makeManifest()),
        'index.html': '<iframe src="https://evil.test"></iframe>',
      }),
    (err) => err instanceof PackageError && err.code === 'invalid_args',
  );
});

test('package runs in opaque-origin sandbox with CSP and inlined assets', async () => {
  const files = await loadCsvFixtureFiles();
  const parsed = parsePackageFiles(files);
  const doc = buildPackageSandboxDocument(parsed, { phyJs: '// phy', appearanceJs: '', appCss: '' });
  assert.ok(doc.includes(USER_APP_CSP));
  assert.ok(doc.includes(USER_APP_SANDBOX));
  assert.ok(!doc.includes('allow-same-origin'));
  assert.ok(doc.includes("window.__CSV_HELPER_VERSION__ = '1.0.0'"));
  assert.ok(doc.includes('\\u003cstyle>body { font-family: sans-serif; color: #111; }\\n\\u003c/style>'));
});

test('install, update, rollback preserve document access and defined app-data migration', async () => {
  const store = createStore(createMemoryBackend());
  const catalog = newCatalog();
  const documents = createFixtureDocuments();
  const dispatch = createDispatcher();
  const registry = createPackageRegistry({
    store,
    catalog,
    documents,
    dispatch,
    now: () => '2026-12-26T00:00:00.000Z',
  });
  await registry.load();

  const v1Files = await loadCsvFixtureFiles();
  const v1 = await registry.install(makeZip(v1Files));
  assert.equal(v1.activeVersion, '1.0.0');
  assert.equal(documents.handlers.get('org.phygineer.csv-helper').length, 1);
  assert.ok(dispatch.getTool('pkg.org.phygineer.csv-helper.summarize'));

  // Simulate app data and host-issued document handle bound to the package.
  await store.appSet(v1.storageSlug, 'prefs', '{"delimiter":","}');
  const docHandle = documents.issueHandle('org.phygineer.csv-helper', '/workspace/data.csv', 'read');

  // Update 1.0.0 -> 1.1.0 with same dataVersion (1): app data preserved across update & rollback.
  const baseManifest = JSON.parse(strFromU8(v1Files['manifest.json']));
  const v11Manifest = { ...baseManifest, version: '1.1.0', title: 'CSV Helper 1.1' };
  const v11 = await registry.update({ ...v1Files, 'manifest.json': JSON.stringify(v11Manifest) });
  assert.equal(v11.activeVersion, '1.1.0');
  await store.appSet(v1.storageSlug, 'recent', '/workspace/data.csv');

  const rb1 = await registry.rollback('org.phygineer.csv-helper');
  assert.equal(rb1.activeVersion, '1.0.0');
  assert.equal(rb1.dataMigration, 'preserved');
  assert.equal(await store.appGet(v1.storageSlug, 'recent'), '/workspace/data.csv');
  assert.ok(documents.resolveHandle(docHandle, 'org.phygineer.csv-helper'), 'document handle survives rollback');

  // Update 1.0.0 -> 2.0.0 with dataVersion bump (1 -> 2): snapshot taken and restored on rollback.
  const v2Manifest = {
    ...baseManifest,
    version: '2.0.0',
    dataVersion: 2,
    commands: [{ name: 'open', description: 'Open', inputSchema: { type: 'object', properties: {} } }],
  };
  await registry.update(
    { ...v1Files, 'manifest.json': JSON.stringify(v2Manifest) },
    { migrateData: (entries) => ({ ...entries, schema: 'v2' }) },
  );
  assert.equal(await store.appGet(v1.storageSlug, 'schema'), 'v2');
  assert.ok(!dispatch.getTool('pkg.org.phygineer.csv-helper.summarize'), 'removed v2 command unregistered');

  const rb2 = await registry.rollback('org.phygineer.csv-helper');
  assert.equal(rb2.activeVersion, '1.0.0');
  assert.equal(rb2.dataMigration, 'restored_snapshot');
  assert.equal(await store.appGet(v1.storageSlug, 'schema'), null);
  assert.equal(await store.appGet(v1.storageSlug, 'prefs'), '{"delimiter":","}');
  assert.ok(dispatch.getTool('pkg.org.phygineer.csv-helper.summarize'), 'v1 command restored on rollback');
  assert.ok(documents.resolveHandle(docHandle, 'org.phygineer.csv-helper'));
});

test('interrupted install and interrupted update recover safely on load()', async () => {
  const store = createStore(createMemoryBackend());
  const catalog = newCatalog();
  const registry1 = createPackageRegistry({ store, catalog });
  await registry1.load();

  // Interrupt a fresh install during staging.
  await assert.rejects(
    registry1.install(
      { 'manifest.json': JSON.stringify(makeManifest()), 'index.html': '<p>v1</p>' },
      { simulateInterruptAt: 'staged' },
    ),
    (err) => err instanceof PackageError && err.code === 'unavailable',
  );
  assert.equal(registry1.has('org.example.demo'), false);

  // Restart / load() cleans up the orphaned staged install.
  const registry2 = createPackageRegistry({ store, catalog: newCatalog() });
  const rec1 = await registry2.load();
  assert.equal(rec1.recovered.length, 1);
  assert.equal(rec1.recovered[0].action, 'aborted_install');
  assert.equal(await store.get(DESKTOP, `${PACKAGE_KEY_PREFIX}org.example.demo`), undefined);
  assert.equal(await store.get(DESKTOP, `${PACKAGE_BUNDLE_PREFIX}org.example.demo:1.0.0`), undefined);

  // Now install v1.0.0 cleanly, then interrupt an update to v1.1.0.
  await registry2.install({ 'manifest.json': JSON.stringify(makeManifest()), 'index.html': '<p>v1</p>' });
  await assert.rejects(
    registry2.update(
      { 'manifest.json': JSON.stringify(makeManifest({ version: '1.1.0' })), 'index.html': '<p>v1.1</p>' },
      { simulateInterruptAt: 'staged' },
    ),
    (err) => err instanceof PackageError && err.code === 'unavailable',
  );

  const registry3 = createPackageRegistry({ store, catalog: newCatalog() });
  const rec2 = await registry3.load();
  assert.equal(rec2.recovered.length, 1);
  assert.equal(rec2.recovered[0].action, 'reverted_updating');
  assert.equal(registry3.get('org.example.demo').activeVersion, '1.0.0');
  assert.equal(await store.get(DESKTOP, `${PACKAGE_BUNDLE_PREFIX}org.example.demo:1.1.0`), undefined);
});

test('requested permissions grant nothing by themselves and are verified against current grants', async () => {
  const store = createStore(createMemoryBackend());
  const dispatch = createFixtureDispatch();
  const nowMs = () => 1_000_000;
  let currentGrants = [];

  const registry = createPackageRegistry({
    store,
    catalog: newCatalog(),
    dispatch,
    getGrants: () => currentGrants,
    nowMs,
  });
  await registry.load();

  await registry.install({
    'manifest.json': JSON.stringify(
      makeManifest({
        permissions: ['documents.read'],
        commands: [{ name: 'read_doc', description: 'Read doc', inputSchema: { type: 'object', properties: {} } }],
      }),
    ),
    'index.html': '<p>ok</p>',
  });

  const tool = dispatch.tools.get('pkg.org.example.demo.read_doc');

  // 1. Manifest requested 'documents.read', but neither user approval nor grant exists -> denied.
  assert.equal(registry.verifyCapabilities('org.example.demo').allowed, false);
  await assert.rejects(
    tool.run({ path: '/proj/a.md' }, {}),
    (err) => err instanceof PackageError && err.code === 'denied',
  );

  // 2. User approves 'documents.read', but host grant is expired -> denied.
  await registry.grantPermissions('org.example.demo', ['documents.read']);
  currentGrants = [{ callerId: 'org.example.demo', workspaceId: 'ws-1', root: '/proj', access: 'read', expiresAt: 999_000 }];
  await assert.rejects(
    tool.run({ path: '/proj/a.md' }, {}),
    (err) => err instanceof PackageError && err.code === 'denied',
  );

  // 3. Active grant for '/proj', but path is outside root -> denied.
  currentGrants = [{ callerId: 'org.example.demo', workspaceId: 'ws-1', root: '/proj', access: 'read', expiresAt: 2_000_000 }];
  await assert.rejects(
    tool.run({ path: '/other/a.md' }, {}),
    (err) => err instanceof PackageError && err.code === 'denied',
  );

  // 4. Active grant covering '/proj/a.md' -> allowed.
  const res = await tool.run({ path: '/proj/a.md' }, {});
  assert.equal(res.ok, true);

  // 5. verifyCapabilities standalone check.
  assert.equal(
    verifyCapabilities({
      packageId: 'org.example.demo',
      manifestPermissions: ['documents.read'],
      approvedPermissions: [],
      grants: currentGrants,
      now: nowMs,
    }).allowed,
    false,
  );
});

test('old single-file phygineer-app@1 apps coexist with packaged apps and survive backup/restore', async () => {
  const store = createStore(createMemoryBackend());
  const catalog = newCatalog();
  const userApps = createUserApps({ store, catalog });
  const pkgRegistry = createPackageRegistry({ store, catalog });

  await userApps.load();
  await pkgRegistry.load();

  await userApps.create({ title: 'Legacy Note', html: '<p>single file</p>' });
  await pkgRegistry.install({
    'manifest.json': JSON.stringify(makeManifest({ id: 'org.example.pkg', title: 'Packaged App' })),
    'index.html': '<p>packaged</p>',
  });

  // Reloading userApps must not remove packaged apps, and vice versa.
  await userApps.load();
  assert.ok(catalog.apps.some((a) => a.slug === 'my-legacy-note' && a.userMade));
  assert.ok(catalog.apps.some((a) => a.slug === 'pkg-org-example-pkg' && a.packaged));

  // Backup and restore into a fresh store preserves both.
  const backup = await exportBackup(store);
  const freshStore = createStore(createMemoryBackend());
  await importBackup(freshStore, backup, { confirmed: true });

  const freshCatalog = newCatalog();
  const freshUserApps = createUserApps({ store: freshStore, catalog: freshCatalog });
  const freshPkg = createPackageRegistry({ store: freshStore, catalog: freshCatalog });
  await freshUserApps.load();
  await freshPkg.load();

  assert.equal(freshUserApps.get('my-legacy-note').html, '<p>single file</p>');
  assert.equal(freshPkg.get('org.example.pkg').activeVersion, '1.0.0');
});
