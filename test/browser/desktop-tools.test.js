/* Search, shortcuts pressed inside a sandboxed app, the window switcher and notifications. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, sleep, until } from './chrome.mjs';

const chromePath = findChrome();
const BOTH = 3; // Ctrl + Alt, in the debugging protocol

describe('Search, shortcuts and notifications', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests' }, () => {
  let server;
  let chrome;
  let page;
  const inPage = (fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);
  const has = (selector) => inPage((s) => Boolean(document.querySelector(s)), selector);
  const windows = () => inPage(() => [...document.querySelectorAll('.os-window')].map((w) => ({ id: w.dataset.slug, front: w.dataset.focused === 'true', snap: w.dataset.snap, away: w.classList.contains('is-minimized') })));
  const front = async () => (await windows()).find((w) => w.front)?.id ?? null;
  const key = (type, code, name, modifiers = 0, text) =>
    page.send('Input.dispatchKeyEvent', { type, code, key: name, modifiers, text, windowsVirtualKeyCode: /^Arrow/.test(code) ? { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[code] : name === 'Enter' ? 13 : name === 'Escape' ? 27 : name.toUpperCase().charCodeAt(0) });
  const press = async (code, name, modifiers = 0, text) => { await key('keyDown', code, name, modifiers, text); await key('keyUp', code, name, modifiers); };
  const type = (text) => page.send('Input.insertText', { text });
  const clickInFrame = async (slug) => {
    await until(async () => !(await has('.os-window.is-animating')), 'windows to settle'); // Else the click can miss it.
    const box = await inPage((s) => { const r = document.querySelector(`.os-window[data-slug="${s}"] iframe`).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, slug);
    for (const kind of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type: kind, ...box, button: 'left', clickCount: 1 });
  };
  const openFromSearch = async (text, id) => {
    await inPage(() => document.querySelector('[data-dock-action="search"]').click());
    await type(text);
    await press('Enter', 'Enter', 0, '\r');
    await until(async () => (await front()) === id, `${id} in front`);
    await until(() => inPage((s) => document.querySelector(`.os-window[data-slug="${s}"] iframe`)?.dataset.phyKit === 'true', id), `${id} to start`);
    await sleep(400);
  };

  before(async () => {
    server = createApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    chrome = await launchChrome(chromePath);
    page = await chrome.open(`http://127.0.0.1:${server.address().port}/?store=tools`);
    await until(() => has('.os-store'), 'the desktop');
    // The store marks the storage as ready; put a note in it to find later.
    await inPage(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      await createFs(await openStorage()).writeFile('/apps/notes/trip.md', 'pack the blue umbrella', { createParents: true });
    });
    // Search opens only apps that were added. The others it shows in the Store.
    for (const [text, title] of [['qr', 'QR Studio'], ['image', 'Image Studio']]) {
      await inPage(() => document.querySelector('[data-dock-action="search"]').click());
      await type(text);
      await press('Enter', 'Enter', 0, '\r');
      const button = () => inPage((name) => (document.querySelector('.os-store-detail')?.innerText.includes(name) ? document.querySelector('.os-store-detail-actions .os-btn-primary')?.textContent.trim() : null), title);
      await until(async () => (await button()) === 'Subscribe', `${title} in the Store`);
      await inPage(() => document.querySelector('.os-store-detail-actions .os-btn-primary').click());
      await until(async () => (await button()) === 'Open', `${title} to be added`);
    }
  });
  after(async () => {
    await chrome?.close();
    server?.closeAllConnections();
    server?.close();
  });

  it('opens an app from search, and finds words inside a file', async () => {
    await openFromSearch('qr', 'qr-studio');
    await inPage(() => document.querySelector('[data-dock-action="search"]').click());
    await type('umbrella');
    await until(() => inPage(() => [...document.querySelectorAll('.os-search-row')].some((r) => r.textContent.includes('trip.md'))), 'the note');
    await press('Escape', 'Escape');
    assert.equal(await has('.os-search'), false);
    assert.equal(await front(), 'qr-studio');
  });

  it('runs shortcuts pressed inside the sandboxed app', async () => {
    await clickInFrame('qr-studio');
    assert.equal(await inPage(() => document.activeElement.tagName), 'IFRAME');
    await press('ArrowLeft', 'ArrowLeft', BOTH);
    await until(async () => (await windows()).find((w) => w.id === 'qr-studio').snap === 'left', 'the left half');
    await press('KeyF', 'f', BOTH);
    await until(() => has('.os-search'), 'search');
    await press('Escape', 'Escape');
    assert.equal(await inPage(() => document.activeElement.tagName), 'IFRAME', 'typing goes back to the app');
  });

  it('switches windows while the keys are held', async () => {
    await openFromSearch('image', 'image-studio');
    await clickInFrame('image-studio');
    await key('rawKeyDown', 'ControlLeft', 'Control', 2);
    await key('rawKeyDown', 'AltLeft', 'Alt', BOTH);
    await press('Backquote', '`', BOTH);
    await until(() => has('.os-switch'), 'the switcher');
    await key('keyUp', 'AltLeft', 'Alt', 2);
    await key('keyUp', 'ControlLeft', 'Control', 0);
    await until(async () => (await front()) === 'qr-studio', 'the window used before');
    assert.equal(await has('.os-switch'), false);
    await press('KeyD', 'd', BOTH);
    await until(async () => (await windows()).every((w) => w.away), 'an empty desktop');
    assert.equal(await inPage(() => document.activeElement.tagName), 'BODY', 'the keyboard left the hidden app');
    await press('KeyD', 'd', BOTH);
    await until(async () => (await front()) === 'qr-studio', 'the windows back');
    await press('KeyM', 'm', BOTH);
    await until(async () => (await front()) === 'image-studio', 'the next window');
    assert.equal(await inPage(() => document.activeElement.closest('.os-window')?.dataset.slug), 'image-studio', 'typing goes to it');
    await press('Backquote', '`', BOTH);
    await until(() => has('.os-switch'), 'the switcher');
    await press('Escape', 'Escape');
    await inPage(() => document.querySelector('.dock-item[data-slug="qr-studio"]').click());
    await until(async () => (await front()) === 'qr-studio', 'QR Studio again');
  });

  it('keeps windows on separate desktops', async () => {
    const shown = () => inPage(() => [...document.querySelectorAll('.os-window')].filter((w) => !w.inert && !w.classList.contains('is-minimized') && getComputedStyle(w).pointerEvents !== 'none').map((w) => w.dataset.slug).sort());
    const current = () => inPage(() => document.querySelector('.dock-desktops [aria-pressed="true"]').textContent);
    await clickInFrame('qr-studio');
    const before = await shown();
    await inPage(() => { document.querySelector('.os-window[data-slug="qr-studio"] iframe').dataset.same = 'yes'; });
    await press('Digit2', '2', BOTH | 8);
    await until(async () => !(await shown()).includes('qr-studio'), 'the window to leave');
    assert.equal(await current(), '1', 'the desktop on screen stays');
    assert.equal(await front(), 'image-studio');
    await press('Digit2', '2', BOTH);
    await until(async () => (await front()) === 'qr-studio', 'the second desktop');
    assert.deepEqual(await shown(), ['qr-studio']);
    assert.equal(await inPage(() => location.pathname), '/apps/qr-studio');
    assert.equal(await inPage(() => document.activeElement.closest('.os-window')?.dataset.slug), 'qr-studio', 'typing goes to it');
    await press('KeyD', 'd', BOTH);
    await until(async () => (await shown()).length === 0, 'this desktop cleared');
    assert.equal((await windows()).find((w) => w.id === 'image-studio').away, false, 'the other one is left alone');
    await press('KeyD', 'd', BOTH);
    await until(async () => (await front()) === 'qr-studio', 'it back');
    await inPage(() => document.querySelectorAll('.dock-desktops button')[2].click());
    await until(async () => (await shown()).length === 0, 'an empty third desktop');
    assert.equal(await front(), null);
    await inPage(() => document.querySelector('.dock-item[data-slug="image-studio"]').click());
    await until(async () => (await front()) === 'image-studio', 'the dock to go to its desktop');
    assert.equal(await current(), '1');
    await inPage(() => {
      document.querySelector('.dock-item[data-slug="qr-studio"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      [...document.querySelectorAll('.os-context-item')].find((b) => b.textContent === 'Move to desktop 1').click();
    });
    await until(async () => (await shown()).length === before.length, 'both windows together');
    assert.deepEqual(await shown(), before);
    assert.equal(await inPage(() => document.querySelector('.os-window[data-slug="qr-studio"] iframe').dataset.same), 'yes', 'the app was never reloaded');
    await inPage(() => document.querySelector('.dock-item[data-slug="qr-studio"]').click());
    await until(async () => (await front()) === 'qr-studio', 'QR Studio again');
  });

  it('keeps places and desktops when the page gets phone-sized and back', async () => {
    const size = (width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const layout = () => inPage(() => document.documentElement.dataset.layout);
    const place = () => inPage(() => { const { width, height, transform } = document.querySelector('.os-window[data-slug="qr-studio"]').style; return { width, height, transform }; });
    await size(1280, 800);
    await sleep(500);
    await press('Digit2', '2', BOTH | 8);
    await press('Digit2', '2', BOTH);
    await until(async () => (await front()) === 'qr-studio', 'the second desktop');
    await sleep(400);
    const before = await place();
    await size(390, 800);
    await until(async () => (await layout()) === 'phone', 'the phone layout');
    assert.equal(await has('.os-window.is-away'), false, 'a phone has no desktops');
    await size(1280, 800);
    await until(async () => (await layout()) !== 'phone', 'the desktop layout');
    await sleep(400);
    assert.deepEqual(await place(), before);
    assert.equal(await inPage(() => document.querySelector('.os-window[data-slug="image-studio"]').inert), true);
    assert.equal(await inPage(() => document.querySelector('.dock-desktops [aria-pressed="true"]').textContent), '2');
    await inPage(() => document.querySelector('.dock-item[data-slug="qr-studio"]').click());
  });

  it('tells about work that ends in a window that is not in front', async () => {
    const say = (slug, data) => inPage((s, d) => {
      const frame = document.querySelector(`.os-window[data-slug="${s}"] iframe`);
      window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: d }));
    }, slug, data);
    await say('image-studio', { phy: 'job', value: 0.4 });
    assert.ok(await has('[data-dock-action="alerts"].is-working'));
    await say('image-studio', { phy: 'notify', title: 'Saved <b>a.png</b>', kind: 'saved', path: '/apps/image-studio/a.png' });
    await until(() => has('.os-toasts .os-notice'), 'the message');
    assert.equal(await has('.os-toasts b'), false, 'text from apps is never HTML');
    assert.equal(await inPage(() => document.querySelector('[data-dock-action="alerts"]').dataset.count), '1');
    await say('image-studio', { phy: 'job', value: null });
    await say('qr-studio', { phy: 'notify', title: 'Saved in front', kind: 'saved' });
    assert.equal(await inPage(() => document.querySelectorAll('.os-toasts .os-notice').length), 1, 'quiet for the app in front');
    await inPage(() => document.querySelector('[data-dock-action="alerts"]').click());
    assert.equal(await inPage(() => document.querySelectorAll('.os-notices .os-notice').length), 2);
    assert.equal(await inPage(() => document.querySelector('[data-dock-action="alerts"]').dataset.count), '');
    await inPage(() => document.querySelector('.os-quick-toggle input').click());
    await press('Escape', 'Escape');
    await say('image-studio', { phy: 'notify', title: 'While quiet' });
    assert.equal(await has('.os-toasts .os-notice'), false);
    assert.equal(await inPage(() => document.querySelector('[data-dock-action="alerts"]').dataset.count), '1');
  });

  it('shows the files on a phone, not an empty preview over them', async () => {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
    await until(() => inPage(() => document.documentElement.dataset.layout === 'phone'), 'the phone layout');
    await inPage(() => document.querySelector('[data-dock-action="files"]').click());
    await until(async () => (await front()) === 'os-files', 'Files');
    await until(() => inPage(() => {
      const box = document.querySelector('.os-files-main').getBoundingClientRect();
      return Boolean(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('.os-files-main'));
    }), 'the list to be on top');
  });
});
