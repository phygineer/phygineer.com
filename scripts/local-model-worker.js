// Runs the on-device language model in a worker. Bundled to public/os/providers/local-worker.js
// by scripts/vendor.mjs. public/os/providers/local.js downloads the files and starts this.
import { AutoTokenizer, InterruptableStoppingCriteria, Qwen3_5ForCausalLM, TextStreamer, env } from '@huggingface/transformers/web';

// Nothing in this worker may reach the network: prompts and files stay on the device.
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'importScripts']) {
  globalThis[name] = () => { throw new Error('Not allowed here'); };
}

const stopper = new InterruptableStoppingCriteria();
let tokenizer = null;
let model = null;
const cancelled = new Set();
let kept = null; // What the model has already read: { ids, past }.

/** A file kept in parts, read back as one. */
function joined(cache, { keys, size }) {
  let next = 0;
  const body = new ReadableStream({
    async pull(controller) {
      if (next === keys.length) return controller.close();
      const part = await cache.match(keys[next++]);
      if (!part) throw new Error('Part of the model is missing.');
      controller.enqueue(new Uint8Array(await part.arrayBuffer()));
    },
  }, { highWaterMark: 0 });
  return new Response(body, { headers: { 'content-length': String(size) } });
}

/** Every file comes from the cache the desktop filled and checked. */
async function load({ cacheName, files, engineUrl }) {
  const cache = await caches.open(cacheName);
  const engine = await cache.match(engineUrl);
  if (!engine) throw Object.assign(new Error('The model engine is not downloaded.'), { code: 'not_downloaded' });
  env.allowLocalModels = false;
  env.useBrowserCache = false;
  env.useWasmCache = false;
  env.useCustomCache = true;
  env.customCache = {
    async match(url) {
      const file = files.find(({ path }) => String(url).endsWith(`/${path}`));
      return file ? joined(cache, file) : undefined;
    },
    async put() {},
  };
  env.fetch = async () => new Response(null, { status: 404 });
  // The library would otherwise take its engine from a public CDN.
  Object.assign(env.backends.onnx.wasm, {
    wasmBinary: await engine.arrayBuffer(), wasmPaths: undefined, numThreads: 1, proxy: false,
  });
  tokenizer = await AutoTokenizer.from_pretrained('local/model');
  model = await Qwen3_5ForCausalLM.from_pretrained('local/model', { dtype: 'q4f16', device: 'webgpu' });
  // This model can also see pictures, but that part is not downloaded. When a turn carries on from
  // the last one the library adds an empty picture, which would start it.
  const prepare = model.prepare_inputs_for_generation.bind(model);
  model.prepare_inputs_for_generation = (...args) => {
    const ready = prepare(...args);
    if (!ready.pixel_values) delete ready.pixel_values;
    return ready;
  };
}

async function forget() {
  const past = kept?.past;
  kept = null;
  await past?.dispose?.();
}

async function generate({ id, messages, tools, maxTokens, contextTokens }) {
  const inputs = tokenizer.apply_chat_template(messages, {
    tools, add_generation_prompt: true, return_dict: true, enable_thinking: true,
  });
  const ids = Array.from(inputs.input_ids.data, Number);
  const input = ids.length;
  if (input >= contextTokens) {
    throw Object.assign(new Error(`This needs ${input} tokens and the model can hold ${contextTokens}.`), { code: 'context_too_long' });
  }
  if (cancelled.delete(id)) return postMessage({ type: 'done', id, input, output: 0, stop: 'cancelled' });
  let output = 0;
  const limit = Math.min(maxTokens, contextTokens - input);
  stopper.reset();
  const streamer = new TextStreamer(tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (text) => { if (text) postMessage({ type: 'text', id, text }); },
    token_callback_function: () => { output++; },
  });
  // Reading a prompt is the slow part. When this turn only adds to the last one, carry on from
  // there. The model's memory cannot be wound back, so anything else starts again.
  const past = kept && kept.ids.length < ids.length && kept.ids.every((token, i) => token === ids[i]) ? kept.past : null;
  if (!past) await forget();
  kept = null;
  const result = await model.generate({
    ...inputs, max_new_tokens: limit, do_sample: false, streamer, stopping_criteria: stopper,
    past_key_values: past, return_dict_in_generate: true,
  });
  // The last token was produced but never read back in.
  kept = { ids: Array.from(result.sequences.data, Number).slice(0, -1), past: result.past_key_values };
  const stop = cancelled.delete(id) ? 'cancelled' : output >= limit ? 'length' : 'end';
  postMessage({ type: 'done', id, input, output, stop, reused: Boolean(past) });
}

let queue = Promise.resolve();
onmessage = ({ data }) => {
  if (data.type === 'cancel') {
    cancelled.add(data.id);
    stopper.interrupt();
    return;
  }
  queue = queue.then(async () => {
    try {
      if (data.type === 'load') {
        await load(data);
        postMessage({ type: 'ready' });
      } else if (data.type === 'generate') await generate(data);
    } catch (err) {
      postMessage({ type: 'error', id: data.id ?? null, code: err?.code || 'local_failed', message: err?.message || String(err) });
    }
  });
};
