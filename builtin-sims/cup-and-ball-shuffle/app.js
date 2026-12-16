/* Cups & Ball — UI, animation and input. All rules live in rules.js. */
(() => {
  'use strict';

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const screens = { menu: $('menu'), game: $('game'), result: $('result') };
  const board = $('board');
  const tableEl = $('table');
  const ballEl = $('ball');
  const statusEl = $('status');
  const chips = {
    level: $('chip-level'),
    score: $('chip-score'),
    streak: $('chip-streak'),
    lives: $('chip-lives'),
  };

  // ---------- helpers ----------
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dur = (ms) => Math.max(80, Math.round(ms * (reduceMotion ? 0.35 : 1)));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const easeInOut = (p) => (p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) * (1 - p));
  const easeOut = (p) => 1 - (1 - p) * (1 - p);
  // Haptics only after a real user gesture — Chrome logs an error otherwise.
  let userGestured = false;
  document.addEventListener('pointerdown', () => { userGestured = true; }, { once: true, capture: true });
  document.addEventListener('keydown', () => { userGestured = true; }, { once: true, capture: true });
  const buzz = (pattern) => {
    if (!userGestured) return;
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (_) { /* never throws in the sandbox */ }
  };

  function mulberry32(seed) {
    let t = seed >>> 0;
    return () => {
      t += 0x6d2b79f5;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  function freshSeed() {
    try {
      const a = new Uint32Array(1);
      crypto.getRandomValues(a);
      return a[0];
    } catch (_) {
      return (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0;
    }
  }

  let guessResolve = null;

  function tween(ms, frame, alive) {
    return new Promise((res) => {
      const t0 = performance.now();
      function step(t) {
        if (alive && !alive()) { res(); return; }
        const p = Math.min(1, (t - t0) / ms);
        frame(p);
        if (p < 1) requestAnimationFrame(step);
        else res();
      }
      requestAnimationFrame(step);
    });
  }

  // ---------- sound ----------
  const audio = { ctx: null, muted: false };
  const soundBtns = [$('btn-sound-menu'), $('btn-sound-hud')];

  function ensureAudio() {
    if (!audio.ctx) {
      try {
        audio.ctx = new (window.AudioContext || window.webkitAudioContext)();
      } catch (_) { /* no webaudio */ }
    }
    if (audio.ctx && audio.ctx.state === 'suspended') audio.ctx.resume();
  }

  function tone(freq, at, len, type, vol) {
    if (audio.muted || !audio.ctx) return;
    const osc = audio.ctx.createOscillator();
    const gain = audio.ctx.createGain();
    const t0 = audio.ctx.currentTime + at;
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
    osc.connect(gain).connect(audio.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + len + 0.05);
  }

  const sfx = {
    drop() { tone(120, 0, 0.16, 'square', 0.05); tone(58, 0.02, 0.2, 'sine', 0.07); },
    tick() { tone(660, 0, 0.045, 'triangle', 0.028); },
    lift() { tone(420, 0, 0.06, 'triangle', 0.025); },
    good() { tone(660, 0, 0.12, 'sine', 0.06); tone(990, 0.1, 0.16, 'sine', 0.06); },
    bad() { tone(220, 0, 0.18, 'sawtooth', 0.045); tone(160, 0.11, 0.24, 'sawtooth', 0.045); },
  };

  function setSoundUI() {
    for (const btn of soundBtns) {
      btn.textContent = btn.id === 'btn-sound-menu'
        ? `Sound ${audio.muted ? 'off' : 'on'}`
        : (audio.muted ? '🔇' : '🔊');
      btn.setAttribute('aria-pressed', String(audio.muted));
    }
  }

  function toggleSound() {
    ensureAudio();
    audio.muted = !audio.muted;
    setSoundUI();
  }

  // ---------- state ----------
  const S = {
    screen: 'menu',
    phase: 'idle',
    token: 0,
    level: 1,
    startLevel: 1,
    score: 0,
    streak: 0,
    bestStreak: 0,
    lives: 3,
    ballPos: 0,
  };
  const slots = []; // slots[pos] -> cup object, cup.pos === pos
  let L = null; // layout metrics

  // ---------- cups and layout ----------
  function buildCups(n) {
    for (const c of slots) c.el.remove();
    slots.length = 0;
    for (let i = 0; i < n; i++) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'cup';
      el.disabled = true;
      el.setAttribute('aria-label', `Cup ${i + 1}`);
      el.innerHTML = '<span class="cup-shadow"></span><span class="cup-body"></span><span class="cup-rim"></span>';
      const cup = { el, pos: i, x: 0, y: 0, yFrac: 0 };
      el.addEventListener('click', () => pick(cup.pos));
      board.appendChild(el);
      slots.push(cup);
    }
  }

  function measure() {
    const w = board.clientWidth;
    const h = board.clientHeight;
    const cups = slots.length;
    const pad = Math.max(8, Math.min(16, Math.round(w * 0.04)));
    const step = cups ? (w - pad * 2) / cups : w;
    // Cups fill most of the board width (cap scales down as the cup count
    // grows). The raised cups reach about 2.4 x cupH above the table, so they
    // must stay inside the board.
    const maxCupH = Math.max(56, Math.floor((h - 16) / 3.6));
    const cupH = Math.min(step * 0.96 * 1.22, 188, maxCupH);
    const cupW = Math.min(step * 0.96, 148, Math.round(cupH * 0.82));
    const tableY = Math.round(h / 2 + cupH / 2); // cup row centred vertically
    const ballD = Math.max(15, Math.round(cupW * 0.38));
    L = {
      xs: slots.map((_, i) => pad + i * step + (step - cupW) / 2),
      cupW: Math.round(cupW),
      cupH: Math.round(cupH),
      baseY: tableY - Math.round(cupH),
      raiseY: tableY - Math.round(cupH * 2.3),
      ballD,
      restY: tableY - ballD - 2,
      lift: Math.round(cupH * 0.95),
    };
    tableEl.style.top = `${tableY}px`;
  }

  function styleCups() {
    for (const c of slots) {
      c.el.style.width = `${L.cupW}px`;
      c.el.style.height = `${L.cupH}px`;
    }
    ballEl.style.width = `${L.ballD}px`;
    ballEl.style.height = `${L.ballD}px`;
  }

  function setCup(c, x, y) {
    c.x = x;
    c.y = y;
    c.yFrac = (y - L.baseY) / L.cupH;
    c.el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    c.el.classList.toggle('lifted', y < L.baseY - 6);
  }

  function setBall(x, y) {
    ballEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }

  function placeBallAtRest() {
    setBall(L.xs[S.ballPos] + (L.cupW - L.ballD) / 2, L.restY);
  }

  /* Ball rides inside the cup that holds it (so it stays hidden). */
  function placeBallWith(c) {
    setBall(c.x + (L.cupW - L.ballD) / 2, c.y + L.cupH - L.ballD + 5);
  }

  /* Only the ball's cup is lifted; the ball sits centred on the table under it. */
  function renderRaised() {
    for (const c of slots) setCup(c, L.xs[c.pos], c.pos === S.ballPos ? L.raiseY : L.baseY);
    placeBallAtRest();
  }

  function popBall() {
    const i = ballEl.firstElementChild;
    i.classList.remove('pop');
    void i.offsetWidth;
    i.classList.add('pop');
  }

  // ---------- HUD ----------
  function status(text, tone) {
    statusEl.textContent = text;
    if (tone) statusEl.dataset.tone = tone;
    else delete statusEl.dataset.tone;
  }

  function setChips() {
    chips.level.textContent = `Lv ${S.level}`;
    chips.score.textContent = `Score ${S.score}`;
    chips.streak.textContent = `Streak ${S.streak}`;
    const dots = chips.lives.children;
    for (let i = 0; i < dots.length; i++) dots[i].classList.toggle('lost', i >= S.lives);
  }

  function lockCups() {
    for (const c of slots) {
      c.el.disabled = true;
      c.el.classList.remove('ready');
    }
  }

  // ---------- screens ----------
  function showScreen(name) {
    for (const [key, el] of Object.entries(screens)) {
      const on = key === name;
      el.classList.toggle('off', !on);
      el.setAttribute('aria-hidden', String(!on));
    }
  }

  function goMenu() {
    S.token += 1;
    S.phase = 'idle';
    S.screen = 'menu';
    showScreen('menu');
  }

  function startGame(level) {
    ensureAudio();
    S.level = level;
    S.startLevel = level;
    S.score = 0;
    S.streak = 0;
    S.bestStreak = 0;
    S.lives = 3;
    S.screen = 'game';
    showScreen('game');
    runRound();
  }

  function showResult() {
    $('res-score').textContent = S.score;
    $('res-streak').textContent = S.bestStreak;
    $('res-level').textContent = S.level;
    S.phase = 'idle';
    S.screen = 'result';
    showScreen('result');
  }

  // ---------- animation ----------
  async function fakeOutAnim(pos, alive) {
    const c = slots[pos];
    sfx.lift();
    const up = L.cupH * 0.22;
    await tween(dur(190), (p) => setCup(c, L.xs[pos], L.baseY - up * easeOut(p)));
    if (!alive()) return;
    await sleep(dur(240));
    if (!alive()) return;
    await tween(dur(190), (p) => setCup(c, L.xs[pos], L.baseY - up * (1 - easeOut(p))));
  }

  async function doSwap(pair, ms, alive) {
    const { a, b } = pair;
    const A = slots[a];
    const B = slots[b];
    const aFirst = a < b;
    const over = aFirst ? A : B;
    const under = aFirst ? B : A;
    const ax0 = L.xs[a];
    const bx0 = L.xs[b];
    // non-adjacent cups sail on a higher arc than neighbours
    const arcH = L.cupH * Math.min(1.3, 0.62 + 0.22 * (Math.abs(b - a) - 1));
    const dipH = L.cupH * 0.16; // cup sliding under
    over.el.style.zIndex = '5';
    under.el.style.zIndex = '3';
    const holder = S.ballPos === a ? A : S.ballPos === b ? B : null;
    sfx.tick();
    await tween(ms, (p) => {
      const e = easeInOut(p);
      const s = Math.sin(Math.PI * p);
      setCup(A, ax0 + (L.xs[b] - ax0) * e, L.baseY + (aFirst ? -arcH * s : dipH * s));
      setCup(B, bx0 + (L.xs[a] - bx0) * e, L.baseY + (aFirst ? dipH * s : -arcH * s));
      if (holder) placeBallWith(holder);
    });
    over.el.style.zIndex = '2';
    under.el.style.zIndex = '2';
    // commit the trade
    slots[a] = B;
    slots[b] = A;
    A.pos = b;
    B.pos = a;
    if (S.ballPos === a) S.ballPos = b;
    else if (S.ballPos === b) S.ballPos = a;
    if (holder) placeBallAtRest();
  }

  async function liftCup(pos, ms, alive) {
    const c = slots[pos];
    sfx.lift();
    await tween(ms, (p) => setCup(c, L.xs[pos], L.baseY - L.lift * easeOut(p)));
  }

  // ---------- round ----------
  async function runRound() {
    const token = ++S.token;
    const alive = () => S.token === token && S.screen === 'game';
    const cfg = Rules.levelSettings(S.level);
    if (slots.length !== cfg.cups) buildCups(cfg.cups);
    measure();
    styleCups();

    const rng = mulberry32(freshSeed());
    S.ballPos = Rules.pickBall(cfg.cups, rng);

    S.phase = 'intro';
    lockCups();
    setChips();
    ballEl.style.opacity = '1';
    popBall();
    renderRaised();
    status(`Level ${S.level} — watch the ball`);
    await sleep(dur(800));
    if (!alive()) return;

    // lower the ball's cup over the ball
    sfx.drop();
    buzz(15);
    const held = slots[S.ballPos];
    await tween(dur(430), (p) => setCup(held, L.xs[held.pos], L.raiseY + (L.baseY - L.raiseY) * easeOut(p)));
    if (!alive()) return;

    // shuffle
    S.phase = 'shuffle';
    status('Follow the ball…');
    const swaps = Rules.makeSwaps(cfg.swaps, cfg.cups, rng, S.level);
    const fo = Rules.fakeOut(S.level, cfg.cups, swaps, S.ballPos, rng);
    for (let i = 0; i < swaps.length; i++) {
      if (fo && i === fo.after) {
        await fakeOutAnim(fo.cup, alive);
        if (!alive()) return;
      }
      await doSwap(swaps[i], dur(cfg.swapMs), alive);
      if (!alive()) return;
      await sleep(dur(40));
      if (!alive()) return;
    }

    // guess
    S.phase = 'guess';
    for (const c of slots) {
      c.el.disabled = false;
      c.el.classList.add('ready');
    }
    status('Where is the ball? Tap a cup.');
    const guess = await new Promise((res) => { guessResolve = res; });
    guessResolve = null;
    if (!alive()) return;
    await resolveGuess(guess, alive);
  }

  async function resolveGuess(guess, alive) {
    const win = Rules.isCorrect(guess, S.ballPos);
    lockCups();
    await liftCup(guess, dur(300), alive);
    if (!alive()) return;
    if (win) {
      popBall();
      sfx.good();
      buzz(30);
      S.score += 1;
      S.streak += 1;
      S.bestStreak = Math.max(S.bestStreak, S.streak);
      setChips();
      status(`Correct! Streak ×${S.streak}`, 'good');
      await sleep(dur(950));
      if (!alive()) return;
      S.level += 1;
      runRound();
    } else {
      S.lives -= 1;
      S.streak = 0;
      setChips();
      sfx.bad();
      buzz([60, 50, 60]);
      status(`Empty — that was cup ${guess + 1}`, 'bad');
      await sleep(dur(420));
      if (!alive()) return;
      await liftCup(S.ballPos, dur(300), alive);
      if (!alive()) return;
      popBall();
      status(`The ball was under cup ${S.ballPos + 1}`, 'bad');
      await sleep(dur(1200));
      if (!alive()) return;
      if (S.lives <= 0) showResult();
      else runRound();
    }
  }

  // ---------- input ----------
  function pick(pos) {
    if (S.phase !== 'guess' || !guessResolve) return;
    S.phase = 'reveal';
    const res = guessResolve;
    guessResolve = null;
    res(pos);
  }

  document.addEventListener('keydown', (ev) => {
    if (S.screen !== 'game' || S.phase !== 'guess') return;
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
      ev.preventDefault();
      const n = slots.length;
      const cur = slots.findIndex((c) => c.el === document.activeElement);
      const next = cur < 0 ? 0 : (cur + (ev.key === 'ArrowRight' ? 1 : n - 1)) % n;
      slots[next].el.focus();
    } else if (ev.key >= '1' && ev.key <= '9') {
      const i = Number(ev.key) - 1;
      if (i < slots.length) pick(i);
    }
  });

  document.addEventListener('pointerdown', ensureAudio, { once: true });

  // keep the settled layout intact when the window is resized
  window.addEventListener('resize', () => {
    if (!L || S.screen !== 'game' || S.phase === 'shuffle' || S.phase === 'intro') return;
    const wasRaised = slots.length && slots[0].yFrac < -1;
    measure();
    styleCups();
    if (wasRaised) renderRaised();
    else {
      for (const c of slots) setCup(c, L.xs[c.pos], L.baseY + c.yFrac * L.cupH);
      placeBallAtRest();
    }
  });

  $('btn-easy').addEventListener('click', () => startGame(1));
  $('btn-hard').addEventListener('click', () => startGame(5));
  $('btn-menu').addEventListener('click', goMenu);
  $('btn-again').addEventListener('click', () => startGame(S.startLevel));
  $('btn-result-menu').addEventListener('click', goMenu);
  for (const btn of soundBtns) btn.addEventListener('click', toggleSound);
  setSoundUI();
})();
