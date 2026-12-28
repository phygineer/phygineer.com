/* Music Composer: piano-roll editor, tracks, playback, vocals, falling notes, Files and MCP. */
(() => {
  'use strict';

  const { $, h, toast, task, host, pick, icon } = Studio;
  const C = globalThis.MusicCore;
  const A = globalThis.MusicAudio;
  const V = globalThis.MusicVocals;
  const engine = A.engine;

  let song = C.createStarterSong();
  let activeId = song.tracks[0].id;
  let selected = [];
  let snapBeats = 0.25;
  let key = null;
  let chordMode = false;
  let loopOn = false;
  let loopRegion = null;
  let metronome = false;
  let view = 'edit';
  let past = [];
  let future = [];
  let ready = false;
  let playheadBeats = 0;
  let renders = {};
  let renderError = {};
  let fallingRaf = 0;
  let fallingRenderer = null;
  let lastFall = 0;
  let addMenuOpen = false;
  let trackMenuId = null;
  let tracksOpen = innerWidth > 700;
  let filesWidth = 232, tracksWidth = 248;

  const clone = (v) => JSON.parse(JSON.stringify(v));
  const trackById = (id) => song.tracks.find((t) => t.id === id);
  const activeTrack = () => trackById(activeId) || song.tracks[0];
  const trackNotes = (id = activeId) => song.notes.filter((n) => n.track === id);
  const songBeats = () => song.notes.reduce((m, n) => Math.max(m, n.start + n.duration), 0);
  const named = (n) => { $('#name').value = n; song.title = n; PhyTitlebar.refresh(); };
  const history = () => { $('#undo').disabled = !past.length; $('#redo').disabled = !future.length; };
  const persist = () => {
    host.keep('song', JSON.stringify(packSong(false)));
    host.keep('name', $('#name').value);
    host.keep('panes', JSON.stringify({
      tracks: tracksOpen,
      files: $('#lib-toggle')?.getAttribute('aria-pressed') === 'true',
      filesWidth,
      tracksWidth,
    }));
  };
  const applyPaneSizes = () => {
    document.documentElement.style.setProperty('--files-width', `${filesWidth}px`);
    document.documentElement.style.setProperty('--tracks-width', `${tracksWidth}px`);
  };
  const changed = () => { if (ready) Studio.unsaved(true); persist(); paint(); };

  function packSong(withRenders = true) {
    const out = {
      format: 'phygineer-song@1',
      title: song.title,
      bpm: song.bpm,
      time_signature: song.time_signature,
      tracks: clone(song.tracks),
      notes: clone(song.notes),
      video_style: clone(song.video_style),
    };
    if (withRenders) {
      const vocal_renders = {};
      for (const [id, rec] of Object.entries(renders)) {
        if (!rec?.wav) continue;
        vocal_renders[id] = {
          fingerprint: rec.fingerprint,
          duration_sec: rec.durationSec,
          wav: bytesToB64(new Uint8Array(rec.wav)),
        };
      }
      if (Object.keys(vocal_renders).length) out.vocal_renders = vocal_renders;
    }
    return out;
  }

  function bytesToB64(bytes) {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
    return btoa(s);
  }
  function b64ToBuf(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }

  function mark() {
    past.push(clone(song));
    if (past.length > 40) past.shift();
    future = [];
    history();
  }

  function applySong(next, { keepHistory = false } = {}) {
    song = C.normalizeSong(next);
    if (!trackById(activeId)) activeId = song.tracks[0].id;
    selected = [];
    named(song.title);
    if (!keepHistory) { past = []; future = []; history(); }
    engine.clearVocalBuffers();
    renders = {};
    renderError = {};
    restoreRenders(next?.vocal_renders);
    if (engine.isReady) engine.schedule(song.tracks, song.notes, song.bpm, playOpts());
    paint();
  }

  async function restoreRenders(raw) {
    if (!raw || typeof raw !== 'object') return;
    for (const track of song.tracks) {
      const rec = raw[track.id];
      if (!rec?.wav || track.instrument !== 'vocal') continue;
      const fp = C.vocalFingerprint(track, song.notes, song.bpm);
      if (rec.fingerprint && rec.fingerprint !== fp) continue;
      try {
        const wav = typeof rec.wav === 'string' ? b64ToBuf(rec.wav) : rec.wav;
        renders[track.id] = { fingerprint: fp, wav, durationSec: rec.duration_sec || rec.durationSec || 0 };
        await engine.setVocalBuffer(track.id, wav.slice(0));
      } catch { /* skip a broken render */ }
    }
    paint();
  }

  function playOpts() {
    return {
      loopBeats: loopOn && !loopRegion ? Math.max(songBeats(), C.beatsPerBar(song.time_signature)) : 0,
      loopRegion: loopOn ? loopRegion : null,
      metronome,
      beatsPerBar: C.beatsPerBar(song.time_signature),
    };
  }

  async function ensureAudio() {
    await engine.ensureStarted();
    engine.setBpm(song.bpm);
  }

  async function togglePlay() {
    await ensureAudio();
    if (engine.transportState === 'started') {
      engine.pause();
      playheadBeats = engine.positionBeats();
      paintTransport();
      paintRoll();
      return;
    }
    engine.schedule(song.tracks, song.notes, song.bpm, playOpts());
    if (playheadBeats > 0) engine.seekBeats(playheadBeats);
    engine.play();
    paintTransport();
    paintRoll();
    if (view === 'falling') startFalling();
  }

  function stopPlay() {
    engine.stop();
    playheadBeats = 0;
    paintTransport();
    paintRoll();
  }

  function seek(beats) {
    playheadBeats = Math.max(0, beats);
    if (engine.isReady) engine.seekBeats(playheadBeats);
    paintRoll();
  }

  const roll = new MusicRoll($('#roll-host'), {
    onChange(next) {
      mark();
      const others = song.notes.filter((n) => n.track !== activeId);
      song.notes = [...others, ...next.map((n) => ({ ...n, track: activeId }))];
      if (song.notes.length > C.MAX_NOTES) song.notes = song.notes.slice(0, C.MAX_NOTES);
      if (engine.isReady && engine.transportState === 'started') engine.schedule(song.tracks, song.notes, song.bpm, playOpts());
      changed();
    },
    onSelectionChange(ids) {
      selected = ids;
      paintVocal();
      paintTools();
    },
    onSeek: (beats) => seek(beats),
    onLoopRegionChange(region) {
      loopRegion = region;
      if (region) loopOn = true;
      if (engine.isReady) engine.schedule(song.tracks, song.notes, song.bpm, playOpts());
      paintTransport();
      paintRoll();
    },
    onPreview(instrument, midi, dur) {
      engine.preview(instrument, midi, dur);
    },
  });

  function fillSelects() {
    const ts = $('#timesig');
    ts.replaceChildren(...C.TIME_SIGNATURES.map((v) => h('option', { value: v, text: v })));
    const snap = $('#snap');
    snap.replaceChildren(...C.SNAP_OPTIONS.map((o) => h('option', { value: String(o.beats), text: o.label })));
    snap.value = String(snapBeats);
    const keySel = $('#key');
    keySel.replaceChildren(h('option', { value: '', text: 'Off' }));
    for (const root of C.KEY_ROOTS) {
      const i = C.KEY_ROOTS.indexOf(root);
      keySel.append(h('option', { value: `${i}:major`, text: `${root} major` }));
      keySel.append(h('option', { value: `${i}:minor`, text: `${root} minor` }));
    }
    const voice = $('#vocal-voice');
    voice.replaceChildren(...V.VOICES.map((v) => h('option', { value: v.id, text: `${v.name} · ${v.gender}` })));
  }

  function paintTransport() {
    const playing = engine.transportState === 'started';
    const playBtn = $('#play');
    playBtn.replaceChildren(icon(playing ? 'pause' : 'play'));
    playBtn.title = playing ? 'Pause (Space)' : 'Play (Space)';
    playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    $('#loop').setAttribute('aria-pressed', String(loopOn));
    $('#metro').setAttribute('aria-pressed', String(metronome));
    $('#bpm').value = String(song.bpm);
    $('#timesig').value = song.time_signature;
    $('#snap').value = String(snapBeats);
    $('#key').value = C.keyToValue(key);
    $('#chord').setAttribute('aria-pressed', String(chordMode));
    $('#view-falling').setAttribute('aria-pressed', String(view === 'falling'));
    $('#name').value = song.title;
  }

  function paintTools() {
    $('#vel-wrap').hidden = !selected.length;
    if (selected.length) {
      const note = song.notes.find((n) => n.id === selected[0]);
      if (note) $('#velocity').value = String(note.velocity);
    }
  }

  function paintRoll() {
    const track = activeTrack();
    roll.update({
      track,
      notes: trackNotes(track.id),
      snapBeats,
      beatsPerBar: C.beatsPerBar(song.time_signature),
      playing: engine.transportState === 'started',
      playheadBeats,
      loopRegion: loopOn ? loopRegion : null,
      scalePcs: key ? C.scalePitchClasses(key) : null,
      chordMode,
      chordKey: key,
      songBeats: songBeats(),
    });
  }

  function renderStatus(track) {
    if (track.instrument !== 'vocal') return '';
    const rec = renders[track.id];
    const fp = C.vocalFingerprint(track, song.notes, song.bpm);
    if (renderError[track.id]) return 'Render failed';
    if (!rec) return 'Not rendered';
    if (rec.fingerprint !== fp) return 'Render is out of date';
    return `Rendered · ${rec.durationSec.toFixed(1)}s`;
  }

  function paintTracks() {
    const hostEl = $('#tracks');
    const items = song.tracks.map((track) => {
      const meta = C.INSTRUMENT_META[track.instrument];
      const item = h('article', {
        class: `track-strip__item${track.id === activeId ? ' track-strip__item--active' : ''}`,
        style: { borderLeftColor: meta.color },
      });
      const select = h('button', {
        type: 'button', class: 'track-strip__select',
        onclick: () => { activeId = track.id; selected = []; paint(); },
      }, h('span', { class: 'track-strip__dot', style: { background: meta.color } }), h('span', { text: track.name }));
      const more = h('div', { class: 'track-strip__menu' },
        h('button', {
          type: 'button', class: 'btn ghost sm icon', title: 'Track actions',
          onclick: (e) => { e.stopPropagation(); trackMenuId = trackMenuId === track.id ? null : track.id; paintTracks(); },
        }, icon('more')),
      );
      if (trackMenuId === track.id) {
        more.append(h('div', { class: 'track-strip__pop' },
          h('button', { type: 'button', class: 'btn ghost sm', onclick: () => duplicateTrack(track.id) }, 'Duplicate'),
          h('button', { type: 'button', class: 'btn ghost sm', onclick: () => importTrackMidi(track.id) }, 'Import MIDI…'),
          h('button', { type: 'button', class: 'btn ghost sm', onclick: () => exportTrackMidi(track.id) }, 'Export MIDI'),
          h('button', { type: 'button', class: 'btn ghost sm', onclick: () => deleteTrack(track.id) }, 'Delete'),
        ));
      }
      item.append(h('div', { class: 'track-strip__head' }, select, more));
      item.append(h('label', { class: 'track-strip__rename' }, 'Name',
        h('input', {
          class: 'input track-strip__name', value: track.name, maxlength: 60,
          onchange: (e) => { mark(); track.name = e.target.value.slice(0, 60) || meta.label; changed(); },
        }),
      ));
      const inst = h('select', {
        class: 'input',
        onchange: (e) => {
          mark();
          const next = e.target.value;
          track.instrument = next;
          if (next === 'vocal') {
            track.voice = track.voice || 'aria';
            track.expression = track.expression ?? C.DEFAULT_EXPRESSION;
            track.mode = track.mode || C.DEFAULT_VOCAL_MODE;
          }
          if (engine.isReady) engine.schedule(song.tracks, song.notes, song.bpm, playOpts());
          changed();
        },
      }, ...C.INSTRUMENTS.map((id) => h('option', { value: id, text: C.INSTRUMENT_META[id].hint, selected: id === track.instrument })));
      item.append(h('div', { class: 'track-strip__sound' }, inst));
      item.append(h('div', { class: 'track-strip__controls' },
        h('button', {
          type: 'button', class: 'btn sm', 'aria-pressed': String(track.muted),
          onclick: () => { mark(); track.muted = !track.muted; if (engine.isReady) engine.schedule(song.tracks, song.notes, song.bpm, playOpts()); changed(); },
        }, track.muted ? 'Unmute' : 'Mute'),
        h('button', {
          type: 'button', class: 'btn sm', 'aria-pressed': String(track.solo),
          onclick: () => { mark(); track.solo = !track.solo; if (engine.isReady) engine.schedule(song.tracks, song.notes, song.bpm, playOpts()); changed(); },
        }, 'Solo'),
        h('span', { class: 'track-strip__status', text: `${trackNotes(track.id).length} notes` }),
      ));
      item.append(levelRow('Vol', track.volume, 0, 1, 0.01, (v) => { track.volume = v; }, `${Math.round(track.volume * 100)}`));
      item.append(levelRow('Pan', track.pan, -1, 1, 0.01, (v) => { track.pan = v; }, C.panText(track.pan)));
      item.append(levelRow('Rev', track.reverb, 0, 1, 0.01, (v) => { track.reverb = v; }, `${Math.round(track.reverb * 100)}`));
      if (track.instrument === 'vocal') item.append(h('div', { class: 'track-strip__count', text: renderStatus(track) }));
      return item;
    });
    const add = h('div', { class: 'track-strip__add' },
      h('button', {
        type: 'button', class: 'btn block',
        onclick: () => { addMenuOpen = !addMenuOpen; paintTracks(); },
      }, icon('plus'), ' Add track'),
    );
    if (addMenuOpen) {
      add.append(h('div', { class: 'track-strip__add-menu' },
        ...C.INSTRUMENTS.map((id) => h('button', {
          type: 'button', class: 'btn sm',
          onclick: () => { addMenuOpen = false; addTrack({ instrument: id }); },
        }, C.INSTRUMENT_META[id].hint)),
      ));
    }
    hostEl.replaceChildren(
      h('div', { class: 'track-strip__heading' },
        h('strong', { text: 'Tracks' }),
        h('span', { class: 'track-strip__heading-actions' },
          h('span', { text: `${song.tracks.length}/${C.MAX_TRACKS}` }),
          h('button', {
            type: 'button', class: 'btn ghost sm icon music-pane-collapse',
            title: 'Collapse tracks', 'aria-label': 'Collapse tracks',
            onclick: () => setTracks(false),
          }, icon('down')),
        ),
      ),
      ...items,
      add,
    );
  }

  function filesOpen() {
    return $('#lib-toggle')?.getAttribute('aria-pressed') === 'true';
  }

  function paintPanes() {
    $('#tracks').classList.toggle('collapsed', !tracksOpen);
    const tracksToggle = $('#tracks-toggle');
    tracksToggle.hidden = tracksOpen;
    tracksToggle.setAttribute('aria-pressed', String(tracksOpen));
    const filesToggle = $('#files-toggle');
    if (filesToggle) {
      filesToggle.hidden = !Studio.library || filesOpen();
      filesToggle.setAttribute('aria-pressed', String(filesOpen()));
    }
    if ($('#files-resizer')) $('#files-resizer').hidden = !Studio.library || !filesOpen();
    if ($('#tracks-resizer')) $('#tracks-resizer').hidden = !tracksOpen;
    applyPaneSizes();
  }

  function setTracks(on) {
    tracksOpen = on;
    persist();
    paint();
  }

  function levelRow(label, value, min, max, step, set, shown) {
    return h('label', { class: 'track-strip__level' },
      h('span', { class: 'track-strip__level-name', text: label }),
      h('input', {
        class: 'track-strip__vol', type: 'range', min, max, step, value,
        oninput: (e) => { set(Number(e.target.value)); if (engine.isReady) engine.schedule(song.tracks, song.notes, song.bpm, playOpts()); persist(); paintTracks(); },
        onchange: () => { mark(); changed(); },
      }),
      h('span', { class: 'track-strip__value', text: shown }),
    );
  }

  function paintVocal() {
    const track = activeTrack();
    const bar = $('#vocal-bar');
    bar.hidden = track.instrument !== 'vocal';
    if (bar.hidden) return;
    $('#vocal-voice').value = track.voice || 'aria';
    $('#vocal-expr').value = String(track.expression ?? 1);
    for (const b of $('#vocal-mode').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === (track.mode || 'sing')));
    $('#vocal-status').textContent = renderStatus(track);
    const note = selected.length === 1 ? song.notes.find((n) => n.id === selected[0]) : null;
    $('#lyric-wrap').hidden = !note;
    $('#lyric-hint').hidden = Boolean(note);
    if (note) $('#lyric').value = note.lyric || '';
  }

  function paintView() {
    const falling = view === 'falling';
    $('#roll-host').hidden = falling;
    $('#falling').hidden = !falling;
    if (falling) startFalling();
    else stopFalling();
  }

  function paint() {
    paintTransport();
    paintTools();
    paintTracks();
    paintVocal();
    paintView();
    paintPanes();
    if (view === 'edit') paintRoll();
    history();
  }

  function startFalling() {
    stopFalling();
    const scene = C.createScene(song.tracks, song.notes, song.bpm, song.video_style, song.title);
    fallingRenderer = new C.FallingNotesRenderer(scene, song.video_style);
    lastFall = 0;
    const tick = (now) => {
      if (view !== 'falling') return;
      const canvas = $('#falling-canvas');
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, canvas.clientWidth);
      const hgt = Math.max(1, canvas.clientHeight);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(hgt * dpr);
      }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const beats = engine.transportState === 'started' ? engine.positionBeats() : playheadBeats;
      const timeSec = beats * 60 / Math.max(song.bpm, 1);
      const dt = lastFall ? Math.min((now - lastFall) / 1000, 0.1) : 0.016;
      lastFall = now;
      fallingRenderer.drawFrame(ctx, w, hgt, timeSec, dt);
      fallingRaf = requestAnimationFrame(tick);
    };
    fallingRaf = requestAnimationFrame(tick);
  }
  function stopFalling() {
    cancelAnimationFrame(fallingRaf);
    fallingRaf = 0;
  }

  function addTrack(opts = {}) {
    if (song.tracks.length >= C.MAX_TRACKS) { toast('A song can have at most 16 tracks', 'error'); return null; }
    mark();
    const inst = C.INSTRUMENTS.includes(opts.instrument) ? opts.instrument : 'piano';
    const track = C.normalizeTrack({
      id: C.uid('t'),
      name: opts.name || C.INSTRUMENT_META[inst].label,
      instrument: inst,
      volume: opts.volume,
      pan: opts.pan,
      reverb: opts.reverb,
      voice: opts.voice,
      expression: opts.expression,
      mode: opts.mode,
    }, song.tracks.length);
    song.tracks.push(track);
    activeId = track.id;
    changed();
    return track;
  }

  function deleteTrack(id) {
    if (song.tracks.length <= 1) { toast('A song keeps at least one track', 'error'); return; }
    mark();
    song.tracks = song.tracks.filter((t) => t.id !== id);
    song.notes = song.notes.filter((n) => n.track !== id);
    delete renders[id];
    engine.clearVocalBuffer(id);
    if (activeId === id) activeId = song.tracks[0].id;
    trackMenuId = null;
    changed();
  }

  function duplicateTrack(id) {
    const src = trackById(id);
    if (!src) return;
    if (song.tracks.length >= C.MAX_TRACKS) { toast('A song can have at most 16 tracks', 'error'); return; }
    mark();
    const copy = C.normalizeTrack({ ...clone(src), id: C.uid('t'), name: `${src.name} copy` }, song.tracks.length);
    song.tracks.push(copy);
    for (const n of trackNotes(id)) song.notes.push({ ...clone(n), id: C.uid('n'), track: copy.id });
    activeId = copy.id;
    trackMenuId = null;
    changed();
  }

  function resolveMidi(note, track) {
    if (note.drum) {
      const midi = C.drumNameToMidi(note.drum);
      if (midi == null) throw new Error(`Unknown drum "${note.drum}"`);
      return midi;
    }
    if (Number.isFinite(+note.midi)) return Math.round(+note.midi);
    if (note.note) {
      const midi = C.noteNameToMidi(note.note);
      if (midi == null) throw new Error(`Unknown note "${note.note}"`);
      return midi;
    }
    if (track?.instrument === 'drums') return 36;
    throw new Error('Each note needs note, midi or drum');
  }

  function noteOut(n) {
    const track = trackById(n.track);
    const out = {
      id: n.id, track: n.track, midi: n.midi, start: n.start, duration: n.duration, velocity: n.velocity,
    };
    if (track?.instrument === 'drums') out.drum = C.drumName(n.midi);
    else out.note = C.midiToNoteName(n.midi);
    if (n.lyric) out.lyric = n.lyric;
    return out;
  }

  function pageNotes({ track, from_beat, to_beat, offset = 0, limit = 500 } = {}) {
    let list = song.notes.slice().sort((a, b) => a.start - b.start || a.midi - b.midi);
    if (track) list = list.filter((n) => n.track === track);
    if (Number.isFinite(+from_beat)) list = list.filter((n) => n.start >= +from_beat);
    if (Number.isFinite(+to_beat)) list = list.filter((n) => n.start < +to_beat);
    const start = Math.max(0, +offset || 0);
    const size = Math.min(Math.max(+limit || 500, 1), 5000);
    return { notes: list.slice(start, start + size).map(noteOut), total: list.length, offset: start, limit: size };
  }

  function quantizeTrack(id, snap = snapBeats) {
    const grid = Math.max(0.0625, +snap || snapBeats);
    mark();
    song.notes = song.notes.map((n) => n.track === id ? { ...n, start: Math.max(0, Math.round(n.start / grid) * grid) } : n);
    changed();
  }

  function humanizeTrack(id) {
    mark();
    song.notes = song.notes.map((n) => {
      if (n.track !== id) return n;
      return {
        ...n,
        start: Math.max(0, n.start + (Math.random() - 0.5) * 0.04),
        velocity: Math.min(1, Math.max(0.05, n.velocity + (Math.random() - 0.5) * 0.08)),
      };
    });
    changed();
  }

  async function renderVocals(trackId) {
    const track = trackById(trackId);
    if (!track || track.instrument !== 'vocal') throw new Error('Pick a vocal track');
    const result = V.renderVocalTrack(track, trackNotes(track.id), song.bpm);
    const fp = C.vocalFingerprint(track, song.notes, song.bpm);
    renders[track.id] = { fingerprint: fp, wav: result.wav, durationSec: result.durationSec };
    delete renderError[track.id];
    await engine.setVocalBuffer(track.id, result.wav.slice(0));
    if (engine.isReady) engine.schedule(song.tracks, song.notes, song.bpm, playOpts());
    persist();
    paint();
    return { status: 'completed', duration_sec: result.durationSec, lyric_count: result.lyricCount };
  }

  function fileBlob() {
    return new Blob([JSON.stringify(packSong(true))], { type: 'application/json' });
  }

  async function openFile(file) {
    const name = file.name.toLowerCase();
    if (name.endsWith('.mid') || name.endsWith('.midi')) {
      const imported = await A.importSongMidi(file);
      mark();
      const tracks = imported.tracks.map((t, i) => C.normalizeTrack({
        id: C.uid('t'), name: t.name || C.INSTRUMENT_META[t.instrument].label, instrument: t.instrument,
      }, i));
      const notes = [];
      imported.tracks.forEach((t, i) => {
        for (const n of t.notes) notes.push({ ...n, id: C.uid('n'), track: tracks[i].id });
      });
      applySong({
        title: Studio.baseName(file.name),
        bpm: imported.bpm,
        time_signature: imported.timeSignature,
        tracks, notes, video_style: song.video_style,
      }, { keepHistory: true });
      Studio.unsaved(true);
      persist();
      if (imported.truncated) toast('Some notes were left out because the song is full');
      return;
    }
    let raw;
    try { raw = JSON.parse(await file.text()); } catch { throw new Error('This is not a song file'); }
    applySong(raw);
    named(Studio.baseName(file.name).replace(/\.song$/, ''));
    Studio.unsaved(false);
    persist();
  }

  async function importTrackMidi(trackId) {
    const files = await pick({ accept: '.mid,.midi,audio/midi' });
    if (!files[0]) return;
    await task('Could not import MIDI', async () => {
      const imported = await A.importTrackMidi(files[0]);
      const track = trackById(trackId);
      if (!track) return;
      mark();
      track.instrument = imported.instrument;
      song.notes = song.notes.filter((n) => n.track !== trackId);
      for (const n of imported.notes) song.notes.push({ ...n, id: C.uid('n'), track: trackId });
      if (imported.bpm) song.bpm = imported.bpm;
      if (imported.timeSignature) song.time_signature = imported.timeSignature;
      changed();
      if (imported.truncated) toast('Some notes were left out because the song is full');
    });
  }

  async function exportTrackMidi(trackId) {
    const track = trackById(trackId);
    if (!track) return;
    const bytes = A.buildTrackMidi(track, trackNotes(trackId), song.bpm, song.time_signature);
    await Studio.output(new Blob([bytes], { type: 'audio/midi' }), `${Studio.baseName(track.name)}.mid`, { document: false });
  }

  async function exportSong(format) {
    const base = Studio.baseName($('#name').value || song.title || 'Song');
    if (format === 'midi' || format === 'mid') {
      const bytes = A.buildSongMidi(song.tracks, song.notes, song.bpm, song.time_signature);
      return Studio.output(new Blob([bytes], { type: 'audio/midi' }), `${base}.mid`, { document: false });
    }
    await ensureAudio();
    if (format === 'mp4') {
      const blob = await A.exportFallingNotesMp4({
        tracks: song.tracks, notes: song.notes, bpm: song.bpm, style: song.video_style, title: song.title,
        vocalRawBuffers: engine.getVocalArrayBuffers(),
        onProgress: (f) => Studio.progress(f),
      });
      return Studio.output(blob, `${base}.mp4`, { document: false });
    }
    const buffer = await A.renderMix(song.tracks, song.notes, song.bpm, engine.getVocalArrayBuffers());
    if (format === 'mp3') return Studio.output(await A.audioBufferToMp3(buffer, (f) => Studio.progress(f), song.title), `${base}.mp3`, { document: false });
    return Studio.output(A.audioBufferToWav(buffer), `${base}.wav`, { document: false });
  }

  async function screenshotFalling({ time_sec, width, height } = {}) {
    const w = Math.min(Math.max(+width || 960, 320), 1920);
    const hgt = Math.min(Math.max(+height || 540, 180), 1080);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = hgt;
    const ctx = canvas.getContext('2d');
    const scene = C.createScene(song.tracks, song.notes, song.bpm, song.video_style, song.title);
    const renderer = new C.FallingNotesRenderer(scene, song.video_style);
    const first = song.notes.reduce((m, n) => Math.min(m, n.start), Infinity);
    const beats = engine.transportState === 'started' ? engine.positionBeats() : playheadBeats;
    const t = Number.isFinite(+time_sec) ? +time_sec : (Number.isFinite(first) ? first * 60 / song.bpm : beats * 60 / song.bpm);
    renderer.drawFrame(ctx, w, hgt, Math.max(0, t), 0.016);
    return canvas.toDataURL('image/png');
  }

  function undo() {
    if (!past.length) return { ok: false };
    future.push(clone(song));
    song = past.pop();
    if (!trackById(activeId)) activeId = song.tracks[0].id;
    history();
    persist();
    paint();
    Studio.unsaved(true);
    return { ok: true };
  }
  function redo() {
    if (!future.length) return { ok: false };
    past.push(clone(song));
    song = future.pop();
    if (!trackById(activeId)) activeId = song.tracks[0].id;
    history();
    persist();
    paint();
    Studio.unsaved(true);
    return { ok: true };
  }

  function bind() {
    $('#play').onclick = () => task('Could not play', togglePlay);
    $('#stop').onclick = stopPlay;
    $('#loop').onclick = () => { loopOn = !loopOn; if (engine.isReady) engine.schedule(song.tracks, song.notes, song.bpm, playOpts()); paintTransport(); paintRoll(); };
    $('#metro').onclick = () => { metronome = !metronome; if (engine.isReady) engine.schedule(song.tracks, song.notes, song.bpm, playOpts()); paintTransport(); };
    $('#bpm').onchange = () => {
      mark();
      song.bpm = Math.min(400, Math.max(20, Math.round(+$('#bpm').value || 120)));
      if (engine.isReady) engine.setBpm(song.bpm);
      changed();
    };
    $('#timesig').onchange = () => { mark(); song.time_signature = $('#timesig').value; changed(); };
    $('#snap').onchange = () => { snapBeats = +$('#snap').value || 0.25; paintRoll(); };
    $('#key').onchange = () => { key = C.keyFromValue($('#key').value); paintRoll(); };
    $('#chord').onclick = () => { chordMode = !chordMode; paintTransport(); paintRoll(); };
    $('#quantize').onclick = () => quantizeTrack(activeId);
    $('#humanize').onclick = () => humanizeTrack(activeId);
    $('#velocity').oninput = () => {
      const v = +$('#velocity').value;
      song.notes = song.notes.map((n) => selected.includes(n.id) ? { ...n, velocity: v } : n);
      persist();
      paintRoll();
    };
    $('#velocity').onchange = () => { mark(); changed(); };
    $('#view-falling').onclick = () => { view = view === 'falling' ? 'edit' : 'falling'; paint(); };
    $('#view-look').onclick = () => {
      MusicStyleDialog.open({
        style: song.video_style, tracks: song.tracks, notes: song.notes, bpm: song.bpm,
        onChange: (style) => { song.video_style = C.normalizeStyle(style); persist(); if (view === 'falling') startFalling(); },
      });
    };
    $('#vocal-voice').onchange = () => { const t = activeTrack(); mark(); t.voice = $('#vocal-voice').value; changed(); };
    $('#vocal-expr').onchange = () => { const t = activeTrack(); mark(); t.expression = +$('#vocal-expr').value; changed(); };
    for (const b of $('#vocal-mode').querySelectorAll('button')) {
      b.onclick = () => { const t = activeTrack(); mark(); t.mode = b.dataset.v; changed(); };
    }
    $('#lyric').onchange = () => {
      const note = song.notes.find((n) => n.id === selected[0]);
      if (!note) return;
      mark();
      const lyric = $('#lyric').value.trim();
      if (lyric) note.lyric = lyric.slice(0, 80); else delete note.lyric;
      changed();
    };
    $('#render-vocals').onclick = () => task('Could not render vocals', () => renderVocals(activeId));
    $('#new').onclick = () => { applySong(C.createEmptySong()); Studio.unsaved(false); persist(); };
    $('#undo').onclick = undo;
    $('#redo').onclick = redo;
    $('#save').onclick = () => task('Could not save', async () => {
      await Studio.output(fileBlob(), `${Studio.baseName($('#name').value || 'Song')}.song.json`);
      Studio.unsaved(false);
    });
    $('#name').onchange = () => { song.title = $('#name').value.slice(0, 120) || 'Untitled Song'; Studio.unsaved(true); persist(); };
    $('#export-wav').onclick = () => task('Could not export WAV', () => exportSong('wav'));
    $('#export-mp3').onclick = () => task('Could not export MP3', () => exportSong('mp3'));
    $('#export-midi').onclick = () => task('Could not export MIDI', () => exportSong('midi'));
    $('#export-mp4').onclick = () => task('Could not export MP4', () => exportSong('mp4'));
    $('#import-song').onclick = async () => {
      const files = await pick({ accept: '.mid,.midi,audio/midi' });
      if (files[0]) task('Could not import MIDI', () => openFile(files[0]));
    };
    $('#open').onclick = async () => {
      const files = await pick({ accept: '.song.json,.json,.mid,.midi,application/json,audio/midi' });
      if (files[0]) task('Could not open', () => openFile(files[0]));
    };
    Studio.onDrop((files) => task('Could not open', () => openFile(files[0])), { accept: '.song.json,.json,.mid,.midi', label: 'Drop a song or MIDI file' });
    host.onOpen((file) => task('Could not open', () => openFile(file)));
    Studio.useLibrary({
      accept: ['song.json', 'json', 'mid', 'midi', 'wav', 'mp3', 'mp4'],
      open: async (f) => {
        if (/\.(wav|mp3)$/i.test(f.name)) return host.openIn('audio-studio', f.name);
        if (/\.mp4$/i.test(f.name)) return host.openIn('video-studio', f.name);
        await openFile(f);
      },
      close() { applySong(C.createEmptySong()); Studio.unsaved(false); persist(); },
      onRename: (n) => named(Studio.baseName(n).replace(/\.song$/, '')),
    });
    const libPane = document.querySelector('.lib');
    if (libPane && !$('#files-hide')) {
      libPane.prepend(h('header', { class: 'music-files-header' },
        h('strong', { text: 'Files' }),
        h('button', {
          type: 'button', class: 'btn ghost sm icon music-pane-collapse', id: 'files-hide',
          title: 'Collapse files', 'aria-label': 'Collapse files',
          onclick: () => { Studio.library?.toggle(false); persist(); paintPanes(); },
        }, icon('down')),
      ));
    }
    $('#lib-toggle')?.addEventListener('click', () => { persist(); paintPanes(); });
    $('#files-toggle').onclick = () => { Studio.library?.toggle(true); persist(); paintPanes(); };
    $('#tracks-toggle').onclick = () => setTracks(true);
    const paneHandle = (id, label) => h('div', {
      class: 'music-pane-resizer', id, role: 'separator',
      'aria-orientation': 'vertical', 'aria-label': label, tabindex: '0',
    });
    const bindResize = (handle, read, write, min, max) => {
      if (!handle) return;
      const set = (w) => { write(Math.max(min, Math.min(max, Math.round(w)))); applyPaneSizes(); };
      handle.onpointerdown = (e) => {
        e.preventDefault();
        const startX = e.clientX, startW = read();
        handle.setPointerCapture(e.pointerId);
        const move = (ev) => set(startW + ev.clientX - startX);
        const up = () => { handle.removeEventListener('pointermove', move); persist(); };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up, { once: true });
      };
      handle.onkeydown = (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        set(read() + (e.key === 'ArrowRight' ? 16 : -16));
        persist();
      };
    };
    if (libPane) libPane.after(paneHandle('files-resizer', 'Resize files'));
    bindResize($('#files-resizer'), () => filesWidth, (w) => { filesWidth = w; }, 180, 420);
    bindResize($('#tracks-resizer'), () => tracksWidth, (w) => { tracksWidth = w; }, 200, 420);
    applyPaneSizes();
    addEventListener('keydown', (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); $('#save').click(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      if (!typing && e.code === 'Space') { e.preventDefault(); togglePlay().catch((err) => toast(err.message, 'error')); }
    });
    engine.onStop(() => { playheadBeats = 0; paintTransport(); paintRoll(); });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.track-strip__menu') && trackMenuId) { trackMenuId = null; paintTracks(); }
    });
  }

  function describe(opts = {}) {
    const out = {
      title: song.title,
      bpm: song.bpm,
      time_signature: song.time_signature,
      duration_beats: songBeats(),
      note_count: song.notes.length,
      view,
      video_style: song.video_style,
      tracks: song.tracks.map((t) => ({
        id: t.id, name: t.name, instrument: t.instrument, volume: t.volume, pan: t.pan, reverb: t.reverb,
        muted: t.muted, solo: t.solo, note_count: trackNotes(t.id).length,
        ...(t.instrument === 'vocal' ? {
          voice: t.voice, expression: t.expression, mode: t.mode,
          render: renderStatus(t),
        } : {}),
      })),
      instruments: C.INSTRUMENTS,
      drums: Object.keys(C.DRUM_MIDI_BY_NAME),
      voices: V.VOICES.map((v) => ({ id: v.id, name: v.name, gender: v.gender })),
      video_presets: C.STYLE_PRESETS.map((p) => p.id || p.name),
    };
    if (opts.include_notes) Object.assign(out, pageNotes({
      track: opts.track, from_beat: opts.from_beat, to_beat: opts.to_beat,
      offset: opts.note_offset, limit: opts.note_limit,
    }));
    return out;
  }

  Studio.tools({
    describe: (o) => describe(o || {}),
    get_notes: (o) => pageNotes(o || {}),
    new_song: (o = {}) => {
      applySong(o.starter ? C.createStarterSong() : C.createEmptySong({ title: o.title, bpm: o.bpm, time_signature: o.time_signature }));
      if (o.title) named(String(o.title).slice(0, 120));
      Studio.unsaved(true);
      persist();
      return describe();
    },
    set_meta: (o = {}) => {
      mark();
      if (o.title) named(String(o.title).slice(0, 120));
      if (Number.isFinite(+o.bpm)) song.bpm = Math.min(400, Math.max(20, Math.round(+o.bpm)));
      if (o.time_signature && C.TIME_SIGNATURES.includes(o.time_signature)) song.time_signature = o.time_signature;
      changed();
      return describe();
    },
    add_track: (o = {}) => {
      const track = addTrack(o);
      if (!track) throw new Error('A song can have at most 16 tracks');
      return track;
    },
    update_track: (o = {}) => {
      const track = trackById(o.track_id);
      if (!track) throw new Error('Unknown track');
      mark();
      if (o.name) track.name = String(o.name).slice(0, 60);
      if (o.instrument && C.INSTRUMENTS.includes(o.instrument)) track.instrument = o.instrument;
      if (Number.isFinite(+o.volume)) track.volume = Math.min(1, Math.max(0, +o.volume));
      if (Number.isFinite(+o.pan)) track.pan = Math.min(1, Math.max(-1, +o.pan));
      if (Number.isFinite(+o.reverb)) track.reverb = Math.min(1, Math.max(0, +o.reverb));
      if (typeof o.muted === 'boolean') track.muted = o.muted;
      if (typeof o.solo === 'boolean') track.solo = o.solo;
      if (track.instrument === 'vocal') {
        if (o.voice !== undefined) track.voice = o.voice;
        if (Number.isFinite(+o.expression)) track.expression = Math.min(1, Math.max(0, +o.expression));
        if (o.mode === 'sing' || o.mode === 'speak') track.mode = o.mode;
      }
      changed();
      return track;
    },
    delete_track: (o = {}) => { deleteTrack(o.track_id); return describe(); },
    duplicate_track: (o = {}) => { duplicateTrack(o.track_id); return describe(); },
    add_notes: (o = {}) => {
      const list = Array.isArray(o.notes) ? o.notes : [];
      if (!list.length || list.length > 1000) throw new Error('Add 1 to 1000 notes');
      if (song.notes.length + list.length > C.MAX_NOTES) throw new Error('The song is full');
      mark();
      const created = [];
      for (const raw of list) {
        const track = trackById(raw.track || o.track || activeId);
        if (!track) throw new Error('Unknown track');
        const note = C.normalizeNote({
          id: C.uid('n'),
          track: track.id,
          midi: resolveMidi(raw, track),
          start: raw.start,
          duration: raw.duration,
          velocity: raw.velocity,
          lyric: raw.lyric,
        }, new Set(song.tracks.map((t) => t.id)));
        if (!note) throw new Error('Could not add a note');
        song.notes.push(note);
        created.push(note);
      }
      changed();
      return { added: created.length, notes: o.return_notes ? created.map(noteOut) : undefined };
    },
    update_note: (o = {}) => {
      const note = song.notes.find((n) => n.id === o.note_id);
      if (!note) throw new Error('Unknown note');
      mark();
      if (o.track && trackById(o.track)) note.track = o.track;
      const track = trackById(note.track);
      if (o.note || o.midi != null || o.drum) note.midi = resolveMidi(o, track);
      if (Number.isFinite(+o.start)) note.start = Math.max(0, +o.start);
      if (Number.isFinite(+o.duration)) note.duration = Math.max(1 / 64, +o.duration);
      if (Number.isFinite(+o.velocity)) note.velocity = Math.min(1, Math.max(0, +o.velocity));
      if (o.lyric !== undefined) {
        if (String(o.lyric).trim()) note.lyric = String(o.lyric).slice(0, 80);
        else delete note.lyric;
      }
      changed();
      return noteOut(note);
    },
    repeat_section: (o = {}) => {
      const from = +o.from_beat, to = +o.to_beat, times = Math.min(64, Math.max(1, +o.times || 1));
      if (!(to > from)) throw new Error('to_beat must be after from_beat');
      mark();
      const span = to - from;
      const src = song.notes.filter((n) => n.start >= from && n.start < to && (!o.track || n.track === o.track));
      for (let i = 1; i <= times; i++) {
        for (const n of src) song.notes.push({ ...clone(n), id: C.uid('n'), start: n.start + span * i });
      }
      changed();
      return { added: src.length * times };
    },
    copy_section: (o = {}) => {
      const from = +o.from_beat, to = +o.to_beat, dest = +o.dest_beat, times = Math.min(64, Math.max(1, +o.times || 1));
      if (!(to > from)) throw new Error('to_beat must be after from_beat');
      mark();
      const span = to - from;
      const src = song.notes.filter((n) => n.start >= from && n.start < to && (!o.track || n.track === o.track));
      for (let i = 0; i < times; i++) {
        for (const n of src) song.notes.push({ ...clone(n), id: C.uid('n'), start: dest + (n.start - from) + span * i });
      }
      changed();
      return { added: src.length * times };
    },
    delete_notes: (o = {}) => {
      const ids = new Set(o.note_ids || []);
      mark();
      const before = song.notes.length;
      song.notes = song.notes.filter((n) => !ids.has(n.id));
      changed();
      return { deleted: before - song.notes.length };
    },
    clear: (o = {}) => {
      mark();
      song.notes = o.track_id ? song.notes.filter((n) => n.track !== o.track_id) : [];
      changed();
      return describe();
    },
    transpose: (o = {}) => {
      const semis = Math.round(+o.semitones || 0);
      const ids = o.note_ids ? new Set(o.note_ids) : null;
      mark();
      song.notes = song.notes.map((n) => {
        const track = trackById(n.track);
        if (track?.instrument === 'drums') return n;
        if (o.track && n.track !== o.track) return n;
        if (ids && !ids.has(n.id)) return n;
        return { ...n, midi: Math.min(127, Math.max(0, n.midi + semis)) };
      });
      changed();
      return describe();
    },
    quantize: (o = {}) => { quantizeTrack(o.track || activeId, o.snap_beats); return describe(); },
    humanize: (o = {}) => { humanizeTrack(o.track || activeId); return describe(); },
    render_vocals: (o = {}) => renderVocals(o.track_id),
    get_render: (o = {}) => {
      const track = trackById(o.track_id);
      if (!track) throw new Error('Unknown track');
      const rec = renders[track.id];
      const fp = C.vocalFingerprint(track, song.notes, song.bpm);
      return {
        status: renderError[track.id] ? 'failed' : rec ? 'completed' : 'none',
        stale: Boolean(rec && rec.fingerprint !== fp),
        duration_sec: rec?.durationSec || 0,
      };
    },
    set_video_style: (o = {}) => {
      if (o.preset) song.video_style = C.applyPreset(o.preset);
      if (o.style) song.video_style = C.normalizeStyle({ ...song.video_style, ...o.style });
      if (o.view === 'edit' || o.view === 'falling') view = o.view;
      persist();
      paint();
      return { video_style: song.video_style, view };
    },
    screenshot: (o = {}) => screenshotFalling(o),
    export_file: async (o = {}) => {
      const format = o.format === 'mid' ? 'midi' : o.format;
      const base = Studio.baseName(o.name || $('#name').value || 'Song');
      if (format === 'midi') {
        const bytes = A.buildSongMidi(song.tracks, song.notes, song.bpm, song.time_signature);
        return Studio.saveResult(new Blob([bytes], { type: 'audio/midi' }), `${base}.mid`);
      }
      await ensureAudio();
      if (format === 'mp4') {
        const blob = await A.exportFallingNotesMp4({
          tracks: song.tracks, notes: song.notes, bpm: song.bpm, style: song.video_style, title: song.title,
          vocalRawBuffers: engine.getVocalArrayBuffers(),
        });
        return Studio.saveResult(blob, `${base}.mp4`);
      }
      const buffer = await A.renderMix(song.tracks, song.notes, song.bpm, engine.getVocalArrayBuffers());
      if (format === 'mp3') return Studio.saveResult(await A.audioBufferToMp3(buffer, null, song.title), `${base}.mp3`);
      if (format === 'wav') return Studio.saveResult(A.audioBufferToWav(buffer), `${base}.wav`);
      throw new Error('format must be wav, mp3, midi or mp4');
    },
    save_song: async (o = {}) => {
      if (o.name) named(String(o.name).slice(0, 120));
      const r = await Studio.saveResult(fileBlob(), `${Studio.baseName($('#name').value || 'Song')}.song.json`);
      Studio.unsaved(false);
      return r;
    },
    undo,
    redo,
  });

  fillSelects();
  bind();
  (async () => {
    const kept = await host.recall('song');
    if (kept) { try { applySong(JSON.parse(kept), { keepHistory: true }); } catch { applySong(C.createStarterSong()); } }
    else applySong(C.createStarterSong());
    const keptName = await host.recall('name');
    if (keptName) named(keptName);
    const keptPanes = await host.recall('panes');
    if (keptPanes) {
      try {
        const panes = JSON.parse(keptPanes);
        if (typeof panes.tracks === 'boolean') tracksOpen = panes.tracks;
        if (typeof panes.files === 'boolean' && Studio.library) Studio.library.toggle(panes.files);
        if (Number.isFinite(+panes.filesWidth)) filesWidth = Math.max(180, Math.min(420, +panes.filesWidth));
        if (Number.isFinite(+panes.tracksWidth)) tracksWidth = Math.max(200, Math.min(420, +panes.tracksWidth));
      } catch { /* keep defaults */ }
    }
    ready = true;
    paint();
  })();
})();
