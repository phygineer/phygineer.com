import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ICON_SVGS } from '../public/icons.js';
import { DESKTOP, SETTINGS } from '../public/os/keys.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import {
  DEFAULT_APP_ICON,
  DEFAULT_CATEGORY_ICON,
  EXPERIMENTS_PAGE_LIMIT,
  buildCatalog,
  iconLabel,
  fetchCatalog,
  getIconSvg,
  mapApps,
  mapCategories,
  resolveIconName,
} from '../public/os/catalog.js';
import {
  DESKTOP_STATE_KEY,
  USER_SETTINGS_KEY,
  createDefaultState,
  createState,
  initState,
  loadState,
  normalizeState,
  serializeState,
} from '../public/os/state.js';
import { createApp } from '../src/app.js';
import { createBuiltinSims } from '../src/builtin-sims.js';
import { createCatalogRepository, loadCatalog } from '../src/catalog.js';

const CATEGORIES_FIXTURE = {
  items: [
    {
      slug: 'math',
      name: 'Math',
      title: 'Mathematics',
      description: 'Patterns and proof.',
      icon: 'sigma',
      accent: '#3b82f6',
      sort_order: 2,
      enabled: true,
    },
    {
      slug: 'physics',
      name: 'Physics',
      title: 'Mechanics & Waves',
      description: 'Motion, fields, and optics.',
      icon: 'atom',
      accent: '#22c55e',
      sort_order: 1,
      enabled: true,
    },
    {
      slug: 'hidden',
      name: 'Hidden',
      title: 'Disabled category',
      icon: 'lock',
      sort_order: 0,
      enabled: false,
    },
  ],
};

const EXPERIMENTS_FIXTURE = {
  items: [
    {
      slug: 'pendulum',
      name: 'PHY-01',
      title: 'Double Pendulum',
      category: 'physics',
      category_slug: 'physics',
      category_name: 'Physics',
      category_accent: '#22c55e',
      summary: '  Sensitive chaos on two arms.  ',
      icon: 'pendulum',
      mcp_enabled: false,
      enabled: true,
    },
    {
      slug: 'chroma-lab',
      name: 'ART-01',
      title: 'Chroma Lab',
      category: 'math',
      summary: null,
      icon: 'not-a-real-icon',
      mcp_enabled: true,
      enabled: true,
    },
    {
      slug: 'tool-list-app',
      title: 'Tool List App',
      category: 'physics',
      summary: 'Legacy single-item shape with mcp_tools.',
      icon: 'wave',
      mcp_tools: [{ name: 'inspect' }],
    },
    {
      slug: 'pendulum',
      title: 'Duplicate Should Be Ignored',
      category: 'physics',
    },
    {
      slug: 'disabled-app',
      title: 'Disabled App',
      category: 'physics',
      enabled: false,
    },
    {
      title: 'Missing Slug',
      category: 'physics',
    },
  ],
};

test('catalog: resolveIconName and getIconSvg reuse public/icons.js safely', () => {
  assert.equal(resolveIconName('pendulum'), 'pendulum');
  assert.equal(resolveIconName('  wave  '), 'wave');
  assert.equal(resolveIconName('unknown-icon'), DEFAULT_APP_ICON);
  assert.equal(resolveIconName('unknown-icon', 'orbit'), 'orbit');
  assert.equal(resolveIconName('unknown-icon', 'also-missing'), DEFAULT_CATEGORY_ICON);
  assert.equal(resolveIconName('toString'), DEFAULT_APP_ICON);
  assert.equal(resolveIconName('__proto__'), DEFAULT_APP_ICON);
  assert.equal(resolveIconName('constructor'), DEFAULT_APP_ICON);

  assert.equal(getIconSvg('atom'), ICON_SVGS.atom);
  assert.equal(getIconSvg('does-not-exist'), ICON_SVGS[DEFAULT_APP_ICON]);
});

test('catalog: mapCategories sorts, filters disabled, and normalizes fields', () => {
  const categories = mapCategories(CATEGORIES_FIXTURE);
  assert.deepEqual(
    categories.map((c) => c.slug),
    ['physics', 'math'],
  );
  assert.deepEqual(categories[0], {
    slug: 'physics',
    name: 'Physics',
    title: 'Mechanics & Waves',
    description: 'Motion, fields, and optics.',
    icon: 'atom',
    accent: '#22c55e',
    sortOrder: 1,
  });
});

test('catalog: mapApps and buildCatalog map fixture JSON to the app model', () => {
  const { categories, apps } = buildCatalog(CATEGORIES_FIXTURE, EXPERIMENTS_FIXTURE);
  assert.equal(categories.length, 2);
  assert.deepEqual(apps, mapApps(CATEGORIES_FIXTURE, EXPERIMENTS_FIXTURE));
  assert.deepEqual(
    apps.map((a) => a.slug),
    ['pendulum', 'chroma-lab', 'tool-list-app'],
  );

  assert.deepEqual(apps[0], {
    slug: 'pendulum',
    title: 'Double Pendulum',
    icon: 'pendulum',
    category: 'physics',
    categoryName: 'Physics',
    categoryAccent: '#22c55e',
    summary: 'Sensitive chaos on two arms.',
    hasMcpTools: false,
  });

  // Unknown app icon falls back to its category's icon.
  assert.deepEqual(apps[1], {
    slug: 'chroma-lab',
    title: 'Chroma Lab',
    icon: 'sigma',
    category: 'math',
    categoryName: 'Math',
    categoryAccent: '#3b82f6',
    summary: '',
    hasMcpTools: true,
  });

  assert.equal(apps[2].hasMcpTools, true);
});

test('catalog: fetchCatalog fetches categories and every page of experiments', async () => {
  const requested = [];
  const fetchImpl = async (url) => {
    requested.push(url);
    if (url === '/rest/categories') {
      return { ok: true, status: 200, json: async () => CATEGORIES_FIXTURE };
    }
    if (url === `/rest/experiments?limit=${EXPERIMENTS_PAGE_LIMIT}&page=1`) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [EXPERIMENTS_FIXTURE.items[0]],
          pagination: { page: 1, limit: EXPERIMENTS_PAGE_LIMIT, total: 2, totalPages: 2 },
        }),
      };
    }
    if (url === `/rest/experiments?limit=${EXPERIMENTS_PAGE_LIMIT}&page=2`) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [EXPERIMENTS_FIXTURE.items[1]],
          pagination: { page: 2, limit: EXPERIMENTS_PAGE_LIMIT, total: 2, totalPages: 2 },
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const catalog = await fetchCatalog({ fetchImpl });
  assert.deepEqual(
    catalog.apps.map((a) => ({ slug: a.slug, hasMcpTools: a.hasMcpTools })),
    [
      { slug: 'pendulum', hasMcpTools: false },
      { slug: 'chroma-lab', hasMcpTools: true },
    ],
  );
  assert.ok(requested.includes('/rest/categories'));
  assert.ok(requested.includes(`/rest/experiments?limit=${EXPERIMENTS_PAGE_LIMIT}&page=1`));
  assert.ok(requested.includes(`/rest/experiments?limit=${EXPERIMENTS_PAGE_LIMIT}&page=2`));

  await assert.rejects(
    () => fetchCatalog({ fetchImpl: async () => ({ ok: false, status: 503 }) }),
    /HTTP 503/,
  );
});

test('catalog: fetchCatalog works end-to-end against /rest/categories and /rest/experiments with mcp_enabled', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'phygineer-os-catalog-'));
  let server;
  try {
    const builtinDir = path.join(root, 'builtin-sims');
    const categoriesFile = path.join(root, 'categories.json');
    await mkdir(path.join(builtinDir, 'plain-app'), { recursive: true });
    await mkdir(path.join(builtinDir, 'agent-app'), { recursive: true });
    await writeFile(
      categoriesFile,
      JSON.stringify({
        format: 'phygineer-categories@1',
        categories: [
          { slug: 'physics', name: 'Physics', title: 'Physics', icon: 'atom', accent: '#3b82f6', sort_order: 1, enabled: true },
        ],
      }),
    );
    const makeExp = (slug, title) =>
      JSON.stringify({
        format: 'phygineer-experiment@1',
        slug,
        name: slug,
        title,
        category: 'physics',
        summary: `Summary for ${slug}`,
        icon: 'wave',
        enabled: true,
      });
    await writeFile(path.join(builtinDir, 'plain-app', 'index.html'), '<h1>Plain</h1>');
    await writeFile(path.join(builtinDir, 'plain-app', 'experiment.json'), makeExp('plain-app', 'Plain App'));
    await writeFile(path.join(builtinDir, 'agent-app', 'index.html'), '<h1>Agent</h1>');
    await writeFile(path.join(builtinDir, 'agent-app', 'experiment.json'), makeExp('agent-app', 'Agent App'));
    await writeFile(
      path.join(builtinDir, 'agent-app', 'mcp.json'),
      JSON.stringify({
        format: 'phygineer-session-mcp@1',
        enabled: true,
        tools: [{ name: 'ping', description: 'Ping the app.', method: 'ping' }],
      }),
    );

    const builtinSims = createBuiltinSims({ rootDir: builtinDir });
    const app = createApp({
      builtinSims,
      repo: createCatalogRepository(loadCatalog({ categoriesFile, builtinSims })),
    });
    const baseUrl = await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
    });

    const catalog = await fetchCatalog({ baseUrl });
    assert.deepEqual(
      catalog.apps.map((a) => ({ slug: a.slug, category: a.category, hasMcpTools: a.hasMcpTools })),
      [
        { slug: 'agent-app', category: 'physics', hasMcpTools: true },
        { slug: 'plain-app', category: 'physics', hasMcpTools: false },
      ],
    );
  } finally {
    if (server) {
      await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
    await rm(root, { recursive: true, force: true });
  }
});

test('state: defaults, normalizeState, and serializeState enforce clean saved form', () => {
  assert.deepEqual(createDefaultState(), {
    subscribed: [],
    pinned: [],
    icons: {},
    folders: {},
    windows: {},
    settings: { theme: 'system' },
  });

  const dirty = JSON.parse(`{
    "subscribed": ["pendulum", "pendulum", "  ", 42, "chroma-lab"],
    "pinned": ["pendulum", "pendulum"],
    "icons": {
      "pendulum": { "x": 40, "y": 80, "extra": "drop" },
      "bad": { "x": "nope", "y": 10 },
      "__proto__": { "x": 0, "y": 0 }
    },
    "folders": {
      "lab": { "name": "Lab", "apps": ["pendulum", "pendulum", ""] },
      "constructor": { "name": "Nope", "apps": [] }
    },
    "windows": {
      "pendulum": { "x": 10, "y": 20, "w": 640, "h": 480, "z": 3, "minimized": false },
      "bad": "not-an-object"
    },
    "settings": {
      "theme": "invalid",
      "confirmDelete": true,
      "__proto__": { "polluted": true }
    }
  }`);

  const normalized = normalizeState(dirty);
  assert.deepEqual(normalized, {
    subscribed: ['pendulum', 'chroma-lab'],
    pinned: ['pendulum'],
    icons: { pendulum: { x: 40, y: 80 } },
    folders: { lab: { id: 'lab', name: 'Lab', apps: ['pendulum'] } },
    windows: { pendulum: { x: 10, y: 20, w: 640, h: 480, z: 3, minimized: false } },
    settings: { theme: 'system', confirmDelete: true },
  });
  assert.equal(({}).polluted, undefined);

  assert.deepEqual(serializeState(normalized), {
    desktop: {
      subscribed: ['pendulum', 'chroma-lab'],
      pinned: ['pendulum'],
      icons: { pendulum: { x: 40, y: 80 } },
      folders: { lab: { id: 'lab', name: 'Lab', apps: ['pendulum'] } },
      windows: { pendulum: { x: 10, y: 20, w: 640, h: 480, z: 3, minimized: false } },
    },
    settings: { theme: 'system', confirmDelete: true },
  });
});

test('state: update() saves to IndexedDB stores, emits change events, and isolates snapshots', async () => {
  const store = createStore(createMemoryBackend());
  const state = await initState(store);
  const events = [];
  const unsubscribe = state.subscribe((evt) => events.push(evt));

  // Mutating a returned snapshot must not mutate internal state.
  const snap = state.get();
  snap.subscribed.push('sneaky');
  assert.deepEqual(state.get().subscribed, []);

  // Draft updater function saves only the desktop slice.
  await state.update((draft) => {
    draft.subscribed.push('learning-reels', 'pendulum');
    draft.pinned.push('learning-reels');
    draft.icons['learning-reels'] = { x: 24, y: 24 };
    draft.folders.study = { id: 'study', name: 'Study', apps: ['learning-reels'] };
    draft.windows['learning-reels'] = { x: 80, y: 60, w: 800, h: 600, z: 1, minimized: false };
  });

  assert.equal(events.length, 1);
  assert.deepEqual(events[0].changed, { desktop: true, settings: false });
  assert.deepEqual(events[0].prevState.subscribed, []);
  assert.deepEqual(events[0].state.subscribed, ['learning-reels', 'pendulum']);
  assert.equal(await store.get(SETTINGS, USER_SETTINGS_KEY), undefined);
  assert.deepEqual(await store.get(DESKTOP, DESKTOP_STATE_KEY), {
    subscribed: ['learning-reels', 'pendulum'],
    pinned: ['learning-reels'],
    icons: { 'learning-reels': { x: 24, y: 24 } },
    folders: { study: { id: 'study', name: 'Study', apps: ['learning-reels'] } },
    windows: { 'learning-reels': { x: 80, y: 60, w: 800, h: 600, z: 1, minimized: false } },
  });

  // Partial object patch merges settings and saves only the settings slice.
  await state.update({ settings: { theme: 'dark', introSeen: true } });
  assert.equal(events.length, 2);
  assert.deepEqual(events[1].changed, { desktop: false, settings: true });
  assert.deepEqual(await store.get(SETTINGS, USER_SETTINGS_KEY), {
    theme: 'dark',
    introSeen: true,
  });

  // Returning a brand-new state object from updater works.
  await state.update((curr) => ({
    ...curr,
    pinned: ['pendulum'],
    settings: { ...curr.settings, theme: 'light' },
  }));
  assert.equal(events.length, 3);
  assert.deepEqual(events[2].changed, { desktop: true, settings: true });

  // No-op update emits no event.
  await state.update((draft) => {
    draft.pinned = ['pendulum'];
  });
  assert.equal(events.length, 3);

  // Unsubscribing stops events.
  unsubscribe();
  await state.update({ settings: { theme: 'system' } });
  assert.equal(events.length, 3);

  // Reloading from the same store restores exact saved state.
  const reloaded = await loadState(store);
  assert.deepEqual(reloaded, state.get());
  assert.equal(reloaded.settings.theme, 'system');
  assert.equal(reloaded.settings.introSeen, true);
  assert.deepEqual(reloaded.pinned, ['pendulum']);
});

test('state: concurrent updates persist in order and recover after a failed save', async () => {
  const base = createMemoryBackend();
  let failNext = true;
  const flakyStore = createStore({
    ...base,
    async set(storeName, key, value) {
      if (failNext) {
        failNext = false;
        throw new Error('quota exceeded');
      }
      return base.set(storeName, key, value);
    },
  });

  const state = createState({ store: flakyStore });
  const p1 = state.update({ subscribed: ['first'] });
  const p2 = state.update({ subscribed: ['first', 'second'] });

  await assert.rejects(() => p1, /quota exceeded/);
  await p2;

  assert.deepEqual(await flakyStore.get(DESKTOP, DESKTOP_STATE_KEY), {
    subscribed: ['first', 'second'],
    pinned: [],
    icons: {},
    folders: {},
    windows: {},
  });
});

test('compact icon labels preserve full titles and fall back for new apps', () => {
  const tool = { slug: 'network-ip-url-toolkit', title: 'Network, IP & URL Toolkit' };
  assert.equal(iconLabel(tool), 'Network');
  assert.equal(tool.title, 'Network, IP & URL Toolkit');
  assert.equal(iconLabel({ slug: 'new-app', title: 'New App' }), 'New App');
});
