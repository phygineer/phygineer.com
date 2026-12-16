/* Graph Sniper: game loop, rendering and UI. Depends on levels.js (window.GraphSniper). */
(function () {
  'use strict';

  const { FAMILIES, LEVELS, targetsFor, randomLevel, round, num } = window.GraphSniper;

  const VIEW = { xmin: -10, xmax: 10, ymin: -10, ymax: 10 };
  const HIT_TOLERANCE = 0.25;
  const STORE_KEY = 'graph-sniper-progress-v1';
  const compactQuery = window.matchMedia ? window.matchMedia('(max-width: 700px), (max-height: 560px)') : null;
  const isCompact = () => Boolean(compactQuery && compactQuery.matches);
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const $ = (id) => document.getElementById(id);
  const el = {
    board: $('board'), wrap: document.querySelector('.board-wrap'), banner: $('banner'), status: $('status'),
    levelTitle: $('levelTitle'), levelBrief: $('levelBrief'), familyName: $('familyName'), scopeChip: $('scopeChip'),
    formula: $('formula'), liveFormula: $('liveFormula'), sliders: $('sliders'), tipText: $('tipText'),
    paramTabs: $('paramTabs'),
    fireBtn: $('fireBtn'), hintBtn: $('hintBtn'), resetBtn: $('resetBtn'), coordsToggle: $('coordsToggle'),
    hudLevel: $('hudLevel'), hudShots: $('hudShots'), hudStars: $('hudStars'),
    menu: $('menu'), menuBtn: $('menuBtn'), closeMenu: $('closeMenu'), levelGrid: $('levelGrid'),
    practiceBtn: $('practiceBtn'), resetProgress: $('resetProgress'),
    result: $('result'), resultTitle: $('resultTitle'), resultStars: $('resultStars'), resultText: $('resultText'),
    retryBtn: $('retryBtn'), nextBtn: $('nextBtn'),
  };
  const ctx = el.board.getContext('2d');

  /* ---------- progress (storage may be blocked in a sandboxed frame) ---------- */
  const memoryStore = {};
  const storage = {
    get() {
      try {
        return JSON.parse(window.localStorage.getItem(STORE_KEY) || '{}') || {};
      } catch (_) {
        return { ...memoryStore };
      }
    },
    set(value) {
      Object.keys(memoryStore).forEach((k) => delete memoryStore[k]);
      Object.assign(memoryStore, value);
      try {
        window.localStorage.setItem(STORE_KEY, JSON.stringify(value));
      } catch (_) { /* opaque origin: keep progress in memory for this visit */ }
    },
  };
  let progress = storage.get();

  /* ---------- state ---------- */
  const state = {
    levelIndex: 0,
    level: null,
    targets: [],
    params: {},
    locked: new Set(),
    shots: 0,
    hints: 0,
    ghost: null,
    shot: null, // { params, bulletX, results: [bool], revealed: [bool] }
    animating: false,
    cleared: false,
    activeParam: '',
    practiceCount: 0,
    bannerTimer: 0,
  };

  const family = () => FAMILIES[state.level.family];
  const evalAt = (params, x) => family().f(params, x);
  const scopeX = () => VIEW.xmin + state.level.scope * (VIEW.xmax - VIEW.xmin);

  function isUnlocked(i) {
    return i === 0 || Boolean(progress[LEVELS[i - 1].id]);
  }

  function totalStars() {
    return LEVELS.reduce((sum, lv) => sum + (progress[lv.id] || 0), 0);
  }

  /* ---------- level setup ---------- */
  function loadLevel(level, index) {
    el.menu.hidden = true;
    el.result.hidden = true;
    state.level = level;
    state.levelIndex = index;
    state.targets = targetsFor(level);
    state.params = { ...level.start };
    state.locked = new Set();
    state.shots = 0;
    state.hints = 0;
    state.ghost = null;
    state.shot = null;
    state.animating = false;
    state.cleared = false;

    const fam = family();
    el.levelTitle.textContent = level.title;
    el.levelBrief.textContent = level.brief;
    el.familyName.textContent = fam.name;
    el.scopeChip.textContent = `Scope ${Math.round(level.scope * 100)}%`;
    el.formula.textContent = fam.form;
    el.tipText.textContent = fam.tip;
    el.hudLevel.textContent = level.practice ? 'Practice' : `${index + 1} / ${LEVELS.length}`;
    state.activeParam = fam.params[0][0];
    buildSliders();
    setStatus(isCompact() ? level.brief : level.scope < 1
      ? 'Your aim line fades into the fog. Work out the rest from the target coordinates.'
      : 'Aim with the sliders, then press Fire. Watch the curve pass through each target.');
    updateHud();
    draw();
  }

  /** A nudge button steps once on press, then keeps stepping while it is held. */
  function holdToRepeat(button, action) {
    let delay = 0;
    let repeat = 0;
    const stop = () => { clearTimeout(delay); clearInterval(repeat); delay = 0; repeat = 0; };
    button.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      stop();
      action();
      delay = setTimeout(() => { repeat = setInterval(action, 80); }, 380);
    });
    ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach((type) => button.addEventListener(type, stop));
    button.addEventListener('contextmenu', (e) => e.preventDefault());
    // Keyboard presses arrive as clicks with no pointer behind them.
    button.addEventListener('click', (e) => { if (e.detail === 0) action(); });
  }

  function buildSliders() {
    el.sliders.replaceChildren();
    el.paramTabs.replaceChildren();
    for (const [key] of family().params) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'param-tab';
      tab.dataset.key = key;
      tab.setAttribute('role', 'tab');
      tab.addEventListener('click', () => { state.activeParam = key; syncSliders(); });
      el.paramTabs.append(tab);
    }
    for (const [key, label, min, max, step] of family().params) {
      const row = document.createElement('div');
      row.className = 'slider-row';
      row.dataset.key = key;

      const lab = document.createElement('label');
      lab.htmlFor = `p-${key}`;
      lab.textContent = label;

      const val = document.createElement('span');
      val.className = 'val';

      const stepper = document.createElement('div');
      stepper.className = 'stepper';
      const minus = document.createElement('button');
      minus.type = 'button';
      minus.className = 'nudge';
      minus.textContent = '−';
      minus.setAttribute('aria-label', `Decrease ${key}`);
      const input = document.createElement('input');
      input.type = 'range';
      input.id = `p-${key}`;
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(state.params[key]);
      const plus = document.createElement('button');
      plus.type = 'button';
      plus.className = 'nudge';
      plus.textContent = '+';
      plus.setAttribute('aria-label', `Increase ${key}`);

      const set = (v) => {
        if (state.locked.has(key) || state.animating) return;
        state.params[key] = Math.min(max, Math.max(min, round(v, step)));
        state.activeParam = key;
        if (!state.cleared) state.shot = null;
        syncSliders();
        draw();
      };
      input.addEventListener('input', () => set(Number(input.value)));
      holdToRepeat(minus, () => set(state.params[key] - step));
      holdToRepeat(plus, () => set(state.params[key] + step));
      input.addEventListener('focus', () => { state.activeParam = key; syncSliders(); });

      stepper.append(minus, input, plus);
      row.append(lab, val, stepper);
      el.sliders.append(row);
    }
    syncSliders();
  }

  function syncSliders() {
    for (const tab of el.paramTabs.children) {
      const key = tab.dataset.key;
      tab.textContent = `${key} = ${num(state.params[key])}`;
      tab.classList.toggle('active', key === state.activeParam);
      tab.classList.toggle('locked', state.locked.has(key));
      tab.setAttribute('aria-selected', String(key === state.activeParam));
    }
    for (const row of el.sliders.children) {
      const key = row.dataset.key;
      const locked = state.locked.has(key);
      row.classList.toggle('active', key === state.activeParam);
      row.classList.toggle('locked', locked);
      const input = row.querySelector('input');
      input.value = String(state.params[key]);
      input.disabled = locked || state.animating;
      row.querySelectorAll('.nudge').forEach((b) => { b.disabled = locked || state.animating; });
      const val = row.querySelector('.val');
      val.textContent = num(state.params[key]);
      let tag = row.querySelector('.lock-tag');
      if (locked && !tag) {
        tag = document.createElement('span');
        tag.className = 'lock-tag';
        tag.textContent = 'hint';
        row.querySelector('label').append(tag);
      }
    }
    el.liveFormula.textContent = family().pretty(state.params);
    el.fireBtn.disabled = state.animating;
    el.hintBtn.disabled = state.animating || state.cleared;
    el.resetBtn.disabled = state.animating;
  }

  function updateHud() {
    el.hudShots.textContent = String(state.shots);
    el.hudStars.textContent = `${totalStars()} / ${LEVELS.length * 3}`;
  }

  function setStatus(text) {
    el.status.textContent = text;
  }

  function showBanner(text, kind) {
    el.banner.textContent = text;
    el.banner.className = `banner ${kind}`;
    el.banner.hidden = false;
    clearTimeout(state.bannerTimer);
    state.bannerTimer = setTimeout(() => { el.banner.hidden = true; }, 2200);
  }

  /* ---------- firing ---------- */
  function fire() {
    if (state.animating) return;
    if (state.cleared) {
      showResult();
      return;
    }
    state.shots += 1;
    const params = { ...state.params };
    const results = state.targets.map((t) => Math.abs(evalAt(params, t.x) - t.y) <= HIT_TOLERANCE);
    state.shot = { params, bulletX: VIEW.xmin, results, revealed: results.map(() => false) };
    state.animating = true;
    syncSliders();
    updateHud();
    setStatus('Shot away…');

    const duration = reducedMotion ? 250 : 1400;
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 2;
      state.shot.bulletX = VIEW.xmin + eased * (VIEW.xmax - VIEW.xmin);
      state.targets.forEach((target, i) => {
        if (!state.shot.revealed[i] && state.shot.bulletX >= target.x) state.shot.revealed[i] = true;
      });
      draw();
      if (t < 1) requestAnimationFrame(step);
      else finishShot();
    };
    requestAnimationFrame(step);
  }

  function finishShot() {
    const { results, params } = state.shot;
    state.animating = false;
    const hits = results.filter(Boolean).length;
    if (hits === results.length) {
      state.cleared = true;
      const stars = starsEarned();
      if (!state.level.practice && stars > (progress[state.level.id] || 0)) {
        progress = { ...progress, [state.level.id]: stars };
        storage.set(progress);
      }
      showBanner(`All ${results.length} targets hit!`, 'good');
      setStatus(`Clean shot: ${family().pretty(params)}`);
      updateHud();
      syncSliders();
      draw();
      setTimeout(showResult, reducedMotion ? 150 : 650);
      return;
    }
    state.ghost = params;
    const missed = state.targets.filter((_, i) => !results[i]).map((t) => `(${num(t.x)}, ${num(t.y)})`);
    showBanner(`${hits} of ${results.length} hit`, 'bad');
    setStatus(`Missed ${missed.join(', ')}. Your last shot stays on the board as a dashed line.`);
    syncSliders();
    draw();
  }

  function starsEarned() {
    const base = state.shots === 1 ? 3 : state.shots <= 3 ? 2 : 1;
    return Math.max(1, base - state.hints);
  }

  function hint() {
    if (state.animating || state.cleared) return;
    const sol = state.level.solution;
    const open = family().params.map((p) => p[0]).filter((k) => !state.locked.has(k));
    const wrong = open.find((k) => Math.abs(state.params[k] - sol[k]) > 1e-9);
    if (!wrong) {
      setStatus('Your aim already matches the solution. Fire!');
      return;
    }
    state.params[wrong] = sol[wrong];
    state.locked.add(wrong);
    state.hints += 1;
    const nextOpen = family().params.map((p) => p[0]).find((k) => !state.locked.has(k));
    if (nextOpen) state.activeParam = nextOpen;
    setStatus(`Hint: ${wrong} = ${num(sol[wrong])}. It's locked in, and this range now pays at most ${Math.max(1, 3 - state.hints)} star${3 - state.hints === 1 ? '' : 's'}.`);
    syncSliders();
    draw();
  }

  function resetAim() {
    if (state.animating) return;
    for (const key of Object.keys(state.params)) {
      if (!state.locked.has(key)) state.params[key] = state.level.start[key];
    }
    syncSliders();
    draw();
  }

  /* ---------- result + menu ---------- */
  function starMarkup(n) {
    let html = '';
    for (let i = 0; i < 3; i += 1) html += i < n ? '★' : '<span class="off">★</span>';
    return html;
  }

  function showResult() {
    const stars = starsEarned();
    const last = state.levelIndex === LEVELS.length - 1;
    el.resultTitle.textContent = state.level.practice ? 'Practice range cleared' : `${state.level.title} cleared`;
    el.resultStars.innerHTML = starMarkup(stars);
    const shotsText = `${state.shots} shot${state.shots === 1 ? '' : 's'}`;
    const hintText = state.hints ? ` and ${state.hints} hint${state.hints === 1 ? '' : 's'}` : '';
    let text = `Cleared in ${shotsText}${hintText}. ${family().pretty(state.shot.params)}`;
    if (!state.level.practice && last) text += ' That was the final range. Practice ranges are endless.';
    el.resultText.textContent = text;
    el.nextBtn.textContent = state.level.practice || last ? 'New practice range' : 'Next range';
    el.result.hidden = false;
    el.nextBtn.focus();
  }

  function next() {
    el.result.hidden = true;
    if (state.level.practice || state.levelIndex === LEVELS.length - 1) startPractice();
    else loadLevel(LEVELS[state.levelIndex + 1], state.levelIndex + 1);
  }

  function startPractice() {
    state.practiceCount += 1;
    loadLevel(randomLevel(Math.random, state.practiceCount), -1);
  }

  function openMenu() {
    el.levelGrid.replaceChildren();
    LEVELS.forEach((lv, i) => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'level-tile';
      tile.disabled = !isUnlocked(i);
      const stars = progress[lv.id] || 0;
      tile.innerHTML = `<span class="num">RANGE ${String(i + 1).padStart(2, '0')}</span>`
        + `<span class="name"></span><span class="fam"></span>`
        + `<span class="stars">${starMarkup(stars)}</span>`;
      tile.querySelector('.name').textContent = tile.disabled ? 'Locked' : lv.title;
      tile.querySelector('.fam').textContent = FAMILIES[lv.family].name;
      tile.addEventListener('click', () => {
        el.menu.hidden = true;
        loadLevel(lv, i);
      });
      el.levelGrid.append(tile);
    });
    el.menu.hidden = false;
  }

  /* ---------- drawing ---------- */
  let colors = {};
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (name) => cs.getPropertyValue(name).trim();
    colors = {
      bg: v('--surface-2'), text: v('--text'), muted: v('--muted'), grid: v('--grid'),
      gridStrong: v('--grid-strong'), axis: v('--axis'), aim: v('--aim'), target: v('--target'),
      accent: v('--accent'), err: v('--err'), fog: v('--fog'),
    };
  }

  let size = { w: 600, h: 600, dpr: 1 };
  function resize() {
    const rect = el.board.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    size = { w: Math.max(1, rect.width), h: Math.max(1, rect.height), dpr };
    el.board.width = Math.round(size.w * dpr);
    el.board.height = Math.round(size.h * dpr);
    draw();
  }

  const PAD = 26;
  const sx = (x) => PAD + ((x - VIEW.xmin) / (VIEW.xmax - VIEW.xmin)) * (size.w - 2 * PAD);
  const sy = (y) => size.h - PAD - ((y - VIEW.ymin) / (VIEW.ymax - VIEW.ymin)) * (size.h - 2 * PAD);

  function plot(params, x0, x1, style) {
    if (x1 <= x0) return;
    ctx.save();
    ctx.strokeStyle = style.color;
    ctx.lineWidth = style.width;
    ctx.setLineDash(style.dash || []);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    const samples = Math.max(60, Math.round(((x1 - x0) / (VIEW.xmax - VIEW.xmin)) * 900));
    let pen = false;
    for (let i = 0; i <= samples; i += 1) {
      const x = x0 + ((x1 - x0) * i) / samples;
      const y = evalAt(params, x);
      if (!Number.isFinite(y) || Math.abs(y) > 60) { pen = false; continue; }
      if (pen) ctx.lineTo(sx(x), sy(y));
      else { ctx.moveTo(sx(x), sy(y)); pen = true; }
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawGrid() {
    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, size.w, size.h);
    ctx.lineWidth = 1;
    for (let i = VIEW.xmin; i <= VIEW.xmax; i += 1) {
      ctx.strokeStyle = i % 5 === 0 ? colors.gridStrong : colors.grid;
      ctx.beginPath();
      ctx.moveTo(Math.round(sx(i)) + 0.5, sy(VIEW.ymin));
      ctx.lineTo(Math.round(sx(i)) + 0.5, sy(VIEW.ymax));
      ctx.stroke();
    }
    for (let j = VIEW.ymin; j <= VIEW.ymax; j += 1) {
      ctx.strokeStyle = j % 5 === 0 ? colors.gridStrong : colors.grid;
      ctx.beginPath();
      ctx.moveTo(sx(VIEW.xmin), Math.round(sy(j)) + 0.5);
      ctx.lineTo(sx(VIEW.xmax), Math.round(sy(j)) + 0.5);
      ctx.stroke();
    }
    ctx.strokeStyle = colors.axis;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(sx(VIEW.xmin), sy(0));
    ctx.lineTo(sx(VIEW.xmax), sy(0));
    ctx.moveTo(sx(0), sy(VIEW.ymin));
    ctx.lineTo(sx(0), sy(VIEW.ymax));
    ctx.stroke();

    ctx.fillStyle = colors.muted;
    ctx.font = `${size.w < 260 ? 9 : 11}px ${getComputedStyle(document.body).fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const labelStep = size.w < 260 ? 4 : 2;
    for (let i = VIEW.xmin + labelStep; i < VIEW.xmax; i += labelStep) {
      if (i !== 0) ctx.fillText(String(i), sx(i), sy(0) + 4);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let j = VIEW.ymin + labelStep; j < VIEW.ymax; j += labelStep) {
      if (j !== 0) ctx.fillText(String(j), sx(0) - 5, sy(j));
    }
  }

  function drawFog() {
    if (state.level.scope >= 1) return;
    const x = sx(scopeX());
    ctx.save();
    ctx.fillStyle = colors.fog;
    ctx.fillRect(x, sy(VIEW.ymax), sx(VIEW.xmax) - x, sy(VIEW.ymin) - sy(VIEW.ymax));
    ctx.strokeStyle = colors.aim;
    ctx.globalAlpha = 0.6;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(x, sy(VIEW.ymax));
    ctx.lineTo(x, sy(VIEW.ymin));
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = colors.muted;
    ctx.font = `600 11px ${getComputedStyle(document.body).fontFamily}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('OUT OF SCOPE', x + 8, sy(VIEW.ymax) + 8);
    ctx.restore();
  }

  function drawTargets() {
    const showCoords = el.coordsToggle.checked;
    const font = getComputedStyle(document.body).fontFamily;
    state.targets.forEach((t, i) => {
      const x = sx(t.x);
      const y = sy(t.y);
      const shot = state.shot;
      const revealed = shot && shot.revealed[i];
      const hit = revealed && shot.results[i];
      const miss = revealed && !shot.results[i];
      ctx.save();
      if (hit) {
        ctx.fillStyle = colors.accent;
        ctx.beginPath();
        ctx.arc(x, y, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = colors.bg;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(x - 4, y);
        ctx.lineTo(x - 1, y + 3.5);
        ctx.lineTo(x + 4.5, y - 3.5);
        ctx.stroke();
      } else {
        ctx.strokeStyle = miss ? colors.err : colors.target;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x - 14, y); ctx.lineTo(x - 10, y);
        ctx.moveTo(x + 10, y); ctx.lineTo(x + 14, y);
        ctx.moveTo(x, y - 14); ctx.lineTo(x, y - 10);
        ctx.moveTo(x, y + 10); ctx.lineTo(x, y + 14);
        ctx.stroke();
      }
      if (showCoords) {
        const label = `(${num(t.x)}, ${num(t.y)})`;
        ctx.font = `600 ${size.w < 260 ? 10 : 12}px ${font}`;
        const w = ctx.measureText(label).width + 10;
        const right = x + 14 + w < size.w - 4;
        const lx = right ? x + 14 : x - 14 - w;
        const ly = y - 24 < 4 ? y + 12 : y - 24;
        ctx.fillStyle = colors.bg;
        ctx.globalAlpha = 0.85;
        ctx.fillRect(lx, ly, w, 18);
        ctx.globalAlpha = 1;
        ctx.fillStyle = hit ? colors.accent : miss ? colors.err : colors.text;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, lx + 5, ly + 9);
      }
      ctx.restore();
    });
  }

  function draw() {
    if (!state.level) return;
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    drawGrid();
    if (state.ghost && !state.animating) plot(state.ghost, VIEW.xmin, VIEW.xmax, { color: colors.err, width: 2, dash: [6, 6] });
    if (!state.animating && !state.cleared) plot(state.params, VIEW.xmin, scopeX(), { color: colors.aim, width: 3 });
    drawFog();
    if (state.shot && (state.animating || state.cleared)) {
      plot(state.shot.params, VIEW.xmin, state.shot.bulletX, { color: state.cleared ? colors.accent : colors.aim, width: 3.5 });
      if (state.animating) {
        const bx = state.shot.bulletX;
        const by = evalAt(state.shot.params, bx);
        if (Number.isFinite(by) && by >= VIEW.ymin && by <= VIEW.ymax) {
          ctx.save();
          ctx.fillStyle = colors.text;
          ctx.shadowColor = colors.aim;
          ctx.shadowBlur = 14;
          ctx.beginPath();
          ctx.arc(sx(bx), sy(by), 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }
    drawTargets();
  }

  /* ---------- wiring ---------- */
  el.fireBtn.addEventListener('click', fire);
  el.hintBtn.addEventListener('click', hint);
  el.resetBtn.addEventListener('click', resetAim);
  el.coordsToggle.addEventListener('change', draw);
  el.menuBtn.addEventListener('click', openMenu);
  el.closeMenu.addEventListener('click', () => { el.menu.hidden = true; });
  el.practiceBtn.addEventListener('click', () => { el.menu.hidden = true; startPractice(); });
  el.resetProgress.addEventListener('click', () => {
    progress = {};
    storage.set(progress);
    updateHud();
    openMenu();
  });
  el.retryBtn.addEventListener('click', () => {
    el.result.hidden = true;
    loadLevel(state.level, state.levelIndex);
  });
  el.nextBtn.addEventListener('click', next);
  [el.menu, el.result].forEach((overlay) => {
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.hidden = true; });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { el.menu.hidden = true; el.result.hidden = true; return; }
    if (!el.menu.hidden || !el.result.hidden) return;
    const tag = (e.target && e.target.tagName) || '';
    if ((e.key === 'Enter' || e.key === 'f' || e.key === 'F') && tag !== 'BUTTON' && tag !== 'SUMMARY') {
      e.preventDefault();
      fire();
    }
  });

  const mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)');
  if (mq && mq.addEventListener) mq.addEventListener('change', () => { readColors(); draw(); });
  if (compactQuery && compactQuery.addEventListener) compactQuery.addEventListener('change', resize);

  readColors();
  if (window.ResizeObserver) new ResizeObserver(resize).observe(el.wrap);
  window.addEventListener('resize', resize);

  const firstOpen = LEVELS.findIndex((lv, i) => isUnlocked(i) && !progress[lv.id]);
  const startIndex = firstOpen === -1 ? 0 : firstOpen;
  loadLevel(LEVELS[startIndex], startIndex);
  resize();

  // Small hook for automated checks; harmless for players.
  window.__graphSniper = { state, fire, hint, loadLevel, LEVELS };
})();
