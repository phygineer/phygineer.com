/*
 * Browser-side action dispatcher for Phygineer Web OS.
 * Enforces caller validation, path canonicalization, per-root grants,
 * staged reauthorization, output limits, cancellation, and redacted audit logs.
 * Pure module: no DOM or IndexedDB access at import time.
 */
import { normalizePath } from './fs.js';
import { createGrants } from './grants.js';
import { createAuditLog } from './audit.js';

export { createGrants } from './grants.js';
export { createAuditLog, redactArgsForAudit } from './audit.js';

export const CALLER_KINDS = Object.freeze(['ui', 'mcp', 'workbench', 'app']);

export const DISPATCH_ERROR_CODES = Object.freeze([
  'invalid_args',
  'not_found',
  'conflict',
  'denied',
  'expired',
  'cancelled',
  'too_large',
  'unavailable',
]);

const ERROR_CODE_SET = new Set(DISPATCH_ERROR_CODES);
const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024; // 1 MiB
const textEncoder = new TextEncoder();

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateCaller(caller) {
  if (!isPlainObject(caller)) {
    return { ok: false, message: 'Caller context must be an object.' };
  }
  if (typeof caller.id !== 'string' || !caller.id.trim()) {
    return { ok: false, message: 'Caller id is required.' };
  }
  if (!CALLER_KINDS.includes(caller.kind)) {
    return { ok: false, message: `Unsupported caller kind "${String(caller.kind)}".` };
  }
  if (typeof caller.workspaceId !== 'string' || !caller.workspaceId.trim()) {
    return { ok: false, message: 'Caller workspaceId is required.' };
  }
  return {
    ok: true,
    caller: {
      id: caller.id.trim(),
      kind: caller.kind,
      workspaceId: caller.workspaceId.trim(),
    },
  };
}

function normalizeTargets(rawPaths) {
  if (!Array.isArray(rawPaths)) {
    throw new TypeError('Tool paths(args) must return an array of paths.');
  }
  const seen = new Set();
  const out = [];
  for (const raw of rawPaths) {
    const norm = normalizePath(raw);
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

function estimateOutputBytes(value) {
  if (value === undefined || value === null) return 0;
  if (typeof value === 'string') return textEncoder.encode(value).byteLength;
  if (value instanceof Uint8Array || ArrayBuffer.isView(value)) return value.byteLength;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (typeof value === 'number' || typeof value === 'boolean') return 8;
  if (Array.isArray(value)) {
    let total = 2;
    for (let i = 0; i < value.length; i++) {
      total += estimateOutputBytes(value[i]) + 1;
    }
    return total;
  }
  if (typeof value === 'object') {
    let total = 2;
    for (const [k, v] of Object.entries(value)) {
      total += textEncoder.encode(k).byteLength + 3 + estimateOutputBytes(v);
    }
    return total;
  }
  return textEncoder.encode(String(value)).byteLength;
}

function mapRunError(err, signal) {
  if (signal?.aborted) {
    return {
      code: 'cancelled',
      message: err?.message || 'Action was cancelled.',
      details: {},
    };
  }
  const rawCode = err?.code;
  if (rawCode === 'conflict') {
    return {
      code: 'conflict',
      message: err?.message || 'Write conflict: revision mismatch.',
      details: { current: err?.current ?? null },
    };
  }
  if (rawCode === 'USER_CANCELLED' || rawCode === 'AbortError' || err?.name === 'AbortError' || rawCode === 'cancelled') {
    return {
      code: 'cancelled',
      message: err?.message || 'Action was cancelled.',
      details: {},
    };
  }
  if (rawCode === 'ENOENT' || rawCode === 'not_found') {
    return {
      code: 'not_found',
      message: err?.message || 'Target not found.',
      details: {},
    };
  }
  if (rawCode === 'EINVAL' || rawCode === 'invalid_args') {
    return {
      code: 'invalid_args',
      message: err?.message || 'Invalid arguments.',
      details: {},
    };
  }
  if (rawCode === 'EACCES' || rawCode === 'denied') {
    return {
      code: 'denied',
      message: err?.message || 'Permission denied.',
      details: {},
    };
  }
  if (rawCode === 'expired') {
    return {
      code: 'expired',
      message: err?.message || 'Grant expired.',
      details: {},
    };
  }
  if (rawCode === 'EFBIG' || rawCode === 'ENOSPC' || rawCode === 'too_large') {
    return {
      code: 'too_large',
      message: err?.message || 'Payload or output exceeds limit.',
      details: {},
    };
  }
  if (ERROR_CODE_SET.has(rawCode)) {
    return {
      code: rawCode,
      message: err?.message || 'Action failed.',
      details: isPlainObject(err?.details) ? err.details : {},
    };
  }
  return {
    code: 'unavailable',
    message: err?.message || 'Action failed or resource unavailable.',
    details: {},
  };
}

function runWithSignal(fn, args, ctx) {
  const { signal } = ctx;
  if (!signal) {
    return Promise.resolve().then(() => fn(args, ctx));
  }
  if (signal.aborted) {
    const err = new Error('Action was cancelled.');
    err.code = 'cancelled';
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      const err = new Error('Action was cancelled.');
      err.code = 'cancelled';
      reject(err);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve()
      .then(() => fn(args, ctx))
      .then(
        (res) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', onAbort);
          resolve(res);
        },
        (err) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      );
  });
}

/**
 * Create an action dispatcher enforcing grants, path canonicalization,
 * staged reauthorization, output limits, and redacted audit logging.
 */
export function createDispatcher({
  grants = createGrants(),
  audit = createAuditLog(),
  now = () => Date.now(),
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  isRootAvailable = null,
  confirm = null,
} = {}) {
  const tools = new Map();
  let stageSeq = 0;

  function registerTool(name, definition) {
    if (typeof name !== 'string' || !name.trim()) {
      throw new TypeError('registerTool() requires a non-empty tool name.');
    }
    if (!isPlainObject(definition)) {
      throw new TypeError('registerTool() requires a definition object.');
    }
    const {
      access,
      paths = () => [],
      run,
      validate = null,
      maxOutputBytes: toolMaxOutputBytes = null,
      requiresConfirmation = false,
    } = definition;

    if (access !== 'read' && access !== 'write') {
      throw new TypeError(`Tool "${name}" access must be "read" or "write".`);
    }
    if (typeof paths !== 'function') {
      throw new TypeError(`Tool "${name}" paths must be a function.`);
    }
    if (typeof run !== 'function') {
      throw new TypeError(`Tool "${name}" run must be a function.`);
    }
    if (validate !== null && typeof validate !== 'function') {
      throw new TypeError(`Tool "${name}" validate must be a function when provided.`);
    }

    const toolName = name.trim();
    tools.set(toolName, Object.freeze({
      name: toolName,
      access,
      paths,
      run,
      validate,
      maxOutputBytes: Number.isInteger(toolMaxOutputBytes) && toolMaxOutputBytes > 0
        ? toolMaxOutputBytes
        : null,
      requiresConfirmation: Boolean(requiresConfirmation),
    }));
  }

  function getTool(name) {
    return tools.get(name) || null;
  }

  function listTools() {
    return [...tools.values()].map((t) => ({
      name: t.name,
      access: t.access,
      requiresConfirmation: t.requiresConfirmation,
    }));
  }

  function fail({ startedAt, caller, toolName, access, targets, args, code, message, details = {} }) {
    audit?.record?.({
      time: startedAt,
      caller,
      tool: toolName,
      access,
      targets,
      args,
      outcome: code,
      errorCode: code,
      errorMessage: message,
      durationMs: Math.max(0, now() - startedAt),
    });
    return {
      ok: false,
      error: { code, message, details },
    };
  }

  async function authorizeAndCheckMounts({ caller, toolDef, targets }) {
    const auth = grants.check({ caller, paths: targets, access: toolDef.access });
    if (!auth.ok) {
      return {
        ok: false,
        code: auth.code,
        message: auth.message,
        details: auth.details || {},
      };
    }

    if (typeof isRootAvailable === 'function') {
      for (const target of targets) {
        const available = await isRootAvailable(target, { caller, tool: toolDef.name });
        if (available === false) {
          return {
            ok: false,
            code: 'unavailable',
            message: `Root for "${target}" is currently unavailable or detached.`,
            details: { path: target },
          };
        }
      }
    }

    return { ok: true };
  }

  async function dispatch({ tool, args = {}, caller, signal = null } = {}) {
    const startedAt = now();
    const toolName = typeof tool === 'string' ? tool.trim() : '';

    const callerCheck = validateCaller(caller);
    if (!callerCheck.ok) {
      return fail({
        startedAt,
        caller,
        toolName: toolName || 'unknown',
        access: null,
        targets: [],
        args,
        code: 'denied',
        message: callerCheck.message,
      });
    }
    const trustedCaller = callerCheck.caller;

    if (signal?.aborted) {
      return fail({
        startedAt,
        caller: trustedCaller,
        toolName: toolName || 'unknown',
        access: null,
        targets: [],
        args,
        code: 'cancelled',
        message: 'Action was cancelled.',
      });
    }

    if (!toolName) {
      return fail({
        startedAt,
        caller: trustedCaller,
        toolName: 'unknown',
        access: null,
        targets: [],
        args,
        code: 'invalid_args',
        message: 'Tool name must be a non-empty string.',
      });
    }

    const toolDef = tools.get(toolName);
    if (!toolDef) {
      return fail({
        startedAt,
        caller: trustedCaller,
        toolName,
        access: null,
        targets: [],
        args,
        code: 'not_found',
        message: `Unknown tool "${toolName}".`,
        details: { tool: toolName },
      });
    }

    if (!isPlainObject(args)) {
      return fail({
        startedAt,
        caller: trustedCaller,
        toolName,
        access: toolDef.access,
        targets: [],
        args,
        code: 'invalid_args',
        message: 'Tool args must be a plain object.',
      });
    }

    if (toolDef.validate) {
      try {
        const validation = toolDef.validate(args);
        if (validation === false || (isPlainObject(validation) && validation.ok === false)) {
          return fail({
            startedAt,
            caller: trustedCaller,
            toolName,
            access: toolDef.access,
            targets: [],
            args,
            code: 'invalid_args',
            message: validation?.message || `Invalid arguments for "${toolName}".`,
            details: isPlainObject(validation?.details) ? validation.details : {},
          });
        }
      } catch (err) {
        return fail({
          startedAt,
          caller: trustedCaller,
          toolName,
          access: toolDef.access,
          targets: [],
          args,
          code: 'invalid_args',
          message: err?.message || `Invalid arguments for "${toolName}".`,
        });
      }
    }

    let targets;
    try {
      targets = normalizeTargets(toolDef.paths(args));
    } catch (err) {
      return fail({
        startedAt,
        caller: trustedCaller,
        toolName,
        access: toolDef.access,
        targets: [],
        args,
        code: 'invalid_args',
        message: err?.message || 'Invalid target path.',
      });
    }

    // Initial authorization check before any side effects or confirmation prompts.
    const initialAuth = await authorizeAndCheckMounts({
      caller: trustedCaller,
      toolDef,
      targets,
    });
    if (!initialAuth.ok) {
      return fail({
        startedAt,
        caller: trustedCaller,
        toolName,
        access: toolDef.access,
        targets,
        args,
        code: initialAuth.code,
        message: initialAuth.message,
        details: initialAuth.details,
      });
    }

    // Optional confirmation step, followed by mandatory reauthorization before side effects.
    if (toolDef.requiresConfirmation && typeof confirm === 'function') {
      const approved = await confirm({
        tool: toolName,
        args,
        caller: trustedCaller,
        targets,
        signal,
      });
      if (signal?.aborted) {
        return fail({
          startedAt,
          caller: trustedCaller,
          toolName,
          access: toolDef.access,
          targets,
          args,
          code: 'cancelled',
          message: 'Action was cancelled.',
        });
      }
      if (approved !== true) {
        return fail({
          startedAt,
          caller: trustedCaller,
          toolName,
          access: toolDef.access,
          targets,
          args,
          code: 'cancelled',
          message: `Action "${toolName}" was declined.`,
        });
      }

      const recheckAuth = await authorizeAndCheckMounts({
        caller: trustedCaller,
        toolDef,
        targets,
      });
      if (!recheckAuth.ok) {
        return fail({
          startedAt,
          caller: trustedCaller,
          toolName,
          access: toolDef.access,
          targets,
          args,
          code: recheckAuth.code,
          message: recheckAuth.message,
          details: recheckAuth.details,
        });
      }
    }

    let result;
    try {
      result = await runWithSignal(toolDef.run, args, {
        caller: trustedCaller,
        signal,
        paths: targets,
      });
    } catch (err) {
      const mapped = mapRunError(err, signal);
      return fail({
        startedAt,
        caller: trustedCaller,
        toolName,
        access: toolDef.access,
        targets,
        args,
        code: mapped.code,
        message: mapped.message,
        details: mapped.details,
      });
    }

    if (signal?.aborted) {
      return fail({
        startedAt,
        caller: trustedCaller,
        toolName,
        access: toolDef.access,
        targets,
        args,
        code: 'cancelled',
        message: 'Action was cancelled.',
      });
    }

    const limit = toolDef.maxOutputBytes ?? maxOutputBytes;
    if (Number.isFinite(limit) && limit > 0) {
      const actualBytes = estimateOutputBytes(result);
      if (actualBytes > limit) {
        return fail({
          startedAt,
          caller: trustedCaller,
          toolName,
          access: toolDef.access,
          targets,
          args,
          code: 'too_large',
          message: `Tool output (${actualBytes} bytes) exceeds limit (${limit} bytes).`,
          details: { maxOutputBytes: limit, actualBytes },
        });
      }
    }

    audit?.record?.({
      time: startedAt,
      caller: trustedCaller,
      tool: toolName,
      access: toolDef.access,
      targets,
      args,
      outcome: 'ok',
      errorCode: null,
      errorMessage: null,
      durationMs: Math.max(0, now() - startedAt),
    });

    return { ok: true, result };
  }

  /**
   * Stage an action for later execution (e.g., proposal review).
   * Preflights authorization now, and rechecks grants/expiry/mounts at apply().
   */
  async function stage({ tool, args = {}, caller } = {}) {
    const startedAt = now();
    const toolName = typeof tool === 'string' ? tool.trim() : '';
    const callerCheck = validateCaller(caller);
    if (!callerCheck.ok) {
      return {
        ok: false,
        error: { code: 'denied', message: callerCheck.message, details: {} },
      };
    }
    const trustedCaller = callerCheck.caller;
    const toolDef = tools.get(toolName);
    if (!toolDef) {
      return {
        ok: false,
        error: { code: 'not_found', message: `Unknown tool "${toolName}".`, details: { tool: toolName } },
      };
    }
    if (!isPlainObject(args)) {
      return {
        ok: false,
        error: { code: 'invalid_args', message: 'Tool args must be a plain object.', details: {} },
      };
    }
    let targets;
    try {
      targets = normalizeTargets(toolDef.paths(args));
    } catch (err) {
      return {
        ok: false,
        error: { code: 'invalid_args', message: err?.message || 'Invalid target path.', details: {} },
      };
    }

    const preflight = await authorizeAndCheckMounts({
      caller: trustedCaller,
      toolDef,
      targets,
    });
    if (!preflight.ok) {
      audit?.record?.({
        time: startedAt,
        caller: trustedCaller,
        tool: toolName,
        access: toolDef.access,
        targets,
        args,
        outcome: preflight.code,
        errorCode: preflight.code,
        errorMessage: preflight.message,
        durationMs: Math.max(0, now() - startedAt),
      });
      return {
        ok: false,
        error: {
          code: preflight.code,
          message: preflight.message,
          details: preflight.details || {},
        },
      };
    }

    const stageId = `stg-${++stageSeq}`;
    return {
      ok: true,
      staged: {
        id: stageId,
        tool: toolName,
        access: toolDef.access,
        targets,
        caller: trustedCaller,
        stagedAt: startedAt,
        apply({ signal = null } = {}) {
          // Re-runs full dispatch() including grant check, expiry, mount availability, and audit.
          return dispatch({ tool: toolName, args, caller: trustedCaller, signal });
        },
      },
    };
  }

  return {
    registerTool,
    unregisterTool: (name) => tools.delete(name),
    getTool,
    listTools,
    dispatch,
    stage,
  };
}
