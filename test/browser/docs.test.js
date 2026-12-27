/* The Docs app as a person uses it, and the same things through its agent tools. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { findChrome, launchChrome, until } from './chrome.mjs';
import { driver, startServer } from './desktop.mjs';

const chromePath = findChrome();
const shots = process.env.WEBOS_SHOTS;

describe('Docs', { skip: !chromePath && 'set CHROME_PATH to run browser tests' }, () => {
  it('reads, searches, and keeps pages of the person', { timeout: 60_000 }, async () => {
    const server = await startServer();
    const chrome = await launchChrome(chromePath);
    try {
      const page = await chrome.open(`${server.origin}/apps/docs`);
      const desktop = driver(page, () => chrome);
      await desktop.skipIntro().catch(() => {}); // Opening an app directly may leave it out.
      const docs = await desktop.app('docs');
      await docs.sees('Three ideas behind it');
      const shot = async (name) => { if (shots) { await new Promise((done) => setTimeout(done, 350)); await desktop.screenshot(path.join(shots, `docs-${name}.png`)); } };
      await shot('welcome');

      await docs.click('Connect an agent');
      await docs.sees('https://phygineer.com/mcp');
      await shot('connect');

      const type = (selector, text) => docs.run((s, t) => {
        const field = document.querySelector(s);
        field.focus();
        field.value = t;
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }, selector, text);
      await type('#query', 'files.write');
      assert.equal(await docs.run(() => document.querySelector('.hit b').textContent), 'files.write');
      await shot('search');
      await docs.run(() => document.querySelector('.hit').click());
      assert.ok(await docs.run(() => document.querySelector('[data-tool="files.write"]').open));
      await docs.sees('Example call');
      await shot('tool');

      // Written by the person.
      await docs.run(() => document.querySelector('#new-page').click());
      await type('.editor .title', 'Team notes');
      await type('.editor textarea', '## Rules\n\nBe kind. <img src="https://example.com/x.png" alt="pic"> <script>window.bad = 1</script>');
      await shot('editor');
      await docs.click('Save');
      await docs.sees('Be kind.');
      assert.equal(await docs.run(() => Boolean(window.bad) || document.querySelectorAll('#main img').length > 0), false);
      assert.equal((await desktop.fileText('/apps/docs/team-notes.md')).startsWith('# Team notes\n\n## Rules'), true);
      await shot('own');

      // The same through the tools an agent calls.
      const call = (method, args = {}) => desktop.run((name, input) => new Promise((resolve) => {
        const frame = [...document.querySelectorAll('iframe')].find((el) => el.checkVisibility());
        const id = Math.random();
        const on = (event) => { if (event.data?.sim_result === id) { removeEventListener('message', on); resolve(event.data); } };
        addEventListener('message', on);
        frame.contentWindow.postMessage({ sim_call: id, method: name, args: [input] }, '*');
      }), method, args);
      const { result: made } = await call('create_page', { title: 'Team notes', markdown: 'Second' });
      assert.equal(made.id, 'my/team-notes-2');
      assert.equal((await call('read_page', { id: made.id })).result.markdown, 'Second');
      await call('update_page', { id: made.id, title: 'Plans', markdown: 'Third' });
      assert.equal(await desktop.fileText('/apps/docs/team-notes-2.md'), '# Plans\n\nThird\n');
      assert.ok((await call('list_pages')).result.pages.some((item) => item.title === 'Plans' && item.editable));
      assert.equal((await call('search', { query: 'plans third' })).result.results[0].id, made.id);
      assert.equal((await call('get_tool', { name: 'apps.qr-studio.make_qr' })).result.app, 'qr-studio');
      assert.equal((await call('list_tools', { section: 'files' })).result.tools.length, 11);
      assert.match((await call('update_page', { id: 'connect', markdown: 'x' })).error, /cannot be changed/);
      await call('open_page', { id: made.id });
      await docs.sees('Third');
      await call('delete_page', { id: made.id });
      assert.match((await call('read_page', { id: made.id })).error, /no page/);
      await docs.sees('Three ideas behind it');

      // Deleted by the person, and taken back.
      await docs.click('Team notes');
      await docs.click('Delete');
      await docs.click('Undo');
      await docs.sees('Be kind.');

      // On a phone the contents open over the page.
      await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await desktop.run(() => { document.documentElement.dataset.before = 'phone'; });
      await page.send('Page.navigate', { url: `${server.origin}/apps/docs` });
      // Not the frame of the page that is being left.
      await until(() => desktop.run(() => !document.documentElement.dataset.before && document.documentElement.dataset.started === 'true').catch(() => false), 'the desktop on a phone', 20_000);
      const phone = await desktop.app('docs');
      await phone.click('Contents');
      await until(() => phone.run(() => document.querySelector('#nav').getBoundingClientRect().left === 0), 'the contents to open');
      await shot('phone-contents');
      await phone.click('Files 11');
      await until(() => phone.run(() => document.querySelector('#nav').getBoundingClientRect().right <= 0), 'the contents to close');
      await phone.run(() => document.querySelector('.tool summary').click());
      assert.equal(await phone.run(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('#main').scrollWidth <= innerWidth), true, 'nothing is wider than the phone');
      await shot('phone-tools');
      await phone.click('Contents');
      await phone.click('Welcome');
      await shot('phone-welcome');
    } finally {
      await chrome.close();
      await server.close();
    }
  });
});
