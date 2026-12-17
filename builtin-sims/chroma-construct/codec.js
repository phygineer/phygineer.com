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
  /** Growable byte output in fixed blocks, so big outputs are never copied while they grow. */
  class ByteBuf {
    constructor(block = 1 << 16) { this.block = block; this.full = []; this.a = new Uint8Array(block); this.n = 0; this.total = 0; }
    push(b) {
      if (this.n === this.a.length) {
        this.full.push(this.a); this.total += this.n;
        this.a = new Uint8Array(Math.min(1 << 22, this.a.length * 2)); this.n = 0;
      }
      this.a[this.n++] = b;
    }
    bytes() {
      const out = new Uint8Array(this.total + this.n);
      let o = 0;
      for (const f of this.full) { out.set(f, o); o += f.length; }
      out.set(this.a.subarray(0, this.n), o);
      this.full = []; this.a = new Uint8Array(0);
      return out;
    }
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
  /** Yield to the page, then stop if the job was cancelled (opt.signal: an AbortSignal). */
  async function yieldTo(opt) {
    await pause();
    if (opt && opt.signal && opt.signal.aborted) { const e = new Error('Cancelled.'); e.name = 'AbortError'; throw e; }
  }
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

  // ---------- function library ----------
  // Spans the decoder regenerates without coding each piece. A token is
  //   [group id] -> [function inside the group] -> [params] -> [length]
  // Each layer first declares which groups it uses at all ("pre" group mask); the next token's group is
  // predicted from the previous token's ("post"). Uncovered pieces fall back to the context-mixing model.
  const GROUP_NAMES = ['near copy', 'period', 'gradient', 'far copy', 'your rule'];
  class TokenCoder {
    constructor() { this.p = new Uint16Array(1 << 14).fill(2048); this.cost = 0; }
    bit(coder, enc, bit, ctx) {
      let p = this.p[ctx];
      if (p < 16) p = 16; else if (p > 4080) p = 4080;
      if (enc) coder.encode(bit, p); else bit = coder.decode(p);
      this.cost += COST[bit ? p : 4096 - p];
      this.p[ctx] += ((bit << 12) - this.p[ctx]) >> 4;
      return bit;
    }
    tree(coder, enc, v, nbits, base) {
      let node = 1;
      for (let i = nbits - 1; i >= 0; i--) node = node * 2 + this.bit(coder, enc, (v >> i) & 1, base + node);
      return node - (1 << nbits);
    }
    /** Elias-gamma style number >= 0 with adaptive bits. */
    num(coder, enc, v, base) {
      const x = v + 1;
      let n = 0;
      if (enc) while ((x >> (n + 1)) > 0 || (n < 30 && x >= 2 ** (n + 1))) n++;
      let k = 0;
      while (true) {
        const more = this.bit(coder, enc, enc ? (k < n ? 1 : 0) : 0, base + Math.min(k, 31));
        if (!more) break;
        k++;
      }
      let r = 1;
      for (let i = k - 1; i >= 0; i--) r = r * 2 + this.bit(coder, enc, enc ? Math.floor(x / 2 ** i) & 1 : 0, base + 32 + Math.min(k, 31) * 32 + Math.min(i, 31));
      return r - 1;
    }
  }
  const bitsFor = (n) => Math.max(1, Math.ceil(Math.log2(n)));
  const qSince = (s) => (s < 1 ? 0 : s < 4 ? 1 : s < 32 ? 2 : 3);
  // context bases inside TokenCoder.p
  const T_FLAG = 0, T_GROUP = 64, T_MEMBER = 128, T_LEN = 1024, T_FAR = 13000;

  /**
   * One generic span engine over "units" (a pixel of C channels, or one byte).
   * get(u, c): value of unit u channel c. funcs[g]: list of {t: 0 copy / 1 gradient, off}.
   */
  function makeSpans(funcs, minLen, C, n, get) {
    const st = { funcs, minLen, C, n, get, mask: 0, left: 0, t: 0, off: 0, lastG: 0, since: 0, tokens: 0, covered: 0, perGroup: [0, 0, 0, 0, 0], far: null, nRules: 0, runs: null, rule: 0, perRule: [] };
    return st;
  }
  function spanValue(st, u, c) {
    const v1 = st.get(u - st.off, c);
    return st.t === 0 ? v1 : (2 * v1 - st.get(u - 2 * st.off, c)) & 255;
  }
  function fnLen(st, u, t, off, src, cap) {
    if (u - off * (t ? 2 : 1) < 0) return 0;
    const C = st.C;
    let L = 0;
    while (L < cap) {
      const q = u + L;
      let ok = true;
      for (let c = 0; c < C; c++) {
        const a = src(q - off, c);
        const v = t === 0 ? a : (2 * a - src(q - 2 * off, c)) & 255;
        if (v !== src(q, c)) { ok = false; break; }
      }
      if (!ok) break;
      L++;
    }
    return L;
  }
  /** Encoder search: the longest span any enabled function regenerates at unit u. */
  function bestSpan(st, u, mask, src, farOff) {
    let best = null;
    const cap = Math.min(st.n - u, 1 << 24);
    for (let g = 0; g < 3; g++) {
      if (!(mask & (1 << g))) continue;
      const list = st.funcs[g];
      for (let m = 0; m < list.length; m++) {
        const f = list[m];
        if (f.off <= 0) continue;
        const L = fnLen(st, u, f.t, f.off, src, cap);
        if (L >= st.minLen[g] && (!best || L > best.len)) best = { g, m, t: f.t, off: f.off, len: L };
      }
    }
    if ((mask & 8) && farOff > 0 && st.farOk !== false) {
      const L = fnLen(st, u, 0, farOff, src, cap);
      if (L >= st.minLen[3] && (!best || L > best.len + 4)) best = { g: 3, m: 0, t: 0, off: farOff, len: L };
    }
    // written rules: run lengths of exact matches were measured up front
    if ((mask & 16) && st.runs) {
      for (let k = 0; k < st.runs.length; k++) {
        const L = Math.min(st.runs[k][u], cap);
        if (L >= st.minLen[4] && (!best || L > best.len)) best = { g: 4, m: k, t: 2, off: 0, len: L };
      }
    }
    return best;
  }
  /** Code (or read) a token decision at unit u. Returns true when a span starts. */
  function spanToken(st, tok, coder, enc, m, fctx) {
    const has = tok.bit(coder, enc, m ? 1 : 0, T_FLAG + (qSince(st.since) << 4 | fctx));
    st.since++;
    if (!has) return false;
    // group: skipped when the layer declared only one group
    const gbits = st.nRules ? 3 : 2;
    const groups = (st.nRules ? [0, 1, 2, 3, 4] : [0, 1, 2, 3]).filter((g) => st.mask & (1 << g));
    let gi = groups.length === 1 ? 0 : tok.tree(coder, enc, enc ? groups.indexOf(m.g) : 0, gbits, T_GROUP + st.lastG * (1 << gbits));
    const g = groups[Math.min(gi, groups.length - 1)];
    let t = 0, off;
    if (g === 4) {
      const n = st.nRules;
      const ri = n === 1 ? 0 : tok.tree(coder, enc, enc ? m.m : 0, bitsFor(n), T_MEMBER + 4 * 128);
      st.rule = Math.min(ri, n - 1); t = 2; off = 0;
      st.perRule[st.rule] = (st.perRule[st.rule] || 0);
    } else if (g === 3) off = tok.num(coder, enc, enc ? m.off - 1 : 0, T_FAR) + 1;
    else {
      const list = st.funcs[g];
      const mi = list.length === 1 ? 0 : tok.tree(coder, enc, enc ? m.m : 0, bitsFor(list.length), T_MEMBER + g * 128);
      const f = list[Math.min(mi, list.length - 1)];
      t = f.t; off = f.off;
    }
    const len = tok.num(coder, enc, enc ? m.len - st.minLen[g] : 0, T_LEN + g * 2000) + st.minLen[g];
    st.left = len; st.t = t; st.off = off; st.lastG = g; st.since = 0;
    st.tokens++; st.covered += len; st.perGroup[g] += len;
    if (g === 4) st.perRule[st.rule] += len;
    return true;
  }
  /** Encoder pre-scan: which groups would cover enough to be worth declaring. */
  function chooseMask(st, src, farOffAt) {
    const cover = [0, 0, 0, 0];
    for (let u = 0; u < st.n;) {
      const m = bestSpan(st, u, 15, src, farOffAt(u));
      if (m) { cover[m.g] += m.len; u += m.len; } else u++;
    }
    let mask = 0;
    for (let g = 0; g < 4; g++) if (cover[g] >= Math.max(64, st.n * 0.003)) mask |= 1 << g;
    return mask;
  }
  function codeMask(coder, enc, mask, nGroups = 4) {
    let r = 0;
    for (let g = 0; g < nGroups; g++) {
      const b = enc ? (mask >> g) & 1 : 0;
      let bit = b;
      if (enc) coder.encode(b, 2048); else bit = coder.decode(2048);
      r |= bit << g;
    }
    return r;
  }

  // ---------- byte model (layer 1 for files, and every layer after the first) ----------
  const BYTE_INPUTS = 9;
  const MATCH_BITS = 20, MATCH_MIN = 5;
  const isWordByte = (c) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c >= 128;

  async function runBytes(enc, src, n, opt = {}) {
    const eng = new Engine(BYTE_INPUTS, 48, 16, 1, 256, 60);
    const coder = enc ? new Encoder() : new Decoder(src);
    const out = enc ? null : new Uint8Array(n);
    const cost = opt.record ? new Float32Array(n) : null;
    const smap = opt.record ? new Int8Array(n).fill(-1) : null;
    const guide = opt.record ? new Uint8Array(n * 3) : null;
    const gw = gridWidth(n), step = opt.sampleStep || 0;
    const samples = step ? new Map() : null;
    // Match model: where did the last MATCH_MIN bytes appear before? Predict the byte that followed.
    const hist = enc ? src : out;
    const mtab = new Int32Array(1 << MATCH_BITS);
    let mptr = 0, mlen = 0;
    let c1 = 0, c2 = 0, c3 = 0, c4 = 0, c5 = 0, c6 = 0, wh = 0, last = now();
    // function library over bytes
    const BF = [[1, 2, 3, 4].map((o) => ({ t: 0, off: o })),
      Array.from({ length: 60 }, (_, k) => ({ t: 0, off: k + 5 })),
      [1, 2, 3, 4].map((o) => ({ t: 1, off: o })), []];
    // Size tier, derived from n (which the decoder knows): small files get a small group of short functions.
    if (n < 4096) { BF[1] = BF[1].slice(0, 4); BF[2] = []; BF[3] = []; } else if (n < 65536) BF[3] = [];
    const sp = makeSpans(BF, [32, 32, 16, 48], 1, n, (u, c) => hist[u]);
    sp.farOk = n >= 65536;
    const tok = new TokenCoder();
    const srcGet = enc ? (u) => src[u] : null;
    const FH = 1 << 20, ftab = enc ? new Int32Array(FH) : null;
    const fhash = (u) => (Math.imul(src[u] | (src[u + 1] << 8) | (src[u + 2] << 16) | (src[u + 3] << 24), 0x9e3779b1) ^ Math.imul(src[u + 4] | (src[u + 5] << 8), 0x85ebca6b)) >>> 12;
    const farAt = (u) => (u + 6 <= n ? u - (ftab[fhash(u)] - 1) : 0);
    const farIns = (u) => { if (u + 6 <= n) ftab[fhash(u)] = u + 1; };
    if (enc && n > 0 && !opt.noSpans) {
      const tmp = new Int32Array(FH), saved = ftab.slice();
      const farTmp = (u) => { if (u + 6 > n) return 0; const hh = fhash(u), q = tmp[hh] - 1; return q >= 0 ? u - q : 0; };
      // pre-scan with its own far table, inserting every position
      let u = 0;
      const cover = [0, 0, 0, 0];
      while (u < n) {
        const m = bestSpan(sp, u, 15, srcGet, farTmp(u));
        const L = m ? m.len : 1;
        for (let k = 0; k < L; k++) if (u + k + 6 <= n) tmp[fhash(u + k)] = u + k + 1;
        if (m) cover[m.g] += m.len;
        u += L;
      }
      ftab.set(saved);
      for (let g = 0; g < 4; g++) if (cover[g] >= Math.max(256, n * 0.003)) sp.mask |= 1 << g;
    }
    sp.mask = n > 0 ? codeMask(coder, enc, sp.mask) : 0;
    let litCost = 8; // running bits per literal byte, for the encoder's span decision
    for (let i = 0; i < n; i++) {
      let inSpan = false;
      if (sp.mask) {
        if (sp.left === 0) {
          let m = null;
          if (enc) {
            const fo = (sp.mask & 8) ? farAt(i) : 0;
            m = bestSpan(sp, i, sp.mask, srcGet, fo > 0 && fo <= i ? fo : 0);
            if (m && m.len * litCost < 1.5 * (12 + 2 * Math.log2(m.len))) m = null;
          }
          tok.cost = 0;
          spanToken(sp, tok, coder, enc, m, (mlen > 0 ? 1 : 0) << 1 | (c1 === c2 ? 1 : 0));
        }
        if (sp.left > 0) { inSpan = true; sp.left--; if (!enc) out[i] = spanValue(sp, i, 0); if (smap) smap[i] = sp.lastG; }
      }
      if (enc && (sp.mask & 8)) farIns(i);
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
      let v;
      if (inSpan) { v = hist[i]; eng.cost = 0; if (rec) rec.span = sp.lastG; } else v = eng.code(coder, enc, enc ? src[i] : 0, gb * 2 + (expect < 0 ? 0 : 1), Math.min(15, mlen), 0, c1, rec && rec.probs, 0);
      if (rec) rec.value = [v];
      if (!inSpan) litCost = 0.97 * litCost + 0.03 * eng.cost;
      if (cost) {
        cost[i] = eng.cost + (sp.since === 0 ? tok.cost : 0);
        const same = (c1 === c2) + (c1 === c3) + (c1 === c4);
        guide[i * 3] = Math.min(255, same * 85);
        guide[i * 3 + 1] = Math.min(255, ad * 2);
        guide[i * 3 + 2] = sign * 127;
      }
      if (!enc && !inSpan) out[i] = v;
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
        await yieldTo(opt);
        last = now();
      }
    }
    if (opt.onProgress) opt.onProgress(1);
    return { bytes: enc ? coder.finish() : out, cost, guide, samples, smap, gridW: gw, spans: { mask: sp.mask, tokens: sp.tokens, covered: sp.covered, perGroup: sp.perGroup } };
  }

  // ---------- pixel model (layer 1 for images) ----------
  const PIX_INPUTS = 13;

  /**
   * rgba: Uint8Array of w*h*4 (as from canvas). C: 3 (RGB) or 4 (RGBA) channels coded.
   * Green is coded first; red and blue are then predicted as "green + how they differ from green nearby".
   * Decoding fills and returns a new RGBA buffer (alpha 255 when C is 3).
   */
  async function runPixels(enc, src, w, h, C, opt = {}) {
    const coder = enc ? new Encoder() : new Decoder(src);
    // Mode: photos code each value's miss from the blended prediction; graphics (few exact colours)
    // code the exact colour code directly, with the neighbours' exact colours as context.
    // The layer declares its configuration up front ("pre group id"): graphic mode, colour-code hits.
    let graphic = enc && opt.mode ? opt.mode.graphic : 0;
    let useHits = enc && opt.mode ? opt.mode.hits : 0;
    if (w * h > 0) {
      if (enc) { coder.encode(graphic, 2048); coder.encode(useHits, 2048); }
      else { graphic = coder.decode(2048); useHits = coder.decode(2048); }
    }
    // Written rules (from the Rule Lab): a function group of their own, one more predictor each, and a context.
    const rules = opt.rules || [];
    const nR = rules.length;
    const nIn = (graphic ? PIX_INPUTS : PIX_INPUTS - 2) + (nR ? 1 : 0);
    const RI = nIn - 1;
    const eng = new Engine(nIn, 256 * 4, 4 * 8, 4, 8 * 16 * 4, 255);
    const px = enc ? src : new Uint8Array(w * h * 4);
    if (!enc && C === 3) for (let i = 3; i < px.length; i += 4) px[i] = 255;
    const Z = new Uint8Array(w * h * 4); // zigzag residuals
    const npx = w * h, W4 = w * 4;
    const cost = opt.record ? new Float32Array(npx) : null;
    const smap = opt.record ? new Int8Array(npx).fill(-1) : null;
    const guide = opt.record ? new Uint8Array(npx * 3) : null;
    const step = opt.sampleStep || 0;
    const samples = step ? new Map() : null;
    const order = C === 4 ? [1, 0, 2, 3] : [1, 0, 2];
    // neighbour offsets (bytes) for W, N, NW, NE, WW, NN, NNE, filled per pixel with causal fallbacks
    // function library over pixels (offsets in raster order: W=1, N=w, NW=w+1, NE=w-1 …)
    const PF = [[1, w, w + 1, w - 1, 2, 2 * w].map((o) => ({ t: 0, off: o })),
      Array.from({ length: 30 }, (_, k) => ({ t: 0, off: k + 3 })).concat([2 * w - 1, 2 * w + 1].map((o) => ({ t: 0, off: o }))),
      [1, w, w + 1, w - 1].map((o) => ({ t: 1, off: o })), [], []];
    if (npx < 4096) { PF[1] = PF[1].slice(0, 6); PF[2] = []; }
    const sp = makeSpans(PF, [24, 24, 24, 32, 4], C, npx, (u, c) => px[u * 4 + c]);
    sp.farOk = npx >= 4096;
    sp.nRules = nR;
    sp.perRule = new Array(nR).fill(0);
    const evs = rules.map((r) => root.ChromaRules.evaluator(r, px, w, h));
    const RV = new Int16Array(Math.max(1, nR) * 4); // the rules' values for the current pixel
    let RT = null; // encoder: every rule's value for every pixel, measured up front
    if (enc && nR) {
      RT = rules.map(() => new Int16Array(npx * 4));
      sp.runs = rules.map(() => new Int32Array(npx + 1));
      let t0 = now();
      for (let p = 0; p < npx; p++) {
        for (let k = 0; k < nR; k++) {
          let ok = 1;
          for (let c = 0; c < C; c++) { const v = evs[k].at(p, c); RT[k][p * 4 + c] = v; if (v !== src[p * 4 + c]) ok = 0; }
          sp.runs[k][p] = ok;
        }
        if ((p & 4095) === 0 && now() - t0 > 30) { await yieldTo(opt); t0 = now(); }
      }
      for (let k = 0; k < nR; k++) { const R = sp.runs[k]; for (let p = npx - 1; p >= 0; p--) if (R[p]) R[p] = R[p + 1] + 1; }
    }
    const tok = new TokenCoder();
    const srcGet = enc ? (u, c) => src[u * 4 + c] : null;
    const FH = 1 << 20;
    const fhash = (u) => {
      let hh = 0;
      for (let k = 0; k < 3; k++) { const o = (u + k) * 4; hh = Math.imul(hh ^ (src[o] | (src[o + 1] << 8) | (src[o + 2] << 16) | (src[o + 3] << 24)), 0x9e3779b1) + k; }
      return hh >>> 12;
    };
    let ftab = null;
    if (enc && npx > 0 && (nR || !(opt.mode && opt.mode.spans === 0))) {
      const tmp = new Int32Array(FH);
      const cover = [0, 0, 0, 0, 0];
      let u = 0;
      while (u < npx) {
        let fo = 0;
        if (u + 3 <= npx) { const q = tmp[fhash(u)] - 1; fo = q >= 0 ? u - q : 0; }
        const m = bestSpan(sp, u, nR ? 31 : 15, srcGet, fo);
        const L = m ? m.len : 1;
        for (let k = 0; k < L; k++) if (u + k + 3 <= npx) tmp[fhash(u + k)] = u + k + 1;
        if (m) cover[m.g] += m.len;
        u += L;
      }
      for (let g = 0; g < 4; g++) if (cover[g] >= Math.max(256, npx * 0.003)) sp.mask |= 1 << g;
      if (cover[4] >= 16) sp.mask |= 16;
      if (opt.mode && opt.mode.spans === 0) sp.mask &= 16;
      if (sp.mask & 8) ftab = new Int32Array(FH);
    }
    sp.mask = npx > 0 ? codeMask(coder, enc, sp.mask, nR ? 5 : 4) : 0;
    let litCost = 8; // running bits per literal pixel, for the encoder's span decision
    // Colour-code group: is this pixel exactly a colour we already know (a neighbour, or a recent colour)?
    const cc = new TokenCoder();
    const cache = new Int32Array(16).fill(-1);
    const cand = new Int32Array(24);
    let lastHit = 0;
    const off = new Int32Array(7);
    const nv = new Int32Array(7), gv = new Int32Array(7);
    // Blended prediction: every predictor's recent miss at W, N, NW, NE decides how much it is trusted here.
    const NP = 8 + nR, preds = new Int32Array(NP);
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
        if (nR) for (let k = 0; k < nR; k++) for (let c = 0; c < C; c++) RV[k * 4 + c] = enc ? RT[k][o + c] : evs[k].at(p, c);
        let inSpan = false, tokCost = 0;
        if (sp.mask) {
          if (sp.left === 0) {
            let m = null;
            if (enc) {
              let fo = 0;
              if (ftab && p + 3 <= npx) { const q = ftab[fhash(p)] - 1; fo = q >= 0 ? p - q : 0; }
              m = bestSpan(sp, p, sp.mask, srcGet, fo);
              if (m && m.len * litCost < 1.5 * (14 + 2 * Math.log2(m.len))) m = null;
            }
            tok.cost = 0;
            spanToken(sp, tok, coder, enc, m, R >> 6);
            tokCost = tok.cost;
          }
          if (sp.left > 0) {
            inSpan = true;
            sp.left--;
            if (!enc) for (let c = 0; c < C; c++) px[o + c] = sp.t === 2 ? RV[sp.rule * 4 + c] & 255 : spanValue(sp, p, c);
            if (rec) { rec.span = sp.lastG; if (sp.lastG === 4) rec.rule = sp.rule; }
            if (smap) smap[p] = sp.lastG === 4 ? 5 + sp.rule : sp.lastG;
          }
        }
        if (ftab && p + 3 <= npx) ftab[fhash(p)] = p + 1;
        const col = (q) => (q < 0 ? -1 : px[q] | (px[q + 1] << 8) | (px[q + 2] << 16) | (C === 4 ? px[q + 3] << 24 : 0));
        const colW = col(oW), colN = col(oN), colNW = col(oNW), colNE = col(oNE);
        let hit = -1;
        if (useHits && !inSpan && p > 0) {
          let nc = 0;
          const add = (v) => { if (v === -1) return; for (let i = 0; i < nc; i++) if (cand[i] === v) return; if (nc < 16) cand[nc++] = v; };
          add(colW); add(colN); add(colNW); add(colNE); add(col(off[4])); add(col(off[5]));
          for (let i = 0; i < 16 && nc < 16; i++) add(cache[i]);
          let idx = -1;
          if (enc) { const cur = col(o); for (let i = 0; i < nc; i++) if (cand[i] === cur) { idx = i; break; } }
          const wn = colW === colN ? 1 : 0;
          cc.cost = 0;
          const hctx = wn | (lastHit << 1) | ((R >> 6) << 2) | (Math.min(nc - 1, 3) << 4);
          if (cc.bit(coder, enc, idx >= 0 ? 1 : 0, hctx)) {
            idx = cc.tree(coder, enc, idx, 4, 64 + (wn * 2 + lastHit) * 32);
            hit = Math.min(idx, nc - 1);
            if (!enc) { const v = cand[hit]; px[o] = v & 255; px[o + 1] = (v >> 8) & 255; px[o + 2] = (v >> 16) & 255; if (C === 4) px[o + 3] = (v >>> 24) & 255; }
          }
          lastHit = hit >= 0 ? 1 : 0;
          if (smap && hit >= 0) smap[p] = 4;
          tokCost += cc.cost;
          if (rec && hit >= 0) rec.hit = hit;
        }
        const skip = inSpan || hit >= 0;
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
          let rv = -1, rk = 0;
          for (let k = 0; k < nR; k++) {
            const v = RV[k * 4 + c];
            preds[8 + k] = v >= 0 ? v : pGap;
            if (rv < 0 && v >= 0) { rv = v; rk = k; }
          }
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
          if (nR) eng.ctx(RI, rv < 0 ? c : (1 << 24) | ((graphic ? rv : qd(rv - P)) << 8) | (rk << 2) | c);
          // exact colour codes: the whole colours of W and N (and NW, NE), plus channels already known here
          if (graphic) {
          const known = k === 0 ? 0 : k === 1 ? px[o + order[0]] + 1 : ((px[o + order[0]] + 1) << 9) | (px[o + order[1]] + 1);
          eng.ctx(11, Math.imul(colW ^ Math.imul(colN, 0x2c1b3c6d), 0x9e3779b1) ^ (known << 2 | c));
          eng.ctx(12, Math.imul(colW ^ Math.imul(colN, 0x2c1b3c6d) ^ Math.imul(colNW, 0x297a2d39) ^ Math.imul(colNE, 0x165667b1), 0x85ebca6b) ^ (known << 2 | c));
          }
          let z = 0;
          if (enc) z = graphic ? px[o + c] : zig((((px[o + c] - P + 128) & 255) - 128));
          if (skip) { z = graphic ? px[o + c] : zig((((px[o + c] - P + 128) & 255) - 128)); eng.cost = 0; }
          else z = eng.code(coder, enc, z, (gb << 2) | c, (aq << 2) | c, c, (((aq << 4) | zq(zW)) << 2) | c, rec && rec.probs, c * 8);
          Z[o + c] = z;
          if (!enc && !skip) px[o + c] = graphic ? z : (P + unzig(z)) & 255;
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
        if (!skip) litCost = 0.97 * litCost + 0.03 * pixCost;
        { const v = col(o); let j = 15; for (let i = 0; i < 16; i++) if (cache[i] === v) { j = i; break; } for (; j > 0; j--) cache[j] = cache[j - 1]; cache[0] = v; }
        if (cost) { cost[p] = pixCost + tokCost; guide[p * 3] = R; guide[p * 3 + 1] = G; guide[p * 3 + 2] = B; }
      }
      if (now() - last > 30) {
        if (opt.onProgress) opt.onProgress((y + 1) / h);
        await yieldTo(opt);
        last = now();
      }
    }
    if (opt.onProgress) opt.onProgress(1);
    return { bytes: enc ? coder.finish() : px, cost, guide, samples, smap, gridW: w, spans: { mask: sp.mask, tokens: sp.tokens, covered: sp.covered, perGroup: sp.perGroup, perRule: sp.perRule } };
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
  // SHA-256 in plain JS, for places with no crypto.subtle (a worker started from the
  // sandboxed page is not a secure context). Same output as crypto.subtle.digest.
  const SHA_K = new Int32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  function sha256js(u8) {
    const H = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const W = new Int32Array(64);
    const n = u8.length, full = n - (n % 64);
    const tail = new Uint8Array(n % 64 < 56 ? 64 : 128);
    tail.set(u8.subarray(full));
    tail[n % 64] = 0x80;
    const bits = n * 8, hi = Math.floor(bits / 0x100000000);
    const tl = tail.length;
    tail[tl - 8] = hi >>> 24; tail[tl - 7] = hi >>> 16; tail[tl - 6] = hi >>> 8; tail[tl - 5] = hi;
    tail[tl - 4] = bits >>> 24; tail[tl - 3] = bits >>> 16; tail[tl - 2] = bits >>> 8; tail[tl - 1] = bits;
    const block = (b, o) => {
      for (let i = 0; i < 16; i++, o += 4) W[i] = (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
      for (let i = 16; i < 64; i++) {
        const x = W[i - 15], y = W[i - 2];
        const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
      }
      let a = H[0], b2 = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const t1 = (h + S1 + ((e & f) ^ (~e & g)) + SHA_K[i] + W[i]) | 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const t2 = (S0 + ((a & b2) ^ (a & c) ^ (b2 & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b2; b2 = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b2) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    };
    for (let o = 0; o < full; o += 64) block(u8, o);
    for (let o = 0; o < tail.length; o += 64) block(tail, o);
    return Array.from(H, (v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
  }
  async function sha256(u8) {
    const subtle = root.crypto && root.crypto.subtle;
    if (subtle && subtle.digest) {
      try {
        const d = new Uint8Array(await subtle.digest('SHA-256', u8));
        return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
      } catch (e) { /* fall through to the plain JS version */ }
    }
    return sha256js(u8);
  }

  // ---------- construct container ----------
  const MAGIC = [0x43, 0x48, 0x52, 0x43]; // "CHRC"
  const VERSION = 1; // version 2 adds the written rules (only used when a construct has rules)
  const enc8 = new TextEncoder(), dec8 = new TextDecoder();

  /**
   * meta: { mode: 'bytes'|'image', name, mime, origLen, w, h, channels, sha (hex), layerLens: [symbols in per layer],
   *         rules: [rule text] (optional; layer 1 of an image ran with them) }
   * payload: output of the last layer (or the raw data when there are no layers).
   */
  function packConstruct(meta, payload) {
    const name = enc8.encode(String(meta.name || 'file').slice(0, 200));
    const mime = enc8.encode(String(meta.mime || '').slice(0, 100));
    const L = meta.layerLens || [];
    const rules = (meta.rules || []).map((r) => enc8.encode(String(r)));
    const rlen = rules.length ? 1 + rules.reduce((s, r) => s + 2 + r.length, 0) : 0;
    const size = 4 + 1 + 1 + 1 + 2 + name.length + 1 + mime.length + 4 + 4 + 4 + 1 + 32 + L.length * 4 + rlen + 4 + 4 + payload.length;
    const b = new Uint8Array(size), dv = new DataView(b.buffer);
    let o = 0;
    b.set(MAGIC, o); o += 4;
    b[o++] = rules.length ? 2 : VERSION;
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
    if (rules.length) {
      b[o++] = rules.length;
      for (const r of rules) { dv.setUint16(o, r.length); o += 2; b.set(r, o); o += r.length; }
    }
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
    if (version !== 1 && version !== 2) fail(`Construct version ${version} is not supported.`);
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
    const rules = [];
    if (version === 2) {
      const nr = b[o++];
      for (let i = 0; i < nr; i++) { const n = dv.getUint16(o); o += 2; rules.push(dec8.decode(b.subarray(o, o + n))); o += n; }
    }
    const plen = dv.getUint32(o); o += 4;
    const crc = dv.getUint32(o); o += 4;
    if (o + plen > b.length) fail('The construct is cut short: part of it is missing.');
    const payload = b.subarray(o, o + plen);
    const crcOk = crc32(payload) === crc;
    return { mode, name, mime, origLen, w, h, channels, sha, layerLens, rules, payload, crcOk };
  }

  // ---------- PNG (own encoder/decoder, so colours are never colour-managed or premultiplied) ----------
  const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
  function adlerUpdate(st, u8) {
    let a = st[0], b = st[1];
    for (let i = 0; i < u8.length;) {
      const end = Math.min(u8.length, i + 5552);
      for (; i < end; i++) { a += u8[i]; b += a; }
      a %= 65521; b %= 65521;
    }
    st[0] = a; st[1] = b;
  }
  function adler32(u8) { const st = [1, 0]; adlerUpdate(st, u8); return ((st[1] << 16) | st[0]) >>> 0; }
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

  /** Geometry of the construct picture for a container of n bytes. */
  function pngLayout(n) {
    const pixels = Math.max(1, Math.ceil(n / 3));
    const w = gridWidth(pixels), h = Math.ceil(pixels / w), row = w * 3, rawLen = (row + 1) * h;
    const blocks = Math.max(1, Math.ceil(rawLen / 65535)), idatLen = 2 + rawLen + blocks * 5 + 4;
    return { w, h, row, rawLen, blocks, idatLen, total: 8 + 25 + 12 + idatLen + 12 };
  }
  const pngSizeFor = (n) => pngLayout(n).total;
  /**
   * The construct as a picture: its bytes become RGB pixels in a square-ish image (stored, unfiltered rows).
   * Written straight into one buffer, so even a large construct is held only once more while it is built.
   */
  async function constructToPng(container) {
    const L = pngLayout(container.length);
    const out = new Uint8Array(L.total), dv = new DataView(out.buffer);
    out.set(PNG_SIG, 0);
    const ihdr = new Uint8Array(13), hv = new DataView(ihdr.buffer);
    hv.setUint32(0, L.w); hv.setUint32(4, L.h); ihdr[8] = 8; ihdr[9] = 2;
    out.set(chunk('IHDR', ihdr), 8);
    let o = 33;
    dv.setUint32(o, L.idatLen); out.set([73, 68, 65, 84], o + 4);
    const d0 = o + 8;
    o = d0;
    out[o++] = 0x78; out[o++] = 0x01;
    const st = [1, 0];
    let t0 = now();
    for (let k = 0, r = 0; k < L.blocks; k++) {
      const len = Math.min(65535, L.rawLen - r);
      out[o++] = k === L.blocks - 1 ? 1 : 0;
      out[o++] = len & 255; out[o++] = len >> 8; out[o++] = ~len & 255; out[o++] = (~len >> 8) & 255;
      // raw stream position r … r+len: each row is a 0 filter byte (already 0) and then its pixels
      let q = r;
      while (q < r + len) {
        const y = Math.floor(q / (L.row + 1)), col = q - y * (L.row + 1);
        const rowEnd = Math.min(r + len, (y + 1) * (L.row + 1));
        if (col === 0) { q++; continue; }
        const from = y * L.row + col - 1, cnt = rowEnd - q;
        if (from < container.length) out.set(container.subarray(from, Math.min(container.length, from + cnt)), o + (q - r));
        q = rowEnd;
      }
      adlerUpdate(st, out.subarray(o, o + len));
      o += len; r += len;
      if (now() - t0 > 40) { await pause(); t0 = now(); }
    }
    const a = ((st[1] << 16) | st[0]) >>> 0;
    dv.setUint32(o, a); o += 4;
    dv.setUint32(o, crc32(out, d0 - 4, o)); o += 4;
    out.set(chunk('IEND', new Uint8Array(0)), o);
    return out;
  }
  /** Bytes in the container for this meta and a payload of n bytes (no need to build it). */
  function constructSize(meta, n) {
    const name = enc8.encode(String(meta.name || 'file').slice(0, 200)), mime = enc8.encode(String(meta.mime || '').slice(0, 100));
    const rules = (meta.rules || []).map((r) => enc8.encode(String(r)));
    const rlen = rules.length ? 1 + rules.reduce((t, r) => t + 2 + r.length, 0) : 0;
    return 4 + 1 + 1 + 1 + 2 + name.length + 1 + mime.length + 4 + 4 + 4 + 1 + 32 + (meta.layerLens || []).length * 4 + rlen + 4 + 4 + n;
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
  /** Try each configuration on a sample band of rows and encode with the smallest. */
  async function encodeImageLayer(rgba, w, h, C, opt = {}) {
    const modes = [{ graphic: 0, hits: 0, spans: 1 }, { graphic: 0, hits: 0, spans: 0 }, { graphic: 1, hits: 0, spans: 1 },
      { graphic: 0, hits: 1, spans: 1 }, { graphic: 1, hits: 1, spans: 1 }];
    let mode = modes[1];
    if (opt.forceMode) mode = opt.forceMode;
    else if (w * h > 4096) {
      // three bands spread over the image, about 24k pixels each
      const rows = Math.min(h, Math.max(4, Math.ceil(24576 / w)));
      const starts = h <= rows * 3 ? [0] : [0, Math.floor((h - rows) / 2), h - rows];
      let best = Infinity, done = 0;
      if (opt.onPhase) opt.onPhase('trials', modes.length, starts.length);
      for (const m of modes) {
        let size = 0;
        if (opt.onProgress) opt.onProgress(0.3 * (done++ / modes.length));
        for (const y0 of starts) {
          const band = rgba.subarray(y0 * w * 4, (y0 + Math.min(rows, h - y0)) * w * 4);
          size += (await runPixels(true, band, w, Math.min(rows, h - y0), C, { mode: m, signal: opt.signal })).bytes.length;
        }
        if (size < best) { best = size; mode = m; }
      }
    }
    if (opt.onPhase) opt.onPhase('layer', mode);
    const cb = opt.onProgress && w * h > 4096 && !opt.forceMode ? (f) => opt.onProgress(0.3 + 0.7 * f) : opt.onProgress;
    const r = await runPixels(true, rgba, w, h, C, Object.assign({}, opt, { mode, onProgress: cb }));
    r.mode = mode;
    return r;
  }
  const decodeImageLayer = (bytes, w, h, C, opt) => runPixels(false, bytes, w, h, C, opt);
  /** Spans on or off: try both on three slices of the file (or the whole of a small one). */
  async function encodeByteLayer(u8, opt = {}) {
    const n = u8.length;
    let noSpans = false;
    if (n > 0) {
      if (opt.onPhase) opt.onPhase('trials', 2, n <= 98304 ? 1 : 3);
      const S = 32768;
      const parts = n <= 3 * S ? [u8] : [u8.subarray(0, S), u8.subarray((n >> 1) - (S >> 1), (n >> 1) + (S >> 1)), u8.subarray(n - S)];
      let a = 0, b = 0;
      for (const part of parts) {
        a += (await runBytes(true, part, part.length, { signal: opt.signal })).bytes.length;
        b += (await runBytes(true, part, part.length, { noSpans: true, signal: opt.signal })).bytes.length;
      }
      noSpans = b <= a;
    }
    if (opt.onPhase) opt.onPhase('layer', null);
    const r = await runBytes(true, u8, n, Object.assign({}, opt, { noSpans }));
    r.noSpans = noSpans;
    return r;
  }
  const decodeByteLayer = (bytes, n, opt) => runBytes(false, bytes, n, opt);

  /** Decode a whole construct back to its data: bytes (file) or RGBA pixels (image). */
  async function unfold(meta, onStep) {
    let data = meta.payload;
    const L = meta.layerLens;
    for (let i = L.length - 1; i >= 0; i--) {
      const layer = i + 1;
      const cb = (f) => onStep && onStep(layer, f);
      if (layer === 1 && meta.mode === 'image') {
        data = (await decodeImageLayer(data, meta.w, meta.h, meta.channels, { onProgress: cb, rules: compileRules(meta.rules) })).bytes;
      } else {
        data = (await decodeByteLayer(data, L[i], { onProgress: cb })).bytes;
      }
    }
    return data;
  }

  function compileRules(texts) {
    if (!texts || !texts.length) return [];
    if (!root.ChromaRules) throw new Error('This construct holds written rules, and the rule engine (rules.js) is not loaded.');
    return root.ChromaRules.compileAll(texts);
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
    sha256, sha256js, crc32, zlibDeflate, gridWidth, pixelGuide, COST, GROUP_NAMES, compileRules, pngSizeFor, constructSize,
  };
})(typeof window !== 'undefined' ? window : globalThis);
