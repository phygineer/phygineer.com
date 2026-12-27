/*
 * Drive a headless Chrome over its debugging protocol, with no extra packages.
 * Browser tests run in CI, or locally with CHROME_PATH=/path/to/chrome npm test.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CI_PATHS = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

export function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  return process.env.CI ? (CI_PATHS.find((file) => existsSync(file)) ?? null) : null;
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The shared machines of CI are several times slower than a person's computer. */
const PATIENCE = process.env.CI ? 3 : 1;

export async function until(check, what, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs * PATIENCE;
  for (;;) {
    // A page that is being replaced cannot answer: ask the next one.
    const value = await Promise.resolve(check()).catch((err) => { if (!/navigated or closed|context was destroyed|Cannot find context/.test(err.message)) throw err; });
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await sleep(50);
  }
}

/** `extension` is the folder of an unpacked extension. Chrome only takes one over a debugging pipe. */
export async function launchChrome(executable, { extension = null, args = [] } = {}) {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'phygineer-chrome-'));
  const child = spawn(
    executable,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--use-mock-keychain',
      '--password-store=basic',
      '--window-size=1280,860',
      `--user-data-dir=${profile}`,
      ...(extension ? ['--remote-debugging-pipe', '--enable-unsafe-extension-debugging'] : []),
      ...args,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe', ...(extension ? ['pipe', 'pipe'] : [])] },
  );
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const endpoint = await new Promise((resolve, reject) => {
    let output = '';
    const fail = (err) => {
      clearTimeout(timer);
      child.kill('SIGKILL');
      reject(err);
    };
    const timer = setTimeout(() => fail(new Error(`Chrome did not start: ${output}`)), 20_000);
    child.once('error', fail);
    child.once('exit', () => fail(new Error(`Chrome stopped: ${output}`)));
    child.stderr.on('data', (chunk) => {
      output += chunk;
      const match = /ws:\/\/\S+/.exec(output);
      if (!match) return;
      clearTimeout(timer);
      resolve(match[0]);
    });
  });

  const socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('Could not connect to Chrome'));
  });
  let seq = 0;
  const waiting = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    const entry = waiting.get(message.id);
    if (!message.id) for (const listen of listeners) listen(message);
    if (!entry) return;
    waiting.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  };
  socket.onclose = () => {
    for (const entry of waiting.values()) entry.reject(new Error('Chrome closed the connection'));
    waiting.clear();
  };
  const listeners = new Set();
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      waiting.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });

  let extensionId = null;
  if (extension) {
    const answer = new Promise((resolve, reject) => {
      let text = '';
      child.stdio[4].on('data', (chunk) => {
        text += chunk;
        const message = text.includes('\0') ? JSON.parse(text.slice(0, text.indexOf('\0'))) : null;
        if (message?.error) reject(new Error(message.error.message));
        else if (message) resolve(message.result);
      });
      exited.then(() => reject(new Error('Chrome stopped while loading the extension')));
    });
    child.stdio[3].on('error', () => {}); // Closed with Chrome.
    child.stdio[3].write(`${JSON.stringify({ id: 1, method: 'Extensions.loadUnpacked', params: { path: extension } })}\0`);
    ({ id: extensionId } = await answer);
  }

  return {
    send,
    extensionId,
    async open(url) {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      // Act like the front tab: Chrome does not draw hidden tabs, so CSS images would never load.
      await send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId);
      await send('Page.navigate', { url }, sessionId);
      return {
        send: (method, params) => send(method, params, sessionId),
        /** Call `fn(params)` for each event of this page. */
        on: (method, fn) => listeners.add((message) => { if (message.sessionId === sessionId && message.method === method) fn(message.params); }),
        close: () => send('Target.closeTarget', { targetId }),
        async evaluate(expression) {
          const { result, exceptionDetails } = await send(
            'Runtime.evaluate',
            { expression, awaitPromise: true, returnByValue: true, userGesture: true },
            sessionId,
          );
          if (exceptionDetails) {
            throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
          }
          return result.value;
        },
      };
    },
    sessionFor(sessionId) {
      return {
        send: (method, params) => send(method, params, sessionId),
        async evaluate(expression) {
          const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
          if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
          return result.value;
        },
      };
    },
    /** The frame of a sandboxed app, which Chrome keeps in a process of its own. */
    async frame(matches) {
      const { targetInfos } = await send('Target.getTargets', { filter: [{ type: 'iframe' }] });
      const target = targetInfos.find((info) => matches(info.url));
      if (!target) throw new Error('That frame is not open');
      const { sessionId } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
      return this.sessionFor(sessionId);
    },
    /** Every open app frame, each with its document title. Sandboxed frames share the URL about:srcdoc. */
    async frames(matches = () => true) {
      const { targetInfos } = await send('Target.getTargets', { filter: [{ type: 'iframe' }] });
      return Promise.all(targetInfos.filter(matches).map(async ({ targetId, url }) => {
        const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
        const evaluate = async (expression) => {
          const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
          if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
          return result.value;
        };
        return { url, title: await evaluate('document.title').catch(() => ''), evaluate, send: (method, params) => send(method, params, sessionId) };
      }));
    },
    /** App iframe by slug, including cache srcdoc frames whose URL is about:srcdoc. */
    async appFrame(slug) {
      const { targetInfos } = await send('Target.getTargets');
      const byUrl = targetInfos.find((info) =>
        info.url.includes(`/experiments/${slug}/`) || (info.type === 'iframe' && info.url.includes(slug)));
      if (byUrl) {
        const { sessionId } = await send('Target.attachToTarget', { targetId: byUrl.targetId, flatten: true });
        return this.sessionFor(sessionId);
      }
      // An app can be open in several tabs. The one on screen wins: a hidden frame has no width.
      let hidden = null;
      for (const info of targetInfos) {
        if (info.type !== 'iframe') continue;
        try {
          const { sessionId } = await send('Target.attachToTarget', { targetId: info.targetId, flatten: true });
          const session = this.sessionFor(sessionId);
          const [app, width] = await session.evaluate('[document.documentElement?.getAttribute("data-app"), innerWidth]');
          if (app === slug && width) return session;
          if (app === slug) hidden ??= session;
        } catch {
          /* skip */
        }
      }
      if (hidden) return hidden;
      throw new Error('That frame is not open');
    },
    async close() {
      socket.close();
      child.kill();
      await exited;
      child.stderr.destroy(); // A helper Chrome leaves behind can hold this open and keep the tests from ending.
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}
