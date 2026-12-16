// Face Designer 3D: a character creator for language models. Designed and built by Claude (Anthropic).
import { Vector2, Vector3, MOUSE, TOUCH } from 'three';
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
    undo: [], redo: [], log: [], identity: { name: '', statement: '' }, lastError: null, versions: [], nextVersion: 1,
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
    scene.setFadeGradient(a, b);
    $('stage-bg').style.background = `radial-gradient(120% 90% at 50% 35%, ${a}, ${b})`;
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
    o.history = { undo: state.undo.length, redo: state.redo.length, versions: state.versions.length };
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

  function applyValues(values, warnings, errors, base = state.params) {
    const next = { ...base };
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
  const TYPES = ['set', 'set_many', 'randomize', 'reset_face', 'undo', 'redo', 'import', 'save_version', 'restore_version', 'delete_version', 'set_identity', 'submit', 'set_units', 'look_at', 'speak', 'orbit', 'pan', 'recenter', 'idle'];
  const LIVE_TYPES = ['set_identity', 'save_version', 'delete_version', 'set_units', 'look_at', 'speak', 'orbit', 'pan', 'recenter', 'idle'];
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
    if (['undo', 'redo', 'submit', 'reset_face'].includes(cmd)) return { type: cmd };
    if (cmd === 'save') return { type: 'save_version', name: rest || undefined };
    if (cmd === 'restore') return { type: 'restore_version', version: rest };
    if (cmd === 'delete_version') return { type: 'delete_version', version: rest };
    if (cmd === 'versions') return { method: 'versions' };
    if (cmd === 'import') return { type: 'import', card: JSON.parse(rest || 'null') };
    if (cmd === 'expression' && parts[1]) return { type: 'set', param: 'expression', value: parts[1] };
    if (['camera', 'lighting', 'background', 'hair_style', 'glasses'].includes(cmd) && parts[1]) return { type: 'set', param: cmd, value: parts[1] };
    if (cmd === 'speak' || cmd === 'say') return { type: 'speak', text: rest };
    if (cmd === 'look') return { type: 'look_at', x: Number(parts[1]), y: Number(parts[2] ?? 0) };
    if (cmd === 'units') return { type: 'set_units', units: JSON.parse(rest || '{}') };
    if (cmd === 'orbit') return { type: 'orbit', yaw: Number(parts[1]), pitch: Number(parts[2] ?? 0), distance: parts[3] != null ? Number(parts[3]) : undefined };
    if (cmd === 'idle') return { type: 'idle', on: parts[1] !== 'off' };
    if (cmd === 'pan') return { type: 'pan', x: Number(parts[1] ?? 0), y: Number(parts[2] ?? 0) };
    if (cmd === 'recenter' || cmd === 'center') return { type: 'recenter' };
    throw new Error(`could not parse "${t}". Try: set <param> <value> · expression <name> · speak <text> · look <x> <y> · randomize [group] · undo · redo · save [name] · restore <id|name> · import <json> · submit · observe · describe · reset <seed> <task> · or a JSON action`);
  }

  // a stored version, found by numeric id or by name (latest with that name wins)
  function findVersion(ref) {
    if (ref == null || ref === '') return null;
    const n = Number(ref);
    if (Number.isInteger(n) && String(ref).trim() !== '') {
      const byId = state.versions.find((v) => v.id === n);
      if (byId) return byId;
    }
    const name = String(ref).trim().toLowerCase();
    return state.versions.slice().reverse().find((v) => v.name.toLowerCase() === name) || null;
  }
  const versionInfo = (v) => ({ id: v.id, name: v.name, saved_at: v.saved_at, step: v.step, ...(v.identity.name ? { identity_name: v.identity.name } : {}) });

  // accept an exported card (phygineer-face3d@2, phygineer-face@1), {params}, or a bare params object
  function readCard(raw, warnings, errors) {
    let card = raw;
    if (typeof card === 'string') {
      try { card = JSON.parse(card); } catch (err) { errors.push(`import: not valid JSON (${err.message})`); return null; }
    }
    if (!card || typeof card !== 'object' || Array.isArray(card)) { errors.push('import needs "card": an exported face JSON object, or "params": { param: value }'); return null; }
    if (card.format && !/^phygineer-face(3d)?@\d+$/.test(card.format)) warnings.push(`import: unknown format "${card.format}"; reading it as best effort`);
    if (card.format && /^phygineer-face@1$/.test(card.format)) warnings.push('import: this is a 2D Face Designer v1 card; only parameters that also exist in 3D are applied');
    const src = card.params && typeof card.params === 'object' ? card.params : card.format ? {} : card;
    const values = {};
    const skipped = [];
    for (const [k, v] of Object.entries(src)) {
      if (BY_NAME[k]) values[k] = v;
      else skipped.push(k);
    }
    if (skipped.length) warnings.push(`import: skipped ${skipped.length} unknown parameter(s): ${skipped.slice(0, 12).join(', ')}${skipped.length > 12 ? ', …' : ''}`);
    const errs = [];
    const next = applyValues(values, warnings, errs, card.format ? defaults() : state.params);
    if (errs.length) warnings.push(...errs.map((e) => `import: ${e} (kept current value)`));
    if (!Object.keys(values).length && !card.name && !card.statement && !Array.isArray(card.versions)) { errors.push('import: no known parameters found'); return null; }
    return { next, card };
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
          state.redo.push({ ...state.params });
          state.params = state.undo.pop();
          state.step += 1;
        }
        break;
      case 'redo':
        if (!state.redo.length) errors.push('nothing to redo');
        else {
          state.undo.push({ ...state.params });
          state.params = state.redo.pop();
          state.step += 1;
        }
        break;
      case 'import': {
        const r = readCard(action.card ?? (action.params ? { params: action.params } : null), warnings, errors);
        if (r) {
          next = r.next;
          const c = r.card;
          if (c.name != null || c.statement != null) {
            state.identity.name = String(c.name ?? '').slice(0, 40);
            state.identity.statement = String(c.statement ?? '').slice(0, 280);
          }
          if (Array.isArray(c.versions)) {
            let added = 0;
            for (const v of c.versions.slice(0, 100)) {
              if (!v || typeof v.params !== 'object') continue;
              if (state.versions.some((x) => x.name === String(v.name) && x.saved_at === v.saved_at)) continue;
              const params = defaults();
              for (const [k, val] of Object.entries(v.params)) {
                const r = BY_NAME[k] ? coerce(BY_NAME[k], val) : null;
                if (r && !r.error) params[k] = r.value;
              }
              state.versions.push({ id: state.nextVersion++, name: String(v.name || `imported ${added + 1}`).slice(0, 60), saved_at: v.saved_at || new Date().toISOString(), step: v.step ?? 0, params, identity: { name: String(v.identity?.name ?? '').slice(0, 40), statement: String(v.identity?.statement ?? '').slice(0, 280) } });
              added += 1;
            }
            if (added) extra.versions_imported = added;
          }
        }
        break;
      }
      case 'save_version': {
        if (state.versions.length >= 100) { errors.push('at most 100 versions; delete_version some first'); break; }
        const id = state.nextVersion++;
        const v = { id, name: String(action.name || `v${id}`).slice(0, 60), saved_at: new Date().toISOString(), step: state.step, params: { ...state.params }, identity: { ...state.identity } };
        state.versions.push(v);
        extra.version = versionInfo(v);
        state.step += 1;
        break;
      }
      case 'restore_version': {
        const ref = action.version ?? action.id ?? action.name;
        const v = findVersion(ref);
        if (!v) errors.push(state.versions.length ? `no version "${ref}"; saved: ${state.versions.map((x) => `${x.id} ${x.name}`).join(', ')}` : 'no saved versions; use save_version first');
        else {
          next = { ...v.params };
          state.identity = { ...v.identity };
          extra.version = versionInfo(v);
        }
        break;
      }
      case 'delete_version': {
        const ref = action.version ?? action.id ?? action.name;
        const v = findVersion(ref);
        if (!v) errors.push(`no version "${ref}"`);
        else {
          state.versions = state.versions.filter((x) => x !== v);
          extra.deleted = versionInfo(v);
          state.step += 1;
        }
        break;
      }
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
      case 'pan': {
        const x = Number(action.x ?? 0);
        const y = Number(action.y ?? 0);
        if (![x, y].every(Number.isFinite)) errors.push('pan needs numbers x and y (head heights: 1 moves the view by about one head)');
        else {
          panBy(x, y);
          state.step += 1;
        }
        break;
      }
      case 'recenter':
        scene.applyCamera(true);
        state.step += 1;
        break;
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
        state.redo = [];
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
    Object.assign(state, { seed: s, task: t, step: 0, done: false, score: null, undo: [], redo: [], log: [], lastError: null, identity: { name: '', statement: '' } });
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
    scene.startCamAnim(c.clone().add({ x: Math.sin(yaw) * Math.cos(p) * d, y: Math.sin(p) * d, z: Math.cos(yaw) * Math.cos(p) * d }), c);
  }

  /** Move camera and target together in the view plane; x right, y up, in head heights (~2.4 units). */
  function panBy(x, y) {
    const cam = scene.camera;
    cam.updateMatrixWorld();
    const right = new Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const d = right.multiplyScalar(-Math.max(-3, Math.min(3, x)) * 2.4).add(up.multiplyScalar(-Math.max(-3, Math.min(3, y)) * 2.4));
    scene.startCamAnim(cam.position.clone().add(d), scene.controls.target.clone().add(d));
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
    g.drawImage(r.domElement, 0, 0, w, h);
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
        javascript: 'window.sim.describe() · reset(seed, task) · observe(opts) · act(action) · png(opts) → Promise<dataURL> · contact_sheet() → Promise<dataURL> · log() · identity_card(opts) · units() · versions()',
        post_message: 'From a parent frame send {sim_call: <id>, method: "act", args: [action]}; the frame replies {sim_result: <id>, result} or {sim_result: <id>, error}. Promise results are awaited.',
        dom: 'Type commands into #console-input and click #console-run; read #console-output and #sim-state (live observation JSON).',
        text_commands: ['set <param> <value>', 'expression <name>', 'speak <text>', 'look <x> <y>', 'units {"mouth-corner-puller":0.8}', 'orbit <yaw> <pitch> [distance]', 'pan <x> <y>', 'recenter', 'camera <preset>', 'lighting <preset>', 'randomize [group|shape|all]', 'undo', 'redo', 'save [name]', 'restore <id|name>', 'delete_version <id|name>', 'versions', 'import <card json>', 'reset_face', 'name <text>', 'statement <text>', 'submit', 'idle on|off', 'observe', 'describe', 'reset <seed> <task>'],
      },
      tasks: TASKS,
      actions: [
        { type: 'set', fields: { param: 'string', value: 'number|string' }, example: { type: 'set', param: 'iris_color', value: 'green' } },
        { type: 'set_many', fields: { values: 'object' }, example: { type: 'set_many', values: { hair_style: 'long_wavy', age: 34, nose_hump: 0.4 } } },
        { type: 'randomize', fields: { group: `optional: ${GROUPS.join(' | ')} | shape | all` }, example: { type: 'randomize', group: 'hair' } },
        { type: 'reset_face', fields: {}, example: { type: 'reset_face' } },
        { type: 'undo', fields: {}, example: { type: 'undo' } },
        { type: 'redo', fields: {}, note: 'Re-applies the last undone change; any new change clears the redo stack.', example: { type: 'redo' } },
        { type: 'import', fields: { card: 'an exported face card object or JSON string (identity_card() / Export JSON)', params: 'or a plain { param: value } object' }, note: 'Applies known parameters (unknown ones are skipped with a warning), restores name and statement and any saved versions in the card. Undoable.', example: { type: 'import', params: { hair_style: 'bob', iris_color: 'green' } } },
        { type: 'save_version', fields: { name: 'optional string <= 60' }, note: 'Snapshots the current parameters and identity. Versions survive reset() for this page session and travel inside exported cards.', example: { type: 'save_version', name: 'before the haircut' } },
        { type: 'restore_version', fields: { version: 'id or name' }, note: 'Undoable.', example: { type: 'restore_version', version: 1 } },
        { type: 'delete_version', fields: { version: 'id or name' }, example: { type: 'delete_version', version: 'before the haircut' } },
        { type: 'set_identity', fields: { name: 'string <= 40', statement: 'string <= 280' }, example: { type: 'set_identity', name: 'Quill', statement: 'Calm, curious, a little amused.' } },
        { type: 'submit', fields: {}, example: { type: 'submit' } },
        { type: 'set_units', fields: { units: `object of 0..1 weights over: ${UNIT_NAMES.join(', ')}` }, note: 'Fine-grained facial action units; overrides the expression preset until expression is set again.', example: { type: 'set_units', units: { 'mouth-corner-puller': 0.6, 'eyebrows-left-up': 0.8 } } },
        { type: 'look_at', fields: { x: '-1..1 (left..right)', y: '-1..1 (down..up)' }, example: { type: 'look_at', x: 0.3, y: 0.1 } },
        { type: 'speak', fields: { text: 'string <= 2000' }, note: 'Lip-sync animation; returns duration_ms. Nothing is spoken aloud.', example: { type: 'speak', text: 'Hello, I am glad to meet you.' } },
        { type: 'orbit', fields: { yaw: 'radians', pitch: 'radians', distance: 'optional 4..18' }, example: { type: 'orbit', yaw: 0.6, pitch: 0.1 } },
        { type: 'pan', fields: { x: 'head heights, + moves the face right', y: 'head heights, + moves the face up' }, note: 'Slides the view without rotating it.', example: { type: 'pan', x: 0, y: -0.2 } },
        { type: 'recenter', fields: {}, note: 'Back to the current camera preset, framed on the face.', example: { type: 'recenter' } },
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
        history: '{undo, redo, versions}: how many steps can be undone and redone, and how many versions are saved',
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
      ...(state.versions.length && opts.versions !== false ? { versions: state.versions.map((v) => ({ id: v.id, name: v.name, saved_at: v.saved_at, step: v.step, identity: v.identity, params: v.params })) } : {}),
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
      case 'versions':
        return state.versions.map(versionInfo);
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
    versions: () => state.versions.map(versionInfo),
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

  // view tools: rotate / pan / re-center
  const setTool = (pan) => {
    scene.controls.mouseButtons.LEFT = pan ? MOUSE.PAN : MOUSE.ROTATE;
    scene.controls.touches.ONE = pan ? TOUCH.PAN : TOUCH.ROTATE;
    $('tool-pan').classList.toggle('on', pan);
    $('tool-orbit').classList.toggle('on', !pan);
    $('tool-pan').setAttribute('aria-pressed', String(pan));
    $('tool-orbit').setAttribute('aria-pressed', String(!pan));
    $('face').classList.toggle('panning', pan);
  };
  scene.controls.screenSpacePanning = true;
  scene.controls.keyPanSpeed = 14;
  canvas.tabIndex = 0; // arrow keys pan once the view has focus, without hijacking inputs
  scene.controls.listenToKeyEvents(canvas);
  $('tool-orbit').addEventListener('click', () => setTool(false));
  $('tool-pan').addEventListener('click', () => setTool(true));
  $('tool-center').addEventListener('click', () => act({ type: 'recenter' }, 'human'));
  $('tool-dice').addEventListener('click', () => act({ type: 'randomize' }, 'human'));
  window.addEventListener('keydown', (e) => {
    if ((e.key === 'r' || e.key === 'R') && !e.metaKey && !e.ctrlKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) act({ type: 'randomize' }, 'human');
  });
  canvas.addEventListener('dblclick', () => act({ type: 'recenter' }, 'human'));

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
  let toastTimer = 0;
  function toast(text, bad) {
    const el = $('toast');
    el.textContent = text;
    el.classList.toggle('bad', Boolean(bad));
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, bad ? 5000 : 2600);
  }
  function update(source, action, result) {
    if (source !== 'system' || action.type === 'reset') appendLog(source, action, result);
    if (source === 'human' && result) {
      const t = action.type;
      if (!result.ok) toast(result.error, true);
      else if (t === 'import') toast(`Imported${state.identity.name ? ` “${state.identity.name}”` : ''}${result.versions_imported ? ` with ${result.versions_imported} version(s)` : ''}${result.warnings ? ` · ${result.warnings.length} note(s): ${result.warnings[0]}` : ''}`);
      else if (t === 'save_version') toast(`Saved version “${result.version.name}”`);
      else if (t === 'restore_version') toast(`Restored “${result.version.name}” (undo to go back)`);
    }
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
    $('undo').disabled = !state.undo.length;
    $('redo').disabled = !state.redo.length;
    const vl = $('ver-list');
    const sig = JSON.stringify(state.versions.map((v) => [v.id, v.name]));
    if (vl.dataset.sig !== sig) {
      vl.dataset.sig = sig;
      vl.replaceChildren(...state.versions.slice().reverse().map((v) => {
        const li = document.createElement('li');
        const n = document.createElement('span');
        n.className = 'vn';
        n.textContent = v.name;
        n.title = `${v.name}${v.identity.name ? ` · ${v.identity.name}` : ''} · saved ${new Date(v.saved_at).toLocaleString()}`;
        const t = document.createElement('span');
        t.className = 'vt';
        t.textContent = `#${v.id}`;
        const r = document.createElement('button');
        r.className = 'mini';
        r.textContent = 'Restore';
        r.dataset.ver = v.id;
        const d = document.createElement('button');
        d.className = 'mini';
        d.textContent = '✕';
        d.title = 'Delete version';
        d.setAttribute('aria-label', `Delete version ${v.name}`);
        d.dataset.ver = v.id;
        d.dataset.op = 'del';
        li.append(n, t, r, d);
        return li;
      }));
    }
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
  $('redo').addEventListener('click', () => act({ type: 'redo' }, 'human'));
  const importText = (text) => {
    let card;
    try {
      card = JSON.parse(text);
    } catch (err) {
      return act({ type: 'import', card: text }, 'human');
    }
    return act({ type: 'import', card }, 'human');
  };
  const importFile = (file) => {
    if (!file) return;
    if (file.size > 5e6) return act({ type: 'import', card: 'file too large' }, 'human');
    file.text().then(importText);
  };
  $('import').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', (e) => {
    importFile(e.target.files[0]);
    e.target.value = '';
  });
  const stage = $('face');
  stage.addEventListener('dragover', (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    stage.classList.add('dropping');
  });
  stage.addEventListener('dragleave', () => stage.classList.remove('dropping'));
  stage.addEventListener('drop', (e) => {
    e.preventDefault();
    stage.classList.remove('dropping');
    importFile(e.dataTransfer?.files?.[0]);
  });
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) act({ type: 'undo' }, 'human');
    else if ((k === 'z' && e.shiftKey) || k === 'y') act({ type: 'redo' }, 'human');
    else return;
    e.preventDefault();
  });
  const saveVersion = () => {
    act({ type: 'save_version', name: $('ver-name').value.trim() || undefined }, 'human');
    $('ver-name').value = '';
  };
  $('ver-save').addEventListener('click', saveVersion);
  $('ver-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveVersion();
  });
  $('ver-list').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-ver]');
    if (!b) return;
    const id = Number(b.dataset.ver);
    act({ type: b.dataset.op === 'del' ? 'delete_version' : 'restore_version', version: id }, 'human');
  });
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
