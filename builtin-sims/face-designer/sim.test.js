import test from 'node:test';
import assert from 'node:assert/strict';
import './design.js';
import './sim.js';
const stand = () => ({ set() {}, speak: (t) => t.length * 70, orbit() {}, pan() {}, view() {}, custom: null });
const make = () => createSim({ stage: stand() });

test('session: change, undo, redo, and joined slider moves are one step', () => {
  const s = make();
  assert.ok(s.act({ type: 'set', param: 'hat', value: 'Top Hat' }).ok); assert.equal(s.state.params.hat, 'top_hat');
  for (const v of [0.6, 0.7, 0.8]) s.act({ type: 'set', param: 'eye_size', value: v, join: 'a' }, 'human');
  s.act({ type: 'undo' }); assert.equal(s.state.params.eye_size, 0.5); assert.equal(s.state.params.hat, 'top_hat');
  s.act({ type: 'redo' }); assert.equal(s.state.params.eye_size, 0.8);
  assert.match(s.act({ type: 'set', param: 'hats', value: 1 }).error, /did you mean hat/);
  assert.match(s.act({ type: 'set', param: 'eye_size', value: 'x' }).error, /number/);
});
test('session: the same seed gives the same start; match gives rewards', () => {
  const a = make(), b = make(); a.reset(9, 'free'); b.reset(9, 'free'); assert.deepEqual(a.state.params, b.state.params);
  a.reset(4, 'match'); let total = 0; for (const [k, v] of Object.entries(a.state.target)) total += a.act({ type: 'set', param: k, value: v }).reward;
  assert.ok(total > 0.1); assert.equal(a.act({ type: 'submit' }).reward, 1);
  assert.equal(a.act({ type: 'set', param: 'hat', value: 'cap' }).ok, false); assert.equal(a.act({ type: 'set', param: 'expression', value: 'smile' }).ok, true);
});
test('session: cards come back, and faces from the earlier version open', () => {
  const s = make(); s.act({ type: 'set', param: 'hair_style', value: 'afro' }); s.act({ type: 'save_version', name: 'one' }); s.act({ type: 'set_identity', name: 'Quill' });
  const t = make(), r = t.act({ type: 'import', card: JSON.stringify(s.card()) }); assert.ok(r.ok); assert.equal(t.state.params.hair_style, 'afro'); assert.equal(t.state.identity.name, 'Quill'); assert.equal(t.state.versions[0].name, 'one');
  const o = t.act({ type: 'import', card: { format: 'phygineer-face3d@2', name: 'Old', params: { sex: 0.8, hair_style: 'curly', skin_texture: 0.4, glasses: 'aviator' } } }); assert.ok(o.ok); assert.match(o.warnings[0], /earlier/); assert.equal(t.state.params.glasses, 'aviator');
  assert.equal(t.act({ type: 'import', card: '{bad' }).ok, false);
});
test('commands typed as text', () => {
  const s = make(); assert.ok(s.act('hat beanie').ok); assert.equal(s.state.params.hat, 'beanie'); assert.ok(s.act('randomize shape').ok); assert.ok(s.act('speak hi there').duration_ms > 0); assert.equal(s.act('dance').ok, false); assert.ok(s.act([{ type: 'undo' }, { type: 'recenter' }]).ok); assert.ok(s.describe().parameters.length > 40);
});
