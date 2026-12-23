/*
 * Turns a project (timeline.js) into pictures and sound. The preview and the export both use
 * createRenderer, so what plays is what is saved.
 */
(function () {
  'use strict';
  const MB = Mediabunny, T = Timeline, RATE = 48000;
  const media = new Map(); // id -> { id, name, file, kind, track, audio, duration, width, height, fps, ... }

  async function addMedia(file, path = null) {
    const id = T.id('m'), base = { id, name: file.name, file, path };
    if (/^image\//.test(file.type) || /\.(png|jpe?g|webp|gif|avif|svg|bmp)$/i.test(file.name)) {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error(`${file.name} cannot be read as a picture`); });
      const m = { ...base, kind: 'image', bitmap, width: bitmap.width, height: bitmap.height, duration: Infinity, fps: 0 };
      media.set(id, m);
      return m;
    }
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack().catch(() => { throw new Error(`${file.name} is not a video, picture or sound this browser can read`); }), audio = await input.getPrimaryAudioTrack();
    if (!track && !audio) throw new Error(`${file.name} has no picture or sound`);
    const stats = track && await track.computePacketStats(120).catch(() => null);
    const m = {
      ...base, input, track, audio, kind: track ? 'video' : 'sound', duration: await input.computeDuration(),
      width: track?.displayWidth || 0, height: track?.displayHeight || 0, fps: stats?.averagePacketRate || 0,
      vcodec: track?.codec || null, acodec: audio?.codec || null, canDecode: track ? await track.canDecode() : true, canHear: audio ? await audio.canDecode() : false,
    };
    media.set(id, m);
    return m;
  }

  // ---------- Sound in ----------
  const CHUNK = 2, chunks = new Map(), stretched = new Map();
  function chunk(m, n) {
    const key = `${m.id}:${n}`;
    if (chunks.has(key)) { const hit = chunks.get(key); chunks.delete(key); chunks.set(key, hit); return hit; }
    const job = (async () => {
      const rate = m.audio.sampleRate, size = CHUNK * rate, first = n * size, out = Array.from({ length: Math.min(2, m.audio.numberOfChannels) }, () => new Float32Array(size));
      for await (const { buffer, timestamp } of new MB.AudioBufferSink(m.audio).buffers(n * CHUNK, (n + 1) * CHUNK)) {
        const at = Math.round(timestamp * rate) - first;
        out.forEach((d, c) => { const src = buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)), from = Math.max(0, -at), to = Math.min(src.length, size - at); if (to > from) d.set(src.subarray(from, to), at + from); });
      }
      return out;
    })();
    chunks.set(key, job);
    job.catch(() => chunks.delete(key));
    while (chunks.size > 60) chunks.delete(chunks.keys().next().value);
    return job;
  }
  /** { at, rate, channels } covering a to b seconds of a file. */
  async function samples(m, a, b) {
    const n0 = Math.max(0, Math.floor(a / CHUNK)), n1 = Math.max(n0, Math.floor(b / CHUNK)), rate = m.audio.sampleRate, size = CHUNK * rate;
    const list = await Promise.all(Array.from({ length: n1 - n0 + 1 }, (_, i) => chunk(m, n0 + i)));
    if (list.length === 1) return { at: n0 * CHUNK, rate, channels: list[0] };
    return { at: n0 * CHUNK, rate, channels: list[0].map((_, c) => { const d = new Float32Array(size * list.length); list.forEach((l, i) => d.set(l[c], i * size)); return d; }) };
  }
  function atSpeed(m, c) {
    const key = `${m.id}:${c.in.toFixed(3)}:${(c.out ?? c.in + c.dur * c.speed).toFixed(3)}:${c.speed}`;
    if (!stretched.has(key)) {
      const out = c.out ?? c.in + c.dur * c.speed;
      const job = samples(m, c.in, out).then(({ at, rate, channels }) => { const a = Math.round((c.in - at) * rate), b = Math.round((out - at) * rate); return { rate, channels: Sound.stretch(channels.map((d) => d.subarray(a, b)), rate, c.speed) }; });
      stretched.set(key, job);
      job.catch(() => stretched.delete(key));
      while (stretched.size > 12) stretched.delete(stretched.keys().next().value);
    }
    return stretched.get(key);
  }
  /** Mixed stereo sound of the project from `from` for `frames` samples at RATE. */
  async function sound(p, from, frames) {
    const to = from + frames / RATE, wide = p.duck > 0 ? 0.35 : 0.02, heard = [], placed = T.place(p.main);
    placed.forEach(({ clip, start, end, overlap }, i) => {
      const next = placed[i + 1]?.overlap || 0;
      heard.push({ item: clip, start, end, voice: true, cross: (t) => (overlap && t < start + overlap ? Math.sin((Math.PI / 2) * Math.max(0, (t - start) / overlap)) : 1) * (next && t > end - next ? Math.sin((Math.PI / 2) * Math.max(0, (end - t) / next)) : 1) });
    });
    for (const o of p.over) if (o.kind === 'pip') heard.push({ item: o, start: o.start, end: T.endOf(o), voice: true });
    for (const o of p.audio) heard.push({ item: o, start: o.start, end: T.endOf(o), voice: o.role === 'voice' });
    const parts = await Promise.all(heard.map(async ({ item, start, end, voice, cross }) => {
      const m = media.get(item.media);
      if (!m?.audio || !m.canHear || !item.vol || end <= from - wide || start >= to + wide) return null;
      const gain = (t) => Sound.gainAt(item, t - start, end - start) * (cross ? cross(t) : 1), bounds = { from: start, to: end, gain, voice };
      if (item.speed && Math.abs(item.speed - 1) > 1e-3) { const s = await atSpeed(m, item); return { ...bounds, at: start, ...s }; }
      const a = T.sourceTime(item, start, Math.max(start, from - wide)), b = T.sourceTime(item, start, Math.min(end, to + wide)), s = await samples(m, Math.max(0, a - 0.01), b + 0.01);
      return { ...bounds, at: start + s.at - item.in, rate: s.rate, channels: s.channels };
    }));
    return Sound.mix({ from, frames, rate: RATE, parts: parts.filter(Boolean), duck: p.duck });
  }
  const hasSound = (p) => [...p.main, ...p.audio, ...p.over].some((c) => c.vol > 0 && media.get(c.media)?.canHear);

  // ---------- Colour and green screen, on the graphics chip ----------
  const FRAG = `#version 300 es
precision highp float; uniform sampler2D tex; uniform vec4 tone; uniform vec2 more; uniform vec3 key; uniform vec2 edge; uniform bool keyed; in vec2 uv; out vec4 o;
vec2 cc(vec3 c){ return vec2(-0.169*c.r-0.331*c.g+0.5*c.b, 0.5*c.r-0.419*c.g-0.081*c.b); }
void main(){ vec4 s=texture(tex,uv); vec3 c=s.rgb; float a=s.a;
 if(keyed){ float d=distance(cc(c),cc(key)); a*=smoothstep(edge.x,edge.x+edge.y,d); float most=max(key.r,max(key.g,key.b)); if(key.g==most) c.g=min(c.g,max(c.r,c.b)); else if(key.b==most) c.b=min(c.b,max(c.r,c.g)); }
 c=c*(1.0+tone.x); c=(c-0.5)*(1.0+tone.y)+0.5; float l=dot(c,vec3(0.2126,0.7152,0.0722)); c=mix(vec3(l),c,1.0+tone.z); c+=vec3(0.12,0.02,-0.12)*tone.w; c=mix(c,c*0.86+0.09,more.x); vec2 q=uv-0.5; c*=1.0-more.y*smoothstep(0.25,0.75,length(q));
 c=clamp(c,0.0,1.0); o=vec4(c*a,a); }`;
  let gl = null, where = null;
  function graded(src, w, h, look, key) {
    if (!gl) {
      const c = document.createElement('canvas');
      gl = c.getContext('webgl2', { premultipliedAlpha: true, alpha: true });
      if (!gl) throw new Error('Colour changes need WebGL2, which this browser does not offer');
      const prog = gl.createProgram();
      for (const [type, code] of [[gl.VERTEX_SHADER, '#version 300 es\nout vec2 uv; void main(){ vec2 p=vec2(gl_VertexID&1,gl_VertexID>>1); uv=vec2(p.x,1.0-p.y); gl_Position=vec4(p*2.0-1.0,0,1); }'], [gl.FRAGMENT_SHADER, FRAG]]) { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(prog, s); }
      gl.linkProgram(prog); gl.useProgram(prog);
      where = Object.fromEntries(['tone', 'more', 'key', 'edge', 'keyed'].map((n) => [n, gl.getUniformLocation(prog, n)]));
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    }
    const c = gl.canvas, l = look || {};
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    gl.viewport(0, 0, w, h);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.uniform4f(where.tone, l.bright || 0, l.contrast || 0, l.sat || 0, l.warm || 0);
    gl.uniform2f(where.more, l.fade || 0, l.vig || 0);
    gl.uniform1i(where.keyed, key ? 1 : 0);
    if (key) { gl.uniform3f(where.key, ...[1, 3, 5].map((i) => parseInt(key.color.slice(i, i + 2), 16) / 255)); gl.uniform2f(where.edge, key.near, key.soft); }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return c;
  }

  // ---------- Pictures ----------
  /** Reads frames of one item in order, starting again only after a jump. */
  function reader(m, maxH) {
    const small = maxH && m.height > maxH, sink = new MB.CanvasSink(m.track, { poolSize: 4, ...(small ? { height: Math.round(maxH / 2) * 2 } : {}) });
    let it = null, cur = null, next = null, chain = Promise.resolve();
    async function get(t) {
      const start = cur?.timestamp ?? Infinity;
      if (!it || t < start - 1e-3 || t > (next?.timestamp ?? start) + 1.2) {
        await it?.return?.();
        it = sink.canvases(Math.max(0, t)); cur = (await it.next()).value || null; next = cur && ((await it.next()).value || null);
        if (!cur) { cur = await sink.getCanvas(Math.max(0, m.duration - 0.01)); next = null; }
      }
      while (next && next.timestamp <= t + 1e-3) { cur = next; next = (await it.next()).value || null; }
      return cur?.canvas || null;
    }
    return { frame(t) { const job = chain.then(() => get(t)); chain = job.catch(() => {}); return job; }, close() { chain.then(() => it?.return?.()).catch(() => {}); it = null; } };
  }
  function createRenderer({ maxHeight = 0 } = {}) {
    const readers = new Map(), pads = [0, 1].map(() => document.createElement('canvas')), tiny = document.createElement('canvas'), steps = [];
    async function frameFor(item, t) {
      const m = media.get(item.media);
      if (!m) return null;
      if (m.kind === 'image') return { pic: m.bitmap, w: m.width, h: m.height };
      if (m.kind !== 'video' || !m.canDecode) return null;
      let r = readers.get(item.id);
      if (r?.m !== m) { r?.close(); r = { m, ...reader(m, maxHeight) }; readers.set(item.id, r); }
      const pic = await r.frame(Math.min(t, Math.max(0, m.duration - 1e-3)));
      return pic && { pic, w: pic.width, h: pic.height };
    }
    function drawClip(g, W, H, c, f, t, length) {
      g.fillStyle = c.type === 'color' ? c.color : '#0000';
      g.fillRect(0, 0, W, H);
      if (!f) return;
      const turned = c.rot % 180 !== 0, fw = turned ? f.h : f.w, fh = turned ? f.w : f.h, k = (c.fit === 'cover' ? Math.max(W / fw, H / fh) : Math.min(W / fw, H / fh));
      const pic = c.look || c.key ? graded(f.pic, f.w, f.h, c.look, c.key) : f.pic;
      const put = (ctx, w, h, scale, zoom, px, py) => { ctx.save(); ctx.translate(w / 2 + px * w, h / 2 + py * h); ctx.rotate((c.rot * Math.PI) / 180); ctx.scale(scale * zoom * (c.flip ? -1 : 1), scale * zoom); ctx.drawImage(pic, -f.w / 2, -f.h / 2); ctx.restore(); };
      if (c.fit === 'blur') {
        // Halved step by step, then enlarged in two steps, which leaves a smooth blur without blocks.
        const size = (c2, w) => { c2.width = w; c2.height = Math.max(2, Math.round((w * H) / W)); const q = c2.getContext('2d'); q.imageSmoothingQuality = 'high'; return q; };
        const q = size(tiny, 384); put(q, tiny.width, tiny.height, Math.max(tiny.width / fw, tiny.height / fh), 1.1, 0, 0); q.fillStyle = '#0004'; q.fillRect(0, 0, tiny.width, tiny.height);
        let from = tiny;
        [192, 96, 48, 24, 96].forEach((w, i) => { const c2 = steps[i] ||= document.createElement('canvas'); size(c2, w).drawImage(from, 0, 0, c2.width, c2.height); from = c2; });
        g.imageSmoothingQuality = 'high'; g.drawImage(from, 0, 0, W, H);
      }
      // A slow push in or out keeps still pictures alive.
      const drift = c.move ? 1 + 0.12 * (c.move === 'in' ? t / length : 1 - t / length) : 1;
      put(g, W, H, k, c.zoom * drift, c.px, c.py);
    }
    function join(g, W, H, [a, b], type, m) {
      const e = m * m * (3 - 2 * m);
      if (type === 'black') { g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.globalAlpha = Math.abs(1 - 2 * m); g.drawImage(m < 0.5 ? a : b, 0, 0); g.globalAlpha = 1; return; }
      if (type === 'push') { g.drawImage(a, -W * e, 0); g.drawImage(b, W * (1 - e), 0); return; }
      g.drawImage(a, 0, 0);
      g.save();
      if (type === 'slide') g.translate(W * (1 - e), 0);
      else if (type === 'wipe') { g.beginPath(); g.rect(0, 0, W * e, H); g.clip(); }
      else if (type === 'circle') { g.beginPath(); g.arc(W / 2, H / 2, (Math.hypot(W, H) / 2) * e, 0, 7); g.clip(); }
      else if (type === 'zoom') { g.globalAlpha = e; g.translate(W / 2, H / 2); g.scale(1.4 - 0.4 * e, 1.4 - 0.4 * e); g.translate(-W / 2, -H / 2); }
      else g.globalAlpha = m;
      g.drawImage(b, 0, 0);
      g.restore();
    }
    /** Draws the project at time t onto a W × H canvas. */
    async function draw(g, W, H, p, t, { wm = null, settled = null } = {}) {
      const { clips, mix } = T.at(p, t), tops = p.over.filter((o) => t >= o.start - 1e-6 && t < T.endOf(o)), pips = tops.filter((o) => o.kind === 'pip');
      const near = new Set([...clips.map((x) => x.clip.id), ...pips.map((o) => o.id)]);
      for (const [key, r] of readers) if (!near.has(key)) { r.close(); readers.delete(key); }
      const [main, small] = await Promise.all([Promise.all(clips.map((x) => frameFor(x.clip, T.sourceTime(x.clip, x.start, t)))), Promise.all(pips.map((o) => frameFor(o, o.in + (t - o.start) * o.speed)))]);
      // From here on nothing waits, so a frame is never shown half drawn.
      g.globalAlpha = 1; g.fillStyle = p.bg; g.fillRect(0, 0, W, H);
      const one = (ctx, i) => { const { clip: c, start, end } = clips[i]; ctx.globalAlpha = Math.min(1, c.fadeIn ? (t - start) / c.fadeIn : 1, c.fadeOut ? (end - t) / c.fadeOut : 1); if (ctx.globalAlpha > 0.999) return drawClip(ctx, W, H, c, main[i], t - start, end - start); const q = pads[i]; if (q.width !== W || q.height !== H) { q.width = W; q.height = H; } const s = q.getContext('2d'); s.clearRect(0, 0, W, H); drawClip(s, W, H, c, main[i], t - start, end - start); ctx.drawImage(q, 0, 0); ctx.globalAlpha = 1; };
      if (clips.length === 1) one(g, 0);
      else if (clips.length === 2) {
        clips.forEach((x, i) => { const q = pads[i]; if (q.width !== W || q.height !== H) { q.width = W; q.height = H; } const s = q.getContext('2d'); s.globalAlpha = 1; s.fillStyle = p.bg; s.fillRect(0, 0, W, H); drawClip(s, W, H, x.clip, main[i], t - x.start, x.end - x.start); });
        join(g, W, H, pads, clips[1].clip.trans.type, mix);
      }
      for (const o of tops) {
        // While editing, the selected item is shown as it looks once it has arrived.
        const m = o.id === settled ? { alpha: 1, dx: 0, dy: 0, scale: 1 } : T.motion(o, t);
        if (o.kind === 'card') Cards.draw(g, W, H, o, { t: t - o.start, dur: T.len(o), m, total: T.total(p), now: t });
        else if (o.kind === 'pip') drawPip(g, W, H, o, small[pips.indexOf(o)], m);
        else { const l = o.kind === 'caption' ? captionLayer(p, o) : o.layer; Layers.draw(g, W, H, [{ ...l, x: l.x + m.dx, y: l.y + m.dy, opacity: (l.opacity ?? 1) * m.alpha, ...(m.scale !== 1 ? { size: l.size * m.scale, w: l.w * m.scale, h: l.h * m.scale } : {}) }]); }
      }
      if (wm) Watermark.draw(g, W, H, wm);
    }
    function drawPip(g, W, H, o, f, m) {
      if (!f) return;
      const b = pipBox(o, W, H), pic = o.look || o.key ? graded(f.pic, f.w, f.h, o.look, o.key) : f.pic, sq = Math.min(f.w, f.h);
      g.save();
      g.globalAlpha = (o.opacity ?? 1) * m.alpha;
      g.translate(b.cx + m.dx * W, b.cy + m.dy * H); g.rotate(((o.rot || 0) * Math.PI) / 180); g.scale(m.scale * (o.flip ? -1 : 1), m.scale);
      if (o.shape !== 'plain') { g.beginPath(); o.shape === 'circle' ? g.arc(0, 0, b.w / 2, 0, 7) : g.roundRect(-b.w / 2, -b.h / 2, b.w, b.h, b.w * 0.05); if (o.border) { g.lineWidth = W * 0.006; g.strokeStyle = o.border; g.stroke(); } g.clip(); }
      o.shape === 'circle' ? g.drawImage(pic, (f.w - sq) / 2, (f.h - sq) / 2, sq, sq, -b.w / 2, -b.h / 2, b.w, b.h) : g.drawImage(pic, -b.w / 2, -b.h / 2, b.w, b.h);
      g.restore();
    }
    return { draw, close() { for (const r of readers.values()) r.close(); readers.clear(); } };
  }
  function pipBox(o, W, H) { const m = media.get(o.media), w = o.w * W; return { cx: o.x * W, cy: o.y * H, w, h: o.shape === 'circle' || !m?.width ? w : (w * m.height) / m.width }; }
  const captionLayer = (p, o) => ({ type: 'text', id: o.id, x: 0.5, y: 0.9, size: p.h > p.w ? 0.06 : 0.036, font: 'Clean', color: '#ffffff', bg: '#000000b3', outline: null, ...p.captions, text: o.text });

  // ---------- Export ----------
  /**
   * run({ project, from, to, w, h, fps, format: { make, video, audio }, bitrate, audioBitrate, mute, wm, tags, onProgress })
   * resolves to an ArrayBuffer. cancel() stops it.
   */
  function exporter() {
    let stop = false, output = null;
    return {
      cancel() { stop = true; },
      async run({ project: p, from, to, w, h, fps, format, bitrate, audioBitrate = 192000, mute, wm, tags, gain = 1, onProgress }) {
        const renderer = createRenderer(), canvas = document.createElement('canvas'), secs = to - from;
        canvas.width = w; canvas.height = h;
        const g = canvas.getContext('2d', { alpha: false }), video = format.video ? await MB.getFirstEncodableVideoCodec(format.video, { width: w, height: h }) : null;
        if (format.video && !video) throw new Error('This browser cannot make this kind of video at this size');
        const audio = mute || !hasSound(p) ? null : await MB.getFirstEncodableAudioCodec(format.audio, { numberOfChannels: 2, sampleRate: RATE });
        if (!video && !audio) throw new Error('There is no sound to save');
        output = new MB.Output({ format: format.make(), target: new MB.BufferTarget() });
        const vs = video && new MB.CanvasSource(canvas, { codec: video, bitrate, keyFrameInterval: 2 }), as = audio && new MB.AudioBufferSource({ codec: audio, bitrate: audioBitrate });
        if (vs) output.addVideoTrack(vs, { frameRate: fps });
        if (as) output.addAudioTrack(as);
        if (tags) output.setMetadataTags(tags);
        await output.start();
        const frames = vs ? Math.max(1, Math.round(secs * fps)) : 0, all = Math.round(secs * RATE);
        let done = 0;
        const hear = async (until) => {
          while (as && done < Math.min(all, until)) {
            const n = Math.min(RATE, all - done), ch = await sound(p, from + done / RATE, n), buf = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: RATE });
            ch.forEach((d, c) => { for (let i = 0; i < n; i++) d[i] = Math.max(-1, Math.min(1, d[i] * gain)); buf.copyToChannel(d, c); });
            await as.add(buf);
            done += n;
            if (!vs) onProgress?.(done / all);
            if (stop) return;
          }
        };
        try {
          for (let i = 0; i < frames && !stop; i++) {
            const t = i / fps;
            await hear((t + 0.5) * RATE);
            await renderer.draw(g, w, h, p, Math.min(from + t, to - 1e-4), { wm });
            await vs.add(t, 1 / fps);
            onProgress?.((i + 1) / frames);
          }
          if (!stop) await hear(all);
          if (stop) { await output.cancel(); throw Object.assign(new Error('Canceled'), { canceled: true }); }
          await output.finalize();
          return output.target.buffer;
        } finally { renderer.close(); }
      },
    };
  }

  // ---------- Pictures for the timeline ----------
  async function thumbs(m, onDone) {
    if (m.thumbs || m.kind === 'sound') return;
    m.thumbs = [];
    if (m.kind === 'image') { const c = document.createElement('canvas'); c.height = 56; c.width = Math.max(1, Math.round((56 * m.width) / m.height)); c.getContext('2d').drawImage(m.bitmap, 0, 0, c.width, c.height); m.thumbs.push({ t: 0, c }); return onDone(); }
    if (!m.canDecode) return;
    const n = Math.max(1, Math.min(60, Math.ceil(m.duration))), sink = new MB.CanvasSink(m.track, { height: 56 });
    let i = 0;
    for await (const w of sink.canvasesAtTimestamps(Array.from({ length: n }, (_, k) => ((k + 0.5) / n) * m.duration))) { if (w) m.thumbs.push({ t: ((i + 0.5) / n) * m.duration, c: w.canvas }); if (++i % 8 === 0) onDone(); }
    onDone();
  }
  /** Loudest sample in every fiftieth of a second. */
  async function peaks(m, onDone) {
    if (m.peaks || !m.canHear) return;
    m.peaks = new Float32Array(Math.ceil(m.duration * 50) + 1);
    let n = 0;
    for await (const { buffer, timestamp } of new MB.AudioBufferSink(m.audio).buffers()) {
      const d = buffer.getChannelData(0), r = buffer.sampleRate;
      for (let i = 0; i < d.length; i += 4) { const k = Math.floor((timestamp + i / r) * 50), v = Math.abs(d[i]); if (v > (m.peaks[k] ?? Infinity)) m.peaks[k] = v; }
      if (++n % 400 === 0) onDone();
    }
    onDone();
  }

  globalThis.Engine = { RATE, media, addMedia, createRenderer, exporter, sound, hasSound, pipBox, captionLayer, thumbs, peaks };
})();
