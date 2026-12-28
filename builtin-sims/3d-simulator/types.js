/* 3D Simulator: object kinds, poses, units and a saved universe. */
(function (root) {
  'use strict';
  const TYPES = ['cube', 'sphere', 'cylinder', 'cone', 'doorway', 'roof', 'window', 'stairs', 'ramp', 'fence', 'floor', 'light', 'mirror', 'laser', 'text', 'character', 'model'];
  const HOTBAR = ['cube', 'sphere', 'cylinder', 'cone', 'doorway', 'roof', 'window', 'stairs', 'ramp'];
  const SKINS = {
    matte: { roughness: 0.95, metalness: 0 },
    plastic: { roughness: 0.35, metalness: 0.05 },
    metal: { roughness: 0.18, metalness: 0.95 },
    glass: { roughness: 0.08, metalness: 0.1, opacity: 0.35 },
    neon: { roughness: 0.4, metalness: 0 },
  };
  const PAINT = ['#8B5CF6', '#EC4899', '#F59E0B', '#10B981', '#3B82F6', '#ef4444', '#06b6d4', '#e7e5e4', '#1f2937', '#b8b5a8', '#b77a62', '#a8b6c7'];
  const PHYSICS_SKIP = new Set(['character', 'light', 'laser', 'text']);
  const STRUCTURAL = new Set(['cube', 'floor', 'ramp', 'roof']);
  const DEFAULTS = {
    cube: { scale: { x: 1, y: 1, z: 1 }, color: '#8B5CF6' },
    sphere: { scale: { x: 0.5, y: 0.5, z: 0.5 }, color: '#EC4899' },
    cylinder: { scale: { x: 0.4, y: 1, z: 0.4 }, color: '#F59E0B' },
    cone: { scale: { x: 0.5, y: 1, z: 0.5 }, color: '#10B981' },
    doorway: { scale: { x: 1.5, y: 2.5, z: 0.3 }, color: '#92400E' },
    roof: { scale: { x: 3, y: 1.5, z: 3 }, color: '#B45309' },
    window: { scale: { x: 1, y: 1, z: 0.2 }, color: '#7DD3FC' },
    stairs: { scale: { x: 1, y: 0.25, z: 2 }, color: '#A8A29E' },
    ramp: { scale: { x: 2, y: 1, z: 3 }, color: '#78716C' },
    fence: { scale: { x: 2, y: 1, z: 0.2 }, color: '#D6D3D1' },
    floor: { scale: { x: 3, y: 0.2, z: 3 }, color: '#E7E5E4' },
    light: { scale: { x: 0.3, y: 0.3, z: 0.3 }, color: '#FBBF24' },
    mirror: { scale: { x: 2, y: 2, z: 0.2 }, color: '#c0c0c0' },
    laser: { scale: { x: 0.2, y: 0.2, z: 0.5 }, color: '#ef4444' },
    text: { scale: { x: 1, y: 0.5, z: 0.1 }, color: '#ffffff' },
    character: { scale: { x: 1, y: 1, z: 1 }, color: '#3B82F6' },
    model: { scale: { x: 1, y: 1, z: 1 }, color: '#9CA3AF' },
  };
  const LABELS = {
    cube: 'Block', sphere: 'Sphere', cylinder: 'Pillar', cone: 'Cone', doorway: 'Door', roof: 'Roof',
    window: 'Window', stairs: 'Stairs', ramp: 'Ramp', fence: 'Fence', floor: 'Floor', light: 'Light',
    mirror: 'Mirror', laser: 'Laser', text: 'Text', character: 'NPC', model: 'Model',
    select: 'Select', hammer: 'Hammer',
  };
  const ICONS = {
    cube: 'box', sphere: 'oval', cylinder: 'box', cone: 'box', doorway: 'box', roof: 'box',
    window: 'grid', stairs: 'grid', ramp: 'box', fence: 'grid', floor: 'grid', light: 'wand',
    mirror: 'image', laser: 'play', text: 'text', character: 'cursor', model: 'box',
    select: 'cursor', hammer: 'edit',
  };
  const QUICK = [
    { label: 'Wall', type: 'cube', scale: { x: 3, y: 3, z: 0.2 } },
    { label: 'Floor', type: 'floor', scale: { x: 3, y: 0.15, z: 3 } },
    { label: 'Ramp', type: 'ramp', scale: { x: 3, y: 3, z: 3 } },
    { label: 'Roof', type: 'roof', scale: { x: 3, y: 1.5, z: 3 } },
  ];
  const MATERIALS = [
    { label: 'Stone', color: '#b8b5a8', skin: 'matte' },
    { label: 'Clay', color: '#b77a62', skin: 'matte' },
    { label: 'Metal', color: '#a8b6c7', skin: 'metal' },
  ];
  const SLOTS = [
    { type: 'select', label: 'Select', cat: 'tool' },
    { type: 'hammer', label: 'Hammer', cat: 'tool' },
    { type: 'cube', label: 'Block', cat: 'shape' },
    { type: 'sphere', label: 'Sphere', cat: 'shape' },
    { type: 'cylinder', label: 'Pillar', cat: 'shape' },
    { type: 'cone', label: 'Cone', cat: 'shape' },
    { type: 'doorway', label: 'Door', cat: 'arch' },
    { type: 'roof', label: 'Roof', cat: 'arch' },
    { type: 'window', label: 'Window', cat: 'arch' },
    { type: 'stairs', label: 'Stairs', cat: 'arch' },
    { type: 'ramp', label: 'Ramp', cat: 'arch' },
    { type: 'fence', label: 'Fence', cat: 'arch' },
    { type: 'floor', label: 'Floor', cat: 'arch' },
    { type: 'light', label: 'Light', cat: 'entity' },
    { type: 'character', label: 'NPC', cat: 'entity' },
    { type: 'text', label: 'Text', cat: 'entity' },
    { type: 'mirror', label: 'Mirror', cat: 'effects' },
    { type: 'laser', label: 'Laser', cat: 'effects' },
  ];
  const JOINTS = ['hips', 'spine', 'chest', 'neck', 'head', 'leftShoulder', 'leftElbow', 'leftWrist', 'rightShoulder', 'rightElbow', 'rightWrist', 'leftHip', 'leftKnee', 'leftAnkle', 'rightHip', 'rightKnee', 'rightAnkle'];
  const JOINT_LABELS = { hips: 'Hips', spine: 'Spine', chest: 'Chest', neck: 'Neck', head: 'Head', leftShoulder: 'L Shoulder', leftElbow: 'L Elbow', leftWrist: 'L Wrist', rightShoulder: 'R Shoulder', rightElbow: 'R Elbow', rightWrist: 'R Wrist', leftHip: 'L Hip', leftKnee: 'L Knee', leftAnkle: 'L Ankle', rightHip: 'R Hip', rightKnee: 'R Knee', rightAnkle: 'R Ankle' };
  const D2R = (deg) => (deg * Math.PI) / 180, PI = Math.PI, H = PI / 2;
  const POSE_LIBRARY = [
    { name: 'idle', category: 'core', joints: {} },
    { name: 'walk', category: 'core', joints: {} },
    { name: 'run', category: 'core', joints: {} },
    { name: 'jump', category: 'core', joints: { leftShoulder: [-D2R(150), 0, 0], rightShoulder: [-D2R(150), 0, 0], leftKnee: [D2R(40), 0, 0], rightKnee: [D2R(40), 0, 0], leftHip: [D2R(20), 0, 0], rightHip: [D2R(20), 0, 0] } },
    { name: 'crouch', category: 'core', joints: { leftHip: [-H + 0.2, 0, 0], rightHip: [-H + 0.2, 0, 0], leftKnee: [H - 0.4, 0, 0], rightKnee: [H - 0.4, 0, 0], leftAnkle: [D2R(20), 0, 0], rightAnkle: [D2R(20), 0, 0], spine: [D2R(20), 0, 0] } },
    { name: 'sit', category: 'core', joints: { leftHip: [-H, 0, 0], rightHip: [-H, 0, 0], leftKnee: [H, 0, 0], rightKnee: [H, 0, 0], leftAnkle: [D2R(20), 0, 0], rightAnkle: [D2R(20), 0, 0] } },
    { name: 'lieDown', category: 'core', joints: { hips: [-H, 0, 0], spine: [-H, 0, 0], chest: [-H, 0, 0], neck: [-H, 0, 0] } },
    { name: 'wave', category: 'gesture', joints: { rightShoulder: [-H - 0.3, 0, D2R(20)], rightElbow: [0, 0, -D2R(40)], rightWrist: [0, 0, D2R(20)], head: [0, D2R(10), 0] } },
    { name: 'point', category: 'gesture', joints: { rightShoulder: [-H, 0, 0], leftShoulder: [0, 0, -D2R(15)], head: [0, D2R(5), 0] } },
    { name: 'thumbsUp', category: 'gesture', joints: { rightShoulder: [-D2R(120), 0, D2R(20)], rightElbow: [0, 0, -D2R(50)], head: [0, D2R(-10), 0] } },
    { name: 'salute', category: 'gesture', joints: { rightShoulder: [-D2R(90), D2R(30), 0], rightElbow: [0, 0, -D2R(110)], rightWrist: [D2R(20), 0, 0] } },
    { name: 'bow', category: 'gesture', joints: { spine: [D2R(45), 0, 0], chest: [D2R(15), 0, 0], neck: [D2R(20), 0, 0], head: [D2R(10), 0, 0] } },
    { name: 'think', category: 'gesture', joints: { rightShoulder: [-D2R(60), D2R(20), 0], rightElbow: [0, 0, -D2R(100)], rightWrist: [0, 0, D2R(30)], head: [D2R(10), D2R(-15), D2R(5)] } },
    { name: 'clap', category: 'gesture', joints: { leftShoulder: [-D2R(40), 0, D2R(20)], rightShoulder: [-D2R(40), 0, -D2R(20)], leftElbow: [0, 0, D2R(40)], rightElbow: [0, 0, -D2R(40)], leftWrist: [0, 0, D2R(40)], rightWrist: [0, 0, -D2R(40)] } },
    { name: 'fightStance', category: 'stance', joints: { hips: [0, D2R(15), 0], leftShoulder: [-D2R(20), 0, D2R(30)], rightShoulder: [-D2R(20), 0, -D2R(30)], leftElbow: [0, 0, D2R(80)], rightElbow: [0, 0, -D2R(80)], leftHip: [0, D2R(15), 0], rightHip: [0, D2R(15), 0], leftKnee: [D2R(20), 0, 0], rightKnee: [D2R(20), 0, 0] } },
    { name: 'dance', category: 'stance', joints: { leftShoulder: [-H - 0.3, 0, D2R(20)], rightShoulder: [-D2R(120), 0, -D2R(30)], leftElbow: [0, 0, D2R(60)], rightElbow: [0, 0, -D2R(60)], hips: [0, D2R(10), 0], leftKnee: [D2R(30), 0, 0], rightKnee: [D2R(30), 0, 0] } },
    { name: 'meditation', category: 'stance', joints: { leftHip: [-H + 0.1, 0, D2R(40)], rightHip: [-H + 0.1, 0, -D2R(40)], leftKnee: [H, 0, 0], rightKnee: [H, 0, 0], leftShoulder: [-D2R(30), 0, D2R(40)], rightShoulder: [-D2R(30), 0, -D2R(40)], leftElbow: [0, 0, D2R(80)], rightElbow: [0, 0, -D2R(80)] } },
    { name: 'praying', category: 'stance', joints: { leftShoulder: [-D2R(60), 0, D2R(20)], rightShoulder: [-D2R(60), 0, -D2R(20)], leftElbow: [0, 0, D2R(60)], rightElbow: [0, 0, -D2R(60)], leftWrist: [0, 0, D2R(45)], rightWrist: [0, 0, -D2R(45)], head: [D2R(10), 0, 0] } },
    { name: 'celebrating', category: 'stance', joints: { leftShoulder: [-H - 0.3, 0, D2R(20)], rightShoulder: [-H - 0.3, 0, -D2R(20)], head: [D2R(-5), 0, 0] } },
    { name: 'defeat', category: 'stance', joints: { spine: [D2R(15), 0, 0], chest: [D2R(20), 0, 0], neck: [D2R(30), 0, 0], head: [D2R(20), 0, 0], leftShoulder: [D2R(10), 0, D2R(30)], rightShoulder: [D2R(10), 0, -D2R(30)] } },
    { name: 'victory', category: 'stance', joints: { rightShoulder: [-H - 0.4, 0, -D2R(10)], rightElbow: [0, 0, -D2R(60)], leftShoulder: [-D2R(40), 0, D2R(20)], head: [D2R(-10), D2R(-10), 0] } },
    { name: 'warrior1', category: 'yoga_sport', joints: { hips: [0, D2R(30), 0], leftHip: [D2R(45), 0, 0], leftKnee: [D2R(45), 0, 0], leftShoulder: [-H - 0.2, 0, D2R(20)], rightShoulder: [-H - 0.2, 0, -D2R(20)] } },
    { name: 'warrior2', category: 'yoga_sport', joints: { hips: [0, D2R(45), 0], chest: [0, D2R(45), 0], leftHip: [D2R(45), 0, 0], leftKnee: [D2R(45), 0, 0], leftShoulder: [-D2R(90), 0, 0], rightShoulder: [-D2R(90), 0, 0] } },
    { name: 'treePose', category: 'yoga_sport', joints: { rightHip: [-H, 0, D2R(40)], rightKnee: [H, 0, 0], rightAnkle: [0, 0, -D2R(60)], leftShoulder: [-H - 0.2, 0, D2R(20)], rightShoulder: [-H - 0.2, 0, -D2R(20)] } },
    { name: 'downwardDog', category: 'yoga_sport', joints: { hips: [-H + 0.2, 0, 0], spine: [-H + 0.2, 0, 0], chest: [-H + 0.2, 0, 0], leftShoulder: [H, 0, 0], rightShoulder: [H, 0, 0], leftHip: [-D2R(30), 0, 0], rightHip: [-D2R(30), 0, 0], leftKnee: [D2R(30), 0, 0], rightKnee: [D2R(30), 0, 0] } },
    { name: 'throwing', category: 'yoga_sport', joints: { rightShoulder: [D2R(100), D2R(20), 0], rightElbow: [0, 0, -D2R(90)], leftShoulder: [0, 0, -D2R(15)], hips: [0, -D2R(30), 0], chest: [0, -D2R(20), 0], leftKnee: [D2R(20), 0, 0], rightKnee: [D2R(40), 0, 0] } },
    { name: 'kicking', category: 'yoga_sport', joints: { rightHip: [-H, 0, 0], leftKnee: [D2R(10), 0, 0], leftShoulder: [0, 0, -D2R(30)], rightShoulder: [-D2R(30), 0, D2R(30)], chest: [D2R(15), 0, 0] } },
    { name: 'batting', category: 'yoga_sport', joints: { hips: [0, -D2R(20), 0], chest: [0, -D2R(20), 0], leftShoulder: [-D2R(30), 0, D2R(20)], rightShoulder: [-D2R(60), 0, -D2R(20)], leftElbow: [0, 0, D2R(60)], rightElbow: [0, 0, -D2R(40)], leftKnee: [D2R(20), 0, 0], rightKnee: [D2R(40), 0, 0] } },
    { name: 'reading', category: 'activity', joints: { leftShoulder: [-D2R(60), 0, D2R(20)], rightShoulder: [-D2R(60), 0, -D2R(20)], leftElbow: [0, 0, D2R(70)], rightElbow: [0, 0, -D2R(70)], neck: [D2R(30), 0, 0], head: [D2R(20), 0, 0] } },
    { name: 'typing', category: 'activity', joints: { leftHip: [-H, 0, 0], rightHip: [-H, 0, 0], leftKnee: [H, 0, 0], rightKnee: [H, 0, 0], leftShoulder: [-D2R(45), 0, D2R(15)], rightShoulder: [-D2R(45), 0, -D2R(15)], leftElbow: [0, 0, D2R(70)], rightElbow: [0, 0, -D2R(70)], spine: [D2R(10), 0, 0], neck: [D2R(15), 0, 0] } },
    { name: 'working', category: 'activity', joints: { rightShoulder: [-D2R(30), 0, -D2R(15)], rightElbow: [0, 0, -D2R(60)], leftShoulder: [0, 0, D2R(15)], chest: [0, D2R(10), 0], head: [0, D2R(-5), 0] } },
    { name: 'sleeping', category: 'activity', joints: { hips: [-H, 0, 0], spine: [-H, 0, 0], chest: [-H, 0, 0], neck: [D2R(30), 0, 0], leftHip: [-D2R(45), 0, 0], leftKnee: [D2R(70), 0, 0], rightHip: [-D2R(30), 0, 0], rightKnee: [D2R(60), 0, 0], leftShoulder: [-D2R(60), 0, D2R(20)], leftElbow: [0, 0, D2R(60)] } },
  ];
  const POSES = Object.fromEntries(POSE_LIBRARY.map((p) => [p.name, p.joints]));
  const POSE_CATEGORIES = [
    { label: 'Core', value: 'core' },
    { label: 'Gesture', value: 'gesture' },
    { label: 'Stance', value: 'stance' },
    { label: 'Yoga / Sport', value: 'yoga_sport' },
    { label: 'Activity', value: 'activity' },
  ];
  const FACE = { skinColor: '#e8d5c4', hairColor: '#3B2817', eyeColor: '#3B82F6', hairStyle: 'short', faceShape: 'oval', eyeSize: 1, noseSize: 1, glasses: false, beard: false, eyebrowShape: 'normal', expression: 'neutral' };
  const DIMS = { width: 100, depth: 100, height: 20, units: 'm' };
  const CAMERA = { x: 0, y: 1.7, z: 8, yaw: 0, pitch: 0 };
  const UNIT_TO_METERS = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254 };
  const SLIDER_STEP = { mm: 0.0005, cm: 0.001, m: 0.01, in: 0.001 };
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const num = (v, d) => (Number.isFinite(+v) ? +v : d);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const vec = (v, d) => ({ x: num(v?.x, d.x), y: num(v?.y, d.y), z: num(v?.z, d.z) });
  const unitToMeters = (value, units) => value * (UNIT_TO_METERS[units] || 1);
  const metersToUnit = (meters, units) => meters / (UNIT_TO_METERS[units] || 1);
  const unitDecimals = (units) => (units === 'm' ? 3 : 2);
  const humanizePose = (name) => {
    const spaced = String(name).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([a-zA-Z])(\d)/g, '$1 $2');
    return spaced.charAt(0).toUpperCase() + spaced.slice(1);
  };
  const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
  const colorOf = (value, fallback) => (typeof value === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(value) ? value.slice(0, 9) : fallback);

  function normalizeFace(face) {
    const f = face && typeof face === 'object' ? face : {};
    return {
      skinColor: colorOf(f.skinColor, FACE.skinColor),
      hairColor: colorOf(f.hairColor, FACE.hairColor),
      eyeColor: colorOf(f.eyeColor, FACE.eyeColor),
      hairStyle: oneOf(f.hairStyle, ['short', 'long', 'bald', 'ponytail', 'mohawk'], FACE.hairStyle),
      faceShape: oneOf(f.faceShape, ['round', 'square', 'oval'], FACE.faceShape),
      eyeSize: clamp(num(f.eyeSize, 1), 0.5, 2),
      noseSize: clamp(num(f.noseSize, 1), 0.5, 2),
      glasses: Boolean(f.glasses),
      beard: Boolean(f.beard),
      eyebrowShape: oneOf(f.eyebrowShape, ['normal', 'raised', 'angled', 'thick'], FACE.eyebrowShape),
      expression: oneOf(f.expression, ['smile', 'neutral', 'frown', 'surprised', 'angry', 'sad'], FACE.expression),
    };
  }

  function sanitizePose(raw) {
    if (!raw || typeof raw !== 'object') return {};
    const out = {};
    for (const joint of JOINTS) {
      const r = raw[joint];
      if (Array.isArray(r) && r.length >= 3) out[joint] = [clamp(num(r[0], 0), -PI, PI), clamp(num(r[1], 0), -PI, PI), clamp(num(r[2], 0), -PI, PI)];
    }
    return out;
  }

  function makeObject(type, extra = {}) {
    const d = DEFAULTS[type] || DEFAULTS.cube;
    return sanitize({ id: extra.id || uid(), type, position: extra.position || { x: 0, y: 0, z: 0 }, scale: extra.scale || d.scale, rotation: extra.rotation || { x: 0, y: 0, z: 0 }, color: extra.color || d.color, ...extra });
  }

  function sanitize(obj) {
    if (!obj || !TYPES.includes(obj.type)) return null;
    const d = DEFAULTS[obj.type];
    const out = {
      id: String(obj.id || uid()).slice(0, 40),
      type: obj.type,
      position: vec(obj.position, { x: 0, y: 0, z: 0 }),
      scale: {
        x: clamp(num(obj.scale?.x, d.scale.x), 0.001, 80),
        y: clamp(num(obj.scale?.y, d.scale.y), 0.001, 80),
        z: clamp(num(obj.scale?.z, d.scale.z), 0.001, 80),
      },
      rotation: vec(obj.rotation, { x: 0, y: 0, z: 0 }),
      color: typeof obj.color === 'string' && obj.color ? obj.color.slice(0, 20) : d.color,
    };
    if (obj.skin && SKINS[obj.skin]) out.skin = obj.skin;
    if (Number.isFinite(+obj.opacity)) out.opacity = clamp(+obj.opacity, 0.05, 1);
    if (obj.animation && ['spin', 'bounce', 'float', 'pulse'].includes(obj.animation.type)) {
      out.animation = { type: obj.animation.type, speed: clamp(num(obj.animation.speed, 1), 0.05, 10), amplitude: clamp(num(obj.animation.amplitude, 0.25), 0, 10), axis: ['x', 'y', 'z'].includes(obj.animation.axis) ? obj.animation.axis : 'y' };
    }
    if (obj.physics === 'dynamic' && !PHYSICS_SKIP.has(obj.type)) out.physics = 'dynamic';
    if (Number.isFinite(+obj.restitution)) out.restitution = clamp(+obj.restitution, 0, 1);
    if (Number.isFinite(+obj.friction)) out.friction = clamp(+obj.friction, 0, 2);
    if (obj.type === 'light') {
      out.lightMode = ['point', 'spot', 'directional'].includes(obj.lightMode) ? obj.lightMode : 'point';
      out.lightIntensity = clamp(num(obj.lightIntensity, 15), 0, 80);
      out.lightDistance = clamp(num(obj.lightDistance, 20), 1, 80);
      out.lightAngle = clamp(num(obj.lightAngle, 0.5), 0.1, 1.4);
    }
    if (obj.type === 'mirror') out.mirrorReflectivity = clamp(num(obj.mirrorReflectivity, 0.85), 0, 1);
    if (obj.type === 'laser') {
      out.laserBounces = clamp(Math.round(num(obj.laserBounces, 10)), 0, 20);
      out.laserOn = obj.laserOn !== false;
    }
    if (obj.type === 'text') out.text = String(obj.text || 'Text').slice(0, 80);
    if (obj.type === 'character') {
      out.pose = obj.pose === 'custom' || POSES[obj.pose] ? obj.pose : 'idle';
      out.face = normalizeFace(obj.face);
      out.customPose = sanitizePose(obj.customPose);
      out.walkActive = Boolean(obj.walkActive);
      if (obj.walkTarget && Number.isFinite(+obj.walkTarget.x) && Number.isFinite(+obj.walkTarget.z)) out.walkTarget = { x: +obj.walkTarget.x, z: +obj.walkTarget.z };
      if (Number.isFinite(+obj.walkSpeed)) out.walkSpeed = clamp(+obj.walkSpeed, 1, 10);
    }
    if (obj.type === 'model') {
      out.assetId = typeof obj.assetId === 'string' ? obj.assetId.slice(0, 40) : '';
      out.assetFormat = ['stl', 'gltf', 'glb'].includes(obj.assetFormat) ? obj.assetFormat : 'glb';
    }
    return out;
  }

  function sanitizeList(list) {
    return (Array.isArray(list) ? list : []).map(sanitize).filter(Boolean).slice(0, 800);
  }

  function starter() {
    return {
      format: 'phygineer-universe@1',
      name: 'Courtyard',
      dimensions: { ...DIMS },
      camera: { ...CAMERA },
      ambient: 0.55,
      sun: 0.9,
      objects: sanitizeList([
        makeObject('floor', { position: { x: 0, y: 0, z: 0 }, scale: { x: 12, y: 0.12, z: 12 }, color: '#d6d3d1' }),
        makeObject('cube', { position: { x: -3, y: 0, z: -2 }, scale: { x: 3, y: 3, z: 0.2 }, color: '#b8b5a8', skin: 'matte' }),
        makeObject('doorway', { position: { x: 0, y: 0, z: -2 } }),
        makeObject('window', { position: { x: 2.4, y: 1.1, z: -2 } }),
        makeObject('stairs', { position: { x: 3.4, y: 0, z: 1.2 } }),
        makeObject('character', { position: { x: 0.4, y: 0, z: 1.6 }, pose: 'wave' }),
        makeObject('light', { position: { x: 0, y: 3.2, z: 0 } }),
        makeObject('mirror', { position: { x: -2.2, y: 0.4, z: 2.4 }, scale: { x: 1.6, y: 1.6, z: 0.12 } }),
        makeObject('text', { position: { x: 1.4, y: 1.4, z: -1.7 }, text: 'Courtyard', color: '#f8fafc' }),
        makeObject('sphere', { position: { x: -1.6, y: 0, z: 2.2 }, physics: 'dynamic', restitution: 0.7 }),
      ]),
      models: {},
      versions: [],
    };
  }

  function openUniverse(raw) {
    const j = raw && typeof raw === 'object' ? raw : {};
    const dims = j.dimensions && typeof j.dimensions === 'object' ? j.dimensions : DIMS;
    return {
      format: 'phygineer-universe@1',
      name: String(j.name || 'Universe').slice(0, 60),
      dimensions: {
        width: clamp(num(dims.width, 100), 8, 400),
        depth: clamp(num(dims.depth, 100), 8, 400),
        height: clamp(num(dims.height, 20), 4, 80),
        units: ['mm', 'cm', 'm', 'in'].includes(dims.units) ? dims.units : 'm',
      },
      camera: { ...CAMERA, ...(j.camera && typeof j.camera === 'object' ? j.camera : {}) },
      ambient: clamp(num(j.ambient, 0.55), 0, 2),
      sun: clamp(num(j.sun, 0.9), 0, 3),
      objects: sanitizeList(j.objects),
      models: j.models && typeof j.models === 'object' ? j.models : {},
      versions: Array.isArray(j.versions) ? j.versions.slice(-20) : [],
    };
  }

  root.SimTypes = { TYPES, HOTBAR, SKINS, PAINT, DEFAULTS, LABELS, ICONS, QUICK, MATERIALS, SLOTS, JOINTS, JOINT_LABELS, POSES, POSE_LIBRARY, POSE_CATEGORIES, FACE, DIMS, CAMERA, PHYSICS_SKIP, STRUCTURAL, UNIT_TO_METERS, SLIDER_STEP, uid, makeObject, sanitize, sanitizeList, starter, openUniverse, unitToMeters, metersToUnit, unitDecimals, humanizePose, normalizeFace };
})(typeof window === 'undefined' ? globalThis : window);
