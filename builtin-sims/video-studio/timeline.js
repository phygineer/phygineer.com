/*
 * The project behind Video Studio: plain data plus the rules for changing it.
 *
 *   main   clips played one after another; each may overlap the one before it with a transition
 *   over   things shown on top for a while: text, pictures, cards, captions, picture-in-picture
 *   audio  music and voice-overs placed anywhere
 *
 * Times are seconds. Nothing here touches the page, so timeline.test.js covers it.
 */
(function () {
  'use strict';
  const TRANSITIONS = ['fade', 'black', 'slide', 'push', 'wipe', 'zoom', 'circle'];
  const MIN = 0.1;
  let seq = 0;
  const id = (p) => `${p}${Date.now().toString(36)}${(++seq).toString(36)}`;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const fresh = () => ({ w: 1920, h: 1080, fps: 30, bg: '#000000', main: [], over: [], audio: [], marks: [], duck: 0 });
  const clip = (props) => ({ id: id('c'), type: 'video', media: null, in: 0, out: 5, speed: 1, vol: 1, fit: 'contain', zoom: 1, px: 0, py: 0, rot: 0, flip: false, fadeIn: 0, fadeOut: 0, trans: null, look: null, ...props });
  const over = (props) => ({ id: id('o'), kind: 'layer', start: 0, dur: 4, anim: 'fade', ...props });
  const sound = (props) => ({ id: id('a'), media: null, start: 0, in: 0, out: 5, speed: 1, vol: 1, fadeIn: 0, fadeOut: 0, role: 'music', ...props });

  const len = (c) => (c.dur != null ? c.dur : (c.out - c.in) / (c.speed || 1));
  const endOf = (o) => o.start + len(o);

  /** Where every main clip sits: [{ clip, start, end, overlap }]. */
  function place(main) {
    let at = 0;
    return main.map((c, i) => {
      const overlap = i && c.trans ? Math.min(c.trans.dur, len(c) / 2, len(main[i - 1]) / 2) : 0;
      const start = at - overlap;
      at = start + len(c);
      return { clip: c, start, end: at, overlap };
    });
  }
  function total(p) {
    if (p.main.length) return place(p.main).at(-1).end;
    return Math.max(0, ...p.over.map(endOf), ...p.audio.map(endOf));
  }
  /** Time inside the file for a moment on the timeline. */
  const sourceTime = (c, start, t) => c.in + (t - start) * (c.speed || 1);

  /** What is on screen at t: { clips: [{ clip, start, end }], mix } — mix (0 to 1) while two clips overlap. */
  function at(p, t) {
    const all = place(p.main), last = all.length - 1;
    const live = all.filter((x, i) => t >= x.start - 1e-6 && (t < x.end - 1e-6 || (i === last && t <= x.end + 1e-6)));
    const top = live.at(-1);
    return { clips: live.slice(-2), mix: live.length > 1 ? clamp((t - top.start) / top.overlap, 0, 1) : 1 };
  }

  /**
   * Change the main track and keep what was placed over it in step: anything that starts during a
   * clip follows that clip. Sound that starts with the video stays at the start.
   */
  function editMain(p, change) {
    const before = place(p.main);
    const hold = [...p.over, ...p.audio].filter((o) => !(p.audio.includes(o) && o.start < 0.01)).map((o) => {
      const on = before.findLast((x) => o.start >= x.start - 1e-6 && o.start < x.end) || null;
      return { o, id: on?.clip.id, src: on && sourceTime(on.clip, on.start, o.start), was: on?.start, off: on ? 0 : o.start - (before.at(-1)?.end || 0) };
    });
    change(p.main);
    if (p.main[0]) p.main[0].trans = null;
    const after = place(p.main), end = after.at(-1)?.end || 0;
    for (const { o, id: clipId, src, was, off } of hold) {
      const x = after.find((a) => a.clip.id === clipId);
      if (x) o.start = clamp(x.start + (src - x.clip.in) / x.clip.speed, x.start, Math.max(x.start, x.end - MIN));
      else o.start = clipId ? Math.min(was, end) : Math.max(0, end + off);
    }
    return p;
  }

  /** Cut whatever is under t. ids limits it to those items; otherwise the main clip is cut. */
  function split(p, t, ids = null) {
    const made = [];
    place(p.main).forEach(({ clip: c, start, end }) => {
      if (ids && !ids.includes(c.id)) return;
      if (t < start + MIN || t > end - MIN) return;
      const cut = sourceTime(c, start, t), b = { ...structuredClone(c), id: id('c'), in: cut, trans: null, fadeIn: 0 };
      c.out = cut; c.fadeOut = 0;
      p.main.splice(p.main.indexOf(c) + 1, 0, b);
      made.push(b.id);
    });
    for (const list of [p.over, p.audio]) {
      for (const o of ids ? list.filter((q) => ids.includes(q.id)) : []) {
        if (t < o.start + MIN || t > endOf(o) - MIN) continue;
        const b = { ...structuredClone(o), id: id(o.id[0]), start: t }, done = t - o.start;
        if (o.dur != null) { b.dur = o.dur - done; o.dur = done; if (b.in != null) b.in += done * (o.speed || 1); }
        else { b.in = o.in + done * (o.speed || 1); o.out = b.in; b.fadeIn = 0; o.fadeOut = 0; }
        list.splice(list.indexOf(o) + 1, 0, b);
        made.push(b.id);
      }
    }
    return made;
  }
  /** Remove everything between a and b from the main track and close the gap. */
  function cutRange(p, a, b) {
    if (b - a < 0.02) return p;
    return editMain(p, (main) => {
      const out = [];
      for (const { clip: c, start, end } of place(main)) {
        if (end <= a + 1e-6 || start >= b - 1e-6) { out.push(c); continue; }
        const left = a - start, right = end - b;
        if (left > MIN / 2) out.push({ ...c, out: sourceTime(c, start, a) });
        if (right > MIN / 2) out.push({ ...structuredClone(c), id: left > MIN / 2 ? id('c') : c.id, in: sourceTime(c, start, b), trans: left > MIN / 2 ? null : c.trans });
      }
      main.splice(0, main.length, ...out);
    });
  }
  /** Put clips where t is, cutting the clip there if t is inside one. Returns the index used. */
  function insertAt(p, t, clips) {
    const all = place(p.main);
    let i = all.findIndex((x) => t < (x.start + x.end) / 2);
    const inside = all.find((x) => t > x.start + 0.25 && t < x.end - 0.25);
    if (inside) { split(p, t, [inside.clip.id]); i = p.main.indexOf(inside.clip) + 1; }
    if (i < 0) i = p.main.length;
    editMain(p, (m) => m.splice(i, 0, ...clips));
    return i;
  }
  /** Rows for things that may overlap, so each is visible: Map(id -> row). */
  function lanes(items) {
    const ends = [], rows = new Map();
    for (const o of [...items].sort((a, b) => a.start - b.start)) {
      let r = ends.findIndex((e) => o.start >= e - 1e-3);
      if (r < 0) r = ends.length;
      ends[r] = endOf(o);
      rows.set(o.id, r);
    }
    return { rows, count: ends.length };
  }
  function snapTimes(p, skip) {
    const out = new Set([0]);
    for (const x of place(p.main)) if (x.clip.id !== skip) { out.add(x.start); out.add(x.end); }
    for (const o of [...p.over, ...p.audio]) if (o.id !== skip) { out.add(o.start); out.add(endOf(o)); }
    for (const m of p.marks) out.add(m.t);
    return [...out];
  }
  function snap(t, times, tolerance) {
    let best = t, d = tolerance;
    for (const s of times) if (Math.abs(s - t) < d) { d = Math.abs(s - t); best = s; }
    return best;
  }

  /** How an item on top looks as it arrives and leaves: { alpha, dx, dy, scale } (dx, dy in screen widths). */
  function motion(o, t) {
    const d = len(o), q = Math.min(0.45, d / 3), a = clamp((t - o.start) / q, 0, 1), b = clamp((o.start + d - t) / q, 0, 1), k = Math.min(a, b), e = 1 - (1 - k) ** 3;
    const still = { alpha: 1, dx: 0, dy: 0, scale: 1 };
    if (o.anim === 'none' || !o.anim || k >= 1) return still;
    if (o.anim === 'up') return { ...still, alpha: e, dy: (1 - e) * 0.06 };
    if (o.anim === 'left') return { ...still, alpha: e, dx: (e - 1) * 0.12 };
    if (o.anim === 'pop') return { ...still, alpha: Math.min(1, k * 2), scale: a < b ? 0.6 + 0.4 * (1 + 2.7 * (a - 1) ** 3 + 1.7 * (a - 1) ** 2) : 0.6 + 0.4 * e };
    return { ...still, alpha: e };
  }

  // ---------- Captions and chapters ----------
  const stamp = (t, sep) => { const ms = Math.round(t * 1000), z = (n, w = 2) => String(n).padStart(w, '0'); return `${z(Math.floor(ms / 3600000))}:${z(Math.floor(ms / 60000) % 60)}:${z(Math.floor(ms / 1000) % 60)}${sep}${z(ms % 1000, 3)}`; };
  /** SubRip or WebVTT text -> [{ start, dur, text }]. */
  function parseCaptions(text) {
    const secs = (s) => s.trim().replace(',', '.').split(':').reduce((a, v) => a * 60 + Number(v), 0), out = [];
    for (const block of String(text).replace(/\r/g, '').split(/\n{2,}/)) {
      const lines = block.split('\n'), i = lines.findIndex((l) => l.includes('-->'));
      if (i < 0) continue;
      const [a, b] = lines[i].split('-->').map((s) => secs(s.trim().split(/\s+/)[0]));
      const words = lines.slice(i + 1).join('\n').replace(/<[^>]*>/g, '').trim();
      if (words && b > a) out.push({ start: a, dur: b - a, text: words });
    }
    return out;
  }
  const writeCaptions = (list, kind = 'srt') => (kind === 'vtt' ? 'WEBVTT\n\n' : '') + [...list].sort((a, b) => a.start - b.start).map((c, i) => `${kind === 'vtt' ? '' : `${i + 1}\n`}${stamp(c.start, kind === 'vtt' ? '.' : ',')} --> ${stamp(c.start + c.dur, kind === 'vtt' ? '.' : ',')}\n${c.text}\n`).join('\n');
  /** The list YouTube reads from a description. It must start at 0:00, so one is added if needed. */
  function chapters(marks, first = 'Start') {
    const list = [...marks].sort((a, b) => a.t - b.t);
    if (!list.length) return '';
    if (list[0].t >= 1) list.unshift({ t: 0, name: first });
    const hours = list.at(-1).t >= 3600, z = (n) => String(n).padStart(2, '0');
    return list.map((m, i) => { const s = i ? Math.floor(m.t) : 0, h = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60; return `${hours ? `${h}:${z(mm)}` : mm}:${z(s % 60)} ${m.name}`; }).join('\n');
  }

  globalThis.Timeline = { TRANSITIONS, MIN, id, fresh, clip, over, sound, len, endOf, place, total, sourceTime, at, editMain, split, cutRange, insertAt, lanes, snapTimes, snap, motion, parseCaptions, writeCaptions, chapters };
})();
