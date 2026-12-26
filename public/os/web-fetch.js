/*
 * Loads public web pages for the Browser app, through the Phygineer browser extension (extension/).
 * This site's server is never asked: pages load on the visitor's own computer. The app runs in an
 * opaque sandbox and cannot reach the extension, so the desktop asks for that one app.
 */
import { extension } from './extension.js';

export const WEB_APPS = new Set(['browser']);

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function createWebFetch(ext = extension) {
  return async function webFetch({ url, method, headers, cookie, body } = {}) {
    if (typeof url !== 'string' || url.length > 16_000) throw Object.assign(new Error('That address is not valid.'), { code: 'EINVAL' });
    const { status, headers: got, setCookies, body: text } = await ext.call('web.fetch', { url, method, headers, cookie, body: body instanceof ArrayBuffer ? toBase64(body) : undefined });
    return { status, headers: got, setCookies, body: Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer };
  };
}
export const webFetch = createWebFetch();
