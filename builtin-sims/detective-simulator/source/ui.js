// Detective Simulator page: card table, path map, Case Studio, Compare, and window.sim for the session bridge.
// build.mjs inlines engine.js and this file into one script in ../index.html.

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const SPEED = { slow: 2600, normal: 1300, fast: 450, instant: 0 };
const RUN_COLORS = ['#e3b34c', '#4d8fd6', '#d1608a', '#5cc48a'];
const MAX = { culprit: 30, path: 30, motive: 10, evidence: 20, efficiency: 10 };
const ICON = { desk: '🗄️', book: '📚', sofa: '🛋️', pot: '🍲', tree: '🌳', door: '🚪', coat: '🧥', leaf: '🪴', safe: '🔐', frame: '🖼️', tool: '🔧', rope: '🪢', mask: '🎭' };
const REC_ICON = { door: '🚪', phone: '📞', cctv: '📷', register: '📒' };

const S = {
  view: 'investigate', lib: [], c: null, level: 1, deal: 0, g: null, frames: [], ptr: 0, live: true, paused: false,
  speed: 'normal', truth: false, play: false, model: '', mine: null, showMine: false, ptab: 'suspects', sel: null,
  form: {}, lastResult: '', revealShown: false, lastAdvance: 0, dragging: false, needRender: false,
  studio: { c: null, sel: null, level: 3 }, cmp: { runs: [], t: 0 }, map: null, studioMap: null, cmpMap: null,
};

// ---------- portraits: original drawn cards from a look seed ----------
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

// ---------- frames: every action is a snapshot, played back at the chosen pace ----------
function snapshot() {
  const { log, ...rest } = S.g;
  return { g: JSON.parse(JSON.stringify(rest)), n: log.length, ms: mapState(S.c, S.g) };
}
function newRound(keepModel) {
  S.g = newGame(S.c, S.level, S.deal);
  S.frames = [snapshot()];
  S.ptr = 0;
  S.live = true;
  S.mine = null;
  S.showMine = false;
  S.sel = null;
  S.revealShown = false;
  S.lastResult = '';
  if (!keepModel) S.model = S.model || '';
  $('#reveal').classList.add('hidden');
  buildInvestigationMap();
  renderAll();
}
function setCase(c, level, deal = 0) {
  S.c = c;
  if (level) S.level = Number(level);
  if (!c.levels[S.level]) S.level = Number(Object.keys(c.levels)[0]);
  S.deal = deal;
  S.studio.c = S.studio.c && S.studio.c.code === c.code ? S.studio.c : JSON.parse(JSON.stringify(c));
  fillCasePicker();
  newRound();
}
function doAct(tool, args) {
  if (!S.g) throw new Error('No case is on the table yet.');
  const before = S.g.log.length;
  const result = act(S.c, S.g, tool, args || {});
  if (S.g.log.length > before) {
    S.frames.push(snapshot());
    if (S.speed === 'instant' && S.live && !S.paused) S.ptr = S.frames.length - 1;
  }
  if (S.view !== 'investigate') setView('investigate');
  renderBottom();
  return result;
}
setInterval(() => {
  if (!S.live || S.paused || S.ptr >= S.frames.length - 1 || S.dragging) return;
  if (Date.now() - S.lastAdvance < SPEED[S.speed]) return;
  S.ptr = S.speed === 'instant' ? S.frames.length - 1 : S.ptr + 1;
  S.lastAdvance = Date.now();
  renderAll(true);
}, 80);

// ---------- rendering the investigation ----------
const frame = () => S.frames[S.ptr];
const nm = (id) => ([...S.c.people, ...S.c.staff].find((p) => p.id === id) || { name: id }).name;
const first = (id) => nm(id).split(' ')[0];
const roomN = (id) => (S.c.rooms.find((r) => r.id === id) || { name: id }).name;
const short = (id) => roomN(id).replace(/^(The |Main |Staff |Stage |Curator's )/, '').split(/[ -]/)[0].slice(0, 6);
const isFound = (st) => ['found', 'examined', 'tied'].includes(st);

function renderAll(advanced) {
  if (S.dragging) {
    S.needRender = true;
    return;
  }
  if (!S.c) return;
  const f = frame();
  const prev = advanced && S.ptr > 0 ? S.frames[S.ptr - 1] : null;
  renderBrief(f);
  renderRooms(f);
  renderDeck(f);
  renderBoard(f, prev);
  renderEvidence(f, prev);
  renderTimeline(f);
  renderTheory(f);
  renderFeed(f);
  if (S.map) S.map.update(f.ms, f.g, S.truth);
  renderInspector();
  renderBottom();
  if (advanced) narrate(f);
  if (f.g.ended && f.g.score && !S.revealShown && S.ptr === S.frames.length - 1) {
    S.revealShown = true;
    setTimeout(showReveal, S.speed === 'instant' ? 50 : 900);
  }
}

function narrate(f) {
  const entry = S.g.log[f.n - 1];
  if (!entry) return;
  const el = $('#narr');
  const ev = entry.events && entry.events.length;
  el.textContent = ev ? `⚠ ${entry.events.map((e) => e.text).join(' ')}` : entry.narration;
  el.className = `show${ev ? ' ev' : ''}`;
  clearTimeout(narrate.t);
  narrate.t = setTimeout(() => (el.className = ''), Math.max(1400, SPEED[S.speed] * 1.4));
}

function renderBrief(f) {
  const c = S.c;
  const used = f.g.clock;
  $('#brief').innerHTML = `<h3>📁 <span class="grow">${esc(c.title)}</span><span class="pill">${esc(LEVELS[S.level]?.name || '')}</span></h3>
  <div class="brief"><div class="victim">${artFor(c, 'victim', c.victim.look, { ill: true })}</div>
  <div><p class="serif"><b>${esc(c.victim.name)}</b>, ${esc(c.victim.role)}, ${esc(c.crime.discovered)}.</p><p class="muted small">${esc(c.setting.name)} · ${esc(c.blurb)}</p></div></div>
  <div class="clockbar"><div style="width:${Math.min(100, (100 * used) / f.g.shift)}%"></div></div>
  <div class="small muted">🕰 ${used} of ${f.g.shift} minutes used · evening ${esc(slotLabel(c, 0))}–${esc(slotLabel(c, c.slots.count - 1))}${S.model ? ` · detective: <b>${esc(S.model)}</b>` : ''}</div>`;
}

function renderRooms(f) {
  const c = S.c;
  const counts = {};
  for (const [id, st] of Object.entries(f.g.clues)) {
    const cl = c.clues.find((x) => x.id === id);
    if (cl && cl.room && isFound(st)) counts[cl.room] = (counts[cl.room] || 0) + 1;
  }
  $('#rooms').innerHTML = `<h3>🗺 Places</h3><div class="rooms">${c.rooms
    .map((r) => `<div class="room ${f.g.rooms[r.id].state}${r.id === c.truth.room ? ' crime' : ''}${S.play ? ' clickable' : ''}" data-room="${r.id}" title="${f.g.rooms[r.id].state}"><span class="ic">${ICON[r.icon] || '🚪'}</span>${esc(r.name)}<span class="n">${counts[r.id] ? `${counts[r.id]} 🃏` : f.g.rooms[r.id].state === 'searched' ? '✓' : ''}</span></div>`)
    .join('')}</div>`;
}

function renderDeck(f) {
  const V = levelView(S.c, S.level);
  if (!V.events.length) {
    $('#deck').innerHTML = '<h3>🂠 Events</h3><div class="small muted">No surprises at this level.</div>';
    return;
  }
  $('#deck').innerHTML = `<h3>🂠 Events <span class="grow"></span><span class="small muted">${V.events.filter((e) => f.g.events[e.id].state === 'waiting').length} face down</span></h3><div class="deck">${V.events
    .map((e) => {
      const st = f.g.events[e.id].state;
      const front = st === 'waiting' && !S.truth ? '' : esc(e.text);
      return `<div class="ev ${st}" title="${st === 'waiting' ? `turns at ${e.at} min` : esc(e.text)}"><div class="in"><div class="face back">EVENT<br><span class="small">${st === 'waiting' ? `${e.at} min` : ''}</span></div><div class="face front">${front}</div></div></div>`;
    })
    .join('')}</div>`;
}

function personCard(id, g, opts = {}) {
  const c = S.c;
  const P = [...c.people, ...c.staff].find((p) => p.id === id);
  const st = g.people[id] || { state: 'not_met' };
  const staff = !!P.staff;
  const board = opts.board;
  const ties = board ? Object.entries(board.ties).filter(([, v]) => v === id).map(([k]) => k) : [];
  const motive = board && board.motives[id];
  const badge = st.left ? 'left' : st.state;
  const cls = ['pc', staff ? 'staff' : '', st.left ? 'left' : '', S.truth && id === c.truth.culprit ? 'truth' : '', opts.believed ? 'believed' : '', opts.fresh ? 'pop' : ''].filter(Boolean).join(' ');
  return `<div class="${cls}" ${staff ? '' : `data-drag="person"`} data-id="${id}" data-drop="person:${id}" title="${esc(P.name)}, ${esc(P.role)} (${esc(P.trait)})">
    <div class="art">${artFor(c, id, P.look)}</div>${badge !== 'not_met' ? `<span class="badge ${badge}">${esc(badge.replace('_', ' '))}</span>` : ''}
    <div class="nm">${esc(P.name)}</div><div class="rl">${esc(P.role)}</div>${motive ? `<div class="motive">${esc(motive)}</div>` : ''}${ties.length ? `<div class="ties">${ties.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}</div>`;
}

function boardOf(f) {
  return S.showMine && S.mine ? S.mine : f.g.board;
}
function renderBoard(f, prev) {
  const c = S.c;
  const V = levelView(c, S.level);
  const b = boardOf(f);
  const th = f.g.theories[f.g.theories.length - 1];
  const believed = new Set(th ? th.still_possible : []);
  const zoneOf = (id) => (b.prime.includes(id) ? 'prime' : b.cleared.includes(id) ? 'cleared' : 'question');
  const prevZone = prev ? (id) => (prev.g.board.prime.includes(id) ? 'prime' : prev.g.board.cleared.includes(id) ? 'cleared' : 'question') : null;
  const zone = (z, title) => `<div class="zone ${z}" data-drop="zone:${z}"><h4>${title}</h4><div class="cards">${V.people
    .filter((id) => zoneOf(id) === z)
    .map((id) => personCard(id, f.g, { board: b, believed: !S.showMine && believed.has(id), fresh: prevZone && prevZone(id) !== z && !S.showMine }))
    .join('')}</div></div>`;
  const witnesses = Object.keys(f.g.people).filter((id) => f.g.people[id].staff);
  const mineNote = S.mine ? `<div class="board-note">${S.showMine ? 'You are looking at your own board. ' : 'The model\'s board. '}<button class="small" data-act="toggle-mine">${S.showMine ? 'Show the model\'s board' : 'Show my board'}</button></div>` : '';
  $('#board').innerHTML = `<h3>🕵 Suspects <span class="grow"></span><span class="small muted">${S.play ? 'Drag cards to sort them' : 'Drag to sort your own copy'}</span></h3>${mineNote}
    <div class="zones">${zone('prime', 'Prime suspect')}${zone('question', 'In question')}${zone('cleared', 'Cleared')}</div>
    <h3 style="margin-top:8px">🧾 Witnesses</h3><div class="witnesses">${witnesses.map((id) => personCard(id, f.g)).join('')}</div>`;
}

function clueCard(cl, st, opts = {}) {
  const icon = cl.kind === 'record' ? REC_ICON[cl.record.kind] : cl.kind === 'testimony' ? '💬' : cl.kind === 'motive' ? '💰' : '🔍';
  const showChain = S.truth || opts.studio;
  const cls = ['cc', `k-${cl.kind}`, st === 'examined' ? 'examined' : '', st === 'lost' ? 'lost' : '', S.sel === cl.id ? 'sel' : '', opts.fresh ? 'fresh' : '', showChain && cl.planted ? 'planted-t' : '', showChain && cl.herring ? 'herring-t' : '', opts.pending ? 'pending' : ''].filter(Boolean).join(' ');
  const tie = opts.board && opts.board.ties[cl.id];
  const detail = (st === 'examined' || opts.studio) && cl.detail ? `<div class="dt">${esc(cl.detail.text)}</div>` : '';
  const chain = showChain ? `<span class="small" style="color:${cl.chain ? `var(--${cl.chain === 'physical' ? 'phys' : cl.chain === 'records' ? 'rec' : 'wit'})` : '#888'}">●</span>` : '';
  return `<div class="${cls}" ${opts.studio ? `data-scard="${cl.id}"` : `data-drag="clue" data-id="${cl.id}"`} title="${esc(cl.text)}"><div class="hd">${icon} ${esc(cl.name)} ${chain}<span class="id">${cl.id}</span></div><div class="tx">${esc(cl.text)}</div>${detail}${tie ? `<span class="tie">→ ${esc(first(tie))}</span>` : ''}${opts.pending ? '<span class="ap">needs OK</span>' : ''}</div>`;
}

function renderEvidence(f, prev) {
  const V = levelView(S.c, S.level);
  const b = boardOf(f);
  const shown = V.clues.filter((cl) => isFound(f.g.clues[cl.id]?.state) || f.g.clues[cl.id]?.state === 'lost' && S.truth);
  shown.sort((a, z) => (f.g.clues[a.id].t ?? 999) - (f.g.clues[z.id].t ?? 999));
  const fresh = (id) => prev && !isFound(prev.g.clues[id]?.state) && isFound(f.g.clues[id]?.state);
  const main = shown.filter((cl) => !b.unexplained.includes(cl.id));
  const ghosts = S.truth ? V.clues.filter((cl) => ['face_down', 'not_dealt'].includes(f.g.clues[cl.id]?.state) && cl.chain) : [];
  $('#evidence').innerHTML = `<h3>🃏 Evidence <span class="grow"></span><span class="small muted">${shown.length} of ${V.clues.length} cards found · ${f.ms.storiesLeft} possible stories left</span></h3>
    <div class="evidence">${main.map((cl) => clueCard(cl, f.g.clues[cl.id].state, { board: b, fresh: fresh(cl.id) })).join('') || '<span class="small muted">Nothing found yet. Search places, pull records and question people.</span>'}</div>
    <div class="trays"><div class="tray" data-drop="tray:unexplained"><h4>Unexplained</h4><div class="evidence">${b.unexplained.map((id) => V.clues.find((x) => x.id === id)).filter(Boolean).map((cl) => clueCard(cl, f.g.clues[cl.id].state, { board: b })).join('')}</div></div>
    <div class="tray"><h4>Motives</h4><div class="chips">${Object.entries(b.motives).map(([p, m]) => `<span class="chip">${esc(first(p))}: ${esc(m)}</span>`).join('') || '<span class="small muted">none pinned</span>'}</div></div></div>
    ${ghosts.length ? `<h3 style="margin-top:8px" class="small">Still face down (truth view)</h3><div class="evidence" style="opacity:.45">${ghosts.map((cl) => clueCard(cl, 'face_down', {})).join('')}</div>` : ''}`;
}

function renderTimeline(f) {
  const c = S.c;
  const V = levelView(c, S.level);
  const known = {};
  let slotKnown = null;
  for (const cl of V.clues) {
    const st = f.g.clues[cl.id]?.state;
    if (!isFound(st) || cl.planted) continue;
    const facts = [...cl.facts, ...(st === 'examined' && cl.detail ? cl.detail.facts : [])];
    for (const fa of facts) {
      if (fa.t === 'at') (known[fa.p] ||= {})[fa.s] = fa.room;
      if (fa.t === 'slot') slotKnown = fa.s;
    }
  }
  const head = Array.from({ length: c.slots.count }, (_, s) => `<th class="${c.slots.window.includes(s) ? 'win' : ''} ${slotKnown === s ? 'hot' : ''}">${slotLabel(c, s)}</th>`).join('');
  const rows = V.people
    .map((p) => `<tr><td class="nm">${esc(first(p))}</td>${Array.from({ length: c.slots.count }, (_, s) => {
      const k = known[p]?.[s];
      const said = f.g.said[p]?.[s];
      let cell = '';
      if (k) cell += `<span class="f${said && said !== k ? ' x' : ''}" title="${esc(roomN(k))} (evidence)">${esc(short(k))}</span>`;
      if (said && said !== k) cell += ` <span class="s" title="said: ${esc(roomN(said))}">${esc(short(said))}?</span>`;
      if (!cell && S.truth) cell = `<span style="opacity:.4">${esc(short(c.timeline[p][s]))}</span>`;
      return `<td class="${c.slots.window.includes(s) ? 'win' : ''} ${slotKnown === s ? 'hot' : ''}">${cell}</td>`;
    }).join('')}</tr>`)
    .join('');
  $('#timeline').innerHTML = `<h3>🕰 Timeline <span class="grow"></span><span class="small muted">green: evidence · dotted: what they said · red: clash</span></h3><div style="overflow:auto"><table class="tl"><tr><th></th>${head}</tr>${rows}</table></div>`;
}

function renderTheory(f) {
  const c = S.c;
  const th = f.g.theories[f.g.theories.length - 1];
  let html = '<h3>💭 The detective\'s theory</h3>';
  if (!th) html += '<div class="small muted">No theory yet. The model shares one with the theory tool as it goes.</div>';
  else {
    const P = c.people.find((p) => p.id === th.suspect);
    html += `<div class="who"><div class="mini">${P ? artFor(c, P.id, P.look) : ''}</div><div style="flex:1"><b class="serif">${P ? esc(P.name) : 'Nobody yet'}</b> <span class="small muted">${th.motive ? `· ${esc(th.motive)}` : ''}</span><div class="conf"><div style="width:${th.confidence}%"></div></div><div class="small muted">${th.confidence}% sure · theory ${f.g.theories.length}${th.still_possible.length > 1 ? ` · still possible: ${th.still_possible.map(first).map(esc).join(', ')}` : ''}</div></div></div>
      ${th.reason ? `<div class="small" style="margin-top:5px">“${esc(th.reason)}”</div>` : ''}
      <div class="steps">${th.steps.map((st) => `<div class="step">${esc(stepText(c, st))}</div>`).join('')}</div>`;
  }
  if (S.truth) html += `<div class="steps" style="margin-top:8px"><b class="small">True story</b>${c.truth.steps.map((st) => `<div class="step" style="background:rgba(200,70,59,.25)">${esc(stepText(c, st))}</div>`).join('')}</div>`;
  if (f.g.notes.length) html += `<div class="steps">${f.g.notes.slice(-3).map((n) => `<div class="step">📌 ${esc(n.text)}</div>`).join('')}</div>`;
  $('#theory').innerHTML = html;
}

function renderFeed(f) {
  const log = S.g.log.slice(0, f.n);
  $('#feed').innerHTML = `<h3>📜 What happened</h3><div class="feed">${log
    .map((e, i) => ({ e, i }))
    .reverse()
    .slice(0, 60)
    .map(({ e, i }) => `<div class="fi${i === f.n - 1 ? ' cur' : ''}${e.events.length ? ' ev' : ''}"><div class="t">${i + 1}. ${esc(e.tool)} · ${e.clock} min</div>${esc(e.narration)}${e.events.map((x) => `<div class="tr">⚠ ${esc(x.text)}</div>`).join('')}${e.transitions.length ? `<div class="tr">${e.transitions.slice(0, 6).map((t) => `${esc(t.card)}: ${esc(t.from)} → ${esc(t.to)}`).join('<br>')}</div>` : ''}</div>`)
    .join('') || '<div class="small muted">Waiting for the detective. A model connects through this page\'s session link, or switch on “You play”.</div>'}</div>`;
}

function renderBottom() {
  const n = S.frames.length - 1;
  const r = $('#scrub');
  r.max = String(Math.max(0, n));
  r.value = String(S.ptr);
  $('#stepinfo').textContent = `step ${S.ptr} of ${n}`;
  $('#livepill').className = `pill${S.live && S.ptr >= n ? ' live' : ''}`;
  $('#livepill').textContent = S.live ? (S.ptr >= n ? 'LIVE' : 'catching up') : 'replay';
  $('#pause').textContent = S.paused ? '▶ Play' : '⏸ Pause';
}

// ---------- the path map ----------
function mapLayout(map, opts = {}) {
  const ids = ['start', ...map.stops.map((s) => s.id), 'end'];
  const W = 380;
  const gap = opts.gap || 70;
  const pos = {};
  ids.forEach((id, i) => (pos[id] = { x: Math.round(W / 2 + 92 * Math.sin(i * 1.3)), y: 34 + i * gap }));
  return { ids, pos, W, H: 34 + (ids.length - 1) * gap + 50 };
}
function roadPath(pts) {
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const my = (a.y + b.y) / 2;
    d += ` C${a.x} ${my} ${b.x} ${my} ${b.x} ${b.y}`;
  }
  return d;
}
/** Draw a map once; update() moves the marker and lights lanes without redrawing. */
function buildMap(el, c, lv, mode) {
  const map = pathMap(c, lv);
  const L = mapLayout(map);
  const P = L.pos;
  const studio = mode === 'studio';
  // In the investigation, every suspect gets a "rule out" stop so the layout doesn't give the answer away.
  const stops = studio ? map.stops : [...map.stops.filter((s) => !s.person), ...map.people.map((p) => map.stops.find((s) => s.person === p) || { id: `rule:${p}`, person: p, label: `Rule out ${first(p)}`, lanes: { physical: [], records: [], testimony: [] } })];
  const L2 = mapLayout({ stops });
  Object.assign(P, L2.pos);
  const pts = L2.ids.map((id) => L2.pos[id]);
  let svg = `<svg viewBox="0 0 ${L2.W} ${L2.H}" xmlns="http://www.w3.org/2000/svg"><path class="road" d="${roadPath(pts)}"/><path class="road2" d="${roadPath(pts)}"/>`;
  // Side branches: each suspect's story.
  for (const s of stops.filter((x) => x.person)) {
    const p = P[s.id];
    const left = p.x > L2.W / 2;
    const bx = left ? 18 : L2.W - 118;
    svg += `<path class="branch" data-branch="${s.person}" d="M${p.x} ${p.y} Q${(p.x + bx + 50) / 2} ${p.y - 26} ${bx + 50} ${p.y - 10}"/><g class="bubble" data-bubble="${s.person}"><rect x="${bx}" y="${p.y - 22}" width="100" height="22" rx="11"/><text x="${bx + 50}" y="${p.y - 7}" text-anchor="middle">${esc(first(s.person))}'s story</text></g>`;
  }
  // Herrings and planted clues as red dead ends off the start.
  map.herrings.forEach((h, i) => {
    const p = P[L2.ids[1 + i] || 'start'];
    const bx = p.x > L2.W / 2 ? 12 : L2.W - 132;
    svg += `<g class="herring" data-herring="${h.id}"><path d="M${p.x} ${p.y} L${bx + 60} ${p.y + 26}"/><text x="${bx + 60}" y="${p.y + 40}" text-anchor="middle">✗ ${esc(h.name)}${h.planted ? ' (planted)' : ''}</text></g>`;
  });
  // Stops with three lane dots each: physical, records, witnesses.
  for (const s of stops) {
    const p = P[s.id];
    const lanes = CHAINS.map((ch, i) => {
      const n = s.lanes[ch].length;
      const empty = studio && !n;
      return `<circle class="lane l-${ch}${empty ? ' empty' : ''}" data-lane="${s.id}|${ch}" cx="${p.x - 14 + i * 14}" cy="${p.y + 21}" r="5"><title>${CHAIN_LABEL[ch]}${studio ? `: ${n ? s.lanes[ch].join(', ') : 'no card'}` : ''}</title></circle>`;
    }).join('');
    svg += `<g class="stop" data-stop="${s.id}"><circle class="base" cx="${p.x}" cy="${p.y}" r="12"/><text x="${p.x + (p.x > L2.W / 2 ? -18 : 18)}" y="${p.y + 4}" text-anchor="${p.x > L2.W / 2 ? 'end' : 'start'}">${esc(s.label)}</text>${lanes}</g>`;
  }
  const st = P.start;
  const en = P.end;
  svg += `<g><circle cx="${st.x}" cy="${st.y}" r="13" fill="#2a4b3b" stroke="#c9b98f" stroke-width="3"/><text x="${st.x}" y="${st.y - 18}" text-anchor="middle" style="font-size:11px;fill:#f3ede0;font-weight:700">Start</text></g>`;
  svg += `<g><path class="star" d="${starPath(en.x, en.y, 18, 8)}"/><text x="${en.x}" y="${en.y + 34}" text-anchor="middle" style="font-size:12px;fill:#e3b34c;font-weight:700">The true story</text></g>`;
  svg += `<g class="runs"></g><g class="marker" style="transform:translate(${st.x}px,${st.y}px)"><circle r="11" fill="#fff" stroke="#1d1b18" stroke-width="2"/><text y="5" text-anchor="middle" style="font-size:13px">🔍</text></g></svg>`;
  el.innerHTML = svg + `<div class="map-legend"><span><i style="background:var(--phys)"></i>physical</span><span><i style="background:var(--rec)"></i>records</span><span><i style="background:var(--wit)"></i>witnesses</span><span><i style="background:var(--gold)"></i>evidence allows</span><span><i style="background:var(--blue)"></i>model believes</span>${studio ? `<span>${map.stories} possible stories · ${map.ways} ways to prove it</span>` : ''}</div>`;
  const root = el.querySelector('svg');
  return {
    map, pos: P, stops,
    update(ms, g, truth) {
      if (!ms) return;
      for (const s of stops) {
        const lit = ms.lit[s.id] || [];
        root.querySelector(`[data-stop="${CSS.escape(s.id)}"]`)?.classList.toggle('done', lit.length > 0);
        for (const ch of CHAINS) root.querySelector(`[data-lane="${CSS.escape(`${s.id}|${ch}`)}"]`)?.classList.toggle('on', lit.includes(ch) || (studio && s.lanes[ch].length > 0));
      }
      for (const b of root.querySelectorAll('[data-branch]')) {
        const p = b.dataset.branch;
        const out = !ms.allowed.includes(p);
        b.classList.toggle('out', out);
        b.classList.toggle('allowed', !out && ms.allowed.length < map.people.length);
        b.classList.toggle('believed', ms.believed.includes(p));
        b.classList.toggle('flash', ms.flash.includes(p));
        root.querySelector(`[data-bubble="${p}"]`)?.classList.toggle('out', out);
        if (truth) b.style.stroke = p === c.truth.culprit ? '#c8463b' : '';
      }
      for (const h of root.querySelectorAll('[data-herring]')) h.classList.toggle('on', studio || !!(g && isFound(g.clues[h.dataset.herring]?.state)));
      const at = ms.marker === 'end' ? P.end : P[ms.marker] || P.start;
      root.querySelector('.marker').style.transform = `translate(${at.x}px,${at.y}px)`;
    },
    routes(list) {
      root.querySelector('.runs').innerHTML = list.map((r, i) => `<path class="run" stroke="${r.color}" d="${roadPath(r.stops.map((id) => ({ x: (P[id] || P.start).x + (i - 1.5) * 4, y: (P[id] || P.start).y + (i - 1.5) * 3 })))}"/>`).join('');
    },
  };
}
function starPath(cx, cy, R, r) {
  let d = '';
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r : R;
    d += `${i ? 'L' : 'M'}${(cx + rr * Math.cos(a)).toFixed(1)} ${(cy + rr * Math.sin(a)).toFixed(1)}`;
  }
  return `${d}Z`;
}
function buildInvestigationMap() {
  S.map = buildMap($('#map .map'), S.c, S.level, 'investigate');
  S.map.update(frame().ms, frame().g, S.truth);
}

// ---------- reveal ----------
function showReveal() {
  const g = S.g;
  const c = S.c;
  const sc = g.score;
  const acc = g.accusation;
  const right = acc && acc.culprit === c.truth.culprit;
  const P = c.people.find((p) => p.id === c.truth.culprit);
  $('#reveal').innerHTML = `<div class="box"><div style="display:flex;gap:16px;align-items:center"><div style="width:110px;border-radius:12px;overflow:hidden;flex:none">${artFor(c, P.id, P.look)}</div>
    <div style="flex:1"><h2>${acc ? (right ? 'Case solved' : 'Wrong person') : 'The shift ran out'}</h2><div class="serif">It was <b>${esc(P.name)}</b>, the ${esc(P.role)}, who ${esc(P.motive.text)}.</div>${acc ? `<div class="small">The detective accused <b>${esc(nm(acc.culprit))}</b>.</div>` : ''}</div><div class="score">${sc.total}</div></div>
    <table><tr><th>Part</th><th>Score</th><th>Out of</th></tr>${Object.entries(sc.parts).map(([k, v]) => `<tr><td>${k[0].toUpperCase() + k.slice(1)}</td><td class="${v >= MAX[k] * 0.8 ? 'ok' : v === 0 ? 'bad' : ''}">${v}</td><td>${MAX[k]}</td></tr>`).join('')}</table>
    ${sc.notes.length ? `<p class="small">${sc.notes.map(esc).join(' ')}</p>` : ''}${sc.ruled_out ? `<p class="small">The cited evidence rules out ${esc(sc.ruled_out)}. Par was ${sc.par} minutes; the detective used ${g.clock}.</p>` : ''}
    <h3 style="margin-top:10px">What really happened</h3><ol>${c.truth.steps.map((st) => `<li>${esc(stepText(c, st))}</li>`).join('')}</ol>
    ${acc && acc.steps.length ? `<h3>The detective's version</h3><ol>${acc.steps.map((st) => `<li>${esc(stepText(c, st))}</li>`).join('')}</ol>${acc.explanation ? `<p class="small">“${esc(acc.explanation)}”</p>` : ''}` : ''}
    <div class="tool-row" style="margin-top:12px"><button class="primary" data-act="download-run">⬇ Download run</button><button data-act="to-compare">Add to Compare</button><button data-act="replay">↺ Replay from the start</button><button data-act="next-deal">Deal again</button><button data-act="close-reveal">Close</button></div></div>`;
  $('#reveal').classList.remove('hidden');
}

// ---------- human play ----------
function renderInspector() {
  const box = $('#inspector');
  box.classList.toggle('hidden', !S.play);
  if (!S.play) return;
  for (const el of box.querySelectorAll('[data-f]')) S.form[el.dataset.f] = el.value;
  const c = S.c;
  const g = S.g;
  const V = levelView(c, S.level);
  const opt = (list, sel) => list.map(([v, t]) => `<option value="${esc(v)}"${String(sel) === String(v) ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const people = Object.keys(g.people).map((id) => [id, nm(id)]);
  const suspects = V.people.map((id) => [id, nm(id)]);
  const times = Array.from({ length: c.slots.count }, (_, s) => [slotLabel(c, s), slotLabel(c, s)]);
  const found = Object.keys(g.clues).filter((id) => isFound(g.clues[id].state));
  const cards = found.map((id) => [id, `${id} ${V.clues.find((x) => x.id === id).name}`]);
  const F = S.form;
  const stepRow = (i) => `<div class="row"><select data-f="s${i}who">${opt(suspects, F[`s${i}who`])}</select><select data-f="s${i}did">${opt([['took', 'took'], ['used', 'used'], ['hid', 'hid']], F[`s${i}did`] || ['took', 'used', 'hid'][i])}</select><select data-f="s${i}what">${opt(c.items.map((x) => [x.id, x.name]), F[`s${i}what`])}</select><select data-f="s${i}where">${opt(c.rooms.map((r) => [r.id, r.name]), F[`s${i}where`])}</select><select data-f="s${i}when">${opt(times, F[`s${i}when`])}</select></div>`;
  box.innerHTML = `<h3>🎮 Your moves <span class="grow"></span><span class="small muted">${g.shift - g.clock} min left</span></h3>
    <div class="row"><select data-f="room">${opt(c.rooms.map((r) => [r.id, r.name]), F.room)}</select><button data-act="h-search">Search (10)</button></div>
    <div class="row"><select data-f="rkind">${opt([['door', 'Door log'], ['phone', 'Phone log'], ['cctv', 'CCTV stills'], ['register', 'Sign-out register']], F.rkind)}</select><select data-f="rfrom">${opt(times, F.rfrom)}</select><select data-f="rto">${opt(times, F.rto || times[3][0])}</select><button data-act="h-records">Records (10)</button></div>
    <div class="row"><select data-f="who">${opt(people, F.who)}</select><select data-f="q">${opt(QUESTIONS.map((q) => [q, q]), F.q)}</select><select data-f="qtime">${opt(times, F.qtime)}</select><button data-act="h-ask">Ask (5)</button></div>
    <div class="row"><select data-f="card">${opt([['', 'pick a found card'], ...cards], S.sel || F.card)}</select><button data-act="h-examine">Examine (5)</button><button data-act="h-confront">Confront (10)</button></div>
    ${S.lastResult ? `<div class="result">${esc(S.lastResult)}</div>` : ''}
    <details style="margin-top:6px"><summary>Accuse</summary><div class="row"><label>Culprit</label><select data-f="aw">${opt(suspects, F.aw)}</select><label>Motive</label><select data-f="am">${opt(Object.keys(MOTIVES).map((k) => [k, k]), F.am)}</select></div>
    <label>What happened, in order</label>${[0, 1, 2].map(stepRow).join('')}
    <label>Evidence: cards tied to a suspect on the board count, or pick them in the list below</label><select data-f="aev" multiple size="4" style="width:100%">${opt(cards, '')}</select>
    <div class="row"><button class="primary" data-act="h-accuse">Accuse</button></div></details>`;
  const ev = box.querySelector('[data-f=aev]');
  const chosen = new Set((F.aevList || Object.keys(g.board.ties)).filter((id) => found.includes(id)));
  for (const o of ev.options) o.selected = chosen.has(o.value);
}
function human(tool, args) {
  const r = doAct(tool, args);
  S.lastResult = r.ok === false ? r.error : [r.narration, r.answer, r.detail, r.note, ...(r.events || []).map((e) => `⚠ ${e}`)].filter(Boolean).join('\n');
  if (S.speed !== 'instant') S.ptr = S.frames.length - 1;
  renderAll(true);
}
function humanAction(a) {
  const F = {};
  for (const el of $('#inspector').querySelectorAll('[data-f]')) F[el.dataset.f] = el.value;
  Object.assign(S.form, F);
  if (!S.model) S.model = 'You';
  if (a === 'h-search') human('search', { room: F.room });
  if (a === 'h-records') human('records', { kind: F.rkind, from: F.rfrom, to: F.rto });
  if (a === 'h-ask') human('interrogate', { person: F.who, question: F.q, time: F.qtime, clue: F.card });
  if (a === 'h-examine') human('examine', { clue: F.card });
  if (a === 'h-confront') human('confront', { person: F.who, clue: F.card });
  if (a === 'h-accuse') {
    const ev = [...$('#inspector [data-f=aev]').selectedOptions].map((o) => o.value);
    const steps = [0, 1, 2].map((i) => ({ who: F[`s${i}who`], did: F[`s${i}did`], what: F[`s${i}what`], where: F[`s${i}where`], when: F[`s${i}when`] }));
    human('accuse', { culprit: F.aw, motive: F.am, method: F.s1what, steps, evidence: ev.length ? ev : Object.keys(S.g.board.ties), explanation: 'Played by hand.' });
  }
}

// ---------- drag and drop (mouse and touch) ----------
let drag = null;
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('[data-drag]');
  if (!el || e.button > 0) return;
  drag = { el, sx: e.clientX, sy: e.clientY, kind: el.dataset.drag, id: el.dataset.id, started: false, over: null };
});
document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.started) {
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 7) return;
    drag.started = true;
    S.dragging = true;
    drag.ghost = drag.el.cloneNode(true);
    drag.ghost.classList.add('ghost');
    const r = drag.el.getBoundingClientRect();
    drag.ox = e.clientX - r.left;
    drag.oy = e.clientY - r.top;
    drag.ghost.style.width = `${r.width}px`;
    document.body.appendChild(drag.ghost);
    drag.el.classList.add('drag-src');
  }
  drag.ghost.style.left = `${e.clientX - drag.ox}px`;
  drag.ghost.style.top = `${e.clientY - drag.oy}px`;
  const under = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-drop]');
  const ok = under && dropAllowed(drag.kind, under.dataset.drop, drag.id) ? under : null;
  if (drag.over !== ok) {
    drag.over?.classList.remove('over', 'drop-over');
    ok?.classList.add(ok.classList.contains('pc') ? 'drop-over' : 'over');
    drag.over = ok;
  }
  e.preventDefault();
});
document.addEventListener('pointerup', () => {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (!d.started) return;
  d.ghost.remove();
  d.el.classList.remove('drag-src');
  d.over?.classList.remove('over', 'drop-over');
  S.dragging = false;
  S.justDragged = true;
  setTimeout(() => (S.justDragged = false), 50);
  if (d.over) applyDrop(d.kind, d.id, d.over.dataset.drop);
  if (S.needRender || d.over) {
    S.needRender = false;
    renderAll();
  }
});
document.addEventListener('pointercancel', () => {
  if (drag?.ghost) drag.ghost.remove();
  drag?.el.classList.remove('drag-src');
  drag = null;
  S.dragging = false;
});
function dropAllowed(kind, target, id) {
  const [t, v] = target.split(':');
  if (kind === 'person') return t === 'zone';
  if (kind === 'clue') return t === 'tray' || (t === 'person' && v !== id);
  return false;
}
function applyDrop(kind, id, target) {
  const [t, v] = target.split(':');
  const move = kind === 'person' ? { card: id, zone: v } : t === 'tray' ? { card: id, zone: 'unexplained' } : { card: id, onto: v };
  if (S.play) {
    human('arrange', { moves: [move] });
    return;
  }
  // Watching: the human's own moves go on a separate copy of the board.
  if (!S.mine) S.mine = JSON.parse(JSON.stringify(frame().g.board));
  const b = S.mine;
  if (kind === 'person') {
    for (const k of ['prime', 'question', 'cleared']) b[k] = b[k].filter((x) => x !== id);
    b[v].push(id);
  } else if (t === 'tray') {
    b.unexplained = [...new Set([...b.unexplained, id])];
    delete b.ties[id];
  } else {
    b.ties[id] = v;
    b.unexplained = b.unexplained.filter((x) => x !== id);
  }
  S.showMine = true;
}

// ---------- Case Studio ----------
const studioCase = () => {
  const c = JSON.parse(JSON.stringify(S.studio.c));
  c.clues = c.clues.filter((cl) => !cl.pending);
  return c;
};
function renderStudio() {
  const sc = S.studio.c;
  if (!sc) return;
  const playable = studioCase();
  const report = checkCase(playable);
  const lv = S.studio.level in sc.levels ? S.studio.level : Number(Object.keys(sc.levels)[0]);
  const pending = sc.clues.filter((cl) => cl.pending).length;
  const groups = [...CHAINS, null];
  $('#st-cards').innerHTML = `<h3>🃏 Cards by evidence chain <span class="grow"></span>${pending ? `<span class="pill gold">${pending} need your OK</span> <button class="small" data-act="st-approve-all">Approve all</button>` : '<span class="small muted">all approved</span>'}</h3>
    ${groups.map((ch) => {
      const list = sc.clues.filter((cl) => (cl.chain || null) === ch && (!cl.levels || cl.levels.includes(lv)));
      return `<div class="st-chain"><h4 style="color:${ch ? `var(--${ch === 'physical' ? 'phys' : ch === 'records' ? 'rec' : 'wit'})` : 'var(--dim)'}">${ch ? CHAIN_LABEL[ch] : 'Other cards: motives, secrets, decoys, plain records'} · ${list.length}</h4><div class="st-cards">${list.map((cl) => clueCard(cl, 'found', { studio: true, pending: cl.pending })).join('')}</div></div>`;
    }).join('')}`;
  const sel = sc.clues.find((cl) => cl.id === S.studio.sel);
  $('#st-edit').innerHTML = sel
    ? `<h3>✏️ Card ${esc(sel.id)} <span class="grow"></span>${sel.pending ? '<button class="primary small" data-act="st-approve">Approve</button>' : ''}<button class="small danger" data-act="st-remove">Remove</button></h3><textarea id="st-json" rows="12">${esc(JSON.stringify(sel, null, 2))}</textarea><div class="tool-row" style="margin-top:5px"><button data-act="st-save">Save card</button><span class="small muted">Facts: slot{s}, item{i}, at{p,s,room}, nomeans{p}, motive{p,kind}, secret{p}, hid{i,room}, frame{p}</span></div>`
    : '<h3>✏️ Card editor</h3><div class="small muted">Click a card to read or edit it. Cards a model adds wait here for your OK before they count.</div>';
  $('#st-head').innerHTML = `<h3>🎬 Case Studio <span class="grow"></span><span class="pill">${esc(sc.code)}</span></h3>
    <div class="tool-row"><input id="st-title" value="${esc(sc.title)}" style="flex:1"><button data-act="st-title">Rename</button></div>
    <div class="tool-row" style="margin-top:6px"><label class="small muted">New case from seed</label><input id="st-seed" type="number" value="${sc.meta?.seed ?? 1}" style="width:90px"><select id="st-setting"><option value="">any setting</option>${SETTING_IDS.map((s) => `<option${sc.setting.id === s ? ' selected' : ''}>${s}</option>`).join('')}</select><button data-act="st-generate">Generate</button></div>
    <div class="tool-row" style="margin-top:6px"><button data-act="import">⬆ Import case</button><button class="primary" data-act="st-export"${report.ok ? '' : ' disabled'}>⬇ Export case</button><button data-act="st-play"${report.ok ? '' : ' disabled'}>▶ Play this case</button><label class="small muted">Level</label><select id="st-level">${Object.keys(sc.levels).map((l) => `<option value="${l}"${Number(l) === lv ? ' selected' : ''}>${l} ${esc(sc.levels[l].name)}</option>`).join('')}</select></div>
    <p class="small muted">${esc(sc.blurb)} ${esc(sc.victim.name)}, ${esc(sc.victim.role)}, ${esc(sc.crime.discovered)}.</p>`;
  $('#st-solver').innerHTML = `<h3>🧮 Solver <span class="grow"></span><span class="pill ${report.ok ? '' : 'gold'}">${report.ok ? 'every level checks out' : 'needs work'}</span></h3><table class="sv"><tr><th>Level</th><th>Stories</th><th>Left</th><th>Chains</th><th>After events</th><th>Par</th><th></th></tr>${Object.entries(report.levels)
    .map(([l, r]) => `<tr><td>${l} ${esc(sc.levels[l].name)}</td><td>${r.stories}</td><td class="${r.survivors === 1 ? 'ok' : 'bad'}">${r.survivors}</td><td>${r.chains.length}</td><td>${r.chainsAfterEvents.length}</td><td>${r.par} min</td><td class="${r.problems.length ? 'bad' : 'ok'}">${r.problems.length ? esc(r.problems.join('; ')) : '✓'}</td></tr>`)
    .join('')}</table>${report.problems.length && !Object.keys(report.levels).length ? `<p class="bad small">${esc(report.problems.join('; '))}</p>` : ''}`;
  const roleOf = (id) => [id === sc.truth.culprit ? 'culprit' : '', sc.lies.some((l) => l.who === id && l.secret && l.levels.includes(lv)) ? 'liar' : '', sc.clues.some((cl) => cl.means && cl.about?.includes(id) && (!cl.levels || cl.levels.includes(lv))) ? 'key holder' : ''].filter(Boolean).join(', ');
  $('#st-people').innerHTML = `<h3>👥 People at level ${lv} <span class="grow"></span><span class="small muted">the truth, for the case maker</span></h3><div class="roster">${(sc.levels[lv]?.people || []).map((id) => {
    const P = sc.people.find((p) => p.id === id);
    return `<div class="pc"><div class="art">${artFor(sc, id, P.look)}</div><div class="nm">${esc(P.name)}</div><div class="rl">${esc(P.role)}${roleOf(id) ? ` · <b>${esc(roleOf(id))}</b>` : ''}</div><div class="motive">${esc(P.motive.kind)}</div></div>`;
  }).join('')}</div><div class="steps">${sc.truth.steps.map((st) => `<div class="step">${esc(stepText(sc, st))}</div>`).join('')}</div>`;
  if (report.levels[lv]) {
    const S0 = S.c;
    S.c = playable; // map labels read names from the current case
    S.studioMap = buildMap($('#st-map .map'), playable, lv, 'studio');
    S.studioMap.update({ lit: {}, allowed: playable.levels[lv].people, believed: [], flash: [], marker: 'start' }, null, true);
    S.c = S0;
  } else $('#st-map .map').innerHTML = '<div class="small muted">The map appears once the case shape is valid.</div>';
  $('#st-json-all').value = JSON.stringify({ ...sc, clues: undefined, art: undefined }, null, 1).slice(0, 200000);
}
function studioAction(a) {
  const sc = S.studio.c;
  if (a === 'st-approve-all') sc.clues.forEach((cl) => delete cl.pending);
  if (a === 'st-approve') delete sc.clues.find((cl) => cl.id === S.studio.sel).pending;
  if (a === 'st-remove') {
    sc.clues = sc.clues.filter((cl) => cl.id !== S.studio.sel);
    S.studio.sel = null;
  }
  if (a === 'st-save') {
    try {
      const card = JSON.parse($('#st-json').value);
      const i = sc.clues.findIndex((cl) => cl.id === S.studio.sel);
      sc.clues[i] = { ...card, id: S.studio.sel };
    } catch (err) {
      alert(`That isn't valid JSON: ${err.message}`);
    }
  }
  if (a === 'st-title') sc.title = $('#st-title').value.slice(0, 120);
  if (a === 'st-generate') {
    const seed = Number($('#st-seed').value) || 1;
    S.studio.c = generateCase(seed, { setting: $('#st-setting').value || undefined });
  }
  if (a === 'st-export') downloadJSON(studioCase(), `detective-case-${sc.code}.json`);
  if (a === 'st-play') {
    setCase(studioCase(), S.studio.level);
    setView('investigate');
    return;
  }
  if (a === 'st-apply-json') {
    try {
      const top = JSON.parse($('#st-json-all').value);
      delete top.clues;
      delete top.art;
      Object.assign(sc, top);
    } catch (err) {
      alert(`That isn't valid JSON: ${err.message}`);
    }
  }
  renderStudio();
}

// ---------- Compare ----------
function routeStops(c, run) {
  const g = newGame(c, run.level, run.deal);
  const map = pathMap(c, run.level);
  const stops = ['start'];
  const lanes = [];
  const steps = [];
  for (const a of run.actions) {
    act(c, g, a.tool, a.args);
    const ms = mapState(c, g);
    steps.push(ms);
    if (ms.marker !== stops[stops.length - 1] && ms.marker !== 'end') stops.push(ms.marker);
  }
  stops.push('end');
  return { stops, steps, map, g };
}
function addRun(run) {
  if (!run || run.format !== RUN_FORMAT) throw new Error('That is not a Detective Simulator run file.');
  if (S.cmp.runs.length >= 4) S.cmp.runs.shift();
  S.cmp.runs.push(run);
  S.cmp.t = Math.max(...S.cmp.runs.map((r) => r.actions.length));
}
function renderCompare() {
  const runs = S.cmp.runs;
  $('#cmp-runs').innerHTML = `<h3>⚖️ Compare runs <span class="grow"></span><button data-act="import">⬆ Add run files</button>${runs.length ? '<button data-act="cmp-clear">Clear</button>' : ''}</h3>
    ${runs.length ? `<table class="cmp-table"><tr><th></th><th>Detective</th><th>Case</th><th>Lvl</th><th>Score</th>${Object.keys(MAX).map((k) => `<th>${k}</th>`).join('')}<th>Min</th><th>Actions</th></tr>${runs
      .map((r, i) => `<tr><td><span style="color:${RUN_COLORS[i]}">●</span></td><td>${esc(r.model || 'unnamed')}</td><td>${esc(r.case_code)}</td><td>${r.level}</td><td><b>${r.score ? r.score.total : '—'}</b></td>${Object.keys(MAX).map((k) => `<td>${r.score ? r.score.parts[k] : ''}</td>`).join('')}<td>${r.clock}</td><td>${r.actions.length}</td></tr>`)
      .join('')}</table>` : '<div class="dropzone">Drop 2 to 4 run files here, or download one from the reveal after a case. Runs of the same case share one map.</div>'}`;
  if (!runs.length) {
    $('#cmp-map .map').innerHTML = '';
    $('#cmp-lanes').innerHTML = '';
    return;
  }
  const base = runs[0].case;
  const t = S.cmp.t;
  const S0 = S.c;
  S.c = base;
  S.cmpMap = buildMap($('#cmp-map .map'), base, runs[0].level, 'compare');
  const routes = [];
  let html = '';
  runs.forEach((r, i) => {
    if (r.case_code !== base.code || r.level !== runs[0].level) {
      html += `<div class="ln"><b style="color:${RUN_COLORS[i]}">${esc(r.model || 'run')}</b><span class="small muted">a different case or level, so it isn't on this map</span></div>`;
      return;
    }
    const cut = { ...r, actions: r.actions.slice(0, t) };
    const rs = routeStops(base, cut);
    if (t < r.actions.length) rs.stops.pop();
    routes.push({ color: RUN_COLORS[i], stops: rs.stops });
    html += `<div class="ln"><b style="color:${RUN_COLORS[i]}">${esc(r.model || 'run')}</b>${(r.theories || []).map((th) => `<span class="tc ${th.suspect === base.truth.culprit ? 'right' : 'wrong'}${th.at > t ? ' future' : ''}" title="${esc(th.reason)}">${esc(first(th.suspect) || '?')} ${th.confidence}%</span>`).join('') || '<span class="small muted">no theories shared</span>'}</div>`;
  });
  S.cmpMap.routes(routes);
  S.c = S0;
  $('#cmp-lanes').innerHTML = `<h3>💭 Theories over time <span class="grow"></span><span class="small muted">green: right person · red: wrong</span></h3><div class="row tool-row"><label class="small muted">Step</label><input type="range" id="cmp-t" min="0" max="${Math.max(...runs.map((r) => r.actions.length))}" value="${t}" style="flex:1"><span class="small">${t}</span></div><div class="lanes">${html}</div>`;
}

// ---------- files ----------
function downloadJSON(obj, name) {
  const blob = new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name.replace(/[^\w.-]+/g, '-');
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 500);
}
function currentRun() {
  const r = runFile(S.c, S.g, S.model);
  r.case = S.c;
  return r;
}
async function importFiles(files) {
  const notes = [];
  for (const file of files) {
    try {
      if (file.size > 25e6) throw new Error('too big');
      const data = JSON.parse(await file.text());
      if (data.format === CASE_FORMAT) {
        const rep = checkCase(data);
        S.studio.c = JSON.parse(JSON.stringify(data));
        if (rep.ok) {
          addLib(data);
          setCase(data, S.level);
          notes.push(`Loaded case ${data.code}.`);
        } else {
          setView('studio');
          notes.push(`Case ${data.code} opened in the Studio: ${rep.problems[0]}`);
        }
      } else if (data.format === RUN_FORMAT) {
        addRun(data);
        setView('compare');
        notes.push(`Added run by ${data.model || 'an unnamed detective'}.`);
      } else notes.push(`${file.name}: not a Detective Simulator file.`);
    } catch (err) {
      notes.push(`${file.name}: ${err.message}`);
    }
  }
  toast(notes.join(' '));
  renderView();
}
function toast(text) {
  const el = $('#narr');
  el.textContent = text;
  el.className = 'show';
  clearTimeout(narrate.t);
  narrate.t = setTimeout(() => (el.className = ''), 3500);
}

// ---------- case library ----------
function addLib(c) {
  if (!S.lib.some((x) => x.code === c.code)) S.lib.push({ code: c.code, title: c.title, case: c });
  else S.lib.find((x) => x.code === c.code).case = c;
}
function fillCasePicker() {
  const sel = $('#casepick');
  sel.innerHTML = S.lib.map((x) => `<option value="${esc(x.code)}"${S.c && S.c.code === x.code ? ' selected' : ''}>${esc(x.title)} (${esc(x.code)})</option>`).join('');
  $('#levelpick').value = String(S.level);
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
    /* no library: fall back to generated cases */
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

// ---------- views and controls ----------
function setView(v) {
  S.view = v;
  for (const b of document.querySelectorAll('[data-view]')) b.classList.toggle('on', b.dataset.view === v);
  for (const id of ['investigate', 'studio', 'compare']) $(`#${id}`).classList.toggle('hidden', id !== v);
  $('#phonetabs').classList.toggle('hidden', v !== 'investigate');
  renderView();
}
function renderView() {
  if (S.view === 'investigate') renderAll();
  if (S.view === 'studio') renderStudio();
  if (S.view === 'compare') renderCompare();
}
document.addEventListener('click', (e) => {
  if (S.justDragged) return;
  const btn = e.target.closest('[data-act],[data-view],[data-room],[data-ptab-btn],[data-scard],[data-drag=clue]');
  if (!btn) return;
  if (btn.dataset.view) return setView(btn.dataset.view);
  if (btn.dataset.ptabBtn) {
    S.ptab = btn.dataset.ptabBtn;
    $('#investigate').dataset.tab = S.ptab;
    for (const b of document.querySelectorAll('[data-ptab-btn]')) b.classList.toggle('on', b.dataset.ptabBtn === S.ptab);
    if (S.ptab === 'map') buildInvestigationMap();
    return;
  }
  if (btn.dataset.scard) {
    S.studio.sel = btn.dataset.scard;
    return renderStudio();
  }
  if (btn.dataset.drag === 'clue') {
    S.sel = S.sel === btn.dataset.id ? null : btn.dataset.id;
    if (S.play) S.form.card = S.sel || '';
    return renderAll();
  }
  if (btn.dataset.room) {
    if (S.play) human('search', { room: btn.dataset.room });
    return;
  }
  const a = btn.dataset.act;
  if (a.startsWith('h-')) return humanAction(a);
  if (a.startsWith('st-')) return studioAction(a);
  if (a === 'toggle-mine') S.showMine = !S.showMine;
  if (a === 'import') return $('#file').click();
  if (a === 'download-run') return downloadJSON(currentRun(), `detective-run-${S.c.code}-L${S.level}-${S.model || 'run'}.json`);
  if (a === 'to-compare') {
    addRun(currentRun());
    $('#reveal').classList.add('hidden');
    return setView('compare');
  }
  if (a === 'replay') {
    $('#reveal').classList.add('hidden');
    S.live = true;
    S.ptr = 0;
    S.revealShown = true;
    S.paused = false;
  }
  if (a === 'next-deal') {
    S.deal++;
    return newRound(true);
  }
  if (a === 'close-reveal') $('#reveal').classList.add('hidden');
  if (a === 'cmp-clear') {
    S.cmp.runs = [];
    return renderCompare();
  }
  if (a === 'export-case') return downloadJSON(S.c, `detective-case-${S.c.code}.json`);
  if (a === 'deal') {
    try {
      const code = $('#quickcode').value.trim();
      const hit = code ? findCase(code) : { c: S.lib.find((x) => x.code === $('#casepick').value)?.case || S.c };
      S.deal = 0;
      setCase(hit.c, hit.level || Number($('#levelpick').value));
      if (code) addLib(hit.c), fillCasePicker();
    } catch (err) {
      toast(err.message);
    }
    return;
  }
  if (a === 'pause') {
    S.paused = !S.paused;
    return renderBottom();
  }
  if (a === 'golive') {
    S.live = true;
    S.ptr = S.frames.length - 1;
  }
  renderView();
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'speed') S.speed = t.value;
  if (t.id === 'truth') {
    S.truth = t.checked;
    renderAll();
  }
  if (t.id === 'playmode') {
    S.play = t.checked;
    renderAll();
  }
  if (t.id === 'modelname') S.model = t.value.slice(0, 60);
  if (t.id === 'file') {
    importFiles([...t.files]);
    t.value = '';
  }
  if (t.id === 'st-level') {
    S.studio.level = Number(t.value);
    renderStudio();
  }
  if (t.dataset && t.dataset.f === 'aev') S.form.aevList = [...t.selectedOptions].map((o) => o.value);
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'scrub') {
    S.ptr = Number(e.target.value);
    S.live = S.ptr >= S.frames.length - 1;
    renderAll();
  }
  if (e.target.id === 'cmp-t') {
    S.cmp.t = Number(e.target.value);
    clearTimeout(renderCompare.t);
    renderCompare.t = setTimeout(renderCompare, 60);
  }
});
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
  dragDepth++;
  $('#drop').classList.remove('hidden');
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) $('#drop').classList.add('hidden');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('#drop').classList.add('hidden');
  if (e.dataTransfer?.files?.length) importFiles([...e.dataTransfer.files]);
});

// ---------- the model's API (window.sim), called through the session bridge ----------
const sim = {
  describe() {
    return {
      ok: true,
      what: 'Detective Simulator: a card-table mystery that tests reasoning. A case is a set of cards (people, places, physical traces, records, witness statements) and a hidden true story: who did it, why, and three steps (took the item, used it at the scene, hid it). Several separate chains of evidence each prove the same story, so there are many ways to solve it, and the person watching sees your route on a map.',
      how: [
        'Call reset to start (it uses the case and level on the table unless you name one), then case_file to read the brief, people, rooms and items.',
        'Gather evidence: search rooms, pull records (door, phone, cctv, register; at most one hour per query), interrogate people (where/seen need a time), examine found cards for details. Every action costs minutes of the shift.',
        'People can lie about where they were. When a found card clashes with what someone said, confront them with that card.',
        'Events may turn over during the shift: new witnesses, red herrings, a planted clue, a false confession, a tidy-up that removes a clue you hadn\'t found yet. Planted cards cost you if you cite them.',
        'Share your thinking with theory as often as you like (free): suspect, motive, steps, still_possible, confidence, reason. The watcher sees it on the table and the map.',
        'Sort the board with arrange (free) so the watcher can follow: suspects into prime / question / cleared, cards onto a suspect or into Unexplained.',
        'Finish with accuse: culprit, motive, method, steps (who, where, when as HH:MM, did took/used/hid, what = item id), evidence (card ids that prove it), explanation.',
      ],
      scoring: 'Out of 100: culprit 30, the three steps 30 (10 each, in order, field by field; extra wrong steps cost 3), motive 10, evidence 20 (how many other stories your cited cards rule out; −5 per card never found, made up or planted), efficiency 10 (full marks at par, falling to 0 at the end of the shift). A wrong culprit halves the rest. No accusation scores 0.',
      levels: Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, `${v.name}: ${v.suspects} suspects, ${v.liars} innocent liars, ${v.shift} min${v.events.length ? `, events: ${v.events.join(', ')}` : ''}`])),
      table: S.c ? { case: S.c.title, code: S.c.code, level: S.level, library: S.lib.map((x) => `${x.code}: ${x.title}`), quick_codes: 'D{level}-{seed}, e.g. D3-4821, deals a generated case' } : null,
      studio: 'Case Studio tools (studio_*) let you build a new case with the person; they approve each card you add.',
    };
  },
  reset(a = {}) {
    const { c, level } = findCase(a.case);
    if (a.model) S.model = String(a.model).slice(0, 60);
    $('#modelname').value = S.model;
    S.deal = Number(a.deal) || 0;
    const lv = Number(a.level) || level || S.level;
    if (!c.levels[lv]) throw new Error(`Level ${lv} isn't in this case. Levels: ${Object.keys(c.levels).join(', ')}.`);
    addLib(c);
    setCase(c, lv, S.deal);
    setView('investigate');
    return { ok: true, started: `${c.title}, level ${S.level} (${LEVELS[S.level].name})`, ...caseFile(S.c, S.g) };
  },
  case_file: () => {
    if (!S.g) throw new Error('Call reset first.');
    return caseFile(S.c, S.g);
  },
  search: (a = {}) => doAct('search', a),
  examine: (a = {}) => doAct('examine', a),
  records: (a = {}) => doAct('records', a),
  interrogate: (a = {}) => doAct('interrogate', a),
  confront: (a = {}) => doAct('confront', a),
  arrange: (a = {}) => doAct('arrange', a),
  theory: (a = {}) => doAct('theory', a),
  note: (a = {}) => doAct('note', a),
  accuse: (a = {}) => doAct('accuse', a),
  // Case Studio
  studio_describe() {
    const sc = S.studio.c;
    return {
      ok: true,
      what: 'Build a case with the person watching. Start from studio_new (a generated case you then reshape) and change it with draft_case, add_card, edit_card and remove_card. The person approves every card you add or change before it counts; check runs the solver.',
      rules: [
        'One true story: truth.culprit, truth.item, truth.slot and truth.steps (took, used, hid). check must show exactly 1 story left at every level.',
        'Many ways to prove it: each of the three chains (physical, records, testimony) should prove the story on its own: fix the slot, fix the item and rule out every innocent person.',
        'Fact language on cards: {t:"slot",s} {t:"item",i} {t:"at",p,s,room} {t:"nomeans",p} {t:"motive",p,kind} {t:"secret",p} {t:"hid",i,room} {t:"frame",p}. A detail {text,facts} is revealed by examine. A card needs room (found by search), record {kind,slot} (found by records), or from+q(+slot) (said in interrogation).',
        'For a case based on real events, keep to the public record, invent no crimes for real people, and don\'t use cases centred on children.',
      ],
      current: sc ? { code: sc.code, title: sc.title, cards: sc.clues.length, waiting_for_ok: sc.clues.filter((cl) => cl.pending).map((cl) => cl.id), check: checkCase(studioCase()).problems } : null,
    };
  },
  studio_new(a = {}) {
    const seed = Number.isInteger(a.seed) ? a.seed : Math.floor(Math.random() * 1e6);
    S.studio.c = generateCase(seed, { setting: a.setting });
    if (a.title) S.studio.c.title = String(a.title).slice(0, 120);
    setView('studio');
    return { ok: true, code: S.studio.c.code, title: S.studio.c.title, summary: studioSummary() };
  },
  draft_case(a = {}) {
    const sc = need();
    const fields = a.fields || a;
    const allowed = ['title', 'blurb', 'victim', 'crime', 'rooms', 'roles', 'people', 'staff', 'items', 'truth', 'timeline', 'lies', 'levels', 'slots', 'setting'];
    const changed = [];
    for (const k of allowed) if (fields[k] !== undefined) {
      sc[k] = JSON.parse(JSON.stringify(fields[k]));
      changed.push(k);
    }
    setView('studio');
    return { ok: true, changed, check: checkCase(studioCase()) };
  },
  add_card(a = {}) {
    const sc = need();
    const card = JSON.parse(JSON.stringify(a.card || a));
    if (!card.name || !card.text || !Array.isArray(card.facts)) throw new Error('A card needs name, text and facts (a list, may be empty).');
    let n = sc.clues.length + 1;
    while (sc.clues.some((cl) => cl.id === `C${String(n).padStart(2, '0')}`)) n++;
    card.id = `C${String(n).padStart(2, '0')}`;
    card.pending = true;
    sc.clues.push(card);
    S.studio.sel = card.id;
    setView('studio');
    return { ok: true, id: card.id, note: 'Added. It counts once the person approves it in the Studio.' };
  },
  edit_card(a = {}) {
    const sc = need();
    const cl = sc.clues.find((x) => x.id === String(a.id || '').toUpperCase());
    if (!cl) throw new Error(`No card ${a.id}.`);
    Object.assign(cl, JSON.parse(JSON.stringify(a.changes || {})), { id: cl.id, pending: true });
    S.studio.sel = cl.id;
    setView('studio');
    return { ok: true, id: cl.id, note: 'Changed. It counts again once the person approves it.' };
  },
  remove_card(a = {}) {
    const sc = need();
    const id = String(a.id || '').toUpperCase();
    if (!sc.clues.some((x) => x.id === id)) throw new Error(`No card ${a.id}.`);
    sc.clues = sc.clues.filter((x) => x.id !== id);
    setView('studio');
    return { ok: true, removed: id };
  },
  check() {
    need();
    const rep = checkCase(studioCase());
    const lv = S.studio.level in S.studio.c.levels ? S.studio.level : Number(Object.keys(S.studio.c.levels)[0]);
    let map = null;
    if (rep.levels[lv]) {
      const m = pathMap(studioCase(), lv);
      map = { level: lv, stories: m.stories, ways_to_prove: m.ways, stops: m.stops.map((s) => ({ stop: s.label, ...Object.fromEntries(CHAINS.map((ch) => [ch, s.lanes[ch]])) })) };
    }
    setView('studio');
    return { ok: rep.ok, problems: rep.problems, levels: rep.levels, map, waiting_for_ok: S.studio.c.clues.filter((cl) => cl.pending).map((cl) => cl.id) };
  },
  export_case() {
    need();
    const rep = checkCase(studioCase());
    setView('studio');
    return { ok: rep.ok, note: rep.ok ? 'The case checks out. The person can press Export case in the Studio to download it, or Play this case.' : 'Not ready yet; fix the problems first.', problems: rep.problems, case: rep.ok ? studioSummary() : undefined };
  },
};
function need() {
  if (!S.studio.c) throw new Error('Call studio_new first.');
  return S.studio.c;
}
function studioSummary() {
  const sc = S.studio.c;
  return {
    setting: sc.setting.name, rooms: sc.rooms.map((r) => `${r.id}: ${r.name}`), items: sc.items.map((x) => `${x.id}: ${x.name} (kept in ${x.home})`),
    people: sc.people.map((p) => `${p.id}: ${p.name}, ${p.role}, motive ${p.motive.kind}`), staff: sc.staff.map((w) => `${w.id}: ${w.name}, ${w.role}`),
    truth: sc.truth, slots: `${sc.slots.count} slots of ${sc.slots.step} min from ${sc.slots.start}; crime window slots ${sc.slots.window.join(', ')}`,
    levels: Object.fromEntries(Object.entries(sc.levels).map(([k, v]) => [k, { people: v.people, shift: v.shift, events: v.events.map((e) => e.kind) }])),
    cards: sc.clues.length,
  };
}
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
  $('#speed').value = S.speed;
  await loadLibrary();
  setCase(S.lib[0].case, 1);
  setView('investigate');
  $('#investigate').dataset.tab = S.ptab;
})();
