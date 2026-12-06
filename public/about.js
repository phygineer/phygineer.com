import { refreshHealth } from './ui.js';

refreshHealth();

const canvas = document.getElementById('growth-mesh');
const ctx = canvas?.getContext('2d');

if (canvas && ctx) {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const maxNodes = 38;
  const maxLinkDist = 148;
  const nodes = [];
  const pointer = { x: -9999, y: -9999, active: false };

  let width = 0;
  let height = 0;
  let lastSpawn = 0;

  function spawnNode(x, y, vx, vy, born = 0) {
    nodes.push({
      x,
      y,
      vx,
      vy,
      radius: 1.8 + Math.random() * 1.6,
      born,
      hue: Math.random() > 0.35 ? 'accent' : 'cyan',
    });
  }

  function seedInitialMesh() {
    nodes.length = 0;
    const cx = width * 0.72;
    const cy = height * 0.48;
    const count = 24;

    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const dist = 24 + Math.random() * Math.min(width, height) * 0.46;
      spawnNode(
        Math.max(16, Math.min(width - 16, cx + Math.cos(angle) * dist * 1.4)),
        Math.max(16, Math.min(height - 16, cy + Math.sin(angle) * dist)),
        (Math.random() - 0.5) * 0.28,
        (Math.random() - 0.5) * 0.28,
        1,
      );
    }
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (nodes.length === 0) seedInitialMesh();
  }

  function stepAndDraw(now) {
    const styles = getComputedStyle(document.documentElement);
    const accent = styles.getPropertyValue('--accent').trim() || '#22c55e';
    const cyan = '#38bdf8';

    ctx.clearRect(0, 0, width, height);

    if (!reducedMotion && nodes.length < maxNodes && now - lastSpawn > 520) {
      const parent = nodes[Math.floor(Math.random() * nodes.length)];
      const angle = Math.random() * Math.PI * 2;
      const nx = Math.max(14, Math.min(width - 14, parent.x + Math.cos(angle) * 58));
      const ny = Math.max(14, Math.min(height - 14, parent.y + Math.sin(angle) * 46));
      spawnNode(nx, ny, Math.cos(angle) * 0.22, Math.sin(angle) * 0.22, 0.05);
      lastSpawn = now;
    }

    for (const node of nodes) {
      node.born = Math.min(1, node.born + 0.03);
      if (!reducedMotion) {
        node.x += node.vx;
        node.y += node.vy;

        if (node.x < 12 || node.x > width - 12) node.vx *= -1;
        if (node.y < 12 || node.y > height - 12) node.vy *= -1;

        if (pointer.active) {
          const dx = pointer.x - node.x;
          const dy = pointer.y - node.y;
          const d = Math.hypot(dx, dy);
          if (d > 8 && d < 140) {
            node.x += (dx / d) * 0.22;
            node.y += (dy / d) * 0.22;
          }
        }
      }
    }

    // Draw connecting growth mesh lines
    ctx.lineWidth = 1;
    for (let i = 0; i < nodes.length; i += 1) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j += 1) {
        const b = nodes[j];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dist > maxLinkDist) continue;

        const growth = Math.min(a.born, b.born);
        const alpha = (1 - dist / maxLinkDist) * 0.42 * growth;
        ctx.strokeStyle = a.hue === 'accent' ? accent : cyan;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(a.x + (b.x - a.x) * growth, a.y + (b.y - a.y) * growth);
        ctx.stroke();
      }
    }

    // Draw vertices
    for (const node of nodes) {
      const color = node.hue === 'accent' ? accent : cyan;
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.22 * node.born;
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.radius * 2.7, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = 0.9 * node.born;
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = 1;

    if (!reducedMotion) {
      requestAnimationFrame(stepAndDraw);
    }
  }

  canvas.parentElement.addEventListener('pointermove', (event) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = event.clientX - rect.left;
    pointer.y = event.clientY - rect.top;
    pointer.active = true;
  });

  canvas.parentElement.addEventListener('pointerleave', () => {
    pointer.active = false;
  });

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(resize).observe(canvas.parentElement);
  } else {
    window.addEventListener('resize', resize);
  }

  resize();
  requestAnimationFrame(stepAndDraw);
}
