// Client-side Singing & Talking Vocal Synthesizer for Music Composer.
// Pure DSP (no server, works offline): grapheme-to-phoneme syllable parser +
// glottal pulse source + 3-formant resonator bank + unvoiced consonant shaping.
// Mirrors System's vocal_synth.py expression model:
// - Sing mode: sustains the vowel nucleus to the note's exact duration while
//   keeping consonants crisp; adds delayed vibrato bloom, pitch drift and
//   cosine portamento scaled by `expression` (0 robotic .. 1 human).
// - Talk mode: recites each lyric at its note start at natural speaking pace
//   with intonation scaled by `expression` (0 monotone .. 1 expressive).
(function (root) {
  'use strict';

  const SAMPLE_RATE = 24000;
  const VIBRATO_DELAY_SEC = 0.18;
  const VIBRATO_RAMP_SEC = 0.22;
  const NATURAL_VIBRATO_CENTS = 35.0;
  const NATURAL_PORTAMENTO_SEC = 0.04;
  const DRIFT_CENTS = 6.0;

  const VOICES = [
    { id: 'aria',   name: 'Aria',   gender: 'Soprano',  formantScale: 1.13, speakHz: 230, breath: 0.11, brightness: 1.08, vibratoHz: 5.7 },
    { id: 'clara',  name: 'Clara',  gender: 'Alto',     formantScale: 1.04, speakHz: 192, breath: 0.09, brightness: 0.96, vibratoHz: 5.3 },
    { id: 'leo',    name: 'Leo',    gender: 'Tenor',    formantScale: 0.93, speakHz: 138, breath: 0.08, brightness: 0.94, vibratoHz: 5.4 },
    { id: 'marcus', name: 'Marcus', gender: 'Baritone', formantScale: 0.84, speakHz: 106, breath: 0.07, brightness: 0.86, vibratoHz: 4.9 },
    { id: 'nova',   name: 'Nova',   gender: 'Choir',    formantScale: 1.08, speakHz: 210, breath: 0.20, brightness: 0.92, vibratoHz: 5.9 },
    { id: 'echo',   name: 'Echo',   gender: 'Synth',    formantScale: 1.00, speakHz: 165, breath: 0.02, brightness: 1.20, vibratoHz: 5.5 },
  ];

  const VOICE_BY_ID = new Map(VOICES.map((v) => [v.id, v]));
  function getVoice(id) {
    return (id && VOICE_BY_ID.get(id)) || VOICES[0];
  }

  // Formant table: [F1, F2, F3, B1, B2, B3, voiced, noiseAmp, noiseCenterHz, noiseQ, durSec]
  const PHONEMES = {
    // Vowels (nucleus)
    AA: { v: true, f: [730, 1090, 2440], b: [80, 100, 130], n: 0.02, dur: 0.14 },
    AE: { v: true, f: [660, 1720, 2410], b: [75, 100, 130], n: 0.02, dur: 0.14 },
    AH: { v: true, f: [600, 1180, 2390], b: [75, 95,  130], n: 0.02, dur: 0.12 },
    AO: { v: true, f: [570,  840, 2410], b: [70, 90,  130], n: 0.02, dur: 0.14 },
    EH: { v: true, f: [530, 1840, 2480], b: [70, 100, 130], n: 0.02, dur: 0.12 },
    ER: { v: true, f: [490, 1350, 1690], b: [70, 95,  120], n: 0.03, dur: 0.13 },
    EY: { v: true, f: [420, 2050, 2650], b: [65, 95,  130], n: 0.02, dur: 0.14, glide: 'IY' },
    IH: { v: true, f: [390, 1990, 2550], b: [60, 95,  130], n: 0.02, dur: 0.11 },
    IY: { v: true, f: [270, 2290, 3010], b: [55, 90,  140], n: 0.02, dur: 0.14 },
    OW: { v: true, f: [450,  800, 2400], b: [65, 85,  130], n: 0.02, dur: 0.14, glide: 'UW' },
    UH: { v: true, f: [440, 1020, 2240], b: [65, 90,  130], n: 0.02, dur: 0.12 },
    UW: { v: true, f: [300,  870, 2240], b: [55, 80,  125], n: 0.02, dur: 0.14 },
    AY: { v: true, f: [730, 1150, 2440], b: [80, 100, 130], n: 0.02, dur: 0.16, glide: 'IY' },
    AW: { v: true, f: [720, 1150, 2440], b: [80, 100, 130], n: 0.02, dur: 0.16, glide: 'UW' },
    OY: { v: true, f: [540,  860, 2400], b: [70, 90,  130], n: 0.02, dur: 0.16, glide: 'IY' },
    // Voiced sonorants / nasals
    M:  { v: true, c: true, f: [280, 1100, 2200], b: [70, 140, 180], n: 0.01, gain: 0.55, dur: 0.065 },
    N:  { v: true, c: true, f: [280, 1550, 2400], b: [70, 140, 180], n: 0.01, gain: 0.58, dur: 0.06 },
    NG: { v: true, c: true, f: [270, 1900, 2500], b: [75, 160, 200], n: 0.01, gain: 0.52, dur: 0.065 },
    L:  { v: true, c: true, f: [360, 1150, 2550], b: [70, 110, 150], n: 0.01, gain: 0.72, dur: 0.055 },
    R:  { v: true, c: true, f: [420, 1300, 1650], b: [75, 110, 130], n: 0.02, gain: 0.72, dur: 0.055 },
    W:  { v: true, c: true, f: [300,  720, 2200], b: [65, 90,  140], n: 0.02, gain: 0.70, dur: 0.06 },
    Y:  { v: true, c: true, f: [280, 2250, 2950], b: [60, 95,  140], n: 0.02, gain: 0.75, dur: 0.055 },
    V:  { v: true, c: true, f: [320, 1200, 2300], b: [90, 140, 180], n: 0.16, nf: 3200, nq: 1.5, gain: 0.55, dur: 0.055 },
    Z:  { v: true, c: true, f: [300, 1600, 2500], b: [90, 140, 180], n: 0.24, nf: 5600, nq: 2.5, gain: 0.55, dur: 0.06 },
    DH: { v: true, c: true, f: [330, 1450, 2450], b: [90, 140, 180], n: 0.14, nf: 3800, nq: 1.6, gain: 0.55, dur: 0.05 },
    B:  { v: true, c: true, f: [260,  900, 2100], b: [90, 160, 200], n: 0.08, nf: 1200, nq: 1.2, gain: 0.40, dur: 0.042 },
    D:  { v: true, c: true, f: [260, 1650, 2500], b: [90, 160, 200], n: 0.10, nf: 2800, nq: 1.5, gain: 0.42, dur: 0.042 },
    G:  { v: true, c: true, f: [260, 1950, 2400], b: [90, 160, 200], n: 0.10, nf: 2000, nq: 1.5, gain: 0.42, dur: 0.045 },
    JH: { v: true, c: true, f: [300, 1800, 2500], b: [90, 150, 190], n: 0.26, nf: 3200, nq: 2.2, gain: 0.50, dur: 0.06 },
    // Unvoiced fricatives & plosives (never stretched!)
    S:  { v: false, c: true, n: 0.34, nf: 6200, nq: 2.8, dur: 0.070 },
    SH: { v: false, c: true, n: 0.32, nf: 3000, nq: 2.0, dur: 0.075 },
    F:  { v: false, c: true, n: 0.22, nf: 4200, nq: 1.3, dur: 0.065 },
    TH: { v: false, c: true, n: 0.20, nf: 4800, nq: 1.4, dur: 0.060 },
    H:  { v: false, c: true, n: 0.22, nf: 1800, nq: 1.0, dur: 0.055 },
    P:  { v: false, c: true, n: 0.24, nf: 1400, nq: 1.2, dur: 0.040, stop: true },
    T:  { v: false, c: true, n: 0.28, nf: 4200, nq: 1.8, dur: 0.042, stop: true },
    K:  { v: false, c: true, n: 0.26, nf: 2200, nq: 1.6, dur: 0.045, stop: true },
    CH: { v: false, c: true, n: 0.34, nf: 3600, nq: 2.2, dur: 0.065, stop: true },
  };

  // Common lyrics/words dictionary for accurate singing pronunciation
  const LEXICON = {
    a: ['AH'], i: ['AY'], oh: ['OW'], ooh: ['UW'], ah: ['AA'], la: ['L', 'AA'],
    na: ['N', 'AA'], da: ['D', 'AA'], do: ['D', 'UW'], re: ['R', 'EY'], mi: ['M', 'IY'],
    fa: ['F', 'AA'], so: ['S', 'OW'], ti: ['T', 'IY'], sa: ['S', 'AA'], ga: ['G', 'AA'],
    ma: ['M', 'AA'], pa: ['P', 'AA'], dha: ['DH', 'AA'], ni: ['N', 'IY'],
    the: ['DH', 'AH'], to: ['T', 'UW'], you: ['Y', 'UW'], me: ['M', 'IY'],
    we: ['W', 'IY'], be: ['B', 'IY'], he: ['H', 'IY'], she: ['SH', 'IY'],
    my: ['M', 'AY'], by: ['B', 'AY'], sky: ['S', 'K', 'AY'], fly: ['F', 'L', 'AY'],
    high: ['H', 'AY'], night: ['N', 'AY', 'T'], light: ['L', 'AY', 'T'], bright: ['B', 'R', 'AY', 'T'],
    love: ['L', 'AH', 'V'], heart: ['H', 'AA', 'R', 'T'], star: ['S', 'T', 'AA', 'R'],
    moon: ['M', 'UW', 'N'], sun: ['S', 'AH', 'N'], day: ['D', 'EY'], way: ['W', 'EY'],
    say: ['S', 'EY'], stay: ['S', 'T', 'EY'], away: ['AH', 'W', 'EY'],
    hey: ['H', 'EY'], yeah: ['Y', 'AE'], yes: ['Y', 'EH', 'S'], no: ['N', 'OW'],
    now: ['N', 'AW'], how: ['H', 'AW'], down: ['D', 'AW', 'N'], sound: ['S', 'AW', 'N', 'D'],
    song: ['S', 'AO', 'NG'], sing: ['S', 'IH', 'NG'], ring: ['R', 'IH', 'NG'],
    dream: ['D', 'R', 'IY', 'M'], time: ['T', 'AY', 'M'], mind: ['M', 'AY', 'N', 'D'],
    world: ['W', 'ER', 'L', 'D'], fire: ['F', 'AY', 'ER'], rain: ['R', 'EY', 'N'],
    home: ['H', 'OW', 'M'], alone: ['AH', 'L', 'OW', 'N'], feel: ['F', 'IY', 'L'],
    free: ['F', 'R', 'IY'], see: ['S', 'IY'], all: ['AO', 'L'], fall: ['F', 'AO', 'L'],
    one: ['W', 'AH', 'N'], two: ['T', 'UW'], three: ['TH', 'R', 'IY'], four: ['F', 'AO', 'R'],
    hello: ['H', 'EH', 'L', 'OW'], come: ['K', 'AH', 'M'], go: ['G', 'OW'],
  };

  /** Convert a lyric syllable or short phrase to an array of phoneme codes. */
  function textToPhonemes(rawText) {
    const clean = String(rawText || '').toLowerCase().replace(/[^a-z'\s-]/g, ' ').trim();
    if (!clean) return ['AA'];
    const words = clean.split(/[\s-]+/).filter(Boolean);
    const out = [];
    for (const w of words) {
      const bare = w.replace(/'/g, '');
      if (!bare) continue;
      if (LEXICON[bare]) {
        out.push(...LEXICON[bare]);
        continue;
      }
      const silentE = bare.length >= 3 && bare.endsWith('e') && !/[aeiouy]e$/.test(bare);
      const s = silentE ? bare.slice(0, -1) : bare;
      let i = 0;
      while (i < s.length) {
        const rest = s.slice(i);
        // 3-letter patterns
        if (rest.startsWith('igh')) { out.push('AY'); i += 3; continue; }
        if (rest.startsWith('tch')) { out.push('CH'); i += 3; continue; }
        if (rest.startsWith('tion')) { out.push('SH', 'AH', 'N'); i += 4; continue; }
        // 2-letter vowel digraphs
        if (rest.startsWith('ee') || rest.startsWith('ea') || rest.startsWith('ie')) { out.push('IY'); i += 2; continue; }
        if (rest.startsWith('oo')) { out.push('UW'); i += 2; continue; }
        if (rest.startsWith('ai') || rest.startsWith('ay') || rest.startsWith('ey')) { out.push('EY'); i += 2; continue; }
        if (rest.startsWith('oa') || rest.startsWith('oe')) { out.push('OW'); i += 2; continue; }
        if (rest.startsWith('ou') || rest.startsWith('ow')) { out.push('AW'); i += 2; continue; }
        if (rest.startsWith('oi') || rest.startsWith('oy')) { out.push('OY'); i += 2; continue; }
        if (rest.startsWith('au') || rest.startsWith('aw')) { out.push('AO'); i += 2; continue; }
        if (rest.startsWith('er') || rest.startsWith('ir') || rest.startsWith('ur')) { out.push('ER'); i += 2; continue; }
        if (rest.startsWith('ar')) { out.push('AA', 'R'); i += 2; continue; }
        if (rest.startsWith('or')) { out.push('AO', 'R'); i += 2; continue; }
        // 2-letter consonant digraphs
        if (rest.startsWith('sh')) { out.push('SH'); i += 2; continue; }
        if (rest.startsWith('ch')) { out.push('CH'); i += 2; continue; }
        if (rest.startsWith('th')) { out.push(i === 0 && bare.length <= 4 ? 'DH' : 'TH'); i += 2; continue; }
        if (rest.startsWith('ph')) { out.push('F'); i += 2; continue; }
        if (rest.startsWith('ng')) { out.push('NG'); i += 2; continue; }
        if (rest.startsWith('wh')) { out.push('W'); i += 2; continue; }
        if (rest.startsWith('qu')) { out.push('K', 'W'); i += 2; continue; }
        if (rest.startsWith('ck')) { out.push('K'); i += 2; continue; }
        if (rest.startsWith('dh')) { out.push('DH'); i += 2; continue; }
        // Single letters
        const ch = s[i];
        if (i + 1 < s.length && s[i + 1] === ch && !'aeiou'.includes(ch)) { i++; continue; }
        switch (ch) {
          case 'a': out.push(silentE ? 'EY' : 'AA'); break;
          case 'e': out.push(silentE ? 'IY' : 'EH'); break;
          case 'i': out.push(silentE ? 'AY' : 'IH'); break;
          case 'o': out.push(silentE ? 'OW' : 'AO'); break;
          case 'u': out.push(silentE ? 'UW' : 'AH'); break;
          case 'y': out.push(i === 0 ? 'Y' : (i === s.length - 1 ? 'IY' : 'IH')); break;
          case 'b': out.push('B'); break;
          case 'c': out.push('eiy'.includes(s[i + 1] || '') ? 'S' : 'K'); break;
          case 'd': out.push('D'); break;
          case 'f': out.push('F'); break;
          case 'g': out.push('eiy'.includes(s[i + 1] || '') ? 'JH' : 'G'); break;
          case 'h': out.push('H'); break;
          case 'j': out.push('JH'); break;
          case 'k': out.push('K'); break;
          case 'l': out.push('L'); break;
          case 'm': out.push('M'); break;
          case 'n': out.push('N'); break;
          case 'p': out.push('P'); break;
          case 'q': out.push('K'); break;
          case 'r': out.push('R'); break;
          case 's': out.push('S'); break;
          case 't': out.push('T'); break;
          case 'v': out.push('V'); break;
          case 'w': out.push('W'); break;
          case 'x': out.push('K', 'S'); break;
          case 'z': out.push('Z'); break;
          default: break;
        }
        i++;
      }
    }
    // Expand diphthongs slightly into main vowel + glide target
    const expanded = [];
    for (const code of out) {
      expanded.push(code);
      if (PHONEMES[code]?.glide) expanded.push(PHONEMES[code].glide);
    }
    return expanded.length ? expanded : ['AA'];
  }

  function midiToHz(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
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

  /** Allocate sample durations for each phoneme so consonants stay crisp and
   * the main vowel nucleus sustains to fill `totalSec` (in sing mode). */
  function planSegments(codes, totalSec, isSpeak) {
    const specs = codes.map((code) => ({ code, p: PHONEMES[code] || PHONEMES.AA }));
    let vowelIdxs = [];
    specs.forEach((s, i) => { if (s.p.v && !s.p.c) vowelIdxs.push(i); });
    if (!vowelIdxs.length) {
      // Pure consonant syllable (e.g. "hmm"): sustain the voiced consonant or fallback to AH
      const voicedIdx = specs.findIndex((s) => s.p.v);
      if (voicedIdx >= 0) vowelIdxs = [voicedIdx];
      else { specs.push({ code: 'AH', p: PHONEMES.AH }); vowelIdxs = [specs.length - 1]; }
    }

    if (isSpeak) {
      const segs = specs.map((s) => ({ ...s, dur: s.p.dur * (s.p.c ? 1.0 : 1.15) }));
      return segs;
    }

    // Sing mode: consonants take natural duration (capped so short notes still have vowel),
    // and vowels absorb the remaining note length.
    const consonantBudget = Math.min(totalSec * 0.42, specs.reduce((a, s) => a + (s.p.c ? s.p.dur : 0), 0));
    const rawCons = specs.reduce((a, s) => a + (s.p.c ? s.p.dur : 0), 0);
    const cScale = rawCons > 0 ? Math.min(1, consonantBudget / rawCons) : 1;
    const remain = Math.max(0.03, totalSec - rawCons * cScale);
    const rawVow = vowelIdxs.reduce((a, i) => a + specs[i].p.dur, 0) || 1;
    return specs.map((s) => ({
      ...s,
      dur: s.p.c ? s.p.dur * cScale : remain * (s.p.dur / rawVow),
    }));
  }

  /** Second-order resonator (bandpass) step. */
  class Resonator {
    constructor() { this.y1 = 0; this.y2 = 0; }
    step(x, freq, bw, fs) {
      const f = Math.min(Math.max(freq, 80), fs * 0.44);
      const b = Math.min(Math.max(bw, 30), f * 0.9);
      const r = Math.exp(-Math.PI * b / fs);
      const a1 = -2 * r * Math.cos(2 * Math.PI * f / fs);
      const a2 = r * r;
      const g = (1 - r) * Math.sqrt(1 - 2 * r * Math.cos(4 * Math.PI * f / fs) + r * r) * 0.5;
      const y = g * x - a1 * this.y1 - a2 * this.y2;
      this.y2 = this.y1;
      this.y1 = y;
      return y;
    }
  }

  /** Rosenberg-style glottal pulse (rich vocal harmonics, smooth spectral rolloff). */
  function glottalPulse(phase) {
    const oq = 0.62; // open quotient
    if (phase < oq * 0.72) {
      const t = phase / (oq * 0.72);
      return 0.5 * (1 - Math.cos(Math.PI * t)) - 0.35;
    }
    if (phase < oq) {
      const t = (phase - oq * 0.72) / (oq * 0.28);
      return Math.cos(Math.PI * 0.5 * t) - 0.35;
    }
    return -0.35;
  }

  /** Synthesize one note (sing or speak) to a mono Float32Array at SAMPLE_RATE. */
  function synthesizeSyllable(lyric, midi, durationSec, opts) {
    const voice = getVoice(opts.voice);
    const expr = Math.min(Math.max(opts.expression ?? 1, 0), 1);
    const isSpeak = opts.mode === 'speak';
    const rng = makeRng(opts.seed ?? 0x12345);
    const codes = textToPhonemes(lyric);
    const segs = planSegments(codes, Math.max(durationSec, 0.06), isSpeak);
    const totalDur = segs.reduce((a, s) => a + s.dur, 0);
    const nSamples = Math.max(Math.round(totalDur * SAMPLE_RATE), 240);
    const out = new Float32Array(nSamples);

    // Precompute segment boundaries in samples
    const bounds = [];
    let cursor = 0;
    for (const s of segs) {
      const len = Math.max(1, Math.round(s.dur * SAMPLE_RATE));
      bounds.push({ start: cursor, end: cursor + len, p: s.p });
      cursor += len;
    }
    if (bounds.length) bounds[bounds.length - 1].end = nSamples;

    const targetHz = isSpeak ? voice.speakHz : midiToHz(midi);
    const vibCents = NATURAL_VIBRATO_CENTS * expr;
    const portSec = NATURAL_PORTAMENTO_SEC * expr;
    const driftCents = DRIFT_CENTS * expr;
    const vibPhase0 = rng() * Math.PI * 2;
    const driftF1 = 0.6 + rng() * 0.7;
    const driftF2 = 1.1 + rng() * 0.9;
    const driftP1 = rng() * Math.PI * 2;
    const driftP2 = rng() * Math.PI * 2;

    const r1 = new Resonator(), r2 = new Resonator(), r3 = new Resonator(), rn = new Resonator();
    let phase = 0, segIdx = 0;
    let curF1 = 600 * voice.formantScale, curF2 = 1200 * voice.formantScale, curF3 = 2450 * voice.formantScale;
    let curB1 = 80, curB2 = 100, curB3 = 140;
    let prevGlottal = 0;
    const smooth = 1 - Math.exp(-1 / (0.014 * SAMPLE_RATE)); // 14ms coarticulation smoothing

    for (let i = 0; i < nSamples; i++) {
      while (segIdx + 1 < bounds.length && i >= bounds[segIdx].end) segIdx++;
      const seg = bounds[segIdx];
      const p = seg.p;
      const t = i / SAMPLE_RATE;

      // Pitch contour
      let hz = targetHz;
      if (isSpeak) {
        // Natural spoken intonation: slight rise on onset, gentle declination
        const u = i / nSamples;
        const contour = (Math.sin(u * Math.PI * 1.15) * 0.14 - u * 0.16) * expr;
        hz = targetHz * (1 + contour);
      } else {
        let cents = 0;
        if (vibCents > 0 && t > VIBRATO_DELAY_SEC) {
          const ramp = Math.min((t - VIBRATO_DELAY_SEC) / VIBRATO_RAMP_SEC, 1);
          cents += vibCents * ramp * Math.sin(2 * Math.PI * voice.vibratoHz * t + vibPhase0);
        }
        if (driftCents > 0) {
          cents += driftCents * 0.5 * (Math.sin(2 * Math.PI * driftF1 * t + driftP1) + Math.sin(2 * Math.PI * driftF2 * t + driftP2));
        }
        hz = targetHz * Math.pow(2, cents / 1200);
        if (portSec > 0 && t < portSec) {
          const w = 0.5 - 0.5 * Math.cos((Math.PI * t) / portSec);
          const startRatio = Math.pow(2, -2 / 12);
          hz *= startRatio + (1 - startRatio) * w;
        }
      }

      // Advance glottal oscillator
      phase += hz / SAMPLE_RATE;
      if (phase >= 1) phase -= Math.floor(phase);
      const gRaw = glottalPulse(phase);
      // Lip radiation derivative boosts upper harmonics naturally
      const gDeriv = (gRaw - prevGlottal) * 2.2 + gRaw * 0.25;
      prevGlottal = gRaw;

      const white = rng() * 2 - 1;
      let sample = 0;

      if (p.v) {
        const tf1 = (p.f ? p.f[0] : 550) * voice.formantScale;
        const tf2 = (p.f ? p.f[1] : 1300) * voice.formantScale;
        const tf3 = (p.f ? p.f[2] : 2450) * voice.formantScale;
        const tb1 = p.b ? p.b[0] : 80;
        const tb2 = p.b ? p.b[1] : 100;
        const tb3 = p.b ? p.b[2] : 140;
        curF1 += (tf1 - curF1) * smooth;
        curF2 += (tf2 - curF2) * smooth;
        curF3 += (tf3 - curF3) * smooth;
        curB1 += (tb1 - curB1) * smooth;
        curB2 += (tb2 - curB2) * smooth;
        curB3 += (tb3 - curB3) * smooth;

        const src = gDeriv + white * voice.breath * 0.45;
        const f1 = r1.step(src, curF1, curB1, SAMPLE_RATE);
        const f2 = r2.step(src, curF2, curB2, SAMPLE_RATE);
        const f3 = r3.step(src, curF3, curB3, SAMPLE_RATE);
        sample = (f1 * 1.0 + f2 * 0.62 * voice.brightness + f3 * 0.28 * voice.brightness) * (p.gain ?? 1.0);
      }

      if (p.n && p.n > 0.03) {
        const localU = (i - seg.start) / Math.max(1, seg.end - seg.start);
        // Stop consonants burst briefly in the second half of their short window
        const env = p.stop ? (localU < 0.45 ? 0 : Math.sin(((localU - 0.45) / 0.55) * Math.PI)) : Math.sin(localU * Math.PI);
        const nf = (p.nf || 3500) * Math.min(1.15, Math.max(0.85, voice.formantScale));
        const nbw = nf / (p.nq || 1.8);
        sample += rn.step(white, nf, nbw, SAMPLE_RATE) * p.n * env * 1.35;
      }

      out[i] = sample;
    }

    // Soft edge fades (12ms in, 18ms out)
    const fadeIn = Math.min(Math.round(0.012 * SAMPLE_RATE), Math.floor(nSamples / 3));
    const fadeOut = Math.min(Math.round(0.018 * SAMPLE_RATE), Math.floor(nSamples / 2));
    for (let i = 0; i < fadeIn; i++) out[i] *= i / fadeIn;
    for (let i = 0; i < fadeOut; i++) out[nSamples - 1 - i] *= i / fadeOut;

    // Peak normalize to 0.88
    let peak = 0;
    for (let i = 0; i < nSamples; i++) { const a = Math.abs(out[i]); if (a > peak) peak = a; }
    if (peak > 1e-5) {
      const k = 0.88 / peak;
      for (let i = 0; i < nSamples; i++) out[i] *= k;
    }
    return out;
  }

  /** Encode mono Float32Array to 16-bit PCM WAV ArrayBuffer. */
  function floatToWavArrayBuffer(samples, fs = SAMPLE_RATE) {
    const frames = samples.length;
    const dataSize = frames * 2;
    const buf = new ArrayBuffer(44 + dataSize);
    const v = new DataView(buf);
    const ws = (off, str) => { for (let i = 0; i < str.length; i++) v.setUint8(off + i, str.charCodeAt(i)); };
    ws(0, 'RIFF');
    v.setUint32(4, 36 + dataSize, true);
    ws(8, 'WAVE');
    ws(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, fs, true);
    v.setUint32(28, fs * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    ws(36, 'data');
    v.setUint32(40, dataSize, true);
    let off = 44;
    for (let i = 0; i < frames; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      off += 2;
    }
    return buf;
  }

  /** Render all lyric notes on a vocal track into one WAV ArrayBuffer. */
  function renderVocalTrack(track, trackNotes, bpm) {
    const lyricNotes = trackNotes
      .filter((n) => (n.lyric || '').trim().length > 0)
      .slice()
      .sort((a, b) => a.start - b.start || a.midi - b.midi);
    if (!lyricNotes.length) {
      throw new Error('Add lyrics to at least one note on this vocal track before rendering.');
    }
    const beatSec = 60 / Math.max(bpm, 1);
    const pieces = [];
    let endSample = 0;
    lyricNotes.forEach((n, idx) => {
      const startSample = Math.max(0, Math.round(n.start * beatSec * SAMPLE_RATE));
      const durSec = Math.max(n.duration * beatSec, 0.06);
      const pcm = synthesizeSyllable(n.lyric, n.midi, durSec, {
        voice: track.voice,
        expression: track.expression ?? 1,
        mode: track.mode ?? 'sing',
        seed: 0x9e3779b9 ^ (idx * 2654435761) ^ (n.midi << 8),
      });
      const vel = Math.min(Math.max(n.velocity ?? 0.85, 0.05), 1);
      pieces.push({ startSample, pcm, vel });
      endSample = Math.max(endSample, startSample + pcm.length);
    });

    const tailSamples = Math.round(0.25 * SAMPLE_RATE);
    const mix = new Float32Array(endSample + tailSamples);
    for (const { startSample, pcm, vel } of pieces) {
      for (let i = 0; i < pcm.length; i++) {
        mix[startSample + i] += pcm[i] * vel;
      }
    }
    // Soft-clip / normalize mix if overlapping harmonies exceed 0.95
    let peak = 0;
    for (let i = 0; i < mix.length; i++) { const a = Math.abs(mix[i]); if (a > peak) peak = a; }
    if (peak > 0.95) {
      const k = 0.92 / peak;
      for (let i = 0; i < mix.length; i++) mix[i] *= k;
    }

    return {
      wav: floatToWavArrayBuffer(mix, SAMPLE_RATE),
      durationSec: mix.length / SAMPLE_RATE,
      lyricCount: lyricNotes.length,
    };
  }

  root.MusicVocals = {
    SAMPLE_RATE,
    VOICES,
    getVoice,
    textToPhonemes,
    synthesizeSyllable,
    renderVocalTrack,
  };
})(globalThis);
