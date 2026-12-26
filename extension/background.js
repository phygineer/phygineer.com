/*
 * Loads one web page, script or picture for the Browser app at phygineer.com.
 *   - Only that site's own window may ask (see content.js and `allowed`).
 *   - Requests never use this browser's cookies or sign-ins. The app keeps cookies of its own and
 *     sends them along, and gets the site's new ones back.
 *   - Redirects are handed back, not followed, so the app can check and record each step.
 */
import { checkTarget, isPublicAddress } from './address.js';

const MAX_BODY = 12 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const SELF = `chrome-extension://${chrome.runtime.id}`;
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const DROPPED = new Set(['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive']);

// ---------- What fetch() does not tell: redirects, new cookies and the IP address ----------
const watched = new Map(); // address → { headers, ip } promises of the request under way
const plain = (url) => url.split('#')[0];
const own = (details) => details.initiator === SELF && details.tabId === -1;
const filter = { urls: ['http://*/*', 'https://*/*'], types: ['xmlhttprequest'] };
chrome.webRequest.onHeadersReceived.addListener((details) => {
  if (own(details)) watched.get(plain(details.url))?.gotHeaders({ status: details.statusCode, list: details.responseHeaders || [] });
}, filter, ['responseHeaders', 'extraHeaders']);
chrome.webRequest.onResponseStarted.addListener((details) => { if (own(details)) watched.get(plain(details.url))?.gotIp(details.ip || ''); }, filter);
chrome.webRequest.onBeforeRedirect.addListener((details) => {
  const watch = own(details) && watched.get(plain(details.url));
  if (!watch) return;
  // Chrome itself moves some sites from http to https, without asking them.
  if (!details.ip) watch.gotHeaders({ status: 307, list: [{ name: 'location', value: details.redirectUrl }], internal: true });
  watch.gotIp(details.ip || '');
}, filter);

// Two requests for one address take turns, so their cookies and answers cannot be mixed up.
const turns = new Map();
async function inTurn(key, work) {
  const before = turns.get(key);
  const mine = (before || Promise.resolve()).then(work, work);
  const settled = mine.catch(() => {});
  turns.set(key, settled);
  try { return await mine; } finally { if (turns.get(key) === settled) turns.delete(key); }
}

const FORBIDDEN = /^(?:host|connection|keep-alive|content-length|transfer-encoding|te|trailer|upgrade|expect|via|forwarded|cookie2?|accept-encoding|user-agent|origin|referer|(?:sec|proxy|x-forwarded)-.*|x-real-ip)$/i;
const isValue = (value) => typeof value === 'string' && value.length <= 8192 && !/[^\t\x20-\x7e\x80-\xff]/.test(value);
export function cleanHeaders(headers) {
  return Object.fromEntries(Object.entries(headers && typeof headers === 'object' ? headers : {}).slice(0, 60)
    .filter(([name, value]) => /^[\w!#$%&'*+.^`|~-]{1,100}$/.test(name) && !FORBIDDEN.test(name) && isValue(value)));
}

const toBase64 = (bytes) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
const within = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms, null))]);

async function readBody(response) {
  if (!response.body) return new Uint8Array();
  const chunks = [];
  let size = 0;
  for (const reader = response.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY) { await reader.cancel(); throw new Error('That is larger than 12 MB.'); }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}

let ruleId = Date.now() % 1e9;
async function load(input) {
  const url = checkTarget(input?.url), key = plain(url.href);
  const method = String(input.method || 'GET').toUpperCase();
  if (!METHODS.has(method)) throw new Error('Unknown request method.');
  const wanted = Object.fromEntries(Object.entries(input.headers || {}).map(([name, value]) => [name.toLowerCase(), value]));
  const body = typeof input.body === 'string' && method !== 'GET' && method !== 'HEAD' ? Uint8Array.from(atob(input.body), (c) => c.charCodeAt(0)) : undefined;
  return inTurn(key, async () => {
    // fetch() may not set these three itself.
    const id = ++ruleId;
    const set = (header, value) => (isValue(value) && value ? { header, operation: 'set', value } : { header, operation: 'remove' });
    await chrome.declarativeNetRequest.updateSessionRules({ addRules: [{
      id, priority: 1,
      condition: { urlFilter: `|${key}|`, isUrlFilterCaseSensitive: true, initiatorDomains: [chrome.runtime.id], tabIds: [-1], resourceTypes: ['xmlhttprequest'] },
      action: { type: 'modifyHeaders', requestHeaders: [set('cookie', input.cookie), set('referer', wanted.referer), set('origin', wanted.origin)] },
    }] });
    const watch = {};
    const headersSeen = new Promise((resolve) => { watch.gotHeaders = resolve; });
    const ipSeen = new Promise((resolve) => { watch.gotIp = resolve; });
    watched.set(key, watch);
    try {
      const response = await fetch(key, { method, headers: cleanHeaders(input.headers), body, credentials: 'omit', redirect: 'manual', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(TIMEOUT_MS) });
      const [seen, ip] = await Promise.all([within(headersSeen, 3000), within(ipSeen, 3000)]);
      // A public name can still lead to a private address.
      if (!seen || (!seen.internal && (!ip || !isPublicAddress(ip)))) { await response.body?.cancel(); throw new Error(seen && ip ? 'That address is on a private network.' : 'The site could not be reached.'); }
      const headers = {}, setCookies = [];
      for (const { name, value = '' } of seen.list) {
        const lower = name.toLowerCase();
        if (lower === 'set-cookie') setCookies.push(...value.split('\n'));
        else if (!DROPPED.has(lower)) headers[lower] = lower in headers ? `${headers[lower]}, ${value}` : value;
      }
      return { status: seen.status, headers, setCookies, body: toBase64(await readBody(response)) };
    } finally {
      watched.delete(key);
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] });
    }
  });
}

const explain = (err) => (err?.name === 'TimeoutError' ? 'The site took too long to answer.' : err instanceof TypeError ? 'The site could not be reached.' : err?.message || 'The page could not be loaded.');
const allowed = chrome.runtime.getManifest().content_scripts[0].matches.map((match) => new URL(match.replace('*', '')).origin);
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== 'fetch' || sender.id !== chrome.runtime.id || sender.frameId !== 0 || !allowed.includes(sender.origin)) return false;
  load(message.request).then((result) => reply({ ok: true, result }), (err) => reply({ ok: false, error: explain(err) }));
  return true;
});
