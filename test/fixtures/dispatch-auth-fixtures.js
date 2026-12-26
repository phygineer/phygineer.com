/*
 * Synthetic authorized and denied fixtures for action dispatch (Workers 7 & 8).
 * Implements the doc-store.js contract (stat, read, write with revision conflicts)
 * alongside pre-seeded callers, per-root grants, and table-driven test cases.
 */
import { createDispatcher, createGrants, createAuditLog } from '../../public/os/dispatch.js';
import { normalizePath } from '../../public/os/fs.js';

export const FIXTURE_NOW = 1_750_000_000_000;

export const FIXTURE_CALLERS = Object.freeze({
  ui: Object.freeze({ id: 'ui-session-1', kind: 'ui', workspaceId: 'ws-research' }),
  mcpReader: Object.freeze({ id: 'mcp-agent-read', kind: 'mcp', workspaceId: 'ws-research' }),
  mcpWriter: Object.freeze({ id: 'mcp-agent-write', kind: 'mcp', workspaceId: 'ws-research' }),
  workbench: Object.freeze({ id: 'workbench-run-1', kind: 'workbench', workspaceId: 'ws-research' }),
  app: Object.freeze({ id: 'app-notes', kind: 'app', workspaceId: 'ws-research' }),
  otherWorkspaceMcp: Object.freeze({ id: 'mcp-agent-read', kind: 'mcp', workspaceId: 'ws-other' }),
  ungrantedMcp: Object.freeze({ id: 'mcp-agent-stranger', kind: 'mcp', workspaceId: 'ws-research' }),
});

export const FIXTURE_GRANTS = Object.freeze([
  Object.freeze({
    id: 'grant-mcp-read-docs',
    callerId: FIXTURE_CALLERS.mcpReader.id,
    workspaceId: 'ws-research',
    root: '/research/docs',
    access: 'read',
    expiresAt: FIXTURE_NOW + 60_000,
  }),
  Object.freeze({
    id: 'grant-mcp-write-briefs',
    callerId: FIXTURE_CALLERS.mcpWriter.id,
    workspaceId: 'ws-research',
    root: '/research/briefs',
    access: 'write',
    expiresAt: FIXTURE_NOW + 60_000,
  }),
  Object.freeze({
    id: 'grant-workbench-mounted',
    callerId: FIXTURE_CALLERS.workbench.id,
    workspaceId: 'ws-research',
    root: '/apps/notes',
    access: 'write',
    expiresAt: FIXTURE_NOW + 60_000,
  }),
  Object.freeze({
    id: 'grant-workbench-expired',
    callerId: FIXTURE_CALLERS.workbench.id,
    workspaceId: 'ws-research',
    root: '/research/expired',
    access: 'write',
    expiresAt: FIXTURE_NOW - 1_000,
  }),
  Object.freeze({
    id: 'grant-other-workspace',
    callerId: FIXTURE_CALLERS.otherWorkspaceMcp.id,
    workspaceId: 'ws-other',
    root: '/other/docs',
    access: 'write',
    expiresAt: FIXTURE_NOW + 60_000,
  }),
]);

/**
 * In-memory fixture matching Worker 1's public/os/doc-store.js contract:
 *   stat(path) -> { path, mime, size, rev }
 *   read(path, { start, end }?) -> { bytes, meta }
 *   write(path, data, { expectedRev, mime }?) -> meta (null = must not exist)
 *   conflict errors have .code === 'conflict' and .current
 */
export function createDocStoreFixture(initialFiles = {}) {
  const files = new Map();
  const encoder = new TextEncoder();

  function makeRev(seq) {
    return `rev-${seq}`;
  }

  let revSeq = 0;

  function setFile(rawPath, data, mime = 'text/markdown') {
    const path = normalizePath(rawPath);
    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : encoder.encode(String(data));
    revSeq += 1;
    const meta = {
      path,
      mime,
      size: bytes.byteLength,
      rev: makeRev(revSeq),
    };
    files.set(path, { bytes, meta });
    return { ...meta };
  }

  for (const [path, entry] of Object.entries(initialFiles)) {
    if (typeof entry === 'string' || entry instanceof Uint8Array) {
      setFile(path, entry);
    } else {
      setFile(path, entry.data ?? '', entry.mime || 'text/markdown');
    }
  }

  async function stat(rawPath) {
    const path = normalizePath(rawPath);
    const record = files.get(path);
    if (!record) {
      const err = new Error(`Not found: ${path}`);
      err.code = 'not_found';
      throw err;
    }
    return { ...record.meta };
  }

  async function read(rawPath, { start = 0, end = undefined } = {}) {
    const path = normalizePath(rawPath);
    const record = files.get(path);
    if (!record) {
      const err = new Error(`Not found: ${path}`);
      err.code = 'not_found';
      throw err;
    }
    const slice = record.bytes.slice(start, end);
    return {
      bytes: slice,
      meta: { ...record.meta },
    };
  }

  async function write(rawPath, data, { expectedRev = undefined, mime = 'text/markdown' } = {}) {
    const path = normalizePath(rawPath);
    const existing = files.get(path) || null;

    if (expectedRev === null && existing !== null) {
      const err = new Error(`File already exists: ${path}`);
      err.code = 'conflict';
      err.current = { ...existing.meta };
      throw err;
    }
    if (typeof expectedRev === 'string') {
      if (!existing || existing.meta.rev !== expectedRev) {
        const err = new Error(`Revision mismatch for ${path}`);
        err.code = 'conflict';
        err.current = existing ? { ...existing.meta } : null;
        throw err;
      }
    }

    return setFile(path, data, mime);
  }

  return { stat, read, write };
}

/**
 * Create a wired fixture dispatcher with doc.stat, doc.read, doc.write tools.
 */
export function createDispatchFixture({
  initialTime = FIXTURE_NOW,
  maxOutputBytes = 64 * 1024,
  mountedRoots = ['/apps/notes'],
} = {}) {
  let currentTime = initialTime;
  const now = () => currentTime;
  const unavailableRoots = new Set();

  const grants = createGrants({ now, initialGrants: FIXTURE_GRANTS });
  const audit = createAuditLog({ now });
  const docStore = createDocStoreFixture({
    '/research/docs/source.md': 'CONFIDENTIAL_SOURCE_EXCERPT: solar efficiency is 24.2%.',
    '/research/briefs/draft.md': '# Draft Brief\nInitial notes.',
    '/apps/notes/journal.md': 'Mounted note body: private journal.',
    '/research/expired/old.md': 'Expired scope file.',
    '/research/docs-secret/keys.md': 'SECRET_SIBLING_TEXT',
  });

  const dispatcher = createDispatcher({
    grants,
    audit,
    now,
    maxOutputBytes,
    isRootAvailable(target) {
      for (const root of unavailableRoots) {
        if (target === root || target.startsWith(`${root}/`)) return false;
      }
      return true;
    },
  });

  dispatcher.registerTool('doc.stat', {
    access: 'read',
    paths: (args) => [args.path],
    run: (args) => docStore.stat(args.path),
  });

  dispatcher.registerTool('doc.read', {
    access: 'read',
    paths: (args) => [args.path],
    run: async (args) => {
      const { bytes, meta } = await docStore.read(args.path, {
        start: args.start,
        end: args.end,
      });
      return {
        meta,
        text: new TextDecoder().decode(bytes),
      };
    },
  });

  dispatcher.registerTool('doc.write', {
    access: 'write',
    paths: (args) => [args.path],
    run: (args) =>
      docStore.write(args.path, args.content ?? '', {
        expectedRev: args.expectedRev,
        mime: args.mime,
      }),
  });

  return {
    grants,
    audit,
    docStore,
    dispatcher,
    mountedRoots,
    advanceTime(ms) {
      currentTime += ms;
      return currentTime;
    },
    setRootAvailable(root, available) {
      const norm = normalizePath(root);
      if (available) unavailableRoots.delete(norm);
      else unavailableRoots.add(norm);
    },
  };
}

export const AUTHORIZED_CASES = Object.freeze([
  Object.freeze({
    name: 'mcpReader reads canonical path inside granted root',
    tool: 'doc.read',
    caller: FIXTURE_CALLERS.mcpReader,
    args: { path: '/research/docs/./source.md' },
  }),
  Object.freeze({
    name: 'mcpWriter reads inside write-granted root',
    tool: 'doc.stat',
    caller: FIXTURE_CALLERS.mcpWriter,
    args: { path: '/research/briefs/draft.md' },
  }),
  Object.freeze({
    name: 'mcpWriter creates new file with expectedRev: null',
    tool: 'doc.write',
    caller: FIXTURE_CALLERS.mcpWriter,
    args: { path: '/research/briefs/new-brief.md', content: '# Summary', expectedRev: null },
  }),
  Object.freeze({
    name: 'workbench writes inside mounted /apps/notes root',
    tool: 'doc.write',
    caller: FIXTURE_CALLERS.workbench,
    args: { path: '/apps/notes/summary.md', content: 'Mounted write OK', expectedRev: null },
  }),
]);

export const DENIED_CASES = Object.freeze([
  Object.freeze({
    name: 'traversal attempt with .. is rejected as invalid_args',
    tool: 'doc.read',
    caller: FIXTURE_CALLERS.mcpReader,
    args: { path: '/research/docs/../docs-secret/keys.md' },
    expectedCode: 'invalid_args',
  }),
  Object.freeze({
    name: 'sibling prefix /research/docs-secret is denied',
    tool: 'doc.read',
    caller: FIXTURE_CALLERS.mcpReader,
    args: { path: '/research/docs-secret/keys.md' },
    expectedCode: 'denied',
  }),
  Object.freeze({
    name: 'read-only caller cannot write',
    tool: 'doc.write',
    caller: FIXTURE_CALLERS.mcpReader,
    args: { path: '/research/docs/source.md', content: 'overwrite' },
    expectedCode: 'denied',
  }),
  Object.freeze({
    name: 'expired grant returns expired',
    tool: 'doc.read',
    caller: FIXTURE_CALLERS.workbench,
    args: { path: '/research/expired/old.md' },
    expectedCode: 'expired',
  }),
  Object.freeze({
    name: 'caller in different workspace cannot use grant',
    tool: 'doc.read',
    caller: { ...FIXTURE_CALLERS.mcpReader, workspaceId: 'ws-other' },
    args: { path: '/research/docs/source.md' },
    expectedCode: 'denied',
  }),
  Object.freeze({
    name: 'ungranted caller is denied',
    tool: 'doc.stat',
    caller: FIXTURE_CALLERS.ungrantedMcp,
    args: { path: '/research/docs/source.md' },
    expectedCode: 'denied',
  }),
]);
