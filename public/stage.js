// Shared full-bleed canvas runner for the minimal About / Support pages.
// Handles DPR scaling, resize, pointer tracking, pausing when the tab is
// hidden, and prefers-reduced-motion (renders a single still frame).

export function runStage(canvas, scene) {
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pointer = { x: 0, y: 0, active: false };
  const state = { width: 1, height: 1, ctx, pointer, colors: readColors() };

  let raf = 0;
  let last = performance.now();
  let time = 0;

  function readColors() {
    const s = getComputedStyle(document.documentElement);
    const light = window.matchMedia('(prefers-color-scheme: light)').matches;
    return {
      accent: s.getPropertyValue('--accent').trim() || '#22c55e',
      cyan: light ? '#0284c7' : '#38bdf8',
      ink: light ? '15, 23, 42' : '230, 237, 243',
    };
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const resized = Math.abs(rect.width - state.width) > 1 || Math.abs(rect.height - state.height) > 1;
    state.width = Math.max(1, rect.width);
    state.height = Math.max(1, rect.height);
    canvas.width = Math.floor(state.width * dpr);
    canvas.height = Math.floor(state.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (resized) scene.resize?.(state);
    if (reducedMotion) frame(performance.now());
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;
    ctx.clearRect(0, 0, state.width, state.height);
    scene.draw(state, time, reducedMotion ? 0 : dt);
    if (!reducedMotion) raf = requestAnimationFrame(frame);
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
    cancelAnimationFrame(raf);
    if (!document.hidden) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  });

  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    state.colors = readColors();
  });

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(resize).observe(host);
  } else {
    window.addEventListener('resize', resize);
  }

  resize();
  scene.resize?.(state);
  if (!reducedMotion) raf = requestAnimationFrame(frame);
  else frame(performance.now());
}
