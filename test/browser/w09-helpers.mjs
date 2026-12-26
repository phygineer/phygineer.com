// Shared by the job and storage browser tests. Every browser here has a temporary profile.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, until } from './chrome.mjs';

export const chromePath = findChrome();
export const skip = !chromePath && 'set CHROME_PATH to run browser tests';

export async function serve() {
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close() { server.closeAllConnections(); server.close(); } };
}

/** Open a page with helpers. `inPage(fn, ...args)` runs a function there. */
export async function openPage(chrome, url) {
  const page = await chrome.open(url);
  const inPage = (fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);
  const go = async (target) => { await page.send('Page.navigate', { url: target }); };
  const ready = () => until(() => inPage(() => Boolean(document.querySelector('.os-store'))).catch(() => false), 'desktop', 20_000);
  const click = (label, within = 'body') => until(() => inPage((text, scope) => {
    const found = [...document.querySelectorAll(`${scope} button`)].find((node) => node.textContent.trim().startsWith(text) && !node.disabled && node.getClientRects().length);
    found?.click();
    return Boolean(found);
  }, label, within), `button ${label}`);
  const text = (selector) => inPage((s) => document.querySelector(s)?.innerText ?? '', selector);
  const openFromSearch = async (title) => {
    await inPage(() => document.querySelector('[data-dock-action="search"]').click());
    await page.send('Input.insertText', { text: title });
    await until(() => inPage((name) => {
      const row = [...document.querySelectorAll('.os-search-row')].find((item) => item.querySelector('.os-search-title')?.textContent === name);
      row?.click();
      return Boolean(row);
    }, title), `${title} in search`);
  };
  const chooseFile = async (selector, file) => {
    const { result } = await page.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` });
    await page.send('DOM.setFileInputFiles', { objectId: result.objectId, files: [file] });
  };
  /** Set W09_SHOTS to a folder to keep screenshots. */
  const shot = async (name) => {
    if (!process.env.W09_SHOTS) return;
    await new Promise((resolve) => setTimeout(resolve, 400)); // Window animation
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
    await mkdir(process.env.W09_SHOTS, { recursive: true });
    await writeFile(path.join(process.env.W09_SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  };
  return { page, inPage, go, ready, click, text, openFromSearch, chooseFile, shot };
}

export { launchChrome, until };
