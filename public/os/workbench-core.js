/*
 * Pure core logic for the Phygineer Agent Workbench (A08).
 * Safe to import in Node tests: zero DOM or IndexedDB access at import time.
 */
import { KV } from './keys.js';

export const WORKBENCH_STORAGE_PREFIX = 'workbench:state:';
export const MAX_HISTORY_ITEMS = 50;
export const MAX_TOOL_RESULT_CHARS = 12_000;
const MAX_TURNS = 12;

export const WORKBENCH_TOOLS = Object.freeze([
  Object.freeze({
    name: 'workspace.list_files',
    description: 'List files in the active workspace.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        cursor: { type: 'string' },
        limit: { type: 'number' },
      },
    },
  }),
  Object.freeze({
    name: 'workspace.read_file',
    description: 'Read a text file range and its current revision.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        start: { type: 'number' },
        end: { type: 'number' },
      },
      required: ['path'],
    },
  }),
  Object.freeze({
    name: 'workspace.read_pdf',
    description: 'Read an allowed PDF page range and its current revision.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        fromPage: { type: 'number' },
        toPage: { type: 'number' },
      },
      required: ['path'],
    },
  }),
  Object.freeze({
    name: 'workspace.write_file',
    description: 'Propose creating or updating a workspace file (staged for user approval).',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
        expectedRev: { type: ['string', 'null'] },
        summary: { type: 'string' },
      },
      required: ['path', 'content'],
    },
  }),
]);

const READ_ONLY_TOOL_NAMES = new Set([
  'workspace.list_files',
  'workspace.read_file',
  'workspace.read_pdf',
]);

export function createId(prefix = 'id') {
  let raw;
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    raw = globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  } else {
    raw = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
  return `${prefix}_${raw}`;
}

export function normalizeWorkspaceId(workspace) {
  if (typeof workspace === 'string' && workspace.trim()) return workspace.trim();
  if (workspace && typeof workspace.id === 'string' && workspace.id.trim()) {
    return workspace.id.trim();
  }
  return 'default';
}

/* -------------------------------------------------------------------------- */
/*                              Storage adapter                               */
/* -------------------------------------------------------------------------- */

function isStoreApi(storage) {
  return Boolean(
    storage &&
    typeof storage.get === 'function' &&
    typeof storage.set === 'function' &&
    (typeof storage.appGet === 'function' || storage.get.length >= 2),
  );
}

export function createStorageAdapter(storage) {
  const memoryFallback = new Map();
  const keyFor = (workspaceId) => `${WORKBENCH_STORAGE_PREFIX}${workspaceId}`;

  return {
    async load(workspaceId) {
      const key = keyFor(workspaceId);
      let raw = null;
      if (isStoreApi(storage)) {
        raw = await storage.get(KV, key);
      } else if (storage && typeof storage.get === 'function') {
        raw = await storage.get(key);
      } else {
        raw = memoryFallback.get(key) ?? null;
      }
      return sanitizePersistedState(raw, workspaceId);
    },

    async save(workspaceId, state) {
      const key = keyFor(workspaceId);
      const clean = sanitizePersistedState(state, workspaceId);
      if (isStoreApi(storage)) {
        await storage.set(KV, key, clean);
      } else if (storage && typeof storage.set === 'function') {
        await storage.set(key, clean);
      } else {
        memoryFallback.set(key, clean);
      }
      return clean;
    },
  };
}

export function sanitizePersistedState(raw, workspaceId = 'default') {
  if (!raw || typeof raw !== 'object') {
    return { workspaceId, runs: [], proposals: {} };
  }
  const runs = Array.isArray(raw.runs)
    ? raw.runs.slice(0, MAX_HISTORY_ITEMS).map(clonePlain)
    : [];
  const proposals = {};
  if (raw.proposals && typeof raw.proposals === 'object') {
    for (const [id, prop] of Object.entries(raw.proposals)) {
      if (prop && typeof prop === 'object' && typeof prop.id === 'string') {
        proposals[id] = clonePlain(prop);
      }
    }
  }
  return {
    workspaceId: typeof raw.workspaceId === 'string' ? raw.workspaceId : workspaceId,
    runs,
    proposals,
  };
}

function clonePlain(value) {
  return JSON.parse(JSON.stringify(value));
}

/* -------------------------------------------------------------------------- */
/*                                 Line Diff                                  */
/* -------------------------------------------------------------------------- */

/**
 * Compute a line-by-line diff between baseText and nextText.
 * Bounded for large files to keep UI responsive.
 */
export function computeLineDiff(baseText, nextText) {
  const a = baseText == null ? [] : String(baseText).split(/\r?\n/);
  const b = nextText == null ? [] : String(nextText).split(/\r?\n/);

  if (baseText == null) {
    return b.map((text, idx) => ({ type: 'add', text, newLine: idx + 1 }));
  }

  // Guard against O(N*M) blowup on huge files
  if (a.length * b.length > 160_000) {
    return [
      ...a.map((text, idx) => ({ type: 'remove', text, oldLine: idx + 1 })),
      ...b.map((text, idx) => ({ type: 'add', text, newLine: idx + 1 })),
    ];
  }

  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const out = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: 'context', text: a[i], oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'remove', text: a[i], oldLine: i + 1 });
      i++;
    } else {
      out.push({ type: 'add', text: b[j], newLine: j + 1 });
      j++;
    }
  }
  while (i < m) {
    out.push({ type: 'remove', text: a[i], oldLine: i + 1 });
    i++;
  }
  while (j < n) {
    out.push({ type: 'add', text: b[j], newLine: j + 1 });
    j++;
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*                              Tool Result Helper                            */
/* -------------------------------------------------------------------------- */

function boundToolResult(res) {
  if (!res || typeof res !== 'object') return { ok: false, error: { code: 'error', message: 'Empty tool response' } };
  if (!res.ok) return { ok: false, error: res.error || { code: 'error', message: 'Tool failed' } };
  const result = { ...(res.result || {}) };
  if (typeof result.text === 'string' && result.text.length > MAX_TOOL_RESULT_CHARS) {
    result.text = result.text.slice(0, MAX_TOOL_RESULT_CHARS);
    result.truncated = true;
  }
  return { ok: true, result };
}

function summarizeToolCall(name, args, res) {
  const target = args?.path ? ` ${args.path}` : '';
  if (!res.ok) {
    return `${name}${target} -> failed (${res.error?.code || 'error'}): ${res.error?.message || ''}`.trim();
  }
  if (name === 'workspace.read_pdf') {
    const pages = Array.isArray(res.result?.pages) ? res.result.pages.join(',') : (res.result?.pages ?? '?');
    return `${name}${target} -> pages ${pages} (rev ${res.result?.rev ?? 'none'})`;
  }
  if (name === 'workspace.read_file') {
    const len = typeof res.result?.text === 'string' ? res.result.text.length : 0;
    return `${name}${target} -> ${len} chars (rev ${res.result?.rev ?? 'none'})`;
  }
  if (name === 'workspace.list_files') {
    const count = Array.isArray(res.result?.files) ? res.result.files.length : 0;
    return `${name}${target} -> ${count} files`;
  }
  return `${name}${target} -> ok`;
}

/* -------------------------------------------------------------------------- */
/*                               Run Execution                                */
/* -------------------------------------------------------------------------- */

function isAbortError(err) {
  return err?.name === 'AbortError' || err?.code === 'cancelled';
}

export async function runWorkbenchTask({
  task,
  contextPaths = [],
  dispatcher,
  provider,
  workspace,
  state,
  storageAdapter,
  signal,
  onUpdate,
}) {
  const workspaceId = normalizeWorkspaceId(workspace);
  const runId = createId('run');
  const caller = { id: runId, kind: 'workbench', workspaceId };

  const run = {
    id: runId,
    workspaceId,
    task: String(task || '').trim(),
    contextPaths: Array.isArray(contextPaths) ? [...contextPaths] : [],
    status: 'running',
    createdAt: new Date().toISOString(),
    finishedAt: null,
    text: '',
    activities: [],
    proposalId: null,
    error: null,
  };

  state.runs.unshift(run);
  if (state.runs.length > MAX_HISTORY_ITEMS) {
    state.runs.length = MAX_HISTORY_ITEMS;
  }
  onUpdate?.();

  const messages = [
    {
      role: 'user',
      content: run.task,
      contextPaths: run.contextPaths,
    },
  ];

  const knownRevs = new Map();
  const knownContents = new Map();
  const stagedOperations = [];

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      if (signal?.aborted) {
        throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
      }

      let turnText = '';
      const turnToolCalls = [];

      const iterable = provider.stream({
        messages: clonePlain(messages),
        tools: WORKBENCH_TOOLS,
        signal,
      });

      for await (const chunk of iterable) {
        if (signal?.aborted) {
          throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
        }
        if (!chunk || typeof chunk !== 'object') continue;
        if (chunk.type === 'text' && typeof chunk.text === 'string') {
          turnText += chunk.text;
          run.text += chunk.text;
          onUpdate?.();
        } else if (chunk.type === 'tool_call') {
          turnToolCalls.push(chunk);
        } else if (chunk.type === 'done') {
          break;
        }
      }

      if (turnText || turnToolCalls.length > 0) {
        messages.push({
          role: 'assistant',
          content: turnText,
          tool_calls: turnToolCalls.map((c) => ({ id: c.id, name: c.name, args: c.args })),
        });
      }

      if (turnToolCalls.length === 0) {
        break;
      }

      for (const call of turnToolCalls) {
        if (signal?.aborted) {
          throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
        }

        const args = call.args && typeof call.args === 'object' ? call.args : {};

        if (call.name === 'workspace.write_file') {
          // NEVER execute workspace.write_file during a model run; stage as a Proposal operation.
          const targetPath = typeof args.path === 'string' ? args.path.trim() : '';
          if (!targetPath) {
            const errRes = { ok: false, error: { code: 'invalid', message: 'Missing target path for write_file' } };
            run.activities.push({
              id: call.id || createId('act'),
              type: 'tool',
              tool: call.name,
              ok: false,
              summary: 'workspace.write_file -> invalid (missing path)',
            });
            messages.push({ role: 'tool', tool_call_id: call.id, name: call.name, ...errRes });
            onUpdate?.();
            continue;
          }

          const hasExplicitRev = args.expectedRev !== undefined;
          const baseRev = hasExplicitRev
            ? args.expectedRev
            : (knownRevs.has(targetPath) ? knownRevs.get(targetPath) : null);
          const kind = baseRev === null ? 'create' : 'write';
          const baseContent = kind === 'create'
            ? null
            : (knownContents.has(targetPath) ? knownContents.get(targetPath) : null);
          const opId = createId('op');
          const summary = typeof args.summary === 'string' && args.summary.trim()
            ? args.summary.trim()
            : (kind === 'create' ? `Create ${targetPath}` : `Update ${targetPath}`);

          stagedOperations.push({
            id: opId,
            kind,
            path: targetPath,
            content: typeof args.content === 'string' ? args.content : String(args.content ?? ''),
            baseRev,
            baseContent,
            summary,
          });

          run.activities.push({
            id: call.id || createId('act'),
            type: 'staged',
            tool: call.name,
            path: targetPath,
            ok: true,
            summary: `Staged ${kind}: ${targetPath}`,
          });

          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            name: call.name,
            ok: true,
            result: {
              staged: true,
              operationId: opId,
              kind,
              path: targetPath,
            },
          });
          onUpdate?.();
          continue;
        }

        if (!READ_ONLY_TOOL_NAMES.has(call.name)) {
          const deniedRes = {
            ok: false,
            error: { code: 'denied', message: `Tool "${call.name}" is not permitted in workbench.` },
          };
          run.activities.push({
            id: call.id || createId('act'),
            type: 'tool',
            tool: call.name,
            ok: false,
            summary: `${call.name} -> denied`,
          });
          messages.push({ role: 'tool', tool_call_id: call.id, name: call.name, ...deniedRes });
          onUpdate?.();
          continue;
        }

        const rawRes = await dispatcher.dispatch({
          tool: call.name,
          args,
          caller,
          signal,
        });

        if (signal?.aborted || rawRes?.error?.code === 'cancelled') {
          throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
        }

        const bounded = boundToolResult(rawRes);
        if (bounded.ok && typeof args.path === 'string') {
          if (bounded.result.rev !== undefined) {
            knownRevs.set(args.path, bounded.result.rev);
          }
          if (call.name === 'workspace.read_file' && typeof bounded.result.text === 'string') {
            knownContents.set(args.path, bounded.result.text);
          }
        }

        run.activities.push({
          id: call.id || createId('act'),
          type: 'tool',
          tool: call.name,
          path: args.path || null,
          ok: bounded.ok,
          error: bounded.ok ? null : bounded.error,
          summary: summarizeToolCall(call.name, args, bounded),
        });

        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: call.name,
          ...bounded,
        });
        onUpdate?.();
      }
    }

    if (signal?.aborted) {
      throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
    }

    if (stagedOperations.length > 0) {
      const proposal = {
        id: createId('prop'),
        runId,
        workspaceId,
        status: 'pending',
        createdAt: new Date().toISOString(),
        operations: stagedOperations,
        outcomes: {},
      };
      state.proposals[proposal.id] = proposal;
      run.proposalId = proposal.id;
      run.status = 'awaiting_approval';
    } else {
      run.status = 'completed';
    }
    run.finishedAt = new Date().toISOString();
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) {
      run.status = 'cancelled';
      run.activities.push({
        id: createId('act'),
        type: 'status',
        ok: false,
        summary: 'Run cancelled by user. Staged changes remain inert.',
      });
      if (stagedOperations.length > 0) {
        const cancelledProposal = {
          id: createId('prop'),
          runId,
          workspaceId,
          status: 'cancelled',
          createdAt: new Date().toISOString(),
          operations: stagedOperations,
          outcomes: {},
        };
        state.proposals[cancelledProposal.id] = cancelledProposal;
        run.proposalId = cancelledProposal.id;
      }
    } else {
      run.status = 'failed';
      run.error = { code: 'error', message: err?.message || 'Run failed' };
      run.activities.push({
        id: createId('act'),
        type: 'status',
        ok: false,
        summary: `Error: ${run.error.message}`,
      });
    }
    run.finishedAt = new Date().toISOString();
  }

  await storageAdapter?.save(workspaceId, state);
  onUpdate?.();
  return { run, proposal: run.proposalId ? state.proposals[run.proposalId] : null };
}

/* -------------------------------------------------------------------------- */
/*                          Proposal Apply / Decline                          */
/* -------------------------------------------------------------------------- */

function mapErrorToOutcome(error) {
  const code = error?.code || 'error';
  if (code === 'conflict' || code === 'denied' || code === 'expired' || code === 'cancelled') {
    return code;
  }
  return 'error';
}

export async function applyProposal({
  proposalId,
  state,
  dispatcher,
  storageAdapter,
  signal,
  onUpdate,
}) {
  const proposal = state.proposals[proposalId];
  if (!proposal) {
    return { ok: false, error: { code: 'not_found', message: 'Proposal not found.' } };
  }

  if (proposal.status === 'cancelled' || proposal.status === 'declined') {
    return {
      ok: false,
      error: {
        code: 'cancelled',
        message: `Proposal is ${proposal.status} and inert; no writes executed.`,
      },
      proposal,
    };
  }

  if (proposal.status === 'applied') {
    return { ok: true, alreadyApplied: true, proposal };
  }

  const run = state.runs.find((r) => r.id === proposal.runId) || null;
  if (!proposal.outcomes) proposal.outcomes = {};

  let appliedCount = 0;
  let failureCount = 0;
  let conflictCount = 0;

  for (const op of proposal.operations) {
    // Idempotency: never re-apply an operation already recorded as applied.
    if (proposal.outcomes[op.id]?.status === 'applied') {
      appliedCount++;
      continue;
    }

    if (signal?.aborted) {
      proposal.outcomes[op.id] = {
        status: 'cancelled',
        error: { code: 'cancelled', message: 'Apply cancelled by user.' },
      };
      failureCount++;
      continue;
    }

    const opCaller = {
      id: `${proposal.runId}:${op.id}`,
      kind: 'workbench',
      workspaceId: proposal.workspaceId,
    };

    // Preflight revision & authorization check
    const preflight = await dispatcher.dispatch({
      tool: 'workspace.read_file',
      args: { path: op.path, start: 0, end: 1 },
      caller: opCaller,
      signal,
    });

    if (preflight.ok) {
      if (op.kind === 'create') {
        proposal.outcomes[op.id] = {
          status: 'conflict',
          error: {
            code: 'conflict',
            message: `Cannot create "${op.path}": file already exists (rev ${preflight.result?.rev ?? 'unknown'}).`,
            details: { expectedRev: null, currentRev: preflight.result?.rev ?? null },
          },
        };
        conflictCount++;
        failureCount++;
        continue;
      }
      if (preflight.result?.rev !== undefined && preflight.result.rev !== op.baseRev) {
        proposal.outcomes[op.id] = {
          status: 'conflict',
          error: {
            code: 'conflict',
            message: `Conflict on "${op.path}": expected rev ${op.baseRev}, found ${preflight.result.rev}.`,
            details: { expectedRev: op.baseRev, currentRev: preflight.result.rev },
          },
        };
        conflictCount++;
        failureCount++;
        continue;
      }
    } else {
      const code = preflight.error?.code;
      if (code === 'denied' || code === 'expired' || code === 'cancelled') {
        proposal.outcomes[op.id] = {
          status: code,
          error: preflight.error,
        };
        failureCount++;
        continue;
      }
      if (code === 'not_found' && op.kind === 'write') {
        proposal.outcomes[op.id] = {
          status: 'conflict',
          error: {
            code: 'conflict',
            message: `Conflict on "${op.path}": target file no longer exists.`,
            details: { expectedRev: op.baseRev, currentRev: null },
          },
        };
        conflictCount++;
        failureCount++;
        continue;
      }
      // For 'not_found' on 'create', or 'unknown_tool' on minimal mocks, proceed to write_file.
    }

    const writeRes = await dispatcher.dispatch({
      tool: 'workspace.write_file',
      args: {
        path: op.path,
        content: op.content,
        expectedRev: op.baseRev,
      },
      caller: opCaller,
      signal,
    });

    if (writeRes.ok) {
      proposal.outcomes[op.id] = {
        status: 'applied',
        rev: writeRes.result?.rev ?? null,
        appliedAt: new Date().toISOString(),
      };
      appliedCount++;
    } else {
      const status = mapErrorToOutcome(writeRes.error);
      proposal.outcomes[op.id] = {
        status,
        error: writeRes.error || { code: 'error', message: 'Write failed' },
      };
      if (status === 'conflict') conflictCount++;
      failureCount++;
    }
  }

  if (failureCount === 0 && appliedCount === proposal.operations.length) {
    proposal.status = 'applied';
    proposal.appliedAt = new Date().toISOString();
    if (run) run.status = 'applied';
  } else if (appliedCount > 0) {
    proposal.status = 'partial';
    if (run) run.status = 'partial';
  } else if (conflictCount > 0) {
    proposal.status = 'conflict';
    if (run) run.status = 'conflict';
  } else {
    proposal.status = 'failed';
    if (run) run.status = 'failed';
  }

  if (run) {
    run.activities.push({
      id: createId('act'),
      type: 'apply',
      ok: failureCount === 0,
      summary: failureCount === 0
        ? `Applied ${appliedCount} operation(s).`
        : `Apply finished: ${appliedCount} applied, ${failureCount} failed.`,
    });
  }

  await storageAdapter?.save(proposal.workspaceId, state);
  onUpdate?.();

  return {
    ok: failureCount === 0,
    proposal,
    appliedCount,
    failureCount,
    conflictCount,
  };
}

export async function declineProposal({ proposalId, state, storageAdapter, onUpdate }) {
  const proposal = state.proposals[proposalId];
  if (!proposal) {
    return { ok: false, error: { code: 'not_found', message: 'Proposal not found.' } };
  }
  if (proposal.status === 'applied') {
    return { ok: false, error: { code: 'invalid', message: 'Cannot decline an already applied proposal.' } };
  }

  proposal.status = 'declined';
  proposal.declinedAt = new Date().toISOString();

  const run = state.runs.find((r) => r.id === proposal.runId) || null;
  if (run) {
    run.status = 'declined';
    run.activities.push({
      id: createId('act'),
      type: 'decline',
      ok: true,
      summary: 'Proposal declined. No files were modified.',
    });
  }

  await storageAdapter?.save(proposal.workspaceId, state);
  onUpdate?.();
  return { ok: true, proposal };
}
