(function () {
  const C = true;
  const D = false;

  /** Each strategy picks a move from its own history and the opponent's. */
  const STRATEGIES = [
    { key: 'tft', name: 'Tit for Tat', desc: 'Cooperate first, then copy', color: '--c3', move: (me, op) => (op.length ? op[op.length - 1] : C) },
    { key: 'alld', name: 'Always Defect', desc: 'Never cooperate', color: '--c5', move: () => D },
    { key: 'allc', name: 'Always Cooperate', desc: 'Unconditional trust', color: '--c1', move: () => C },
    { key: 'grim', name: 'Grudger', desc: 'Cooperate until betrayed once', color: '--c4', move: (me, op) => !op.includes(D) },
    { key: 'tf2t', name: 'Tit for Two Tats', desc: 'Retaliate only after two defections', color: '--c6', move: (me, op) => !(op.length >= 2 && !op[op.length - 1] && !op[op.length - 2]) },
    { key: 'pavlov', name: 'Pavlov', desc: 'Win-stay, lose-shift', color: '--c2', move: (me, op) => (me.length ? me[me.length - 1] === op[op.length - 1] : C) },
    { key: 'random', name: 'Random', desc: 'Coin flip', color: '--c7', move: () => Math.random() < 0.5 },
  ];
  STRATEGIES.forEach((s) => {
    s.colorValue = Lab.color(s.color);
  });

  const chart = Lab.canvas(document.getElementById('chart'));
  const noise = Lab.slider('noise', recompute, (v) => `${(v * 100).toFixed(1)}%`);
  const rounds = Lab.slider('rounds', recompute, (v) => String(v));
  const mutation = Lab.slider('mutation', null, (v) => `${(v * 100).toFixed(1)}%`);
  const speed = Lab.slider('speed', null, (v) => String(v));
  const payoffInputs = ['T', 'R', 'P', 'S'].map((id) => document.getElementById(id));
  const HISTORY = 400;
  const MATCHES_PER_PAIR = 12;

  let payoff = null; // payoff[i][j]: average score of i against j per round
  let coop = null; // coop[i][j]: how often i cooperates against j
  let shares = [];
  let history = [];
  let generation = 0;
  let accumulator = 0;

  const list = document.getElementById('strategies');
  list.innerHTML = STRATEGIES.map(
    (s, i) => `
      <label class="strategy">
        <input type="checkbox" data-i="${i}" ${s.key === 'random' ? '' : 'checked'} />
        <span><span class="swatch" style="background:${s.colorValue}"></span>${s.name}<small>${s.desc}</small></span>
        <span class="share" id="share-${i}"></span>
      </label>`,
  ).join('');

  function payoffs() {
    const [T, R, P, S] = payoffInputs.map((el) => Number(el.value));
    const warn = document.getElementById('warn');
    if (!(T > R && R > P && P > S)) warn.textContent = 'Not a prisoner’s dilemma: needs T > R > P > S.';
    else if (!(2 * R > T + S)) warn.textContent = 'Taking turns exploiting beats cooperating: 2R ≤ T + S.';
    else warn.textContent = '';
    return { T, R, P, S };
  }

  function play(a, b, p) {
    const ha = [];
    const hb = [];
    let sa = 0;
    let ca = 0;
    for (let r = 0; r < rounds.value; r += 1) {
      let ma = a.move(ha, hb);
      let mb = b.move(hb, ha);
      if (Math.random() < noise.value) ma = !ma;
      if (Math.random() < noise.value) mb = !mb;
      sa += ma ? (mb ? p.R : p.S) : mb ? p.T : p.P;
      if (ma) ca += 1;
      ha.push(ma);
      hb.push(mb);
    }
    return { score: sa / rounds.value, coop: ca / rounds.value };
  }

  /** Average match results for every ordered pair of strategies. */
  function recompute() {
    const p = payoffs();
    const n = STRATEGIES.length;
    payoff = Array.from({ length: n }, () => new Array(n).fill(0));
    coop = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) {
        for (let m = 0; m < MATCHES_PER_PAIR; m += 1) {
          const result = play(STRATEGIES[i], STRATEGIES[j], p);
          payoff[i][j] += result.score / MATCHES_PER_PAIR;
          coop[i][j] += result.coop / MATCHES_PER_PAIR;
        }
      }
    }
  }

  function reset() {
    const enabled = [...list.querySelectorAll('input')].map((el) => el.checked);
    const count = enabled.filter(Boolean).length || 1;
    shares = enabled.map((on) => (on ? 1 / count : 0));
    history = [shares.slice()];
    generation = 0;
  }

  function fitness() {
    const p = payoffs();
    const offset = Math.max(0, -Math.min(p.T, p.R, p.P, p.S)); // keep fitness positive
    return shares.map((_, i) => shares.reduce((sum, xj, j) => sum + xj * payoff[i][j], 0) + offset);
  }

  function evolve() {
    const f = fitness();
    const mean = shares.reduce((sum, x, i) => sum + x * f[i], 0) || 1;
    const mu = mutation.value;
    const n = shares.length;
    shares = shares.map((x, i) => (1 - mu) * ((x * f[i]) / mean) + mu / n);
    const total = shares.reduce((a, b) => a + b, 0);
    shares = shares.map((x) => x / total);
    generation += 1;
    history.push(shares.slice());
    if (history.length > HISTORY) history.shift();
  }

  function draw() {
    const { ctx, width: w, height: h } = chart;
    const pad = 30;
    ctx.clearRect(0, 0, w, h);
    const n = history.length;
    if (n < 2) return;
    const x = (k) => pad + (k / (HISTORY - 1)) * (w - pad - 10);
    const y = (v) => h - pad - v * (h - pad - 10);

    // Stacked areas, bottom to top.
    const base = new Array(n).fill(0);
    STRATEGIES.forEach((s, i) => {
      ctx.fillStyle = s.colorValue;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      for (let k = 0; k < n; k += 1) ctx.lineTo(x(k), y(base[k] + history[k][i]));
      for (let k = n - 1; k >= 0; k -= 1) ctx.lineTo(x(k), y(base[k]));
      ctx.closePath();
      ctx.fill();
      for (let k = 0; k < n; k += 1) base[k] += history[k][i];
    });
    ctx.globalAlpha = 1;
    ctx.strokeStyle = Lab.color('--border');
    ctx.strokeRect(pad, 10, w - pad - 10, h - pad - 10);
    ctx.fillStyle = Lab.color('--muted');
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillText('100%', 0, 18);
    ctx.fillText('0', 16, h - pad);
    const label = `generation ${generation} →`;
    ctx.fillText(label, w - 10 - ctx.measureText(label).width, h - 9);
  }

  function summarize() {
    STRATEGIES.forEach((_, i) => {
      document.getElementById(`share-${i}`).textContent = `${(shares[i] * 100).toFixed(1)}%`;
    });
    let cooperation = 0;
    shares.forEach((xi, i) => shares.forEach((xj, j) => (cooperation += xi * xj * coop[i][j])));
    const leader = shares.indexOf(Math.max(...shares));
    document.getElementById('summary').innerHTML =
      `Leading: <strong style="color:${STRATEGIES[leader].colorValue}">${STRATEGIES[leader].name}</strong> ` +
      `(${(shares[leader] * 100).toFixed(0)}%) · cooperation in play: <strong>${(cooperation * 100).toFixed(0)}%</strong>`;
  }

  const animation = Lab.loop((dt) => {
    accumulator += dt * speed.value;
    while (accumulator >= 1) {
      accumulator -= 1;
      evolve();
    }
    draw();
    summarize();
  });

  Lab.playButton(document.getElementById('play'), animation);
  document.getElementById('step').addEventListener('click', () => {
    evolve();
  });
  document.getElementById('reset').addEventListener('click', reset);
  list.addEventListener('change', reset);
  payoffInputs.forEach((el) => el.addEventListener('change', recompute));

  recompute();
  reset();
})();
