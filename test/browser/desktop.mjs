/*
 * Use the desktop the way a person does: find controls by their visible label or accessible name.
 * Shared by the acceptance scenarios. Failures name the control that was missing.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createApp } from '../../src/app.js';
import { launchChrome, until } from './chrome.mjs';

export async function startServer(app = createApp(), port = 0) {
  const server = app.listen(port, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}

/** Runs in the page. The visible controls whose accessible name is `name` (or starts with it, for `loose`). */
const findControl = `((name, loose, scope) => {
  const label = (el) => (el.getAttribute('aria-label')
    || (el.labels && [...el.labels].map((l) => l.textContent).join(' '))
    || el.textContent || el.title || el.placeholder || '').replace(/\\s+/g, ' ').trim();
  const roots = scope ? [...document.querySelectorAll(scope)] : [document];
  const all = roots.flatMap((r) => [...r.querySelectorAll('button, a[href], input, select, textarea, summary, [role="button"], [role="tab"], [role="treeitem"], [role="option"], [role="menuitem"]')]);
  return all.filter((el) => !el.disabled && !el.closest('[inert]') && el.checkVisibility({ visibilityProperty: true }) && (loose ? label(el).startsWith(name) : label(el) === name));
})`;

export function driver(page, desktopChrome) {
  const run = (fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);
  const self = {
    page,
    run,
    until,
    /** Click a control for real: the pointer goes to its middle, so anything covering it fails the step. */
    async click(name, { loose = false, scope = null, timeout } = {}) {
      const args = JSON.stringify([name, loose, scope]);
      const box = await until(() => page.evaluate(`(async () => {
        const el = ${findControl}(...${args})[0];
        if (!el) return null;
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const before = el.getBoundingClientRect();
        // Chrome sends a press to whatever it last drew there, so the control has to be drawn and still.
        await new Promise((done) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), 80));
        const r = el.getBoundingClientRect();
        if (!el.isConnected || r.x !== before.x || r.y !== before.y) return null;
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        const top = document.elementFromPoint(x, y);
        return top && (el.contains(top) || top.contains(el) || el.labels?.[0]?.contains(top)) ? { x, y } : null;
      })()`), `a clickable "${name}"`, timeout);
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...box, button: 'left', clickCount: 1 });
    },
    /** Close the first-visit welcome and wait until it is gone. */
    async skipIntro() {
      await self.click('Skip intro');
      await until(async () => !(await self.has('Go to desktop')) && run(() => !document.querySelector('[class*="os-intro"]')), 'the welcome to close');
    },
    has: (name, { loose = false, scope = null } = {}) => page.evaluate(`${findControl}(...${JSON.stringify([name, loose, scope])}).length > 0`),
    async fill(name, text, options = {}) {
      await self.click(name, options);
      await run(() => document.activeElement.select?.());
      await page.send('Input.insertText', { text });
    },
    /** Choose files from the computer in a file input, found by its label. */
    async chooseFiles(label, files) {
      const { result } = await page.send('Runtime.evaluate', { expression: `[...document.querySelectorAll('input[type=file]')].find((el) => el.getAttribute('aria-label') === ${JSON.stringify(label)})` });
      await page.send('DOM.setFileInputFiles', { files, objectId: result.objectId });
    },
    /** The open app in the project tab or window whose frame is on screen, by its slug. */
    async app(slug) {
      const frame = await until(() => desktopChrome().appFrame(slug).catch(() => null), `${slug} to open`);
      const inside = (fn, ...args) => frame.evaluate(`(${fn})(...${JSON.stringify(args)})`);
      return {
        run: inside,
        /** Press a control inside the app by its visible name. */
        click: (name) => until(() => frame.evaluate(`(() => { const el = ${findControl}(...${JSON.stringify([name, false, null])})[0]; el?.click(); return Boolean(el); })()`), `"${name}" in ${slug}`),
        sees: (text) => until(() => inside((t) => document.body.innerText.includes(t), text), `"${text}" in ${slug}`),
        /** Type at the end of an editable area, once it is shown and takes input. */
        type: (selector, text) => until(() => inside((s, t) => {
          const el = document.querySelector(s);
          if (!el?.checkVisibility()) return false;
          el.focus();
          const range = document.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          return document.execCommand('insertText', false, t);
        }, selector, text), `${selector} in ${slug} to take text`),
      };
    },
    /** The text of a file, read from the desktop's own storage. Null when there is none. */
    fileText: (file) => run(async (name) => {
      const [{ openStorage }, { createFs }] = await Promise.all([import('/os/storage.js'), import('/os/fs.js')]);
      return (await createFs(await openStorage()).readFile(name, { as: 'blob' }).catch(() => null))?.content.text() ?? null;
    }, file),
    /** Write a file as the desktop in another browser tab does: the same storage, then a notice. */
    writeElsewhere: (file, text) => run(async (name, content) => {
      const [{ openStorage }, { createFs }] = await Promise.all([import('/os/storage.js'), import('/os/fs.js')]);
      await createFs(await openStorage()).writeFile(name, content);
      const tabs = new BroadcastChannel('phygineer-files');
      tabs.postMessage('changed');
      tabs.close();
    }, file, text),
    async key(key, { code = key, modifiers = 0, text } = {}) {
      const windowsVirtualKeyCode = { Enter: 13, Escape: 27, Tab: 9, ' ': 32, ArrowDown: 40, ArrowUp: 38 }[key] ?? key.toUpperCase().charCodeAt(0);
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, windowsVirtualKeyCode, text: text ?? (key === 'Enter' ? '\r' : undefined) });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers, windowsVirtualKeyCode });
    },
    text: () => run(() => document.body.innerText),
    sees: (pattern, timeout) => until(async () => new RegExp(pattern, 'i').test(await self.text()), `the text ${pattern}`, timeout),
    async viewport(width, height, mobile = false) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, mobile, deviceScaleFactor: 1 });
    },
    async offline(on) {
      await page.send('Network.enable');
      await page.send('Network.emulateNetworkConditions', { offline: on, latency: 0, downloadThroughput: on ? 0 : -1, uploadThroughput: on ? 0 : -1 });
    },
    offlineReady: () => until(() => run(async () => {
      const { offlineReady } = await import('/os/cache.js');
      return Boolean(navigator.serviceWorker.controller) && await offlineReady(caches);
    }), 'the desktop to be saved for offline use', 30_000),
    async screenshot(file) {
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, Buffer.from(data, 'base64'));
    },
  };
  return self;
}

/** A server, a fresh Chrome profile and the desktop, all closed together. */
export async function openDesktop(chromePath, { url = '/', width = 1440, height = 900, mobile = false, args } = {}) {
  const server = await startServer();
  let chrome;
  try {
    chrome = await launchChrome(chromePath, { args });
    const page = await chrome.open('about:blank');
    const desktop = driver(page, () => chrome);
    await desktop.viewport(width, height, mobile);
    await page.send('Page.navigate', { url: server.origin + url });
    await until(() => page.evaluate(`document.readyState === 'complete' && Boolean(document.querySelector('.os-dock'))`), 'the desktop');
    return Object.assign(desktop, {
      chrome,
      origin: server.origin,
      /** Load an address of the desktop from the start, as a link or bookmark does. */
      async goto(path) {
        await page.send('Page.navigate', { url: server.origin + path });
        await until(() => page.evaluate(`document.readyState === 'complete' && location.pathname.startsWith(${JSON.stringify(path.split('?')[0])}) && Boolean(document.querySelector('.os-dock'))`).catch(() => false), `the desktop at ${path}`);
      },
      async close() { await chrome.close(); await server.close(); },
    });
  } catch (err) {
    await chrome?.close();
    await server.close();
    throw err;
  }
}
