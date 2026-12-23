/*
 * Everything a character can be: one list of settings for the page, the agent tools, the dice,
 * the description and the match score. No drawing here, so it can be tested on its own.
 */
(function () {
  'use strict';
  const PALETTE = {
    skin: ['#ffe3d0', '#f6cfae', '#e8b48c', '#d1956a', '#b0744b', '#8c5735', '#6a3f27', '#472a1b'],
    hair_color: { jet_black: '#17151a', black: '#2a2526', dark_brown: '#4a3024', brown: '#6e4630', light_brown: '#94663f', chestnut: '#8a3f22', auburn: '#a03b1f', copper: '#cf5f22', strawberry_blonde: '#e29a5c', dark_blonde: '#b98d4e', blonde: '#e0b356', light_blonde: '#f2d68a', platinum: '#f3ead0', silver: '#b9bec6', white: '#f4f4f2', pastel_pink: '#ffa9cb', rose: '#e0547f', violet: '#8a5be0', blue: '#3a78e8', teal: '#1fb0a6', green: '#45b058', red: '#dc2f38' },
    iris_color: { dark_brown: '#3b2115', brown: '#7a4522', amber: '#cf8a22', hazel: '#8d7a35', green: '#3f9a4b', gray: '#7d8c9a', blue: '#2f7bd9', light_blue: '#5cbcf0', violet: '#8a5bd9' },
    lip_color: { none: null, nude: '#c98570', rose: '#d9677a', coral: '#ee7560', red: '#d0202e', berry: '#96264f', plum: '#6f2a52', dark: '#43222b' },
    eyeshadow: { none: null, brown: '#96694c', smoky: '#4b4954', gold: '#dfa93c', rose: '#e07f96', blue: '#4f86dc', green: '#4aa877', purple: '#9465d2' },
    cloth: { charcoal: '#3b4049', black: '#1c1e23', white: '#f5f4f0', cream: '#eedfbf', navy: '#28407c', sky: '#74b6ee', burgundy: '#86263a', red: '#dc3a3a', forest: '#2c6b46', olive: '#7f7c3e', mustard: '#eeb42e', camel: '#c4915a', teal: '#1fa39b', lavender: '#b19be8', pink: '#f58fb2', gray: '#959ba4', orange: '#f5812a', lime: '#93d13c' },
    background: { studio_gray: ['#8d96a3', '#4d545f'], charcoal: ['#444953', '#1c1f25'], warm: ['#f2b98a', '#b8664a'], cool: ['#7fb2e6', '#3a5b94'], white: ['#ffffff', '#dadde2'], sunset: ['#ff9f68', '#8a4a9e'], teal: ['#5cd0c4', '#1d7580'], forest: ['#8bc48a', '#2f6650'], navy: ['#4c68b8', '#1c2a57'], rose: ['#f9b3c6', '#b8638d'], lemon: ['#ffe58a', '#eeb040'] },
    metal: { gold: '#f0bd4a', silver: '#d3d8de', rose_gold: '#eba48f', black: '#25272c' },
  };
  const hair = Object.keys(PALETTE.hair_color), cloth = Object.keys(PALETTE.cloth);
  const P = [];
  const num = (name, group, def, description, min = 0, max = 1, extra) => P.push({ name, group, type: 'number', min, max, default: def, description, ...extra });
  const pick = (name, group, options, def, description) => P.push({ name, group, type: 'enum', options, default: def, description });

  pick('head_shape', 'face', ['soft_block', 'round', 'block', 'tall', 'wide', 'egg', 'heart'], 'soft_block', 'Overall head shape.');
  num('head_width', 'face', 0.5, 'Narrow (0) to wide (1) head.');
  num('head_height', 'face', 0.5, 'Short (0) to tall (1) head.');
  num('jaw', 'face', 0.5, 'Pointed (0) to square (1) jaw.');
  num('ear_size', 'face', 0.5, 'Small (0) to big (1) ears.');
  num('age', 'face', 25, 'Age in years. Adds face lines from about 45.', 6, 90, { step: 1 });
  num('skin_tone', 'face', 0.3, 'Very light (0) to very deep (1) skin.');
  num('skin_undertone', 'face', 0, 'Cool and pink (-1) to warm and golden (1).', -1, 1);
  num('freckles', 'face', 0, 'None (0) to many (1) freckles.');
  num('blush', 'face', 0.3, 'No (0) to rosy (1) cheeks.');
  pick('face_mark', 'face', ['none', 'mole', 'scar', 'plaster', 'star', 'heart', 'stripes'], 'none', 'A mark on the cheek.');
  pick('nose', 'face', ['button', 'none', 'round', 'triangle', 'long', 'wide'], 'button', 'Nose shape.');
  num('nose_size', 'face', 0.5, 'Small (0) to big (1) nose.');

  pick('hair_style', 'hair', ['bald', 'buzz', 'crew', 'short', 'side_part', 'slick_back', 'quiff', 'textured_crop', 'spiky', 'medium', 'bob', 'shoulder', 'long', 'long_wavy', 'curly', 'afro', 'ponytail', 'pigtails', 'bun', 'braids', 'mohawk', 'undercut'], 'short', 'Hair style.');
  pick('hair_color', 'hair', hair, 'dark_brown', 'Hair colour.');
  num('hair_length', 'hair', 0.5, 'Shorter (0) to longer (1) than usual for the style.');
  num('hair_volume', 'hair', 0.5, 'Flat (0) to big (1) hair.');
  num('hair_highlights', 'hair', 0, 'No (0) to strong (1) lighter streaks.');
  pick('hair_part', 'hair', ['left', 'center', 'right'], 'left', 'Parting side.');
  pick('facial_hair', 'hair', ['none', 'stubble', 'mustache', 'handlebar', 'goatee', 'chin_strap', 'short_beard', 'full_beard', 'long_beard', 'sideburns'], 'none', 'Beard or moustache.');
  num('beard_length', 'hair', 0.4, 'Short (0) to long (1) within the style.');
  pick('beard_color', 'hair', ['match_hair', ...hair], 'match_hair', 'Beard colour.');

  pick('eye_style', 'eyes', ['round', 'oval', 'dot', 'almond', 'sparkle', 'sleepy', 'big'], 'round', 'How the eyes are drawn.');
  pick('iris_color', 'eyes', Object.keys(PALETTE.iris_color), 'brown', 'Eye colour.');
  pick('heterochromia', 'eyes', ['none', 'left_blue', 'right_green'], 'none', 'Eyes of two colours.');
  num('eye_size', 'eyes', 0.5, 'Small (0) to big (1) eyes.');
  num('eye_spacing', 'eyes', 0.5, 'Close together (0) to far apart (1).');
  num('eye_height', 'eyes', 0.5, 'Low (0) to high (1) on the face.');
  pick('lashes', 'eyes', ['none', 'short', 'long', 'winged'], 'none', 'Eyelashes and liner.');
  pick('eyeshadow', 'eyes', Object.keys(PALETTE.eyeshadow), 'none', 'Eyeshadow colour.');
  pick('brow_style', 'eyes', ['straight', 'arched', 'round', 'angled', 'worried', 'none'], 'arched', 'Eyebrow shape.');
  num('brow_thickness', 'eyes', 0.5, 'Thin (0) to thick (1) eyebrows.');
  pick('brow_color', 'eyes', ['match_hair', ...hair], 'match_hair', 'Eyebrow colour.');

  pick('mouth_style', 'mouth', ['line', 'lips', 'full_lips', 'small', 'cat', 'fangs', 'gap'], 'line', 'How the mouth is drawn.');
  num('mouth_size', 'mouth', 0.5, 'Small (0) to wide (1) mouth.');
  num('mouth_height', 'mouth', 0.5, 'Low (0) to high (1) on the face.');
  pick('lipstick', 'mouth', Object.keys(PALETTE.lip_color), 'none', 'Lip colour.');

  pick('expression', 'expression', ['neutral', 'smile', 'grin', 'laugh', 'sad', 'angry', 'surprised', 'fear', 'disgust', 'smirk', 'thinking', 'wink', 'skeptical', 'sleepy', 'kiss', 'determined', 'shy'], 'smile', 'Expression. Can change live while talking.');
  num('expression_intensity', 'expression', 0.8, 'Subtle (0) to full (1) expression.');
  num('gaze_x', 'expression', 0, 'Eyes look left (-1) to right (1).', -1, 1);
  num('gaze_y', 'expression', 0, 'Eyes look down (-1) to up (1).', -1, 1);

  pick('glasses', 'extras', ['none', 'round', 'rectangular', 'aviator', 'cat_eye', 'browline', 'rimless', 'star', 'visor'], 'none', 'Glasses.');
  num('lens_tint', 'extras', 0, 'Clear (0) to dark (1) lenses.');
  pick('hat', 'extras', ['none', 'cap', 'backwards_cap', 'beanie', 'bucket', 'top_hat', 'cowboy', 'beret', 'crown', 'party', 'headband', 'hard_hat', 'cat_ears', 'bow'], 'none', 'Hat or headwear.');
  pick('hat_color', 'extras', cloth, 'red', 'Hat colour.');
  pick('headphones', 'extras', ['none', 'over_ear', 'gaming', 'earbuds'], 'none', 'Headphones.');
  pick('earrings', 'extras', ['none', 'studs', 'small_hoops', 'large_hoops', 'pearls'], 'none', 'Earrings.');
  pick('metal', 'extras', Object.keys(PALETTE.metal), 'gold', 'Colour of glasses frames and jewellery.');

  pick('outfit', 'outfit', ['crew_neck', 'v_neck', 'turtleneck', 'scoop_neck', 'collared', 'hoodie', 'suit', 'jacket', 'overalls', 'dress', 'sporty', 'bare_shoulders'], 'crew_neck', 'Clothes.');
  pick('outfit_color', 'outfit', cloth, 'sky', 'Main colour of the clothes.');
  pick('accent_color', 'outfit', cloth, 'white', 'Second colour: shirt under a jacket, stripes, print.');
  pick('print', 'outfit', ['none', 'stripes', 'star', 'heart', 'bolt', 'dots', 'number'], 'none', 'Picture on the clothes.');
  num('build', 'outfit', 0.5, 'Slim (0) to broad (1) body.');
  pick('necklace', 'outfit', ['none', 'chain', 'pearls', 'pendant', 'scarf', 'bow_tie'], 'none', 'Something around the neck.');

  pick('background', 'scene', Object.keys(PALETTE.background), 'cool', 'Background.');
  pick('lighting', 'scene', ['studio', 'soft', 'dramatic', 'rim', 'golden_hour', 'cool', 'noir'], 'studio', 'Lighting.');
  pick('camera', 'scene', ['portrait', 'bust', 'three_quarter_left', 'three_quarter_right', 'profile_left', 'profile_right', 'closeup', 'low_angle', 'high_angle', 'back'], 'portrait', 'Camera angle.');

  const byName = Object.fromEntries(P.map((p) => [p.name, p])), groups = [...new Set(P.map((p) => p.group))];
  const defaults = () => Object.fromEntries(P.map((p) => [p.name, p.default]));
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), r2 = (v) => Math.round(v * 100) / 100, nice = (s) => String(s).replace(/_/g, ' ');

  // ---------- Dice ----------
  function rng(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r()), any = (r, list) => list[Math.floor(r() * list.length)];
  function weighted(r, table) { let x = r() * Object.values(table).reduce((a, b) => a + b, 0); for (const [k, w] of Object.entries(table)) if ((x -= w) <= 0) return k; return Object.keys(table)[0]; }
  /** A new character. only: the groups that may change. */
  function randomize(r, base, only) {
    const p = { ...base }, want = (g) => !only || only.includes(g), spread = (mid = 0.5, s = 0.18) => r2(clamp(mid + gauss(r) * s));
    // Drawn first and always, so a seed gives the same person whichever groups change.
    const long = r() < 0.5, tone = r(), age = Math.round(8 + r() ** 1.5 * 74), bright = r() < 0.16;
    if (want('face')) Object.assign(p, { head_shape: weighted(r, { soft_block: 4, round: 2, block: 1.5, tall: 1, wide: 1, egg: 1, heart: 1 }), head_width: spread(), head_height: spread(), jaw: spread(long ? 0.4 : 0.6), ear_size: spread(), age, skin_tone: r2(tone), skin_undertone: r2(clamp(gauss(r) * 0.4, -1, 1)), freckles: r() < 0.2 ? r2(r()) : 0, blush: r2(r() * 0.7), face_mark: r() < 0.12 ? any(r, byName.face_mark.options.slice(1)) : 'none', nose: any(r, byName.nose.options), nose_size: spread() });
    if (want('hair')) {
      p.hair_style = long ? weighted(r, { long: 3, long_wavy: 2, shoulder: 2, bob: 2, ponytail: 2, pigtails: 1, bun: 1.5, braids: 1, curly: 1.2, afro: 0.7, medium: 1, short: 0.4 }) : weighted(r, { short: 3, crew: 1.5, side_part: 2, textured_crop: 2, quiff: 1.5, slick_back: 1, spiky: 1.2, buzz: 1, medium: 1, curly: 1, afro: 0.7, undercut: 1, bald: 0.6, mohawk: 0.4 });
      p.hair_color = bright ? any(r, ['pastel_pink', 'rose', 'violet', 'blue', 'teal', 'green', 'red', 'platinum']) : p.age > 62 ? any(r, ['silver', 'white', 'silver']) : tone > 0.55 ? weighted(r, { jet_black: 2, black: 3, dark_brown: 2 }) : weighted(r, { black: 1.5, dark_brown: 2, brown: 2, light_brown: 1.2, chestnut: 1, auburn: 0.6, copper: 0.6, dark_blonde: 1, blonde: 1, light_blonde: 0.6 });
      Object.assign(p, { hair_length: r2(r()), hair_volume: spread(), hair_highlights: r() < 0.2 ? r2(r()) : 0, hair_part: any(r, ['left', 'center', 'right']), facial_hair: !long && p.age > 19 && r() < 0.45 ? any(r, byName.facial_hair.options.slice(1)) : 'none', beard_length: r2(r()), beard_color: 'match_hair' });
    }
    if (want('eyes')) Object.assign(p, { eye_style: any(r, byName.eye_style.options), iris_color: tone > 0.6 ? weighted(r, { dark_brown: 3, brown: 2, amber: 0.4 }) : any(r, byName.iris_color.options), heterochromia: r() < 0.03 ? any(r, ['left_blue', 'right_green']) : 'none', eye_size: spread(), eye_spacing: spread(0.5, 0.14), eye_height: spread(0.5, 0.14), lashes: long ? any(r, ['short', 'long', 'winged']) : 'none', eyeshadow: long && r() < 0.3 ? any(r, byName.eyeshadow.options.slice(1)) : 'none', brow_style: any(r, byName.brow_style.options.slice(0, 5)), brow_thickness: spread(long ? 0.35 : 0.6), brow_color: 'match_hair' });
    if (want('mouth')) Object.assign(p, { mouth_style: long ? weighted(r, { line: 1.5, lips: 3, full_lips: 1.5, small: 1, cat: 0.5 }) : weighted(r, { line: 4, lips: 1, small: 1, cat: 0.4, gap: 0.5, fangs: 0.2 }), mouth_size: spread(), mouth_height: spread(0.5, 0.12), lipstick: long && r() < 0.4 ? any(r, byName.lipstick.options.slice(1)) : 'none' });
    if (want('extras')) Object.assign(p, { glasses: r() < 0.28 ? any(r, byName.glasses.options.slice(1)) : 'none', lens_tint: r() < 0.25 ? r2(0.5 + r() * 0.5) : 0, hat: r() < 0.25 ? any(r, byName.hat.options.slice(1)) : 'none', hat_color: any(r, cloth), headphones: r() < 0.1 ? any(r, byName.headphones.options.slice(1)) : 'none', earrings: r() < (long ? 0.4 : 0.1) ? any(r, byName.earrings.options.slice(1)) : 'none', metal: any(r, byName.metal.options) });
    if (want('outfit')) Object.assign(p, { outfit: any(r, byName.outfit.options.slice(0, 11)), outfit_color: any(r, cloth), accent_color: any(r, cloth), print: r() < 0.35 ? any(r, byName.print.options.slice(1)) : 'none', build: spread(), necklace: r() < 0.18 ? any(r, byName.necklace.options.slice(1)) : 'none' });
    if (want('scene')) Object.assign(p, { background: any(r, byName.background.options), lighting: weighted(r, { studio: 4, soft: 3, golden_hour: 1, rim: 0.7, cool: 0.7 }) });
    if (want('expression')) Object.assign(p, { expression: weighted(r, { smile: 4, neutral: 1.5, grin: 2, laugh: 0.8, smirk: 1, thinking: 0.6, determined: 0.6, surprised: 0.5, wink: 0.6, shy: 0.4 }), expression_intensity: r2(0.6 + r() * 0.4) });
    return p;
  }

  // ---------- Faces made with the earlier, realistic version ----------
  const isOld = (params) => ['sex', 'ancestry_african', 'body_weight', 'hair_curl', 'brow_density', 'skin_texture'].some((k) => k in params) || Object.keys(params).some((k) => /^(head|chin|cheek|forehead|neck)_.*(scale|trans|bones|volume)/.test(k));
  /** The closest new look. Settings that kept their name pass through. */
  function upgrade(old) {
    if (!isOld(old)) return { ...old };
    const out = {}, v = (k, d = 0) => (Number.isFinite(old[k]) ? old[k] : d), half = (x) => r2(clamp(0.5 + x / 2));
    for (const [k, x] of Object.entries(old)) if (byName[k]) out[k] = x;
    const shapes = { round: v('head_round') + v('head_fat') * 0.7 + Math.max(0, v('body_weight', 0.5) - 0.6), egg: v('head_oval'), block: v('head_square'), tall: v('head_rectangular'), heart: v('head_triangular') + v('head_invertedtriangular') + v('head_diamond') }, best = Object.entries(shapes).sort((a, b) => b[1] - a[1])[0], sex = v('sex', 0.5), found = (re) => Object.entries(old).filter(([k, x]) => re.test(k) && Number.isFinite(x)).reduce((a, [, x]) => a + x, 0);
    Object.assign(out, {
      head_shape: best[1] > 0.25 ? best[0] : 'soft_block', head_width: half(v('head_scale_horiz')), head_height: half(v('head_scale_vert')), jaw: r2(clamp(0.25 + sex * 0.4 + (v('chin_width') + v('chin_bones')) * 0.2 + (v('muscle', 0.5) - 0.5) * 0.3)), ear_size: half(found(/^ear_scale$/)), nose_size: half(found(/^nose_(scale_|volume|width)/) / 3), nose: v('nose_hump') > 0.3 || v('nose_scale_vert') > 0.4 ? 'long' : v('nose_scale_horiz') > 0.4 ? 'wide' : 'button',
      eye_size: half(found(/^eye_(scale|height\d)/) / 2), mouth_size: half(v('mouth_scale_horiz')), mouth_style: old.lipstick && old.lipstick !== 'none' ? 'lips' : 'line', build: r2(clamp(0.2 + v('body_weight', 0.5) * 0.4 + sex * 0.25)),
      lashes: v('eyeliner') > 0.4 ? 'winged' : v('lash_length', 0.3) > 0.7 ? 'long' : sex < 0.4 ? 'short' : 'none', brow_style: 'arched', face_mark: v('moles') > 0.5 ? 'mole' : 'none',
    });
    if (v('hair_curl') > 0.7 && ['short', 'medium', 'shoulder', 'crew', 'textured_crop'].includes(old.hair_style)) out.hair_style = 'curly';
    if (v('hair_curl') > 0.35 && old.hair_style === 'long') out.hair_style = 'long_wavy';
    if (v('hair_gray') > 0.75) out.hair_color = 'white'; else if (v('hair_gray') > 0.45) out.hair_color = 'silver';
    if (old.heterochromia === 'sectoral') out.heterochromia = 'left_blue';
    return out;
  }

  // ---------- Words and scores ----------
  function describe(p) {
    const skin = ['very light', 'light', 'light tan', 'tan', 'brown', 'deep brown', 'very deep'][Math.min(6, Math.floor(p.skin_tone * 7))], level = (v, w) => (v < 0.33 ? w[0] : v < 0.67 ? w[1] : w[2]), has = [];
    if (p.facial_hair !== 'none') has.push(`a ${nice(p.facial_hair)}${p.beard_color !== 'match_hair' ? ` in ${nice(p.beard_color)}` : ''}`);
    if (p.glasses !== 'none') has.push(`${nice(p.glasses)} glasses${p.lens_tint > 0.5 ? ' with dark lenses' : ''}`);
    if (p.hat !== 'none') has.push(`a ${nice(p.hat_color)} ${nice(p.hat)}`);
    if (p.headphones !== 'none') has.push(`${nice(p.headphones)} headphones`);
    if (p.earrings !== 'none') has.push(`${nice(p.metal)} ${nice(p.earrings)}`);
    if (p.freckles > 0.2) has.push('freckles');
    if (p.face_mark !== 'none') has.push(`a ${nice(p.face_mark)} on the cheek`);
    if (p.lipstick !== 'none') has.push(`${p.lipstick} lipstick`);
    if (p.eyeshadow !== 'none') has.push(`${p.eyeshadow} eyeshadow`);
    if (p.necklace !== 'none') has.push(`a ${nice(p.necklace)}`);
    return [
      `A toy-style character, about ${Math.round(p.age)}, with ${/^[aeiou]/.test(p.head_shape) ? 'an' : 'a'} ${nice(p.head_shape)} head, ${level(p.jaw, ['a pointed', 'a soft', 'a square'])} jaw and ${skin} skin.`,
      p.hair_style === 'bald' ? 'No hair.' : `${nice(p.hair_color)[0].toUpperCase()}${nice(p.hair_color).slice(1)} ${nice(p.hair_style)} hair${p.hair_volume > 0.75 ? ', very full' : ''}${p.hair_highlights > 0.3 ? ', with highlights' : ''}.`,
      `${level(p.eye_size, ['Small', 'Medium', 'Big'])} ${nice(p.eye_style)} ${nice(p.iris_color)} eyes${p.heterochromia !== 'none' ? ' (one of another colour)' : ''}, ${p.brow_style === 'none' ? 'no' : `${level(p.brow_thickness, ['thin', 'medium', 'thick'])} ${p.brow_style}`} brows, ${p.nose === 'none' ? 'no nose' : `a ${level(p.nose_size, ['small', 'medium', 'big'])} ${p.nose} nose`} and a ${nice(p.mouth_style)} mouth.`,
      has.length ? `With ${has.join(', ')}.` : '',
      `Expression: ${nice(p.expression)}. Wearing ${/^[aeiou]/.test(p.outfit_color) ? 'an' : 'a'} ${nice(p.outfit_color)} ${nice(p.outfit)}${p.print !== 'none' ? ` with ${p.print === 'stripes' || p.print === 'dots' ? p.print : `a ${p.print}`} in ${nice(p.accent_color)}` : ''}, in ${nice(p.lighting)} light on a ${nice(p.background)} background.`,
    ].filter(Boolean).join(' ');
  }
  function similarity(a, b) { let s = 0, n = 0; for (const d of P) { if (d.group === 'scene') continue; s += d.type === 'number' ? 1 - Math.abs(a[d.name] - b[d.name]) / (d.max - d.min) : +(a[d.name] === b[d.name]); n++; } return s / n; }

  // ---------- Expressions: amounts from 0 to 1 that the drawn face follows ----------
  const UNITS = ['brow_raise', 'brow_inner_up', 'brow_down', 'brow_raise_left', 'eyes_wide', 'squint', 'blink_left', 'blink_right', 'smile', 'frown', 'smirk', 'mouth_open', 'mouth_round', 'teeth', 'tongue', 'blush', 'wobble'];
  const EXPRESSIONS = {
    neutral: {}, smile: { smile: 0.75, brow_raise: 0.1 }, grin: { smile: 1, teeth: 1, mouth_open: 0.25, squint: 0.15 }, laugh: { smile: 1, mouth_open: 0.9, teeth: 0.6, tongue: 0.7, blink_left: 0.85, blink_right: 0.85, brow_raise: 0.4 },
    sad: { frown: 0.9, brow_inner_up: 1, squint: 0.15 }, angry: { frown: 0.6, brow_down: 1, squint: 0.3, teeth: 0.5, mouth_open: 0.12 }, surprised: { brow_raise: 1, eyes_wide: 1, mouth_open: 0.6, mouth_round: 0.9 }, fear: { brow_inner_up: 1, eyes_wide: 0.8, frown: 0.5, wobble: 1, brow_raise: 0.3 },
    disgust: { brow_down: 0.6, squint: 0.55, frown: 0.7, tongue: 0.9, mouth_open: 0.3 }, smirk: { smirk: 1, brow_raise_left: 0.6, squint: 0.15 }, thinking: { smirk: 0.35, brow_raise_left: 0.8, brow_down: 0.15 }, wink: { smile: 0.9, blink_left: 1, brow_raise_left: 0.4 }, skeptical: { brow_raise_left: 1, frown: 0.35, squint: 0.35 },
    sleepy: { blink_left: 0.62, blink_right: 0.62, mouth_open: 0.12, mouth_round: 0.4 }, kiss: { mouth_round: 1, blink_left: 0.3, blink_right: 0.3, blush: 0.6 }, determined: { brow_down: 0.75, smile: 0.35 }, shy: { smile: 0.4, brow_inner_up: 0.6, blush: 1 },
  };
  const GAZE = { thinking: [-0.6, 0.6], shy: [0.35, -0.6], skeptical: [0.3, 0] };

  globalThis.Face = { PALETTE, P, byName, groups, defaults, rng, randomize, isOld, upgrade, describe, similarity, UNITS, EXPRESSIONS, GAZE, clamp, nice };
})();
