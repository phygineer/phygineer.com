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

describe('Desktop and projects', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests', concurrency: 3 }, () => {
  it('lands on the desktop, and opens apps from Apps, search and their icons with a project open', () => fresh({}, async (desktop) => {
    const front = () => desktop.run(() => document.querySelector('.os-window.is-focused')?.dataset.windowId ?? null);
    /** The window is in front of everything at its own middle. */
    const seen = (id) => until(() => desktop.run((at) => {
      const win = document.querySelector(`.os-window[data-window-id="${at}"]`);
      const box = win?.getBoundingClientRect();
      return Boolean(box?.width) && win.contains(document.elementFromPoint(box.x + box.width / 2, box.y + 60));
    }, id), `${id} in view`);
    assert.equal(await front(), null);
    await shot(desktop, 'desktop-first-visit');
    await desktop.projects();
    await desktop.click('Start sample research project');
    await started(desktop, 2);
    await seen('project');

    await desktop.click('Apps', { scope: '.os-dock' });
    await until(() => desktop.run(() => document.querySelector('.os-drawer-body').getBoundingClientRect().bottom <= document.querySelector('.os-dock').getBoundingClientRect().top + 1), 'the launcher clear of the dock');
    assert.equal(await desktop.has('Open Chess'), false, 'only what was added from the Store is listed');
    await shot(desktop, 'apps-first-visit');
    for (const title of ['Chess', 'Checkers']) {
      await until(() => desktop.run(() => Boolean(document.querySelector('.os-drawer-overlay:not([hidden]) .os-search-input:focus'))), 'the search in Apps');
      await desktop.page.send('Input.insertText', { text: title });
      await desktop.click(`See ${title} in the Store`);
      await desktop.click('Subscribe', { scope: '.os-store-detail-actions' });
      await until(() => desktop.has('Open', { scope: '.os-store-detail-actions' }), `${title} to be added`);
      assert.equal(await desktop.run((name) => Boolean(document.querySelector(`.os-window[data-window-id="${name}"]`)), title.toLowerCase()), false, 'finding an app does not open it');
      await desktop.click('Apps', { scope: '.os-dock' });
    }
    await shot(desktop, 'apps');
    await desktop.click('Open Chess');
    await seen('chess');
    await desktop.click('Apps', { scope: '.os-dock' });
    await desktop.page.send('Input.insertText', { text: 'check' });
    await desktop.key('Enter');
    await seen('checkers');

    await desktop.click('Projects', { scope: '.os-dock' });
    await seen('project');
    await desktop.click('Search', { scope: '.os-dock' });
    await desktop.page.send('Input.insertText', { text: 'chess' });
    await until(() => desktop.run(() => document.querySelector('.os-search-title')?.textContent === 'Chess'), 'chess in the results');
    await desktop.key('Enter');
    await seen('chess');
    await desktop.click('Home', { scope: '.os-dock' });
    await until(async () => await front() === null, 'the desktop');
  }));

  it('opens Projects, the project, the Agent, Files and the Library as windows', () => fresh({}, async (desktop) => {
    await desktop.projects();
    await desktop.click('Start sample research project');
    await started(desktop, 2);
    for (const name of ['Agent', 'Files', 'Library']) await desktop.click(name, { scope: '.os-dock' });
    const ids = () => desktop.run(() => [...document.querySelectorAll('.os-window')].filter((win) => win.querySelector('.os-titlebar, [class*=titlebar]')).map((win) => win.dataset.windowId).sort());
    await until(async () => (await ids()).length === 5, 'five windows');
    assert.deepEqual(await ids(), ['agent-workbench', 'library', 'os-files', 'project', 'projects']);
  }));

  it('exports everything as a ZIP, and formats only after the word is typed', () => fresh({}, async (desktop) => {
    await desktop.projects();
    await desktop.click('Start sample research project');
    await started(desktop, 2);
    const names = await desktop.run(async () => {
      const [{ openStorage }, { createFs }, { openOpfsBlobStore }, { exportEntries }] = await Promise.all(['storage', 'fs', 'opfs-blobs', 'export-zip'].map((name) => import(`/os/${name}.js`)));
      const [store, blobs] = [await openStorage(), await openOpfsBlobStore()];
      const found = [];
      for await (const { name } of exportEntries({ store, blobs, fs: createFs(store, { blobs }) })) found.push(name);
      return found;
    });
    for (const name of ['Files/Projects/Research/brief.md', 'Files/Projects/Research/sources/sample.pdf', 'Desktop.phybackup']) assert.ok(names.includes(name), name);

    await desktop.page.send('Page.navigate', { url: await desktop.run(() => `${location.origin}/os/format.html`) });
    await desktop.sees('Nothing was deleted here');
    await desktop.goto('/');
    await started(desktop, 2);
    await desktop.click('Settings', { scope: '.os-dock' });
    await desktop.click('Backup', { scope: '.os-window.is-focused' });
    await desktop.click('Format…');
    assert.equal(await desktop.run(() => document.querySelector('.os-format-dialog [type=submit]').disabled), true);
    await shot(desktop, 'format');
    await desktop.page.send('Input.insertText', { text: 'format' });
    await desktop.click('Delete everything');
    await desktop.sees('Phygineer is empty', 20_000);
    assert.deepEqual(await desktop.run(async () => {
      const files = [];
      for await (const name of (await navigator.storage.getDirectory()).keys()) files.push(name);
      return [(await indexedDB.databases()).length, files.length, (await caches.keys()).length, localStorage.length, (await navigator.serviceWorker.getRegistrations()).length];
    }), [0, 0, 0, 0, 0]);
    await desktop.click('Start fresh');
    await desktop.skipIntro();
    await desktop.projects();
    await desktop.sees('No projects yet');
  }));

  it('starts the sample project with its note and PDF side by side, and brings both back offline', () => fresh({}, async (desktop) => {
    await desktop.projects();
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
    await desktop.projects();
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

  it('reaches a used project from the desktop with the keyboard', () => fresh({}, async (desktop) => {
    await desktop.projects();
    await desktop.click('Start sample research project');
    await started(desktop, 2);
    await desktop.projects();
    await until(() => desktop.has('Open project Sample Research'), 'the project in the list');
    await shot(desktop, 'projects-with-project');
    await desktop.click('Home', { scope: '.os-dock' });
    await desktop.run(() => document.querySelector('[data-dock-action="projects"]').focus());
    await desktop.key('Enter');
    await started(desktop, 2);
  }));

  it('keeps each project’s windows apart, and closed tabs closed', () => fresh({}, async (desktop) => {
    await desktop.projects();
    await desktop.click('Start sample research project');
    await started(desktop, 2);
    await desktop.click('Close sample.pdf');
    await desktop.click('Close brief.md');
    await desktop.sees('Choose a file to open it here');
    await desktop.projects();
    await desktop.click('New document');
    assert.deepEqual((await started(desktop, 1)).map((t) => t.name), ['brief.md']);
    await desktop.projects();
    await desktop.click('Open project Sample Research');
    await desktop.sees('Choose a file to open it here');
  }));

  it('offers a way back when a file in a tab is gone', () => fresh({}, async (desktop) => {
    await desktop.projects();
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
    await until(() => desktop.run(() => Boolean(document.querySelector('.os-window .os-files')?.checkVisibility())), 'Files');
    await shot(desktop, 'files-pane');
  }));

  it('resizes and folds the panes, and keeps that', () => fresh({}, async (desktop) => {
    const { run, click } = desktop;
    const width = (selector) => run((s) => { const node = document.querySelector(s); return node ? Math.round(node.getBoundingClientRect().width) : 0; }, selector);
    const drag = async (label, by) => {
      const at = await run((name) => { const r = document.querySelector(`.os-divider[aria-label="${name}"]`).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, label);
      const mouse = (type, x) => desktop.page.send('Input.dispatchMouseEvent', { type, x, y: at.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
      await mouse('mousePressed', at.x);
      await sleep(100); // A frame later the documents let the pointer through.
      for (const part of [0.5, 1]) await mouse('mouseMoved', at.x + by * part);
      await mouse('mouseReleased', at.x + by);
    };
    await desktop.projects();
    await click('Start sample research project');
    await started(desktop, 2);
    const files = await width('.os-ws-sidebar');
    await drag('Width of the file list', 80);
    assert.equal(await width('.os-ws-sidebar'), files + 80);
    if (!(await width('.os-ws-detail'))) await click('Agent', { scope: '.os-ws-tab-tools' });
    await until(async () => (await width('.os-ws-detail')) > 0, 'the agent');
    const agent = await width('.os-ws-detail');
    await drag('Width of the agent', -60); // Over the frames of the documents.
    assert.equal(await width('.os-ws-detail'), agent + 60);
    await drag('Width of the file list', -(files + 60));
    await until(async () => (await width('.os-ws-sidebar')) === 0, 'the files folded away');
    await shot(desktop, 'panes-folded');
    await click('Show files');
    assert.equal(await width('.os-ws-sidebar'), files + 80, 'it comes back as wide as it was');
    await drag('Width of the agent', agent + 40);
    await until(async () => (await width('.os-ws-detail')) === 0, 'the agent folded away');
    assert.deepEqual(await run(() => JSON.parse(localStorage.getItem('phygineer:project-panes'))), { files: files + 80, agent: agent + 60, filesOff: false });
  }));

  it('resizes and folds the panes of Notes', () => fresh({}, async (desktop) => {
    await desktop.page.send('Page.navigate', { url: `${await desktop.run(() => location.origin)}/apps/notes` });
    const notes = await desktop.app('notes');
    await until(() => notes.run(() => document.querySelector('.edge[data-side="left"]')?.getClientRects().length && document.querySelector('.left')?.offsetWidth > 0), 'the panes');
    const width = (side) => notes.run((name) => document.querySelector(`.${name}`).offsetWidth, side);
    const before = await width('left');
    const drag = (side, by) => notes.run((name, dx) => {
      const bar = document.querySelector(`.edge[data-side="${name}"]`);
      bar.setPointerCapture = () => {}; // There is no real pointer behind these events.
      const { x } = bar.getBoundingClientRect();
      const send = (type, clientX) => bar.dispatchEvent(new PointerEvent(type, { clientX, pointerId: 1, button: 0, bubbles: true, cancelable: true }));
      send('pointerdown', x);
      send('pointermove', x + dx);
      send('pointerup', x + dx);
    }, side, by);
    await drag('left', 50);
    assert.equal(await width('left'), before + 50);
    await drag('left', -400);
    assert.equal(await width('left'), 0, 'folded away');
    await notes.run(() => document.querySelector('#toggle-left').click());
    assert.equal(await width('left'), before + 50, 'it comes back as wide as it was');
    if (await width('right')) {
      const right = await width('right');
      await drag('right', -40);
      assert.equal(await width('right'), right + 40);
    }
    await shot(desktop, 'notes-panes');
  }));

  it('starts a new chat when the project is closed', () => fresh({}, async (desktop) => {
    const { run, click } = desktop;
    await run(() => localStorage.setItem('phygineer-agent-demo', '1')); // Offer the scripted provider.
    await desktop.page.send('Page.reload');
    await sleep(500);
    await until(() => run(() => Boolean(document.querySelector('.os-dock'))), 'the desktop');
    await desktop.projects();
    await click('Start sample research project');
    await started(desktop, 2);
    await click('Agent', { scope: '.os-dock' });
    await until(() => run(() => {
      const list = document.querySelector('.os-window .wb-root [aria-label="Model"]');
      const demo = [...(list?.options ?? [])].find((option) => option.value.startsWith('demo|'));
      if (!demo) return false;
      list.value = demo.value;
      list.dispatchEvent(new Event('change'));
      return true;
    }), 'the scripted model');
    assert.match(await run(() => document.querySelector('.wb-chips')?.innerText ?? ''), /brief\.md/, 'the open document goes with the message');
    await until(() => run(() => { const field = document.querySelector('.wb-textarea'); field.focus(); return document.activeElement === field; }), 'the message field');
    await desktop.page.send('Input.insertText', { text: 'Summarize the brief' });
    await click('Send', { scope: '.wb-root' });
    await until(() => run(() => document.querySelector('.wb-run')?.dataset.status === 'completed'), 'the answer');
    await shot(desktop, 'agent-window');
    await run(() => document.querySelector('.os-window[data-window-id="project"] .os-window-btn-close, .os-window[data-window-id="project"] [aria-label^="Close"]').click());
    await until(() => run(() => !document.querySelector('.os-window[data-window-id="project"]') && !document.querySelector('.wb-run') && document.querySelector('.wb-recent')), 'a new chat, with the earlier one to go back to');
    assert.equal(await run(() => document.querySelector('.wb-chips')), null, 'and nothing attached');
    await shot(desktop, 'agent-after-close');
  }));

  it('works on a phone, one view at a time', () => fresh({ width: 390, height: 844, mobile: true }, async (desktop) => {
    await shot(desktop, 'phone-home');
    await desktop.projects();
    await desktop.click('Start sample research project');
    await started(desktop, 1);
    await shot(desktop, 'phone-document');
    await desktop.click('Files in project');
    await desktop.click('sources');
    await desktop.click('sample.pdf');
    await until(async () => (await tabs(desktop)).some((t) => t.name === 'sample.pdf' && t.started), 'the PDF');
    const [content, view] = await desktop.run(() => [document.documentElement.scrollWidth, innerWidth]);
    assert.ok(content <= view);
    await desktop.click('Home', { scope: '.os-phone-bar' });
    await desktop.click('Files', { scope: '.os-phone-bar' });
    await until(() => desktop.run(() => Boolean(document.querySelector('.os-window .os-files')?.checkVisibility())), 'Files');
  }));

  it('reaches everything in Projects, in a small window and with many projects', () => fresh({ width: 1100, height: 640 }, async (desktop) => {
    await desktop.projects();
    await desktop.click('Start sample research project');
    await started(desktop, 2); // Its project is saved by then.
    await desktop.run(async () => {
      const [{ openStorage }, { createWorkspaces }] = await Promise.all([import('/os/storage.js'), import('/os/workspaces.js')]);
      const workspaces = await createWorkspaces({ store: await openStorage() });
      for (let n = 1; n <= 24; n += 1) await workspaces.create({ name: `Project ${n}`, roots: [`/Projects/P${n}`] });
    });
    await desktop.projects();
    await until(() => desktop.has('Open project Project 1'), 'the new projects');
    const inside = await desktop.run(() => {
      const list = document.querySelector('.os-home-scroll');
      list.scrollTop = list.scrollHeight;
      const end = [...list.querySelectorAll('.os-home-card')].at(-1).getBoundingClientRect();
      return { scrolls: list.scrollHeight > list.clientHeight, end: end.bottom, window: list.closest('.os-window').getBoundingClientRect().bottom };
    });
    assert.ok(inside.scrolls && inside.end <= inside.window, JSON.stringify(inside));
    await desktop.fill('Search projects', 'project 17');
    await until(() => desktop.run(() => document.querySelectorAll('.os-home-card').length === 1), 'the match alone');
    await desktop.click('More for Project 17');
    await desktop.click('Rename…');
    await desktop.fill('Project name', 'Garden project 17');
    await desktop.click('Rename');
    await until(() => desktop.has('Open project Garden project 17'), 'the new name');
    await desktop.click('More for Garden project 17');
    await desktop.click('Remove from list…');
    await desktop.click('Remove');
    await desktop.sees('Nothing found');
    await desktop.click('Samples');
    await desktop.sees('Reset samples');
    // From the open project, “All projects” shows the projects and not the samples again.
    await desktop.run(() => document.querySelector('.os-ws-all').click());
    await until(() => desktop.has('Open project Sample Research'), 'the projects');
  }));

  it('scrolls to the end of Jobs and Storage in a small window', () => fresh({ width: 1100, height: 560 }, async (desktop) => {
    await desktop.click('Apps', { scope: '.os-dock' });
    await desktop.click('Storage', { scope: '.os-drawer' });
    await until(() => desktop.run(() => {
      const pane = document.querySelector('.os-window.is-focused .os-pane-window');
      return pane && pane.clientHeight <= pane.closest('.os-window-body').clientHeight && pane.scrollHeight > pane.clientHeight;
    }), 'a pane that scrolls');
  }));
});
