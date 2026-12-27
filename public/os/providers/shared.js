/*
 * What every model provider shares. Pure module: no DOM or storage access at import time.
 *
 * A provider has describe() -> { id, label, kind, destination, models, capabilities } and
 * stream({ messages, tools, signal, model, maxTokens }), which yields text, tool_call, usage,
 * error and done events. Text with `note: true` is a progress note, not part of the answer.
 * Providers ask for tools; they never run them.
 */

/** Keys under this prefix hold credentials. Backups, exports and logs must leave them out. */
export const SECRET_PREFIX = 'secret:';

/** Arguments a model wrote that could not be read. The run answers these with an error. */
export const INVALID_JSON = 'INVALID_JSON';

export class ProviderError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
  }
}

export function abortError() {
  return Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
}

export function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError();
}

// Anthropic, OpenAI, OpenRouter and DeepSeek; xAI; Groq; Google.
const KEY_SHAPE = /\b(?:sk-(?:ant|proj|svcacct|or)-[\w-]{6,}|sk-[A-Za-z0-9]{20,}|xai-[\w-]{20,}|gsk_\w{20,}|AIza[\w-]{30,})/g;

/** Take anything shaped like an API key, and the named secrets, out of text. */
export function redactSecrets(text, secrets = []) {
  let out = String(text ?? '');
  for (const secret of secrets) if (secret) out = out.split(secret).join('[key removed]');
  return out.replace(KEY_SHAPE, '[key removed]');
}

/** Model APIs do not take dots in tool names. Returns { tools: [{ wireName, tool }], original(name) }. */
export function wireTools(tools = []) {
  const byWire = new Map(tools.map((tool) => [tool.name.replace(/[^\w-]/g, '_'), tool]));
  return {
    tools: [...byWire].map(([wireName, tool]) => ({ wireName, tool })),
    wire: (name) => String(name).replace(/[^\w-]/g, '_'),
    original: (name) => byWire.get(name)?.name ?? name,
    schema: (name) => byWire.get(name)?.inputSchema ?? null,
  };
}

/** The text a model gets back for a tool message. */
export function toolResultText(message) {
  return JSON.stringify(message.ok ? message.result ?? {} : { error: message.error ?? { code: 'error' } });
}
