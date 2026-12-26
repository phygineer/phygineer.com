'use strict';
/* Computer merchant for Monopoly. */

(function () {
function rules() {
  if (typeof window !== 'undefined' && window.Rules) return window.Rules;
  if (typeof module !== 'undefined') {
    try { return require('./rules.js'); } catch (e) { return null; }
  }
  return null;
}

function cash(state, pid) {
  return state.players[pid].cash;
}

function groupNeed(Rules, state, pid, group) {
  const ids = Rules.GROUPS[group].spaces;
  let mine = 0;
  let other = 0;
  let open = 0;
  for (const id of ids) {
    const o = state.deed[id].owner;
    if (o === pid) mine += 1;
    else if (o == null) open += 1;
    else other += 1;
  }
  return { mine, other, open, total: ids.length };
}

function streetValue(Rules, state, pid, spaceId) {
  const sp = Rules.space(spaceId);
  let v = sp.price;
  if (sp.type === 'street') {
    const g = groupNeed(Rules, state, pid, sp.group);
    if (g.mine === g.total - 1 && state.deed[spaceId].owner == null) v += 180;
    if (g.mine === g.total - 1 && state.deed[spaceId].owner != null && state.deed[spaceId].owner !== pid) v += 140;
    if (g.other && g.open) v += 40;
  }
  if (sp.type === 'rail') v += 40 * Rules.ownedInGroup(state, pid, 'rail').length;
  if (sp.type === 'util') v += 20 * Rules.ownedInGroup(state, pid, 'util').length;
  if (state.deed[spaceId] && state.deed[spaceId].mortgaged) v *= 0.45;
  return v;
}

function reserve(state) {
  const n = state.players.filter((p) => !p.bankrupt).length;
  return n >= 6 ? 220 : n >= 4 ? 180 : 140;
}

function wantBuy(Rules, state, pid, spaceId) {
  const sp = Rules.space(spaceId);
  const p = state.players[pid];
  if (p.cash < sp.price) return false;
  const keep = reserve(state);
  if (p.cash - sp.price < keep * 0.35 && sp.price > 200) {
    const g = sp.group && groupNeed(Rules, state, pid, sp.group);
    if (!(g && g.mine === g.total - 1)) return false;
  }
  if (sp.type === 'street') {
    const g = groupNeed(Rules, state, pid, sp.group);
    if (g.other === g.total - 1) return true;
    if (g.mine >= 1) return true;
    if (p.cash > sp.price + keep) return true;
    return p.cash > 900;
  }
  if (sp.type === 'rail') return true;
  if (sp.type === 'util') return p.cash > 700;
  return false;
}

function bidLimit(Rules, state, pid, spaceId) {
  const sp = Rules.space(spaceId);
  let cap = Math.round(streetValue(Rules, state, pid, spaceId) * 0.85);
  cap = Math.min(cap, cash(state, pid) - 40);
  if (sp.type === 'street') {
    const g = groupNeed(Rules, state, pid, sp.group);
    if (g.mine === g.total - 1) cap = Math.min(cash(state, pid) - 20, sp.price * 1.8);
  }
  return Math.max(0, cap);
}

function pickBuild(Rules, state, pid, acts) {
  const builds = acts.filter((a) => a.type === 'build');
  if (!builds.length) return null;
  const keep = reserve(state);
  if (cash(state, pid) < keep + 50) return null;
  const ranked = builds.slice().sort((a, b) => {
    const ga = Rules.space(a.space).group;
    const gb = Rules.space(b.space).group;
    const ra = Rules.GROUPS[ga].house;
    const rb = Rules.GROUPS[gb].house;
    const rentA = Rules.space(a.space).rent[4] || 0;
    const rentB = Rules.space(b.space).rent[4] || 0;
    return rentB / (rb || 1) - rentA / (ra || 1);
  });
  for (const a of ranked) {
    if (cash(state, pid) - Rules.houseCost(a.space) >= keep * 0.7) return a;
  }
  return null;
}

function pickDebt(Rules, state, pid, acts) {
  const pay = acts.find((a) => a.type === 'payDebt');
  if (pay) return pay;
  const sells = acts.filter((a) => a.type === 'sell');
  if (sells.length) {
    sells.sort((a, b) => Rules.space(a.space).price - Rules.space(b.space).price);
    return sells[0];
  }
  const morts = acts.filter((a) => a.type === 'mortgage');
  if (morts.length) {
    morts.sort((a, b) => {
      const va = streetValue(Rules, state, pid, a.space);
      const vb = streetValue(Rules, state, pid, b.space);
      return va - vb;
    });
    return morts[0];
  }
  return acts.find((a) => a.type === 'bankrupt') || acts[0];
}

function evaluateTrade(Rules, state, offer) {
  const give = offer.give || { cash: 0, properties: [], cards: 0 };
  const want = offer.want || { cash: 0, properties: [], cards: 0 };
  const me = offer.to;
  let score = (want.cash || 0) - (give.cash || 0);
  score += (want.cards || 0) * 40 - (give.cards || 0) * 40;
  for (const id of want.properties || []) score += streetValue(Rules, state, me, id);
  for (const id of give.properties || []) score -= streetValue(Rules, state, me, id) * 1.05;
  for (const id of want.properties || []) {
    const sp = Rules.space(id);
    if (sp.group && groupNeed(Rules, state, me, sp.group).mine === Rules.GROUPS[sp.group].spaces.length - 1) score += 160;
  }
  for (const id of give.properties || []) {
    const sp = Rules.space(id);
    if (sp.group && groupNeed(Rules, state, offer.from, sp.group).mine === Rules.GROUPS[sp.group].spaces.length - 1) score -= 200;
  }
  return score;
}

function maybeTrade(Rules, state, pid) {
  const mem = state.tradeMemory || {};
  const others = state.players.filter((p) => !p.bankrupt && p.id !== pid);
  const mine = Rules.propertiesOf(state, pid);
  for (const o of others) {
    const key = pid + '-' + o.id;
    if (mem[key] != null && state.turnIndex - mem[key] < 8) continue;
    const theirs = Rules.propertiesOf(state, o.id);
    for (const group of Object.keys(Rules.GROUPS)) {
      if (group === 'rail' || group === 'util') continue;
      const g = groupNeed(Rules, state, pid, group);
      if (g.mine !== g.total - 1 || g.other !== 1) continue;
      const need = Rules.GROUPS[group].spaces.find((id) => state.deed[id].owner === o.id);
      if (need == null) continue;
      if (Rules.validateTrade(state, { from: pid, to: o.id, give: { cash: 0, properties: [], cards: 0 }, want: { cash: 0, properties: [need], cards: 0 } })) continue;
      const bait = mine.filter((id) => {
        const sp = Rules.space(id);
        if (sp.group === group) return false;
        const gn = groupNeed(Rules, state, pid, sp.group);
        if (sp.type === 'street' && gn.mine === gn.total) return false;
        return Rules.space(id).price <= Rules.space(need).price + 80;
      });
      bait.sort((a, b) => Rules.space(a).price - Rules.space(b).price);
      const giveProps = bait.slice(0, 1);
      let cashOffer = Math.max(0, Rules.space(need).price - (giveProps[0] ? Rules.space(giveProps[0]).price : 0));
      cashOffer = Math.min(cashOffer, Math.max(0, cash(state, pid) - reserve(state)));
      const offer = {
        from: pid,
        to: o.id,
        give: { cash: cashOffer, properties: giveProps, cards: 0 },
        want: { cash: 0, properties: [need], cards: 0 },
      };
      if (Rules.validateTrade(state, offer)) continue;
      return { type: 'proposeTrade', offer };
    }
  }
  return null;
}

function choose(state, rng, actions) {
  const Rules = rules();
  const acts = actions || Rules.legalActions(state);
  if (!acts.length) return null;
  rng = rng || Math.random;
  const pid = state.phase === 'debt' && state.pending ? state.pending.player
    : state.phase === 'auction' && state.pending ? state.pending.toAct
    : state.phase === 'trade' && state.pending ? state.pending.offer.to
    : state.current;

  if (state.phase === 'debt') return pickDebt(Rules, state, pid, acts);

  if (state.phase === 'buy') {
    const spaceId = state.pending.space;
    if (wantBuy(Rules, state, pid, spaceId) && acts.some((a) => a.type === 'buy')) return { type: 'buy' };
    return { type: 'decline' };
  }

  if (state.phase === 'auction') {
    const limit = bidLimit(Rules, state, pid, state.pending.space);
    const bids = acts.filter((a) => a.type === 'auctionBid' && a.amount <= limit);
    if (state.pending.highBidder === pid) return { type: 'auctionPass' };
    if (bids.length) {
      bids.sort((a, b) => a.amount - b.amount);
      const step = bids[Math.min(bids.length - 1, 1)] || bids[0];
      return step;
    }
    return { type: 'auctionPass' };
  }

  if (state.phase === 'trade') {
    const score = evaluateTrade(Rules, state, state.pending.offer);
    if (score >= 25) return { type: 'acceptTrade' };
    return { type: 'declineTrade' };
  }

  if (state.phase === 'start') {
    const p = state.players[pid];
    if (p.jail) {
      if (p.cards > 0 && acts.some((a) => a.type === 'useJailCard')) {
        const owned = Rules.propertiesOf(state, pid).length;
        if (owned >= 3 || p.jailRolls >= 1) return { type: 'useJailCard' };
      }
      if (p.cash > 400 && p.jailRolls >= 1 && acts.some((a) => a.type === 'payJail')) return { type: 'payJail' };
      if (p.cash > 800 && acts.some((a) => a.type === 'payJail') && rng() < 0.35) return { type: 'payJail' };
      return { type: 'roll' };
    }
    const b = pickBuild(Rules, state, pid, acts);
    if (b) return b;
    const un = acts.filter((a) => a.type === 'unmortgage');
    if (un.length && cash(state, pid) > reserve(state) + 120) {
      un.sort((a, b) => streetValue(Rules, state, pid, b.space) - streetValue(Rules, state, pid, a.space));
      return un[0];
    }
    if (rng() < 0.18) {
      const tr = maybeTrade(Rules, state, pid);
      if (tr) return tr;
    }
    return { type: 'roll' };
  }

  if (state.phase === 'post') {
    const b = pickBuild(Rules, state, pid, acts);
    if (b) return b;
    if (rng() < 0.12) {
      const tr = maybeTrade(Rules, state, pid);
      if (tr) return tr;
    }
    return { type: 'endTurn' };
  }

  return acts[0];
}

const AI = { choose, evaluateTrade, wantBuy, bidLimit };

if (typeof window !== 'undefined') window.AI = AI;
if (typeof module !== 'undefined') module.exports = AI;
})();
