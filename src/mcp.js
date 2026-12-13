import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import inject from 'light-my-request';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { ICON_NAMES } from '../public/icons.js';
import { extractBearerToken, loginPocketBaseAdmin } from './auth.js';

/**
 * MCP endpoint (Streamable HTTP, stateless) for managing categories and experiments.
 *
 * Clients authenticate with `Authorization: Bearer <MCP_API_KEY>`; the endpoint is off when
 * MCP_API_KEY is unset. Tools call this app's own /rest API in-process so every rule
 * (validation, codes, bundle backups) is shared with the admin UI. Those calls carry a
 * PocketBase superuser token obtained from POCKETBASE_ADMIN_EMAIL / POCKETBASE_ADMIN_PASSWORD,
 * falling back to ADMIN_API_KEY (which cannot store upload backups in PocketBase).
 */

function keysMatch(given, expected) {
  const a = Buffer.from(String(given));
  const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

function tokenExpiry(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return typeof payload.exp === 'number' ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

/** Caches a PocketBase superuser token and signs in again shortly before it expires. */
export function createAdminSession({ email, password, loginAdmin = loginPocketBaseAdmin }) {
  let token = '';
  let expiresAt = 0;
  let pending = null;

  async function signIn() {
    const session = await loginAdmin({ identity: email, password });
    token = session.token;
    // Tokens without a readable exp are reused for 10 minutes.
    expiresAt = tokenExpiry(token) || Date.now() + 10 * 60_000;
    return token;
  }

  return {
    get enabled() {
      return Boolean(email && password);
    },
    async token({ fresh = false } = {}) {
      if (!fresh && token && Date.now() < expiresAt - 60_000) return token;
      pending ??= signIn().finally(() => {
        pending = null;
      });
      return pending;
    },
  };
}

const text = (value) => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});
const fail = (message) => ({ ...text(message), isError: true });

const categoryFields = {
  title: z.string().optional().describe('Display title, e.g. "Classical & Quantum Mechanics"'),
  slug: z.string().optional().describe('URL slug; derived from name when left out on create'),
  description: z.string().nullable().optional(),
  icon: z.string().optional().describe(`Built-in icon name, one of: ${ICON_NAMES.join(', ')}. An image URL or /path also works.`),
  accent: z.string().optional().describe('Accent colour, e.g. #22c55e'),
  sort_order: z.number().int().optional(),
  enabled: z.boolean().optional().describe('false hides the category and all its experiments'),
};

const experimentFields = {
  name: z.string().optional().describe('Code like PHY-04; auto-assigned on create when left out'),
  title: z.string().optional(),
  slug: z.string().optional().describe('URL slug; derived from title when left out on create'),
  summary: z.string().nullable().optional(),
  icon: z.string().optional().describe(`Built-in icon name, one of: ${ICON_NAMES.join(', ')}. An image URL or /path also works.`),
  status: z.enum(['active', 'draft', 'archived']).optional(),
  difficulty: z.enum(['foundational', 'intermediate', 'advanced']).optional(),
  equation: z.string().nullable().optional().describe('Headline equation shown on the card'),
  sort_order: z.number().int().optional(),
  enabled: z.boolean().optional().describe('false hides the experiment from the public site'),
};

const categoryRef = z
  .union([z.number().int().positive(), z.string().min(1)])
  .describe('Category id or slug');

const listFilter = {
  q: z.string().optional().describe('Search text'),
  category: z.string().optional().describe('Category slug'),
  visibility: z.enum(['visible', 'hidden']).optional(),
  status: z.enum(['active', 'draft', 'archived']).optional(),
  difficulty: z.enum(['foundational', 'intermediate', 'advanced']).optional(),
};

function buildServer(call) {
  const server = new McpServer({ name: 'phygineer-site', version: '1.0.0' });
  const destructive = { destructiveHint: true, idempotentHint: true };
  const readOnly = { readOnlyHint: true };

  const json = async (method, path, body) => {
    const res = await call(method, path, body === undefined ? {} : { json: body });
    if (res.status === 204) return text({ ok: true });
    const payload = await res.json().catch(() => ({}));
    return res.ok ? text(payload) : fail(`${res.status}: ${payload.error ?? 'Request failed'}`);
  };

  async function resolveCategoryId(ref) {
    if (typeof ref === 'number') return ref;
    if (/^\d+$/.test(ref)) return Number(ref);
    const res = await call('GET', `/categories/${encodeURIComponent(ref)}?include_hidden=1`);
    if (!res.ok) return null;
    return (await res.json()).id;
  }

  // Categories
  server.registerTool(
    'list_categories',
    {
      title: 'List categories',
      description: 'List all categories (topics), including hidden ones, with experiment counts.',
      inputSchema: { q: z.string().optional().describe('Search text') },
      annotations: readOnly,
    },
    ({ q }) => json('GET', `/categories?include_hidden=1&q=${encodeURIComponent(q ?? '')}`),
  );

  server.registerTool(
    'get_category',
    {
      title: 'Get category',
      description: 'Get one category by id or slug.',
      inputSchema: { category: categoryRef },
      annotations: readOnly,
    },
    ({ category }) => json('GET', `/categories/${encodeURIComponent(category)}?include_hidden=1`),
  );

  server.registerTool(
    'create_category',
    {
      title: 'Create category',
      description: 'Create a category (topic).',
      inputSchema: {
        name: z.string().describe('Short name, e.g. "Physics"'),
        ...categoryFields,
        title: z.string().describe('Display title'),
      },
    },
    (input) => json('POST', '/categories', input),
  );

  server.registerTool(
    'update_category',
    {
      title: 'Update category',
      description: 'Change any fields of a category; only the fields given are updated.',
      inputSchema: { id: z.number().int().positive(), name: z.string().optional(), ...categoryFields },
      annotations: { idempotentHint: true },
    },
    ({ id, ...fields }) => json('PATCH', `/categories/${id}`, fields),
  );

  server.registerTool(
    'delete_category',
    {
      title: 'Delete category',
      description: 'Permanently delete a category AND every experiment in it, with their uploaded files.',
      inputSchema: { id: z.number().int().positive() },
      annotations: destructive,
    },
    ({ id }) => json('DELETE', `/categories/${id}`),
  );

  // Experiments
  server.registerTool(
    'list_experiments',
    {
      title: 'List experiments',
      description: 'List experiments, including hidden ones. Paginated (limit up to 100).',
      inputSchema: {
        ...listFilter,
        page: z.number().int().positive().optional(),
        limit: z.number().int().positive().max(100).optional(),
      },
      annotations: readOnly,
    },
    (filter) => {
      const params = new URLSearchParams({ include_hidden: '1' });
      for (const [key, value] of Object.entries(filter)) if (value !== undefined) params.set(key, String(value));
      return json('GET', `/experiments?${params}`);
    },
  );

  server.registerTool(
    'get_experiment',
    {
      title: 'Get experiment',
      description: 'Get one experiment by id or slug.',
      inputSchema: { experiment: z.union([z.number().int().positive(), z.string().min(1)]).describe('Id or slug') },
      annotations: readOnly,
    },
    ({ experiment }) => json('GET', `/experiments/${encodeURIComponent(experiment)}?include_hidden=1`),
  );

  server.registerTool(
    'create_experiment',
    {
      title: 'Create experiment',
      description:
        'Create an experiment in a category. Add its simulation afterwards with upload_simulation.',
      inputSchema: { category: categoryRef, ...experimentFields, title: z.string() },
    },
    async ({ category, ...fields }) => {
      const categoryId = await resolveCategoryId(category);
      if (!categoryId) return fail(`Category "${category}" not found`);
      return json('POST', '/experiments', { ...fields, category_id: categoryId });
    },
  );

  server.registerTool(
    'update_experiment',
    {
      title: 'Update experiment',
      description: 'Change any fields of an experiment, including moving it to another category.',
      inputSchema: { id: z.number().int().positive(), category: categoryRef.optional(), ...experimentFields },
      annotations: { idempotentHint: true },
    },
    async ({ id, category, ...fields }) => {
      if (category !== undefined) {
        const categoryId = await resolveCategoryId(category);
        if (!categoryId) return fail(`Category "${category}" not found`);
        fields.category_id = categoryId;
      }
      return json('PATCH', `/experiments/${id}`, fields);
    },
  );

  server.registerTool(
    'delete_experiment',
    {
      title: 'Delete experiment',
      description: 'Permanently delete an experiment and its uploaded simulation files.',
      inputSchema: { id: z.number().int().positive() },
      annotations: destructive,
    },
    ({ id }) => json('DELETE', `/experiments/${id}`),
  );

  server.registerTool(
    'bulk_experiments',
    {
      title: 'Bulk show / hide / delete experiments',
      description:
        'Apply show, hide or delete to experiments given by ids, or to every experiment matching a filter.',
      inputSchema: {
        action: z.enum(['show', 'hide', 'delete']),
        ids: z.array(z.number().int().positive()).optional(),
        filter: z.object(listFilter).optional(),
      },
      annotations: { destructiveHint: true },
    },
    ({ action, ids, filter }) => {
      if (!ids && !filter) return fail('Provide ids or filter');
      return json('POST', '/experiments/bulk', ids ? { action, ids } : { action, filter });
    },
  );

  // Simulations and zips
  server.registerTool(
    'upload_simulation',
    {
      title: 'Upload simulation',
      description:
        'Set the interactive simulation of an experiment: either a single self-contained HTML page (html), or a base64 .zip containing index.html and its assets (zip_base64). Replaces any previous upload.',
      inputSchema: {
        id: z.number().int().positive(),
        html: z.string().optional(),
        zip_base64: z.string().optional(),
      },
    },
    async ({ id, html, zip_base64: zip }) => {
      if (!html === !zip) return fail('Provide exactly one of html or zip_base64');
      const body = html !== undefined ? Buffer.from(html, 'utf8') : Buffer.from(zip, 'base64');
      const res = await call('PUT', `/experiments/${id}/bundle`, {
        raw: body,
        headers: {
          'Content-Type': html !== undefined ? 'text/html' : 'application/zip',
          'X-Filename': html !== undefined ? 'index.html' : 'bundle.zip',
        },
      });
      const payload = await res.json().catch(() => ({}));
      return res.ok ? text(payload) : fail(`${res.status}: ${payload.error ?? 'Upload failed'}`);
    },
  );

  server.registerTool(
    'remove_simulation',
    {
      title: 'Remove simulation',
      description: 'Remove the uploaded simulation files from an experiment (the experiment stays).',
      inputSchema: { id: z.number().int().positive() },
      annotations: destructive,
    },
    ({ id }) => json('DELETE', `/experiments/${id}/bundle`),
  );

  server.registerTool(
    'import_experiment_zip',
    {
      title: 'Import experiment zip',
      description:
        'Import a base64 .zip with experiment.json (and optionally index.html + assets). Creates the experiment, or updates the one with the same slug.',
      inputSchema: {
        zip_base64: z.string(),
        category: z.string().optional().describe('Category id or slug; overrides the manifest'),
      },
    },
    async ({ zip_base64: zip, category }) => {
      const query = category ? `?category=${encodeURIComponent(category)}` : '';
      const res = await call('POST', `/experiments/import${query}`, {
        raw: Buffer.from(zip, 'base64'),
        headers: { 'Content-Type': 'application/zip' },
      });
      const payload = await res.json().catch(() => ({}));
      return res.ok ? text(payload) : fail(`${res.status}: ${payload.error ?? 'Import failed'}`);
    },
  );

  server.registerTool(
    'export_experiment_zip',
    {
      title: 'Export experiment zip',
      description: 'Export an experiment (experiment.json plus simulation files) as a base64 .zip.',
      inputSchema: { id: z.number().int().positive() },
      annotations: readOnly,
    },
    async ({ id }) => {
      const res = await call('GET', `/experiments/${id}/export`);
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        return fail(`${res.status}: ${payload.error ?? 'Export failed'}`);
      }
      return text(Buffer.from(await res.arrayBuffer()).toString('base64'));
    },
  );

  return server;
}

const NO_BODY = new Set([204, 205, 304]);

/**
 * Send a request through the /rest app in-process and return a fetch-style Response. No socket
 * is opened: on Hostinger the app runs behind a server that takes over listen(), so a loopback
 * listener never comes up.
 */
async function dispatch(restApp, method, url, headers, payload) {
  const res = await inject(restApp, { method, url, headers, payload });
  return new Response(NO_BODY.has(res.statusCode) ? null : res.rawPayload, {
    status: res.statusCode,
    headers: res.headers,
  });
}

export function createMcpRouter({
  restApp,
  apiKey = process.env.MCP_API_KEY ?? '',
  adminEmail = process.env.POCKETBASE_ADMIN_EMAIL ?? '',
  adminPassword = process.env.POCKETBASE_ADMIN_PASSWORD ?? '',
  staticAdminKey = process.env.ADMIN_API_KEY ?? '',
  loginAdmin,
} = {}) {
  const router = express.Router();
  const session = createAdminSession({ email: adminEmail, password: adminPassword, loginAdmin });

  async function adminHeaders(fresh) {
    if (session.enabled) return { Authorization: `Bearer ${await session.token({ fresh })}` };
    if (staticAdminKey) return { 'X-API-Key': staticAdminKey };
    return {};
  }

  router.all('/mcp', async (req, res) => {
    if (!apiKey) {
      return res.status(503).json({ error: 'MCP is disabled: set MCP_API_KEY on the server' });
    }
    if (!keysMatch(extractBearerToken(req), apiKey)) {
      return res.status(401).json({ error: 'Invalid MCP API key' });
    }
    if (req.method !== 'POST') {
      return res.status(405).set('Allow', 'POST').json({ error: 'Method not allowed' });
    }

    const call = async (method, path, { json: body, raw, headers = {} } = {}) => {
      const send = async (fresh) => {
        const allHeaders = {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
          ...(await adminHeaders(fresh)),
        };
        const payload = raw ?? (body !== undefined ? JSON.stringify(body) : undefined);
        if (restApp) return dispatch(restApp, method, `/rest${path}`, allHeaders, payload);
        return fetch(`http://127.0.0.1:${req.socket.localPort}/rest${path}`, {
          method,
          headers: allHeaders,
          body: payload,
        });
      };
      let response = await send(false);
      if (response.status === 401 && session.enabled) response = await send(true);
      return response;
    };

    const server = buildServer(call);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      transport.close();
      server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error('MCP request failed', err);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
      }
    }
  });

  return router;
}
