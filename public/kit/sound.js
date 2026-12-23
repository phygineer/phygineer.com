/*
 * Sound maths shared by Audio Studio and Video Studio. No page access; tested in test/kit-sound.test.js.
 *
 *   Sound.mix({ from, frames, rate, parts, duck })   -> [left, right]
 *     part: { at, rate, channels, from, to, gain(t), voice, key }
 *     key: true makes a voice turn the music down without being heard itself
 *     at is when channels[0][0] plays; from and to bound it on the timeline; all in seconds
 *   Sound.stretch(channels, rate, speed)              faster or slower at the same pitch
 *   Sound.gainAt(item, t, length)                     volume with fades and drawn points
 */
(function () {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function gainAt(o, t, length) {
    let g = o.vol ?? 1;
    if (o.points?.length) {
      const pts = o.points, i = pts.findIndex((q) => q.t > t);
      if (i === 0) g *= pts[0].v;
      else if (i < 0) g *= pts.at(-1).v;
      else { const a = pts[i - 1], b = pts[i]; g *= a.v + ((b.v - a.v) * (t - a.t)) / Math.max(1e-6, b.t - a.t); }
    }
    if (o.fadeIn > 0 && t < o.fadeIn) g *= Math.sin((clamp(t / o.fadeIn, 0, 1) * Math.PI) / 2);
    if (o.fadeOut > 0 && t > length - o.fadeOut) g *= Math.sin((clamp((length - t) / o.fadeOut, 0, 1) * Math.PI) / 2);
    return g;
  }

  /** Reads between samples with a smooth curve, so changing the sample rate stays clean. */
  function read(d, pos) {
    const i = Math.floor(pos), f = pos - i;
    if (i < -1 || i > d.length) return 0;
    const b = d[i] || 0;
    if (f < 1e-9) return b;
    const a = d[i - 1] ?? b, c = d[i + 1] ?? 0, e = d[i + 2] ?? c;
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - e + f * (3 * (b - c) + e - a)));
  }

  function mix({ from, frames, rate, parts, duck = 0 }) {
    const out = [new Float32Array(frames), new Float32Array(frames)], bed = duck > 0 ? [new Float32Array(frames), new Float32Array(frames)] : out;
    const pad = duck > 0 ? Math.round(rate * 0.3) : 0, level = duck > 0 ? new Float32Array(frames + pad * 2) : null;
    for (const p of parts) {
      if (!p.channels.length) continue;
      const L = p.channels[0], R = p.channels[1] || L, to = p.voice || !level ? out : bed, wide = level && p.voice ? pad : 0;
      const a = Math.max(-wide, Math.ceil((p.from - from) * rate - 1e-6)), b = Math.min(frames + wide, Math.ceil((p.to - from) * rate - 1e-6));
      let g = 0, step = 0;
      for (let i = a; i < b; i++) {
        // The volume curve is worked out every 64 samples and joined with straight lines.
        const m = (i - a) % 64;
        if (!m) { const t = from + i / rate; g = p.gain(t); step = (p.gain(t + 64 / rate) - g) / 64; }
        const pos = (from + i / rate - p.at) * p.rate, l = read(L, pos) * g, r = R === L ? l : read(R, pos) * g;
        g += step;
        if (!p.key && i >= 0 && i < frames) { to[0][i] += l; to[1][i] += r; }
        if (wide) level[i + pad] += Math.abs(l) + Math.abs(r);
      }
    }
    if (level) {
      // Turn the music down around speech: the loudness within 0.3 s either side decides.
      const box = pad * 2 || 1;
      let sum = 0;
      for (let i = 0; i < box; i++) sum += level[i];
      for (let i = 0; i < frames; i++) {
        const loud = clamp((sum / box - 0.004) / 0.03, 0, 1), g = 1 - duck * loud;
        out[0][i] += bed[0][i] * g; out[1][i] += bed[1][i] * g;
        sum += (level[i + box] || 0) - level[i];
      }
    }
    return out;
  }

  /** Changes speed but not pitch: overlapping slices, each slid to where it fits the last one best. */
  function stretch(channels, rate, speed) {
    if (Math.abs(speed - 1) < 1e-3) return channels;
    const n = channels[0].length, size = Math.round(rate * 0.06), hop = size >> 1, seek = Math.round(rate * 0.012), outN = Math.max(1, Math.round(n / speed));
    const out = channels.map(() => new Float32Array(outN + size)), mono = channels.length === 1 ? channels[0] : channels[0].map((v, i) => v + channels[1][i]);
    const win = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
    let last = 0;
    for (let o = 0; o < outN; o += hop) {
      const want = Math.round(o * speed);
      let best = want;
      if (o) {
        // Where the previous slice would have carried on.
        const next = last + hop;
        let top = -Infinity;
        for (let s = Math.max(0, want - seek); s <= want + seek; s += 4) {
          let dot = 0, e = 1e-9;
          for (let i = 0; i < hop; i += 8) { const v = mono[s + i] || 0; dot += v * (mono[next + i] || 0); e += v * v; }
          const score = dot / Math.sqrt(e);
          if (score > top) { top = score; best = s; }
        }
      }
      last = best;
      channels.forEach((d, c) => { for (let i = 0; i < size; i++) out[c][o + i] += (d[best + i] || 0) * (o || i >= hop ? win[i] : 1); });
    }
    return out.map((d) => d.subarray(0, outN));
  }

  /** A 16-bit WAV file. */
  function wav(channels, rate) {
    const n = channels[0].length, c = channels.length, buf = new ArrayBuffer(44 + n * c * 2), v = new DataView(buf), s = (o, t) => [...t].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
    s(0, 'RIFF'); v.setUint32(4, 36 + n * c * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, c, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * c * 2, true); v.setUint16(32, c * 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * c * 2, true);
    let o = 44;
    for (let i = 0; i < n; i++) for (const d of channels) { const x = clamp(d[i], -1, 1); v.setInt16(o, x < 0 ? x * 32768 : x * 32767, true); o += 2; }
    return new Blob([buf], { type: 'audio/wav' });
  }

  globalThis.Sound = { wav, gainAt, read, mix, stretch };
})();
