import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_DIR_HANDLE_KEY,
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BackupError,
  backupToFolder,
  buildBackupFilename,
  clearBackupDirHandle,
  exportBackup,
  getBackupDirHandle,
  getLastBackupInfo,
  importBackup,
  isFolderBackupSupported,
  parseBackup,
  pickBackupFolder,
  saveBackupDirHandle,
  serializeBackup,
  shouldConfirmOverwritingImports,
  summarizeBackup,
} from '../public/os/backup.js';
import { DESKTOP, FILES, KV, SETTINGS, appKvKey } from '../public/os/keys.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { DESKTOP_STATE_KEY, USER_SETTINGS_KEY, createState, initState } from '../public/os/state.js';
import { createWallpaperController, prepareWallpaper, resolveWallpaper, WALLPAPER_KEY } from '../public/os/wallpaper.js';
import { createFs } from '../public/os/fs.js';
import { shouldConfirmUnsubscribe } from '../public/os/store.js';
import { getDockItems } from '../public/os/dock.js';
import {
  CONFIRMATION_TOGGLES,
  DEFAULT_CONFIRMATIONS,
  SETTINGS_WINDOW_ID,
  applyConfirmationToggle,
  applyThemeSetting,
  applyThemeToDocument,
  formatStorageEstimate,
  getConfirmationDefaults,
  getConfirmationSettings,
  getPersistenceStatus,
  shouldConfirmAction,
} from '../public/os/settings.js';

function createFakeDirectoryHandle(name = 'Phygineer Backups', { permission = 'granted' } = {}) {
  const writtenFiles = new Map();
  let currentPermission = permission;

  return {
    name,
    writtenFiles,
    async queryPermission() {
      return currentPermission;
    },
    async requestPermission() {
      currentPermission = 'granted';
      return currentPermission;
    },
    async getFileHandle(filename, { create = false } = {}) {
      if (!create && !writtenFiles.has(filename)) {
        throw new Error(`File not found: ${filename}`);
      }
      return {
        name: filename,
        async createWritable() {
          let buf = '';
          return {
            async write(chunk) {
              buf += String(chunk);
            },
            async close() {
              writtenFiles.set(filename, buf);
            },
          };
        },
      };
    },
  };
}

/* -------------------------------------------------------------------------- */
/*                          Confirmation toggle defaults                      */
/* -------------------------------------------------------------------------- */

test('settings: all five confirmation toggles exist and default to true', () => {
  const keys = CONFIRMATION_TOGGLES.map((t) => t.key);
  assert.deepEqual(keys, [
    'confirmPermanentDeletes',
    'confirmOverwritingImports',
    'confirmDataLeaving',
    'confirmUnsubscribe',
    'confirmInstallApps',
  ]);

  assert.deepEqual(DEFAULT_CONFIRMATIONS, {
    confirmPermanentDeletes: true,
    confirmOverwritingImports: true,
    confirmDataLeaving: true,
    confirmUnsubscribe: true,
    confirmInstallApps: true,
  });

  const defaults = getConfirmationDefaults();
  assert.deepEqual(defaults, DEFAULT_CONFIRMATIONS);
  defaults.confirmPermanentDeletes = false;
  assert.equal(DEFAULT_CONFIRMATIONS.confirmPermanentDeletes, true);

  assert.deepEqual(getConfirmationSettings(undefined), DEFAULT_CONFIRMATIONS);
  assert.deepEqual(getConfirmationSettings({}), DEFAULT_CONFIRMATIONS);
  assert.deepEqual(
    getConfirmationSettings({
      confirmPermanentDeletes: 'nope',
      confirmOverwritingImports: null,
      confirmDataLeaving: 0,
      confirmUnsubscribe: false,
    }),
    {
      confirmPermanentDeletes: true,
      confirmOverwritingImports: true,
      confirmDataLeaving: true,
      confirmUnsubscribe: false,
      confirmInstallApps: true,
    },
  );

  for (const key of keys) {
    assert.equal(shouldConfirmAction(undefined, key), true);
    assert.equal(shouldConfirmAction({}, key), true);
    assert.equal(shouldConfirmAction({ [key]: true }, key), true);
    assert.equal(shouldConfirmAction({ [key]: false }, key), false);
  }

  // Consistency with store.js and backup.js confirmation helpers.
  assert.equal(shouldConfirmUnsubscribe({}), shouldConfirmAction({}, 'confirmUnsubscribe'));
  assert.equal(
    shouldConfirmUnsubscribe({ confirmUnsubscribe: false }),
    shouldConfirmAction({ confirmUnsubscribe: false }, 'confirmUnsubscribe'),
  );
  assert.equal(
    shouldConfirmOverwritingImports({}),
    shouldConfirmAction({}, 'confirmOverwritingImports'),
  );
  assert.equal(
    shouldConfirmOverwritingImports({ confirmOverwritingImports: false }),
    shouldConfirmAction({ confirmOverwritingImports: false }, 'confirmOverwritingImports'),
  );

  const updated = applyConfirmationToggle({ theme: 'dark' }, 'confirmDataLeaving', false);
  assert.deepEqual(updated, { theme: 'dark', confirmDataLeaving: false });
  assert.throws(() => applyConfirmationToggle({}, 'unknownToggle', false), TypeError);
});

/* -------------------------------------------------------------------------- */
/*                      Theme, storage, and dock helpers                      */
/* -------------------------------------------------------------------------- */

test('settings: theme validation, applyThemeToDocument, storage status, and dock exclusion', () => {
  assert.deepEqual(applyThemeSetting({}, 'dark'), { theme: 'dark' });
  assert.deepEqual(applyThemeSetting({ foo: 1 }, 'light'), { foo: 1, theme: 'light' });
  assert.deepEqual(applyThemeSetting({ theme: 'dark' }, 'neon'), { theme: 'system' });

  const meta = {
    value: '',
    setAttribute(_name, val) {
      this.value = val;
    },
  };
  const doc = {
    documentElement: { dataset: {} },
    querySelector(sel) {
      return sel === 'meta[name="theme-color"]' ? meta : null;
    },
  };
  applyThemeToDocument('dark', doc);
  assert.equal(doc.documentElement.dataset.theme, 'dark');
  assert.equal(meta.value, '#19191b');

  applyThemeToDocument('light', doc);
  assert.equal(doc.documentElement.dataset.theme, 'light');
  assert.equal(meta.value, '#3b82f6');

  applyThemeToDocument('system', doc);
  assert.equal('theme' in doc.documentElement.dataset, false);

  assert.equal(getPersistenceStatus({ supported: false, persisted: false }).tone, 'muted');
  assert.equal(getPersistenceStatus({ supported: true, persisted: true }).title, 'Persistent');
  assert.equal(getPersistenceStatus({ supported: true, persisted: false }).tone, 'warn');

  assert.deepEqual(formatStorageEstimate({ usage: 512, quota: 1024 }), {
    supported: true,
    label: '512 B of 1.0 KB used (50%)',
    percent: 50,
  });
  assert.equal(formatStorageEstimate(null).supported, false);

  const dockItems = getDockItems(
    { subscribed: [], pinned: [] },
    [],
    [{ id: SETTINGS_WINDOW_ID, title: 'Settings', focused: true }],
  );
  assert.deepEqual(dockItems, []);
});

/* -------------------------------------------------------------------------- */
/*                         Backup export / import round trip                  */
/* -------------------------------------------------------------------------- */

test('backup: export and import round trip preserves state, settings, kv, and files', async () => {
  const fixedNow = Date.UTC(2026, 11, 19, 12, 0, 0);
  const srcStore = createStore(createMemoryBackend());
  const srcState = await initState(srcStore);
  const srcFs = createFs(srcStore, { now: () => fixedNow });

  await srcState.update((draft) => {
    draft.subscribed = ['learning-reels', 'pendulum'];
    draft.pinned = ['learning-reels'];
    draft.icons = { 'learning-reels': { x: 24, y: 32 } };
    draft.folders = { lab: { id: 'lab', name: 'Lab', apps: ['learning-reels', 'pendulum'] } };
    draft.windows = { pendulum: { x: 100, y: 80, width: 800, height: 600, snap: null, minimized: false } };
    draft.settings = {
      theme: 'dark',
      confirmPermanentDeletes: true,
      confirmOverwritingImports: true,
      confirmDataLeaving: false,
      confirmUnsubscribe: true,
    };
  });
  await srcStore.set(SETTINGS, 'intro:seen', { done: true, skipped: false });
  const localHandle = createFakeDirectoryHandle('Local Only Folder');
  await saveBackupDirHandle(srcStore, localHandle);

  await srcStore.appSet('learning-reels', 'progress', '{"reel":7}');
  await srcStore.appSet('pendulum', 'angle', '1.23');

  await srcFs.writeFile('/notes/hello.txt', 'Hello Web OS!');
  await srcFs.writeFile('/apps/pendulum/data.bin', new Uint8Array([0, 1, 2, 255]), {
    mime: 'application/octet-stream',
  });
  await srcFs.writeFile('/scratch/temp.txt', 'trashed content');
  await srcFs.remove('/scratch/temp.txt');

  assert.equal(buildBackupFilename(() => fixedNow), 'phygineer-backup-2026-12-19.json');

  const backup = await exportBackup(srcStore, { now: () => fixedNow });
  assert.equal(backup.format, BACKUP_FORMAT);
  assert.equal(backup.version, BACKUP_VERSION);
  assert.equal(backup.exportedAt, new Date(fixedNow).toISOString());
  // Local-only directory handle must never be serialized into the backup.
  assert.equal(BACKUP_DIR_HANDLE_KEY in backup.stores[SETTINGS], false);

  const summary = summarizeBackup(backup);
  assert.equal(summary.apps, 2);
  assert.equal(summary.counts.kv, 2);
  assert.ok(summary.counts.files >= 4);

  const json = serializeBackup(backup);

  // Import into a destination store that already has stale data and its own folder handle.
  const dstStore = createStore(createMemoryBackend());
  const dstState = await initState(dstStore);
  const dstHandle = createFakeDirectoryHandle('Destination Folder');
  await saveBackupDirHandle(dstStore, dstHandle);
  await dstStore.set(KV, appKvKey('old-app', 'stale'), 'should-be-removed');
  await dstStore.set(FILES, 'fs:/stale.txt', { path: '/stale.txt', name: 'stale.txt', type: 'file', content: 'old' });

  const result = await importBackup(dstStore, json, {
    state: dstState,
    confirmed: true,
  });

  assert.equal(result.imported, true);
  assert.equal(result.cancelled, false);

  // Stale entries are wiped.
  assert.equal(await dstStore.get(KV, appKvKey('old-app', 'stale')), undefined);
  assert.equal(await dstStore.get(FILES, 'fs:/stale.txt'), undefined);

  // Destination's local folder handle is preserved.
  assert.equal((await getBackupDirHandle(dstStore)).name, 'Destination Folder');

  // Everything else round-trips identically.
  assert.deepEqual(await dstStore.get(DESKTOP, DESKTOP_STATE_KEY), await srcStore.get(DESKTOP, DESKTOP_STATE_KEY));
  assert.deepEqual(await dstStore.get(SETTINGS, USER_SETTINGS_KEY), await srcStore.get(SETTINGS, USER_SETTINGS_KEY));
  assert.deepEqual(await dstStore.get(SETTINGS, 'intro:seen'), { done: true, skipped: false });
  assert.deepEqual(dstState.get(), srcState.get());
  assert.equal(await dstStore.appGet('learning-reels', 'progress'), '{"reel":7}');
  assert.equal(await dstStore.appGet('pendulum', 'angle'), '1.23');

  const dstFs = createFs(dstStore);
  const note = await dstFs.readFile('/notes/hello.txt');
  assert.equal(note.content, 'Hello Web OS!');
  const bin = await dstFs.readFile('/apps/pendulum/data.bin');
  assert.equal(bin.encoding, 'base64');
  assert.equal(bin.size, 4);
  const trash = await dstFs.listTrash();
  assert.equal(trash.length, 1);
  assert.equal(trash[0].originalPath, '/scratch/temp.txt');
});

test('backup: parseBackup rejects invalid JSON, wrong format, wrong version, and unsafe keys', () => {
  assert.throws(() => parseBackup('{not json'), (err) => err instanceof BackupError && err.code === 'INVALID_JSON');
  assert.throws(() => parseBackup('[]'), (err) => err instanceof BackupError && err.code === 'INVALID_FORMAT');
  assert.throws(
    () => parseBackup({ format: 'other', version: 1, stores: {} }),
    (err) => err instanceof BackupError && err.code === 'INVALID_FORMAT',
  );
  assert.throws(
    () => parseBackup({ format: BACKUP_FORMAT, version: 99, stores: {} }),
    (err) => err instanceof BackupError && err.code === 'UNSUPPORTED_VERSION',
  );
  assert.throws(
    () => parseBackup({ format: BACKUP_FORMAT, version: 1, stores: { unknown: {} } }),
    (err) => err instanceof BackupError && err.code === 'INVALID_FORMAT',
  );

  const sanitized = parseBackup(
    `{"format":"${BACKUP_FORMAT}","version":1,"stores":{"settings":{"__proto__":{"bad":true},"settings:user":{"theme":"light"}}}}`,
  );
  assert.equal(({}).bad, undefined);
  assert.deepEqual(sanitized.stores[SETTINGS], { 'settings:user': { theme: 'light' } });
});

/* -------------------------------------------------------------------------- */
/*                              Import confirmation                           */
/* -------------------------------------------------------------------------- */

test('backup: import asks for confirmation by default and leaves data intact when declined', async () => {
  const store = createStore(createMemoryBackend());
  const state = createState({ store });
  await state.update({ subscribed: ['keep-me'] });
  await store.appSet('keep-me', 'save', 'precious');

  const incoming = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: '2026-12-19T10:00:00.000Z',
    stores: {
      desktop: { 'desktop:state': { subscribed: ['replaced'], pinned: [], icons: {}, folders: {}, windows: {} } },
      settings: { 'settings:user': { theme: 'dark' } },
      kv: { 'kv:replaced:save': 'new-data' },
      files: {},
    },
  };

  // Without confirmFn, import refuses to overwrite.
  const noFn = await importBackup(store, incoming, { state });
  assert.equal(noFn.imported, false);
  assert.equal(noFn.cancelled, true);
  assert.equal(noFn.reason, 'confirmation-required');
  assert.equal(await store.appGet('keep-me', 'save'), 'precious');

  // With confirmFn returning false, import cancels and reports counts.
  let seenPrompt = null;
  const declined = await importBackup(store, incoming, {
    state,
    confirmFn: async (details) => {
      seenPrompt = details;
      return false;
    },
  });
  assert.equal(declined.imported, false);
  assert.equal(declined.cancelled, true);
  assert.equal(declined.reason, 'cancelled');
  assert.equal(seenPrompt.summary.apps, 1);
  assert.equal(seenPrompt.summary.counts.kv, 1);
  assert.match(seenPrompt.message, /overwrite/i);
  assert.equal(await store.appGet('keep-me', 'save'), 'precious');
  assert.deepEqual(state.get().subscribed, ['keep-me']);

  // With confirmFn returning true, import overwrites.
  const accepted = await importBackup(store, incoming, {
    state,
    confirmFn: async () => true,
  });
  assert.equal(accepted.imported, true);
  assert.equal(await store.appGet('keep-me', 'save'), null);
  assert.equal(await store.appGet('replaced', 'save'), 'new-data');
  assert.deepEqual(state.get().subscribed, ['replaced']);
});

test('backup: import skips confirmation when confirmOverwritingImports is false', async () => {
  const store = createStore(createMemoryBackend());
  const state = await initState(store);
  await state.update({ settings: { confirmOverwritingImports: false } });

  let prompted = false;
  const result = await importBackup(
    store,
    {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      stores: {
        desktop: {},
        settings: { 'settings:user': { theme: 'light', confirmOverwritingImports: false } },
        kv: { 'kv:demo:k': 'v' },
        files: {},
      },
    },
    {
      state,
      confirmFn: async () => {
        prompted = true;
        return false;
      },
    },
  );

  assert.equal(prompted, false);
  assert.equal(result.imported, true);
  assert.equal(await store.appGet('demo', 'k'), 'v');
});

/* -------------------------------------------------------------------------- */
/*                                Folder backup                               */
/* -------------------------------------------------------------------------- */

test('backup: folder backup picks folder, persists handle, writes file, and handles errors', async () => {
  assert.equal(isFolderBackupSupported({}), false);
  assert.equal(isFolderBackupSupported({ showDirectoryPicker() {} }), true);

  const store = createStore(createMemoryBackend());
  const unsupported = await pickBackupFolder({ store, win: {} });
  assert.equal(unsupported.ok, false);
  assert.equal(unsupported.supported, false);

  const cancelled = await pickBackupFolder({
    store,
    win: {
      async showDirectoryPicker() {
        const err = new Error('User cancelled');
        err.name = 'AbortError';
        throw err;
      },
    },
  });
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.cancelled, true);

  const fakeDir = createFakeDirectoryHandle('Lab Backups');
  const picked = await pickBackupFolder({
    store,
    win: {
      async showDirectoryPicker({ mode }) {
        assert.equal(mode, 'readwrite');
        return fakeDir;
      },
    },
  });
  assert.equal(picked.ok, true);
  assert.equal(picked.name, 'Lab Backups');
  assert.equal(await getBackupDirHandle(store), fakeDir);

  await store.appSet('pendulum', 'state', 'saved');
  const fixedNow = Date.UTC(2026, 11, 19, 18, 30, 0);
  const written = await backupToFolder({ store, now: () => fixedNow });
  assert.equal(written.ok, true);
  assert.equal(written.filename, 'phygineer-backup-2026-12-19.json');
  assert.equal(written.folderName, 'Lab Backups');

  const rawText = fakeDir.writtenFiles.get(written.filename);
  assert.ok(rawText);
  const parsed = parseBackup(rawText);
  assert.equal(parsed.stores[KV]['kv:pendulum:state'], 'saved');
  assert.equal(BACKUP_DIR_HANDLE_KEY in parsed.stores[SETTINGS], false);

  const lastInfo = await getLastBackupInfo(store);
  assert.equal(lastInfo.lastAt, new Date(fixedNow).toISOString());
  assert.equal(lastInfo.lastTarget, 'folder:Lab Backups');

  await clearBackupDirHandle(store);
  assert.equal(await getBackupDirHandle(store), null);
  const missing = await backupToFolder({ store });
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'no-folder');
});

test('wallpaper selection defaults safely for old or unknown settings', () => {
  assert.equal(resolveWallpaper(undefined), 'grove');
  assert.equal(resolveWallpaper('unknown'), 'grove');
  assert.equal(resolveWallpaper('aurora'), 'aurora');
  assert.equal(resolveWallpaper('grid'), 'grid');
});

test('uploaded wallpapers survive backup and reject external CSS from imports', async () => {
  const src = createStore(createMemoryBackend());
  const dst = createStore(createMemoryBackend());
  const data = 'data:image/jpeg;base64,/9j/2Q==';
  await src.set(SETTINGS, WALLPAPER_KEY, data);
  await src.set(SETTINGS, USER_SETTINGS_KEY, { wallpaper: 'custom' });
  await importBackup(dst, await exportBackup(src), { confirmed: true });
  const styles = new Map();
  const root = { dataset: {}, style: {
    setProperty: (key, value) => styles.set(key, value),
    removeProperty: (key) => styles.delete(key),
  } };
  const apply = createWallpaperController(dst, root);
  await apply((await initState(dst)).get().settings.wallpaper);
  assert.equal(root.dataset.wallpaper, 'custom');
  assert.equal(styles.get('--custom-wallpaper'), 'url("' + data + '")');
  await Promise.all([apply('custom'), apply('silk')]);
  assert.equal(root.dataset.wallpaper, 'silk');
  assert.equal(styles.size, 0);
  await dst.set(SETTINGS, WALLPAPER_KEY, 'https://example.com/image.jpg');
  await apply('custom');
  assert.equal(root.dataset.wallpaper, 'grove');
  assert.equal(styles.size, 0);
});

test('wallpaper uploads reject oversized and unsupported files before decoding', async () => {
  await assert.rejects(prepareWallpaper({ type: 'image/svg+xml' }), /JPEG/);
  await assert.rejects(prepareWallpaper({ type: 'image/png', size: 21 * 1024 * 1024 }), /20 MB/);
});
