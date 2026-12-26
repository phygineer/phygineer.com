/*
 * One app through its whole life in a real browser, with the server switched off: install, open a
 * file, run commands, update, roll back, uninstall. SCREENSHOT_DIR=folder also saves pictures.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, sleep, until } from './chrome.mjs';

const chromePath = findChrome();
const SLUG = 'pkg-org-phygineer-checklist';
const ID = 'org.phygineer.checklist';
const zip = (version) => readFileSync(new URL(`../fixtures/packages/checklist-${version}.zip`, import.meta.url)).toString('base64');

describe('App Library, offline', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests', timeout: 120_000 }, () => {
  let server, chrome, page;
  const evaluate = (fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);
  const wait = (fn, what, ...args) => until(() => evaluate(fn, ...args), what, 8_000);
  const press = (label, scope = 'body') => wait((text, within) => {
    const roots = [...document.querySelectorAll(within)];
    const found = roots.flatMap((root) => [...root.querySelectorAll('button')]).find((b) => (b.textContent.trim() === text || b.getAttribute('aria-label') === text) && !b.disabled && b.getClientRects().length);
    found?.click();
    return Boolean(found);
  }, `the button “${label}”`, label, scope);
  const status = (words) => wait((text) => document.querySelector('.os-lib-status')?.textContent.includes(text), `the message “${words}”`, words);
  const dialog = () => evaluate(() => [...document.querySelectorAll('.os-modal')].at(-1)?.innerText ?? '');
  const choose = (name, base64) => evaluate((file, data) => {
    const input = document.querySelector('.os-lib input[type=file]');
    const list = new DataTransfer();
    list.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], file));
    input.files = list.files;
    input.dispatchEvent(new Event('change'));
  }, name, base64);
  /** What the app shows. It runs in a frame inside the frame of its window. */
  let seen = '';
  const appText = (pattern) => until(async () => {
    try {
      const frame = await chrome.frame((url) => url.startsWith('about:srcdoc'));
      const { frameTree } = await frame.send('Page.getFrameTree');
      const { executionContextId } = await frame.send('Page.createIsolatedWorld', { frameId: frameTree.childFrames[0].frame.id });
      const { result } = await frame.send('Runtime.evaluate', { expression: 'document.body.innerText', contextId: executionContextId, returnByValue: true });
      seen = result.value;
      return pattern.test(seen) && seen;
    } catch {
      return ''; // Still loading.
    }
  }, `the app to show ${pattern}`, 8_000).catch((err) => { throw new Error(`${err.message}. It shows: ${seen}`); });
  async function shot(name) {
    if (!process.env.SCREENSHOT_DIR) return;
    mkdirSync(process.env.SCREENSHOT_DIR, { recursive: true });
    await sleep(350); // Windows and dialogs fade in.
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(process.env.SCREENSHOT_DIR, `${name}.png`), Buffer.from(data, 'base64'));
  }
  const read = (file) => evaluate(async (at) => {
    const { openStorage } = await import('/os/storage.js');
    const { createFs } = await import('/os/fs.js');
    return (await createFs(await openStorage()).readFile(at)).content;
  }, file);
  // The page can be replaced while it is asked.
  const started = () => until(() => evaluate(() => document.documentElement?.dataset.started === 'true' && Boolean(document.querySelector('.os-store'))).catch(() => false), 'the desktop');
  const start = async (origin) => {
    await page.send('Page.navigate', { url: `${origin}/?store=tools` });
    await started();
  };

  before(async () => {
    server = createApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    chrome = await launchChrome(chromePath);
    page = await chrome.open(`${origin}/?store=tools`);
    await started();
    await evaluate(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      const { createWorkspaces } = await import('/os/workspaces.js');
      const store = await openStorage();
      await createFs(store).writeFile('/Projects/Trip/packing.todo', '[x] passport\n[ ] charger\n[ ] socks\n', { createParents: true });
      await (await createWorkspaces({ store })).create({ name: 'Trip', roots: ['/Projects/Trip'] });
    });
    await until(() => evaluate(async () => {
      const { offlineReady } = await import('/os/cache.js');
      return Boolean(navigator.serviceWorker.controller) && await offlineReady(caches);
    }), 'the offline copy', 60_000);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve)); // From here on there is no site to reach.
    await start(origin);
    await press('Library', '.os-dock');
    await wait(() => document.querySelectorAll('.os-lib-card').length > 10, 'the list of apps');
  });
  after(async () => {
    await chrome?.close();
    server?.closeAllConnections();
    server?.close();
  });

  it('lists the apps, finds one, and keeps a favorite', async () => {
    await evaluate(() => { const box = document.querySelector('.os-lib input[type=search]'); box.value = 'chess'; box.dispatchEvent(new Event('input')); });
    assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.os-lib-card')].map((card) => card.dataset.app)), ['chess']);
    await press('Add Chess to favorites');
    await wait(() => Boolean(document.querySelector('.os-dock [data-slug=chess]')), 'Chess in the dock');
    await evaluate(() => { const box = document.querySelector('.os-lib input[type=search]'); box.value = ''; box.dispatchEvent(new Event('input')); });
    await shot('library');
  });

  it('explains a broken package and changes nothing', async () => {
    await choose('broken.zip', Buffer.from('not a zip').toString('base64'));
    await wait(() => document.querySelector('.os-modal')?.innerText.includes('not a valid ZIP'), 'the reason');
    await press('Close', '.os-modal');
  });

  it('installs after showing what the app gets', async () => {
    await choose('checklist.zip', zip('1.0.0'));
    await wait(() => Boolean(document.querySelector('.os-modal')), 'the install dialog');
    const text = await dialog();
    for (const words of ['Install Checklist?', 'Read documents', '.todo', 'Count open items']) assert.ok(text.includes(words), words);
    await shot('install-consent');
    await press('Install', '.os-modal');
    await status('Installed Checklist.');
  });

  it('opens a file through its handler and runs a command', async () => {
    // Search opens a file with its default app. Files does the same behind “Open with…”.
    await evaluate(() => document.querySelector('[data-dock-action="search"]').click());
    await page.send('Input.insertText', { text: 'packing' });
    await wait(() => { const row = [...document.querySelectorAll('.os-search-row')].find((item) => item.textContent.includes('packing.todo')); row?.click(); return Boolean(row); }, 'the file in search');
    await appText(/2 left of 3/);
    await shot('handler-open');
    await press('Library', '.os-dock');
    await press('Run Count open items', '.os-lib');
    await press('Run', '.os-modal');
    await wait(() => /"open": 2/.test(document.querySelector('.os-lib-result')?.textContent), 'the result');
    assert.equal(await evaluate(() => { const box = document.querySelector('.os-lib').getBoundingClientRect(); return Boolean(document.elementFromPoint(box.x + box.width / 2, box.y + 40)?.closest('.os-lib, .os-modal, .os-modal-backdrop')); }), true, 'the library stays in front');
    await press('Close', '.os-modal');
  });

  it('asks again when an update wants more, and proposes a change for review', async () => {
    await choose('checklist.zip', zip('2.0.0'));
    await wait(() => document.querySelector('.os-modal')?.innerText.includes('asks for more'), 'the update dialog');
    assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.os-modal [data-capability]')].map((row) => [row.dataset.capability, row.querySelector('input').checked])), [['documents.read', true], ['documents.write', false]]);
    await shot('update-consent');
    await evaluate(() => document.querySelector('.os-modal [data-capability="documents.write"] input').click());
    await press('Update', '.os-modal');
    await status('Updated Checklist to 2.0.0.');
    await press('Run Move finished items to the end', '.os-lib');
    await press('Run', '.os-modal');
    await wait(() => Boolean(document.querySelector('.os-lib-diff')), 'the review');
    assert.match(await read('/Projects/Trip/packing.todo'), /^\[x\] passport/);
    await shot('command-review');
    await press('Apply', '.os-modal');
    await status('Changed 1 of 1 file.');
    assert.match(await read('/Projects/Trip/packing.todo'), /socks\n\[x\] passport\n$/);
  });

  it('turns a permission off at once', async () => {
    await press('Permissions', '.os-lib-nav');
    await shot('capability-manager');
    await evaluate(() => document.querySelector('.os-lib-content [data-capability="documents.write"] input').click());
    await status('can no longer: change documents');
    await press(`Installed (1)`, '.os-lib-nav');
    await press('Details of Checklist');
    await wait(() => document.querySelector('[data-command=tidy] button')?.disabled, 'the command to be off');
  });

  it('rolls back, with the data from before the update', async () => {
    await press('Roll back to 1.0.0…', '.os-lib');
    await wait(() => document.querySelector('.os-modal')?.innerText.includes('before that update, comes back'), 'the rollback dialog');
    await shot('rollback');
    await press('Roll back', '.os-modal');
    await status('Checklist is back at version 1.0.0.');
    await press('Open', '.os-lib-detail');
    await appText(/Last opened: packing\.todo[\s\S]*Version 1/);
  });

  it('uninstalls, and nothing of its access is left after a reload', async () => {
    await press('Library', '.os-dock');
    await press('Uninstall…', '.os-lib');
    await press('Uninstall', '.os-modal');
    await status('Uninstalled Checklist.');
    await wait((slug) => !document.querySelector(`.os-window[data-slug="${slug}"]`), 'its window to close', SLUG);
    const left = async () => evaluate(async (id) => {
      const { openStorage } = await import('/os/storage.js');
      const store = await openStorage();
      return (await store.keys('desktop', 'pkg')).filter((key) => key.includes(id) && !key.startsWith('pkg-kept:'));
    }, ID);
    await until(async () => (await left()).length === 0, 'its stored versions to go');
    await start(await evaluate(() => location.origin));
    await press('Library', '.os-dock');
    await press('Permissions', '.os-lib-nav');
    const text = await evaluate(() => document.querySelector('.os-lib-content').innerText);
    assert.match(text, /No installed apps/);
    await wait(() => document.querySelector('.os-lib-content').innerText.includes('Data of uninstalled apps'), 'the kept data');
    await press('Delete data', '.os-lib');
    await status('Deleted the saved data of Checklist.');
  });
});
