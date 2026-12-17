/*
 * Chroma Construct: the heavy jobs (reading pixels, sealing, encoding, unfolding, packing).
 *
 * app.js runs them in a background worker, so the page never freezes, its progress keeps moving and
 * Cancel always works (it stops the worker outright). Where a worker can't start, app.js runs the very
 * same functions on the page instead, as before. Either way the codec and the construct format are the
 * same, so every construct decodes the same in both.
 *
 * Loaded as a classic script on the page (window.ChromaJobs), inside the worker (after rules.js and
 * codec.js), and in tests through node:vm. Nothing here talks to the network.
 */
(function (root) {
  'use strict';
  const Codec = () => root.ChromaCodec;

  /** Every distinct ArrayBuffer behind the typed arrays at the top of a result (and one level down). */
  function buffersOf(out) {
    const seen = new Set();
    const add = (v) => { if (v && ArrayBuffer.isView(v) && v.buffer && v.buffer.byteLength && !(typeof SharedArrayBuffer !== 'undefined' && v.buffer instanceof SharedArrayBuffer)) seen.add(v.buffer); };
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || ArrayBuffer.isView(o) || o instanceof Map) return;
      for (const k of Object.keys(o)) {
        const v = o[k];
        if (ArrayBuffer.isView(v)) add(v);
        else if (depth < 2 && v && typeof v === 'object' && !Array.isArray(v)) walk(v, depth + 1);
      }
    };
    walk(out, 0);
    return [...seen];
  }

  /** The parts of a layer result the page uses (the codec's own bookkeeping stays behind). */
  function slim(r) {
    return { bytes: r.bytes, cost: r.cost, guide: r.guide, samples: r.samples, smap: r.smap, mode: r.mode || null,
      spans: r.spans || null, noSpans: !!r.noSpans };
  }

  /** Decode an image file to RGBA, exactly as stored (no colour conversion, no premultiplied alpha). */
  async function readImage({ file }) {
    if (typeof createImageBitmap === 'undefined') { const e = new Error('createImageBitmap is not available here.'); e.name = 'Unsupported'; throw e; }
    const bmp = await createImageBitmap(file, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const w = bmp.width, h = bmp.height;
    let c = null, cx = null;
    try {
      if (typeof OffscreenCanvas !== 'undefined') { c = new OffscreenCanvas(w, h); cx = c.getContext('2d', { willReadFrequently: true }); }
      if (!cx && typeof document !== 'undefined') {
        c = document.createElement('canvas'); c.width = w; c.height = h;
        cx = c.getContext('2d', { willReadFrequently: true });
      }
    } catch { cx = null; }
    if (!cx) { bmp.close(); const e = new Error('No 2D canvas here to read pixels with.'); e.name = 'Unsupported'; throw e; }
    cx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const rgba = new Uint8Array(cx.getImageData(0, 0, w, h).data.buffer);
    c.width = c.height = 0;
    let C = 3;
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) { C = 4; break; }
    return { w, h, rgba, C };
  }

  /** The SHA-256 fingerprint, and (when asked) the ZIP-style size for reference, which finishes in the background. */
  async function sealParts(mode, data, C, deflate, emit) {
    const hashIn = Codec().hashInput(mode, data, C);
    const sha = await Codec().sha256(hashIn);
    emit({ ev: 'sha', sha });
    const defl = deflate ? Codec().zlibDeflate(hashIn).then((z) => emit({ ev: 'deflate', n: z.length }), () => emit({ ev: 'deflate', n: -1 })) : null;
    return { sha, defl };
  }

  /** Seal only (a file stored as is). The page hands its data over, so it comes back with the answer. */
  async function seal({ mode, data, C, deflate }, emit) {
    try {
      const { sha, defl } = await sealParts(mode, data, C, deflate, emit);
      if (defl) await defl;
      return { sha, data };
    } catch (err) { if (err && typeof err === 'object') err.keep = data; throw err; }
  }

  /** Layer 1: seal the input, then encode it (image pixels or file bytes). */
  async function encode1({ mode, data, w, h, C, record, sampleStep, deflate }, emit, signal) {
    const { sha, defl } = await sealParts(mode, data, C, deflate, emit);
    const opt = { record, sampleStep, signal,
      onPhase: (p, a, b) => emit({ ev: 'phase', p, a: a == null ? null : a, b: b == null ? null : b }),
      onProgress: (f) => emit({ ev: 'progress', f }) };
    const r = mode === 'image' ? await Codec().encodeImageLayer(data, w, h, C, opt) : await Codec().encodeByteLayer(data, opt);
    if (defl) await defl;
    return { sha, r: slim(r) };
  }

  /** One more byte layer over the previous layer's output. */
  async function encodeByte({ data }, emit, signal) {
    const r = await Codec().encodeByteLayer(data, { signal, onProgress: (f) => emit({ ev: 'progress', f }) });
    return { r: slim(r) };
  }

  /** Read a construct file (.png or .chroma) and check it. */
  async function open({ file, bytes }) {
    const b = bytes || new Uint8Array(await file.arrayBuffer());
    return { meta: Codec().unpackConstruct(await Codec().readConstructFile(b)) };
  }

  /** Unfold every layer back to the data, keep layer 1's detail for the world, and fingerprint the result. */
  async function unfold({ meta, payload, record, sampleStep }, emit, signal) {
    const C = Codec(), n = meta.layerLens.length;
    let data = payload, rec = null;
    for (let i = n; i >= 1; i--) {
      emit({ ev: 'layer', i, state: 'now' });
      const onProgress = (f) => emit({ ev: 'progress', i, f });
      if (i === 1) {
        const opt = { record, sampleStep, onProgress, signal, rules: C.compileRules(meta.rules) };
        rec = meta.mode === 'image' ? await C.decodeImageLayer(data, meta.w, meta.h, meta.channels, opt) : await C.decodeByteLayer(data, meta.layerLens[0], opt);
        data = rec.bytes;
      } else {
        data = (await C.decodeByteLayer(data, meta.layerLens[i - 1], { onProgress, signal })).bytes;
      }
      emit({ ev: 'layer', i, state: 'done' });
    }
    const sha = await C.sha256(C.hashInput(meta.mode, data, meta.channels));
    return { data, sha, rec: rec ? { cost: rec.cost, guide: rec.guide, samples: rec.samples, smap: rec.smap } : null };
  }

  /** Build the construct (.chroma bytes) and, when asked, its picture (.png). */
  async function pack({ meta, payload, png, raw = true }) {
    const container = Codec().packConstruct(meta, payload);
    const pic = png ? await Codec().constructToPng(container) : null;
    return { container: raw ? container : null, png: pic };
  }

  /** A restored image as an exact PNG (RGB when the original had no alpha). */
  async function restoredPng({ data, w, h, channels }) {
    try {
      let px = data;
      if (channels === 3) {
        px = new Uint8Array(w * h * 3);
        for (let i = 0, j = 0; i < data.length; i += 4) { px[j++] = data[i]; px[j++] = data[i + 1]; px[j++] = data[i + 2]; }
      }
      return { png: await Codec().pngEncode(px, w, h, channels, true), data };
    } catch (err) { if (err && typeof err === 'object') err.keep = data; throw err; }
  }

  const Jobs = { readImage, seal, encode1, encodeByte, open, unfold, pack, restoredPng, buffersOf };
  root.ChromaJobs = Jobs;

  // Inside the worker: answer the page's messages. A job runs at a time; Cancel ends the whole worker.
  const inWorker = typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope;
  if (inWorker) {
    root.onmessage = async (e) => {
      const { id, op, args } = e.data || {};
      if (!id || typeof Jobs[op] !== 'function' || op === 'buffersOf') return;
      const emit = (m) => root.postMessage(Object.assign({ id }, m));
      try {
        const out = await Jobs[op](args || {}, emit, { aborted: false });
        root.postMessage({ id, done: true, out }, buffersOf(out));
      } catch (err) {
        // err.keep: input the page handed over and still wants back
        const keep = err && err.keep && ArrayBuffer.isView(err.keep) ? err.keep : null;
        root.postMessage({ id, keep, error: { name: (err && err.name) || 'Error', message: (err && err.message) || String(err),
          oom: err instanceof RangeError } }, keep && keep.buffer.byteLength ? [keep.buffer] : []);
      }
    };
    root.postMessage({ ready: true });
  }
})(typeof window !== 'undefined' ? window : globalThis);
