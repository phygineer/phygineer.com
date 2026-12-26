/*
 * The browser companion in a real Chrome: the extension as it is now, version 1.1.0, and none.
 * Chrome's permission prompts cannot be answered from a test, so the copy under test has the two optional
 * permissions already. The popup is opened as a page, for a given tab. SCREENSHOT_DIR=folder saves pictures.
 */
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, sleep, until } from './chrome.mjs';

const chromePath = findChrome();
const options = { skip: chromePath ? false : 'set CHROME_PATH to run browser tests', timeout: 90_000 };
const listen = async (server) => {
  server.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${server.address().port}`;
};
const run = (page, fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);
const wait = (page, fn, what, ...args) => until(() => run(page, fn, ...args), what, 8_000);
async function shot(page, name, size = null) {
  if (!process.env.SCREENSHOT_DIR) return;
  mkdirSync(process.env.SCREENSHOT_DIR, { recursive: true });
  if (size) await page.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 2, mobile: false });
  await page.send('Page.bringToFront'); // Chrome is slow to draw a tab that is behind another one.
  await sleep(350);
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(process.env.SCREENSHOT_DIR, `${name}.png`), Buffer.from(data, 'base64'));
}

/** An extension that answers the test desktop and may load the test site. */
function testExtension(source, desktop, site, permissions = []) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'phygineer-extension-'));
  cpSync(new URL(source, import.meta.url), folder, { recursive: true });
  const file = path.join(folder, 'manifest.json'), manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifest.content_scripts[0].matches = [`${desktop}/*`];
  manifest.permissions.push(...permissions);
  delete manifest.optional_permissions;
  writeFileSync(file, JSON.stringify(manifest));
  renameSync(path.join(folder, 'features/address.js'), path.join(folder, 'features/real-address.js'));
  writeFileSync(path.join(folder, 'features/address.js'), `import * as real from './real-address.js';
    export const isPublicAddress = (ip) => ip === '127.0.0.1' || real.isPublicAddress(ip);
    export const checkTarget = (raw) => { const url = new URL(raw); return url.origin === '${site}' ? url : real.checkTarget(raw); };`);
  return folder;
}

const ARTICLE = `<!doctype html><title>Tomato guide</title><nav><a href="/other">Other page</a></nav>
  <main><h1>Tomatoes</h1><p id="p">Water them in the morning.</p><a href="/seeds">Seed list</a><p>[trap](https://evil.example) &lt;script&gt;</p></main>`;

/** A desktop, a website, and Chrome with one of the extensions. */
async function setup(source, permissions) {
  const siteServer = http.createServer((req, res) => {
    if (req.url === '/plan.txt') return res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Disposition': 'attachment' }).end('the plan\n');
    if (req.url === '/signed-in.txt') { // Sends something else to a visitor without the cookie.
      return res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Disposition': 'attachment' }).end(req.headers.cookie ? 'a private file\n' : 'please sign in, whoever you are\n');
    }
    return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': 'who=me; Path=/' }).end(ARTICLE);
  });
  const site = await listen(siteServer);
  const appServer = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => appServer.once('listening', resolve));
  const origin = `http://127.0.0.1:${appServer.address().port}`;
  const folder = source ? testExtension(source, origin, site, permissions) : null;
  const chrome = await launchChrome(chromePath, { extension: folder });
  const openDesktop = async () => {
    const page = await chrome.open(`${origin}/?store=tools`);
    await wait(page, () => Boolean(document.querySelector('.os-store')), 'the desktop');
    return page;
  };
  return {
    chrome, site, origin, openDesktop,
    /** What the project folders hold: paths, or the text of one file. */
    files: (page, folderPath) => run(page, async (at) => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      return (await createFs(await openStorage()).list(at).catch(() => [])).map((item) => item.path);
    }, folderPath),
    read: (page, file) => run(page, async (at) => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      return (await createFs(await openStorage()).readFile(at, { as: 'blob' })).content.text();
    }, file),
    async close() {
      await chrome.close();
      if (folder) rmSync(folder, { recursive: true, force: true });
      for (const server of [siteServer, appServer]) { server.closeAllConnections(); server.close(); }
    },
  };
}

/** Make a project through the visible Projects window, which also opens it in this tab. */
async function newProject(page, name) {
  const button = (label) => wait(page, (text) => { const found = [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === text && b.getClientRects().length).at(-1); found?.click(); return Boolean(found); }, `the button “${label}”`, label);
  await run(page, () => document.querySelector('[data-dock-action="search"]').click());
  await page.send('Input.insertText', { text: 'Projects' });
  await wait(page, () => { const row = [...document.querySelectorAll('.os-search-row')].find((item) => /^Projects/.test(item.textContent.trim())); row?.click(); return Boolean(row); }, 'Projects in search');
  await button('New project');
  await wait(page, () => Boolean(document.querySelector('.os-modal input')), 'the name');
  await run(page, (value) => { const input = document.querySelector('.os-modal input'); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }, name);
  await button('Continue');
  await button('Create project');
  await wait(page, () => !document.querySelector('.os-modal'), 'the project');
}

async function openCompanion(page) {
  await run(page, () => { if (!document.querySelector('.os-lib')) document.querySelector('[data-dock-action="library"]').click(); });
  await wait(page, () => { const tab = document.querySelector('.os-lib-nav [data-section=companion]'); tab?.click(); return Boolean(tab); }, 'the companion view');
  return wait(page, () => document.querySelector('.os-lib-panel [data-state]')?.dataset.state, 'its state');
}

describe('Companion, current extension', options, () => {
  let t, first, second, article, articleTab, popup, downloads;
  const openPopup = async () => {
    const page = await t.chrome.open(`chrome-extension://${t.chrome.extensionId}/popup.html?tabId=${articleTab}`);
    await wait(page, () => document.querySelector('#target')?.options.length > 0, 'the projects');
    return page;
  };
  const pick = (page, kind) => run(page, (value) => document.querySelector(`[name=kind][value=${value}]`).click(), kind);
  const choose = (page, name) => run(page, (text) => {
    const select = document.querySelector('#target');
    select.value = [...select.options].find((item) => item.textContent.startsWith(text)).value;
    select.dispatchEvent(new Event('change'));
  }, name);
  const save = async (page, expected) => {
    await wait(page, () => { const button = document.querySelector('#save'); if (button.disabled) return false; button.click(); return true; }, 'Save to be ready');
    return wait(page, (text) => { const status = document.querySelector('#status'); if (status.className === 'error' && !text.startsWith('!')) throw new Error(status.textContent); return status.textContent.includes(text.replace(/^!/, '')); }, expected, expected);
  };
  const where = (page) => run(page, () => ({ value: document.querySelector('#target').value, shown: document.querySelector('#target').selectedOptions[0]?.textContent, note: document.querySelector('#targetNote').textContent, disabled: document.querySelector('#save').disabled }));
  const inbox = (name) => t.files(first, `/Projects/${name}/Inbox`);

  before(async () => {
    t = await setup('../../extension/', ['downloads', 'tabs']);
    downloads = mkdtempSync(path.join(os.tmpdir(), 'phygineer-downloads-'));
    await t.chrome.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    first = await t.openDesktop();
    await newProject(first, 'Alpha');
    article = await t.chrome.open(`${t.site}/guide`);
    await wait(article, () => document.title === 'Tomato guide', 'the article');
    const helper = await t.chrome.open(`chrome-extension://${t.chrome.extensionId}/popup.html`);
    articleTab = await until(() => run(helper, async (url) => (await chrome.tabs.query({ url }))[0]?.id, `${t.site}/guide`), 'the tab of the article');
    await helper.close();
  });
  after(async () => {
    await t?.close();
    if (downloads) rmSync(downloads, { recursive: true, force: true });
  });

  it('takes the only open project, and saves the page with its source', async () => {
    popup = await openPopup();
    const at = await until(async () => { const now = await where(popup); return now.value && now; }, 'a preselected project');
    assert.match(at.shown, /^Alpha \(open\)/);
    await save(popup, 'Sent to Alpha');
    const [file] = await until(async () => { const list = await inbox('Alpha'); return list.length && list; }, 'the clip');
    const text = await t.read(first, file);
    assert.match(text, /kind: page/);
    assert.ok(text.includes(`url: "${t.site}/guide"`));
    assert.match(text, /> Water them in the morning\./);
    assert.ok(text.includes('\\[trap\\]') && !text.includes('<script>'));
    await popup.close();
  });

  it('asks when two tabs have different projects, and routes each clip as chosen', async () => {
    second = await t.openDesktop();
    await newProject(second, 'Beta');
    popup = await openPopup();
    const at = await until(async () => { const now = await where(popup); return /Several/.test(now.note) && now; }, 'the question');
    assert.deepEqual([at.value, at.disabled], ['', true]);
    await shot(popup, 'popup-ask', { width: 372, height: 470 });
    await choose(popup, 'Beta');
    await shot(popup, 'popup', { width: 372, height: 470 });
    await save(popup, 'Sent to Beta');
    await until(async () => (await inbox('Beta')).length === 1, 'the clip in Beta');

    await run(article, () => getSelection().selectAllChildren(document.querySelector('#p')));
    await popup.close();
    popup = await openPopup();
    assert.match((await where(popup)).shown, /^Beta/); // The last choice is still open.
    assert.equal(await run(popup, () => document.querySelector('#text').value), 'Water them in the morning.');
    await choose(popup, 'Alpha');
    await save(popup, 'Sent to Alpha');
    await until(async () => (await inbox('Alpha')).length === 2, 'the selection in Alpha');
    assert.equal((await inbox('Beta')).length, 1);
    // Each tab still shows its own project as the open one, though the browser remembers only the last.
    const open = (page) => run(page, () => [...document.querySelectorAll('.os-project-row')].find((row) => row.textContent.includes('Open folder')).querySelector('button').textContent);
    assert.deepEqual([await open(first), await open(second)], ['Alpha', 'Beta']);
    await shot(first, 'two-tabs-alpha');
    await shot(second, 'two-tabs-beta');
  });

  it('saves a link with the page it was on', async () => {
    await pick(popup, 'link');
    await run(popup, () => { const select = document.querySelector('#link'); select.value = [...select.options].find((item) => item.textContent === 'Seed list').value; select.dispatchEvent(new Event('change')); });
    await choose(popup, 'Beta');
    await save(popup, 'Sent to Beta');
    const list = await until(async () => { const files = await inbox('Beta'); return files.length === 2 && files; }, 'the link');
    const text = await t.read(first, list.find((file) => file.includes('seed-list')));
    assert.ok(text.includes(`url: "${t.site}/seeds"`) && text.includes(`source_url: "${t.site}/guide"`));
  });

  it('knows the open projects after Chrome stopped the background script', async () => {
    await popup.close();
    const { targetInfos } = await t.chrome.send('Target.getTargets', { filter: [{ type: 'service_worker' }] });
    const worker = targetInfos.find((info) => info.url.includes(t.chrome.extensionId));
    if (worker) await t.chrome.send('Target.closeTarget', { targetId: worker.targetId });
    popup = await openPopup();
    assert.equal(await run(popup, () => [...document.querySelector('#target').options].filter((item) => item.textContent.includes('(open)')).length), 2);
  });

  it('saves a downloaded file, and refuses one that is not the same without a sign-in', async () => {
    await run(popup, async (site) => { await chrome.downloads.download({ url: `${site}/plan.txt` }); await chrome.downloads.download({ url: `${site}/signed-in.txt` }); }, t.site);
    await until(() => run(popup, async () => (await chrome.downloads.search({ state: 'complete' })).length === 2), 'the downloads');
    await popup.close();
    popup = await openPopup();
    await pick(popup, 'download');
    await wait(popup, () => document.querySelector('#download').options.length === 2, 'the list of downloads');
    const take = (name) => run(popup, (text) => { const select = document.querySelector('#download'); select.value = [...select.options].find((item) => item.textContent.startsWith(text)).value; select.dispatchEvent(new Event('change')); }, name);
    await choose(popup, 'Alpha');
    await take('signed-in');
    await save(popup, '!Drag the file');
    await take('plan');
    await save(popup, 'Sent to Alpha');
    const file = await until(async () => (await inbox('Alpha')).find((name) => name.endsWith('plan.txt')), 'the file');
    assert.equal(await t.read(first, file), 'the plan\n');
    assert.ok(!(await inbox('Alpha')).some((name) => name.includes('signed-in')));
  });

  it('saves the tabs of a window once turned on, and opens them again', async () => {
    await pick(popup, 'tabs');
    assert.equal((await where(popup)).disabled, true);
    await run(popup, () => document.querySelector('#tabsToggle').click());
    await wait(popup, () => document.querySelector('#tabsToggle').textContent === 'Turn off tab sets', 'tab sets to be on');
    await shot(popup, 'popup-tabs', { width: 372, height: 420 });
    await choose(popup, 'Beta');
    await save(popup, 'Sent to Beta');
    const [file] = await until(async () => { const list = await t.files(first, '/Projects/Beta/Tab sets'); return list.length && list; }, 'the tab set');
    assert.deepEqual(JSON.parse(await t.read(first, file)).tabs.map((tab) => tab.url), [`${t.site}/guide`]);

    assert.equal(await openCompanion(second), 'ready');
    await wait(second, () => { const button = document.querySelector('[data-tab-set] button'); button?.click(); return Boolean(button); }, 'Open all');
    await until(() => run(popup, async (url) => (await chrome.tabs.query({ url })).length === 2, `${t.site}/guide`), 'the reopened tab');
    await shot(second, 'companion-ready');
  });

  it('asks about a clip whose project was deleted, instead of saving it elsewhere', async () => {
    const before = [await inbox('Alpha'), await inbox('Beta')].flat().length;
    // The project goes while every desktop is closed, so the extension cannot know.
    await pick(popup, 'page');
    await choose(popup, 'Beta');
    await Promise.all([first.send('Page.navigate', { url: 'about:blank' }), second.send('Page.navigate', { url: 'about:blank' })]);
    await wait(popup, () => ![...document.querySelector('#target').options].some((item) => item.textContent.includes('(open)')) || (async () => (await chrome.tabs.query({ url: chrome.runtime.getManifest().content_scripts[0].matches })).length === 0)(), 'the desktops to close');
    await save(popup, 'when Phygineer opens');
    await first.send('Page.navigate', { url: `${t.origin}/robots.txt` });
    await wait(first, (origin) => location.origin === origin, 'the site', t.origin);
    await run(first, async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createWorkspaces } = await import('/os/workspaces.js');
      const workspaces = await createWorkspaces({ store: await openStorage() });
      await workspaces.remove(workspaces.list().find((item) => item.name === 'Beta').id);
    });
    first = await t.openDesktop();
    await openCompanion(first);
    await wait(first, () => /Its project “Beta” is not there/.test(document.querySelector('[data-clip]')?.textContent), 'the question');
    assert.equal([await inbox('Alpha'), await inbox('Beta')].flat().length, before);
    await shot(first, 'companion-waiting');
    await run(first, () => { const row = document.querySelector('[data-clip]'); const select = row.querySelector('select'); select.value = [...select.options].find((item) => item.textContent === 'Alpha').value; [...row.querySelectorAll('button')].find((b) => b.textContent === 'Save').click(); });
    await wait(first, () => !document.querySelector('[data-clip]'), 'the clip to leave the list');
    assert.equal([await inbox('Alpha'), await inbox('Beta')].flat().length, before + 1);

    await popup.close();
    popup = await openPopup();
    const at = await until(async () => { const now = await where(popup); return /not there any more/.test(now.note) && now; }, 'the popup to ask too');
    assert.deepEqual([at.value, at.disabled], ['', true]);
  });
});

describe('Companion, extension 1.1.0', options, () => {
  let t, page;
  before(async () => {
    t = await setup('../fixtures/extension-1.1.0/');
    page = await t.openDesktop();
    await newProject(page, 'Alpha');
  });
  after(() => t?.close());

  it('keeps loading pages and clipping, and says what needs the update', async () => {
    assert.equal(await openCompanion(page), 'old');
    assert.deepEqual(await run(page, () => [...document.querySelectorAll('[data-feature]')].map((row) => [row.dataset.feature, row.dataset.available])), [['browse', 'true'], ['clip', 'true'], ['destination', 'false'], ['files', 'false'], ['tabs', 'false']]);
    await shot(page, 'companion-old');
    assert.equal(await run(page, async (url) => (await (await import('/os/web-fetch.js')).webFetch({ url })).status, `${t.site}/guide`), 200);
    // What the 1.1.0 popup sends when its button is pressed.
    const popup = await t.chrome.open(`chrome-extension://${t.chrome.extensionId}/popup.html`);
    await run(popup, async (url) => {
      const [tab] = await chrome.tabs.query({ url: chrome.runtime.getManifest().content_scripts[0].matches });
      return chrome.runtime.sendMessage({ popupAction: 'clip.capture', draft: { url, title: 'Old clip', text: 'old words' }, targetTabId: tab.id });
    }, `${t.site}/guide`);
    const [file] = await until(async () => { const list = await t.files(page, '/Projects/Alpha/Inbox'); return list.length && list; }, 'the clip');
    assert.match(await t.read(page, file), /> old words/);
  });
});

describe('Companion, no extension', options, () => {
  let t, page;
  before(async () => {
    t = await setup(null);
    page = await t.openDesktop();
    await newProject(page, 'Alpha');
  });
  after(() => t?.close());

  it('offers to add clips and tab sets by hand', async () => {
    assert.equal(await openCompanion(page), 'none');
    const add = (kind, values) => run(page, (type, entries) => {
      const form = document.querySelector('.os-lib form');
      const [select] = form.querySelectorAll('select');
      select.value = type;
      select.dispatchEvent(new Event('change'));
      for (const [label, value] of Object.entries(entries)) [...form.querySelectorAll('label')].find((item) => item.firstChild.textContent === label).querySelector('input, textarea').value = value;
      form.requestSubmit();
    }, kind, values);
    await add('link', { Address: 'https://example.com/a', Title: 'By hand' });
    await wait(page, () => { const said = document.querySelector('.os-lib-panel [role=status]'); if (said.classList.contains('os-lib-error')) throw new Error(said.textContent); return said.textContent.startsWith('Saved to /Projects/Alpha/Inbox/'); }, 'the link');
    await add('tabs', { Title: 'Reading', 'Addresses, one per line': 'https://example.com/a\nhttps://example.com/b' });
    await wait(page, () => /Reading \(2\)/.test(document.querySelector('[data-tab-set]')?.textContent), 'the tab set');
    assert.equal(await run(page, () => document.querySelectorAll('[data-tab-set] a[target=_blank]').length), 2);
    assert.equal(await run(page, () => document.querySelector('[data-tab-set] button')), null);
    await shot(page, 'companion-none');
  });
});
