/*
 * Browser-side action dispatcher for Phygineer Web OS.
 * Enforces caller validation, path canonicalization, per-root grants,
 * staged reauthorization, output limits, cancellation, and redacted audit logs.
 * Pure module: no DOM or IndexedDB access at import time.
 */
import { normalizePath } from './fs.js';
import { createGrants } from './grants.js';
import { createAuditLog } from './audit.js';
import { validateAgainstSchema } from './agent-tools.js';

export { createGrants } from './grants.js';
export { createAuditLog, redactArgsForAudit } from './audit.js';

// 'ui' is the person at the desktop. 'agent' is a model run on this desktop, 'mcp' an outside one.
export const CALLER_KINDS = Object.freeze(['ui', 'mcp', 'workbench', 'app', 'agent']);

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
      // For display only: nothing is decided by a name.
      ...(typeof caller.name === 'string' && caller.name ? { name: caller.name.slice(0, 80) } : {}),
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

// The names the review UI and MCP clients use for the same failures.
const FAILURE_CODES = Object.freeze({
  invalid_args: 'invalid',
  not_found: 'not-found',
  too_large: 'too-large',
  expired: 'revoked',
});

/** Translate a dispatcher error to the shared failure codes: denied, revoked, not-found, ... */
export function toFailureCode(error) {
  const code = error?.code || 'unavailable';
  if (code === 'denied' && error?.details?.revoked) return 'revoked';
  return FAILURE_CODES[code] ?? code;
}

const COMMAND_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PATH_PARAM_NAMES = new Set(['path', 'paths', 'toPath', 'fromPath']);

/**
 * Collect the file paths in a command's params: string values (or arrays of them) whose schema
 * says format: 'path', or whose name is path, paths, toPath or fromPath.
 */
export function collectCommandPaths(schema, value, name = '') {
  if (typeof value === 'string') {
    return schema?.format === 'path' || PATH_PARAM_NAMES.has(name) ? [value] : [];
  }
  if (Array.isArray(value)) return value.flatMap((item) => collectCommandPaths(schema?.items, item, name));
  if (!isPlainObject(value)) return [];
  return Object.entries(value).flatMap(([key, item]) => {
    const child = schema?.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key] : null;
    return collectCommandPaths(child, item, key);
  });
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
      details: { ...(isPlainObject(err?.details) ? err.details : {}), current: err?.current ?? null },
    };
  }
  if (rawCode === 'USER_CANCELLED' || rawCode === 'AbortError' || err?.name === 'AbortError' || rawCode === 'cancelled') {
    return {
      code: 'cancelled',
      message: err?.message || 'Action was cancelled.',
      details: isPlainObject(err?.details) ? err.details : {},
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
      details: isPlainObject(err?.details) ? err.details : {},
    };
  }
  if (rawCode === 'expired') {
    return {
      code: 'expired',
      message: err?.message || 'Grant expired.',
      details: isPlainObject(err?.details) ? err.details : {},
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
  const commands = new Map();
  const running = new Set();
  let stageSeq = 0;

  // Taking access away stops what is already running, not only the next call.
  grants.subscribe?.(() => {
    for (const entry of [...running]) {
      const auth = checkGrant(entry);
      if (auth.ok) continue;
      entry.lost = auth;
      entry.controller.abort();
    }
  });

  function checkGrant({ caller, toolDef, targets }) {
    if (targets.length === 0 && toolDef.needsGrant && caller.kind !== 'ui') {
      return grants.checkAny ? grants.checkAny({ caller, access: toolDef.access }) : { ok: true };
    }
    return grants.check({ caller, paths: targets, access: toolDef.access });
  }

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
      needsGrant = false,
      mayWrite = false,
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
      // A tool that names no path still needs a live grant when an agent calls it.
      needsGrant: Boolean(needsGrant),
      // A read-level door to something that can write, such as running an app command.
      mayWrite: Boolean(mayWrite),
    }));
  }

  /**
   * Register an app command: { id, title, params, effect: 'read' | 'write' }, params being a JSON
   * Schema. `run(params, ctx)` gets ctx.authorize(path, access) for files it finds out about later.
   * A write asked for by anyone but the user is confirmed first, then authorized again.
   */
  function registerCommand(definition, run) {
    if (!isPlainObject(definition) || !COMMAND_ID_RE.test(definition.id ?? '')) {
      throw new TypeError('registerCommand() requires a definition with an id.');
    }
    const { id, title = id, params = { type: 'object', properties: {} }, effect } = definition;
    if (effect !== 'read' && effect !== 'write') {
      throw new TypeError(`Command "${id}" effect must be "read" or "write".`);
    }
    if (!isPlainObject(params)) throw new TypeError(`Command "${id}" params must be a JSON Schema object.`);
    if (typeof run !== 'function') throw new TypeError(`Command "${id}" needs a run function.`);
    commands.set(id, Object.freeze({
      id,
      title: String(title),
      params: structuredClone(params),
      effect,
      tool: Object.freeze({
        name: `command:${id}`,
        access: effect,
        paths: (args) => collectCommandPaths(params, args),
        run,
        validate: (args) => validateAgainstSchema(params, args),
        maxOutputBytes: null,
        requiresConfirmation: effect === 'write',
        userActs: true,
        needsGrant: true,
      }),
    }));
    return () => unregisterCommand(id);
  }

  function unregisterCommand(id) {
    return commands.delete(id);
  }

  function listCommands() {
    return [...commands.values()].map(({ id, title, params, effect }) => ({
      id, title, params: structuredClone(params), effect,
    }));
  }

  function dispatchCommand({ id, params = {}, caller, signal = null } = {}) {
    return dispatch({ tool: `command:${String(id ?? '')}`, args: params, caller, signal });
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
    const auth = checkGrant({ caller, toolDef, targets });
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
      // Checking the folders took time; access may have been taken away meanwhile.
      const again = checkGrant({ caller, toolDef, targets });
      if (!again.ok) {
        return { ok: false, code: again.code, message: again.message, details: again.details || {} };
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

    const toolDef = toolName.startsWith('command:') ? commands.get(toolName.slice(8))?.tool : tools.get(toolName);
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
    const mustConfirm = toolDef.requiresConfirmation && !(toolDef.userActs && trustedCaller.kind === 'ui');
    if (mustConfirm && typeof confirm !== 'function') {
      // No way to ask means no: never treat a missing dialog as a yes.
      return fail({
        startedAt,
        caller: trustedCaller,
        toolName,
        access: toolDef.access,
        targets,
        args,
        code: 'denied',
        message: `"${toolName}" needs the user's confirmation, which is not available here.`,
      });
    }
    if (mustConfirm) {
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

    const entry = { caller: trustedCaller, toolDef, targets, controller: new AbortController(), lost: null };
    const stop = () => entry.controller.abort();
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    running.add(entry);

    let result;
    try {
      result = await runWithSignal(toolDef.run, args, {
        caller: trustedCaller,
        signal: entry.controller.signal,
        paths: targets,
        /** Check one more path against the live grant; throws when it is not allowed. */
        authorize(path, access = toolDef.access) {
          const auth = grants.check({ caller: trustedCaller, paths: [normalizePath(path)], access });
          if (!auth.ok) throw Object.assign(new Error(auth.message), { code: auth.code, details: auth.details });
        },
      });
    } catch (err) {
      const lost = entry.lost;
      const mapped = lost
        ? { code: lost.code, message: lost.message, details: { ...lost.details } }
        : mapRunError(err, entry.controller.signal);
      // The caller stops waiting at once, but a write that had started may still have landed.
      if (entry.controller.signal.aborted && (toolDef.access === 'write' || toolDef.mayWrite)) {
        mapped.message += ' It had already started, so check whether the change was made.';
        mapped.details = { ...mapped.details, uncertain: true };
      }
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
    } finally {
      running.delete(entry);
      signal?.removeEventListener('abort', stop);
    }

    // Nothing read under a grant leaves once that grant is gone or has expired.
    if (toolDef.access === 'read') {
      const still = checkGrant(entry);
      if (!still.ok) {
        return fail({
          startedAt,
          caller: trustedCaller,
          toolName,
          access: toolDef.access,
          targets,
          args,
          code: still.code,
          message: still.message,
          details: still.details,
        });
      }
    }

    if (signal?.aborted && toolDef.access === 'read') {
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
    registerCommand,
    unregisterCommand,
    listCommands,
    dispatchCommand,
    dispatch,
    stage,
    audit,
  };
}
