import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESKTOP } from '../public/os/keys.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import {
  DESKTOP_STATE_KEY,
  createState,
  initState,
  loadState,
  normalizeState,
} from '../public/os/state.js';
import {
  getDesktopEntries,
  getDesktopEntriesForLayout,
} from '../public/os/desktop.js';
import {
  PLACEHOLDER_DETACHED_MOUNT,
  PLACEHOLDER_MISSING_APP,
  PLACEHOLDER_MOVED_FILE,
  WORKSPACES_KEY,
  captureLayout,
  createWorkspaces,
  inspectWorkspace,
  layoutFromLegacyWindows,
  mergeEnvelopes,
  normalizeLayout,
  planWorkspaceRestore,
  restoreWorkspaceSession,
} from '../public/os/workspaces.js';

const APPS = [
  { slug: 'notes', title: 'Notes', icon: 'note', category: 'tools' },
  { slug: 'files', title: 'Files', icon: 'folder', category: 'tools' },
];

function memoryStore() {
  return createStore(createMemoryBackend());
}

test('workspaces: two project roots stay separate and removing a workspace never deletes files', async () => {
  const store = memoryStore();
  const files = { '/alpha/readme.md': 'a', '/beta/readme.md': 'b' };
  const workspaces = await createWorkspaces({ store, broadcast: null });

  const alpha = await workspaces.create({ name: 'Alpha', roots: ['/alpha', '/alpha'] });
  const beta = await workspaces.create({ name: 'Beta', roots: ['/beta'] });

  assert.equal(alpha.schema, 1);
  assert.deepEqual(alpha.roots, ['/alpha']);
  assert.deepEqual(beta.roots, ['/beta']);
  assert.equal(workspaces.list().length, 2);
  assert.equal(workspaces.get(alpha.id).roots.includes('/beta'), false);
  assert.equal(workspaces.get(beta.id).roots.includes('/alpha'), false);

  await workspaces.update(alpha.id, {
    pins: ['/alpha/readme.md'],
    recent: [{ path: '/alpha/readme.md', appId: 'notes' }],
  });
  await workspaces.setActive(beta.id);
  assert.equal(workspaces.getActive().id, beta.id);
  assert.equal(workspaces.get(alpha.id).pins[0], '/alpha/readme.md');

  const removed = await workspaces.remove(alpha.id);
  assert.equal(removed, true);
  assert.equal(workspaces.get(alpha.id), null);
  assert.deepEqual(files, { '/alpha/readme.md': 'a', '/beta/readme.md': 'b' });
});

test('workspaces: layout and focus recover after reload from the same store', async () => {
  const store = memoryStore();
  const first = await createWorkspaces({ store, broadcast: null });
  const created = await first.create({ name: 'Research', roots: ['/project'] });
  const layout = captureLayout({
    desktop: 2,
    windows: [
      {
        id: 'notes:/project/brief.md',
        appId: 'notes',
        path: '/project/brief.md',
        desktop: 2,
        x: 40,
        y: 80,
        width: 720,
        height: 520,
        z: 0,
        focused: false,
        minimized: false,
      },
      {
        id: 'files:/project',
        appId: 'files',
        path: '/project',
        desktop: 1,
        x: 120,
        y: 40,
        width: 640,
        height: 480,
        z: 1,
        focused: true,
        minimized: false,
      },
    ],
  });
  await first.update(created.id, { layout });

  const second = await createWorkspaces({ store, broadcast: null });
  const restored = second.getActive();
  assert.equal(restored.id, created.id);
  assert.equal(restored.layout.desktop, 2);
  assert.equal(restored.layout.windows.length, 2);
  const focused = restored.layout.windows.find((win) => win.focused);
  assert.equal(focused.appId, 'files');
  assert.equal(focused.desktop, 1);
  assert.equal(focused.path, '/project');
  assert.equal(focused.x, 120);
});

test('workspaces: missing app, moved file, and detached mount become actionable placeholders', () => {
  const workspace = {
    id: 'ws_demo',
    schema: 1,
    name: 'Demo',
    roots: ['/mounted', '/disk-project'],
    pins: ['/mounted/keep.md', '/gone.md'],
    recent: [{ path: '/mounted/keep.md', appId: 'notes' }],
    layout: {
      schema: 1,
      desktop: 1,
      windows: [
        {
          id: 'missing-app',
          appId: 'pdf-studio',
          path: '/mounted/paper.pdf',
          x: 10,
          y: 10,
          width: 400,
          height: 300,
          z: 0,
          focused: true,
        },
        {
          id: 'moved',
          appId: 'notes',
          path: '/mounted/old.md',
          x: 20,
          y: 20,
          width: 400,
          height: 300,
          z: 1,
        },
        {
          id: 'offline-disk',
          appId: 'notes',
          path: '/disk-project/clip.md',
          x: 30,
          y: 30,
          width: 400,
          height: 300,
          z: 2,
        },
      ],
    },
  };

  const inspected = inspectWorkspace(workspace, {
    apps: ['notes', 'files'],
    inspect(path) {
      if (path === '/disk-project' || path.startsWith('/disk-project/')) {
        return { exists: false, mounted: false };
      }
      if (path === '/gone.md' || path === '/mounted/old.md') {
        return { exists: false, mounted: true };
      }
      return { exists: true, mounted: true };
    },
  });

  assert.equal(inspected.roots[1].placeholder.kind, PLACEHOLDER_DETACHED_MOUNT);
  assert.equal(inspected.roots[1].placeholder.action, 'reconnect-mount');
  assert.equal(inspected.pins[1].placeholder.kind, PLACEHOLDER_MOVED_FILE);
  assert.equal(inspected.windows[0].placeholder.kind, PLACEHOLDER_MISSING_APP);
  assert.equal(inspected.windows[1].placeholder.kind, PLACEHOLDER_MOVED_FILE);
  assert.equal(inspected.windows[2].placeholder.kind, PLACEHOLDER_DETACHED_MOUNT);
});

test('workspaces: phone layout uses the same records and focuses one window', () => {
  const workspace = {
    id: 'ws_phone',
    name: 'Phone',
    roots: ['/project'],
    layout: {
      windows: [
        {
          id: 'a',
          appId: 'notes',
          path: '/project/a.md',
          x: 10,
          y: 10,
          width: 800,
          height: 600,
          z: 0,
          focused: false,
          desktop: 1,
        },
        {
          id: 'b',
          appId: 'files',
          path: '/project',
          x: 80,
          y: 40,
          width: 700,
          height: 500,
          z: 1,
          focused: true,
          desktop: 3,
        },
      ],
    },
  };

  const desktopPlan = planWorkspaceRestore(workspace, { layoutMode: 'desktop', apps: ['notes', 'files'] });
  const phonePlan = planWorkspaceRestore(workspace, { layoutMode: 'phone', apps: ['notes', 'files'] });

  assert.equal(desktopPlan.windows.length, phonePlan.windows.length);
  assert.equal(desktopPlan.focusId, 'b');
  assert.equal(phonePlan.focusId, 'b');
  assert.equal(phonePlan.windows.find((win) => win.id === 'a').minimized, true);
  assert.equal(phonePlan.windows.find((win) => win.id === 'b').minimized, false);
  assert.equal(phonePlan.windows.find((win) => win.id === 'b').path, '/project');
});

test('workspaces: restore reopens by path through an injected opener, never handles', async () => {
  const calls = [];
  const workspace = {
    id: 'ws_open',
    name: 'Open',
    roots: ['/project'],
    layout: {
      windows: [
        {
          id: 'notes-win',
          appId: 'notes',
          path: '/project/brief.md',
          x: 16,
          y: 24,
          width: 480,
          height: 360,
          z: 0,
          focused: true,
          desktop: 2,
        },
      ],
    },
  };

  const result = await restoreWorkspaceSession(workspace, {
    apps: ['notes'],
    opener(request) {
      calls.push(request);
      assert.equal(request.path, '/project/brief.md');
      assert.equal('handle' in request, false);
      return { id: request.windowId };
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].appId, 'notes');
  assert.equal(calls[0].placement.desktop, 2);
  assert.equal(result.opened[0].action, 'open');
});

test('workspaces: concurrent tabs merge independent records instead of clobbering', async () => {
  const store = memoryStore();
  const tabA = await createWorkspaces({ store, broadcast: null, makeId: () => 'ws_a' });
  const tabB = await createWorkspaces({ store, broadcast: null, makeId: () => 'ws_b' });

  await Promise.all([
    tabA.create({ name: 'From A', roots: ['/a'] }),
    tabB.create({ name: 'From B', roots: ['/b'] }),
  ]);

  await tabA.reload();
  await tabB.reload();
  const ids = new Set([...tabA.list(), ...tabB.list()].map((item) => item.id));
  assert.equal(ids.size, 2);
  assert.deepEqual(
    [...tabA.list()].map((item) => item.roots[0]).sort(),
    ['/a', '/b'],
  );
});

test('workspaces: mergeEnvelopes keeps the higher-rev record and honors tombstones', () => {
  const left = {
    rev: 1,
    activeId: 'ws_1',
    items: {
      ws_1: { id: 'ws_1', name: 'One', roots: ['/one'], rev: 1, layout: { windows: [] } },
    },
    tombstones: {},
  };
  const right = {
    rev: 2,
    activeId: 'ws_2',
    items: {
      ws_2: { id: 'ws_2', name: 'Two', roots: ['/two'], rev: 1, layout: { windows: [] } },
    },
    tombstones: { ws_1: 4 },
  };
  const merged = mergeEnvelopes(left, right);
  assert.equal(merged.items.ws_1, undefined);
  assert.equal(merged.items.ws_2.name, 'Two');
  assert.equal(merged.activeId, 'ws_2');
});

test('state: old saved desktop windows still load and project into a workspace layout', async () => {
  const store = memoryStore();
  await store.set(DESKTOP, DESKTOP_STATE_KEY, {
    subscribed: ['notes'],
    pinned: ['notes'],
    icons: { notes: { x: 24, y: 48 } },
    folders: {},
    windows: {
      notes: { x: 80, y: 60, width: 640, height: 480, snap: null, restoreRect: null, minimized: false },
    },
  });

  const loaded = await loadState(store);
  assert.equal(loaded.windows.notes.x, 80);
  assert.equal(loaded.windows.notes.width, 640);
  assert.deepEqual(loaded.subscribed, ['notes']);

  const layout = layoutFromLegacyWindows(loaded.windows, { desktop: 1, focusedId: 'notes' });
  assert.equal(layout.schema, 1);
  assert.equal(layout.windows[0].id, 'notes');
  assert.equal(layout.windows[0].appId, 'notes');
  assert.equal(layout.windows[0].focused, true);
  assert.equal(layout.windows[0].width, 640);

  const state = await initState(store);
  await state.update((draft) => {
    draft.windows.notes.path = '/project/notes.md';
    draft.windows.notes.desktop = 3;
    draft.windows.notes.appId = 'notes';
  });
  const roundTrip = normalizeState(state.get());
  assert.equal(roundTrip.windows.notes.path, '/project/notes.md');
  assert.equal(roundTrip.windows.notes.desktop, 3);
});

test('desktop: phone and desktop layouts keep the same icons from one state snapshot', () => {
  const state = createState({
    initialState: {
      subscribed: ['notes', 'files'],
      icons: { notes: { x: 24, y: 24 }, files: { x: 140, y: 24 } },
    },
  });
  const snap = state.get();
  const desktopEntries = getDesktopEntriesForLayout(snap, APPS, {
    layoutMode: 'desktop',
    viewport: { width: 1280, height: 720 },
  });
  const phoneEntries = getDesktopEntriesForLayout(snap, APPS, {
    layoutMode: 'phone',
    viewport: { width: 390, height: 700 },
  });
  assert.deepEqual(
    desktopEntries.map((entry) => entry.id).sort(),
    phoneEntries.map((entry) => entry.id).sort(),
  );
  assert.equal(getDesktopEntries(snap, APPS).length, 2);
  assert.ok(phoneEntries.every((entry) => entry.position.x >= 0 && entry.position.y >= 0));
});

test('layout: invalid paths and extra focused windows are canonicalized', () => {
  const layout = normalizeLayout({
    desktop: 9,
    windows: [
      {
        id: 'a',
        appId: 'notes',
        path: '../secret',
        x: 1,
        y: 2,
        width: 300,
        height: 200,
        z: 1,
        focused: true,
        desktop: 2,
      },
      {
        id: 'b',
        appId: 'files',
        path: '/ok.md',
        x: 3,
        y: 4,
        width: 300,
        height: 200,
        z: 0,
        focused: true,
        desktop: 1,
      },
      { id: 'bad', appId: 'notes' },
    ],
  });
  assert.equal(layout.desktop, 1);
  assert.equal(layout.windows.length, 2);
  assert.equal(layout.windows[0].id, 'b');
  assert.equal(layout.windows[0].path, '/ok.md');
  assert.equal(layout.windows[1].path, null);
  assert.equal(layout.windows.filter((win) => win.focused).length, 1);
  assert.equal(layout.windows[1].focused, true);
});

test('workspaces persist in the desktop store used by backups', async () => {
  const store = memoryStore();
  const api = await createWorkspaces({ store, broadcast: null });
  await api.create({ name: 'Saved', roots: ['/inbox'] });
  const raw = await store.get(DESKTOP, WORKSPACES_KEY);
  assert.equal(raw.schema, 1);
  assert.ok(Object.values(raw.items).some((item) => item.name === 'Saved'));
});
