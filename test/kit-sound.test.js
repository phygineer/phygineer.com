import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../public/kit/sound.js';
const S = globalThis.Sound;
const sine = (hz, secs, rate, amp = 0.5) => Float32Array.from({ length: Math.round(secs * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));
const crossings = (d) => { let n = 0; for (let i = 1; i < d.length; i++) if (d[i - 1] < 0 && d[i] >= 0) n++; return n; };
const rms = (d) => Math.sqrt(d.reduce((a, v) => a + v * v, 0) / d.length);
const part = (d, rate, at = 0, extra = {}) => ({ at, rate, channels: [d], from: at, to: at + d.length / rate, gain: () => 1, ...extra });

test('changing the sample rate keeps the tone', () => {
  const [l] = S.mix({ from: 0, frames: 48000, rate: 48000, parts: [part(sine(1000, 1, 44100), 44100)] });
  const want = sine(1000, 1, 48000);
  let worst = 0;
  for (let i = 10; i < 47900; i++) worst = Math.max(worst, Math.abs(l[i] - want[i]));
  assert.ok(worst < 0.002, String(worst));
});

test('mixing in pieces gives the same sound as mixing at once', () => {
  const parts = [part(sine(440, 2, 44100), 44100, 0.3, { gain: (t) => Math.min(1, t) }), part(sine(200, 1, 48000), 48000, 0.9)];
  const [all] = S.mix({ from: 0, frames: 96000, rate: 48000, parts });
  const bits = [0, 1, 2, 3].map((i) => S.mix({ from: i * 0.5, frames: 24000, rate: 48000, parts })[0]);
  let worst = 0;
  bits.forEach((b, n) => b.forEach((v, i) => { worst = Math.max(worst, Math.abs(v - all[n * 24000 + i])); }));
  assert.ok(worst < 1e-3, String(worst));
});

test('fades and drawn points shape the volume', () => {
  const o = { vol: 0.5, fadeIn: 1, fadeOut: 2 };
  assert.equal(S.gainAt(o, 0, 10), 0);
  assert.equal(S.gainAt(o, 5, 10), 0.5);
  assert.ok(S.gainAt(o, 9.99, 10) < 0.01);
  assert.equal(S.gainAt({ points: [{ t: 1, v: 0 }, { t: 3, v: 1 }] }, 2, 10), 0.5);
});

test('music drops while someone speaks and comes back', () => {
  const rate = 8000, music = sine(300, 4, rate), voice = sine(150, 1, rate, 0.4);
  const parts = [part(music, rate), part(voice, rate, 1.5, { voice: true })];
  const [with0] = S.mix({ from: 0, frames: 4 * rate, rate, parts: [parts[0], { ...parts[1] }], duck: 0.8 });
  const quiet = with0.map((v, i) => { const j = i - 1.5 * rate; return v - (j >= 0 && j < voice.length ? voice[j] : 0); });
  assert.ok(rms(quiet.slice(1.8 * rate, 2.2 * rate)) < rms(music) * 0.3);
  assert.ok(rms(quiet.slice(3.2 * rate)) > rms(music) * 0.98);
});

test('changing speed changes the length but not the pitch or level', () => {
  const rate = 16000, d = sine(220, 3, rate);
  for (const speed of [0.5, 1.5, 2]) {
    const [out] = S.stretch([d], rate, speed);
    assert.ok(Math.abs(out.length - d.length / speed) <= 1);
    const mid = out.slice(rate * 0.2, rate * 1.2);
    assert.ok(Math.abs(crossings(mid) - 220) <= 4, `${speed}: ${crossings(mid)} Hz`);
    assert.ok(Math.abs(rms(mid) / rms(d) - 1) < 0.08, `${speed}: level ${rms(mid) / rms(d)}`);
  }
});
