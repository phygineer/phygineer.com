/* Two real apps side by side in one project view, each keeping its frame while tabs change. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { findChrome, until } from './chrome.mjs';
import { openDesktop } from './desktop.mjs';

const chromePath = findChrome();

it('never restarts an app while its tab is hidden, split and shown again', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests' }, async () => {
  const desktop = await openDesktop(chromePath);
  try {
    await desktop.run(async () => {
      const [{ createTabHost }, { openAppWindow }, { openStorage }, { createFs }] = await Promise.all(
        ['tab-host', 'app-frame', 'storage', 'fs'].map((name) => import(`/os/${name}.js`)));
      const store = await openStorage();
      const fs = createFs(store);
      const layer = document.createElement('div');
      document.body.append(layer);
      window.__started = new Set();
      document.addEventListener('load', (event) => { if (event.target.tagName === 'IFRAME') window.__started.add(event.target); }, true);
      const host = createTabHost({ layer, openApp: (slug, wm) => openAppWindow({ wm, app: { slug, title: slug }, store, fs }) });
      for (const [id, name] of [['a', 'one.md'], ['b', 'two.md']]) {
        await fs.writeFile(`/T/${name}`, `text of ${name}`, { createParents: true });
        host.open({ id, appId: 'notes' }, await fs.stat(`/T/${name}`));
      }
      host.show({ primary: 'a' });
      window.__tabs = host;
    });
    const frame = (id) => desktop.run((tab) => {
      const el = [...document.querySelectorAll('.os-tab-frame iframe')][tab === 'a' ? 0 : 1];
      el.dataset.mark ??= tab;
      return { ready: el.dataset.phyKit === 'true' && window.__started.has(el), mark: el.dataset.mark, visible: el.checkVisibility() };
    }, id);
    await until(async () => (await frame('a')).ready && (await frame('b')).ready, 'both apps to start');
    const loads = await desktop.run(() => {
      window.__loads = 0;
      for (const el of document.querySelectorAll('.os-tab-frame iframe')) el.addEventListener('load', () => { window.__loads++; });
      window.__tabs.show({ primary: 'b' });
      window.__tabs.show({ primary: 'a', secondary: 'b' });
      return [...document.querySelectorAll('.os-tab-frame')].map((el) => el.dataset.side);
    });
    assert.deepEqual(loads, ['primary', 'secondary']);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await desktop.run(() => window.__loads), 0, 'no frame started again');
    assert.deepEqual([(await frame('a')).visible, (await frame('b')).visible], [true, true]);
    assert.equal(await desktop.run(() => { window.__tabs.close('a'); return document.querySelectorAll('.os-tab-frame').length; }), 1);
  } finally {
    await desktop.close();
  }
});
