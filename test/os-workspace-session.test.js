import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { createWorkspaces, layoutFromLegacyWindows, PLACEHOLDER_MOVED_FILE } from '../public/os/workspaces.js';
import {
  applyKnownPathMove,
  migrateWorkspaceSession,
  normalizeSavedTab,
  planTabRestore,
  restoreTabSession,
  shouldConfirmCloseTab,
} from '../public/os/workspace-session.js';

function memoryStore() {
  return createStore(createMemoryBackend());
}

const openDocument = async ({ workspaceId, path, appId, placement }) => ({ sessionId: `${workspaceId}:${placement}:${path}`, appId, revision: 'r1' });

test('saved tabs normalize without iframe handles', () => {
  const tab = normalizeSavedTab({
    id: 'tab_1',
    workspaceId: 'ws_a',
    path: '/Research/brief.md',
    appId: 'notes',
    placement: 'split',
    pinned: true,
    view: { page: 2 },
    handle: { iframe: true },
  }, 'ws_a');
  assert.equal(tab.id, 'tab_1');
  assert.equal(tab.path, '/Research/brief.md');
  assert.equal('handle' in tab, false);
  assert.equal(tab.view.page, 2);
});

test('old workspace records migrate layout windows into tabs', () => {
  const migrated = migrateWorkspaceSession({
    id: 'ws_old',
    name: 'Legacy',
    layout: {
      windows: [
        { id: 'notes:/a.md', appId: 'notes', path: '/a.md' },
        { id: 'pdf:/a.pdf', appId: 'pdf-studio', path: '/a.pdf' },
      ],
    },
  });
  assert.equal(migrated.tabs.length, 2);
  assert.equal(migrated.tabs[0].placement, 'window');
  assert.equal(migrated.activeTabId, 'notes:/a.md');
});

test('restore two projects with distinct files and layouts', async () => {
  const store = memoryStore();
  const workspaces = await createWorkspaces({ store, broadcast: null });
  const alpha = await workspaces.create({
    name: 'Alpha',
    roots: ['/alpha'],
    tabs: [
      { id: 'a1', workspaceId: 'skip', path: '/alpha/one.md', appId: 'notes', placement: 'tab' },
      { id: 'a2', workspaceId: 'skip', path: '/alpha/two.md', appId: 'notes', placement: 'split' },
    ],
    split: { primaryId: 'a1', secondaryId: 'a2', ratio: 0.4 },
  });
  const beta = await workspaces.create({
    name: 'Beta',
    roots: ['/beta'],
    tabs: [
      { id: 'b1', workspaceId: 'skip', path: '/beta/sheet.csv', appId: 'sheets', placement: 'tab' },
    ],
  });
  await workspaces.update(alpha.id, {
    tabs: [
      { id: 'a1', workspaceId: alpha.id, path: '/alpha/one.md', appId: 'notes', placement: 'tab' },
      { id: 'a2', workspaceId: alpha.id, path: '/alpha/two.md', appId: 'notes', placement: 'split' },
    ],
    split: { primaryId: 'a1', secondaryId: 'a2', ratio: 0.4 },
    activeTabId: 'a2',
  });
  await workspaces.update(beta.id, {
    tabs: [{ id: 'b1', workspaceId: beta.id, path: '/beta/sheet.csv', appId: 'sheets', placement: 'tab' }],
    activeTabId: 'b1',
    split: null,
  });

  const restoredAlpha = await restoreTabSession(workspaces.get(alpha.id), {
    apps: ['notes', 'sheets'],
    openDocument,
  });
  const restoredBeta = await restoreTabSession(workspaces.get(beta.id), {
    apps: ['notes', 'sheets'],
    openDocument,
  });

  assert.equal(restoredAlpha.tabs.length, 2);
  assert.equal(restoredAlpha.split.secondaryId, 'a2');
  assert.equal(restoredAlpha.opened[0].session.sessionId.includes('/alpha/one.md'), true);
  assert.equal(restoredBeta.tabs.length, 1);
  assert.equal(restoredBeta.opened[0].session.appId, 'sheets');
  assert.notEqual(restoredAlpha.opened[0].session.sessionId, restoredBeta.opened[0].session.sessionId);
  assert.equal('handle' in restoredAlpha.opened[0].session, false);
});

test('missing file becomes a recoverable placeholder', () => {
  const plan = planTabRestore({
    id: 'ws_miss',
    tabs: [{ id: 't1', workspaceId: 'ws_miss', path: '/gone.md', appId: 'notes', placement: 'tab' }],
  }, {
    apps: ['notes'],
    inspect: () => ({ exists: false, mounted: true }),
  });
  assert.equal(plan.tabs[0].action, 'placeholder');
  assert.equal(plan.tabs[0].placeholder.kind, PLACEHOLDER_MOVED_FILE);
  assert.equal(plan.tabs[0].placeholder.action, 'locate-file');
});

test('known path moves follow the file into saved tabs', () => {
  const tabs = applyKnownPathMove(
    [{ id: 't', workspaceId: 'ws', path: '/old/brief.md', appId: 'notes', placement: 'tab', pinned: false, view: null }],
    '/old/brief.md',
    '/new/brief.md',
  );
  assert.equal(tabs[0].path, '/new/brief.md');
});

test('dirty tab close requires confirmation', () => {
  const tab = { id: 't', path: '/a.md' };
  assert.equal(shouldConfirmCloseTab(tab, true), true);
  assert.equal(shouldConfirmCloseTab(tab, false), false);
});

test('legacy desk windows still migrate through workspaces envelope', async () => {
  const layout = layoutFromLegacyWindows({
    notes: { appId: 'notes', path: '/keep.md', x: 10, y: 10, width: 400, height: 300, z: 0, focused: true },
  });
  const store = memoryStore();
  const workspaces = await createWorkspaces({ store, broadcast: null });
  const created = await workspaces.create({ name: 'Kept', roots: ['/keep'], layout });
  assert.ok(created.tabs.length >= 1);
  assert.equal(created.tabs[0].path, '/keep.md');
  const again = await createWorkspaces({ store, broadcast: null });
  assert.equal(again.get(created.id).tabs[0].path, '/keep.md');
});
