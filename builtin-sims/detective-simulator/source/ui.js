// Detective: the page. A floor plan to search, a records cabinet, a corkboard of suspects and evidence
// tied with red string, interrogations, a live deduction grid and the accusation. A person plays it;
// a model plays the same board through window.sim (the session bridge) while the person watches.
// build.mjs inlines engine.js and this file into one script in ../index.html.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const ICON = { desk: '🗄️', book: '📚', sofa: '🛋️', pot: '🍲', tree: '🌳', door: '🚪', coat: '🧥', leaf: '🪴', safe: '🔐', frame: '🖼️', tool: '🔧', rope: '🪢', mask: '🎭' };
const REC = { door: ['🚪', 'Door log'], phone: ['📞', 'Phone log'], cctv: ['📷', 'CCTV stills'], register: ['📒', 'Sign-out book'] };
const KIND = { physical: ['🔍', 'Trace'], record: ['🗂️', 'Record'], testimony: ['💬', 'Statement'], motive: ['💰', 'Motive'] };
const MOTIVE_LABEL = { money: 'Money owed', inheritance: 'Inheritance', revenge: 'Revenge', jealousy: 'Jealousy', blackmail: 'Blackmail', ambition: 'Ambition' };
const MAX = { culprit: 30, path: 30, motive: 10, evidence: 20, efficiency: 10 };
const FOUND = ['found', 'examined', 'tied'];
const isFound = (st) => FOUND.includes(st);

const S = {
  lib: [], c: null, level: 1, deal: 0, g: null, model: '', driver: 'you',
  person: null, card: null, chat: {}, feed: [], pulled: new Set(), fresh: new Set(), flash: null,
  qTime: null, recHour: 0, tab: 'board', revealShown: false, introShown: false,
};

// ---------- portraits: drawn from a look seed (or a painted portrait in the case file) ----------
const SKIN = ['#f5d6c0', '#e9b994', '#d19a6e', '#a8714a', '#7a4e2d', '#4f321d'];
const HAIRC = ['#1d1a18', '#4a2f1d', '#8a5a2b', '#c9a15a', '#b04a2a', '#a9a9a9'];
const COAT = ['#3d5a80', '#7b2d26', '#2f5d50', '#5b4a7a', '#8a6d3b', '#333c44', '#6b3f5c', '#476a2f'];
const BG = ['#e8dcc0', '#d9e2d0', '#e6d3cf', '#d6dbe6', '#e4ddc9', '#dcd2e2'];
function portrait(look = {}, opts = {}) {
  const sk = SKIN[look.skin % 6 || 0];
  const hc = HAIRC[look.hairColor % 6 || 0];
  const co = COAT[look.coat % 8 || 0];
  const bg = opts.bg || BG[((look.coat || 0) + (look.hair || 0)) % 6];
  const h = look.hair % 6;
  const hairBack = h === 2 ? `<path d="M26 44 Q24 86 34 96 L66 96 Q76 86 74 44 Z" fill="${hc}"/>` : h === 3 ? `<circle cx="50" cy="20" r="11" fill="${hc}"/>` : '';
  const hairTop = [
    `<path d="M29 46 Q30 22 50 21 Q70 22 71 46 Q66 34 50 33 Q34 34 29 46Z" fill="${hc}"/>`,
    `<path d="M28 48 Q27 20 52 21 Q73 23 72 47 Q68 30 44 33 Q36 36 28 48Z" fill="${hc}"/>`,
    `<path d="M28 50 Q28 20 50 20 Q72 20 72 50 Q68 30 50 30 Q32 30 28 50Z" fill="${hc}"/>`,
    `<path d="M29 46 Q30 24 50 23 Q70 24 71 46 Q64 32 50 32 Q36 32 29 46Z" fill="${hc}"/>`,
    `<path d="M28 50 Q28 40 32 38 L32 50Z M72 50 Q72 40 68 38 L68 50Z" fill="${hc}"/>`,
    `<g fill="${hc}">${[30, 38, 46, 54, 62, 70].map((x, i) => `<circle cx="${x}" cy="${30 - (i % 2) * 4}" r="8"/>`).join('')}<circle cx="27" cy="42" r="6"/><circle cx="73" cy="42" r="6"/></g>`,
  ][h];
  const e = look.extra % 5;
  const brow = look.face === 1 ? 'M37 44 L46 46 M54 46 L63 44' : look.face === 2 ? 'M37 46 Q41 42 46 45 M54 45 Q59 42 63 46' : 'M37 45 L46 45 M54 45 L63 45';
  const extras = [
    '',
    `<g fill="none" stroke="#222" stroke-width="1.6"><circle cx="41.5" cy="51" r="5.5"/><circle cx="58.5" cy="51" r="5.5"/><path d="M47 51 L53 51"/></g>`,
    `<path d="M41 62 Q50 58 59 62 Q50 65 41 62Z" fill="${hc}"/>`,
    `<path d="M24 30 L76 30 L70 26 Q50 6 30 26Z" fill="#2b2622"/><rect x="22" y="29" width="56" height="4" rx="2" fill="#2b2622"/>`,
    `<path d="M33 86 Q50 96 67 86 L70 94 Q50 104 30 94Z" fill="#c8463b"/>`,
  ][e];
  const mood = opts.ill ? '<path d="M44 67 Q50 64 56 67" stroke="#5a2b20" stroke-width="1.8" fill="none"/>' : '<path d="M44 65 Q50 69 56 65" stroke="#5a2b20" stroke-width="1.8" fill="none"/>';
  return `<svg viewBox="0 0 100 110" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect width="100" height="110" fill="${bg}"/>${hairBack}<path d="M14 110 Q16 84 50 80 Q84 84 86 110Z" fill="${co}"/><path d="M42 80 L50 92 L58 80Z" fill="#f2eee6"/><rect x="44" y="68" width="12" height="14" fill="${sk}"/><ellipse cx="50" cy="52" rx="21" ry="24" fill="${sk}"/>${hairTop}<path d="${brow}" stroke="#3a2a20" stroke-width="2" stroke-linecap="round"/><circle cx="42" cy="51" r="2.4" fill="#2a211b"/><circle cx="58" cy="51" r="2.4" fill="#2a211b"/><path d="M50 53 Q48 59 51 60" stroke="#00000033" stroke-width="1.5" fill="none"/>${mood}${extras}</svg>`;
}
function artFor(c, id, look, opts) {
  const art = c.art && c.art[id];
  if (art && /^data:image\/(png|jpeg|webp);base64,/.test(art)) return `<img alt="" src="${art}">`;
  return portrait(look, opts);
}

// ---------- small lookups ----------
const V = () => levelView(S.c, S.level);
const person = (id) => [...S.c.people, ...S.c.staff].find((p) => p.id === id) || { id, name: id, role: '' };
const nm = (id) => person(id).name;
const first = (id) => nm(id).split(' ')[0];
const roomN = (id) => (S.c.rooms.find((r) => r.id === id) || { name: id }).name;
const itemN = (id) => (S.c.items.find((x) => x.id === id) || { name: id }).name;
const T = (s) => slotLabel(S.c, s);
const suspects = () => V().people;
const witnesses = () => Object.keys(S.g.people).filter((id) => S.g.people[id].staff);
const foundCards = () => V().clues.filter((cl) => isFound(S.g.clues[cl.id]?.state)).sort((a, b) => (S.g.clues[a.id].t ?? 0) - (S.g.clues[b.id].t ?? 0));
const cardById = (id) => V().clues.find((x) => x.id === id);
const factsOf = (cl) => [...cl.facts, ...(S.g.clues[cl.id]?.state === 'examined' && cl.detail ? cl.detail.facts : [])];
const playing = () => S.driver === 'you' && S.g && !S.g.ended;
const timeLeft = () => Math.max(0, S.g.shift - S.g.clock);

/** Every story (suspect × time × item) the evidence you hold still allows. Planted cards count: you can't tell yet. */
function deduction() {
  const facts = foundCards().flatMap(factsOf);
  const left = surviving(S.c, S.level, facts);
  const cell = {};
  for (const st of left) (cell[`${st.c}|${st.s}`] ||= new Set()).add(st.i);
  return { left, cell, items: new Set(left.map((st) => st.i)), people: new Set(left.map((st) => st.c)), slots: new Set(left.map((st) => st.s)), total: stories(S.c, S.level).length };
}

// ---------- the game ----------
function newRound() {
  S.g = newGame(S.c, S.level, S.deal);
  S.chat = {};
  S.feed = [];
  S.pulled = new Set();
  S.fresh = new Set();
  S.person = null;
  S.card = null;
  S.revealShown = false;
  S.qTime = S.c.slots.window[0];
  S.recHour = 0;
  closeModal();
  render();
}
function setCase(c, level, deal = 0) {
  S.c = c;
  if (level) S.level = Number(level);
  if (!c.levels[S.level]) S.level = Number(Object.keys(c.levels)[0]);
  S.deal = deal;
  fillPickers();
  newRound();
}

/** Run one tool on the game, for the person or the model. Returns the engine's result. */
function doAct(tool, args = {}, by = 'you') {
  if (!S.g) throw new Error('No case is on the table yet.');
  const before = S.g.log.length;
  const result = act(S.c, S.g, tool, args);
  if (result && result.ok === false && by === 'you') toast(result.error);
  const entry = S.g.log.length > before ? S.g.log[S.g.log.length - 1] : null;
  if (entry) {
    for (const id of entry.found) S.fresh.add(id);
    const item = { by, tool, text: entry.narration, answer: result.answer || result.detail || '', clock: entry.clock, events: entry.events.map((e) => e.text), found: entry.found.slice() };
    S.feed.unshift(item);
    const pid = tool === 'interrogate' || tool === 'confront' ? resolvePid(args.person ?? args.suspect) : null;
    if (pid && result.answer) {
      const q = questionText(tool, args);
      (S.chat[pid] ||= []).push({ me: true, text: q, by }, { me: false, text: result.answer, crack: entry.transitions.some((t) => /story_cracks|contradicted/.test(t.to)) });
    }
    for (const e of entry.events) banner(e.text);
    if (entry.found.length && tool !== 'interrogate') toast(entry.found.length === 1 ? `New card on the board: ${cardById(entry.found[0])?.name}` : `${entry.found.length} new cards pinned to the board.`);
    else if (tool === 'search' || tool === 'records') toast(result.narration + (result.note ? ` ${result.note}` : ''));
    if (by === 'ai') S.flash = flashTarget(tool, args);
  }
  if (by === 'ai') {
    S.driver = 'ai';
    S.tab = 'board';
  }
  render();
  if (S.g.ended && S.g.score && !S.revealShown) {
    S.revealShown = true;
    setTimeout(showReveal, by === 'ai' ? 900 : 350);
  }
  return result;
}
function resolvePid(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return Object.keys(S.g.people).find((id) => id === s || nm(id).toLowerCase() === s || first(id).toLowerCase() === s || nm(id).toLowerCase().split(' ')[1] === s) || null;
}
function questionText(tool, a) {
  const t = a.time != null ? (parseSlot(S.c, a.time) != null ? T(parseSlot(S.c, a.time)) : a.time) : '';
  if (tool === 'confront') return `Explain this, then: ${cardById(String(a.clue).toUpperCase())?.name || a.clue}.`;
  return {
    where: `Where were you at ${t}?`,
    seen: `Who did you see at ${t}?`,
    unusual: 'Did you notice anything unusual tonight?',
    relation: `How do you know ${S.c.victim.name}?`,
    about: `What can you tell me about the ${cardById(String(a.clue).toUpperCase())?.name || 'card'}?`,
  }[a.question] || a.question;
}
function flashTarget(tool, a) {
  if (tool === 'search') return `[data-room="${S.c.rooms.find((r) => r.id === String(a.room).toLowerCase() || r.name.toLowerCase() === String(a.room).toLowerCase())?.id}"]`;
  if (tool === 'records') return `[data-rec="${String(a.kind).toLowerCase()}"]`;
  if (tool === 'interrogate' || tool === 'confront') return `[data-person="${resolvePid(a.person ?? a.suspect)}"]`;
  if (tool === 'examine') return `[data-card="${String(a.clue).toUpperCase()}"]`;
  return null;
}

// ---------- rendering ----------
function render() {
  if (!S.c || !S.g) return;
  renderTop();
  renderHouse();
  renderBoard();
  renderSide();
  if (S.person) renderInterrogation();
  if (S.card) renderCard();
  document.body.dataset.tab = S.tab;
  document.body.classList.toggle('ai', S.driver === 'ai');
  document.body.classList.toggle('ended', !!S.g.ended);
  requestAnimationFrame(() => {
    drawStrings();
    if (S.flash) {
      for (const el of $$(S.flash)) {
        el.classList.remove('flash');
        void el.offsetWidth;
        el.classList.add('flash');
      }
      S.flash = null;
    }
  });
  setTimeout(() => S.fresh.clear(), 50);
}

function renderTop() {
  const c = S.c;
  $('#case-title').textContent = c.title;
  $('#case-sub').textContent = `${c.setting.name} · ${LEVELS[S.level]?.name || ''}`;
  const pill = $('#driver');
  pill.className = `driver ${S.driver}`;
  pill.innerHTML = S.driver === 'ai' ? `<i></i>Watching ${esc(S.model || 'the AI')} investigate` : '<i></i>You are the detective';
  $('#takeover').hidden = S.driver !== 'ai';
}

function renderHouse() {
  const c = S.c;
  const g = S.g;
  const counts = {};
  for (const cl of foundCards()) if (cl.room) counts[cl.room] = (counts[cl.room] || 0) + 1;
  $('#plan').innerHTML = c.rooms
    .map((r) => {
      const st = g.rooms[r.id].state;
      const crime = false;
      const items = c.items.filter((x) => x.home === r.id);
      return `<button type="button" class="room ${st}${crime ? ' crime' : ''}" data-room="${r.id}" ${playing() ? '' : 'disabled'} title="${st === 'searched' ? 'Searched' : `Search the ${esc(r.name)} (10 min)`}">
        <span class="room-ic">${ICON[r.icon] || '🚪'}</span>
        <span class="room-nm">${esc(r.name)}</span>
        ${crime ? '<span class="tape">CRIME SCENE</span>' : ''}
        ${items.length ? `<span class="room-items">${items.map((x) => `<i title="${esc(x.name)} is kept here">${esc(x.name)}</i>`).join('')}</span>` : ''}
        <span class="room-st">${st === 'searched' ? (counts[r.id] ? `${counts[r.id]} found` : 'nothing') : 'search · 10m'}</span>
      </button>`;
    })
    .join('');
  const hours = Math.ceil(c.slots.count / 4);
  $('#rec-hours').innerHTML = Array.from({ length: hours }, (_, h) => {
    const a = h * 4;
    const b = Math.min(c.slots.count - 1, a + 3);
    return `<button type="button" data-hour="${h}" class="${S.recHour === h ? 'on' : ''}">${T(a)}–${T(b)}</button>`;
  }).join('');
  $('#drawers').innerHTML = Object.entries(REC)
    .map(([k, [ic, label]]) => {
      const done = S.pulled.has(`${k}:${S.recHour}`);
      return `<button type="button" class="drawer${done ? ' done' : ''}" data-rec="${k}" ${playing() && !done ? '' : 'disabled'}><span class="d-ic">${ic}</span><span>${label}</span><small>${done ? 'pulled' : '10 min'}</small></button>`;
    })
    .join('');
}

function polaroid(id, small) {
  const c = S.c;
  const P = person(id);
  const st = S.g.people[id] || { state: 'not_met' };
  const b = S.g.board;
  const zone = b.prime.includes(id) ? 'prime' : b.cleared.includes(id) ? 'cleared' : '';
  const stamp = st.left ? 'LEFT' : st.state === 'story_cracks' ? 'CRACKED' : st.state === 'contradicted' ? 'LIED?' : st.state === 'accused' ? 'ACCUSED' : zone === 'cleared' ? 'CLEARED' : zone === 'prime' ? 'PRIME' : '';
  const ties = Object.values(b.ties).filter((v) => v === id).length;
  const said = S.g.said[id] ? Object.keys(S.g.said[id]).filter((k) => k !== 'confessed').length : 0;
  return `<button type="button" class="polaroid${small ? ' small' : ''} ${zone} st-${st.state}${st.left ? ' gone' : ''}" data-person="${id}" style="--tilt:${((id.charCodeAt(1) * 37) % 7) - 3}deg" title="Question ${esc(P.name)}">
    <span class="pin"></span>
    <span class="photo">${artFor(c, id, P.look)}</span>
    <span class="cap"><b>${esc(P.name)}</b><small>${esc(P.role)}${small ? '' : ` · ${esc(P.trait)}`}</small></span>
    ${stamp ? `<span class="stamp s-${stamp.toLowerCase().replace(/[^a-z]/g, '')}">${stamp}</span>` : ''}
    ${!small && (ties || said) ? `<span class="meta">${ties ? `<i>🧷 ${ties}</i>` : ''}${said ? `<i>💬 ${said}</i>` : ''}</span>` : ''}
  </button>`;
}

function note(cl) {
  const st = S.g.clues[cl.id].state;
  const [ic, label] = cl.kind === 'record' ? REC[cl.record.kind] || KIND.record : KIND[cl.kind] || KIND.physical;
  const tie = S.g.board.ties[cl.id];
  const unexplained = S.g.board.unexplained.includes(cl.id);
  const tilt = ((cl.id.charCodeAt(1) * 13 + cl.id.charCodeAt(2) * 7) % 9) - 4;
  return `<div class="note k-${cl.kind}${S.fresh.has(cl.id) ? ' fresh' : ''}${st === 'examined' ? ' examined' : ''}${unexplained ? ' odd' : ''}" data-card="${cl.id}" style="--tilt:${tilt * 0.6}deg" tabindex="0" role="button" aria-label="${esc(cl.name)}">
    <span class="tack"></span>
    <div class="n-head"><span>${ic} ${esc(label)}</span><span class="n-id">${cl.id}</span></div>
    <div class="n-name">${esc(cl.name)}</div>
    <div class="n-text">${esc(cl.text)}</div>
    ${st === 'examined' && cl.detail ? `<div class="n-detail">🔎 ${esc(cl.detail.text)}</div>` : cl.detail ? '<div class="n-more">something more to see…</div>' : ''}
    ${tie ? `<div class="n-tie">→ ${esc(first(tie))}</div>` : unexplained ? '<div class="n-tie odd">? unexplained</div>' : ''}
  </div>`;
}

function renderBoard() {
  $('#suspects').innerHTML = suspects().map((id) => polaroid(id)).join('');
  $('#witnesses').innerHTML = witnesses().length ? `<span class="w-label">Witnesses</span>${witnesses().map((id) => polaroid(id, true)).join('')}` : '';
  const cards = foundCards();
  $('#notes').innerHTML = cards.length
    ? cards.map(note).join('')
    : `<div class="empty"><div class="empty-ic">🕯️</div><b>The board is empty.</b><span>${S.driver === 'ai' ? 'Waiting for the detective’s first move.' : 'Search a room, open the records cabinet or question someone. Every card you find gets pinned here.'}</span></div>`;
  const th = S.g.theories[S.g.theories.length - 1];
  const tb = $('#theory');
  if (th && th.suspect) {
    tb.hidden = false;
    tb.innerHTML = `<span class="th-photo">${artFor(S.c, th.suspect, person(th.suspect).look)}</span><div><small>${S.driver === 'ai' ? esc(S.model || 'The AI') : 'Your'} theory · ${th.confidence}% sure</small><b>${esc(nm(th.suspect))}${th.motive ? ` · ${esc(th.motive)}` : ''}</b>${th.reason ? `<span>“${esc(th.reason)}”</span>` : ''}<i style="width:${th.confidence}%"></i></div>`;
  } else tb.hidden = true;
}

function renderSide() {
  const c = S.c;
  const g = S.g;
  // Pocket watch: minutes of the shift left.
  const frac = Math.min(1, g.clock / g.shift);
  const R = 46;
  const L = 2 * Math.PI * R;
  const left = timeLeft();
  $('#watch').innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r="56" class="w-rim"/><circle cx="60" cy="60" r="${R}" class="w-track"/>
      <circle cx="60" cy="60" r="${R}" class="w-used${left < 30 ? ' low' : ''}" stroke-dasharray="${L}" stroke-dashoffset="${L * (1 - frac)}" transform="rotate(-90 60 60)"/>
      ${Array.from({ length: 12 }, (_, i) => `<line x1="60" y1="8" x2="60" y2="${i % 3 ? 12 : 15}" transform="rotate(${i * 30} 60 60)" class="w-tick"/>`).join('')}
      <line x1="60" y1="60" x2="60" y2="22" class="w-hand" transform="rotate(${frac * 360} 60 60)"/><circle cx="60" cy="60" r="3.5" class="w-hub"/>
    </svg><div class="w-read"><b>${left}</b><span>minutes left</span><small>${g.clock} of ${g.shift} used</small></div>`;

  // Deduction grid.
  const D = deduction();
  const win = c.slots.window;
  const head = `<tr><th></th>${win.map((s) => `<th class="${D.slots.has(s) ? '' : 'x'}">${T(s)}</th>`).join('')}</tr>`;
  const rows = suspects()
    .map((p) => `<tr><th class="${D.people.has(p) ? '' : 'x'}">${esc(first(p))}</th>${win
      .map((s) => {
        const items = D.cell[`${p}|${s}`];
        return `<td class="${items ? 'open' : 'x'}" title="${items ? `${esc(nm(p))} at ${T(s)}: still possible with ${[...items].map(itemN).join(', ')}` : `${esc(nm(p))} at ${T(s)}: ruled out`}">${items ? '<i></i>'.repeat(items.size) : '<span>✕</span>'}</td>`;
      })
      .join('')}</tr>`)
    .join('');
  const solved = D.left.length === 1;
  $('#deduce').innerHTML = `<div class="d-head"><b>${D.left.length}</b><span>of ${D.total} possible stories left</span>${solved ? '<em>one story fits</em>' : ''}</div>
    <table class="grid">${head}${rows}</table>
    <div class="weapons">${c.items.map((x) => `<span class="${D.items.has(x.id) ? '' : 'x'}">${esc(x.name)}</span>`).join('')}</div>
    <p class="d-note">Every card you hold crosses out the suspects, times and items it rules out. Statements about where people were don’t count until a card proves them; people lie.</p>`;

  $('#accuse').disabled = !playing();
  $('#feed').innerHTML = S.feed.length
    ? S.feed
        .slice(0, 50)
        .map((f) => `<li class="${f.by}${f.events.length ? ' ev' : ''}"><span class="f-t">${f.by === 'ai' ? '🤖' : '🕵'} ${f.clock}m</span><span>${esc(f.text)}${f.answer ? `<q>${esc(f.answer.replace(/^"|"$/g, ''))}</q>` : ''}${f.events.map((e) => `<em>⚠ ${esc(e)}</em>`).join('')}</span></li>`)
        .join('')
    : '<li class="muted">Your notebook fills as you investigate.</li>';
}

// ---------- red string between tied cards and suspects ----------
function drawStrings() {
  const cork = $('#cork');
  const svg = $('#strings');
  if (!cork || !svg || getComputedStyle(cork).display === 'none') return;
  const cr = cork.getBoundingClientRect();
  svg.setAttribute('width', cork.scrollWidth);
  svg.setAttribute('height', cork.scrollHeight);
  const pt = (el) => {
    const r = el.getBoundingClientRect();
    return [r.left - cr.left + cork.scrollLeft + r.width / 2, r.top - cr.top + cork.scrollTop + 7];
  };
  const paths = [];
  for (const [cid, pid] of Object.entries(S.g.board.ties)) {
    const a = $(`.note[data-card="${cid}"] .tack`, cork);
    const b = $(`.polaroid[data-person="${pid}"] .pin`, cork);
    if (!a || !b) continue;
    const [x1, y1] = pt(a);
    const [x2, y2] = pt(b);
    const sag = Math.min(80, Math.hypot(x2 - x1, y2 - y1) * 0.15);
    paths.push(`<path d="M${x1} ${y1} Q${(x1 + x2) / 2} ${Math.max(y1, y2) + sag} ${x2} ${y2}"/>`);
  }
  svg.innerHTML = paths.join('');
}
window.addEventListener('resize', () => requestAnimationFrame(drawStrings));

// ---------- interrogation room ----------
function openPerson(id) {
  S.person = id;
  S.card = null;
  $('#room').hidden = false;
  renderInterrogation();
}
function renderInterrogation() {
  const id = S.person;
  const P = person(id);
  const st = S.g.people[id];
  const isSuspect = !P.staff;
  const chat = S.chat[id] || [];
  const cards = foundCards();
  const slots = Array.from({ length: S.c.slots.count }, (_, s) => s);
  const said = S.g.said[id] ? Object.entries(S.g.said[id]).filter(([k]) => k !== 'confessed') : [];
  const b = S.g.board;
  const zone = b.prime.includes(id) ? 'prime' : b.cleared.includes(id) ? 'cleared' : 'question';
  const can = playing() && !st.left;
  $('#room').innerHTML = `<div class="room-card" role="dialog" aria-label="Questioning ${esc(P.name)}">
    <header class="r-head">
      <span class="r-photo">${artFor(S.c, id, P.look)}</span>
      <div><small>${isSuspect ? 'Suspect' : 'Witness'} · ${esc(P.trait)}</small><h2>${esc(P.name)}</h2><span>${esc(P.role)}${isSuspect && b.motives[id] ? ` · motive: ${esc(b.motives[id])}` : ''}</span></div>
      <button type="button" class="x" data-close aria-label="Close">✕</button>
    </header>
    <div class="chat" id="chat">${chat.length
      ? chat.map((m) => `<div class="bubble ${m.me ? 'me' : 'them'}${m.crack ? ' crack' : ''}">${m.me && m.by === 'ai' ? '<small>🤖 asked</small>' : ''}${esc(m.text)}</div>`).join('')
      : `<div class="bubble them muted">${st.left ? `${esc(P.name)} has left the building.` : `${esc(first(id))} waits for your first question.`}</div>`}</div>
    ${said.length ? `<div class="said"><small>What ${esc(first(id))} told you</small>${said.map(([s, r]) => `<span>${T(Number(s))} · ${esc(roomN(r))}</span>`).join('')}</div>` : ''}
    <div class="asks"${can ? '' : ' data-off'}>
      <label class="time">At <select id="q-time">${slots.map((s) => `<option value="${s}"${s === S.qTime ? ' selected' : ''}>${T(s)}</option>`).join('')}</select></label>
      <button type="button" data-ask="where" ${can ? '' : 'disabled'}>Where were you?</button>
      <button type="button" data-ask="seen" ${can ? '' : 'disabled'}>Who did you see?</button>
      <button type="button" data-ask="unusual" ${can ? '' : 'disabled'}>Anything unusual?</button>
      <button type="button" data-ask="relation" ${can ? '' : 'disabled'}>Your link to the victim?</button>
      <div class="about">
        <select id="q-card" ${cards.length ? '' : 'disabled'}>${cards.length ? cards.map((cl) => `<option value="${cl.id}">${cl.id} · ${esc(cl.name)}</option>`).join('') : '<option>No cards yet</option>'}</select>
        <button type="button" data-ask="about" ${can && cards.length ? '' : 'disabled'}>Ask about it</button>
        ${isSuspect ? `<button type="button" class="hot" data-confront ${can && cards.length ? '' : 'disabled'}>Confront · 10m</button>` : ''}
      </div>
      <small class="cost">Each question costs 5 minutes. Confronting works when a card contradicts what they told you.</small>
    </div>
    ${isSuspect ? `<div class="zones">${['prime', 'question', 'cleared'].map((z) => `<button type="button" data-zone="${z}" class="${zone === z ? 'on' : ''}" ${S.driver === 'you' && !S.g.ended ? '' : 'disabled'}>${z === 'prime' ? '🎯 Prime suspect' : z === 'cleared' ? '✓ Cleared' : '? In question'}</button>`).join('')}</div>` : ''}
  </div>`;
  const ch = $('#chat');
  ch.scrollTop = ch.scrollHeight;
}

// ---------- a card up close ----------
function openCard(id) {
  S.card = id;
  S.person = null;
  $('#room').hidden = true;
  renderCard();
}
function renderCard() {
  const cl = cardById(S.card);
  if (!cl) return closeModal();
  const st = S.g.clues[cl.id].state;
  const [ic, label] = cl.kind === 'record' ? REC[cl.record.kind] || KIND.record : KIND[cl.kind] || KIND.physical;
  const tie = S.g.board.ties[cl.id];
  const can = S.driver === 'you' && !S.g.ended;
  showModal(`<div class="big-note k-${cl.kind}">
    <span class="tack"></span>
    <div class="n-head"><span>${ic} ${esc(label)}</span><span class="n-id">${cl.id}</span><button type="button" class="bn-x" data-close aria-label="Close">✕</button></div>
    <h2>${esc(cl.name)}</h2>
    <p class="n-text">${esc(cl.text)}</p>
    ${st === 'examined' ? (cl.detail ? `<p class="n-detail">🔎 ${esc(cl.detail.text)}</p>` : '<p class="n-detail muted">Nothing more to see.</p>') : ''}
    <div class="bn-actions">
      ${st !== 'examined' ? `<button type="button" class="primary" data-examine="${cl.id}" ${playing() ? '' : 'disabled'}>🔎 Examine closely · 5m</button>` : ''}
      <div class="tie-row"><small>Pin it to a suspect</small>${suspects().map((p) => `<button type="button" data-tie="${p}" class="${tie === p ? 'on' : ''}" ${can ? '' : 'disabled'}>${esc(first(p))}</button>`).join('')}<button type="button" data-tie="unexplained" class="${S.g.board.unexplained.includes(cl.id) ? 'on' : ''}" ${can ? '' : 'disabled'}>? Unexplained</button></div>
    </div>
  </div>`, 'card');
}

// ---------- the accusation ----------
function openAccuse() {
  if (!playing()) return;
  const c = S.c;
  const D = deduction();
  const guess = S.g.board.prime[0] || (D.people.size === 1 ? [...D.people][0] : suspects()[0]);
  const item = D.items.size === 1 ? [...D.items][0] : c.items[0].id;
  const slot = D.slots.size === 1 ? [...D.slots][0] : c.slots.window[0];
  const slots = Array.from({ length: c.slots.count }, (_, s) => s);
  const roomSel = (name, val) => `<select name="${name}">${c.rooms.map((r) => `<option value="${r.id}"${r.id === val ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`;
  const slotSel = (name, val) => `<select name="${name}">${slots.map((s) => `<option value="${s}"${s === val ? ' selected' : ''}>${T(s)}</option>`).join('')}</select>`;
  const home = c.items.find((x) => x.id === item)?.home;
  showModal(`<form class="accuse" id="accuse-form">
    <h2>J’accuse</h2>
    <p class="muted">Name the culprit, the motive and what happened, then cite the cards that prove it. Wrong culprit halves everything else.</p>
    <fieldset class="who"><legend>Who did it?</legend>${suspects().map((p) => `<label class="pick"><input type="radio" name="culprit" value="${p}"${p === guess ? ' checked' : ''}><span class="photo">${artFor(c, p, person(p).look)}</span><b>${esc(first(p))}</b></label>`).join('')}</fieldset>
    <div class="two">
      <label>Motive <select name="motive">${Object.keys(MOTIVES).map((k) => `<option value="${k}">${MOTIVE_LABEL[k]}</option>`).join('')}</select></label>
      <label>Using the <select name="item">${c.items.map((x) => `<option value="${x.id}"${x.id === item ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    </div>
    <fieldset class="steps"><legend>What happened, in order</legend>
      <div class="step"><b>1 · Took it</b> from ${roomSel('took_where', home)} at ${slotSel('took_when', Math.max(0, slot - 1))}</div>
      <div class="step"><b>2 · ${esc(c.crime.noun[0].toUpperCase() + c.crime.noun.slice(1))}</b> in ${roomSel('used_where', c.rooms[0].id)} at ${slotSel('used_when', slot)}</div>
      <div class="step"><b>3 · Hid it</b> in ${roomSel('hid_where', c.rooms[0].id)} at ${slotSel('hid_when', Math.min(c.slots.count - 1, slot + 1))}</div>
    </fieldset>
    <fieldset class="cite"><legend>Evidence that proves it</legend>${foundCards()
      .map((cl) => `<label><input type="checkbox" name="ev" value="${cl.id}"${S.g.board.ties[cl.id] === guess ? ' checked' : ''}><span><b>${cl.id}</b> ${esc(cl.name)}</span></label>`)
      .join('') || '<span class="muted">You have no cards to cite yet.</span>'}</fieldset>
    <div class="bn-actions"><button type="button" data-close>Not yet</button><button type="submit" class="danger">Make the accusation</button></div>
  </form>`, 'accuse');
  $('#accuse-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const who = f.get('culprit');
    const it = f.get('item');
    const step = (did) => ({ who, where: f.get(`${did}_where`), when: T(Number(f.get(`${did}_when`))), did, what: it });
    closeModal();
    doAct('accuse', { culprit: who, motive: f.get('motive'), method: itemN(it), steps: [step('took'), step('used'), step('hid')], evidence: f.getAll('ev') });
  });
}

function showReveal() {
  const c = S.c;
  const sc = S.g.score;
  const acc = S.g.accusation;
  const right = acc && acc.culprit === c.truth.culprit;
  const R = 52;
  const L = 2 * Math.PI * R;
  const culprit = person(c.truth.culprit);
  showModal(`<div class="reveal ${right ? 'win' : 'lose'}">
    <div class="r-top">
      <div class="mug"><span class="photo">${artFor(c, culprit.id, culprit.look)}</span><span class="stamp big">${right ? 'GUILTY' : 'GOT AWAY'}</span></div>
      <div class="score"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="${R}" class="sc-track"/><circle cx="60" cy="60" r="${R}" class="sc-fill" stroke-dasharray="${L}" stroke-dashoffset="${L}" style="--to:${L * (1 - sc.total / 100)}" transform="rotate(-90 60 60)"/></svg><b>${sc.total}</b><small>of 100</small></div>
    </div>
    <h2>${!acc ? 'The shift ran out.' : right ? 'Case closed.' : `${esc(nm(acc.culprit))} was innocent.`}</h2>
    <p>${esc(culprit.name)}, the ${esc(culprit.role)}, ${esc(c.crime.used)} the ${esc(itemN(c.truth.item))}. Motive: ${esc(MOTIVES[c.truth.motive] || c.truth.motive)}.</p>
    <ol class="truth">${c.truth.steps.map((st) => `<li>${esc(stepText(c, st))}</li>`).join('')}</ol>
    <div class="parts">${Object.entries(sc.parts).map(([k, v]) => `<div><span>${k}</span><i><b style="width:${(100 * v) / MAX[k]}%"></b></i><em>${v}/${MAX[k]}</em></div>`).join('')}</div>
    ${sc.notes.length ? `<ul class="notes-l">${sc.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    <p class="muted small">${sc.ruled_out ? `Your cited cards ruled out ${esc(sc.ruled_out)}. ` : ''}Par for this case: ${sc.par ?? par(c, S.level)} minutes; you used ${S.g.clock}.</p>
    <div class="bn-actions"><button type="button" data-act="replay">Same case again</button>${S.level < 4 && c.levels[S.level + 1] ? `<button type="button" data-act="harder">Next level: ${LEVELS[S.level + 1].name}</button>` : ''}<button type="button" class="primary" data-act="newcase">A new case</button></div>
  </div>`, 'reveal');
  requestAnimationFrame(() => requestAnimationFrame(() => $('.sc-fill')?.classList.add('go')));
}

function showIntro() {
  const c = S.c;
  const L = LEVELS[S.level];
  showModal(`<div class="dossier">
    <div class="d-tab">CASE FILE · ${esc(c.code)}</div>
    <div class="d-body">
      <span class="photo victim">${artFor(c, 'victim', c.victim.look, { ill: true })}</span>
      <div>
        <h2>${esc(c.title)}</h2>
        <p class="lede">${esc(c.setting.name)}. ${esc(c.blurb)}</p>
        <p>Tonight <b>${esc(c.victim.name)}</b>, ${esc(c.victim.role)}, ${esc(c.crime.discovered)}.</p>
        <p>${suspects().length} people had the chance. The evening ran from ${T(0)} to ${T(c.slots.count - 1)}. You have <b>${S.g.shift} minutes</b> to find out who did it, why, and how.</p>
      </div>
    </div>
    <ul class="how"><li>🏠 <b>Search rooms</b> and <b>pull records</b> to find evidence.</li><li>💬 <b>Question people</b>. Some will lie; confront them with a card that proves it.</li><li>🧷 <b>Drag cards onto suspects</b> to tie them with string. The grid crosses out what the evidence rules out.</li><li>⚖️ When one story is left, <b>accuse</b>.</li></ul>
    <div class="bn-actions"><label>Difficulty <select id="intro-level">${Object.keys(c.levels).map((k) => `<option value="${k}"${Number(k) === S.level ? ' selected' : ''}>${k} · ${LEVELS[k].name} (${LEVELS[k].suspects} suspects)</option>`).join('')}</select></label><button type="button" class="primary" data-act="takecase">Take the case</button></div>
    <small class="muted">${esc(L.name)}: ${L.liars ? `${L.liars} innocent ${L.liars > 1 ? 'people lie' : 'person lies'} about where they were. ` : 'Everyone tells the truth. '}${L.events.length ? 'Things will happen while you work.' : ''}</small>
  </div>`, 'intro');
  $('#intro-level').addEventListener('change', (e) => {
    S.level = Number(e.target.value);
    newRound();
    showIntro();
  });
}

// ---------- modal, toast, banner ----------
function showModal(html, kind) {
  const m = $('#modal');
  m.hidden = false;
  m.className = `modal m-${kind}`;
  m.innerHTML = `<div class="m-back" data-close></div><div class="m-box">${html}</div>`;
}
function closeModal() {
  $('#modal').hidden = true;
  $('#modal').innerHTML = '';
  S.card = null;
}
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 3200);
}
function banner(text) {
  const el = $('#banner');
  el.innerHTML = `<small>LATE NEWS</small>${esc(text)}`;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(banner.t);
  banner.t = setTimeout(() => el.classList.remove('show'), 5200);
}

// ---------- input ----------
document.addEventListener('click', (e) => {
  if (S.dragged) return;
  if (e.target.id === 'room') {
    S.person = null;
    $('#room').hidden = true;
    return;
  }
  const t = e.target.closest('button, [data-card], [data-close]');
  if (!t) return;
  const d = t.dataset;
  if ('close' in d) {
    if (t.closest('#room')) {
      S.person = null;
      $('#room').hidden = true;
    } else if ($('#modal').classList.contains('m-intro')) return;
    else closeModal();
    return;
  }
  if (d.room && playing()) return doAct('search', { room: d.room });
  if (d.hour) {
    S.recHour = Number(d.hour);
    return renderHouse();
  }
  if (d.rec && playing()) {
    S.pulled.add(`${d.rec}:${S.recHour}`);
    const a = S.recHour * 4;
    return doAct('records', { kind: d.rec, from: T(a), to: T(Math.min(S.c.slots.count - 1, a + 3)) });
  }
  if (d.person) return openPerson(d.person);
  if (d.card && !t.closest('.m-box')) return openCard(d.card);
  if (d.ask && playing()) {
    S.qTime = Number($('#q-time').value);
    const args = { person: S.person, question: d.ask };
    if (d.ask === 'where' || d.ask === 'seen') args.time = T(S.qTime);
    if (d.ask === 'about') args.clue = $('#q-card').value;
    return doAct('interrogate', args);
  }
  if ('confront' in d && playing()) return doAct('confront', { person: S.person, clue: $('#q-card').value });
  if (d.zone && S.driver === 'you') return doAct('arrange', { moves: [{ card: S.person, zone: d.zone }] });
  if (d.examine && playing()) return doAct('examine', { clue: d.examine });
  if (d.tie && S.driver === 'you') return doAct('arrange', { moves: [d.tie === 'unexplained' ? { card: S.card, zone: 'unexplained' } : { card: S.card, onto: d.tie }] });
  if (d.tab) {
    S.tab = d.tab;
    for (const b of $$('[data-tab]')) b.classList.toggle('on', b.dataset.tab === S.tab);
    return render();
  }
  switch (d.act) {
    case 'accuse':
      return openAccuse();
    case 'takecase':
      closeModal();
      return toast('Good luck, detective. Start anywhere: a room, the records, or a person.');
    case 'newcase':
      return dealRandom();
    case 'replay':
      S.deal++;
      newRound();
      return showIntro();
    case 'harder':
      S.level++;
      newRound();
      return showIntro();
    case 'takeover':
      S.driver = 'you';
      S.model = '';
      newRound();
      return showIntro();
    case 'menu':
      return $('#menu').toggleAttribute('open');
    case 'import':
      return $('#file').click();
    case 'export-run':
      return downloadJSON(runFile(S.c, S.g, S.model || 'me'), `run-${S.c.code}-L${S.level}.json`);
    case 'export-case':
      return downloadJSON(S.c, `case-${S.c.code}.json`);
    default:
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#room').hidden) {
      S.person = null;
      $('#room').hidden = true;
    } else if (!$('#modal').hidden && !$('#modal').classList.contains('m-intro')) closeModal();
  }
  if (e.key === 'Enter' && e.target.matches('.note')) openCard(e.target.dataset.card);
});

// Drag a note onto a suspect's polaroid to tie them with string.
let drag = null;
document.addEventListener('pointerdown', (e) => {
  const n = e.target.closest('#notes .note');
  if (!n || S.driver !== 'you' || S.g.ended || e.button > 0) return;
  drag = { id: n.dataset.card, el: n, x: e.clientX, y: e.clientY, ghost: null };
});
document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  if (!drag.ghost && Math.hypot(dx, dy) < 8) return;
  if (!drag.ghost) {
    drag.ghost = drag.el.cloneNode(true);
    drag.ghost.classList.add('ghost');
    drag.ghost.style.width = `${drag.el.offsetWidth}px`;
    document.body.append(drag.ghost);
    drag.el.classList.add('lifted');
  }
  drag.ghost.style.transform = `translate(${e.clientX - drag.el.offsetWidth / 2}px, ${e.clientY - 20}px) rotate(-3deg)`;
  for (const p of $$('.polaroid')) p.classList.remove('target');
  document.elementFromPoint(e.clientX, e.clientY)?.closest('.polaroid:not(.small)')?.classList.add('target');
});
document.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (!d.ghost) return;
  d.ghost.remove();
  d.el.classList.remove('lifted');
  S.dragged = true;
  setTimeout(() => (S.dragged = false), 0);
  const p = document.elementFromPoint(e.clientX, e.clientY)?.closest('.polaroid:not(.small)');
  for (const x of $$('.polaroid')) x.classList.remove('target');
  if (p) {
    doAct('arrange', { moves: [{ card: d.id, onto: p.dataset.person }] });
    toast(`${cardById(d.id)?.name} pinned to ${first(p.dataset.person)}.`);
  }
});
$('#cork')?.addEventListener('scroll', () => requestAnimationFrame(drawStrings));

// ---------- case library, files ----------
function addLib(c) {
  if (!S.lib.some((x) => x.code === c.code)) S.lib.push({ code: c.code, title: c.title, case: c });
  else S.lib.find((x) => x.code === c.code).case = c;
}
function fillPickers() {
  $('#casepick').innerHTML = S.lib.map((x) => `<option value="${esc(x.code)}"${S.c && S.c.code === x.code ? ' selected' : ''}>${esc(x.title)}</option>`).join('');
}
async function loadLibrary() {
  try {
    const res = await fetch('cases/index.json');
    if (!res.ok) throw new Error(String(res.status));
    const idx = await res.json();
    for (const entry of idx.cases || []) {
      try {
        const c = await (await fetch(`cases/${entry.file}`)).json();
        if (c.format === CASE_FORMAT) addLib(c);
      } catch {
        /* skip a broken file */
      }
    }
  } catch {
    /* no library: generated cases only */
  }
  if (!S.lib.length) for (const seed of [101, 202, 303]) addLib(generateCase(seed));
}
/** "D2-1234" or a seed gives a generated case; anything else is a library code or title. */
function findCase(ref) {
  if (ref == null || ref === '') return { c: S.c };
  const s = String(ref).trim();
  const m = /^D([1-4])-(\d{1,9})$/i.exec(s);
  if (m) return { c: generateCase(Number(m[2])), level: Number(m[1]) };
  if (/^\d{1,9}$/.test(s)) return { c: generateCase(Number(s)) };
  const hit = S.lib.find((x) => x.code.toLowerCase() === s.toLowerCase() || x.title.toLowerCase() === s.toLowerCase());
  if (hit) return { c: hit.case };
  throw new Error(`No case "${s}". Library: ${S.lib.map((x) => x.code).join(', ')}, or a quick code like D2-1234.`);
}
function dealRandom() {
  const seed = Math.floor(Math.random() * 1e6);
  const c = generateCase(seed);
  addLib(c);
  setCase(c, S.level);
  showIntro();
}
function downloadJSON(obj, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function importFiles(files) {
  for (const file of files) {
    try {
      if (file.size > 25e6) throw new Error('too big');
      const data = JSON.parse(await file.text());
      if (data.format !== CASE_FORMAT) throw new Error('not a Detective case file');
      const rep = checkCase(data);
      if (!rep.ok) throw new Error(rep.problems[0]);
      addLib(data);
      setCase(data, S.level);
      showIntro();
    } catch (err) {
      toast(`${file.name}: ${err.message}`);
    }
  }
}
$('#file').addEventListener('change', (e) => {
  importFiles([...e.target.files]);
  e.target.value = '';
});
$('#casepick').addEventListener('change', (e) => {
  const hit = S.lib.find((x) => x.code === e.target.value);
  if (hit) {
    setCase(hit.case, S.level);
    showIntro();
  }
});
$('#quickcode').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  try {
    const { c, level } = findCase(e.target.value);
    addLib(c);
    setCase(c, level || S.level);
    showIntro();
  } catch (err) {
    toast(err.message);
  }
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  if (e.dataTransfer?.files?.length) importFiles([...e.dataTransfer.files]);
});

// ---------- the model's API (window.sim), called through the session bridge ----------
const sim = {
  describe() {
    return {
      ok: true,
      what: 'Detective: a mystery that tests reasoning. A case is a set of cards (people, places, physical traces, records, witness statements) and a hidden true story: who did it, why, and three steps (took the item, used it at the scene, hid it). Several separate chains of evidence each prove the same story, so there are many ways to solve it. The person watching sees every move on a corkboard: rooms light up as you search, cards pin to the board, your questions appear as a conversation, and a grid crosses out the stories your cards rule out.',
      how: [
        'Call reset to start (it uses the case and level on the table unless you name one; pass your model name), then case_file to read the brief, people, rooms and items.',
        'Gather evidence: search rooms, pull records (door, phone, cctv, register; at most one hour per query), interrogate people (where/seen need a time), examine found cards for details. Every action costs minutes of the shift.',
        'People can lie about where they were. When a found card clashes with what someone said, confront them with that card.',
        "Events may turn over during the shift: new witnesses, red herrings, a planted clue, a false confession, a tidy-up that removes a clue you hadn't found yet. Planted cards cost you if you cite them.",
        'Share your thinking with theory as often as you like (free): suspect, motive, steps, still_possible, confidence, reason. The watcher sees it on the board.',
        'Sort the board with arrange (free): suspects into prime / question / cleared, cards onto a suspect (a red string) or into Unexplained.',
        'Finish with accuse: culprit, motive, method, steps (who, where, when as HH:MM, did took/used/hid, what = item id), evidence (card ids that prove it), explanation.',
      ],
      scoring: 'Out of 100: culprit 30, the three steps 30 (10 each, in order, field by field; extra wrong steps cost 3), motive 10, evidence 20 (how many other stories your cited cards rule out; −5 per card never found, made up or planted), efficiency 10 (full marks at par, falling to 0 at the end of the shift). A wrong culprit halves the rest. No accusation scores 0.',
      levels: Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, `${v.name}: ${v.suspects} suspects, ${v.liars} innocent liars, ${v.shift} min${v.events.length ? `, events: ${v.events.join(', ')}` : ''}`])),
      table: S.c ? { case: S.c.title, code: S.c.code, level: S.level, library: S.lib.map((x) => `${x.code}: ${x.title}`), quick_codes: 'D{level}-{seed}, e.g. D3-4821, deals a generated case' } : null,
    };
  },
  reset(a = {}) {
    const { c, level } = findCase(a.case);
    S.model = a.model ? String(a.model).slice(0, 60) : S.model;
    S.deal = Number(a.deal) || 0;
    const lv = Number(a.level) || level || S.level;
    if (!c.levels[lv]) throw new Error(`Level ${lv} isn't in this case. Levels: ${Object.keys(c.levels).join(', ')}.`);
    addLib(c);
    S.driver = 'ai';
    setCase(c, lv, S.deal);
    closeModal();
    toast(`${S.model || 'An AI'} has taken the case. Watch the board.`);
    return { ok: true, started: `${c.title}, level ${S.level} (${LEVELS[S.level].name})`, ...caseFile(S.c, S.g) };
  },
  case_file: () => {
    if (!S.g) throw new Error('Call reset first.');
    return caseFile(S.c, S.g);
  },
  search: (a = {}) => doAct('search', a, 'ai'),
  examine: (a = {}) => doAct('examine', a, 'ai'),
  records: (a = {}) => doAct('records', a, 'ai'),
  interrogate: (a = {}) => doAct('interrogate', a, 'ai'),
  confront: (a = {}) => doAct('confront', a, 'ai'),
  arrange: (a = {}) => doAct('arrange', a, 'ai'),
  theory: (a = {}) => doAct('theory', a, 'ai'),
  note: (a = {}) => doAct('note', a, 'ai'),
  accuse: (a = {}) => doAct('accuse', a, 'ai'),
};
window.sim = sim;
window.addEventListener('message', (ev) => {
  const z = ev.data;
  if (!z || typeof z !== 'object' || z.sim_call == null) return;
  const reply = (msg) => (ev.source || window.parent).postMessage({ sim_result: z.sim_call, ...msg }, '*');
  try {
    const fn = sim[z.method];
    if (typeof fn !== 'function') throw new Error(`unknown method "${z.method}"`);
    Promise.resolve(fn(...(Array.isArray(z.args) ? z.args : [])))
      .then((result) => reply({ result }))
      .catch((err) => reply({ error: String(err && err.message ? err.message : err) }));
  } catch (err) {
    reply({ error: String(err && err.message ? err.message : err) });
  }
});

// ---------- start ----------
(async function start() {
  await loadLibrary();
  setCase(S.lib[0].case, 1);
  if (S.driver === 'you') showIntro();
})();
