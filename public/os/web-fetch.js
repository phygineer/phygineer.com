/*
 * Loads public web pages for the Browser app, through the Phygineer browser extension (extension/).
 * This site's server is never asked: pages load on the visitor's own computer. The app runs in an
 * opaque sandbox and cannot reach the extension, so the desktop asks for that one app.
 */
export const WEB_APPS = new Set(['browser']);

const failed = (message, code = 'EIO') => Object.assign(new Error(message), { code });

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function createWebFetch(view = globalThis.window) {
  const waiting = new Map();
  let seq = 0, found = false;
  view?.addEventListener('message', (event) => {
    if (event.source !== view || event.data?.phyWeb !== 'answer') return;
    const done = waiting.get(event.data.id);
    waiting.delete(event.data.id);
    done?.(event.data);
  });
  const ask = (message, ms) => new Promise((resolve) => {
    const id = `web-${++seq}`;
    const timer = setTimeout(() => { waiting.delete(id); resolve(null); }, ms);
    waiting.set(id, (answer) => { clearTimeout(timer); resolve(answer); });
    view.postMessage({ ...message, id }, view.location.origin);
  });

  return async function webFetch({ url, method, headers, cookie, body } = {}) {
    if (typeof url !== 'string' || url.length > 16_000) throw failed('That address is not valid.', 'EINVAL');
    found ||= Boolean(await ask({ phyWeb: 'ping' }, 700));
    if (!found) throw failed('The Phygineer extension is not installed.', 'ENOEXT');
    const answer = await ask({ phyWeb: 'fetch', request: { url, method, headers, cookie, body: body instanceof ArrayBuffer ? toBase64(body) : undefined } }, 45_000);
    if (!answer?.ok) throw failed(String(answer?.error || 'The extension did not answer. Reload this page.'));
    const { status, headers: got, setCookies, body: text } = answer.result;
    return { status, headers: got, setCookies, body: Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer };
  };
}
export const webFetch = createWebFetch();
