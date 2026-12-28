// Music Composer core types, music theory, song normalization, video styles and
// the falling-notes 2D renderer. Pure logic: works in browsers and Node tests.
(function (root) {
  'use strict';

  const INSTRUMENTS = ['piano', 'guitar', 'bass', 'drums', 'vocal', 'strings', 'synth', 'flute', 'sitar'];

  const INSTRUMENT_META = {
    piano:   { label: 'Piano',   hint: 'Piano',                color: '#14b8a6' },
    guitar:  { label: 'Guitar',  hint: 'Guitar',               color: '#f59e0b' },
    bass:    { label: 'Bass',    hint: 'Bass',                 color: '#6366f1' },
    drums:   { label: 'Drums',   hint: 'Drums · kit & tabla',  color: '#ef4444' },
    vocal:   { label: 'Vocal',   hint: 'Vocal',                color: '#db2777' },
    strings: { label: 'Strings', hint: 'Strings · soft pad',   color: '#8b5cf6' },
    synth:   { label: 'Synth',   hint: 'Synth · mellow',       color: '#06b6d4' },
    flute:   { label: 'Flute',   hint: 'Flute · bansuri-like', color: '#84cc16' },
    sitar:   { label: 'Sitar',   hint: 'Sitar',                color: '#ea580c' },
  };

  const DEFAULT_EXPRESSION = 1;
  const DEFAULT_VOCAL_MODE = 'sing';
  const MAX_NOTES = 20000;
  const MAX_TRACKS = 16;
  const MIDI_MIN = 21;
  const MIDI_MAX = 108;

  const TIME_SIGNATURES = ['4/4', '3/4', '2/4', '6/8', '5/4', '7/8', '12/8'];

  const SNAP_OPTIONS = [
    { label: '1/1', beats: 4 },
    { label: '1/2', beats: 2 },
    { label: '1/4', beats: 1 },
    { label: '1/8', beats: 0.5 },
    { label: '1/16', beats: 0.25 },
  ];

  const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const NOTE_PC = {
    C: 0, 'C#': 1, DB: 1, D: 2, 'D#': 3, EB: 3, E: 4, FB: 4, 'E#': 5,
    F: 5, 'F#': 6, GB: 6, G: 7, 'G#': 8, AB: 8, A: 9, 'A#': 10, BB: 10, B: 11, CB: 11, 'B#': 0,
  };

  function midiToNoteName(midi) {
    const m = Math.min(Math.max(Math.round(midi), 0), 127);
    return `${SHARP_NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
  }

  function noteNameToMidi(name) {
    const s = String(name || '').trim();
    const m = /^([A-Ga-g])([#bB]?)(-?\d+)$/.exec(s);
    if (!m) return null;
    const key = (m[1] + (m[2] === '#' ? '#' : m[2] ? 'B' : '')).toUpperCase();
    const pc = NOTE_PC[key];
    if (pc == null) return null;
    const oct = parseInt(m[3], 10);
    const val = (oct + 1) * 12 + pc;
    return val >= 0 && val <= 127 ? val : null;
  }

  function isBlackKey(midi) {
    return SHARP_NAMES[((midi % 12) + 12) % 12].includes('#');
  }

  function beatsPerBar(timeSignature) {
    const [num, den] = String(timeSignature || '4/4').split('/').map(Number);
    if (!num || !den) return 4;
    return num * (4 / den);
  }

  function panText(pan, spoken = false) {
    const amount = Math.round(Math.abs(pan || 0) * 100);
    if (amount === 0) return spoken ? 'centre' : 'C';
    const side = pan < 0 ? 'L' : 'R';
    return spoken ? `${amount} percent ${side === 'L' ? 'left' : 'right'}` : `${side}${amount}`;
  }

  // Drum lanes (top to bottom) plus aliases accepted by MCP / MIDI
  const DRUM_LANES = [
    { name: 'crash',        midi: 49, label: 'Crash' },
    { name: 'ride',         midi: 51, label: 'Ride' },
    { name: 'hihat_open',   midi: 46, label: 'Hi-hat open' },
    { name: 'hihat_closed', midi: 42, label: 'Hi-hat' },
    { name: 'tom_high',     midi: 50, label: 'Tom hi' },
    { name: 'tom_mid',      midi: 47, label: 'Tom mid' },
    { name: 'tom_low',      midi: 45, label: 'Tom lo' },
    { name: 'clap',         midi: 39, label: 'Clap' },
    { name: 'snare',        midi: 38, label: 'Snare' },
    { name: 'kick',         midi: 36, label: 'Kick' },
    { name: 'tabla_na',     midi: 60, label: 'Tabla na' },
    { name: 'tabla_tin',    midi: 61, label: 'Tabla tin' },
    { name: 'tabla_te',     midi: 62, label: 'Tabla te' },
    { name: 'tabla_ke',     midi: 63, label: 'Tabla ke' },
    { name: 'tabla_ge',     midi: 64, label: 'Tabla ge' },
  ];

  const DRUM_MIDI_BY_NAME = {
    kick: 36, kick_acoustic: 35, snare: 38, snare_rim: 37, snare_electric: 40,
    clap: 39, hihat_closed: 42, hihat_pedal: 44, hihat_open: 46,
    crash: 49, ride: 51, tom_low: 45, tom_mid: 47, tom_high: 50,
    cowbell: 56, tambourine: 54,
    tabla_na: 60, tabla_tin: 61, tabla_te: 62, tabla_ke: 63, tabla_ge: 64,
  };
  const DRUM_LABEL_BY_MIDI = new Map(DRUM_LANES.map((d) => [d.midi, d.label]));
  const DRUM_NAME_BY_MIDI = new Map(Object.entries(DRUM_MIDI_BY_NAME).map(([k, v]) => [v, k]));
  for (const d of DRUM_LANES) DRUM_NAME_BY_MIDI.set(d.midi, d.name);

  function drumLabel(midi) {
    return DRUM_LABEL_BY_MIDI.get(midi) ?? `#${midi}`;
  }
  function drumName(midi) {
    return DRUM_NAME_BY_MIDI.get(midi) ?? `drum_${midi}`;
  }
  function drumNameToMidi(name) {
    const k = String(name || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    return Object.hasOwn(DRUM_MIDI_BY_NAME, k) ? DRUM_MIDI_BY_NAME[k] : null;
  }

  // ── Music theory ────────────────────────────────────────────────────────────
  const KEY_ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];
  const MINOR_STEPS = [0, 2, 3, 5, 7, 8, 10];

  function scalePitchClasses(key) {
    const steps = key.mode === 'minor' ? MINOR_STEPS : MAJOR_STEPS;
    return new Set(steps.map((s) => (key.root + s) % 12));
  }
  function keyToValue(key) {
    return key ? `${key.root}:${key.mode}` : '';
  }
  function keyFromValue(value) {
    if (!value) return null;
    const [r, mode] = String(value).split(':');
    return { root: Number(r), mode: mode === 'minor' ? 'minor' : 'major' };
  }
  function chordMidis(midi, key) {
    if (!key) return [midi, midi + 4, midi + 7];
    const pcs = scalePitchClasses(key);
    const third = pcs.has((midi + 4) % 12) ? 4 : pcs.has((midi + 3) % 12) ? 3 : 4;
    const fifth = pcs.has((midi + 7) % 12) ? 7 : pcs.has((midi + 6) % 12) ? 6 : pcs.has((midi + 8) % 12) ? 8 : 7;
    return [midi, midi + third, midi + fifth];
  }

  // ── IDs & Song document helpers ─────────────────────────────────────────────
  let idSeq = 0;
  function uid(prefix = 'n') {
    idSeq = (idSeq + 1) % 46656;
    const rnd = typeof crypto !== 'undefined' && crypto.getRandomValues
      ? crypto.getRandomValues(new Uint32Array(1))[0] % 46656
      : Math.floor(Math.random() * 46656);
    return `${prefix}${Date.now().toString(36)}${idSeq.toString(36)}${rnd.toString(36)}`;
  }

  function vocalFingerprint(track, notes, bpm) {
    const list = notes
      .filter((n) => n.track === track.id)
      .slice()
      .sort((a, b) => a.start - b.start || a.midi - b.midi)
      .map((n) => [n.midi, n.start, n.duration, (n.lyric ?? '').trim().toLowerCase()]);
    return JSON.stringify([
      Math.round(bpm),
      track.voice ?? null,
      track.expression ?? DEFAULT_EXPRESSION,
      track.mode ?? DEFAULT_VOCAL_MODE,
      list,
    ]);
  }

  function clamp(v, lo, hi, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(Math.max(n, lo), hi);
  }

  function normalizeTrack(raw, idx = 0) {
    const inst = INSTRUMENTS.includes(raw?.instrument) ? raw.instrument : 'piano';
    const track = {
      id: typeof raw?.id === 'string' && raw.id ? raw.id : uid('t'),
      name: String(raw?.name ?? INSTRUMENT_META[inst].label).slice(0, 60) || `Track ${idx + 1}`,
      instrument: inst,
      volume: clamp(raw?.volume, 0, 1, 0.8),
      pan: clamp(raw?.pan, -1, 1, 0),
      reverb: clamp(raw?.reverb, 0, 1, 0),
      muted: Boolean(raw?.muted),
      solo: Boolean(raw?.solo),
    };
    if (inst === 'vocal') {
      track.voice = typeof raw?.voice === 'string' && raw.voice ? raw.voice : null;
      track.expression = clamp(raw?.expression, 0, 1, DEFAULT_EXPRESSION);
      track.mode = raw?.mode === 'speak' ? 'speak' : DEFAULT_VOCAL_MODE;
    }
    return track;
  }

  function normalizeNote(raw, trackIds) {
    if (!raw || typeof raw !== 'object') return null;
    if (!trackIds.has(raw.track)) return null;
    const midi = Math.round(clamp(raw.midi, 0, 127, NaN));
    if (!Number.isFinite(midi)) return null;
    const start = Math.max(0, Number(raw.start) || 0);
    const duration = Math.max(1 / 64, Number(raw.duration) || 0.25);
    const velocity = clamp(raw.velocity, 0, 1, 0.8);
    const out = {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uid('n'),
      track: raw.track,
      midi,
      start: Math.round(start * 10000) / 10000,
      duration: Math.round(duration * 10000) / 10000,
      velocity: Math.round(velocity * 1000) / 1000,
    };
    if (typeof raw.lyric === 'string' && raw.lyric.trim()) {
      out.lyric = raw.lyric.slice(0, 80);
    }
    return out;
  }

  function createEmptySong({ title = 'Untitled Song', bpm = 120, time_signature = '4/4' } = {}) {
    return {
      format: 'phygineer-song@1',
      title: String(title || 'Untitled Song').slice(0, 120),
      bpm: Math.round(clamp(bpm, 20, 400, 120)),
      time_signature: /^\d+\/\d+$/.test(String(time_signature || '')) ? String(time_signature) : '4/4',
      tracks: [normalizeTrack({ id: 't_piano', name: 'Piano', instrument: 'piano', volume: 0.85, pan: 0, reverb: 0.15 })],
      notes: [],
      video_style: normalizeStyle(null),
    };
  }

  function createStarterSong() {
    const piano = normalizeTrack({ id: 't_piano', name: 'Piano', instrument: 'piano', volume: 0.85, pan: 0, reverb: 0.2 });
    const bass = normalizeTrack({ id: 't_bass', name: 'Bass', instrument: 'bass', volume: 0.72, pan: -0.1, reverb: 0.05 });
    const drums = normalizeTrack({ id: 't_drums', name: 'Drums', instrument: 'drums', volume: 0.78, pan: 0.05, reverb: 0.1 });
    const notes = [];
    const chords = [
      { beat: 0, bass: 48, notes: [60, 64, 67, 72] },
      { beat: 4, bass: 45, notes: [57, 60, 64, 69] },
      { beat: 8, bass: 41, notes: [53, 57, 60, 65] },
      { beat: 12, bass: 43, notes: [55, 59, 62, 67] },
    ];
    let idx = 0;
    for (const c of chords) {
      notes.push({ id: `s${++idx}`, track: bass.id, midi: c.bass, start: c.beat, duration: 3.5, velocity: 0.78 });
      c.notes.forEach((m, i) => {
        notes.push({ id: `s${++idx}`, track: piano.id, midi: m, start: c.beat + i * 0.5, duration: 1.5, velocity: 0.75 + i * 0.04 });
      });
      notes.push({ id: `s${++idx}`, track: piano.id, midi: c.notes[2], start: c.beat + 2.5, duration: 1.25, velocity: 0.7 });
      for (let b = 0; b < 4; b++) {
        const at = c.beat + b;
        notes.push({ id: `s${++idx}`, track: drums.id, midi: 42, start: at, duration: 0.25, velocity: b % 2 === 0 ? 0.65 : 0.45 });
        notes.push({ id: `s${++idx}`, track: drums.id, midi: 42, start: at + 0.5, duration: 0.25, velocity: 0.4 });
        if (b === 0 || b === 2) notes.push({ id: `s${++idx}`, track: drums.id, midi: 36, start: at, duration: 0.25, velocity: 0.85 });
        if (b === 1 || b === 3) notes.push({ id: `s${++idx}`, track: drums.id, midi: 38, start: at, duration: 0.25, velocity: 0.8 });
      }
    }
    return {
      format: 'phygineer-song@1',
      title: 'Midnight Sketch',
      bpm: 112,
      time_signature: '4/4',
      tracks: [piano, bass, drums],
      notes,
      video_style: normalizeStyle(null),
    };
  }

  function normalizeSong(raw) {
    if (!raw || typeof raw !== 'object') return createEmptySong();
    const rawTracks = Array.isArray(raw.tracks) && raw.tracks.length ? raw.tracks.slice(0, MAX_TRACKS) : [{ id: 't_piano', name: 'Piano', instrument: 'piano' }];
    const tracks = rawTracks.map((t, i) => normalizeTrack(t, i));
    const trackIds = new Set(tracks.map((t) => t.id));
    const notes = [];
    if (Array.isArray(raw.notes)) {
      for (const n of raw.notes) {
        if (notes.length >= MAX_NOTES) break;
        const clean = normalizeNote(n, trackIds);
        if (clean) notes.push(clean);
      }
    }
    return {
      format: 'phygineer-song@1',
      title: String(raw.title || 'Untitled Song').slice(0, 120),
      bpm: Math.round(clamp(raw.bpm, 20, 400, 120)),
      time_signature: /^\d+\/\d+$/.test(String(raw.time_signature || '')) ? String(raw.time_signature) : '4/4',
      tracks,
      notes,
      video_style: normalizeStyle(raw.video_style),
    };
  }

  // ── Video Style (exact parity with System videoStyle.ts) ────────────────────
  const DEFAULT_VIDEO_STYLE = {
    background: { kind: 'gradient', color: '#0b1020', color2: '#141a33', gridOpacity: 0.12 },
    note: {
      colorMode: 'track',
      color: '#14b8a6',
      leftColor: '#3b82f6',
      rightColor: '#14b8a6',
      handSplitMidi: 60,
      shape: 'rounded',
      cornerRadius: 6,
      opacity: 0.95,
      outline: true,
      outlineColor: '#ffffff40',
      glow: 14,
      gap: 0.12,
    },
    keyboard: {
      visible: true,
      height: 0.18,
      whiteColor: '#f8fafc',
      blackColor: '#1e293b',
      pressUsesNoteColor: true,
      pressColor: '#14b8a6',
      shading: true,
      hitLine: true,
      hitLineColor: '#ffffff',
      hitLineGlow: 18,
    },
    effects: {
      particles: 'sparks',
      particleCount: 14,
      particleUsesNoteColor: true,
      particleColor: '#fbbf24',
      particleLife: 1,
      strikeFlash: true,
      approachFade: 0,
    },
    fallSeconds: 3,
    reverse: false,
    midiLow: 21,
    midiHigh: 108,
    autoRange: true,
    showTitle: true,
    titleColor: '#e2e8f0',
    width: 1920,
    height: 1080,
    fps: 60,
  };

  const STYLE_PRESETS = [
    { id: 'midnight', label: 'Midnight', description: 'The default — cool blues, soft glow, gentle sparks.', style: {} },
    {
      id: 'inferno', label: 'Inferno', description: 'Black backdrop, ember notes, a rising fire plume on every strike.',
      style: {
        background: { kind: 'solid', color: '#0a0503', gridOpacity: 0.06 },
        note: { colorMode: 'custom', color: '#f97316', glow: 26, outlineColor: '#fed7aa60' },
        keyboard: { blackColor: '#170d08', pressUsesNoteColor: true, hitLineColor: '#fb923c', hitLineGlow: 30 },
        effects: { particles: 'fire', particleCount: 26, particleUsesNoteColor: false, particleColor: '#fb923c', particleLife: 1.4 },
      },
    },
    {
      id: 'neon', label: 'Neon', description: 'High-contrast pitch rainbow with heavy bloom.',
      style: {
        background: { kind: 'solid', color: '#05010a', gridOpacity: 0.2 },
        note: { colorMode: 'pitch', glow: 30, opacity: 1, outline: false, cornerRadius: 3 },
        keyboard: { whiteColor: '#e9d5ff', blackColor: '#1a032e', hitLineColor: '#e879f9', hitLineGlow: 34 },
        effects: { particles: 'sparks', particleCount: 20, particleUsesNoteColor: true },
      },
    },
    {
      id: 'classic', label: 'Classic', description: 'Two-hand blue/green split on deep grey — the familiar tutorial look.',
      style: {
        background: { kind: 'gradient', color: '#1e293b', color2: '#0f172a', gridOpacity: 0.15 },
        note: { colorMode: 'hand', shape: 'rounded', glow: 8, outline: true },
        effects: { particles: 'none', strikeFlash: false },
      },
    },
    {
      id: 'paper', label: 'Paper', description: 'Light, flat and print-like. No glow, no particles.',
      style: {
        background: { kind: 'solid', color: '#f5f3ee', gridOpacity: 0.25 },
        note: { colorMode: 'track', glow: 0, opacity: 1, outline: true, outlineColor: '#00000030' },
        keyboard: { whiteColor: '#ffffff', blackColor: '#3f3f46', shading: false, hitLineColor: '#71717a', hitLineGlow: 0, pressUsesNoteColor: true },
        effects: { particles: 'none', strikeFlash: false },
        titleColor: '#27272a',
      },
    },
    {
      id: 'synthwave', label: 'Synthwave', description: 'Purple dusk, hot-pink notes and cyan impact light.',
      style: {
        background: { kind: 'gradient', color: '#19052f', color2: '#020617', gridOpacity: 0.28 },
        note: { colorMode: 'custom', color: '#f43f9e', shape: 'pill', glow: 28, outline: false, gap: 0.18 },
        keyboard: { whiteColor: '#dbeafe', blackColor: '#24113f', hitLineColor: '#22d3ee', hitLineGlow: 32 },
        effects: { particles: 'sparks', particleCount: 22, particleUsesNoteColor: false, particleColor: '#22d3ee', particleLife: 1.2 },
        titleColor: '#f0abfc',
      },
    },
    {
      id: 'ocean', label: 'Ocean', description: 'Deep teal gradient with aqua notes and drifting mist.',
      style: {
        background: { kind: 'gradient', color: '#062b3b', color2: '#020617', gridOpacity: 0.1 },
        note: { colorMode: 'custom', color: '#2dd4bf', shape: 'rounded', glow: 18, outlineColor: '#ccfbf180' },
        keyboard: { whiteColor: '#ecfeff', blackColor: '#083344', hitLineColor: '#67e8f9', hitLineGlow: 22 },
        effects: { particles: 'smoke', particleCount: 12, particleUsesNoteColor: true, particleLife: 1.8, strikeFlash: false },
        titleColor: '#cffafe',
      },
    },
    {
      id: 'pastel', label: 'Pastel', description: 'Soft lavender canvas with a gentle pitch rainbow.',
      style: {
        background: { kind: 'gradient', color: '#f5f3ff', color2: '#fdf2f8', gridOpacity: 0.16 },
        note: { colorMode: 'pitch', shape: 'pill', glow: 5, opacity: 0.88, outline: true, outlineColor: '#4c1d9540' },
        keyboard: { whiteColor: '#ffffff', blackColor: '#4c1d95', shading: false, hitLineColor: '#a78bfa', hitLineGlow: 7 },
        effects: { particles: 'sparks', particleCount: 8, particleUsesNoteColor: true, particleLife: 0.8, strikeFlash: false },
        titleColor: '#581c87',
      },
    },
    {
      id: 'minimal', label: 'Minimal', description: 'Crisp monochrome geometry with no costly glow or particles.',
      style: {
        background: { kind: 'solid', color: '#111827', gridOpacity: 0.08 },
        note: { colorMode: 'custom', color: '#f9fafb', shape: 'square', glow: 0, opacity: 1, outline: false, gap: 0.2 },
        keyboard: { whiteColor: '#f9fafb', blackColor: '#111827', shading: false, hitLineColor: '#9ca3af', hitLineGlow: 0, pressUsesNoteColor: false, pressColor: '#9ca3af' },
        effects: { particles: 'none', strikeFlash: false, approachFade: 0 },
        titleColor: '#f9fafb',
      },
    },
  ];

  const VIDEO_MAX_SIDE = 3840;
  const VIDEO_MAX_PIXELS = 3840 * 2160;
  const VIDEO_MIN_SIDE = 64;
  const VIDEO_MAX_FPS = 60;
  const VIDEO_MAX_PARTICLES = 60;

  function clampInt(value, low, high, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(Math.max(Math.round(n), low), high);
  }

  function clampExportCost(style) {
    const d = DEFAULT_VIDEO_STYLE;
    let w = clampInt(style.width, VIDEO_MIN_SIDE, VIDEO_MAX_SIDE, d.width);
    let h = clampInt(style.height, VIDEO_MIN_SIDE, VIDEO_MAX_SIDE, d.height);
    if (w * h > VIDEO_MAX_PIXELS) {
      const scale = Math.sqrt(VIDEO_MAX_PIXELS / (w * h));
      w = Math.max(Math.floor(w * scale), VIDEO_MIN_SIDE);
      h = Math.max(Math.floor(h * scale), VIDEO_MIN_SIDE);
    }
    return {
      ...style,
      width: w - (w % 2),
      height: h - (h % 2),
      fps: clampInt(style.fps, 1, VIDEO_MAX_FPS, d.fps),
      effects: { ...style.effects, particleCount: clampInt(style.effects.particleCount, 0, VIDEO_MAX_PARTICLES, d.effects.particleCount) },
    };
  }

  function normalizeStyle(raw) {
    const d = DEFAULT_VIDEO_STYLE;
    if (!raw || typeof raw !== 'object') {
      return { ...d, background: { ...d.background }, note: { ...d.note }, keyboard: { ...d.keyboard }, effects: { ...d.effects } };
    }
    return clampExportCost({
      ...d,
      ...raw,
      background: { ...d.background, ...(raw.background || {}) },
      note: { ...d.note, ...(raw.note || {}) },
      keyboard: { ...d.keyboard, ...(raw.keyboard || {}) },
      effects: { ...d.effects, ...(raw.effects || {}) },
    });
  }

  function applyPreset(presetId) {
    const p = STYLE_PRESETS.find((x) => x.id === presetId);
    return normalizeStyle(p?.style);
  }

  function stylesEqual(a, b) {
    const groupEq = (x, y) => {
      const kx = Object.keys(x);
      return kx.length === Object.keys(y).length && kx.every((k) => x[k] === y[k]);
    };
    return (
      groupEq(a.background, b.background) &&
      groupEq(a.note, b.note) &&
      groupEq(a.keyboard, b.keyboard) &&
      groupEq(a.effects, b.effects) &&
      Object.keys(a).every((k) => (typeof a[k] === 'object' ? true : a[k] === b[k]))
    );
  }

  function matchingPreset(style) {
    for (const p of STYLE_PRESETS) {
      if (stylesEqual(style, normalizeStyle(p.style))) return p.id;
    }
    return null;
  }

  function pitchColor(midi, low, high) {
    const t = high > low ? (midi - low) / (high - low) : 0;
    return `hsl(${Math.round(280 - t * 280)}, 85%, 58%)`;
  }

  function noteColor(style, midi, trackId, trackColors, low, high) {
    switch (style.note.colorMode) {
      case 'custom': return style.note.color;
      case 'pitch': return pitchColor(midi, low, high);
      case 'hand': return midi < style.note.handSplitMidi ? style.note.leftColor : style.note.rightColor;
      case 'track':
      default: return trackColors.get(trackId) ?? style.note.color;
    }
  }

  function trackColorMap(tracks) {
    return new Map(tracks.map((t) => [t.id, INSTRUMENT_META[t.instrument]?.color ?? '#14b8a6']));
  }

  // ── Falling-notes renderer (exact parity with System fallingNotes.ts) ───────
  const REFERENCE_HEIGHT = 1080;
  const isWhite = (midi) => !isBlackKey(midi);

  function layoutKeys(low, high, x0, width) {
    let whiteCount = 0;
    for (let m = low; m <= high; m++) if (isWhite(m)) whiteCount++;
    if (whiteCount === 0) return [];
    const whiteW = width / whiteCount;
    const blackW = whiteW * 0.62;
    const keys = [];
    let whiteIdx = 0;
    for (let m = low; m <= high; m++) {
      if (isWhite(m)) {
        keys.push({ midi: m, x: x0 + whiteIdx * whiteW, w: whiteW, black: false });
        whiteIdx++;
      } else {
        keys.push({ midi: m, x: x0 + whiteIdx * whiteW - blackW / 2, w: blackW, black: true });
      }
    }
    return keys;
  }

  function snapToWhite(low, high) {
    let lo = Math.max(MIDI_MIN, low);
    let hi = Math.min(MIDI_MAX, high);
    while (lo > MIDI_MIN && !isWhite(lo)) lo--;
    while (hi < MIDI_MAX && !isWhite(hi)) hi++;
    if (hi - lo < 11) hi = Math.min(MIDI_MAX, lo + 11);
    return [lo, hi];
  }

  function lowerBound(notes, t) {
    let lo = 0, hi = notes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (notes[mid].startSec < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function createScene(tracks, notes, bpm, style, title) {
    const beatSec = 60 / Math.max(bpm, 1);
    const anySolo = tracks.some((t) => t.solo);
    const visible = new Map(tracks.filter((t) => (anySolo ? t.solo : !t.muted)).map((t) => [t.id, t]));
    const colors = trackColorMap(tracks);
    const drumTrackIds = new Set(tracks.filter((t) => t.instrument === 'drums').map((t) => t.id));
    const live = notes.filter((n) => visible.has(n.track));
    const drumLanes = [...new Set(live.filter((n) => drumTrackIds.has(n.track)).map((n) => n.midi))].sort((a, b) => a - b);

    const pitched = live.filter((n) => !drumTrackIds.has(n.track));
    let low = style.midiLow;
    let high = style.midiHigh;
    if (style.autoRange && pitched.length > 0) {
      low = Math.min(...pitched.map((n) => n.midi)) - 2;
      high = Math.max(...pitched.map((n) => n.midi)) + 2;
    }
    [low, high] = snapToWhite(low, high);

    const timed = live.map((n) => ({
      midi: n.midi,
      startSec: n.start * beatSec,
      endSec: (n.start + n.duration) * beatSec,
      color: noteColor(style, n.midi, n.track, colors, low, high),
      drumLane: drumTrackIds.has(n.track) ? drumLanes.indexOf(n.midi) : -1,
    }));
    timed.sort((a, b) => a.startSec - b.startSec);

    return {
      notes: timed,
      drumLanes,
      low,
      high,
      endSec: timed.reduce((m, n) => Math.max(m, n.endSec), 0),
      maxDurSec: timed.reduce((m, n) => Math.max(m, n.endSec - n.startSec), 0),
      title: title || '',
    };
  }

  function makeRng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  class FallingNotesRenderer {
    constructor(scene, style) {
      this.scene = scene;
      this.style = style;
      this.particles = [];
      this.flashes = [];
      this.lastTime = -1;
      this.rng = makeRng(0x5eed);
    }
    setStyle(style) { this.style = style; }
    setScene(scene) { this.scene = scene; this.reset(); }
    reset() {
      this.particles = [];
      this.flashes = [];
      this.lastTime = -1;
      this.rng = makeRng(0x5eed);
    }
    _window(timeSec) {
      const { notes, maxDurSec } = this.scene;
      return [lowerBound(notes, timeSec - maxDurSec - 0.25), lowerBound(notes, timeSec + this.style.fallSeconds)];
    }
    drawFrame(ctx, w, h, timeSec, dtSec) {
      const s = this.style;
      const scale = h / REFERENCE_HEIGHT;
      if (this.lastTime < 0 || timeSec < this.lastTime || timeSec - this.lastTime > 0.5) {
        this.particles = [];
        this.flashes = [];
        this.lastTime = timeSec - 1e-6;
      }
      const kbH = s.keyboard.visible ? h * s.keyboard.height : 0;
      const hitY = s.reverse ? kbH : h - kbH;
      const fallH = h - kbH;
      const hasDrums = this.scene.drumLanes.length > 0;
      const drumW = hasDrums ? Math.max(w * 0.14, 90 * scale) : 0;
      const pianoW = w - drumW;
      const keys = layoutKeys(this.scene.low, this.scene.high, 0, pianoW);
      const keyByMidi = new Map(keys.map((k) => [k.midi, k]));

      this._drawBackground(ctx, w, h, keys);
      this._emitStrikes(timeSec, keyByMidi, hitY, pianoW, drumW, scale);
      this.lastTime = timeSec;
      this._drawNotes(ctx, timeSec, keyByMidi, hitY, fallH, pianoW, drumW, scale);
      this._stepParticles(ctx, dtSec, h, scale);
      this._drawFlashes(ctx, dtSec);
      if (s.keyboard.visible) this._drawKeyboard(ctx, keys, timeSec, hitY, kbH, scale);
      if (hasDrums) this._drawDrumPads(ctx, timeSec, w, drumW, hitY, kbH, scale);
      if (s.keyboard.hitLine) this._drawHitLine(ctx, w, hitY, scale);
      if (s.showTitle && this.scene.title) this._drawTitle(ctx, scale);
    }
    _drawBackground(ctx, w, h, keys) {
      const bg = this.style.background;
      if (bg.kind === 'gradient') {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, bg.color);
        g.addColorStop(1, bg.color2);
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = bg.color;
      }
      ctx.fillRect(0, 0, w, h);
      if (bg.gridOpacity > 0) {
        ctx.save();
        ctx.fillStyle = '#ffffff';
        for (const k of keys) {
          if (k.black) continue;
          ctx.globalAlpha = bg.gridOpacity * (k.midi % 12 === 0 ? 1 : 0.35);
          ctx.fillRect(k.x, 0, Math.max(1, w / 1920), h);
        }
        ctx.restore();
      }
    }
    _noteBand(startSec, endSec, timeSec, hitY, fallH) {
      const pxPerSec = fallH / this.style.fallSeconds;
      const leadStart = startSec - timeSec;
      const leadEnd = endSec - timeSec;
      if (this.style.reverse) return { top: hitY + leadStart * pxPerSec, bottom: hitY + leadEnd * pxPerSec };
      return { top: hitY - leadEnd * pxPerSec, bottom: hitY - leadStart * pxPerSec };
    }
    _drawNotes(ctx, timeSec, keyByMidi, hitY, fallH, pianoW, drumW, scale) {
      const s = this.style, ns = s.note;
      ctx.save();
      ctx.globalAlpha = ns.opacity;
      const [from, to] = this._window(timeSec);
      for (let i = from; i < to; i++) {
        const n = this.scene.notes[i];
        if (n.endSec < timeSec - 0.25) continue;
        let x, wpx;
        if (n.drumLane >= 0) {
          const laneW = drumW / this.scene.drumLanes.length;
          x = pianoW + n.drumLane * laneW;
          wpx = laneW;
        } else {
          const key = keyByMidi.get(n.midi);
          if (!key) continue;
          x = key.x; wpx = key.w;
        }
        const inset = wpx * ns.gap * 0.5;
        x += inset; wpx -= inset * 2;
        const { top, bottom } = this._noteBand(n.startSec, n.endSec, timeSec, hitY, fallH);
        const yTop = s.reverse ? Math.max(top, hitY) : top;
        const yBot = s.reverse ? bottom : Math.min(bottom, hitY);
        const hpx = yBot - yTop;
        if (hpx <= 0) continue;
        if (s.effects.approachFade > 0) {
          const lead = Math.max(0, n.startSec - timeSec) / s.fallSeconds;
          ctx.globalAlpha = ns.opacity * (1 - s.effects.approachFade * lead);
        }
        ctx.fillStyle = n.color;
        if (ns.glow > 0) { ctx.shadowColor = n.color; ctx.shadowBlur = ns.glow * scale; }
        this._notePath(ctx, x, yTop, wpx, hpx, scale);
        ctx.fill();
        ctx.shadowBlur = 0;
        if (ns.outline) {
          ctx.strokeStyle = ns.outlineColor;
          ctx.lineWidth = Math.max(1, 1.5 * scale);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    _notePath(ctx, x, y, w, h, scale) {
      const shape = this.style.note.shape;
      ctx.beginPath();
      if (shape === 'square') {
        ctx.rect(x, y, w, h);
      } else if (shape === 'diamond') {
        const cx = x + w / 2;
        ctx.moveTo(cx, y); ctx.lineTo(x + w, y + h / 2); ctx.lineTo(cx, y + h); ctx.lineTo(x, y + h / 2); ctx.closePath();
      } else {
        const want = shape === 'pill' ? w / 2 : this.style.note.cornerRadius * scale;
        const r = Math.max(0, Math.min(want, w / 2, h / 2));
        if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
        else ctx.rect(x, y, w, h);
      }
    }
    _emitStrikes(timeSec, keyByMidi, hitY, pianoW, drumW, scale) {
      const fx = this.style.effects;
      if (fx.particles === 'none' && !fx.strikeFlash) return;
      const notes = this.scene.notes;
      for (let i = lowerBound(notes, this.lastTime); i < notes.length; i++) {
        const n = notes[i];
        if (n.startSec > timeSec) break;
        if (n.startSec <= this.lastTime) continue;
        const target = this._strikeTarget(n, keyByMidi, pianoW, drumW);
        if (!target) continue;
        if (fx.strikeFlash) this.flashes.push({ x: target.cx, y: hitY, w: target.wpx * 2.2, life: 0.18, color: n.color });
        if (fx.particles !== 'none') this._spawn(fx.particles, target.cx, hitY, n.color, scale);
      }
    }
    _strikeTarget(n, keyByMidi, pianoW, drumW) {
      if (n.drumLane >= 0) {
        const laneW = drumW / this.scene.drumLanes.length;
        return { cx: pianoW + (n.drumLane + 0.5) * laneW, wpx: laneW };
      }
      const key = keyByMidi.get(n.midi);
      return key ? { cx: key.x + key.w / 2, wpx: key.w } : null;
    }
    _spawn(kind, x, y, color, scale) {
      const fx = this.style.effects;
      const c = fx.particleUsesNoteColor ? color : fx.particleColor;
      const up = this.style.reverse ? 1 : -1;
      for (let i = 0; i < fx.particleCount; i++) {
        const r = this.rng;
        let vx, vy, size;
        if (kind === 'fire') {
          vx = (r() - 0.5) * 60 * scale; vy = up * (120 + r() * 220) * scale; size = (3 + r() * 5) * scale;
        } else if (kind === 'smoke') {
          vx = (r() - 0.5) * 110 * scale; vy = up * (40 + r() * 90) * scale; size = (8 + r() * 14) * scale;
        } else {
          vx = (r() - 0.5) * 260 * scale; vy = up * (200 + r() * 320) * scale; size = (2 + r() * 3) * scale;
        }
        const life = fx.particleLife * (0.6 + r() * 0.8);
        this.particles.push({ x: x + (r() - 0.5) * 8 * scale, y, vx, vy, life, maxLife: life, size, color: c });
      }
    }
    _stepParticles(ctx, dtSec, h, scale) {
      const kind = this.style.effects.particles;
      if (kind === 'none' || this.particles.length === 0) return;
      const gravity = (kind === 'sparks' ? 900 : -60) * scale * (this.style.reverse ? -1 : 1);
      const drag = kind === 'smoke' ? 0.86 : kind === 'fire' ? 0.94 : 0.995;
      ctx.save();
      ctx.globalCompositeOperation = kind === 'smoke' ? 'source-over' : 'lighter';
      const alive = [];
      for (const p of this.particles) {
        p.life -= dtSec;
        if (p.life <= 0) continue;
        p.vy += gravity * dtSec;
        const d = Math.pow(drag, dtSec * 60);
        p.vx *= d; p.vy *= d;
        p.x += p.vx * dtSec; p.y += p.vy * dtSec;
        if (p.y < -50 || p.y > h + 50) continue;
        const t = p.life / p.maxLife;
        ctx.globalAlpha = kind === 'smoke' ? t * 0.28 : t;
        ctx.fillStyle = p.color;
        if (kind !== 'smoke') { ctx.shadowColor = p.color; ctx.shadowBlur = 8 * scale; }
        ctx.beginPath();
        const size = kind === 'sparks' ? p.size * t : p.size * (2 - t);
        ctx.arc(p.x, p.y, Math.max(0.5, size), 0, Math.PI * 2);
        ctx.fill();
        alive.push(p);
      }
      ctx.restore();
      this.particles = alive;
    }
    _drawFlashes(ctx, dtSec) {
      if (this.flashes.length === 0) return;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const alive = [];
      for (const f of this.flashes) {
        f.life -= dtSec;
        if (f.life <= 0) continue;
        const t = f.life / 0.18;
        const rad = f.w * (1.2 - t * 0.4);
        const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, rad);
        g.addColorStop(0, f.color);
        g.addColorStop(1, 'transparent');
        ctx.globalAlpha = t * 0.75;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(f.x, f.y, rad, 0, Math.PI * 2);
        ctx.fill();
        alive.push(f);
      }
      ctx.restore();
      this.flashes = alive;
    }
    _sounding(timeSec) {
      const out = new Map();
      const notes = this.scene.notes;
      for (let i = lowerBound(notes, timeSec - this.scene.maxDurSec); i < notes.length; i++) {
        const n = notes[i];
        if (n.startSec > timeSec) break;
        if (n.endSec > timeSec && n.drumLane < 0) out.set(n.midi, n.color);
      }
      return out;
    }
    _drawKeyboard(ctx, keys, timeSec, hitY, kbH, scale) {
      const kb = this.style.keyboard;
      const top = this.style.reverse ? 0 : hitY;
      const on = this._sounding(timeSec);
      const whiteH = kbH, blackH = kbH * 0.62;
      const blackTop = this.style.reverse ? top + (whiteH - blackH) : top;
      for (const k of keys) {
        if (k.black) continue;
        const pressed = on.get(k.midi);
        ctx.fillStyle = pressed ? (kb.pressUsesNoteColor ? pressed : kb.pressColor) : kb.whiteColor;
        ctx.fillRect(k.x, top, k.w, whiteH);
        if (kb.shading && !pressed) {
          const g = ctx.createLinearGradient(0, top, 0, top + whiteH);
          g.addColorStop(0, '#00000022'); g.addColorStop(0.12, '#00000000'); g.addColorStop(1, '#00000033');
          ctx.fillStyle = g; ctx.fillRect(k.x, top, k.w, whiteH);
        }
        ctx.strokeStyle = '#00000055'; ctx.lineWidth = Math.max(1, scale);
        ctx.strokeRect(k.x, top, k.w, whiteH);
      }
      for (const k of keys) {
        if (!k.black) continue;
        const pressed = on.get(k.midi);
        ctx.fillStyle = pressed ? (kb.pressUsesNoteColor ? pressed : kb.pressColor) : kb.blackColor;
        ctx.fillRect(k.x, blackTop, k.w, blackH);
        if (kb.shading && !pressed) {
          const g = ctx.createLinearGradient(k.x, 0, k.x + k.w, 0);
          g.addColorStop(0, '#ffffff20'); g.addColorStop(0.5, '#00000000'); g.addColorStop(1, '#00000055');
          ctx.fillStyle = g; ctx.fillRect(k.x, blackTop, k.w, blackH);
        }
      }
    }
    _drawDrumPads(ctx, timeSec, w, drumW, hitY, kbH, scale) {
      const lanes = this.scene.drumLanes;
      const laneW = drumW / lanes.length;
      const x0 = w - drumW;
      const top = this.style.reverse ? 0 : hitY;
      const h = kbH || 40 * scale;
      const PAD_LIT_SEC = 0.12;
      const hot = new Map();
      const notes = this.scene.notes;
      for (let i = lowerBound(notes, timeSec - PAD_LIT_SEC); i < notes.length; i++) {
        const n = notes[i];
        if (n.startSec > timeSec) break;
        if (n.drumLane >= 0) hot.set(n.drumLane, n.color);
      }
      for (let i = 0; i < lanes.length; i++) {
        const x = x0 + i * laneW;
        const lit = hot.get(i);
        ctx.fillStyle = lit ?? this.style.keyboard.blackColor;
        if (lit) { ctx.shadowColor = lit; ctx.shadowBlur = 20 * scale; }
        ctx.fillRect(x + 2 * scale, top + 2 * scale, laneW - 4 * scale, h - 4 * scale);
        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#00000055'; ctx.lineWidth = Math.max(1, scale);
        ctx.strokeRect(x + 2 * scale, top + 2 * scale, laneW - 4 * scale, h - 4 * scale);
      }
    }
    _drawHitLine(ctx, w, hitY, scale) {
      const kb = this.style.keyboard;
      ctx.save();
      ctx.fillStyle = kb.hitLineColor;
      if (kb.hitLineGlow > 0) { ctx.shadowColor = kb.hitLineColor; ctx.shadowBlur = kb.hitLineGlow * scale; }
      ctx.fillRect(0, hitY - 1.5 * scale, w, 3 * scale);
      ctx.restore();
    }
    _drawTitle(ctx, scale) {
      ctx.save();
      ctx.fillStyle = this.style.titleColor;
      ctx.font = `600 ${Math.round(34 * scale)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      ctx.textBaseline = 'top';
      ctx.globalAlpha = 0.85;
      ctx.fillText(this.scene.title, 28 * scale, 22 * scale);
      ctx.restore();
    }
  }

  root.MusicCore = {
    INSTRUMENTS, INSTRUMENT_META, DEFAULT_EXPRESSION, DEFAULT_VOCAL_MODE,
    MAX_NOTES, MAX_TRACKS, MIDI_MIN, MIDI_MAX, TIME_SIGNATURES, SNAP_OPTIONS,
    DRUM_LANES, DRUM_MIDI_BY_NAME, KEY_ROOTS,
    midiToNoteName, noteNameToMidi, isBlackKey, beatsPerBar, panText,
    drumLabel, drumName, drumNameToMidi,
    scalePitchClasses, keyToValue, keyFromValue, chordMidis,
    uid, vocalFingerprint, normalizeTrack, normalizeNote, normalizeSong,
    createEmptySong, createStarterSong,
    DEFAULT_VIDEO_STYLE, STYLE_PRESETS, normalizeStyle, applyPreset,
    stylesEqual, matchingPreset, noteColor, trackColorMap,
    createScene, FallingNotesRenderer,
  };
})(globalThis);
