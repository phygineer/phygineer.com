/**
 * Workspace tools for Phygineer Web OS (lane A07).
 *
 * Pure ES module: no DOM, no IndexedDB, and no Node-only APIs at import time so
 * browser code, src/os-mcp.js, and node:test can import it directly.
 */

const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;
const DEFAULT_MAX_READ_CHARS = 64 * 1024;
const DEFAULT_MAX_PDF_CHARS = 64 * 1024;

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
        start: { type: 'integer', minimum: 0, description: 'Zero-based character start offset.' },
        end: { type: 'integer', minimum: 0, description: 'Exclusive character end offset.' },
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

const TOOL_BY_NAME = new Map(WORKSPACE_TOOLS.map((t) => [t.name, t]));
export const getWorkspaceTool = (name) => TOOL_BY_NAME.get(name) || null;

/**
 * Register the six frozen workspace tools on a dispatcher (`public/os/dispatch.js` contract).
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
    paths: () => [],
    async run(args = {}, { caller } = {}) {
      if (!searchIndex || typeof searchIndex.query !== 'function') {
        throw new WorkspaceToolError('unavailable', 'Search index is unavailable.');
      }
      const query = requireNonEmptyString(args.query, 'query');
      const limit = clampLimit(args.limit, 20);
      const cursor = optionalCursor(args.cursor);
      const roots = await resolveScopedRoots(caller);
      if (caller?.workspaceId && roots.length === 0) {
        return { items: [], nextCursor: null };
      }
      const result = await searchIndex.query(query, { roots, limit, cursor });
      return {
        items: Array.isArray(result?.items) ? result.items : [],
        nextCursor: result?.nextCursor ?? null,
      };
    },
  });

  dispatcher.registerTool('workspace.read_file', {
    access: 'read',
    paths: (args) => (typeof args?.path === 'string' && args.path.trim() ? [args.path.trim()] : []),
    async run(args = {}, { signal } = {}) {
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

      if (raw?.meta && raw.bytes instanceof Uint8Array) {
        const next = start + raw.bytes.byteLength;
        return { text: decodeText(raw), rev, truncated: next < raw.meta.size, nextStart: next < raw.meta.size ? next : null };
      }

      if (typeof raw?.truncated === 'boolean' && raw.nextStart !== undefined) {
        return {
          text: decodeText(raw),
          rev,
          truncated: raw.truncated,
          nextStart: raw.nextStart ?? null,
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
      };
    },
  });

  dispatcher.registerTool('workspace.read_pdf', {
    access: 'read',
    paths: (args) => (typeof args?.path === 'string' && args.path.trim() ? [args.path.trim()] : []),
    async run(args = {}, { signal } = {}) {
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
      };
    },
  });

  dispatcher.registerTool('workspace.write_file', {
    access: 'write',
    paths: (args) => (typeof args?.path === 'string' && args.path.trim() ? [args.path.trim()] : []),
    async run(args = {}, { signal } = {}) {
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
      const result = await docStore.write(filePath, args.content, { expectedRev, signal });
      return {
        path: result?.path ?? filePath,
        rev: result?.rev ?? null,
        bytes:
          typeof result?.bytes === 'number'
            ? result.bytes
            : new TextEncoder().encode(args.content).byteLength,
      };
    },
  });
}
