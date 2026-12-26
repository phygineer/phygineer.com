/* The browser extension's rules, and the desktop's side of the conversation with it. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkTarget, isPublicAddress } from '../extension/features/address.js';
import {
  MAX_TEXT_LENGTH,
  ackPendingClips,
  enqueuePendingClip,
  filterPendingClips,
  normalizeClip,
} from '../extension/features/clip.js';
import { createApp } from '../src/app.js';
import { EXTENSION_VERSION, OS_VERSION, isOlder } from '../public/os/version.js';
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
  assert.deepEqual(manifest.permissions, ['webRequest', 'declarativeNetRequestWithHostAccess', 'activeTab', 'scripting', 'storage']);
  assert.deepEqual(manifest.host_permissions, ['http://*/*', 'https://*/*']);
  assert.equal(manifest.action?.default_popup, 'popup.html');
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

test('versions: the desktop, package.json and the extension agree', () => {
  const read = (file) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')).version;
  assert.equal(OS_VERSION, read('package.json'));
  assert.equal(EXTENSION_VERSION, read('extension/manifest.json'));
  assert.equal(isOlder('1.9.0', '1.10.0'), true);
  assert.equal(isOlder('1.0.0', '1.0.0'), false);
  assert.equal(isOlder('2.0.0', '1.9.9'), false);
});

test('download: the site hands out the extension as a ZIP that unzip accepts', async () => {
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const folder = mkdtempSync(path.join(os.tmpdir(), 'phygineer-zip-'));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/extension.zip`);
    assert.equal(response.headers.get('content-disposition'), `attachment; filename="phygineer-extension-${EXTENSION_VERSION}.zip"`);
    const file = path.join(folder, 'x.zip');
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    execFileSync('unzip', ['-q', file, '-d', path.join(folder, 'out')]); // Fails on any damage.
    for (const name of ['manifest.json', 'background.js', 'content.js', 'popup.html', 'popup.js', 'features/web-fetch.js', 'features/address.js', 'features/clip.js', 'features/desktops.js', 'features/destination.js', 'features/download.js', 'features/tab-sets.js', 'icons/128.png']) {
      assert.deepEqual(readFileSync(path.join(folder, 'out', name)), readFileSync(new URL(`../extension/${name}`, import.meta.url)), name);
    }
    assert.equal(existsSync(path.join(folder, 'out/README.md')), false);
  } finally {
    rmSync(folder, { recursive: true, force: true });
    server.close();
  }
});

test('extension clip: validates untrusted input, bounds sizes, and manages pending queue', () => {
  assert.throws(() => normalizeClip({ url: 'javascript:alert(1)', title: 'x', text: 'y' }), { code: 'EINVAL' });
  assert.throws(() => normalizeClip({ url: 'file:///etc/passwd', title: 'x', text: 'y' }), { code: 'EINVAL' });
  assert.throws(() => normalizeClip({
    url: 'https://example.com',
    image: { mime: 'image/svg+xml', base64: btoa('<svg/>') },
  }), { code: 'EINVAL' });

  const huge = 'a'.repeat(MAX_TEXT_LENGTH + 500);
  const clip = normalizeClip({
    id: 'clip_12345678',
    url: 'https://example.com/article',
    title: 'Hello\n\x00World',
    text: `line1\r\n\x07${huge}`,
    image: { mime: 'image/png', base64: btoa('pngbytes') },
    capturedAt: '2026-12-26T10:00:00.000Z',
  });
  assert.equal(clip.v, 1);
  assert.equal(clip.title, 'Hello World');
  assert.equal(clip.text.length, MAX_TEXT_LENGTH);
  assert.equal(clip.image.mime, 'image/png');

  let queue = enqueuePendingClip([], { clip, targetDesktopId: 'desk-1' });
  queue = enqueuePendingClip(queue, { clip, targetDesktopId: 'desk-1' }); // dedup by id
  assert.equal(queue.length, 1);
  assert.equal(filterPendingClips(queue, { desktopId: 'desk-1' }).length, 1);
  assert.equal(filterPendingClips(queue, { desktopId: 'desk-2' }).length, 0);
  assert.equal(ackPendingClips(queue, ['clip_12345678']).length, 0);
});

test('desktop extension bridge: sends versioned ask and receives events from self only', async () => {
  const listeners = [];
  let posted = null;
  const view = {
    location: { origin: 'https://phygineer.com' },
    addEventListener: (_type, fn) => listeners.push(fn),
    postMessage(data) {
      posted = data;
      queueMicrotask(() => {
        for (const fn of listeners) {
          fn({ source: view, data: { phyExt: 'answer', id: data.id, ok: true, result: { version: '1.0.0', methods: ['hello'] } } });
        }
      });
    },
  };
  const ext = createExtension(view);
  await ext.info();
  assert.equal(posted.v, 1);

  const seen = [];
  ext.on('clip.added', (payload) => seen.push(payload));
  for (const fn of listeners) fn({ source: {}, data: { phyExt: 'event', v: 1, event: 'clip.added', payload: { id: 'spoof' } } });
  for (const fn of listeners) fn({ source: view, data: { phyExt: 'event', v: 1, event: 'clip.added', payload: { id: 'real' } } });
  assert.deepEqual(seen, [{ id: 'real' }]);
});
