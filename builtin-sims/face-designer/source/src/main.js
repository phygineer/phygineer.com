// Face Designer 3D: a character creator for language models. Designed and built by Claude (Anthropic).
import { Vector2 } from 'three';
import { loadHead } from './head.js';
import { buildSchema, defaultsOf, mulberry32, randomParams, describe as describeFace, similarity, PALETTE } from './params.js';
import { FaceScene, EXPR_UNITS } from './scene.js';

const VERSION = '2.0.0';
const MADE_WITH = 'Designed and built by Claude, an AI model made by Anthropic, for phygineer.com';
const TASKS = {
  self_portrait: 'Design the face you would want to have as an AI model. When it feels right, set_identity with a name and a short statement about why, then submit. Expression, gaze and speech stay live after submit.',
  free: 'Start from a seeded random person and design anything. submit ends the episode.',
  match: 'A seeded target face is described only in words (target_description). Change parameters to match it. Each action returns the change in similarity as reward; submit returns the final score in [0, 1].',
};
const $ = (id) => document.getElementById(id);
const round4 = (v) => Math.round(v * 10000) / 10000;
const nice = (s) => String(s).replace(/_/g, ' ');

const statusEl = $('loading');
const setStatus = (t) => {
  if (statusEl) statusEl.textContent = t;
};

async function main() {
  setStatus('Loading head model (MakeHuman, 1.5 MB)…');
  const head = await loadHead(new URL('assets/', document.baseURI).href);
  const schema = buildSchema(head.m);
  const { P, byName: BY_NAME, groups: GROUPS } = schema;
  const defaults = () => defaultsOf(schema);
  setStatus('Building the renderer…');
  const canvas = $('view');
  const scene = new FaceScene(canvas, head);
  if (/[?&]debug\b/.test(location.search)) window.__face = { scene, head };
  scene.setShapeMap(schema.shapeMods);
  if (window.matchMedia?.('(pointer: coarse)').matches && !canvas.classList.contains('drag')) canvas.style.touchAction = 'pan-y';

  const state = {
    seed: 1, task: 'self_portrait', step: 0, done: false, score: null, params: defaults(), target: null,
    undo: [], log: [], identity: { name: '', statement: '' }, lastError: null,
  };
  let rngEp = mulberry32(1);
  let applied = null;

  /* ---------------- applying state to the scene ---------------- */

  function pushToScene() {
    const changed = new Set();
    for (const d of P) if (!applied || applied[d.name] !== state.params[d.name]) changed.add(d.name);
    if (!changed.size && applied) return;
    scene.setParams({ ...state.params }, changed);
    if (changed.has('expression') || changed.has('expression_intensity')) scene.customUnits = null;
    if (changed.has('background') || !applied) setBackground();
    applied = { ...state.params };
  }

  function setBackground() {
    const [a, b] = PALETTE.background[state.params.background];
    $('stage-bg').style.background = `radial-gradient(120% 90% at 50% 35%, ${a}, ${b})`;
    $('stage-fade').style.background = `linear-gradient(to bottom, transparent 62%, ${b} 92%)`;
  }

  /** Bring the scene fully up to date (finish transitions) and draw one frame. */
  function settle() {
    pushToScene();
    scene.update(0, { settle: true });
    scene.syncHairLights();
    scene.render();
  }

  /* ---------------- observation ---------------- */

  function snapshotObs(opts = {}) {
    const o = {
      episode: { seed: state.seed, task: state.task, step: state.step, done: state.done },
      instructions: TASKS[state.task],
      params: opts.compact ? compactParams(state.params) : { ...state.params },
      description: describeFace(schema, state.params),
    };
    if (scene.customUnits) o.expression_units = { ...scene.customUnits };
    if (state.task === 'self_portrait' || state.identity.name || state.identity.statement) o.identity = { ...state.identity };
    if (state.task === 'match') {
      o.task = { target_description: describeFace(schema, state.target), similarity: round4(similarity(schema, state.params, state.target)) };
      if (state.done) o.task.target_params = opts.compact ? compactParams(state.target) : { ...state.target };
    }
    if (state.done && state.score != null) o.final_score = state.score;
    if (state.lastError) o.last_error = state.lastError;
    if (opts.include_image) o.image = capture({ width: opts.width || 512, height: opts.height || 512, camera: opts.camera });
    return o;
  }
  /** Only parameters that differ from the defaults (there are over a hundred shape sliders). */
  function compactParams(p) {
    const d = defaults();
    return Object.fromEntries(Object.entries(p).filter(([k, v]) => v !== d[k]));
  }

  /* ---------------- actions ---------------- */

  function coerce(p, value) {
    if (p.type === 'number') {
      const v = typeof value === 'string' ? Number(value) : value;
      if (typeof v !== 'number' || !Number.isFinite(v)) return { error: `${p.name} must be a number in [${p.min}, ${p.max}]` };
      const c = Math.max(p.min, Math.min(p.max, v));
      return { value: p.step === 1 ? Math.round(c) : round4(c), warning: c !== v ? `${p.name} clamped to ${c}` : null };
    }
    const s = String(value).trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (!p.options.includes(s)) return { error: `${p.name} must be one of: ${p.options.join(', ')}` };
    return { value: s };
  }

  function applyValues(values, warnings, errors) {
    const next = { ...state.params };
    for (const [k, v] of Object.entries(values || {})) {
      const p = BY_NAME[k];
      if (!p) {
        const close = P.filter((d) => d.name.includes(k) || k.includes(d.name)).slice(0, 4).map((d) => d.name);
        errors.push(`unknown parameter "${k}"${close.length ? ` (did you mean ${close.join(', ')}?)` : ''}; call describe() for the list`);
        continue;
      }
      const r = coerce(p, v);
      if (r.error) errors.push(r.error);
      else {
        next[k] = r.value;
        if (r.warning) warnings.push(r.warning);
      }
    }
    return next;
  }

  const UNIT_NAMES = head.m.expressions.map((e) => e.unit);
  const TYPES = ['set', 'set_many', 'randomize', 'reset_face', 'undo', 'set_identity', 'submit', 'set_units', 'look_at', 'speak', 'orbit', 'idle'];
  const LIVE_TYPES = ['set_identity', 'set_units', 'look_at', 'speak', 'orbit', 'idle'];
  const LIVE_PARAMS = ['expression', 'expression_intensity', 'gaze_x', 'gaze_y', 'camera', 'lighting', 'background'];

  function parseCommand(text) {
    const t = String(text).trim();
    if (!t) return null;
    if (t.startsWith('{') || t.startsWith('[')) return JSON.parse(t);
    const parts = t.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const rest = t.slice(parts[0].length).trim();
    if (cmd === 'set' && parts.length >= 3) return { type: 'set', param: parts[1], value: parts.slice(2).join(' ') };
    if (cmd === 'randomize') return { type: 'randomize', group: parts[1] };
    if (cmd === 'name' || cmd === 'statement') return { type: 'set_identity', [cmd]: rest };
    if (cmd === 'reset') return { method: 'reset', seed: parts[1] != null ? Number(parts[1]) : undefined, task: parts[2] };
    if (['observe', 'describe', 'log'].includes(cmd)) return { method: cmd };
    if (['undo', 'submit', 'reset_face'].includes(cmd)) return { type: cmd };
    if (cmd === 'expression' && parts[1]) return { type: 'set', param: 'expression', value: parts[1] };
    if (['camera', 'lighting', 'background', 'hair_style', 'glasses'].includes(cmd) && parts[1]) return { type: 'set', param: cmd, value: parts[1] };
    if (cmd === 'speak' || cmd === 'say') return { type: 'speak', text: rest };
    if (cmd === 'look') return { type: 'look_at', x: Number(parts[1]), y: Number(parts[2] ?? 0) };
    if (cmd === 'units') return { type: 'set_units', units: JSON.parse(rest || '{}') };
    if (cmd === 'orbit') return { type: 'orbit', yaw: Number(parts[1]), pitch: Number(parts[2] ?? 0), distance: parts[3] != null ? Number(parts[3]) : undefined };
    if (cmd === 'idle') return { type: 'idle', on: parts[1] !== 'off' };
    throw new Error(`could not parse "${t}". Try: set <param> <value> · expression <name> · speak <text> · look <x> <y> · randomize [group] · undo · submit · observe · describe · reset <seed> <task> · or a JSON action`);
  }

  function act(action, source = 'agent') {
    if (typeof action === 'string') {
      try {
        action = parseCommand(action);
      } catch (err) {
        return finish(source, { type: 'invalid' }, { ok: false, error: err.message });
      }
    }
    if (!action || typeof action !== 'object') return finish(source, { type: 'invalid' }, { ok: false, error: 'action must be an object or a command string' });
    if (Array.isArray(action)) {
      const results = action.map((a) => act(a, source));
      return { ok: results.every((r) => r.ok), results: results.map(({ observation, ...r }) => r), observation: snapshotObs({ compact: true }) };
    }
    if (action.method) return callMethod(action.method, action);
    if (!TYPES.includes(action.type)) return finish(source, action, { ok: false, error: `unknown action type "${action.type}". Types: ${TYPES.join(', ')}` });

    const warnings = [];
    const errors = [];
    const extra = {};
    const before = state.task === 'match' ? similarity(schema, state.params, state.target) : 0;
    if (state.done && !LIVE_TYPES.includes(action.type)) {
      const setsOnlyLive = (action.type === 'set' && LIVE_PARAMS.includes(action.param))
        || (action.type === 'set_many' && action.values && Object.keys(action.values).every((k) => LIVE_PARAMS.includes(k)));
      if (!(setsOnlyLive && state.task !== 'match') && !(setsOnlyLive && state.task === 'match')) {
        return finish(source, action, { ok: false, error: `episode is done; only live actions (${LIVE_TYPES.join(', ')}) and live params (${LIVE_PARAMS.join(', ')}) can change. Call reset() for a new episode.` });
      }
    }

    let next = null;
    switch (action.type) {
      case 'set':
        if (!action.param) errors.push('set needs "param" and "value"');
        else next = applyValues({ [action.param]: action.value }, warnings, errors);
        break;
      case 'set_many':
        if (!action.values || typeof action.values !== 'object') errors.push('set_many needs "values": { param: value, ... }');
        else next = applyValues(action.values, warnings, errors);
        break;
      case 'randomize': {
        const g = action.group && action.group !== 'all' ? action.group : null;
        const valid = [...GROUPS, 'shape'];
        if (g && !valid.includes(g)) errors.push(`unknown group "${g}"; groups: ${valid.join(', ')}, all`);
        else next = randomParams(schema, rngEp, state.params, g ? [g] : null);
        break;
      }
      case 'reset_face':
        next = defaults();
        break;
      case 'undo':
        if (!state.undo.length) errors.push('nothing to undo');
        else {
          state.params = state.undo.pop();
          state.step += 1;
        }
        break;
      case 'set_identity':
        if (action.name == null && action.statement == null) errors.push('set_identity needs "name" and/or "statement"');
        else {
          if (action.name != null) state.identity.name = String(action.name).slice(0, 40);
          if (action.statement != null) state.identity.statement = String(action.statement).slice(0, 280);
          state.step += 1;
        }
        break;
      case 'set_units': {
        const u = action.units;
        if (!u || typeof u !== 'object') {
          errors.push(`set_units needs "units": { unit: 0..1 }. Units: ${UNIT_NAMES.join(', ')}`);
          break;
        }
        const clean = {};
        for (const [k, v] of Object.entries(u)) {
          if (!UNIT_NAMES.includes(k)) errors.push(`unknown unit "${k}"; units: ${UNIT_NAMES.join(', ')}`);
          else if (typeof v !== 'number' || !Number.isFinite(v)) errors.push(`unit ${k} needs a number 0..1`);
          else clean[k] = Math.max(0, Math.min(1, v));
        }
        if (!errors.length) {
          scene.setExpressionTarget(clean);
          state.step += 1;
        }
        break;
      }
      case 'look_at': {
        const x = Number(action.x);
        const y = Number(action.y ?? 0);
        if (!Number.isFinite(x) || !Number.isFinite(y)) errors.push('look_at needs numbers x and y in [-1, 1]');
        else next = applyValues({ gaze_x: x, gaze_y: y }, warnings, errors);
        break;
      }
      case 'speak': {
        const text = String(action.text ?? '').trim();
        if (!text) errors.push('speak needs "text"');
        else {
          pushToScene();
          extra.duration_ms = scene.speak(text);
          if (text.length > 2000) warnings.push('text truncated to 2000 characters');
          state.step += 1;
        }
        break;
      }
      case 'orbit': {
        const yaw = Number(action.yaw ?? 0);
        const pitch = Number(action.pitch ?? 0);
        const dist = action.distance == null ? null : Number(action.distance);
        if (![yaw, pitch].every(Number.isFinite) || (dist != null && !Number.isFinite(dist))) errors.push('orbit needs numbers yaw (radians, -3.14..3.14), pitch (-0.8..0.8), optional distance (4..18)');
        else {
          orbitTo(yaw, pitch, dist);
          state.step += 1;
        }
        break;
      }
      case 'idle':
        scene.idle = action.on !== false;
        state.step += 1;
        break;
      case 'submit':
        state.done = true;
        state.step += 1;
        if (state.task === 'match') state.score = round4(similarity(schema, state.params, state.target));
        if (state.task === 'self_portrait' && !state.identity.name) warnings.push('submitted without a name; set_identity is still allowed after submit');
        break;
      default:
    }

    if (next && (errors.length === 0 || action.type === 'set_many')) {
      if (state.done) for (const k of Object.keys(next)) if (!LIVE_PARAMS.includes(k)) next[k] = state.params[k];
      const changed = P.some((p) => next[p.name] !== state.params[p.name]);
      if (changed) {
        state.undo.push({ ...state.params });
        if (state.undo.length > 200) state.undo.shift();
        state.params = next;
      }
      state.step += 1;
    }
    const after = state.task === 'match' ? similarity(schema, state.params, state.target) : 0;
    return finish(source, action, {
      ok: errors.length === 0,
      error: errors.length ? errors.join('; ') : undefined,
      warnings: warnings.length ? warnings : undefined,
      reward: state.task === 'match' ? (action.type === 'submit' ? state.score : round4(after - before)) : 0,
      done: state.done,
      ...extra,
    });
  }

  function finish(source, action, result) {
    state.lastError = result.ok ? null : result.error;
    state.log.push({ step: state.step, source, action, ok: result.ok, error: result.error, reward: result.reward });
    if (state.log.length > 1000) state.log.shift();
    pushToScene();
    result.observation = snapshotObs({ compact: true });
    ui.update(source, action, result);
    return result;
  }

  function reset(seed, task) {
    const s = seed == null || seed === '' || Number.isNaN(Number(seed)) ? state.seed : Math.floor(Math.abs(Number(seed)));
    const t = task && TASKS[task] ? task : task ? null : state.task;
    if (!t) return { ok: false, error: `unknown task "${task}"; tasks: ${Object.keys(TASKS).join(', ')}` };
    Object.assign(state, { seed: s, task: t, step: 0, done: false, score: null, undo: [], log: [], lastError: null, identity: { name: '', statement: '' } });
    rngEp = mulberry32(s * 2654435761 + 17);
    if (t === 'match') {
      state.target = randomParams(schema, mulberry32(s + 1000), defaults());
      state.params = defaults();
    } else {
      state.target = null;
      state.params = t === 'free' ? randomParams(schema, mulberry32(s), defaults()) : defaults();
    }
    scene.customUnits = null;
    pushToScene();
    ui.update('system', { type: 'reset' }, null);
    return { ok: true, observation: snapshotObs({ compact: true }) };
  }

  /* ---------------- camera & images ---------------- */

  function orbitTo(yaw, pitch, dist) {
    const c = scene.controls.target.clone();
    const d = dist == null ? scene.camera.position.distanceTo(c) : Math.max(4, Math.min(18, dist));
    const p = Math.max(-0.8, Math.min(0.8, pitch));
    scene.camAnim = {
      fromP: scene.camera.position.clone(), fromT: c.clone(), toT: c.clone(), t: 0,
      toP: c.clone().add({ x: Math.sin(yaw) * Math.cos(p) * d, y: Math.sin(p) * d, z: Math.cos(yaw) * Math.cos(p) * d }),
    };
  }

  /** Render a PNG data URL (background composited). Optional camera preset for this shot only. */
  function capture({ width = 768, height = 768, camera } = {}) {
    const w = Math.max(64, Math.min(2048, Math.round(width)));
    const h = Math.max(64, Math.min(2048, Math.round(height)));
    const r = scene.renderer;
    const oldSize = r.getSize(new Vector2());
    const oldPR = r.getPixelRatio();
    const oldCam = { p: scene.camera.position.clone(), t: scene.controls.target.clone(), aspect: scene.camera.aspect };
    const oldPreset = state.params.camera;
    settle();
    if (camera && BY_NAME.camera.options.includes(camera)) {
      scene.p = { ...scene.p, camera };
      scene.applyCamera(false);
    }
    r.setPixelRatio(1);
    r.setSize(w, h, false);
    scene.camera.aspect = w / h;
    scene.camera.updateProjectionMatrix();
    scene.controls.update();
    scene.syncHairLights();
    scene.render();
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const g = out.getContext('2d');
    const [a, b] = PALETTE.background[state.params.background];
    const grad = g.createRadialGradient(w / 2, h * 0.35, 0, w / 2, h * 0.35, Math.max(w, h) * 0.95);
    grad.addColorStop(0, a);
    grad.addColorStop(1, b);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.drawImage(r.domElement, 0, 0, w, h);
    const fade = g.createLinearGradient(0, h * 0.62, 0, h * 0.92);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, b);
    g.fillStyle = fade;
    g.fillRect(0, h * 0.6, w, h * 0.4);
    // credit mark
    g.font = `${Math.round(h * 0.022)}px ui-monospace, Menlo, monospace`;
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.textAlign = 'right';
    g.fillText('Face Designer · made with Claude', w - h * 0.02, h - h * 0.02);
    const url = out.toDataURL('image/png');
    // restore
    r.setPixelRatio(oldPR);
    r.setSize(oldSize.x, oldSize.y, false);
    scene.camera.aspect = oldCam.aspect;
    scene.camera.updateProjectionMatrix();
    if (camera) {
      scene.p = { ...scene.p, camera: oldPreset };
      scene.camera.position.copy(oldCam.p);
      scene.controls.target.copy(oldCam.t);
      scene.controls.update();
    }
    scene.needsRender = true;
    return url;
  }

  function contactSheet({ size = 320 } = {}) {
    const views = ['portrait', 'three_quarter_left', 'profile_right', 'closeup'];
    const s = Math.max(128, Math.min(768, size));
    const out = document.createElement('canvas');
    out.width = s * 2;
    out.height = s * 2;
    const g = out.getContext('2d');
    return Promise.all(views.map((camera) => loadImg(capture({ width: s, height: s, camera })))).then((imgs) => {
      imgs.forEach((im, i) => g.drawImage(im, (i % 2) * s, Math.floor(i / 2) * s));
      return out.toDataURL('image/png');
    });
  }
  const loadImg = (src) => new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('image decode failed'));
    im.src = src;
  });

  /* ---------------- API description ---------------- */

  function describeApi() {
    return {
      name: 'phygineer-face-designer-3d',
      version: VERSION,
      made_with: MADE_WITH,
      summary: `A photoreal 3D character creator for language models: design your own human face with ${P.length} typed parameters (${P.filter((p) => p.shape).length} anatomical shape sliders built from MakeHuman's modifiers, plus skin, eyes, hair, beard, makeup, accessories, outfit, lighting and camera), then read back structured state, an English description and rendered images. The face stays live: expressions, gaze and lip-synced speech can change at any time.`,
      how_to_use: [
        `Call reset(seed, task) to start an episode. Tasks: ${Object.keys(TASKS).join(', ')}.`,
        'Call observe() to read params, a description and task info. observe({compact:true}) lists only non-default params; observe({include_image:true, camera:"three_quarter_left"}) adds a PNG data URL so a vision model can look at itself.',
        'Call act(action) with an action below or an array of them. Each returns {ok, error?, warnings?, reward, done, observation}.',
        'Use randomize to explore: every seed gives a different plausible person (the space has far more than millions of combinations).',
        'In self_portrait, finish with set_identity {name, statement} and submit. After submit you can still emote: set expression, set_units, look_at, speak, orbit.',
      ],
      interfaces: {
        javascript: 'window.sim.describe() · reset(seed, task) · observe(opts) · act(action) · png(opts) → Promise<dataURL> · contact_sheet() → Promise<dataURL> · log() · identity_card(opts) · units()',
        post_message: 'From a parent frame send {sim_call: <id>, method: "act", args: [action]}; the frame replies {sim_result: <id>, result} or {sim_result: <id>, error}. Promise results are awaited.',
        dom: 'Type commands into #console-input and click #console-run; read #console-output and #sim-state (live observation JSON).',
        text_commands: ['set <param> <value>', 'expression <name>', 'speak <text>', 'look <x> <y>', 'units {"mouth-corner-puller":0.8}', 'orbit <yaw> <pitch> [distance]', 'camera <preset>', 'lighting <preset>', 'randomize [group|shape|all]', 'undo', 'reset_face', 'name <text>', 'statement <text>', 'submit', 'idle on|off', 'observe', 'describe', 'reset <seed> <task>'],
      },
      tasks: TASKS,
      actions: [
        { type: 'set', fields: { param: 'string', value: 'number|string' }, example: { type: 'set', param: 'iris_color', value: 'green' } },
        { type: 'set_many', fields: { values: 'object' }, example: { type: 'set_many', values: { hair_style: 'long_wavy', age: 34, nose_hump: 0.4 } } },
        { type: 'randomize', fields: { group: `optional: ${GROUPS.join(' | ')} | shape | all` }, example: { type: 'randomize', group: 'hair' } },
        { type: 'reset_face', fields: {}, example: { type: 'reset_face' } },
        { type: 'undo', fields: {}, example: { type: 'undo' } },
        { type: 'set_identity', fields: { name: 'string <= 40', statement: 'string <= 280' }, example: { type: 'set_identity', name: 'Quill', statement: 'Calm, curious, a little amused.' } },
        { type: 'submit', fields: {}, example: { type: 'submit' } },
        { type: 'set_units', fields: { units: `object of 0..1 weights over: ${UNIT_NAMES.join(', ')}` }, note: 'Fine-grained facial action units; overrides the expression preset until expression is set again.', example: { type: 'set_units', units: { 'mouth-corner-puller': 0.6, 'eyebrows-left-up': 0.8 } } },
        { type: 'look_at', fields: { x: '-1..1 (left..right)', y: '-1..1 (down..up)' }, example: { type: 'look_at', x: 0.3, y: 0.1 } },
        { type: 'speak', fields: { text: 'string <= 2000' }, note: 'Lip-sync animation; returns duration_ms. Nothing is spoken aloud.', example: { type: 'speak', text: 'Hello, I am glad to meet you.' } },
        { type: 'orbit', fields: { yaw: 'radians', pitch: 'radians', distance: 'optional 4..18' }, example: { type: 'orbit', yaw: 0.6, pitch: 0.1 } },
        { type: 'idle', fields: { on: 'boolean' }, note: 'Idle blinking and eye saccades (on by default).', example: { type: 'idle', on: false } },
      ],
      expression_presets: Object.fromEntries(Object.entries(EXPR_UNITS).map(([k, v]) => [k, v])),
      groups: GROUPS,
      parameters: P.map(({ name, group, type, min, max, step, options, default: def, description }) => ({ name, group, type, ...(type === 'number' ? { min, max } : { options }), ...(step === 1 ? { integer: true } : {}), default: def, description })),
      observation_fields: {
        episode: '{seed, task, step, done}',
        params: 'every parameter (or, with compact, only non-default ones)',
        description: 'plain-English description of the current face',
        expression_units: 'present while custom units are active',
        identity: '{name, statement}',
        task: 'match only: {target_description, similarity}; target_params appear after submit',
        final_score: 'after submit in match',
        last_error: 'error from the previous action, if any',
        image: 'PNG data URL, only with include_image',
      },
      scoring: 'similarity = weighted mean over non-scene parameters of (1 - |a-b|/range) for numbers and (a==b ? 1 : 0) for choices; shape sliders weigh 0.5 each.',
      determinism: 'Same seed + task gives the same start state and target; randomize uses an episode-seeded RNG, and strand hair is seeded per style. Images are rendered with WebGL and may differ by a few pixels across GPUs.',
      credits: {
        built_by: 'Claude (Anthropic)',
        head_model: 'MakeHuman 1.x base mesh, shape and expression targets: CC0 1.0 (makehumancommunity.org)',
        renderer: 'three.js (MIT)',
        everything_else: 'procedural skin, eyes, strand hair, accessories and lighting written for this simulator',
      },
    };
  }

  function identityCard(opts = {}) {
    return {
      format: 'phygineer-face3d@2',
      made_with: MADE_WITH,
      name: state.identity.name,
      statement: state.identity.statement,
      params: { ...state.params },
      description: describeFace(schema, state.params),
      seed: state.seed,
      task: state.task,
      steps: state.step,
      ...(opts.include_image ? { image: capture({ width: 768, height: 768 }) } : {}),
    };
  }

  function callMethod(method, a = {}) {
    switch (method) {
      case 'describe':
        return describeApi();
      case 'observe':
        return snapshotObs(a);
      case 'reset':
        return reset(a.seed, a.task);
      case 'log':
        return state.log.slice();
      case 'identity_card':
        return identityCard(a);
      case 'units':
        return UNIT_NAMES.slice();
      default:
        return { ok: false, error: `unknown method "${method}"` };
    }
  }

  const sim = Object.freeze({
    describe: describeApi,
    reset: (seed, task) => reset(seed, task),
    observe: (opts) => snapshotObs(opts || {}),
    act: (action) => act(action, 'agent'),
    png: (opts) => Promise.resolve(capture(opts || {})),
    contact_sheet: (opts) => contactSheet(opts || {}),
    log: () => state.log.slice(),
    identity_card: (opts) => identityCard(opts || {}),
    units: () => UNIT_NAMES.slice(),
    made_with: MADE_WITH,
  });
  window.sim = sim;
  window.simulator = sim;
  window.addEventListener('message', (ev) => {
    const msg = ev.data;
    if (!msg || typeof msg !== 'object' || msg.sim_call == null || !ev.source) return;
    const reply = (payload) => ev.source.postMessage({ sim_result: msg.sim_call, ...payload }, '*');
    try {
      const fn = sim[msg.method];
      if (typeof fn !== 'function') throw new Error(`unknown method "${msg.method}"`);
      Promise.resolve(fn(...(Array.isArray(msg.args) ? msg.args : []))).then(
        (result) => reply({ result }),
        (err) => reply({ error: String(err && err.message ? err.message : err) }),
      );
    } catch (err) {
      reply({ error: String(err.message || err) });
    }
  });

  /* ---------------- human UI ---------------- */

  const ui = buildUI({ state, schema, act, reset, snapshotObs, describeApi, identityCard, parseCommand, callMethod, capture, contactSheet, scene });

  // render loop
  const resize = () => {
    const r = canvas.parentElement.getBoundingClientRect();
    scene.resize(Math.max(1, r.width), Math.max(1, r.height));
  };
  new ResizeObserver(resize).observe(canvas.parentElement);
  resize();
  reset(1, 'self_portrait');
  setStatus('Growing hair…');
  settle();
  scene.applyCamera(false);
  scene.needsRender = true;
  let last = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    scene.tick(dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  scene.tick(0);
  if (statusEl) statusEl.remove();
  window.simReady = true;
  window.done = true;
}

/* ======================================================================== */

function buildUI({ state, schema, act, reset, snapshotObs, describeApi, identityCard, parseCommand, callMethod, capture, contactSheet }) {
  const { P, groups } = schema;
  const controls = {};
  const SWATCH = {
    hair_color: PALETTE.hair_color, brow_color: PALETTE.hair_color, beard_color: PALETTE.hair_color,
    iris_color: Object.fromEntries(Object.entries(PALETTE.iris_color).map(([k, v]) => [k, `radial-gradient(${v[1]}, ${v[0]} 70%)`])),
    lipstick: PALETTE.lip_color, eyeshadow: PALETTE.eyeshadow, outfit_color: PALETTE.outfit_color,
    background: Object.fromEntries(Object.entries(PALETTE.background).map(([k, v]) => [k, `linear-gradient(${v[0]}, ${v[1]})`])),
  };
  const GROUP_LABEL = { identity: 'Identity', skin: 'Skin', eyes: 'Eyes', brows: 'Brows', hair: 'Hair', facial_hair: 'Facial hair', makeup: 'Makeup', expression: 'Expression & gaze', accessories: 'Accessories', outfit: 'Outfit', scene: 'Lighting & camera' };

  function control(p) {
    const wrap = document.createElement('div');
    wrap.className = 'control';
    wrap.title = p.description;
    const label = document.createElement('label');
    const nameSpan = document.createElement('span');
    nameSpan.textContent = p.shape ? p.name.replace(/^[a-z]+_/, '').replace(/_/g, ' ') : nice(p.name);
    const val = document.createElement('output');
    label.append(nameSpan, val);
    wrap.append(label);
    if (p.type === 'number') {
      const input = document.createElement('input');
      input.type = 'range';
      input.id = `p-${p.name}`;
      label.htmlFor = input.id;
      input.min = p.min;
      input.max = p.max;
      input.step = p.step || 0.01;
      input.addEventListener('input', () => act({ type: 'set', param: p.name, value: Number(input.value) }, 'human'));
      input.addEventListener('dblclick', () => act({ type: 'set', param: p.name, value: p.default }, 'human'));
      wrap.append(input);
      controls[p.name] = { input, val, p };
    } else if (SWATCH[p.name]) {
      const box = document.createElement('div');
      box.className = 'swatches';
      const buttons = {};
      for (const opt of p.options) {
        const b = document.createElement('button');
        b.type = 'button';
        b.title = nice(opt);
        b.setAttribute('aria-label', `${p.name} ${opt}`);
        const c = SWATCH[p.name][opt];
        b.style.background = c || 'repeating-linear-gradient(45deg, #333 0 3px, #555 3px 6px)';
        if (opt === 'match_hair') b.style.background = 'conic-gradient(#2f2016, #b89062, #7d2f1b, #2f2016)';
        b.addEventListener('click', () => act({ type: 'set', param: p.name, value: opt }, 'human'));
        buttons[opt] = b;
        box.append(b);
      }
      wrap.append(box);
      controls[p.name] = { buttons, val, p };
    } else {
      const sel = document.createElement('select');
      sel.id = `p-${p.name}`;
      label.htmlFor = sel.id;
      for (const opt of p.options) {
        const o = document.createElement('option');
        o.value = opt;
        o.textContent = nice(opt);
        sel.append(o);
      }
      sel.addEventListener('change', () => act({ type: 'set', param: p.name, value: sel.value }, 'human'));
      wrap.append(sel);
      controls[p.name] = { sel, val, p };
    }
    return wrap;
  }

  function group(title, items, open, extraClass) {
    const det = document.createElement('details');
    det.className = `group ${extraClass || ''}`;
    det.open = open;
    const sum = document.createElement('summary');
    sum.textContent = title;
    const body = document.createElement('div');
    body.className = 'group-body';
    det.append(sum, body);
    items.forEach((el) => body.append(el));
    return det;
  }

  const root = $('groups');
  const base = groups.filter((g) => !g.startsWith('shape_'));
  const shapeGroups = groups.filter((g) => g.startsWith('shape_'));
  for (const g of base) {
    const els = P.filter((p) => p.group === g).map(control);
    if (g === 'hair') {
      const rnd = document.createElement('button');
      rnd.className = 'mini';
      rnd.textContent = 'Randomize hair';
      rnd.addEventListener('click', () => act({ type: 'randomize', group: 'hair' }, 'human'));
      els.unshift(rnd);
    }
    root.append(group(GROUP_LABEL[g] || nice(g), els, ['identity', 'expression'].includes(g)));
    if (g === 'identity') {
      const inner = shapeGroups.map((sg) => group(`${nice(sg.slice(6))} (${P.filter((p) => p.group === sg).length})`, P.filter((p) => p.group === sg).map(control), false, 'sub'));
      const tools = document.createElement('div');
      tools.style.cssText = 'display:flex;gap:.4rem;flex-wrap:wrap';
      const b1 = document.createElement('button');
      b1.className = 'mini';
      b1.textContent = 'Randomize shape';
      b1.addEventListener('click', () => act({ type: 'randomize', group: 'shape' }, 'human'));
      const b2 = document.createElement('button');
      b2.className = 'mini';
      b2.textContent = 'Reset shape';
      b2.addEventListener('click', () => act({ type: 'set_many', values: Object.fromEntries(P.filter((p) => p.shape).map((p) => [p.name, 0])) }, 'human'));
      tools.append(b1, b2);
      const hint = document.createElement('p');
      hint.className = 'note';
      hint.textContent = `${P.filter((p) => p.shape).length} anatomical sliders (MakeHuman targets). Double-click a slider to reset it.`;
      root.append(group('Face shape', [hint, tools, ...inner], false));
    }
  }

  // expression quick chips
  const chips = $('expr-chips');
  for (const e of schema.byName.expression.options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = nice(e);
    b.addEventListener('click', () => act({ type: 'set', param: 'expression', value: e }, 'human'));
    chips.append(b);
  }

  function sync() {
    for (const p of P) {
      const c = controls[p.name];
      const v = state.params[p.name];
      if (p.type === 'number') {
        if (Number(c.input.value) !== v) c.input.value = v;
        c.val.textContent = p.step === 1 ? String(v) : v.toFixed(2);
      } else if (c.buttons) {
        for (const [opt, b] of Object.entries(c.buttons)) b.classList.toggle('on', opt === v);
        c.val.textContent = nice(v);
      } else if (c.sel.value !== v) c.sel.value = v;
    }
    chips.querySelectorAll('.chip').forEach((b) => b.classList.toggle('on', b.textContent === nice(state.params.expression)));
    if (document.activeElement !== $('id-name-input')) $('id-name-input').value = state.identity.name;
    if (document.activeElement !== $('id-statement-input')) $('id-statement-input').value = state.identity.statement;
  }

  let pending = 0;
  function update(source, action, result) {
    if (source !== 'system' || action.type === 'reset') appendLog(source, action, result);
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      draw();
    });
  }

  function draw() {
    sync();
    const match = state.task === 'match';
    $('target-card').hidden = !match;
    if (match) {
      $('target-text').textContent = describeFace(schema, state.target);
      const s = similarity(schema, state.params, state.target);
      $('sim-meter').style.width = `${(s * 100).toFixed(1)}%`;
      $('sim-label').textContent = state.done ? `final score ${state.score.toFixed(4)}` : `similarity ${s.toFixed(4)}`;
    }
    const showId = Boolean(state.identity.name || state.identity.statement);
    $('identity').hidden = !showId;
    $('id-name').textContent = state.identity.name;
    $('id-statement').textContent = state.identity.statement;
    $('ep-badge').textContent = `seed ${state.seed} · ${state.task} · step ${state.step}${state.done ? ' · done' : ''}`;
    $('task').value = state.task;
    $('seed').value = state.seed;
    $('obs-step').textContent = `step ${state.step}`;
    $('describe-text').textContent = describeFace(schema, state.params);
    if (!$('tab-agent').hidden) $('sim-state').textContent = JSON.stringify(snapshotObs({ compact: true }), null, 2);
  }

  function appendLog(source, action, result) {
    const box = $('action-log');
    const row = document.createElement('div');
    row.className = source === 'agent' ? 'agent' : '';
    const who = document.createElement('b');
    who.textContent = `${source} `;
    const what = document.createElement('span');
    let text = action.type === 'reset' ? `reset seed=${state.seed} task=${state.task}` : JSON.stringify(action);
    if (text.length > 140) text = `${text.slice(0, 140)}…`;
    what.textContent = text;
    row.append(who, what);
    if (result && !result.ok) {
      const err = document.createElement('div');
      err.className = 'err';
      err.textContent = `  ✗ ${result.error}`;
      row.append(err);
    } else if (result && state.task === 'match' && typeof result.reward === 'number' && result.reward !== 0) {
      const r = document.createElement('span');
      r.textContent = `  reward ${result.reward > 0 ? '+' : ''}${result.reward.toFixed(4)}`;
      row.append(r);
    }
    box.prepend(row);
    while (box.children.length > 150) box.lastChild.remove();
  }

  async function runConsole() {
    const text = $('console-input').value;
    const outEl = $('console-output');
    const lines = text.trim().startsWith('{') || text.trim().startsWith('[') ? [text] : text.split('\n').filter((l) => l.trim());
    let last;
    try {
      for (const line of lines) {
        const a = parseCommand(line);
        if (!a) continue;
        last = a.method ? callMethod(a.method, a) : act(a, 'agent');
      }
    } catch (err) {
      last = { ok: false, error: err.message };
    }
    outEl.textContent = last === undefined ? '—' : JSON.stringify(last, null, 2);
  }

  function download(name, href) {
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    document.body.append(a);
    a.click();
    setTimeout(() => {
      if (href.startsWith('blob:')) URL.revokeObjectURL(href);
      a.remove();
    }, 1000);
  }
  const fileBase = () => (state.identity.name || 'face').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'face';

  $('new-episode').addEventListener('click', () => reset($('seed').value, $('task').value));
  $('task').addEventListener('change', () => reset($('seed').value, $('task').value));
  $('randomize').addEventListener('click', () => act({ type: 'randomize' }, 'human'));
  $('undo').addEventListener('click', () => act({ type: 'undo' }, 'human'));
  $('submit').addEventListener('click', () => act({ type: 'submit' }, 'human'));
  $('export').addEventListener('click', () => {
    const card = identityCard();
    download(`${fileBase()}.json`, URL.createObjectURL(new Blob([JSON.stringify(card, null, 2)], { type: 'application/json' })));
  });
  $('snap').addEventListener('click', () => download(`${fileBase()}.png`, capture({ width: 1024, height: 1024 })));
  $('sheet').addEventListener('click', () => contactSheet({ size: 512 }).then((u) => download(`${fileBase()}-sheet.png`, u)));
  let idTimer = 0;
  const idInput = () => {
    clearTimeout(idTimer);
    idTimer = setTimeout(() => act({ type: 'set_identity', name: $('id-name-input').value, statement: $('id-statement-input').value }, 'human'), 400);
  };
  $('id-name-input').addEventListener('input', idInput);
  $('id-statement-input').addEventListener('input', idInput);
  $('say-btn').addEventListener('click', () => act({ type: 'speak', text: $('say-input').value }, 'human'));
  $('say-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') act({ type: 'speak', text: $('say-input').value }, 'human');
  });
  $('console-run').addEventListener('click', runConsole);
  $('console-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) runConsole();
  });
  $('console-describe').addEventListener('click', () => {
    $('console-output').textContent = JSON.stringify(describeApi(), null, 2);
  });
  $('console-observe').addEventListener('click', () => {
    $('console-output').textContent = JSON.stringify(snapshotObs(), null, 2);
  });
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('on', b === btn));
      document.querySelectorAll('.tab').forEach((t) => {
        t.hidden = t.id !== btn.dataset.tab;
      });
      draw();
    });
  });
  return { update };
}

main().catch((err) => {
  console.error(err);
  setStatus(`Could not start: ${err.message}`);
});
