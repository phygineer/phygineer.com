import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_KEY_RE,
  APP_VALUE_MAX,
  DB_NAME,
  DB_VERSION,
  DESKTOP,
  FILES,
  KV,
  SETTINGS,
  appKvKey,
  isValidAppKey,
  isValidSlug,
  parseLegacyKey,
} from '../public/os/keys.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { LEGACY_MIGRATION_KEY, migrateLegacy } from '../public/os/migrate.js';

function createFakeLocalStorage(initial) {
  const entries = new Map(Object.entries(initial));
  const snapshot = new Map(entries);
  return {
    get length() {
      return entries.size;
    },
    key(i) {
      const keys = [...entries.keys()];
      return i >= 0 && i < keys.length ? keys[i] : null;
    },
    getItem(k) {
      return entries.has(k) ? entries.get(k) : null;
    },
    setItem() {
      throw new Error('localStorage must not be mutated during migration');
    },
    removeItem() {
      throw new Error('localStorage must not be mutated during migration');
    },
    clear() {
      throw new Error('localStorage must not be mutated during migration');
    },
    isUnchanged() {
      if (entries.size !== snapshot.size) return false;
      for (const [k, v] of snapshot) {
        if (entries.get(k) !== v) return false;
      }
      return true;
    },
    add(k, v) {
      entries.set(k, v);
    },
  };
}

test('keys: constants match the Web OS spec and experiment.js rules', () => {
  assert.equal(DB_NAME, 'phygineer');
  assert.equal(DB_VERSION, 1);
  assert.equal(KV, 'kv');
  assert.equal(FILES, 'files');
  assert.equal(SETTINGS, 'settings');
  assert.equal(DESKTOP, 'desktop');
  assert.equal(APP_VALUE_MAX, 512 * 1024);
  assert.equal(APP_KEY_RE.source, '^[\\w.:-]{1,80}$');
  assert.equal(APP_KEY_RE.flags, '');
});

test('keys: isValidAppKey validates allowed characters, length, and types', () => {
  assert.equal(isValidAppKey('progress'), true);
  assert.equal(isValidAppKey('Progress_1.2:a-b'), true);
  assert.equal(isValidAppKey('a'.repeat(80)), true);

  assert.equal(isValidAppKey(''), false);
  assert.equal(isValidAppKey('a'.repeat(81)), false);
  assert.equal(isValidAppKey('a/b'), false);
  assert.equal(isValidAppKey('a\\b'), false);
  assert.equal(isValidAppKey('has space'), false);
  assert.equal(isValidAppKey('café'), false);
  assert.equal(isValidAppKey('日本語'), false);
  assert.equal(isValidAppKey('key\n'), false);
  assert.equal(isValidAppKey('🚀'), false);
  assert.equal(isValidAppKey(null), false);
  assert.equal(isValidAppKey(undefined), false);
  assert.equal(isValidAppKey(123), false);
  assert.equal(isValidAppKey({}), false);
});

test('keys: isValidSlug allows lowercase letters, digits, and hyphens (1-80 chars)', () => {
  assert.equal(isValidSlug('learning-reels'), true);
  assert.equal(isValidSlug('a'), true);
  assert.equal(isValidSlug('sim-123'), true);
  assert.equal(isValidSlug('a'.repeat(80)), true);

  assert.equal(isValidSlug(''), false);
  assert.equal(isValidSlug('a'.repeat(81)), false);
  assert.equal(isValidSlug('Learning-Reels'), false);
  assert.equal(isValidSlug('has_underscore'), false);
  assert.equal(isValidSlug('has:colon'), false);
  assert.equal(isValidSlug('has.dot'), false);
  assert.equal(isValidSlug('a/b'), false);
  assert.equal(isValidSlug('a\\b'), false);
  assert.equal(isValidSlug('has space'), false);
  assert.equal(isValidSlug('café'), false);
  assert.equal(isValidSlug('日本語'), false);
  assert.equal(isValidSlug('slug\n'), false);
  assert.equal(isValidSlug(null), false);
  assert.equal(isValidSlug(undefined), false);
  assert.equal(isValidSlug(42), false);
});

test('keys: appKvKey formats valid keys and throws on invalid input', () => {
  assert.equal(appKvKey('learning-reels', 'progress'), 'kv:learning-reels:progress');
  assert.equal(appKvKey('my-app', 'section:1.2_a-b'), 'kv:my-app:section:1.2_a-b');

  assert.throws(() => appKvKey('', 'progress'));
  assert.throws(() => appKvKey('Bad_Slug', 'progress'));
  assert.throws(() => appKvKey('a/b', 'progress'));
  assert.throws(() => appKvKey('a'.repeat(81), 'progress'));
  assert.throws(() => appKvKey('valid-slug', ''));
  assert.throws(() => appKvKey('valid-slug', 'bad/key'));
  assert.throws(() => appKvKey('valid-slug', 'a'.repeat(81)));
  assert.throws(() => appKvKey('valid-slug', 'café'));
  assert.throws(() => appKvKey(null, 'key'));
  assert.throws(() => appKvKey('valid-slug', undefined));
});

test('keys: parseLegacyKey parses valid phy-sim keys and rejects others', () => {
  assert.deepEqual(parseLegacyKey('phy-sim:learning-reels:progress'), {
    slug: 'learning-reels',
    key: 'progress',
  });
  assert.deepEqual(parseLegacyKey('phy-sim:learning-reels:topic:js.1'), {
    slug: 'learning-reels',
    key: 'topic:js.1',
  });

  assert.equal(parseLegacyKey('other:learning-reels:progress'), null);
  assert.equal(parseLegacyKey('phy-sim:no-key-sep'), null);
  assert.equal(parseLegacyKey('phy-sim::progress'), null);
  assert.equal(parseLegacyKey('phy-sim:learning-reels:'), null);
  assert.equal(parseLegacyKey('phy-sim:Upper:progress'), null);
  assert.equal(parseLegacyKey('phy-sim:has_underscore:progress'), null);
  assert.equal(parseLegacyKey('phy-sim:/experiments/learning-reels/sim/index.html:progress'), null);
  assert.equal(parseLegacyKey('phy-sim:learning-reels:bad/key'), null);
  assert.equal(parseLegacyKey('phy-sim:learning-reels:café'), null);
  assert.equal(parseLegacyKey(`phy-sim:learning-reels:${'k'.repeat(81)}`), null);
  assert.equal(parseLegacyKey(`phy-sim:${'s'.repeat(81)}:key`), null);
  assert.equal(parseLegacyKey(null), null);
  assert.equal(parseLegacyKey(123), null);
});

test('storage: createStore supports get, set, delete, and keys with prefix', async () => {
  const store = createStore(createMemoryBackend());

  assert.equal(await store.get(SETTINGS, 'theme'), undefined);
  await store.set(SETTINGS, 'theme', 'dark');
  await store.set(SETTINGS, 'agent:confirm-delete', true);
  await store.set(FILES, '/a.txt', 'hello');
  await store.set(FILES, '/dir/b.txt', 'world');

  assert.equal(await store.get(SETTINGS, 'theme'), 'dark');
  assert.deepEqual((await store.keys(SETTINGS)).sort(), ['agent:confirm-delete', 'theme']);
  assert.deepEqual(await store.keys(SETTINGS, 'agent:'), ['agent:confirm-delete']);
  assert.deepEqual(await store.keys(FILES, '/dir/'), ['/dir/b.txt']);

  await store.delete(SETTINGS, 'theme');
  assert.equal(await store.get(SETTINGS, 'theme'), undefined);

  await assert.rejects(() => store.get('unknown', 'k'));
  await assert.rejects(() => store.set('unknown', 'k', 'v'));
  await assert.rejects(() => store.delete('unknown', 'k'));
  await assert.rejects(() => store.keys('unknown'));
});

test('storage: appSet enforces key/slug/value rules and isolates apps', async () => {
  const store = createStore(createMemoryBackend());

  const atLimit = 'x'.repeat(APP_VALUE_MAX);
  await store.appSet('learning-reels', 'exact', atLimit);
  assert.equal((await store.appGet('learning-reels', 'exact')).length, APP_VALUE_MAX);

  // Oversize value is silently ignored.
  await store.appSet('learning-reels', 'too-big', 'x'.repeat(APP_VALUE_MAX + 1));
  assert.equal(await store.appGet('learning-reels', 'too-big'), null);

  // Overwriting a valid value with an oversize one is also ignored.
  await store.appSet('learning-reels', 'kept', 'ok');
  await store.appSet('learning-reels', 'kept', 'x'.repeat(APP_VALUE_MAX + 1));
  assert.equal(await store.appGet('learning-reels', 'kept'), 'ok');

  // Invalid keys, slugs, and non-string values are silently ignored.
  await store.appSet('learning-reels', 'bad/key', 'v');
  await store.appSet('Bad_Slug', 'key', 'v');
  await store.appSet('learning-reels', 'non-string', { a: 1 });
  assert.equal(await store.appGet('learning-reels', 'bad/key'), null);
  assert.equal(await store.appGet('Bad_Slug', 'key'), null);
  assert.equal(await store.appGet('learning-reels', 'non-string'), null);

  // Empty string is a valid stored value.
  await store.appSet('learning-reels', 'empty', '');
  assert.equal(await store.appGet('learning-reels', 'empty'), '');

  // App isolation: one app cannot read another app's keys.
  await store.appSet('app-a', 'secret', 'alpha');
  await store.appSet('app-b', 'secret', 'beta');
  assert.equal(await store.appGet('app-a', 'secret'), 'alpha');
  assert.equal(await store.appGet('app-b', 'secret'), 'beta');
  assert.equal(await store.appGet('app-a', 'app-b:secret'), null);
  assert.equal(await store.appGet('app-a', 'other'), null);
  assert.deepEqual(
    (await store.keys(KV, 'kv:app-a:')).sort(),
    ['kv:app-a:secret'],
  );
});

test('migrate: copies valid entries, skips invalid/existing, runs once, preserves localStorage', async () => {
  const store = createStore(createMemoryBackend());
  await store.appSet('learning-reels', 'existing', 'keep-me');
  await store.appSet('learning-reels', 'existing-empty', '');

  const fakeLocal = createFakeLocalStorage({
    'phy-sim:learning-reels:progress': '{"card":7}',
    'phy-sim:learning-reels:topic:js': 'done',
    'phy-sim:learning-reels:empty': '',
    'phy-sim:learning-reels:existing': 'old-value',
    'phy-sim:learning-reels:existing-empty': 'old-non-empty',
    'phy-sim:learning-reels:oversize': 'z'.repeat(APP_VALUE_MAX + 1),
    'phy-sim:Bad_Slug:progress': 'nope',
    'phy-sim:learning-reels:bad/key': 'nope',
    'phy-sim:/experiments/learning-reels/sim/index.html:progress': 'standalone',
    'unrelated-key': 'ignored',
  });

  const first = await migrateLegacy({ localStorageLike: fakeLocal, store });
  assert.deepEqual(first, { copied: 3, skipped: 6, alreadyDone: false });
  assert.equal(fakeLocal.isUnchanged(), true);

  assert.equal(await store.appGet('learning-reels', 'progress'), '{"card":7}');
  assert.equal(await store.appGet('learning-reels', 'topic:js'), 'done');
  assert.equal(await store.appGet('learning-reels', 'empty'), '');
  assert.equal(await store.appGet('learning-reels', 'existing'), 'keep-me');
  assert.equal(await store.appGet('learning-reels', 'existing-empty'), '');
  assert.equal(await store.appGet('learning-reels', 'oversize'), null);
  assert.equal(await store.appGet('Bad_Slug', 'progress'), null);
  assert.equal(await store.appGet('learning-reels', 'bad/key'), null);

  const flag = await store.get(SETTINGS, LEGACY_MIGRATION_KEY);
  assert.equal(flag.done, true);
  assert.equal(flag.copied, 3);
  assert.ok(!Number.isNaN(Date.parse(flag.at)), 'flag.at is a valid ISO timestamp');

  // Adding new legacy keys and running migration again must be a no-op.
  fakeLocal.add('phy-sim:learning-reels:later', 'should-not-copy');
  const second = await migrateLegacy({ localStorageLike: fakeLocal, store });
  assert.deepEqual(second, { copied: 0, skipped: 0, alreadyDone: true });
  assert.equal(await store.appGet('learning-reels', 'later'), null);
});

test('migrate: handles missing localStorage gracefully without marking done', async () => {
  const store = createStore(createMemoryBackend());
  const res = await migrateLegacy({ localStorageLike: null, store });
  assert.deepEqual(res, { copied: 0, skipped: 0, alreadyDone: false });
  assert.equal(await store.get(SETTINGS, LEGACY_MIGRATION_KEY), undefined);
});
