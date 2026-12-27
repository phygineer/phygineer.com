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
      await until(async () => {
        if (await run(() => !document.querySelector('[class*="os-intro"]'))) return true;
        if (await self.has('Skip intro')) await self.click('Skip intro', { timeout: 1000 }).catch(() => {});
        return false;
      }, 'the welcome to close');
    },
    /** Show the list of projects, from wherever the desktop is. */
    async projects() {
      const shows = (selector) => run((s) => Boolean(document.querySelector(s)?.checkVisibility({ visibilityProperty: true })), selector);
      const front = () => run(() => document.querySelector('.os-window.is-focused:not(.is-minimized)')?.dataset.windowId);
      if (await front() === 'projects') return;
      if (await front() !== 'project') {
        if (await shows('.os-dock')) await self.click('Projects', { scope: '.os-dock' });
        else {
          if (await front()) await self.click('Home', { scope: '.os-phone-bar' });
          await self.click('Open Projects');
        }
      }
      if (await until(front, 'Projects or the project') === 'project') {
        if (!await shows('.os-ws-all')) await self.click('Files in project');
        await self.click('All projects');
      }
      await until(async () => await front() === 'projects', 'Projects');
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
    /**
     * The open app in the project tab or window whose frame is on screen, by its slug. When several tabs use
     * the app, `holds` picks one: a function that is true inside the frame with the wanted document.
     */
    async app(slug, holds = null) {
      const frame = await until(async () => {
        if (!holds) return desktopChrome().appFrame(slug).catch(() => null);
        for (const each of await desktopChrome().frames()) {
          if (await each.evaluate(`document.documentElement.dataset.app === ${JSON.stringify(slug)} && Boolean((${holds})())`).catch(() => false)) return each;
        }
        return null;
      }, `${slug} to open`);
      // Its scripts have run by then, so what they define is there.
      await until(() => frame.evaluate(`document.readyState === 'complete'`).catch(() => false), `${slug} to load`);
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
    /**
     * Answer the desktop's requests to the Claude API, so the real provider runs without a key or a bill.
     * Each turn is a list of { text } and { use, args }, or a function of the request body that returns one.
     * Returns the request bodies as they come in.
     */
    async claude(turns) {
      const requests = [];
      const cors = [['access-control-allow-origin', '*'], ['access-control-allow-headers', '*'], ['access-control-allow-methods', '*']];
      const answer = (requestId, type, body, responseCode = 200) => page.send('Fetch.fulfillRequest', {
        requestId, responseCode, body: Buffer.from(body).toString('base64'),
        responseHeaders: [['content-type', type], ...cors].map(([name, value]) => ({ name, value })),
      });
      page.on('Fetch.requestPaused', ({ requestId, request }) => {
        if (request.method !== 'POST' || !request.url.endsWith('/messages')) return void answer(requestId, 'application/json', '{}');
        const body = JSON.parse(request.postData);
        const turn = turns[requests.length] ?? [{ text: 'Nothing more to do.' }];
        requests.push(body);
        const blocks = typeof turn === 'function' ? turn(body) : turn;
        const events = [{ type: 'message_start', message: { usage: { input_tokens: 100, output_tokens: 1 } } }];
        blocks.forEach((block, index) => events.push(
          { type: 'content_block_start', index, content_block: block.use ? { type: 'tool_use', id: `toolu_${requests.length}_${index}`, name: block.use, input: {} } : { type: 'text', text: '' } },
          { type: 'content_block_delta', index, delta: block.use ? { type: 'input_json_delta', partial_json: JSON.stringify(block.args) } : { type: 'text_delta', text: block.text } },
          { type: 'content_block_stop', index },
        ));
        events.push({ type: 'message_delta', delta: { stop_reason: blocks.some((block) => block.use) ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 20 } }, { type: 'message_stop' });
        return void answer(requestId, 'text/event-stream', events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''));
      });
      await page.send('Fetch.enable', { patterns: [{ urlPattern: 'https://api.anthropic.com/*' }] });
      return requests;
    },
    /** From the Agent: connect Claude in Settings, and come back. */
    async connectClaude(key) {
      await self.click('Set up AI providers');
      await self.click('Claude', { loose: true, scope: '.os-ai-list' });
      await until(() => run(() => { const field = document.querySelector('[data-provider="anthropic"] input'); field?.focus(); return document.activeElement === field && Boolean(field); }), 'the field for the key');
      await page.send('Input.insertText', { text: key });
      await self.click('Check and save');
      await until(() => run(() => document.querySelector('[data-provider="anthropic"] .os-settings-badge').textContent === 'Connected'), 'the key to be accepted', 30_000);
      await self.click('Close', { loose: true, scope: '.os-window[data-window-id="os-settings"]' });
      await until(async () => !(await self.has('Set up AI providers')), 'the Agent to be ready');
    },
    /** In the open Agent: connect with a made-up key, give it a task over the whole project, and wait for the end. */
    async askAgent(task) {
      if (await until(() => self.has('Set up AI providers'), 'the question for a provider', 3000).catch(() => false)) await self.connectClaude('sk-ant-made-up-for-this-test');
      await run(() => {
        const scope = document.querySelector('.wb-root [data-key=scope]');
        scope.value = 'project';
        scope.dispatchEvent(new Event('change', { bubbles: true }));
      });
      // “Task” is also the name of the tab above it. A window that is still closing keeps the focus away.
      await until(() => run(() => { const field = document.querySelector('.wb-textarea'); field.focus(); return document.activeElement === field; }), 'the field for the task');
      await page.send('Input.insertText', { text: task });
      await self.click('Run', { scope: '.wb-root' });
      if (await until(async () => (await self.has('Send and start')) ? 'ask' : (await self.has('Stop', { scope: '.wb-root' })) || (await self.has('Apply', { loose: true, scope: '.wb-root' })), 'the run') === 'ask') await self.click('Send and start');
    },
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
export async function openDesktop(chromePath, { url = '/', width = 1440, height = 900, mobile = false, args, extension } = {}) {
  const server = await startServer();
  let chrome;
  try {
    // `extension(origin)` gives the folder of an extension made for this desktop's address.
    chrome = await launchChrome(chromePath, { args, extension: extension?.(server.origin) });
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
        await until(() => page.evaluate(`document.readyState === 'complete' && location.pathname.startsWith(${JSON.stringify(path.split('?')[0])}) && document.documentElement?.dataset.started === 'true'`).catch(() => false), `the desktop at ${path}`);
      },
      /** Take the site away for good, which is stricter than Chrome's own offline switch. */
      stopServer: () => server.close(),
      async close() { await chrome.close(); await server.close(); },
    });
  } catch (err) {
    await chrome?.close();
    await server.close();
    throw err;
  }
}
