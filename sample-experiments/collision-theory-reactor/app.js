(function () {
  const box = Lab.canvas(document.getElementById('box'), (s) => keepInside(s));
  const chart = Lab.canvas(document.getElementById('chart'));

  const temp = Lab.slider('temp', null, (v) => `${v} K`);
  const ea = Lab.slider('ea', null, (v) => `${v} kJ/mol`);
  const na = Lab.slider('na', null, (v) => String(v));
  const nb = Lab.slider('nb', null, (v) => String(v));

  const COLORS = { A: Lab.color('--c1'), B: Lab.color('--c2'), C: Lab.color('--c3') };
  const RADIUS = { A: 4.5, B: 4.5, C: 6.5 };
  const MASS = { A: 1, B: 1, C: 2 };
  // Maps the Eₐ slider onto the simulation's kinetic energy units (tuned so 40 kJ/mol at
  // 300 K reacts in a few percent of collisions).
  const ENERGY_UNIT = 88;
  const HISTORY = 600;

  let particles = [];
  let history = [];
  let time = 0;
  let collisions = 0;
  let reactions = 0;
  let sampleTimer = 0;
  let limiting = 1;

  /** Mean speed (px/s) at a temperature: proportional to √T. */
  function thermalSpeed(T, mass) {
    return (60 * Math.sqrt(T / 300)) / Math.sqrt(mass);
  }

  function spawn(type, x, y) {
    const sigma = thermalSpeed(temp.value, MASS[type]) / Math.SQRT2;
    return { type, x, y, vx: Lab.gaussian() * sigma, vy: Lab.gaussian() * sigma };
  }

  function refill() {
    particles = [];
    const { width: w, height: h } = box;
    const add = (type, n) => {
      for (let i = 0; i < n; i += 1) {
        particles.push(spawn(type, 10 + Math.random() * (w - 20), 10 + Math.random() * (h - 20)));
      }
    };
    add('A', na.value);
    add('B', nb.value);
    limiting = Math.max(1, Math.min(na.value, nb.value));
    history = [];
    time = 0;
    collisions = 0;
    reactions = 0;
    record();
  }

  function keepInside(s) {
    for (const p of particles) {
      p.x = Math.min(Math.max(p.x, RADIUS[p.type]), s.width - RADIUS[p.type]);
      p.y = Math.min(Math.max(p.y, RADIUS[p.type]), s.height - RADIUS[p.type]);
    }
  }

  function counts() {
    const c = { A: 0, B: 0, C: 0 };
    for (const p of particles) c[p.type] += 1;
    return c;
  }

  function record() {
    history.push(counts());
    if (history.length > HISTORY) history.shift();
  }

  /** Berendsen-style thermostat: nudge mean kinetic energy toward the target temperature. */
  function thermostat(dt) {
    if (particles.length === 0) return;
    let ke = 0;
    for (const p of particles) ke += 0.5 * MASS[p.type] * (p.vx * p.vx + p.vy * p.vy);
    const target = particles.length * 0.5 * thermalSpeed(temp.value, 1) ** 2;
    const lambda = Math.sqrt(1 + Math.min(1, dt * 2) * (target / Math.max(ke, 1e-6) - 1));
    for (const p of particles) {
      p.vx *= lambda;
      p.vy *= lambda;
    }
  }

  function collide(a, b, dist, nx, ny) {
    const dvx = a.vx - b.vx;
    const dvy = a.vy - b.vy;
    const vn = dvx * nx + dvy * ny;
    if (vn <= 0) return false; // already separating

    const isAB = (a.type === 'A' && b.type === 'B') || (a.type === 'B' && b.type === 'A');
    if (isAB) {
      collisions += 1;
      const mu = (MASS[a.type] * MASS[b.type]) / (MASS[a.type] + MASS[b.type]);
      const lineEnergy = 0.5 * mu * vn * vn;
      if (lineEnergy > ea.value * ENERGY_UNIT) {
        reactions += 1;
        const m = MASS.A + MASS.B;
        a.type = 'C';
        a.x = (a.x + b.x) / 2;
        a.y = (a.y + b.y) / 2;
        a.vx = (MASS.A * a.vx + MASS.B * b.vx) / m;
        a.vy = (MASS.A * a.vy + MASS.B * b.vy) / m;
        b.dead = true;
        return true;
      }
    }

    const ma = MASS[a.type];
    const mb = MASS[b.type];
    const impulse = (2 * vn) / (ma + mb);
    a.vx -= impulse * mb * nx;
    a.vy -= impulse * mb * ny;
    b.vx += impulse * ma * nx;
    b.vy += impulse * ma * ny;
    const overlap = RADIUS[a.type] + RADIUS[b.type] - dist;
    if (overlap > 0) {
      a.x -= (nx * overlap) / 2;
      a.y -= (ny * overlap) / 2;
      b.x += (nx * overlap) / 2;
      b.y += (ny * overlap) / 2;
    }
    return false;
  }

  function physics(dt) {
    const { width: w, height: h } = box;
    for (const p of particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const r = RADIUS[p.type];
      if (p.x < r) { p.x = r; p.vx = Math.abs(p.vx); }
      if (p.x > w - r) { p.x = w - r; p.vx = -Math.abs(p.vx); }
      if (p.y < r) { p.y = r; p.vy = Math.abs(p.vy); }
      if (p.y > h - r) { p.y = h - r; p.vy = -Math.abs(p.vy); }
    }

    for (let i = 0; i < particles.length; i += 1) {
      const a = particles[i];
      if (a.dead) continue;
      for (let j = i + 1; j < particles.length; j += 1) {
        const b = particles[j];
        if (b.dead) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDist = RADIUS[a.type] + RADIUS[b.type];
        const d2 = dx * dx + dy * dy;
        if (d2 >= minDist * minDist || d2 === 0) continue;
        const dist = Math.sqrt(d2);
        if (collide(a, b, dist, dx / dist, dy / dist)) break;
      }
    }
    particles = particles.filter((p) => !p.dead);
    thermostat(dt);
  }

  function drawBox() {
    const { ctx, width: w, height: h } = box;
    ctx.clearRect(0, 0, w, h);
    for (const p of particles) {
      ctx.fillStyle = COLORS[p.type];
      ctx.beginPath();
      ctx.arc(p.x, p.y, RADIUS[p.type], 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawChart() {
    const { ctx, width: w, height: h } = chart;
    ctx.clearRect(0, 0, w, h);
    const pad = 22;
    const max = Math.max(na.value, nb.value, 1);
    ctx.strokeStyle = Lab.color('--border');
    ctx.strokeRect(pad, 8, w - pad - 8, h - pad - 8);
    ctx.fillStyle = Lab.color('--muted');
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(String(max), 2, 16);
    ctx.fillText('0', 8, h - pad);
    ctx.fillText('time →', w - 50, h - 6);
    if (history.length < 2) return;
    for (const key of ['A', 'B', 'C']) {
      ctx.strokeStyle = COLORS[key];
      ctx.lineWidth = 2;
      ctx.beginPath();
      history.forEach((c, i) => {
        const x = pad + (i / (HISTORY - 1)) * (w - pad - 8);
        const y = h - pad - (c[key] / max) * (h - pad - 16);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
  }

  function step(dt) {
    if (dt > 0) {
      const sub = 3;
      for (let k = 0; k < sub; k += 1) physics(dt / sub);
      time += dt;
      sampleTimer += dt;
      if (sampleTimer > 0.1) {
        sampleTimer = 0;
        record();
      }
    }
    drawBox();
    drawChart();

    const c = counts();
    document.getElementById('r-time').textContent = `${time.toFixed(1)} s`;
    document.getElementById('r-counts').textContent = `${c.A} · ${c.B} · ${c.C}`;
    document.getElementById('r-coll').textContent = String(collisions);
    document.getElementById('r-eff').textContent = collisions
      ? `${reactions} (${((reactions / collisions) * 100).toFixed(1)}%)`
      : '0';
    document.getElementById('r-conv').textContent = `${((c.C / limiting) * 100).toFixed(0)}%`;
  }

  document.getElementById('reset').addEventListener('click', refill);
  refill();
  Lab.playButton(document.getElementById('play'), Lab.loop(step));
})();
