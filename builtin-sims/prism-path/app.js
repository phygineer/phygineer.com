(function () {
  'use strict';

  const WORLD = { width: 1000, height: 640 };
  const EPSILON = 0.05;
  const MAX_BOUNCES = 24;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const COLORS = { cyan: '#70d9ed', violet: '#b9a2ff', amber: '#ffc477' };
  const BANDS = { cyan: '490 nm', violet: '405 nm', amber: '590 nm' };

  const mirror = (x, y, angle, solution, length = 104) => ({ x, y, angle, solution, length, home: { x, y } });
  const source = (x, y, angle, color) => ({ x, y, angle, color });
  const gate = (x, y, color) => ({ x, y, color, radius: 21 });
  const wall = (x1, y1, x2, y2) => ({ x1, y1, x2, y2 });

  const LEVELS = [
    {
      name: 'First Reflection',
      detail: 'Turn one mirror. Bring one beam home.',
      hint: 'A 45° mirror turns a horizontal beam through a right angle.',
      par: 1,
      sources: [source(100, 320, 0, 'cyan')],
      gates: [gate(500, 530, 'cyan')],
      mirrors: [mirror(500, 320, -45, 45)],
      walls: [],
    },
    {
      name: 'The Dogleg',
      detail: 'Two reflections put the beam back on course.',
      hint: 'Turn the beam down first, then turn it right again.',
      par: 2,
      sources: [source(90, 120, 0, 'cyan')],
      gates: [gate(860, 450, 'cyan')],
      mirrors: [mirror(350, 120, -45, 45), mirror(350, 450, 90, 45)],
      walls: [wall(510, 230, 820, 230)],
    },
    {
      name: 'Two Wavelengths',
      detail: 'Independent colors. Independent solutions.',
      hint: 'Each photogate responds only to its own color. Work one wavelength at a time.',
      par: 4,
      sources: [source(90, 150, 0, 'cyan'), source(910, 110, 180, 'violet')],
      gates: [gate(875, 480, 'cyan'), gate(875, 330, 'violet')],
      mirrors: [
        mirror(350, 150, 90, 45), mirror(350, 480, -45, 45),
        mirror(650, 110, 45, -45), mirror(650, 330, 90, 45),
      ],
      walls: [wall(480, 245, 480, 380)],
    },
    {
      name: 'Over the Wall',
      detail: 'The direct route is not always available.',
      hint: 'Send the amber beam upward, across the barrier, then back down.',
      par: 3,
      sources: [source(100, 500, 0, 'amber')],
      gates: [gate(650, 510, 'amber')],
      mirrors: [mirror(280, 500, 45, -45), mirror(280, 180, 45, -45), mirror(650, 180, -45, 45)],
      walls: [wall(590, 300, 590, 620), wall(740, 300, 740, 620)],
    },
    {
      name: 'Crossfire',
      detail: 'Six mirrors. Two crossing optical paths.',
      hint: 'Beams do not collide. Solve cyan and violet separately, even where their paths cross.',
      par: 6,
      sources: [source(80, 100, 0, 'cyan'), source(920, 540, 180, 'violet')],
      gates: [gate(700, 90, 'cyan'), gate(300, 100, 'violet')],
      mirrors: [
        mirror(250, 100, -45, 45), mirror(250, 360, 90, 45), mirror(700, 360, 45, -45),
        mirror(750, 540, -45, 45), mirror(750, 300, -45, 45), mirror(300, 300, 90, 45),
      ],
      walls: [wall(450, 210, 550, 210), wall(450, 430, 550, 430)],
    },
  ];

  const canvas = document.getElementById('board');
  const view = Lab.canvas(canvas);
  const ctx = view.ctx;
  const ids = [
    'level-label', 'reset', 'next', 'bench-name', 'bench-detail', 'level-name', 'level-hint',
    'message', 'moves', 'par', 'signals', 'level-list', 'course-name', 'course-score',
    'piece-list', 'rotate-left', 'rotate-right', 'hint', 'selected-detail', 'result',
    'result-title', 'result-copy', 'result-score', 'result-button',
    'rotate-left-fine', 'rotate-right-fine', 'nudge-left', 'nudge-right', 'nudge-up', 'nudge-down',
  ];
  const ui = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));

  let levelIndex = 0;
  let level = LEVELS[0];
  let mirrors = [];
  let selected = 0;
  let moves = 0;
  let completed = LEVELS.map(() => null);
  let paths = [];
  let litGates = [];
  let won = false;
  let drag = null;
  let hintVisible;
  let visualTime = 0;
  let lastAdjusted = -1;

  const cross = (a, b) => a.x * b.y - a.y * b.x;
  const subtract = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const dot = (a, b) => a.x * b.x + a.y * b.y;
  const normalizeAngle = (angle) => ((angle % 360) + 360) % 360;
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const direction = (degrees) => ({ x: Math.cos(radians(degrees)), y: Math.sin(radians(degrees)) });

  function mirrorEnds(piece, angle = piece.angle, x = piece.x, y = piece.y) {
    const axis = direction(angle);
    const half = piece.length / 2;
    return {
      a: { x: x - axis.x * half, y: y - axis.y * half },
      b: { x: x + axis.x * half, y: y + axis.y * half },
    };
  }

  function segmentHit(origin, ray, a, b) {
    const segment = subtract(b, a);
    const denominator = cross(ray, segment);
    if (Math.abs(denominator) < 1e-9) return null;
    const offset = subtract(a, origin);
    const t = cross(offset, segment) / denominator;
    const u = cross(offset, ray) / denominator;
    if (t <= EPSILON || u < 0 || u > 1) return null;
    return t;
  }

  function gateHit(origin, ray, sensor) {
    const offset = subtract(origin, sensor);
    const b = 2 * dot(offset, ray);
    const c = dot(offset, offset) - sensor.radius * sensor.radius;
    const discriminant = b * b - 4 * c;
    if (discriminant < 0) return null;
    const root = Math.sqrt(discriminant);
    const near = (-b - root) / 2;
    const far = (-b + root) / 2;
    if (near > EPSILON) return near;
    if (far > EPSILON) return far;
    return null;
  }

  function boundaryDistance(origin, ray) {
    const candidates = [];
    if (ray.x > 0) candidates.push((WORLD.width - origin.x) / ray.x);
    if (ray.x < 0) candidates.push(-origin.x / ray.x);
    if (ray.y > 0) candidates.push((WORLD.height - origin.y) / ray.y);
    if (ray.y < 0) candidates.push(-origin.y / ray.y);
    return Math.min(...candidates.filter((value) => value > EPSILON));
  }

  function traceSource(emitter, lit) {
    let origin = { x: emitter.x, y: emitter.y };
    let ray = direction(emitter.angle);
    const points = [{ ...origin }];

    for (let bounce = 0; bounce < MAX_BOUNCES; bounce += 1) {
      let nearest = { t: boundaryDistance(origin, ray), type: 'boundary', piece: null };
      for (const piece of mirrors) {
        const ends = mirrorEnds(piece);
        const t = segmentHit(origin, ray, ends.a, ends.b);
        if (t !== null && t < nearest.t) nearest = { t, type: 'mirror', piece };
      }
      for (const barrier of level.walls) {
        const t = segmentHit(origin, ray, { x: barrier.x1, y: barrier.y1 }, { x: barrier.x2, y: barrier.y2 });
        if (t !== null && t < nearest.t) nearest = { t, type: 'wall', piece: null };
      }

      for (let index = 0; index < level.gates.length; index += 1) {
        const sensor = level.gates[index];
        const t = gateHit(origin, ray, sensor);
        if (t !== null && t < nearest.t + EPSILON && sensor.color === emitter.color) lit[index] = true;
      }

      const hit = { x: origin.x + ray.x * nearest.t, y: origin.y + ray.y * nearest.t };
      points.push(hit);
      if (nearest.type !== 'mirror' || !Number.isFinite(nearest.t)) break;

      const ends = mirrorEnds(nearest.piece);
      const axis = subtract(ends.b, ends.a);
      const length = Math.hypot(axis.x, axis.y);
      const normal = { x: -axis.y / length, y: axis.x / length };
      const projection = 2 * dot(ray, normal);
      ray = { x: ray.x - projection * normal.x, y: ray.y - projection * normal.y };
      origin = { x: hit.x + ray.x * EPSILON, y: hit.y + ray.y * EPSILON };
    }
    return { color: emitter.color, points };
  }

  function evaluate(allowWin = true) {
    const lit = level.gates.map(() => false);
    paths = level.sources.map((emitter) => traceSource(emitter, lit));
    litGates = lit;
    ui.signals.textContent = `${lit.filter(Boolean).length} / ${level.gates.length}`;
    ui.moves.textContent = String(moves);
    if (allowWin && !won && lit.every(Boolean)) completeLevel();
  }

  // A move is a run of adjustments to one mirror: it starts when you touch a mirror other than the last one adjusted.
  function registerAdjustment(index) {
    if (index !== lastAdjusted) {
      moves += 1;
      lastAdjusted = index;
    }
  }

  function selectedPiece() {
    return mirrors[selected];
  }

  function updateSelectedUI() {
    for (let index = 0; index < mirrors.length; index += 1) {
      const button = document.getElementById(`piece-${index}`);
      button.classList.toggle('selected', index === selected);
      button.setAttribute('aria-pressed', String(index === selected));
      button.dataset.angle = String(normalizeAngle(mirrors[index].angle));
      button.textContent = `${String.fromCharCode(65 + index)} · ${Math.round(normalizeAngle(mirrors[index].angle))}°`;
    }
    const piece = selectedPiece();
    ui['selected-detail'].textContent = `${String.fromCharCode(65 + selected)} · ${Math.round(normalizeAngle(piece.angle))}° at (${Math.round(piece.x)}, ${Math.round(piece.y)})`;
  }

  function selectPiece(index) {
    selected = index;
    showHint(false);
    updateSelectedUI();
  }

  function updateLevelUI() {
    ui['level-label'].textContent = `Level ${levelIndex + 1} / ${LEVELS.length}`;
    ui['bench-name'].textContent = level.name;
    ui['bench-detail'].textContent = level.detail;
    ui['level-name'].textContent = level.name;
    ui['level-hint'].textContent = level.hint;
    ui['course-name'].textContent = level.name;
    ui['course-score'].textContent = completed[levelIndex] === null ? `Par ${level.par}` : `${completed[levelIndex]} moves`;
    ui.par.textContent = String(level.par);
    ui.next.disabled = levelIndex === LEVELS.length - 1;
    for (let index = 0; index < LEVELS.length; index += 1) {
      const button = document.getElementById(`level-${index}`);
      button.classList.toggle('active', index === levelIndex);
      button.classList.toggle('complete', completed[index] !== null);
      button.setAttribute('aria-current', index === levelIndex ? 'step' : 'false');
      button.textContent = completed[index] === null ? String(index + 1) : '✓';
      button.title = `${LEVELS[index].name}${completed[index] === null ? '' : ` — ${completed[index]} moves`}`;
    }
  }

  function setMessage(text, tone = 'info') {
    ui.message.textContent = text;
    ui.message.dataset.tone = tone;
  }

  function showHint(visible) {
    hintVisible = visible;
    ui.hint.textContent = visible ? 'Hide hint' : 'Show a hint';
  }

  function buildControls() {
    ui['level-list'].innerHTML = LEVELS.map((item, index) => `<button id="level-${index}" type="button" aria-label="Level ${index + 1}: ${item.name}">${index + 1}</button>`).join('');
    for (let index = 0; index < LEVELS.length; index += 1) {
      document.getElementById(`level-${index}`).addEventListener('click', () => loadLevel(index));
    }
  }

  function buildPieceControls() {
    ui['piece-list'].innerHTML = mirrors.map((piece, index) => `<button id="piece-${index}" type="button" aria-pressed="false"></button>`).join('');
    for (let index = 0; index < mirrors.length; index += 1) {
      document.getElementById(`piece-${index}`).addEventListener('click', () => selectPiece(index));
    }
    updateSelectedUI();
  }

  function loadLevel(index) {
    levelIndex = index;
    level = LEVELS[index];
    mirrors = level.mirrors.map((piece) => ({ ...piece, home: { ...piece.home } }));
    selected = 0;
    moves = 0;
    lastAdjusted = -1;
    won = false;
    drag = null;
    showHint(false);
    ui.result.hidden = true;
    ui['level-hint'].textContent = level.hint;
    setMessage(index === 0 ? 'Select the mirror, then rotate it until the cyan photogate lights.' : 'Arrange the mirrors until every matching photogate is illuminated.');
    buildPieceControls();
    updateLevelUI();
    evaluate(false);
  }

  function relativeScore() {
    const difference = moves - level.par;
    if (difference === 0) return 'Even par';
    if (difference < 0) return `${Math.abs(difference)} under par`;
    return `${difference} over par`;
  }

  function completeLevel() {
    won = true;
    completed[levelIndex] = moves;
    drag = null;
    canvas.classList.remove('dragging');
    setMessage('Every photogate is illuminated. Optical path complete.', 'success');
    updateLevelUI();
    const finalLevel = levelIndex === LEVELS.length - 1;
    const fullCourse = finalLevel && completed.every((score) => score !== null);
    ui['result-title'].textContent = fullCourse ? 'Optics course complete' : 'Optical path complete';
    if (fullCourse) {
      const total = completed.reduce((sum, score) => sum + score, 0);
      const par = LEVELS.reduce((sum, item) => sum + item.par, 0);
      ui['result-copy'].textContent = 'All five benches are aligned. Every wavelength reached its detector.';
      ui['result-score'].textContent = `${total} moves · Course par ${par}`;
      ui['result-button'].textContent = 'Play again';
    } else {
      ui['result-copy'].textContent = `${level.name} is aligned. ${relativeScore()}.`;
      ui['result-score'].textContent = `${moves} ${moves === 1 ? 'move' : 'moves'} · Par ${level.par}`;
      ui['result-button'].textContent = finalLevel ? 'First level' : 'Next level';
    }
    ui.result.hidden = false;
    ui['result-button'].focus();
  }

  function rotateSelected(delta) {
    if (won) return;
    const piece = selectedPiece();
    piece.angle = normalizeAngle(piece.angle + delta);
    registerAdjustment(selected);
    showHint(false);
    updateSelectedUI();
    evaluate();
  }

  function nudgeSelected(dx, dy) {
    if (won) return;
    const piece = selectedPiece();
    const x = Math.max(55, Math.min(WORLD.width - 55, piece.x + dx));
    const y = Math.max(55, Math.min(WORLD.height - 55, piece.y + dy));
    if (x === piece.x && y === piece.y) return;
    piece.x = x; piece.y = y;
    registerAdjustment(selected);
    showHint(false);
    updateSelectedUI();
    evaluate();
  }

  // On a phone the 1000-unit board is drawn at about a third of its size; scale handles and text up so they stay usable.
  function uiScale() {
    return Math.max(1, Math.min(2.6, 0.62 / viewTransform().scale));
  }

  // Text needs more help than strokes: keep labels near 11 to 12 screen pixels.
  function textScale() {
    return Math.max(1, Math.min(3.4, 1 / viewTransform().scale));
  }

  function viewTransform() {
    const scale = Math.min(view.width / WORLD.width, view.height / WORLD.height);
    return { scale, x: (view.width - WORLD.width * scale) / 2, y: (view.height - WORLD.height * scale) / 2 };
  }

  function pointerPosition(event) {
    const rect = canvas.getBoundingClientRect();
    const transform = viewTransform();
    return { x: (event.clientX - rect.left - transform.x) / transform.scale, y: (event.clientY - rect.top - transform.y) / transform.scale };
  }

  function pointSegmentDistance(point, a, b) {
    const segment = subtract(b, a);
    const lengthSquared = dot(segment, segment);
    const offset = subtract(point, a);
    const t = Math.max(0, Math.min(1, dot(offset, segment) / lengthSquared));
    const closest = { x: a.x + segment.x * t, y: a.y + segment.y * t };
    return Math.hypot(point.x - closest.x, point.y - closest.y);
  }

  function rotationHandle(piece) {
    const axis = direction(piece.angle);
    const distance = piece.length / 2 + 28 * uiScale();
    return { x: piece.x + axis.x * distance, y: piece.y + axis.y * distance };
  }

  function drawBench() {
    ctx.fillStyle = '#070911';
    ctx.fillRect(0, 0, WORLD.width, WORLD.height);
    ctx.strokeStyle = 'rgba(112, 217, 237, 0.035)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= WORLD.width; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, WORLD.height); ctx.stroke();
    }
    for (let y = 0; y <= WORLD.height; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(WORLD.width, y); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(112, 217, 237, 0.13)';
    ctx.strokeRect(0.5, 0.5, WORLD.width - 1, WORLD.height - 1);
  }

  function drawWalls() {
    ctx.save();
    ctx.strokeStyle = '#3a4254';
    ctx.lineWidth = 12;
    ctx.lineCap = 'butt';
    for (const barrier of level.walls) {
      ctx.beginPath(); ctx.moveTo(barrier.x1, barrier.y1); ctx.lineTo(barrier.x2, barrier.y2); ctx.stroke();
      ctx.strokeStyle = '#171d2b';
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.strokeStyle = '#3a4254';
      ctx.lineWidth = 12;
    }
    ctx.restore();
  }

  function drawSource(emitter) {
    const ray = direction(emitter.angle);
    const color = COLORS[emitter.color];
    ctx.save();
    ctx.translate(emitter.x, emitter.y);
    ctx.rotate(radians(emitter.angle));
    ctx.fillStyle = '#151c2b';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.rect(-18, -14, 32, 28); ctx.fill(); ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(14, -7); ctx.lineTo(25, 0); ctx.lineTo(14, 7); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = `${color}66`;
    ctx.setLineDash([2, 4]);
    ctx.beginPath(); ctx.moveTo(emitter.x + ray.x * 28, emitter.y + ray.y * 28); ctx.lineTo(emitter.x + ray.x * 39, emitter.y + ray.y * 39); ctx.stroke();
    ctx.setLineDash([]);
  }

  function drawGate(sensor, index) {
    const color = COLORS[sensor.color];
    const k = uiScale();
    const lit = litGates[index];
    const pulse = reducedMotion ? 0 : Math.sin(visualTime * 2.5 + index) * 1.5;
    ctx.save();
    ctx.translate(sensor.x, sensor.y);
    if (lit) {
      const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 52);
      glow.addColorStop(0, `${color}66`);
      glow.addColorStop(1, `${color}00`);
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(0, 0, 52, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = color;
    ctx.globalAlpha = lit ? 1 : 0.55;
    ctx.lineWidth = lit ? 3 : 1.5;
    ctx.beginPath(); ctx.arc(0, 0, sensor.radius + (lit ? pulse : 0), 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([3, 5]);
    ctx.beginPath(); ctx.arc(0, 0, sensor.radius + 8, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.fillStyle = lit ? color : '#0c101b';
    ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = color;
    const t = textScale();
    ctx.font = `${Math.round(11 * t)}px "Avenir Next", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(lit ? 'SIGNAL' : sensor.color.toUpperCase(), 0, sensor.radius + 14 + 12 * t);
    if (k < 1.5) {
      ctx.globalAlpha = 0.7;
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText(BANDS[sensor.color], 0, sensor.radius + 41);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  function drawPaths() {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const path of paths) {
      if (path.points.length < 2) continue;
      const color = COLORS[path.color];
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.16;
      ctx.lineWidth = 10 * Math.min(uiScale(), 1.6);
      ctx.beginPath(); ctx.moveTo(path.points[0].x, path.points[0].y);
      for (let index = 1; index < path.points.length; index += 1) ctx.lineTo(path.points[index].x, path.points[index].y);
      ctx.stroke();
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 2.2 * Math.min(uiScale(), 1.8);
      ctx.stroke();
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = '#f5f8ff';
      ctx.lineWidth = 0.65;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawMirror(piece, index) {
    const ends = mirrorEnds(piece);
    const active = index === selected;
    const k = uiScale();
    ctx.save();
    if (active) {
      ctx.strokeStyle = 'rgba(112, 217, 237, 0.25)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 5]);
      ctx.beginPath(); ctx.arc(piece.x, piece.y, piece.length / 2 + 15, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#070911';
    ctx.lineWidth = 9 * Math.min(k, 1.8);
    ctx.beginPath(); ctx.moveTo(ends.a.x, ends.a.y); ctx.lineTo(ends.b.x, ends.b.y); ctx.stroke();
    const gradient = ctx.createLinearGradient(ends.a.x, ends.a.y, ends.b.x, ends.b.y);
    gradient.addColorStop(0, '#8792aa');
    gradient.addColorStop(0.5, '#f4f7ff');
    gradient.addColorStop(1, '#8792aa');
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 5 * Math.min(k, 1.8);
    ctx.stroke();
    ctx.fillStyle = active ? '#70d9ed' : '#929bb0';
    ctx.beginPath(); ctx.arc(piece.x, piece.y, 5 * k, 0, Math.PI * 2); ctx.fill();
    const handle = rotationHandle(piece);
    const size = 5 * k;
    ctx.strokeStyle = active ? '#70d9ed' : '#596277';
    ctx.lineWidth = 1.3 * k;
    ctx.beginPath(); ctx.moveTo(ends.b.x, ends.b.y); ctx.lineTo(handle.x, handle.y); ctx.stroke();
    ctx.fillStyle = active ? '#70d9ed' : '#0c101b';
    ctx.strokeStyle = active ? '#70d9ed' : '#929bb0';
    ctx.beginPath(); ctx.rect(handle.x - size, handle.y - size, size * 2, size * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = active ? '#edf1fa' : '#929bb0';
    const t = textScale();
    ctx.font = `${Math.round(12 * t)}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    const normal = { x: -Math.sin(radians(piece.angle)), y: Math.cos(radians(piece.angle)) };
    const side = normal.y > 0 ? -1 : 1;
    ctx.fillText(String.fromCharCode(65 + index), piece.x + normal.x * side * (10 + 8 * t), piece.y + normal.y * side * (10 + 8 * t) + 4 * t);
    ctx.restore();
  }

  function drawHint() {
    if (!hintVisible || won) return;
    const piece = selectedPiece();
    const ends = mirrorEnds(piece, piece.solution, piece.home.x, piece.home.y);
    ctx.save();
    ctx.strokeStyle = '#8de2bd';
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 3;
    ctx.setLineDash([7, 7]);
    ctx.beginPath(); ctx.moveTo(ends.a.x, ends.a.y); ctx.lineTo(ends.b.x, ends.b.y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#8de2bd';
    ctx.font = `${Math.round(12 * textScale())}px "Avenir Next", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('one workable alignment', piece.home.x, piece.home.y - piece.length / 2 - 18);
    ctx.restore();
  }

  function draw() {
    ctx.clearRect(0, 0, view.width, view.height);
    ctx.fillStyle = '#070911';
    ctx.fillRect(0, 0, view.width, view.height);
    const transform = viewTransform();
    ctx.save();
    ctx.translate(transform.x, transform.y);
    ctx.scale(transform.scale, transform.scale);
    ctx.beginPath(); ctx.rect(0, 0, WORLD.width, WORLD.height); ctx.clip();
    drawBench();
    drawWalls();
    for (const emitter of level.sources) drawSource(emitter);
    level.gates.forEach(drawGate);
    drawPaths();
    mirrors.forEach(drawMirror);
    drawHint();
    ctx.restore();
  }

  // Find the handle or mirror under a point; tolerances are in screen pixels so small boards stay easy to hit.
  function pieceAt(point, coarse) {
    const scale = viewTransform().scale;
    const handleTolerance = Math.max(coarse ? 34 : 20, (coarse ? 24 : 12) / scale);
    const mirrorTolerance = Math.max(coarse ? 30 : 17, (coarse ? 20 : 10) / scale);
    const order = [selected, ...mirrors.map((_, index) => index).filter((index) => index !== selected).reverse()];
    for (const index of order) {
      const handle = rotationHandle(mirrors[index]);
      if (Math.hypot(point.x - handle.x, point.y - handle.y) <= handleTolerance) return { index, mode: 'rotate' };
    }
    let best = null;
    for (const index of order) {
      const ends = mirrorEnds(mirrors[index]);
      const distance = pointSegmentDistance(point, ends.a, ends.b);
      if (distance <= mirrorTolerance && (!best || distance < best.distance)) best = { index, mode: 'move', distance };
    }
    return best;
  }

  // Let the page scroll when a finger lands on empty board; claim the touch only when it starts on a mirror or handle.
  canvas.addEventListener('touchstart', (event) => {
    if (won || event.touches.length !== 1) return;
    const touch = event.touches[0];
    if (pieceAt(pointerPosition(touch), true)) event.preventDefault();
  }, { passive: false });

  canvas.addEventListener('pointerdown', (event) => {
    if (won) return;
    const point = pointerPosition(event);
    const best = pieceAt(point, event.pointerType !== 'mouse');
    if (!best) return;
    event.preventDefault();
    selectPiece(best.index);
    const piece = selectedPiece();
    drag = {
      pointerId: event.pointerId,
      mode: best.mode,
      start: point,
      x: piece.x,
      y: piece.y,
      angle: piece.angle,
      changed: false,
    };
    try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* synthetic pointers cannot be captured */ }
    canvas.classList.add('dragging');
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const point = pointerPosition(event);
    const piece = selectedPiece();
    if (drag.mode === 'move') {
      piece.x = Math.max(55, Math.min(WORLD.width - 55, Math.round((drag.x + point.x - drag.start.x) / 10) * 10));
      piece.y = Math.max(55, Math.min(WORLD.height - 55, Math.round((drag.y + point.y - drag.start.y) / 10) * 10));
    } else {
      const angle = (Math.atan2(point.y - piece.y, point.x - piece.x) * 180) / Math.PI;
      piece.angle = normalizeAngle(Math.round(angle / 5) * 5);
    }
    drag.changed = drag.changed || piece.x !== drag.x || piece.y !== drag.y || piece.angle !== drag.angle;
    showHint(false);
    updateSelectedUI();
    evaluate(false);
  });

  function finishDrag(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (drag.changed) registerAdjustment(selected);
    drag = null;
    canvas.classList.remove('dragging');
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    evaluate();
  }
  canvas.addEventListener('pointerup', finishDrag);
  canvas.addEventListener('pointercancel', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const piece = selectedPiece();
    piece.x = drag.x; piece.y = drag.y; piece.angle = drag.angle;
    drag = null;
    canvas.classList.remove('dragging');
    updateSelectedUI();
    evaluate(false);
  });

  canvas.addEventListener('keydown', (event) => {
    if (won) return;
    if (event.key === 'ArrowRight' || event.key === ']') {
      event.preventDefault(); rotateSelected(event.shiftKey ? 1 : 5);
    }
    if (event.key === 'ArrowLeft' || event.key === '[') {
      event.preventDefault(); rotateSelected(event.shiftKey ? -1 : -5);
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : mirrors.length - 1;
      selectPiece((selected + step) % mirrors.length);
    }
  });

  ui.reset.addEventListener('click', () => loadLevel(levelIndex));
  ui.next.addEventListener('click', () => loadLevel(Math.min(LEVELS.length - 1, levelIndex + 1)));
  // Buttons repeat while held, so a thumb can sweep a mirror round without dozens of taps.
  function holdButton(button, action) {
    let delay = null;
    let repeat = null;
    const stop = () => { clearTimeout(delay); clearInterval(repeat); delay = null; repeat = null; };
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      stop();
      action();
      delay = setTimeout(() => { repeat = setInterval(action, 110); }, 380);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((type) => button.addEventListener(type, stop));
    button.addEventListener('contextmenu', (event) => event.preventDefault());
    button.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); action(); }
    });
  }
  holdButton(ui['rotate-left'], () => rotateSelected(-15));
  holdButton(ui['rotate-right'], () => rotateSelected(15));
  holdButton(ui['rotate-left-fine'], () => rotateSelected(-5));
  holdButton(ui['rotate-right-fine'], () => rotateSelected(5));
  holdButton(ui['nudge-left'], () => nudgeSelected(-10, 0));
  holdButton(ui['nudge-right'], () => nudgeSelected(10, 0));
  holdButton(ui['nudge-up'], () => nudgeSelected(0, -10));
  holdButton(ui['nudge-down'], () => nudgeSelected(0, 10));
  ui.hint.addEventListener('click', () => {
    showHint(!hintVisible);
    setMessage(hintVisible ? `The ghost mirror shows one solution for mirror ${String.fromCharCode(65 + selected)}.` : 'Hint hidden. Continue aligning the optical path.');
  });
  ui['result-button'].addEventListener('click', () => {
    const fullCourse = levelIndex === LEVELS.length - 1 && completed.every((score) => score !== null);
    if (fullCourse) completed = LEVELS.map(() => null);
    loadLevel(levelIndex === LEVELS.length - 1 ? 0 : levelIndex + 1);
  });

  let lastFrame = performance.now();
  function frame(now) {
    const elapsed = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    if (!reducedMotion) visualTime += elapsed;
    draw();
    requestAnimationFrame(frame);
  }

  buildControls();
  loadLevel(0);
  requestAnimationFrame(frame);
})();
