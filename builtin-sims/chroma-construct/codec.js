/*
 * Chroma Construct codec: exact (lossless) layered encoding.
 *
 * Layer 1 reads the data as points on a grid. For every point it looks at neighbours that are
 * already known (left, up, up-left, up-right for pixels; the bytes just before for files) and
 * turns them into a guide colour:
 *   R = closeness   (how alike the nearest neighbours are)
 *   G = distance    (how much the neighbourhood changes)
 *   B = direction   (which way it changes)
 * For pixels, eight predictors each guess the value and are weighted by how well they did on the
 * neighbours (green first; red and blue as their difference from green), plus a learned bias.
 * The guide colour picks a set of learned weights that blend context models into a probability for
 * each next bit: its "superposition". A second mixer and two adaptive probability maps refine it, the
 * real bit "collapses" it, and a binary arithmetic coder stores it at a cost of -log2 p bits.
 *
 * Layer n+1 runs the byte model over layer n's output. Every step is integer-only, so a construct
 * made in one browser decodes identically in any other.
 *
 * Loaded as a classic script (window.ChromaCodec) and, in tests, through node:vm.
 */
(function (root) {
  'use strict';

  // ---------- logistic helpers (integer tables, deterministic) ----------
  const SQ_T = [1, 2, 3, 6, 10, 16, 27, 45, 73, 120, 194, 310, 488, 747, 1101, 1546, 2047, 2549, 2994, 3348,
    3607, 3785, 3901, 3975, 4022, 4050, 4068, 4079, 4085, 4089, 4092, 4093, 4094];
  function squash(d) {
    if (d > 2047) return 4095;
    if (d < -2047) return 1;
    const w = d & 127;
    const i = (d >> 7) + 16;
    return (SQ_T[i] * (128 - w) + SQ_T[i + 1] * w + 64) >> 7;
  }
  const STRETCH = new Int16Array(4096);
  {
    let pi = 0;
    for (let x = -2047; x <= 2047; x++) {
      const v = squash(x);
      for (let i = pi; i <= v; i++) STRETCH[i] = x;
      pi = v + 1;
    }
    for (let i = pi; i < 4096; i++) STRETCH[i] = 2047;
  }
  /** Bits it costs to code an outcome predicted with probability p/4096 (display only). */
  const COST = new Float64Array(4097);
  for (let p = 1; p <= 4096; p++) COST[p] = -Math.log2(p / 4096);
  COST[0] = 12;

  // ---------- growable byte buffer ----------
  class ByteBuf {
    constructor(cap = 1 << 16) { this.a = new Uint8Array(cap); this.n = 0; }
    push(b) {
      if (this.n === this.a.length) { const t = new Uint8Array(this.a.length * 2); t.set(this.a); this.a = t; }
      this.a[this.n++] = b;
    }
    bytes() { return this.a.slice(0, this.n); }
  }

  // ---------- binary arithmetic coder (32-bit, carry-less) ----------
  class Encoder {
    constructor() { this.x1 = 0; this.x2 = 0xffffffff; this.out = new ByteBuf(); }
    encode(bit, p) { // p = P(bit = 1) in 1..4095 (12-bit)
      const r = this.x2 - this.x1;
      const xmid = this.x1 + (r >>> 12) * p + (((r & 0xfff) * p) >>> 12);
      if (bit) this.x2 = xmid; else this.x1 = xmid + 1;
      while (((this.x1 ^ this.x2) & 0xff000000) === 0) {
        this.out.push(this.x2 >>> 24);
        this.x1 = (this.x1 << 8) >>> 0;
        this.x2 = ((this.x2 << 8) | 255) >>> 0;
      }
    }
    finish() {
      const x = this.x1;
      this.out.push(x >>> 24); this.out.push((x >>> 16) & 255); this.out.push((x >>> 8) & 255); this.out.push(x & 255);
      return this.out.bytes();
    }
  }
  class Decoder {
    constructor(buf) {
      this.buf = buf; this.pos = 0; this.x1 = 0; this.x2 = 0xffffffff; this.x = 0;
      for (let i = 0; i < 4; i++) this.x = ((this.x << 8) | this.next()) >>> 0;
    }
    next() { return this.pos < this.buf.length ? this.buf[this.pos++] : 0; }
    decode(p) {
      const r = this.x2 - this.x1;
      const xmid = this.x1 + (r >>> 12) * p + (((r & 0xfff) * p) >>> 12);
      let bit;
      if (this.x <= xmid) { bit = 1; this.x2 = xmid; } else { bit = 0; this.x1 = xmid + 1; }
      while (((this.x1 ^ this.x2) & 0xff000000) === 0) {
        this.x1 = (this.x1 << 8) >>> 0;
        this.x2 = ((this.x2 << 8) | 255) >>> 0;
        this.x = ((this.x << 8) | this.next()) >>> 0;
      }
      return bit;
    }
  }

  // ---------- context-mixing engine ----------
  const TB = 22;
  const TS = 1 << TB;
  const RT = new Int32Array(256);
  for (let n = 0; n < 256; n++) RT[n] = Math.floor(65536 / (n + 1.6));
  const WMAX = 1 << 22;

  /**
   * Adaptive probability map: learns how far to trust a probability in a given context
   * ("a second opinion on the superposition"). Integer-only, after lpaq.
   */
  class APM {
    constructor(n) {
      this.t = new Uint16Array(n * 33);
      for (let i = 0; i < n; i++) for (let j = 0; j < 33; j++) this.t[i * 33 + j] = squash((j - 16) * 128) * 16;
      this.i = 0;
    }
    p(pr, cx) {
      const s = STRETCH[pr] + 2048, lo = s >> 7, w = s & 127, i = cx * 33 + lo;
      this.i = i + (w >> 6);
      return (this.t[i] * (128 - w) + this.t[i + 1] * w) >> 11;
    }
    update(bit) {
      const g = (bit << 16) + (bit << 7) - bit - bit;
      this.t[this.i] += (g - this.t[this.i]) >> 7;
    }
  }

  /**
   * nIn context inputs, blended by two mixers (weight sets picked by two different contexts and the
   * bit position), averaged, then refined by two APMs. Probability tables are one shared hashed table;
   * every input salts its own hash.
   */
  class Engine {
    constructor(nIn, nMixA, nMixB, nApmA, nApmB, limit) {
      this.n = nIn;
      this.limit = limit;
      this.P = new Uint16Array(TS).fill(32768);
      this.N = new Uint8Array(TS);
      this.WA = new Int32Array(nMixA * 8 * (nIn + 1)).fill(Math.floor(65536 * 0.3));
      this.WB = new Int32Array(nMixB * 256 * (nIn + 1)).fill(Math.floor(65536 * 0.3));
      this.A1 = new APM(nApmA * 256);
      this.A2 = new APM(nApmB * 256);
      this.h = new Int32Array(nIn);
      this.ix = new Int32Array(nIn);
      this.st = new Int32Array(nIn + 1);
      this.st[nIn] = 256;
      this.cost = 0;
    }
    /** Set input i's context for the next symbol. */
    ctx(i, v) { this.h[i] = Math.imul((v ^ Math.imul(i + 1, 0x632be5ab)) | 0, 0x9e3779b1) ^ Math.imul(i + 7, 0x3c6ef372); }
    /**
     * Code one byte, MSB first. enc: true to encode `value`, false to decode it from `coder`.
     * mA, mB: mixer contexts. aA, aB: APM contexts. rec/recOff (optional): keep the 8 final P(1) for the inspector.
     */
    code(coder, enc, value, mA, mB, aA, aB, rec, recOff) {
      const n = this.n, P = this.P, N = this.N, WA = this.WA, WB = this.WB, h = this.h, ix = this.ix, st = this.st, n1 = n + 1;
      const lim = this.limit, A1 = this.A1, A2 = this.A2;
      let c0 = 1, cost = 0;
      for (let b = 7; b >= 0; b--) {
        const bp = 7 - b, oa = ((mA << 3) | bp) * n1, ob = ((mB << 8) | c0) * n1;
        const hc = Math.imul(c0, 0x5bd1e995);
        let da = 0, db = 0;
        for (let i = 0; i < n; i++) {
          const k = Math.imul(h[i] ^ hc, 0x85ebca6b) >>> (32 - TB);
          ix[i] = k;
          const s = STRETCH[P[k] >>> 4];
          st[i] = s;
          da += s * WA[oa + i];
          db += s * WB[ob + i];
        }
        da += 256 * WA[oa + n];
        db += 256 * WB[ob + n];
        let pa = Math.floor(da / 65536), pb = Math.floor(db / 65536);
        if (pa > 2047) pa = 2047; else if (pa < -2047) pa = -2047;
        if (pb > 2047) pb = 2047; else if (pb < -2047) pb = -2047;
        const sa = squash(pa), sb = squash(pb);
        let p0 = squash((pa + pb) >> 1);
        if (p0 < 1) p0 = 1; else if (p0 > 4095) p0 = 4095;
        const q1 = A1.p(p0, (aA << 8) | c0), q2 = A2.p(p0, (aB << 8) | c0);
        let pr = (2 * p0 + 3 * q1 + 3 * q2 + 4) >> 3;
        if (pr < 1) pr = 1; else if (pr > 4095) pr = 4095;
        let bit;
        if (enc) { bit = (value >> b) & 1; coder.encode(bit, pr); } else bit = coder.decode(pr);
        cost += COST[bit ? pr : 4096 - pr];
        if (rec) rec[recOff + bp] = pr;
        const ea = ((bit << 12) - sa) * 10, eb = ((bit << 12) - sb) * 10;
        for (let i = 0; i < n1; i++) {
          const s = st[i];
          let w = WA[oa + i] + Math.floor((s * ea) / 16384);
          if (w > WMAX) w = WMAX; else if (w < -WMAX) w = -WMAX;
          WA[oa + i] = w;
          w = WB[ob + i] + Math.floor((s * eb) / 16384);
          if (w > WMAX) w = WMAX; else if (w < -WMAX) w = -WMAX;
          WB[ob + i] = w;
        }
        A1.update(bit);
        A2.update(bit);
        const tgt = bit ? 65535 : 0;
        for (let i = 0; i < n; i++) {
          const k = ix[i], c = N[k], p = P[k];
          P[k] = p + (((tgt - p) * RT[c] / 65536) | 0);
          if (c < lim) N[k] = c + 1;
        }
        c0 = (c0 << 1) | bit;
      }
      this.cost = cost;
      return c0 & 255;
    }
  }

  // ---------- helpers ----------
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const pause = () => new Promise((r) => setTimeout(r, 0));
  function q8(v) { return v === 0 ? 0 : v <= 2 ? 1 : v <= 5 ? 2 : v <= 10 ? 3 : v <= 20 ? 4 : v <= 40 ? 5 : v <= 80 ? 6 : 7; }
  function zq(z) { return z < 12 ? z : z < 20 ? 12 : z < 40 ? 13 : z < 90 ? 14 : 15; }
  /** Signed log-ish bucket of a prediction difference, 0..30 (15 = zero). */
  function qd(d) {
    const a = d < 0 ? -d : d;
    const m = a < 5 ? a : a < 7 ? 5 : a < 9 ? 6 : a < 13 ? 7 : a < 17 ? 8 : a < 25 ? 9 : a < 33 ? 10 : a < 49 ? 11 : a < 65 ? 12 : a < 97 ? 13 : a < 129 ? 14 : 15;
    return d < 0 ? 15 - m : 15 + m;
  }
  const zig = (s) => (s >= 0 ? 2 * s : -2 * s - 1);
  const unzig = (z) => (z & 1 ? -((z + 1) >> 1) : z >> 1);
  const clamp8 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
  function med(w, n, nw) {
    const mx = w > n ? w : n, mn = w > n ? n : w;
    if (nw >= mx) return mn;
    if (nw <= mn) return mx;
    return w + n - nw;
  }
  /** CALIC's gradient-adjusted prediction: leans toward the smoother direction. */
  function gap(a, b, c, d, e, f, g) {
    const dh = Math.abs(a - e) + Math.abs(b - c) + Math.abs(b - d);
    const dv = Math.abs(a - c) + Math.abs(b - f) + Math.abs(d - g);
    if (dv - dh > 80) return a;
    if (dh - dv > 80) return b;
    let t = (2 * (a + b) + d - c) / 4;
    if (dv - dh > 32) t = (t + a) / 2;
    else if (dv - dh > 8) t = (3 * t + a) / 4;
    else if (dh - dv > 32) t = (t + b) / 2;
    else if (dh - dv > 8) t = (3 * t + b) / 4;
    return Math.round(t);
  }
  function aqOf(a, b, c, d, e, f) { return q8((Math.abs(a - c) + Math.abs(b - c) + Math.abs(b - d) + Math.abs(a - e) + Math.abs(b - f)) >> 2); }
  /** Grid width used to lay a byte stream out as a square-ish world. */
  const gridWidth = (n) => Math.max(1, Math.ceil(Math.sqrt(n)));

  /** Guide colour of a pixel from its luma neighbours: [R closeness, G distance, B direction]. */
  function pixelGuide(lw, ln, lnw, lne) {
    const gh = Math.abs(ln - lnw) + Math.abs(lne - ln); // change along the row above (horizontal)
    const gv = 2 * Math.abs(lw - lnw);                   // change down the column to the left (vertical)
    const R = 255 - Math.min(255, 4 * Math.abs(lw - ln));
    const G = Math.min(255, 2 * (gh + gv));
    const B = gh + gv === 0 ? 128 : Math.round((255 * gh) / (gh + gv));
    return [R, G, B];
  }
  const guideBucket = (R, G, B) => ((R >> 6) << 6) | (q8(G >> 1) << 3) | (B >> 5);

  // ---------- byte model (layer 1 for files, and every layer after the first) ----------
  const BYTE_INPUTS = 9;
  const MATCH_BITS = 20, MATCH_MIN = 5;
  const isWordByte = (c) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c >= 128;

  async function runBytes(enc, src, n, opt = {}) {
    const eng = new Engine(BYTE_INPUTS, 48, 16, 1, 256, 60);
    const coder = enc ? new Encoder() : new Decoder(src);
    const out = enc ? null : new Uint8Array(n);
    const cost = opt.record ? new Float32Array(n) : null;
    const guide = opt.record ? new Uint8Array(n * 3) : null;
    const gw = gridWidth(n), step = opt.sampleStep || 0;
    const samples = step ? new Map() : null;
    // Match model: where did the last MATCH_MIN bytes appear before? Predict the byte that followed.
    const hist = enc ? src : out;
    const mtab = new Int32Array(1 << MATCH_BITS);
    let mptr = 0, mlen = 0;
    let c1 = 0, c2 = 0, c3 = 0, c4 = 0, c5 = 0, c6 = 0, wh = 0, last = now();
    for (let i = 0; i < n; i++) {
      const expect = mlen > 0 ? hist[mptr] : -1;
      const gd = c1 - c2, ad = gd < 0 ? -gd : gd;
      const sign = gd > 0 ? 2 : gd < 0 ? 0 : 1;
      const gb = sign * 8 + q8(ad);
      eng.ctx(0, 0);
      eng.ctx(1, c1);
      eng.ctx(2, c1 | (c2 << 8));
      eng.ctx(3, c1 | (c2 << 8) | (c3 << 16));
      eng.ctx(4, c1 | (c2 << 8) | (c3 << 16) | (c4 << 24));
      eng.ctx(5, gb | ((c1 >> 4) << 5) | ((c2 >> 5) << 9));
      eng.ctx(6, wh);
      eng.ctx(7, expect < 0 ? 0 : (expect + 1) | (Math.min(15, mlen) << 9));
      eng.ctx(8, Math.imul(c1 | (c2 << 8) | (c3 << 16) | (c4 << 24), 0x2f0b3c4d) ^ (c5 | (c6 << 8)));
      let rec = null;
      if (samples && (i % gw) % step === 0 && Math.floor(i / gw) % step === 0) {
        rec = { probs: new Uint16Array(8), prev: [c1, c2], pred: null };
        samples.set(i, rec);
      }
      const v = eng.code(coder, enc, enc ? src[i] : 0, gb * 2 + (expect < 0 ? 0 : 1), Math.min(15, mlen), 0, c1, rec && rec.probs, 0);
      if (rec) rec.value = [v];
      if (cost) {
        cost[i] = eng.cost;
        const same = (c1 === c2) + (c1 === c3) + (c1 === c4);
        guide[i * 3] = Math.min(255, same * 85);
        guide[i * 3 + 1] = Math.min(255, ad * 2);
        guide[i * 3 + 2] = sign * 127;
      }
      if (!enc) out[i] = v;
      if (mlen > 0 && v === expect) { mlen++; mptr++; } else mlen = 0;
      if (i >= MATCH_MIN - 1) {
        let hh = 0;
        for (let j = i - MATCH_MIN + 1; j <= i; j++) hh = Math.imul(hh ^ hist[j], 0x2f0b3c4d) + 1;
        const slot = hh >>> (32 - MATCH_BITS);
        if (mlen === 0 && mtab[slot] > 0) { mptr = mtab[slot]; mlen = 1; }
        mtab[slot] = i + 1;
      }
      c6 = c5; c5 = c4; c4 = c3; c3 = c2; c2 = c1; c1 = v;
      wh = isWordByte(v) ? Math.imul(wh ^ (v | 32), 0x01000193) + 1 : 0;
      if ((i & 2047) === 2047 && now() - last > 30) {
        if (opt.onProgress) opt.onProgress(i / n);
        await pause();
        last = now();
      }
    }
    if (opt.onProgress) opt.onProgress(1);
    return { bytes: enc ? coder.finish() : out, cost, guide, samples, gridW: gw };
  }

  // ---------- pixel model (layer 1 for images) ----------
  const PIX_INPUTS = 11;

  /**
   * rgba: Uint8Array of w*h*4 (as from canvas). C: 3 (RGB) or 4 (RGBA) channels coded.
   * Green is coded first; red and blue are then predicted as "green + how they differ from green nearby".
   * Decoding fills and returns a new RGBA buffer (alpha 255 when C is 3).
   */
  async function runPixels(enc, src, w, h, C, opt = {}) {
    const eng = new Engine(PIX_INPUTS, 256 * 4, 4 * 8, 4, 8 * 16 * 4, 255);
    const coder = enc ? new Encoder() : new Decoder(src);
    const px = enc ? src : new Uint8Array(w * h * 4);
    if (!enc && C === 3) for (let i = 3; i < px.length; i += 4) px[i] = 255;
    const Z = new Uint8Array(w * h * 4); // zigzag residuals
    const npx = w * h, W4 = w * 4;
    const cost = opt.record ? new Float32Array(npx) : null;
    const guide = opt.record ? new Uint8Array(npx * 3) : null;
    const step = opt.sampleStep || 0;
    const samples = step ? new Map() : null;
    const order = C === 4 ? [1, 0, 2, 3] : [1, 0, 2];
    // neighbour offsets (bytes) for W, N, NW, NE, WW, NN, NNE, filled per pixel with causal fallbacks
    const off = new Int32Array(7);
    const nv = new Int32Array(7), gv = new Int32Array(7);
    // Blended prediction: every predictor's recent miss at W, N, NW, NE decides how much it is trusted here.
    const NP = 8, preds = new Int32Array(NP);
    const ERR = new Uint8Array(2 * w * 4 * NP); // two rows of per-pixel, per-channel, per-predictor misses
    // Bias correction: each (guide, activity, channel) context learns its average miss.
    const BS = new Int32Array(256 * 8 * 4), BN = new Int32Array(256 * 8 * 4);
    let last = now();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x, o = p * 4;
        const oW = x > 0 ? o - 4 : y > 0 ? o - W4 : -1;
        const oN = y > 0 ? o - W4 : oW;
        const oNW = x > 0 && y > 0 ? o - W4 - 4 : y > 0 ? oN : oW;
        const oNE = y > 0 && x < w - 1 ? o - W4 + 4 : oN;
        const oWW = x > 1 ? o - 8 : oW;
        const oNN = y > 1 ? o - 2 * W4 : oN;
        const oNNE = y > 1 && x < w - 1 ? o - 2 * W4 + 4 : oNE;
        off[0] = oW; off[1] = oN; off[2] = oNW; off[3] = oNE; off[4] = oWW; off[5] = oNN; off[6] = oNNE;
        const lum = (q) => (q < 0 ? 0 : (px[q] + 2 * px[q + 1] + px[q + 2]) >> 2);
        const [R, G, B] = pixelGuide(lum(oW), lum(oN), lum(oNW), lum(oNE));
        const gb = guideBucket(R, G, B);
        let rec = null, pixCost = 0;
        if (samples && x % step === 0 && y % step === 0) {
          rec = { probs: new Uint16Array(C * 8), pred: [], value: [], guide: [R, G, B], nb: [] };
          samples.set(p, rec);
        }
        let zFirst = 0, zPrev = 0;
        for (let k = 0; k < C; k++) {
          const c = order[k];
          const diff = k > 0 && c !== 3; // red/blue: predict the difference from green
          const gcur = px[o + 1];
          for (let j = 0; j < 7; j++) {
            const q = off[j];
            const v = q < 0 ? 0 : px[q + c];
            gv[j] = v;
            nv[j] = diff ? (q < 0 ? 0 : v - px[q + 1]) : v;
          }
          const a = nv[0], b = nv[1], cc = nv[2], d = nv[3], e = nv[4], f = nv[5], g = nv[6];
          const base = diff ? gcur : 0;
          const pGap = clamp8(base + gap(a, b, cc, d, e, f, g));
          const pMed = clamp8(base + med(a, b, cc));
          const pGrad = clamp8(base + a + b - cc);
          const pAvg = clamp8(base + ((a + d) >> 1));
          const pN2 = clamp8(base + 2 * b - f);
          const pW2 = clamp8(base + 2 * a - e);
          preds[0] = pGap; preds[1] = pMed; preds[2] = pGrad; preds[3] = pAvg;
          preds[4] = pN2; preds[5] = pW2; preds[6] = clamp8(base + a); preds[7] = clamp8(base + b);
          const rc = (y & 1) * w, rp = ((y + 1) & 1) * w;
          const eW = x > 0 ? ((rc + x - 1) * 4 + c) * NP : -1;
          const eN = y > 0 ? ((rp + x) * 4 + c) * NP : -1;
          const eNW = x > 0 && y > 0 ? ((rp + x - 1) * 4 + c) * NP : -1;
          const eNE = x < w - 1 && y > 0 ? ((rp + x + 1) * 4 + c) * NP : -1;
          let num = 0, den = 0;
          for (let i = 0; i < NP; i++) {
            let sErr = 1;
            if (eW >= 0) sErr += 2 * ERR[eW + i];
            if (eN >= 0) sErr += 2 * ERR[eN + i];
            if (eNW >= 0) sErr += ERR[eNW + i];
            if (eNE >= 0) sErr += ERR[eNE + i];
            const wt = Math.floor(16777216 / (sErr * sErr));
            num += wt * preds[i]; den += wt;
          }
          const pBlend = Math.floor((num + (den >> 1)) / den);
          const bctx = ((gb << 3) | aqOf(a, b, cc, d, e, f)) << 2 | c;
          const bn = BN[bctx];
          const bias = bn > 0 ? Math.round(BS[bctx] / bn) : 0;
          const P = clamp8(pBlend + bias);
          const rawGap = diff ? clamp8(gap(gv[0], gv[1], gv[2], gv[3], gv[4], gv[5], gv[6])) : clamp8((gv[0] + gv[3] + 2 * gv[1]) >> 2);
          const act = Math.abs(a - cc) + Math.abs(b - cc) + Math.abs(b - d) + Math.abs(a - e) + Math.abs(b - f);
          const aq = q8(act >> 2);
          const zW = oW >= 0 ? Z[oW + c] : 0, zN = oN >= 0 ? Z[oN + c] : 0, zNW = oNW >= 0 ? Z[oNW + c] : 0;
          eng.ctx(0, (gb << 2) | c);
          eng.ctx(1, (((aq << 4) | (zq(zW) >> 1)) << 4 | (zq(zN) >> 1)) << 2 | c);
          eng.ctx(2, (qd(pMed - P) << 7 | qd(pGrad - P) << 2) | c);
          eng.ctx(3, (qd(gv[0] - P) << 7 | qd(gv[1] - P) << 2) | c);
          eng.ctx(4, (qd(gv[3] - P) << 7 | qd(pAvg - P) << 2) | c);
          eng.ctx(5, (qd(pN2 - P) << 7 | qd(pW2 - P) << 2) | c);
          eng.ctx(6, k === 0 ? (P >> 2) << 2 : (1 << 20) | (zq(zFirst) << 8) | (zq(zPrev) << 4) | c);
          eng.ctx(7, (((P >> 3) << 4) | aq) << 2 | c);
          eng.ctx(8, (zq(zW) << 12) | (zq(zN) << 8) | (zq(zNW) << 4) | c);
          eng.ctx(9, (zW << 18) | (zN << 10) | (k > 0 ? zq(zPrev) : 16) << 2 | c);
          eng.ctx(10, (qd(rawGap - P) << 12) | (gb << 2) | c);
          let z = 0;
          if (enc) z = zig((((px[o + c] - P + 128) & 255) - 128));
          z = eng.code(coder, enc, z, (gb << 2) | c, (aq << 2) | c, c, (((aq << 4) | zq(zW)) << 2) | c, rec && rec.probs, c * 8);
          Z[o + c] = z;
          if (!enc) px[o + c] = (P + unzig(z)) & 255;
          {
            const v = px[o + c], eo = ((rc + x) * 4 + c) * NP;
            for (let i = 0; i < NP; i++) { const m = v - preds[i]; ERR[eo + i] = m < 0 ? (m < -255 ? 255 : -m) : (m > 255 ? 255 : m); }
            BS[bctx] += v - pBlend; BN[bctx]++;
            if (BN[bctx] >= 255) { BS[bctx] = Math.trunc(BS[bctx] / 2); BN[bctx] = 127; }
          }
          pixCost += eng.cost;
          if (k === 0) zFirst = z;
          zPrev = z;
          if (rec) { rec.pred[c] = P; rec.value[c] = px[o + c]; rec.nb[c] = [gv[0], gv[1], gv[2], gv[3]]; }
        }
        if (cost) { cost[p] = pixCost; guide[p * 3] = R; guide[p * 3 + 1] = G; guide[p * 3 + 2] = B; }
      }
      if (now() - last > 30) {
        if (opt.onProgress) opt.onProgress((y + 1) / h);
        await pause();
        last = now();
      }
    }
    if (opt.onProgress) opt.onProgress(1);
    return { bytes: enc ? coder.finish() : px, cost, guide, samples, gridW: w };
  }

  // ---------- checksums ----------
  const CRC_T = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC_T[n] = c;
  }
  function crc32(u8, start = 0, end = u8.length, seed = 0) {
    let c = ~seed;
    for (let i = start; i < end; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8);
    return ~c >>> 0;
  }
  async function sha256(u8) {
    const d = new Uint8Array(await root.crypto.subtle.digest('SHA-256', u8));
    return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // ---------- construct container ----------
  const MAGIC = [0x43, 0x48, 0x52, 0x43]; // "CHRC"
  const VERSION = 1;
  const enc8 = new TextEncoder(), dec8 = new TextDecoder();

  /**
   * meta: { mode: 'bytes'|'image', name, mime, origLen, w, h, channels, sha (hex), layerLens: [symbols in per layer] }
   * payload: output of the last layer (or the raw data when there are no layers).
   */
  function packConstruct(meta, payload) {
    const name = enc8.encode(String(meta.name || 'file').slice(0, 200));
    const mime = enc8.encode(String(meta.mime || '').slice(0, 100));
    const L = meta.layerLens || [];
    const size = 4 + 1 + 1 + 1 + 2 + name.length + 1 + mime.length + 4 + 4 + 4 + 1 + 32 + L.length * 4 + 4 + 4 + payload.length;
    const b = new Uint8Array(size), dv = new DataView(b.buffer);
    let o = 0;
    b.set(MAGIC, o); o += 4;
    b[o++] = VERSION;
    b[o++] = meta.mode === 'image' ? 1 : 0;
    b[o++] = L.length;
    dv.setUint16(o, name.length); o += 2; b.set(name, o); o += name.length;
    b[o++] = mime.length; b.set(mime, o); o += mime.length;
    dv.setUint32(o, meta.origLen >>> 0); o += 4;
    dv.setUint32(o, (meta.w || 0) >>> 0); o += 4;
    dv.setUint32(o, (meta.h || 0) >>> 0); o += 4;
    b[o++] = meta.channels || 0;
    for (let i = 0; i < 32; i++) b[o++] = parseInt(String(meta.sha).slice(i * 2, i * 2 + 2), 16) || 0;
    for (const n of L) { dv.setUint32(o, n >>> 0); o += 4; }
    dv.setUint32(o, payload.length); o += 4;
    dv.setUint32(o, crc32(payload)); o += 4;
    b.set(payload, o);
    return b;
  }

  function unpackConstruct(b) {
    const fail = (m) => { throw new Error(m); };
    if (b.length < 60 || MAGIC.some((m, i) => b[i] !== m)) fail('This is not a Chroma construct.');
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let o = 4;
    const version = b[o++];
    if (version !== VERSION) fail(`Construct version ${version} is not supported.`);
    const mode = b[o++] === 1 ? 'image' : 'bytes';
    const nl = b[o++];
    const nlen = dv.getUint16(o); o += 2;
    const name = dec8.decode(b.subarray(o, o + nlen)); o += nlen;
    const mlen = b[o++];
    const mime = dec8.decode(b.subarray(o, o + mlen)); o += mlen;
    const origLen = dv.getUint32(o); o += 4;
    const w = dv.getUint32(o); o += 4;
    const h = dv.getUint32(o); o += 4;
    const channels = b[o++];
    const sha = Array.from(b.subarray(o, o + 32), (x) => x.toString(16).padStart(2, '0')).join(''); o += 32;
    const layerLens = [];
    for (let i = 0; i < nl; i++) { layerLens.push(dv.getUint32(o)); o += 4; }
    const plen = dv.getUint32(o); o += 4;
    const crc = dv.getUint32(o); o += 4;
    if (o + plen > b.length) fail('The construct is cut short: part of it is missing.');
    const payload = b.slice(o, o + plen);
    const crcOk = crc32(payload) === crc;
    return { mode, name, mime, origLen, w, h, channels, sha, layerLens, payload, crcOk };
  }

  // ---------- PNG (own encoder/decoder, so colours are never colour-managed or premultiplied) ----------
  const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
  function adler32(u8) {
    let a = 1, b = 0;
    for (let i = 0; i < u8.length; i++) { a = (a + u8[i]) % 65521; b = (b + a) % 65521; }
    return ((b << 16) | a) >>> 0;
  }
  function zlibStored(raw) {
    const blocks = Math.max(1, Math.ceil(raw.length / 65535));
    const out = new Uint8Array(2 + raw.length + blocks * 5 + 4);
    let o = 0;
    out[o++] = 0x78; out[o++] = 0x01;
    for (let i = 0; i < blocks; i++) {
      const s = i * 65535, len = Math.min(65535, raw.length - s);
      out[o++] = i === blocks - 1 ? 1 : 0;
      out[o++] = len & 255; out[o++] = len >> 8; out[o++] = ~len & 255; out[o++] = (~len >> 8) & 255;
      out.set(raw.subarray(s, s + len), o); o += len;
    }
    const a = adler32(raw);
    out[o++] = a >>> 24; out[o++] = (a >>> 16) & 255; out[o++] = (a >>> 8) & 255; out[o++] = a & 255;
    return out;
  }
  async function streamBytes(u8, stream) {
    const res = new Response(new Blob([u8]).stream().pipeThrough(stream));
    return new Uint8Array(await res.arrayBuffer());
  }
  async function zlibDeflate(raw) {
    if (typeof CompressionStream === 'undefined') return zlibStored(raw);
    return streamBytes(raw, new CompressionStream('deflate'));
  }
  async function zlibInflate(z) {
    if (typeof DecompressionStream !== 'undefined') return streamBytes(z, new DecompressionStream('deflate'));
    // Fallback: stored blocks only (what this page writes for constructs).
    const out = new ByteBuf(z.length);
    let o = 2, fin = 0;
    while (!fin) {
      const hdr = z[o++];
      fin = hdr & 1;
      if ((hdr >> 1) & 3) throw new Error('This browser cannot unpack compressed PNG data.');
      const len = z[o] | (z[o + 1] << 8); o += 4;
      for (let i = 0; i < len; i++) out.push(z[o + i]);
      o += len;
    }
    return out.bytes();
  }
  function chunk(type, data) {
    const b = new Uint8Array(12 + data.length), dv = new DataView(b.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i);
    b.set(data, 8);
    dv.setUint32(8 + data.length, crc32(b, 4, 8 + data.length));
    return b;
  }
  /** data: w*h*ch bytes (ch 3 = RGB, 4 = RGBA). compress: real deflate (else stored blocks). */
  async function pngEncode(data, w, h, ch, compress) {
    const row = w * ch;
    const raw = new Uint8Array((row + 1) * h);
    for (let y = 0; y < h; y++) raw.set(data.subarray(y * row, y * row + row), y * (row + 1) + 1);
    const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
    dv.setUint32(0, w); dv.setUint32(4, h);
    ihdr[8] = 8; ihdr[9] = ch === 4 ? 6 : 2;
    const idat = compress ? await zlibDeflate(raw) : zlibStored(raw);
    const parts = [new Uint8Array(PNG_SIG), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))];
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  const isPng = (b) => b.length > 8 && PNG_SIG.every((v, i) => b[i] === v);
  /** Decodes 8-bit RGB / RGBA PNGs, the kind this page writes. Returns { w, h, ch, data }. */
  async function pngDecode(b) {
    if (!isPng(b)) throw new Error('Not a PNG file.');
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let o = 8, w = 0, h = 0, ch = 0;
    const idat = [];
    while (o + 8 <= b.length) {
      const len = dv.getUint32(o);
      const type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
      const d = b.subarray(o + 8, o + 8 + len);
      if (type === 'IHDR') {
        w = dv.getUint32(o + 8); h = dv.getUint32(o + 12);
        if (d[10] !== 0 || d[11] !== 0 || d[12] !== 0) throw new Error('Interlaced PNGs are not constructs.');
        if (d[8] !== 8 || (d[9] !== 2 && d[9] !== 6)) throw new Error('This PNG is not an 8-bit RGB construct.');
        ch = d[9] === 6 ? 4 : 3;
      } else if (type === 'IDAT') idat.push(d);
      else if (type === 'IEND') break;
      o += 12 + len;
    }
    const z = new Uint8Array(idat.reduce((s, p) => s + p.length, 0));
    let zo = 0;
    for (const p of idat) { z.set(p, zo); zo += p.length; }
    const raw = await zlibInflate(z);
    const row = w * ch, data = new Uint8Array(row * h);
    for (let y = 0; y < h; y++) {
      const f = raw[y * (row + 1)], s = y * (row + 1) + 1, t = y * row;
      for (let x = 0; x < row; x++) {
        const a = x >= ch ? data[t + x - ch] : 0, up = y > 0 ? data[t - row + x] : 0;
        const c = x >= ch && y > 0 ? data[t - row + x - ch] : 0;
        let v = raw[s + x];
        if (f === 1) v += a;
        else if (f === 2) v += up;
        else if (f === 3) v += (a + up) >> 1;
        else if (f === 4) { const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
        data[t + x] = v & 255;
      }
    }
    return { w, h, ch, data };
  }

  /** The construct as a picture: its bytes become RGB pixels in a square-ish image. */
  async function constructToPng(container) {
    const pixels = Math.ceil(container.length / 3);
    const w = gridWidth(pixels), h = Math.ceil(pixels / w);
    const data = new Uint8Array(w * h * 3);
    data.set(container);
    return pngEncode(data, w, h, 3, false);
  }
  /** Accepts a construct PNG or a raw .chroma file and returns the container bytes. */
  async function readConstructFile(b) {
    if (!isPng(b)) return b;
    const img = await pngDecode(b);
    if (img.ch === 3) return img.data;
    const rgb = new Uint8Array(img.w * img.h * 3);
    for (let i = 0, j = 0; i < img.data.length; i += 4) { rgb[j++] = img.data[i]; rgb[j++] = img.data[i + 1]; rgb[j++] = img.data[i + 2]; }
    return rgb;
  }

  // ---------- full pipeline ----------
  /** Layer 1 for an image (pixels). Returns the run result with stats for the world view. */
  const encodeImageLayer = (rgba, w, h, C, opt) => runPixels(true, rgba, w, h, C, opt);
  const decodeImageLayer = (bytes, w, h, C, opt) => runPixels(false, bytes, w, h, C, opt);
  const encodeByteLayer = (u8, opt) => runBytes(true, u8, u8.length, opt);
  const decodeByteLayer = (bytes, n, opt) => runBytes(false, bytes, n, opt);

  /** Decode a whole construct back to its data: bytes (file) or RGBA pixels (image). */
  async function unfold(meta, onStep) {
    let data = meta.payload;
    const L = meta.layerLens;
    for (let i = L.length - 1; i >= 0; i--) {
      const layer = i + 1;
      const cb = (f) => onStep && onStep(layer, f);
      if (layer === 1 && meta.mode === 'image') {
        data = (await decodeImageLayer(data, meta.w, meta.h, meta.channels, { onProgress: cb })).bytes;
      } else {
        data = (await decodeByteLayer(data, L[i], { onProgress: cb })).bytes;
      }
    }
    return data;
  }

  /** The bytes the SHA-256 fingerprint covers: the file, or the coded pixel channels. */
  function hashInput(mode, data, C) {
    if (mode !== 'image' || C === 4) return data;
    const out = new Uint8Array((data.length / 4) * 3);
    for (let i = 0, j = 0; i < data.length; i += 4) { out[j++] = data[i]; out[j++] = data[i + 1]; out[j++] = data[i + 2]; }
    return out;
  }

  root.ChromaCodec = {
    encodeImageLayer, decodeImageLayer, encodeByteLayer, decodeByteLayer, unfold, hashInput,
    packConstruct, unpackConstruct, constructToPng, readConstructFile, pngEncode, pngDecode, isPng,
    sha256, crc32, zlibDeflate, gridWidth, pixelGuide, COST,
  };
})(typeof window !== 'undefined' ? window : globalThis);
