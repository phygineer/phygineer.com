// Audio engine, Tone.js voices, MIDI import/export, and offline WAV / MP3 / MP4
// rendering for Music Composer. 100% client-side.
(function (root) {
  'use strict';

  const C = root.MusicCore;
  const MB = root.Mediabunny;
  if (MB?.registerMp3Encoder) {
    try { MB.registerMp3Encoder(); } catch { /* already registered */ }
  }

  const TAIL_SEC = 2.5;
  const PIANO_SAMPLE_BASE_URL = 'assets/piano-samples/';
  const PIANO_SAMPLE_URLS = {
    A0: 'A0.mp3',
    C1: 'C1.mp3', 'D#1': 'Ds1.mp3', 'F#1': 'Fs1.mp3', A1: 'A1.mp3',
    C2: 'C2.mp3', 'D#2': 'Ds2.mp3', 'F#2': 'Fs2.mp3', A2: 'A2.mp3',
    C3: 'C3.mp3', 'D#3': 'Ds3.mp3', 'F#3': 'Fs3.mp3', A3: 'A3.mp3',
    C4: 'C4.mp3', 'D#4': 'Ds4.mp3', 'F#4': 'Fs4.mp3', A4: 'A4.mp3',
    C5: 'C5.mp3', 'D#5': 'Ds5.mp3', 'F#5': 'Fs5.mp3', A5: 'A5.mp3',
    C6: 'C6.mp3', 'D#6': 'Ds6.mp3', 'F#6': 'Fs6.mp3', A6: 'A6.mp3',
    C7: 'C7.mp3', 'D#7': 'Ds7.mp3', 'F#7': 'Fs7.mp3', A7: 'A7.mp3',
    C8: 'C8.mp3',
  };

  // ── Shared Voices (voices.ts parity) ────────────────────────────────────────
  class PluckPool {
    constructor(size, out, options = { attackNoise: 1, dampening: 2800, resonance: 0.85 }) {
      this.gains = Array.from({ length: size }, () => new Tone.Gain(0).connect(out));
      this.voices = this.gains.map((g) => new Tone.PluckSynth(options).connect(g));
      this.idx = 0;
      this.lastTime = -1;
      this.hitsAtTime = 0;
    }
    trigger(note, durSec, time, velocity) {
      if (time === this.lastTime) {
        if (this.hitsAtTime >= this.voices.length) return;
        this.hitsAtTime++;
      } else {
        this.lastTime = time;
        this.hitsAtTime = 1;
      }
      const v = this.voices[this.idx];
      this.gains[this.idx].gain.setValueAtTime(velocity, time);
      this.idx = (this.idx + 1) % this.voices.length;
      v.triggerAttackRelease(note, durSec, time, velocity);
    }
    dispose() {
      this.voices.forEach((v) => v.dispose());
      this.gains.forEach((g) => g.dispose());
    }
  }

  class FluteVoice {
    constructor(out) {
      this.vibrato = new Tone.Vibrato({ frequency: 5.2, depth: 0.08 }).connect(out);
      this.synth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'custom', partials: [1, 0.22, 0.07, 0.025] },
        envelope: { attack: 0.06, decay: 0.15, sustain: 0.85, release: 0.15 },
        volume: -9,
      }).connect(this.vibrato);
    }
    triggerAttackRelease(note, durSec, time, velocity) {
      this.synth.triggerAttackRelease(note, durSec, time, velocity);
    }
    dispose() {
      this.synth.dispose();
      this.vibrato.dispose();
    }
  }

  function createMixBus() {
    return new Tone.Limiter(-1).toDestination();
  }

  let cachedRawSamples = null;
  async function fetchRawPianoSamples() {
    if (cachedRawSamples) return cachedRawSamples;
    const entries = await Promise.all(
      Object.entries(PIANO_SAMPLE_URLS).map(async ([note, file]) => {
        const res = await fetch(`${PIANO_SAMPLE_BASE_URL}${file}`);
        if (!res.ok) throw new Error(`Could not load piano sample ${file}`);
        return [note, await res.arrayBuffer()];
      }),
    );
    cachedRawSamples = Object.fromEntries(entries);
    return cachedRawSamples;
  }

  async function loadPianoSamples(ctx = Tone.getContext()) {
    const raw = await fetchRawPianoSamples();
    const entries = await Promise.all(
      Object.entries(raw).map(async ([note, buf]) => [note, await ctx.decodeAudioData(buf.slice(0))]),
    );
    return Object.fromEntries(entries);
  }

  function createVoices(out = Tone.getDestination(), samples) {
    const factories = {
      piano: () => new Tone.Sampler({ urls: samples ?? PIANO_SAMPLE_URLS, baseUrl: samples ? undefined : PIANO_SAMPLE_BASE_URL, release: 1 }).connect(out),
      guitar: () => new PluckPool(10, out),
      bass: () => new Tone.PolySynth(Tone.FMSynth, {
        harmonicity: 1, modulationIndex: 1,
        oscillator: { type: 'sine' }, envelope: { attack: 0.01, decay: 0.3, sustain: 0.4, release: 0.6 },
        volume: -4,
      }).connect(out),
      voice: () => new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle' }, envelope: { attack: 0.05, decay: 0.2, sustain: 0.6, release: 0.4 },
        volume: -8,
      }).connect(out),
      strings: () => new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'fattriangle', count: 3, spread: 12 },
        envelope: { attack: 0.3, decay: 0.2, sustain: 0.8, release: 1.4 },
        volume: -16,
      }).connect(out),
      synth: () => new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.08, decay: 0.2, sustain: 0.55, release: 0.5 },
        volume: -10,
      }).connect(out),
      flute: () => new FluteVoice(out),
      sitar: () => new PluckPool(8, out, { attackNoise: 2, dampening: 7000, resonance: 0.97 }),
      tablaHigh: () => new Tone.MembraneSynth({ pitchDecay: 0.008, octaves: 0.6, envelope: { attack: 0.001, decay: 0.5, sustain: 0, release: 0.1 }, volume: -6 }).connect(out),
      tablaBass: () => new Tone.MembraneSynth({ pitchDecay: 0.12, octaves: 0.8, envelope: { attack: 0.002, decay: 0.8, sustain: 0, release: 0.2 } }).connect(out),
      tablaSlap: () => new Tone.NoiseSynth({ noise: { type: 'brown' }, envelope: { attack: 0.001, decay: 0.05, sustain: 0 }, volume: -4 }).connect(out),
      kick: () => new Tone.MembraneSynth({ pitchDecay: 0.05, octaves: 6, envelope: { attack: 0.001, decay: 0.4, sustain: 0 } }).connect(out),
      tom: () => new Tone.MembraneSynth({ pitchDecay: 0.1, octaves: 3, envelope: { attack: 0.001, decay: 0.3, sustain: 0 } }).connect(out),
      snare: () => new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.18, sustain: 0 }, volume: -6 }).connect(out),
      clap: () => new Tone.NoiseSynth({ noise: { type: 'pink' }, envelope: { attack: 0.002, decay: 0.22, sustain: 0 }, volume: -8 }).connect(out),
      hat: () => new Tone.MetalSynth({ envelope: { attack: 0.001, decay: 0.08, release: 0.02 }, harmonicity: 5.1, modulationIndex: 32, resonance: 4000, octaves: 1.5, volume: -14 }).connect(out),
      cymbal: () => new Tone.MetalSynth({ envelope: { attack: 0.001, decay: 0.9, release: 0.2 }, harmonicity: 5.1, modulationIndex: 40, resonance: 3000, octaves: 2, volume: -16 }).connect(out),
    };
    const nodes = new Map();
    const v = {
      lastDrumHit: new Map(),
      dispose() {
        nodes.forEach((node) => node.dispose());
        nodes.clear();
      },
    };
    for (const [key, factory] of Object.entries(factories)) {
      Object.defineProperty(v, key, {
        get() {
          if (!nodes.has(key)) nodes.set(key, factory());
          return nodes.get(key);
        },
      });
    }
    return v;
  }

  function prepareVoice(v, instrument) {
    if (instrument === 'drums') {
      void v.kick; void v.tom; void v.snare; void v.clap; void v.hat; void v.cymbal;
      void v.tablaHigh; void v.tablaBass; void v.tablaSlap;
    } else {
      void v[instrument === 'vocal' ? 'voice' : instrument];
    }
  }

  function drumVoiceOf(midi) {
    switch (midi) {
      case 36: case 35: return 'kick';
      case 38: case 40: case 37: return 'snare';
      case 39: return 'clap';
      case 45: case 47: case 50: return 'tom';
      case 42: case 44: case 46: return 'hat';
      case 49: case 51: return 'cymbal';
      case 60: case 61: case 62: return 'tablaHigh';
      case 63: return 'tablaSlap';
      case 64: return 'tablaBass';
      default: return 'hat';
    }
  }

  function triggerDrum(v, midi, durSec, time, velocity) {
    const voice = drumVoiceOf(midi);
    if (v.lastDrumHit.get(voice) === time) return;
    v.lastDrumHit.set(voice, time);
    switch (midi) {
      case 36: case 35: v.kick.triggerAttackRelease('C1', durSec, time, velocity); break;
      case 38: case 40: case 37: v.snare.triggerAttackRelease(Math.max(durSec, 0.1), time, velocity); break;
      case 39: v.clap.triggerAttackRelease(Math.max(durSec, 0.1), time, velocity); break;
      case 45: v.tom.triggerAttackRelease('A1', durSec, time, velocity); break;
      case 47: v.tom.triggerAttackRelease('D2', durSec, time, velocity); break;
      case 50: v.tom.triggerAttackRelease('G2', durSec, time, velocity); break;
      case 42: case 44: v.hat.triggerAttackRelease('C4', 0.05, time, velocity); break;
      case 46: v.hat.triggerAttackRelease('C4', 0.3, time, velocity); break;
      case 49: v.cymbal.triggerAttackRelease('C4', 0.9, time, velocity); break;
      case 51: v.cymbal.triggerAttackRelease('C4', 0.5, time, velocity); break;
      case 60: v.tablaHigh.triggerAttackRelease('C5', 0.35, time, velocity); break;
      case 61: v.tablaHigh.triggerAttackRelease('C5', 0.6, time, velocity); break;
      case 62: v.tablaHigh.triggerAttackRelease('C5', 0.04, time, velocity); break;
      case 63: v.tablaSlap.triggerAttackRelease(0.05, time, velocity); break;
      case 64: v.tablaBass.triggerAttackRelease('F2', 0.7, time, velocity); break;
      default: v.hat.triggerAttackRelease('C4', 0.05, time, velocity); break;
    }
  }

  function triggerVoice(v, instrument, note, durSec, time, gain) {
    const velocity = Math.min(Math.max(note.velocity * gain, 0), 1);
    if (velocity <= 0) return;
    try {
      if (instrument === 'drums') { triggerDrum(v, note.midi, durSec, time, velocity); return; }
      const name = C.midiToNoteName(note.midi);
      if (instrument === 'piano') v.piano.triggerAttackRelease(name, durSec, time, velocity);
      else if (instrument === 'guitar') v.guitar.trigger(name, durSec, time, velocity);
      else if (instrument === 'bass') v.bass.triggerAttackRelease(name, durSec, time, velocity);
      else if (instrument === 'vocal') v.voice.triggerAttackRelease(name, durSec, time, velocity);
      else if (instrument === 'strings') v.strings.triggerAttackRelease(name, durSec, time, velocity);
      else if (instrument === 'synth') v.synth.triggerAttackRelease(name, durSec, time, velocity);
      else if (instrument === 'flute') v.flute.triggerAttackRelease(name, durSec, time, velocity);
      else if (instrument === 'sitar') v.sitar.trigger(name, durSec, time, velocity);
    } catch (e) {
      console.warn(`music: dropped ${instrument} note`, e);
    }
  }

  function createReverbBus(out) {
    return new Tone.Reverb({ decay: 2.4, preDelay: 0.012, wet: 1 }).connect(out);
  }

  class TrackChannel {
    constructor(mix, reverb, volume = 0) {
      this.gain = new Tone.Gain(volume);
      this.panner = new Tone.Panner(0).connect(mix);
      this.send = new Tone.Gain(0);
      this.gain.connect(this.panner);
      if (reverb) this.gain.chain(this.send, reverb);
    }
    setMix(track, ramp = 0) {
      const pan = Math.min(Math.max(track.pan ?? 0, -1), 1);
      const reverb = Math.min(Math.max(track.reverb ?? 0, 0), 1);
      if (ramp > 0) {
        this.panner.pan.rampTo(pan, ramp);
        this.send.gain.rampTo(reverb, ramp);
      } else {
        this.panner.pan.value = pan;
        this.send.gain.value = reverb;
      }
    }
    dispose() {
      this.gain.dispose();
      this.panner.dispose();
      this.send.dispose();
    }
  }

  function playableTracks(tracks) {
    const anySolo = tracks.some((t) => t.solo);
    const map = new Map();
    for (const t of tracks) {
      if (!t.muted && (!anySolo || t.solo)) map.set(t.id, { instrument: t.instrument, gain: t.volume });
    }
    return map;
  }

  // ── Live Playback Engine (musicAudioEngine.ts parity) ───────────────────────
  class MusicAudioEngine {
    constructor() {
      this.started = false;
      this.loadPromise = null;
      this.voices = null;
      this.samples = undefined;
      this.mix = null;
      this.reverb = null;
      this.channels = new Map();
      this.arrangement = null;
      this.vocalBuffers = new Map();
      this.vocalRawBuffers = new Map();
      this.vocalPlayers = new Map();
      this.part = null;
      this.metronome = null;
      this.metronomeLoop = null;
      this.noteListeners = new Set();
      this.stopListeners = new Set();
      this.endEventId = null;
    }

    async ensureStarted() {
      if (!this.started) {
        await Tone.start();
        this.started = true;
      }
      if (!this.loadPromise) {
        this.loadPromise = loadPianoSamples().then(async (samples) => {
          this.samples = samples;
          this.mix = createMixBus();
          this.reverb = createReverbBus(this.mix);
          this.voices = createVoices(this.mix, samples);
          await this.reverb.ready;
        }).catch((err) => { this.loadPromise = null; throw err; });
      }
      await this.loadPromise;
    }

    get isReady() {
      return this.started && Boolean(this.voices);
    }

    getVocalArrayBuffers() {
      return this.vocalRawBuffers;
    }

    async setVocalBuffer(trackId, data) {
      this.vocalRawBuffers.set(trackId, data);
      if (this.started) {
        const buffer = await Tone.getContext().decodeAudioData(data.slice(0));
        this.vocalBuffers.set(trackId, buffer);
      } else {
        // Keep raw buffer; decode lazily when audio starts
        const tmp = new OfflineAudioContext(1, 1, 24000);
        try {
          this.vocalBuffers.set(trackId, await tmp.decodeAudioData(data.slice(0)));
        } catch { /* will decode on start */ }
      }
    }

    clearVocalBuffer(trackId) {
      this.vocalBuffers.delete(trackId);
      this.vocalRawBuffers.delete(trackId);
      const p = this.vocalPlayers.get(trackId);
      if (p) { p.dispose(); this.vocalPlayers.delete(trackId); }
    }

    clearVocalBuffers() {
      for (const id of [...this.vocalBuffers.keys(), ...this.vocalRawBuffers.keys()]) {
        this.clearVocalBuffer(id);
      }
    }

    hasVocalBuffer(trackId) {
      return this.vocalRawBuffers.has(trackId);
    }

    preview(instrument, midi, durationBeats = 0.5, velocity = 0.8) {
      if (!this.isReady) {
        this.ensureStarted().then(() => {
          const seconds = (durationBeats * 60) / Math.max(Tone.getTransport().bpm.value || 120, 1);
          triggerVoice(this.voices, instrument, { id: '', track: '', midi, start: 0, duration: durationBeats, velocity }, Math.max(seconds, 0.05), Tone.now(), 1);
        }).catch(() => {});
        return;
      }
      const seconds = (durationBeats * 60) / Math.max(Tone.getTransport().bpm.value || 120, 1);
      triggerVoice(this.voices, instrument, { id: '', track: '', midi, start: 0, duration: durationBeats, velocity }, Math.max(seconds, 0.05), Tone.now(), 1);
    }

    schedule(tracks, notes, bpm, opts = {}) {
      const { loopBeats = 0, loopRegion = null, metronome = false, beatsPerBar = 4 } = opts;
      this.arrangement = { tracks, notes, bpm, opts };
      const transport = Tone.getTransport();
      transport.bpm.value = bpm;
      const ppq = transport.PPQ;
      const playable = playableTracks(tracks);
      const trackMap = new Map(tracks.map((t) => [t.id, t]));
      const changed = new Set();

      for (const [id, ch] of this.channels) {
        if (trackMap.get(id)?.instrument !== ch.instrument) {
          ch.voices.dispose(); ch.strip.dispose(); this.channels.delete(id);
        }
      }
      for (const track of tracks) {
        let ch = this.channels.get(track.id);
        if (!ch) {
          const strip = new TrackChannel(this.mix ?? Tone.getDestination(), this.reverb);
          const voices = createVoices(strip.gain, this.samples);
          prepareVoice(voices, track.instrument);
          ch = { voices, strip, instrument: track.instrument };
          this.channels.set(track.id, ch);
          changed.add(track.id);
        }
        ch.strip.gain.gain.rampTo(playable.get(track.id)?.gain ?? 0, 0.015);
        ch.strip.setMix(track, 0.015);
      }

      const renderedVocalTracks = new Set(
        tracks.filter((t) => t.instrument === 'vocal' && this.vocalBuffers.has(t.id)).map((t) => t.id),
      );

      this.part?.dispose();
      const events = notes
        .filter((n) => trackMap.has(n.track) && !renderedVocalTracks.has(n.track))
        .map((n) => ({
          time: `${Math.round(n.start * ppq)}i`,
          note: n,
          instrument: trackMap.get(n.track).instrument,
          gain: 1,
        }));

      this.vocalPlayers.forEach((p) => p.dispose());
      this.vocalPlayers.clear();
      for (const trackId of renderedVocalTracks) {
        const buffer = this.vocalBuffers.get(trackId);
        const ch = this.channels.get(trackId);
        if (!buffer || !ch) continue;
        const player = new Tone.Player(buffer).connect(ch.strip.gain);
        player.sync().start(0);
        this.vocalPlayers.set(trackId, player);
      }

      this.part = new Tone.Part((time, ev) => {
        const durSec = Math.max((ev.note.duration * 60) / transport.bpm.value, 0.02);
        const ch = this.channels.get(ev.note.track);
        if (ch) triggerVoice(ch.voices, ev.instrument, ev.note, durSec, time, 1);
        Tone.getDraw().schedule(() => this._emitNote(ev.note, true), time);
        Tone.getDraw().schedule(() => this._emitNote(ev.note, false), time + durSec);
      }, events).start(0);

      this.metronomeLoop?.dispose();
      this.metronomeLoop = null;
      if (metronome) {
        if (!this.metronome) {
          this.metronome = new Tone.Synth({
            oscillator: { type: 'square' },
            envelope: { attack: 0.001, decay: 0.05, sustain: 0, release: 0.05 },
            volume: -18,
          }).toDestination();
        }
        this.metronomeLoop = new Tone.Loop((time) => {
          const beat = Math.round(transport.getTicksAtTime(time) / ppq);
          const downbeat = beatsPerBar > 0 && beat % Math.round(beatsPerBar) === 0;
          this.metronome?.triggerAttackRelease(downbeat ? 'C6' : 'G5', 0.03, time, downbeat ? 1 : 0.6);
        }, '4n').start(0);
      }

      if (this.endEventId !== null) {
        transport.clear(this.endEventId);
        this.endEventId = null;
      }

      if (loopRegion && loopRegion.end > loopRegion.start) {
        transport.loop = true;
        transport.loopStart = `${Math.round(loopRegion.start * ppq)}i`;
        transport.loopEnd = `${Math.round(loopRegion.end * ppq)}i`;
      } else if (loopBeats > 0) {
        transport.loop = true;
        transport.loopStart = 0;
        transport.loopEnd = `${Math.round(loopBeats * ppq)}i`;
      } else {
        transport.loop = false;
        const endBeats = this._contentEndBeats(events, bpm);
        if (endBeats > 0) {
          const endTicks = Math.round((endBeats + (TAIL_SEC * bpm) / 60) * ppq);
          const at = transport.state === 'started' ? Math.max(endTicks, transport.ticks + 1) : endTicks;
          this.endEventId = transport.scheduleOnce((time) => {
            Tone.getDraw().schedule(() => this.stop(), time);
          }, `${at}i`);
        }
      }
      if (transport.state === 'started' && changed.size) this._resumeHeldNotes(changed);
    }

    _contentEndBeats(events, bpm) {
      let end = 0;
      for (const ev of events) end = Math.max(end, ev.note.start + ev.note.duration);
      const beatsPerSec = bpm / 60;
      this.vocalPlayers.forEach((p) => {
        end = Math.max(end, (p.buffer?.duration ?? 0) * beatsPerSec);
      });
      return end;
    }

    _silence() {
      for (const ch of this.channels.values()) {
        ch.voices.dispose();
        ch.strip.dispose();
      }
      this.channels.clear();
      this.voices?.dispose();
      this.voices = this.mix ? createVoices(this.mix, this.samples) : null;
      this.metronome?.triggerRelease();
    }

    _resumeHeldNotes(onlyTracks) {
      if (!this.arrangement) return;
      const beat = this.positionBeats();
      const time = Tone.now();
      for (const note of this.arrangement.notes) {
        if (note.start >= beat || note.start + note.duration <= beat) continue;
        if (onlyTracks && !onlyTracks.has(note.track)) continue;
        const ch = this.channels.get(note.track);
        if (!ch || ch.instrument === 'drums') continue;
        if (ch.instrument === 'vocal' && this.vocalBuffers.has(note.track)) continue;
        triggerVoice(ch.voices, ch.instrument, note, ((note.start + note.duration - beat) * 60) / Tone.getTransport().bpm.value, time, 1);
      }
    }

    play() {
      if (!this.channels.size && this.arrangement) {
        const { tracks, notes, bpm, opts } = this.arrangement;
        this.schedule(tracks, notes, bpm, opts);
      }
      this._resumeHeldNotes();
      Tone.getTransport().start();
    }

    pause() {
      Tone.getTransport().pause();
      this._silence();
    }

    stop() {
      const transport = Tone.getTransport();
      transport.stop();
      transport.position = 0;
      this._silence();
      this.stopListeners.forEach((l) => l());
    }

    seekBeats(beats) {
      const transport = Tone.getTransport();
      const playing = transport.state === 'started';
      this._silence();
      transport.ticks = Math.max(Math.round(beats * transport.PPQ), 0);
      if (playing && this.arrangement) {
        const { tracks, notes, bpm, opts } = this.arrangement;
        this.schedule(tracks, notes, bpm, opts);
      }
    }

    setBpm(bpm) {
      Tone.getTransport().bpm.value = bpm;
    }

    positionBeats() {
      const transport = Tone.getTransport();
      return transport.ticks / transport.PPQ;
    }

    get transportState() {
      return Tone.getTransport().state;
    }

    onNoteEvent(listener) {
      this.noteListeners.add(listener);
      return () => this.noteListeners.delete(listener);
    }

    onStop(listener) {
      this.stopListeners.add(listener);
      return () => this.stopListeners.delete(listener);
    }

    _emitNote(note, on) {
      this.noteListeners.forEach((l) => l(note.track, note.midi, on, note.id));
    }

    dispose() {
      this.stop();
      this.part?.dispose(); this.part = null;
      this.metronomeLoop?.dispose(); this.metronomeLoop = null;
      this.vocalPlayers.forEach((p) => p.dispose()); this.vocalPlayers.clear();
      this.vocalBuffers.clear(); this.vocalRawBuffers.clear();
      this.voices?.dispose(); this.voices = null;
      this.reverb?.dispose(); this.reverb = null;
      this.mix?.dispose(); this.mix = null;
      this.loadPromise = null;
      this.arrangement = null;
      this.metronome?.dispose(); this.metronome = null;
    }
  }

  const engine = new MusicAudioEngine();

  // ── MIDI Import / Export (midiTrack.ts parity) ──────────────────────────────
  const MAX_MIDI_BYTES = 2 * 1024 * 1024;
  const MIN_DUR_BEATS = 1 / 64;
  const DRUM_CHANNEL = 9;
  const GM_PROGRAM = {
    piano: 0, guitar: 25, bass: 33, vocal: 52, strings: 48,
    synth: 81, flute: 73, sitar: 104, drums: 0,
  };

  function instrumentForProgram(program) {
    if (program >= 24 && program <= 31) return 'guitar';
    if (program >= 32 && program <= 39) return 'bass';
    if (program >= 40 && program <= 51) return 'strings';
    if (program >= 52 && program <= 54) return 'vocal';
    if (program >= 72 && program <= 79) return 'flute';
    if (program >= 80 && program <= 103) return 'synth';
    if (program === 104) return 'sitar';
    return 'piano';
  }

  function injectLyricsIntoEvents(events, lyricNotes, ppq) {
    let tick = 0;
    const timed = events.map((ev) => {
      tick += ev.deltaTime;
      return { ev, tick, tail: ev.type === 'endOfTrack' ? 1 : 0 };
    });
    for (const n of lyricNotes) {
      timed.push({
        tick: Math.round(n.start * ppq),
        tail: 0,
        ev: { type: 'lyrics', text: (n.lyric || '').trim(), meta: true, deltaTime: 0 },
      });
    }
    timed.sort((a, b) => a.tick - b.tick || a.tail - b.tail);
    let prev = 0;
    return timed.map(({ ev, tick: at }) => {
      const out = { ...ev, deltaTime: at - prev };
      prev = at;
      return out;
    });
  }

  function injectLyrics(bytes, lyricsByTrack, ppq) {
    if (!lyricsByTrack.some((l) => l.length > 0)) return bytes;
    const parsed = MidiLib.parseMidi(bytes);
    const noteTrackIdxs = parsed.tracks
      .map((events, i) => (events.some((ev) => ev.type === 'noteOn') ? i : -1))
      .filter((i) => i >= 0);
    noteTrackIdxs.forEach((parsedIdx, order) => {
      const lyricNotes = lyricsByTrack[order] || [];
      if (lyricNotes.length === 0) return;
      parsed.tracks[parsedIdx] = injectLyricsIntoEvents(parsed.tracks[parsedIdx], lyricNotes, ppq);
    });
    return Uint8Array.from(MidiLib.writeMidi(parsed));
  }

  function buildTrackMidi(track, notes, bpm, timeSignature) {
    const midi = new MidiLib.Midi();
    midi.header.setTempo(bpm);
    const [num, den] = String(timeSignature || '4/4').split('/').map(Number);
    if (num && den) midi.header.timeSignatures.push({ ticks: 0, timeSignature: [num, den] });
    const ppq = midi.header.ppq;
    const mt = midi.addTrack();
    mt.name = track.name;
    if (track.instrument === 'drums') mt.channel = DRUM_CHANNEL;
    else mt.instrument.number = GM_PROGRAM[track.instrument] ?? 0;
    for (const n of notes) {
      mt.addNote({
        midi: n.midi,
        ticks: Math.round(n.start * ppq),
        durationTicks: Math.max(Math.round(n.duration * ppq), 1),
        velocity: Math.min(Math.max(n.velocity, 0), 1),
      });
    }
    return injectLyrics(midi.toArray(), [notes.filter((n) => (n.lyric || '').trim())], ppq);
  }

  function buildSongMidi(tracks, notes, bpm, timeSignature) {
    const midi = new MidiLib.Midi();
    midi.header.setTempo(bpm);
    const [num, den] = String(timeSignature || '4/4').split('/').map(Number);
    if (num && den) midi.header.timeSignatures.push({ ticks: 0, timeSignature: [num, den] });
    const ppq = midi.header.ppq;
    const withNotes = tracks.filter((t) => notes.some((n) => n.track === t.id));
    const lyricsByTrack = [];
    for (const track of withNotes) {
      const mt = midi.addTrack();
      mt.name = track.name;
      if (track.instrument === 'drums') mt.channel = DRUM_CHANNEL;
      else mt.instrument.number = GM_PROGRAM[track.instrument] ?? 0;
      const trackNotes = notes.filter((n) => n.track === track.id);
      for (const n of trackNotes) {
        mt.addNote({
          midi: n.midi,
          ticks: Math.round(n.start * ppq),
          durationTicks: Math.max(Math.round(n.duration * ppq), 1),
          velocity: Math.min(Math.max(n.velocity, 0), 1),
        });
      }
      lyricsByTrack.push(trackNotes.filter((n) => (n.lyric || '').trim()));
    }
    return injectLyrics(midi.toArray(), lyricsByTrack, ppq);
  }

  function readLyrics(bytes) {
    const out = new Map();
    let parsed;
    try { parsed = MidiLib.parseMidi(bytes); } catch { return out; }
    for (const events of parsed.tracks) {
      let tick = 0;
      for (const ev of events) {
        tick += ev.deltaTime;
        if (ev.type === 'lyrics' && ev.text?.trim() && !out.has(tick)) {
          out.set(tick, ev.text.trim());
        }
      }
    }
    return out;
  }

  function readMidiBuf(buf) {
    try { return new MidiLib.Midi(buf); } catch { throw new Error("That file isn't valid MIDI"); }
  }

  function toImportedNote(n, ppq, lyric) {
    return {
      midi: n.midi,
      start: n.ticks / ppq,
      duration: Math.max(n.durationTicks / ppq, MIN_DUR_BEATS),
      velocity: Math.min(Math.max(n.velocity, 0), 1),
      ...(lyric ? { lyric } : {}),
    };
  }

  async function importTrackMidi(file) {
    if (file.size > MAX_MIDI_BYTES) throw new Error('MIDI file too large (max 2 MB)');
    const buf = await file.arrayBuffer();
    const midi = readMidiBuf(buf);
    const ppq = midi.header.ppq || 480;
    const lyrics = readLyrics(new Uint8Array(buf));
    const withNotes = midi.tracks.filter((t) => t.notes.length > 0);
    if (!withNotes.length) throw new Error('That MIDI file has no notes');
    const pitched = withNotes.filter((t) => t.channel !== DRUM_CHANNEL);
    const isDrums = pitched.length === 0;
    const used = isDrums ? withNotes : pitched;
    const skippedDrumNotes = isDrums ? 0 : withNotes.filter((t) => t.channel === DRUM_CHANNEL).reduce((s, t) => s + t.notes.length, 0);
    const instrument = isDrums ? 'drums' : instrumentForProgram(pitched[0]?.instrument.number ?? 0);
    let notes = [];
    for (const t of used) {
      for (const n of t.notes) notes.push(toImportedNote(n, ppq, lyrics.get(n.ticks)));
    }
    notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
    const truncated = notes.length > C.MAX_NOTES;
    if (truncated) notes = notes.slice(0, C.MAX_NOTES);
    const bpmRaw = midi.header.tempos[0]?.bpm ?? 120;
    const ts = midi.header.timeSignatures[0]?.timeSignature;
    return {
      notes, instrument,
      bpm: Math.min(Math.max(Math.round(bpmRaw), 20), 400),
      timeSignature: ts ? `${ts[0]}/${ts[1]}` : '4/4',
      truncated, skippedDrumNotes,
    };
  }

  async function importSongMidi(file) {
    if (file.size > MAX_MIDI_BYTES) throw new Error('MIDI file too large (max 2 MB)');
    const buf = await file.arrayBuffer();
    const midi = readMidiBuf(buf);
    const ppq = midi.header.ppq || 480;
    const lyrics = readLyrics(new Uint8Array(buf));
    const withNotes = midi.tracks.filter((t) => t.notes.length > 0);
    if (!withNotes.length) throw new Error('That MIDI file has no notes');
    const kept = withNotes.slice(0, C.MAX_TRACKS);
    let total = 0, truncated = false;
    const tracks = [];
    for (const t of kept) {
      const instrument = t.channel === DRUM_CHANNEL ? 'drums' : instrumentForProgram(t.instrument.number);
      const notes = [];
      for (const n of t.notes) {
        if (total >= C.MAX_NOTES) { truncated = true; break; }
        const lyric = instrument === 'vocal' ? lyrics.get(n.ticks) : undefined;
        notes.push(toImportedNote(n, ppq, lyric));
        total++;
      }
      notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
      tracks.push({ name: (t.name || '').slice(0, 40), instrument, notes });
    }
    const bpmRaw = midi.header.tempos[0]?.bpm ?? 120;
    const ts = midi.header.timeSignatures[0]?.timeSignature;
    return {
      tracks,
      bpm: Math.min(Math.max(Math.round(bpmRaw), 20), 400),
      timeSignature: ts ? `${ts[0]}/${ts[1]}` : '4/4',
      truncated,
      droppedTracks: withNotes.length - kept.length,
    };
  }

  // ── Offline Mix & Exports (WAV, MP3, MP4) ───────────────────────────────────
  async function renderMix(tracks, notes, bpm, vocalArrayBuffers = new Map()) {
    const exportSr = Tone.getContext().sampleRate || 44100;
    const playable = playableTracks(tracks);
    const beatSec = 60 / Math.max(bpm, 1);
    let end = 0;
    for (const n of notes) if (playable.has(n.track)) end = Math.max(end, (n.start + n.duration) * beatSec);

    const decodedVocalBuffers = new Map();
    for (const [trackId, raw] of vocalArrayBuffers) {
      if (!playable.has(trackId)) continue;
      try {
        const tmpCtx = new OfflineAudioContext(1, 1, exportSr);
        const buf = await tmpCtx.decodeAudioData(raw.slice(0));
        decodedVocalBuffers.set(trackId, buf);
        end = Math.max(end, buf.duration);
      } catch (e) {
        console.warn(`music export: pre-decode failed for vocal track ${trackId}`, e);
      }
    }
    if (end <= 0) throw new Error('Nothing to export — the song has no audible notes.');
    const duration = end + TAIL_SEC;

    const samples = tracks.some((t) => t.instrument === 'piano' && playable.has(t.id))
      ? await loadPianoSamples(new OfflineAudioContext(2, 1, exportSr))
      : undefined;

    const rendered = await Tone.Offline(async ({ transport }) => {
      transport.bpm.value = bpm;
      const ppq = transport.PPQ;
      const mix = createMixBus();
      const trackById = new Map(tracks.map((t) => [t.id, t]));
      const reverb = [...playable.keys()].some((id) => (trackById.get(id)?.reverb ?? 0) > 0)
        ? createReverbBus(mix) : null;
      const channels = new Map([...playable].map(([id, track]) => {
        const strip = new TrackChannel(mix, reverb, track.gain);
        strip.setMix(trackById.get(id) ?? {});
        const voices = createVoices(strip.gain, samples);
        prepareVoice(voices, track.instrument);
        return [id, { gain: strip.gain, voices }];
      }));
      await Promise.all([Tone.loaded(), reverb?.ready]);

      const renderedVocalTracks = new Set(
        tracks.filter((t) => t.instrument === 'vocal' && vocalArrayBuffers.has(t.id)).map((t) => t.id),
      );
      const events = notes
        .filter((n) => playable.has(n.track) && !renderedVocalTracks.has(n.track))
        .map((n) => ({ time: `${Math.round(n.start * ppq)}i`, note: n }));

      new Tone.Part((time, ev) => {
        const t = playable.get(ev.note.track);
        const durSec = Math.max((ev.note.duration * 60) / bpm, 0.02);
        triggerVoice(channels.get(ev.note.track).voices, t.instrument, ev.note, durSec, time, 1);
      }, events).start(0);

      const offlineCtx = Tone.getContext().rawContext;
      for (const trackId of renderedVocalTracks) {
        if (!playable.has(trackId)) continue;
        let buf = decodedVocalBuffers.get(trackId);
        if (!buf) {
          try { buf = await offlineCtx.decodeAudioData(vocalArrayBuffers.get(trackId).slice(0)); } catch { continue; }
        }
        const player = new Tone.Player(buf).connect(channels.get(trackId).gain);
        player.sync().start(0);
      }
      transport.start(0);
    }, duration, 2, exportSr);

    return rendered.get();
  }

  function audioBufferToWav(buffer) {
    const numCh = buffer.numberOfChannels;
    const sr = buffer.sampleRate;
    const frames = buffer.length;
    const channels = [];
    for (let c = 0; c < numCh; c++) channels.push(buffer.getChannelData(c));
    const blockAlign = numCh * 2;
    const dataSize = frames * blockAlign;
    const out = new ArrayBuffer(44 + dataSize);
    const view = new DataView(out);
    const ws = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    ws(0, 'RIFF'); view.setUint32(4, 36 + dataSize, true); ws(8, 'WAVE');
    ws(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
    view.setUint16(22, numCh, true); view.setUint32(24, sr, true);
    view.setUint32(28, sr * blockAlign, true); view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true); ws(36, 'data'); view.setUint32(40, dataSize, true);
    let off = 44;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < numCh; c++) {
        const s = Math.max(-1, Math.min(1, channels[c][i]));
        view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        off += 2;
      }
    }
    return new Blob([out], { type: 'audio/wav' });
  }

  async function audioBufferToMp3(buffer, onProgress = null, title = '') {
    if (!MB) throw new Error('MP3 encoder is unavailable in this browser.');
    const file = new MB.Output({ format: new MB.Mp3OutputFormat(), target: new MB.BufferTarget() });
    const track = new MB.AudioBufferSource({ codec: 'mp3', bitrate: 192000 });
    file.addAudioTrack(track);
    if (title) file.setMetadataTags({ title });
    await file.start();
    const sr = buffer.sampleRate;
    const ch = buffer.numberOfChannels;
    const chunk = sr * 2;
    for (let at = 0; at < buffer.length; at += chunk) {
      const len = Math.min(chunk, buffer.length - at);
      const slice = new AudioBuffer({ length: len, numberOfChannels: ch, sampleRate: sr });
      for (let c = 0; c < ch; c++) slice.copyToChannel(buffer.getChannelData(c).subarray(at, at + len), c);
      await track.add(slice);
      onProgress?.(Math.min(1, (at + len) / buffer.length));
    }
    track.close();
    await file.finalize();
    return new Blob([file.target.buffer], { type: 'audio/mpeg' });
  }

  /** Render Falling Notes video + mixed audio into an MP4 Blob client-side. */
  async function exportFallingNotesMp4({ tracks, notes, bpm, style, title, vocalRawBuffers, onProgress, isCancelled }) {
    if (!MB) throw new Error('Video encoder is unavailable in this browser.');
    onProgress?.(0.02);
    const audioBuffer = await renderMix(tracks, notes, bpm, vocalRawBuffers);
    if (isCancelled?.()) throw Object.assign(new Error('Canceled'), { canceled: true });
    onProgress?.(0.18);

    const w = style.width, h = style.height, fps = style.fps;
    const videoCodec = await MB.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width: w, height: h });
    if (!videoCodec) throw new Error(`This browser cannot encode MP4 video at ${w}×${h}. Try 720p or 1080p in Look → Export.`);
    const audioCodec = await MB.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: audioBuffer.numberOfChannels, sampleRate: audioBuffer.sampleRate });
    if (!audioCodec) throw new Error('This browser cannot encode MP4 audio.');

    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { alpha: false });
    const scene = C.createScene(tracks, notes, bpm, style, title);
    const renderer = new C.FallingNotesRenderer(scene, style);

    const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
    const bitrate = Math.min(16_000_000, Math.max(2_500_000, Math.round(w * h * fps * 0.11)));
    const vs = new MB.CanvasSource(canvas, { codec: videoCodec, bitrate, keyFrameInterval: 2 });
    const as = new MB.AudioBufferSource({ codec: audioCodec, bitrate: 192000 });
    output.addVideoTrack(vs, { frameRate: fps });
    output.addAudioTrack(as);
    if (title) output.setMetadataTags({ title });
    await output.start();

    const duration = audioBuffer.duration;
    const totalFrames = Math.max(1, Math.ceil(duration * fps));
    const sr = audioBuffer.sampleRate;
    const chCount = audioBuffer.numberOfChannels;
    let audioCursor = 0;

    const pushAudioUntil = async (targetSamples) => {
      const cap = Math.min(audioBuffer.length, targetSamples);
      while (audioCursor < cap) {
        const len = Math.min(sr, cap - audioCursor);
        const slice = new AudioBuffer({ length: len, numberOfChannels: chCount, sampleRate: sr });
        for (let c = 0; c < chCount; c++) {
          slice.copyToChannel(audioBuffer.getChannelData(c).subarray(audioCursor, audioCursor + len), c);
        }
        await as.add(slice);
        audioCursor += len;
      }
    };

    try {
      for (let i = 0; i < totalFrames; i++) {
        if (isCancelled?.()) {
          await output.cancel();
          throw Object.assign(new Error('Canceled'), { canceled: true });
        }
        const t = i / fps;
        await pushAudioUntil(Math.round((t + 0.5) * sr));
        renderer.drawFrame(ctx, w, h, t, 1 / fps);
        await vs.add(t, 1 / fps);
        if (i % 4 === 0 || i === totalFrames - 1) {
          onProgress?.(0.18 + 0.82 * ((i + 1) / totalFrames));
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      await pushAudioUntil(audioBuffer.length);
      vs.close();
      as.close();
      await output.finalize();
      return new Blob([output.target.buffer], { type: 'video/mp4' });
    } catch (err) {
      if (!err.canceled) try { await output.cancel(); } catch { /* ignore */ }
      throw err;
    }
  }

  root.MusicAudio = {
    engine,
    loadPianoSamples,
    playableTracks,
    buildTrackMidi,
    buildSongMidi,
    importTrackMidi,
    importSongMidi,
    renderMix,
    audioBufferToWav,
    audioBufferToMp3,
    exportFallingNotesMp4,
  };
})(globalThis);
