/* Each board game opens its guide, starts, and fits a phone and a desktop window. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, until } from './chrome.mjs';

const chromePath = findChrome();
const GAMES = ['backgammon', 'battleship', 'catan', 'checkers', 'chess', 'cluedo', 'go', 'monopoly', 'risk', 'scrabble'];
const SIZES = [[390, 844], [1280, 800]];
// A desktop window can be any shape, so the board is also checked at the sizes in between.
const WINDOWS = [[390, 700], [600, 500], [790, 530], [790, 760], [900, 600], [1000, 560], [700, 1000]];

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
        // Inside a drawing, "2px" means two of its own units, which can be wider than a whole space.
        const rings = await page.evaluate(`[...document.querySelectorAll('.screen.active svg [tabindex]')].map((n) => {
          n.focus({ focusVisible: true });
          const style = getComputedStyle(n);
          return style.outlineStyle === 'none' ? 0 : (parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)) * n.getScreenCTM().a;
        })`);
        assert.ok(Math.max(0, ...rings) < 12, `the focus ring is ${Math.max(0, ...rings)}px`);
        // Two drawings sharing an id: the second one's paint resolves to the first, which may be hidden.
        assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('svg defs [id]')].map((n) => n.id).filter((id, i, all) => all.indexOf(id) !== i)`), [], 'paint names are unique');
        // A gradient or pattern in a hidden drawing paints nothing, so each one used must be in a visible one.
        assert.deepEqual(await page.evaluate(`[...new Set([...document.querySelectorAll('.screen.active svg [fill^="url("], .screen.active svg [stroke^="url("]')]
          .flatMap((n) => [n.getAttribute('fill'), n.getAttribute('stroke')]).map((v) => /^url\\(["']?#([^"')]+)/.exec(v || '')?.[1]).filter(Boolean))]
          .filter((id) => { const n = document.getElementById(id); return !n || !n.closest('svg').getClientRects().length; })`), [], 'every paint is visible');
        assert.deepEqual(await page.evaluate('problems'), []);
      }
      if (game === 'battleship') { // The fleet goes down before there is a board to fire at.
        await page.evaluate(`document.querySelectorAll('.screen.active button').forEach((b) => /Random/.test(b.textContent) && b.click())`);
        await page.evaluate(`[...document.querySelectorAll('.screen.active button')].find((b) => /Ready/.test(b.textContent)).click()`);
        await until(() => page.evaluate(`Boolean(document.querySelector('#screen-game.active'))`), 'the battle');
      }
      if (game === 'catan') { // Real clicks, on the glow itself: first a corner, then a road beside it.
        const tap = async (find) => {
          const [x, y] = await page.evaluate(`(() => { const n = ${find}; const b = n.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
          for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
        };
        const says = (text) => until(() => page.evaluate(`document.querySelector('#tray-sub').textContent.includes('${text}')`), text);
        await says('corner');
        await tap(`document.querySelectorAll('#board-hl circle')[41]`);
        await says('road');
        await tap(`document.querySelector('#board-hl line')`);
        await until(() => page.evaluate(`/placed a road|road/.test(document.querySelector('#log').textContent) && !document.querySelector('#tray-sub').textContent.includes('glowing path')`), 'the road');
      }
      for (const [width, height] of WINDOWS) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        // Backgammon turns its board in a resize observer, so give a wrong layout a moment to settle.
        const look = () => page.evaluate(`(() => {
          const box = (n) => n.getBoundingClientRect();
          const board = [...document.querySelectorAll('#screen-game .stage svg')].sort((a, b) => box(b).width * box(b).height - box(a).width * box(a).height)[0];
          const b = box(board);
          const covered = [...document.querySelectorAll('#screen-game .bar, #screen-game .side > *, #phases')].filter((n) => {
            const p = box(n);
            return Math.min(p.right, b.right) - Math.max(p.left, b.left) > 3 && Math.min(p.bottom, b.bottom) - Math.max(p.top, b.top) > 3;
          }).map((n) => n.id || n.className);
          return innerWidth === ${width} && { covered, size: Math.round(Math.max(b.width, b.height)) };
        })()`);
        const good = (at) => at && !at.covered.length && at.size >= 280;
        await until(async () => good(await look()), 'the layout', 1500).catch(() => {});
        const at = await look();
        assert.ok(good(at), `the board at ${width}x${height}: ${JSON.stringify(at)}`);
      }
      await page.close();
    });
  }
});
