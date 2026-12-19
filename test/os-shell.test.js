import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KV, appKvKey } from '../public/os/keys.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { createState } from '../public/os/state.js';
import {
  STORE_WINDOW_ID,
  applySubscribe,
  applyUnsubscribe,
  filterStoreApps,
  groupAppsByCategory,
  removeAppSavedData,
  shouldConfirmUnsubscribe,
  subscribeApp,
  unsubscribeApp,
} from '../public/os/store.js';
import {
  DESKTOP_ICON_HEIGHT,
  DESKTOP_ICON_WIDTH,
  addAppToFolder,
  clampIconPosition,
  createFolder,
  createUserFolder,
  findNextIconPosition,
  getDesktopEntries,
  hitTestDropTarget,
  mergeFolders,
  removeAppFromFolder,
  renameFolder,
  splitFolder,
} from '../public/os/desktop.js';
import {
  getDockItems,
  pinApp,
  reorderPinned,
  togglePin,
  unpinApp,
} from '../public/os/dock.js';
import {
  getDrawerView,
  searchApps,
  sortAppsAlphabetically,
} from '../public/os/drawer.js';

const CATEGORIES = [
  { slug: 'physics', name: 'Physics', title: 'Mechanics & Waves', sortOrder: 1 },
  { slug: 'chemistry', name: 'Chemistry', title: 'Reactions', sortOrder: 2 },
  { slug: 'empty-cat', name: 'Empty', title: 'Nothing Here', sortOrder: 3 },
  { slug: 'mathematics', name: 'Mathematics', title: 'Signals & Proof', sortOrder: 4 },
];

const APPS = [
  {
    slug: 'zeta-waves',
    title: 'Zeta Waves',
    icon: 'wave',
    category: 'physics',
    categoryName: 'Physics',
    summary: 'Harmonic interference ripples in a tank.',
  },
  {
    slug: 'alpha-pendulum',
    title: 'Alpha Pendulum',
    icon: 'pendulum',
    category: 'physics',
    categoryName: 'Physics',
    summary: 'Chaotic double pendulum motion.',
  },
  {
    slug: 'beta-titration',
    title: 'beta Titration',
    icon: 'flask',
    category: 'chemistry',
    categoryName: 'Chemistry',
    summary: 'Acid-base equilibrium curve explorer.',
  },
  {
    slug: 'fourier-paint',
    title: 'Fourier Paint',
    icon: 'sigma',
    category: 'mathematics',
    categoryName: 'Mathematics',
    summary: 'Draw epicycles with complex harmonics.',
  },
];

function makeWorkArea(width = 1200, height = 800) {
  return { x: 0, y: 0, width, height };
}

/* -------------------------------------------------------------------------- */
/*                                   Store                                    */
/* -------------------------------------------------------------------------- */

test('store: confirmation defaults on and groups/filters apps by category and query', () => {
  assert.equal(shouldConfirmUnsubscribe(undefined), true);
  assert.equal(shouldConfirmUnsubscribe({}), true);
  assert.equal(shouldConfirmUnsubscribe({ confirmUnsubscribe: true }), true);
  assert.equal(shouldConfirmUnsubscribe({ confirmUnsubscribe: false }), false);

  const nonEmpty = groupAppsByCategory(CATEGORIES, APPS);
  assert.deepEqual(
    nonEmpty.map((g) => [g.category.slug, g.apps.length]),
    [
      ['physics', 2],
      ['chemistry', 1],
      ['mathematics', 1],
    ],
  );

  const withEmpty = groupAppsByCategory(CATEGORIES, APPS, { includeEmpty: true });
  assert.equal(withEmpty.length, 4);
  assert.equal(withEmpty[2].category.slug, 'empty-cat');
  assert.deepEqual(withEmpty[2].apps, []);

  assert.deepEqual(
    filterStoreApps(APPS, { category: 'physics' }).map((a) => a.slug),
    ['zeta-waves', 'alpha-pendulum'],
  );
  assert.deepEqual(
    filterStoreApps(APPS, { category: 'all', query: 'harmonic tank' }).map((a) => a.slug),
    ['zeta-waves'],
  );
  assert.deepEqual(
    filterStoreApps(APPS, { category: 'mathematics', query: 'epicycles' }).map((a) => a.slug),
    ['fourier-paint'],
  );
});

test('store: applySubscribe and applyUnsubscribe update state and clean up folders cleanly', () => {
  const initial = {
    subscribed: ['alpha-pendulum', 'zeta-waves', 'beta-titration'],
    pinned: ['alpha-pendulum', 'zeta-waves'],
    icons: {
      'folder-1': { x: 100, y: 120 },
      'beta-titration': { x: 240, y: 120 },
    },
    folders: {
      'folder-1': { id: 'folder-1', name: 'Physics', apps: ['alpha-pendulum', 'zeta-waves'] },
    },
    windows: {
      'alpha-pendulum': { x: 20, y: 20, width: 600, height: 400 },
    },
    settings: { theme: 'system' },
  };

  const added = applySubscribe(initial, 'fourier-paint');
  assert.deepEqual(added.subscribed, ['alpha-pendulum', 'zeta-waves', 'beta-titration', 'fourier-paint']);
  // Idempotent and does not mutate input.
  assert.deepEqual(applySubscribe(added, 'fourier-paint').subscribed, added.subscribed);
  assert.equal(initial.subscribed.includes('fourier-paint'), false);

  const removed = applyUnsubscribe(added, 'alpha-pendulum');
  assert.deepEqual(removed.subscribed, ['zeta-waves', 'beta-titration', 'fourier-paint']);
  assert.deepEqual(removed.pinned, ['zeta-waves']);
  assert.equal(removed.windows['alpha-pendulum'], undefined);
  // Folder had 2 apps -> dissolves, keeping remaining app at the folder's position.
  assert.equal(removed.folders['folder-1'], undefined);
  assert.equal(removed.icons['folder-1'], undefined);
  assert.deepEqual(removed.icons['zeta-waves'], { x: 100, y: 120 });
});

test('store: unsubscribeApp asks first by default and deletes saved data only after confirmation', async () => {
  const store = createStore(createMemoryBackend());
  const state = createState({ store });

  await store.appSet('alpha-pendulum', 'progress', '{"step":3}');
  await store.appSet('alpha-pendulum', 'notes', 'keep until confirmed');
  await store.appSet('zeta-waves', 'progress', '{"step":9}');
  await subscribeApp({ state, slug: 'alpha-pendulum' });
  await subscribeApp({ state, slug: 'zeta-waves' });

  let prompts = 0;
  const cancelled = await unsubscribeApp({
    state,
    store,
    slug: 'alpha-pendulum',
    appTitle: 'Alpha Pendulum',
    confirmFn: async () => {
      prompts++;
      return false;
    },
  });
  assert.equal(prompts, 1);
  assert.equal(cancelled.unsubscribed, false);
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.deletedKeys, 0);
  assert.equal(state.get().subscribed.includes('alpha-pendulum'), true);
  assert.equal(await store.appGet('alpha-pendulum', 'progress'), '{"step":3}');

  // Calling without confirmFn while confirmation is on refuses to delete.
  const blocked = await unsubscribeApp({ state, store, slug: 'alpha-pendulum' });
  assert.equal(blocked.unsubscribed, false);
  assert.equal(await store.appGet('alpha-pendulum', 'progress'), '{"step":3}');

  let unsubscribedSlug = null;
  const confirmed = await unsubscribeApp({
    state,
    store,
    slug: 'alpha-pendulum',
    appTitle: 'Alpha Pendulum',
    confirmFn: async () => {
      prompts++;
      return true;
    },
    onUnsubscribe: (slug) => {
      unsubscribedSlug = slug;
    },
  });
  assert.equal(prompts, 2);
  assert.equal(confirmed.unsubscribed, true);
  assert.equal(confirmed.deletedKeys, 2);
  assert.equal(unsubscribedSlug, 'alpha-pendulum');
  assert.deepEqual(state.get().subscribed, ['zeta-waves']);
  assert.equal(await store.appGet('alpha-pendulum', 'progress'), null);
  assert.equal(await store.appGet('alpha-pendulum', 'notes'), null);
  // Other app's saved data is untouched.
  assert.equal(await store.appGet('zeta-waves', 'progress'), '{"step":9}');
  assert.deepEqual(await store.keys(KV, 'kv:zeta-waves:'), [appKvKey('zeta-waves', 'progress')]);
  assert.equal(await removeAppSavedData(store, 'invalid slug!'), 0);

  // Turning off confirmUnsubscribe in settings skips the prompt.
  await state.update({ settings: { confirmUnsubscribe: false } });
  const noPrompt = await unsubscribeApp({
    state,
    store,
    slug: 'zeta-waves',
    confirmFn: async () => {
      throw new Error('Should not prompt when confirmUnsubscribe is false');
    },
  });
  assert.equal(noPrompt.unsubscribed, true);
  assert.equal(noPrompt.deletedKeys, 1);
  assert.deepEqual(state.get().subscribed, []);
  assert.equal(await store.appGet('zeta-waves', 'progress'), null);
});

/* -------------------------------------------------------------------------- */
/*                             Desktop & folders                              */
/* -------------------------------------------------------------------------- */

test('desktop: starts empty and computes non-overlapping icon positions inside work area', () => {
  const area = makeWorkArea(600, 400);
  const emptyEntries = getDesktopEntries({ subscribed: [], icons: {}, folders: {} }, APPS, area);
  assert.deepEqual(emptyEntries, []);

  const entries = getDesktopEntries(
    {
      subscribed: ['alpha-pendulum', 'zeta-waves', 'beta-titration'],
      icons: { 'alpha-pendulum': { x: -50, y: 9999 } },
      folders: {},
    },
    APPS,
    area,
  );
  assert.equal(entries.length, 3);

  const clamped = clampIconPosition({ x: -50, y: 9999 }, area);
  assert.deepEqual(entries[0].position, clamped);
  assert.ok(clamped.x >= 0 && clamped.x + DESKTOP_ICON_WIDTH <= area.width);
  assert.ok(clamped.y >= 0 && clamped.y + DESKTOP_ICON_HEIGHT <= area.height);

  // No two positions match.
  const coords = new Set(entries.map((e) => `${e.position.x},${e.position.y}`));
  assert.equal(coords.size, 3);

  const next = findNextIconPosition(entries.map((e) => e.position), area);
  assert.equal(coords.has(`${next.x},${next.y}`), false);
});

test('desktop: folder create, add, merge, rename, remove, and split', () => {
  const area = makeWorkArea();
  const base = {
    subscribed: ['alpha-pendulum', 'zeta-waves', 'beta-titration', 'fourier-paint'],
    pinned: [],
    icons: {
      'alpha-pendulum': { x: 40, y: 40 },
      'zeta-waves': { x: 180, y: 40 },
      'beta-titration': { x: 320, y: 40 },
      'fourier-paint': { x: 460, y: 40 },
    },
    folders: {},
  };

  // Create folder by dropping alpha onto zeta.
  const created = createFolder(base, 'alpha-pendulum', 'zeta-waves', { id: 'f-phys', name: 'Physics' });
  assert.deepEqual(created.folders['f-phys'], {
    id: 'f-phys',
    name: 'Physics',
    apps: ['zeta-waves', 'alpha-pendulum'],
  });
  assert.deepEqual(created.icons['f-phys'], { x: 180, y: 40 });
  assert.equal(created.icons['alpha-pendulum'], undefined);
  assert.equal(created.icons['zeta-waves'], undefined);

  // Create a second folder and merge the two folders.
  const twoFolders = createFolder(created, 'beta-titration', 'fourier-paint', {
    id: 'f-other',
    name: 'Other',
  });
  const merged = mergeFolders(twoFolders, 'f-other', 'f-phys', { name: 'Lab' });
  assert.equal(merged.folders['f-other'], undefined);
  assert.equal(merged.icons['f-other'], undefined);
  assert.deepEqual(merged.folders['f-phys'], {
    id: 'f-phys',
    name: 'Lab',
    apps: ['zeta-waves', 'alpha-pendulum', 'fourier-paint', 'beta-titration'],
  });

  // Dropping a folder onto a folder via createFolder also merges.
  const viaCreate = createFolder(twoFolders, 'f-other', 'f-phys');
  assert.equal(viaCreate.folders['f-other'], undefined);
  assert.equal(viaCreate.folders['f-phys'].apps.length, 4);

  // Rename ignores empty strings.
  assert.equal(renameFolder(merged, 'f-phys', '   ').folders['f-phys'].name, 'Lab');
  const renamed = renameFolder(merged, 'f-phys', 'Science');
  assert.equal(renamed.folders['f-phys'].name, 'Science');

  // Split entire folder back into standalone desktop icons.
  const split = splitFolder(renamed, 'f-phys', { workArea: area });
  assert.equal(split.folders['f-phys'], undefined);
  assert.equal(split.icons['f-phys'], undefined);
  for (const slug of ['zeta-waves', 'alpha-pendulum', 'fourier-paint', 'beta-titration']) {
    assert.ok(split.icons[slug], `expected standalone icon for ${slug}`);
  }
  const desktopAfterSplit = getDesktopEntries(split, APPS, area);
  assert.equal(desktopAfterSplit.every((e) => e.kind === 'app'), true);
  assert.equal(desktopAfterSplit.length, 4);

  // Removing an app from a 2-app folder dissolves it and preserves the remaining app's spot.
  const afterRemove = removeAppFromFolder(created, 'f-phys', 'alpha-pendulum', {
    position: { x: 40, y: 200 },
  });
  assert.equal(afterRemove.folders['f-phys'], undefined);
  assert.deepEqual(afterRemove.icons['alpha-pendulum'], { x: 40, y: 200 });
  assert.deepEqual(afterRemove.icons['zeta-waves'], { x: 180, y: 40 });

  // Moving an app from one folder into another detaches & dissolves the single-app source.
  const userFolders = createUserFolder(created, 'Math', ['fourier-paint'], { id: 'f-math' });
  const moved = addAppToFolder(userFolders, 'f-math', 'alpha-pendulum');
  assert.equal(moved.folders['f-phys'], undefined);
  assert.ok(moved.icons['zeta-waves']);
  assert.deepEqual(moved.folders['f-math'].apps, ['fourier-paint', 'alpha-pendulum']);
});

test('desktop: hitTestDropTarget finds target icon under pointer center and skips self', () => {
  const entries = [
    { kind: 'app', id: 'alpha-pendulum', position: { x: 40, y: 40 } },
    { kind: 'app', id: 'zeta-waves', position: { x: 180, y: 40 } },
  ];
  assert.equal(hitTestDropTarget(entries, 'alpha-pendulum', 60, 60), null);
  assert.equal(hitTestDropTarget(entries, 'alpha-pendulum', 200, 60)?.id, 'zeta-waves');
  assert.equal(hitTestDropTarget(entries, 'alpha-pendulum', 500, 500), null);
});

/* -------------------------------------------------------------------------- */
/*                                    Dock                                    */
/* -------------------------------------------------------------------------- */

test('dock: pin, unpin, toggle, reorder, and build dock items list', () => {
  const base = {
    subscribed: ['alpha-pendulum', 'zeta-waves', 'beta-titration'],
    pinned: ['alpha-pendulum'],
  };

  // requireSubscribed blocks unsubscribed apps.
  assert.deepEqual(pinApp(base, 'fourier-paint', { requireSubscribed: true }).pinned, ['alpha-pendulum']);

  let s = pinApp(base, 'zeta-waves');
  s = pinApp(s, 'beta-titration');
  s = pinApp(s, 'zeta-waves'); // duplicate ignored
  assert.deepEqual(s.pinned, ['alpha-pendulum', 'zeta-waves', 'beta-titration']);

  // Reorder by slug and index.
  s = reorderPinned(s, 'beta-titration', 0);
  assert.deepEqual(s.pinned, ['beta-titration', 'alpha-pendulum', 'zeta-waves']);
  s = reorderPinned(s, 0, 99);
  assert.deepEqual(s.pinned, ['alpha-pendulum', 'zeta-waves', 'beta-titration']);

  s = unpinApp(s, 'zeta-waves');
  assert.deepEqual(s.pinned, ['alpha-pendulum', 'beta-titration']);

  s = togglePin(s, 'zeta-waves');
  assert.deepEqual(s.pinned, ['alpha-pendulum', 'beta-titration', 'zeta-waves']);
  s = togglePin(s, 'alpha-pendulum');
  assert.deepEqual(s.pinned, ['beta-titration', 'zeta-waves']);

  const dockItems = getDockItems(
    { ...s, subscribed: [...s.subscribed, 'fourier-paint'] },
    APPS,
    [
      { id: STORE_WINDOW_ID, minimized: false, focused: false },
      { id: 'zeta-waves', minimized: true, focused: false },
      { id: 'fourier-paint', minimized: false, focused: true },
    ],
  );
  assert.deepEqual(
    dockItems.map((i) => ({ slug: i.slug, pinned: i.pinned, running: i.running, minimized: i.minimized, focused: i.focused })),
    [
      { slug: 'beta-titration', pinned: true, running: false, minimized: false, focused: false },
      { slug: 'zeta-waves', pinned: true, running: true, minimized: true, focused: false },
      { slug: 'fourier-paint', pinned: false, running: true, minimized: false, focused: true },
    ],
  );
});

/* -------------------------------------------------------------------------- */
/*                                   Drawer                                   */
/* -------------------------------------------------------------------------- */

test('drawer: sorts subscribed apps alphabetically and searches title, summary, and category', () => {
  const sorted = sortAppsAlphabetically(APPS);
  assert.deepEqual(
    sorted.map((a) => a.slug),
    ['alpha-pendulum', 'beta-titration', 'fourier-paint', 'zeta-waves'],
  );

  // Title search
  assert.deepEqual(searchApps(APPS, 'fourier').map((a) => a.slug), ['fourier-paint']);
  // Summary search
  assert.deepEqual(searchApps(APPS, 'equilibrium').map((a) => a.slug), ['beta-titration']);
  // Category search (slug and name)
  assert.deepEqual(searchApps(APPS, 'physics').map((a) => a.slug), ['zeta-waves', 'alpha-pendulum']);
  assert.deepEqual(searchApps(APPS, 'mathematics epicycles').map((a) => a.slug), ['fourier-paint']);
  // Non-matching
  assert.deepEqual(searchApps(APPS, 'quantum'), []);

  const view = getDrawerView(
    {
      subscribed: ['zeta-waves', 'alpha-pendulum', 'beta-titration'],
      pinned: ['alpha-pendulum'],
      folders: {
        'f-z': { id: 'f-z', name: 'Waves & Motion', apps: ['zeta-waves', 'alpha-pendulum'] },
        'f-a': { id: 'f-a', name: 'Chemistry Lab', apps: ['beta-titration'] },
      },
    },
    APPS,
    '',
  );

  assert.equal(view.totalSubscribed, 3);
  assert.equal(view.matchCount, 3);
  // Unsubscribed fourier-paint is excluded.
  assert.deepEqual(
    view.apps.map((a) => [a.slug, a.pinned]),
    [
      ['alpha-pendulum', true],
      ['beta-titration', false],
      ['zeta-waves', false],
    ],
  );
  // Folders sorted alphabetically with apps sorted alphabetically inside.
  assert.deepEqual(
    view.folders.map((f) => [f.name, f.apps.map((a) => a.slug)]),
    [
      ['Chemistry Lab', ['beta-titration']],
      ['Waves & Motion', ['alpha-pendulum', 'zeta-waves']],
    ],
  );

  // Searching filters both apps and folders.
  const filtered = getDrawerView(
    {
      subscribed: ['zeta-waves', 'alpha-pendulum', 'beta-titration'],
      pinned: [],
      folders: {
        'f-z': { id: 'f-z', name: 'Waves & Motion', apps: ['zeta-waves', 'alpha-pendulum'] },
        'f-a': { id: 'f-a', name: 'Chemistry Lab', apps: ['beta-titration'] },
      },
    },
    APPS,
    'chaotic',
  );
  assert.deepEqual(filtered.apps.map((a) => a.slug), ['alpha-pendulum']);
  assert.deepEqual(
    filtered.folders.map((f) => [f.name, f.apps.map((a) => a.slug)]),
    [['Waves & Motion', ['alpha-pendulum']]],
  );
});
