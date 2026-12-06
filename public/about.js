import { initHeaderMenu } from './ui.js';
import { runStage } from './stage.js';

initHeaderMenu();

// Phase flow: particles stream through a slowly evolving smooth vector field,
// leaving soft trails, like a phase portrait of a dynamical system.

const particles = [];
let count = 0;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Where activity lives: the right side on wide screens, everywhere (dimmer) on narrow ones.
function weightAt(x, y, width, height) {
  if (width < 760) return 0.45 * (0.4 + 0.6 * smooth(height * 0.15, height * 0.9, y));
  return smooth(width * 0.32, width * 0.72, x);
}

function field(x, y, t, width, height) {
  const s = 2.6 / Math.max(width, height);
  const nx = x * s;
  const ny = y * s;
  const angle =
    Math.sin(nx * 1.7 + t * 0.07) * 1.6 +
    Math.cos(ny * 2.3 - t * 0.05) * 1.3 +
    Math.sin((nx + ny) * 1.1 + t * 0.04) * 0.9;
  return angle;
}

function spawn(p, width, height, initial) {
  const wide = width >= 760;
  p.x = wide ? width * (0.35 + Math.random() * 0.7) : Math.random() * width;
  p.y = Math.random() * height;
  p.age = initial ? Math.random() * 6 : 0;
  p.life = 4 + Math.random() * 6;
  p.speed = 26 + Math.random() * 30;
  p.cyan = Math.random() < 0.28;
  return p;
}

function step({ ctx, width, height, colors }, t, dt, fadeAlpha) {
  // Fade previous trails instead of clearing, for long smooth streaks.
  ctx.globalCompositeOperation = 'destination-out';
  ctx.globalAlpha = fadeAlpha;
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'source-over';

  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  for (const p of particles) {
    p.age += dt;
    if (p.age > p.life || p.x < -10 || p.x > width + 10 || p.y < -10 || p.y > height + 10) {
      spawn(p, width, height, false);
      continue;
    }
    const a = field(p.x, p.y, t, width, height);
    const nx = p.x + Math.cos(a) * p.speed * dt;
    const ny = p.y + Math.sin(a) * p.speed * dt;
    const life = Math.sin((p.age / p.life) * Math.PI);
    const alpha = life * weightAt(nx, ny, width, height) * 0.85;
    if (alpha > 0.01) {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = p.cyan ? colors.cyan : colors.accent;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(nx, ny);
      ctx.stroke();
    }
    p.x = nx;
    p.y = ny;
  }
  ctx.globalAlpha = 1;
}

runStage(document.getElementById('stage-canvas'), {
  resize(state) {
    count = Math.round(Math.min(260, Math.max(90, (state.width * state.height) / 5200)));
    particles.length = 0;
    for (let i = 0; i < count; i += 1) particles.push(spawn({}, state.width, state.height, true));
    state.ctx.clearRect(0, 0, state.width, state.height);
  },

  draw(state, t, dt) {
    step(state, t, dt, 0.03);
  },

  // Reduced motion: let the flow develop off-screen, then show one settled frame.
  still(state) {
    for (let i = 0; i < 240; i += 1) step(state, i / 60, 1 / 60, 0.02);
  },
});
