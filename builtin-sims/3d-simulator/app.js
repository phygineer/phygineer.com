/* 3D Simulator: overlay HUD, build dock, inspector, universes and agent tools. */
(() => {
  'use strict';
  const { $, h, toast, task, host, pick, icon } = Studio;
  const T = SimTypes, world = new SimWorld($('#canvas'));
  let universe = T.starter(), tool = 'cube', pending = T.makeObject('cube');
  let past = [], next = [], models = new Map(), ready = false;
  let inspect = innerWidth > 760, viewOnly = false, quick = true, material = 0, libraryCat = 'all', libraryQuery = '';
  let universesOpen = innerWidth > 700;
  let filesWidth = 232, universesWidth = 256;
  addEventListener('resize', () => { if (innerWidth <= 760 && inspect) { inspect = false; paint(); } });
  let look = { sensitivity: 1, smoothing: 0.2, invertY: false };
  let padPrev = [], padActive = false, universes = [];

  const clone = (v) => JSON.parse(JSON.stringify(v));
  const mark = () => { past.push(clone(world.objects)); if (past.length > 50) past.shift(); next = []; history(); };
  const history = () => { $('#undo').disabled = !past.length; $('#redo').disabled = !next.length; };
  const changed = () => { if (ready) Studio.unsaved(true); persist(); paint(); };
  const persist = () => { host.keep('universe', JSON.stringify(pack())); host.keep('name', $('#name').value); host.keep('look', JSON.stringify(look)); host.keep('panes', JSON.stringify({ universes: universesOpen, files: $('#lib-toggle')?.getAttribute('aria-pressed') === 'true', filesWidth, universesWidth })); };
  const applyPaneSizes = () => {
    document.documentElement.style.setProperty('--files-width', `${filesWidth}px`);
    document.documentElement.style.setProperty('--universes-width', `${universesWidth}px`);
  };
  const named = (n) => { $('#name').value = n; $('#hud-name').textContent = n; PhyTitlebar.refresh(); };
  const units = () => universe.dimensions.units || 'm';
  const showUnit = (m) => T.metersToUnit(m, units()).toFixed(T.unitDecimals(units()));
  const fromUnit = (v) => T.unitToMeters(+v, units());

  function pack() {
    const snap = world.snapshot();
    return { ...universe, name: $('#name').value.trim() || 'Universe', objects: snap.objects, camera: snap.camera, models: Object.fromEntries(models), ambient: universe.ambient, sun: universe.sun };
  }

  function apply(data, { keepHistory = false } = {}) {
    universe = T.openUniverse(data);
    named(universe.name);
    world.load(universe);
    models = new Map(Object.entries(universe.models || {}));
    if (!keepHistory) { past = []; next = []; }
    history();
    restoreModels().then(() => { world.rebuild(); paint(); });
    paint();
  }

  async function restoreModels() {
    for (const [id, m] of models) {
      if (!m?.data) continue;
      const buf = Uint8Array.from(atob(m.data), (c) => c.charCodeAt(0)).buffer;
      try { await world.addModel(id, buf, m.format || 'glb'); } catch { /* skip a broken model */ }
    }
  }

  function setTool(nextTool, extra = {}) {
    tool = nextTool;
    viewOnly = false;
    if (T.TYPES.includes(nextTool)) {
      const mat = T.MATERIALS[material];
      pending = T.makeObject(nextTool, { ...extra, color: extra.color || (extra.structural ? mat.color : pending.color), skin: extra.skin || (extra.structural ? mat.skin : pending.skin), scale: extra.scale || T.DEFAULTS[nextTool].scale });
      world.setTool(nextTool, pending, { structural: Boolean(extra.structural) });
    } else world.setTool(nextTool);
    $('#library').hidden = true;
    paint();
  }

  function placeAt(point, obj = pending) {
    mark();
    const placed = T.sanitize({ ...obj, id: T.uid(), position: { x: point.x, y: point.y, z: point.z } });
    world.objects.push(placed); world.rebuild(); world.select(placed.id);
    if (placed.physics === 'dynamic') world.loadPhysics().catch(() => {});
    changed();
    return placed;
  }

  function updateSelected(patch, { historyStep = true } = {}) {
    const obj = world.find(world.selected); if (!obj) return;
    if (historyStep) mark();
    const nextObj = T.sanitize({ ...obj, ...patch, id: obj.id, type: obj.type });
    for (const key of Object.keys(obj)) if (!(key in nextObj)) delete obj[key];
    Object.assign(obj, nextObj);
    world.rebuild();
    if (obj.physics === 'dynamic') world.loadPhysics().catch(() => {});
    changed();
  }

  function updatePending(patch) {
    pending = T.sanitize({ ...pending, ...patch, id: pending.id, type: pending.type });
    world.setTool(tool, pending, { structural: world.structural });
    paint();
  }

  function paint() {
    const n = world.objects.length;
    $('#hud').textContent = `${n} piece${n === 1 ? '' : 's'} · ${world.fly ? 'Fly' : 'Walk'} · ${T.LABELS[tool] || tool}${world.level != null ? ` · level ${world.level} m` : ''}`;
    $('#hud-name').textContent = $('#name').value || 'Universe';
    $('#fly').setAttribute('aria-pressed', String(world.fly));
    $('#mode-walk').textContent = world.fly ? 'Fly' : 'Walk';
    $('#mode-walk').setAttribute('aria-pressed', String(!world.fly));
    $('#mode-build').setAttribute('aria-pressed', String(!viewOnly));
    $('#mode-explore').setAttribute('aria-pressed', String(viewOnly));
    $('#gizmo-move').setAttribute('aria-pressed', String(world.gizmoMode === 'translate'));
    $('#gizmo-rotate').setAttribute('aria-pressed', String(world.gizmoMode === 'rotate'));
    $('#inspector-toggle').setAttribute('aria-pressed', String(inspect));
    $('#universes').classList.toggle('collapsed', !universesOpen);
    $('#universes-toggle').setAttribute('aria-pressed', String(universesOpen));
    $('#universes-toggle').hidden = universesOpen;
    const filesOpen = $('#lib-toggle')?.getAttribute('aria-pressed') === 'true';
    if ($('#files-toggle')) {
      $('#files-toggle').hidden = !Studio.library || filesOpen;
      $('#files-toggle').setAttribute('aria-pressed', String(filesOpen));
    }
    if ($('#files-resizer')) $('#files-resizer').hidden = !filesOpen;
    if ($('#universes-resizer')) $('#universes-resizer').hidden = !universesOpen;
    applyPaneSizes();
    $('#rail-select').classList.toggle('active', tool === 'select');
    $('#rail-hammer').classList.toggle('active', tool === 'hammer');
    $('#rail-build').classList.toggle('active', T.TYPES.includes(tool));
    const snap = world.snapshot();
    $('#coords').textContent = `${snap.camera.x.toFixed(1)}, ${snap.camera.y.toFixed(1)}, ${snap.camera.z.toFixed(1)}`;
    paintDock();
    paintInspector();
    paintUniverses();
    paintVersions();
    $('#stage').classList.toggle('sim-stage-inspecting', inspect && !viewOnly && !$('#inspector').hidden);
    $('#touch').hidden = !(matchMedia('(pointer: coarse)').matches || innerWidth <= 760);
  }

  function paintDock() {
    const dock = $('#dock');
    dock.hidden = viewOnly;
    const hotbar = h('div', { class: 'sim-hotbar', id: 'hotbar' }, ...T.HOTBAR.map((type, i) => h('button', { type: 'button', class: 'sim-hotbar-slot', 'data-t': type, 'aria-pressed': String(tool === type), title: T.LABELS[type], onclick: () => { quick = false; setTool(type); } }, h('span', { class: 'sim-hotbar-num', text: String(i + 1) }), icon(T.ICONS[type] || 'box'), h('span', { class: 'sim-hotbar-label', text: T.LABELS[type] }))));
    dock.replaceChildren(h('div', { class: 'sim-build-dock' },
      h('div', { class: 'sim-build-dock-heading' },
        h('div', {}, h('strong', { text: 'Build kit' }), h('span', { text: '1–4 structures · Q library · Esc stop' })),
        h('div', { class: 'sim-build-dock-actions' },
          h('select', { class: 'input', 'aria-label': 'Build material', onchange: (e) => { material = +e.target.value; if (world.structural) setTool(tool, { structural: true, scale: pending.scale }); } }, ...T.MATERIALS.map((m, i) => h('option', { value: String(i), text: m.label, selected: i === material }))),
          h('button', { type: 'button', text: 'Library', onclick: () => { $('#library').hidden = false; paintLibrary(); } }),
          h('button', { type: 'button', text: 'Stop', onclick: () => setTool('select') }),
        )),
      h('div', { class: 'sim-build-pieces' }, ...T.QUICK.map((q, i) => h('button', { type: 'button', 'aria-pressed': String(quick && tool === q.type && pending.scale.x === q.scale.x), onclick: () => { quick = true; setTool(q.type, { structural: true, scale: q.scale }); } }, h('kbd', { text: String(i + 1) }), h('strong', { text: q.label }), h('small', { text: q.label === 'Wall' ? 'Cell edge' : '3 × 3 m' })))),
      h('div', { class: 'sim-build-extra' },
        h('label', { class: 'hint' }, h('input', { type: 'checkbox', checked: world.snap, onchange: (e) => { world.snap = e.target.checked; } }), ' Snap to grid'),
        h('label', { class: 'hint' }, 'Build level ', h('input', { class: 'input', type: 'number', min: '0', step: '3', value: world.level == null ? '' : String(world.level), placeholder: 'Surface', onchange: (e) => { world.level = e.target.value === '' ? null : Math.max(0, +e.target.value); paint(); } })),
      ),
      h('details', { class: 'sim-build-objects', open: true }, h('summary', { text: 'Shapes, props & effects' }), hotbar),
    ));
  }

  function unitField(label, meters, onMeters, { min = -Infinity } = {}) {
    const slider = h('input', { type: 'range', min: String(min === -Infinity ? -80 : 0), max: String(Math.max(20, Math.abs(meters) * 1.5, 50)), step: String(T.SLIDER_STEP[units()] || 0.01), value: String(meters) });
    const box = h('input', { class: 'input', type: 'number', step: units() === 'm' ? '0.001' : '0.01', value: showUnit(meters) });
    const commit = (m) => { if (Number.isFinite(m)) onMeters(m); };
    slider.oninput = () => commit(+slider.value);
    box.onchange = () => commit(fromUnit(box.value));
    return h('div', { class: 'row' }, h('span', { text: label }), slider, box);
  }

  function rotationSphere(rotation, onChange) {
    const sphere = h('div', { class: 'sim-rot-sphere', style: { transform: `rotateX(${rotation.x * 180 / Math.PI}deg) rotateY(${rotation.y * 180 / Math.PI}deg) rotateZ(${rotation.z * 180 / Math.PI}deg)` } },
      h('div', { class: 'sim-rot-ring x' }), h('div', { class: 'sim-rot-ring y' }), h('div', { class: 'sim-rot-ring z' }));
    let drag = null;
    sphere.onpointerdown = (e) => { e.preventDefault(); drag = { x: e.clientX, y: e.clientY, r: { ...rotation }, shift: e.shiftKey }; sphere.setPointerCapture(e.pointerId); };
    sphere.onpointermove = (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y, s = 0.008;
      onChange(drag.shift || e.shiftKey ? { ...drag.r, z: drag.r.z + dx * s } : { x: drag.r.x - dy * s, y: drag.r.y + dx * s, z: drag.r.z });
    };
    sphere.onpointerup = () => { drag = null; };
    return h('div', { class: 'sim-rot-sphere-wrap' }, h('div', { class: 'hint', text: 'Rotate · drag, Shift for Z' }), sphere, h('div', { class: 'sim-rot-labels' }, h('span', { text: `X${Math.round(rotation.x * 180 / Math.PI)}°` }), h('span', { text: `Y${Math.round(rotation.y * 180 / Math.PI)}°` }), h('span', { text: `Z${Math.round(rotation.z * 180 / Math.PI)}°` })));
  }

  function paintInspector() {
    const box = $('#inspector');
    const placing = T.TYPES.includes(tool) && !viewOnly;
    const obj = world.find(world.selected);
    box.hidden = !inspect || viewOnly || (!placing && !obj);
    if (box.hidden) return;
    const target = obj && !placing ? obj : pending;
    const edit = (patch) => (obj && !placing ? updateSelected(patch) : updatePending(patch));
    box.replaceChildren(h('div', { class: 'sim-inspector-heading' }, h('div', {}, h('strong', { text: obj && !placing ? T.LABELS[obj.type] : `Next · ${T.LABELS[tool] || tool}` }), h('span', { text: obj && !placing ? 'Selected piece' : 'Ready to place' }))));
    if (target.type !== 'text') {
      box.append(unitField('W', target.scale.x, (v) => edit({ scale: { ...target.scale, x: v } }), { min: 0.001 }));
      box.append(unitField('H', target.scale.y, (v) => edit({ scale: { ...target.scale, y: v } }), { min: 0.001 }));
      box.append(unitField('D', target.scale.z, (v) => edit({ scale: { ...target.scale, z: v } }), { min: 0.001 }));
    } else box.append(unitField('Size', target.scale.y, (v) => edit({ scale: { ...target.scale, y: v } }), { min: 0.001 }));
    const color = h('input', { type: 'color', value: /^#[0-9a-fA-F]{6}$/.test(target.color) ? target.color : '#8B5CF6' });
    color.oninput = () => edit({ color: color.value });
    box.append(h('div', { class: 'row' }, h('span', { text: 'Color' }), color, h('span', { text: units() })));
    box.append(h('div', { class: 'swatches' }, ...T.PAINT.map((c) => h('button', { type: 'button', style: `background:${c}`, 'aria-pressed': String(target.color === c), onclick: () => edit({ color: c }) }))));
    box.append(rotationSphere(target.rotation, (r) => edit({ rotation: r })));
    if (obj && !placing) {
      box.append(unitField('X', obj.position.x, (v) => updateSelected({ position: { ...obj.position, x: v } })));
      box.append(unitField('Y', obj.position.y, (v) => updateSelected({ position: { ...obj.position, y: v } }), { min: 0 }));
      box.append(unitField('Z', obj.position.z, (v) => updateSelected({ position: { ...obj.position, z: v } })));
      const opacity = h('input', { type: 'range', min: '0.05', max: '1', step: '0.05', value: String(obj.opacity ?? 1) });
      opacity.oninput = () => updateSelected({ opacity: +opacity.value });
      box.append(h('div', { class: 'row' }, h('span', { text: 'Fade' }), opacity, h('span', { text: `${Math.round((obj.opacity ?? 1) * 100)}%` })));
      if (!['light', 'laser', 'mirror', 'text', 'character', 'model'].includes(obj.type)) {
        const skin = h('select', { class: 'input' }, h('option', { value: '', text: 'Default' }), ...Object.keys(T.SKINS).map((s) => h('option', { value: s, text: s })));
        skin.value = obj.skin || ''; skin.onchange = () => updateSelected({ skin: skin.value || undefined });
        const body = h('select', { class: 'input' }, h('option', { value: 'static', text: 'Static' }), h('option', { value: 'dynamic', text: 'Dynamic' }));
        body.value = obj.physics === 'dynamic' ? 'dynamic' : 'static';
        body.onchange = () => updateSelected({ physics: body.value === 'dynamic' ? 'dynamic' : undefined });
        box.append(skin, body);
        if (obj.physics === 'dynamic') {
          const bounce = h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(obj.restitution ?? 0.4) });
          bounce.oninput = () => updateSelected({ restitution: +bounce.value });
          box.append(h('div', { class: 'row' }, h('span', { text: 'Bounce' }), bounce, h('span', { text: `${Math.round((obj.restitution ?? 0.4) * 100)}%` })));
        }
      }
      if (obj.type !== 'character') {
        const anim = h('select', { class: 'input' }, h('option', { value: '', text: 'Still' }), ...['spin', 'bounce', 'float', 'pulse'].map((s) => h('option', { value: s, text: s })));
        anim.value = obj.animation?.type || ''; anim.onchange = () => updateSelected({ animation: anim.value ? { type: anim.value } : undefined });
        box.append(anim);
      }
      if (obj.type === 'light') {
        const mode = h('select', { class: 'input' }, ...['point', 'spot', 'directional'].map((s) => h('option', { value: s, text: s })));
        mode.value = obj.lightMode || 'point'; mode.onchange = () => updateSelected({ lightMode: mode.value });
        const power = h('input', { type: 'range', min: '0.5', max: '50', step: '0.5', value: String(obj.lightIntensity ?? 15) });
        power.oninput = () => updateSelected({ lightIntensity: +power.value });
        const reach = h('input', { type: 'range', min: '1', max: '50', step: '1', value: String(obj.lightDistance ?? 20) });
        reach.oninput = () => updateSelected({ lightDistance: +reach.value });
        box.append(mode, h('div', { class: 'row' }, h('span', { text: 'Power' }), power, h('span', { text: String(Math.round(obj.lightIntensity ?? 15)) })), h('div', { class: 'row' }, h('span', { text: 'Reach' }), reach, h('span', { text: `${obj.lightDistance ?? 20} m` })));
        if ((obj.lightMode || 'point') === 'spot') {
          const angle = h('input', { type: 'range', min: '0.1', max: '1.4', step: '0.05', value: String(obj.lightAngle ?? 0.5) });
          angle.oninput = () => updateSelected({ lightAngle: +angle.value });
          box.append(h('div', { class: 'row' }, h('span', { text: 'Angle' }), angle, h('span', { text: `${Math.round((obj.lightAngle ?? 0.5) * 180 / Math.PI)}°` })));
        }
      }
      if (obj.type === 'mirror') {
        const shine = h('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: String(obj.mirrorReflectivity ?? 0.85) });
        shine.oninput = () => updateSelected({ mirrorReflectivity: +shine.value });
        box.append(h('div', { class: 'row' }, h('span', { text: 'Shine' }), shine, h('span', { text: `${Math.round((obj.mirrorReflectivity ?? 0.85) * 100)}%` })));
      }
      if (obj.type === 'laser') {
        const on = h('button', { type: 'button', class: 'btn', text: obj.laserOn === false ? 'Beam off' : 'Beam on', onclick: () => updateSelected({ laserOn: obj.laserOn === false }) });
        const bounces = h('input', { type: 'range', min: '0', max: '20', step: '1', value: String(obj.laserBounces ?? 10) });
        bounces.oninput = () => updateSelected({ laserBounces: +bounces.value });
        box.append(on, h('div', { class: 'row' }, h('span', { text: 'Bounce' }), bounces, h('span', { text: String(obj.laserBounces ?? 10) })));
      }
      if (obj.type === 'text') {
        const t = h('input', { class: 'input', value: obj.text || '' }); t.onchange = () => updateSelected({ text: t.value });
        box.append(t);
      }
      if (obj.type === 'character') paintCharacter(box, obj);
      box.append(h('button', { class: 'btn', type: 'button', text: 'Turn 90°', onclick: () => updateSelected({ rotation: { ...obj.rotation, y: obj.rotation.y + Math.PI / 2 } }) }));
      box.append(h('button', { class: 'btn', type: 'button', text: 'Duplicate', onclick: duplicateSelected }));
      box.append(h('button', { class: 'btn danger', type: 'button', text: 'Remove', onclick: removeSelected }));
    }
  }

  function paintCharacter(box, obj) {
    const pose = h('select', { class: 'input' });
    for (const cat of T.POSE_CATEGORIES) {
      const group = h('optgroup', { label: cat.label });
      for (const p of T.POSE_LIBRARY.filter((item) => item.category === cat.value)) group.append(h('option', { value: p.name, text: T.humanizePose(p.name) }));
      pose.append(group);
    }
    pose.append(h('option', { value: 'custom', text: 'Custom' }));
    pose.value = obj.pose || 'idle';
    pose.onchange = () => updateSelected({ pose: pose.value, walkActive: pose.value === 'walk' || pose.value === 'run' });
    box.append(h('div', { class: 'hint', text: 'Pose' }), pose);
    const wx = h('input', { class: 'input', type: 'number', value: obj.walkTarget?.x ?? '', placeholder: 'X' });
    const wz = h('input', { class: 'input', type: 'number', value: obj.walkTarget?.z ?? '', placeholder: 'Z' });
    const sendWalk = () => updateSelected({ walkTarget: { x: +wx.value || 0, z: +wz.value || 0 }, walkActive: true, pose: (obj.walkSpeed ?? 3) > 4 ? 'run' : 'walk' });
    wx.onchange = sendWalk; wz.onchange = sendWalk;
    const speed = h('input', { type: 'range', min: '1', max: '10', step: '0.5', value: String(obj.walkSpeed ?? 3) });
    speed.oninput = () => updateSelected({ walkSpeed: +speed.value });
    box.append(h('div', { class: 'hint', text: 'Walk target' }), wx, wz, h('button', { class: 'btn', type: 'button', text: 'Stop walking', onclick: () => updateSelected({ walkActive: false, walkTarget: undefined, pose: 'idle' }) }), speed);
    const face = T.normalizeFace(obj.face);
    const faceSet = (patch) => updateSelected({ face: { ...face, ...patch } });
    box.append(h('div', { class: 'hint', text: 'Face' }));
    for (const [key, label] of [['skinColor', 'Skin'], ['hairColor', 'Hair'], ['eyeColor', 'Eyes']]) {
      const c = h('input', { type: 'color', value: face[key] }); c.oninput = () => faceSet({ [key]: c.value });
      box.append(h('div', { class: 'row' }, h('span', { text: label }), c, h('span')));
    }
    const pickOne = (key, values) => { const s = h('select', { class: 'input' }, ...values.map((v) => h('option', { value: v, text: v }))); s.value = face[key]; s.onchange = () => faceSet({ [key]: s.value }); return s; };
    box.append(pickOne('hairStyle', ['short', 'long', 'bald', 'ponytail', 'mohawk']), pickOne('faceShape', ['round', 'square', 'oval']), pickOne('eyebrowShape', ['normal', 'raised', 'angled', 'thick']), pickOne('expression', ['smile', 'neutral', 'frown', 'surprised', 'angry', 'sad']));
    const eye = h('input', { type: 'range', min: '0.5', max: '2', step: '0.05', value: String(face.eyeSize) }); eye.oninput = () => faceSet({ eyeSize: +eye.value });
    const nose = h('input', { type: 'range', min: '0.5', max: '2', step: '0.05', value: String(face.noseSize) }); nose.oninput = () => faceSet({ noseSize: +nose.value });
    const glasses = h('input', { type: 'checkbox' }); glasses.checked = face.glasses; glasses.onchange = () => faceSet({ glasses: glasses.checked });
    const beard = h('input', { type: 'checkbox' }); beard.checked = face.beard; beard.onchange = () => faceSet({ beard: beard.checked });
    box.append(h('div', { class: 'row' }, h('span', { text: 'Eyes' }), eye, h('span', { text: face.eyeSize.toFixed(2) })), h('div', { class: 'row' }, h('span', { text: 'Nose' }), nose, h('span', { text: face.noseSize.toFixed(2) })), h('label', { class: 'hint' }, glasses, ' Glasses'), h('label', { class: 'hint' }, beard, ' Beard'), h('button', { class: 'btn', type: 'button', text: 'Reset face', onclick: () => updateSelected({ face: { ...T.FACE } }) }));
    if (obj.pose === 'custom') {
      box.append(h('div', { class: 'hint', text: 'Custom pose' }));
      const poseMap = { ...(obj.customPose || {}) };
      for (const joint of T.JOINTS) {
        const rot = poseMap[joint] || [0, 0, 0];
        const row = h('div', { class: 'joint-row' }, h('span', { text: T.JOINT_LABELS[joint] }));
        const axes = h('div');
        [0, 1, 2].forEach((axis) => {
          const sl = h('input', { type: 'range', min: String(-Math.PI), max: String(Math.PI), step: '0.05', value: String(rot[axis]) });
          sl.oninput = () => {
            const next = [...(poseMap[joint] || [0, 0, 0])]; next[axis] = +sl.value; poseMap[joint] = next;
            const live = world.joints(obj.id)?.[joint]; if (live) live.rotation.set(next[0], next[1], next[2]);
            updateSelected({ pose: 'custom', customPose: { ...poseMap } }, { historyStep: false });
          };
          axes.append(sl);
        });
        row.append(axes); box.append(row);
      }
      box.append(h('button', { class: 'btn', type: 'button', text: 'Reset joints', onclick: () => updateSelected({ customPose: {} }) }));
    }
  }

  function paintLibrary() {
    const panel = $('#library');
    const slots = T.SLOTS.filter((s) => (libraryCat === 'all' || s.cat === libraryCat) && s.label.toLowerCase().includes(libraryQuery));
    const modelsList = [...models.entries()].filter(([, m]) => (libraryCat === 'all' || libraryCat === 'library') && String(m.name || '').toLowerCase().includes(libraryQuery));
    panel.replaceChildren(h('div', { class: 'sim-library-panel', role: 'dialog', 'aria-label': 'Build library' },
      h('header', {}, h('div', {}, h('h2', { text: 'Build library' }), h('p', { text: 'Shapes, architecture, characters and your own models.' })), h('button', { type: 'button', text: 'Close', onclick: () => { panel.hidden = true; } })),
      h('input', { type: 'search', placeholder: 'Search pieces and models…', value: libraryQuery, oninput: (e) => { libraryQuery = e.target.value.toLowerCase(); paintLibrary(); } }),
      h('div', { class: 'sim-library-categories' }, ...[['all', 'All'], ['tool', 'Tools'], ['shape', 'Shapes'], ['arch', 'Build'], ['entity', 'Entities'], ['effects', 'Effects'], ['library', 'Library']].map(([id, label]) => h('button', { type: 'button', 'aria-pressed': String(libraryCat === id), text: label, onclick: () => { libraryCat = id; paintLibrary(); } }))),
      h('div', { class: 'sim-library-grid' }, ...slots.map((s) => h('button', { type: 'button', 'aria-pressed': String(tool === s.type), onclick: () => setTool(s.type) }, icon(T.ICONS[s.type] || 'box'), h('strong', { text: s.label }), h('small', { text: s.cat === 'tool' ? 'Editing tool' : 'Customizable piece' }))),
        ...modelsList.map(([id, m]) => h('button', { type: 'button', onclick: () => setTool('model', { assetId: id, assetFormat: m.format }) }, h('strong', { text: m.name || 'Model' }), h('small', { text: (m.format || 'glb').toUpperCase() })))),
      h('footer', {}, h('button', { class: 'btn', type: 'button', text: 'Upload a model', onclick: importModel })),
    ));
  }

  function paintLook() {
    const pop = $('#look-pop');
    const row = (label, min, max, step, value, on) => {
      const sl = h('input', { type: 'range', min, max, step, value: String(value) });
      sl.oninput = () => { on(+sl.value); world.setLook(look); persist(); };
      return h('label', { class: 'row' }, h('span', { text: label }), sl, h('span', { text: String(value) }));
    };
    pop.replaceChildren(
      h('strong', { text: 'Look and light' }),
      row('Mouse', '0.2', '3', '0.05', look.sensitivity, (v) => { look.sensitivity = v; }),
      row('Smooth', '0', '0.8', '0.05', look.smoothing, (v) => { look.smoothing = v; }),
      h('label', { class: 'hint' }, h('input', { type: 'checkbox', checked: look.invertY, onchange: (e) => { look.invertY = e.target.checked; world.setLook(look); persist(); } }), ' Invert vertical look'),
      row('Sky', '0', '2', '0.05', universe.ambient, (v) => { universe.ambient = v; world.setLights(universe.ambient, universe.sun); persist(); }),
      row('Sun', '0', '3', '0.05', universe.sun, (v) => { universe.sun = v; world.setLights(universe.ambient, universe.sun); persist(); }),
    );
  }

  function paintHelp() {
    const sections = [
      ['Move', [['WASD / Arrows', 'Walk'], ['Mouse', 'Look around'], ['Shift', 'Sprint'], ['Space', 'Jump / fly up'], ['C', 'Crouch / fly down'], ['F', 'Toggle fly']]],
      ['Build', [['1 – 4', 'Wall / floor / ramp / roof'], ['Q', 'Search build library'], ['Left click', 'Place / select'], ['R', 'Rotate piece 90°'], ['Scroll', 'Change build level'], ['Ctrl+D', 'Duplicate selected'], ['Del', 'Delete selected']]],
      ['Edit', [['G', 'Move or rotate gizmo'], ['P', 'Noclip'], ['V', 'Explore'], ['Ctrl+Z / Y', 'Undo / redo'], ['Ctrl+S', 'Save'], ['Esc', 'Cancel / deselect'], ['F1 / ?', 'This help']]],
      ['Controller', [['Left / right stick', 'Move / look'], ['A', 'Jump'], ['B', 'Stop building'], ['LB / RB', 'Previous / next piece'], ['Y', 'Toggle fly'], ['Menu', 'Start / pause controller']]],
    ];
    $('#help').replaceChildren(h('div', { class: 'sim-help-panel', role: 'dialog', 'aria-label': 'Simulator controls' },
      h('div', { class: 'dock-head' }, h('strong', { text: 'Controls' }), h('button', { type: 'button', text: 'Close', onclick: () => { $('#help').hidden = true; } })),
      h('div', { class: 'sim-help-grid' }, ...sections.map(([title, rows]) => h('div', {}, h('div', { class: 'hint', text: title }), ...rows.map(([k, d]) => h('div', { class: 'sim-help-row' }, h('kbd', { text: k }), h('span', { text: d })))))),
    ));
  }

  function paintSettings() {
    const d = universe.dimensions;
    const field = (label, value, on) => { const i = h('input', { class: 'input', type: 'number', value: String(value) }); i.onchange = () => on(+i.value); return h('label', { class: 'hint' }, label, i); };
    const unit = h('select', { class: 'input' }, ...[['mm', 'Millimetres (mm)'], ['cm', 'Centimetres (cm)'], ['m', 'Metres (m)'], ['in', 'Inches (in)']].map(([v, t]) => h('option', { value: v, text: t })));
    unit.value = d.units; unit.onchange = () => { universe.dimensions.units = unit.value; changed(); paintSettings(); };
    $('#settings').replaceChildren(h('div', { class: 'sim-settings-panel' },
      h('div', { class: 'dock-head' }, h('strong', { text: 'Universe settings' }), h('button', { type: 'button', text: 'Close', onclick: () => { $('#settings').hidden = true; } })),
      field('Width', d.width, (v) => { universe.dimensions.width = v; world.dimensions = universe.dimensions; changed(); }),
      field('Depth', d.depth, (v) => { universe.dimensions.depth = v; world.dimensions = universe.dimensions; changed(); }),
      field('Height', d.height, (v) => { universe.dimensions.height = v; world.dimensions = universe.dimensions; changed(); }),
      h('label', { class: 'hint' }, 'Object units', unit),
      h('p', { class: 'hint', text: 'Size and position fields use these units. Millimetres suit printable parts.' }),
    ));
  }

  function paintMore() {
    $('#more-menu').replaceChildren(
      h('button', { type: 'button', text: world.fly ? 'Switch to walking' : 'Switch to flying', onclick: () => { world.fly = !world.fly; $('#more-menu').hidden = true; paint(); } }),
      h('button', { type: 'button', text: 'Controls help', onclick: () => { $('#help').hidden = false; paintHelp(); $('#more-menu').hidden = true; } }),
      h('button', { type: 'button', text: world.noclip ? 'Noclip on' : 'Noclip off', onclick: () => { world.noclip = !world.noclip; paintMore(); } }),
      h('button', { type: 'button', text: 'Universe settings', onclick: () => { $('#settings').hidden = false; paintSettings(); $('#more-menu').hidden = true; } }),
      h('button', { type: 'button', text: 'Export', onclick: () => { $('#save').click(); $('#more-menu').hidden = true; } }),
      h('button', { type: 'button', text: 'Import', onclick: () => { $('#open').click(); $('#more-menu').hidden = true; } }),
    );
  }

  async function paintUniverses() {
    const list = $('#uni-list');
    const q = ($('#uni-search').value || '').toLowerCase();
    try { universes = Studio.library ? (await Studio.library.list()).filter((f) => /\.universe\.json$/i.test(f.name) || /\.json$/i.test(f.name)) : []; } catch { universes = []; }
    const current = $('#name').value;
    list.replaceChildren(
      h('button', { type: 'button', 'aria-current': 'true', text: current || 'Universe', onclick: () => {} }),
      ...universes.filter((f) => f.name.toLowerCase().includes(q) && Studio.baseName(f.name).replace(/\.universe$/, '') !== current).map((f) => h('button', { type: 'button', text: Studio.baseName(f.name).replace(/\.universe$/, ''), onclick: () => openListed(f) })),
    );
  }

  function paintVersions() {
    const list = $('#ver-list');
    const versions = universe.versions || [];
    list.replaceChildren(...(versions.length ? versions.slice().reverse().map((v, i) => h('button', { type: 'button', text: v.label || new Date(v.at).toLocaleString(), onclick: () => { mark(); world.replace(v.objects); changed(); } })) : [h('div', { class: 'hint', text: 'No versions yet' })]));
  }

  async function openListed(file) {
    await task('Could not open that universe', async () => {
      await openFile(await host.readFile(file.path || file.name));
    });
  }

  function duplicateSelected() {
    const obj = world.find(world.selected); if (!obj) return;
    mark();
    const copy = T.sanitize({ ...clone(obj), id: T.uid(), position: { ...obj.position, x: obj.position.x + 1 } });
    world.objects.push(copy); world.rebuild(); world.select(copy.id); changed();
  }

  function removeSelected() {
    if (!world.selected) return;
    mark();
    world.objects = world.objects.filter((o) => o.id !== world.selected);
    world.select(null); changed();
  }

  async function importModel() {
    const [file] = await pick({ accept: '.glb,.gltf,.stl,model/gltf-binary,model/gltf+json' });
    if (!file) return;
    await task('Could not import that model', async () => {
      if (file.size > 6 * 1048576) throw new Error('Models can be up to 6 MB');
      const format = file.name.toLowerCase().endsWith('.stl') ? 'stl' : file.name.toLowerCase().endsWith('.gltf') ? 'gltf' : 'glb';
      const buf = await file.arrayBuffer();
      const id = T.uid();
      await world.addModel(id, buf.slice(0), format);
      const data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.readAsDataURL(new Blob([buf])); });
      models.set(id, { name: file.name, format, data });
      setTool('model', { assetId: id, assetFormat: format });
      toast('Click in the world to place the model');
    });
  }

  async function fileBlob() {
    const j = pack();
    j.versions = (universe.versions || []).slice(-8);
    const blob = new Blob([JSON.stringify(j)], { type: 'application/json' });
    if (blob.size > 15.5 * 1048576) throw new Error('This universe is larger than 16 MB. Remove a 3D model.');
    return blob;
  }

  async function openFile(file) {
    if (file.size > 20 * 1048576) throw new Error('This file is too large');
    if (/\.(glb|gltf|stl)$/i.test(file.name)) {
      const format = file.name.toLowerCase().endsWith('.stl') ? 'stl' : file.name.toLowerCase().endsWith('.gltf') ? 'gltf' : 'glb';
      const buf = await file.arrayBuffer(), id = T.uid();
      await world.addModel(id, buf.slice(0), format);
      const data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.readAsDataURL(new Blob([buf])); });
      models.set(id, { name: file.name, format, data });
      setTool('model', { assetId: id, assetFormat: format });
      return;
    }
    let j; try { j = JSON.parse(await file.text()); } catch { throw new Error('This is not a universe file'); }
    apply(j); named(Studio.baseName(file.name).replace(/\.universe$/, '')); Studio.unsaved(false);
  }

  function fresh() { apply(T.starter()); named('Courtyard'); Studio.unsaved(false); }

  world.on((type, data) => {
    if (type === 'place') placeAt(data);
    if (type === 'select') { paint(); if (tool === 'hammer' && data) showWheel(); else $('#wheel').hidden = true; }
    if (type === 'note') toast(data);
    if (type === 'level') paint();
    if (type === 'gizmo-start') mark();
    if (type === 'gizmo-end') { world.rebuild(); changed(); }
  });

  function showWheel() {
    const obj = world.find(world.selected); if (!obj) return;
    const wheel = $('#wheel'); wheel.hidden = false;
    wheel.replaceChildren(
      h('button', { type: 'button', text: 'Turn', onclick: () => updateSelected({ rotation: { ...obj.rotation, y: obj.rotation.y + Math.PI / 2 } }) }),
      h('button', { type: 'button', text: 'Copy', onclick: duplicateSelected }),
      h('button', { type: 'button', text: 'Paint', onclick: () => updateSelected({ color: T.PAINT[(T.PAINT.indexOf(obj.color) + 1) % T.PAINT.length] }) }),
      h('button', { type: 'button', text: 'Remove', onclick: removeSelected }),
    );
  }

  function stick(el, kind) {
    let pid = null;
    const move = (e) => {
      if (pid !== e.pointerId) return;
      const box = el.getBoundingClientRect();
      const x = (e.clientX - box.left - box.width / 2) / (box.width / 2);
      const y = (e.clientY - box.top - box.height / 2) / (box.height / 2);
      const len = Math.max(1, Math.hypot(x, y));
      if (kind === 'move') { world.touch.moveX = x / len; world.touch.moveY = y / len; }
      else { world.touch.lookX = x / len; world.touch.lookY = y / len; }
    };
    const stop = (e) => { if (pid !== e.pointerId) return; pid = null; if (kind === 'move') { world.touch.moveX = world.touch.moveY = 0; } else { world.touch.lookX = world.touch.lookY = 0; } };
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); pid = e.pointerId; el.setPointerCapture(e.pointerId); move(e); });
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
  }

  function axis(v, dead = 0.18) { return !Number.isFinite(v) || Math.abs(v) <= dead ? 0 : Math.sign(v) * Math.min(1, (Math.abs(v) - dead) / (1 - dead)); }
  function pollPad() {
    const pad = [...(navigator.getGamepads?.() || [])].find((p) => p?.connected);
    const pressed = pad?.buttons.map((b) => b.pressed) || [];
    if (pad) {
      world.pad.moveX = axis(pad.axes[0]); world.pad.moveY = axis(pad.axes[1]);
      world.pad.lookX = axis(pad.axes[2]); world.pad.lookY = axis(pad.axes[3]);
      world.pad.jump = Boolean(pressed[0]); world.pad.down = Boolean(pressed[11] || pressed[10]);
      world.pad.sprint = Boolean(pressed[10]);
      const edge = (i) => pressed[i] && !padPrev[i];
      if (edge(9)) padActive = !padActive;
      if (padActive) {
        if (edge(1)) setTool('select');
        if (edge(2)) { const i = T.HOTBAR.indexOf(tool); setTool(T.HOTBAR[(i + T.HOTBAR.length - 1) % T.HOTBAR.length]); }
        if (edge(3)) world.fly = !world.fly;
        if (edge(4)) { const i = Math.max(0, T.HOTBAR.indexOf(tool)); setTool(T.HOTBAR[(i + T.HOTBAR.length - 1) % T.HOTBAR.length]); }
        if (edge(5)) { const i = Math.max(0, T.HOTBAR.indexOf(tool)); setTool(T.HOTBAR[(i + 1) % T.HOTBAR.length]); }
        if (edge(7) && T.TYPES.includes(tool)) world.click();
        if (edge(8)) $('#library').hidden = false, paintLibrary();
      }
    } else { world.pad.moveX = world.pad.moveY = world.pad.lookX = world.pad.lookY = 0; world.pad.jump = world.pad.down = world.pad.sprint = false; }
    padPrev = pressed;
    requestAnimationFrame(pollPad);
  }

  $('#rail-build').onclick = () => { $('#library').hidden = false; paintLibrary(); };
  $('#rail-select').onclick = () => setTool('select');
  $('#rail-hammer').onclick = () => setTool('hammer');

  addEventListener('keydown', (e) => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName)) return;
    if (e.key >= '1' && e.key <= '4') { const q = T.QUICK[+e.key - 1]; setTool(q.type, { structural: true, scale: q.scale }); }
    else if (e.key >= '5' && e.key <= '9') { quick = false; setTool(T.HOTBAR[+e.key - 1]); }
    if (e.key === 'q' || e.key === 'Q') { $('#library').hidden = !$('#library').hidden; if (!$('#library').hidden) paintLibrary(); }
    if (e.key === 'f' || e.key === 'F') { world.fly = !world.fly; paint(); }
    if (e.key === 'r' || e.key === 'R') {
      if (T.TYPES.includes(tool)) updatePending({ rotation: { ...pending.rotation, y: pending.rotation.y + Math.PI / 2 } });
      else if (world.selected) updateSelected({ rotation: { ...world.find(world.selected).rotation, y: world.find(world.selected).rotation.y + Math.PI / 2 } });
    }
    if (e.key === 'g' || e.key === 'G') { world.gizmoMode = world.gizmoMode === 'translate' ? 'rotate' : 'translate'; paint(); }
    if (e.key === 'v' || e.key === 'V') { viewOnly = !viewOnly; world.viewOnly = viewOnly; paint(); }
    if (e.key === 'p' || e.key === 'P') { world.noclip = !world.noclip; toast(world.noclip ? 'Noclip on' : 'Noclip off'); }
    if (e.key === 'F1' || e.key === '?') { e.preventDefault(); $('#help').hidden = !$('#help').hidden; paintHelp(); }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelected(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); $('#save').click(); }
    if (e.key === 'Escape') { world.select(null); $('#wheel').hidden = true; $('#library').hidden = true; $('#help').hidden = true; $('#settings').hidden = true; setTool('select'); }
  });

  function undo() { if (!past.length) return; next.push(clone(world.objects)); world.replace(past.pop()); world.select(null); history(); changed(); }
  function redo() { if (!next.length) return; past.push(clone(world.objects)); world.replace(next.pop()); world.select(null); history(); changed(); }

  $('#undo').onclick = undo; $('#redo').onclick = redo;
  $('#new').onclick = $('#uni-new').onclick = () => (Studio.library?.close ? Studio.library.close() : fresh());
  $('#fly').onclick = $('#mode-walk').onclick = () => { world.fly = !world.fly; paint(); };
  $('#mode-build').onclick = () => { viewOnly = false; world.viewOnly = false; paint(); };
  $('#mode-explore').onclick = () => { viewOnly = true; world.viewOnly = true; setTool('select'); paint(); };
  $('#gizmo-move').onclick = () => { world.gizmoMode = 'translate'; setTool('select'); };
  $('#gizmo-rotate').onclick = () => { world.gizmoMode = 'rotate'; setTool('select'); };
  $('#inspector-toggle').onclick = () => { inspect = !inspect; paint(); };
  const setUniverses = (on) => { universesOpen = on; persist(); paint(); requestAnimationFrame(() => world.resize()); };
  $('#universes-toggle').onclick = () => setUniverses(!universesOpen);
  $('#universes-hide').onclick = () => setUniverses(false);
  $('#files-toggle').onclick = () => { Studio.library?.toggle(); paint(); requestAnimationFrame(() => world.resize()); };
  $('#look-toggle').onclick = () => { $('#look-pop').hidden = !$('#look-pop').hidden; paintLook(); };
  $('#help-toggle').onclick = () => { $('#help').hidden = !$('#help').hidden; paintHelp(); };
  $('#more-toggle').onclick = () => { $('#more-menu').hidden = !$('#more-menu').hidden; paintMore(); };
  $('#full').onclick = () => { $('#app').classList.toggle('full'); document.documentElement.requestFullscreen?.().catch(() => {}); };
  $('#ver-save').onclick = () => { universe.versions = [...(universe.versions || []), { at: new Date().toISOString(), label: '', objects: clone(world.objects) }].slice(-20); persist(); toast('Version kept on this device'); paint(); };
  $('#uni-search').oninput = () => paintUniverses();
  $('#name').onchange = () => { universe.name = $('#name').value; Studio.unsaved(true); persist(); paint(); };
  $('#save').onclick = () => task('Could not save', async () => { await Studio.output(await fileBlob(), `${Studio.baseName($('#name').value || 'Universe')}.universe.json`); Studio.unsaved(false); paintUniverses(); });
  const picture = () => task('Could not save the picture', async () => {
    const blob = await new Promise((ok) => $('#canvas').toBlob(ok, 'image/png'));
    await Studio.output(blob, `${Studio.baseName($('#name').value || 'Universe')}.png`, { document: false });
  });
  $('#pic').onclick = picture;
  $('#open').onclick = async () => { const [f] = await pick({ accept: '.json,.universe.json,.glb,.gltf,.stl,application/json' }); if (f) task('Could not open it', () => openFile(f)); };
  Studio.onDrop(([f]) => task('Could not open it', () => openFile(f)), { accept: '.json,.glb,.gltf,.stl', label: 'Drop a universe or a 3D model' });
  host.onOpen((f) => task('Could not open it', () => openFile(f)));
  Studio.useLibrary({
    accept: ['json', 'png', 'glb', 'stl'],
    open: async (f) => { if (/\.png$/i.test(f.name)) return host.openIn('image-studio', f.name); await openFile(f); },
    close: fresh,
    onRename: (n) => named(Studio.baseName(n).replace(/\.universe$/, '')),
  });
  const libPaneHead = document.querySelector('.lib');
  if (libPaneHead && !$('#files-hide')) libPaneHead.prepend(h('header', { class: 'sim-version-header sim-files-header' }, h('strong', {}, 'Files'), h('button', { class: 'btn ghost sm icon sim-pane-collapse', id: 'files-hide', type: 'button', title: 'Collapse files', 'aria-label': 'Collapse files', onclick: () => { Studio.library?.toggle(false); paint(); requestAnimationFrame(() => world.resize()); } }, icon('down'))));
  $('#lib-toggle')?.addEventListener('click', () => { paint(); requestAnimationFrame(() => world.resize()); });
  const paneHandle = (id, label) => h('div', { class: 'sim-pane-resizer', id, role: 'separator', 'aria-orientation': 'vertical', 'aria-label': label, tabindex: '0' });
  const bindResize = (handle, read, write, min, max) => {
    if (!handle) return;
    const set = (w) => { write(Math.max(min, Math.min(max, Math.round(w)))); applyPaneSizes(); world.resize(); };
    handle.onpointerdown = (e) => {
      e.preventDefault();
      const startX = e.clientX, startW = read();
      handle.setPointerCapture(e.pointerId);
      const move = (ev) => set(startW + ev.clientX - startX);
      const up = () => { handle.removeEventListener('pointermove', move); persist(); };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up, { once: true });
    };
    handle.onkeydown = (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      set(read() + (e.key === 'ArrowRight' ? 16 : -16));
      persist();
    };
  };
  const libPane = document.querySelector('.lib');
  if (libPane) libPane.after(paneHandle('files-resizer', 'Resize files'));
  bindResize($('#files-resizer'), () => filesWidth, (w) => { filesWidth = w; }, 180, 420);
  bindResize($('#universes-resizer'), () => universesWidth, (w) => { universesWidth = w; }, 180, 420);
  applyPaneSizes();

  stick($('#stick-move'), 'move'); stick($('#stick-look'), 'look');
  $('#touch-jump').onpointerdown = () => { world.touch.jump = true; }; $('#touch-jump').onpointerup = $('#touch-jump').onpointercancel = () => { world.touch.jump = false; };
  $('#touch-down').onpointerdown = () => { world.touch.down = true; }; $('#touch-down').onpointerup = $('#touch-down').onpointercancel = () => { world.touch.down = false; };
  $('#touch-place').onclick = () => world.click();
  $('#library').onclick = (e) => { if (e.target === $('#library')) $('#library').hidden = true; };
  $('#help').onclick = (e) => { if (e.target === $('#help')) $('#help').hidden = true; };
  $('#settings').onclick = (e) => { if (e.target === $('#settings')) $('#settings').hidden = true; };

  const sim = createSim({
    snapshot: () => {
      const snap = world.snapshot();
      return { name: $('#name').value || universe.name, dimensions: { ...universe.dimensions }, camera: snap.camera, objects: snap.objects, undo: past.length, redo: next.length, versions: (universe.versions || []).length };
    },
    png: () => world.png(),
    reset: (task) => {
      if (task === 'free') return;
      apply(task === 'empty' ? { name: 'Empty', objects: [], dimensions: T.starter().dimensions } : T.starter());
    },
    place: (piece, action) => placeAt({ x: +action.x || 0, y: +action.y || 0, z: +action.z || 0 }, T.makeObject(piece, { color: action.color, scale: action.scale, pose: action.pose, text: action.text })),
    update: (id, patch) => { if (!world.find(id)) return null; world.select(id); const { type: _t, id: _i, ...rest } = patch; updateSelected(rest); return world.find(id); },
    remove: (id) => { if (!world.find(id)) return false; world.select(id); removeSelected(); return true; },
    select: (id) => { world.select(id); paint(); },
    duplicate: (id) => { if (id) world.select(id); if (!world.selected) return null; duplicateSelected(); return world.find(world.selected); },
    undo, redo,
    look: (a) => { world.setCamera({ yaw: Number.isFinite(+a.yaw) ? +a.yaw : world.cam.yaw, pitch: Number.isFinite(+a.pitch) ? +a.pitch : world.cam.pitch }); },
    walkTo: (a) => { world.setCamera({ x: Number.isFinite(+a.x) ? +a.x : world.cam.x, y: Number.isFinite(+a.y) ? +a.y : world.cam.y, z: Number.isFinite(+a.z) ? +a.z : world.cam.z }); },
    fly: (on) => { world.fly = on; paint(); },
    setWorld: (a) => { if (a.units) universe.dimensions.units = a.units; if (Number.isFinite(+a.ambient)) universe.ambient = +a.ambient; if (Number.isFinite(+a.sun)) universe.sun = +a.sun; world.setLights(universe.ambient, universe.sun); changed(); },
    saveVersion: (name) => { const v = { at: new Date().toISOString(), label: String(name || '').slice(0, 60), objects: clone(world.objects) }; universe.versions = [...(universe.versions || []), v].slice(-20); persist(); paint(); return { id: universe.versions.length, name: v.label || `Version ${universe.versions.length}` }; },
    restoreVersion: (ref) => { const versions = universe.versions || []; const v = versions[+ref - 1] || versions.find((x) => x.label === ref); if (!v) return false; mark(); world.replace(v.objects); changed(); return true; },
    changed: () => paint(),
  });
  Studio.tools({
    describe: sim.describe,
    reset: (seed, task) => sim.reset(seed, task),
    observe: (o) => sim.observe(o || {}),
    act: (a) => sim.act(a, 'agent'),
    png: () => world.png(),
    universe_card: (o) => sim.card(o || {}),
    log: () => sim.log(),
    async save_universe({ name } = {}) { if (name) named(String(name).slice(0, 60)); const r = await Studio.saveResult(await fileBlob(), `${Studio.baseName($('#name').value || 'Universe')}.universe.json`); Studio.unsaved(false); return r; },
  });

  (async () => {
    const keptLook = await host.recall('look');
    if (keptLook) { try { look = { ...look, ...JSON.parse(keptLook) }; } catch { /* keep defaults */ } }
    const keptPanes = await host.recall('panes');
    if (keptPanes) { try { const panes = JSON.parse(keptPanes); if (typeof panes.universes === 'boolean') universesOpen = panes.universes; if (typeof panes.files === 'boolean' && Studio.library) Studio.library.toggle(panes.files); if (Number.isFinite(+panes.filesWidth)) filesWidth = Math.max(180, Math.min(420, +panes.filesWidth)); if (Number.isFinite(+panes.universesWidth)) universesWidth = Math.max(180, Math.min(420, +panes.universesWidth)); } catch { /* keep defaults */ } }
    applyPaneSizes();
    world.setLook(look);
    const kept = await host.recall('universe');
    if (kept) { try { apply(JSON.parse(kept), { keepHistory: true }); } catch { apply(T.starter()); } }
    else apply(T.starter());
    const keptName = await host.recall('name'); if (keptName) named(keptName);
    ready = true;
    try { await world.loadPhysics(); } catch (e) { toast(e.message || 'Physics could not start'); }
    if (innerWidth <= 760) inspect = false;
    setTool('cube', { structural: true, scale: T.QUICK[0].scale });
    world.start(); paint(); pollPad();
    new ResizeObserver(() => world.resize()).observe($('#stage'));
  })();
})();
