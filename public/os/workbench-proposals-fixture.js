/*
 * FIXTURE. A small stand-in for the reviewed-changes store in public/os/proposals.js, which is
 * built on another branch. Same functions and shapes, but no crash recovery, no content hashes and
 * no pruning. When proposals.js is present, import it instead and delete this file.
 */
import { isWithinPath, normalizePath } from './fs.js';
import { KV } from './keys.js';
import { withStorageLock } from './storage-lock.js';

const PREFIX = 'proposal:';
const UNDO = 'proposal-undo:';
const error = (code, message, extra) => Object.assign(new Error(message), { code, ...extra });
const newId = (kind) => `${kind}_${globalThis.crypto.randomUUID()}`;

function statusOf(ops) {
  const has = (status) => ops.some((op) => op.status === status);
  if (has('pending')) return 'pending';
  if (ops.every((op) => op.status === 'applied')) return 'applied';
  return has('applied') ? 'partial' : ['undone', 'conflict', 'failed'].find(has) ?? 'declined';
}

export function createProposalStore({ storage, docStore, fs, grants, workspaces }) {
  const listeners = new Set();
  const key = (id) => PREFIX + id;
  const open = ({ ops, ...rest }) => structuredClone({ ...rest, ops: ops.map(({ trashId: _trash, ...op }) => op) });
  const conflict = (path, expected, actual) =>
    error('conflict', 'The file changed after this was proposed.', { path, expected, actual });

  async function save(record, type = 'updated') {
    record.status = statusOf(record.ops);
    await storage.set(KV, key(record.id), structuredClone(record));
    for (const fn of [...listeners]) fn({ type, proposal: open(record) });
  }
  async function load(id) {
    const record = await storage.get(KV, key(id));
    if (!record) throw error('not-found', 'That proposal no longer exists.');
    return structuredClone(record);
  }
  async function all() {
    const records = await Promise.all((await storage.keys(KV, PREFIX)).map((name) => storage.get(KV, name)));
    return records.filter(Boolean).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }
  function authorize({ runId, workspaceId }, paths) {
    const roots = workspaces.get(workspaceId)?.roots ?? [];
    for (const path of paths) {
      if (!roots.some((root) => isWithinPath(path, root))) throw error('denied', `"${path}" is outside this project.`);
    }
    const auth = grants.check({ caller: { id: runId, workspaceId }, paths, access: 'write' });
    if (!auth.ok) throw error(auth.code, auth.message);
  }
  async function revisionAt(path) {
    try { return (await docStore.stat(path)).rev; } catch (err) {
      if (['not_found', 'ENOENT'].includes(err.code)) return null;
      throw err;
    }
  }
  async function expect(path, rev) {
    const actual = await revisionAt(path);
    if (actual !== rev) throw conflict(path, rev, actual);
  }

  async function apply(op) {
    await expect(op.path, op.baseRevision);
    if (op.kind === 'write') {
      const { bytes, meta } = await docStore.read(op.path);
      await storage.set(KV, UNDO + op.id, { text: new TextDecoder().decode(bytes), mime: meta.mime });
    }
    if (op.kind === 'create' || op.kind === 'write') {
      op.appliedRevision = (await docStore.write(op.path, op.content, { expectedRev: op.baseRevision })).rev;
    } else if (op.kind === 'move') {
      await expect(op.toPath, null);
      op.appliedRevision = (await fs.move(op.path, op.toPath, { overwrite: false, createParents: true })).rev;
    } else {
      op.trashId = (await fs.remove(op.path)).id;
    }
  }
  async function revert(op) {
    if (op.kind === 'create') {
      await expect(op.path, op.appliedRevision);
      await fs.remove(op.path);
    } else if (op.kind === 'write') {
      const { text, mime } = await storage.get(KV, UNDO + op.id);
      await docStore.write(op.path, text, { expectedRev: op.appliedRevision, mime });
    } else if (op.kind === 'move') {
      await expect(op.toPath, op.appliedRevision);
      await expect(op.path, null);
      await fs.move(op.toPath, op.path, { overwrite: false });
    } else {
      await expect(op.path, null);
      await fs.restoreTrash(op.trashId);
    }
  }
  const note = (err) => ({
    code: String(err.code ?? 'unavailable').replace('_', '-'), message: err.message,
    ...(err.code === 'conflict' ? { path: err.path, expected: err.expected ?? null, actual: err.actual ?? null } : {}),
  });

  return {
    async create({ runId, workspaceId, ops, summary = '', origin = null }) {
      const clean = ops.map((op) => ({
        id: newId('op'), ...op, path: normalizePath(op.path), ...(op.toPath ? { toPath: normalizePath(op.toPath) } : {}), status: 'pending',
      }));
      const proposal = { id: newId('prop'), runId, workspaceId, ops: clean, createdAt: new Date().toISOString(), summary, origin };
      authorize(proposal, clean.flatMap((op) => [op.path, op.toPath].filter(Boolean)));
      await save(proposal, 'created');
      return open(proposal);
    },
    async list({ runId = null, workspaceId = null, status = null } = {}) {
      return (await all()).filter((p) => (!runId || p.runId === runId) && (!workspaceId || p.workspaceId === workspaceId) &&
        (!status || p.status === status)).map(open);
    },
    async get(id) {
      const found = await storage.get(KV, key(id));
      return found ? open(found) : null;
    },
    approve: (id, opIds) => withStorageLock(key(id), async () => {
      const proposal = await load(id);
      for (const op of proposal.ops) {
        if (!opIds.includes(op.id) || op.status !== 'pending') continue;
        try {
          authorize(proposal, [op.path, op.toPath].filter(Boolean));
          await apply(op);
          op.status = 'applied';
        } catch (err) {
          op.status = err.code === 'conflict' ? 'conflict' : 'failed';
          op.error = note(err);
        }
        await save(proposal);
      }
      return open(proposal);
    }),
    decline: (id, opIds = null) => withStorageLock(key(id), async () => {
      const proposal = await load(id);
      for (const op of proposal.ops) if ((!opIds || opIds.includes(op.id)) && op.status === 'pending') op.status = 'declined';
      await save(proposal);
      return open(proposal);
    }),
    async undo(opId) {
      const owner = (await all()).find((p) => p.ops.some((op) => op.id === opId));
      if (!owner) throw error('not-found', 'That change no longer exists.');
      return withStorageLock(key(owner.id), async () => {
        const proposal = await load(owner.id);
        const op = proposal.ops.find((entry) => entry.id === opId);
        if (op.status !== 'applied') throw error('invalid', 'Only an applied change can be undone.');
        delete op.error;
        try {
          await revert(op);
          op.status = 'undone';
        } catch (err) {
          op.error = note(err);
        }
        await save(proposal);
        return open(proposal).ops.find((entry) => entry.id === opId);
      });
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
