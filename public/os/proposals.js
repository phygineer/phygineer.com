/*
 * Reviewed file changes for Phygineer Web OS: proposals, approvals, crash recovery and undo.
 * Pure module: no DOM or IndexedDB access at import time.
 *
 * How a change is made safe:
 *   - An op never changes after create(). Its id contains a hash of its kind, paths, content and
 *     base revision, so approving an id approves exactly that change and nothing else.
 *   - Each write is authorized against the live grant, and the file's revision checked, right
 *     before it happens. Approving again finds the op already settled and does nothing.
 *   - The intent is saved before the write and the outcome after it, so reconcile() can look at the
 *     files after a crash and tell which writes landed.
 *
 * When only some ops succeed: ops are independent and run in order. One that conflicts or fails
 * does not stop the others and nothing is rolled back; the proposal's status becomes "partial" and
 * each applied op can be undone on its own. No two ops of a proposal may touch the same path.
 *
 * The grant checked is the one held by caller id `runId` in `workspaceId`.
 */
import { FILE_SIZE_MAX, KV } from './keys.js';
import { base64ToBytes, bytesToBase64, isWithinPath, normalizePath } from './fs.js';
import { toFailureCode } from './dispatch.js';
import { withStorageLock } from './storage-lock.js';

export const PROPOSAL_PREFIX = 'proposal:';
export const PROPOSAL_UNDO_PREFIX = 'proposal-undo:';
export const OP_KINDS = Object.freeze(['create', 'write', 'move', 'delete']);

const MAX_OPS = 100;
const MAX_OPEN_PER_RUN = 20;
const KEEP_SETTLED = 200;
const HASH_MAX_BYTES = 64 * 1024 * 1024;
const encoder = new TextEncoder();

export class ProposalError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'ProposalError';
    this.code = code;
    Object.assign(this, extra);
  }
}

const conflict = (path, expected, actual, message = 'The file changed after this was proposed.') =>
  new ProposalError('conflict', message, { path, expected, actual });

function randomHex(bytes = 8) {
  const raw = globalThis.crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(raw, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256(data) {
  if (!globalThis.crypto?.subtle) {
    throw new ProposalError('unavailable', 'Reviewed changes need a secure (https) page.');
  }
  const bytes = typeof data === 'string' ? encoder.encode(data) : data;
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function opIdFor(proposalId, seed, op) {
  const bound = [proposalId, seed, op.kind, op.path, op.toPath ?? null, op.baseRevision, op.content ?? null];
  return `op_${seed}_${(await sha256(JSON.stringify(bound))).slice(0, 32)}`;
}

const FS_CODES = { ENOENT: 'not-found', EEXIST: 'conflict', ECONFLICT: 'conflict', EINVAL: 'invalid', EISDIR: 'invalid', ENOTDIR: 'invalid', EFBIG: 'too-large', ENOSPC: 'too-large' };

function failureCode(err) {
  if (err instanceof ProposalError) return err.code;
  return FS_CODES[err?.code] ?? toFailureCode(err);
}

function toOpError(err) {
  const code = failureCode(err);
  return {
    code,
    message: String(err?.message || 'The change could not be made.').slice(0, 500),
    ...(code === 'conflict' ? { path: err.path, expected: err.expected ?? null, actual: err.actual ?? null } : {}),
  };
}

function statusOf(ops) {
  const has = (status) => ops.some((op) => op.status === status);
  if (has('pending')) return 'pending';
  if (ops.every((op) => op.status === 'applied')) return 'applied';
  if (has('applied')) return 'partial';
  if (has('undone')) return 'undone';
  if (has('conflict')) return 'conflict';
  if (has('failed')) return 'failed';
  return 'declined';
}

function publicOp({ journal: _journal, trashId: _trashId, beforeHash: _hash, ...op }) {
  return structuredClone(op);
}

function publicProposal(record) {
  return { ...structuredClone({ ...record, ops: undefined }), ops: record.ops.map(publicOp) };
}

/**
 * Create the proposal store.
 *   storage     get/set/delete/keys(storeName, ...) as in storage.js
 *   docStore    stat/read/write with revisions (doc-store.js)
 *   fs          move/remove/listTrash/restoreTrash/subscribe (fs.js or disk-fs.js)
 *   grants      the live grant store (grants.js)
 *   workspaces  { get(id) } giving a project's roots
 *   audit       optional audit log
 */
export function createProposalStore({
  storage,
  docStore,
  fs,
  grants,
  workspaces,
  audit = null,
  now = () => Date.now(),
  lock = withStorageLock,
} = {}) {
  if (!storage || !docStore || !fs || !grants || !workspaces) {
    throw new TypeError('createProposalStore() needs storage, docStore, fs, grants and workspaces.');
  }
  const listeners = new Set();
  let lastStamp = 0;
  /** Later proposals always sort after earlier ones, also within one millisecond. */
  const stamp = () => (lastStamp = Math.max(now(), lastStamp + 1));
  const cancels = new Map(); // proposal id -> reason, seen by an approval that is running

  const keyFor = (id) => PROPOSAL_PREFIX + id;
  const locked = (id, work) => lock(keyFor(id), work);

  function emit(type, record) {
    const event = { type, proposal: publicProposal(record) };
    for (const fn of [...listeners]) {
      try {
        fn(event);
      } catch {
        /* A listener must not affect a write. */
      }
    }
  }

  async function load(id) {
    const record = typeof id === 'string' ? await storage.get(KV, keyFor(id)) : null;
    if (!record) throw new ProposalError('not-found', 'That proposal no longer exists.');
    return structuredClone(record);
  }

  async function loadAll() {
    const keys = await storage.keys(KV, PROPOSAL_PREFIX);
    const records = await Promise.all(keys.map((key) => storage.get(KV, key)));
    return records.filter((r) => r && Array.isArray(r.ops)).map((r) => structuredClone(r))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  }

  async function save(record, type = 'updated') {
    record.status = statusOf(record.ops);
    await storage.set(KV, keyFor(record.id), structuredClone(record));
    emit(type, record);
  }

  /* ------------------------------ authorization ----------------------------- */

  /** Synchronous, so nothing can change between this answer and the write that follows it. */
  function authorize({ runId, workspaceId }, paths) {
    const workspace = workspaces.get(workspaceId);
    if (!workspace) throw new ProposalError('denied', 'That project no longer exists.');
    const roots = Array.isArray(workspace.roots) ? workspace.roots : [];
    for (const path of paths) {
      if (!roots.some((root) => isWithinPath(path, root))) {
        throw new ProposalError('denied', `"${path}" is outside this project.`);
      }
    }
    const auth = grants.check({ caller: { id: runId, workspaceId }, paths, access: 'write' });
    if (!auth.ok) throw new ProposalError(toFailureCode(auth), auth.message);
  }

  const pathsOf = (op) => (op.kind === 'move' ? [op.path, op.toPath] : [op.path]);

  /* ---------------------------------- files --------------------------------- */

  /** The file's revision, "folder" for a folder, or null when nothing is there. */
  async function revisionAt(path) {
    try {
      return (await docStore.stat(path)).rev;
    } catch (err) {
      const code = failureCode(err);
      if (code === 'not-found') return null;
      if (code === 'invalid') return 'folder';
      throw err;
    }
  }

  async function hashAt(path) {
    const { size } = await docStore.stat(path);
    if (size > HASH_MAX_BYTES) return `size:${size}`;
    return sha256((await docStore.read(path)).bytes);
  }

  /** Move to Trash, but only the revision named: an edit that slips in is put back. */
  async function trashRevision(path, rev) {
    const actual = await revisionAt(path);
    if (actual !== rev) throw conflict(path, rev, actual);
    let trashedRev;
    const stop = fs.subscribe?.((event) => {
      if (event.type === 'trash' && event.path === path) trashedRev = event.rev;
    });
    let item;
    try {
      item = await fs.remove(path);
    } finally {
      stop?.();
    }
    if (trashedRev !== undefined && trashedRev !== rev) {
      await fs.restoreTrash(item.id, { onConflict: 'rename' });
      throw conflict(path, rev, trashedRev);
    }
    return item.id;
  }

  /** Move a file, but only the revision named: an edit that slips in is moved back. */
  async function moveRevision(from, to, rev, hash) {
    const actual = await revisionAt(from);
    if (actual !== rev) throw conflict(from, rev, actual);
    const taken = await revisionAt(to);
    if (taken !== null) throw conflict(to, null, taken, 'Something is already at the destination.');
    const meta = await fs.move(from, to, { overwrite: false, createParents: true });
    // Browser storage keeps the revision when moving; a folder on disk gives a new one.
    if (meta.rev !== rev && (await hashAt(to)) !== hash) {
      await fs.move(to, from, { overwrite: false });
      throw conflict(from, rev, meta.rev);
    }
    return meta.rev;
  }

  /* ---------------------------------- undo copy ------------------------------ */

  async function saveUndoCopy(op, { bytes, meta }) {
    let data;
    let encoding = 'utf8';
    try {
      data = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      data = bytesToBase64(bytes);
      encoding = 'base64';
    }
    await storage.set(KV, PROPOSAL_UNDO_PREFIX + op.id, { data, encoding, mime: meta.mime });
  }

  const dropUndoCopy = (op) => storage.delete(KV, PROPOSAL_UNDO_PREFIX + op.id);

  /* ---------------------------------- apply ---------------------------------- */

  /** Check the op against the files as they are now, and note what recovery will need. */
  async function prepare(op) {
    if (op.kind === 'create') {
      const actual = await revisionAt(op.path);
      if (actual !== null) throw conflict(op.path, null, actual, 'A file already exists there.');
      return { afterHash: await sha256(op.content) };
    }
    const actual = await revisionAt(op.path);
    if (actual !== op.baseRevision) throw conflict(op.path, op.baseRevision, actual);
    if (op.kind === 'write') {
      const { size } = await docStore.stat(op.path);
      if (size > FILE_SIZE_MAX) {
        throw new ProposalError('too-large', 'This file is too large to keep an undo copy of.');
      }
      const read = await docStore.read(op.path);
      if (read.meta.rev !== op.baseRevision) throw conflict(op.path, op.baseRevision, read.meta.rev);
      await saveUndoCopy(op, read);
      return { beforeHash: await sha256(read.bytes), afterHash: await sha256(op.content) };
    }
    if (op.kind === 'move') {
      const taken = await revisionAt(op.toPath);
      if (taken !== null) throw conflict(op.toPath, null, taken, 'Something is already at the destination.');
    }
    return { beforeHash: await hashAt(op.path) };
  }

  async function perform(op, plan) {
    if (op.kind === 'create' || op.kind === 'write') {
      const meta = await docStore.write(op.path, op.content, { expectedRev: op.baseRevision });
      return { appliedRevision: meta.rev };
    }
    if (op.kind === 'move') {
      return { appliedRevision: await moveRevision(op.path, op.toPath, op.baseRevision, plan.beforeHash) };
    }
    return { appliedRevision: null, trashId: await trashRevision(op.path, op.baseRevision) };
  }

  /**
   * Work out from the files whether a write that was started has landed.
   * Returns { status: 'applied', ... }, { status: 'pending' } when it never happened, or
   * { status: 'conflict', error } when the file is neither the old nor the new version.
   */
  async function inspectApply(op) {
    const { beforeHash, afterHash, startedAt } = op.journal;
    const actual = await revisionAt(op.path);
    const isFile = actual !== null && actual !== 'folder';
    const unclear = () => ({ status: 'conflict', error: toOpError(conflict(op.path, op.baseRevision, actual)) });

    if (op.kind === 'create' || op.kind === 'write') {
      if (actual === op.baseRevision) return { status: 'pending' };
      return isFile && (await hashAt(op.path)) === afterHash
        ? { status: 'applied', appliedRevision: actual }
        : unclear();
    }
    if (op.kind === 'move') {
      const moved = await revisionAt(op.toPath);
      if (actual === op.baseRevision && moved === null) return { status: 'pending' };
      const copied = moved !== null && moved !== 'folder' && (await hashAt(op.toPath)) === beforeHash;
      if (copied && actual === null) return { status: 'applied', appliedRevision: moved };
      if (copied && actual === op.baseRevision) {
        // Stopped halfway, with the same file in both places: finish it. The original goes to Trash.
        await trashRevision(op.path, op.baseRevision);
        return { status: 'applied', appliedRevision: moved };
      }
      return unclear();
    }
    if (actual === op.baseRevision) return { status: 'pending' };
    if (actual !== null) return unclear();
    const item = (await fs.listTrash())
      .filter((entry) => entry.originalPath === op.path && entry.trashedAt >= startedAt)
      .sort((a, b) => b.trashedAt - a.trashedAt)[0];
    return item ? { status: 'applied', appliedRevision: null, trashId: item.id } : unclear();
  }

  function settle(op, { status, error = null, appliedRevision, trashId }) {
    if (status === 'applied' && op.journal?.phase === 'apply') {
      op.appliedRevision = appliedRevision;
      if (op.journal.beforeHash) op.beforeHash = op.journal.beforeHash;
      if (trashId) op.trashId = trashId;
    }
    delete op.journal;
    op.status = status;
    if (error) op.error = error;
    else delete op.error;
  }

  function record(proposal, op, action) {
    audit?.record?.({
      caller: { id: proposal.runId, kind: proposal.origin?.kind ?? 'agent', workspaceId: proposal.workspaceId },
      tool: `proposal.${action}.${op.kind}`,
      access: 'write',
      targets: pathsOf(op),
      args: { proposalId: proposal.id, opId: op.id },
      outcome: op.error ? op.error.code : 'ok',
      errorCode: op.error?.code,
      errorMessage: op.error?.message,
    });
  }

  async function applyOp(proposal, op, signal) {
    const check = () => {
      if (signal?.aborted || cancels.has(proposal.id)) {
        throw new ProposalError('cancelled', cancels.get(proposal.id) || 'Cancelled before this change was made.');
      }
      authorize(proposal, pathsOf(op));
    };
    let result;
    try {
      check();
      const plan = await prepare(op);
      op.journal = { phase: 'apply', startedAt: now(), ...plan };
      await save(proposal);
      check();
      try {
        result = { status: 'applied', ...(await perform(op, plan)) };
      } catch (err) {
        if (err instanceof ProposalError) throw err;
        const code = failureCode(err);
        if (code === 'conflict' || code === 'not-found') {
          throw conflict(op.path, op.baseRevision, await revisionAt(op.path));
        }
        // The write reported an error, but may have landed anyway: believe the files, not the error.
        const seen = await inspectApply(op);
        if (seen.status !== 'applied') throw err;
        result = seen;
      }
    } catch (err) {
      const error = toOpError(err);
      const status = { conflict: 'conflict', cancelled: 'declined' }[error.code] ?? 'failed';
      result = { status, error };
    }
    settle(op, result);
    await save(proposal);
    if (op.status !== 'applied') await dropUndoCopy(op).catch(() => {});
    record(proposal, op, 'apply');
  }

  /* ----------------------------------- undo ---------------------------------- */

  async function performUndo(op) {
    if (op.kind === 'create') {
      await trashRevision(op.path, op.appliedRevision);
    } else if (op.kind === 'write') {
      const copy = await storage.get(KV, PROPOSAL_UNDO_PREFIX + op.id);
      if (!copy) throw new ProposalError('not-found', 'The earlier version was not kept.');
      const actual = await revisionAt(op.path);
      if (actual !== op.appliedRevision) throw conflict(op.path, op.appliedRevision, actual);
      const data = copy.encoding === 'base64' ? base64ToBytes(copy.data) : copy.data;
      await docStore.write(op.path, data, { expectedRev: op.appliedRevision, mime: copy.mime });
    } else if (op.kind === 'move') {
      await moveRevision(op.toPath, op.path, op.appliedRevision, op.beforeHash);
    } else {
      const actual = await revisionAt(op.path);
      if (actual !== null) throw conflict(op.path, null, actual, 'Another file is there now.');
      if (!(await fs.listTrash()).some((item) => item.id === op.trashId)) {
        throw new ProposalError('not-found', 'The file is no longer in Trash.');
      }
      await fs.restoreTrash(op.trashId);
    }
  }

  /** After an undo that stopped: 'undone', or 'applied' (with a conflict when neither fits). */
  async function inspectUndo(op) {
    const at = op.kind === 'move' ? op.toPath : op.path;
    const actual = await revisionAt(at);
    const isPrior = async (path) => {
      const rev = await revisionAt(path);
      return rev !== null && rev !== 'folder' && (await hashAt(path)) === op.beforeHash;
    };
    const stillApplied = actual === op.appliedRevision;
    if (op.kind === 'create') {
      if (actual === null) return { status: 'undone' };
    } else if (op.kind === 'move') {
      const back = await isPrior(op.path);
      if (back && stillApplied) await trashRevision(op.toPath, op.appliedRevision); // Finish a half-done move.
      if (back && (stillApplied || actual === null)) return { status: 'undone' };
      if (!back && stillApplied && (await revisionAt(op.path)) === null) return { status: 'applied' };
      return { status: 'applied', error: toOpError(conflict(at, op.appliedRevision, actual)) };
    } else if (!stillApplied && (await isPrior(op.path))) {
      return { status: 'undone' };
    }
    if (stillApplied) return { status: 'applied' };
    return { status: 'applied', error: toOpError(conflict(at, op.appliedRevision, actual)) };
  }

  /** Settle every op whose write or undo was started but has no saved outcome. */
  async function recover(proposal) {
    const settled = [];
    for (const op of proposal.ops) {
      if (!op.journal) continue;
      const undoing = op.journal.phase === 'undo';
      const result = undoing ? await inspectUndo(op) : await inspectApply(op);
      settle(op, result);
      await save(proposal);
      if (undoing ? op.status === 'undone' : op.status !== 'applied') await dropUndoCopy(op).catch(() => {});
      record(proposal, op, 'recover');
      settled.push(op);
    }
    return settled;
  }

  /* -------------------------------- public API ------------------------------- */

  function normalizeOps(ops) {
    const invalid = (message) => new ProposalError('invalid', message);
    if (!Array.isArray(ops) || ops.length === 0) throw invalid('A proposal needs at least one change.');
    if (ops.length > MAX_OPS) throw new ProposalError('too-large', `A proposal can hold at most ${MAX_OPS} changes.`);
    let bytes = 0;
    const used = [];
    return ops.map((raw) => {
      if (!raw || !OP_KINDS.includes(raw.kind)) throw invalid(`A change must be one of: ${OP_KINDS.join(', ')}.`);
      const clean = (path) => {
        let norm;
        try {
          norm = normalizePath(path);
        } catch (err) {
          throw invalid(err.message);
        }
        if (used.some((other) => isWithinPath(norm, other) || isWithinPath(other, norm))) {
          throw invalid(`Two changes in one proposal cannot touch "${norm}".`);
        }
        used.push(norm);
        return norm;
      };
      const op = { kind: raw.kind, path: clean(raw.path) };
      if (op.kind === 'move') op.toPath = clean(raw.toPath);
      if (op.kind === 'create') {
        if (raw.baseRevision !== null && raw.baseRevision !== undefined) throw invalid('A new file has no base revision.');
        op.baseRevision = null;
      } else {
        if (typeof raw.baseRevision !== 'string' || !raw.baseRevision) {
          throw invalid(`Changing "${op.path}" needs the revision it is based on.`);
        }
        op.baseRevision = raw.baseRevision;
      }
      if (op.kind === 'create' || op.kind === 'write') {
        if (typeof raw.content !== 'string') throw invalid(`"${op.path}" needs text content.`);
        bytes += encoder.encode(raw.content).byteLength;
        if (bytes > FILE_SIZE_MAX) throw new ProposalError('too-large', 'The proposed content is too large.');
        op.content = raw.content;
      }
      return op;
    });
  }

  /** Save a proposal. Nothing is written to files until it is approved. */
  async function create({ runId, workspaceId, ops, summary = '', origin = null } = {}) {
    if (typeof runId !== 'string' || !runId || typeof workspaceId !== 'string' || !workspaceId) {
      throw new ProposalError('invalid', 'A proposal needs a run and a project.');
    }
    const clean = normalizeOps(ops);
    const id = `prop_${randomHex()}`;
    const proposal = {
      id,
      runId,
      workspaceId,
      ops: [],
      status: 'pending',
      createdAt: new Date(stamp()).toISOString(),
      ...(summary ? { summary: String(summary).slice(0, 500) } : {}),
      ...(origin ? { origin: { kind: String(origin.kind ?? 'agent'), name: String(origin.name ?? '').slice(0, 80) } } : {}),
    };
    for (const op of clean) {
      proposal.ops.push({ id: await opIdFor(id, randomHex(6), op), ...op, status: 'pending' });
    }
    await lock(`proposals:${runId}`, async () => {
      const all = await loadAll();
      if (all.filter((p) => p.runId === runId && p.status === 'pending').length >= MAX_OPEN_PER_RUN) {
        throw new ProposalError('too-large', 'Too many proposals are waiting for review.');
      }
      authorize(proposal, clean.flatMap(pathsOf));
      await save(proposal, 'created');
      await prune(all);
    });
    return publicProposal(proposal);
  }

  async function prune(all) {
    const settled = all.filter((p) => p.status !== 'pending' && !p.ops.some((op) => op.journal));
    for (const old of settled.slice(KEEP_SETTLED)) {
      await storage.delete(KV, keyFor(old.id));
      for (const op of old.ops) await dropUndoCopy(op);
      emit('removed', old);
    }
  }

  async function list({ id = null, runId = null, workspaceId = null, status = null } = {}) {
    return (await loadAll())
      .filter((p) => (!id || p.id === id) && (!runId || p.runId === runId) &&
        (!workspaceId || p.workspaceId === workspaceId) && (!status || p.status === status))
      .map(publicProposal);
  }

  /** The proposal, or null. */
  async function get(id) {
    const found = typeof id === 'string' ? await storage.get(KV, keyFor(id)) : null;
    return found ? publicProposal(found) : null;
  }

  function pick(proposal, opIds) {
    if (!Array.isArray(opIds)) throw new ProposalError('invalid', 'Name the changes to act on.');
    return [...new Set(opIds)].map((opId) => {
      const op = proposal.ops.find((entry) => entry.id === opId);
      if (!op) throw new ProposalError('invalid', 'That change is not part of this proposal.');
      return op;
    });
  }

  /**
   * Make the named changes. Resolves to the updated proposal; each op carries its own outcome.
   * Ops that are already settled are left alone, so approving twice has no second effect.
   */
  async function approve(proposalId, opIds, { signal = null } = {}) {
    return locked(proposalId, async () => {
      const proposal = await load(proposalId);
      const chosen = pick(proposal, opIds);
      // An op that was started before a crash must be settled first, never simply run again.
      const recovered = await recover(proposal);
      for (const op of chosen) {
        if (op.status !== 'pending' || recovered.includes(op)) continue;
        const seed = op.id.split('_')[1];
        if ((await opIdFor(proposal.id, seed, op)) !== op.id) {
          settle(op, { status: 'failed', error: { code: 'invalid', message: 'This change is not the one that was proposed.' } });
          await save(proposal);
          continue;
        }
        await applyOp(proposal, op, signal);
      }
      return publicProposal(proposal);
    });
  }

  /** Turn down the named changes, or every waiting one when none are named. */
  async function decline(proposalId, opIds = null) {
    return locked(proposalId, async () => {
      const proposal = await load(proposalId);
      const chosen = opIds === null ? proposal.ops : pick(proposal, opIds);
      await recover(proposal);
      let changed = false;
      for (const op of chosen) {
        if (op.status !== 'pending') continue;
        settle(op, { status: 'declined' });
        changed = true;
      }
      if (changed) await save(proposal);
      return publicProposal(proposal);
    });
  }

  /** Withdraw what has not been written yet. An approval that is running stops before its next write. */
  async function cancel(proposalId, reason = 'The run was cancelled.') {
    cancels.set(proposalId, reason);
    try {
      return await locked(proposalId, async () => {
        const proposal = await load(proposalId);
        await recover(proposal);
        const open = proposal.ops.filter((op) => op.status === 'pending');
        for (const op of open) settle(op, { status: 'declined', error: { code: 'cancelled', message: reason } });
        if (open.length) await save(proposal);
        return publicProposal(proposal);
      });
    } finally {
      cancels.delete(proposalId);
    }
  }

  async function cancelRun(runId, reason) {
    const open = await list({ runId, status: 'pending' });
    return Promise.all(open.map((p) => cancel(p.id, reason)));
  }

  /**
   * Put one applied change back. Resolves to the op: status "undone", or still "applied" with
   * `error` saying why not (a conflict when the file has been edited since).
   */
  async function undo(opId) {
    const owner = (await loadAll()).find((p) => p.ops.some((op) => op.id === opId));
    if (!owner) throw new ProposalError('not-found', 'That change no longer exists.');
    return locked(owner.id, async () => {
      const proposal = await load(owner.id);
      await recover(proposal);
      const op = proposal.ops.find((entry) => entry.id === opId);
      if (op.status === 'undone') return publicOp(op);
      if (op.status !== 'applied') throw new ProposalError('invalid', 'Only an applied change can be undone.');
      op.journal = { phase: 'undo', startedAt: now() };
      await save(proposal);
      let result = { status: 'undone' };
      try {
        await performUndo(op);
      } catch (err) {
        if (err instanceof ProposalError) {
          result = { status: 'applied', error: toOpError(err) };
        } else {
          result = await inspectUndo(op);
          if (result.status === 'applied' && !result.error) result.error = toOpError(err);
        }
      }
      settle(op, result);
      await save(proposal);
      if (op.status === 'undone') await dropUndoCopy(op).catch(() => {});
      record(proposal, op, 'undo');
      return publicOp(op);
    });
  }

  /**
   * Run once at startup. Settles writes that were interrupted by a crash or a closed tab:
   * landed ones become "applied", ones that never happened go back to "pending" for a new
   * approval, and files changed by something else become "conflict".
   */
  async function reconcile() {
    const settled = [];
    const failed = [];
    for (const { id, ops } of await loadAll()) {
      if (!ops.some((op) => op.journal)) continue;
      try {
        await locked(id, async () => {
          const proposal = await load(id);
          for (const op of await recover(proposal)) settled.push({ proposalId: id, opId: op.id, status: op.status });
        });
      } catch (err) {
        // For example a disconnected disk folder. The intent stays saved for the next try.
        failed.push({ proposalId: id, error: toOpError(err) });
      }
    }
    return { settled, failed };
  }

  /** Resolves to the proposal once none of its changes are waiting for review. */
  function waitForReview(proposalId, { signal = null } = {}) {
    return new Promise((resolve, reject) => {
      const finish = (act, value) => {
        stop();
        signal?.removeEventListener('abort', onAbort);
        act(value);
      };
      const onAbort = () => finish(reject, new ProposalError('cancelled', 'Stopped waiting for the review.'));
      const seen = (proposal) => {
        if (!proposal) finish(reject, new ProposalError('not-found', 'That proposal no longer exists.'));
        else if (proposal.status !== 'pending') finish(resolve, proposal);
      };
      const stop = subscribe(({ proposal }) => {
        if (proposal.id === proposalId) seen(proposal);
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
      else get(proposalId).then(seen, (err) => finish(reject, err));
    });
  }

  /** fn({ type: 'created' | 'updated' | 'removed', proposal }) after every saved change. */
  function subscribe(fn) {
    if (typeof fn !== 'function') throw new TypeError('subscribe() expects a function');
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return { create, list, get, approve, decline, undo, reconcile, subscribe, cancel, cancelRun, waitForReview };
}
