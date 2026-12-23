import { test } from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import './robot.js';
import './motion.js';
import './crew.js';
import './physics.js';
import './takes.js';
import './engine.js';

const { Engine, Robot: R } = globalThis; await RAPIER.init();
const make = () => { const e = new Engine(); e.rapier = RAPIER; new globalThis.Physics(RAPIER, e.crew); return e; }, run = (e, s) => { for (let i = Math.round(s * 60); i > 0; i--) e.tick(); };

test('physics moves are shown at normal speed, then the live robot carries on from there', () => {
  const e = make(); const r = e.act({ type: 'walk', distance: 1 }); assert.equal(r.ok, true); assert.equal(e.busy, true); run(e, 2); const x = e.main.view.base.p[0]; assert.ok(x > 0.02 && x < 0.6, `${x}`); run(e, 12); assert.equal(e.busy, false); assert.ok(Math.abs(e.main.body.pos[0] - 1) < 0.1);
  e.control(e.main.id, { do: 'input', v: { x: 1 } }); run(e, 2); e.control(e.main.id, { do: 'input', v: null }); run(e, 1.5); const at = e.main.body.pos[0]; assert.ok(at > 2); e.act({ type: 'walk', distance: 0.5 }); assert.ok(Math.abs(e.env.world.base.p[0] - at - 0.5) < 0.15);
});
test('steering takes over in the middle of a physics move', () => { const e = make(); e.act({ type: 'walk', distance: 3 }); run(e, 4); const x = e.main.view.base.p[0]; e.control(e.main.id, { do: 'input', v: { x: 1 } }); e.tick(); assert.equal(e.main.view, null); assert.ok(Math.abs(e.main.body.pos[0] - x) < 0.1); });
test('a recorded take can be performed again with the same result, and changed', () => {
  const e = make(), id = e.main.id; e.crew.addThing({ kind: 'football', x: 1.2, y: 0 }); e.crew.addRobot({ name: 'Two' }); e.startTake(); e.control(id, { do: 'input', v: { x: 1 } }); run(e, 1); e.control(id, { do: 'play', move: 'disco' }); run(e, 1); e.control(id, { do: 'stop', move: 'disco' }); e.control(id, { do: 'play', move: 'bounce' }); run(e, 0.6); e.control(id, { do: 'stop', move: 'bounce' }); e.control(id, { do: 'input', v: { x: 0, turn: 1 } }); e.control(id, { do: 'play', move: 'jump' }); run(e, 1.5); const t = e.stopTake();
  assert.ok(Math.abs(t.length - 4.1) < 0.1); const again = e.perform(t.script), models = (k) => e.crew.find(k.id).body.model; for (const s of [0.5, 1.7, 2.5, 3.9]) { const a = t.show(s, models), b = again.show(s, models); assert.deepEqual(b.actors[0].frame.base.p.map((v) => +v.toFixed(3)), a.actors[0].frame.base.p.map((v) => +v.toFixed(3)), `at ${s}`); assert.deepEqual(b.things[0].p.map((v) => +v.toFixed(3)), a.things[0].p.map((v) => +v.toFixed(3))); }
  assert.ok(t.show(4, models).things[0].p[0] > 1.6, 'the ball was kicked'); const s = { ...t.script, events: t.script.events.filter((x) => x.move !== 'jump') }, no = e.perform(s); assert.ok(no.tracks.get(id).rows.at(-20)[2] < t.tracks.get(id).rows.reduce((m, r) => Math.max(m, r[2]), 0));
});
test('recording a second robot keeps the first one playing its part', () => {
  const e = make(); e.crew.addRobot({ name: 'Two' }); const [a, b] = e.crew.actors.map((x) => x.id); e.startTake(); e.control(a, { do: 'input', v: { x: 1 } }); run(e, 2); const one = e.stopTake(); const x = e.main.body.pos[0]; e.startTake({ over: one, id: b }); assert.ok(e.main.body.pos[0] < 0.1); e.control(b, { do: 'play', move: 'wave' }); run(e, 2); const two = e.stopTake(); assert.ok(Math.abs(e.main.body.pos[0] - x) < 0.03, `${e.main.body.pos[0]} ${x}`); assert.equal(two.script.events.filter((v) => v.id === b).length, 1); assert.equal(two.script.events.filter((v) => v.id === a).length, 1);
});
test('undo, saving, opening, and files from earlier versions', () => {
  const e = make(); const s = e.state(); e.mark(s); e.crew.addRobot({ name: 'Zed' }); assert.equal(e.undo(), true); assert.equal(e.crew.actors.length, 1); e.redo(); assert.equal(e.crew.actors.length, 2); e.act({ type: 'set', param: 'height_m', value: 1.9 }); const j = clone(e.project()), f = make(); f.open(j); assert.equal(f.main.params.height_m, 1.9); assert.equal(f.crew.actors[1].name, 'Zed'); const old = new R.Env({ seed: 3, task: 'self_design' }); old.act('stunt'); f.open(clone(old.exportDesign())); assert.equal(f.main.params.leg_actuator, old.params.leg_actuator); assert.throws(() => f.open({ hello: 1 }), /not a robot file/); assert.throws(() => f.open([]), /robot/);
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
});
test('the cast works outdoors', () => { const e = make(); e.crew.addRobot({ name: 'Two' }); e.env.reset(1, 'free', true, 'outdoor'); assert.ok(e.crew.ground.near); e.crew.act({ type: 'go', robot: 'Two', x: 5, y: 3 }); run(e, 5); assert.ok(Math.abs(e.crew.actors[1].body.gz - e.crew.ground.heightAt(...e.crew.actors[1].body.pos)) < 0.1); e.crew.addThing({ kind: 'football', x: 1, y: 1 }); run(e, 2); assert.ok(Math.abs(e.crew.things[0].p[2] - e.crew.ground.heightAt(...e.crew.things[0].p)) < 0.5); });
