(function () {
'use strict';

const COLORS = ['rose', 'sky', 'gold', 'cream'];
const COLOR_HEX = { rose: '#c44536', sky: '#2b6cb0', gold: '#d69e2e', cream: '#c4b49a' };
const RESOURCES = ['lumber', 'brick', 'wool', 'grain', 'ore'];
const TERRAIN_RESOURCE = {
  forest: 'lumber', pasture: 'wool', field: 'grain', hill: 'brick', mountain: 'ore', desert: null,
};
const TERRAIN_COUNTS = { forest: 4, pasture: 4, field: 4, hill: 3, mountain: 3, desert: 1 };
const TERRAIN_LIST = ['forest', 'pasture', 'field', 'hill', 'mountain', 'desert'];
const NUMBERS = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];
const PIPS = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };
const DEV_TYPES = { knight: 14, vp: 5, roadBuilding: 2, yearOfPlenty: 2, monopoly: 2 };
const COSTS = {
  road: { lumber: 1, brick: 1 },
  settlement: { lumber: 1, brick: 1, wool: 1, grain: 1 },
  city: { grain: 2, ore: 3 },
  dev: { wool: 1, grain: 1, ore: 1 },
};
const PIECES = { roads: 15, settlements: 5, cities: 4 };
const BANK_EACH = 19;
const DEFAULT_HOUSE = { board: 'beginner', victory: 10, friendlyRobber: false };
const HEX_AXIAL = [
  [0, -2], [1, -2], [2, -2],
  [-1, -1], [0, -1], [1, -1], [2, -1],
  [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0],
  [-2, 1], [-1, 1], [0, 1], [1, 1],
  [-2, 2], [-1, 2], [0, 2],
];
const SIZE = 1;
const SQRT3 = Math.sqrt(3);

const BEGINNER_TERRAIN = [
  'mountain', 'pasture', 'forest',
  'field', 'hill', 'pasture', 'hill',
  'field', 'mountain', 'desert', 'forest', 'field',
  'forest', 'mountain', 'field', 'pasture',
  'pasture', 'hill', 'forest',
];

function emptyRes() {
  return { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
}
function addRes(a, b, n = 1) {
  const o = { ...a };
  for (const r of RESOURCES) o[r] += (b[r] || 0) * n;
  return o;
}
function subRes(a, b) {
  return addRes(a, b, -1);
}
function hasRes(hand, cost) {
  return RESOURCES.every((r) => (hand[r] || 0) >= (cost[r] || 0));
}
function resCount(hand) {
  return RESOURCES.reduce((n, r) => n + (hand[r] || 0), 0);
}
function clone(v) {
  return JSON.parse(JSON.stringify(v));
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
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function pickN(rng, n) {
  return Math.floor(rng() * n);
}
function hexPixel(q, r) {
  return { x: SIZE * SQRT3 * (q + r / 2), y: SIZE * 1.5 * r };
}
function hexCorners(cx, cy) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    pts.push({ x: cx + SIZE * Math.cos(a), y: cy + SIZE * Math.sin(a) });
  }
  return pts;
}
function vkey(x, y) {
  return `${Math.round(x * 1000)},${Math.round(y * 1000)}`;
}
function axialDist(a, b) {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}
function hexesAdjacent(a, b) {
  return axialDist(a, b) === 1;
}

function collectGeometry() {
  const vmap = new Map();
  const vertices = [];
  const hexes = HEX_AXIAL.map(([q, r], id) => {
    const { x, y } = hexPixel(q, r);
    const corners = hexCorners(x, y);
    const vids = corners.map((p) => {
      const k = vkey(p.x, p.y);
      if (!vmap.has(k)) {
        const vid = vertices.length;
        vmap.set(k, vid);
        vertices.push({ id: vid, x: p.x, y: p.y, hexes: [], edges: [], key: k });
      }
      const vid = vmap.get(k);
      if (!vertices[vid].hexes.includes(id)) vertices[vid].hexes.push(id);
      return vid;
    });
    return { id, q, r, x, y, vertices: vids, terrain: null, number: null };
  });
  const emap = new Map();
  const edges = [];
  for (const h of hexes) {
    for (let i = 0; i < 6; i++) {
      const a = h.vertices[i];
      const b = h.vertices[(i + 1) % 6];
      const k = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (!emap.has(k)) {
        const eid = edges.length;
        emap.set(k, eid);
        edges.push({ id: eid, v1: Math.min(a, b), v2: Math.max(a, b), hexes: [] });
        vertices[a].edges.push(eid);
        vertices[b].edges.push(eid);
      }
      const eid = emap.get(k);
      if (!edges[eid].hexes.includes(h.id)) edges[eid].hexes.push(h.id);
    }
  }
  return { hexes, vertices, edges };
}

function coastalCycle(vertices, edges) {
  const coastalE = edges.filter((e) => vertices[e.v1].hexes.length < 3 && vertices[e.v2].hexes.length < 3);
  const adj = new Map();
  for (const e of coastalE) {
    (adj.get(e.v1) || adj.set(e.v1, []).get(e.v1)).push({ to: e.v2, e: e.id });
    (adj.get(e.v2) || adj.set(e.v2, []).get(e.v2)).push({ to: e.v1, e: e.id });
  }
  let start = 0;
  let bestY = Infinity;
  let bestX = Infinity;
  for (const v of vertices) {
    if (v.hexes.length >= 3) continue;
    if (v.y < bestY - 1e-6 || (Math.abs(v.y - bestY) < 1e-6 && v.x < bestX)) {
      bestY = v.y;
      bestX = v.x;
      start = v.id;
    }
  }
  const order = [start];
  let prev = -1;
  let cur = start;
  for (let n = 0; n < 80; n++) {
    const opts = adj.get(cur) || [];
    const nxt = opts.find((o) => o.to !== prev);
    if (!nxt || nxt.to === start) break;
    order.push(nxt.to);
    prev = cur;
    cur = nxt.to;
  }
  return { order, coastalE };
}

function portSlots(vertices, edges) {
  const { order } = coastalCycle(vertices, edges);
  const slots = [];
  const used = new Set();
  const starts = [1, 4, 7, 10, 13, 16, 19, 22, 25];
  for (const i of starts) {
    const a = order[i % order.length];
    const b = order[(i + 1) % order.length];
    if (used.has(a) || used.has(b)) continue;
    used.add(a);
    used.add(b);
    const edge = edges.find((e) => (e.v1 === a && e.v2 === b) || (e.v1 === b && e.v2 === a));
    slots.push({ vertices: [a, b], edge: edge ? edge.id : null });
  }
  return slots;
}

const PORT_TYPES = [
  { kind: 'any', ratio: 3, resource: null },
  { kind: 'any', ratio: 3, resource: null },
  { kind: 'any', ratio: 3, resource: null },
  { kind: 'any', ratio: 3, resource: null },
  { kind: 'resource', ratio: 2, resource: 'wool' },
  { kind: 'resource', ratio: 2, resource: 'brick' },
  { kind: 'resource', ratio: 2, resource: 'lumber' },
  { kind: 'resource', ratio: 2, resource: 'grain' },
  { kind: 'resource', ratio: 2, resource: 'ore' },
];

function redsAdjacent(hexes) {
  for (let i = 0; i < hexes.length; i++) {
    if (hexes[i].number !== 6 && hexes[i].number !== 8) continue;
    for (let j = i + 1; j < hexes.length; j++) {
      if (hexes[j].number !== 6 && hexes[j].number !== 8) continue;
      if (hexesAdjacent(hexes[i], hexes[j])) return true;
    }
  }
  return false;
}

function assignNumbers(hexes, rng, avoidRed) {
  const land = hexes.filter((h) => h.terrain !== 'desert');
  for (let attempt = 0; attempt < 80; attempt++) {
    const nums = shuffle(NUMBERS, rng);
    land.forEach((h, i) => { h.number = nums[i]; });
    hexes.filter((h) => h.terrain === 'desert').forEach((h) => { h.number = null; });
    if (!avoidRed || !redsAdjacent(hexes)) return true;
  }
  land.forEach((h, i) => { h.number = NUMBERS[i]; });
  if (!avoidRed) return true;
  for (let i = 0; i < land.length; i++) {
    for (let j = i + 1; j < land.length; j++) {
      const a = land[i].number;
      const b = land[j].number;
      land[i].number = b;
      land[j].number = a;
      if (!redsAdjacent(hexes)) return true;
      land[i].number = a;
      land[j].number = b;
    }
  }
  return !redsAdjacent(hexes);
}

function makeBoard(opts = {}, rng = Math.random) {
  const geo = collectGeometry();
  const house = { ...DEFAULT_HOUSE, ...opts };
  const avoidRed = opts.avoidRed !== false;
  let terrains;
  if (house.board === 'beginner') terrains = BEGINNER_TERRAIN.slice();
  else {
    const bag = [];
    for (const [t, n] of Object.entries(TERRAIN_COUNTS)) for (let i = 0; i < n; i++) bag.push(t);
    terrains = shuffle(bag, rng);
  }
  geo.hexes.forEach((h, i) => { h.terrain = terrains[i]; h.number = null; });
  assignNumbers(geo.hexes, rng, avoidRed);
  const slots = portSlots(geo.vertices, geo.edges);
  const types = house.board === 'beginner' ? PORT_TYPES.slice() : shuffle(PORT_TYPES, rng);
  const ports = slots.map((s, i) => ({
    id: i,
    kind: types[i].kind,
    ratio: types[i].ratio,
    resource: types[i].resource,
    vertices: s.vertices.slice(),
    edge: s.edge,
  }));
  for (const p of ports) {
    for (const vid of p.vertices) {
      geo.vertices[vid].port = p.id;
    }
  }
  const desert = geo.hexes.find((h) => h.terrain === 'desert');
  return {
    hexes: geo.hexes,
    vertices: geo.vertices.map((v) => ({ id: v.id, x: v.x, y: v.y, hexes: v.hexes.slice(), edges: v.edges.slice(), port: v.port ?? null })),
    edges: geo.edges.map((e) => ({ id: e.id, v1: e.v1, v2: e.v2, hexes: e.hexes.slice() })),
    ports,
    robber: desert ? desert.id : 0,
  };
}

function makeDevDeck(rng) {
  const bag = [];
  for (const [t, n] of Object.entries(DEV_TYPES)) for (let i = 0; i < n; i++) bag.push(t);
  return shuffle(bag, rng);
}

function makePlayer(id, color) {
  return {
    id,
    color,
    resources: emptyRes(),
    roads: [],
    settlements: [],
    cities: [],
    supply: { ...PIECES },
    devHand: [],
    playedKnights: [],
    playedDev: [],
    knightsPlayed: 0,
    newDev: [],
    vpCards: 0,
  };
}

function createGame(playerCount, house = {}, rng = Math.random) {
  const n = playerCount === 3 ? 3 : 4;
  const board = makeBoard(house, rng);
  const players = [];
  for (let i = 0; i < n; i++) players.push(makePlayer(i, COLORS[i]));
  return {
    players,
    board,
    bank: { lumber: BANK_EACH, brick: BANK_EACH, wool: BANK_EACH, grain: BANK_EACH, ore: BANK_EACH },
    deck: makeDevDeck(rng),
    discardDev: [],
    turn: 0,
    actor: 0,
    phase: 'setupSettlement',
    setupIndex: 0,
    lastSetupVertex: null,
    dice: null,
    rolled: false,
    playedDevThisTurn: false,
    tradeOffersThisTurn: 0,
    pendingTrade: null,
    discardNeed: {},
    robberMovedFrom: null,
    freeRoads: 0,
    yopLeft: 0,
    house: { ...DEFAULT_HOUSE, ...house },
    largestArmy: null,
    longestRoad: null,
    winner: null,
    turnNumber: 0,
    log: [],
    seq: 0,
  };
}

function otherEnd(edge, vid) {
  return edge.v1 === vid ? edge.v2 : edge.v1;
}

function buildingAt(state, vid) {
  for (const p of state.players) {
    if (p.settlements.includes(vid)) return { player: p.id, kind: 'settlement' };
    if (p.cities.includes(vid)) return { player: p.id, kind: 'city' };
  }
  return null;
}

function roadOwner(state, eid) {
  for (const p of state.players) if (p.roads.includes(eid)) return p.id;
  return null;
}

function vertexNeighbors(state, vid) {
  const v = state.board.vertices[vid];
  return v.edges.map((eid) => otherEnd(state.board.edges[eid], vid));
}

function distanceOk(state, vid) {
  if (buildingAt(state, vid)) return false;
  return vertexNeighbors(state, vid).every((n) => !buildingAt(state, n));
}

function playerConnectedToVertex(state, pid, vid) {
  const p = state.players[pid];
  if (p.settlements.includes(vid) || p.cities.includes(vid)) return true;
  return p.roads.some((eid) => {
    const e = state.board.edges[eid];
    return e.v1 === vid || e.v2 === vid;
  });
}

function roadConnects(state, pid, eid) {
  const e = state.board.edges[eid];
  const p = state.players[pid];
  const ownBuilding = (vid) => p.settlements.includes(vid) || p.cities.includes(vid);
  const blocked = (vid) => {
    const b = buildingAt(state, vid);
    return b && b.player !== pid;
  };
  const ownRoadAt = (vid) => p.roads.some((id) => {
    const ed = state.board.edges[id];
    return ed.v1 === vid || ed.v2 === vid;
  });
  for (const vid of [e.v1, e.v2]) {
    if (ownBuilding(vid)) return true;
    if (!blocked(vid) && ownRoadAt(vid)) return true;
  }
  return false;
}

function legalSetupSettlements(state) {
  const out = [];
  for (const v of state.board.vertices) if (distanceOk(state, v.id)) out.push(v.id);
  return out;
}

function legalSetupRoads(state, fromVertex) {
  const v = state.board.vertices[fromVertex];
  const out = [];
  for (const eid of v.edges) {
    if (roadOwner(state, eid) == null) out.push(eid);
  }
  return out;
}

function legalRoads(state, pid) {
  const p = state.players[pid];
  if (p.supply.roads <= 0) return [];
  const out = [];
  for (const e of state.board.edges) {
    if (roadOwner(state, e.id) != null) continue;
    if (roadConnects(state, pid, e.id)) out.push(e.id);
  }
  return out;
}

function legalSettlements(state, pid) {
  const p = state.players[pid];
  if (p.supply.settlements <= 0) return [];
  const out = [];
  for (const v of state.board.vertices) {
    if (!distanceOk(state, v.id)) continue;
    const connected = p.roads.some((eid) => {
      const e = state.board.edges[eid];
      return e.v1 === v.id || e.v2 === v.id;
    });
    if (connected) out.push(v.id);
  }
  return out;
}

function legalCities(state, pid) {
  const p = state.players[pid];
  if (p.supply.cities <= 0) return [];
  return p.settlements.slice();
}

function visibleVP(state, pid) {
  const p = state.players[pid];
  let n = p.settlements.length + 2 * p.cities.length;
  if (state.longestRoad === pid) n += 2;
  if (state.largestArmy === pid) n += 2;
  return n;
}

function totalVP(state, pid) {
  return visibleVP(state, pid) + state.players[pid].vpCards;
}

function longestRoadLength(state, pid) {
  const p = state.players[pid];
  if (!p.roads.length) return 0;
  const opp = new Set();
  for (const o of state.players) {
    if (o.id === pid) continue;
    for (const v of o.settlements) opp.add(v);
    for (const v of o.cities) opp.add(v);
  }
  const graph = new Map();
  const add = (a, b, e) => {
    if (opp.has(a)) return;
    if (!graph.has(a)) graph.set(a, []);
    graph.get(a).push({ to: b, e });
  };
  for (const eid of p.roads) {
    const e = state.board.edges[eid];
    add(e.v1, e.v2, eid);
    add(e.v2, e.v1, eid);
  }
  let best = 0;
  const dfs = (v, used) => {
    let local = 0;
    const nxt = graph.get(v) || [];
    for (const { to, e } of nxt) {
      if (used.has(e)) continue;
      used.add(e);
      local = Math.max(local, 1 + dfs(to, used));
      used.delete(e);
    }
    return local;
  };
  for (const v of graph.keys()) best = Math.max(best, dfs(v, new Set()));
  return best;
}

function updateLongestRoad(state) {
  const lens = state.players.map((p) => longestRoadLength(state, p.id));
  const maxLen = Math.max(0, ...lens);
  const tied = [];
  lens.forEach((n, i) => { if (n === maxLen && maxLen >= 5) tied.push(i); });
  const holder = state.longestRoad;
  if (maxLen < 5) {
    state.longestRoad = null;
    return;
  }
  if (holder != null && lens[holder] === maxLen) return;
  if (tied.length === 1) {
    state.longestRoad = tied[0];
    return;
  }
  if (holder != null && lens[holder] < maxLen) {
    state.longestRoad = null;
    return;
  }
  if (tied.length > 1) state.longestRoad = null;
}

function updateLargestArmy(state) {
  const counts = state.players.map((p) => p.knightsPlayed);
  const maxC = Math.max(0, ...counts);
  if (maxC < 3) {
    state.largestArmy = null;
    return;
  }
  const holder = state.largestArmy;
  if (holder != null && counts[holder] === maxC) return;
  const tied = [];
  counts.forEach((n, i) => { if (n === maxC) tied.push(i); });
  if (tied.length === 1) state.largestArmy = tied[0];
}

function maybeWin(state, pid) {
  if (state.phase === 'setupSettlement' || state.phase === 'setupRoad') return;
  if (pid !== state.turn) return;
  if (totalVP(state, pid) >= state.house.victory) state.winner = pid;
}

function pay(state, pid, cost) {
  const p = state.players[pid];
  p.resources = subRes(p.resources, cost);
  state.bank = addRes(state.bank, cost);
}

function takeFromBank(state, pid, res, n) {
  const got = Math.min(n, state.bank[res]);
  state.bank[res] -= got;
  state.players[pid].resources[res] += got;
  return got;
}

function giveToBank(state, pid, res, n) {
  const have = state.players[pid].resources[res];
  const g = Math.min(n, have);
  state.players[pid].resources[res] -= g;
  state.bank[res] += g;
  return g;
}

function setupPlayer(state) {
  const n = state.players.length;
  const i = state.setupIndex;
  if (i < n) return i;
  return 2 * n - 1 - i;
}

function isSecondSettlement(state) {
  return state.setupIndex >= state.players.length;
}

function produce(state, roll) {
  const events = [];
  if (roll === 7) return events;
  const owed = state.players.map(() => emptyRes());
  for (const h of state.board.hexes) {
    if (h.number !== roll) continue;
    if (h.id === state.board.robber) continue;
    const res = TERRAIN_RESOURCE[h.terrain];
    if (!res) continue;
    for (const vid of h.vertices) {
      const b = buildingAt(state, vid);
      if (!b) continue;
      owed[b.player][res] += b.kind === 'city' ? 2 : 1;
    }
  }
  for (const res of RESOURCES) {
    const per = owed.map((o) => o[res]);
    const total = per.reduce((a, b) => a + b, 0);
    if (!total) continue;
    const claimants = per.filter((n) => n > 0).length;
    if (state.bank[res] >= total) {
      per.forEach((n, pid) => {
        if (!n) return;
        state.players[pid].resources[res] += n;
        state.bank[res] -= n;
        events.push({ type: 'produce', player: pid, resource: res, n });
      });
    } else if (claimants === 1) {
      const pid = per.findIndex((n) => n > 0);
      const got = Math.min(per[pid], state.bank[res]);
      if (got) {
        state.players[pid].resources[res] += got;
        state.bank[res] -= got;
        events.push({ type: 'produce', player: pid, resource: res, n: got, short: true });
      }
    } else {
      events.push({ type: 'shortage', resource: res });
    }
  }
  return events;
}

function playersToDiscard(state) {
  const need = {};
  for (const p of state.players) {
    const c = resCount(p.resources);
    if (c > 7) need[p.id] = Math.floor(c / 2);
  }
  return need;
}

function adjacentPlayers(state, hexId) {
  const set = new Set();
  const h = state.board.hexes[hexId];
  for (const vid of h.vertices) {
    const b = buildingAt(state, vid);
    if (b) set.add(b.player);
  }
  return [...set];
}

function stealCandidates(state, hexId, thief) {
  return adjacentPlayers(state, hexId).filter((pid) => {
    if (pid === thief) return false;
    if (resCount(state.players[pid].resources) <= 0) return false;
    if (state.house.friendlyRobber && visibleVP(state, pid) <= 2) return false;
    return true;
  });
}

function friendlyHexOk(state, hexId, mover) {
  if (!state.house.friendlyRobber) return true;
  const adj = adjacentPlayers(state, hexId).filter((p) => p !== mover);
  if (!adj.length) return true;
  const weak = adj.filter((p) => visibleVP(state, p) <= 2);
  if (weak.length === adj.length) return false;
  return true;
}

function legalRobberHexes(state, mover) {
  const ids = state.board.hexes.map((h) => h.id).filter((id) => id !== state.board.robber);
  const ok = ids.filter((id) => friendlyHexOk(state, id, mover));
  return ok.length ? ok : ids;
}

function playerPorts(state, pid) {
  const p = state.players[pid];
  const verts = p.settlements.concat(p.cities);
  const ports = [];
  const seen = new Set();
  for (const vid of verts) {
    const portId = state.board.vertices[vid].port;
    if (portId == null || seen.has(portId)) continue;
    seen.add(portId);
    ports.push(state.board.ports[portId]);
  }
  return ports;
}

function tradeRate(state, pid, resource) {
  let rate = 4;
  for (const port of playerPorts(state, pid)) {
    if (port.kind === 'any') rate = Math.min(rate, port.ratio);
    if (port.kind === 'resource' && port.resource === resource) rate = Math.min(rate, port.ratio);
  }
  return rate;
}

function canAfford(state, pid, kind) {
  return hasRes(state.players[pid].resources, COSTS[kind]);
}

function nextDiscardActor(state) {
  const n = state.players.length;
  const start = state.turn;
  for (let k = 0; k < n; k++) {
    const pid = (start + k) % n;
    if ((state.discardNeed[pid] || 0) > 0) return pid;
  }
  return null;
}

function enterMain(state) {
  state.phase = 'main';
  state.actor = state.turn;
}

function afterRoll(state, total, events) {
  if (total === 7) {
    state.discardNeed = playersToDiscard(state);
    const d = nextDiscardActor(state);
    if (d != null) {
      state.phase = 'discard';
      state.actor = d;
    } else {
      state.phase = 'robber';
      state.actor = state.turn;
      state.robberMovedFrom = state.board.robber;
    }
  } else {
    const ev = produce(state, total);
    events.push(...ev);
    enterMain(state);
  }
}

function checkWinAndAwards(state, pid) {
  updateLongestRoad(state);
  updateLargestArmy(state);
  maybeWin(state, pid);
}

function note(state, text, extra) {
  state.log.push({ t: text, p: state.turn, seq: ++state.seq, ...extra });
}

function fail(state, error) {
  return { ok: false, state, error, events: [] };
}

function ok(state, events = []) {
  return { ok: true, state, error: null, events };
}

function playableDev(state, pid, card) {
  const p = state.players[pid];
  if (state.playedDevThisTurn) return false;
  if (card === 'vp') return false;
  const idx = p.devHand.findIndex((c, i) => c === card && !p.newDev.includes(i) && c !== 'vp');
  return idx >= 0;
}

function removeDev(state, pid, card) {
  const p = state.players[pid];
  let idx = -1;
  for (let i = 0; i < p.devHand.length; i++) {
    if (p.devHand[i] === card && !p.newDev.includes(i)) { idx = i; break; }
  }
  if (idx < 0) return false;
  p.devHand.splice(idx, 1);
  p.newDev = p.newDev.filter((j) => j !== idx).map((j) => (j > idx ? j - 1 : j));
  if (card === 'knight') {
    p.playedKnights.push(card);
    p.knightsPlayed += 1;
  } else {
    state.discardDev.push(card);
  }
  p.playedDev.push(card);
  return true;
}

function endTurnAdvance(state) {
  if (state.winner != null) {
    state.phase = 'ended';
    return;
  }
  const p = state.players[state.turn];
  p.newDev = [];
  state.turn = (state.turn + 1) % state.players.length;
  state.actor = state.turn;
  state.phase = 'preRoll';
  state.dice = null;
  state.rolled = false;
  state.playedDevThisTurn = false;
  state.tradeOffersThisTurn = 0;
  state.pendingTrade = null;
  state.freeRoads = 0;
  state.yopLeft = 0;
  state.turnNumber += 1;
}

function legalBankTrades(state, pid) {
  const p = state.players[pid];
  const acts = [];
  for (const give of RESOURCES) {
    const rate = tradeRate(state, pid, give);
    if (p.resources[give] < rate) continue;
    for (const get of RESOURCES) {
      if (get === give) continue;
      if (state.bank[get] <= 0) continue;
      acts.push({ type: 'bankTrade', give, get, n: rate });
    }
  }
  return acts;
}

function applyAction(state, action, rng = Math.random) {
  if (!action || !action.type) return fail(state, 'That is not a valid action.');
  if (state.winner != null && action.type !== 'noop') return fail(state, 'The game is already over.');
  const s = clone(state);
  const events = [];
  const pid = s.actor;
  const p = s.players[pid];

  const type = action.type;

  if (type === 'setupSettlement') {
    if (s.phase !== 'setupSettlement') return fail(state, 'It is not time to place a settlement.');
    if (!legalSetupSettlements(s).includes(action.vertex)) return fail(state, 'That spot is too close to another settlement.');
    p.settlements.push(action.vertex);
    p.supply.settlements -= 1;
    if (isSecondSettlement(s)) {
      const v = s.board.vertices[action.vertex];
      for (const hid of v.hexes) {
        const h = s.board.hexes[hid];
        const res = TERRAIN_RESOURCE[h.terrain];
        if (res) takeFromBank(s, pid, res, 1);
      }
    }
    s.lastSetupVertex = action.vertex;
    s.phase = 'setupRoad';
    note(s, `${p.color} placed a settlement`);
    return ok(s, events);
  }

  if (type === 'setupRoad') {
    if (s.phase !== 'setupRoad') return fail(state, 'It is not time to place a road.');
    if (!legalSetupRoads(s, s.lastSetupVertex).includes(action.edge)) return fail(state, 'The road must touch the settlement you just placed.');
    p.roads.push(action.edge);
    p.supply.roads -= 1;
    s.setupIndex += 1;
    const n = s.players.length;
    note(s, `${p.color} placed a road`);
    if (s.setupIndex >= n * 2) {
      s.phase = 'preRoll';
      s.turn = 0;
      s.actor = 0;
      s.lastSetupVertex = null;
    } else {
      s.actor = setupPlayer(s);
      s.turn = s.actor;
      s.phase = 'setupSettlement';
      s.lastSetupVertex = null;
    }
    updateLongestRoad(s);
    return ok(s, events);
  }

  if (type === 'roll') {
    if (s.phase !== 'preRoll') return fail(state, 'You cannot roll right now.');
    if (s.rolled) return fail(state, 'You already rolled this turn.');
    const d1 = action.d1 != null ? action.d1 : 1 + pickN(rng, 6);
    const d2 = action.d2 != null ? action.d2 : 1 + pickN(rng, 6);
    if (d1 < 1 || d1 > 6 || d2 < 1 || d2 > 6) return fail(state, 'Dice must be between 1 and 6.');
    s.dice = [d1, d2];
    s.rolled = true;
    const total = d1 + d2;
    note(s, `${p.color} rolled ${total}`, { dice: [d1, d2] });
    afterRoll(s, total, events);
    events.unshift({ type: 'roll', d1, d2, total });
    return ok(s, events);
  }

  if (type === 'discard') {
    if (s.phase !== 'discard') return fail(state, 'Nobody needs to discard.');
    const need = s.discardNeed[pid] || 0;
    if (need <= 0) return fail(state, 'You do not need to discard.');
    const give = action.resources || {};
    let n = 0;
    for (const r of RESOURCES) {
      const g = give[r] || 0;
      if (g < 0 || g > p.resources[r]) return fail(state, 'You cannot discard cards you do not have.');
      n += g;
    }
    if (n !== need) return fail(state, `Discard exactly ${need} cards (half of your hand, rounded down).`);
    for (const r of RESOURCES) {
      const g = give[r] || 0;
      if (!g) continue;
      p.resources[r] -= g;
      s.bank[r] += g;
    }
    delete s.discardNeed[pid];
    note(s, `${p.color} discarded ${n} cards`);
    const nxt = nextDiscardActor(s);
    if (nxt != null) {
      s.actor = nxt;
    } else {
      s.phase = 'robber';
      s.actor = s.turn;
      s.robberMovedFrom = s.board.robber;
    }
    return ok(s, events);
  }

  if (type === 'moveRobber') {
    if (s.phase !== 'robber') return fail(state, 'The robber is not waiting to be moved.');
    const hex = action.hex;
    if (!legalRobberHexes(s, pid).includes(hex)) {
      if (hex === s.board.robber) return fail(state, 'The robber must move to a different hex.');
      return fail(state, 'Friendly robber: that hex only touches settlers still finding their feet.');
    }
    s.board.robber = hex;
    const cands = stealCandidates(s, hex, pid);
    note(s, `${p.color} moved the robber`);
    events.push({ type: 'robber', hex });
    if (!cands.length) {
      if (s.rolled) enterMain(s);
      else {
        s.phase = 'preRoll';
        s.actor = s.turn;
      }
      s.playedDevThisTurn = s.playedDevThisTurn;
      return ok(s, events);
    }
    s.phase = 'steal';
    s.actor = pid;
    return ok(s, events);
  }

  if (type === 'steal') {
    if (s.phase !== 'steal') return fail(state, 'You are not stealing right now.');
    const from = action.from;
    const cands = stealCandidates(s, s.board.robber, pid);
    if (!cands.includes(from)) return fail(state, 'You can only steal from an opponent next to the robber who still has cards.');
    const hand = [];
    for (const r of RESOURCES) for (let i = 0; i < s.players[from].resources[r]; i++) hand.push(r);
    const pick = hand[pickN(rng, hand.length)];
    s.players[from].resources[pick] -= 1;
    s.players[pid].resources[pick] += 1;
    events.push({ type: 'steal', from, resource: pick });
    note(s, `${p.color} stole a card`);
    if (s.rolled) enterMain(s);
    else {
      s.phase = 'preRoll';
      s.actor = s.turn;
    }
    return ok(s, events);
  }

  if (type === 'buildRoad' || type === 'freeRoad') {
    const free = type === 'freeRoad' || s.phase === 'roadBuilding';
    if (!free && s.phase !== 'main') return fail(state, 'You can build after the dice have been resolved.');
    if (free && s.phase !== 'roadBuilding' && s.freeRoads <= 0 && s.phase !== 'main') return fail(state, 'You have no free roads to place.');
    if (s.phase === 'main' && type === 'freeRoad' && s.freeRoads <= 0) return fail(state, 'You have no free roads to place.');
    if (roadOwner(s, action.edge) != null) return fail(state, 'That path already has a road.');
    if (p.supply.roads <= 0) return fail(state, 'You have no roads left in your supply.');
    if (!roadConnects(s, pid, action.edge)) return fail(state, 'A road must connect to your own road or building. A rival settlement blocks the way.');
    if (!free) {
      if (!canAfford(s, pid, 'road')) return fail(state, 'A road costs 1 lumber and 1 brick.');
      pay(s, pid, COSTS.road);
    } else {
      if (s.freeRoads <= 0) return fail(state, 'You have no free roads to place.');
      s.freeRoads -= 1;
    }
    p.roads.push(action.edge);
    p.supply.roads -= 1;
    note(s, `${p.color} built a road`);
    checkWinAndAwards(s, pid);
    if (s.phase === 'roadBuilding') {
      if (s.freeRoads > 0 && !legalRoads(s, pid).length) s.freeRoads = 0;
      if (s.freeRoads <= 0) {
        if (s.rolled) enterMain(s);
        else { s.phase = 'preRoll'; s.actor = s.turn; }
      }
    }
    if (s.winner != null) s.phase = 'ended';
    return ok(s, events);
  }

  if (type === 'skipRoads') {
    if (s.phase !== 'roadBuilding') return fail(state, 'You are not placing free roads.');
    s.freeRoads = 0;
    if (s.rolled) enterMain(s);
    else { s.phase = 'preRoll'; s.actor = s.turn; }
    return ok(s, events);
  }

  if (type === 'buildSettlement') {
    if (s.phase !== 'main') return fail(state, 'You can build after the dice have been resolved.');
    if (!canAfford(s, pid, 'settlement')) return fail(state, 'A settlement costs lumber, brick, wool and grain.');
    if (p.supply.settlements <= 0) return fail(state, 'You have no settlements left in your supply.');
    if (!legalSettlements(s, pid).includes(action.vertex)) return fail(state, 'Settlements need a road connection and a gap of at least one vertex from any other building.');
    pay(s, pid, COSTS.settlement);
    p.settlements.push(action.vertex);
    p.supply.settlements -= 1;
    note(s, `${p.color} built a settlement`);
    checkWinAndAwards(s, pid);
    if (s.winner != null) s.phase = 'ended';
    return ok(s, events);
  }

  if (type === 'buildCity') {
    if (s.phase !== 'main') return fail(state, 'You can build after the dice have been resolved.');
    if (!canAfford(s, pid, 'city')) return fail(state, 'A city costs 2 grain and 3 ore.');
    if (p.supply.cities <= 0) return fail(state, 'You have no cities left in your supply.');
    if (!p.settlements.includes(action.vertex)) return fail(state, 'You can only upgrade one of your own settlements.');
    pay(s, pid, COSTS.city);
    p.settlements = p.settlements.filter((v) => v !== action.vertex);
    p.supply.settlements += 1;
    p.cities.push(action.vertex);
    p.supply.cities -= 1;
    note(s, `${p.color} raised a city`);
    checkWinAndAwards(s, pid);
    if (s.winner != null) s.phase = 'ended';
    return ok(s, events);
  }

  if (type === 'buyDev') {
    if (s.phase !== 'main') return fail(state, 'You can buy a development card after rolling.');
    if (!canAfford(s, pid, 'dev')) return fail(state, 'A development card costs wool, grain and ore.');
    if (!s.deck.length) return fail(state, 'The development deck is empty.');
    pay(s, pid, COSTS.dev);
    const card = s.deck.pop();
    p.devHand.push(card);
    p.newDev.push(p.devHand.length - 1);
    if (card === 'vp') {
      p.vpCards += 1;
      note(s, `${p.color} bought a development card`);
      maybeWin(s, pid);
      if (s.winner != null) s.phase = 'ended';
    } else {
      note(s, `${p.color} bought a development card`);
    }
    events.push({ type: 'buyDev', card: 'hidden' });
    return ok(s, events);
  }

  if (type === 'bankTrade') {
    if (s.phase !== 'main') return fail(state, 'Trading happens after the roll, during your turn.');
    const give = action.give;
    const get = action.get;
    const n = action.n || tradeRate(s, pid, give);
    if (!RESOURCES.includes(give) || !RESOURCES.includes(get) || give === get) return fail(state, 'Offer one resource for a different resource.');
    if (n !== tradeRate(s, pid, give)) return fail(state, `The bank wants ${tradeRate(s, pid, give)} ${give} for one ${get}.`);
    if (p.resources[give] < n) return fail(state, 'You do not have enough to trade with the bank.');
    if (s.bank[get] <= 0) return fail(state, 'The bank has none of that resource.');
    p.resources[give] -= n;
    s.bank[give] += n;
    s.bank[get] -= 1;
    p.resources[get] += 1;
    note(s, `${p.color} traded ${n} ${give} to the bank for ${get}`);
    return ok(s, events);
  }

  if (type === 'offerTrade') {
    if (s.phase !== 'main') return fail(state, 'Domestic trades happen on your turn after rolling.');
    if (pid !== s.turn) return fail(state, 'Only the active player may open a trade.');
    const give = action.give || {};
    const get = action.get || {};
    const giveN = resCount(give);
    const getN = resCount(get);
    if (giveN < 1 || getN < 1) return fail(state, 'Both sides of a trade must give something.');
    if (!hasRes(p.resources, give)) return fail(state, 'You do not hold the cards you offered.');
    const to = action.to;
    if (to == null || to === pid || to < 0 || to >= s.players.length) return fail(state, 'Pick another player to trade with.');
    s.pendingTrade = { from: pid, to, give: { ...emptyRes(), ...give }, get: { ...emptyRes(), ...get } };
    s.phase = 'tradeReply';
    s.actor = to;
    s.tradeOffersThisTurn += 1;
    note(s, `${p.color} offered a trade`);
    return ok(s, events);
  }

  if (type === 'acceptTrade') {
    if (s.phase !== 'tradeReply' || !s.pendingTrade) return fail(state, 'There is no open offer.');
    const tr = s.pendingTrade;
    if (pid !== tr.to) return fail(state, 'This offer is not for you.');
    const a = s.players[tr.from];
    const b = s.players[tr.to];
    if (!hasRes(a.resources, tr.give) || !hasRes(b.resources, tr.get)) return fail(state, 'Someone no longer holds the cards for this deal.');
    a.resources = subRes(a.resources, tr.give);
    a.resources = addRes(a.resources, tr.get);
    b.resources = subRes(b.resources, tr.get);
    b.resources = addRes(b.resources, tr.give);
    note(s, `Trade agreed`);
    s.pendingTrade = null;
    enterMain(s);
    return ok(s, events);
  }

  if (type === 'declineTrade') {
    if (s.phase !== 'tradeReply' || !s.pendingTrade) return fail(state, 'There is no open offer.');
    if (pid !== s.pendingTrade.to && pid !== s.pendingTrade.from) return fail(state, 'This offer is not yours to decline.');
    note(s, `Trade declined`);
    s.pendingTrade = null;
    enterMain(s);
    return ok(s, events);
  }

  if (type === 'counterTrade') {
    if (s.phase !== 'tradeReply' || !s.pendingTrade) return fail(state, 'There is no open offer to counter.');
    const tr = s.pendingTrade;
    if (pid !== tr.to) return fail(state, 'Only the invited player may counter.');
    const give = action.give || {};
    const get = action.get || {};
    if (resCount(give) < 1 || resCount(get) < 1) return fail(state, 'Both sides of a trade must give something.');
    if (!hasRes(s.players[pid].resources, give)) return fail(state, 'You do not hold the cards you offered.');
    s.pendingTrade = { from: pid, to: tr.from, give: { ...emptyRes(), ...give }, get: { ...emptyRes(), ...get } };
    s.actor = tr.from;
    s.tradeOffersThisTurn += 1;
    note(s, `A counter-offer is on the table`);
    return ok(s, events);
  }

  if (type === 'playKnight') {
    if (s.phase !== 'preRoll' && s.phase !== 'main') return fail(state, 'You cannot play a knight right now.');
    if (s.playedDevThisTurn) return fail(state, 'You may play only one development card per turn.');
    if (!playableDev(s, pid, 'knight')) return fail(state, 'You cannot play a knight bought this turn.');
    removeDev(s, pid, 'knight');
    s.playedDevThisTurn = true;
    updateLargestArmy(s);
    maybeWin(s, pid);
    s.phase = 'robber';
    s.actor = pid;
    s.robberMovedFrom = s.board.robber;
    note(s, `${p.color} played a knight`);
    if (s.winner != null) s.phase = 'ended';
    return ok(s, events);
  }

  if (type === 'playYearOfPlenty') {
    if (s.phase !== 'preRoll' && s.phase !== 'main') return fail(state, 'You cannot play that card right now.');
    if (s.playedDevThisTurn) return fail(state, 'You may play only one development card per turn.');
    if (!playableDev(s, pid, 'yearOfPlenty')) return fail(state, 'You cannot play a card bought this turn.');
    const picks = action.resources || [];
    if (picks.length !== 2 || picks.some((r) => !RESOURCES.includes(r))) return fail(state, 'Take two resources from the bank.');
    const need = emptyRes();
    for (const r of picks) need[r] += 1;
    for (const r of RESOURCES) if (need[r] > s.bank[r]) return fail(state, 'The bank does not have those resources.');
    removeDev(s, pid, 'yearOfPlenty');
    s.playedDevThisTurn = true;
    for (const r of picks) takeFromBank(s, pid, r, 1);
    note(s, `${p.color} played Year of Plenty`);
    return ok(s, events);
  }

  if (type === 'playMonopoly') {
    if (s.phase !== 'preRoll' && s.phase !== 'main') return fail(state, 'You cannot play that card right now.');
    if (s.playedDevThisTurn) return fail(state, 'You may play only one development card per turn.');
    if (!playableDev(s, pid, 'monopoly')) return fail(state, 'You cannot play a card bought this turn.');
    const res = action.resource;
    if (!RESOURCES.includes(res)) return fail(state, 'Name a resource to monopolise.');
    removeDev(s, pid, 'monopoly');
    s.playedDevThisTurn = true;
    let n = 0;
    for (const o of s.players) {
      if (o.id === pid) continue;
      n += o.resources[res];
      o.resources[res] = 0;
    }
    s.players[pid].resources[res] += n;
    note(s, `${p.color} played Monopoly`);
    events.push({ type: 'monopoly', resource: res, n });
    return ok(s, events);
  }

  if (type === 'playRoadBuilding') {
    if (s.phase !== 'preRoll' && s.phase !== 'main') return fail(state, 'You cannot play that card right now.');
    if (s.playedDevThisTurn) return fail(state, 'You may play only one development card per turn.');
    if (!playableDev(s, pid, 'roadBuilding')) return fail(state, 'You cannot play a card bought this turn.');
    removeDev(s, pid, 'roadBuilding');
    s.playedDevThisTurn = true;
    const left = Math.min(2, p.supply.roads);
    s.freeRoads = left;
    note(s, `${p.color} played Road Building`);
    if (!left || !legalRoads(s, pid).length) {
      s.freeRoads = 0;
      return ok(s, events);
    }
    s.phase = 'roadBuilding';
    s.actor = pid;
    return ok(s, events);
  }

  if (type === 'endTurn') {
    if (s.phase !== 'main') return fail(state, 'You can only end the turn after rolling and finishing robber play.');
    if (!s.rolled) return fail(state, 'Roll before you end your turn.');
    maybeWin(s, pid);
    endTurnAdvance(s);
    note(s, `Turn passed`);
    return ok(s, events);
  }

  return fail(state, 'That action is not allowed right now.');
}

function legalActions(state) {
  if (state.winner != null) return [];
  const pid = state.actor;
  const p = state.players[pid];
  const acts = [];
  if (state.phase === 'setupSettlement') {
    for (const v of legalSetupSettlements(state)) acts.push({ type: 'setupSettlement', vertex: v });
    return acts;
  }
  if (state.phase === 'setupRoad') {
    for (const e of legalSetupRoads(state, state.lastSetupVertex)) acts.push({ type: 'setupRoad', edge: e });
    return acts;
  }
  if (state.phase === 'preRoll') {
    acts.push({ type: 'roll' });
    if (!state.playedDevThisTurn) {
      if (playableDev(state, pid, 'knight')) acts.push({ type: 'playKnight' });
      if (playableDev(state, pid, 'yearOfPlenty')) {
        /* concrete picks added by UI/AI */
        acts.push({ type: 'playYearOfPlenty' });
      }
      if (playableDev(state, pid, 'monopoly')) acts.push({ type: 'playMonopoly' });
      if (playableDev(state, pid, 'roadBuilding')) acts.push({ type: 'playRoadBuilding' });
    }
    return acts;
  }
  if (state.phase === 'discard') {
    acts.push({ type: 'discard' });
    return acts;
  }
  if (state.phase === 'robber') {
    for (const h of legalRobberHexes(state, pid)) acts.push({ type: 'moveRobber', hex: h });
    return acts;
  }
  if (state.phase === 'steal') {
    for (const from of stealCandidates(state, state.board.robber, pid)) acts.push({ type: 'steal', from });
    return acts;
  }
  if (state.phase === 'roadBuilding') {
    for (const e of legalRoads(state, pid)) acts.push({ type: 'freeRoad', edge: e });
    if (!acts.length) acts.push({ type: 'skipRoads' });
    return acts;
  }
  if (state.phase === 'tradeReply') {
    acts.push({ type: 'acceptTrade' }, { type: 'declineTrade' }, { type: 'counterTrade' });
    return acts;
  }
  if (state.phase === 'main') {
    if (canAfford(state, pid, 'road')) for (const e of legalRoads(state, pid)) acts.push({ type: 'buildRoad', edge: e });
    if (canAfford(state, pid, 'settlement')) for (const v of legalSettlements(state, pid)) acts.push({ type: 'buildSettlement', vertex: v });
    if (canAfford(state, pid, 'city')) for (const v of legalCities(state, pid)) acts.push({ type: 'buildCity', vertex: v });
    if (canAfford(state, pid, 'dev') && state.deck.length) acts.push({ type: 'buyDev' });
    acts.push(...legalBankTrades(state, pid));
    if (!state.playedDevThisTurn) {
      if (playableDev(state, pid, 'knight')) acts.push({ type: 'playKnight' });
      if (playableDev(state, pid, 'yearOfPlenty')) acts.push({ type: 'playYearOfPlenty' });
      if (playableDev(state, pid, 'monopoly')) acts.push({ type: 'playMonopoly' });
      if (playableDev(state, pid, 'roadBuilding')) acts.push({ type: 'playRoadBuilding' });
    }
    for (let t = 0; t < state.players.length; t++) {
      if (t === pid) continue;
      acts.push({ type: 'offerTrade', to: t });
    }
    acts.push({ type: 'endTurn' });
    return acts;
  }
  return acts;
}

function publicView(state, viewer) {
  const s = clone(state);
  for (const p of s.players) {
    if (p.id === viewer) continue;
    p.resources = emptyRes();
    p.handSize = resCount(state.players[p.id].resources);
    p.devCount = p.devHand.length;
    p.devHand = p.devHand.map(() => 'hidden');
    p.newDev = [];
    p.vpCards = 0;
  }
  s.deck = s.deck.map(() => 'hidden');
  return s;
}

function conservation(state) {
  const res = emptyRes();
  for (const r of RESOURCES) {
    res[r] = state.bank[r];
    for (const p of state.players) res[r] += p.resources[r];
  }
  const pieces = state.players.map((p) => ({
    roads: p.roads.length + p.supply.roads,
    settlements: p.settlements.length + p.supply.settlements,
    cities: p.cities.length + p.supply.cities,
  }));
  const devs = state.deck.length + state.discardDev.length + state.players.reduce((n, p) => n + p.devHand.length + p.playedKnights.length, 0);
  return { res, pieces, devs };
}

const Rules = {
  COLORS, COLOR_HEX, RESOURCES, TERRAIN_RESOURCE, TERRAIN_COUNTS, TERRAIN_LIST, NUMBERS, PIPS,
  DEV_TYPES, COSTS, PIECES, BANK_EACH, DEFAULT_HOUSE, HEX_AXIAL, SIZE, SQRT3, BEGINNER_TERRAIN, PORT_TYPES,
  emptyRes, addRes, subRes, hasRes, resCount, clone, mulberry32, shuffle, hexPixel, hexCorners,
  axialDist, hexesAdjacent, collectGeometry, makeBoard, createGame, redsAdjacent,
  buildingAt, roadOwner, distanceOk, roadConnects, legalSetupSettlements, legalSetupRoads,
  legalRoads, legalSettlements, legalCities, visibleVP, totalVP, longestRoadLength,
  updateLongestRoad, updateLargestArmy, produce, playersToDiscard, stealCandidates,
  legalRobberHexes, playerPorts, tradeRate, setupPlayer, applyAction, legalActions,
  publicView, conservation, playableDev, canAfford, vertexNeighbors, adjacentPlayers, maybeWin,
};

if (typeof window !== 'undefined') window.Rules = Rules;
if (typeof module !== 'undefined') module.exports = Rules;
})();
