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

// Signal field: a lattice of dots displaced by two slowly orbiting wave
// sources. Their ripples interfere; the pointer adds a third source.

const SPACING = 22;
const WAVELENGTH = 120;
const K = (Math.PI * 2) / WAVELENGTH;
const OMEGA = 1.6;
let dots = [];
let pointerGain = 0;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

runStage(document.getElementById('stage-canvas'), {
  resize({ width, height }) {
    dots = [];
    const cols = Math.ceil(width / SPACING) + 1;
    const rows = Math.ceil(height / SPACING) + 1;
    const ox = (width - (cols - 1) * SPACING) / 2;
    const oy = (height - (rows - 1) * SPACING) / 2;
    const narrow = width < 760;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const x = ox + c * SPACING;
        const y = oy + r * SPACING;
        const w = narrow ? 0.55 : 0.15 + 0.85 * smooth(width * 0.25, width * 0.75, x);
        dots.push({ x, y, w });
      }
    }
  },

  draw({ ctx, width, height, pointer, colors }, t, dt) {
    const cx = width < 760 ? width * 0.5 : width * 0.7;
    const cy = height * 0.5;
    const orbit = Math.min(width, height) * 0.18;
    const sources = [
      { x: cx + Math.cos(t * 0.21) * orbit, y: cy + Math.sin(t * 0.27) * orbit, g: 1 },
      { x: cx + Math.cos(t * 0.21 + Math.PI) * orbit, y: cy + Math.sin(t * 0.27 + Math.PI) * orbit, g: 1 },
    ];

    pointerGain += ((pointer.active ? 1 : 0) - pointerGain) * Math.min(1, dt * 3);
    if (pointerGain > 0.01) sources.push({ x: pointer.x, y: pointer.y, g: pointerGain * 0.9 });

    const reach = Math.max(width, height) * 0.9;
    const total = sources.reduce((s, src) => s + src.g, 0);

    for (const dot of dots) {
      let h = 0;
      for (const src of sources) {
        const d = Math.hypot(dot.x - src.x, dot.y - src.y);
        const falloff = 1 / (1 + d / 260);
        h += Math.sin(K * d - OMEGA * t) * falloff * src.g;
      }
      h /= total * 0.75;
      const fade = 1 - smooth(reach * 0.45, reach, Math.hypot(dot.x - cx, dot.y - cy));
      const a = dot.w * fade;
      if (a < 0.02) continue;

      const lift = Math.max(0, h);
      ctx.globalAlpha = Math.min(0.9, (0.1 + 0.75 * Math.abs(h)) * a);
      ctx.fillStyle = h >= 0 ? colors.accent : colors.cyan;
      ctx.beginPath();
      ctx.arc(dot.x, dot.y - lift * 3, 0.7 + lift * 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = 1;
  },
});
