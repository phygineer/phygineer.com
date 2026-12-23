// Video Studio: trims and converts video with Mediabunny (WebCodecs, hardware encoders).
(() => {
  'use strict';
  const { $, $$, h, icon, toast, pick, onDrop, download, fmtBytes, fmtTime, baseName, host, progress } = Studio;
  const MB = Mediabunny;
  try { MB.registerMp3Encoder(); } catch { /* MP3 output stays off */ }

  const ACCEPT = 'video/*,.mp4,.mov,.m4v,.webm,.mkv,.ts';
  const video = $('#video');

  // ---------- State ----------
  let file = null, input = null, info = null, url = null;
  let inT = 0, outT = 0;
  const opts = { format: 'mp4', rotate: 0, wm: null };
  let running = null; // the Conversion while exporting

  // ---------- Loading ----------
  async function load(f) {
    progress(true);
    try {
      const inp = new MB.Input({ source: new MB.BlobSource(f), formats: MB.ALL_FORMATS });
      const vt = await inp.getPrimaryVideoTrack();
      if (!vt) throw new Error(`${f.name} has no video`);
      const at = await inp.getPrimaryAudioTrack();
      const duration = await inp.computeDuration();
      const stats = await vt.computePacketStats(120).catch(() => null);
      input?.dispose?.();
      input = inp; file = f;
      info = {
        duration, width: vt.displayWidth, height: vt.displayHeight, fps: stats?.averagePacketRate || 0,
        vcodec: vt.codec, acodec: at?.codec || null, hasAudio: !!at, canDecode: await vt.canDecode(), track: vt,
      };
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(f);
      video.src = url;
      inT = 0; outT = duration;
      $('#name').value = baseName(f.name).replace(/-edited$/, '') + '-edited';
      render();
      filmstrip();
      if (!info.canDecode) toast('This browser cannot decode this video codec, so it can only be trimmed without changes.', 'error');
    } catch (err) {
      toast('Could not open: ' + (err?.message || err), 'error');
    } finally {
      progress(null);
    }
  }
  const openPicker = async () => { const [f] = await pick({ accept: ACCEPT }); if (f) load(f); };
  $('#open').onclick = openPicker;
  $('#add').onclick = openPicker;
  onDrop(([f]) => load(f), { accept: ACCEPT, label: 'Drop a video to open it' });
  host.onOpen((f) => load(f));
  Studio.useLibrary({
    accept: ['mp4', 'webm', 'mov', 'm4v', 'mkv', 'png', 'mp3', 'm4a'],
    async open(f) {
      if (!/^video\//.test(f.type) && !/\.(mp4|webm|mov|m4v|mkv)$/i.test(f.name)) throw new Error('Open pictures and audio in their own studio');
      await load(f);
    },
    close() { video.removeAttribute('src'); video.load(); info = null; render(); },
    onRename: (name) => { $('#name').value = name; PhyTitlebar.refresh(); },
  });

  // ---------- UI ----------
  const CODEC_NAMES = { avc: 'H.264', hevc: 'H.265', vp8: 'VP8', vp9: 'VP9', av1: 'AV1', aac: 'AAC', opus: 'Opus', mp3: 'MP3', vorbis: 'Vorbis', flac: 'FLAC', ac3: 'AC-3', eac3: 'E-AC-3' };
  function render() {
    const has = !!info;
    $('#empty').hidden = has;
    Studio.needsDoc(has);
    $('#player').hidden = $('#side').hidden = $('#snapshot').hidden = !has;
    $('#work').classList.toggle('no-side', !has);
    if (!has) return;
    $('#i-len').textContent = fmtTime(info.duration);
    $('#i-res').textContent = `${info.width} × ${info.height}`;
    $('#i-fps').textContent = info.fps ? info.fps.toFixed(info.fps % 1 ? 2 : 0) + ' fps' : '–';
    $('#i-codec').textContent = [info.vcodec, info.acodec].filter(Boolean).map((c) => CODEC_NAMES[c] || c).join(' + ') || '–';
    $('#i-size').textContent = fmtBytes(file.size);
    for (const o of $('#res').options) o.disabled = +o.value > 0 && +o.value > Math.min(info.width, info.height);
    placeTrim();
    estimate();
    drawOverlay();
  }
  // The watermark over the player, at the same place and size as in the exported video.
  function drawOverlay() {
    const c = $('#overlay'), box = video.getBoundingClientRect(), home = video.parentElement.getBoundingClientRect(), k = devicePixelRatio || 1;
    c.hidden = !info || !opts.wm;
    if (c.hidden) return;
    Object.assign(c.style, { left: `${box.left - home.left}px`, top: `${box.top - home.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    c.width = Math.max(1, box.width * k); c.height = Math.max(1, box.height * k);
    Watermark.draw(c.getContext('2d'), c.width, c.height, opts.wm);
  }
  new ResizeObserver(drawOverlay).observe(video);
  const wmUi = Studio.useWatermark({ mount: $('#wm-sec'), get: () => opts.wm, set(m) { opts.wm = m; drawOverlay(); } });
  function placeTrim() {
    if (!info) return;
    const d = info.duration || 1, l = (inT / d) * 100, r = (outT / d) * 100;
    $('#dim-l').style.width = l + '%';
    $('#dim-r').style.width = 100 - r + '%';
    Object.assign($('#trim').style, { left: l + '%', width: r - l + '%' });
    $('#t-range').textContent = `${fmtTime(inT)} – ${fmtTime(outT)} · ${fmtTime(outT - inT, true)} selected`;
    estimate();
  }
  async function filmstrip() {
    const box = $('#frames');
    box.replaceChildren();
    if (!info.canDecode) return;
    const n = Math.max(6, Math.min(16, Math.round(box.clientWidth / 90)));
    const sink = new MB.CanvasSink(info.track, { height: 96, fit: 'cover' });
    const times = Array.from({ length: n }, (_, i) => ((i + 0.5) / n) * info.duration);
    const mine = file;
    for await (const wrapped of sink.canvasesAtTimestamps(times)) {
      if (mine !== file) return;
      const c = document.createElement('canvas');
      const src = wrapped?.canvas;
      c.width = src?.width || 160; c.height = src?.height || 96;
      if (src) c.getContext('2d').drawImage(src, 0, 0);
      box.append(c);
    }
  }

  // Timeline: click to seek, drag the grips to trim.
  const tl = $('#timeline');
  const timeAt = (x) => { const r = tl.getBoundingClientRect(); return Math.max(0, Math.min(1, (x - r.left) / r.width)) * info.duration; };
  tl.addEventListener('pointerdown', (e) => {
    if (!info) return;
    const grip = e.target.dataset.g;
    tl.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const t = timeAt(ev.clientX);
      if (grip === 'in') { inT = Math.min(t, outT - 0.1); video.currentTime = inT; }
      else if (grip === 'out') { outT = Math.max(t, inT + 0.1); video.currentTime = outT; }
      else video.currentTime = t;
      placeTrim();
    };
    move(e);
    const up = () => { tl.removeEventListener('pointermove', move); tl.removeEventListener('pointerup', up); };
    tl.addEventListener('pointermove', move);
    tl.addEventListener('pointerup', up);
  });
  video.addEventListener('timeupdate', () => {
    if (!info) return;
    $('#t-now').textContent = fmtTime(video.currentTime, true);
    $('#head').style.left = (video.currentTime / info.duration) * 100 + '%';
    if (!video.paused && video.currentTime >= outT) { video.pause(); video.currentTime = outT; }
  });
  video.addEventListener('play', () => $('#play').replaceChildren(icon('pause')));
  video.addEventListener('pause', () => $('#play').replaceChildren(icon('play')));
  $('#play').onclick = () => {
    if (video.paused) { if (video.currentTime < inT || video.currentTime >= outT - 0.05) video.currentTime = inT; video.play(); } else video.pause();
  };
  $('#set-in').onclick = () => { inT = Math.min(video.currentTime, outT - 0.1); placeTrim(); };
  $('#set-out').onclick = () => { outT = Math.max(video.currentTime, inT + 0.1); placeTrim(); };
  $('#reset-trim').onclick = () => { inT = 0; outT = info.duration; placeTrim(); };

  $('#fmt').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    opts.format = b.dataset.f;
    $$('#fmt button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    const audioOnly = opts.format === 'mp3' || opts.format === 'm4a';
    $$('[data-video]').forEach((el) => { el.hidden = audioOnly; });
    estimate();
  });
  $('#rotate').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    opts.rotate = +b.dataset.r;
    $$('#rotate button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    video.style.transform = opts.rotate ? `rotate(${opts.rotate}deg)` : '';
    drawOverlay();
  });
  for (const id of ['#res', '#quality', '#fps', '#mute']) $(id).addEventListener('change', estimate);

  // Rough size: bits per pixel per frame by quality, plus audio.
  const BPP = { 'very-high': 0.16, high: 0.1, medium: 0.06, low: 0.035 };
  function target(set = readSettings()) {
    const short = Math.min(info.width, info.height);
    const k = set.height && set.height < short ? set.height / short : 1;
    return { w: Math.round(info.width * k / 2) * 2, h: Math.round(info.height * k / 2) * 2 };
  }
  function estimate() {
    if (!info) return;
    const s = readSettings(), secs = outT - inT;
    if (s.audioOnly) { $('#estimate').textContent = `About ${fmtBytes(secs * 192000 / 8)} of audio.`; return; }
    const { w, h: hh } = target(s);
    const fps = s.fps || info.fps || 30;
    const vbits = w * hh * fps * BPP[s.quality] * (s.format === 'webm' ? 0.8 : 1);
    const abits = s.mute || !info.hasAudio ? 0 : 128000;
    $('#estimate').textContent = `${w} × ${hh} · about ${fmtBytes(((vbits + abits) * secs) / 8)} (estimate).`;
  }
  function readSettings() {
    return {
      format: opts.format, audioOnly: opts.format === 'mp3' || opts.format === 'm4a',
      height: +$('#res').value, quality: $('#quality').value, fps: +$('#fps').value,
      mute: $('#mute').checked, rotate: opts.rotate,
    };
  }

  // ---------- Export ----------
  const QUALITY = { 'very-high': MB.QUALITY_VERY_HIGH, high: MB.QUALITY_HIGH, medium: MB.QUALITY_MEDIUM, low: MB.QUALITY_LOW };
  const FORMATS = {
    mp4: { ext: 'mp4', mime: 'video/mp4', make: () => new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), video: ['avc', 'hevc', 'vp9', 'av1'], audio: ['aac', 'opus'] },
    webm: { ext: 'webm', mime: 'video/webm', make: () => new MB.WebMOutputFormat(), video: ['vp9', 'vp8', 'av1'], audio: ['opus', 'vorbis'] },
    mp3: { ext: 'mp3', mime: 'audio/mpeg', make: () => new MB.Mp3OutputFormat(), audio: ['mp3'] },
    m4a: { ext: 'm4a', mime: 'audio/mp4', make: () => new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), audio: ['aac'] },
  };
  /** Draws the watermark on every frame. */
  function stamp() {
    const c = new OffscreenCanvas(2, 2), g = c.getContext('2d');
    return (sample) => {
      const w = sample.displayWidth, hgt = sample.displayHeight;
      if (c.width !== w || c.height !== hgt) { c.width = w; c.height = hgt; }
      sample.draw(g, 0, 0, w, hgt);
      Watermark.draw(g, w, hgt, opts.wm);
      return c;
    };
  }
  async function convert(set, start = inT, end = outT, onProgress) {
    const f = FORMATS[set.format];
    const output = new MB.Output({ format: f.make(), target: new MB.BufferTarget() });
    const videoCodec = f.video ? await MB.getFirstEncodableVideoCodec(f.video, target(set)) : null;
    const audioCodec = await MB.getFirstEncodableAudioCodec(f.audio);
    if (f.video && !videoCodec) throw new Error(`This browser cannot make ${set.format.toUpperCase()} video`);
    if (set.audioOnly && !info.hasAudio) throw new Error('This video has no sound');
    const size = target(set);
    const conv = await MB.Conversion.init({
      input,
      output,
      trim: { start, end },
      video: set.audioOnly ? { discard: true } : {
        codec: videoCodec,
        bitrate: QUALITY[set.quality],
        ...(size.h !== info.height || size.w !== info.width ? { width: size.w, height: size.h, fit: 'contain' } : {}),
        ...(set.rotate ? { rotate: set.rotate } : {}),
        ...(set.fps ? { frameRate: set.fps } : {}),
        ...(opts.wm ? { process: stamp() } : {}),
      },
      audio: set.mute || !audioCodec ? { discard: true } : { codec: audioCodec, bitrate: set.audioOnly ? 192000 : 128000 },
    });
    if (!conv.isValid) {
      const why = conv.discardedTracks.map((d) => d.reason).join(', ');
      throw new Error('This video cannot be converted here' + (why ? ` (${why})` : ''));
    }
    running = conv;
    conv.onProgress = (p) => onProgress?.(p);
    try {
      await conv.execute();
    } finally {
      running = null;
    }
    return new Blob([output.target.buffer], { type: f.mime });
  }
  const outName = () => ($('#name').value.trim() || 'video').replace(/[\\/:*?"<>|]+/g, '_');
  $('#export').onclick = async () => {
    if (!info) return;
    const set = readSettings();
    $('#export').disabled = true;
    $('#cancel').hidden = false;
    progress(0);
    const t0 = performance.now();
    try {
      const blob = await convert(set, inT, outT, (p) => {
        progress(p);
        const left = p > 0.02 ? ((performance.now() - t0) / p) * (1 - p) / 1000 : 0;
        $('#export').textContent = `Exporting ${Math.round(p * 100)}%` + (left ? ` · ${fmtTime(left)} left` : '');
      });
      await Studio.output(blob, `${outName()}.${FORMATS[set.format].ext}`);
    } catch (err) {
      if (!(err instanceof MB.ConversionCanceledError)) { console.error(err); toast(err.message || String(err), 'error'); }
    } finally {
      progress(null);
      $('#export').disabled = false;
      $('#export').replaceChildren(icon('save'), 'Export');
      $('#cancel').hidden = true;
    }
  };
  $('#cancel').onclick = () => running?.cancel();

  async function frameBlob(t, type = 'image/png') {
    const c = document.createElement('canvas');
    if (info.canDecode) {
      const w = await new MB.CanvasSink(info.track, {}).getCanvas(t);
      if (!w) throw new Error('No frame at that time');
      c.width = w.canvas.width; c.height = w.canvas.height;
      c.getContext('2d').drawImage(w.canvas, 0, 0);
    } else {
      c.width = video.videoWidth; c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0);
    }
    return new Promise((r) => c.toBlob(r, type, 0.92));
  }
  $('#snapshot').onclick = async () => {
    const t = video.currentTime;
    await Studio.output(await frameBlob(t), `${baseName(file.name)}-${fmtTime(t).replace(':', '.')}.png`, { document: false });
  };

  addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select') || !info) return;
    if (e.code === 'Space') { e.preventDefault(); $('#play').click(); }
    else if (e.key === 'i') $('#set-in').click();
    else if (e.key === 'o') $('#set-out').click();
    else if (e.key === 'ArrowLeft') video.currentTime = Math.max(0, video.currentTime - (e.shiftKey ? 1 : 1 / (info.fps || 30)));
    else if (e.key === 'ArrowRight') video.currentTime = Math.min(info.duration, video.currentTime + (e.shiftKey ? 1 : 1 / (info.fps || 30)));
  });
  addEventListener('resize', () => info && filmstrip());
  Studio.useFileInfo({ file: () => file, onSaved(saved) { file = saved; render(); } });
  render();

  // ---------- Agent tools (see mcp.json) ----------
  const need = () => { if (!info) throw new Error('No video is open. Use open first.'); return info; };
  const describe = () => info && {
    name: file.name, seconds: +info.duration.toFixed(3), width: info.width, height: info.height, fps: +info.fps.toFixed(2),
    video_codec: info.vcodec, audio_codec: info.acodec, bytes: file.size, trim: { start: +inT.toFixed(3), end: +outT.toFixed(3) },
  };
  Studio.tools({
    describe: () => ({ video: describe() }),
    async open({ path }) { await load(await Studio.fileArg(path)); return describe(); },
    async frame({ time = 0, width = 800 }) {
      need();
      const blob = await frameBlob(Math.max(0, Math.min(info.duration, +time)));
      const bmp = await createImageBitmap(blob);
      const k = Math.min(1, width / bmp.width), c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      return { time, image: await Studio.blobToDataUrl(await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85))) };
    },
    set_trim({ start = 0, end }) {
      need();
      const e = end == null ? info.duration : +end;
      if (!(start >= 0 && e <= info.duration + 0.01 && e > start)) throw new Error(`Times must be within 0–${info.duration.toFixed(2)} s`);
      inT = +start; outT = Math.min(e, info.duration);
      video.currentTime = inT;
      placeTrim();
      return describe();
    },
    async watermark(input) { opts.wm = await Studio.markFrom(input); wmUi.sync(); drawOverlay(); return { watermark: opts.wm }; },
    async export({ format = 'mp4', start, end, height = 0, quality = 'high', fps = 0, mute = false, rotate = 0, name }) {
      need();
      if (!FORMATS[format]) throw new Error('format must be mp4, webm, mp3 or m4a');
      const set = { format, audioOnly: format === 'mp3' || format === 'm4a', height, quality, fps, mute, rotate };
      const blob = await convert(set, start ?? inT, end ?? outT);
      const fileOut = `${String(name || outName()).replace(/\.[a-z0-9]+$/i, '')}.${FORMATS[format].ext}`;
      try {
        return await Studio.saveResult(blob, fileOut);
      } catch (err) {
        download(blob, fileOut);
        return { name: fileOut, size: blob.size, saved_to_files: false, note: `Too large for Files (${err.message}); offered as a download instead.` };
      }
    },
  });
})();
