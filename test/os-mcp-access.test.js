import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  createAgentBridge, createGrantId, createMcpAccess, createProposalPrompt, getOrCreateDesktopId, loadGrants, saveGrants,
} from '../public/os/agent.js';
import { createDispatcher, createGrants } from '../public/os/dispatch.js';
import { createDocStore } from '../public/os/doc-store.js';
import { createFs } from '../public/os/fs.js';
import { createProposalStore } from '../public/os/proposals.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { registerWorkspaceTools } from '../public/os/workspace-tools.js';
import { createApp } from '../src/app.js';
import { createOsMcpHub } from '../src/os-mcp.js';

/*
 * The whole path with nothing faked but the DOM: an MCP SDK client, the real server, the real
 * desktop bridge over its event stream, the dispatcher, the proposal store and the file system.
 */

const REDIRECT = 'http://localhost:7799/callback';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(check, what) {
  for (let i = 0; i < 200; i += 1) {
    const value = await check();
    if (value) return value;
    await wait(10);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** Just enough of the browser's EventSource. */
function eventSourceFor(baseUrl) {
  return class {
    constructor(url) {
      this.handlers = new Map();
      this.abort = new AbortController();
      void this.run(baseUrl + url).catch(() => {});
    }
    addEventListener(type, fn) {
      this.handlers.set(type, fn);
    }
    close() {
      this.abort.abort();
    }
    async run(url) {
      const res = await fetch(url, { signal: this.abort.signal });
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        for (let end; (end = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(end + 2)) {
          const block = buffer.slice(0, end);
          const type = /^event: (.*)$/m.exec(block)?.[1];
          if (type) this.handlers.get(type)?.({ data: /^data: (.*)$/m.exec(block)?.[1] });
        }
      }
    }
  };
}

describe('scoped project access over MCP', () => {
  let server;
  let hub;
  let baseUrl;
  const open = [];

  before(async () => {
    hub = createOsMcpHub({ callTimeoutMs: 3_000, confirmTimeoutMs: 6_000, graceMs: 50 });
    const app = createApp({ osMcpHub: hub, publicUrl: 'http://localhost', oauthOptions: { rateLimit: false } });
    server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    for (const close of open.splice(0).reverse()) await close();
    hub.closeAll();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const post = (path, body, type = 'application/json') => fetch(baseUrl + path, {
    method: 'POST',
    headers: { 'Content-Type': type },
    body: type === 'application/json' ? JSON.stringify(body) : new URLSearchParams(body).toString(),
  });

  /** A desktop wired as boot.js wires it. `answer` decides each review. */
  async function openDesktop() {
    const store = createStore(createMemoryBackend());
    const fs = createFs(store);
    const docStore = createDocStore(fs);
    const project = { id: 'ws-1', name: 'One', roots: ['/one', '/more'] };
    const workspaces = { get: (id) => (id === project.id ? project : null), list: () => [project] };
    const grants = createGrants();
    const dispatcher = createDispatcher({ grants, confirm: async () => true });
    const proposals = createProposalStore({ storage: store, docStore, fs, grants, workspaces });
    registerWorkspaceTools(dispatcher, {
      docStore,
      workspaces,
      proposals,
      searchIndex: { query: async () => ({ items: [] }) },
      getGrantedRoots: (c, ws) => grants.list({ callerId: c.id, workspaceId: ws.id }).map((g) => g.root),
    });
    const desk = { store, fs, docStore, project, grants, dispatcher, proposals, asked: [], answer: async () => true, offline: false };
    let access;
    desk.agent = createAgentBridge({
      store,
      EventSourceImpl: eventSourceFor(baseUrl),
      fetchImpl: (url, init) => (desk.offline ? Promise.reject(new Error('offline')) : fetch(baseUrl + url, init)),
      onToolCall: async (payload, meta) => {
        assert.equal(access.handles(payload), true);
        return access.call(payload, meta);
      },
    });
    access = createMcpAccess({ grants, workspaces, dispatcher, getState: desk.agent.getState });
    desk.agent.subscribe(() => void access.sync());
    createProposalPrompt({ proposals, ask: (q) => { desk.asked.push(q); return desk.answer(q); } });
    await docStore.write('/one/notes.md', 'hello from the project');
    await docStore.write('/two/secret.md', 'secret');
    await desk.agent.start();
    await until(() => desk.agent.getState().connected, 'the bridge');
    open.push(() => desk.agent.stop());
    return desk;
  }

  async function connect(path, headers = {}) {
    const client = new Client({ name: 'access-test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(baseUrl + path), { requestInit: { headers } }));
    open.push(() => client.close().catch(() => {}));
    return client;
  }

  /** Mode 1: a short code the user types on the desktop. */
  async function withCode(desk, { accessLevel = 'full', path = '/mcp/code' } = {}) {
    const client = await connect(path);
    const { code } = JSON.parse((await client.callTool({ name: 'pair', arguments: { agent_name: 'Coder' } })).content[0].text);
    const res = await desk.agent.approvePairing({ code, accessLevel, workspace: { id: 'ws-1', roots: ['/one'] } });
    assert.equal(res.ok, true, res.error);
    return client;
  }

  /** Mode 2: OAuth sign-in, with the grant kept by the desktop. */
  async function withOAuth(desk, { accessLevel = 'full' } = {}) {
    const reg = await (await post('/register', { client_name: 'Signer', redirect_uris: [REDIRECT] })).json();
    const verifier = randomBytes(32).toString('base64url');
    const query = new URLSearchParams({
      response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), resource: 'http://localhost/mcp',
    });
    const auth = await fetch(`${baseUrl}/authorize?${query}`, { redirect: 'manual' });
    const request = new URL(auth.headers.get('location'), baseUrl).searchParams.get('connect');
    const grant = {
      grant_id: createGrantId(), agent_name: 'Signer', access_level: accessLevel, granted_at: null, workspace_id: 'ws-1', roots: ['/one'],
    };
    await saveGrants(desk.store, [...await loadGrants(desk.store), grant]);
    const approved = await (await post('/mcp/oauth/approve', {
      request, desktop: await getOrCreateDesktopId(desk.store), grant_id: grant.grant_id, access_level: accessLevel, workspace_id: 'ws-1',
    })).json();
    await desk.agent.announceGrants();
    const tokens = await (await post('/token', {
      grant_type: 'authorization_code', client_id: reg.client_id, code: new URL(approved.redirect).searchParams.get('code'),
      code_verifier: verifier, redirect_uri: REDIRECT, resource: 'http://localhost/mcp',
    }, 'application/x-www-form-urlencoded')).json();
    return connect('/mcp', { Authorization: `Bearer ${tokens.access_token}` });
  }

  const call = (client, name, args = {}) => client.callTool({ name, arguments: args });
  const errorOf = (result) => {
    assert.equal(result.isError, true, JSON.stringify(result));
    return result._meta?.['phygineer/error'];
  };

  for (const [mode, signIn] of [['pairing code', withCode], ['OAuth', withOAuth]]) {
    it(`${mode}: reads, proposes a write, is reviewed, then is revoked`, async () => {
      const desk = await openDesktop();
      const client = await signIn(desk);

      // The same scoped read, as a tool and as a resource.
      const read = await call(client, 'workspace.read_file', { path: '/one/notes.md' });
      assert.equal(read.structuredContent.text, 'hello from the project');
      const { document } = read.structuredContent;
      assert.equal(document.revision, (await desk.docStore.stat('/one/notes.md')).rev);
      const resource = await client.readResource({ uri: document.uri });
      assert.equal(resource.contents[0].text, 'hello from the project');
      assert.equal(resource.contents[0]._meta.revision, document.revision);
      const { resources } = await client.listResources();
      assert.deepEqual(resources.map((r) => r.uri), ['phygineer://workspace/ws-1', document.uri]);

      // Out of scope, including parts of the project this agent was not given.
      for (const path of ['/two/secret.md', '/more/x.md', '/one/../two/secret.md']) {
        errorOf(await call(client, 'workspace.read_file', { path }));
        errorOf(await call(client, 'workspace.propose_changes', { ops: [{ kind: 'create', path, content: 'x' }] }));
      }
      assert.deepEqual(await desk.proposals.list(), []);

      // The same write proposal. Nothing changes until the user has answered.
      let answer;
      desk.answer = () => new Promise((resolve) => { answer = resolve; });
      const made = await call(client, 'workspace.propose_changes', {
        summary: 'Tidy up',
        ops: [
          { kind: 'write', path: '/one/notes.md', baseRevision: document.revision, content: 'edited by the agent' },
          { kind: 'create', path: '/one/brief.md', content: '# Brief' },
        ],
      });
      const { proposalId, status } = made.structuredContent;
      assert.equal(status, 'pending');
      await until(() => answer, 'the review');
      assert.match(desk.asked[0].message, /\/one\/notes\.md.*\/one\/brief\.md/);
      assert.equal((await desk.docStore.stat('/one/notes.md')).rev, document.revision);
      answer(true);
      const outcome = await until(async () => {
        const { structuredContent } = await call(client, 'workspace.get_proposal', { proposalId });
        return structuredContent.status !== 'pending' && structuredContent;
      }, 'the outcome');
      assert.equal(outcome.status, 'applied');
      const now = await call(client, 'workspace.read_file', { path: '/one/notes.md' });
      assert.equal(now.structuredContent.text, 'edited by the agent');
      assert.equal(now.structuredContent.rev, outcome.ops[0].appliedRevision);

      // A stale write is a typed conflict.
      desk.answer = async () => true;
      const stale = errorOf(await call(client, 'workspace.write_file', { path: '/one/notes.md', content: 'x', expectedRev: document.revision }));
      assert.deepEqual([stale.code, stale.path, stale.expected, stale.actual],
        ['conflict', '/one/notes.md', document.revision, now.structuredContent.rev]);

      // Revoke: listed as connected, then every further call fails, and so does a waiting approval.
      desk.answer = () => new Promise(() => {});
      const waiting = await call(client, 'workspace.propose_changes', { ops: [{ kind: 'create', path: '/one/late.md', content: 'late' }] });
      const [row] = desk.agent.listClients();
      assert.equal(row.kind, mode === 'OAuth' ? 'oauth' : 'code');
      assert.deepEqual([row.accessLevel, row.workspaceId, row.roots], ['full', 'ws-1', ['/one']]);
      assert.equal((await desk.agent.revokeClient(row.id)).ok, true);
      assert.deepEqual(desk.agent.listClients(), []);
      errorOf({ ...await call(client, 'workspace.read_file', { path: '/one/notes.md' }) });
      await assert.rejects(client.readResource({ uri: document.uri }));
      const late = await desk.proposals.get(waiting.structuredContent.proposalId);
      const refused = await desk.proposals.approve(late.id, [late.ops[0].id]);
      assert.equal(refused.ops[0].error.code, 'revoked');
      await assert.rejects(desk.docStore.stat('/one/late.md'));
    });

    it(`${mode}: read-only access cannot propose or write`, async () => {
      const desk = await openDesktop();
      const client = await signIn(desk, { accessLevel: 'view' });
      assert.equal((await call(client, 'workspace.read_file', { path: '/one/notes.md' })).isError, undefined);
      const names = (await client.listTools()).tools.map((t) => t.name);
      assert.equal(names.includes('workspace.propose_changes'), false);
      errorOf(await call(client, 'workspace.propose_changes', { ops: [{ kind: 'create', path: '/one/a', content: '' }] }) );
      errorOf(await call(client, 'workspace.write_file', { path: '/one/a', content: '', expectedRev: null }));
      assert.equal(desk.asked.length, 0);
    });
  }

  it('refuses on the desktop at once, even when the server cannot be told', async () => {
    const desk = await openDesktop();
    await withCode(desk);
    const [row] = desk.agent.listClients();
    const { callerId: caller } = await until(() => desk.grants.list()[0], 'the grant');
    desk.offline = true;
    const revoking = desk.agent.revokeClient(row.id);
    assert.deepEqual(desk.grants.list({ callerId: caller }), [], 'gone before the server answers');
    const res = await revoking;
    assert.equal(res.ok, false);
    assert.match(res.error, /refuses the agent now/i);
    desk.offline = false;
  });

  it('sends a revoke again when the server still lists the agent after a reconnect', async () => {
    const posted = [];
    let source;
    const bridge = createAgentBridge({
      store: createStore(createMemoryBackend()),
      EventSourceImpl: class {
        constructor() { this.on = new Map(); source = this; }
        addEventListener(type, fn) { this.on.set(type, fn); }
        close() {}
      },
      fetchImpl: async (url, init) => {
        if (url === '/mcp/pair/revoke') posted.push(JSON.parse(init.body).session_id);
        return { ok: posted.length > 1, status: posted.length > 1 ? 200 : 503, json: async () => ({}) };
      },
    });
    await bridge.start();
    const hello = () => source.on.get('hello')({ data: JSON.stringify({ token: 't', paired_agents: [{ session_id: 's1', agent_name: 'A', access_level: 'full' }] }) });
    await hello();
    assert.equal((await bridge.revokeAgent('s1')).ok, false);
    await hello();
    assert.deepEqual(posted, ['s1', 's1']);
    assert.deepEqual(bridge.getState().pairedAgents, []);
    bridge.stop();
  });

  it('stops a question when the client cancels the call or is revoked', async () => {
    const desk = await openDesktop();
    const client = await withCode(desk);
    let signal;
    desk.answer = (q) => new Promise((resolve) => { signal = q.signal; signal.addEventListener('abort', () => resolve(false)); });

    const abort = new AbortController();
    const call1 = client.callTool({ name: 'workspace.write_file', arguments: { path: '/one/a.md', content: 'a', expectedRev: null } }, undefined, { signal: abort.signal });
    await until(() => signal, 'the first question');
    abort.abort();
    await assert.rejects(call1);
    await until(() => signal.aborted, 'the question to close');

    signal = null;
    const call2 = call(client, 'workspace.write_file', { path: '/one/b.md', content: 'b', expectedRev: null });
    await until(() => signal, 'the second question');
    await desk.agent.revokeAll();
    errorOf(await call2);
    await until(() => signal.aborted, 'the question to close');
    for (const path of ['/one/a.md', '/one/b.md']) await assert.rejects(desk.docStore.stat(path));
    const all = await desk.proposals.list();
    assert.deepEqual(all.map((p) => p.status), ['declined', 'declined']);
  });

  it('serves a client that reads the tool list once, and says what a session can do', async () => {
    const desk = await openDesktop();
    const client = await connect('/mcp/code?tools=static');
    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const name of ['pair', 'status', 'workspace.read_file', 'workspace.propose_changes', 'workspace.run_command']) {
      assert.ok(names.includes(name), name);
    }
    errorOf({ ...await call(client, 'workspace.read_file', { path: '/one/notes.md' }) }); // Listed is not allowed.
    const { code } = JSON.parse((await call(client, 'pair')).content[0].text);
    await desk.agent.approvePairing({ code, accessLevel: 'use_apps', workspace: { id: 'ws-1', roots: ['/one'] } });
    assert.equal((await call(client, 'workspace.read_file', { path: '/one/notes.md' })).isError, undefined);
    errorOf(await call(client, 'workspace.write_file', { path: '/one/x', content: '', expectedRev: null }));
    const status = JSON.parse((await call(client, 'status')).content[0].text);
    assert.ok(status.capabilities.tools.includes('workspace.list_commands'));
    assert.equal(status.capabilities.tools.includes('workspace.write_file'), false);
    assert.equal(status.capabilities.resources[0], 'phygineer://workspace/ws-1');
  });

  it('runs app commands under the same access', async () => {
    const desk = await openDesktop();
    const params = { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] };
    desk.dispatcher.registerCommand({ id: 'demo.count', title: 'Count', params, effect: 'read' }, () => 22);
    desk.dispatcher.registerCommand({ id: 'demo.clear', title: 'Clear', params, effect: 'write' }, () => 'cleared');
    const client = await withCode(desk, { accessLevel: 'use_apps' });
    const listed = await call(client, 'workspace.list_commands');
    assert.deepEqual(listed.structuredContent.commands.map((c) => c.id), ['demo.count', 'demo.clear']);
    const run = (id, path) => call(client, 'workspace.run_command', { id, params: { path } });
    assert.equal((await run('demo.count', '/one/notes.md')).structuredContent.result, 22);
    assert.equal(errorOf(await run('demo.count', '/two/secret.md')).code, 'denied');
    assert.equal(errorOf(await run('demo.clear', '/one/notes.md')).code, 'denied');
    assert.equal(errorOf(await run('demo.nope', '/one/notes.md')).code, 'not-found');
  });

  it('keeps a signed-in agent\'s proposal valid after it disconnects', async () => {
    const desk = await openDesktop();
    desk.answer = () => new Promise(() => {});
    const client = await withOAuth(desk);
    const made = await call(client, 'workspace.propose_changes', { ops: [{ kind: 'create', path: '/one/later.md', content: 'later' }] });
    await client.close();
    await wait(30);
    const p = await desk.proposals.get(made.structuredContent.proposalId);
    assert.equal((await desk.proposals.approve(p.id, [p.ops[0].id])).status, 'applied');
    const [grant] = await loadGrants(desk.store);
    assert.equal(JSON.stringify(p).includes(grant.grant_id), false, 'the grant id is not written into proposals');
  });
});

it('An agent of a few apps is held to them by the desktop itself', async () => {
  const { refusedByScope, sanitizeGrantList } = await import('../public/os/agent.js');
  const categoryOf = (slug) => ({ notes: 'tools', docs: 'tools', chess: 'games' })[slug];
  const grant = (id, scope) => ({ grant_id: id.repeat(22), access_level: 'use_apps', ...(scope ? { scope, scope_title: 'X' } : {}) });
  const trustedAgents = sanitizeGrantList([grant('a', 'tools/notes'), grant('b', 'tools'), grant('c'), grant('d', '../x')]);
  assert.deepEqual(trustedAgents.map((g) => g.scope), ['tools/notes', 'tools', undefined, undefined]);
  // The server claims no limit; what this desktop recorded wins.
  const pairedAgents = [...trustedAgents.map((g, i) => ({ session_id: `s${i}`, grant_id: g.grant_id })), { session_id: 'code', scope: 'tools/notes' }];
  const refused = (session, tool) => Boolean(refusedByScope({ session_id: session, tool }, { trustedAgents, pairedAgents }, categoryOf));
  assert.deepEqual(['apps.notes.list_notes', 'apps.docs.search', 'files.read'].map((tool) => refused('s0', tool)), [false, true, true]);
  assert.deepEqual(['apps.docs.search', 'apps.chess.move', 'files.read'].map((tool) => refused('s1', tool)), [false, true, true]);
  assert.equal(refused('s2', 'files.read'), false);
  assert.deepEqual(['apps.notes.list_notes', 'files.read'].map((tool) => refused('code', tool)), [false, true]);
});
