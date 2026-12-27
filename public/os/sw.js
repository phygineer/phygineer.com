/*
 * Service worker for Phygineer Web OS.
 * Pure constants and strategy helpers are exported so node:test can import
 * this module without a ServiceWorkerGlobalScope. Event listeners only attach
 * when running inside a service worker context.
 */

import { fetchCatalog } from './catalog.js';
import {
  OFFLINE_INDEX, packageUrl,
  API_CACHE, APPS_CACHE, CACHE_PREFIX, SHELL_CACHE,
  fetchAndCache, isCacheableResponse, openCache,
} from './cache.js';

export {
  API_CACHE, APPS_CACHE, CACHE_PREFIX, CACHE_VERSION, SHELL_CACHE, isCacheableResponse,
} from './cache.js';

export const CURRENT_CACHES = Object.freeze([SHELL_CACHE, APPS_CACHE, API_CACHE]);
export const SHELL_FALLBACK_KEY = '/os/index.html';

export const SHELL_ASSETS = Object.freeze([
  '/',
  '/os/index.html',
  '/os/theme.css',
  '/os/grove.png',
  '/os/terracotta.png',
  '/os/silk.png',
  '/os/wallpaper.js',
  '/os/shell.css',
  '/os/home.css',
  '/os/workspace-view.css',
  '/os/tools-ui.css',
  '/os/personalization.css',
  '/os/personalization.js',
  '/os/widget-model.js',
  '/os/widget-editor.js',
  '/os/widgets.js',
  '/os/weather.js',
  '/os/fonts/inter.woff2',
  '/os/fonts/geist.woff2',
  '/os/manifest.webmanifest',
  '/os/recover.js',
  '/os/boot.js',
  '/os/storage-lock.js',
  '/os/opfs-blobs.js',
  '/os/backup-format.js',
  '/os/storage-health.js',
  '/os/revisions.js',
  '/os/jobs.js',
  '/os/workflows.js',
  '/os/change-dialogs.js',
  '/os/pane-kit.js',
  '/os/jobs-pane.js',
  '/os/storage-pane.js',
  '/os/jobs.css',
  '/os/providers-pane.css',
  '/os/providers-pane.js',
  '/os/providers/errors.js',
  '/os/doc-store.js',
  '/os/documents.js',
  '/os/document-opener.js',
  '/os/files-ops.js',
  '/os/files.css',
  '/os/code-preview.js',
  '/os/code-package.js',
  '/os/project-folder.js',
  '/os/project-board.js',
  '/os/archive-zip.js',
  '/os/workspaces.js',
  '/os/workspace-session.js',
  '/os/pane-divider.js',
  '/os/typing-guard.js',
  '/os/workspace-view.js',
  '/os/shell-host.js',
  '/os/home.js',
  '/os/demo-projects.js',
  '/os/search-core.js',
  '/os/search-worker.js',
  '/os/search-index-worker.js',
  '/os/search-index.js',
  '/os/pdf-text.js',
  '/os/citations.js',
  '/os/research.js',
  '/experiments/pdf-studio/sim/vendor/pdfjs.js',
  '/experiments/pdf-studio/sim/assets/pdf.worker.js',
  '/os/grants.js',
  '/os/audit.js',
  '/os/dispatch.js',
  '/os/proposals.js',
  '/os/workspace-tools.js',
  '/os/workbench-core.js',
  '/os/workbench.js',
  '/os/provider-fixture.js',
  '/os/agent-markdown.js',
  '/os/agent-citations.js',
  '/os/providers/index.js',
  '/os/providers/shared.js',
  '/os/providers/sse.js',
  '/os/providers/anthropic.js',
  '/os/providers/http.js',
  '/os/providers/openai.js',
  '/os/export-zip.js',
  '/os/format.html',
  '/os/format.css',
  '/os/format.js',
  '/os/providers/local.js',
  '/os/providers/local-model.js',
  '/os/providers/local-worker.js',
  '/os/providers/qwen-text.js',
  '/os/packages.js',
  '/os/app-commands.js',
  '/os/app-handlers.js',
  '/os/app-platform.js',
  '/os/app-library.js',
  '/os/app-library-ui.js',
  '/os/app-library-dialogs.js',
  '/os/app-library.css',
  '/os/clips.js',
  '/os/companion.js',
  '/os/companion-panel.js',
  '/os/workbench.css',
  '/os/cache.js',
  '/os/state.js',
  '/os/storage.js',
  '/os/keys.js',
  '/os/migrate.js',
  '/os/catalog.js',
  '/os/desktop.js',
  '/os/dock.js',
  '/os/drawer.js',
  '/os/store.js',
  '/os/wm.js',
  '/os/geometry.js',
  '/os/app-frame.js',
  '/os/tab-host.js',
  '/os/app-requests.js',
  '/os/capture.js',
  '/os/speech.js',
  '/os/capture-worklet.js',
  '/os/user-apps.js',
  '/os/files.js',
  '/os/titlebar.js',
  '/os/fs.js',
  '/os/disk-fs.js',
  '/os/backup.js',
  '/os/settings.js',
  '/os/agent.js',
  '/os/agent-tools.js',
  '/os/phone.js',
  '/os/intro.js',
  '/os/router.js',
  '/os/desktop-tools.js',
  '/os/shortcuts.js',
  '/os/web-fetch.js',
  '/os/extension.js',
  '/os/version.js',
  '/os/search.js',
  '/os/switcher.js',
  '/os/notifications.js',
  '/os/notification-center.js',
  '/icons.js',
  '/kit/phy.js',
  '/kit/phy.css',
  '/kit/studio.css',
  '/kit/app.css',
  '/kit/studio-ui.css',
  '/kit/studio-ui.js',
  '/kit/game-help.js',
  '/kit/titlebar.js',
  '/kit/studio-library.js',
  '/kit/file-meta.js',
  '/kit/file-info.js',
  '/kit/project.js',
  '/kit/watermark.js',
  '/kit/layers.js',
  '/kit/sound.js',
  '/kit/speech.js',
  '/kit/appearance.js',
  '/favicon.ico',
  '/favicon.svg',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
]);

const ICON_PATHS = new Set([
  '/icons.js',
  '/favicon.ico',
  '/favicon.svg',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
]);

const SIM_PATH_RE = /^\/experiments\/[^/]+\/sim(?:\/|$)/;
const SESSION_PATH_RE = /^\/experiments\/[^/]+\/s(?:\/|$)/;
const APP_ROUTE_RE = /^\/apps\/[^/]+\/?$/;

/* -------------------------------------------------------------------------- */
/*                                Pure helpers                                */
/* -------------------------------------------------------------------------- */

/**
 * Return versioned Phygineer caches that should be deleted during activation.
 * Unrelated caches on the same origin are left untouched.
 */
export function getStaleCacheNames(
  existingNames,
  currentNames = CURRENT_CACHES,
  prefix = CACHE_PREFIX,
) {
  const keep = new Set(currentNames);
  const stale = [];
  for (const name of existingNames || []) {
    if (typeof name === 'string' && name.startsWith(prefix) && !keep.has(name)) {
      stale.push(name);
    }
  }
  return stale;
}

/**
 * Return true for same-origin opened-app URLs (/experiments/<slug>/sim/...).
 */
export function isSimAssetUrl(requestUrl, origin) {
  try {
    const parsed = new URL(requestUrl, origin || 'http://localhost');
    if (origin && parsed.origin !== origin) return false;
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? SIM_PATH_RE.test(parsed.pathname)
      : false;
  } catch {
    return false;
  }
}

/**
 * Classify how the service worker should handle a request.
 * Returns { strategy, cacheName?, fallbackKey? }.
 */
export function classifyRequest(
  requestUrl,
  { method = 'GET', mode = 'cors', origin } = {},
) {
  if (String(method).toUpperCase() !== 'GET') {
    return { strategy: 'ignore' };
  }

  let parsed;
  try {
    parsed = new URL(requestUrl, origin || 'http://localhost');
  } catch {
    return { strategy: 'ignore' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { strategy: 'ignore' };
  }

  if (origin && parsed.origin !== origin) {
    return { strategy: 'ignore' };
  }

  const pathname = parsed.pathname;

  // Never cache the service worker script itself so updates are always discovered.
  if (pathname === '/os/sw.js') {
    return { strategy: 'network-only' };
  }

  // The on-device model's engine is kept with the model, not in the desktop's own cache.
  if (pathname === '/os/providers/ort-webgpu.wasm') {
    return { strategy: 'ignore' };
  }

  // Live MCP endpoints, bridge streams, session routes, and health checks stay live.
  if (
    pathname === '/mcp' ||
    pathname.startsWith('/mcp/') ||
    /^\/[a-z0-9-]+(?:\/[a-z0-9-]+)?\/mcp(?:\/code)?\/?$/.test(pathname) ||
    pathname === '/rest/health' ||
    pathname === '/health' ||
    SESSION_PATH_RE.test(pathname)
  ) {
    return { strategy: 'network-only' };
  }

  // API catalog requests use network-first with offline cache fallback.
  if (pathname === '/rest' || pathname.startsWith('/rest/')) {
    return { strategy: 'network-first', cacheName: API_CACHE };
  }

  // Opened experiment apps are cached so they continue working offline.
  if (SIM_PATH_RE.test(pathname) && SHELL_ASSETS.includes(pathname)) {
    return { strategy: 'stale-while-revalidate', cacheName: SHELL_CACHE };
  }
  if (SIM_PATH_RE.test(pathname)) {
    return { strategy: 'stale-while-revalidate', cacheName: APPS_CACHE };
  }

  // Shell navigations (/ and /apps/<slug>) try network first for per-app metadata,
  // falling back to the cached shell when offline.
  if (mode === 'navigate' && (pathname === '/' || APP_ROUTE_RE.test(pathname))) {
    return {
      strategy: 'navigate-shell',
      cacheName: SHELL_CACHE,
      fallbackKey: SHELL_FALLBACK_KEY,
    };
  }

  // Shell assets and shared runtime kit files.
  if (
    pathname.startsWith('/os/') ||
    pathname.startsWith('/kit/') ||
    ICON_PATHS.has(pathname)
  ) {
    return { strategy: 'stale-while-revalidate', cacheName: SHELL_CACHE };
  }

  // Non-navigation fetches of '/' or /apps/<slug> can still fall back to the shell.
  if (pathname === '/') {
    return { strategy: 'network-first', cacheName: SHELL_CACHE };
  }

  return { strategy: 'ignore' };
}

/* -------------------------------------------------------------------------- */
/*                             Cache strategies                               */
/* -------------------------------------------------------------------------- */

function makeOfflineResponse(message = 'Offline') {
  if (typeof Response === 'function') {
    return new Response(message, {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return { ok: false, status: 503, statusText: 'Service Unavailable', body: message };
}

/**
 * Precache the Web OS shell assets into the versioned shell cache.
 */
export async function precacheShell({
  caches: cacheStorage,
  assets = SHELL_ASSETS,
  cacheName = SHELL_CACHE,
  toRequest = (url) => url,
} = {}) {
  const cache = await cacheStorage.open(cacheName);
  await cache.addAll(Array.from(assets, (url) => toRequest(url)));
  return cacheName;
}

// Installation only succeeds once the entire release can run without a server.
// Keep the previous worker active if a download fails or storage fills up.
export async function installDesktop({ caches, fetch, toRequest }) {
  await precacheShell({ caches, toRequest });
  const api = await caches.open(API_CACHE);
  const apps = await caches.open(APPS_CACHE);
  const catalog = await fetchCatalog({
    async fetchImpl(url) {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Catalog download failed');
      await api.put(url, response.clone());
      return response;
    },
  });
  const slugs = catalog.apps.map(app => app.slug);
  if (!slugs.length) throw new Error('Missing offline catalog');
  for (let i = 0; i < slugs.length; i += 5) {
    await Promise.all(slugs.slice(i, i + 5).map(async slug => {
      const url = packageUrl(slug);
      const response = await fetch(url);
      if (!response.ok) throw new Error('Failed to download ' + slug);
      const bundle = await response.clone().json();
      if (bundle.slug !== slug || !bundle.html) throw new Error('Invalid package for ' + slug);
      await apps.put(url, response);
    }));
  }
  await apps.put(OFFLINE_INDEX, Response.json(slugs));
}

/**
 * Delete stale Phygineer caches from earlier versions.
 */
export async function cleanupOldCaches({
  caches: cacheStorage,
  currentCaches = CURRENT_CACHES,
  prefix = CACHE_PREFIX,
} = {}) {
  const names = await cacheStorage.keys();
  const stale = getStaleCacheNames(names, currentCaches, prefix);
  await Promise.all(stale.map((name) => cacheStorage.delete(name)));
  return stale;
}

/**
 * Network-first strategy: try network and cache the response; on failure, serve cache.
 */
export async function networkFirst(
  request,
  { caches: cacheStorage, fetch: fetchImpl, cacheName },
) {
  const cache = await openCache(cacheStorage, cacheName);
  try {
    return await fetchAndCache(request, fetchImpl, cache);
  } catch (err) {
    const cached = await cache?.match(request);
    if (cached) return cached;
    if (err && !fetchImpl) throw err;
    return makeOfflineResponse('Offline and not yet cached.');
  }
}

/**
 * Navigate-shell strategy: try network for fresh HTML/meta, else return cached shell.
 */
export async function navigateShell(
  request,
  { caches: cacheStorage, fetch: fetchImpl, cacheName = SHELL_CACHE, fallbackKey = SHELL_FALLBACK_KEY },
) {
  const cache = await openCache(cacheStorage, cacheName);
  try {
    return await fetchAndCache(request, fetchImpl, cache);
  } catch {
    const exact = await cache?.match(request);
    if (exact) return exact;
    const shell = await cache?.match(fallbackKey);
    if (shell) return shell;
    const root = await cache?.match('/');
    if (root) return root;
    return makeOfflineResponse('Phygineer is offline and the shell has not been cached yet.');
  }
}

/**
 * Stale-while-revalidate strategy: return cached copy immediately when present and
 * refresh in the background; otherwise fetch, cache, and return.
 */
export async function staleWhileRevalidate(
  request,
  { caches: cacheStorage, fetch: fetchImpl, cacheName, onBackground },
) {
  const cache = await openCache(cacheStorage, cacheName);
  const cached = await cache?.match(request);

  const networkPromise = fetchAndCache(request, fetchImpl, cache).catch(() => null);

  if (cached) {
    if (typeof onBackground === 'function') {
      onBackground(networkPromise);
    }
    return cached;
  }

  const fresh = await networkPromise;
  if (fresh) return fresh;
  return makeOfflineResponse('Offline and resource is not cached.');
}

/**
 * Route a single request through the appropriate caching strategy.
 * Returns null when the service worker should not intercept the request.
 */
export function resolveFetchResponse(
  request,
  { caches: cacheStorage, fetch: fetchImpl, origin, onBackground },
) {
  const url = typeof request === 'string' ? request : request.url;
  const method = typeof request === 'string' ? 'GET' : request.method || 'GET';
  const mode = typeof request === 'string' ? 'cors' : request.mode || 'cors';
  const plan = classifyRequest(url, { method, mode, origin });

  // An installed desktop must also start on a hanging connection, a gateway
  // error or a captive portal. Use the installed snapshot for its core files.
  if (plan.strategy === 'navigate-shell' ||
      (plan.cacheName === SHELL_CACHE && plan.strategy === 'stale-while-revalidate') ||
      (plan.cacheName === API_CACHE && /^\/rest\/(categories|experiments)$/.test(new URL(url, origin).pathname))) {
    return (async () => {
      const cache = await openCache(cacheStorage, plan.cacheName);
      const cached = await cache?.match(plan.fallbackKey || request);
      if (cached) return cached;
      return fetchAndCache(request, fetchImpl, cache).catch(() => makeOfflineResponse());
    })();
  }

  switch (plan.strategy) {
    case 'network-first':
      return networkFirst(request, {
        caches: cacheStorage,
        fetch: fetchImpl,
        cacheName: plan.cacheName,
      });
    case 'navigate-shell':
      return navigateShell(request, {
        caches: cacheStorage,
        fetch: fetchImpl,
        cacheName: plan.cacheName,
        fallbackKey: plan.fallbackKey,
      });
    case 'stale-while-revalidate':
      return staleWhileRevalidate(request, {
        caches: cacheStorage,
        fetch: fetchImpl,
        cacheName: plan.cacheName,
        onBackground,
      });
    default:
      return null;
  }
}

/* -------------------------------------------------------------------------- */
/*                          Service worker lifecycle                          */
/* -------------------------------------------------------------------------- */

const isServiceWorkerScope =
  typeof ServiceWorkerGlobalScope !== 'undefined' &&
  typeof self !== 'undefined' &&
  self instanceof ServiceWorkerGlobalScope;

if (isServiceWorkerScope) {
  self.addEventListener('install', (event) => {
    event.waitUntil(
      installDesktop({
        caches: self.caches,
        fetch: url => self.fetch(url, { cache: 'no-store' }),
        // The browser's own HTTP cache can still hold files of an earlier release. Skip it, and refresh it.
        toRequest: url => new Request(url, { cache: 'reload' }),
      }).then(() => self.skipWaiting()),
    );
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(
      cleanupOldCaches({ caches: self.caches }).then(() => self.clients.claim()),
    );
  });

  self.addEventListener('fetch', (event) => {
    const responsePromise = resolveFetchResponse(event.request, {
      caches: self.caches,
      fetch: (req) => self.fetch(req),
      origin: self.location.origin,
      onBackground: (promise) => event.waitUntil(promise),
    });
    if (responsePromise) {
      event.respondWith(responsePromise);
    }
  });

}
