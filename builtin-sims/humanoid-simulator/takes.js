/* Humanoid Simulator: recorded performances. A take holds where every joint, thing and drone was,
   30 times a second, so it can be watched from any camera, slowed down, layered and exported.
   No page or 3D library in here. */
(function (root) {
  'use strict';
  const { quat, matrix } = root.Crew, FPS = 30, SCALE = [500, 10000]; // Positions to 2 mm, angles to 0.0001 rad.
  const b64 = (a) => { const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return btoa(s); }, from64 = (s) => { const t = atob(s), b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); return b; };
  const mixQ = (a, b, k) => { const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = d < 0 ? -1 : 1, q = a.map((x, i) => x + (b[i] * s - x) * k), n = Math.hypot(...q) || 1; return q.map((x) => x / n); };
  /** One moving thing: rows of numbers, the first three a place and the next four a turn. */
  class Track {
    constructor(id, kind, width, meta = {}) { this.id = id; this.kind = kind; this.width = width; this.meta = meta; this.start = 0; this.rows = []; }
    at(f) { const n = this.rows.length; if (!n) return null; const x = Math.max(0, Math.min(n - 1, f - this.start)), i = Math.floor(x), k = x - i, a = this.rows[i]; if (!k || i + 1 >= n) return a; const b = this.rows[i + 1], out = new Array(this.width), q = mixQ(a.slice(3, 7), b.slice(3, 7), k); for (let j = 0; j < this.width; j++) out[j] = j >= 3 && j < 7 ? q[j - 3] : a[j] + (b[j] - a[j]) * k; return out; }
    toJSON() { const w = this.width, n = this.rows.length, P = new Int32Array(n * 3), A = new Int16Array(n * (w - 3)); this.rows.forEach((r, i) => { for (let j = 0; j < 3; j++) P[i * 3 + j] = Math.round(r[j] * SCALE[0]); for (let j = 3; j < w; j++) A[i * (w - 3) + j - 3] = Math.max(-32768, Math.min(32767, Math.round(r[j] * SCALE[1]))); }); return { id: this.id, kind: this.kind, width: w, start: this.start, meta: this.meta, n, p: b64(P), a: b64(A) }; }
    static from(j) { const t = new Track(String(j.id), j.kind, Math.min(64, j.width | 0), j.meta || {}), n = Math.min(60000, j.n | 0), P = new Int32Array(from64(j.p).buffer), A = new Int16Array(from64(j.a).buffer), w = t.width - 3; if (P.length < n * 3 || A.length < n * w) throw new Error('This recording is damaged'); t.start = j.start | 0; for (let i = 0; i < n; i++) t.rows.push([P[i * 3] / SCALE[0], P[i * 3 + 1] / SCALE[0], P[i * 3 + 2] / SCALE[0], ...Array.from(A.subarray(i * w, i * w + w), (x) => x / SCALE[1])]); return t; }
  }
  class Take {
    constructor(name = 'Take') { this.name = name; this.tracks = new Map(); this.said = []; this.script = null; this.cuts = [{ at: 0, mode: 'orbit' }]; this.speed = 1; this.aspect = '16:9'; this.frames = 0; this.in = 0; this.out = null; this.acc = 0; }
    get length() { return Math.max(0, this.frames - 1) / FPS; } get end() { return this.out ?? this.length; }
    /** Call after every step of the crew; it keeps every second one. */
    add(crew) {
      if (this.acc++ % 2) return false; const f = this.frames++, put = (id, kind, width, meta, row) => { let t = this.tracks.get(id); if (!t) { t = new Track(id, kind, width, meta()); t.start = f; this.tracks.set(id, t); } t.rows.push(row); };
      for (const a of crew.actors) { const b = a.body, v = a.view, q = v ? v.q : b.q, base = v ? { R: v.base.R, p: [v.base.p[0], v.base.p[1], v.base.p[2] + (v.gz || 0)] } : b.base, g = v?.grip || b.grip; put(a.id, 'robot', 10 + q.length, () => ({ name: a.name, params: { ...a.params } }), [...base.p, ...quat(base.R), g.l || 0, g.r || 0, v ? v.gz || 0 : b.gz, ...q]); const s = a.saying; if (s && a.wasSaying !== s) this.said.push({ id: a.id, text: s.text, from: f / FPS, to: f / FPS + (s.until - crew.t) }); a.wasSaying = s; }
      for (const t of crew.things) put(t.id, 'thing', 8, () => ({ kind: t.kind, size: t.size, color: t.color, model: t.model }), [...t.p, ...t.q, t.on ? 1 : 0]); for (const d of crew.drones) put(d.id, 'drone', 8, () => ({ color: d.color }), [...d.p, ...crew.droneQ(d), d.on ? 1 : 0]); return true;
    }
    /** The scene at a moment, in the same form Crew.show gives. */
    show(t, models) { const f = t * FPS, out = { t, actors: [], things: [], drones: [] }; for (const k of this.tracks.values()) { if (f < k.start - 0.5) continue; const r = k.at(f); if (!r) continue; if (k.kind === 'robot') { const gz = r[9]; out.actors.push({ id: k.id, name: k.meta.name, model: models(k), params: k.meta.params, saying: this.said.find((s) => s.id === k.id && t >= s.from && t <= s.to)?.text || null, frame: { t, q: Float64Array.from(r.slice(10)), base: { R: matrix(r.slice(3, 7)), p: [r[0], r[1], r[2] - gz] }, gz, grip: { l: r[7], r: r[8] }, tauRatio: null, com: null } }); } else out[`${k.kind}s`].push({ id: k.id, p: r.slice(0, 3), q: r.slice(3, 7), on: r[7] > 0.5, spin: t * 60, ...k.meta }); } return out; }
    finish() { let n = this.frames; for (const k of this.tracks.values()) n = Math.max(n, k.start + k.rows.length); this.frames = n; return this; }
    toJSON() { return { name: this.name, frames: this.frames, in: this.in, out: this.out, said: this.said, cuts: this.cuts, speed: this.speed, aspect: this.aspect, script: this.script || undefined, tracks: [...this.tracks.values()].map((t) => t.toJSON()) }; }
    static from(j) { const t = new Take(String(j.name || 'Take').slice(0, 60)); t.frames = Math.min(60000, j.frames | 0); t.in = Math.max(0, +j.in || 0); t.out = j.out == null ? null : +j.out; t.said = Array.isArray(j.said) ? j.said : []; if (Array.isArray(j.cuts) && j.cuts.length) t.cuts = j.cuts.slice(0, 200).map((c) => ({ at: Math.max(0, +c?.at || 0), mode: String(c?.mode || 'orbit').slice(0, 12) })).sort((a, b) => a.at - b.at); t.speed = Math.min(4, Math.max(0.1, +j.speed || 1)); if (['16:9', '9:16', '1:1'].includes(j.aspect)) t.aspect = j.aspect; t.script = j.script && typeof j.script === 'object' ? j.script : null; for (const k of j.tracks || []) t.tracks.set(String(k.id), Track.from(k)); return t; }
  }
  Take.FPS = FPS; root.Take = Take;
})(typeof window === 'undefined' ? globalThis : window);
