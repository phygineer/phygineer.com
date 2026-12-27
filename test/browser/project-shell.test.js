/* Home and the project workspace with real apps in the tabs, using only what a person can see and press. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { findChrome, sleep, until } from './chrome.mjs';
import { openDesktop } from './desktop.mjs';

const chromePath = findChrome();
const shots = process.env.WEBOS_SHOTS; // Set to a folder to keep screenshots.
const shot = async (desktop, name) => { if (shots) { await sleep(400); await desktop.screenshot(path.join(shots, `${name}.png`)); } };

export const tabs = (desktop) => desktop.run(() => [...document.querySelectorAll('.os-tab-frame')].filter((el) => el.checkVisibility()).map((el) => ({
  side: el.dataset.side, name: el.getAttribute('aria-label'), started: el.querySelector('iframe')?.dataset.phyKit === 'true', problem: el.dataset.placeholder,
})));
const started = (desktop, n) => until(async () => { const open = await tabs(desktop); return open.length === n && open.every((t) => t.started) && open; }, `${n} documents to start`);

async function fresh(options, use) {
  const desktop = await openDesktop(chromePath, options);
  try {
    await desktop.skipIntro();
    await use(desktop).catch(async (error) => {
      if (shots) await desktop.screenshot(path.join(shots, `failed-${process.pid}-${Date.now()}.png`));
      throw error;
    });
  } finally {
    await desktop.close();
  }
}

describe('Home and projects', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests', concurrency: 3 }, () => {
  it('starts the sample project with its note and PDF side by side, and brings both back offline', () => fresh({}, async (desktop) => {
    await shot(desktop, 'home-first-visit');
    await desktop.click('Start sample research project');
    const open = await started(desktop, 2);
    assert.deepEqual(open.map((t) => [t.side, t.name]), [['primary', 'brief.md'], ['secondary', 'sample.pdf']]);
    await shot(desktop, 'project-split');
    await desktop.offlineReady();
    await desktop.offline(true);
    await desktop.page.send('Page.reload');
    assert.deepEqual((await started(desktop, 2)).map((t) => t.name), ['brief.md', 'sample.pdf']);
  }));

  it('opens the project’s PDF from the link in its note, and makes no note of that name', () => fresh({}, async (desktop) => {
    await desktop.click('Start sample research project');
    await started(desktop, 2);
    await desktop.click('Close sample.pdf');
    const notes = await desktop.app('notes');
    const press = () => until(() => notes.run(() => {
      const link = [...document.querySelectorAll('.wiki')].find((el) => el.dataset.note === 'sources/sample.pdf' && el.checkVisibility());
      link?.scrollIntoView();
      const box = link?.getBoundingClientRect();
      if (!box?.width) return false;
      for (const type of ['mousedown', 'mouseup', 'click']) link.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: box.x + 5, clientY: box.y + 5 }));
      return link.className;
    }), 'the link');
    assert.doesNotMatch(await press(), /missing/);
    const open = await started(desktop, 2);
    assert.deepEqual(open.map((t) => [t.side, t.name]), [['primary', 'brief.md'], ['secondary', 'sample.pdf']]);
    await shot(desktop, 'note-link-to-pdf');
    await press(); // The PDF is open already: it stays the only one.
    await sleep(500);
    assert.equal((await tabs(desktop)).length, 2);
    const made = await desktop.run(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      return (await createFs(await openStorage()).search('sample.pdf')).map((entry) => entry.path);
    });
    assert.deepEqual(made, ['/Projects/Research/sources/sample.pdf']);
  }));

  it('reaches a used project from Home with the keyboard in two actions', () => fresh({}, async (desktop) => {
    await desktop.click('Start sample research project');
    await started(desktop, 2);
    await desktop.click('Home');
    await until(() => desktop.has('Open project Sample Research'), 'the project on Home');
    await shot(desktop, 'home-with-project');
    await desktop.run(() => document.querySelector('[data-dock-action="project-switcher"]').focus());
    await desktop.key('Enter');
    await until(() => desktop.run(() => document.activeElement.matches('.os-project-switcher-item')), 'the switcher list');
    await desktop.key('Enter');
    await started(desktop, 2);
  }));

  it('shows an app opened from search instead of leaving it behind Home', () => fresh({}, async (desktop) => {
    await desktop.click('Search');
    await desktop.page.send('Input.insertText', { text: 'chess' });
    await until(() => desktop.run(() => document.querySelector('.os-search-title')?.textContent === 'Chess'), 'chess in the results');
    await desktop.key('Enter');
    await until(() => desktop.run(() => document.querySelector('.os-window[data-slug="chess"]')?.checkVisibility({ visibilityProperty: true })), 'chess in view');
    await desktop.click('Home');
    await desktop.sees('Recent documents');
    assert.equal(await desktop.run(() => location.pathname), '/');
  }));

  it('keeps each project’s windows apart, and closed tabs closed', () => fresh({}, async (desktop) => {
    await desktop.click('Start sample research project');
    await started(desktop, 2);
    await desktop.click('Close sample.pdf');
    await desktop.click('Close brief.md');
    await desktop.sees('Choose a file to open it here');
    await desktop.click('Home');
    await desktop.click('New document');
    assert.deepEqual((await started(desktop, 1)).map((t) => t.name), ['brief.md']);
    await desktop.click('Project switcher');
    await desktop.click('Sample Research');
    await desktop.sees('Choose a file to open it here');
  }));

  it('offers a way back when a file in a tab is gone', () => fresh({}, async (desktop) => {
    await desktop.click('Start sample research project');
    await started(desktop, 2);
    await desktop.run(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      await createFs(await openStorage()).remove('/Projects/Research/brief.md');
    });
    await desktop.page.send('Page.reload');
    await until(async () => (await tabs(desktop)).some((t) => t.problem === 'moved-file'), 'the missing file message');
    await desktop.click('Look in Files');
    await until(() => desktop.run(() => Boolean(document.querySelector('.os-shell .os-files')?.checkVisibility())), 'Files');
    await shot(desktop, 'files-pane');
  }));

  it('works on a phone, one view at a time', () => fresh({ width: 390, height: 844, mobile: true }, async (desktop) => {
    await shot(desktop, 'phone-home');
    await desktop.click('Start sample research project');
    await started(desktop, 1);
    await shot(desktop, 'phone-document');
    await desktop.click('Files in project');
    await desktop.click('sources');
    await desktop.click('sample.pdf');
    await until(async () => (await tabs(desktop)).some((t) => t.name === 'sample.pdf' && t.started), 'the PDF');
    const [content, view] = await desktop.run(() => [document.documentElement.scrollWidth, innerWidth]);
    assert.ok(content <= view);
    await desktop.click('Files');
    await until(() => desktop.run(() => Boolean(document.querySelector('.os-shell .os-files')?.checkVisibility())), 'Files');
  }));
});
