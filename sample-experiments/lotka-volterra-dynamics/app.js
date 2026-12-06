(function () {
  const series = Lab.canvas(document.getElementById('series'));
  const phase = Lab.canvas(document.getElementById('phase'));

  const alpha = Lab.slider('alpha', onParams, (v) => v.toFixed(2));
  const beta = Lab.slider('beta', onParams, (v) => v.toFixed(2));
  const delta = Lab.slider('delta', onParams, (v) => v.toFixed(2));
  const gamma = Lab.slider('gamma', onParams, (v) => v.toFixed(2));
  const capacity = Lab.slider('capacity', onParams, (v) => (v === 0 ? 'off' : String(v)));
  const speed = Lab.slider('speed', null, (v) => `${v}×`);

  const PREY = Lab.color('--c3');
  const PRED = Lab.color('--c5');
  const WINDOW = 60; // time units shown in the series plot
  const H = 0.005;

  let state = [10, 5];
  let t = 0;
  let samples = []; // [t, x, y]
  let start = [10, 5];

  function f([x, y]) {
    const K = capacity.value;
    const growth = K > 0 ? alpha.value * x * (1 - x / K) : alpha.value * x;
    return [growth - beta.value * x * y, delta.value * x * y - gamma.value * y];
  }

  function rk4(s, h) {
    const add = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k];
    const k1 = f(s);
    const k2 = f(add(s, k1, h / 2));
    const k3 = f(add(s, k2, h / 2));
    const k4 = f(add(s, k3, h));
    return [
      Math.max(0, s[0] + (h / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0])),
      Math.max(0, s[1] + (h / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1])),
    ];
  }

  function equilibrium() {
    const K = capacity.value;
    const x = gamma.value / delta.value;
    if (K > 0 && x >= K) return [K, 0];
    const y = K > 0 ? (alpha.value / beta.value) * (1 - x / K) : alpha.value / beta.value;
    return [x, y];
  }

  function reset(from = start) {
    start = from;
    state = [...from];
    t = 0;
    samples = [[0, state[0], state[1]]];
  }

  function onParams() {
    samples = [[t, state[0], state[1]]];
  }

  function phaseScale() {
    const [ex, ey] = equilibrium();
    let mx = Math.max(ex * 2.2, start[0] * 1.2, 1);
    let my = Math.max(ey * 2.2, start[1] * 1.2, 1);
    for (const [, x, y] of samples) {
      mx = Math.max(mx, x * 1.05);
      my = Math.max(my, y * 1.05);
    }
    return { mx, my };
  }

  function axes(ctx, w, h, pad, xLabel, yLabel) {
    ctx.strokeStyle = Lab.color('--border');
    ctx.lineWidth = 1;
    ctx.strokeRect(pad, 10, w - pad - 10, h - pad - 10);
    ctx.fillStyle = Lab.color('--muted');
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillText(xLabel, w - 10 - ctx.measureText(xLabel).width, h - 8);
    ctx.save();
    ctx.translate(12, 14);
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();
  }

  function drawSeries() {
    const { ctx, width: w, height: h } = series;
    const pad = 34;
    ctx.clearRect(0, 0, w, h);
    axes(ctx, w, h, pad, 'time →', 'population');
    const visible = samples.filter(([st]) => st >= t - WINDOW);
    const max = Math.max(1, ...visible.map(([, x, y]) => Math.max(x, y))) * 1.1;
    const t0 = Math.max(0, t - WINDOW);
    ctx.fillStyle = Lab.color('--muted');
    ctx.fillText(max.toFixed(0), 4, 24);
    for (const [index, color] of [[1, PREY], [2, PRED]]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      visible.forEach((s, i) => {
        const px = pad + ((s[0] - t0) / WINDOW) * (w - pad - 10);
        const py = h - pad - (s[index] / max) * (h - pad - 20);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
  }

  function drawPhase() {
    const { ctx, width: w, height: h } = phase;
    const pad = 34;
    ctx.clearRect(0, 0, w, h);
    axes(ctx, w, h, pad, 'prey x →', 'predators y');
    const { mx, my } = phaseScale();
    const toPx = (x, y) => [pad + (x / mx) * (w - pad - 10), h - pad - (y / my) * (h - pad - 20)];

    // Direction field
    ctx.strokeStyle = 'rgba(139, 148, 158, 0.35)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 12; i += 1) {
      for (let j = 1; j < 10; j += 1) {
        const x = (i / 12) * mx;
        const y = (j / 10) * my;
        const [dx, dy] = f([x, y]);
        const [px, py] = toPx(x, y);
        const sx = (dx / mx) * (w - pad);
        const sy = -(dy / my) * (h - pad);
        const len = Math.hypot(sx, sy) || 1;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + (sx / len) * 9, py + (sy / len) * 9);
        ctx.stroke();
      }
    }

    ctx.strokeStyle = Lab.color('--c1');
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    samples.forEach(([, x, y], i) => {
      const [px, py] = toPx(x, y);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    const [ex, ey] = equilibrium();
    const [qx, qy] = toPx(ex, ey);
    ctx.strokeStyle = Lab.color('--muted');
    ctx.beginPath();
    ctx.moveTo(qx - 5, qy);
    ctx.lineTo(qx + 5, qy);
    ctx.moveTo(qx, qy - 5);
    ctx.lineTo(qx, qy + 5);
    ctx.stroke();

    const [cx, cy] = toPx(state[0], state[1]);
    ctx.fillStyle = Lab.color('--text');
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  phase.ctx.canvas.addEventListener('click', (event) => {
    const rect = event.target.getBoundingClientRect();
    const pad = 34;
    const { mx, my } = phaseScale();
    const x = ((event.clientX - rect.left - pad) / (rect.width - pad - 10)) * mx;
    const y = ((rect.height - pad - (event.clientY - rect.top)) / (rect.height - pad - 20)) * my;
    if (x > 0 && y > 0) reset([x, y]);
  });

  function step(dt) {
    if (dt > 0) {
      const simTime = dt * speed.value;
      const n = Math.ceil(simTime / H);
      for (let k = 0; k < n; k += 1) state = rk4(state, simTime / n);
      t += simTime;
      samples.push([t, state[0], state[1]]);
      if (samples.length > 6000) samples.shift();
    }
    drawSeries();
    drawPhase();
    const [ex, ey] = equilibrium();
    document.getElementById('r-t').textContent = t.toFixed(1);
    document.getElementById('r-x').textContent = state[0].toFixed(2);
    document.getElementById('r-y').textContent = state[1].toFixed(2);
    document.getElementById('r-eq').textContent = `(${ex.toFixed(1)}, ${ey.toFixed(1)})`;
  }

  document.getElementById('reset').addEventListener('click', () => reset([10, 5]));
  reset([10, 5]);
  Lab.playButton(document.getElementById('play'), Lab.loop(step));
})();
