/* The browser extension's rules, and the desktop's side of the conversation with it. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkTarget, isPublicAddress } from '../extension/features/address.js';
import { createExtension } from '../public/os/extension.js';
import { createWebFetch } from '../public/os/web-fetch.js';

test('extension: only public addresses count as public', () => {
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '[2a00:1450:4009::200e]']) assert.equal(isPublicAddress(ip), true, ip);
  for (const ip of ['', '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.0.1', '224.0.0.1', '255.255.255.255',
    '::1', '::', '::ffff:192.168.0.1', '::ffff:808:808', 'fc00::1', 'fe80::1', 'ff02::1', '64:ff9b::a00:1', '2002:c0a8:1::1', '2001::1', '2001:db8::1', '3fff::1', 'example.com']) assert.equal(isPublicAddress(ip), false, ip);
});

test('extension: refuses addresses that are not ordinary public web pages', () => {
  for (const url of ['https://example.com/a?b=c', 'http://example.com:80/', 'https://8.8.8.8/']) assert.equal(checkTarget(url).protocol.startsWith('http'), true, url);
  for (const url of ['file:///etc/passwd', 'chrome://settings', 'javascript:1', 'nonsense', 'http://localhost/', 'http://a.localhost/', 'http://localhost./', 'http://router/', 'http://printer.local/',
    'http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:10.0.0.1]/', 'https://example.com:8443/', 'https://me:secret@example.com/']) assert.throws(() => checkTarget(url), url);
});

test('extension: is asked by this site only and claims no more than it needs', () => {
  const manifest = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.content_scripts.map((s) => [s.matches, Boolean(s.all_frames)]), [[['https://phygineer.com/*'], false]]);
  assert.deepEqual(manifest.permissions, ['webRequest', 'declarativeNetRequestWithHostAccess']);
  assert.equal(manifest.externally_connectable, undefined);
});

function fakeWindow(answer) {
  const listeners = [], view = {
    location: { origin: 'https://phygineer.com' },
    addEventListener: (type, fn) => listeners.push(fn),
    postMessage(data) {
      queueMicrotask(() => {
        for (const fn of listeners) fn({ source: view, data });
        const reply = answer(data);
        if (reply) for (const fn of listeners) fn({ source: reply.source || view, data: { phyExt: 'answer', id: data.id, ...reply } });
      });
    },
  };
  return view;
}

const hello = { ok: true, result: { version: '1.0.0', methods: ['hello', 'web.fetch'] } };

test('desktop: says when the extension is missing or old, and believes no other window', async () => {
  await assert.rejects(createExtension(fakeWindow(() => null)).call('web.fetch'), { code: 'ENOEXT' });
  await assert.rejects(createExtension(fakeWindow(() => ({ ...hello, source: {} }))).call('web.fetch'), { code: 'ENOEXT' });
  await assert.rejects(createExtension(fakeWindow(() => hello)).call('something.new'), { code: 'EOLDEXT' });
});

test('web fetch: passes a request on and hands back bytes', async () => {
  let seen;
  const web = createWebFetch(createExtension(fakeWindow((data) => {
    if (data.phyExt !== 'ask') return null;
    if (data.method === 'hello') return hello;
    seen = data.params;
    return seen.url.endsWith('/bad') ? { ok: false, error: 'No such luck.' } : { ok: true, result: { status: 200, headers: { a: 'b' }, setCookies: ['x=1'], body: btoa('hi') } };
  })));
  const reply = await web({ url: 'https://a.com/', method: 'POST', body: new TextEncoder().encode('q=1').buffer });
  assert.equal(atob(seen.body), 'q=1');
  assert.equal(new TextDecoder().decode(reply.body), 'hi');
  assert.deepEqual(reply.setCookies, ['x=1']);
  await assert.rejects(web({ url: 'https://a.com/bad' }), /No such luck/);
});
