// Falling-notes Video Style Dialog (System VideoStyleDialog.tsx parity).
// Live looping preview strip + all 9 presets + Motion, Notes, Strike effects,
// Keyboard, Background, and Export settings.
(function (root) {
  'use strict';

  const C = root.MusicCore;
  const RESOLUTIONS = [
    { label: '540p · fastest', width: 960, height: 540 },
    { label: '720p', width: 1280, height: 720 },
    { label: '1080p', width: 1920, height: 1080 },
    { label: '1440p', width: 2560, height: 1440 },
    { label: '4K', width: 3840, height: 2160 },
    { label: 'Square 1080', width: 1080, height: 1080 },
    { label: 'Vertical 1080', width: 1080, height: 1920 },
  ];

  function openStyleDialog({ style, tracks, notes, bpm, onChange }) {
    const { h, icon } = Studio;
    let draft = C.normalizeStyle(style);
    let raf = 0;

    const previewCanvas = h('canvas', { class: 'vsd-preview' });
    const bodyEl = h('div', { class: 'vsd__body' });
    const saveNote = h('span', { class: 'vsd__save-state', role: 'status', 'aria-live': 'polite' }, 'Changes apply live');
    const doneBtn = h('button', { type: 'button', class: 'btn primary sm', onclick: () => dialog.close() }, 'Done');
    const closeBtn = h('button', { type: 'button', class: 'btn ghost sm icon', title: 'Close', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('x'));

    const dialog = h('dialog', { class: 'vsd-dialog', 'aria-label': 'Video style' },
      h('div', { class: 'vsd' },
        h('div', { class: 'vsd__header' }, h('strong', {}, 'Video style'), closeBtn),
        previewCanvas,
        bodyEl,
        h('div', { class: 'vsd__footer' }, saveNote, doneBtn),
      ),
    );

    const makeScene = (s) => {
      const sc = C.createScene(tracks, notes, bpm, s, '');
      if (sc.notes.length > 0) return { scene: sc, loopSec: Math.min(sc.endSec + 1, 12) };
      const demoTrack = { id: 'demo', name: 'Demo', instrument: 'piano', volume: 1, muted: false, solo: false };
      const demoNotes = [60, 62, 64, 65, 67, 69, 71, 72].map((midi, i) => ({
        id: `d${i}`, track: 'demo', midi, start: i * 0.5, duration: 0.45, velocity: 0.8,
      }));
      return { scene: C.createScene([demoTrack], demoNotes, 120, s, ''), loopSec: 6 };
    };

    let previewData = makeScene(draft);
    const renderer = new C.FallingNotesRenderer(previewData.scene, draft);

    function emit(next, rebuildControls = false) {
      draft = C.normalizeStyle(next);
      renderer.setStyle(draft);
      previewData = makeScene(draft);
      renderer.setScene(previewData.scene);
      onChange(draft);
      saveNote.textContent = 'Saved';
      if (rebuildControls) buildControls();
    }

    const row = (label, hint, ...controls) => h('div', { class: 'vsd-row' },
      h('span', { class: 'vsd-row__label' }, label, hint ? h('span', { class: 'vsd-row__hint' }, hint) : null),
      h('span', { class: 'vsd-row__control' }, ...controls),
    );

    const slider = (value, min, max, step, onVal, fmt) => {
      const valEl = h('span', { class: 'vsd-value' }, fmt ? fmt(value) : String(value));
      const inp = h('input', {
        type: 'range', class: 'vsd-slider', min, max, step, value,
        oninput: (e) => {
          const v = Number(e.target.value);
          valEl.textContent = fmt ? fmt(v) : String(v);
          onVal(v);
        },
      });
      return [inp, valEl];
    };

    const color = (value, onVal) => {
      const alpha = value.length === 9 ? value.slice(7) : '';
      return h('input', {
        type: 'color', class: 'vsd-color', value: value.slice(0, 7),
        oninput: (e) => onVal(e.target.value + alpha),
      });
    };

    const check = (checked, label, onVal) => h('label', { class: 'vsd-check' },
      h('input', { type: 'checkbox', checked, onchange: (e) => onVal(e.target.checked) }),
      label ? h('span', {}, label) : null,
    );

    const sel = (value, options, onVal) => h('select', {
      class: 'input vsd-select',
      onchange: (e) => onVal(e.target.value),
    }, ...options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));

    function buildControls() {
      const activePreset = C.matchingPreset(draft);
      const isDefault = C.stylesEqual(draft, C.DEFAULT_VIDEO_STYLE);
      const setTop = (patch, rebuild = false) => emit({ ...draft, ...patch }, rebuild);
      const setNote = (patch, rebuild = false) => emit({ ...draft, note: { ...draft.note, ...patch } }, rebuild);
      const setBg = (patch, rebuild = false) => emit({ ...draft, background: { ...draft.background, ...patch } }, rebuild);
      const setKb = (patch, rebuild = false) => emit({ ...draft, keyboard: { ...draft.keyboard, ...patch } }, rebuild);
      const setFx = (patch, rebuild = false) => emit({ ...draft, effects: { ...draft.effects, ...patch } }, rebuild);

      bodyEl.replaceChildren(
        // Presets
        h('div', { class: 'vsd__presets' },
          ...C.STYLE_PRESETS.map((p) => h('button', {
            type: 'button',
            class: `btn sm vsd__preset${activePreset === p.id ? ' primary vsd__preset--active' : ''}`,
            title: p.description,
            'aria-pressed': String(activePreset === p.id),
            onclick: () => emit(C.applyPreset(p.id), true),
          }, p.label)),
          h('button', {
            type: 'button',
            class: 'btn ghost sm icon vsd__preset vsd__reset',
            title: 'Back to the default look',
            'aria-label': 'Reset style to default',
            'aria-pressed': String(isDefault),
            onclick: () => emit(C.DEFAULT_VIDEO_STYLE, true),
          }, icon('undo')),
        ),

        // Motion
        h('section', { class: 'vsd__section' },
          h('h6', { class: 'vsd__title' }, 'Motion'),
          row('Fall speed', 'seconds of music on screen', ...slider(draft.fallSeconds, 1, 10, 0.5, (v) => setTop({ fallSeconds: v }), (v) => `${v}s`)),
          row('Direction', null, check(draft.reverse, 'Rise from the bottom', (v) => setTop({ reverse: v }))),
          row('Keyboard range', null, check(draft.autoRange, 'Fit to the song', (v) => setTop({ autoRange: v }, true))),
          !draft.autoRange ? row('Lowest key', null, ...slider(draft.midiLow, 21, 96, 1, (v) => setTop({ midiLow: Math.min(v, draft.midiHigh - 11) }), (v) => C.midiToNoteName(v))) : null,
          !draft.autoRange ? row('Highest key', null, ...slider(draft.midiHigh, 33, 108, 1, (v) => setTop({ midiHigh: Math.max(v, draft.midiLow + 11) }), (v) => C.midiToNoteName(v))) : null,
        ),

        // Notes
        h('section', { class: 'vsd__section' },
          h('h6', { class: 'vsd__title' }, 'Notes'),
          row('Colour', null, sel(draft.note.colorMode, [
            ['track', 'By instrument'],
            ['pitch', 'Pitch rainbow'],
            ['hand', 'Left / right hand'],
            ['custom', 'One colour'],
          ], (v) => setNote({ colorMode: v }, true))),
          draft.note.colorMode === 'custom' ? row('Note colour', null, color(draft.note.color, (v) => setNote({ color: v }))) : null,
          draft.note.colorMode === 'hand' ? row('Left hand', null, color(draft.note.leftColor, (v) => setNote({ leftColor: v }))) : null,
          draft.note.colorMode === 'hand' ? row('Right hand', null, color(draft.note.rightColor, (v) => setNote({ rightColor: v }))) : null,
          draft.note.colorMode === 'hand' ? row('Split at', '60 is middle C', ...slider(draft.note.handSplitMidi, 21, 108, 1, (v) => setNote({ handSplitMidi: v }), (v) => C.midiToNoteName(v))) : null,
          row('Shape', null, sel(draft.note.shape, [
            ['rounded', 'Rounded'], ['square', 'Square'], ['pill', 'Pill'], ['diamond', 'Diamond'],
          ], (v) => setNote({ shape: v }, true))),
          draft.note.shape === 'rounded' ? row('Corner radius', null, ...slider(draft.note.cornerRadius, 0, 20, 1, (v) => setNote({ cornerRadius: v }), (v) => `${v}px`)) : null,
          row('Glow', null, ...slider(draft.note.glow, 0, 40, 1, (v) => setNote({ glow: v }), (v) => (v === 0 ? 'off' : String(v)))),
          row('Opacity', null, ...slider(draft.note.opacity, 0.2, 1, 0.05, (v) => setNote({ opacity: v }), (v) => `${Math.round(v * 100)}%`)),
          row('Spacing', 'gap between neighbours', ...slider(draft.note.gap, 0, 0.4, 0.02, (v) => setNote({ gap: v }), (v) => `${Math.round(v * 100)}%`)),
          row('Outline', null, check(draft.note.outline, '', (v) => setNote({ outline: v }, true)), draft.note.outline ? color(draft.note.outlineColor, (v) => setNote({ outlineColor: v })) : null),
          row('Distance fade', 'dim far-off notes', ...slider(draft.effects.approachFade, 0, 1, 0.05, (v) => setFx({ approachFade: v }), (v) => (v === 0 ? 'off' : `${Math.round(v * 100)}%`))),
        ),

        // Strike effects
        h('section', { class: 'vsd__section' },
          h('h6', { class: 'vsd__title' }, 'Strike effects'),
          row('Particles', null, sel(draft.effects.particles, [
            ['none', 'None'], ['sparks', 'Sparks'], ['fire', 'Fire'], ['smoke', 'Smoke'],
          ], (v) => setFx({ particles: v }, true))),
          draft.effects.particles !== 'none' ? row('Amount', null, ...slider(draft.effects.particleCount, 1, 60, 1, (v) => setFx({ particleCount: v }))) : null,
          draft.effects.particles !== 'none' ? row('Lifetime', null, ...slider(draft.effects.particleLife, 0.2, 3, 0.1, (v) => setFx({ particleLife: v }), (v) => `${v.toFixed(1)}s`)) : null,
          draft.effects.particles !== 'none' ? row('Particle colour', null,
            check(draft.effects.particleUsesNoteColor, 'Match the note', (v) => setFx({ particleUsesNoteColor: v }, true)),
            !draft.effects.particleUsesNoteColor ? color(draft.effects.particleColor, (v) => setFx({ particleColor: v })) : null,
          ) : null,
          row('Flash', null, check(draft.effects.strikeFlash, 'Burst of light on impact', (v) => setFx({ strikeFlash: v }))),
        ),

        // Keyboard
        h('section', { class: 'vsd__section' },
          h('h6', { class: 'vsd__title' }, 'Keyboard'),
          row('Show', null, check(draft.keyboard.visible, '', (v) => setKb({ visible: v }, true))),
          draft.keyboard.visible ? row('Height', null, ...slider(draft.keyboard.height, 0.1, 0.4, 0.01, (v) => setKb({ height: v }), (v) => `${Math.round(v * 100)}%`)) : null,
          draft.keyboard.visible ? row('White keys', null, color(draft.keyboard.whiteColor, (v) => setKb({ whiteColor: v }))) : null,
          draft.keyboard.visible ? row('Black keys', null, color(draft.keyboard.blackColor, (v) => setKb({ blackColor: v }))) : null,
          draft.keyboard.visible ? row('Pressed keys', null,
            check(draft.keyboard.pressUsesNoteColor, 'Match the note', (v) => setKb({ pressUsesNoteColor: v }, true)),
            !draft.keyboard.pressUsesNoteColor ? color(draft.keyboard.pressColor, (v) => setKb({ pressColor: v })) : null,
          ) : null,
          draft.keyboard.visible ? row('Shading', null, check(draft.keyboard.shading, '3D key shading', (v) => setKb({ shading: v }))) : null,
          row('Hit line', null, check(draft.keyboard.hitLine, '', (v) => setKb({ hitLine: v }, true)), draft.keyboard.hitLine ? color(draft.keyboard.hitLineColor, (v) => setKb({ hitLineColor: v })) : null),
          draft.keyboard.hitLine ? row('Hit line glow', null, ...slider(draft.keyboard.hitLineGlow, 0, 40, 1, (v) => setKb({ hitLineGlow: v }), (v) => (v === 0 ? 'off' : String(v)))) : null,
        ),

        // Background
        h('section', { class: 'vsd__section' },
          h('h6', { class: 'vsd__title' }, 'Background'),
          row('Fill', null, sel(draft.background.kind, [['solid', 'Solid'], ['gradient', 'Gradient']], (v) => setBg({ kind: v }, true))),
          row(draft.background.kind === 'gradient' ? 'Top' : 'Colour', null, color(draft.background.color, (v) => setBg({ color: v }))),
          draft.background.kind === 'gradient' ? row('Bottom', null, color(draft.background.color2, (v) => setBg({ color2: v }))) : null,
          row('Key guides', 'lines behind the notes', ...slider(draft.background.gridOpacity, 0, 0.5, 0.02, (v) => setBg({ gridOpacity: v }), (v) => (v === 0 ? 'off' : `${Math.round(v * 100)}%`))),
          row('Title', null, check(draft.showTitle, 'Show the song title', (v) => setTop({ showTitle: v }, true)), draft.showTitle ? color(draft.titleColor, (v) => setTop({ titleColor: v })) : null),
        ),

        // Export
        h('section', { class: 'vsd__section' },
          h('h6', { class: 'vsd__title' }, 'Export'),
          row('Resolution', null, sel(`${draft.width}x${draft.height}`, RESOLUTIONS.map((r) => [`${r.width}x${r.height}`, `${r.label} — ${r.width}×${r.height}`]), (v) => {
            const r = RESOLUTIONS.find((x) => `${x.width}x${x.height}` === v);
            if (r) setTop({ width: r.width, height: r.height });
          })),
          row('Frame rate', null, sel(String(draft.fps), [['24', '24 fps · fastest'], ['30', '30 fps'], ['60', '60 fps · smoothest']], (v) => setTop({ fps: Number(v) }))),
          h('p', { class: 'vsd__export-hint' }, 'Lower resolution and frame rate export faster. 720p at 30 fps is a good balance.'),
        ),
      );
    }

    buildControls();
    document.body.append(dialog);
    dialog.showModal();

    const ctx = previewCanvas.getContext('2d', { alpha: false });
    let t = 0, lastMs = performance.now();
    const tick = () => {
      const now = performance.now();
      const dt = Math.min((now - lastMs) / 1000, 0.1);
      lastMs = now;
      t += dt;
      if (t > previewData.loopSec) { t = 0; renderer.reset(); }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(previewCanvas.clientWidth * dpr));
      const hgt = Math.max(1, Math.round(previewCanvas.clientHeight * dpr));
      if (previewCanvas.width !== w || previewCanvas.height !== hgt) { previewCanvas.width = w; previewCanvas.height = hgt; }
      renderer.drawFrame(ctx, w, hgt, t, dt);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    dialog.addEventListener('close', () => {
      cancelAnimationFrame(raf);
      dialog.remove();
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });
    return dialog;
  }

  root.MusicStyleDialog = { open: openStyleDialog };
})(globalThis);
