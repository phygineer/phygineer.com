import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/app.js';
import { createBuiltinSims, parseMcpManifest } from '../src/builtin-sims.js';
import { createSessionHub, toToolContent } from '../src/session-mcp.js';

const GUID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

const manifest = {
  format: 'phygineer-session-mcp@1',
  enabled: true,
  instructions: 'Drive the toy.',
  tools: [
    { name: 'observe', description: 'Read state', method: 'observe', args: ['$'], readOnly: true },
    {
      name: 'act',
      description: 'Do something',
      method: 'act',
      args: ['action'],
      inputSchema: { type: 'object', properties: { action: { type: 'object' } }, required: ['action'] },
    },
    { name: 'screenshot', description: 'Picture', method: 'png', args: [] },
  ],
};

function experiment(id, slug, extra = {}) {
  return {
    id,
    category_id: 1,
    category_slug: 'simulators',
    category_name: 'Simulators',
    category_accent: '#06b6d4',
    category_enabled: true,
    slug,
    name: `SIM-0${id}`,
    title: `Toy ${id}`,
    summary: 'A toy.',
    icon: 'orbit',
    status: 'active',
    difficulty: 'foundational',
    equation: null,
    sort_order: id,
    enabled: true,
    visible: true,
    bundle_entry: null,
    bundle_updated_at: null,
    ...extra,
  };
}

/** Just enough of the repository for these routes; hidden experiments are not returned publicly. */
function createRepo() {
  const items = [
    experiment(1, 'toy-sim'),
    experiment(2, 'plain-sim'),
    experiment(3, 'hidden-sim', { enabled: false, visible: false }),
    experiment(4, 'uploaded-sim', { bundle_entry: 'index.html' }),
  ];
  return {
    async getExperiment(ref, { includeHidden = false } = {}) {
      const exp = items.find((e) => e.slug === ref || String(e.id) === String(ref));
      return exp && (includeHidden || exp.visible) ? { ...exp } : null;
    },
  };
}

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
        continue; // comments and retry lines
      }
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
    }
  };
}

describe('session MCP manifests', () => {
  it('accepts a valid manifest and rejects broken ones', () => {
    const parsed = parseMcpManifest(JSON.stringify(manifest));
    assert.equal(parsed.enabled, true);
    assert.deepEqual(parsed.tools.map((t) => t.name), ['observe', 'act', 'screenshot']);
    assert.deepEqual(parsed.tools[2].inputSchema, { type: 'object', properties: {} });
    assert.equal(parsed.tools[0].readOnly, true);

    const broken = (patch) => () => parseMcpManifest({ ...manifest, ...patch });
    assert.throws(broken({ format: 'other' }), /format/);
    assert.throws(broken({ tools: [] }), /non-empty/);
    assert.throws(broken({ tools: [{ ...manifest.tools[0], name: 'Bad Name' }] }), /name/);
    assert.throws(broken({ tools: [{ ...manifest.tools[0], name: 'session_status' }] }), /reserved/);
    assert.throws(broken({ tools: [manifest.tools[0], manifest.tools[0]] }), /repeated/);
    assert.throws(broken({ tools: [{ ...manifest.tools[0], method: 'a.b' }] }), /method/);
    assert.throws(broken({ tools: [{ ...manifest.tools[0], args: [1] }] }), /args/);
    assert.throws(broken({ tools: [{ ...manifest.tools[0], inputSchema: { type: 'array' } }] }), /inputSchema/);
    assert.throws(broken({ tools: [{ ...manifest.tools[0], description: '' }] }), /description/);
  });

  it('ships a valid manifest for the face designer', async () => {
    const sims = createBuiltinSims();
    assert.ok(sims.list().includes('face-designer'));
    const face = sims.mcp('face-designer');
    assert.ok(face, 'face-designer/mcp.json should be enabled');
    for (const name of ['describe', 'reset', 'observe', 'act', 'screenshot']) {
      assert.ok(face.tools.some((t) => t.name === name), name);
    }
  });

  it('ships a valid manifest for the humanoid simulator that matches its page', async () => {
    const sims = createBuiltinSims();
    assert.ok(sims.list().includes('humanoid-simulator'));
    const robot = sims.mcp('humanoid-simulator');
    assert.ok(robot, 'humanoid-simulator/mcp.json should be enabled');
    for (const name of ['describe', 'reset', 'observe', 'act', 'screenshot', 'dance', 'record', 'record_routine', 'save_sequence', 'play_sequence', 'stop_sequence']) {
      assert.ok(robot.tools.some((t) => t.name === name), name);
    }

    // Every tool's method must be on the page's window.sim, which answers {sim_call} messages.
    const html = await readFile(sims.resolve('humanoid-simulator', 'index.html'), 'utf8');
    assert.match(html, /window\.addEventListener\("message"/);
    const api = /(?:\b(?:let|const|var) |,)([\w$]+)=Object\.freeze\(\{(.*?)\}\);window\.sim=\1\b/s.exec(html);
    assert.ok(api, 'window.sim object not found');
    for (const tool of robot.tools) {
      assert.match(api[2], new RegExp(`(^|,)${tool.method}:`), `window.sim.${tool.method} (tool ${tool.name})`);
    }

    // Clips are recorded in the browser and downloaded by hand from the page; nothing is sent anywhere.
    for (const id of ['tool-record', 'clip-panel', 'clip-download', 'loop-stop']) assert.match(html, new RegExp(`id="${id}"`), id);
    const appScript = /<script data-app>([\s\S]*?)<\/script>/.exec(html)[1];
    assert.doesNotMatch(appScript, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket\(/);

    // The page checks its own app script against this build stamp; keep them in step.
    const stamp = JSON.parse(/window\.__SIM_INTEGRITY=(\{.*?\});/.exec(html)[1]);
    const app = /<script data-app>([\s\S]*?)<\/script>/.exec(html)[1];
    let hash = 2166136261;
    for (let i = 0; i < app.length; i++) hash = Math.imul(hash ^ app.charCodeAt(i), 16777619) >>> 0;
    assert.equal(app.length, stamp.chars);
    assert.equal(hash.toString(16).padStart(8, '0'), stamp.fnv1a);
  });
});

describe('session MCP results', () => {
  it('turns image data URLs into image content', () => {
    assert.deepEqual(toToolContent(PNG), [{ type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' }]);
    assert.deepEqual(toToolContent('plain'), [{ type: 'text', text: 'plain' }]);

    const [textPart, image] = toToolContent({ ok: true, observation: { image: PNG, params: { age: 30 } } });
    assert.deepEqual(JSON.parse(textPart.text), { ok: true, observation: { image: '[image 1 attached]', params: { age: 30 } } });
    assert.equal(image.type, 'image');
    assert.equal(JSON.parse(toToolContent(undefined)[0].text), null);
  });
});

describe('session MCP routes', () => {
  let server;
  let baseUrl;
  let builtinDir;
  const hub = createSessionHub({ callTimeoutMs: 400, maxPending: 2, callsPerMinute: 50, graceMs: 250 });
  const streams = [];

  before(async () => {
    builtinDir = await mkdtemp(path.join(os.tmpdir(), 'phygineer-session-'));
    for (const slug of ['toy-sim', 'plain-sim', 'hidden-sim', 'uploaded-sim']) {
      await mkdir(path.join(builtinDir, slug));
      await writeFile(path.join(builtinDir, slug, 'index.html'), `<h1>${slug}</h1>`);
      if (slug !== 'plain-sim') await writeFile(path.join(builtinDir, slug, 'mcp.json'), JSON.stringify(manifest));
    }
    const app = createApp({
      repo: createRepo(),
      builtinSims: createBuiltinSims({ rootDir: builtinDir }),
      checkDb: async () => 'unconfigured',
      checkDbReady: (_req, _res, next) => next(),
      sessionHub: hub,
    });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    for (const controller of streams) controller.abort();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await rm(builtinDir, { recursive: true, force: true });
  });

  /** Open the page's bridge stream, like the browser does. */
  async function openBridge(guid = GUID, slug = 'toy-sim', tab = null) {
    const controller = new AbortController();
    streams.push(controller);
    const query = tab ? `?tab=${tab}` : '';
    const res = await fetch(`${baseUrl}/experiments/${slug}/s/${guid}/bridge${query}`, {
      headers: { Accept: 'text/event-stream' },
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/event-stream/);
    const next = sseReader(res);
    const hello = await next();
    assert.equal(hello.event, 'hello');
    return { next, token: hello.data.token, hello: hello.data, close: () => controller.abort() };
  }

  const reply = (guid, body) =>
    fetch(`${baseUrl}/experiments/toy-sim/s/${guid}/bridge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  async function connect(guid = GUID) {
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${baseUrl}/experiments/toy-sim/s/${guid}`)));
    return client;
  }

  const waitFor = async (check) => {
    for (let i = 0; i < 50 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  };

  it('serves the session page only for MCP-enabled, visible built-in experiments', async () => {
    const page = await fetch(`${baseUrl}/experiments/toy-sim/s/${GUID}`, { headers: { Accept: 'text/html' } });
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.match(await page.text(), /experiment\.js/);

    // Upper-case GUIDs work too.
    assert.equal((await fetch(`${baseUrl}/experiments/toy-sim/s/${GUID.toUpperCase()}`)).status, 200);
    for (const url of [
      `/experiments/toy-sim/s/not-a-guid`,
      `/experiments/toy-sim/s/0f8fad5b-d9cb-169f-a165-70867728950e`, // not version 4
      `/experiments/plain-sim/s/${GUID}`, // no mcp.json
      `/experiments/hidden-sim/s/${GUID}`, // hidden
      `/experiments/uploaded-sim/s/${GUID}`, // an upload replaces the built-in simulation
      `/experiments/no-such/s/${GUID}`,
    ]) {
      assert.equal((await fetch(`${baseUrl}${url}`)).status, 404, url);
    }

    // MCP clients probing for a GET stream are told to use POST.
    const stream = await fetch(`${baseUrl}/experiments/toy-sim/s/${GUID}`, { headers: { Accept: 'text/event-stream' } });
    assert.equal(stream.status, 405);

    const toy = await (await fetch(`${baseUrl}/rest/experiments/toy-sim`)).json();
    assert.equal(toy.mcp_enabled, true);
    const plain = await (await fetch(`${baseUrl}/rest/experiments/plain-sim`)).json();
    assert.equal(plain.mcp_enabled, false);
    const uploaded = await (await fetch(`${baseUrl}/rest/experiments/uploaded-sim`)).json();
    assert.equal(uploaded.mcp_enabled, false);
  });

  it('lists the manifest tools while offline and explains how to bring the session online', async () => {
    const guid = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed';
    const client = await connect(guid);
    try {
      assert.match(client.getInstructions(), /Drive the toy/);
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map((t) => t.name), ['observe', 'act', 'screenshot', 'session_status']);
      assert.equal(tools[0].annotations.readOnlyHint, true);

      const status = await client.callTool({ name: 'session_status', arguments: {} });
      assert.equal(JSON.parse(status.content[0].text).connected, false);

      const offline = await client.callTool({ name: 'observe', arguments: {} });
      assert.equal(offline.isError, true);
      assert.match(offline.content[0].text, new RegExp(`/experiments/toy-sim/s/${guid}`));

      const unknown = await client.callTool({ name: 'nope', arguments: {} });
      assert.equal(unknown.isError, true);
    } finally {
      await client.close();
    }
  });

  it('runs tool calls in the open page and returns its results, images included', async () => {
    const bridge = await openBridge();
    assert.deepEqual(bridge.hello.tools, ['observe', 'act', 'screenshot']);
    assert.match(bridge.hello.url, new RegExp(`/experiments/toy-sim/s/${GUID}$`));
    const client = await connect();
    try {
      const status = await client.callTool({ name: 'session_status', arguments: {} });
      assert.equal(JSON.parse(status.content[0].text).connected, true);

      // observe passes the whole input ("$"); the page answers with an embedded image.
      const observing = client.callTool({ name: 'observe', arguments: { compact: true } });
      const call = await bridge.next();
      assert.equal(call.event, 'call');
      assert.equal(call.data.method, 'observe');
      assert.deepEqual(call.data.args, [{ compact: true }]);

      // Only the page holding the session can answer.
      assert.equal((await reply(GUID, { token: 'wrong', id: call.data.id, result: 1 })).status, 403);
      assert.equal((await reply(GUID, { token: bridge.token, id: 'c999999', result: 1 })).status, 404);
      assert.equal(
        (await reply(GUID, { token: bridge.token, id: call.data.id, result: { params: { age: 30 }, image: PNG } })).status,
        204,
      );
      const observed = await observing;
      assert.ok(!observed.isError);
      assert.deepEqual(JSON.parse(observed.content[0].text), { params: { age: 30 }, image: '[image 1 attached]' });
      assert.deepEqual(observed.content[1], { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' });

      // Named args are passed by position; a bare image result becomes image content.
      const acting = client.callTool({ name: 'act', arguments: { action: { type: 'set', param: 'age', value: 40 } } });
      const actCall = await bridge.next();
      assert.deepEqual(actCall.data.args, [{ type: 'set', param: 'age', value: 40 }]);
      await reply(GUID, { token: bridge.token, id: actCall.data.id, error: 'unknown param "age"' });
      const failed = await acting;
      assert.equal(failed.isError, true);
      assert.match(failed.content[0].text, /unknown param/);

      const shooting = client.callTool({ name: 'screenshot', arguments: {} });
      const shot = await bridge.next();
      assert.equal(shot.data.method, 'png');
      assert.deepEqual(shot.data.args, []);
      await reply(GUID, { token: bridge.token, id: shot.data.id, result: PNG });
      assert.equal((await shooting).content[0].type, 'image');

      // A page that never answers times out.
      const slow = client.callTool({ name: 'observe', arguments: {} });
      await bridge.next();
      const timedOut = await slow;
      assert.equal(timedOut.isError, true);
      assert.match(timedOut.content[0].text, /did not answer/);
    } finally {
      await client.close();
      bridge.close();
    }
    await waitFor(() => !hub.status(GUID).connected);
    assert.equal(hub.status(GUID).connected, false);
  });

  it('hands the session to the newest tab and fails calls the old tab still held', async () => {
    const guid = '6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b';
    const first = await openBridge(guid);
    const client = await connect(guid);
    try {
      const pending = client.callTool({ name: 'observe', arguments: {} });
      await first.next();
      const second = await openBridge(guid);
      assert.equal((await first.next()).event, 'replaced');
      const result = await pending;
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /another tab/);

      // The old tab's token no longer answers calls; the new one does.
      const again = client.callTool({ name: 'observe', arguments: {} });
      const call = await second.next();
      assert.equal((await reply(guid, { token: first.token, id: call.data.id, result: 1 })).status, 403);
      await reply(guid, { token: second.token, id: call.data.id, result: { ok: true } });
      assert.deepEqual(JSON.parse((await again).content[0].text), { ok: true });
      second.close();
    } finally {
      await client.close();
      first.close();
    }
  });

  it('gives waiting calls back to the same tab when it reconnects (phone tab in the background)', async () => {
    const guid = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
    const tab = 'tab-aaaa-1111';
    const first = await openBridge(guid, 'toy-sim', tab);
    const client = await connect(guid);
    try {
      // The call reaches a stream the phone has already frozen; the same tab then reconnects.
      const pending = client.callTool({ name: 'observe', arguments: { compact: true } });
      const lost = await first.next();
      const second = await openBridge(guid, 'toy-sim', tab);
      const again = await second.next();
      assert.equal(again.event, 'call');
      assert.equal(again.data.id, lost.data.id);
      assert.deepEqual(again.data.args, [{ compact: true }]);
      assert.notEqual(second.token, first.token);
      assert.equal((await reply(guid, { token: first.token, id: again.data.id, result: 1 })).status, 403);
      await reply(guid, { token: second.token, id: again.data.id, result: { resumed: true } });
      assert.deepEqual(JSON.parse((await pending).content[0].text), { resumed: true });
      second.close();
    } finally {
      await client.close();
      first.close();
    }
  });

  it('holds the session of a closed tab for a grace period and queues calls until it returns', async () => {
    const guid = '9b2e2a3c-6f1d-4c8e-8a7b-1d2c3e4f5a6b';
    const tab = 'tab-bbbb-2222';
    const first = await openBridge(guid, 'toy-sim', tab);
    const client = await connect(guid);
    try {
      first.close();
      await waitFor(() => !hub.status(guid).connected);
      const away = hub.status(guid);
      assert.equal(away.connected, false);
      assert.equal(away.waiting_for_page, true);

      // A call made while the tab is away waits, then runs when it comes back.
      const queued = client.callTool({ name: 'observe', arguments: {} });
      await new Promise((r) => setTimeout(r, 50));
      const back = await openBridge(guid, 'toy-sim', tab);
      const call = await back.next();
      assert.equal(call.event, 'call');
      await reply(guid, { token: back.token, id: call.data.id, result: { queued: true } });
      assert.deepEqual(JSON.parse((await queued).content[0].text), { queued: true });
      assert.equal(hub.status(guid).connected, true);

      // Gone for longer than the grace period: the session ends.
      back.close();
      await new Promise((r) => setTimeout(r, 400));
      assert.deepEqual(hub.status(guid), { connected: false });
      const offline = await client.callTool({ name: 'observe', arguments: {} });
      assert.match(offline.content[0].text, /not open/);
    } finally {
      await client.close();
    }
  });

  it('limits how many calls run at once in a session', async () => {
    const guid = 'a3bb189e-8bf9-4888-9912-ace4e6543002';
    const bridge = await openBridge(guid);
    const client = await connect(guid);
    try {
      const one = client.callTool({ name: 'observe', arguments: {} });
      const two = client.callTool({ name: 'observe', arguments: {} });
      await bridge.next();
      await bridge.next();
      const three = await client.callTool({ name: 'observe', arguments: {} });
      assert.equal(three.isError, true);
      assert.match(three.content[0].text, /at once/);
      await Promise.all([one, two]); // these time out
    } finally {
      await client.close();
      bridge.close();
    }
  });

  it('serves a session helper MCP that lists experiments and makes session URLs', async () => {
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp/sessions`)));
    try {
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map((t) => t.name).sort(), ['create_session', 'list_experiments', 'session_status']);

      const { items } = JSON.parse((await client.callTool({ name: 'list_experiments', arguments: {} })).content[0].text);
      // Only visible built-ins with an enabled manifest and no upload.
      assert.deepEqual(items.map((i) => i.slug), ['toy-sim']);
      assert.deepEqual(items[0].tools, ['observe', 'act', 'screenshot']);

      const created = JSON.parse(
        (await client.callTool({ name: 'create_session', arguments: { experiment: 'toy-sim' } })).content[0].text,
      );
      assert.match(created.url, /\/experiments\/toy-sim\/s\/[0-9a-f-]{36}$/);
      assert.ok(created.url.endsWith(created.session_id));
      assert.equal((await fetch(created.url)).status, 200);

      const status = JSON.parse(
        (await client.callTool({ name: 'session_status', arguments: { session: created.url } })).content[0].text,
      );
      assert.equal(status.connected, false);

      const bad = await client.callTool({ name: 'create_session', arguments: { experiment: 'plain-sim' } });
      assert.equal(bad.isError, true);
    } finally {
      await client.close();
    }
    assert.equal((await fetch(`${baseUrl}/mcp/sessions`)).status, 405);
  });
});
