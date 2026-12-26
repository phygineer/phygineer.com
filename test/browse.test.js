import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { cleanHeaders, isPublicAddress, parseTarget } from '../src/browse.js';
import { createAppMessageHandler } from '../public/os/app-frame.js';
import { parseWebReply, webFetch } from '../public/os/web-fetch.js';

const listen = async (handler) => {
  const server = http.createServer(handler).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}`, close() { server.closeAllConnections(); server.close(); } };
};

describe('Page fetching for the Browser app', () => {
  let site;
  let open;
  let guarded;
  const ask = (origin, body, headers = { 'Sec-Fetch-Site': 'same-origin' }) =>
    fetch(`${origin}/browse/fetch`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

  before(async () => {
    site = await listen((req, res) => {
      if (req.url === '/moved') return res.writeHead(302, { Location: '/next', 'Set-Cookie': ['a=1', 'b=2'] }).end();
      if (req.url === '/big') return res.end(Buffer.alloc(5000));
      if (req.url === '/bomb') return res.writeHead(200, { 'Content-Encoding': 'gzip' }).end(zlib.gzipSync(Buffer.alloc(5000)));
      if (req.url === '/slow') return undefined;
      const chunks = [];
      req.on('data', (c) => chunks.push(c)).on('end', () => {
        res.writeHead(200, { 'Content-Encoding': 'br', 'Content-Type': 'application/json' });
        res.end(zlib.brotliCompressSync(JSON.stringify({ method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString() })));
      });
    });
    open = await listen(createApp({ browseOptions: { allowPrivate: true, maxBody: 2000, timeoutMs: 400, perMinute: 14 } }));
    guarded = await listen(createApp());
  });
  after(() => { for (const s of [site, open, guarded]) s?.close(); });

  it('knows private addresses in every spelling', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:a00:1::', '2001:db8::1', 'nonsense']) assert.equal(isPublicAddress(ip), false, ip);
    for (const ip of ['1.1.1.1', '93.184.216.34', '2606:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
    for (const url of ['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://example.com:22/', 'ftp://example.com/', 'file:///etc/passwd', 'https://a:b@example.com/']) assert.throws(() => parseTarget(url), undefined, url);
    assert.equal(parseTarget('https://example.com/a').href, 'https://example.com/a');
  });

  it('refuses private hosts, including names that resolve to them', async () => {
    for (const url of [site.origin, 'http://127.0.0.1/', 'http://localhost/']) {
      const reply = await ask(guarded.origin, { url });
      assert.equal(reply.status, 403, url);
    }
  });

  it('answers only this site’s own pages', async () => {
    for (const headers of [{}, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { 'Sec-Fetch-Site': 'none' }, { Origin: 'null' }, { Origin: 'https://evil.example' }]) {
      assert.equal((await ask(open.origin, { url: site.origin }, headers)).status, 403, JSON.stringify(headers));
    }
    assert.notEqual((await fetch(`${open.origin}/browse/fetch?url=${site.origin}`)).status, 200);
  });

  it('passes on the request, but not the visitor’s cookies or address', async () => {
    const reply = await ask(open.origin, { url: `${site.origin}/echo`, method: 'POST', cookie: 's=1', body: btoa('hi'), headers: { 'X-Test': 'yes', Host: 'evil', Cookie: 'no=1', 'X-Forwarded-For': '1.2.3.4' } }, { 'Sec-Fetch-Site': 'same-origin', Cookie: 'desktop=secret' });
    const { status, body } = parseWebReply(await reply.arrayBuffer());
    const seen = JSON.parse(new TextDecoder().decode(body));
    assert.equal(status, 200);
    assert.equal(seen.method, 'POST');
    assert.equal(seen.body, 'hi');
    assert.equal(seen.headers.cookie, 's=1');
    assert.equal(seen.headers['x-test'], 'yes');
    assert.equal(seen.headers.host, new URL(site.origin).host);
    assert.equal(seen.headers['x-forwarded-for'], undefined);
    assert.deepEqual(cleanHeaders({ 'sec-fetch-site': 'x', 'a b': 'c', ok: 'a\r\nb' }), {});
  });

  it('hands redirects and cookies back instead of following them', async () => {
    const head = parseWebReply(await (await ask(open.origin, { url: `${site.origin}/moved` })).arrayBuffer());
    assert.equal(head.status, 302);
    assert.equal(head.headers.location, '/next');
    assert.deepEqual(head.setCookies, ['a=1', 'b=2']);
    assert.equal(head.headers['set-cookie'], undefined);
  });

  it('limits size (also once unpacked), time and rate', async () => {
    assert.equal((await ask(open.origin, { url: `${site.origin}/big` })).status, 413);
    assert.equal((await ask(open.origin, { url: `${site.origin}/bomb` })).status, 413);
    assert.equal((await ask(open.origin, { url: `${site.origin}/slow` })).status, 504);
    let last;
    for (let i = 0; i < 14; i++) last = (await ask(open.origin, { url: `${site.origin}/echo` })).status;
    assert.equal(last, 429);
  });

  it('never calls itself, and turns strangers away before reading what they send', async () => {
    const twice = await ask(open.origin, { url: `${open.origin}/browse/fetch`, method: 'POST', headers: { Origin: open.origin, 'Content-Type': 'application/json' }, body: btoa(JSON.stringify({ url: site.origin })) }, { 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': '9.9.9.9' });
    assert.equal(parseWebReply(await twice.arrayBuffer()).status, 403);
    const unread = await fetch(`${guarded.origin}/browse/fetch`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'not JSON' });
    assert.equal(unread.status, 403);
  });

  it('limits what it holds in memory, and lets go of it', async () => {
    const small = await listen(createApp({ browseOptions: { allowPrivate: true, maxHeld: 3000 } }));
    try {
      for (let i = 0; i < 12; i++) assert.equal((await ask(small.origin, { url: `${site.origin}/echo`, method: 'POST', body: btoa('a'.repeat(1000)) })).status, 200, `page ${i}`);
      assert.equal((await ask(small.origin, { url: `${site.origin}/big` })).status, 503);
      assert.equal((await ask(small.origin, { url: `${site.origin}/echo` })).status, 200);
    } finally { small.close(); }
  });

  it('serves the Browser app and no other', async () => {
    for (const [slug, allowed] of [['browser', true], ['notes', false], ['my-app', false]]) {
      const replies = [];
      const frame = { postMessage: (message) => replies.push(message) };
      const handle = createAppMessageHandler({ slug, getFrameWindow: () => frame, web: async ({ url }) => ({ url, body: new ArrayBuffer(1) }) });
      await handle({ source: frame, data: { phy: 'web.fetch', id: 1, request: { url: 'https://a.com/' } } });
      assert.equal(replies[0].ok, allowed, slug);
    }
    await assert.rejects(webFetch({ url: 'https://a.com' }, async () => new Response('{"error":"Nope"}', { status: 403 })), /Nope/);
  });
});
