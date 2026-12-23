// Video Studio: the editor. timeline.js holds the project, engine.js draws, mixes and exports it.
(() => {
  'use strict';
  const { $, $$, h, icon, toast, task, pick, onDrop, download, fmtBytes, fmtTime, baseName, host, progress } = Studio;
  const MB = Mediabunny, T = Timeline, E = Engine;
  try { MB.registerMp3Encoder(); } catch { /* MP3 output stays off */ }

  const VIDEO = 'video/*,.mp4,.mov,.m4v,.webm,.mkv,.ts', ACCEPT = `${VIDEO},image/*`, SOUND = 'audio/*,.mp3,.wav,.m4a,.ogg,.opus,.flac,.aac';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---------- State ----------
  let P = T.fresh(), wm = null, auto = true; // auto: the first clip decides size and frame rate
  let sel = null;                             // id of the selected item, or 'join:<clip id>'
  let time = 0, pps = 60, hasDoc = false, file = null;
  let undos = [], redos = [];
  const opts = { format: 'mp4' };
  const media = (id) => E.media.get(id);
  const find = (id) => P.main.find((c) => c.id === id) || P.over.find((c) => c.id === id) || P.audio.find((c) => c.id === id) || null;
  const trackOf = (id) => ['main', 'over', 'audio'].find((k) => P[k].some((c) => c.id === id));
  const total = () => T.total(P);
  const snapshot = () => JSON.stringify({ P, wm, auto });

  /** Every change to the project goes through here, so it can be undone. */
  function edit(fn, { merge = null } = {}) {
    const before = snapshot(), result = fn(P);
    if (snapshot() === before) return result;
    if (!(merge && undos.at(-1)?.merge === merge)) undos.push({ state: before, merge });
    if (undos.length > 200) undos.shift();
    redos = [];
    Studio.unsaved(true);
    changed();
    return result;
  }
  function travel(from, to) {
    if (!from.length) return;
    to.push({ state: snapshot() });
    ({ P, wm, auto } = JSON.parse(from.pop().state));
    if (sel && !find(sel.replace('join:', ''))) sel = null;
    wmUi.sync();
    changed(true);
  }
  const undo = () => travel(undos, redos), redo = () => travel(redos, undos);
  function changed(rebuild = false) {
    time = clamp(time, 0, total());
    render(rebuild);
    if (playing) restart(); else paint();
  }

  // ---------- Adding things ----------
  const known = (f) => [...E.media.values()].find((m) => m.file === f);
  async function bring(f, path) {
    const m = known(f) || await E.addMedia(f, path);
    E.thumbs(m, drawRows).catch((err) => console.warn('No thumbnails', err));
    E.peaks(m, drawRows).catch((err) => console.warn('No waveform', err));
    return m;
  }
  const clipOf = (m) => T.clip(m.kind === 'image' ? { type: 'image', media: m.id, in: 0, out: 4, move: 'in', vol: 0 } : { media: m.id, in: 0, out: m.duration });
  function adopt(m) {
    if (!auto || P.main.length || !m.width) return;
    const k = Math.min(1, 3840 / Math.max(m.width, m.height));
    P.w = Math.round((m.width * k) / 2) * 2; P.h = Math.round((m.height * k) / 2) * 2;
    P.fps = m.fps ? clamp(Math.round(m.fps), 10, 60) : 30;
  }
  async function addClips(files, at = null) {
    const list = [];
    for (const f of files) { const m = await bring(f.file || f, f.path); if (m.kind === 'sound') await addSound(m); else list.push(m); }
    if (!list.length) return null;
    const made = list.map(clipOf), where = at ?? (P.main.length ? nextJoin() : 0);
    edit((p) => { adopt(list[0]); T.insertAt(p, where, made); });
    pickItem(made[0].id);
    const bad = list.find((m) => !m.canDecode && m.kind === 'video');
    if (bad) toast(`This browser cannot show the video in ${bad.name}. It would be black.`, 'error');
    return made;
  }
  /** After the selected clip, or at the end. */
  const nextJoin = () => { const x = T.place(P.main).find((q) => q.clip.id === sel); return x ? x.end : total(); };
  async function addSound(f, { at = time, role = 'music' } = {}) {
    const m = f.id ? f : await bring(f);
    if (!m.canHear) throw new Error(`${m.name} has no sound this browser can read`);
    const room = total() - at, item = T.sound({ media: m.id, start: at, in: 0, out: role === 'music' && P.main.length && room > 1 ? Math.min(m.duration, room) : m.duration, role, vol: role === 'music' ? 0.5 : 1, fadeOut: role === 'music' ? Math.min(2, m.duration / 4) : 0 });
    edit((p) => p.audio.push(item));
    pickItem(item.id);
    return item;
  }
  async function addPip(f, props = {}) {
    const m = f.id ? f : await bring(f);
    if (m.kind === 'sound') throw new Error('Pick a video or picture');
    const room = Math.max(1, total() - time), o = T.over({ kind: 'pip', media: m.id, start: time, in: 0, dur: Math.min(m.kind === 'image' ? 4 : m.duration, room), speed: 1, vol: 1, x: 0.8, y: 0.78, w: 0.32, shape: 'round', border: null, anim: 'pop', ...props });
    edit((p) => p.over.push(o));
    pickItem(o.id);
    return o;
  }
  function addOver(props) {
    const left = total() - time, o = T.over({ start: left < 0.5 ? Math.max(0, total() - 3) : time, ...props });
    if (!o.dur) { o.start = 0; o.dur = total(); }
    else if (P.main.length) o.dur = Math.max(0.5, Math.min(o.dur, total() - o.start));
    edit((p) => p.over.push(o));
    pickItem(o.id);
    return o;
  }

  function reset() { project.closed(); stop(); P = T.fresh(); wm = null; auto = true; sel = null; time = 0; undos = []; redos = []; opened(null); preview.close(); wmUi.sync(); }
  function opened(f) { file = f; hasDoc = Boolean(P.main.length || P.over.length || P.audio.length); }
  /** Start a new video from a file. */
  async function load(f, path) {
    if (project.is(f)) return project.load(f);
    progress(true);
    try {
      const m = await E.addMedia(f, path);
      if (m.kind === 'sound') throw new Error(`${f.name} has no picture. Add it as music instead`);
      reset();
      await addClips([m.file]);
      E.media.forEach((v, k) => { if (k !== P.main[0].media) { v.input?.dispose?.(); E.media.delete(k); } });
      undos = [];
      opened(f);
      $('#name').value = baseName(f.name).replace(/-edited$/, '') + '-edited';
      Studio.unsaved(false);
      render(true); fit();
    } finally { progress(null); }
  }
  // Everything needed to open this again: the project, and the files it uses.
  const project = Studio.useProject({
    ext: 'videoproject', has: () => hasDoc, name: () => outName(),
    async collect() {
      const state = JSON.parse(snapshot()), used = JSON.stringify(state), uses = (id) => used.includes(`"${id}"`), list = [];
      for (const m of E.media.values()) if (uses(m.id)) list.push({ id: m.id, name: m.name, path: m.path, blob: m.file });
      for (const [id, c] of Layers.assets) if (uses(id)) list.push({ id, kind: 'picture', blob: await new Promise((r) => c.toBlob(r, 'image/png')) });
      for (const [id, l] of Watermark.logos) if (uses(id) && l.bitmap) list.push({ id, kind: 'logo', blob: await new Promise((r) => l.bitmap.toBlob(r, 'image/png')) });
      const small = h('canvas', { width: 160, height: Math.max(1, Math.round((160 * P.h) / P.w)) });
      small.getContext('2d').drawImage($('#view'), 0, 0, small.width, small.height);
      return { state, media: list, thumb: small.toDataURL('image/jpeg', 0.7) };
    },
    async restore({ state, media: list, name }) {
      const old = [...E.media.keys()], made = [];
      for (const m of list) {
        if (!m.kind) { made.push(await E.addMedia(m.file, m.path, m.id)); continue; }
        const bmp = await createImageBitmap(m.file), c = h('canvas', { width: bmp.width, height: bmp.height });
        c.getContext('2d').drawImage(bmp, 0, 0);
        if (m.kind === 'logo') Watermark.logos.set(m.id, { bitmap: c, url: c.toDataURL('image/png') }); else Layers.assets.set(m.id, c);
      }
      reset();
      for (const id of old) if (!made.some((m) => m.id === id)) { media(id)?.input?.dispose?.(); E.media.delete(id); }
      for (const m of made) { E.thumbs(m, drawRows).catch(() => {}); E.peaks(m, drawRows).catch(() => {}); }
      P = { ...T.fresh(), ...state.P }; wm = state.wm || null; auto = Boolean(state.auto);
      opened(null); wmUi.sync();
      $('#name').value = name || 'video';
      render(true); fit(); paint();
    },
  });
  $('#save-project').onclick = () => project.save();
  const chooseClips = (label = 'Could not add') => task(label, async () => {
    const files = await pick({ accept: `${ACCEPT},${SOUND},.${project.ext}`, multiple: true });
    if (!files.length) return;
    const saved = files.find(project.is);
    if (saved) return openSaved(saved);
    if (P.main.length) { await addClips(files); return; }
    const first = files.findIndex((f) => !/^audio\//.test(f.type));
    if (first < 0) { for (const f of files) await addSound(f); return; }
    const keep = [...files]; const [f] = keep.splice(first, 1);
    await load(f);
    if (keep.length) await addClips(keep, total());
    fit();
  });
  $('#open').onclick = () => chooseClips('Could not open');
  $('#add').onclick = $('#add-clip').onclick = () => chooseClips();
  /** A project takes the place of what is open. */
  const openSaved = (f) => ($('[data-titlebar]').hasAttribute('data-unsaved') && !confirm('Open this project? Changes that are not saved will be lost.') ? null : load(f));
  onDrop((files) => task('Could not add', async () => { const saved = files.find(project.is); if (saved) return openSaved(saved); if (!P.main.length) { await load(files[0]); if (files.length > 1) await addClips(files.slice(1), total()); fit(); } else await addClips(files); }), { accept: `${ACCEPT},${SOUND},.${project.ext}`, label: 'Drop videos, pictures or music to add them' });
  host.onOpen((f, path) => task('Could not open', () => load(f, path)));
  Studio.useLibrary({
    thumb: project.thumb,
    accept: [project.ext, 'mp4', 'webm', 'mov', 'm4v', 'mkv', 'png', 'jpg', 'jpeg', 'webp', 'mp3', 'm4a', 'wav', 'srt'],
    async open(f, path) { if (/\.srt$/i.test(f.name)) return void openCaptions(f); await load(f, path); },
    close() { reset(); render(true); },
    onRename: (name) => { $('#name').value = name; PhyTitlebar.refresh(); },
    insert: { label: 'Add to this video', accepts: (n) => !/\.(srt|videoproject)$/i.test(n), run: (f, path) => (P.main.length ? addClips([{ file: f, path }]) : load(f, path)) },
  });

  $('#add-pip').onclick = () => task('Could not add', async () => { const [f] = await pick({ accept: ACCEPT }); if (f) await addPip(f); });
  $('#add-sound').onclick = () => task('Could not add', async () => { const [f] = await pick({ accept: `${SOUND},${VIDEO}` }); if (f) await addSound(f); });

  const TEXTS = {
    Title: { layer: { size: 0.085, y: 0.5 }, anim: 'pop', dur: 4 }, 'Big caption': { layer: { size: 0.06, y: 0.82, color: '#ffe14d', outline: '#000000', font: 'Meme' }, anim: 'pop', dur: 3 },
    Label: { layer: { size: 0.035, x: 0.16, y: 0.1, bg: '#000000b3' }, anim: 'left', dur: 4 }, Quote: { layer: { size: 0.05, font: 'Serif' }, anim: 'fade', dur: 5 }, Typewriter: { layer: { size: 0.045, font: 'Type', bg: '#ffffff', color: '#111318' }, anim: 'fade', dur: 4 },
  };
  $('#texts').append(...Object.entries(TEXTS).map(([name, t]) => h('button', { onclick: () => addOver({ kind: 'layer', anim: t.anim, dur: t.dur, layer: Layers.make('text', { ...t.layer }) }) }, name)));
  const SHAPES = { Blur: ['blur', { round: true }], Pixelate: ['pixel', {}], Arrow: ['arrow', {}], Box: ['rect', {}], Circle: ['ellipse', {}] };
  $('#shapes').append(...Object.entries(SHAPES).map(([name, [type, props]]) => h('button', { onclick: () => addOver({ kind: 'layer', anim: /blur|pixel/.test(type) ? 'none' : 'fade', layer: Layers.make(type, props) }) }, name)),
    h('button', { onclick: () => task('Could not add', async () => { const [f] = await pick({ accept: 'image/*' }); if (f) await addPip(f, { shape: 'plain', w: 0.25, anim: 'pop' }); }) }, 'Sticker or logo'));
  const cardOf = (card) => { const k = Cards.KINDS[card]; return { kind: 'card', card, x: k.x, y: k.y, color: k.color, text: k.text, sub: k.sub, size: 1, opacity: 1, anim: k.anim, dur: k.dur }; };
  $('#cards').append(...Object.entries(Cards.KINDS).map(([card, k]) => {
    const c = h('canvas', { width: 256, height: 144 });
    Cards.draw(c.getContext('2d'), 256, 144, { ...cardOf(card), size: /title|end|frame|progress/.test(card) ? 1 : 1.7, x: card === 'lower' ? 0.06 : 0.5, y: card === 'progress' ? 0.95 : 0.5 }, { t: 1.2, dur: 5, m: { alpha: 1, dx: 0, dy: 0, scale: 1 }, total: 10, now: 4 });
    return h('button', { onclick: () => addOver(cardOf(card)) }, c, k.name);
  }));

  // ---------- Captions ----------
  async function openCaptions(f) { const list = T.parseCaptions(await f.text()); if (!list.length) throw new Error('No captions were found in that file'); setCaptions(list); toast(`Added ${list.length} captions`); }
  const setCaptions = (list) => edit((p) => { p.over = [...p.over.filter((o) => o.kind !== 'caption'), ...list.map((c) => T.over({ kind: 'caption', anim: 'none', start: c.start, dur: c.dur, text: c.text }))]; });
  const captions = () => P.over.filter((o) => o.kind === 'caption');
  $('#cap-add').onclick = () => addOver({ kind: 'caption', anim: 'none', dur: 2.5, text: 'What is said here' });
  $('#cap-open').onclick = () => task('Could not open the captions', async () => { const [f] = await pick({ accept: '.srt,.vtt' }); if (f) await openCaptions(f); });
  $('#cap-save').onclick = () => { const list = captions(); if (!list.length) return toast('There are no captions yet'); Studio.output(new Blob([T.writeCaptions(list)], { type: 'application/x-subrip' }), `${outName()}.srt`, { document: false }); };

  // ---------- Intro and outro: two files with fixed names in this app's folder ----------
  async function branded(kind) {
    const entry = (await host.list('')).find((e) => new RegExp(`(^|/)my ${kind}\\.(mp4|webm)$`, 'i').test(e.path || e.name));
    if (!entry) throw new Error(`Select a clip and choose “Keep as my ${kind}” first`);
    const m = await bring(await host.readFile(entry.path || entry.name), entry.path), made = clipOf(m);
    edit((p) => { adopt(m); T.insertAt(p, kind === 'intro' ? 0 : total(), [made]); });
    pickItem(made.id);
    return made;
  }
  async function keepAs(kind, c) {
    const blob = await render2file({ project: { ...P, main: [{ ...c, trans: null }], over: [], audio: [] }, settings: { ...readSettings(), format: 'mp4', mute: false, height: 0, fps: 0 }, plain: true });
    await host.write(`My ${kind}.mp4`, blob, { mime: 'video/mp4', overwrite: true });
    Studio.library?.refresh();
    toast(`Saved as your ${kind}`);
  }
  for (const kind of ['intro', 'outro']) $(`#${kind}-add`).onclick = () => task(`Could not add the ${kind}`, () => branded(kind));

  // ---------- Recording ----------
  let rec = null;
  function recordBar(what, stopIt) {
    const t0 = Date.now();
    $('#rec-bar').hidden = false; $('#rec-what').textContent = what; $('#rec-time').textContent = '0:00';
    rec = { stopIt, timer: setInterval(() => { $('#rec-time').textContent = fmtTime((Date.now() - t0) / 1000); }, 250) };
  }
  function recordEnd() { clearInterval(rec?.timer); rec = null; $('#rec-bar').hidden = true; }
  $('#rec-stop').onclick = () => rec?.stopIt();
  const gather = (blocks) => { const n = blocks.reduce((a, b) => a + b[0].length, 0); return blocks[0].map((_, c) => { const d = new Float32Array(n); let at = 0; for (const b of blocks) { d.set(b[c], at); at += b[c].length; } return d; }); };

  async function voiceOver() {
    if (rec) return;
    const blocks = [], from = time;
    const cap = await host.capture('mic', { onsound: (ch) => blocks.push(ch), onend: () => { recordEnd(); stop(); muted = false; task('Could not use the recording', async () => { if (blocks.length) await addSound(new File([Sound.wav(gather(blocks), cap.rate)], `Voice ${new Date().toTimeString().slice(0, 8).replaceAll(':', '-')}.wav`, { type: 'audio/wav' }), { at: from, role: 'voice' }); }); } });
    recordBar('Recording voice-over', () => cap.stop());
    // The video plays without sound, so it is not recorded along.
    muted = true; play();
  }
  /** Camera or screen, with the microphone, written to a file as it happens. */
  async function recordVideo(kind) {
    if (rec) return;
    const canvas = h('canvas', { class: `rec-view${kind === 'camera' ? ' mirror' : ''}`, hidden: true }), g = canvas.getContext('2d', { alpha: false });
    document.body.append(canvas);
    let out = null, vs = null, as = null, t0 = 0, last = -1, heard = 0, rate = 48000, queue = Promise.resolve(), cap = null, failed = null;
    const begin = (async () => {
      cap = await host.capture(kind, {
        withMic: true,
        async onframe(frame) {
          if (!cap || failed) return;
          if (!out) {
            const k = Math.min(1, 1920 / Math.max(frame.width, frame.height));
            canvas.width = Math.round((frame.width * k) / 2) * 2; canvas.height = Math.round((frame.height * k) / 2) * 2;
            out = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
            vs = new MB.CanvasSource(canvas, { codec: await MB.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9'], { width: canvas.width, height: canvas.height }), bitrate: MB.QUALITY_HIGH });
            const audio = await MB.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 1, sampleRate: rate });
            if (audio) { as = new MB.AudioBufferSource({ codec: audio, bitrate: 128000 }); out.addAudioTrack(as); }
            out.addVideoTrack(vs);
            await out.start();
            canvas.hidden = false;
            t0 = performance.now(); heard = 0;
          }
          const t = (performance.now() - t0) / 1000;
          if (t - last < 0.015) return;
          last = t;
          g.drawImage(frame, 0, 0, canvas.width, canvas.height);
          await vs.add(t);
        },
        onsound(ch) {
          if (!as || !t0 || failed) return;
          const buf = new AudioBuffer({ length: ch[0].length, numberOfChannels: 1, sampleRate: rate });
          buf.copyToChannel(ch[0], 0); heard += ch[0].length;
          queue = queue.then(() => as.add(buf)).catch((err) => { failed = err; });
        },
        onend: () => { recordEnd(); canvas.remove(); task('Could not use the recording', async () => {
          await queue;
          if (failed) throw failed;
          if (!out || last <= 0) throw new Error('Nothing was recorded');
          await out.finalize();
          const f = new File([out.target.buffer], `${kind === 'camera' ? 'Camera' : 'Screen'} ${new Date().toTimeString().slice(0, 8).replaceAll(':', '-')}.mp4`, { type: 'video/mp4' });
          if (P.main.length) await addClips([f]); else await load(f);
          Studio.unsaved(true);
        }); },
      });
      rate = cap.rate || rate;
    })();
    try { await begin; } catch (err) { canvas.remove(); throw err; }
    recordBar(kind === 'camera' ? 'Recording camera' : 'Recording screen', () => cap.stop());
  }
  const blocked = (what) => (err) => toast(/cancel|abort|denied|not allowed|permission/i.test(`${err.code} ${err.message}`) ? `The ${what} was not allowed` : `Could not record: ${err.message}`, 'error');
  $('#add-voice').onclick = () => voiceOver().catch(blocked('microphone'));
  for (const b of ['#rec-camera', '#add-camera']) $(b).onclick = () => recordVideo('camera').catch(blocked('camera or microphone'));
  for (const b of ['#rec-screen', '#add-screen']) $(b).onclick = () => recordVideo('screen').catch(blocked('screen or microphone'));

  // ---------- Preview ----------
  const view = $('#view'), screen = $('#screen');
  let preview = E.createRenderer({ maxHeight: 720 }), drawing = false, again = false, playing = null, muted = false, actx = null;
  function sizeView() {
    const box = screen.getBoundingClientRect(), k = Math.min(box.width / P.w, box.height / P.h) || 0.1, dpr = Math.min(2, devicePixelRatio || 1), w = Math.max(2, Math.round(P.w * k)), hh = Math.max(2, Math.round(P.h * k));
    Object.assign(view.style, { width: `${w}px`, height: `${hh}px` });
    const W = Math.min(P.w, Math.round(w * dpr)), H = Math.round((W * P.h) / P.w);
    if (view.width !== W || view.height !== H) { view.width = W; view.height = H; }
  }
  /** Draws the current moment. Calls made while a frame is on its way are joined into one more. */
  async function paint() {
    if (!hasDoc) return;
    if (drawing) { again = true; return; }
    drawing = true;
    try {
      do { again = false; const c = back; if (c.width !== view.width || c.height !== view.height) { c.width = view.width; c.height = view.height; } await preview.draw(c.getContext('2d'), c.width, c.height, P, time, { wm, settled: playing ? null : sel }); if (c.width === view.width && c.height === view.height) view.getContext('2d').drawImage(c, 0, 0); } while (again);
    } catch (err) { console.error(err); } finally { drawing = false; }
    placeSel();
  }
  const back = document.createElement('canvas');
  new ResizeObserver(() => { if (hasDoc) { sizeView(); paint(); drawRows(); } }).observe(screen);

  function tick() {
    $('#t-now').textContent = fmtTime(time, true);
    $('#head').style.left = `${PAD + time * pps}px`;
  }
  function seek(t, { follow = true } = {}) {
    time = clamp(t, 0, total());
    tick();
    if (follow) reveal();
    if (playing) restart(); else paint();
  }
  const BLOCK = 0.5;
  function play() {
    if (playing || !hasDoc) return;
    if (time >= total() - 0.05) time = 0;
    actx ||= new AudioContext({ sampleRate: E.RATE });
    actx.resume();
    const me = playing = { base: time, t0: actx.currentTime + 0.12, nodes: new Set(), next: time, busy: false };
    const end = total(), quiet = muted;
    const fill = async () => {
      if (me.busy || quiet) return;
      me.busy = true;
      try {
        while (playing === me && me.next < end && me.next - time < 1.5) {
          const from = me.next, n = Math.round(Math.min(BLOCK, end - from) * E.RATE);
          if (n < 1) break;
          const ch = await E.sound(P, from, n);
          if (playing !== me) return;
          const buf = actx.createBuffer(2, n, E.RATE), node = actx.createBufferSource(), at = me.t0 + (from - me.base);
          ch.forEach((d, c) => buf.copyToChannel(d, c));
          node.buffer = buf; node.connect(actx.destination);
          if (at + n / E.RATE > actx.currentTime) { const late = Math.max(0, actx.currentTime - at); node.start(at + late, late); me.nodes.add(node); node.onended = () => me.nodes.delete(node); }
          me.next = from + n / E.RATE;
        }
      } catch (err) { console.error(err); } finally { me.busy = false; }
    };
    const loop = () => {
      if (playing !== me) return;
      time = Math.min(end, me.base + Math.max(0, actx.currentTime - me.t0));
      tick(); reveal(true); fill(); paint();
      if (time >= end) return stop();
      requestAnimationFrame(loop);
    };
    fill().then(() => { if (playing === me && !quiet && me.next > me.base) { /* sound is ready: start the clock from here if it took long */ const now = actx.currentTime; if (now > me.t0 + 0.05) { for (const n of me.nodes) n.stop(); me.nodes.clear(); me.t0 = now + 0.05; me.next = me.base; } } loop(); });
    $('#play').replaceChildren(icon('pause'));
  }
  function stop() {
    if (!playing) return;
    const was = playing;
    playing = null;
    for (const n of was.nodes) { try { n.stop(); } catch { /* not started */ } }
    $('#play').replaceChildren(icon('play'));
    paint();
  }
  function restart() { stop(); play(); }
  $('#play').onclick = () => (playing ? stop() : play());

  // ---------- Selecting and moving things on the picture ----------
  const layerOf = (o) => (o.kind === 'caption' ? E.captionLayer(P, o) : o.layer);
  function boxOf(o, W, H) {
    if (o.kind === 'card') return Cards.box(o, W, H);
    if (o.kind === 'pip') return E.pipBox(o, W, H);
    return Layers.box(layerOf(o), W, H);
  }
  const showing = (o) => time >= o.start - 1e-6 && time < T.endOf(o) + 1e-6;
  function placeSel() {
    const o = P.over.find((q) => q.id === sel), box = $('#sel');
    box.hidden = !o || !showing(o);
    if (box.hidden) return;
    const v = view.getBoundingClientRect(), s = screen.getBoundingClientRect(), b = boxOf(o, v.width, v.height);
    Object.assign(box.style, { left: `${v.left - s.left + b.cx - b.w / 2}px`, top: `${v.top - s.top + b.cy - b.h / 2}px`, width: `${b.w}px`, height: `${b.h}px`, transform: `rotate(${layerOf(o)?.rot || o.rot || 0}deg)` });
    box.querySelector('i').hidden = /^(progress|frame|title|end)$/.test(o.card || '');
  }
  screen.addEventListener('pointerdown', (e) => {
    if (e.button || !hasDoc) return;
    const v = view.getBoundingClientRect(), W = v.width, H = v.height, x = e.clientX - v.left, y = e.clientY - v.top, grip = e.target.closest('.sel i');
    let o = grip && find(sel);
    if (!o) {
      o = [...P.over].reverse().find((q) => { if (!showing(q) || /^(progress|frame)$/.test(q.card || '')) return false; const b = boxOf(q, W, H), a = (-(layerOf(q)?.rot || q.rot || 0) * Math.PI) / 180, dx = x - b.cx, dy = y - b.cy; return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) < b.w / 2 + 6 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) < b.h / 2 + 6; });
      pickItem(o ? o.id : T.at(P, time).clips.at(-1)?.clip.id || null);
      if (!o) return;
    }
    e.preventDefault(); document.activeElement?.blur?.();
    const target = o.kind === 'layer' ? o.layer : o.kind === 'caption' ? null : o, from = structuredClone(target || E.captionLayer(P, o)), b0 = boxOf(o, W, H), d0 = Math.hypot(x - b0.cx, y - b0.cy) || 1, tag = `move${e.timeStamp}`;
    screen.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const nx = ev.clientX - v.left, ny = ev.clientY - v.top;
      edit((p) => {
        const q = o.kind === 'layer' ? find(o.id).layer : o.kind === 'caption' ? (p.captions ||= {}) : find(o.id);
        if (grip) {
          const k = clamp(Math.hypot(nx - b0.cx, ny - b0.cy) / d0, 0.05, 20);
          if (from.size) q.size = clamp(from.size * k, 0.01, 6);
          else if (o.kind === 'layer' && from.h) { q.w = clamp((Math.abs(nx - b0.cx) * 2) / W, 0.01, 2); q.h = clamp((Math.abs(ny - b0.cy) * 2) / H, 0.01, 2); }
          else q.w = clamp(from.w * k, 0.02, 3);
        } else if (o.kind === 'caption') q.y = clamp(from.y + (ny - y) / H, 0.04, 0.97);
        else {
          q.x = from.x + (nx - x) / W; q.y = from.y + (ny - y) / H;
          if (o.card !== 'lower' && Math.abs(q.x - 0.5) < 0.012) q.x = 0.5;
          if (Math.abs(q.y - 0.5) < 0.012) q.y = 0.5;
        }
      }, { merge: tag });
    };
    const up = () => { screen.removeEventListener('pointermove', move); screen.removeEventListener('pointerup', up); screen.removeEventListener('pointercancel', up); };
    screen.addEventListener('pointermove', move); screen.addEventListener('pointerup', up); screen.addEventListener('pointercancel', up);
  });
  screen.addEventListener('dblclick', () => $('#edit textarea')?.focus());
  function pickItem(id, { tab = true } = {}) {
    sel = id;
    if (tab && id) showTab('edit');
    render();
    paint();
  }

  // ---------- Timeline ----------
  const PAD = 14, tl = $('#tl'), rows = $('#rows');
  function reveal(ahead = false) {
    const x = PAD + time * pps, a = tl.scrollLeft, w = tl.clientWidth;
    if (x < a + 10 || x > a + w - (ahead ? 40 : 10)) tl.scrollLeft = Math.max(0, x - (ahead ? 60 : w / 2));
  }
  function fit() { pps = clamp((tl.clientWidth - PAD * 2 - 20) / Math.max(1, total()), 0.5, 400); drawRows(); tl.scrollLeft = 0; }
  function zoom(k, x = null) {
    const at = x ?? PAD + time * pps - tl.scrollLeft, t = (tl.scrollLeft + at - PAD) / pps;
    pps = clamp(pps * k, 0.5, 800); drawRows(); tl.scrollLeft = PAD + t * pps - at;
  }
  function ruler() {
    const c = $('#ruler'), w = tl.clientWidth, k = devicePixelRatio || 1, g = c.getContext('2d'), css = getComputedStyle(c);
    c.width = w * k; c.height = 24 * k; c.style.width = `${w}px`;
    g.scale(k, k); g.fillStyle = css.color; g.strokeStyle = css.color; g.font = '10.5px system-ui'; g.textBaseline = 'middle';
    const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600].find((s) => s * pps > 64) || 3600, from = Math.max(0, Math.floor((tl.scrollLeft - PAD) / pps / step) * step);
    for (let t = from; PAD + t * pps - tl.scrollLeft < w; t += step) {
      const x = PAD + t * pps - tl.scrollLeft;
      g.globalAlpha = 0.65; g.fillText(fmtTime(t, step < 1), x + 4, 11);
      g.globalAlpha = 0.25; g.fillRect(x, 4, 1, 20);
      for (let i = 1; i < 5; i++) g.fillRect(x + (i * step * pps) / 5, 18, 1, 6);
    }
    g.globalAlpha = 1; g.fillStyle = getComputedStyle($('#play')).backgroundColor;
    for (const m of P.marks) { const x = PAD + m.t * pps - tl.scrollLeft; g.beginPath(); g.moveTo(x, 2); g.lineTo(x + 9, 6); g.lineTo(x, 10); g.closePath(); g.fill(); g.fillRect(x, 2, 1.5, 22); }
  }
  tl.addEventListener('scroll', () => { ruler(); drawStrips(); });
  tl.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.01), e.clientX - tl.getBoundingClientRect().left); } }, { passive: false });

  const nameOf = (o) => (o.kind === 'card' ? Cards.KINDS[o.card].name + (o.text ? `: ${o.text}` : '') : o.kind === 'caption' ? o.text : o.kind === 'layer' ? (o.layer.type === 'text' ? o.layer.text : { blur: 'Blur', pixel: 'Pixelate', arrow: 'Arrow', rect: 'Box', ellipse: 'Circle', image: 'Picture', line: 'Line' }[o.layer.type]) : media(o.media)?.name || 'Clip') + (o.speed && o.speed !== 1 ? ` · ${o.speed}×` : '');
  function drawRows() {
    if (!hasDoc) return;
    const placed = T.place(P.main), over = T.lanes(P.over), snd = T.lanes(P.audio), end = Math.max(total(), ...P.over.map(T.endOf), ...P.audio.map(T.endOf), 0);
    $('#tl-in').style.width = `${PAD * 2 + end * pps + 60}px`;
    const chip = (o, start, length, cls) => h('div', { class: `it ${cls}${o.id === sel ? ' on' : ''}`, 'data-id': o.id, title: nameOf(o), style: `left:${PAD + start * pps}px;width:${Math.max(6, length * pps)}px` }, cls === 'main' || cls === 'music' || cls === 'voice' || cls === 'pip' ? h('canvas') : null, h('span', {}, nameOf(o)), h('i', { class: 'g a', 'data-g': 'a' }), h('i', { class: 'g b', 'data-g': 'b' }));
    const list = [];
    for (let r = over.count - 1; r >= 0; r--) list.push(h('div', { class: 'row' }, ...P.over.filter((o) => over.rows.get(o.id) === r).map((o) => chip(o, o.start, T.len(o), o.kind))));
    list.push(h('div', { class: 'row main' }, ...placed.map((x) => chip(x.clip, x.start, x.end - x.start, 'main')),
      ...placed.slice(1).map((x) => h('button', { class: `joint${x.clip.trans ? ' has' : ''}${sel === `join:${x.clip.id}` ? ' on' : ''}`, 'data-join': x.clip.id, title: x.clip.trans ? 'Change the transition' : 'Add a transition', style: `left:${PAD + (x.start + x.overlap / 2) * pps}px` }, x.clip.trans ? '⋈' : '+'))));
    for (let r = 0; r < snd.count; r++) list.push(h('div', { class: 'row snd' }, ...P.audio.filter((o) => snd.rows.get(o.id) === r).map((o) => chip(o, o.start, T.len(o), o.role))));
    rows.replaceChildren(...list);
    ruler(); drawStrips(); tick();
  }
  /** Pictures and waveforms inside the clips, only for the part in view. */
  function drawStrips() {
    const a = tl.scrollLeft, w = tl.clientWidth, k = Math.min(2, devicePixelRatio || 1);
    for (const el of rows.querySelectorAll('.it')) {
      const c = el.querySelector('canvas'), o = c && find(el.dataset.id), m = o && media(o.media);
      if (!m) continue;
      const left = parseFloat(el.style.left), width = parseFloat(el.style.width), from = Math.max(0, a - left - 20), to = Math.min(width, a + w - left + 20), hh = el.clientHeight;
      if (to <= from) continue;
      c.width = Math.max(1, (to - from) * k); c.height = hh * k; Object.assign(c.style, { left: `${from}px`, width: `${to - from}px`, height: `${hh}px` });
      const g = c.getContext('2d'); g.scale(k, k);
      const src = (x) => o.in + ((from + x) / pps) * (o.speed || 1);
      if (m.thumbs?.length) { const tw = (hh * m.thumbs[0].c.width) / m.thumbs[0].c.height, first = -(from % tw); for (let x = first; x < to - from; x += tw) { const t = src(x + tw / 2); const best = m.thumbs.reduce((p, q) => (Math.abs(q.t - t) < Math.abs(p.t - t) ? q : p)); g.drawImage(best.c, x, 0, tw + 0.5, hh); } }
      if (m.peaks && o.vol > 0) {
        const main = Boolean(m.thumbs?.length), base = main ? hh : hh / 2, high = main ? hh * 0.4 : hh * 0.46;
        g.fillStyle = main ? '#fffc' : getComputedStyle(el).color; g.globalAlpha = main ? 0.75 : 0.6;
        for (let x = 0; x < to - from; x += 2) { const i = Math.floor(src(x) * 50), j = Math.max(i + 1, Math.floor(src(x + 2) * 50)); let v = 0; for (let q = i; q < j; q++) v = Math.max(v, m.peaks[q] || 0); v = Math.min(1, v * o.vol) * high; main ? g.fillRect(x, base - v, 1.4, v) : g.fillRect(x, base - v, 1.4, v * 2 || 1); }
      }
    }
  }

  tl.addEventListener('pointerdown', (e) => {
    if (e.button || !hasDoc) return;
    const joint = e.target.closest('[data-join]');
    if (joint) return pickItem(`join:${joint.dataset.join}`);
    const box = tl.getBoundingClientRect(), timeAt = (ev) => (ev.clientX - box.left + tl.scrollLeft - PAD) / pps, el = e.target.closest('.it'), tag = `drag${e.timeStamp}`;
    if (e.clientX - box.left > tl.clientWidth || e.clientY - box.top > tl.clientHeight) return; // The scrollbars.
    tl.focus({ preventScroll: true });
    let move, done = () => {};
    if (!el) {
      if (!e.target.closest('.ruler') && sel) pickItem(null);
      const was = playing; stop();
      move = (ev) => seek(timeAt(ev), { follow: false });
      move(e);
      done = () => { if (was) play(); };
    } else {
      const id = el.dataset.id, grip = e.target.dataset.g, o0 = structuredClone(find(id)), track = trackOf(id), t0 = timeAt(e), near = T.snapTimes(P, id).concat(time), m = media(o0.media), most = m && Number.isFinite(m.duration) ? m.duration : 36000, tol = 8 / pps;
      const x0 = track === 'main' ? T.place(P.main).find((q) => q.clip.id === id) : { start: o0.start, end: T.endOf(o0) };
      if (sel !== id) pickItem(id);
      let went = false;
      move = (ev) => {
        const d = timeAt(ev) - t0;
        if (!went && Math.abs(d * pps) < 4) return;
        went = true;
        if (grip) {
          const edge = grip === 'a' ? x0.start : x0.end, to = T.snap(edge + d, near, tol) - edge, sp = o0.speed || 1;
          edit((p) => {
            const o = find(id);
            if (track === 'main') T.editMain(p, () => { if (grip === 'a') o.in = clamp(o0.in + to * sp, 0, o0.out - T.MIN * sp); else o.out = clamp(o0.out + to * sp, o0.in + T.MIN * sp, most); });
            else if (track === 'audio') { if (grip === 'a') { o.in = clamp(o0.in + to * sp, Math.max(0, o0.in - o0.start * sp), o0.out - T.MIN * sp); o.start = o0.start + (o.in - o0.in) / sp; } else o.out = clamp(o0.out + to * sp, o0.in + T.MIN * sp, most); }
            else if (grip === 'a') { const s = clamp(to, Math.max(-o0.start, o0.in != null && m?.kind === 'video' ? -o0.in / sp : -1e9), o0.dur - T.MIN); o.start = o0.start + s; o.dur = o0.dur - s; if (o0.in != null) o.in = o0.in + s * sp; }
            else o.dur = clamp(o0.dur + to, T.MIN, o0.in != null && m?.kind === 'video' ? (most - o0.in) / sp : 36000);
          }, { merge: tag });
          if (track === 'main') { const x = T.place(P.main).find((q) => q.clip.id === id); seek(grip === 'a' ? x.start : Math.max(x.start, x.end - 0.02), { follow: false }); }
        } else if (track === 'main') {
          const row = rows.querySelector('.row.main'), t = timeAt(ev), all = T.place(P.main);
          let i = all.findIndex((q) => t < (q.start + q.end) / 2); if (i < 0) i = all.length;
          rows.querySelectorAll('.drop-at').forEach((q) => q.remove());
          row.append(h('div', { class: 'drop-at', style: `left:${PAD + (i < all.length ? all[i].start : total()) * pps}px` }));
          row.querySelector(`[data-id="${id}"]`)?.classList.add('moving');
          done = () => { rows.querySelectorAll('.drop-at').forEach((q) => q.remove()); moveClip(id, i); drawRows(); };
        } else {
          const L = x0.end - x0.start, a = T.snap(x0.start + d, near, tol), b = T.snap(x0.end + d, near, tol), s = Math.abs(a - x0.start - d) > 1e-9 || Math.abs(b - x0.end - d) < 1e-9 ? a : b - L;
          edit(() => { find(id).start = Math.max(0, s); }, { merge: tag });
        }
      };
      done = () => { if (!went && !e.shiftKey) seek(clamp(t0, 0, total()), { follow: false }); };
      const quick = done; done = () => quick();
    }
    tl.setPointerCapture(e.pointerId);
    const up = () => { tl.removeEventListener('pointermove', move); tl.removeEventListener('pointerup', up); tl.removeEventListener('pointercancel', up); done(); };
    tl.addEventListener('pointermove', move); tl.addEventListener('pointerup', up); tl.addEventListener('pointercancel', up);
  });
  tl.addEventListener('dblclick', (e) => { if (e.target.closest('.it')) $('#edit textarea')?.focus(); });

  function moveClip(id, index) { edit((p) => T.editMain(p, (m) => { const from = m.findIndex((c) => c.id === id); let i = index; if (from < i) i--; const [c] = m.splice(from, 1); m.splice(clamp(i, 0, m.length), 0, c); })); }

  // ---------- Commands ----------
  function removeItems(ids) {
    edit((p) => {
      for (const id of ids) if (id.startsWith('join:')) { const c = find(id.slice(5)); if (c) T.editMain(p, () => { c.trans = null; }); }
      if (ids.some((id) => p.main.some((c) => c.id === id))) T.editMain(p, (m) => { for (const id of ids) { const i = m.findIndex((c) => c.id === id); if (i >= 0) m.splice(i, 1); } });
      p.over = p.over.filter((o) => !ids.includes(o.id)); p.audio = p.audio.filter((o) => !ids.includes(o.id));
    });
  }
  const underHead = () => find(sel) && trackOf(sel) === 'main' ? find(sel) : T.at(P, time).clips.at(-1)?.clip;
  $('#split').onclick = () => { const it = sel && find(sel), made = edit((p) => T.split(p, time, it && trackOf(sel) !== 'main' ? [sel] : null)); made?.length ? pickItem(made.at(-1), { tab: false }) : toast('Move the playhead inside a clip first'); };
  const trimTo = (side) => { const c = T.at(P, time).clips.at(-1)?.clip, x = c && T.place(P.main).find((q) => q.clip === c); if (!x) return; const s = T.sourceTime(c, x.start, time); edit((p) => T.editMain(p, () => { if (side === 'in') c.in = Math.min(s, c.out - T.MIN * c.speed); else c.out = Math.max(s, c.in + T.MIN * c.speed); })); seek(side === 'in' ? T.place(P.main).find((q) => q.clip === c).start : time); };
  $('#cut-in').onclick = () => trimTo('in');
  $('#cut-out').onclick = () => trimTo('out');
  $('#del').onclick = () => { const id = sel || underHead()?.id; if (!id) return; sel = null; removeItems([id]); };
  $('#dup').onclick = () => {
    const o = find(sel) || underHead();
    if (!o) return;
    const track = trackOf(o.id), copy = { ...structuredClone(o), id: T.id(o.id[0]) };
    edit((p) => { if (track === 'main') T.editMain(p, (m) => m.splice(m.indexOf(o) + 1, 0, { ...copy, trans: null })); else { copy.start = T.endOf(o); p[track].push(copy); } });
    pickItem(copy.id, { tab: false });
  };
  const addMark = (t = time, name) => edit((p) => { if (!p.marks.some((m) => Math.abs(m.t - t) < 0.2)) p.marks.push({ t: +t.toFixed(3), name: name || `Chapter ${p.marks.length + 1}` }); p.marks.sort((a, b) => a.t - b.t); });
  $('#mark').onclick = () => { addMark(); toast('Chapter added. Name it under Export.'); };
  $('#undo').onclick = undo; $('#redo').onclick = redo;
  $('#zoom-in').onclick = () => zoom(1.5); $('#zoom-out').onclick = () => zoom(1 / 1.5); $('#zoom-fit').onclick = fit;
  async function freeze() {
    const t = time, c = await frameCanvas(t, true), f = new File([await new Promise((r) => c.toBlob(r, 'image/png'))], 'Freeze frame.png', { type: 'image/png' }), m = await bring(f), made = { ...clipOf(m), move: null, out: 2 };
    edit((p) => T.insertAt(p, t, [made]));
    pickItem(made.id);
  }
  /** Moves a clip's sound to its own track. */
  function detach(c) {
    const x = T.place(P.main).find((q) => q.clip.id === c.id), item = T.sound({ media: c.media, start: x.start, in: c.in, out: c.out, speed: c.speed, vol: c.vol, fadeIn: c.fadeIn, fadeOut: c.fadeOut, role: 'voice' });
    edit((p) => { find(c.id).vol = 0; p.audio.push(item); });
    pickItem(item.id);
  }

  // ---------- Side panel ----------
  function showTab(id) { $$('#tabs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === id))); $$('#side [data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== id; }); }
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); });

  const LOOKS = { Vivid: { contrast: 0.12, sat: 0.3 }, Warm: { warm: 0.35, sat: 0.08 }, Cool: { warm: -0.35 }, Film: { fade: 0.6, contrast: 0.08, sat: -0.15, vig: 0.25 }, Mono: { sat: -1, contrast: 0.12 }, Night: { bright: -0.15, warm: -0.3, vig: 0.5 } };
  const pct = (v) => `${Math.round(v * 100)}%`, secs = (v) => `${(+v).toFixed(1)} s`;
  /** Controls write through edit(); syncEdit() refreshes their values without rebuilding, so typing and dragging are never interrupted. */
  let syncers = [], shownFor = null;
  function put(key, value, id = sel) { edit(() => { const o = find(id); if (!o) return; let at = o; const path = key.split('.'); for (const k of path.slice(0, -1)) at = at[k] ||= {}; at[path.at(-1)] = value; if (key === 'look' && value && !Object.values(value).some(Boolean)) o.look = null; }, { merge: `${id}:${key}` }); }
  const get = (key, id = sel) => key.split('.').reduce((a, k) => a?.[k], find(id));
  function slide(label, key, min, max, step, show = pct, { or = 0, write } = {}) {
    const out = h('output'), input = h('input', { type: 'range', min, max, step, 'aria-label': label, oninput: () => (write || ((v) => put(key, v)))(+input.value) });
    syncers.push(() => { const v = get(key) ?? or; input.value = v; out.textContent = show(v); });
    return h('div', { class: 'field' }, h('label', {}, label, out), input);
  }
  function choose(label, key, options, write) {
    const s = h('select', { class: 'input', 'aria-label': label, onchange: () => (write || ((v) => put(key, v)))(s.value === '' ? null : s.value) }, ...Object.entries(options).map(([v, t]) => h('option', { value: v }, t)));
    syncers.push(() => { s.value = get(key) ?? ''; });
    return h('div', { class: 'field' }, h('label', {}, label), s);
  }
  function tint(label, key, or = '#ffffff', optional = false, alpha = '') {
    const c = h('input', { type: 'color', 'aria-label': label, oninput: () => put(key, c.value + alpha) }), on = optional && h('input', { type: 'checkbox', 'aria-label': `Use ${label.toLowerCase()}`, onchange: () => put(key, on.checked ? c.value + alpha : null) });
    syncers.push(() => { const v = get(key); if (on) on.checked = Boolean(v); c.value = (v || or).slice(0, 7); });
    return h('div', { class: 'tint' }, label, h('span', {}, on || '', c));
  }
  function words(label, key, rows2 = 2) { const el = rows2 > 1 ? h('textarea', { class: 'input', rows: rows2, 'aria-label': label, oninput: () => put(key, el.value) }) : h('input', { class: 'input', 'aria-label': label, oninput: () => put(key, el.value) }); syncers.push(() => { if (el.value !== (get(key) ?? '')) el.value = get(key) ?? ''; }); return h('div', { class: 'field' }, h('label', {}, label), el); }
  const chip = (text, run) => h('button', { onclick: run }, text), chips = (...k) => h('div', { class: 'chips' }, ...k), sec = (title, ...k) => h('div', { class: 'sec' }, title ? h('h3', {}, title) : '', ...k);
  const ANIMS = { fade: 'Fade', pop: 'Pop', up: 'Rise', left: 'Slide in', none: 'None' };
  const keySec = () => { const on = h('input', { type: 'checkbox', onchange: () => { put('key', on.checked ? { color: '#00b140', near: 0.16, soft: 0.08 } : null); render(true); } }); syncers.push(() => { on.checked = Boolean(get('key')); }); return sec('Green screen', h('label', { class: 'check' }, on, 'Remove one colour'), ...(get('key') ? [tint('Colour to remove', 'key.color', '#00b140'), slide('Range', 'key.near', 0.02, 0.5, 0.01), slide('Soft edge', 'key.soft', 0.01, 0.3, 0.01)] : [])); };
  const lookSec = () => sec('Colour', chips(chip('None', () => put('look', null)), ...Object.entries(LOOKS).map(([n, l]) => chip(n, () => put('look', { ...l })))), ...[['Brightness', 'bright', -0.6, 0.6], ['Contrast', 'contrast', -0.6, 0.8], ['Saturation', 'sat', -1, 1], ['Warmth', 'warm', -1, 1], ['Faded', 'fade', 0, 1], ['Dark corners', 'vig', 0, 1]].map(([n, k, a, b]) => slide(n, `look.${k}`, a, b, 0.01)));
  const speedTo = (v) => edit((p) => { const o = find(sel); const go = () => { o.speed = v; }; trackOf(sel) === 'main' ? T.editMain(p, go) : go(); }, { merge: `${sel}:speed` });
  const speedCtl = () => [slide('Speed', 'speed', 0.25, 4, 0.05, (v) => `${(+v).toFixed(2)}×`, { or: 1, write: speedTo }), chips(...[0.5, 1, 1.5, 2].map((v) => chip(`${v}×`, () => speedTo(v))))];

  function buildEdit() {
    syncers = [];
    const box = $('#edit'), o = sel && find(sel.replace('join:', ''));
    if (!o) return box.replaceChildren(sec(null, h('p', { class: 'hint' }, 'Select a clip, text, card or sound on the timeline to change it. Drag its edges to trim, or drag it to move it.')));
    const kind = sel.startsWith('join:') ? 'join' : trackOf(sel) === 'main' ? 'clip' : trackOf(sel) === 'audio' ? 'sound' : o.kind, m = media(o.media), out = [];
    if (kind === 'join') {
      const id = o.id, set = (v) => edit((p) => T.editMain(p, () => { find(id).trans = v; }), { merge: `${id}:trans` }), cur = () => find(id).trans;
      const names = { fade: 'Cross-fade', black: 'Through black', slide: 'Slide over', push: 'Push', wipe: 'Wipe', zoom: 'Zoom', circle: 'Circle' };
      const s = h('input', { type: 'range', min: 0.2, max: 3, step: 0.1, 'aria-label': 'Length', oninput: () => cur() && set({ ...cur(), dur: +s.value }) }), v = h('output');
      const kinds = Object.entries(names).map(([k, n]) => { const b = chip(n, () => { set({ type: k, dur: cur()?.dur || 0.8 }); const x = T.place(P.main).find((q) => q.clip.id === id); time = Math.max(0, x.start - 0.3); restart(); setTimeout(() => stop(), (x.overlap + 0.7) * 1000 + 200); }); syncers.push(() => b.setAttribute('aria-pressed', String(cur()?.type === k))); return b; });
      syncers.push(() => { s.value = cur()?.dur || 0.8; v.textContent = secs(cur()?.dur || 0); });
      out.push(sec('Transition', chips(...kinds), h('div', { class: 'field' }, h('label', {}, 'Length', v), s), chips(chip('Use between all clips', () => edit((p) => T.editMain(p, (l) => { const t = cur(); l.forEach((c, i) => { c.trans = i && t ? { ...t } : null; }); }))), chip('None', () => set(null)))));
    } else if (kind === 'clip') {
      out.push(sec('Clip', h('b', {}, nameOf(o)),
        chips(chip('Turn', () => edit((p) => { const c = find(sel); c.rot = (c.rot + 90) % 360; if (auto && p.main.length === 1) [p.w, p.h] = [p.h, p.w]; })), chip('Mirror', () => put('flip', !get('flip'))), chip('Freeze here', () => task('Could not freeze', freeze)), ...(m?.canHear ? [chip('Separate sound', () => detach(o))] : [])),
        choose('Fit', 'fit', { contain: 'Show all of it', cover: 'Fill the screen', blur: 'Show all, blurred edges' }),
        slide('Zoom', 'zoom', 0.2, 4, 0.01, pct, { or: 1 }), slide('Across', 'px', -1, 1, 0.005), slide('Up and down', 'py', -1, 1, 0.005)));
      if (m?.kind === 'image') out.push(sec('Time', slide('Shown for', 'out', 0.2, 30, 0.1, secs, { write: (v) => edit((p) => T.editMain(p, () => { find(sel).out = v; }), { merge: `${sel}:out` }) }), choose('Movement', 'move', { '': 'Still', in: 'Slow zoom in', out: 'Slow zoom out' })));
      else out.push(sec('Speed and sound', ...speedCtl(), slide('Volume', 'vol', 0, 2, 0.01)));
      out.push(sec('Fades', slide('Fade in', 'fadeIn', 0, 5, 0.1, secs), slide('Fade out', 'fadeOut', 0, 5, 0.1, secs)), lookSec(), keySec(),
        sec('Reuse', chips(chip('Keep as my intro', () => task('Could not save', () => keepAs('intro', find(sel)))), chip('Keep as my outro', () => task('Could not save', () => keepAs('outro', find(sel)))))));
    } else if (kind === 'sound') {
      out.push(sec('Sound', h('b', {}, nameOf(o)), slide('Volume', 'vol', 0, 2, 0.01), slide('Fade in', 'fadeIn', 0, 10, 0.1, secs), slide('Fade out', 'fadeOut', 0, 10, 0.1, secs), ...speedCtl(), choose('This is', 'role', { music: 'Music', voice: 'Speech' }, (v) => { put('role', v); drawRows(); })),
        sec('Music under speech', (() => { const s = h('input', { type: 'range', min: 0, max: 1, step: 0.05, 'aria-label': 'Turn music down', oninput: () => edit((p) => { p.duck = +s.value; }, { merge: 'duck' }) }), v = h('output'); syncers.push(() => { s.value = P.duck; v.textContent = P.duck ? pct(P.duck) : 'Off'; }); return h('div', { class: 'field' }, h('label', {}, 'Turn music down', v), s); })(), h('p', { class: 'hint' }, 'Music drops while there is sound in the clips or voice-overs.')));
    } else if (kind === 'caption') {
      const style = (k, v) => edit((p) => { (p.captions ||= {})[k] = v; }, { merge: `cap:${k}` }), cs = () => E.captionLayer(P, o);
      const size = h('input', { type: 'range', min: 0.02, max: 0.12, step: 0.002, 'aria-label': 'Size', oninput: () => style('size', +size.value) }), col = h('input', { type: 'color', 'aria-label': 'Colour', oninput: () => style('color', col.value) }), bg = h('input', { type: 'checkbox', onchange: () => style('bg', bg.checked ? '#000000b3' : null) }), ol = h('input', { type: 'checkbox', onchange: () => style('outline', ol.checked ? '#000000' : null) });
      syncers.push(() => { const c = cs(); size.value = c.size; col.value = c.color; bg.checked = Boolean(c.bg); ol.checked = Boolean(c.outline); });
      out.push(sec('Caption', words('Words', 'text')), sec('All captions', h('div', { class: 'field' }, h('label', {}, 'Size'), size), h('div', { class: 'tint' }, 'Colour', h('span', {}, col)), h('label', { class: 'check' }, bg, 'Dark box'), h('label', { class: 'check' }, ol, 'Outline'), h('p', { class: 'hint' }, 'Drag a caption up or down on the picture to move them all.')));
    } else if (kind === 'card') {
      const k = Cards.KINDS[o.card], second = { subscribe: 'After the click', like: 'Second button', lower: 'Second line', title: 'Second line', link: 'Web address', end: 'Over each space' }[o.card];
      out.push(sec(k.name, ...(k.text ? [words('Text', 'text', 1)] : []), ...(second ? [words(second, 'sub', 1)] : []), tint('Colour', 'color'), ...(/title|end/.test(o.card) ? [] : [slide(o.card === 'frame' || o.card === 'progress' ? 'Thickness' : 'Size', 'size', 0.4, 4, 0.05)]), slide('See-through', 'opacity', 0.1, 1, 0.01, pct, { or: 1 }), choose('Arrives', 'anim', ANIMS)));
      if (o.card === 'end') out.push(sec(null, h('p', { class: 'hint' }, 'The outlined spaces match where YouTube lets you place its own clickable videos and subscribe button (Editor → End screen, last 20 seconds).')));
    } else if (kind === 'pip') {
      out.push(sec('On top', h('b', {}, nameOf(o)), slide('Size', 'w', 0.05, 1.5, 0.01), choose('Shape', 'shape', { round: 'Rounded', circle: 'Circle', plain: 'Plain' }), tint('Border', 'border', '#ffffff', true), slide('Turn', 'rot', -180, 180, 1, (v) => `${v}°`), chips(chip('Mirror', () => put('flip', !get('flip'))), chip('Fill the screen', () => edit(() => Object.assign(find(sel), { x: 0.5, y: 0.5, w: 1, shape: 'plain' })))), slide('See-through', 'opacity', 0.05, 1, 0.01, pct, { or: 1 }), choose('Arrives', 'anim', ANIMS)));
      if (m?.kind === 'video') out.push(sec('Speed and sound', ...speedCtl(), slide('Volume', 'vol', 0, 2, 0.01)));
      out.push(keySec(), lookSec());
    } else {
      const l = o.layer, text = l.type === 'text';
      out.push(sec(text ? 'Text' : nameOf(o), ...(text ? [words('Words', 'layer.text', 3), choose('Font', 'layer.font', Object.fromEntries(Object.keys(Layers.FONTS).map((f) => [f, f]))), slide('Size', 'layer.size', 0.015, 0.3, 0.001, (v) => String(Math.round(v * 1000))), tint('Colour', 'layer.color'), tint('Box', 'layer.bg', '#000000', true), tint('Outline', 'layer.outline', '#000000', true)] : /blur|pixel/.test(l.type) ? [slide('Strength', 'layer.strength', 10, 200, 1, String)] : l.color ? [tint('Colour', 'layer.color'), slide('Line', 'layer.line', 0.002, 0.04, 0.001, (v) => String(Math.round(v * 1000)))] : []),
        slide('Turn', 'layer.rot', -180, 180, 1, (v) => `${v}°`), slide('See-through', 'layer.opacity', 0.05, 1, 0.01, pct, { or: 1 }), choose('Arrives', 'anim', ANIMS)));
    }
    if (o.start != null) {
      const box2 = (label, read, write) => { const el = h('input', { class: 'input', type: 'number', min: 0, step: 0.1, 'aria-label': label, onchange: () => { if (Number.isFinite(+el.value)) write(+el.value); } }); syncers.push(() => { if (document.activeElement !== el) el.value = +read().toFixed(2); }); return h('div', { class: 'field' }, h('label', {}, label), el); };
      const id = o.id;
      out.push(sec('Time', h('div', { class: 'row2' }, box2('Starts at (s)', () => find(id)?.start ?? 0, (v) => edit(() => { find(id).start = Math.max(0, v); })), ...(o.dur != null ? [box2('Lasts (s)', () => find(id)?.dur ?? 0, (v) => edit(() => setItem(find(id), { dur: v })))] : []))));
    }
    box.replaceChildren(...out);
  }
  function syncEdit() { if (sel && !find(sel.replace('join:', ''))) return; for (const f of syncers) f(); }

  // ---------- Export settings ----------
  const RATIOS = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350], '21:9': [2560, 1080] };
  $('#shape').append(h('button', { 'data-r': 'auto', onclick: () => edit((p) => { const c = p.main[0], m = c && media(c.media); auto = true; if (m?.width) { const t = c.rot % 180 !== 0; p.w = Math.round((t ? m.height : m.width) / 2) * 2; p.h = Math.round((t ? m.width : m.height) / 2) * 2; } }) }, 'Like the first clip'),
    ...Object.entries(RATIOS).map(([n, [w, hh]]) => h('button', { 'data-r': n, onclick: () => setShape(w, hh) }, n)));
  function setShape(w, hh) { edit((p) => { auto = false; p.w = w; p.h = hh; for (const c of p.main) if (c.fit === 'contain') c.fit = 'blur'; }); }
  $('#bg').addEventListener('input', (e) => edit((p) => { p.bg = e.target.value; }, { merge: 'bg' }));
  const wmUi = Studio.useWatermark({ mount: $('#wm-sec'), get: () => wm, set(m, tag) { edit(() => { wm = m; }, { merge: `wm${tag || ''}` }); } });
  $('#chap-copy').onclick = async () => { const text = T.chapters(P.marks); if (!text) return toast('Press M on the timeline to add chapters'); try { await navigator.clipboard.writeText(text); toast('Copied. Paste it into the video description.'); } catch { toast('Copying is blocked by the browser', 'error'); } };
  function drawMarks() {
    const box = $('#marks');
    if (box.contains(document.activeElement)) return;
    box.replaceChildren(...(P.marks.length ? P.marks.map((m, i) => h('div', { class: 'mk' }, h('button', { title: 'Go there', onclick: () => seek(m.t) }, fmtTime(m.t)), h('input', { class: 'input', value: m.name, 'aria-label': 'Chapter name', oninput: (e) => edit((p) => { p.marks[i].name = e.target.value; }, { merge: `mark${i}` }) }), h('button', { class: 'btn ghost sm icon', title: 'Remove chapter', onclick: () => edit((p) => p.marks.splice(i, 1)) }, icon('x')))) : [h('p', { class: 'hint' }, 'Move the playhead and press M to add one.')]));
  }
  $('#fmt').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setFormat(b.dataset.f); });
  function setFormat(f) { opts.format = f; $$('#fmt button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.f === f))); $$('[data-video]').forEach((el) => { el.hidden = f === 'mp3' || f === 'm4a'; }); estimate(); }
  for (const id of ['#res', '#quality', '#fps', '#mute']) $(id).addEventListener('change', estimate);
  $('#yt').onclick = () => { setFormat('mp4'); const short = Math.min(P.w, P.h); $('#res').value = short >= 2160 ? 2160 : short >= 1440 ? 1440 : 1080; $('#quality').value = 'very-high'; $('#fps').value = 0; $('#mute').checked = false; estimate(); toast('Set for YouTube: MP4, H.264, very high quality'); };

  const BPP = { 'very-high': 0.16, high: 0.1, medium: 0.06, low: 0.035 };
  function target(set = readSettings(), p = P) { const short = Math.min(p.w, p.h), k = set.height ? set.height / short : 1; return { w: Math.round((p.w * k) / 2) * 2, h: Math.round((p.h * k) / 2) * 2 }; }
  const bitrate = (w, hh, fps, set) => Math.max(300000, w * hh * Math.min(fps, 45) * BPP[set.quality] * (set.format === 'webm' ? 0.8 : 1));
  function readSettings() { return { format: opts.format, audioOnly: opts.format === 'mp3' || opts.format === 'm4a', height: +$('#res').value, quality: $('#quality').value, fps: +$('#fps').value, mute: $('#mute').checked }; }
  function estimate() {
    const s = readSettings(), d = total();
    if (s.audioOnly) { $('#estimate').textContent = `${fmtTime(d)} · about ${fmtBytes((d * 192000) / 8)} of sound.`; return; }
    const { w, h: hh } = target(s);
    $('#estimate').textContent = `${fmtTime(d)} · ${w} × ${hh} · about ${fmtBytes(((bitrate(w, hh, s.fps || P.fps, s) + (s.mute || !E.hasSound(P) ? 0 : 192000)) * d) / 8)} (estimate).`;
  }

  function render(rebuild = false) {
    hasDoc = Boolean(P.main.length || P.over.length || P.audio.length);
    $('#empty').hidden = hasDoc;
    Studio.needsDoc(hasDoc);
    $('#player').hidden = $('#side').hidden = $('#snapshot').hidden = !hasDoc;
    $('#work').classList.toggle('no-side', !hasDoc);
    $('#undo').disabled = !undos.length; $('#redo').disabled = !redos.length;
    if (!hasDoc) { shownFor = null; return; }
    sizeView(); drawRows(); drawMarks(); estimate();
    $('#t-all').textContent = `/ ${fmtTime(total(), true)}`;
    $('#bg').value = P.bg;
    $$('#shape button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.r === 'auto' ? auto : !auto && RATIOS[b.dataset.r]?.join() === [P.w, P.h].join())));
    if (rebuild || shownFor !== sel) { shownFor = sel; buildEdit(); }
    syncEdit(); placeSel();
  }

  // ---------- Export ----------
  const FORMATS = {
    mp4: { ext: 'mp4', mime: 'video/mp4', make: () => new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), video: ['avc', 'hevc', 'vp9', 'av1'], audio: ['aac', 'opus'] },
    webm: { ext: 'webm', mime: 'video/webm', make: () => new MB.WebMOutputFormat(), video: ['vp9', 'vp8', 'av1'], audio: ['opus', 'vorbis'] },
    mp3: { ext: 'mp3', mime: 'audio/mpeg', make: () => new MB.Mp3OutputFormat(), audio: ['mp3'] },
    m4a: { ext: 'm4a', mime: 'audio/mp4', make: () => new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), audio: ['aac'] },
  };
  let running = null;
  async function render2file({ project = P, settings = readSettings(), from = 0, to = T.total(project), onProgress, plain = false }) {
    if (running) throw new Error('An export is already running');
    const f = FORMATS[settings.format], { w, h: hh } = target(settings, project), fps = settings.fps || project.fps;
    if (!(to - from > 0.02)) throw new Error('There is nothing to export');
    stop();
    running = E.exporter();
    try {
      const buf = await running.run({ project: structuredClone(project), from, to, w, h: hh, fps, format: f, bitrate: Math.round(bitrate(w, hh, fps, settings)), audioBitrate: 192000, mute: settings.mute, wm: plain ? null : wm, onProgress });
      return new Blob([buf], { type: f.mime });
    } finally { running = null; }
  }
  const outName = () => ($('#name').value.trim() || 'video').replace(/[\\/:*?"<>|]+/g, '_');
  $('#export').onclick = async () => {
    if (!hasDoc || running) return;
    const set = readSettings(), t0 = performance.now(), n = `${outName()}.${FORMATS[set.format].ext}`;
    $('#export').disabled = true; $('#cancel').hidden = false;
    progress(0);
    try {
      const blob = await render2file({ settings: set, onProgress(p) {
        progress(p);
        const left = p > 0.02 ? (((performance.now() - t0) / p) * (1 - p)) / 1000 : 0;
        $('#export').textContent = `Exporting ${Math.round(p * 100)}%` + (left ? ` · ${fmtTime(left)} left` : '');
      } });
      await Studio.output(blob, n, { document: !project.open });
    } catch (err) { if (!err.canceled) { console.error(err); toast(err.message || String(err), 'error'); } } finally {
      progress(null);
      $('#export').disabled = false; $('#export').replaceChildren(icon('save'), 'Export'); $('#cancel').hidden = true;
    }
  };
  $('#cancel').onclick = () => running?.cancel();

  async function frameCanvas(t, clean = false) {
    const c = document.createElement('canvas'), r = E.createRenderer();
    c.width = P.w; c.height = P.h;
    try { await r.draw(c.getContext('2d'), P.w, P.h, clean ? { ...P, over: [] } : P, clamp(t, 0, Math.max(0, total() - 1e-3)), { wm: clean ? null : wm }); } finally { r.close(); }
    return c;
  }
  $('#snapshot').onclick = () => task('Could not save the frame', async () => { const t = time, c = await frameCanvas(t); await Studio.output(await new Promise((r) => c.toBlob(r, 'image/png')), `${outName()}-${fmtTime(t).replace(':', '.')}.png`, { document: false }); });

  addEventListener('keydown', (e) => {
    if (e.target.closest('input:not([type="range"]):not([type="checkbox"]), textarea, select') || !hasDoc) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), step = e.shiftKey ? 1 : 1 / P.fps;
    if (mod && k === 'z') e.shiftKey ? redo() : undo();
    else if (mod && k === 'y') redo();
    else if (mod && k === 'd') $('#dup').click();
    else if (mod || e.altKey) return;
    else if (e.code === 'Space') { if (e.repeat) return; $('#play').click(); }
    else if (k === 's') $('#split').click();
    else if (k === 'i') trimTo('in');
    else if (k === 'o') trimTo('out');
    else if (k === 'm') $('#mark').click();
    else if (k === 'delete' || k === 'backspace') $('#del').click();
    else if (k === 'escape') pickItem(null);
    else if (k === 'home') seek(0);
    else if (k === 'end') seek(total());
    else if (k === '+' || k === '=') zoom(1.5);
    else if (k === '-') zoom(1 / 1.5);
    else if (k === '0') fit();
    else if (e.target.type === 'range') return;
    else if (k === 'arrowleft') seek(time - step);
    else if (k === 'arrowright') seek(time + step);
    else return;
    e.preventDefault();
  });
  Studio.useFileInfo({ file: () => file, onSaved(saved) { file = saved; } });
  render();

  // ---------- Agent tools (see mcp.json) ----------
  const need = () => { if (!hasDoc) throw new Error('No video is open. Use open first.'); };
  const r3 = (v) => +(+v).toFixed(3);
  const brief = (o) => { const { layer, media: mid, id, kind, type, ...rest } = o; const x = trackOf(id) === 'main' ? T.place(P.main).find((q) => q.clip.id === id) : null; for (const k of Object.keys(rest)) { if (typeof rest[k] === 'number') rest[k] = r3(rest[k]); if (rest[k] == null) delete rest[k]; } return { id, ...(kind ? { kind } : {}), ...(mid ? { file: media(mid)?.name } : {}), ...(x ? { start: r3(x.start), seconds: r3(x.end - x.start) } : {}), ...rest, ...(layer ? { layer: (({ id: _, ...l }) => l)(layer) } : {}) }; };
  const describe = () => (hasDoc ? { seconds: r3(total()), width: P.w, height: P.h, fps: P.fps, background: P.bg, music_dip: P.duck, clips: P.main.map(brief), on_top: P.over.map(brief), sounds: P.audio.map(brief), chapters: P.marks, watermark: wm, playhead: r3(time) } : null);
  /** Changes an item within safe limits. Unknown or wrong values are refused rather than ignored. */
  const RANGE = { speed: [0.1, 8], vol: [0, 4], zoom: [0.05, 10], px: [-3, 3], py: [-3, 3], rot: [-360, 360], fadeIn: [0, 60], fadeOut: [0, 60], x: [-1, 2], y: [-1, 2], w: [0.01, 4], h: [0.01, 4], size: [0.01, 10], opacity: [0, 1], start: [0, 36000], dur: [T.MIN, 36000], in: [0, 36000], out: [0, 36000], strength: [5, 400], line: [0.001, 0.1] };
  const ENUM = { fit: ['contain', 'cover', 'blur'], shape: ['round', 'circle', 'plain'], anim: Object.keys(ANIMS), role: ['music', 'voice'], font: Object.keys(Layers.FONTS), move: ['in', 'out', null] };
  function setItem(o, props) {
    const inLayer = new Set(o.layer ? ['text', 'font', 'size', 'color', 'bg', 'outline', 'x', 'y', 'w', 'h', 'rot', 'opacity', 'strength', 'line', 'round'] : []);
    for (const [k, raw] of Object.entries(props)) {
      let v = raw;
      const at = inLayer.has(k) ? o.layer : o;
      if (RANGE[k]) { v = Number(v); if (!Number.isFinite(v)) throw new Error(`${k} must be a number`); v = clamp(v, ...RANGE[k]); }
      else if (ENUM[k]) { if (!ENUM[k].includes(v)) throw new Error(`${k} must be one of ${ENUM[k].join(', ')}`); }
      else if (/^(color|bg|outline|border)$/.test(k)) { if (v !== null && !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)) throw new Error(`${k} must look like #ffcc00`); }
      else if (k === 'text' || k === 'sub') v = String(v).slice(0, 2000);
      else if (k === 'flip' || k === 'round') v = Boolean(v);
      else if (k === 'look') { if (v && typeof v === 'string') { if (!LOOKS[v]) throw new Error(`look must be one of ${Object.keys(LOOKS).join(', ')} or an object`); v = { ...LOOKS[v] }; } else if (v) v = Object.fromEntries(['bright', 'contrast', 'sat', 'warm', 'fade', 'vig'].filter((n) => Number.isFinite(+v[n])).map((n) => [n, clamp(+v[n], -1, 1)])); else v = null; }
      else if (k === 'key') { if (v) { v = { color: '#00b140', near: 0.16, soft: 0.08, ...v }; if (!/^#[0-9a-f]{6}$/i.test(v.color)) throw new Error('key.color must look like #00b140'); v.near = clamp(+v.near || 0.16, 0.01, 1); v.soft = clamp(+v.soft || 0.08, 0.005, 1); } else v = null; }
      else if (k === 'points') v = (v || []).map((q) => ({ t: Math.max(0, +q.t || 0), v: clamp(+q.v || 0, 0, 4) })).sort((a, b) => a.t - b.t);
      else throw new Error(`Unknown setting: ${k}`);
      if (k === 'rot' && trackOf(o.id) === 'main') v = ((Math.round(v / 90) * 90) % 360 + 360) % 360;
      if (v === null) at[k] = null; else at[k] = v;
    }
    const m = media(o.media), most = m && Number.isFinite(m.duration) ? m.duration : 36000;
    if (o.out != null) { o.in = Math.min(o.in, most - T.MIN); o.out = clamp(o.out, o.in + T.MIN * o.speed, most); }
    else if (o.in != null && m?.kind === 'video') { o.in = Math.min(o.in, most - T.MIN); o.dur = Math.min(o.dur, (most - o.in) / o.speed); }
    return o;
  }
  const item = (id) => { const o = find(id); if (!o) throw new Error(`Nothing has the id ${id}. describe lists ids.`); return o; };
  const one = (id) => brief(find(id));
  Studio.tools({
    describe: () => ({ video: describe() }),
    async open({ path }) { await load(await Studio.fileArg(path), path); return describe(); },
    async add_media({ path, as = 'clip', at, ...props }) {
      const f = await Studio.fileArg(path);
      if (at != null) time = clamp(+at, 0, total());
      if (as === 'clip' && !P.main.length) { await load(f, path); if (Object.keys(props).length) edit((p) => T.editMain(p, () => setItem(P.main[0], props))); return describe(); }
      const made = as === 'clip' ? (await addClips([{ file: f, path }], at != null ? time : total()))?.[0] : as === 'overlay' ? await addPip(f) : as === 'music' || as === 'voice' ? await addSound(f, { role: as }) : null;
      if (!made) throw new Error('as must be clip, overlay, music or voice');
      if (Object.keys(props).length) edit((p) => (trackOf(made.id) === 'main' ? T.editMain(p, () => setItem(find(made.id), props)) : setItem(find(made.id), props)));
      return one(made.id);
    },
    add_text({ text, start = time, seconds = 4, style = 'Title', ...props }) {
      need();
      const t = TEXTS[style]; if (!t) throw new Error(`style must be one of ${Object.keys(TEXTS).join(', ')}`);
      const o = setItem(T.over({ kind: 'layer', anim: t.anim, start: clamp(+start, 0, total()), dur: Math.max(T.MIN, +seconds), layer: Layers.make('text', { ...t.layer }) }), { text, ...props });
      edit((p) => p.over.push(o)); pickItem(o.id); return one(o.id);
    },
    add_card({ card, start = time, seconds, ...props }) {
      need();
      if (!Object.hasOwn(Cards.KINDS, card)) throw new Error(`card must be one of ${Object.keys(Cards.KINDS).join(', ')}`);
      const o = T.over({ ...cardOf(card), start: clamp(+start, 0, total()) }); o.dur = +seconds || o.dur || total() - (start === time ? (o.start = 0) : o.start);
      setItem(o, props); edit((p) => p.over.push(o)); pickItem(o.id); return one(o.id);
    },
    add_shape({ shape, start = time, seconds = 4, ...props }) {
      need();
      const type = { blur: 'blur', pixelate: 'pixel', arrow: 'arrow', box: 'rect', circle: 'ellipse' }[shape]; if (!type) throw new Error('shape must be blur, pixelate, arrow, box or circle');
      const o = setItem(T.over({ kind: 'layer', anim: 'none', start: clamp(+start, 0, total()), dur: Math.max(T.MIN, +seconds), layer: Layers.make(type) }), props);
      edit((p) => p.over.push(o)); pickItem(o.id); return one(o.id);
    },
    update_item({ id, set }) { const o = item(id), trial = setItem(structuredClone(o), set || {}); void trial; edit((p) => (trackOf(id) === 'main' ? T.editMain(p, () => setItem(find(id), set)) : setItem(find(id), set))); render(true); return one(id); },
    remove_items({ ids }) { (ids || []).forEach(item); if (ids.includes(sel)) sel = null; removeItems(ids); return describe(); },
    split({ time: t, id }) { need(); if (id) item(id); const made = edit((p) => T.split(p, +t, id ? [id] : null)); if (!made.length) throw new Error('There is nothing to split at that time'); return { new_ids: made, video: describe() }; },
    cut({ start, end }) { need(); if (!(+end > +start)) throw new Error('end must be after start'); edit((p) => T.cutRange(p, +start, +end)); return describe(); },
    move_clip({ id, index }) { if (trackOf(id) !== 'main') throw new Error('Only clips on the main track have an order; use update_item with start for the rest'); const from = P.main.findIndex((c) => c.id === id); moveClip(id, +index > from ? +index + 1 : +index); return describe(); },
    transition({ id, type = 'fade', seconds = 0.8, all = false }) {
      need();
      if (type !== 'none' && !T.TRANSITIONS.includes(type)) throw new Error(`type must be none or one of ${T.TRANSITIONS.join(', ')}`);
      const v = type === 'none' ? null : { type, dur: clamp(+seconds, 0.1, 5) };
      if (!all && P.main.findIndex((c) => c.id === id) < 1) throw new Error('id must be a clip that has another before it, or set all');
      edit((p) => T.editMain(p, (m) => m.forEach((c, i) => { if (i && (all || c.id === id)) c.trans = v && { ...v }; }))); return describe();
    },
    captions({ srt, list, get: read, ...style }) {
      need();
      if (srt != null || list) setCaptions(srt != null ? T.parseCaptions(srt) : list.map((c) => ({ start: Math.max(0, +c.start), dur: Math.max(T.MIN, +c.end - +c.start), text: String(c.text) })));
      const keep = Object.fromEntries(Object.entries(style).filter(([k]) => ['size', 'color', 'bg', 'outline', 'y', 'font'].includes(k)));
      if (Object.keys(keep).length) edit((p) => { p.captions = setItem({ id: 'captions', ...(p.captions || {}) }, keep); delete p.captions.id; });
      return read ? { srt: T.writeCaptions(captions()) } : { captions: captions().length };
    },
    project({ width, height, fps, background, music_dip }) { need(); edit((p) => { if (width || height) { auto = false; p.w = Math.round(clamp(+width || p.w, 64, 4096) / 2) * 2; p.h = Math.round(clamp(+height || p.h, 64, 4096) / 2) * 2; } if (fps) p.fps = clamp(Math.round(+fps), 5, 60); if (/^#[0-9a-f]{6}$/i.test(background)) p.bg = background; if (music_dip != null) p.duck = clamp(+music_dip, 0, 1); }); return describe(); },
    chapters({ list }) { need(); if (list) edit((p) => { p.marks = list.map((c) => ({ t: clamp(+c.time, 0, total()), name: String(c.name).slice(0, 100) })).sort((a, b) => a.t - b.t); }); return { chapters: P.marks, for_youtube: T.chapters(P.marks) }; },
    async brand_clip({ kind }) { if (!['intro', 'outro'].includes(kind)) throw new Error('kind must be intro or outro'); return one((await branded(kind)).id); },
    undo() { undo(); return describe(); },
    async frame({ time: t = 0, width = 800 }) {
      need();
      const src = await frameCanvas(+t), k = Math.min(1, width / src.width), c = document.createElement('canvas');
      c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
      c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
      return { time: +t, image: await Studio.blobToDataUrl(await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85))) };
    },
    set_trim({ start = 0, end }) {
      need();
      const e = end == null ? total() : +end;
      if (!(start >= 0 && e <= total() + 0.01 && e > start)) throw new Error(`Times must be within 0–${total().toFixed(2)} s`);
      edit((p) => { T.cutRange(p, e, total()); T.cutRange(p, 0, +start); });
      return describe();
    },
    async watermark(input) { const m = await Studio.markFrom(input); edit(() => { wm = m; }); wmUi.sync(); return { watermark: wm }; },
    save_project({ name } = {}) { return project.result(name); },
    async export({ format = 'mp4', start = 0, end, height = 0, quality = 'high', fps = 0, mute = false, name }) {
      need();
      if (!FORMATS[format]) throw new Error('format must be mp4, webm, mp3 or m4a');
      if (!BPP[quality]) throw new Error('quality must be very-high, high, medium or low');
      const blob = await render2file({ settings: { format, audioOnly: format === 'mp3' || format === 'm4a', height, quality, fps, mute }, from: clamp(+start, 0, total()), to: Math.min(end ?? total(), total()) });
      const fileOut = `${String(name || outName()).replace(/\.[a-z0-9]+$/i, '')}.${FORMATS[format].ext}`;
      try { return await Studio.saveResult(blob, fileOut); } catch (err) { download(blob, fileOut); return { name: fileOut, size: blob.size, saved_to_files: false, note: `Too large for Files (${err.message}); offered as a download instead.` }; }
    },
  });
})();
