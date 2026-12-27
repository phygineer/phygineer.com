/*
 * Requests to a model API from this browser: errors, retries and streamed answers.
 * Keys go in headers, only to the address given, and never into a message.
 */
import { createSseParser } from './sse.js';
import { ProviderError, abortError, redactSecrets, throwIfAborted } from './shared.js';

const IDLE_MS = 120_000;
const RETRY_STATUS = new Set([429, 500, 502, 503, 504, 529]);
const MAX_RETRIES = 2;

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

/** `classify(status, body)` turns a refused request into a ProviderError. `unreachable` says why nothing answered. */
export function createHttp({
  name, classify, unreachable = `Could not reach ${name}.`, fetch = globalThis.fetch?.bind(globalThis),
  isOnline = () => globalThis.navigator?.onLine !== false, idleMs = IDLE_MS, retryDelayMs = 1000,
}) {
  async function send(url, init, signal) {
    throwIfAborted(signal);
    try {
      return await fetch(url, { ...init, signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    } catch {
      throwIfAborted(signal);
      // The browser's own message is not passed on: it says nothing useful.
      throw isOnline() ? new ProviderError('network', unreachable) : new ProviderError('offline', 'This device is offline.');
    }
  }

  async function readError(response, key) {
    let body = null;
    try { body = await response.json(); } catch { /* Not JSON: the status says enough. */ }
    const error = classify(response.status, body);
    return new ProviderError(error.code, redactSecrets(error.message, [key]));
  }

  return {
    isOnline,

    async json(url, { headers = {}, key = null } = {}) {
      const response = await send(url, { headers });
      if (!response.ok) throw await readError(response, key);
      try { return await response.json(); } catch { throw new ProviderError('bad_response', `${name} sent something this app could not read.`); }
    },

    /** Post `body` and yield each event of the streamed answer, until `ended()` or the end of the connection. */
    async *events({ url, headers, body, key, signal, ended = () => false }) {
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
          response = await send(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }, inner.signal);
          if (response.ok) break;
          const error = await readError(response, key);
          const asked = Number(response.headers?.get?.('retry-after')) || 0;
          const again = RETRY_STATUS.has(response.status) && error.code !== 'quota' && attempt < MAX_RETRIES &&
            asked <= 20 && response.headers?.get?.('x-should-retry') !== 'false';
          if (!again) throw error;
          clearTimeout(timer);
          await wait(asked ? asked * 1000 : retryDelayMs * 2 ** attempt, inner.signal);
        }
        const events = createSseParser();
        const decoder = new TextDecoder();
        reader = response.body.getReader();
        while (!ended()) {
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
            if (data === '[DONE]') return;
            let event;
            try {
              event = JSON.parse(data);
            } catch {
              throw new ProviderError('bad_response', `${name} sent something this app could not read.`);
            }
            yield event;
          }
        }
      } catch (err) {
        if (idle && !signal?.aborted) throw new ProviderError('network', `${name} stopped answering.`);
        throw err;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        reader?.cancel().catch(() => {});
      }
    },
  };
}

/** Run `events()` of one answer, ending with done or one error event. Only an abort is thrown. */
export async function* answer(events, { signal, key }) {
  try {
    yield* events;
    yield { type: 'done' };
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) throw abortError();
    yield {
      type: 'error',
      code: err instanceof ProviderError ? err.code : 'bad_response',
      message: redactSecrets(err?.message || 'The model could not answer.', [key]),
    };
  }
}

/** A key as typed: trimmed, and refused when it cannot be one. */
export function cleanKey(candidate) {
  const key = String(candidate ?? '').trim();
  if (!/^[\x21-\x7e]{8,}$/.test(key)) throw new ProviderError('bad_key', 'That does not look like an API key.');
  return key;
}

/** What a turn was sent as, so it can go back unchanged: found by the id of its first tool call. */
export function createReplay() {
  const turns = new Map();
  return {
    get: (id) => turns.get(id) ?? null,
    keep(id, turn) {
      turns.set(id, turn);
      if (turns.size > 200) turns.delete(turns.keys().next().value);
    },
  };
}
