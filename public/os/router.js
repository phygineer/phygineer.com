/*
 * Routing, History API decision logic, and visit-only subscription tracking
 * for Phygineer Web OS.
 * Pure module: no DOM or IndexedDB access at import time, safe to import in Node tests.
 */
import { isValidSlug } from './keys.js';

export const HOME_PATH = '/';
export const DEFAULT_TITLE = 'Phygineer';

const APP_ROUTE_RE = /^\/apps\/([^/]+)\/?$/;

function stripQueryAndHash(raw) {
  if (typeof raw !== 'string') return '';
  const qIndex = raw.indexOf('?');
  const hIndex = raw.indexOf('#');
  let end = raw.length;
  if (qIndex !== -1 && qIndex < end) end = qIndex;
  if (hIndex !== -1 && hIndex < end) end = hIndex;
  return raw.slice(0, end);
}

function safeDecodeSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Parse a location pathname into a normalized route object.
 * - "/" or "" -> { name: 'home', slug: null, valid: true, canonicalPath: '/' }
 * - "/apps/<slug>" (with optional trailing slash) -> { name: 'app', slug, valid, canonicalPath }
 * - anything else -> { name: 'unknown', slug: null, valid: false, canonicalPath: null }
 */
export function parseRoute(pathname) {
  const clean = stripQueryAndHash(pathname);
  if (clean === '' || clean === '/') {
    return { name: 'home', slug: null, valid: true, canonicalPath: HOME_PATH };
  }

  const match = clean.match(APP_ROUTE_RE);
  if (match) {
    const slug = safeDecodeSegment(match[1]);
    const valid = isValidSlug(slug);
    return {
      name: 'app',
      slug,
      valid,
      canonicalPath: valid ? buildAppPath(slug) : null,
    };
  }

  return { name: 'unknown', slug: null, valid: false, canonicalPath: null };
}

/**
 * Build the canonical route path for an app slug.
 */
export function buildAppPath(slug) {
  if (!isValidSlug(slug)) {
    throw new TypeError(`Invalid app slug: ${String(slug)}`);
  }
  return `/apps/${encodeURIComponent(slug)}`;
}

/**
 * Extract a valid ?store=<category-slug> query parameter from a search string
 * (e.g. "?store=physics") or a URL path+query string (e.g. "/?store=physics").
 * Returns the slug when present and valid, otherwise null.
 */
export function parseStoreCategory(input) {
  if (typeof input !== 'string' || !input) return null;
  const qIndex = input.indexOf('?');
  const rawQuery = qIndex === -1 ? (input.includes('=') ? input : '') : input.slice(qIndex + 1);
  const hashIndex = rawQuery.indexOf('#');
  const query = hashIndex === -1 ? rawQuery : rawQuery.slice(0, hashIndex);
  if (!query) return null;

  const params = new URLSearchParams(query);
  const raw = params.get('store');
  if (!raw) return null;
  const slug = raw.trim();
  return isValidSlug(slug) ? slug : null;
}

/**
 * Build the shell path that opens the Store on a specific category.
 */
export function buildStoreCategoryPath(categorySlug) {
  if (!isValidSlug(categorySlug)) {
    throw new TypeError(`Invalid category slug: ${String(categorySlug)}`);
  }
  return `${HOME_PATH}?store=${encodeURIComponent(categorySlug)}`;
}

/**
 * Build document.title for the active app (or the default shell title).
 */
export function buildDocumentTitle(appOrTitle) {
  const raw =
    typeof appOrTitle === 'string'
      ? appOrTitle
      : typeof appOrTitle?.title === 'string'
        ? appOrTitle.title
        : '';
  const clean = raw.replace(/\s+/g, ' ').trim();
  return clean ? `${clean} — ${DEFAULT_TITLE}` : DEFAULT_TITLE;
}

function toSlugSet(appSlugs) {
  if (appSlugs instanceof Set) return appSlugs;
  if (appSlugs instanceof Map) return new Set(appSlugs.keys());
  if (Array.isArray(appSlugs)) {
    const set = new Set();
    for (const item of appSlugs) {
      if (typeof item === 'string' && item) set.add(item);
      else if (item && typeof item.slug === 'string' && item.slug) set.add(item.slug);
    }
    return set;
  }
  return new Set();
}

/**
 * Determine the target route path, slug, and title from the window manager's window list.
 * Non-app system windows (like Store) map to HOME_PATH.
 */
export function resolveWindowRoute(windows, appSlugs) {
  const known = toSlugSet(appSlugs);
  const list = Array.isArray(windows) ? windows : [];
  const focused = list.find((win) => win && win.focused && !win.minimized) || null;

  if (!focused) {
    return { path: HOME_PATH, slug: null, title: DEFAULT_TITLE };
  }

  const slug = typeof focused.slug === 'string' ? focused.slug : focused.id;
  if (slug && known.has(slug) && isValidSlug(slug)) {
    return {
      path: buildAppPath(slug),
      slug,
      title: buildDocumentTitle(focused.title),
    };
  }

  return {
    path: HOME_PATH,
    slug: null,
    title: DEFAULT_TITLE,
  };
}

/**
 * Decide whether and how to call the History API when the active route changes.
 * Returns { action: 'none' | 'push' | 'replace', path }.
 */
export function computeHistoryUpdate({
  currentPathname = HOME_PATH,
  targetPath = HOME_PATH,
  mode = 'replace',
  fromPopstate = false,
} = {}) {
  const current = stripQueryAndHash(currentPathname) || HOME_PATH;
  const target = stripQueryAndHash(targetPath) || HOME_PATH;

  if (fromPopstate || current === target) {
    return { action: 'none', path: target };
  }

  // Canonicalize trailing slashes (e.g. /apps/foo/ -> /apps/foo) without pushing history.
  const currentRoute = parseRoute(current);
  if (currentRoute.valid && currentRoute.canonicalPath === target) {
    return { action: 'replace', path: target };
  }

  return {
    action: mode === 'push' ? 'push' : 'replace',
    path: target,
  };
}

/**
 * Track apps opened directly via /apps/<slug> without a permanent subscription.
 * These entries live only in memory for the current visit until the user keeps them.
 */
export function createVisitSubscriptions() {
  const temporary = new Set();

  function asSet(permanentlySubscribed) {
    if (permanentlySubscribed instanceof Set) return permanentlySubscribed;
    return new Set(Array.isArray(permanentlySubscribed) ? permanentlySubscribed : []);
  }

  return {
    /**
     * Record slug as visit-only if it is not already permanently subscribed.
     * Returns true when it is (now) a visit-only subscription.
     */
    add(slug, permanentlySubscribed) {
      if (!isValidSlug(slug)) return false;
      if (asSet(permanentlySubscribed).has(slug)) {
        temporary.delete(slug);
        return false;
      }
      temporary.add(slug);
      return true;
    },

    remove(slug) {
      return temporary.delete(slug);
    },

    has(slug) {
      return temporary.has(slug);
    },

    list() {
      return [...temporary];
    },

    /**
     * Remove any slugs that have since been permanently subscribed.
     * Returns the list of pruned slugs.
     */
    syncWithSubscribed(permanentlySubscribed) {
      const permanent = asSet(permanentlySubscribed);
      const pruned = [];
      for (const slug of [...temporary]) {
        if (permanent.has(slug)) {
          temporary.delete(slug);
          pruned.push(slug);
        }
      }
      return pruned;
    },
  };
}
