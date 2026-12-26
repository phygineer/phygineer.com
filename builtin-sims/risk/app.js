'use strict';
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const NS = 'http://www.w3.org/2000/svg';
  const RM = window.RiskMap;
  const R = window.Rules;
  const AI = window.AI;
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SPEEDS = { slow: 1.6, normal: 1, fast: 0.35 };
  const SPEED_LABEL = { slow: 'Speed · Calm', normal: 'Speed · Normal', fast: 'Speed · Fast' };
  const SYM = { circle: '●', triangle: '▲', square: '■', diamond: '◆', star: '★', cross: '✚', hex: '⬡' };

  const SETUP = {
    count: 2,
    speed: 'normal',
    types: ['human', 'computer', 'computer', 'computer', 'computer', 'computer'],
    house: { ...R.DEFAULT_HOUSE },
  };

  let gen = 0;
  let S = null;
  let sel = { from: null, to: null, qty: 1, cards: [] };
  let zoom = { k: 1, x: 0, y: 0 };
  let humanCount = () => (S ? S.players.filter((p) => p.kind === 'human' && p.alive).length : 0);

  const sleep = (ms) => new Promise((res) => setTimeout(res, REDUCED ? Math.min(ms, 40) : ms));
  const pace = () => SPEEDS[SETUP.speed] * (REDUCED ? 0.35 : 1);

  let audioCtx = null, soundOn = true, gestured = false;
  document.addEventListener('pointerdown', () => {
    gestured = true;
    if (!audioCtx) try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* */ }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  }, true);
  function beep(freq, dur = 0.07, type = 'triangle', vol = 0.04, delay = 0) {
    if (!soundOn || !audioCtx) return;
    try {
      const t = audioCtx.currentTime + delay;
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(audioCtx.destination);
      o.start(t); o.stop(t + dur + 0.03);
    } catch { /* */ }
  }
  const sfx = {
    click: () => beep(420, 0.04, 'square', 0.02),
    place: () => beep(500, 0.06),
    attack: () => { beep(180, 0.08, 'sawtooth', 0.05); beep(140, 0.1, 'sawtooth', 0.04, 0.06); },
    winDie: () => beep(640, 0.08, 'sine', 0.04),
    take: () => { beep(520, 0.1); beep(780, 0.12, 'sine', 0.04, 0.1); },
    card: () => beep(880, 0.09, 'triangle', 0.03),
    deny: () => beep(140, 0.12, 'square', 0.04),
    win: () => [523, 659, 784, 1046].forEach((f, i) => beep(f, 0.22, 'sine', 0.05, i * 0.13)),
  };

  function el(tag, attrs = {}, parent) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (parent) parent.append(n);
    return n;
  }
  function toast(msg, ms = 1600) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    t.setAttribute('aria-hidden', 'false');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), REDUCED ? 400 : ms);
  }
  function status(msg) {
    $('#status').textContent = msg;
    $('#live').textContent = msg;
  }
  function log(msg) {
    const li = document.createElement('li');
    li.textContent = msg;
    $('#log').prepend(li);
  }
  function deny(reason) {
    sfx.deny();
    toast(reason);
    status(reason);
  }

  function drawMap(svg, mini) {
    svg.replaceChildren();
    const defs = el('defs', {}, svg);
    const sea = el('linearGradient', { id: svg.id + '-sea', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el('stop', { offset: 0, 'stop-color': '#b9d0c8' }, sea);
    el('stop', { offset: 1, 'stop-color': '#7fa39a' }, sea);
    const sh = el('filter', { id: svg.id + '-sh' }, defs);
    el('feDropShadow', { dx: 0, dy: 2, stdDeviation: 2, 'flood-opacity': 0.25 }, sh);
    if (mini) el('rect', { x: 0, y: 0, width: RM.VIEW.w, height: RM.VIEW.h, rx: 18, fill: `url(#${svg.id}-sea)` }, svg);
    const gSea = el('g', { 'stroke-dasharray': '6 8', fill: 'none', stroke: '#fff', 'stroke-width': 1.6, opacity: 0.55 }, svg);
    for (const [a, b] of RM.SEA_LINKS) {
      const A = RM.byId[a], B = RM.byId[b];
      el('path', { d: `M${A.cx} ${A.cy} L${B.cx} ${B.cy}` }, gSea);
    }
    const lands = el('g', { id: svg.id + '-lands' }, svg);
    const marks = el('g', { id: svg.id + '-marks' }, svg);
    const labels = el('g', { id: svg.id + '-labels', 'pointer-events': 'none' }, svg);
    for (const t of RM.TERRITORIES) {
      const p = el('path', {
        d: t.path,
        class: 'land',
        id: svg.id + '-' + t.id,
        'data-id': t.id,
        fill: RM.CONTINENTS[t.continent].color,
        'fill-opacity': 0.55,
        stroke: '#203932',
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
        'stroke-width': 1.6,
        filter: `url(#${svg.id}-sh)`,
        tabindex: mini ? '-1' : '0',
        role: 'button',
        'aria-label': t.name,
      }, lands);
      if (!mini) {
        p.addEventListener('click', () => onLand(t.id));
        p.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onLand(t.id); }
        });
      }
      const tx = el('text', {
        x: t.cx, y: t.cy - 7, 'text-anchor': 'middle', 'font-size': mini ? 9 : 17,
        fill: '#10231c', 'font-weight': 700, 'paint-order': 'stroke', stroke: '#fffdf7aa', 'stroke-width': 3,
      }, labels);
      tx.textContent = t.short;
    }
    return { svg, lands, marks, labels };
  }

  const hero = drawMap($('#hero-board'), true);
  const L = drawMap($('#board'), false);

  function ownerFill(pid) {
    const p = S && R.playerById(S, pid);
    return p ? p.color : '#8aa39a';
  }
  function paintBoard() {
    if (!S) {
      for (const t of RM.TERRITORIES) {
        const n = document.getElementById('hero-board-' + t.id);
        if (n) n.setAttribute('fill', RM.CONTINENTS[t.continent].color);
      }
      return;
    }
    L.marks.replaceChildren();
    for (const t of RM.TERRITORIES) {
      const node = document.getElementById('board-' + t.id);
      const cell = S.board[t.id];
      const col = cell.owner ? ownerFill(cell.owner) : '#d7ddd6';
      node.setAttribute('fill', col);
      node.setAttribute('fill-opacity', cell.owner ? 0.88 : 0.35);
      node.setAttribute('stroke-width', sel.from === t.id || sel.to === t.id ? 3.2 : 1.4);
      node.setAttribute('stroke', sel.from === t.id ? '#fff9ea' : sel.to === t.id ? 'var(--accent)' : '#203932');
      const legal = isLegalTarget(t.id);
      if (legal) node.setAttribute('stroke-dasharray', sel.from && t.id !== sel.from ? '5 4' : '');
      else node.removeAttribute('stroke-dasharray');
      if (cell.owner && cell.armies) {
        const p = R.playerById(S, cell.owner);
        const g = el('g', { 'pointer-events': 'none' }, L.marks);
        el('circle', { cx: t.cx, cy: t.cy + 12, r: 15, fill: '#111c18ee', stroke: '#fff9ea', 'stroke-width': 1.2 }, g);
        const num = el('text', { x: t.cx, y: t.cy + 18.5, 'text-anchor': 'middle', 'font-size': 18, fill: '#fff', 'font-weight': 800 }, g);
        num.textContent = cell.armies;
        const sy = el('text', { x: t.cx + 17, y: t.cy + 17, 'font-size': 14, fill: '#111c18' }, g);
        sy.textContent = SYM[p.symbol] || '●';
      }
    }
  }

  function isLegalTarget(id) {
    if (!S) return false;
    const p = R.currentPlayer(S);
    if (!p || p.kind === 'computer') return false;
    if (S.phase === 'claim') return !S.board[id].owner;
    if (S.phase === 'place' || S.phase === 'reinforce') return S.board[id].owner === p.id;
    if (S.phase === 'attack') {
      if (S.pendingConquest) return false;
      if (!sel.from) return R.legalAttackSources(S).includes(id);
      return R.legalAttackTargets(S, sel.from).includes(id);
    }
    if (S.phase === 'fortify') {
      if (!sel.from) return R.legalFortifySources(S).includes(id);
      return R.legalFortifyTargets(S, sel.from).includes(id);
    }
    return false;
  }

  function showScreen(id) {
    $$('.screen').forEach((s) => s.classList.toggle('active', s.id === 'screen-' + id));
  }

  function renderSeats() {
    const box = $('#seats');
    box.replaceChildren();
    for (let i = 0; i < SETUP.count; i++) {
      const meta = R.PLAYERS_META[i];
      const row = document.createElement('div');
      row.className = 'seat';
      row.innerHTML = `<span class="pawn" style="--c:${meta.color}"></span><b>${meta.name} ${SYM[meta.symbol]}</b>
        <div class="seg" role="group" aria-label="${meta.name} controller">
          <button type="button" data-seat="${i}" data-kind="human" class="${SETUP.types[i] === 'human' ? 'on' : ''}">Human</button>
          <button type="button" data-seat="${i}" data-kind="computer" class="${SETUP.types[i] === 'computer' ? 'on' : ''}">Computer</button>
        </div>`;
      box.append(row);
    }
    box.onclick = (e) => {
      const b = e.target.closest('[data-kind]');
      if (!b) return;
      SETUP.types[+b.dataset.seat] = b.dataset.kind;
      renderSeats();
    };
  }
  renderSeats();

  $('#seg-count').onclick = (e) => {
    const b = e.target.closest('[data-count]');
    if (!b) return;
    SETUP.count = +b.dataset.count;
    $$('#seg-count button').forEach((x) => x.classList.toggle('on', x === b));
    renderSeats();
  };
  $('#seg-speed').onclick = (e) => {
    const b = e.target.closest('[data-speed]');
    if (!b) return;
    SETUP.speed = b.dataset.speed;
    $$('#seg-speed button').forEach((x) => x.classList.toggle('on', x === b));
    $('#speed-btn').textContent = SPEED_LABEL[SETUP.speed];
  };
  $('#seg-place').onclick = (e) => {
    const b = e.target.closest('[data-place]');
    if (!b) return;
    SETUP.house.placement = b.dataset.place;
    $$('#seg-place button').forEach((x) => x.classList.toggle('on', x === b));
  };
  $('#seg-skill').onclick = (e) => {
    const b = e.target.closest('[data-skill]');
    if (!b) return;
    SETUP.house.skill = b.dataset.skill;
    $$('#seg-skill button').forEach((x) => x.classList.toggle('on', x === b));
  };
  $('#rule-fixed').onchange = (e) => { SETUP.house.fixedSets = e.target.checked; };
  $('#rule-adj').onchange = (e) => { SETUP.house.adjacentFortify = e.target.checked; };
  $('#rule-win').onchange = (e) => {
    SETUP.house.victory = e.target.value;
    $('#round-row').hidden = e.target.value !== 'rounds';
  };
  $('#rule-rounds').onchange = (e) => { SETUP.house.roundLimit = +e.target.value; };

  function setSound(on) {
    soundOn = on;
    const lab = on ? '🔊' : '🔇';
    $('#btn-sound-setup').textContent = lab;
    $('#btn-sound-game').textContent = lab;
    $('#btn-sound-setup').setAttribute('aria-pressed', on);
    $('#btn-sound-game').setAttribute('aria-pressed', on);
  }
  $('#btn-sound-setup').onclick = () => setSound(!soundOn);
  $('#btn-sound-game').onclick = () => setSound(!soundOn);
  $('#speed-btn').onclick = () => {
    const order = ['slow', 'normal', 'fast'];
    SETUP.speed = order[(order.indexOf(SETUP.speed) + 1) % 3];
    $('#speed-btn').textContent = SPEED_LABEL[SETUP.speed];
    $$('#seg-speed button').forEach((x) => x.classList.toggle('on', x.dataset.speed === SETUP.speed));
  };
  function stopGame() { gen++; S = null; }

  $('#btn-menu').onclick = () => { stopGame(); showScreen('setup'); };
  $('#btn-setup2').onclick = () => { stopGame(); $('#result').classList.remove('open'); showScreen('setup'); };
  $('#btn-again').onclick = () => { $('#result').classList.remove('open'); startGame(); };

  $('#btn-start').onclick = () => startGame();

  async function startGame() {
    gen++;
    const my = gen;
    const types = SETUP.types.slice(0, SETUP.count);
    if (!types.includes('human') && !types.includes('computer')) types[0] = 'human';
    $('#speed-btn').textContent = SPEED_LABEL[SETUP.speed];
    S = R.createGame({ types, house: { ...SETUP.house }, rng: Math.random });
    sel = { from: null, to: null, qty: 1, cards: [] };
    $('#log').replaceChildren();
    $('#result').classList.remove('open');
    stopConfetti();
    showScreen('game');
    resetZoom();
    if (SETUP.house.placement === 'auto') {
      R.autoSetup(S, S.rng);
      log('Lands were dealt at random.');
    }
    paintAll();
    await runLoop(my);
  }

  function paintAll() {
    if (!S) return;
    paintBoard();
    paintPlayers();
    paintPhases();
    paintTray();
  }

  function paintPlayers() {
    $('#players').innerHTML = S.players.map((p) => {
      const lands = R.ownedIds(S, p.id).length;
      const armies = R.armyCount(S, p.id);
      const on = R.currentPlayer(S) && R.currentPlayer(S).id === p.id && S.phase !== 'over';
      const cards = (p.kind === 'human' && p.id === R.currentPlayer(S)?.id) || humanCount() <= 1 ? p.cards.length : '·';
      return `<article class="player ${on ? 'on' : ''} ${p.alive ? '' : 'out'}" style="--c:${p.color}">
        <span class="pawn" aria-hidden="true">${SYM[p.symbol]}</span>
        <b>${p.name}${p.kind === 'computer' ? ' · CPU' : p.kind === 'neutral' ? ' · grey' : ''}</b>
        <small>${lands} lands · ${armies} armies</small>
        <small>${p.alive ? (p.kind === 'neutral' ? 'defends only' : cards + ' cards') : 'out'}</small>
      </article>`;
    }).join('');
  }

  function paintPhases() {
    $$('#phases span').forEach((s) => s.classList.toggle('on', s.dataset.ph === S.phase));
    document.documentElement.style.setProperty('--turn', (R.currentPlayer(S) || {}).color || '#c4473a');
  }

  function qtyBox(show, min, max, val) {
    const box = $('#qty');
    box.hidden = !show;
    if (!show) return;
    sel.qty = Math.max(min, Math.min(max, val == null ? sel.qty : val));
    sel.qmin = min; sel.qmax = max;
    $('#qty-val').textContent = sel.qty;
  }
  $('#qty-minus').onclick = () => { sel.qty = Math.max(sel.qmin, sel.qty - 1); $('#qty-val').textContent = sel.qty; };
  $('#qty-plus').onclick = () => { sel.qty = Math.min(sel.qmax, sel.qty + 1); $('#qty-val').textContent = sel.qty; };
  $('#qty-max').onclick = () => { sel.qty = sel.qmax; $('#qty-val').textContent = sel.qty; };

  function paintTray() {
    const p = S && R.currentPlayer(S);
    const act = $('#actions');
    act.replaceChildren();
    $('#hand').hidden = true;
    $('#dice-row').hidden = true;
    qtyBox(false);
    if (!S || !p) return;
    if (S.phase === 'over') {
      $('#tray-title').textContent = 'Campaign over';
      $('#tray-sub').textContent = '';
      status('Campaign over');
      return;
    }
    const name = p.name;
    if (p.kind === 'computer' || p.kind === 'neutral') {
      qtyBox(false);
      $('#hand').hidden = true;
      $('#tray-title').textContent = name + (p.kind === 'computer' ? ' is thinking' : ' is placed');
      $('#tray-sub').textContent = 'Computer speed: ' + SETUP.speed;
      status(name + ' to play');
      if (S.lastBattle && S.phase === 'attack') showDice(S.lastBattle);
      else $('#dice-row').hidden = true;
      return;
    }
    if (S.phase === 'claim') {
      $('#tray-title').textContent = 'Claim a land';
      $('#tray-sub').textContent = 'Tap an empty region. Two-player games also seat a grey army.';
      status(name + ' claims a land');
    } else if (S.phase === 'place') {
      $('#tray-title').textContent = 'Place leftover armies';
      $('#tray-sub').textContent = p.stock + ' armies still in hand.';
      status(name + ' places an army');
    } else if (S.phase === 'reinforce') {
      $('#tray-title').textContent = S.mustTrade ? 'Trade a set' : 'Reinforce';
      $('#tray-sub').textContent = S.mustTrade
        ? 'Five or more cards must be turned in.'
        : p.toPlace !== undefined ? `${S.toPlace} armies to place.` : '';
      $('#tray-sub').textContent = S.mustTrade ? 'Five or more cards must be turned in.' : `${S.toPlace} armies to place.`;
      status(name + ' reinforces');
      paintHand(p);
      if (!S.mustTrade && S.toPlace > 0) {
        qtyBox(!!sel.from, 1, S.toPlace, Math.min(sel.qty || 1, S.toPlace));
        addBtn(act, 'Place here', () => doPlace(), 'cta');
      }
      if (!S.mustTrade && S.toPlace === 0) addBtn(act, 'To battle', () => goAttack(), 'cta');
      if (p.cards.length >= 3) addBtn(act, 'Trade set', tradeSelected);
    } else if (S.phase === 'attack') {
      if (S.pendingConquest) {
        const pc = S.pendingConquest;
        $('#tray-title').textContent = 'Occupy ' + RM.byId[pc.to].name;
        $('#tray-sub').textContent = `Move ${pc.min}–${pc.max} armies.`;
        qtyBox(true, pc.min, pc.max, pc.min);
        addBtn(act, 'March in', () => doOccupy(), 'cta');
        status('Move armies into the new land');
      } else {
        $('#tray-title').textContent = 'Attack';
        const hint = sel.from && sel.to
          ? `${RM.byId[sel.from].name} → ${RM.byId[sel.to].name}. Chance ~${Math.round(100 * R.conquestProb(S.board[sel.from].armies, S.board[sel.to].armies))}%`
          : 'Pick a source (2+ armies), then a neighbour.';
        $('#tray-sub').textContent = hint;
        status(name + ' may attack');
        paintHand(p);
        if (sel.from && sel.to) {
          const maxD = R.attackDiceCount(S.board[sel.from].armies);
          qtyBox(true, 1, maxD, maxD);
          addBtn(act, 'Roll once', () => doAttack(false), 'cta');
          addBtn(act, 'Until resolved', () => doAttack(true));
        }
        addBtn(act, 'Stop attacking', () => {
          const r = R.endAttack(S);
          if (!r.ok) return deny(r.reason);
          sel.from = sel.to = null;
          paintAll();
        });
      }
    } else if (S.phase === 'fortify') {
      $('#tray-title').textContent = 'Fortify';
      $('#tray-sub').textContent = SETUP.house.adjacentFortify ? 'One move into a neighbour.' : 'One move through your connected lands.';
      status(name + ' fortifies');
      if (sel.from && sel.to) {
        qtyBox(true, 1, S.board[sel.from].armies - 1, 1);
        addBtn(act, 'Send armies', () => doFortify(), 'cta');
      }
      addBtn(act, 'Skip fortify', () => {
        const r = R.skipFortify(S);
        if (!r.ok) return deny(r.reason);
        sel.from = sel.to = null;
        paintAll();
        runLoop(gen);
      });
    }
    if (S.lastBattle && S.phase === 'attack') showDice(S.lastBattle);
  }

  function addBtn(box, label, fn, cls) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls || 'btn';
    b.textContent = label;
    b.onclick = fn;
    box.append(b);
  }

  function paintHand(p) {
    const hide = humanCount() > 1 && p.kind === 'human' && !p._revealed;
    const box = $('#hand');
    if (p.cards.length === 0) { box.hidden = true; return; }
    if (hide) {
      box.hidden = false;
      box.innerHTML = `<button type="button" class="btn" id="btn-reveal">Show my cards</button>`;
      $('#btn-reveal').onclick = () => {
        p._revealed = true;
        paintTray();
      };
      return;
    }
    box.hidden = false;
    box.innerHTML = p.cards.map((c, i) => {
      const on = sel.cards.includes(i) ? 'on' : '';
      const lab = c.wild ? 'Wild' : (RM.byId[c.id] ? RM.byId[c.id].short : c.type);
      return `<button type="button" class="card-pip ${on}" data-ci="${i}">${lab}<br>${c.type}</button>`;
    }).join('');
    box.onclick = (e) => {
      const b = e.target.closest('[data-ci]');
      if (!b) return;
      const i = +b.dataset.ci;
      if (sel.cards.includes(i)) sel.cards = sel.cards.filter((x) => x !== i);
      else if (sel.cards.length < 3) sel.cards.push(i);
      paintTray();
    };
  }

  function tradeSelected() {
    if (sel.cards.length !== 3) {
      const auto = R.pickAutoSet(R.currentPlayer(S).cards);
      if (auto) sel.cards = auto;
    }
    const r = R.tradeCards(S, sel.cards);
    if (!r.ok) return deny(r.reason);
    sfx.card();
    log(`Traded a set for ${r.value} armies` + (r.bonusLand ? ` (+2 on ${RM.byId[r.bonusLand].name})` : ''));
    sel.cards = [];
    toast('+' + r.value + ' armies');
    paintAll();
  }

  function showDice(b) {
    const row = $('#dice-row');
    row.hidden = false;
    const bits = [];
    bits.push('<span>Atk</span>');
    b.aRolls.forEach((n, i) => {
      const pair = b.pairs[i];
      bits.push(`<span class="die ${pair && pair.winner === 'attacker' ? 'win' : pair ? 'lose' : ''}">${n}</span>`);
    });
    bits.push('<span>Def</span>');
    b.dRolls.forEach((n, i) => {
      const pair = b.pairs[i];
      bits.push(`<span class="die ${pair && pair.winner === 'defender' ? 'win' : pair ? 'lose' : ''}">${n}</span>`);
    });
    row.innerHTML = bits.join('');
  }

  function onLand(id) {
    if (!S || S.phase === 'over') return;
    const p = R.currentPlayer(S);
    if (!p || p.kind !== 'human') return;
    if (S.pendingConquest) return;
    if (S.phase === 'claim') {
      const r = R.claimTerritory(S, id);
      if (!r.ok) return deny(r.reason);
      sfx.place();
      log(p.name + ' claimed ' + RM.byId[id].name);
      paintAll();
      runLoop(gen);
      return;
    }
    if (S.phase === 'place') {
      const r = R.placeSetupArmy(S, id);
      if (!r.ok) return deny(r.reason);
      sfx.place();
      paintAll();
      runLoop(gen);
      return;
    }
    if (S.phase === 'reinforce') {
      if (S.mustTrade) return deny('Trade a set first — five or more cards must be turned in.');
      if (S.board[id].owner !== p.id) return deny('Reinforce a land you hold.');
      sel.from = id;
      paintAll();
      return;
    }
    if (S.phase === 'attack') {
      if (!sel.from) {
        if (!R.legalAttackSources(S).includes(id)) return deny('Pick a land of yours with at least two armies next to an enemy.');
        sel.from = id; sel.to = null;
      } else if (id === sel.from) { sel.from = sel.to = null; }
      else if (R.legalAttackTargets(S, sel.from).includes(id)) sel.to = id;
      else if (R.legalAttackSources(S).includes(id)) { sel.from = id; sel.to = null; }
      else return deny('That is not a neighbouring rival.');
      sfx.click();
      paintAll();
      return;
    }
    if (S.phase === 'fortify') {
      if (!sel.from) {
        if (!R.legalFortifySources(S).includes(id)) return deny('Pick a land with spare armies.');
        sel.from = id;
      } else if (id === sel.from) sel.from = sel.to = null;
      else if (R.canFortify(S, sel.from, id)) sel.to = id;
      else return deny(SETUP.house.adjacentFortify ? 'House rule: only a neighbour.' : 'Those lands are not linked through yours.');
      sfx.click();
      paintAll();
    }
  }

  function doPlace() {
    if (!sel.from) return deny('Choose a land first.');
    const r = R.placeReinforcement(S, sel.from, sel.qty);
    if (!r.ok) return deny(r.reason);
    sfx.place();
    log(`Placed ${sel.qty} on ${RM.byId[sel.from].name}`);
    paintAll();
  }
  function goAttack() {
    const r = R.endReinforce(S);
    if (!r.ok) return deny(r.reason);
    sel.from = sel.to = null;
    paintAll();
  }
  async function doAttack(until) {
    const my = gen;
    const from = sel.from, to = sel.to;
    let guard = 0;
    do {
      if (my !== gen) return;
      const dice = until ? R.attackDiceCount(S.board[from].armies) : sel.qty;
      const r = R.attack(S, from, to, dice, S.rng);
      if (!r.ok) { deny(r.reason); break; }
      sfx.attack();
      showDice(r.battle);
      log(`${RM.byId[from].name} vs ${RM.byId[to].name}: ${r.battle.aRolls.join(',')} / ${r.battle.dRolls.join(',')}`);
      if (r.conquered) {
        sfx.take();
        toast('Taken: ' + RM.byId[to].name);
        log('Conquered ' + RM.byId[to].name);
        sel.from = sel.to = null;
        paintAll();
        if (r.victim && r.victim !== 'neutral') toast(R.playerById(S, r.victim).name + ' falls');
        return;
      }
      paintBoard();
      paintPlayers();
      await sleep(220 * pace());
      if (!until) break;
      if (S.board[from].armies < 2 || S.board[to].owner === R.currentPlayer(S).id) break;
    } while (guard++ < 40);
    paintAll();
  }
  function doOccupy() {
    const r = R.conquestMove(S, sel.qty);
    if (!r.ok) return deny(r.reason);
    sfx.place();
    if (r.eliminated) log('Eliminated a rival — cards change hands.');
    paintAll();
    if (S.phase === 'over') finish();
  }
  function doFortify() {
    const r = R.fortify(S, sel.from, sel.to, sel.qty);
    if (!r.ok) return deny(r.reason);
    log(`Fortified ${sel.qty} ${RM.byId[sel.from].name} → ${RM.byId[sel.to].name}`);
    sel.from = sel.to = null;
    paintAll();
    runLoop(gen);
  }

  async function maybePass(p) {
    if (!S || p.kind !== 'human') return;
    if (humanCount() < 2) return;
    if (p._shownTurn === S.turnCount) return;
    $$('.player').forEach((n) => { n.querySelector && 0; });
    S.players.forEach((x) => { if (x !== p) x._revealed = false; });
    $('#pass-text').textContent = `Pass the device to ${p.name} (${SYM[p.symbol]}). Supply cards stay private.`;
    $('#pass').classList.add('open');
    await new Promise((res) => {
      const done = () => { $('#pass').classList.remove('open'); p._shownTurn = S.turnCount; res(); };
      $('#btn-pass').onclick = done;
    });
  }

  async function runLoop(my) {
    while (S && my === gen) {
      if (S.phase === 'over') { finish(); return; }
      R.setupTickNeutral(S, S.rng);
      const p = R.currentPlayer(S);
      if (!p) return;
      paintAll();
      if (p.kind === 'human') {
        await maybePass(p);
        if (my !== gen) return;
        paintAll();
        return;
      }
      if (p.kind === 'neutral') {
        await sleep(40);
        continue;
      }
      await sleep((S.phase === 'claim' || S.phase === 'place' ? 50 : 260) * pace());
      if (my !== gen) return;
      const r = AI.takeAction(S, S.rng);
      if (r && r.wait) { paintAll(); return; }
      if (r && r.ok === false) {
        if (S.phase === 'reinforce' && S.toPlace === 0) R.endReinforce(S);
        else if (S.phase === 'attack' && !S.pendingConquest) R.endAttack(S);
        else if (S.phase === 'fortify') R.skipFortify(S);
      }
      if (S.lastBattle && S.phase === 'attack') showDice(S.lastBattle);
      if (S.pendingConquest) {
        paintAll();
        await sleep(120 * pace());
        continue;
      }
      paintAll();
      if (S.phase === 'over') { finish(); return; }
    }
  }

  function finish() {
    sfx.win();
    const w = R.playerById(S, S.winner);
    $('#result-title').textContent = (w ? w.name : 'A commander') + ' prevails';
    $('#result-why').textContent = S.winWhy || '';
    const order = S.players.filter((p) => p.kind !== 'neutral').slice().sort((a, b) => {
      const ia = S.finishOrder.indexOf(a.id);
      const ib = S.finishOrder.indexOf(b.id);
      if (a.id === S.winner) return -1;
      if (b.id === S.winner) return 1;
      return R.ownedIds(S, b.id).length - R.ownedIds(S, a.id).length;
    });
    $('#result-list').innerHTML = order.map((p, i) => `<li>${p.name} — ${R.ownedIds(S, p.id).length} lands</li>`).join('');
    $('#result').classList.add('open');
    if (!order.every((p) => p.kind === 'computer')) confetti();
    status('Winner: ' + (w ? w.name : ''));
  }

  let confettiBits = [];
  let confettiT = 0;
  function confetti() {
    const cv = $('#confetti');
    const ctx = cv.getContext('2d');
    const dpr = devicePixelRatio || 1;
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
    cv.style.width = '100%'; cv.style.height = '100%';
    ctx.scale(dpr, dpr);
    confettiBits = Array.from({ length: 90 }, () => ({
      x: Math.random() * innerWidth, y: -20 - Math.random() * 120,
      v: 2 + Math.random() * 4, w: 6 + Math.random() * 6, c: ['#c4473a', '#d4a017', '#2f6fbf', '#2f8a5b', '#7a4fb0'][Math.floor(Math.random() * 5)],
      a: Math.random() * 6,
    }));
    confettiT = 0;
    if (REDUCED) return;
    const tick = () => {
      if (!confettiBits.length) return;
      confettiT++;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (const b of confettiBits) {
        b.y += b.v; b.x += Math.sin(b.a + b.y / 30);
        ctx.fillStyle = b.c;
        ctx.fillRect(b.x, b.y, b.w, 4);
      }
      if (confettiT < 180) requestAnimationFrame(tick);
      else stopConfetti();
    };
    requestAnimationFrame(tick);
  }
  function stopConfetti() {
    confettiBits = [];
    const cv = $('#confetti');
    cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
  }

  function applyZoom() {
    $('#board').style.transform = `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.k})`;
  }
  function resetZoom() {
    zoom = { k: 1, x: 0, y: 0 };
    applyZoom();
  }
  $('#btn-zoom-reset').onclick = resetZoom;

  (function panZoom() {
    const wrap = $('#board-wrap');
    let pointers = new Map();
    let lastDist = 0, lastMid = null, lastOne = null;
    wrap.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') pointers.set(e.pointerId, e);
    });
    wrap.addEventListener('pointerup', (e) => { pointers.delete(e.pointerId); lastDist = 0; lastMid = null; lastOne = null; });
    wrap.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); });
    wrap.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, e);
      const pts = [...pointers.values()];
      if (pts.length === 2) {
        wrap.style.touchAction = 'none';
        const dx = pts[0].clientX - pts[1].clientX;
        const dy = pts[0].clientY - pts[1].clientY;
        const dist = Math.hypot(dx, dy);
        const mid = { x: (pts[0].clientX + pts[1].clientX) / 2, y: (pts[0].clientY + pts[1].clientY) / 2 };
        if (lastDist) {
          const f = dist / lastDist;
          zoom.k = Math.max(1, Math.min(3.2, zoom.k * f));
          zoom.x += mid.x - lastMid.x;
          zoom.y += mid.y - lastMid.y;
          applyZoom();
        }
        lastDist = dist; lastMid = mid;
      } else if (pts.length === 1 && zoom.k > 1.02) {
        wrap.style.touchAction = 'none';
        if (lastOne) {
          zoom.x += pts[0].clientX - lastOne.x;
          zoom.y += pts[0].clientY - lastOne.y;
          applyZoom();
        }
        lastOne = { x: pts[0].clientX, y: pts[0].clientY };
      } else wrap.style.touchAction = 'pan-y';
    });
    wrap.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const f = e.deltaY < 0 ? 1.08 : 0.92;
      zoom.k = Math.max(1, Math.min(3.2, zoom.k * f));
      if (zoom.k === 1) { zoom.x = 0; zoom.y = 0; }
      applyZoom();
    }, { passive: false });
  })();

  document.addEventListener('keydown', (e) => {
    if (!S || !$('#screen-game').classList.contains('active')) return;
    if (e.key === 'Escape') {
      if (sel.from) { sel.from = sel.to = null; paintAll(); }
    }
    if (e.key === '+' || e.key === '=') $('#qty-plus').click();
    if (e.key === '-') $('#qty-minus').click();
    if (e.key === 'Enter' && S.phase === 'reinforce' && S.toPlace === 0) goAttack();
  });

  paintBoard();
  GameHelp.init(window.RiskHelp(() => SETUP.house));
})();
