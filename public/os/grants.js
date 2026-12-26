/*
 * Per-root capability grants with expiry and revocation for Phygineer Web OS.
 * Pure module: no DOM or IndexedDB access at import time.
 */
import { isWithinPath, normalizePath } from './fs.js';

export const GRANT_ACCESS_LEVELS = Object.freeze(['read', 'write']);

function accessSatisfies(granted, required) {
  if (required === 'read') return granted === 'read' || granted === 'write';
  if (required === 'write') return granted === 'write';
  return false;
}

function isGrantExpired(grant, nowMs) {
  return grant.expiresAt !== null && grant.expiresAt <= nowMs;
}

function cloneGrant(grant) {
  return {
    id: grant.id,
    callerId: grant.callerId,
    workspaceId: grant.workspaceId,
    root: grant.root,
    access: grant.access,
    expiresAt: grant.expiresAt,
    grantedAt: grant.grantedAt,
  };
}

/**
 * Create a per-root grant store with expiry and revocation.
 * Grant shape: { callerId, workspaceId, root, access: 'read' | 'write', expiresAt }
 */
export function createGrants({ now = () => Date.now(), initialGrants = [] } = {}) {
  const grants = new Map();
  let seq = 0;

  function makeKey(callerId, workspaceId, root) {
    return `${callerId}\u0000${workspaceId}\u0000${root}`;
  }

  function grant(input = {}) {
    if (!input || typeof input !== 'object') {
      throw new TypeError('grant() expects an options object.');
    }
    const {
      id = null,
      callerId,
      workspaceId,
      root,
      access = 'read',
      expiresAt = null,
    } = input;

    if (typeof callerId !== 'string' || !callerId.trim()) {
      throw new TypeError('grant() requires a non-empty callerId.');
    }
    if (typeof workspaceId !== 'string' || !workspaceId.trim()) {
      throw new TypeError('grant() requires a non-empty workspaceId.');
    }
    if (access !== 'read' && access !== 'write') {
      throw new TypeError(`grant() access must be "read" or "write", got "${String(access)}".`);
    }

    let normalizedExpiresAt = null;
    if (expiresAt !== null && expiresAt !== undefined) {
      if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || expiresAt < 0) {
        throw new TypeError('grant() expiresAt must be null or a non-negative finite timestamp.');
      }
      normalizedExpiresAt = expiresAt;
    }

    const normalizedRoot = normalizePath(root);
    const key = makeKey(callerId.trim(), workspaceId.trim(), normalizedRoot);
    const existing = grants.get(key);
    const record = {
      id: typeof id === 'string' && id.trim() ? id.trim() : existing?.id || `grant-${++seq}`,
      callerId: callerId.trim(),
      workspaceId: workspaceId.trim(),
      root: normalizedRoot,
      access,
      expiresAt: normalizedExpiresAt,
      grantedAt: now(),
    };
    grants.set(key, record);
    return cloneGrant(record);
  }

  function revoke(filter) {
    if (typeof filter === 'string') {
      const target = filter.trim();
      if (!target) return { revoked: 0 };
      let revoked = 0;
      for (const [key, g] of grants.entries()) {
        if (g.id === target || g.callerId === target) {
          grants.delete(key);
          revoked += 1;
        }
      }
      return { revoked };
    }

    if (!filter || typeof filter !== 'object') {
      throw new TypeError('revoke() expects a grant id, callerId, or filter object.');
    }

    if (filter.all === true) {
      const revoked = grants.size;
      grants.clear();
      return { revoked };
    }

    const hasId = typeof filter.id === 'string' && filter.id.trim().length > 0;
    const hasCaller = typeof filter.callerId === 'string' && filter.callerId.trim().length > 0;
    const hasWorkspace = typeof filter.workspaceId === 'string' && filter.workspaceId.trim().length > 0;
    const hasRoot = typeof filter.root === 'string' && filter.root.length > 0;
    const hasAccess = filter.access === 'read' || filter.access === 'write';

    if (!hasId && !hasCaller && !hasWorkspace && !hasRoot && !hasAccess) {
      throw new TypeError('revoke() requires at least one filter field or { all: true }.');
    }

    const normalizedRoot = hasRoot ? normalizePath(filter.root) : null;
    let revoked = 0;
    for (const [key, g] of grants.entries()) {
      if (hasId && g.id !== filter.id.trim()) continue;
      if (hasCaller && g.callerId !== filter.callerId.trim()) continue;
      if (hasWorkspace && g.workspaceId !== filter.workspaceId.trim()) continue;
      if (hasRoot && g.root !== normalizedRoot) continue;
      if (hasAccess && g.access !== filter.access) continue;
      grants.delete(key);
      revoked += 1;
    }
    return { revoked };
  }

  function list({ callerId = null, workspaceId = null, root = null, includeExpired = false } = {}) {
    const nowMs = now();
    const normalizedRoot = typeof root === 'string' && root.length > 0 ? normalizePath(root) : null;
    const out = [];
    for (const g of grants.values()) {
      if (callerId && g.callerId !== callerId) continue;
      if (workspaceId && g.workspaceId !== workspaceId) continue;
      if (normalizedRoot && g.root !== normalizedRoot) continue;
      if (!includeExpired && isGrantExpired(g, nowMs)) continue;
      out.push(cloneGrant(g));
    }
    return out;
  }

  function check({ caller, paths = [], access = 'read' } = {}) {
    if (!caller || typeof caller !== 'object' || typeof caller.id !== 'string' || !caller.id.trim()) {
      return {
        ok: false,
        code: 'denied',
        message: 'Missing or invalid caller identity.',
        details: {},
      };
    }
    if (typeof caller.workspaceId !== 'string' || !caller.workspaceId.trim()) {
      return {
        ok: false,
        code: 'denied',
        message: 'Missing or invalid caller workspaceId.',
        details: {},
      };
    }
    if (access !== 'read' && access !== 'write') {
      return {
        ok: false,
        code: 'invalid_args',
        message: `Invalid access mode "${String(access)}".`,
        details: { access },
      };
    }

    if (!Array.isArray(paths) || paths.length === 0) {
      return { ok: true, matchedGrants: [] };
    }

    const nowMs = now();
    const matchedGrants = [];

    for (const rawPath of paths) {
      const normPath = normalizePath(rawPath);
      const candidates = [];
      for (const g of grants.values()) {
        if (g.callerId !== caller.id || g.workspaceId !== caller.workspaceId) continue;
        if (isWithinPath(normPath, g.root)) {
          candidates.push(g);
        }
      }

      const active = candidates.filter((g) => !isGrantExpired(g, nowMs));
      const activeSatisfying = active
        .filter((g) => accessSatisfies(g.access, access))
        .sort((a, b) => b.root.length - a.root.length);

      if (activeSatisfying.length > 0) {
        matchedGrants.push(cloneGrant(activeSatisfying[0]));
        continue;
      }

      const expiredSatisfying = candidates
        .filter((g) => isGrantExpired(g, nowMs) && accessSatisfies(g.access, access))
        .sort((a, b) => b.root.length - a.root.length);

      if (expiredSatisfying.length > 0) {
        const exp = expiredSatisfying[0];
        return {
          ok: false,
          code: 'expired',
          message: `Grant for "${exp.root}" expired.`,
          details: {
            path: normPath,
            root: exp.root,
            expiredAt: exp.expiresAt,
            requiredAccess: access,
          },
        };
      }

      if (active.length > 0) {
        return {
          ok: false,
          code: 'denied',
          message: `Write access is not granted for "${normPath}".`,
          details: {
            path: normPath,
            root: active[0].root,
            grantedAccess: active[0].access,
            requiredAccess: access,
          },
        };
      }

      return {
        ok: false,
        code: 'denied',
        message: `Access denied for "${normPath}".`,
        details: {
          path: normPath,
          requiredAccess: access,
        },
      };
    }

    return { ok: true, matchedGrants };
  }

  for (const item of initialGrants) {
    grant(item);
  }

  return {
    grant,
    revoke,
    list,
    check,
  };
}
