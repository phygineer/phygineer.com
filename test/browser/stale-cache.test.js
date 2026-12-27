/*
 * The live host serves public/ itself, and once told browsers to keep scripts for 7 days. A browser that kept
 * files of an earlier release must still get a desktop that starts.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, until } from './chrome.mjs';

const publicDir = fileURLToPath(new URL('../../public/', import.meta.url));
const chromePath = findChrome();
const skip = !chromePath && 'set CHROME_PATH to run browser tests';
const WEEK = 'public, max-age=604800';

/** `old` maps a path to the body an earlier release had there, served while `server.stale` is true. */
async function weekLongHost(old) {
  const app = createApp();
  const host = { stale: true };
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const file = path.join(publicDir, pathname);
    if (!/^\/(os|kit)\/.*\.js$/.test(pathname) || /\/(sw|cache)\.js$/.test(pathname) || !existsSync(file) || !statSync(file).isFile()) return app(req, res);
    res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': WEEK });
    return res.end(host.stale && old[pathname] !== undefined ? old[pathname] : readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return Object.assign(host, {
    origin: `http://127.0.0.1:${server.address().port}`,
    close() { server.closeAllConnections(); server.close(); },
  });
}

const started = (page) => until(() => page.evaluate("document.documentElement.dataset.started === 'true'").catch(() => false), 'the desktop to start', 20_000);

describe('Files of an earlier release in the HTTP cache', { skip }, () => {
  it('repairs itself when the kept modules do not fit together', { timeout: 60_000 }, async () => {
    const host = await weekLongHost({ '/os/router.js': 'export const old = true;' });
    const chrome = await launchChrome(chromePath);
    try {
      const page = await chrome.open(`${host.origin}/os/router.js`); // Now kept for a week.
      await until(() => page.evaluate("document.body?.innerText.includes('old = true')").catch(() => false), 'the old file');
      host.stale = false;
      await page.send('Page.navigate', { url: `${host.origin}/` });
      await started(page);
      assert.equal(await page.evaluate("sessionStorage.getItem('phygineer-recovered')"), '1');
    } finally {
      await chrome.close();
      host.close();
    }
  });

  it('never puts kept files in the offline copy', { timeout: 60_000 }, async () => {
    const source = readFileSync(path.join(publicDir, 'os/intro.js'), 'utf8');
    const host = await weekLongHost({ '/os/intro.js': `${source}\n// earlier release\n` });
    const chrome = await launchChrome(chromePath);
    try {
      const page = await chrome.open(`${host.origin}/os/intro.js`);
      await until(() => page.evaluate("document.body?.innerText.includes('// earlier release')").catch(() => false), 'the old file');
      host.stale = false;
      await page.send('Page.navigate', { url: `${host.origin}/` });
      await started(page);
      await until(() => page.evaluate('Boolean(navigator.serviceWorker.controller)').catch(() => false), 'the offline copy', 30_000);
      const kept = await page.evaluate("caches.match('/os/intro.js').then((hit) => hit.text())");
      assert.equal(kept.includes('// earlier release'), false);
    } finally {
      await chrome.close();
      host.close();
    }
  });
});
