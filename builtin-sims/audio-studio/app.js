// Audio Studio: the editor. tracks.js holds the project and mixes it, assets/dsp.js cleans and shapes sound.
(() => {
  'use strict';
  const { $, $$, h, icon, toast, task, pick, onDrop, fmtTime, baseName, host } = Studio;
  const MB = Mediabunny, T = Tracks;
  try { MB.registerMp3Encoder(); } catch { /* MP3 stays off if the encoder cannot start */ }

  const ACCEPT = 'audio/*,video/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.opus,.webm,.mp4,.mov,.mkv', RATE = 48000;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), toDb = (v) => 20 * Math.log10(Math.max(1e-9, v)), fromDb = (d) => 10 ** (d / 20);
  const ctx = new AudioContext({ sampleRate: RATE });
  const pause = () => new Promise((r) => setTimeout(r));

  // ---------- State ----------
  let P = T.fresh(), sel = null, range = null, time = 0, pps = 60, hasDoc = false;
  let undos = [], redos = [], source = null, tags = {}, board = null, quiet = []; // quiet: silences found, shown before they are cut
  const sounds = new Map(), stretched = new Map(); // id -> recording; key -> a clip's part at another speed or pitch
  const total = () => T.total(P), find = (id) => T.find(P, id), trackBy = (id) => P.tracks.find((t) => t.id === id);

  function edit(fn, { merge = null } = {}) {
    const before = JSON.stringify(P), result = fn(P);
    if (JSON.stringify(P) === before) return result;
    if (!(merge && undos.at(-1)?.merge === merge)) undos.push({ state: before, merge });
    if (undos.length > 200) undos.shift();
    redos = [];
    Studio.unsaved(true);
    changed();
    return result;
  }
  function travel(from, to) { if (!from.length) return; to.push({ state: JSON.stringify(P) }); P = JSON.parse(from.pop().state); if (sel && !find(sel) && !trackBy(sel)) sel = null; changed(true); }
  const undo = () => travel(undos, redos), redo = () => travel(redos, undos);
  let later = 0;
  function changed(rebuild = false) {
    time = clamp(time, 0, total()); quiet = [];
    if (range) setRange(range.a, Math.min(range.b, total()));
    render(rebuild);
    prepare().then(() => { if (playing) { clearTimeout(later); later = setTimeout(() => playing && restart(), 90); } }).catch((err) => toast(err.message, 'error'));
  }

  // ---------- Recordings ----------
  function keepSound(name, channels, rate, root = null, id = T.id('s')) {
    const s = { id, name, channels, rate, length: channels[0].length / rate, whole: true, levels: channels.map(Wave.buildLevels), root };
    sounds.set(id, s);
    return s;
  }
  async function decode(file, id) {
    const bytes = await file.arrayBuffer();
    let buf;
    try { buf = await ctx.decodeAudioData(bytes); } catch {
      // Containers the browser's own decoder refuses.
      const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS }), track = await input.getPrimaryAudioTrack();
      if (!track) throw new Error(`${file.name} has no sound`);
      const parts = [];
      for await (const { buffer } of new MB.AudioBufferSink(track).buffers()) parts.push(buffer);
      if (!parts.length) throw new Error(`Could not read the sound in ${file.name}`);
      const channels = Array.from({ length: Math.min(2, parts[0].numberOfChannels) }, (_, c) => { const d = new Float32Array(parts.reduce((n, b) => n + b.length, 0)); let at = 0; for (const b of parts) { d.set(b.getChannelData(c), at); at += b.length; } return d; });
      return kept(keepSound(baseName(file.name), channels, parts[0].sampleRate, null, id), file);
    }
    return kept(keepSound(baseName(file.name), Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c)), buf.sampleRate, null, id), file);
  }
  /** Projects keep the original file when it is the smaller way to keep the sound. */
  const kept = (s, file) => { if (file.size < s.channels.length * s.channels[0].length * 2) s.file = file; return s; };

  // Slow work happens in a worker made from the same code, so the page stays responsive.
  let worker = null, jobs = new Map(), jobId = 0;
  async function work(job, channels, rate, options = {}, onProgress = null) {
    worker ||= (async () => {
      const code = await (await Studio.asset('assets/dsp.js')).text(), w = new Worker(URL.createObjectURL(new Blob([code, `\nDSP.stretch = (channels, rate, { speed }) => (${Sound.stretch})(channels, rate, speed).map((d) => d.slice());`], { type: 'text/javascript' })));
      w.onmessage = ({ data }) => { const j = jobs.get(data.id); if (!j) return; if (data.progress != null) return j.onProgress?.(data.progress); jobs.delete(data.id); data.error ? j.reject(new Error(data.error)) : j.resolve(data); };
      w.onerror = (e) => { for (const j of jobs.values()) j.reject(new Error(e.message || 'The sound could not be processed')); jobs.clear(); worker = null; };
      return w;
    })();
    const w = await worker, id = ++jobId;
    return new Promise((resolve, reject) => { jobs.set(id, { resolve, reject, onProgress }); w.postMessage({ id, job, channels, rate, options }); });
  }
  const stretchKey = (c) => [c.src, c.in, c.out, c.speed, c.pitch].join('|');
  const needsStretch = (c) => Math.abs(T.motion(c).stretch - 1) > 1e-3;
  async function prepare(p = P) {
    await Promise.all(T.clips(p).filter(needsStretch).map((c) => {
      const key = stretchKey(c), s = sounds.get(c.src);
      if (!stretched.has(key)) {
        const a = Math.round(c.in * s.rate), b = Math.round(c.out * s.rate);
        const made = { ready: null, value: null };
        made.ready = work('stretch', s.channels.map((d) => d.slice(a, b)), s.rate, { speed: T.motion(c).stretch }).then((r) => { made.value = { channels: r.channels, rate: s.rate, length: s.length, whole: false }; }, (err) => { stretched.delete(key); throw err; });
        stretched.set(key, made);
        if (stretched.size > 60) stretched.delete(stretched.keys().next().value);
      }
      return stretched.get(key).ready;
    }));
  }
  const soundOf = (c) => (needsStretch(c) && stretched.get(stretchKey(c))?.value) || sounds.get(c.src);
  const mixer = (p, o = {}) => T.mixer(p, { rate: RATE, sound: soundOf, ...o });

  // ---------- Adding ----------
  const clipOf = (s, props) => T.clip({ src: s.id, name: s.name, out: s.length, ...props });
  function addTrack(s, { at = time, role = 'music', name, ...props } = {}) {
    const c = clipOf(s, { start: at, ...props }), t = T.track({ name: name || s.name.slice(0, 40), role, clips: [c] });
    edit((p) => p.tracks.push(t));
    opened(); select(c.id);
    return c;
  }
  function addEnd(s, trackId = null) {
    if (!P.tracks.length) return addTrack(s, { at: 0, role: 'voice' });
    const t = trackBy(trackId) || (sel && (trackBy(sel) || T.trackOf(P, sel))) || P.tracks[0], c = clipOf(s, { start: Math.max(0, ...t.clips.map(T.endOf)) });
    edit(() => t.clips.push(c));
    select(c.id);
    return c;
  }
  function reset() { project.closed(); stop(); P = T.fresh(); sel = range = null; time = 0; undos = []; redos = []; source = null; tags = {}; quiet = []; hasDoc = false; }
  function opened() { hasDoc = P.tracks.length > 0; }
  async function load(file) {
    if (project.is(file)) return project.load(file);
    const s = await decode(file), t = await Studio.fileInfo.tags(file);
    reset();
    for (const id of sounds.keys()) if (id !== s.id) sounds.delete(id);
    stretched.clear(); texts.clear();
    source = file; tags = t || {};
    P.tracks.push(T.track({ name: 'Track 1', role: 'voice', clips: [clipOf(s, {})] }));
    opened(); showTags();
    $('#name').value = baseName(file.name);
    Studio.unsaved(false);
    showTab('add');
    render(true); fit();
  }
  const project = Studio.useProject({
    ext: 'audioproject', has: () => hasDoc, name: () => outName(),
    async collect() {
      const { images = [], ...words } = tags, state = JSON.parse(JSON.stringify({ P, tags: words })), used = JSON.stringify(state.P), list = [], ids = new Set();
      for (const s of sounds.values()) if (used.includes(`"${s.id}"`)) { ids.add(s.id); if (sounds.has(s.root)) ids.add(s.root); }
      for (const id of ids) {
        const s = sounds.get(id), base = { id, name: s.name, root: s.root };
        if (s.file) list.push({ ...base, name: s.file.name, title: s.name, blob: s.file }); else list.push({ ...base, rate: s.rate, ...Project.packSound(s.channels) });
        await pause();
      }
      images.forEach((i) => list.push({ kind: 'cover', cover: i.kind, blob: new Blob([i.data], { type: i.mimeType }) }));
      state.words = [...texts].filter(([id]) => ids.has(id));
      return { state, media: list };
    },
    async restore({ state, media, name }) {
      const old = [...sounds.keys()], images = [], fresh = [];
      for (const m of media) {
        if (m.kind === 'cover') { images.push({ data: new Uint8Array(await m.file.arrayBuffer()), mimeType: m.type, kind: m.cover }); continue; }
        const s = m.rate ? keepSound(m.name, Project.unpackSound(await m.file.arrayBuffer(), m), m.rate, m.root, m.id) : await decode(m.file, m.id);
        if (m.title) s.name = m.title;
        s.root = m.root; fresh.push(m.id);
      }
      reset();
      for (const id of old) if (!fresh.includes(id)) sounds.delete(id);
      stretched.clear(); texts.clear();
      for (const [id, words] of state.words || []) texts.set(id, words);
      P = { ...T.fresh(), ...state.P }; tags = { ...state.tags, ...(images.length ? { images } : {}) };
      opened(); showTags();
      $('#name').value = name || 'audio';
      showTab('add'); changed(true); fit();
    },
  });
  $('#save-project').onclick = () => project.save();
  /** Files dropped or chosen: the first opens when nothing is open; the rest are added. */
  async function bring(files, how = 'track') {
    let last = null;
    const saved = files.find(project.is);
    if (saved) { if (!$('[data-titlebar]').hasAttribute('data-unsaved') || confirm('Open this project? Changes that are not saved will be lost.')) await load(saved); return null; }
    for (const f of files) {
      if (!hasDoc) { await load(f); last = P.tracks[0].clips[0]; how = how === 'track' && files.length > 1 ? 'end' : how; continue; }
      const s = await decode(f);
      last = how === 'end' ? addEnd(s) : addTrack(s);
    }
    fit();
    return last;
  }
  const choose = (how, label = 'Could not add') => task(label, async () => { const files = await pick({ accept: `${ACCEPT},.${project.ext}`, multiple: true }); if (files.length) await bring(files, how); });
  $('#open').onclick = () => choose('end', 'Could not open');
  $('#add').onclick = $('#add-track').onclick = () => choose('track');
  $('#add-end').onclick = () => choose('end');
  onDrop((files) => task('Could not add', () => bring(files)), { accept: `${ACCEPT},.${project.ext}`, label: 'Drop audio or video files' });
  host.onOpen((file) => task('Could not open', () => load(file)));
  Studio.useLibrary({
    thumb: project.thumb,
    accept: [project.ext, 'wav', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'webm', 'mp4', 'mov'],
    open: (f) => load(f),
    close() { reset(); render(true); },
    onRename: (name) => { $('#name').value = name; PhyTitlebar.refresh(); },
    insert: { label: 'Add to this audio', accepts: (n) => !project.is(n), run: (f) => bring([f]) },
  });
  Studio.useFileInfo({ file: () => source, async onSaved(file) { source = file; tags = await Studio.fileInfo.tags(file); showTags(); } });

  // An intro and outro kept as two files with fixed names in this app's folder.
  async function branded(kind) {
    const entry = (await host.list('')).find((e) => new RegExp(`(^|/)my ${kind}\\.[a-z0-9]+$`, 'i').test(e.path || e.name));
    if (!entry) throw new Error(`Select a clip and choose “Keep as my ${kind}” first`);
    const s = await decode(await host.readFile(entry.path || entry.name)), c = clipOf(s, { start: kind === 'intro' ? 0 : total() });
    edit((p) => { if (kind === 'intro') T.gap(p, 0, s.length); (p.tracks[0] || (p.tracks.push(T.track({ name: 'Track 1', role: 'voice' })), p.tracks[0])).clips.push(c); });
    opened(); select(c.id); fit();
    return c;
  }
  async function keepAs(kind, c) {
    await prepare();
    await host.write(`My ${kind}.wav`, await encode({ project: { ...T.fresh(), tracks: [T.track({ clips: [{ ...c, start: 0 }] })] }, format: FORMATS.at(-1), plain: true }), { mime: 'audio/wav', overwrite: true });
    Studio.library?.refresh();
    toast(`Saved as your ${kind}`);
  }
  for (const kind of ['intro', 'outro']) $(`#${kind}-add`).onclick = () => task(`Could not add the ${kind}`, () => branded(kind));

  function voiceTag(s, every, vol) {
    const end = total(), list = [];
    for (let t = end > 2 ? 1 : 0; t < end - 0.05; t += Math.max(every, s.length)) list.push(clipOf(s, { start: t, vol, out: Math.min(s.length, end - t) }));
    const t = T.track({ name: 'Voice tag', clips: list });
    edit((p) => p.tracks.push(t));
    select(t.id);
  }
  $('#tag-pick').onclick = () => task('Could not add it', async () => { const [f] = await pick({ accept: ACCEPT }); if (f) voiceTag(await decode(f), clamp(+$('#tag-every').value || 20, 1, 600), 0.5); });

  // ---------- Recording ----------
  let rec = null;
  /** onto: a clip to record again. The new take replaces it and the old one stays in its list of takes. */
  async function record(onto = null) {
    if (rec) return;
    const blocks = [], cv = $('#rec-wave'), g = cv.getContext('2d'), at = onto ? onto.start : hasDoc ? time : 0;
    rec = {};
    let cap;
    try {
      cap = await host.capture('mic', {
        onsound(ch) {
          blocks.push(ch);
          g.clearRect(0, 0, cv.width, cv.height); g.strokeStyle = getComputedStyle($('#play')).backgroundColor; g.lineWidth = 2; g.beginPath();
          for (let i = 0; i < ch[0].length; i += 4) g.lineTo((i / ch[0].length) * cv.width, (cv.height * (1 + clamp(ch[0][i] * 2, -1, 1))) / 2);
          g.stroke();
        },
        onend() {
          clearInterval(rec.timer); rec = null; $('#rec-bar').hidden = true; stop();
          if (!blocks.length) return toast('Nothing was recorded');
          const n = blocks.reduce((a, b) => a + b[0].length, 0), channels = Array.from({ length: Math.min(...blocks.map((b) => b.length)) }, (_, c) => { const d = new Float32Array(n); let q = 0; for (const b of blocks) { d.set(b[c], q); q += b[c].length; } return d; });
          const first = !hasDoc, s = keepSound(`Recording ${new Date().toTimeString().slice(0, 5).replace(':', '.')}`, channels, cap?.rate || RATE);
          if (onto && find(onto.id)) edit(() => { const c = find(onto.id); c.takes ||= [{ src: c.src, in: c.in, out: c.out, name: 'Take 1' }]; c.takes.push({ src: s.id, in: 0, out: s.length, name: `Take ${c.takes.length + 1}` }); Object.assign(c, { src: s.id, in: 0, out: s.length, points: null }); });
          else addTrack(s, { at, role: 'voice', name: first ? 'Voice' : `Voice ${P.tracks.filter((t) => t.role === 'voice').length + 1}` });
          if (first) { $('#name').value = `Recording ${new Date().toLocaleDateString('sv')}`; undos = []; render(true); fit(); }
        },
      });
    } catch { rec = null; return void toast('The microphone is blocked or not available.', 'error'); }
    const t0 = Date.now();
    rec = { cap, timer: setInterval(() => { $('#rec-time').textContent = fmtTime((Date.now() - t0) / 1000); }, 200) };
    $('#rec-time').textContent = '0:00'; $('#rec-bar').hidden = false;
    stop();
    if (hasDoc && $('#rec-along').checked) { seek(at); play({ without: onto?.id }); }
  }
  for (const b of ['#record', '#record2', '#record3']) $(b).onclick = () => record();
  $('#rec-stop').onclick = () => rec?.cap?.stop();

  // ---------- Playing ----------
  let playing = null, looping = false;
  const out = ctx.createGain(), split2 = ctx.createChannelSplitter(2), ears = [0, 1].map((c) => { const a = ctx.createAnalyser(); a.fftSize = 2048; split2.connect(a, c); return a; });
  out.connect(ctx.destination); out.connect(split2);
  function send(channels, when, skip = 0) {
    const buf = ctx.createBuffer(2, channels[0].length, RATE), node = ctx.createBufferSource();
    channels.forEach((d, c) => buf.copyToChannel(d, c));
    node.buffer = buf; node.connect(out); node.start(when, skip);
    return node;
  }
  const span = () => (looping && range ? [range.a, range.b] : [0, total()]);
  function play({ without = null } = {}) {
    if (playing || !hasDoc) return;
    let [a, b] = span();
    if (time >= b - 0.03 || (looping && range && time < a)) time = a;
    ctx.resume();
    const project = without ? { ...P, tracks: P.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => c.id !== without) })) } : P;
    const me = playing = { without, nodes: new Set(), segs: [{ when: ctx.currentTime + 0.08, from: time }], mix: mixer(project, { from: time }), next: ctx.currentTime + 0.08, at: time };
    const fill = () => {
      while (playing === me && me.next - ctx.currentTime < 0.6) {
        const left = Math.round((b - me.at) * RATE);
        if (left < 1) {
          if (!looping) return;
          [a, b] = span();
          me.mix = mixer(project, { from: a }); me.at = a; me.segs.push({ when: me.next, from: a });
          continue;
        }
        const n = Math.min(left, RATE / 5), node = send(me.mix.next(n), Math.max(me.next, ctx.currentTime));
        me.nodes.add(node); node.onended = () => me.nodes.delete(node);
        me.next += n / RATE; me.at += n / RATE;
      }
    };
    const loop = () => {
      if (playing !== me) return;
      fill();
      const now = ctx.currentTime, seg = me.segs.findLast((s) => s.when <= now) || me.segs[0];
      time = clamp(seg.from + Math.max(0, now - seg.when), 0, b);
      tick(); reveal(true); meters();
      if (time >= b - 1e-3 && !looping) return void stop();
      requestAnimationFrame(loop);
    };
    $('#play').replaceChildren(icon('pause'));
    loop();
  }
  function stop() {
    if (!playing) return;
    for (const n of playing.nodes) { try { n.stop(); } catch { /* not started */ } }
    playing = null;
    $('#play').replaceChildren(icon('play'));
    tick(); requestAnimationFrame(meters);
  }
  function restart() { const { without } = playing || {}; stop(); play({ without }); }
  let grainAt = 0;
  /** A very short piece of sound while the playhead is dragged. */
  function scrub() {
    if (playing || ctx.currentTime < grainAt || time >= total()) return;
    ctx.resume();
    const d = mixer(P, { from: time }).next(Math.round(RATE * 0.08));
    for (const c of d) for (let i = 0; i < 480; i++) { c[i] *= i / 480; c[c.length - 1 - i] *= i / 480; }
    send(d, ctx.currentTime);
    grainAt = ctx.currentTime + 0.06;
  }
  const held = [0, 0], wave = new Float32Array(2048);
  function meters() {
    const c = $('#meter'), g = c.getContext('2d'), W = c.width;
    g.clearRect(0, 0, W, c.height);
    let still = true;
    ears.forEach((a, i) => {
      a.getFloatTimeDomainData(wave);
      let top = 0; for (const v of wave) top = Math.max(top, Math.abs(v));
      if (!playing) top = 0;
      held[i] = Math.max(top, held[i] * 0.94);
      if (held[i] > 1e-3) still = false;
      const x = (v) => clamp((toDb(v) + 60) / 60, 0, 1) * W, y = i * 15;
      g.fillStyle = '#8884'; g.fillRect(0, y, W, 11);
      const to = x(held[i]);
      for (const [from, end, color] of [[0, 0.8 * W, '#3fb984'], [0.8 * W, 0.95 * W, '#e9b03a'], [0.95 * W, W, '#e5533d']]) if (to > from) { g.fillStyle = color; g.fillRect(from, y, Math.min(to, end) - from, 11); }
    });
    if (!playing && !still) requestAnimationFrame(meters);
  }
  $('#play').onclick = () => (playing ? stop() : play());
  const setLoop = (on) => { looping = on; $('#loop').setAttribute('aria-pressed', String(on)); if (playing) restart(); };
  $('#loop').onclick = () => setLoop(!looping);
  function tick() {
    $('#t-now').textContent = fmtTime(time, true);
    const x = PAD() + time * pps, el = $('#head');
    markWords();
    el.style.left = `${x}px`;
    el.hidden = x - tl.scrollLeft < headW() - 1;
    el.setAttribute('aria-valuenow', time.toFixed(2)); el.setAttribute('aria-valuemax', total().toFixed(2)); el.setAttribute('aria-valuetext', fmtTime(time, true));
  }
  function seek(t, { follow = true } = {}) { time = clamp(t, 0, total()); tick(); if (follow) reveal(); if (playing) restart(); }

  // ---------- Tracks on screen ----------
  const tl = $('#tl'), rows = $('#rows');
  let lineMode = false, specMode = false, headWidth = 172;
  const headW = () => headWidth, PAD = () => headWidth + 10;
  const laneH = () => (P.tracks.length === 1 ? 200 : P.tracks.length === 2 ? 132 : 92);
  function reveal(ahead = false) {
    const x = PAD() + time * pps - tl.scrollLeft, w = tl.clientWidth;
    if (x < headW() + 6 || x > w - (ahead ? 30 : 6)) tl.scrollLeft = Math.max(0, time * pps - (ahead ? 40 : (w - headW()) / 2));
  }
  function fit() { if (!hasDoc) return; headWidth = parseFloat(getComputedStyle(tl).getPropertyValue('--head')) || 172; pps = clamp((tl.clientWidth - PAD() - 24) / Math.max(0.2, total()), 0.2, 4000); drawRows(); tl.scrollLeft = 0; }
  function zoom(k, x = null) {
    const at = x ?? clamp(PAD() + time * pps - tl.scrollLeft, PAD(), tl.clientWidth), t = (tl.scrollLeft + at - PAD()) / pps;
    pps = clamp(pps * k, 0.2, 48000); drawRows(); tl.scrollLeft = PAD() + t * pps - at; drawWaves(); ruler();
  }
  function ruler() {
    const c = $('#ruler'), w = tl.clientWidth, k = devicePixelRatio || 1, g = c.getContext('2d'), color = getComputedStyle(c).color, step = Wave.tickStep(pps), left = tl.scrollLeft;
    c.width = w * k; c.height = 26 * k; c.style.width = `${w}px`;
    g.scale(k, k); g.fillStyle = color; g.font = '11px system-ui'; g.textBaseline = 'middle';
    g.beginPath(); g.rect(headW(), 0, w, 26); g.clip();
    for (let i = Math.max(0, Math.floor((left - PAD()) / pps / step) * 5); ; i++) {
      const t = (i * step) / 5, x = PAD() + t * pps - left;
      if (x > w) break;
      g.globalAlpha = i % 5 ? 0.25 : 0.5; g.fillRect(x, i % 5 ? 20 : 14, 1, 12);
      if (i % 5 === 0) { g.globalAlpha = 0.75; g.fillText(Wave.tickLabel(t, step), x + 4, 11); }
    }
    g.globalAlpha = 1; g.fillStyle = getComputedStyle($('#play')).backgroundColor;
    for (const m of P.marks) { const x = PAD() + m.t * pps - left; g.beginPath(); g.moveTo(x, 2); g.lineTo(x + 10, 6.5); g.lineTo(x, 11); g.closePath(); g.fill(); g.fillRect(x, 2, 1.5, 24); }
  }
  function drawRows() {
    if (!hasDoc) return;
    tl.style.setProperty('--lane', `${laneH()}px`);
    $('#tl-in').style.width = `${PAD() + total() * pps + 80}px`;
    const solo = P.tracks.some((t) => t.solo), typing = document.activeElement?.closest?.('.th')?.dataset.track;
    if (typing && rows.children.length === P.tracks.length) { rows.querySelectorAll('.trk').forEach((el, i) => el.querySelector('.lane').replaceChildren(...lane(P.tracks[i]))); } else {
      rows.replaceChildren(...P.tracks.map((t) => h('div', { class: `trk ${t.role}${sel === t.id ? ' on' : ''}${t.mute || (solo && !t.solo) ? ' off' : ''}`, 'data-track': t.id },
        h('div', { class: 'th', 'data-track': t.id },
          h('input', { type: 'text', value: t.name, 'aria-label': 'Track name', spellcheck: 'false', oninput: (e) => edit(() => { trackBy(t.id).name = e.target.value; }, { merge: `${t.id}name` }) }),
          h('div', {}, h('button', { title: 'Mute this track', 'aria-pressed': String(t.mute), onclick: () => edit(() => { const q = trackBy(t.id); q.mute = !q.mute; }) }, 'M'), h('button', { title: 'Hear only this track', 'aria-pressed': String(t.solo), onclick: () => edit(() => { const q = trackBy(t.id); q.solo = !q.solo; }) }, 'S'),
            h('input', { type: 'range', min: -40, max: 12, step: 0.5, value: t.vol ? toDb(t.vol) : -40, title: 'Track volume', 'aria-label': `Volume of ${t.name}`, oninput: (e) => edit(() => { trackBy(t.id).vol = +e.target.value <= -40 ? 0 : fromDb(+e.target.value); }, { merge: `${t.id}vol` }) }))),
        h('div', { class: 'lane' }, ...lane(t)))));
    }
    place(); ruler(); drawWaves(); tick();
  }
  function lane(t) {
    return [...t.clips.map((c) => {
      const w = Math.max(5, T.len(c) * pps), dot = (edge) => h('i', { class: 'f', 'data-fade': edge, title: edge === 'a' ? 'Drag to fade in' : 'Drag to fade out', style: `left:${(edge === 'a' ? c.fadeIn : T.len(c) - c.fadeOut) * pps}px` });
      return h('div', { class: `clip${sel === c.id ? ' on' : ''}`, 'data-id': c.id, style: `left:${10 + c.start * pps}px;width:${w}px` }, h('canvas'), h('header', { title: `${c.name}. Drag to move` }, h('span', {}, c.name + (c.speed !== 1 ? ` · ${c.speed}×` : '') + (c.takes ? ` · ${c.takes.length} takes` : ''))), ...(w > 24 ? [h('i', { class: 'g a', 'data-g': 'a' }), h('i', { class: 'g b', 'data-g': 'b' })] : []), ...(w > 60 ? [dot('a'), dot('b')] : []));
    }), ...quiet.map(([a, b]) => h('div', { class: 'cutmark', style: `left:${10 + a * pps}px;width:${Math.max(1, (b - a) * pps)}px` }))];
  }
  const lineY = (v, H) => H - 4 - (clamp(v, 0, 1.5) / 1.5) * (H - 8), lineV = (y, H) => clamp(((H - 4 - y) / (H - 8)) * 1.5, 0, 1.5);
  /** Draws only the part of each clip that is in view. */
  function drawWaves() {
    const k = Math.min(2, devicePixelRatio || 1), a = tl.scrollLeft, w = tl.clientWidth, H = laneH() - 30;
    for (const el of rows.querySelectorAll('.clip')) {
      const c = find(el.dataset.id), s = c && sounds.get(c.src), cv = el.querySelector('canvas');
      if (!s) continue;
      const left = headW() + parseFloat(el.style.left), width = parseFloat(el.style.width), from = Math.max(0, Math.floor(a + headW() - left - 4)), to = Math.min(width, a + w - left + 4), W = Math.ceil(to - from);
      if (W <= 0) { cv.width = 0; continue; }
      cv.width = W * k; cv.height = H * k; Object.assign(cv.style, { left: `${from}px`, width: `${W}px`, height: `${H}px` });
      const g = cv.getContext('2d'), n = T.len(c), src = (x) => (c.in + ((from + x) / pps) * c.speed) * s.rate;
      g.scale(k, k);
      if (specMode) spectrogram(cv, s, src, W, H, k);
      else {
        const lanes = H > 120 && s.channels.length > 1 ? s.channels.map((d, i) => [i]) : [s.channels.map((d, i) => i)], high = H / lanes.length, per = src(1) - src(0);
        g.fillStyle = g.strokeStyle = getComputedStyle(el).color;
        lanes.forEach((use, li) => {
          const mid = high * (li + 0.5), amp = high / 2 - 2;
          if (per < 1) { // Close enough to see single samples.
            const d = s.channels[use[0]];
            g.lineWidth = 1.5; g.beginPath();
            for (let i = Math.max(0, Math.floor(src(0)) - 1); i <= Math.min(d.length - 1, src(W) + 1); i++) { const x = (i - src(0)) / per; g.lineTo(x, mid - d[i] * Sound.gainAt(c, (from + x) / pps, n) * amp); }
            g.stroke();
            return;
          }
          for (let x = 0; x < W; x++) {
            let lo = 0, hi = 0, r = 0;
            for (const i of use) { const m = Wave.measure(s.channels[i], s.levels[i], src(x), src(x + 1)); lo = Math.min(lo, m.min); hi = Math.max(hi, m.max); r = Math.max(r, m.rms); }
            const v = Sound.gainAt(c, (from + x) / pps, n), clip = (q) => clamp(q * v, -1, 1);
            g.globalAlpha = 0.5; g.fillRect(x, mid - clip(hi) * amp, 1, Math.max(1, (clip(hi) - clip(lo)) * amp));
            g.globalAlpha = 1; g.fillRect(x, mid - clip(r) * amp, 1, Math.max(1, clip(r) * 2 * amp));
          }
        });
      }
      if (c.points || lineMode) {
        const pts = c.points || [], y = (t) => lineY(Sound.gainAt({ points: pts }, t, n), H), X = (t) => t * pps - from;
        g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 1.5; g.globalAlpha = lineMode ? 1 : 0.55; g.beginPath(); g.moveTo(X(0), y(0));
        for (const q of pts) g.lineTo(X(q.t), lineY(q.v, H));
        g.lineTo(X(n), y(n)); g.stroke();
        if (lineMode) for (const q of pts) { g.beginPath(); g.arc(X(q.t), lineY(q.v, H), 4, 0, 7); g.fill(); }
        g.globalAlpha = 1;
      }
    }
  }
  const RAMP = Array.from({ length: 256 }, (_, i) => { const v = i / 255; return [clamp(v * 3 - 0.9, 0, 1), clamp(v * 2.2 - 1.1, 0, 1) ** 1.2, clamp(v < 0.45 ? v * 1.7 : 1.45 - v * 1.6 + clamp(v * 4 - 3, 0, 1), 0, 1)].map((x) => x * 255); });
  function spectrogram(cv, s, src, W, H, k) {
    const cols = Math.ceil(W / 2), small = document.createElement('canvas'); small.width = cols; small.height = H;
    const g = small.getContext('2d'), img = g.createImageData(cols, H), size = 1024;
    // From 60 Hz at the bottom to 16 kHz at the top, each octave the same height.
    const band = Array.from({ length: H }, (_, y) => (60 * (16000 / 60) ** (1 - y / H) * size) / s.rate);
    for (let x = 0; x < cols; x++) {
      const p = DSP.spectrum(s.channels[0], src(x * 2 + 1), size);
      for (let y = 0; y < H; y++) { const b = Math.min(size / 2 - 2, band[y]), i = Math.floor(b), v = p[i] + (p[i + 1] - p[i]) * (b - i), [r, gg, bb] = RAMP[Math.round(clamp((v + 95) / 85, 0, 1) * 255)], o = (y * cols + x) * 4; img.data[o] = r; img.data[o + 1] = gg; img.data[o + 2] = bb; img.data[o + 3] = 255; }
    }
    g.putImageData(img, 0, 0);
    const to = cv.getContext('2d'); to.imageSmoothingEnabled = true; to.drawImage(small, 0, 0, W, H);
  }
  function place() {
    const el = $('#range');
    el.hidden = !range;
    if (range) { el.style.left = `${PAD() + range.a * pps}px`; el.style.width = `${(range.b - range.a) * pps}px`; }
  }
  tl.addEventListener('scroll', () => { ruler(); drawWaves(); tick(); });
  tl.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.01), Math.max(PAD(), e.clientX - tl.getBoundingClientRect().left)); } }, { passive: false });
  new ResizeObserver(() => { if (hasDoc) { headWidth = parseFloat(getComputedStyle(tl).getPropertyValue('--head')) || 172; drawRows(); } }).observe(tl);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => hasDoc && drawRows());

  function select(id, { tab = true } = {}) { sel = id; if (tab && id) showTab('edit'); render(); }
  function setRange(a, b) {
    range = b - a > 0.005 ? { a: Math.max(0, a), b: Math.min(total(), b) } : null;
    place();
    $('#range-bar').hidden = !range;
    $('#save-sel').disabled = !range; $('#c-learn').disabled = !range; if (!range) $('#c-learn').checked = false;
    markWords();
    if (range) $('#sel-info').textContent = `${fmtTime(range.a, true)} – ${fmtTime(range.b, true)} (${(range.b - range.a).toFixed(2)} s)`;
  }
  /** Which tracks a change to the selection reaches. */
  const reach = () => { if ($('#r-all').checked) return null; const t = trackBy(sel) || (sel && T.trackOf(P, sel)) || P.tracks[0]; return t ? [t.id] : null; };

  tl.addEventListener('pointerdown', (e) => {
    if (e.button || !hasDoc) return;
    const box = tl.getBoundingClientRect(), timeAt = (ev) => (ev.clientX - box.left + tl.scrollLeft - PAD()) / pps;
    if (e.clientX - box.left > tl.clientWidth || e.clientY - box.top > tl.clientHeight) return; // The scrollbars.
    const head = e.target.closest('.th');
    if (head) { if (!e.target.closest('input, button')) select(head.dataset.track); else if (sel !== head.dataset.track) { sel = head.dataset.track; rows.querySelectorAll('.trk').forEach((r) => r.classList.toggle('on', r.dataset.track === sel)); buildEdit(); } return; }
    const el = e.target.closest('.clip'), row = e.target.closest('.trk'), edge = e.target.dataset.edge, tag = `drag${e.timeStamp}`, near = T.snapTimes(P, el?.dataset.id).concat(time), tol = 7 / pps, t0 = timeAt(e);
    let move = () => {}, done = () => {};
    if (e.target.closest('#ruler, #head')) {
      const was = playing; stop();
      move = (ev) => { time = clamp(timeAt(ev), 0, total()); tick(); scrub(); };
      move(e); $('#head').focus({ preventScroll: true });
      done = () => { if (was) play(); };
    } else {
      tl.focus({ preventScroll: true });
      const c0 = el && structuredClone(find(el.dataset.id)), grip = e.target.dataset.g, fade = e.target.dataset.fade;
      if (edge) { const fixed = edge === 'a' ? range.b : range.a; move = (ev) => { const t = T.snap(timeAt(ev), near, tol); setRange(Math.min(t, fixed), Math.max(t, fixed)); }; }
      else if (c0 && (grip || fade || e.target.closest('header'))) {
        if (sel !== c0.id) select(c0.id, { tab: false });
        let went = false;
        move = (ev) => {
          const d = timeAt(ev) - t0;
          if (!went && Math.abs(d * pps) < 4 && Math.abs(ev.clientY - e.clientY) < 8) return;
          went = true;
          edit((p) => {
            const c = find(c0.id), n = T.len(c0);
            if (grip) Object.assign(c, T.trim(structuredClone(c0), grip, T.snap((grip === 'a' ? c0.start : T.endOf(c0)) + d, near, tol), sounds.get(c.src).length));
            else if (fade) { if (fade === 'a') c.fadeIn = clamp(c0.fadeIn + d, 0, n - c.fadeOut); else c.fadeOut = clamp(c0.fadeOut - d, 0, n - c.fadeIn); }
            else {
              const a = T.snap(c0.start + d, near, tol), b = T.snap(T.endOf(c0) + d, near, tol) - n;
              c.start = Math.max(0, Math.abs(a - c0.start - d) > 1e-9 ? a : b);
              const to = document.elementFromPoint(clamp(ev.clientX, box.left + headW() + 2, box.right - 20), ev.clientY)?.closest('.trk'), from = T.trackOf(p, c.id), target = to && trackBy(to.dataset.track);
              if (target && target !== from) { from.clips.splice(from.clips.indexOf(c), 1); target.clips.push(c); }
            }
          }, { merge: tag });
        };
        done = () => { if (!went) showTab('edit'); };
      } else if (c0 && lineMode) {
        select(c0.id, { tab: false });
        const cv = rows.querySelector(`.clip[data-id="${c0.id}"] canvas`).getBoundingClientRect(), n = T.len(c0), H = cv.height, pt = (ev) => ({ t: clamp(timeAt(ev) - c0.start, 0, n), v: lineV(ev.clientY - cv.top, H) });
        const pts = structuredClone(c0.points || []), p0 = pt(e), dist = (q) => Math.hypot((q.t - p0.t) * pps, lineY(q.v, H) - (e.clientY - cv.top));
        let i = pts.findIndex((q) => dist(q) < 9);
        if (i < 0) { const v = Sound.gainAt({ points: c0.points }, p0.t, n); i = pts.findIndex((q) => q.t > p0.t); if (i < 0) i = pts.length; pts.splice(i, 0, { t: p0.t, v: Math.abs(lineY(v, H) - (e.clientY - cv.top)) < 9 ? v : p0.v }); edit(() => { find(c0.id).points = structuredClone(pts); }, { merge: tag }); }
        move = (ev) => { const q = pt(ev); q.t = clamp(q.t, i ? pts[i - 1].t + 0.001 : 0, i < pts.length - 1 ? pts[i + 1].t - 0.001 : n); if (Math.abs(lineY(1, H) - lineY(q.v, H)) < 4) q.v = 1; pts[i] = q; edit(() => { find(c0.id).points = structuredClone(pts); }, { merge: tag }); };
      } else {
        // On the waveform: drag to select, click to move the playhead.
        let went = false;
        if (row && !e.shiftKey) { const id = el?.dataset.id || row.dataset.track; if (sel !== id) select(id, { tab: false }); }
        if (e.shiftKey) { const x = range ? (Math.abs(t0 - range.a) < Math.abs(t0 - range.b) ? range.b : range.a) : time; setRange(Math.min(x, t0), Math.max(x, t0)); went = true; }
        move = (ev) => { const t = timeAt(ev); if (!went && Math.abs(t - t0) * pps < 4) return; went = true; const q = T.snap(t, near, tol); setRange(Math.min(t0, q), Math.max(t0, q)); };
        done = () => { if (went) return; if (range && (t0 < range.a || t0 > range.b)) setRange(0, 0); seek(t0, { follow: false }); };
      }
    }
    e.preventDefault();
    tl.setPointerCapture(e.pointerId);
    const up = (ev) => { tl.removeEventListener('pointermove', move); tl.removeEventListener('pointerup', up); tl.removeEventListener('pointercancel', up); if (ev.type === 'pointerup') done(); };
    tl.addEventListener('pointermove', move); tl.addEventListener('pointerup', up); tl.addEventListener('pointercancel', up);
  });
  tl.addEventListener('dblclick', (e) => {
    const el = e.target.closest('.clip');
    if (!el || e.target.closest('header')) return;
    const c = find(el.dataset.id);
    if (!lineMode) return setRange(c.start, T.endOf(c));
    const cv = el.querySelector('canvas').getBoundingClientRect(), t = (e.clientX - tl.getBoundingClientRect().left + tl.scrollLeft - PAD()) / pps - c.start;
    edit(() => { const pts = (c.points || []).filter((q) => Math.hypot((q.t - t) * pps, lineY(q.v, cv.height) - (e.clientY - cv.top)) >= 10); c.points = pts.length ? pts : null; });
  });
  $('#head').addEventListener('keydown', (e) => { const d = { ArrowLeft: -1, ArrowRight: 1, PageDown: -10, PageUp: 10 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); seek(time + d * (e.shiftKey ? 0.1 : 1)); });

  // ---------- Commands ----------
  $('#undo').onclick = undo; $('#redo').onclick = redo;
  $('#zoom-in').onclick = () => zoom(1.6); $('#zoom-out').onclick = () => zoom(1 / 1.6); $('#zoom-fit').onclick = fit;
  $('#split').onclick = () => { const made = edit((p) => T.split(p, time, sel && T.trackOf(p, sel) ? [T.trackOf(p, sel).id] : trackBy(sel) ? [sel] : null)); made?.length ? select(made.at(-1), { tab: false }) : toast('Move the playhead inside a clip first'); };
  const addMark = (t = time, name) => edit((p) => { if (!p.marks.some((m) => Math.abs(m.t - t) < 0.2)) p.marks.push({ t: +t.toFixed(3), name: name || `Chapter ${p.marks.length + 1}` }); p.marks.sort((a, b) => a.t - b.t); });
  $('#mark').onclick = () => { addMark(); toast('Chapter added. Name it under Export.'); };
  function removeRange(close = true) { const { a, b } = range, only = reach(); setRange(0, 0); edit((p) => T.remove(p, a, b, { close, only })); if (close) seek(a); }
  function removeSel() {
    if (range) return removeRange();
    if (!sel) return toast('Select a clip, a track or some time first');
    const id = sel; sel = null;
    edit((p) => { for (const t of p.tracks) t.clips = t.clips.filter((c) => c.id !== id); p.tracks = p.tracks.filter((t) => t.id !== id); });
  }
  $('#del').onclick = removeSel; $('#r-cut').onclick = () => removeRange(); $('#r-quiet').onclick = () => removeRange(false);
  $('#r-keep').onclick = () => { const { a, b } = range; setRange(0, 0); edit((p) => T.keep(p, a, b)); seek(0); fit(); };
  function copy(cut = false) {
    const c = sel && find(sel);
    if (range) board = { items: T.copy(P, range.a, range.b, reach()), seconds: range.b - range.a };
    else if (c) board = { items: [{ track: T.trackOf(P, c.id).id, clip: { ...structuredClone(c), start: 0 } }], seconds: T.len(c) };
    else return toast('Select a clip or some time first');
    toast(cut ? 'Cut' : 'Copied');
    if (cut) removeSel();
  }
  const paste = (push = false) => { if (!board?.items.length) return toast('Nothing has been copied'); const made = edit((p) => T.paste(p, time, board.items, board.seconds, { push })); seek(time + board.seconds); if (made?.length) select(made[0], { tab: false }); };
  $('#r-copy').onclick = () => copy(); $('#r-close').onclick = () => setRange(0, 0);
  const setLine = (on) => { lineMode = on; $('#line').setAttribute('aria-pressed', String(on)); drawWaves(); }, setSpec = (on) => { specMode = on; $('#spec').setAttribute('aria-pressed', String(on)); drawWaves(); };
  $('#line').onclick = () => setLine(!lineMode); $('#spec').onclick = () => setSpec(!specMode);

  addEventListener('keydown', (e) => {
    if (!hasDoc || e.target.closest('input:not([type=range]):not([type=checkbox]), textarea, select')) return;
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase(), go = (fn) => { e.preventDefault(); fn(); };
    if (mod) return void ({ z: () => go(e.shiftKey ? redo : undo), y: () => go(redo), c: () => go(() => copy()), x: () => go(() => copy(true)), v: () => go(() => paste(e.shiftKey)), a: () => go(() => setRange(0, total())), d: () => go(() => { copy(); const c = find(sel); if (c && !range) { time = T.endOf(c); paste(); } }) })[key]?.();
    if (e.code === 'Space') { if (e.target.closest('button')) e.target.blur(); return go(() => $('#play').click()); }
    if (key === 'delete' || key === 'backspace') return go(() => (range && e.shiftKey ? removeRange(false) : removeSel()));
    if (key === 'arrowleft' || key === 'arrowright') { if (e.target.type === 'range') return; return go(() => seek(time + (key === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 0.1 : 1))); }
    ({ s: () => $('#split').click(), m: () => $('#mark').click(), l: () => setLoop(!looping), r: () => record(), v: () => setLine(!lineMode), '+': () => zoom(1.6), '=': () => zoom(1.6), '-': () => zoom(1 / 1.6), home: () => seek(0), end: () => seek(total()), escape: () => { setRange(0, 0); if (quiet.length) { quiet = []; drawRows(); } } })[key]?.();
  });

  // ---------- Side panel ----------
  function showTab(id) { $$('#tabs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === id))); $$('#side [data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== id; }); if (id === 'text') { lookModels(); drawWords(); } if (id === 'clean') lookQuiet(); else if (quiet.length) { quiet = []; drawRows(); } }
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); });

  let syncers = [], shownFor = null;
  const sec = (title, ...k) => h('div', { class: 'sec' }, h('h3', {}, title), ...k), chips = (...k) => h('div', { class: 'chips' }, ...k), chip = (text, run) => h('button', { onclick: run }, text);
  const secs = (v) => `${(+v).toFixed(1)} s`, pct = (v) => `${Math.round(v * 100)}%`, dBs = (v) => (v <= -40 ? 'Silent' : `${v > 0 ? '+' : ''}${(+v).toFixed(1)} dB`);
  function slide(label, get, set, min, max, step, show = pct) {
    const o = h('output'), i = h('input', { type: 'range', min, max, step, 'aria-label': label, oninput: () => edit(() => set(+i.value), { merge: `${sel}${label}` }) });
    syncers.push(() => { const v = get(); i.value = v; o.textContent = show(v); });
    return h('div', { class: 'field' }, h('label', {}, label, o), i);
  }
  const volume = (of) => slide('Volume', () => (of().vol ? clamp(toDb(of().vol), -40, 24) : -40), (v) => { of().vol = v <= -40 ? 0 : fromDb(v); }, -40, 24, 0.5, dBs);
  const PRESETS = {
    None: null, 'Clear voice': { cut: 85, low: -2, mid: 1.5, high: 3, comp: 0.4 }, Radio: { cut: 90, low: 3, mid: 1, high: 4, comp: 0.8 }, Warm: { low: 3.5, high: -2, comp: 0.25 },
    Telephone: { cut: 380, low: -18, mid: 9, high: -18, comp: 0.6 }, 'Small room': { reverb: 0.2, room: 0.25 }, 'Big hall': { reverb: 0.45, room: 0.9 }, Echo: { echo: 0.4, echoTime: 0.35 }, 'More bass': { low: 7 }, Bright: { high: 6 },
  };
  /** Effect sliders for whatever of() returns: a track or the whole mix. */
  function effects(of) {
    const one = (label, key, min, max, step, show, or = 0) => slide(label, () => of().fx?.[key] ?? or, (v) => { const o = of(); o.fx = { ...o.fx, [key]: v }; if (!Object.entries(o.fx).some(([k, x]) => x && !['room', 'echoTime'].includes(k))) o.fx = null; }, min, max, step, show);
    const d = (v) => `${v > 0 ? '+' : ''}${(+v).toFixed(1)} dB`;
    return [sec('Effects', chips(...Object.entries(PRESETS).map(([n, fx]) => { const b = chip(n, () => edit(() => { of().fx = fx && { ...fx }; })); syncers.push(() => b.setAttribute('aria-pressed', String(JSON.stringify(of().fx) === JSON.stringify(fx)))); return b; }))),
      sec('Tone', one('Bass', 'low', -18, 12, 0.5, d), one('Middle', 'mid', -12, 12, 0.5, d), one('Treble', 'high', -18, 12, 0.5, d), one('Cut below', 'cut', 0, 400, 5, (v) => (v > 20 ? `${v} Hz` : 'Off'))),
      sec('Level and space', one('Even out loud and quiet', 'comp', 0, 1, 0.05), one('Room', 'reverb', 0, 1, 0.05), one('Room size', 'room', 0, 1, 0.05, pct, 0.6), one('Echo', 'echo', 0, 0.9, 0.05), one('Echo time', 'echoTime', 0.05, 1, 0.01, (v) => `${Math.round(v * 1000)} ms`, 0.35))];
  }
  function buildEdit() {
    syncers = []; shownFor = `${sel}|${find(sel)?.takes?.length || 0}`;
    const box = $('#edit'), id = sel, c = id && find(id), t = id && trackBy(id);
    if (c) {
      const C = () => find(id) || c;
      const takes = c.takes && h('select', { class: 'input', 'aria-label': 'Take', onchange: () => edit(() => { const q = C(), k = q.takes[+takes.value]; Object.assign(q, { src: k.src, in: k.in, out: k.out, points: null }); }) }, ...c.takes.map((k, i) => h('option', { value: i }, `${k.name} (${secs(k.out - k.in)})`)));
      if (takes) syncers.push(() => { takes.value = C().takes?.findIndex((k) => k.src === C().src || sounds.get(C().src)?.root === k.src) ?? 0; });
      box.replaceChildren(sec('Clip', h('b', {}, c.name), volume(C), slide('Fade in', () => C().fadeIn, (v) => { C().fadeIn = Math.min(v, T.len(C()) - C().fadeOut); }, 0, 10, 0.1, secs), slide('Fade out', () => C().fadeOut, (v) => { C().fadeOut = Math.min(v, T.len(C()) - C().fadeIn); }, 0, 10, 0.1, secs)),
        sec('Speed and pitch', slide('Speed', () => C().speed, (v) => { const q = C(), k = q.speed / v; q.speed = v; if (q.points) q.points.forEach((x) => { x.t *= k; }); }, 0.5, 3, 0.05, (v) => `${(+v).toFixed(2)}×`), slide('Pitch', () => C().pitch, (v) => { C().pitch = v; }, -12, 12, 1, (v) => `${v > 0 ? '+' : ''}${v} ${Math.abs(v) === 1 ? 'step' : 'steps'}`), h('p', { class: 'hint' }, 'Changing one leaves the other as it is.')),
        sec('Takes', ...(takes ? [takes] : []), h('button', { class: 'btn block', onclick: () => record(C()) }, icon('mic'), 'Record this again'), h('p', { class: 'hint' }, 'The old recording is kept, so you can switch back.')),
        sec('More', chips(chip('Match loudness', () => task('Could not level it', () => normalizeClip(C()))), chip('Remove volume line', () => edit(() => { C().points = null; })), chip('Keep as my intro', () => task('Could not save', () => keepAs('intro', C()))), chip('Keep as my outro', () => task('Could not save', () => keepAs('outro', C()))))));
    } else if (t) {
      const K = () => trackBy(id) || t, role = h('select', { class: 'input', 'aria-label': 'This track is', onchange: () => edit(() => { K().role = role.value; }) }, h('option', { value: 'voice' }, 'Speech'), h('option', { value: 'music' }, 'Music or sounds'));
      syncers.push(() => { role.value = K().role; });
      box.replaceChildren(sec('Track', h('b', {}, t.name), volume(K), slide('Left and right', () => K().pan, (v) => { K().pan = Math.abs(v) < 0.06 ? 0 : v; }, -1, 1, 0.05, (v) => (+v === 0 ? 'Middle' : `${pct(Math.abs(v))} ${v < 0 ? 'left' : 'right'}`)), h('div', { class: 'field' }, h('label', {}, 'This track is'), role), chips(chip('Move up', () => shift(id, -1)), chip('Move down', () => shift(id, 1)))), ...effects(K));
    } else {
      box.replaceChildren(sec('Whole mix', h('p', { class: 'hint' }, 'Select a clip or a track to change only that.'), slide('Turn music down under speech', () => P.duck, (v) => { P.duck = v; }, 0, 1, 0.05, (v) => (+v ? pct(v) : 'Off')), slide('Fade in', () => P.fadeIn, (v) => { P.fadeIn = v; }, 0, 10, 0.1, secs), slide('Fade out', () => P.fadeOut, (v) => { P.fadeOut = v; }, 0, 10, 0.1, secs)), ...effects(() => P));
    }
    for (const s of syncers) s();
  }
  const shift = (id, d) => edit((p) => { const i = p.tracks.findIndex((t) => t.id === id), j = clamp(i + d, 0, p.tracks.length - 1); p.tracks.splice(j, 0, p.tracks.splice(i, 1)[0]); });

  // ---------- Clean up ----------
  /** The recording the clean-up works on: the selected clip's, else the first one. */
  const cleanClip = () => find(sel) || trackBy(sel)?.clips[0] || P.tracks[0]?.clips[0] || null;
  async function clean(job, { amount = 0.7, clip = cleanClip(), learn = null } = {}, onProgress = null) {
    if (!clip) throw new Error('There is no recording to clean');
    const s = sounds.get(clip.src), options = { amount };
    if (learn) {
      const a = Math.round((clip.in + (learn.a - clip.start) * clip.speed) * s.rate), b = Math.round((clip.in + (learn.b - clip.start) * clip.speed) * s.rate);
      if (a < 0 || b > s.channels[0].length || b - a < 4096) throw new Error('Select at least a tenth of a second of plain noise inside the clip');
      options.profile = s.channels.map((d) => DSP.noiseProfile(d.slice(a, b)));
    }
    if (job === 'dehum') { options.hz = DSP.humOf(s.channels[0], s.rate); if (!options.hz) return { changed: false, note: 'No mains hum was found' }; }
    const r = await work(job, s.channels, s.rate, options, onProgress);
    if (job === 'declick' && !r.fixed) return { changed: false, note: 'No clicks were found' };
    const made = keepSound(s.name, r.channels, s.rate, s.root || s.id);
    // Every clip cut from the same recording changes with it, so the sound stays even.
    edit((p) => { for (const c of T.clips(p)) if (c.src === s.id) c.src = made.id; });
    return { changed: true, note: job === 'declick' ? `Removed ${r.fixed} ${r.fixed === 1 ? 'click' : 'clicks'}` : job === 'dehum' ? `Removed ${options.hz} Hz hum` : 'Done. Undo brings the original back' };
  }
  const cleanWith = (job) => () => task('Could not clean it', async (progress) => {
    const r = await clean(job, { amount: +$('#c-amount').value, learn: job === 'denoise' && $('#c-learn').checked ? range : null }, progress);
    toast(r.note);
  });
  $('#c-enhance').onclick = cleanWith('enhance'); $('#c-noise').onclick = cleanWith('denoise'); $('#c-hum').onclick = cleanWith('dehum'); $('#c-clicks').onclick = cleanWith('declick'); $('#c-echo').onclick = cleanWith('dereverb');
  $('#c-amount').oninput = () => { $('#o-amount').textContent = pct($('#c-amount').value); };
  function restore(clip = cleanClip()) { const s = clip && sounds.get(clip.src); if (s?.root) edit((p) => { for (const c of T.clips(p)) if (c.src === s.id) c.src = s.root; }); return Boolean(s?.root); }
  $('#c-original').onclick = () => restore();

  /** Quiet stretches of the speech tracks together, or of everything when no track is speech. */
  async function findQuiet({ below = +$('#s-below').value, least = +$('#s-least').value, pad = +$('#s-pad').value } = {}) {
    await prepare();
    const voices = T.heard(P).filter((t) => t.role === 'voice').map((t) => t.id), n = Math.round(total() * RATE), m = mixer({ ...P, duck: 0, fadeIn: 0, fadeOut: 0, fx: null, loud: null }, { only: voices.length ? voices : null }), all = [new Float32Array(n), new Float32Array(n)];
    for (let at = 0; at < n; at += RATE * 4) { const k = Math.min(RATE * 4, n - at), d = m.next(k); all[0].set(d[0], at); all[1].set(d[1], at); if (at % (RATE * 40) === 0) await pause(); }
    return DSP.silences(all, RATE, { below, least, pad });
  }
  let quietRun = 0;
  function lookQuiet() {
    $('#o-below').textContent = `${$('#s-below').value} dB`; $('#o-least').textContent = secs($('#s-least').value); $('#o-pad').textContent = `${Math.round($('#s-pad').value * 1000)} ms`;
    const me = ++quietRun;
    setTimeout(async () => {
      if (me !== quietRun || !hasDoc || $('[data-panel="clean"]').hidden) return;
      const list = await findQuiet();
      if (me !== quietRun) return;
      quiet = list;
      const cut = list.reduce((a, [x, y]) => a + y - x, 0);
      $('#s-found').textContent = list.length ? `${list.length} found, marked in red. Removing them saves ${cut.toFixed(1)} s.` : 'None found with these settings.';
      $('#s-cut').disabled = !list.length;
      drawRows();
    }, 160);
  }
  for (const i of ['#s-below', '#s-least', '#s-pad']) $(i).oninput = lookQuiet;
  $('#s-cut').onclick = () => { const list = quiet; if (!list.length) return; edit((p) => T.removeAll(p, list)); toast(`Removed ${list.length} silences`); fit(); lookQuiet(); };

  // ---------- Words ----------
  // Words belong to a recording and keep its times, so cutting, moving or cleaning clips never makes them wrong.
  const texts = new Map(); // original recording -> [{ text, start, end }]
  const rootOf = (id) => sounds.get(id)?.root || id;
  let shown = [], writing = null, models = { small: false, better: false };
  $('#t-model').append(...Object.entries(Speech.MODELS).map(([v, t]) => h('option', { value: v }, t)));
  /** Every word that can be heard now: [{ text, start, end, clip }] in timeline seconds. */
  function wordsNow() {
    const out = [];
    for (const t of P.tracks) for (const c of t.clips) for (const w of texts.get(rootOf(c.src)) || []) {
      const mid = (w.start + w.end) / 2;
      if (mid > c.in && mid < c.out) out.push({ text: w.text, clip: c.id, start: c.start + (Math.max(w.start, c.in) - c.in) / c.speed, end: c.start + (Math.min(w.end, c.out) - c.in) / c.speed });
    }
    return out.sort((a, b) => a.start - b.start);
  }
  const speechClips = () => { const v = P.tracks.filter((t) => t.role === 'voice' && t.clips.length); return (v.length ? v : P.tracks).flatMap((t) => t.clips); };
  async function writeOut({ model = $('#t-model').value } = {}, onProgress = null) {
    const ids = [...new Set(speechClips().map((c) => rootOf(c.src)))];
    if (!ids.length) throw new Error('There is nothing to listen to');
    let i = 0;
    for (const id of ids) {
      const s = sounds.get(speechClips().find((c) => rootOf(c.src) === id)?.src || id); // The cleaned sound is easier to hear.
      const words = await Speech.write(s.channels, s.rate, { model, onProgress: (v) => onProgress?.((i + v) / ids.length), onWords: (w) => { texts.set(id, [...w]); drawWords(); } });
      texts.set(id, words); i++;
    }
    drawWords();
    return wordsNow();
  }
  async function lookModels() { try { models = await Speech.state(); } catch { models = null; } const m = $('#t-model').value; $('#t-write').disabled = !models || Boolean(writing); $('#t-write span').textContent = models && !models[m] ? 'Download and write out' : texts.size ? 'Write out again' : 'Write out the words'; if (!writing) $('#t-note').textContent = !models ? 'This works on the Phygineer desktop.' : models[m] ? '' : 'The model is downloaded once from huggingface.co and kept in this browser.'; $('#t-forget').hidden = !(models?.small || models?.better); }
  $('#t-model').onchange = lookModels;
  $('#t-forget').onclick = () => task('Could not remove them', async () => { await Speech.remove(); await lookModels(); toast('Removed'); });
  $('#t-write').onclick = () => task('Could not write out the words', async (progress) => {
    const model = $('#t-model').value, note = (t) => { $('#t-note').textContent = t; };
    writing = true; $('#t-write').disabled = true;
    try {
      if (!models[model]) await Speech.download(model, (v) => { progress(v); note(`Downloading the model: ${pct(v)}`); });
      note('Listening…');
      const words = await writeOut({ model }, (v) => { progress(v); note(`Listening: ${pct(v)}`); });
      if (!words.length) toast('No words were heard');
    } finally { writing = null; await lookModels(); }
  });
  const FILLERS = /^(u+m+|u+h+|e+r+m*|h+m+|a+h+|mm+)[.,!?…]*$/i;
  function drawWords() {
    shown = wordsNow();
    $('#t-words').hidden = !shown.length;
    if (!shown.length) return;
    const paras = [];
    shown.forEach((w, i) => { if (!i || w.start - shown[i - 1].end > 1.2) paras.push(h('p')); paras.at(-1).append(h('span', { 'data-w': i }, w.text), ' '); });
    $('#words').replaceChildren(...paras);
    $('#t-fill').hidden = !shown.some((w) => FILLERS.test(w.text));
    markWords();
  }
  let lit = -1;
  function markWords() {
    if ($('[data-panel="text"]').hidden || !shown.length) return;
    const now = shown.findLastIndex((w) => w.start <= time + 0.02), spans = $$('#words span');
    spans.forEach((el, i) => { const w = shown[i], mid = (w.start + w.end) / 2; el.classList.toggle('on', Boolean(range && mid > range.a && mid < range.b)); el.classList.toggle('now', i === now && time < w.end + 0.3); });
    if (playing && now !== lit) spans[now]?.scrollIntoView({ block: 'nearest' });
    lit = now;
  }
  /** From just before the first word to just before the next one, so a cut does not clip or double a pause. */
  const wordSpan = (i, j) => { const a = shown[i], b = shown[j], before = shown[i - 1], next = shown[j + 1]; return [Math.max(before ? before.end : 0, a.start - 0.03), next && next.start - b.end < 0.25 ? Math.max(b.start, next.start - 0.03) : b.end + 0.05]; };
  $('#words').addEventListener('pointerdown', (e) => {
    const at = (ev) => { const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('#words span'); return el ? +el.dataset.w : -1; }, from = at(e), box = $('#words');
    if (from < 0 || e.button) return;
    e.preventDefault(); box.focus({ preventScroll: true });
    box.setPointerCapture(e.pointerId);
    let went = false;
    const pickTo = (i, j) => setRange(...wordSpan(Math.min(i, j), Math.max(i, j)));
    const move = (ev) => { const to = at(ev); if (to >= 0 && (went || to !== from)) { went = true; pickTo(from, to); } };
    const up = () => { box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', up); box.removeEventListener('pointercancel', up); if (went) return; if (e.shiftKey && range) { const first = shown.findIndex((w) => (w.start + w.end) / 2 > range.a); pickTo(first < 0 ? from : first, from); } else { setRange(0, 0); seek(shown[from].start); } };
    box.addEventListener('pointermove', move); box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
  });
  $('#words').addEventListener('dblclick', (e) => { const el = e.target.closest('span'); if (el) setRange(...wordSpan(+el.dataset.w, +el.dataset.w)); });
  const plain = () => $$('#words p').map((p) => p.textContent.trim().replace(/\s+/g, ' ')).join('\n\n');
  $('#t-copy').onclick = async () => { try { await navigator.clipboard.writeText(plain()); toast('Copied'); } catch { await Studio.output(new Blob([plain()], { type: 'text/plain' }), `${outName()}.txt`, { document: false }); } };
  $('#t-srt').onclick = () => Studio.output(new Blob([T.captions(Speech.lines(shown))], { type: 'application/x-subrip' }), `${outName()}.srt`, { document: false });
  $('#t-fill').onclick = () => { const cuts = shown.flatMap((w, i) => (FILLERS.test(w.text) ? [wordSpan(i, i)] : [])); edit((p) => T.removeAll(p, cuts)); toast(`Cut ${cuts.length}`); };

  // ---------- Export ----------
  const FORMATS = [
    { id: 'mp3', mime: 'audio/mpeg', label: 'MP3', ext: 'mp3', codec: 'mp3', format: () => new MB.Mp3OutputFormat(), lossy: true, hint: 'Plays everywhere.' },
    { id: 'm4a', mime: 'audio/mp4', label: 'M4A', ext: 'm4a', codec: 'aac', format: () => new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), lossy: true, hint: 'AAC: small and good quality; Apple devices like it.' },
    { id: 'opus', mime: 'audio/ogg', label: 'Opus', ext: 'ogg', codec: 'opus', format: () => new MB.OggOutputFormat(), lossy: true, hint: 'Smallest files for the same quality, great for voice.' },
    { id: 'flac', mime: 'audio/flac', label: 'FLAC', ext: 'flac', codec: 'flac', format: () => new MB.FlacOutputFormat(), lossy: false, hint: 'Lossless and about half the size of WAV.' },
    { id: 'wav', mime: 'audio/wav', label: 'WAV', ext: 'wav', lossy: false, hint: 'Uncompressed 16-bit; large.' },
  ];
  const LOUD = { Off: [null, 'The mix keeps its own level.'], YouTube: [-14, 'YouTube, Spotify and most music apps play at about −14 LUFS.'], Podcast: [-16, 'Apple Podcasts asks for −16 LUFS.'], 'TV and radio': [-23, 'The European broadcast level, −23 LUFS.'] };
  let format = FORMATS[0];
  const ready = (async () => {
    const box = $('#fmt');
    for (const f of FORMATS) if (!f.codec || await MB.canEncodeAudio(f.codec).catch(() => false)) box.append(h('button', { 'data-f': f.id, 'aria-pressed': 'false', onclick: () => pickFormat(f) }, f.label));
    pickFormat(FORMATS.find((f) => box.querySelector(`[data-f="${f.id}"]`)) || FORMATS.at(-1));
  })();
  function pickFormat(f) { format = f; $$('#fmt button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === f.id))); $('#q-row').hidden = !f.lossy; $('#fmt-hint').textContent = f.hint; }
  $('#loud').append(...Object.entries(LOUD).map(([n, [v]]) => h('button', { 'data-v': String(v), onclick: () => edit((p) => { p.loud = v; }) }, n)));

  /** Runs the mix through a loudness meter: { lufs, peak }. */
  async function measure(project = P, o = {}, onProgress = null) {
    await prepare(project);
    const from = o.from || 0, n = Math.round(((o.to ?? T.total(project)) - from) * RATE), m = mixer(project, o), meter = DSP.meter(RATE);
    let peak = 0;
    for (let at = 0; at < n; at += RATE * 2) { const d = m.next(Math.min(RATE * 2, n - at)); meter.push(d); peak = Math.max(peak, DSP.truePeak(d)); onProgress?.(at / n); await pause(); }
    return { lufs: meter.integrated(), peak: toDb(peak) };
  }
  /** The gain that brings the mix to its loudness target, checked again after the limiter. */
  async function gainFor(project, o) {
    if (project.loud == null) return 1;
    let gain = 1;
    for (let i = 0; i < 5; i++) {
      const { lufs } = await measure(project, { ...o, gain });
      if (!Number.isFinite(lufs) || Math.abs(project.loud - lufs) < 0.2) break;
      gain *= fromDb(clamp(project.loud - lufs, -60, 40));
    }
    return gain;
  }
  const isMono = (p) => !p.fx?.reverb && T.heard(p).every((t) => !t.pan && !t.fx?.reverb && t.clips.every((c) => sounds.get(c.src).channels.length === 1));
  async function encode({ project = P, from = 0, to = null, only = null, format: f = format, bitrate = +$('#quality').value, mono = $('#mono').checked, meta = tags, plain = false } = {}, onProgress = null) {
    await prepare(project);
    const end = to ?? T.total(project) + T.tail(project), n = Math.round((end - from) * RATE);
    if (n < 2) throw new Error('There is no sound to save');
    const o = { from, only }, gain = await gainFor(project, { ...o, to: end }), m = mixer(project, { ...o, gain }), one = isMono(project) || (mono && !plain), chunks = [];
    const shape = (d) => (one ? [d[0].map((v, i) => (v + d[1][i]) / 2)] : d);
    if (f.id === 'wav') {
      for (let at = 0; at < n; at += RATE * 2) { chunks.push(shape(m.next(Math.min(RATE * 2, n - at)))); onProgress?.(at / n); await pause(); }
      return Sound.wav(chunks[0].map((_, c) => { const d = new Float32Array(n); let at = 0; for (const x of chunks) { d.set(x[c], at); at += x[c].length; } return d; }), RATE);
    }
    const file = new MB.Output({ format: f.format(), target: new MB.BufferTarget() }), track = new MB.AudioBufferSource({ codec: f.codec, ...(f.lossy ? { bitrate } : {}) });
    file.addAudioTrack(track);
    if (meta && Object.keys(meta).length) file.setMetadataTags(meta);
    await file.start();
    for (let at = 0; at < n; at += RATE * 2) {
      const d = shape(m.next(Math.min(RATE * 2, n - at))), buf = new AudioBuffer({ length: d[0].length, numberOfChannels: d.length, sampleRate: RATE });
      d.forEach((x, c) => buf.copyToChannel(x, c));
      await track.add(buf); onProgress?.(at / n);
    }
    track.close();
    await file.finalize();
    return new Blob([file.target.buffer], { type: f.mime });
  }
  const safe = (s) => String(s).trim().replace(/[\\/:*?"<>|]+/g, '_').slice(0, 100), outName = () => safe($('#name').value) || 'audio';
  $('#save').onclick = () => hasDoc && task('Could not save', async (progress) => { await Studio.output(await encode({}, progress), `${outName()}.${format.ext}`, { document: !project.open }); });
  $('#save-sel').onclick = () => range && task('Could not save', async (progress) => { await Studio.output(await encode({ from: range.a, to: range.b }, progress), `${outName()}-clip.${format.ext}`, { document: false }); });
  $('#measure').onclick = () => task('Could not measure', async (progress) => { const r = await measure({ ...P, loud: null }, {}, progress); $('#loud-hint').textContent = Number.isFinite(r.lufs) ? `Now ${r.lufs.toFixed(1)} LUFS, highest peak ${r.peak.toFixed(1)} dB.` : 'The mix is silent.'; });
  /** jobs: [{ name, opts }]. Saves each one, then says how it went. */
  async function saveMany(list) {
    if (!list.length) return toast('There is nothing to save');
    await task('Could not save', async (progress) => { let i = 0; for (const { name, opts } of list) { await Studio.output(await encode(await opts(), (v) => progress((i + v) / list.length)), `${safe(name)}.${format.ext}`, { document: false }); i++; } toast(`Saved ${list.length} files`); });
  }
  const chapterSpans = () => { const l = [...P.marks].sort((a, b) => a.t - b.t); if (l.length && l[0].t >= 1) l.unshift({ t: 0, name: 'Start' }); return l.map((m, i) => ({ name: m.name, from: i ? m.t : 0, to: l[i + 1]?.t ?? total() })).filter((x) => x.to - x.from > 0.05); };
  $('#x-tracks').onclick = () => saveMany(P.tracks.filter((t) => t.clips.length).map((t) => ({ name: `${outName()} - ${t.name}`, opts: () => ({ project: { ...P, tracks: P.tracks.map((q) => ({ ...q, solo: q.id === t.id, mute: false })), duck: 0 } }) })));
  $('#x-chapters').onclick = () => { const l = chapterSpans(); if (!l.length) return toast('Add chapters first: move the playhead and press M'); saveMany(l.map((x, i) => ({ name: `${String(i + 1).padStart(2, '0')} ${x.name}`, opts: () => ({ from: x.from, to: x.to, meta: { ...tags, title: x.name, trackNumber: i + 1 } }) }))); };
  $('#x-convert').onclick = () => task('Could not convert', async () => {
    const files = await pick({ accept: ACCEPT, multiple: true });
    if (files.length) await saveMany(files.map((f) => ({ name: baseName(f.name), opts: async () => { const s = await decode(f), project = { ...T.fresh(), loud: P.loud, tracks: [T.track({ clips: [clipOf(s, {})] })] }; return { project, meta: await Studio.fileInfo.tags(f) }; } })));
  });

  const TAGS = { '#tag-title': 'title', '#tag-artist': 'artist', '#tag-album': 'album' };
  for (const [q, key] of Object.entries(TAGS)) $(q).oninput = () => { if ($(q).value) tags[key] = $(q).value; else delete tags[key]; Studio.unsaved(true); };
  let coverUrl = null;
  function showTags() {
    for (const [q, key] of Object.entries(TAGS)) $(q).value = tags[key] || '';
    const img = tags.images?.find((i) => i.kind === 'coverFront') || tags.images?.[0];
    if (coverUrl) URL.revokeObjectURL(coverUrl);
    coverUrl = img ? URL.createObjectURL(new Blob([img.data], { type: img.mimeType })) : null;
    $('#cover').classList.toggle('has', Boolean(img)); $('#cover').style.backgroundImage = img ? `url(${coverUrl})` : '';
  }
  $('#cover').onclick = () => task('Could not use that picture', async () => {
    const [f] = await pick({ accept: 'image/*' });
    if (!f) return;
    // Players expect a square JPEG that is not huge.
    const bmp = await createImageBitmap(f), n = Math.min(1400, bmp.width, bmp.height), c = h('canvas', { width: n, height: n }), k = Math.min(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, (bmp.width - k) / 2, (bmp.height - k) / 2, k, k, 0, 0, n, n);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    tags.images = [{ data: new Uint8Array(await blob.arrayBuffer()), mimeType: 'image/jpeg', kind: 'coverFront' }];
    showTags(); Studio.unsaved(true);
  });
  $('#chap-copy').onclick = async () => { const text = T.chapters(P.marks); if (!text) return toast('Add chapters first: move the playhead and press M'); try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { await Studio.output(new Blob([text], { type: 'text/plain' }), `${outName()} chapters.txt`, { document: false }); } };
  function drawMarks() {
    const box = $('#marks');
    if (box.contains(document.activeElement) && box.children.length === P.marks.length) return;
    box.replaceChildren(...(P.marks.length ? P.marks.map((m) => h('div', { class: 'mk' }, h('button', { title: 'Go there', onclick: () => seek(m.t) }, fmtTime(m.t)), h('input', { class: 'input', value: m.name, 'aria-label': 'Chapter name', oninput: (e) => edit((p) => { p.marks.find((q) => q.t === m.t).name = e.target.value; }, { merge: `mark${m.t}` }) }), h('button', { class: 'btn ghost icon sm', title: 'Remove', onclick: () => edit((p) => { p.marks = p.marks.filter((q) => q.t !== m.t); }) }, icon('x')))) : [h('p', { class: 'hint' }, 'Move the playhead and press M to add one.')]));
  }

  // ---------- Everything on screen ----------
  function render(rebuild = false) {
    $('#empty').hidden = hasDoc;
    Studio.needsDoc(hasDoc);
    $('#desk').hidden = $('#side').hidden = !hasDoc;
    $('#work').classList.toggle('no-side', !hasDoc);
    $('#undo').disabled = !undos.length; $('#redo').disabled = !redos.length;
    if (!hasDoc) return void setRange(0, 0);
    $('#t-total').textContent = `/ ${fmtTime(total(), true)}`;
    if (rebuild || shownFor !== `${sel}|${find(sel)?.takes?.length || 0}`) buildEdit(); else for (const s of syncers) s();
    const c = cleanClip(), s = c && sounds.get(c.src);
    $('#clean-what').textContent = c?.name || 'Nothing to clean'; $('#c-original').hidden = !s?.root;
    $$('#loud button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === String(P.loud))));
    $('#loud-hint').textContent = Object.values(LOUD).find(([v]) => v === P.loud)?.[1] || `Set to ${P.loud} LUFS.`;
    if (texts.size && !$('[data-panel="text"]').hidden) drawWords();
    drawMarks(); drawRows();
  }
  render(true); meters();

  /** Brings a clip's highest peak to -1 dB. */
  async function normalizeClip(c) { const s = sounds.get(c.src), a = Math.floor(c.in * s.rate), b = Math.ceil(c.out * s.rate); let top = 0; for (const d of s.channels) for (let i = a; i < b; i++) top = Math.max(top, Math.abs(d[i] || 0)); if (!top) throw new Error('This clip is silent'); edit(() => { find(c.id).vol = fromDb(-1) / top; }); }

  // ---------- Agent tools (see mcp.json) ----------
  const need = () => { if (!hasDoc) throw new Error('No audio is open. Use open first.'); return P; };
  const num = (v, a, b, name) => { const n = Number(v); if (!Number.isFinite(n) || n < a || n > b) throw new Error(`${name} must be ${a} to ${b}`); return n; };
  const between = (start, end) => { need(); const d = total(), a = start == null ? 0 : +start, b = end == null ? d : +end; if (!(a >= 0 && b <= d + 0.01 && b > a)) throw new Error(`Times must be within 0–${d.toFixed(2)} s with start before end`); return [a, Math.min(b, d)]; };
  const r3 = (v) => +(+v).toFixed(3), trackId = (id) => { if (id == null) return null; if (!trackBy(id)) throw new Error(`There is no track ${id}`); return [id]; };
  const clipInfo = (c) => ({ id: c.id, name: c.name, start: r3(c.start), end: r3(T.endOf(c)), in: r3(c.in), out: r3(c.out), speed: c.speed, pitch: c.pitch, volume_db: c.vol ? +toDb(c.vol).toFixed(1) : null, fade_in: c.fadeIn, fade_out: c.fadeOut, ...(c.takes ? { takes: c.takes.length } : {}) });
  const info = () => (hasDoc ? { name: outName(), seconds: r3(total()), tracks: P.tracks.map((t) => ({ id: t.id, name: t.name, role: t.role, volume_db: t.vol ? +toDb(t.vol).toFixed(1) : null, pan: t.pan, mute: t.mute, solo: t.solo, effects: t.fx, clips: t.clips.map(clipInfo) })), chapters: P.marks, music_ducking: P.duck, fade_in: P.fadeIn, fade_out: P.fadeOut, effects: P.fx, loudness_target: P.loud } : null);
  const FX = { bass: ['low', -18, 12], middle: ['mid', -12, 12], treble: ['high', -18, 12], cut_below: ['cut', 0, 400], compress: ['comp', 0, 1], reverb: ['reverb', 0, 1], room_size: ['room', 0, 1], echo: ['echo', 0, 0.9], echo_time: ['echoTime', 0.05, 1] };
  Studio.tools({
    describe: () => ({ audio: info(), formats: $$('#fmt button').map((b) => b.dataset.f), effect_presets: Object.keys(PRESETS), can_undo: undos.length }),
    async open({ path }) { await load(await Studio.fileArg(path)); return info(); },
    async add_sound({ path, start, track, role = 'music' }) {
      const s = await decode(await Studio.fileArg(path));
      if (!hasDoc) { addTrack(s, { at: +start || 0, role }); undos = []; fit(); return info(); }
      const at = start == null ? null : num(start, 0, 86400, 'start');
      if (track != null) { const [id] = trackId(track), c = addEnd(s, id); if (at != null) edit(() => { find(c.id).start = at; }, { merge: 'x' }); return clipInfo(find(c.id)); }
      return clipInfo(addTrack(s, { at: at ?? 0, role: role === 'voice' ? 'voice' : 'music' }));
    },
    async keep({ start, end }) { const s = between(start, end); edit((p) => T.keep(p, ...s)); fit(); return info(); },
    async remove({ start, end, track, close_gap = true }) { const s = between(start, end); edit((p) => T.remove(p, ...s, { close: close_gap !== false, only: trackId(track) })); return info(); },
    async silence({ start, end, track }) { const s = between(start, end); edit((p) => T.remove(p, ...s, { close: false, only: trackId(track) })); return info(); },
    async split({ time: t, track }) { need(); const made = edit((p) => T.split(p, num(t, 0, total(), 'time'), trackId(track))); if (!made.length) throw new Error('No clip is under that time'); return { new_clips: made }; },
    async update_clip({ id, start, in: a, out: b, speed, pitch, volume_db, fade_in, fade_out, track, volume_points }) {
      need(); const c = find(id); if (!c) throw new Error(`There is no clip ${id}`);
      const s = sounds.get(c.src), q = structuredClone(c);
      if (start != null) q.start = num(start, 0, 86400, 'start');
      if (a != null) q.in = num(a, 0, s.length, 'in'); if (b != null) q.out = num(b, 0, s.length + 0.01, 'out');
      if (q.out - q.in < T.MIN) throw new Error('out must be after in');
      if (speed != null) q.speed = num(speed, 0.5, 3, 'speed'); if (pitch != null) q.pitch = Math.round(num(pitch, -12, 12, 'pitch'));
      if (volume_db != null) q.vol = fromDb(num(volume_db, -80, 36, 'volume_db')); if (fade_in != null) q.fadeIn = num(fade_in, 0, T.len(q), 'fade_in'); if (fade_out != null) q.fadeOut = num(fade_out, 0, T.len(q), 'fade_out');
      if (volume_points !== undefined) q.points = volume_points?.length ? volume_points.map((x) => ({ t: num(x.time, 0, T.len(q), 'time'), v: num(x.volume, 0, 1.5, 'volume') })).sort((x, y) => x.t - y.t) : null;
      const to = trackId(track);
      edit((p) => { const from = T.trackOf(p, id), i = from.clips.findIndex((x) => x.id === id); from.clips.splice(i, 1); (to ? trackBy(to[0]) : from).clips.push(q); });
      await prepare();
      return clipInfo(find(id));
    },
    async update_track({ id, name, role, volume_db, pan, mute, solo, preset, effects: fx }) {
      need(); const mix = id === 'mix';
      if (!mix) trackId(id ?? '');
      const o = {};
      if (preset != null) { if (!(preset in PRESETS)) throw new Error(`preset must be one of: ${Object.keys(PRESETS).join(', ')}`); o.fx = PRESETS[preset] && { ...PRESETS[preset] }; }
      if (fx) { o.fx = { ...(o.fx ?? (mix ? P.fx : trackBy(id).fx)) }; for (const [k, v] of Object.entries(fx)) { if (!FX[k]) throw new Error(`Unknown effect ${k}. Use: ${Object.keys(FX).join(', ')}`); o.fx[FX[k][0]] = num(v, FX[k][1], FX[k][2], k); } }
      if (!mix) { if (name != null) o.name = String(name).slice(0, 60); if (role != null) o.role = role === 'voice' ? 'voice' : 'music'; if (volume_db != null) o.vol = fromDb(num(volume_db, -80, 24, 'volume_db')); if (pan != null) o.pan = num(pan, -1, 1, 'pan'); if (mute != null) o.mute = Boolean(mute); if (solo != null) o.solo = Boolean(solo); }
      edit(() => Object.assign(mix ? P : trackBy(id), o));
      return info();
    },
    async mix({ music_ducking, fade_in, fade_out, loudness }) { need(); const o = {}; if (music_ducking != null) o.duck = num(music_ducking, 0, 1, 'music_ducking'); if (fade_in != null) o.fadeIn = num(fade_in, 0, 60, 'fade_in'); if (fade_out != null) o.fadeOut = num(fade_out, 0, 60, 'fade_out'); if (loudness !== undefined) o.loud = loudness == null || loudness === 0 ? null : num(loudness, -40, -5, 'loudness'); edit((p) => Object.assign(p, o)); return info(); },
    async delete({ id }) { need(); if (!find(id) && !trackBy(id)) throw new Error(`There is nothing called ${id}`); sel = id; setRange(0, 0); removeSel(); return info(); },
    async fade({ direction = 'in', seconds = 2 }) { need(); const s = num(seconds, 0, total(), 'seconds'); edit((p) => { p[direction === 'out' ? 'fadeOut' : 'fadeIn'] = s; }); return info(); },
    async volume({ db, start, end, track }) { const s = between(start, end); edit((p) => T.level(p, ...s, fromDb(clamp(+db || 0, -48, 48)), trackId(track))); return info(); },
    async normalize({ start, end }) { const [a, b] = between(start, end), { peak } = await measure({ ...P, loud: null }, { from: a, to: b }); if (peak < -90) throw new Error('That part is silent'); edit((p) => T.level(p, a, b, fromDb(-1 - peak))); return info(); },
    async clean({ what = 'enhance', amount = 0.7, clip, noise_start, noise_end }) {
      need(); const job = { enhance: 'enhance', noise: 'denoise', hum: 'dehum', clicks: 'declick', echo: 'dereverb' }[what]; if (!job) throw new Error('what must be enhance, noise, hum, clicks or echo');
      if (clip != null && !find(clip)) throw new Error(`There is no clip ${clip}`);
      return clean(job, { amount: num(amount, 0.1, 1, 'amount'), ...(clip ? { clip: find(clip) } : {}), learn: noise_start != null && noise_end != null ? { a: +noise_start, b: +noise_end } : null });
    },
    async silences({ remove = false, quieter_than_db = -42, longer_than = 0.6, leave = 0.12 }) { need(); const list = await findQuiet({ below: num(quieter_than_db, -90, -10, 'quieter_than_db'), least: num(longer_than, 0.1, 60, 'longer_than'), pad: num(leave, 0, 2, 'leave') }); if (remove) { edit((p) => T.removeAll(p, list)); fit(); } return { found: list.map((x) => x.map(r3)), removed: Boolean(remove), seconds: r3(total()) }; },
    async chapters({ list }) { need(); if (list) { const l = list.map((x) => ({ t: num(x.time, 0, total(), 'time'), name: String(x.name || 'Chapter').slice(0, 100) })).sort((a, b) => a.t - b.t); edit((p) => { p.marks = l; }); } return { chapters: P.marks, text: T.chapters(P.marks) }; },
    async transcript({ model = 'small', again = false }) {
      need();
      if (!(model in Speech.MODELS)) throw new Error('model must be small or better');
      if (again && !writing) texts.clear();
      const missing = speechClips().some((c) => !texts.has(rootOf(c.src)));
      if (!writing && missing) {
        if (!(await Speech.state())[model]) throw new Error('The speech model is not downloaded yet. The person can get it under Words in Audio Studio.');
        const job = writing = writeOut({ model }, (v) => { job.at = v; });
        job.catch((err) => toast(err.message, 'error')).finally(() => { writing = null; lookModels(); });
      }
      if (writing) await Promise.race([Promise.resolve(writing), new Promise((r) => setTimeout(r, 40000))]);
      const words = wordsNow();
      return { done: !writing, ...(writing ? { note: 'Still listening. Call transcript again for the rest.' } : {}), text: words.map((w) => w.text).join(' '), words: words.map((w) => [r3(w.start), r3(w.end), w.text]) };
    },
    async loudness() { need(); const r = await measure({ ...P, loud: null }); return { lufs: Number.isFinite(r.lufs) ? +r.lufs.toFixed(1) : null, peak_db: +r.peak.toFixed(1), target: P.loud }; },
    async voice_tag({ path, every = 20, db = -6 }) { need(); voiceTag(await decode(await Studio.fileArg(path)), clamp(+every || 20, 1, 600), fromDb(clamp(+db || 0, -40, 12))); return info(); },
    async brand_clip({ kind = 'intro' }) { if (!/^(intro|outro)$/.test(kind)) throw new Error('kind must be intro or outro'); return clipInfo(await branded(kind)); },
    undo() { undo(); return info(); },
    async levels({ points = 60 }) {
      need(); await prepare();
      const n = clamp(Math.round(points), 10, 500), size = Math.max(1, Math.round((total() * RATE) / n)), m = mixer({ ...P, loud: null }), list = [];
      for (let i = 0; i < n; i++) { let top = 0; for (const d of m.next(size)) for (const v of d) top = Math.max(top, Math.abs(v)); list.push(top ? Math.max(-120, +toDb(top).toFixed(1)) : -120); }
      return { seconds_per_point: r3(size / RATE), peak_db: list };
    },
    save_project({ name } = {}) { return project.result(name); },
    async save({ format: id = 'mp3', bitrate = 192000, mono = false, name, start, end }) {
      await ready;
      const f = FORMATS.find((x) => x.id === id);
      if (!f || !$(`#fmt [data-f="${id}"]`)) throw new Error(`Format not available here: ${id}`);
      const [a, b] = between(start, end), blob = await encode({ format: f, bitrate, mono, from: a, to: end == null ? null : b });
      return Studio.saveResult(blob, `${String(name || outName()).replace(/\.[a-z0-9]+$/i, '')}.${f.ext}`);
    },
  });
})();
