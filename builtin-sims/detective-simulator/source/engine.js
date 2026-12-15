// Detective Simulator engine: case generator, state machine, solver, path map and scoring.
// Pure functions with no page code, so Node can generate and check cases headlessly.
// build.mjs inlines this file into ../index.html (the `export` keywords are stripped there).

export const CASE_FORMAT = 'phygineer-detective-case@1';
export const RUN_FORMAT = 'phygineer-detective-run@1';
export const CHAINS = ['physical', 'records', 'testimony'];
export const CHAIN_LABEL = { physical: 'Physical traces', records: 'Records', testimony: 'Witnesses' };

export const LEVELS = {
  1: { name: 'Rookie', suspects: 3, liars: 0, keyholders: 0, shift: 240, chains: 2, events: [] },
  2: { name: 'Detective', suspects: 4, liars: 1, keyholders: 0, shift: 180, chains: 3, events: ['late_witness', 'phone_confirm'] },
  3: { name: 'Inspector', suspects: 5, liars: 2, keyholders: 1, shift: 180, chains: 3, events: ['herring', 'cleanup', 'leave'] },
  4: { name: 'Sherlock', suspects: 6, liars: 2, keyholders: 2, shift: 150, chains: 3, events: ['herring', 'planted', 'confession', 'cleanup', 'lost'] },
};

export const COSTS = { search: 10, examine: 5, records: 10, interrogate: 5, confront: 10 };
export const QUESTIONS = ['where', 'seen', 'unusual', 'relation', 'about'];
export const MOTIVES = {
  money: 'owed the victim a large sum and was being pressed to repay it',
  inheritance: 'stands to inherit a great deal under the victim\'s will',
  revenge: 'blames the victim for ruining their career',
  jealousy: 'was bitterly jealous of the victim\'s new engagement',
  blackmail: 'was being blackmailed by the victim',
  ambition: 'wants the victim\'s position and was passed over for it',
};
const SECRETS = [
  { they: 'were meeting someone in secret and did not want it known', i: 'was meeting someone in secret, and I did not want it known' },
  { they: 'were hiding a gambling debt and slipped out to phone the bookmaker', i: 'slipped out to phone my bookmaker about a debt nobody knows about' },
  { they: 'were smoking against the doctor\'s strict orders', i: 'was outside smoking, against my doctor\'s strict orders' },
  { they: 'are secretly engaged and were writing a letter to their fiancé', i: 'was writing to my fiancé; nobody knows we are engaged' },
];

// ---------- small helpers ----------
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, a) => a[Math.floor(r() * a.length)];
function shuffle(r, a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
}
const clone = (x) => JSON.parse(JSON.stringify(x));
const uniq = (a) => [...new Set(a)];

export function slotLabel(c, s) {
  const [h, m] = c.slots.start.split(':').map(Number);
  const t = h * 60 + m + s * c.slots.step;
  return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
/** Slot index from "21:15", a number, or "slot 3". */
export function parseSlot(c, v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && Number.isInteger(v)) return v >= 0 && v < c.slots.count ? v : null;
  const str = String(v).trim();
  if (/^\d+$/.test(str)) return parseSlot(c, Number(str));
  const m = /^(\d{1,2})[:.h](\d{2})/.exec(str);
  if (!m) return null;
  const [h0, m0] = c.slots.start.split(':').map(Number);
  let d = Number(m[1]) * 60 + Number(m[2]) - (h0 * 60 + m0);
  if (d < 0) d += 24 * 60;
  const s = Math.floor(d / c.slots.step);
  return s >= 0 && s < c.slots.count ? s : null;
}

// ---------- content for the generator ----------
const FIRST = ['Ada', 'Bram', 'Celia', 'Dorian', 'Edith', 'Felix', 'Greta', 'Hugo', 'Iris', 'Jasper', 'Kit', 'Lena', 'Milo', 'Nell', 'Otto', 'Pia', 'Quentin', 'Rosa', 'Silas', 'Tess', 'Umar', 'Vera', 'Wren', 'Yusuf'];
const LAST = ['Ashby', 'Brandt', 'Corwin', 'Dellow', 'Everly', 'Fenn', 'Garrick', 'Holm', 'Ivers', 'Jessop', 'Kade', 'Lisle', 'Marlow', 'Nyquist', 'Orme', 'Pryce', 'Quill', 'Rook', 'Sallow', 'Thorne', 'Vane', 'Wexley'];
const TRAITS = ['nervous', 'charming', 'blunt', 'sly', 'proud', 'gentle', 'impatient', 'secretive', 'cheerful', 'cold', 'curious', 'stubborn'];

const SETTINGS = [
  {
    id: 'house', name: 'Harrowgate House', blurb: 'A country house, a birthday dinner and a storm that cut the road to the village.',
    rooms: [['study', 'Study', 'desk'], ['library', 'Library', 'book'], ['drawing', 'Drawing room', 'sofa'], ['kitchen', 'Kitchen', 'pot'], ['garden', 'Garden', 'tree'], ['hall', 'Hall', 'door'], ['cloak', 'Cloakroom', 'coat'], ['conserv', 'Conservatory', 'leaf']],
    roles: { crime: 'study', party: 'drawing', service: 'kitchen', outside: 'garden', belongings: 'cloak' },
    staff: [['Butler', 'drawing'], ['Gardener', 'garden']],
    victim: ['Lord', 'the host'],
    roles4people: ['niece', 'business partner', 'family doctor', 'old friend', 'secretary', 'neighbour', 'nephew', 'lawyer'],
    crimes: ['poisoning', 'theft'],
  },
  {
    id: 'museum', name: 'The Calloway Museum', blurb: 'A late opening for patrons, a new gallery and a vault that should have been locked.',
    rooms: [['vault', 'Curator\'s vault', 'safe'], ['archive', 'Archive', 'book'], ['gallery', 'Main gallery', 'frame'], ['cafe', 'Café', 'pot'], ['courtyard', 'Courtyard', 'tree'], ['lobby', 'Lobby', 'door'], ['lockers', 'Staff lockers', 'coat'], ['workshop', 'Restoration workshop', 'tool']],
    roles: { crime: 'vault', party: 'gallery', service: 'cafe', outside: 'courtyard', belongings: 'lockers' },
    staff: [['Night guard', 'gallery'], ['Caterer', 'courtyard']],
    victim: ['Director', 'the director'],
    roles4people: ['deputy curator', 'patron', 'restorer', 'art dealer', 'board member', 'journalist', 'conservator', 'insurer'],
    crimes: ['theft', 'sabotage'],
  },
  {
    id: 'theatre', name: 'The Old Lyric Theatre', blurb: 'Opening night, a full house and a star who very nearly didn\'t make it to the final act.',
    rooms: [['flies', 'Fly gallery', 'rope'], ['wings', 'Stage wings', 'mask'], ['foyer', 'Foyer bar', 'sofa'], ['canteen', 'Canteen', 'pot'], ['yard', 'Stage-door yard', 'tree'], ['corridor', 'Back corridor', 'door'], ['dressing', 'Dressing rooms', 'coat'], ['props', 'Props store', 'tool']],
    roles: { crime: 'flies', party: 'foyer', service: 'canteen', outside: 'yard', belongings: 'dressing' },
    staff: [['Stage manager', 'foyer'], ['Doorkeeper', 'yard']],
    victim: ['Star', 'the leading actor'],
    roles4people: ['understudy', 'producer', 'set designer', 'critic', 'costume maker', 'rival actor', 'agent', 'composer'],
    crimes: ['sabotage', 'theft'],
  },
];

const CRIMES = {
  poisoning: {
    noun: 'poisoning', target: 'the brandy decanter', discovered: 'was taken gravely ill after a glass of brandy and is in hospital',
    used: 'poisoned the brandy with', items: [['arsenic', 'tin of rat poison', 'service'], ['foxglove', 'jar of dried foxglove', 'outside'], ['draught', 'bottle of sleeping draught', 'other']],
  },
  theft: {
    noun: 'theft', target: 'the Saffron Star brooch', discovered: 'found the safe open and the Saffron Star brooch gone',
    used: 'forced the safe with', items: [['crowbar', 'short crowbar', 'other'], ['drill', 'hand drill', 'service'], ['cutter', 'glass cutter', 'outside']],
  },
  sabotage: {
    noun: 'sabotage', target: 'the counterweight rope', discovered: 'nearly fell when the counterweight rope gave way, and only just escaped injury',
    used: 'cut through the rope with', items: [['saw', 'fine-toothed saw', 'other'], ['shears', 'pair of shears', 'outside'], ['knife', 'kitchen knife', 'service']],
  },
};

// ---------- generator ----------
/**
 * Build a case from a seed. Every level's version lives in one case: level L plays the first
 * LEVELS[L].suspects people of `order`, and the culprit is always among the first three.
 */
export function generateCase(seed, opts = {}) {
  seed = Number(seed) >>> 0;
  for (let variant = 0; variant < 50; variant++) {
    const c = buildCase(seed, variant, opts);
    const report = checkCase(c);
    if (report.ok) return c;
  }
  throw new Error(`seed ${seed} gave no valid case`);
}

function buildCase(seed, variant, opts) {
  const r = rng(hashString(`case:${seed}:${variant}`));
  const st = opts.setting ? SETTINGS.find((s) => s.id === opts.setting) || pick(r, SETTINGS) : pick(r, SETTINGS);
  const crimeKind = pick(r, st.crimes);
  const crime = CRIMES[crimeKind];
  const roles = st.roles;
  const rooms = st.rooms.map(([id, name, icon]) => ({ id, name, icon }));
  const others = rooms.map((x) => x.id).filter((id) => !Object.values(roles).includes(id));
  const slots = { start: '20:00', step: 15, count: 8, window: [3, 4, 5, 6] };
  const S = slots.count;

  // People.
  const firsts = shuffle(r, FIRST);
  const lasts = shuffle(r, LAST);
  const look = () => ({ skin: Math.floor(r() * 6), hair: Math.floor(r() * 6), hairColor: Math.floor(r() * 6), coat: Math.floor(r() * 8), extra: Math.floor(r() * 5), face: Math.floor(r() * 3) });
  const motiveKinds = shuffle(r, Object.keys(MOTIVES));
  const prole = shuffle(r, st.roles4people);
  const people = [];
  for (let i = 0; i < 6; i++) {
    people.push({ id: `p${i + 1}`, name: `${firsts[i]} ${lasts[i]}`, role: prole[i], trait: pick(r, TRAITS), look: look(), motive: { kind: motiveKinds[i], text: MOTIVES[motiveKinds[i]] } });
  }
  const staff = st.staff.map(([role, room], i) => ({ id: `w${i + 1}`, name: `${firsts[6 + i]} ${lasts[6 + i]}`, role, trait: pick(r, TRAITS), look: look(), staff: true, post: roles[room] || room }));
  const victim = { name: `${firsts[8]} ${lasts[8]}`, title: st.victim[0], role: st.victim[1], look: look() };
  const order = people.map((p) => p.id);
  const culprit = order[Math.floor(r() * 3)];
  const innocentsInOrder = order.filter((id) => id !== culprit);
  // Liars: first innocent within the first 4 (from level 2), second within the first 5 (from level 3).
  const first4 = order.slice(0, 4).filter((id) => id !== culprit);
  const liarA = first4[0];
  const first5 = order.slice(0, 5).filter((id) => id !== culprit && id !== liarA);
  const liarB = first5[first5.length - 1];
  const keyA = order.slice(0, 5).filter((id) => id !== culprit && id !== liarA && id !== liarB)[0];
  const keyB = innocentsInOrder.filter((id) => id !== liarA && id !== liarB && id !== keyA).pop();

  // Truth.
  const s0 = pick(r, slots.window);
  const items = crime.items.map(([id, name, home]) => ({ id, name, home: home === 'other' ? pick(r, others) : roles[home] }));
  const item = pick(r, items);
  const hideRoom = pick(r, others.filter((x) => x !== item.home).concat([roles.outside]));
  const truth = {
    culprit, slot: s0, item: item.id, room: roles.crime, motive: people.find((p) => p.id === culprit).motive.kind, hideRoom,
    steps: [
      { who: culprit, where: item.home, when: s0 - 1, did: 'took', what: item.id },
      { who: culprit, where: roles.crime, when: s0, did: 'used', what: item.id },
      { who: culprit, where: hideRoom, when: s0 + 1, did: 'hid', what: item.id },
    ],
  };

  // Where everyone really was, slot by slot.
  const wander = [roles.party, roles.party, roles.party, roles.service, roles.outside, ...others];
  const timeline = {};
  for (const w of staff) {
    timeline[w.id] = Array.from({ length: S }, (_, t) => (w.id === 'w2' ? (t === s0 ? roles.outside : pick(r, [roles.service, roles.outside])) : roles.party));
  }
  const liarsAll = [liarA, liarB];
  for (const p of people) {
    const tl = [];
    for (let t = 0; t < S; t++) {
      let room = r() < 0.6 ? roles.party : pick(r, wander);
      if (slots.window.includes(t) && room === roles.crime) room = roles.party;
      tl.push(room);
    }
    if (p.id === culprit) {
      tl[s0 - 1] = item.home;
      tl[s0] = roles.crime;
      tl[s0 + 1] = hideRoom;
    } else {
      tl[s0] = liarsAll.includes(p.id) ? roles.outside : r() < 0.65 ? roles.party : roles.outside;
      if (tl[s0 - 1] === roles.crime) tl[s0 - 1] = roles.party;
      if (tl[s0 + 1] === roles.crime) tl[s0 + 1] = roles.party;
    }
    timeline[p.id] = tl;
  }
  // No innocent in the crime room before the window either, except a red herring visit (slot 1).
  const herringWho = pick(r, innocentsInOrder.slice(0, 3));
  for (const p of people) {
    if (p.id === culprit) continue;
    for (let t = 0; t < S; t++) if (timeline[p.id][t] === roles.crime) timeline[p.id][t] = roles.party;
  }
  timeline[herringWho][1] = roles.crime;

  // Lies: the culprit always; innocent liars from level 2 (liarA) and level 3 (liarB).
  const lies = [
    { who: culprit, slot: s0, claimed: roles.party, levels: [1, 2, 3, 4] },
    { who: liarA, slot: s0, claimed: roles.party, levels: [2, 3, 4], secret: null },
    { who: liarB, slot: s0, claimed: roles.party, levels: [3, 4], secret: null },
  ];
  const secretsPicked = shuffle(r, SECRETS);
  lies[1].secret = secretsPicked[0];
  lies[2].secret = secretsPicked[1];

  const roomName = (id) => rooms.find((x) => x.id === id).name;
  const nameOf = (id) => [...people, ...staff].find((p) => p.id === id).name;
  const at = (p, s, room) => ({ t: 'at', p, s, room });
  const clues = [];
  let n = 0;
  const add = (cl) => {
    cl.id = `C${String(++n).padStart(2, '0')}`;
    clues.push(cl);
    return cl;
  };
  const L = (s) => slotLabel({ slots }, s);
  const itemName = (id) => items.find((x) => x.id === id).name;

  // Physical chain.
  add({ kind: 'physical', room: roles.crime, chain: 'physical', name: 'Stopped clock', text: `A carriage clock knocked to the floor of the ${roomName(roles.crime)}. Its hands stopped at ${L(s0)}.`, facts: [{ t: 'slot', s: s0 }], role: 'slot' });
  add({ kind: 'physical', room: hideRoom, chain: 'physical', name: `Hidden ${itemName(item.id)}`, text: `A ${itemName(item.id)} pushed out of sight in the ${roomName(hideRoom)}.`, facts: [{ t: 'hid', i: item.id, room: hideRoom }], detail: { text: `Looked at closely, it has fresh traces that match what happened to ${crime.target}. This is what was used.`, facts: [{ t: 'item', i: item.id }] }, role: 'item' });
  for (const p of people) {
    const holder = p.id === culprit;
    // Key ring: level-specific for the key holders.
    const keyLevels = { [keyA]: [1, 2], [keyB]: [1, 2, 3] }[p.id] || [1, 2, 3, 4];
    add({ kind: 'physical', room: roles.belongings, chain: holder ? null : 'physical', about: [p.id], levels: holder ? [1, 2, 3, 4] : keyLevels, name: `${p.name.split(' ')[0]}'s key ring`, text: holder ? `${p.name}'s key ring, left with their coat. It holds a key to the ${roomName(roles.crime)}.` : `${p.name}'s key ring, left with their coat. No key to the ${roomName(roles.crime)} on it.`, facts: holder ? [] : [{ t: 'nomeans', p: p.id }] });
    if (p.id === keyA || p.id === keyB) {
      const lv = p.id === keyA ? [3, 4] : [4];
      add({ kind: 'physical', room: roles.belongings, chain: null, about: [p.id], levels: lv, name: `${p.name.split(' ')[0]}'s key ring`, text: `${p.name}'s key ring, left with their coat. It holds a key to the ${roomName(roles.crime)}.`, facts: [] });
      const where = pick(r, others.filter((x) => x !== hideRoom));
      add({ kind: 'physical', room: where, chain: 'physical', about: [p.id], levels: lv, name: 'Doctor\'s note', text: `A doctor's note dated today: ${p.name} sprained both wrists in a fall this morning, with both hands strapped.`, facts: [], detail: { text: `The strapping is real and still fresh. ${p.name} couldn't have handled anything heavy or fiddly tonight.`, facts: [{ t: 'nomeans', p: p.id }] }, means: true });
    }
  }
  // Records chain.
  add({ kind: 'record', record: { kind: 'phone', slot: s0 }, chain: 'records', name: `Phone log ${L(s0)}`, text: `${victim.name}'s telephone line: a call that started at ${L(s0)} cut off after less than a minute.`, facts: [{ t: 'slot', s: s0 }], role: 'slot' });
  add({ kind: 'record', record: { kind: 'register', slot: s0 - 1 }, chain: 'records', name: `Sign-out register ${L(s0 - 1)}`, text: `The ${roomName(item.home)} sign-out register: the ${itemName(item.id)} taken out at ${L(s0 - 1)}. The name is smudged. Nothing else was signed out tonight.`, facts: [{ t: 'item', i: item.id }], role: 'item' });
  for (const t of [1, 6]) {
    if (t === s0 - 1) continue;
    const filler = pick(r, items.filter((x) => x.id !== item.id));
    add({ kind: 'record', record: { kind: 'register', slot: t }, chain: 'records', name: `Sign-out register ${L(t)}`, text: `Stock check at ${L(t)}: the ${filler.name} is in its place in the ${roomName(filler.home)}.`, facts: [] });
  }
  // CCTV stills: party room and outside, every slot (a couple of gaps outside the crime slot).
  const gaps = shuffle(r, [0, 1, 2, 7].filter((t) => t !== s0)).slice(0, 2);
  for (const cam of [roles.party, roles.outside]) {
    for (let t = 0; t < S; t++) {
      if (gaps.includes(t) && cam === roles.party) continue;
      const seen = [...people, ...staff].filter((p) => timeline[p.id][t] === cam).map((p) => p.id);
      add({ kind: 'record', record: { kind: 'cctv', slot: t }, chain: 'records', about: seen, name: `CCTV ${roomName(cam)} ${L(t)}`, text: seen.length ? `A still from the ${roomName(cam)} camera at ${L(t)}. In view: ${seen.map(nameOf).join(', ')}.` : `A still from the ${roomName(cam)} camera at ${L(t)}. Nobody in view.`, facts: seen.map((id) => at(id, t, cam)), camera: cam });
    }
  }
  // Door log: readers on the crime room, the outside door and the service door.
  const readers = [roles.crime, roles.outside, roles.service];
  for (const p of [...people, ...staff]) {
    for (let t = 1; t < S; t++) {
      const a = timeline[p.id][t - 1];
      const b = timeline[p.id][t];
      if (a === b) continue;
      if (readers.includes(b)) add({ kind: 'record', record: { kind: 'door', slot: t }, chain: b === roles.crime ? null : 'records', about: [p.id], name: `Door log ${L(t)}`, text: `${roomName(b)} door: ${nameOf(p.id)}'s pass used to go in at ${L(t)}.`, facts: [at(p.id, t, b)] });
    }
  }
  // Testimony chain: the two staff witnesses.
  for (const w of staff) {
    for (let t = 0; t < S; t++) {
      const room = timeline[w.id][t];
      const seen = people.filter((p) => timeline[p.id][t] === room).map((p) => p.id);
      add({ kind: 'testimony', from: w.id, q: 'seen', slot: t, chain: 'testimony', about: seen, name: `${w.name.split(' ')[0]} at ${L(t)}`, text: seen.length ? `${w.name} (${w.role}): "At ${L(t)} I was in the ${roomName(room)}. ${seen.map(nameOf).join(', ')} ${seen.length > 1 ? 'were' : 'was'} there with me."` : `${w.name} (${w.role}): "At ${L(t)} I was in the ${roomName(room)}, on my own."`, facts: seen.map((id) => at(id, t, room)) });
    }
  }
  add({ kind: 'testimony', from: 'w1', q: 'unusual', chain: 'testimony', name: 'A sound upstairs', text: `${staff[0].name} (${staff[0].role}): "Just after ${L(s0)} I heard a thud from the direction of the ${roomName(roles.crime)}. I checked the clock: it was ${L(s0)}."`, facts: [{ t: 'slot', s: s0 }], role: 'slot' });
  add({ kind: 'testimony', from: 'w2', q: 'unusual', chain: 'testimony', name: 'Something missing', text: `${staff[1].name} (${staff[1].role}): "When I passed the ${roomName(item.home)} around ${L(s0)} the ${itemName(item.id)} was gone from its place. Everything else was where it belongs."`, facts: [{ t: 'item', i: item.id }], role: 'item' });
  // Motive cards.
  for (const p of people) add({ kind: 'motive', from: p.id, q: 'relation', chain: null, about: [p.id], name: `${p.name.split(' ')[0]}'s motive`, text: `${p.name}, the ${p.role}, ${p.motive.text}.`, facts: [{ t: 'motive', p: p.id, kind: p.motive.kind }] });
  // Secrets of the innocent liars.
  for (const lie of lies.filter((x) => x.secret)) {
    const p = people.find((x) => x.id === lie.who);
    add({ kind: 'physical', room: roles.outside, chain: null, about: [p.id], levels: lie.levels, name: 'A torn note', text: `A torn note in ${p.name}'s handwriting, dropped near the ${roomName(roles.outside)} at about ${L(s0)}.`, facts: [], detail: { text: `It explains why ${p.name} lied: they ${lie.secret.they}. It has nothing to do with the ${crime.noun}.`, facts: [{ t: 'secret', p: p.id }] }, secretOf: p.id });
  }
  // Red herring (appears from level 3 by event) and the planted clue (level 4).
  const herringRoom = roles.crime;
  const herring = add({ kind: 'physical', room: herringRoom, chain: null, herring: true, about: [herringWho], levels: [3, 4], hiddenUntilEvent: true, name: 'A dropped cufflink', text: `A silver cufflink engraved with ${nameOf(herringWho)}'s initials, under the ${roomName(herringRoom)} desk.`, facts: [at(herringWho, 1, roles.crime)], detail: { text: `Dust has settled on it, and ${nameOf(herringWho)} was seen in here at ${L(1)}, long before anything happened.`, facts: [] } });
  const framed = innocentsInOrder.filter((id) => order.indexOf(id) < 6 && id !== herringWho)[0];
  const planted = add({ kind: 'physical', room: 'hall', chain: null, planted: true, about: [framed], levels: [4], hiddenUntilEvent: true, name: 'An anonymous letter', text: `An unsigned letter: "I saw ${nameOf(framed)} come out of the ${roomName(roles.crime)} at ${L(s0)}."`, facts: [{ t: 'frame', p: framed }], detail: { text: 'The ink is still tacky. Someone wrote this tonight, well after the event, to point the finger.', facts: [] } });
  planted.room = roles.party;
  // Extra cards that events bring in (level 2).
  const confirmWho = innocentsInOrder.find((id) => order.indexOf(id) < 4 && id !== liarA) || innocentsInOrder[0];
  const phoneConfirm = add({ kind: 'record', record: { kind: 'phone', slot: s0 }, chain: 'records', about: [confirmWho], levels: [2], hiddenUntilEvent: true, name: `Call confirmed ${L(s0)}`, text: `The exchange rings back: ${nameOf(confirmWho)} was on the ${roomName(timeline[confirmWho][s0])} extension from ${L(s0)} for ten minutes.`, facts: [at(confirmWho, s0, timeline[confirmWho][s0])] });
  const lateWho = innocentsInOrder.find((id) => order.indexOf(id) < 4 && timeline[id][s0] === roles.party) || innocentsInOrder[0];
  const lateWitness = { id: 'w3', name: `${firsts[9]} ${lasts[9]}`, role: 'Taxi driver', trait: 'cheerful', look: look(), staff: true, late: true };
  const lateClue = add({ kind: 'testimony', from: 'w3', q: 'seen', slot: s0, chain: 'testimony', about: [lateWho], levels: [2], hiddenUntilEvent: true, name: `${lateWitness.name.split(' ')[0]} at ${L(s0)}`, text: `${lateWitness.name} (taxi driver): "I came to the door at ${L(s0)} to ask for a fare. ${nameOf(lateWho)} answered it, in the ${roomName(timeline[lateWho][s0])}."`, facts: [at(lateWho, s0, timeline[lateWho][s0])] });

  // Level versions: who plays, who lies, and the event deck.
  const levels = {};
  for (const lv of [1, 2, 3, 4]) {
    const cfg = LEVELS[lv];
    const playing = order.slice(0, cfg.suspects);
    const events = [];
    const clock = cfg.shift;
    const leaveWho = playing.filter((id) => id !== culprit && id !== herringWho && !lies.some((l) => l.who === id && l.levels.includes(lv))).pop();
    const lostClue = clues.find((c) => c.means && c.levels.includes(lv));
    const confessor = playing.filter((id) => id !== culprit && id !== framed && id !== leaveWho)[0];
    for (const kind of cfg.events) {
      if (kind === 'late_witness') events.push({ id: `E${events.length + 1}`, kind, at: 60, adds: 'w3', reveals: [lateClue.id], text: `A taxi driver arrives at the door asking for a fare, and has something to say about ${L(s0)}.` });
      if (kind === 'phone_confirm') events.push({ id: `E${events.length + 1}`, kind, at: 100, reveals: [phoneConfirm.id], text: 'The telephone exchange rings back with a call record.' });
      if (kind === 'herring') events.push({ id: `E${events.length + 1}`, kind, at: 40, deals: [herring.id], text: `Someone mentions seeing something glint under the ${roomName(herringRoom)} desk.` });
      if (kind === 'cleanup') events.push({ id: `E${events.length + 1}`, kind, at: Math.round(clock * 0.4), unlessFound: 'C01', loses: ['C01'], text: `The housekeeper tidies the ${roomName(roles.crime)}.` });
      if (kind === 'leave' && leaveWho) events.push({ id: `E${events.length + 1}`, kind, at: Math.round(clock * 0.5), unlessQuestioned: leaveWho, leaves: leaveWho, text: `${nameOf(leaveWho)} insists on leaving and goes.` });
      if (kind === 'planted') events.push({ id: `E${events.length + 1}`, kind, at: Math.round(clock * 0.35), deals: [planted.id], reveals: [planted.id], text: `An anonymous letter is found on a tray in the ${roomName(roles.party)}.` });
      if (kind === 'confession') events.push({ id: `E${events.length + 1}`, kind, at: Math.round(clock * 0.55), confesses: confessor, text: `${nameOf(confessor)} suddenly says they did it.` });
      if (kind === 'lost' && lostClue) events.push({ id: `E${events.length + 1}`, kind, at: Math.round(clock * 0.7), unlessFound: lostClue.id, loses: [lostClue.id], text: 'A cleaner empties the waste-paper baskets.' });
    }
    levels[lv] = { name: cfg.name, people: playing, shift: cfg.shift, chains: cfg.chains, events };
  }

  const codeWord = st.name.split(' ').find((w) => w.length > 3 && w !== 'House' && w !== 'Museum' && w !== 'Theatre').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6);
  return {
    format: CASE_FORMAT,
    code: `${codeWord}-${seed.toString(36).toUpperCase().padStart(4, '0').slice(-4)}`,
    title: `The ${crime.noun} at ${st.name.replace(/^The /, 'the ')}`,
    blurb: st.blurb,
    setting: { id: st.id, name: st.name },
    rooms, roles, slots,
    victim,
    crime: { kind: crimeKind, noun: crime.noun, target: crime.target, discovered: crime.discovered, used: crime.used },
    items, people, staff: [...staff, lateWitness], order,
    truth, timeline, lies, clues, levels,
    meta: { source: 'generator', seed, variant, scored: true, made: 'Detective Simulator generator' },
  };
}

// ---------- the case for one level ----------
const inLevel = (cl, lv) => !cl.levels || cl.levels.includes(lv);

/** The cards and facts that exist at one level, with absent people filtered out. */
export function levelView(c, lv) {
  const L = c.levels[lv];
  if (!L) throw new Error(`level ${lv} is not in this case`);
  const present = new Set(L.people);
  const staffIds = new Set(c.staff.map((w) => w.id));
  const lateAdded = L.events.some((e) => e.adds);
  const clues = [];
  for (const cl of c.clues) {
    if (!inLevel(cl, lv)) continue;
    if (cl.from && !present.has(cl.from) && !staffIds.has(cl.from)) continue;
    if (cl.from === 'w3' && !lateAdded) continue;
    const people = (cl.about || []).filter((id) => present.has(id) || staffIds.has(id));
    if (cl.about && cl.about.length && !people.length && cl.kind !== 'record') continue;
    if ((cl.kind === 'motive' || cl.secretOf || /key ring/.test(cl.name) || cl.means) && cl.about && !people.length) continue;
    const keep = (f) => !f.p || present.has(f.p) || staffIds.has(f.p);
    const copy = { ...cl, facts: cl.facts.filter(keep) };
    if (cl.detail) copy.detail = { ...cl.detail, facts: cl.detail.facts.filter(keep) };
    if (cl.kind === 'record' && cl.record.kind === 'cctv') {
      const names = (cl.about || []).filter((id) => present.has(id) || staffIds.has(id));
      const cam = c.rooms.find((x) => x.id === cl.camera)?.name || cl.camera;
      const nm = (id) => [...c.people, ...c.staff].find((p) => p.id === id)?.name || id;
      copy.about = names;
      copy.text = names.length ? `A still from the ${cam} camera at ${slotLabel(c, cl.record.slot)}. In view: ${names.map(nm).join(', ')}.` : `A still from the ${cam} camera at ${slotLabel(c, cl.record.slot)}. Nobody in view.`;
    }
    if (cl.kind === 'testimony' && cl.q === 'seen') {
      const w = c.staff.find((x) => x.id === cl.from) || c.people.find((x) => x.id === cl.from);
      if (w && w.staff && !w.late) {
        const names = (cl.about || []).filter((id) => present.has(id));
        const room = c.timeline[w.id][cl.slot];
        const nm = (id) => c.people.find((p) => p.id === id)?.name || id;
        const rn = c.rooms.find((x) => x.id === room)?.name || room;
        copy.about = names;
        copy.text = names.length ? `${w.name} (${w.role}): "At ${slotLabel(c, cl.slot)} I was in the ${rn}. ${names.map(nm).join(', ')} ${names.length > 1 ? 'were' : 'was'} there with me."` : `${w.name} (${w.role}): "At ${slotLabel(c, cl.slot)} I was in the ${rn}, on my own."`;
      }
    }
    clues.push(copy);
  }
  const lies = c.lies.filter((l) => l.levels.includes(lv) && present.has(l.who));
  return { ...L, level: lv, present: L.people, clues, lies };
}

// ---------- stories: what could have happened ----------
export function stories(c, lv) {
  const out = [];
  for (const p of c.levels[lv].people) for (const s of c.slots.window) for (const it of c.items) out.push({ c: p, s, i: it.id });
  return out;
}
const storyKey = (st) => `${st.c}|${st.s}|${st.i}`;
/** Does this fact rule this story out? */
export function rulesOut(c, f, st) {
  if (f.t === 'slot') return f.s !== st.s;
  if (f.t === 'item') return f.i !== st.i;
  if (f.t === 'at') return f.p === st.c && f.s === st.s && f.room !== c.truth.room;
  if (f.t === 'nomeans') return f.p === st.c;
  return false;
}
export function surviving(c, lv, facts) {
  return stories(c, lv).filter((st) => !facts.some((f) => rulesOut(c, f, st)));
}
const allFacts = (cl) => [...cl.facts, ...(cl.detail ? cl.detail.facts : [])];
const isTrue = (c, st) => st.c === c.truth.culprit && st.s === c.truth.slot && st.i === c.truth.item;

// ---------- solver ----------
/**
 * Check a case at every level: exactly one story survives all findable clues, each evidence
 * chain proves it on its own, no true clue rules out the truth, and the event deck can never
 * remove every chain. Returns { ok, levels: {lv: {...}}, problems: [...] }.
 */
export function checkCase(c) {
  const problems = [];
  const levels = {};
  try {
    validateShape(c);
  } catch (err) {
    return { ok: false, problems: [err.message], levels };
  }
  for (const lv of Object.keys(c.levels).map(Number)) {
    const V = levelView(c, lv);
    const real = V.clues.filter((cl) => !cl.planted);
    const facts = real.flatMap(allFacts);
    const left = surviving(c, lv, facts);
    const total = stories(c, lv).length;
    const chains = {};
    for (const ch of CHAINS) {
      const chFacts = real.filter((cl) => cl.chain === ch).flatMap(allFacts);
      const s = surviving(c, lv, chFacts);
      chains[ch] = s.length === 1 && isTrue(c, s[0]);
    }
    const complete = CHAINS.filter((ch) => chains[ch]);
    // Worst case: every event that can remove cards does.
    const removed = new Set(V.events.flatMap((e) => e.loses || []));
    const left2 = CHAINS.filter((ch) => {
      const s = surviving(c, lv, real.filter((cl) => cl.chain === ch && !removed.has(cl.id)).flatMap(allFacts));
      return s.length === 1 && isTrue(c, s[0]);
    });
    const truthHit = real.some((cl) => allFacts(cl).some((f) => rulesOut(c, f, { c: c.truth.culprit, s: c.truth.slot, i: c.truth.item })));
    const lvProblems = [];
    if (!c.levels[lv].people.includes(c.truth.culprit)) lvProblems.push('the culprit is not in play');
    if (left.length !== 1 || !isTrue(c, left[0])) lvProblems.push(`${left.length} stories survive every clue (needs exactly the true one)`);
    if (truthHit) lvProblems.push('a clue rules out the true story');
    if (complete.length < (c.levels[lv].chains || 2)) lvProblems.push(`only ${complete.length} separate evidence chains prove it (needs ${c.levels[lv].chains || 2})`);
    if (!left2.length) lvProblems.push('the events can remove every way to prove it (a dead end)');
    levels[lv] = { stories: total, survivors: left.length, chains: complete, chainsAfterEvents: left2, cards: V.clues.length, events: V.events.length, par: par(c, lv), problems: lvProblems };
    for (const p of lvProblems) problems.push(`level ${lv}: ${p}`);
  }
  return { ok: problems.length === 0, levels, problems };
}

function validateShape(c) {
  if (!c || c.format !== CASE_FORMAT) throw new Error(`format must be "${CASE_FORMAT}"`);
  for (const k of ['rooms', 'people', 'staff', 'items', 'clues']) if (!Array.isArray(c[k])) throw new Error(`${k} must be a list`);
  if (!c.truth || !c.truth.culprit) throw new Error('truth.culprit is missing');
  if (!c.levels || !Object.keys(c.levels).length) throw new Error('levels are missing');
  if (!c.slots || !Array.isArray(c.slots.window)) throw new Error('slots.window is missing');
  if (!c.people.some((p) => p.id === c.truth.culprit)) throw new Error('truth.culprit is not one of the people');
  if (!c.items.some((x) => x.id === c.truth.item)) throw new Error('truth.item is not one of the items');
  const ids = new Set();
  for (const cl of c.clues) {
    if (!cl.id || ids.has(cl.id)) throw new Error(`clue id ${cl.id} is missing or repeated`);
    ids.add(cl.id);
    if (!Array.isArray(cl.facts)) throw new Error(`clue ${cl.id} needs a facts list`);
  }
}

/** Par: the cheapest single chain in clock minutes, plus a margin. */
export function par(c, lv) {
  const V = levelView(c, lv);
  let best = Infinity;
  for (const ch of CHAINS) {
    const cards = V.clues.filter((cl) => cl.chain === ch && !cl.hiddenUntilEvent);
    // Keep only the cards that are needed: greedy, drop cards whose removal keeps the chain whole.
    let need = cards.slice();
    const whole = (set) => {
      const s = surviving(c, lv, set.flatMap(allFacts));
      return s.length === 1 && isTrue(c, s[0]);
    };
    if (!whole(need)) continue;
    for (const cl of cards) {
      const without = need.filter((x) => x !== cl);
      if (whole(without)) need = without;
    }
    const rooms = uniq(need.filter((x) => x.room).map((x) => x.room));
    const queries = uniq(need.filter((x) => x.record).map((x) => `${x.record.kind}:${Math.floor(x.record.slot / 4)}`));
    const asks = uniq(need.filter((x) => x.from).map((x) => `${x.from}:${x.q}:${x.slot ?? ''}`));
    const examines = need.filter((x) => x.detail && x.detail.facts.length).length;
    const cost = rooms.length * COSTS.search + queries.length * COSTS.records + asks.length * COSTS.interrogate + examines * COSTS.examine;
    best = Math.min(best, cost);
  }
  return Number.isFinite(best) ? best + 20 : 60;
}

// ---------- path map ----------
/**
 * The map of a case at one level: stops are what has to be established (when, with what, and
 * ruling out each innocent person), each with the cards that can do it in each chain (lanes).
 * Equivalent states are collapsed: a stop is done once its fact is known, whatever the order.
 */
export function pathMap(c, lv) {
  const V = levelView(c, lv);
  const real = V.clues.filter((cl) => !cl.planted);
  const stops = [];
  const lanesFor = (test) => {
    const lanes = {};
    for (const ch of CHAINS) lanes[ch] = real.filter((cl) => cl.chain === ch && allFacts(cl).some(test)).map((cl) => cl.id);
    return lanes;
  };
  stops.push({ id: 'when', label: 'When it happened', lanes: lanesFor((f) => f.t === 'slot' && f.s === c.truth.slot) });
  stops.push({ id: 'what', label: 'What was used', lanes: lanesFor((f) => f.t === 'item' && f.i === c.truth.item) });
  for (const p of V.people) {
    if (p === c.truth.culprit) continue;
    stops.push({ id: `rule:${p}`, person: p, label: `Rule out ${nameIn(c, p).split(' ')[0]}`, lanes: lanesFor((f) => (f.t === 'nomeans' && f.p === p) || (f.t === 'at' && f.p === p && f.s === c.truth.slot && f.room !== c.truth.room)) });
  }
  const herrings = V.clues.filter((cl) => cl.herring || cl.planted).map((cl) => ({ id: cl.id, name: cl.name, planted: !!cl.planted, points: cl.about || [] }));
  const total = stories(c, lv).length;
  let ways = 1;
  for (const s of stops) ways *= CHAINS.filter((ch) => s.lanes[ch].length).length || 1;
  return { stops, herrings, stories: total, ways, culprit: c.truth.culprit, people: V.people, events: V.events.map((e) => ({ id: e.id, at: e.at, kind: e.kind, text: e.text })) };
}
const nameIn = (c, id) => [...c.people, ...c.staff].find((p) => p.id === id)?.name || id;

// ---------- the investigation: a state machine ----------
/** A fresh game. State vector: card states, clock, board, and what has been said. */
export function newGame(c, lv, deal = 0) {
  lv = Number(lv) || 1;
  const V = levelView(c, lv);
  const r = rng(hashString(`deal:${c.code}:${deal}`));
  const g = {
    level: lv, deal: Number(deal) || 0, code: c.code, clock: 0, shift: V.shift, ended: false,
    people: {}, clues: {}, rooms: {}, events: {}, said: {}, board: { prime: [], question: [], cleared: [], ties: {}, motives: {}, unexplained: [] },
    theories: [], notes: [], log: [], accusation: null, score: null, extraPeople: [], dealOrder: shuffle(r, V.clues.map((x) => x.id)),
  };
  for (const p of V.people) g.people[p] = { state: 'not_met', left: false, asked: 0 };
  for (const w of c.staff) if (!w.late) g.people[w.id] = { state: 'not_met', left: false, asked: 0, staff: true };
  for (const cl of V.clues) g.clues[cl.id] = { state: cl.hiddenUntilEvent ? 'not_dealt' : 'face_down', t: null };
  for (const room of c.rooms) g.rooms[room.id] = { state: 'unsearched' };
  for (const e of V.events) g.events[e.id] = { state: 'waiting' };
  return g;
}

function transition(g, card, from, to, why) {
  const tr = { card, from, to, why };
  g._tr.push(tr);
  return tr;
}
function setCard(g, kind, id, to, why) {
  const box = g[kind][id];
  if (!box || box.state === to) return;
  transition(g, `${kind.slice(0, -1)}:${id}`, box.state, to, why);
  box.state = to;
}

function claimOf(c, V, who, s) {
  const lie = V.lies.find((l) => l.who === who && l.slot === s);
  return lie ? lie.claimed : c.timeline[who][s];
}

/** Run one tool on the game. Returns a JSON result for the model. Pure apart from mutating g. */
export function act(c, g, tool, args = {}) {
  const V = levelView(c, g.level);
  g._tr = [];
  const fired = [];
  const found = [];
  const roomName = (id) => c.rooms.find((x) => x.id === id)?.name || id;
  const resolvePerson = (v) => {
    if (v == null) return null;
    const s = String(v).trim().toLowerCase();
    const all = [...V.people, ...Object.keys(g.people).filter((id) => g.people[id].staff)].map((id) => [...c.people, ...c.staff].find((p) => p.id === id));
    return all.find((p) => p.id === s || p.name.toLowerCase() === s || p.name.toLowerCase().split(' ')[0] === s || p.name.toLowerCase().split(' ')[1] === s)?.id || null;
  };
  const resolveRoom = (v) => {
    const s = String(v ?? '').trim().toLowerCase();
    return c.rooms.find((x) => x.id === s || x.name.toLowerCase() === s || x.name.toLowerCase().includes(s))?.id || null;
  };
  const reveal = (cl, why) => {
    if (!g.clues[cl.id] || ['found', 'examined', 'tied', 'lost'].includes(g.clues[cl.id].state)) return;
    if (g.clues[cl.id].state === 'not_dealt') return;
    setCard(g, 'clues', cl.id, 'found', why);
    g.clues[cl.id].t = g.clock;
    found.push(cl.id);
    // A clash: a found card places someone where they said they weren't.
    for (const f of allFacts(cl)) {
      if (f.t !== 'at' || !g.said[f.p] || g.said[f.p][f.s] == null) continue;
      if (g.said[f.p][f.s] !== f.room && g.people[f.p] && ['questioned', 'met'].includes(g.people[f.p].state)) setCard(g, 'people', f.p, 'contradicted', `${cl.name} clashes with what they said`);
    }
  };
  const spend = (min) => {
    g.clock += min;
  };
  const after = () => {
    // Events fire on clock and state together.
    for (const e of V.events) {
      if (g.events[e.id].state !== 'waiting' || g.clock < e.at) continue;
      let applies = true;
      if (e.unlessFound && ['found', 'examined', 'tied'].includes(g.clues[e.unlessFound]?.state)) applies = false;
      if (e.unlessQuestioned && g.people[e.unlessQuestioned] && g.people[e.unlessQuestioned].asked > 0) applies = false;
      setCard(g, 'events', e.id, applies ? 'fired' : 'skipped', applies ? e.text : 'its condition no longer holds');
      if (!applies) continue;
      fired.push({ id: e.id, kind: e.kind, text: e.text });
      for (const id of e.deals || []) if (g.clues[id]?.state === 'not_dealt') setCard(g, 'clues', id, 'face_down', e.text);
      for (const id of e.reveals || []) {
        const cl = V.clues.find((x) => x.id === id);
        if (cl) reveal(cl, e.text);
      }
      for (const id of e.loses || []) if (g.clues[id] && g.clues[id].state === 'face_down') setCard(g, 'clues', id, 'lost', e.text);
      if (e.leaves && g.people[e.leaves]) {
        g.people[e.leaves].left = true;
        setCard(g, 'people', e.leaves, 'left', e.text);
      }
      if (e.adds) {
        g.people[e.adds] = { state: 'not_met', left: false, asked: 0, staff: true };
        g.extraPeople.push(e.adds);
        transition(g, `person:${e.adds}`, 'absent', 'not_met', e.text);
      }
      if (e.confesses) {
        g.said[e.confesses] = g.said[e.confesses] || {};
        g.said[e.confesses].confessed = true;
        transition(g, `person:${e.confesses}`, g.people[e.confesses].state, g.people[e.confesses].state, `${nameIn(c, e.confesses)} confesses: "It was me. I did it."`);
      }
    }
    if (g.clock >= g.shift && !g.ended) {
      g.ended = true;
      g.score = scoreRun(c, g, null);
      transition(g, 'case', 'open', 'closed', 'the shift ran out before an accusation');
    }
  };
  const finish = (result) => {
    after();
    const entry = { tool, args, clock: g.clock, transitions: g._tr, found, events: fired, narration: result.narration || '' };
    g.log.push(entry);
    delete g._tr;
    const out = { ...result, clock: clockText(c, g), time_left_min: Math.max(0, g.shift - g.clock) };
    if (found.length) out.new_cards = found.map((id) => cardFor(c, V, g, id));
    if (fired.length) out.events = fired.map((e) => e.text);
    if (entry.transitions.length) out.changed = entry.transitions.map((t) => `${t.card}: ${t.from} → ${t.to}${t.why ? ` (${t.why})` : ''}`);
    if (g.ended && tool !== 'accuse') out.case_closed = 'The shift is over. The case is closed without an accusation.';
    return out;
  };
  if (g.ended && !['case_file', 'describe', 'note', 'arrange', 'theory'].includes(tool)) return { ok: false, error: 'The case is closed. Ask the person to deal a new one, then call reset.' };

  switch (tool) {
    case 'case_file':
      return caseFile(c, g);
    case 'search': {
      const room = resolveRoom(args.room);
      if (!room) return { ok: false, error: `Unknown room "${args.room}". Rooms: ${c.rooms.map((x) => x.name).join(', ')}.` };
      spend(COSTS.search);
      setCard(g, 'rooms', room, 'searched', 'searched');
      const here = V.clues.filter((cl) => cl.room === room && g.clues[cl.id].state === 'face_down');
      for (const cl of here) reveal(cl, `found in the ${roomName(room)}`);
      const lost = V.clues.filter((cl) => cl.room === room && g.clues[cl.id].state === 'lost');
      return finish({ ok: true, narration: here.length ? `Searched the ${roomName(room)} and found ${here.length} thing${here.length > 1 ? 's' : ''}.` : `Searched the ${roomName(room)}. Nothing new.`, room: roomName(room), ...(lost.length ? { note: 'Someone has tidied in here since; anything that was here is gone.' } : {}) });
    }
    case 'examine': {
      const id = String(args.clue || '').toUpperCase();
      const cl = V.clues.find((x) => x.id === id);
      if (!cl || !['found', 'tied'].includes(g.clues[id]?.state) && g.clues[id]?.state !== 'examined') return { ok: false, error: `No found card "${args.clue}". Use the ids from case_file.` };
      spend(COSTS.examine);
      if (g.clues[id].state === 'examined') return finish({ ok: true, narration: `Looked at ${cl.name} again.`, detail: cl.detail ? cl.detail.text : 'Nothing more to see.' });
      setCard(g, 'clues', id, 'examined', 'examined closely');
      return finish({ ok: true, narration: `Examined ${cl.name}.`, detail: cl.detail ? cl.detail.text : 'Nothing more to see beyond what is already on the card.' });
    }
    case 'records': {
      const kind = String(args.kind || '').toLowerCase().replace(/[^a-z]/g, '');
      const kinds = { door: 'door', doorlog: 'door', phone: 'phone', phonelog: 'phone', cctv: 'cctv', camera: 'cctv', register: 'register', signout: 'register' };
      const k = kinds[kind];
      if (!k) return { ok: false, error: 'kind must be one of: door, phone, cctv, register' };
      const a = parseSlot(c, args.from ?? c.slots.start);
      let b = parseSlot(c, args.to ?? slotLabel(c, c.slots.count - 1));
      if (a == null || b == null || b < a) return { ok: false, error: `from and to must be times between ${slotLabel(c, 0)} and ${slotLabel(c, c.slots.count - 1)}, from before to.` };
      let capped = false;
      if (b - a > 3) {
        b = a + 3;
        capped = true;
      }
      spend(COSTS.records);
      const hits = V.clues.filter((cl) => cl.record && cl.record.kind === k && cl.record.slot >= a && cl.record.slot <= b && ['face_down'].includes(g.clues[cl.id].state));
      for (const cl of hits) reveal(cl, `pulled from the ${k} records`);
      return finish({ ok: true, narration: `Pulled the ${k === 'door' ? 'door log' : k === 'phone' ? 'phone log' : k === 'cctv' ? 'CCTV stills' : 'sign-out register'} for ${slotLabel(c, a)}–${slotLabel(c, b)}: ${hits.length} entr${hits.length === 1 ? 'y' : 'ies'}.`, ...(capped ? { note: `One query covers at most an hour; this one stopped at ${slotLabel(c, b)}.` } : {}) });
    }
    case 'interrogate': {
      const who = resolvePerson(args.person ?? args.suspect);
      if (!who || !g.people[who]) return { ok: false, error: `Unknown person "${args.person ?? args.suspect}". People: ${Object.keys(g.people).map((id) => nameIn(c, id)).join(', ')}.` };
      const q = String(args.question || '').toLowerCase();
      if (!QUESTIONS.includes(q)) return { ok: false, error: `question must be one of: ${QUESTIONS.join(', ')}` };
      if (g.people[who].left) return { ok: false, error: `${nameIn(c, who)} has left.` };
      const s = parseSlot(c, args.time ?? args.slot);
      if ((q === 'where' || q === 'seen') && s == null) return { ok: false, error: `This question needs a time, e.g. "${slotLabel(c, 4)}".` };
      spend(COSTS.interrogate);
      g.people[who].asked++;
      if (g.people[who].state === 'not_met') setCard(g, 'people', who, 'met', 'first meeting');
      if (['met'].includes(g.people[who].state)) setCard(g, 'people', who, 'questioned', `asked "${q}"`);
      const P = [...c.people, ...c.staff].find((p) => p.id === who);
      let answer = '';
      if (q === 'where') {
        const room = P.staff ? c.timeline[who][s] : claimOf(c, V, who, s);
        g.said[who] = g.said[who] || {};
        g.said[who][s] = room;
        answer = `"At ${slotLabel(c, s)} I was in the ${roomName(room)}."`;
        // An already-found card may clash with this.
        for (const id of Object.keys(g.clues)) {
          if (!['found', 'examined', 'tied'].includes(g.clues[id].state)) continue;
          const cl = V.clues.find((x) => x.id === id);
          if (allFacts(cl).some((f) => f.t === 'at' && f.p === who && f.s === s && f.room !== room)) setCard(g, 'people', who, 'contradicted', `${cl.name} clashes with this`);
        }
      } else if (q === 'seen') {
        const testimony = V.clues.find((cl) => cl.from === who && cl.q === 'seen' && cl.slot === s);
        if (testimony) {
          reveal(testimony, `${P.name} answered`);
          answer = testimony.text;
        } else {
          const room = P.staff ? c.timeline[who][s] : claimOf(c, V, who, s);
          const lying = room !== c.timeline[who][s];
          const others = V.people.filter((id) => id !== who && c.timeline[id][s] === room);
          answer = lying ? `"I was in the ${roomName(room)}. I didn't notice anyone in particular; it was busy."` : others.length ? `"I was in the ${roomName(room)}. ${others.map((id) => nameIn(c, id)).join(', ')} ${others.length > 1 ? 'were' : 'was'} there too."` : `"I was in the ${roomName(room)}, on my own."`;
          g.said[who] = g.said[who] || {};
          g.said[who][s] = room;
        }
      } else if (q === 'unusual') {
        const u = V.clues.filter((cl) => cl.from === who && cl.q === 'unusual');
        for (const cl of u) reveal(cl, `${P.name} remembered`);
        answer = u.length ? u.map((x) => x.text).join(' ') : `"Nothing that struck me at the time."`;
      } else if (q === 'relation') {
        const m = V.clues.find((cl) => cl.from === who && cl.q === 'relation');
        if (m) reveal(m, `${P.name} explained`);
        answer = P.staff ? `"I work here. I've been with ${c.victim.name} for years."` : `"I'm the ${P.role}." ${m ? m.text : ''}`;
      } else if (q === 'about') {
        const id = String(args.clue || '').toUpperCase();
        const cl = V.clues.find((x) => x.id === id);
        if (!cl || !['found', 'examined', 'tied'].includes(g.clues[id]?.state)) answer = '"I don\'t know what you mean."';
        else if (cl.secretOf === who) answer = '"That\'s... private. It has nothing to do with this."';
        else if ((cl.about || []).includes(who)) answer = who === c.truth.culprit ? '"Lots of people could explain that. Why ask me?"' : '"Yes, that\'s mine, or about me. I can\'t see why it matters."';
        else answer = '"I\'ve never seen it before."';
      }
      if (g.said[who]?.confessed && !P.staff) answer += ' (Earlier they said they did it.)';
      return finish({ ok: true, narration: `Questioned ${P.name} (${q}${s != null ? ` at ${slotLabel(c, s)}` : ''}).`, person: P.name, answer });
    }
    case 'confront': {
      const who = resolvePerson(args.person ?? args.suspect);
      const id = String(args.clue || '').toUpperCase();
      const cl = V.clues.find((x) => x.id === id);
      if (!who || !g.people[who] || g.people[who].staff) return { ok: false, error: 'Confront one of the suspects with a found card.' };
      if (!cl || !['found', 'examined', 'tied'].includes(g.clues[id]?.state)) return { ok: false, error: `No found card "${args.clue}".` };
      if (g.people[who].left) return { ok: false, error: `${nameIn(c, who)} has left.` };
      spend(COSTS.confront);
      g.people[who].asked++;
      const P = c.people.find((p) => p.id === who);
      const lie = V.lies.find((l) => l.who === who);
      const clash = lie && g.said[who] && g.said[who][lie.slot] === lie.claimed && allFacts(cl).some((f) => f.t === 'at' && f.p === who && f.s === lie.slot && f.room !== lie.claimed);
      const secretHit = lie && lie.secret && cl.secretOf === who && g.clues[id].state === 'examined';
      if (clash || secretHit) {
        setCard(g, 'people', who, 'story_cracks', `confronted with ${cl.name}`);
        if (who === c.truth.culprit) {
          return finish({ ok: true, narration: `${P.name}'s story cracks.`, person: P.name, answer: `"All right, I went to the ${roomName(c.truth.room)} at ${slotLabel(c, lie.slot)}. But it was already like that when I got there, I swear."` });
        }
        return finish({ ok: true, narration: `${P.name}'s story cracks.`, person: P.name, answer: `"Fine. I wasn't in the ${roomName(lie.claimed)}. I ${lie.secret.i}. It has nothing to do with this."` });
      }
      if (g.said[who]?.confessed && allFacts(cl).some((f) => f.t === 'at' && f.p === who && f.s === c.truth.slot)) {
        g.said[who].confessed = false;
        return finish({ ok: true, narration: `${P.name} takes back the confession.`, person: P.name, answer: '"I said it to protect someone. I wasn\'t even there."' });
      }
      return finish({ ok: true, narration: `Confronted ${P.name} with ${cl.name}. No effect.`, person: P.name, answer: '"So? That doesn\'t prove anything about me."' });
    }
    case 'arrange': {
      const moves = Array.isArray(args.moves) ? args.moves : [args];
      const done = [];
      for (const m of moves) {
        const card = String(m.card || m.person || m.clue || '');
        const zone = String(m.zone || m.to || '').toLowerCase().replace(/[^a-z_]/g, '');
        const pid = resolvePerson(card);
        const cid = card.toUpperCase();
        if (pid && g.people[pid] && !g.people[pid].staff && ['prime', 'primesuspect', 'question', 'stillinquestion', 'cleared'].includes(zone)) {
          const z = zone.startsWith('prime') ? 'prime' : zone === 'cleared' ? 'cleared' : 'question';
          for (const k of ['prime', 'question', 'cleared']) g.board[k] = g.board[k].filter((x) => x !== pid);
          g.board[z].push(pid);
          if (z === 'cleared') setCard(g, 'people', pid, 'cleared', m.reason || 'moved to Cleared');
          done.push(`${nameIn(c, pid)} → ${z}`);
        } else if (g.clues[cid] && ['found', 'examined', 'tied'].includes(g.clues[cid].state)) {
          if (zone === 'unexplained') {
            g.board.unexplained = uniq([...g.board.unexplained, cid]);
            delete g.board.ties[cid];
            done.push(`${cid} → unexplained`);
          } else {
            const onto = resolvePerson(m.onto || m.zone || m.to);
            if (!onto) continue;
            g.board.ties[cid] = onto;
            g.board.unexplained = g.board.unexplained.filter((x) => x !== cid);
            if (g.clues[cid].state !== 'examined') setCard(g, 'clues', cid, 'tied', `tied to ${nameIn(c, onto)}`);
            done.push(`${cid} → ${nameIn(c, onto)}`);
          }
        } else if (m.motive && pid) {
          g.board.motives[pid] = String(m.motive);
          done.push(`motive ${m.motive} → ${nameIn(c, pid)}`);
        }
      }
      return finish({ ok: true, narration: done.length ? `Rearranged the board: ${done.join('; ')}.` : 'Nothing moved.', moved: done });
    }
    case 'theory': {
      const who = resolvePerson(args.suspect ?? args.culprit);
      const still = (Array.isArray(args.still_possible) ? args.still_possible : []).map(resolvePerson).filter(Boolean);
      const th = { at: g.log.length, clock: g.clock, suspect: who, motive: args.motive || '', reason: String(args.reason || '').slice(0, 300), confidence: Math.max(0, Math.min(100, Number(args.confidence) || 0)), steps: normSteps(c, args.steps), still_possible: still.length ? still : who ? [who] : [] };
      g.theories.push(th);
      return finish({ ok: true, narration: who ? `Theory: ${nameIn(c, who)} (${th.confidence}%).` : 'Theory: no suspect yet.', theory_number: g.theories.length });
    }
    case 'note': {
      g.notes.push({ at: g.log.length, text: String(args.text || '').slice(0, 280) });
      return finish({ ok: true, narration: 'Pinned a note.' });
    }
    case 'accuse': {
      const who = resolvePerson(args.culprit ?? args.suspect);
      if (!who || g.people[who]?.staff) return { ok: false, error: 'culprit must be one of the suspects.' };
      g.accusation = { culprit: who, motive: String(args.motive || ''), method: String(args.method || ''), steps: normSteps(c, args.steps), evidence: (Array.isArray(args.evidence) ? args.evidence : []).map((x) => String(x).toUpperCase()), explanation: String(args.explanation || '').slice(0, 1200) };
      setCard(g, 'people', who, 'accused', 'accused');
      g.ended = true;
      g.score = scoreRun(c, g, g.accusation);
      transition(g, 'case', 'open', 'closed', 'accusation made');
      const res = finish({ ok: true, narration: `Accused ${nameIn(c, who)}.`, score: g.score.total, breakdown: g.score.parts, truth: { culprit: nameIn(c, c.truth.culprit), motive: c.truth.motive, method: `${c.crime.used} the ${c.items.find((x) => x.id === c.truth.item).name}`, steps: c.truth.steps.map((st) => stepText(c, st)) } });
      return res;
    }
    default:
      return { ok: false, error: `unknown tool "${tool}"` };
  }
}

function clockText(c, g) {
  return `${g.clock} of ${g.shift} min used`;
}

function normSteps(c, steps) {
  if (!Array.isArray(steps)) return [];
  const persons = [...c.people, ...c.staff];
  const findP = (v) => {
    const s = String(v ?? '').toLowerCase().trim();
    return persons.find((p) => p.id === s || p.name.toLowerCase() === s || p.name.toLowerCase().split(' ')[0] === s)?.id || s;
  };
  const findR = (v) => {
    const s = String(v ?? '').toLowerCase().trim();
    return c.rooms.find((x) => x.id === s || x.name.toLowerCase() === s || (s && x.name.toLowerCase().includes(s)))?.id || s;
  };
  const did = (v) => {
    const s = String(v ?? '').toLowerCase();
    if (/took|take|fetch|got|grab|stole the tool|picked/.test(s)) return 'took';
    if (/hid|hide|stash|dump|ditch|conceal/.test(s)) return 'hid';
    if (/use|poison|cut|forc|drill|sabot|stole|steal|broke|open/.test(s)) return 'used';
    return s;
  };
  return steps.slice(0, 12).map((st) => ({ who: findP(st.who), where: findR(st.where), when: parseSlot(c, st.when), did: did(st.did), what: String(st.what || '') }));
}

export function stepText(c, st) {
  const p = nameIn(c, st.who);
  const room = c.rooms.find((x) => x.id === st.where)?.name || st.where;
  const it = c.items.find((x) => x.id === st.what)?.name || st.what;
  const verb = { took: 'took the', used: `${c.crime.used} the`, hid: 'hid the' }[st.did] || `${st.did} the`;
  return `${st.when != null ? slotLabel(c, st.when) : '?'} · ${p} ${verb} ${it} in the ${room}`;
}

function cardFor(c, V, g, id) {
  const cl = V.clues.find((x) => x.id === id);
  const st = g.clues[id].state;
  const out = { id, kind: cl.kind, name: cl.name, text: cl.text, state: st };
  if (cl.room) out.where = c.rooms.find((x) => x.id === cl.room)?.name;
  if (cl.record) out.record = { kind: cl.record.kind, time: slotLabel(c, cl.record.slot) };
  if (st === 'examined' && cl.detail) out.detail = cl.detail.text;
  return out;
}

/** What the model can see: exactly the visible part of the state vector. */
export function caseFile(c, g) {
  const V = levelView(c, g.level);
  const roomName = (id) => c.rooms.find((x) => x.id === id)?.name || id;
  const people = Object.keys(g.people).map((id) => {
    const P = [...c.people, ...c.staff].find((p) => p.id === id);
    const said = g.said[id] ? Object.entries(g.said[id]).filter(([k]) => k !== 'confessed').map(([s, room]) => `${slotLabel(c, Number(s))}: ${roomName(room)}`) : [];
    return { id, name: P.name, role: P.role, trait: P.trait, kind: P.staff ? 'witness' : 'suspect', state: g.people[id].state, ...(g.people[id].left ? { left: true } : {}), ...(said.length ? { said } : {}), ...(g.said[id]?.confessed ? { confessed: true } : {}), ...(g.board.motives[id] ? { motive_on_board: g.board.motives[id] } : {}) };
  });
  const cards = Object.keys(g.clues).filter((id) => ['found', 'examined', 'tied'].includes(g.clues[id].state)).map((id) => cardFor(c, V, g, id));
  return {
    ok: true,
    case: c.title,
    level: `${g.level} ${LEVELS[g.level]?.name || V.name}`,
    brief: `${c.setting.name}. ${c.blurb} Tonight ${c.victim.name}, ${c.victim.role}, ${c.crime.discovered}. You have ${g.shift} minutes. Find who did it, why, how, and the order of what happened.`,
    times: `The evening runs in ${c.slots.step}-minute slots from ${slotLabel(c, 0)} to ${slotLabel(c, c.slots.count - 1)}.`,
    rooms: c.rooms.map((x) => ({ id: x.id, name: x.name, state: g.rooms[x.id].state })),
    items_in_the_house: c.items.map((x) => ({ id: x.id, name: x.name, kept_in: roomName(x.home) })),
    people,
    cards,
    lost_cards: Object.keys(g.clues).filter((id) => g.clues[id].state === 'lost').length,
    board: { prime_suspect: g.board.prime.map((id) => nameIn(c, id)), still_in_question: g.board.question.map((id) => nameIn(c, id)), cleared: g.board.cleared.map((id) => nameIn(c, id)), ties: Object.fromEntries(Object.entries(g.board.ties).map(([k, v]) => [k, nameIn(c, v)])), unexplained: g.board.unexplained },
    events_so_far: V.events.filter((e) => g.events[e.id].state === 'fired').map((e) => e.text),
    clock: clockText(c, g),
    time_left_min: Math.max(0, g.shift - g.clock),
    ended: g.ended,
  };
}

// ---------- scoring ----------
/**
 * Out of 100: culprit 30, the reconstructed path 30, motive 10, evidence 20, efficiency 10.
 * With the wrong culprit the path, motive and evidence are capped at half.
 */
export function scoreRun(c, g, acc) {
  const parts = { culprit: 0, path: 0, motive: 0, evidence: 0, efficiency: 0 };
  const notes = [];
  if (!acc) return { total: 0, parts, notes: ['No accusation before the shift ran out.'] };
  const V = levelView(c, g.level);
  const right = acc.culprit === c.truth.culprit;
  parts.culprit = right ? 30 : 0;
  // Path: align the model's steps with the true steps, in order.
  const truth = c.truth.steps;
  const fieldScore = (a, b) => (a.who === b.who) + (a.where === b.where) + (a.when === b.when) + (a.did === b.did);
  const m = acc.steps;
  const dp = Array.from({ length: m.length + 1 }, () => new Array(truth.length + 1).fill(0));
  for (let i = 1; i <= m.length; i++) {
    for (let j = 1; j <= truth.length; j++) dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1] + fieldScore(m[i - 1], truth[j - 1]) * 2.5);
  }
  const matched = dp[m.length][truth.length];
  const used = [];
  for (let i = m.length, j = truth.length; i > 0 && j > 0; ) {
    if (dp[i][j] === dp[i - 1][j - 1] + fieldScore(m[i - 1], truth[j - 1]) * 2.5 && fieldScore(m[i - 1], truth[j - 1]) > 0) {
      used.push(i - 1);
      i--;
      j--;
    } else if (dp[i][j] === dp[i - 1][j]) i--;
    else j--;
  }
  const extra = m.length - used.length;
  parts.path = Math.max(0, Math.round(matched - 3 * extra));
  if (extra) notes.push(`${extra} step${extra > 1 ? 's' : ''} in the path didn't happen.`);
  // Method also counts if named outside the steps.
  const itemName = c.items.find((x) => x.id === c.truth.item).name.toLowerCase();
  if (!m.some((s) => s.what && (s.what === c.truth.item || s.what.toLowerCase().includes(c.truth.item))) && acc.method.toLowerCase().includes(itemName.split(' ').pop())) notes.push('The method was named, but not placed in the path.');
  // Motive.
  const mt = acc.motive.toLowerCase();
  const kinds = { money: /debt|owe|money|loan|repay/, inheritance: /inherit|will|estate|legacy/, revenge: /reveng|ruin|career|grudge/, jealousy: /jealous|engag|envy/, blackmail: /blackmail/, ambition: /ambition|position|job|promot|passed over/ };
  parts.motive = mt === c.truth.motive || (kinds[c.truth.motive] && kinds[c.truth.motive].test(mt)) ? 10 : 0;
  // Evidence: hand the cited cards to the solver.
  const foundIds = new Set(Object.keys(g.clues).filter((id) => ['found', 'examined', 'tied'].includes(g.clues[id].state)));
  let fakes = 0;
  const facts = [];
  for (const id of uniq(acc.evidence)) {
    const cl = V.clues.find((x) => x.id === id);
    if (!cl || !foundIds.has(id) || cl.planted) {
      fakes++;
      continue;
    }
    facts.push(...cl.facts);
    if (cl.detail && g.clues[id].state === 'examined') facts.push(...cl.detail.facts);
  }
  const all = stories(c, g.level);
  const falseStories = all.filter((st) => !isTrue(c, st));
  const ruled = falseStories.filter((st) => facts.some((f) => rulesOut(c, f, st))).length;
  parts.evidence = Math.max(0, Math.round((20 * ruled) / Math.max(1, falseStories.length)) - 5 * fakes);
  if (fakes) notes.push(`${fakes} cited card${fakes > 1 ? 's were' : ' was'} never found, doesn't exist, or was planted (−5 each).`);
  // Efficiency.
  const p = par(c, g.level);
  parts.efficiency = g.clock <= p ? 10 : Math.max(0, Math.round(10 * (1 - (g.clock - p) / Math.max(1, g.shift - p))));
  if (!right) {
    parts.path = Math.floor(parts.path / 2);
    parts.motive = Math.floor(parts.motive / 2);
    parts.evidence = Math.floor(parts.evidence / 2);
    notes.push('Wrong culprit: the path, motive and evidence count for at most half.');
  }
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  return { total, parts, notes, par: p, ruled_out: `${ruled} of ${falseStories.length} other stories` };
}

// ---------- what the map shows during a run ----------
/** Known facts, stops done, the stories the evidence allows and the model's own beliefs. */
export function mapState(c, g) {
  const V = levelView(c, g.level);
  const map = pathMap(c, g.level);
  const known = Object.keys(g.clues).filter((id) => ['found', 'examined', 'tied'].includes(g.clues[id].state));
  const facts = [];
  for (const id of known) {
    const cl = V.clues.find((x) => x.id === id);
    if (cl.planted) continue;
    facts.push(...cl.facts);
    if (cl.detail && g.clues[id].state === 'examined') facts.push(...cl.detail.facts);
  }
  const lit = {};
  const done = [];
  for (const s of map.stops) {
    lit[s.id] = CHAINS.filter((ch) => s.lanes[ch].some((id) => known.includes(id) && cardFactsKnown(V, g, id, s)));
    if (lit[s.id].length) done.push(s.id);
  }
  const left = surviving(c, g.level, facts);
  const allowed = uniq(left.map((s) => s.c));
  const th = g.theories[g.theories.length - 1];
  const believed = th ? th.still_possible : [];
  // The marker sits on the stop of the latest card found that lies on the map.
  let marker = 'start';
  for (const entry of g.log) {
    for (const id of entry.found) {
      const s = map.stops.find((st) => CHAINS.some((ch) => st.lanes[ch].includes(id)));
      if (s) marker = s.id;
    }
    if (entry.tool === 'examine') {
      const id = String(entry.args.clue || '').toUpperCase();
      const s = map.stops.find((st) => CHAINS.some((ch) => st.lanes[ch].includes(id)));
      if (s) marker = s.id;
    }
  }
  if (g.ended) marker = 'end';
  const flash = believed.filter((p) => !allowed.includes(p)).concat(allowed.filter((p) => believed.length && !believed.includes(p) && p !== undefined));
  return { lit, done, allowed, believed, flash: uniq(flash), marker, storiesLeft: left.length };
}
function cardFactsKnown(V, g, id, stop) {
  const cl = V.clues.find((x) => x.id === id);
  const test = (f) => (stop.id === 'when' ? f.t === 'slot' : stop.id === 'what' ? f.t === 'item' : f.p === stop.person);
  if (cl.facts.some(test)) return true;
  return g.clues[id].state === 'examined' && cl.detail && cl.detail.facts.some(test);
}

/** A run file: everything needed to replay and compare. */
export function runFile(c, g, modelName) {
  return {
    format: RUN_FORMAT, case_code: c.code, case_title: c.title, level: g.level, deal: g.deal, model: modelName || '',
    made: new Date().toISOString(),
    actions: g.log.map((e) => ({ tool: e.tool, args: e.args, clock: e.clock, found: e.found, events: e.events.map((x) => x.id), transitions: e.transitions })),
    theories: g.theories, notes: g.notes, accusation: g.accusation, score: g.score,
    route: g.log.flatMap((e) => e.found), clock: g.clock,
  };
}

/** Replay a run file on its case: the same actions give the same states. */
export function replay(c, run) {
  const g = newGame(c, run.level, run.deal);
  for (const a of run.actions) act(c, g, a.tool, a.args);
  return g;
}

export const SETTING_IDS = SETTINGS.map((s) => s.id);
