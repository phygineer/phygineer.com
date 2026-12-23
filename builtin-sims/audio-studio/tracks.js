/*
 * The project behind Audio Studio, the rules for changing it, and the mixer that plays and exports it.
 *
 *   project  { tracks, marks, duck, fadeIn, fadeOut, fx, loud }
 *   track    { id, name, role, vol, pan, mute, solo, fx, clips }     role 'voice' turns 'music' down (duck)
 *   clip     { id, src, name, start, in, out, speed, pitch, vol, fadeIn, fadeOut, points, takes }
 *
 * A clip only points into a recording (src), so nothing done here changes the recording itself. Times are
 * seconds; points are the drawn volume line, [{ t from the clip's start, v }]. Tested in tracks.test.js.
 */
(function () {
  'use strict';
  const MIN = 0.01, JOIN = 0.003;
  let seq = 0;
  const id = (p) => `${p}${Date.now().toString(36)}${(++seq).toString(36)}`;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), near = (a, b) => Math.abs(a - b) < 1e-4;

  const fresh = () => ({ tracks: [], marks: [], duck: 0, fadeIn: 0, fadeOut: 0, fx: null, loud: null });
  const track = (props) => ({ id: id('t'), name: 'Track', role: 'music', vol: 1, pan: 0, mute: false, solo: false, fx: null, clips: [], ...props });
  const clip = (props) => ({ id: id('c'), src: null, name: '', start: 0, in: 0, out: 1, speed: 1, pitch: 0, vol: 1, fadeIn: 0, fadeOut: 0, points: null, ...props });

  const len = (c) => (c.out - c.in) / c.speed;
  const endOf = (c) => c.start + len(c);
  const clips = (p) => p.tracks.flatMap((t) => t.clips);
  const total = (p) => Math.max(0, ...clips(p).map(endOf));
  const trackOf = (p, clipId) => p.tracks.find((t) => t.clips.some((c) => c.id === clipId));
  const find = (p, clipId) => trackOf(p, clipId)?.clips.find((c) => c.id === clipId) || null;
  const sort = (t) => t.clips.sort((a, b) => a.start - b.start);

  /** The volume line of part of a clip, with its value kept at the new edges. */
  function linePart(points, a, b) {
    if (!points?.length) return null;
    const v = (t) => { const i = points.findIndex((q) => q.t > t); if (i === 0) return points[0].v; if (i < 0) return points.at(-1).v; const p = points[i - 1], q = points[i]; return p.v + ((q.v - p.v) * (t - p.t)) / Math.max(1e-6, q.t - p.t); };
    return [{ t: 0, v: v(a) }, ...points.filter((q) => q.t > a && q.t < b).map((q) => ({ t: q.t - a, v: q.v })), { t: b - a, v: v(b) }];
  }
  /** Moves one edge of a clip to time t. limit is the length of its recording. */
  function trim(c, edge, t, limit = Infinity) {
    const old = len(c);
    if (edge === 'a') {
      const s = clamp(t, Math.max(0, c.start - c.in / c.speed), endOf(c) - MIN), d = s - c.start;
      c.points = linePart(c.points, d, old);
      c.in = Math.max(0, c.in + d * c.speed); c.start = s;
    } else {
      c.out = clamp(c.in + (t - c.start) * c.speed, c.in + MIN * c.speed, limit);
      c.points = linePart(c.points, 0, len(c));
    }
    c.fadeIn = Math.min(c.fadeIn, len(c)); c.fadeOut = Math.min(c.fadeOut, len(c));
    return c;
  }
  /** Cuts clips at t. only: a list of clip or track ids; without it every track is cut. Returns the ids after the cut. */
  function split(p, t, only = null) {
    const made = [];
    for (const tr of p.tracks) for (const c of [...tr.clips]) {
      if (only && !only.includes(c.id) && !only.includes(tr.id)) continue;
      if (t < c.start + MIN || t > endOf(c) - MIN) continue;
      const cut = c.in + (t - c.start) * c.speed, d = t - c.start, b = { ...structuredClone(c), id: id('c'), start: t, in: cut, fadeIn: 0, points: linePart(c.points, d, len(c)), takes: undefined };
      c.points = linePart(c.points, 0, d); c.out = cut; c.fadeOut = 0; delete c.takes; delete b.takes;
      b.fadeOut = Math.min(b.fadeOut, len(b)); c.fadeIn = Math.min(c.fadeIn, len(c));
      tr.clips.push(b); sort(tr);
      made.push(b.id);
    }
    return made;
  }
  const picked = (p, only) => p.tracks.filter((t) => !only || only.includes(t.id));
  const within = (c, a, b) => c.start >= a - 1e-6 && endOf(c) <= b + 1e-6;
  /** Removes a to b. close: later sound moves up to fill the gap. only: track ids. */
  function remove(p, a, b, { close = true, only = null } = {}) {
    if (b - a < 1e-4) return p;
    const on = picked(p, only), ids = only && on.map((t) => t.id);
    split(p, a, ids); split(p, b, ids);
    for (const t of on) {
      t.clips = t.clips.filter((c) => !within(c, a, b) && !(c.start >= a - MIN && endOf(c) <= b + MIN));
      if (close) for (const c of t.clips) if (c.start >= b - MIN) c.start = Math.max(0, c.start - (b - a));
    }
    if (close && !only) p.marks = p.marks.filter((m) => m.t < a || m.t >= b).map((m) => (m.t >= b ? { ...m, t: m.t - (b - a) } : m));
    return p;
  }
  /** Removes many ranges at once, for silences and words. */
  function removeAll(p, ranges, opts) { for (const [a, b] of [...ranges].sort((x, y) => y[0] - x[0])) remove(p, a, b, opts); return p; }
  function keep(p, a, b) { const end = total(p); remove(p, b, Math.max(end, b)); return remove(p, 0, a); }
  function gap(p, t, seconds, only = null) {
    split(p, t, only);
    for (const tr of picked(p, only)) for (const c of tr.clips) if (c.start >= t - 1e-6) c.start += seconds;
    if (!only) for (const m of p.marks) if (m.t >= t) m.t += seconds;
    return p;
  }
  /** What sounds between a and b, ready to paste: [{ track, clip }] with times from 0. */
  function copy(p, a, b, only = null) {
    const q = structuredClone(p), ids = only && picked(q, only).map((t) => t.id);
    split(q, a, ids); split(q, b, ids);
    return picked(q, only).flatMap((t) => t.clips.filter((c) => within(c, a, b)).map((c) => ({ track: t.id, clip: { ...c, start: c.start - a } })));
  }
  function paste(p, t, items, seconds, { onto = null, push = false } = {}) {
    if (push) gap(p, t, seconds);
    return items.map(({ track: from, clip: c }) => {
      const tr = p.tracks.find((x) => x.id === (onto || from)) || p.tracks[0], made = { ...structuredClone(c), id: id('c'), start: t + c.start };
      tr.clips.push(made); sort(tr);
      return made.id;
    });
  }
  /** Changes the level of a range by cutting it out as its own clips. */
  function level(p, a, b, factor, only = null) {
    const ids = only && picked(p, only).map((t) => t.id);
    split(p, a, ids); split(p, b, ids);
    for (const t of picked(p, only)) for (const c of t.clips) if (within(c, a, b)) c.vol = clamp(c.vol * factor, 0, 64);
    return p;
  }
  /** Rows of clips that overlap on one track are cross-faded; other cut edges get a tiny fade against clicks. */
  function edges(t, lengthOf) {
    const list = [...t.clips].sort((a, b) => a.start - b.start), out = new Map();
    list.forEach((c, i) => {
      const e = { fadeIn: c.fadeIn, fadeOut: c.fadeOut }, before = list[i - 1], next = list[i + 1];
      const runsOn = (a, b) => a && b && a.src === b.src && a.speed === b.speed && a.pitch === b.pitch && near(a.out, b.in) && near(endOf(a), b.start);
      if (before && endOf(before) > c.start + 1e-4 && endOf(before) < endOf(c)) e.fadeIn = Math.max(e.fadeIn, endOf(before) - c.start);
      else if (c.in > 1e-4 && !runsOn(before, c)) e.fadeIn = Math.max(e.fadeIn, JOIN);
      if (next && endOf(c) > next.start + 1e-4 && endOf(c) < endOf(next)) e.fadeOut = Math.max(e.fadeOut, endOf(c) - next.start);
      else if (c.out < lengthOf(c) - 1e-4 && !runsOn(c, next)) e.fadeOut = Math.max(e.fadeOut, JOIN);
      out.set(c.id, e);
    });
    return out;
  }
  function snapTimes(p, skip = null) {
    const out = new Set([0]);
    for (const c of clips(p)) if (c.id !== skip) { out.add(c.start); out.add(endOf(c)); }
    for (const m of p.marks) out.add(m.t);
    return [...out];
  }
  function snap(t, times, tolerance) { let best = t, d = tolerance; for (const s of times) if (Math.abs(s - t) < d) { d = Math.abs(s - t); best = s; } return best; }
  function chapters(marks, first = 'Start') {
    const list = [...marks].sort((a, b) => a.t - b.t);
    if (!list.length) return '';
    if (list[0].t >= 1) list.unshift({ t: 0, name: first });
    const hours = list.at(-1).t >= 3600, z = (n) => String(n).padStart(2, '0');
    return list.map((m, i) => { const s = i ? Math.floor(m.t) : 0, mm = Math.floor(s / 60) % 60; return `${hours ? `${Math.floor(s / 3600)}:${z(mm)}` : mm}:${z(s % 60)} ${m.name}`; }).join('\n');
  }

  /** SubRip text from [{ start, dur, text }]. */
  function captions(list) {
    const stamp = (t) => { const ms = Math.round(t * 1000), z = (n, w = 2) => String(n).padStart(w, '0'); return `${z(Math.floor(ms / 3600000))}:${z(Math.floor(ms / 60000) % 60)}:${z(Math.floor(ms / 1000) % 60)},${z(ms % 1000, 3)}`; };
    return list.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.start + c.dur)}\n${c.text}\n`).join('\n');
  }

  // ---------- Mixing ----------
  /** How fast to read a clip's sound, and how much it must be stretched first, for its speed and pitch. */
  const motion = (c) => { const r = 2 ** ((c.pitch || 0) / 12); return { read: r, stretch: c.speed / r }; };
  const heard = (p) => { const solo = p.tracks.some((t) => t.solo); return p.tracks.filter((t) => !t.mute && (!solo || t.solo)); };
  const tail = (p) => (heard(p).some((t) => t.fx?.reverb || t.fx?.echo) || p.fx?.reverb || p.fx?.echo ? 1.5 : 0);

  /**
   * Mixes the project in pieces, in order, from a moment on. sound(clip) gives { channels, rate, length, whole }:
   * the recording itself (whole), or just the clip's part after stretching. gain is applied before the limiter.
   */
  function mixer(p, { rate, sound, from = 0, gain = 1, only = null }) {
    const list = heard(p).filter((t) => !only || only.includes(t.id)), D = globalThis.DSP, end = total(p);
    const parts = (t, key) => {
      const edge = edges(t, (c) => sound(c).length);
      return t.clips.filter((c) => c.vol > 0).map((c) => {
        const s = sound(c), m = motion(c), shape = { ...c, ...edge.get(c.id) }, n = len(c);
        return { at: s.whole ? c.start - c.in / c.speed : c.start, rate: s.rate * (s.whole ? c.speed : m.read), channels: s.channels, from: c.start, to: endOf(c), gain: (x) => globalThis.Sound.gainAt(shape, x - c.start, n) * t.vol, voice: key || t.role === 'voice', key };
      });
    };
    const voices = p.duck > 0 ? list.filter((t) => t.role === 'voice').flatMap((t) => parts(t, true)) : [];
    const lines = list.map((t) => ({ t, parts: parts(t, false), fx: t.fx && D.chain(t.fx, rate), l: Math.min(1, 1 - t.pan), r: Math.min(1, 1 + t.pan) }));
    const master = p.fx && D.chain(p.fx, rate), guard = D.limiter(rate, { ceiling: p.loud != null ? -1.4 : 0 });
    let at = Math.round(from * rate), skip = guard.delay;
    function piece(frames) {
      const out = [new Float32Array(frames), new Float32Array(frames)], t0 = at / rate;
      for (const x of lines) {
        const quiet = x.t.role === 'music' && voices.length, mix = globalThis.Sound.mix({ from: t0, frames, rate, parts: quiet ? [...x.parts, ...voices] : x.parts, duck: quiet ? p.duck : 0 });
        x.fx?.(mix);
        for (let i = 0; i < frames; i++) { out[0][i] += mix[0][i] * x.l; out[1][i] += mix[1][i] * x.r; }
      }
      master?.(out);
      for (let i = 0; i < frames; i++) {
        const t = t0 + i / rate;
        let g = gain;
        if (p.fadeIn > 0 && t < p.fadeIn) g *= Math.sin((clamp(t / p.fadeIn, 0, 1) * Math.PI) / 2);
        if (p.fadeOut > 0 && t > end - p.fadeOut) g *= Math.sin((clamp((end - t) / p.fadeOut, 0, 1) * Math.PI) / 2);
        if (g !== 1) { out[0][i] *= g; out[1][i] *= g; }
      }
      at += frames;
      return out;
    }
    return {
      get time() { return (at - guard.delay * !skip) / rate; },
      next(frames) {
        // The limiter looks ahead, so its first samples are dropped once to stay in time.
        const extra = skip, out = piece(frames + extra);
        guard(out);
        skip = 0;
        return extra ? out.map((d) => d.slice(extra)) : out;
      },
    };
  }

  globalThis.Tracks = { MIN, id, fresh, track, clip, len, endOf, clips, total, trackOf, find, trim, split, remove, removeAll, keep, gap, copy, paste, level, edges, snapTimes, snap, chapters, captions, motion, heard, tail, mixer };
})();
