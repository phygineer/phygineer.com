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
      }
      html += '</div>';
    }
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
    else el.innerHTML = renderCard(entry);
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
    updateChrome();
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
    else set.add(id);
    updateChrome();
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
        burst();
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
    const bar = reel.querySelector('.code-bar');
    if (bar) bar.hidden = false;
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
      html += '<p class="empty">More topics are on the way: Python, algebra, calculus and more.</p>';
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
        for (const b of document.querySelectorAll('.top .mode')) b.setAttribute('aria-checked', String(b.dataset.mode === 'course'));
        buildFeed(1 + idx);
      } else jumpTo(1 + idx);
    } else if (row.dataset.card) {
      const idx = state.cards.findIndex((x) => x.id === row.dataset.card);
      closeSheet();
      if (state.mode !== 'course') {
        state.mode = 'course';
        for (const b of document.querySelectorAll('.top .mode')) b.setAttribute('aria-checked', String(b.dataset.mode === 'course'));
        buildFeed(1 + idx);
      } else jumpTo(1 + idx);
    } else if (row.dataset.topic) {
      closeSheet();
      const t = catalog.find((x) => x.id === row.dataset.topic);
      if (t && (!state.topic || state.topic.id !== t.id)) openTopic(t);
    }
  }

  // ---------------------------------------------------------------- start

  function openTopic(topic) {
    $('topic-name').textContent = topic.title;
    document.documentElement.style.setProperty('--accent', topic.accent || '#f5d547');
    loadTopic(topic).then(
      (chapters) => {
        state.topic = topic;
        state.chapters = chapters;
        state.cards = flatten(chapters);
        state.seen = new Set();
        state.liked = new Set();
        state.saved = new Set();
        state.quiz = new Map();
        buildFeed(0);
        feedEl.focus({ preventScroll: true });
      },
      (err) => {
        feedEl.innerHTML = '<section class="reel"><div class="reel-inner"><h2>Could not load this topic</h2><div class="body"><p>' + esc(err.message) + '</p></div></div></section>';
      },
    );
  }

  if (catalog.length) openTopic(catalog[0]);
})();
