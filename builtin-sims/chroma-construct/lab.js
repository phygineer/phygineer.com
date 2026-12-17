/* Chroma Construct: the Rule Lab. People and AI models write rules (rules.js) that draw pixels from pixels
 * already unfolded; the lab tests them live, animates the unfolding, and encodes with them (codec.js). */
(() => {
  'use strict';
  const A = window.ChromaApp, Codec = window.ChromaCodec, Rules = window.ChromaRules;
  const $ = (id) => document.getElementById(id);
  const { fmt, esc, msg } = A;
  const COLS = A.RULE_COLS;
  const MIN_RUN = 4; // the codec's shortest rule span
  const TOKEN_BITS = 16; // rough cost of one span token, for the estimate
  const pause = () => new Promise((r) => setTimeout(r, 0));
  const enc8 = new TextEncoder();

  const L = {
    rules: [{ text: '' }],
    target: null, // the Encode job (A.E) the lab measures, when it holds an image
    test: null,
    testSeq: 0,
    attempts: [],
    tab: 'encode',
    scope: 'match',
    hints: 0,
    sim: null,
    hover: null,
    dirty: true,
    working: false,
  };

  const HINTS = [
    'The picture is four quarters. Only the top-left one is new; each of the other three is made from pixels that came before it.',
    'Top right: hold the painting up to a mirror. The Mirror preset is close, but it should only speak in the top half.',
    'Bottom left: something hangs upside down, and its colours are not what they were. get(x, y, c) can read a different channel than c.',
    'Bottom right: look closely. The whole picture is in there, at half size, and inside it a smaller one again. That quarter\'s pixel (x, y) comes from (2·(x − w/2), 2·(y − h/2)).',
    `The three laws:\n${Rules.PUZZLE_ANSWERS.join('\n')}`,
  ];

  // ---------------- rule editor ----------------
  function renderRules() {
    const box = $('lab-rules');
    box.innerHTML = L.rules.map((r, k) => `<div class="rl-rule${r.err ? ' bad' : ''}" data-k="${k}" style="--c:${COLS[k]}">
      <div class="rl-head"><b>Rule ${k + 1}</b><span class="rl-stat">${esc(statLine(k))}</span><button type="button" class="rl-del" aria-label="Remove rule ${k + 1}" title="Remove">×</button></div>
      <textarea spellcheck="false" rows="${Math.min(6, Math.max(2, r.text.split('\n').length))}" aria-label="Rule ${k + 1}" placeholder="e.g.  x >= w/2 ? get(w-1-x, y) : -1">${esc(r.text)}</textarea>
      <div class="rl-err">${esc(r.err || '')}</div>
      <div class="rl-bar"><i style="width:${barOf(k)}%"></i></div>
    </div>`).join('');
    $('lab-add').disabled = L.rules.length >= Rules.MAX_RULES;
    $('lab-preset').disabled = L.rules.length >= Rules.MAX_RULES && L.rules.every((r) => r.text.trim());
  }
  function statLine(k) {
    const t = L.test, s = t && t.per[k];
    if (!s) return '';
    if (!s.opinion) return 'no opinion anywhere';
    return `exact ${pctOf(s.exact, t.npx)} · in spans ${pctOf(s.spanPx, t.npx)}`;
  }
  function barOf(k) { const t = L.test, s = t && t.per[k]; return s ? ((s.spanPx / t.npx) * 100).toFixed(1) : 0; }
  const pctOf = (a, b) => `${((a / b) * 100).toFixed(a && a / b < 0.01 ? 2 : 1)}%`;

  $('lab-rules').addEventListener('input', (e) => {
    const card = e.target.closest('.rl-rule');
    if (!card || e.target.tagName !== 'TEXTAREA') return;
    L.rules[+card.dataset.k].text = e.target.value;
    scheduleTest();
  });
  $('lab-rules').addEventListener('click', (e) => {
    const del = e.target.closest('.rl-del');
    if (!del) return;
    const k = +del.closest('.rl-rule').dataset.k;
    L.rules.splice(k, 1);
    if (!L.rules.length) L.rules.push({ text: '' });
    renderRules();
    scheduleTest(0);
  });
  function addRule(text) {
    const empty = L.rules.findIndex((r) => !r.text.trim());
    if (empty >= 0) L.rules[empty].text = text;
    else if (L.rules.length < Rules.MAX_RULES) L.rules.push({ text });
    else return false;
    renderRules();
    scheduleTest(0);
    return true;
  }
  {
    const sel = $('lab-preset');
    Rules.PRESETS.forEach((p, i) => sel.insertAdjacentHTML('beforeend', `<option value="${i}">${esc(p.name)}</option>`));
    sel.addEventListener('change', () => {
      if (sel.value !== '') addRule(Rules.PRESETS[+sel.value].rule);
      sel.value = '';
    });
  }
  $('lab-add').addEventListener('click', () => { if (L.rules.length < Rules.MAX_RULES) { L.rules.push({ text: '' }); renderRules(); } });
  $('lab-ref').textContent = Rules.REFERENCE;

  /** Check every rule; returns the compiled list (blank rules dropped) or null when one has an error. */
  function compileEditor() {
    let ok = true;
    const out = [];
    L.rules.forEach((r) => {
      r.err = '';
      if (!r.text.trim()) return;
      try { out.push({ k: L.rules.indexOf(r), rule: Rules.compile(r.text) }); } catch (e) { r.err = e.message; ok = false; }
    });
    for (const card of document.querySelectorAll('.rl-rule')) {
      const r = L.rules[+card.dataset.k];
      if (!r) continue;
      card.classList.toggle('bad', !!r.err);
      card.querySelector('.rl-err').textContent = r.err || '';
    }
    return ok ? out : null;
  }

  // ---------------- testing: what the rules draw, and what that would save ----------------
  let testTimer = 0;
  function scheduleTest(delay = 450) {
    clearTimeout(testTimer);
    testTimer = setTimeout(() => { runTest().catch((e) => msg($('lab-msg'), e.message || String(e), 'err')); }, delay);
  }

  /**
   * Run every rule over the target exactly as the decoder would (each pixel sees only the pixels before it).
   * Builds the "rules draw" and "matches" pictures, per-rule stats, and an estimate of the construct size.
   */
  async function runTest() {
    const seq = ++L.testSeq;
    const compiled = compileEditor();
    if (!compiled) { L.test = null; refreshStats(); return null; }
    const E = L.target;
    if (!E) { refreshStats(); return null; }
    const { w, h, C } = E, px = E.data, npx = w * h;
    const nR = compiled.length;
    const evs = compiled.map((c) => Rules.evaluator(c.rule, px, w, h));
    const draw = new Uint8ClampedArray(npx * 4);
    const who = new Int8Array(npx).fill(-1); // first rule that is exact here
    const per = L.rules.map(() => null);
    const stats = compiled.map(() => ({ opinion: 0, exact: 0, spanPx: 0, spans: 0, longest: 0, absErr: 0, nErr: 0 }));
    const runs = compiled.map(() => 0);
    const arrows = [];
    const ag = Math.max(6, Math.round(Math.sqrt(npx / 260)));
    let t0 = performance.now();
    for (let p = 0; p < npx; p++) {
      const o = p * 4;
      let drawn = false;
      for (let j = 0; j < nR; j++) {
        const ev = evs[j], st = stats[j];
        let all = true, exact = true;
        ev.E.lastX = -1;
        const v0 = ev.at(p, 0);
        const sx = ev.E.lastX, sy = ev.E.lastY;
        for (let c = 0; c < C; c++) {
          const v = c === 0 ? v0 : ev.at(p, c);
          if (v < 0) { all = false; exact = false; continue; }
          st.absErr += Math.abs(v - px[o + c]); st.nErr++;
          if (v !== px[o + c]) exact = false;
          if (!drawn) draw[o + c] = v;
        }
        if (all && !drawn) { drawn = true; if (C === 3) draw[o + 3] = 255; }
        if (all) st.opinion++;
        if (exact) {
          st.exact++;
          runs[j]++;
          if (who[p] < 0) {
            who[p] = j;
            const x = p % w, y = (p / w) | 0;
            if (sx >= 0 && x % ag === 0 && y % ag === 0) arrows.push({ x, y, sx, sy, k: compiled[j].k });
          }
        } else if (runs[j]) { closeRun(st, runs[j]); runs[j] = 0; }
      }
      if (!drawn) { const q = ((p % w) >> 3) + ((p / w) >> 3); const v = q & 1 ? 17 : 11; draw[o] = v; draw[o + 1] = v + 4; draw[o + 2] = v + 14; draw[o + 3] = 255; }
      if ((p & 2047) === 0 && performance.now() - t0 > 25) {
        await pause();
        if (seq !== L.testSeq || E !== L.target) return null;
        t0 = performance.now();
      }
    }
    runs.forEach((r, j) => { if (r) closeRun(stats[j], r); });
    compiled.forEach((c, j) => { per[c.k] = stats[j]; });

    // the estimate: pixels inside a rule span cost nothing but a token; everything else what it cost without rules
    const base = E.baseCost, rowBase = new Float64Array(h + 1), rowRule = new Float64Array(h + 1);
    let covered = 0, spans = 0, run = 0, runRule = -1;
    const inSpan = new Uint8Array(npx);
    for (let p = 0; p <= npx; p++) {
      const k = p < npx ? who[p] : -1;
      if (k >= 0 && (run === 0 || k === runRule)) { if (!run) runRule = k; run++; continue; }
      if (run >= MIN_RUN) { for (let q = p - run; q < p; q++) inSpan[q] = 1; covered += run; spans++; }
      run = 0; runRule = -1;
      if (k >= 0) { run = 1; runRule = k; }
    }
    for (let y = 0; y < h; y++) {
      let b = 0, r = 0;
      for (let x = 0; x < w; x++) {
        const p = y * w + x, c = base ? base[p] : 8 * C;
        b += c;
        if (!inSpan[p]) r += c; else if (!p || !inSpan[p - 1]) r += TOKEN_BITS;
      }
      rowBase[y + 1] = rowBase[y] + b; rowRule[y + 1] = rowRule[y] + r;
    }
    const ruleBytes = ruleTextBytes(compiled.map((c) => c.rule.src));
    const scale = E.baseSize * 8 / Math.max(1, rowBase[h]); // the per-pixel costs are close to, not exactly, the coded size
    const estBytes = Math.round((rowRule[h] * scale) / 8) + (nR ? ruleBytes : 0);

    // the pictures
    const match = new Uint8ClampedArray(npx * 4);
    const rgb = COLS.map((c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]);
    for (let p = 0; p < npx; p++) {
      const o = p * 4, k = who[p];
      if (k >= 0) {
        const col = rgb[compiled[k].k];
        const f = inSpan[p] ? 0.55 : 0.3;
        for (let c = 0; c < 3; c++) match[o + c] = px[o + c] * (1 - f) + col[c] * f;
      } else {
        const l = (px[o] + 2 * px[o + 1] + px[o + 2]) >> 2;
        match[o] = 10 + l * 0.22; match[o + 1] = 14 + l * 0.25; match[o + 2] = 26 + l * 0.32;
      }
      match[o + 3] = 255;
    }
    if (seq !== L.testSeq) return null;
    L.test = { E, npx, w, h, per, covered, spans, estBytes, ruleBytes, rowBase, rowRule, scale, arrows, who, inSpan,
      texts: compiled.map((c) => c.rule.src), draw: toCanvas(draw, w, h), match: toCanvas(match, w, h) };
    refreshStats();
    L.dirty = true;
    return L.test;
  }
  function closeRun(st, len) {
    if (len > st.longest) st.longest = len;
    if (len >= MIN_RUN) { st.spanPx += len; st.spans++; }
  }
  const ruleTextBytes = (texts) => (texts.length ? 1 + texts.reduce((s, t) => s + 2 + enc8.encode(t).length, 0) : 0);
  function toCanvas(rgba, w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').putImageData(new ImageData(rgba, w, h), 0, 0);
    return c;
  }

  function refreshStats() {
    for (const card of document.querySelectorAll('.rl-rule')) {
      const k = +card.dataset.k;
      card.querySelector('.rl-stat').textContent = statLine(k);
      card.querySelector('.rl-bar i').style.width = `${barOf(k)}%`;
    }
    const t = L.test, E = L.target, sc = $('lab-score');
    if (!t || !E) { sc.hidden = true; return; }
    const gain = 1 - t.estBytes / E.baseSize;
    sc.hidden = false;
    sc.innerHTML = `<div class="row"><span class="k">Pixels your rules draw exactly</span><span class="v">${pctOf(t.covered, t.npx)} in ${t.spans.toLocaleString()} spans</span></div>
      <div class="row"><span class="k">Without rules</span><span class="v">${fmt(E.baseSize)}</span></div>
      <div class="row"><span class="k">With rules (estimate)</span><span class="v">≈ ${fmt(t.estBytes)}</span></div>
      <div class="row"><span class="k">Rule text stored</span><span class="v">${fmt(t.ruleBytes)}</span></div>
      <div class="row"><span class="k">Estimated gain</span><span class="v score-big ${gain < 0 ? 'neg' : ''}">${gain >= 0 ? '−' : '+'}${Math.abs(gain * 100).toFixed(1)}%</span></div>
      <p class="hint">The estimate counts spans only. <b>Encode with rules</b> gives the real size: each rule is also used as a predictor, so near-misses help too.</p>`;
  }

  // ---------------- target ----------------
  function setTarget() {
    const E = A.E;
    const ok = E && E.mode === 'image' && E.baseCost && E.layers && E.layers.length;
    L.target = ok ? E : null;
    L.test = null;
    L.sim = null;
    $('lab-target').textContent = ok ? `${E.name} · ${E.w}×${E.h}`
      : E && E.mode === 'image' && E.layers && E.layers.length ? 'this image is too big for the lab (over 16 MP)'
        : E && E.mode === 'image' ? 'none yet' : E ? 'the Encode tab holds a file, not an image' : 'none yet';
    $('lab-base').textContent = ok ? `${fmt(E.baseSize)} (layer 1, ${((E.baseSize * 8) / (E.w * E.h)).toFixed(2)} bits/pixel)` : '—';
    if (ok) {
      L.img = toCanvas(new Uint8ClampedArray(E.data.buffer, E.data.byteOffset, E.data.length).slice(), E.w, E.h);
      scheduleTest(0);
    }
    showScope();
    renderBoard();
    refreshStats();
  }
  async function loadPuzzle(name = 'hall_of_mirrors') {
    if (A.busy) throw new Error('Busy: wait for the current job to finish.');
    const lm = $('lab-msg'), prog = $('lab-prog');
    const make = { hall_of_mirrors: () => ({ name: 'hall-of-mirrors.png', image: Rules.hallOfMirrors() }),
      sunset: () => ({ name: 'sunset-sample.png', image: A.demoImage() }),
      graphic: () => ({ name: 'graphic-sample.png', image: A.demoGraphic() }) }[name];
    if (!make) throw new Error(`Unknown target "${name}". Choose hall_of_mirrors, sunset or graphic.`);
    const t = make();
    msg(lm, 'Measuring the target without rules (layer 1, the codec\'s own functions only)…');
    A.setProgress(prog, 0);
    let err = null;
    const ok = await A.encodeInput({ name: t.name, mime: 'image/png', image: t.image, onProgress: (f) => A.setProgress(prog, f), onError: (e) => { err = e; } });
    A.setProgress(prog, 1);
    if (!ok) throw err || new Error('The target could not be encoded.');
    msg(lm, name === 'hall_of_mirrors'
      ? 'The puzzle is loaded. Three of its four quarters are made from pixels before them by hidden laws. Find them: write rules, watch the matches light up.'
      : 'Target loaded. Write rules and watch the matches light up.', 'ok');
    return true;
  }
  $('lab-puzzle').addEventListener('click', () => loadPuzzle().catch((e) => msg($('lab-msg'), e.message, 'err')));
  $('lab-use').addEventListener('click', () => {
    const E = A.E;
    if (E && E.mode === 'image') { setTarget(); msg($('lab-msg'), 'Using the image from the Encode tab.', 'ok'); return; }
    msg($('lab-msg'), 'The Encode tab has no image yet (rules work on pixels). Loading the sample image instead…');
    loadPuzzle('sunset').catch((e) => msg($('lab-msg'), e.message, 'err'));
  });

  // ---------------- encode with rules ----------------
  async function encodeWithRules(who = 'you') {
    const E = L.target;
    if (!E) throw new Error('Load a target first: the puzzle, or an image in the Encode tab.');
    if (A.busy) throw new Error('Busy: wait for the current job to finish.');
    const compiled = compileEditor();
    if (!compiled) throw new Error('Fix the rule errors first.');
    const texts = compiled.map((c) => c.rule.src);
    const lm = $('lab-msg'), prog = $('lab-prog');
    A.busy = true;
    setButtons(false);
    try {
      msg(lm, `Encoding layer 1 with ${texts.length || 'no'} rule${texts.length === 1 ? '' : 's'}…`);
      A.setProgress(prog, 0);
      const W = A.S.world;
      const t0 = performance.now();
      const r = await Codec.encodeImageLayer(E.data, E.w, E.h, E.C, { rules: compiled.map((c) => c.rule), forceMode: E.l1mode || undefined,
        record: true, sampleStep: W ? W.step : 8, onProgress: (f) => A.setProgress(prog, f) });
      A.setProgress(prog, 1);
      if (A.E !== E) throw new Error('The target changed while encoding.');
      const decl = [r.mode && r.mode.graphic ? 'graphic mode' : 'photo mode'];
      if (texts.length) decl.push(`${texts.length} written rule${texts.length > 1 ? 's' : ''}`);
      const groups = Codec.GROUP_NAMES.filter((_, g) => r.spans.mask & (1 << g));
      if (groups.length) decl.push(`function groups: ${groups.join(', ')}`);
      E.layers = [{ size: r.bytes.length, bytes: r.bytes, inLen: E.w * E.h, decl: decl.join(' · ') }];
      E.rules = texts;
      if (W) { W.cost = r.cost; W.guide = r.guide; W.samples = r.samples; W.smap = r.smap; A.restyle(); }
      A.renderLayers();
      await A.refreshConstruct();
      msg($('layer-msg'), texts.length ? `Layer 1 was re-encoded in the Rule Lab with ${texts.length} written rule${texts.length > 1 ? 's' : ''}; the construct stores their text.` : 'Layer 1 was re-encoded in the Rule Lab without rules.', 'ok');
      const ruleBytes = ruleTextBytes(texts);
      const total = r.bytes.length + ruleBytes;
      const res = { who, rules: texts, pixels_bytes: r.bytes.length, rule_text_bytes: ruleBytes, total_bytes: total,
        baseline_bytes: E.baseSize, gain_percent: +((1 - total / E.baseSize) * 100).toFixed(2),
        pixels_drawn_by_rules_percent: +(((r.spans.perGroup[4] || 0) / (E.w * E.h)) * 100).toFixed(2),
        per_rule_pixels: r.spans.perRule || [], seconds: +((performance.now() - t0) / 1000).toFixed(2) };
      L.attempts.push(Object.assign({ n: L.attempts.length + 1, target: E.name }, res));
      L.last = res;
      renderBoard();
      const sc = $('lab-score');
      sc.hidden = false;
      sc.innerHTML = `<div class="row"><span class="k">Without rules</span><span class="v">${fmt(E.baseSize)}</span></div>
        <div class="row"><span class="k">Pixels, with your rules</span><span class="v">${fmt(r.bytes.length)}</span></div>
        <div class="row"><span class="k">Rule text stored</span><span class="v">${fmt(ruleBytes)}</span></div>
        <div class="row"><span class="k">Drawn by rules</span><span class="v">${res.pixels_drawn_by_rules_percent}% of pixels</span></div>
        <div class="row"><span class="k">Real gain</span><span class="v score-big ${res.gain_percent < 0 ? 'neg' : ''}">${res.gain_percent >= 0 ? '−' : '+'}${Math.abs(res.gain_percent).toFixed(1)}%</span></div>
        <p class="hint">Exact sizes. The construct in the Encode tab now holds these rules; save it and the Decode tab unfolds it with them.</p>`;
      msg(lm, `Encoded: ${fmt(total)} against ${fmt(E.baseSize)} without rules.`, res.gain_percent > 0 ? 'ok' : 'warn');
      return res;
    } finally {
      A.busy = false;
      setButtons(true);
    }
  }
  function setButtons(on) { for (const id of ['lab-test', 'lab-sim', 'lab-encode', 'lab-puzzle', 'lab-use']) $(id).disabled = !on; }
  $('lab-encode').addEventListener('click', () => encodeWithRules().catch((e) => msg($('lab-msg'), e.message, 'err')));
  $('lab-test').addEventListener('click', async () => {
    if (!L.target) { msg($('lab-msg'), 'Load a target first: the puzzle, or an image in the Encode tab.', 'warn'); return; }
    const t = await runTest();
    if (t) msg($('lab-msg'), `Tested: your rules draw ${pctOf(t.covered, t.npx)} of the pixels exactly, in ${t.spans.toLocaleString()} spans.`, 'ok');
  });

  function renderBoard() {
    const el = $('lab-board');
    const list = L.attempts.filter((a) => !L.target || a.target === L.target.name).slice().sort((a, b) => a.total_bytes - b.total_bytes);
    if (!list.length) { el.innerHTML = '<li class="hint">Each encode lands here, smallest first.</li>'; return; }
    el.innerHTML = list.slice(0, 12).map((a, i) => `<li class="${i === 0 ? 'top' : ''}" data-n="${a.n}" title="Click to load these rules">
      <span class="sz">${i === 0 ? '★ ' : ''}#${a.n} · ${fmt(a.total_bytes)}</span><span class="gain ${a.gain_percent < 0 ? 'neg' : ''}">${a.gain_percent >= 0 ? '−' : '+'}${Math.abs(a.gain_percent).toFixed(1)}%</span>
      <span class="who">${esc(a.who)} · ${a.rules.length} rule${a.rules.length === 1 ? '' : 's'}${a.rules.length ? `: ${esc(a.rules.join(' ⏐ '))}` : ''}</span></li>`).join('');
  }
  $('lab-board').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-n]');
    if (!li) return;
    const a = L.attempts.find((x) => x.n === +li.dataset.n);
    if (!a) return;
    setRules(a.rules);
  });
  function setRules(texts) {
    if (texts.length > Rules.MAX_RULES) throw new Error(`At most ${Rules.MAX_RULES} rules.`);
    L.rules = texts.length ? texts.map((t) => ({ text: String(t) })) : [{ text: '' }];
    renderRules();
  }

  // hints
  $('lab-hint-more').addEventListener('click', () => {
    if (L.hints < HINTS.length) L.hints++;
    $('lab-hints').innerHTML = HINTS.slice(0, L.hints).map((h) => `<li>${esc(h).replace(/\n/g, '<br/><code>').replace(/<code>([^<]*)/g, '<code>$1</code>')}</li>`).join('');
    if (L.hints >= HINTS.length) $('lab-hint-more').hidden = true;
  });

  // ---------------- the scope: a flat view on the stage, and the unfolding animation ----------------
  const sc = $('scope'), g = sc.getContext('2d'), hud = $('hud'), stageEl = document.querySelector('.stage');
  function showScope() {
    const on = L.tab === 'lab' && !!L.target && L.scope !== 'world';
    sc.hidden = !on;
    hud.hidden = !on;
    stageEl.classList.toggle('scoping', on);
    $('scope-seg').hidden = !(L.tab === 'lab' && L.target);
    L.dirty = true;
  }
  document.querySelectorAll('[data-scope]').forEach((b) => b.addEventListener('click', () => {
    L.scope = b.dataset.scope;
    document.querySelectorAll('[data-scope]').forEach((x) => x.classList.toggle('on', x === b));
    showScope();
  }));
  function fit() {
    const r = sc.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, Math.round(r.width * d)), ch = Math.max(1, Math.round(r.height * d));
    if (sc.width !== cw || sc.height !== ch) { sc.width = cw; sc.height = ch; }
    const E = L.target, top = 120 * d, pad = 16 * d, bottom = 64 * d;
    const s = Math.min((cw - 2 * pad) / E.w, (ch - top - bottom) / E.h);
    return { s, ox: (cw - E.w * s) / 2, oy: top + (ch - top - bottom - E.h * s) / 2, d };
  }
  function drawScope(now) {
    const E = L.target;
    if (sc.hidden || !E) return;
    const t = L.test && L.test.E === E ? L.test : null;
    const { s, ox, oy, d } = fit();
    g.fillStyle = '#070b14';
    g.fillRect(0, 0, sc.width, sc.height);
    g.imageSmoothingEnabled = s < 1;
    const pic = L.scope === 'draw' && t ? t.draw : L.scope === 'match' && t ? t.match : L.img;
    const sim = L.sim;
    L.hoverHtml = L.hover && !sim ? hoverText() : '';
    if (!sim) {
      g.drawImage(pic, ox, oy, E.w * s, E.h * s);
    } else {
      const f = Math.min(1, (now - sim.t0) / sim.dur), rowF = f * E.h, row = Math.floor(rowF);
      // still in superposition: a faint ghost
      g.globalAlpha = 0.1; g.drawImage(L.img, ox, oy, E.w * s, E.h * s); g.globalAlpha = 1;
      if (row > 0) g.drawImage(pic, 0, 0, E.w, row, ox, oy, E.w * s, row * s);
      const part = Math.floor((rowF - row) * E.w);
      if (row < E.h && part > 0) g.drawImage(pic, 0, row, part, 1, ox, oy + row * s, part * s, Math.max(1, s));
      // the scan line
      const yl = oy + rowF * s;
      const grad = g.createLinearGradient(0, yl - 14 * d, 0, yl);
      grad.addColorStop(0, 'rgba(79,209,255,0)'); grad.addColorStop(1, 'rgba(79,209,255,.45)');
      g.fillStyle = grad; g.fillRect(ox, yl - 14 * d, E.w * s, 14 * d);
      g.fillStyle = '#bff0ff'; g.fillRect(ox, yl - d, E.w * s, 2 * d);
      // arrows: where each newly drawn pixel was read from
      if (t) {
        const band = E.h * 0.07;
        g.lineWidth = 1.2 * d;
        for (const a of t.arrows) {
          if (a.y > rowF || a.y < rowF - band) continue;
          const al = 1 - (rowF - a.y) / band;
          g.strokeStyle = COLS[a.k]; g.globalAlpha = al * 0.7;
          const x1 = ox + (a.sx + 0.5) * s, y1 = oy + (a.sy + 0.5) * s, x2 = ox + (a.x + 0.5) * s, y2 = oy + (a.y + 0.5) * s;
          g.beginPath(); g.moveTo(x1, y1); g.quadraticCurveTo((x1 + x2) / 2 + (y2 - y1) * 0.08, (y1 + y2) / 2 - (x2 - x1) * 0.08, x2, y2); g.stroke();
          g.fillStyle = COLS[a.k]; g.fillRect(x2 - 2 * d, y2 - 2 * d, 4 * d, 4 * d);
        }
        g.globalAlpha = 1;
      }
      A.S.reveal = f; A.S.dirty = true;
      if (f >= 1) { L.sim = null; A.S.reveal = 1; }
      sim.f = f; sim.row = Math.min(E.h, Math.ceil(rowF));
    }
    if (L.hover && !sim) {
      g.strokeStyle = '#fff'; g.lineWidth = 1.5 * d;
      const hs = Math.max(6 * d, s);
      g.strokeRect(ox + (L.hover.x + 0.5) * s - hs / 2, oy + (L.hover.y + 0.5) * s - hs / 2, hs, hs);
      if (L.hover.src) {
        g.strokeStyle = '#ffd166';
        g.strokeRect(ox + (L.hover.src[0] + 0.5) * s - hs / 2, oy + (L.hover.src[1] + 0.5) * s - hs / 2, hs, hs);
        g.beginPath(); g.moveTo(ox + (L.hover.src[0] + 0.5) * s, oy + (L.hover.src[1] + 0.5) * s); g.lineTo(ox + (L.hover.x + 0.5) * s, oy + (L.hover.y + 0.5) * s); g.stroke();
      }
    }
    renderHud(t);
  }
  function renderHud(t) {
    const E = L.target, sim = L.sim;
    let h = '';
    const view = { image: 'the image', draw: 'what your rules draw (each pixel from the pixels before it)', match: 'pixels your rules draw exactly, in their colours' }[L.scope];
    if (sim && t) {
      const row = sim.row, unit = t.scale / 8;
      const b = t.rowBase[row] * unit, r = t.rowRule[row] * unit, B = t.rowBase[E.h] * unit;
      let lit = 0;
      for (let p = 0, n = Math.min(t.npx, row * E.w); p < n; p++) lit += t.inSpan[p];
      h = `<b>Unfolding</b> ${(sim.f * 100).toFixed(0)}% · rows ${row}/${E.h}<br/>drawn by rules so far: <b>${pctOf(lit, Math.max(1, row * E.w))}</b>
        <div class="race"><span>without rules</span><div><i style="width:${((b / B) * 100).toFixed(1)}%;background:#8ea4cc"></i></div><b>${fmt(Math.round(b))}</b>
        <span>with yours</span><div><i style="width:${((r / B) * 100).toFixed(1)}%;background:var(--green)"></i></div><b>${fmt(Math.round(r))}</b></div>`;
    } else if (sim) {
      h = `<b>Unfolding</b> ${(sim.f * 100).toFixed(0)}% · no rules yet: every pixel is a superposition`;
    } else {
      h = `<b>${esc(E.name)}</b> ${E.w}×${E.h} · showing ${view}`;
      if (t) h += `<br/>rules draw <b>${pctOf(t.covered, t.npx)}</b> exactly · estimate <b>${fmt(t.estBytes)}</b> vs ${fmt(E.baseSize)}`;
      if (L.hoverHtml) h += `<br/>${L.hoverHtml}`;
      else h += '<br/><span>Point at a pixel to see what each rule says there.</span>';
    }
    if (hud.innerHTML !== h) hud.innerHTML = h;
  }
  function hoverText() {
    const E = L.target, { x, y } = L.hover, p = y * E.w + x, o = p * 4;
    const v = [E.data[o], E.data[o + 1], E.data[o + 2]];
    let h = `(${x}, ${y}) rgb(${v.join(', ')})`;
    L.hover.src = null;
    L.rules.forEach((r, k) => {
      if (!r.text.trim() || r.err) return;
      let rule;
      try { rule = Rules.compile(r.text); } catch { return; }
      const ev = Rules.evaluator(rule, E.data, E.w, E.h);
      ev.E.lastX = -1;
      const got = [0, 1, 2].map((c) => ev.at(p, c));
      if (ev.E.lastX >= 0 && !L.hover.src) { ev.E.lastX = -1; ev.at(p, 0); if (ev.E.lastX >= 0) L.hover.src = [ev.E.lastX, ev.E.lastY]; }
      const ok = got.every((g2, c) => g2 === v[c]);
      h += `<br/><span style="color:${COLS[k]}">rule ${k + 1}</span>: ${got[0] < 0 ? 'no opinion' : `rgb(${got.join(', ')}) ${ok ? '✓' : '✗'}`}`;
    });
    return h;
  }
  sc.addEventListener('pointermove', (e) => {
    if (!L.target || L.sim) return;
    const { s, ox, oy, d } = fit(), r = sc.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) * d - ox) / s), y = Math.floor(((e.clientY - r.top) * d - oy) / s);
    const inside = x >= 0 && y >= 0 && x < L.target.w && y < L.target.h;
    const nh = inside ? { x, y } : null;
    if ((nh && (!L.hover || L.hover.x !== x || L.hover.y !== y)) || (!nh && L.hover)) { L.hover = nh; L.dirty = true; }
  });
  sc.addEventListener('pointerleave', () => { L.hover = null; L.dirty = true; });

  function simulate() {
    if (!L.target) throw new Error('Load a target first.');
    if (L.scope === 'world') { L.scope = 'match'; document.querySelectorAll('[data-scope]').forEach((x) => x.classList.toggle('on', x.dataset.scope === 'match')); }
    if (L.tab !== 'lab') A.selectTab('lab');
    showScope();
    L.hover = null;
    L.sim = { t0: performance.now(), dur: 7000, f: 0, row: 0 };
    return { started: true, duration_ms: 7000 };
  }
  $('lab-sim').addEventListener('click', async () => {
    try {
      if (L.target && !L.test) await runTest();
      simulate();
    } catch (e) { msg($('lab-msg'), e.message, 'err'); }
  });

  function loop(now) {
    if (L.sim || L.dirty) { L.dirty = false; drawScope(now); }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  window.addEventListener('resize', () => { L.dirty = true; });

  // ---------------- hooks from app.js ----------------
  window.ChromaLab = {
    onTargetChanged() { if (A.E !== L.target) setTarget(); },
    onTab(name) {
      L.tab = name;
      $('app').classList.toggle('wide', name === 'lab');
      if (name === 'lab' && !L.target && A.E && A.E.mode === 'image') setTarget();
      showScope();
      A.S.dirty = true;
    },
  };
  renderRules();

  // ---------------- AI play: the methods the session tools call (mcp.json) ----------------
  function stateOf() {
    const E = L.target, t = L.test && L.test.E === E ? L.test : null;
    const best = L.attempts.filter((a) => E && a.target === E.name).sort((a, b) => a.total_bytes - b.total_bytes)[0] || null;
    return {
      target: E ? { name: E.name, width: E.w, height: E.h, channels: E.C, raw_bytes: E.raw, baseline_bytes: E.baseSize,
        baseline_bits_per_pixel: +((E.baseSize * 8) / (E.w * E.h)).toFixed(3) } : null,
      rules: L.rules.filter((r) => r.text.trim()).map((r) => r.text),
      last_test: t ? testSummary(t) : null,
      last_encode: L.last || null,
      best_attempt: best,
      attempts: L.attempts.length,
    };
  }
  function testSummary(t) {
    const out = { pixels: t.npx, drawn_exactly_in_spans: t.covered, drawn_percent: +((t.covered / t.npx) * 100).toFixed(2), spans: t.spans,
      estimated_total_bytes: t.estBytes, baseline_bytes: t.E.baseSize, estimated_gain_percent: +((1 - t.estBytes / t.E.baseSize) * 100).toFixed(2),
      rule_text_bytes: t.ruleBytes, per_rule: [] };
    L.rules.forEach((r, k) => {
      const s = t.per[k];
      if (!s) return;
      out.per_rule.push({ rule: k + 1, text: r.text, opinion_pixels: s.opinion, exact_pixels: s.exact, pixels_in_spans: s.spanPx, spans: s.spans,
        longest_run: s.longest, mean_abs_error: s.nErr ? +(s.absErr / s.nErr).toFixed(2) : null });
    });
    return out;
  }
  function picture(view, o = {}) {
    const E = L.target;
    if (!E) throw new Error('No target loaded. Call load_target first.');
    const t = L.test && L.test.E === E ? L.test : null;
    const src = view === 'draw' ? (t ? t.draw : null) : view === 'match' ? (t ? t.match : null) : L.img;
    if (!src) throw new Error(`No "${view}" picture yet: test some rules first.`);
    const x = Math.max(0, Math.min(E.w - 1, o.x | 0)), y = Math.max(0, Math.min(E.h - 1, o.y | 0));
    const w = Math.max(1, Math.min(E.w - x, o.width ? o.width | 0 : E.w)), h = Math.max(1, Math.min(E.h - y, o.height ? o.height | 0 : E.h));
    const max = Math.max(64, Math.min(1024, o.max_size | 0 || 512));
    const s = Math.min(8, max / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    const cx = c.getContext('2d');
    cx.imageSmoothingEnabled = s < 1;
    cx.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
    return { image: c.toDataURL('image/png'), view, region: { x, y, width: w, height: h }, scale: +s.toFixed(3),
      note: view === 'match' ? 'Bright pixels tinted in a rule\'s colour are drawn exactly by it; dark blue-grey pixels are not.' : undefined };
  }
  const API = {
    describe: () => ({
      simulator: 'Chroma Construct Rule Lab: lossless image storage where you write the laws.',
      goal: 'Make the stored construct as small as possible by writing rules (integer expressions) that reproduce pixels exactly from pixels already unfolded. Pixels a rule draws exactly, in runs of 4 or more, cost almost nothing; the rule text itself is stored and counted. Rules that are close but not exact still help as predictors.',
      targets: { hall_of_mirrors: 'A 512×384 puzzle: one painted quarter and three quarters made from it by hidden laws (symmetry, colour, scale).', sunset: 'A noisy 640×420 sunset photo-like image.', graphic: 'A flat-colour 640×420 graphic.' },
      workflow: ['load_target', 'look (view image) and read_pixels to find structure', 'test_rules (fast, estimate) as often as you like', 'encode_with_rules for the real size', 'simulate to show the person the unfolding'],
      language: Rules.REFERENCE,
      limits: { max_rules: Rules.MAX_RULES, max_rule_chars: Rules.MAX_LEN },
      presets: Rules.PRESETS,
      state: stateOf(),
    }),
    state: () => stateOf(),
    load_target: async (name) => { await loadPuzzle(name || 'hall_of_mirrors'); await runTest(); return stateOf(); },
    look: (o) => picture((o && o.view) || 'image', o || {}),
    read_pixels: (o = {}) => {
      const E = L.target;
      if (!E) throw new Error('No target loaded. Call load_target first.');
      const x = Math.max(0, Math.min(E.w - 1, o.x | 0)), y = Math.max(0, Math.min(E.h - 1, o.y | 0));
      const w = Math.max(1, Math.min(16, E.w - x, o.width | 0 || 8)), h = Math.max(1, Math.min(16, E.h - y, o.height | 0 || 8));
      const rows = [];
      for (let j = 0; j < h; j++) {
        const row = [];
        for (let i = 0; i < w; i++) { const p = ((y + j) * E.w + x + i) * 4; row.push(Array.from(E.data.subarray(p, p + E.C))); }
        rows.push(row);
      }
      return { x, y, width: w, height: h, channels: E.C === 4 ? 'rgba' : 'rgb', rows };
    },
    test_rules: async (rules) => {
      if (!L.target) throw new Error('No target loaded. Call load_target first.');
      if (Array.isArray(rules)) setRules(rules);
      if (!compileEditor()) return { ok: false, errors: L.rules.map((r, k) => (r.err ? { rule: k + 1, error: r.err } : null)).filter(Boolean) };
      if (L.tab !== 'lab') A.selectTab('lab');
      const t = await runTest();
      if (!t) throw new Error('The test was interrupted; try again.');
      return Object.assign({ ok: true }, testSummary(t));
    },
    encode_with_rules: async (rules) => {
      if (Array.isArray(rules)) { setRules(rules); await runTest(); }
      if (L.tab !== 'lab') A.selectTab('lab');
      return encodeWithRules('AI model');
    },
    simulate: async () => { if (L.target && !L.test) await runTest(); return simulate(); },
    hint: (level) => {
      const n = Math.max(1, Math.min(HINTS.length, level | 0 || 1));
      return { level: n, of: HINTS.length, hint: HINTS[n - 1], note: 'Hints are for the hall_of_mirrors puzzle.' };
    },
  };
  window.addEventListener('message', (k) => {
    const N = k.data;
    if (!N || N.sim_call == null || !k.source) return;
    const reply = (Y) => k.source.postMessage(Object.assign({ sim_result: N.sim_call }, Y), '*');
    try {
      const fn = Object.prototype.hasOwnProperty.call(API, N.method) ? API[N.method] : null;
      if (!fn) { reply({ error: `Unknown method: ${N.method}` }); return; }
      Promise.resolve(fn(...(Array.isArray(N.args) ? N.args : []))).then((r) => reply({ result: r }), (e) => reply({ error: String((e && e.message) || e) }));
    } catch (e) { reply({ error: String((e && e.message) || e) }); }
  });
  window.ChromaLab.api = API;
})();
