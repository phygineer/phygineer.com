import { test } from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import './robot.js';
import './motion.js';
import './crew.js';
import './physics.js';
import './takes.js';

const { Crew, Physics, Take, Robot: R } = globalThis, near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ''} ${a} is not ${b}`), dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
await RAPIER.init();
const scene = (n = 1, o = {}) => { const c = new Crew(o); for (let i = 0; i < n; i++) c.addRobot({ name: `R${i + 1}` }); return c; }, ok = (r) => { assert.equal(r.ok, true, r.error); return r; };

test('robots walk to a spot, keep apart and answer to their names', () => {
  const c = scene(6); ok(c.act({ type: 'go', robot: 'R2', x: 3, y: 1, heading: 90 })); c.run(8); const b = c.robot('R2').body; assert.ok(dist(b.pos, [3, 1]) < 0.2, b.pos.join()); near(b.yaw, Math.PI / 2, 0.1);
  for (const a of c.actors) c.act({ type: 'go', robot: a.id, x: 0, y: 0 }); let min = 9; for (let i = 0; i < 600; i++) { c.step(); for (const a of c.actors) for (const o of c.actors) if (a !== o) min = Math.min(min, dist(a.body.pos, o.body.pos)); } assert.ok(min > 0.4, `${min}`); assert.match(c.act({ type: 'go', robot: 'Nobody', x: 1, y: 1 }).error, /no robot/);
});
test('formations, following and dancing in turn', () => {
  const c = scene(5); ok(c.act({ type: 'formation', robots: 'all', shape: 'line', spacing: 1.2, x: 2, y: 0, heading: 0 })); c.run(9); const ys = c.actors.map((a) => a.body.pos[1]).sort((a, b) => a - b); near(ys[4] - ys[0], 4.8, 0.3); for (const a of c.actors) near(a.body.pos[0], 2, 0.2);
  ok(c.act({ type: 'formation', robots: 'all', shape: 'wedge', moving: true })); ok(c.act({ type: 'go', robot: 'R1', x: 8, y: 0, heading: 0 })); c.run(12); for (const a of c.actors.slice(1)) assert.ok(a.body.pos[0] > 4, `${a.name} ${a.body.pos}`);
  c.act('stop'); ok(c.act({ type: 'dance', robots: 'all', name: 'disco', legs: 'sway', delay: 0.25, seconds: 6 })); c.run(0.6); assert.equal(c.actors.filter((a) => a.body.running('disco')).length, 3); c.run(1); assert.equal(c.actors.filter((a) => a.body.running('disco')).length, 5); c.run(9); assert.ok(c.actors.every((a) => !a.body.running('disco') && !a.body.body));
});
test('a mirror robot does the opposite side, a copy the same', () => {
  const c = scene(3); c.act({ type: 'mirror', robot: 'R2', leader: 'R1' }); c.act({ type: 'copy', robot: 'R3', leader: 'R1' }); c.act({ type: 'do', robot: 'R1', moves: ['wave', 'kick'] }); c.run(0.6); const [a, b, d] = c.actors.map((x) => x.body), i = a.model.jIndex; near(b.q[i.l_shoulder_pitch], a.q[i.r_shoulder_pitch], 1e-6); near(d.q[i.r_shoulder_pitch], a.q[i.r_shoulder_pitch], 1e-6); assert.equal(b.body.side, 'l'); assert.equal(d.body.side, 'r');
});
test('the same seed and commands give the same scene', () => {
  const go = () => { const c = scene(4, { seed: 7 }); new Physics(RAPIER, c); c.addThing({ kind: 'football', x: 1, y: 0 }); for (const [r, i] of [['wanderer', 1], ['greeter', 2], ['dancer', 3]]) c.act({ type: 'role', robot: `R${i + 1}`, role: r }); c.act({ type: 'move', robot: 'R1', forward: 1, seconds: 2 }); c.run(12); return JSON.stringify([c.toJSON(), c.events]); }; assert.equal(go(), go());
});
test('balls roll when kicked, boxes are carried and thrown, dominoes fall', () => {
  const c = scene(1); new Physics(RAPIER, c); const ball = c.addThing({ kind: 'football', x: 0.75, y: -0.1 }); c.run(0.5); near(ball.p[2], 0.11, 0.02); c.act({ type: 'move', forward: 1, seconds: 1.2 }); c.run(3); assert.ok(ball.p[0] > 1.6, `ball ${ball.p}`); c.remove(ball);
  const me = c.actors[0], at = me.body.pos, box = c.addThing({ kind: 'box', x: at[0] + 0.65, y: at[1] }); c.run(0.3); ok(c.act('use')); c.run(1.2); assert.equal(me.hold, box); near(box.p[2], 0.95, 0.35, 'held at'); c.act({ type: 'move', forward: 1, seconds: 1 }); c.run(1.5); assert.ok(dist(box.p, me.body.pos) < 0.7); ok(c.act({ type: 'throw' })); const x0 = me.body.pos[0]; c.run(2.5); assert.equal(me.hold, null); assert.ok(box.p[0] - x0 > 1.5, `threw ${box.p[0] - x0}`); near(box.p[2], 0.16, 0.25);
  const row = c.act({ type: 'add_thing', kind: 'domino', count: 8, x: 0, y: 5, spacing: 0.35 }).things; c.run(0.5); const first = c.find(row[0]), b = c.physics.bodies.get(first)[0]; b.applyImpulse({ x: 2.2, y: 0, z: 0 }, true); b.applyTorqueImpulse({ x: 0, y: 0.5, z: 0 }, true); c.run(4); assert.ok(c.find(row[7]).p[2] < 0.25, `last domino ${c.find(row[7]).p[2]}`);
  assert.match(c.act({ type: 'pick_up', id: c.addThing({ kind: 'table' }).id }).error, /heavy|away/);
});
test('robots climb ramps and stairs, stop at walls, and switch lamps', () => {
  const c = scene(1); c.addThing({ kind: 'stairs', x: 2, y: 0 }); c.act({ type: 'move', forward: 0.6, seconds: 4.4 }); let top = 0; for (let i = 0; i < 300; i++) { c.step(); top = Math.max(top, c.actors[0].body.gz); } assert.ok(top > 0.8, `climbed ${top}`);
  const d = scene(1); d.addThing({ kind: 'wall', x: 1.5, y: 0 }); d.act({ type: 'move', forward: 1, seconds: 4 }); d.run(5); assert.ok(d.actors[0].body.pos[0] < 1.3); assert.ok(d.actors[0].body.events.some((e) => e.type === 'blocked')); const l = d.addThing({ kind: 'lamp', x: d.actors[0].body.pos[0] + 0.2, y: 0.55 }); d.actors[0].body.yaw = Math.PI / 2; ok(d.act('use')); assert.equal(l.on, false);
});
test('drones take off, orbit, keep apart and land', () => {
  const c = scene(1); ok(c.act({ type: 'add_drone', count: 5 })); ok(c.act({ type: 'orbit', drone: 'all', around: 'R1', radius: 2, height: 1.8 })); c.run(7); for (const d of c.drones) { near(dist(d.p, c.actors[0].body.pos), 2, 0.35); near(d.p[2], 1.8, 0.2); } for (const a of c.drones) for (const b of c.drones) if (a !== b) assert.ok(Math.hypot(...a.p.map((x, i) => x - b.p[i])) > 0.35); c.act({ type: 'land', drone: 'all' }); c.run(6); assert.ok(c.drones.every((d) => !d.on));
});
test('several agents each drive their own robot, and robots hear each other', () => {
  const c = scene(2); ok(c.act({ type: 'claim', robot: 'R2' }, 'Blue')); assert.match(c.act({ type: 'say', robot: 'R2', text: 'x' }, 'Red').error, /driven by Blue/); ok(c.act({ type: 'say', robot: 'R2', text: 'Meet me at the ball' }, 'Blue')); const o = c.observe('R1'); assert.match(o.memory.at(-1), /Meet me/); assert.equal(o.robots[0].saying, 'Meet me at the ball'); ok(c.act({ type: 'do', robot: 'R1', move: 'nod', at: 1 })); c.run(0.5); assert.equal(c.actors[0].body.running('nod'), false); c.run(0.7); assert.equal(c.actors[0].body.running('nod'), true);
});
test('a scene survives being saved and opened', () => {
  const c = scene(3); c.addThing({ kind: 'crate', x: 2, y: 2 }); c.act({ type: 'add_drone', x: 1, y: 1, z: 2 }); c.act({ type: 'goal', robot: 'R2', goal: 'dance' }); const j = JSON.parse(JSON.stringify(c)); const d = scene(1); d.load(j); assert.deepEqual(JSON.parse(JSON.stringify(d)), j); assert.throws(() => d.load({ robots: [{ x: 'no' }] }));
});
test('takes play back what happened, take layers, and pack small', () => {
  const c = scene(2), t = new Take('One'), models = (k) => c.robot(k.id).body.model; c.act({ type: 'move', robot: 'R1', forward: 1, seconds: 3 }); c.act({ type: 'say', robot: 'R2', text: 'Action' }); const seen = []; for (let i = 0; i < 180; i++) { c.step(); if (t.add(c)) seen.push([...c.actors[0].body.pos]); } t.finish(); near(t.length, 3, 0.05); const s = t.show(1.5, models); near(s.actors[0].frame.base.p[0], c.actors[0].body.shift[0] + seen[45][0], 0.12); assert.equal(s.actors[1].saying, 'Action');
  const back = Take.from(JSON.parse(JSON.stringify(t))), a = t.show(2.01, models).actors[0], b = back.show(2.01, models).actors[0]; near(a.frame.q[20], b.frame.q[20], 2e-4); near(a.frame.base.p[0], b.frame.base.p[0], 0.003); assert.ok(JSON.stringify(t).length < 60000, `${JSON.stringify(t).length}`);
});
test('sixty robots run faster than real time', () => { const c = scene(60); c.act({ type: 'dance', robots: 'all' }); const t = performance.now(); c.run(1); const ms = performance.now() - t; assert.ok(ms < 900, `${ms} ms for one second`); });
