/*
 * A model that runs on this device: download, checks, storage and the worker that runs it.
 * Nothing is downloaded until download() is called, and nothing is sent anywhere after it.
 */
import { DOWNLOAD_BYTES, ENGINE, LOCAL_MODEL, MODEL_FILES, MODEL_PARTS } from './local-model.js';
import { createQwenReader } from './qwen-text.js';
import { ProviderError, abortError, throwIfAborted, toolResultText, wireTools } from './shared.js';

export const MODEL_CACHE = 'phygineer-model-1';
const WORKER_URL = '/os/providers/local-worker.js';
const IDLE_UNLOAD_MS = 5 * 60_000;
const CANCEL_GRACE_MS = 1500;
const MIN_BUFFER = 512 * 1024 * 1024;
const SPARE_BYTES = 200 * 1024 * 1024;

const hex = (buffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
const bytesHeader = (bytes) => ({ headers: { 'content-length': String(bytes.byteLength) } });

/** Can this browser run the model? { ok } or { ok: false, reason }. */
export async function checkDevice({ navigator = globalThis.navigator, isSecure = globalThis.isSecureContext !== false, caches = globalThis.caches } = {}) {
  const no = (reason) => ({ ok: false, reason });
  if (!isSecure || !caches) return no('This page cannot store a model. Open Phygineer over https.');
  if (!navigator?.gpu) return no('This browser has no WebGPU. A recent Chrome or Edge on a computer with a graphics chip has it.');
  let adapter = null;
  try { adapter = await navigator.gpu.requestAdapter(); } catch { /* Same as none. */ }
  if (!adapter) return no('No usable graphics chip was found.');
  if (!adapter.features?.has('shader-f16')) return no('This graphics chip lacks 16-bit shaders, which the model needs.');
  if ((adapter.limits?.maxBufferSize ?? 0) < MIN_BUFFER) return no('This graphics chip does not have enough memory for the model.');
  if (navigator.deviceMemory && navigator.deviceMemory < 8) return no('The model needs a device with at least 8 GB of memory.');
  return { ok: true };
}

export function createLocalProvider({
  caches = globalThis.caches,
  fetch = globalThis.fetch?.bind(globalThis),
  crypto = globalThis.crypto,
  storage = globalThis.navigator?.storage,
  checkDevice: check = () => checkDevice({ caches }),
  createWorker = () => new Worker(WORKER_URL),
  isOnline = () => globalThis.navigator?.onLine !== false,
  locks = globalThis.navigator?.locks,
} = {}) {
  const listeners = new Set();
  let device = null;
  let downloading = null; // { loaded, total, controller, done }
  let worker = null; // { port, ready }
  let current = null; // The request being answered.
  let idle = null;
  let phase = null; // 'loading' | 'reading' | 'thinking' | 'writing', for the pane.
  let seq = 0;
  const thoughts = new Map(); // First tool call id of a turn -> what the model thought before it.

  const changed = () => { for (const fn of [...listeners]) fn(); };
  const setPhase = (next) => { if (phase !== next) { phase = next; changed(); } };

  async function presentKeys() {
    const names = [...MODEL_PARTS.map((part) => part.key), ENGINE.url];
    if (!(await caches.has(MODEL_CACHE))) return names.map(() => false);
    const cache = await caches.open(MODEL_CACHE);
    const found = await Promise.all(names.map((key) => cache.match(key)));
    return found.map(Boolean);
  }

  async function storedBytes() {
    const found = await presentKeys();
    return found.reduce((total, here, i) => total + (here ? MODEL_PARTS[i]?.size ?? ENGINE.size : 0), 0);
  }

  async function fetchPart(url, { start, end, size, whole }, signal, onBytes) {
    let response;
    try {
      response = await fetch(url, {
        signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
        ...(whole ? {} : { headers: { Range: `bytes=${start}-${end - 1}` } }),
      });
    } catch {
      throwIfAborted(signal);
      throw new ProviderError(isOnline() ? 'network' : 'offline', 'The download stopped. Continue it when the connection is back.');
    }
    if (!response.ok || (!whole && response.status !== 206)) {
      throw new ProviderError('network', `The model could not be downloaded (${response.status}).`);
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (at + value.length > size) throw new ProviderError('bad_download', 'A downloaded file was not the expected one.');
        bytes.set(value, at);
        at += value.length;
        onBytes(at);
      }
    } catch (err) {
      throwIfAborted(signal);
      if (err instanceof ProviderError) throw err;
      throw new ProviderError(isOnline() ? 'network' : 'offline', 'The download stopped. Continue it when the connection is back.');
    }
    if (at !== size) throw new ProviderError('network', 'The download stopped early. Continue it to try again.');
    return bytes;
  }

  async function fetchAll(signal) {
    const cache = await caches.open(MODEL_CACHE);
    const here = await presentKeys();
    const have = await storedBytes();
    const space = await storage?.estimate?.().catch(() => null);
    if (space?.quota && space.quota - space.usage < DOWNLOAD_BYTES - have + SPARE_BYTES) {
      throw new ProviderError('storage_full', 'There is not enough free space in this browser for the model.');
    }
    await storage?.persist?.().catch(() => {});
    let done = have;
    const save = async (key, bytes) => {
      try {
        await cache.put(key, new Response(bytes, bytesHeader(bytes)));
      } catch {
        throw new ProviderError('storage_full', 'This browser ran out of space while saving the model.');
      }
    };
    const jobs = [
      { key: ENGINE.url, url: ENGINE.url, start: 0, end: ENGINE.size, size: ENGINE.size, whole: true, here: here.at(-1) },
      ...MODEL_PARTS.map((part, i) => ({ ...part, here: here[i] })),
    ];
    let shown = 0;
    for (const job of jobs) {
      if (job.here) continue;
      throwIfAborted(signal);
      const bytes = await fetchPart(job.url, job, signal, (at) => {
        downloading.loaded = done + at;
        if (Date.now() - shown > 200) { shown = Date.now(); changed(); }
      });
      if (job.sha256 && hex(await crypto.subtle.digest('SHA-256', bytes)) !== job.sha256) {
        throw new ProviderError('bad_download', 'A downloaded file was not the expected one, so it was not kept.');
      }
      throwIfAborted(signal);
      await save(job.key, bytes);
      done += job.size;
      downloading.loaded = done;
      changed();
    }
  }

  /** Get the model, or carry on with a stopped download. Resolves when it is ready to use. */
  function download() {
    if (downloading) return downloading.done;
    const controller = new AbortController();
    downloading = { loaded: 0, total: DOWNLOAD_BYTES, controller, done: null };
    const work = () => fetchAll(controller.signal);
    downloading.done = (async () => {
      try {
        const able = await check();
        if (!able.ok) throw new ProviderError('unsupported', able.reason);
        // Two tabs must not download the same files side by side.
        await (locks ? locks.request('phygineer-model-download', { signal: controller.signal }, work) : work());
      } finally {
        downloading = null;
        changed();
      }
    })();
    changed();
    return downloading.done;
  }

  function unload(error = abortError()) {
    clearTimeout(idle);
    worker?.port.terminate();
    worker?.fail(error);
    worker = null;
    current?.fail(error);
    current = null;
    phase = null;
    changed();
  }

  async function remove() {
    downloading?.controller.abort();
    await downloading?.done.catch(() => {});
    unload();
    await caches.delete(MODEL_CACHE);
    changed();
  }

  function start() {
    if (worker) return worker.ready;
    const port = createWorker();
    const mine = { port };
    mine.ready = new Promise((resolve, reject) => {
      mine.fail = reject;
      const broke = (message) => {
        if (worker === mine) unload(new ProviderError('local_failed', message));
      };
      port.onerror = (event) => { event.preventDefault?.(); broke('The model engine stopped working.'); };
      port.onmessage = ({ data }) => {
        if (data.type === 'ready') resolve();
        else if (data.type === 'error' && data.id == null) broke(friendly(data.message));
        else if (current?.id === data.id) current.receive(data);
      };
      port.postMessage({
        type: 'load', cacheName: MODEL_CACHE, engineUrl: ENGINE.url,
        files: MODEL_FILES.map(({ path, size }) => ({
          path, size, keys: MODEL_PARTS.filter((part) => part.path === path).map((part) => part.key),
        })),
      });
    });
    mine.ready.catch(() => {});
    worker = mine;
    return mine.ready;
  }

  const friendly = (message) => (/alloc|memory|device.*lost/i.test(String(message))
    ? 'There was not enough free memory to run the model. Close other apps or tabs and try again.'
    : `The model could not run: ${String(message).slice(0, 200)}`);

  function toModelMessages(messages, wire) {
    return messages.map((message) => {
      if (message.role === 'tool') return { role: 'tool', content: toolResultText(message) };
      if (message.role !== 'assistant' || !message.tool_calls?.length) return { role: message.role, content: message.content ?? '' };
      return {
        role: 'assistant',
        content: message.content ?? '',
        // Given back unchanged, so the model can carry on from where it had read to.
        reasoning_content: thoughts.get(message.tool_calls[0].id) ?? '',
        tool_calls: message.tool_calls.map((call) => ({ type: 'function', function: { name: wire.wire(call.name), arguments: call.args ?? {} } })),
      };
    });
  }

  async function* run({ messages = [], tools = [], signal, maxTokens = LOCAL_MODEL.maxOutput }) {
    const wire = wireTools(tools);
    const id = `r${++seq}`;
    const waiting = [];
    let wake = null;
    const push = (item) => { waiting.push(item); wake?.(); };
    const mine = { id, receive: push, fail: (err) => push({ type: 'failed', err }) };
    const stop = () => {
      mine.fail(abortError());
      const port = worker?.port;
      port?.postMessage({ type: 'cancel', id });
      // Reading a long prompt cannot be interrupted, so stop the whole worker if it does not answer.
      const timer = setTimeout(() => { if (worker?.port === port && current === mine) unload(); }, CANCEL_GRACE_MS);
      mine.settled = () => clearTimeout(timer);
    };
    clearTimeout(idle);
    current = mine;
    let finished = false;
    try {
      setPhase('loading');
      const aborted = new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(abortError()), { once: true });
      });
      aborted.catch(() => {});
      await Promise.race([start(), aborted]);
      throwIfAborted(signal);
      signal?.addEventListener('abort', stop, { once: true });
      setPhase('reading');
      worker.port.postMessage({
        type: 'generate',
        id,
        messages: toModelMessages(messages, wire),
        tools: wire.tools.map(({ wireName, tool }) => ({
          type: 'function', function: { name: wireName, description: tool.description, parameters: tool.inputSchema },
        })),
        maxTokens: Math.min(maxTokens, LOCAL_MODEL.maxOutput),
        contextTokens: LOCAL_MODEL.contextTokens,
      });
      const text = createQwenReader((name) => wire.schema(name), { thinking: true });
      const calls = [];
      let thought = '';
      const take = function* (found) {
        for (const item of found) {
          if (item.type === 'think') thought += item.text;
          else if (item.type === 'text') yield { type: 'text', text: item.text };
          else calls.push({ type: 'tool_call', id: `call_${id}_${calls.length + 1}`, name: wire.original(item.name), args: item.args });
        }
      };
      for (;;) {
        if (!waiting.length) await new Promise((resolve) => { wake = resolve; });
        const item = waiting.shift();
        if (!item) continue;
        if (item.type === 'failed') throw item.err;
        if (item.type === 'error') {
          throw new ProviderError(item.code === 'context_too_long' ? item.code : 'local_failed',
            item.code === 'context_too_long' ? 'The files and conversation are too long for this model.' : friendly(item.message));
        }
        if (item.type === 'text') {
          yield* take(text.push(item.text));
          setPhase(thought || calls.length ? 'writing' : 'thinking');
        } else if (item.type === 'done') {
          finished = true;
          yield* take(text.end());
          yield { type: 'usage', input: item.input, output: item.output };
          if (item.stop === 'length') throw new ProviderError('max_tokens', 'The answer was cut off at its length limit.');
          if (calls.length) {
            thoughts.set(calls[0].id, thought);
            if (thoughts.size > 100) thoughts.delete(thoughts.keys().next().value);
          }
          yield* calls;
          return;
        }
      }
    } finally {
      signal?.removeEventListener('abort', stop);
      if (finished || !signal?.aborted) {
        if (!finished && worker && phase !== 'loading') worker.port.postMessage({ type: 'cancel', id });
        if (current === mine) current = null;
      } else {
        // Cancelled: keep listening until the worker says it stopped, or is stopped.
        mine.receive = (data) => {
          if (data.type !== 'done' && data.type !== 'error') return;
          mine.settled?.();
          if (current === mine) current = null;
        };
      }
      setPhase(null);
      idle = setTimeout(() => { if (!current) unload(); }, IDLE_UNLOAD_MS);
      idle.unref?.();
    }
  }

  async function status() {
    device ??= await check();
    if (!device.ok) return { state: 'unsupported', message: device.reason };
    if (downloading) return { state: 'downloading', loaded: downloading.loaded, total: downloading.total };
    const stored = await storedBytes();
    if (stored < DOWNLOAD_BYTES) return { state: 'needs_download', stored, total: DOWNLOAD_BYTES };
    return { state: 'ready', stored, phase };
  }

  return {
    describe: () => ({
      id: 'local',
      label: 'On this device',
      kind: 'local',
      destination: 'this device',
      models: [{
        id: LOCAL_MODEL.id, label: LOCAL_MODEL.label, contextTokens: LOCAL_MODEL.contextTokens, maxOutput: LOCAL_MODEL.maxOutput,
      }],
      capabilities: { tools: true, streaming: true, plan: false, pictures: false },
    }),

    async *stream(options = {}) {
      const { signal } = options;
      throwIfAborted(signal);
      const now = await status();
      if (now.state !== 'ready') {
        yield now.state === 'unsupported'
          ? { type: 'error', code: 'unsupported', message: now.message }
          : { type: 'error', code: 'not_downloaded', message: 'Download the model first.' };
        return;
      }
      if (current) {
        yield { type: 'error', code: 'busy', message: 'The model is still working on something else.' };
        return;
      }
      try {
        yield* run(options);
        yield { type: 'done' };
      } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) throw abortError();
        yield { type: 'error', code: err instanceof ProviderError ? err.code : 'local_failed', message: err?.message || 'The model could not run.' };
      }
    },

    status,
    download,
    cancelDownload: () => downloading?.controller.abort(),
    remove,
    unload,
    info: () => ({ ...LOCAL_MODEL, downloadBytes: DOWNLOAD_BYTES }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
