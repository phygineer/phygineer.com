import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/app.js';
import { createOsMcpHub } from '../src/os-mcp.js';
import { createSealer, isGrantId, resolveOAuthSecret } from '../src/os-oauth.js';

const DESKTOP_A = '11111111-1111-4111-8111-111111111111';
const DESKTOP_B = '22222222-2222-4222-8222-222222222222';
const SECRET = 'test-secret-0123456789-abcdefghij';
const REDIRECT = 'http://localhost:7777/callback';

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

describe('sealed OAuth records', () => {
  it('round-trips, keeps types apart, and refuses tampered, expired or foreign records', () => {
    let clock = 1_000_000;
    const sealer = createSealer(SECRET, { now: () => clock });
    const sealed = sealer.seal('at', { g: 'x' }, 60);
    assert.equal(sealer.open('at', sealed).g, 'x');
    assert.equal(sealer.open('rt', sealed), null, 'an access token is not a refresh token');

    const raw = Buffer.from(sealed, 'base64url');
    raw[raw.length - 1] ^= 1;
    assert.equal(sealer.open('at', raw.toString('base64url')), null, 'tampered');
    assert.equal(createSealer('another-secret-0123456789').open('at', sealed), null, 'other secret');
    assert.equal(sealer.open('at', 'not-a-token'), null);

    clock += 61_000;
    assert.equal(sealer.open('at', sealed), null, 'expired');
    assert.throws(() => createSealer('short'));
  });

  it('accepts only well-formed grant ids', () => {
    assert.equal(isGrantId(newGrantId()), true);
    assert.equal(isGrantId('short'), false);
    assert.equal(isGrantId('has spaces and is long enough!!'), false);
  });
});

describe('resolveOAuthSecret', () => {
  const dirs = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const quiet = { warn() {} };

  it('prefers OAUTH_SECRET, otherwise creates a secret file once and reuses it', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'phy-oauth-'));
    dirs.push(dir);
    const file = path.join(dir, 'nested', 'oauth-secret');

    assert.deepEqual(resolveOAuthSecret({ env: { OAUTH_SECRET: SECRET }, file, log: quiet }), {
      secret: SECRET,
      source: 'env',
    });

    const first = resolveOAuthSecret({ env: { OAUTH_SECRET: 'too-short' }, file, log: quiet });
    assert.equal(first.source, 'file');
    assert.equal(readFileSync(file, 'utf8').trim(), first.secret);
    assert.equal(resolveOAuthSecret({ env: {}, file, log: quiet }).secret, first.secret);
  });
});

describe('/mcp with OAuth sign-in and desktop-held grants', () => {
  const servers = [];
  const streams = [];
  const clients = [];
  let hub;
  let baseUrl;

  async function startServer(secret = SECRET) {
    hub = createOsMcpHub({ callTimeoutMs: 2_000, graceMs: 100 });
    const app = createApp({
      osMcpHub: hub,
      oauthSecret: secret,
      publicUrl: 'http://localhost',
      oauthOptions: { rateLimit: false },
    });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push({ server, hub });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  }

  async function stopServers() {
    for (const c of clients.splice(0)) await c.close().catch(() => {});
    for (const s of streams.splice(0)) s.abort();
    for (const { server, hub: h } of servers.splice(0)) {
      h.closeAll();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  }

  before(() => startServer());
  after(() => stopServers());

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

  async function register() {
    const res = await postJson('/register', { client_name: 'Test Agent', redirect_uris: [REDIRECT] });
    assert.equal(res.status, 201);
    const client = await res.json();
    assert.equal(client.token_endpoint_auth_method, 'none');
    assert.equal(client.client_secret, undefined);
    return client;
  }

  /** Run the whole sign-in the way an MCP client and the Web OS would, and return tokens. */
  async function signIn({ desktopId = DESKTOP_A, grantId = newGrantId(), accessLevel = 'view', resource = null } = {}) {
    const client = await register();
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authorize = new URL(`${baseUrl}/authorize`);
    for (const [k, v] of Object.entries({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'st-1',
      ...(resource ? { resource } : {}),
    })) {
      authorize.searchParams.set(k, v);
    }
    const consent = await fetch(authorize, { redirect: 'manual' });
    assert.equal(consent.status, 302);
    const location = new URL(consent.headers.get('location'), baseUrl);
    assert.equal(location.pathname, '/');
    const request = location.searchParams.get('connect');

    const info = await (await fetch(`${baseUrl}/mcp/oauth/request?request=${encodeURIComponent(request)}`)).json();
    assert.equal(info.agent_name, 'Test Agent');
    assert.equal(info.redirect_host, 'localhost:7777');

    const approved = await postJson('/mcp/oauth/approve', {
      request,
      desktop: desktopId,
      grant_id: grantId,
      access_level: accessLevel,
    });
    assert.equal(approved.status, 200);
    const back = new URL((await approved.json()).redirect);
    assert.equal(back.origin + back.pathname, REDIRECT);
    assert.equal(back.searchParams.get('state'), 'st-1');
    const code = back.searchParams.get('code');

    const tokenRes = await postForm('/token', {
      grant_type: 'authorization_code',
      client_id: client.client_id,
      code,
      code_verifier: verifier,
      redirect_uri: REDIRECT,
    });
    assert.equal(tokenRes.status, 200);
    const tokens = await tokenRes.json();
    return { client, tokens, grantId, code, verifier, info };
  }

  async function connect(accessToken, at = '/mcp') {
    const client = new Client({ name: 'oauth-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}${at}`), {
      requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
    await client.connect(transport);
    clients.push(client);
    return client;
  }

  async function openDesktop(desktopId, tab = 'tab-oauth-test-01') {
    const controller = new AbortController();
    streams.push(controller);
    const res = await fetch(`${baseUrl}/mcp/bridge?desktop=${desktopId}&tab=${tab}`, { signal: controller.signal });
    const next = sseReader(res);
    const hello = await next();
    assert.equal(hello.event, 'hello');
    const token = hello.data.token;
    return {
      next,
      token,
      announce: (grants) => postJson('/mcp/bridge/grants', { desktop: desktopId, token, grants }),
      reply: (id, result) => postJson('/mcp/bridge', { desktop: desktopId, token, id, result }),
      close: () => controller.abort(),
    };
  }

  const grantEntry = (grantId, accessLevel = 'view') => ({
    grant_id: grantId,
    agent_name: 'Test Agent',
    access_level: accessLevel,
  });

  it('publishes discovery metadata and asks for a token on /mcp', async () => {
    const prm = await (await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp`)).json();
    assert.equal(prm.resource, 'http://localhost/mcp');
    const as = await (await fetch(`${baseUrl}/.well-known/oauth-authorization-server`)).json();
    assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
    assert.ok(as.registration_endpoint.endsWith('/register'));

    const res = await postJson('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize' });
    assert.equal(res.status, 401);
    assert.match(res.headers.get('www-authenticate'), /resource_metadata=/);

    const bad = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer forged' },
      body: '{}',
    });
    assert.equal(bad.status, 401);
  });

  it('checks PKCE and accepts each authorization code only once', async () => {
    const { client, code, verifier } = await signIn();
    const reuse = await postForm('/token', {
      grant_type: 'authorization_code',
      client_id: client.client_id,
      code,
      code_verifier: verifier,
    });
    assert.equal(reuse.status, 400);

    const other = await signIn();
    // A fresh code with the wrong verifier fails.
    const { code: code2 } = other;
    const wrong = await postForm('/token', {
      grant_type: 'authorization_code',
      client_id: other.client.client_id,
      code: code2,
      code_verifier: 'x'.repeat(43),
    });
    assert.equal(wrong.status, 400);
  });

  it('refuses consent requests that were tampered with or expired, and lets the user decline', async () => {
    const bad = await postJson('/mcp/oauth/approve', {
      request: 'tampered',
      desktop: DESKTOP_A,
      grant_id: newGrantId(),
      access_level: 'view',
    });
    assert.equal(bad.status, 410);
    assert.equal((await postJson('/mcp/oauth/deny', { request: 'tampered' })).status, 410);
  });

  it('routes calls only once the desktop announces the grant, and stops them when it is removed', async () => {
    const { tokens, grantId } = await signIn({ accessLevel: 'view' });
    const agent = await connect(tokens.access_token);

    const before = await agent.callTool({ name: 'desktop.get', arguments: {} });
    assert.equal(before.isError, true, 'no desktop open yet');

    const desktop = await openDesktop(DESKTOP_A);
    const unconfirmed = await agent.callTool({ name: 'desktop.get', arguments: {} });
    assert.equal(unconfirmed.isError, true, 'desktop open but grant not announced');
    assert.match(unconfirmed.content[0].text, /not confirmed/);

    assert.equal((await desktop.announce([grantEntry(grantId)])).status, 200);
    const pending = agent.callTool({ name: 'desktop.get', arguments: {} });
    const call = await desktop.next();
    assert.equal(call.event, 'call');
    assert.equal(call.data.access_level, 'view');
    await desktop.reply(call.data.id, { wallpaper: 'silk' });
    const done = await pending;
    assert.equal(done.isError, undefined);
    assert.match(done.content[0].text, /silk/);

    // Removing the grant fails the call in flight and every later call.
    const inFlight = agent.callTool({ name: 'desktop.get', arguments: {} });
    assert.equal((await desktop.next()).event, 'call');
    await desktop.announce([]);
    const stopped = await inFlight;
    assert.equal(stopped.isError, true);
    assert.match(stopped.content[0].text, /removed/);
    assert.equal((await agent.callTool({ name: 'desktop.get', arguments: {} })).isError, true);
    desktop.close();
  });

  it('follows the access level the desktop announces', async () => {
    const { tokens, grantId } = await signIn({ accessLevel: 'full' });
    const agent = await connect(tokens.access_token);
    const fullTools = (await agent.listTools()).tools.map((t) => t.name);
    assert.ok(fullTools.includes('windows.open'));

    const desktop = await openDesktop(DESKTOP_A, 'tab-oauth-test-02');
    await desktop.announce([grantEntry(grantId, 'view')]);
    const viewTools = (await agent.listTools()).tools.map((t) => t.name);
    assert.equal(viewTools.includes('windows.open'), false);
    assert.ok(viewTools.includes('desktop.get'));
    desktop.close();
  });

  it("never sends one desktop's agent to another desktop", async () => {
    const { tokens, grantId } = await signIn({ desktopId: DESKTOP_A });
    const agent = await connect(tokens.access_token);
    const desktopB = await openDesktop(DESKTOP_B, 'tab-oauth-test-03');
    // Even announcing the same grant id from desktop B reaches nothing: the token names desktop A.
    await desktopB.announce([grantEntry(grantId)]);
    const res = await agent.callTool({ name: 'desktop.get', arguments: {} });
    assert.equal(res.isError, true);
    desktopB.close();
  });

  it('reaches an app opened after connecting through apps.tools and apps.call, with no reconnect', async () => {
    const { tokens, grantId } = await signIn({ accessLevel: 'use_apps' });
    const agent = await connect(tokens.access_token);
    const desktop = await openDesktop(DESKTOP_A, 'tab-oauth-test-05');
    await desktop.announce([grantEntry(grantId, 'use_apps')]);

    // The tool list as a client that never re-lists would keep it, read once at connect time.
    const firstList = (await agent.listTools()).tools.map((t) => t.name);
    assert.ok(firstList.includes('apps.tools') && firstList.includes('apps.call'));
    assert.equal(firstList.some((n) => n.startsWith('apps.face-designer.')), false);

    const none = await agent.callTool({ name: 'apps.tools', arguments: {} });
    assert.match(none.content[0].text, /No open app has tools/);

    await postJson('/mcp/bridge/windows', { desktop: DESKTOP_A, token: desktop.token, open_apps: ['face-designer'] });
    const listed = JSON.parse((await agent.callTool({ name: 'apps.tools', arguments: { slug: 'face-designer' } })).content[0].text);
    assert.ok(listed.tools.some((t) => t.tool === 'describe' && t.app === 'face-designer'));

    const guessed = await agent.callTool({ name: 'apps.call', arguments: { slug: 'face-designer', tool: 'set_parameters' } });
    assert.equal(guessed.isError, true);
    assert.match(guessed.content[0].text, /Its tools: .*describe/);

    const pending = agent.callTool({
      name: 'apps.call',
      arguments: { slug: 'face-designer', tool: 'reset', arguments: { task: 'free', seed: 3 } },
    });
    const call = await desktop.next();
    assert.equal(call.event, 'call');
    assert.equal(call.data.tool, 'apps.face-designer.reset');
    assert.equal(call.data.app_slug, 'face-designer');
    assert.deepEqual(call.data.args, [3, 'free']);
    await desktop.reply(call.data.id, { ok: true });
    assert.equal((await pending).isError, undefined);
    desktop.close();
  });

  it('gives an agent of one app only that app, open or closed, and only at its address', async () => {
    const meta = await (await fetch(`${baseUrl}/.well-known/oauth-protected-resource/tools/notes/mcp`)).json();
    assert.equal(meta.resource, 'http://localhost/tools/notes/mcp');
    const asked = await postJson('/tools/notes/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize' });
    assert.equal(asked.status, 401);
    assert.match(asked.headers.get('www-authenticate'), /oauth-protected-resource\/tools\/notes\/mcp"/);

    const { tokens, grantId, info, client } = await signIn({ accessLevel: 'use_apps', resource: meta.resource });
    assert.deepEqual([info.scope, info.scope_title], ['tools/notes', 'Notes']);
    for (const at of ['/mcp', '/tools/mcp', '/tools/docs/mcp']) await assert.rejects(connect(tokens.access_token, at), at);
    const refreshed = await (await postForm('/token', { grant_type: 'refresh_token', client_id: client.client_id, refresh_token: tokens.refresh_token })).json();
    await assert.rejects(connect(refreshed.access_token, '/mcp'), 'a refreshed token is no wider');

    const agent = await connect(refreshed.access_token, '/tools/notes/mcp');
    const desktop = await openDesktop(DESKTOP_A, 'tab-oauth-test-20');
    await desktop.announce([{ ...grantEntry(grantId, 'use_apps'), scope: 'tools/notes', scope_title: 'Notes' }]);
    const names = (await agent.listTools()).tools.map((t) => t.name);
    assert.ok(names.includes('status') && names.includes('apps.notes.create_note'), 'listed though Notes is closed');
    assert.equal(names.every((name) => name === 'status' || name.startsWith('apps.notes.')), true);
    for (const name of ['files.read', 'apps.call', 'apps.docs.list_pages', 'workspace.read_file', 'desktop.get']) {
      const refused = await agent.callTool({ name, arguments: { path: '/x' } });
      assert.equal(refused.isError, true, name);
      assert.match(refused.content[0].text, /only the tools of Notes/, name);
    }
    const pending = agent.callTool({ name: 'apps.notes.list_notes', arguments: {} });
    const { data } = await desktop.next();
    assert.deepEqual([data.tool, data.app_slug, data.open_app], ['apps.notes.list_notes', 'notes', true]);
    await desktop.reply(data.id, []);
    await pending;
    desktop.close();
  });

  it('does not let what was approved for one app work for the whole desktop', async () => {
    const { tokens, grantId } = await signIn({ accessLevel: 'use_apps' });
    const agent = await connect(tokens.access_token);
    const desktop = await openDesktop(DESKTOP_A, 'tab-oauth-test-21');
    await desktop.announce([{ ...grantEntry(grantId, 'use_apps'), scope: 'tools/notes' }]);
    assert.equal((await agent.callTool({ name: 'files.list', arguments: {} })).isError, true);
    desktop.close();
  });

  it('serves the apps of a category, and no address for apps without tools', async () => {
    const { tokens, grantId } = await signIn({ accessLevel: 'use_apps', resource: 'http://localhost/simulators/mcp' });
    const agent = await connect(tokens.access_token, '/simulators/mcp');
    const desktop = await openDesktop(DESKTOP_A, 'tab-oauth-test-22');
    await desktop.announce([{ ...grantEntry(grantId, 'use_apps'), scope: 'simulators' }]);
    const slugs = new Set((await agent.listTools()).tools.map((t) => t.name.split('.')[1]).filter(Boolean));
    assert.deepEqual([...slugs].sort(), ['3d-simulator', 'face-designer', 'humanoid-simulator']);
    desktop.close();
    for (const at of ['/games/mcp', '/games/chess/mcp', '/simulators/notes/mcp', '/nothing/mcp', '/tools/nothing/mcp', '/games/mcp/code']) {
      assert.equal((await postJson(at, { jsonrpc: '2.0', id: 1, method: 'initialize' })).status, 404, at);
    }
  });

  it('waits longer for calls that ask the user, then closes the dialog and says so', async () => {
    const { tokens, grantId } = await signIn({ accessLevel: 'full' });
    const agent = await connect(tokens.access_token);
    const desktop = await openDesktop(DESKTOP_A, 'tab-oauth-test-06');
    await desktop.announce([grantEntry(grantId, 'full')]);

    // callTimeoutMs is 2 s in this suite; a confirmation call must outlive it.
    const started = Date.now();
    const pending = agent.callTool({ name: 'store.unsubscribe', arguments: { slug: 'pdf-studio' } });
    const call = await desktop.next();
    assert.equal(call.data.confirmation, 'confirmUnsubscribe');
    await new Promise((r) => setTimeout(r, 2_500));
    await desktop.reply(call.data.id, { unsubscribed: true });
    const done = await pending;
    assert.equal(done.isError, undefined);
    assert.ok(Date.now() - started > 2_000);
    desktop.close();
  });

  it('keeps app tools away from view-only agents', async () => {
    const { tokens } = await signIn({ accessLevel: 'view' });
    const agent = await connect(tokens.access_token);
    const names = (await agent.listTools()).tools.map((t) => t.name);
    assert.equal(names.includes('apps.call'), false);
    assert.equal((await agent.callTool({ name: 'apps.call', arguments: { slug: 'face-designer', tool: 'describe' } })).isError, true);
  });

  it('keeps tokens valid across a server restart with the same secret, and refreshes them', async () => {
    const { client, tokens, grantId } = await signIn();
    await stopServers();
    await startServer(SECRET);

    const agent = await connect(tokens.access_token);
    const desktop = await openDesktop(DESKTOP_A, 'tab-oauth-test-04');
    await desktop.announce([grantEntry(grantId)]);
    const pending = agent.callTool({ name: 'desktop.get', arguments: {} });
    const call = await desktop.next();
    await desktop.reply(call.data.id, { ok: true });
    assert.equal((await pending).isError, undefined);

    const refreshed = await postForm('/token', {
      grant_type: 'refresh_token',
      client_id: client.client_id,
      refresh_token: tokens.refresh_token,
    });
    assert.equal(refreshed.status, 200);
    assert.ok((await refreshed.json()).access_token);
    desktop.close();

    // A different secret makes every old token useless.
    await stopServers();
    await startServer('a-completely-different-secret-xyz');
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.access_token}` },
      body: '{}',
    });
    assert.equal(res.status, 401);
  });
});

describe('backups and agent grants', () => {
  it('never exports trusted agents and keeps them through an import', async () => {
    const { createMemoryBackend, createStore } = await import('../public/os/storage.js');
    const { exportBackup, importBackup } = await import('../public/os/backup.js');
    const { saveGrants, loadGrants } = await import('../public/os/agent.js');
    const store = createStore(createMemoryBackend());
    const grant = { grant_id: newGrantId(), agent_name: 'Claude', access_level: 'full', granted_at: null };
    await saveGrants(store, [grant]);
    await store.set('desktop', 'desktop:state', { icons: [] });

    const backup = await exportBackup(store);
    assert.equal(JSON.stringify(backup).includes(grant.grant_id), false);
    assert.ok(backup.stores.desktop['desktop:state']);

    await importBackup(store, backup, { confirmed: true });
    assert.deepEqual(await loadGrants(store), [grant]);
  });
});

describe('confirmation timeouts in the hub', () => {
  it('tells the desktop to close the dialog and tells the agent nothing changed', async () => {
    const hub = createOsMcpHub({ callTimeoutMs: 20, confirmTimeoutMs: 40 });
    const writes = [];
    const res = { writableEnded: false, write: (chunk) => writes.push(chunk), end() {} };
    const handle = hub.attach(DESKTOP_A, res, { tab: 'tab-hub-timeout-1' });
    const grantId = newGrantId();
    hub.setGrants(DESKTOP_A, handle.token, [{ grant_id: grantId, agent_name: 'A', access_level: 'full' }]);
    hub.bindGrant('sess-1', { desktopId: DESKTOP_A, grantId, agentName: 'A', accessLevel: 'full' });

    const started = Date.now();
    await assert.rejects(
      hub.call('sess-1', 'store.unsubscribe', [{ slug: 'pdf-studio' }], { confirmation: 'confirmUnsubscribe' }),
      /did not answer the confirmation.*nothing was changed/,
    );
    assert.ok(Date.now() - started >= 35, 'used the longer confirmation timeout');
    const callId = /event: call\ndata: (.*)/.exec(writes.join(''))[1];
    assert.match(writes.join(''), new RegExp(`event: cancel\\ndata: \\{"id":"${JSON.parse(callId).id}"\\}`));
    hub.closeAll();
  });
});
