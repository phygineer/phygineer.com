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

/** Tell `update` to write nothing. Its result is then null. */
export const SKIP = Symbol('skip');

function applyChange(change, current, write) {
  const next = change(current);
  if (next === SKIP) return null;
  write(next);
  return next ?? null;
}

export function createMemoryBackend() {
  const stores = new Map(STORES.map((name) => [name, new Map()]));
  const inOrder = (store, prefix = '') =>
    [...stores.get(store).keys()].filter((key) => typeof key === 'string' && key.startsWith(prefix)).sort();

  return {
    async update(store, key, change) {
      assertStore(store);
      return applyChange(change, stores.get(store).get(key), (next) => {
        if (next === undefined) stores.get(store).delete(key);
        else stores.get(store).set(key, next);
      });
    },
    async batch(ops) {
      for (const op of ops) assertStore(op.store);
      for (const op of ops) {
        if (op.type === 'delete') stores.get(op.store).delete(op.key);
        else stores.get(op.store).set(op.key, op.value);
      }
    },
    async scan(store, prefix, visit) {
      assertStore(store);
      for (const key of inOrder(store, prefix)) visit(key, stores.get(store).get(key));
    },
    async promote({ stageStore, stagePrefix, removes = () => false, merges = [] }) {
      // Work on copies, so an error leaves the live maps untouched, like a real transaction.
      const next = new Map([...stores].map(([name, map]) => [name, new Map(map)]));
      for (const [name, map] of next) for (const key of [...map.keys()]) if (removes(name, key)) map.delete(key);
      for (const key of inOrder(stageStore, stagePrefix)) {
        const row = stores.get(stageStore).get(key);
        next.get(row.store).set(row.key, row.value);
        next.get(stageStore).delete(key);
      }
      for (const { store, key, change } of merges) {
        applyChange(change, next.get(store).get(key), (value) => {
          if (value === undefined) next.get(store).delete(key);
          else next.get(store).set(key, value);
        });
      }
      for (const [name, map] of next) stores.set(name, map);
    },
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
    /**
     * Read, change and write one key in a single step that no other tab can interrupt.
     * `change(current)` is synchronous. It returns the next value, undefined to delete the key,
     * or SKIP to leave it alone. Resolves to the written value, or null when nothing was written.
     */
    async update(store, key, change) {
      assertStore(store);
      if (backend.update) return backend.update(store, key, change);
      const next = change(await backend.get(store, key));
      if (next === SKIP) return null;
      await (next === undefined ? backend.delete(store, key) : backend.set(store, key, next));
      return next ?? null;
    },
    /** Apply `{type: 'set'|'delete', store, key, value}` operations: all of them, or none. */
    async batch(ops) {
      if (backend.batch) return backend.batch(ops);
      for (const op of ops) await (op.type === 'delete' ? backend.delete(op.store, op.key) : backend.set(op.store, op.key, op.value));
    },
    /** Visit entries by key prefix, holding one value at a time. `visit` is synchronous. */
    async scan(store, prefix, visit) {
      assertStore(store);
      if (backend.scan) return backend.scan(store, prefix, visit);
      for (const key of await backend.keys(store, prefix)) visit(key, await backend.get(store, key));
    },
    /**
     * Swap staged rows into place in one transaction: delete live keys for which `removes(store, key)`
     * is true, move each `{store, key, value}` row under `stagePrefix` to its real place, then run
     * `merges` ({store, key, change}). Closing the tab part way leaves everything as it was before.
     */
    async promote(plan) {
      if (!backend.promote) throw new Error('This storage cannot restore safely.');
      return backend.promote(plan);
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
  /** Run `work(tx)` in one transaction. An error inside it, or an aborted write, changes nothing. */
  function transact(names, mode, work, options) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(names, mode, options);
      let result;
      let failure = null;
      const guard = (fn) => (...args) => {
        try {
          return fn(...args);
        } catch (err) {
          failure ??= err;
          try {
            tx.abort();
          } catch {
            /* Already over. */
          }
          return undefined;
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure ?? tx.error ?? new Error('IndexedDB transaction aborted'));
      guard(work)(tx, (value) => { result = value; }, guard);
    });
  }

  const range = (prefix) => (prefix ? IDBKeyRange.bound(prefix, `${prefix}\uffff`) : null);

  function run(store, mode, operation) {
    assertStore(store);
    return transact(store, mode, (tx, done) => {
      const request = operation(tx.objectStore(store));
      request.onsuccess = () => done(request.result);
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
    keys(store, prefix) {
      return run(store, 'readonly', (os) => os.getAllKeys(range(prefix)));
    },
    update(store, key, change) {
      assertStore(store);
      return transact(store, 'readwrite', (tx, done, guard) => {
        const os = tx.objectStore(store);
        const request = os.get(key);
        request.onsuccess = guard(() => {
          done(applyChange(change, request.result, (next) => (next === undefined ? os.delete(key) : os.put(next, key))));
        });
      });
    },
    async batch(ops) {
      if (!ops.length) return;
      for (const op of ops) assertStore(op.store);
      await transact([...new Set(ops.map((op) => op.store))], 'readwrite', (tx) => {
        for (const op of ops) {
          const os = tx.objectStore(op.store);
          if (op.type === 'delete') os.delete(op.key);
          else os.put(op.value, op.key);
        }
      });
    },
    scan(store, prefix, visit) {
      assertStore(store);
      return transact(store, 'readonly', (tx, done, guard) => {
        const request = tx.objectStore(store).openCursor(range(prefix));
        request.onsuccess = guard(() => {
          const cursor = request.result;
          if (!cursor) return;
          visit(cursor.key, cursor.value);
          cursor.continue();
        });
      });
    },
    promote({ stageStore, stagePrefix, removes = () => false, merges = [] }) {
      return transact([...STORES], 'readwrite', (tx, done, guard) => {
        const merge = () => {
          for (const { store, key, change } of merges) {
            const os = tx.objectStore(store);
            const request = os.get(key);
            request.onsuccess = guard(() => {
              applyChange(change, request.result, (next) => (next === undefined ? os.delete(key) : os.put(next, key)));
            });
          }
        };
        const place = () => {
          const request = tx.objectStore(stageStore).openCursor(range(stagePrefix));
          request.onsuccess = guard(() => {
            const cursor = request.result;
            if (!cursor) return merge();
            const row = cursor.value;
            tx.objectStore(row.store).put(row.value, row.key);
            cursor.delete();
            cursor.continue();
            return undefined;
          });
        };
        let left = STORES.length;
        for (const name of STORES) {
          const os = tx.objectStore(name);
          const request = os.getAllKeys();
          request.onsuccess = guard(() => {
            for (const key of request.result) if (removes(name, key)) os.delete(key);
            left -= 1;
            if (!left) place();
          });
        }
      }, { durability: 'strict' }); // On disk before the restore is reported as done.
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
      // Let a newer release upgrade the database instead of blocking it from this tab.
      request.result.onversionchange = () => request.result.close();
      resolve(createStore(createIndexedDBBackend(request.result)));
    };

    request.onblocked = () => reject(new Error('Close other Phygineer tabs, then reload.'));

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
