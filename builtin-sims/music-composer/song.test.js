import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import vm from 'node:vm';

const root = new URL('./', import.meta.url);
const ctx = {
  console, Math, Date, JSON, Uint8Array, ArrayBuffer, Float32Array, DataView,
  crypto: globalThis.crypto,
};
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(await readFile(new URL('theory.js', root), 'utf8'), ctx);
vm.runInContext(await readFile(new URL('vocals.js', root), 'utf8'), ctx);
vm.runInContext(await readFile(new URL('vendor/midi.js', root), 'utf8'), ctx);

const C = ctx.MusicCore;
const V = ctx.MusicVocals;

describe('Music Composer theory', () => {
  it('converts note names and drum aliases', () => {
    assert.equal(C.noteNameToMidi('C4'), 60);
    assert.equal(C.noteNameToMidi('F#3'), 54);
    assert.equal(C.noteNameToMidi('Bb2'), 46);
    assert.equal(C.midiToNoteName(60), 'C4');
    assert.equal(C.drumNameToMidi('kick'), 36);
    assert.equal(C.drumNameToMidi('tabla_na'), 60);
    assert.equal(C.drumName(42), 'hihat_closed');
  });

  it('normalizes a song and keeps a starter arrangement', () => {
    const empty = C.createEmptySong({ title: 'Sketch', bpm: 90, time_signature: '3/4' });
    assert.equal(empty.tracks.length, 1);
    assert.equal(empty.bpm, 90);
    const starter = C.createStarterSong();
    assert.ok(starter.notes.length > 20);
    assert.deepEqual([...starter.tracks.map((t) => t.instrument)], ['piano', 'bass', 'drums']);
    const clean = C.normalizeSong({
      title: '  Hello  ',
      bpm: 999,
      tracks: [{ id: 't1', instrument: 'sitar', volume: 2 }],
      notes: [{ track: 't1', midi: 64, start: -1, duration: 0, velocity: 4 }, { track: 'missing', midi: 60 }],
    });
    assert.equal(clean.bpm, 400);
    assert.equal(clean.tracks[0].volume, 1);
    assert.equal(clean.notes.length, 1);
    assert.equal(clean.notes[0].start, 0);
  });

  it('builds a diatonic chord from the selected key', () => {
    const chord = C.chordMidis(60, { root: 0, mode: 'major' });
    assert.deepEqual([...chord], [60, 64, 67]);
  });
});

describe('Music Composer vocals', () => {
  it('renders lyric notes to a WAV buffer', () => {
    const track = C.normalizeTrack({ id: 'tv', instrument: 'vocal', voice: 'aria', mode: 'sing', expression: 1 });
    const notes = [
      { id: 'n1', track: 'tv', midi: 60, start: 0, duration: 1, velocity: 0.8, lyric: 'la' },
      { id: 'n2', track: 'tv', midi: 64, start: 1, duration: 1, velocity: 0.8, lyric: 'la' },
    ];
    const out = V.renderVocalTrack(track, notes, 120);
    assert.ok(out.wav.byteLength > 44);
    assert.equal(String.fromCharCode(...new Uint8Array(out.wav).slice(0, 4)), 'RIFF');
    assert.ok(out.durationSec > 0.5);
    assert.equal(out.lyricCount, 2);
  });

  it('asks for lyrics before rendering', () => {
    const track = C.normalizeTrack({ id: 'tv', instrument: 'vocal' });
    assert.throws(() => V.renderVocalTrack(track, [{ id: 'n1', track: 'tv', midi: 60, start: 0, duration: 1, velocity: 0.8 }], 120), /lyrics/);
  });
});

describe('Music Composer MIDI library', () => {
  it('round-trips a short MIDI file', () => {
    const midi = new ctx.MidiLib.Midi();
    midi.header.setTempo(100);
    const track = midi.addTrack();
    track.name = 'Lead';
    track.addNote({ midi: 60, ticks: 0, durationTicks: 480, velocity: 0.8 });
    const bytes = midi.toArray();
    const again = new ctx.MidiLib.Midi(bytes);
    assert.equal(again.tracks[0].notes[0].midi, 60);
    assert.ok(bytes.byteLength > 20);
  });
});
