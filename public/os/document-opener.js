/*
 * Host document opener. Files, Search, drops, Open With, and artifact links share this.
 * Opaque handles stay inside documents.js; this module only launches sessions.
 * Pure: no DOM or IndexedDB at import time.
 */
import { baseName, isWithinPath, normalizePath } from './fs.js';
import { matchFileHandlers } from './documents.js';
import { createOpenWithMemory, defaultAppForFile } from './files-ops.js';

export const OPENER_CODES = Object.freeze(['not-found', 'no-handler', 'denied', 'detached-mount']);

export class OpenerError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code);
    this.name = 'OpenerError';
    this.code = OPENER_CODES.includes(code) ? code : 'denied';
    if (extra.path) this.path = extra.path;
    if (extra.workspaceId) this.workspaceId = extra.workspaceId;
  }
}

function requirePath(raw) {
  try {
    const path = normalizePath(raw);
    if (path === '/') throw new OpenerError('not-found', 'A file path is required', { path });
    return path;
  } catch (err) {
    if (err instanceof OpenerError) throw err;
    throw new OpenerError('not-found', err?.message || 'Invalid path');
  }
}

function newSessionId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `sess:${globalThis.crypto.randomUUID()}`;
  }
  return `sess:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function workspaceAllows(workspace, path) {
  if (!workspace) return true;
  const roots = Array.isArray(workspace.roots) ? workspace.roots : [];
  if (!roots.length) return true;
  return roots.some((root) => isWithinPath(path, root));
}

/**
 * createDocumentOpener(deps) -> { openDocument, followMove, sessions }
 *
 * openDocument({ workspaceId, path, appId?, page?, line?, mode, placement })
 *   -> { sessionId, appId, revision }
 */
export function createDocumentOpener(deps = {}) {
  const {
    documents = null,
    docStore = null,
    fs = null,
    fileHandlers = null,
    workspaces = null,
    openInApp = null,
    isMounted = null,
    remember = createOpenWithMemory(),
  } = deps;

  const sessions = new Map();

  function resolveWorkspace(workspaceId) {
    if (!workspaceId || !workspaces) return workspaces?.getActive?.() || null;
    if (typeof workspaces.get === 'function') return workspaces.get(workspaceId);
    const list = typeof workspaces.list === 'function' ? workspaces.list() : [];
    return list.find((item) => item.id === workspaceId) || null;
  }

  async function statPath(path) {
    if (docStore && typeof docStore.stat === 'function') {
      try {
        return await docStore.stat(path);
      } catch (err) {
        if (err?.code === 'not_found' || err?.code === 'ENOENT') {
          throw new OpenerError('not-found', `File not found: ${path}`, { path });
        }
        if (err?.code === 'ELOCKED' || err?.code === 'unavailable' || err?.code === 'EACCES') {
          throw new OpenerError('detached-mount', err.message || 'Folder is detached', { path });
        }
        throw err;
      }
    }
    if (fs && typeof fs.stat === 'function') {
      const meta = await fs.stat(path).catch((err) => {
        if (err?.code === 'ENOENT') throw new OpenerError('not-found', `File not found: ${path}`, { path });
        throw err;
      });
      if (!meta) throw new OpenerError('not-found', `File not found: ${path}`, { path });
      return meta;
    }
    throw new OpenerError('not-found', `File not found: ${path}`, { path });
  }

  function pickApp(record, requestedAppId) {
    const extra = typeof fileHandlers?.list === 'function' ? fileHandlers.list() : [];
    const matched = matchFileHandlers(record, extra);
    const remembered = remember.recall?.(record);
    const suggested = defaultAppForFile(record);
    const requested = String(requestedAppId || '').trim();
    if (requested) {
      if (matched.some((item) => item.appId === requested) || suggested === requested || remembered === requested) {
        return requested;
      }
      if (extra.some((item) => item.appId === requested) || requested === suggested) return requested;
      return requested;
    }
    return remembered || matched[0]?.appId || suggested || null;
  }

  async function openDocument(input = {}) {
    const path = requirePath(input.path);
    const mode = input.mode === 'read' ? 'read' : 'readwrite';
    const placement = input.placement === 'split' || input.placement === 'window' ? input.placement : 'tab';
    const workspace = resolveWorkspace(input.workspaceId);
    if (input.workspaceId && !workspace) {
      throw new OpenerError('denied', 'Unknown workspace', { workspaceId: input.workspaceId, path });
    }
    if (workspace && !workspaceAllows(workspace, path)) {
      throw new OpenerError('denied', 'That file is outside this project', {
        workspaceId: workspace.id,
        path,
      });
    }
    if (typeof isMounted === 'function' && isMounted(path) === false) {
      throw new OpenerError('detached-mount', 'The disk folder for this file is disconnected', { path });
    }

    const meta = await statPath(path);
    const record = {
      path: meta.path || path,
      name: meta.name || baseName(meta.path || path),
      mime: meta.mime,
      size: meta.size,
      rev: meta.rev,
      type: meta.type || 'file',
    };
    if (record.type === 'folder') {
      throw new OpenerError('no-handler', 'Folders cannot be opened as documents', { path });
    }

    const appId = pickApp(record, input.appId);
    if (!appId) {
      throw new OpenerError('no-handler', `No app can open ${record.name}`, { path });
    }
    if (input.appId || remember.recall?.(record) || true) {
      remember.remember?.(record, appId);
    }

    const sessionId = newSessionId();
    let revision = record.rev ?? null;
    let handle = null;
    if (documents && typeof documents.open === 'function') {
      const opened = await documents.open(sessionId, record.path, mode);
      handle = opened.handle;
      revision = opened.rev ?? revision;
    }

    const session = {
      sessionId,
      appId,
      path: record.path,
      workspaceId: workspace?.id || input.workspaceId || null,
      mode,
      placement,
      page: Number.isInteger(input.page) ? input.page : undefined,
      line: Number.isInteger(input.line) ? input.line : undefined,
      revision,
      handle,
    };
    sessions.set(sessionId, session);

    if (typeof openInApp === 'function') {
      await openInApp({
        ...session,
        record,
      });
    }

    return { sessionId, appId, revision };
  }

  function followMove(fromPath, toPath) {
    const from = normalizePath(fromPath);
    const to = normalizePath(toPath);
    for (const session of sessions.values()) {
      if (session.path === from) session.path = to;
      else if (session.path.startsWith(`${from}/`)) {
        session.path = to + session.path.slice(from.length);
      }
    }
  }

  return {
    openDocument,
    followMove,
    getSession: (id) => sessions.get(id) || null,
    remember,
  };
}
