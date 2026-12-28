import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadFrameSource } from '../public/os/app-frame.js';
import { createCatalogFetch, offlineReady, packageUrl } from '../public/os/cache.js';
import { fetchCatalog } from '../public/os/catalog.js';
import { createApp } from '../src/app.js';
import {
  getInstallProtectionStatus,
  isStandaloneMode,
} from '../public/os/settings.js';
import {
  API_CACHE,
  APPS_CACHE,
  CACHE_PREFIX,
  CURRENT_CACHES,
  SHELL_ASSETS,
  SHELL_CACHE,
  SHELL_FALLBACK_KEY,
  classifyRequest,
  cleanupOldCaches,
  getStaleCacheNames,
  installDesktop,
  isCacheableResponse,
  isSimAssetUrl,
  navigateShell,
  networkFirst,
  precacheShell,
  resolveFetchResponse,
  staleWhileRevalidate,
} from '../public/os/sw.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '..', 'public');
const ORIGIN = 'https://phygineer.example';

function keyFor(request) {
  return typeof request === 'string' ? request : request.url;
}

function createFakeCacheStorage() {
  const buckets = new Map();

  function makeCache(name) {
    if (!buckets.has(name)) buckets.set(name, new Map());
    const map = buckets.get(name);
    return {
      async addAll(urls) {
        for (const url of urls) {
          map.set(url, { ok: true, status: 200, type: 'basic', url, body: `precached:${url}` });
        }
      },
      async keys() {
        return [...map.keys()].map(key => new URL(key, ORIGIN)).map(url => ({ url: url.href }));
      },
      async match(request) {
        const entry = map.get(keyFor(request));
        return entry instanceof Response ? entry.clone() : entry;
      },
      async put(request, response) {
        map.set(keyFor(request), response);
      },
      async delete(request) {
        return map.delete(keyFor(request));
      },
    };
  }

  return {
    buckets,
    async open(name) {
      return makeCache(name);
    },
    async keys() {
      return Array.from(buckets.keys());
    },
    async delete(name) {
      return buckets.delete(name);
    },
  };
}

function fakeResponse(body, { ok = true, status = 200, type = 'basic' } = {}) {
  return {
    ok,
    status,
    type,
    body,
    clone() {
      return fakeResponse(body, { ok, status, type });
    },
  };
}

describe('PWA manifest and shell head', () => {
  it('ships a valid manifest.webmanifest with standalone display, colors, and existing icons', async () => {
    const raw = await readFile(path.join(publicDir, 'os', 'manifest.webmanifest'), 'utf8');
    const manifest = JSON.parse(raw);

    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, '/');
    assert.equal(manifest.scope, '/');
    assert.ok(typeof manifest.name === 'string' && manifest.name.length > 0);
    assert.ok(typeof manifest.short_name === 'string' && manifest.short_name.length > 0);
    assert.equal(manifest.theme_color, '#3b82f6');
    assert.equal(manifest.background_color, '#f6faff');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);

    const hasMaskable = manifest.icons.some((icon) => icon.purpose === 'maskable');
    assert.equal(hasMaskable, true, 'manifest should include a maskable icon');

    for (const icon of manifest.icons) {
      assert.ok(icon.src.startsWith('/'), `icon src should be rooted: ${icon.src}`);
      await access(path.join(publicDir, icon.src.slice(1)));
    }
  });

  it('links the manifest and standalone metadata in public/os/index.html', async () => {
    const html = await readFile(path.join(publicDir, 'os', 'index.html'), 'utf8');
    assert.match(html, /<link\s+rel="manifest"\s+href="\/os\/manifest\.webmanifest">/);
    assert.match(html, /<meta\s+name="apple-mobile-web-app-capable"\s+content="yes">/);
    assert.match(html, /<meta\s+name="apple-mobile-web-app-title"\s+content="Phygineer">/);
    assert.match(html, /<meta\s+name="theme-color"\s+content="#3b82f6">/);
  });
});

describe('service worker pure logic and caching', () => {
  it('precaches only files that actually exist and excludes sw.js itself', async () => {
    assert.equal(SHELL_ASSETS.includes('/os/sw.js'), false);
    // The on-device model's engine is 27 MB and is kept with the model.
    assert.equal(SHELL_ASSETS.some((asset) => asset.includes('ort-webgpu.wasm')), false);
    assert.equal(classifyRequest('/os/providers/ort-webgpu.wasm?v=1', { origin: 'http://localhost' }).strategy, 'ignore');
    assert.ok(SHELL_ASSETS.includes('/'));
    assert.ok(SHELL_ASSETS.includes(SHELL_FALLBACK_KEY));
    assert.ok(SHELL_ASSETS.includes('/os/manifest.webmanifest'));

    for (const asset of SHELL_ASSETS) {
      if (asset === '/') continue;
      const simAsset = asset.match(/^\/experiments\/([a-z0-9-]+)\/sim\/(.+)$/);
      const file = simAsset
        ? path.join(publicDir, '..', 'builtin-sims', simAsset[1], simAsset[2])
        : path.join(publicDir, asset.slice(1));
      await access(file);
    }
  });

  it('identifies only stale versioned Phygineer caches for cleanup', () => {
    const existing = [
      `${CACHE_PREFIX}shell-v0`,
      `${CACHE_PREFIX}apps-v0`,
      `${CACHE_PREFIX}api-v0`,
      ...CURRENT_CACHES,
      'other-app-cache-v1',
    ];
    assert.deepEqual(getStaleCacheNames(existing), [
      `${CACHE_PREFIX}shell-v0`,
      `${CACHE_PREFIX}apps-v0`,
      `${CACHE_PREFIX}api-v0`,
    ]);
  });

  it('validates cacheable responses and sim asset URLs', () => {
    assert.equal(isCacheableResponse(fakeResponse('ok')), true);
    assert.equal(isCacheableResponse(fakeResponse('cors', { type: 'cors' })), true);
    assert.equal(isCacheableResponse(fakeResponse('err', { ok: false, status: 404 })), false);
    assert.equal(isCacheableResponse(fakeResponse('opaque', { type: 'opaque' })), false);
    assert.equal(isCacheableResponse(null), false);

    assert.equal(
      isSimAssetUrl(`${ORIGIN}/experiments/double-pendulum-chaos/sim/index.html`, ORIGIN),
      true,
    );
    assert.equal(
      isSimAssetUrl('https://evil.example/experiments/x/sim/index.html', ORIGIN),
      false,
    );
    assert.equal(isSimAssetUrl(`${ORIGIN}/rest/experiments`, ORIGIN), false);
    assert.equal(isSimAssetUrl('javascript:alert(1)', ORIGIN), false);
  });

  it('classifies requests into the intended caching strategies', () => {
    assert.deepEqual(classifyRequest(`${ORIGIN}/rest/experiments`, { origin: ORIGIN }), {
      strategy: 'network-first',
      cacheName: API_CACHE,
    });
    assert.deepEqual(classifyRequest(`${ORIGIN}/rest/categories`, { origin: ORIGIN }), {
      strategy: 'network-first',
      cacheName: API_CACHE,
    });
    assert.deepEqual(classifyRequest(`${ORIGIN}/rest/health`, { origin: ORIGIN }), {
      strategy: 'network-only',
    });
    assert.deepEqual(classifyRequest(`${ORIGIN}/mcp`, { origin: ORIGIN }), {
      strategy: 'network-only',
    });
    assert.deepEqual(classifyRequest(`${ORIGIN}/mcp/bridge`, { origin: ORIGIN }), {
      strategy: 'network-only',
    });
    assert.deepEqual(classifyRequest(`${ORIGIN}/os/sw.js`, { origin: ORIGIN }), {
      strategy: 'network-only',
    });
    assert.deepEqual(
      classifyRequest(`${ORIGIN}/experiments/wave-tank/s/abc-123`, { origin: ORIGIN }),
      { strategy: 'network-only' },
    );
    assert.deepEqual(
      classifyRequest(`${ORIGIN}/experiments/wave-tank/sim/index.html`, { origin: ORIGIN }),
      { strategy: 'stale-while-revalidate', cacheName: APPS_CACHE },
    );
    assert.deepEqual(
      classifyRequest(`${ORIGIN}/apps/wave-tank`, { mode: 'navigate', origin: ORIGIN }),
      {
        strategy: 'navigate-shell',
        cacheName: SHELL_CACHE,
        fallbackKey: SHELL_FALLBACK_KEY,
      },
    );
    assert.deepEqual(
      classifyRequest(`${ORIGIN}/`, { mode: 'navigate', origin: ORIGIN }),
      {
        strategy: 'navigate-shell',
        cacheName: SHELL_CACHE,
        fallbackKey: SHELL_FALLBACK_KEY,
      },
    );
    assert.deepEqual(classifyRequest(`${ORIGIN}/os/theme.css`, { origin: ORIGIN }), {
      strategy: 'stale-while-revalidate',
      cacheName: SHELL_CACHE,
    });
    assert.deepEqual(classifyRequest(`${ORIGIN}/kit/phy.js`, { origin: ORIGIN }), {
      strategy: 'stale-while-revalidate',
      cacheName: SHELL_CACHE,
    });
    assert.deepEqual(
      classifyRequest(`${ORIGIN}/rest/experiments`, { method: 'POST', origin: ORIGIN }),
      { strategy: 'ignore' },
    );
    assert.deepEqual(classifyRequest('https://other.example/os/theme.css', { origin: ORIGIN }), {
      strategy: 'ignore',
    });
    assert.deepEqual(classifyRequest(`${ORIGIN}/about`, { origin: ORIGIN }), {
      strategy: 'ignore',
    });
  });

  it('precaches the shell and removes stale caches on activate', async () => {
    const caches = createFakeCacheStorage();
    caches.buckets.set(`${CACHE_PREFIX}shell-old`, new Map());
    caches.buckets.set('unrelated-cache', new Map());

    await precacheShell({ caches });
    assert.equal(caches.buckets.get(SHELL_CACHE).size, SHELL_ASSETS.length);

    const removed = await cleanupOldCaches({ caches });
    assert.deepEqual(removed, [`${CACHE_PREFIX}shell-old`]);
    assert.equal(caches.buckets.has(SHELL_CACHE), true);
    assert.equal(caches.buckets.has('unrelated-cache'), true);
    assert.equal(caches.buckets.has(`${CACHE_PREFIX}shell-old`), false);
  });

  it('preserves network responses when cache storage is unavailable or full', async () => {
    const fail = async () => { throw new Error('Storage unavailable'); };
    for (const caches of [
      { open: fail },
      { open: async () => ({ match: async () => undefined, put: fail }) },
    ]) {
      const fetch = async () => new Response('online');
      for (const strategy of [networkFirst, navigateShell, staleWhileRevalidate]) {
        const response = await strategy('/', { caches, fetch, cacheName: SHELL_CACHE });
        assert.equal(await response.text(), 'online');
      }
      const response = await createCatalogFetch(caches, fetch)('/rest/categories');
      assert.equal(await response.text(), 'online');
    }
  });

  it('seeds every catalog page before a worker controls the first visit', async () => {
    const caches = createFakeCacheStorage();
    const fetchImpl = createCatalogFetch(caches, async (url) => {
      if (url === '/rest/categories') return Response.json([{ slug: 'physics' }]);
      const page = new URL(url, ORIGIN).searchParams.get('page');
      return Response.json({
        items: [{ slug: 'app-' + page, category: 'physics' }],
        pagination: { totalPages: 2 },
      });
    });
    const online = await fetchCatalog({ fetchImpl });
    assert.equal(online.apps.length, 2);
    const offline = await fetchCatalog({
      fetchImpl: (url) => networkFirst(url, {
        caches, cacheName: API_CACHE,
        fetch: async () => { throw new Error('Offline'); },
      }),
    });
    assert.deepEqual(offline, online);
  });

  it('uses network-first for /rest and falls back to cache when offline', async () => {
    const caches = createFakeCacheStorage();
    const req = { url: `${ORIGIN}/rest/categories`, method: 'GET', mode: 'cors' };

    const onlineRes = await networkFirst(req, {
      caches,
      cacheName: API_CACHE,
      fetch: async () => fakeResponse('fresh-json'),
    });
    assert.equal(onlineRes.body, 'fresh-json');

    const offlineRes = await networkFirst(req, {
      caches,
      cacheName: API_CACHE,
      fetch: async () => {
        throw new Error('offline');
      },
    });
    assert.equal(offlineRes.body, 'fresh-json');

    const missingRes = await networkFirst(
      { url: `${ORIGIN}/rest/unknown`, method: 'GET', mode: 'cors' },
      {
        caches,
        cacheName: API_CACHE,
        fetch: async () => {
          throw new Error('offline');
        },
      },
    );
    assert.equal(missingRes.status, 503);
  });

  it('falls back to cached shell for /apps/<slug> navigations while offline', async () => {
    const caches = createFakeCacheStorage();
    await precacheShell({ caches });

    const navReq = { url: `${ORIGIN}/apps/wave-tank`, method: 'GET', mode: 'navigate' };
    const offline = await navigateShell(navReq, {
      caches,
      cacheName: SHELL_CACHE,
      fetch: async () => {
        throw new Error('network down');
      },
    });
    assert.equal(offline.body, `precached:${SHELL_FALLBACK_KEY}`);

    const online = await navigateShell(navReq, {
      caches,
      cacheName: SHELL_CACHE,
      fetch: async () => fakeResponse('app-meta-html'),
    });
    assert.equal(online.body, 'app-meta-html');
  });

  it('serves cached opened apps immediately and refreshes them in background', async () => {
    const caches = createFakeCacheStorage();
    const req = {
      url: `${ORIGIN}/experiments/wave-tank/sim/index.html`,
      method: 'GET',
      mode: 'cors',
    };

    const first = await staleWhileRevalidate(req, {
      caches,
      cacheName: APPS_CACHE,
      fetch: async () => fakeResponse('sim-v1'),
    });
    assert.equal(first.body, 'sim-v1');

    let bgPromise = null;
    const second = await staleWhileRevalidate(req, {
      caches,
      cacheName: APPS_CACHE,
      fetch: async () => fakeResponse('sim-v2'),
      onBackground: (p) => {
        bgPromise = p;
      },
    });
    assert.equal(second.body, 'sim-v1');
    assert.ok(bgPromise);
    await bgPromise;

    const third = await staleWhileRevalidate(req, {
      caches,
      cacheName: APPS_CACHE,
      fetch: async () => {
        throw new Error('offline');
      },
    });
    assert.equal(third.body, 'sim-v2');
  });

  it('returns null from resolveFetchResponse for unintercepted requests', () => {
    const caches = createFakeCacheStorage();
    assert.equal(
      resolveFetchResponse(
        { url: `${ORIGIN}/mcp`, method: 'GET', mode: 'cors' },
        { caches, fetch: async () => fakeResponse('x'), origin: ORIGIN },
      ),
      null,
    );
    assert.equal(
      resolveFetchResponse(
        { url: `${ORIGIN}/rest/experiments`, method: 'POST', mode: 'cors' },
        { caches, fetch: async () => fakeResponse('x'), origin: ORIGIN },
      ),
      null,
    );
  });
});

describe('PWA server headers', () => {
  it('opens the entire catalog from an installed desktop after server shutdown', async () => {
    const app = createApp();
    let server;
    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    const origin = 'http://127.0.0.1:' + server.address().port;
    const caches = createFakeCacheStorage();
    try {
      await installDesktop({ caches, fetch: url => fetch(origin + url) });
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
    assert.equal(await offlineReady(caches), true);
    let calls = 0;
    const offline = { caches, origin, fetch: async () => {
      calls++;
      return new Response('Bad gateway', { status: 502 });
    } };
    const shell = await resolveFetchResponse({ url: '/apps/face-designer', mode: 'navigate' }, offline);
    assert.equal(shell.body, 'precached:' + SHELL_FALLBACK_KEY);
    const { apps } = await fetchCatalog({ fetchImpl: url => resolveFetchResponse(url, offline) });
    assert.equal(apps.length, 34);
    assert.equal(calls, 0);
    for (const { slug } of apps) {
      const frame = {};
      await loadFrameSource(frame, slug, 'online-only', caches);
      assert.ok(frame.srcdoc, slug);
      assert.ok(frame.srcdoc.includes('data-app="' + slug + '"'), slug);
      assert.match(frame.srcdoc, /href="data:text\/css;base64,/);
      const styles = [...frame.srcdoc.matchAll(/href="data:text\/css;base64,([^"]+)"/g)]
        .map(match => Buffer.from(match[1], 'base64').toString());
      assert.ok(styles.some(css => css.includes('--os-action') && css.includes('data:font/woff2')), slug);
      assert.doesNotMatch(frame.srcdoc, /<(?:link|script)\b[^>]*?(?:src|href)=["'](?!data:)/i, slug);
    }
    await (await caches.open(APPS_CACHE)).delete(packageUrl('face-designer'));
    assert.equal(await offlineReady(caches), false);
  });

  it('does not report a partial installation as ready', async () => {
    const caches = createFakeCacheStorage();
    await assert.rejects(installDesktop({ caches, fetch: async url => {
      if (url.startsWith('/offline/')) return new Response('', { status: 503 });
      return Response.json({ items: [{ slug: 'sample' }] });
    } }), /Failed to download/);
    assert.equal(await offlineReady(caches), false);
  });

  it('serves /os/sw.js with Service-Worker-Allowed: / and manifest with proper content type', async () => {
    const app = createApp();
    let server;
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    try {
      const swRes = await fetch(`${baseUrl}/os/sw.js`);
      assert.equal(swRes.status, 200);
      assert.equal(swRes.headers.get('service-worker-allowed'), '/');
      assert.equal(swRes.headers.get('cache-control'), 'no-cache');

      const manifestRes = await fetch(`${baseUrl}/os/manifest.webmanifest`);
      assert.equal(manifestRes.status, 200);
      assert.match(manifestRes.headers.get('content-type') || '', /application\/manifest\+json/);
      const manifest = await manifestRes.json();
      assert.equal(manifest.display, 'standalone');
    } finally {
      await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});

describe('Settings install protection status', () => {
  it('detects standalone mode via matchMedia or navigator.standalone', () => {
    assert.equal(isStandaloneMode({ matchMedia: () => ({ matches: false }), nav: {} }), false);
    assert.equal(isStandaloneMode({ matchMedia: () => ({ matches: true }), nav: {} }), true);
    assert.equal(
      isStandaloneMode({ matchMedia: () => ({ matches: false }), nav: { standalone: true } }),
      true,
    );
  });

  it('explains Safari 7-day eviction protection in all install states', () => {
    const installed = getInstallProtectionStatus({ standalone: true });
    assert.equal(installed.tone, 'ok');
    assert.equal(installed.title, 'Installed');
    assert.match(installed.detail, /Safari/i);
    assert.match(installed.detail, /7-day/i);

    const ready = getInstallProtectionStatus({ standalone: false, installAvailable: true });
    assert.equal(ready.title, 'Ready to install');
    assert.match(ready.detail, /Safari/i);
    assert.match(ready.detail, /7-day/i);

    const notInstalled = getInstallProtectionStatus({ standalone: false, installAvailable: false });
    assert.equal(notInstalled.title, 'Not installed');
    assert.match(notInstalled.detail, /Safari/i);
    assert.match(notInstalled.detail, /7-day/i);
  });
});
