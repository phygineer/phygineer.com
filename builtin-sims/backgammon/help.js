/* Backgammon guide: pages for the shared guide (/kit/game-help.js), following the house rules in play:
   BackgammonHelp(() => ({ rules, length })). */
(function () {
  'use strict';
  // ---------- drawings (viewBox 0 0 200 100) ----------
  const A = '#c86a4c', B = '#3b7c6a';
  const tri = (x, up, c) => (up ? `<path d="M${x - 8} 96L${x + 8} 96L${x} 40Z" fill="${c}"/>` : `<path d="M${x - 8} 4L${x + 8} 4L${x} 60Z" fill="${c}"/>`);
  const ivory = (x, y) => `<circle cx="${x}" cy="${y}" r="7.4" fill="#a8936a"/><circle cx="${x}" cy="${y}" r="6.4" fill="#f6eedb"/><circle cx="${x}" cy="${y}" r="2.8" fill="none" stroke="#b0915c" stroke-width="1"/>`;
  const ebony = (x, y) => `<circle cx="${x}" cy="${y}" r="7.4" fill="#0b0d0e"/><circle cx="${x}" cy="${y}" r="6.4" fill="#3a4046"/><path d="M${x} ${y - 3}L${x + 3} ${y}L${x} ${y + 3}L${x - 3} ${y}Z" fill="#c6ab72"/>`;
  const stack = (x, n, up, f) => Array.from({ length: n }, (_, i) => f(x, up ? 89 - i * 14.5 : 11 + i * 14.5)).join('');
  const PIPS = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] };
  const die = (x, y, v, dim) => `<g opacity="${dim ? 0.35 : 1}"><rect x="${x - 9}" y="${y - 9}" width="18" height="18" rx="4" fill="#fff" stroke="#bba57a"/>${PIPS[v].map(([a, b]) => `<circle cx="${x + a * 4.6}" cy="${y + b * 4.6}" r="1.7" fill="#2a2421"/>`).join('')}</g>`;
  const arrow = (d) => `<path d="${d}" fill="none" stroke="#e39a1a" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="2 4"/>`;
  const head = (x, y) => `<circle cx="${x}" cy="${y}" r="3" fill="#e39a1a"/>`;
  const txt = (x, y, s, size = 9, fill = '#3a2a14') => `<text x="${x}" y="${y}" font-size="${size}" font-weight="700" text-anchor="middle" fill="${fill}" font-family="system-ui, sans-serif">${s}</text>`;
  const cross = (x, y) => `<path d="M${x - 6} ${y - 6}L${x + 6} ${y + 6}M${x + 6} ${y - 6}L${x - 6} ${y + 6}" stroke="#b3261e" stroke-width="3" stroke-linecap="round"/>`;
  const row = (n, up, x0 = 14) => Array.from({ length: n }, (_, i) => tri(x0 + i * 18, up, i % 2 ? B : A)).join('');
  const frame = (inner) => `<rect width="200" height="104" fill="#f2e6c9"/><g transform="translate(0 2)">${inner}</g>`;
  const bar = `<rect x="118" y="0" width="14" height="100" fill="#5b391f"/>`;

  const art = {
    goal: frame(`${row(6, false, 14)}${row(6, true, 14)}${bar}<rect x="138" y="0" width="62" height="100" fill="#e7d6b1"/>${stack(150, 2, true, ivory)}${stack(170, 3, true, ivory)}${stack(150, 2, false, ebony)}${stack(170, 3, false, ebony)}${txt(169, 56, 'HOME', 9)}${arrow('M100 20C130 20 120 80 150 80')}`),
    setup: frame(`${row(10, true, 14)}${stack(14, 5, true, ivory)}${stack(68, 3, true, ivory)}${stack(104, 5, true, ivory)}${txt(14, 30, '13')}${txt(68, 44, '8')}${txt(104, 30, '6')}${row(10, false, 14)}${stack(176, 2, false, ivory)}${txt(176, 50, '24')}${txt(140, 60, '2+5+3+5', 10)}${txt(140, 74, '167 pips', 10)}`),
    move: frame(`${row(9, true, 22)}${ivory(166, 89)}${arrow('M166 76C150 52 126 52 112 76')}${head(112, 78)}${arrow('M112 76C104 58 84 58 76 76')}${head(76, 78)}${die(40, 22, 5)}${die(64, 22, 3)}${txt(112, 98, '5', 8)}${txt(76, 98, '3', 8)}`),
    doubles: frame(`${row(10, true, 14)}${ivory(176, 89)}${[0, 1, 2, 3].map((i) => arrow(`M${176 - i * 36} 74C${168 - i * 36} 54 ${148 - i * 36} 54 ${140 - i * 36} 74`) + head(140 - i * 36, 76)).join('')}${die(60, 20, 2)}${die(84, 20, 2)}${die(108, 20, 2)}${die(132, 20, 2)}`),
    blocked: frame(`${row(8, true, 30)}${ivory(156, 89)}${stack(102, 2, true, ebony)}${arrow('M156 76C140 48 116 48 104 60')}${cross(104, 56)}${die(40, 22, 3)}${txt(102, 40, '2+', 10, '#b3261e')}`),
    hit: frame(`${row(7, true, 14)}${bar}${ivory(104, 89)}${ebony(50, 89)}${arrow('M104 76C92 52 64 52 52 76')}${arrow('M52 84C70 100 110 70 125 50')}${ebony(125, 44)}${txt(125, 28, 'BAR', 8, '#f2e6c9')}${die(170, 30, 3)}`),
    bar: frame(`${bar}${ebony(125, 50)}<rect x="132" y="0" width="68" height="100" fill="#f2e6c9"/>${[0, 1, 2].map((i) => tri(144 + i * 18, true, i % 2 ? B : A)).join('')}${stack(162, 2, true, ivory)}${arrow('M125 60C130 90 140 90 144 80')}${head(144, 80)}${cross(162, 58)}${row(5, true, 14)}${die(40, 22, 1)}${die(64, 22, 2)}${txt(60, 50, 'enter first', 10)}`),
    mustplay: frame(`${row(9, true, 22)}${ivory(166, 89)}${stack(94, 2, true, ebony)}${die(40, 22, 6)}${die(64, 22, 4)}${arrow('M166 76C150 48 126 48 112 76')}${head(112, 78)}${txt(112, 60, '6', 9)}${txt(150, 30, 'max dice', 10)}`),
    bearoff: frame(`${row(6, true, 14)}<rect x="122" y="0" width="78" height="100" fill="#3d2614"/>${[0, 1, 2, 3, 4].map((i) => `<rect x="140" y="${84 - i * 7}" width="44" height="6" rx="2" fill="#f6eedb" stroke="#a8936a"/>`).join('')}${stack(32, 2, true, ivory)}${stack(68, 1, true, ivory)}${arrow('M68 76C90 40 120 40 150 46')}${head(150, 46)}${die(60, 24, 6)}${txt(162, 22, 'OFF', 10, '#f2e6c9')}`),
    scoring: frame(`${txt(40, 26, '1', 26)}${txt(100, 26, '2', 26)}${txt(160, 26, '3', 26)}${txt(40, 44, 'single', 9)}${txt(100, 44, 'gammon', 9)}${txt(160, 44, 'backgammon', 9)}${[0, 1, 2].map((i) => `<rect x="${24 + i * 4}" y="${84 - i * 7}" width="32" height="6" rx="2" fill="#3a4046"/>`).join('')}${ebony(100, 76)}${ebony(160, 76)}${cross(100, 76)}${txt(160, 94, 'still in your home', 7)}`),
    cube: frame(`<rect x="76" y="26" width="48" height="48" rx="8" fill="#fbf3df" stroke="#7a6440" stroke-width="2"/>${txt(100, 58, '2', 24)}${txt(40, 56, 'take', 12, '#195c47')}${txt(160, 56, 'pass', 12, '#b3261e')}${arrow('M70 50C60 50 56 50 52 50')}${arrow('M130 50C140 50 144 50 148 50')}`),
    crawford: frame(`${txt(60, 44, '4', 30)}${txt(100, 44, '–', 30)}${txt(140, 44, '2', 30)}${txt(100, 70, 'match to 5', 10)}<rect x="84" y="76" width="32" height="20" rx="5" fill="#fbf3df" stroke="#7a6440"/>${txt(100, 90, '64', 10)}${cross(100, 86)}`),
    jacoby: frame(`<rect x="24" y="30" width="40" height="40" rx="7" fill="#fbf3df" stroke="#7a6440" stroke-width="2"/>${txt(44, 56, '64', 14)}${txt(100, 56, '→', 20)}${txt(160, 46, 'gammon', 10)}${txt(160, 64, '= 1', 16)}`),
    controls: frame(`${row(6, true, 14)}${ivory(32, 89)}<circle cx="32" cy="89" r="10" fill="none" stroke="#e39a1a" stroke-width="2" stroke-dasharray="3 2"/>${arrow('M32 76C48 50 70 50 86 70')}<circle cx="86" cy="78" r="7" fill="#e39a1a" opacity=".45"/>${['Undo', 'Swap', 'Hint', 'Done'].map((s, i) => `<rect x="${118 + (i % 2) * 40}" y="${14 + Math.floor(i / 2) * 26}" width="36" height="20" rx="5" fill="#fff" stroke="#586762"/>${txt(136 + (i % 2) * 40, 28 + Math.floor(i / 2) * 26, s, 9)}`).join('')}`),
  };

  const TEXT = {
    en: {
      title: 'How to play Backgammon',
      steps: {
        goal: ['The goal', () => 'Each player has 15 checkers. Ivory and Ebony race in opposite directions around the 24 points. Bring all your checkers into your home board (your points 1 to 6), then bear them off. The first to bear off all 15 wins.'],
        setup: ['Starting layout', () => 'From your own side: 2 checkers on your 24-point, 5 on the 13-point, 3 on the 8-point and 5 on the 6-point. That is 167 pips to travel. To start, each player rolls one die; ties roll again, and the higher roller moves first using both of those dice.'],
        move: ['Moving with the dice', () => 'Each die moves one checker that many points towards home. You can move two checkers, or one checker twice. Combined moves must land on an open point at each step. Tap a highlighted checker to see where it can go; dashed rings show combined moves.'],
        doubles: ['Doubles', () => 'Rolling the same number on both dice gives you four moves of that number. Used dice fade out so you can see what is left.'],
        blocked: ['Blocked points', () => 'A point holding two or more of your rival\'s checkers is blocked. You cannot land there, not even in the middle of a combined move.'],
        hit: ['Hitting a blot', () => 'A single checker alone on a point is a blot. Land on a rival\'s blot and it is hit: it goes to the bar in the middle and must start again.'],
        bar: ['Entering from the bar', () => 'If you have a checker on the bar, it must come back first, into your rival\'s home board: a 1 enters on your 24-point, a 6 on your 19-point. If every entry point you rolled is blocked, you cannot move and the turn passes.'],
        mustplay: ['Use every die you can', () => 'You must use both dice whenever that is possible, all four with doubles. If only one die can be played, you must play the larger one when it can be played. Moves that break this are not offered, and the game tells you why.'],
        bearoff: ['Bearing off', () => 'Once all 15 checkers are in your home board, remove them with exact rolls: a 4 bears off from your 4-point. A larger number can bear off from your highest point only when nothing sits above it. If a checker is hit, it must come home again before you can carry on.'],
        scoring: ['Scoring', (c) => `Win normally for 1 point. If the loser has borne off none, it is a gammon: 2 points. If the loser also still has a checker on the bar or in your home board, it is a backgammon: 3 points.${c.rules.cube ? ' All of these are multiplied by the doubling cube.' : ''}${c.length ? (c.length === 1 ? ' This is a single game.' : ` The first to ${c.length} points wins the match.`) : ' In money play every game adds to the running score.'}`],
        cube: ['The doubling cube', () => 'Before rolling, you may offer to double the stakes if the cube is in the middle or yours. Your rival either takes, then owns the cube and plays on for twice as much, or passes and loses the current value at once.'],
        crawford: ['Crawford rule', () => 'In a match, the game right after someone first reaches one point short of winning is the Crawford game: nobody may double in it. Doubling returns in later games.'],
        jacoby: ['Jacoby rule', () => 'In money play, gammons and backgammons count only as a single game unless the cube has been turned. This stops long games played only for a gammon.'],
        controls: ['Controls', () => 'Tap or drag a glowing checker, then tap or drop it on a marked point. Tap a selected checker again to play the first die. Undo takes back moves until you press Done; Swap changes which die is used first; Hint suggests a turn. Keys: Space roll, D double, U undo, S swap, H hint, Enter done.'],
      },
    },
    hi: {
      title: 'बैकगैमन कैसे खेलें',
      steps: {
        goal: ['लक्ष्य', () => 'हर खिलाड़ी के पास 15 गोटियाँ होती हैं। आइवरी और एबनी 24 खानों (पॉइंट) पर उलटी दिशाओं में दौड़ते हैं। अपनी सारी गोटियाँ अपने घर (अपने पॉइंट 1 से 6) में लाएँ और फिर उन्हें बाहर निकालें। जो पहले सभी 15 गोटियाँ निकाल ले, वह जीतता है।'],
        setup: ['शुरुआती जमावट', () => 'अपनी तरफ़ से गिनें: 24वें पॉइंट पर 2, 13वें पर 5, 8वें पर 3 और 6ठे पर 5 गोटियाँ। कुल 167 पिप का सफ़र। शुरुआत में हर खिलाड़ी एक पासा फेंकता है; बराबर आने पर फिर से, और बड़ा अंक लाने वाला उन्हीं दोनों पासों से पहली चाल चलता है।'],
        move: ['पासों से चलना', () => 'हर पासा एक गोटी को उतने खाने घर की ओर बढ़ाता है। आप दो गोटियाँ चला सकते हैं, या एक ही गोटी को दो बार। जुड़ी हुई चाल में हर पड़ाव खुला होना चाहिए। चमकती गोटी पर टैप करें; टूटी रेखा वाले घेरे जुड़ी चालें दिखाते हैं।'],
        doubles: ['जोड़ा (डबल)', () => 'दोनों पासों पर एक ही अंक आए तो उस अंक की चार चालें मिलती हैं। इस्तेमाल हुए पासे फीके हो जाते हैं।'],
        blocked: ['बंद पॉइंट', () => 'जिस पॉइंट पर विरोधी की दो या ज़्यादा गोटियाँ हों, वह बंद है। आप वहाँ नहीं रुक सकते, जुड़ी चाल के बीच में भी नहीं।'],
        hit: ['अकेली गोटी मारना', () => 'किसी पॉइंट पर अकेली गोटी "ब्लॉट" कहलाती है। विरोधी की अकेली गोटी पर पहुँचें तो वह मारी जाती है: बीच की पट्टी (बार) पर जाती है और फिर से शुरू करती है।'],
        bar: ['बार से अंदर आना', () => 'अगर आपकी गोटी बार पर है, तो पहले उसे विरोधी के घर में वापस लाना होगा: 1 आने पर आपके 24वें पॉइंट पर, 6 आने पर 19वें पर। अगर सारे रास्ते बंद हों, तो आप चल नहीं सकते और बारी चली जाती है।'],
        mustplay: ['हर संभव पासा चलें', () => 'जब संभव हो, दोनों पासे चलना ज़रूरी है, जोड़े में चारों। अगर केवल एक पासा चल सकता है, तो बड़ा पासा चलना होगा (अगर वह चल सके)। इस नियम को तोड़ने वाली चालें नहीं दी जातीं, और खेल कारण बताता है।'],
        bearoff: ['गोटियाँ बाहर निकालना', () => 'जब सभी 15 गोटियाँ घर में हों, तो ठीक अंक से उन्हें निकालें: 4 आने पर 4थे पॉइंट से। बड़ा अंक सबसे ऊँचे पॉइंट से तभी निकाल सकता है जब उससे ऊपर कोई गोटी न हो। अगर कोई गोटी मारी जाए, तो उसे घर लौटने तक निकालना रुक जाता है।'],
        scoring: ['अंक', (c) => `साधारण जीत पर 1 अंक। अगर हारने वाले ने एक भी गोटी नहीं निकाली, तो गैमन: 2 अंक। अगर उसकी कोई गोटी बार पर या आपके घर में भी हो, तो बैकगैमन: 3 अंक।${c.rules.cube ? ' इन सबको डबलिंग क्यूब के मान से गुणा किया जाता है।' : ''}${c.length ? (c.length === 1 ? ' यह एक ही खेल है।' : ` पहले ${c.length} अंक पाने वाला मैच जीतता है।`) : ' मनी प्ले में हर खेल का स्कोर जुड़ता जाता है।'}`],
        cube: ['डबलिंग क्यूब', () => 'पासा फेंकने से पहले, अगर क्यूब बीच में है या आपका है, तो आप दाँव दोगुना करने का प्रस्ताव दे सकते हैं। विरोधी या तो स्वीकार करता है (टेक) और क्यूब का मालिक बनकर दोगुने पर खेलता है, या मना करता है (पास) और मौजूदा मान तुरंत हार जाता है।'],
        crawford: ['क्रॉफ़र्ड नियम', () => 'मैच में, जब कोई खिलाड़ी पहली बार जीत से एक अंक दूर पहुँचे, तो अगला खेल क्रॉफ़र्ड खेल होता है: उसमें कोई डबल नहीं कर सकता। बाद के खेलों में डबल फिर से चालू हो जाता है।'],
        jacoby: ['जैकोबी नियम', () => 'मनी प्ले में, जब तक क्यूब घुमाया न गया हो, गैमन और बैकगैमन केवल साधारण जीत गिने जाते हैं।'],
        controls: ['नियंत्रण', () => 'चमकती गोटी पर टैप करें या उसे खींचें, फिर निशान वाले पॉइंट पर टैप करें या छोड़ें। चुनी हुई गोटी पर दोबारा टैप करने से पहला पासा चलता है। "Done" दबाने तक Undo चालें वापस लेता है; Swap पासों का क्रम बदलता है; Hint सुझाव देता है। कुंजियाँ: Space पासा, D डबल, U वापस, S बदलें, H सुझाव, Enter पूरा।'],
      },
    },
  };

  function pages(lang, c) {
    const r = c.rules || {};
    const keys = ['goal', 'setup', 'move', 'doubles', 'blocked', 'hit', 'bar', 'mustplay', 'bearoff', 'scoring'];
    if (r.cube) keys.push('cube');
    if (r.cube && r.crawford && c.length > 1) keys.push('crawford');
    if (r.cube && r.jacoby && c.length === 0) keys.push('jacoby');
    keys.push('controls');
    const t = TEXT[lang];
    return keys.map((k) => ({ art: art[k], title: t.steps[k][0], text: t.steps[k][1](c) }));
  }

  window.BackgammonHelp = (getCtx) => ({
    en: { title: TEXT.en.title, steps: () => pages('en', getCtx()) },
    hi: { title: TEXT.hi.title, steps: () => pages('hi', getCtx()) },
  });
})();
