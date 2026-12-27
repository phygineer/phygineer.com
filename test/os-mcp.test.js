import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/app.js';
import {
  ACCESS_LEVELS,
  createOsMcpHub,
  formatPairCode,
  generatePairCode,
  isDesktopId,
  isOsMcpBridgePath,
  isOsMcpPath,
  isValidAccessLevel,
  normalizePairCode,
} from '../src/os-mcp.js';
import {
  ACCESS_LEVELS as CLIENT_ACCESS_LEVELS,
  DEFAULT_ACCESS_LEVEL,
  DESKTOP_ID_KEY,
  createAgentBridge,
  createGrantId,
  loadGrants,
  parseConnectRequest,
  saveGrants,
  formatPairingCode,
  getAccessLevelLabel,
  getOrCreateDesktopId,
  isValidDesktopId,
  normalizePairingCode,
  shortDesktopId,
  validatePairingInput,
} from '../public/os/agent.js';
import { DESKTOP } from '../public/os/keys.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';

const DESKTOP_A = '11111111-1111-4111-8111-111111111111';
const DESKTOP_B = '22222222-2222-4222-8222-222222222222';
const DESKTOP_C = '33333333-3333-4333-8333-333333333333';
const DESKTOP_D = '44444444-4444-4444-8444-444444444444';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

/** Read server-sent events from a fetch response, one at a time. */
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

class FakeEventSource {
  constructor(url) {
    this.url = url;
    this.listeners = new Map();
    this.closed = false;
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  emit(type, data) {
    const event = { type, data: typeof data === 'string' ? data : JSON.stringify(data) };
    for (const fn of this.listeners.get(type) || []) {
      fn(event);
    }
  }
  close() {
    this.closed = true;
  }
}

describe('OS MCP pure helpers', () => {
  it('validates desktop ids and path matchers without overlapping /mcp/sessions', () => {
    assert.equal(isDesktopId(DESKTOP_A), true);
    assert.equal(isValidDesktopId(DESKTOP_A.toUpperCase()), true);
    assert.equal(isDesktopId('not-a-uuid'), false);
    assert.equal(isDesktopId('11111111-1111-1111-8111-111111111111'), false);

    assert.equal(isOsMcpPath('/mcp'), true);
    assert.equal(isOsMcpPath('/mcp/'), true);
    assert.equal(isOsMcpPath('/mcp/bridge'), true);
    assert.equal(isOsMcpPath('/mcp/pair/approve'), true);
    assert.equal(isOsMcpPath('/mcp/pair/revoke'), true);
    assert.equal(isOsMcpPath('/mcp/sessions'), false);
    for (const path of ['/tools/mcp', '/tools/notes/mcp', '/tools/notes/mcp/code']) assert.equal(isOsMcpPath(path), true);
    assert.equal(isOsMcpPath('/a/b/c/mcp'), false);
    assert.equal(isOsMcpPath('/experiments/foo/s/bar'), false);

    assert.equal(isOsMcpBridgePath('/mcp/bridge'), true);
    assert.equal(isOsMcpBridgePath('/mcp/bridge/resume'), true);
    assert.equal(isOsMcpBridgePath('/mcp'), false);
    assert.equal(isOsMcpBridgePath('/mcp/sessions'), false);
  });

  it('normalizes, formats, and generates unambiguous pairing codes', () => {
    assert.deepEqual(
      CLIENT_ACCESS_LEVELS.map((l) => l.id),
      ACCESS_LEVELS,
    );
    assert.equal(DEFAULT_ACCESS_LEVEL, 'view');
    assert.equal(isValidAccessLevel('view'), true);
    assert.equal(isValidAccessLevel('use_apps'), true);
    assert.equal(isValidAccessLevel('full'), true);
    assert.equal(isValidAccessLevel('admin'), false);
    assert.equal(getAccessLevelLabel('use_apps'), 'Use apps');

    for (let i = 0; i < 20; i++) {
      const code = generatePairCode();
      assert.equal(code.length, 6);
      assert.doesNotMatch(code, /[0O1I]/);
      assert.equal(normalizePairCode(` ${code.slice(0, 3)}-${code.slice(3).toLowerCase()} `), code);
      assert.equal(formatPairCode(code), `${code.slice(0, 3)}-${code.slice(3)}`);
      assert.equal(formatPairingCode(code), `${code.slice(0, 3)}-${code.slice(3)}`);
    }

    assert.equal(normalizePairingCode('ABC-DEF'), 'ABCDEF');
    assert.equal(normalizePairingCode('abc def'), 'ABCDEF');
    assert.equal(normalizePairingCode('ABC0EF'), null); // 0 disallowed
    assert.equal(normalizePairingCode('AB-CD'), null);
    assert.equal(normalizePairCode('ABC-DEF'), 'ABCDEF');
    assert.equal(normalizePairCode('12345O'), null);

    assert.equal(validatePairingInput({ code: 'abc-def', accessLevel: 'full' }).ok, true);
    assert.equal(validatePairingInput({ code: 'bad', accessLevel: 'view' }).ok, false);
    assert.equal(validatePairingInput({ code: 'ABC-DEF', accessLevel: 'nope' }).ok, false);
  });

  it('persists and reuses desktop id in storage', async () => {
    const store = createStore(createMemoryBackend());
    const first = await getOrCreateDesktopId(store, { randomUuidFn: () => DESKTOP_A.toUpperCase() });
    assert.equal(first, DESKTOP_A);
    assert.equal(await store.get(DESKTOP, DESKTOP_ID_KEY), DESKTOP_A);
    assert.equal(shortDesktopId(first), '11111111');

    const second = await getOrCreateDesktopId(store, { randomUuidFn: () => DESKTOP_B });
    assert.equal(second, DESKTOP_A);

    await store.set(DESKTOP, DESKTOP_ID_KEY, 'corrupt-id');
    const regenerated = await getOrCreateDesktopId(store, { randomUuidFn: () => DESKTOP_B });
    assert.equal(regenerated, DESKTOP_B);
  });
});

describe('browser agent bridge controller', () => {
  it('handles hello, pair_request, approve, call reply, revoke, and replaced events', async () => {
    const store = createStore(createMemoryBackend());
    const created = [];
    const posted = [];
    const announced = [];
    const pairPrompts = [];

    const bridge = createAgentBridge({
      store,
      EventSourceImpl: function MockEs(url) {
        const es = new FakeEventSource(url);
        created.push(es);
        return es;
      },
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        if (url === '/mcp/bridge/grants') {
          announced.push(body);
          return { ok: true, status: 200, json: async () => ({ ok: true, grants: 0, paired_agents: [] }) };
        }
        posted.push({ url, body });
        if (url === '/mcp/pair/approve') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              agent: {
                session_id: 'sess-1',
                agent_name: 'Helper',
                access_level: body.access_level,
                paired_at: '2026-01-01T00:00:00.000Z',
              },
            }),
          };
        }
        if (url === '/mcp/pair/revoke') {
          return { ok: true, status: 200, json: async () => ({ ok: true, revoked: 1 }) };
        }
        return { ok: true, status: 204, json: async () => null };
      },
      randomUuidFn: () => DESKTOP_A,
      onPairRequest: (req) => pairPrompts.push(req),
      onToolCall: async (payload) => ({ echoed: payload.method, args: payload.args }),
    });

    await bridge.start();
    assert.equal(created.length, 1);
    assert.match(created[0].url, new RegExp(`desktop=${DESKTOP_A}`));

    created[0].emit('hello', { token: 'tok-123', desktop_id: DESKTOP_A, paired_agents: [] });
    assert.equal(bridge.getState().connected, true);

    created[0].emit('pair_request', { agent_name: 'Helper', expires_at: '2026-01-01T00:05:00.000Z' });
    assert.equal(pairPrompts.length, 1);
    assert.equal(pairPrompts[0].agent_name, 'Helper');

    const bad = await bridge.approvePairing({ code: 'nope', accessLevel: 'view' });
    assert.equal(bad.ok, false);

    const approved = await bridge.approvePairing({ code: 'abc-def', accessLevel: 'use_apps' });
    assert.equal(approved.ok, true);
    assert.equal(bridge.getState().pairedAgents.length, 1);
    assert.equal(bridge.getState().pendingRequest, null);
    assert.equal(posted[0].url, '/mcp/pair/approve');
    assert.equal(posted[0].body.code, 'ABCDEF');
    assert.equal(posted[0].body.token, 'tok-123');

    created[0].emit('call', { id: 'os1', method: 'echo', args: ['hi'] });
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(posted[1], {
      url: '/mcp/bridge',
      body: {
        desktop: DESKTOP_A,
        token: 'tok-123',
        id: 'os1',
        result: { echoed: 'echo', args: ['hi'] },
      },
    });

    const revoked = await bridge.revokeAgent('sess-1');
    assert.equal(revoked.ok, true);
    assert.equal(bridge.getState().pairedAgents.length, 0);

    assert.deepEqual(announced, [{ desktop: DESKTOP_A, token: 'tok-123', grants: [] }]);

    created[0].emit('replaced', { reason: 'Opened elsewhere.' });
    assert.equal(bridge.getState().replaced, true);
    assert.equal(created[0].closed, true);
  });
});

describe('/mcp endpoint, bridge, pairing, revocation, and isolation', () => {
  let server;
  let baseUrl;
  let clock = 1_000_000;
  let hub;
  const streams = [];
  const clients = [];

  const testToolProvider = ({ binding }) => [
    {
      name: 'desktop_ping',
      description: 'Test tool forwarded to the paired desktop bridge.',
      inputSchema: {
        type: 'object',
        properties: { value: { type: 'string' } },
      },
      method: 'ping',
      args: ['value'],
      annotations: { readOnlyHint: binding.accessLevel === 'view' },
    },
  ];

  before(async () => {
    hub = createOsMcpHub({
      callTimeoutMs: 500,
      maxPending: 3,
      callsPerMinute: 60,
      graceMs: 200,
      pairCodeTtlMs: 60_000,
      maxPairAttemptsPerMinute: 5,
      now: () => clock,
    });
    const app = createApp({
      osMcpHub: hub,
      osMcpToolProvider: testToolProvider,
    });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    for (const c of clients) {
      await c.close().catch(() => {});
    }
    for (const controller of streams) controller.abort();
    hub.closeAll();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  async function openDesktopBridge(desktopId, tab = 'tab-12345678') {
    const controller = new AbortController();
    streams.push(controller);
    const res = await fetch(`${baseUrl}/mcp/bridge?desktop=${desktopId}&tab=${tab}`, {
      headers: { Accept: 'text/event-stream' },
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/event-stream/);
    const next = sseReader(res);
    const hello = await next();
    assert.equal(hello.event, 'hello');
    assert.equal(hello.data.desktop_id, desktopId);
    return {
      next,
      token: hello.data.token,
      hello: hello.data,
      close: () => controller.abort(),
    };
  }

  async function connectAgent() {
    const client = new Client({ name: 'test-agent', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp/code`));
    await client.connect(transport);
    clients.push(client);
    return { client, transport };
  }

  const postJson = (pathname, body) =>
    fetch(`${baseUrl}${pathname}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });


  it('announces trusted agents from IndexedDB and stops trusting them on remove or disconnect', async () => {
    const store = createStore(createMemoryBackend());
    const grantA = { grant_id: 'a'.repeat(22), agent_name: 'Claude', access_level: 'full', granted_at: '2026-12-20T00:00:00.000Z' };
    const grantB = { grant_id: 'b'.repeat(22), agent_name: 'Other', access_level: 'view', granted_at: null };
    await saveGrants(store, [grantA, grantB, { grant_id: 'bad id', access_level: 'full' }]);
    assert.deepEqual(await loadGrants(store), [grantA, grantB]);

    const announced = [];
    let es;
    const bridge = createAgentBridge({
      store,
      EventSourceImpl: function MockEs(url) {
        es = new FakeEventSource(url);
        return es;
      },
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        if (url === '/mcp/bridge/grants') announced.push(body.grants.map((g) => g.grant_id));
        return { ok: true, status: 200, json: async () => ({ ok: true, revoked: 0, paired_agents: [] }) };
      },
      randomUuidFn: () => DESKTOP_A,
    });
    await bridge.start();
    es.emit('hello', { token: 'tok-1', desktop_id: DESKTOP_A, paired_agents: [] });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(announced.at(-1), [grantA.grant_id, grantB.grant_id]);
    assert.equal(bridge.getState().trustedAgents.length, 2);

    assert.equal((await bridge.removeGrant(grantA.grant_id)).ok, true);
    assert.deepEqual(announced.at(-1), [grantB.grant_id]);
    assert.deepEqual((await loadGrants(store)).map((g) => g.grant_id), [grantB.grant_id]);

    assert.equal((await bridge.revokeAll()).ok, true);
    assert.deepEqual(announced.at(-1), []);
    assert.deepEqual(await loadGrants(store), []);
    bridge.stop();
  });

  it('reads only well-formed connect requests and makes unguessable grant ids', () => {
    assert.equal(parseConnectRequest('?connect=' + 'x'.repeat(30)), 'x'.repeat(30));
    assert.equal(parseConnectRequest('?connect=short'), null);
    assert.equal(parseConnectRequest('?store=physics'), null);
    const ids = new Set(Array.from({ length: 50 }, () => createGrantId()));
    assert.equal(ids.size, 50);
    for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{22}$/);
  });
  it('rejects /mcp/code requests with missing or unknown session ids', async () => {
    const missing = await postJson('/mcp/code', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(missing.status, 400);

    const unknown = await fetch(`${baseUrl}/mcp/code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'mcp-session-id': 'does-not-exist' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(unknown.status, 404);
  });

  it('retires /mcp/sessions at the cut-over', async () => {
    const res = await fetch(`${baseUrl}/mcp/sessions`, { method: 'POST' });
    assert.equal(res.status, 404);
  });

  it('refuses unpaired tool calls and does not leak the code in pair_request', async () => {
    const desktopA = await openDesktopBridge(DESKTOP_A, 'tab-desktop-a1');
    const { client } = await connectAgent();

    const beforePair = await client.listTools();
    assert.deepEqual(
      beforePair.tools.map((t) => t.name),
      ['pair'],
    );

    const refusedStatus = await client.callTool({ name: 'status', arguments: {} });
    assert.equal(refusedStatus.isError, true);
    assert.match(refusedStatus.content[0].text, /Not paired/i);

    const refusedTool = await client.callTool({ name: 'desktop_ping', arguments: { value: 'secret' } });
    assert.equal(refusedTool.isError, true);
    assert.match(refusedTool.content[0].text, /Not paired/i);

    const pairResult = await client.callTool({ name: 'pair', arguments: { agent_name: 'Unpaired Bot' } });
    assert.equal(pairResult.isError, undefined);
    const data = parseJsonText(pairResult);
    assert.match(data.code, /^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
    assert.match(data.message, /enter code/i);

    // Desktop receives pair_request so it can show the dialog, WITHOUT the code.
    const pairEvent = await desktopA.next();
    assert.equal(pairEvent.event, 'pair_request');
    assert.equal(pairEvent.data.agent_name, 'Unpaired Bot');
    assert.equal('code' in pairEvent.data, false);

    desktopA.close();
    await new Promise((r) => setTimeout(r, 250));
  });

  it('rejects wrong, malformed, unauthorized, and expired pairing codes', async () => {
    const desktopA = await openDesktopBridge(DESKTOP_A, 'tab-desktop-a2');
    const { client } = await connectAgent();

    const pairData = parseJsonText(await client.callTool({ name: 'pair', arguments: { agent_name: 'Expiry Bot' } }));
    const pairReq = await desktopA.next();
    assert.equal(pairReq.event, 'pair_request');

    // Wrong token
    const badToken = await postJson('/mcp/pair/approve', {
      desktop: DESKTOP_A,
      token: 'wrong-token',
      code: pairData.code,
      access_level: 'view',
    });
    assert.equal(badToken.status, 403);

    // Invalid access level
    const badLevel = await postJson('/mcp/pair/approve', {
      desktop: DESKTOP_A,
      token: desktopA.token,
      code: pairData.code,
      access_level: 'root',
    });
    assert.equal(badLevel.status, 400);

    // Wrong code
    const wrongCode = await postJson('/mcp/pair/approve', {
      desktop: DESKTOP_A,
      token: desktopA.token,
      code: 'ZZZ-ZZZ',
      access_level: 'view',
    });
    assert.equal(wrongCode.status, 400);

    // Advance past TTL so the code expires
    clock += 61_000;
    const expired = await postJson('/mcp/pair/approve', {
      desktop: DESKTOP_A,
      token: desktopA.token,
      code: pairData.code,
      access_level: 'view',
    });
    assert.equal(expired.status, 410);
    assert.equal((await expired.json()).code, 'expired_code');

    // Verify agent is still unpaired
    const stillUnpaired = await client.callTool({ name: 'status', arguments: {} });
    assert.equal(stillUnpaired.isError, true);

    desktopA.close();
    await new Promise((r) => setTimeout(r, 250));
  });

  it('pairs, forwards bridged calls, and stops calls in flight on revoke', async () => {
    const desktopA = await openDesktopBridge(DESKTOP_A, 'tab-desktop-a3');
    const { client } = await connectAgent();

    const pairData = parseJsonText(await client.callTool({ name: 'pair', arguments: { agent_name: 'Runner Bot' } }));
    assert.equal((await desktopA.next()).event, 'pair_request');

    const approveRes = await postJson('/mcp/pair/approve', {
      desktop: DESKTOP_A,
      token: desktopA.token,
      code: pairData.code.toLowerCase().replace('-', ' '),
      access_level: 'use_apps',
    });
    assert.equal(approveRes.status, 200);
    const approved = await approveRes.json();
    assert.equal(approved.ok, true);
    assert.equal(approved.agent.access_level, 'use_apps');
    const sessionId = approved.agent.session_id;

    const pairedEvent = await desktopA.next();
    assert.equal(pairedEvent.event, 'paired');
    assert.equal(pairedEvent.data.session_id, sessionId);

    // Single-use: reusing the code fails.
    const reuse = await postJson('/mcp/pair/approve', {
      desktop: DESKTOP_A,
      token: desktopA.token,
      code: pairData.code,
      access_level: 'full',
    });
    assert.equal(reuse.status, 400);

    // Tools now include status and our bridged tool.
    const afterPair = await client.listTools();
    assert.deepEqual(
      afterPair.tools.map((t) => t.name),
      ['status', 'desktop_ping'],
    );

    const status = parseJsonText(await client.callTool({ name: 'status', arguments: {} }));
    assert.equal(status.paired, true);
    assert.equal(status.access_level, 'use_apps');
    assert.equal(status.desktop_online, true);

    // Successful bridged call (including image data URL conversion).
    const pingPromise = client.callTool({ name: 'desktop_ping', arguments: { value: 'hello' } });
    const callEvent = await desktopA.next();
    assert.equal(callEvent.event, 'call');
    assert.equal(callEvent.data.method, 'ping');
    assert.deepEqual(callEvent.data.args, ['hello']);

    const replyRes = await postJson('/mcp/bridge', {
      desktop: DESKTOP_A,
      token: desktopA.token,
      id: callEvent.data.id,
      result: { ok: true, shot: PNG },
    });
    assert.equal(replyRes.status, 204);

    const pingResult = await pingPromise;
    assert.equal(pingResult.isError, undefined);
    assert.equal(pingResult.content[1].type, 'image');

    // Start another call and revoke while it is in flight!
    const inFlightPromise = client.callTool({ name: 'desktop_ping', arguments: { value: 'hang' } });
    const inFlightCall = await desktopA.next();
    assert.equal(inFlightCall.event, 'call');

    const revokeRes = await postJson('/mcp/pair/revoke', {
      desktop: DESKTOP_A,
      token: desktopA.token,
      session_id: sessionId,
    });
    assert.equal(revokeRes.status, 200);
    assert.equal((await revokeRes.json()).revoked, 1);

    const inFlightResult = await inFlightPromise;
    assert.equal(inFlightResult.isError, true);
    assert.match(inFlightResult.content[0].text, /revoked/i);

    const revokedEvent = await desktopA.next();
    assert.equal(revokedEvent.event, 'revoked');
    assert.equal(revokedEvent.data.session_id, sessionId);

    // Subsequent calls are immediately refused.
    const afterRevoke = await client.callTool({ name: 'desktop_ping', arguments: { value: 'after' } });
    assert.equal(afterRevoke.isError, true);
    assert.match(afterRevoke.content[0].text, /Not paired/i);

    desktopA.close();
    await new Promise((r) => setTimeout(r, 250));
  });

  it('isolates paired agents between desktops', async () => {
    const desktopA = await openDesktopBridge(DESKTOP_A, 'tab-iso-aaaa');
    const desktopB = await openDesktopBridge(DESKTOP_B, 'tab-iso-bbbb');
    const agentA = await connectAgent();

    const pairA = parseJsonText(await agentA.client.callTool({ name: 'pair', arguments: { agent_name: 'Agent A' } }));
    assert.equal((await desktopA.next()).event, 'pair_request');
    assert.equal((await desktopB.next()).event, 'pair_request');

    // Desktop A approves Agent A.
    const approveA = await (
      await postJson('/mcp/pair/approve', {
        desktop: DESKTOP_A,
        token: desktopA.token,
        code: pairA.code,
        access_level: 'full',
      })
    ).json();
    assert.equal(approveA.ok, true);
    assert.equal((await desktopA.next()).event, 'paired');
    const sessionA = approveA.agent.session_id;

    // Desktop B cannot see Agent A or revoke Agent A.
    assert.equal(hub.listAgents(DESKTOP_B).length, 0);
    assert.equal(hub.listAgents(DESKTOP_A).length, 1);

    const crossRevoke = await postJson('/mcp/pair/revoke', {
      desktop: DESKTOP_B,
      token: desktopB.token,
      session_id: sessionA,
    });
    assert.equal(crossRevoke.status, 404);
    assert.equal(hub.listAgents(DESKTOP_A).length, 1);

    // Desktop B cannot settle calls destined for Desktop A.
    const callPromise = agentA.client.callTool({
      name: 'desktop_ping',
      arguments: { value: 'only-for-a', desktop: DESKTOP_B, desktop_id: DESKTOP_B },
    });
    const callA = await desktopA.next();
    assert.equal(callA.event, 'call');

    const spoofReply = await postJson('/mcp/bridge', {
      desktop: DESKTOP_B,
      token: desktopB.token,
      id: callA.data.id,
      result: 'spoofed',
    });
    assert.equal(spoofReply.status, 404);

    // Legitimate reply from Desktop A succeeds.
    const goodReply = await postJson('/mcp/bridge', {
      desktop: DESKTOP_A,
      token: desktopA.token,
      id: callA.data.id,
      result: 'from-a',
    });
    assert.equal(goodReply.status, 204);
    const res = await callPromise;
    assert.equal(res.isError, undefined);
    assert.equal(res.content[0].text, 'from-a');

    // Closing Desktop A while Desktop B stays open makes Agent A offline (never falls over to B).
    desktopA.close();
    await new Promise((r) => setTimeout(r, 250));
    const offlineCall = await agentA.client.callTool({ name: 'desktop_ping', arguments: { value: 'after-a-closed' } });
    assert.equal(offlineCall.isError, true);
    assert.match(offlineCall.content[0].text, /not paired|not open/i);

    desktopB.close();
    await new Promise((r) => setTimeout(r, 250));
  });
  async function pairWith(desktop, desktopId, agentName) {
    const agent = await connectAgent();
    const pair = parseJsonText(await agent.client.callTool({ name: 'pair', arguments: { agent_name: agentName } }));
    assert.equal((await desktop.next()).event, 'pair_request');
    const approved = await (
      await postJson('/mcp/pair/approve', {
        desktop: desktopId,
        token: desktop.token,
        code: pair.code,
        access_level: 'full',
      })
    ).json();
    assert.equal(approved.ok, true);
    assert.equal((await desktop.next()).event, 'paired');
    return agent;
  }

  it('does not hand paired agents to a new connection that cannot prove it is the same desktop', async () => {
    const real = await openDesktopBridge(DESKTOP_C, 'tab-real-cccc');
    const agent = await pairWith(real, DESKTOP_C, 'Victim Bot');

    // Someone who only knows the desktop id opens a stream for it.
    const intruder = await openDesktopBridge(DESKTOP_C, 'tab-intruder-cc');
    assert.equal((await real.next()).event, 'replaced');
    assert.deepEqual(intruder.hello.paired_agents, []);
    assert.equal(intruder.hello.resume_required, true);

    // Until it proves itself, it gets no calls and cannot act for the agents.
    const blocked = await agent.client.callTool({ name: 'desktop_ping', arguments: { value: 'x' } });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /reconnecting/i);
    const revoke = await postJson('/mcp/pair/revoke', { desktop: DESKTOP_C, token: intruder.token });
    assert.equal(revoke.status, 403);
    assert.equal(hub.listAgents(DESKTOP_C).length, 1);

    // A wrong previous token disconnects the agents instead of handing them over.
    const guess = await postJson('/mcp/bridge/resume', {
      desktop: DESKTOP_C,
      token: intruder.token,
      previous_token: 'guessed-token',
    });
    assert.equal(guess.status, 403);
    assert.equal(hub.listAgents(DESKTOP_C).length, 0);

    intruder.close();
    await new Promise((r) => setTimeout(r, 250));
  });

  it('keeps paired agents when a reloaded desktop proves it holds the previous token', async () => {
    const before = await openDesktopBridge(DESKTOP_D, 'tab-before-dddd');
    const agent = await pairWith(before, DESKTOP_D, 'Reload Bot');

    const after = await openDesktopBridge(DESKTOP_D, 'tab-after-ddddd');
    assert.equal(after.hello.resume_required, true);
    const resumed = await postJson('/mcp/bridge/resume', {
      desktop: DESKTOP_D,
      token: after.token,
      previous_token: before.token,
    });
    assert.equal(resumed.status, 200);
    const body = await resumed.json();
    assert.equal(body.paired_agents.length, 1);
    assert.equal(body.paired_agents[0].agent_name, 'Reload Bot');

    const callPromise = agent.client.callTool({ name: 'desktop_ping', arguments: { value: 'again' } });
    const call = await after.next();
    assert.equal(call.event, 'call');
    const reply = await postJson('/mcp/bridge', { desktop: DESKTOP_D, token: after.token, id: call.data.id, result: 'ok' });
    assert.equal(reply.status, 204);
    assert.equal((await callPromise).content[0].text, 'ok');

    after.close();
    await new Promise((r) => setTimeout(r, 250));
  });
});
