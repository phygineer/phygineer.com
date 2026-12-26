/* Each board game opens its guide, starts, and fits a phone and a desktop window. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, until } from './chrome.mjs';

const chromePath = findChrome();
const GAMES = ['backgammon', 'battleship', 'catan', 'checkers', 'chess', 'cluedo', 'go', 'monopoly', 'risk', 'scrabble'];
const SIZES = [[390, 844], [1280, 800]];

describe('Board games', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests' }, () => {
  let server;
  let chrome;
  before(async () => {
    server = createApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    chrome = await launchChrome(chromePath);
  });
  after(async () => {
    await chrome?.close();
    server?.closeAllConnections();
    server?.close();
  });

  for (const game of GAMES) {
    it(`${game} starts and fits`, async () => {
      const page = await chrome.open('about:blank');
      await page.send('Page.enable');
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.problems = [];
        addEventListener('error', (e) => problems.push(e.message));
        addEventListener('unhandledrejection', (e) => problems.push(String(e.reason)));` });
      for (const [width, height] of SIZES) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        // A new query each time, so the page really loads again.
        await page.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/experiments/${game}/sim/index.html?w=${width}` });
        const fits = async (where) => assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('.screen.active, .screen.active .bar, .screen.active .bar button')]
          .filter((n) => n.getBoundingClientRect().right > ${width} + 1).map((n) => n.id || n.className)`), [], `${where} fits ${width}px`);
        await until(() => page.evaluate(`location.search === '?w=${width}' && Boolean(document.querySelector('.gh'))`), 'the page');
        await page.evaluate(`document.querySelector('[data-help]').click()`);
        assert.equal(await page.evaluate(`document.querySelector('.gh').open`), true, 'the guide opens');
        await page.evaluate(`document.querySelector('.gh').close()`);
        await fits('the setup');
        await page.evaluate(`document.querySelector('#btn-start').click()`);
        await until(() => page.evaluate(`!document.querySelector('#screen-setup').classList.contains('active')`), 'the game');
        await fits('the game');
        assert.deepEqual(await page.evaluate('problems'), []);
      }
      await page.close();
    });
  }
});
