/* 3D Simulator agent session: describe, observe, act, reset. The page supplies the live world. */
(function (root) {
  'use strict';
  const T = root.SimTypes;
  const TASKS = {
    free: 'Build anything in the open universe. Call observe, then act. screenshot shows the current view.',
    courtyard: 'Start from the Courtyard starter world and change it.',
    empty: 'Start from an empty world and build from nothing.',
  };
  const ACTIONS = [
    { type: 'place', example: { type: 'place', piece: 'cube', x: 0, z: 2, color: '#8B5CF6' } },
    { type: 'place_many', example: { type: 'place_many', pieces: [{ piece: 'floor', x: 0, z: 0 }, { piece: 'character', x: 1, z: 1, pose: 'wave' }] } },
    { type: 'update', example: { type: 'update', id: 'abc', color: '#ef4444', pose: 'sit' } },
    { type: 'remove', example: { type: 'remove', id: 'abc' } },
    { type: 'select', example: { type: 'select', id: 'abc' } },
    { type: 'duplicate', example: { type: 'duplicate', id: 'abc' } },
    { type: 'undo' }, { type: 'redo' },
    { type: 'look', example: { type: 'look', yaw: 0.4, pitch: -0.1 } },
    { type: 'walk_to', example: { type: 'walk_to', x: 2, z: 3 } },
    { type: 'fly', example: { type: 'fly', on: true } },
    { type: 'set_world', example: { type: 'set_world', units: 'mm', ambient: 0.6 } },
    { type: 'save_version', example: { type: 'save_version', name: 'before the roof' } },
    { type: 'restore_version', example: { type: 'restore_version', version: 1 } },
    { type: 'submit' },
  ];

  function createSim(api) {
    const state = { seed: 1, task: 'free', step: 0, done: false, log: [], lastError: null };
    const note = (source, action, result) => {
      state.lastError = result.ok ? null : result.error;
      state.log.push({ step: state.step, source, action, ok: result.ok, error: result.error });
      if (state.log.length > 400) state.log.shift();
    };
    function describeApi() {
      return {
        name: 'phygineer-3d-simulator',
        version: '2.0.0',
        summary: 'Build a live 3D world from blocks, rooms, lights, lasers, characters and models. Coordinates are metres, Y up.',
        how_to_use: [
          'Call reset(seed, task). Tasks: free, courtyard, empty.',
          'Call observe to read the world; include_image adds a picture.',
          'Call act with one action or a list. Each returns {ok, error?, observation}.',
          'Take a screenshot after each round and compare it with what was asked.',
          'save_universe keeps the world in Files on this device. Nothing is uploaded.',
        ],
        tasks: TASKS,
        pieces: T.TYPES,
        poses: [...Object.keys(T.POSES), 'custom'],
        units: ['mm', 'cm', 'm', 'in'],
        actions: ACTIONS,
        defaults: T.DEFAULTS,
      };
    }
    function observe(o = {}) {
      const snap = api.snapshot();
      const out = {
        episode: { seed: state.seed, task: state.task, step: state.step, done: state.done },
        instructions: TASKS[state.task],
        name: snap.name,
        dimensions: snap.dimensions,
        camera: snap.camera,
        objects: o.compact ? snap.objects.map((p) => ({ id: p.id, type: p.type, position: p.position })) : snap.objects,
        description: `${snap.objects.length} piece${snap.objects.length === 1 ? '' : 's'} in ${snap.name}.`,
        history: { undo: snap.undo, redo: snap.redo, versions: snap.versions },
      };
      if (state.lastError) out.last_error = state.lastError;
      if (o.include_image) out.image = api.png();
      return out;
    }
    function reset(seed, task) {
      state.seed = Number.isFinite(+seed) ? +seed : 1;
      state.task = TASKS[task] ? task : 'free';
      state.step = 0; state.done = false; state.log = []; state.lastError = null;
      api.reset(state.task, state.seed);
      return { ok: true, observation: observe({ compact: true }) };
    }
    function one(action) {
      if (!action || typeof action !== 'object') return { ok: false, error: 'action must be an object with a type' };
      if (state.done && !['look', 'walk_to', 'fly', 'select'].includes(action.type)) return { ok: false, error: 'The episode is over. Call reset for a new one.' };
      try {
        switch (action.type) {
          case 'place': {
            const piece = action.piece || action.object_type || action.kind;
            if (!T.TYPES.includes(piece)) return { ok: false, error: `Unknown piece. Types: ${T.TYPES.join(', ')}` };
            const placed = api.place(piece, action);
            state.step++;
            return { ok: true, placed };
          }
          case 'place_many': {
            const list = Array.isArray(action.pieces) ? action.pieces : [];
            if (!list.length) return { ok: false, error: 'place_many needs pieces: [{ piece, x, z }]' };
            const placed = list.map((item) => one({ ...item, type: 'place' }));
            return { ok: placed.every((r) => r.ok), results: placed };
          }
          case 'update': {
            if (!action.id) return { ok: false, error: 'update needs id' };
            const next = api.update(action.id, action);
            if (!next) return { ok: false, error: `No piece ${action.id}` };
            state.step++;
            return { ok: true, object: next };
          }
          case 'remove': {
            if (!action.id) return { ok: false, error: 'remove needs id' };
            if (!api.remove(action.id)) return { ok: false, error: `No piece ${action.id}` };
            state.step++;
            return { ok: true };
          }
          case 'select': api.select(action.id || null); return { ok: true, selected: action.id || null };
          case 'duplicate': {
            const copy = api.duplicate(action.id);
            if (!copy) return { ok: false, error: 'Nothing to duplicate' };
            state.step++;
            return { ok: true, placed: copy };
          }
          case 'undo': api.undo(); state.step++; return { ok: true };
          case 'redo': api.redo(); state.step++; return { ok: true };
          case 'look': api.look(action); return { ok: true, camera: api.snapshot().camera };
          case 'walk_to': api.walkTo(action); return { ok: true, camera: api.snapshot().camera };
          case 'fly': api.fly(action.on !== false); return { ok: true, fly: action.on !== false };
          case 'set_world': api.setWorld(action); state.step++; return { ok: true, dimensions: api.snapshot().dimensions };
          case 'save_version': return { ok: true, version: api.saveVersion(action.name) };
          case 'restore_version': {
            if (!api.restoreVersion(action.version ?? action.name)) return { ok: false, error: 'No such version' };
            state.step++;
            return { ok: true };
          }
          case 'submit': state.done = true; state.step++; return { ok: true, done: true };
          default: return { ok: false, error: `Unknown action "${action.type}". Types: ${ACTIONS.map((a) => a.type).join(', ')}` };
        }
      } catch (e) {
        return { ok: false, error: e.message || String(e) };
      }
    }
    function act(action, source = 'agent') {
      if (typeof action === 'string') {
        try { action = JSON.parse(action); } catch { return finish(source, { type: 'invalid' }, { ok: false, error: 'action must be JSON or an object' }); }
      }
      if (Array.isArray(action)) {
        const results = action.map((item) => act(item, source));
        return { ok: results.every((r) => r.ok), results: results.map(({ observation, ...r }) => r), observation: observe({ compact: true }) };
      }
      return finish(source, action, one(action));
    }
    function finish(source, action, result) {
      note(source, action, result);
      if (source === 'agent') result.observation = observe({ compact: true });
      api.changed?.();
      return result;
    }
    const card = (o = {}) => {
      const snap = api.snapshot();
      return { format: 'phygineer-universe@1', name: snap.name, dimensions: snap.dimensions, camera: snap.camera, objects: snap.objects, seed: state.seed, task: state.task, steps: state.step, ...(o.include_image ? { image: api.png() } : {}) };
    };
    return { state, describe: describeApi, observe, reset, act, card, log: () => state.log.slice(), TASKS };
  }

  root.createSim = createSim;
})(typeof window === 'undefined' ? globalThis : window);
