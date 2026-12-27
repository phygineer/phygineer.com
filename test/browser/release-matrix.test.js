/* Every entry point of the release, on a desktop and a phone: controls have names, nothing overflows, keys work. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { findChrome, sleep, until } from './chrome.mjs';
import { openDesktop } from './desktop.mjs';

const chromePath = findChrome();
const fixture = (name) => fileURLToPath(new URL(`../fixtures/demo/${name}`, import.meta.url));
const shot = (desktop, name) => process.env.WEBOS_SHOTS && desktop.screenshot(path.join(process.env.WEBOS_SHOTS, `matrix-${name}.png`));

async function withProject(options, use) {
  const desktop = await openDesktop(chromePath, options);
  try {
    await desktop.skipIntro();
    await desktop.projects();
    await desktop.click('New document');
    await (await desktop.app('notes')).sees('New research note');
    await use(desktop);
  } catch (error) {
    await shot(desktop, 'failed');
    throw error;
  } finally {
    await desktop.close();
  }
}

/** Problems a person would meet on the current screen. */
const problems = (desktop, where) => desktop.run((place) => {
  const label = (el) => el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || [...(el.labels ?? [])].map((l) => l.textContent).join('') || el.textContent.trim() || el.title || el.placeholder;
  const found = [...document.querySelectorAll('button, a[href], input, select, textarea, iframe, [role=button], [role=tab]')]
    .filter((el) => el.checkVisibility({ visibilityProperty: true }) && !el.closest('[inert], [aria-hidden=true]') && !label(el))
    .map((el) => `${place}: no name: ${el.outerHTML.slice(0, 140)}`);
  const wide = document.documentElement.scrollWidth - innerWidth;
  if (wide > 0) found.push(`${place}: ${wide}px wider than the screen`);
  for (const el of document.querySelectorAll('.os-pane-window')) {
    if (el.checkVisibility() && el.scrollWidth - el.clientWidth > 1) found.push(`${place}: ${el.className} scrolls sideways by ${el.scrollWidth - el.clientWidth}px`);
  }
  return found;
}, where);

/** Controls of the view in front that stay covered, by the dock for example, however far one scrolls. */
const covered = (desktop, where) => desktop.run(async (place) => {
  const found = [];
  const roots = [...document.querySelectorAll('.os-pane-window')].filter((el) => el.checkVisibility());
  for (const el of roots.flatMap((root) => [...root.querySelectorAll('button, a[href], input, select, textarea')])) {
    if (!el.checkVisibility({ visibilityProperty: true }) || el.disabled || el.closest('[inert]') || el.type === 'file') continue;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    await new Promise((done) => requestAnimationFrame(done));
    const box = el.getBoundingClientRect();
    const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    if (at?.closest('.os-dock, .os-phone-bar') || !at) found.push(`${place}: ${(el.getAttribute('aria-label') || el.textContent).trim().slice(0, 40)} is out of reach`);
  }
  return found;
}, where);

/** Open one of the desktop's own apps the way a person does: from Apps, or the phone's home screen. */
async function openSystemApp(desktop, title) {
  if (await desktop.run(() => document.documentElement.dataset.layout === 'phone')) {
    await desktop.click('Home', { scope: '.os-phone-bar' });
    await desktop.click(`Open ${title}`);
  } else {
    await desktop.click('Apps', { scope: '.os-dock' });
    await desktop.click(title, { scope: '.os-drawer' });
  }
  await sleep(400);
}

/** Search opens with Command-K on a Mac and Control-K elsewhere. */
const SEARCH_KEY = process.platform === 'darwin' ? 4 : 2;

describe('Release matrix', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests', concurrency: 2 }, () => {
  it('names every control and fits, on a desktop', () => withProject({}, async (desktop) => {
    await desktop.chooseFiles('Add files to this project', [fixture('sites.csv'), fixture('survey.pdf')]);
    const found = await problems(desktop, 'project');
    await desktop.click('Agent', { scope: ':has(> .os-ws-agent-btn)' });
    await until(() => desktop.has('Set up AI providers'), 'the agent drawer');
    found.push(...await problems(desktop, 'project with agent'));
    for (const name of ['Projects', 'Agent', 'Files', 'Library', 'Apps']) {
      if (name === 'Projects') await desktop.projects();
      else await desktop.click(name, { scope: '.os-dock' });
      await sleep(400);
      found.push(...await problems(desktop, name));
      await shot(desktop, name.toLowerCase());
    }
    await desktop.click('Close Apps');
    for (const name of ['Jobs', 'Storage', 'Settings']) {
      await openSystemApp(desktop, name);
      found.push(...await problems(desktop, name));
      await shot(desktop, name.toLowerCase().replaceAll(' ', '-'));
    }
    assert.deepEqual(found, []);
  }));

  it('names every control and fits, on a phone', () => withProject({ width: 390, height: 844, mobile: true }, async (desktop) => {
    await until(() => desktop.run(() => document.documentElement.dataset.layout === 'phone'), 'the phone layout');
    const found = await problems(desktop, 'project');
    for (const name of ['Projects', 'Files', 'Agent', 'Store']) {
      await desktop.click('Home', { scope: '.os-phone-bar' });
      await desktop.click(`Open ${name}`);
      await sleep(400);
      found.push(...await problems(desktop, name));
      await shot(desktop, `phone-${name.toLowerCase()}`);
    }
    for (const name of ['Jobs', 'App Library', 'Storage', 'Settings']) {
      await openSystemApp(desktop, name);
      found.push(...await problems(desktop, name));
      await shot(desktop, `phone-${name.toLowerCase().replaceAll(' ', '-')}`);
    }
    assert.deepEqual(found, []);
  }));

  for (const [size, options, bar] of [['a small laptop', { width: 1280, height: 720 }, '.os-dock'], ['a phone', { width: 390, height: 844, mobile: true }, '.os-phone-bar']]) {
    it(`keeps every control within reach on ${size}`, () => withProject(options, async (desktop) => {
      const found = [];
      for (const name of ['Projects', 'Agent']) {
        if (name === 'Projects') await desktop.projects();
        else if (bar === '.os-dock') await desktop.click(name, { scope: bar });
        else {
          await desktop.click('Home', { scope: bar });
          await desktop.click(`Open ${name}`);
        }
        await sleep(400);
        found.push(...await covered(desktop, name));
      }
      for (const name of ['Jobs', 'Storage', 'App Library']) {
        await openSystemApp(desktop, name);
        found.push(...await covered(desktop, name));
      }
      assert.deepEqual(found, []);
    }));
  }

  it('goes everywhere with the keyboard alone', () => withProject({}, async (desktop) => {
    /** Press Tab until the control with this name has the focus. */
    const tabTo = async (name) => {
      const seen = [];
      for (let i = 0; i < 80; i += 1) {
        await desktop.key('Tab');
        const at = await desktop.run(() => { const el = document.activeElement; return { name: (el.getAttribute('aria-label') || el.textContent).replace(/\s+/g, ' ').trim(), ring: el.matches(':focus-visible') }; });
        seen.push(at.name.slice(0, 30));
        if (at.name === name) { assert.ok(at.ring, `${name} shows its focus`); return; }
      }
      throw new Error(`Tab never reached ${name}, only: ${seen.join(' | ')}`);
    };
    // The new document is in a frame and uses Tab itself. One shortcut leads out of it.
    const notes = await desktop.app('notes');
    await notes.type('.cm-content', ' typed');
    await notes.run(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', key: 'g', ctrlKey: true, altKey: true, bubbles: true })));
    await until(() => desktop.run(() => document.activeElement?.closest('.os-dock') && document.activeElement.matches(':focus-visible')), 'the focus to come to the dock');
    await tabTo('Library');
    await desktop.key('Enter');
    await until(() => desktop.run(() => document.querySelector('.os-lib')?.checkVisibility()), 'the App Library');
    await tabTo('Install from file…').catch(async () => tabTo('Install from file'));
    await desktop.key('g', { code: 'KeyG', modifiers: 3 }); // Past the many apps of the library.
    await tabTo('Agent');
    await desktop.key('Enter');
    await until(() => desktop.has('Set up AI providers'), 'the Agent');
    await desktop.key('g', { code: 'KeyG', modifiers: 3 });
    await tabTo('Projects');
    await desktop.key('Enter');
    await until(() => desktop.run(() => document.querySelector('.os-window.is-focused')?.dataset.windowId === 'project'), 'the project');
    await desktop.key('k', { code: 'KeyK', modifiers: SEARCH_KEY });
    await until(() => desktop.run(() => document.activeElement?.matches('input')), 'search from its shortcut');
    await desktop.page.send('Input.insertText', { text: 'Jobs' });
    await until(() => desktop.run(() => document.querySelector('.os-search-row')?.textContent.includes('Jobs')), 'the result');
    await desktop.key('Enter');
    await desktop.sees('Start a workflow');
    await desktop.key('k', { code: 'KeyK', modifiers: SEARCH_KEY });
    await until(() => desktop.run(() => document.activeElement?.matches('input')), 'search again');
    await desktop.key('Escape');
    await until(() => desktop.run(() => !document.querySelector('.os-search-row')?.checkVisibility()), 'Escape to close it');
  }));

  it('does what was pressed in the dock before the desktop had started', () => withProject({}, async (desktop) => {
    // Deferred scripts have run by DOMContentLoaded, and the desktop is still reading its storage.
    await desktop.page.send('Page.enable'); // Without it Chrome does not run the script below.
    const { identifier } = await desktop.page.send('Page.addScriptToEvaluateOnNewDocument', { source: `document.addEventListener('DOMContentLoaded', () => {
      if (self === top) document.querySelector('[data-dock-action="search"]').click();
    })` });
    await desktop.goto('/');
    await until(() => desktop.run(() => document.activeElement?.matches('.os-search-box')), 'search');
    await desktop.page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }));

  it('keeps typing in Apps while an app behind it finishes loading', () => withProject({}, async (desktop) => {
    const typing = () => desktop.run(() => document.activeElement?.matches('.os-drawer .os-search-input'));
    await desktop.click('Apps', { scope: '.os-dock' });
    assert.ok(await typing(), 'the cursor is in the search at once');
    await desktop.run(() => document.querySelector('.os-app-frame').focus());
    await until(typing, 'the search to have the focus again');
  }));

  it('keeps typing in search while an app behind it finishes loading', () => withProject({}, async (desktop) => {
    await (await desktop.app('notes')).sees('New research note');
    await desktop.click('Search', { scope: '.os-dock' });
    await until(() => desktop.run(() => document.activeElement?.matches('.os-search-box')), 'search');
    await desktop.run(() => document.querySelector('.os-app-frame').focus());
    await until(() => desktop.run(() => document.activeElement?.matches('.os-search-box')), 'search to have the focus again');
    await desktop.page.send('Input.insertText', { text: 'Jobs' });
    assert.equal(await desktop.run(() => document.querySelector('.os-search-box').value), 'Jobs');
  }));

  it('keeps typing to the Agent while an app finishes loading, until the app is clicked', () => withProject({}, async (desktop) => {
    await (await desktop.app('notes')).sees('New research note');
    await desktop.click('Agent', { scope: '.os-ws-tab-tools' });
    const typing = () => desktop.run(() => document.activeElement?.matches('.wb-textarea'));
    await until(() => desktop.run(() => { const field = document.querySelector('.wb-textarea'); field?.focus(); return document.activeElement === field && Boolean(field); }), 'the message field');
    await sleep(5500); // Looking inside the app counts as a click in it for five seconds.
    await desktop.run(() => document.querySelector('.os-app-frame').focus());
    await until(typing, 'the message field to have the focus again');
    await desktop.page.send('Input.insertText', { text: 'Write' });
    assert.equal(await desktop.run(() => document.querySelector('.wb-textarea').value), 'Write');
    const at = await desktop.run(() => { const r = document.querySelector('.os-app-frame').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await desktop.page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    for (const type of ['mousePressed', 'mouseReleased']) await desktop.page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    await until(async () => !(await typing()), 'the app to take the keyboard');
    await sleep(300);
    assert.equal(await typing(), false, 'and keep it');
  }));

  it('plays built-in games from their links without a network', async () => {
    const desktop = await openDesktop(chromePath);
    try {
      await desktop.skipIntro();
      await desktop.offlineReady();
      await desktop.offline(true);
      for (const slug of ['chess', 'ludo', 'jigsaw-studio']) {
        await desktop.goto(`/apps/${slug}`);
        await until(() => desktop.run((s) => {
          const frame = document.querySelector(`.os-window[data-slug="${s}"] iframe`);
          return Boolean(frame?.checkVisibility() && frame.dataset.phyKit === 'true');
        }, slug), `${slug}, offline`, 15_000);
      }
    } finally {
      await desktop.close();
    }
  });
});
