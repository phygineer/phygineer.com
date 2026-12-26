import { withStorageLock } from './storage-lock.js';
/*
 * Agent bridge, pairing state, and pairing dialog for Phygineer Web OS.
 * Pure constants and helpers have no DOM or IndexedDB access at import time,
 * so node:test can import this module directly.
 */
import { DESKTOP, isValidSlug } from './keys.js';
import {
  buildConfirmationPrompt,
  createActivityLog,
  getToolByName,
  hasAccessLevel,
  needsConfirmation,
  parseAppToolName,
  summarizeArgs,
  summarizeResult,
} from './agent-tools.js';

export const DESKTOP_ID_KEY = 'desktop:id';
// Agents this desktop trusts across visits (OAuth sign-in). Only grant ids live here: an agent's
// token is useless unless this desktop announces its grant, so removing one revokes it.
export const AGENT_GRANTS_KEY = 'desktop:agent-grants';
const GRANTS_CHANNEL = 'phy-agent-grants';
const GRANT_ID_RE = /^[A-Za-z0-9_-]{22,64}$/;
const MAX_GRANTS = 64;

export const ACCESS_LEVELS = Object.freeze([
  Object.freeze({
    id: 'view',
    label: 'View only',
    description: 'See open windows, layout, and available apps.',
  }),
  Object.freeze({
    id: 'use_apps',
    label: 'Use apps',
    description: 'View the desktop, open apps, and run app tools.',
  }),
  Object.freeze({
    id: 'full',
    label: 'Full control',
    description: 'Manage desktop, dock, windows, files, store, settings, and backups.',
  }),
]);

export const DEFAULT_ACCESS_LEVEL = 'view';

const ACCESS_LEVEL_MAP = new Map(ACCESS_LEVELS.map((level) => [level.id, level]));
const DESKTOP_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PAIR_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIR_CODE_LENGTH = 6;
const PAIR_CODE_RE = new RegExp(`^[${PAIR_CODE_ALPHABET}]{${PAIR_CODE_LENGTH}}$`);

/* -------------------------------------------------------------------------- */
/*                                Pure helpers                                */
/* -------------------------------------------------------------------------- */

export function isValidDesktopId(value) {
  return typeof value === 'string' && DESKTOP_ID_RE.test(value);
}

export function isValidAccessLevel(level) {
  return typeof level === 'string' && ACCESS_LEVEL_MAP.has(level);
}

export function getAccessLevelLabel(level) {
  return ACCESS_LEVEL_MAP.get(level)?.label || String(level ?? 'Unknown');
}

/**
 * Normalize a user-entered pairing code (strip spaces/hyphens, uppercase).
 * Returns the 6-character code or null when invalid.
 */
export function normalizePairingCode(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\s-]+/g, '').toUpperCase();
  return PAIR_CODE_RE.test(cleaned) ? cleaned : null;
}

/** Format a valid 6-character pairing code as ABC-DEF for display. */
export function formatPairingCode(raw) {
  const normalized = normalizePairingCode(raw);
  if (!normalized) return String(raw ?? '').trim().toUpperCase();
  return `${normalized.slice(0, 3)}-${normalized.slice(3)}`;
}

/** Validate pairing form input before sending to the server. */
export function validatePairingInput({ code, accessLevel = DEFAULT_ACCESS_LEVEL } = {}) {
  const normalized = normalizePairingCode(code);
  if (!normalized) {
    return { ok: false, error: 'Enter the 6-character pairing code shown by your agent.' };
  }
  if (!isValidAccessLevel(accessLevel)) {
    return { ok: false, error: 'Choose a valid access level.' };
  }
  return { ok: true, code: normalized, accessLevel };
}

/** Generate a random UUID v4 identifier. */
export function createDesktopId(randomUuidFn = null) {
  if (typeof randomUuidFn === 'function') {
    return String(randomUuidFn()).toLowerCase();
  }
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID().toLowerCase();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** A random 128-bit grant id, base64url. */
export function createGrantId() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Keep only well-formed grants: { grant_id, agent_name, access_level, granted_at }. */
export function sanitizeGrantList(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const g of raw) {
    if (!g || typeof g !== 'object' || !GRANT_ID_RE.test(g.grant_id ?? '') || seen.has(g.grant_id)) continue;
    if (!isValidAccessLevel(g.access_level)) continue;
    seen.add(g.grant_id);
    out.push({
      grant_id: g.grant_id,
      agent_name: typeof g.agent_name === 'string' && g.agent_name.trim() ? g.agent_name.trim().slice(0, 80) : 'MCP agent',
      access_level: g.access_level,
      granted_at: typeof g.granted_at === 'string' ? g.granted_at : null,
      ...(typeof g.workspace_id === 'string' && g.workspace_id ? {
        workspace_id: g.workspace_id,
        roots: Array.isArray(g.roots) ? g.roots.filter((root) => typeof root === 'string') : [],
      } : {}),
    });
    if (out.length >= MAX_GRANTS) break;
  }
  return out;
}

export async function loadGrants(store) {
  if (!store || typeof store.get !== 'function') return [];
  try {
    return sanitizeGrantList(await store.get(DESKTOP, AGENT_GRANTS_KEY));
  } catch {
    return [];
  }
}

export async function saveGrants(store, grants) {
  if (!store || typeof store.set !== 'function') throw new Error('Storage is unavailable.');
  await store.set(DESKTOP, AGENT_GRANTS_KEY, sanitizeGrantList(grants));
}

/** Tell other tabs of this desktop that the trusted agents changed. */
function broadcastGrantsChanged() {
  try {
    const channel = new BroadcastChannel(GRANTS_CHANNEL);
    channel.postMessage({ type: 'grants-changed' });
    channel.close();
  } catch {
    /* No BroadcastChannel: the open desktop picks the change up on its next connect. */
  }
}

function createTabId() {
  return `tab-${createDesktopId().replace(/-/g, '').slice(0, 20)}`;
}

/**
 * Load this desktop's random UUID v4 from IndexedDB (desktop store),
 * or generate and save one on first run.
 */
export function getOrCreateDesktopId(store, options = {}) {
  return withStorageLock('desktop-id', () => loadOrCreateDesktopId(store, options));
}

async function loadOrCreateDesktopId(store, { randomUuidFn = null } = {}) {
  if (store && typeof store.get === 'function') {
    try {
      const existing = await store.get(DESKTOP, DESKTOP_ID_KEY);
      if (isValidDesktopId(existing)) {
        return existing.toLowerCase();
      }
    } catch {
      /* Generate a new id below. */
    }
  }

  const nextId = createDesktopId(randomUuidFn);
  if (store && typeof store.set === 'function') {
    try {
      await store.set(DESKTOP, DESKTOP_ID_KEY, nextId);
    } catch {
      /* Non-fatal: keep running with the in-memory id for this visit. */
    }
  }
  return nextId;
}

// The bridge token proves a reloaded tab is the desktop agents paired with.
// sessionStorage keeps it for this tab only and drops it when the tab closes.
const TOKEN_KEY_PREFIX = 'phy-bridge-token:';

function readSavedToken(desktopId) {
  try {
    return globalThis.sessionStorage?.getItem(TOKEN_KEY_PREFIX + desktopId) || null;
  } catch {
    return null;
  }
}

function saveToken(desktopId, token) {
  try {
    if (token) globalThis.sessionStorage?.setItem(TOKEN_KEY_PREFIX + desktopId, token);
  } catch {
    /* Storage can be unavailable; agents then need pairing again after a reload. */
  }
}

/** Shorten a desktop id for display in Settings (never the secret bridge token). */
export function shortDesktopId(desktopId) {
  if (!isValidDesktopId(desktopId)) return '—';
  return desktopId.slice(0, 8);
}

/** Parse a JSON SSE event payload safely. */
export function parseSseJson(raw) {
  try {
    return JSON.parse(String(raw));
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/*                              Bridge controller                             */
/* -------------------------------------------------------------------------- */

/**
 * Create the browser-side bridge between this open desktop and /mcp/bridge.
 */
export function createAgentBridge({
  store = null,
  activityLog = null,
  EventSourceImpl = typeof EventSource !== 'undefined' ? EventSource : null,
  fetchImpl = typeof fetch !== 'undefined' ? (...args) => fetch(...args) : null,
  randomUuidFn = null,
  onPairRequest = null,
  onToolCall = null,
  onWindowActivity = null,
  onChange = null,
} = {}) {
  const tabId = createTabId();
  const listeners = new Set();
  const log = activityLog || createActivityLog();
  const activeCounts = new Map(); // window slug -> active call count
  const callAborts = new Map(); // call id -> AbortController (the server gave up waiting)

  let desktopId = null;
  let token = null;
  let source = null;
  let started = false;
  let stopped = false;
  let openApps = [];
  let lastSyncedKey = '';

  const state = {
    desktopId: null,
    status: 'disconnected', // 'disconnected' | 'connecting' | 'connected' | 'replaced'
    connected: false,
    replaced: false,
    pairedAgents: [],
    trustedAgents: [],
    pendingRequest: null,
    activeWindows: {},
    error: null,
  };

  function normalizeOpenApps(slugs) {
    if (!Array.isArray(slugs)) return [];
    const seen = new Set();
    const out = [];
    for (const raw of slugs) {
      if (typeof raw !== 'string') continue;
      const slug = raw.trim().toLowerCase();
      if (!isValidSlug(slug) || seen.has(slug)) continue;
      seen.add(slug);
      out.push(slug);
    }
    out.sort();
    return out;
  }

  function snapshot() {
    return {
      desktopId: state.desktopId,
      status: state.status,
      connected: state.connected,
      replaced: state.replaced,
      pairedAgents: state.pairedAgents.map((a) => ({ ...a })),
      trustedAgents: state.trustedAgents.map((a) => ({ ...a })),
      pendingRequest: state.pendingRequest ? { ...state.pendingRequest } : null,
      activeWindows: { ...state.activeWindows },
      error: state.error,
    };
  }

  function emit() {
    const snap = snapshot();
    if (typeof onChange === 'function') {
      try {
        onChange(snap);
      } catch {
        /* Keep listeners isolated. */
      }
    }
    for (const listener of [...listeners]) {
      try {
        listener(snap);
      } catch {
        /* Keep listeners isolated. */
      }
    }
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

  async function postJson(url, payload) {
    if (typeof fetchImpl !== 'function') {
      return { ok: false, status: 0, data: { error: 'Network unavailable in this environment.' } };
    }
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      let data = null;
      if (res.status !== 204) {
        try {
          data = await res.json();
        } catch {
          data = null;
        }
      }
      return { ok: res.ok, status: res.status, data };
    } catch {
      return { ok: false, status: 0, data: { error: 'Could not reach the server.' } };
    }
  }

  function setWindowActive(windowId, agentName, delta) {
    if (!windowId) return;
    const nextCount = Math.max(0, (activeCounts.get(windowId) || 0) + delta);
    if (nextCount === 0) {
      activeCounts.delete(windowId);
      delete state.activeWindows[windowId];
    } else {
      activeCounts.set(windowId, nextCount);
      state.activeWindows[windowId] = {
        active: true,
        count: nextCount,
        agentName: agentName || 'Agent',
      };
    }
    if (typeof onWindowActivity === 'function') {
      try {
        onWindowActivity(windowId, nextCount > 0 ? state.activeWindows[windowId] : null);
      } catch {
        /* Isolate listener errors. */
      }
    }
    emit();
  }

  function clearAllWindowActivity() {
    if (activeCounts.size === 0) return;
    const ids = [...activeCounts.keys()];
    activeCounts.clear();
    state.activeWindows = {};
    if (typeof onWindowActivity === 'function') {
      for (const id of ids) {
        try {
          onWindowActivity(id, null);
        } catch {
          /* Isolate listener errors. */
        }
      }
    }
    emit();
  }

  function findAgentName(sessionId) {
    const found = state.pairedAgents.find((a) => a.session_id === sessionId);
    return found?.agent_name || 'MCP agent';
  }

  function inferTargetWindow(payload) {
    if (payload.app_slug) return payload.app_slug;
    const parsedApp = parseAppToolName(payload.tool);
    if (parsedApp) return parsedApp.slug;
    if (
      typeof payload.tool === 'string' &&
      payload.tool.startsWith('windows.') &&
      payload.input &&
      typeof payload.input === 'object'
    ) {
      const target = payload.input.id || payload.input.slug;
      if (typeof target === 'string' && target.trim()) return target.trim();
    }
    if (payload.tool === 'apps.open' && typeof payload.input?.slug === 'string') {
      return payload.input.slug.trim();
    }
    return null;
  }

  async function pushOpenApps(force = false) {
    if (!desktopId || !token || !state.connected) return false;
    const key = openApps.join(',');
    if (!force && key === lastSyncedKey) return true;
    const res = await postJson('/mcp/bridge/windows', {
      desktop: desktopId,
      token,
      open_apps: openApps,
    });
    if (res.ok) {
      lastSyncedKey = key;
      return true;
    }
    return false;
  }

  function syncOpenApps(slugs) {
    openApps = normalizeOpenApps(slugs);
    if (state.connected && desktopId && token) {
      return pushOpenApps(false);
    }
    return Promise.resolve(false);
  }

  async function handleCall(payload) {
    if (!payload || payload.id == null || !desktopId || !token) return;
    const startedAt = Date.now();
    const toolName = typeof payload.tool === 'string' && payload.tool ? payload.tool : payload.method || 'unknown';
    const agentName = findAgentName(payload.session_id);
    const targetWindow = inferTargetWindow(payload);
    const argsForLog = payload.input !== undefined ? payload.input : payload.args;

    if (targetWindow) {
      setWindowActive(targetWindow, agentName, +1);
    }

    let body;
    let status = 'ok';
    let resultSummary = '';
    if (typeof onToolCall !== 'function') {
      const message = 'Agent tool execution is not configured in this shell yet.';
      body = { desktop: desktopId, token, id: payload.id, error: message };
      status = 'error';
      resultSummary = summarizeResult(null, message);
    } else {
      const abort = typeof AbortController === 'function' ? new AbortController() : null;
      if (abort) callAborts.set(String(payload.id), abort);
      try {
        const result = await onToolCall(payload, { agentName, signal: abort?.signal ?? null });
        body = { desktop: desktopId, token, id: payload.id, result: result ?? null };
        resultSummary = summarizeResult(result, null);
      } catch (err) {
        const message = err?.message || 'Tool call failed.';
        body = { desktop: desktopId, token, id: payload.id, error: message };
        status = err?.code === 'USER_CANCELLED' ? 'cancelled' : 'error';
        resultSummary = summarizeResult(null, message);
      } finally {
        callAborts.delete(String(payload.id));
      }
    }

    if (targetWindow) {
      setWindowActive(targetWindow, agentName, -1);
    }

    log.add({
      time: startedAt,
      tool: toolName,
      argsSummary: summarizeArgs(argsForLog),
      resultSummary,
      status,
      durationMs: Date.now() - startedAt,
      agentName,
      sessionId: payload.session_id || null,
      appSlug: payload.app_slug || parseAppToolName(toolName)?.slug || null,
    });

    await postJson('/mcp/bridge', body);
  }

  /** Send this desktop's trusted agents to the server; it routes their calls only after this. */
  async function announceGrants() {
    state.trustedAgents = await loadGrants(store);
    if (!desktopId || !token || !state.connected) {
      emit();
      return false;
    }
    const res = await postJson('/mcp/bridge/grants', {
      desktop: desktopId,
      token,
      grants: state.trustedAgents,
    });
    if (res.ok && Array.isArray(res.data?.paired_agents)) {
      state.pairedAgents = res.data.paired_agents;
    }
    emit();
    return res.ok;
  }

  /** Stop trusting one agent (or all, with no id): it loses access at once. */
  async function removeGrant(grantId = null) {
    const current = await loadGrants(store);
    const next = grantId ? current.filter((g) => g.grant_id !== grantId) : [];
    try {
      await saveGrants(store, next);
    } catch (err) {
      return { ok: false, error: err?.message || 'Could not update trusted agents.' };
    }
    broadcastGrantsChanged();
    await announceGrants();
    return { ok: true, removed: current.length - next.length };
  }

  let grantsChannel = null;
  function listenForGrantChanges() {
    if (grantsChannel || typeof BroadcastChannel !== 'function') return;
    try {
      grantsChannel = new BroadcastChannel(GRANTS_CHANNEL);
      grantsChannel.unref?.(); // Node only: don't keep tests alive.
      grantsChannel.onmessage = (event) => {
        if (event.data?.type === 'grants-changed' && !stopped) void announceGrants();
      };
    } catch {
      grantsChannel = null;
    }
  }

  function closeSource() {
    if (source) {
      try {
        source.close();
      } catch {
        /* Ignore close errors. */
      }
      source = null;
    }
  }

  async function start() {
    if (started && !stopped) return desktopId;
    started = true;
    stopped = false;

    desktopId = await getOrCreateDesktopId(store, { randomUuidFn });
    state.desktopId = desktopId;
    state.trustedAgents = await loadGrants(store);
    listenForGrantChanges();
    state.replaced = false;
    state.error = null;

    if (typeof EventSourceImpl !== 'function') {
      state.status = 'disconnected';
      state.connected = false;
      emit();
      return desktopId;
    }

    state.status = 'connecting';
    emit();

    const openAppsParam = openApps.length > 0 ? `&open_apps=${encodeURIComponent(openApps.join(','))}` : '';
    const url = `/mcp/bridge?desktop=${encodeURIComponent(desktopId)}&tab=${encodeURIComponent(tabId)}${openAppsParam}`;
    const es = new EventSourceImpl(url);
    source = es;

    es.addEventListener('hello', async (event) => {
      const data = parseSseJson(event.data);
      if (!data || stopped) return;
      const previousToken = token || readSavedToken(desktopId);
      token = data.token || null;
      saveToken(desktopId, token);
      state.connected = true;
      state.replaced = false;
      state.status = 'connected';
      state.error = null;
      state.pairedAgents = Array.isArray(data.paired_agents) ? data.paired_agents : [];
      lastSyncedKey = '';
      // Paired agents stay with this desktop only once it proves it is the same
      // one, using the token of its previous connection.
      if (data.resume_required) {
        emit();
        const agents = await resumeBridge(previousToken);
        if (stopped || token !== data.token) return;
        state.pairedAgents = agents;
      }
      if (openApps.length > 0) {
        void pushOpenApps(true);
      }
      await announceGrants();
    });

    es.addEventListener('pair_request', (event) => {
      const data = parseSseJson(event.data);
      if (!data || stopped) return;
      const req = {
        agent_name: typeof data.agent_name === 'string' && data.agent_name.trim()
          ? data.agent_name.trim()
          : 'MCP agent',
        expires_at: data.expires_at || null,
      };
      state.pendingRequest = req;
      emit();
      if (typeof onPairRequest === 'function') {
        try {
          onPairRequest(req);
        } catch {
          /* Non-fatal. */
        }
      }
    });

    es.addEventListener('paired', (event) => {
      const data = parseSseJson(event.data);
      if (!data || !data.session_id || stopped) return;
      const next = state.pairedAgents.filter((a) => a.session_id !== data.session_id);
      next.push(data);
      state.pairedAgents = next;
      state.pendingRequest = null;
      emit();
    });

    es.addEventListener('revoked', (event) => {
      const data = parseSseJson(event.data);
      if (!data || !data.session_id || stopped) return;
      state.pairedAgents = state.pairedAgents.filter((a) => a.session_id !== data.session_id);
      if (state.pairedAgents.length === 0) {
        clearAllWindowActivity();
      }
      emit();
    });

    es.addEventListener('replaced', (event) => {
      const data = parseSseJson(event.data);
      stopped = true;
      state.connected = false;
      state.replaced = true;
      state.status = 'replaced';
      state.error = data?.reason || 'This desktop was opened in another tab.';
      token = null;
      closeSource();
      clearAllWindowActivity();
      emit();
    });

    es.addEventListener('cancel', (event) => {
      const data = parseSseJson(event.data);
      if (data?.id != null) callAborts.get(String(data.id))?.abort();
    });

    es.addEventListener('call', (event) => {
      const data = parseSseJson(event.data);
      if (!data || stopped) return;
      void handleCall(data);
    });

    es.addEventListener('error', () => {
      if (stopped || state.replaced) return;
      state.connected = false;
      state.status = 'connecting';
      emit();
    });

    return desktopId;
  }

  async function resumeBridge(previousToken) {
    if (!fetchImpl || !desktopId || !token) return [];
    try {
      const res = await fetchImpl('/mcp/bridge/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ desktop: desktopId, token, previous_token: previousToken || '' }),
      });
      const body = await res.json().catch(() => null);
      return res.ok && Array.isArray(body?.paired_agents) ? body.paired_agents : [];
    } catch {
      return [];
    }
  }

  function stop() {
    stopped = true;
    closeSource();
    try {
      grantsChannel?.close();
    } catch {
      /* Ignore. */
    }
    grantsChannel = null;
    token = null;
    state.connected = false;
    clearAllWindowActivity();
    if (!state.replaced) {
      state.status = 'disconnected';
    }
    emit();
  }

  async function approvePairing({ code, accessLevel = DEFAULT_ACCESS_LEVEL, workspace = null } = {}) {
    const check = validatePairingInput({ code, accessLevel });
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
    if (!desktopId || !token) {
      return { ok: false, error: 'Desktop bridge is not connected yet. Try again in a moment.' };
    }
    const res = await postJson('/mcp/pair/approve', {
      desktop: desktopId,
      token,
      code: check.code,
      access_level: check.accessLevel,
      ...(workspace ? { workspace_id: workspace.id, roots: workspace.roots } : {}),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: res.data?.error || 'Could not approve pairing code.',
        code: res.data?.code || null,
      };
    }
    const agent = res.data?.agent || null;
    if (agent?.session_id) {
      const next = state.pairedAgents.filter((a) => a.session_id !== agent.session_id);
      next.push(agent);
      state.pairedAgents = next;
    }
    state.pendingRequest = null;
    emit();
    return { ok: true, agent };
  }

  async function revokeAgent(sessionId = null) {
    if (!desktopId || !token) {
      return { ok: false, error: 'Desktop bridge is not connected.' };
    }
    const payload = { desktop: desktopId, token };
    if (sessionId) payload.session_id = sessionId;
    const res = await postJson('/mcp/pair/revoke', payload);
    if (!res.ok) {
      return { ok: false, error: res.data?.error || 'Could not revoke agent access.' };
    }
    if (sessionId) {
      state.pairedAgents = state.pairedAgents.filter((a) => a.session_id !== sessionId);
    } else {
      state.pairedAgents = [];
    }
    if (state.pairedAgents.length === 0) {
      clearAllWindowActivity();
    }
    emit();
    return { ok: true, revoked: res.data?.revoked ?? 0 };
  }

  /** The safety button: drop code-paired agents and stop trusting every signed-in agent. */
  async function revokeAll() {
    const [codeResult, grantResult] = await Promise.all([revokeAgent(null), removeGrant(null)]);
    if (!grantResult.ok) return grantResult;
    return codeResult.ok ? codeResult : { ok: true, revoked: grantResult.removed };
  }

  function dismissPairRequest() {
    if (!state.pendingRequest) return;
    state.pendingRequest = null;
    emit();
  }

    return {
    start,
    stop,
    approvePairing,
    revokeAgent,
    revokeAll,
    removeGrant,
    announceGrants,
    syncOpenApps,
    dismissPairRequest,
    getState: snapshot,
    subscribe,
    activityLog: log,
  };
}

/* -------------------------------------------------------------------------- */
/*                               Pairing dialog                               */
/* -------------------------------------------------------------------------- */

let activePairDialog = null;

/**
 * Show the modal dialog asking the user to enter an agent's pairing code
 * and choose an access level. Reuses an open dialog instead of stacking.
 */
export function showPairingDialog({
  agentName = 'MCP agent',
  workspaceName = null,
  onApprove,
  onDismiss = null,
} = {}) {
  if (typeof document === 'undefined') return null;

  if (activePairDialog) {
    activePairDialog.updateAgentName(agentName);
    activePairDialog.focusInput();
    return activePairDialog;
  }

  const prevFocus = document.activeElement;
  const headingId = `os-pair-title-${Math.random().toString(36).slice(2, 8)}`;
  const descId = `os-pair-desc-${Math.random().toString(36).slice(2, 8)}`;

  const backdrop = document.createElement('div');
  backdrop.className = 'os-modal-backdrop';
  backdrop.setAttribute('role', 'presentation');

  const dialog = document.createElement('div');
  dialog.className = 'os-modal os-pair-modal';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', headingId);
  dialog.setAttribute('aria-describedby', descId);

  const heading = document.createElement('h2');
  heading.id = headingId;
  heading.className = 'os-modal-title';
  heading.textContent = 'Pair an agent';

  const desc = document.createElement('p');
  desc.id = descId;
  desc.className = 'os-modal-desc';

  function setDesc(name) {
    const label = typeof name === 'string' && name.trim() ? name.trim() : 'An agent';
    desc.textContent = `${label} is requesting access to ${workspaceName ? 'workspace “' + workspaceName + '”' : 'this desktop'}. Enter the pairing code it gave you and choose an access level.`;
  }
  setDesc(agentName);

  const form = document.createElement('form');
  form.className = 'os-pair-form';
  form.noValidate = true;

  const codeField = document.createElement('label');
  codeField.className = 'os-pair-field';

  const codeLabel = document.createElement('span');
  codeLabel.className = 'os-pair-label';
  codeLabel.textContent = 'Pairing code';

  const codeInput = document.createElement('input');
  codeInput.type = 'text';
  codeInput.className = 'os-pair-code-input';
  codeInput.placeholder = 'ABC-DEF';
  codeInput.maxLength = 10;
  codeInput.autocomplete = 'off';
  codeInput.spellcheck = false;
  codeInput.setAttribute('aria-label', 'Pairing code');
  codeInput.addEventListener('input', () => {
    codeInput.value = codeInput.value.toUpperCase();
  });

  codeField.append(codeLabel, codeInput);

  const levelGroup = document.createElement('fieldset');
  levelGroup.className = 'os-pair-levels';

  const levelLegend = document.createElement('legend');
  levelLegend.className = 'os-pair-label';
  levelLegend.textContent = 'Access level';
  levelGroup.append(levelLegend);

  let selectedLevel = DEFAULT_ACCESS_LEVEL;
  const radioName = `os-pair-level-${Math.random().toString(36).slice(2, 8)}`;

  for (const level of ACCESS_LEVELS) {
    const option = document.createElement('label');
    option.className = 'os-pair-level-option';

    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = radioName;
    radio.value = level.id;
    radio.checked = level.id === DEFAULT_ACCESS_LEVEL;
    radio.addEventListener('change', () => {
      if (radio.checked) selectedLevel = level.id;
    });

    const textWrap = document.createElement('span');
    textWrap.className = 'os-pair-level-text';

    const title = document.createElement('span');
    title.className = 'os-pair-level-title';
    title.textContent = level.label;

    const hint = document.createElement('span');
    hint.className = 'os-pair-level-desc';
    hint.textContent = level.description;

    textWrap.append(title, hint);
    option.append(radio, textWrap);
    levelGroup.append(option);
  }

  const errorEl = document.createElement('p');
  errorEl.className = 'os-pair-error';
  errorEl.setAttribute('role', 'alert');
  errorEl.hidden = true;

  const actions = document.createElement('div');
  actions.className = 'os-modal-actions';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'os-btn os-btn-ghost';
  cancelBtn.textContent = 'Cancel';

  const approveBtn = document.createElement('button');
  approveBtn.type = 'submit';
  approveBtn.className = 'os-btn os-btn-primary';
  approveBtn.textContent = 'Approve pairing';

  actions.append(cancelBtn, approveBtn);
  form.append(codeField, levelGroup, errorEl, actions);
  dialog.append(heading, desc, form);
  backdrop.append(dialog);
  document.body.append(backdrop);

  let closed = false;
  let submitting = false;

  const cleanup = (didDismiss = false) => {
    if (closed) return;
    closed = true;
    if (activePairDialog === handle) {
      activePairDialog = null;
    }
    window.removeEventListener('keydown', onKeyDown, true);
    backdrop.remove();
    if (prevFocus && typeof prevFocus.focus === 'function') {
      try {
        prevFocus.focus();
      } catch {
        /* Element may have been removed. */
      }
    }
    if (didDismiss && typeof onDismiss === 'function') {
      onDismiss();
    }
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cleanup(true);
    }
  };

  window.addEventListener('keydown', onKeyDown, true);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) cleanup(true);
  });
  cancelBtn.addEventListener('click', () => cleanup(true));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;
    errorEl.hidden = true;
    errorEl.textContent = '';

    const check = validatePairingInput({ code: codeInput.value, accessLevel: selectedLevel });
    if (!check.ok) {
      errorEl.textContent = check.error;
      errorEl.hidden = false;
      codeInput.focus();
      return;
    }

    if (typeof onApprove !== 'function') {
      cleanup(false);
      return;
    }

    submitting = true;
    approveBtn.disabled = true;
    try {
      const res = await onApprove({ code: check.code, accessLevel: check.accessLevel });
      if (res?.ok) {
        cleanup(false);
      } else {
        errorEl.textContent = res?.error || 'Could not approve pairing code.';
        errorEl.hidden = false;
        codeInput.focus();
      }
    } catch (err) {
      errorEl.textContent = err?.message || 'Could not approve pairing code.';
      errorEl.hidden = false;
    } finally {
      submitting = false;
      approveBtn.disabled = false;
    }
  });

  const handle = {
    close: () => cleanup(false),
    updateAgentName: (name) => setDesc(name),
    focusInput: () => codeInput.focus(),
  };
  activePairDialog = handle;

  codeInput.focus();
  return handle;
}

/* -------------------------------------------------------------------------- */
/*                    Sign-in consent (OAuth ?connect=...)                     */
/* -------------------------------------------------------------------------- */

/** Read the sealed consent request from a URL search string, or null. */
export function parseConnectRequest(search) {
  try {
    const value = new URLSearchParams(search).get('connect');
    return value && /^[A-Za-z0-9_-]{20,8192}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Show the "Connect an agent" dialog. Resolves with { accessLevel } on approve, { declined: true }
 * on decline, or null when closed without a choice.
 */
export function showConnectDialog({ agentName = 'An agent', redirectHost = '', linkToCopy = '', workspace = null } = {}) {
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const headingId = `os-connect-title-${Math.random().toString(36).slice(2, 8)}`;

    const backdrop = document.createElement('div');
    backdrop.className = 'os-modal-backdrop';
    backdrop.setAttribute('role', 'presentation');

    const dialog = document.createElement('div');
    dialog.className = 'os-modal os-pair-modal';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', headingId);

    const heading = document.createElement('h2');
    heading.id = headingId;
    heading.className = 'os-modal-title';
    heading.textContent = `Connect ${agentName}?`;

    const desc = document.createElement('p');
    desc.className = 'os-modal-desc';
    desc.textContent =
      `${agentName} wants to use the Phygineer desktop in this browser. It stays connected until you remove it ` +
      'in Settings → Agents. What it reads passes through phygineer.com and goes to the agent’s provider.' +
      (redirectHost ? ` After you choose, you go back to ${redirectHost}.` : '');

    const form = document.createElement('form');
    form.className = 'os-pair-form';
    form.noValidate = true;

    const levelGroup = document.createElement('fieldset');
    levelGroup.className = 'os-pair-levels';
    const legend = document.createElement('legend');
    legend.className = 'os-pair-label';
    legend.textContent = 'Access level';
    levelGroup.append(legend);
    let selectedLevel = DEFAULT_ACCESS_LEVEL;
    const radioName = `os-connect-level-${Math.random().toString(36).slice(2, 8)}`;
    for (const level of ACCESS_LEVELS) {
      const option = document.createElement('label');
      option.className = 'os-pair-level-option';
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = radioName;
      radio.value = level.id;
      radio.checked = level.id === DEFAULT_ACCESS_LEVEL;
      radio.addEventListener('change', () => {
        if (radio.checked) selectedLevel = level.id;
      });
      const textWrap = document.createElement('span');
      textWrap.className = 'os-pair-level-text';
      const title = document.createElement('span');
      title.className = 'os-pair-level-title';
      title.textContent = level.label;
      const hint = document.createElement('span');
      hint.className = 'os-pair-level-desc';
      hint.textContent = level.description;
      textWrap.append(title, hint);
      option.append(radio, textWrap);
      levelGroup.append(option);
    }

    const elsewhere = document.createElement('p');
    elsewhere.className = 'os-pair-level-desc';
    elsewhere.textContent = 'Is your Phygineer desktop in another browser? Copy this link and open it there instead. ';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'os-btn os-btn-sm os-btn-ghost';
    copyBtn.textContent = 'Copy link';
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(linkToCopy);
        copyBtn.textContent = 'Copied';
      } catch {
        copyBtn.textContent = 'Copy failed';
      }
    });
    if (linkToCopy) elsewhere.append(copyBtn);

    const errorEl = document.createElement('p');
    errorEl.className = 'os-pair-error';
    errorEl.setAttribute('role', 'alert');
    errorEl.hidden = true;

    const actions = document.createElement('div');
    actions.className = 'os-modal-actions';
    const declineBtn = document.createElement('button');
    declineBtn.type = 'button';
    declineBtn.className = 'os-btn os-btn-ghost';
    declineBtn.textContent = 'Decline';
    const approveBtn = document.createElement('button');
    approveBtn.type = 'submit';
    approveBtn.className = 'os-btn os-btn-primary';
    approveBtn.textContent = 'Connect';
    actions.append(declineBtn, approveBtn);

    const scope = document.createElement('input');
    scope.type = 'checkbox';
    scope.checked = Boolean(workspace);
    if (workspace) {
      const label = document.createElement('label');
      label.className = 'os-pair-level-option';
      label.append(scope, document.createTextNode('Limit access to ' + workspace.name + ' (' + workspace.roots.join(', ') + ')'));
      form.append(label);
    }
    form.append(levelGroup, elsewhere, errorEl, actions);
    dialog.append(heading, desc, form);
    backdrop.append(dialog);
    document.body.append(backdrop);

    let closed = false;
    const finish = (value) => {
      if (closed) return;
      closed = true;
      window.removeEventListener('keydown', onKeyDown, true);
      backdrop.remove();
      try {
        prevFocus?.focus?.();
      } catch {
        /* Element may be gone. */
      }
      resolve(value);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    declineBtn.addEventListener('click', () => finish({ declined: true }));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      finish({ accessLevel: selectedLevel, ...(scope.checked && workspace ? { workspace } : {}) });
    });
    approveBtn.focus();
  });
}

/**
 * Handle an agent's sign-in: ask the user, save the grant in this browser's desktop, then send
 * the browser back to the agent. Returns false when the user stays on the desktop (closed the
 * dialog, or something failed), so the caller can start the desktop normally.
 */
export async function runConnectFlow({
  store,
  request,
  workspace = null,
  fetchImpl = (...args) => fetch(...args),
  navigate = (url) => window.location.assign(url),
  notify = () => {},
} = {}) {
  const postJson = async (url, body) => {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { ok: res.ok, data: await res.json().catch(() => ({})) };
  };

  let info;
  try {
    const res = await fetchImpl(`/mcp/oauth/request?request=${encodeURIComponent(request)}`);
    info = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify(info.error || 'This connection request expired. Connect the agent again.');
      return false;
    }
  } catch {
    notify('Could not reach phygineer.com to connect the agent.');
    return false;
  }

  const choice = await showConnectDialog({
    agentName: info.agent_name || 'An agent',
    redirectHost: info.redirect_host,
    workspace,
    linkToCopy: typeof window !== 'undefined' ? window.location.href : '',
  });
  if (!choice) return false;

  if (choice.declined) {
    const res = await postJson('/mcp/oauth/deny', { request }).catch(() => ({ ok: false, data: {} }));
    if (res.ok && res.data.redirect) {
      navigate(res.data.redirect);
      return true;
    }
    notify(res.data.error || 'Could not send your answer to the agent.');
    return false;
  }

  const desktopId = await getOrCreateDesktopId(store);
  const grant = {
    grant_id: createGrantId(),
    agent_name: info.agent_name || 'MCP agent',
    access_level: choice.accessLevel,
    granted_at: new Date().toISOString(),
    ...(choice.workspace ? { workspace_id: choice.workspace.id, roots: choice.workspace.roots } : {}),
  };
  const before = await loadGrants(store);
  try {
    // Save first: the server's answer is only useful once this desktop trusts the grant.
    await saveGrants(store, [...before, grant]);
  } catch {
    notify('Could not save the agent on this desktop, so it was not connected.');
    return false;
  }
  const res = await postJson('/mcp/oauth/approve', {
    request,
    desktop: desktopId,
    grant_id: grant.grant_id,
    access_level: grant.access_level,
    ...(grant.workspace_id ? { workspace_id: grant.workspace_id } : {}),
  }).catch(() => ({ ok: false, data: {} }));
  if (!res.ok || !res.data.redirect) {
    await saveGrants(store, before).catch(() => {});
    notify(res.data.error || 'Could not connect the agent.');
    return false;
  }
  broadcastGrantsChanged();
  navigate(res.data.redirect);
  return true;
}

/* -------------------------------------------------------------------------- */
/*                     Defense-in-depth tool call runner                      */
/* -------------------------------------------------------------------------- */

function cancelledError(message = 'Action cancelled by user.') {
  const err = new Error(message);
  err.code = 'USER_CANCELLED';
  return err;
}

/**
 * Create a pure-friendly dispatcher that verifies access levels and user
 * confirmation toggles before invoking OS handlers or app sim_call bridges.
 *
 * `handlers` maps static OS tool names (e.g. "desktop.get") to async (input, ctx) => result.
 * `callAppTool` handles dynamic `apps.<slug>.<tool>` calls via app-frame.js.
 */
export function createAgentCallRunner({
  getSettings = () => ({}),
  confirmFn = null,
  handlers = {},
  callAppTool = null,
  // (toolName, input) => true when the action would change nothing, so asking is pointless.
  skipConfirmation = null,
  dispatcher = null,
  resolveCaller = null,
  recheckAuth = null,
} = {}) {
  // An agent that retries while a dialog is open joins that dialog instead of opening another.
  const openPrompts = new Map();

  async function confirmOnce(key, prompt, signal) {
    let entry = openPrompts.get(key);
    if (!entry) {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      entry = { controller, waiters: 0, promise: null };
      entry.promise = Promise.resolve(confirmFn({ ...prompt, signal: controller?.signal ?? null })).finally(() => {
        if (openPrompts.get(key) === entry) openPrompts.delete(key);
      });
      openPrompts.set(key, entry);
    }
    entry.waiters += 1;
    let onAbort = null;
    const aborted = new Promise((resolve) => {
      if (!signal) return;
      onAbort = () => resolve('aborted');
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      const outcome = await Promise.race([entry.promise, aborted]);
      if (outcome === 'aborted') {
        // Close the dialog only when no other call is still waiting on it.
        if (entry.waiters === 1) entry.controller?.abort();
        return false;
      }
      return outcome === true;
    } finally {
      entry.waiters -= 1;
      if (onAbort) signal.removeEventListener('abort', onAbort);
    }
  }

  return async function runAgentCall(payload, meta = {}) {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Malformed agent tool call.');
    }
    const toolName =
      typeof payload.tool === 'string' && payload.tool ? payload.tool : payload.method || '';
    const accessLevel = payload.access_level;
    const input = payload.input && typeof payload.input === 'object' ? payload.input : {};
    const agentName = meta.agentName || 'An agent';

    const staticTool = getToolByName(toolName);
    if (staticTool) {
      if (!hasAccessLevel(accessLevel, staticTool.minAccess)) {
        throw new Error(
          `Tool "${staticTool.name}" requires "${staticTool.minAccess}" access (this agent has "${accessLevel}").`,
        );
      }

      const settings = typeof getSettings === 'function' ? getSettings() : {};
      const pointless =
        typeof skipConfirmation === 'function' && skipConfirmation(staticTool.name, input) === true;
      let didConfirm = false;
      if (!pointless && needsConfirmation(staticTool, settings)) {
        if (typeof confirmFn !== 'function') {
          throw cancelledError('Confirmation required to run this action.');
        }
        const prompt = buildConfirmationPrompt(staticTool, input, { agentName });
        const key = `${staticTool.name}\u0000${JSON.stringify(input)}`;
        const approved = await confirmOnce(key, prompt, meta.signal || null);
        if (!approved) {
          throw cancelledError(`User declined "${staticTool.title || staticTool.name}".`);
        }
        didConfirm = true;
      }

      if (didConfirm && typeof recheckAuth === 'function') {
        const recheck = await recheckAuth(payload, meta);
        if (recheck === false || recheck?.ok === false) {
          const err = new Error(recheck?.message || 'Authorization was revoked before execution.');
          err.code = recheck?.code || 'denied';
          throw err;
        }
      }

      if (dispatcher && typeof dispatcher.getTool === 'function' && dispatcher.getTool(staticTool.name)) {
        const caller =
          typeof resolveCaller === 'function'
            ? resolveCaller(payload, meta)
            : meta.caller || null;
        const outcome = await dispatcher.dispatch({
          tool: staticTool.name,
          args: input,
          caller,
          signal: meta.signal || null,
        });
        if (!outcome.ok) {
          if (outcome.error.code === 'cancelled') {
            throw cancelledError(outcome.error.message);
          }
          const err = new Error(outcome.error.message);
          err.code = outcome.error.code;
          err.details = outcome.error.details;
          throw err;
        }
        return outcome.result;
      }

      const handler = Object.hasOwn(handlers, staticTool.name) ? handlers[staticTool.name] : null;
      if (typeof handler !== 'function') {
        throw new Error(`Tool "${staticTool.name}" is not implemented on this desktop.`);
      }
      return handler(input, { tool: staticTool, agentName, confirmed: true });
    }

    const parsedApp = parseAppToolName(toolName);
    if (parsedApp) {
      if (!hasAccessLevel(accessLevel, 'use_apps')) {
        throw new Error(
          `Tool "${toolName}" requires "use_apps" access (this agent has "${accessLevel}").`,
        );
      }
      if (typeof callAppTool !== 'function') {
        throw new Error(`App tool "${toolName}" cannot run on this desktop.`);
      }
      const method = payload.method || parsedApp.tool;
      const args = Array.isArray(payload.args) ? payload.args : [];
      return callAppTool(parsedApp.slug, method, args, {
        tool: toolName,
        input,
        agentName,
      });
    }

    throw new Error(`Unknown tool "${toolName}".`);
  };
}

/* -------------------------------------------------------------------------- */
/*                     Window badge & desktop-wide indicator                  */
/* -------------------------------------------------------------------------- */

/**
 * Update a window title bar's agent badge slot (created by wm.js).
 * Uses textContent only — never innerHTML.
 */
export function setWindowAgentBadge(slotEl, activity = null) {
  if (!slotEl || typeof document === 'undefined') return;
  slotEl.replaceChildren();
  if (!activity || !activity.active) {
    slotEl.removeAttribute('data-active');
    return;
  }

  const label =
    typeof activity.agentName === 'string' && activity.agentName.trim()
      ? activity.agentName.trim()
      : 'Agent';

  const badge = document.createElement('span');
  badge.className = 'os-win-agent-badge';
  badge.setAttribute('role', 'status');
  badge.setAttribute('aria-label', `${label} is driving this window`);
  badge.title = `${label} is driving this window`;

  const dot = document.createElement('span');
  dot.className = 'os-agent-dot';
  dot.setAttribute('aria-hidden', 'true');

  const text = document.createElement('span');
  text.className = 'os-win-agent-badge-text';
  text.textContent = label;

  badge.append(dot, text);
  slotEl.append(badge);
  slotEl.setAttribute('data-active', 'true');
}

/**
 * Mount the desktop-wide agent indicator pill with a Disconnect button.
 * Stays hidden when no agent is paired so the desktop stays minimalist.
 */
export function createAgentIndicator({
  agent,
  root = null,
  onOpenSettings = null,
} = {}) {
  if (!agent || typeof document === 'undefined') return null;

  const host = root || document.body;
  const bar = document.createElement('div');
  bar.className = 'os-agent-indicator';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Connected AI agent');
  bar.hidden = true;

  const dot = document.createElement('span');
  dot.className = 'os-agent-dot';
  dot.setAttribute('aria-hidden', 'true');

  const statusBtn = document.createElement('button');
  statusBtn.type = 'button';
  statusBtn.className = 'os-agent-indicator-status';
  statusBtn.title = 'Open Settings → Agents';
  statusBtn.addEventListener('click', () => {
    if (typeof onOpenSettings === 'function') onOpenSettings('agents');
  });

  const disconnectBtn = document.createElement('button');
  disconnectBtn.type = 'button';
  disconnectBtn.className = 'os-agent-indicator-disconnect';
  disconnectBtn.textContent = 'Disconnect';
  disconnectBtn.setAttribute('aria-label', 'Disconnect all paired agents');
  disconnectBtn.addEventListener('click', async () => {
    disconnectBtn.disabled = true;
    try {
      await agent.revokeAll();
    } finally {
      disconnectBtn.disabled = false;
    }
  });

  bar.append(dot, statusBtn, disconnectBtn);
  host.append(bar);

  function render() {
    const info = agent.getState();
    const paired = Array.isArray(info.pairedAgents) ? info.pairedAgents : [];
    if (paired.length === 0) {
      bar.hidden = true;
      bar.classList.remove('is-busy');
      return;
    }
    const isBusy = Object.keys(info.activeWindows || {}).length > 0;
    bar.hidden = false;
    bar.classList.toggle('is-busy', isBusy);

    if (paired.length === 1) {
      const name = paired[0].agent_name || 'MCP agent';
      statusBtn.textContent = isBusy ? `${name} active` : `${name} connected`;
    } else {
      statusBtn.textContent = isBusy
        ? `${paired.length} agents · active`
        : `${paired.length} agents connected`;
    }
  }

  const unsubscribe = typeof agent.subscribe === 'function' ? agent.subscribe(render) : () => {};
  render();

  return {
    element: bar,
    destroy() {
      unsubscribe();
      bar.remove();
    },
  };
}
