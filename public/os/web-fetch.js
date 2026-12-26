/*
 * Loads public web pages for the Browser app through POST /browse/fetch (src/browse.js).
 * The app runs in an opaque sandbox and cannot call the site itself, so the desktop does it for
 * that one app. Nothing from the desktop (cookies, files, settings) goes along.
 */
export const WEB_APPS = new Set(['browser']);

export function parseWebReply(buffer) {
  const size = new DataView(buffer).getUint32(0);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size)));
  return { ...head, body: buffer.slice(4 + size) };
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export async function webFetch({ url, method, headers, cookie, body } = {}, fetchImpl = globalThis.fetch) {
  const failed = (message, code = 'EIO') => Object.assign(new Error(message), { code });
  if (typeof url !== 'string' || url.length > 16_000) throw failed('That address is not valid.', 'EINVAL');
  let response;
  try {
    response = await fetchImpl('/browse/fetch', {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, method, headers, cookie, body: body instanceof ArrayBuffer ? toBase64(body) : undefined }),
    });
  } catch {
    throw failed('You are offline, or this site cannot be reached.');
  }
  if (!response.ok) {
    const reply = await response.json().catch(() => null);
    throw failed(reply?.error || 'The page could not be loaded.');
  }
  return parseWebReply(await response.arrayBuffer());
}
