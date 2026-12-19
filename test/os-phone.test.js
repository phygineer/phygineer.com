import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PHONE_BREAKPOINT,
  PHONE_DISMISS_SWIPE_PX,
  PHONE_EDGE_PX,
  PHONE_MIN_SWIPE_PX,
  PHONE_RECENTS_SWIPE_PX,
  PHONE_SWITCH_SWIPE_PX,
  classifySwipeGesture,
  getAdjacentAppId,
  getPhoneGridColumns,
  getPhoneHomeView,
  getPhoneWindowPlan,
  getRecentApps,
  isPhoneWidth,
  pruneRecentIds,
  recordRecentId,
  resolveLayoutMode,
  resolvePhoneScreen,
} from '../public/os/phone.js';
import { FILES_WINDOW_ID } from '../public/os/files.js';
import { SETTINGS_WINDOW_ID } from '../public/os/settings.js';
import { STORE_WINDOW_ID } from '../public/os/store.js';

const APPS = [
  {
    slug: 'wave-tank',
    title: 'Wave Tank',
    icon: 'wave',
    category: 'physics',
    categoryName: 'Physics',
    summary: 'Ripple tank interference patterns.',
  },
  {
    slug: 'double-pendulum',
    title: 'Double Pendulum',
    icon: 'pendulum',
    category: 'physics',
    categoryName: 'Physics',
    summary: 'Sensitive dependence in chaos.',
  },
  {
    slug: 'acid-base',
    title: 'Acid Base',
    icon: 'flask',
    category: 'chemistry',
    categoryName: 'Chemistry',
    summary: 'Titration curve simulator.',
  },
  {
    slug: 'fourier-paint',
    title: 'Fourier Paint',
    icon: 'sigma',
    category: 'mathematics',
    categoryName: 'Mathematics',
    summary: 'Epicycles from complex harmonics.',
  },
];

test('layout detection chooses phone or desktop strictly by screen width', () => {
  assert.equal(isPhoneWidth(320), true);
  assert.equal(isPhoneWidth(390), true);
  assert.equal(isPhoneWidth(PHONE_BREAKPOINT), true);
  assert.equal(isPhoneWidth(PHONE_BREAKPOINT + 1), false);
  assert.equal(isPhoneWidth(1280), false);
  assert.equal(isPhoneWidth(NaN), false);

  assert.equal(resolveLayoutMode(430), 'phone');
  assert.equal(resolveLayoutMode(1024), 'desktop');
  assert.equal(resolveLayoutMode(600, { breakpoint: 500 }), 'desktop');
  assert.equal(resolveLayoutMode(500, { breakpoint: 500 }), 'phone');
});

test('phone grid columns adapt smoothly across screen widths', () => {
  assert.equal(getPhoneGridColumns(280), 3);
  assert.equal(getPhoneGridColumns(320), 4);
  assert.equal(getPhoneGridColumns(390), 4);
  assert.equal(getPhoneGridColumns(480), 5);
  assert.equal(getPhoneGridColumns(620), 6);
  assert.equal(getPhoneGridColumns(720), 6);
});

test('phone home view shares desktop subscriptions, folders, and search', () => {
  const sharedState = {
    subscribed: ['wave-tank', 'double-pendulum', 'acid-base'],
    pinned: ['acid-base'],
    folders: {
      'physics-1': {
        id: 'physics-1',
        name: 'Physics Lab',
        apps: ['wave-tank', 'double-pendulum', 'unsubscribed-slug'],
      },
      '__proto__': { id: 'bad', name: 'Unsafe', apps: ['acid-base'] },
    },
  };

  const view = getPhoneHomeView(sharedState, APPS);
  assert.equal(view.totalSubscribed, 3);
  assert.equal(view.folders.length, 1);
  assert.equal(view.folders[0].name, 'Physics Lab');
  // Unsubscribed apps inside folders are ignored.
  assert.deepEqual(
    view.folders[0].apps.map((a) => a.slug),
    ['double-pendulum', 'wave-tank'],
  );
  // Standalone apps exclude those already placed in a folder.
  assert.deepEqual(
    view.standaloneApps.map((a) => a.slug),
    ['acid-base'],
  );
  assert.deepEqual(
    view.gridItems.map((item) => [item.type, item.id]),
    [
      ['folder', 'physics-1'],
      ['app', 'acid-base'],
    ],
  );
  assert.deepEqual(
    view.pinned.map((a) => a.slug),
    ['acid-base'],
  );

  // Searching flattens folders and matches title, summary, and category.
  const searchBySummary = getPhoneHomeView(sharedState, APPS, 'chaos');
  assert.deepEqual(
    searchBySummary.gridItems.map((item) => item.id),
    ['double-pendulum'],
  );
  const searchByCategory = getPhoneHomeView(sharedState, APPS, 'chemistry');
  assert.deepEqual(
    searchByCategory.gridItems.map((item) => item.id),
    ['acid-base'],
  );
  const searchUnsubscribed = getPhoneHomeView(sharedState, APPS, 'fourier');
  assert.equal(searchUnsubscribed.gridItems.length, 0);
});

test('phone home view reports empty state when nothing is subscribed', () => {
  const view = getPhoneHomeView({ subscribed: [], folders: {} }, APPS);
  assert.equal(view.totalSubscribed, 0);
  assert.deepEqual(view.gridItems, []);
  assert.deepEqual(view.apps, []);
  assert.deepEqual(view.folders, []);
});

test('MRU recent ordering, pruning, and adjacent switching', () => {
  let order = [];
  order = recordRecentId(order, 'wave-tank');
  order = recordRecentId(order, STORE_WINDOW_ID);
  order = recordRecentId(order, 'acid-base');
  order = recordRecentId(order, 'wave-tank');
  assert.deepEqual(order, ['wave-tank', 'acid-base', STORE_WINDOW_ID]);

  const pruned = pruneRecentIds(order, ['wave-tank', STORE_WINDOW_ID]);
  assert.deepEqual(pruned, ['wave-tank', STORE_WINDOW_ID]);

  assert.equal(getAdjacentAppId(order, 'wave-tank', 'next'), 'acid-base');
  assert.equal(getAdjacentAppId(order, 'wave-tank', 'prev'), null);
  assert.equal(getAdjacentAppId(order, 'acid-base', 'prev'), 'wave-tank');
  assert.equal(getAdjacentAppId(order, 'acid-base', 'next'), STORE_WINDOW_ID);
  assert.equal(getAdjacentAppId(order, STORE_WINDOW_ID, 'next'), null);
  assert.equal(getAdjacentAppId([], 'wave-tank', 'next'), null);
  assert.equal(getAdjacentAppId(['wave-tank'], null, 'next'), 'wave-tank');
});

test('getRecentApps orders open apps and system windows cleanly', () => {
  const openWindows = [
    { id: 'wave-tank', slug: 'wave-tank', title: 'Wave Tank', icon: 'wave', minimized: true, focused: false },
    { id: FILES_WINDOW_ID, slug: FILES_WINDOW_ID, title: 'Files', icon: 'database', minimized: true, focused: false },
    { id: SETTINGS_WINDOW_ID, slug: SETTINGS_WINDOW_ID, title: 'Settings', icon: 'gear', minimized: false, focused: true },
    { id: STORE_WINDOW_ID, slug: STORE_WINDOW_ID, title: 'Store', icon: 'compass', minimized: true, focused: false },
  ];

  const recent = getRecentApps(openWindows, APPS, {
    order: ['wave-tank', FILES_WINDOW_ID],
    activeId: SETTINGS_WINDOW_ID,
  });

  assert.deepEqual(
    recent.map((item) => [item.id, item.kind, item.isActive]),
    [
      [SETTINGS_WINDOW_ID, 'system', true],
      ['wave-tank', 'app', false],
      [FILES_WINDOW_ID, 'system', false],
      [STORE_WINDOW_ID, 'system', false],
    ],
  );
  assert.equal(recent[1].categoryName, 'Physics');
  assert.equal(recent[0].categoryName, 'System');
});

test('getPhoneWindowPlan ensures at most one visible full-screen app at a time', () => {
  assert.deepEqual(getPhoneWindowPlan([]), { toFocus: null, toMinimize: [] });

  const allMinimized = [
    { id: 'a', minimized: true, focused: false },
    { id: 'b', minimized: true, focused: false },
  ];
  assert.deepEqual(getPhoneWindowPlan(allMinimized), { toFocus: null, toMinimize: [] });

  const multipleVisible = [
    { id: 'a', minimized: false, focused: false },
    { id: 'b', minimized: false, focused: true },
    { id: 'c', minimized: true, focused: false },
    { id: 'd', minimized: false, focused: false },
  ];
  assert.deepEqual(getPhoneWindowPlan(multipleVisible), {
    toFocus: 'b',
    toMinimize: ['a', 'd'],
  });
  assert.deepEqual(getPhoneWindowPlan(multipleVisible, 'a'), {
    toFocus: 'a',
    toMinimize: ['b', 'd'],
  });
});

test('resolvePhoneScreen derives desktop, home, app, and switcher states', () => {
  const oneActive = [{ id: 'wave-tank', minimized: false, focused: true }];
  const allMin = [{ id: 'wave-tank', minimized: true, focused: false }];

  assert.equal(resolvePhoneScreen({ layoutMode: 'desktop', openWindows: oneActive }), 'desktop');
  assert.equal(resolvePhoneScreen({ layoutMode: 'phone', openWindows: [] }), 'home');
  assert.equal(resolvePhoneScreen({ layoutMode: 'phone', openWindows: allMin }), 'home');
  assert.equal(resolvePhoneScreen({ layoutMode: 'phone', openWindows: oneActive }), 'app');
  assert.equal(
    resolvePhoneScreen({ layoutMode: 'phone', openWindows: oneActive, switcherOpen: true }),
    'switcher',
  );
});

test('classifySwipeGesture recognizes home, recents, back, switch, dismiss, and folder close', () => {
  // Bottom-edge short upward swipe -> home
  assert.equal(
    classifySwipeGesture({
      context: 'app',
      startX: 180,
      startY: 790,
      dx: 0,
      dy: -(PHONE_MIN_SWIPE_PX + 10),
      viewportHeight: 800,
    }).action,
    'home',
  );

  // Bottom-edge deep upward swipe -> recents
  assert.equal(
    classifySwipeGesture({
      context: 'app',
      startX: 180,
      startY: 790,
      dx: 0,
      dy: -(PHONE_RECENTS_SWIPE_PX + 10),
      viewportHeight: 800,
    }).action,
    'recents',
  );

  // Left-edge horizontal swipe -> back
  assert.equal(
    classifySwipeGesture({
      context: 'app',
      startX: PHONE_EDGE_PX - 10,
      startY: 400,
      dx: PHONE_MIN_SWIPE_PX + 5,
      dy: 4,
      viewportHeight: 800,
    }).action,
    'back',
  );

  // Middle-screen swipe is ignored (belongs to the running simulation)
  assert.equal(
    classifySwipeGesture({
      context: 'app',
      startX: 200,
      startY: 400,
      dx: 120,
      dy: -160,
      viewportHeight: 800,
    }).action,
    'none',
  );

  // Bottom bar horizontal swipes switch apps
  assert.equal(
    classifySwipeGesture({ context: 'bar', dx: -(PHONE_SWITCH_SWIPE_PX + 5), dy: 0 }).action,
    'next-app',
  );
  assert.equal(
    classifySwipeGesture({ context: 'bar', dx: PHONE_SWITCH_SWIPE_PX + 5, dy: 0 }).action,
    'prev-app',
  );

  // Bottom bar upward swipe -> home / recents
  assert.equal(
    classifySwipeGesture({ context: 'bar', dx: 0, dy: -PHONE_MIN_SWIPE_PX }).action,
    'home',
  );
  assert.equal(
    classifySwipeGesture({ context: 'bar', dx: 0, dy: -PHONE_RECENTS_SWIPE_PX }).action,
    'recents',
  );

  // Switcher card swipe up -> dismiss
  const dismiss = classifySwipeGesture({
    context: 'switcher',
    dx: 0,
    dy: -(PHONE_DISMISS_SWIPE_PX + 12),
  });
  assert.equal(dismiss.action, 'dismiss');
  assert.equal(dismiss.progress, 1);

  const partialDismiss = classifySwipeGesture({
    context: 'switcher',
    dx: 0,
    dy: -(PHONE_DISMISS_SWIPE_PX / 2),
  });
  assert.equal(partialDismiss.action, 'none');
  assert.equal(partialDismiss.progress, 0.5);

  // Folder sheet swipe down -> close-folder
  assert.equal(
    classifySwipeGesture({
      context: 'folder',
      dx: 0,
      dy: PHONE_DISMISS_SWIPE_PX + 5,
    }).action,
    'close-folder',
  );
});
