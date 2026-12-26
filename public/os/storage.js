/*
 * IndexedDB storage wrapper for Phygineer Web OS.
 * Safe to import in Node: does not touch window, navigator, or indexedDB at import time.
 */
import {
  APP_VALUE_MAX,
  DB_NAME,
  DB_VERSION,
  KV,
  STORES,
  appKvKey,
  isValidAppKey,
  isValidSlug,
} from './keys.js';

const STORE_SET = new Set(STORES);

function assertStore(store) {
  if (!STORE_SET.has(store)) {
    throw new TypeError(`Unknown store: ${String(store)}`);
  }
}

export function createMemoryBackend() {
  const stores = new Map(STORES.map((name) => [name, new Map()]));

  return {
    async get(store, key) {
      assertStore(store);
      return stores.get(store).get(key);
    },
    async set(store, key, value) {
      assertStore(store);
      stores.get(store).set(key, value);
    },
    async delete(store, key) {
      assertStore(store);
      stores.get(store).delete(key);
    },
    async keys(store, prefix) {
      assertStore(store);
      const out = [];
      for (const key of stores.get(store).keys()) {
        if (prefix === undefined || (typeof key === 'string' && key.startsWith(prefix))) {
          out.push(key);
        }
      }
      return out;
    },
  };
}

export function createStore(backend) {
  return {
    async get(store, key) {
      assertStore(store);
      return backend.get(store, key);
    },
    async set(store, key, value) {
      assertStore(store);
      return backend.set(store, key, value);
    },
    async delete(store, key) {
      assertStore(store);
      return backend.delete(store, key);
    },
    async keys(store, prefix) {
      assertStore(store);
      return backend.keys(store, prefix);
    },
    async appGet(slug, key) {
      if (!isValidSlug(slug) || !isValidAppKey(key)) return null;
      const value = await backend.get(KV, appKvKey(slug, key));
      return typeof value === 'string' ? value : null;
    },
    async appSet(slug, key, value) {
      if (!isValidSlug(slug) || !isValidAppKey(key)) return;
      if (typeof value !== 'string' || value.length > APP_VALUE_MAX) return;
      await backend.set(KV, appKvKey(slug, key), value);
    },
  };
}

function createIndexedDBBackend(db) {
  function run(store, mode, operation) {
    assertStore(store);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const objectStore = tx.objectStore(store);
      const request = operation(objectStore);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? request.error ?? new Error('IndexedDB transaction aborted'));
    });
  }

  return {
    get(store, key) {
      return run(store, 'readonly', (os) => os.get(key));
    },
    set(store, key, value) {
      return run(store, 'readwrite', (os) => os.put(value, key));
    },
    delete(store, key) {
      return run(store, 'readwrite', (os) => os.delete(key));
    },
    async keys(store, prefix) {
      const all = await run(store, 'readonly', (os) => os.getAllKeys());
      if (prefix === undefined) return all;
      return all.filter((key) => typeof key === 'string' && key.startsWith(prefix));
    },
  };
}

export function openStorage() {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is not available'));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name);
        }
      }
    };

    request.onsuccess = () => {
      resolve(createStore(createIndexedDBBackend(request.result)));
    };

    request.onerror = () => {
      reject(request.error);
    };
  });
}

let persistencePromise = null;

export function requestPersistence() {
  if (persistencePromise) return persistencePromise;

  persistencePromise = (async () => {
    try {
      const persist = typeof navigator !== 'undefined' ? navigator.storage?.persist : undefined;
      if (typeof persist !== 'function') {
        return { persisted: false, supported: false };
      }
      const persisted = Boolean(await persist.call(navigator.storage));
      return { persisted, supported: true };
    } catch {
      return { persisted: false, supported: false };
    }
  })();

  return persistencePromise;
}
