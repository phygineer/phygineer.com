import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, until } from './chrome.mjs';

const chromePath = findChrome();

test('Projects runs a reviewed PDF brief and restores its Notes tab offline', {
  skip: !chromePath && 'set CHROME_PATH to run browser tests',
  timeout: 45_000,
}, async () => {
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let chrome;
  let client;
  try {
    chrome = await launchChrome(chromePath);
    const page = await chrome.open(origin + '/?store=tools');
    const evaluate = (fn, ...args) => page.evaluate('(' + fn + ')(...' + JSON.stringify(args) + ')');
    const click = (label) => until(() => evaluate((text) => {
      const button = [...document.querySelectorAll('button')].find((el) => (el.textContent.trim() || el.getAttribute('aria-label')) === text && !el.disabled && el.getClientRects().length);
      button?.click();
      return Boolean(button);
    }, label), label);
    const search = async (query) => {
      await evaluate(() => document.querySelector('[data-dock-action="search"]').click());
      await page.send('Input.insertText', { text: query });
    };
    await until(() => evaluate(() => Boolean(document.querySelector('.os-store'))), 'desktop');
    const pdf = await readFile(new URL('../fixtures/a05-brief.pdf', import.meta.url));
    await evaluate(async (encoded) => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      const { createWorkspaces } = await import('/os/workspaces.js');
      const store = await openStorage();
      await createFs(store).writeFile('/Research/source.pdf', Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)));
      await (await createWorkspaces({ store })).create({ name: 'Research', roots: ['/Research'] });
      localStorage.setItem('phygineer-agent-demo', '1'); // Offer the scripted provider.
    }, pdf.toString('base64'));
    await page.send('Page.navigate', { url: origin + '/?store=tools' });
    await until(() => evaluate(() => Boolean(document.querySelector('.os-store'))), 'reloaded desktop');

    await search('Projects');
    await until(() => evaluate(() => {
      const row = [...document.querySelectorAll('.os-search-row')].find((item) => item.querySelector('.os-search-title')?.textContent === 'Projects');
      row?.click();
      return Boolean(row);
    }), 'Projects search result');
    await until(() => evaluate(() => { const more = document.querySelector('[aria-label="More for Research"]'); more?.click(); return Boolean(more); }), 'the menu of the project');
    await click('Pair workspace agent');
    client = new Client({ name: 'projects-test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(origin + '/mcp/code')));
    const pair = await client.callTool({ name: 'pair', arguments: {} });
    const { code } = JSON.parse(pair.content[0].text);
    await evaluate((value) => {
      const input = document.querySelector('.os-pair-code-input');
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, code);
    await click('Approve pairing');
    await until(async () => {
      const resources = await client.listResources().catch(() => ({ resources: [] }));
      return resources.resources.some((resource) => resource.uri.includes('source.pdf'));
    }, 'scoped MCP resource');
    const denied = await client.callTool({ name: 'files.read', arguments: { path: '/Research/source.pdf' } });
    assert.equal(denied.isError, true);
    await click('Agent');
    await until(() => evaluate(() => {
      const model = document.querySelector('select[aria-label="Model"]');
      if (!model?.querySelector('[value="demo|scripted"]')) return false; // The list is still being filled.
      model.value = 'demo|scripted';
      model.dispatchEvent(new Event('change'));
      return true;
    }), 'Agent pane');
    await click('Attach files');
    await until(() => evaluate(() => {
      const box = document.querySelector('.wb-file input');
      box?.click();
      return Boolean(box);
    }), 'PDF to pick');
    await click('Done');
    await evaluate(() => {
      const task = document.querySelector('.wb-textarea');
      task.value = 'Summarize the selected PDF.';
      task.dispatchEvent(new Event('input'));
    });
    await click('Send');
    await click('Review 2 changes');
    await click('Apply');
    await until(() => evaluate(() => document.querySelector('.wb-change')?.dataset.status !== 'pending'), 'proposal outcome');
    const outcome = await evaluate(() => ({
      status: document.querySelector('.wb-change').dataset.status,
      details: document.querySelector('.wb-root').innerText,
    }));
    assert.equal(outcome.status, 'applied', outcome.details);

    const brief = await evaluate(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      return (await createFs(await openStorage()).readFile('/Research/source-brief.md')).content;
    });
    assert.match(brief, /Research Brief/);
    assert.doesNotMatch(brief, /No excerpt content/);

    await search('source-brief');
    await until(() => evaluate(() => {
      const result = [...document.querySelectorAll('.os-search-row')].find((row) => row.textContent.includes('source-brief.md'));
      result?.click();
      return Boolean(result);
    }), 'Markdown brief in search');
    await until(() => evaluate(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createWorkspaces } = await import('/os/workspaces.js');
      const workspaces = await createWorkspaces({ store: await openStorage(), broadcast: null });
      return workspaces.getActive()?.tabs.some((entry) => entry.appId === 'notes' && entry.path === '/Research/source-brief.md');
    }), 'saved Notes tab');

    await until(() => evaluate(async () => {
      const { offlineReady } = await import('/os/cache.js');
      return Boolean(navigator.serviceWorker.controller) && await offlineReady(caches);
    }), 'offline assets');
    await page.send('Network.enable');
    await page.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await page.send('Page.reload');
    await until(() => evaluate(() => Boolean(document.querySelector('.os-tab-frame[aria-label="source-brief.md"] iframe[data-phy-kit="true"]')?.checkVisibility())), 'offline Notes tab');
  } finally {
    await client?.close();
    await chrome?.close();
    server.closeAllConnections();
    server.close();
  }
});
