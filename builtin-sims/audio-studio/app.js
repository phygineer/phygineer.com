// Audio Studio: edits an AudioBuffer, shows it with WaveSurfer, encodes with Mediabunny (WebCodecs).
(() => {
  'use strict';
  const { $, $$, h, icon, toast, task, pick, onDrop, download, fmtBytes, fmtTime, baseName, host } = Studio;
  const MB = Mediabunny;
  const { WaveSurfer, RegionsPlugin } = WS;
  try { MB.registerMp3Encoder(); } catch { /* MP3 stays off if the encoder cannot start */ }

  const ACCEPT = 'audio/*,video/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.opus,.webm,.mp4,.mov,.mkv';
  const ctx = new (window.AudioContext || window.webkitAudioContext)();

  // ---------- State ----------
  let buffer = null;      // current AudioBuffer
  let fileName = 'audio';
  const undoStack = [], redoStack = [];
  let selection = null;   // { start, end } seconds
  let mediaUrl = null;

  // ---------- Buffer helpers ----------
  const make = (channels, length, rate) => new AudioBuffer({ numberOfChannels: channels, length: Math.max(1, length), sampleRate: rate });
  function slice(buf, a, b) {
    const s = Math.max(0, Math.floor(a * buf.sampleRate)), e = Math.min(buf.length, Math.floor(b * buf.sampleRate));
    const out = make(buf.numberOfChannels, e - s, buf.sampleRate);
    for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(s, e), c);
    return out;
  }
  function concat(a, b) {
    const out = make(a.numberOfChannels, a.length + b.length, a.sampleRate);
    for (let c = 0; c < a.numberOfChannels; c++) { out.copyToChannel(a.getChannelData(c), c); out.copyToChannel(b.getChannelData(c), c, a.length); }
    return out;
  }
  function copy(buf) {
    const out = make(buf.numberOfChannels, buf.length, buf.sampleRate);
    for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c), c);
    return out;
  }
  // Apply fn(sampleValue, timeFraction) over [a, b) seconds on a copy.
  function mapRange(buf, a, b, fn) {
    const out = copy(buf);
    const s = Math.max(0, Math.floor(a * buf.sampleRate)), e = Math.min(buf.length, Math.floor(b * buf.sampleRate));
    const n = Math.max(1, e - s);
    for (let c = 0; c < out.numberOfChannels; c++) {
      const d = out.getChannelData(c);
      for (let i = s; i < e; i++) d[i] = fn(d[i], (i - s) / n);
    }
    return out;
  }
  function peak(buf, a = 0, b = buf.duration) {
    const s = Math.floor(a * buf.sampleRate), e = Math.min(buf.length, Math.floor(b * buf.sampleRate));
    let p = 0;
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = s; i < e; i++) { const v = Math.abs(d[i]); if (v > p) p = v; } }
    return p;
  }
  function toMono(buf) {
    if (buf.numberOfChannels === 1) return buf;
    const out = make(1, buf.length, buf.sampleRate), o = out.getChannelData(0);
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) o[i] += d[i] / buf.numberOfChannels; }
    return out;
  }
  async function resample(buf, rate) {
    if (buf.sampleRate === rate) return buf;
    const off = new OfflineAudioContext(buf.numberOfChannels, Math.ceil(buf.duration * rate), rate);
    const src = off.createBufferSource();
    src.buffer = buf; src.connect(off.destination); src.start();
    return off.startRendering();
  }
  // 16-bit PCM WAV, used for playback and for "WAV" export.
  function wav(buf) {
    const ch = buf.numberOfChannels, n = buf.length, bytes = 44 + n * ch * 2;
    const dv = new DataView(new ArrayBuffer(bytes));
    const str = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); dv.setUint32(4, bytes - 8, true); str(8, 'WAVEfmt '); dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true); dv.setUint16(22, ch, true); dv.setUint32(24, buf.sampleRate, true);
    dv.setUint32(28, buf.sampleRate * ch * 2, true); dv.setUint16(32, ch * 2, true); dv.setUint16(34, 16, true);
    str(36, 'data'); dv.setUint32(40, n * ch * 2, true);
    const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
    let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, data[c][i])); dv.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
    return new Blob([dv.buffer], { type: 'audio/wav' });
  }
  function peaksOf(buf, points = 6000) {
    return Array.from({ length: buf.numberOfChannels }, (_, c) => {
      const d = buf.getChannelData(c), step = Math.max(1, Math.floor(d.length / points)), out = new Float32Array(Math.ceil(d.length / step));
      for (let i = 0, j = 0; i < d.length; i += step, j++) {
        let m = 0;
        for (let k = i; k < Math.min(i + step, d.length); k++) { const v = Math.abs(d[k]); if (v > m) m = v; }
        out[j] = m;
      }
      return out;
    });
  }

  // ---------- Decoding ----------
  async function decode(file) {
    const bytes = await file.arrayBuffer();
    try {
      return await ctx.decodeAudioData(bytes.slice(0));
    } catch {
      // Fall back to Mediabunny for containers the browser's decoder rejects.
      const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
      const track = await input.getPrimaryAudioTrack();
      if (!track) throw new Error(`${file.name} has no sound`);
      const parts = [];
      for await (const { buffer: b } of new MB.AudioBufferSink(track).buffers()) parts.push(b);
      if (!parts.length) throw new Error(`Could not read the sound in ${file.name}`);
      return parts.reduce((a, b) => concat(a, b));
    }
  }

  // ---------- Waveform ----------
  // Theme colours use light-dark()/color-mix(), which canvas cannot read: resolve them to rgb first.
  const probe = document.body.appendChild(Object.assign(document.createElement('i'), { hidden: true }));
  const css = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  const colors = () => ({ waveColor: css('--line2'), progressColor: css('--accent'), cursorColor: css('--action') });
  const regions = RegionsPlugin.create();
  const ws = WaveSurfer.create({
    container: '#wave', height: 180, normalize: false, autoScroll: true, autoCenter: true,
    ...colors(), cursorWidth: 2, barWidth: 2, barGap: 1, barRadius: 2,
    plugins: [regions],
  });
  const recolor = () => ws.setOptions(colors());
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', recolor);
  new MutationObserver(recolor).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] });
  regions.enableDragSelection({ color: 'color-mix(in srgb, var(--action) 22%, transparent)' });
  regions.on('region-created', (r) => {
    for (const other of regions.getRegions()) if (other !== r) other.remove();
    setSelection(r.start, r.end);
  });
  regions.on('region-updated', (r) => setSelection(r.start, r.end));
  regions.on('region-clicked', (r, e) => { e.stopPropagation(); ws.setTime(r.start); });
  ws.on('timeupdate', (t) => { $('#t-now').textContent = fmtTime(t, true); });
  ws.on('play', () => $('#play').replaceChildren(icon('pause')));
  ws.on('pause', () => $('#play').replaceChildren(icon('play')));
  ws.on('finish', () => $('#play').replaceChildren(icon('play')));

  function setSelection(a, b) {
    selection = b - a > 0.01 ? { start: Math.max(0, a), end: Math.min(buffer.duration, b) } : null;
    const has = !!selection;
    for (const id of ['#trim', '#cut', '#silence', '#save-sel']) $(id).disabled = !has;
    $('#sel-info').textContent = has ? `Selected ${fmtTime(selection.start, true)} – ${fmtTime(selection.end, true)} (${(selection.end - selection.start).toFixed(2)} s)` : 'Drag across the waveform to select';
  }
  function clearSelection() { regions.clearRegions(); setSelection(0, 0); }

  async function show(keepTime = 0) {
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    mediaUrl = URL.createObjectURL(wav(buffer));
    await ws.load(mediaUrl, peaksOf(buffer), buffer.duration);
    if (keepTime) ws.setTime(Math.min(keepTime, buffer.duration));
    clearSelection();
    stats();
  }
  function stats() {
    const has = !!buffer;
    $('#empty').hidden = has;
    Studio.needsDoc(has);
    $('#editor').hidden = $('#side').hidden = $('#edit-tools').hidden = !has;
    $('#work').classList.toggle('no-side', !has);
    if (!has) return;
    $('#st-len').textContent = fmtTime(buffer.duration, true);
    $('#st-ch').textContent = buffer.numberOfChannels === 1 ? 'Mono' : buffer.numberOfChannels === 2 ? 'Stereo' : buffer.numberOfChannels;
    $('#st-sr').textContent = (buffer.sampleRate / 1000).toFixed(1) + ' kHz';
    const p = peak(buffer);
    $('#st-peak').textContent = p > 0 ? (20 * Math.log10(p)).toFixed(1) + ' dB' : 'silent';
    $('#t-total').textContent = 'of ' + fmtTime(buffer.duration, true);
    $('#t-end').textContent = fmtTime(buffer.duration);
    $('#undo').disabled = !undoStack.length;
    $('#redo').disabled = !redoStack.length;
  }

  // ---------- Editing ----------
  async function apply(next, label) {
    if (!next || next.length < 2) return toast('That would leave no audio');
    undoStack.push(buffer);
    if (undoStack.length > 25) undoStack.shift();
    redoStack.length = 0;
    Studio.unsaved(true);
    const t = ws.getCurrentTime();
    buffer = next;
    await show(t);
    if (label) toast(label);
  }
  const range = () => selection || { start: 0, end: buffer.duration };
  const ops = {
    trim: (a, b) => slice(buffer, a, b),
    cut: (a, b) => concat(slice(buffer, 0, a), slice(buffer, b, buffer.duration)),
    silence: (a, b) => mapRange(buffer, a, b, () => 0),
    fadeIn: (a, b) => mapRange(buffer, a, b, (v, f) => v * f * f),
    fadeOut: (a, b) => mapRange(buffer, a, b, (v, f) => v * (1 - f) * (1 - f)),
    gain: (a, b, db) => { const k = 10 ** (db / 20); return mapRange(buffer, a, b, (v) => v * k); },
    normalize: (a, b) => { const p = peak(buffer, a, b); if (!p) return null; const k = 10 ** (-1 / 20) / p; return mapRange(buffer, a, b, (v) => v * k); },
  };
  // Fades with no selection cover the first or last 2 seconds (or a tenth of a short clip).
  const fadeSpan = () => Math.min(2, buffer.duration / 10);
  $('#trim').onclick = () => selection && apply(ops.trim(selection.start, selection.end), 'Kept the selection');
  $('#cut').onclick = () => selection && apply(ops.cut(selection.start, selection.end), 'Deleted the selection');
  $('#silence').onclick = () => selection && apply(ops.silence(selection.start, selection.end));
  $('#fade-in').onclick = () => { const r = selection || { start: 0, end: fadeSpan() }; apply(ops.fadeIn(r.start, r.end), 'Faded in'); };
  $('#fade-out').onclick = () => { const r = selection || { start: buffer.duration - fadeSpan(), end: buffer.duration }; apply(ops.fadeOut(r.start, r.end), 'Faded out'); };
  $('#normalize').onclick = () => { const r = range(); apply(ops.normalize(r.start, r.end), 'Levelled to −1 dB peak'); };
  $('#gain').addEventListener('input', (e) => {
    const v = +e.target.value;
    $('#o-gain').textContent = (v > 0 ? '+' : '') + v + ' dB';
    $('#apply-gain').disabled = !v;
  });
  $('#apply-gain').onclick = () => {
    const db = +$('#gain').value, r = range();
    apply(ops.gain(r.start, r.end, db), `${db > 0 ? '+' : ''}${db} dB`);
    $('#gain').value = 0; $('#gain').dispatchEvent(new Event('input'));
  };
  function undo() { if (undoStack.length) { redoStack.push(buffer); buffer = undoStack.pop(); show(ws.getCurrentTime()); } }
  function redo() { if (redoStack.length) { undoStack.push(buffer); buffer = redoStack.pop(); show(ws.getCurrentTime()); } }
  $('#undo').onclick = undo;
  $('#redo').onclick = redo;
  $('#play').onclick = () => { ctx.resume(); ws.playPause(); };
  $('#zoom').addEventListener('input', (e) => ws.zoom(+e.target.value));

  // ---------- Loading ----------
  async function load(file) {
    await task('Could not open', async () => {
      ws.pause();
      const next = await decode(file);
      undoStack.length = redoStack.length = 0;
      buffer = next;
      fileName = file.name;
      $('#name').value = baseName(file.name);
      $('#zoom').value = 0;
      await show();
    });
  }
  const openPicker = async () => { const [f] = await pick({ accept: ACCEPT }); if (f) load(f); };
  $('#open').onclick = openPicker;
  $('#add').onclick = openPicker;
  onDrop(([f]) => load(f), { accept: ACCEPT, label: 'Drop an audio or video file' });
  host.onOpen((file) => load(file));
  Studio.useLibrary({
    accept: ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'webm', 'mp4', 'mov'],
    open: load,
    close() { ws.pause(); buffer = null; undoStack.length = redoStack.length = 0; stats(); },
    onRename: (name) => { $('#name').value = name; PhyTitlebar.refresh(); },
  });

  // ---------- Recording ----------
  let recorder = null, recStream = null, recTimer = 0;
  async function startRecording() {
    try {
      recStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch {
      return toast('The microphone is blocked or not available.', 'error');
    }
    ws.pause();
    const chunks = [];
    recorder = new MediaRecorder(recStream);
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = async () => {
      recStream.getTracks().forEach((t) => t.stop());
      clearInterval(recTimer);
      $('#rec').hidden = true;
      const blob = new Blob(chunks, { type: recorder.mimeType });
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
      await load(new File([blob], `Recording ${stamp}`, { type: blob.type }));
    };
    recorder.start(250);
    $('#empty').hidden = true; $('#editor').hidden = true; $('#rec').hidden = false;
    const t0 = Date.now();
    recTimer = setInterval(() => { $('#rec-time').textContent = fmtTime((Date.now() - t0) / 1000); }, 200);
    meter(recStream);
  }
  function meter(stream) {
    const an = ctx.createAnalyser();
    ctx.resume();
    ctx.createMediaStreamSource(stream).connect(an);
    an.fftSize = 2048;
    const data = new Float32Array(an.fftSize), cv = $('#meter'), g = cv.getContext('2d');
    const color = css('--accent');
    const draw = () => {
      if (!recorder || recorder.state !== 'recording') return;
      an.getFloatTimeDomainData(data);
      g.clearRect(0, 0, cv.width, cv.height);
      g.strokeStyle = color; g.lineWidth = 2; g.beginPath();
      for (let i = 0; i < data.length; i += 4) { const x = (i / data.length) * cv.width, y = cv.height / 2 + data[i] * cv.height / 2; i ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke();
      requestAnimationFrame(draw);
    };
    draw();
  }
  $('#record').onclick = $('#record2').onclick = startRecording;
  $('#rec-stop').onclick = () => recorder?.state === 'recording' && recorder.stop();

  // ---------- Export ----------
  const FORMATS = [
    { id: 'mp3', mime: 'audio/mpeg', label: 'MP3', ext: 'mp3', codec: 'mp3', format: () => new MB.Mp3OutputFormat(), lossy: true, hint: 'Plays everywhere.' },
    { id: 'm4a', mime: 'audio/mp4', label: 'M4A', ext: 'm4a', codec: 'aac', format: () => new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), lossy: true, hint: 'AAC: small and good quality; Apple devices like it.' },
    { id: 'opus', mime: 'audio/ogg', label: 'Opus', ext: 'ogg', codec: 'opus', format: () => new MB.OggOutputFormat(), lossy: true, rate: 48000, hint: 'Smallest files for the same quality, great for voice.' },
    { id: 'flac', mime: 'audio/flac', label: 'FLAC', ext: 'flac', codec: 'flac', format: () => new MB.FlacOutputFormat(), lossy: false, hint: 'Lossless and about half the size of WAV.' },
    { id: 'wav', mime: 'audio/wav', label: 'WAV', ext: 'wav', lossy: false, hint: 'Uncompressed 16-bit; large.' },
  ];
  let format = FORMATS[0];
  (async () => {
    const box = $('#fmt');
    for (const f of FORMATS) {
      const ok = !f.codec || await MB.canEncodeAudio(f.codec).catch(() => false);
      if (!ok) continue;
      box.append(h('button', { 'data-f': f.id, 'aria-pressed': 'false', onclick: () => pickFormat(f) }, f.label));
    }
    pickFormat(FORMATS.find((f) => box.querySelector(`[data-f="${f.id}"]`)) || FORMATS.at(-1));
  })();
  function pickFormat(f) {
    format = f;
    $$('#fmt button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === f.id)));
    $('#q-row').hidden = !f.lossy;
    $('#fmt-hint').textContent = f.hint;
  }

  async function encode(buf, f = format, { bitrate = +$('#quality').value, mono = $('#mono').checked } = {}, progress) {
    if (mono) buf = toMono(buf);
    if (f.id === 'wav') return wav(buf);
    if (f.rate) buf = await resample(buf, f.rate);
    else if (f.codec === 'aac' && ![44100, 48000].includes(buf.sampleRate)) buf = await resample(buf, 48000);
    const output = new MB.Output({ format: f.format(), target: new MB.BufferTarget() });
    const source = new MB.AudioBufferSource({ codec: f.codec, ...(f.lossy ? { bitrate } : {}) });
    output.addAudioTrack(source);
    await output.start();
    // Feed in chunks so long clips report progress.
    const step = buf.sampleRate * 10;
    for (let at = 0; at < buf.length; at += step) {
      progress?.(at / buf.length);
      await source.add(slice(buf, at / buf.sampleRate, Math.min(buf.length, at + step) / buf.sampleRate));
    }
    source.close();
    await output.finalize();
    return new Blob([output.target.buffer], { type: f.mime });
  }
  const outName = () => ($('#name').value.trim() || 'audio').replace(/[\\/:*?"<>|]+/g, '_');
  async function save(buf, suffix = '') {
    await task('Could not save', async (progress) => {
      const blob = await encode(buf, format, undefined, progress);
      await Studio.output(blob, `${outName()}${suffix}.${format.ext}`, { document: !suffix });
    });
  }
  $('#save').onclick = () => buffer && save(buffer);
  $('#save-sel').onclick = () => selection && save(slice(buffer, selection.start, selection.end), '-clip');

  addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select') || !buffer) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.code === 'Space') { e.preventDefault(); $('#play').click(); }
    else if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selection) { e.preventDefault(); $('#cut').click(); }
    else if (e.key === 'Escape') clearSelection();
  });
  stats();

  // ---------- Agent tools (see mcp.json) ----------
  const need = () => { if (!buffer) throw new Error('No audio is open. Use open first.'); return buffer; };
  const span = (start, end) => {
    const d = need().duration;
    const a = start == null ? 0 : +start, b = end == null ? d : +end;
    if (!(a >= 0 && b <= d + 0.01 && b > a)) throw new Error(`Times must be within 0–${d.toFixed(2)} s with start before end`);
    return [a, Math.min(b, d)];
  };
  const info = () => buffer && { name: fileName, seconds: +buffer.duration.toFixed(3), channels: buffer.numberOfChannels, sample_rate: buffer.sampleRate, peak_db: +(20 * Math.log10(peak(buffer) || 1e-9)).toFixed(1) };
  Studio.tools({
    describe: () => ({ audio: info(), formats: $$('#fmt button').map((b) => b.dataset.f), can_undo: undoStack.length }),
    async open({ path }) { await load(await Studio.fileArg(path)); return info(); },
    async keep({ start, end }) { await apply(ops.trim(...span(start, end))); return info(); },
    async remove({ start, end }) { await apply(ops.cut(...span(start, end))); return info(); },
    async silence({ start, end }) { await apply(ops.silence(...span(start, end))); return info(); },
    async fade({ direction = 'in', seconds = 2 }) {
      const d = need().duration, s = Math.min(+seconds, d);
      await apply(direction === 'out' ? ops.fadeOut(d - s, d) : ops.fadeIn(0, s));
      return info();
    },
    async volume({ db, start, end }) { await apply(ops.gain(...span(start, end), Math.max(-48, Math.min(48, +db)))); return info(); },
    async normalize({ start, end }) { await apply(ops.normalize(...span(start, end))); return info(); },
    undo() { undo(); return info(); },
    async levels({ points = 60 }) {
      const b = need(), n = Math.max(10, Math.min(500, points)), step = b.duration / n;
      return { seconds_per_point: +step.toFixed(3), peak_db: Array.from({ length: n }, (_, i) => { const p = peak(b, i * step, (i + 1) * step); return p ? +(20 * Math.log10(p)).toFixed(1) : -120; }) };
    },
    async save({ format: id = 'mp3', bitrate = 192000, mono = false, name, start, end }) {
      const f = FORMATS.find((x) => x.id === id);
      if (!f || !$(`#fmt [data-f="${id}"]`)) throw new Error('Format not available here: ' + id);
      const [a, b] = span(start, end);
      const blob = await encode(slice(buffer, a, b), f, { bitrate, mono });
      return Studio.saveResult(blob, `${String(name || outName()).replace(/\.[a-z0-9]+$/i, '')}.${f.ext}`);
    },
  });
})();
