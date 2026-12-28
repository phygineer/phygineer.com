// Wallpaper Studio: generate wallpapers with the System renderer, saved on this device.
(() => {
  'use strict';
  const { $, $$, h, toast, host } = Studio;
  const { renderWallpaper, exportWallpaper } = WallpaperCanvas;
  const { ART, PRESET_STYLES, RANDOM_PALETTES } = WallpaperPalette;
  const SIZES = [
    ['Desktop', 1920, 1080], ['Laptop', 1440, 900], ['Phone', 1080, 1920],
    ['Square', 1080, 1080], ['Ultrawide', 2560, 1080],
  ];
  const PATTERNS = ['dots', 'lines', 'grid', 'hexagons', 'waves', 'stars', 'checker'];
  const SHAPES = ['circle', 'ring', 'hexagon', 'star', 'rect'];
  const PARTICLES = ['stars', 'snow', 'fireflies', 'orbs', 'sparkles'];
  const ANIM = { enabled: false, type: 'float', duration: 4, amplitude: 0.5, delay: 0 };
  const uid = () => Math.random().toString(36).slice(2, 10);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const rand = (a, b) => a + Math.random() * (b - a);
  const chance = (p) => Math.random() < p;

  let project = fresh();
  let selected = null;

  function fresh() {
    return {
      id: uid(), name: 'Untitled Wallpaper', width: 1920, height: 1080,
      background: { type: 'linear', colors: [{ id: uid(), color: ART.indigo, position: 0 }, { id: uid(), color: ART.plum, position: 1 }], angle: 135, centerX: 0.5, centerY: 0.5, grain: 0, vignette: 0 },
      layers: [], animDuration: 4, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
  }

  function paint() {
    const canvas = $('#view');
    renderWallpaper(canvas, project, 0);
    persist();
  }

  function persist() {
    host.keep('project', JSON.stringify(project));
    host.keep('name', $('#name').value);
  }

  function syncForm() {
    $('#bg-type').value = project.background.type;
    $('#bg-angle').value = project.background.angle;
    $('#bg-angle-out').textContent = `${project.background.angle}°`;
    $('#c1').value = project.background.colors[0]?.color || '#667eea';
    $('#c2').value = project.background.colors[1]?.color || project.background.colors[0]?.color || '#764ba2';
    $('#grain').value = Math.round((project.background.grain || 0) * 100);
    $('#grain-out').textContent = $('#grain').value;
    $('#vignette').value = Math.round((project.background.vignette || 0) * 100);
    $('#vignette-out').textContent = $('#vignette').value;
    for (const btn of $$('#sizes button')) btn.setAttribute('aria-pressed', String(+btn.dataset.w === project.width && +btn.dataset.h === project.height));
    renderLayers();
  }

  function renderLayers() {
    const box = $('#layers');
    box.replaceChildren(...project.layers.map((layer, i) => {
      const card = h('div', { class: 'layer' });
      card.append(h('div', {}, h('b', { text: layer.name }), h('small', { text: layer.kind })));
      const acts = h('div', { class: 'acts' });
      acts.append(h('button', { class: 'btn sm ghost', type: 'button', text: layer.visible ? 'Hide' : 'Show', onclick: () => { layer.visible = !layer.visible; paint(); renderLayers(); } }));
      acts.append(h('button', { class: 'btn sm ghost danger', type: 'button', text: 'Remove', onclick: () => { project.layers.splice(i, 1); if (selected === layer.id) selected = null; paint(); renderLayers(); } }));
      card.append(acts);
      if (selected === layer.id) card.append(layerFields(layer));
      card.addEventListener('click', (e) => { if (e.target.closest('button, input, select')) return; selected = layer.id; renderLayers(); });
      return card;
    }));
  }

  function layerFields(layer) {
    const fields = h('div', { class: 'fields' });
    const add = (label, el) => fields.append(h('div', { class: 'field' }, h('label', { text: label }), el));
    if (layer.kind === 'text') {
      const input = h('input', { class: 'input', value: layer.text });
      input.addEventListener('input', () => { layer.text = input.value; paint(); });
      add('Text', input);
      const size = h('input', { type: 'range', min: 3, max: 20, value: layer.fontSize });
      size.addEventListener('input', () => { layer.fontSize = +size.value; paint(); });
      add('Size', size);
    } else if (layer.kind === 'pattern') {
      const sel = h('select', { class: 'input' }, ...PATTERNS.map((p) => h('option', { value: p, text: p, selected: layer.pattern === p })));
      sel.addEventListener('change', () => { layer.pattern = sel.value; paint(); });
      add('Pattern', sel);
    } else if (layer.kind === 'shape') {
      const sel = h('select', { class: 'input' }, ...SHAPES.map((p) => h('option', { value: p, text: p, selected: layer.shape === p })));
      sel.addEventListener('change', () => { layer.shape = sel.value; paint(); });
      add('Shape', sel);
    } else if (layer.kind === 'particle') {
      const sel = h('select', { class: 'input' }, ...PARTICLES.map((p) => h('option', { value: p, text: p, selected: layer.preset === p })));
      sel.addEventListener('change', () => { layer.preset = sel.value; paint(); });
      add('Particles', sel);
    }
    const color = h('input', { class: 'input', type: 'color', value: layer.color || '#ffffff' });
    color.addEventListener('input', () => { layer.color = color.value; paint(); });
    add('Colour', color);
    return fields;
  }

  function addLayer(kind) {
    const base = { id: uid(), visible: true, anim: { ...ANIM }, opacity: 1 };
    if (kind === 'text') project.layers.push({ ...base, kind, name: 'Text', text: 'Hello', fontFamily: 'Inter', fontSize: 8, color: ART.white, x: 0.5, y: 0.5, rotation: 0, bold: true, italic: false, align: 'center', shadowColor: ART.black, shadowBlur: 0, outline: false, outlineColor: ART.black });
    if (kind === 'pattern') project.layers.push({ ...base, kind, name: 'Pattern', pattern: 'dots', color: ART.white, opacity: 0.15, scale: 1, rotation: 0 });
    if (kind === 'shape') project.layers.push({ ...base, kind, name: 'Shape', shape: 'circle', x: 0.5, y: 0.5, size: 0.2, color: ART.white, opacity: 0.9, rotation: 0, filled: true, strokeColor: ART.white, strokeWidth: 0 });
    if (kind === 'particle') project.layers.push({ ...base, kind, name: 'Particles', preset: 'stars', color: ART.white, opacity: 0.8, count: 80, speed: 1, size: 1, seed: Math.floor(Math.random() * 9999) });
    selected = project.layers.at(-1).id;
    paint();
    renderLayers();
  }

  function randomize() {
    const palette = [...pick(RANDOM_PALETTES)];
    if (chance(0.5)) palette.reverse();
    const accent = palette.at(-1);
    project.background = {
      type: pick(['linear', 'linear', 'radial', 'conic', 'mesh']),
      colors: palette.map((color, i) => ({ id: uid(), color, position: i / (palette.length - 1) })),
      angle: Math.round(rand(0, 360)), centerX: rand(0.25, 0.75), centerY: rand(0.2, 0.8),
      grain: chance(0.5) ? rand(0.05, 0.2) : 0, vignette: chance(0.6) ? rand(0.15, 0.45) : 0,
    };
    project.layers = [];
    if (chance(0.75)) project.layers.push({ id: uid(), kind: 'pattern', name: 'Pattern', visible: true, pattern: pick(PATTERNS), color: chance(0.6) ? ART.white : accent, opacity: rand(0.04, 0.22), scale: rand(0.6, 2.6), rotation: pick([0, 15, 30, 45]), anim: { ...ANIM } });
    if (chance(0.6)) project.layers.push({ id: uid(), kind: 'shape', name: 'Shape', visible: true, shape: pick(SHAPES), x: rand(0.15, 0.85), y: rand(0.15, 0.85), size: rand(0.1, 0.4), color: pick(palette.slice(1)), opacity: rand(0.2, 0.55), rotation: 0, filled: true, strokeColor: ART.white, strokeWidth: 0, anim: { ...ANIM } });
    if (chance(0.65)) project.layers.push({ id: uid(), kind: 'particle', name: 'Particles', visible: true, preset: pick(PARTICLES), color: chance(0.5) ? ART.white : accent, opacity: rand(0.5, 0.95), count: Math.round(rand(30, 140)), speed: rand(0.5, 1.5), size: rand(0.6, 1.8), seed: Math.floor(Math.random() * 9999), anim: { ...ANIM } });
    selected = null;
    syncForm();
    paint();
  }

  async function savePng() {
    const blob = await exportWallpaper(project, 'png', 0.95, 0);
    const name = ($('#name').value || 'wallpaper').replace(/[\\/:*?"<>|]+/g, '_') + '.png';
    return new File([blob], name, { type: 'image/png' });
  }

  // Size chips and presets
  $('#sizes').append(...SIZES.map(([label, w, ht]) => h('button', { type: 'button', 'data-w': w, 'data-h': ht, text: label, onclick: () => { project.width = w; project.height = ht; syncForm(); paint(); } })));
  $('#presets').append(...PRESET_STYLES.map((preset) => h('button', { type: 'button', text: preset.name, onclick: () => { project.background = { ...preset.bg, grain: project.background.grain, vignette: project.background.vignette }; syncForm(); paint(); } })));
  $('#add-layer').addEventListener('click', (e) => { const kind = e.target.closest('button')?.dataset.kind; if (kind) addLayer(kind); });
  $('#randomize').onclick = randomize;
  $('#bg-type').onchange = () => { project.background.type = $('#bg-type').value; paint(); };
  $('#bg-angle').oninput = () => { project.background.angle = +$('#bg-angle').value; $('#bg-angle-out').textContent = `${project.background.angle}°`; paint(); };
  $('#c1').oninput = () => { project.background.colors[0] = { id: project.background.colors[0]?.id || uid(), color: $('#c1').value, position: 0 }; paint(); };
  $('#c2').oninput = () => { project.background.colors[1] = { id: project.background.colors[1]?.id || uid(), color: $('#c2').value, position: 1 }; paint(); };
  $('#grain').oninput = () => { project.background.grain = +$('#grain').value / 100; $('#grain-out').textContent = $('#grain').value; paint(); };
  $('#vignette').oninput = () => { project.background.vignette = +$('#vignette').value / 100; $('#vignette-out').textContent = $('#vignette').value; paint(); };
  $('#save').onclick = () => Studio.task('Could not save', async () => {
    const file = await savePng();
    await Studio.output(file, file.name);
  });
  $('#name').addEventListener('input', persist);

  (async () => {
    try {
      const saved = await host.recall('project');
      if (saved) project = JSON.parse(saved);
      const name = await host.recall('name');
      if (name) $('#name').value = name;
    } catch { /* first run */ }
    syncForm();
    paint();
  })();
})();
