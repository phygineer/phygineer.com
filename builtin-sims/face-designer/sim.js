/*
 * The designing session: settings with undo, tasks, saved versions, and the commands agents use.
 *   const sim = createSim({ stage, changed(source, action, result) });
 * Needs no page, so the rules can be tested with a stand-in stage.
 */
(function () {
  'use strict';
  const { P, byName, groups, defaults, rng, randomize, upgrade, describe, similarity, UNITS, EXPRESSIONS } = Face;
  const TASKS = {
    self_portrait: 'Design the face you would want to have as an AI model. When it feels right, set_identity with a name and a short statement about why, then submit. Expression, gaze and speech stay live after submit.',
    free: 'Start from a seeded random character and design anything. submit ends the episode.',
    match: 'A seeded target is described only in words (target_description). Change settings to match it. Each action returns the change in similarity as reward; submit returns the final score from 0 to 1.',
  };
  const LIVE = ['set_identity', 'save_version', 'delete_version', 'set_units', 'look_at', 'speak', 'orbit', 'pan', 'recenter', 'idle'], LIVE_PARAMS = ['expression', 'expression_intensity', 'gaze_x', 'gaze_y', 'camera', 'lighting', 'background'], TYPES = ['set', 'set_many', 'randomize', 'reset_face', 'undo', 'redo', 'import', 'restore_version', 'submit', ...LIVE];
  const r4 = (v) => Math.round(v * 1e4) / 1e4, compact = (p) => { const d = defaults(); return Object.fromEntries(Object.entries(p).filter(([k, v]) => v !== d[k])); };
  // Group names of the earlier version still work.
  const GROUPS = { identity: 'face', shape: 'face', skin: 'face', brows: 'eyes', makeup: 'mouth', facial_hair: 'hair', accessories: 'extras' };

  function createSim({ stage, changed = () => {} }) {
    const state = { seed: 1, task: 'free', step: 0, done: false, score: null, params: defaults(), target: null, undo: [], redo: [], log: [], identity: { name: '', statement: '' }, lastError: null, versions: [], nextVersion: 1 };
    let dice = rng(1);
    const show = () => stage.set(state.params);
    function observe(o = {}) {
      const out = { episode: { seed: state.seed, task: state.task, step: state.step, done: state.done }, instructions: TASKS[state.task], params: o.compact ? compact(state.params) : { ...state.params }, description: describe(state.params) };
      if (stage.custom) out.expression_units = { ...stage.custom }; if (state.task === 'self_portrait' || state.identity.name || state.identity.statement) out.identity = { ...state.identity };
      if (state.task === 'match') { out.task = { target_description: describe(state.target), similarity: r4(similarity(state.params, state.target)) }; if (state.done) out.task.target_params = { ...state.target }; }
      if (state.done && state.score != null) out.final_score = state.score; if (state.lastError) out.last_error = state.lastError; out.history = { undo: state.undo.length, redo: state.redo.length, versions: state.versions.length }; if (o.include_image) out.image = png({ width: o.width || 512, height: o.height || 512, camera: o.camera }); return out;
    }
    const png = (o) => stage.picture(o).toDataURL('image/png');
    function coerce(d, value) {
      if (d.type === 'number') { const v = typeof value === 'string' && value.trim() ? Number(value) : value; if (typeof v !== 'number' || !Number.isFinite(v)) return { error: `${d.name} must be a number from ${d.min} to ${d.max}` }; const c = Math.max(d.min, Math.min(d.max, v)); return { value: d.step === 1 ? Math.round(c) : r4(c), warning: c !== v ? `${d.name} clamped to ${c}` : null }; }
      const s = String(value).trim().toLowerCase().replace(/[\s-]+/g, '_'); return d.options.includes(s) ? { value: s } : { error: `${d.name} must be one of: ${d.options.join(', ')}` };
    }
    function apply(values, warnings, errors, base = state.params) {
      const next = { ...base };
      for (const [k, v] of Object.entries(values || {})) { const d = byName[k]; if (!d) { const near = P.filter((q) => q.name.includes(k) || k.includes(q.name)).slice(0, 4).map((q) => q.name); errors.push(`unknown setting "${k}"${near.length ? ` (did you mean ${near.join(', ')}?)` : ''}; call describe for the list`); continue; } const r = coerce(d, v); if (r.error) errors.push(r.error); else { next[k] = r.value; if (r.warning) warnings.push(r.warning); } }
      return next;
    }
    function parse(text) {
      const t = String(text).trim(); if (!t) return null; if (/^[{[]/.test(t)) return JSON.parse(t); const w = t.split(/\s+/), cmd = w[0].toLowerCase(), rest = t.slice(w[0].length).trim();
      if (cmd === 'set' && w.length > 2) return { type: 'set', param: w[1], value: w.slice(2).join(' ') }; if (cmd === 'randomize') return { type: 'randomize', group: w[1] }; if (cmd === 'name' || cmd === 'statement') return { type: 'set_identity', [cmd]: rest }; if (cmd === 'reset') return { method: 'reset', seed: w[1] != null ? Number(w[1]) : undefined, task: w[2] };
      if (['observe', 'describe', 'log', 'versions'].includes(cmd)) return { method: cmd }; if (['undo', 'redo', 'submit', 'reset_face', 'recenter'].includes(cmd)) return { type: cmd }; if (cmd === 'save') return { type: 'save_version', name: rest || undefined }; if (cmd === 'restore' || cmd === 'delete_version') return { type: cmd === 'restore' ? 'restore_version' : cmd, version: rest }; if (cmd === 'import') return { type: 'import', card: JSON.parse(rest || 'null') };
      if (cmd === 'speak' || cmd === 'say') return { type: 'speak', text: rest }; if (cmd === 'look') return { type: 'look_at', x: Number(w[1]), y: Number(w[2] ?? 0) }; if (cmd === 'units') return { type: 'set_units', units: JSON.parse(rest || '{}') }; if (cmd === 'orbit') return { type: 'orbit', yaw: Number(w[1]), pitch: Number(w[2] ?? 0), distance: w[3] != null ? Number(w[3]) : undefined }; if (cmd === 'pan') return { type: 'pan', x: Number(w[1] ?? 0), y: Number(w[2] ?? 0) }; if (cmd === 'idle') return { type: 'idle', on: w[1] !== 'off' }; if (byName[cmd] && w[1]) return { type: 'set', param: cmd, value: w.slice(1).join(' ') };
      throw new Error(`Could not read "${t}". Try: set <setting> <value>, expression <name>, speak <text>, look <x> <y>, randomize [group], undo, redo, save [name], restore <name>, submit, observe, describe, reset <seed> <task>, or a JSON action`);
    }
    function version(ref) { if (ref == null || ref === '') return null; const n = Number(ref), byId = state.versions.find((v) => v.id === n), name = String(ref).trim().toLowerCase(); return byId || state.versions.slice().reverse().find((v) => v.name.toLowerCase() === name) || null; }
    const info = (v) => ({ id: v.id, name: v.name, saved_at: v.saved_at, step: v.step, ...(v.identity.name ? { identity_name: v.identity.name } : {}) }), clean = (p) => { const out = defaults(); for (const [k, v] of Object.entries(upgrade(p))) { const r = byName[k] ? coerce(byName[k], v) : null; if (r && !r.error) out[k] = r.value; } return out; };
    const identity = (c) => ({ name: String(c?.name ?? '').slice(0, 40), statement: String(c?.statement ?? '').slice(0, 280) });
    function readCard(raw, warnings, errors) {
      let card = raw; if (typeof card === 'string') try { card = JSON.parse(card); } catch (e) { errors.push(`import: not valid JSON (${e.message})`); return null; } if (!card || typeof card !== 'object' || Array.isArray(card)) { errors.push('import needs "card": a saved face, or "params": { setting: value }'); return null; }
      const src = card.params && typeof card.params === 'object' ? card.params : card.format ? {} : card, old = Face.isOld(src), up = upgrade(src), known = Object.fromEntries(Object.entries(up).filter(([k]) => byName[k])); if (old) warnings.push('This face was made with the earlier, realistic version. It now has the closest matching look.'); else { const skipped = Object.keys(up).filter((k) => !byName[k] && !['format', 'name', 'statement', 'versions', 'params'].includes(k)); if (skipped.length) warnings.push(`import: skipped ${skipped.length} unknown setting(s): ${skipped.slice(0, 10).join(', ')}`); }
      if (!Object.keys(known).length && !card.name && !Array.isArray(card.versions)) { errors.push('import: no known settings found'); return null; } const errs = [], next = apply(known, warnings, errs, card.format || old ? defaults() : state.params); warnings.push(...errs.map((e) => `import: ${e} (kept)`)); return { next, card };
    }
    function act(action, source = 'agent') {
      if (typeof action === 'string') try { action = parse(action); } catch (e) { return finish(source, { type: 'invalid' }, { ok: false, error: e.message }); }
      if (!action || typeof action !== 'object') return finish(source, { type: 'invalid' }, { ok: false, error: 'action must be an object or a command' });
      if (Array.isArray(action)) { const rs = action.map((a) => act(a, source)); return { ok: rs.every((r) => r.ok), results: rs.map(({ observation, ...r }) => r), observation: observe({ compact: true }) }; }
      if (action.method) return call(action.method, action); if (!TYPES.includes(action.type)) return finish(source, action, { ok: false, error: `unknown action type "${action.type}". Types: ${TYPES.join(', ')}` });
      const warnings = [], errors = [], extra = {}, before = state.target ? similarity(state.params, state.target) : 0, liveSet = (action.type === 'set' && LIVE_PARAMS.includes(action.param)) || (action.type === 'set_many' && action.values && Object.keys(action.values).every((k) => LIVE_PARAMS.includes(k)));
      if (state.done && !LIVE.includes(action.type) && !liveSet) return finish(source, action, { ok: false, error: `The episode is over; only ${LIVE.join(', ')} and ${LIVE_PARAMS.join(', ')} still work. Call reset for a new one.` });
      let next = null; const num = (...v) => v.every(Number.isFinite);
      switch (action.type) {
        case 'set': if (!action.param) errors.push('set needs "param" and "value"'); else next = apply({ [action.param]: action.value }, warnings, errors); break;
        case 'set_many': if (!action.values || typeof action.values !== 'object') errors.push('set_many needs "values": { setting: value }'); else next = apply(action.values, warnings, errors); break;
        case 'randomize': { let g = action.groups || (action.group && action.group !== 'all' ? [action.group] : null); if (g) { g = g.map((x) => GROUPS[x] || x); const bad = g.find((x) => !groups.includes(x)); if (bad) { errors.push(`unknown group "${bad}"; groups: ${groups.join(', ')}, all`); break; } } next = randomize(dice, state.params, g); if (!g) next.camera = state.params.camera; break; }
        case 'reset_face': next = defaults(); break;
        case 'undo': case 'redo': { const [from, to] = action.type === 'undo' ? [state.undo, state.redo] : [state.redo, state.undo]; if (!from.length) errors.push(`nothing to ${action.type}`); else { to.push({ ...state.params }); state.params = from.pop(); state.step++; } break; }
        case 'import': { const r = readCard(action.card ?? (action.params ? { params: action.params } : null), warnings, errors); if (!r) break; next = r.next; if (r.card.name != null || r.card.statement != null) state.identity = identity(r.card); let n = 0; for (const v of (Array.isArray(r.card.versions) ? r.card.versions : []).slice(0, 100)) { if (!v || typeof v.params !== 'object' || state.versions.some((x) => x.name === String(v.name) && x.saved_at === v.saved_at)) continue; state.versions.push({ id: state.nextVersion++, name: String(v.name || `version ${++n}`).slice(0, 60), saved_at: v.saved_at || new Date().toISOString(), step: v.step ?? 0, params: clean(v.params), identity: identity(v.identity) }); n++; } if (n) extra.versions_imported = n; break; }
        case 'save_version': { if (state.versions.length >= 100) { errors.push('at most 100 versions; delete some first'); break; } const id = state.nextVersion++, v = { id, name: String(action.name || `Version ${id}`).slice(0, 60), saved_at: new Date().toISOString(), step: state.step, params: { ...state.params }, identity: { ...state.identity } }; state.versions.push(v); extra.version = info(v); state.step++; break; }
        case 'restore_version': case 'delete_version': { const v = version(action.version ?? action.id ?? action.name); if (!v) errors.push(`no version "${action.version ?? action.id ?? action.name}"${state.versions.length ? `; saved: ${state.versions.map((x) => `${x.id} ${x.name}`).join(', ')}` : ''}`); else if (action.type === 'restore_version') { next = { ...v.params }; state.identity = { ...v.identity }; extra.version = info(v); } else { state.versions = state.versions.filter((x) => x !== v); extra.deleted = info(v); state.step++; } break; }
        case 'set_identity': if (action.name == null && action.statement == null) errors.push('set_identity needs "name" or "statement"'); else { state.identity = identity({ ...state.identity, ...Object.fromEntries(Object.entries(action).filter(([k, v]) => v != null && k !== 'type')) }); state.step++; } break;
        case 'set_units': { const u = action.units, out = {}; if (!u || typeof u !== 'object') { errors.push(`set_units needs "units": { unit: 0 to 1 }. Units: ${UNITS.join(', ')}`); break; } for (const [k, v] of Object.entries(u)) if (!UNITS.includes(k)) errors.push(`unknown unit "${k}"; units: ${UNITS.join(', ')}`); else if (!num(v)) errors.push(`${k} needs a number from 0 to 1`); else out[k] = Face.clamp(v); if (!errors.length) { stage.custom = out; state.step++; } break; }
        case 'look_at': { const x = Number(action.x), y = Number(action.y ?? 0); if (!num(x, y)) errors.push('look_at needs numbers x and y from -1 to 1'); else next = apply({ gaze_x: x, gaze_y: y }, warnings, errors); break; }
        case 'speak': { const text = String(action.text ?? '').trim(); if (!text) errors.push('speak needs "text"'); else { extra.duration_ms = stage.speak(text); if (text.length > 2000) warnings.push('text cut to 2000 characters'); state.step++; } break; }
        case 'orbit': { const y = Number(action.yaw ?? 0), q = Number(action.pitch ?? 0), d = action.distance == null ? undefined : Number(action.distance); if (!num(y, q, d ?? 0)) errors.push('orbit needs numbers yaw and pitch in radians, and an optional distance from 4 to 18'); else { stage.orbit(y, q, d); state.step++; } break; }
        case 'pan': { const x = Number(action.x ?? 0), y = Number(action.y ?? 0); if (!num(x, y)) errors.push('pan needs numbers x and y'); else { stage.pan(x, y); state.step++; } break; }
        case 'recenter': stage.view(state.params.camera); state.step++; break;
        case 'idle': stage.idle = action.on !== false; state.step++; break;
        case 'submit': state.done = true; state.step++; if (state.target) state.score = r4(similarity(state.params, state.target)); if (state.task === 'self_portrait' && !state.identity.name) warnings.push('submitted without a name; set_identity still works'); break;
        default:
      }
      if (next && (!errors.length || action.type === 'set_many')) { if (P.some((d) => next[d.name] !== state.params[d.name])) { if (!(action.join && state.joined === action.join)) state.undo.push({ ...state.params }); state.joined = action.join; if (state.undo.length > 200) state.undo.shift(); state.redo = []; state.params = next; if ('expression' in (action.values || {}) || action.param === 'expression') stage.custom = null; } state.step++; }
      const after = state.target ? similarity(state.params, state.target) : 0;
      return finish(source, action, { ok: !errors.length, error: errors.length ? errors.join('; ') : undefined, warnings: warnings.length ? warnings : undefined, reward: state.target ? (action.type === 'submit' ? state.score : r4(after - before)) : 0, done: state.done, ...extra });
    }
    function finish(source, action, result) { state.lastError = result.ok ? null : result.error; state.log.push({ step: state.step, source, action, ok: result.ok, error: result.error, reward: result.reward }); if (state.log.length > 1000) state.log.shift(); show(); if (source === 'agent') result.observation = observe({ compact: true }); changed(source, action, result); return result; }
    function reset(seed, task) {
      const s = seed == null || seed === '' || Number.isNaN(Number(seed)) ? state.seed : Math.floor(Math.abs(Number(seed))), t = task ? (TASKS[task] ? task : null) : state.task; if (!t) return { ok: false, error: `unknown task "${task}"; tasks: ${Object.keys(TASKS).join(', ')}` };
      Object.assign(state, { seed: s, task: t, step: 0, done: false, score: null, undo: [], redo: [], log: [], lastError: null, identity: { name: '', statement: '' }, target: t === 'match' ? randomize(rng(s + 1000), defaults()) : null, params: t === 'free' ? randomize(rng(s), defaults()) : defaults() }); dice = rng(s * 2654435761 + 17); stage.custom = null; show(); changed('system', { type: 'reset' }, null); return { ok: true, observation: observe({ compact: true }) };
    }
    const card = (o = {}) => ({ format: 'phygineer-face3d@3', name: state.identity.name, statement: state.identity.statement, params: { ...state.params }, description: describe(state.params), seed: state.seed, task: state.task, steps: state.step, ...(state.versions.length && o.versions !== false ? { versions: state.versions.map((v) => ({ ...v })) } : {}), ...(o.include_image ? { image: png({}) } : {}) });
    async function sheet({ size = 320 } = {}) { const s = Math.round(Face.clamp(size, 128, 768)), out = document.createElement('canvas'), g = out.getContext('2d'); out.width = out.height = s * 2; ['portrait', 'three_quarter_left', 'profile_right', 'bust'].forEach((camera, i) => g.drawImage(stage.picture({ width: s, height: s, camera }), (i % 2) * s, Math.floor(i / 2) * s)); return out.toDataURL('image/png'); }
    function describeApi() {
      return {
        name: 'phygineer-face-designer-3d', version: '3.0.0', summary: `Design a toy-style 3D character with ${P.length} settings: head, hair, beard, eyes, mouth, glasses, hats, headphones, clothes, light and camera.`,
        how_to_use: [`Call reset(seed, task). Tasks: ${Object.keys(TASKS).join(', ')}.`, 'Call observe to read settings and a description; include_image adds a picture.', 'Call act with an action below or a list of them. Each returns {ok, error?, warnings?, reward, done, observation}.', 'Take a screenshot after each round and compare it with what was asked.', 'In self_portrait, finish with set_identity {name, statement} and submit. Expression, set_units, look_at, speak and orbit keep working.'],
        tasks: TASKS, groups,
        actions: [
          { type: 'set', example: { type: 'set', param: 'iris_color', value: 'green' } }, { type: 'set_many', example: { type: 'set_many', values: { hair_style: 'long_wavy', hat: 'beret' } } }, { type: 'randomize', note: `group: ${groups.join(', ')} or all`, example: { type: 'randomize', group: 'hair' } }, { type: 'reset_face' }, { type: 'undo' }, { type: 'redo' }, { type: 'import', note: 'card: a saved face (older realistic faces get the closest look), or params', example: { type: 'import', params: { hat: 'crown' } } }, { type: 'save_version', example: { type: 'save_version', name: 'before the hat' } }, { type: 'restore_version', example: { type: 'restore_version', version: 1 } }, { type: 'delete_version', example: { type: 'delete_version', version: 1 } }, { type: 'set_identity', example: { type: 'set_identity', name: 'Quill', statement: 'Calm and curious.' } }, { type: 'submit' },
          { type: 'set_units', note: `Amounts from 0 to 1 over: ${UNITS.join(', ')}. Replaces the expression until expression is set again.`, example: { type: 'set_units', units: { smile: 0.8, brow_raise: 0.4 } } }, { type: 'look_at', example: { type: 'look_at', x: 0.3, y: 0.1 } }, { type: 'speak', note: 'Moves the mouth; returns duration_ms. Nothing is heard.', example: { type: 'speak', text: 'Hello there.' } }, { type: 'orbit', note: 'radians', example: { type: 'orbit', yaw: 0.6, pitch: 0.1 } }, { type: 'pan', example: { type: 'pan', x: 0, y: -0.2 } }, { type: 'recenter' }, { type: 'idle', note: 'blinking and small eye movements', example: { type: 'idle', on: false } },
        ],
        expression_presets: EXPRESSIONS, parameters: P.map(({ name, group, type, min, max, options, default: def, description }) => ({ name, group, type, ...(type === 'number' ? { min, max } : { options }), default: def, description })),
        scoring: 'similarity is the mean over settings outside the scene group: 1 - |a - b| / range for numbers, 1 or 0 for choices.', determinism: 'The same seed and task give the same start and target.', credits: { renderer: 'three.js (MIT)', character: 'made in code for this app' },
      };
    }
    function call(method, a = {}) { switch (method) { case 'describe': return describeApi(); case 'observe': return observe(a); case 'reset': return reset(a.seed, a.task); case 'log': return state.log.slice(); case 'identity_card': return card(a); case 'units': return [...UNITS]; case 'versions': return state.versions.map(info); default: return { ok: false, error: `unknown method "${method}"` }; } }
    return { state, act, reset, observe, card, sheet, png, parse, call, describe: describeApi, clean, info, TASKS };
  }
  globalThis.createSim = createSim;
})();
