/*
 * Sound processing for Audio Studio. Plain arrays in, plain arrays out: one Float32Array per channel.
 * The page loads this file for live effects, and a worker loads it for slow clean-up. Tested in dsp.test.js.
 */
(function () {
  'use strict';
  const db = (v) => 10 ** (v / 20), clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---------- Fourier transform (length a power of two) ----------
  const plans = new Map();
  function plan(n) {
    if (!plans.has(n)) {
      const rev = new Uint32Array(n), cos = new Float32Array(n / 2), sin = new Float32Array(n / 2), bits = Math.log2(n);
      for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
      for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
      plans.set(n, { rev, cos, sin });
    }
    return plans.get(n);
  }
  function fft(re, im, inverse = false) {
    const n = re.length, { rev, cos, sin } = plan(n), s = inverse ? 1 : -1;
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2, step = n / size;
      for (let i = 0; i < n; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
        const c = cos[k], w = s * sin[k], a = i + j, b = a + half, x = re[b] * c - im[b] * w, y = re[b] * w + im[b] * c;
        re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
  const hann = (n) => Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));

  /** Runs change(frame, power, gain) over overlapping spectra and puts the sound back together. */
  function spectral(d, change, { size = 2048, onProgress } = {}) {
    const hop = size / 4, win = hann(size), bins = size / 2 + 1, out = new Float32Array(d.length), re = new Float32Array(size), im = new Float32Array(size), power = new Float32Array(bins), gain = new Float32Array(bins), frames = Math.ceil((d.length + size) / hop);
    for (let f = 0; f < frames; f++) {
      const at = f * hop - size + hop;
      for (let i = 0; i < size; i++) { re[i] = (d[at + i] || 0) * win[i]; im[i] = 0; }
      fft(re, im);
      for (let k = 0; k < bins; k++) { power[k] = re[k] * re[k] + im[k] * im[k]; gain[k] = 1; }
      change(f, power, gain);
      for (let k = 0; k < bins; k++) { re[k] *= gain[k]; im[k] *= gain[k]; if (k && k < size / 2) { re[size - k] *= gain[k]; im[size - k] *= gain[k]; } }
      fft(re, im, true);
      for (let i = 0; i < size; i++) { const q = at + i; if (q >= 0 && q < out.length) out[q] += (re[i] * win[i]) / 1.5; }
      if (onProgress && f % 200 === 0) onProgress(f / frames);
    }
    return out;
  }

  /** The steady noise in each frequency band. Uses the given stretch, or the quietest tenth of the sound. */
  function noiseProfile(d, size = 2048) {
    const hop = size / 2, win = hann(size), bins = size / 2 + 1, list = [], re = new Float32Array(size), im = new Float32Array(size), jump = Math.max(1, Math.floor(d.length / hop / 3000));
    for (let at = 0; at + size <= d.length; at += hop * jump) {
      let e = 0;
      for (let i = 0; i < size; i++) { const v = d[at + i]; e += v * v; re[i] = v * win[i]; im[i] = 0; }
      if (e < 1e-9) continue; // Digital silence says nothing about the noise.
      fft(re, im);
      list.push({ e, p: Float32Array.from({ length: bins }, (_, k) => re[k] * re[k] + im[k] * im[k]) });
    }
    list.sort((a, b) => a.e - b.e);
    const use = list.slice(0, Math.max(1, Math.ceil(list.length * 0.1))), out = new Float32Array(bins);
    for (const { p } of use) for (let k = 0; k < bins; k++) out[k] += p[k] / use.length;
    return out;
  }
  function denoise(channels, rate, { amount = 0.8, profile = null, onProgress } = {}) {
    const floor = db(-6 - 30 * amount), over = 1.5 + 2.5 * amount;
    return channels.map((d, c) => {
      const noise = profile?.[c] || profile?.[0] || noiseProfile(d), last = new Float32Array(noise.length).fill(floor);
      return spectral(d, (_, p, g) => {
        for (let k = 0; k < g.length; k++) {
          // Judge a band together with its neighbours, or single bands flicker like water drops.
          const near = (p[k - 2] ?? p[k]) + (p[k - 1] ?? p[k]) + p[k] + (p[k + 1] ?? p[k]) + (p[k + 2] ?? p[k]), base = (noise[k - 1] ?? noise[k]) + noise[k] + (noise[k + 1] ?? noise[k]), snr = near / 5 / (base / 3 + 1e-12);
          const want = clamp(1 - over / Math.max(snr, 1e-6), 0, 1) ** 0.5, target = floor + (1 - floor) * want;
          g[k] = last[k] = target > last[k] ? 0.35 * last[k] + 0.65 * target : 0.75 * last[k] + 0.25 * target;
        }
      }, { onProgress: onProgress && ((v) => onProgress((c + v) / channels.length)) });
    });
  }
  /** Shortens the tail a room adds: what a band played 50 ms ago, faded as a room fades it, is taken off now. */
  function dereverb(channels, rate, { amount = 0.6, onProgress } = {}) {
    const back = Math.max(1, Math.round((0.05 * rate) / 512)), fade = Math.exp(-((back * 512) / rate) / 0.08), floor = db(-4 - 14 * amount);
    return channels.map((d, c) => {
      const past = Array.from({ length: back }, () => new Float32Array(1025)), even = new Float32Array(1025), last = new Float32Array(1025).fill(1);
      return spectral(d, (f, p, g) => {
        const old = past[f % back];
        for (let k = 0; k < g.length; k++) {
          even[k] = 0.5 * even[k] + 0.5 * p[k];
          const want = clamp(1 - (amount * fade * old[k]) / (even[k] + 1e-12), floor * floor, 1) ** 0.5;
          g[k] = last[k] = 0.4 * last[k] + 0.6 * want;
          old[k] = even[k];
        }
      }, { onProgress: onProgress && ((v) => onProgress((c + v) / channels.length)) });
    });
  }

  // ---------- Filters ----------
  /** One filter with memory, so sound can be sent through it in pieces. */
  function biquad(type, hz, rate, { q = 0.707, gain = 0 } = {}) {
    const w = (2 * Math.PI * clamp(hz, 5, rate * 0.49)) / rate, cs = Math.cos(w), al = Math.sin(w) / (2 * q), A = 10 ** (gain / 40), sq = 2 * Math.sqrt(A) * al;
    let b0, b1, b2, a0, a1, a2;
    if (type === 'low') [b0, b1, b2, a0, a1, a2] = [(1 - cs) / 2, 1 - cs, (1 - cs) / 2, 1 + al, -2 * cs, 1 - al];
    else if (type === 'high') [b0, b1, b2, a0, a1, a2] = [(1 + cs) / 2, -1 - cs, (1 + cs) / 2, 1 + al, -2 * cs, 1 - al];
    else if (type === 'notch') [b0, b1, b2, a0, a1, a2] = [1, -2 * cs, 1, 1 + al, -2 * cs, 1 - al];
    else if (type === 'peak') [b0, b1, b2, a0, a1, a2] = [1 + al * A, -2 * cs, 1 - al * A, 1 + al / A, -2 * cs, 1 - al / A];
    else if (type === 'lowshelf') [b0, b1, b2, a0, a1, a2] = [A * (A + 1 - (A - 1) * cs + sq), 2 * A * (A - 1 - (A + 1) * cs), A * (A + 1 - (A - 1) * cs - sq), A + 1 + (A - 1) * cs + sq, -2 * (A - 1 + (A + 1) * cs), A + 1 + (A - 1) * cs - sq];
    else [b0, b1, b2, a0, a1, a2] = [A * (A + 1 + (A - 1) * cs + sq), -2 * A * (A - 1 + (A + 1) * cs), A * (A + 1 + (A - 1) * cs - sq), A + 1 - (A - 1) * cs + sq, 2 * (A - 1 - (A + 1) * cs), A + 1 - (A - 1) * cs - sq];
    return filter(b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0);
  }
  function filter(b0, b1, b2, a1, a2) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return (d) => { for (let i = 0; i < d.length; i++) { const x = d[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = Math.abs(y) < 1e-20 ? 0 : y; d[i] = y1; } };
  }
  /** Mains hum: 50 or 60 Hz, whichever stands out, and its overtones. */
  function humOf(d, rate) {
    const size = 32768, re = new Float32Array(size), im = new Float32Array(size), win = hann(size), sum = new Float32Array(size / 2);
    const tries = Math.max(1, Math.min(12, Math.floor(d.length / size)));
    for (let t = 0; t < tries; t++) { const at = tries > 1 ? Math.floor(((d.length - size) * t) / (tries - 1)) : 0; for (let i = 0; i < size; i++) { re[i] = (d[at + i] || 0) * win[i]; im[i] = 0; } fft(re, im); for (let k = 0; k < size / 2; k++) sum[k] += re[k] * re[k] + im[k] * im[k]; }
    const at = (hz) => { const k = Math.round((hz * size) / rate); return Math.max(sum[k - 1], sum[k], sum[k + 1]); }, around = (hz) => { const k = Math.round((hz * size) / rate), w = Math.round((8 * size) / rate); let s = 0, n = 0; for (let i = k - w; i <= k + w; i++) if (Math.abs(i - k) > 3 && i > 0) { s += sum[i]; n++; } return s / n + 1e-12; };
    const score = (f) => [1, 2, 3, 4].reduce((a, n) => a + Math.log10(at(f * n) / around(f * n) + 1), 0), a = score(50), b = score(60);
    return Math.max(a, b) < 2 ? 0 : a > b ? 50 : 60;
  }
  function dehum(channels, rate, { hz = 0 } = {}) {
    const f = hz || humOf(channels[0], rate) || 50;
    return channels.map((d) => { const o = Float32Array.from(d); for (let n = 1; n <= 10 && f * n < rate / 2; n++) biquad('notch', f * n, rate, { q: 12 + n * 6 })(o); return o; });
  }
  /** Clicks and pops: samples that do not fit the curve around them are redrawn. */
  function declick(channels, rate, { amount = 0.5 } = {}) {
    const limit = 14 - 9 * amount, block = 1024;
    let fixed = 0;
    const out = channels.map((d) => {
      const o = Float32Array.from(d), jump = (i) => Math.abs((d[i - 2] || 0) - 4 * (d[i - 1] || 0) + 6 * d[i] - 4 * (d[i + 1] || 0) + (d[i + 2] || 0));
      for (let at = 0; at < d.length; at += block) {
        const end = Math.min(d.length, at + block), js = [];
        for (let i = at; i < end; i += 3) js.push(jump(i));
        js.sort((a, b) => a - b);
        const usual = js[Math.floor(js.length * 0.7)] + 2e-3;
        for (let i = at; i < end; i++) {
          if (jump(i) < usual * limit) continue;
          let a = i, b = i;
          for (let j = i, quiet = 0; j < Math.min(d.length, i + 160) && quiet < 12; j++) { if (jump(j) > usual * limit * 0.35) { b = j; quiet = 0; } else quiet++; }
          a = Math.max(2, a - 4); b = Math.min(d.length - 3, b + 4);
          const n = b - a, p0 = o[a], p1 = d[b], m0 = (o[a] - o[a - 2]) / 2, m1 = (d[Math.min(d.length - 1, b + 2)] - d[b]) / 2;
          for (let j = 1; j < n; j++) { const t = j / n, t2 = t * t, t3 = t2 * t; o[a + j] = clamp((2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * n * m0 + (3 * t2 - 2 * t3) * p1 + (t3 - t2) * n * m1, -1, 1); }
          fixed++;
          i = b + 1;
        }
      }
      return o;
    });
    out.fixed = fixed;
    return out;
  }

  // ---------- Loudness (ITU-R BS.1770) ----------
  /** The standard's two filters, worked out for any sample rate (its tables only cover 48 kHz). */
  function weighting(rate) {
    const K = Math.tan((Math.PI * 1681.974450955533) / rate), Q = 0.7071752369554196, vh = db(3.999843853973347), vb = vh ** 0.4996667741545416, a = 1 + K / Q + K * K;
    const k = Math.tan((Math.PI * 38.13547087602444) / rate), q = 0.5003270373238773, c = 1 + k / q + k * k;
    const shelf = filter((vh + (vb * K) / Q + K * K) / a, (2 * (K * K - vh)) / a, (vh - (vb * K) / Q + K * K) / a, (2 * (K * K - 1)) / a, (1 - K / Q + K * K) / a), cut = filter(1, -2, 1, (2 * (k * k - 1)) / c, (1 - k / q + k * k) / c);
    return (d) => { shelf(d); cut(d); };
  }
  /** Measures loudness piece by piece: push(channels) as sound arrives, then read integrated(). */
  function meter(rate) {
    const hop = Math.round(rate * 0.1), sums = [], filters = [];
    let fill = 0, sum = 0;
    const lufs = (v) => -0.691 + 10 * Math.log10(v + 1e-20), mean = (l) => l.reduce((a, v) => a + v, 0) / l.length;
    return {
      push(channels) {
        const k = channels.map((d, c) => { const o = Float32Array.from(d); (filters[c] ||= weighting(rate))(o); return o; });
        for (let i = 0; i < k[0].length; i++) { for (const d of k) sum += d[i] * d[i]; if (++fill === hop) { sums.push(sum / hop); sum = fill = 0; } }
      },
      integrated() {
        const p = [];
        for (let b = 0; b + 4 <= sums.length; b++) p.push((sums[b] + sums[b + 1] + sums[b + 2] + sums[b + 3]) / 4);
        if (!p.length && (sums.length || fill)) p.push(sums.length ? mean(sums) : sum / fill);
        const loud = p.filter((v) => lufs(v) > -70);
        if (!loud.length) return -Infinity;
        const gate = lufs(mean(loud)) - 10, kept = loud.filter((v) => lufs(v) > gate);
        return lufs(mean(kept.length ? kept : loud));
      },
    };
  }
  function loudness(channels, rate) { const m = meter(rate); m.push(channels); return m.integrated(); }
  /** Highest level between the samples too, found at four times the rate. */
  function truePeak(channels) {
    let top = 0;
    const taps = [1, 2, 3].map((f) => Float32Array.from({ length: 16 }, (_, i) => { const x = i - 7 - f / 4; return (Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / 8.5)); }));
    for (const d of channels) for (let i = 0; i < d.length; i++) {
      const v = Math.abs(d[i]);
      if (v > top) top = v;
      if (v > top * 0.6) for (const t of taps) { let s = 0; for (let j = 0; j < 16; j++) s += (d[i + j - 7] || 0) * t[j]; if (Math.abs(s) > top) top = Math.abs(s); }
    }
    return top;
  }
  /** Holds peaks under a ceiling by turning down just before them. */
  function limiter(rate, { ceiling = -1, release = 0.12 } = {}) {
    const top = db(ceiling), ahead = Math.round(rate * 0.004), back = Math.exp(-1 / (rate * release));
    let g = 1, held = null, reach = 0;
    const run = (channels) => {
      const n = channels[0].length;
      held ||= channels.map(() => new Float32Array(ahead));
      const line = channels.map((d, c) => { const l = new Float32Array(n + ahead); l.set(held[c]); l.set(d, ahead); held[c] = l.slice(n); return l; });
      const need = new Float32Array(n + ahead);
      for (let i = 0; i < n + ahead; i++) { let m = 0; for (const l of line) m = Math.max(m, Math.abs(l[i])); need[i] = m > top ? top / m : 1; }
      // The lowest gain needed within the look-ahead, reached in a straight line.
      const q = []; let head = 0;
      for (let i = 0; i < ahead; i++) { while (q.length > head && need[q.at(-1)] >= need[i]) q.pop(); q.push(i); }
      for (let i = 0; i < n; i++) {
        const j = i + ahead; while (q.length > head && need[q.at(-1)] >= need[j]) q.pop(); q.push(j);
        while (q[head] < i) head++;
        const want = need[q[head]];
        if (want < g) { if (want < reach || !reach) reach = want; g = Math.max(want, g - Math.max((1 - want) / ahead, (g - want) / Math.max(1, q[head] - i + 1))); } else { reach = 0; g = Math.min(want, 1 - (1 - g) * back); }
        for (let c = 0; c < channels.length; c++) channels[c][i] = clamp(line[c][i] * g, -top, top);
      }
      return channels;
    };
    run.delay = ahead;
    return run;
  }
  function compressor(rate, { threshold = -20, ratio = 3, attack = 0.005, release = 0.15, makeup = 0 } = {}) {
    const a = Math.exp(-1 / (rate * attack)), r = Math.exp(-1 / (rate * release)), mk = db(makeup), knee = 6;
    let env = 0;
    return (channels) => {
      for (let i = 0; i < channels[0].length; i++) {
        let v = 0; for (const d of channels) v = Math.max(v, Math.abs(d[i]));
        const over = 20 * Math.log10(v + 1e-9) - threshold, x = over < -knee / 2 ? 0 : over > knee / 2 ? over : (over + knee / 2) ** 2 / (2 * knee), want = x * (1 - 1 / ratio);
        env = want > env ? a * env + (1 - a) * want : r * env + (1 - r) * want;
        const g = 10 ** (-env / 20) * mk;
        for (const d of channels) d[i] *= g;
      }
    };
  }
  /** A room: eight echoing lines and four that spread them (Schroeder and Moorer's design). */
  function reverb(rate, { mix = 0.25, size = 0.6, damp = 0.4 } = {}) {
    const k = rate / 44100, lines = [0, 1].map((side) => ({ comb: [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map((n) => ({ b: new Float32Array(Math.round((n + side * 23) * k)), i: 0, s: 0 })), pass: [556, 441, 341, 225].map((n) => ({ b: new Float32Array(Math.round((n + side * 23) * k)), i: 0 })) })), back = 0.7 + 0.28 * size;
    return (channels) => {
      const n = channels[0].length;
      for (let i = 0; i < n; i++) {
        const input = (channels[0][i] + (channels[1] || channels[0])[i]) * 0.015;
        for (let c = 0; c < channels.length; c++) {
          let o = 0;
          for (const l of lines[c].comb) { const y = l.b[l.i]; l.s = y * (1 - damp) + l.s * damp; if (Math.abs(l.s) < 1e-15) l.s = 0; l.b[l.i] = input + l.s * back; if (++l.i >= l.b.length) l.i = 0; o += y; }
          for (const l of lines[c].pass) { const y = l.b[l.i], v = o + y * 0.5; l.b[l.i] = v; if (++l.i >= l.b.length) l.i = 0; o = y - v * 0.5; }
          channels[c][i] = channels[c][i] * (1 - mix * 0.5) + o * mix * 3;
        }
      }
    };
  }
  function echo(rate, { mix = 0.3, time = 0.35, feedback = 0.35 } = {}) {
    const lines = [0, 1].map(() => new Float32Array(Math.max(1, Math.round(time * rate))));
    let i = 0;
    return (channels) => { for (let s = 0; s < channels[0].length; s++) { channels.forEach((d, c) => { const l = lines[c], y = l[i]; l[i] = d[s] + y * feedback; d[s] += y * mix; }); if (++i >= lines[0].length) i = 0; } };
  }

  /**
   * The effects of a track or the whole mix, as one function that keeps its memory between pieces.
   * fx: { cut, low, mid, high (dB), comp (0..1), gate (dB), reverb (0..1), room (0..1), echo (0..1), echoTime (s) }
   */
  function chain(fx, rate) {
    const steps = [], each = (type, hz, o) => { const f = [biquad(type, hz, rate, o), biquad(type, hz, rate, o)]; steps.push((ch) => ch.forEach((d, c) => f[c](d))); };
    if (!fx) return () => {};
    if (fx.cut > 20) each('high', fx.cut);
    if (fx.low) each('lowshelf', 160, { gain: fx.low });
    if (fx.mid) each('peak', 1400, { gain: fx.mid, q: 0.8 });
    if (fx.high) each('highshelf', 5500, { gain: fx.high });
    if (fx.comp) steps.push(compressor(rate, { threshold: -12 - 18 * fx.comp, ratio: 1.5 + 4.5 * fx.comp, makeup: 9 * fx.comp }));
    if (fx.echo) steps.push(echo(rate, { mix: fx.echo, time: fx.echoTime || 0.35, feedback: 0.25 + 0.4 * fx.echo }));
    if (fx.reverb) steps.push(reverb(rate, { mix: fx.reverb, size: fx.room ?? 0.6 }));
    return (ch) => { for (const s of steps) s(ch); };
  }

  /** Quiet stretches longer than `least` seconds: [[from, to]], keeping `pad` seconds at each side. */
  function silences(channels, rate, { below = -42, least = 0.6, pad = 0.12 } = {}) {
    const hop = Math.round(rate * 0.02), n = Math.floor(channels[0].length / hop), top = db(below) ** 2, out = [];
    let from = -1;
    for (let b = 0; b <= n; b++) {
      let quiet = false;
      if (b < n) { let s = 0; for (const d of channels) for (let i = b * hop; i < (b + 1) * hop; i++) s += d[i] * d[i]; quiet = s / hop / channels.length < top; }
      if (quiet && from < 0) from = b;
      if (!quiet && from >= 0) { const a = (from * hop) / rate + (from ? pad : 0), e = (b * hop) / rate - (b < n ? pad : 0); if (((b - from) * hop) / rate >= least && e > a) out.push([a, e]); from = -1; }
    }
    return out;
  }
  /** What "Enhance voice" does: clear the rumble and noise, even out the level, add presence, set the loudness. */
  function enhance(channels, rate, { onProgress } = {}) {
    let ch = channels.map((d) => Float32Array.from(d));
    ch.forEach((d) => biquad('high', 75, rate)(d));
    ch = denoise(ch, rate, { amount: 0.6, onProgress });
    chain({ low: -1.5, mid: 1, high: 2.5, comp: 0.45 }, rate)(ch);
    // One channel is heard from both sides, which counts as 3 dB more.
    return toLoudness(ch, rate, { target: ch.length === 1 ? -19 : -16 });
  }
  function toLoudness(channels, rate, { target = -14, ceiling = -1 } = {}) {
    let ch = channels.map((d) => Float32Array.from(d));
    for (let pass = 0; pass < 2; pass++) {
      const now = loudness(ch, rate);
      if (!Number.isFinite(now)) return ch;
      const g = db(clamp(target - now, -60, 40)), n = ch[0].length, lim = limiter(rate, { ceiling: ceiling - 0.4 });
      ch = ch.map((d) => { const o = new Float32Array(n + lim.delay); for (let i = 0; i < n; i++) o[i] = d[i] * g; return o; });
      lim(ch);
      ch = ch.map((d) => d.slice(lim.delay));
    }
    return ch;
  }
  /** Colours for a spectrogram: power in dB for each column and band. */
  function spectrum(d, at, size = 1024) {
    const re = new Float32Array(size), im = new Float32Array(size), win = hann(size), out = new Float32Array(size / 2);
    for (let i = 0; i < size; i++) re[i] = (d[Math.round(at) + i - size / 2] || 0) * win[i];
    fft(re, im);
    for (let k = 0; k < size / 2; k++) out[k] = 10 * Math.log10((re[k] * re[k] + im[k] * im[k]) / (size * size / 16) + 1e-12);
    return out;
  }

  const DSP = { fft, noiseProfile, denoise, dereverb, biquad, humOf, dehum, declick, meter, loudness, truePeak, limiter, compressor, reverb, echo, chain, silences, enhance, toLoudness, spectrum };
  globalThis.DSP = DSP;

  // As a worker: { id, job, channels, rate, options } in, { id, channels } or { id, value } out.
  if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) {
    onmessage = ({ data: { id, job, channels, rate, options } }) => {
      try {
        const out = DSP[job](channels, rate, { ...options, onProgress: (progress) => postMessage({ id, progress }) });
        if (Array.isArray(out) && out[0] instanceof Float32Array) postMessage({ id, channels: [...out], fixed: out.fixed }, [...new Set(out.map((d) => d.buffer))]);
        else postMessage({ id, value: out });
      } catch (err) { postMessage({ id, error: err.message }); }
    };
  }
})();
