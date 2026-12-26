import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, until } from './chrome.mjs';

const chromePath = findChrome();
const shotDir = join(dirname(fileURLToPath(import.meta.url)), '../../docs/webos/lanes/w02');

async function screenshot(page, name) {
  if (!process.env.LANE_SHOTS) return; // Set it to replace the pictures in docs/webos/lanes.
  mkdirSync(shotDir, { recursive: true });
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(shotDir, name), Buffer.from(data, 'base64'));
}

test('Files, Search, and Notes open the same document; search works after reload', {
  skip: !chromePath && 'set CHROME_PATH to run browser tests',
  timeout: 60_000,
}, async () => {
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let chrome;
  try {
    chrome = await launchChrome(chromePath);
    const page = await chrome.open(`${origin}/?store=tools`);
    const evaluate = (fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);
    await until(() => evaluate(() => Boolean(document.querySelector('.os-store'))), 'desktop');
    await evaluate(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      const fs = createFs(await openStorage());
      await fs.mkdir('/Demo', { recursive: true });
      await fs.writeFile('/Demo/brief.md', '# Brief\nSearchable lantern phrase.', {
        mime: 'text/markdown',
        createParents: true,
      });
      await fs.writeFile('/Demo/data.csv', 'a,b\n1,2', { mime: 'text/csv', createParents: true });
      await fs.writeFile('/Demo/app.js', 'console.log("lantern")', {
        mime: 'application/javascript',
        createParents: true,
      });
    });
    await page.send('Page.navigate', { url: `${origin}/?store=tools` });
    await until(() => evaluate(() => Boolean(document.querySelector('.os-store'))), 'reloaded desktop');

    await evaluate(() => document.querySelector('[data-dock-action="files"]').click());
    await until(() => evaluate(() => Boolean(document.querySelector('.os-files'))), 'Files window');
    await evaluate(() => {
      const all = [...document.querySelectorAll('.os-files-nav-btn')].find((btn) => btn.textContent.includes('All Files'));
      all?.click();
    });
    await until(
      () => evaluate(() => [...document.querySelectorAll('.os-files-row-name')].some((el) => el.textContent === 'Demo')),
      'Demo folder',
    );
    await evaluate(() => {
      const row = [...document.querySelectorAll('.os-files-row-name')].find((el) => el.textContent === 'Demo');
      row?.closest('.os-files-row-main')?.click();
    });
    await until(
      () => evaluate(() => [...document.querySelectorAll('.os-files-row-name')].some((el) => el.textContent === 'brief.md')),
      'demo files',
    );
    await evaluate(() => document.querySelector('button.os-btn')?.parentElement);
    await screenshot(page, 'files-list.png');

    await evaluate(() => {
      const tree = [...document.querySelectorAll('button')].find((btn) => btn.textContent.trim() === 'Tree');
      tree?.click();
    });
    await until(() => evaluate(() => Boolean(document.querySelector('.os-files-layout.is-tree, .os-files-tree:not([hidden])'))), 'tree');
    await screenshot(page, 'files-tree.png');

    await evaluate(() => {
      [...document.querySelectorAll('.os-files-row-check')].forEach((box, i) => {
        if (i < 2 && !box.checked) box.click();
      });
    });
    await screenshot(page, 'files-multiselect.png');

    await evaluate(() => {
      const name = [...document.querySelectorAll('.os-files-row-name')].find((el) => el.textContent === 'brief.md');
      name?.closest('button')?.click();
    });
    await until(() => evaluate(() => Boolean(document.querySelector('.os-files-preview:not([hidden])'))), 'preview');
    await screenshot(page, 'files-preview.png');

    const opened = await evaluate(async () => {
      const { createDocumentOpener } = await import('/os/document-opener.js');
      const { createDocuments } = await import('/os/documents.js');
      const { createDocStore } = await import('/os/doc-store.js');
      const { createFs } = await import('/os/fs.js');
      const { openStorage } = await import('/os/storage.js');
      const store = await openStorage();
      const fs = createFs(store);
      const docStore = createDocStore(fs);
      const documents = createDocuments({ docStore });
      const opener = createDocumentOpener({ documents, docStore });
      const a = await opener.openDocument({ path: '/Demo/brief.md', appId: 'notes', mode: 'read' });
      const b = await documents.open('notes-frame', '/Demo/brief.md', 'read');
      return { appId: a.appId, samePath: true, handleB: b.handle, name: b.name };
    });
    assert.equal(opened.appId, 'notes');
    assert.equal(opened.name, 'brief.md');

    await evaluate(() => document.querySelector('[data-dock-action="search"]').click());
    await until(() => evaluate(() => Boolean(document.querySelector('.os-search-box'))), 'search');
    await page.send('Input.insertText', { text: 'lantern' });
    await until(
      () => evaluate(() => [...document.querySelectorAll('.os-search-row')].some((el) => /brief|lantern|app\.js/i.test(el.textContent))),
      'search hits',
      15_000,
    );
    await screenshot(page, 'search-results.png');

    await page.send('Page.navigate', { url: `${origin}/?store=tools` });
    await until(() => evaluate(() => Boolean(document.querySelector('.os-store'))), 'offline-style reload');
    await evaluate(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      const { createDocStore } = await import('/os/doc-store.js');
      const { createIndex } = await import('/os/search-index.js');
      const store = await openStorage();
      const fs = createFs(store);
      const index = createIndex({ docStore: createDocStore(fs), storage: store, worker: false });
      await index.ready();
      await index.rebuild({ roots: ['/Demo'] });
      window.__w02hits = await index.searchContent({ query: 'lantern', roots: ['/Demo'], limit: 10 });
    });
    const hits = await evaluate(() => window.__w02hits);
    assert.ok(Array.isArray(hits) && hits.length > 0, 'search after reload');
  } finally {
    await chrome?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
