/*
 * One-time migration of legacy phy-sim:<slug>:<key> localStorage entries into IndexedDB kv.
 * Leaves localStorage untouched. Pure core: accepts injected localStorageLike and store.
 */
import { APP_VALUE_MAX, SETTINGS, parseLegacyKey } from './keys.js';

export const LEGACY_MIGRATION_KEY = 'migration:legacy-localstorage';

export async function migrateLegacy({ localStorageLike, store }) {
  const flag = await store.get(SETTINGS, LEGACY_MIGRATION_KEY);
  if (flag && flag.done === true) {
    return { copied: 0, skipped: 0, alreadyDone: true };
  }

  let copied = 0;
  let skipped = 0;

  if (!localStorageLike) {
    return { copied, skipped, alreadyDone: false };
  }

  for (let i = 0; i < localStorageLike.length; i++) {
    const rawKey = localStorageLike.key(i);
    if (typeof rawKey !== 'string' || !rawKey.startsWith('phy-sim:')) continue;

    const parsed = parseLegacyKey(rawKey);
    if (!parsed) {
      skipped++;
      continue;
    }

    const value = localStorageLike.getItem(rawKey);
    if (typeof value !== 'string' || value.length > APP_VALUE_MAX) {
      skipped++;
      continue;
    }

    const existing = await store.appGet(parsed.slug, parsed.key);
    if (existing !== null) {
      skipped++;
      continue;
    }

    await store.appSet(parsed.slug, parsed.key, value);
    copied++;
  }

  await store.set(SETTINGS, LEGACY_MIGRATION_KEY, {
    done: true,
    at: new Date().toISOString(),
    copied,
  });

  return { copied, skipped, alreadyDone: false };
}
