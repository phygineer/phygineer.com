/*
 * Learning Reels: a vertical, snapping feed of bite-sized lesson cards.
 *
 * Topics are listed in topics/catalog.js. Each topic's chapter files call Reels.chapter(topicId, {...})
 * and are loaded only when that topic is opened, so topics can grow to thousands of cards.
 * Course mode plays a topic in order and then rolls into an endless Mix; Mix mode is an endless
 * shuffle weighted toward unseen cards and quizzes.
 */
(function () {
  'use strict';

  // ---------------------------------------------------------------- content registry

  const registry = new Map(); // topicId -> chapters[]
  window.Reels = {
    chapter(topicId, chapter) {
      if (!registry.has(topicId)) registry.set(topicId, []);
      registry.get(topicId).push(chapter);
    },
  };

  const catalog = window.ReelsCatalog || [];
  const loaded = new Map(); // topicId -> Promise

  function loadTopic(topic) {
    if (loaded.has(topic.id)) return loaded.get(topic.id);
    const promise = Promise.all(
      topic.files.map(
        (src) =>
          new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = src;
            s.async = false; // keep chapter order
            s.onload = resolve;
            s.onerror = () => reject(new Error('Could not load ' + src));
            document.head.appendChild(s);
          }),
      ),
    ).then(() => registry.get(topic.id) || []);
    loaded.set(topic.id, promise);
    return promise;
  }

  // ---------------------------------------------------------------- state

  const state = {
    topic: null,
    chapters: [],
    cards: [], // flat: { id, ch, chIndex, n, of, card }
    mode: 'course',
    feed: [], // entries: { kind: 'cover'|'card'|'end'|'mixhead', card?, answer? }
    current: 0,
    liked: new Set(),
    saved: new Set(),
    seen: new Set(),
    quiz: new Map(), // card id -> { right, tries }
    recent: [],
  };

  const feedEl = document.getElementById('feed');

  // ---------------------------------------------------------------- saved progress

  // The experiment page keeps progress for us (the frame itself is sandboxed without storage).
  const store = () => (window.Phy && window.Phy.store) || null;
  let saveTimer = 0;
  function saveProgress() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 400);
  }
  function saveNow() {
    const s = store();
    if (!s || !state.topic) return;
    const c = currentCard();
    s.set(
      'progress:' + state.topic.id,
      JSON.stringify({
        v: 1,
        seen: [...state.seen],
        liked: [...state.liked],
        saved: [...state.saved],
        quiz: [...state.quiz],
        at: c ? c.id : state.atId,
        mode: state.mode,
      }),
    );
    s.set('topic', state.topic.id);
  }
  window.addEventListener('pagehide', saveNow);
  function loadProgress(topicId) {
    const s = store();
    if (!s) return Promise.resolve(null);
    return s.get('progress:' + topicId).then((text) => {
      try {
        const p = JSON.parse(text);
        return p && p.v === 1 ? p : null;
      } catch (_) {
        return null;
      }
    });
  }

  function buzz(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (_) {
      /* not allowed here */
    }
  }
  const $ = (id) => document.getElementById(id);

  // ---------------------------------------------------------------- text helpers

  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  }

  /** Tiny markup: paragraphs on blank lines, `code`, **bold**. */
  function inline(text) {
    return esc(text)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br>');
  }
  function paras(text) {
    return String(text)
      .split(/\n\s*\n/)
      .map((p) => '<p>' + inline(p.trim()) + '</p>')
      .join('');
  }

  const KEYWORDS = {
    js: 'const|let|var|function|return|if|else|for|while|do|of|in|new|class|extends|super|this|typeof|instanceof|await|async|try|catch|finally|throw|switch|case|break|continue|default|import|export|from|null|undefined|true|false|yield|delete|void|static|get|set|NaN|Infinity',
    py: 'def|return|if|elif|else|for|while|in|not|and|or|is|None|True|False|class|import|from|as|try|except|finally|raise|with|lambda|yield|pass|break|continue|global|nonlocal|async|await',
  };
  const highlighters = {};
  function highlighter(lang) {
    if (highlighters[lang]) return highlighters[lang];
    const kw = KEYWORDS[lang] || KEYWORDS.js;
    const comment = lang === 'py' ? '#[^\\n]*' : '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/';
    const re = new RegExp(
      '(' + comment + ')' +
        '|(`(?:\\\\[\\s\\S]|[^`\\\\])*`|\'(?:\\\\.|[^\'\\\\\\n])*\'|"(?:\\\\.|[^"\\\\\\n])*")' +
        '|\\b(0x[\\da-fA-F]+|\\d[\\d_]*(?:\\.\\d+)?(?:e[+-]?\\d+)?n?)\\b' +
        '|\\b(' + kw + ')\\b' +
        '|([A-Za-z_$][\\w$]*)(?=\\s*\\()',
      'g',
    );
    highlighters[lang] = re;
    return re;
  }
  function highlight(code, lang) {
    const re = highlighter(lang);
    re.lastIndex = 0;
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(last, m.index));
      const cls = m[1] ? 'c' : m[2] ? 's' : m[3] ? 'n' : m[4] ? 'k' : 'f';
      out += '<span class="' + cls + '">' + esc(m[0]) + '</span>';
      last = re.lastIndex;
    }
    return out + esc(code.slice(last));
  }

  // ---------------------------------------------------------------- building the feed

  function flatten(chapters) {
    const cards = [];
    chapters.forEach((ch, chIndex) => {
      ch.cards.forEach((card, n) => {
        cards.push({ id: ch.id + ':' + n, ch, chIndex, n, of: ch.cards.length, card });
      });
    });
    return cards;
  }

  function pickMix() {
    const pool = state.cards;
    if (!pool.length) return null;
    const recent = new Set(state.recent);
    let total = 0;
    const weights = pool.map((c) => {
      if (recent.has(c.id) && pool.length > state.recent.length) return 0;
      let w = 1;
      if (!state.seen.has(c.id)) w += 2;
      if (c.card.quiz) w += 1.5;
      const q = state.quiz.get(c.id);
      if (q && !q.right) w += 3;
      if (state.saved.has(c.id) || state.liked.has(c.id)) w += 1;
      total += w;
      return w;
    });
    let r = Math.random() * total;
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r <= 0 && weights[i] > 0) {
        state.recent.push(pool[i].id);
        if (state.recent.length > Math.min(25, Math.floor(pool.length / 2))) state.recent.shift();
        return pool[i];
      }
    }
    return pool[pool.length - 1];
  }

  function appendMix(count) {
    for (let i = 0; i < count; i++) {
      const c = pickMix();
      if (!c) return;
      addEntry({ kind: 'card', card: c, mix: true });
    }
  }

  function addEntry(entry) {
    const index = state.feed.length;
    state.feed.push(entry);
    const el = document.createElement('section');
    el.className = 'reel';
    el.dataset.i = String(index);
    feedEl.appendChild(el);
    nearObserver.observe(el);
    currentObserver.observe(el);
  }

  function buildFeed(startAt) {
    feedEl.replaceChildren();
    state.feed = [];
    state.recent = [];
    if (state.mode === 'course') {
      addEntry({ kind: 'cover' });
      for (const c of state.cards) addEntry({ kind: 'card', card: c });
      addEntry({ kind: 'end' });
      appendMix(6);
    } else {
      addEntry({ kind: 'mixhead' });
      appendMix(10);
    }
    const target = startAt || 0;
    state.current = target;
    feedEl.scrollTop = target * feedEl.clientHeight;
    updateChrome();
  }

  // ---------------------------------------------------------------- rendering a reel

  function tagFor(c, label) {
    return (
      '<p class="tag"><span>' + esc(label || 'Ch ' + (c.chIndex + 1) + ' · ' + c.ch.title) + '</span>' +
      '<span class="count">' + (c.n + 1) + '/' + c.of + '</span></p>'
    );
  }

  function renderCover() {
    const t = state.topic;
    const quizzes = state.cards.filter((c) => c.card.quiz).length;
    return (
      '<div class="reel-inner cover">' +
      '<p class="tag"><span>Learning Reels</span></p>' +
      '<h2 class="big">' + esc(t.title) + '<span>.</span></h2>' +
      '<p class="lead">' + inline(t.blurb) + '</p>' +
      '<div class="stats"><div><strong>' + state.chapters.length + '</strong>chapters</div>' +
      '<div><strong>' + state.cards.length + '</strong>cards</div>' +
      '<div><strong>' + quizzes + '</strong>quizzes</div></div>' +
      '<p class="swipe">Swipe up, scroll or press ↓</p>' +
      '</div>'
    );
  }

  function renderEnd() {
    let right = 0;
    for (const q of state.quiz.values()) if (q.right) right++;
    const quizzes = state.cards.filter((c) => c.card.quiz).length;
    return (
      '<div class="reel-inner cover">' +
      '<p class="tag"><span>' + esc(state.topic.title) + ' · complete</span></p>' +
      '<h2 class="big">That’s the course<span>.</span></h2>' +
      '<p class="lead">You reached the end of all ' + state.cards.length + ' cards. Quizzes answered right: ' +
      right + ' of ' + quizzes + '. Keep scrolling: the Mix review shuffles every card, favouring the ones you have not seen and the quizzes you missed. It never runs out.</p>' +
      '<p class="swipe">Keep going</p>' +
      '</div>'
    );
  }

  function renderMixHead() {
    return (
      '<div class="reel-inner cover">' +
      '<p class="tag"><span>' + esc(state.topic.title) + ' · Mix</span></p>' +
      '<h2 class="big">Endless mix<span>.</span></h2>' +
      '<p class="lead">Every card in ' + esc(state.topic.title) + ', shuffled. Unseen cards, quizzes and anything you missed come up more often. Scroll for as long as you like.</p>' +
      '<p class="swipe">Swipe up to start</p>' +
      '</div>'
    );
  }

  function renderCard(entry) {
    const c = entry.card;
    const card = c.card;
    const lang = state.topic.lang || 'js';
    const runnable = card.code && state.topic.runnable && card.run !== false;
    let html = '<div class="reel-inner">';
    html += tagFor(c, entry.mix ? 'Mix · Ch ' + (c.chIndex + 1) + ' · ' + c.ch.title : null);
    if (card.quiz) {
      html += '<h2>' + inline(card.quiz.ask) + '</h2>';
      if (card.b) html += '<div class="body">' + paras(card.b) + '</div>';
    } else {
      html += '<h2>' + inline(card.t) + '</h2>';
      html += '<div class="body">' + paras(card.b) + '</div>';
    }
    if (card.code) {
      html += '<div class="code"><pre><code spellcheck="false" autocapitalize="off" autocorrect="off">' + highlight(card.code, lang) + '</code></pre>';
      if (runnable) {
        // On a quiz, running the code would give the answer away: offer it once answered.
        const hide = card.quiz && entry.answered == null ? ' hidden' : '';
        html +=
          '<div class="code-bar"' + hide + '><button type="button" class="btn primary" data-act="run">▶ Run</button>' +
          '<button type="button" class="btn" data-act="edit">Edit</button>' +
          '<span class="spacer"></span><button type="button" class="btn" data-act="reset" hidden>Reset</button></div>' +
          '<pre class="out" aria-live="polite"></pre>';
      } else if (card.out != null) {
        // Code this frame cannot run: show what it prints (after answering, on a quiz).
        const hide = card.quiz && entry.answered == null ? ' hidden' : '';
        html += '<pre class="out out-static"' + hide + '><span class="out-label">Output</span>' + esc(card.out) + '</pre>';
      }
      html += '</div>';
    }
    if (card.graph) html += '<div class="graph"></div>';
    if (card.quiz) {
      html += '<div class="opts">';
      card.quiz.options.forEach((o, i) => {
        html += '<button type="button" class="opt" data-opt="' + i + '">' + inline(o) + '</button>';
      });
      html += '</div><div class="why" hidden></div>';
    }
    if (card.more) {
      html += '<div class="deeper"><button type="button" class="deeper-btn" data-act="more" aria-expanded="false">Go deeper ↓</button><div class="more" hidden>' + paras(card.more) + '</div></div>';
    }
    return html + '</div>';
  }

  function fill(el) {
    if (el.dataset.filled) return;
    const entry = state.feed[Number(el.dataset.i)];
    if (!entry) return;
    el.dataset.filled = '1';
    if (entry.kind === 'cover') el.innerHTML = renderCover();
    else if (entry.kind === 'end') el.innerHTML = renderEnd();
    else if (entry.kind === 'mixhead') el.innerHTML = renderMixHead();
    else {
      el.innerHTML = renderCard(entry);
      const box = el.querySelector('.graph');
      if (box) mountGraph(box, entry.card.card.graph);
    }
  }

  // ---------------------------------------------------------------- interactive graphs

  const GRAPH_COLORS = ['accent', '#60a5fa', '#f472b6', '#4ade80'];

  /** Compile a maths expression written in JavaScript syntax, with Math's functions in scope. */
  function compile(expr, names) {
    return new Function(...names, 'with (Math) { return (' + expr + '); }');
  }

  function fmt(v) {
    if (typeof v !== 'number') return String(v);
    if (!Number.isFinite(v)) return v > 0 ? '∞' : v < 0 ? '−∞' : 'undefined';
    const r = Math.round(v * 1000) / 1000;
    return (Object.is(r, -0) ? 0 : r).toString().replace('-', '−');
  }

  function niceStep(span) {
    const raw = span / 8;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / p;
    return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
  }

  function mountGraph(box, spec) {
    const params = Object.keys(spec.params || {});
    const values = {};
    for (const k of params) {
      const [min, , , value] = spec.params[k];
      values[k] = value != null ? value : min;
    }
    const scope = ['x', ...params];
    const fns = (spec.fns || []).map((f, i) => {
      const def = typeof f === 'string' ? { f } : f;
      return { ...def, fn: compile(def.f, scope), color: def.color || GRAPH_COLORS[i % GRAPH_COLORS.length] };
    });
    const points = (spec.points || []).map((pt) => ({
      x: compile(String(pt[0]), params),
      y: compile(String(pt[1]), params),
      label: pt[2] || '',
    }));
    const readout = spec.readout || '';

    let html = '<canvas class="graph-canvas" aria-hidden="true"></canvas>';
    if (fns.some((f) => f.label)) {
      html += '<div class="legend">';
      for (const f of fns) if (f.label) html += '<span><i style="background:' + (f.color === 'accent' ? 'var(--accent)' : f.color) + '"></i>' + inline(f.label) + '</span>';
      html += '</div>';
    }
    if (readout) html += '<p class="readout"></p>';
    for (const k of params) {
      const [min, max, step] = spec.params[k];
      html +=
        '<label class="param"><span><b>' + esc(k) + '</b> = <output>' + fmt(values[k]) + '</output></span>' +
        '<input type="range" min="' + min + '" max="' + max + '" step="' + step + '" value="' + values[k] + '" data-param="' + esc(k) + '"></label>';
    }
    box.innerHTML = html;
    const canvas = box.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#f5d547';

    function draw() {
      const w = Math.max(200, box.clientWidth);
      const h = Math.round(Math.min(280, w * 0.62));
      const dpr = window.devicePixelRatio || 1;
      canvas.style.height = h + 'px';
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const [x0, x1] = spec.x || [-10, 10];
      const [y0, y1] = spec.y || [-10 * (h / w), 10 * (h / w)];
      const sx = (x) => ((x - x0) / (x1 - x0)) * w;
      const sy = (y) => h - ((y - y0) / (y1 - y0)) * h;
      const args = params.map((k) => values[k]);

      ctx.clearRect(0, 0, w, h);
      ctx.font = '10px ui-monospace, Menlo, monospace';
      // Boxes already holding text, so point labels can steer clear of them.
      const taken = [];
      const tick = (text, x, y) => {
        ctx.fillText(text, x, y);
        taken.push({ x: x - 2, y: y - 10, w: ctx.measureText(text).width + 4, h: 13 });
      };
      const stepX = spec.step || niceStep(x1 - x0);
      const stepY = spec.step || niceStep(y1 - y0);
      ctx.lineWidth = 1;
      for (let gx = Math.ceil(x0 / stepX) * stepX; gx <= x1 + 1e-9; gx += stepX) {
        ctx.strokeStyle = Math.abs(gx) < 1e-9 ? '#5b5b63' : '#1d1d22';
        ctx.beginPath();
        ctx.moveTo(Math.round(sx(gx)) + 0.5, 0);
        ctx.lineTo(Math.round(sx(gx)) + 0.5, h);
        ctx.stroke();
        if (Math.abs(gx) > 1e-9) {
          ctx.fillStyle = '#6b6b73';
          tick(fmt(gx), sx(gx) + 3, Math.min(h - 4, Math.max(11, sy(0) + 12)));
        }
      }
      for (let gy = Math.ceil(y0 / stepY) * stepY; gy <= y1 + 1e-9; gy += stepY) {
        ctx.strokeStyle = Math.abs(gy) < 1e-9 ? '#5b5b63' : '#1d1d22';
        ctx.beginPath();
        ctx.moveTo(0, Math.round(sy(gy)) + 0.5);
        ctx.lineTo(w, Math.round(sy(gy)) + 0.5);
        ctx.stroke();
        if (Math.abs(gy) > 1e-9) {
          ctx.fillStyle = '#6b6b73';
          tick(fmt(gy), Math.min(w - 24, Math.max(3, sx(0) + 4)), sy(gy) - 3);
        }
      }

      ctx.lineWidth = 2.5;
      ctx.lineJoin = 'round';
      const samples = Math.round(w * 1.5);
      for (const f of fns) {
        ctx.strokeStyle = f.color === 'accent' ? accent() : f.color;
        ctx.setLineDash(f.dashed ? [6, 5] : []);
        ctx.beginPath();
        let drawing = false;
        let lastY = null;
        for (let i = 0; i <= samples; i++) {
          const x = x0 + ((x1 - x0) * i) / samples;
          let y;
          try {
            y = f.fn(x, ...args);
          } catch (_) {
            y = NaN;
          }
          const ok = typeof y === 'number' && Number.isFinite(y);
          // Break the line at gaps and at vertical asymptotes.
          if (!ok || (lastY != null && Math.abs(y - lastY) > (y1 - y0) * 1.5)) {
            drawing = false;
            lastY = ok ? y : null;
            if (!ok) continue;
          }
          const py = Math.max(-h, Math.min(2 * h, sy(y)));
          if (drawing) ctx.lineTo(sx(x), py);
          else ctx.moveTo(sx(x), py);
          drawing = true;
          lastY = y;
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
      const labels = [];
      for (const pt of points) {
        let px;
        let py;
        try {
          px = pt.x(...args);
          py = pt.y(...args);
        } catch (_) {
          continue;
        }
        if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
        ctx.fillStyle = '#f4f4f5';
        ctx.beginPath();
        ctx.arc(sx(px), sy(py), 4.5, 0, Math.PI * 2);
        ctx.fill();
        if (pt.label) labels.push({ text: pt.label, x: sx(px), y: sy(py) });
      }
      // Labels go last: each takes the spot around its point that overlaps
      // the least text, dots and canvas edge, on a dark backing.
      ctx.font = '11px system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      const dots = labels.map((l) => ({ x: l.x - 5, y: l.y - 5, w: 10, h: 10 }));
      const overlap = (a, b) =>
        Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
        Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
      for (const l of labels) {
        const lw = ctx.measureText(l.text).width + 8;
        const lh = 16;
        const spots = [
          [8, -lh - 4], [8, 4], [-lw - 8, -lh - 4], [-lw - 8, 4],
          [-lw / 2, -lh - 8], [-lw / 2, 8], [10, -lh / 2], [-lw - 10, -lh / 2],
        ];
        let best = null;
        for (const [dx, dy] of spots) {
          const r = { x: l.x + dx, y: l.y + dy, w: lw, h: lh };
          const inside = { x: 0, y: 0, w, h };
          let cost = (lw * lh - overlap(r, inside)) * 20;
          for (const t of taken) cost += overlap(r, t);
          for (const d of dots) cost += overlap(r, d) * 4;
          if (!best || cost < best.cost) best = { r, cost };
        }
        const r = best.r;
        ctx.fillStyle = 'rgba(10,10,12,0.85)';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(r.x, r.y, r.w, r.h, 4);
        else ctx.rect(r.x, r.y, r.w, r.h);
        ctx.fill();
        ctx.fillStyle = '#f4f4f5';
        ctx.fillText(l.text, r.x + 4, r.y + lh / 2 + 0.5);
        taken.push(r);
      }
      ctx.textBaseline = 'alphabetic';
      ctx.font = '10px ui-monospace, Menlo, monospace';

      if (readout) {
        const text = readout.replace(/\{([^}]+)\}/g, (_, expr) => {
          try {
            return fmt(compile(expr, params)(...args));
          } catch (_) {
            return '?';
          }
        });
        box.querySelector('.readout').innerHTML = inline(text);
      }
    }

    box.addEventListener('input', (e) => {
      const k = e.target.dataset && e.target.dataset.param;
      if (!k) return;
      values[k] = Number(e.target.value);
      e.target.previousElementSibling.querySelector('output').textContent = fmt(values[k]);
      draw();
    });
    new ResizeObserver(() => draw()).observe(box);
    draw();
  }

  // Fill reels shortly before they scroll into view.
  const nearObserver = new IntersectionObserver(
    (items) => {
      for (const it of items) if (it.isIntersecting) fill(it.target);
    },
    { root: feedEl, rootMargin: '200% 0px' },
  );
  // Track the reel that fills the screen.
  const currentObserver = new IntersectionObserver(
    (items) => {
      for (const it of items) {
        if (it.isIntersecting && it.intersectionRatio >= 0.6) setCurrent(Number(it.target.dataset.i));
      }
    },
    { root: feedEl, threshold: [0.6] },
  );

  function setCurrent(i) {
    state.current = i;
    const entry = state.feed[i];
    if (entry && entry.kind === 'card') state.seen.add(entry.card.id);
    if (i >= state.feed.length - 4) appendMix(8);
    if (entry && entry.kind === 'card') state.atId = entry.card.id;
    updateChrome();
    saveProgress();
  }

  // ---------------------------------------------------------------- chrome: rail, progress, where

  function currentCard() {
    const entry = state.feed[state.current];
    return entry && entry.kind === 'card' ? entry.card : null;
  }

  function updateChrome() {
    const c = currentCard();
    for (const id of ['like-btn', 'save-btn']) $(id).disabled = !c;
    $('like-btn').setAttribute('aria-pressed', String(Boolean(c && state.liked.has(c.id))));
    $('save-btn').setAttribute('aria-pressed', String(Boolean(c && state.saved.has(c.id))));
    $('like-count').textContent = String(state.liked.size);
    const total = state.cards.length || 1;
    $('progress-fill').style.width = ((state.seen.size / total) * 100).toFixed(1) + '%';
    if (c) {
      $('where').textContent =
        (state.mode === 'mix' ? 'Mix · ' : '') + 'Ch ' + (c.chIndex + 1) + ' · ' + c.ch.title + ' · ' + state.seen.size + ' of ' + total + ' seen';
    } else {
      $('where').textContent = state.topic ? state.topic.title + ' · ' + state.seen.size + ' of ' + total + ' seen' : '';
    }
  }

  function toggleSet(set, id) {
    if (set.has(id)) set.delete(id);
    else {
      set.add(id);
      buzz(10);
    }
    updateChrome();
    saveProgress();
  }

  $('like-btn').addEventListener('click', () => {
    const c = currentCard();
    if (c) toggleSet(state.liked, c.id);
  });
  $('save-btn').addEventListener('click', () => {
    const c = currentCard();
    if (c) toggleSet(state.saved, c.id);
  });

  function burst() {
    const b = $('burst');
    b.classList.remove('go');
    void b.offsetWidth;
    b.classList.add('go');
  }

  // Double-tap a card to like it.
  let lastTap = { t: 0, x: 0, y: 0 };
  feedEl.addEventListener('pointerup', (e) => {
    if (e.target.closest('button, .code, a')) return;
    const now = performance.now();
    if (now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
      const c = currentCard();
      if (c) {
        state.liked.add(c.id);
        updateChrome();
        saveProgress();
        burst();
        buzz(12);
      }
      lastTap.t = 0;
      return;
    }
    lastTap = { t: now, x: e.clientX, y: e.clientY };
  });

  // ---------------------------------------------------------------- card interactions

  function runCode(reel) {
    const entry = state.feed[Number(reel.dataset.i)];
    if (!entry || entry.kind !== 'card') return;
    const codeEl = reel.querySelector('.code pre code');
    const out = reel.querySelector('.out');
    const btn = reel.querySelector('[data-act="run"]');
    if (!codeEl || !out || !btn || btn.disabled) return;
    out.replaceChildren();
    btn.disabled = true;
    btn.textContent = 'Running…';
    let lines = 0;
    window.ReelRunner.run(
      codeEl.textContent,
      (text, kind) => {
        lines++;
        const span = document.createElement('span');
        if (kind !== 'log') span.className = kind;
        span.textContent = text + '\n';
        out.appendChild(span);
      },
      { settleMs: 1200 },
    ).then(() => {
      btn.disabled = false;
      btn.textContent = '▶ Run again';
      if (!lines) {
        const span = document.createElement('span');
        span.className = 'none';
        span.textContent = '(no output)';
        out.appendChild(span);
      }
    });
  }

  function setEditing(reel, on) {
    const entry = state.feed[Number(reel.dataset.i)];
    const codeEl = reel.querySelector('.code pre code');
    const edit = reel.querySelector('[data-act="edit"]');
    const lang = state.topic.lang || 'js';
    if (on) {
      const text = codeEl.textContent;
      codeEl.textContent = text;
      try {
        codeEl.contentEditable = 'plaintext-only';
      } catch (_) {
        codeEl.contentEditable = 'true';
      }
      if (codeEl.contentEditable !== 'plaintext-only') codeEl.contentEditable = 'true';
      codeEl.focus();
      edit.textContent = 'Done';
      reel.querySelector('[data-act="reset"]').hidden = false;
    } else {
      codeEl.contentEditable = 'false';
      codeEl.innerHTML = highlight(codeEl.textContent, lang);
      edit.textContent = 'Edit';
    }
    if (entry) entry.editing = on;
  }

  feedEl.addEventListener('click', (e) => {
    const reel = e.target.closest('.reel');
    if (!reel) return;
    const actEl = e.target.closest('[data-act]');
    const optEl = e.target.closest('[data-opt]');
    if (actEl) {
      const act = actEl.dataset.act;
      if (act === 'run') {
        const entry = state.feed[Number(reel.dataset.i)];
        if (entry && entry.editing) setEditing(reel, false);
        runCode(reel);
      } else if (act === 'edit') {
        const entry = state.feed[Number(reel.dataset.i)];
        setEditing(reel, !(entry && entry.editing));
      } else if (act === 'reset') {
        const entry = state.feed[Number(reel.dataset.i)];
        const codeEl = reel.querySelector('.code pre code');
        if (entry && entry.editing) setEditing(reel, false);
        codeEl.innerHTML = highlight(entry.card.card.code, state.topic.lang || 'js');
        reel.querySelector('.out').replaceChildren();
        actEl.hidden = true;
      } else if (act === 'more') {
        const more = actEl.nextElementSibling;
        more.hidden = !more.hidden;
        actEl.setAttribute('aria-expanded', String(!more.hidden));
        actEl.textContent = more.hidden ? 'Go deeper ↓' : 'Less ↑';
      }
    } else if (optEl) {
      answer(reel, Number(optEl.dataset.opt));
    }
  });

  function answer(reel, choice) {
    const entry = state.feed[Number(reel.dataset.i)];
    if (!entry || entry.answered != null) return;
    const quiz = entry.card.card.quiz;
    entry.answered = choice;
    const right = choice === quiz.answer;
    const prev = state.quiz.get(entry.card.id);
    state.quiz.set(entry.card.id, { right, tries: (prev ? prev.tries : 0) + 1 });
    reel.querySelectorAll('.opt').forEach((b, i) => {
      b.disabled = true;
      if (i === quiz.answer) b.classList.add('right');
      else if (i === choice) b.classList.add('wrong');
      else b.classList.add('dim');
    });
    const why = reel.querySelector('.why');
    why.innerHTML =
      '<p>' + (right ? '<strong class="good">Right.</strong> ' : '<strong class="bad">Not quite.</strong> ') + inline(quiz.why) + '</p>';
    why.hidden = false;
    for (const el of reel.querySelectorAll('.code-bar, .out-static')) el.hidden = false;
    buzz(right ? 15 : [30, 50, 30]);
    saveProgress();
  }

  // ---------------------------------------------------------------- navigation

  function go(delta) {
    const i = Math.max(0, Math.min(state.feed.length - 1, state.current + delta));
    if (i >= state.feed.length - 4) appendMix(8);
    feedEl.scrollTo({ top: i * feedEl.clientHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  function jumpTo(i) {
    const el = feedEl.children[i];
    if (el) fill(el);
    feedEl.scrollTop = i * feedEl.clientHeight;
    setCurrent(i);
  }

  document.addEventListener('keydown', (e) => {
    if (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
      if (e.key === 'Escape') {
        const reel = e.target.closest('.reel');
        if (reel) setEditing(reel, false);
      }
      return;
    }
    if (!$('sheet').hidden) {
      if (e.key === 'Escape') closeSheet();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === 'ArrowDown' || k === 'PageDown' || k === 'j' || (k === ' ' && !e.target.closest('button'))) {
      e.preventDefault();
      go(1);
    } else if (k === 'ArrowUp' || k === 'PageUp' || k === 'k') {
      e.preventDefault();
      go(-1);
    } else if (k === 'l') $('like-btn').click();
    else if (k === 's') $('save-btn').click();
    else if (k === 'c') openSheet('chapters');
    else if (k === 'r') {
      const reel = feedEl.children[state.current];
      if (reel) runCode(reel);
    } else if (/^[1-4]$/.test(k)) {
      const reel = feedEl.children[state.current];
      const opt = reel && reel.querySelector('[data-opt="' + (Number(k) - 1) + '"]');
      if (opt && !opt.disabled) opt.click();
    }
  });

  // Keep the current reel in place when the frame is resized.
  new ResizeObserver(() => {
    feedEl.scrollTop = state.current * feedEl.clientHeight;
  }).observe(feedEl);

  // ---------------------------------------------------------------- modes

  function setMode(mode) {
    if (state.mode === mode) return;
    const c = currentCard();
    state.mode = mode;
    for (const b of document.querySelectorAll('.top .mode')) b.setAttribute('aria-checked', String(b.dataset.mode === mode));
    if (mode === 'course' && c) {
      buildFeed(1 + state.cards.indexOf(c));
    } else {
      buildFeed(0);
    }
    saveProgress();
  }
  for (const b of document.querySelectorAll('.top .mode')) b.addEventListener('click', () => setMode(b.dataset.mode));

  // ---------------------------------------------------------------- sheet: chapters, saved, topics

  let sheetTab = 'chapters';
  function openSheet(tab) {
    sheetTab = tab || sheetTab;
    renderSheet();
    $('sheet').hidden = false;
    const first = $('sheet').querySelector('.row.current, .row, [data-close]');
    if (first) first.focus();
  }
  function closeSheet() {
    $('sheet').hidden = true;
    feedEl.focus({ preventScroll: true });
  }
  $('sheet').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) closeSheet();
    const tab = e.target.closest('[data-tab]');
    if (tab) {
      sheetTab = tab.dataset.tab;
      renderSheet();
    }
    const row = e.target.closest('.row');
    if (row) onRow(row);
    if (e.target.closest('[data-reset]') && confirm('Forget what you have seen, liked, saved and answered in ' + state.topic.title + '?')) {
      state.seen = new Set();
      state.liked = new Set();
      state.saved = new Set();
      state.quiz = new Map();
      state.atId = null;
      closeSheet();
      buildFeed(0);
      saveNow();
    }
  });
  $('chapters-btn').addEventListener('click', () => openSheet('chapters'));
  $('topic-btn').addEventListener('click', () => openSheet('topics'));

  function renderSheet() {
    const titles = { chapters: 'Chapters', saved: 'Saved', topics: 'Topics' };
    $('sheet-title').textContent = titles[sheetTab];
    let html =
      '<div class="sheet-tabs">' +
      Object.keys(titles)
        .map((k) => '<button type="button" class="mode" data-tab="' + k + '" aria-pressed="' + (k === sheetTab) + '"' + (k === sheetTab ? ' aria-checked="true"' : '') + '>' + titles[k] + '</button>')
        .join('') +
      '</div>';
    const c = currentCard();
    if (sheetTab === 'chapters') {
      state.chapters.forEach((ch, i) => {
        const ids = ch.cards.map((_, n) => ch.id + ':' + n);
        const seen = ids.filter((id) => state.seen.has(id)).length;
        const quizzes = ch.cards.filter((x) => x.quiz).length;
        html +=
          '<button type="button" class="row' + (c && c.chIndex === i ? ' current' : '') + '" data-chapter="' + i + '">' +
          '<span><span class="name">' + (i + 1) + '. ' + esc(ch.title) + '</span>' +
          '<span class="sub">' + ch.cards.length + ' cards · ' + quizzes + ' quizzes' + (ch.summary ? ' · ' + esc(ch.summary) : '') + '</span>' +
          '<span class="bar"><i style="width:' + ((seen / ch.cards.length) * 100).toFixed(0) + '%"></i></span></span>' +
          '<span class="meta">' + seen + '/' + ch.cards.length + '</span></button>';
      });
      html += '<button type="button" class="reset-btn" data-reset>Reset progress for ' + esc(state.topic.title) + '</button>';
    } else if (sheetTab === 'saved') {
      const saved = state.cards.filter((x) => state.saved.has(x.id));
      if (!saved.length) html += '<p class="empty">Nothing saved yet. Tap the bookmark on a card (or press S) to keep it here.</p>';
      for (const x of saved) {
        html +=
          '<button type="button" class="row" data-card="' + esc(x.id) + '"><span><span class="name">' + inline(x.card.t || x.card.quiz.ask) + '</span>' +
          '<span class="sub">Ch ' + (x.chIndex + 1) + ' · ' + esc(x.ch.title) + '</span></span><span class="meta">' + (x.n + 1) + '/' + x.of + '</span></button>';
      }
    } else {
      for (const t of catalog) {
        html +=
          '<button type="button" class="row' + (state.topic && state.topic.id === t.id ? ' current' : '') + '" data-topic="' + esc(t.id) + '">' +
          '<span><span class="name">' + esc(t.title) + '</span><span class="sub">' + esc(t.tagline || '') + '</span></span>' +
          '<span class="meta">' + esc(t.level || '') + '</span></button>';
      }
      html += '<p class="empty">More topics are on the way.</p>';
    }
    $('sheet-body').innerHTML = html;
  }

  function onRow(row) {
    if (row.dataset.chapter != null) {
      const ch = state.chapters[Number(row.dataset.chapter)];
      const idx = state.cards.findIndex((x) => x.ch === ch);
      closeSheet();
      if (state.mode !== 'course') {
        state.mode = 'course';
        setModeButtons();
        buildFeed(1 + idx);
      } else jumpTo(1 + idx);
    } else if (row.dataset.card) {
      const idx = state.cards.findIndex((x) => x.id === row.dataset.card);
      closeSheet();
      if (state.mode !== 'course') {
        state.mode = 'course';
        setModeButtons();
        buildFeed(1 + idx);
      } else jumpTo(1 + idx);
    } else if (row.dataset.topic) {
      closeSheet();
      const t = catalog.find((x) => x.id === row.dataset.topic);
      if (t && (!state.topic || state.topic.id !== t.id)) openTopic(t);
    }
  }

  // ---------------------------------------------------------------- start

  function setModeButtons() {
    for (const b of document.querySelectorAll('.top .mode')) b.setAttribute('aria-checked', String(b.dataset.mode === state.mode));
  }

  function openTopic(topic) {
    if (state.topic) saveNow();
    $('topic-name').textContent = topic.title;
    document.documentElement.style.setProperty('--accent', topic.accent || '#f5d547');
    Promise.all([loadTopic(topic), loadProgress(topic.id)]).then(
      ([chapters, progress]) => {
        state.topic = topic;
        state.chapters = chapters;
        state.cards = flatten(chapters);
        const known = new Set(state.cards.map((c) => c.id));
        const keep = (list) => new Set((list || []).filter((id) => known.has(id)));
        const p = progress || {};
        state.seen = keep(p.seen);
        state.liked = keep(p.liked);
        state.saved = keep(p.saved);
        state.quiz = new Map((p.quiz || []).filter(([id]) => known.has(id)));
        state.mode = p.mode === 'mix' ? 'mix' : 'course';
        state.atId = known.has(p.at) ? p.at : null;
        setModeButtons();
        const at = state.atId ? state.cards.findIndex((c) => c.id === state.atId) : -1;
        buildFeed(state.mode === 'course' && at >= 0 ? at + 1 : 0);
        feedEl.focus({ preventScroll: true });
      },
      (err) => {
        feedEl.innerHTML = '<section class="reel"><div class="reel-inner"><h2>Could not load this topic</h2><div class="body"><p>' + esc(err.message) + '</p></div></div></section>';
      },
    );
  }

  if (catalog.length) {
    const s = store();
    (s ? s.get('topic') : Promise.resolve(null)).then((id) => {
      openTopic(catalog.find((t) => t.id === id) || catalog[0]);
    });
  }
})();
