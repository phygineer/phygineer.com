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
