(function () {
  const view = Lab.canvas(document.getElementById('view'));
  const { ctx } = view;
  const waveSelect = document.getElementById('wave');
  const showTarget = document.getElementById('target');
  const showCircles = document.getElementById('circles');
  const terms = Lab.slider('terms', updateStats, (v) => String(v));
  const speed = Lab.slider('speed', null, (v) => `${v.toFixed(2)} Hz`);

  const ACCENT = Lab.color('--c1');
  const TRACE = Lab.color('--c2');
  const TARGET = 'rgba(148, 163, 184, 0.45)';

  /** Fourier sine coefficient bₙ of each wave (period 2π, amplitude 1). */
  const COEFFS = {
    square: (n) => (n % 2 === 1 ? 4 / (n * Math.PI) : 0),
    sawtooth: (n) => (2 * (n % 2 === 1 ? 1 : -1)) / (n * Math.PI),
    triangle: (n) => (n % 2 === 1 ? ((8 / (Math.PI * Math.PI * n * n)) * (((n - 1) / 2) % 2 === 0 ? 1 : -1)) : 0),
  };

  const TARGETS = {
    square: (t) => (Math.sin(t) >= 0 ? 1 : -1),
    sawtooth: (t) => {
      const u = ((t + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
      return u / Math.PI - 1;
    },
    triangle: (t) => (2 / Math.PI) * Math.asin(Math.sin(t)),
  };

  let phase = 0;
  let trace = [];

  function partialSum(t, wave, n) {
    let sum = 0;
    for (let k = 1; k <= n; k += 1) sum += COEFFS[wave](k) * Math.sin(k * t);
    return sum;
  }

  function updateStats() {
    const wave = waveSelect.value;
    const n = terms.value;
    let err = 0;
    let peak = 0;
    const samples = 2000;
    for (let i = 0; i < samples; i += 1) {
      const t = (i / samples) * 2 * Math.PI;
      const s = partialSum(t, wave, n);
      err += (s - TARGETS[wave](t)) ** 2;
      peak = Math.max(peak, Math.abs(s));
    }
    const nonZero = Array.from({ length: n }, (_, i) => COEFFS[wave](i + 1)).filter((b) => b !== 0).length;
    document.getElementById('r-terms').textContent = String(nonZero);
    document.getElementById('r-rms').textContent = Math.sqrt(err / samples).toFixed(4);
    document.getElementById('r-peak').textContent = `${((peak - 1) * 100).toFixed(1)}%`;
    const list = Array.from({ length: Math.min(n, 7) }, (_, i) => {
      const b = COEFFS[wave](i + 1);
      return `b${i + 1} = ${b.toFixed(3)}`;
    });
    document.getElementById('coeffs').textContent = list.join(' · ') + (n > 7 ? ' · …' : '');
    trace = [];
  }

  function step(dt) {
    const { width: w, height: h } = view;
    const wave = waveSelect.value;
    const n = terms.value;
    phase += dt * speed.value * 2 * Math.PI;

    const amp = Math.min(h * 0.32, w * 0.16);
    const cx = Math.min(w * 0.25, amp * 1.6);
    const cy = h / 2;
    const waveX = cx + amp * 1.5;

    ctx.clearRect(0, 0, w, h);

    let x = cx;
    let y = cy;
    for (let k = 1; k <= n; k += 1) {
      const b = COEFFS[wave](k);
      if (b === 0) continue;
      const r = b * amp;
      const nx = x + r * Math.cos(k * phase);
      const ny = y - r * Math.sin(k * phase);
      if (showCircles.checked) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x, y, Math.abs(r), 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = ACCENT;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(nx, ny);
        ctx.stroke();
      }
      x = nx;
      y = ny;
    }

    if (dt > 0) {
      trace.unshift({ y, phase });
      const maxLen = Math.max(10, Math.floor(w - waveX - 10));
      if (trace.length > maxLen) trace.length = maxLen;
    }

    // Axis
    ctx.strokeStyle = Lab.color('--border');
    ctx.beginPath();
    ctx.moveTo(waveX, cy);
    ctx.lineTo(w - 10, cy);
    ctx.stroke();

    // Target wave at the same phases as the traced samples (one pixel per frame).
    if (showTarget.checked && trace.length > 1) {
      ctx.strokeStyle = TARGET;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      trace.forEach((sample, i) => {
        const ty = cy - TARGETS[wave](sample.phase) * amp;
        if (i === 0) ctx.moveTo(waveX + i, ty);
        else ctx.lineTo(waveX + i, ty);
      });
      ctx.stroke();
    }

    ctx.strokeStyle = TRACE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    trace.forEach((sample, i) => {
      if (i === 0) ctx.moveTo(waveX + i, sample.y);
      else ctx.lineTo(waveX + i, sample.y);
    });
    ctx.stroke();

    // Connector from the last circle to the trace head.
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.5)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(waveX, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = TRACE;
    ctx.beginPath();
    ctx.arc(x, y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  waveSelect.addEventListener('change', updateStats);
  updateStats();
  Lab.playButton(document.getElementById('play'), Lab.loop(step));
})();
