/*
 * Redacted audit log for dispatched actions in Phygineer Web OS.
 * Never stores raw document text, file bytes, or credentials.
 * Pure module: no DOM or IndexedDB access at import time.
 */

const REDACTED_KEYS = new Set([
  'content',
  'text',
  'body',
  'bytes',
  'data',
  'html',
  'patch',
  'diff',
  'backup',
  'token',
  'secret',
  'password',
  'authorization',
  'credential',
]);

const IMAGE_DATA_URL_RE = /^data:image\/[a-z0-9.+-]+;base64,/i;

function byteLengthOf(value) {
  if (typeof value === 'string') return value.length;
  if (value instanceof Uint8Array) return value.byteLength;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  if (value instanceof ArrayBuffer) return value.byteLength;
  return null;
}

function redactValue(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (value instanceof Uint8Array || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return `[redacted ${value.byteLength} bytes]`;
  }
  if (typeof value === 'string') {
    if (IMAGE_DATA_URL_RE.test(value)) return '[redacted image]';
    if (value.length > 80) return `${value.slice(0, 40)}…(${value.length} chars)`;
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= 2) return Array.isArray(value) ? `[${value.length} items]` : '{…}';
  if (Array.isArray(value)) {
    const sample = value.slice(0, 5).map((item) => redactValue(item, depth + 1));
    return value.length > 5 ? [...sample, `+${value.length - 5} more`] : sample;
  }
  if (typeof value === 'object') {
    const out = {};
    const keys = Object.keys(value);
    for (const key of keys.slice(0, 8)) {
      const lower = key.toLowerCase();
      if (REDACTED_KEYS.has(lower)) {
        const len = byteLengthOf(value[key]);
        out[key] = len !== null ? `[redacted ${len}]` : '[redacted]';
      } else {
        out[key] = redactValue(value[key], depth + 1);
      }
    }
    if (keys.length > 8) out['…'] = `+${keys.length - 8} keys`;
    return out;
  }
  return String(value);
}

/**
 * Summarize tool arguments with raw document content and secrets redacted.
 */
export function redactArgsForAudit(args, maxLen = 200) {
  if (args === undefined || args === null) return '—';
  if (typeof args === 'object' && !Array.isArray(args) && Object.keys(args).length === 0) {
    return '—';
  }
  try {
    const json = JSON.stringify(redactValue(args));
    return json.length <= maxLen ? json : `${json.slice(0, Math.max(0, maxLen - 1))}…`;
  } catch {
    return '[unserializable arguments]';
  }
}

function sanitizeCaller(caller) {
  if (!caller || typeof caller !== 'object') {
    return { id: null, kind: null, workspaceId: null };
  }
  return {
    id: typeof caller.id === 'string' ? caller.id : null,
    kind: typeof caller.kind === 'string' ? caller.kind : null,
    workspaceId: typeof caller.workspaceId === 'string' ? caller.workspaceId : null,
  };
}

/**
 * Create a bounded, redacted audit log for action dispatch.
 * Newest entries appear first in list().
 */
export function createAuditLog({ maxEntries = 500, now = () => Date.now() } = {}) {
  const limit = Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : 500;
  const entries = [];
  const listeners = new Set();
  let seq = 0;

  function cloneEntry(entry) {
    return {
      ...entry,
      caller: { ...entry.caller },
      targets: [...entry.targets],
    };
  }

  function list({ callerId = null, workspaceId = null, tool = null, outcome = null, limit: max = null } = {}) {
    const filtered = [];
    for (const entry of entries) {
      if (callerId && entry.caller.id !== callerId) continue;
      if (workspaceId && entry.caller.workspaceId !== workspaceId) continue;
      if (tool && entry.tool !== tool) continue;
      if (outcome && entry.outcome !== outcome) continue;
      filtered.push(cloneEntry(entry));
      if (Number.isInteger(max) && max > 0 && filtered.length >= max) break;
    }
    return filtered;
  }

  function notify() {
    const snapshot = list();
    for (const fn of [...listeners]) {
      try {
        fn(snapshot);
      } catch {
        /* Isolate listener errors. */
      }
    }
  }

  function record(raw = {}) {
    const timestamp = Number.isFinite(raw.time) ? raw.time : now();
    const targets = Array.isArray(raw.targets)
      ? raw.targets.filter((p) => typeof p === 'string')
      : [];
    const entry = {
      id: `aud-${++seq}`,
      time: timestamp,
      isoTime: new Date(timestamp).toISOString(),
      caller: sanitizeCaller(raw.caller),
      tool: typeof raw.tool === 'string' && raw.tool.trim() ? raw.tool.trim() : 'unknown',
      access: raw.access === 'read' || raw.access === 'write' ? raw.access : null,
      targets,
      argsSummary:
        typeof raw.argsSummary === 'string' ? raw.argsSummary : redactArgsForAudit(raw.args),
      outcome: typeof raw.outcome === 'string' && raw.outcome ? raw.outcome : 'ok',
      errorCode: typeof raw.errorCode === 'string' ? raw.errorCode : null,
      errorMessage:
        typeof raw.errorMessage === 'string'
          ? raw.errorMessage.slice(0, 200)
          : null,
      durationMs: Number.isFinite(raw.durationMs) ? Math.max(0, Math.round(raw.durationMs)) : null,
    };

    entries.unshift(entry);
    if (entries.length > limit) {
      entries.length = limit;
    }
    notify();
    return cloneEntry(entry);
  }

  function clear() {
    if (entries.length === 0) return 0;
    const count = entries.length;
    entries.length = 0;
    notify();
    return count;
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe() expects a listener function');
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return {
    record,
    list,
    clear,
    subscribe,
    get size() {
      return entries.length;
    },
  };
}
