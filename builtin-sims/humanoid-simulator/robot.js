/* Humanoid Simulator: the robot itself. Design parameters, body model, balance and walking
   (100 Hz), full rigid-body jumps and flips (1 kHz), the outdoor world, tasks and scoring, and the
   list of shapes that draws a robot. No page or 3D library in here, so Node can test it.

   Short local names come from an earlier compressed build; the names other files use are given to
   window.Robot at the end. */
(function (root) {
  'use strict'; 
  // Gains for turning in the air: found by search, landing 9 of 9 test jumps (15 to 35 cm, 45 to 90 degrees).
  const TW = [9.6016, 10.3108, 13.5387, 0.0154, 0.958, 0.1041, 0.0081];
  var P = (e, t, s) => e < t ? t : e > s ? s : e, oo = (e, t, s) => e + (t - e) * s, rt = Math.PI / 180, as = (e, t = 3) => {
    let s = 10 ** t;
    return Math.round(e * s) / s;
  };
  var $t = (e, t) => [e[0] + t[0], e[1] + t[1], e[2] + t[2]], St = (e, t) => [e[0] - t[0], e[1] - t[1], e[2] - t[2]], vt = (e, t) => [e[0] * t, e[1] * t, e[2] * t], It = (e, t) => e[0] * t[0] + e[1] * t[1] + e[2] * t[2], Xt = (e, t) => [e[1] * t[2] - e[2] * t[1], e[2] * t[0] - e[0] * t[2], e[0] * t[1] - e[1] * t[0]], Zt = (e) => Math.hypot(e[0], e[1], e[2]), is = (e) => {
    let t = Zt(e) || 1;
    return [e[0] / t, e[1] / t, e[2] / t];
  }, ls = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];
  function re(e, t) {
    let [s, o, r] = e, n = Math.cos(t), a = Math.sin(t), i = 1 - n;
    return [s * s * i + n, s * o * i - r * a, s * r * i + o * a, o * s * i + r * a, o * o * i + n, o * r * i - s * a, r * s * i - o * a, r * o * i + s * a, r * r * i + n];
  }
  var Kt = (e) => re([0, 0, 1], e);
  function Jt(e, t) {
    let s = new Array(9);
    for (let o = 0; o < 3; o++) for (let r = 0; r < 3; r++) s[o * 3 + r] = e[o * 3] * t[r] + e[o * 3 + 1] * t[3 + r] + e[o * 3 + 2] * t[6 + r];
    return s;
  }
  var Ct = (e, t) => [e[0] * t[0] + e[1] * t[1] + e[2] * t[2], e[3] * t[0] + e[4] * t[1] + e[5] * t[2], e[6] * t[0] + e[7] * t[1] + e[8] * t[2]], ye = (e) => [e[0], e[3], e[6], e[1], e[4], e[7], e[2], e[5], e[8]];
  var cs = (e, t) => ({ R: Jt(e.R, t.R), p: $t(e.p, Ct(e.R, t.p)) }), nn = (e) => {
    let t = ye(e.R);
    return { R: t, p: vt(Ct(t, e.p), -1) };
  }, ne = (e, t) => $t(e.p, Ct(e.R, t));
  function hs(e, t) {
    let s = Jt(t, ye(e)), o = [s[7] - s[5], s[2] - s[6], s[3] - s[1]], r = Zt(o) / 2, n = (s[0] + s[4] + s[8] - 1) / 2, a = Math.atan2(r, n);
    return r < 1e-9 ? [0, 0, 0] : vt(o, a / (2 * r));
  }
  var Et = (e) => Math.atan2(e[3], e[0]), mo = (e) => Math.acos(P(e[8], -1, 1));
  function rn(e, t, s) {
    let o = e.slice(), r = t.slice();
    for (let n = 0; n < s; n++) {
      let a = n;
      for (let l = n + 1; l < s; l++) Math.abs(o[l * s + n]) > Math.abs(o[a * s + n]) && (a = l);
      if (a !== n) {
        for (let l = 0; l < s; l++) [o[n * s + l], o[a * s + l]] = [o[a * s + l], o[n * s + l]];
        [r[n], r[a]] = [r[a], r[n]];
      }
      let i = o[n * s + n] || 1e-12;
      for (let l = n + 1; l < s; l++) {
        let c = o[l * s + n] / i;
        if (c) {
          for (let u = n; u < s; u++) o[l * s + u] -= c * o[n * s + u];
          r[l] -= c * r[n];
        }
      }
    }
    for (let n = s - 1; n >= 0; n--) {
      let a = r[n];
      for (let i = n + 1; i < s; i++) a -= o[n * s + i] * r[i];
      r[n] = a / (o[n * s + n] || 1e-12);
    }
    return r;
  }
  function Oo(e) {
    let t = e.slice().sort((n, a) => n[0] - a[0] || n[1] - a[1]);
    if (t.length < 3) return t;
    let s = (n, a, i) => (a[0] - n[0]) * (i[1] - n[1]) - (a[1] - n[1]) * (i[0] - n[0]), o = [];
    for (let n of t) {
      for (; o.length >= 2 && s(o[o.length - 2], o[o.length - 1], n) <= 0; ) o.pop();
      o.push(n);
    }
    let r = [];
    for (let n = t.length - 1; n >= 0; n--) {
      let a = t[n];
      for (; r.length >= 2 && s(r[r.length - 2], r[r.length - 1], a) <= 0; ) r.pop();
      r.push(a);
    }
    return o.slice(0, -1).concat(r.slice(0, -1));
  }
  function go(e, t) {
    if (!e.length) return -1;
    if (e.length < 3) {
      let n = e[0], a = e[e.length - 1];
      return -sn(n, a, t);
    }
    let s = true, o = 1 / 0, r = 1 / 0;
    for (let n = 0; n < e.length; n++) {
      let a = e[n], i = e[(n + 1) % e.length], l = i[0] - a[0], c = i[1] - a[1], u = Math.hypot(l, c) || 1e-9, d = (l * (t[1] - a[1]) - c * (t[0] - a[0])) / u;
      d < 0 && (s = false), o = Math.min(o, d), r = Math.min(r, sn(a, i, t));
    }
    return s ? o : -r;
  }
  function sn(e, t, s) {
    let o = t[0] - e[0], r = t[1] - e[1], n = o * o + r * r, a = n ? P(((s[0] - e[0]) * o + (s[1] - e[1]) * r) / n, 0, 1) : 0;
    return Math.hypot(s[0] - e[0] - a * o, s[1] - e[1] - a * r);
  }
  function Po(e, t) {
    if (go(e, t) >= 0) return t.slice();
    let s = null, o = 1 / 0, r = e.length;
    for (let n = 0; n < r; n++) {
      let a = e[n], i = e[(n + 1) % r], l = i[0] - a[0], c = i[1] - a[1], u = l * l + c * c, d = u ? P(((t[0] - a[0]) * l + (t[1] - a[1]) * c) / u, 0, 1) : 0, f = [a[0] + d * l, a[1] + d * c], p = Math.hypot(t[0] - f[0], t[1] - f[1]);
      p < o && (o = p, s = f);
    }
    return s || t.slice();
  }
  function an(e, t) {
    if (e.length < 3 || t <= 0) return e;
    let s = e.reduce((o, r) => [o[0] + r[0] / e.length, o[1] + r[1] / e.length], [0, 0]);
    return e.map((o) => {
      let r = o[0] - s[0], n = o[1] - s[1], a = Math.hypot(r, n) || 1, i = Math.max(0.05, (a - t) / a);
      return [s[0] + r * i, s[1] + n * i];
    });
  }
  function Ke(e) {
    let t = function() {
      e |= 0, e = e + 1831565813 | 0;
      let s = Math.imul(e ^ e >>> 15, 1 | e);
      return s = s + Math.imul(s ^ s >>> 7, 61 | s) ^ s, ((s ^ s >>> 14) >>> 0) / 4294967296;
    };
    return t.getState = () => e, t.setState = (s) => {
      e = s;
    }, t;
  }
  var ue = (e) => {
    let t = Math.max(1e-9, e());
    return Math.sqrt(-2 * Math.log(t)) * Math.cos(2 * Math.PI * e());
  }, Le = (e) => {
    let t = P(e, 0, 1);
    return t * t * t * (10 - 15 * t + 6 * t * t);
  };
  var ge = { white: "#eef0f2", ivory: "#ece4d2", silver: "#b9bec5", graphite: "#43484f", black: "#1b1d21", gunmetal: "#5b6168", orange: "#ef7a2a", red: "#d33a32", yellow: "#efc12f", teal: "#1fa39a", blue: "#2f6fd6", navy: "#1e2f57", olive: "#6e7445", sand: "#c9b38a", pink: "#e58fb0", purple: "#7b52c7", mint: "#8fd9bd", copper: "#b8734a" }, us = { cyan: "#3df2ff", amber: "#ffb238", white: "#f4f7ff", green: "#4dff8a", red: "#ff4a4a", violet: "#b98cff", pink: "#ff7ad1", blue: "#4f8dff" }, He = { servo: { label: "geared servo", torque_density: 15, speed: 5.5, eta: 0.55, km: 1.2, note: "cheap, weak, inefficient" }, harmonic: { label: "BLDC + harmonic drive", torque_density: 70, speed: 4, eta: 0.7, km: 6, note: "strong and precise, slow, not backdrivable" }, qdd: { label: "quasi-direct-drive BLDC", torque_density: 50, speed: 20, eta: 0.85, km: 2.2, note: "fast and backdrivable, costly to hold still" }, cycloidal: { label: "BLDC + cycloidal", torque_density: 60, speed: 7, eta: 0.8, km: 4.5, note: "robust middle ground" }, linear: { label: "ball-screw linear + linkage", torque_density: 85, speed: 5, eta: 0.8, km: 5, note: "very strong, limited speed" }, hydraulic: { label: "hydraulic", torque_density: 120, speed: 9, eta: 0.4, km: 0, note: "strongest; needs a 6 kg pump that draws 250 W idle" } }, Do = { aluminum: { label: "7075 aluminium tube", density: 2810, wall: 0.1 }, steel: { label: "4130 steel tube", density: 7850, wall: 0.06 }, titanium: { label: "titanium tube", density: 4430, wall: 0.07 }, carbon: { label: "carbon-fibre tube", density: 1600, wall: 0.1 }, magnesium: { label: "magnesium alloy", density: 1800, wall: 0.12 }, nylon: { label: "3D-printed nylon", density: 1150, wall: 0.35 } }, Wo = { none: { label: "no shell (exposed frame)", areal: 0 }, abs: { label: "ABS plastic", areal: 2.6 }, aluminum: { label: "aluminium panels", areal: 4.5 }, carbon: { label: "carbon-fibre panels", areal: 2 }, fabric: { label: "soft fabric over foam", areal: 1.1 }, armor: { label: "steel armour", areal: 13 } }, Ho = { li_ion: { label: "Li-ion NMC", density: 170 }, lifepo4: { label: "LiFePO₄", density: 120 }, li_polymer: { label: "Li-polymer", density: 190 }, solid_state: { label: "solid-state (emerging)", density: 280 }, tethered: { label: "power tether (no battery, 5 m cable)", density: 0 } }, so = { parallel_gripper: { label: "two-finger parallel gripper", mass: 0.45, mu: 0.6, faces: 2, open: 0.11 }, three_finger: { label: "three-finger hand", mass: 0.6, mu: 0.75, faces: 2.3, open: 0.13 }, five_finger: { label: "five-finger dexterous hand", mass: 0.8, mu: 0.85, faces: 2.6, open: 0.12 }, hook: { label: "hook (handles only)", mass: 0.25, mu: 0.5, faces: 0, open: 0.05 }, none: { label: "no hand (end cap)", mass: 0.08, mu: 0, faces: 0, open: 0 } }, Je = { none: { mass: 0, power: 0, noise: null, compute: 0 }, mono: { mass: 0.06, power: 2, noise: 0.05, compute: 1 }, stereo: { mass: 0.15, power: 4, noise: 0.02, compute: 2 }, stereo_depth: { mass: 0.25, power: 6, noise: 8e-3, compute: 2 }, ring_360: { mass: 0.6, power: 14, noise: 0.012, compute: 3 } }, no = { microcontroller: { mass: 0.15, power: 4, level: 1 }, embedded_gpu: { mass: 0.6, power: 30, level: 2 }, workstation_gpu: { mass: 3.5, power: 320, level: 3 } }, Uo = { none: { mass: 0, power: 0, margin: null }, mems: { mass: 0.02, power: 0.5, margin: 0.015 }, tactical: { mass: 0.35, power: 6, margin: 4e-3 } }, Ut = (e, t, s, o, r, n, a, i = {}) => ({ name: e, group: t, type: "number", min: s, max: o, default: r, unit: n, description: a, ...i }), se = (e, t, s, o, r, n = {}) => ({ name: e, group: t, type: "choice", options: s, default: o, description: r, ...n }), yo = (e, t, s, o, r = {}) => ({ name: e, group: t, type: "bool", default: s, description: o, ...r }), ro = ["frame", "joint_limits", "actuators", "hands", "sensors", "power", "shell", "face", "gait", "scene"], Bo = { frame: "Frame & proportions", joint_limits: "Joint limits", actuators: "Actuators", hands: "Hands", sensors: "Sensors & compute", power: "Battery", shell: "Outer shell", face: "Head & face plate", gait: "Gait controller", scene: "Scene" }, _e = [Ut("height_m", "frame", 1, 2.1, 1.62, "m", "Standing height, sole to top of head.", { step: 0.01 }), Ut("leg_ratio", "frame", 0.4, 0.56, 0.47, "× height", "Hip-joint height as a fraction of total height.", { step: 5e-3 }), Ut("arm_ratio", "frame", 0.3, 0.48, 0.37, "× height", "Shoulder-to-wrist length as a fraction of height.", { step: 5e-3 }), Ut("shoulder_width_ratio", "frame", 0.16, 0.32, 0.23, "× height", "Distance between the shoulder joints.", { step: 5e-3 }), Ut("hip_width_ratio", "frame", 0.09, 0.2, 0.12, "× height", "Distance between the hip joints (stance width).", { step: 5e-3 }), Ut("foot_length_ratio", "frame", 0.12, 0.2, 0.15, "× height", "Sole length. Bigger feet make a bigger support polygon.", { step: 5e-3 }), Ut("foot_width_ratio", "frame", 0.045, 0.09, 0.06, "× height", "Sole width.", { step: 25e-4 }), Ut("head_scale", "frame", 0.75, 1.35, 1, "×", "Head size.", { step: 0.01 }), Ut("limb_thickness", "frame", 0.7, 1.5, 1, "×", "Tube and limb thickness. Thicker tubes weigh more.", { step: 0.01 }), se("frame_material", "frame", Object.keys(Do), "aluminum", "Structural tube material (sets frame mass)."), Ut("hip_flex_max_deg", "joint_limits", 60, 130, 115, "°", "How far the thigh can swing forward."), Ut("hip_ext_max_deg", "joint_limits", 10, 40, 25, "°", "How far the thigh can swing back."), Ut("hip_abduct_max_deg", "joint_limits", 15, 60, 40, "°", "Sideways leg swing."), Ut("knee_max_deg", "joint_limits", 90, 160, 140, "°", "Knee flexion range."), Ut("ankle_pitch_max_deg", "joint_limits", 20, 50, 35, "°", "Ankle up/down range."), Ut("ankle_roll_max_deg", "joint_limits", 10, 35, 20, "°", "Ankle side-tilt range."), Ut("shoulder_flex_max_deg", "joint_limits", 90, 200, 180, "°", "How far the arm lifts forward and up."), Ut("elbow_max_deg", "joint_limits", 90, 160, 145, "°", "Elbow flexion range."), Ut("waist_yaw_max_deg", "joint_limits", 0, 90, 45, "°", "Torso twist range (0 locks the joint)."), Ut("waist_pitch_max_deg", "joint_limits", 0, 70, 35, "°", "Forward bend range (0 locks the joint)."), Ut("neck_yaw_max_deg", "joint_limits", 20, 120, 80, "°", "Head turn range."), se("leg_actuator", "actuators", Object.keys(He), "harmonic", "Actuator family for hips, knees and ankles."), Ut("leg_actuator_kg", "actuators", 0.3, 4.5, 1.9, "kg", "Mass of the big leg actuators (hip pitch, knee). Others scale from it. Torque grows with mass.", { step: 0.05 }), se("arm_actuator", "actuators", Object.keys(He), "harmonic", "Actuator family for shoulders, elbows and wrists."), Ut("arm_actuator_kg", "actuators", 0.15, 3, 0.75, "kg", "Mass of the shoulder-pitch actuator; others scale from it.", { step: 0.05 }), se("torso_actuator", "actuators", Object.keys(He), "harmonic", "Actuator family for waist and neck."), Ut("torso_actuator_kg", "actuators", 0.3, 4, 1.4, "kg", "Mass of the waist-pitch actuator.", { step: 0.05 }), se("hand_type", "hands", Object.keys(so), "three_finger", "End effector on both arms."), Ut("grip_force_n", "hands", 10, 400, 120, "N", "Maximum squeeze force of each hand."), Ut("hand_scale", "hands", 0.8, 1.35, 1, "×", "Hand size (sets how wide it opens).", { step: 0.01 }), yo("fingertip_tactile", "hands", false, "Tactile fingertips: better grip control (+15% usable grip)."), yo("wrist_force_sensors", "hands", false, "Wrist force/torque sensors: hands feel load and slip."), se("head_cameras", "sensors", Object.keys(Je), "stereo_depth", "Head cameras. Sets how well the robot perceives objects (none: it sees nothing)."), yo("lidar", "sensors", false, "Lidar puck on the head: sharper perception of far targets."), se("imu", "sensors", Object.keys(Uo), "mems", "Inertial sensor. Without one there is no active balance; better ones keep more margin."), yo("foot_force_sensors", "sensors", true, "Force sensors in the soles: more precise centre-of-pressure control."), se("compute", "sensors", Object.keys(no), "embedded_gpu", "Onboard computer. Cameras need enough compute to be useful."), se("battery_chemistry", "power", Object.keys(Ho), "li_ion", "Battery type."), Ut("battery_wh", "power", 100, 5e3, 1500, "Wh", "Battery capacity (sets battery mass).", { step: 10 }), se("battery_location", "power", ["back", "chest", "pelvis", "shins"], "back", "Where the battery sits (moves the centre of mass)."), se("shell_material", "shell", Object.keys(Wo), "abs", "Outer shell material."), se("shell_style", "shell", ["sleek", "industrial", "armored", "retro", "organic"], "sleek", "Shape language of the shell."), se("shell_color", "shell", Object.keys(ge), "white", "Main shell colour.", { swatch: ge }), se("accent_color", "shell", Object.keys(ge), "orange", "Accent panels and trim.", { swatch: ge }), se("joint_color", "shell", Object.keys(ge), "graphite", "Actuator housings and exposed frame.", { swatch: ge }), se("finish", "shell", ["matte", "satin", "gloss", "metallic"], "satin", "Surface finish."), se("head_shape", "face", ["rounded", "boxy", "helmet", "dome", "slim"], "rounded", "Head shape."), se("face_style", "face", ["visor", "screen", "lens_eyes", "sculpted", "minimal", "none"], "visor", "Face plate."), se("face_color", "face", Object.keys(ge), "black", "Face plate colour (sculpted and minimal plates).", { swatch: ge }), se("eye_color", "face", Object.keys(us), "cyan", "LED eye colour.", { swatch: us }), se("eye_shape", "face", ["round", "oval", "bar", "arc", "dot", "pixel"], "round", "LED eye shape."), se("expression", "face", ["neutral", "happy", "curious", "focused", "surprised", "sad", "sleepy", "determined"], "neutral", "What the face plate shows (live).", { live: true }), Ut("step_length", "gait", 0.05, 0.6, 0.22, "m", "Forward distance per step.", { step: 0.01 }), Ut("step_height", "gait", 0.02, 0.2, 0.06, "m", "Swing-foot clearance.", { step: 5e-3 }), Ut("step_time", "gait", 0.3, 1.5, 0.75, "s", "Time per step.", { step: 0.01 }), Ut("double_support", "gait", 0.05, 0.5, 0.25, "× step", "Share of each step with both feet down.", { step: 0.01 }), yo("auto_sway", "gait", true, "Pick the sideways sway that puts the zero-moment point over the stance foot (linear inverted pendulum)."), Ut("lateral_sway", "gait", 0, 0.15, 0.05, "m", "Sideways pelvis sway when auto_sway is off.", { step: 5e-3 }), Ut("crouch", "gait", 0, 0.3, 0.06, "× leg", "How far the pelvis drops while walking, as a share of leg length (bent knees keep the legs out of their straight-knee singularity).", { step: 0.01 }), Ut("arm_swing", "gait", 0, 1, 0.3, "×", "Counter-swing of the arms.", { step: 0.05 }), se("lighting", "scene", ["studio", "daylight", "lab", "dramatic", "night"], "studio", "Lighting preset."), se("camera", "scene", ["three_quarter", "front", "side", "back", "top", "face", "wide", "chase", "overhead"], "three_quarter", "Camera preset (chase and overhead suit the outdoor world)."), yo("show_physics", "scene", true, "Overlay: centre of mass, support polygon, zero-moment point, capture point and torque heat.")], _o = Object.fromEntries(_e.map((e) => [e.name, e]));
  var bo = /* @__PURE__ */ new Set(["expression", "lighting", "camera", "show_physics"]), na = new Set(_e.filter((e) => e.group === "gait").map((e) => e.name)), ds = () => Object.fromEntries(_e.map((e) => [e.name, e.default]));
  function Is(e, t) {
    if (e.type === "number") {
      let o = typeof t == "string" ? Number(t) : t;
      if (typeof o != "number" || !Number.isFinite(o)) return { error: `${e.name} needs a number ${e.min}..${e.max}` };
      let r = P(o, e.min, e.max);
      return { value: Math.round(r * 1e4) / 1e4, warning: r !== o ? `${e.name} clamped to ${r}` : void 0 };
    }
    if (e.type === "bool") return typeof t == "boolean" ? { value: t } : t === "true" || t === "on" || t === 1 || t === "1" ? { value: true } : t === "false" || t === "off" || t === 0 || t === "0" ? { value: false } : { error: `${e.name} needs true or false` };
    let s = String(t).trim().toLowerCase().replace(/[\s-]+/g, "_");
    return e.options.includes(s) ? { value: s } : { error: `${e.name} must be one of: ${e.options.join(", ")}` };
  }
  function qs(e, t, s) {
    let o = { ...t }, r = (n) => n[Math.floor(e() * n.length)];
    for (let n of _e) if (!(s && s !== "all" && n.group !== s) && !(!s && (n.group === "scene" || n.group === "gait" || n.group === "joint_limits")) && n.name !== "expression") if (n.type === "number") {
      let a = 0.5 + (e() - 0.5) * (e() < 0.8 ? 0.7 : 1), i = n.min + (n.max - n.min) * a, l = n.step || 1;
      o[n.name] = Math.round(i / l) * l, o[n.name] = Math.round(o[n.name] * 1e4) / 1e4;
    } else n.type === "bool" ? o[n.name] = e() < 0.5 : o[n.name] = r(n.options);
    if (!s || s === "all" || s === "actuators") {
      for (let n of ["leg_actuator", "arm_actuator", "torso_actuator"]) o[n] === "hydraulic" && e() < 0.7 && (o[n] = "cycloidal");
      o.leg_actuator === "servo" && e() < 0.7 && (o.leg_actuator = "qdd");
    }
    return (!s || s === "all" || s === "sensors") && o.imu === "none" && e() < 0.8 && (o.imu = "mems"), (!s || s === "all" || s === "power") && o.battery_chemistry === "tethered" && e() < 0.7 && (o.battery_chemistry = "li_ion"), (!s || s === "all" || s === "hands") && (o.hand_type === "none" || o.hand_type === "hook") && e() < 0.7 && (o.hand_type = "parallel_gripper"), (!s || s === "all" || s === "shell") && o.accent_color === o.shell_color && (o.accent_color = o.shell_color === "orange" ? "teal" : "orange"), o;
  }
  var qt = 9.81, Go = [1, 0, 0], Ve = [0, 1, 0], wo = [0, 0, 1], Ce = (e) => [-e[0], -e[1], -e[2]];
  function Ls(e) {
    let t = e.height_m, s = t / 1.62, o = e.limb_thickness, r = e.leg_ratio * t, n = Math.max(0.04, 0.045 * t), a = 0.49 * (r - n), i = r - n - a, l = 0.125 * t * e.head_scale, c = 0.035 * t, u = t - r - c - l, d = 0.22 * u, f = u - d, p = e.shoulder_width_ratio * t, _ = e.hip_width_ratio * t, y = 0.53 * e.arm_ratio * t, m = 0.47 * e.arm_ratio * t, $ = 0.1 * t * e.hand_scale * (e.hand_type === "none" ? 0.35 : e.hand_type === "hook" ? 0.8 : 1), v = e.foot_length_ratio * t, I = e.foot_width_ratio * t, w = 0.3 * v, A = { H: t, s, lt: o, legLen: r, ankleH: n, thigh: a, shin: i, headH: l, neck: c, pelvisH: d, torso: f, sw: p, hw: _, ua: y, fa: m, handLen: $, footLen: v, footW: I, heel: w };
    A.r = { thigh: 0.062 * s * o, shin: 0.052 * s * o, ua: 0.046 * s * o, fa: 0.039 * s * o, torsoW: Math.max(p * 0.82, _ + 0.12 * s), torsoD: 0.21 * s * Math.sqrt(o), pelvisW: _ + 0.13 * s * o };
    let z = [], q = [], O = (j, D = -1) => (z.push({ name: j, parentJoint: D, masses: [], m: 0, com: [0, 0, 0] }), z.length - 1), H = O("pelvis"), S = (j, D) => {
      let J = e[`${j}_actuator`], nt = He[J], X = e[`${j}_actuator_kg`] * D;
      return { type: J, mass: X, tau: nt.torque_density * X, speed: nt.speed, eta: nt.eta, km: nt.km * X };
    }, U = (j, D, J, nt, X, kt, ut, gt = {}) => {
      let Tt = O(`${j}_link`, q.length), Ft = kt - X < 1e-6;
      return q.push({ name: j, parent: D, child: Tt, origin: J, axis: nt, min: X, max: kt, act: Ft ? null : ut, locked: Ft, ...gt }), Tt;
    }, B = (j) => j * rt, V = (j) => [-B(j[0]), B(j[1])], it = e.waist_pitch_max_deg, F = e.waist_yaw_max_deg, tt = U("waist_yaw", H, [0, 0, d], wo, -B(F), B(F), S("torso", 0.6), { group: "torso" });
    tt = U("waist_pitch", tt, [0, 0, 0], Ve, -B(it * 0.4), B(it), S("torso", 1), { group: "torso" });
    let mt = U("waist_roll", tt, [0, 0, 0], Ce(Go), -B(it * 0.5), B(it * 0.5), S("torso", 0.8), { group: "torso" });
    z[mt].name = "torso", tt = U("neck_yaw", mt, [0, 0, f + 0.01 * s], wo, -B(e.neck_yaw_max_deg), B(e.neck_yaw_max_deg), S("torso", 0.12), { group: "torso" });
    let ct = U("neck_pitch", tt, [0, 0, c], Ve, B(-40), B(50), S("torso", 0.15), { group: "torso" });
    z[ct].name = "head";
    let et = {};
    for (let [j, D] of [["l", 1], ["r", -1]]) {
      let J = D > 0 ? Go : Ce(Go), nt = D > 0 ? wo : Ce(wo);
      tt = U(`${j}_shoulder_pitch`, mt, [0, D * p / 2, f], Ce(Ve), B(-50), B(e.shoulder_flex_max_deg), S("arm", 1), { group: "arm", side: j }), tt = U(`${j}_shoulder_roll`, tt, [0, 0, 0], J, B(-12), B(170), S("arm", 0.85), { group: "arm", side: j });
      let X = U(`${j}_shoulder_yaw`, tt, [0, 0, 0], nt, B(-90), B(90), S("arm", 0.5), { group: "arm", side: j });
      z[X].name = `${j}_upper_arm`;
      let kt = U(`${j}_elbow`, X, [0, 0, -y], Ce(Ve), 0, B(e.elbow_max_deg), S("arm", 0.75), { group: "arm", side: j });
      z[kt].name = `${j}_forearm`, tt = U(`${j}_wrist_yaw`, kt, [0, 0, -m], nt, B(-90), B(90), S("arm", 0.3), { group: "arm", side: j });
      let ut = U(`${j}_wrist_pitch`, tt, [0, 0, 0], Ce(Ve), B(-70), B(70), S("arm", 0.3), { group: "arm", side: j });
      z[ut].name = `${j}_hand`, et[j] = { link: ut, grasp: [0, 0, -$ * 0.62] };
    }
    let at = {};
    for (let [j, D] of [["l", 1], ["r", -1]]) {
      let J = D > 0 ? Go : Ce(Go), nt = D > 0 ? wo : Ce(wo);
      tt = U(`${j}_hip_yaw`, H, [0, D * _ / 2, 0], nt, B(-30), B(45), S("leg", 0.45), { group: "leg", side: j }), tt = U(`${j}_hip_roll`, tt, [0, 0, 0], J, B(-15), B(e.hip_abduct_max_deg), S("leg", 0.8), { group: "leg", side: j });
      let X = U(`${j}_hip_pitch`, tt, [0, 0, 0], Ce(Ve), -B(e.hip_ext_max_deg), B(e.hip_flex_max_deg), S("leg", 1), { group: "leg", side: j });
      z[X].name = `${j}_thigh`;
      let kt = U(`${j}_knee`, X, [0, 0, -a], Ve, 0, B(e.knee_max_deg), S("leg", 1), { group: "leg", side: j });
      z[kt].name = `${j}_shin`, tt = U(`${j}_ankle_pitch`, kt, [0, 0, -i], Ce(Ve), ...V([e.ankle_pitch_max_deg, e.ankle_pitch_max_deg]), S("leg", 0.65), { group: "leg", side: j });
      let ut = U(`${j}_ankle_roll`, tt, [0, 0, 0], J, ...V([e.ankle_roll_max_deg, e.ankle_roll_max_deg]), S("leg", 0.4), { group: "leg", side: j });
      z[ut].name = `${j}_foot`, at[j] = { link: ut, sole: [v / 2 - w, 0, -n] };
    }
    let ht = Object.fromEntries(q.map((j, D) => [j.name, D])), pt = Object.fromEntries(z.map((j, D) => [j.name, D])), L = { frame: 0, actuators: 0, shell: 0, battery: 0, hands: 0, sensors: 0, compute: 0, electronics: 0, hydraulics: 0 }, ot = (j, D, J, nt) => {
      J <= 0 || (z[j].masses.push({ pos: D, m: J }), L[nt] += J);
    }, Q = Do[e.frame_material], dt = (j, D) => 2.2 * Q.density * Math.PI * (j * j - (j * (1 - Q.wall)) ** 2) * D, xt = (j) => 0.45 * j, bt = Wo[e.shell_material].areal * { sleek: 0.95, industrial: 0.55, armored: 1.15, retro: 0.85, organic: 1 }[e.shell_style], Mt = (j, D) => 2 * Math.PI * j * D;
    for (let j of ["l", "r"]) {
      let D = pt[`${j}_thigh`], J = pt[`${j}_shin`], nt = pt[`${j}_upper_arm`], X = pt[`${j}_forearm`];
      ot(D, [0, 0, -a / 2], dt(xt(A.r.thigh), a), "frame"), ot(J, [0, 0, -i / 2], dt(xt(A.r.shin), i), "frame"), ot(nt, [0, 0, -y / 2], dt(xt(A.r.ua), y), "frame"), ot(X, [0, 0, -m / 2], dt(xt(A.r.fa), m), "frame"), ot(D, [0, 0, -a / 2], bt * Mt(A.r.thigh, a), "shell"), ot(J, [0, 0, -i / 2], bt * Mt(A.r.shin, i), "shell"), ot(nt, [0, 0, -y / 2], bt * Mt(A.r.ua, y), "shell"), ot(X, [0, 0, -m / 2], bt * Mt(A.r.fa, m), "shell");
      let kt = at[j].link;
      ot(kt, [v / 2 - w, 0, -n * 0.6], 2.2 * Q.density * v * I * 6e-3 + 0.25 * s, "frame");
      let ut = so[e.hand_type];
      ot(et[j].link, [0, 0, -$ * 0.45], ut.mass * e.hand_scale * (0.7 + e.grip_force_n / 400), "hands"), e.battery_location === "shins" && ot(J, [0.035 * s, 0, -i * 0.42], 0, "battery");
    }
    ot(H, [0, 0, d * 0.4], dt(0.02 * s * o, _ + 0.12) * 2 + dt(0.02 * s * o, d) * 2, "frame"), ot(mt, [0, 0, f * 0.5], dt(0.019 * s * o, f) * 4 + dt(0.018 * s * o, p) * 2, "frame"), ot(ct, [0.01 * s, 0, l * 0.45], 0.35 * s, "frame");
    let Gt = A.r.torsoW, T = A.r.torsoD;
    ot(mt, [0, 0, f * 0.55], bt * 2 * (Gt + T) * f, "shell"), ot(H, [0, 0, d * 0.3], bt * 2 * (A.r.pelvisW + T) * d * 1.3, "shell"), ot(ct, [0, 0, l * 0.45], bt * 4 * Math.PI * (l * 0.5) ** 2 * 0.85, "shell");
    for (let j of q) j.act && ot(j.parent, j.origin.slice(), j.act.mass, "actuators");
    let W = Ho[e.battery_chemistry], C = W.density ? e.battery_wh / W.density : 0;
    if (C) if (e.battery_location === "back") ot(mt, [-(T / 2 + 0.05 * s), 0, f * 0.52], C, "battery");
    else if (e.battery_location === "chest") ot(mt, [0.02 * s, 0, f * 0.6], C, "battery");
    else if (e.battery_location === "pelvis") ot(H, [-0.02 * s, 0, d * 0.35], C, "battery");
    else for (let j of ["l", "r"]) ot(pt[`${j}_shin`], [0.04 * s, 0, -i * 0.42], C / 2, "battery");
    [e.leg_actuator, e.arm_actuator, e.torso_actuator].includes("hydraulic") && ot(mt, [-(T / 2 + 0.03), 0, f * 0.25], 6, "hydraulics");
    let ft = Je[e.head_cameras], K = Uo[e.imu], h = no[e.compute];
    ot(ct, [0.05 * s, 0, l * 0.5], ft.mass + (e.lidar ? 0.8 : 0) + 0.4, "sensors"), ot(mt, [0, 0, f * 0.4], K.mass + (e.foot_force_sensors ? 0.3 : 0) + (e.wrist_force_sensors ? 0.5 : 0) + (e.fingertip_tactile ? 0.15 : 0), "sensors"), ot(mt, [0.02, 0, f * 0.7], h.mass, "compute"), ot(mt, [0, 0, f * 0.45], 2.2 * s, "electronics");
    for (let j of z) j.m = j.masses.reduce((D, J) => D + J.m, 0), j.com = j.m ? vt(j.masses.reduce((D, J) => $t(D, vt(J.pos, J.m)), [0, 0, 0]), 1 / j.m) : [0, 0, 0];
    let x = z.reduce((j, D) => j + D.m, 0), g = z.map(() => []);
    q.forEach((j, D) => g[j.parent].push(D));
    let b = q.map((j) => {
      let D = [], J = [j.child];
      for (; J.length; ) {
        let nt = J.pop();
        D.push(nt);
        for (let X of g[nt]) J.push(q[X].child);
      }
      return D;
    }), M = (j) => {
      let D = [], J = j;
      for (; z[J].parentJoint >= 0; ) {
        let nt = z[J].parentJoint;
        D.unshift(nt), J = q[nt].parent;
      }
      return D;
    }, E = {};
    for (let j of ["l", "r"]) E[`${j}_leg`] = M(at[j].link), E[`${j}_arm`] = M(et[j].link).filter((D) => q[D].group === "arm"), E[`${j}_arm_waist`] = M(et[j].link);
    let R = ft.power + (e.lidar ? 8 : 0) + K.power + h.power + (e.foot_force_sensors ? 1 : 0) + (e.wrist_force_sensors ? 2 : 0) + 18 * s + (L.hydraulics ? 250 : 0);
    return { P: e, dims: A, links: z, joints: q, jIndex: ht, lIndex: pt, hands: et, feet: at, mass: x, breakdown: L, subtree: b, chains: E, battery: { wh: W.density ? e.battery_wh : 1 / 0, tethered: !W.density, mass: C }, basePower: R, hand: so[e.hand_type] };
  }
  function Yt(e, t, s) {
    let o = new Array(e.links.length);
    o[0] = s;
    let r = e.joints;
    for (let n = 0; n < r.length; n++) {
      let a = r[n], i = o[a.parent];
      o[a.child] = { R: Jt(i.R, re(a.axis, t[n])), p: ne(i, a.origin) };
    }
    return o;
  }
  var Cs = (e, t, s) => ne(t[e.joints[s].parent], e.joints[s].origin), Xo = (e, t, s) => Ct(t[e.joints[s].parent].R, e.joints[s].axis);
  function Me(e, t, s) {
    let o = e.feet[s];
    return { R: t[o.link].R, p: ne(t[o.link], o.sole) };
  }
  function ps(e, t, s) {
    let o = e.feet[s], { footLen: r, footW: n, heel: a, ankleH: i } = e.dims, l = t[o.link];
    return [[r - a, n / 2], [r - a, -n / 2], [-a, -n / 2], [-a, n / 2]].map(([c, u]) => ne(l, [c, u, -i]));
  }
  var fe = (e, t, s) => ne(t[e.hands[s].link], e.hands[s].grasp);
  function ze(e, t, s) {
    let o = 0, r = [0, 0, 0];
    if (e.links.forEach((n, a) => {
      n.m && (o += n.m, r = $t(r, vt(ne(t[a], n.com), n.m)));
    }), s) for (let n of s) o += n.m, r = $t(r, vt(n.p, n.m));
    return { m: o, c: vt(r, 1 / o) };
  }
  function fs(e, t, s, o, r, { iters: n = 40, lambda: a = 0.01, tol: i = 1e-6 } = {}) {
    let l = 1 / 0;
    for (let c = 0; c < n; c++) {
      let u = Yt(e, t, s), d = [], f = [];
      for (let w of r) {
        let A = ne(u[w.link], w.point), z = St(w.p, A);
        d.push(...z);
        let q = [[], [], []], O = o.map((H) => e.subtree[H].includes(w.link));
        for (let H = 0; H < o.length; H++) {
          let S = o[H], U = O[H] ? Xo(e, u, S) : [0, 0, 0], B = Xt(U, St(A, Cs(e, u, S)));
          q[0].push(B[0]), q[1].push(B[1]), q[2].push(B[2]);
        }
        if (f.push(...q), w.R) {
          let H = hs(u[w.link].R, w.R);
          d.push(...vt(H, w.w ?? 0.5));
          let S = [[], [], []];
          for (let U = 0; U < o.length; U++) {
            let B = O[U] ? Xo(e, u, o[U]) : [0, 0, 0];
            S[0].push(B[0] * (w.w ?? 0.5)), S[1].push(B[1] * (w.w ?? 0.5)), S[2].push(B[2] * (w.w ?? 0.5));
          }
          f.push(...S);
        } else if (w.axis) {
          let H = Ct(u[w.link].R, w.axis.local), S = vt(Xt(H, w.axis.world), w.w ?? 0.3);
          d.push(...S);
          let U = [[], [], []];
          for (let B = 0; B < o.length; B++) {
            let V = O[B] ? Xo(e, u, o[B]) : [0, 0, 0], it = vt(Xt(V, H), w.w ?? 0.3);
            U[0].push(it[0]), U[1].push(it[1]), U[2].push(it[2]);
          }
          f.push(...U);
        }
      }
      if (l = Math.sqrt(d.reduce((w, A) => w + A * A, 0)), l < i) break;
      let p = d.length, _ = o.length, y = new Array(p * p).fill(0);
      for (let w = 0; w < p; w++) for (let A = 0; A < p; A++) {
        let z = 0;
        for (let q = 0; q < _; q++) z += f[w][q] * f[A][q];
        y[w * p + A] = z + (w === A ? a * a : 0);
      }
      let m = rn(y, d, p), $ = 0, v = new Array(_).fill(0);
      for (let w = 0; w < _; w++) {
        for (let A = 0; A < p; A++) v[w] += f[A][w] * m[A];
        $ = Math.max($, Math.abs(v[w]));
      }
      let I = $ > 0.35 ? 0.35 / $ : 1;
      o.forEach((w, A) => {
        let z = e.joints[w];
        t[w] = P(t[w] + v[A] * I, z.min, z.max);
      });
    }
    return l;
  }
  function ao(e, t, s) {
    let o = [0, 0, -qt], r = e.links.map((a, i) => a.m ? ne(t[i], a.com) : null), n = /* @__PURE__ */ new Map();
    for (let a of s) n.has(a.link) || n.set(a.link, []), n.get(a.link).push(a);
    return e.joints.map((a, i) => {
      let l = Cs(e, t, i), c = Xo(e, t, i), u = [0, 0, 0];
      for (let d of e.subtree[i]) {
        let f = e.links[d];
        f.m && (u = $t(u, Xt(St(r[d], l), vt(o, f.m))));
        let p = n.get(d);
        if (p) for (let _ of p) u = $t(u, Xt(St(_.p, l), _.f));
      }
      return -It(c, u);
    });
  }
  function ln(e, t) {
    let s = e.links.map((o, r) => o.m ? ne(t[r], o.com) : null);
    return e.joints.map((o, r) => {
      let n = Cs(e, t, r), a = Xo(e, t, r), i = 0;
      for (let l of e.subtree[r]) {
        let c = e.links[l];
        if (!c.m) continue;
        let u = St(s[l], n), d = St(u, vt(a, It(u, a)));
        i += c.m * (It(d, d) + 4e-3);
      }
      return i;
    });
  }
  var be = (e) => e.dims.ankleH + e.dims.shin + e.dims.thigh;
  var cn = { servo: { tw: 8, th: 240 }, harmonic: { tw: 25, th: 600 }, qdd: { tw: 20, th: 420 }, cycloidal: { tw: 25, th: 600 }, linear: { tw: 20, th: 500 }, hydraulic: { tw: 40, th: 240 } }, ms = 0.3, hn = 0.7;
  function gs(e) {
    let t = cn[e.type] || cn.harmonic, s = Math.cbrt(Math.max(0.2, e.mass || 1));
    return { tw: t.tw * s, th: t.th * s };
  }
  function Ko(e, t = false) {
    return t ? 0 : e <= 80 ? 1 : e <= 95 ? 1 - (1 - 0.5) * (e - 80) / 15 : e <= 110 ? 0.5 - (0.5 - 0.25) * (e - 95) / 15 : 0.25;
  }
  function Jo(e) {
    let t = e.model.joints;
    (!e.temp || e.temp.length !== t.length) && (e.temp = new Float64Array(t.length).fill(25)), (!e.tempH || e.tempH.length !== t.length) && (e.tempH = Float64Array.from(e.temp, (s) => 25 + (s - 25) * 0.6)), (!e.tripped || e.tripped.length !== t.length) && (e.tripped = new Uint8Array(t.length)), (!e.tauHeat || e.tauHeat.length !== t.length) && (e.tauHeat = new Float64Array(t.length)), e.thermalFlags || (e.thermalFlags = {});
  }
  function zs(e, t, s, o, r) {
    let n = 70 * s * s, a = e, i = t, l = r;
    for (; l > 1e-9; ) {
      let c = Math.min(l, o.tw * 0.25, 0.5), u = (a - i) / ms, d = (i - 25) / hn;
      a += (n - u) * ms * c / o.tw, i += (u - d) * hn * c / o.th, a < 25 && (a = 25), i < 25 && (i = 25), l -= c;
    }
    return [a, i];
  }
  var ko = (e) => e.replace(/_/g, " ");
  function $e(e, t, s) {
    Jo(e);
    let o = e.model.joints, r = e.temp, n = e.tempH, a = e.thermalFlags;
    for (let i = 0; i < o.length; i++) {
      let l = o[i].act;
      if (!l) continue;
      let c = l.tau * Ko(r[i], e.tripped[i]), u = Math.min(Math.abs(t[i]), c);
      e.tauHeat[i] = u;
      let [d, f] = zs(r[i], n[i], u / (0.5 * l.tau), gs(l), s);
      r[i] = d, n[i] = f;
      let p = o[i].name, _ = a[p] || (a[p] = {});
      r[i] >= 80 && !_.warn ? (_.warn = true, e.events.push({ t: e.t, type: "thermal_warning", joint: p, temp_c: Math.round(r[i]), note: `${ko(p)} is at ${Math.round(r[i])} °C: its torque limit now folds back from peak towards the continuous rating; at 95 °C it gives only half of peak` })) : _.warn && r[i] < 72 && (_.warn = false), r[i] >= 95 && !_.limit ? (_.limit = true, e.events.push({ t: e.t, type: "overheated", joint: p, temp_c: Math.round(r[i]), note: `${ko(p)} reached 95 °C and is limited to its continuous torque (${Math.round(0.5 * l.tau)} N·m) until it cools` })) : _.limit && r[i] < 85 && (_.limit = false), r[i] >= 115 && !e.tripped[i] ? (e.tripped[i] = 1, e.events.push({ t: e.t, type: "thermal_trip", joint: p, temp_c: Math.round(r[i]), note: `${ko(p)} hit its 115 °C thermal cutout: the drive switched the motor off until the winding is below 85 °C` })) : e.tripped[i] && r[i] < 85 && (e.tripped[i] = 0, e.events.push({ t: e.t, type: "thermal_reset", joint: p, note: `${ko(p)} cooled below 85 °C and is powered again` })), e.thermalGuard !== false && o[i].group === "leg" && r[i] >= 78 && !e.guardStop && (e.guardStop = { joint: p, temp_c: Math.round(r[i]), t: Math.round(e.t * 10) / 10 });
    }
    if (e.guardStop && e.guardStop.t < e.t - 1) {
      let i = false;
      for (let l = 0; l < o.length; l++) o[l].act && o[l].group === "leg" && r[l] >= 72 && (i = true);
      i || (e.guardStop = null);
    }
  }
  function Fe(e, t) {
    let s = e.model.joints[t].act;
    return s ? e.temp ? s.tau * Ko(e.temp[t], e.tripped && e.tripped[t]) : s.tau : 0;
  }
  function Fs(e, t) {
    let s = e.temp ? e.temp[t] : 25;
    return e.tripped && e.tripped[t] ? "tripped" : s >= 110 ? "critical" : s >= 95 ? "limited" : s >= 80 ? "derated" : s >= 60 ? "warm" : "ok";
  }
  function or(e, t) {
    Jo(e);
    let s = e.model.joints[t].act;
    if (!s) return 0;
    let o = gs(s), r = e.tauHeat[t] / (0.5 * s.tau);
    return (70 * r * r - (e.temp[t] - e.tempH[t]) / ms) * ms / o.tw;
  }
  function io(e, t, s, o = null) {
    Jo(e);
    let r = e.model.joints[t].act;
    if (!r) return null;
    let n = gs(r), a = o ?? e.tauHeat[t] / (0.5 * r.tau), i = e.temp[t], l = e.tempH[t], c = i < s;
    for (let u = 0; u <= 3600; u += 2) {
      if (c ? i >= s : i <= s) return u;
      [i, l] = zs(i, l, a, n, 2);
    }
    return null;
  }
  function ys(e, t, s) {
    Jo(e);
    let o = e.model.joints, r = new Float64Array(o.length);
    for (let n = 0; n < o.length; n++) {
      let a = o[n].act;
      if (!a) continue;
      let i = Math.min(Math.abs(t[n]), a.tau);
      r[n] = zs(e.temp[n], e.tempH[n], i / (0.5 * a.tau), gs(a), s)[0];
    }
    return r;
  }
  function _s(e, { top: t = 5, coolTo: s = 60 } = {}) {
    Jo(e);
    let o = e.model.joints, r = [];
    for (let c = 0; c < o.length; c++) {
      let u = o[c].act;
      if (!u) continue;
      let d = e.temp[c], f = or(e, c), p = Math.min(1, e.tauHeat[c] / (0.5 * u.tau) * 0.5);
      r.push({ i: c, T: d, rate: f, rest: p, a: u });
    }
    r.sort((c, u) => u.T - c.T);
    let n = r.slice(0, t).map(({ i: c, T: u, rate: d, rest: f, a: p }) => ({ joint: o[c].name, temp_c: Math.round(u * 10) / 10, housing_c: Math.round(e.tempH[c]), state: Fs(e, c), torque_limit_nm: Math.round(Fe(e, c)), torque_limit_pct_of_peak: Math.round(Ko(u, e.tripped[c]) * 100), load_pct_of_continuous: Math.round(e.tauHeat[c] / (0.5 * p.tau) * 100), heating_c_per_min: Math.round(d * 600) / 10, s_to_derate: u < 80 && d > 2e-3 ? io(e, c, 80) : null, s_to_limit: u < 95 && d > 2e-3 ? io(e, c, 95) : null, s_to_cool_to_60c_at_rest: u > s ? io(e, c, s, f) : 0 })), a = n[0], i = a ? a.state : "ok", l = { status: i, limits_c: { derate_from: 80, continuous_only: 95, quarter_torque: 110, cutout: 115, cutout_reset: 85, walk_supervisor_stop: 78 }, hottest: n, supervisor: e.thermalGuard === false ? "off: the robot keeps walking until a drive folds back or trips" : "on: a walk stops with both feet down if a leg actuator passes 78 °C" };
    if (e.guardStop && (l.stopped_to_cool = e.guardStop), a && i !== "ok") {
      let c = a.s_to_cool_to_60c_at_rest;
      l.advice = i === "warm" ? `${ko(a.joint)} is warm (${Math.round(a.temp_c)} °C); long walks keep heating it.` : `${ko(a.joint)} is ${a.state} at ${Math.round(a.temp_c)} °C. Standing still with both feet down it needs about ${c == null ? "many minutes" : Math.round(c) + " s"} to cool to 60 °C (cool_down does this). Lighter arms or payload, a smaller step or a stronger leg actuator lower the load.`;
    }
    return l;
  }
  var sr = (e, t) => {
    let s = Fs(e, t);
    return s === "tripped" ? ": its drive had switched off at the 115 °C thermal cutout" : s === "derated" || s === "limited" || s === "critical" ? `: torque folded back because the winding was at ${Math.round(e.temp[t])} °C` : "";
  }, Te = 0.01, nr = 3, rr = 0.1, ve = class {
    constructor(t, s = {}) {
      this.params = { ...t }, this.model = Ls(this.params);
      let o = this.model.joints.length;
      this.q = new Float64Array(o), this.qT = new Float64Array(o), this.qd = new Float64Array(o), this.qdd = new Float64Array(o), this.tau = new Float64Array(o), this.sat = new Float64Array(o), this.t = 0, this.energyWh = 0, this.batteryWh = this.model.battery.wh, this.power = 0, this.contacts = { l: { on: true, x: 0, y: this.model.dims.hw / 2, yaw: 0 }, r: { on: true, x: 0, y: -this.model.dims.hw / 2, yaw: 0 } }, this.primary = "l", this.e = [0, 0], this.ed = [0, 0], this.comPrev = null, this.comV = [0, 0, 0], this.comA = [0, 0, 0], this.fall = null, this.events = [], this.grip = { l: 0, r: 0 }, this.holding = { l: false, r: false }, this.object = null, this.table = null, this.target = null, this.pushes = [], this.pushArrow = null, this.rng = s.rng || Math.random, this.frames = [], this.tether = this.model.battery.tethered ? [0, 0] : null, this.standPose(), this.q.set(this.qT), this.place(), this.analyze();
    }
    rebuild(t) {
      let s = this.model, o = this.q;
      this.params = { ...t }, this.model = Ls(this.params);
      let r = this.model.joints, n = new Float64Array(r.length);
      r.forEach((i, l) => {
        let c = s.jIndex[i.name];
        n[l] = i.locked ? 0 : P(c == null ? 0 : o[c], i.min, i.max);
      }), this.q = n, this.qT = Float64Array.from(n), this.qd = new Float64Array(r.length), this.qdd = new Float64Array(r.length), this.tau = new Float64Array(r.length), this.sat = new Float64Array(r.length);
      let a = this.batteryWh / (s.battery.wh || 1);
      this.batteryWh = this.model.battery.tethered ? 1 / 0 : Number.isFinite(a) ? this.model.battery.wh * P(a, 0, 1) : this.model.battery.wh, this.model.battery.tethered && !this.tether && (this.tether = this.pelvisXY()), this.model.battery.tethered || (this.tether = null), this.comPrev = null, this.fall || (this.contacts.l.on && this.contacts.r.on && this.restanceFeet(), this.place()), this.analyze();
    }
    restanceFeet() {
      let t = this.model, s = this.contacts, o = (s.l.yaw + s.r.yaw) / 2, r = [(s.l.x + s.r.x) / 2, (s.l.y + s.r.y) / 2], n = [-Math.sin(o), Math.cos(o)];
      s.l.x = r[0] + n[0] * t.dims.hw / 2, s.l.y = r[1] + n[1] * t.dims.hw / 2, s.r.x = r[0] - n[0] * t.dims.hw / 2, s.r.y = r[1] - n[1] * t.dims.hw / 2, s.l.yaw = s.r.yaw = o;
      let a = { R: Kt(o), p: [r[0], r[1], be(t) - 0.02] };
      this.legIK(this.q, a, "l", this.soleTarget("l")), this.legIK(this.q, a, "r", this.soleTarget("r")), this.qT.set(this.q);
    }
    standPose(t = 0.02) {
      let s = this.model, o = this.qT;
      o.fill(0);
      let r = (l, c) => {
        let u = s.jIndex[l], d = s.joints[u];
        o[u] = d.locked ? 0 : P(c, d.min, d.max);
      };
      r("l_shoulder_roll", 6 * rt), r("r_shoulder_roll", 6 * rt), r("l_elbow", 14 * rt), r("r_elbow", 14 * rt);
      let n = this.contacts, a = (n.l.yaw + n.r.yaw) / 2, i = { R: Kt(a), p: [(n.l.x + n.r.x) / 2, (n.l.y + n.r.y) / 2, be(s) - t] };
      return this.legIK(o, i, "l", this.soleTarget("l")), this.legIK(o, i, "r", this.soleTarget("r")), o;
    }
    soleTarget(t) {
      let s = this.contacts[t];
      return { R: Kt(s.yaw), p: [s.x, s.y, 0] };
    }
    legIK(t, s, o, r) {
      let n = this.model, a = n.feet[o];
      return fs(n, t, s, n.chains[`${o}_leg`], [{ link: a.link, point: a.sole, p: r.p, R: r.R, w: 0.6 }], { iters: 30 });
    }
    pelvisXY() {
      return [this.base.p[0], this.base.p[1]];
    }
    place() {
      let t = this.model, s = Yt(t, this.q, { R: ls(), p: [0, 0, 0] }), o = { l: Me(t, s, "l"), r: Me(t, s, "r") }, r = (_) => {
        let y = this.contacts[_];
        return cs({ R: Kt(y.yaw), p: [y.x, y.y, 0] }, nn(o[_]));
      }, n = (_, y) => {
        let m = Yt(t, this.q, _), $ = ps(t, m, y);
        return { z: Math.min(...$.map((v) => v[2])), tilt: mo(m[t.feet[y].link].R), X: m };
      }, a = this.contacts;
      if (!a.l.on && !a.r.on) {
        let _ = this.primary, y = cs(this.base || { R: ls(), p: [0, 0, 0] }, o[_]);
        Object.assign(a[_], { on: true, x: y.p[0], y: y.p[1], yaw: Et(y.R) });
      }
      let i = ["l", "r"].filter((_) => a[_].on).map((_) => {
        let y = r(_), m = _ === "l" ? "r" : "l", $ = n(y, m);
        return { s: _, W: y, o: m, lo: $, valid: $.z >= -6e-3 && !(this.heelUp && this.heelUp[_]) };
      }), l = i.find((_) => _.s === this.primary && _.valid) || i.find((_) => _.valid) || i.find((_) => _.s === this.primary) || i[0];
      if (i.length === 2 && i.every((_) => _.valid) && this.com) {
        let _ = (m) => Math.hypot(a[m.s].x - this.com[0], a[m.s].y - this.com[1]), y = i.find((m) => m !== l);
        Math.abs(l.lo.tilt) < 0.03 && _(y) + 0.02 < _(l) && (l = y);
      }
      a[l.s].on || (a[l.s].on = true), this.primary = l.s;
      let c = l.W, u = l.o, d = l.s === l.s ? n(c, u) : l.lo, f = a[u].on, p = d.z <= 6e-3 && d.tilt < (f ? 30 : 12) * rt;
      if (p && !f) {
        let _ = cs(c, o[u]);
        Object.assign(a[u], { on: true, x: _.p[0], y: _.p[1], yaw: Et(_.R) }), this.events.push({ t: this.t, type: "touchdown", foot: u });
      } else !p && f && (a[u].on = false, this.events.push({ t: this.t, type: "liftoff", foot: u }));
      this.base = c, this.X = Yt(t, this.q, c);
    }
    payload() {
      let t = this.object;
      return !t || !(this.holding.l || this.holding.r) ? [] : [{ m: t.mass, p: t.pos.slice() }];
    }
    support(t = false) {
      let s = this.model, o = [], r = [], n = this.mass() * qt, a = (this.contacts.l.on ? 1 : 0) + (this.contacts.r.on ? 1 : 0);
      for (let i of ["l", "r"]) {
        if (!this.contacts[i].on) continue;
        let l = ps(s, this.X, i).filter((S) => S[2] <= 8e-3);
        for (let S of l) o.push([S[0], S[1]]);
        let c = l.length === 4, u = s.joints[s.jIndex[`${i}_ankle_pitch`]], d = s.joints[s.jIndex[`${i}_ankle_roll`]], f = n / a, p = u.act ? u.act.tau / f : 0.01, _ = d.act ? d.act.tau / f : 0.01, y = this.X[s.feet[i].link], m = y.p, $ = [y.R[0], y.R[3]], v = [y.R[1], y.R[4]], { footLen: I, footW: w, heel: A } = s.dims, z = Math.max(-A, -p), q = Math.min(I - A, p), O = Math.max(-w / 2, -_), H = Math.min(w / 2, _);
        if (c) for (let [S, U] of [[q, H], [q, O], [z, O], [z, H]]) r.push([m[0] + $[0] * S + v[0] * U, m[1] + $[1] * S + v[1] * U]);
        else for (let S of l) r.push([S[0], S[1]]);
      }
      return t ? Oo(o) : { raw: Oo(o), eff: Oo(r) };
    }
    mass() {
      return this.model.mass + (this.payload()[0]?.m || 0);
    }
    analyze(t = 0) {
      let s = this.model, { c: o } = ze(s, this.X, this.payload());
      if (t > 0 && this.comPrev) {
        let y = vt(St(o, this.comPrev), 1 / t), m = $t(vt(this.comV, 0.8), vt(y, 0.2)), $ = vt(St(m, this.comV), 1 / t);
        this.comA = $t(vt(this.comA, 0.85), vt($, 0.15)), this.comV = m;
      } else this.comV = [0, 0, 0], this.comA = [0, 0, 0];
      this.comPrev = o, this.com = o;
      let r = this.support();
      this.poly = r.raw, this.polyEff = r.eff;
      let n = Math.max(0.2, o[2]);
      this.zmpKin = [o[0] - n / qt * this.comA[0], o[1] - n / qt * this.comA[1]];
      let a = this.mass(), i = this.zmp || this.zmpKin, l = [], c = ["l", "r"].filter((y) => this.contacts[y].on), u = a * (qt + P(this.comA[2], -5, 5)), d = (y) => {
        let m = ps(s, this.X, y), $ = Math.min(...m.map((v) => v[2]));
        return Oo(m.filter((v) => v[2] <= $ + 8e-3).map((v) => [v[0], v[1]]));
      };
      if (c.length === 2) {
        let y = this.contacts.l, m = this.contacts.r, $ = m.x - y.x, v = m.y - y.y, I = $ * $ + v * v || 1e-9, w = P(((i[0] - y.x) * $ + (i[1] - y.y) * v) / I, 0, 1), A = { l: 1 - w, r: w };
        for (let z of c) {
          let q = Po(d(z), i);
          l.push({ link: s.feet[z].link, p: [q[0], q[1], 0], f: [a * this.comA[0] * A[z], a * this.comA[1] * A[z], u * A[z]] });
        }
      } else if (c.length === 1) {
        let y = Po(d(c[0]), i);
        l.push({ link: s.feet[c[0]].link, p: [y[0], y[1], 0], f: [a * this.comA[0], a * this.comA[1], u] });
      }
      let f = this.object;
      if (f && (this.holding.l || this.holding.r)) {
        let y = ["l", "r"].filter((m) => this.holding[m]);
        for (let m of y) l.push({ link: s.hands[m].link, p: fe(s, this.X, m), f: [0, 0, -f.mass * qt / y.length] });
      }
      let p = ao(s, this.X, l), _ = t > 0 ? ln(s, this.X) : null;
      for (let y = 0; y < p.length; y++) {
        let m = s.joints[y], $ = !(m.group === "leg" && this.contacts[m.side].on);
        this.tau[y] = p[y] + (_ && $ ? _[y] * this.qdd[y] : 0);
      }
      this.tauStatic = p;
    }
    step(t = Te) {
      let s = this.model, o = s.joints;
      if (this.t = Math.round((this.t + t) * 1e6) / 1e6, this.fall) return this.stepFall(t);
      for (let n of this.pushes) !n.done && this.t >= n.t && this.applyPush(n);
      let r = Float64Array.from(this.q);
      for (let n = 0; n < o.length; n++) {
        let a = o[n];
        if (a.locked) {
          this.q[n] = 0;
          continue;
        }
        let i = a.act, l = Math.abs(this.tau[n]) / Fe(this, n), c = i.speed * Math.max(0.12, 1 - Math.min(1, l) * 0.85), u = P(this.qT[n] - this.q[n], -c * t, c * t), d = this.q[n] + u;
        if (l > 1) {
          if (this.sat[n] += t, !this.tauStatic || Math.abs(this.tauStatic[n]) > Fe(this, n)) {
            (!this.lastOver || this.lastOver.t < this.t - 0.6) && (this.lastOver = { t: this.t, i: n, load: l, need: Math.abs(this.tau[n]), has: i.tau });
            let f = -Math.sign(this.tauStatic ? this.tauStatic[n] : this.tau[n]) * Math.min(3, 2.5 * (l - 1) + 0.3) * t;
            d += f;
          }
        } else this.sat[n] = Math.max(0, this.sat[n] - t * 2);
        this.q[n] = P(d, a.min, a.max);
      }
      for (let n = 0; n < o.length; n++) {
        let a = (this.q[n] - r[n]) / t;
        this.qdd[n] = this.qdd[n] * 0.85 + 0.15 * ((a - this.qd[n]) / t), this.qd[n] = a;
      }
      if (this.place(), this.analyze(t), this.balance(t), this.power = this.powerNow(), $e(this, this.tau, t), this.model.battery.tethered) this.energyWh += this.power * t / 3600, this.tether && Math.hypot(this.base.p[0] - this.tether[0], this.base.p[1] - this.tether[1]) > 5 && (this.tetherTaut = true);
      else {
        let n = this.power * t / 3600;
        this.energyWh += n, this.batteryWh -= n, this.batteryWh <= 0 && (this.batteryWh = 0, this.startFall("battery empty: the actuators lost power"));
      }
      if (this.updateObject(t), this.onStep && this.onStep(this, t), !this.fall) {
        for (let a of ["l", "r"]) if (this.contacts[a].on) {
          for (let i of ["hip_pitch", "knee", "ankle_pitch", "hip_roll"]) {
            let l = s.jIndex[`${a}_${i}`];
            if (this.sat[l] > 0.35) {
              this.startFall(`${a === "l" ? "left" : "right"} ${i.replace("_", " ")} overloaded (${Math.round(Math.abs(this.tau[l]))} N·m needed, ${Math.round(Fe(this, l))} N·m available${sr(this, l)})`);
              break;
            }
          }
          if (this.fall) break;
        }
        let n = s.jIndex.waist_pitch;
        !this.fall && !o[n].locked && this.sat[n] > 0.6 && this.startFall("waist overloaded: the torso folded");
      }
    }
    balance(t) {
      let s = Math.max(0.25, this.com[2]), o = Math.sqrt(qt / s), r = Uo[this.params.imu], n = r.margin == null ? 0.02 : r.margin - (this.params.foot_force_sensors ? 3e-3 : 0), a = an(this.polyEff, Math.max(0, n)), i = [this.e[0] + this.ed[0] / o, this.e[1] + this.ed[1] / o], l = r.margin == null ? [1.6 * this.e[0] + 0.2 * this.ed[0] / o, 1.6 * this.e[1] + 0.2 * this.ed[1] / o] : [3 * i[0], 3 * i[1]], c = [this.zmpKin[0] + l[0], this.zmpKin[1] + l[1]], u = a.length >= 3 ? Po(a, c) : this.zmpKin.slice();
      this.zmp = u;
      let d = [u[0] - this.zmpKin[0], u[1] - this.zmpKin[1]];
      for (let p = 0; p < 2; p++) this.ed[p] += o * o * (this.e[p] - d[p]) * t, this.e[p] += this.ed[p] * t;
      let f = [this.com[0] + this.e[0] + (this.comV[0] + this.ed[0]) / o, this.com[1] + this.e[1] + (this.comV[1] + this.ed[1]) / o];
      if (this.capture = f, this.margin = go(this.poly, [this.com[0] + this.e[0], this.com[1] + this.e[1]]), this.zmpMargin = go(this.polyEff, u), Math.hypot(this.e[0], this.e[1]) > rr) {
        let p = this.lastPush && this.t - this.lastPush < 2.5 ? "pushed over" : "lost balance: the zero-moment point left the support area", _ = this.lastOver;
        _ && this.t - _.t < 0.6 && (p += ` after the ${this.model.joints[_.i].name.replace(/^l_/, "left ").replace(/^r_/, "right ").replace(/_/g, " ")} overloaded (${Math.round(_.need)} N·m needed, ${Math.round(_.has)} N·m available)`), this.startFall(p);
      }
    }
    applyPush(t) {
      t.done = true;
      let s = this.mass(), o = t.force * t.duration / s, r = t.direction * rt;
      this.ed[0] += Math.cos(r) * o, this.ed[1] += Math.sin(r) * o, this.lastPush = this.t, this.pushArrow = { t: this.t, dir: r, force: t.force, until: this.t + 0.6 }, this.events.push({ t: this.t, type: "push", force_n: t.force, direction_deg: t.direction, impulse_ns: Math.round(t.force * t.duration * 100) / 100 });
    }
    powerNow() {
      let t = this.model, s = t.basePower;
      return t.joints.forEach((o, r) => {
        if (!o.act) return;
        let n = Math.min(Math.abs(this.tau[r]), o.act.tau), a = Math.abs(n * this.qd[r]) / o.act.eta;
        o.act.km > 0 && (a += (n / o.act.km) ** 2), s += Math.min(a, 1.5 * o.act.tau * o.act.speed / o.act.eta);
      }), s;
    }
    startFall(t) {
      if (this.fall) return;
      let s = is([this.e[0], this.e[1], 0]);
      if (!Math.hypot(this.e[0], this.e[1])) {
        let c = [this.com[0] - this.base.p[0], this.com[1] - this.base.p[1], 0];
        s = Math.hypot(c[0], c[1]) > 1e-3 ? is(c) : [-Math.cos(Et(this.base.R)), -Math.sin(Et(this.base.R)), 0];
      }
      let o = this.poly && this.poly.length ? this.poly : [[this.base.p[0], this.base.p[1]]], r = [this.com[0] + s[0] * 5, this.com[1] + s[1] * 5], n = o.length >= 3 ? Po(o, r) : o[0], a = is(Xt([0, 0, 1], s)), i = Math.hypot(this.com[2], Math.hypot(this.com[0] - n[0], this.com[1] - n[1])), l = Math.max(0.03, Math.atan2(Math.hypot(this.e[0], this.e[1]), this.com[2]));
      this.fall = { reason: t, t0: this.t, pivot: [n[0], n[1], 0], axis: a, r: i, phi: l, w: Math.max(0.2, Math.hypot(this.ed[0], this.ed[1]) / Math.max(0.3, i)), phase: "tipping", baseW: this.base }, this.e = [0, 0], this.ed = [0, 0], this.events.push({ t: this.t, type: "fall", reason: t }), (this.holding.l || this.holding.r) && this.dropObject("dropped while falling");
    }
    stepFall(t) {
      let s = this.fall;
      s.phase === "tipping" && (s.w += qt / s.r * Math.sin(s.phi) * t, s.phi += s.w * t, s.phi >= 1.45 && (s.phi = 1.45, s.phase = "down", this.events.push({ t: this.t, type: "hit_ground", speed_mps: Math.round(s.w * s.r * 100) / 100 })));
      let o = re(s.axis, s.phi), r = (a) => $t(s.pivot, Ct(o, St(a, s.pivot)));
      this.base = { R: Jt(o, s.baseW.R), p: r(s.baseW.p) }, this.X = Yt(this.model, this.q, this.base);
      let n = 1 / 0;
      for (let a of this.X) n = Math.min(n, a.p[2]);
      n < 0.04 && (this.base = { R: this.base.R, p: [this.base.p[0], this.base.p[1], this.base.p[2] + (0.04 - n)] }, this.X = Yt(this.model, this.q, this.base)), this.com = ze(this.model, this.X).c, this.power = this.model.basePower, !this.model.battery.tethered && this.batteryWh > 0 && (this.batteryWh = Math.max(0, this.batteryWh - this.power * t / 3600), this.energyWh += this.power * t / 3600), this.updateObject(t);
    }
    updateObject(t) {
      let s = this.object;
      if (!s) return;
      if (this.holding.l || this.holding.r) {
        let r = ["l", "r"].filter((d) => this.holding[d]), n = r.map((d) => fe(this.model, this.X, d)), a = vt(n.reduce((d, f) => $t(d, f), [0, 0, 0]), 1 / n.length), i = s.pos[2];
        s.pos = $t(a, s.holdOffset || [0, 0, 0]);
        let l = (s.pos[2] - i) / t;
        s.az = (s.az || 0) * 0.7 + 0.3 * ((l - (s.vz || 0)) / t), s.vz = l;
        let c = s.mass * (qt + P(s.az, -15, 15)), u = this.gripCapacity(r);
        s.gripUse = c / Math.max(1e-6, u), c > u * 1 ? (s.slip = (s.slip || 0) + t, s.slip > 0.15 && this.dropObject(`slipped: needs ${Math.round(c)} N of grip friction, hands give ${Math.round(u)} N`)) : s.slip = 0;
        for (let d of r) for (let f of ["shoulder_pitch", "elbow", "wrist_pitch", "shoulder_roll"]) {
          let p = this.model.jIndex[`${d}_${f}`];
          this.sat[p] > 0.6 && (this.holding.l || this.holding.r) && this.dropObject(`${d === "l" ? "left" : "right"} ${f.replace("_", " ")} overloaded`);
        }
        return;
      }
      if (s.resting) return;
      s.vz = (s.vz || 0) - qt * t, s.pos[2] += s.vz * t;
      let o = this.surfaceBelow(s.pos) + s.half[2];
      s.pos[2] <= o && (s.pos[2] = o, Math.abs(s.vz) > 1.5 && this.events.push({ t: this.t, type: "object_landed", speed_mps: Math.round(Math.abs(s.vz) * 100) / 100 }), s.vz = 0, s.resting = true);
    }
    surfaceBelow(t) {
      let s = this.table;
      return s && Math.abs(t[0] - s.pos[0]) <= s.size[0] / 2 && Math.abs(t[1] - s.pos[1]) <= s.size[1] / 2 ? s.height : 0;
    }
    gripCapacity(t) {
      let s = this.model.hand, o = this.object, r = 0;
      for (let n of t) this.params.hand_type === "hook" ? r += o.handle ? 2e3 : 0 : r += s.mu * s.faces * this.params.grip_force_n * this.grip[n] * (this.params.fingertip_tactile ? 1.15 : 1) * (this.params.wrist_force_sensors ? 1.05 : 1);
      return r;
    }
    dropObject(t) {
      this.object && (this.holding.l = this.holding.r = false, this.object.resting = false, this.object.vz = 0, this.events.push({ t: this.t, type: "object_dropped", reason: t }));
    }
    tryGrasp(t) {
      let s = this.object;
      if (!s || this.holding[t]) return null;
      let o = this.model;
      if (this.params.hand_type === "none") return "no hand to grasp with";
      let r = fe(o, this.X, t), n = St(s.pos, r), a = Math.max(Math.abs(n[0]) - s.half[0], Math.abs(n[1]) - s.half[1], Math.abs(n[2]) - s.half[2], 0);
      if (a > 0.045) return `hand is ${Math.round(a * 100)} cm from the object's surface (needs ≤ 4.5 cm)`;
      let i = o.hand.open * this.params.hand_scale;
      if (this.params.hand_type === "hook") {
        if (!s.handle) return "a hook can only lift objects with a handle";
      } else if (s.width > i + 1e-6 && !(this.holding.l || this.holding.r || this.nearOtherHand(t))) return `object is ${Math.round(s.width * 100)} cm wide; this hand opens ${Math.round(i * 100)} cm (try both hands)`;
      if (this.holding[t] = true, s.resting = false, s.slip = 0, (!s.holdOffset || !(this.holding.l && this.holding.r)) && (s.holdOffset = St(s.pos, r)), this.holding.l && this.holding.r) {
        let l = vt($t(fe(o, this.X, "l"), fe(o, this.X, "r")), 0.5);
        s.holdOffset = St(s.pos, l);
      }
      return this.events.push({ t: this.t, type: "grasped", hand: t }), null;
    }
    nearOtherHand(t) {
      let s = this.object, o = t === "l" ? "r" : "l", r = fe(this.model, this.X, o), n = St(s.pos, r);
      return Math.max(Math.abs(n[0]) - s.half[0], Math.abs(n[1]) - s.half[1], Math.abs(n[2]) - s.half[2]) < 0.045;
    }
    perceive(t, s) {
      let o = Je[this.params.head_cameras];
      if (o.noise == null) return null;
      let r = no[this.params.compute], n = o.noise * (r.level < o.compute ? 3 : 1), a = Math.hypot(t[0] - this.base.p[0], t[1] - this.base.p[1]);
      return a > 1.5 && (n *= this.params.lidar ? 1 : 1 + (a - 1.5) * 0.8), t.map((i, l) => Math.round((i + s[l] * n) * 1e3) / 1e3);
    }
    snapshot() {
      return { t: this.t, q: Float64Array.from(this.q), base: { R: this.base.R.slice(), p: this.base.p.slice() }, e: this.e.slice(), com: this.com.slice(), zmp: (this.zmp || this.zmpKin || [0, 0]).slice(), capture: (this.capture || [0, 0]).slice(), poly: (this.poly || []).map((t) => t.slice()), tauRatio: this.model.joints.map((t, s) => t.act ? Math.min(1.5, Math.abs(this.tau[s]) / t.act.tau) : 0), grip: { ...this.grip }, object: this.object ? { pos: this.object.pos.slice() } : null, push: this.pushArrow && this.t <= this.pushArrow.until ? { ...this.pushArrow } : null, fallen: !!this.fall, battery: this.batteryFrac() };
    }
    batteryFrac() {
      return this.model.battery.tethered ? 1 : this.batteryWh / this.model.battery.wh;
    }
    record() {
      this.frames.push(this.snapshot());
    }
    displayBase() {
      return this.fall ? this.base : this.base;
    }
    run(t, { maxT: s = 60, record: o = true, stopOnFall: r = true } = {}) {
      let n = this.t, a = 0;
      o && this.record();
      let i = {};
      for (; this.t - n < s - 1e-9 && (i = t(this, this.t - n) || {}, this.overlay && this.overlay(this.qT, this.t), !(i.done || (this.step(Te), a++, o && a % nr === 0 && this.record(), this.fall && r && this.fall.phase === "down"))); ) if (this.tetherTaut && i.moving) {
        this.events.push({ t: this.t, type: "tether_taut", note: "the 5 m power cable stopped the robot" }), this.tetherTaut = false;
        break;
      }
      return o && this.record(), { elapsed: Math.round((this.t - n) * 1e3) / 1e3, timedOut: this.t - n >= s - 1e-9, ...i };
    }
  };
  function xo(e, t, s) {
    let o = Float64Array.from(e.qT), r = Float64Array.from(e.qT);
    for (let [a, i] of t) {
      let l = e.model.joints[a];
      r[a] = l.locked ? 0 : P(i, l.min, l.max);
    }
    let n = s;
    return n > 0 || (n = 0.4, e.model.joints.forEach((a, i) => {
      a.act && (n = Math.max(n, Math.abs(r[i] - o[i]) / (0.55 * a.act.speed)));
    })), (a, i) => {
      let l = Le(i / n);
      for (let c = 0; c < o.length; c++) a.qT[c] = o[c] + (r[c] - o[c]) * l;
      if (i >= n) {
        let c = 0;
        for (let u = 0; u < o.length; u++) c = Math.max(c, Math.abs(a.q[u] - r[u]));
        if (c < 4e-3 || i > n + 2) return { done: true, settle_error_deg: Math.round(c / rt * 10) / 10 };
      }
      return {};
    };
  }
  function Mo(e) {
    return (t, s) => s >= e ? { done: true } : {};
  }
  function vo(e, { distance: t = 0, turn: s = 0, lateral: o = 0 } = {}) {
    let r = e.params, n = e.model, a = e.contacts, i = r.step_length, l = r.step_time, c = r.double_support, u = (a.l.yaw + a.r.yaw) / 2, d = Math.max(Math.ceil(Math.abs(t) / Math.max(0.02, i) - 1e-9), Math.ceil(Math.abs(s) / 22 - 1e-9), Math.ceil(Math.abs(o) / 0.12 - 1e-9));
    if (!d) return null;
    let f = t / d, p = s * rt / d, _ = o / d, y = s > 0 || o > 0 ? "l" : (s < 0 || o < 0, "r"), m = [(a.l.x + a.r.x) / 2, (a.l.y + a.r.y) / 2], $ = u, v = [], I = { l: { x: a.l.x, y: a.l.y, yaw: a.l.yaw }, r: { x: a.r.x, y: a.r.y, yaw: a.r.yaw } };
    for (let g = 0; g <= d; g++) {
      if (g < d) {
        let E = $ + p / 2;
        m = [m[0] + Math.cos(E) * f - Math.sin(E) * _, m[1] + Math.sin(E) * f + Math.cos(E) * _], $ += p;
      }
      let b = y === "l" ? 1 : -1, M = { x: m[0] - Math.sin($) * b * n.dims.hw / 2, y: m[1] + Math.cos($) * b * n.dims.hw / 2, yaw: $ };
      v.push({ swing: y, from: { ...I[y] }, to: M, stance: y === "l" ? "r" : "l" }), I[y] = M, y = y === "l" ? "r" : "l";
    }
    let w = 1, z = w + v.length * l + 1.2, q = (g) => w + g * l + c * l, O = (g) => w + (g + 1) * l, H = (g) => [g.x, g.y], S = 2.5, U = Math.ceil((z + 2 * S) / Te), B = new Array(U), V = [e.com[0] + e.e[0], e.com[1] + e.e[1]], it = I, F = [(it.l.x + it.r.x) / 2, (it.l.y + it.r.y) / 2], tt = (g, b, M) => [g[0] + (b[0] - g[0]) * M, g[1] + (b[1] - g[1]) * M], mt = (g) => {
      if (g <= w - c * l) return V;
      if (g <= q(0)) return tt(V, H(ct(v[0].stance, 0)), (g - (w - c * l)) / (2 * c * l));
      for (let E = 0; E < v.length; E++) {
        let R = H(ct(v[E].stance, E));
        if (g <= O(E)) return R;
        if (E + 1 < v.length && g <= q(E + 1)) return tt(R, H(ct(v[E + 1].stance, E + 1)), (g - O(E)) / (c * l));
      }
      let b = H(ct(v[v.length - 1].stance, v.length - 1)), M = O(v.length - 1);
      return g <= M + 0.6 ? tt(b, F, (g - M) / 0.6) : F;
    };
    function ct(g, b) {
      let M = { ...a[g] };
      for (let E = 0; E < b; E++) v[E].swing === g && (M = v[E].to);
      return M;
    }
    for (let g = 0; g < U; g++) B[g] = mt(g * Te - S);
    let et = be(n) - (r.crouch + 0.025) * (n.dims.thigh + n.dims.shin), at = e.base.p[2], ht = e.com[2] - e.base.p[2], pt = Math.max(0.3, et + ht), L = Math.sqrt(qt / pt), ot = Math.ceil(4 / L / Te), Q = [], dt = 0;
    for (let g = -ot; g <= ot; g++) {
      let b = Math.exp(-L * Math.abs(g * Te));
      Q.push(b), dt += b;
    }
    let xt = new Array(U);
    for (let g = 0; g < U; g++) {
      let b = 0, M = 0;
      for (let E = -ot; E <= ot; E++) {
        let R = B[P(g + E, 0, U - 1)], j = Q[E + ot];
        b += R[0] * j, M += R[1] * j;
      }
      xt[g] = [b / dt, M / dt];
    }
    let bt = (g) => tt(V, F, P((g - w) / Math.max(0.01, v.length * l), 0, 1)), Mt = 1;
    if (!r.auto_sway) {
      let g = 1e-6;
      for (let b = 0; b < U; b++) {
        let M = b * Te - S, E = bt(M), R = u, j = -(xt[b][0] - E[0]) * Math.sin(R) + (xt[b][1] - E[1]) * Math.cos(R);
        g = Math.max(g, Math.abs(j));
      }
      Mt = r.lateral_sway / g;
    }
    let Gt = (g) => {
      let b = P(Math.round((g + S) / Te), 0, U - 1), M = xt[b];
      if (Mt !== 1) {
        let E = bt(g), R = u, j = [M[0] - E[0], M[1] - E[1]], D = -j[0] * Math.sin(R) + j[1] * Math.cos(R), J = j[0] * Math.cos(R) + j[1] * Math.sin(R), nt = D * Mt;
        M = [E[0] + J * Math.cos(R) - nt * Math.sin(R), E[1] + J * Math.sin(R) + nt * Math.cos(R)];
      }
      return M;
    }, T = n.jIndex.l_shoulder_pitch, W = n.jIndex.r_shoulder_pitch, C = [e.qT[T], e.qT[W]], ft = [e.base.p[0] - e.com[0], e.base.p[1] - e.com[1]], K = Float64Array.from(e.qT), h = -1, x = (g) => {
      let b = a.l, M = a.r;
      for (let E = 0; E < v.length && !(g < q(E)); E++) {
        let R = P((g - q(E)) / (O(E) - q(E)), 0, 1), j = v[E], D = { yaw: j.from.yaw + (j.to.yaw - j.from.yaw) * R };
        j.swing === "l" ? b = D : M = D;
      }
      return (b.yaw + M.yaw) / 2;
    };
    return (g, b) => {
      if (b >= z) return g.heelUp = null, { done: true, steps: v.length };
      if (g.tetherTaut) return { done: true, moving: true };
      let M = -1;
      for (let nt = 0; nt < v.length; nt++) b >= q(nt) && b < O(nt) && (M = nt);
      M !== h && M >= 0 && (h = M);
      let E = { l: null, r: null };
      for (let nt of ["l", "r"]) if (M >= 0 && v[M].swing === nt) {
        let X = v[M], kt = (b - q(M)) / (O(M) - q(M)), ut = Le(kt), gt = X.liftFrom || (X.liftFrom = { ...g.contacts[nt] }), Tt = gt.x + (X.to.x - gt.x) * ut, Ft = gt.y + (X.to.y - gt.y) * ut, Ht = gt.yaw + (X.to.yaw - gt.yaw) * ut, wt = r.step_height * Math.sin(Math.PI * P(kt, 0, 1)) + (kt >= 1 ? -4e-3 : 0) - 3e-3 * Math.max(0, kt - 0.92) / 0.08;
        E[nt] = { R: Kt(Ht), p: [Tt, Ft, wt] };
      } else if (g.contacts[nt].on) E[nt] = g.soleTarget(nt);
      else {
        let X = ct(nt, Math.max(0, M + 1));
        E[nt] = { R: Kt(X.yaw), p: [X.x, X.y, -6e-3] };
      }
      let R = Gt(b), j = x(b), D = at + (et - at) * (Le(b / 0.8) - Le((b - (z - 0.9)) / 0.8)), J = { R: Kt(j), p: [R[0] + ft[0], R[1] + ft[1], D] };
      K.set(g.qT);
      for (let nt = 0; nt < 2; nt++) {
        g.heelUp = { l: 0, r: 0 };
        for (let Tt of ["l", "r"]) {
          g.legIK(K, J, Tt, E[Tt]);
          let Ft = n.jIndex[`${Tt}_ankle_pitch`], Ht = n.joints[Ft];
          if (g.contacts[Tt].on && K[Ft] >= Ht.max - 0.01) {
            let wt = E[Tt], lt = n.dims.footLen / 2;
            for (let Lt = 4; Lt <= 32; Lt += 4) {
              let Dt = Lt * rt, Bt = [Math.cos(Et(wt.R)), Math.sin(Et(wt.R))], oe = Jt(wt.R, re([0, 1, 0], Dt)), Pt = [wt.p[0] + Bt[0] * lt * (1 - Math.cos(Dt)), wt.p[1] + Bt[1] * lt * (1 - Math.cos(Dt)), lt * Math.sin(Dt)];
              if (g.legIK(K, J, Tt, { R: oe, p: Pt }), g.heelUp[Tt] = Dt, K[Ft] < Ht.max - 0.01) break;
            }
          }
        }
        let X = E.l.p, kt = E.r.p, ut = [Math.cos(j), Math.sin(j)], gt = (X[0] - kt[0]) * ut[0] + (X[1] - kt[1]) * ut[1];
        if (K[T] = P(C[0] - r.arm_swing * 1.4 * gt, n.joints[T].min, n.joints[T].max), K[W] = P(C[1] + r.arm_swing * 1.4 * gt, n.joints[W].min, n.joints[W].max), nt === 0) {
          let Tt = Yt(n, K, J), Ft = ze(n, Tt, g.payload()).c;
          J = { R: J.R, p: [J.p[0] + (R[0] - Ft[0]), J.p[1] + (R[1] - Ft[1]), D] };
        }
      }
      return ft = [J.p[0] - R[0], J.p[1] - R[1]], g.qT.set(K), { moving: true };
    };
  }
  function $o(e) {
    let t = 0, s = null, o = 0, r = {};
    return (n, a) => {
      for (; ; ) {
        if (!s) {
          if (t >= e.length) return { done: true, ...r };
          let l = e[t++](n, r);
          if (l && l.error) return { done: true, error: l.error };
          if (s = l, o = a, !s) continue;
        }
        let i = s(n, a - o) || {};
        if (i.done) {
          if (r = { ...r, ...i }, delete r.done, i.error) return { done: true, ...r };
          s = null;
          continue;
        }
        return i;
      }
    };
  }
  function jo(e, t, s) {
    let o = Float64Array.from(s || e.qT), r = 0;
    for (let n of ["l", "r"]) e.contacts[n].on && (r = Math.max(r, un(e, o, t, n, e.soleTarget(n))));
    return { q: o, err: r };
  }
  function un(e, t, s, o, r) {
    for (let i = 0; i < 4; i++) e.legIK(t, s, o, r);
    let n = Yt(e.model, t, s), a = Me(e.model, n, o);
    return Zt(St(a.p, r.p));
  }
  function dn(e, t) {
    let s = [];
    return e.model.joints.forEach((o, r) => {
      o.group !== "leg" || o.locked || (o.name.endsWith("knee") && t[r] < 2 * rt ? s.push(`${o.name} straight`) : (t[r] <= o.min + 0.2 * rt || t[r] >= o.max - 0.2 * rt) && s.push(`${o.name} at its ${Math.round((t[r] >= o.max - 0.2 * rt ? o.max : o.min) / rt)}° limit`));
    }), s.length ? `: ${[...new Set(s)].slice(0, 3).join(", ")}` : "";
  }
  function Ue(e, { base1: t, upper: s = [], swing: o = null, T: r }) {
    let n = e.model, a = { R: e.base.R, p: e.base.p.slice() }, i = Et(a.R), l = Et(t.R), c = Float64Array.from(e.qT), u = o ? Me(n, e.X, o.side) : null, d = r;
    if (!(d > 0)) {
      let f = Zt(St(t.p, a.p));
      d = Math.max(0.6, f / 0.25, Math.abs(l - i) / 0.8);
      for (let [p, _] of s) n.joints[p].act && (d = Math.max(d, Math.abs(_ - c[p]) / (0.55 * n.joints[p].act.speed)));
      o && (d = Math.max(d, Zt(St(o.p, u.p)) / 0.3));
    }
    return (f, p) => {
      let _ = Le(P(p / d, 0, 1)), y = { R: Kt(i + (l - i) * _), p: a.p.map(($, v) => $ + (t.p[v] - $) * _) }, m = Float64Array.from(f.qT);
      for (let [$, v] of s) m[$] = c[$] + (v - c[$]) * _;
      for (let $ of ["l", "r"]) if (o && o.side === $ && !(o.p[2] <= 0 && f.contacts[$].on && p > 0.05)) {
        let v = Et(u.R) + (o.yaw - Et(u.R)) * _, I = u.p.map((w, A) => w + (o.p[A] - w) * _);
        f.legIK(m, y, $, { R: Kt(v), p: I });
      } else f.contacts[$].on && f.legIK(m, y, $, f.soleTarget($));
      if (f.qT.set(m), p >= d) {
        let $ = 0;
        for (let v = 0; v < m.length; v++) $ = Math.max($, Math.abs(f.q[v] - m[v]));
        if ($ < 4e-3 || p > d + 1.5) return { done: true, settle_error_deg: Math.round($ / rt * 10) / 10 };
      }
      return { moving: true };
    };
  }
  function pn(e, { forward: t = 0, left: s = 0, up: o = 0, turn: r = 0 }, n) {
    return $o([(a) => {
      let i = a.base, l = Et(i.R) + r * rt, c = Ct(Kt(Et(i.R)), [t, s, 0]), u = { R: Kt(l), p: [i.p[0] + c[0], i.p[1] + c[1], i.p[2] + o] }, d = be(a.model) - 4e-3;
      u.p[2] > d && (u.p[2] = d);
      let { q: f, err: p } = jo(a, u);
      return p > 0.01 ? { error: `pelvis target is out of the legs' reach (feet would miss by ${Math.round(p * 100)} cm${dn(a, f)})` } : Ue(a, { base1: u, T: n });
    }]);
  }
  function fn(e, t, s, o) {
    let r = { R: o.R, p: o.p.slice() }, n = Float64Array.from(s);
    for (let i = 0; i < 6; i++) {
      n = jo(e, r, n).q;
      let c = ze(e.model, Yt(e.model, n, r), e.payload()).c;
      r = { R: r.R, p: [r.p[0] + (t[0] - c[0]), r.p[1] + (t[1] - c[1]), r.p[2]] };
    }
    let a = jo(e, r, n);
    return { base: r, q: a.q, err: a.err };
  }
  function mn(e, { side: t, height: s = 0.08, forward: o = 0 }) {
    let r = t === "l" ? "r" : "l";
    return $o([(n) => {
      if (!n.contacts[t].on) return null;
      if (!n.contacts[r].on) return { error: `the ${r === "l" ? "left" : "right"} foot is not on the ground` };
      let a = fn(n, n.soleTarget(r).p, n.qT, n.base);
      return a.err > 0.01 ? { error: `cannot shift the weight over one foot${dn(n, a.q) || ": the legs cannot reach"} (try move_pelvis up -0.05 first)` } : Ue(n, { base1: a.base, T: 1 });
    }, (n) => {
      let a = n.contacts[t], i = [Math.cos(a.yaw), Math.sin(a.yaw)], l = [a.x + i[0] * o, a.y + i[1] * o, s], c = Float64Array.from(n.qT), u = un(n, c, n.base, t, { R: Kt(a.yaw), p: l }), d = Ue(n, { base1: n.base, swing: { side: t, p: l, yaw: a.yaw } });
      return (f, p) => {
        let _ = d(f, p);
        return _.done ? { ..._, reach_error_cm: Math.round(u * 1e3) / 10 } : _;
      };
    }]);
  }
  function gn(e, { side: t }) {
    return $o([(s) => {
      if (s.contacts[t].on) return null;
      let o = Me(s.model, s.X, t);
      return Ue(s, { base1: s.base, swing: { side: t, p: [o.p[0], o.p[1], -4e-3], yaw: Et(o.R) } });
    }, (s) => {
      let o = s.contacts;
      if (!o.l.on || !o.r.on) return { error: "the foot did not reach the ground" };
      let r = fn(s, [(o.l.x + o.r.x) / 2, (o.l.y + o.r.y) / 2], s.qT, s.base);
      return Ue(s, { base1: r.base, T: 1 });
    }]);
  }
  function Ns(e, { side: t, point: s, points: o, waist: r = "auto" }) {
    return $o([(n) => {
      let a = n.model, i = {};
      if (o) for (let I of ["l", "r"]) o[I] && (i[I] = o[I]);
      else if (t === "both") {
        let I = Et(n.base.R), w = (n.object && n.object.width ? n.object.width / 2 : 0.1) + 0.01;
        for (let A of ["l", "r"]) {
          let z = A === "l" ? 1 : -1;
          i[A] = $t(s, [-Math.sin(I) * w * z, Math.cos(I) * w * z, 0]);
        }
      } else i[t] = s;
      let l = Object.keys(i), c = n.contacts, u = c.l.on || c.r.on, d = n.com.slice(0, 2), f = (I, w) => a.jIndex[`${I}_${w}`], p = [null, { shoulder_pitch: 80, elbow: 20 }, { shoulder_pitch: 150, elbow: 10 }, { shoulder_roll: 80, elbow: 20 }, { shoulder_pitch: 40, elbow: 90 }], _ = (I) => {
        let w = null;
        for (let A of p) {
          let z = Float64Array.from(n.qT), q = { R: n.base.R, p: n.base.p.slice() };
          if (A) for (let B of l) for (let [V, it] of Object.entries(A)) z[f(B, V)] = P(it * rt, a.joints[f(B, V)].min, a.joints[f(B, V)].max);
          let O = () => {
            let B = [], V = [];
            for (let it of l) {
              for (let F of I ? a.chains[`${it}_arm_waist`] : a.chains[`${it}_arm`]) B.includes(F) || B.push(F);
              V.push({ link: a.hands[it].link, point: a.hands[it].grasp, p: i[it], w: 1 });
            }
            fs(a, z, q, B, V, { iters: 60, lambda: 0.02 });
          };
          if (O(), u) for (let B = 0; B < 4; B++) {
            let V = ze(a, Yt(a, z, q), n.payload()).c;
            q = { R: q.R, p: [q.p[0] + (d[0] - V[0]) * 0.9, q.p[1] + (d[1] - V[1]) * 0.9, q.p[2]] }, z = jo(n, q, z).q, O();
          }
          let H = Yt(a, z, q), S = 0, U = {};
          for (let B of l) U[B] = Zt(St(fe(a, H, B), i[B])), S = Math.max(S, U[B]);
          if ((!w || S < w.miss - 1e-4) && (w = { q: z, base: q, miss: S, res: U }), S < 5e-3) break;
        }
        return w;
      }, y = _(r === true);
      if (r === "auto" && y.miss > 0.01) {
        let I = _(true);
        I.miss < y.miss && (y = I);
      }
      let m = Object.fromEntries(Object.entries(y.res).map(([I, w]) => [I, Math.round(w * 1e3) / 10])), $ = [];
      a.joints.forEach((I, w) => {
        (I.group === "arm" || I.group === "torso" && !I.name.startsWith("neck")) && $.push([w, y.q[w]]);
      });
      let v = Ue(n, { base1: y.base, upper: $ });
      return (I, w) => {
        let A = v(I, w);
        return A.done ? { ...A, miss_cm: m } : A;
      };
    }]);
  }
  function yn(e, { side: t, close: s }) {
    let o = t === "both" ? ["l", "r"] : [t], r = Object.fromEntries(o.map((l) => [l, e.grip[l]])), n = 0.35, a = [], i = false;
    return (l, c) => {
      let u = P(c / n, 0, 1);
      for (let d of o) l.grip[d] = r[d] + (s - r[d]) * Le(u);
      if (s > 0.5 && !i && u >= 0.6) {
        i = true;
        for (let d of o) {
          let f = l.tryGrasp(d);
          f && a.push(f);
        }
      }
      if (s < 0.5 && u >= 0.3 && (l.holding.l || l.holding.r)) {
        for (let d of o) l.holding[d] = false;
        !l.holding.l && !l.holding.r && l.dropObject("released");
      }
      return c >= n ? { done: true, grasp_notes: a } : {};
    };
  }
  function _n(e, { yaw: t = 0, pitch: s = 0 }) {
    let o = e.model, r = e.qT;
    return xo(e, [[o.jIndex.neck_yaw, t * rt - r[o.jIndex.waist_yaw]], [o.jIndex.neck_pitch, s * rt - r[o.jIndex.waist_pitch]]]);
  }
  function Os(e) {
    let t = e.model, s = new Float64Array(t.joints.length), o = be(t), r = { R: Kt(0), p: [0, 0, o * 0.62] };
    for (let f of ["l", "r"]) {
      let p = f === "l" ? 1 : -1;
      e.legIK(s, r, f, { R: Kt(0), p: [0.05 * t.dims.s, p * t.dims.hw / 2, 0] });
    }
    s[t.jIndex.waist_pitch] = P(25 * rt, t.joints[t.jIndex.waist_pitch].min, t.joints[t.jIndex.waist_pitch].max);
    for (let f of ["l", "r"]) s[t.jIndex[`${f}_shoulder_pitch`]] = 70 * rt;
    let n = Yt(t, s, r), { c: a } = ze(t, n, []), i = t.mass * 9.81, l = ["l", "r"].map((f) => {
      let p = Me(t, n, f);
      return { link: t.feet[f].link, p: [P(a[0], p.p[0] - t.dims.heel, p.p[0] + t.dims.footLen - t.dims.heel), p.p[1], 0], f: [0, 0, i / 2] };
    }), c = ao(t, n, l), u = 0, d = "";
    return t.joints.forEach((f, p) => {
      if (f.group !== "leg" || !f.act) return;
      let _ = Math.abs(c[p]) / (1.3 * f.act.tau);
      _ > u && (u = _, d = f.name);
    }), { worst: u, joint: d, torque: u * 1.3 };
  }
  var Se = 1e-3, Ps = 1;
  var ar = 25;
  var ir = 0.85, Ae = 0.6;
  function lr(e, t, s) {
    for (let r = 0; r < s; r++) {
      let n = e[r * s + r];
      for (let i = 0; i < r; i++) n -= e[r * s + i] * e[r * s + i];
      n <= 1e-12 && (n = 1e-12);
      let a = Math.sqrt(n);
      e[r * s + r] = a;
      for (let i = r + 1; i < s; i++) {
        let l = e[i * s + r];
        for (let c = 0; c < r; c++) l -= e[i * s + c] * e[r * s + c];
        e[i * s + r] = l / a;
      }
    }
    let o = new Float64Array(s);
    for (let r = 0; r < s; r++) {
      let n = t[r];
      for (let a = 0; a < r; a++) n -= e[r * s + a] * o[a];
      o[r] = n / e[r * s + r];
    }
    for (let r = s - 1; r >= 0; r--) {
      let n = o[r];
      for (let a = r + 1; a < s; a++) n -= e[a * s + r] * o[a];
      o[r] = n / e[r * s + r];
    }
    return o;
  }
  var Ds = (e) => [0, -e[2], e[1], e[2], 0, -e[0], -e[1], e[0], 0], cr = (e) => {
    let t = Zt(e);
    return t < 1e-12 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : re(vt(e, 1 / t), t);
  }, hr = (e) => {
    let t = [e[0], e[3], e[6]], s = [e[1], e[4], e[7]];
    t = vt(t, 1 / Zt(t)), s = St(s, vt(t, It(t, s))), s = vt(s, 1 / Zt(s));
    let o = Xt(t, s);
    return [t[0], s[0], o[0], t[1], s[1], o[1], t[2], s[2], o[2]];
  }, bn = (e, t, s) => {
    let o = [s[0], s[1], s[2]], r = St([s[3], s[4], s[5]], Xt(t, o)), n = Ct(e, o), a = Ct(e, r);
    return [n[0], n[1], n[2], a[0], a[1], a[2]];
  }, ur = (e, t, s) => {
    let o = ye(e), r = Ct(o, [s[3], s[4], s[5]]), n = $t(Ct(o, [s[0], s[1], s[2]]), Xt(t, r));
    return [n[0], n[1], n[2], r[0], r[1], r[2]];
  }, dr = (e, t) => {
    let s = [e[0], e[1], e[2]], o = [e[3], e[4], e[5]], r = Xt(s, [t[0], t[1], t[2]]), n = $t(Xt(s, [t[3], t[4], t[5]]), Xt(o, [t[0], t[1], t[2]]));
    return [r[0], r[1], r[2], n[0], n[1], n[2]];
  }, wn = (e, t) => {
    let s = [e[0], e[1], e[2]], o = [e[3], e[4], e[5]], r = $t(Xt(s, [t[0], t[1], t[2]]), Xt(o, [t[3], t[4], t[5]])), n = Xt(s, [t[3], t[4], t[5]]);
    return [r[0], r[1], r[2], n[0], n[1], n[2]];
  }, bs = (e, t) => [e[0] + t[0], e[1] + t[1], e[2] + t[2], e[3] + t[3], e[4] + t[4], e[5] + t[5]], ws = (e, t) => {
    let s = [t[0], t[1], t[2]], o = [t[3], t[4], t[5]], r = $t(Ct(e.Ib, s), Xt(e.h, o)), n = St(vt(o, e.m), Xt(e.h, s));
    return [r[0], r[1], r[2], n[0], n[1], n[2]];
  };
  function pr(e) {
    let t = new Float64Array(36), s = Ds(e.h);
    for (let o = 0; o < 3; o++) for (let r = 0; r < 3; r++) t[o * 6 + r] = e.Ib[o * 3 + r], t[o * 6 + 3 + r] = s[o * 3 + r], t[(3 + o) * 6 + r] = -s[o * 3 + r];
    for (let o = 0; o < 3; o++) t[(3 + o) * 6 + 3 + o] = e.m;
    return t;
  }
  function fr(e, t) {
    let s = new Float64Array(36), o = Jt(e, Ds(t));
    for (let r = 0; r < 3; r++) for (let n = 0; n < 3; n++) s[r * 6 + n] = e[r * 3 + n], s[(3 + r) * 6 + 3 + n] = e[r * 3 + n], s[(3 + r) * 6 + n] = -o[r * 3 + n];
    return s;
  }
  function kn(e, t) {
    let s = new Float64Array(36);
    for (let o = 0; o < 6; o++) for (let r = 0; r < 6; r++) {
      let n = e[o * 6 + r];
      if (n !== 0) for (let a = 0; a < 6; a++) s[o * 6 + a] += n * t[r * 6 + a];
    }
    return s;
  }
  var mr = (e) => {
    let t = new Float64Array(36);
    for (let s = 0; s < 6; s++) for (let o = 0; o < 6; o++) t[o * 6 + s] = e[s * 6 + o];
    return t;
  }, gr = (e, t) => {
    let s = [0, 0, 0, 0, 0, 0];
    for (let o = 0; o < 6; o++) {
      let r = 0;
      for (let n = 0; n < 6; n++) r += e[o * 6 + n] * t[n];
      s[o] = r;
    }
    return s;
  };
  function xn(e) {
    let { dims: t, links: s } = e, o = t.s, r = t.r, n = (m) => m === "torso" ? [0.36 * r.torsoW, 0.42 * r.torsoD, 0.3 * t.torso] : m === "pelvis" ? [0.3 * r.torsoD, 0.32 * r.pelvisW, 0.35 * t.pelvisH] : m === "head" ? [0.32 * t.headH, 0.3 * t.headH, 0.32 * t.headH] : /thigh/.test(m) ? [r.thigh * 0.7, r.thigh * 0.7, t.thigh * 0.29] : /shin/.test(m) ? [r.shin * 0.7, r.shin * 0.7, t.shin * 0.29] : /upper_arm/.test(m) ? [r.ua * 0.7, r.ua * 0.7, t.ua * 0.29] : /forearm/.test(m) ? [r.fa * 0.7, r.fa * 0.7, t.fa * 0.29] : /hand/.test(m) ? [0.03 * o, 0.03 * o, t.handLen * 0.3] : /foot/.test(m) ? [t.footLen * 0.29, t.footW * 0.29, t.ankleH * 0.4] : [0.03 * o, 0.03 * o, 0.03 * o], a = s.map((m) => {
      let $ = Math.max(m.m, 0.05), v = m.m ? m.com : [0, 0, 0], I = new Array(9).fill(0);
      for (let q of m.masses) {
        let O = St(q.pos, v), H = It(O, O);
        for (let S = 0; S < 3; S++) for (let U = 0; U < 3; U++) I[S * 3 + U] += q.m * ((S === U ? H : 0) - O[S] * O[U]);
      }
      let w = n(m.name);
      I[0] += $ * (w[1] * w[1] + w[2] * w[2]), I[4] += $ * (w[0] * w[0] + w[2] * w[2]), I[8] += $ * (w[0] * w[0] + w[1] * w[1]);
      let A = It(v, v), z = I.map((q, O) => q + $ * ((O % 4 === 0 ? A : 0) - v[Math.floor(O / 3)] * v[O % 3]));
      return { m: $, h: vt(v, $), Ib: z, c: v, Ic: I };
    }), i = [], { footLen: l, footW: c, heel: u, ankleH: d } = t;
    for (let m of ["l", "r"]) {
      let $ = e.feet[m].link;
      for (let [q, O] of [[l - u, c / 2], [l - u, -c / 2], [-u, -c / 2], [-u, c / 2], [(l - u) * 0.45, c / 2], [(l - u) * 0.45, -c / 2]]) i.push({ link: $, p: [q, O, -d], r: 0, mu: ir, foot: m });
      let v = e.lIndex[`${m}_shin`];
      i.push({ link: v, p: [r.shin * 0.6, 0, 0], r: r.shin, mu: Ae, part: "knee" }), i.push({ link: v, p: [r.shin * 0.5, 0, -t.shin * 0.5], r: r.shin, mu: Ae, part: "shin" });
      let I = e.lIndex[`${m}_thigh`];
      i.push({ link: I, p: [0, 0, -t.thigh * 0.5], r: r.thigh, mu: Ae, part: "thigh" });
      let w = e.lIndex[`${m}_forearm`];
      i.push({ link: w, p: [0, 0, 0], r: r.fa, mu: Ae, part: "elbow" });
      let A = e.lIndex[`${m}_upper_arm`];
      i.push({ link: A, p: [0, 0, 0], r: r.ua * 1.1, mu: Ae, part: "shoulder" });
      let z = e.hands[m].link;
      i.push({ link: z, p: e.hands[m].grasp, r: 0.035 * o, mu: Ae, part: "hand" });
    }
    let f = e.lIndex.pelvis, p = e.lIndex.torso, _ = e.lIndex.head;
    for (let m of [1, -1]) i.push({ link: f, p: [-r.torsoD * 0.4, m * r.pelvisW / 2, t.pelvisH * 0.2], r: 0.05 * o, mu: Ae, part: "pelvis" }), i.push({ link: p, p: [-r.torsoD * 0.45, m * r.torsoW * 0.35, t.torso * 0.75], r: 0.05 * o, mu: Ae, part: "back" }), i.push({ link: p, p: [r.torsoD * 0.45, m * r.torsoW * 0.35, t.torso * 0.6], r: 0.05 * o, mu: Ae, part: "chest" });
    i.push({ link: f, p: [r.torsoD * 0.4, 0, t.pelvisH * 0.2], r: 0.05 * o, mu: Ae, part: "pelvis" }), i.push({ link: _, p: [0, 0, t.headH * 0.5], r: t.headH * 0.55, mu: Ae, part: "head" });
    let y = s.map((m, $) => {
      let v = [], I = $;
      for (; s[I].parentJoint >= 0; ) v.push(s[I].parentJoint), I = e.joints[s[I].parentJoint].parent;
      return v;
    });
    return { inertia: a, pts: i, anc: y };
  }
  var ks = class {
    constructor(t, s) {
      this.w = t, this.m = t.model, this.dm = s;
      let o = this.m.joints.length;
      this.n = o, this.N = o + 6, this.nu = new Float64Array(this.N), this.qdd = new Float64Array(o), this.tauA = new Float64Array(o), this.cmd = { qT: Float64Array.from(t.q), qdT: new Float64Array(o), ff: new Float64Array(o), kp: new Float64Array(o), kd: new Float64Array(o), limp: false }, this.anchors = /* @__PURE__ */ new Map(), this.contactF = [], this.terrain = t.terrainHeight ? (r, n) => t.terrainHeight(r, n) : () => 0, this.grf = 0, this.impact = 0, this.armature = this.m.joints.map((r) => r.act ? 0.053 * r.act.tau / (r.act.speed * r.act.speed) : 0), this.setGains(1);
    }
    setGains(t = 1, s = 1) {
      let o = this.m.joints, r = this.jointInertiaDiag || o.map(() => 0.05);
      o.forEach((n, a) => {
        if (!n.act) {
          this.cmd.kp[a] = 0, this.cmd.kd[a] = 0;
          return;
        }
        let i = t * Ps * n.act.tau / (10 * (Math.PI / 180));
        this.cmd.kp[a] = i, this.cmd.kd[a] = s * (2 * 0.9 * Math.sqrt(i * Math.max(0.01, r[a])) + 0.02 * n.act.tau);
      });
    }
    init(t, s) {
      let o = this.w;
      if (this.base = { R: o.base.R.slice(), p: o.base.p.slice() }, this.nu.fill(0), t && s > 0) {
        let r = ye(this.base.R), n = vt(St(this.base.p, t.p), 1 / s), a = Jt(this.base.R, ye(t.R)), i = [(a[7] - a[5]) / 2, (a[2] - a[6]) / 2, (a[3] - a[1]) / 2], l = Ct(r, vt(i, 1 / s)), c = Ct(r, n);
        for (let u = 0; u < 3; u++) this.nu[u] = P(l[u], -20, 20), this.nu[3 + u] = P(c[u], -10, 10);
      }
      for (let r = 0; r < this.n; r++) this.nu[6 + r] = o.qd[r] || 0;
      this.cmd.qT.set(o.q), this.cmd.qdT.fill(0), this.cmd.ff.fill(0), this.anchors.clear(), this.kin(), this.jointInertiaDiag = this.massMatrix().diag, this.setGains(1), this.temp = o.temp, this.tripped = o.tripped;
    }
    kin() {
      let t = this.m, s = this.w.q, o = new Array(t.links.length);
      o[0] = this.base, this.Xup = new Array(t.joints.length);
      for (let r = 0; r < t.joints.length; r++) {
        let n = t.joints[r], a = re(n.axis, s[r]), i = o[n.parent];
        o[n.child] = { R: Jt(i.R, a), p: ne(i, n.origin) }, this.Xup[r] = { E: ye(a), r: n.origin };
      }
      return this.X = o, o;
    }
    velocities() {
      let t = this.m, s = new Array(t.links.length);
      s[0] = Array.from(this.nu.subarray(0, 6));
      for (let o = 0; o < t.joints.length; o++) {
        let r = t.joints[o], n = this.Xup[o], a = bn(n.E, n.r, s[r.parent]), i = this.nu[6 + o];
        s[r.child] = [a[0] + r.axis[0] * i, a[1] + r.axis[1] * i, a[2] + r.axis[2] * i, a[3], a[4], a[5]];
      }
      return s;
    }
    bias(t) {
      let s = this.m, o = s.links.length, r = new Array(o), n = new Array(o), a = Ct(ye(this.base.R), [0, 0, -qt]);
      r[0] = [0, 0, 0, -a[0], -a[1], -a[2]];
      let i = this.dm.inertia;
      n[0] = bs(ws(i[0], r[0]), wn(t[0], ws(i[0], t[0])));
      for (let c = 0; c < s.joints.length; c++) {
        let u = s.joints[c], d = this.Xup[c], f = this.nu[6 + c], p = [u.axis[0] * f, u.axis[1] * f, u.axis[2] * f, 0, 0, 0], _ = u.child;
        r[_] = bs(bn(d.E, d.r, r[u.parent]), dr(t[_], p)), n[_] = bs(ws(i[_], r[_]), wn(t[_], ws(i[_], t[_])));
      }
      let l = new Float64Array(this.N);
      for (let c = s.joints.length - 1; c >= 0; c--) {
        let u = s.joints[c], d = n[u.child];
        l[6 + c] = u.axis[0] * d[0] + u.axis[1] * d[1] + u.axis[2] * d[2], n[u.parent] = bs(n[u.parent], ur(this.Xup[c].E, this.Xup[c].r, d));
      }
      for (let c = 0; c < 6; c++) l[c] = n[0][c];
      return l;
    }
    massMatrix() {
      let t = this.m, s = this.N, o = new Float64Array(s * s), r = this.dm.inertia.map((i) => pr(i)), n = this.Xup.map((i) => fr(i.E, i.r));
      for (let i = t.joints.length - 1; i >= 0; i--) {
        let l = t.joints[i], c = n[i], u = kn(mr(c), kn(r[l.child], c)), d = r[l.parent];
        for (let f = 0; f < 36; f++) d[f] += u[f];
      }
      for (let i = 0; i < t.joints.length; i++) {
        let l = t.joints[i], c = [l.axis[0], l.axis[1], l.axis[2], 0, 0, 0], u = gr(r[l.child], c), d = 6 + i;
        o[d * s + d] = c[0] * u[0] + c[1] * u[1] + c[2] * u[2];
        let f = l.child, p = i;
        for (; ; ) {
          let _ = n[p], y = [0, 0, 0, 0, 0, 0];
          for (let w = 0; w < 6; w++) {
            let A = 0;
            for (let z = 0; z < 6; z++) A += _[z * 6 + w] * u[z];
            y[w] = A;
          }
          u = y, f = t.joints[p].parent;
          let m = t.links[f].parentJoint;
          if (m < 0) {
            for (let w = 0; w < 6; w++) o[w * s + d] = u[w], o[d * s + w] = u[w];
            break;
          }
          let $ = t.joints[m].axis, v = $[0] * u[0] + $[1] * u[1] + $[2] * u[2], I = 6 + m;
          o[d * s + I] = v, o[I * s + d] = v, p = m;
        }
      }
      for (let i = 0; i < 6; i++) for (let l = 0; l < 6; l++) o[i * s + l] = r[0][i * 6 + l];
      for (let i = 0; i < t.joints.length; i++) o[(6 + i) * s + 6 + i] += this.armature[i];
      let a = [];
      for (let i = 0; i < t.joints.length; i++) a.push(o[(6 + i) * s + 6 + i]);
      return { M: o, diag: a, Ic0: r[0] };
    }
    pointJac(t, s) {
      let o = this.N, r = new Float64Array(3 * o), n = this.base.R, a = St(s, this.base.p), i = Ds(a), l = Jt(i, n);
      for (let c = 0; c < 3; c++) for (let u = 0; u < 3; u++) r[c * o + u] = -l[c * 3 + u], r[c * o + 3 + u] = n[c * 3 + u];
      for (let c of this.dm.anc[t]) {
        let u = this.m.joints[c], d = this.X[u.parent], f = Ct(d.R, u.axis), p = ne(d, u.origin), _ = Xt(f, St(s, p));
        r[6 + c] = _[0], r[o + 6 + c] = _[1], r[2 * o + 6 + c] = _[2];
      }
      return r;
    }
    tauAvail(t, s, o) {
      let r = this.m.joints[t].act;
      if (!r) return 0;
      let n = this.temp ? this.temp[t] : ar, a = Ps * r.tau * Ko(n, this.tripped && this.tripped[t]), i = 1.3 * r.speed;
      return o * s <= 0 ? a : a * Math.max(0, 1 - Math.abs(s) / i);
    }
    step(t = Se) {
      let s = this.m, o = this.w, r = this.n, n = this.N, a = o.q, i = this.nu;
      this.kin();
      let l = this.velocities(), c = this.bias(l), { M: u, diag: d } = this.massMatrix();
      this.jointInertiaDiag = d;
      let f = u, p = new Float64Array(n);
      for (let F = 0; F < n; F++) p[F] = -c[F];
      for (let F = 0; F < r; F++) {
        let tt = s.joints[F];
        if (tt.locked) {
          let et = 2 * Math.sqrt(4e3 * Math.max(0.01, d[F]));
          f[(6 + F) * n + 6 + F] += t * et + t * t * 4e3, p[6 + F] += -4e3 * (a[F] + t * i[6 + F]) - et * i[6 + F];
          continue;
        }
        let mt = a[F] > tt.max ? a[F] - tt.max : a[F] < tt.min ? a[F] - tt.min : 0;
        if (mt !== 0) {
          let ct = 40 * Ps * tt.act.tau, et = 2 * Math.sqrt(ct * Math.max(0.01, d[F]));
          f[(6 + F) * n + 6 + F] += t * et + t * t * ct, p[6 + F] += -ct * (mt + t * i[6 + F]) - et * i[6 + F];
        }
      }
      let _ = s.mass, y = _ * qt / (6 * 15e-4), m = 2 * 0.9 * Math.sqrt(y * (_ / 6)), $ = [], v = this.dm.pts;
      for (let F = 0; F < v.length; F++) {
        let tt = v[F], mt = this.X[tt.link], ct = ne(mt, tt.p), at = this.terrain(ct[0], ct[1]) + tt.r - ct[2];
        if (at <= -2e-3) {
          this.anchors.delete(F);
          continue;
        }
        let ht = this.pointJac(tt.link, ct), pt = [0, 0, 0];
        for (let h = 0; h < 3; h++) {
          let x = 0;
          for (let g = 0; g < n; g++) x += ht[h * n + g] * i[g];
          pt[h] = x;
        }
        let L = at - t * pt[2], ot = y * L - m * pt[2];
        if (at <= 0 || ot <= 0) {
          this.anchors.delete(F);
          continue;
        }
        let Q = [ct[0], ct[1], ct[2] - tt.r], dt = this.anchors.get(F);
        dt || (dt = [Q[0], Q[1]], this.anchors.set(F, dt));
        let xt = y, bt = m, Mt = [-xt * (Q[0] + t * pt[0] - dt[0]) - bt * pt[0], -xt * (Q[1] + t * pt[1] - dt[1]) - bt * pt[1]], Gt = Math.hypot(Mt[0], Mt[1]), T = tt.mu * ot, W = Gt > T, C = W ? [0, 0, y] : [xt, xt, y], ft = W ? [0.15 * bt, 0.15 * bt, m] : [bt, bt, m], K = [0, 0, y * (at - t * pt[2]) - m * pt[2]];
        if (W) {
          let h = [Mt[0] / Gt, Mt[1] / Gt];
          K[0] = h[0] * T, K[1] = h[1] * T, dt[0] = Q[0] + t * pt[0] + h[0] * T / xt, dt[1] = Q[1] + t * pt[1] + h[1] * T / xt;
        } else K[0] = -xt * (Q[0] + t * pt[0] - dt[0]) - bt * pt[0], K[1] = -xt * (Q[1] + t * pt[1] - dt[1]) - bt * pt[1];
        for (let h = 0; h < 3; h++) {
          let x = t * ft[h] + t * t * C[h], g = h * n, b = [0, 1, 2, 3, 4, 5, ...this.dm.anc[tt.link].map((M) => 6 + M)];
          for (let M of b) {
            let E = ht[g + M];
            if (E === 0 || (p[M] += E * K[h], x === 0)) continue;
            let R = x * E;
            for (let j of b) f[M * n + j] += R * ht[g + j];
          }
        }
        $.push({ ci: F, link: tt.link, p: Q, f: K, foot: tt.foot, part: tt.part, slip: W, J: ht, Kd: C, Cd: ft, pv: pt, pen: at });
      }
      let I = this.cmd, w = I.limp ? I.kp.map((F) => F * 0.04) : I.kp, A = I.limp ? I.kd.map((F) => F * 0.25) : I.kd, z = new Int8Array(r), q = new Float64Array(r), O = null, H = Float64Array.from(f);
      for (let F = 0; F < 3; F++) {
        let tt = Float64Array.from(H), mt = Float64Array.from(p);
        for (let et = 0; et < r; et++) {
          if (!s.joints[et].act) continue;
          let at = 6 + et;
          if (z[et]) {
            mt[at] += q[et];
            continue;
          }
          tt[at * n + at] += t * A[et] + t * t * w[et], mt[at] += I.ff[et] + w[et] * (I.qT[et] - a[et] - t * i[at]) + A[et] * (I.qdT[et] - i[at]);
        }
        O = lr(tt, mt, n);
        let ct = false;
        for (let et = 0; et < r; et++) {
          if (!s.joints[et].act || z[et]) continue;
          let at = 6 + et, ht = I.ff[et] + w[et] * (I.qT[et] - a[et] - t * i[at]) + A[et] * (I.qdT[et] - i[at] - t * O[at]), pt = this.tauAvail(et, i[at], Math.sign(ht));
          Math.abs(ht) > pt && (z[et] = 1, q[et] = Math.sign(ht) * pt, ct = true);
        }
        if (!ct) break;
      }
      for (let F = 0; F < r; F++) {
        if (!s.joints[F].act) {
          this.tauA[F] = 0;
          continue;
        }
        let tt = 6 + F;
        this.tauA[F] = z[F] ? q[F] : I.ff[F] + w[F] * (I.qT[F] - a[F] - t * i[tt]) + A[F] * (I.qdT[F] - i[tt] - t * O[tt]);
      }
      this.sat = z;
      let S = 0, U = [];
      for (let F of $) {
        let tt = [0, 0, 0];
        for (let ct = 0; ct < 3; ct++) {
          let et = 0;
          for (let at = 0; at < n; at++) et += F.J[ct * n + at] * (i[at] + t * O[at]);
          tt[ct] = et;
        }
        let mt = F.f.map((ct, et) => ct - (t * F.Cd[et] + t * t * F.Kd[et]) * (tt[et] - F.pv[et]) / t);
        S += Math.max(0, mt[2]), U.push({ link: F.link, p: F.p, f: mt, foot: F.foot, part: F.part, slip: F.slip });
      }
      this.contactF = U, this.grf = S;
      for (let F = 0; F < n; F++) this.qdd[F - 6] = F >= 6 ? O[F] : 0, i[F] += t * O[F];
      let B = [i[0], i[1], i[2]], V = [i[3], i[4], i[5]], it = this.base.R;
      this.base = { R: hr(Jt(it, cr(vt(B, t)))), p: $t(this.base.p, Ct(it, vt(V, t))) };
      for (let F = 0; F < r; F++) a[F] += t * i[6 + F];
      this.kin();
    }
    momentum() {
      let t = this.velocities(), s = this.dm.inertia, o = 0, r = [0, 0, 0], n = this.X.map((l, c) => ne(l, s[c].c));
      this.m.links.forEach((l, c) => {
        o += s[c].m, r = $t(r, vt(n[c], s[c].m));
      }), r = vt(r, 1 / o);
      let a = [0, 0, 0], i = [0, 0, 0];
      return this.m.links.forEach((l, c) => {
        let u = this.X[c], d = t[c], f = Ct(u.R, [d[0], d[1], d[2]]), p = Ct(u.R, [d[3], d[4], d[5]]), _ = $t(p, Xt(f, Ct(u.R, s[c].c)));
        a = $t(a, vt(_, s[c].m));
        let y = Jt(Jt(u.R, s[c].Ic), ye(u.R));
        i = $t(i, $t(Xt(St(n[c], r), vt(_, s[c].m)), Ct(y, f)));
      }), { m: o, c: r, v: vt(a, 1 / o), L: i };
    }
    centroidalInertia(t) {
      let s = this.dm.inertia, o = new Array(9).fill(0);
      return this.m.links.forEach((r, n) => {
        let a = this.X[n], i = Jt(Jt(a.R, s[n].Ic), ye(a.R)), l = St(ne(a, s[n].c), t), c = It(l, l);
        for (let u = 0; u < 9; u++) o[u] += i[u] + s[n].m * ((u % 4 === 0 ? c : 0) - l[Math.floor(u / 3)] * l[u % 3]);
      }), o;
    }
    omegaW() {
      return Ct(this.base.R, [this.nu[0], this.nu[1], this.nu[2]]);
    }
    velW() {
      return Ct(this.base.R, [this.nu[3], this.nu[4], this.nu[5]]);
    }
    energy() {
      let { M: t } = this.massMatrix(), s = 0;
      for (let o = 0; o < this.N; o++) {
        let r = 0;
        for (let n = 0; n < this.N; n++) r += t[o * this.N + n] * this.nu[n];
        s += 0.5 * this.nu[o] * r;
      }
      return s;
    }
  };
  var ae = ["l", "r"];
  function So(e, t) {
    let s = e.momentum(), o = e.base.R, r = e.omegaW(), n = t ? t() : null, a = n ? Jt(re([1, 0, 0], n[0]), Jt(re([0, 1, 0], n[1]), o)) : o, i = n ? $t(r, [n[2], n[3], n[4]]) : r, l = {};
    for (let u of ae) {
      let d = Me(e.m, e.X, u), f = 0;
      for (let p of e.contactF) p.foot === u && (f += Math.max(0, p.f[2]));
      l[u] = { S: d, fz: f, on: f > 0.04 * s.m * qt };
    }
    let c = 0;
    for (let u of e.contactF) u.foot || (c += Math.max(0, u.f[2]));
    return { ...s, R: a, om: i, feet: l, body: c };
  }
  var yr = (e) => ({ fwd: [Math.cos(e), Math.sin(e), 0], lat: [-Math.sin(e), Math.cos(e), 0] });
  function Ao(e, t, s, o, r, n = "lin") {
    let a = e.m, { footLen: i, footW: l } = a.dims, c = r.length, u = new Float64Array(e.n);
    if (!c) return { tau: u, scale: 0 };
    let d = s.slice();
    d[2] = Math.max(d[2], 0.05 * t.m * qt);
    let f = r.map((V) => t.feet[V].S.p), p = vt(f.reduce((V, it) => $t(V, it), [0, 0, 0]), 1 / c), _ = St(p, t.c), y = (V) => {
      let it = r.map(() => vt(V, 1 / c)), F = St(o, Xt(_, V));
      if (c === 2) {
        let ct = St(f[0], f[1]), et = It(ct, ct) || 1e-9, at = Xt(ct, [0, 0, 1]), ht = It(at, at) || 1e-9, pt = It(F, at) / ht;
        pt = P(pt, -0.45 * V[2], 0.45 * V[2]), it[0] = $t(it[0], [0, 0, pt]), it[1] = $t(it[1], [0, 0, -pt]), F = St(F, vt(at, pt));
      }
      let tt = [], mt = [0, 0, 0];
      return r.forEach((ct, et) => {
        let at = t.feet[ct].S.R, ht = Ct(ye(at), vt(F, 1 / c)), pt = Math.max(0, it[et][2]), L = [0.8 * (l / 2) * pt, 0.8 * (i / 2) * pt, 0.04 * pt], ot = ht.map((Q, dt) => P(Q, -L[dt], L[dt]));
        tt.push(Ct(at, ot)), mt = $t(mt, Ct(at, St(ht, ot)));
      }), { fs: it, ms: tt, deficit: mt };
    }, m = y(d), $ = d.slice(), v = (V) => {
      let it = o;
      o = [0, 0, 0];
      let F = y(V);
      return o = it, F;
    }, I = -_[2];
    if (n !== "lin" && I > 0.05 && (Math.abs(m.deficit[0]) > 1e-6 || Math.abs(m.deficit[1]) > 1e-6)) {
      let V = [-m.deficit[1] / I, m.deficit[0] / I, 0];
      d = $t(d, V), m = y(d);
    }
    let w = 0.75, A = Math.hypot(d[0], d[1]);
    if (A > w * d[2]) {
      let V = w * d[2] / A;
      d = [d[0] * V, d[1] * V, d[2]], m = y(d);
    }
    e.kin();
    let z = e.bias(e.velocities()), q = n === "turn" ? v($) : null, O = [];
    r.forEach((V, it) => {
      let F = t.feet[V].S.p;
      for (let tt of a.chains[`${V}_leg`]) {
        let mt = a.joints[tt], ct = e.X[mt.parent], et = Ct(ct.R, mt.axis), at = ne(ct, mt.origin), ht = (ot, Q) => It(et, $t(Xt(St(F, at), ot), Q)), pt = ht(m.fs[it], m.ms[it]), L = q ? ht(q.fs[it], q.ms[it]) : pt;
        O.push({ ji: tt, j: mt, h: z[6 + tt], A: L, B: pt - L });
      }
    });
    let H = (V, it) => {
      let F = 0, tt = null;
      for (let mt of O) {
        if (!mt.j.act) continue;
        let ct = mt.h - V * mt.A - it * mt.B, et = e.tauAvail(mt.ji, e.nu[6 + mt.ji], Math.sign(ct));
        et > 0.15 * mt.j.act.tau && Math.abs(ct) / et > F && (F = Math.abs(ct) / et, tt = mt.j.name);
      }
      return { worst: F, who: tt };
    }, S = 1, U = 1;
    if (n === "turn") {
      let V = false;
      for (U = 1; U > 0.15 && !V; U -= 0.1) {
        for (S = 1; S >= 0.33; S -= 0.03) if (H(S, U).worst <= 1) {
          V = true;
          break;
        }
        if (V) break;
      }
      V || (S = 0.25, U = 0.2);
    } else {
      let V = H(1, 1);
      V.worst > 1 && (S = U = Math.max(0.2, 1 / V.worst));
    }
    Ao.worst = H(S, U).who;
    for (let V of O) u[V.ji] = V.h - S * V.A - U * V.B;
    let B = S;
    return Ao.turnScale = U, { tau: u, scale: B, F: d, fs: m.fs, ms: m.ms, deficit: m.deficit, Mc: o };
  }
  function Zo(e, t, s, o, r = {}) {
    let n = e.m, { footLen: a } = n.dims;
    if (!t.feet.l.on || !t.feet.r.on) return null;
    e.kin();
    let i = e.bias(e.velocities()), l = [0, 0, 1], c = [], u = [];
    for (let w of ae) {
      let A = t.feet[w].S;
      for (let z of n.chains[`${w}_leg`]) {
        let q = n.joints[z];
        if (!q.act) continue;
        let O = e.X[q.parent], H = Ct(O.R, q.axis), S = ne(O, q.origin), U = St(A.p, S), B = [It(H, Xt(U, s.fwd)), It(H, Xt(U, l)), It(H, s.lat)], V = i[6 + z];
        u.push({ ji: z, A: B, h: V });
        let it = e.nu[6 + z], F = e.tauAvail(z, it, 1), tt = e.tauAvail(z, it, -1);
        c.push([[-B[0], -B[1], -B[2]], F - V]), c.push([B, tt + V]);
      }
    }
    let d = 0.8 * (a / 2);
    c.push([[0, -d, 1], 0], [[0, -d, -1], 0]), c.push([[1, -0.7, 0], 0], [[-1, -0.7, 0], 0]);
    let f = (r.fzMin ?? 0.04 * t.m * qt) / 2;
    c.push([[0, -1, 0], -f], [[0, 1, 0], (r.fzMax ?? 6 * t.m * qt) / 2]), r.fxLo != null && c.push([[-1, 0, 0], -r.fxLo / 2]), r.fxHi != null && c.push([[1, 0, 0], r.fxHi / 2]);
    let p = [0, 0, 0];
    for (let w of ae) {
      let A = St(t.feet[w].S.p, t.c);
      p[0] += It(s.lat, Xt(A, s.fwd)), p[1] += It(s.lat, Xt(A, l)), p[2] += 1;
    }
    r.myLo != null && c.push([[-p[0], -p[1], -p[2]], -r.myLo]), r.myHi != null && c.push([p, r.myHi]);
    let _ = [o.fx ?? 0, 2 * (o.fz ?? 1) + (o.my ?? 0) * p[1], 0];
    _[0] += (o.my ?? 0) * p[0], _[2] += (o.my ?? 0) * p[2];
    let y = c.length, m = null, $ = -1 / 0, v = (w) => c.every(([A, z]) => A[0] * w[0] + A[1] * w[1] + A[2] * w[2] <= z + 1e-6);
    for (let w = 0; w < y; w++) for (let A = w + 1; A < y; A++) for (let z = A + 1; z < y; z++) {
      let [q, O] = c[w], [H, S] = c[A], [U, B] = c[z], V = q[0] * (H[1] * U[2] - H[2] * U[1]) - q[1] * (H[0] * U[2] - H[2] * U[0]) + q[2] * (H[0] * U[1] - H[1] * U[0]);
      if (Math.abs(V) < 1e-9) continue;
      let it = [(O * (H[1] * U[2] - H[2] * U[1]) - q[1] * (S * U[2] - H[2] * B) + q[2] * (S * U[1] - H[1] * B)) / V, (q[0] * (S * U[2] - H[2] * B) - O * (H[0] * U[2] - H[2] * U[0]) + q[2] * (H[0] * B - S * U[0])) / V, (q[0] * (H[1] * B - S * U[1]) - q[1] * (H[0] * B - S * U[0]) + O * (H[0] * U[1] - H[1] * U[0])) / V], F = _[0] * it[0] + _[1] * it[1] + _[2] * it[2];
      F > $ && v(it) && ($ = F, m = it);
    }
    if (!m) return null;
    Zo.debug && console.log("LP", JSON.stringify({ My: p, cobj: _, best: m, n: y }));
    let I = new Float64Array(e.n);
    for (let w of u) I[w.ji] = w.h - (w.A[0] * m[0] + w.A[1] * m[1] + w.A[2] * m[2]);
    return { tau: I, Fx: 2 * m[0], Fz: 2 * m[1], my: m[2], My: p[0] * m[0] + p[1] * m[1] + p[2] * m[2], ok: true };
  }
  function je(e, t, s, o) {
    let r = e.jIndex[s];
    if (r === void 0) return;
    let n = e.joints[r];
    t[r] = n.locked ? 0 : P(o, n.min, n.max);
  }
  var Mn = { rest: { shoulder_pitch: 0, elbow: 14, shoulder_roll: 6 }, back: { shoulder_pitch: -45, elbow: 25, shoulder_roll: 8 }, up: { shoulder_pitch: 165, elbow: 10, shoulder_roll: 12 }, forward: { shoulder_pitch: 90, elbow: 15, shoulder_roll: 10 }, tuck: { shoulder_pitch: 75, elbow: 100, shoulder_roll: 10 }, land: { shoulder_pitch: 55, elbow: 35, shoulder_roll: 22 } };
  function To(e, t, s) {
    let o = Mn[s] || Mn.rest;
    for (let r of ae) for (let n in o) je(e, t, `${r}_${n}`, o[n] * rt);
    for (let r of ["l_shoulder_yaw", "r_shoulder_yaw", "l_wrist_yaw", "r_wrist_yaw", "l_wrist_pitch", "r_wrist_pitch", "waist_yaw", "waist_pitch", "waist_roll", "neck_yaw", "neck_pitch"]) je(e, t, r, 0);
  }
  function vn(e, t, s, o) {
    let r = Yt(t, s, o), n = e.inertia, a = 0, i = [0, 0, 0];
    return r.forEach((l, c) => {
      a += n[c].m, i = $t(i, vt(ne(l, n[c].c), n[c].m));
    }), { X: r, c: vt(i, 1 / a) };
  }
  function jn(e, t) {
    let s = [0, 0, 0];
    for (let o of ae) s = $t(s, t[o].p);
    return vt(s, 0.5);
  }
  function Ws(e, t, s, { depth: o = 0, lean: r = 0, yaw: n = 0, arms: a = "rest", comShift: i = 0 } = {}) {
    let l = e.model, c = Float64Array.from(e.q);
    To(l, c, a);
    let u = $t(jn(l, s), vt([Math.cos(n), Math.sin(n), 0], i)), d = (s.l.p[2] + s.r.p[2]) / 2 + be(l) - 0.02 - o, f = { R: Jt(Kt(n), re([0, 1, 0], r)), p: [u[0], u[1], d] };
    for (let p = 0; p < 5; p++) {
      for (let y of ae) e.legIK(c, f, y, s[y]);
      let { c: _ } = vn(t, l, c, f);
      f.p = [f.p[0] + (u[0] - _[0]), f.p[1] + (u[1] - _[1]), d];
    }
    for (let p of ae) e.legIK(c, f, p, s[p]);
    return { q: c, base: f };
  }
  function xs(e, t, s, o, r, n = 0.9) {
    let a = t.m, i = t.base, l = a.dims.thigh + a.dims.shin, c = [-Math.sin(r), Math.cos(r), 0], u = [Math.cos(r), Math.sin(r), 0], d = P(It(o.L, c) / (o.m * qt * 0.5), -0.08, 0.08), f = P(0.08 * It(o.v, u) + d, -0.25, 0.25);
    for (let p of ae) {
      let _ = p === "l" ? 1 : -1, y = ne(i, a.joints[a.jIndex[`${p}_hip_yaw`]].origin), m = Math.max(0.35 * l, Math.min(n * l, y[2] - a.dims.ankleH)), $ = $t($t([o.c[0], o.c[1], y[2] - m - a.dims.ankleH], vt(c, _ * a.dims.hw / 2)), vt(u, f)), v = e.legIK(s, i, p, { R: Kt(r), p: $ });
      p === "l" && (xs.dbg = { tgt: $.map((I) => +I.toFixed(2)), err: +v.toFixed(3), sole: ne(Yt(a, s, i)[a.feet.l.link], a.feet.l.sole).map((I) => +I.toFixed(2)) });
    }
  }
  function _r(e, t, s, o = [0, 0, 0], r = [0, 0, 0]) {
    return Ao(e, t, vt($t(o, [0, 0, qt]), t.m), r, s, "lin");
  }
  function $n(e, t, s) {
    let o = e.model, r = { height: s.height ?? 0, forward: s.forward ?? 0, lateral: s.lateral ?? 0, twist: s.twist ?? 0, flip: s.flip || "none", crouch: s.crouch ?? null, tuck: P(s.tuck ?? 1, 0, 1), arms: s.arms !== false, turns: s.turns ?? 1, spin: P(s.spin ?? 2.5, 0.2, 6), mode: s.mode || (s.flip === "back" || s.flip === "front" ? "lp" : "force"), jt: s.jt || null, prio: s.prio || "turn", turnStart: s.turnStart ?? 0, split: s.split ?? 0.7, lean: s.lean ?? null, comShift: s.comShift ?? null }, n = r.flip === "back" ? -1 : r.flip === "front" ? 1 : 0, a = o.dims.thigh + o.dims.shin, i = P(r.crouch ?? (n ? 0.38 : 0.28) * a, 0.04, 0.45 * a), l = 0.6, c = "crouch", u = 0, d = null, f = 0, p = null, _ = 0, y = 0, m = 0, $ = null, v = null, I = null, w = null, A = { phase: c }, z = -1 / 0, q = false, O = null, H = 0, S = 0, U = 3, B = 9, V = null, it = null, F = [0, 0, -qt], tt = (ht, pt) => {
      let { X: L, c: ot } = vn(t, o, ht, pt), Q = br(o, t, L, ot);
      return It(p.lat, Ct(Q, p.lat));
    };
    function mt(ht, pt) {
      let L = r.tuck;
      for (let ot of ae) {
        let Q = o.joints[o.jIndex[`${ot}_hip_pitch`]], dt = o.joints[o.jIndex[`${ot}_knee`]];
        je(o, ht, `${ot}_hip_pitch`, pt === "tuck" ? (0.3 + 0.65 * L) * Q.max : 0.3 * Q.max), je(o, ht, `${ot}_knee`, pt === "tuck" ? (0.3 + 0.65 * L) * dt.max : 0.35 * dt.max);
        for (let xt of ["ankle_pitch", "ankle_roll", "hip_roll", "hip_yaw"]) je(o, ht, `${ot}_${xt}`, 0);
      }
      To(o, ht, "tuck");
    }
    let ct = (ht) => ({ l: ht.feet.l.S, r: ht.feet.r.S }), et = (ht, pt, L, ot, Q, dt = [0, 0, 0], xt = 1, bt = 1) => {
      let Mt = ht.cmd, Gt = Le(P(L, 0, 1));
      for (let W = 0; W < ht.n; W++) Mt.qT[W] = I[W] + (w[W] - I[W]) * Gt;
      if (V && Q > 0) for (let W = 0; W < ht.n; W++) Mt.qdT[W] = (Mt.qT[W] - V[W]) / Q;
      if (V = Float64Array.from(Mt.qT), ot.length) {
        let W = jn(o, ct(pt)), C = It(St(pt.c, W), p.fwd) + (n ? 0.2 : 0.35) * It(pt.v, p.fwd), ft = P(-3.5 * C, -14 * rt, 14 * rt);
        for (let h of ae) Mt.qT[o.jIndex[`${h}_ankle_pitch`]] += ft;
        let K = P((n ? 3 : 0) * C, -20 * rt, 20 * rt);
        if (K) for (let h of ae) Mt.qT[o.jIndex[`${h}_hip_pitch`]] += K;
      }
      ht.setGains(xt, bt);
      let T = ot.length ? _r(ht, pt, ot, dt, r.twist && c !== "crouch" ? $t([-pt.L[0] * TW[0], -pt.L[1] * TW[0], -pt.L[2] * TW[1]], (() => { let q = hs(pt.R, Kt(Et(pt.R))), b = pt.m * TW[2]; return [q[0] * b, q[1] * b, 0]; })()) : [0, 0, 0]) : null;
      if (Mt.ff.fill(0), T) for (let W of ae) for (let C of o.chains[`${W}_leg`]) Mt.ff[C] = T.tau[C] * 0.85;
      return T;
    }, at = (ht, pt, L) => {
      let ot = pt - H;
      H = pt;
      let Q = ht.cmd, dt = Q.qT;
      if (!d) {
        d = L.c.slice(), f = (Et(L.feet.l.S.R) + Et(L.feet.r.S.R)) / 2, p = yr(f), I = Float64Array.from(e.q);
        let K = (r.lean ?? P(i / (0.28 * a) * (n < 0 ? 34 : 40), 0, 48)) * rt;
        w = Ws(e, t, ct(L), { depth: i, lean: K, yaw: f, arms: r.arms ? "back" : "rest", comShift: r.comShift != null ? r.comShift : n < 0 ? -0.21 * a : n > 0 ? 0.03 : P(r.forward * 0.05, -0.03, 0.04) }).q;
        let h = Float64Array.from(e.q);
        mt(h, "tuck"), U = tt(h, ht.base);
        let x = Float64Array.from(e.q);
        mt(x, "open"), To(o, x, "land"), B = tt(x, ht.base);
      }
      let xt = It(L.om, p.lat);
      c !== "crouch" && (_ += xt * ot), u += ot, z = Math.max(z, L.c[2]);
      let bt = ae.filter((K) => L.feet[K].on), Mt = Math.acos(P(L.R[8], -1, 1)), Gt = (K) => {
        c = K, u = 0, V = null;
      }, T = (K, h, x, g = 0.02) => {
        let b = Ao(ht, L, K, h, bt.length ? bt : ae, x);
        A.dbg = { Mc: h.map((M) => +M.toFixed(0)), def: b.deficit.map((M) => +M.toFixed(0)), F: b.F.map((M) => +M.toFixed(0)), sc: +b.scale.toFixed(2), be: +(Ao.turnScale ?? 1).toFixed(2), worst: Ao.worst };
        for (let M of ae) for (let E of o.chains[`${M}_leg`]) Q.ff[E] = b.tau[E], Q.kp[E] = 0, Q.kd[E] = g * (o.joints[E].act ? o.joints[E].act.tau : 0), Q.qT[E] = e.q[E], Q.qdT[E] = 0;
        return b;
      }, W = (K) => {
        To(o, dt, K);
        let h = o.joints;
        for (let x = 0; x < ht.n; x++) /^(l|r)_(hip|knee|ankle)/.test(h[x].name) || (Q.qdT[x] = 0);
      }, C = (K, h = 120, x = 22) => {
        let g = hs(L.R, K), b = L.m * 0.08;
        return $t(vt(g, h * b), vt(L.om, -x * b));
      }, ft = () => O ? true : (Mt > (c === "push" ? 88 : 78) * rt ? O = "tipped over" : L.body > 0.2 * L.m * qt ? O = "hit the ground with its body" : !bt.length && c !== "flight" && c !== "push" && L.c[2] < d[2] - 0.6 * a && (O = "collapsed"), !!O);
      if (c === "crouch") {
        if (et(ht, L, u / l, bt, ot), ft()) return Vo(ht, e, O);
        u >= l + 0.1 && (Gt("push"), Q.qT.set(e.q));
      } else if (c === "push" && r.mode === "joint") {
        ht.setGains(6, 0.25);
        let K = r.jt || {};
        for (let h of ae) {
          je(o, dt, `${h}_hip_pitch`, (K.hip ?? (n < 0 ? -20 : -2)) * rt), je(o, dt, `${h}_knee`, 0);
          let x = e.q[o.jIndex[`${h}_knee`]];
          je(o, dt, `${h}_ankle_pitch`, x < (K.ankKn ?? 45) * rt ? (K.ank ?? -40) * rt : e.q[o.jIndex[`${h}_ankle_pitch`]]);
          for (let g of ["hip_roll", "hip_yaw", "ankle_roll"]) je(o, dt, `${h}_${g}`, 0);
        }
        if (Q.ff.fill(0), Q.qdT.fill(0), To(o, dt, r.arms ? "up" : "rest"), K.waist != null && je(o, dt, "waist_pitch", K.waist * rt), K.arm != null) for (let h of ae) je(o, dt, `${h}_shoulder_pitch`, K.arm * rt);
        if (S = bt.length ? 0 : S + ot, A.vzMax = Math.max(A.vzMax ?? 0, L.v[2]), (S > 0.01 || u > 0.6) && (Gt("flight"), m = pt, $ = L.c.slice(), A.takeoff = { vz: L.v[2], vf: It(L.v, p.fwd), L: It(L.L, p.lat), Ltarget: y, theta: _ }, ht.setGains(1)), ft()) return Vo(ht, e, O);
      } else if (c === "push") {
        let K = r.height > 0 ? Math.sqrt(2 * qt * r.height) : 99, h = 2 * (r.height > 0 ? P(K, 1, 6) : 1.2) / qt, x = $t(vt(p.fwd, P(r.forward / Math.max(0.25, h), -1, 1)), vt(p.lat, P(r.lateral / Math.max(0.25, h), -0.6, 0.6))), g = K < 50 ? P((K - L.v[2]) * 30, -qt, 5 * qt) : 5 * qt, b = vt(St([(x[0] - L.v[0]) * 10 * P(u / 0.05, 0.2, 1), (x[1] - L.v[1]) * 10 * P(u / 0.05, 0.2, 1), (g + qt) * P(u / 0.05, 0.2, 1) - qt], F), L.m), M;
        if (n) {
          it === null && (it = L.c[2]);
          let D = P((L.c[2] - it) / Math.max(0.05, d[2] - it), 0, 1), J = r.spin * (0.02 + 0.11 * D), nt = It(L.L, p.lat), X = Math.max(1, L.v[2] + 0.4), kt = (X + Math.sqrt(X * X + 2 * qt * 0.25)) / qt, ut = Math.min(0.25, 0.4 * kt);
          y = n * 2 * Math.PI * r.turns / ((kt - ut) / (U * r.tuck + B * (1 - r.tuck)) + ut / B);
          let gt = Math.abs(nt) < Math.abs(y) * 1.1 && D >= r.turnStart ? J * Math.max(ht.grf, L.m * qt) : 0;
          M = $t(vt(p.lat, n * gt), vt(p.fwd, -It(L.L, p.fwd) * 8)), M = $t(M, [0, 0, -L.L[2] * 8]);
        } else {
          M = $t(vt(L.L, -25), C(Kt(f), 30, 0));
          if (r.twist) {
            // Push off with enough spin about the vertical to face the new way when landing.
            let D = (r.height > 0 ? Math.sqrt(2 * qt * r.height) : 1.2) * 2 / qt + 0.12, J = L.m * TW[3] * e.params.height_m * e.params.height_m * r.twist / D;
            M = $t(vt(L.L, -25 - TW[4]), C(Kt(Et(L.R)), 30, 0)), M[2] = P((J - L.L[2]) * 30, -TW[5] * L.m * qt, TW[5] * L.m * qt);
          }
        }
        let E = null;
        if (r.mode === "lp") {
          let D = L.m * qt, J = It(b, p.fwd), nt = It(M, p.lat), X;
          if (n && Math.abs(nt) > 1e-6) {
            let ut = P((L.c[2] - it) / Math.max(0.05, d[2] - it), 0, 1) < r.split ? r.spin * 0.1 * D : 0, gt = n < 0 ? { myHi: -ut } : { myLo: ut };
            X = Zo(ht, L, p, { fz: 1 }, { fxLo: -0.7 * D, fxHi: 0.7 * D, ...gt }) || Zo(ht, L, p, { fz: 0.05, my: n * 10 }, { fxLo: -0.7 * D, fxHi: 0.7 * D });
          } else X = Zo(ht, L, p, { fz: 1 }, { fxLo: J - 0.08 * D, fxHi: J + 0.08 * D, myLo: nt - 0.02 * D, myHi: nt + 0.02 * D });
          if (X) {
            for (let kt of ae) for (let ut of o.chains[`${kt}_leg`]) Q.ff[ut] = X.tau[ut], Q.kp[ut] = 0, Q.kd[ut] = 1e-3 * (o.joints[ut].act ? o.joints[ut].act.tau : 0), Q.qT[ut] = e.q[ut], Q.qdT[ut] = 0;
            E = { scale: 1 }, A.dbg = { lp: [+X.Fx.toFixed(0), +X.Fz.toFixed(0), +X.My.toFixed(0)] };
          }
        }
        E || (E = T(b, M, n && Math.hypot(...M) > 1e-6 ? r.prio : "lin", 1e-3)), A.push_scale = Math.min(A.push_scale ?? 1, E.scale), W(r.arms ? "up" : "rest"), S = bt.length ? 0 : S + ot, A.vzMax = Math.max(A.vzMax ?? 0, L.v[2]);
        let R = ae.every((D) => e.q[o.jIndex[`${D}_knee`]] < 8 * rt), j = u > 0.12 && A.vzMax > 0.3 && L.v[2] < 0.6 * A.vzMax;
        if (!n && A.vzMax < 0.6 && (S > 0.01 || j || u > 1) ? (A.noTakeoff = true, Gt("land"), v = L.c.slice(), A.landing = { t: 0, theta: _, vz: L.v[2], tilt: Mt / rt }, Q.ff.fill(0), Q.qdT.fill(0), ht.setGains(1)) : (S > 0.01 || R || j || u > 1) && (Gt("flight"), m = pt, $ = L.c.slice(), A.takeoff = { vz: L.v[2], vf: It(L.v, p.fwd), L: It(L.L, p.lat), Ltarget: y, theta: _ }, ht.setGains(1), Q.ff.fill(0), Q.qdT.fill(0), u > 0.95 && bt.length && (A.stuck = true)), ft()) return Vo(ht, e, O);
      } else if (c === "flight") {
        if (r.twist) f = Et(L.R) + P(L.om[2] * TW[6], -0.3, 0.3);
        let K = $[2] - 0.1, h = L.v[2] * L.v[2] + 2 * qt * Math.max(0, L.c[2] - K), x = (L.v[2] + Math.sqrt(Math.max(0, h))) / qt, g = It(L.L, p.lat);
        if (ht.setGains(1), Q.ff.fill(0), Q.qdT.fill(0), n && !q) {
          mt(dt, "tuck");
          let M = (2 * Math.PI * r.turns - 0.2) * n - _, E = g / B, R = It(L.om, p.lat), j = Math.min(x, 0.12), D = Math.abs(E) * (x - j) + 0.5 * (Math.abs(R) + Math.abs(E)) * j;
          (Math.sign(M) !== n || D >= Math.abs(M) - 0.05 || x < 0.1) && (q = true), A.untuck = { t: pt - m, theta: _, tLeft: x, pred: _ + n * D, wNow: R, wOpen: E };
        } else {
          let M = Float64Array.from(dt);
          if (xs(e, ht, dt, L, f, 0.9), To(o, dt, "land"), ht.setGains(1, 1.8), ot > 0 && V) for (let E of ae) for (let R of o.chains[`${E}_leg`]) Q.qdT[R] = P((dt[R] - M[R]) / ot, -15, 15);
          V = M;
        }
        for (let M of ["waist_yaw", "waist_roll", "neck_yaw"]) je(o, dt, M, 0);
        (bt.length || L.body > 0.05 * L.m * qt) && pt - m > 0.03 && (Gt("land"), v = L.c.slice(), A.landPose = false, A.landing = { t: pt - m, theta: _, vz: L.v[2], tilt: Mt / rt }, bt.length || (O = "landed on its body"));
      } else if (c === "land") {
        if (ft()) return Vo(ht, e, O);
        if (!bt.length) return ht.setGains(1, 1.8), Q.ff.fill(0), Q.qdT.fill(0), xs(e, ht, dt, L, f, 0.9), A.landPose = false, u = 0, { phase: c };
        let K = It(L.L, p.lat);
        if (Math.abs(K) > 2.5 && u < 0.4 && bt.length === 2) {
          let h = L.m * qt, x = L.m * (qt - 4 * L.v[2]), g = L.m * -4 * It(L.v, p.fwd), b = 0.2, M = Zo(ht, L, p, { fz: 0, my: -Math.sign(K) }, { fxLo: g - b * h, fxHi: g + b * h, fzMin: P(x * 0.6, 0.4 * h, 4 * h), fzMax: P(x, 0.6 * h, 4 * h) });
          if (M) {
            for (let E of ae) for (let R of o.chains[`${E}_leg`]) Q.ff[R] = M.tau[R], Q.kp[R] = 0, Q.kd[R] = 0.01 * (o.joints[R].act ? o.joints[R].act.tau : 0), Q.qT[R] = e.q[R], Q.qdT[R] = 0;
            return W("land"), A.dbg = { landLP: [+M.Fx.toFixed(0), +M.Fz.toFixed(0), +M.My.toFixed(0)] }, A.landPose = false, { phase: c };
          }
        }
        if (!w || A.landPose !== true) {
          I = Float64Array.from(e.q);
          let h = P(0.1 + 0.06 * Math.abs(L.v[2]), 0.08, 0.3 * a), x = P(-(n ? 1 : 0) * It(L.v, p.fwd) * Math.sqrt(Math.max(0.2, L.c[2] - ct(L).l.p[2]) / qt), -0.35 * o.dims.footLen, 0.35 * o.dims.footLen);
          w = Ws(e, t, ct(L), { depth: h, lean: P(h / (0.28 * a) * 40, 0, 45) * rt, yaw: f, arms: "land", comShift: x }).q, A.landPose = true, V = null;
        }
        if (et(ht, L, u / 0.3, bt, ot, [-4 * L.v[0], -4 * L.v[1], -7 * L.v[2]], u < 0.15 ? 0.45 : 0.8, 2.2), s.handoff && u > 0.3 && bt.length === 2 && Zt(L.v) < 0.2 && Zt(L.om) < 0.6) return { done: true, landed: true };
        if (u > 0.4 && bt.length === 2 && Zt(L.v) < 0.35 || u > 1.5) {
          Gt("settle"), I = Float64Array.from(e.q);
          let h = P(d[2] - L.c[2] - 0.03, 0, 0.3 * a);
          w = Ws(e, t, ct(L), { depth: h, lean: P(h / (0.28 * a) * 40, 0, 45) * rt, yaw: f, arms: "rest" }).q;
        }
      } else if (c === "settle") {
        if (et(ht, L, u / 0.5, bt, ot, [-3 * L.v[0], -3 * L.v[1], -4 * L.v[2]], 1, 1.6), ft()) return Vo(ht, e, O);
        if (u > 0.25 && Zt(L.v) < 0.1 && Zt(L.om) < 0.35 && bt.length === 2) return { done: true, landed: true };
        if (u > 3) return { done: true, landed: bt.length === 2 && Mt < 25 * rt };
      }
      return A.phase = c, A.ll = xs.dbg, { phase: c };
    };
    return at.report = () => ({ ...A, mass: +e.model.mass.toFixed(1), peak_rise: z - (d ? d[2] : 0), theta: _, crash: O, takeoffC: $, startC: d, yaw: f, Itk: U, Iex: B }), at.axes = () => p, at;
  }
  function Vo(e, t, s) {
    return e.cmd.limp = true, e.cmd.qT.set(t.q), e.cmd.ff.fill(0), e.cmd.qdT.fill(0), { crash: s };
  }
  function br(e, t, s, o) {
    let r = t.inertia, n = new Array(9).fill(0);
    return e.links.forEach((a, i) => {
      let l = s[i], c = Jt(Jt(l.R, r[i].Ic), ye(l.R)), u = St(ne(l, r[i].c), o), d = It(u, u);
      for (let f = 0; f < 9; f++) n[f] += c[f] + r[i].m * ((f % 4 === 0 ? d : 0) - u[Math.floor(f / 3)] * u[f % 3]);
    }), n;
  }
  var wr = Math.round(0.01 / Se);
  function kr(e) {
    (!e._dm || e._dm.model !== e.model) && (e._dm = { model: e.model, dm: xn(e.model) });
    let t = new ks(e, e._dm.dm);
    return t.init(), t;
  }
  function Hs(e, t, { maxT: s = 6, imuNoise: o = null, onStep: r = null } = {}) {
    let n = kr(e), a = e.model, i = Et(e.base.R), l = [-Math.sin(i), Math.cos(i), 0], c = [Math.cos(i), Math.sin(i), 0], d = So(n).c.slice(), f = { airborne_s: 0, apex_rise_m: 0, max_pelvis_m: e.base.p[2], rotation_deg: 0, max_spin_dps: 0, takeoff: null, touchdown: null, crash: null, landed: false }, p = 0, _ = false, y = 0, m = 0, $ = 0, v = {}, I = 0, w = null;
    e.record();
    let A = Math.round(s / Se);
    for (let z = 0; z < A; z++) {
      let q = So(n, o);
      if (v = t(n, $, q) || {}, e.overlay && !v.crash && e.overlay(n.cmd.qT, e.t), v.done) break;
      v.crash && w === null && (w = $, f.crash = v.crash, e.events.push({ t: e.t, type: "fall", reason: v.crash })), n.step(Se), $ += Se;
      let O = n.omegaW();
      p += It(O, l) * Se, f.max_spin_dps = Math.max(f.max_spin_dps, Math.abs(It(O, l)) / rt);
      let H = n.grf > 0.02 * q.m * qt;
      if (y = H ? 0 : y + Se, !_ && y > 0.015 && $ > 0.05 && (_ = true, m = 0), _ && !f.takeoff) {
        let S = So(n);
        f.takeoff = { t: +$.toFixed(3), vz: S.v[2], v_fwd: It(S.v, c), x: S.c.slice() }, e.events.push({ t: e.t, type: "takeoff", speed_mps: Math.round(Zt(S.v) * 100) / 100 });
      }
      if (H && _ && m > 0.04 && (_ = false, !f.touchdown)) {
        let S = So(n);
        f.touchdown = { t: +$.toFixed(3), x: S.c.slice(), rotation_deg: p / rt, body: S.body > 0.05 * S.m * qt }, e.events.push({ t: e.t, type: "touchdown", speed_mps: Math.round(Zt(S.v) * 100) / 100 });
      }
      if (_) {
        m += Se, f.airborne_s += Se;
        let S = q;
        f.apex_rise_m = Math.max(f.apex_rise_m, S.c[2] - d[2]);
      }
      if (f.max_pelvis_m = Math.max(f.max_pelvis_m, n.base.p[2]), w !== null) {
        let S = So(n);
        if (I = Zt(S.v) < 0.15 && Zt(O) < 0.6 ? I + Se : 0, I > 0.3 || $ - w > 3) break;
      }
      (z + 1) % wr === 0 && Tn(e, n, 0.01, r);
    }
    return Tn(e, n, $ % 0.01 || 0, r), f.rotation_deg = p / rt, f.duration_s = $, f.crash ? (e.fall = { reason: f.crash, t0: e.t, pivot: [0, 0, 0], axis: [1, 0, 0], r: 1, phi: 0, w: 0, phase: "down", baseW: { R: e.base.R.slice(), p: e.base.p.slice() } }, e.qT.set(e.q), e.qd.fill(0), e.events.push({ t: e.t, type: "hit_ground", speed_mps: 0 })) : (f.landed = !!v.landed || !_ && !f.crash, xr(e, n)), e.record(), f;
  }
  function Tn(e, t, s, o) {
    if (s <= 0) return;
    let r = e.model;
    e.t = Math.round((e.t + s) * 1e6) / 1e6, e.base = { R: t.base.R.slice(), p: t.base.p.slice() };
    for (let i = 0; i < r.joints.length; i++) e.qd[i] = t.nu[6 + i], e.tau[i] = t.tauA[i];
    e.X = Yt(r, e.q, e.base), e.com = ze(r, e.X).c, e.zmp = [e.com[0], e.com[1]], e.capture = [e.com[0], e.com[1]], e.poly = [];
    let n = r.basePower;
    r.joints.forEach((i, l) => {
      if (!i.act) return;
      let c = Math.abs(t.tauA[l] * t.nu[6 + l]) / i.act.eta;
      i.act.km > 0 && (c += (t.tauA[l] / i.act.km) ** 2), n += c;
    }), e.power = n;
    let a = n * s / 3600;
    e.energyWh += a, r.battery.tethered || (e.batteryWh = Math.max(0, e.batteryWh - a)), $e(e, t.tauA, s), t.temp = e.temp, t.tripped = e.tripped;
    for (let i of ["l", "r"]) e.contacts[i].on = t.contactF.some((l) => l.foot === i);
    o && o(e, s), e.record();
  }
  function xr(e, t) {
    let s = e.model, o = Yt(s, e.q, e.base), r = { R: e.base.R.slice(), p: e.base.p.slice() };
    for (let n of ["l", "r"]) {
      let a = Me(s, o, n);
      e.contacts[n] = { on: true, x: a.p[0], y: a.p[1], yaw: Et(a.R) }, e.legIK(e.q, r, n, { R: Kt(Et(a.R)), p: [a.p[0], a.p[1], 0] });
    }
    e.qT.set(e.q), e.qd.fill(0), e.qdd.fill(0), e.sat.fill(0), e.e = [0, 0], e.ed = [0, 0], e.comPrev = null, e.place(), e.analyze();
  }
  function An(e, t, s = {}) {
    let o = null, r = Hs(e, (n, a, i) => (o || (o = $n(e, n.dm, { handoff: true, ...t })), o(n, a, i)), { maxT: 6, ...s });
    return r.report = o ? o.report() : {}, r;
  }
  function Sn(e, t, { hold: s = 0.5 } = {}) {
    let o = e.model, r = Float64Array.from(e.q), n = t.slice().sort((u, d) => u.t - d.t), a = (n.length ? n[n.length - 1].t : 0) + s, i = [], l = r;
    for (let u of n) {
      let d = Float64Array.from(l);
      for (let [f, p] of Object.entries(u.joints || {})) {
        let _ = o.jIndex[f];
        _ == null || o.joints[_].locked || (d[_] = P(p * rt, o.joints[_].min, o.joints[_].max));
      }
      i.push(d), l = d;
    }
    let c = null;
    return (u, d, f) => {
      if (c) return { crash: c };
      let p = mo(u.base.R);
      if (p > 70 * rt || f.body > 0.3 * f.m * qt) return c = p > 70 * rt ? "tipped over" : "hit the ground with its body", u.cmd.limp = true, u.cmd.ff.fill(0), { crash: c };
      if (d >= a) return { done: true, landed: f.feet.l.on || f.feet.r.on };
      let _ = 0;
      for (; _ < n.length && n[_].t <= d; ) _++;
      let y = _ === 0 ? r : i[_ - 1], m = _ < n.length ? i[_] : i[n.length - 1] || r, $ = _ === 0 ? 0 : n[_ - 1].t, v = _ < n.length ? n[_].t : $ + 1, I = P((d - $) / Math.max(1e-3, v - $), 0, 1), w = I * I * I * (10 - 15 * I + 6 * I * I), A = 30 * I * I * (1 - I) * (1 - I) / Math.max(1e-3, v - $), z = n[Math.min(_, n.length - 1)] || {};
      u.setGains(P(z.stiffness ?? 1, 0.05, 2)), u.cmd.limp = !!z.limp;
      for (let q = 0; q < o.joints.length; q++) u.cmd.qT[q] = y[q] + (m[q] - y[q]) * w, u.cmd.qdT[q] = (m[q] - y[q]) * A, u.cmd.ff[q] = 0;
      for (let [q, O] of Object.entries(z.torques_nm || {})) {
        let H = o.jIndex[q];
        H != null && o.joints[H].act && (u.cmd.ff[H] = P(+O || 0, -o.joints[H].act.tau, o.joints[H].act.tau));
      }
      return { phase: "keyframes" };
    };
  }
  var Ne = 600, de = 16, Yo = (e, t, s) => {
    let o = P((s - e) / (t - e), 0, 1);
    return o * o * (3 - 2 * o);
  }, Pe = (e) => Math.round(e * 10) / 10, Oe = (e) => Math.round(e * 100) / 100;
  function we(e, t, s) {
    let o = Math.imul(e | 0, 374761393) ^ Math.imul(t | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
    return o = Math.imul(o ^ o >>> 13, 1274126177), o ^= o >>> 16, (o >>> 0) / 4294967296;
  }
  function lo(e, t, s) {
    let o = Math.floor(e), r = Math.floor(t), n = e - o, a = t - r, i = n * n * (3 - 2 * n), l = a * a * (3 - 2 * a), c = we(o, r, s), u = we(o + 1, r, s), d = we(o, r + 1, s), f = we(o + 1, r + 1, s);
    return oo(oo(c, u, i), oo(d, f, i), l) * 2 - 1;
  }
  var Be = { path: { mu: 0.8, cost: 1, label: "packed gravel path" }, bridge: { mu: 0.7, cost: 1, label: "wooden deck" }, floor: { mu: 0.75, cost: 1, label: "concrete floor" }, stairs: { mu: 0.75, cost: 1, label: "stairs" }, grass: { mu: 0.6, cost: 1.15, label: "grass" }, gravel: { mu: 0.5, cost: 1.3, label: "loose quarry gravel" }, mud: { mu: 0.32, cost: 1.6, label: "mud" }, rock: { mu: 0.7, cost: 1.2, label: "bare rock" }, water: { mu: 0.2, cost: 3, label: "water" } };
  function En(e = 1) {
    let t = Ke((e | 0) * 7919 + 17), s = [1, 2, 3, 4, 5, 6, 7].map(() => Math.floor(t() * 1e9)), o = [], r = (h) => (h.id = h.id || `${h.kind}-${o.length + 1}`, o.push(h), h), n = [];
    for (let h = 0; h < 4; h++) {
      let x = t() * Math.PI * 2, g = 90 + t() * 400, b = Math.cos(x), M = Math.sin(x);
      n.push({ nx: b, ny: M, c: g, h: 5 + t() * 4, w: 1.5 + t() * 1.5, len: 120 + t() * 200, cx: b * g, cy: M * g });
    }
    let a = [];
    function i(h, x) {
      let g = 26 * lo(h / 300, x / 300, s[0]) + 6 * lo(h / 75, x / 75, s[1]) + 0.9 * lo(h / 16, x / 16, s[2]) + 0.15 * lo(h / 3.5, x / 3.5, s[3]);
      for (let b of n) {
        let M = h * b.nx + x * b.ny - b.c, E = -h * b.ny + x * b.nx - (-b.cx * b.ny + b.cy * b.nx), R = 1 - Yo(b.len * 0.4, b.len * 0.5, Math.abs(E));
        R > 0 && (g += b.h * Yo(-b.w, b.w, M) * R);
      }
      return g;
    }
    let l = i(0, 0);
    function c(h, x) {
      let g = i(h, x) - l, b = Math.hypot(h, x);
      b < 40 && (g = oo(0, g, Yo(14, 40, b)));
      for (let E of a) {
        let R = Math.hypot(h - E.x, x - E.y);
        R < E.r + 10 && (g = oo(E.z, g, Yo(E.r, E.r + 10, R)));
      }
      let M = Math.max(Math.abs(h), Math.abs(x));
      return M > Ne - 30 && (g += (M - (Ne - 30)) * 1.2), g;
    }
    let u = [];
    for (let h = 0; h < 900; h++) u.push(c((t() * 2 - 1) * Ne * 0.9, (t() * 2 - 1) * Ne * 0.9));
    u.sort((h, x) => h - x);
    let d = Math.min(u[Math.floor(u.length * 0.07)], -2.5), f = [], p = (h, x) => Math.hypot(c(h + 2, x) - c(h - 2, x), c(h, x + 2) - c(h, x - 2)) / 4, _ = (h, x, g) => {
      if (Math.max(Math.abs(h), Math.abs(x)) > Ne - 60 || c(h, x) < d + 1.5) return false;
      for (let b of f) if (Math.hypot(b.x - h, b.y - x) < b.r + g + 40) return false;
      for (let b of n) if (Math.abs(h * b.nx + x * b.ny - b.c) < g + 15 && Math.abs(-h * b.ny + x * b.nx - (-b.cx * b.ny + b.cy * b.nx)) < b.len * 0.55) return false;
      return p(h, x) < 0.15;
    }, y = (h, x, g, b, M) => {
      for (let E = 0; E < 400; E++) {
        let R = t() * Math.PI * 2, j = g + t() * (b - g), D = Math.cos(R) * j, J = Math.sin(R) * j;
        if (!_(D, J, M)) continue;
        let nt = { name: h, kind: x, x: Math.round(D), y: Math.round(J), r: M };
        return f.push(nt), a.push({ x: nt.x, y: nt.y, r: M, z: c(nt.x, nt.y) }), nt.z = a[a.length - 1].z, nt;
      }
      return null;
    };
    f.push({ name: "Start Pad", kind: "start", x: 0, y: 0, r: 10, z: 0 }), y("Depot", "depot", 55, 95, 14), y("Warehouse", "warehouse", 120, 210, 16), y("Quarry", "quarry", 150, 320, 24), y("Village", "village", 200, 330, 30), y("Watch Tower", "tower", 250, 400, 14), y("Old Mill", "mill", 200, 450, 14), y("Radio Mast", "mast", 350, 520, 10);
    {
      let h = null;
      for (let x = 0; x < 500; x++) {
        let g = t() * Math.PI * 2, b = 250 + t() * 290, M = Math.cos(g) * b, E = Math.sin(g) * b;
        if (!_(M, E, 8)) continue;
        let R = c(M, E);
        (!h || R > h.h) && (h = { x: M, y: E, h: R });
      }
      if (h) {
        let x = { name: "Hilltop Cairn", kind: "cairn", x: Math.round(h.x), y: Math.round(h.y), r: 8, z: h.h };
        f.push(x);
      }
    }
    {
      let h = null;
      for (let x = 0; x < 1500 && !h; x++) {
        let g = t() * Math.PI * 2, b = 120 + t() * 330, M = Math.cos(g) * b, E = Math.sin(g) * b;
        if (_(M, E, 6)) for (let R = 0; R < 16; R++) {
          let j = R / 16 * Math.PI * 2, D = M + Math.cos(j) * 16, J = E + Math.sin(j) * 16;
          if (c(D, J) < d - 0.4 && c(M + Math.cos(j) * 30, E + Math.sin(j) * 30) < d - 0.4) {
            h = { x: M, y: E, b: j };
            break;
          }
        }
      }
      if (h) {
        let x = { name: "Lake Pier", kind: "pier", x: Math.round(h.x), y: Math.round(h.y), r: 6, dir: h.b };
        f.push(x), a.push({ x: x.x, y: x.y, r: 6, z: Math.max(c(x.x, x.y), d + 0.6) }), x.z = a[a.length - 1].z;
      }
    }
    let m = [], $ = [], v = /* @__PURE__ */ new Map(), I = (h, x) => h * 100003 + x, w = (h) => {
      let x = Math.floor((Math.min(h.ax, h.bx) - 8) / de), g = Math.floor((Math.max(h.ax, h.bx) + 8) / de), b = Math.floor((Math.min(h.ay, h.by) - 8) / de), M = Math.floor((Math.max(h.ay, h.by) + 8) / de);
      for (let E = x; E <= g; E++) for (let R = b; R <= M; R++) {
        let j = I(E, R);
        v.has(j) || v.set(j, []), v.get(j).push(h);
      }
    };
    function A(h, x) {
      let g = h, b = x, M = Math.hypot(b.x - g.x, b.y - g.y) || 1, E = (b.x - g.x) / M, R = (b.y - g.y) / M, j = g.kind === "start" ? 0 : g.r + 2, D = b.kind === "start" ? 0 : b.r + 2;
      g = { ...g, x: g.x + E * j, y: g.y + R * j }, b = { ...b, x: b.x - E * D, y: b.y - R * D };
      let J = [[g.x, g.y]], nt = Math.max(1, Math.round(Math.hypot(b.x - g.x, b.y - g.y) / 70)), X = -(b.y - g.y), kt = b.x - g.x, ut = Math.hypot(X, kt) || 1;
      for (let wt = 1; wt < nt; wt++) {
        let lt = wt / nt, Lt = (t() * 2 - 1) * 18;
        J.push([g.x + (b.x - g.x) * lt + X / ut * Lt, g.y + (b.y - g.y) * lt + kt / ut * Lt]);
      }
      J.push([b.x, b.y]);
      let gt = [];
      for (let wt = 0; wt < J.length - 1; wt++) {
        let [lt, Lt] = J[wt], [Dt, Bt] = J[wt + 1], oe = Math.hypot(Dt - lt, Bt - Lt), Pt = Math.max(1, Math.ceil(oe / 5));
        for (let ce = 0; ce < Pt; ce++) gt.push({ x: lt + (Dt - lt) * ce / Pt, y: Lt + (Bt - Lt) * ce / Pt });
      }
      gt.push({ x: b.x, y: b.y });
      for (let wt of gt) wt.t = c(wt.x, wt.y);
      let Tt = 6;
      for (let wt = 0; wt < gt.length; wt++) {
        let lt = 0, Lt = 0;
        for (let Dt = Math.max(0, wt - Tt); Dt <= Math.min(gt.length - 1, wt + Tt); Dt++) lt += Math.max(gt[Dt].t, d + 0.6), Lt++;
        gt[wt].z = lt / Lt;
      }
      gt[0].z = gt[0].t, gt[gt.length - 1].z = gt[gt.length - 1].t;
      let Ft = 0.45;
      for (let wt = 1; wt < gt.length; wt++) gt[wt].z = P(gt[wt].z, gt[wt - 1].z - Ft, gt[wt - 1].z + Ft);
      for (let wt = gt.length - 2; wt >= 0; wt--) gt[wt].z = P(gt[wt].z, gt[wt + 1].z - Ft, gt[wt + 1].z + Ft);
      let Ht = { from: h.name, to: x.name, pts: gt.map((wt) => [Pe(wt.x), Pe(wt.y)]) };
      m.push(Ht);
      for (let wt = 0; wt < gt.length - 1; wt++) {
        let lt = gt[wt], Lt = gt[wt + 1], Dt = lt.t < d + 0.2 || Lt.t < d + 0.2 || Math.min(lt.t, Lt.t) < lt.z - 2.5, Bt = { ax: lt.x, ay: lt.y, bx: Lt.x, by: Lt.y, za: lt.z, zb: Lt.z, bridge: Dt };
        $.push(Bt), (Ht.segs = Ht.segs || []).push(Bt), w(Bt);
      }
    }
    {
      let h = f.slice(), x = [h[0]], g = h.slice(1);
      for (; g.length; ) {
        let b = null;
        for (let M of x) for (let E of g) {
          let R = Math.hypot(M.x - E.x, M.y - E.y);
          (!b || R < b.d) && (b = { a: M, b: E, d: R });
        }
        A(b.a, b.b), x.push(b.b), g.splice(g.indexOf(b.b), 1);
      }
      for (let b = 0; b < 2 && h.length > 4; b++) {
        let M = h[1 + Math.floor(t() * (h.length - 1))], E = h[1 + Math.floor(t() * (h.length - 1))];
        M !== E && !m.some((R) => R.from === M.name && R.to === E.name || R.from === E.name && R.to === M.name) && A(M, E);
      }
    }
    function z(h, x) {
      let g = v.get(I(Math.floor(h / de), Math.floor(x / de)));
      if (!g) return null;
      let b = null;
      for (let M of g) {
        let E = M.bx - M.ax, R = M.by - M.ay, j = E * E + R * R || 1e-9, D = P(((h - M.ax) * E + (x - M.ay) * R) / j, 0, 1), J = Math.hypot(h - M.ax - E * D, x - M.ay - R * D);
        (!b || J < b.d) && (b = { d: J, z: M.za + (M.zb - M.za) * D, s: M });
      }
      return b;
    }
    let q = [], O = /* @__PURE__ */ new Map(), H = (h, x, g, b, M, E) => {
      for (let R = Math.floor(g / de); R <= Math.floor(M / de); R++) for (let j = Math.floor(b / de); j <= Math.floor(E / de); j++) {
        let D = I(R, j);
        h.has(D) || h.set(D, []), h.get(D).push(x);
      }
    }, S = (h) => (q.push(h), H(O, h, h.x0, h.y0, h.x1, h.y1), h), U = (h, x, g, b, M, E, R = {}) => S({ kind: "deck", x0: h, y0: x, x1: g, y1: b, z: M, surface: E, height: () => M, ...R });
    function B(h, x, g, b, M, E, R, j, D) {
      let J = g === "+x" ? 1 : g === "-x" ? -1 : 0, nt = g === "+y" ? 1 : g === "-y" ? -1 : 0, X = M * R, kt = h + (J ? 0 : -b / 2), ut = h + (J ? J * X : b / 2), gt = x + (nt ? 0 : -b / 2), Tt = x + (nt ? nt * X : b / 2);
      return S({ kind: "stairs", name: D, x0: Math.min(kt, ut), y0: Math.min(gt, Tt), x1: Math.max(kt, ut), y1: Math.max(gt, Tt), surface: "stairs", n: M, rise: E, tread: R, z0: j, dir: g, width: b, sx: h, sy: x, height: (Ht, wt) => {
        let lt = J ? (Ht - h) * J : (wt - x) * nt, Lt = P(Math.floor(lt / R), 0, M - 1);
        return j + (Lt + 1) * E;
      } });
    }
    function V(h, x, g, b, M, E, R = {}) {
      let J = R.raised || 0, nt = E + J, X = R.name || "shed", kt = r({ kind: "building", name: X, x: h, y: x, z: nt, w: g, d: b, door: M, blocks: false, label: X });
      U(h - g / 2, x - b / 2, h + g / 2, x + b / 2, nt, "floor", { name: X });
      let ut = [], gt = (wt, lt, Lt, Dt) => ut.push(r({ kind: "wall", name: `${X} wall`, shape: "box", x0: wt, y0: lt, x1: Lt, y1: Dt, z: nt, h: 3, blocks: true })), Tt = 1.4, Ft = { "-y": [h - g / 2, x - b / 2, h + g / 2, x - b / 2 + 0.2], "+y": [h - g / 2, x + b / 2 - 0.2, h + g / 2, x + b / 2], "-x": [h - g / 2, x - b / 2, h - g / 2 + 0.2, x + b / 2], "+x": [h + g / 2 - 0.2, x - b / 2, h + g / 2, x + b / 2] }, Ht = null;
      for (let [wt, [lt, Lt, Dt, Bt]] of Object.entries(Ft)) {
        if (wt !== M) {
          gt(lt, Lt, Dt, Bt);
          continue;
        }
        let oe = wt === "-y" || wt === "+y", Pt = oe ? (lt + Dt) / 2 : (Lt + Bt) / 2;
        if (oe ? (gt(lt, Lt, Pt - Tt / 2, Bt), gt(Pt + Tt / 2, Lt, Dt, Bt), Ht = r({ kind: "door", name: `${X} door`, shape: "box", x0: Pt - Tt / 2 + 0.03, y0: Lt, x1: Pt + Tt / 2 - 0.03, y1: Bt, z: nt, h: 2.1, blocks: true, open: false, axis: "x", side: wt, force_n: R.doorForce || 25, hinge: [Pt - Tt / 2, (Lt + Bt) / 2], handle: [Pt + Tt / 2 - 0.12, (Lt + Bt) / 2] })) : (gt(lt, Lt, Dt, Pt - Tt / 2), gt(lt, Pt + Tt / 2, Dt, Bt), Ht = r({ kind: "door", name: `${X} door`, shape: "box", x0: lt, y0: Pt - Tt / 2 + 0.03, x1: Dt, y1: Pt + Tt / 2 - 0.03, z: nt, h: 2.1, blocks: true, open: false, axis: "y", side: wt, force_n: R.doorForce || 25, hinge: [(lt + Dt) / 2, Pt - Tt / 2], handle: [(lt + Dt) / 2, Pt + Tt / 2 - 0.12] })), J > 0) {
          let ce = Math.round(J / 0.15), ee = { "-y": [Pt, x - b / 2, "+y"], "+y": [Pt, x + b / 2, "-y"], "-x": [h - g / 2, Pt, "+x"], "+x": [h + g / 2, Pt, "-x"] }[wt], le = 0.32, Ie = ce * le, We = ee[2] === "+y" || ee[2] === "-y" ? ee[0] : ee[0] + (ee[2] === "+x" ? -Ie : Ie), ke = ee[2] === "+y" ? ee[1] - Ie : ee[2] === "-y" ? ee[1] + Ie : ee[1];
          B(We, ke, ee[2], 1.6, ce, J / ce, le, E, `${X} steps`);
        }
      }
      return kt.doorId = Ht.id, kt.walls = ut.map((wt) => wt.id), kt;
    }
    let it = (h, x, g, b, M = 0.8) => r({ kind: "pedestal", name: b, shape: "box", x0: h - 0.25, y0: x - 0.25, x1: h + 0.25, y1: x + 0.25, z: g, h: M, blocks: true, top: g + M }), F = (h, x, g, b, M, E) => {
      let R = [Math.max(0.05, g * 0.6) / 2 + 0.01, g / 2, 0.09];
      return r({ kind: "parcel", name: E, mass: x, width: g, handle: b, fragile: M, half: R, pos: [(h.x0 + h.x1) / 2, (h.y0 + h.y1) / 2, h.top + R[2]], on: h.id, blocks: false });
    }, tt = (h, x, g, b) => r({ kind: "charger", name: b, x: h, y: x, z: g, r: 0.6, power_w: 1200, blocks: false }), mt = (h, x, g, b, M = "rock") => r({ kind: "rock", name: M, shape: "circle", x: h, y: x, r: g, h: b, z: c(h, x), blocks: b > 0.12 }), ct = (h, x, g, b) => r({ kind: "tree", name: "tree", shape: "circle", x: h, y: x, r: g, h: b, z: 0, blocks: true }), et = (h, x, g, b, M = "fallen log") => {
      let E = Math.abs(Math.cos(b)) > 0.7, R = E ? g / 2 : 0.2, j = E ? 0.2 : g / 2;
      return r({ kind: "log", name: M, shape: "box", x0: h - R, y0: x - j, x1: h + R, y1: x + j, z: 0, h: 0.32, blocks: true, low: true });
    }, at = [{ mass: 1.5, width: 0.12, handle: false, fragile: false, name: "small parcel" }, { mass: 4, width: 0.2, handle: true, fragile: false, name: "toolbox" }, { mass: 2.5, width: 0.16, handle: false, fragile: true, name: "fragile parcel" }, { mass: 8, width: 0.3, handle: false, fragile: false, name: "heavy crate" }];
    for (let h of f) {
      let x = h.z;
      if (h.kind === "depot") {
        let g = V(h.x, h.y, 8, 6, t() < 0.5 ? "-y" : "+y", x, { name: "Depot" });
        h.building = g.id, h.charger = tt(h.x + 2, h.y, x, "Depot charger (inside)").id, tt(h.x - 5.5, h.y + (g.door === "-y" ? -5 : 5), x, "Depot charger (outside)");
      } else if (h.kind === "warehouse") {
        let g = V(h.x, h.y, 10, 8, t() < 0.5 ? "-x" : "+x", x, { name: "Warehouse", doorForce: 60 });
        h.building = g.id;
        let b = [];
        for (let E = 0; E < 3; E++) {
          let R = it(h.x + (g.door === "-x" ? 2.5 : -2.5), h.y - 2.4 + E * 2.4, x, `Warehouse shelf ${E + 1}`);
          b.push(R), F(R, ...Object.values(at[E]).slice(0, 4), at[E].name);
        }
        let M = it(h.x, h.y + 2.8, x, "Warehouse shelf 4");
        F(M, ...Object.values(at[3]).slice(0, 4), at[3].name), h.pedestals = [...b.map((E) => E.id), M.id];
      } else if (h.kind === "village") {
        h.houses = [], [[-12, -10], [12, -8], [0, 12]].forEach(([M, E], R) => {
          let j = V(h.x + M, h.y + E, 6, 5, E > 0 ? "-y" : "+y", x, { name: `House ${R + 1}`, raised: 0.45 });
          if (h.houses.push(j.id), R === 2) {
            let D = it(h.x + M + 1.5, h.y + E + 1.2, x + 0.45, "House 3 delivery table");
            h.dropPedestal = D.id;
          }
        });
        let b = it(h.x + 3, h.y, x, "Village market table");
        h.market = b.id, F(b, 2, 0.14, true, false, "basket");
      } else if (h.kind === "tower") {
        let g = x + 4, b = 3;
        U(h.x - b, h.y - b, h.x + b, h.y + b, g, "floor", { name: "Watch Tower platform", platform: true }), r({ kind: "platform", name: "Watch Tower platform", shape: "box", x0: h.x - b, y0: h.y - b, x1: h.x + b, y1: h.y + b, z: x, h: 4, blocks: false }), B(h.x - b - 6, h.y, "+x", 1.4, 20, 0.2, 0.3, x, "Watch Tower stairs"), r({ kind: "flag", name: "Watch Tower flag", shape: "circle", x: h.x + 2, y: h.y + 2, r: 0.06, h: 3, z: g, blocks: true }), h.top = g;
        let M = it(h.x - 1.5, h.y + 1.5, g, "Tower lookout table");
        h.pedestal = M.id;
      } else if (h.kind === "mast") r({ kind: "mast", name: "Radio Mast", shape: "circle", x: h.x, y: h.y, r: 0.35, h: 24, z: x, blocks: true }), tt(h.x + 3, h.y + 3, x, "Radio Mast charger");
      else if (h.kind === "cairn") {
        for (let g = 0; g < 6; g++) {
          let b = g / 6 * Math.PI * 2;
          mt(h.x + Math.cos(b) * 1.4, h.y + Math.sin(b) * 1.4, 0.5, 0.6, "cairn stone");
        }
        r({ kind: "flag", name: "Hilltop Cairn pole", shape: "circle", x: h.x, y: h.y, r: 0.05, h: 2.5, z: x, blocks: true });
      } else if (h.kind === "quarry") {
        h.rough = true;
        for (let g = 0; g < 70; g++) {
          let b = t() * Math.PI * 2, M = 4 + t() * (h.r + 8), E = t() < 0.4;
          mt(h.x + Math.cos(b) * M, h.y + Math.sin(b) * M, E ? 0.5 + t() * 1.1 : 0.15 + t() * 0.2, E ? 0.4 + t() * 1.2 : 0.05 + t() * 0.08, E ? "boulder" : "loose stone");
        }
      } else if (h.kind === "mill") {
        r({ kind: "wall", name: "Old Mill ruin", shape: "box", x0: h.x - 4, y0: h.y - 3, x1: h.x + 1, y1: h.y - 2.7, z: x, h: 2.2, blocks: true }), r({ kind: "wall", name: "Old Mill ruin", shape: "box", x0: h.x - 4, y0: h.y - 3, x1: h.x - 3.7, y1: h.y + 3, z: x, h: 1.6, blocks: true }), et(h.x + 4, h.y + 2, 4, 0, "Old Mill log pile");
        let g = it(h.x - 1, h.y + 1, x, "Old Mill bench");
        h.pedestal = g.id;
      } else if (h.kind === "pier") {
        let g = Math.cos(h.dir), b = Math.sin(h.dir), M = Math.abs(g) > Math.abs(b), E = 22, R = h.x + (M ? Math.sign(g) * E : 0), j = h.y + (M ? 0 : Math.sign(b) * E), D = 1.6;
        U(Math.min(h.x, R) - (M ? 0 : D), Math.min(h.y, j) - (M ? D : 0), Math.max(h.x, R) + (M ? 0 : D), Math.max(h.y, j) + (M ? D : 0), h.z + 0.05, "bridge", { name: "Lake Pier deck", deck: true });
        let J = it(R - (M ? Math.sign(g) * 1.5 : 0), j - (M ? 0 : Math.sign(b) * 1.5), h.z + 0.05, "Pier end table");
        h.pedestal = J.id;
      }
    }
    function ht(h, x) {
      let g = O.get(I(Math.floor(h / de), Math.floor(x / de)));
      if (!g) return null;
      let b = null;
      for (let M of g) h >= M.x0 && h <= M.x1 && x >= M.y0 && x <= M.y1 && (!b || M.kind === "stairs" || b.kind !== "stairs" && M.height(h, x) > b.height(h, x)) && (b = M);
      return b;
    }
    let pt = 1.6;
    function L(h, x, g = false) {
      let b = g ? null : ht(h, x);
      if (b) return { z: b.height(h, x), surface: b.surface, struct: b };
      let M = c(h, x), E = z(h, x), R = null;
      if (E && E.d < 7) {
        if (E.s.bridge && E.d < 1.4) return { z: E.z + 0.1, surface: "bridge", bridge: true };
        (!E.s.bridge || M > d) && (M = oo(E.z, M, Yo(pt, 7, E.d)), E.d < pt && (R = "path"));
      }
      return R || (M < d - 0.05 ? R = "water" : Q(h, x) ? R = "gravel" : M < d + 1.4 && lo(h / 9, x / 9, s[4]) > -0.1 ? R = "mud" : R = "grass"), { z: M, surface: R };
    }
    let ot = f.find((h) => h.kind === "quarry"), Q = (h, x) => ot && Math.hypot(h - ot.x, x - ot.y) < ot.r + 10, dt = (h, x) => L(h, x).z, xt = /* @__PURE__ */ new Map(), bt = (h, x) => lo(h / 110, x / 110, s[5]) * 0.8 + lo(h / 30, x / 30, s[6]) * 0.35, Mt = 9;
    for (let h = -Ne + 40; h < Ne - 40; h += Mt) for (let x = -Ne + 40; x < Ne - 40; x += Mt) {
      let g = we(h, x, s[5] + 11), b = h + (we(h, x, s[6]) - 0.5) * Mt * 0.9, M = x + (we(x, h, s[6] + 5) - 0.5) * Mt * 0.9, E = bt(b, M);
      if (Math.hypot(b, M) < 30 || f.some((j) => Math.hypot(b - j.x, M - j.y) < j.r + 8)) continue;
      let R = z(b, M);
      if (!(R && R.d < 4.5)) {
        if (E > 0.25 && g < 0.75) {
          let j = L(b, M);
          if (j.surface === "water" || j.surface === "bridge" || j.struct) continue;
          let D = ct(b, M, 0.18 + we(h, x, 3) * 0.22, 5 + we(h, x, 4) * 9);
          if (D.z = j.z, g < 0.03) {
            let J = et(b + 2.5, M, 3 + g * 40, we(h, x, 9) * Math.PI);
            J.z = dt(b + 2.5, M);
          }
        } else if (g > 0.985) {
          let j = L(b, M);
          if (j.surface !== "water" && !j.struct) {
            let D = we(h, x, 7) < 0.5, J = mt(b, M, D ? 0.6 + we(h, x, 8) : 0.25, D ? 0.6 + we(h, x, 2) * 0.8 : 0.1);
            J.z = j.z;
          }
        }
      }
    }
    for (let h of o) h.shape === "circle" ? H(xt, h, h.x - h.r, h.y - h.r, h.x + h.r, h.y + h.r) : h.shape === "box" ? H(xt, h, h.x0, h.y0, h.x1, h.y1) : h.kind === "parcel" ? H(xt, h, h.pos[0], h.pos[1], h.pos[0], h.pos[1]) : h.x !== void 0 && H(xt, h, h.x - (h.w || 1) / 2, h.y - (h.d || 1) / 2, h.x + (h.w || 1) / 2, h.y + (h.d || 1) / 2);
    for (let h of o) h.z === 0 && h.kind !== "parcel" && h.x !== void 0 && !h.zSet && (h.z = dt(h.x, h.y));
    for (let h of o) h.kind === "log" && (h.z = dt((h.x0 + h.x1) / 2, (h.y0 + h.y1) / 2));
    let Gt = new Map(o.map((h) => [h.id, h]));
    function T(h, x, g) {
      let b = /* @__PURE__ */ new Set();
      for (let M = Math.floor((h - g) / de); M <= Math.floor((h + g) / de); M++) for (let E = Math.floor((x - g) / de); E <= Math.floor((x + g) / de); E++) {
        let R = xt.get(I(M, E));
        if (R) for (let j of R) b.add(j);
      }
      for (let M of o) M.kind === "parcel" && Math.hypot(M.pos[0] - h, M.pos[1] - x) < g + 1 && b.add(M);
      return [...b];
    }
    function W(h, x, g) {
      if (h.kind === "parcel") return Math.hypot(h.pos[0] - x, h.pos[1] - g) - h.half[1];
      if (h.shape === "circle") return Math.hypot(h.x - x, h.y - g) - h.r;
      if (h.shape === "box") {
        let b = Math.max(h.x0 - x, 0, x - h.x1), M = Math.max(h.y0 - g, 0, g - h.y1);
        return b === 0 && M === 0 ? -Math.min(x - h.x0, h.x1 - x, g - h.y0, h.y1 - g) : Math.hypot(b, M);
      }
      return Math.hypot((h.x ?? 0) - x, (h.y ?? 0) - g);
    }
    let C = (h) => h.kind === "parcel" ? [h.pos[0], h.pos[1]] : h.shape === "box" ? [(h.x0 + h.x1) / 2, (h.y0 + h.y1) / 2] : [h.x, h.y], ft = (h) => h.blocks && !(h.kind === "door" && h.open);
    return { seed: e, half: Ne, water: d, landmarks: f, paths: m, objects: o, byId: Gt, cliffs: n, structs: q, heightAt: dt, groundInfo: L, near: T, distTo: W, centre: C, isBlocking: ft, nearestSeg: z, slopeAt(h, x, g = 0.6) {
      let b = (dt(h + g, x) - dt(h - g, x)) / (2 * g), M = (dt(h, x + g) - dt(h, x - g)) / (2 * g);
      return { gx: b, gy: M, deg: Math.atan(Math.hypot(b, M)) * 57.2958, downhill_deg: Math.round(Math.atan2(-M, -b) * 180 / Math.PI) };
    }, landmark(h) {
      let x = String(h || "").toLowerCase();
      return f.find((g) => g.name.toLowerCase() === x || g.kind === x) || f.find((g) => g.name.toLowerCase().includes(x));
    }, freeSpot(h, x, g = 0.6) {
      for (let b = 0; b < 60; b++) {
        let M = b * 2.4, E = b * 0.7, R = h + Math.cos(M) * E, j = x + Math.sin(M) * E;
        if (L(R, j).surface !== "water" && !T(R, j, g + 1).some((J) => ft(J) && W(J, R, j) < g)) return [Pe(R), Pe(j)];
      }
      return [h, x];
    }, approach(h, x, g, b = 0.35, M = 0.45) {
      let E = C(h), R = h.shape === "box" ? [(h.x1 - h.x0) / 2, (h.y1 - h.y0) / 2] : [h.r || 0.3, h.r || 0.3], j = null;
      for (let D = 0; D < 16; D++) {
        let J = D / 16 * 2 * Math.PI, nt = Math.cos(J), X = Math.sin(J), kt = Math.min(Math.abs(nt) > 1e-6 ? R[0] / Math.abs(nt) : 1e9, Math.abs(X) > 1e-6 ? R[1] / Math.abs(X) : 1e9) + M, ut = E[0] + nt * kt, gt = E[1] + X * kt;
        if (L(ut, gt).surface === "water" || T(ut, gt, b + 1).some((Ft) => Ft !== h && ft(Ft) && W(Ft, ut, gt) < b)) continue;
        let Tt = Math.hypot(ut - x, gt - g);
        (!j || Tt < j.d) && (j = { d: Tt, p: [Oe(ut), Oe(gt)], face: Math.atan2(E[1] - gt, E[0] - ut) });
      }
      return j;
    } };
  }
  var Mr = { "@": "the robot", X: "task goal", "1-9": "task waypoints in order", ".": "open ground (grass)", ",": "mud (slippery)", ":": "loose gravel", "=": "path", "%": "bridge or pier deck", "~": "water (impassable)", "^": "too steep to walk (over 25°) or a cliff", T: "tree(s)", o: "rock or boulder that blocks", "-": "fallen log (low: can be stepped over by a robot that lifts its feet high enough)", "#": "wall", D: "closed door", d: "open door", S: "stairs or steps", P: "raised floor or platform (reach it by stairs)", F: "building floor", C: "charging pad", B: "table or shelf with something on it", b: "empty table or shelf", "*": "parcel on the ground", M: "mast or flagpole" };
  function Rn(e, { cx: t, cy: s, radius: o = 60, cell: r = 2, robot: n = null, goal: a = null, waypoints: i = [], heights: l = false } = {}) {
    r = P(+r || 2, 0.5, 25), o = P(+o || 60, 5, 600);
    let c = Math.round(2 * o / r) + 1;
    c > 121 && (r = 2 * o / 120, c = 121);
    let u = t - (c - 1) / 2 * r, d = s + (c - 1) / 2 * r, f = [], p = [];
    for (let v = 0; v < c; v++) {
      let I = [], w = [];
      for (let A = 0; A < c; A++) {
        let z = u + A * r, q = d - v * r, O = e.groundInfo(z, q), H = ".";
        O.surface === "water" ? H = "~" : O.surface === "bridge" ? H = "%" : O.surface === "path" ? H = "=" : O.surface === "mud" ? H = "," : O.surface === "gravel" ? H = ":" : O.surface === "stairs" ? H = "S" : O.surface === "floor" && (H = O.struct && (O.struct.platform || O.z - e.heightAt(O.struct.x0 - 1.5, O.struct.y0 - 1.5) > 0.3) ? "P" : "F"), (H === "." || H === "," || H === ":" || H === "=") && e.slopeAt(z, q, Math.max(0.6, r / 2)).deg > 25 && (H = "^"), I.push(H), w.push(Math.round(O.z));
      }
      f.push(I), p.push(w);
    }
    let _ = (v, I, w, A = 1) => {
      let z = Math.round((v - u) / r), q = Math.round((d - I) / r);
      q < 0 || z < 0 || q >= c || z >= c || (A >= 1 || f[q][z] === "." || f[q][z] === "=") && (f[q][z] = w);
    }, y = e.near(t, s, o * 1.42), m = { tree: 0, rock: 1, log: 1, flag: 2, mast: 2, platform: 2, wall: 3, pedestal: 4, charger: 4, door: 5, parcel: 6, building: -1 };
    y.sort((v, I) => (m[v.kind] ?? 0) - (m[I.kind] ?? 0));
    for (let v of y) if (!(v.kind === "building" || v.kind === "platform")) {
      if (v.kind === "tree") _(v.x, v.y, "T", r <= 3 ? 1 : 0);
      else if (v.kind === "rock") v.blocks && _(v.x, v.y, "o", r <= 3 ? 1 : 0);
      else if (v.kind === "flag" || v.kind === "mast") _(v.x, v.y, "M");
      else if (v.kind === "charger") _(v.x, v.y, "C");
      else if (v.kind === "parcel") v.on === "ground" && _(v.pos[0], v.pos[1], "*");
      else if (v.shape === "box") {
        let I = v.kind === "wall" ? "#" : v.kind === "door" ? v.open ? "d" : "D" : v.kind === "log" ? "-" : v.kind === "pedestal" ? e.objects.some((w) => w.kind === "parcel" && w.on === v.id) ? "B" : "b" : "o";
        for (let w = v.x0; w <= v.x1 + 1e-6; w += Math.min(r, Math.max(0.2, v.x1 - v.x0))) for (let A = v.y0; A <= v.y1 + 1e-6; A += Math.min(r, Math.max(0.2, v.y1 - v.y0))) _(w, A, I);
        _((v.x0 + v.x1) / 2, (v.y0 + v.y1) / 2, I);
      }
    }
    i.forEach((v, I) => _(v[0], v[1], String(I + 1).slice(-1))), a && _(a[0], a[1], "X"), n && _(n[0], n[1], "@");
    let $ = { cell_m: Oe(r), size: [c, c], top_left: [Oe(u), Oe(d)], how_to_read: `Row 0 is the north edge (largest y). Cell (row i, column j) is centred at x = ${Oe(u)} + ${Oe(r)}·j, y = ${Oe(d)} − ${Oe(r)}·i. +x is east, +y is north. One character per cell; where several things share a cell the most important is shown.`, rows: f.map((v) => v.join("")), legend: Mr };
    return l && ($.heights_m = p, $.heights_note = "ground height of each cell in metres (same layout as rows)"), $;
  }
  function Qo(e, t, s, { cell: o = 2, stepUp: r = 0.2, maxSlopeDeg: n = 20, bodyR: a = 0.45, margin: i = 50, maxCells: l = 16e4, throughDoors: c = true, clearR: u = 0.4, goalR: d = 0, looseNearFrom: f = 0 } = {}) {
    let p = Math.floor((Math.min(t[0], s[0]) - i) / o) * o, _ = Math.floor((Math.min(t[1], s[1]) - i) / o) * o, y = Math.max(t[0], s[0]) + i, m = Math.max(t[1], s[1]) + i, $ = o;
    for (; (y - p) / $ * ((m - _) / $) > l; ) $ *= 1.25;
    let v = Math.ceil((y - p) / $) + 1, I = Math.ceil((m - _) / $) + 1, w = v * I, A = new Float32Array(w).fill(NaN), z = new Uint8Array(w), q = new Float32Array(w).fill(-1), O = (C) => p + C % v * $, H = (C) => _ + Math.floor(C / v) * $, S = (C, ft) => {
      for (let K of e.near(C, ft, $ + a + 1)) {
        if (!e.isBlocking(K) || c && K.kind === "door" || K.low && (K.h || 0) <= r * 1.6) continue;
        let h = Math.hypot(C - s[0], ft - s[1]) < Math.max($ * 1.6, d) || Math.hypot(C - t[0], ft - t[1]) < Math.max($ * 1.6, f);
        if (e.distTo(K, C, ft) < (h || $ <= 1 ? u + $ * 0.1 : a + $ * 0.35)) return true;
      }
      return false;
    }, U = (C) => {
      if (q[C] >= 0) return q[C];
      let ft = O(C), K = H(C), h = e.groundInfo(ft, K);
      A[C] = h.z, h.surface === "stairs" && (z[C] = 1);
      let x;
      if (h.surface === "water" || Math.max(Math.abs(ft), Math.abs(K)) > e.half - 28) x = 1 / 0;
      else if (S(ft, K)) x = 1 / 0;
      else {
        let g = h.struct ? 0 : e.slopeAt(ft, K, Math.max(0.6, $ / 2)).deg;
        g > n ? x = 1 / 0 : x = ({ path: 1, bridge: 1, floor: 1, stairs: 1.3, grass: 1.6, gravel: 2.2, mud: 3.5, rock: 2 }[h.surface] || 2) * (1 + g / 15);
      }
      return q[C] = x, x;
    }, B = (C, ft) => {
      let K = O(C), h = H(C);
      if (f && Math.hypot(K - t[0], h - t[1]) < f) return false;
      let x = O(ft), g = H(ft);
      for (let b of e.near((K + x) / 2, (h + g) / 2, $ + 1)) if (!(!e.isBlocking(b) || b.shape !== "box" && b.kind !== "wall" || c && b.kind === "door") && !((b.h || 0) <= r * 1.6)) {
        for (let M of [0.25, 0.5, 0.75]) if (e.distTo(b, K + (x - K) * M, h + (g - h) * M) < u * 0.7) return true;
      }
      return false;
    }, V = (C) => (Number.isNaN(A[C]) && U(C), A[C]), it = (C, ft) => P(Math.round((ft - _) / $), 0, I - 1) * v + P(Math.round((C - p) / $), 0, v - 1), F = it(t[0], t[1]), tt = it(s[0], s[1]);
    U(F), q[F] = 1, U(tt) === 1 / 0 && (q[tt] = 1.5);
    let mt = new Float32Array(w).fill(1 / 0), ct = new Int32Array(w).fill(-1), et = new Uint8Array(w), at = [], ht = (C, ft) => {
      at.push([C, ft]);
      let K = at.length - 1;
      for (; K > 0; ) {
        let h = K - 1 >> 1;
        if (at[h][0] <= at[K][0]) break;
        [at[h], at[K]] = [at[K], at[h]], K = h;
      }
    }, pt = () => {
      let C = at[0], ft = at.pop();
      if (at.length) {
        at[0] = ft;
        let K = 0;
        for (; ; ) {
          let h = 2 * K + 1, x = h + 1, g = K;
          if (h < at.length && at[h][0] < at[g][0] && (g = h), x < at.length && at[x][0] < at[g][0] && (g = x), g === K) break;
          [at[g], at[K]] = [at[K], at[g]], K = g;
        }
      }
      return C;
    }, L = (C) => Math.hypot(O(C) - s[0], H(C) - s[1]) / $;
    mt[F] = 0, V(F), ht(L(F), F);
    let ot = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]], Q = -1, dt = 0;
    for (; at.length; ) {
      let [, C] = pt();
      if (et[C]) continue;
      if (et[C] = 1, C === tt || d > 0 && L(C) * $ <= d) {
        Q = C;
        break;
      }
      if (++dt > l) break;
      let ft = C % v, K = Math.floor(C / v);
      for (let [h, x, g] of ot) {
        let b = ft + h, M = K + x;
        if (b < 0 || M < 0 || b >= v || M >= I) continue;
        let E = M * v + b;
        if (et[E]) continue;
        let R = U(E);
        if (R === 1 / 0) continue;
        let j = V(E) - V(C), D = z[C] || z[E];
        if (Math.abs(j) > (D && r >= 0.19 ? $ * 0.7 + 0.2 : Math.max(r, $ * Math.tan(n * Math.PI / 180)) + 0.02) || B(C, E)) continue;
        let J = mt[C] + g * (R + U(C)) * 0.5 + Math.max(0, j) * 3;
        J < mt[E] && (mt[E] = J, ct[E] = C, ht(J + L(E), E));
      }
    }
    if (Q < 0) return null;
    let xt = [];
    for (let C = Q; C >= 0; C = ct[C]) xt.push(C);
    xt.reverse();
    let bt = [], Mt = null, Gt = 0;
    for (let C = 1; C < xt.length - 1; C++) {
      let ft = xt[C - 1], K = xt[C], h = [Math.sign(O(K) - O(ft)), Math.sign(H(K) - H(ft))].join();
      (Mt && h !== Mt || (C - Gt) * $ > 15) && (bt.push([Pe(O(ft)), Pe(H(ft))]), Gt = C), Mt = h;
    }
    bt.push(Q === tt ? [Pe(s[0]), Pe(s[1])] : [Pe(O(Q)), Pe(H(Q))]);
    let T = 0, W = t;
    for (let C of bt) T += Math.hypot(C[0] - W[0], C[1] - W[1]), W = C;
    return { waypoints: bt, length_m: Math.round(T), cell_m: Oe($) };
  }
  var Eo = 9.81, Ze = (e) => Math.round(e * 10) / 10, Ee = (e) => Math.round(e * 100) / 100, Us = { flat: true, half: 1e6, heightAt: () => 0, groundInfo: () => ({ z: 0, surface: "floor" }), near: () => [], distTo: () => 1e9, isBlocking: () => false, slopeAt: () => ({ gx: 0, gy: 0, deg: 0, downhill_deg: 0 }) };
  function Ms(e) {
    let t = { none: 0, mono: 12, stereo: 18, stereo_depth: 25, ring_360: 30 }[e.head_cameras] ?? 15;
    return Math.max(t, e.lidar ? 40 : 0);
  }
  function vr(e) {
    let t = JSON.stringify(e.params);
    if (e._gaitCal && e._gaitCal.key === t) return e._gaitCal;
    let s = new ve(e.params), o = s.tau.length, r = Float64Array.from(s.tau, Math.abs), n = new Float64Array(o), a = 0, i = s.energyWh, l = 0, c = vo(s, { distance: 2 });
    s.run((p, _) => {
      if (_ > 1.2 && !p.fall) {
        a || (i = p.energyWh, l = p.t);
        for (let y = 0; y < o; y++) n[y] += p.tau[y] * p.tau[y];
        a++;
      }
      return c(p, _);
    }, { maxT: 30, record: false });
    let u = !s.fall && a > 50, d = Float64Array.from(n, (p) => Math.sqrt(p / Math.max(1, a))), f = u ? (s.energyWh - i) * 3600 / Math.max(0.1, s.t - l) : s.model.basePower * 3;
    return e._gaitCal = { key: t, ok: u, rms: u ? d : Float64Array.from(r, (p) => p * 1.8), stand: r, walkPower: f, fell: s.fall ? s.fall.reason : null }, e._gaitCal;
  }
  function ts(e, t = 0) {
    let s = e.params, o = e.model, r = o.mass + t, n = o.dims.thigh + o.dims.shin, i = ((q) => o.joints[o.jIndex[q]])("l_knee"), l = o.jIndex.l_knee, c = Fe(e, l), u = s.step_length / s.step_time, d = (s.hip_flex_max_deg || 115) * rt, f = Math.min(0.42 * n, n * (1 - Math.cos(Math.min(d, 1.4))) * 0.55), p = 0;
    for (let q = 0.01; q <= 0.6 && r * Eo * o.dims.thigh * (q / n) * 1.25 <= 0.9 * c; q += 0.01) p = q;
    let _ = Math.max(0.03, Math.min(f, p)), y = Math.max(0.05, Math.min(0.45 * n, _ * 1.4)), m = Math.max(0.04, Math.min(0.55 * n * Math.sin(Math.min(d, 1.4)), _ * 1.6)), $ = 0.85 * Math.sqrt(Eo / n), v = 0.6 * n, I = v * $ * 1.05, w = (q) => {
      let O = Math.min(0.98, v * $ / q), H = Math.PI / 2 * r * Eo / O, S = H * o.dims.thigh * Math.sin(25 * rt), V = 2.2 * (2 * Math.asin(Math.min(0.95, q / $ / (2 * n))) * Math.PI * ($ / 2)), it = 1 - 0.35 * V / (1.3 * i.act.speed), F = c * Math.max(0, it), tt = { v: q, D: O, F: H, tauKnee: S, wReq: V, avail: F }, mt = null;
      return o.joints.forEach((ct, et) => {
        if (mt || !ct.act || ct.group !== "leg") return;
        let at = In(tt, ct.name) * 1.6, ht = Fe(e, et) * (ct.name.endsWith("knee") ? Math.max(0, it) : 1);
        at > ht && (mt = { name: ct.name, need: at, have: ht });
      }), { ...tt, weak: mt, okTorque: S <= 0.9 * F && !mt, okSpeed: V <= 0.9 * i.act.speed };
    }, A = 0, z = null;
    for (let q = I; q <= 7; q += 0.05) {
      let O = w(q);
      if (O.okTorque && O.okSpeed) A = q;
      else {
        A || (z = O.okSpeed ? O.weak ? `each landing needs about ${Math.round(O.weak.need)} N·m at the ${O.weak.name.replace(/_/g, " ")}; it has ${Math.round(O.weak.have)} N·m` : `each landing needs ${Math.round(O.tauKnee)} N·m at the knee; it has ${Math.round(O.avail)} N·m at that speed` : `its knees would have to swing at ${Ze(O.wReq)} rad/s; ${i.act.type} actuators reach ${Ze(i.act.speed)} rad/s`);
        break;
      }
    }
    return { walk_speed_mps: Ee(u), step_up_max_m: Ee(_), step_down_max_m: Ee(y), step_over_max_m: Ee(m), slope_max_deg: 25, can_run: A > 0, run_speed_min_mps: A ? Ee(I) : null, run_speed_max_mps: A ? Ee(A) : null, run_step_rate_hz: Ee($), why_no_run: A ? null : z, runAt: w, L: n, M: r };
  }
  var co = (e) => e.name || e.kind, jr = { knee: 1, hip_pitch: 0.8, ankle_pitch: 0.9, hip_roll: 0.45, ankle_roll: 0.3, hip_yaw: 0.15 }, In = (e, t) => e.tauKnee * (jr[t.slice(2)] ?? 0.3) * (Math.sqrt(e.D / 2) + 0.12);
  function qn(e, t, s = {}) {
    let o = e.world, r = o.params, n = o.model, a = e.terrain || Us, i = vr(e), l = e.carrying ? e.carrying.mass : 0, c = ts(o, l), u = Ms(r), d = P(s.maxT ?? 900, 5, 3600), f = s.autoRest !== false && o.thermalGuard !== false, p = s.mode === "run" ? "run" : "walk", _ = { ok: true, mode_asked: p, events_note: [] }, y = (R, j, D = {}) => {
      o.events.push({ t: Ee(o.t), type: R, note: j, ...D });
    };
    if (p === "run" && !c.can_run) return { ok: false, error: `this body cannot run: ${c.why_no_run}. Try the "runner" design preset, quasi-direct-drive (qdd) or cycloidal leg actuators, or shorter, lighter legs.` };
    if (p === "run" && l && e.carrying.fragile) return { ok: false, error: `not running with the ${e.carrying.name}: it is fragile; walk instead` };
    let m = p === "run" ? P(+s.speed || c.run_speed_max_mps * 0.85, c.run_speed_min_mps, c.run_speed_max_mps) : 0, $ = o.t, v = o.energyWh, I = o.contacts, w = (I.l.x + I.r.x) / 2, A = (I.l.y + I.r.y) / 2, z = (I.l.yaw + I.r.yaw) / 2, q = [w, A], O = a.heightAt(w, A), H = t.map((R) => [+R[0], +R[1]]).filter((R) => Number.isFinite(R[0]) && Number.isFinite(R[1]));
    if (!H.length) return { ok: false, error: "no waypoints" };
    let S = Math.max(0, s.stopShort || 0), U = 0, B = 0, V = n.dims.hw, it = { cur: "l" }, F = { l: { x: I.l.x, y: I.l.y, z: a.heightAt(I.l.x, I.l.y) }, r: { x: I.r.x, y: I.r.y, z: a.heightAt(I.r.x, I.r.y) } }, tt = H.reduce((R, j, D) => R + Math.hypot(j[0] - (D ? H[D - 1][0] : w), j[1] - (D ? H[D - 1][1] : A)), 0), mt = Math.min(d, tt / Math.max(0.1, p === "run" ? m : c.walk_speed_mps) + 5), ct = Math.max(1 / 30, mt / 260), et = o.t, at = Float64Array.from(o.qT), ht = be(n) - (r.crouch + 0.025) * c.L, pt = { lp: n.jIndex.l_shoulder_pitch, rp: n.jIndex.r_shoulder_pitch, le: n.jIndex.l_elbow, re: n.jIndex.r_elbow }, L = !!e.carrying, ot = (R, j, D, J, nt, X, kt, ut, gt) => {
      let Tt = { R: Kt(D), p: [R, j, J] }, Ft = (Ht) => ({ R: Kt(D), p: [Ht.x, Ht.y, P(Ht.z - O, -0.5, 0.6)] });
      return o.legIK(at, Tt, "l", Ft(nt)), o.legIK(at, Tt, "r", Ft(X)), L ? (at[pt.lp] = at[pt.rp] = 50 * rt, at[pt.le] = at[pt.re] = 70 * rt) : gt ? (at[pt.lp] = 35 * rt * Math.sin(ut), at[pt.rp] = -35 * rt * Math.sin(ut), at[pt.le] = at[pt.re] = 85 * rt) : (at[pt.lp] = r.arm_swing * 40 * rt * Math.sin(ut), at[pt.rp] = -r.arm_swing * 40 * rt * Math.sin(ut)), Tt;
    }, Q = (R) => {
      o.frames.push({ t: o.t, q: Float64Array.from(at), base: { R: R.R.slice(), p: R.p.slice() }, e: [0, 0], com: [R.p[0], R.p[1], R.p[2] + 0.1], zmp: [R.p[0], R.p[1]], capture: [R.p[0], R.p[1]], poly: [], tauRatio: n.joints.map((j, D) => j.act ? Math.min(1.5, (o.tauHeat ? o.tauHeat[D] : 0) / j.act.tau) : 0), grip: { ...o.grip }, object: null, push: null, fallen: false, battery: o.batteryFrac(), gz: O, carry: e.carrying ? { id: e.carrying.id, half: e.carrying.half } : null });
    }, dt = (R, j, D, J) => {
      let nt = 1 + (R > 0 ? 3.5 * R : 2 * -R) + Math.abs(j) * 4, X = new Float64Array(i.rms.length), kt = (n.mass + l) / n.mass;
      for (let ut = 0; ut < X.length; ut++) {
        let gt = n.joints[ut];
        if (!gt.act) continue;
        let Ft = /knee|hip_pitch|ankle_pitch/.test(gt.name) ? nt : 1 + (nt - 1) * 0.25;
        if (gt.group === "leg") D ? X[ut] = In(c.runAt(J), gt.name) * Ft : X[ut] = i.rms[ut] * Ft * kt;
        else if (gt.group === "arm" && l) {
          let Ht = gt.name.endsWith("shoulder_pitch") || gt.name.endsWith("elbow");
          X[ut] = i.rms[ut] + (Ht ? l * Eo * 0.35 / (e.carrying.twoHands ? 2 : 1) : 0);
        } else X[ut] = i.rms[ut] * (D ? 1.4 : 1);
      }
      return X;
    }, xt = Float64Array.from(i.stand, (R) => R * (1 + l / n.mass)), bt = (R = o.temp) => {
      let j = -1;
      return n.joints.forEach((D, J) => {
        D.act && D.group === "leg" && (j < 0 || R[J] > R[j]) && (j = J);
      }), j;
    }, Mt = (R, j) => {
      let D = R * j / 3600;
      return o.energyWh += D, !n.battery.tethered && (o.batteryWh -= D, o.batteryWh <= 0) ? (o.batteryWh = 0, false) : true;
    }, Gt = o.batteryFrac() < 0.15, T = null, W = 0, C = 0, ft = 0, K = 0, h = () => {
    }, x = (R) => {
      let j = bt(), D = o.temp[j], J = o.t;
      for (; o.temp[bt()] > 58 && o.t - $ < d; ) {
        if ($e(o, xt, 1), !Mt(n.basePower + 10, 1)) return false;
        o.t += 1, o.t >= et && (et = o.t + ct, Q(ot(w, A, z, ht, F.l, F.r, null, 0, false)));
      }
      return C++, W += o.t - J, y("rested_to_cool", `stopped ${Math.round(o.t - J)} s with both feet down to cool the ${n.joints[j].name.replace(/_/g, " ")} from ${Math.round(D)} °C (${R})`, { joint: n.joints[j].name, seconds: Math.round(o.t - J) }), true;
    }, g = (R) => {
      let j = R - z;
      j = Math.atan2(Math.sin(j), Math.cos(j));
      let D = Math.ceil(Math.abs(j) / (22 * rt));
      if (!D) return;
      let J = r.step_time, nt = dt(0, 0, false, 0);
      for (let X = 0; X < D; X++) {
        z += j / D, $e(o, nt, J), Mt(i.walkPower, J), o.t += J;
        for (let kt of ["l", "r"]) {
          let ut = kt === "l" ? 1 : -1;
          F[kt] = { x: w - Math.sin(z) * ut * V / 2, y: A + Math.cos(z) * ut * V / 2 }, F[kt].z = a.heightAt(F[kt].x, F[kt].y);
        }
        o.t >= et && (et = o.t + ct, Q(ot(w, A, z, ht, F.l, F.r, null, 0, false)));
      }
    }, b = (R, j, D) => {
      let J = a.groundInfo(w, A), nt = a.groundInfo(R, j);
      if (Math.max(Math.abs(R), Math.abs(j)) > (a.half || 1e6) - 25) return { kind: "edge", text: "the edge of the map (the ground rises into an impassable rim)" };
      if (nt.surface === "water") return { kind: "water", text: "water ahead (the robot is not waterproof)", fatal: "walked into the water and fell", at: [R, j] };
      let X = 0.22 + V / 2;
      for (let lt of a.near(R, j, 2)) {
        if (!a.isBlocking(lt)) continue;
        let Lt = 1e9;
        for (let Bt = 0.25; Bt <= 1.001; Bt += 0.25) Lt = Math.min(Lt, a.distTo(lt, w + (R - w) * Bt, A + (j - A) * Bt));
        if (Lt > X || a.distTo(lt, w, A) < X * 0.6) continue;
        let Dt = lt.h || 0;
        return (lt.low || lt.kind === "rock") && Dt <= c.step_over_max_m && !D ? { kind: "step_over", obj: lt, h: Dt } : lt.kind === "door" ? { kind: "door", obj: lt, text: `the ${co(lt)} (${lt.id}) is closed: open_door, then carry on`, fatal: `walked into the closed ${co(lt)} and fell`, at: [R, j] } : { kind: "obstacle", obj: lt, text: `${co(lt)} (${lt.id}) in the way`, fatal: lt.kind === "log" || lt.kind === "rock" ? `tripped over the ${co(lt)}` : `walked into the ${co(lt)} and fell`, at: [R, j] };
      }
      let kt = nt.z - J.z, ut = Math.hypot(R - w, j - A) || 1e-6, gt = kt / ut > 0.7 || nt.surface === "stairs" || J.surface === "stairs";
      if (kt > c.step_up_max_m && (gt || kt / ut > 1)) return { kind: "ledge_up", text: `a ${Math.round(kt * 100)} cm step up (this body can step up ${Math.round(c.step_up_max_m * 100)} cm)`, fatal: "tripped on a ledge", rise: kt };
      if (-kt > c.step_down_max_m && (gt || -kt / ut > 1)) return { kind: "drop", text: `a ${Math.round(-kt * 100)} cm drop (this body can step down ${Math.round(c.step_down_max_m * 100)} cm)`, fatal: `stepped off a ${Ze(-kt)} m drop and fell`, rise: kt };
      if (D && Math.abs(kt) > 0.08 && gt) return { kind: "stairs_run", rise: kt };
      let Tt = gt ? 0 : kt / ut, Ft = Math.atan(Math.abs(Tt)) / rt;
      if (Ft > (D ? 15 : c.slope_max_deg)) return { kind: "steep", text: `a ${Math.round(Ft)}° slope (limit ${D ? 15 : c.slope_max_deg}° ${D ? "running" : "walking"})`, grade: Tt, fatal: `slid on a ${Math.round(Ft)}° slope and fell` };
      let Ht = (Be[nt.surface] || Be.grass).mu;
      return Math.abs(Tt) + (D ? 0.25 : 0.12) > Ht * 0.95 ? { kind: "slip", text: `the foot slipped on ${Be[nt.surface]?.label || nt.surface} (${Math.round(Ft)}° slope, friction ${Ht})`, fatal: `slipped on ${Be[nt.surface]?.label || nt.surface} and fell`, surface: nt.surface } : { kind: "ok", rise: kt, grade: Tt, isStep: gt, surface: nt.surface, g1: nt };
    }, M = (R) => u > 0;
    for (; U < H.length; ) {
      let R = H[U], j = R[0] - w, D = R[1] - A, J = Math.hypot(j, D), nt = U === H.length - 1;
      if (J < 0.08 || nt && J <= S + 0.02) {
        U++;
        continue;
      }
      let X = Math.atan2(D, j), kt = Math.atan2(Math.sin(X - z), Math.cos(X - z));
      if (Math.abs(kt) > 35 * rt ? (g(X), kt = 0) : z = X - kt * 0.4, o.t - $ >= d) {
        T = { kind: "time", text: `stopped at the time limit (${Math.round(d)} s)` };
        break;
      }
      let ut = p === "run", gt = ut ? m : c.walk_speed_mps * (e.terrain && !a.flat, 1), Tt = ut ? m / c.run_step_rate_hz : r.step_length, Ft = Math.min(Tt, Math.max(0.02, J - (nt ? S : 0))), Ht = w + Math.cos(X) * Ft, wt = A + Math.sin(X) * Ft, lt = b(Ht, wt, ut), Lt = 0, Dt = 0, Bt = 0;
      if (lt.kind === "stairs_run") {
        p = "walk", m = 0, y("slowed_to_walk", "slowed from a run to a walk for steps or a ledge ahead");
        continue;
      }
      if (lt.kind === "step_over") {
        if (!M(lt.obj)) {
          T = { kind: "fall", text: `tripped over the ${co(lt.obj)}: with no cameras the robot did not see it`, fatal: true };
          break;
        }
        Lt = r.step_time * 1.5, y("stepped_over", `stepped over the ${co(lt.obj)} (${Math.round(lt.h * 100)} cm high)`, { id: lt.obj.id });
      } else if (lt.kind !== "ok") {
        let jt = !u && lt.kind !== "slip" && lt.kind !== "edge";
        if (lt.kind === "slip" || jt && lt.fatal) {
          T = { kind: "fall", text: jt ? `${lt.fatal} (no cameras or lidar: the robot could not see ${lt.text})` : lt.fatal, fatal: true }, lt.at && (w = w + (lt.at[0] - w) * 0.5, A = A + (lt.at[1] - A) * 0.5);
          break;
        }
        T = { kind: "blocked", reason: lt.kind, text: lt.text, obstacle: lt.obj ? { id: lt.obj.id, kind: lt.obj.kind, name: lt.obj.name } : void 0 };
        break;
      } else Dt = lt.rise, Bt = lt.isStep ? 0 : lt.grade;
      let oe = (ut ? 1 / c.run_step_rate_hz : r.step_time) * (lt.surface === "mud" ? 1.35 : lt.surface === "gravel" ? 1.15 : 1) + Lt, Pt = dt(Bt, lt.isStep ? Dt : 0, ut, m), ce = bt();
      if (ut && o.temp[ce] > 66) {
        p = "walk", m = 0, y("slowed_to_walk", `slowed from a run to a walk: ${n.joints[ce].name.replace(/_/g, " ")} at ${Math.round(o.temp[ce])} °C`);
        continue;
      }
      let ee = ys(o, Pt, oe * 6);
      if (ee[bt(ee)] >= 77) {
        if (f) {
          if (!x("it would pass the 78 °C supervisor limit")) {
            T = { kind: "fall", text: "battery empty: the actuators lost power", fatal: true };
            break;
          }
          continue;
        }
        if (o.thermalGuard !== false) {
          T = { kind: "thermal", text: `stopped to protect the ${n.joints[ce].name.replace(/_/g, " ")} (${Math.round(o.temp[ce])} °C); use cool_down, or travel with auto_rest` };
          break;
        }
      }
      let le = null;
      if (n.joints.forEach((jt, Wt) => {
        !le && jt.act && jt.group === "leg" && Pt[Wt] * 1.6 > Fe(o, Wt) && (le = { j: jt, need: Pt[Wt] * 1.6, have: Fe(o, Wt) });
      }), le && u && (Math.abs(Bt) > 0.03 || lt.isStep)) {
        T = { kind: "blocked", reason: "too_steep", text: `${lt.isStep ? `a ${Math.round(Math.abs(Dt) * 100)} cm step` : `a ${Math.round(Math.atan(Math.abs(Bt)) / rt)}° slope`} ahead needs about ${Math.round(le.need)} N·m at the ${le.j.name.replace(/_/g, " ")}${le.j && o.temp[n.jIndex[le.j.name]] > 80 ? " (torque folded back by heat: cool_down first)" : ""}; it has ${Math.round(le.have)} N·m. Go another way, run slower, put the load down, or use stronger legs.` };
        break;
      }
      if (le) {
        T = { kind: "fall", text: `${le.j.name.replace(/_/g, " ")} overloaded (${Math.round(le.need)} N·m needed at peak, ${Math.round(le.have)} N·m available${o.temp[n.jIndex[le.j.name]] > 80 ? ": torque folded back by heat" : ""})`, fatal: true };
        break;
      }
      let Ie = Dt / oe, We;
      if (ut) {
        let jt = c.runAt(m), Wt = 0;
        n.joints.forEach((ie, xe) => {
          ie.act && ie.act.km > 0 && (Wt += (Pt[xe] / ie.act.km) ** 2);
        }), We = n.basePower + (n.mass + l) * Eo * m * 0.45 / n.joints[n.jIndex.l_knee].act.eta + Wt;
      } else We = i.walkPower * ((n.mass + l) / n.mass) * (Be[lt.surface]?.cost || 1);
      if (Ie > 0 && (We += (n.mass + l) * Eo * Ie / n.joints[n.jIndex.l_knee].act.eta), $e(o, Pt, oe), !Mt(We, oe)) {
        T = { kind: "fall", text: "battery empty: the actuators lost power", fatal: true };
        break;
      }
      !Gt && o.batteryFrac() < 0.15 && (Gt = true, y("battery_low", `battery at ${Math.round(o.batteryFrac() * 100)}%: find a charger`));
      let ke = it.cur, Xe = ke === "l" ? "r" : "l", k = ke === "l" ? 1 : -1, N = { ...F[ke] }, G = { x: Ht - Math.sin(X) * k * V / 2, y: wt + Math.cos(X) * k * V / 2 };
      G.z = a.heightAt(G.x, G.y);
      let Y = w, st = A, yt = O, _t = a.heightAt(Ht, wt), Nt = o.t, Rt = lt.kind === "step_over" ? c.step_over_max_m : Math.max(r.step_height, Math.abs(Dt) + 0.05);
      for (; o.t < Nt + oe - 1e-9; ) {
        let jt = Math.min(ct, Nt + oe - o.t);
        if (o.t += jt, o.t >= et - 1e-9 || o.t >= Nt + oe - 1e-9) {
          et = o.t + ct;
          let Wt = P((o.t - Nt) / oe, 0, 1), ie = Wt * Wt * (3 - 2 * Wt), xe = Y + (Ht - Y) * Wt, qe = st + (wt - st) * Wt;
          O = yt + (_t - yt) * ie;
          let Co = { x: N.x + (G.x - N.x) * ie, y: N.y + (G.y - N.y) * ie, z: N.z + (G.z - N.z) * ie + Rt * Math.sin(Math.PI * Wt) }, zo = ht;
          ut && (zo = ht - 0.05 * c.L + 0.035 * Math.sin(Math.PI * Wt)), K = (ft + Wt) * Math.PI;
          let ns = ke === "l" ? Co : F.l, rs = ke === "r" ? Co : F.r, eo = ut && Wt > 0.55 ? { ...F[Xe], z: F[Xe].z + 0.08 * (Wt - 0.55) } : null;
          Q(ot(xe, qe, z, zo, eo && Xe === "l" ? eo : ns, eo && Xe === "r" ? eo : rs, ke, K, ut));
        }
      }
      F[ke] = G, it.cur = Xe, B += Math.hypot(Ht - w, wt - A), w = Ht, A = wt, O = _t, ft++;
    }
    let E = T && T.fatal;
    for (let R of ["l", "r"]) {
      let j = R === "l" ? 1 : -1;
      F[R] = { x: w - Math.sin(z) * j * V / 2, y: A + Math.cos(z) * j * V / 2 };
    }
    if (s.finalHeading != null && !E && g(s.finalHeading), e.gz = a.heightAt(w, A), O = e.gz, o.contacts.l = { on: true, x: F.l.x, y: F.l.y, yaw: z }, o.contacts.r = { on: true, x: F.r.x, y: F.r.y, yaw: z }, o.standPose(), o.q.set(o.qT), o.qd.fill(0), o.qdd.fill(0), o.sat.fill(0), o.e = [0, 0], o.ed = [0, 0], o.comPrev = null, o.place(), o.analyze(), E) {
      o.startFall(T.text), o.run((R, j) => j > 3 ? { done: true } : {}, { maxT: 3.5 });
      for (let R of o.frames) R.gz === void 0 && (R.gz = O);
      e.carrying && e.dropCarried && e.dropCarried("fell while carrying it");
    } else {
      let R = o.snapshot();
      R.gz = O, e.carrying && (R.carry = { id: e.carrying.id, half: e.carrying.half }), o.frames.push(R);
    }
    return e.walkedTotal = (e.walkedTotal || 0) + B, _.ok = !E, _.mode = p, _.distance_m = Ze(B), _.straight_line_m = Ze(Math.hypot(w - q[0], A - q[1])), _.sim_time_s = Ze(o.t - $), _.energy_wh = Ze(o.energyWh - v), _.battery_pct = Math.round(o.batteryFrac() * 100), _.position = { x: Ee(w), y: Ee(A), ground_z_m: Ee(e.gz) }, _.waypoints_reached = Math.min(U, H.length), _.waypoints_total = H.length, _.arrived = U >= H.length && !T, C && (_.rested = { times: C, seconds: Math.round(W) }), T && (_.stopped = T.kind, _.stop_reason = T.text, T.obstacle && (_.obstacle = T.obstacle), T.kind === "fall" && (_.fallen = T.text)), _.arrived ? y("arrived", `arrived after ${Ze(B)} m in ${Math.round(o.t - $)} s`) : T && T.kind !== "fall" && y(T.kind === "blocked" ? "blocked" : T.kind === "time" ? "time_limit" : "stopped", T.text, T.obstacle ? { id: T.obstacle.id } : {}), delete _.events_note, delete _.mode_asked, p !== (s.mode === "run" ? "run" : "walk") && (_.note = "finished at a walk"), _;
  }
  var qo = "1.2.0", uo = ["self_design", "free", "design_brief", "pose_match", "balance", "walk_to", "grasp", "jump_height", "jump_distance", "backflip", "sprint", "navigate", "patrol", "deliver", "climb", "explore"], Nn = /* @__PURE__ */ new Set(["navigate", "patrol", "deliver", "climb", "explore"]);
  var Vt = (e) => Math.round(e * 10) / 10, At = (e) => Math.round(e * 100) / 100, Qt = (e) => Math.round(e * 1e3) / 1e3, Re = (e) => Vt(e / rt), vs = (e) => e === "l" || e === "left" ? "l" : e === "r" || e === "right" ? "r" : e === "both" ? "both" : null, Ln = { runner: { height_m: 1.3, frame_material: "carbon", shell_material: "none", leg_actuator: "qdd", leg_actuator_kg: 4.5, arm_actuator: "qdd", arm_actuator_kg: 0.6, torso_actuator: "cycloidal", torso_actuator_kg: 1.2, battery_wh: 500, battery_chemistry: "li_ion", battery_location: "back", hand_type: "three_finger", head_cameras: "stereo_depth", lidar: true, step_length: 0.3, step_time: 0.6 }, stunt: { height_m: 1, frame_material: "carbon", shell_material: "none", leg_actuator: "qdd", leg_actuator_kg: 4.5, arm_actuator: "qdd", arm_actuator_kg: 0.6, torso_actuator: "qdd", torso_actuator_kg: 0.6, hip_flex_max_deg: 130, knee_max_deg: 160, foot_length_ratio: 0.2, battery_wh: 150, battery_chemistry: "li_polymer", battery_location: "pelvis", hand_type: "hook", head_cameras: "stereo" } }, po = { stand: {}, t_pose: { l_shoulder_roll: 90, r_shoulder_roll: 90, l_elbow: 0, r_elbow: 0 }, arms_up: { l_shoulder_pitch: 170, r_shoulder_pitch: 170, l_elbow: 5, r_elbow: 5 }, wave: { r_shoulder_roll: 95, r_shoulder_yaw: 0, r_elbow: 100, r_shoulder_pitch: 20, l_shoulder_roll: 6, l_elbow: 14 }, point: { r_shoulder_pitch: 85, r_elbow: 0, r_shoulder_roll: 6, l_elbow: 14 }, flex: { l_shoulder_roll: 90, r_shoulder_roll: 90, l_elbow: 120, r_elbow: 120, l_shoulder_yaw: 90, r_shoulder_yaw: 90 }, bow: { waist_pitch: 30, neck_pitch: 15, l_shoulder_pitch: 0, r_shoulder_pitch: 0 }, think: { r_shoulder_pitch: 60, r_elbow: 135, r_wrist_pitch: 30, neck_pitch: 12, l_shoulder_roll: 6, l_elbow: 14 } }, $s = (e) => e.joints.filter((t) => t.group !== "leg").map((t) => t.name), Ro = { sway: { repeat: 4, keyframes: [{ duration: 0.55, joints: { l_shoulder_roll: 45, r_shoulder_roll: 45, l_elbow: 70, r_elbow: 70, waist_roll: 9 }, pelvis: { left: 0.04, up: -0.03 } }, { duration: 0.55, joints: { waist_roll: -9 }, pelvis: { left: -0.04, up: -0.03 } }] }, groove: { repeat: 4, keyframes: [{ duration: 0.4, joints: { l_shoulder_pitch: 95, r_shoulder_pitch: 20, l_elbow: 95, r_elbow: 95, waist_yaw: 16, neck_yaw: -10 }, pelvis: { up: -0.07, turn: 10 } }, { duration: 0.4, joints: { l_shoulder_pitch: 20, r_shoulder_pitch: 95, waist_yaw: -16, neck_yaw: 10 }, pelvis: { up: -0.02, turn: -10 } }] }, robot: { repeat: 3, keyframes: [{ duration: 0.3, joints: { l_shoulder_pitch: 90, l_elbow: 90, r_shoulder_pitch: 0, r_elbow: 90, neck_yaw: 35, waist_yaw: 0 }, pelvis: { turn: 8 } }, { duration: 0.3, joints: { l_shoulder_pitch: 0, r_shoulder_pitch: 90, neck_yaw: -35 }, pelvis: { turn: -8 } }] }, celebrate: { repeat: 3, keyframes: [{ duration: 0.45, joints: { l_shoulder_pitch: 150, r_shoulder_pitch: 150, l_elbow: 10, r_elbow: 10, neck_pitch: -12 }, pelvis: { up: -0.05 } }, { duration: 0.45, joints: { l_elbow: 75, r_elbow: 75 }, pelvis: { up: 0 } }] }, twist: { repeat: 4, keyframes: [{ duration: 0.45, joints: { l_shoulder_roll: 60, r_shoulder_roll: 60, l_elbow: 90, r_elbow: 90, waist_yaw: 35 }, pelvis: { up: -0.07, turn: -12 } }, { duration: 0.45, joints: { waist_yaw: -35 }, pelvis: { up: -0.07, turn: 12 } }] } };
  function $r(e, t, s) {
    let o = s.height_m;
    if (e === "design_brief") {
      let r = [{ title: "warehouse helper", payload_kg: 10, walk_speed_mps: 0.3, runtime_h: 3, max_mass_kg: 75, min_reach_m: 0.65 }, { title: "home assistant", payload_kg: 4, walk_speed_mps: 0.25, runtime_h: 4, max_mass_kg: 50, max_height_m: 1.6, grip_width_cm: 12 }, { title: "disaster responder", payload_kg: 20, walk_speed_mps: 0.35, runtime_h: 1.5, max_mass_kg: 110, survive_push_n: 140 }, { title: "lab technician", payload_kg: 2, walk_speed_mps: 0.2, runtime_h: 6, max_mass_kg: 45, perception_cm: 1.5 }, { title: "museum guide", payload_kg: 1, walk_speed_mps: 0.3, runtime_h: 8, max_mass_kg: 60, min_height_m: 1.55 }, { title: "outdoor courier", payload_kg: 8, walk_speed_mps: 0.45, runtime_h: 2, max_mass_kg: 80, survive_push_n: 100 }], n = { ...r[Math.floor(t() * r.length)] };
      return n.payload_kg = Math.round(n.payload_kg * (0.8 + t() * 0.5)), n.runtime_h = Vt(n.runtime_h * (0.8 + t() * 0.4)), { name: e, brief: n, goal: `Design a ${n.title} robot that meets every requirement in the brief, then submit. The design is tested on submit (stand, carry, walk, endurance${n.survive_push_n ? ", push" : ""}).` };
    }
    if (e === "pose_match") {
      let r = { l_shoulder_pitch: -20 + t() * 170, l_shoulder_roll: t() * 100, l_elbow: t() * 120, r_shoulder_pitch: -20 + t() * 170, r_shoulder_roll: t() * 100, r_elbow: t() * 120, waist_yaw: (t() - 0.5) * 60, waist_pitch: t() * 25, neck_yaw: (t() - 0.5) * 90, neck_pitch: (t() - 0.4) * 40 };
      for (let i in r) r[i] = Math.round(r[i]);
      let n = t() < 0.5 ? "right" : "left", a = t() < 0.35;
      return { name: e, pose: r, one_foot: a ? n : null, goal: `Match the ghost: put each hand at its target point and turn the head to the target gaze${a ? `, standing on the ${n} foot (lift the other)` : ""}, stay upright, then submit. Targets are in task.target_hands and task.target_gaze_deg.` };
    }
    if (e === "balance") {
      let r = [];
      for (let a = 0; a < 6; a++) r.push({ t: 2 + a * 2.5, force: Math.round(40 + a * 22 + t() * 10), direction: Math.round(t() * 360), duration: 0.2 });
      return { name: e, pushes: r, goal: "Survive six pushes to the torso, each stronger than the last (40 to about 160 N for 0.2 s, seeded directions). Tune the design and posture, then call wait (the pushes start 2 s after the first wait)." };
    }
    if (e === "walk_to") {
      let r = 2.5 + t() * 3, n = (t() - 0.5) * 140 * rt, a = [At(Math.cos(n) * r), At(Math.sin(n) * r)];
      return { name: e, target: a, start_dist: r, goal: `Walk to the marker at x=${a[0]} m, y=${a[1]} m and stop within 0.3 m of it, standing. Less energy and time scores higher.` };
    }
    if (e === "grasp") {
      let r = 0.7 + t() * 0.6, n = (t() - 0.5) * 50 * rt, a = At(P(0.42 * o * (0.85 + t() * 0.35), 0.5, 0.95)), i = Vt(0.5 + t() * 5.5), l = At(0.06 + t() * 0.26), c = t() < 0.3, u = [At(Math.cos(n) * r), At(Math.sin(n) * r)];
      return { name: e, table: { pos: u, size: [0.6, 0.8], height: a }, object: { mass: i, width: l, handle: c }, goal: `Pick up the ${i} kg box (${Math.round(l * 100)} cm wide${c ? ", with a handle" : ""}) from the table at x=${u[0]}, y=${u[1]} (top ${a} m high), lift it 15 cm and hold it there for 2 s without falling.` };
    }
    return e === "jump_height" ? { name: e, goal: "Jump as high as you can and land on your feet. The score is your best centre-of-mass rise over 0.5 m, halved if you fall. Jumping needs strong, fast leg actuators and a light body; submit when done." } : e === "jump_distance" ? { name: e, goal: "Jump forward as far as you can and land on your feet (use jump with forward_m). The score is your best landed distance over 1.2 m; a fall scores nothing for that jump. Submit when done." } : e === "backflip" ? { name: e, goal: "Do a standing backflip and land on your feet. A full turn landed scores 1; otherwise the score is how far round you got (up to 0.6). A flip needs a light, short robot with very strong, fast leg actuators: a heavy or slow design cannot turn fast enough. Use backflip, get_up after a fall." } : e === "sprint" ? { name: e, target: [50, 0], goal: 'Run 50 m along the x axis to the marker at x = 50 m, y = 0 and stop there, standing. The score is your average speed over 3 m/s (a fall scores 0). The default body cannot run: check gait_info, pick a design that can (the "runner" design preset is one), then use run_to.' } : Nn.has(e) ? { name: e, outdoor: true, goal: "" } : e === "self_design" ? { name: e, goal: "Design the humanoid body you would choose for yourself. Give it a name and a statement (set_identity), show it can stand on one foot and walk 2 m, then submit." } : { name: "free", goal: "Free play: design and drive the robot however you like. There is no score." };
  }
  var Ts = 60, Tr = /* @__PURE__ */ new Set(["undo", "redo", "observe", "describe", "map", "look_around", "gait_info", "plan_route", "sequences", "export", "help"]), Ar = (e, t) => Object.keys(e).length === Object.keys(t).length && Object.keys(e).every((s) => e[s] === t[s]);
  function Qe(e, t, s, o, r = false) {
    if (e === null || typeof e != "object") return typeof e == "function" && o && e.getState && !o.has(e) && o.set(e, e.getState()), e;
    if (!r && s.has(e)) return e;
    if (t.has(e)) return t.get(e);
    if (ArrayBuffer.isView(e)) {
      let a = e.slice();
      return t.set(e, a), a;
    }
    if (Array.isArray(e)) {
      let a = new Array(e.length);
      t.set(e, a);
      for (let i = 0; i < e.length; i++) a[i] = Qe(e[i], t, s, o);
      return a;
    }
    if (e instanceof Map) {
      let a = /* @__PURE__ */ new Map();
      t.set(e, a);
      for (let [i, l] of e) a.set(i, Qe(l, t, s, o));
      return a;
    }
    if (e instanceof Set) {
      let a = /* @__PURE__ */ new Set();
      t.set(e, a);
      for (let i of e) a.add(Qe(i, t, s, o));
      return a;
    }
    let n = Object.create(Object.getPrototypeOf(e));
    t.set(e, n);
    for (let a of Object.keys(e)) n[a] = Qe(e[a], t, s, o);
    return n;
  }
  var As = class {
    constructor({ seed: t = 1, task: s = "self_design" } = {}) {
      this.listeners = /* @__PURE__ */ new Set(), this.reset(t, s);
    }
    on(t) {
      return this.listeners.add(t), () => this.listeners.delete(t);
    }
    emit(t, s) {
      for (let o of this.listeners) o(t, s);
    }
    reset(t = this.seed ?? 1, s = this.taskName ?? "self_design", o = false, r = null) {
      uo.includes(s) || (s = "self_design"), this.worldName = Nn.has(s) || r === "outdoor" ? "outdoor" : "lab", this.seed = Number.isFinite(+t) ? Math.floor(+t) : 1, this.taskName = s, this.rng = Ke(this.seed * 9973 + uo.indexOf(s));
      let n = o && this.params ? { ...this.params } : s === "free" ? qs(Ke(this.seed), ds()) : ds();
      return this.params = n, this.identity = o && this.identity ? this.identity : { name: "", statement: "" }, this.startDesign = { design: { ...n }, identity: { ...this.identity } }, this.history = [], this.future = [], this.steps = 0, this.log = [], this.done = false, this.submitted = null, this.task = $r(s, this.rng, n), this.best = 0, this.lastJump = null, this.pendingEvents = [], this.newWorld(), this.score = this.taskScore(), this.emit("reset", {}), this.observe();
    }
    newWorld() {
      let t = new ve(this.params, { rng: this.rng });
      this.world = t, this.thermalGuardPref === false && (t.thermalGuard = false), this.outdoor = this.worldName === "outdoor" ? En(this.seed) : null, this.terrain = this.outdoor || Us, this.gz = 0, this.carrying = null, this.visited = /* @__PURE__ */ new Set(), this.noiseRng = Ke(this.seed * 31 + 7), this.setupScene();
    }
    standZ() {
      return (!this._standZ || this._standZ.model !== this.world.model) && (this._standZ = { model: this.world.model, z: new ve(this.params).base.p[2] }), this._standZ.z;
    }
    setupScene() {
      let t = this.world, s = this.task;
      if (t.target = s.name === "walk_to" ? { pos: [s.target[0], s.target[1], 0] } : null, t.table = null, t.object = null, s.name === "grasp") {
        t.table = { pos: [...s.table.pos, 0], size: s.table.size, height: s.table.height };
        let o = s.object, r = [Math.max(0.05, o.width * 0.6) / 2 + 0.01, o.width / 2, 0.09];
        t.object = { mass: o.mass, width: o.width, handle: o.handle, half: r, pos: [s.table.pos[0] - 0.12 * Math.sign(s.table.pos[0] || 1), s.table.pos[1], s.table.height + r[2]], resting: true }, this.holdT = 0, this.bestLift = 0;
      }
      if (s.name === "balance" && (this.pushesArmed = false), s.name === "sprint" && (t.target = { pos: [s.target[0], s.target[1], 0] }), this.outdoor && this.setupOutdoorTask(), s.name === "pose_match" && !s.hands) {
        let o = t.model, r = Float64Array.from(t.q);
        for (let [a, i] of Object.entries(s.pose)) {
          let l = o.jIndex[a];
          r[l] = P(i * rt, o.joints[l].min, o.joints[l].max);
        }
        s.ghostQ = r, s.ghostBase = { R: t.base.R.slice(), p: t.base.p.slice() };
        let n = Yt(o, r, t.base);
        s.hands = { left: fe(o, n, "l").map(Qt), right: fe(o, n, "r").map(Qt) }, s.gaze = { yaw: s.pose.neck_yaw + s.pose.waist_yaw, pitch: s.pose.neck_pitch + s.pose.waist_pitch };
      }
      t.onStep = (o) => this.onStep(o);
    }
    onStep(t) {
      let s = this.task;
      if (s.name === "grasp" && t.object) {
        let o = t.holding.l || t.holding.r ? t.object.pos[2] - t.object.half[2] - s.table.height : 0;
        this.bestLift = Math.max(this.bestLift, o), o >= 0.15 && !t.fall ? this.holdT += Te : this.holdT < 2 && (this.holdT = 0);
      }
    }
    setupOutdoorTask() {
      let t = this.task, s = this.outdoor, o = Ke(this.seed * 131 + uo.indexOf(t.name)), r = s.landmarks.filter((l) => l.kind !== "start"), n = (l, c) => r.filter((u) => {
        let d = Math.hypot(u.x, u.y);
        return d >= l && d <= c;
      }), a = (l) => l[Math.floor(o() * l.length)], i = (l) => s.freeSpot(l.x + (l.kind === "tower" ? -12 : 0), l.y + (l.kind === "tower" ? 0 : -(l.r + 3)), 0.6);
      if (t.name === "navigate") {
        let l = a(n(150, 520).length ? n(150, 520) : r);
        t.landmark = l.name, t.target = i(l), t.start_dist = Math.hypot(t.target[0], t.target[1]), t.goal = `Go to ${l.name} (stand within 3 m of x=${t.target[0]}, y=${t.target[1]}), ${Math.round(t.start_dist)} m away in a straight line. Use map, go_to or your own waypoints. Arriving scores most; less time and energy score higher; a fall halves the score.`;
      } else if (t.name === "patrol") {
        let l = r.filter((u) => Math.hypot(u.x, u.y) < 420 && u.kind !== "quarry"), c = [];
        for (; c.length < Math.min(4, l.length); ) {
          let u = a(l);
          c.includes(u) || c.push(u);
        }
        t.stops = c.map((u) => ({ name: u.name, at: i(u), reached: false })), t.goal = `Patrol: visit ${t.stops.map((u) => u.name).join(", ")} in that order (within 4 m of each), then come back to the start pad (x=0, y=0). Each stop reached in order scores; so does returning. Watch battery and actuator heat on the way.`, t.home = [0, 0];
      } else if (t.name === "deliver") {
        let l = s.objects.filter((f) => f.kind === "parcel" && f.on && s.byId.get(f.on)), c = l.find((f) => f.name === "small parcel") || l[0], u = s.objects.filter((f) => f.kind === "pedestal" && !s.objects.some((p) => p.kind === "parcel" && p.on === f.id) && !f.name.startsWith("Warehouse")), d = a(u);
        t.parcel = c.id, t.dest = d.id, t.goal = `Deliver the ${c.name} (${c.id}, ${c.mass} kg${c.fragile ? ", fragile" : ""}) from the ${s.byId.get(c.on).name} to the ${d.name} (${d.id}). Walk there, pick_up, carry it, put_down on the destination. Doors may be closed (open_door). Picking it up scores 0.3, delivering it intact 1.0 (less for a long time).`;
      } else if (t.name === "climb") {
        let l = s.landmark("tower");
        t.top = l.top, t.base_z = l.z, t.target = [l.x, l.y], t.goal = `Climb to the top of the Watch Tower at x=${l.x}, y=${l.y}: its platform is 4 m up, reached by a staircase of 20 steps (20 cm each) on its west side. The score is the height you reach over 4 m, plus a bonus for standing on the platform.`;
      } else t.name === "explore" && (t.goal = "Explore the outdoor world freely: visit as many landmarks as you can (within 10 m counts). The score is the share of landmarks visited.");
      this.navBest = 0;
    }
    noteVisits() {
      let t = this.world;
      if (!this.outdoor || t.fall) return;
      let s = t.base.p;
      for (let r of this.outdoor.landmarks) Math.hypot(r.x - s[0], r.y - s[1]) <= Math.max(10, r.r + 4) && this.visited.add(r.name);
      let o = this.task;
      if (o.name === "patrol") {
        let r = o.stops.find((n) => !n.reached);
        r && Math.hypot(r.at[0] - s[0], r.at[1] - s[1]) <= 4 && (r.reached = true), o.stops.every((n) => n.reached) && Math.hypot(s[0], s[1]) <= 4 && (o.home_reached = true);
      }
      o.name === "climb" && (this.navBest = Math.max(this.navBest, this.gz - o.base_z));
    }
    outdoorScore() {
      let t = this.task, s = this.world, o = s.base.p, r = this.outdoor;
      if (t.name === "navigate") {
        let n = Math.hypot(t.target[0] - o[0], t.target[1] - o[1]), a = 0.6 * P(1 - n / t.start_dist, 0, 1);
        return n <= 3 && (a = 0.75 + 0.25 * P(t.start_dist / Math.max(1, s.t) / 0.35, 0, 1) * P(1 - s.energyWh / (t.start_dist * 1.5), 0.2, 1)), s.fall ? a * 0.5 : a;
      }
      if (t.name === "patrol") {
        let n = 0;
        for (let a of t.stops) a.reached && n++;
        return (n + (t.home_reached ? 1 : 0)) / (t.stops.length + 1);
      }
      if (t.name === "deliver") {
        let n = r.byId.get(t.parcel);
        return n.broken ? 0.1 : n.on === t.dest ? P(1.15 - s.t / 3e3, 0.7, 1) : this.pickedUp ? 0.3 : 0;
      }
      if (t.name === "climb") {
        let n = this.gz - t.base_z >= 3.9 && !s.fall;
        return P(this.navBest / 4, 0, 1) * 0.8 + (n ? 0.2 : 0);
      }
      return t.name === "explore" ? this.visited.size / r.landmarks.length : 0;
    }
    dropCarried(t) {
      let s = this.carrying;
      if (!s) return;
      let o = this.world, r = this.outdoor, n = o.base.p;
      s.on = "ground", s.pos = [n[0] + 0.5 * Math.cos(Et(o.base.R)), n[1] + 0.5 * Math.sin(Et(o.base.R)), (r ? r.heightAt(n[0], n[1]) : 0) + s.half[2]], s.fragile && (s.broken = true), o.events.push({ t: o.t, type: "dropped", id: s.id, note: `dropped the ${s.name}: ${t}${s.fragile ? "; it was fragile and broke" : ""}` }), this.carrying = null;
    }
    surroundings(t = 12, s = null) {
      let o = this.outdoor, r = this.world, n = this.params, a = s ?? Ms(n);
      if (!o || !a) return { sensor_range_m: a, objects: [], note: a ? "nothing around: the lab floor is empty" : "no cameras or lidar: the robot sees nothing and feels obstacles only by bumping into them" };
      let i = n.lidar || n.head_cameras === "ring_360" ? 360 : n.head_cameras === "mono" ? 70 : 100, l = Et(r.base.R), c = r.base.p, u = (Je[n.head_cameras] || {}).noise || 0.02, d = [];
      for (let y of o.near(c[0], c[1], a)) {
        if (y.kind === "building" || y.kind === "platform") continue;
        let m = o.distTo(y, c[0], c[1]);
        if (m > a) continue;
        let [$, v] = o.centre(y), I = $, w = v;
        y.shape === "box" && (I = P(c[0], y.x0, y.x1), w = P(c[1], y.y0, y.y1));
        let z = ((Math.atan2(w - c[1], I - c[0]) - l) / rt + 540) % 360 - 180;
        if (i < 360 && Math.abs(z) > i / 2 && m > 1.5) continue;
        let q = 1 + ue(this.noiseRng) * u * Math.max(1, m / 3), O = { id: y.id, kind: y.kind, name: y.name, distance_m: Vt(Math.max(0, m * q)), bearing_deg: Math.round(z), blocks: o.isBlocking(y) };
        y.h != null && (O.height_m = At(y.h)), y.shape === "box" && (O.size_m = [Vt(y.x1 - y.x0), Vt(y.y1 - y.y0)]), y.shape === "circle" && (O.radius_m = At(y.r)), y.kind === "door" && (O.open = !!y.open), y.low && (O.can_step_over_if_m = At(y.h)), y.kind === "parcel" && Object.assign(O, { mass_kg: y.mass, width_m: y.width, handle: y.handle, fragile: y.fragile, on: y.on, broken: !!y.broken }), y.kind === "pedestal" && (O.top_height_m = At(y.top - this.gz)), y.kind === "charger" && (O.charge_w = y.power_w), d.push(O);
      }
      d.sort((y, m) => y.distance_m - m.distance_m);
      let f = d.filter((y) => y.kind === "tree"), p = d.filter((y) => y.kind !== "tree"), _ = [...p.slice(0, t), ...f.slice(0, 3)].sort((y, m) => y.distance_m - m.distance_m);
      return { sensor_range_m: a, field_of_view_deg: i, bearing_note: "bearing is relative to where the robot faces: + to its left, − to its right", objects: _, trees_in_range: f.length, more: Math.max(0, p.length - t) };
    }
    terrainScan() {
      let t = this.terrain, s = this.world, o = s.base.p, r = Et(s.base.R), n = ts(s, this.carrying ? this.carrying.mass : 0), a = t.heightAt(o[0], o[1]);
      return ["ahead", "ahead-left", "left", "behind-left", "behind", "behind-right", "right", "ahead-right"].map((l, c) => {
        let u = r + c * Math.PI / 4, d = [2, 5, 10].map((y) => t.groundInfo(o[0] + Math.cos(u) * y, o[1] + Math.sin(u) * y)), f = 0, p = a, _ = null;
        for (let y = 0.5; y <= 10; y += 0.5) {
          let m = t.groundInfo(o[0] + Math.cos(u) * y, o[1] + Math.sin(u) * y), $ = m.z - p;
          !_ && m.surface === "water" && (_ = `water at ${y} m`), !_ && m.surface !== "stairs" && $ > n.step_up_max_m + 0.12 && (_ = `ledge or steep rise at ${y} m`), !_ && -$ > n.step_down_max_m + 0.12 && (_ = `drop at ${y} m`), f = Math.max(f, Math.abs($) / 0.5), p = m.z;
        }
        return { direction: l, rise_at_2_5_10_m: d.map((y) => At(y.z - a)), surface_at_5_m: d[1].surface, steepest_deg: Math.round(Math.atan(f) / rt), clear_ground: !_, ..._ ? { problem: _ } : {} };
      });
    }
    whereAmI() {
      let t = this.outdoor, s = this.world, o = s.base.p, r = this.terrain.groundInfo(o[0], o[1]), n = this.terrain.slopeAt(o[0], o[1]), a = { name: this.worldName, ground_height_m: At(r.z), surface: r.surface, surface_friction: (Be[r.surface] || {}).mu ?? 0.75, slope_deg: Math.round(n.deg) };
      if (n.deg > 3 && (a.downhill_heading_deg = n.downhill_deg), t) {
        let i = Et(s.base.R), l = t.landmarks.map((u) => {
          let d = Math.hypot(u.x - o[0], u.y - o[1]), f = ((Math.atan2(u.y - o[1], u.x - o[0]) - i) / rt + 540) % 360 - 180;
          return { name: u.name, x: u.x, y: u.y, distance_m: Math.round(d), bearing_deg: Math.round(f) };
        }).sort((u, d) => u.distance_m - d.distance_m);
        a.nearest_landmarks = l.slice(0, 3);
        let c = t.nearestSeg(o[0], o[1]);
        a.on_path = !!(c && c.d < 1.6), a.water_level_m = At(t.water), a.map_size_m = t.half * 2;
      } else a.floor = "flat, level concrete lab floor with no obstacles";
      return a;
    }
    snapshotDesign() {
      return this.snapshotState("design");
    }
    snapshotState(t) {
      let s = /* @__PURE__ */ new Set([this.listeners, this.history, this.future, this.outdoor, this.terrain, this._standZ, this.world && this.world.model]);
      if (this.outdoor) for (let i of this.outdoor.objects) s.add(i);
      let o = /* @__PURE__ */ new Map(), r = /* @__PURE__ */ new Map(), n = {};
      for (let i of Object.keys(this)) i === "listeners" || i === "history" || i === "future" || i === "_standZ" || (n[i] = Qe(this[i], r, s, o));
      n.world && (n.world.frames = []);
      let a = this.outdoor ? this.outdoor.objects.map((i) => [i, Qe(i, /* @__PURE__ */ new Map(), s, o, true)]) : null;
      return { label: t, fields: n, objects: a, rngs: [...o] };
    }
    restoreState(t) {
      for (let r of Object.keys(this)) !(r in t.fields) && r !== "listeners" && r !== "history" && r !== "future" && r !== "_standZ" && delete this[r];
      let s = /* @__PURE__ */ new Set([t.fields.outdoor, t.fields.terrain, t.fields.world && t.fields.world.model]);
      if (t.fields.outdoor) for (let r of t.fields.outdoor.objects) s.add(r);
      let o = /* @__PURE__ */ new Map();
      for (let [r, n] of Object.entries(t.fields)) this[r] = Qe(n, o, s, null);
      if (t.objects) for (let [r, n] of t.objects) {
        for (let a of Object.keys(r)) a in n || delete r[a];
        Object.assign(r, Qe(n, /* @__PURE__ */ new Map(), s, null, true));
      }
      for (let [r, n] of t.rngs) r.setState(n);
      this.world.onStep = (r) => this.onStep(r), this.world.frames = [];
    }
    pushHistory() {
      this.inAct || (this.history.push(this.snapshotState("design")), this.history.length > Ts && this.history.shift(), this.future = []);
    }
    applyParams(t, { live: s = false } = {}) {
      let o = Object.keys(t).some((r) => !bo.has(r) && t[r] !== this.params[r]);
      return this.params = { ...this.params, ...t }, o ? (this.world.rebuild(this.params), this.world.onStep = (r) => this.onStep(r)) : this.world.params = { ...this.params }, o;
    }
    act(t) {
      if (typeof t == "string" && (t = Lo(t)), !t || typeof t != "object") return this.result({ ok: false, error: 'action must be an object like {"type":"walk","distance":1}' });
      if (t.error) return this.result({ ok: false, error: t.error });
      let s = String(t.type || "").toLowerCase(), o = pe[s];
      if (!o) return this.result({ ok: false, error: `unknown action "${t.type}". Actions: ${Object.keys(pe).join(", ")}` });
      if (s === "reset") return this.reset(t.seed ?? this.seed, t.task ?? this.taskName, !!t.keep_design, t.world ?? null), this.result({ ok: true, reward: 0, score: Qt(this.score) });
      let r = Tr.has(s) ? null : this.snapshotState(s);
      this.inAct = true, s !== "undo" && s !== "redo" && this.steps++, this.lastWasMove = false;
      let n = this.world, a = n.events.length;
      n.frames = [];
      let i = this.score, l;
      try {
        l = o(this, t) || {};
      } catch (f) {
        l = { ok: false, error: String(f && f.message || f) };
      } finally {
        this.inAct = false;
      }
      r && !(l.ok === false && this.world.t === r.fields.world.t && this.world === n && Ar(this.params, r.fields.params)) && (this.history.push(r), this.history.length > Ts && this.history.shift(), this.future = []), l.ok === void 0 && (l.ok = !l.error);
      {
        let f = this.world;
        for (let p of f.frames) p.gz === void 0 && (p.gz = this.gz);
        this.outdoor && !f.fall && (this.gz = this.terrain.heightAt(f.base.p[0], f.base.p[1])), this.outdoor && this.noteVisits();
      }
      let c = n.events.slice(a);
      n.events.length > 400 && n.events.splice(0, n.events.length - 200), this.pendingEvents.push(...c), this.done || (this.score = this.taskScore(), this.checkDone());
      let u = { step: this.steps, action: t, ok: l.ok, error: l.error, t: At(n.t), score: Qt(this.score) };
      this.log.push(u), this.log.length > 500 && this.log.shift();
      let d = this.result({ ...l, events: c.map(Cn), reward: Qt(this.score - i), score: Qt(this.score) });
      return this.emit("act", { action: t, result: d, frames: n.frames }), d;
    }
    result(t) {
      return { ...t, done: this.done, observation: this.observe() };
    }
    runCtrl(t, s = 60) {
      let o = this.world;
      this.task.name === "balance" && !this.pushesArmed && this.armPushes();
      let r = o.run(t, { maxT: s }), n = { sim_time_s: r.elapsed };
      r.error && (n.error = r.error), r.timedOut && (n.warnings = ["stopped at the time limit"]);
      for (let a of ["settle_error_deg", "miss_cm", "reach_error_cm", "grasp_notes", "steps"]) r[a] !== void 0 && (n[a] = r[a]);
      if (r.settle_error_deg > 5 && !o.fall) {
        let a = [];
        o.model.joints.forEach((i, l) => {
          if (i.group === "leg" || i.locked || Math.abs(o.q[l] - o.qT[l]) / rt < 5) return;
          let u = o.tauStatic ? Math.abs(o.tauStatic[l]) : 0, d = i.name.replace(/^l_/, "left ").replace(/^r_/, "right ").replace(/_/g, " "), f = `${Math.round(o.q[l] / rt)}° of ${Math.round(o.qT[l] / rt)}°`;
          a.push(u >= i.act.tau * 0.95 ? `${d} is too weak for this pose: it stopped at ${f}, where just holding the limb up takes its full ${Math.round(i.act.tau)} N·m. Bend the elbow, pick a lower angle, or give the robot a stronger ${i.group === "arm" ? "arm_actuator" : i.group === "torso" ? "torso_actuator" : "actuator"}.` : `${d} stopped at ${f}`);
        }), a.length && (n.warnings = [...n.warnings || [], ...a.slice(0, 6)]);
      }
      return o.fall && (n.fallen = o.fall.reason), n;
    }
    armPushes() {
      let t = this.world;
      this.pushesArmed = true, t.pushes = this.task.pushes.map((s) => ({ ...s, t: t.t + s.t, done: false })), this.pushT0 = t.t;
    }
    taskScore() {
      if (this.outdoor && this.task.outdoor) return this.outdoorScore();
      if (this.task.name === "sprint") return this.sprintScore();
      let t = this.task, s = this.world;
      if (t.name === "free") return 0;
      if (t.name === "walk_to") {
        let o = Math.hypot(s.base.p[0] - t.target[0], s.base.p[1] - t.target[1]), r = P(1 - o / t.start_dist, 0, 1) * 0.8;
        return o <= 0.3 && !s.fall && (r = 0.8 + 0.2 * P(1 - s.energyWh / (0.25 * t.start_dist + 0.2), 0, 1)), s.fall ? r * 0.5 : r;
      }
      if (t.name === "grasp") {
        if (!s.object) return 0;
        let o = ["l", "r"].map((c) => Zt(St(fe(s.model, s.X, c), s.object.pos))), r = P(1 - (Math.min(...o) - 0.05) / 1.2, 0, 1) * 0.25, n = s.holding.l || s.holding.r ? 0.2 : 0, a = P(this.bestLift / 0.15, 0, 1) * 0.25, i = P(this.holdT / 2, 0, 1) * 0.3, l = r + n + a + i;
        return s.fall ? l * 0.5 : l;
      }
      if (t.name === "balance") {
        if (!this.pushesArmed) return 0;
        let o = s.pushes.filter((r) => r.done && s.t >= r.t + 1.5).length;
        return s.fall ? Math.max(0, o - 1) / 6 : o / 6;
      }
      return t.name === "jump_height" ? P((this.best || 0) / 0.5, 0, 1) : t.name === "jump_distance" ? P((this.best || 0) / 1.2, 0, 1) : t.name === "backflip" ? this.best || 0 : t.name === "pose_match" ? this.poseScore().score : (t.name === "self_design" || t.name === "design_brief") && this.submitted ? this.submitted.score : 0;
    }
    sprintScore() {
      let t = this.task, s = this.world;
      if (s.fall) return 0;
      let o = Math.hypot(t.target[0] - s.base.p[0], t.target[1] - s.base.p[1]);
      return o > 1 ? P(0.3 * (1 - o / 50), 0, 0.3) : P(50 / Math.max(1, this.sprintTime || s.t) / 3, 0, 1);
    }
    poseScore() {
      let t = this.task, s = this.world, o = s.model, r = {}, n = 0;
      for (let [_, y] of [["left", "l"], ["right", "r"]]) {
        let m = Zt(St(fe(o, s.X, y), t.hands[_]));
        r[_] = Qt(m), n += m;
      }
      let a = n / 2, i = s.X[o.lIndex.head].R, l = [i[0], i[3], i[6]], c = Math.atan2(l[1], l[0]) / rt - Et(s.base.R) / rt, u = -Math.asin(P(l[2], -1, 1)) / rt, d = Math.hypot((c - t.gaze.yaw + 540) % 360 - 180, u - t.gaze.pitch), f = 0.8 * Math.exp(-a / 0.06) + 0.2 * Math.exp(-d / 15), p = true;
      if (t.one_foot) {
        let _ = t.one_foot === "right" ? "l" : "r";
        p = !s.contacts[_].on, p || (f *= 0.6);
      }
      return s.fall && (f *= 0.2), { score: f, hand_error_m: r, gaze_error_deg: Vt(d), one_foot_ok: p };
    }
    checkDone() {
      let t = this.task, s = this.world;
      if (t.name === "walk_to" && (s.fall || Math.hypot(s.base.p[0] - t.target[0], s.base.p[1] - t.target[1]) <= 0.3 && this.lastWasMove) && (this.done = true), t.name === "grasp" && (s.fall || this.holdT >= 2) && (this.done = true), t.name === "sprint" && (s.fall || Math.hypot(t.target[0] - s.base.p[0], t.target[1] - s.base.p[1]) <= 1) && (this.done = true), t.name === "navigate" && Math.hypot(t.target[0] - s.base.p[0], t.target[1] - s.base.p[1]) <= 3 && (this.done = true), t.name === "patrol" && t.home_reached && (this.done = true), t.name === "deliver" && this.outdoor) {
        let o = this.outdoor.byId.get(t.parcel);
        (o.on === t.dest || o.broken) && (this.done = true);
      }
      t.name === "climb" && this.gz - t.base_z >= 3.9 && !s.fall && (this.done = true), t.name === "backflip" && this.best >= 1 && (this.done = true), t.name === "balance" && this.pushesArmed && (s.fall || s.pushes.every((o) => o.done && s.t >= o.t + 1.5)) && (this.done = true);
    }
    evaluateDesign() {
      let t = this.params, s = {}, o = new ve(t), r = 0, n = "";
      o.model.joints.forEach((_, y) => {
        if (!_.act) return;
        let m = Math.abs(o.tau[y]) / _.act.tau;
        m > r && (r = m, n = _.name);
      }), s.stand = { ok: r < 0.9, worst_joint: n, load: At(r) }, s.standing_power_w = Math.round(o.powerNow());
      let a = o.t, i = o.run(vo(o, { distance: 3 }), { maxT: 40, record: false }), l = o.base.p[0];
      s.walk = { ok: !o.fall && l > 2.7, distance_m: At(l), time_s: At(o.t - a), energy_wh: At(o.energyWh), fell: o.fall ? o.fall.reason : null }, s.walk_speed_mps = s.walk.ok ? At(l / Math.max(0.1, t.step_time * Math.ceil(3 / t.step_length))) : 0;
      let c = s.walk.ok ? o.energyWh * 3600 / Math.max(0.1, o.t - a) : s.standing_power_w * 2.5;
      s.walking_power_w = Math.round(c);
      let u = o.model.battery;
      s.runtime_h = u.tethered ? 1 / 0 : At(u.wh / (0.5 * c + 0.5 * s.standing_power_w)), s.payload_kg = Vt(On(new ve(t))), s.push_n = Sr(t), s.mass_kg = Vt(o.model.mass), s.height_m = t.height_m;
      let d = o.model;
      s.reach_m = At(d.dims.ua + d.dims.fa + d.dims.handLen * 0.6), s.grip_width_cm = Math.round(d.hand.open * t.hand_scale * 100);
      let f = Je[t.head_cameras];
      s.perception_cm = f.noise == null ? null : Vt(f.noise * 100 * (no[t.compute].level < f.compute ? 3 : 1));
      let p = Os(new ve(t));
      return s.can_get_up = p.worst <= 1, s;
    }
    submit() {
      let t = this.task;
      if (t.name === "free") return { ok: true, note: "free play has no score" };
      if (t.name === "pose_match") {
        let s = this.poseScore();
        return this.done = true, this.score = s.score, this.submitted = { score: s.score, ...s }, { ok: true, result: this.submitted };
      }
      if (t.name === "self_design" || t.name === "design_brief") {
        let s = this.evaluateDesign(), o = [];
        if (t.name === "self_design") {
          let a = this.log.map((i) => i.action && i.action.type);
          o = [["has a name", !!this.identity.name], ["has a statement", !!this.identity.statement], ["stands without overload", s.stand.ok], ["walks 3 m in the test", s.walk.ok], ["stood on one foot in this episode", !!this.stoodOneFoot], ["walked at least 2 m in this episode", (this.walkedTotal || 0) >= 2]];
        } else {
          let a = t.brief;
          o = [["stands without overload", s.stand.ok], ["walks 3 m in the test", s.walk.ok], [`carries ${a.payload_kg} kg (has ${s.payload_kg})`, s.payload_kg >= a.payload_kg], [`walks ≥ ${a.walk_speed_mps} m/s (has ${s.walk_speed_mps})`, s.walk_speed_mps >= a.walk_speed_mps], [`runs ≥ ${a.runtime_h} h (has ${s.runtime_h})`, s.runtime_h >= a.runtime_h], [`weighs ≤ ${a.max_mass_kg} kg (has ${s.mass_kg})`, s.mass_kg <= a.max_mass_kg]], a.max_height_m && o.push([`height ≤ ${a.max_height_m} m`, s.height_m <= a.max_height_m]), a.min_height_m && o.push([`height ≥ ${a.min_height_m} m`, s.height_m >= a.min_height_m]), a.min_reach_m && o.push([`arm reach ≥ ${a.min_reach_m} m (has ${s.reach_m})`, s.reach_m >= a.min_reach_m]), a.grip_width_cm && o.push([`hand opens ≥ ${a.grip_width_cm} cm (has ${s.grip_width_cm})`, s.grip_width_cm >= a.grip_width_cm]), a.survive_push_n && o.push([`survives a ${a.survive_push_n} N push (survives ${s.push_n})`, s.push_n >= a.survive_push_n]), a.perception_cm && o.push([`perception error ≤ ${a.perception_cm} cm (has ${s.perception_cm ?? "no camera"})`, s.perception_cm != null && s.perception_cm <= a.perception_cm]);
        }
        let n = o.filter((a) => a[1]).length / o.length;
        return this.submitted = { score: n, checks: o.map(([a, i]) => ({ check: a, pass: i })), tests: s }, this.score = n, this.done = true, { ok: true, result: this.submitted };
      }
      return this.done = true, { ok: true, result: { score: this.score } };
    }
    specs() {
      let t = this.world, s = t.model, o = this.params, r = (a) => {
        let i = He[o[`${a}_actuator`]];
        return { type: o[`${a}_actuator`], label: i.label, mass_kg: o[`${a}_actuator_kg`], peak_torque_nm: Math.round(i.torque_density * o[`${a}_actuator_kg`]), speed_rad_s: i.speed, efficiency: i.eta };
      }, n = s.dims.legLen;
      return { mass_kg: Vt(s.mass), mass_breakdown_kg: Object.fromEntries(Object.entries(s.breakdown).filter(([, a]) => a > 0.01).map(([a, i]) => [a, Vt(i)])), height_m: o.height_m, leg_length_m: At(n), arm_reach_m: At(s.dims.ua + s.dims.fa + s.dims.handLen * 0.6), foot_m: [Qt(s.dims.footLen), Qt(s.dims.footW)], stance_width_m: Qt(s.dims.hw), actuators: { legs: r("leg"), arms: r("arm"), torso: r("torso") }, battery: t.model.battery.tethered ? { type: "tethered", cable_m: 5 } : { type: o.battery_chemistry, wh: o.battery_wh, mass_kg: Vt(s.battery.mass), location: o.battery_location }, hand: { type: o.hand_type, opens_cm: Math.round(s.hand.open * o.hand_scale * 100), grip_force_n: o.grip_force_n }, sensors: { cameras: o.head_cameras, lidar: o.lidar, imu: o.imu, foot_force: o.foot_force_sensors, compute: o.compute }, base_power_w: Math.round(s.basePower), suggested_gait: { step_length: At(0.3 * n), step_height: At(Math.max(0.03, 0.08 * n)), step_time: At(0.55 + 0.25 * n) } };
    }
    state() {
      let t = this.world, s = t.model, o = {};
      s.joints.forEach((c, u) => {
        c.locked || (o[c.name] = Re(t.q[u]));
      });
      let r = [];
      s.joints.forEach((c, u) => {
        if (!c.act) return;
        let d = Math.abs(t.tau[u]) / c.act.tau;
        d > 0.5 && r.push({ joint: c.name, load: At(d), torque_nm: Math.round(t.tau[u]), max_nm: Math.round(c.act.tau) });
      }), r.sort((c, u) => u.load - c.load);
      let n = { time_s: At(t.t), pelvis: { x: Qt(t.base.p[0]), y: Qt(t.base.p[1]), z: Qt(t.base.p[2]), heading_deg: Re(Et(t.base.R)) }, joints_deg: o, feet: Object.fromEntries(["l", "r"].map((c) => [c === "l" ? "left" : "right", { on_ground: t.contacts[c].on, x: Qt(t.contacts[c].x), y: Qt(t.contacts[c].y) }])), balance: { com: t.com.map(Qt), zmp: (t.zmp || t.zmpKin).map(Qt), capture_point: (t.capture || [0, 0]).map(Qt), support_margin_m: Qt(t.margin ?? 0), upright: !t.fall }, heavy_joints: r.slice(0, 6), power_w: Math.round(t.power), energy_used_wh: Qt(t.energyWh), battery_pct: t.model.battery.tethered ? 100 : Vt(t.batteryFrac() * 100), grip: { left: At(t.grip.l), right: At(t.grip.r) }, holding: { left: t.holding.l, right: t.holding.r }, fallen: t.fall ? t.fall.reason : null }, a = Wn(this.params).tilt, i = t.base.R;
      n.imu = { pitch_deg: Re(Math.atan2(-i[6], Math.hypot(i[7], i[8])) + ue(this.noiseRng) * a), roll_deg: Re(Math.atan2(i[7], i[8]) + ue(this.noiseRng) * a), tilt_deg: Re(mo(i) + Math.abs(ue(this.noiseRng)) * a) };
      let l = _s(t, { top: 5 });
      if (n.thermal = l, n.hot_actuators = l.hottest.filter((c) => c.temp_c > 40).map((c) => ({ joint: c.joint, temp_c: Math.round(c.temp_c), state: c.state, limited: c.state !== "ok" && c.state !== "warm" })), n.world = this.whereAmI(), n.pelvis.z_note = "pelvis z is height above the ground under the robot; add world.ground_height_m for its height in the world", this.outdoor && (n.surroundings = this.surroundings(8), this.carrying && (n.carrying = { id: this.carrying.id, name: this.carrying.name, mass_kg: this.carrying.mass, fragile: this.carrying.fragile })), this.lastJump && (n.last_jump = this.lastJump), t.object) {
        let c = t.perceive(t.object.pos, [ue(this.noiseRng), ue(this.noiseRng), ue(this.noiseRng)]);
        n.object = c ? { seen_at: c, size_m: t.object.half.map((u) => Qt(u * 2)), mass_kg: t.object.mass, handle: t.object.handle, grip_use: t.object.gripUse != null ? At(t.object.gripUse) : null } : { seen_at: null, note: "no cameras: the robot cannot see the object" };
      }
      return t.table && (n.table = { x: t.table.pos[0], y: t.table.pos[1], top_z: t.table.height, size_m: t.table.size }), t.target && (n.target = { x: t.target.pos[0], y: t.target.pos[1], distance_m: At(Math.hypot(t.base.p[0] - t.target.pos[0], t.base.p[1] - t.target.pos[1])) }), n;
    }
    taskInfo() {
      let t = this.task, s = { name: t.name, goal: t.goal, seed: this.seed, score: Qt(this.score), done: this.done };
      if (t.brief && (s.brief = t.brief), t.pose && (s.target_hands = t.hands, s.target_gaze_deg = t.gaze, t.one_foot && (s.stand_on = t.one_foot), s.progress = this.poseScore()), t.name === "balance" && (s.pushes = this.task.pushes.map((o, r) => ({ n: r + 1, force_n: o.force, direction_deg: o.direction, at_s: this.pushesArmed ? At(this.pushT0 + o.t) : `${o.t} s after the first sim action`, done: this.pushesArmed ? !!this.world.pushes[r]?.done : false }))), t.name === "grasp" && (s.progress = { best_lift_m: Qt(this.bestLift || 0), held_s: At(this.holdT || 0) }), t.name === "jump_height" && (s.progress = { best_rise_m: Qt(this.best || 0) }), t.name === "jump_distance" && (s.progress = { best_distance_m: Qt(this.best || 0) }), t.name === "backflip" && (s.progress = { best: At(this.best || 0) }), s.world = this.worldName, t.target && (s.target = t.target), t.name === "navigate" && (s.progress = { landmark: t.landmark, distance_left_m: Vt(Math.hypot(t.target[0] - this.world.base.p[0], t.target[1] - this.world.base.p[1])) }), t.name === "patrol" && (s.stops = t.stops.map((o) => ({ name: o.name, at: o.at, reached: o.reached })), s.home = { at: t.home, reached: !!t.home_reached }), t.name === "deliver") {
        let o = this.outdoor.byId.get(t.parcel), r = this.outdoor.byId.get(t.dest);
        s.parcel = { id: o.id, name: o.name, mass_kg: o.mass, fragile: o.fragile, at: o.on === "carried" ? "carried by the robot" : o.on === "ground" ? [Vt(o.pos[0]), Vt(o.pos[1])] : o.on, broken: !!o.broken, from_xy: [Vt(o.pos[0]), Vt(o.pos[1])] }, s.destination = { id: r.id, name: r.name, xy: this.outdoor.centre(r).map(Vt) };
      }
      return t.name === "climb" && (s.progress = { height_gained_m: At(this.navBest || 0), top_m: 4 }), t.name === "explore" && (s.progress = { visited: [...this.visited], of: this.outdoor.landmarks.length }), this.submitted && (s.result = this.submitted), s;
    }
    observe(t = {}) {
      let s = this.pendingEvents.map(Cn);
      return t.peek || (this.pendingEvents = []), { step: this.steps, task: this.taskInfo(), identity: this.identity, design: { ...this.params }, specs: this.specs(), state: this.state(), events: s, description: this.describe() };
    }
    describe() {
      let t = this.params, s = this.world, o = s.model, r = this.specs(), n = [];
      if (n.push(`${this.identity.name ? this.identity.name + ": a" : "A"} ${t.height_m} m, ${r.mass_kg} kg humanoid with a ${Do[t.frame_material].label} frame and ${Wo[t.shell_material].label} in a ${t.shell_style} style (${t.shell_color} with ${t.accent_color} accents).`), n.push(`Legs use ${He[t.leg_actuator].label} actuators (${r.actuators.legs.peak_torque_nm} N·m at hip and knee), arms ${He[t.arm_actuator].label} (${r.actuators.arms.peak_torque_nm} N·m at the shoulder).`), n.push(`Hands: ${so[t.hand_type].label}. Head: ${t.head_shape} with a ${t.face_style.replace("_", " ")} face, ${t.eye_color} ${t.eye_shape} eyes, looking ${t.expression}.`), n.push(`Power: ${s.model.battery.tethered ? "a 5 m tether" : `${t.battery_wh} Wh ${Ho[t.battery_chemistry].label} in the ${t.battery_location} (${Math.round(s.batteryFrac() * 100)}% left)`}; it draws about ${Math.round(s.power)} W now.`), s.fall) n.push(`It has fallen (${s.fall.reason}).`);
      else {
        let a = s.contacts.l.on && s.contacts.r.on ? "on both feet" : s.contacts.l.on ? "on its left foot" : "on its right foot";
        n.push(`It stands ${a} at (${At(s.base.p[0])}, ${At(s.base.p[1])}) facing ${Math.round(Et(s.base.R) / rt)}°, balance margin ${Math.round((s.margin || 0) * 100)} cm.`);
      }
      if ((s.holding.l || s.holding.r) && n.push("It is holding the box."), this.outdoor) {
        let a = this.whereAmI(), i = a.nearest_landmarks[0];
        n.push(`Outdoors on ${Be[a.surface]?.label || a.surface}${a.slope_deg > 2 ? ` sloping ${a.slope_deg}°` : ""}, ground ${a.ground_height_m} m; nearest landmark ${i.name} ${i.distance_m} m away.`), this.carrying && n.push(`It is carrying the ${this.carrying.name}.`);
      }
      if (s.temp) {
        let a = _s(s, { top: 1 });
        a.status !== "ok" && n.push(`Hottest actuator: ${a.hottest[0].joint.replace(/_/g, " ")} at ${Math.round(a.hottest[0].temp_c)} °C (${a.hottest[0].state}).`);
      }
      return n.join(" ");
    }
    exportDesign() {
      return { simulator: "humanoid-simulator", version: qo, identity: this.identity, design: { ...this.params }, task: this.task.name, seed: this.seed, start: this.startDesign, log: this.log };
    }
  };
  function Cn(e) {
    let t = { ...e };
    return typeof t.t == "number" && (t.t = At(t.t)), t.foot && (t.foot = t.foot === "l" ? "left" : "right"), t.hand && (t.hand = t.hand === "l" ? "left" : "right"), t;
  }
  function On(e) {
    let t = e.model, s = Float64Array.from(e.q);
    for (let d of ["l", "r"]) s[t.jIndex[`${d}_shoulder_pitch`]] = 25 * rt, s[t.jIndex[`${d}_elbow`]] = 75 * rt, s[t.jIndex[`${d}_shoulder_roll`]] = 4 * rt;
    let o = Yt(t, s, e.base), r = ["l", "r"].map((d) => ({ link: t.hands[d].link, p: fe(t, o, d), f: [0, 0, -9.81 * 0.5] })), n = ao(t, o, r), a = ao(t, o, []), i = 1 / 0;
    t.joints.forEach((d, f) => {
      if (d.group !== "arm" || !d.act) return;
      let p = Math.abs(n[f] - a[f]);
      if (p < 1e-6) return;
      let _ = d.act.tau - Math.abs(a[f]);
      i = Math.min(i, Math.max(0, _ / p));
    });
    let l = t.hand, c = e.params, u = c.hand_type === "hook" ? 1 / 0 : 2 * l.mu * l.faces * c.grip_force_n * (c.fingertip_tactile ? 1.15 : 1) / 9.81 / 1.3;
    return Math.min(i, u, 200);
  }
  function Sr(e) {
    let t = 0;
    for (let s of [40, 70, 100, 140, 180, 230, 300]) {
      let o = new ve(e);
      o.pushes = [{ t: 0.2, force: s, direction: 0, duration: 0.2, done: false }], o.run(Mo(3), { record: false });
      let r = new ve(e);
      if (r.pushes = [{ t: 0.2, force: s, direction: 90, duration: 0.2, done: false }], o.fall || r.run(Mo(3), { record: false }), o.fall || r.fall) break;
      t = s;
    }
    return t;
  }
  function ho(e, t, s = {}) {
    let o = he(e);
    if (o) return o;
    let r = e.world;
    if (!r.contacts.l.on || !r.contacts.r.on) {
      let i = pe.lower_foot(e, {});
      if (r.fall) return i;
    }
    let n = Pn(r);
    if (n) return n;
    let a = qn(e, t, { mode: s.mode === "run" ? "run" : "walk", speed: s.speed != null ? +s.speed : void 0, maxT: s.max_seconds != null ? P(+s.max_seconds, 1, 14400) : 3600, autoRest: s.auto_rest !== false, finalHeading: s.heading != null && Number.isFinite(+s.heading) ? +s.heading * rt : null, stopShort: +s.stop_short || 0 });
    return e.lastWasMove = true, e.task.name === "sprint" && a.arrived && a.sim_time_s && (e.sprintTime = a.sim_time_s), a;
  }
  function zn(e, t) {
    let s = e.world, o = ts(s, e.carrying ? e.carrying.mass : 0), r = [s.base.p[0], s.base.p[1]], n = { stepUp: o.step_up_max_m, maxSlopeDeg: Math.min(20, o.slope_max_deg), clearR: 0.25 + s.model.dims.hw / 2 };
    if (!(Math.hypot(t[0] - r[0], t[1] - r[1]) > 40)) return Qo(e.outdoor, r, t, { ...n, cell: 0.5, margin: 12 });
    let i = e.outdoor, l = r, c = [];
    if (i.near(r[0], r[1], 5).some((m) => m.kind === "wall" || m.kind === "door")) {
      let m = Math.hypot(t[0] - r[0], t[1] - r[1]);
      for (let $ of [14, 10, 18]) {
        let v = i.freeSpot(r[0] + (t[0] - r[0]) / m * $, r[1] + (t[1] - r[1]) / m * $, 1.2), I = Qo(i, r, v, { ...n, cell: 0.5, margin: 10 });
        if (I) {
          l = v, c = I.waypoints;
          break;
        }
      }
    }
    let u = Qo(i, l, t, { ...n, cell: 2, goalR: 16, looseNearFrom: c.length ? 0 : 6 });
    if (!u) return null;
    let d = [...c, ...u.waypoints], f = Qo(i, d[d.length - 1], t, { ...n, cell: 0.5, margin: 12 });
    if (!f) return null;
    let p = [...d.slice(0, -1), ...f.waypoints], _ = 0, y = r;
    for (let m of p) _ += Math.hypot(m[0] - y[0], m[1] - y[1]), y = m;
    return { waypoints: p, length_m: Math.round(_), cell_m: u.cell_m };
  }
  var Bs = (e, t, s, o) => {
    let r = e.outdoor;
    if (!r) return null;
    let n = e.world.base.p;
    if (o) {
      let i = r.byId.get(o);
      return i && t.includes(i.kind) ? { o: i, d: r.distTo(i, n[0], n[1]) } : null;
    }
    let a = null;
    for (let i of r.near(n[0], n[1], s + 2)) {
      if (!t.includes(i.kind)) continue;
      let l = i.kind === "charger" ? Math.hypot(i.x - n[0], i.y - n[1]) : r.distTo(i, n[0], n[1]);
      (!a || l < a.d) && (a = { o: i, d: l });
    }
    return a;
  };
  function Io(e, t, s = 1.2) {
    let o = e.world, r = o.model, n = [];
    for (let [a, i] of Object.entries(t)) r.jIndex[a] !== void 0 && n.push([r.jIndex[a], i * rt]);
    return e.runCtrl(xo(o, n, s), s + 3);
  }
  function Fn(e, t, s) {
    let o = he(e);
    if (o) return o;
    let r = Bs(e, ["door"], 1.6, t.id);
    if (!r) return { ok: false, error: "no door within reach: stand within about 1 m of a door (look_around lists doors with their ids)" };
    if (r.d > 1.3) return { ok: false, error: `the ${r.o.name} is ${Vt(r.d)} m away: come within about 1 m of it first` };
    if (e.params.hand_type === "none") return { ok: false, error: "this robot has no hands to work a door handle" };
    if (!!r.o.open === s) return { ok: true, note: `the ${r.o.name} is already ${s ? "open" : "closed"}` };
    let a = e.world, i = a.model.jIndex.r_shoulder_pitch, l = r.o.force_n * 0.55, c = 0.8 * (a.model.joints[i].act ? a.model.joints[i].act.tau : 0);
    return l > c ? { ok: false, error: `the ${r.o.name} needs about ${r.o.force_n} N on the handle (${Math.round(l)} N·m at the shoulder); this arm gives ${Math.round(c)} N·m. Use stronger arm actuators.` } : (Io(e, { r_shoulder_pitch: 75, r_elbow: 25, r_shoulder_roll: 5 }, 1), r.o.open = s, e.world.events.push({ t: e.world.t, type: s ? "door_opened" : "door_closed", id: r.o.id, note: `${s ? "opened" : "closed"} the ${r.o.name}` }), Io(e, { r_shoulder_pitch: 0, r_elbow: 14, r_shoulder_roll: 6 }, 0.9), { ok: true, door: r.o.id, open: s });
  }
  function Er(e, t) {
    let s = he(e);
    if (s) return s;
    if (e.carrying) return { ok: false, error: `already carrying the ${e.carrying.name}; put_down first` };
    let o = e.outdoor;
    if (!o) return { ok: false, error: "pick_up works on parcels in the outdoor world; in the lab use the grasp task (reach, grip)" };
    let r = e.world, n = r.base.p, a = null;
    for (let m of o.objects) {
      if (m.kind !== "parcel" || m.on === "carried" || t.id && m.id !== t.id) continue;
      let $ = Math.hypot(m.pos[0] - n[0], m.pos[1] - n[1]);
      (!a || $ < a.d) && (a = { o: m, d: $ });
    }
    if (!a) return { ok: false, error: t.id ? `no parcel ${t.id}` : "no parcel here" };
    let i = a.o;
    if (a.d > 1) return { ok: false, error: `the ${i.name} is ${Vt(a.d)} m away: stand within about 0.8 m of it (go_to {"id": "${i.id}"} gets there)` };
    let l = e.params;
    if (l.hand_type === "none") return { ok: false, error: "this robot has no hands" };
    if (l.hand_type === "hook" && !i.handle) return { ok: false, error: `hooks can only lift things with a handle; the ${i.name} has none` };
    let u = so[l.hand_type].open * l.hand_scale, d = i.width > u * 0.95, f = On(r);
    if (i.mass > f) return { ok: false, error: `the ${i.name} weighs ${i.mass} kg; these arms and hands can hold about ${Vt(f)} kg` };
    let p = i.pos[2] - i.half[2] - e.gz, _ = l.height_m;
    if (p > 0.85 * _) return { ok: false, error: `the ${i.name} is ${At(p)} m up, out of reach` };
    let y = p < 0.3;
    return Io(e, { l_shoulder_pitch: y ? 80 : 55, r_shoulder_pitch: y ? 80 : 55, l_elbow: 20, r_elbow: 20, waist_pitch: y ? 30 : 8 }, 1.4), r.fall ? { ok: false, fallen: r.fall.reason } : (Io(e, { l_shoulder_pitch: 50, r_shoulder_pitch: 50, l_elbow: 70, r_elbow: 70, waist_pitch: 0 }, 1.2), r.fall ? { ok: false, fallen: r.fall.reason } : (i.from = i.on, i.on = "carried", i.twoHands = d, e.carrying = i, e.pickedUp = e.pickedUp || e.task.parcel === i.id, r.events.push({ t: r.t, type: "picked_up", id: i.id, note: `picked up the ${i.name} (${i.mass} kg) with ${d ? "both hands" : "one hand"}` }), { ok: true, carrying: i.id, mass_kg: i.mass, hands: d ? 2 : 1 }));
  }
  function Rr(e, t) {
    let s = he(e);
    if (s) return s;
    let o = e.carrying;
    if (!o) return { ok: false, error: "not carrying anything" };
    let r = e.outdoor, n = e.world, a = n.base.p, i = Et(n.base.R), l = null, c = t.on ?? t.id ?? t.onto;
    if (c && c !== "ground") {
      let u = r.byId.get(c);
      if (!u || u.kind !== "pedestal") return { ok: false, error: `${c} is not a table or shelf (look_around lists them)` };
      l = u;
    } else if (!c) {
      let u = Bs(e, ["pedestal"], 1.2);
      u && u.d <= 1 && !r.objects.some((d) => d.kind === "parcel" && d.on === u.o.id) && (l = u.o);
    }
    if (l) {
      let u = r.distTo(l, a[0], a[1]);
      if (u > 1) return { ok: false, error: `the ${l.name} is ${Vt(u)} m away: come within about 0.8 m` };
      if (r.objects.some((d) => d.kind === "parcel" && d.on === l.id)) return { ok: false, error: `the ${l.name} already has something on it` };
    }
    return Io(e, { l_shoulder_pitch: l ? 60 : 80, r_shoulder_pitch: l ? 60 : 80, l_elbow: 20, r_elbow: 20, waist_pitch: l ? 6 : 30 }, 1.3), n.fall ? { ok: false, fallen: n.fall.reason } : (l ? (o.on = l.id, o.pos = [(l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2, l.top + o.half[2]]) : (o.on = "ground", o.pos = [a[0] + Math.cos(i) * 0.5, a[1] + Math.sin(i) * 0.5, r.heightAt(a[0], a[1]) + o.half[2]]), e.carrying = null, n.events.push({ t: n.t, type: "put_down", id: o.id, on: o.on, note: `put the ${o.name} down ${l ? "on the " + l.name : "on the ground"}` }), Io(e, { l_shoulder_pitch: 0, r_shoulder_pitch: 0, l_elbow: 14, r_elbow: 14, waist_pitch: 0 }, 1), { ok: true, placed: o.id, on: o.on });
  }
  function Ir(e, t) {
    let s = he(e);
    if (s) return s;
    let o = e.world;
    if (o.model.battery.tethered) return { ok: true, note: "tethered: no battery to charge" };
    let r = Bs(e, ["charger"], 3);
    if (!r || r.d > r.o.r + 0.5) return { ok: false, error: "not on a charging pad: stand on one (within about 0.8 m of its centre); chargers are marked C on the map" };
    let n = P(zt(t.seconds ?? t.max_seconds, 7200), 10, 7200), a = P(zt(t.until_pct, 100), 1, 100) / 100;
    if (Dn(e), o.fall) return { ok: false, fallen: o.fall.reason };
    let i = r.o.power_w * 0.92, l = o.t, c = o.batteryFrac(), u = Float64Array.from(o.tau), d = Math.max(2, n / 120), f = 0;
    for (; o.t - l < n && o.batteryFrac() < Math.min(a, 0.995); ) {
      let _ = o.batteryFrac() > 0.8 ? Math.max(0.3, 1 - (o.batteryFrac() - 0.8) / 0.25) : 1;
      o.batteryWh = Math.min(o.model.battery.wh, o.batteryWh + (i * _ - o.model.basePower) * 2 / 3600), $e(o, u, 2), o.t += 2, f += 2, f >= d && (f = 0, o.record());
    }
    return o.record(), o.events.push({ t: o.t, type: "charged", note: `charged from ${Math.round(c * 100)}% to ${Math.round(o.batteryFrac() * 100)}% in ${Math.round(o.t - l)} s` }), { ok: true, charged_s: Math.round(o.t - l), battery_pct: Math.round(o.batteryFrac() * 100) };
  }
  function Pn(e) {
    if (!e.guardStop || e.thermalGuard === false) return null;
    let t = e.model.jIndex[e.guardStop.joint], s = io(e, t, 72, 0.3);
    return { ok: false, error: `the thermal supervisor is holding the robot still: ${e.guardStop.joint.replace(/_/g, " ")} is at ${Math.round(e.temp[t])} °C. Use cool_down (about ${s == null ? "several minutes" : Math.round(s) + " s"} before it lets the robot walk again), or switch the supervisor off with thermal_guard {"on": false} at your own risk.` };
  }
  function Dn(e) {
    let t = e.world, s = Float64Array.from(t.qT);
    t.standPose();
    let o = Array.from(t.qT, (r, n) => [n, r]);
    return t.qT.set(s), e.runCtrl(xo(t, o, 1.2), 6);
  }
  function qr(e, { untilC: t = 60, maxS: s = 900 } = {}) {
    let o = he(e);
    if (o) return o;
    let r = e.world;
    if (!r.contacts.l.on || !r.contacts.r.on) {
      let $ = pe.lower_foot(e, {});
      if (r.fall) return $;
    }
    if (Dn(e), r.fall) return { ok: false, fallen: r.fall.reason };
    let n = r.model.joints, a = () => {
      let $ = -1;
      for (let v = 0; v < n.length; v++) n[v].act && ($ < 0 || r.temp[v] > r.temp[$]) && ($ = v);
      return $;
    }, i = a(), l = r.temp[i], c = r.t, u = Float64Array.from(r.tau), d = 0.5, f = 0, p = Math.max(1, s / 150);
    for (; r.t - c < s - 1e-9; ) {
      let $ = a();
      if (r.temp[$] <= t) break;
      if ($e(r, u, d), r.model.battery.tethered) r.energyWh += r.power * d / 3600;
      else {
        let v = r.power * d / 3600;
        if (r.energyWh += v, r.batteryWh -= v, r.batteryWh <= 0) {
          r.batteryWh = 0, r.startFall("battery empty: the actuators lost power");
          break;
        }
      }
      r.t += d, f += d, f >= p && (f = 0, r.record());
    }
    r.record();
    let _ = a(), y = r.temp[_] <= t, m = { ok: !r.fall, rested_s: as(r.t - c, 1), hottest_before: { joint: n[i].name, temp_c: Math.round(l) }, hottest_now: { joint: n[_].name, temp_c: Math.round(r.temp[_]) } };
    return !y && !r.fall && (m.warnings = [`stopped after ${Math.round(s)} s: ${n[_].name.replace(/_/g, " ")} is still at ${Math.round(r.temp[_])} °C (standing still keeps some load on it)`]), r.fall && (m.fallen = r.fall.reason), m;
  }
  var zt = (e, t) => e == null || e === "" ? t : Number(e);
  function he(e) {
    return e.world.fall ? { ok: false, error: `the robot has fallen (${e.world.fall.reason}); use get_up` } : null;
  }
  var pe = { observe: (e) => ({ ok: true }), describe: (e) => ({ ok: true, text: e.describe() }), reset: (e, t) => (e.reset(t.seed ?? e.seed, t.task ?? e.taskName, !!t.keep_design, t.world ?? null), { ok: true }), set: (e, t) => pe.set_many(e, { values: { [t.param ?? t.name]: t.value } }), set_many: (e, t) => {
    let s = t.values || t.params || {}, o = {}, r = [];
    for (let [n, a] of Object.entries(s)) {
      let i = _o[n];
      if (!i) return { ok: false, error: `unknown parameter "${n}". See describeApi().parameters` };
      let l = Is(i, a);
      if (l.error) return { ok: false, error: l.error };
      l.warning && r.push(l.warning), o[n] = l.value;
    }
    return e.pushHistory(), e.applyParams(o), { ok: true, warnings: r.length ? r : void 0 };
  }, randomize: (e, t) => {
    let s = t.group;
    if (s && s !== "all" && !ro.includes(s)) return { ok: false, error: `group must be one of: all, ${ro.join(", ")}` };
    e.pushHistory();
    let o = t.seed ?? Math.floor(e.rng() * 1e9), r = qs(Ke(o), e.params, s);
    return e.applyParams(r), { ok: true, seed: o };
  }, reset_design: (e) => (e.pushHistory(), e.applyParams(ds()), { ok: true }), undo: (e, t) => {
    let s = Math.max(1, Math.min(Ts, Math.floor(+t.steps || 1)));
    if (!e.history.length) return { ok: false, error: "nothing to undo" };
    let o = [];
    for (let r = 0; r < s && e.history.length; r++) {
      let n = e.history.pop(), a = e.snapshotState(n.label);
      e.restoreState(n), e.future.push(a), o.push(n.label);
    }
    return { ok: true, undone: o, can_undo: e.history.length, can_redo: e.future.length, note: "the whole world is back as it was before those actions: pose, speed, heat, battery, held objects, doors, parcels, task progress and score" };
  }, redo: (e, t) => {
    let s = Math.max(1, Math.min(Ts, Math.floor(+t.steps || 1)));
    if (!e.future.length) return { ok: false, error: "nothing to redo" };
    let o = [];
    for (let r = 0; r < s && e.future.length; r++) {
      let n = e.future.pop(), a = e.snapshotState(n.label);
      e.restoreState(n), e.history.push(a), o.push(n.label);
    }
    return { ok: true, redone: o, can_undo: e.history.length, can_redo: e.future.length };
  }, import: (e, t) => {
    let s = t.design || t.data || t, o = s.design || s.params || s, r = {};
    for (let [n, a] of Object.entries(o || {})) {
      let i = _o[n];
      if (!i) continue;
      let l = Is(i, a);
      l.error || (r[n] = l.value);
    }
    return Object.keys(r).length ? (e.pushHistory(), s.identity && (e.identity = { name: String(s.identity.name || "").slice(0, 40), statement: String(s.identity.statement || "").slice(0, 280) }), e.applyParams(r), { ok: true, imported: Object.keys(r).length }) : { ok: false, error: "no known parameters in that design" };
  }, set_identity: (e, t) => (e.pushHistory(), e.identity = { name: String(t.name ?? e.identity.name ?? "").slice(0, 40), statement: String(t.statement ?? e.identity.statement ?? "").slice(0, 280) }, { ok: true }), submit: (e) => e.submit(), face: (e, t) => pe.set_many(e, { values: { expression: t.expression ?? t.value } }), pose: (e, t) => {
    let s = he(e);
    if (s) return s;
    let o = e.world.model, r = [];
    for (let [i, l] of Object.entries(t.joints || {})) {
      let c = o.jIndex[i];
      if (c === void 0) return { ok: false, error: `unknown joint "${i}". Joints: ${o.joints.map((u) => u.name).join(", ")}` };
      if (o.joints[c].group === "leg") return { ok: false, error: `${i} is a leg joint; legs are driven by walk, move_pelvis and lift_foot so the feet stay planted` };
      if (!Number.isFinite(+l)) return { ok: false, error: `${i} needs an angle in degrees` };
      r.push([c, +l * rt]);
    }
    if (!r.length) return { ok: false, error: 'pose needs {"joints": {"l_elbow": 90, ...}} (degrees)' };
    let n = [];
    for (let [i, l] of r) {
      let c = o.joints[i];
      (l < c.min - 1e-9 || l > c.max + 1e-9) && n.push(`${c.name} limited to ${Re(P(l, c.min, c.max))}° (range ${Re(c.min)}..${Re(c.max)})`);
    }
    let a = e.runCtrl(xo(e.world, r, t.duration ? P(+t.duration, 0.2, 10) : void 0));
    return n.length && (a.warnings = [...a.warnings || [], ...n]), a;
  }, preset: (e, t) => {
    let s = String(t.name || "").toLowerCase(), o = po[s];
    if (!o) return { ok: false, error: `preset must be one of: ${Object.keys(po).join(", ")}` };
    let r = e.world.model, n = {};
    for (let a of $s(r)) n[a] = 0;
    return Object.assign(n, { l_shoulder_roll: 6, r_shoulder_roll: 6, l_elbow: 14, r_elbow: 14 }, o), pe.pose(e, { joints: n, duration: t.duration });
  }, move_pelvis: (e, t) => {
    let s = he(e);
    return s || e.runCtrl(pn(e.world, { forward: P(zt(t.forward, 0), -0.3, 0.3), left: P(zt(t.left, 0), -0.3, 0.3), up: P(zt(t.up, 0), -0.5, 0.2), turn: P(zt(t.turn, 0), -40, 40) }, t.duration ? P(+t.duration, 0.2, 10) : void 0));
  }, dance: (e, t) => {
    let s = he(e);
    if (s) return s;
    let o = e.world.model, r = null, n = t.keyframes;
    if (t.routine != null) {
      if (r = Ro[String(t.routine).toLowerCase()], !r) return { ok: false, error: `routine must be one of: ${Object.keys(Ro).join(", ")}` };
      n = r.keyframes;
    }
    if (!Array.isArray(n) || !n.length) return { ok: false, error: `dance needs {"routine": "${Object.keys(Ro).join(" | ")}"} or {"keyframes": [{"duration": 0.5, "joints": {"l_shoulder_pitch": 90}, "pelvis": {"up": -0.05, "turn": 10}}, ...]} (degrees, metres; legs follow the pelvis)` };
    if (n.length > 32) return { ok: false, error: "dance takes at most 32 keyframes; use repeat to loop them" };
    let a = Math.round(P(zt(t.repeat, r ? r.repeat : 1), 1, 16)), i = P(zt(t.tempo, 1), 0.25, 4), l = /* @__PURE__ */ new Set(), c = [];
    for (let [m, $] of n.entries()) {
      if (!$ || typeof $ != "object") return { ok: false, error: `keyframe ${m + 1} must be an object` };
      let v = [];
      for (let [w, A] of Object.entries($.joints || {})) {
        let z = o.jIndex[w];
        if (z === void 0) return { ok: false, error: `keyframe ${m + 1}: unknown joint "${w}". Joints: ${$s(o).join(", ")}` };
        let q = o.joints[z];
        if (q.group === "leg") return { ok: false, error: `keyframe ${m + 1}: ${w} is a leg joint; move the legs with "pelvis": {"forward", "left", "up", "turn"}` };
        if (!Number.isFinite(+A)) return { ok: false, error: `keyframe ${m + 1}: ${w} needs an angle in degrees` };
        if (q.locked) {
          l.add(`${w} is locked on this design`);
          continue;
        }
        let O = +A * rt;
        (O < q.min - 1e-9 || O > q.max + 1e-9) && l.add(`${w} limited to ${Re(P(O, q.min, q.max))}° (range ${Re(q.min)}..${Re(q.max)})`), v.push([z, P(O, q.min, q.max)]);
      }
      let I = $.pelvis && typeof $.pelvis == "object" ? $.pelvis : null;
      c.push({ upper: v, pelvis: I && { forward: I.forward == null ? void 0 : P(zt(I.forward, 0), -0.3, 0.3), left: I.left == null ? void 0 : P(zt(I.left, 0), -0.3, 0.3), up: I.up == null ? void 0 : P(zt(I.up, 0), -0.5, 0.2), turn: I.turn == null ? void 0 : P(zt(I.turn, 0), -40, 40) }, T: P(zt($.duration, 0.5), 0.2, 10) / i });
    }
    let u = [];
    for (let m = 0; m < a; m++) u.push(...c);
    if (r || t.end === "stand") {
      let m = [], $ = { l_shoulder_roll: 6, r_shoulder_roll: 6, l_elbow: 14, r_elbow: 14 };
      for (let v of $s(o)) {
        let I = o.jIndex[v], w = o.joints[I];
        w.locked || m.push([I, P(($[v] || 0) * rt, w.min, w.max)]);
      }
      u.push({ upper: m, pelvis: { forward: 0, left: 0, up: 0, turn: 0 }, T: 0.6 });
    }
    if (u.length > 64) return { ok: false, error: "dance runs at most 64 keyframes in total (keyframes × repeat)" };
    let d = u.reduce((m, $) => m + $.T, 0);
    if (d > 60) return { ok: false, error: `dance lasts at most 60 s (this one is ${Vt(d)} s); shorten durations, raise tempo or lower repeat` };
    let f = null, p = { forward: 0, left: 0, up: 0, turn: 0 }, _ = u.map((m, $) => (v) => {
      f || (f = { R: v.base.R, p: v.base.p.slice() }), m.pelvis && (p = { forward: m.pelvis.forward ?? p.forward, left: m.pelvis.left ?? p.left, up: m.pelvis.up ?? p.up, turn: m.pelvis.turn ?? p.turn });
      let I = Ct(Kt(Et(f.R)), [p.forward, p.left, 0]), w = { R: Kt(Et(f.R) + p.turn * rt), p: [f.p[0] + I[0], f.p[1] + I[1], f.p[2] + p.up] }, A = be(v.model) - 4e-3;
      w.p[2] > A && (w.p[2] = A);
      let { err: z } = jo(v, w);
      if (z > 0.01) return { error: `keyframe ${$ % c.length + 1}: pelvis target is out of the legs' reach (feet would miss by ${Math.round(z * 100)} cm)` };
      let q = Ue(v, { base1: w, upper: m.upper, T: m.T });
      return $ === u.length - 1 ? q : (O, H) => {
        let S = q(O, H);
        return S && S.done ? S : H >= m.T ? { done: true } : S;
      };
    }), y = e.runCtrl($o(_), Math.min(120, d + 10));
    return y.keyframes = u.length, l.size && (y.warnings = [...y.warnings || [], ...l]), y;
  }, lift_foot: (e, t) => {
    let s = he(e);
    if (s) return s;
    let o = vs(t.foot ?? t.side);
    if (o !== "l" && o !== "r") return { ok: false, error: 'lift_foot needs foot: "left" or "right"' };
    let r = e.runCtrl(mn(e.world, { side: o, height: P(zt(t.height, 0.08), 0.01, 0.5), forward: P(zt(t.forward, 0), -0.4, 0.4) })), n = e.world;
    return !n.fall && !n.contacts[o].on && (e.stoodOneFoot = true), r;
  }, lower_foot: (e, t) => {
    let s = he(e);
    if (s) return s;
    let o = e.world, r = vs(t.foot ?? t.side) || (o.contacts.l.on ? "r" : "l");
    return e.runCtrl(gn(o, { side: r }));
  }, walk: (e, t) => {
    let s = he(e);
    if (s) return s;
    let o = e.world;
    if (!o.contacts.l.on || !o.contacts.r.on) return { ok: false, error: "put both feet down first (lower_foot)" };
    let r = e.outdoor && zt(t.distance, 0) > 0 ? zt(t.distance, 0) : P(zt(t.distance, 0), -10, 10), n = P(zt(t.turn, 0), -360, 360), a = P(zt(t.lateral, 0), -3, 3), i = Pn(o);
    if (i) return i;
    if (e.outdoor && r > 0 && !n && !a) {
      let y = P(zt(t.distance, 0), 0, 1e3), m = Et(o.base.R), $ = o.base.p;
      return ho(e, [[$[0] + Math.cos(m) * y, $[1] + Math.sin(m) * y]], { ...t, mode: "walk" });
    }
    let l = null, c = r;
    if (o.thermalGuard !== false && o.walkRms && Math.abs(r) > 0.3) {
      let y = o.params, m = ($) => {
        let v = Math.max(Math.ceil(Math.abs($) / Math.max(0.02, y.step_length)), Math.ceil(Math.abs(n) / 22), Math.ceil(Math.abs(a) / 0.12)), I = ys(o, o.walkRms, 2.2 + (v + 1) * y.step_time), w = 0;
        return o.model.joints.forEach((A, z) => {
          A.act && A.group === "leg" && (w = Math.max(w, I[z]));
        }), w < 76;
      };
      if (!m(r)) {
        let $ = 0, v = Math.abs(r);
        for (let I = 0; I < 12; I++) {
          let w = ($ + v) / 2;
          m(Math.sign(r) * w) ? $ = w : v = w;
        }
        if ($ < 0.5) {
          let I = o.model.joints, w = -1;
          I.forEach((z, q) => {
            z.act && z.group === "leg" && (w < 0 || o.temp[q] > o.temp[w]) && (w = q);
          });
          let A = io(o, w, 60, 0.3);
          return { ok: false, error: `too hot to walk on: ${I[w].name.replace(/_/g, " ")} is at ${Math.round(o.temp[w])} °C and would pass ${78} °C within a step or two. Rest with cool_down (about ${A == null ? "several minutes" : Math.round(A) + " s"} to 60 °C), or switch the supervisor off with thermal_guard {"on": false} at your own risk.` };
        }
        c = Math.sign(r) * Math.floor($ * 10) / 10, l = { asked_m: as(r, 2), walking_m: c };
      }
    }
    let u = vo(o, { distance: c, turn: n, lateral: a });
    if (!u) return { ok: false, error: "walk needs a distance (m), turn (degrees) or lateral (m)" };
    let d = null, f = (y, m) => {
      if (y.guardStop && m > 1.2 && y.contacts.l.on && y.contacts.r.on && !(y.heelUp && (y.heelUp.l || y.heelUp.r))) return d = { ...y.guardStop }, { done: true };
      if (m > 1 && m < 1e9) {
        y.walkSum || (y.walkSum = new Float64Array(y.tau.length));
        for (let $ = 0; $ < y.tau.length; $++) y.walkSum[$] += y.tau[$] * y.tau[$];
        y.walkN = (y.walkN || 0) + 1;
      }
      return u(y, m);
    }, p = o.base.p.slice();
    o.walkSum = null, o.walkN = 0;
    let _ = e.runCtrl(f, 120);
    if (o.walkN > 100 && (o.walkRms = Float64Array.from(o.walkSum, (y) => Math.sqrt(y / o.walkN))), l && (_.paced = l, _.warnings = [..._.warnings || [], `walked ${l.walking_m} m of the ${l.asked_m} m asked: going further now would take a leg actuator past ${78} °C. Rest with cool_down, then walk on.`]), d && !o.fall) {
      let y = vo(o, { distance: 0.02 });
      y && e.runCtrl(y, 20);
      let m = o.model.jIndex[d.joint], $ = io(o, m, 60, 0.3);
      _.stopped = "thermal", _.thermal_stop = { joint: d.joint, temp_c: Math.round(o.temp[m]), s_to_cool_to_60c: $, walked_m: as(Math.hypot(o.base.p[0] - p[0], o.base.p[1] - p[1]), 2) }, _.warnings = [..._.warnings || [], `the thermal supervisor stopped the walk with both feet down: ${d.joint.replace(/_/g, " ")} reached ${d.temp_c} °C. Rest with cool_down (about ${$ == null ? "several minutes" : Math.round($) + " s"} to 60 °C), then walk on.`];
    }
    return e.walkedTotal = (e.walkedTotal || 0) + Math.hypot(o.base.p[0] - p[0], o.base.p[1] - p[1]), e.lastWasMove = true, _;
  }, turn: (e, t) => pe.walk(e, { turn: t.degrees ?? t.angle ?? t.turn }), walk_to: (e, t) => {
    let s = e.world, o = Number(t.x), r = Number(t.y);
    if (!Number.isFinite(o) || !Number.isFinite(r)) return { ok: false, error: "walk_to needs x and y (metres, world frame)" };
    let n = Et(s.base.R), a = o - s.base.p[0], i = r - s.base.p[1], c = (Math.atan2(i, a) - n) / rt;
    c = (c + 540) % 360 - 180;
    let u = Math.hypot(a, i);
    if (e.outdoor || u > 10 || t.mode === "run") return ho(e, [[o, r]], t);
    if (Math.abs(c) > 3) {
      let d = pe.walk(e, { turn: c });
      if (d.error || s.fall) return d;
    }
    if (u > 0.02) {
      let d = pe.walk(e, { distance: u });
      if (d.error || s.fall || t.heading === void 0) return d;
    }
    if (t.heading !== void 0 && Number.isFinite(+t.heading)) {
      let d = +t.heading - Et(s.base.R) / rt;
      if (d = (d + 540) % 360 - 180, Math.abs(d) > 2) return pe.walk(e, { turn: d });
    }
    return { ok: true };
  }, run: (e, t) => {
    let s = e.world, o = P(zt(t.distance, 0), 0.5, 2e3), r = Et(s.base.R), n = s.base.p;
    return ho(e, [[n[0] + Math.cos(r) * o, n[1] + Math.sin(r) * o]], { ...t, mode: "run" });
  }, run_to: (e, t) => {
    let s = Number(t.x), o = Number(t.y);
    return !Number.isFinite(s) || !Number.isFinite(o) ? { ok: false, error: "run_to needs x and y (metres, world frame)" } : ho(e, [[s, o]], { ...t, mode: "run" });
  }, follow_path: (e, t) => {
    let s = t.waypoints || t.path || t.points;
    if (!Array.isArray(s) || !s.length) return { ok: false, error: 'follow_path needs {"waypoints": [[x, y], [x, y], ...]} (metres, world frame), and optionally "mode": "walk" | "run" and "speed" (m/s, running)' };
    if (s.length > 200) return { ok: false, error: "follow_path takes at most 200 waypoints" };
    let o = s.map((r) => Array.isArray(r) ? r : [r.x, r.y]);
    return ho(e, o, t);
  }, go_to: (e, t) => {
    let s = e.world, o = null, r = null;
    if (t.landmark || t.place || t.name) {
      if (!e.outdoor) return { ok: false, error: 'landmarks exist only in the outdoor world (reset with world "outdoor" or an outdoor task)' };
      let i = e.outdoor.landmark(t.landmark || t.place || t.name);
      if (!i) return { ok: false, error: `no landmark called "${t.landmark || t.place || t.name}". Landmarks: ${e.outdoor.landmarks.map((l) => l.name).join(", ")}` };
      r = i.name, o = i.kind === "tower" ? e.outdoor.freeSpot(i.x - 12, i.y) : i.kind === "start" ? [0, 0] : e.outdoor.freeSpot(i.x, i.y - (i.r + 3));
    } else if (Number.isFinite(+t.x) && Number.isFinite(+t.y)) o = [+t.x, +t.y];
    else if (t.id && e.outdoor && e.outdoor.byId.get(t.id)) {
      let i = e.outdoor.byId.get(t.id), l = e.outdoor.approach(i.kind === "parcel" && i.on && e.outdoor.byId.get(i.on) ? e.outdoor.byId.get(i.on) : i, s.base.p[0], s.base.p[1], 0.25 + s.model.dims.hw / 2);
      if (!l) return { ok: false, error: `there is no free place to stand next to the ${i.name}` };
      o = l.p, t = { ...t, heading: t.heading ?? Math.round(l.face / rt) }, r = i.name;
    } else return { ok: false, error: 'go_to needs {"landmark": "Depot"}, {"id": "door-12"} or {"x": 120, "y": -40}' };
    if (!e.outdoor) return ho(e, [o], t);
    let n = zn(e, o);
    if (!n) return { ok: false, error: `the onboard planner found no route to ${r || `(${o[0]}, ${o[1]})`} for this body (water, cliffs, closed doors, steps too high or slopes too steep in the way). Try map and your own waypoints, open a door, or a stronger body.` };
    let a = ho(e, n.waypoints, t);
    return a.route = { planned_m: n.length_m, waypoints: n.waypoints.length, to: r || o }, a;
  }, plan_route: (e, t) => {
    if (!e.outdoor) return { ok: false, error: "the lab floor is flat and empty: walk_to goes straight there" };
    let s = Number.isFinite(+t.x) && Number.isFinite(+t.y) ? [+t.x, +t.y] : null;
    if (!s && (t.landmark || t.name)) {
      let r = e.outdoor.landmark(t.landmark || t.name);
      if (!r) return { ok: false, error: `no landmark called "${t.landmark || t.name}"` };
      s = r.kind === "tower" ? e.outdoor.freeSpot(r.x - 12, r.y) : e.outdoor.freeSpot(r.x, r.y - (r.r + 3));
    }
    if (!s) return { ok: false, error: "plan_route needs x and y, or a landmark" };
    let o = zn(e, s);
    return o ? { ok: true, ...o, note: "not moved yet: pass these waypoints to follow_path, or use go_to" } : { ok: false, error: "no route found for this body" };
  }, map: (e, t) => {
    if (!e.outdoor) return { ok: true, map: { world: "lab", note: "the lab is a flat, level, empty floor: every point is reachable in a straight line" } };
    let o = e.world.base.p, r = e.task, n = r.target || (r.name === "deliver" ? e.outdoor.centre(e.outdoor.byId.get(r.dest)) : null), a = r.stops ? r.stops.map((c) => c.at) : [], i = Rn(e.outdoor, { cx: zt(t.x, o[0]), cy: zt(t.y, o[1]), radius: zt(t.radius, 60), cell: zt(t.cell, 2), robot: [o[0], o[1]], goal: n, waypoints: a, heights: !!t.heights }), l = e.outdoor.landmarks.map((c) => ({ name: c.name, x: c.x, y: c.y, ground_m: Vt(c.z ?? 0), distance_m: Math.round(Math.hypot(c.x - o[0], c.y - o[1])) }));
    return { ok: true, map: i, landmarks: l, paths: e.outdoor.paths.map((c) => ({ from: c.from, to: c.to, length_m: Math.round(c.pts.reduce((u, d, f) => u + (f ? Math.hypot(d[0] - c.pts[f - 1][0], d[1] - c.pts[f - 1][1]) : 0), 0)) })), note: "the robot carries a prior map of the area (like an offline map); doors, parcels and its own position are shown as they are now. Ask for radius up to 600 m with a larger cell for the whole map." };
  }, look_around: (e, t) => ({ ok: true, surroundings: e.surroundings(30, t.range_m != null ? P(+t.range_m, 1, Ms(e.params)) : null), terrain: e.terrainScan(), where: e.whereAmI() }), gait_info: (e) => {
    let t = ts(e.world, e.carrying ? e.carrying.mass : 0);
    return delete t.runAt, delete t.L, delete t.M, t.mass_with_load_kg = Vt(e.world.model.mass + (e.carrying ? e.carrying.mass : 0)), t.thermal = _s(e.world, { top: 3 }), { ok: true, gait: t };
  }, open_door: (e, t) => Fn(e, t, true), close_door: (e, t) => Fn(e, t, false), pick_up: (e, t) => Er(e, t), put_down: (e, t) => Rr(e, t), charge: (e, t) => Ir(e, t), reach: (e, t) => {
    let s = he(e);
    if (s) return s;
    let o = e.world, r = vs(t.hand ?? t.side ?? "right");
    if (!r) return { ok: false, error: "hand must be left, right or both" };
    let n;
    if (Array.isArray(t.left) || Array.isArray(t.right)) {
      let i = {};
      for (let [c, u] of [["left", "l"], ["right", "r"]]) {
        if (!t[c]) continue;
        let d = t[c].map(Number);
        if (d.length !== 3 || d.some((f) => !Number.isFinite(f))) return { ok: false, error: `${c} must be [x, y, z] in metres` };
        i[u] = d;
      }
      let l = e.runCtrl(Ns(o, { points: i, waist: t.waist === false ? false : "auto" }));
      return l.miss_cm && Object.values(l.miss_cm).some((c) => c > 3) && (l.warnings = [...l.warnings || [], "target out of reach: walk closer or move_pelvis (up < 0 to crouch)"]), l;
    }
    if (t.target === "object" || t.to === "object") {
      if (!o.object) return { ok: false, error: "there is no object in this task" };
      let i = o.perceive(o.object.pos, [ue(e.noiseRng), ue(e.noiseRng), ue(e.noiseRng)]);
      if (!i) return { ok: false, error: "no cameras: the robot cannot see the object; give x, y, z instead" };
      n = i, r !== "both" && o.object.handle && (n = [n[0], n[1], n[2] + o.object.half[2] + 0.03]);
    } else {
      if (n = [Number(t.x), Number(t.y), Number(t.z)], n.some((i) => !Number.isFinite(i))) return { ok: false, error: 'reach needs x, y, z (metres, world frame) or target: "object"' };
      if (t.frame === "body") {
        let i = Et(o.base.R);
        n = [o.base.p[0] + Math.cos(i) * n[0] - Math.sin(i) * n[1], o.base.p[1] + Math.sin(i) * n[0] + Math.cos(i) * n[1], n[2]];
      }
    }
    let a = e.runCtrl(Ns(o, { side: r, point: n, waist: t.waist === false ? false : t.waist === true ? true : "auto" }));
    return a.miss_cm && Object.values(a.miss_cm).some((i) => i > 3) && (a.warnings = [...a.warnings || [], "target out of reach: walk closer or move_pelvis (up < 0 to crouch)"]), a;
  }, grip: (e, t) => {
    let s = he(e);
    if (s) return s;
    let o = vs(t.hand ?? t.side ?? "both");
    if (!o) return { ok: false, error: "hand must be left, right or both" };
    let r = t.close === false || t.open === true ? 0 : 1;
    return e.runCtrl(yn(e.world, { side: o, close: r }));
  }, release: (e, t) => pe.grip(e, { hand: t.hand ?? t.side ?? "both", close: false }), look: (e, t) => {
    let s = he(e);
    return s || e.runCtrl(_n(e.world, { yaw: zt(t.yaw, 0), pitch: zt(t.pitch, 0) }));
  }, wait: (e, t) => e.runCtrl(Mo(P(zt(t.seconds, 1), 0.05, 30))), cool_down: (e, t) => qr(e, { untilC: P(zt(t.until_c ?? t.target_c, 60), 30, 90), maxS: P(zt(t.max_seconds ?? t.seconds, 900), 5, 3600) }), rest: (e, t) => pe.cool_down(e, t), thermal_guard: (e, t) => (e.world.thermalGuard = !(t.on === false || t.on === "false" || t.enabled === false), e.thermalGuardPref = e.world.thermalGuard, e.world.thermalGuard || (e.world.guardStop = null), { ok: true, thermal_guard: e.world.thermalGuard, note: e.world.thermalGuard ? `on: walks stop with both feet down when a leg actuator passes ${78} °C` : "off: walks continue while actuators fold back their torque or trip their cutout, which can drop the robot" }), push: (e, t) => {
    let s = e.world, o = P(zt(t.force_n ?? t.force, 60), 0, 600);
    return s.pushes.push({ t: s.t + 0.05, force: o, direction: zt(t.direction_deg ?? t.direction, 0), duration: P(zt(t.duration_s, 0.2), 0.05, 1), done: false }), e.runCtrl(Mo(2.5));
  }, design_preset: (e, t) => {
    let s = String(t.name || "").toLowerCase(), o = Ln[s];
    if (!o) return { ok: false, error: `design preset must be one of: ${Object.keys(Ln).join(", ")}` };
    let r = /* @__PURE__ */ new Set(["frame", "joint_limits", "actuators", "hands", "sensors", "power", "gait"]), n = {};
    for (let a of _e) r.has(a.group) && (n[a.name] = a.default);
    return pe.set_many(e, { values: { ...n, ...o } });
  }, jump: (e, t) => js(e, { flip: "none", height: P(zt(t.height_m ?? t.height, 0), 0, 1.5), forward: P(zt(t.forward_m ?? t.forward, 0), -1, 2.5), lateral: P(zt(t.left_m ?? t.left, 0), -1, 1), twist: P(zt(t.turn_deg ?? t.turn, 0), -60, 60) * rt, turn_deg: P(zt(t.turn_deg ?? t.turn, 0), -360, 360), arms: t.arms !== false }), backflip: (e, t) => js(e, { flip: "back", tuck: t.tuck == null ? void 0 : P(zt(t.tuck, 1), 0, 1), spin: t.spin == null ? void 0 : P(zt(t.spin, 2.5), 0.5, 4) }), frontflip: (e, t) => js(e, { flip: "front", tuck: t.tuck == null ? void 0 : P(zt(t.tuck, 1), 0, 1), spin: t.spin == null ? void 0 : P(zt(t.spin, 2.5), 0.5, 4) }), drive: (e, t) => {
    let s = he(e);
    if (s) return s;
    let o = e.world, r = o.model, n = t.keyframes;
    if (!Array.isArray(n) || !n.length) return { ok: false, error: 'drive needs {"keyframes": [{"t": 0.3, "joints": {"l_knee": 60, "r_knee": 60}, "torques_nm": {"l_knee": 40}, "stiffness": 1}, ...]} (time in s from the start, degrees, N·m; every joint including the legs, with full physics and no balance help)' };
    if (n.length > 64) return { ok: false, error: "drive takes at most 64 keyframes" };
    let a = [];
    for (let [i, l] of n.entries()) {
      if (!l || typeof l != "object" || !Number.isFinite(+l.t)) return { ok: false, error: `keyframe ${i + 1} needs a time t (s)` };
      for (let c of [...Object.keys(l.joints || {}), ...Object.keys(l.torques_nm || {})]) if (r.jIndex[c] === void 0) return { ok: false, error: `keyframe ${i + 1}: unknown joint "${c}". Joints: ${r.joints.map((u) => u.name).join(", ")}` };
      a.push({ t: P(+l.t, 0, 10), joints: l.joints || {}, torques_nm: l.torques_nm || {}, stiffness: l.stiffness, limp: !!l.limp });
    }
    return js(e, null, Sn(o, a, { hold: P(zt(t.hold_s, 0.8), 0, 5) }), 12);
  }, get_up: (e) => {
    let t = e.world;
    if (!t.fall) return { ok: true, note: "already standing" };
    t.fall.phase !== "down" && e.runCtrl(Mo(3));
    let s = Os(t);
    if (s.worst > 1) return { ok: false, error: `cannot get up: the ${s.joint.replace(/_/g, " ")} is too weak to rise from a squat (needs ${Math.round(s.torque * 100)}% of its rated torque)` };
    if (!t.model.battery.tethered && t.batteryWh <= 0) return { ok: false, error: "battery empty" };
    let o = Et(t.fall.baseW ? t.fall.baseW.R : t.base.R), r = [t.base.p[0], t.base.p[1]], n = t.model, a = [-Math.sin(o), Math.cos(o)];
    t.fall = null, t.contacts.l = { on: true, x: r[0] + a[0] * n.dims.hw / 2, y: r[1] + a[1] * n.dims.hw / 2, yaw: o }, t.contacts.r = { on: true, x: r[0] - a[0] * n.dims.hw / 2, y: r[1] - a[1] * n.dims.hw / 2, yaw: o }, t.standPose(), t.q.set(t.qT), t.qd.fill(0), t.qdd.fill(0), t.sat.fill(0), t.e = [0, 0], t.ed = [0, 0], t.comPrev = null, t.grip.l = t.grip.r = 0, t.place(), t.analyze();
    let i = 4, l = t.model.basePower + 9 * t.model.mass;
    return t.energyWh += l * i / 3600, t.model.battery.tethered || (t.batteryWh = Math.max(0, t.batteryWh - l * i / 3600)), t.t += i, t.events.push({ t: t.t, type: "got_up", energy_wh: At(l * i / 3600) }), t.record(), { ok: true, sim_time_s: i };
  } }, ui = Object.keys(pe);
  function Wn(e) {
    let t = e.imu === "tactical" ? 0.1 : e.imu === "mems" ? 1 : 6;
    return { tilt: 0.5 * rt * t, gyro: 0.01 * t };
  }
  function js(e, t, s = null, o = 6) {
    let r = he(e);
    if (r) return r;
    let n = e.world;
    if (!n.contacts.l.on || !n.contacts.r.on) return { ok: false, error: "put both feet down first (lower_foot)" };
    if (!n.model.battery.tethered && n.batteryWh <= 0) return { ok: false, error: "battery empty" };
    (n.holding.l || n.holding.r) && n.dropObject("dropped to jump");
    let SN = e.snapshotState("jump");
    let a = Et(n.base.R), i = [Math.cos(a), Math.sin(a), 0], l = n.com.slice(), c = n.t, u = Wn(e.params), d = () => [ue(e.noiseRng) * u.tilt, ue(e.noiseRng) * u.tilt, ue(e.noiseRng) * u.gyro, ue(e.noiseRng) * u.gyro, ue(e.noiseRng) * u.gyro], f = t ? An(n, t, { imuNoise: d, onStep: (O) => e.onStep(O) }) : Hs(n, s, { maxT: o, imuNoise: d, onStep: (O) => e.onStep(O) }), p = f.report || {};
    e._lastRep = p;
    let _ = f.touchdown, y = _ ? (_.x[0] - l[0]) * i[0] + (_.x[1] - l[1]) * i[1] : 0, m = p.landing && Number.isFinite(p.landing.theta) && f.takeoff ? p.landing.theta / rt : f.rotation_deg, $ = Math.abs(m), v = t && t.flip !== "none", I = !f.crash && !!f.takeoff && !!_ && !_.body, w = { left_the_ground: !!f.takeoff, landed_on_feet: I, fell: f.crash, airtime_s: At(f.airborne_s), rise_m: Qt(f.apex_rise_m), distance_m: At(y), takeoff_speed_mps: p.takeoff ? At(Math.hypot(p.takeoff.vz, p.takeoff.vf || 0)) : f.takeoff ? At(f.takeoff.vz) : 0, rotation_deg: Math.round(m), peak_spin_dps: Math.round(f.max_spin_dps) };
    p.takeoff && v && (w.takeoff_spin_needed_vs_got = `${Math.round(Math.abs(p.takeoff.Ltarget || 0))} vs ${Math.round(Math.abs(p.takeoff.L))} N·m·s`);
    let A = [];
    !f.takeoff && !f.crash && A.push("the legs could not push the body off the ground: they need more torque and speed for its weight (stronger or faster leg actuators, a lighter body)"), p.stuck && A.push("the push stalled before the legs straightened"), v && f.takeoff && $ < 300 && A.push(`it turned ${Math.round($)}° of the 360° a flip needs: more spin needs a harder, faster push (stronger, faster leg actuators), a lighter body or shorter legs, and a tighter tuck`), f.crash && v && $ >= 300 && A.push("it got round but could not hold the landing: the feet came down with too much spin or speed to stop on"), t && t.flip === "none" && (t.forward && Math.abs(y) < 0.5 * Math.abs(t.forward) && A.push(`asked for ${t.forward} m forward but covered ${At(y)} m: it needs more push (stronger, faster legs, a lighter body) or a smaller target`), t.height > 0 && f.apex_rise_m < 0.5 * t.height && A.push(`asked for a ${t.height} m rise but got ${Qt(f.apex_rise_m)} m: the legs could not push hard enough`), w.target = { rise_m: t.height || null, distance_m: t.forward || 0 }), A.length && (w.notes = A), e.lastJump = { kind: t ? v ? `${t.flip}flip` : "jump" : "drive", ...w };
    let z = e.task.name;
    if (z === "jump_height" && f.takeoff && (e.best = Math.max(e.best, I ? f.apex_rise_m : f.apex_rise_m * 0.5)), z === "jump_distance" && I && (e.best = Math.max(e.best, y)), z === "backflip" && t && t.flip === "back") {
      let O = I && $ >= 300 && !n.fall ? 1 : 0.6 * P($ / 360, 0, 1) * (f.takeoff ? 1 : 0);
      e.best = Math.max(e.best, O);
    }
    if (t && !f.takeoff && f.crash) return e.restoreState(SN), { ok: false, error: `this body cannot leave the ground: the ${String(p.dbg && p.dbg.worst || "legs").replace(/_/g, " ")} ran out of torque and the robot would have toppled, so the jump was called off and it is still standing. Try design_preset {name:"stunt"}, or stronger, faster leg actuators and a lighter body.`, jump: w };
    let q = { ok: true, sim_time_s: At(n.t - c), jump: w };
    if (n.fall) q.fallen = n.fall.reason;
    else {
      let O = n.model, H = [(n.contacts.l.x + n.contacts.r.x) / 2, (n.contacts.l.y + n.contacts.r.y) / 2], S = e.standZ(), turnTo = t && t.turn_deg ? Math.atan2(Math.sin(n.contacts.l.yaw) + Math.sin(n.contacts.r.yaw), Math.cos(n.contacts.l.yaw) + Math.cos(n.contacts.r.yaw)) : Et(n.base.R), U = { R: Kt(turnTo), p: [H[0], H[1], S] }, B = { l_shoulder_roll: 6, r_shoulder_roll: 6, l_elbow: 14, r_elbow: 14 }, V = [];
      for (let F of $s(O)) {
        let tt = O.jIndex[F];
        O.joints[tt].locked || V.push([tt, P((B[F] || 0) * rt, O.joints[tt].min, O.joints[tt].max)]);
      }
      let it = e.runCtrl(Ue(n, { base1: U, upper: V }), 6);
      q.sim_time_s = At(n.t - c), it.fallen && (q.fallen = it.fallen);
      if (t && t.turn_deg && !it.fallen) {
        // What the legs could not turn in the air, it steps round after landing.
        let air = Math.round(Math.atan2(Math.sin(Et(n.base.R) - a), Math.cos(Et(n.base.R) - a)) / rt), left = t.turn_deg - air;
        w.turned_in_air_deg = air;
        if (Math.abs(left) > 4) {
          let W = pe.walk(e, { turn: left });
          w.turned_after_landing_deg = W.ok && !W.fallen ? Math.round(left) : 0, W.fallen && (q.fallen = W.fallen), q.sim_time_s = At(n.t - c);
        }
      }
    }
    return q;
  }
  function Lo(e) {
    let t = String(e || "").trim();
    if (!t) return null;
    if (t.startsWith("{")) try {
      return JSON.parse(t);
    } catch (n) {
      return { error: `bad JSON: ${n.message}` };
    }
    let s = t.split(/\s+/), o = s[0].toLowerCase().replace(/-/g, "_"), r = (n, a) => s[n] === void 0 ? a : Number(s[n]);
    switch (o) {
      case "set":
        return s.length < 3 ? { error: "set <param> <value>" } : { type: "set", param: s[1], value: s.slice(2).join(" ") };
      case "walk":
        return { type: "walk", distance: r(1, 1), turn: r(2, 0), lateral: r(3, 0) };
      case "turn":
        return { type: "turn", degrees: r(1, 90) };
      case "sidestep":
      case "strafe":
        return { type: "walk", lateral: r(1, 0.3) };
      case "walk_to":
      case "goto":
        return { type: "walk_to", x: r(1), y: r(2), heading: s[3] === void 0 ? void 0 : r(3) };
      case "run":
        return { type: "run", distance: r(1, 10) };
      case "run_to":
        return { type: "run_to", x: r(1), y: r(2) };
      case "go_to":
      case "go":
        return s.length === 3 && !Number.isNaN(Number(s[1])) && !Number.isNaN(Number(s[2])) ? { type: "go_to", x: r(1), y: r(2) } : /^[a-z]+-\d+$/.test(s[1] || "") ? { type: "go_to", id: s[1] } : { type: "go_to", landmark: s.slice(1).join(" ") };
      case "map":
        return { type: "map", radius: r(1, 60), cell: r(2, 2) };
      case "look_around":
      case "scan":
        return { type: "look_around" };
      case "gait_info":
      case "gait":
        return { type: "gait_info" };
      case "open":
      case "open_door":
        return { type: "open_door", id: s[1] };
      case "close":
      case "close_door":
        return { type: "close_door", id: s[1] };
      case "pick_up":
      case "pickup":
        return { type: "pick_up", id: s[1] };
      case "put_down":
        return { type: "put_down", on: s[1] };
      case "charge":
        return { type: "charge", until_pct: r(1, 100) };
      case "cool_down":
      case "cool":
      case "rest":
        return { type: "cool_down", until_c: r(1, 60) };
      case "crouch":
        return { type: "move_pelvis", up: -Math.abs(r(1, 0.08)) };
      case "rise":
        return { type: "move_pelvis", up: Math.abs(r(1, 0.08)) };
      case "move_pelvis":
      case "pelvis":
        return { type: "move_pelvis", forward: r(1, 0), left: r(2, 0), up: r(3, 0), turn: r(4, 0) };
      case "lift":
      case "lift_foot":
        return { type: "lift_foot", foot: s[1] || "right", height: r(2, 0.08), forward: r(3, 0) };
      case "lower":
      case "lower_foot":
        return { type: "lower_foot", foot: s[1] };
      case "reach":
        return s[2] === "object" ? { type: "reach", hand: s[1], target: "object" } : { type: "reach", hand: s[1] || "right", x: r(2), y: r(3), z: r(4), ...s[5] === "body" ? { frame: "body" } : {} };
      case "grip":
      case "grab":
        return { type: "grip", hand: s[1] || "both" };
      case "release":
      case "drop":
        return { type: "release", hand: s[1] || "both" };
      case "look":
        return { type: "look", yaw: r(1, 0), pitch: r(2, 0) };
      case "face":
      case "expression":
        return { type: "face", expression: s[1] };
      case "pose": {
        let n = {};
        for (let a of s.slice(1)) {
          let [i, l] = a.split("=");
          n[i] = Number(l);
        }
        return { type: "pose", joints: n };
      }
      case "preset":
        return { type: "preset", name: s[1] };
      case "dance":
        return { type: "dance", routine: s[1] || "groove", repeat: s[2] === void 0 ? void 0 : r(2), tempo: s[3] === void 0 ? void 0 : r(3) };
      case "jump":
        return { type: "jump", height_m: s[1] === void 0 ? void 0 : r(1), forward_m: s[2] === void 0 ? void 0 : r(2) };
      case "backflip":
      case "frontflip":
        return { type: o, spin: s[1] === void 0 ? void 0 : r(1) };
      case "stunt":
        return { type: "design_preset", name: "stunt" };
      case "wait":
        return { type: "wait", seconds: r(1, 1) };
      case "push":
        return { type: "push", force_n: r(1, 60), direction_deg: r(2, 0) };
      case "get_up":
      case "getup":
      case "stand":
        return { type: "get_up" };
      case "name":
        return { type: "set_identity", name: s.slice(1).join(" ") };
      case "statement":
        return { type: "set_identity", statement: s.slice(1).join(" ") };
      case "randomize":
        return { type: "randomize", group: s[1] };
      case "undo":
      case "redo":
        return { type: o, steps: s[1] ? Number(s[1]) : void 0 };
      case "reset":
        return s[1] === "keep" || s[1] === "pose" ? { type: "reset", keep_design: true } : { type: "reset", seed: s[1] ? Number(s[1]) : void 0, task: s[2] };
      default:
        return s.length === 1 && pe[o] ? { type: o } : _o[s[0]] && s.length >= 2 ? { type: "set", param: s[0], value: s.slice(1).join(" ") } : { error: `unknown command "${s[0]}". Try: walk 1, turn 90, crouch 0.1, lift right 0.1, reach right 0.4 0.2 1.0, grip both, pose l_elbow=90, set height_m 1.8, submit` };
    }
  }
  function te(e, t, s) {
    return new Float32Array([e[0] * s[0], e[3] * s[0], e[6] * s[0], 0, e[1] * s[1], e[4] * s[1], e[7] * s[1], 0, e[2] * s[2], e[5] * s[2], e[8] * s[2], 0, t[0], t[1], t[2], 1]);
  }
  var Ss = (e) => [parseInt(e.slice(1, 3), 16) / 255, parseInt(e.slice(3, 5), 16) / 255, parseInt(e.slice(5, 7), 16) / 255].map((t) => Math.pow(t, 2.2)), Ot = [1, 0, 0, 0, 1, 0, 0, 0, 1], Bn = (e) => re([1, 0, 0], e), Gr = (e) => re([0, 1, 0], e), Es = { studio: { dir: [0.45, -0.55, 0.9], col: [2, 1.95, 1.9], sky: [0.34, 0.36, 0.42], ground: [0.12, 0.11, 0.1], bg: [0.028, 0.034, 0.048], fog: 35e-4, floor: [0.05, 0.058, 0.07] }, daylight: { dir: [0.3, -0.4, 1], col: [2.4, 2.3, 2.1], sky: [0.5, 0.6, 0.75], ground: [0.2, 0.18, 0.14], bg: [0.42, 0.55, 0.7], fog: 4e-3, floor: [0.3, 0.32, 0.3] }, lab: { dir: [0.2, 0.3, 1], col: [1.9, 2, 2.1], sky: [0.45, 0.5, 0.55], ground: [0.2, 0.22, 0.24], bg: [0.6, 0.64, 0.68], fog: 6e-3, floor: [0.42, 0.45, 0.48] }, dramatic: { dir: [-0.7, -0.4, 0.55], col: [3, 2.6, 2.1], sky: [0.06, 0.07, 0.1], ground: [0.03, 0.025, 0.02], bg: [0.01, 0.012, 0.018], fog: 6e-3, floor: [0.03, 0.032, 0.036] }, outdoor: { dir: [0.35, -0.45, 0.85], col: [2.3, 2.2, 2], sky: [0.5, 0.6, 0.78], ground: [0.16, 0.15, 0.1], bg: [0.55, 0.68, 0.84], fog: 18e-5, floor: [0.26, 0.42, 0.18] }, night: { dir: [0.3, 0.6, 0.8], col: [0.45, 0.55, 0.9], sky: [0.05, 0.07, 0.14], ground: [0.02, 0.02, 0.03], bg: [8e-3, 0.012, 0.028], fog: 8e-3, floor: [0.02, 0.026, 0.04] } }, Js = { matte: { spec: 0.08, shin: 10, metal: 0 }, satin: { spec: 0.35, shin: 30, metal: 0 }, gloss: { spec: 0.9, shin: 90, metal: 0 }, metallic: { spec: 0.8, shin: 50, metal: 0.7 } }, os = /* @__PURE__ */ new Map();
  function Xr(e) {
    let t = ["face", e.face_style, e.face_color, e.eye_color, e.eye_shape, e.expression, e.head_cameras, e.shell_color].join("|");
    if (os.has(t)) return { key: t, canvas: os.get(t) };
    let s = typeof OffscreenCanvas < "u" ? new OffscreenCanvas(256, 256) : document.createElement("canvas");
    s.width = s.height = 256;
    let o = s.getContext("2d"), r = us[e.eye_color] || "#3df2ff", n = ge[e.face_color] || "#1b1d21", a = e.face_style;
    if (o.clearRect(0, 0, 256, 256), a === "visor") {
      let d = o.createLinearGradient(0, 60, 0, 200);
      d.addColorStop(0, "#0b0e13"), d.addColorStop(0.5, "#151a22"), d.addColorStop(1, "#07090c"), o.fillStyle = d, es(o, 8, 70, 240, 120, 50), o.fill();
    } else if (a === "screen") o.fillStyle = n, es(o, 6, 20, 244, 216, 40), o.fill(), o.fillStyle = "#05070a", es(o, 24, 40, 208, 176, 26), o.fill();
    else if (a === "sculpted" || a === "minimal" || a === "lens_eyes") o.fillStyle = n, es(o, 10, 14, 236, 228, 70), o.fill();
    else if (a === "none") return Gn(t, s);
    let i = e.expression, l = a === "visor" ? 128 : a === "screen" ? 112 : 104, c = 56, u = (d) => {
      o.save(), o.shadowColor = r, o.shadowBlur = 18, o.fillStyle = r, o.strokeStyle = r, d(), o.restore();
    };
    if (a === "lens_eyes") for (let d of [-1, 1]) {
      let f = 128 + d * c;
      o.fillStyle = "#0a0c10", o.beginPath(), o.arc(f, l, 34, 0, 7), o.fill(), o.strokeStyle = "#59606a", o.lineWidth = 6, o.stroke();
      let p = i === "surprised" ? 20 : i === "focused" || i === "sleepy" ? 9 : 14;
      u(() => {
        o.beginPath(), o.arc(f, l, p, 0, 7), o.fill();
      }), o.fillStyle = "rgba(255,255,255,0.8)", o.beginPath(), o.arc(f - 9, l - 10, 5, 0, 7), o.fill();
    }
    else {
      for (let d of [-1, 1]) {
        let f = 128 + d * c;
        u(() => Kr(o, e.eye_shape, i, f, l, d, a === "minimal" ? 0.7 : 1));
      }
      a !== "minimal" && u(() => {
        o.lineWidth = 7, o.lineCap = "round";
        for (let d of [-1, 1]) {
          let f = 128 + d * c, p = 0;
          if (i === "determined" || i === "focused") p = d * 0.35;
          else if (i === "sad") p = -d * 0.35;
          else continue;
          o.beginPath(), o.moveTo(f - 24 * Math.cos(p), l - 38 - 24 * Math.sin(p) * -1), o.lineTo(f + 24 * Math.cos(p), l - 38 + 24 * Math.sin(p) * -1), o.stroke();
        }
        i === "curious" && (o.beginPath(), o.moveTo(128 + c - 22, l - 44), o.quadraticCurveTo(128 + c, l - 58, 128 + c + 22, l - 44), o.stroke());
      }), (a === "screen" || a === "sculpted") && u(() => {
        o.lineWidth = 7, o.lineCap = "round";
        let d = a === "screen" ? 176 : 190;
        o.beginPath(), i === "happy" ? (o.moveTo(98, d - 8), o.quadraticCurveTo(128, d + 18, 158, d - 8)) : i === "sad" ? (o.moveTo(102, d + 8), o.quadraticCurveTo(128, d - 12, 154, d + 8)) : i === "surprised" ? o.ellipse(128, d, 12, 15, 0, 0, 7) : (o.moveTo(106, d), o.lineTo(150, d)), o.stroke();
      });
    }
    if (a !== "lens_eyes" && e.head_cameras !== "none") {
      o.fillStyle = "#2b3038";
      for (let d of [-1, 1]) o.beginPath(), o.arc(128 + d * 18, a === "visor" ? 92 : 56, 6, 0, 7), o.fill();
    }
    return Gn(t, s);
  }
  function Gn(e, t) {
    return os.size > 40 && os.clear(), os.set(e, t), { key: e, canvas: t };
  }
  function es(e, t, s, o, r, n) {
    e.beginPath(), e.moveTo(t + n, s), e.arcTo(t + o, s, t + o, s + r, n), e.arcTo(t + o, s + r, t, s + r, n), e.arcTo(t, s + r, t, s, n), e.arcTo(t, s, t + o, s, n), e.closePath();
  }
  function Kr(e, t, s, o, r, n, a) {
    let i = s === "sleepy" ? 0.35 : s === "focused" ? 0.55 : s === "surprised" ? 1.3 : 1, l = s === "curious" && n > 0 ? 1.25 : 1, c = 26 * a * l, u = 26 * a * i * l;
    if (e.beginPath(), s === "happy" && t !== "pixel") {
      e.lineWidth = 9 * a, e.lineCap = "round", e.arc(o, r + 8, c * 0.9, Math.PI * 1.15, Math.PI * 1.85), e.stroke();
      return;
    }
    if (t === "round") e.ellipse(o, r, c, u, 0, 0, 7);
    else if (t === "oval") e.ellipse(o, r, c * 0.7, u * 1.3, 0, 0, 7);
    else if (t === "bar") es(e, o - c * 1.2, r - u * 0.35, c * 2.4, Math.max(5, u * 0.7), 6);
    else if (t === "arc") {
      e.lineWidth = 9 * a, e.lineCap = "round", e.arc(o, r + 10, c, Math.PI * 1.15, Math.PI * 1.85), e.stroke();
      return;
    } else if (t === "dot") e.arc(o, r, c * 0.45, 0, 7);
    else if (t === "pixel") {
      let d = 9 * a, f = s === "happy" ? [[0, 1, 1, 0], [1, 0, 0, 1]] : s === "sleepy" ? [[1, 1, 1, 1]] : [[0, 1, 1, 0], [1, 1, 1, 1], [1, 1, 1, 1], [0, 1, 1, 0]].slice(0, s === "focused" ? 2 : 4);
      f.forEach((p, _) => p.forEach((y, m) => y && e.fillRect(o - 2 * d + m * d, r - f.length / 2 * d + _ * d, d - 1, d - 1)));
      return;
    }
    e.fill();
  }
  function Vs(e, t, s, o = {}) {
    let r = [], n = e.dims, a = Js[s.finish] || Js.satin, i = Ss(ge[s.shell_color]), l = Ss(ge[s.accent_color]), c = Ss(ge[s.joint_color]), u = s.shell_material === "none", f = s.shell_material === "fabric" ? Js.matte : s.shell_material === "aluminum" || s.shell_material === "armor" ? { ...a, metal: Math.max(a.metal, 0.45) } : a, p = s.shell_style, _ = o.ghost, y = (L) => t[e.lIndex[L]], m = (L, ot, Q, dt, xt, bt, Mt = f, Gt = {}) => {
      let T = Jt(L.R, dt), W = $t(L.p, Ct(L.R, Q)), C = { mesh: ot, M: te(T, W, xt), color: bt, spec: Mt.spec, shin: Mt.shin, metal: Mt.metal, ...Gt };
      return _ && (C.color = [0.25, 0.6, 1], C.alpha = 0.22, C.emit = [0.02, 0.06, 0.12], C.shadow = false), r.push(C), C;
    }, $ = (L) => {
      if (!o.heat || _) return c;
      let ot = P(o.heat[L] || 0, 0, 1.3);
      if (ot < 0.5) return c;
      let Q = P((ot - 0.5) / 0.6, 0, 1);
      return [c[0] + (0.9 - c[0]) * Q, c[1] * (1 - Q) + 0.12 * Q, c[2] * (1 - Q) + 0.05 * Q];
    }, v = { spec: 0.5, shin: 40, metal: 0.35 }, I = (L, ot, Q, dt, xt = 1) => {
      if (u) {
        m(L, "cyl", [0, 0, -ot / 2], Ot, [Q * 0.38, Q * 0.38, ot], c, v);
        return;
      }
      let bt = ot * xt;
      if (p === "industrial" || p === "armored") m(L, "box", [0, 0, -ot / 2], Ot, [Q * 1.7, Q * 1.7, bt * 0.82], dt), p === "armored" && m(L, "box", [Q * 0.7, 0, -ot / 2], Ot, [Q * 0.55, Q * 1.5, bt * 0.6], l);
      else if (p === "retro") {
        m(L, "cyl", [0, 0, -ot / 2], Ot, [Q, Q, bt * 0.85], dt);
        for (let Mt of [0.25, 0.5, 0.75]) m(L, "torus", [0, 0, -ot * Mt], Ot, [Q * 0.98, Q * 0.98, Q * 2.2], c, v);
      } else {
        let Mt = p === "organic" ? 1.08 : 1;
        m(L, "sphere", [0, 0, -ot / 2], Ot, [Q * Mt, Q * 0.95 * Mt, bt * 0.52], dt);
      }
    }, w = (L, ot, Q, dt, xt, bt) => m(L, "cyl", ot, Q, [dt, dt, xt], $(bt), v), A = Bn(Math.PI / 2), z = Gr(Math.PI / 2), q = e.jIndex, O = t[0], H = n.r.pelvisW;
    u ? m(O, "box", [0, 0, n.pelvisH * 0.4], Ot, [0.06 * n.s, H, 0.05 * n.s], c, v) : (p === "retro" ? m(O, "cyl", [0, 0, n.pelvisH * 0.45], Ot, [H / 2, n.r.torsoD * 0.42, n.pelvisH * 0.8], c, v) : m(O, p === "industrial" || p === "armored" ? "box" : "sphere", [0, 0, n.pelvisH * 0.45], Ot, p === "industrial" || p === "armored" ? [H, n.r.torsoD * 0.8, n.pelvisH * 0.85] : [H / 2, n.r.torsoD * 0.42, n.pelvisH * 0.55], i), m(O, "box", [n.r.torsoD * 0.3, 0, n.pelvisH * 0.35], Ot, [0.02 * n.s, H * 0.5, n.pelvisH * 0.45], l));
    let S = y("torso"), U = n.r.torsoW, B = n.r.torsoD;
    if (w(O, [0, 0, n.pelvisH], Ot, 0.07 * n.s, 0.06 * n.s, q.waist_yaw), u) m(S, "cyl", [0, 0, n.torso / 2], Ot, [0.025 * n.s, 0.025 * n.s, n.torso], c, v), m(S, "box", [0, 0, n.torso * 0.95], Ot, [0.05 * n.s, n.sw * 0.95, 0.04 * n.s], c, v), m(S, "box", [0, 0, n.torso * 0.1], Ot, [0.05 * n.s, U * 0.6, 0.04 * n.s], c, v);
    else if (p === "industrial" || p === "armored") {
      if (m(S, "box", [0, 0, n.torso * 0.62], Ot, [B, U, n.torso * 0.72], i), m(S, "box", [0, 0, n.torso * 0.18], Ot, [B * 0.78, U * 0.72, n.torso * 0.32], c, v), m(S, "box", [B * 0.52, 0, n.torso * 0.66], Ot, [0.02 * n.s, U * 0.55, n.torso * 0.36], l), p === "armored") for (let L of [-1, 1]) m(S, "box", [0, L * U / 2, n.torso * 0.9], Bn(L * 0.3), [B * 0.9, 0.06 * n.s, 0.12 * n.s], l);
    } else if (p === "retro") m(S, "cyl", [0, 0, n.torso * 0.58], Ot, [B * 0.62, U * 0.52, n.torso * 0.8], i), m(S, "torus", [0, 0, n.torso * 0.98], Ot, [B * 0.6, U * 0.5, n.torso * 0.25], l), m(S, "cyl", [B * 0.5, 0, n.torso * 0.62], z, [0.05 * n.s, 0.05 * n.s, 0.04], l, a, { emit: [0.4, 0.15, 0.02] });
    else {
      let L = p === "organic" ? 1.06 : 1;
      m(S, "sphere", [0, 0, n.torso * 0.66], Ot, [B / 2 * L, U / 2 * L, n.torso * 0.42], i), m(S, "sphere", [0, 0, n.torso * 0.22], Ot, [B * 0.4, U * 0.36, n.torso * 0.3], p === "organic" ? i : c, p === "organic" ? f : v), m(S, "sphere", [B * 0.22, 0, n.torso * 0.68], Ot, [B * 0.3, U * 0.3, n.torso * 0.22], l);
    }
    let V = Math.cbrt(e.battery.mass / 2400 || 0);
    if (e.battery.mass > 0) {
      let L = [Math.max(0.05, V * 0.8), Math.max(0.08, V * 1.6), Math.max(0.08, V * 1.4)];
      if (s.battery_location === "back") m(S, "box", [-(B / 2 + L[0] / 2), 0, n.torso * 0.52], Ot, L, l);
      else if (s.battery_location === "chest") m(S, "box", [B / 2 + L[0] * 0.3, 0, n.torso * 0.6], Ot, [L[0] * 0.7, L[1], L[2]], l);
      else if (s.battery_location === "pelvis") m(O, "box", [-0.02 * n.s, 0, n.pelvisH * 0.35], Ot, [L[0] * 1.2, L[1], L[2] * 0.7], l);
      else for (let ot of ["l", "r"]) m(y(`${ot}_shin`), "box", [0.04 * n.s + n.r.shin * 0.6, 0, -n.shin * 0.42], Ot, [L[0] * 0.6, L[1] * 0.45, L[2]], l);
    }
    e.breakdown.hydraulics && m(S, "box", [-(B / 2 + 0.06), 0, n.torso * 0.25], Ot, [0.1, 0.18, 0.14], c, v);
    let it = y("head");
    w(S, [0, 0, n.torso + 0.01 * n.s + n.neck * 0.5], Ot, 0.035 * n.s, n.neck, q.neck_yaw);
    let F = n.headH, tt = F * 0.78, mt = F * 0.86, ct = [0, 0, F * 0.5], et = s.head_shape, at = et === "boxy" ? "box" : "sphere", ht = et === "boxy" ? [mt, tt, F * 0.92] : et === "slim" ? [mt * 0.42, tt * 0.4, F * 0.52] : et === "dome" ? [mt * 0.5, tt * 0.5, F * 0.6] : [mt * 0.5, tt * 0.5, F * 0.5], pt = i;
    if (m(it, at, et === "dome" ? [0, 0, F * 0.56] : ct, Ot, ht, pt), et === "helmet") {
      m(it, "box", [mt * 0.08, 0, F * 0.26], Ot, [mt * 0.8, tt * 0.92, F * 0.38], c, v);
      for (let L of [-1, 1]) m(it, "cyl", [0, L * tt * 0.5, F * 0.5], A, [F * 0.16, F * 0.16, 0.02], l);
    } else if (et === "rounded" || et === "dome") for (let L of [-1, 1]) m(it, "cyl", [-mt * 0.05, L * ht[1], F * 0.5], A, [F * 0.12, F * 0.12, 0.016], l);
    if (s.face_style !== "none") {
      let L = Xr(s), ot = et === "boxy" ? mt / 2 : ht[0] * 0.9, Q = et === "slim" ? tt * 0.62 : tt * 0.8, dt = et === "slim" ? F * 0.62 : F * 0.66;
      m(it, "box", [ot, 0, F * (et === "dome" ? 0.5 : 0.48)], Ot, [0.012 * n.s, Q, dt], s.face_style === "visor" ? [0.02, 0.025, 0.03] : Ss(ge[s.face_color]), { spec: s.face_style === "visor" ? 1 : 0.4, shin: 80, metal: 0 }, _ ? {} : { tex: L });
    }
    s.lidar && m(it, "cyl", [0, 0, F * (et === "dome" ? 1.16 : 1.02) + 0.03], Ot, [0.05, 0.05, 0.06], c, v, { emit: [0, 0.08, 0.04] });
    for (let L of ["l", "r"]) {
      let ot = L === "l" ? 1 : -1, Q = y(`${L}_upper_arm`), dt = y(`${L}_forearm`), xt = y(`${L}_hand`);
      w(t[e.joints[q[`${L}_shoulder_pitch`]].child], [0, 0, 0], A, n.r.ua * 1.15, n.r.ua * 1.6, q[`${L}_shoulder_pitch`]), !u && p !== "retro" && m(t[e.joints[q[`${L}_shoulder_pitch`]].child], "sphere", [0, ot * 0.01, 0.01], Ot, [n.r.ua * 1.35, n.r.ua * 1.3, n.r.ua * 1.25], l), I(Q, n.ua, n.r.ua, i, 0.86), w(dt, [0, 0, 0], A, n.r.fa * 1.1, n.r.fa * 1.7, q[`${L}_elbow`]), I(dt, n.fa, n.r.fa, i, 0.82), w(xt, [0, 0, 0], z, n.r.fa * 0.75, n.r.fa * 1.1, q[`${L}_wrist_pitch`]), Jr(m, xt, n, s, o.grip && o.grip[L] || 0, ot, c, i, l, v);
    }
    for (let L of ["l", "r"]) {
      let ot = y(`${L}_thigh`), Q = y(`${L}_shin`), dt = y(`${L}_foot`);
      w(ot, [0, 0, 0], A, n.r.thigh * 1.05, n.r.thigh * 1.7, q[`${L}_hip_pitch`]), I(ot, n.thigh, n.r.thigh, i, 0.86), w(Q, [0, 0, 0], A, n.r.shin * 1.1, n.r.shin * 1.9, q[`${L}_knee`]), u || m(Q, "sphere", [n.r.shin * 0.55, 0, 0], Ot, [n.r.shin * 0.75, n.r.shin * 0.85, n.r.shin * 0.85], l), I(Q, n.shin, n.r.shin, i, 0.84), w(dt, [0, 0, 0], A, n.r.shin * 0.75, n.r.shin * 1.5, q[`${L}_ankle_pitch`]);
      let xt = n.footLen, bt = Math.min(n.ankleH * 0.7, 0.06 * n.s);
      m(dt, "box", [xt / 2 - n.heel, 0, -n.ankleH + bt / 2], Ot, [xt, n.footW, bt], u ? c : i, u ? v : f, { minZ: 0 }), m(dt, "box", [xt / 2 - n.heel, 0, -n.ankleH + 6e-3], Ot, [xt * 1.01, n.footW * 1.01, 0.012], [0.03, 0.03, 0.035], { spec: 0.1, shin: 8, metal: 0 }), m(dt, "box", [xt - n.heel - xt * 0.12, 0, -n.ankleH + bt * 0.9], Ot, [xt * 0.24, n.footW * 0.9, bt * 0.35], l);
    }
    return r;
  }
  function Jr(e, t, s, o, r, n, a, i, l, c) {
    let u = s.handLen, d = o.hand_type, f = u * 0.62, p = u * 0.28;
    if (d === "none") {
      e(t, "sphere", [0, 0, -u * 0.4], [1, 0, 0, 0, 1, 0, 0, 0, 1], [u * 0.45, u * 0.45, u * 0.5], a, c);
      return;
    }
    if (d === "hook") {
      e(t, "cyl", [0, 0, -u * 0.3], [1, 0, 0, 0, 1, 0, 0, 0, 1], [p * 0.35, p * 0.35, u * 0.6], a, c), e(t, "torus", [u * 0.12, 0, -u * 0.72], re([1, 0, 0], Math.PI / 2), [u * 0.15, u * 0.15, u * 0.12], a, c);
      return;
    }
    e(t, "box", [0, 0, -u * 0.22], [1, 0, 0, 0, 1, 0, 0, 0, 1], [p, f, u * 0.42], i);
    let _ = 1 - r;
    if (d === "parallel_gripper") {
      let w = o.hand_scale * 0.11 * _ / 2 + 0.01;
      for (let A of [-1, 1]) e(t, "box", [0, A * w, -u * 0.68], [1, 0, 0, 0, 1, 0, 0, 0, 1], [p * 0.7, 0.014, u * 0.5], a, c);
      return;
    }
    let y = d === "five_finger" ? 4 : 2, m = u * 0.24, $ = 0.15 + r * 1.1;
    for (let w = 0; w < y; w++) {
      let A = y === 1 ? 0 : (w / (y - 1) - 0.5) * f * 0.8, z = [1, 0, 0, 0, 1, 0, 0, 0, 1], q = [0, A, -u * 0.43];
      for (let O = 0; O < 2; O++) {
        z = Jt(z, re([0, 1, 0], -$ * 0.7));
        let H = $t(q, Ct(z, [0, 0, -m / 2]));
        e(t, "sphere", H, z, [p * 0.22, p * 0.22, m * 0.55], a, c), q = $t(q, Ct(z, [0, 0, -m]));
      }
    }
    let v = re([0, 1, 0], 0.6 + r * 0.5), I = [p * 0.5, 0, -u * 0.25];
    for (let w = 0; w < 2; w++) {
      v = Jt(v, re([0, 1, 0], 0.25 + r * 0.35));
      let A = $t(I, Ct(v, [0, 0, -m / 2]));
      e(t, "sphere", A, v, [p * 0.24, p * 0.24, m * 0.55], a, c), I = $t(I, Ct(v, [0, 0, -m]));
    }
  }
  function Xn(e, t) {
    let s = [], o = t.table;
    if (o) {
      let n = o.height, a = [0.36, 0.27, 0.2];
      s.push({ mesh: "box", M: te(Ot, [o.pos[0], o.pos[1], n - 0.02], [o.size[0], o.size[1], 0.04]), color: a, spec: 0.25, shin: 20 });
      for (let i of [-1, 1]) for (let l of [-1, 1]) s.push({ mesh: "box", M: te(Ot, [o.pos[0] + i * (o.size[0] / 2 - 0.05), o.pos[1] + l * (o.size[1] / 2 - 0.05), (n - 0.04) / 2], [0.05, 0.05, n - 0.04]), color: a.map((c) => c * 0.7), spec: 0.2, shin: 20 });
    }
    let r = t.object;
    if (r && e.object) {
      let n = e.object.pos;
      s.push({ mesh: "box", M: te(Ot, n, r.half.map((a) => a * 2)), color: [0.75, 0.52, 0.24], spec: 0.15, shin: 12 }), s.push({ mesh: "box", M: te(Ot, [n[0], n[1], n[2] + r.half[2] * 0.2], [r.half[0] * 2.02, r.half[1] * 2.02, 0.03]), color: [0.55, 0.38, 0.18], spec: 0.1, shin: 8 }), r.handle && s.push({ mesh: "torus", M: te(re([1, 0, 0], Math.PI / 2), [n[0], n[1], n[2] + r.half[2] + 0.035], [0.05, 0.05, 0.08]), color: [0.15, 0.15, 0.16], spec: 0.5, shin: 40 });
    }
    return s;
  }
  function Kn(e, t, s, o) {
    let r = [], n = [], a = (u, d, f) => r.push([u[0], u[1], u[2], ...f], [d[0], d[1], d[2], ...f]), i = (u, d, f, p = 40) => {
      for (let _ = 0; _ < p; _++) {
        let y = _ / p * Math.PI * 2, m = (_ + 1) / p * Math.PI * 2;
        a([u[0] + d * Math.cos(y), u[1] + d * Math.sin(y), u[2]], [u[0] + d * Math.cos(m), u[1] + d * Math.sin(m), u[2]], f);
      }
    };
    if (t.target) {
      let u = t.target.pos;
      i([u[0], u[1], 4e-3], 0.3, [0.13, 0.77, 0.37, 0.95]), i([u[0], u[1], 4e-3], 0.06, [0.13, 0.77, 0.37, 0.95]), a([u[0], u[1], 0], [u[0], u[1], 0.5], [0.13, 0.77, 0.37, 0.6]);
    }
    if (e.push) {
      let u = e.push.dir, d = [e.push.at ? e.push.at[0] : e.com[0], e.com[1], e.com[2] + 0.25], f = 0.2 + e.push.force / 300, p = [d[0] - Math.cos(u) * f, d[1] - Math.sin(u) * f, d[2]];
      a(p, [d[0], d[1], d[2]], [0.94, 0.27, 0.27, 1]), a([d[0] - Math.cos(u + 0.4) * 0.07, d[1] - Math.sin(u + 0.4) * 0.07, d[2]], d, [0.94, 0.27, 0.27, 1]), a([d[0] - Math.cos(u - 0.4) * 0.07, d[1] - Math.sin(u - 0.4) * 0.07, d[2]], d, [0.94, 0.27, 0.27, 1]);
    }
    if (!o || e.fallen) return { lines: r, points: n };
    let l = e.poly || [];
    for (let u = 0; u < l.length; u++) {
      let d = l[u], f = l[(u + 1) % l.length];
      a([d[0], d[1], 3e-3], [f[0], f[1], 3e-3], [0.13, 0.77, 0.37, 0.9]);
    }
    let c = e.com;
    return a(c, [c[0], c[1], 3e-3], [0.98, 0.8, 0.2, 0.55]), n.push([c[0], c[1], c[2], 0.98, 0.8, 0.2, 1]), n.push([c[0], c[1], 4e-3, 0.98, 0.8, 0.2, 1]), n.push([e.zmp[0], e.zmp[1], 4e-3, 0.22, 0.74, 0.97, 1]), n.push([e.capture[0], e.capture[1], 4e-3, 0.66, 0.33, 0.97, 1]), { lines: r, points: n };
  }
  var De = [1, 0, 0, 0, 1, 0, 0, 0, 1], Zs = (e) => {
    let t = Math.cos(e), s = Math.sin(e);
    return [t, -s, 0, s, t, 0, 0, 0, 1];
  }, ss = { path: [0.55, 0.47, 0.34], bridge: [0.45, 0.32, 0.2], floor: [0.5, 0.5, 0.48], stairs: [0.55, 0.55, 0.52], grass: [0.26, 0.42, 0.18], gravel: [0.55, 0.54, 0.5], mud: [0.33, 0.25, 0.16], rock: [0.45, 0.44, 0.42], water: [0.12, 0.3, 0.45] }, Ys = (e, t) => {
    let s = Math.sin(e * 127.1 + t * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  function Jn(e, t, s, o = 70, r = 2) {
    let n = Math.round(2 * o / r) + 1, a = Math.round(t / r) * r - o, i = Math.round(s / r) * r - o, l = new Float32Array(n * n), c = [], u = [], d = [];
    for (let _ = 0; _ < n; _++) for (let y = 0; y < n; y++) {
      let m = a + y * r, $ = i + _ * r, v = e.groundInfo(m, $, true), I = v.surface === "water", w = I ? e.water : v.z;
      l[_ * n + y] = w, c.push(m, $, w), d.push(0, 0);
      let A = ss[v.surface] || ss.grass, z = 0.88 + Ys(m, $) * 0.24, q = I ? 0 : e.slopeAt(m, $, r / 2).deg, O = Math.min(1, Math.max(0, (q - 22) / 15));
      u.push(...A.map((H, S) => (H * (1 - O) + ss.rock[S] * O) * z));
    }
    let f = [];
    for (let _ = 0; _ < n; _++) for (let y = 0; y < n; y++) {
      let m = l[_ * n + Math.min(n - 1, y + 1)] - l[_ * n + Math.max(0, y - 1)], $ = l[Math.min(n - 1, _ + 1) * n + y] - l[Math.max(0, _ - 1) * n + y], v = -m / (2 * r), I = -$ / (2 * r), w = Math.hypot(v, I, 1);
      f.push(v / w, I / w, 1 / w);
    }
    let p = [];
    for (let _ = 0; _ < n - 1; _++) for (let y = 0; y < n - 1; y++) {
      let m = _ * n + y;
      p.push(m, m + 1, m + n + 1, m, m + n + 1, m + n);
    }
    return { P: c, N: f, U: d, C: u, I: p, cx: a + o, cy: i + o, half: o };
  }
  var to = (e, t, s, o, r, n, a, i, l = {}) => ({ mesh: "box", M: te(De, [(e + s) / 2, (t + o) / 2, (r + n) / 2 - i], [Math.max(0.01, s - e), Math.max(0.01, o - t), Math.max(0.01, n - r)]), color: a, spec: 0.12, shin: 10, table: false, ...l });
  function Vn(e, t, s, o, { r = 70, carrying: n = null, goal: a = null } = {}) {
    let i = [];
    for (let l of e.structs) if (!(l.x1 < t - r || l.x0 > t + r || l.y1 < s - r || l.y0 > s + r)) if (l.kind === "stairs") {
      let c = l.dir === "+x" ? 1 : l.dir === "-x" ? -1 : 0, u = l.dir === "+y" ? 1 : l.dir === "-y" ? -1 : 0;
      for (let d = 0; d < l.n; d++) {
        let f = d * l.tread, p = f + l.tread, _ = l.z0 + (d + 1) * l.rise, y = Math.min(l.z0, _ - 0.3), m = c ? [l.sx + c * f, l.sx + c * p] : [l.sx - l.width / 2, l.sx + l.width / 2], $ = u ? [l.sy + u * f, l.sy + u * p] : [l.sy - l.width / 2, l.sy + l.width / 2];
        i.push(to(Math.min(...m), Math.min(...$), Math.max(...m), Math.max(...$), y, _, d % 2 ? [0.5, 0.5, 0.48] : [0.56, 0.56, 0.53], o));
      }
    } else {
      let c = e.groundInfo((l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2, true).z, u = l.surface === "bridge" ? ss.bridge : [0.48, 0.48, 0.46];
      i.push(to(l.x0, l.y0, l.x1, l.y1, Math.min(c, l.z - 0.2), l.z, u, o));
    }
    for (let l of e.paths) for (let c of l.segs || []) {
      if (!c.bridge) continue;
      let u = (c.ax + c.bx) / 2, d = (c.ay + c.by) / 2;
      if (Math.abs(u - t) > r || Math.abs(d - s) > r) continue;
      let f = Math.hypot(c.bx - c.ax, c.by - c.ay), p = Math.atan2(c.by - c.ay, c.bx - c.ax);
      i.push({ mesh: "box", M: te(Zs(p), [u, d, (c.za + c.zb) / 2 + 0.05 - o], [f + 0.1, 2.6, 0.12]), color: ss.bridge, spec: 0.1, shin: 8, table: false });
    }
    for (let l of e.near(t, s, r)) {
      let c = l.z ?? 0;
      switch (l.kind) {
        case "tree": {
          let u = e.heightAt(l.x, l.y), d = l.h || 6, f = Ys(l.x, l.y);
          i.push({ mesh: "cyl", M: te(De, [l.x, l.y, u + d * 0.25 - o], [l.r * 0.6, l.r * 0.6, d * 0.5]), color: [0.3, 0.2, 0.12], spec: 0.05, shin: 6, table: false }), i.push({ mesh: "sphere", M: te(De, [l.x, l.y, u + d * 0.65 - o], [d * 0.22, d * 0.22, d * 0.34]), color: [0.12 + f * 0.08, 0.3 + f * 0.12, 0.1], spec: 0.05, shin: 6, table: false });
          break;
        }
        case "rock":
          i.push({ mesh: "sphere", M: te(Zs(Ys(l.x, l.y) * 6), [l.x, l.y, c - o], [l.r, l.r * 0.8, Math.max(0.05, l.h)]), color: [0.42, 0.41, 0.39], spec: 0.1, shin: 8, table: false });
          break;
        case "log": {
          let u = l.x1 - l.x0 > l.y1 - l.y0, d = e.heightAt((l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2), f = u ? l.x1 - l.x0 : l.y1 - l.y0, p = u ? [0, 0, 1, 0, 1, 0, -1, 0, 0] : [1, 0, 0, 0, 0, -1, 0, 1, 0];
          i.push({ mesh: "cyl", M: te(p, [(l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2, d + 0.16 - o], u ? [0.16, 0.16, f] : [0.16, 0.16, f]), color: [0.36, 0.25, 0.15], spec: 0.05, shin: 6, table: false });
          break;
        }
        case "wall":
          i.push(to(l.x0, l.y0, l.x1, l.y1, c - 0.3, c + l.h, [0.62, 0.58, 0.52], o));
          break;
        case "door":
          if (l.open) {
            let u = l.axis === "x" ? l.x1 - l.x0 : l.y1 - l.y0, d = l.side && l.side.startsWith("-") ? -1 : 1, f = l.hinge[0], p = l.hinge[1];
            l.axis === "x" ? i.push(to(f - 0.03, p, f + 0.03, p + d * u, c, c + l.h, [0.42, 0.27, 0.16], o)) : i.push(to(f, p - 0.03, f + d * u, p + 0.03, c, c + l.h, [0.42, 0.27, 0.16], o));
          } else i.push(to(l.x0, l.y0, l.x1, l.y1, c, c + l.h, [0.42, 0.27, 0.16], o));
          break;
        case "pedestal":
          i.push(to(l.x0, l.y0, l.x1, l.y1, c, l.top, [0.4, 0.33, 0.25], o));
          break;
        case "parcel":
          if (l.on === "carried") break;
          i.push({ mesh: "box", M: te(De, [l.pos[0], l.pos[1], l.pos[2] - o], [l.half[0] * 2, l.half[1] * 2, l.half[2] * 2]), color: l.fragile ? [0.85, 0.35, 0.25] : l.handle ? [0.75, 0.15, 0.12] : [0.72, 0.56, 0.32], spec: 0.15, shin: 10, table: false });
          break;
        case "charger":
          i.push({ mesh: "cyl", M: te(De, [l.x, l.y, c + 0.015 - o], [l.r, l.r, 0.03]), color: [0.1, 0.35, 0.5], emit: [0.02, 0.25, 0.4], spec: 0.3, shin: 20, table: false, shadow: false });
          break;
        case "mast":
          i.push({ mesh: "cyl", M: te(De, [l.x, l.y, c + l.h / 2 - o], [0.12, 0.12, l.h]), color: [0.7, 0.7, 0.72], spec: 0.5, shin: 40, table: false }), i.push({ mesh: "sphere", M: te(De, [l.x, l.y, c + l.h - o], [0.25, 0.25, 0.25]), color: [0.9, 0.1, 0.1], emit: [0.6, 0.02, 0.02], table: false });
          break;
        case "flag":
          i.push({ mesh: "cyl", M: te(De, [l.x, l.y, c + l.h / 2 - o], [0.04, 0.04, l.h]), color: [0.8, 0.8, 0.8], table: false }), i.push(to(l.x, l.y - 0.01, l.x + 0.8, l.y + 0.01, c + l.h - 0.5, c + l.h, [0.9, 0.5, 0.1], o, { shadow: false }));
          break;
        default:
          break;
      }
    }
    if (a) {
      let l = e.heightAt(a[0], a[1]);
      i.push({ mesh: "torus", M: te(De, [a[0], a[1], l + 0.03 - o], [1.2, 1.2, 1]), color: [0.1, 0.9, 0.4], emit: [0.05, 0.6, 0.2], shadow: false, table: false }), i.push({ mesh: "cyl", M: te(De, [a[0], a[1], l + 4 - o], [0.05, 0.05, 8]), color: [0.1, 0.9, 0.4], emit: [0.05, 0.6, 0.2], shadow: false, table: false, alpha: 0.6 });
    }
    return i;
  }
  function Zn(e, t) {
    if (!e.carry) return null;
    let s = e.base.R, o = e.base.p, r = s[0], n = s[3], a = e.carry.half, i = Math.atan2(n, r);
    return { mesh: "box", M: te(Zs(i), [o[0] + r * 0.32, o[1] + n * 0.32, o[2] + t * 0.1], [a[0] * 2, a[1] * 2, a[2] * 2]), color: [0.72, 0.56, 0.32], spec: 0.15, shin: 10 };
  }
  function Vr(e) {
    let t = e.q.length, s = e.poly || [], o = s.length ? s[0].length : 2, r = new Float32Array(31 + 2 * t + s.length * o), n = 0;
    r[n++] = e.t, r[n++] = e.fallen ? 1 : 0, r[n++] = e.battery, r[n++] = e.gz || 0, r[n++] = e.grip && e.grip.l || 0, r[n++] = e.grip && e.grip.r || 0, r[n++] = e.object ? 1 : 0;
    for (let i = 0; i < 3; i++) r[n++] = e.object ? e.object.pos[i] : 0;
    for (let i = 0; i < 9; i++) r[n++] = e.base.R[i];
    for (let i = 0; i < 3; i++) r[n++] = e.base.p[i];
    r[n++] = e.e[0], r[n++] = e.e[1];
    for (let i = 0; i < 3; i++) r[n++] = e.com[i];
    r[n++] = e.zmp[0], r[n++] = e.zmp[1], r[n++] = e.capture[0], r[n++] = e.capture[1], r[n++] = s.length, r[n++] = o, r.set(e.q, n), n += t;
    for (let i = 0; i < t; i++) r[n++] = e.tauRatio && e.tauRatio[i] || 0;
    for (let i of s) for (let l = 0; l < o; l++) r[n++] = i[l];
    let a = e.push ? { a: r, n: t, push: { ...e.push, dir: e.push.dir && e.push.dir.slice(), at: e.push.at && e.push.at.slice() } } : { a: r, n: t };
    return e.carry && (a.carry = { id: e.carry.id, half: e.carry.half.slice() }), a;
  }
  function Yn(e) {
    let { a: t, n: s } = e, o = 0, r = t[o++], n = t[o++] > 0.5, a = t[o++], i = t[o++], l = { l: t[o++], r: t[o++] }, c = t[o++] > 0.5, u = [t[o++], t[o++], t[o++]], d = Array.from(t.subarray(o, o + 9));
    o += 9;
    let f = [t[o++], t[o++], t[o++]], p = [t[o++], t[o++]], _ = [t[o++], t[o++], t[o++]], y = [t[o++], t[o++]], m = [t[o++], t[o++]], $ = t[o++], v = t[o++], I = Float64Array.from(t.subarray(o, o + s));
    o += s;
    let w = Array.from(t.subarray(o, o + s));
    o += s;
    let A = [];
    for (let z = 0; z < $; z++) A.push(Array.from(t.subarray(o, o + v))), o += v;
    return { t: r, q: I, base: { R: d, p: f }, e: p, com: _, zmp: y, capture: m, poly: A, tauRatio: w, grip: l, object: c ? { pos: u } : null, push: e.push || null, fallen: n, battery: a, gz: i, carry: e.carry || null };
  }
  var Rs = class {
    constructor(t = 4e4) {
      this.max = t, this.items = [], this.base = 0, this.moves = 0, this.version = 0, this.dropped = 0;
    }
    start() {
      return this.base;
    }
    end() {
      return this.base + this.items.length;
    }
    get length() {
      return this.items.length;
    }
    move(t) {
      return { n: ++this.moves, fell: false, ...t };
    }
    push(t, s, o) {
      let r = { p: Vr(t), m: s };
      if (o && (r.hold = o), t.fallen && (s.fell = true), this.items.push(r), this.items.length > this.max) {
        let n = Math.ceil(this.max * 0.1);
        this.items.splice(0, n), this.base += n, this.dropped += n;
      }
      return this.version++, this.end() - 1;
    }
    clamp(t) {
      return Math.max(this.base, Math.min(this.end() - 1, Math.round(t)));
    }
    item(t) {
      return this.items[t - this.base] || null;
    }
    time(t) {
      let s = this.item(t);
      return s ? s.p.a[0] : 0;
    }
    gap(t) {
      let s = this.item(t), o = this.item(t + 1);
      if (!s || !o) return 0.03;
      if (s.hold) return s.hold;
      let r = o.p.a[0] - s.p.a[0];
      return r > 0 && r < 0.5 ? r : 0.03;
    }
    moveStart(t) {
      t = this.clamp(t);
      let s = this.item(t).m;
      for (; t > this.base && this.item(t - 1).m === s; ) t--;
      return t;
    }
    nextMove(t) {
      t = this.clamp(t);
      let s = this.item(t).m;
      for (; t < this.end() - 1 && this.item(t).m === s; ) t++;
      return t;
    }
    prevMove(t) {
      let s = this.moveStart(t);
      return t - s > 8 || s <= this.base ? s : this.moveStart(s - 1);
    }
    marks() {
      let t = [], s = this.items.length;
      if (s < 2) return t;
      let o = null;
      for (let r = 0; r < s; r++) {
        let n = this.items[r].m;
        n !== o && (t.push({ x: r / (s - 1), fell: n.fell, reset: !!n.reset }), o = n);
      }
      return t;
    }
  };
  root.Robot = {
    Env: As, World: ve, Tape: Rs, VERSION: qo, TASKS: uo, OUTDOOR: Nn, PARAMS: _e, GROUPS: ro, GROUP_LABELS: Bo, COSMETIC: bo, PRESETS: po, DANCES: Ro, ACTIONS: pe,
    parse: Lo, defaults: ds, clean: Is, forward: Yt, com: ze, grasp: fe, sole: Me, legLength: be, limits: ts, torques: ao, heat: $e, ik: fs, support: ps, smooth: Le, rng: Ke, rotZ: Kt, rotAxis: re, mul: Jt, apply: Ct,
    shapes: Vs, tableShapes: Xn, overlay: Kn, outdoorShapes: Vn, carryShape: Zn, terrainMesh: Jn, LIGHTS: Es, JOINT_SPEED: 0.55,
  };
})(typeof window === 'undefined' ? globalThis : window);
