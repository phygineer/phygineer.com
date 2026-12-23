/**
 * Speech recognition for the studios that come with the desktop.
 * The desktop downloads a model once, checks it, and keeps it in this browser. The studio then runs it
 * on the device, so the person's sound never leaves it. Only the fixed addresses below are fetched.
 */
export const SPEECH_CACHE = 'phygineer-speech-1';
export const SPEECH_APPS = new Set(['audio-studio', 'video-studio']);

const files = (config, encoder, encoderHash, decoder, decoderHash) => [
  { path: 'config.json', size: 2243 },
  { path: 'generation_config.json', size: config },
  { path: 'preprocessor_config.json', size: 339 },
  { path: 'tokenizer.json', size: 2480466 },
  { path: 'tokenizer_config.json', size: null },
  { path: 'onnx/encoder_model_quantized.onnx', size: encoder, sha256: encoderHash },
  { path: 'onnx/decoder_model_merged_quantized.onnx', size: decoder, sha256: decoderHash },
];
/** OpenAI Whisper, converted by the ONNX community (Apache 2.0). Each address names one exact version. */
export const MODELS = {
  small: {
    base: 'https://huggingface.co/onnx-community/whisper-tiny_timestamped/resolve/517244293732ee2d58139af5814231b7e6830a0d/',
    files: files(3772, 10097109, 'd4397fbfed1975bb5dd1bedb748808367331c85293f54cbc927774728daec2b2', 30730264, 'ced2053c1aa8ff7048927197416a5c169f50010e7b280e5d564b46a991fca011'),
  },
  better: {
    base: 'https://huggingface.co/onnx-community/whisper-base_timestamped/resolve/608c49e61301901684bc36cac8f74b95ff6b5a8e/',
    files: files(3832, 23159167, '2714484ebe1bae7c1646e8eadb768bb9d415cf11763466d21f23039a29c62e6f', 53712708, 'cf9a8d5bcddc0917a0078135b484cedcaf44f28909cd91910abd29dced9171db'),
  },
};
const ENGINE = [{ path: '/os/speech/worker.js', size: null }, { path: '/os/speech/ort.wasm', size: null }];

const fail = (code, message) => Object.assign(new Error(message), { code });
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function check(bytes, file, crypto) {
  if (file.size != null && bytes.byteLength !== file.size) throw fail('EIO', 'The speech model did not download completely. Try again.');
  if (file.sha256 && crypto?.subtle && hex(await crypto.subtle.digest('SHA-256', bytes)) !== file.sha256) throw fail('EIO', 'The speech model is not the expected file, so it was not used.');
}

export function createSpeech({ caches = globalThis.caches, fetch = globalThis.fetch?.bind(globalThis), crypto = globalThis.crypto } = {}) {
  const pick = (name) => { if (!Object.hasOwn(MODELS, name)) throw fail('EINVAL', 'Unknown speech model'); return MODELS[name]; };
  const open = () => { if (!caches) throw fail('ENOTSUP', 'This browser cannot keep the speech model'); return caches.open(SPEECH_CACHE); };

  /** Which models are already here. */
  async function state() {
    if (!caches) return { small: false, better: false };
    const cache = await open(), out = {};
    for (const [name, m] of Object.entries(MODELS)) out[name] = (await Promise.all(m.files.map((f) => cache.match(m.base + f.path)))).every(Boolean);
    return out;
  }
  /** Everything needed to run a model: { worker, wasm, files }. Without download, a missing model is an error. */
  async function load(name, { download = false, onProgress } = {}) {
    const m = pick(name), cache = await open(), all = m.files.reduce((n, f) => n + (f.size || 0), 0), out = {};
    let done = 0;
    for (const f of m.files) {
      const url = m.base + f.path, kept = await cache.match(url);
      if (kept) { out[f.path] = await kept.arrayBuffer(); done += f.size || 0; continue; }
      if (!download) throw fail('ENOENT', 'The speech model has not been downloaded yet');
      let res;
      try { res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch { throw fail('EIO', 'The speech model could not be downloaded. Check the connection.'); }
      if (!res.ok) throw fail('EIO', `The speech model could not be downloaded (${res.status})`);
      const parts = [];
      let got = 0;
      for (const reader = res.body.getReader(); ;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        parts.push(value); got += value.length;
        onProgress?.(Math.min(1, (done + got) / all));
      }
      const bytes = await new Blob(parts).arrayBuffer();
      await check(bytes, f, crypto);
      await cache.put(url, new Response(bytes));
      out[f.path] = bytes; done += f.size || 0;
    }
    const [worker, wasm] = await Promise.all(ENGINE.map(async (f) => {
      // Kept too, so writing out words works without a connection.
      try { const res = await fetch(f.path); if (!res.ok) throw new Error(); await cache.put(f.path, res.clone()); return res.arrayBuffer(); } catch { const kept = await cache.match(f.path); if (!kept) throw fail('EIO', 'The speech engine could not be loaded'); return kept.arrayBuffer(); }
    }));
    return { worker, wasm, files: out };
  }
  async function remove() { await caches?.delete(SPEECH_CACHE); }
  return { state, load, remove };
}
