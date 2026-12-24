import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { createApp } from '../src/app.js';
import { createBuiltinSims } from '../src/builtin-sims.js';
import { createOsMcpHub } from '../src/os-mcp.js';
import {
  ACCESS_LEVEL_ORDER,
  CONFIRMATION_KEYS,
  OS_TOOLS,
  TOOL_GROUPS,
  authorizeToolCall,
  buildAppToolDefinitions,
  buildAppToolName,
  buildConfirmationPrompt,
  createActivityLog,
  getToolByName,
  getToolsByGroup,
  hasAccessLevel,
  isAppMessageAllowedToCallOsTool,
  listToolsForSession,
  needsConfirmation,
  parseAppToolName,
  summarizeArgs,
  summarizeResult,
} from '../public/os/agent-tools.js';
import { createAgentBridge, createAgentCallRunner } from '../public/os/agent.js';
import { createAppMessageHandler, createSimCaller } from '../public/os/app-frame.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';

const DESKTOP_A = 'aaaa1111-1111-4111-8111-111111111111';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

const FAKE_MANIFEST = {
  format: 'phygineer-session-mcp@1',
  enabled: true,
  tools: [
    {
      name: 'describe',
      title: 'Describe',
      description: 'Describe the app.',
      method: 'describe',
      args: [],
      inputSchema: { type: 'object', properties: {} },
      readOnly: true,
    },
    {
      name: 'load_target',
      title: 'Load target',
      description: 'Load a target image.',
      method: 'load_target',
      args: ['name'],
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string' } },
        required: ['name'],
      },
      readOnly: false,
    },
  ],
};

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

class FakeWindowTarget {
  constructor() {
    this.listeners = new Set();
  }
  addEventListener(type, fn) {
    if (type === 'message') this.listeners.add(fn);
  }
  removeEventListener(type, fn) {
    if (type === 'message') this.listeners.delete(fn);
  }
  dispatchMessage(event) {
    for (const fn of [...this.listeners]) fn(event);
  }
}

describe('OS tool table and access levels', () => {
  it('defines tools in all groups with valid schemas and access levels', () => {
    assert.deepEqual(TOOL_GROUPS, [
      'desktop',
      'widgets',
      'dock',
      'windows',
      'store',
      'apps',
      'files',
      'settings',
      'backup',
      'notifications',
    ]);

    const seenNames = new Set();
    for (const group of TOOL_GROUPS) {
      const groupTools = getToolsByGroup(group);
      assert.ok(groupTools.length >= 2, `Expected at least 2 tools in group "${group}"`);
    }

    for (const tool of OS_TOOLS) {
      assert.equal(seenNames.has(tool.name), false, `Duplicate tool name ${tool.name}`);
      seenNames.add(tool.name);
      assert.ok(TOOL_GROUPS.includes(tool.group));
      assert.ok(ACCESS_LEVEL_ORDER.includes(tool.minAccess));
      assert.equal(tool.inputSchema?.type, 'object');
      assert.ok(tool.description.length > 0);
      assert.equal(
        tool.confirmation === null || Object.values(CONFIRMATION_KEYS).includes(tool.confirmation),
        true,
      );
    }

    // Old /mcp/sessions tools are represented by apps and windows groups.
    assert.ok(getToolByName('apps.list'));
    assert.ok(getToolByName('apps.open'));
    assert.ok(getToolByName('windows.open'));
    assert.equal(getToolByName('list_experiments'), null);
    assert.equal(getToolByName('create_session'), null);
  });

  it('enforces minimum access level for every single OS tool', () => {
    const rank = { view: 0, use_apps: 1, full: 2 };

    for (const tool of OS_TOOLS) {
      for (const level of ACCESS_LEVEL_ORDER) {
        const expected = rank[level] >= rank[tool.minAccess];
        assert.equal(hasAccessLevel(level, tool.minAccess), expected);

        const listed = listToolsForSession({ accessLevel: level });
        assert.equal(
          listed.some((t) => t.name === tool.name),
          expected,
          `listToolsForSession(${level}) mismatch for ${tool.name}`,
        );

        const auth = authorizeToolCall({ toolName: tool.name, accessLevel: level });
        assert.equal(auth.ok, expected, `authorizeToolCall(${tool.name}, ${level}) mismatch`);
        if (!expected) {
          assert.equal(auth.code, 'insufficient_access');
          assert.match(auth.error, new RegExp(tool.minAccess));
        }
      }
    }

    assert.equal(hasAccessLevel('root', 'view'), false);
    assert.equal(authorizeToolCall({ toolName: 'desktop.get', accessLevel: 'invalid' }).ok, false);
    assert.equal(authorizeToolCall({ toolName: 'nope.tool', accessLevel: 'full' }).code, 'unknown_tool');
  });
});

describe('confirmations (on and off for every category)', () => {
  const cases = [
    {
      tool: 'files.empty_trash',
      key: CONFIRMATION_KEYS.permanentDeletes,
      input: {},
      matchTitle: /permanently delete/i,
    },
    {
      tool: 'backup.import',
      key: CONFIRMATION_KEYS.overwritingImports,
      input: { backup: { format: 'phygineer-backup@1' } },
      matchTitle: /overwrite desktop/i,
    },
    {
      tool: 'backup.export',
      key: CONFIRMATION_KEYS.dataLeaving,
      input: {},
      matchTitle: /export your data/i,
    },
    {
      tool: 'store.unsubscribe',
      key: CONFIRMATION_KEYS.unsubscribe,
      input: { slug: 'learning-reels' },
      matchTitle: /unsubscribe/i,
    },
  ];

  for (const { tool: toolName, key, input, matchTitle } of cases) {
    it(`gates ${toolName} on ${key} when on, and skips prompt when off`, async () => {
      const tool = getToolByName(toolName);
      assert.equal(tool.confirmation, key);

      // Default (no settings) -> confirmation ON
      assert.equal(needsConfirmation(tool, undefined), true);
      assert.equal(needsConfirmation(tool, {}), true);
      assert.equal(needsConfirmation(tool, { [key]: true }), true);
      assert.equal(needsConfirmation(tool, { [key]: false }), false);

      const prompt = buildConfirmationPrompt(tool, input, { agentName: 'Claude' });
      assert.match(prompt.title, matchTitle);
      assert.match(prompt.message, /Claude/);

      let runs = 0;
      let prompts = 0;
      let settings = { [key]: true };
      let approveNext = false;

      const runner = createAgentCallRunner({
        getSettings: () => settings,
        confirmFn: async () => {
          prompts += 1;
          return approveNext;
        },
        handlers: {
          [toolName]: async () => {
            runs += 1;
            return { ok: true };
          },
        },
      });

      // ON + user declines -> cancelled, handler never runs
      await assert.rejects(
        () => runner({ tool: toolName, access_level: 'full', input }, { agentName: 'Claude' }),
        (err) => err.code === 'USER_CANCELLED',
      );
      assert.equal(prompts, 1);
      assert.equal(runs, 0);

      // ON + user approves -> runs
      approveNext = true;
      const okApproved = await runner({ tool: toolName, access_level: 'full', input });
      assert.deepEqual(okApproved, { ok: true });
      assert.equal(prompts, 2);
      assert.equal(runs, 1);

      // OFF -> runs immediately without prompting
      settings = { [key]: false };
      const okSkipped = await runner({ tool: toolName, access_level: 'full', input });
      assert.deepEqual(okSkipped, { ok: true });
      assert.equal(prompts, 2);
      assert.equal(runs, 2);
    });
  }

  it('refuses calls below the required access level even inside desktop runner', async () => {
    let ran = false;
    const runner = createAgentCallRunner({
      getSettings: () => ({}),
      handlers: {
        'files.write': async () => {
          ran = true;
          return { ok: true };
        },
      },
    });

    await assert.rejects(
      () => runner({ tool: 'files.write', access_level: 'use_apps', input: { path: '/a', content: 'b' } }),
      /requires "full" access/i,
    );
    assert.equal(ran, false);
  });
});

describe('confirmation dialogs while an agent waits', () => {
  const unsubscribe = (slug, signal = null) => [
    { id: `c-${slug}`, tool: 'store.unsubscribe', access_level: 'full', input: { slug } },
    { agentName: 'Agent', signal },
  ];

  it('shows one dialog when the agent asks again while it is open', async () => {
    let shown = 0;
    let answer;
    let runs = 0;
    const runner = createAgentCallRunner({
      confirmFn: () => {
        shown += 1;
        return new Promise((resolve) => {
          answer = resolve;
        });
      },
      handlers: { 'store.unsubscribe': async () => ({ unsubscribed: true, run: ++runs }) },
    });
    const first = runner(...unsubscribe('pdf-studio'));
    const retry = runner(...unsubscribe('pdf-studio'));
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(shown, 1);
    answer(true);
    await Promise.all([first, retry]);
    assert.equal(runs, 2, 'both calls go ahead once the user approves');
  });

  it('closes the dialog when the server stops waiting for that call', async () => {
    let dialogSignal = null;
    const runner = createAgentCallRunner({
      confirmFn: ({ signal }) =>
        new Promise((resolve) => {
          dialogSignal = signal;
          signal.addEventListener('abort', () => resolve(false));
        }),
      handlers: { 'store.unsubscribe': async () => ({ unsubscribed: true }) },
    });
    const call = new AbortController();
    const pending = runner(...unsubscribe('pdf-studio', call.signal));
    await new Promise((r) => setTimeout(r, 0));
    call.abort();
    await assert.rejects(pending, /declined/i);
    assert.equal(dialogSignal.aborted, true);
  });

  it('does not ask when the action would change nothing', async () => {
    let shown = 0;
    const runner = createAgentCallRunner({
      confirmFn: async () => {
        shown += 1;
        return true;
      },
      skipConfirmation: (tool, input) => tool === 'store.unsubscribe' && input.slug === 'not-installed',
      handlers: { 'store.unsubscribe': async () => ({ unsubscribed: false }) },
    });
    assert.deepEqual(await runner(...unsubscribe('not-installed')), { unsubscribed: false });
    assert.equal(shown, 0);
  });
});

describe('dynamic app tools and sim_call/sim_result bridge', () => {
  it('builds and parses apps.<slug>.<tool> definitions only while windows are open', () => {
    assert.equal(buildAppToolName('chroma-construct', 'load_target'), 'apps.chroma-construct.load_target');
    assert.deepEqual(parseAppToolName('apps.chroma-construct.load_target'), {
      slug: 'chroma-construct',
      tool: 'load_target',
    });
    assert.equal(parseAppToolName('apps.list'), null);
    assert.equal(parseAppToolName('apps.INVALID.run'), null);

    // Closed -> unavailable
    const closedList = listToolsForSession({ accessLevel: 'use_apps', openApps: [] });
    assert.equal(closedList.some((t) => t.name.startsWith('apps.chroma-construct.')), false);
    assert.equal(
      authorizeToolCall({
        toolName: 'apps.chroma-construct.describe',
        accessLevel: 'use_apps',
        openApps: [],
      }).code,
      'app_not_open',
    );

    // Open -> available for use_apps & full, refused for view
    const openApps = [{ slug: 'chroma-construct', title: 'Chroma Construct', manifest: FAKE_MANIFEST }];
    const defs = buildAppToolDefinitions(openApps);
    assert.deepEqual(
      defs.map((d) => d.name),
      ['apps.chroma-construct.describe', 'apps.chroma-construct.load_target'],
    );
    assert.equal(
      authorizeToolCall({
        toolName: 'apps.chroma-construct.describe',
        accessLevel: 'view',
        openApps,
      }).code,
      'insufficient_access',
    );
    assert.equal(
      authorizeToolCall({
        toolName: 'apps.chroma-construct.load_target',
        accessLevel: 'use_apps',
        openApps,
      }).ok,
      true,
    );
  });

  it('calls app sim methods via sim_call/sim_result and ignores foreign sources', async () => {
    const windowTarget = new FakeWindowTarget();
    const otherWindow = { postMessage() {} };
    const sent = [];
    const frameWindow = {
      postMessage(msg, target) {
        sent.push({ msg, target });
        // Reply immediately for both probe and real call.
        queueMicrotask(() => {
          // Spoofed reply from another window must be ignored.
          windowTarget.dispatchMessage({
            source: otherWindow,
            data: { sim_result: msg.sim_call, result: 'spoofed' },
          });
          if (msg.method === '__phygineer_ping') {
            windowTarget.dispatchMessage({
              source: frameWindow,
              data: { sim_result: msg.sim_call, error: 'unknown method' },
            });
          } else if (msg.method === 'load_target') {
            windowTarget.dispatchMessage({
              source: frameWindow,
              data: { sim_result: msg.sim_call, result: { loaded: msg.args[0] } },
            });
          } else if (msg.method === 'boom') {
            windowTarget.dispatchMessage({
              source: frameWindow,
              data: { sim_result: msg.sim_call, error: 'bad input' },
            });
          }
        });
      },
    };

    const caller = createSimCaller({
      getFrameWindow: () => frameWindow,
      windowTarget,
      timeoutMs: 500,
      probeTimeoutMs: 100,
    });

    const result = await caller.call('load_target', ['hall_of_mirrors']);
    assert.deepEqual(result, { loaded: 'hall_of_mirrors' });
    assert.equal(sent[0].target, '*');
    assert.equal(sent[0].msg.method, '__phygineer_ping');
    assert.equal(sent[1].msg.method, 'load_target');

    await assert.rejects(() => caller.call('boom', []), /bad input/);
    caller.dispose();
  });
});

describe('prompt injection protection', () => {
  it('ensures app postMessages cannot trigger OS or agent tools', async () => {
    assert.equal(isAppMessageAllowedToCallOsTool(), false);

    const frameWindow = { postMessage() {} };
    const handler = createAppMessageHandler({
      slug: 'chroma-construct',
      store: createStore(createMemoryBackend()),
      getFrameWindow: () => frameWindow,
    });

    const maliciousMessages = [
      { phy: 'agent-call', tool: 'files.empty_trash' },
      { phy: 'os-tool', name: 'backup.export' },
      { phy: 'tool_call', tool: 'store.unsubscribe', input: { slug: 'learning-reels' } },
      { tool: 'files.empty_trash', input: {} },
      { method: 'tools/call', params: { name: 'desktop.split_folder' } },
      { sim_call: 'x', method: 'files.empty_trash', args: [] },
    ];

    for (const data of maliciousMessages) {
      const handled = await handler({ source: frameWindow, data });
      assert.equal(handled, false, `App message must not be handled: ${JSON.stringify(data)}`);
    }
  });
});

describe('activity log and browser bridge sync', () => {
  it('logs calls newest-first, redacts images/backups, notifies, and clears', () => {
    let t = 1_000;
    const log = createActivityLog({ maxEntries: 3, now: () => ++t });
    const snapshots = [];
    const unsub = log.subscribe((items) => snapshots.push(items.length));

    assert.equal(summarizeArgs({ backup: { stores: { kv: { a: '1' } } } }), '{"backup":"[backup payload]"}');
    assert.equal(summarizeResult({ shot: PNG }), '{"shot":"[image]"}');
    assert.equal(summarizeResult(null, 'boom'), 'Error: boom');

    log.add({ tool: 'desktop.get', args: {}, result: { ok: true } });
    log.add({ tool: 'backup.export', args: {}, error: 'cancelled', status: 'cancelled' });
    log.add({ tool: 'apps.open', args: { slug: 'learning-reels' }, result: { ok: true } });
    log.add({ tool: 'files.list', args: { path: '/' }, result: { entries: [] } });

    const list = log.list();
    assert.equal(list.length, 3);
    assert.equal(list[0].tool, 'files.list');
    assert.equal(list[2].tool, 'backup.export');
    assert.equal(list[2].status, 'cancelled');
    assert.equal(log.clear(), 3);
    assert.equal(log.size, 0);
    unsub();
    assert.ok(snapshots.length >= 5);
  });

  it('syncs open apps, tracks active window badges, and logs calls in browser bridge', async () => {
    const store = createStore(createMemoryBackend());
    const sources = [];
    const posts = [];
    const badgeEvents = [];

    const bridge = createAgentBridge({
      store,
      EventSourceImpl: function MockEs(url) {
        const es = new FakeEventSource(url);
        sources.push(es);
        return es;
      },
      fetchImpl: async (url, init) => {
        posts.push({ url, body: JSON.parse(init.body) });
        return { ok: true, status: url === '/mcp/bridge' ? 204 : 200, json: async () => ({ ok: true }) };
      },
      randomUuidFn: () => DESKTOP_A,
      onWindowActivity: (winId, activity) => badgeEvents.push({ winId, active: Boolean(activity) }),
      onToolCall: async (payload) => ({ ran: payload.tool }),
    });

    await bridge.start();
    await bridge.syncOpenApps(['learning-reels']);
    sources[0].emit('hello', {
      token: 'tok-abc',
      desktop_id: DESKTOP_A,
      paired_agents: [{ session_id: 's1', agent_name: 'Helper', access_level: 'use_apps' }],
    });

    await new Promise((r) => setTimeout(r, 10));
    assert.equal(posts[0].url, '/mcp/bridge/windows');
    assert.deepEqual(posts[0].body.open_apps, ['learning-reels']);

    sources[0].emit('call', {
      id: 'os1',
      session_id: 's1',
      access_level: 'use_apps',
      tool: 'apps.chroma-construct.describe',
      app_slug: 'chroma-construct',
      method: 'describe',
      args: [],
      input: {},
    });

    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(badgeEvents, [
      { winId: 'chroma-construct', active: true },
      { winId: 'chroma-construct', active: false },
    ]);
    assert.equal(bridge.activityLog.size, 1);
    assert.equal(bridge.activityLog.list()[0].tool, 'apps.chroma-construct.describe');
    assert.equal(bridge.activityLog.list()[0].agentName, 'Helper');
  });
});

describe('/mcp live tool groups, access levels, and tools/list_changed', () => {
  let server;
  let baseUrl;
  let hub;
  const builtinSims = createBuiltinSims();
  const streams = [];
  const clients = [];

  before(async () => {
    hub = createOsMcpHub({
      callTimeoutMs: 1_000,
      graceMs: 100,
      pairCodeTtlMs: 60_000,
    });
    const app = createApp({ osMcpHub: hub, builtinSims });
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

  async function openBridge(desktopId, tab = 'tab-step12-01') {
    const controller = new AbortController();
    streams.push(controller);
    const res = await fetch(`${baseUrl}/mcp/bridge?desktop=${desktopId}&tab=${tab}`, {
      headers: { Accept: 'text/event-stream' },
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    const next = sseReader(res);
    const hello = await next();
    assert.equal(hello.event, 'hello');
    return { next, token: hello.data.token, close: () => controller.abort() };
  }

  async function pairClient(desktop, accessLevel, name) {
    const client = new Client({ name, version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp/code`));
    await client.connect(transport);
    clients.push(client);

    const pairData = parseJsonText(await client.callTool({ name: 'pair', arguments: { agent_name: name } }));
    assert.equal((await desktop.next()).event, 'pair_request');

    const approve = await fetch(`${baseUrl}/mcp/pair/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        desktop: DESKTOP_A,
        token: desktop.token,
        code: pairData.code,
        access_level: accessLevel,
      }),
    });
    assert.equal(approve.status, 200);
    assert.equal((await desktop.next()).event, 'paired');
    return client;
  }

  const postJson = (pathname, body) =>
    fetch(`${baseUrl}${pathname}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('filters tools by access level, dynamically adds/removes app tools, and sends tools/list_changed', async () => {
    const desktop = await openBridge(DESKTOP_A);

    const viewClient = await pairClient(desktop, 'view', 'Viewer');
    const viewTools = (await viewClient.listTools()).tools.map((t) => t.name);
    assert.ok(viewTools.includes('desktop.get'));
    assert.ok(viewTools.includes('apps.list'));
    assert.equal(viewTools.includes('windows.open'), false);
    assert.equal(viewTools.includes('files.empty_trash'), false);

    // Refused call below access level
    const refused = await viewClient.callTool({ name: 'files.empty_trash', arguments: {} });
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /requires "full" access/i);

    const appClient = await pairClient(desktop, 'use_apps', 'App Driver');
    let listChangedCount = 0;
    appClient.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      listChangedCount += 1;
    });

    const beforeOpen = (await appClient.listTools()).tools.map((t) => t.name);
    assert.ok(beforeOpen.includes('windows.open'));
    assert.equal(beforeOpen.some((n) => n.startsWith('apps.face-designer.')), false);

    // Open face-designer window -> dynamic app tools appear & tools/list_changed fires.
    const openRes = await postJson('/mcp/bridge/windows', {
      desktop: DESKTOP_A,
      token: desktop.token,
      open_apps: ['face-designer'],
    });
    assert.equal(openRes.status, 200);
    await new Promise((r) => setTimeout(r, 80));

    const afterOpen = (await appClient.listTools()).tools.map((t) => t.name);
    assert.ok(afterOpen.includes('apps.face-designer.describe'));
    assert.ok(afterOpen.includes('apps.face-designer.reset'));

    // Calling the app tool pushes method + mapped args + app_slug down the bridge.
    const callPromise = appClient.callTool({
      name: 'apps.face-designer.reset',
      arguments: { seed: 1, task: 'free' },
    });
    const callEvent = await desktop.next();
    assert.equal(callEvent.event, 'call');
    assert.equal(callEvent.data.tool, 'apps.face-designer.reset');
    assert.equal(callEvent.data.app_slug, 'face-designer');
    assert.equal(callEvent.data.method, 'reset');
    assert.deepEqual(callEvent.data.args, [1, 'free']);
    await postJson('/mcp/bridge', {
      desktop: DESKTOP_A,
      token: desktop.token,
      id: callEvent.data.id,
      result: { ok: true, task: 'free' },
    });
    const appResult = await callPromise;
    assert.equal(appResult.isError, undefined);
    assert.deepEqual(parseJsonText(appResult), { ok: true, task: 'free' });

    // Closing the window removes the app's tools again.
    const closeRes = await postJson('/mcp/bridge/windows', {
      desktop: DESKTOP_A,
      token: desktop.token,
      open_apps: [],
    });
    assert.equal(closeRes.status, 200);
    const afterClose = (await appClient.listTools()).tools.map((t) => t.name);
    assert.equal(afterClose.some((n) => n.startsWith('apps.face-designer.')), false);

    // Full-control agent sees destructive tools flagged with destructiveHint.
    const fullClient = await pairClient(desktop, 'full', 'Admin');
    const fullTools = (await fullClient.listTools()).tools;
    const emptyTrash = fullTools.find((t) => t.name === 'files.empty_trash');
    assert.ok(emptyTrash);
    assert.equal(emptyTrash.annotations?.destructiveHint, true);

    // /mcp/sessions is retired at the Web OS cut-over.
    assert.equal((await fetch(`${baseUrl}/mcp/sessions`, { method: 'POST' })).status, 404);

    await new Promise((r) => setTimeout(r, 80));
    assert.ok(
      listChangedCount >= 1,
      `Expected notifications/tools/list_changed when window closed (got ${listChangedCount})`,
    );
    desktop.close();
  });
});
