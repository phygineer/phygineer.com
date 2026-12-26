// Shared by the os-jobs and os-storage-recovery tests: tabs that can die, and storage that can fill up.
import { createMemoryBackend, createStore } from '../public/os/storage.js';

/** Web Locks for several "tabs". kill(tab) drops what a tab holds, as the browser does when it closes. */
export function createLockManager() {
  const held = new Map(); // name -> {tab, done}
  const queues = new Map();
  const next = (name) => {
    if (held.has(name)) return;
    const waiter = queues.get(name)?.shift();
    if (waiter) waiter.grant();
  };
  const forTab = (tab) => ({
    request(name, options, callback) {
      if (typeof options === 'function') [options, callback] = [{}, options];
      return new Promise((resolve, reject) => {
        const grant = () => {
          const lock = { tab };
          held.set(name, lock);
          Promise.resolve().then(() => callback({ name })).then(resolve, reject).finally(() => {
            if (held.get(name) === lock) { held.delete(name); next(name); }
          });
        };
        if (!held.has(name)) return grant();
        if (options.ifAvailable) return resolve(Promise.resolve(callback(null)));
        const waiter = { tab, grant };
        if (!queues.has(name)) queues.set(name, []);
        queues.get(name).push(waiter);
        options.signal?.addEventListener('abort', () => {
          const queue = queues.get(name);
          const at = queue.indexOf(waiter);
          if (at >= 0) { queue.splice(at, 1); reject(options.signal.reason); }
        });
        return undefined;
      });
    },
  });
  return {
    forTab,
    kill(tab) {
      for (const [name, queue] of queues) queues.set(name, queue.filter((waiter) => waiter.tab !== tab));
      for (const [name, lock] of [...held]) if (lock.tab === tab) { held.delete(name); next(name); }
    },
  };
}

/** BroadcastChannel for several tabs in one process: a message reaches every other member. */
export function createBus() {
  const members = new Set();
  return () => {
    const listeners = new Set();
    const member = {
      addEventListener: (type, fn) => listeners.add(fn),
      removeEventListener: (type, fn) => listeners.delete(fn),
      postMessage(data) {
        for (const other of members) if (other !== member) queueMicrotask(() => other.deliver(data));
      },
      deliver(data) { if (members.has(member)) for (const fn of listeners) fn({ data }); },
      close() { members.delete(member); },
    };
    members.add(member);
    return member;
  };
}

export const quotaError = () => Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });

/** A store whose writes can be made to fail like a full disk: `full.when = (storeName, key) => boolean`. */
export function createFillableStore() {
  const backend = createMemoryBackend();
  const full = { when: () => false };
  const check = (store, key) => { if (full.when(store, key)) throw quotaError(); };
  const store = createStore({
    ...backend,
    async set(name, key, value) { check(name, key); return backend.set(name, key, value); },
    async update(name, key, change) { check(name, key); return backend.update(name, key, change); },
    async batch(ops) { for (const op of ops) if (op.type !== 'delete') check(op.store, op.key); return backend.batch(ops); },
    async promote(plan) { check('*', 'promote'); return backend.promote(plan); },
  });
  return { store, full };
}

export async function until(check, what = 'the expected state', ms = 4000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

export const allRows = async (store) => {
  const rows = {};
  for (const name of ['kv', 'files', 'settings', 'desktop']) for (const key of (await store.keys(name)).sort()) rows[`${name}/${key}`] = await store.get(name, key);
  return rows;
};
