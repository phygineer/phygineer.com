/* ChatGPT, Gemini, Grok, OpenRouter, Mistral, Groq, DeepSeek and Ollama, against scripted answers in each service's format. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { INVALID_JSON, redactSecrets } from '../public/os/providers/shared.js';
import { SERVICES, classifyError, createServiceProvider, readModels } from '../public/os/providers/openai.js';

const KEY = 'sk-proj-TESTONLYNOTAREALKEY';
const service = (id) => SERVICES.find((item) => item.id === id);
const TOOLS = [{ name: 'workspace.read_file', description: 'Read a file.', inputSchema: { type: 'object', properties: { path: { type: 'string' } } } }];
const memory = (value = null) => ({ get: async () => value, set: async (next) => { value = next; }, clear: async () => { value = null; } });
const sse = (events, done = true) => new Response(`${events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')}${done ? 'data: [DONE]\n\n' : ''}`);
const make = (id, answers, extra = {}) => {
  const requests = [];
  const provider = createServiceProvider(service(id), {
    secrets: memory(KEY), retryDelayMs: 1, isOnline: () => true, saved: memory({ models: [{ id: 'm', label: 'M' }], readAt: Date.now() }),
    fetch: async (url, init) => {
      requests.push({ url, headers: init.headers, body: init.body && JSON.parse(init.body) });
      return answers[requests.length - 1]();
    },
    ...extra,
  });
  return { provider, requests };
};
const collect = async (stream) => Array.fromAsync(stream);
const ask = { messages: [{ role: 'system', content: 'Rules' }, { role: 'user', content: 'Hi' }], tools: TOOLS, model: 'm' };
/** The conversation after the tool calls of `events` were answered. */
const next = (events, content = '') => ({
  ...ask,
  messages: [...ask.messages,
    { role: 'assistant', content, tool_calls: events.filter((e) => e.type === 'tool_call').map(({ id, name, args }) => ({ id, name, args })) },
    ...events.filter((e) => e.type === 'tool_call').map((e) => ({ role: 'tool', tool_call_id: e.id, ok: true, result: { text: 'x' } }))],
});
const chunk = (delta, finish_reason = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
const usage = { choices: [], usage: { prompt_tokens: 12, completion_tokens: 5 } };

describe('Chat Completions services', () => {
  it('reads text and split tool calls, and sends Gemini its signature back', async () => {
    const extra_content = { google: { thought_signature: 'SIG' } };
    const { provider, requests } = make('gemini', [
      () => sse([
        chunk({ role: 'assistant', content: 'Reading.' }),
        chunk({ tool_calls: [{ index: 0, id: 'a', type: 'function', extra_content, function: { name: 'workspace_read_file', arguments: '{"pa' } }] }),
        chunk({ tool_calls: [{ index: 0, function: { arguments: 'th":"a.md"}' } }] }),
        chunk({ tool_calls: [{ index: 0, id: 'b', type: 'function', function: { name: 'workspace_read_file', arguments: '{"path":"b.md"}' } }] }),
        chunk({}, 'stop'), usage]),
      () => sse([chunk({ content: 'Done.' }, 'stop')]),
    ]);
    const events = await collect(provider.stream(ask));
    assert.deepEqual(events, [
      { type: 'text', text: 'Reading.' }, { type: 'usage', input: 12, output: 5 },
      { type: 'tool_call', id: 'a', name: 'workspace.read_file', args: { path: 'a.md' } },
      { type: 'tool_call', id: 'b', name: 'workspace.read_file', args: { path: 'b.md' } }, { type: 'done' }]);
    assert.equal(requests[0].url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    assert.equal(requests[0].headers.authorization, `Bearer ${KEY}`);
    assert.equal(requests[0].body.tools[0].function.name, 'workspace_read_file');
    await collect(provider.stream(next(events, 'Reading.')));
    const sent = requests[1].body.messages[2];
    assert.deepEqual(sent.tool_calls[0], { type: 'function', function: { name: 'workspace_read_file', arguments: '{"path":"a.md"}' }, id: 'a', extra_content });
    assert.deepEqual(requests[1].body.messages[3], { role: 'tool', tool_call_id: 'a', content: '{"text":"x"}' });
  });

  it('gives DeepSeek and OpenRouter their reasoning back, and never shows it', async () => {
    const call = { tool_calls: [{ index: 0, id: 'c', function: { name: 'workspace_read_file', arguments: '{}' } }] };
    const deepseek = make('deepseek', [() => sse([chunk({ reasoning_content: 'Hm' }), chunk({ reasoning_content: 'm.' }), chunk(call, 'tool_calls')]), () => sse([chunk({ content: 'ok' }, 'stop')])]);
    let events = await collect(deepseek.provider.stream(ask));
    assert.ok(!events.some((e) => e.type === 'text'));
    await collect(deepseek.provider.stream(next(events)));
    assert.equal(deepseek.requests[1].body.messages[2].reasoning_content, 'Hmm.');
    const part = (text, more) => ({ reasoning_details: [{ type: 'reasoning.text', index: 0, text, ...more }] });
    const router = make('openrouter', [() => sse([chunk(part('A')), chunk(part('B', { signature: 's' })), chunk(call, 'tool_calls')]), () => sse([chunk({ content: 'ok' }, 'stop')])]);
    events = await collect(router.provider.stream(ask));
    await collect(router.provider.stream(next(events)));
    assert.deepEqual(router.requests[1].body.messages[2].reasoning_details, [{ type: 'reasoning.text', index: 0, text: 'AB', signature: 's' }]);
  });

  it('says why an answer did not finish', async () => {
    const code = async (events, done) => (await collect(make('groq', [() => sse(events, done)]).provider.stream(ask))).at(-1).code;
    assert.equal(await code([chunk({ content: 'Half' }, 'length')]), 'max_tokens');
    assert.equal(await code([chunk({}, 'content_filter')]), 'refusal');
    assert.equal(await code([chunk({ content: 'Half' })], false), 'network');
    const bad = await collect(make('mistral', [() => sse([chunk({ tool_calls: [{ index: 0, id: 'x', function: { name: 'workspace_read_file', arguments: '{"a' } }] }, 'tool_calls')])]).provider.stream(ask));
    assert.ok(INVALID_JSON in bad.find((e) => e.type === 'tool_call').args);
  });
});

describe('Responses services', () => {
  it('keeps nothing at OpenAI, and sends the reasoning back with the results', async () => {
    const reasoning = { type: 'reasoning', id: 'rs_1', encrypted_content: 'ENC', summary: [] };
    const call = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'workspace_read_file', arguments: '{"path":"a.md"}' };
    const { provider, requests } = make('openai', [
      () => sse([
        { type: 'response.created', response: {} }, { type: 'response.output_text.delta', delta: 'Reading.' },
        { type: 'response.output_item.done', item: reasoning }, { type: 'response.output_item.done', item: call },
        { type: 'response.completed', response: { status: 'completed', output: [reasoning, call], usage: { input_tokens: 9, output_tokens: 4 } } }], false),
      () => sse([{ type: 'response.incomplete', response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } }], false),
    ]);
    const events = await collect(provider.stream(ask));
    assert.deepEqual(events.slice(1), [{ type: 'usage', input: 9, output: 4 }, { type: 'tool_call', id: 'call_1', name: 'workspace.read_file', args: { path: 'a.md' } }, { type: 'done' }]);
    const { body, url } = requests[0];
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(body.store, false);
    assert.equal(body.instructions, 'Rules');
    assert.equal(body.tools[0].strict, false);
    const after = await collect(provider.stream(next(events)));
    assert.deepEqual(requests[1].body.input.slice(1), [reasoning, call, { type: 'function_call_output', call_id: 'call_1', output: '{"text":"x"}' }]);
    assert.equal(after.at(-1).code, 'max_tokens');
  });
  it('reports a refusal, a failure and a cut connection', async () => {
    const code = async (events) => (await collect(make('xai', [() => sse(events, false)]).provider.stream(ask))).at(-1).code;
    assert.equal(await code([{ type: 'response.refusal.delta', delta: 'No.' }, { type: 'response.completed', response: { output: [] } }]), 'refusal');
    assert.equal(await code([{ type: 'response.failed', response: { error: { code: 'rate_limit_exceeded', message: 'Slow down' } } }]), 'rate_limited');
    assert.equal(await code([{ type: 'response.output_text.delta', delta: 'Ha' }]), 'network');
  });
});

describe('Service errors, models and keys', () => {
  it('explains each kind of refusal', () => {
    for (const [status, body, code] of [
      [401, {}, 'bad_key'], [400, [{ error: { message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }], 'bad_key'],
      [429, { error: { code: 'insufficient_quota', message: 'You exceeded your current quota' } }, 'quota'], [402, { error: { message: 'Insufficient Balance' } }, 'quota'],
      [429, { error: { message: 'Slow' } }, 'rate_limited'], [404, {}, 'permission'], [503, {}, 'overloaded'], [500, null, 'server'],
      [400, { error: { code: 'context_length_exceeded' } }, 'context_too_long'], [422, { message: 'Bad field' }, 'bad_request']]) {
      assert.equal(classifyError('X', status, body).code, code, `${status} ${JSON.stringify(body)}`);
    }
  });
  it('lists only models that can do tasks, the best known first', () => {
    const ids = (id, data) => readModels(service(id), { data }).map((model) => model.id);
    assert.deepEqual(ids('openai', ['gpt-image-2', 'gpt-6-luna', 'text-embedding-3', 'gpt-6.3-astra', 'gpt-5.4', 'gpt-realtime', 'whisper-1'].map((id) => ({ id }))), ['gpt-6.3-astra', 'gpt-6-luna', 'gpt-5.4']);
    assert.deepEqual(ids('gemini', [{ id: 'models/gemini-helium' }, { id: 'models/gemini-embedding-1' }]), ['gemini-helium']);
    assert.deepEqual(ids('openrouter', [{ id: 'a/b', name: 'B', supported_parameters: ['tools'] }, { id: 'a/c', supported_parameters: [] }]), ['a/b']);
    assert.deepEqual(ids('mistral', [{ id: 'mistral-x', capabilities: { completion_chat: true, function_calling: true } }, { id: 'mistral-y', capabilities: { completion_chat: false } }]), ['mistral-x']);
  });
  it('checks a key, keeps the models, and says nothing of the key in errors', async () => {
    const { provider, requests } = make('openrouter', [() => Response.json({ data: {} }), () => Response.json({ data: [{ id: 'a/b', name: 'B' }] })]);
    assert.equal(await provider.checkKey(` ${KEY} `), KEY);
    assert.deepEqual(requests.map((r) => r.url), ['https://openrouter.ai/api/v1/key', 'https://openrouter.ai/api/v1/models']);
    assert.deepEqual(provider.describe().models.map((m) => m.label), ['B']);
    const refused = make('openai', [() => Response.json({ error: { message: `No access for ${KEY}` } }, { status: 403 })]);
    await assert.rejects(refused.provider.checkKey(KEY), (err) => err.code === 'permission' && !err.message.includes(KEY));
    for (const key of [KEY, 'sk-or-v1-0123456789abcdef', `xai-${'a'.repeat(40)}`, `gsk_${'b'.repeat(40)}`, `AIza${'c'.repeat(35)}`]) assert.equal(redactSecrets(`(${key})`), '([key removed])');
    assert.equal(redactSecrets('task-list and risk-sharing'), 'task-list and risk-sharing');
  });
  it('leaves out Ollama models that cannot chat with tools, and knows which see pictures', async () => {
    const { provider, requests } = make('ollama', [
      () => Response.json({ data: [{ id: 'gemma4:e4b' }, { id: 'speech:1' }, { id: 'qwen-coder' }] }),
      () => Response.json({ models: [{ name: 'gemma4:e4b', capabilities: ['completion', 'tools', 'vision'] }, { name: 'speech:1', capabilities: ['speech'] }, { name: 'qwen-coder', capabilities: ['completion', 'tools'] }] }),
    ], { secrets: memory(), saved: memory() });
    await provider.saveKey(await provider.checkKey(''));
    assert.equal(requests[1].url, 'http://localhost:11434/api/tags');
    assert.deepEqual(provider.describe().models.map((m) => [m.id, m.pictures]).sort(), [['gemma4:e4b', true], ['qwen-coder', false]]);
  });
  it('tells Ollama’s own models from its cloud models, and asks nothing before it is connected', async () => {
    const { provider, requests } = make('ollama', [() => Response.json({ data: [{ id: 'qwen3:8b' }] })], { secrets: memory(), saved: memory() });
    assert.deepEqual(await provider.status(), { state: 'needs_key' });
    assert.equal(requests.length, 0);
    await provider.saveKey(await provider.checkKey('gemma4:cloud'));
    assert.deepEqual(await provider.status(), { state: 'ready' });
    assert.equal(requests[0].headers.authorization, undefined);
    assert.deepEqual(provider.describe().models.map((m) => [m.id, m.kind, m.destination]).sort(), [['gemma4:cloud', 'remote', 'ollama.com'], ['qwen3:8b', 'local', 'your computer']]);
  });
});
