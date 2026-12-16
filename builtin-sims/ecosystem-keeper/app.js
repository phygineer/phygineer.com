import { ACTIONS, LEVELS, seasonAt, step, targetsMet } from './model.js';

const FIXED_DAYS = 0.025;
const DAYS_PER_SECOND = 2;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const habitatCanvas = document.getElementById('habitat');
const chartCanvas = document.getElementById('chart');
const habitat = Lab.canvas(habitatCanvas);
const chart = Lab.canvas(chartCanvas);
const hctx = habitat.ctx;
const cctx = chart.ctx;
const ui = Object.fromEntries(
  [
    'scenario-label', 'play', 'restart', 'season-name', 'season-detail', 'season-progress',
    'result', 'result-title', 'result-copy', 'result-button', 'level-name', 'level-briefing',
    'message', 'day', 'care', 'capacity', 'value-R', 'value-H', 'value-P',
    'target-R', 'target-H', 'target-P', 'goal-R', 'goal-H', 'goal-P',
  ].map((id)a=> [id, document.getElementById(id)]),
);
const actionButtons = [...document.querySelectorAll('[data-action]')];
const speedButtons = [...document.querySelectorAll('[data-speed]')];

let levelIndex = 0;
let level = LEVELS[0];
let state = { ...level.initial };
let day = 0;
let care = level.care;
let seasonIndex = 0;
let speed = 1;
let started = false;
let running = false;
let complete = false;
let lastWin = false;
let accumulator = 0;
let history = [];
let nextHistoryDay = 0;
let visualTime = 0;
let lastFrame = performance.now();
let lastUiUpdate = 0;

function randomFactory(seed) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = randomFactory(913);
const grass = Array.from({ length: 150 }, () => ({ x: random(), y: random(), height: 0.5 + random(), lean: random() - 0.5 }));
const grazerSpots = Array.from({ length: 32 }, () => ({ x: random(), y: random(), phase: random() * 6.28, flip: random() > 0.5 }));
const predatorSpots = Array.from({ length: 12 }, () => ({ x: random(), y: random(), phase: random() * 6.28, flip: random() > 0.5 }));

const liveMessage = document.getElementById('live-message');
function setMessage(text, tone = 'info') {
  ui.message.textContent = text;
  ui.message.dataset.tone = tone;
  liveMessage.textContent = text;
  liveMessage.dataset.tone = tone;
}

function updateUi() {
  const season = seasonAt(level, day);
  ui.day.textContent = `${Math.min(level.duration, Math.floor(day))} / ${level.duration}`;
  ui.care.textContent = String(care);
  ui.capacity.textContent = String(Math.round(state.K));
  ui['season-name'].textContent = season.name;
  ui['season-detail'].textContent = `Plant growth ×${season.growth.toFixed(2)}`;
  ui['season-progress'].style.width = `${Math.min(100, (day / level.duration) * 100)}%`;

  for (const key of ['R', 'H', 'P']) {
    ui[`value-${key}`].textContent = state[key].toFixed(1);
    ui[`target-${key}`].textContent = `≥ ${level.targets[key]}`;
    const met = state[key] >= level.targets[key];
    ui[`goal-${key}`].classList.toggle('met', met);
    ui[`goal-${key}`].classList.toggle('low', !met);
  }

  for (const button of actionButtons) {
    const key = button.dataset.action;
    const action = ACTIONS[key];
    const unavailable =
      (key === 'sow' && state.R >= state.K - 0.05) ||
      (key === 'habitat' && state.K >= 150) ||
      (key === 'removeGrazers' && state.H < 0.5) ||
      (key === 'removePredators' && state.P < 0.25);
    button.disabled = complete || care < action.cost || unavailable;
  }

  habitatCanvas.setAttribute(
    'aria-label',
    `${season.name}: vegetation ${state.R.toFixed(1)}, grazers ${state.H.toFixed(1)}, predators ${state.P.toFixed(1)}.`,
  );
}

function loadLevel(index) {
  levelIndex = index;
  level = LEVELS[index];
  state = { ...level.initial };
  day = 0;
  care = level.care;
  seasonIndex = 0;
  started = false;
  running = false;
  complete = false;
  lastWin = false;
  accumulator = 0;
  nextHistoryDay = 0;
  history = [{ day: 0, ...state }];
  ui['scenario-label'].textContent = `Scenario ${index + 1} / ${LEVELS.length}`;
  ui['level-name'].textContent = level.name;
  ui['level-briefing'].textContent = level.briefing;
  ui.play.textContent = 'Start';
  ui.play.disabled = false;
  ui.result.hidden = true;
  setMessage('Plan an intervention, then start the season.');
  updateUi();
}

function togglePlay() {
  if (complete) return;
  running = !running;
  started = true;
  ui.play.textContent = running ? 'Pause' : 'Resume';
  setMessage(running ? 'The food web is now evolving. Intervene when the trends call for it.' : 'Paused. You can inspect the trends and make interventions.');
}

function performAction(key) {
  if (complete) return;
  const action = ACTIONS[key];
  const button = actionButtons.find((item) => item.dataset.action === key);
  if (care < action.cost || button.disabled) return;
  state = action.apply(state);
  care -= action.cost;
  setMessage(`${action.name}: ${action.effect}. The populations will respond from here.`);
  history.push({ day, ...state });
  updateUi();
}

function finish(win, collapsed = false) {
  running = false;
  complete = true;
  lastWin = win;
  ui.play.disabled = true;
  ui.result.hidden = false;
  const finalScenario = levelIndex === LEVELS.length - 1;
  if (win) {
    ui['result-title'].textContent = finalScenario ? 'All habitats recovered' : 'Winter target met';
    ui['result-copy'].textContent = finalScenario
      ? `The final food web survived with ${care} care points unspent. Every scenario is now in the stewardship log.`
      : `${level.name} ends with ${state.R.toFixed(1)} vegetation, ${state.H.toFixed(1)} grazers, and ${state.P.toFixed(1)} predators. ${care} care points remain.`;
    ui['result-button'].textContent = finalScenario ? 'Play again' : 'Next scenario';
    setMessage('All three recovery targets are met.', 'info');
  } else {
    ui['result-title'].textContent = collapsed ? 'Food web collapsed' : 'Recovery targets missed';
    ui['result-copy'].textContent = collapsed
      ? 'Vegetation fell below 0.5 or grazers below 0.25, too few to recover. Act earlier when a trend heads toward zero, and keep a few care points in reserve.'
      : `The meadow ended at ${state.R.toFixed(1)} vegetation, ${state.H.toFixed(1)} grazers, and ${state.P.toFixed(1)} predators. Compare those values with the targets and try a different intervention sequence.`;
    ui['result-button'].textContent = 'Try again';
    setMessage(collapsed ? 'A foundational population was lost.' : 'The ecosystem survived, but the recovery goals were not all met.', 'danger');
  }
  updateUi();
  ui['result-button'].focus();
}

function recordHistory() {
  if (day < nextHistoryDay) return;
  history.push({ day, ...state });
  nextHistoryDay = day + 0.25;
}

function advanceSimulation() {
  const previousDay = day;
  day = Math.min(level.duration, day + FIXED_DAYS);
  state = step(state, level, previousDay, FIXED_DAYS);
  const nextSeason = seasonAt(level, day).index;
  if (nextSeason > seasonIndex) {
    const grants = nextSeason - seasonIndex;
    care += grants * 2;
    seasonIndex = nextSeason;
    setMessage(`${seasonAt(level, day).name} begins. +${grants * 2} care points for the changing conditions.`);
  }
  recordHistory();
  if (state.R < 0.5 || state.H < 0.25) {
    finish(false, true);
    return;
  }
  if (day >= level.duration) finish(targetsMet(state, level.targets));
}

function drawHabitat() {
  const { width: w, height: h } = habitat;
  const season = seasonAt(level, day).index;
  const palettes = [
    ['#122820', '#091510', '#183c28'],
    ['#1c3323', '#101a10', '#2d4826'],
    ['#30261b', '#17150f', '#493923'],
    ['#17212b', '#0b1219', '#28333a'],
  ];
  const palette = palettes[season];
  const sky = hctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, palette[0]);
  sky.addColorStop(0.72, palette[1]);
  sky.addColorStop(1, palette[2]);
  hctx.fillStyle = sky;
  hctx.fillRect(0, 0, w, h);

  const sunX = w * (0.34 + 0.56 * (day / level.duration));
  const sunY = h * (0.2 - 0.04 * Math.sin((day / level.duration) * Math.PI));
  hctx.fillStyle = season === 3 ? 'rgba(205, 222, 231, 0.65)' : 'rgba(244, 211, 133, 0.7)';
  hctx.beginPath(); hctx.arc(sunX, sunY, Math.max(12, h * 0.035), 0, Math.PI * 2); hctx.fill();

  hctx.fillStyle = 'rgba(7, 17, 15, 0.34)';
  hctx.beginPath();
  hctx.moveTo(0, h * 0.65);
  for (let x = 0; x <= w; x += Math.max(30, w / 12)) {
    hctx.lineTo(x, h * (0.51 + 0.06 * Math.sin(x * 0.014 + 1.5)));
  }
  hctx.lineTo(w, h); hctx.lineTo(0, h); hctx.closePath(); hctx.fill();

  const ground = h * 0.66;
  hctx.fillStyle = season === 3 ? '#1c2b28' : '#173425';
  hctx.fillRect(0, ground, w, h - ground);
  hctx.fillStyle = 'rgba(120, 185, 208, 0.14)';
  hctx.beginPath(); hctx.ellipse(w * 0.73, h * 0.89, w * 0.18, h * 0.045, 0, 0, Math.PI * 2); hctx.fill();

  const vegetationRatio = Math.min(1.35, state.R / 80);
  for (const blade of grass) {
    const x = blade.x * w;
    const y = ground + blade.y * (h - ground);
    const height = (8 + 24 * blade.height) * vegetationRatio * Math.min(1.3, h / 450);
    hctx.strokeStyle = `rgba(122, 215, 162, ${0.22 + blade.height * 0.4})`;
    hctx.lineWidth = 1.2;
    hctx.beginPath(); hctx.moveTo(x, y); hctx.quadraticCurveTo(x + blade.lean * 8, y - height * 0.55, x + blade.lean * 13, y - height); hctx.stroke();
  }

  const grazerCount = state.H > 0.2 ? Math.min(grazerSpots.length, Math.ceil(state.H / 2)) : 0;
  for (let i = 0; i < grazerCount; i += 1) {
    const spot = grazerSpots[i];
    const bob = reducedMotion ? 0 : Math.sin(visualTime * 1.4 + spot.phase) * 2;
    drawGrazer(spot.x * w, ground + 20 + spot.y * (h - ground - 32) + bob, 0.72 + spot.y * 0.35, spot.flip);
  }
  const predatorCount = state.P > 0.1 ? Math.min(predatorSpots.length, Math.ceil(state.P)) : 0;
  for (let i = 0; i < predatorCount; i += 1) {
    const spot = predatorSpots[i];
    const drift = reducedMotion ? 0 : Math.sin(visualTime * 0.45 + spot.phase) * 5;
    drawPredator(spot.x * w + drift, ground + 35 + spot.y * (h - ground - 45), 0.78 + spot.y * 0.35, spot.flip);
  }
}

function drawGrazer(x, y, scale, flip) {
  hctx.save();
  hctx.translate(x, y);
  hctx.scale(flip ? -scale : scale, scale);
  hctx.fillStyle = '#f0c56c';
  hctx.beginPath(); hctx.ellipse(0, 0, 8, 5, 0, 0, Math.PI * 2); hctx.fill();
  hctx.beginPath(); hctx.arc(7, -4, 3.6, 0, Math.PI * 2); hctx.fill();
  hctx.beginPath(); hctx.ellipse(8, -10, 1.4, 5, -0.25, 0, Math.PI * 2); hctx.fill();
  hctx.beginPath(); hctx.ellipse(5, -10, 1.3, 4.5, 0.3, 0, Math.PI * 2); hctx.fill();
  hctx.strokeStyle = '#f0c56c'; hctx.lineWidth = 1.5;
  hctx.beginPath(); hctx.moveTo(-4, 3); hctx.lineTo(-4, 8); hctx.moveTo(4, 3); hctx.lineTo(4, 8); hctx.stroke();
  hctx.restore();
}

function drawPredator(x, y, scale, flip) {
  hctx.save();
  hctx.translate(x, y);
  hctx.scale(flip ? -scale : scale, scale);
  hctx.fillStyle = '#ed907d';
  hctx.beginPath(); hctx.ellipse(0, 0, 10, 4.5, 0, 0, Math.PI * 2); hctx.fill();
  hctx.beginPath(); hctx.moveTo(7, -3); hctx.lineTo(12, -8); hctx.lineTo(15, -3); hctx.closePath(); hctx.fill();
  hctx.beginPath(); hctx.moveTo(-8, -1); hctx.quadraticCurveTo(-18, -10, -20, -3); hctx.quadraticCurveTo(-14, 2, -8, 2); hctx.fill();
  hctx.strokeStyle = '#ed907d'; hctx.lineWidth = 1.5;
  hctx.beginPath(); hctx.moveTo(-5, 3); hctx.lineTo(-5, 8); hctx.moveTo(5, 3); hctx.lineTo(5, 8); hctx.stroke();
  hctx.restore();
}

function drawChart() {
  const { width: w, height: h } = chart;
  cctx.clearRect(0, 0, w, h);
  const margin = { left: 40, right: 16, top: 12, bottom: 24 };
  const plotW = Math.max(1, w - margin.left - margin.right);
  const plotH = Math.max(1, h - margin.top - margin.bottom);
  const keys = ['R', 'H', 'P'];
  let yMax = 2;
  for (const item of history) {
    for (const key of keys) yMax = Math.max(yMax, item[key] / level.targets[key]);
  }
  yMax = Math.ceil(yMax * 2) / 2;
  const x = (d)a=> margin.left + (d / level.duration) * plotW;
  const y = (value)a=> margin.top + plotH - (value / yMax) * plotH;

  cctx.font = '10px ui-monospace, monospace';
  cctx.fillStyle = '#92a89b';
  cctx.textAlign = 'right';
  for (let tick = 0; tick <= yMax; tick += yMax > 3 ? 1 : 0.5) {
    cctx.fillText(`${tick.toFixed(tick % 1 ? 1 : 0)}×`, margin.left - 7, y(tick) + 3);
    cctx.strokeStyle = tick === 1 ? 'rgba(122, 215, 162, 0.32)' : 'rgba(146, 168, 155, 0.1)';
    cctx.setLineDash(tick === 1 ? [4, 5] : []);
    cctx.beginPath(); cctx.moveTo(margin.left, y(tick)); cctx.lineTo(w - margin.right, y(tick)); cctx.stroke();
  }
  cctx.setLineDash([]);
  cctx.textAlign = 'left';
  cctx.fillText('0', x(0), h - 7);
  cctx.textAlign = 'center';
  cctx.fillText(`Day ${Math.round(level.duration / 2)}`, x(level.duration / 2), h - 7);
  cctx.textAlign = 'right';
  cctx.fillText(`Day ${level.duration}`, x(level.duration), h - 7);

  const colors = { R: '#7ad7a2', H: '#f0c56c', P: '#ed907d' };
  for (const key of keys) {
    cctx.strokeStyle = colors[key];
    cctx.lineWidth = 1.6;
    cctx.beginPath();
    history.forEach((item, index) => {
      const px = x(item.day);
      const py = y(item[key] / level.targets[key]);
      if (index === 0) cctx.moveTo(px, py);
      else cctx.lineTo(px, py);
    });
    cctx.stroke();
  }
}

function frame(now) {
  const elapsed = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (running && !complete) {
    visualTime += elapsed;
    accumulator += elapsed * DAYS_PER_SECOND * speed;
    while (accumulator >= FIXED_DAYS && !complete) {
      advanceSimulation();
      accumulator -= FIXED_DAYS;
    }
  }
  if (now - lastUiUpdate > 100) {
    updateUi();
    lastUiUpdate = now;
  }
  drawHabitat();
  drawChart();
  requestAnimationFrame(frame);
}

ui.play.addEventListener('click', togglePlay);
ui.restart.addEventListener('click', () => loadLevel(levelIndex));
ui['result-button'].addEventListener('click', () => {
  if (!lastWin) loadLevel(levelIndex);
  else if (levelIndex === LEVELS.length - 1) loadLevel(0);
  else loadLevel(levelIndex + 1);
});
for (const button of actionButtons) button.addEventListener('click', () => performAction(button.dataset.action));
for (const button of speedButtons) {
  button.addEventListener('click', () => {
    speed = Number(button.dataset.speed);
    for (const item of speedButtons) item.classList.toggle('active', item === button);
  });
}
document.addEventListener('keydown', (event) => {
  if (event.code === 'Space' && !event.target.matches('button, input, select, textarea')) {
    event.preventDefault();
    togglePlay();
  }
});

loadLevel(0);
requestAnimationFrame(frame);
