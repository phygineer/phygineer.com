// Parameter schema: one source of truth for the UI, the agent API, randomization, descriptions
// and scoring. Shape parameters are generated from MakeHuman's modifier list.

export const PALETTE = {
  hair_color: {
    jet_black: '#0d0b0a', black: '#1c1714', dark_brown: '#2f2016', brown: '#4a3121', light_brown: '#6e4c31',
    chestnut: '#6b3420', auburn: '#7d2f1b', copper: '#a2471f', strawberry_blonde: '#b8774b', dark_blonde: '#8f6b43',
    blonde: '#b89062', light_blonde: '#d8bf90', platinum: '#e6dcc6', silver: '#b9b9b6', white: '#e9e7e2',
    pastel_pink: '#e7a3bf', rose: '#c2557e', violet: '#6c4aa8', blue: '#2f5fb8', teal: '#1f8a87', green: '#3a8f4c', red: '#b5222a',
  },
  iris_color: {
    dark_brown: ['#2a160c', '#4a2a14'], brown: ['#4a2a14', '#7a4a22'], amber: ['#7a4a10', '#c08a2a'],
    hazel: ['#4d4020', '#8a7a3a'], green: ['#2f5a2a', '#6f9a4f'], gray: ['#4f5a64', '#9aa6b0'],
    blue: ['#1f4a7a', '#6a9ad0'], light_blue: ['#4a7aa8', '#a8cbe8'], violet: ['#4a3a7a', '#8a7ac0'],
  },
  lip_color: {
    none: null, nude: '#b9806e', rose: '#b85f6a', coral: '#d0645a', red: '#a3141f', berry: '#76203a', plum: '#57203a', dark: '#3a1c22',
  },
  eyeshadow: {
    none: null, brown: '#6b4a38', smoky: '#2a2a30', gold: '#b08a40', rose: '#b06a7a', blue: '#4a6aa0', green: '#4a7a5a', purple: '#6a4a8a',
  },
  outfit_color: {
    charcoal: '#2a2d33', black: '#111214', white: '#e8e6e1', cream: '#ddd3bf', navy: '#1e2d52', sky: '#7aa6d6',
    burgundy: '#5e1a26', red: '#a52a2a', forest: '#24432f', olive: '#5c5a33', mustard: '#b88a2a', camel: '#a5794c',
    teal: '#1f6b6b', lavender: '#9b8ac4', pink: '#d58aa0', gray: '#7a7d82',
  },
  background: {
    studio_gray: ['#5a5f66', '#23262b'], charcoal: ['#2b2e33', '#0d0e10'], warm: ['#8a6a55', '#2e221c'],
    cool: ['#4a6078', '#18202a'], white: ['#f2f1ee', '#c9c7c2'], sunset: ['#c0683f', '#3a1f45'],
    teal: ['#2f7a7a', '#0f2a2c'], forest: ['#4c6a4a', '#16201a'], navy: ['#2c3e66', '#0b1020'], rose: ['#b07a86', '#3a2028'],
  },
};

export const HAIR_STYLES = [
  'bald', 'buzz', 'crew', 'short', 'side_part', 'slick_back', 'quiff', 'textured_crop', 'medium',
  'shoulder', 'bob', 'long', 'long_wavy', 'curly', 'afro', 'ponytail', 'bun', 'mohawk', 'undercut',
];
export const FACIAL_HAIR = ['none', 'stubble', 'mustache', 'goatee', 'chin_strap', 'short_beard', 'full_beard', 'long_beard', 'sideburns'];
export const EXPRESSIONS = [
  'neutral', 'smile', 'grin', 'laugh', 'sad', 'angry', 'surprised', 'fear', 'disgust', 'smirk',
  'thinking', 'wink', 'skeptical', 'sleepy', 'kiss', 'determined', 'shy',
];
export const GLASSES = ['none', 'round', 'rectangular', 'aviator', 'cat_eye', 'browline', 'rimless'];
export const OUTFITS = ['crew_neck', 'v_neck', 'turtleneck', 'scoop_neck', 'collared', 'bare_shoulders'];
export const LIGHTING = ['studio', 'soft', 'dramatic', 'rim', 'golden_hour', 'cool', 'noir'];
export const CAMERAS = ['portrait', 'three_quarter_left', 'three_quarter_right', 'profile_left', 'profile_right', 'closeup', 'low_angle', 'high_angle'];

const SYMMETRIC = ['eyes', 'ears', 'cheek'];

/** Friendly description of a MakeHuman modifier pole. */
const POLE = {
  decr: 'smaller', incr: 'larger', in: 'inward', out: 'outward', down: 'down', up: 'up', backward: 'back', forward: 'forward',
  concave: 'concave', convex: 'convex', compress: 'compressed', uncompress: 'uncompressed', pointed: 'pointed',
  triangle: 'triangular', square: 'square', round: 'round',
};

export function buildSchema(manifest) {
  const P = [];
  const num = (name, group, def, description, min = 0, max = 1, extra = {}) => P.push({ name, group, type: 'number', min, max, default: def, description, ...extra });
  const pick = (name, group, options, def, description, extra = {}) => P.push({ name, group, type: 'enum', options, default: def, description, ...extra });

  // Identity (MakeHuman macro modifiers)
  num('sex', 'identity', 0.5, 'Female (0) to male (1) facial structure; MakeHuman gender macro.');
  num('age', 'identity', 30, 'Age in years (18-90). Drives skull, skin and soft-tissue changes.', 18, 90, { step: 1 });
  num('ancestry_african', 'identity', 0.33, 'Blend weight of MakeHuman\'s African macro targets (weights are normalized).');
  num('ancestry_east_asian', 'identity', 0.33, 'Blend weight of MakeHuman\'s Asian macro targets (weights are normalized).');
  num('ancestry_european', 'identity', 0.34, 'Blend weight of MakeHuman\'s Caucasian macro targets (weights are normalized).');
  num('body_weight', 'identity', 0.5, 'Lean (0) to heavy (1): face fullness, jowls, neck.');
  num('muscle', 'identity', 0.5, 'Low (0) to high (1) muscle tone: jaw and neck definition.');

  // Shape modifiers
  const shapeMods = [];
  const seen = new Set();
  for (const m of manifest.modifiers) {
    const side = SYMMETRIC.includes(m.group) ? m.target.match(/^([lr])-/)?.[1] : null;
    const base = side ? m.target.slice(2) : m.target;
    const poles = m.min ? `${m.min}_${m.max}` : '';
    let key = base.replace(/-/g, '_');
    if (m.min && !(m.min === 'decr' && m.max === 'incr')) key += `_${poles}`;
    if (!key.startsWith(m.group.replace(/s$/, '')) && !key.startsWith(m.group)) key = `${m.group.replace(/s$/, '')}_${key}`;
    if (!seen.has(key)) {
      seen.add(key);
      const desc = m.min ? `${POLE[m.min] || m.min} (-1) to ${POLE[m.max] || m.max} (+1)` : 'off (0) to full (1)';
      num(key, `shape_${m.group}`, 0, `${base.replace(/-/g, ' ')}: ${desc}.`, m.min ? -1 : 0, 1, { step: 0.01, shape: true });
      shapeMods.push({ key, mods: [] });
    }
    shapeMods.find((s) => s.key === key).mods.push(m);
  }

  // Skin
  num('skin_tone', 'skin', 0.45, 'Very light (0) to very deep (1) skin.');
  num('skin_undertone', 'skin', 0, 'Cool/pink (-1) to warm/golden (+1) undertone.', -1, 1);
  num('skin_shine', 'skin', 0.35, 'Matte (0) to dewy/oily (1).');
  num('freckles', 'skin', 0, 'None (0) to dense (1) freckles.');
  num('blush', 'skin', 0.25, 'No (0) to strong (1) flush on cheeks, nose and ears.');
  num('wrinkles', 'skin', 0, 'Extra wrinkle depth on top of what age adds (0-1).');
  num('moles', 'skin', 0.15, 'None (0) to several (1) small moles.');
  num('skin_texture', 'skin', 0.5, 'Smooth/airbrushed (0) to detailed pores (1).');

  // Eyes
  pick('iris_color', 'eyes', Object.keys(PALETTE.iris_color), 'brown', 'Iris colour.');
  pick('heterochromia', 'eyes', ['none', 'left_blue', 'right_green', 'sectoral'], 'none', 'Different-coloured eyes.');
  num('pupil_size', 'eyes', 0.4, 'Constricted (0) to dilated (1) pupils.');
  num('eye_wetness', 'eyes', 0.6, 'Dry (0) to glossy (1) eyes.');
  num('lash_length', 'eyes', 0.5, 'Short (0) to long (1) eyelashes.');
  num('lash_density', 'eyes', 0.6, 'Sparse (0) to full (1) eyelashes.');

  // Brows
  num('brow_thickness', 'brows', 0.5, 'Thin (0) to bushy (1) eyebrows.');
  num('brow_density', 'brows', 0.6, 'Sparse (0) to dense (1) eyebrows.');
  pick('brow_color', 'brows', ['match_hair', ...Object.keys(PALETTE.hair_color)], 'match_hair', 'Eyebrow colour.');

  // Hair
  pick('hair_style', 'hair', HAIR_STYLES, 'short', 'Hair style.');
  pick('hair_color', 'hair', Object.keys(PALETTE.hair_color), 'dark_brown', 'Hair colour.');
  num('hair_length', 'hair', 0.5, 'Shorter (0) to longer (1) than the style default.');
  num('hair_volume', 'hair', 0.5, 'Flat (0) to voluminous (1).');
  num('hair_curl', 'hair', 0.15, 'Straight (0) to tightly curled (1).');
  num('hair_gray', 'hair', 0, 'Fraction of gray strands (0-1).');
  num('hairline', 'hair', 0.2, 'Low/full (0) to receding (1) hairline.');
  pick('hair_part', 'hair', ['left', 'center', 'right'], 'left', 'Parting side.');
  num('hair_highlights', 'hair', 0, 'No (0) to strong (1) sun-lightened streaks.');

  // Facial hair
  pick('facial_hair', 'facial_hair', FACIAL_HAIR, 'none', 'Facial hair style.');
  num('beard_length', 'facial_hair', 0.4, 'Short (0) to long (1) within the style.');
  num('beard_density', 'facial_hair', 0.7, 'Patchy (0) to full (1).');
  pick('beard_color', 'facial_hair', ['match_hair', ...Object.keys(PALETTE.hair_color)], 'match_hair', 'Facial hair colour.');

  // Makeup
  pick('lipstick', 'makeup', Object.keys(PALETTE.lip_color), 'none', 'Lip colour.');
  num('lipstick_gloss', 'makeup', 0.3, 'Matte (0) to glossy (1) lips.');
  pick('eyeshadow', 'makeup', Object.keys(PALETTE.eyeshadow), 'none', 'Eyeshadow colour.');
  num('eyeliner', 'makeup', 0, 'No (0) to bold (1) eyeliner.');

  // Expression
  pick('expression', 'expression', EXPRESSIONS, 'neutral', 'Facial expression preset. Cheap to change live while talking.');
  num('expression_intensity', 'expression', 0.8, 'Subtle (0) to full (1) expression.');
  num('gaze_x', 'expression', 0, 'Eyes look left (-1) to right (+1).', -1, 1);
  num('gaze_y', 'expression', 0, 'Eyes look down (-1) to up (+1).', -1, 1);

  // Accessories
  pick('glasses', 'accessories', GLASSES, 'none', 'Eyewear.');
  num('lens_tint', 'accessories', 0, 'Clear (0) to dark sunglasses (1).');
  pick('earrings', 'accessories', ['none', 'studs', 'small_hoops', 'large_hoops', 'pearls'], 'none', 'Earrings.');
  pick('metal', 'accessories', ['gold', 'silver', 'rose_gold', 'black'], 'gold', 'Metal finish for glasses and jewellery.');

  // Outfit & scene
  pick('outfit', 'outfit', OUTFITS, 'crew_neck', 'Top / neckline.');
  pick('outfit_color', 'outfit', Object.keys(PALETTE.outfit_color), 'charcoal', 'Top colour.');
  pick('background', 'scene', Object.keys(PALETTE.background), 'studio_gray', 'Portrait background.');
  pick('lighting', 'scene', LIGHTING, 'studio', 'Lighting setup.');
  pick('camera', 'scene', CAMERAS, 'portrait', 'Camera angle.');

  return { P, shapeMods, byName: Object.fromEntries(P.map((p) => [p.name, p])), groups: [...new Set(P.map((p) => p.group))] };
}

export const defaultsOf = (schema) => Object.fromEntries(schema.P.map((p) => [p.name, p.default]));

/* ---------------- seeded randomness ---------------- */

export function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const r2 = (v) => Math.round(v * 100) / 100;
function gauss(rng) {
  let u = 0;
  while (!u) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}
const pickOf = (rng, list) => list[Math.floor(rng() * list.length)];
const weighted = (rng, table) => {
  const total = Object.values(table).reduce((a, b) => a + b, 0);
  let x = rng() * total;
  for (const [k, w] of Object.entries(table)) if ((x -= w) <= 0) return k;
  return Object.keys(table)[0];
};

/** A plausible random person. groups limits which groups change. */
export function randomParams(schema, rng, base, groups) {
  const p = { ...base };
  const want = (g) => !groups || groups.includes(g) || (groups.includes('shape') && g.startsWith('shape_'));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  if (want('identity')) {
    p.sex = r2(rng() < 0.5 ? clamp(0.05 + rng() * 0.25, 0, 1) : clamp(0.7 + rng() * 0.3, 0, 1));
    p.age = Math.round(18 + (rng() ** 1.4) * 64);
    const a = [rng() ** 2, rng() ** 2, rng() ** 2];
    const dom = Math.floor(rng() * 3);
    a[dom] += 1.2;
    const s = a[0] + a[1] + a[2];
    [p.ancestry_african, p.ancestry_east_asian, p.ancestry_european] = a.map((v) => r2(v / s));
    p.body_weight = r2(clamp(0.5 + gauss(rng) * 0.18, 0, 1));
    p.muscle = r2(clamp(0.5 + gauss(rng) * 0.15, 0, 1));
  }
  for (const d of schema.P) {
    if (!d.shape || !want(d.group)) continue;
    p[d.name] = rng() < 0.55 ? 0 : r2(clamp(gauss(rng) * (d.min < 0 ? 0.3 : 0.25) + (d.min < 0 ? 0 : 0.15), d.min, d.max));
  }
  const male = p.sex > 0.5;
  if (want('skin')) {
    const anc = p.ancestry_african * 0.85 + p.ancestry_east_asian * 0.3 + p.ancestry_european * 0.12;
    p.skin_tone = r2(clamp(anc + gauss(rng) * 0.08, 0, 1));
    p.skin_undertone = r2(clamp(gauss(rng) * 0.4, -1, 1));
    p.skin_shine = r2(0.2 + rng() * 0.4);
    p.freckles = r2(p.skin_tone < 0.3 && rng() < 0.3 ? rng() * 0.8 : 0);
    p.blush = r2(rng() * 0.45);
    p.wrinkles = r2(rng() * 0.3);
    p.moles = r2(rng() * 0.4);
    p.skin_texture = r2(0.35 + rng() * 0.4);
  }
  if (want('eyes')) {
    const dark = p.ancestry_african + p.ancestry_east_asian;
    p.iris_color = rng() < dark * 0.85 ? weighted(rng, { dark_brown: 3, brown: 2, amber: 0.3 }) : weighted(rng, { brown: 2, hazel: 1.2, green: 0.8, blue: 1.5, light_blue: 0.6, gray: 0.6, amber: 0.3 });
    p.heterochromia = rng() < 0.03 ? pickOf(rng, ['left_blue', 'right_green', 'sectoral']) : 'none';
    p.pupil_size = r2(0.3 + rng() * 0.3);
    p.eye_wetness = r2(0.4 + rng() * 0.5);
    p.lash_length = r2(male ? 0.25 + rng() * 0.35 : 0.45 + rng() * 0.5);
    p.lash_density = r2(0.4 + rng() * 0.5);
  }
  if (want('hair')) {
    p.hair_style = male
      ? weighted(rng, { short: 3, crew: 2, side_part: 2, textured_crop: 2, quiff: 1.2, slick_back: 1, buzz: 1.2, medium: 1, curly: 1, afro: 0.6, undercut: 1, bald: 0.8, long: 0.4, bun: 0.3, mohawk: 0.15 })
      : weighted(rng, { long: 3, long_wavy: 2, shoulder: 2, bob: 1.5, ponytail: 1.5, bun: 1, curly: 1.2, medium: 1, afro: 0.6, short: 0.6, side_part: 0.4, buzz: 0.15 });
    const darkHair = p.ancestry_african + p.ancestry_east_asian;
    p.hair_color = rng() < 0.06 ? pickOf(rng, ['pastel_pink', 'rose', 'violet', 'blue', 'teal', 'green', 'red', 'platinum'])
      : rng() < darkHair ? weighted(rng, { jet_black: 2, black: 3, dark_brown: 1.5 })
        : weighted(rng, { dark_brown: 2, brown: 2, light_brown: 1.2, chestnut: 1, auburn: 0.5, copper: 0.3, strawberry_blonde: 0.2, dark_blonde: 1, blonde: 0.8, light_blonde: 0.4 });
    p.hair_length = r2(rng());
    p.hair_volume = r2(0.3 + rng() * 0.5);
    p.hair_curl = r2(p.hair_style === 'curly' || p.hair_style === 'afro' ? 0.7 + rng() * 0.3 : p.ancestry_african > 0.5 ? 0.5 + rng() * 0.5 : rng() * 0.35);
    p.hair_gray = r2(clamp((p.age - 38) / 40 + gauss(rng) * 0.12, 0, 1));
    p.hairline = r2(male ? clamp((p.age - 22) / 60 + rng() * 0.35, 0, 1) : rng() * 0.15);
    p.hair_part = pickOf(rng, ['left', 'center', 'right']);
    p.hair_highlights = r2(rng() < 0.25 ? rng() * 0.7 : 0);
  }
  if (want('brows')) {
    p.brow_thickness = r2(male ? 0.45 + rng() * 0.5 : 0.2 + rng() * 0.5);
    p.brow_density = r2(0.4 + rng() * 0.5);
    p.brow_color = 'match_hair';
  }
  if (want('facial_hair')) {
    p.facial_hair = male && rng() < 0.55 ? weighted(rng, { stubble: 3, short_beard: 2, full_beard: 1.5, goatee: 1, mustache: 0.6, chin_strap: 0.4, long_beard: 0.4, sideburns: 0.3 }) : 'none';
    p.beard_length = r2(rng());
    p.beard_density = r2(0.5 + rng() * 0.5);
    p.beard_color = 'match_hair';
  }
  if (want('makeup')) {
    const mk = !male && rng() < 0.55;
    p.lipstick = mk ? pickOf(rng, ['nude', 'rose', 'coral', 'red', 'berry', 'plum']) : 'none';
    p.lipstick_gloss = r2(rng() * 0.7);
    p.eyeshadow = mk && rng() < 0.6 ? pickOf(rng, ['brown', 'smoky', 'gold', 'rose', 'purple']) : 'none';
    p.eyeliner = r2(mk && rng() < 0.5 ? rng() * 0.8 : 0);
  }
  if (want('accessories')) {
    p.glasses = rng() < 0.3 ? pickOf(rng, GLASSES.slice(1)) : 'none';
    p.lens_tint = r2(p.glasses !== 'none' && rng() < 0.2 ? 0.6 + rng() * 0.4 : 0);
    p.earrings = rng() < (male ? 0.1 : 0.5) ? pickOf(rng, ['studs', 'small_hoops', 'large_hoops', 'pearls']) : 'none';
    p.metal = pickOf(rng, ['gold', 'silver', 'rose_gold', 'black']);
  }
  if (want('outfit')) {
    p.outfit = pickOf(rng, OUTFITS.slice(0, 5));
    p.outfit_color = pickOf(rng, Object.keys(PALETTE.outfit_color));
  }
  if (want('scene')) {
    p.background = pickOf(rng, Object.keys(PALETTE.background));
    p.lighting = weighted(rng, { studio: 3, soft: 2, dramatic: 1, rim: 1, golden_hour: 1, cool: 1 });
  }
  if (want('expression')) {
    p.expression = weighted(rng, { neutral: 3, smile: 2, grin: 0.6, thinking: 0.6, smirk: 0.6, determined: 0.5, surprised: 0.3, skeptical: 0.4, shy: 0.4 });
    p.expression_intensity = r2(0.5 + rng() * 0.5);
  }
  return p;
}

/* ---------------- description ---------------- */

const lvl = (v, w) => (v < 0.33 ? w[0] : v < 0.67 ? w[1] : w[2]);
const nice = (s) => s.replace(/_/g, ' ');

export function describe(schema, p) {
  const sexWord = p.sex < 0.3 ? 'feminine' : p.sex > 0.7 ? 'masculine' : 'androgynous';
  const anc = [['African', p.ancestry_african], ['East Asian', p.ancestry_east_asian], ['European', p.ancestry_european]].sort((a, b) => b[1] - a[1]);
  const ancWord = anc[0][1] > 0.7 ? `${anc[0][0]}` : `mixed ${anc[0][0]} and ${anc[1][0]}`;
  const skinWord = p.skin_tone < 0.15 ? 'very fair' : p.skin_tone < 0.3 ? 'fair' : p.skin_tone < 0.45 ? 'light' : p.skin_tone < 0.6 ? 'medium' : p.skin_tone < 0.75 ? 'tan-brown' : p.skin_tone < 0.88 ? 'deep brown' : 'very deep';
  const shapeNotes = schema.P.filter((d) => d.shape && Math.abs(p[d.name]) >= 0.45)
    .sort((a, b) => Math.abs(p[b.name]) - Math.abs(p[a.name]))
    .slice(0, 6)
    .map((d) => {
      const m = d.description.match(/^(.*?):\s*(.*?) \(-1\) to (.*?) \(\+1\)/);
      if (m) return `${m[1]} ${p[d.name] < 0 ? m[2] : m[3]}`;
      return d.description.split(':')[0];
    });
  const hair = p.hair_style === 'bald' ? 'bald' : `${nice(p.hair_color)} ${nice(p.hair_style)} hair${p.hair_curl > 0.6 ? ', curly' : p.hair_curl > 0.3 ? ', wavy' : ''}${p.hair_gray > 0.35 ? `, ${lvl(p.hair_gray, ['', 'graying', 'mostly gray'])}` : ''}`;
  const extras = [];
  if (p.facial_hair !== 'none') extras.push(nice(p.facial_hair));
  if (p.glasses !== 'none') extras.push(`${nice(p.glasses)} glasses${p.lens_tint > 0.5 ? ' (tinted)' : ''}`);
  if (p.earrings !== 'none') extras.push(`${nice(p.metal)} ${nice(p.earrings)}`);
  if (p.freckles > 0.2) extras.push('freckles');
  if (p.lipstick !== 'none') extras.push(`${p.lipstick} lipstick`);
  if (p.eyeshadow !== 'none') extras.push(`${p.eyeshadow} eyeshadow`);
  if (p.heterochromia !== 'none') extras.push('heterochromia');
  return [
    `A realistic ${sexWord} ${ancWord}-featured face, about ${Math.round(p.age)} years old, with ${skinWord} skin (${p.skin_undertone > 0.3 ? 'warm' : p.skin_undertone < -0.3 ? 'cool' : 'neutral'} undertone)${p.body_weight > 0.7 ? ' and a full face' : p.body_weight < 0.3 ? ' and a lean face' : ''}.`,
    `${hair.charAt(0).toUpperCase()}${hair.slice(1)}; ${nice(p.iris_color)} eyes; ${lvl(p.brow_thickness, ['thin', 'medium', 'thick'])} brows.`,
    shapeNotes.length ? `Distinctive features: ${shapeNotes.join(', ')}.` : 'Balanced, average proportions.',
    extras.length ? `With ${extras.join(', ')}.` : '',
    `Expression: ${nice(p.expression)}. Wearing a ${nice(p.outfit_color)} ${nice(p.outfit)} top; ${nice(p.lighting)} lighting on a ${nice(p.background)} background.`,
  ].filter(Boolean).join(' ');
}

export function similarity(schema, a, b) {
  let s = 0;
  let n = 0;
  for (const d of schema.P) {
    if (d.group === 'scene') continue;
    const w = d.shape ? 0.5 : 1;
    s += w * (d.type === 'number' ? 1 - Math.abs(a[d.name] - b[d.name]) / (d.max - d.min) : a[d.name] === b[d.name] ? 1 : 0);
    n += w;
  }
  return s / n;
}
