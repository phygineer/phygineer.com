/*
 * Saves a file the person downloaded into a project, when they pick it in the popup. An extension cannot
 * read the Downloads folder, so it gets the file from the same address again, without cookies and by
 * the same rules as the Browser app. The file waits here until a desktop has stored it.
 */
import { safeFileName } from './clip.js';
import { webFetch } from './web-fetch.js';

const WAITING = 'clip-files';
const address = (id) => `https://clip.invalid/${encodeURIComponent(id)}`;
const byHand = 'Drag the file from your Downloads folder into Files in Phygineer instead.';
const failed = (message) => new Error(`${message} ${byHand}`);

export async function getDownload(downloadId) {
  if (!await chrome.permissions.contains({ permissions: ['downloads'] })) throw new Error('Allow access to your downloads first.');
  const [item] = await chrome.downloads.search({ id: downloadId });
  if (!item) throw new Error('That download is no longer in the list.');
  let url = item.finalUrl || item.url;
  if (!/^https?:/i.test(url)) throw failed('The site made this file in the page, so it cannot be fetched again.');
  let answer;
  for (let hop = 0; ; hop++) {
    try {
      answer = await webFetch({ url });
    } catch (err) {
      throw failed(err.message);
    }
    if (![301, 302, 303, 307, 308].includes(answer.status) || !answer.headers.location) break;
    if (hop === 5) throw failed('The site keeps redirecting.');
    url = new URL(answer.headers.location, url).href;
  }
  if (answer.status !== 200) throw failed('The site does not hand out this file without your sign-in.');
  const bytes = Uint8Array.from(atob(answer.body), (c) => c.charCodeAt(0));
  const size = item.fileSize > 0 ? item.fileSize : item.totalBytes;
  // A sign-in page instead of the file, or a newer file, must not pass for what was downloaded.
  if (!bytes.length || (size > 0 && size !== bytes.length)) throw failed('The site now sends something other than the file you downloaded.');
  const name = safeFileName(item.filename);
  return {
    bytes,
    draft: {
      kind: 'download', url: item.finalUrl || item.url, title: name,
      source: /^https?:/i.test(item.referrer ?? '') ? { url: item.referrer, title: '' } : undefined,
      file: { name, mime: (answer.headers['content-type'] || item.mime || '').split(';')[0].trim(), size: bytes.length },
    },
  };
}

export async function keepFile(id, bytes) {
  await (await caches.open(WAITING)).put(address(id), new Response(bytes));
}
export async function readFile(id) {
  const kept = await (await caches.open(WAITING)).match(address(id));
  if (!kept) throw new Error('This file is no longer waiting. Save it again from the extension.');
  const bytes = new Uint8Array(await kept.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { v: 1, base64: btoa(text) };
}
export async function dropFiles(ids) {
  const cache = await caches.open(WAITING);
  await Promise.all(ids.map((id) => cache.delete(address(id))));
}
