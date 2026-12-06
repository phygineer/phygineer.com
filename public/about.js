import { initHeaderMenu } from './ui.js';
import { runStage } from './stage.js';

initHeaderMenu();

// Growth mesh: nodes drift through a smooth flow field, link to their
// neighbours, and are continually reborn from living nodes so the network
// keeps growing. Small pulses travel along links like signals.

const LINK_DIST = 150;
const nodes = [];
const pulses = [];

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Keep the text column calm: activity rises toward the right on wide screens.
function weightAt(x, width) {
  if (width < 760) return 0.5;
  return 0.18 + 0.82 * smooth(width * 0.2, width * 0.7, x);
}

function spawn(width, height, parent) {
  const life = 16 + Math.random() * 14;
  let x;
  let y;
  if (parent) {
    const angle = Math.random() * Math.PI * 2;
    const dist = 40 + Math.random() * 50;
    x = parent.x + Math.cos(angle) * dist;
    y = parent.y + Math.sin(angle) * dist;
  } else {
    const bias = width < 760 ? Math.random() : Math.sqrt(Math.random());
    x = bias * width;
    y = Math.random() * height;
  }
  return {
    x: Math.min(width - 8, Math.max(8, x)),
    y: Math.min(height - 8, Math.max(8, y)),
    vx: 0,
    vy: 0,
    r: 1.3 + Math.random() * 1.5,
    age: parent ? 0 : Math.random() * life,
    life,
    cyan: Math.random() < 0.3,
    seed: Math.random() * 1000,
  };
}

function nodeAlpha(n) {
  return smooth(0, 1.6, n.age) * (1 - smooth(n.life - 2, n.life, n.age));
}

runStage(document.getElementById('stage-canvas'), {
  resize({ width, height }) {
    const target = Math.round(Math.min(72, Math.max(26, (width * height) / 15000)));
    nodes.length = 0;
    pulses.length = 0;
    for (let i = 0; i < target; i += 1) nodes.push(spawn(width, height));
  },

  draw({ ctx, width, height, pointer, colors }, t, dt) {
    // Motion
    for (let i = 0; i < nodes.length; i += 1) {
      const n = nodes[i];
      n.age += dt;
      if (n.age > n.life) {
        const living = nodes.filter((m) => m !== n && nodeAlpha(m) > 0.6);
        const parent = living.length ? living[Math.floor(Math.random() * living.length)] : null;
        nodes[i] = spawn(width, height, parent);
        continue;
      }

      const fx = Math.sin(n.y * 0.006 + t * 0.15 + n.seed) + Math.cos(n.x * 0.004 - t * 0.1);
      const fy = Math.cos(n.x * 0.006 - t * 0.12 + n.seed) + Math.sin(n.y * 0.004 + t * 0.08);
      n.vx += fx * 2.2 * dt;
      n.vy += fy * 2.2 * dt;

      if (pointer.active) {
        const dx = pointer.x - n.x;
        const dy = pointer.y - n.y;
        const d = Math.hypot(dx, dy);
        if (d > 1 && d < 180) {
          const pull = (1 - d / 180) * 14 * dt;
          n.vx += (dx / d) * pull;
          n.vy += (dy / d) * pull;
        }
      }

      const damp = Math.pow(0.35, dt);
      n.vx *= damp;
      n.vy *= damp;
      n.x += n.vx * dt * 18;
      n.y += n.vy * dt * 18;

      if (n.x < 8 || n.x > width - 8) n.vx *= -1;
      if (n.y < 8 || n.y > height - 8) n.vy *= -1;
      n.x = Math.min(width - 8, Math.max(8, n.x));
      n.y = Math.min(height - 8, Math.max(8, n.y));
    }

    // Links
    const links = [];
    ctx.lineWidth = 1;
    for (let i = 0; i < nodes.length; i += 1) {
      const a = nodes[i];
      const aa = nodeAlpha(a);
      if (aa <= 0.01) continue;
      for (let j = i + 1; j < nodes.length; j += 1) {
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > LINK_DIST * LINK_DIST) continue;
        const d = Math.sqrt(d2);
        const strength = Math.pow(1 - d / LINK_DIST, 1.6);
        const w = weightAt((a.x + b.x) / 2, width);
        let alpha = strength * Math.min(aa, nodeAlpha(b)) * w * 0.5;
        if (pointer.active) {
          const pd = Math.hypot(pointer.x - (a.x + b.x) / 2, pointer.y - (a.y + b.y) / 2);
          alpha *= 1 + Math.max(0, 1 - pd / 160) * 1.4;
        }
        if (alpha < 0.01) continue;
        ctx.globalAlpha = Math.min(0.85, alpha);
        ctx.strokeStyle = a.cyan && b.cyan ? colors.cyan : colors.accent;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        if (alpha > 0.18) links.push([a, b]);
      }
    }

    // Signal pulses travelling along strong links
    if (dt > 0 && links.length && pulses.length < 7 && Math.random() < dt * 2.2) {
      const [a, b] = links[Math.floor(Math.random() * links.length)];
      pulses.push(Math.random() < 0.5 ? { a, b, p: 0 } : { a: b, b: a, p: 0 });
    }
    for (let i = pulses.length - 1; i >= 0; i -= 1) {
      const pulse = pulses[i];
      pulse.p += dt * 0.9;
      if (pulse.p >= 1) {
        pulses.splice(i, 1);
        continue;
      }
      const e = pulse.p * pulse.p * (3 - 2 * pulse.p);
      const x = pulse.a.x + (pulse.b.x - pulse.a.x) * e;
      const y = pulse.a.y + (pulse.b.y - pulse.a.y) * e;
      const fade = Math.sin(pulse.p * Math.PI) * weightAt(x, width);
      const glow = ctx.createRadialGradient(x, y, 0, x, y, 9);
      glow.addColorStop(0, colors.accent);
      glow.addColorStop(1, 'transparent');
      ctx.globalAlpha = 0.55 * fade;
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = fade;
      ctx.beginPath();
      ctx.arc(x, y, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Nodes
    for (const n of nodes) {
      const a = nodeAlpha(n) * weightAt(n.x, width);
      if (a <= 0.01) continue;
      const color = n.cyan ? colors.cyan : colors.accent;
      const grow = 0.6 + 0.4 * smooth(0, 1.6, n.age);
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.16 * a;
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r * 3.2 * grow, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.95 * a;
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r * grow, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = 1;
  },
});
