// Packs a head-and-shoulders slice of the MakeHuman (CC0) base mesh and the morph targets the
// Face Designer needs into head.bin + head.json.
//   node build-assets.mjs <makehuman/data dir> <out dir>
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';

const [, , DATA, OUT] = process.argv;
mkdirSync(OUT, { recursive: true });

/* ---------- base mesh ---------- */
const V = [];
const groups = {};
let grp = null;
for (const line of readFileSync(path.join(DATA, '3dobjs/base.obj'), 'utf8').split('\n')) {
  if (line.startsWith('v ')) V.push(line.split(/\s+/).slice(1, 4).map(Number));
  else if (line.startsWith('g ')) grp = line.split(/\s+/)[1];
  else if (line.startsWith('f ')) (groups[grp] ||= []).push(line.trim().split(/\s+/).slice(1).map((t) => Number(t.split('/')[0]) - 1));
}

const Y_CUT = 4.75;
const X_CUT = 1.9;
const keepFace = (f) => f.every((i) => V[i][1] > Y_CUT && Math.abs(V[i][0]) < X_CUT);
const PARTS = {
  skin: groups.body.filter(keepFace),
  eyeL: groups['helper-l-eye'],
  eyeR: groups['helper-r-eye'],
  teethUp: groups['helper-upper-teeth'],
  teethLow: groups['helper-lower-teeth'],
  tongue: groups['helper-tongue'],
  lashes: [
    ...groups['helper-l-eyelashes-1'], ...groups['helper-l-eyelashes-2'],
    ...groups['helper-r-eyelashes-1'], ...groups['helper-r-eyelashes-2'],
  ],
  scalp: groups['helper-hair'].filter((f) => f.every((i) => V[i][1] > 6.3)),
};

const remap = new Map();
const verts = [];
const add = (i) => {
  if (!remap.has(i)) {
    remap.set(i, verts.length);
    verts.push(i);
  }
  return remap.get(i);
};
const partInfo = {};
const faceIdx = [];
for (const [name, faces] of Object.entries(PARTS)) {
  const start = faceIdx.length / 4;
  for (const f of faces) {
    const q = f.length === 4 ? f : [f[0], f[1], f[2], f[2]];
    q.forEach((i) => faceIdx.push(add(i)));
  }
  partInfo[name] = { start, count: faces.length };
}
const N = verts.length;
console.log('vertices', N, 'quads', faceIdx.length / 4, Object.fromEntries(Object.entries(partInfo).map(([k, v]) => [k, v.count])));

// Joint centres (eyes, head) used by the renderer.
const centre = (g) => {
  const ids = [...new Set(groups[g].flat())];
  return [0, 1, 2].map((k) => ids.reduce((s, i) => s + V[i][k], 0) / ids.length);
};

/* ---------- targets ---------- */
function readTarget(rel) {
  const file = path.join(DATA, 'targets', rel);
  if (!existsSync(file)) return null;
  const idx = [];
  const d = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line || line[0] === '#') continue;
    const p = line.trim().split(/\s+/);
    const i = remap.get(Number(p[0]));
    if (i === undefined) continue;
    const dx = Number(p[1]);
    const dy = Number(p[2]);
    const dz = Number(p[3]);
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) < 1e-5) continue;
    idx.push(i);
    d.push(dx, dy, dz);
  }
  return idx.length ? { idx, d } : null;
}

const targets = [];
const targetIndex = {};
function addTarget(key, rel) {
  if (key in targetIndex) return targetIndex[key];
  const t = readTarget(rel);
  if (!t) return (targetIndex[key] = -1);
  targetIndex[key] = targets.length;
  targets.push({ key, ...t });
  return targetIndex[key];
}

// Macro targets.
const RACES = ['african', 'asian', 'caucasian'];
const GENDERS = ['female', 'male'];
const AGES = ['baby', 'child', 'young', 'old'];
const LEVELS_M = ['minmuscle', 'averagemuscle', 'maxmuscle'];
const LEVELS_W = ['minweight', 'averageweight', 'maxweight'];
for (const r of RACES) for (const g of GENDERS) for (const a of AGES) addTarget(`race:${r}-${g}-${a}`, `macrodetails/${r}-${g}-${a}.target`);
for (const g of GENDERS) for (const a of AGES) for (const m of LEVELS_M) for (const w of LEVELS_W)
  addTarget(`univ:${g}-${a}-${m}-${w}`, `macrodetails/universal-${g}-${a}-${m}-${w}.target`);

// Shape modifiers from MakeHuman's modeling_modifiers.json (face/neck groups only).
const FACE_GROUPS = ['head', 'forehead', 'eyebrows', 'neck', 'eyes', 'nose', 'mouth', 'ears', 'chin', 'cheek'];
const modifiers = [];
for (const g of JSON.parse(readFileSync(path.join(DATA, 'modifiers/modeling_modifiers.json'), 'utf8'))) {
  if (!FACE_GROUPS.includes(g.group)) continue;
  for (const m of g.modifiers) {
    const sides = [];
    if (m.min && m.max) {
      sides.push({ sign: -1, rel: `${g.group}/${m.target}-${m.min}.target` });
      sides.push({ sign: 1, rel: `${g.group}/${m.target}-${m.max}.target` });
    } else {
      sides.push({ sign: 1, rel: `${g.group}/${m.target}.target` });
    }
    const name = `${g.group}/${m.target}${m.min ? `|${m.min}-${m.max}` : ''}`;
    const ts = sides.map((s) => ({ sign: s.sign, t: addTarget(`mod:${s.rel}`, s.rel) })).filter((s) => s.t >= 0);
    if (ts.length) modifiers.push({ group: g.group, target: m.target, min: m.min || null, max: m.max || null, targets: ts });
  }
}

// Expression units, one set per race.
const units = readdirSync(path.join(DATA, 'targets/expression/units/caucasian')).filter((f) => f.endsWith('.target')).map((f) => f.slice(0, -7)).sort();
const expressions = units.map((u) => ({
  unit: u,
  race: Object.fromEntries(RACES.map((r) => [r, addTarget(`expr:${r}/${u}`, `expression/units/${r}/${u}.target`)])),
}));

/* ---------- region masks from target displacement ---------- */
function maskFrom(keys, power = 1) {
  const m = new Float32Array(N);
  for (const k of keys) {
    const ti = targetIndex[`mod:${k}`];
    if (ti == null || ti < 0) continue;
    const t = targets[ti];
    t.idx.forEach((vi, j) => {
      m[vi] += Math.hypot(t.d[3 * j], t.d[3 * j + 1], t.d[3 * j + 2]);
    });
  }
  let max = 0;
  m.forEach((v) => (max = Math.max(max, v)));
  return Uint8Array.from(m, (v) => Math.round(255 * Math.min(1, (v / (max || 1)) ** power)));
}
const masks = {
  lips: maskFrom(['mouth/mouth-upperlip-volume-incr.target', 'mouth/mouth-lowerlip-volume-incr.target'], 0.6),
  brows: maskFrom(['eyebrows/eyebrows-trans-up.target'], 1),
  cheeks: maskFrom(['cheek/l-cheek-volume-incr.target', 'cheek/r-cheek-volume-incr.target'], 1),
  nose: maskFrom(['nose/nose-volume-incr.target'], 1),
  ears: maskFrom(['ears/l-ear-scale-incr.target', 'ears/r-ear-scale-incr.target'], 1),
  eyelids: maskFrom(['eyes/l-eye-eyefold-down.target', 'eyes/r-eye-eyefold-down.target', 'eyes/l-eye-bag-incr.target', 'eyes/r-eye-bag-incr.target'], 0.8),
  chin: maskFrom(['chin/chin-prominent-incr.target', 'chin/chin-width-incr.target'], 1),
};

/* ---------- pack ---------- */
let QUANT = 0;
targets.forEach((t) => t.d.forEach((v) => (QUANT = Math.max(QUANT, Math.abs(v)))));
const scale = QUANT / 32767;
const chunks = [];
let offset = 0;
const push = (typed) => {
  const pad = (4 - (offset % 4)) % 4;
  if (pad) {
    chunks.push(new Uint8Array(pad));
    offset += pad;
  }
  const at = offset;
  chunks.push(new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength));
  offset += typed.byteLength;
  return at;
};
const posOff = push(Float32Array.from(verts.flatMap((i) => V[i])));
const faceOff = push(Uint16Array.from(faceIdx));
const maskOff = {};
for (const [k, m] of Object.entries(masks)) maskOff[k] = push(m);
const tmeta = targets.map((t) => ({
  key: t.key,
  n: t.idx.length,
  i: push(Uint16Array.from(t.idx)),
  d: push(Int16Array.from(t.d, (v) => Math.round(v / scale))),
}));
const bin = Buffer.concat(chunks.map((c) => Buffer.from(c)));
writeFileSync(path.join(OUT, 'head.bin'), bin);

const manifest = {
  format: 'face-designer-head@1',
  source: 'MakeHuman 1.x base mesh and targets (CC0 1.0), https://github.com/makehumancommunity/makehuman',
  vertexCount: N,
  positions: posOff,
  faces: { offset: faceOff, quads: faceIdx.length / 4 },
  parts: partInfo,
  masks: maskOff,
  deltaScale: scale,
  targets: tmeta,
  modifiers,
  expressions,
  joints: { eyeL: centre('joint-l-eye'), eyeR: centre('joint-r-eye'), head: centre('joint-head'), jaw: centre('joint-jaw'), neck: centre('joint-neck') },
};
writeFileSync(path.join(OUT, 'head.json'), JSON.stringify(manifest));
console.log('targets', targets.length, 'modifiers', modifiers.length, 'expression units', units.length);
console.log('head.bin', (bin.length / 1024).toFixed(0), 'KB', 'head.json', (JSON.stringify(manifest).length / 1024).toFixed(0), 'KB');
