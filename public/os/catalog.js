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
  ['math-studio', 'Math Studio'],
  ['charts', 'Charts'],
  ['money', 'Money'],
]);

export function iconLabel(app) {
  return ICON_LABELS.get(app.slug) ?? app.title;
}

// Vibrant dual-tone glass tile palettes [primary, secondary]. All carry crisp white glyphs (>= 4.5:1).
const TINT_PAIRS = [
  ['#2563eb', '#4f46e5'], // Electric Blue → Indigo
  ['#0ea5e9', '#2563eb'], // Sky → Cobalt
  ['#10b981', '#0d9488'], // Emerald → Teal
  ['#8b5cf6', '#c026d3'], // Violet → Fuchsia
  ['#f43f5e', '#e11d48'], // Rose → Crimson
  ['#f97316', '#ea580c'], // Tangerine → Coral
  ['#06b6d4', '#0284c7'], // Cyan → Cerulean
  ['#ec4899', '#9333ea'], // Pink → Purple
  ['#14b8a6', '#059669'], // Teal → Jade
  ['#6366f1', '#7c3aed'], // Indigo → Royal Violet
];
const SYSTEM_TINTS = {
  projects: ['#f97316', '#ea580c'],
  agent: ['#8b5cf6', '#c026d3'],
  files: ['#2563eb', '#0284c7'],
  store: ['#10b981', '#0d9488'],
  library: ['#6366f1', '#4f46e5'],
  jobs: ['#f59e0b', '#d97706'],
  settings: ['#64748b', '#475569'],
  storage: ['#06b6d4', '#0284c7'],
  'math-studio': ['#6366f1', '#8b5cf6'],
  charts: ['#0ea5e9', '#2563eb'],
  money: ['#10b981', '#059669'],
};

function tilePair(slug) {
  if (SYSTEM_TINTS[slug]) return SYSTEM_TINTS[slug];
  let sum = 7;
  for (const char of String(slug)) sum = (sum * 31 + char.codePointAt(0)) % 9973;
  return TINT_PAIRS[sum % TINT_PAIRS.length];
}

/** The color of an app's tile: always the same for the same app. */
export function tileTint(slug) {
  return tilePair(slug)[0];
}

/** An app's symbol on its vibrant glass squircle tile (styles: .os-tile in shell.css). */
export function createTile({ slug, icon }, className = '') {
  const tile = createIconNode(icon, `os-tile ${className}`.trim());
  const [c1, c2] = tilePair(slug);
  tile.style.setProperty('--tile', c1);
  tile.style.setProperty('--tile-2', c2);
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
