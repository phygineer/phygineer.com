/*
 * The desktop's line to the Phygineer browser extension (extension/), which can do things a website
 * cannot. Everything works without it except the features that need it.
 *   await extension.call('web.fetch', {...})   throws ENOEXT when it is missing, EOLDEXT when it is too old
 *   await extension.status()                   what this copy can do, and what needs a newer one
 */
import { EXTENSION_VERSION, isOlder } from './version.js';

/** What the extension adds. An older copy keeps every feature whose methods it has. */
export const EXTENSION_FEATURES = Object.freeze([
  { id: 'browse', title: 'Load web pages in the Browser app', methods: ['web.fetch'] },
  { id: 'clip', title: 'Save pages and selections', methods: ['clip.list', 'clip.ack'] },
  { id: 'destination', title: 'Choose the project in the popup, and save links', methods: ['desktop.projects'] },
  { id: 'files', title: 'Save downloaded files', methods: ['clip.file'] },
  { id: 'tabs', title: 'Save and open tab sets', methods: ['tabs.restore'] },
]);

/** state: 'none', 'old' or 'ready'. `info` is what the extension answered to hello, or null. */
export function describeExtension(info) {
  const features = EXTENSION_FEATURES.map(({ id, title, methods }) => ({ id, title, available: Boolean(info) && methods.every((method) => info.methods?.includes(method)) }));
  const old = Boolean(info) && (isOlder(info.version, EXTENSION_VERSION) || features.some((feature) => !feature.available));
  return { state: !info ? 'none' : old ? 'old' : 'ready', version: info?.version ?? null, latest: EXTENSION_VERSION, features };
}

const failed = (message, code = 'EIO') => Object.assign(new Error(message), { code });

export function createExtension(view = globalThis.window) {
  const waiting = new Map();
  const eventListeners = new Map();
  let seq = 0, about = null;
  view?.addEventListener('message', (event) => {
    // Frames and other windows can post here too. A real browser always names the origin.
    if (event.source !== view || (event.origin && event.origin !== view.location.origin)) return;
    if (event.data?.phyExt === 'answer') {
      waiting.get(event.data.id)?.(event.data);
      return;
    }
    if (event.data?.phyExt === 'event' && typeof event.data.event === 'string') {
      const set = eventListeners.get(event.data.event);
      if (set) for (const fn of set) fn(event.data.payload, event.data);
    }
  });
  const ask = (method, params, ms) => new Promise((resolve) => {
    const id = `ext-${++seq}`;
    const finish = (answer) => { clearTimeout(timer); waiting.delete(id); resolve(answer); };
    const timer = setTimeout(finish, ms, null);
    waiting.set(id, finish);
    view.postMessage({ phyExt: 'ask', v: 1, id, method, params }, view.location.origin);
  });
  /** { version, methods }, or null without the extension. */
  async function info() {
    about ||= (await ask('hello', null, 1500))?.result || null;
    return about;
  }
  function on(eventName, handler) {
    if (!eventListeners.has(eventName)) eventListeners.set(eventName, new Set());
    eventListeners.get(eventName).add(handler);
    return () => eventListeners.get(eventName)?.delete(handler);
  }
  return {
    info,
    status: async () => describeExtension(await info()),
    on,
    async call(method, params, { timeoutMs = 45_000 } = {}) {
      const known = await info();
      if (!known) throw failed('The Phygineer extension is not installed.', 'ENOEXT');
      if (!known.methods?.includes(method)) throw failed('This needs a newer version of the Phygineer extension.', 'EOLDEXT');
      const answer = await ask(method, params, timeoutMs);
      if (!answer?.ok) throw failed(String(answer?.error || 'The Phygineer extension did not answer. Reload this page.'));
      return answer.result;
    },
  };
}
export const extension = createExtension();
