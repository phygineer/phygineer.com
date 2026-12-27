/*
 * Models behind the two request shapes most services share: OpenAI's Responses API and Chat Completions.
 * Each is called straight from this browser, with the person's own key.
 *
 * OpenAI: developers.openai.com/api/docs/guides/function-calling (its newest models take tools only through Responses)
 * Gemini: ai.google.dev/gemini-api/docs/openai        Grok: docs.x.ai/docs/api-reference
 * OpenRouter: openrouter.ai/docs                      Mistral: docs.mistral.ai/api
 * Groq: console.groq.com/docs                         DeepSeek: api-docs.deepseek.com
 * Ollama: docs.ollama.com/api/openai-compatibility, docs.ollama.com/cloud
 */
import { INVALID_JSON, ProviderError, SECRET_PREFIX, toolResultText, wireTools } from './shared.js';
import { answer, cleanKey, createHttp, createReplay } from './http.js';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const NOT_CHAT = /embed|image|audio|realtime|tts|transcri|speech|whisper|moderation|guard|ocr|live|veo|imagen|robotics|instruct|search|dall|sora|aqa/i;

/**
 * `first` lists the models to put at the top; the rest come from the service itself once it is connected.
 * `echo` names the fields of an answer that the service wants back with the results of its tool calls.
 */
export const SERVICES = Object.freeze([
  {
    id: 'openai', label: 'ChatGPT (OpenAI)', name: 'ChatGPT', company: 'OpenAI', api: 'responses', base: 'https://api.openai.com/v1',
    keys: 'https://platform.openai.com/api-keys', billing: 'https://platform.openai.com/settings/organization/billing', hint: 'sk-…',
    maxOutput: 32_000, only: /^(gpt-[5-9]|o\d)/,
    first: [['gpt-6.3-astra', 'GPT-6.3 Astra'], ['gpt-6.2-sol', 'GPT-6.2 Sol'], ['gpt-6.1-terra', 'GPT-6.1 Terra'], ['gpt-6-luna', 'GPT-6 Luna']],
  },
  {
    id: 'gemini', label: 'Gemini (Google)', name: 'Gemini', company: 'Google', api: 'chat', base: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keys: 'https://aistudio.google.com/apikey', billing: 'https://aistudio.google.com/usage', hint: 'AIza…', maxOutput: 32_000, only: /^gemini-/,
    first: [['gemini-4-carbon', 'Gemini 4 Carbon'], ['gemini-4-neon', 'Gemini 4 Neon'], ['gemini-helium', 'Gemini Helium'], ['gemini-3.8-flash', 'Gemini 3.8 Flash']],
  },
  {
    id: 'xai', label: 'Grok (xAI)', name: 'Grok', company: 'xAI', api: 'responses', base: 'https://api.x.ai/v1',
    keys: 'https://console.x.ai', billing: 'https://console.x.ai', hint: 'xai-…', maxOutput: 32_000, only: /^grok-/,
    first: [['grok-4.7', 'Grok 4.7']],
  },
  {
    id: 'openrouter', label: 'OpenRouter (many models)', name: 'OpenRouter', company: 'OpenRouter', api: 'chat', base: 'https://openrouter.ai/api/v1',
    keys: 'https://openrouter.ai/settings/keys', billing: 'https://openrouter.ai/settings/credits', hint: 'sk-or-…',
    maxOutput: 16_000, keyPath: '/key', echo: ['reasoning', 'reasoning_details'], first: [], notes: ['OpenRouter passes the request on to the company that runs the model.'],
  },
  {
    id: 'mistral', label: 'Mistral', name: 'Mistral', company: 'Mistral', api: 'chat', base: 'https://api.mistral.ai/v1',
    keys: 'https://console.mistral.ai/api-keys', billing: 'https://console.mistral.ai/billing', hint: '', maxOutput: 16_000, noUsageOption: true, first: [],
  },
  {
    id: 'groq', label: 'Groq', name: 'Groq', company: 'Groq', api: 'chat', base: 'https://api.groq.com/openai/v1',
    keys: 'https://console.groq.com/keys', billing: 'https://console.groq.com/settings/billing', hint: 'gsk_…', maxOutput: 16_000,
    first: [['openai/gpt-oss-120b', 'GPT-OSS 120B'], ['openai/gpt-oss-20b', 'GPT-OSS 20B']],
  },
  {
    id: 'deepseek', label: 'DeepSeek', name: 'DeepSeek', company: 'DeepSeek', api: 'chat', base: 'https://api.deepseek.com',
    keys: 'https://platform.deepseek.com/api_keys', billing: 'https://platform.deepseek.com/top_up', hint: 'sk-…', maxOutput: 32_000, echo: ['reasoning_content'], pictures: false,
    first: [['deepseek-v4-pro', 'DeepSeek V4 Pro'], ['deepseek-flash', 'DeepSeek Flash']],
  },
  {
    id: 'ollama', label: 'Ollama (your computer and Ollama Cloud)', name: 'Ollama', company: 'Ollama', api: 'chat', base: 'http://localhost:11434/v1',
    keyless: true, maxOutput: 16_000, first: [],
  },
].map(Object.freeze));

const hostOf = (service) => new URL(service.base).host;

/** The error a service reported. They agree on the status codes, less on the body. */
export function classifyError(company, status, body) {
  const error = (Array.isArray(body) ? body[0] : body)?.error ?? body ?? {};
  const said = typeof error === 'string' ? error : error.message ?? error.detail ?? '';
  const message = typeof said === 'string' ? said : '';
  const type = `${error.code ?? ''} ${error.type ?? ''} ${error.status ?? ''}`;
  const make = (code, fallback) => new ProviderError(code, message || fallback);
  if (status === 402 || /insufficient_quota|insufficient.balance|billing|credit.?(balance|limit)|out of credits|spending limit/i.test(`${type} ${message}`)) {
    return make('quota', 'This account has no credit left.');
  }
  if (status === 401 || /invalid.?api.?key|api key not valid|incorrect api key|API_KEY_INVALID/i.test(`${type} ${message}`)) return new ProviderError('bad_key', `${company} did not accept this key.`);
  if (status === 413 || /context_length|context length|maximum context|too many tokens|input token count/i.test(`${type} ${message}`)) {
    return new ProviderError('context_too_long', 'The files and conversation are too long for this model.');
  }
  if (status === 403 || status === 404) return make('permission', status === 404 ? 'That model is not available to this key.' : 'This key may not use that model.');
  if (status === 429 || /rate.?limit/i.test(type)) return make('rate_limited', 'Too many requests right now.');
  if (status === 503 || status === 529 || /overloaded/i.test(type)) return new ProviderError('overloaded', `${company} is busy right now.`);
  if (status >= 500 || /server_error|internal/i.test(type)) return make('server', `${company} had a problem.`);
  return make('bad_request', `${company} refused the request (${status}).`);
}

function readArgs(text) {
  if (text && typeof text === 'object' && !Array.isArray(text)) return text;
  if (!text) return {};
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : { [INVALID_JSON]: text };
  } catch {
    return { [INVALID_JSON]: text };
  }
}

const CUT_OFF = () => new ProviderError('network', 'The connection closed before the answer was complete.');
const TOO_LONG = () => new ProviderError('max_tokens', 'The answer was cut off at its length limit.');
const DECLINED = (why) => new ProviderError('refusal', why || 'The request was declined by a safety check.');
const pictureUrl = ({ mime, data }) => `data:${mime};base64,${data}`;
const newCallId = () => `call_${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`;

/* ---------------------------- Chat Completions ---------------------------- */

function chatBody(service, { messages, model, maxTokens }, wire, replay) {
  return {
    model,
    stream: true,
    max_tokens: maxTokens,
    ...(service.noUsageOption ? {} : { stream_options: { include_usage: true } }),
    ...(wire.tools.length ? {
      tools: wire.tools.map(({ wireName, tool }) => ({ type: 'function', function: { name: wireName, description: tool.description, parameters: tool.inputSchema } })),
    } : {}),
    messages: messages.map((message) => {
      if (message.role === 'tool') return { role: 'tool', tool_call_id: message.tool_call_id, content: toolResultText(message) };
      if (message.role !== 'assistant') {
        const text = String(message.content ?? '');
        return { role: message.role, content: message.pictures?.length ? [...message.pictures.map((picture) => ({ type: 'image_url', image_url: { url: pictureUrl(picture) } })), { type: 'text', text }] : text };
      }
      const calls = message.tool_calls ?? [];
      return replay.get(calls[0]?.id) ?? {
        role: 'assistant', content: message.content ?? '',
        ...(calls.length ? { tool_calls: calls.map((call) => ({ id: call.id, type: 'function', function: { name: wire.wire(call.name), arguments: JSON.stringify(call.args ?? {}) } })) } : {}),
      };
    }),
  };
}

/** Join two pieces of one streamed object: text grows, other fields are kept. */
function mergeDelta(into, piece, growing) {
  for (const [key, value] of Object.entries(piece)) {
    if (value === null || value === undefined) continue;
    if (growing.includes(key) && typeof value === 'string') into[key] = (into[key] ?? '') + value;
    else into[key] = value;
  }
  return into;
}

function chatReader(service, wire) {
  const calls = [];
  const kept = {};
  let content = '';
  let finish = null;
  let usage = { input: 0, output: 0 };
  return {
    get usage() { return usage; },
    ended: () => false, // Usage comes after the last piece of the answer.
    feed(event) {
      if (event?.error) throw classifyError(service.company, Number(event.error.code) || 0, event);
      if (event?.usage) usage = { input: event.usage.prompt_tokens ?? 0, output: event.usage.completion_tokens ?? 0 };
      const choice = event?.choices?.[0];
      if (!choice) return [];
      finish = choice.finish_reason ?? finish;
      const delta = choice.delta ?? {};
      for (const field of service.echo ?? []) {
        const value = delta[field];
        if (typeof value === 'string') kept[field] = (kept[field] ?? '') + value;
        else if (Array.isArray(value)) {
          kept[field] ??= [];
          for (const piece of value) {
            const last = kept[field].at(-1);
            if (last && last.type === piece.type && last.index === piece.index) mergeDelta(last, piece, ['text', 'summary', 'data']);
            else kept[field].push(structuredClone(piece));
          }
        }
      }
      for (const piece of delta.tool_calls ?? []) {
        let call = piece.index === undefined ? (piece.id ? calls.find(({ id }) => id === piece.id) : calls.at(-1)) : calls.find(({ index }) => index === piece.index);
        // Some services number every call 0. A new id then starts a new call.
        if (call && piece.id && call.raw.id && piece.id !== call.raw.id) call = null;
        if (!call) calls.push(call = { index: piece.index, id: piece.id, raw: { type: 'function', function: { name: '', arguments: '' } } });
        const { index, function: fn, ...rest } = piece;
        // Every other field goes back as it came: Gemini refuses a call without its signature.
        mergeDelta(call.raw, rest, []);
        if (fn?.name) call.raw.function.name = fn.name;
        if (fn?.arguments) call.raw.function.arguments += typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments);
      }
      const text = Array.isArray(delta.content) ? delta.content.filter((part) => part?.type === 'text').map((part) => part.text).join('') : delta.content;
      if (!text) return [];
      content += text;
      return [{ type: 'text', text }];
    },
    finish(replay) {
      if (!finish) throw CUT_OFF();
      if (finish === 'length') throw TOO_LONG();
      if (finish === 'content_filter') throw DECLINED();
      if (finish === 'error') throw new ProviderError('server', `${service.company} had a problem.`);
      if (!calls.length) return [];
      const raw = calls.map((call) => ({ ...call.raw, id: call.raw.id || newCallId() }));
      replay.keep(raw[0].id, { role: 'assistant', content, ...kept, tool_calls: raw });
      return raw.map((call) => ({ type: 'tool_call', id: call.id, name: wire.original(call.function.name), args: readArgs(call.function.arguments) }));
    },
  };
}

/* ------------------------------ Responses API ----------------------------- */

function responsesBody(service, { messages, model, maxTokens }, wire, replay) {
  const input = [];
  for (const message of messages) {
    if (message.role === 'system') continue;
    if (message.role === 'tool') input.push({ type: 'function_call_output', call_id: message.tool_call_id, output: toolResultText(message) });
    else if (message.role === 'user') {
      const text = String(message.content ?? '');
      input.push({ role: 'user', content: message.pictures?.length ? [...message.pictures.map((picture) => ({ type: 'input_image', image_url: pictureUrl(picture) })), { type: 'input_text', text }] : text });
    }
    else {
      const calls = message.tool_calls ?? [];
      input.push(...(replay.get(calls[0]?.id) ?? [
        ...(message.content ? [{ role: 'assistant', content: message.content }] : []),
        ...calls.map((call) => ({ type: 'function_call', call_id: call.id, name: wire.wire(call.name), arguments: JSON.stringify(call.args ?? {}) })),
      ]));
    }
  }
  return {
    model,
    stream: true,
    store: false,
    include: ['reasoning.encrypted_content'], // The model's reasoning goes back to it with the results of its calls.
    max_output_tokens: maxTokens,
    instructions: messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n\n'),
    ...(wire.tools.length ? {
      tools: wire.tools.map(({ wireName, tool }) => ({ type: 'function', name: wireName, description: tool.description, parameters: tool.inputSchema, strict: false })),
    } : {}),
    input,
  };
}

function responsesReader(service, wire) {
  const items = [];
  let final = null;
  let refused = '';
  return {
    get usage() { return { input: final?.usage?.input_tokens ?? 0, output: final?.usage?.output_tokens ?? 0 }; },
    ended: () => Boolean(final),
    feed(event) {
      switch (event?.type) {
        case 'response.output_text.delta': return event.delta ? [{ type: 'text', text: event.delta }] : [];
        case 'response.refusal.delta': refused += event.delta ?? ''; return [];
        case 'response.output_item.done': items.push(event.item); return [];
        case 'response.completed':
        case 'response.incomplete':
          final = event.response ?? {};
          return [];
        case 'response.failed': throw classifyError(service.company, 0, { error: event.response?.error ?? {} });
        case 'error': throw classifyError(service.company, 0, { error: event.error ?? event });
        default: return []; // Progress, and event types added later.
      }
    },
    finish(replay) {
      if (!final) throw CUT_OFF();
      if (final.status === 'incomplete') throw final.incomplete_details?.reason === 'content_filter' ? DECLINED() : TOO_LONG();
      const output = final.output?.length ? final.output : items;
      if (refused || output.some((item) => item.content?.some?.((part) => part.type === 'refusal'))) throw DECLINED(refused);
      const calls = output.filter((item) => item.type === 'function_call');
      if (calls.length) replay.keep(calls[0].call_id, output);
      return calls.map((call) => ({ type: 'tool_call', id: call.call_id, name: wire.original(call.name), args: readArgs(call.arguments) }));
    },
  };
}

/* -------------------------------- Provider -------------------------------- */

/** The models of a service that can take part in a task, the best known first. */
export function readModels(service, body) {
  const list = (Array.isArray(body) ? body : body?.data ?? []).filter((model) => typeof model?.id === 'string');
  const seen = new Set();
  const models = [];
  for (const raw of list) {
    const id = raw.id.replace(/^models\//, '');
    if (seen.has(id) || (service.only && !service.only.test(id)) || (!service.keyless && NOT_CHAT.test(id))) continue;
    if (raw.supported_parameters && !raw.supported_parameters.includes('tools')) continue; // OpenRouter
    if (raw.capabilities && (raw.capabilities.completion_chat === false || raw.capabilities.function_calling === false)) continue; // Mistral
    seen.add(id);
    const known = service.first.find(([name]) => name === id);
    models.push({
      id, label: known?.[1] ?? (typeof raw.name === 'string' && service.id === 'openrouter' ? raw.name : id),
      contextTokens: raw.context_length ?? raw.max_context_length ?? raw.context_window ?? null,
      maxOutput: Math.min(service.maxOutput, raw.top_provider?.max_completion_tokens || raw.max_completion_tokens || service.maxOutput),
    });
  }
  const rank = (model) => { const at = service.first.findIndex(([id]) => id === model.id); return at < 0 ? service.first.length : at; };
  return models.sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, 'en', { numeric: true }));
}

const isCloud = (id) => /[:-]cloud$/.test(id);

/**
 * `secrets` holds the key (for Ollama: whether it is connected). `saved` is { get(), set(value), clear() }
 * for the list of models, so it is there at the next start.
 */
export function createServiceProvider(service, { secrets, saved = null, fetch, isOnline, idleMs, retryDelayMs, now = Date.now } = {}) {
  const http = createHttp({
    name: service.company, classify: (status, body) => classifyError(service.company, status, body), fetch, isOnline, idleMs, retryDelayMs,
    ...(service.keyless ? { unreachable: 'Ollama did not answer. Check that it is running and allows this site.' } : {}),
  });
  const replay = createReplay();
  const listeners = new Set();
  const emit = () => { for (const fn of [...listeners]) fn(); };
  const headers = (key) => (service.keyless ? {} : { authorization: `Bearer ${key}` });
  let models = null;
  let readAt = 0;
  const loaded = Promise.resolve(saved?.get()).then((value) => {
    if (models || !Array.isArray(value?.models)) return;
    ({ models, readAt } = value);
    emit();
  }).catch(() => {});

  /** Ollama also says what each model can do. Without that, every model is offered. */
  async function withAbilities(list) {
    const known = await http.json(`${new URL(service.base).origin}/api/tags`, {}).then((body) => new Map((body?.models ?? []).map((model) => [model.name, model.capabilities]))).catch(() => new Map());
    const able = list.flatMap((model) => {
      const can = known.get(model.id);
      if (!Array.isArray(can)) return [model];
      return can.includes('completion') && can.includes('tools') ? [{ ...model, pictures: can.includes('vision') }] : [];
    });
    return able.length ? able : list;
  }

  /** `named` is a model the service does not list by itself, such as a cloud model of Ollama. */
  async function fetchModels(key, named = models?.find((model) => model.named)?.id) {
    let next = readModels(service, await http.json(`${service.base}/models`, { headers: headers(key), key }));
    if (service.keyless && next.length) next = await withAbilities(next);
    if (named && !next.some((model) => model.id === named)) next.unshift({ id: named, label: named, contextTokens: null, maxOutput: service.maxOutput, named: true });
    if (next.length) {
      models = next;
      readAt = now();
      await saved?.set({ models, readAt });
      emit();
    }
    return next;
  }

  function describeModels() {
    const list = models?.length ? models : service.first.map(([id, label]) => ({ id, label, contextTokens: null, maxOutput: service.maxOutput }));
    if (!list.length) return [{ id: '', label: service.keyless ? 'Connect Ollama first' : `Connect ${service.name} first`, contextTokens: null, maxOutput: service.maxOutput, notes: [] }];
    return list.map((model) => {
      if (!service.keyless) return { ...model, notes: [`Runs on ${service.company}'s servers and is billed to your own key.`, ...(service.notes ?? [])] };
      return isCloud(model.id)
        ? { ...model, kind: 'remote', destination: 'ollama.com', notes: ['Runs on Ollama Cloud, through the Ollama app on your computer and your Ollama account.'] }
        : { ...model, kind: 'local', destination: 'your computer', notes: ['Runs in the Ollama app on your computer.'] };
    });
  }

  async function* run({ messages = [], tools = [], signal, model, maxTokens = service.maxOutput }, key) {
    const wire = wireTools(tools);
    const responses = service.api === 'responses';
    const options = { messages, model: model || describeModels()[0].id, maxTokens: Math.min(maxTokens, service.maxOutput) };
    const reader = (responses ? responsesReader : chatReader)(service, wire);
    const events = http.events({
      url: `${service.base}${responses ? '/responses' : '/chat/completions'}`, headers: headers(key), key, signal, ended: reader.ended,
      body: (responses ? responsesBody : chatBody)(service, options, wire, replay),
    });
    for await (const event of events) yield* reader.feed(event);
    yield { type: 'usage', ...reader.usage };
    yield* reader.finish(replay);
  }

  return {
    describe: () => ({
      id: service.id, label: service.label, kind: 'remote', destination: hostOf(service),
      models: describeModels(), capabilities: { tools: true, streaming: true, plan: true, ...(service.pictures === false ? { pictures: false } : {}) },
    }),
    /** What the connect card says. */
    setup: () => ({ name: service.name, company: service.company, keys: service.keys, billing: service.billing, hint: service.hint, keyless: Boolean(service.keyless), host: hostOf(service) }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    async *stream(options = {}) {
      const key = await secrets.get();
      if (!key) {
        yield { type: 'error', code: 'no_key', message: `Connect ${service.name} first.` };
        return;
      }
      yield* answer(run(options, key), { signal: options.signal, key });
    },

    async status() {
      const key = await secrets.get();
      if (!key) return { state: 'needs_key' };
      await loaded;
      if (service.keyless) {
        if (models?.length && now() - readAt > HOUR) { // Models are added and removed there all the time.
          readAt = now();
          void fetchModels(key).catch(() => {});
        }
        return { state: models?.length ? 'ready' : 'needs_key' };
      }
      if (!http.isOnline()) return { state: 'offline' };
      if (now() - readAt > DAY) {
        readAt = now(); // Once, however often the state is asked for.
        void fetchModels(key).catch(() => {});
      }
      return { state: 'ready' };
    },

    /**
     * Ask the service whether a key works, without using any tokens. Throws a ProviderError.
     * Ollama has no key: there it is the name of a cloud model, or nothing.
     */
    async checkKey(candidate) {
      const key = service.keyless ? 'connected' : cleanKey(candidate);
      if (service.keyPath) await http.json(`${service.base}${service.keyPath}`, { headers: headers(key), key });
      const found = await fetchModels(key, service.keyless ? String(candidate ?? '').trim() : undefined);
      if (!found.length) throw new ProviderError('permission', service.keyless ? 'Ollama is running but has no models yet. Add one, then try again.' : 'This key gives access to no model that can do tasks.');
      return key;
    },
    saveKey: (key) => secrets.set(String(key).trim()),
    async removeKey() {
      await secrets.clear();
      await saved?.clear();
      models = null;
      readAt = 0;
      emit();
    },
  };
}

export const serviceKey = (id) => `${SECRET_PREFIX}${id}-api-key`;
