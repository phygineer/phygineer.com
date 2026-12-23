import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBuiltinSims } from './builtin-sims.js';

const defaultCategoriesFile = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'content',
  'categories.json',
);

export const CATEGORIES_FORMAT = 'phygineer-categories@1';
export const EXPERIMENT_FORMAT = 'phygineer-experiment@1';
export const EXPERIMENT_FILE = 'experiment.json';

const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
const STATUSES = new Set(['active', 'draft', 'archived']);
const DIFFICULTIES = new Set(['foundational', 'intermediate', 'advanced']);

function requireText(value, where, { optional = false } = {}) {
  if (value === undefined || value === null) {
    if (optional) return null;
    throw new Error(`${where} is required`);
  }
  if (typeof value !== 'string' || (!optional && !value.trim())) throw new Error(`${where} must be text`);
  return value.trim() || null;
}

function optionalKeyIdea(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('key_idea must be { plain, explain }');
  return { plain: requireText(value.plain, 'key_idea.plain'), explain: requireText(value.explain, 'key_idea.explain', { optional: true }) };
}

function optionalInt(value, where, fallback = 0) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value)) throw new Error(`${where} must be an integer`);
  return value;
}

function optionalBool(value, where, fallback = true) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new Error(`${where} must be true or false`);
  return value;
}

/** Validate content/categories.json. Returns the categories in display order. */
export function parseCategories(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || data.format !== CATEGORIES_FORMAT) throw new Error(`format must be "${CATEGORIES_FORMAT}"`);
  if (!Array.isArray(data.categories)) throw new Error('categories must be an array');
  const seen = new Set();
  const categories = data.categories.map((c, i) => {
    const where = `categories[${i}]`;
    if (!c || typeof c !== 'object') throw new Error(`${where} must be an object`);
    if (!SLUG.test(String(c.slug))) throw new Error(`${where}.slug must be a lowercase slug`);
    if (seen.has(c.slug)) throw new Error(`${where}.slug "${c.slug}" is repeated`);
    seen.add(c.slug);
    return {
      slug: c.slug,
      name: requireText(c.name, `${where}.name`),
      title: requireText(c.title, `${where}.title`),
      description: requireText(c.description, `${where}.description`, { optional: true }),
      icon: requireText(c.icon ?? 'atom', `${where}.icon`),
      accent: requireText(c.accent ?? '#22c55e', `${where}.accent`),
      sort_order: optionalInt(c.sort_order, `${where}.sort_order`, i),
      enabled: optionalBool(c.enabled, `${where}.enabled`),
    };
  });
  return categories.sort((a, b) => a.sort_order - b.sort_order);
}

/** Validate builtin-sims/<slug>/experiment.json. The folder name is the slug. */
export function parseExperiment(raw, slug, categorySlugs) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || data.format !== EXPERIMENT_FORMAT) throw new Error(`format must be "${EXPERIMENT_FORMAT}"`);
  // Reserved for apps people make on their own desktop (public/os/user-apps.js).
  if (slug.startsWith('my-')) throw new Error('slug cannot start with "my-"');
  if (data.slug !== undefined && data.slug !== slug) {
    throw new Error(`slug "${data.slug}" does not match its folder "${slug}"`);
  }
  if (!categorySlugs.has(data.category)) {
    throw new Error(`category "${data.category}" is not in content/categories.json`);
  }
  const status = data.status ?? 'active';
  if (!STATUSES.has(status)) throw new Error('status must be active, draft or archived');
  const difficulty = data.difficulty ?? 'intermediate';
  if (!DIFFICULTIES.has(difficulty)) throw new Error('difficulty must be foundational, intermediate or advanced');
  return {
    slug,
    category: data.category,
    name: requireText(data.name, 'name'),
    title: requireText(data.title, 'title'),
    summary: requireText(data.summary, 'summary', { optional: true }),
    icon: requireText(data.icon ?? 'flask', 'icon'),
    status,
    difficulty,
    equation: requireText(data.equation, 'equation', { optional: true }),
    key_idea: optionalKeyIdea(data.key_idea),
    sort_order: optionalInt(data.sort_order, 'sort_order'),
    enabled: optionalBool(data.enabled, 'enabled'),
  };
}

/**
 * Load the whole catalog from the repo: categories from content/categories.json, and one
 * experiment for each builtin-sims/<slug>/ that has both index.html and experiment.json.
 * Throws with every problem listed, so a bad file fails the tests instead of the live site.
 */
export function loadCatalog({ categoriesFile = defaultCategoriesFile, builtinSims = createBuiltinSims() } = {}) {
  const categories = parseCategories(readFileSync(categoriesFile, 'utf8'));
  const categorySlugs = new Set(categories.map((c) => c.slug));
  const experiments = [];
  const problems = [];
  for (const slug of builtinSims.list()) {
    const file = builtinSims.resolve(slug, EXPERIMENT_FILE);
    if (!file || !existsSync(file)) {
      problems.push(`builtin-sims/${slug}/${EXPERIMENT_FILE} is missing`);
      continue;
    }
    try {
      experiments.push(parseExperiment(readFileSync(file, 'utf8'), slug, categorySlugs));
    } catch (err) {
      problems.push(`builtin-sims/${slug}/${EXPERIMENT_FILE}: ${err.message}`);
    }
  }
  if (problems.length) throw new Error(`Catalog has problems:\n- ${problems.join('\n- ')}`);
  experiments.sort((a, b) => a.sort_order - b.sort_order || a.slug.localeCompare(b.slug));
  return { categories, experiments };
}

function matches(needle, ...fields) {
  return !needle || fields.some((f) => String(f ?? '').toLowerCase().includes(needle));
}

/**
 * Read-only repository over the catalog in the repo. Public reads see only enabled categories,
 * and only enabled experiments in enabled categories.
 */
export function createCatalogRepository(catalog = loadCatalog()) {
  const bySlug = new Map(catalog.categories.map((c) => [c.slug, c]));

  function shapeExperiment(e) {
    const cat = bySlug.get(e.category);
    return {
      ...e,
      category_slug: cat.slug,
      category_name: cat.name,
      category_accent: cat.accent,
      category_enabled: cat.enabled,
      visible: e.enabled && cat.enabled,
    };
  }

  const experiments = catalog.experiments.map(shapeExperiment).filter((e) => e.visible);

  function shapeCategory(c) {
    return { ...c, experiment_count: experiments.filter((e) => e.category === c.slug).length };
  }

  return {
    async listCategories({ q = '' } = {}) {
      const needle = String(q).trim().toLowerCase();
      return catalog.categories
        .filter((c) => c.enabled && matches(needle, c.name, c.title, c.description, c.slug))
        .map(shapeCategory);
    },

    async getCategory(slug) {
      const cat = bySlug.get(String(slug));
      return cat?.enabled ? shapeCategory(cat) : null;
    },

    async listExperiments({ category = '', q = '', status = '', difficulty = '', page = 1, limit = 6 } = {}) {
      const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
      const safeLimit = Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 6));
      const needle = String(q).trim().toLowerCase();
      const filtered = experiments.filter(
        (e) =>
          (!category || e.category_slug === category) &&
          matches(needle, e.name, e.title, e.summary, e.equation, e.key_idea?.plain, e.slug) &&
          (!status || status === 'all' || e.status === status) &&
          (!difficulty || difficulty === 'all' || e.difficulty === difficulty),
      );
      const start = (safePage - 1) * safeLimit;
      return {
        items: filtered.slice(start, start + safeLimit),
        pagination: {
          page: safePage,
          limit: safeLimit,
          total: filtered.length,
          totalPages: Math.max(1, Math.ceil(filtered.length / safeLimit)),
        },
      };
    },

    async getExperiment(slug) {
      return experiments.find((e) => e.slug === String(slug)) ?? null;
    },

    /** Counts for /rest/health. */
    stats() {
      return { categories: catalog.categories.filter((c) => c.enabled).length, experiments: experiments.length };
    },
  };
}
