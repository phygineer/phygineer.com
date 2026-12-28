import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import vm from 'node:vm';

const root = new URL('./', import.meta.url);
const ctx = { console, Math, Date, JSON };
vm.createContext(ctx);
vm.runInContext(await readFile(new URL('types.js', root), 'utf8'), ctx);
vm.runInContext(await readFile(new URL('sim.js', root), 'utf8'), ctx);

function fake() {
  const objects = [];
  let camera = { x: 0, y: 1.7, z: 8, yaw: 0, pitch: 0 };
  return {
    objects,
    snapshot: () => ({ name: 'Test', dimensions: { width: 100, depth: 100, height: 20, units: 'm' }, camera: { ...camera }, objects: objects.map((o) => ({ ...o })), undo: 0, redo: 0, versions: 0 }),
    png: () => 'data:image/png;base64,xx',
    reset: (task) => { objects.length = 0; if (task === 'courtyard') objects.push({ id: 'a', type: 'floor', position: { x: 0, y: 0, z: 0 } }); },
    place: (piece, action) => { const o = { id: `p${objects.length}`, type: piece, position: { x: +action.x || 0, y: +action.y || 0, z: +action.z || 0 }, color: action.color }; objects.push(o); return o; },
    update: (id, patch) => { const o = objects.find((x) => x.id === id); if (!o) return null; Object.assign(o, patch); return o; },
    remove: (id) => { const i = objects.findIndex((x) => x.id === id); if (i < 0) return false; objects.splice(i, 1); return true; },
    select: () => {},
    duplicate: (id) => { const o = objects.find((x) => x.id === (id || objects.at(-1)?.id)); if (!o) return null; const copy = { ...o, id: `c${objects.length}` }; objects.push(copy); return copy; },
    undo: () => {}, redo: () => {},
    look: (a) => { if (Number.isFinite(+a.yaw)) camera.yaw = +a.yaw; },
    walkTo: (a) => { camera.x = +a.x || 0; camera.z = +a.z || 0; },
    fly: () => {},
    setWorld: () => {},
    saveVersion: (name) => ({ id: 1, name: name || 'Version 1' }),
    restoreVersion: () => true,
  };
}

describe('3D Simulator agent session', () => {
  it('describe lists pieces, poses and actions', () => {
    const sim = ctx.createSim(fake());
    const d = sim.describe();
    assert.ok(d.pieces.includes('character'));
    assert.ok(d.poses.includes('wave'));
    assert.ok(d.actions.some((a) => a.type === 'place'));
  });

  it('reset, place, observe and act keep the world in step', () => {
    const world = fake();
    const sim = ctx.createSim(world);
    sim.reset(3, 'empty');
    const placed = sim.act({ type: 'place', piece: 'cube', x: 1, z: 2 });
    assert.equal(placed.ok, true);
    assert.equal(sim.observe().objects.length, 1);
    const bad = sim.act({ type: 'place', piece: 'spaceship' });
    assert.equal(bad.ok, false);
    sim.act([{ type: 'place', piece: 'character', x: 0, z: 1, pose: 'wave' }, { type: 'look', yaw: 0.5 }]);
    assert.equal(world.objects.length, 2);
    assert.equal(world.snapshot().camera.yaw, 0.5);
  });
});
