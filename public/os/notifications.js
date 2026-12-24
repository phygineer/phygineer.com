/*
 * What happened on this desktop: finished exports, saved files, answers given to agents, and jobs
 * still running. Pure apart from the store passed in; notification-center.js draws it.
 */
import { DESKTOP } from './keys.js';

export const NOTIFICATIONS_KEY = 'desktop:notifications';
export const NOTIFICATIONS_MAX = 100;
/** A finished job shorter than this is not worth a message. */
export const LONG_JOB_MS = 3000;
const PER_MINUTE = 10;
const KINDS = new Set(['info', 'saved', 'error', 'agent']);

const line = (value, max) =>
  typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, max) : '';

/** Clean a notice from an app. The text is the app's, so it is kept short and plain. Null if empty. */
export function cleanNotice(raw) {
  const title = line(raw?.title, 120);
  if (!title) return null;
  return {
    title,
    body: line(raw.body, 240),
    kind: KINDS.has(raw.kind) && raw.kind !== 'agent' ? raw.kind : 'info',
    path: typeof raw.path === 'string' ? raw.path : '',
  };
}

/** Where to show a new notice. seen means its window is in front, on a tab the person is looking at. */
export function alertPlan({ seen = false, hidden = false, quiet = false, outside = false } = {}) {
  if (seen || quiet) return { toast: false, outside: false };
  return { toast: true, outside: hidden && outside };
}

function cleanSaved(raw) {
  return (Array.isArray(raw) ? raw : [])
    .filter((item) => item && typeof item.title === 'string' && Number.isFinite(item.time))
    .slice(0, NOTIFICATIONS_MAX)
    .map(({ id, time, app, title, body, kind, path, read }) => ({ id: String(id), time, app: app || null, title, body: body || '', kind, path: path || '', read: Boolean(read) }));
}

export function createNotifications({ store = null, now = () => Date.now() } = {}) {
  let items = [];
  const jobs = new Map();
  const recent = new Map(); // app -> times of its last notices
  const listeners = new Set();
  let seq = 0;

  function changed(save = true) {
    if (save) void store?.set(DESKTOP, NOTIFICATIONS_KEY, structuredClone(items)).catch?.(() => {});
    for (const fn of [...listeners]) fn();
  }

  return {
    async load() {
      const saved = cleanSaved(await store?.get(DESKTOP, NOTIFICATIONS_KEY).catch(() => null));
      items = [...items, ...saved].slice(0, NOTIFICATIONS_MAX);
      changed(false);
    },
    /** Add a notice. Returns it, or null when the app has sent too many in the last minute. */
    add({ app = null, title, body = '', kind = 'info', path = '', read = false }) {
      const time = now();
      if (app) {
        const times = (recent.get(app) ?? []).filter((t) => time - t < 60_000);
        if (times.length >= PER_MINUTE) return null;
        recent.set(app, [...times, time]);
        const job = jobs.get(app);
        if (job) job.told = true;
      }
      const item = { id: `${time.toString(36)}-${++seq}`, time, app, title, body, kind, path, read };
      items = [item, ...items].slice(0, NOTIFICATIONS_MAX);
      changed();
      return { ...item };
    },
    /** value: true while the length is unknown, 0 to 1, or null when the job has ended. */
    job(app, value) {
      const known = jobs.get(app);
      if (value === null) {
        if (!known) return null;
        jobs.delete(app);
        changed(false);
        return { app, ms: now() - known.since, told: known.told };
      }
      const at = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : true;
      if (known) known.value = at;
      else jobs.set(app, { value: at, since: now(), told: false });
      changed(false);
      return null;
    },
    list: () => items.map((item) => ({ ...item })),
    jobs: () => [...jobs].map(([app, job]) => ({ app, value: job.value, since: job.since })),
    unread: () => items.filter((item) => !item.read).length,
    readAll() {
      if (!items.some((item) => !item.read)) return;
      items = items.map((item) => ({ ...item, read: true }));
      changed();
    },
    remove(id) {
      items = items.filter((item) => item.id !== id);
      changed();
    },
    clear() {
      items = [];
      changed();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
