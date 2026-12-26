/*
 * Local document-opener fixture for lane W01.
 * Worker 2 owns public/os/document-opener.js. This module matches that contract
 * so Home and the project view can restore tabs before that lane lands.
 * Pure: no DOM or IndexedDB at import time.
 */

const APP_BY_EXT = Object.freeze({
  '.md': 'notes',
  '.txt': 'notes',
  '.pdf': 'pdf-studio',
  '.csv': 'sheets',
  '.tsv': 'sheets',
  '.html': 'code-studio',
  '.css': 'code-studio',
  '.js': 'code-studio',
  '.json': 'code-studio',
});

function extname(path) {
  const name = typeof path === 'string' ? path : '';
  const slash = name.lastIndexOf('/');
  const base = slash === -1 ? name : name.slice(slash + 1);
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}

export function inferAppId(path, fallback = 'notes') {
  return APP_BY_EXT[extname(path)] || fallback;
}

function sessionIdFor({ workspaceId, path, placement }) {
  const ws = typeof workspaceId === 'string' ? workspaceId : 'ws';
  const p = typeof path === 'string' ? path : '';
  const place = placement || 'tab';
  return `sess:${ws}:${place}:${p}`;
}

/**
 * openDocument({workspaceId,path,appId?,page?,line?,mode,placement})
 * resolves to {sessionId,appId,revision}. Never returns iframe handles.
 */
export async function openDocument(spec = {}) {
  const path = typeof spec.path === 'string' ? spec.path : '';
  if (!path) {
    const error = new Error('Document path is required');
    error.code = 'EINVAL';
    throw error;
  }
  const placement = spec.placement === 'split' || spec.placement === 'window' ? spec.placement : 'tab';
  const appId = typeof spec.appId === 'string' && spec.appId.trim()
    ? spec.appId.trim()
    : inferAppId(path);
  const revision = Number.isFinite(Number(spec.revision)) ? Math.max(1, Math.round(Number(spec.revision))) : 1;
  return {
    sessionId: sessionIdFor({ workspaceId: spec.workspaceId, path, placement }),
    appId,
    revision,
  };
}

export async function resolveOpenDocument() {
  try {
    const mod = await import('./document-opener.js');
    if (typeof mod.openDocument === 'function') return mod.openDocument;
  } catch {
    /* Worker 2 module is not in this worktree. */
  }
  return openDocument;
}
