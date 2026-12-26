/* App Studio end to end: an MCP client makes, fixes and deletes an app on a real desktop. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, until } from './chrome.mjs';

const chromePath = findChrome();
const COUNTER = `<!doctype html>
<html data-app><head><link rel="stylesheet" href="/kit/app.css"></head>
<body><button id="add">Add</button><output id="n">?</output>
<script>
let n = 0;
const show = () => { document.getElementById('n').textContent = n; };
Phy.store.get('n').then((v) => { n = Number(v || 0) + 1; Phy.store.set('n', n); show(); });
Phy.fs.write('log.txt', 'hello');
missing();
</script></body></html>`;

describe('App Studio', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests' }, () => {
  let server;
  let chrome;
  let page;
  let client;
  let origin;

  const inPage = (fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);
  const clickText = (text, scope = 'body') =>
    until(
      () =>
        inPage(
          (label, sel) => {
            const button = [...document.querySelectorAll(`${sel} button`)].find((b) => b.textContent.trim() === label);
            button?.click();
            return Boolean(button);
          },
          text,
          scope,
        ),
      `the ${text} button`,
    );
  async function call(name, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content[0].text;
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  }

  before(async () => {
    server = createApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    chrome = await launchChrome(chromePath);
    page = await chrome.open(`${origin}/?store=tools`);
    await until(() => inPage(() => Boolean(document.querySelector('.os-store'))), 'the desktop');

    client = new Client({ name: 'studio-test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp/code`)));
    const { code } = await call('pair', { agent_name: 'Tester' });
    await until(() => inPage(() => Boolean(document.querySelector('.os-pair-code-input'))), 'the pairing dialog');
    await inPage((value) => {
      const input = document.querySelector('.os-pair-code-input');
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.os-pair-modal input[type=radio][value=full]').click();
    }, code);
    await clickText('Approve pairing');
    await until(async () => (await call('status').catch(() => null))?.paired, 'pairing'); // An error until then.
  });

  after(async () => {
    await client?.close();
    await chrome?.close();
    server?.closeAllConnections();
    server?.close();
  });

  it('installs nothing when the user says no', async () => {
    const refused = assert.rejects(call('apps.create', { title: 'Nope', html: '<p>x' }), /declined/);
    await clickText('Cancel', '.os-modal');
    await refused;
    await assert.rejects(call('apps.create', { title: '', html: '<p>x' }), /title is required/);
  });

  it('creates, reports errors, fixes, keeps data and deletes', async () => {
    const pending = call('apps.create', { title: 'Tap Counter', icon: 'dice', html: COUNTER });
    await clickText('Install app', '.os-modal');
    const made = await pending;
    assert.equal(made.slug, 'my-tap-counter');
    assert.equal(made.started, true);
    assert.equal(made.errors.length, 1, JSON.stringify(made.errors));
    assert.match(made.errors[0].message, /missing is not defined/);
    assert.equal(made.errors[0].line, 9, 'line numbers match the author’s own source');

    const dock = await call('dock.list');
    assert.ok(JSON.stringify(dock).includes('my-tap-counter'), 'pinned');
    const file = await call('files.read', { path: '/apps/my-tap-counter/log.txt' });
    assert.equal(file.content, 'hello');

    const fixed = await call('apps.update', {
      slug: made.slug,
      title: 'Better Counter',
      edits: [{ old_text: 'missing();\n', new_text: "console.warn('n=' + await0);\n" }],
    });
    assert.match(fixed.errors[0].message, /await0 is not defined/, 'the new code ran');
    const again = await call('apps.update', {
      slug: made.slug,
      edits: [{ old_text: "console.warn('n=' + await0);", new_text: "Phy.store.get('n').then((v) => console.warn('n=' + v));" }],
    });
    assert.deepEqual(again.errors, [{ level: 'warn', message: 'n=2' }], 'saved data survived the updates');
    assert.match((await call('apps.read_source', { slug: made.slug })).html, /n=' \+ v/);

    // It is still there after a reload, and the Store lists it.
    await page.send('Page.navigate', { url: `${origin}/?store=made-by-you` });
    await until(
      () => inPage(() => document.querySelector('.os-store-card')?.textContent.includes('Better Counter')),
      'the app in the Store after a reload',
    );
    await until(() => call('apps.get', { slug: made.slug }).catch(() => null), 'the agent to reconnect');

    const deleting = call('apps.delete', { slug: made.slug });
    await clickText('Delete app', '.os-modal');
    assert.deepEqual(await deleting, { deleted: made.slug });
    await assert.rejects(call('apps.get', { slug: made.slug }), /not found/);
    await assert.rejects(call('files.read', { path: '/apps/my-tap-counter/log.txt' }), /not found/i);
    assert.equal((await call('files.list_trash')).items.length, 1);
    assert.ok(!JSON.stringify(await call('desktop.get')).includes(made.slug));
  });

  it('imports an app file after asking', async () => {
    const pick = (text) =>
      inPage((content) => {
        const input = document.querySelector('.os-store input[type=file]');
        const files = new DataTransfer();
        files.items.add(new File([content], 'app.json'));
        input.files = files.files;
        input.dispatchEvent(new Event('change'));
      }, text);
    const notice = (text) =>
      until(() => inPage((t) => document.querySelector('.os-store-notice').textContent.includes(t), text), text);
    await pick('{}');
    await notice('not a Phygineer app');
    await pick(JSON.stringify({ format: 'phygineer-app@1', title: 'Shared', html: '<p>hi' }));
    await clickText('Install app', '.os-modal');
    await notice('Installed Shared');
    assert.equal((await call('apps.get', { slug: 'my-shared' })).subscribed, true);
  });

  it('refuses to touch built-in apps', async () => {
    for (const name of ['apps.update', 'apps.read_source', 'apps.delete', 'apps.errors']) {
      await assert.rejects(call(name, { slug: 'pdf-studio', html: '<p>x' }), /not an app made on this desktop/, name);
    }
  });
});
