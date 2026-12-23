/* Humanoid Simulator: turns drawn frames into an MP4 file, one exact frame at a time, so a video is
   smooth however slow the computer is. Browsers without a video encoder record in real time. */
(() => {
  'use strict';
  const CODECS = ['avc1.640028', 'avc1.4D0028', 'avc1.42E028', 'avc1.42E01F'];
  async function codec(width, height, bitrate, framerate) {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
    for (const name of CODECS) { try { const r = await VideoEncoder.isConfigSupported({ codec: name, width, height, bitrate, framerate, avc: { format: 'avc' } }); if (r.supported) return name; } catch { /* Try the next one. */ } }
    return null;
  }
  // ---- minimal MP4 writer (one H.264 track, chunks in one mdat) ----
  const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const u16 = (n) => [(n >>> 8) & 255, n & 255];
  const str = (s) => [...s].map((c) => c.charCodeAt(0));
  const box = (type, ...parts) => {
    const body = parts.flat(Infinity);
    return [...u32(body.length + 8), ...str(type), ...body];
  };
  const full = (type, v, flags, ...parts) => box(type, [v, ...u32(flags).slice(1)], ...parts);
  const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32);

  function mp4({ width, height, avcC, samples, timescale }) {
    const dur = samples.reduce((a, s) => a + s.dur, 0);
    const ftyp = box('ftyp', str('isom'), u32(512), str('isomiso2avc1mp41'));
    const mdatSize = samples.reduce((a, s) => a + s.data.byteLength, 0) + 8;
    const build = (mdatStart) => {
      let off = mdatStart + 8;
      const offsets = samples.map((s) => ((off += s.data.byteLength), off - s.data.byteLength));
      const stts = [];
      for (const s of samples) {
        const last = stts[stts.length - 1];
        if (last && last[1] === s.dur) last[0]++;
        else stts.push([1, s.dur]);
      }
      const keys = samples.map((s, i) => (s.key ? i + 1 : 0)).filter(Boolean);
      const stbl = box(
        'stbl',
        full('stsd', 0, 0, u32(1), box('avc1', Array(6).fill(0), u16(1), Array(16).fill(0), u16(width), u16(height),
          u32(0x480000), u32(0x480000), u32(0), u16(1), Array(32).fill(0), u16(0x18), u16(0xffff), box('avcC', [...avcC]))),
        full('stts', 0, 0, u32(stts.length), stts.map(([c, d]) => [...u32(c), ...u32(d)])),
        full('stss', 0, 0, u32(keys.length), keys.map(u32)),
        full('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1)),
        full('stsz', 0, 0, u32(0), u32(samples.length), samples.map((s) => u32(s.data.byteLength))),
        full('stco', 0, 0, u32(offsets.length), offsets.map(u32)),
      );
      const trak = box(
        'trak',
        full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(dur), u32(0), u32(0), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width << 16), u32(height << 16)),
        box('mdia',
          full('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(dur), u16(0x55c4), u16(0)),
          full('hdlr', 0, 0, u32(0), str('vide'), u32(0), u32(0), u32(0), str('VideoHandler'), [0]),
          box('minf', full('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))), stbl)),
      );
      const mvhd = full('mvhd', 0, 0, u32(0), u32(0), u32(timescale), u32(dur), u32(0x10000), u16(0x100), Array(10).fill(0), MATRIX, Array(24).fill(0), u32(2));
      return box('moov', mvhd, trak);
    };
    // The moov goes first (streams without seeking); its size does not depend on mdatStart.
    const probeLen = build(0).length;
    const moov = build(ftyp.length + probeLen);
    return new Blob([new Uint8Array(ftyp), new Uint8Array(moov), new Uint8Array([...u32(mdatSize), ...str('mdat')]), ...samples.map((s) => s.data)], { type: 'video/mp4' });
  }

  /** draw(i, ctx) paints frame i. progress(0..1). signal: { stop: true } ends it early. */
  async function render({ width, height, frames, fps = 30, bitrate = 9e6, draw, progress, signal = {} }) {
    const pad = document.createElement('canvas'); pad.width = width; pad.height = height; const ctx = pad.getContext('2d'), name = await codec(width, height, bitrate, fps), rest = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
    if (!name) return live({ pad, ctx, frames, fps, bitrate, draw, progress, signal });
    const samples = []; let avcC = null, failed = null; const enc = new VideoEncoder({ output(chunk, meta) { const d = meta?.decoderConfig?.description; if (d) avcC = new Uint8Array(d.buffer ?? d); const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data); samples.push({ data, ts: chunk.timestamp, key: chunk.type === 'key', dur: Math.round(90000 / fps) }); }, error(e) { failed = e; } });
    enc.configure({ codec: name, width, height, bitrate, framerate: fps, avc: { format: 'avc' } });
    try { for (let i = 0; i < frames && !failed; i++) { if (signal.stop) throw new Error('Stopped'); draw(i, ctx); const f = new VideoFrame(pad, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) }); enc.encode(f, { keyFrame: i % (fps * 2) === 0 }); f.close(); while (enc.encodeQueueSize > 6 && !failed) await rest(); if (i % 6 === 5) { progress?.(i / frames); await rest(); } } if (failed) throw failed; await enc.flush(); } finally { if (enc.state !== 'closed') enc.close(); }
    if (!samples.length || !avcC) throw new Error('This browser gave no video back'); return mp4({ width, height, avcC, samples, timescale: 90000 });
  }
  async function live({ pad, ctx, frames, fps, bitrate, draw, progress, signal }) {
    if (typeof MediaRecorder === 'undefined' || !pad.captureStream) throw new Error('This browser cannot make videos'); const type = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t)), rec = new MediaRecorder(pad.captureStream(fps), { mimeType: type, videoBitsPerSecond: bitrate }), chunks = [], done = new Promise((r) => { rec.onstop = r; }); rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); }; draw(0, ctx); rec.start(500); const t0 = performance.now();
    await new Promise((ok) => { const go = () => { const i = Math.floor(((performance.now() - t0) / 1000) * fps); if (i >= frames || signal.stop) return ok(); draw(i, ctx); progress?.(i / frames); setTimeout(go, 500 / fps); }; go(); }); rec.stop(); await done; if (signal.stop) throw new Error('Stopped'); return new Blob(chunks, { type: type.split(';')[0] });
  }
  window.Clip = { render };
})();
