/*
 * Durable background jobs. They run in an open tab: there is no server and no closed-browser work.
 * Pure module: no DOM or IndexedDB access at import time.
 *
 * Record, at kv `job:<id>`:
 *   {id, type, workspaceId, params, state, progress: {done, total, label}, checkpoint, attemptId,
 *    owner, outputs, error, createdAt, updatedAt}
 *   state: queued | running | paused | done | failed | cancelled
 *
 * One owner. A tab holds the Web Lock `phygineer:job:<id>` while it runs a job. Other tabs wait for
 * that lock, so they take over as soon as the owner closes. Without Web Locks a lease in
 * `job-lease:<id>` does the same after it expires.
 *
 * Fencing. Each run gets a new attemptId, and every write by a runner is one atomic step that checks
 * it. A tab that was suspended and lost its job can therefore never move the job again.
 *
 * Identity. A job keeps its id, params and checkpoint through pause, resume, reload, takeover and
 * retry; only attemptId changes. Enqueueing with the same workspaceId, type and idempotencyKey
 * returns the job that already exists, in any state. A runner may repeat the work it did after its
 * last checkpoint, so its outputs need names that come from params or the checkpoint.
 */
import { KV } from './keys.js';
import { SKIP } from './storage.js';
import { isSecretKey } from './backup-format.js';
import { describeStorageError } from './storage-health.js';

export const JOB_PREFIX = 'job:';
export const LEASE_PREFIX = 'job-lease:';
export const JOB_STATES = Object.freeze(['queued', 'running', 'paused', 'done', 'failed', 'cancelled']);
export const JOBS_CHANNEL = 'phygineer-jobs';
const FINISHED = new Set(['done', 'failed', 'cancelled']);
const CHECKPOINT_MAX = 4 * 1024 * 1024;
const SAVE_PROGRESS_MS = 500;
const UNWIND_MS = 10_000; // How long a stopped runner may take to finish its current step.

export class JobError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'JobError';
    this.code = code;
  }
}

const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));
const jobKey = (id) => JOB_PREFIX + id;

function holdsSecret(value) {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, item]) => isSecretKey(key) || holdsSecret(item));
}

const cleanProgress = (raw, last) => {
  const number = (value, fallback) => (Number.isFinite(value) && value >= 0 ? value : fallback);
  const total = number(raw?.total, last.total);
  return { done: Math.min(number(raw?.done, last.done), total || Infinity), total, label: String(raw?.label ?? last.label).slice(0, 300) };
};

/** An error a person can read. Storage problems also say what to do next. */
export function readableError(err) {
  const problem = describeStorageError(err);
  if (problem.code !== 'unknown') return { code: problem.code, message: `${problem.title}. ${problem.message}`, steps: problem.steps };
  const known = err instanceof Error && err.message && !(err instanceof TypeError || err instanceof ReferenceError);
  return {
    code: typeof err?.code === 'string' ? err.code : 'failed',
    message: known ? err.message.slice(0, 500) : 'This job stopped because of an unexpected problem.',
    ...(known ? {} : { detail: String(err?.message ?? err).slice(0, 300) }),
    steps: Array.isArray(err?.steps) ? err.steps.map(String) : ['Try again. The job continues from its last saved step.'],
  };
}

export function createJobs({
  store,
  locks = globalThis.navigator?.locks ?? null,
  channel,
  now = () => Date.now(),
  makeId = () => crypto.randomUUID(),
  tabId = `tab_${makeId()}`,
  concurrency = 2,
  leaseMs = 15_000,
  keepFinished = 100,
  events = typeof window === 'undefined' ? null : window,
} = {}) {
  if (!store?.update) throw new TypeError('createJobs() requires a store with update()');
  const runners = new Map();
  const jobs = new Map(); // What this tab last saw. The store is the truth.
  const active = new Map(); // id -> {controller, attemptId}
  const waiting = new Map(); // id -> AbortController of the wait for its lock
  const listeners = new Set();
  let closed = false;
  let pollTimer = null;
  let bus = channel;
  if (bus === undefined) bus = typeof window !== 'undefined' && typeof BroadcastChannel === 'function' ? new BroadcastChannel(JOBS_CHANNEL) : null;

  function emit(reason, job = null) {
    for (const listener of [...listeners]) {
      try {
        listener({ reason, job: job && structuredClone(job), get jobs() { return list(); } });
      } catch {
        /* A listener must not stop a job. */
      }
    }
  }

  /** Note what the store holds now, and stop a run here that no longer owns its job. */
  function accept(job, reason) {
    jobs.set(job.id, job);
    const run = active.get(job.id);
    if (run && (job.state !== 'running' || job.attemptId !== run.attemptId)) {
      run.controller.abort(new JobError(job.state === 'running' ? 'lost' : job.state, 'The job was stopped.'));
    }
    if (job.state !== 'running') waiting.get(job.id)?.abort();
    emit(reason, job);
    return job;
  }

  async function change(id, reason, step) {
    const next = await store.update(KV, jobKey(id), (current) => {
      if (!current) return SKIP;
      const patch = step(current);
      return patch ? { ...current, ...patch, updatedAt: now() } : SKIP;
    });
    if (!next) return null;
    accept(next, reason);
    bus?.postMessage({ id, reason });
    return next;
  }

  async function refresh(id) {
    const job = await store.get(KV, jobKey(id));
    if (job) accept(job, 'changed');
    else if (jobs.delete(id)) {
      active.get(id)?.controller.abort(new JobError('removed', 'The job was removed.'));
      waiting.get(id)?.abort();
      emit('removed');
    }
  }

  async function refreshAll() {
    const found = new Map();
    await store.scan(KV, JOB_PREFIX, (key, job) => { if (job?.id && jobKey(job.id) === key) found.set(job.id, job); });
    for (const id of [...jobs.keys()]) if (!found.has(id)) await refresh(id);
    for (const job of found.values()) {
      const seen = jobs.get(job.id);
      // Keep progress that is newer here than in the store.
      if (!seen || seen.updatedAt !== job.updatedAt || seen.state !== job.state || seen.attemptId !== job.attemptId) accept(job, 'changed');
    }
  }

  const ready = refreshAll();

  /* ------------------------------- Ownership ------------------------------- */

  /** Run `work` as the only owner. Resolves to false when another tab has the job. */
  async function own(id, work) {
    if (locks) {
      return locks.request(`phygineer:${jobKey(id)}`, { ifAvailable: true }, async (lock) => {
        if (!lock) return false;
        await work();
        return true;
      });
    }
    const key = LEASE_PREFIX + id;
    const take = (current) => (current && current.tab !== tabId && current.until > now() ? SKIP : { tab: tabId, until: now() + leaseMs });
    if (!(await store.update(KV, key, take))) return false;
    const beat = setInterval(async () => {
      if (closed) return clearInterval(beat);
      const kept = await store.update(KV, key, take).catch(() => null);
      if (!kept) active.get(id)?.controller.abort(new JobError('lost', 'Another tab took over this job.'));
      return undefined;
    }, leaseMs / 3);
    try {
      await work();
    } finally {
      clearInterval(beat);
      await store.update(KV, key, (current) => (current?.tab === tabId ? undefined : SKIP)).catch(() => {});
    }
    return true;
  }

  /** Wait in line for a job that another tab runs. The lock is granted when that tab closes. */
  function standBy(id) {
    if (!locks || waiting.has(id) || active.has(id) || closed) return;
    const controller = new AbortController();
    waiting.set(id, controller);
    locks.request(`phygineer:${jobKey(id)}`, { signal: controller.signal }, async () => {
      waiting.delete(id);
      if (!closed && active.size < concurrency) await run(id);
    }).catch(() => {}).finally(() => {
      waiting.delete(id);
      void pump();
    });
  }

  async function run(id) {
    if (active.has(id) || closed) return;
    const controller = new AbortController();
    const attemptId = makeId();
    active.set(id, { controller, attemptId });
    const { signal } = controller;
    let saveTimer = null;
    try {
      const job = await change(id, 'started', (current) =>
        ((current.state === 'queued' || current.state === 'running') && runners.has(current.type)
          ? { state: 'running', owner: tabId, attemptId, error: null } : null));
      if (!job) return;

      /** Write only while this attempt still owns the job. */
      const save = async (reason, patch) => {
        const saved = await change(id, reason, (current) =>
          (current.state === 'running' && current.attemptId === attemptId ? patch(current) : null));
        if (!saved && !signal.aborted) controller.abort(new JobError('lost', 'Another tab took over this job.'));
        return saved;
      };
      let progress = job.progress;
      const saveProgress = () => {
        saveTimer = null;
        void save('progress', () => ({ progress })).catch(() => {});
      };

      const work = (async () => runners.get(job.type)({
        params: clone(job.params),
        checkpoint: clone(job.checkpoint),
        signal,
        async saveCheckpoint(value) {
          signal.throwIfAborted();
          const checkpoint = clone(value);
          if (JSON.stringify(checkpoint).length > CHECKPOINT_MAX) throw new JobError('checkpoint_too_large', 'This job tried to save too much progress at once.');
          await save('checkpoint', () => ({ checkpoint, progress }));
          signal.throwIfAborted();
        },
        report(value) {
          if (signal.aborted) return;
          progress = cleanProgress(value, progress);
          const seen = jobs.get(id);
          if (seen?.attemptId === attemptId) {
            jobs.set(id, { ...seen, progress });
            emit('progress', jobs.get(id));
          }
          saveTimer ??= setTimeout(saveProgress, SAVE_PROGRESS_MS);
        },
      }))();
      // A stopped runner gets time to finish its current step before another one may start.
      let unwind;
      const stopped = new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => { unwind = setTimeout(() => reject(signal.reason), UNWIND_MS); unwind.unref?.(); }, { once: true });
      });
      try {
        const result = await Promise.race([work, stopped]);
        clearTimeout(saveTimer);
        const outputs = clone(Array.isArray(result) ? result : result?.outputs ?? []);
        await save('done', () => ({
          state: 'done', owner: null, outputs, error: null,
          progress: { ...progress, done: progress.total || progress.done },
        }));
      } catch (err) {
        clearTimeout(saveTimer);
        if (!signal.aborted) await save('failed', () => ({ state: 'failed', owner: null, error: readableError(err), progress }));
      } finally {
        clearTimeout(unwind);
        work.catch(() => {});
      }
    } catch (err) {
      // The record could not be saved, usually because storage is full. Show it here at least.
      const seen = jobs.get(id);
      if (seen?.state === 'running') {
        jobs.set(id, { ...seen, state: 'failed', owner: null, error: readableError(err) });
        emit('failed', jobs.get(id));
      }
    } finally {
      clearTimeout(saveTimer);
      active.delete(id);
      void prune().catch(() => {});
    }
  }

  let pumping = null;
  let again = false;
  /** Start waiting jobs, oldest first, and take over ones whose owner is gone. */
  function pump() {
    again = true;
    pumping ??= (async () => {
      await ready;
      while (again && !closed) {
        again = false;
        await startOpenJobs();
      }
    })().catch(() => {}).finally(() => { pumping = null; });
    return pumping;
  }

  async function startOpenJobs() {
    const open = [...jobs.values()]
      .filter((job) => (job.state === 'queued' || job.state === 'running') && runners.has(job.type) && !active.has(job.id) && !waiting.has(job.id))
      .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    for (const { id } of open) {
      if (closed || active.size >= concurrency) return; // The next free slot looks again.
      // Wait only until the job is claimed, not until it ends.
      await new Promise((claimed) => {
        const off = subscribe(() => { if (active.has(id)) claimed(); });
        own(id, () => run(id))
          .then((mine) => { if (mine) void pump(); else standBy(id); }, () => {})
          .finally(() => { off(); claimed(); });
      });
    }
  }

  async function prune() {
    const old = [...jobs.values()].filter((job) => FINISHED.has(job.state)).sort((a, b) => b.updatedAt - a.updatedAt).slice(keepFinished);
    for (const { id } of old) await remove(id);
  }

  /* ------------------------------- Public API ------------------------------- */

  function register(type, runner) {
    if (typeof type !== 'string' || !type || typeof runner !== 'function') throw new TypeError('register(type, runner)');
    runners.set(type, runner);
    void pump();
    return () => { if (runners.get(type) === runner) runners.delete(type); };
  }

  async function enqueue({ type, workspaceId = null, params = {}, idempotencyKey } = {}) {
    if (!runners.has(type)) throw new JobError('unknown_type', `No job of the kind “${type}” is available.`);
    if (holdsSecret(params)) throw new JobError('invalid_args', 'Job settings cannot hold credentials.');
    const id = idempotencyKey === undefined
      ? makeId()
      : ['key', type, workspaceId ?? '', idempotencyKey].map((part) => encodeURIComponent(String(part))).join('.');
    const at = now();
    const job = {
      id, type, workspaceId, params: clone(params), state: 'queued', progress: { done: 0, total: 0, label: 'Waiting to start' },
      checkpoint: null, attemptId: null, owner: null, outputs: [], error: null, createdAt: at, updatedAt: at,
    };
    const created = await store.update(KV, jobKey(id), (current) => (current ? SKIP : job));
    if (!created) {
      await refresh(id);
      return structuredClone(jobs.get(id));
    }
    accept(created, 'queued');
    bus?.postMessage({ id, reason: 'queued' });
    void pump();
    return structuredClone(created);
  }

  /** Move a job to another state. A job in any other state than `from` is returned unchanged. */
  async function move(id, from, reason, patch) {
    await ready;
    const next = await change(id, reason, (current) => (from.includes(current.state) ? patch : null));
    if (!next) {
      await refresh(id);
      if (!jobs.has(id)) throw new JobError('not_found', 'That job no longer exists.');
    } else if (next.state === 'queued') void pump();
    return structuredClone(next ?? jobs.get(id));
  }
  const pause = (id) => move(id, ['queued', 'running'], 'paused', { state: 'paused', owner: null });
  const resume = (id) => move(id, ['paused'], 'queued', { state: 'queued' });
  const cancel = (id) => move(id, ['queued', 'running', 'paused'], 'cancelled', { state: 'cancelled', owner: null });
  /** Same job, same outputs: it continues from its last checkpoint under a new attemptId. */
  const retry = (id) => move(id, ['failed', 'cancelled'], 'queued', { state: 'queued', error: null });

  /** Forget a finished job. Its output files stay. */
  async function remove(id) {
    const gone = await store.update(KV, jobKey(id), (current) => (current && !FINISHED.has(current.state) ? SKIP : undefined));
    if (gone === null && !(await store.get(KV, jobKey(id)))) {
      jobs.delete(id);
      emit('removed');
      bus?.postMessage({ id, reason: 'removed' });
      return true;
    }
    return false;
  }

  function list({ workspaceId, type, state, limit } = {}) {
    const states = state === undefined ? null : [].concat(state);
    const found = [...jobs.values()]
      .filter((job) => (workspaceId === undefined || job.workspaceId === workspaceId) && (type === undefined || job.type === type) && (!states || states.includes(job.state)))
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
    return structuredClone(limit ? found.slice(0, limit) : found);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') throw new TypeError('subscribe() expects a function');
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  /** Look at the store again: after a restore, or when a suspended tab comes back. */
  async function wake() {
    if (closed) return;
    await refreshAll();
    await pump();
  }

  /** Stop here without changing any job, as if the tab had closed. Another tab can continue them. */
  function close() {
    closed = true;
    clearInterval(pollTimer);
    for (const { controller } of active.values()) controller.abort(new JobError('closed', 'The tab closed.'));
    for (const controller of waiting.values()) controller.abort();
    bus?.removeEventListener?.('message', onMessage);
    bus?.close?.();
    events?.removeEventListener?.('pageshow', onWake);
    events?.document?.removeEventListener?.('visibilitychange', onWake);
    events?.document?.removeEventListener?.('resume', onWake);
  }

  const onMessage = (event) => {
    const id = event.data?.id;
    if (typeof id === 'string') void refresh(id).then(pump).catch(() => {});
  };
  const onWake = () => { if (!events?.document?.hidden) void wake().catch(() => {}); };
  bus?.addEventListener?.('message', onMessage);
  events?.addEventListener?.('pageshow', onWake);
  events?.document?.addEventListener?.('visibilitychange', onWake);
  events?.document?.addEventListener?.('resume', onWake);
  if (!locks) {
    pollTimer = setInterval(() => void wake().catch(() => {}), leaseMs / 3);
    pollTimer.unref?.();
  }
  ready.then(() => pump(), () => {});

  return { register, enqueue, pause, resume, cancel, retry, list, subscribe, remove, wake, close, ready, tabId };
}
