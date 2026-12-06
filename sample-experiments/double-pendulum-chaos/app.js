(function () {
  const DEG = Math.PI / 180;
  const view = Lab.canvas(document.getElementById('view'), () => clearTrails());
  const { ctx } = view;

  const theta1 = Lab.slider('theta1', reset, (v) => `${v}°`);
  const theta2 = Lab.slider('theta2', reset, (v) => `${v}°`);
  const nudge = Lab.slider('nudge', reset, (v) => `10^${v}°`);
  const l2 = Lab.slider('l2', reset, (v) => v.toFixed(2));
  const m2 = Lab.slider('m2', reset, (v) => v.toFixed(2));
  const gravity = Lab.slider('gravity', null, (v) => `${v.toFixed(2)} m/s²`);
  const damping = Lab.slider('damping', null, (v) => v.toFixed(2));
  const speed = Lab.slider('speed', null, (v) => `${v.toFixed(1)}×`);
  const trails = document.getElementById('trails');

  const colors = [Lab.color('--c1'), Lab.color('--c2')];
  const L1 = 1;
  const M1 = 1;
  const H = 1 / 1000;
  const TRAIL = 600;

  let pendulums = [];
  let time = 0;
  let energy0 = 0;

  function params() {
    return { l1: L1, l2: l2.value, m1: M1, m2: m2.value, g: gravity.value, c: damping.value };
  }

  /** Equations of motion for a double pendulum (point masses, massless rods). */
  function derivs(s, p) {
    const [t1, t2, w1, w2] = s;
    const d = t1 - t2;
    const den = 2 * p.m1 + p.m2 - p.m2 * Math.cos(2 * d);
    const a1 =
      (-p.g * (2 * p.m1 + p.m2) * Math.sin(t1) -
        p.m2 * p.g * Math.sin(t1 - 2 * t2) -
        2 * Math.sin(d) * p.m2 * (w2 * w2 * p.l2 + w1 * w1 * p.l1 * Math.cos(d))) /
      (p.l1 * den);
    const a2 =
      (2 *
        Math.sin(d) *
        (w1 * w1 * p.l1 * (p.m1 + p.m2) + p.g * (p.m1 + p.m2) * Math.cos(t1) + w2 * w2 * p.l2 * p.m2 * Math.cos(d))) /
      (p.l2 * den);
    return [w1, w2, a1 - p.c * w1, a2 - p.c * w2];
  }

  function rk4(s, p, h) {
    const add = (a, b, k) => a.map((v, i) => v + b[i] * k);
    const k1 = derivs(s, p);
    const k2 = derivs(add(s, k1, h / 2), p);
    const k3 = derivs(add(s, k2, h / 2), p);
    const k4 = derivs(add(s, k3, h), p);
    return s.map((v, i) => v + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
  }

  function energy(s, p) {
    const [t1, t2, w1, w2] = s;
    const kinetic =
      0.5 * (p.m1 + p.m2) * p.l1 * p.l1 * w1 * w1 +
      0.5 * p.m2 * p.l2 * p.l2 * w2 * w2 +
      p.m2 * p.l1 * p.l2 * w1 * w2 * Math.cos(t1 - t2);
    const potential = -(p.m1 + p.m2) * p.g * p.l1 * Math.cos(t1) - p.m2 * p.g * p.l2 * Math.cos(t2);
    return kinetic + potential;
  }

  function clearTrails() {
    pendulums.forEach((pd) => {
      pd.trail = [];
    });
  }

  function reset() {
    const offset = 10 ** nudge.value;
    const a = [theta1.value * DEG, theta2.value * DEG, 0, 0];
    const b = [theta1.value * DEG, (theta2.value + offset) * DEG, 0, 0];
    pendulums = [a, b].map((state) => ({ state, trail: [] }));
    time = 0;
    energy0 = energy(a, params());
    document.getElementById('r-nudge').textContent = `${offset.toPrecision(2)}°`;
  }

  function tip(s, p, scale, ox, oy) {
    const x1 = ox + Math.sin(s[0]) * p.l1 * scale;
    const y1 = oy + Math.cos(s[0]) * p.l1 * scale;
    return [x1, y1, x1 + Math.sin(s[1]) * p.l2 * scale, y1 + Math.cos(s[1]) * p.l2 * scale];
  }

  function draw(p) {
    const { width: w, height: h } = view;
    ctx.clearRect(0, 0, w, h);
    const scale = (Math.min(w, h) * 0.45) / (p.l1 + p.l2);
    const ox = w / 2;
    const oy = h / 2;

    pendulums.forEach((pd, i) => {
      if (trails.checked && pd.trail.length > 1) {
        for (let k = 1; k < pd.trail.length; k += 1) {
          ctx.strokeStyle = colors[i];
          ctx.globalAlpha = (k / pd.trail.length) * 0.7;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(pd.trail[k - 1][0], pd.trail[k - 1][1]);
          ctx.lineTo(pd.trail[k][0], pd.trail[k][1]);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    });

    pendulums.forEach((pd, i) => {
      const [x1, y1, x2, y2] = tip(pd.state, p, scale, ox, oy);
      ctx.strokeStyle = colors[i];
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.fillStyle = colors[i];
      for (const [x, y, r] of [
        [x1, y1, 6 * Math.sqrt(p.m1)],
        [x2, y2, 6 * Math.sqrt(p.m2)],
      ]) {
        ctx.beginPath();
        ctx.arc(x, y, Math.max(3, r), 0, Math.PI * 2);
        ctx.fill();
      }
    });

    ctx.fillStyle = Lab.color('--muted');
    ctx.beginPath();
    ctx.arc(ox, oy, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  function step(dt) {
    const p = params();
    if (dt > 0) {
      const simTime = dt * speed.value;
      const n = Math.ceil(simTime / H);
      for (let k = 0; k < n; k += 1) {
        pendulums.forEach((pd) => {
          pd.state = rk4(pd.state, p, simTime / n);
        });
      }
      time += simTime;

      const scale = (Math.min(view.width, view.height) * 0.45) / (p.l1 + p.l2);
      pendulums.forEach((pd) => {
        const [, , x2, y2] = tip(pd.state, p, scale, view.width / 2, view.height / 2);
        pd.trail.push([x2, y2]);
        if (pd.trail.length > TRAIL) pd.trail.shift();
      });
    }

    draw(p);

    const [a, b] = pendulums;
    const sep = Math.hypot(a.state[0] - b.state[0], a.state[1] - b.state[1]) / DEG;
    document.getElementById('r-time').textContent = `${time.toFixed(2)} s`;
    document.getElementById('r-sep').textContent = `${sep < 0.01 ? sep.toExponential(1) : sep.toFixed(2)}°`;
    const drift = damping.value > 0 ? 'damped' : `${(((energy(a.state, p) - energy0) / Math.abs(energy0 || 1)) * 100).toFixed(3)}%`;
    document.getElementById('r-energy').textContent = drift;
  }

  document.getElementById('reset').addEventListener('click', reset);
  document.getElementById('gravity').addEventListener('input', () => {
    energy0 = energy(pendulums[0].state, params());
  });

  reset();
  Lab.playButton(document.getElementById('play'), Lab.loop(step));
})();
