// Runs Whisper in a worker. Bundled to public/os/speech/worker.js by scripts/vendor.mjs.
import { env, pipeline } from '@huggingface/transformers/web';

// Nothing in this worker may reach the network: the sound stays here.
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts']) globalThis[name] = () => { throw new Error('Not allowed here'); };

const RATE = 16000;
let hear = null;

async function setup({ wasm, files }) {
  // Everything was handed over by the desktop: nothing is fetched from here.
  env.allowLocalModels = false; env.useBrowserCache = false; env.useCustomCache = true; env.useWasmCache = false;
  const name = (url) => Object.keys(files).find((f) => String(url).endsWith(`/${f}`));
  env.customCache = { match: async (url) => (name(url) ? new Response(files[name(url)], { headers: { 'content-length': String(files[name(url)].byteLength) } }) : undefined), put: async () => {} };
  env.fetch = async () => new Response(null, { status: 404 });
  // The library points at a public CDN for its engine by default. Use only the copy handed over.
  Object.assign(env.backends.onnx.wasm, { wasmBinary: wasm, wasmPaths: undefined, numThreads: 1, proxy: false });
  hear = await pipeline('automatic-speech-recognition', 'speech/model', { dtype: 'q8', device: 'wasm' });
  for (const f of Object.keys(files)) delete files[f];
}

/** Cuts the sound into pieces of up to 28 s, each ending at the quietest moment near its end. */
function pieces(d) {
  const out = [], most = 28 * RATE, look = 8 * RATE, win = RATE / 10;
  for (let a = 0; a < d.length;) {
    let b = Math.min(d.length, a + most);
    if (b < d.length) {
      let best = Infinity, at = b;
      for (let i = b - look; i + win <= b; i += win / 2) { let s = 0; for (let j = i; j < i + win; j++) s += d[j] * d[j]; if (s <= best) { best = s; at = i + win / 2; } }
      b = Math.round(at);
    }
    out.push([a, b]);
    a = b;
  }
  return out;
}
/** The model lets words run on through pauses. Pull each one in to where there is sound. */
function tighten(words, part) {
  const hop = RATE / 50, level = Array.from({ length: Math.ceil(part.length / hop) }, (_, i) => { let s = 0; const d = part.subarray(i * hop, (i + 1) * hop); for (const v of d) s += v * v; return Math.sqrt(s / d.length); });
  const sorted = [...level].sort((a, b) => a - b), floor = sorted[Math.floor(sorted.length * 0.1)], loud = sorted[Math.floor(sorted.length * 0.95)], limit = Math.min(loud * 0.25, Math.max(floor * 2.5, loud * 0.05));
  for (const w of words) {
    const a = Math.floor(w.start * 50), b = Math.min(level.length, Math.ceil(w.end * 50));
    let i = a, j = b;
    while (i < b && level[i] < limit) i++;
    while (j > i && level[j - 1] < limit) j--;
    // A long gap inside one word means the end belongs to the next sound, or the start to the last one.
    for (let k = i, quiet = 0; k < j; k++) { quiet = level[k] < limit ? quiet + 1 : 0; if (quiet >= 20) { if (k - quiet - i >= 4) j = k - quiet + 1; else i = k; if (j < b) break; } }
    if (j - i >= 3) { w.start = Math.max(w.start, i / 50); w.end = Math.min(w.end, j / 50 + 0.02); }
  }
  return words;
}
async function write({ sound }) {
  for (const [a, b] of pieces(sound)) {
    const part = sound.subarray(a, b);
    let top = 0;
    for (const v of part) top = Math.max(top, Math.abs(v));
    if (top > 0.004 && part.length > RATE * 0.2) { // In silence the model makes words up.
      const r = await hear(part, { return_timestamps: 'word', language: 'en', task: 'transcribe' });
      const end = (b - a) / RATE;
      const words = (r.chunks || []).map((c) => { const s = Math.min(end, Math.max(0, c.timestamp[0] ?? 0)); return { text: c.text.trim(), start: s, end: Math.min(end, Math.max(s + 0.02, c.timestamp[1] ?? end)) }; }).filter((c) => c.text);
      postMessage({ words: tighten(words, part).map((w) => ({ ...w, start: w.start + a / RATE, end: w.end + a / RATE })) });
    }
    postMessage({ progress: b / sound.length });
  }
  postMessage({ done: true });
}
onmessage = async ({ data }) => {
  try { if (data.files) { await setup(data); postMessage({ ready: true }); } else await write(data); } catch (err) { postMessage({ error: err?.message || String(err) }); }
};
