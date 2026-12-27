import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  getOAuthProtectedResourceMetadataUrl,
  mcpAuthRouter,
} from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidTokenError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { scopeOfResource, scopePath } from './mcp-scopes.js';

/**
 * Durable agent pairing for Phygineer Web OS through the MCP authorization flow (OAuth 2.1 + PKCE).
 *
 * The server stores nothing. Everything it hands out (client ids, consent requests, authorization
 * codes, access and refresh tokens) is a small JSON record sealed with AES-256-GCM under a key
 * derived from one server secret, so it survives restarts and can't be read or forged.
 *
 * What makes a token usable is the desktop, not the server: each approval creates a random grant
 * id that the approving browser keeps in IndexedDB and announces whenever its bridge connects.
 * A call is only routed to a desktop that has announced the token's grant, so removing the grant
 * on the desktop revokes the agent at once, and a token minted for a desktop that never announces
 * its grant is useless.
 */

const KEY_INFO = 'phygineer-os-oauth-v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_SEALED_LENGTH = 8192;

export const GRANT_ID_RE = /^[A-Za-z0-9_-]{22,64}$/;
export const isGrantId = (value) => typeof value === 'string' && GRANT_ID_RE.test(value);

export const WORKSPACE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
export const isWorkspaceId = (value) => typeof value === 'string' && WORKSPACE_ID_RE.test(value);

/**
 * Seal and open typed records with AES-256-GCM. A record sealed as one type never opens as
 * another, and an expired record never opens.
 */
export function createSealer(secret, { now = () => Date.now() } = {}) {
  if (!secret || String(secret).length < 16) {
    throw new Error('The OAuth secret must be at least 16 characters.');
  }
  const key = Buffer.from(hkdfSync('sha256', Buffer.from(String(secret)), Buffer.alloc(0), KEY_INFO, 32));
  const nowSeconds = () => Math.floor(now() / 1000);

  function seal(type, payload, ttlSeconds = 0) {
    const body = { ...payload, t: type };
    if (ttlSeconds > 0) body.exp = nowSeconds() + ttlSeconds;
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(JSON.stringify(body), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64url');
  }

  function open(type, sealed) {
    if (typeof sealed !== 'string' || sealed.length > MAX_SEALED_LENGTH) return null;
    try {
      const raw = Buffer.from(sealed, 'base64url');
      if (raw.length <= IV_BYTES + TAG_BYTES) return null;
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES));
      decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      const json = Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
      const body = JSON.parse(json.toString('utf8'));
      if (!body || body.t !== type) return null;
      if (typeof body.exp === 'number' && body.exp < nowSeconds()) return null;
      return body;
    } catch {
      return null;
    }
  }

  return { seal, open };
}

/**
 * Find the server secret: OAUTH_SECRET if set, otherwise a random one created once and kept in
 * ~/.phygineer/oauth-secret (outside the deployed folder, so a deploy doesn't replace it).
 * If that file can't be written, a random secret is used for this run only, which means agents
 * have to reconnect after every restart.
 */
export function resolveOAuthSecret({
  env = process.env,
  file = path.join(os.homedir(), '.phygineer', 'oauth-secret'),
  log = console,
} = {}) {
  const fromEnv = String(env.OAUTH_SECRET ?? '').trim();
  if (fromEnv.length >= 16) return { secret: fromEnv, source: 'env' };
  if (fromEnv) log.warn?.('OAUTH_SECRET is shorter than 16 characters and was ignored.');

  try {
    if (existsSync(file)) {
      const saved = readFileSync(file, 'utf8').trim();
      if (saved.length >= 16) return { secret: saved, source: 'file' };
    }
    const created = randomBytes(32).toString('base64url');
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, `${created}\n`, { mode: 0o600 });
    return { secret: created, source: 'file' };
  } catch {
    log.warn?.(
      'OAUTH_SECRET is not set and no secret file could be written; agents must reconnect after each restart.',
    );
    return { secret: randomBytes(32).toString('base64url'), source: 'memory' };
  }
}

function cleanName(value, fallback = 'MCP agent') {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/\s+/g, ' ').trim().slice(0, 80);
  return cleaned || fallback;
}

/**
 * The OAuth provider and its routes. `hub` is the OS MCP hub; only `isValidAccessLevel` is
 * needed here, because approving never has to reach a desktop (see the module comment).
 */
export function createOsOAuth({
  secret,
  publicUrl = 'https://phygineer.com',
  isValidAccessLevel,
  now = () => Date.now(),
  accessTokenTtlSeconds = 24 * 60 * 60,
  refreshTokenTtlSeconds = 180 * 24 * 60 * 60,
  requestTtlSeconds = 10 * 60,
  codeTtlSeconds = 60,
  rateLimit = undefined,
} = {}) {
  const sealer = createSealer(secret, { now });
  const issuerUrl = new URL(publicUrl);
  issuerUrl.pathname = '/';
  const mcpUrl = new URL('/mcp', issuerUrl);
  const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(mcpUrl);
  const scopeUrl = (id) => new URL(scopePath(id), issuerUrl);
  const usedCodes = new Map(); // code nonce -> expiry (ms), so a code works only once per process

  function pruneUsedCodes() {
    const current = now();
    for (const [nonce, expiresAt] of usedCodes) {
      if (expiresAt <= current) usedCodes.delete(nonce);
    }
  }

  const clientsStore = {
    getClient(clientId) {
      const body = sealer.open('client', clientId);
      if (!body?.m) return undefined;
      return { ...body.m, client_id: clientId, token_endpoint_auth_method: 'none' };
    },
    registerClient(info) {
      const uris = Array.isArray(info.redirect_uris) ? info.redirect_uris.map(String) : [];
      if (uris.length === 0 || uris.length > 8 || uris.some((u) => u.length > 512)) {
        throw new InvalidClientMetadataError('Give between 1 and 8 redirect_uris of at most 512 characters.');
      }
      // Every client is public (PKCE, no client secret): a secret would have to be stored.
      const meta = {
        redirect_uris: uris,
        client_name: cleanName(info.client_name),
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      };
      const clientId = sealer.seal('client', { m: meta });
      return {
        ...meta,
        client_id: clientId,
        client_id_issued_at: info.client_id_issued_at ?? Math.floor(now() / 1000),
        token_endpoint_auth_method: 'none',
      };
    },
  };

  function issueTokens(grant) {
    const record = {
      c: grant.c,
      g: grant.g,
      d: grant.d,
      n: grant.n,
      l: grant.l,
      rs: grant.rs,
      ...(grant.w ? { w: grant.w } : {}),
    };
    return {
      access_token: sealer.seal('at', record, accessTokenTtlSeconds),
      token_type: 'Bearer',
      expires_in: accessTokenTtlSeconds,
      refresh_token: sealer.seal('rt', record, refreshTokenTtlSeconds),
    };
  }

  const provider = {
    clientsStore,

    async authorize(client, params, res) {
      const request = sealer.seal(
        'req',
        {
          c: client.client_id,
          n: cleanName(client.client_name),
          r: params.redirectUri,
          cc: params.codeChallenge,
          s: params.state,
          rs: params.resource?.href || mcpUrl.href,
        },
        requestTtlSeconds,
      );
      // The Web OS shows the consent dialog in the browser that holds the user's desktop.
      res.redirect(302, `/?connect=${encodeURIComponent(request)}`);
    },

    async challengeForAuthorizationCode(client, code) {
      const body = sealer.open('code', code);
      if (!body || body.c !== client.client_id) throw new InvalidGrantError('Invalid or expired authorization code.');
      return body.cc;
    },

    async exchangeAuthorizationCode(client, code, _codeVerifier, redirectUri) {
      const body = sealer.open('code', code);
      if (!body || body.c !== client.client_id) throw new InvalidGrantError('Invalid or expired authorization code.');
      if (redirectUri && redirectUri !== body.r) throw new InvalidGrantError('redirect_uri does not match.');
      pruneUsedCodes();
      if (usedCodes.has(body.k)) throw new InvalidGrantError('Authorization code was already used.');
      usedCodes.set(body.k, now() + codeTtlSeconds * 1000);
      return issueTokens(body);
    },

    async exchangeRefreshToken(client, refreshToken) {
      const body = sealer.open('rt', refreshToken);
      if (!body || body.c !== client.client_id) throw new InvalidGrantError('Invalid or expired refresh token.');
      return issueTokens(body);
    },

    async verifyAccessToken(token) {
      const body = sealer.open('at', token);
      if (!body) throw new InvalidTokenError('Invalid or expired access token.');
      return {
        token,
        clientId: body.c,
        scopes: [],
        expiresAt: body.exp,
        resource: body.rs ? new URL(body.rs) : undefined,
        extra: {
          grantId: body.g,
          desktopId: body.d,
          agentName: body.n,
          accessLevel: body.l,
          scope: scopeOfResource(body.rs),
          ...(body.w ? { workspaceId: body.w } : {}),
        },
      };
    },
  };

  /** What the consent dialog may show about a request: never the request's secrets. */
  function describeRequest(request) {
    const body = sealer.open('req', request);
    if (!body) return null;
    let redirectHost = '';
    try {
      redirectHost = new URL(body.r).host;
    } catch {
      return null;
    }
    const scope = scopeOfResource(body.rs);
    return {
      agent_name: body.n,
      redirect_host: redirectHost,
      expires_at: new Date(body.exp * 1000).toISOString(),
      ...(scope ? { scope } : {}),
    };
  }

  function redirectWith(body, params) {
    const target = new URL(body.r);
    for (const [k, v] of Object.entries(params)) target.searchParams.set(k, v);
    if (body.s) target.searchParams.set('state', body.s);
    return target.href;
  }

  /**
   * The user approved in the Web OS. The browser already saved `grantId` for `desktopId`; the
   * code it gets back carries both, and is useless unless that desktop announces the grant.
   */
  function approve({ request, desktopId, grantId, accessLevel, workspaceId = null, isDesktopId }) {
    const body = sealer.open('req', request);
    if (!body) return { ok: false, status: 410, error: 'expired_request', message: 'This connection request expired. Connect the agent again.' };
    if (!isDesktopId(desktopId)) return { ok: false, status: 400, error: 'invalid_desktop', message: 'Invalid desktop id.' };
    if (!isGrantId(grantId)) return { ok: false, status: 400, error: 'invalid_grant', message: 'Invalid grant id.' };
    if (!isValidAccessLevel(accessLevel)) {
      return { ok: false, status: 400, error: 'invalid_access_level', message: 'Invalid access level.' };
    }
    // An agent of a few apps never reaches the project's files, so there is nothing to limit.
    const cleanWorkspace = workspaceId == null || workspaceId === '' || scopeOfResource(body.rs) ? null : String(workspaceId).trim();
    if (cleanWorkspace !== null && !isWorkspaceId(cleanWorkspace)) {
      return { ok: false, status: 400, error: 'invalid_workspace', message: 'Invalid workspace id.' };
    }
    const code = sealer.seal(
      'code',
      {
        c: body.c,
        r: body.r,
        cc: body.cc,
        rs: body.rs,
        g: grantId,
        d: desktopId.toLowerCase(),
        n: body.n,
        l: accessLevel,
        ...(cleanWorkspace ? { w: cleanWorkspace } : {}),
        k: randomBytes(12).toString('base64url'),
      },
      codeTtlSeconds,
    );
    return { ok: true, status: 200, redirect: redirectWith(body, { code }) };
  }

  function deny({ request }) {
    const body = sealer.open('req', request);
    if (!body) return { ok: false, status: 410, error: 'expired_request', message: 'This connection request expired.' };
    return {
      ok: true,
      status: 200,
      redirect: redirectWith(body, { error: 'access_denied', error_description: 'The user declined.' }),
    };
  }

  /** Routes: OAuth endpoints at the root, plus the Web OS consent endpoints under /mcp/oauth. */
  function router({ isDesktopId, resolveScope = async () => null }) {
    const r = express.Router();
    r.use(
      mcpAuthRouter({
        provider,
        issuerUrl,
        resourceServerUrl: mcpUrl,
        resourceName: 'Phygineer Web OS',
        ...(rateLimit === false
          ? {
              authorizationOptions: { rateLimit: false },
              tokenOptions: { rateLimit: false },
              clientRegistrationOptions: { rateLimit: false },
            }
          : {}),
      }),
    );

    // Discovery for the smaller endpoints (see mcp-scopes.js).
    r.get(['/.well-known/oauth-protected-resource/:category/mcp', '/.well-known/oauth-protected-resource/:category/:app/mcp'], async (req, res, next) => {
      const scope = await resolveScope([req.params.category, req.params.app].filter(Boolean).join('/'));
      if (!scope) return next();
      return res.set('Access-Control-Allow-Origin', '*').json({
        resource: scopeUrl(scope.id).href,
        authorization_servers: [issuerUrl.href],
        resource_name: `Phygineer Web OS: ${scope.title}`,
      });
    });

    r.get('/mcp/oauth/request', async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const info = describeRequest(String(req.query.request ?? ''));
      if (!info) return res.status(410).json({ error: 'This connection request expired. Connect the agent again.' });
      if (!info.scope) return res.json(info);
      const scope = await resolveScope(info.scope);
      if (!scope) return res.status(410).json({ error: 'The apps this agent asked for are not available any more.' });
      return res.json({ ...info, scope_title: scope.title });
    });

    r.post('/mcp/oauth/approve', (req, res) => {
      res.set('Cache-Control', 'no-store');
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const result = approve({
        request: b.request,
        desktopId: String(b.desktop ?? ''),
        grantId: b.grant_id,
        accessLevel: b.access_level,
        workspaceId: b.workspace_id ?? b.workspaceId ?? null,
        isDesktopId,
      });
      if (!result.ok) return res.status(result.status).json({ error: result.message, code: result.error });
      return res.json({ ok: true, redirect: result.redirect });
    });

    r.post('/mcp/oauth/deny', (req, res) => {
      res.set('Cache-Control', 'no-store');
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const result = deny({ request: b.request });
      if (!result.ok) return res.status(result.status).json({ error: result.message, code: result.error });
      return res.json({ ok: true, redirect: result.redirect });
    });

    return r;
  }

  const bearer = requireBearerAuth({ verifier: provider, resourceMetadataUrl, expectedResource: mcpUrl });

  /** The same check for a smaller endpoint: only a token issued for exactly that address passes. */
  const bearerFor = (scopeId) => requireBearerAuth({
    verifier: provider,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(scopeUrl(scopeId)),
    expectedResource: scopeUrl(scopeId),
  });

  return { provider, router, bearer, bearerFor, describeRequest, approve, deny, mcpUrl, resourceMetadataUrl, sealer };
}
