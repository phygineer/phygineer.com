/**
 * Mount the interactive damped harmonic oscillator onto the host element.
 */
export function mountOscillator(root, { fullScreen = false } = {}) {
  if (!root) return;

  root.innerHTML = `
    <div class="canvas-wrap ${fullScreen ? 'fs-canvas-wrap' : ''}">
      <canvas class="wave-canvas" aria-label="Interactive damped harmonic wave simulation"></canvas>
    </div>
    <div class="controls ${fullScreen ? 'fs-controls' : ''}">
      <label class="control">
        <span class="mono">Frequency (ω)</span>
        <input class="freq-slider" type="range" min="0.8" max="5.0" step="0.1" value="2.4" />
      </label>
      <label class="control">
        <span class="mono">Damping (ζ)</span>
        <input class="damp-slider" type="range" min="0.00" max="0.30" step="0.01" value="0.08" />
      </label>
      <div class="control-actions">
        <span class="readout mono osc-readout">ω = 2.40 · ζ = 0.08</span>
        <button type="button" class="btn mono toggle-sim">Pause</button>
        <button type="button" class="btn btn-ghost mono reset-sim">Reset</button>
      </div>
    </div>
  `;

  const wrap = root.querySelector('.canvas-wrap');
  const canvas = root.querySelector('.wave-canvas');
  const ctx = canvas.getContext('2d');
  const freqSlider = root.querySelector('.freq-slider');
  const dampSlider = root.querySelector('.damp-slider');
  const readout = root.querySelector('.osc-readout');
  const toggleBtn = root.querySelector('.toggle-sim');
  const resetBtn = root.querySelector('.reset-sim');

  let omega = Number(freqSlider.value);
  let zeta = Number(dampSlider.value);
  let phase = 0;
  let running = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let lastFrame = performance.now();
  let rafId = null;

  function updateReadout() {
    readout.textContent = `ω = ${omega.toFixed(2)} · ζ = ${zeta.toFixed(2)}`;
    toggleBtn.textContent = running ? 'Pause' : 'Resume';
  }

  function renderFrame(now) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    if (running) phase += dt * 2.2;

    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;

    const midY = height / 2;
    const amp = height * 0.36;
    const styles = getComputedStyle(document.documentElement);
    const accent = styles.getPropertyValue('--accent').trim() || '#22c55e';
    const border = styles.getPropertyValue('--border').trim() || 'rgba(255,255,255,0.12)';
    const muted = styles.getPropertyValue('--muted').trim() || '#8b949e';

    ctx.clearRect(0, 0, width, height);

    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    for (let x = 0; x < width; x += 48) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    ctx.stroke();

    ctx.strokeStyle = muted;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    for (let px = 0; px <= width; px += 4) {
      const t = (px / width) * 6.5;
      const env = amp * Math.exp(-zeta * omega * t);
      if (px === 0) ctx.moveTo(px, midY - env);
      else ctx.lineTo(px, midY - env);
    }
    for (let px = 0; px <= width; px += 4) {
      const t = (px / width) * 6.5;
      const env = amp * Math.exp(-zeta * omega * t);
      if (px === 0) ctx.moveTo(px, midY + env);
      else ctx.lineTo(px, midY + env);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    const omegaD = omega * Math.sqrt(Math.max(0.05, 1 - zeta * zeta));
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let px = 0; px <= width; px += 2) {
      const t = (px / width) * 6.5;
      const y = midY - amp * Math.exp(-zeta * omega * t) * Math.cos(omegaD * t * 2.4 - phase);
      if (px === 0) ctx.moveTo(px, y);
      else ctx.lineTo(px, y);
    }
    ctx.stroke();
  }

  function resizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const rect = wrap.getBoundingClientRect();
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderFrame(performance.now());
  }

  function tick(now) {
    renderFrame(now);
    rafId = running ? requestAnimationFrame(tick) : null;
  }

  function startLoop() {
    if (running && rafId === null) {
      lastFrame = performance.now();
      rafId = requestAnimationFrame(tick);
    }
  }

  freqSlider.addEventListener('input', () => {
    omega = Number(freqSlider.value);
    updateReadout();
    if (!running) renderFrame(performance.now());
  });

  dampSlider.addEventListener('input', () => {
    zeta = Number(dampSlider.value);
    updateReadout();
    if (!running) renderFrame(performance.now());
  });

  toggleBtn.addEventListener('click', () => {
    running = !running;
    updateReadout();
    if (running) startLoop();
    else if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  });

  resetBtn.addEventListener('click', () => {
    omega = 2.4;
    zeta = 0.08;
    phase = 0;
    running = true;
    freqSlider.value = '2.4';
    dampSlider.value = '0.08';
    updateReadout();
    renderFrame(performance.now());
    startLoop();
  });

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(resizeCanvas).observe(wrap);
  } else {
    window.addEventListener('resize', resizeCanvas);
  }

  resizeCanvas();
  updateReadout();
  startLoop();
}
