/**
 * Workspace tools for Phygineer Web OS (lane A07).
 *
 * Pure ES module: no DOM, no IndexedDB, and no Node-only APIs at import time so
 * browser code, src/os-mcp.js, and node:test can import it directly.
 */

import { isWithinPath, normalizePath } from './fs.js';
import { wholeCharacters } from './agent-tools.js';

const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;
const DEFAULT_MAX_READ_CHARS = 64 * 1024;
const DEFAULT_MAX_PDF_CHARS = 64 * 1024;
const MAX_SNIPPET_CHARS = 400;
const MAX_COMMAND_RESULT_BYTES = 256 * 1024;

export const WORKSPACE_URI_PREFIX = 'phygineer://workspace/';

export function buildWorkspaceUri(workspaceId) {
  return `${WORKSPACE_URI_PREFIX}${encodeURIComponent(workspaceId)}`;
}

export function buildWorkspaceFileUri(workspaceId, filePath) {
  return `${buildWorkspaceUri(workspaceId)}/file/${encodeURIComponent(filePath)}`;
}

/** The stable way to name a file at one revision, for clients to quote back. */
function documentRef(caller, path, revision) {
  if (!caller?.workspaceId) return {};
  return {
    document: {
      uri: buildWorkspaceFileUri(caller.workspaceId, path),
      workspaceId: caller.workspaceId,
      path,
      revision: revision ?? null,
    },
  };
}

export class WorkspaceToolError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'WorkspaceToolError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function clampLimit(raw, fallback = DEFAULT_LIST_LIMIT) {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
    throw new WorkspaceToolError('invalid_args', 'limit must be a positive integer.');
  }
  return Math.min(raw, MAX_LIST_LIMIT);
}

function requireNonEmptyString(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new WorkspaceToolError('invalid_args', `${field} must be a non-empty string.`);
  }
  return value.trim();
}

function optionalCursor(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw new WorkspaceToolError('invalid_args', 'cursor must be a string.');
  }
  return value;
}

function summarizeWorkspace(ws) {
  return {
    id: String(ws.id),
    name: String(ws.name ?? ws.id),
    roots: Array.isArray(ws.roots) ? [...ws.roots] : [],
  };
}

function decodeText(result) {
  if (typeof result?.text === 'string') return result.text;
  if (result?.bytes instanceof Uint8Array) return new TextDecoder().decode(result.bytes);
  if (result?.bytes instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(result.bytes));
  if (typeof result?.content === 'string') return result.content;
  throw new WorkspaceToolError('unavailable', 'docStore.read did not return text or bytes.');
}

const TOOL_CODES = { invalid: 'invalid_args', 'not-found': 'not_found', 'too-large': 'too_large' };

/** Turn a proposal's failure into a dispatcher one, keeping what a conflict was about. */
function toToolError(err, extra = {}) {
  const revoked = err?.code === 'revoked';
  const details = { ...extra };
  for (const key of ['path', 'expected', 'actual']) if (err?.[key] !== undefined) details[key] = err[key];
  if (revoked) details.revoked = true;
  const code = revoked ? 'denied' : TOOL_CODES[err?.code] ?? err?.code ?? 'unavailable';
  return new WorkspaceToolError(code, err?.message || 'The change was not made.', details);
}

export const WORKSPACE_TOOLS = Object.freeze([
  Object.freeze({
    name: 'workspace.list',
    title: 'List workspaces',
    description: 'List available workspaces and their root paths within the current agent scope.',
    minAccess: 'view',
    access: 'read',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        workspaces: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              roots: { type: 'array', items: { type: 'string' } },
            },
            required: ['id', 'name', 'roots'],
          },
        },
      },
      required: ['workspaces'],
    },
  }),
  Object.freeze({
    name: 'workspace.list_files',
    title: 'List workspace files',
    description: 'List files and directories under a workspace path with cursor pagination.',
    minAccess: 'view',
    access: 'read',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory path within the workspace (defaults to workspace root).' },
        cursor: { type: ['string', 'null'], description: 'Pagination cursor from a previous call.' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_LIST_LIMIT, description: 'Maximum entries to return.' },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        path: { type: ['string', 'null'] },
        items: { type: 'array' },
        nextCursor: { type: ['string', 'null'] },
      },
      required: ['items', 'nextCursor'],
    },
  }),
  Object.freeze({
    name: 'workspace.search',
    title: 'Search workspace',
    description: 'Search indexed file names and contents within the authorized workspace roots.',
    minAccess: 'view',
    access: 'read',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query text.' },
        cursor: { type: ['string', 'null'], description: 'Pagination cursor from a previous search.' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_LIST_LIMIT, description: 'Maximum results to return.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              snippet: { type: 'string' },
              score: { type: 'number' },
            },
            required: ['path', 'snippet', 'score'],
          },
        },
        nextCursor: { type: ['string', 'null'] },
      },
      required: ['items', 'nextCursor'],
    },
  }),
  Object.freeze({
    name: 'workspace.read_file',
    title: 'Read workspace file',
    description: 'Read a bounded text range from a workspace file along with its current revision.',
    minAccess: 'view',
    access: 'read',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path within the workspace.' },
        start: { type: 'integer', minimum: 0, description: 'Zero-based byte offset; use nextStart from the previous read.' },
        end: { type: 'integer', minimum: 0, description: 'Exclusive byte end offset.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        rev: { type: ['string', 'null'] },
        truncated: { type: 'boolean' },
        nextStart: { type: ['integer', 'null'] },
      },
      required: ['text', 'rev', 'truncated', 'nextStart'],
    },
  }),
  Object.freeze({
    name: 'workspace.read_pdf',
    title: 'Read workspace PDF',
    description: 'Extract bounded text from a range of pages in a workspace PDF file.',
    minAccess: 'view',
    access: 'read',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'PDF file path within the workspace.' },
        fromPage: { type: 'integer', minimum: 1, description: 'First page number (1-indexed).' },
        toPage: { type: 'integer', minimum: 1, description: 'Last page number (1-indexed, inclusive).' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        rev: { type: ['string', 'null'] },
        pages: { type: 'integer' },
        truncated: { type: 'boolean' },
      },
      required: ['text', 'rev', 'pages', 'truncated'],
    },
  }),
  Object.freeze({
    name: 'workspace.write_file',
    title: 'Write workspace file',
    description:
      'Create a new file (expectedRev: null) or overwrite an existing file at a matching expected revision.',
    minAccess: 'full',
    access: 'write',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Target file path within the workspace.' },
        content: { type: 'string', description: 'Full UTF-8 text content to write.' },
        expectedRev: {
          type: ['string', 'null'],
          description: 'Expected file revision, or null to require creating a new file.',
        },
      },
      required: ['path', 'content', 'expectedRev'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        rev: { type: ['string', 'null'] },
        bytes: { type: 'integer' },
      },
      required: ['path', 'rev'],
    },
  }),
]);

export const WORKSPACE_TOOL_NAMES = Object.freeze(WORKSPACE_TOOLS.map((t) => t.name));

const PROPOSAL_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    proposalId: { type: 'string' },
    status: { type: 'string', description: 'pending, applied, partial, declined, conflict, failed or undone.' },
    createdAt: { type: 'string' },
    ops: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          kind: { type: 'string' },
          path: { type: 'string' },
          toPath: { type: 'string' },
          baseRevision: { type: ['string', 'null'] },
          status: { type: 'string' },
          appliedRevision: { type: ['string', 'null'] },
          error: { type: 'object' },
        },
        required: ['id', 'kind', 'path', 'baseRevision', 'status'],
      },
    },
  },
  required: ['proposalId', 'status', 'ops'],
});

const PROPOSAL_ID_INPUT = Object.freeze({
  type: 'object',
  properties: { proposalId: { type: 'string', description: 'Id from workspace.propose_changes.' } },
  required: ['proposalId'],
  additionalProperties: false,
});

/** Actions that go through the user's review, and doors to app commands. */
export const WORKSPACE_ACTION_TOOLS = Object.freeze([
  Object.freeze({
    name: 'workspace.propose_changes',
    title: 'Propose file changes',
    description:
      'Propose creating, writing, moving or deleting workspace files. Returns at once with a proposal; nothing is ' +
      'changed until the user approves it on the desktop. Check the outcome with workspace.get_proposal. ' +
      'Use the rev from workspace.read_file as baseRevision; a file edited since then gives a conflict.',
    minAccess: 'full',
    access: 'write',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', maxLength: 500, description: 'One line telling the user what this is for.' },
        ops: {
          type: 'array',
          minItems: 1,
          maxItems: 100,
          description: 'Independent changes. No two may touch the same path.',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['create', 'write', 'move', 'delete'] },
              path: { type: 'string', description: 'File path within the workspace.' },
              toPath: { type: 'string', description: 'For move: the new path.' },
              baseRevision: { type: ['string', 'null'], description: 'Revision this is based on; null or omitted for create.' },
              content: { type: 'string', description: 'For create and write: the full text.' },
            },
            required: ['kind', 'path'],
            additionalProperties: false,
          },
        },
      },
      required: ['ops'],
      additionalProperties: false,
    },
    outputSchema: PROPOSAL_SCHEMA,
  }),
  Object.freeze({
    name: 'workspace.get_proposal',
    title: 'Check a proposal',
    description: 'Get the review status and per-change outcome of a proposal this agent made.',
    minAccess: 'view',
    access: 'read',
    readOnly: true,
    inputSchema: PROPOSAL_ID_INPUT,
    outputSchema: PROPOSAL_SCHEMA,
  }),
  Object.freeze({
    name: 'workspace.cancel_proposal',
    title: 'Withdraw a proposal',
    description: 'Withdraw the changes of a proposal that have not been made yet.',
    minAccess: 'full',
    access: 'write',
    readOnly: false,
    inputSchema: PROPOSAL_ID_INPUT,
    outputSchema: PROPOSAL_SCHEMA,
  }),
  Object.freeze({
    name: 'workspace.list_commands',
    title: 'List app commands',
    description: 'List the commands installed apps offer, with a JSON Schema for each one’s params.',
    minAccess: 'use_apps',
    access: 'read',
    readOnly: true,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    outputSchema: {
      type: 'object',
      properties: { commands: { type: 'array', items: { type: 'object' } } },
      required: ['commands'],
    },
  }),
  Object.freeze({
    name: 'workspace.run_command',
    title: 'Run an app command',
    description:
      'Run a command from workspace.list_commands. Commands with effect "write" need full control and ask the user first.',
    minAccess: 'use_apps',
    access: 'read',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Command id from workspace.list_commands.' },
        params: { type: 'object', description: 'Params matching the command’s schema.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    outputSchema: { type: 'object', properties: { id: { type: 'string' }, result: {} }, required: ['id'] },
  }),
]);

export const ALL_WORKSPACE_TOOLS = Object.freeze([...WORKSPACE_TOOLS, ...WORKSPACE_ACTION_TOOLS]);

/** Tools that wait for a person, so callers must allow minutes rather than seconds. */
export const REVIEWED_WORKSPACE_TOOLS = Object.freeze(['workspace.write_file', 'workspace.run_command']);

const TOOL_BY_NAME = new Map(ALL_WORKSPACE_TOOLS.map((t) => [t.name, t]));
export const getWorkspaceTool = (name) => TOOL_BY_NAME.get(name) || null;

/**
 * Register the workspace tools on a dispatcher (`public/os/dispatch.js` contract).
 *
 * With `proposals`, the review tools are added and workspace.write_file only writes directly for
 * the user ('ui'): for every other caller it makes a proposal and waits for the user's answer.
 * `searchContent` (the project search) is used for workspace.search when given.
 */
export function registerWorkspaceTools(dispatcher, deps = {}) {
  if (!dispatcher || typeof dispatcher.registerTool !== 'function') {
    throw new TypeError('registerWorkspaceTools() requires a dispatcher with registerTool().');
  }
  const {
    workspaces,
    docStore,
    searchIndex,
    extractPdfText,
    getGrantedRoots = null,
    searchContent = null,
    proposals = null,
    maxReadChars = DEFAULT_MAX_READ_CHARS,
    maxPdfChars = DEFAULT_MAX_PDF_CHARS,
  } = deps;

  async function resolveScopedRoots(caller) {
    if (!workspaces) {
      throw new WorkspaceToolError('unavailable', 'Workspaces service is unavailable.');
    }
    if (caller?.workspaceId) {
      const ws = await workspaces.get(caller.workspaceId);
      if (!ws) {
        throw new WorkspaceToolError('not_found', `Workspace "${caller.workspaceId}" was not found.`);
      }
      if (getGrantedRoots) return getGrantedRoots(caller, ws);
      return Array.isArray(ws.roots) ? [...ws.roots] : [];
    }
    const all = await workspaces.list();
    const roots = [];
    for (const ws of all || []) {
      if (Array.isArray(ws?.roots)) roots.push(...ws.roots);
    }
    return roots;
  }

  dispatcher.registerTool('workspace.list', {
    access: 'read',
    needsGrant: true,
    paths: () => [],
    async run(_args, { caller } = {}) {
      if (!workspaces) {
        throw new WorkspaceToolError('unavailable', 'Workspaces service is unavailable.');
      }
      if (caller?.workspaceId) {
        const ws = await workspaces.get(caller.workspaceId);
        return { workspaces: ws ? [{ ...summarizeWorkspace(ws), roots: await resolveScopedRoots(caller) }] : [] };
      }
      const list = (await workspaces.list()) || [];
      return { workspaces: list.map(summarizeWorkspace) };
    },
  });

  dispatcher.registerTool('workspace.list_files', {
    access: 'read',
    needsGrant: true,
    paths: (args) => (typeof args?.path === 'string' && args.path.trim() ? [args.path.trim()] : []),
    async run(args = {}, { caller, signal } = {}) {
      if (!docStore || typeof docStore.list !== 'function') {
        throw new WorkspaceToolError('unavailable', 'Document store listing is unavailable.');
      }
      const limit = clampLimit(args.limit, DEFAULT_LIST_LIMIT);
      const cursor = optionalCursor(args.cursor);
      let targetPath = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : null;
      if (!targetPath) {
        const roots = await resolveScopedRoots(caller);
        if (roots.length === 0) {
          return { path: null, items: [], nextCursor: null };
        }
        targetPath = roots[0];
      }
      const result = await docStore.list(targetPath, { cursor, limit, signal });
      return {
        path: result?.path ?? targetPath,
        items: Array.isArray(result?.items) ? result.items : [],
        nextCursor: result?.nextCursor ?? null,
      };
    },
  });

  dispatcher.registerTool('workspace.search', {
    access: 'read',
    needsGrant: true,
    paths: () => [],
    async run(args = {}, { caller } = {}) {
      if (!searchContent && typeof searchIndex?.query !== 'function') {
        throw new WorkspaceToolError('unavailable', 'Search index is unavailable.');
      }
      const query = requireNonEmptyString(args.query, 'query');
      const limit = clampLimit(args.limit, 20);
      const cursor = optionalCursor(args.cursor);
      const roots = await resolveScopedRoots(caller);
      if (caller?.workspaceId && roots.length === 0) {
        return { items: [], nextCursor: null };
      }
      // The index may lag behind or cover more than this caller may see: filter what it returns.
      const visible = (item) => {
        try {
          return !caller?.workspaceId || roots.some((root) => isWithinPath(item.path, root));
        } catch {
          return false;
        }
      };
      const bounded = (item) => ({ ...item, snippet: String(item.snippet ?? '').slice(0, MAX_SNIPPET_CHARS) });
      if (searchContent && caller?.workspaceId) {
        const offset = cursor === null ? 0 : Number(cursor);
        if (!Number.isSafeInteger(offset) || offset < 0) {
          throw new WorkspaceToolError('invalid_args', 'cursor is not valid.');
        }
        const hits = (await searchContent({ query, workspaceId: caller.workspaceId, limit: MAX_LIST_LIMIT })) || [];
        const allowed = hits.filter(visible);
        return {
          items: allowed.slice(offset, offset + limit).map((hit, i) => ({
            ...bounded(hit),
            score: typeof hit.score === 'number' ? hit.score : 1 / (1 + offset + i),
          })),
          nextCursor: offset + limit < allowed.length ? String(offset + limit) : null,
        };
      }
      const result = await searchIndex.query(query, { roots, limit, cursor });
      return {
        items: (Array.isArray(result?.items) ? result.items : []).filter(visible).map(bounded),
        nextCursor: result?.nextCursor ?? null,
      };
    },
  });

  dispatcher.registerTool('workspace.read_file', {
    access: 'read',
    paths: (args) => (typeof args?.path === 'string' && args.path.trim() ? [args.path.trim()] : []),
    async run(args = {}, { caller, signal } = {}) {
      if (!docStore || typeof docStore.read !== 'function') {
        throw new WorkspaceToolError('unavailable', 'Document store is unavailable.');
      }
      const filePath = requireNonEmptyString(args.path, 'path');
      const start = args.start === undefined ? 0 : args.start;
      if (typeof start !== 'number' || !Number.isInteger(start) || start < 0) {
        throw new WorkspaceToolError('invalid_args', 'start must be a non-negative integer.');
      }
      let end = args.end;
      if (end !== undefined) {
        if (typeof end !== 'number' || !Number.isInteger(end) || end < start) {
          throw new WorkspaceToolError('invalid_args', 'end must be an integer >= start.');
        }
      }
      const effectiveEnd = end === undefined ? start + maxReadChars : Math.min(end, start + maxReadChars);
      const raw = await docStore.read(filePath, { start, end: effectiveEnd, signal });
      const rev = raw?.rev ?? raw?.meta?.rev ?? null;
      const ref = documentRef(caller, filePath, rev);

      if (raw?.meta && raw.bytes instanceof Uint8Array) {
        // Offsets are bytes. Never cut a character in half, unless the range holds nothing else.
        const more = start + raw.bytes.byteLength < raw.meta.size;
        const whole = more ? wholeCharacters(raw.bytes) : raw.bytes;
        const bytes = whole.byteLength ? whole : raw.bytes;
        const next = start + bytes.byteLength;
        const truncated = next < raw.meta.size;
        return { text: decodeText({ bytes }), rev, truncated, nextStart: truncated ? next : null, ...ref };
      }

      if (typeof raw?.truncated === 'boolean' && raw.nextStart !== undefined) {
        return {
          text: decodeText(raw),
          rev,
          truncated: raw.truncated,
          nextStart: raw.nextStart ?? null,
          ...ref,
        };
      }

      const fullText = decodeText(raw);
      const sliceStart = start > 0 && fullText.length > start && raw?.sliced !== true ? start : 0;
      const available = fullText.length - sliceStart;
      const requestedLen = effectiveEnd - start;
      const slice = fullText.slice(sliceStart, sliceStart + requestedLen);
      const hasMore = available > slice.length;
      const truncated = Boolean(hasMore || (end !== undefined && end - start > maxReadChars && available >= maxReadChars));
      return {
        text: slice,
        rev,
        truncated,
        nextStart: truncated ? start + slice.length : null,
        ...ref,
      };
    },
  });

  dispatcher.registerTool('workspace.read_pdf', {
    access: 'read',
    paths: (args) => (typeof args?.path === 'string' && args.path.trim() ? [args.path.trim()] : []),
    async run(args = {}, { caller, signal } = {}) {
      if (!docStore || typeof docStore.read !== 'function') {
        throw new WorkspaceToolError('unavailable', 'Document store is unavailable.');
      }
      if (typeof extractPdfText !== 'function') {
        throw new WorkspaceToolError('unavailable', 'PDF text extractor is unavailable.');
      }
      const filePath = requireNonEmptyString(args.path, 'path');
      const fromPage = args.fromPage === undefined ? 1 : args.fromPage;
      if (typeof fromPage !== 'number' || !Number.isInteger(fromPage) || fromPage < 1) {
        throw new WorkspaceToolError('invalid_args', 'fromPage must be a positive integer.');
      }
      const toPage = args.toPage;
      if (toPage !== undefined) {
        if (typeof toPage !== 'number' || !Number.isInteger(toPage) || toPage < fromPage) {
          throw new WorkspaceToolError('invalid_args', 'toPage must be an integer >= fromPage.');
        }
      }

      const raw = await docStore.read(filePath, { as: 'bytes', signal });
      let bytes = raw?.bytes;
      if (!bytes && typeof raw?.text === 'string') {
        bytes = new TextEncoder().encode(raw.text);
      }
      if (!bytes) {
        throw new WorkspaceToolError('unavailable', 'docStore.read did not return PDF bytes.');
      }
      const extracted = await extractPdfText(bytes, {
        fromPage,
        toPage,
        signal,
        maxChars: maxPdfChars,
      });
      return {
        text: String(extracted?.text ?? ''),
        rev: raw?.rev ?? raw?.meta?.rev ?? null,
        pages: Number(extracted?.pages ?? 0),
        truncated: Boolean(extracted?.truncated),
        ...documentRef(caller, filePath, raw?.rev ?? raw?.meta?.rev),
      };
    },
  });

  dispatcher.registerTool('workspace.write_file', {
    access: 'write',
    paths: (args) => (typeof args?.path === 'string' && args.path.trim() ? [args.path.trim()] : []),
    async run(args = {}, { caller, signal } = {}) {
      if (!docStore || typeof docStore.write !== 'function') {
        throw new WorkspaceToolError('unavailable', 'Document store is unavailable.');
      }
      const filePath = requireNonEmptyString(args.path, 'path');
      if (typeof args.content !== 'string') {
        throw new WorkspaceToolError('invalid_args', 'content must be a string.');
      }
      const expectedRev = args.expectedRev;
      if (expectedRev !== null && (typeof expectedRev !== 'string' || !expectedRev)) {
        throw new WorkspaceToolError(
          'invalid_args',
          'expectedRev must be a revision string or null (create only).',
        );
      }
      if (proposals && caller?.kind !== 'ui') {
        return writeAfterReview({ path: normalizePath(filePath), content: args.content, expectedRev, caller, signal });
      }
      const result = await docStore.write(filePath, args.content, { expectedRev, signal });
      return {
        path: result?.path ?? filePath,
        rev: result?.rev ?? null,
        bytes:
          typeof result?.bytes === 'number'
            ? result.bytes
            : new TextEncoder().encode(args.content).byteLength,
        ...documentRef(caller, filePath, result?.rev),
      };
    },
  });

  if (!proposals) return;

  const originOf = (caller) => ({ kind: caller.kind, name: caller.name ?? '' });

  async function writeAfterReview({ path, content, expectedRev, caller, signal }) {
    const proposal = await proposals.create({
      runId: caller.id,
      workspaceId: caller.workspaceId,
      origin: originOf(caller),
      ops: [{ kind: expectedRev === null ? 'create' : 'write', path, baseRevision: expectedRev, content }],
    });
    let reviewed;
    try {
      reviewed = await proposals.waitForReview(proposal.id, { signal });
    } catch (err) {
      // Whoever asked has gone, so the question goes too.
      await proposals.cancel(proposal.id, 'The agent stopped waiting for an answer.').catch(() => {});
      throw toToolError(err);
    }
    const [op] = reviewed.ops;
    if (op.status === 'declined' && !op.error) {
      throw new WorkspaceToolError('cancelled', 'The user declined this write.', { proposalId: proposal.id });
    }
    if (op.status !== 'applied') throw toToolError(op.error, { proposalId: proposal.id });
    return {
      path,
      rev: op.appliedRevision,
      bytes: new TextEncoder().encode(content).byteLength,
      proposalId: proposal.id,
      ...documentRef(caller, path, op.appliedRevision),
    };
  }

  /** What an agent gets to see of its own proposal. It sent the content, so that is left out. */
  function describeProposal(proposal) {
    return {
      proposalId: proposal.id,
      status: proposal.status,
      createdAt: proposal.createdAt,
      ops: proposal.ops.map(({ content: _content, ...op }) => op),
    };
  }

  /** Only the agent that made a proposal can see or withdraw it. */
  async function ownProposal(args, caller) {
    const proposal = await proposals.get(requireNonEmptyString(args.proposalId, 'proposalId'));
    if (!proposal || proposal.runId !== caller.id || proposal.workspaceId !== caller.workspaceId) {
      throw new WorkspaceToolError('not_found', 'No such proposal from this agent.');
    }
    return proposal;
  }

  dispatcher.registerTool('workspace.propose_changes', {
    access: 'write',
    needsGrant: true,
    paths: (args) => (Array.isArray(args?.ops) ? args.ops : [])
      .flatMap((op) => (op?.kind === 'move' ? [op?.path, op?.toPath] : [op?.path])),
    async run(args, { caller }) {
      try {
        return describeProposal(await proposals.create({
          runId: caller.id,
          workspaceId: caller.workspaceId,
          ops: args.ops,
          summary: typeof args.summary === 'string' ? args.summary : '',
          origin: originOf(caller),
        }));
      } catch (err) {
        throw toToolError(err);
      }
    },
  });

  dispatcher.registerTool('workspace.get_proposal', {
    access: 'read',
    needsGrant: true,
    run: async (args, { caller }) => describeProposal(await ownProposal(args, caller)),
  });

  dispatcher.registerTool('workspace.cancel_proposal', {
    access: 'write',
    needsGrant: true,
    async run(args, { caller }) {
      const { id } = await ownProposal(args, caller);
      return describeProposal(await proposals.cancel(id, 'The agent withdrew this change.'));
    },
  });

  dispatcher.registerTool('workspace.list_commands', {
    access: 'read',
    needsGrant: true,
    run: async () => ({ commands: dispatcher.listCommands?.() ?? [] }),
  });

  dispatcher.registerTool('workspace.run_command', {
    access: 'read',
    needsGrant: true,
    mayWrite: true,
    maxOutputBytes: MAX_COMMAND_RESULT_BYTES,
    async run(args, { caller, signal }) {
      const id = requireNonEmptyString(args.id, 'id');
      // The command is authorized on its own terms, under the same caller.
      const outcome = await dispatcher.dispatchCommand({ id, params: args.params ?? {}, caller, signal });
      if (!outcome.ok) throw new WorkspaceToolError(outcome.error.code, outcome.error.message, outcome.error.details);
      return { id, result: outcome.result ?? null };
    },
  });
}
