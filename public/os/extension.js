/*
 * The desktop's line to the Phygineer browser extension (extension/), which can do things a website
 * cannot. Everything works without it except the features that need it.
 *   await extension.call('web.fetch', {...})   throws ENOEXT when it is missing, EOLDEXT when it is too old
 */
const failed = (message, code = 'EIO') => Object.assign(new Error(message), { code });

export function createExtension(view = globalThis.window) {
  const waiting = new Map();
  const eventListeners = new Map();
  let seq = 0, about = null;
  view?.addEventListener('message', (event) => {
    if (event.source !== view) return;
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
