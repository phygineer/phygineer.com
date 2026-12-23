import test from 'node:test';
import assert from 'node:assert/strict';
import './design.js';
const { Face } = globalThis;
const valid = (p) => { for (const d of Face.P) { const v = p[d.name]; if (d.type === 'enum') assert.ok(d.options.includes(v), `${d.name}=${v}`); else assert.ok(Number.isFinite(v) && v >= d.min && v <= d.max, `${d.name}=${v}`); } };

test('settings: defaults are valid and there are few sliders', () => {
  valid(Face.defaults());
  assert.ok(Face.P.filter((p) => p.type === 'number' && p.group === 'face').length <= 12);
});
test('dice: always valid, same seed gives the same person, other groups stay', () => {
  for (let s = 0; s < 300; s++) valid(Face.randomize(Face.rng(s), Face.defaults()));
  assert.deepEqual(Face.randomize(Face.rng(7), Face.defaults()), Face.randomize(Face.rng(7), Face.defaults()));
  const base = Face.defaults(), next = Face.randomize(Face.rng(3), base, ['hair']);
  for (const d of Face.P) if (d.group !== 'hair') assert.equal(next[d.name], base[d.name]);
});
test('old faces: mapped to the nearest look and still valid', () => {
  const old = { sex: 0.9, age: 70, body_weight: 0.9, hair_style: 'long', hair_curl: 0.5, hair_gray: 0.6, hair_color: 'brown', head_square: 0.8, nose_hump: 0.5, moles: 0.8, facial_hair: 'full_beard', glasses: 'round', outfit: 'v_neck', skin_texture: 0.5, heterochromia: 'sectoral', eyeliner: 0.8 };
  const p = { ...Face.defaults(), ...Face.upgrade(old) };
  valid(p);
  assert.equal(p.head_shape, 'block'); assert.equal(p.hair_style, 'long_wavy'); assert.equal(p.hair_color, 'silver'); assert.equal(p.nose, 'long'); assert.equal(p.facial_hair, 'full_beard'); assert.equal(p.glasses, 'round');
  const now = { hair_style: 'afro', eye_size: 0.9 }; assert.deepEqual(Face.upgrade(now), now);
});
test('score and words', () => {
  const a = Face.defaults(), b = Face.randomize(Face.rng(5), a);
  assert.equal(Face.similarity(a, a), 1); assert.ok(Face.similarity(a, b) < 0.9);
  assert.match(Face.describe({ ...a, hat: 'crown', hat_color: 'mustard' }), /mustard crown/);
  for (const e of Face.byName.expression.options) for (const u of Object.keys(Face.EXPRESSIONS[e])) assert.ok(Face.UNITS.includes(u), u);
});
