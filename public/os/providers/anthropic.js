/*
 * Claude, called straight from this browser with the person's own key (Anthropic Messages API).
 * Docs: platform.claude.com/docs/en/build-with-claude/streaming, .../api/errors,
 * .../manage-claude/authentication#browser-based-applications
 *
 * The key is kept under ANTHROPIC_KEY and sent only to API_ORIGIN, in a header.
 */
import { createSseParser } from './sse.js';
import {
  INVALID_JSON, ProviderError, SECRET_PREFIX, abortError, redactSecrets, throwIfAborted, toolResultText, wireTools,
} from './shared.js';

export const ANTHROPIC_KEY = `${SECRET_PREFIX}anthropic-api-key`;
export const API_ORIGIN = 'https://api.anthropic.com';
const API_VERSION = '2026-10-21';
const IDLE_MS = 120_000;
const RETRY_STATUS = new Set([429, 500, 502, 503, 504, 529]);
const MAX_RETRIES = 2;

const SERVERS = "Runs on Anthropic's servers and is billed to your own key.";
const OTHER_MODEL = 'If a safety check declines a request, another Claude model may finish it.';
const MODELS = Object.freeze([
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', contextTokens: 1_000_000, maxOutput: 128_000, notes: [SERVERS, 'Anthropic keeps requests to this model for 30 days.', OTHER_MODEL] },
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', contextTokens: 1_000_000, maxOutput: 128_000, notes: [SERVERS, OTHER_MODEL] },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', contextTokens: 1_000_000, maxOutput: 128_000, notes: [SERVERS] },
]);
export const DEFAULT_MODEL = MODELS[0].id;

// If a safety check declines a request, the API may finish it with another Claude model.
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
// Short notes to the person between tool calls. The model's reasoning itself is never returned.
const NOTES_BETA = 'thinking-display-updates-2026-08-18';
const EXTRA_MODELS = new Set(['claude-opus-5-6', 'claude-sonnet-5-6']);

const QUOTA_WORDS = /credit balance|billing|spend|usage limit|quota/i;

/** Turn an API failure into one of the codes the Agent pane explains. */
export function classifyApiError(status, type, message = '') {
  if (status === 402 || type === 'billing_error' || (QUOTA_WORDS.test(message) && [400, 403, 429].includes(status))) {
    return new ProviderError('quota', message || 'This account has no credit left.');
  }
  if (/^CORS requests are not allowed/i.test(message)) {
    return new ProviderError('permission', 'This organization does not allow requests from a browser. Use a key from another organization.');
  }
  if (status === 401 || type === 'authentication_error') return new ProviderError('bad_key', 'Anthropic did not accept this key.');
  if (status === 403 || type === 'permission_error') return new ProviderError('permission', message || 'This key may not use that model.');
  if (status === 404 || type === 'not_found_error') return new ProviderError('permission', message || 'That model is not available to this key.');
  if (status === 413 || type === 'request_too_large' || /prompt is too long/i.test(message)) {
    return new ProviderError('context_too_long', 'The files and conversation are too long for this model.');
  }
  if (status === 429 || type === 'rate_limit_error') return new ProviderError('rate_limited', message || 'Too many requests right now.');
  if (status === 529 || type === 'overloaded_error') return new ProviderError('overloaded', 'Anthropic is busy right now.');
  if (status >= 500 || type === 'api_error' || type === 'timeout_error') return new ProviderError('server', message || 'Anthropic had a problem.');
  return new ProviderError('bad_request', message || `Anthropic refused the request (${status}).`);
}

const STOP_ERRORS = {
  max_tokens: ['max_tokens', 'The answer was cut off at its length limit.'],
  model_context_window_exceeded: ['context_too_long', 'The files and conversation are too long for this model.'],
  refusal: ['refusal', 'The request was declined by a safety check.'],
  schema_enforcement_failed: ['bad_response', 'The model gave an answer that could not be used.'],
};

/**
 * Build the request messages. `replay(ids)` gives back the exact blocks the API sent for an
 * assistant turn: thinking blocks must return unchanged or the API refuses the request.
 */
export function toApiMessages(messages, wire, replay = () => null) {
  const out = [];
  for (const message of messages) {
    if (message.role === 'system') continue;
    if (message.role === 'user') {
      out.push({ role: 'user', content: String(message.content ?? '') });
    } else if (message.role === 'assistant') {
      const calls = message.tool_calls ?? [];
      const content = replay(calls.map((call) => call.id)) ?? [
        ...(message.content ? [{ type: 'text', text: message.content }] : []),
        ...calls.map((call) => ({ type: 'tool_use', id: call.id, name: wire.wire(call.name), input: call.args ?? {} })),
      ];
      if (content.length) out.push({ role: 'assistant', content });
    } else if (message.role === 'tool') {
      const block = {
        type: 'tool_result', tool_use_id: message.tool_call_id, content: toolResultText(message),
        ...(message.ok ? {} : { is_error: true }),
      };
      const last = out.at(-1);
      // All results of one turn go back in one message.
      if (last?.role === 'user' && Array.isArray(last.content)) last.content.push(block);
      else out.push({ role: 'user', content: [block] });
    }
  }
  return out;
}

/** Follow one streamed message. feed(event) returns contract events; finish() the closing ones. */
export function createMessageReader(wire) {
  const blocks = [];
  const json = new Map();
  let usage = { input: 0, output: 0 };
  let stop = null;
  let stopDetails = null;
  let ended = false;

  function read(raw) {
    usage = {
      input: raw?.input_tokens == null ? usage.input
        : raw.input_tokens + (raw.cache_read_input_tokens ?? 0) + (raw.cache_creation_input_tokens ?? 0),
      output: raw?.output_tokens ?? usage.output,
    };
  }

  return {
    get usage() { return usage; },
    get blocks() { return blocks; },
    get ended() { return ended; },
    feed(event) {
      switch (event?.type) {
        case 'message_start':
          read(event.message?.usage);
          return [];
        case 'content_block_start':
          blocks[event.index] = structuredClone(event.content_block);
          if (event.content_block?.type === 'tool_use') json.set(event.index, '');
          return event.content_block?.type === 'text' && event.content_block.text
            ? [{ type: 'text', text: event.content_block.text }] : [];
        case 'content_block_delta': {
          const block = blocks[event.index];
          const delta = event.delta;
          if (!block || !delta) return [];
          if (delta.type === 'text_delta') {
            block.text = (block.text ?? '') + delta.text;
            return delta.text ? [{ type: 'text', text: delta.text }] : [];
          }
          if (delta.type === 'input_json_delta') json.set(event.index, (json.get(event.index) ?? '') + delta.partial_json);
          else if (delta.type === 'thinking_delta') {
            block.thinking = (block.thinking ?? '') + delta.thinking;
            return delta.thinking ? [{ type: 'text', text: delta.thinking, note: true }] : [];
          }
          if (delta.type === 'signature_delta') block.signature = (block.signature ?? '') + delta.signature;
          return [];
        }
        case 'content_block_stop': {
          const block = blocks[event.index];
          if (block?.type !== 'tool_use') return [];
          const text = json.get(event.index);
          if (!text) return [];
          try {
            const input = JSON.parse(text);
            block.input = input && typeof input === 'object' && !Array.isArray(input) ? input : { [INVALID_JSON]: text };
          } catch {
            block.input = { [INVALID_JSON]: text };
          }
          return [];
        }
        case 'message_delta':
          read(event.usage);
          stop = event.delta?.stop_reason ?? stop;
          stopDetails = event.delta?.stop_details ?? stopDetails;
          return [];
        case 'message_stop':
          ended = true;
          return [];
        case 'error':
          throw classifyApiError(0, event.error?.type, event.error?.message);
        default:
          return []; // Pings, and event types added later.
      }
    },
    finish() {
      if (!ended) throw new ProviderError('network', 'The connection closed before the answer was complete.');
      if (STOP_ERRORS[stop]) {
        const [code, message] = STOP_ERRORS[stop];
        throw new ProviderError(code, code === 'refusal' && stopDetails?.explanation ? stopDetails.explanation : message);
      }
      // A call may be cut short under any other stop reason, so it must not run.
      return stop === 'tool_use'
        ? blocks.filter((block) => block?.type === 'tool_use')
          .map((block) => ({ type: 'tool_call', id: block.id, name: wire.original(block.name), args: block.input }))
        : [];
    },
  };
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    };
    const stop = () => { done(); reject(abortError()); };
    const timer = setTimeout(() => { done(); resolve(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/**
 * `secrets` is { get(), set(key), clear() } for the one stored key.
 */
export function createAnthropicProvider({
  secrets, fetch = globalThis.fetch?.bind(globalThis), isOnline = () => globalThis.navigator?.onLine !== false, idleMs = IDLE_MS, retryDelayMs = 1000,
} = {}) {
  const turns = new Map(); // The first tool call id of a turn -> the blocks the API sent.

  const headers = (key, extra = {}) => ({
    'x-api-key': key,
    'anthropic-version': API_VERSION,
    'anthropic-dangerous-direct-browser-access': 'true',
    ...extra,
  });

  async function readError(response, key) {
    let body = null;
    try { body = await response.json(); } catch { /* Not JSON: the status says enough. */ }
    return classifyApiError(response.status, body?.error?.type, redactSecrets(body?.error?.message, [key]));
  }

  async function send(url, init, signal) {
    throwIfAborted(signal);
    try {
      return await fetch(url, { ...init, signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    } catch {
      throwIfAborted(signal);
      // The browser's own message is not passed on: it says nothing useful.
      throw isOnline()
        ? new ProviderError('network', 'Could not reach Anthropic.')
        : new ProviderError('offline', 'This device is offline.');
    }
  }

  async function* run({ messages = [], tools = [], signal, model = DEFAULT_MODEL, maxTokens = 64_000 }, key) {
    const wire = wireTools(tools);
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const extra = EXTRA_MODELS.has(model);
    const body = JSON.stringify({
      model,
      max_tokens: maxTokens,
      stream: true,
      thinking: { type: 'adaptive', ...(extra ? { display: 'updates' } : {}) },
      output_config: { effort: 'medium' },
      cache_control: { type: 'ephemeral' },
      ...(extra ? { fallbacks: 'default' } : {}),
      ...(system ? { system } : {}),
      ...(wire.tools.length ? {
        tools: wire.tools.map(({ wireName, tool }) => ({
          name: wireName, description: tool.description, input_schema: tool.inputSchema, eager_input_streaming: true,
        })),
      } : {}),
      messages: toApiMessages(messages, wire, (ids) => turns.get(ids[0]) ?? null),
    });

    const inner = new AbortController();
    const stop = () => inner.abort();
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    let timer;
    let idle = false;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { idle = true; inner.abort(); }, idleMs);
    };
    let reader;
    try {
      let response;
      for (let attempt = 0; ; attempt++) {
        alive();
        response = await send(`${API_ORIGIN}/v1/messages`, {
          method: 'POST',
          headers: headers(key, { 'content-type': 'application/json', ...(extra ? { 'anthropic-beta': `${FALLBACK_BETA},${NOTES_BETA}` } : {}) }),
          body,
        }, inner.signal);
        if (response.ok) break;
        const error = await readError(response, key);
        const asked = Number(response.headers?.get?.('retry-after')) || 0;
        const again = RETRY_STATUS.has(response.status) && error.code !== 'quota' && attempt < MAX_RETRIES &&
          asked <= 20 && response.headers?.get?.('x-should-retry') !== 'false';
        if (!again) throw error;
        clearTimeout(timer);
        await wait(asked ? asked * 1000 : retryDelayMs * 2 ** attempt, inner.signal);
      }
      const message = createMessageReader(wire);
      const events = createSseParser();
      const decoder = new TextDecoder();
      reader = response.body.getReader();
      while (!message.ended) {
        alive();
        let part;
        try {
          part = await reader.read();
        } catch {
          throwIfAborted(inner.signal);
          throw new ProviderError(isOnline() ? 'network' : 'offline', 'The connection was lost before the answer was complete.');
        }
        if (part.done) break;
        for (const { data } of events.push(decoder.decode(part.value, { stream: true }))) {
          let event;
          try {
            event = JSON.parse(data);
          } catch {
            throw new ProviderError('bad_response', 'Anthropic sent something this app could not read.');
          }
          yield* message.feed(event);
        }
      }
      yield { type: 'usage', ...message.usage };
      const calls = message.finish();
      if (calls.length) {
        turns.set(calls[0].id, message.blocks.filter(Boolean));
        if (turns.size > 200) turns.delete(turns.keys().next().value);
      }
      yield* calls;
    } catch (err) {
      if (idle && !signal?.aborted) throw new ProviderError('network', 'Anthropic stopped answering.');
      throw err;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      reader?.cancel().catch(() => {});
    }
  }

  return {
    describe: () => ({
      id: 'anthropic',
      label: 'Claude (Anthropic)',
      kind: 'remote',
      destination: 'api.anthropic.com',
      models: MODELS.map((model) => structuredClone(model)),
      capabilities: { tools: true, streaming: true, plan: true },
    }),

    async *stream(options = {}) {
      const key = await secrets.get();
      if (!key) {
        yield { type: 'error', code: 'no_key', message: 'Add an Anthropic API key first.' };
        return;
      }
      try {
        yield* run(options, key);
        yield { type: 'done' };
      } catch (err) {
        if (err?.name === 'AbortError' || options.signal?.aborted) throw abortError();
        yield {
          type: 'error',
          code: err instanceof ProviderError ? err.code : 'bad_response',
          message: redactSecrets(err?.message || 'The model could not answer.', [key]),
        };
      }
    },

    /** { state: 'ready' | 'needs_key' | 'offline' } */
    async status() {
      if (!(await secrets.get())) return { state: 'needs_key' };
      return { state: isOnline() ? 'ready' : 'offline' };
    },

    /** Ask Anthropic whether a key works, without using any tokens. Throws a ProviderError. */
    async checkKey(candidate) {
      const key = String(candidate ?? '').trim();
      if (!/^[\x21-\x7e]{8,}$/.test(key)) throw new ProviderError('bad_key', 'That does not look like an API key.');
      const response = await send(`${API_ORIGIN}/v1/models/${DEFAULT_MODEL}`, { headers: headers(key) });
      if (!response.ok) throw await readError(response, key);
      return key;
    },
    saveKey: (key) => secrets.set(String(key).trim()),
    removeKey: () => secrets.clear(),
  };
}
