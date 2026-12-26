'use strict';
/* Monopoly — property trading rules. Pure data and functions. No DOM, no timers. */

(function () {
const STARTING_CASH = 1500;
const GO_SALARY = 200;
const JAIL_FINE = 50;
const HOUSES_MAX = 32;
const HOTELS_MAX = 12;
const JAIL_POS = 10;
const GO_TO_JAIL = 30;

const DEFAULT_RULES = {
  auctions: true,
  freeParkingJackpot: false,
  doubleGo: false,
  noRentInJail: false,
  roundLimit: 0,
};

const TOKENS = [
  { id: 'lantern', name: 'Lantern', color: '#c45c26' },
  { id: 'compass', name: 'Compass', color: '#2f6fed' },
  { id: 'kite', name: 'Kite', color: '#e23d4f' },
  { id: 'lotus', name: 'Lotus', color: '#c44b9a' },
  { id: 'falcon', name: 'Falcon', color: '#3d7a4a' },
  { id: 'anchor', name: 'Anchor', color: '#3a6d8c' },
  { id: 'teapot', name: 'Teapot', color: '#b45309' },
  { id: 'bicycle', name: 'Bicycle', color: '#5b4db0' },
];

const GROUPS = {
  brown: { label: 'Harbour row', color: '#8a4a28', house: 50, spaces: [1, 3] },
  sky: { label: 'Atlantic row', color: '#5ba3d9', house: 50, spaces: [6, 8, 9] },
  rose: { label: 'Garden row', color: '#d45b8c', house: 100, spaces: [11, 13, 14] },
  ember: { label: 'Souk row', color: '#e07a22', house: 100, spaces: [16, 18, 19] },
  crimson: { label: 'Ridge row', color: '#c62828', house: 150, spaces: [21, 23, 24] },
  gold: { label: 'Savanna row', color: '#d4a017', house: 150, spaces: [26, 27, 29] },
  pine: { label: 'Pacific row', color: '#2e7d4f', house: 200, spaces: [31, 32, 34] },
  navy: { label: 'Crown row', color: '#1d4f9c', house: 200, spaces: [37, 39] },
  rail: { label: 'Lines', color: '#4a5560', house: 0, spaces: [5, 15, 25, 35] },
  util: { label: 'Works', color: '#6b7c59', house: 0, spaces: [12, 28] },
};

function st(id, name, group, price, rent) {
  return { id, name, type: 'street', group, price, rent, mortgage: price / 2 };
}
function rail(id, name) {
  return { id, name, type: 'rail', group: 'rail', price: 200, rent: [25, 50, 100, 200], mortgage: 100 };
}
function util(id, name) {
  return { id, name, type: 'util', group: 'util', price: 150, rent: [4, 10], mortgage: 75 };
}

const BOARD = [
  { id: 0, name: 'Open Wharf', type: 'go' },
  st(1, 'Reykjavík Lane', 'brown', 60, [2, 10, 30, 90, 160, 250]),
  { id: 2, name: 'Civic Chest', type: 'chest' },
  st(3, 'Bergen Close', 'brown', 60, [4, 20, 60, 180, 320, 450]),
  { id: 4, name: 'Civic Levy', type: 'tax', amount: 200 },
  rail(5, 'North Line'),
  st(6, 'Lisbon Wharf', 'sky', 100, [6, 30, 90, 270, 400, 550]),
  { id: 7, name: 'Fortune', type: 'chance' },
  st(8, 'Porto Walk', 'sky', 100, [6, 30, 90, 270, 400, 550]),
  st(9, 'Dublin Quay', 'sky', 120, [8, 40, 100, 300, 450, 600]),
  { id: 10, name: 'Lockup', type: 'jail' },
  st(11, 'Kyoto Garden', 'rose', 140, [10, 50, 150, 450, 625, 750]),
  util(12, 'Power Works'),
  st(13, 'Seoul Arcade', 'rose', 140, [10, 50, 150, 450, 625, 750]),
  st(14, 'Taipei Rise', 'rose', 160, [12, 60, 180, 500, 700, 900]),
  rail(15, 'East Line'),
  st(16, 'Cairo Souk', 'ember', 180, [14, 70, 200, 550, 750, 950]),
  { id: 17, name: 'Civic Chest', type: 'chest' },
  st(18, 'Marrakesh Gate', 'ember', 180, [14, 70, 200, 550, 750, 950]),
  st(19, 'Tunis Court', 'ember', 200, [16, 80, 220, 600, 800, 1000]),
  { id: 20, name: 'Plaza', type: 'park' },
  st(21, 'Rio Promenade', 'crimson', 220, [18, 90, 250, 700, 875, 1050]),
  { id: 22, name: 'Fortune', type: 'chance' },
  st(23, 'Lima Heights', 'crimson', 220, [18, 90, 250, 700, 875, 1050]),
  st(24, 'Bogotá Ridge', 'crimson', 240, [20, 100, 300, 750, 925, 1100]),
  rail(25, 'South Line'),
  st(26, 'Nairobi Park', 'gold', 260, [22, 110, 330, 800, 975, 1150]),
  st(27, 'Accra Strand', 'gold', 260, [22, 110, 330, 800, 975, 1150]),
  util(28, 'Water Works'),
  st(29, 'Cape Harbour', 'gold', 280, [24, 120, 360, 850, 1025, 1200]),
  { id: 30, name: 'Sent Away', type: 'gotojail' },
  st(31, 'Melbourne Arcade', 'pine', 300, [26, 130, 390, 900, 1100, 1275]),
  st(32, 'Auckland View', 'pine', 300, [26, 130, 390, 900, 1100, 1275]),
  { id: 33, name: 'Civic Chest', type: 'chest' },
  st(34, 'Sydney Quay', 'pine', 320, [28, 150, 450, 1000, 1200, 1400]),
  rail(35, 'West Line'),
  { id: 36, name: 'Fortune', type: 'chance' },
  st(37, 'Paris Crest', 'navy', 350, [35, 175, 500, 1100, 1300, 1500]),
  { id: 38, name: 'Grand Levy', type: 'tax', amount: 100 },
  st(39, 'London Crown', 'navy', 400, [50, 200, 600, 1400, 1700, 2000]),
];

const CHANCE = [
  { id: 'c-go', text: 'Take a steamer to Open Wharf. Collect salary.' },
  { id: 'c-navy', text: 'Advance to London Crown.' },
  { id: 'c-crimson', text: 'Advance to Bogotá Ridge. If you pass Open Wharf, collect salary.' },
  { id: 'c-rail', text: 'Advance to the nearest Line. If owned, pay double rent.' },
  { id: 'c-util', text: 'Advance to the nearest Works. If owned, pay ten times the dice.' },
  { id: 'c-div', text: 'The harbour board pays a dividend of $50.' },
  { id: 'c-jailcard', text: 'A magistrate’s pardon. Keep this until needed, or trade it.' },
  { id: 'c-back', text: 'Go back three spaces.' },
  { id: 'c-jail', text: 'Sent to Lockup. Do not pass Open Wharf. Do not collect salary.' },
  { id: 'c-repairs', text: 'Wharf repairs: $25 per house, $100 per hotel.' },
  { id: 'c-tax15', text: 'Pay a poor-box levy of $15.' },
  { id: 'c-north', text: 'Take a trip to North Line. If you pass Open Wharf, collect salary.' },
  { id: 'c-chair', text: 'Elected chair of the merchants’ guild. Pay each player $50.' },
  { id: 'c-loan', text: 'Your building loan matures. Collect $150.' },
  { id: 'c-rose', text: 'Advance to Kyoto Garden. If you pass Open Wharf, collect salary.' },
  { id: 'c-sky', text: 'Advance to Dublin Quay. If you pass Open Wharf, collect salary.' },
];

const CHEST = [
  { id: 'k-go', text: 'Advance to Open Wharf. Collect salary.' },
  { id: 'k-bank', text: 'Bank error in your favour. Collect $200.' },
  { id: 'k-doc', text: 'Doctor’s fee. Pay $50.' },
  { id: 'k-stock', text: 'From sale of stock you receive $50.' },
  { id: 'k-jailcard', text: 'A magistrate’s pardon. Keep this until needed, or trade it.' },
  { id: 'k-jail', text: 'Sent to Lockup. Do not pass Open Wharf. Do not collect salary.' },
  { id: 'k-hol', text: 'Holiday fund matures. Collect $100.' },
  { id: 'k-tax', text: 'Tax refund. Collect $20.' },
  { id: 'k-bday', text: 'It is your birthday. Collect $10 from every player.' },
  { id: 'k-life', text: 'Life insurance matures. Collect $100.' },
  { id: 'k-hosp', text: 'Hospital fees. Pay $100.' },
  { id: 'k-school', text: 'School fees. Pay $50.' },
  { id: 'k-fee', text: 'Consultancy fee. Collect $25.' },
  { id: 'k-repairs', text: 'Street repairs: $40 per house, $115 per hotel.' },
  { id: 'k-beauty', text: 'You have won second prize in a boat parade. Collect $10.' },
  { id: 'k-inherit', text: 'You inherit $100.' },
];

function clone(s) {
  return JSON.parse(JSON.stringify(s));
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
  }
  return a;
}

function space(id) {
  return BOARD[id];
}

function solvent(state) {
  return state.players.filter((p) => !p.bankrupt);
}

function player(state, id) {
  return state.players[id];
}

function ownedInGroup(state, pid, group) {
  return GROUPS[group].spaces.filter((id) => state.deed[id] && state.deed[id].owner === pid);
}

function groupOwner(state, group) {
  const ids = GROUPS[group].spaces;
  const o = state.deed[ids[0]].owner;
  if (o == null) return null;
  return ids.every((id) => state.deed[id].owner === o) ? o : null;
}

function groupHasBuildings(state, group) {
  return GROUPS[group].spaces.some((id) => state.deed[id] && state.deed[id].houses > 0);
}

function groupHasMortgage(state, group) {
  return GROUPS[group].spaces.some((id) => state.deed[id] && state.deed[id].mortgaged);
}

function propertiesOf(state, pid) {
  return Object.keys(state.deed).map(Number).filter((id) => state.deed[id].owner === pid);
}

function houseCost(id) {
  const g = space(id).group;
  return GROUPS[g] ? GROUPS[g].house : 0;
}

function liftCost(id) {
  return Math.ceil(space(id).mortgage * 1.1);
}

function buildingsOf(state, pid) {
  let houses = 0;
  let hotels = 0;
  for (const id of propertiesOf(state, pid)) {
    const h = state.deed[id].houses;
    if (h === 5) hotels += 1;
    else houses += h;
  }
  return { houses, hotels };
}

function repairBill(state, pid, perHouse, perHotel) {
  const b = buildingsOf(state, pid);
  return b.houses * perHouse + b.hotels * perHotel;
}

function netWorth(state, pid) {
  const p = player(state, pid);
  if (p.bankrupt) return 0;
  let n = p.cash;
  for (const id of propertiesOf(state, pid)) {
    const d = state.deed[id];
    const sp = space(id);
    if (d.mortgaged) n += sp.mortgage;
    else {
      n += sp.price;
      if (d.houses === 5) n += houseCost(id) * 5;
      else n += houseCost(id) * d.houses;
    }
  }
  n += p.cards * 50;
  return n;
}

function rentOn(state, spaceId, diceSum, opts) {
  const sp = space(spaceId);
  const d = state.deed[spaceId];
  if (!d || d.owner == null || d.mortgaged) return 0;
  const owner = player(state, d.owner);
  if (owner.bankrupt) return 0;
  if (state.rules.noRentInJail && owner.jail) return 0;
  const doubleRail = opts && opts.doubleRail;
  const utilTen = opts && opts.utilTen;
  if (sp.type === 'street') {
    if (d.houses > 0) return sp.rent[d.houses];
    const mono = groupOwner(state, sp.group) === d.owner && !groupHasBuildings(state, sp.group);
    return mono ? sp.rent[0] * 2 : sp.rent[0];
  }
  if (sp.type === 'rail') {
    const n = ownedInGroup(state, d.owner, 'rail').length;
    const r = sp.rent[Math.max(0, n - 1)];
    return doubleRail ? r * 2 : r;
  }
  if (sp.type === 'util') {
    const n = ownedInGroup(state, d.owner, 'util').length;
    const mult = utilTen || n >= 2 ? 10 : 4;
    return mult * (diceSum || state.dice[0] + state.dice[1]);
  }
  return 0;
}

function log(state, text, extra) {
  state.log.push(Object.assign({ text, turn: state.turnIndex }, extra || {}));
}

function toBank(state, amount) {
  if (amount <= 0) return;
  if (state.rules.freeParkingJackpot) state.parking += amount;
}

function payTo(state, fromId, to, amount, events, reason) {
  if (amount <= 0) return true;
  const p = player(state, fromId);
  if (p.cash >= amount) {
    p.cash -= amount;
    if (to === 'bank') toBank(state, amount);
    else player(state, to).cash += amount;
    return true;
  }
  state.phase = 'debt';
  state.pending = {
    kind: 'debt',
    player: fromId,
    amount,
    paid: 0,
    creditor: to,
    reason: reason || 'Payment due',
  };
  events.push({ type: 'debt', text: `${p.name} must raise $${amount}` });
  return false;
}

function collectGo(state, p, landed, events) {
  const amt = landed && state.rules.doubleGo ? GO_SALARY * 2 : GO_SALARY;
  p.cash += amt;
  events.push({ type: 'go', text: `${p.name} collects $${amt} at Open Wharf`, toast: true });
  log(state, `${p.name} collects $${amt} salary`);
}

function sendToJail(state, p, events) {
  p.pos = JAIL_POS;
  p.jail = true;
  p.jailRolls = 0;
  state.doubles = 0;
  state.justJailed = true;
  events.push({ type: 'jail', text: `${p.name} is sent to Lockup`, toast: true });
  log(state, `${p.name} goes to Lockup`);
}

function drawFrom(state, deckKey, rng) {
  const deck = state[deckKey];
  const disc = state[deckKey + 'Discard'];
  if (!deck.length) {
    const reshuffle = shuffle(disc, rng);
    deck.push.apply(deck, reshuffle);
    disc.length = 0;
  }
  return deck.shift();
}

function returnCardTo(state, which) {
  const key = which === 'chance' ? 'chanceDiscard' : 'chestDiscard';
  const id = which === 'chance' ? 'c-jailcard' : 'k-jailcard';
  state[key].push(id);
}

function finishTurnIfIdle(state) {
  if (state.phase === 'over') return;
  if (state.justJailed) {
    state.justJailed = false;
    advanceTurn(state);
    return;
  }
  if (state.dice[0] && state.dice[0] === state.dice[1] && !state.fromJail) {
    state.phase = 'start';
    return;
  }
  state.phase = 'post';
}

function advanceTurn(state) {
  state.fromJail = false;
  state.doubles = 0;
  const alive = solvent(state);
  if (alive.length <= 1) {
    finishGame(state, alive[0] ? alive[0].id : null, 'Last merchant standing');
    return;
  }
  let i = state.current;
  do {
    i = (i + 1) % state.players.length;
  } while (state.players[i].bankrupt);
  if (i <= state.current) state.round += 1;
  state.current = i;
  state.turnIndex += 1;
  state.phase = 'start';
  state.pending = null;
  if (state.rules.roundLimit && state.round > state.rules.roundLimit) {
    let best = alive[0].id;
    let bestN = netWorth(state, best);
    for (const p of alive) {
      const n = netWorth(state, p.id);
      if (n > bestN) {
        best = p.id;
        bestN = n;
      }
    }
    finishGame(state, best, `Highest fortune after ${state.rules.roundLimit} rounds`);
  }
}

function finishGame(state, winnerId, reason) {
  state.phase = 'over';
  state.winner = winnerId;
  state.reason = reason;
  if (winnerId != null) log(state, `${player(state, winnerId).name} wins — ${reason}`);
}

function moveTo(state, p, dest, events, collect) {
  const from = p.pos;
  if (collect && dest < from) collectGo(state, p, dest === 0, events);
  p.pos = dest;
  if (dest === 0 && collect && from !== 0) {
    /* salary already handled if dest < from; landing on go from elsewhere also dest < from except from 0 */
  }
  if (dest === 0 && from !== 0 && !(dest < from && collect)) {
    /* if we teleported without passing check */
  }
}

function advanceTo(state, p, dest, events) {
  const from = p.pos;
  if (dest < from || dest === 0 && from !== 0) collectGo(state, p, dest === 0, events);
  else if (dest === 0) collectGo(state, p, true, events);
  p.pos = dest;
}

function nearestOf(pos, ids) {
  let best = ids[0];
  let bestD = 99;
  for (const id of ids) {
    const d = (id - pos + 40) % 40;
    if (d < bestD && d > 0) {
      bestD = d;
      best = id;
    }
  }
  if (bestD === 99) return ids[0];
  return best;
}

function land(state, p, events, rng, landOpts) {
  const sp = space(p.pos);
  events.push({ type: 'land', space: sp.id, text: `${p.name} lands on ${sp.name}` });
  log(state, `${p.name} lands on ${sp.name}`);

  if (sp.type === 'go') {
    if (state.rules.doubleGo) {
      /* salary already paid as pass+land or as double on exact; createState move handles pass.
         If we arrived by card to GO, collectGo already ran. If we arrived by dice, movePawn pays. */
    }
    finishTurnIfIdle(state);
    return;
  }
  if (sp.type === 'jail' || sp.type === 'park') {
    if (sp.type === 'park' && state.rules.freeParkingJackpot && state.parking > 0) {
      const pot = state.parking;
      p.cash += pot;
      state.parking = 0;
      events.push({ type: 'jackpot', text: `${p.name} takes the Plaza jackpot of $${pot}`, toast: true });
      log(state, `${p.name} collects Plaza $${pot}`);
    }
    finishTurnIfIdle(state);
    return;
  }
  if (sp.type === 'gotojail') {
    sendToJail(state, p, events);
    finishTurnIfIdle(state);
    return;
  }
  if (sp.type === 'tax') {
    if (payTo(state, p.id, 'bank', sp.amount, events, `${sp.name} of $${sp.amount}`)) {
      log(state, `${p.name} pays ${sp.name} $${sp.amount}`);
      finishTurnIfIdle(state);
    }
    return;
  }
  if (sp.type === 'chance') {
    applyCard(state, p, 'chance', events, rng);
    return;
  }
  if (sp.type === 'chest') {
    applyCard(state, p, 'chest', events, rng);
    return;
  }
  /* property */
  const d = state.deed[sp.id];
  if (d.owner == null) {
    state.phase = 'buy';
    state.pending = { kind: 'buy', space: sp.id };
    return;
  }
  if (d.owner === p.id) {
    finishTurnIfIdle(state);
    return;
  }
  const rent = rentOn(state, sp.id, state.dice[0] + state.dice[1], landOpts);
  if (rent <= 0) {
    finishTurnIfIdle(state);
    return;
  }
  const owner = player(state, d.owner);
  if (payTo(state, p.id, d.owner, rent, events, `Rent of $${rent} to ${owner.name}`)) {
    events.push({ type: 'rent', text: `${p.name} pays $${rent} rent to ${owner.name}` });
    log(state, `${p.name} pays $${rent} rent to ${owner.name}`);
    finishTurnIfIdle(state);
  }
}

function movePawn(state, p, steps, events, rng) {
  const from = p.pos;
  const dest = (from + steps) % 40;
  const passed = from + steps >= 40;
  if (passed) collectGo(state, p, dest === 0, events);
  p.pos = dest;
  land(state, p, events, rng, null);
}

function applyCard(state, p, which, events, rng) {
  const id = drawFrom(state, which, rng);
  const pack = which === 'chance' ? CHANCE : CHEST;
  const card = pack.find((c) => c.id === id);
  const text = card ? card.text : id;
  events.push({ type: 'card', deck: which, id, text: `${p.name} draws: ${text}`, toast: true });
  log(state, `${p.name} draws ${text}`);

  const discard = () => state[which + 'Discard'].push(id);

  const goTo = (dest) => {
    discard();
    advanceTo(state, p, dest, events);
    land(state, p, events, rng, null);
  };

  switch (id) {
    case 'c-go':
    case 'k-go':
      goTo(0);
      return;
    case 'c-navy':
      goTo(39);
      return;
    case 'c-crimson':
      goTo(24);
      return;
    case 'c-rose':
      goTo(11);
      return;
    case 'c-sky':
      goTo(9);
      return;
    case 'c-north':
      goTo(5);
      return;
    case 'c-rail': {
      discard();
      const dest = nearestOf(p.pos, GROUPS.rail.spaces);
      advanceTo(state, p, dest, events);
      land(state, p, events, rng, { doubleRail: true });
      return;
    }
    case 'c-util': {
      discard();
      const dest = nearestOf(p.pos, GROUPS.util.spaces);
      advanceTo(state, p, dest, events);
      land(state, p, events, rng, { utilTen: true });
      return;
    }
    case 'c-back':
      discard();
      p.pos = (p.pos + 40 - 3) % 40;
      land(state, p, events, rng, null);
      return;
    case 'c-jail':
    case 'k-jail':
      discard();
      sendToJail(state, p, events);
      finishTurnIfIdle(state);
      return;
    case 'c-jailcard':
    case 'k-jailcard':
      p.cards += 1;
      p.cardOrigin = p.cardOrigin || [];
      p.cardOrigin.push(which);
      finishTurnIfIdle(state);
      return;
    case 'c-div':
      discard();
      p.cash += 50;
      finishTurnIfIdle(state);
      return;
    case 'c-loan':
      discard();
      p.cash += 150;
      finishTurnIfIdle(state);
      return;
    case 'c-tax15':
      discard();
      if (payTo(state, p.id, 'bank', 15, events, 'Poor-box levy $15')) finishTurnIfIdle(state);
      return;
    case 'c-repairs':
      discard();
      {
        const bill = repairBill(state, p.id, 25, 100);
        if (payTo(state, p.id, 'bank', bill, events, `Repairs $${bill}`)) finishTurnIfIdle(state);
      }
      return;
    case 'c-chair':
      discard();
      {
        const others = solvent(state).filter((x) => x.id !== p.id);
        const bill = 50 * others.length;
        if (p.cash >= bill) {
          for (const o of others) {
            p.cash -= 50;
            o.cash += 50;
          }
          finishTurnIfIdle(state);
        } else if (payTo(state, p.id, 'bank', bill, events, 'Guild chair $50 each')) {
          /* if somehow paid to bank — split below not needed */
          finishTurnIfIdle(state);
        } else {
          state.pending.chair = others.map((o) => o.id);
        }
      }
      return;
    case 'k-bank':
      discard();
      p.cash += 200;
      finishTurnIfIdle(state);
      return;
    case 'k-doc':
      discard();
      if (payTo(state, p.id, 'bank', 50, events, 'Doctor $50')) finishTurnIfIdle(state);
      return;
    case 'k-stock':
      discard();
      p.cash += 50;
      finishTurnIfIdle(state);
      return;
    case 'k-hol':
      discard();
      p.cash += 100;
      finishTurnIfIdle(state);
      return;
    case 'k-tax':
      discard();
      p.cash += 20;
      finishTurnIfIdle(state);
      return;
    case 'k-bday':
      discard();
      {
        const others = solvent(state).filter((x) => x.id !== p.id);
        for (const o of others) {
          if (o.cash >= 10) {
            o.cash -= 10;
            p.cash += 10;
          } else {
            /* take what they have — birthday is small; if they have less, skip to keep sim unstuck.
               Strict: they would enter debt, which is messy mid-card. Take min. */
            p.cash += o.cash;
            o.cash = 0;
          }
        }
        finishTurnIfIdle(state);
      }
      return;
    case 'k-life':
      discard();
      p.cash += 100;
      finishTurnIfIdle(state);
      return;
    case 'k-hosp':
      discard();
      if (payTo(state, p.id, 'bank', 100, events, 'Hospital $100')) finishTurnIfIdle(state);
      return;
    case 'k-school':
      discard();
      if (payTo(state, p.id, 'bank', 50, events, 'School $50')) finishTurnIfIdle(state);
      return;
    case 'k-fee':
      discard();
      p.cash += 25;
      finishTurnIfIdle(state);
      return;
    case 'k-repairs':
      discard();
      {
        const bill = repairBill(state, p.id, 40, 115);
        if (payTo(state, p.id, 'bank', bill, events, `Street repairs $${bill}`)) finishTurnIfIdle(state);
      }
      return;
    case 'k-beauty':
      discard();
      p.cash += 10;
      finishTurnIfIdle(state);
      return;
    case 'k-inherit':
      discard();
      p.cash += 100;
      finishTurnIfIdle(state);
      return;
    default:
      discard();
      finishTurnIfIdle(state);
  }
}

function minHouses(state, group) {
  return Math.min.apply(null, GROUPS[group].spaces.map((id) => state.deed[id].houses));
}
function maxHouses(state, group) {
  return Math.max.apply(null, GROUPS[group].spaces.map((id) => state.deed[id].houses));
}

function canBuildOn(state, pid, spaceId) {
  const sp = space(spaceId);
  if (!sp || sp.type !== 'street') return 'Not a street';
  const d = state.deed[spaceId];
  if (d.owner !== pid) return 'You do not own this street';
  if (groupOwner(state, sp.group) !== pid) return 'You need the whole colour group';
  if (groupHasMortgage(state, sp.group)) return 'A title in this group is mortgaged';
  if (d.houses >= 5) return 'Already a hotel';
  if (d.houses !== minHouses(state, sp.group)) return 'Build evenly across the group';
  const cost = houseCost(spaceId);
  if (player(state, pid).cash < cost) return 'Not enough cash';
  if (d.houses === 4) {
    if (state.hotelsBank < 1) return 'No hotels left in the bank';
  } else if (state.housesBank < 1) {
    return 'Housing shortage — no houses left';
  }
  return null;
}

function canSellOn(state, pid, spaceId) {
  const sp = space(spaceId);
  if (!sp || sp.type !== 'street') return 'Not a street';
  const d = state.deed[spaceId];
  if (d.owner !== pid) return 'You do not own this street';
  if (d.houses <= 0) return 'Nothing to sell';
  if (d.houses !== maxHouses(state, sp.group)) return 'Sell evenly across the group';
  if (d.houses === 5 && state.housesBank < 4) {
    /* hotel must break to 4 houses, or sell all the way if shortage */
  }
  return null;
}

function canMortgage(state, pid, spaceId) {
  const d = state.deed[spaceId];
  if (!d || d.owner !== pid) return 'You do not own this';
  if (d.mortgaged) return 'Already mortgaged';
  const sp = space(spaceId);
  if (sp.group && GROUPS[sp.group] && groupHasBuildings(state, sp.group) && sp.type === 'street') {
    return 'Sell buildings on this colour group first';
  }
  return null;
}

function canUnmortgage(state, pid, spaceId) {
  const d = state.deed[spaceId];
  if (!d || d.owner !== pid) return 'You do not own this';
  if (!d.mortgaged) return 'Not mortgaged';
  if (player(state, pid).cash < liftCost(spaceId)) return 'Need mortgage plus 10% interest';
  return null;
}

function doBuild(state, pid, spaceId, events) {
  const err = canBuildOn(state, pid, spaceId);
  if (err) return err;
  const d = state.deed[spaceId];
  const cost = houseCost(spaceId);
  player(state, pid).cash -= cost;
  if (d.houses === 4) {
    state.housesBank += 4;
    state.hotelsBank -= 1;
    d.houses = 5;
    events.push({ type: 'hotel', text: `${player(state, pid).name} opens a hotel on ${space(spaceId).name}`, toast: true });
    log(state, `${player(state, pid).name} builds a hotel on ${space(spaceId).name}`);
  } else {
    state.housesBank -= 1;
    d.houses += 1;
    log(state, `${player(state, pid).name} builds a house on ${space(spaceId).name}`);
  }
  return null;
}

function doSell(state, pid, spaceId, events) {
  const err = canSellOn(state, pid, spaceId);
  if (err) return err;
  const d = state.deed[spaceId];
  const refund = Math.floor(houseCost(spaceId) / 2);
  if (d.houses === 5) {
    if (state.housesBank >= 4) {
      state.hotelsBank += 1;
      state.housesBank -= 4;
      d.houses = 4;
    } else {
      state.hotelsBank += 1;
      d.houses = 0;
      player(state, pid).cash += refund * 4;
      events.push({ type: 'sell', text: `Hotel sold outright (housing shortage)` });
    }
  } else {
    d.houses -= 1;
    state.housesBank += 1;
  }
  player(state, pid).cash += refund;
  log(state, `${player(state, pid).name} sells a building on ${space(spaceId).name} for $${refund}`);
  return null;
}

function doMortgage(state, pid, spaceId) {
  const err = canMortgage(state, pid, spaceId);
  if (err) return err;
  const d = state.deed[spaceId];
  d.mortgaged = true;
  player(state, pid).cash += space(spaceId).mortgage;
  log(state, `${player(state, pid).name} mortgages ${space(spaceId).name}`);
  return null;
}

function doUnmortgage(state, pid, spaceId) {
  const err = canUnmortgage(state, pid, spaceId);
  if (err) return err;
  const d = state.deed[spaceId];
  const cost = liftCost(spaceId);
  player(state, pid).cash -= cost;
  d.mortgaged = false;
  log(state, `${player(state, pid).name} lifts the mortgage on ${space(spaceId).name} for $${cost}`);
  return null;
}

function sellAllBuildings(state, pid, events) {
  const ids = propertiesOf(state, pid);
  let guard = 0;
  while (ids.some((id) => state.deed[id].houses > 0) && guard++ < 200) {
    const withH = ids.filter((id) => state.deed[id].houses > 0);
    withH.sort((a, b) => state.deed[b].houses - state.deed[a].houses);
    const pick = withH.find((id) => !canSellOn(state, pid, id)) || withH[0];
    const err = doSell(state, pid, pick, events);
    if (err) {
      /* force dump remaining */
      for (const id of withH) {
        const d = state.deed[id];
        const h = d.houses;
        if (h === 5) {
          state.hotelsBank += 1;
          player(state, pid).cash += Math.floor(houseCost(id) / 2) * 5;
        } else {
          state.housesBank += h;
          player(state, pid).cash += Math.floor(houseCost(id) / 2) * h;
        }
        d.houses = 0;
      }
      break;
    }
  }
}

function transferAssets(state, fromId, to, events) {
  const from = player(state, fromId);
  if (to !== 'bank') {
    const cred = player(state, to);
    cred.cash += from.cash;
    from.cash = 0;
    cred.cards += from.cards;
    if (from.cardOrigin) cred.cardOrigin = (cred.cardOrigin || []).concat(from.cardOrigin);
    from.cards = 0;
    from.cardOrigin = [];
    for (const id of propertiesOf(state, fromId)) {
      const d = state.deed[id];
      d.owner = to;
      if (d.mortgaged) {
        const ten = Math.ceil(space(id).mortgage * 0.1);
        if (cred.cash >= ten) {
          cred.cash -= ten;
          toBank(state, ten);
          log(state, `${cred.name} pays 10% interest on mortgaged ${space(id).name}`);
        }
      }
    }
  } else {
    toBank(state, from.cash);
    from.cash = 0;
    if (from.cardOrigin) {
      for (const w of from.cardOrigin) returnCardTo(state, w);
    }
    from.cards = 0;
    from.cardOrigin = [];
    const lots = propertiesOf(state, fromId);
    for (const id of lots) {
      const d = state.deed[id];
      d.houses = 0;
      d.mortgaged = false;
      d.owner = null;
    }
    if (lots.length && state.rules.auctions) {
      state.pendingBankAuction = lots.slice();
    }
  }
}

function doBankruptcy(state, pid, events) {
  const p = player(state, pid);
  const pend = state.pending;
  const cred = pend && pend.kind === 'debt' ? pend.creditor : 'bank';
  sellAllBuildings(state, pid, events);
  events.push({ type: 'bankrupt', text: `${p.name} is bankrupt`, toast: true });
  log(state, `${p.name} goes bankrupt` + (cred === 'bank' ? ' to the bank' : ` to ${player(state, cred).name}`));
  transferAssets(state, pid, cred === 'bank' ? 'bank' : cred, events);
  p.bankrupt = true;
  p.cash = 0;
  p.jail = false;
  p.cards = 0;

  const alive = solvent(state);
  if (alive.length <= 1) {
    finishGame(state, alive[0] ? alive[0].id : null, 'Last merchant standing');
    return;
  }
  if (state.pendingBankAuction && state.pendingBankAuction.length) {
    startAuction(state, state.pendingBankAuction.shift(), events, true);
    return;
  }
  if (pid === state.current) advanceTurn(state);
  else {
    state.pending = null;
    if (state.phase === 'debt') finishTurnIfIdle(state);
  }
}

function startAuction(state, spaceId, events, fromBank) {
  const first = fromBank ? state.current : (state.current + 1) % state.players.length;
  let idx = first;
  const order = [];
  for (let n = 0; n < state.players.length; n++) {
    const pl = state.players[(first + n) % state.players.length];
    if (!pl.bankrupt) order.push(pl.id);
  }
  state.phase = 'auction';
  state.pending = {
    kind: 'auction',
    space: spaceId,
    highBid: 0,
    highBidder: null,
    passed: [],
    toAct: order[0],
    order,
    fromBank: !!fromBank,
  };
  events.push({ type: 'auction', text: `Auction: ${space(spaceId).name}` });
}

function nextAuctionActor(pend) {
  const alive = pend.order.filter((id) => pend.passed.indexOf(id) < 0);
  if (!alive.length) return null;
  const cur = pend.order.indexOf(pend.toAct);
  for (let i = 1; i <= pend.order.length; i++) {
    const id = pend.order[(cur + i) % pend.order.length];
    if (pend.passed.indexOf(id) < 0) return id;
  }
  return null;
}

function closeAuction(state, events) {
  const pend = state.pending;
  const sp = space(pend.space);
  if (pend.highBidder == null || pend.highBid <= 0) {
    log(state, `${sp.name} remains unowned`);
    state.pending = null;
    if (state.pendingBankAuction && state.pendingBankAuction.length) {
      startAuction(state, state.pendingBankAuction.shift(), events, true);
      return;
    }
    state.pendingBankAuction = null;
    finishTurnIfIdle(state);
    return;
  }
  const winner = player(state, pend.highBidder);
  if (winner.cash < pend.highBid) {
    events.push({ type: 'info', text: `${winner.name} cannot honour the bid` });
    pend.passed.push(winner.id);
    pend.highBidder = null;
    pend.highBid = 0;
    const next = pend.order.find((id) => pend.passed.indexOf(id) < 0);
    if (!next) {
      state.deed[pend.space].owner = null;
      state.pending = null;
      finishTurnIfIdle(state);
      return;
    }
    pend.toAct = next;
    return;
  }
  winner.cash -= pend.highBid;
  state.deed[pend.space].owner = winner.id;
  state.deed[pend.space].mortgaged = false;
  events.push({ type: 'buy', text: `${winner.name} wins ${sp.name} for $${pend.highBid}`, toast: true });
  log(state, `${winner.name} buys ${sp.name} at auction for $${pend.highBid}`);
  state.pending = null;
  if (state.pendingBankAuction && state.pendingBankAuction.length) {
    startAuction(state, state.pendingBankAuction.shift(), events, true);
    return;
  }
  state.pendingBankAuction = null;
  finishTurnIfIdle(state);
}

function tradeBlocked(state, ids) {
  for (const id of ids) {
    const sp = space(id);
    if (!sp || !state.deed[id]) return `${(sp && sp.name) || id} is not a title`;
    if (sp.type === 'street' && groupHasBuildings(state, sp.group)) {
      return `Cannot trade ${sp.name} while its colour group has buildings`;
    }
  }
  return null;
}

function validateTrade(state, offer) {
  if (!offer || offer.from == null || offer.to == null) return 'Incomplete offer';
  const a = player(state, offer.from);
  const b = player(state, offer.to);
  if (!a || !b || a.bankrupt || b.bankrupt) return 'That merchant is out of the game';
  if (a.id === b.id) return 'Cannot trade with yourself';
  const give = offer.give || { cash: 0, properties: [], cards: 0 };
  const want = offer.want || { cash: 0, properties: [], cards: 0 };
  if ((give.cash || 0) < 0 || (want.cash || 0) < 0) return 'Cash cannot be negative';
  if ((give.cash || 0) > a.cash) return `${a.name} does not have that cash`;
  if ((want.cash || 0) > b.cash) return `${b.name} does not have that cash`;
  if ((give.cards || 0) > a.cards) return `${a.name} has no spare pardon`;
  if ((want.cards || 0) > b.cards) return `${b.name} has no spare pardon`;
  for (const id of give.properties || []) {
    if (!state.deed[id] || state.deed[id].owner !== a.id) return `${a.name} does not own that title`;
  }
  for (const id of want.properties || []) {
    if (!state.deed[id] || state.deed[id].owner !== b.id) return `${b.name} does not own that title`;
  }
  const blk = tradeBlocked(state, [].concat(give.properties || [], want.properties || []));
  if (blk) return blk;
  const something =
    (give.cash || 0) + (want.cash || 0) + (give.properties || []).length + (want.properties || []).length + (give.cards || 0) + (want.cards || 0);
  if (!something) return 'Offer is empty';
  return null;
}

function executeTrade(state, offer, events) {
  const err = validateTrade(state, offer);
  if (err) return err;
  const a = player(state, offer.from);
  const b = player(state, offer.to);
  const give = offer.give || { cash: 0, properties: [], cards: 0 };
  const want = offer.want || { cash: 0, properties: [], cards: 0 };
  a.cash -= give.cash || 0;
  b.cash += give.cash || 0;
  b.cash -= want.cash || 0;
  a.cash += want.cash || 0;
  a.cards -= give.cards || 0;
  b.cards += give.cards || 0;
  b.cards -= want.cards || 0;
  a.cards += want.cards || 0;
  for (const id of give.properties || []) state.deed[id].owner = b.id;
  for (const id of want.properties || []) state.deed[id].owner = a.id;
  events.push({ type: 'trade', text: `${a.name} and ${b.name} agree a trade`, toast: true });
  log(state, `${a.name} trades with ${b.name}`);
  return null;
}

function tryPayDebt(state, events) {
  const pend = state.pending;
  const p = player(state, pend.player);
  if (p.cash < pend.amount) return false;
  const to = pend.creditor;
  if (to === 'bank') toBank(state, pend.amount);
  else if (pend.chair) {
    /* residual chair payment: split $50 each if possible */
    const each = 50;
    for (const id of pend.chair) {
      p.cash -= each;
      player(state, id).cash += each;
    }
    state.pending = null;
    finishTurnIfIdle(state);
    return true;
  } else player(state, to).cash += pend.amount;
  p.cash -= pend.amount;
  log(state, `${p.name} pays $${pend.amount}`);
  state.pending = null;
  if (pend.after === 'jailmove') {
    state.fromJail = true;
    p.jail = false;
    p.jailRolls = 0;
    movePawn(state, p, pend.steps, events, state._rng);
  } else {
    finishTurnIfIdle(state);
  }
  return true;
}

function rollDice(rng, explicit) {
  if (explicit && explicit.length === 2) return explicit.slice();
  return [1 + Math.floor(rng() * 6), 1 + Math.floor(rng() * 6)];
}

function createState(opts, rng) {
  rng = rng || Math.random;
  const n = (opts && opts.players && opts.players.length) || 2;
  const list = (opts && opts.players) || [];
  const players = [];
  for (let i = 0; i < n; i++) {
    const src = list[i] || {};
    const tok = TOKENS[i % TOKENS.length];
    players.push({
      id: i,
      name: src.name || tok.name,
      token: src.token || tok.id,
      computer: !!src.computer,
      cash: STARTING_CASH,
      pos: 0,
      jail: false,
      jailRolls: 0,
      cards: 0,
      cardOrigin: [],
      bankrupt: false,
    });
  }
  const deed = {};
  for (const s of BOARD) {
    if (s.price) deed[s.id] = { owner: null, mortgaged: false, houses: 0 };
  }
  const chanceIds = CHANCE.map((c) => c.id);
  const chestIds = CHEST.map((c) => c.id);
  return {
    players,
    current: 0,
    phase: 'start',
    doubles: 0,
    dice: [0, 0],
    deed,
    housesBank: HOUSES_MAX,
    hotelsBank: HOTELS_MAX,
    chance: shuffle(chanceIds, rng),
    chest: shuffle(chestIds, rng),
    chanceDiscard: [],
    chestDiscard: [],
    parking: 0,
    pending: null,
    pendingBankAuction: null,
    log: [],
    round: 1,
    turnIndex: 0,
    winner: null,
    reason: null,
    justJailed: false,
    fromJail: false,
    tradeMemory: {},
    rules: Object.assign({}, DEFAULT_RULES, (opts && opts.rules) || {}),
  };
}

function managementOk(state) {
  return state.phase === 'start' || state.phase === 'post';
}

function legalActions(state) {
  if (state.phase === 'over') return [];
  const pid = state.phase === 'debt' && state.pending ? state.pending.player
    : state.phase === 'auction' && state.pending ? state.pending.toAct
    : state.current;
  const p = player(state, pid);
  const acts = [];
  if (state.phase === 'buy') {
    const sp = space(state.pending.space);
    if (p.cash >= sp.price) acts.push({ type: 'buy' });
    acts.push({ type: 'decline' });
    return acts;
  }
  if (state.phase === 'auction') {
    const pend = state.pending;
    const min = pend.highBid + 1;
    if (p.cash >= min) {
      acts.push({ type: 'auctionBid', amount: min });
      const caps = [10, 50, 100, Math.min(p.cash, min + 20)].filter((x) => x >= min && x <= p.cash);
      for (const a of caps) {
        if (!acts.some((x) => x.type === 'auctionBid' && x.amount === a)) acts.push({ type: 'auctionBid', amount: a });
      }
    }
    acts.push({ type: 'auctionPass' });
    return acts;
  }
  if (state.phase === 'debt') {
    for (const id of propertiesOf(state, pid)) {
      if (!canSellOn(state, pid, id)) acts.push({ type: 'sell', space: id });
      if (!canMortgage(state, pid, id)) acts.push({ type: 'mortgage', space: id });
    }
    if (p.cash >= state.pending.amount) acts.push({ type: 'payDebt' });
    else if (!acts.length) acts.push({ type: 'bankrupt' });
    else acts.push({ type: 'bankrupt' });
    return acts;
  }
  if (state.phase === 'trade') {
    acts.push({ type: 'acceptTrade' });
    acts.push({ type: 'declineTrade' });
    return acts;
  }
  if (managementOk(state)) {
    for (const id of propertiesOf(state, pid)) {
      if (!canBuildOn(state, pid, id)) acts.push({ type: 'build', space: id });
      if (!canSellOn(state, pid, id)) acts.push({ type: 'sell', space: id });
      if (!canMortgage(state, pid, id)) acts.push({ type: 'mortgage', space: id });
      if (!canUnmortgage(state, pid, id)) acts.push({ type: 'unmortgage', space: id });
    }
    if (state.phase === 'post') acts.push({ type: 'endTurn' });
  }
  if (state.phase === 'start') {
    if (p.jail) {
      if (p.cash >= JAIL_FINE) acts.push({ type: 'payJail' });
      if (p.cards > 0) acts.push({ type: 'useJailCard' });
      acts.push({ type: 'roll' });
    } else {
      acts.push({ type: 'roll' });
    }
  }
  return acts;
}

function apply(state, action, rng) {
  rng = rng || Math.random;
  const s = clone(state);
  const events = [];
  if (!action || !action.type) return { state, events, error: 'No action' };
  if (s.phase === 'over') return { state, events, error: 'The game is over' };

  const fail = (msg) => ({ state, events: [], error: msg });

  switch (action.type) {
    case 'roll': {
      if (s.phase !== 'start') return fail('It is not time to roll');
      const p = player(s, s.current);
      const dice = rollDice(rng, action.dice);
      s.dice = dice;
      const isDbl = dice[0] === dice[1];
      events.push({ type: 'roll', dice, text: `${p.name} rolls ${dice[0]} and ${dice[1]}` });
      log(s, `${p.name} rolls ${dice[0]}+${dice[1]}${isDbl ? ' (doubles)' : ''}`);

      if (p.jail) {
        if (isDbl) {
          p.jail = false;
          p.jailRolls = 0;
          s.fromJail = true;
          s.doubles = 0;
          events.push({ type: 'jail', text: `${p.name} rolls doubles and leaves Lockup`, toast: true });
          movePawn(s, p, dice[0] + dice[1], events, rng);
          return { state: s, events, error: null };
        }
        p.jailRolls += 1;
        if (p.jailRolls >= 3) {
          events.push({ type: 'jail', text: `${p.name} must pay $50 after a third try` });
          if (p.cash >= JAIL_FINE) {
            p.cash -= JAIL_FINE;
            toBank(s, JAIL_FINE);
            p.jail = false;
            p.jailRolls = 0;
            s.fromJail = true;
            movePawn(s, p, dice[0] + dice[1], events, rng);
          } else if (payTo(s, p.id, 'bank', JAIL_FINE, events, 'Lockup fine $50')) {
            /* unpaid handled */
          } else {
            s.pending.after = 'jailmove';
            s.pending.steps = dice[0] + dice[1];
          }
          return { state: s, events, error: null };
        }
        log(s, `${p.name} stays in Lockup`);
        advanceTurn(s);
        return { state: s, events, error: null };
      }

      if (isDbl) s.doubles += 1;
      else s.doubles = 0;
      if (s.doubles >= 3) {
        sendToJail(s, p, events);
        events.push({ type: 'jail', text: `Third doubles — ${p.name} is sent to Lockup`, toast: true });
        advanceTurn(s);
        return { state: s, events, error: null };
      }
      movePawn(s, p, dice[0] + dice[1], events, rng);
      return { state: s, events, error: null };
    }
    case 'payJail': {
      const p = player(s, s.current);
      if (!p.jail || s.phase !== 'start') return fail('You are not in Lockup');
      if (p.cash < JAIL_FINE) return fail('Not enough cash for the $50 fine');
      p.cash -= JAIL_FINE;
      toBank(s, JAIL_FINE);
      p.jail = false;
      p.jailRolls = 0;
      log(s, `${p.name} pays $50 to leave Lockup`);
      return { state: s, events, error: null };
    }
    case 'useJailCard': {
      const p = player(s, s.current);
      if (!p.jail || s.phase !== 'start') return fail('You are not in Lockup');
      if (p.cards < 1) return fail('You have no magistrate’s pardon');
      p.cards -= 1;
      const which = (p.cardOrigin && p.cardOrigin.shift()) || 'chance';
      returnCardTo(s, which);
      p.jail = false;
      p.jailRolls = 0;
      log(s, `${p.name} uses a magistrate’s pardon`);
      return { state: s, events, error: null };
    }
    case 'buy': {
      if (s.phase !== 'buy') return fail('Nothing is for sale');
      const p = player(s, s.current);
      const sp = space(s.pending.space);
      if (p.cash < sp.price) return fail(`Need $${sp.price} to buy ${sp.name}`);
      p.cash -= sp.price;
      s.deed[sp.id].owner = p.id;
      events.push({ type: 'buy', text: `${p.name} buys ${sp.name} for $${sp.price}` });
      log(s, `${p.name} buys ${sp.name} for $${sp.price}`);
      s.pending = null;
      finishTurnIfIdle(s);
      return { state: s, events, error: null };
    }
    case 'decline': {
      if (s.phase !== 'buy') return fail('Nothing to decline');
      const sp = space(s.pending.space);
      if (s.rules.auctions) startAuction(s, sp.id, events, false);
      else {
        s.pending = null;
        finishTurnIfIdle(s);
      }
      return { state: s, events, error: null };
    }
    case 'auctionBid': {
      if (s.phase !== 'auction') return fail('No auction is open');
      const pend = s.pending;
      const p = player(s, pend.toAct);
      const amt = action.amount | 0;
      if (amt <= pend.highBid) return fail('Bid must beat the current bid');
      if (amt > p.cash) return fail('You cannot bid more than your cash');
      pend.highBid = amt;
      pend.highBidder = p.id;
      pend.passed = pend.passed.filter((id) => id !== p.id);
      const next = nextAuctionActor(pend);
      pend.toAct = next;
      const still = pend.order.filter((id) => pend.passed.indexOf(id) < 0);
      if (still.length === 1 && pend.highBidder === still[0]) closeAuction(s, events);
      return { state: s, events, error: null };
    }
    case 'auctionPass': {
      if (s.phase !== 'auction') return fail('No auction is open');
      const pend = s.pending;
      if (pend.passed.indexOf(pend.toAct) < 0) pend.passed.push(pend.toAct);
      const still = pend.order.filter((id) => pend.passed.indexOf(id) < 0);
      if (still.length === 0 || (still.length === 1 && pend.highBidder === still[0]) || (still.length === 1 && pend.highBidder == null)) {
        closeAuction(s, events);
      } else {
        pend.toAct = nextAuctionActor(pend);
      }
      return { state: s, events, error: null };
    }
    case 'build': {
      if (!managementOk(s) && s.phase !== 'debt') return fail('You cannot build right now');
      const pid = s.phase === 'debt' ? s.pending.player : s.current;
      const err = doBuild(s, pid, action.space, events);
      if (err) return fail(err);
      return { state: s, events, error: null };
    }
    case 'sell': {
      const pid = s.phase === 'debt' ? s.pending.player : s.current;
      if (!managementOk(s) && s.phase !== 'debt') return fail('You cannot sell buildings now');
      const err = doSell(s, pid, action.space, events);
      if (err) return fail(err);
      return { state: s, events, error: null };
    }
    case 'mortgage': {
      const pid = s.phase === 'debt' ? s.pending.player : s.current;
      if (!managementOk(s) && s.phase !== 'debt') return fail('You cannot mortgage now');
      const err = doMortgage(s, pid, action.space);
      if (err) return fail(err);
      events.push({ type: 'mortgage', text: `${player(s, pid).name} mortgages ${space(action.space).name}` });
      return { state: s, events, error: null };
    }
    case 'unmortgage': {
      if (!managementOk(s)) return fail('You cannot lift a mortgage now');
      const err = doUnmortgage(s, s.current, action.space);
      if (err) return fail(err);
      return { state: s, events, error: null };
    }
    case 'payDebt': {
      if (s.phase !== 'debt') return fail('No debt to pay');
      if (!tryPayDebt(s, events)) return fail(`Still short of $${s.pending.amount}`);
      return { state: s, events, error: null };
    }
    case 'bankrupt': {
      if (s.phase !== 'debt') return fail('You are not settling a debt');
      doBankruptcy(s, s.pending.player, events);
      return { state: s, events, error: null };
    }
    case 'endTurn': {
      if (s.phase !== 'post') return fail('Finish the current action first');
      if (s.dice[0] === s.dice[1] && !s.fromJail && !s.justJailed) {
        s.phase = 'start';
        return { state: s, events, error: null };
      }
      advanceTurn(s);
      return { state: s, events, error: null };
    }
    case 'proposeTrade': {
      if (!managementOk(s)) return fail('You cannot trade right now');
      const err = validateTrade(s, action.offer);
      if (err) return fail(err);
      s.phase = 'trade';
      s.pending = { kind: 'trade', offer: action.offer, prevPhase: state.phase };
      s.tradeMemory = s.tradeMemory || {};
      const key = action.offer.from + '-' + action.offer.to;
      s.tradeMemory[key] = s.turnIndex;
      events.push({ type: 'trade', text: `${player(s, action.offer.from).name} offers a trade to ${player(s, action.offer.to).name}` });
      return { state: s, events, error: null };
    }
    case 'acceptTrade': {
      if (s.phase !== 'trade') return fail('No trade is on the table');
      const err = executeTrade(s, s.pending.offer, events);
      if (err) return fail(err);
      const prev = s.pending.prevPhase || 'start';
      s.pending = null;
      s.phase = prev;
      return { state: s, events, error: null };
    }
    case 'declineTrade': {
      if (s.phase !== 'trade') return fail('No trade is on the table');
      const prev = s.pending.prevPhase || 'start';
      log(s, `${player(s, s.pending.offer.to).name} declines a trade`);
      s.pending = null;
      s.phase = prev;
      return { state: s, events, error: null };
    }
    case 'counterTrade': {
      if (s.phase !== 'trade') return fail('No trade is on the table');
      const offer = action.offer;
      const err = validateTrade(s, offer);
      if (err) return fail(err);
      s.pending.offer = offer;
      events.push({ type: 'trade', text: `${player(s, offer.from).name} counters` });
      return { state: s, events, error: null };
    }
    default:
      return fail('Unknown action');
  }
}

function invariants(state) {
  const issues = [];
  const owners = {};
  let houses = 0;
  let hotels = 0;
  if (state.housesBank < 0 || state.hotelsBank < 0) issues.push('negative building stock');
  for (const id of Object.keys(state.deed).map(Number)) {
    const d = state.deed[id];
    if (d.houses === 5) hotels += 1;
    else houses += d.houses;
    if (d.owner != null) {
      if (owners[id]) issues.push('double owner ' + id);
      owners[id] = d.owner;
      if (state.players[d.owner].bankrupt) issues.push('bankrupt owns ' + id);
    }
    if (d.houses < 0 || d.houses > 5) issues.push('bad houses ' + id);
  }
  if (houses + state.housesBank !== HOUSES_MAX) issues.push(`houses ${houses}+${state.housesBank} != ${HOUSES_MAX}`);
  if (hotels + state.hotelsBank !== HOTELS_MAX) issues.push(`hotels ${hotels}+${state.hotelsBank} != ${HOTELS_MAX}`);
  for (const p of state.players) {
    if (!p.bankrupt && p.cash < 0 && state.phase !== 'debt') issues.push(`${p.name} negative cash`);
    if (p.cards < 0) issues.push('negative cards');
  }
  const heldJail = state.players.reduce((n, p) => n + p.cards, 0);
  const chanceAll = state.chance.length + state.chanceDiscard.length + (heldJail); /* jail cards split */
  /* decks plus discards plus held jail cards should cover 16+16, but jail cards are removed from decks */
  const chanceIds = new Set(state.chance.concat(state.chanceDiscard));
  const chestIds = new Set(state.chest.concat(state.chestDiscard));
  for (const p of state.players) {
    for (const w of p.cardOrigin || []) {
      if (w === 'chance') chanceIds.add('c-jailcard');
      else chestIds.add('k-jailcard');
    }
  }
  if (chanceIds.size > 16) issues.push('chance overflow');
  if (chestIds.size > 16) issues.push('chest overflow');
  return issues;
}

function boardComposition() {
  const types = {};
  const groups = {};
  for (const s of BOARD) {
    types[s.type] = (types[s.type] || 0) + 1;
    if (s.group) groups[s.group] = (groups[s.group] || 0) + 1;
  }
  return { length: BOARD.length, types, groups };
}

function spacePoint(id) {
  /* 13×13 board: corners 2×2, sides 1×2. GO at bottom-right. */
  if (id === 0) return { x: 12, y: 12, side: 'br', w: 2, h: 2 };
  if (id >= 1 && id <= 9) return { x: 11 - id + 0.5, y: 12, side: 'bottom', w: 1, h: 2 };
  if (id === 10) return { x: 1, y: 12, side: 'bl', w: 2, h: 2 };
  if (id >= 11 && id <= 19) return { x: 1, y: 11 - (id - 10) + 0.5, side: 'left', w: 2, h: 1 };
  if (id === 20) return { x: 1, y: 1, side: 'tl', w: 2, h: 2 };
  if (id >= 21 && id <= 29) return { x: 2 + (id - 21) + 0.5, y: 1, side: 'top', w: 1, h: 2 };
  if (id === 30) return { x: 12, y: 1, side: 'tr', w: 2, h: 2 };
  if (id >= 31 && id <= 39) return { x: 12, y: 2 + (id - 31) + 0.5, side: 'right', w: 2, h: 1 };
  return { x: 6.5, y: 6.5, side: 'c', w: 1, h: 1 };
}

const Rules = {
  STARTING_CASH,
  GO_SALARY,
  JAIL_FINE,
  HOUSES_MAX,
  HOTELS_MAX,
  JAIL_POS,
  GO_TO_JAIL,
  DEFAULT_RULES,
  TOKENS,
  GROUPS,
  BOARD,
  CHANCE,
  CHEST,
  clone,
  mulberry32,
  shuffle,
  space,
  createState,
  apply,
  legalActions,
  rentOn,
  netWorth,
  groupOwner,
  ownedInGroup,
  propertiesOf,
  houseCost,
  liftCost,
  canBuildOn,
  canSellOn,
  canMortgage,
  canUnmortgage,
  validateTrade,
  invariants,
  boardComposition,
  spacePoint,
  solvent,
  buildingsOf,
};

if (typeof window !== 'undefined') window.Rules = Rules;
if (typeof module !== 'undefined') module.exports = Rules;
})();
