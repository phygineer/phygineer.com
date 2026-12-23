import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportBackup, importBackup } from '../public/os/backup.js';
import { buildConfirmationPrompt, getToolByName } from '../public/os/agent-tools.js';
import { DESKTOP } from '../public/os/keys.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import {
  USER_APP_HTML_MAX,
  applySourceEdits,
  buildAppPage,
  buildSandboxDocument,
  createKitLoader,
  createUserAppSlug,
  createUserApps,
  isUserAppSlug,
  normalizeLogEntry,
  normalizeUserApp,
  parseUserAppFile,
  serializeUserApp,
} from '../public/os/user-apps.js';
import { parseExperiment } from '../src/catalog.js';
import { createApp } from '../src/app.js';

const newCatalog = () => ({ categories: [{ slug: 'tools' }], apps: [{ slug: 'notes', title: 'Notes' }] });
const setup = async (store = createStore(createMemoryBackend())) => {
  const catalog = newCatalog();
  const apps = createUserApps({ store, catalog, now: () => '2026-12-23T00:00:00.000Z' });
  await apps.load();
  return { store, catalog, apps };
};

test('made apps join the live catalog and survive a restart', async () => {
  const { store, catalog, apps } = await setup();
  const held = catalog.apps;
  const made = await apps.create({ title: ' Habit\nTracker ', html: '<p>hi' });
  assert.equal(made.slug, 'my-habit-tracker');
  assert.equal(made.title, 'Habit Tracker');
  assert.equal((await apps.create({ title: 'Habit tracker', html: 'x' })).slug, 'my-habit-tracker-2');
  assert.equal(held.length, 3, 'views keep their reference to the array');
  assert.equal(held[1].userMade, true);
  assert.equal(catalog.categories.at(-1).slug, 'made-by-you');

  const second = await setup(store);
  assert.equal(second.apps.get(made.slug).html, '<p>hi');
  await second.apps.remove(made.slug);
  await second.apps.remove('my-habit-tracker-2');
  assert.deepEqual(second.catalog, newCatalog());
});

test('a damaged or misnamed record is skipped', async () => {
  const store = createStore(createMemoryBackend());
  await store.set(DESKTOP, 'app:my-bad', { title: 'Bad' });
  await store.set(DESKTOP, 'app:notes', { title: 'Fake Notes', html: 'x' });
  const { catalog } = await setup(store);
  assert.deepEqual(catalog, newCatalog());
});

test('backups carry made apps', async () => {
  const { store, apps } = await setup();
  await apps.create({ title: 'Kept', html: 'source' });
  const target = createStore(createMemoryBackend());
  await importBackup(target, await exportBackup(store), { confirmed: true });
  assert.equal((await setup(target)).apps.get('my-kept').html, 'source');
});

test('app details are validated', () => {
  assert.throws(() => normalizeUserApp({ title: ' ', html: 'x' }), /title is required/);
  assert.throws(() => normalizeUserApp({ title: 'x'.repeat(61), html: 'x' }), /at most 60/);
  assert.throws(() => normalizeUserApp({ title: 'x' }), /html is required/);
  assert.throws(() => normalizeUserApp({ title: 'x', html: 'x'.repeat(USER_APP_HTML_MAX + 1) }), /at most 512 KB/);
  assert.throws(() => normalizeUserApp({ title: 'x', html: '<IFRAME srcdoc=x>' }), /cannot contain frames/);
  assert.equal(normalizeUserApp({ title: 'x', html: 'x', icon: '<svg>' }).icon, 'sparkles');
  assert.equal(createUserAppSlug('Été & Café!'), 'my-ete-cafe');
  assert.equal(createUserAppSlug('日本'), 'my-app');
  assert.equal(isUserAppSlug('my-'), false);
  assert.equal(isUserAppSlug('notes'), false);
});

test('built-in apps cannot use the made-app prefix', () => {
  const raw = { format: 'phygineer-experiment@1', category: 'tools', name: 'x', title: 'x' };
  assert.throws(() => parseExperiment(raw, 'my-app', new Set(['tools'])), /cannot start with "my-"/);
});

test('edits are exact, unique and all-or-nothing', async () => {
  assert.equal(applySourceEdits('a b', [{ old_text: 'a', new_text: '$&c' }, { old_text: 'c b', new_text: 'd' }]), '$&d');
  assert.throws(() => applySourceEdits('aa', [{ old_text: 'a', new_text: 'b' }]), /more than once/);
  const { apps } = await setup();
  await apps.create({ title: 'E', html: 'one two' });
  await assert.rejects(
    apps.update('my-e', { edits: [{ old_text: 'one', new_text: '1' }, { old_text: 'nine', new_text: '9' }] }),
    /edits\[1\].*not found/,
  );
  assert.equal(apps.get('my-e').html, 'one two');
  await assert.rejects(apps.update('my-e', { html: 'x', edits: [] }), /not both/);
  await assert.rejects(apps.update('notes', { html: 'x' }), /not an app made on this desktop/);
});

test('app files round-trip and foreign files are refused', () => {
  const app = { title: 'T', summary: 'S', icon: 'heart', html: '<p>' };
  assert.deepEqual(parseUserAppFile(serializeUserApp(app)), app);
  assert.throws(() => parseUserAppFile('nope'), /not a Phygineer app/);
  assert.throws(() => parseUserAppFile('{"format":"phygineer-backup@1"}'), /not a Phygineer app/);
});

test('app source cannot break out of the sandbox document', () => {
  const doc = buildSandboxDocument('</script></iframe><script>evil()</script>\u2028', { phyJs: '// </script>' });
  assert.equal(doc.match(/<\/script>/g).length, 1);
  assert.ok(!doc.includes('evil()</script>'));
  assert.ok(doc.indexOf('Content-Security-Policy') < doc.indexOf('<script>'), 'the policy comes first');
  const page = buildAppPage('<script src="/kit/phy.js" defer></script><link rel="stylesheet" href="/kit/app.css"><p>', {
    appCss: '@font-face { src: url(/x) }\n.a{content:"$&"}',
  });
  assert.ok(page.endsWith('<style>.a{content:"$&"}</style><p>'));
});

test('log entries from an app are bounded', () => {
  assert.deepEqual(normalizeLogEntry({ level: 'x', message: 'm'.repeat(999), line: -4 }), {
    level: 'error',
    message: 'm'.repeat(500),
  });
});

test('the kit loader retries after a failure', async () => {
  let ok = false;
  const load = createKitLoader(async (url) => ({ ok, text: async () => url }));
  await assert.rejects(load(), /Could not load/);
  ok = true;
  assert.equal((await load()).phyJs, '/kit/phy.js\n/kit/titlebar.js');
});

test('agents need full control, and installing or deleting asks by default', () => {
  for (const name of ['create', 'update', 'read_source', 'errors', 'delete']) {
    assert.equal(getToolByName(`apps.${name}`).minAccess, 'full', name);
  }
  const install = buildConfirmationPrompt(getToolByName('apps.create'), { title: 'Habits' }, { agentName: 'Claude' });
  assert.match(install.message, /^Claude wants to install "Habits"\./);
  const remove = buildConfirmationPrompt(getToolByName('apps.delete'), { slug: 'my-habits' });
  assert.match(remove.message, /delete "my-habits"/);
});

test('the MCP endpoint accepts a whole app, other routes keep the small limit', async () => {
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const post = (path) =>
    fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ html: 'x'.repeat(USER_APP_HTML_MAX) }),
    }).then((res) => res.status);
  try {
    assert.equal(await post('/mcp/code'), 400, 'read, then refused as not an initialize request');
    assert.equal(await post('/rest/health'), 413);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
