/* Humanoid Simulator: moving several parts of the body at once.
   - CLIPS: gestures for the arms, waist and head, as timed joint angles.
   - Layers: plays any number of clips together. Each clip owns the joints it names, fades in and
     out, and where two want the same joint the newer one wins.
   - LiveBody: a robot driven in real time (keys, a gamepad, or another program): it steps under
     itself to stay balanced while it walks, turns, crouches, jumps and gestures all at once.
   - The "parallel" action: the same thing for agents, on the full physics.
   No page or 3D library in here. */
(function (root) {
  'use strict';
  const R = root.Robot, RAD = Math.PI / 180, G = 9.81, clamp = R.clean ? (x, a, b) => (x < a ? a : x > b ? b : x) : 0, mix = (a, b, t) => a + (b - a) * t, wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), ease = R.smooth, SIDES = ['l', 'r'];

  // ---------- Gestures ----------
  // Key: seconds, then joints in degrees. L and R set one arm: [shoulder_pitch, shoulder_roll, shoulder_yaw, elbow, wrist_yaw?, wrist_pitch?].
  const ARM = ['shoulder_pitch', 'shoulder_roll', 'shoulder_yaw', 'elbow', 'wrist_yaw', 'wrist_pitch'], CLIPS = {}, REST = [0, 6, 0, 14, 0, 0];
  function clip(name, group, label, keys, { loop = false, hold = false } = {}) {
    CLIPS[name] = { name, group, label, loop, hold, keys: keys.map(([t, k]) => { const j = {}; for (const [n, v] of Object.entries(k)) if (n === 'L' || n === 'R') v.forEach((a, i) => { j[`${n.toLowerCase()}_${ARM[i]}`] = a; }); else if (n === 'B') v.forEach((a, i) => { j[`l_${ARM[i]}`] = a; j[`r_${ARM[i]}`] = a; }); else j[n] = v; return { t, j }; }) };
    const c = CLIPS[name]; c.length = c.keys.at(-1).t; c.joints = [...new Set(c.keys.flatMap((k) => Object.keys(k.j)))]; c.parts = partsOf(c.joints);
  }
  const partsOf = (joints) => { const p = new Set(); for (const j of joints) p.add(j.startsWith('neck') ? 'head' : j.startsWith('waist') ? 'waist' : j.startsWith('l_') ? 'left arm' : 'right arm'); return [...p]; };
  clip('wave', 'Greet', 'Wave', [[0, { R: [100, 70, 60, 80] }], [0.25, { R: [100, 70, 85, 80] }], [0.5, { R: [100, 70, 35, 80] }], [0.75, { R: [100, 70, 85, 80] }], [1, { R: [100, 70, 35, 80] }], [1.25, { R: [100, 70, 60, 80] }]]);
  clip('big_wave', 'Greet', 'Big wave', [[0, { B: [150, 40, 0, 20] }], [0.35, { B: [160, 10, 0, 20] }], [0.7, { B: [150, 60, 0, 20] }], [1.05, { B: [160, 10, 0, 20] }], [1.4, { B: [150, 40, 0, 20] }]]);
  clip('salute', 'Greet', 'Salute', [[0, { R: [85, 55, 60, 135], neck_pitch: 0 }], [0.9, { R: [85, 55, 60, 135], neck_pitch: 0 }]]);
  clip('bow', 'Greet', 'Bow', [[0, { waist_pitch: 32, neck_pitch: 25, B: [-10, 6, 0, 20] }], [0.7, { waist_pitch: 32, neck_pitch: 25, B: [-10, 6, 0, 20] }]]);
  clip('beckon', 'Greet', 'Come here', [[0, { R: [70, 15, 0, 40] }], [0.3, { R: [70, 15, 0, 115] }], [0.6, { R: [70, 15, 0, 40] }], [0.9, { R: [70, 15, 0, 115] }], [1.2, { R: [70, 15, 0, 40] }]]);
  clip('hug', 'Greet', 'Hug', [[0, { B: [80, 70, 0, 20] }], [0.5, { B: [85, 0, -40, 70] }], [1.4, { B: [85, 0, -40, 70] }]]);
  clip('nod', 'Head', 'Nod', [[0, { neck_pitch: 0 }], [0.2, { neck_pitch: 28 }], [0.4, { neck_pitch: -8 }], [0.6, { neck_pitch: 28 }], [0.8, { neck_pitch: 0 }]]);
  clip('shake_head', 'Head', 'Shake head', [[0, { neck_yaw: 0 }], [0.2, { neck_yaw: 38 }], [0.45, { neck_yaw: -38 }], [0.7, { neck_yaw: 38 }], [0.95, { neck_yaw: -38 }], [1.15, { neck_yaw: 0 }]]);
  clip('look_around', 'Head', 'Look around', [[0, { neck_yaw: 0, neck_pitch: 0 }], [0.6, { neck_yaw: 65, neck_pitch: -5 }], [1.3, { neck_yaw: 65, neck_pitch: 8 }], [2.2, { neck_yaw: -65, neck_pitch: -5 }], [2.9, { neck_yaw: -65, neck_pitch: 8 }], [3.5, { neck_yaw: 0, neck_pitch: 0 }]]);
  clip('clap', 'Feelings', 'Clap', [[0, { B: [75, 14, -30, 55] }], [0.16, { B: [75, -8, -30, 55] }], [0.34, { B: [75, 14, -30, 55] }]], { loop: true });
  clip('cheer', 'Feelings', 'Cheer', [[0, { B: [165, 25, 0, 40], neck_pitch: -15 }], [0.22, { B: [172, 18, 0, 5], neck_pitch: -20 }], [0.44, { B: [165, 25, 0, 40], neck_pitch: -15 }]], { loop: true });
  clip('fist_pump', 'Feelings', 'Fist pump', [[0, { R: [150, 15, 0, 60] }], [0.2, { R: [40, 20, 0, 120] }], [0.45, { R: [150, 15, 0, 60] }], [0.65, { R: [40, 20, 0, 120] }]]);
  clip('shrug', 'Feelings', 'Shrug', [[0, { B: [25, 28, 70, 95, 80], neck_pitch: 5 }], [0.8, { B: [25, 28, 70, 95, 80], neck_pitch: 5 }]]);
  clip('think', 'Feelings', 'Think', [[0, { R: [65, 0, -35, 130], L: [45, 0, -70, 90], neck_pitch: 12, neck_yaw: 12 }], [1.8, { R: [65, 0, -35, 130], L: [45, 0, -70, 90], neck_pitch: 8, neck_yaw: -8 }]]);
  clip('flex', 'Feelings', 'Flex', [[0, { B: [10, 88, 85, 110] }], [0.4, { B: [10, 88, 85, 138] }], [0.8, { B: [10, 88, 85, 110] }], [1.2, { B: [10, 88, 85, 138] }]]);
  clip('dab', 'Feelings', 'Dab', [[0, { L: [70, 95, 0, 0], R: [110, 0, -50, 125], neck_pitch: 32, neck_yaw: -25, waist_yaw: 12 }], [0.9, { L: [70, 95, 0, 0], R: [110, 0, -50, 125], neck_pitch: 32, neck_yaw: -25, waist_yaw: 12 }]]);
  clip('point', 'Point and pose', 'Point ahead', [[0, { R: [92, 0, 0, 0] }], [1.2, { R: [92, 0, 0, 0] }]], { hold: true });
  clip('point_up', 'Point and pose', 'Point up', [[0, { R: [172, 0, 0, 0], neck_pitch: -25 }], [1.2, { R: [172, 0, 0, 0], neck_pitch: -25 }]], { hold: true });
  clip('hands_on_hips', 'Point and pose', 'Hands on hips', [[0, { B: [-22, 42, -70, 100] }], [1, { B: [-22, 42, -70, 100] }]], { hold: true });
  clip('arms_crossed', 'Point and pose', 'Cross arms', [[0, { L: [52, -4, -72, 98], R: [40, -4, -72, 98] }], [1, { L: [52, -4, -72, 98], R: [40, -4, -72, 98] }]], { hold: true });
  clip('t_pose', 'Point and pose', 'Arms out', [[0, { B: [0, 90, 0, 0] }], [1, { B: [0, 90, 0, 0] }]], { hold: true });
  clip('arms_up', 'Point and pose', 'Arms up', [[0, { B: [172, 8, 0, 4] }], [1, { B: [172, 8, 0, 4] }]], { hold: true });
  clip('punch_left', 'Action', 'Left punch', [[0, { L: [20, 12, 0, 125], waist_yaw: 22 }], [0.13, { L: [88, 0, 0, 2], waist_yaw: -28 }], [0.3, { L: [25, 12, 0, 120], waist_yaw: 0 }]]);
  clip('punch_right', 'Action', 'Right punch', [[0, { R: [20, 12, 0, 125], waist_yaw: -22 }], [0.13, { R: [88, 0, 0, 2], waist_yaw: 28 }], [0.3, { R: [25, 12, 0, 120], waist_yaw: 0 }]]);
  clip('guard', 'Action', 'Guard up', [[0, { B: [48, 8, -20, 128], neck_pitch: 8 }], [1, { B: [48, 8, -20, 128], neck_pitch: 8 }]], { hold: true });
  clip('swim', 'Action', 'Swim', [[0, { L: [170, 10, 0, 10], R: [10, 10, 0, 30], waist_yaw: -14 }], [0.5, { L: [10, 10, 0, 30], R: [170, 10, 0, 10], waist_yaw: 14 }], [1, { L: [170, 10, 0, 10], R: [10, 10, 0, 30], waist_yaw: -14 }]], { loop: true });
  clip('fly', 'Action', 'Flap', [[0, { B: [0, 60, 0, 10] }], [0.3, { B: [0, 125, 0, 25] }], [0.6, { B: [0, 60, 0, 10] }]], { loop: true });
  clip('robot_arms', 'Dance', 'The robot', [[0, { L: [90, 0, 0, 90], R: [0, 6, 0, 90], waist_yaw: 18, neck_yaw: 25 }], [0.4, { L: [90, 0, 0, 90], R: [0, 6, 0, 90], waist_yaw: 18, neck_yaw: 25 }], [0.55, { L: [0, 6, 0, 90], R: [90, 0, 0, 90], waist_yaw: -18, neck_yaw: -25 }], [0.95, { L: [0, 6, 0, 90], R: [90, 0, 0, 90], waist_yaw: -18, neck_yaw: -25 }], [1.1, { L: [90, 0, 0, 90], R: [0, 6, 0, 90], waist_yaw: 18, neck_yaw: 25 }]], { loop: true });
  clip('disco', 'Dance', 'Disco', [[0, { R: [150, 40, 0, 5], L: [-10, 40, -60, 90], waist_yaw: 16, neck_yaw: -18 }], [0.45, { R: [40, -10, 0, 25], L: [-10, 40, -60, 90], waist_yaw: -16, neck_yaw: 18 }], [0.9, { R: [150, 40, 0, 5], L: [-10, 40, -60, 90], waist_yaw: 16, neck_yaw: -18 }]], { loop: true });
  clip('groove', 'Dance', 'Groove', [[0, { L: [70, 10, 0, 95], R: [15, 10, 0, 95], waist_yaw: 18, neck_yaw: -10 }], [0.4, { L: [15, 10, 0, 95], R: [70, 10, 0, 95], waist_yaw: -18, neck_yaw: 10 }], [0.8, { L: [70, 10, 0, 95], R: [15, 10, 0, 95], waist_yaw: 18, neck_yaw: -10 }]], { loop: true });
  clip('wave_arms', 'Dance', 'Arm wave', [[0, { L: [0, 105, 0, 30], R: [0, 70, 0, 0], waist_roll: 8 }], [0.4, { L: [0, 85, 0, 0], R: [0, 85, 0, 30], waist_roll: 0 }], [0.8, { L: [0, 70, 0, 0], R: [0, 105, 0, 30], waist_roll: -8 }], [1.2, { L: [0, 85, 0, 30], R: [0, 85, 0, 0], waist_roll: 0 }], [1.6, { L: [0, 105, 0, 30], R: [0, 70, 0, 0], waist_roll: 8 }]], { loop: true });
  clip('air_guitar', 'Dance', 'Air guitar', [[0, { L: [55, 45, 30, 75], R: [30, 15, -50, 85], neck_pitch: 0 }], [0.2, { L: [55, 45, 30, 75], R: [12, 15, -50, 70], neck_pitch: 24 }], [0.4, { L: [55, 45, 30, 75], R: [30, 15, -50, 85], neck_pitch: 0 }]], { loop: true });
  clip('drum', 'Dance', 'Drums', [[0, { L: [55, 14, 0, 105], R: [35, 14, 0, 60], neck_pitch: 8 }], [0.17, { L: [35, 14, 0, 60], R: [55, 14, 0, 105], neck_pitch: 0 }], [0.34, { L: [55, 14, 0, 105], R: [35, 14, 0, 60], neck_pitch: 8 }]], { loop: true });

  clip('pick_up', '', 'Reach down', [[0, { B: [38, 6, 0, 12], waist_pitch: 34, neck_pitch: 20 }], [0.4, { B: [38, 6, 0, 12], waist_pitch: 34, neck_pitch: 20 }]]);
  clip('carry', '', 'Carry', [[0, { B: [32, 4, 0, 78] }], [1, { B: [32, 4, 0, 78] }]], { hold: true });
  clip('throw', '', 'Throw', [[0, { B: [150, 8, 0, 70], waist_pitch: -8 }], [0.16, { B: [150, 8, 0, 70], waist_pitch: -8 }], [0.3, { B: [70, 6, 0, 5], waist_pitch: 16 }], [0.5, { B: [40, 6, 0, 10], waist_pitch: 6 }]]);
  clip('press', '', 'Press', [[0, { R: [85, 0, 0, 20] }], [0.35, { R: [92, 0, 0, 0] }], [0.5, { R: [85, 0, 0, 20] }]]);

  // Moves that need the legs. In play mode they run alongside any gesture.
  const BODY = {
    jump: { name: 'jump', group: 'Legs', label: 'Jump' }, spin_jump: { name: 'spin_jump', group: 'Legs', label: 'Spin jump' }, backflip: { name: 'backflip', group: 'Legs', label: 'Backflip' }, frontflip: { name: 'frontflip', group: 'Legs', label: 'Front flip' },
    kick: { name: 'kick', group: 'Legs', label: 'Kick' }, one_foot: { name: 'one_foot', group: 'Legs', label: 'Stand on one foot', hold: true }, squat: { name: 'squat', group: 'Legs', label: 'Squats', loop: true }, march: { name: 'march', group: 'Legs', label: 'March', loop: true },
    bounce: { name: 'bounce', group: 'Dance', label: 'Bounce', loop: true }, sway: { name: 'sway', group: 'Dance', label: 'Sway hips', loop: true }, twist: { name: 'twist', group: 'Dance', label: 'Twist', loop: true }, step_touch: { name: 'step_touch', group: 'Dance', label: 'Side steps', loop: true },
  };

  // ---------- Playing clips together ----------
  function sample(c, t, out) {
    const K = c.keys, n = K.length; let i = 0; while (i < n - 1 && K[i + 1].t <= t) i++;
    const a = K[i], b = K[Math.min(n - 1, i + 1)], f = b === a ? 0 : ease(clamp((t - a.t) / (b.t - a.t), 0, 1));
    for (const j of c.joints) { const p = a.j[j] ?? 0, q = b.j[j] ?? p; out[j] = p + (q - p) * f; } return out;
  }
  class Layers {
    constructor() { this.items = []; this.n = 0; this.tmp = {}; }
    /** Start a clip. at: world time; until: when a loop or hold ends (default: when stopped). */
    play(clip, { at = 0, speed = 1, fade = 0.22, until = null, times = 1, weight = 1, loop } = {}) {
      const c = typeof clip === 'string' ? CLIPS[clip] : clip; if (!c) throw new Error(`There is no gesture "${clip}"`);
      const keep = loop ?? (c.loop || c.hold), end = until ?? (keep ? Infinity : at + fade + (c.length * times) / speed), it = { id: ++this.n, c, at, speed, fade, end, weight, repeat: c.loop || times > 1 };
      for (const o of this.items) if (o.end > at && o.at <= at && (o.c.loop || o.c.hold || c === o.c) && o.c.joints.some((j) => c.joints.includes(j))) o.end = Math.max(o.at, at + fade); // The newer one wins.
      this.items.push(it); return it;
    }
    stop(name, t) { let n = 0; for (const o of this.items) if ((name == null || o.c.name === name || o.id === name) && o.end > t) { o.end = t; n++; } return n; }
    active(t) { return this.items.filter((o) => o.at <= t && t < o.end); }
    running(name, t) { return this.items.some((o) => o.c.name === name && o.at <= t + 1e-6 && t < o.end); }
    last() { return this.items.reduce((m, o) => Math.max(m, o.end + o.fade), 0); }
    /** Lay the clips over the angles (radians) the legs controller asked for. */
    apply(q, model, t) {
      let any = false;
      for (const o of this.items) {
        if (t < o.at || t > o.end + o.fade) continue;
        const w = o.weight * ease(clamp((t - o.at) / o.fade, 0, 1)) * (t > o.end ? 1 - ease(clamp((t - o.end) / o.fade, 0, 1)) : 1); if (w <= 0) continue;
        let u = Math.max(0, t - o.at - o.fade * 0.5) * o.speed; u = o.repeat && o.c.length ? u % o.c.length : Math.min(u, o.c.length); sample(o.c, u, this.tmp); any = true;
        for (const j of o.c.joints) { const i = model.jIndex[j], d = model.joints[i]; if (!d || d.locked) continue; q[i] += (clamp(this.tmp[j] * RAD, d.min, d.max) - q[i]) * w; }
      }
      if (this.items.length > 24) this.items = this.items.filter((o) => t <= o.end + o.fade); return any;
    }
  }

  // ---------- A robot driven live ----------
  const FLAT = { heightAt: () => 0 };
  class LiveBody {
    /** @param opts help: legs get as much strength as a move needs (off: the design's own limits) */
    constructor(params, { x = 0, y = 0, heading = 0, terrain = FLAT, help = true, seed = 1 } = {}) {
      this.layers = new Layers(); this.input = { x: 0, y: 0, turn: 0, run: false, crouch: 0, look: [0, 0] }; this.terrain = terrain; this.help = help; this.rng = R.rng(seed);
      this.t = 0; this.pos = [x, y]; this.vel = [0, 0]; this.yaw = heading; this.yawV = 0; this.lift = 0; this.vz = 0; this.pitch = 0; this.air = null; this.body = null; this.fall = null; this.events = []; this.grip = { l: 0, r: 0 }; this.steps = 0; this.shift = [0, 0]; this.lean = [0, 0]; this.crouch = 0; this.dip = 0; this.sway = 0; this.phase = 0; this.swing = null; this.energy = 0; this.battery = 1; this.tick = 0; this.rebuild(params);
    }
    rebuild(params) {
      this.params = params; const w = this.world = new R.World(params), m = this.model = w.model; this.q = Float64Array.from(w.q); this.leg = R.legLength(m); this.lim = R.limits(w, 0); this.base = { R: R.rotZ(this.yaw), p: [this.pos[0], this.pos[1], this.leg - 0.02] }; this.X = R.forward(m, this.q, this.base); this.ratio = m.joints.map(() => 0);
      const k = Math.sqrt(this.leg / 0.8); this.max = this.help ? { walk: 1.25 * k, run: 3.1 * k, jump: 0.42 } : { walk: Math.max(0.3, this.lim.walk_speed_mps), run: this.lim.can_run ? this.lim.run_speed_max_mps : Math.max(0.3, this.lim.walk_speed_mps), jump: this.hop() }; this.plant();
    }
    /** How high this design's own legs could throw it, from their strength and speed. */
    hop() { const m = this.model, j = m.joints[m.jIndex.l_knee], a = j.act; if (!a) return 0; const push = 0.25 * this.leg, f = (2 * a.tau) / (0.5 * this.leg) - m.mass * G, v = Math.min(Math.sqrt(Math.max(0, (2 * f * push) / m.mass)), a.speed * 0.32 * this.leg); return Math.max(0, Math.min(1, (v * v) / (2 * G))); }
    plant() { const h = this.model.dims.hw / 2; this.feet = {}; for (const s of SIDES) { const k = s === 'l' ? 1 : -1; this.feet[s] = { x: this.pos[0] - Math.sin(this.yaw) * k * h, y: this.pos[1] + Math.cos(this.yaw) * k * h, yaw: this.yaw, z: 0, up: 0 }; this.feet[s].z = this.terrain.heightAt(this.feet[s].x, this.feet[s].y); } this.gz = this.terrain.heightAt(...this.pos); }
    play(name, o = {}) { if (BODY[name]) return this.move(name, o); return this.layers.play(name, { at: this.t, ...o }); }
    stop(name) { if (this.body && (name == null || this.body.name === name)) this.body.end = Math.min(this.body.end, this.body.t + 0.3); return this.layers.stop(name, this.t); }
    running(name) { return Boolean((this.body && this.body.name === name) || (this.air && this.air.name === name)) || this.layers.running(name, this.t); }
    move(name, o = {}) {
      if (this.fall) return null; if (name === 'jump' || name === 'spin_jump' || name === 'backflip' || name === 'frontflip') {
        if (this.air) return null; const flip = name === 'backflip' ? -1 : name === 'frontflip' ? 1 : 0, need = flip ? 0.5 : name === 'spin_jump' ? 0.3 : 0.24, high = Math.min(o.height ?? need, this.max.jump);
        if (high < need * 0.6 && flip) { this.events.push({ t: this.t, type: 'too_weak', note: `these legs can lift the body ${Math.round(this.max.jump * 100)} cm; a flip needs about ${Math.round(need * 60)} cm` }); return null; }
        if (high < 0.02) { this.events.push({ t: this.t, type: 'too_weak', note: 'these legs cannot lift the body off the ground' }); return null; }
        return (this.air = { name, flip, spin: (o.turn ?? (name === 'spin_jump' ? 360 : 0)) * RAD, v0: Math.sqrt(2 * G * high), stage: 'crouch', t: 0 });
      }
      return (this.body = { name, t: 0, side: o.side || 'r', end: o.until != null && (BODY[name].loop || BODY[name].hold) ? Math.max(0.3, o.until - this.t) : BODY[name].loop || BODY[name].hold ? Infinity : 0.75 });
    }
    /** A shove, in newton-seconds. The robot steps to catch itself, or falls. */
    push(ix, iy) { const m = this.model.mass, d = [ix / m, iy / m]; this.vel[0] += d[0]; this.vel[1] += d[1]; const hard = Math.hypot(...d) + Math.hypot(...this.vel) * 0.25, hold = 1.15 * Math.sqrt(this.leg / 0.8) * (this.body?.name === 'one_foot' ? 0.4 : 1); this.events.push({ t: this.t, type: 'push', force_n: Math.round(Math.hypot(ix, iy) / 0.1) }); if (hard > hold && !this.air) this.tumble('pushed over', Math.atan2(d[1], d[0])); }
    tumble(reason, dir) { if (this.fall) return; this.fall = { reason, dir, phi: 0.05, w: 0.7 + Math.hypot(...this.vel) / this.leg, stage: 'tip', t: 0 }; this.air = null; this.body = null; this.lift = 0; this.pitch = 0; this.layers.stop(null, this.t); this.events.push({ t: this.t, type: 'fall', reason }); }
    clearance(x, y) { // How far this spot is from the nearest thing that blocks the way.
      const T = this.terrain; if (T.blockAt) { const b = T.blockAt(x, y, this); if (b) return b; } if (!T.near) return null; if (T.groundInfo(x, y).surface === 'water') return 'water'; for (const o of T.near(x, y, 2)) if (T.isBlocking(o) && !o.low && T.distTo(o, x, y) < 0.32) return o.name || o.kind; if (Math.max(Math.abs(x), Math.abs(y)) > (T.half || 1e6) - 25) return 'the edge of the map'; const up = T.heightAt(x, y) - T.heightAt(...this.pos); return up > 0.35 ? 'a ledge' : up < -0.6 ? 'a drop' : null; }
    step(dt = 1 / 60) {
      this.t += dt; this.tick++; const { input: I, model: m } = this, d = m.dims; if (this.fall) return this.stepFall(dt);
      // Speed: limited by how far the feet can hold the weight ahead of or behind the body.
      const c = Math.cos(this.yaw), s = Math.sin(this.yaw), size = Math.hypot(I.x, I.y), k = size > 1 ? 1 / size : 1, low = 1 - 0.55 * this.crouch, top = (I.run && !this.crouch ? this.max.run : this.max.walk) * low, vx = I.x * k * top * (I.x < 0 ? 0.6 : 1), vy = I.y * k * top * 0.6, want = [c * vx - s * vy, s * vx + c * vy];
      const grip = this.air?.stage === 'fly' ? 0.4 : (G * (this.help ? 0.42 : 0.24)), dv = [want[0] - this.vel[0], want[1] - this.vel[1]], n = Math.hypot(...dv), a = n > grip * dt ? (grip * dt) / n : 1, acc = [(dv[0] * a) / dt, (dv[1] * a) / dt]; this.vel[0] += dv[0] * a; this.vel[1] += dv[1] * a; this.yawV += clamp(I.turn * (I.run ? 2.2 : 2.6) - this.yawV, -9 * dt, 9 * dt);
      this.yaw += this.yawV * dt; const nx = this.pos[0] + this.vel[0] * dt, ny = this.pos[1] + this.vel[1] * dt, stop = this.clearance(nx, ny); if (stop) { if (this.blocked !== stop && Math.hypot(...this.vel) > 0.1) this.events.push({ t: this.t, type: 'blocked', note: stop }); this.blocked = stop; this.vel = [0, 0]; } else { this.blocked = null; this.pos[0] = nx; this.pos[1] = ny; }
      this.crouch += clamp(I.crouch - this.crouch, -4 * dt, 4 * dt); for (let i = 0; i < 2; i++) this.lean[i] += (clamp(acc[i] / G, -0.3, 0.3) - this.lean[i]) * Math.min(1, dt * 7);
      const speed = Math.hypot(...this.vel), body = this.moves(dt); this.jumping(dt); const flying = this.air?.stage === 'fly'; if (!flying) this.gait(dt, speed, body);
      const gz = this.terrain.heightAt(...this.pos); this.gz += (gz - this.gz) * Math.min(1, dt * 10); this.pose(dt, speed, body, flying); return this;
    }
    moves(dt) { // The legs part of a body move: how the pelvis sits, and what a free foot does.
      const o = { down: 0, side: 0, turn: 0, roll: 0, foot: null, march: false, step: 0 }, b = this.body; if (!b) return o; b.t += dt; if (b.t > b.end) { this.body = null; return o; } const t = b.t, on = ease(clamp(t / 0.3, 0, 1)) * (b.end === Infinity ? 1 : 1 - ease(clamp((t - b.end + 0.3) / 0.3, 0, 1)));
      if (b.name === 'squat') o.down = on * 0.32 * (0.5 - 0.5 * Math.cos(t * 3.2)); else if (b.name === 'bounce') o.down = on * 0.1 * (0.5 - 0.5 * Math.cos(t * Math.PI * 4)); else if (b.name === 'sway') { o.side = on * 0.075 * Math.sin(t * Math.PI * 2); o.down = 0.05 * on; } else if (b.name === 'twist') { o.turn = on * 0.42 * Math.sin(t * Math.PI * 2.5); o.down = on * 0.09; } else if (b.name === 'march') { o.march = true; o.down = 0.02; } else if (b.name === 'step_touch') { o.step = Math.sign(Math.sin(t * Math.PI)) * 0.45; o.down = 0.04 * on; }
      else { const k = b.name === 'kick' ? ease(clamp(t / 0.3, 0, 1)) * (1 - ease(clamp((t - 0.42) / 0.33, 0, 1))) : on; o.foot = { side: b.side, up: (b.name === 'kick' ? 0.42 : 0.22) * this.leg * k, ahead: (b.name === 'kick' ? 0.62 : 0.1) * this.leg * k, k: on }; o.down = 0.03 * on; o.side = (b.side === 'r' ? 1 : -1) * 0.46 * this.model.dims.hw * on; } return o;
    }
    jumping(dt) {
      const j = this.air; if (!j) return; j.t += dt; if (j.stage === 'crouch') { this.dip = 0.22 * ease(clamp(j.t / 0.16, 0, 1)) * (1 - ease(clamp((j.t - 0.17) / 0.07, 0, 1))); if (j.t >= 0.24) { j.stage = 'fly'; j.t = 0; this.vz = j.v0; this.dip = 0; this.swing = null; j.T = (2 * j.v0) / G; j.yaw0 = 0; this.events.push({ t: this.t, type: 'takeoff', speed_mps: Math.round(j.v0 * 100) / 100 }); } }
      else if (j.stage === 'fly') { this.vz -= G * dt; this.lift += this.vz * dt; const u = clamp(j.t / j.T, 0, 1), turned = ease(u); this.yaw += j.spin * (turned - j.yaw0); j.yaw0 = turned; this.pitch = j.flip * 2 * Math.PI * ease(clamp((u - 0.06) / 0.86, 0, 1)); if (this.lift <= 0) { this.lift = 0; this.pitch = 0; j.stage = 'land'; j.t = 0; j.hit = Math.min(1, -this.vz / 4); this.vz = 0; this.place(true); this.events.push({ t: this.t, type: 'touchdown' }); } }
      else { this.dip = 0.26 * j.hit * Math.sin(Math.PI * clamp(j.t / 0.34, 0, 1)); if (j.t > 0.34) { this.air = null; this.dip = 0; } }
    }
    home(side, ahead = 0) { const k = side === 'l' ? 1 : -1, h = (this.model.dims.hw / 2) * k, a = this.yaw + this.yawV * ahead; return { x: this.pos[0] + this.vel[0] * ahead - Math.sin(a) * h, y: this.pos[1] + this.vel[1] * ahead + Math.cos(a) * h, yaw: a }; }
    place(now) { for (const s of SIDES) { const h = this.home(s); Object.assign(this.feet[s], h, { z: this.terrain.heightAt(h.x, h.y), up: 0 }); } }
    gait(dt, speed, body) {
      if (body.step) { this.vel[0] += -Math.sin(this.yaw) * body.step * dt * 5; this.vel[1] += Math.cos(this.yaw) * body.step * dt * 5; }
      const going = speed > 0.06 || Math.abs(this.yawV) > 0.25 || body.march || body.step, T = clamp(0.5 - 0.11 * speed, 0.24, 0.5) * Math.sqrt(this.leg / 0.8) * (body.march ? 0.8 : 1); this.running2 = speed > 1.55 * Math.sqrt(this.leg / 0.8);
      if (!this.swing && !body.foot) { let far = null, d = going ? -1 : 0.035; for (const s of SIDES) { const h = this.home(s, going ? T * 0.4 : 0), f = this.feet[s], e = Math.hypot(h.x - f.x, h.y - f.y) + Math.abs(wrap(h.yaw - f.yaw)) * 0.12, w = going ? (this.lastSwing === s ? 0 : 1) + e * 0.01 : e; if (w > d) { d = w; far = s; } } if (far) { this.swing = { side: far, t: 0, T: going ? T : 0.34, from: { ...this.feet[far] } }; this.lastSwing = far; this.steps++; } }
      const w = this.swing; if (!w) return; w.t += dt; const u = clamp(w.t / w.T, 0, 1), to = this.home(w.side, (1 - u) * w.T + w.T * 0.5), f = this.feet[w.side], e = u * u * (3 - 2 * u); to.z = this.terrain.heightAt(to.x, to.y); const high = body.march ? 0.2 : this.params.step_height + 0.045 * speed + Math.max(0, to.z - w.from.z);
      f.x = mix(w.from.x, to.x, e); f.y = mix(w.from.y, to.y, e); f.z = mix(w.from.z, to.z, e); f.yaw = w.from.yaw + wrap(to.yaw - w.from.yaw) * e; f.up = high * Math.sin(Math.PI * u); f.kick = this.running2 ? Math.sin(Math.PI * u) * 0.5 : 0; if (u >= 1) { f.up = 0; f.kick = 0; this.swing = null; } this.phase = (this.lastSwing === 'l' ? 0 : 1) + u;
    }
    pose(dt, speed, body, flying) {
      const m = this.model, d = m.dims, q = this.q, set = (n, deg) => { const i = m.jIndex[n], j = m.joints[i]; q[i] = j.locked ? 0 : clamp(deg * RAD, j.min, j.max); }, P = this.params, run = clamp((speed - 1.3) / 1.2, 0, 1), sw = this.swing ? Math.sin(Math.PI * clamp(this.swing.t / this.swing.T, 0, 1)) : 0;
      // Arms, waist and head at rest or swinging, then every gesture on top.
      const ph = Math.PI * (this.phase || 0), arm = Math.cos(ph) * Math.min(1, speed / 0.9) * (16 + 30 * run) * (0.4 + P.arm_swing); for (const [s, k] of [['l', 1], ['r', -1]]) { set(`${s}_shoulder_pitch`, k * arm + (flying ? 45 : 0)); set(`${s}_shoulder_roll`, flying ? 28 : 6); set(`${s}_shoulder_yaw`, 0); set(`${s}_elbow`, 14 + 72 * run + (flying ? 30 : 0)); set(`${s}_wrist_yaw`, 0); set(`${s}_wrist_pitch`, 0); }
      const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), leanF = this.lean[0] * cy + this.lean[1] * sy, leanS = -this.lean[0] * sy + this.lean[1] * cy; set('waist_yaw', -arm * 0.18 - body.turn / RAD); set('waist_pitch', 14 * this.crouch + 9 * run + leanF * 24 + body.down * 45); set('waist_roll', -leanS * 14); set('neck_yaw', this.input.look[0]); set('neck_pitch', this.input.look[1] - 9 * this.crouch - 6 * run); this.layers.apply(q, m, this.t);
      // The pelvis: over the standing foot, low enough for both feet to reach, shifted so the whole body's weight stays over the feet.
      const down = P.crouch * 0.25 * this.leg + 0.012 + this.crouch * 0.3 * this.leg + (body.down + this.dip) * this.leg + (speed > 0.06 ? 0.02 + 0.03 * run : 0), over = this.swing && speed < 1.4 ? (this.swing.side === 'l' ? -1 : 1) * d.hw * 0.2 * sw : 0; this.sway += (over + body.side - this.sway) * Math.min(1, dt * 12); const lx = this.pos[0] - sy * this.sway, ly = this.pos[1] + cy * this.sway; let z = this.gz + this.leg - down + (this.running2 && !flying ? 0.035 * sw : 0) + this.lift;
      const face = R.mul(R.rotZ(this.yaw + body.turn), R.rotAxis([0, 1, 0], clamp(leanF, -0.25, 0.25) * 0.5 + this.crouch * 0.12)), base = { R: face, p: [lx + this.shift[0], ly + this.shift[1], z] };
      const feet = {}, gz = this.gz; for (const s of SIDES) { const f = this.feet[s], k = s === 'l' ? 1 : -1; if (flying) { const tuck = this.air.flip ? Math.sin(Math.PI * clamp((this.air.t / this.air.T - 0.04) / 0.86, 0, 1)) : 0.35 * Math.sin(Math.PI * clamp(this.air.t / this.air.T, 0, 1)); feet[s] = { x: lx - sy * k * d.hw * 0.5 + cy * 0.1 * tuck, y: ly + cy * k * d.hw * 0.5 + sy * 0.1 * tuck, z: gz + this.lift + tuck * 0.42 * this.leg, yaw: this.yaw, tip: 0.35 * (1 - tuck) }; } else if (body.foot?.side === s) feet[s] = { x: mix(f.x, f.x + cy * body.foot.ahead, 1), y: f.y + sy * body.foot.ahead, z: f.z + body.foot.up, yaw: f.yaw, tip: 0 }; else feet[s] = { x: f.x, y: f.y, z: f.z + f.up, yaw: f.yaw, tip: f.kick || 0 }; }
      if (!flying) for (const s of SIDES) { const f = feet[s], k = s === 'l' ? 1 : -1, hx = base.p[0] - sy * k * d.hw * 0.5, hy = base.p[1] + cy * k * d.hw * 0.5, L = (this.leg - d.ankleH) * 0.992, flat = Math.min(L * 0.98, Math.hypot(f.x - hx, f.y - hy)), reach = f.z + d.ankleH + Math.sqrt(L * L - flat * flat); if (this.feet[s].up < 0.02 || f.z > this.feet[s].z + 0.05) z = Math.min(z, Math.max(reach, gz + 0.35 * this.leg)); } base.p[2] = z;
      for (const s of SIDES) { const f = feet[s]; let tip = f.tip; if (!flying && !tip) { const back = (this.pos[0] - f.x) * cy + (this.pos[1] - f.y) * sy; if (back > 0.3 * this.leg) tip = Math.min(0.7, (back / this.leg - 0.3) * 1.6); } const h = tip ? (d.footLen - d.heel) * Math.sin(tip) * 0.6 : 0; this.world.legIK(q, base, s, { R: tip ? R.mul(R.rotZ(f.yaw), R.rotAxis([0, 1, 0], tip)) : R.rotZ(f.yaw), p: [f.x, f.y, f.z + h] }); }
      let X = R.forward(m, q, base), com = R.com(m, X).c;
      if (!flying) { const on = SIDES.filter((s) => this.feet[s].up < 0.01 && !(body.foot?.side === s && body.foot.k > 0.6)), aim = body.foot ? this.feet[body.foot.side === 'l' ? 'r' : 'l'] : null, tx = aim ? mix(lx, aim.x, body.foot.k) : lx, ty = aim ? mix(ly, aim.y, body.foot.k) : ly, e = [tx - com[0] - this.lean[0] * -0.1, ty - com[1] - this.lean[1] * -0.1], lim = 0.16 * this.leg; for (let i = 0; i < 2; i++) this.shift[i] = clamp(this.shift[i] + e[i] * Math.min(1, dt * 9), -lim, lim); this.off = Math.hypot(...e); void on; }
      if (this.pitch) { const o = [cy, sy], ax = [-sy, cy, 0], T = R.rotAxis(ax, this.pitch), c = com; base.R = R.mul(T, base.R); const r = R.apply(T, [base.p[0] - c[0], base.p[1] - c[1], base.p[2] - c[2]]); base.p = [c[0] + r[0], c[1] + r[1], c[2] + r[2]]; X = R.forward(m, q, base); com = R.com(m, X).c; void o; }
      this.base = base; this.X = X; this.com = com; if (this.tick % 6 === 0) this.load(dt * 6);
    }
    load(dt) { // Torque in each joint, for the strain colours, power and (without help) giving way.
      const m = this.model, on = this.air?.stage === 'fly' ? [] : SIDES.filter((s) => this.feet[s].up < 0.01), w = m.mass * G * (1 + this.dip * 3), forces = on.map((s) => ({ link: m.feet[s].link, p: [this.feet[s].x + Math.cos(this.feet[s].yaw) * 0.04, this.feet[s].y + Math.sin(this.feet[s].yaw) * 0.04, this.feet[s].z], f: [0, 0, w / on.length] })), tau = R.torques(m, this.X, forces); let P = m.basePower, worst = 0;
      m.joints.forEach((j, i) => { if (!j.act) return; const r = Math.abs(tau[i]) / j.act.tau; this.ratio[i] += (Math.min(1.5, r) - this.ratio[i]) * 0.5; if (j.group === 'leg') worst = Math.max(worst, r); if (j.act.km > 0) P += (Math.min(Math.abs(tau[i]), j.act.tau) / j.act.km) ** 2; }); P += (m.mass * G * Math.hypot(...this.vel) * 0.3) / 0.7; this.power = P; this.energy += (P * dt) / 3600; if (!m.battery.tethered) this.battery = Math.max(0, 1 - this.energy / m.battery.wh);
      this.over = worst > 1.25 && !this.help ? (this.over || 0) + dt : 0; if (this.over > 0.4) this.tumble('a leg joint gave way', this.yaw + Math.PI); if (!this.help && !this.battery) this.tumble('battery empty', this.yaw);
    }
    stepFall(dt) {
      const f = this.fall, m = this.model, q = this.q; f.t += dt; if (f.stage === 'tip') { f.w += (G / (this.leg * 1.15)) * Math.sin(f.phi) * dt; f.phi += f.w * dt; if (f.phi > 1.48) { f.phi = 1.48; f.stage = 'down'; f.t = 0; this.events.push({ t: this.t, type: 'hit_ground' }); } } else if (f.stage === 'down') { if (f.t > (f.stay ?? 1.1)) { f.stage = 'up'; f.t = 0; } } else { f.phi = 1.48 * (1 - ease(clamp(f.t / 1.3, 0, 1))); if (f.t >= 1.3) { this.fall = null; this.vel = [0, 0]; this.shift = [0, 0]; this.dip = 0; this.place(); this.swing = null; this.events.push({ t: this.t, type: 'got_up' }); return this.pose(dt, 0, this.moves(0), false), this; } }
      const k = Math.min(1, f.phi / 1), brace = { shoulder_pitch: 55, shoulder_roll: 25, elbow: 60, hip_pitch: 32, knee: 55, ankle_pitch: 10 }; for (let i = 0; i < q.length; i++) { const j = m.joints[i], n = j.name.replace(/^[lr]_/, ''); if (!j.locked) q[i] += (clamp((brace[n] || 0) * RAD * k, j.min, j.max) - q[i]) * Math.min(1, dt * 8); }
      if (f.stage === 'tip') { this.pos[0] += this.vel[0] * dt * 0.5; this.pos[1] += this.vel[1] * dt * 0.5; } const ax = [-Math.sin(f.dir), Math.cos(f.dir), 0], T = R.rotAxis(ax, f.phi), h = this.leg - 0.02, b = { R: R.mul(T, R.rotZ(this.yaw)), p: [this.pos[0] + Math.cos(f.dir) * Math.sin(f.phi) * h * 0.6, this.pos[1] + Math.sin(f.dir) * Math.sin(f.phi) * h * 0.6, 0] }; let X = R.forward(m, q, b), low = Infinity; for (const x of X) low = Math.min(low, x.p[2]); b.p[2] = this.gz + 0.07 - low; this.base = b; this.X = R.forward(m, q, b); this.com = R.com(m, this.X).c; return this;
    }
    /** The same picture format the physics records, so the view, replay and videos treat both alike. */
    frame() {
      const g = this.gz, b = this.base, c = this.com || b.p, poly = [], sh = (p) => [p[0], p[1], p[2] - g]; if (!this.fall && this.air?.stage !== 'fly') for (const s of SIDES) if (this.feet[s].up < 0.01) { const f = this.feet[s], d = this.model.dims, C = Math.cos(f.yaw), S = Math.sin(f.yaw); for (const [u, v] of [[d.footLen - d.heel, 1], [-d.heel, 1], [-d.heel, -1], [d.footLen - d.heel, -1]]) poly.push([f.x + C * u - S * v * d.footW * 0.5, f.y + S * u + C * v * d.footW * 0.5]); }
      return { t: this.t, q: Float64Array.from(this.q), base: { R: b.R.slice(), p: sh(b.p) }, e: [0, 0], com: sh(c), zmp: [c[0] - this.lean[0] * c[2] * 0.3, c[1] - this.lean[1] * c[2] * 0.3], capture: [c[0] + this.vel[0] * 0.3, c[1] + this.vel[1] * 0.3], poly: hull(poly), tauRatio: this.ratio.slice(), grip: { ...this.grip }, object: null, push: null, fallen: Boolean(this.fall), battery: this.battery, gz: g, carry: null };
    }
    /** Carry on from where the physics left the robot, and give it back afterwards. */
    static from(env, o = {}) { const w = env.world, y = Math.atan2(w.base.R[3], w.base.R[0]), b = new LiveBody(env.params, { x: w.base.p[0], y: w.base.p[1], heading: y, terrain: env.outdoor || FLAT, ...o }); b.t = w.t; for (const s of SIDES) if (w.contacts[s].on) Object.assign(b.feet[s], { x: w.contacts[s].x, y: w.contacts[s].y, yaw: w.contacts[s].yaw }); b.energy = w.model.battery.tethered ? 0 : w.model.battery.wh - w.batteryWh; return b; }
    into(env) { const w = env.world, m = w.model, h = m.dims.hw / 2; if (this.fall || this.air) { this.fall = null; this.air = null; this.lift = 0; this.pitch = 0; } this.place(); w.t = Math.round(this.t * 100) / 100; w.fall = null; for (const s of SIDES) { const k = s === 'l' ? 1 : -1; w.contacts[s] = { on: true, x: this.pos[0] - Math.sin(this.yaw) * k * h, y: this.pos[1] + Math.cos(this.yaw) * k * h, yaw: this.yaw }; } w.standPose(); w.q.set(w.qT); for (const a of ['qd', 'qdd', 'sat']) w[a].fill(0); w.e = [0, 0]; w.ed = [0, 0]; w.comPrev = null; w.place(); w.analyze(); w.energyWh += this.energy; if (!m.battery.tethered) w.batteryWh = Math.max(0, m.battery.wh - this.energy); env.gz = env.terrain.heightAt(...this.pos); if (env.outdoor) env.noteVisits(); env.score = env.taskScore(); }
  }
  function hull(p) { if (p.length < 3) return p; p = p.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); const x = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), half = (l) => { const h = []; for (const q of l) { while (h.length > 1 && x(h.at(-2), h.at(-1), q) <= 0) h.pop(); h.push(q); } h.pop(); return h; }; return [...half(p), ...half(p.slice().reverse())]; }

  // ---------- Several actions at once, for agents ----------
  const LEGS = new Set(['walk', 'turn', 'walk_to', 'run', 'run_to', 'follow_path', 'go_to', 'jump', 'backflip', 'frontflip', 'move_pelvis', 'lift_foot', 'lower_foot', 'dance', 'wait']), num = (x, d) => (x == null || x === '' || !Number.isFinite(+x) ? d : +x);
  const oneOff = (name, joints, hold) => { const keys = [{ t: 0, j: joints }, { t: hold, j: joints }], js = Object.keys(joints); return { name, group: '', label: name, loop: false, hold: true, keys, joints: js, parts: partsOf(js), length: hold }; };
  function layerOf(a, model) { // A track for the arms, waist or head: [clip, seconds it lasts unless told].
    const type = String(a.type || a.gesture || '').toLowerCase(), hold = num(a.seconds ?? a.duration, null);
    if (type === 'gesture' || CLIPS[type]) { const c = CLIPS[type === 'gesture' ? String(a.name ?? a.gesture ?? '').toLowerCase() : type]; if (!c) return { error: `gesture must be one of: ${Object.keys(CLIPS).join(', ')}` }; return { clip: c, seconds: hold ?? (c.loop || c.hold ? 2 : null) }; }
    if (type === 'look') return { clip: oneOff('look', { neck_yaw: num(a.yaw, 0), neck_pitch: num(a.pitch, 0) }, 1), seconds: hold ?? 1.5 }; if (type === 'preset') { const p = R.PRESETS[String(a.name || '').toLowerCase()]; if (!p) return { error: `preset must be one of: ${Object.keys(R.PRESETS).join(', ')}` }; return { clip: oneOff(a.name, Object.keys(p).length ? p : { l_shoulder_pitch: 0, r_shoulder_pitch: 0 }, 1), seconds: hold ?? 1.5 }; }
    if (type === 'pose') { const j = a.joints || {}; for (const n of Object.keys(j)) { const d = model.joints[model.jIndex[n]]; if (!d) return { error: `unknown joint "${n}"` }; if (d.group === 'leg') return { error: `${n} is a leg joint; the legs follow walk, turn, crouch, jump and lift_foot` }; } if (!Object.keys(j).length) return { error: 'pose needs joints' }; return { clip: oneOff('pose', j, 1), seconds: hold ?? 1.5 }; } return null;
  }
  function parallel(env, act) {
    const w = env.world, m = w.model, notes = [], legs = [], layers = new Layers(), t0 = w.t; let list = act.tracks || act.actions; if (!Array.isArray(list) || !list.length) return { ok: false, error: 'parallel needs tracks: a list of actions with an optional start time, e.g. {"type":"parallel","tracks":[{"type":"walk","distance":2},{"type":"wave","at":0.5},{"type":"look","yaw":40}]}' }; if (list.length > 40) return { ok: false, error: 'parallel takes at most 40 tracks' }; if (w.fall) return { ok: false, error: `the robot has fallen (${w.fall.reason}); use get_up` };
    const plan = []; for (const [i, raw] of list.entries()) { let a = typeof raw === 'string' ? R.parse(raw) : raw; if (a && a.error && typeof raw === 'string' && CLIPS[raw.trim().toLowerCase()]) a = { type: raw.trim().toLowerCase() }; if (a && a.action) { const inner = typeof a.action === 'string' ? (CLIPS[a.action] ? { type: a.action } : R.parse(a.action)) : a.action; a = { ...inner, at: a.at, seconds: a.seconds ?? inner?.seconds }; } if (!a || a.error || !a.type) return { ok: false, error: `track ${i + 1}: ${a?.error || 'needs a type'}` };
      const at = clamp(num(a.at, 0), 0, 60), type = String(a.type).toLowerCase(), L = layerOf(a, m); if (L?.error) return { ok: false, error: `track ${i + 1}: ${L.error}` }; if (L) { plan.push({ at, L, a }); continue; } if (type === 'grip' || type === 'release') { plan.push({ at, hand: a }); continue; } if (type === 'face' || type === 'set') { plan.push({ at, now: a }); continue; } if (!LEGS.has(type)) return { ok: false, error: `track ${i + 1}: ${type} cannot run alongside others. The legs take ${[...LEGS].join(', ')}; arms, waist and head take gestures (${Object.keys(CLIPS).join(', ')}), pose, preset and look.` }; legs.push({ at, a: { ...a, type } }); }
    legs.sort((a, b) => a.at - b.at); // Leg moves that belong together become one: walking while turning, jumping forward while turning.
    for (let i = 0; i < legs.length - 1;) { const A = legs[i], B = legs[i + 1], flat = (x) => (x.type === 'turn' ? { type: 'walk', distance: 0, turn: num(x.degrees ?? x.angle ?? x.turn, 0), lateral: 0 } : x), a = flat(A.a), b = flat(B.a), near = B.at - A.at < 0.35; if (near && a.type === 'walk' && b.type === 'walk') { A.a = { ...a, distance: num(a.distance, 0) + num(b.distance, 0), turn: num(a.turn, 0) + num(b.turn, 0), lateral: num(a.lateral, 0) + num(b.lateral, 0) }; legs.splice(i + 1, 1); } else if (near && (a.type === 'jump' || b.type === 'jump') && (a.type === 'walk' || b.type === 'walk')) { const j = a.type === 'jump' ? a : b, k = a.type === 'jump' ? b : a; A.a = { ...j, forward_m: num(j.forward_m, 0) + num(k.distance, 0), turn_deg: num(j.turn_deg, 0) + num(k.turn, 0) }; legs.splice(i + 1, 1); } else i++; }
    for (const p of plan) if (p.L) { const it = layers.play(p.L.clip, { at: t0 + p.at, speed: clamp(num(p.a.speed, 1), 0.25, 4), times: clamp(Math.round(num(p.a.repeat, 1)), 1, 30), until: p.L.seconds == null ? null : t0 + p.at + p.L.seconds }); if (p.L.clip.loop) it.repeat = true; }
    const clean = Float64Array.from(w.qT), sent = Float64Array.from(w.qT), upper = m.joints.map((j) => j.group !== 'leg'), hands = plan.filter((p) => p.hand).map((p) => ({ ...p, from: null })), nowish = plan.filter((p) => p.now);
    w.overlay = (qT, t) => { for (let i = 0; i < qT.length; i++) if (upper[i]) { if (qT[i] !== sent[i]) clean[i] = qT[i]; qT[i] = clean[i]; } layers.apply(qT, m, t); for (const h of hands) { const u = (t - t0 - h.at) / 0.35; if (u < 0 || h.done) continue; const s = String(h.hand.hand || 'both').toLowerCase(), who = s === 'both' ? SIDES : [s[0] === 'l' ? 'l' : 'r']; for (const k of who) w.grip[k] = h.hand.type === 'grip' ? Math.max(w.grip[k], clamp(u, 0, 1)) : Math.min(w.grip[k], 1 - clamp(u, 0, 1)); if (u >= 1) { h.done = true; if (h.hand.type === 'grip') for (const k of who) { const n = w.tryGrasp(k); if (n) notes.push(n); } else { for (const k of who) w.holding[k] = false; if (!w.holding.l && !w.holding.r) w.dropObject('released'); } } } for (const n of nowish) if (!n.done && t >= t0 + n.at) { n.done = true; env.applyParams(n.now.type === 'face' ? { expression: n.now.expression } : { [n.now.param]: n.now.value }); } for (let i = 0; i < qT.length; i++) if (upper[i]) sent[i] = qT[i]; };
    const results = []; let ok = true, error; const wait = (s) => { while (s > 0.02 && !w.fall) { const n = Math.min(30, s); R.ACTIONS.wait(env, { seconds: n }); s -= n; } };
    try { for (const l of legs) { const late = w.t - t0 - l.at; if (late < -0.02) wait(-late); else if (late > 0.3) notes.push(`${l.a.type} was due at ${l.at} s but the legs were busy; it started at ${Math.round((w.t - t0) * 10) / 10} s`); if (w.fall) break; const from = w.t, { observation, ...r } = R.ACTIONS[l.a.type](env, l.a) || {}; results.push({ type: l.a.type, started_s: Math.round((from - t0) * 100) / 100, ended_s: Math.round((w.t - t0) * 100) / 100, ...r }); if (r.ok === false) { ok = false; error = `${l.a.type}: ${r.error}`; break; } if (env.world !== w) break; } const end = Math.max(0, ...layers.items.map((o) => o.end + o.fade - t0), ...hands.map((h) => h.at + 0.5)); if (ok) wait(end - (w.t - t0)); } finally { w.overlay = null; }
    return { ok, error, legs: results, gestures: layers.items.map((o) => ({ name: o.c.name, parts: o.c.parts, from_s: Math.round((o.at - t0) * 100) / 100, to_s: Math.round((o.end - t0) * 100) / 100 })), sim_time_s: Math.round((w.t - t0) * 100) / 100, warnings: notes.length ? notes : undefined, fallen: w.fall?.reason };
  }
  R.ACTIONS.parallel = parallel; R.ACTIONS.gesture = (env, a) => parallel(env, { tracks: [{ ...a, type: 'gesture', name: a.name }] });
  root.Motion = { CLIPS, BODY, Layers, LiveBody, parallel, hull, partsOf, FLAT, LIST: [...Object.values(BODY), ...Object.values(CLIPS)].filter((c) => c.group) };
})(typeof window === 'undefined' ? globalThis : window);
