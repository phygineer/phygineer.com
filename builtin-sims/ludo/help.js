/* The Ludo guide. Pages follow the house rules in play. */
window.LudoHelp = (rules) => {
  const R = '#ff4d5e', G = '#22d47b', Y = '#ffc83d', B = '#3b8bff';
  const cell = (x, y, fill = '#e9edf3') => `<rect x="${x}" y="${y}" width="20" height="20" rx="3" fill="${fill}"/>`;
  const row = (x, y, n, fill) => Array.from({ length: n }, (_, i) => cell(x + i * 22, y, fill)).join('');
  const pawn = (x, y, c) => `<circle cx="${x}" cy="${y}" r="8" fill="${c}" stroke="#fff" stroke-width="1.6"/>`;
  const arrow = (d) => `<path d="${d}" fill="none" stroke="#ffd65c" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="1 5"/>`;
  const die = (x, y, n) => {
    const at = { 1: [[0, 0]], 3: [[-1, -1], [0, 0], [1, 1]], 6: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]] }[n];
    return `<rect x="${x}" y="${y}" width="34" height="34" rx="8" fill="#fff"/>${at.map(([a, b]) => `<circle cx="${x + 17 + a * 9}" cy="${y + 17 + b * 9}" r="3.2" fill="#26241f"/>`).join('')}`;
  };
  const star = (x, y) => `<path transform="translate(${x} ${y}) scale(.75)" d="M0-9 2.6-3 9-2.6 4 1.6 5.7 8 0 4.5-5.7 8-4 1.6-9-2.6-2.6-3Z" fill="#8a94a6"/>`;
  const art = {
    goal: `${[[R, 40, 12], [G, 120, 12], [Y, 120, 62], [B, 40, 62]].map(([c, x, y]) => `<rect x="${x}" y="${y}" width="40" height="30" rx="7" fill="${c}"/>${pawn(x + 13, y + 15, c)}${pawn(x + 28, y + 15, c)}`).join('')}<circle cx="100" cy="52" r="13" fill="#ffd65c"/><path d="M100 43l2.8 6 6.2.5-4.8 4 1.6 6.2-5.8-3.4-5.8 3.4 1.6-6.2-4.8-4 6.2-.5z" fill="#26241f"/>`,
    leave: `${die(22, 35, 6)}<rect x="76" y="28" width="48" height="48" rx="9" fill="${R}"/><rect x="83" y="35" width="34" height="34" rx="6" fill="#26241f"/>${pawn(100, 52, R)}${cell(150, 42, R)}${arrow('M112 46C124 30 146 26 158 38')}`,
    move: `${row(24, 42, 7)}${pawn(34, 52, R)}${arrow('M34 38C46 16 88 16 100 38')}${pawn(100, 52, R)}${die(150, 4, 3)}`,
    capture: `${row(24, 42, 5)}${pawn(56, 52, R)}${pawn(100, 52, G)}${arrow('M58 38C66 22 88 22 98 38')}${arrow('M110 56C130 84 150 84 164 66')}<rect x="148" y="24" width="38" height="38" rx="8" fill="${G}" opacity=".75"/>`,
    safe: `${row(35, 42, 6)}${star(111, 52)}${cell(57, 42, R)}${pawn(67, 52, R)}${pawn(107, 48, B)}${pawn(116, 56, Y)}`,
    again: `${die(30, 35, 6)}${die(83, 35, 6)}${die(136, 35, 6)}`,
    home: `${row(20, 42, 5, R)}<path d="M132 22v60l34-30z" fill="${R}"/><circle cx="146" cy="52" r="9" fill="#ffd65c"/>${pawn(74, 52, R)}${arrow('M76 38C88 18 128 18 144 40')}${die(158, 2, 3)}`,
  };
  const pages = (t) => () => {
    const r = rules();
    const list = [['goal'], ['leave'], ['move'], ['capture', r.captureBonus], ['safe', r.safeStars], ['again', r], ['home', r.homeBonus]];
    return list.map(([key, flag]) => ({ art: art[key], title: t[key][0], text: t[key][1](flag) }));
  };
  return {
    en: { title: 'How to play Ludo', steps: pages({
      goal: ['The goal', () => 'Each player has four pawns. Bring all four around the board to the centre before anyone else.'],
      leave: ['Leaving home', () => 'You need a 6 to bring a pawn out. It starts on the coloured square with the arrow.'],
      move: ['Moving', () => 'Roll the die, then tap a glowing pawn. It moves that many squares clockwise. If only one move is possible, it plays by itself.'],
      capture: ['Capturing', (bonus) => `Land on a rival standing alone and it goes back home.${bonus ? ' You also roll again.' : ''} Two pawns of one colour together are a block and cannot be captured.`],
      safe: ['Safe squares', (stars) => (stars ? 'Nobody can be captured on a star or on a coloured starting square.' : 'In this game only the coloured starting squares are safe. Stars are ordinary squares.')],
      again: ['Rolling again', (r) => `A 6 lets you roll again.${r.threeSixes ? ' But a third 6 in a row loses your turn.' : ' There is no limit to sixes in this game.'}`],
      home: ['Getting home', (bonus) => `After a full lap, your pawn turns into your own colour's path. You need the exact number to reach the centre.${bonus ? ' Getting a pawn home gives you another roll.' : ''}`],
    }) },
    hi: { title: 'लूडो कैसे खेलें', steps: pages({
      goal: ['लक्ष्य', () => 'हर खिलाड़ी के पास चार गोटियाँ होती हैं। चारों गोटियों को सबसे पहले बीच में पहुँचाने वाला जीतता है।'],
      leave: ['घर से निकलना', () => 'गोटी बाहर निकालने के लिए 6 चाहिए। वह तीर वाले रंगीन खाने से शुरू करती है।'],
      move: ['चलना', () => 'पासा फेंकें, फिर चमकती हुई गोटी पर टैप करें। वह उतने ही खाने घड़ी की दिशा में चलती है। अगर एक ही चाल संभव हो, तो वह अपने आप चल जाती है।'],
      capture: ['गोटी काटना', (bonus) => `अगर आप अकेली खड़ी विरोधी गोटी पर पहुँचें, तो वह वापस घर चली जाती है।${bonus ? ' आपको एक और बारी भी मिलती है।' : ''} एक ही रंग की दो गोटियाँ साथ हों, तो उन्हें काटा नहीं जा सकता।`],
      safe: ['सुरक्षित खाने', (stars) => (stars ? 'तारे वाले और रंगीन शुरुआती खानों पर कोई गोटी नहीं कटती।' : 'इस खेल में केवल रंगीन शुरुआती खाने सुरक्षित हैं। तारे वाले खाने साधारण हैं।')],
      again: ['फिर से पासा', (r) => `6 आने पर फिर से पासा फेंकें।${r.threeSixes ? ' लेकिन लगातार तीसरा 6 आने पर बारी चली जाती है।' : ' इस खेल में 6 की कोई सीमा नहीं है।'}`],
      home: ['मंज़िल तक', (bonus) => `पूरा चक्कर लगाने के बाद गोटी अपने रंग के रास्ते में मुड़ती है। बीच में पहुँचने के लिए ठीक उतना ही अंक चाहिए।${bonus ? ' गोटी पहुँचने पर एक और बारी मिलती है।' : ''}`],
    }) },
  };
};
