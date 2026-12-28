/*
 * Catalog loader and mapper for Phygineer Web OS.
 * Pure module: no DOM or IndexedDB access at import time, safe to import in Node tests.
 */
import { ICON_SVGS } from '../icons.js';

// Compact icon captions. Keep full titles for search, windows and accessibility.
const ICON_LABELS = new Map([
  ['pdf-studio', 'PDF'],
  ['image-studio', 'Images'],
  ['qr-studio', 'QR Codes'],
  ['audio-studio', 'Audio'],
  ['video-studio', 'Video'],
  ['face-designer', 'Face Studio'],
  ['humanoid-simulator', 'Humanoid'],
  ['3d-simulator', '3D World'],
  ['jigsaw-studio', 'Jigsaw'],
  ['cup-and-ball-shuffle', 'Cups & Ball'],
  ['wallpaper-studio', 'Wallpaper'],
  ['text-toolkit', 'Text'],
  ['regex-tester', 'Regex'],
  ['datetime', 'Date & Time'],
  ['music-composer', 'Music'],
]);

export function iconLabel(app) {
  return ICON_LABELS.get(app.slug) ?? app.title;
}

// Tile colors. All of them carry a white symbol at a contrast of 3:1 or more.
const TINTS = ['#2f6fdb', '#c2571a', '#0f8a7e', '#8b4fd1', '#c8375d', '#3f8a35', '#a8791b', '#0e86ad', '#b0419b', '#5a63d8'];
const SYSTEM_TINTS = { projects: '#c2571a', agent: '#8b4fd1', files: '#2f6fdb', store: '#0f8a7e', library: '#5a63d8', jobs: '#a8791b', settings: '#5f6672', storage: '#0e86ad' };

/** The color of an app's tile: always the same for the same app. */
export function tileTint(slug) {
  if (SYSTEM_TINTS[slug]) return SYSTEM_TINTS[slug];
  let sum = 7;
  for (const char of String(slug)) sum = (sum * 31 + char.codePointAt(0)) % 9973;
  return TINTS[sum % TINTS.length];
}

/** An app's symbol on its colored tile (styles: .os-tile in shell.css). */
export function createTile({ slug, icon }, className = '') {
  const tile = createIconNode(icon, `os-tile ${className}`.trim());
  tile.style.setProperty('--tile', tileTint(slug));
  return tile;
}

export const CATEGORIES_URL = '/rest/categories';
export const EXPERIMENTS_URL = '/rest/experiments';
export const EXPERIMENTS_PAGE_LIMIT = 50;

export const DEFAULT_CATEGORY_ICON = 'atom';
export const DEFAULT_APP_ICON = 'flask';

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.items)) return payload.items;
  return [];
}

/**
 * Resolve an icon name against public/icons.js (own properties only).
 */
export function resolveIconName(icon, fallback = DEFAULT_APP_ICON) {
  const safeFallback = Object.hasOwn(ICON_SVGS, fallback) ? fallback : DEFAULT_CATEGORY_ICON;
  const key = cleanText(icon);
  return key && Object.hasOwn(ICON_SVGS, key) ? key : safeFallback;
}

/**
 * Return the trusted static SVG string from public/icons.js for an icon name.
 */
export function getIconSvg(icon, fallback = DEFAULT_APP_ICON) {
  return ICON_SVGS[resolveIconName(icon, fallback)];
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Build a decorative icon node from the trusted SVGs in public/icons.js.
 * Parsed as SVG and checked for the SVG namespace, so it always renders.
 */
export function createIconNode(icon, className = 'os-app-icon', doc = globalThis.document) {
  const wrap = doc.createElement('span');
  wrap.className = className;
  wrap.setAttribute('aria-hidden', 'true');
  const parsed = new DOMParser().parseFromString(getIconSvg(icon), 'image/svg+xml');
  const svg = parsed.documentElement;
  if (svg && svg.namespaceURI === SVG_NS && svg.localName === 'svg') {
    wrap.append(doc.importNode(svg, true));
  }
  return wrap;
}

/**
 * Map /rest/categories JSON into normalized category objects in display order.
 */
export function mapCategories(categoriesPayload) {
  const seen = new Set();
  const categories = [];

  for (const raw of extractItems(categoriesPayload)) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.enabled === false) continue;

    const slug = cleanText(raw.slug);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);

    categories.push({
      slug,
      name: cleanText(raw.name) || cleanText(raw.title) || slug,
      title: cleanText(raw.title) || cleanText(raw.name) || slug,
      description: cleanText(raw.description) || '',
      icon: resolveIconName(raw.icon, DEFAULT_CATEGORY_ICON),
      accent: cleanText(raw.accent) || null,
      sortOrder: Number.isInteger(raw.sort_order) ? raw.sort_order : 0,
    });
  }

  categories.sort((a, b) => a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug));
  return categories;
}

function mapAppsWithCategories(categories, experimentsPayload) {
  const byCategory = new Map(categories.map((cat) => [cat.slug, cat]));
  const seen = new Set();
  const apps = [];

  for (const raw of extractItems(experimentsPayload)) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.enabled === false) continue;

    const slug = cleanText(raw.slug);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);

    const categorySlug = cleanText(raw.category_slug) || cleanText(raw.category);
    const category = byCategory.get(categorySlug) ?? null;

    const hasMcpTools =
      typeof raw.mcp_enabled === 'boolean'
        ? raw.mcp_enabled
        : typeof raw.hasMcpTools === 'boolean'
          ? raw.hasMcpTools
          : Array.isArray(raw.mcp_tools) && raw.mcp_tools.length > 0;

    apps.push({
      slug,
      title: cleanText(raw.title) || cleanText(raw.name) || slug,
      icon: resolveIconName(raw.icon, category?.icon ?? DEFAULT_APP_ICON),
      category: categorySlug,
      categoryName: category?.name || cleanText(raw.category_name) || categorySlug,
      categoryAccent: category?.accent || cleanText(raw.category_accent) || null,
      summary: cleanText(raw.summary),
      hasMcpTools,
    });
  }

  return apps;
}

/**
 * Map /rest/categories and /rest/experiments fixture JSON into a flat app list.
 */
export function mapApps(categoriesPayload, experimentsPayload) {
  return mapAppsWithCategories(mapCategories(categoriesPayload), experimentsPayload);
}

/**
 * Map /rest/categories and /rest/experiments fixture JSON into { categories, apps }.
 */
export function buildCatalog(categoriesPayload, experimentsPayload) {
  const categories = mapCategories(categoriesPayload);
  const apps = mapAppsWithCategories(categories, experimentsPayload);
  return { categories, apps };
}

async function fetchJson(fetchImpl, url) {
  const res = await fetchImpl(url);
  if (!res || !res.ok) {
    const status = res?.status ?? 'unknown';
    throw new Error(`Failed to fetch ${url} (HTTP ${status})`);
  }
  return res.json();
}

/**
 * Fetch /rest/categories and every page of /rest/experiments, returning { categories, apps }.
 */
export async function fetchCatalog({ fetchImpl = globalThis.fetch, baseUrl = '' } = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('fetchImpl must be a function');
  }

  const root = cleanText(baseUrl).replace(/\/+$/, '');
  const categoriesUrl = `${root}${CATEGORIES_URL}`;
  const firstPageUrl = `${root}${EXPERIMENTS_URL}?limit=${EXPERIMENTS_PAGE_LIMIT}&page=1`;

  const [categoriesPayload, firstPage] = await Promise.all([
    fetchJson(fetchImpl, categoriesUrl),
    fetchJson(fetchImpl, firstPageUrl),
  ]);

  const allItems = [...extractItems(firstPage)];
  const totalPages = Number.isInteger(firstPage?.pagination?.totalPages)
    ? firstPage.pagination.totalPages
    : 1;

  if (totalPages > 1) {
    const pageRequests = [];
    for (let page = 2; page <= totalPages; page++) {
      pageRequests.push(
        fetchJson(fetchImpl, `${root}${EXPERIMENTS_URL}?limit=${EXPERIMENTS_PAGE_LIMIT}&page=${page}`),
      );
    }
    const restPages = await Promise.all(pageRequests);
    for (const pagePayload of restPages) {
      allItems.push(...extractItems(pagePayload));
    }
  }

  return buildCatalog(categoriesPayload, allItems);
}
