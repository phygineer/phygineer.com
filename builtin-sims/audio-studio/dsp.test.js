import { test } from 'node:test';
import assert from 'node:assert/strict';
import './assets/dsp.js';
const D = globalThis.DSP, RATE = 48000;
const sine = (hz, secs, amp = 0.5, rate = RATE) => Float32Array.from({ length: Math.round(secs * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const noise = (secs, amp) => Float32Array.from({ length: Math.round(secs * RATE) }, () => rnd() * amp);
const add = (...l) => l[0].map((v, i) => l.reduce((a, d) => a + (d[i] || 0), 0));
const rms = (d) => Math.sqrt(d.reduce((a, v) => a + v * v, 0) / d.length);
const dB = (v) => 20 * Math.log10(v);
const tone = (d, hz) => { let x = 0, y = 0; for (let i = 0; i < d.length; i++) { x += d[i] * Math.cos((2 * Math.PI * hz * i) / RATE); y += d[i] * Math.sin((2 * Math.PI * hz * i) / RATE); } return (2 * Math.hypot(x, y)) / d.length; };
const bursts = (secs, amp = 0.4) => sine(500, secs, amp).map((v, i) => (Math.floor(i / RATE / 0.5) % 2 ? v : 0));

test('the transform and its inverse give the sound back', () => {
  const a = noise(1, 0.5).slice(0, 1024), re = Float32Array.from(a), im = new Float32Array(1024);
  D.fft(re, im); D.fft(re, im, true);
  assert.ok(a.every((v, i) => Math.abs(v - re[i]) < 1e-5));
});

test('noise reduction lowers hiss a lot and speech-like sound very little', () => {
  const voice = bursts(4), [out] = D.denoise([add(voice, noise(4, 0.02))], RATE, { amount: 0.8 });
  const gap = out.slice(1.1 * RATE, 1.4 * RATE), on = out.slice(1.6 * RATE, 1.9 * RATE);
  assert.ok(dB(rms(gap) / rms(noise(1, 0.02))) < -15, `gap ${dB(rms(gap) / rms(noise(1, 0.02)))}`);
  assert.ok(Math.abs(dB(tone(on, 500) / 0.4)) < 0.5, `voice ${dB(tone(on, 500) / 0.4)}`);
});

test('hum is recognised and removed without touching the rest', () => {
  for (const hz of [50, 60]) {
    const d = add(sine(hz, 4, 0.1), sine(hz * 3, 4, 0.05), sine(1000, 4, 0.2), noise(4, 0.002));
    assert.equal(D.humOf(d, RATE), hz);
    const out = D.dehum([d], RATE)[0].slice(2 * RATE);
    assert.ok(dB(tone(out, hz) / 0.1) < -30);
    assert.ok(Math.abs(dB(tone(out, 1000) / 0.2)) < 0.5);
  }
  assert.equal(D.humOf(add(sine(1000, 3, 0.2), noise(3, 0.01)), RATE), 0);
});

test('clicks are removed and clean sound is left alone', () => {
  const clean = add(sine(300, 2, 0.4), noise(2, 0.002)), hurt = Float32Array.from(clean), at = [20000, 45000, 70000];
  for (const i of at) { hurt[i] += 0.5; hurt[i + 1] -= 0.45; hurt[i + 2] += 0.2; }
  const out = D.declick([hurt], RATE);
  assert.equal(out.fixed, 3);
  for (const i of at) for (let j = -5; j < 8; j++) assert.ok(Math.abs(out[0][i + j] - clean[i + j]) < 0.04, String(out[0][i + j] - clean[i + j]));
  assert.equal(D.declick([clean], RATE).fixed, 0);
});

test('a decaying tail gets shorter', () => {
  const d = noise(1.5, 1).map((v, i) => { const t = i / RATE; return t < 0.2 ? v * 0.4 : v * 0.4 * Math.exp(-(t - 0.2) / 0.15); });
  const [out] = D.dereverb([d], RATE, { amount: 0.8 }), part = (x) => rms(x.slice(0.4 * RATE, 0.7 * RATE));
  assert.ok(dB(part(out) / part(d)) < -4, `tail ${dB(part(out) / part(d))}`);
  assert.ok(dB(rms(out.slice(0.02 * RATE, 0.15 * RATE)) / rms(d.slice(0.02 * RATE, 0.15 * RATE))) > -4);
});

test('loudness matches the standard: a full-scale 997 Hz sine in one channel is -3.01 LUFS', () => {
  assert.ok(Math.abs(D.loudness([sine(997, 5, 1), new Float32Array(5 * RATE)], RATE) + 3.01) < 0.1);
  assert.ok(Math.abs(D.loudness([sine(997, 5, 0.1), sine(997, 5, 0.1)], RATE) + 20) < 0.1);
  assert.equal(D.loudness([new Float32Array(RATE)], RATE), -Infinity);
});

test('peaks between samples are found', () => {
  // A quarter-rate tone sampled at 45 degrees never touches its own top.
  const d = Float32Array.from({ length: 4000 }, (_, i) => Math.sin((Math.PI / 2) * i + Math.PI / 4));
  assert.ok(Math.abs(D.truePeak([d]) - 1) < 0.03, String(D.truePeak([d])));
});

test('setting the loudness reaches the target and stays under the ceiling', () => {
  const d = add(bursts(6, 0.1), noise(6, 0.01));
  d[100000] = 0.9;
  const out = D.toLoudness([d], RATE, { target: -14 });
  assert.equal(out[0].length, d.length);
  assert.ok(Math.abs(D.loudness(out, RATE) + 14) < 0.6, String(D.loudness(out, RATE)));
  assert.ok(dB(D.truePeak(out)) <= -0.9, String(dB(D.truePeak(out))));
});

test('the limiter works the same in pieces as at once', () => {
  const d = sine(80, 1, 1.6), whole = [Float32Array.from(d)], a = D.limiter(RATE), b = D.limiter(RATE), bits = [];
  a(whole);
  for (let i = 0; i < d.length; i += 6000) { const p = [d.slice(i, i + 6000)]; b(p); bits.push(...p[0]); }
  assert.ok(whole[0].every((v) => Math.abs(v) <= 0.8914));
  assert.ok(whole[0].every((v, i) => Math.abs(v - bits[i]) < 0.02));
});

test('effects: tone controls, compressor and room behave', () => {
  const go = (fx, d) => { const ch = [Float32Array.from(d), Float32Array.from(d)]; D.chain(fx, RATE)(ch); return ch[0]; };
  assert.ok(Math.abs(dB(tone(go({ low: 6 }, sine(50, 2, 0.2)).slice(RATE), 50) / 0.2) - 6) < 0.6);
  assert.ok(Math.abs(dB(tone(go({ high: -6 }, sine(12000, 2, 0.2)).slice(RATE), 12000) / 0.2) + 6) < 0.6);
  assert.ok(dB(tone(go({ cut: 100 }, sine(25, 2, 0.2)).slice(RATE), 25) / 0.2) < -20);
  const loud = rms(go({ comp: 0.8 }, sine(400, 1, 0.8)).slice(RATE / 2)), soft = rms(go({ comp: 0.8 }, sine(400, 1, 0.02)).slice(RATE / 2));
  assert.ok(dB(loud / soft) < 24, 'the 32 dB between them shrinks');
  const hit = new Float32Array(3 * RATE); hit[0] = 1;
  const room = go({ reverb: 0.5, room: 0.5 }, hit), early = rms(room.slice(0.05 * RATE, 0.3 * RATE)), late = rms(room.slice(2.5 * RATE));
  assert.ok(early > 1e-4 && late < early / 10, `${early} ${late}`);
  const rep = go({ echo: 0.5, echoTime: 0.25 }, hit);
  assert.ok(Math.abs(rep[RATE / 4] - 0.5) < 1e-6);
});

test('silences are found with room left around speech', () => {
  const d = new Float32Array(5 * RATE); d.set(sine(300, 1, 0.3), RATE); d.set(sine(300, 1, 0.3), 3 * RATE);
  const found = D.silences([d], RATE, { least: 0.6, pad: 0.1 }).map((r) => r.map((v) => +v.toFixed(1)));
  assert.deepEqual(found, [[0, 0.9], [2.1, 2.9], [4.1, 5]]);
});

test('enhance voice gives a clean, even result at podcast level', () => {
  const out = D.enhance([add(bursts(5, 0.08), noise(5, 0.006), sine(40, 5, 0.05))], RATE);
  assert.ok(Math.abs(D.loudness([out[0], out[0]], RATE) + 16) < 1);
  assert.ok(dB(rms(out[0].slice(1.1 * RATE, 1.4 * RATE)) / rms(out[0].slice(1.6 * RATE, 1.9 * RATE))) < -30);
});
