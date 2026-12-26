// Serialize desktop writes across tabs. The fallback also protects shared in-memory stores.
const pending = new Map();

export function withStorageLock(name, operation) {
  if (globalThis.navigator?.locks) {
    return globalThis.navigator.locks.request('phygineer:' + name, operation);
  }
  const run = (pending.get(name) ?? Promise.resolve()).then(operation);
  const settled = run.catch(() => {});
  pending.set(name, settled);
  return run.finally(() => {
    if (pending.get(name) === settled) pending.delete(name);
  });
}

/**
 * Run the operation only if nobody holds the lock now. Resolves to `{ran: false}` when it is taken.
 * Without Web Locks this only sees locks held in this tab.
 */
export function tryStorageLock(name, operation, { locks = globalThis.navigator?.locks } = {}) {
  if (locks) {
    return locks.request('phygineer:' + name, { ifAvailable: true }, async (lock) =>
      lock ? { ran: true, value: await operation() } : { ran: false });
  }
  if (pending.has(name)) return Promise.resolve({ ran: false });
  return withStorageLock(name, async () => ({ ran: true, value: await operation() }));
}
