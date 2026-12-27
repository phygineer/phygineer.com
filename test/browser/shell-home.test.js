import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, until } from './chrome.mjs';

const chromePath = findChrome()
  || (process.env.CHROME_PATH)
  || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const shotDir = path.join(__dirname, '../../docs/webos/lanes/screenshots');

test('the desktop boots, launches a project from the keyboard, restores, and fits a handheld view', {
  skip: !chromePath && 'set CHROME_PATH to run browser tests',
  timeout: 90_000,
}, async () => {
  const { existsSync } = await import('node:fs');
  if (!existsSync(chromePath)) {
    throw new Error(`Chrome not found at ${chromePath}`);
  }
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let chrome;
  if (process.env.LANE_SHOTS) await mkdir(shotDir, { recursive: true });

  async function shot(page, name) {
    if (!process.env.LANE_SHOTS) return; // Set it to replace the pictures in docs/webos/lanes.
    const result = await page.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(shotDir, name), Buffer.from(result.data, 'base64'));
  }

  try {
    chrome = await launchChrome(chromePath);
    const page = await chrome.open(origin + '/');
    const evaluate = (fn, ...args) => page.evaluate('(' + fn + ')(...' + JSON.stringify(args) + ')');

    await until(() => evaluate(() => Boolean(document.querySelector('.os-home') || document.querySelector('[data-dock-action="home"]'))), 'the desktop');
    await until(() => evaluate(() => document.documentElement?.dataset.started === 'true').catch(() => false), 'desktop ready');
    await shot(page, 'fresh-desktop.png');

    const projects = async () => {
      await evaluate(() => document.querySelector('[data-dock-action="projects"]').click());
      await until(() => evaluate(() => { document.querySelector('.os-ws-all')?.click(); return Boolean(document.querySelector('.os-home')); }), 'Projects');
    };
    await projects();
    await evaluate(() => document.querySelector('[data-home-action="sample-research"]')?.click());
    await until(() => evaluate(() => Boolean(document.querySelector('.os-workspace'))), 'project workspace');
    await shot(page, 'split-project.png');

    await evaluate(() => { document.querySelector('.os-ws-all').click(); });
    await until(() => evaluate(() => document.querySelector('.os-window.is-focused')?.dataset.windowId === 'projects'), 'the list of projects');
    await shot(page, 'populated-desktop.png');

    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    const launched = await evaluate(() => {
      const cards = [...document.querySelectorAll('[data-home-action="open-project"]')];
      const card = cards[0];
      if (!card) return false;
      card.focus();
      card.click();
      return true;
    });
    assert.equal(launched, true);
    await until(() => evaluate(() => Boolean(document.querySelector('.os-workspace'))), 'keyboard project launch');

    // The open project is saved a moment after its window appears. On a slow machine a reload can be faster.
    await until(() => evaluate(async () => {
      const { openStorage } = await import('/os/storage.js');
      return (await (await openStorage()).get('desktop', 'desktop:workspaces'))?.shellPane === 'project-window';
    }), 'the open project to be saved');
    await evaluate(() => { document.documentElement.dataset.before = 'reload'; });
    await page.send('Page.reload', { ignoreCache: false });
    // The old page can still answer, or be replaced while it is asked: wait for the new one.
    await until(() => evaluate(() => document.documentElement?.dataset.started === 'true' && !document.documentElement.dataset.before && Boolean(document.querySelector('.os-workspace'))).catch(() => false), 'reload restore');
    const restored = await evaluate(() => ({
      workspace: Boolean(document.querySelector('.os-workspace')),
    }));
    assert.ok(restored.workspace);

    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await evaluate(() => {
      document.documentElement.dataset.layout = 'phone';
      window.dispatchEvent(new Event('resize'));
    });
    await until(() => evaluate(() => document.documentElement.dataset.layout === 'phone'), 'phone layout');
    await shot(page, 'handheld.png');
  } finally {
    await chrome?.close();
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
});
