// Shared full-bleed canvas runner for the minimal About / Support pages.
// Handles DPR scaling, resize, pointer tracking, pausing when the tab is
// hidden, and prefers-reduced-motion (renders a single settled frame).
// Scenes clear (or fade) the canvas themselves.

export function runStage(canvas, scene) {
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pointer = { x: 0, y: 0, active: false };
  const state = { width: 0, height: 0, ctx, pointer, colors: readColors(), reducedMotion };

  let raf = 0;
  let last = 0;
  let time = 0;

  function readColors() {
    const s = getComputedStyle(document.documentElement);
    const light = window.matchMedia('(prefers-color-scheme: light)').matches;
    return {
      accent: s.getPropertyValue('--accent').trim() || '#22c55e',
      cyan: light ? '#0284c7' : '#38bdf8',
      light,
    };
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    if (width === state.width && height === state.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.width = width;
    state.height = height;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    scene.resize?.(state);
    if (reducedMotion) scene.still?.(state);
  }

  function frame(now) {
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    time += dt;
    scene.draw(state, time, dt);
    raf = requestAnimationFrame(frame);
  }

  function start() {
    cancelAnimationFrame(raf);
    last = 0;
    raf = requestAnimationFrame(frame);
  }

  const host = canvas.parentElement;
  host.addEventListener('pointermove', (event) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = event.clientX - rect.left;
    pointer.y = event.clientY - rect.top;
    pointer.active = true;
  });
  host.addEventListener('pointerleave', () => {
    pointer.active = false;
  });

  document.addEventListener('visibilitychange', () => {
    if (reducedMotion) return;
    if (document.hidden) cancelAnimationFrame(raf);
    else start();
  });

  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    state.colors = readColors();
    state.ctx.clearRect(0, 0, state.width, state.height);
    if (reducedMotion) scene.still?.(state);
  });

  if (typeof ResizeObserver === 'function') new ResizeObserver(resize).observe(host);
  else window.addEventListener('resize', resize);

  resize();
  if (!reducedMotion) start();
  // Fade the canvas in once it has content, so the text is never waiting on it.
  requestAnimationFrame(() => canvas.classList.add('is-live'));
}
