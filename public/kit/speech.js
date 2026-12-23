/*
 * Turns English speech into words with their times, on this device. English only: these models are poor at Hindi and other languages.
 * The desktop supplies the model (public/os/speech.js); recognition runs in a worker here.
 *
 *   Speech.state()                                   { small, better }: which models are downloaded
 *   Speech.download(model, onProgress)               fetches one, once
 *   Speech.write(channels, rate, { model, onWords, onProgress })   [{ text, start, end }]
 *   Speech.lines(words)                              caption lines [{ start, dur, text }]
 */
(function () {
  'use strict';
  const MODELS = { small: 'Quick, 43 MB', better: 'More accurate, 80 MB' };
  let running = null; // { model, worker }

  async function engine(model, opts = {}) {
    if (running?.model === model) return running.ready;
    running?.worker?.then((w) => w.terminate(), () => {});
    const me = running = { model };
    me.worker = (async () => {
      const got = await Studio.host.speech('load', { model, download: Boolean(opts.download) }, opts.onProgress);
      const w = new Worker(URL.createObjectURL(new Blob([got.worker], { type: 'text/javascript' })));
      w.setup = { wasm: got.wasm, files: got.files };
      return w;
    })();
    me.ready = (async () => {
      const w = await me.worker;
      await new Promise((resolve, reject) => {
        w.onmessage = ({ data }) => (data.ready ? resolve() : data.error && reject(new Error(data.error)));
        w.onerror = (e) => reject(new Error(e.message || 'Speech recognition could not start'));
        w.postMessage(w.setup, [w.setup.wasm, ...Object.values(w.setup.files)]); w.setup = null;
      });
      return w;
    })();
    me.ready.catch(() => { if (running === me) running = null; });
    return me.ready;
  }
  /** Whisper hears one channel at 16 kHz. */
  async function prepare(channels, rate) {
    const n = Math.max(1, Math.ceil((channels[0].length * 16000) / rate)), ctx = new OfflineAudioContext(1, n, 16000), buf = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate: rate }), node = ctx.createBufferSource();
    channels.forEach((d, c) => buf.copyToChannel(d, c));
    node.buffer = buf; node.connect(ctx.destination); node.start();
    return (await ctx.startRendering()).getChannelData(0).slice();
  }
  let queue = Promise.resolve();
  function write(channels, rate, { model = 'small', onWords, onProgress } = {}) {
    const job = queue.then(async () => {
      const w = await engine(model), sound = await prepare(channels, rate);
      return new Promise((resolve, reject) => {
        const words = [];
        w.onerror = (e) => { running = null; w.terminate(); reject(new Error(e.message || 'The words could not be written out')); };
        w.onmessage = ({ data }) => {
          if (data.error) return reject(new Error(data.error));
          if (data.words) { words.push(...data.words); onWords?.(words); }
          if (data.progress != null) onProgress?.(data.progress);
          if (data.done) resolve(words);
        };
        w.postMessage({ sound }, [sound.buffer]);
      });
    });
    queue = job.catch(() => {});
    return job;
  }
  function lines(words, { most = 42, longest = 5, pause = 0.6 } = {}) {
    const out = [];
    let cur = null;
    for (const w of words) {
      const text = w.text.trim();
      if (!text) continue;
      const last = cur && cur.text + ' ' + text;
      if (!cur || w.start - cur.end > pause || last.length > most || w.end - cur.start > longest || /[.!?।]$/.test(cur.text)) { cur = { start: w.start, end: w.end, text }; out.push(cur); } else { cur.text = last; cur.end = w.end; }
    }
    // A line stays a moment longer when nothing follows, so short ones can be read.
    return out.map((l, i) => ({ start: l.start, dur: Math.max(0.2, Math.min(Math.max(l.end, l.start + 1), out[i + 1]?.start ?? Infinity) - l.start), text: l.text }));
  }
  globalThis.Speech = {
    MODELS, write, lines,
    state: () => Studio.host.speech('state'),
    async remove() { running?.worker?.then((w) => w.terminate(), () => {}); running = null; await Studio.host.speech('remove'); },
    download: (model, onProgress) => engine(model, { download: true, onProgress }).then(() => {}),
  };
})();
