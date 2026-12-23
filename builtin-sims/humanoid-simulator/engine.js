/* Humanoid Simulator: joins the parts together.
   - env (robot.js) is the first robot under full physics, with tasks and scores. Its moves are
     worked out at once and then shown at normal speed.
   - crew (crew.js) is the live scene: every robot, thing and drone, stepped 60 times a second.
   - A script is where everyone started and what they were told, so a recorded take can be
     changed and performed again with the same result.
   No page or 3D library in here. */
(function (root) {
  'use strict';
  const { Robot: R, Motion: M, Crew, Take } = root, DT = Crew.DT, clone = (x) => JSON.parse(JSON.stringify(x)), MOVES = new Set(['go', 'walk_to', 'move', 'do', 'perform', 'stop', 'follow', 'mirror', 'copy', 'formation', 'dance', 'push', 'pick_up', 'put_down', 'throw', 'use']);

  class Engine {
    constructor({ seed = 1 } = {}) { this.env = new R.Env({ seed, task: 'self_design' }); this.rapier = null; this.queue = []; this.qt = 0; this.rec = null; this.playing = null; this.log = []; this.listeners = new Set(); this.past = []; this.next = []; this.crew = new Crew({ seed }); this.crew.addRobot({ params: { ...this.env.params } }); this.listen(); }
    on(f) { this.listeners.add(f); } emit(type, o) { for (const f of this.listeners) f(type, o); }
    get main() { return this.crew.actors[0]; }
    listen() { this.env.on((type, o) => {
      if (type === 'reset') { this.queue = []; const j = this.crew.toJSON(), outdoor = this.env.outdoor; this.crew.setTerrain(this.env.outdoor || M.FLAT); this.main.params = { ...this.env.params }; this.home(); if (Boolean(outdoor) !== Boolean(this.wasOut) || outdoor) { for (const a of this.crew.actors.slice(1)) { const [x, y] = this.crew.spot(...this.main.body.pos, 1.1); a.task = a.follow = a.mirror = null; a.body = new M.LiveBody(a.params, { x, y, terrain: this.crew.ground, help: this.crew.help }); } for (const t of this.crew.things) { t.p[2] = this.crew.ground.heightAt(t.p[0], t.p[1]) + t.size[2] / 2 + 0.02; this.crew.physics?.place(t); } } this.wasOut = outdoor; void j; this.crew.physics?.reset(this.crew); this.emit('reset'); return; }
      const frames = o.frames || []; if (Object.keys(this.env.params).some((k) => this.main.params[k] !== this.env.params[k])) { const geo = Object.keys(this.env.params).some((k) => this.main.params[k] !== this.env.params[k] && !['expression', 'lighting', 'camera', 'show_physics'].includes(k)); if (geo) this.crew.redesign(this.main, { ...this.env.params }); else this.main.params = this.main.body.params = { ...this.env.params }; }
      if (frames.length > 1) { this.queue.push(...frames); const long = this.queue.at(-1).t - this.queue[0].t; if (long > 40) this.queue = this.queue.slice(-Math.round(10 / 0.03)); this.qt = this.queue[0].t; this.main.played = true; this.main.view = this.queue[0]; if (this.rec) this.rec.fixed = true; } else if (!this.queue.length) this.home();
      this.emit('env', o); }); }
    /** Put the live body where the physics has it. */
    home() { const a = this.main, w = this.env.world; this.queue = []; a.view = null; a.played = false; const old = a.body, b = M.LiveBody.from(this.env, { terrain: this.crew.ground, help: this.crew.help }); b.layers = old.layers; for (const l of b.layers.items) { const s = b.t - old.t; l.at += s; l.end += s; } a.body = b; if (w.fall) { a.view = this.env.world.snapshot(); a.view.gz = this.env.gz; a.played = true; } this.pin = [...b.pos, b.yaw]; if (a.hold) this.crew.holdOn(a); }
    /** An action for the first robot under full physics. */
    act(action, who = 'agent') {
      const a = this.main, b = a.body; if (!a.view && this.pin && (Math.hypot(b.pos[0] - this.pin[0], b.pos[1] - this.pin[1]) > 0.004 || Math.abs(Math.atan2(Math.sin(b.yaw - this.pin[2]), Math.cos(b.yaw - this.pin[2]))) > 0.01 || b.fall)) { a.task = a.follow = a.mirror = null; b.into(this.env); this.pin = [...b.pos, b.yaw]; }
      const r = this.env.act(action); this.log.push({ who, action, ok: r.ok, error: r.error, t: Math.round(this.env.world.t * 100) / 100 }); if (this.log.length > 300) this.log.shift(); this.emit('log', this.log.at(-1)); return r;
    }
    /** Stop showing physics frames and hand the robot to whoever is steering. */
    take_over() { const a = this.main; if (!a.view) return; const w = this.env.world, last = this.queue.length ? this.queue[0] : null; if (w.fall) { const reason = w.fall.reason; this.home(); a.view = null; a.played = false; a.body.fall = { reason, dir: a.body.yaw, phi: 1.48, w: 0, stage: 'down', t: 0, stay: 0.05 }; } else { this.home(); if (last) { a.body.pos = [last.base.p[0], last.base.p[1]]; a.body.yaw = Math.atan2(last.base.R[3], last.base.R[0]); a.body.gz = last.gz || 0; a.body.place(); } } }
    // ----- What people and scripts do to a performer
    control(id, ev) { const e = { id, ...ev }; if (e.do === 'stop' && this.rec) { const l = this.rec.events.findLast((x) => x.id === id && x.do === 'play' && x.len == null && (e.move == null || x.move === e.move) && x.open); if (l) { l.len = Math.max(0.1, this.crew.t - l.at + (M.BODY[l.move] ? 0.3 : 0)); delete l.open; } else if (e.move != null) return this.apply(e); }
      const r = this.apply(e); if (this.rec && !(e.do === 'stop' && e.move != null)) { const c = M.CLIPS[e.move] || M.BODY[e.move]; this.rec.events.push({ at: this.crew.t, ...clone(e), ...(e.do === 'play' && (c?.loop || c?.hold) && e.len == null ? { open: true } : {}) }); } return r; }
    apply(e) {
      const c = this.crew, a = c.find(e.id); if (e.do === 'cmd') { const w = e.cmd?.robot ?? e.cmd?.robots, m = this.main; if (m.view && MOVES.has(e.cmd?.type) && (w == null || w === 'all' || [].concat(w).some((x) => c.find(x) === m))) this.take_over(); return c.act(e.cmd, e.agent); } if (!a) return null; if (a === this.main && a.view && !(e.do === 'input' && !e.v)) this.take_over();
      try { switch (e.do) { case 'input': a.manual = e.v ? { x: 0, y: 0, z: 0, turn: 0, run: false, crouch: 0, ...e.v } : null; if (e.v) { if (a.drone) { a.on = true; a.job = null; } else a.task = a.follow = a.mirror = null; } else if (a.body) Object.assign(a.body.input, { x: 0, y: 0, turn: 0, run: false, crouch: 0 }); else a.job = { type: 'goto', p: a.p.slice() }; return a;
        case 'play': { if (!a.body) return null; const b = a.body, o = { ...(e.o || {}) }; if (e.len != null) o.until = b.t + e.len; return b.play(e.move, o); } case 'stop': a.body?.stop(e.move); if (e.move == null && a.hold) a.body.play('carry', { until: Infinity }); return a; case 'use': return c.use(a); case 'throw': return c.throwIt(a, e.power); case 'say': return c.say(a, e.text); } } catch (err) { this.emit('refused', err.message); } return null;
    }
    // ----- Time
    /** One step of 1/60 s. */
    tick() {
      const a = this.main; if (this.queue.length) { this.qt += DT; while (this.queue.length > 1 && this.queue[1].t <= this.qt + 1e-6) this.queue.shift(); a.view = this.queue[0]; a.body.pos = [a.view.base.p[0], a.view.base.p[1]]; a.body.yaw = Math.atan2(a.view.base.R[3], a.view.base.R[0]); a.body.gz = a.view.gz || 0; a.body.X = R.forward(a.body.model, a.view.q, { R: a.view.base.R, p: [a.view.base.p[0], a.view.base.p[1], a.view.base.p[2] + a.body.gz] }); a.body.q.set(a.view.q); if (this.queue.length === 1) { this.home(); this.emit('settled'); } }
      if (this.rec) this.cue(this.crew, this.rec.others, (e) => this.apply(e)); this.crew.step(); if (this.rec) { this.rec.take.add(this.crew); if (this.rec.take.length >= Math.min(600, this.rec.limit || 600)) this.stopTake(); }
    }
    cue(crew, list, run) { while (list && list.i < list.length && list[list.i].at <= crew.t + 1e-9) run(list[list.i++]); }
    get busy() { return this.queue.length > 0; }
    get still() { return !this.busy && !this.rec && this.crew.still; }

    // ----- Takes
    stage(start) { const c = new Crew({ seed: start.seed, terrain: this.env.outdoor || M.FLAT, help: start.help !== false }), first = start.robots[0], p = {}; for (const [k, v] of Object.entries(first.params || {})) { const d = R.PARAMS.find((x) => x.name === k), r = d && R.clean(d, v); if (r && !r.error) p[k] = r.value; } c.addRobot({ id: first.id, name: first.name, params: p }); c.load(start); if (this.rapier) new root.Physics(this.rapier, c); return c; }
    /** Start recording. over: a take whose other performers do the same again; id: who is replaced. */
    startTake({ over = null, id = null, name = 'Take' } = {}) { if (this.rec) return this.rec; if (this.main.view) { if (this.env.world.fall && !this.busy) this.take_over(); } const start = over?.script ? over.script.start : this.crew.toJSON(), others = over?.script ? over.script.events.filter((e) => e.id !== id).map(clone) : []; others.i = 0; if (!this.busy) { this.crew = this.stage(start); this.pin = [1e9, 0, 0]; this.emit('restaged'); } this.rec = { take: new Take(name), start: clone(start), events: [], others, fixed: this.busy }; this.rec.take.add(this.crew); return this.rec; }
    stopTake() { const r = this.rec; if (!r) return null; this.rec = null; for (const e of r.events) if (e.open) { e.len = Math.max(0.1, this.crew.t - e.at); delete e.open; } const t = r.take.finish(), events = [...r.others, ...r.events].sort((a, b) => a.at - b.at); delete events.i; t.script = r.fixed ? null : { start: r.start, events, length: t.length }; for (const a of this.crew.actors) if (a.manual) { a.manual = null; Object.assign(a.body.input, { x: 0, y: 0, turn: 0, run: false, crouch: 0 }); } this.emit('take', t); return t; }
    /** Work out a script again, as fast as possible. */
    perform(script, { name = 'Take', seconds } = {}) { const c = this.stage(script.start), t = new Take(name), list = script.events.slice().sort((a, b) => a.at - b.at), live = this.crew, main = null; list.i = 0; void main; this.crew = c; try { t.add(c); const n = Math.round(Math.min(600, seconds ?? script.length ?? 10) / DT); for (let i = 0; i < n; i++) { this.cue(c, list, (e) => this.apply(e)); c.step(); t.add(c); } } finally { this.crew = live; c.physics?.world.free(); } t.finish(); t.script = { ...script, events: script.events }; return t; }

    // ----- Undo, saving and opening
    state() { return JSON.stringify({ params: this.env.params, crew: this.crew.toJSON() }); }
    mark(before) { if (this.past.at(-1) === before) return; this.past.push(before); if (this.past.length > 80) this.past.shift(); this.next = []; this.emit('history'); }
    go(from, to) { const s = from.pop(); if (!s) return false; to.push(this.state()); const j = JSON.parse(s), a = this.env; a.applyParams(j.params); this.crew.load(j.crew); this.crew.redesign(this.main, { ...a.params }); this.main.view = null; this.main.played = false; this.queue = []; this.pin = [1e9, 0, 0]; this.emit('history'); return true; }
    undo() { return this.go(this.past, this.next); } redo() { return this.go(this.next, this.past); }
    project() { const e = this.env; return { format: 'phygineer-humanoid@1', design: { ...e.params }, identity: { ...e.identity }, world: { name: e.worldName, seed: e.seed }, scene: this.crew.toJSON() }; }
    /** Opens a scene saved here, or a design exported by an earlier version. */
    open(j) { if (!j || typeof j !== 'object') throw new Error('This is not a robot file'); const d = j.design || j.params; if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('This is not a robot file'); const p = R.defaults(); let known = 0; for (const [k, v] of Object.entries(d)) { const def = R.PARAMS.find((x) => x.name === k), r = def && R.clean(def, v); if (r && !r.error) { p[k] = r.value; known++; } } if (!known) throw new Error('This file has no robot design'); const seed = Number.isFinite(+(j.world?.seed ?? j.seed)) ? Math.floor(+(j.world?.seed ?? j.seed)) : 1; this.env.params = p; this.env.identity = { name: String(j.identity?.name || '').slice(0, 60), statement: String(j.identity?.statement || '').slice(0, 400) }; this.env.reset(seed, 'self_design', true, j.world?.name === 'outdoor' ? 'outdoor' : null); this.crew.load(j.scene || { robots: [{ name: j.identity?.name || 'Ada' }] }); this.crew.redesign(this.main, { ...this.env.params }); this.past = []; this.next = []; this.pin = [1e9, 0, 0]; this.log = []; this.emit('opened'); }
    fresh() { this.env.params = R.defaults(); this.env.identity = { name: '', statement: '' }; this.env.reset(1, 'self_design', true); this.crew.load({ robots: [{ name: 'Ada' }] }); this.crew.redesign(this.main, { ...this.env.params }); this.past = []; this.next = []; this.pin = [1e9, 0, 0]; this.log = []; this.emit('opened'); }
  }
  root.Engine = Engine;
})(typeof window === 'undefined' ? globalThis : window);
