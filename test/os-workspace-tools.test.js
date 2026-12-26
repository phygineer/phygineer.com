import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/app.js';
import { createOsMcpHub } from '../src/os-mcp.js';
import {
  WORKSPACE_TOOL_NAMES,
  WORKSPACE_TOOLS,
  WorkspaceToolError,
  registerWorkspaceTools,
} from '../public/os/workspace-tools.js';

const DESKTOP_A = '11111111-1111-4111-8111-111111111111';
const SECRET = 'test-workspace-secret-0123456789-abcdef';
const REDIRECT = 'http://localhost:7788/callback';

const newGrantId = () => randomBytes(16).toString('base64url');

function sseReader(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return async function next() {
    for (;;) {
      const end = buffer.indexOf('\n\n');
      if (end >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (event) return { event, data: JSON.parse(data) };
        continue;
      }
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
    }
  };
}

function parseJsonText(result) {
  return JSON.parse(result.content[0].text);
}

function createFixtureDesktop() {
  const workspacesMap = new Map([
    ['ws-alpha', { id: 'ws-alpha', name: 'Alpha Research', roots: ['/projects/alpha'] }],
    ['ws-beta', { id: 'ws-beta', name: 'Beta Media', roots: ['/projects/beta'] }],
  ]);

  const files = new Map([
    ['/projects/alpha/notes.md', { text: '# Alpha Notes\nLine 2\nLine 3', rev: 'rev-a1', mimeType: 'text/markdown' }],
    ['/projects/alpha/paper.pdf', { bytes: new TextEncoder().encode('%PDF-1.4 alpha'), rev: 'rev-a2', mimeType: 'application/pdf' }],
    ['/projects/alpha/data.csv', { text: 'a,b\n1,2\n', rev: 'rev-a3', mimeType: 'text/csv' }],
    ['/projects/beta/secret.md', { text: 'Beta only content', rev: 'rev-b1', mimeType: 'text/markdown' }],
  ]);

  let revSeq = 10;

  const docStore = {
    async stat(filePath) {
      const entry = files.get(filePath);
      if (!entry) throw new WorkspaceToolError('not_found', `File not found: ${filePath}`);
      return { path: filePath, rev: entry.rev, mimeType: entry.mimeType };
    },
    async list(dirPath, { cursor = null, limit = 50 } = {}) {
      const prefix = dirPath === '/' ? '/' : `${dirPath.replace(/\/+$/, '')}/`;
      const matching = [];
      for (const [p, entry] of files) {
        if (p === dirPath || p.startsWith(prefix)) {
          matching.push({
            path: p,
            name: p.split('/').pop(),
            mimeType: entry.mimeType,
            size: entry.text ? entry.text.length : entry.bytes.byteLength,
            rev: entry.rev,
          });
        }
      }
      matching.sort((a, b) => a.path.localeCompare(b.path));
      const offset = cursor ? Number(cursor) : 0;
      const slice = matching.slice(offset, offset + limit);
      const nextCursor = offset + slice.length < matching.length ? String(offset + slice.length) : null;
      return { path: dirPath, items: slice, nextCursor };
    },
    async read(filePath, { as } = {}) {
      const entry = files.get(filePath);
      if (!entry) throw new WorkspaceToolError('not_found', `File not found: ${filePath}`);
      if (as === 'bytes') {
        const bytes = entry.bytes ?? new TextEncoder().encode(entry.text);
        return { bytes, rev: entry.rev, mimeType: entry.mimeType };
      }
      return { text: entry.text ?? '', rev: entry.rev, mimeType: entry.mimeType };
    },
    async write(filePath, content, { expectedRev } = {}) {
      const existing = files.get(filePath);
      if (expectedRev === null) {
        if (existing) throw new WorkspaceToolError('conflict', 'File already exists.');
      } else if (!existing || existing.rev !== expectedRev) {
        throw new WorkspaceToolError('conflict', 'Revision mismatch.');
      }
      const nextRev = `rev-${++revSeq}`;
      files.set(filePath, { text: content, rev: nextRev, mimeType: 'text/markdown' });
      return { path: filePath, rev: nextRev, bytes: new TextEncoder().encode(content).byteLength };
    },
  };

  const workspaces = {
    list: () => [...workspacesMap.values()],
    get: (id) => workspacesMap.get(id) || null,
  };

  const searchIndex = {
    async query(text, { roots = [], limit = 20, cursor = null } = {}) {
      const q = text.toLowerCase();
      const hits = [];
      for (const [p, entry] of files) {
        if (roots.length > 0 && !roots.some((r) => p.startsWith(`${r}/`) || p === r)) continue;
        const body = entry.text || '';
        if (p.toLowerCase().includes(q) || body.toLowerCase().includes(q)) {
          hits.push({ path: p, snippet: body.slice(0, 60), score: 1 });
        }
      }
      const offset = cursor ? Number(cursor) : 0;
      const items = hits.slice(offset, offset + limit);
      const nextCursor = offset + items.length < hits.length ? String(offset + items.length) : null;
      return { items, nextCursor };
    },
  };

  const extractPdfText = async (bytes, { fromPage = 1, toPage = 1 } = {}) => ({
    text: `Extracted(${new TextDecoder().decode(bytes)}) pages ${fromPage}-${toPage}`,
    pages: toPage - fromPage + 1,
    truncated: false,
  });

  const tools = new Map();
  const dispatcher = {
    registerTool(name, def) {
      tools.set(name, def);
    },
    async dispatch({ tool, args, caller, signal }) {
      const def = tools.get(tool);
      if (!def) return { ok: false, error: { code: 'not_found', message: `Unknown tool: ${tool}` } };
      try {
        // Simulate dispatch.js root scope enforcement for caller.workspaceId
        if (caller?.workspaceId) {
          const ws = workspaces.get(caller.workspaceId);
          const roots = ws?.roots || [];
          const paths = def.paths ? def.paths(args) : [];
          for (const p of paths) {
            if (!roots.some((r) => p === r || p.startsWith(`${r}/`))) {
              return { ok: false, error: { code: 'denied', message: `Path ${p} outside workspace ${caller.workspaceId}` } };
            }
          }
        }
        const result = await def.run(args, { caller, signal });
        return { ok: true, result };
      } catch (err) {
        return {
          ok: false,
          error: { code: err.code || 'unavailable', message: err.message, details: err.details },
        };
      }
    },
  };

  registerWorkspaceTools(dispatcher, {
    workspaces,
    docStore,
    searchIndex,
    extractPdfText,
    maxReadChars: 12,
  });

  return { dispatcher, files };
}

describe('public/os/workspace-tools.js contract', () => {
  it('registers all 6 frozen tools and enforces scope, pagination, ranges, and revisions', async () => {
    const { dispatcher } = createFixtureDesktop();
    assert.deepEqual(WORKSPACE_TOOL_NAMES, [
      'workspace.list',
      'workspace.list_files',
      'workspace.search',
      'workspace.read_file',
      'workspace.read_pdf',
      'workspace.write_file',
    ]);
    assert.equal(WORKSPACE_TOOLS.length, 6);

    const callerAlpha = { id: 's1', kind: 'mcp', workspaceId: 'ws-alpha' };

    // workspace.list scoped to ws-alpha
    const listRes = await dispatcher.dispatch({ tool: 'workspace.list', args: {}, caller: callerAlpha });
    assert.equal(listRes.ok, true);
    assert.deepEqual(listRes.result.workspaces.map((w) => w.id), ['ws-alpha']);

    // workspace.list_files with pagination
    const page1 = await dispatcher.dispatch({
      tool: 'workspace.list_files',
      args: { limit: 2 },
      caller: callerAlpha,
    });
    assert.equal(page1.ok, true);
    assert.equal(page1.result.items.length, 2);
    assert.ok(page1.result.nextCursor);
    const page2 = await dispatcher.dispatch({
      tool: 'workspace.list_files',
      args: { cursor: page1.result.nextCursor, limit: 2 },
      caller: callerAlpha,
    });
    assert.equal(page2.ok, true);
    assert.equal(page2.result.items.length, 1);
    assert.equal(page2.result.nextCursor, null);

    // workspace.search scoped to ws-alpha roots (never leaks ws-beta)
    const searchRes = await dispatcher.dispatch({
      tool: 'workspace.search',
      args: { query: 'content' },
      caller: callerAlpha,
    });
    assert.equal(searchRes.ok, true);
    assert.equal(searchRes.result.items.length, 0);

    const alphaSearch = await dispatcher.dispatch({
      tool: 'workspace.search',
      args: { query: 'Line 2' },
      caller: callerAlpha,
    });
    assert.equal(alphaSearch.ok, true);
    assert.equal(alphaSearch.result.items.length, 1);
    assert.equal(alphaSearch.result.items[0].path, '/projects/alpha/notes.md');

    // workspace.read_file with bounded range & nextStart
    const read1 = await dispatcher.dispatch({
      tool: 'workspace.read_file',
      args: { path: '/projects/alpha/notes.md', start: 0 },
      caller: callerAlpha,
    });
    assert.equal(read1.ok, true);
    assert.equal(read1.result.text, '# Alpha Note');
    assert.equal(read1.result.rev, 'rev-a1');
    assert.equal(read1.result.truncated, true);
    assert.equal(read1.result.nextStart, 12);

    const read2 = await dispatcher.dispatch({
      tool: 'workspace.read_file',
      args: { path: '/projects/alpha/notes.md', start: read1.result.nextStart },
      caller: callerAlpha,
    });
    assert.equal(read2.ok, true);
    assert.equal(read2.result.text, 's\nLine 2\nLin');
    assert.equal(read2.result.truncated, true);

    // workspace.read_pdf
    const pdfRes = await dispatcher.dispatch({
      tool: 'workspace.read_pdf',
      args: { path: '/projects/alpha/paper.pdf', fromPage: 1, toPage: 2 },
      caller: callerAlpha,
    });
    assert.equal(pdfRes.ok, true);
    assert.equal(pdfRes.result.rev, 'rev-a2');
    assert.equal(pdfRes.result.pages, 2);
    assert.match(pdfRes.result.text, /pages 1-2/);

    // workspace.write_file create-only (expectedRev: null) & conflict
    const createRes = await dispatcher.dispatch({
      tool: 'workspace.write_file',
      args: { path: '/projects/alpha/brief.md', content: 'Hello', expectedRev: null },
      caller: callerAlpha,
    });
    assert.equal(createRes.ok, true);
    assert.ok(createRes.result.rev);

    const dupCreate = await dispatcher.dispatch({
      tool: 'workspace.write_file',
      args: { path: '/projects/alpha/brief.md', content: 'Overwrite', expectedRev: null },
      caller: callerAlpha,
    });
    assert.equal(dupCreate.ok, false);
    assert.equal(dupCreate.error.code, 'conflict');

    const missingExpectedRev = await dispatcher.dispatch({
      tool: 'workspace.write_file',
      args: { path: '/projects/alpha/brief.md', content: 'Oops' },
      caller: callerAlpha,
    });
    assert.equal(missingExpectedRev.ok, false);
    assert.equal(missingExpectedRev.error.code, 'invalid_args');
  });
});

describe('MCP workspace resources, scope isolation, tools-only & disconnect handling', () => {
  const servers = [];
  const streams = [];
  const clients = [];
  let hub;
  let baseUrl;

  before(async () => {
    hub = createOsMcpHub({ callTimeoutMs: 2_000, graceMs: 80 });
    const app = createApp({
      osMcpHub: hub,
      oauthSecret: SECRET,
      publicUrl: 'http://localhost',
      oauthOptions: { rateLimit: false },
    });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push({ server, hub });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    for (const c of clients.splice(0)) await c.close().catch(() => {});
    for (const s of streams.splice(0)) s.abort();
    for (const { server, hub: h } of servers.splice(0)) {
      h.closeAll();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  const postJson = (pathname, body) =>
    fetch(`${baseUrl}${pathname}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  const postForm = (pathname, body) =>
    fetch(`${baseUrl}${pathname}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString(),
    });

  async function openDesktopBridge(desktopId, tab = 'tab-ws-1111') {
    const controller = new AbortController();
    streams.push(controller);
    const res = await fetch(`${baseUrl}/mcp/bridge?desktop=${desktopId}&tab=${tab}`, {
      signal: controller.signal,
    });
    const next = sseReader(res);
    const hello = await next();
    assert.equal(hello.event, 'hello');
    return {
      token: hello.data.token,
      next,
      close: () => controller.abort(),
    };
  }

  async function oauthSignIn({ desktopId, grantId, accessLevel, workspaceId }) {
    const reg = await (
      await postJson('/register', { client_name: `Agent-${workspaceId}`, redirect_uris: [REDIRECT] })
    ).json();
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authUrl = new URL(`${baseUrl}/authorize`);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', reg.client_id);
    authUrl.searchParams.set('redirect_uri', REDIRECT);
    authUrl.searchParams.set('code_challenge', challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('resource', 'http://localhost/mcp');

    const authRes = await fetch(authUrl, { redirect: 'manual' });
    const request = new URL(authRes.headers.get('location'), baseUrl).searchParams.get('connect');
    const approveRes = await postJson('/mcp/oauth/approve', {
      request,
      desktop: desktopId,
      grant_id: grantId,
      access_level: accessLevel,
      workspace_id: workspaceId,
    });
    const { redirect } = await approveRes.json();
    const code = new URL(redirect).searchParams.get('code');

    const tokenRes = await postForm('/token', {
      grant_type: 'authorization_code',
      client_id: reg.client_id,
      code,
      code_verifier: verifier,
      redirect_uri: REDIRECT,
      resource: 'http://localhost/mcp',
    });
    return tokenRes.json();
  }

  async function connectOAuthClient(accessToken) {
    const client = new Client({ name: 'oauth-ws-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
    await client.connect(transport);
    clients.push(client);
    return client;
  }

  async function connectCodeClient() {
    const client = new Client({ name: 'code-ws-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp/code`));
    await client.connect(transport);
    clients.push(client);
    return client;
  }

  function pumpDesktop(desktop, desktopId, fixture) {
    let running = true;
    const loop = (async () => {
      while (running) {
        const ev = await desktop.next().catch(() => null);
        if (!ev || !running) break;
        if (ev.event === 'call') {
          const { id, method, input, caller } = ev.data;
          const result = await fixture.dispatcher.dispatch({ tool: method, args: input || {}, caller });
          await postJson('/mcp/bridge', {
            desktop: desktopId,
            token: desktop.token,
            id,
            result,
          }).catch(() => {});
        }
      }
    })();
    return {
      stop: () => {
        running = false;
      },
      loop,
    };
  }

  it('isolates two OAuth-paired agents with distinct workspace scopes across resources and tools', async () => {
    const desktop = await openDesktopBridge(DESKTOP_A, 'tab-scope-1');
    const fixture = createFixtureDesktop();
    const grantAlpha = newGrantId();
    const grantBeta = newGrantId();

    const grantsRes = await postJson('/mcp/bridge/grants', {
      desktop: DESKTOP_A,
      token: desktop.token,
      grants: [
        { grant_id: grantAlpha, agent_name: 'Alpha', access_level: 'full', workspace_id: 'ws-alpha', roots: ['/projects/alpha'] },
        { grant_id: grantBeta, agent_name: 'Beta', access_level: 'view', workspace_id: 'ws-beta', roots: ['/projects/beta'] },
      ],
    });
    assert.equal(grantsRes.status, 200);

    const tokAlpha = await oauthSignIn({
      desktopId: DESKTOP_A,
      grantId: grantAlpha,
      accessLevel: 'full',
      workspaceId: 'ws-alpha',
    });
    const tokBeta = await oauthSignIn({
      desktopId: DESKTOP_A,
      grantId: grantBeta,
      accessLevel: 'view',
      workspaceId: 'ws-beta',
    });

    const alpha = await connectOAuthClient(tokAlpha.access_token);
    const beta = await connectOAuthClient(tokBeta.access_token);
    const pump = pumpDesktop(desktop, DESKTOP_A, fixture);

    // Alpha lists resources -> only ws-alpha & its files
    const alphaRes = await alpha.listResources();
    assert.ok(alphaRes.resources.some((r) => r.uri === 'phygineer://workspace/ws-alpha'));
    assert.ok(alphaRes.resources.some((r) => r.uri.includes('notes.md')));
    assert.equal(alphaRes.resources.some((r) => r.uri.includes('ws-beta')), false);

    // Beta lists resources -> only ws-beta & its files
    const betaRes = await beta.listResources();
    assert.ok(betaRes.resources.some((r) => r.uri === 'phygineer://workspace/ws-beta'));
    assert.ok(betaRes.resources.some((r) => r.uri.includes('secret.md')));
    assert.equal(betaRes.resources.some((r) => r.uri.includes('ws-alpha')), false);

    // Templates are advertised
    const templates = await alpha.listResourceTemplates();
    assert.equal(templates.resourceTemplates.length, 2);

    // Alpha reads its own file resource
    const readAlpha = await alpha.readResource({
      uri: `phygineer://workspace/ws-alpha/file/${encodeURIComponent('/projects/alpha/notes.md')}`,
    });
    assert.match(readAlpha.contents[0].text, /Alpha Note/);

    // Alpha CANNOT read Beta's resource URI or workspace metadata URI
    await assert.rejects(
      alpha.readResource({
        uri: `phygineer://workspace/ws-beta/file/${encodeURIComponent('/projects/beta/secret.md')}`,
      }),
      /Scope denied/,
    );
    await assert.rejects(
      alpha.readResource({ uri: 'phygineer://workspace/ws-beta' }),
      /Scope denied/,
    );

    // Beta CANNOT read Alpha's file via tool call
    const crossTool = await beta.callTool({
      name: 'workspace.read_file',
      arguments: { path: '/projects/alpha/notes.md' },
    });
    assert.equal(crossTool.isError, true);
    assert.match(crossTool.content[0].text, /Scope denied/);

    // View-only Beta cannot see or call workspace.write_file
    const betaTools = await beta.listTools();
    assert.equal(betaTools.tools.some((t) => t.name === 'workspace.write_file'), false);
    const betaWrite = await beta.callTool({
      name: 'workspace.write_file',
      arguments: { path: '/projects/beta/new.md', content: 'x', expectedRev: null },
    });
    assert.equal(betaWrite.isError, true);

    // Tools-only client workflow for Alpha: typed structuredContent
    const writeRes = await alpha.callTool({
      name: 'workspace.write_file',
      arguments: { path: '/projects/alpha/summary.md', content: '# Summary', expectedRev: null },
    });
    assert.equal(writeRes.isError, undefined);
    assert.equal(writeRes.structuredContent.path, '/projects/alpha/summary.md');
    assert.ok(writeRes.structuredContent.rev);

    pump.stop();
    desktop.close();
    await new Promise((r) => setTimeout(r, 150));
  });

  it('supports a client that ignores tools/list_changed and fails cleanly on desktop disconnect mid-call', async () => {
    const desktop = await openDesktopBridge(DESKTOP_A, 'tab-ignore-1');
    const fixture = createFixtureDesktop();
    const client = await connectCodeClient();

    // Client lists tools ONCE before pairing and never re-lists (ignores tools/list_changed).
    const initialTools = await client.listTools();
    assert.deepEqual(initialTools.tools.map((t) => t.name), ['pair']);

    const pairRes = parseJsonText(await client.callTool({ name: 'pair', arguments: { agent_name: 'StaticClient' } }));
    assert.equal((await desktop.next()).event, 'pair_request');

    const approve = await (
      await postJson('/mcp/pair/approve', {
        desktop: DESKTOP_A,
        token: desktop.token,
        code: pairRes.code,
        access_level: 'use_apps',
        workspace_id: 'ws-alpha',
        roots: ['/projects/alpha'],
      })
    ).json();
    assert.equal(approve.ok, true);
    assert.equal((await desktop.next()).event, 'paired');

    // Open an app after pairing; client never re-fetches tools/list.
    await postJson('/mcp/bridge/windows', {
      desktop: DESKTOP_A,
      token: desktop.token,
      open_apps: ['notes'],
    });

    const pump = pumpDesktop(desktop, DESKTOP_A, fixture);

    // Without calling listTools() again, client can call workspace.read_file and apps.tools!
    const readRes = await client.callTool({
      name: 'workspace.read_file',
      arguments: { path: '/projects/alpha/notes.md', start: 0 },
    });
    assert.equal(readRes.isError, undefined);
    assert.equal(readRes.structuredContent.rev, 'rev-a1');

    const denied = await client.callTool({
      name: 'files.read', arguments: { path: '/projects/beta/notes.md' },
    });
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /restricted to workspace tools/i);
    assert.equal((await client.listTools()).tools.some((tool) => tool.name === 'files.read'), false);

    const appsTools = await client.callTool({ name: 'apps.tools', arguments: {} });
    assert.equal(appsTools.isError, undefined);
    assert.equal(parseJsonText(appsTools).tools[0].app, 'notes');

    // Stop pumping so the next call stays in-flight, then disconnect desktop mid-call!
    pump.stop();
    const inFlightTool = client.callTool({
      name: 'workspace.read_file',
      arguments: { path: '/projects/alpha/notes.md' },
    });
    const inFlightResource = client.readResource({
      uri: `phygineer://workspace/ws-alpha/file/${encodeURIComponent('/projects/alpha/notes.md')}`,
    });

    // Wait briefly so both calls are queued on the bridge, then close the desktop.
    await new Promise((r) => setTimeout(r, 30));
    desktop.close();

    const [toolOut] = await Promise.all([
      inFlightTool,
      assert.rejects(inFlightResource, /closed|offline/i),
    ]);
    assert.equal(toolOut.isError, true);
    assert.match(toolOut.content[0].text, /closed|offline/i);
  });
});
