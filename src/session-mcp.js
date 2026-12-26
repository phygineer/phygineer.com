import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

/**
 * Session MCP: turns an open experiment page into its own MCP server.
 *
 *   https://<site>/experiments/<slug>/s/<guid>
 *
 * is both the page (a browser GET for HTML) and an MCP endpoint (POST JSON-RPC, Streamable HTTP).
 * The page keeps an SSE stream open at …/bridge; each tool call is pushed down that stream, run
 * by the page against the simulation in its iframe (postMessage {sim_call, method, args}), and the
 * result comes back as a POST to …/bridge. The tools come from builtin-sims/<slug>/mcp.json.
 *
 * Nothing is stored: the server only holds, in memory, which GUID has an open page and the calls
 * waiting for it. A GUID nobody has open is simply offline. Sessions are anonymous; the GUID in
 * the URL is the only key, so anyone with the link can drive that page while it is open.
 *
 * The map lives in this process, so the site must run as a single Node process (as on Hostinger)
 * or route each GUID to the same one.
 */

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSION_PATH = /^\/experiments\/[^/]+\/s\/[^/]+(?:\/bridge)?\/?$/;
const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/;
const MAX_IMAGES = 8;

export const isSessionGuid = (value) => GUID.test(String(value ?? ''));
export const isSessionPath = (pathname) => SESSION_PATH.test(pathname);

export class SessionError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.code = code;
    if (details) this.details = details;
  }
}

function sameSecret(given, expected) {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * In-memory registry of open session pages, one page per GUID.
 *
 * Phones freeze background tabs and cut their connections (iOS does this as soon as you switch
 * apps), and a CDN may keep the server's half of a dead stream open, so a page often reconnects
 * before its old stream is noticed as gone. Each page load therefore sends a tab id: when the
 * same tab reconnects, calls still waiting are sent to it again, and when its stream closes the
 * session is held for a grace period, queueing new calls, in case the tab comes back. A page with
 * a different tab id takes the session over; the old page is told, and its waiting calls fail.
 */
/** The SSE payload for one call: what to run, plus the tool name and input for the page's log. */
function callEvent(id, waiting) {
  return { id, method: waiting.method, args: waiting.args, tool: waiting.tool, input: waiting.input };
}

export function createSessionHub({
  callTimeoutMs = 60_000,
  maxPending = 4,
  callsPerMinute = 120,
  keepAliveMs = 25_000,
  graceMs = 45_000,
} = {}) {
  const sessions = new Map();
  let seq = 0;

  const write = (conn, event, data) => {
    if (conn && !conn.res.writableEnded) conn.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  function closeConn(conn) {
    if (!conn) return;
    clearInterval(conn.keepAlive);
    if (!conn.res.writableEnded) conn.res.end();
  }

  function remove(session, reason) {
    clearTimeout(session.graceTimer);
    closeConn(session.conn);
    session.conn = null;
    for (const [, waiting] of session.pending) {
      clearTimeout(waiting.timer);
      waiting.reject(new SessionError('offline', reason));
    }
    session.pending.clear();
    if (sessions.get(session.guid) === session) sessions.delete(session.guid);
  }

  /**
   * Register an SSE response as the page for guid. hello(token) gives the first event's data;
   * calls still waiting for this tab are sent after it. Returns { token, detach }.
   */
  function attach(guid, slug, res, { tab = null, hello = () => ({}) } = {}) {
    let session = sessions.get(guid);
    const sameTab = Boolean(session && tab && session.tab === tab && session.slug === slug);
    if (session && !sameTab) {
      write(session.conn, 'replaced', { reason: 'This session was opened in another tab.' });
      remove(session, 'The session page was reopened in another tab; call the tool again.');
      session = null;
    }
    if (!session) {
      session = { guid, slug, tab, pending: new Map(), recent: [], lastCallAt: null, conn: null, graceTimer: null };
      sessions.set(guid, session);
    } else {
      clearTimeout(session.graceTimer);
      session.graceTimer = null;
      closeConn(session.conn); // the same tab's previous, dead stream
    }

    const conn = { res, keepAlive: setInterval(() => !res.writableEnded && res.write(': keep-alive\n\n'), keepAliveMs) };
    conn.keepAlive.unref?.();
    session.conn = conn;
    session.token = randomBytes(24).toString('base64url');
    session.connectedAt = Date.now();

    write(conn, 'hello', { token: session.token, ...hello(session.token) });
    for (const [id, waiting] of session.pending) write(conn, 'call', callEvent(id, waiting));

    return {
      token: session.token,
      detach() {
        if (session.conn !== conn) return; // already replaced by a newer stream
        clearInterval(conn.keepAlive);
        session.conn = null;
        if (!session.tab) return remove(session, 'The session page was closed.');
        // Hold the session (and its calls) in case the tab comes back, as phones do.
        session.graceTimer = setTimeout(() => remove(session, 'The session page was closed.'), graceMs);
        session.graceTimer.unref?.();
        return undefined;
      },
    };
  }

  /** Run method(...args) in the page that holds guid and resolve with its result. */
  /** meta: { tool, input } so the page can show what the model asked for. */
  function call(guid, slug, method, args, meta = {}) {
    const session = sessions.get(guid);
    if (!session || session.slug !== slug) {
      return Promise.reject(new SessionError('offline', 'The session page is not open.'));
    }

    const now = Date.now();
    session.recent = session.recent.filter((t) => now - t < 60_000);
    if (session.recent.length >= callsPerMinute) {
      return Promise.reject(new SessionError('rate', `Too many calls: at most ${callsPerMinute} a minute per session.`));
    }
    if (session.pending.size >= maxPending) {
      return Promise.reject(new SessionError('busy', `At most ${maxPending} calls can run at once in a session.`));
    }
    session.recent.push(now);
    session.lastCallAt = now;

    const id = `c${++seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        session.pending.delete(id);
        const away = session.conn ? '' : ' The page is in the background or offline; it must be in front to answer.';
        reject(new SessionError('timeout', `The page did not answer within ${Math.round(callTimeoutMs / 1000)} s.${away}`));
      }, callTimeoutMs);
      const waiting = { resolve, reject, timer, method, args, tool: meta.tool, input: meta.input };
      session.pending.set(id, waiting);
      // While the tab is away the call waits here and is sent when it reconnects.
      write(session.conn, 'call', callEvent(id, waiting));
    });
  }

  /** Deliver a page's reply. Returns 'ok', 'forbidden' (wrong token) or 'unknown' (no such call). */
  function settle(guid, token, id, reply) {
    const session = sessions.get(guid);
    if (!session || !sameSecret(token, session.token)) return 'forbidden';
    const waiting = session.pending.get(String(id));
    if (!waiting) return 'unknown';
    session.pending.delete(String(id));
    clearTimeout(waiting.timer);
    if (reply.error != null) waiting.reject(new SessionError('sim', String(reply.error)));
    else waiting.resolve(reply.result ?? null);
    return 'ok';
  }

  function status(guid) {
    const session = sessions.get(guid);
    if (!session) return { connected: false };
    return {
      connected: Boolean(session.conn),
      ...(session.conn ? {} : { waiting_for_page: true, note: 'The page dropped its connection (for example a phone tab in the background); calls are queued until it comes back.' }),
      experiment: session.slug,
      connected_since: new Date(session.connectedAt).toISOString(),
      last_call_at: session.lastCallAt ? new Date(session.lastCallAt).toISOString() : null,
      calls_running: session.pending.size,
    };
  }

  return { attach, call, settle, status, get size() { return sessions.size; } };
}

const text = (value) => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});
const fail = (message) => ({ ...text(message), isError: true });

/**
 * Turn a simulation result into MCP content. Image data URLs anywhere in the result (a bare
 * string, or a field such as observation.image) become image content the model can see, and are
 * replaced in the JSON by a short note.
 */
export function toToolContent(result) {
  if (typeof result === 'string') {
    const image = IMAGE_DATA_URL.exec(result);
    if (image) return [{ type: 'image', mimeType: image[1], data: image[2] }];
    return [{ type: 'text', text: result }];
  }

  const images = [];
  const strip = (value) => {
    if (typeof value === 'string') {
      const image = IMAGE_DATA_URL.exec(value);
      if (!image) return value;
      if (images.length >= MAX_IMAGES) return '[image omitted: too many images in one result]';
      images.push({ type: 'image', mimeType: image[1], data: image[2] });
      return `[image ${images.length} attached]`;
    }
    if (Array.isArray(value)) return value.map(strip);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, strip(v)]));
    }
    return value;
  };
  const json = strip(result === undefined ? null : result);
  return [{ type: 'text', text: JSON.stringify(json, null, 2) }, ...images];
}

/** Positional arguments for the simulation method, from the tool's input and its args list. */
function methodArgs(tool, input) {
  return tool.args.map((name) => (name === '$' ? input : input[name]));
}

async function serveMcp(server, req, res) {
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('Session MCP request failed', err);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
    }
  }
}

const notAllowed = (res) => res.status(405).set('Allow', 'POST').json({ error: 'Method not allowed' });

/**
 * Routes for session pages, their bridge and their MCP endpoints, plus the session helper MCP at
 * /mcp/sessions that lists MCP-enabled experiments and makes new session URLs.
 */
export function createSessionMcpRouter({ repo, builtinSims, hub = createSessionHub(), publicDir }) {
  const router = express.Router();

  /** The experiment and its manifest, when it is visible and MCP-enabled; otherwise null. */
  async function mcpExperiment(slug) {
    const exp = await repo.getExperiment(slug);
    if (!exp) return null;
    const manifest = builtinSims.mcp?.(exp.slug);
    return manifest ? { exp, manifest } : null;
  }

  const origin = (req) => `${req.protocol}://${req.get('host')}`;
  const sessionUrl = (req, slug, guid) => `${origin(req)}/experiments/${encodeURIComponent(slug)}/s/${guid}`;

  /** Resolve :slug and :guid, or answer 404 and return null. */
  async function resolveSession(req, res) {
    const guid = String(req.params.guid);
    const found = isSessionGuid(guid) ? await mcpExperiment(req.params.slug) : null;
    if (!found) {
      res.status(404).json({ error: 'Not found' });
      return null;
    }
    return { ...found, guid: guid.toLowerCase() };
  }

  function buildSessionServer(req, { exp, manifest, guid }) {
    const url = sessionUrl(req, exp.slug, guid);
    const server = new Server(
      { name: `phygineer-${exp.slug}`, title: `${exp.title} (live session)`, version: '1.0.0' },
      {
        capabilities: { tools: {} },
        instructions: [
          `This MCP server is one live session of "${exp.title}" on phygineer.com, running in a browser tab at ${url}.`,
          'Tools work only while that page is open; if a tool reports the session is offline, ask the person to open the URL in a browser and keep the tab open.',
          manifest.instructions,
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    );

    const tools = [
      ...manifest.tools.map((tool) => ({
        name: tool.name,
        ...(tool.title ? { title: tool.title } : {}),
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: { readOnlyHint: tool.readOnly, openWorldHint: false },
      })),
      {
        name: 'session_status',
        title: 'Session status',
        description: 'Whether the session page is open in a browser right now, and its URL.',
        inputSchema: { type: 'object', properties: {} },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
    ];

    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const input = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      if (params.name === 'session_status') {
        return text({ url, experiment: exp.slug, title: exp.title, ...hub.status(guid) });
      }
      const tool = manifest.tools.find((t) => t.name === params.name);
      if (!tool) return fail(`Unknown tool "${params.name}".`);
      try {
        const result = await hub.call(guid, exp.slug, tool.method, methodArgs(tool, input), { tool: tool.name, input });
        return { content: toToolContent(result) };
      } catch (err) {
        if (err.code === 'offline') {
          return fail(`${err.message} Ask the person to open ${url} in a browser and keep the tab open, then try again.`);
        }
        return fail(err.message);
      }
    });
    return server;
  }

  // The session URL: the page for browsers, the MCP endpoint for clients.
  router.get('/experiments/:slug/s/:guid', async (req, res, next) => {
    try {
      const session = await resolveSession(req, res);
      if (!session) return undefined;
      // MCP clients may open a GET stream for server messages; this server sends none.
      if (req.accepts(['text/html', 'text/event-stream']) === 'text/event-stream') return notAllowed(res);
      return res.sendFile(path.join(publicDir, 'experiment.html'), {
        headers: {
          'Cache-Control': 'no-store',
          // Keep the GUID out of Referer headers sent to other sites.
          'Referrer-Policy': 'no-referrer',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/experiments/:slug/s/:guid', async (req, res, next) => {
    try {
      const session = await resolveSession(req, res);
      if (!session) return undefined;
      return serveMcp(buildSessionServer(req, session), req, res);
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/experiments/:slug/s/:guid', (_req, res) => notAllowed(res));

  // The page's side: an SSE stream of tool calls...
  router.get('/experiments/:slug/s/:guid/bridge', async (req, res, next) => {
    try {
      const found = await resolveSession(req, res);
      if (!found) return undefined;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        // Ask proxies (nginx, Passenger) not to buffer the stream.
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders?.();
      res.write('retry: 2000\n\n');
      // One id per page load, so a reconnecting tab gets its waiting calls back.
      const tab = /^[A-Za-z0-9-]{8,64}$/.test(String(req.query.tab ?? '')) ? String(req.query.tab) : null;
      const handle = hub.attach(found.guid, found.exp.slug, res, {
        tab,
        hello: () => ({
          experiment: found.exp.slug,
          url: sessionUrl(req, found.exp.slug, found.guid),
          tools: found.manifest.tools.map((t) => t.name),
        }),
      });
      req.on('close', () => handle.detach());
      return undefined;
    } catch (err) {
      return next(err);
    }
  });

  // ...and its replies.
  router.post('/experiments/:slug/s/:guid/bridge', (req, res) => {
    const guid = String(req.params.guid).toLowerCase();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (!isSessionGuid(guid) || body.id == null) return res.status(400).json({ error: 'Bad request' });
    const outcome = hub.settle(guid, body.token, body.id, body);
    if (outcome === 'forbidden') return res.status(403).json({ error: 'Not the page that holds this session' });
    if (outcome === 'unknown') return res.status(404).json({ error: 'No such call (it may have timed out)' });
    return res.status(204).end();
  });

  // Session helper MCP: one fixed URL to add once, to find experiments and make session URLs.
  router.post('/mcp/sessions', async (req, res) => {
    const server = new McpServer(
      { name: 'phygineer-sessions', title: 'Phygineer live sessions', version: '1.0.0' },
      {
        instructions:
          'Phygineer experiments can run as live MCP sessions. list_experiments shows which ones; create_session makes a session URL. ' +
          'The same URL is the web page and the MCP endpoint: the person opens it in a browser and keeps the tab open, and adds it as a custom MCP connector (Streamable HTTP, no authentication). ' +
          'Its tools then drive the simulation in that tab.',
      },
    );
    const readOnly = { readOnlyHint: true, openWorldHint: false };

    server.registerTool(
      'list_experiments',
      {
        title: 'List MCP-enabled experiments',
        description: 'Experiments that can run as a live MCP session, with the tools each one offers.',
        inputSchema: {},
        annotations: readOnly,
      },
      async () => {
        const items = [];
        for (const slug of builtinSims.list?.() ?? []) {
          const found = await mcpExperiment(slug);
          if (!found) continue;
          items.push({
            slug: found.exp.slug,
            code: found.exp.name,
            title: found.exp.title,
            summary: found.exp.summary,
            page: `${origin(req)}/experiments/${encodeURIComponent(found.exp.slug)}`,
            tools: found.manifest.tools.map((t) => t.name),
          });
        }
        return text({ items });
      },
    );

    server.registerTool(
      'create_session',
      {
        title: 'Create a session URL',
        description:
          'Make a new anonymous session URL for an experiment. Nothing is saved: the session comes alive when someone opens the URL in a browser, and ends when the tab closes.',
        inputSchema: { experiment: z.string().min(1).describe('Experiment slug from list_experiments, e.g. "face-designer"') },
        annotations: { readOnlyHint: false, openWorldHint: false },
      },
      async ({ experiment }) => {
        const found = await mcpExperiment(experiment);
        if (!found) return fail(`"${experiment}" is not an MCP-enabled experiment; see list_experiments.`);
        const guid = randomUUID();
        const url = sessionUrl(req, found.exp.slug, guid);
        return text({
          experiment: found.exp.slug,
          session_id: guid,
          url,
          next_steps: [
            `Open ${url} in a browser and keep the tab open.`,
            `Add ${url} as a custom MCP connector (Streamable HTTP, no authentication).`,
            'Use its tools; changes appear live in the open page.',
          ],
        });
      },
    );

    server.registerTool(
      'session_status',
      {
        title: 'Check a session',
        description: 'Whether a session page is open right now.',
        inputSchema: { session: z.string().min(1).describe('Session URL or session id (GUID)') },
        annotations: readOnly,
      },
      async ({ session }) => {
        const guid = String(session).match(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i)?.[0];
        if (!guid) return fail('That is not a session URL or id.');
        return text({ session_id: guid.toLowerCase(), ...hub.status(guid.toLowerCase()) });
      },
    );

    return serveMcp(server, req, res);
  });

  router.all('/mcp/sessions', (_req, res) => notAllowed(res));

  return router;
}
