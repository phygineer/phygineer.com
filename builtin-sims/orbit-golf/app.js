(function () {
  'use strict';

  const WORLD = { width: 1000, height: 620 };
  const FIXED_DT = 1 / 120;
  const MAX_DRAG = 150; // world units of drag that give the largest burn
  const MAX_DELTA_V = 220; // u/s
  const PROBE_RADIUS = 6;
  const MAX_FLIGHT_TIME = 30;
  const TRAIL_LIMIT = 650;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Every hole was checked by brute force: each has single-burn solutions, but they are rare.
  const HOLES = [
    {
      name: 'First Light', par: 2,
      detail: 'One star. One clean line is rarely straight.',
      hint: 'Use the star to bend your approach. A smaller burn gives gravity more time to work.',
      start: { x: 125, y: 440 },
      goal: { x: 850, y: 135, radius: 29, capture: 150 },
      bodies: [{ name: 'Helios', x: 520, y: 315, radius: 46, mu: 1000000, color: '#ffc46b' }],
    },
    {
      name: 'The Belt', par: 3,
      detail: 'Two wells. Choose which one lends you momentum.',
      hint: 'A close pass turns you quickly. Save a burn to brake at the target.',
      start: { x: 115, y: 120 },
      goal: { x: 875, y: 490, radius: 29, capture: 130 },
      bodies: [
        { name: 'Cinder', x: 390, y: 230, radius: 38, mu: 800000, color: '#eaa578' },
        { name: 'Atlas', x: 650, y: 400, radius: 44, mu: 1100000, color: '#89a9d8' },
      ],
    },
    {
      name: 'Slingshot', par: 3,
      detail: 'The target is behind you. Go around.',
      hint: 'Fall toward the big world, swing around it, and let its pull send you home slowly.',
      start: { x: 130, y: 330 },
      goal: { x: 140, y: 105, radius: 28, capture: 90 },
      bodies: [
        { name: 'Pip', x: 300, y: 190, radius: 22, mu: 300000, color: '#c7a0e8' },
        { name: 'Goliath', x: 600, y: 320, radius: 50, mu: 1800000, color: '#ffc46b' },
      ],
    },
    {
      name: 'Grand Tour', par: 4,
      detail: 'Three gravity wells. No straight shots.',
      hint: 'Think in maneuvers, not lines: shape the orbit first, then correct your arrival speed.',
      start: { x: 120, y: 505 },
      goal: { x: 875, y: 105, radius: 30, capture: 120 },
      bodies: [
        { name: 'Ember', x: 230, y: 185, radius: 25, mu: 350000, color: '#eaa578' },
        { name: 'Sol', x: 510, y: 300, radius: 52, mu: 1500000, color: '#ffc46b' },
        { name: 'Nereid', x: 790, y: 435, radius: 32, mu: 600000, color: '#89a9d8' },
      ],
    },
    {
      name: 'Binary Gate', par: 4,
      detail: 'Two twins guard the gap. Thread it, then brake.',
      hint: 'Between equal masses the sideways pulls cancel, but you still speed up as you pass. Plan a braking burn.',
      start: { x: 105, y: 150 },
      goal: { x: 890, y: 470, radius: 27, capture: 100 },
      bodies: [
        { name: 'Castor', x: 470, y: 225, radius: 30, mu: 900000, color: '#89a9d8' },
        { name: 'Pollux', x: 470, y: 405, radius: 30, mu: 900000, color: '#89a9d8' },
        { name: 'Vesta', x: 760, y: 150, radius: 26, mu: 400000, color: '#eaa578' },
        { name: 'Io', x: 740, y: 500, radius: 24, mu: 300000, color: '#c7a0e8' },
      ],
    },
  ];

  const $ = (id) => document.getElementById(id);
  const canvas = $('course');
  const ctx = canvas.getContext('2d');
  const view = { width: 1, height: 1 };
  const ui = {};
  ['round-label', 'pause', 'restart', 'new-round', 'course-name', 'course-detail', 'hole-title', 'hole-hint',
    'message', 'strokes', 'speed', 'capture', 'par-label', 'scorecard', 'result', 'result-title', 'result-copy',
    'result-score', 'result-button', 'burn', 'aim-text'].forEach((id) => { ui[id] = $(id); });

  let holeIndex = 0;
  let hole = HOLES[0];
  let scores = HOLES.map(() => null);
  let strokes = 0;
  let probe = null;
  let checkpoint = null;
  let trail = [];
  let flightTime = 0;
  let lostTimer = 0;
  let status = 'ready';
  let paused = false;
  let dragging = null; // live drag from the probe
  let prediction = null;
  let accumulator = 0;
  let visualTime = 0;
  let messageCooldown = 0;
  const aim = { angle: -0.55, power: 0.6, visible: false };

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    view.width = Math.max(1, rect.width);
    view.height = Math.max(1, rect.height);
    canvas.width = Math.round(view.width * dpr);
    canvas.height = Math.round(view.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  function mulberry32(seed) {
    return function () {
      let t = (seed += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const random = mulberry32(417);
  const stars = Array.from({ length: 150 }, () => ({
    x: random() * WORLD.width, y: random() * WORLD.height,
    radius: 0.35 + random() * 1.15, alpha: 0.16 + random() * 0.5,
  }));

  // ---------- physics ----------
  function acceleration(x, y) {
    let ax = 0;
    let ay = 0;
    for (const body of hole.bodies) {
      const dx = x - body.x;
      const dy = y - body.y;
      const d2 = Math.max(1, dx * dx + dy * dy);
      const f = -body.mu / (d2 * Math.sqrt(d2));
      ax += f * dx;
      ay += f * dy;
    }
    return { x: ax, y: ay };
  }

  // Velocity-Verlet (symplectic, second order): the preview and the live flight share this integrator.
  function integrate(s, dt) {
    const a0 = acceleration(s.x, s.y);
    const x = s.x + s.vx * dt + 0.5 * a0.x * dt * dt;
    const y = s.y + s.vy * dt + 0.5 * a0.y * dt * dt;
    const a1 = acceleration(x, y);
    s.x = x;
    s.y = y;
    s.vx += 0.5 * (a0.x + a1.x) * dt;
    s.vy += 0.5 * (a0.y + a1.y) * dt;
  }

  const speedOf = (s) => Math.hypot(s.vx, s.vy);

  function hazardAt(s) {
    for (const body of hole.bodies) {
      if (Math.hypot(s.x - body.x, s.y - body.y) <= body.radius + PROBE_RADIUS) return `Impact with ${body.name}.`;
    }
    if (s.x < -60 || s.x > WORLD.width + 60 || s.y < -60 || s.y > WORLD.height + 60) return 'Probe left the course.';
    return null;
  }
  const goalContact = (s) => Math.hypot(s.x - hole.goal.x, s.y - hole.goal.y) <= hole.goal.radius;

  // ---------- UI helpers ----------
  function setMessage(text, tone) {
    ui.message.textContent = text;
    ui.message.dataset.tone = tone || 'info';
  }

  function relativeScore(value, par) {
    const d = value - par;
    if (d === 0) return 'Even par';
    return d < 0 ? `${-d} under par` : `${d} over par`;
  }

  function updateScorecard() {
    ui.scorecard.innerHTML = HOLES.map((item, i) => {
      const cls = [i === holeIndex ? 'active' : '', scores[i] !== null ? 'complete' : ''].join(' ');
      return `<li class="${cls}"><span class="hole-name">${i + 1}. ${item.name}</span><span class="par">par ${item.par}</span><span class="score">${scores[i] ?? '—'}</span></li>`;
    }).join('');
    const played = scores.filter((s) => s !== null);
    if (played.length) {
      const total = played.reduce((a, b) => a + b, 0);
      const par = HOLES.reduce((a, h, i) => a + (scores[i] !== null ? h.par : 0), 0);
      ui.scorecard.insertAdjacentHTML('beforeend', `<li class="total" style="display:block;border:0">Total ${total} · ${relativeScore(total, par)}</li>`);
    }
  }

  function updateReadouts() {
    ui.strokes.textContent = String(strokes);
    const v = speedOf(probe);
    ui.speed.textContent = String(Math.round(v));
    ui.speed.className = status === 'flying' ? (v > hole.goal.capture ? 'over' : 'under') : '';
    ui.capture.textContent = String(hole.goal.capture);
  }

  function updateAimUI() {
    const canBurn = (status === 'ready' || status === 'flying') && (aim.visible || dragging);
    ui.burn.disabled = !canBurn;
    if (aim.visible || dragging) {
      const dv = currentDeltaV();
      const deg = Math.round(((-Math.atan2(dv.y, dv.x) * 180) / Math.PI + 360) % 360);
      const outcome = prediction ? { capture: ' → capture', fast: ' → too fast at ring', danger: ' → crash / lost', flight: '' }[prediction.outcome] : '';
      ui['aim-text'].textContent = `Δv ${Math.round(Math.hypot(dv.x, dv.y))} u/s at ${deg}°${outcome}`;
    } else if (status === 'flying') {
      ui['aim-text'].textContent = 'Coasting. Tap the course or use the arrows to plan a burn.';
    } else {
      ui['aim-text'].textContent = 'Aim: tap the course, drag the probe, or use the arrows';
    }
  }

  function loadHole(index) {
    holeIndex = index;
    hole = HOLES[index];
    strokes = 0;
    probe = { x: hole.start.x, y: hole.start.y, vx: 0, vy: 0 };
    checkpoint = { ...probe, status: 'ready' };
    trail = [{ x: probe.x, y: probe.y }];
    flightTime = 0;
    lostTimer = 0;
    status = 'ready';
    paused = false;
    dragging = null;
    prediction = null;
    accumulator = 0;
    messageCooldown = 0;
    // Default aim points roughly at the target so a first tap on Burn does something sensible.
    aim.angle = Math.atan2(hole.goal.y - hole.start.y, hole.goal.x - hole.start.x);
    aim.power = 0.55;
    aim.visible = false;
    canvas.classList.remove('aiming');
    ui.pause.textContent = 'Pause';
    ui.result.hidden = true;
    ui['round-label'].textContent = `Hole ${index + 1} / ${HOLES.length}`;
    ui['course-name'].textContent = hole.name;
    ui['course-detail'].textContent = hole.detail;
    ui['hole-title'].textContent = hole.name;
    ui['hole-hint'].textContent = hole.hint;
    ui['par-label'].textContent = `par ${hole.par}`;
    setMessage('Drag from the probe, or tap where you want to push and press Burn.');
    updateScorecard();
    updateReadouts();
    updateAimUI();
  }

  function resetRound() {
    scores = HOLES.map(() => null);
    loadHole(0);
  }

  function setPaused(next, quiet) {
    paused = next;
    ui.pause.textContent = paused ? 'Resume' : 'Pause';
    if (quiet) return;
    if (paused) setMessage('Flight paused. Plan your next burn.');
    else if (status === 'flying') setMessage('Flight resumed.');
  }

  function currentDeltaV() {
    if (dragging) {
      const dx = dragging.point.x - probe.x;
      const dy = dragging.point.y - probe.y;
      const len = Math.hypot(dx, dy);
      if (len < 1) return { x: 0, y: 0, power: 0 };
      const k = Math.min(len, MAX_DRAG) / len;
      return { x: (dx * k * MAX_DELTA_V) / MAX_DRAG, y: (dy * k * MAX_DELTA_V) / MAX_DRAG, power: Math.min(1, len / MAX_DRAG) };
    }
    return { x: Math.cos(aim.angle) * MAX_DELTA_V * aim.power, y: Math.sin(aim.angle) * MAX_DELTA_V * aim.power, power: aim.power };
  }

  function makePrediction(dv) {
    const ghost = { x: probe.x, y: probe.y, vx: probe.vx + dv.x, vy: probe.vy + dv.y };
    const points = [{ x: ghost.x, y: ghost.y }];
    let outcome = 'flight';
    for (let step = 0; step < 1800; step += 1) {
      integrate(ghost, FIXED_DT);
      if (step % 4 === 0) points.push({ x: ghost.x, y: ghost.y });
      if (hazardAt(ghost)) { outcome = 'danger'; break; }
      if (goalContact(ghost)) {
        outcome = speedOf(ghost) <= hole.goal.capture ? 'capture' : 'fast';
        points.push({ x: ghost.x, y: ghost.y });
        if (outcome === 'capture') break;
      }
    }
    return { points, outcome };
  }

  function refreshPrediction() {
    const dv = currentDeltaV();
    prediction = dv.power > 0.03 ? makePrediction(dv) : null;
    updateAimUI();
  }

  function showAim() {
    if (status !== 'ready' && status !== 'flying') return;
    aim.visible = true;
    if (status === 'flying' && !paused) setPaused(true, true);
    refreshPrediction();
  }

  function clearAim() {
    aim.visible = false;
    dragging = null;
    prediction = null;
    canvas.classList.remove('aiming');
    updateAimUI();
  }

  function burn(dv) {
    if (status !== 'ready' && status !== 'flying') return;
    if (Math.hypot(dv.x, dv.y) < 8) {
      clearAim();
      setMessage('That burn is too small to matter. Push harder.');
      return;
    }
    checkpoint = { ...probe, status, trail: trail.slice(-100) };
    probe.vx += dv.x;
    probe.vy += dv.y;
    strokes += 1;
    flightTime = 0;
    status = 'flying';
    // Keep the last aim so the next burn starts from it.
    aim.angle = Math.atan2(dv.y, dv.x);
    aim.power = Math.min(1, Math.hypot(dv.x, dv.y) / MAX_DELTA_V);
    clearAim();
    setPaused(false, true);
    setMessage(strokes === 1 ? 'Launched. Watch gravity bend the path.' : `Burn ${strokes}: velocity changed instantly.`);
    updateScorecard();
    updateReadouts();
  }

  function loseProbe(reason) {
    if (status !== 'flying') return;
    status = 'lost';
    lostTimer = reducedMotion ? 0.25 : 1.1;
    clearAim();
    setMessage(`${reason} Rewinding to your last burn (the stroke still counts).`, 'danger');
  }

  function restoreCheckpoint() {
    probe = { x: checkpoint.x, y: checkpoint.y, vx: checkpoint.vx, vy: checkpoint.vy };
    trail = checkpoint.trail ? checkpoint.trail.map((p) => ({ ...p })) : [{ x: probe.x, y: probe.y }];
    status = checkpoint.status;
    flightTime = 0;
    accumulator = 0;
    if (status === 'flying') setPaused(true, true);
    setMessage(status === 'flying' ? 'Restored to just before your last burn, paused. Plan a new one.' : 'Back at the start. Try another launch.');
    updateAimUI();
  }

  function completeHole() {
    if (status === 'complete') return;
    status = 'complete';
    scores[holeIndex] = strokes;
    clearAim();
    setMessage('Captured!', 'success');
    updateScorecard();
    const finalHole = holeIndex === HOLES.length - 1;
    ui['result-title'].textContent = finalHole ? 'Round complete' : 'Hole complete';
    if (finalHole) {
      const total = scores.reduce((s, v) => s + v, 0);
      const par = HOLES.reduce((s, h) => s + h.par, 0);
      ui['result-copy'].textContent = `All ${HOLES.length} targets captured.`;
      ui['result-score'].textContent = `${total} strokes · ${relativeScore(total, par)}`;
      ui['result-button'].textContent = 'Play again';
    } else {
      ui['result-copy'].textContent = `${hole.name}: ${relativeScore(strokes, hole.par)}.`;
      ui['result-score'].textContent = `${strokes} ${strokes === 1 ? 'stroke' : 'strokes'} · par ${hole.par}`;
      ui['result-button'].textContent = 'Next hole';
    }
    ui.result.hidden = false;
    ui['result-button'].focus({ preventScroll: true });
  }

  function physicsStep() {
    if (status !== 'flying') return;
    integrate(probe, FIXED_DT);
    flightTime += FIXED_DT;
    messageCooldown = Math.max(0, messageCooldown - FIXED_DT);
    const last = trail[trail.length - 1];
    if (!last || Math.hypot(probe.x - last.x, probe.y - last.y) > 2) {
      trail.push({ x: probe.x, y: probe.y });
      if (trail.length > TRAIL_LIMIT) trail.shift();
    }
    const hazard = hazardAt(probe);
    if (hazard) { loseProbe(hazard); return; }
    if (goalContact(probe)) {
      const speed = speedOf(probe);
      if (speed <= hole.goal.capture) { completeHole(); return; }
      if (messageCooldown === 0) {
        setMessage(`Too fast to capture: ${Math.round(speed)} u/s. Brake below ${hole.goal.capture} u/s.`, 'danger');
        messageCooldown = 2;
      }
    }
    if (flightTime >= MAX_FLIGHT_TIME) loseProbe('Flight window expired.');
  }

  // ---------- drawing ----------
  function viewTransform() {
    const scale = Math.min(view.width / WORLD.width, view.height / WORLD.height);
    return { scale, x: (view.width - WORLD.width * scale) / 2, y: (view.height - WORLD.height * scale) / 2 };
  }

  function toWorld(event) {
    const rect = canvas.getBoundingClientRect();
    const t = viewTransform();
    return { x: (event.clientX - rect.left - t.x) / t.scale, y: (event.clientY - rect.top - t.y) / t.scale };
  }

  function drawBackground() {
    ctx.fillStyle = '#05090f';
    ctx.fillRect(0, 0, WORLD.width, WORLD.height);
    ctx.strokeStyle = 'rgba(113, 212, 232, 0.035)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= WORLD.width; x += 50) { ctx.moveTo(x, 0); ctx.lineTo(x, WORLD.height); }
    for (let y = 0; y <= WORLD.height; y += 50) { ctx.moveTo(0, y); ctx.lineTo(WORLD.width, y); }
    ctx.stroke();
    ctx.fillStyle = '#d9edf4';
    for (const s of stars) {
      ctx.globalAlpha = s.alpha;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(113, 212, 232, 0.12)';
    ctx.strokeRect(0.5, 0.5, WORLD.width - 1, WORLD.height - 1);
  }

  function drawBody(b, labelScale) {
    ctx.save();
    const glow = ctx.createRadialGradient(b.x, b.y, b.radius * 0.2, b.x, b.y, b.radius * 2.2);
    glow.addColorStop(0, `${b.color}42`);
    glow.addColorStop(0.45, `${b.color}18`);
    glow.addColorStop(1, `${b.color}00`);
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(b.x, b.y, b.radius * 2.2, 0, Math.PI * 2); ctx.fill();
    const surface = ctx.createRadialGradient(b.x - b.radius * 0.35, b.y - b.radius * 0.4, b.radius * 0.08, b.x, b.y, b.radius);
    surface.addColorStop(0, '#fff1ce');
    surface.addColorStop(0.2, b.color);
    surface.addColorStop(1, '#18212b');
    ctx.fillStyle = surface;
    ctx.beginPath(); ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = `${b.color}aa`;
    ctx.stroke();
    ctx.fillStyle = 'rgba(232, 241, 245, 0.65)';
    ctx.font = `${Math.round(12 * labelScale)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(b.name, b.x, b.y + b.radius + 18 * labelScale);
    ctx.restore();
  }

  function drawGoal() {
    const g = hole.goal;
    const pulse = reducedMotion ? 0 : Math.sin(visualTime * 2.4) * 2;
    ctx.save();
    ctx.translate(g.x, g.y);
    const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, g.radius * 2);
    glow.addColorStop(0, 'rgba(131, 226, 189, 0.18)');
    glow.addColorStop(1, 'rgba(131, 226, 189, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(0, 0, g.radius * 2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#83e2bd';
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(0, 0, g.radius + pulse, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#83e2bd';
    ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#e8f1f5';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -35); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(1, -35); ctx.lineTo(19, -29); ctx.lineTo(1, -23); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  function drawPath(points, color, alpha, width, dash) {
    if (!points || points.length < 2) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
    ctx.stroke();
    ctx.restore();
  }

  function drawAim(px) {
    if (!dragging && !aim.visible) return;
    const dv = currentDeltaV();
    const len = Math.hypot(dv.x, dv.y);
    if (len < 1) return;
    const k = (MAX_DRAG * dv.power) / len;
    const end = { x: probe.x + dv.x * k, y: probe.y + dv.y * k };
    ctx.save();
    ctx.strokeStyle = '#e8f1f5';
    ctx.fillStyle = '#e8f1f5';
    ctx.lineWidth = 2 * px;
    ctx.beginPath(); ctx.moveTo(probe.x, probe.y); ctx.lineTo(end.x, end.y); ctx.stroke();
    const a = Math.atan2(end.y - probe.y, end.x - probe.x);
    const h = 12 * px;
    ctx.beginPath();
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(end.x - h * Math.cos(a - 0.45), end.y - h * Math.sin(a - 0.45));
    ctx.lineTo(end.x - h * Math.cos(a + 0.45), end.y - h * Math.sin(a + 0.45));
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  function drawProbe(px) {
    ctx.save();
    ctx.translate(probe.x, probe.y);
    if (status !== 'lost') {
      ctx.fillStyle = 'rgba(113, 212, 232, 0.16)';
      ctx.beginPath(); ctx.arc(0, 0, 17 * Math.max(1, px * 0.8), 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#71d4e8';
      ctx.beginPath(); ctx.arc(0, 0, Math.max(PROBE_RADIUS, 4 * px), 0, Math.PI * 2); ctx.fill();
      if (status === 'ready' || (status === 'flying' && paused)) {
        ctx.strokeStyle = 'rgba(113, 212, 232, 0.7)';
        ctx.lineWidth = px;
        ctx.setLineDash([2 * px, 4 * px]);
        ctx.beginPath(); ctx.arc(0, 0, 26 * Math.max(1, px * 0.8), 0, Math.PI * 2); ctx.stroke();
      }
      // Velocity arrow while flying.
      if (status === 'flying' && speedOf(probe) > 1) {
        const k = 0.25;
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(232,241,245,0.5)';
        ctx.lineWidth = 1.2 * px;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(probe.vx * k, probe.vy * k); ctx.stroke();
      }
    } else {
      ctx.strokeStyle = '#ff8378';
      ctx.lineWidth = 2 * px;
      ctx.beginPath(); ctx.moveTo(-8, -8); ctx.lineTo(8, 8); ctx.moveTo(8, -8); ctx.lineTo(-8, 8); ctx.stroke();
    }
    ctx.restore();
  }

  function draw() {
    ctx.fillStyle = '#05090f';
    ctx.fillRect(0, 0, view.width, view.height);
    const t = viewTransform();
    // px: one screen pixel in world units, capped so small screens get thicker lines and bigger labels.
    const px = Math.min(2.6, Math.max(1, 1 / t.scale / 1.4));
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.scale(t.scale, t.scale);
    ctx.beginPath(); ctx.rect(0, 0, WORLD.width, WORLD.height); ctx.clip();
    drawBackground();
    for (const b of hole.bodies) drawBody(b, px);
    drawGoal();
    drawPath(trail, '#71d4e8', 0.5, 1.6 * px);
    if (prediction) {
      const colors = { flight: '#71d4e8', capture: '#83e2bd', fast: '#ffc46b', danger: '#ff8378' };
      drawPath(prediction.points, colors[prediction.outcome], 0.85, 1.6 * px, [3 * px, 7 * px]);
    }
    drawAim(px);
    drawProbe(px);
    ctx.restore();
  }

  let lastFrame = performance.now();
  function frame(now) {
    const elapsed = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    if (!reducedMotion) visualTime += elapsed;
    if (!paused && !dragging && status !== 'complete') {
      if (status === 'lost') {
        lostTimer -= elapsed;
        if (lostTimer <= 0) restoreCheckpoint();
      } else if (status === 'flying') {
        accumulator += elapsed;
        while (accumulator >= FIXED_DT) {
          physicsStep();
          accumulator -= FIXED_DT;
          if (status !== 'flying') { accumulator = 0; break; }
        }
      }
    }
    updateReadouts();
    draw();
    requestAnimationFrame(frame);
  }

  // ---------- input ----------
  function nearProbe(point, touch) {
    const t = viewTransform();
    // Hit radius of about 34 CSS px for touch, 22 for a mouse, whatever the zoom.
    const r = (touch ? 34 : 22) / t.scale;
    return Math.hypot(point.x - probe.x, point.y - probe.y) <= Math.max(r, touch ? 40 : 30);
  }

  // A touch that starts on the probe aims; anywhere else it scrolls the page as usual.
  canvas.addEventListener('touchstart', (event) => {
    if (status !== 'ready' && status !== 'flying') return;
    const touch = event.touches[0];
    if (event.touches.length === 1 && nearProbe(toWorld(touch), true)) event.preventDefault();
  }, { passive: false });

  let tap = null;
  canvas.addEventListener('pointerdown', (event) => {
    if (status !== 'ready' && status !== 'flying') return;
    if (event.button && event.button !== 0) return;
    const point = toWorld(event);
    if (nearProbe(point, event.pointerType !== 'mouse')) {
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      aim.visible = false;
      dragging = { pointerId: event.pointerId, point, start: point };
      try { canvas.setPointerCapture(event.pointerId); } catch (e) { /* ignore */ }
      canvas.classList.add('aiming');
      setMessage('Pull toward the direction you want to push. Release to burn, or drag back onto the probe to cancel.');
      refreshPrediction();
    } else {
      tap = { id: event.pointerId, x: event.clientX, y: event.clientY, point };
    }
  });

  canvas.addEventListener('pointermove', (event) => {
    if (dragging && event.pointerId === dragging.pointerId) {
      dragging.point = toWorld(event);
      refreshPrediction();
    } else if (tap && event.pointerId === tap.id && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 10) {
      tap = null; // it was a scroll or a stray drag, not a tap
    }
  });

  canvas.addEventListener('pointerup', (event) => {
    if (dragging && event.pointerId === dragging.pointerId) {
      dragging.point = toWorld(event);
      const dv = currentDeltaV();
      if (dv.power < 0.06) {
        clearAim();
        setMessage('Burn cancelled.');
      } else {
        burn(dv);
      }
      try { canvas.releasePointerCapture(event.pointerId); } catch (e) { /* ignore */ }
      return;
    }
    if (tap && event.pointerId === tap.id) {
      // Tap to aim: direction toward the tap, strength grows with distance (full at 300 world units).
      const dx = tap.point.x - probe.x;
      const dy = tap.point.y - probe.y;
      aim.angle = Math.atan2(dy, dx);
      aim.power = Math.min(1, Math.max(0.1, Math.hypot(dx, dy) / 300));
      tap = null;
      showAim();
      setMessage('Aim set. Fine-tune with ⟲ ⟳ − +, then press Burn.');
    }
  });

  canvas.addEventListener('pointercancel', () => {
    tap = null;
    if (dragging) clearAim();
  });

  // Aim buttons, with hold-to-repeat.
  function nudge(act) {
    if (status !== 'ready' && status !== 'flying') return;
    if (!aim.visible) { showAim(); return; }
    if (act === 'ccw') aim.angle -= 0.03;
    if (act === 'cw') aim.angle += 0.03;
    if (act === 'less') aim.power = Math.max(0.05, aim.power - 0.02);
    if (act === 'more') aim.power = Math.min(1, aim.power + 0.02);
    refreshPrediction();
  }
  document.querySelectorAll('.hold').forEach((btn) => {
    let timer = null;
    let delay = null;
    const stop = () => { clearTimeout(delay); clearInterval(timer); timer = null; };
    btn.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      nudge(btn.dataset.act);
      delay = setTimeout(() => { timer = setInterval(() => nudge(btn.dataset.act), 55); }, 320);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((type) => btn.addEventListener(type, stop));
    btn.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); nudge(btn.dataset.act); }
    });
    btn.addEventListener('contextmenu', (event) => event.preventDefault());
  });
  ui.burn.addEventListener('click', () => {
    if (aim.visible) burn(currentDeltaV());
  });

  canvas.addEventListener('keydown', (event) => {
    if (status !== 'ready' && status !== 'flying') return;
    const map = { ArrowLeft: 'ccw', ArrowRight: 'cw', ArrowUp: 'more', ArrowDown: 'less' };
    if (map[event.key]) {
      event.preventDefault();
      if (!aim.visible) showAim();
      const fine = event.shiftKey ? 0.33 : 1;
      if (map[event.key] === 'ccw') aim.angle -= 0.06 * fine;
      if (map[event.key] === 'cw') aim.angle += 0.06 * fine;
      if (map[event.key] === 'more') aim.power = Math.min(1, aim.power + 0.05 * fine);
      if (map[event.key] === 'less') aim.power = Math.max(0.05, aim.power - 0.05 * fine);
      refreshPrediction();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (aim.visible) burn(currentDeltaV());
      else showAim();
    } else if (event.key === 'Escape') {
      clearAim();
    }
  });

  ui.pause.addEventListener('click', () => {
    if (status === 'complete') return;
    if (paused && aim.visible) clearAim();
    setPaused(!paused);
  });
  ui.restart.addEventListener('click', () => loadHole(holeIndex));
  ui['new-round'].addEventListener('click', resetRound);
  ui['result-button'].addEventListener('click', () => {
    if (holeIndex === HOLES.length - 1) resetRound();
    else loadHole(holeIndex + 1);
  });

  document.addEventListener('keydown', (event) => {
    if (event.target.matches('input, textarea, select, button')) return;
    if (event.key.toLowerCase() === 'r') loadHole(holeIndex);
    if (event.code === 'Space' && status !== 'complete') {
      event.preventDefault();
      if (paused && aim.visible) clearAim();
      setPaused(!paused);
    }
  });

  loadHole(0);
  requestAnimationFrame(frame);
})();
