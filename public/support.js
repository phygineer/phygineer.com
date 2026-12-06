import { initHeaderMenu } from './ui.js';
import { runStage } from './stage.js';

initHeaderMenu();

const EMAIL = 'support@phygineer.com';
const copyBtn = document.getElementById('copy-email-btn');

copyBtn?.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(EMAIL);
    copyBtn.textContent = 'Copied';
  } catch {
    copyBtn.textContent = EMAIL;
  }
  setTimeout(() => {
    copyBtn.textContent = 'Copy address';
  }, 1800);
});

// Signal: rings radiate from a glowing emitter that drifts gently toward the
// pointer. A few dozen strokes per frame.

const EMIT_EVERY = 1.6; // seconds between rings
const SPEED = 70; // px per second
const rings = [];
const emitter = { x: 0, y: 0, home: { x: 0, y: 0 } };
let sinceEmit = 0;
let maxRadius = 0;

function layout({ width, height }) {
  const wide = width >= 760;
  emitter.home.x = wide ? width * 0.72 : width * 0.5;
  emitter.home.y = wide ? height * 0.5 : height * 0.82;
  emitter.x = emitter.home.x;
  emitter.y = emitter.home.y;
  maxRadius = Math.hypot(Math.max(emitter.home.x, width - emitter.home.x), height) * (wide ? 0.62 : 0.75);
}

function render({ ctx, width, height, colors }, t) {
  ctx.clearRect(0, 0, width, height);

  ctx.lineWidth = 1;
  for (const ring of rings) {
    const k = ring.r / maxRadius;
    const alpha = Math.pow(1 - k, 1.8) * 0.55;
    if (alpha <= 0.005) continue;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = ring.cyan ? colors.cyan : colors.accent;
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, ring.r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Emitter core
  const pulse = 0.85 + 0.15 * Math.sin(t * 2.4);
  const glow = ctx.createRadialGradient(emitter.x, emitter.y, 0, emitter.x, emitter.y, 46 * pulse);
  glow.addColorStop(0, colors.accent);
  glow.addColorStop(1, 'transparent');
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(emitter.x, emitter.y, 46 * pulse, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = colors.accent;
  ctx.beginPath();
  ctx.arc(emitter.x, emitter.y, 3, 0, Math.PI * 2);
  ctx.fill();
}

runStage(document.getElementById('stage-canvas'), {
  resize(state) {
    layout(state);
    rings.length = 0;
    // Start with rings already in flight so the first frame is not empty.
    for (let r = 0; r < maxRadius; r += SPEED * EMIT_EVERY) {
      rings.push({ x: emitter.x, y: emitter.y, r, cyan: rings.length % 3 === 2 });
    }
  },

  draw(state, t, dt) {
    const { pointer } = state;
    const target = pointer.active
      ? { x: emitter.home.x + (pointer.x - emitter.home.x) * 0.35, y: emitter.home.y + (pointer.y - emitter.home.y) * 0.35 }
      : emitter.home;
    const ease = 1 - Math.pow(0.04, dt);
    emitter.x += (target.x - emitter.x) * ease;
    emitter.y += (target.y - emitter.y) * ease;

    sinceEmit += dt;
    if (sinceEmit >= EMIT_EVERY) {
      sinceEmit -= EMIT_EVERY;
      rings.unshift({ x: emitter.x, y: emitter.y, r: 0, cyan: Math.random() < 0.33 });
    }
    for (const ring of rings) ring.r += SPEED * dt;
    while (rings.length && rings[rings.length - 1].r > maxRadius) rings.pop();

    render(state, t);
  },

  still(state) {
    render(state, 0);
  },
});
