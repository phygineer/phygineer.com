import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import express from 'express';

/**
 * POST /browse/fetch: fetches one public web page for the Browser app.
 *
 * Browsers do not let one site read another, so the Browser app cannot load pages by itself. The
 * desktop calls this route for that app only. It makes a single request, never follows redirects
 * (the app does, so its cookies stay in the browser) and neither stores nor logs anything.
 *
 * It must not become an open proxy or a way into private networks:
 *   - only this site's own pages may call it, and each address has a budget
 *   - it never calls itself, and holds a limited amount of page data in memory at once
 *   - only http and https on their usual ports, and only public IP addresses, checked on the
 *     address actually connected to so a DNS answer cannot change in between
 *
 * Reply: 4 bytes (big endian) with the length of a JSON head, the head, then the body bytes.
 */
export const BROWSE_PATH = '/browse/fetch';
const MAX_BODY = 12 * 1024 * 1024;
const MAX_HELD = 96 * 1024 * 1024; // All replies being received or sent, together.
const OWN_HEADER = 'x-phygineer-browse'; // On every request made here, so one that comes back is refused.
const TIMEOUT_MS = 20_000;
const PER_MINUTE = 600;
const MAX_ACTIVE = 80;
const MAX_ACTIVE_PER_CLIENT = 16;
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

const blocked = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(address, prefix, 'ipv4');
// Teredo, documentation and 6to4 ranges sit inside the public block or can carry a private IPv4.
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  blocked.addSubnet(address, prefix, 'ipv6');
}
const publicV6 = new net.BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  return family === 6 && publicV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

class BrowseError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** dns.lookup that fails when any answer is a private address. */
function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, list) => {
    if (err) return callback(err);
    if (!list.length || list.some((item) => !isPublicAddress(item.address))) {
      return callback(new BrowseError(403, 'That address is on a private network.'));
    }
    return options.all ? callback(null, list) : callback(null, list[0].address, list[0].family);
  });
}

export function parseTarget(raw, { allowPrivate = false } = {}) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw new BrowseError(400, 'That is not a web address.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new BrowseError(400, 'Only http and https addresses can be opened.');
  if (url.username || url.password) throw new BrowseError(400, 'Addresses with a name and password in them are not supported.');
  if (allowPrivate) return url;
  if (url.port) throw new BrowseError(403, 'Only the usual web ports can be opened.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // Node connects to a literal IP without a lookup, so check it here.
  if (net.isIP(host) && !isPublicAddress(host)) throw new BrowseError(403, 'That address is on a private network.');
  return url;
}

// Set by this server or by the connection, or would misstate who is asking.
const FORBIDDEN_HEADER = /^(?:host|connection|keep-alive|content-length|transfer-encoding|te|trailer|upgrade|expect|via|forwarded|cookie2?|accept-encoding|user-agent|(?:sec|proxy|x-forwarded|cf)-.*|x-real-ip)$/i;

export function cleanHeaders(headers) {
  const out = {};
  if (!headers || typeof headers !== 'object') return out;
  for (const [name, value] of Object.entries(headers).slice(0, 60)) {
    if (!/^[\w!#$%&'*+.^`|~-]{1,100}$/.test(name) || FORBIDDEN_HEADER.test(name)) continue;
    if (typeof value === 'string' && value.length <= 8192 && !/[^\t\x20-\x7e\x80-\xff]/.test(value)) out[name.toLowerCase()] = value;
  }
  return out;
}

const DECODERS = {
  gzip: () => zlib.createGunzip(),
  'x-gzip': () => zlib.createGunzip(),
  br: () => zlib.createBrotliDecompress(),
  deflate: () => zlib.createInflate(),
};

function fetchOnce({ url, method, headers, body, agents, signal, maxBody, hold }) {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const agent = url.protocol === 'https:' ? agents.https : agents.http;
    const request = client.request(url, { method, headers, agent, signal }, (response) => {
      const encoding = String(response.headers['content-encoding'] || '').toLowerCase();
      const empty = method === 'HEAD' || response.statusCode === 204 || response.statusCode === 304;
      const decoder = empty ? null : DECODERS[encoding]?.();
      const stream = decoder ? response.pipe(decoder) : response;
      const chunks = [];
      let size = 0;
      const fail = (err) => {
        request.destroy();
        reject(err);
      };
      response.once('error', fail);
      if (decoder) decoder.once('error', () => fail(new BrowseError(502, 'The site sent a page that could not be unpacked.')));
      stream.on('data', (chunk) => {
        size += chunk.length;
        if (!hold(chunk.length)) return fail(new BrowseError(503, 'The page service is busy. Try again in a moment.'));
        if (size > maxBody) fail(new BrowseError(413, `That is larger than ${Math.round(maxBody / 1048576)} MB.`));
        else chunks.push(chunk);
        return undefined;
      });
      stream.once('end', () => {
        const out = { ...response.headers };
        const setCookies = out['set-cookie'] || [];
        for (const name of ['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive']) delete out[name];
        resolve({ status: response.statusCode, headers: out, setCookies, body: Buffer.concat(chunks) });
      });
    });
    request.once('error', reject);
    request.end(body);
  });
}

function explain(err, signal) {
  if (err instanceof BrowseError) return err;
  if (err?.cause instanceof BrowseError) return err.cause;
  if (signal.aborted) return new BrowseError(504, 'The site took too long to answer.');
  if (err?.code === 'ENOTFOUND' || err?.code === 'EAI_AGAIN') return new BrowseError(502, 'That site could not be found.');
  if (/CERT|SSL|TLS|ALTNAME/i.test(String(err?.code))) return new BrowseError(502, 'The site does not have a valid security certificate.');
  return new BrowseError(502, 'The site could not be reached.');
}

/** Only pages of this site: other sites, sandboxed apps (Origin: null) and plain links are refused. */
export function isOwnPage(req) {
  if (req.get(OWN_HEADER)) return false;
  const site = req.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  try {
    return new URL(req.get('origin')).host === req.get('host');
  } catch {
    return false;
  }
}

export function createBrowseRouter({
  enabled = process.env.BROWSER_APP_FETCH !== 'off',
  allowPrivate = false, // For tests, which browse a site on this computer.
  perMinute = PER_MINUTE,
  timeoutMs = TIMEOUT_MS,
  maxBody = MAX_BODY,
  maxHeld = MAX_HELD,
  now = () => Date.now(),
} = {}) {
  const router = express.Router();
  const agentOptions = { keepAlive: true, maxSockets: 24, maxFreeSockets: 8, timeout: 30_000, ...(allowPrivate ? {} : { lookup: publicLookup }) };
  const agents = { http: new http.Agent(agentOptions), https: new https.Agent(agentOptions) };
  const clients = new Map();
  let active = 0;
  let held = 0;

  function takeTurn(ip) {
    const time = now();
    if (clients.size > 5000) for (const [key, item] of clients) if (!item.active && time - item.start > 60_000) clients.delete(key);
    let client = clients.get(ip);
    if (!client) clients.set(ip, (client = { start: time, count: 0, active: 0 }));
    if (time - client.start > 60_000) Object.assign(client, { start: time, count: 0 });
    if (++client.count > perMinute || client.active >= MAX_ACTIVE_PER_CLIENT) throw new BrowseError(429, 'Too many pages at once. Wait a minute and try again.');
    if (active >= MAX_ACTIVE) throw new BrowseError(503, 'The page service is busy. Try again in a moment.');
    client.active++;
    active++;
    return () => {
      client.active--;
      active--;
    };
  }

  // Before the body is read, so strangers cannot make the server take in large ones.
  function admit(req, res, next) {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' });
    if (!enabled) return res.status(503).json({ error: 'Browsing is turned off on this server.' });
    if (!isOwnPage(req)) return res.status(403).json({ error: 'Only the Browser app can use this.' });
    return next();
  }

  router.post(BROWSE_PATH, admit, express.json({ limit: '4mb' }), async (req, res) => {
    let done = null;
    let mine = 0;
    let released = false;
    const hold = (bytes) => {
      if (released) return false;
      mine += bytes;
      held += bytes;
      return held <= maxHeld;
    };
    const release = () => {
      if (released) return;
      released = true;
      held -= mine;
      done?.();
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    res.once('close', () => controller.abort());
    try {
      const input = req.body || {};
      const url = parseTarget(input.url, { allowPrivate });
      const method = String(input.method || 'GET').toUpperCase();
      if (!METHODS.has(method)) throw new BrowseError(400, 'Unknown request method.');
      done = takeTurn(req.ip);
      const body = typeof input.body === 'string' && method !== 'GET' && method !== 'HEAD' ? Buffer.from(input.body, 'base64') : null;
      const headers = {
        accept: '*/*',
        ...cleanHeaders(input.headers),
        'user-agent': req.get('user-agent') || 'Mozilla/5.0',
        'accept-encoding': 'gzip, deflate, br',
        [OWN_HEADER]: '1',
      };
      if (!headers['accept-language'] && req.get('accept-language')) headers['accept-language'] = req.get('accept-language');
      const cookie = cleanHeaders({ c: input.cookie }).c;
      if (cookie) headers.cookie = cookie;
      if (body) headers['content-length'] = String(body.length);
      const result = await fetchOnce({ url, method, headers, body, agents, signal: controller.signal, maxBody, hold });
      const head = Buffer.from(JSON.stringify({ status: result.status, headers: result.headers, setCookies: result.setCookies }));
      const size = Buffer.alloc(4);
      size.writeUInt32BE(head.length);
      res.type('application/octet-stream').send(Buffer.concat([size, head, result.body]));
    } catch (err) {
      const known = explain(err, controller.signal);
      if (!res.headersSent && !res.destroyed) res.status(known.status).json({ error: known.message });
    } finally {
      clearTimeout(timer);
      // A slow reader keeps the reply in memory, so it counts until it is sent.
      if (res.destroyed || res.writableFinished) release(); else res.once('close', release);
    }
  });

  return router;
}
