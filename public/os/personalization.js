const fonts = {
  System: '',
  Inter: 'Inter, system-ui, sans-serif',
  Geist: 'Geist, system-ui, sans-serif',
  Serif: 'Georgia, serif',
  Mono: 'ui-monospace, monospace',
};
const fields = {
  accent: ['Accent color', 'color'],
  font: ['Font', Object.keys(fonts)],
  size: ['Text size', [14, 16, 18, 20]],
  maximizeApps: ['Open apps maximized', 'checkbox'],
  corners: ['Window corners', [0, 8, 14, 22]],
  opacity: ['Window opacity', [80, 90, 96, 100]],
  shadow: ['Window shadows', 'checkbox'],
  dock: ['Dock position', ['bottom', 'top', 'left', 'right']],
  dockSize: ['Dock scale', [80, 90, 100, 110]],
  magnify: ['Magnify on hover', 'checkbox'],
  hideDock: ['Auto-hide dock', 'checkbox'],
  iconSize: ['Desktop icon size', [36, 44, 52, 60]],
  spacing: ['Icon spacing', [4, 14, 20, 32]],
  labels: ['Show icon labels', 'checkbox'],
  motion: ['Motion', ['system', 'fast', 'slow', 'off']],
};
const defaults = {
  accent: '', font: 'System', size: 16, maximizeApps: true, corners: 14, opacity: 96, shadow: true,
  dock: 'bottom', dockSize: 100, magnify: false, hideDock: false,
  iconSize: 52, spacing: 14, labels: true, motion: 'system',
};

export function appearanceOptions(raw) {
  const out = { ...defaults };
  for (const [key, [, type]] of Object.entries(fields)) {
    const value = raw?.[key];
    if (Array.isArray(type) ? type.includes(value)
      : type === 'checkbox' ? typeof value === 'boolean'
      : typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value)) out[key] = value;
  }
  return out;
}

export function sendAppAppearance(frame, root) {
  if (!root?.style || !frame.contentWindow) return;
  const value = name => root.style.getPropertyValue(name);
  frame.contentWindow.postMessage({
    phy: 'appearance',
    font: value('--font-sans'),
    action: value('--color-btn-primary-bg'),
    ink: value('--color-btn-primary-text'),
  }, '*');
}

export function applyAppearance(raw, root = document.documentElement) {
  const a = appearanceOptions(raw);
  const set = (name, value) => root.style.setProperty('--' + name, value);
  root.style.fontSize = a.size + 'px';
  set('font-sans', fonts[a.font]);
  set('window-radius', a.corners + 'px');
  set('window-opacity', a.opacity + '%');
  set('dock-scale', a.dockSize / 100);
  set('tile-size', a.iconSize + 'px');
  for (const key of ['dock', 'magnify', 'hideDock', 'labels', 'motion', 'shadow']) {
    root.dataset[key] = String(a[key]);
  }
  const rgb = a.accent && a.accent.match(/[a-f0-9]{2}/gi).map(n => parseInt(n, 16) / 255);
  const luminance = rgb && rgb.reduce((sum, v, i) => sum + [0.2126, 0.7152, 0.0722][i] *
    (v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), 0);
  const ink = a.accent && (luminance > 0.179 ? '#000' : '#fff');
  const readable = a.accent && 'color-mix(in srgb, ' + a.accent + ' 52%, var(--color-text))';
  for (const name of ['accent', 'btn-primary-bg']) set('color-' + name, a.accent);
  for (const name of ['accent-strong', 'accent-text', 'accent-ring']) set('color-' + name, readable);
  for (const name of ['btn-primary-text', 'btn-primary-hover-text', 'on-accent']) set('color-' + name, ink);
  set('color-btn-primary-hover-bg', a.accent);
  set('color-accent-soft', a.accent && a.accent + '25');
  for (const frame of root.querySelectorAll?.('iframe.os-app-frame') ?? []) {
    sendAppAppearance(frame, root);
  }
  const factor = { fast: 0.55, slow: 1.6, off: 0 }[a.motion];
  for (const [key, ms] of Object.entries({ fast: 140, normal: 260, window: 280 })) {
    set('duration-' + key, factor === undefined ? '' : ms * factor + 'ms');
  }
}

export function createAppearanceControls(state, card, setStatus) {
  const controls = new Map();
  const grid = document.createElement('div');
  grid.className = 'personal-grid';
  const change = (patch) => state.update(draft => {
    draft.settings.appearance = appearanceOptions({ ...draft.settings.appearance, ...patch });
  });
  for (const [key, [label, type]] of Object.entries(fields)) {
    const row = document.createElement('label');
    row.textContent = label;
    const input = document.createElement(Array.isArray(type) ? 'select' : 'input');
    if (Array.isArray(type)) {
      for (const value of type) {
        const unit = ['opacity', 'dockSize'].includes(key) ? '%' : typeof value === 'number' ? ' px' : '';
        input.add(new Option(value + unit, value));
      }
    } else input.type = type;
    input.onchange = () => change({ [key]: type === 'checkbox' ? input.checked
      : typeof defaults[key] === 'number' ? Number(input.value) : input.value });
    if (key === 'accent') input.oninput = () => applyAppearance({ ...state.get().settings.appearance, accent: input.value });
    row.append(input);
    controls.set(key, input);
    grid.append(row);
  }
  const tools = document.createElement('div');
  tools.className = 'os-wallpaper-actions';
  function button(text, click, parent = tools) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'os-btn os-btn-secondary';
    btn.textContent = text;
    btn.onclick = click;
    parent.append(btn);
    return btn;
  }
  const swatches = tools.cloneNode();
  for (const [name, color] of Object.entries({ Jade: '#32b498', Coral: '#f07c66', Iris: '#9476eb', Honey: '#ecae4a', Ocean: '#3597cb' })) {
    const btn = button('', () => change({ accent: color }), swatches);
    btn.style.background = color;
    btn.classList.add('personal-swatch');
    btn.title = name;
    btn.setAttribute('aria-label', name);
  }
  button('Auto accent', () => change({ accent: '' }), swatches);
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = '.json';
  file.hidden = true;
  const save = (theme, appearance) => state.update({ settings: { theme, appearance: appearanceOptions(appearance) } });
  button('Reset theme', () => save('system', {}));
  button('Export theme', () => {
    const { theme, appearance } = state.get().settings;
    const data = { format: 'phygineer-theme@1', theme, appearance: appearanceOptions(appearance) };
    const link = document.createElement('a');
    link.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(data, null, 2));
    link.download = 'phygineer-theme.json';
    link.click();
  });
  button('Import theme', () => file.click());
  file.onchange = async () => {
    const item = file.files[0];
    file.value = '';
    if (!item) return;
    try {
      if (item.size > 32768) throw Error();
      const data = JSON.parse(await item.text());
      if (data.format !== 'phygineer-theme@1' || !['light', 'dark', 'system'].includes(data.theme)) throw Error();
      await save(data.theme, data.appearance);
      setStatus('Theme imported.');
    } catch {
      setStatus('Choose a valid Phygineer theme JSON file.', { isError: true });
    }
  };
  card.append(swatches, grid, tools, file);
  return settings => {
    const options = appearanceOptions(settings.appearance);
    for (const [key, input] of controls) {
      if (input.type === 'checkbox') input.checked = options[key];
      else input.value = options[key] || getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim();
    }
  };
}
