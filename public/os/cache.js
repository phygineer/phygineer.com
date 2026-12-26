export const CACHE_PREFIX = 'phygineer-webos-';
export const CACHE_VERSION = 'v19';

export const SHELL_CACHE = `${CACHE_PREFIX}shell-${CACHE_VERSION}`;
export const APPS_CACHE = `${CACHE_PREFIX}apps-${CACHE_VERSION}`;
export const API_CACHE = `${CACHE_PREFIX}api-${CACHE_VERSION}`;

/**
 * Check whether a fetch Response is safe and valid to store in Cache Storage.
 */
export function isCacheableResponse(response) {
  if (!response || !response.ok) return false;
  const type = response.type;
  return !type || type === 'basic' || type === 'cors' || type === 'default';
}

// Cache Storage may be unavailable or full even when the network works.
export async function openCache(storage, name) {
  try {
    return await storage.open(name);
  } catch {
    return null;
  }
}

export async function fetchAndCache(request, fetchImpl, cache) {
  const response = await fetchImpl(request);
  if (cache && isCacheableResponse(response)) {
    try {
      await cache.put(request, response.clone());
    } catch {
      // A failed write must never replace the network response.
    }
  }
  return response;
}

// Before the worker controls this page, seed the same cache with every
// catalog request, including pages discovered during pagination.
export function createCatalogFetch(storage, fetchImpl = globalThis.fetch) {
  const cache = openCache(storage, API_CACHE);
  return async (url) => fetchAndCache(url, fetchImpl, await cache);
}

export const OFFLINE_INDEX = '/offline/index.json';
export const packageUrl = slug => '/offline/' + encodeURIComponent(slug);

export async function offlineReady(storage) {
  const cache = await openCache(storage, APPS_CACHE);
  const index = await cache?.match(OFFLINE_INDEX);
  if (!index) return false;
  const slugs = await index.json();
  const keys = new Set((await cache.keys()).map(request => new URL(request.url).pathname));
  return slugs.length > 0 && slugs.every(slug => keys.has(packageUrl(slug)));
}
