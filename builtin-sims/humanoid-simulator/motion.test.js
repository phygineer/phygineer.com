import { test } from 'node:test';
import assert from 'node:assert/strict';
import './robot.js';
import './motion.js';

const { Robot: R, Motion: M } = globalThis;
const sole = (b, s) => R.sole(b.model, b.X, s).p, drive = (b, input, n) => { Object.assign(b.input, input); for (let i = 0; i < n; i++) b.step(1 / 60); return b; };

test('the split-out physics still walks, jumps and flips', () => {
  const e = new R.Env({ seed: 1, task: 'self_design' }); assert.equal(e.act('walk 1').ok, true); assert.ok(Math.abs(e.world.base.p[0] - 1) < 0.1);
  e.act('stunt'); const f = e.act('backflip'); assert.equal(f.ok, true); assert.equal(f.jump.landed_on_feet, true); assert.ok(Math.abs(f.jump.rotation_deg) > 300);
});
test('gestures run together, and the newer one wins a joint', () => {
  const b = new M.LiveBody(R.defaults()), i = b.model.jIndex; b.play('wave'); b.play('nod'); drive(b, {}, 25); assert.ok(b.q[i.r_shoulder_pitch] > 1.4); assert.ok(Math.abs(b.q[i.neck_pitch]) > 0.05); assert.ok(b.q[i.l_shoulder_pitch] < 0.2);
  b.play('arms_up'); drive(b, {}, 60); assert.ok(b.q[i.r_shoulder_pitch] > 2.9); b.play('t_pose'); drive(b, {}, 60); assert.ok(b.q[i.r_shoulder_roll] > 1.5 && b.q[i.r_shoulder_pitch] < 0.1); assert.equal(b.running('arms_up'), false); b.stop(); drive(b, {}, 40); assert.ok(b.q[i.r_shoulder_roll] < 0.2);
});
test('walking plants its feet, keeps the weight over them and reaches the asked speed', () => {
  const b = drive(new M.LiveBody(R.defaults()), { x: 1 }, 180); assert.ok(Math.hypot(...b.vel) > 1); let slide = 0, miss = 0, was = {};
  for (let k = 0; k < 120; k++) { b.step(1 / 60); for (const s of ['l', 'r']) { const f = b.feet[s], p = sole(b, s), on = f.up === 0; if (on && was[s]) slide = Math.max(slide, Math.hypot(f.x - was[s].x, f.y - was[s].y)); miss = Math.max(miss, Math.hypot(p[0] - f.x, p[1] - f.y)); was[s] = on ? { x: f.x, y: f.y } : null; } }
  assert.ok(slide < 1e-6, `slide ${slide}`); assert.ok(miss < 0.09, `miss ${miss}`); drive(b, { x: 0 }, 120); assert.ok(Math.hypot(...b.vel) < 0.02); assert.ok(b.frame().poly.length >= 4);
});
test('it can run, turn, wave and jump at the same time, and flip and land upright', () => {
  const b = drive(new M.LiveBody(R.defaults()), { x: 1, run: true, turn: 1 }, 90), y = b.yaw; b.play('wave'); b.play('jump'); drive(b, {}, 24); assert.ok(b.lift > 0.05); assert.ok(b.yaw > y + 0.3); assert.ok(b.q[b.model.jIndex.r_shoulder_pitch] > 1); drive(b, { x: 0, turn: 0, run: false }, 150); assert.equal(b.lift, 0);
  b.play('backflip'); let over = false; for (let k = 0; k < 90; k++) { b.step(1 / 60); over ||= b.base.R[8] < -0.8; } assert.ok(over); assert.ok(b.base.R[8] > 0.95); assert.equal(b.fall, null);
});
test('a small push is caught with a step, a big one knocks it over and it gets up', () => {
  const b = new M.LiveBody(R.defaults()), m = b.model.mass; drive(b, {}, 10); b.push(0, m * 0.5); drive(b, {}, 90); assert.equal(b.fall, null); assert.ok(Math.abs(b.pos[1]) > 0.02); b.push(m * 2, 0); assert.ok(b.fall); drive(b, {}, 60); assert.ok(b.base.R[8] < 0.3); drive(b, {}, 200); assert.equal(b.fall, null); assert.ok(b.base.R[8] > 0.95);
});
test('without help the design sets the limits', () => {
  const a = new M.LiveBody(R.defaults(), { help: false }); assert.equal(a.play('backflip'), null); assert.match(a.events.at(-1).note, /legs/); assert.ok(a.max.walk < 1);
});
test('agents can walk, turn and wave at once, with the full physics', () => {
  const e = new R.Env({ seed: 1, task: 'self_design' }), r = e.act({ type: 'parallel', tracks: [{ type: 'walk', distance: 1.2 }, { type: 'turn', degrees: 40 }, { type: 'wave', at: 0.5, repeat: 2 }, { type: 'look', yaw: 30, seconds: 3 }] });
  assert.equal(r.ok, true, r.error); assert.equal(r.legs.length, 1); const w = e.world, yaw = Math.atan2(w.base.R[3], w.base.R[0]) * 57.3; assert.ok(Math.abs(yaw - 40) < 4, `${yaw}`); const j = w.model.jIndex; assert.ok(w.frames.some((f) => f.q[j.r_shoulder_pitch] > 1.5 && Math.hypot(f.base.p[0], f.base.p[1]) > 0.2)); assert.equal(w.fall, null); assert.ok(Math.abs(w.q[j.r_shoulder_pitch]) < 0.4); assert.equal(e.act('undo').ok, true); assert.ok(Math.abs(e.world.base.p[0]) < 0.01);
  assert.match(e.act({ type: 'parallel', tracks: [{ type: 'pose', joints: { l_knee: 30 } }] }).error, /leg joint/);
});
test('agents can jump while turning', () => {
  const e = new R.Env({ seed: 1, task: 'self_design' }); e.act('stunt'); const r = e.act({ type: 'parallel', tracks: [{ type: 'jump', height_m: 0.25 }, { type: 'turn', degrees: 60 }, { type: 'arms_up', seconds: 1 }] }), w = e.world, yaw = Math.atan2(w.base.R[3], w.base.R[0]) * 57.3;
  assert.equal(r.ok, true, r.error); assert.equal(r.legs[0].jump.landed_on_feet, true); assert.ok(r.legs[0].jump.turned_in_air_deg > 10); assert.ok(Math.abs(yaw - 60) < 6, `turned ${yaw}`);
});
test('play mode starts where the physics stopped and hands back', () => {
  const e = new R.Env({ seed: 1, task: 'self_design' }); e.act('walk 1'); const b = M.LiveBody.from(e); assert.ok(Math.abs(b.pos[0] - e.world.base.p[0]) < 1e-9); drive(b, { x: 1 }, 120); drive(b, { x: 0 }, 60); b.into(e); assert.ok(Math.abs(e.world.base.p[0] - b.pos[0]) < 0.15); assert.equal(e.act('walk 0.5').ok, true);
});
