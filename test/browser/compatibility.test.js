/* What must keep working around the new shell: deep links, games, phones, offline and names for controls. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findChrome, until } from './chrome.mjs';
import { openDesktop } from './desktop.mjs';

const chromePath = findChrome();

async function withDesktop(options, use) {
  const desktop = await openDesktop(chromePath, options);
  try {
    await use(desktop);
  } finally {
    await desktop.close();
  }
}
const appStarted = (desktop, slug) => until(() => desktop.run((s) => {
  const frame = document.querySelector(`.os-window[data-slug="${s}"] iframe`);
  return Boolean(frame?.checkVisibility() && frame.dataset.phyKit === 'true');
}, slug), `${slug} to start in view`);

describe('Compatibility', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests', concurrency: 2 }, () => {
  it('opens a built-in game from its link, in view', () => withDesktop({ url: '/apps/chess' }, async (desktop) => {
    await appStarted(desktop, 'chess');
    assert.equal(await desktop.run(() => location.pathname), '/apps/chess');
  }));

  it('opens the store from its link', () => withDesktop({ url: '/?store=tools' }, async (desktop) => {
    await until(() => desktop.run(() => Boolean(document.querySelector('.os-store')?.checkVisibility())), 'the store in view');
  }));

  it('gives every visible control a name', () => withDesktop({}, async (desktop) => {
    const unnamed = await desktop.run(() => [...document.querySelectorAll('button, a[href], input, select, textarea, iframe')]
      .filter((el) => el.checkVisibility() && !(el.getAttribute('aria-label') || el.labels?.length || el.textContent.trim() || el.title))
      .map((el) => el.outerHTML.slice(0, 120)));
    assert.deepEqual(unnamed, []);
  }));

  it('keeps the keyboard out of the desktop that Home covers', () => withDesktop({}, async (desktop) => {
    await desktop.skipIntro();
    const reached = await desktop.run(() => [...document.querySelectorAll('#desktop button, #desktop a, #desktop iframe')]
      .filter((el) => { el.focus(); return document.activeElement === el; }).map((el) => el.outerHTML.slice(0, 80)));
    assert.deepEqual(reached, []);
  }));

  it('fits a phone without sideways scrolling', () => withDesktop({ width: 390, height: 844, mobile: true }, async (desktop) => {
    await until(() => desktop.run(() => document.documentElement.dataset.layout === 'phone'), 'the phone layout');
    const [content, view] = await desktop.run(() => [document.documentElement.scrollWidth, innerWidth]);
    assert.ok(content <= view, `${content} <= ${view}`);
  }));

  it('starts again without a network', () => withDesktop({}, async (desktop) => {
    await desktop.offlineReady();
    await desktop.offline(true);
    await desktop.page.send('Page.reload');
    await until(() => desktop.run(() => document.documentElement?.dataset.started === 'true' && document.querySelectorAll('.dock-item').length > 0).catch(() => false), 'the offline desktop');
  }));
});
