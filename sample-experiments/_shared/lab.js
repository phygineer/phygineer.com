/* Small helpers shared by the sample experiments: HiDPI canvases, sliders and an animation loop. */
(function () {
  const styles = getComputedStyle(document.documentElement);

  function color(name) {
    return styles.getPropertyValue(name).trim();
  }

  /** Keep a canvas sized to its box at device pixel ratio. Draw in CSS pixels via state.ctx. */
  function canvas(el, onResize) {
    const ctx = el.getContext('2d');
    const state = { ctx, width: 1, height: 1 };
    function resize(notify) {
      const rect = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      state.width = Math.max(1, rect.width);
      state.height = Math.max(1, rect.height);
      el.width = Math.round(state.width * dpr);
      el.height = Math.round(state.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (notify && onResize) onResize(state);
    }
    // Size now so drawing can start; the callback runs only on later resizes (the observer also
    // fires once right away, after the experiment's own setup code has run).
    resize(false);
    new ResizeObserver(() => resize(true)).observe(el);
    return state;
  }

  /** Bind a range input (and its <output for=id>). Returns a live accessor. */
  function slider(id, onInput, format) {
    const input = document.getElementById(id);
    const out = document.querySelector(`output[for="${id}"]`);
    const fmt = format || ((v) => String(v));
    const read = () => Number(input.value);
    const show = () => {
      if (out) out.textContent = fmt(read());
    };
    input.addEventListener('input', () => {
      show();
      if (onInput) onInput(read());
    });
    show();
    return {
      get value() {
        return read();
      },
      set value(v) {
        input.value = v;
        show();
      },
    };
  }

  /** requestAnimationFrame loop. step(dt) gets seconds since last frame (0 while paused). */
  function loop(step) {
    let last = performance.now();
    let running = true;
    function frame(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      step(running ? dt : 0);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    return {
      get running() {
        return running;
      },
      toggle() {
        running = !running;
        last = performance.now();
        return running;
      },
    };
  }

  /** Wire a play/pause button to a loop. */
  function playButton(button, animation) {
    button.addEventListener('click', () => {
      button.textContent = animation.toggle() ? 'Pause' : 'Play';
    });
  }

  function gaussian() {
    let u = 0;
    let v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  window.Lab = { color, canvas, slider, loop, playButton, gaussian };
})();
