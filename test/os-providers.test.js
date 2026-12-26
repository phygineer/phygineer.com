import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { statSync } from 'node:fs';
import { describe, it } from 'node:test';
import { createSseParser } from '../public/os/providers/sse.js';
import { INVALID_JSON, redactSecrets } from '../public/os/providers/shared.js';
import { ANTHROPIC_KEY, classifyApiError, createAnthropicProvider } from '../public/os/providers/anthropic.js';
import { createQwenReader } from '../public/os/providers/qwen-text.js';
import { MODEL_CACHE, checkDevice, createLocalProvider } from '../public/os/providers/local.js';
import { DOWNLOAD_BYTES, ENGINE, MODEL_FILES, MODEL_PARTS, PART_BYTES } from '../public/os/providers/local-model.js';
import { createProviderRegistry } from '../public/os/providers/index.js';

const KEY = 'sk-ant-api03-TESTONLYNOTAREALKEY';
const TOOLS = [{
  name: 'workspace.read_file', description: 'Read a file.',
  inputSchema: { type: 'object', properties: { path: { type: 'string' }, start: { type: 'integer' } }, required: ['path'] },
}];

const secretsWith = (key = KEY) => {
  let value = key;
  return { get: async () => value, set: async (next) => { value = next; }, clear: async () => { value = null; } };
};
const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
/** A response whose body arrives in pieces of `size` bytes. */
const streamed = (text, size = 1e9) => {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size));
      c.close();
    },
  }), { status: 200 });
};
const failed = (status, type, message, headers = {}) =>
  new Response(JSON.stringify({ type: 'error', error: { type, message } }), { status, headers });
async function collect(stream) {
  const out = [];
  for await (const event of stream) out.push(event);
  return out;
}
const textOf = (events) => events.filter((e) => e.type === 'text' && !e.note).map((e) => e.text).join('');

function turn({ text = 'Reading é✓ now.', json = ['{"pa', 'th":"a', '.md"}'], stop = 'tool_use', note = '' } = {}) {
  return [
    { type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    ...(note ? [{ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: note } }] : []),
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'ping' },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 1 },
    ...(json ? [
      { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'workspace_read_file', input: {} } },
      ...json.map((partial_json) => ({ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json } })),
      { type: 'content_block_stop', index: 2 },
    ] : []),
    { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 42 } },
    { type: 'message_stop' },
  ];
}
const ask = { messages: [{ role: 'system', content: 'Rules' }, { role: 'user', content: 'Hi' }], tools: TOOLS };

describe('SSE parser', () => {
  it('gives the same events however the text is split', () => {
    const text = ': hello\r\nevent: a\r\ndata: {"x":1}\r\n\r\ndata: one\ndata: two\n\nevent: b\rdata: 3\r\r\n';
    const whole = createSseParser().push(text);
    assert.deepEqual(whole, [{ event: 'a', data: '{"x":1}' }, { event: 'message', data: 'one\ntwo' }, { event: 'b', data: '3' }]);
    for (let size = 1; size < text.length; size++) {
      const parser = createSseParser();
      const out = [];
      for (let i = 0; i < text.length; i += size) out.push(...parser.push(text.slice(i, i + size)));
      assert.deepEqual(out, whole, `pieces of ${size}`);
    }
  });
});

describe('Anthropic provider', () => {
  it('reads a turn the same way for every split of the bytes, including inside a character', async () => {
    const body = sse(turn({ note: 'Looking.' }));
    const expected = [
      { type: 'text', text: 'Looking.', note: true },
      { type: 'text', text: 'Reading é✓ now.' },
      { type: 'usage', input: 15, output: 42 },
      { type: 'tool_call', id: 'toolu_1', name: 'workspace.read_file', args: { path: 'a.md' } },
      { type: 'done' },
    ];
    for (const size of [1, 2, 3, 7, 64, 1e9]) {
      const provider = createAnthropicProvider({ secrets: secretsWith(), fetch: async () => streamed(body, size) });
      assert.deepEqual(await collect(provider.stream(ask)), expected, `pieces of ${size}`);
    }
  });

  it('sends the key only as a header to Anthropic, and echoes the exact blocks of an earlier turn', async () => {
    const sent = [];
    const provider = createAnthropicProvider({
      secrets: secretsWith(),
      fetch: async (url, init) => { sent.push({ url, init }); return streamed(sse(turn())); },
    });
    await collect(provider.stream(ask));
    await collect(provider.stream({
      ...ask,
      messages: [...ask.messages,
        { role: 'assistant', content: 'Reading é✓ now.', tool_calls: [{ id: 'toolu_1', name: 'workspace.read_file', args: { path: 'a.md' } }] },
        { role: 'tool', tool_call_id: 'toolu_1', ok: false, error: { code: 'not_found', message: 'No such file' } }],
    }));
    for (const { url, init } of sent) {
      assert.equal(new URL(url).origin, 'https://api.anthropic.com');
      assert.ok(!url.includes(KEY) && !init.body.includes(KEY));
      assert.equal(init.headers['x-api-key'], KEY);
      assert.equal(init.headers['anthropic-dangerous-direct-browser-access'], 'true');
      assert.equal(init.credentials, 'omit');
    }
    const first = JSON.parse(sent[0].init.body);
    assert.equal(first.model, 'claude-opus-5-6');
    assert.equal(first.system, 'Rules');
    assert.equal(first.tools[0].name, 'workspace_read_file');
    for (const gone of ['temperature', 'top_p', 'top_k', 'tool_choice']) assert.ok(!(gone in first), gone);
    const [, assistant, result] = JSON.parse(sent[1].init.body).messages;
    assert.deepEqual(assistant.content.map((b) => b.type), ['thinking', 'text', 'tool_use']);
    assert.equal(assistant.content[0].signature, 'SIG');
    assert.deepEqual(result.content[0], {
      type: 'tool_result', tool_use_id: 'toolu_1', is_error: true,
      content: '{"error":{"code":"not_found","message":"No such file"}}',
    });
  });

  it('marks tool arguments that are not valid JSON instead of guessing', async () => {
    for (const json of [['{"path":"a'], ['[1,2]'], ['"text"']]) {
      const provider = createAnthropicProvider({ secrets: secretsWith(), fetch: async () => streamed(sse(turn({ json }))) });
      const call = (await collect(provider.stream(ask))).find((e) => e.type === 'tool_call');
      assert.deepEqual(call.args, { [INVALID_JSON]: json.join('') });
    }
  });

  it('never hands over a tool call from an answer that was cut off', async () => {
    const cut = sse(turn()).split('event: message_delta')[0];
    for (const [body, code] of [[sse(turn({ stop: 'max_tokens' })), 'max_tokens'], [sse(turn({ stop: 'refusal' })), 'refusal'], [cut, 'network']]) {
      const events = await collect(createAnthropicProvider({ secrets: secretsWith(), fetch: async () => streamed(body) }).stream(ask));
      assert.equal(events.at(-1).type, 'error');
      assert.equal(events.at(-1).code, code);
      assert.ok(!events.some((e) => e.type === 'tool_call' || e.type === 'done'));
    }
  });

  it('names each failure, and never repeats the key in it', async () => {
    const cases = [
      [401, 'authentication_error', `invalid x-api-key ${KEY}`, 'bad_key'],
      [403, 'permission_error', `No access ${KEY}`, 'permission'],
      [400, 'invalid_request_error', 'Your credit balance is too low', 'quota'],
      [402, 'billing_error', 'Billing', 'quota'],
      [400, 'invalid_request_error', 'prompt is too long: 1 > 0', 'context_too_long'],
      [401, 'authentication_error', 'CORS requests are not allowed for this Organization', 'permission'],
      [400, 'invalid_request_error', `Bad ${KEY}`, 'bad_request'],
    ];
    for (const [status, type, message, code] of cases) {
      const events = await collect(createAnthropicProvider({ secrets: secretsWith(), fetch: async () => failed(status, type, message) }).stream(ask));
      assert.equal(events.length, 1);
      assert.equal(events[0].code, code);
      assert.ok(!JSON.stringify(events).includes(KEY));
    }
    assert.equal(classifyApiError(0, 'overloaded_error').code, 'overloaded');
  });

  it('tries again when Anthropic is busy, then gives up', async () => {
    let calls = 0;
    const busyOnce = async () => (++calls === 1 ? failed(529, 'overloaded_error', 'Busy') : streamed(sse(turn({ json: null, stop: 'end_turn' }))));
    const events = await collect(createAnthropicProvider({ secrets: secretsWith(), fetch: busyOnce, retryDelayMs: 1 }).stream(ask));
    assert.equal(events.at(-1).type, 'done');
    calls = 0;
    const limited = async () => { calls++; return failed(429, 'rate_limit_error', 'Slow down'); };
    const after = await collect(createAnthropicProvider({ secrets: secretsWith(), fetch: limited, retryDelayMs: 1 }).stream(ask));
    assert.equal(after[0].code, 'rate_limited');
    assert.equal(calls, 3);
  });

  it('stops on cancel, both while waiting and while reading', async () => {
    const hang = (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('x'))));
    const half = async (_url, { signal }) => new Response(new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(sse(turn().slice(0, 7))));
        signal.addEventListener('abort', () => c.error(new Error('x')));
      },
    }));
    for (const fetch of [hang, half]) {
      const stop = new AbortController();
      setTimeout(() => stop.abort(), 20);
      await assert.rejects(collect(createAnthropicProvider({ secrets: secretsWith(), fetch }).stream({ ...ask, signal: stop.signal })), { name: 'AbortError' });
    }
  });

  it('reports a connection that goes silent, and one that is missing', async () => {
    const silent = (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('x'))));
    const quiet = await collect(createAnthropicProvider({ secrets: secretsWith(), fetch: silent, idleMs: 20 }).stream(ask));
    assert.equal(quiet[0].code, 'network');
    const down = async () => { throw new TypeError('Failed to fetch'); };
    const offline = createAnthropicProvider({ secrets: secretsWith(), fetch: down, isOnline: () => false });
    assert.equal((await collect(offline.stream(ask)))[0].code, 'offline');
    assert.deepEqual(await offline.status(), { state: 'offline' });
  });

  it('asks for a key, and checks one without spending tokens', async () => {
    const urls = [];
    const provider = createAnthropicProvider({ secrets: secretsWith(null), fetch: async (url, init) => { urls.push([url, init.method]); return Response.json({}); } });
    assert.equal((await collect(provider.stream(ask)))[0].code, 'no_key');
    assert.deepEqual(await provider.status(), { state: 'needs_key' });
    assert.equal(await provider.checkKey(` ${KEY}\n`), KEY);
    assert.deepEqual(urls, [['https://api.anthropic.com/v1/models/claude-opus-5-6', undefined]]);
    await assert.rejects(provider.checkKey('two words'), { code: 'bad_key' });
    assert.equal(redactSecrets(`x ${KEY} y`), 'x [key removed] y');
  });

  it('keeps the key under one storage name with the secret: prefix', async () => {
    const saved = new Map();
    const store = { get: async (_s, k) => saved.get(k), set: async (_s, k, v) => { saved.set(k, v); }, delete: async (_s, k) => { saved.delete(k); } };
    const registry = createProviderRegistry({ store, local: { describe: () => ({ id: 'local' }) } });
    await registry.get('anthropic').saveKey(KEY);
    assert.equal(ANTHROPIC_KEY, 'secret:anthropic-api-key');
    assert.deepEqual([...saved], [[ANTHROPIC_KEY, KEY]]);
    await registry.get('anthropic').removeKey();
    assert.equal(saved.size, 0);
  });
});

describe('Qwen text reader', () => {
  const schemaFor = () => TOOLS[0].inputSchema;
  const read = (text, size) => {
    const reader = createQwenReader(schemaFor);
    const out = [];
    for (let i = 0; i < text.length; i += size) out.push(...reader.push(text.slice(i, i + size)));
    out.push(...reader.end());
    return { text: out.filter((o) => o.type === 'text').map((o) => o.text).join(''), calls: out.filter((o) => o.type === 'call').map(({ name, args }) => ({ name, args })) };
  };
  it('finds text and calls for every split', () => {
    const text = '<think>\nhm\n</think>\nOk < then.\n<tool_call>\n<function=workspace_read_file>\n<parameter=path>\na </b> c.md\n</parameter>\n<parameter=start>\n12\n</parameter>\n</function>\n</tool_call> end';
    for (let size = 1; size <= text.length; size++) {
      const got = read(text, size);
      assert.deepEqual(got.calls, [{ name: 'workspace_read_file', args: { path: 'a </b> c.md', start: 12 } }]);
      assert.equal(got.text, '\nOk < then.\n end');
    }
  });
  it('marks calls it cannot read', () => {
    for (const bad of ['<tool_call>nonsense</tool_call>', '<tool_call><function=x><parameter=path>a.md', '<tool_call>{"name":1}</tool_call>']) {
      const { calls } = read(bad, 5);
      assert.equal(calls.length, 1);
      assert.ok(INVALID_JSON in calls[0].args, bad);
    }
  });
});

describe('Local model provider', () => {
  /** A cache that keeps only sizes, so the test does not hold the whole model. */
  function fakeCaches() {
    const all = new Map();
    return {
      all,
      open: async (name) => {
        if (!all.has(name)) all.set(name, new Map());
        const items = all.get(name);
        return { match: async (key) => (items.has(key) ? { key } : undefined), put: async (key) => { items.set(key, true); } };
      },
      has: async (name) => all.has(name),
      delete: async (name) => all.delete(name),
    };
  }
  const full = async (caches) => {
    const cache = await caches.open(MODEL_CACHE);
    for (const part of MODEL_PARTS) await cache.put(part.key);
    await cache.put(ENGINE.url);
  };
  const base = (extra = {}) => ({ checkDevice: async () => ({ ok: true }), storage: null, locks: null, crypto: webcrypto, ...extra });

  it('has parts that cover every file exactly once', () => {
    for (const file of MODEL_FILES) {
      const parts = MODEL_PARTS.filter((part) => part.path === file.path);
      assert.equal(parts.reduce((n, part) => n + part.size, 0), file.size);
      let at = 0;
      for (const part of parts) {
        assert.equal(part.start, at);
        assert.ok(part.size <= PART_BYTES);
        assert.match(part.sha256, /^[0-9a-f]{64}$/);
        at = part.end;
      }
    }
    assert.equal(statSync(new URL('../public/os/providers/ort-webgpu.wasm', import.meta.url)).size, ENGINE.size);
    assert.equal(MODEL_FILES.reduce((n, f) => n + f.size, ENGINE.size), DOWNLOAD_BYTES);
  });

  it('does not download until asked, and refuses files that are not the expected ones', async () => {
    const caches = fakeCaches();
    const urls = [];
    const fetch = async (url, init) => {
      urls.push(url);
      const whole = !init.headers;
      const size = whole ? ENGINE.size : Number(/-(\d+)$/.exec(init.headers.Range)[1]) - Number(/=(\d+)-/.exec(init.headers.Range)[1]) + 1;
      return new Response(new Uint8Array(size), { status: whole ? 200 : 206 });
    };
    const provider = createLocalProvider(base({ caches, fetch }));
    assert.equal((await provider.status()).state, 'needs_download');
    assert.equal((await collect(provider.stream(ask)))[0].code, 'not_downloaded');
    assert.equal(urls.length, 0);
    await assert.rejects(provider.download(), { code: 'bad_download' });
    // The engine came from this site and is kept, so the next attempt carries on from there.
    assert.deepEqual([...caches.all.get(MODEL_CACHE).keys()], [ENGINE.url]);
    assert.equal((await provider.status()).stored, ENGINE.size);
  });

  it('can stop a download and says when there is no room', async () => {
    const hang = (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('x'))));
    const provider = createLocalProvider(base({ caches: fakeCaches(), fetch: hang }));
    const done = provider.download();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal((await provider.status()).state, 'downloading');
    provider.cancelDownload();
    await assert.rejects(done, { name: 'AbortError' });
    assert.equal((await provider.status()).state, 'needs_download');
    const small = createLocalProvider(base({ caches: fakeCaches(), fetch: hang, storage: { estimate: async () => ({ quota: 1e9, usage: 0 }) } }));
    await assert.rejects(small.download(), { code: 'storage_full' });
  });

  it('explains a device that cannot run it, and downloads nothing there', async () => {
    let fetched = 0;
    const provider = createLocalProvider(base({ caches: fakeCaches(), fetch: async () => { fetched++; }, checkDevice: () => checkDevice({ navigator: {}, isSecure: true, caches: {} }) }));
    const status = await provider.status();
    assert.equal(status.state, 'unsupported');
    assert.match(status.message, /WebGPU/);
    assert.equal((await collect(provider.stream(ask)))[0].code, 'unsupported');
    await assert.rejects(provider.download(), { code: 'unsupported' });
    assert.equal(fetched, 0);
  });

  function fakeWorker(onGenerate) {
    const port = {
      sent: [], terminated: false,
      terminate() { port.terminated = true; },
      postMessage(data) {
        port.sent.push(data);
        const say = (message) => queueMicrotask(() => port.onmessage({ data: message }));
        if (data.type === 'load') say({ type: 'ready' });
        else onGenerate?.(data, say);
      },
    };
    return port;
  }

  it('answers through the worker with the shared event contract', async () => {
    const caches = fakeCaches();
    await full(caches);
    const port = fakeWorker((data, say) => {
      if (data.type !== 'generate') return;
      say({ type: 'text', id: data.id, text: 'secret thoughts</thi' });
      say({ type: 'text', id: data.id, text: 'nk>\n\nHi <tool_ca' });
      say({ type: 'text', id: data.id, text: 'll>\n<function=workspace_read_file>\n<parameter=path>\na.md\n</parameter>\n</function>\n</tool_call>' });
      say({ type: 'done', id: data.id, input: 7, output: 9, stop: 'end' });
    });
    const provider = createLocalProvider(base({ caches, createWorker: () => port }));
    const events = await collect(provider.stream(ask));
    const { id, name, args } = events.at(-2);
    await collect(provider.stream({ ...ask, messages: [...ask.messages, { role: 'assistant', content: 'Hi', tool_calls: [{ id, name, args }] }] }));
    provider.unload();
    assert.equal(port.sent.at(-1).messages.at(-1).reasoning_content, 'secret thoughts');
    assert.equal(textOf(events).trim(), 'Hi');
    assert.deepEqual(events.slice(-3).map((e) => e.type), ['usage', 'tool_call', 'done']);
    assert.deepEqual(events.at(-2).args, { path: 'a.md' });
    assert.equal(events.at(-2).name, 'workspace.read_file');
  });

  it('cancels, stops a worker that does not answer, and reports a crash', async () => {
    const caches = fakeCaches();
    await full(caches);
    const port = fakeWorker();
    const provider = createLocalProvider(base({ caches, createWorker: () => port }));
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 20);
    await assert.rejects(collect(provider.stream({ ...ask, signal: stop.signal })), { name: 'AbortError' });
    assert.ok(port.sent.some((m) => m.type === 'cancel'));
    await new Promise((resolve) => setTimeout(resolve, 1700));
    assert.equal(port.terminated, true);

    const crash = fakeWorker((data) => { if (data.type === 'generate') queueMicrotask(() => crash.onerror({})); });
    const second = createLocalProvider(base({ caches, createWorker: () => crash }));
    assert.equal((await collect(second.stream(ask))).at(-1).code, 'local_failed');
  });

  it('deletes everything it stored', async () => {
    const caches = fakeCaches();
    await full(caches);
    const provider = createLocalProvider(base({ caches }));
    assert.equal((await provider.status()).state, 'ready');
    await provider.remove();
    assert.equal(caches.all.has(MODEL_CACHE), false);
    assert.equal((await provider.status()).state, 'needs_download');
  });
});
