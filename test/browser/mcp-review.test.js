import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, until } from './chrome.mjs';

const chromePath = findChrome();
const REDIRECT = 'http://127.0.0.1:9/callback';

test('Outside agents read and propose writes on the real desktop, by code and by sign-in', {
  skip: !chromePath && 'set CHROME_PATH to run browser tests',
  timeout: 45_000,
}, async () => {
  const server = createApp({ publicUrl: 'http://localhost', oauthOptions: { rateLimit: false } }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const clients = [];
  let chrome;
  try {
    chrome = await launchChrome(chromePath);
    const page = await chrome.open(`${origin}/?store=tools`);
    const on = (target) => {
      const evaluate = (fn, ...args) => target.evaluate(`(${fn})(...${JSON.stringify(args)})`);
      const click = (label) => until(() => evaluate((text) => {
        const button = [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === text && !el.disabled && el.getClientRects().length);
        button?.click();
        return Boolean(button);
      }, label), label);
      return { evaluate, click };
    };
    const { evaluate, click } = on(page);
    const ready = () => until(() => evaluate(() => Boolean(document.querySelector('.os-store'))), 'desktop');
    const read = (path) => evaluate(async (at) => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      return createFs(await openStorage()).readFile(at).then((f) => f.content, () => null);
    }, path);

    await ready();
    await evaluate(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      const { createWorkspaces } = await import('/os/workspaces.js');
      const store = await openStorage();
      await createFs(store).writeFile('/Research/notes.md', 'project notes');
      await createFs(store).writeFile('/Private/secret.md', 'secret');
      const workspaces = await createWorkspaces({ store });
      await workspaces.setActive((await workspaces.create({ name: 'Research', roots: ['/Research'] })).id);
    });
    await page.send('Page.navigate', { url: `${origin}/?store=tools` });
    await ready();

    const connect = async (path, headers = {}) => {
      const client = new Client({ name: 'review-test', version: '1' });
      await client.connect(new StreamableHTTPClientTransport(new URL(origin + path), { requestInit: { headers } }));
      clients.push(client);
      return client;
    };

    // Entering a code in the dialog the desktop opens.
    const byCode = await connect('/mcp/code');
    const { code } = JSON.parse((await byCode.callTool({ name: 'pair', arguments: { agent_name: 'Coder' } })).content[0].text);
    await until(() => evaluate((value) => {
      const input = document.querySelector('.os-pair-code-input');
      if (!input) return false;
      input.value = value;
      document.querySelector('.os-pair-modal input[value="full"]').click();
      return true;
    }, code), 'pairing dialog');
    await click('Approve pairing');

    // Signing in, with consent given in a tab of the same browser.
    const post = (path, body, type) => fetch(origin + path, { method: 'POST', headers: { 'Content-Type': type }, body }).then((r) => r.json());
    const reg = await post('/register', JSON.stringify({ client_name: 'Signer', redirect_uris: [REDIRECT] }), 'application/json');
    const verifier = randomBytes(32).toString('base64url');
    const query = new URLSearchParams({
      response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), resource: 'http://localhost/mcp',
    });
    const location = (await fetch(`${origin}/authorize?${query}`, { redirect: 'manual' })).headers.get('location');
    const consent = await chrome.open(origin + location);
    const consentTab = on(consent);
    await until(() => consentTab.evaluate(() => {
      const full = document.querySelector('.os-pair-modal input[value="full"]');
      full?.click();
      return Boolean(full);
    }), 'consent dialog');
    let redirect = null;
    await consentTab.evaluate(() => {
      // The agent's address is not running here, so keep the answer instead of leaving the page.
      const real = window.fetch;
      window.fetch = async (...args) => {
        const res = await real(...args);
        if (String(args[0]).includes('/oauth/approve')) window.approved = await res.clone().json();
        return res;
      };
    });
    await consentTab.evaluate(() => {
      window.navigation?.addEventListener('navigate', (event) => { if (!event.destination.url.startsWith(location.origin)) event.preventDefault(); });
    });
    await consentTab.click('Connect');
    redirect = await until(() => consentTab.evaluate(() => window.approved?.redirect ?? null), 'the approval');
    const tokens = await post('/token', new URLSearchParams({
      grant_type: 'authorization_code', client_id: reg.client_id, code: new URL(redirect).searchParams.get('code'),
      code_verifier: verifier, redirect_uri: REDIRECT, resource: 'http://localhost/mcp',
    }).toString(), 'application/x-www-form-urlencoded');
    const bySignIn = await connect('/mcp', { Authorization: `Bearer ${tokens.access_token}` });

    for (const [name, client] of [['Coder', byCode], ['Signer', bySignIn]]) {
      const call = (tool, args) => client.callTool({ name: tool, arguments: args });
      const file = await until(async () => {
        const res = await call('workspace.read_file', { path: '/Research/notes.md' });
        return !res.isError && res.structuredContent;
      }, `${name} to be connected`);
      assert.equal(file.text, 'project notes');
      assert.equal((await call('workspace.read_file', { path: '/Private/secret.md' })).isError, true);

      const target = `/Research/${name}.md`;
      const made = await call('workspace.propose_changes', { ops: [{ kind: 'create', path: target, content: `by ${name}` }] });
      assert.equal(made.structuredContent.status, 'pending', JSON.stringify(made));
      const asked = await until(() => evaluate(() => document.querySelector('.os-modal')?.textContent), 'the review');
      assert.match(asked, new RegExp(`${name}.*${target}`));
      assert.equal(await read(target), null, 'nothing is written before the answer');
      await click('Apply');
      await until(async () => (await call('workspace.get_proposal', { proposalId: made.structuredContent.proposalId })).structuredContent?.status === 'applied', 'the change');
      assert.equal(await read(target), `by ${name}`);

      const write = call('workspace.write_file', { path: `/Research/${name}-no.md`, content: 'x', expectedRev: null });
      await click('Decline all');
      assert.equal((await write)._meta['phygineer/error'].code, 'cancelled');
      assert.equal(await read(`/Research/${name}-no.md`), null);
    }

    await click('Disconnect'); // The desktop-wide button.
    for (const client of [byCode, bySignIn]) {
      await until(async () => (await client.callTool({ name: 'workspace.read_file', arguments: { path: '/Research/notes.md' } })).isError, 'access to end');
    }
  } finally {
    for (const client of clients) await client.close().catch(() => {});
    await chrome?.close();
    server.closeAllConnections();
    server.close();
  }
});
