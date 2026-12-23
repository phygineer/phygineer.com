// Waveform view and player for Audio Studio. No dependencies; the maths is tested in wave.test.js.
(() => {
  'use strict';
  const BASE = 256, STEP = 4;

  /** Lowest, highest and mean-square level at several block sizes, so any zoom draws quickly. */
  function buildLevels(data) {
    const levels = [];
    let n = Math.ceil(data.length / BASE), size = BASE;
    let lo = new Float32Array(n), hi = new Float32Array(n), sq = new Float32Array(n);
    for (let b = 0; b < n; b++) {
      const end = Math.min(data.length, (b + 1) * BASE);
      let min = Infinity, max = -Infinity, sum = 0;
      for (let i = b * BASE; i < end; i++) { const v = data[i]; if (v < min) min = v; if (v > max) max = v; sum += v * v; }
      lo[b] = min; hi[b] = max; sq[b] = sum / (end - b * BASE);
    }
    levels.push({ size, lo, hi, sq });
    while (n > 512) {
      const m = Math.ceil(n / STEP), l2 = new Float32Array(m), h2 = new Float32Array(m), s2 = new Float32Array(m);
      for (let b = 0; b < m; b++) {
        const end = Math.min(n, (b + 1) * STEP);
        let min = Infinity, max = -Infinity, sum = 0;
        for (let i = b * STEP; i < end; i++) { if (lo[i] < min) min = lo[i]; if (hi[i] > max) max = hi[i]; sum += sq[i]; }
        l2[b] = min; h2[b] = max; s2[b] = sum / (end - b * STEP);
      }
      [lo, hi, sq, n, size] = [l2, h2, s2, m, size * STEP];
      levels.push({ size, lo, hi, sq });
    }
    return levels;
  }

  /** { min, max, rms } of data between two sample positions. */
  function measure(data, levels, from, to) {
    const s = Math.max(0, Math.floor(from)), e = Math.min(data.length, Math.max(s + 1, Math.ceil(to)));
    if (s >= e) return { min: 0, max: 0, rms: 0 };
    let level = null;
    for (const l of levels) if (l.size * 2 <= e - s) level = l;
    let min = Infinity, max = -Infinity, sum = 0, n = 0;
    if (!level) {
      for (let i = s; i < e; i++) { const v = data[i]; if (v < min) min = v; if (v > max) max = v; sum += v * v; n++; }
    } else {
      const a = Math.floor(s / level.size), b = Math.min(level.lo.length, Math.ceil(e / level.size));
      for (let i = a; i < b; i++) { if (level.lo[i] < min) min = level.lo[i]; if (level.hi[i] > max) max = level.hi[i]; sum += level.sq[i]; n++; }
    }
    return { min, max, rms: Math.sqrt(sum / n) };
  }

  /** Seconds between labelled ruler marks, so labels stay at least minGap pixels apart. */
  function tickStep(pxPerSec, minGap = 84) {
    const want = minGap / pxPerSec;
    for (const s of [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800]) if (s >= want) return s;
    return Math.ceil(want / 3600) * 3600;
  }
  function tickLabel(t, step) {
    const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
    const whole = Math.floor(t + 1e-6), hours = Math.floor(whole / 3600), min = Math.floor(whole / 60) % 60;
    const sec = (Math.max(0, t - whole) + whole % 60).toFixed(digits).padStart(digits ? digits + 3 : 2, '0');
    return `${hours ? `${hours}:${String(min).padStart(2, '0')}` : min}:${sec}`;
  }

  /** Plays an AudioBuffer from any point. onTick(time) runs every frame while playing. */
  function createPlayer(ctx, { onTick, onState }) {
    let buffer = null, source = null, at = 0, began = 0, frame = 0, grainAt = 0;
    const time = () => (source ? Math.min(buffer.duration, at + ctx.currentTime - began) : at);
    function stop() {
      if (!source) return;
      at = time();
      source.onended = null;
      source.stop();
      source.disconnect();
      source = null;
      cancelAnimationFrame(frame);
    }
    function start() {
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      began = ctx.currentTime;
      source.start(0, at);
      source.onended = () => { stop(); at = buffer.duration; onTick(at); onState(false); };
      const tick = () => { onTick(time()); frame = requestAnimationFrame(tick); };
      tick();
    }
    const api = {
      time,
      get playing() { return !!source; },
      set(next) { api.pause(); buffer = next; at = Math.min(at, next?.duration ?? 0); },
      async play() {
        if (!buffer || source) return;
        await ctx.resume();
        if (source) return;
        if (at >= buffer.duration - 0.01) at = 0;
        start();
        onState(true);
      },
      pause() { if (source) { stop(); onState(false); } },
      seek(t) {
        if (!buffer) return;
        const was = !!source;
        stop();
        at = Math.max(0, Math.min(buffer.duration, t));
        onTick(at);
        if (was) start();
      },
      /** A very short piece of sound while the playhead is dragged. */
      scrub(t) {
        if (!buffer || source || ctx.currentTime < grainAt || t >= buffer.duration) return;
        ctx.resume();
        const grain = ctx.createBufferSource(), gain = ctx.createGain(), now = ctx.currentTime;
        grain.buffer = buffer;
        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(0.8, now + 0.01);
        gain.gain.linearRampToValueAtTime(0, now + 0.08);
        grain.connect(gain).connect(ctx.destination);
        grain.start(now, Math.max(0, t), 0.09);
        grainAt = now + 0.06;
      },
    };
    return api;
  }

  /**
   * The waveform with an overview, a time ruler, a playhead to drag and a selection.
   * colors() gives { wave, played, cursor, text }. Callbacks: onSeek(t), onScrub(t), onSelect(a, b), onZoom(0..1).
   */
  function createView(root, { colors, onSeek, onScrub, onSelect, onZoom }) {
    root.innerHTML = `<canvas class="wv-over" aria-hidden="true"></canvas>
      <div class="wv-main"><canvas class="wv-ruler"></canvas><div class="wv-body"><canvas class="wv-wave"></canvas><canvas class="wv-wave wv-played"></canvas>
        <div class="wv-sel" hidden><i data-edge="a"></i><i data-edge="b"></i></div></div>
        <div class="wv-head" role="slider" tabindex="0" aria-label="Playhead" aria-valuemin="0"><b></b></div></div>`;
    const q = (s) => root.querySelector(s);
    const over = q('.wv-over'), main = q('.wv-main'), ruler = q('.wv-ruler'), body = q('.wv-body');
    const wave = q('.wv-wave'), played = q('.wv-played'), head = q('.wv-head'), selEl = q('.wv-sel');
    let buffer = null, channels = [], levels = [], time = 0, sel = null;
    let zoom = 0, start = 0, width = 0, queued = false;

    const fit = () => width / buffer.duration;
    const most = () => Math.max(fit(), buffer.sampleRate * 2); // Two pixels for each sample.
    const scale = () => fit() * (most() / fit()) ** zoom;
    const x = (t) => (t - start) * scale();
    const clampT = (t) => Math.max(0, Math.min(buffer.duration, t));
    const timeAt = (e) => clampT(start + (e.clientX - main.getBoundingClientRect().left) / scale());
    const clampStart = () => { start = Math.max(0, Math.min(buffer.duration - width / scale(), start)); };

    function size(canvas, h) {
      const dpr = devicePixelRatio || 1;
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(h * dpr);
      const g = canvas.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      return g;
    }
    function drawWave(canvas, h, from, pxPerSec, color) {
      const g = size(canvas, h), rate = buffer.sampleRate, lane = h / channels.length, per = rate / pxPerSec;
      g.fillStyle = g.strokeStyle = color;
      channels.forEach((data, c) => {
        const mid = lane * (c + 0.5), amp = lane / 2 - 2;
        if (per < 1) { // Zoomed in to single samples: draw the line itself.
          g.beginPath();
          const s0 = Math.max(0, Math.floor(from * rate) - 1), s1 = Math.min(data.length - 1, Math.ceil(from * rate + width * per) + 1);
          for (let i = s0; i <= s1; i++) g.lineTo((i / rate - from) * pxPerSec, mid - data[i] * amp);
          g.lineWidth = 1.5; g.stroke();
          return;
        }
        for (let px = 0; px < width; px++) {
          const s = from * rate + px * per;
          if (s >= data.length) break;
          const m = measure(data, levels[c], s, s + per);
          g.globalAlpha = 0.5;
          g.fillRect(px, mid - m.max * amp, 1, Math.max(1, (m.max - m.min) * amp));
          g.globalAlpha = 1;
          g.fillRect(px, mid - m.rms * amp, 1, Math.max(1, m.rms * 2 * amp));
        }
      });
    }
    function drawRuler() {
      const g = size(ruler, 26), pps = scale(), step = tickStep(pps), c = colors();
      g.fillStyle = c.text; g.font = '11px system-ui, sans-serif';
      for (let k = Math.floor(start / step) * 5; k * step / 5 <= start + width / pps; k++) {
        const at = x(k * step / 5), big = k % 5 === 0;
        g.globalAlpha = big ? 0.7 : 0.3;
        g.fillRect(at, big ? 15 : 21, 1, big ? 11 : 5);
        g.globalAlpha = 1;
        if (big) g.fillText(tickLabel(k * step / 5, step), at + 4, 20);
      }
    }
    function drawOverview() {
      const c = colors();
      drawWave(over, 34, 0, fit(), c.wave);
      const g = over.getContext('2d'), a = start * fit(), w = Math.min(width, (width / scale()) * fit());
      g.fillStyle = c.played;
      if (zoom) { g.globalAlpha = 0.18; g.fillRect(a, 0, w, 34); g.globalAlpha = 1; }
    }
    function place() {
      if (!buffer || !width) return;
      const at = x(time);
      head.style.transform = `translateX(${at}px)`;
      head.hidden = at < -1 || at > width + 1;
      head.setAttribute('aria-valuenow', time.toFixed(2));
      head.setAttribute('aria-valuetext', tickLabel(time, 0.01));
      played.style.clipPath = `inset(0 ${Math.max(0, width - at)}px 0 0)`;
      selEl.hidden = !sel;
      if (sel) { selEl.style.left = `${x(sel.start)}px`; selEl.style.width = `${(sel.end - sel.start) * scale()}px`; }
    }
    function draw() {
      queued = false;
      width = main.clientWidth;
      if (!buffer || !width) return;
      clampStart();
      const c = colors(), h = body.clientHeight;
      drawWave(wave, h, start, scale(), c.wave);
      drawWave(played, h, start, scale(), c.played);
      root.style.setProperty('--wv-cursor', c.cursor);
      drawOverview();
      drawRuler();
      place();
    }
    const redraw = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
    new ResizeObserver(redraw).observe(main);

    function setZoom(next, anchor = x(time) >= 0 && x(time) <= width ? time : start + width / scale() / 2) {
      if (!buffer) return;
      const px = x(anchor);
      zoom = Math.max(0, Math.min(1, next));
      start = anchor - px / scale();
      clampStart();
      redraw();
    }
    function select(a, b, tell = true) {
      sel = b - a > 0.0005 ? { start: a, end: b } : null;
      place();
      if (tell) onSelect(sel?.start ?? 0, sel?.end ?? 0);
    }

    /** Follow one pointer until it is released. */
    function track(el, e, move, done) {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const end = (up) => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
        done?.(up);
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    }
    function dragHead(e) {
      if (!buffer || e.button) return;
      const go = (ev) => { const t = timeAt(ev); onSeek(t); onScrub(t); };
      head.focus({ preventScroll: true });
      go(e);
      track(e.currentTarget, e, go);
    }
    head.addEventListener('pointerdown', dragHead);
    ruler.addEventListener('pointerdown', dragHead);
    head.addEventListener('keydown', (e) => {
      const by = { ArrowLeft: -1, ArrowRight: 1, PageDown: -10, PageUp: 10 }[e.key];
      const t = e.key === 'Home' ? 0 : e.key === 'End' ? buffer.duration : by ? time + by * (e.shiftKey ? 0.1 : 1) : null;
      if (t === null) return;
      e.preventDefault(); e.stopPropagation();
      onSeek(clampT(t));
      api.reveal();
    });
    body.addEventListener('pointerdown', (e) => {
      if (!buffer || e.button) return;
      const from = timeAt(e), x0 = e.clientX, edge = e.target.dataset?.edge;
      const fixed = edge === 'a' ? sel.end : edge === 'b' ? sel.start : from;
      let moved = !!edge;
      track(body, e, (ev) => {
        if (!moved && Math.abs(ev.clientX - x0) < 4) return;
        moved = true;
        const t = timeAt(ev);
        select(Math.min(fixed, t), Math.max(fixed, t));
      }, (up) => {
        if (moved || up.type === 'pointercancel') return;
        if (sel && (from < sel.start || from > sel.end)) select(0, 0);
        onSeek(from);
      });
    });
    over.addEventListener('pointerdown', (e) => {
      if (!buffer) return;
      const go = (ev) => { start = (ev.clientX - over.getBoundingClientRect().left) / fit() - width / scale() / 2; clampStart(); redraw(); };
      go(e);
      track(over, e, go);
    });
    main.addEventListener('wheel', (e) => {
      if (!buffer) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        setZoom(zoom - e.deltaY * 0.002, timeAt(e));
        onZoom(zoom);
      } else if (zoom && (e.deltaX || e.shiftKey)) {
        e.preventDefault();
        start += (e.deltaX || e.deltaY) / scale(); clampStart(); redraw();
      }
    }, { passive: false });

    const api = {
      set(next, keepView = false) {
        buffer = next;
        channels = next ? Array.from({ length: next.numberOfChannels }, (_, c) => next.getChannelData(c)) : [];
        levels = channels.map(buildLevels);
        if (!keepView) { zoom = 0; start = 0; }
        time = Math.min(time, next?.duration ?? 0);
        redraw();
      },
      setTime(t, follow = false) {
        time = t;
        if (follow && zoom && (x(t) > width || x(t) < 0)) { start = t; redraw(); return; }
        place();
        if (zoom) redraw();
      },
      reveal() { if (x(time) < 0 || x(time) > width) { start = time - width / scale() / 2; clampStart(); redraw(); } },
      setZoom, select, redraw,
    };
    return api;
  }

  globalThis.Wave = { buildLevels, measure, tickStep, tickLabel, createPlayer, createView };
})();
