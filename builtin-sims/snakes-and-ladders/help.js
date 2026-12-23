/* The Snakes & Ladders guide. Pages follow the options chosen on the setup screen. */
window.SnakesHelp = (options) => {
  const board = Array.from({ length: 4 }, (_, r) => Array.from({ length: 8 }, (_, c) => `<rect x="${20 + c * 20}" y="${12 + r * 20}" width="19" height="19" rx="2" fill="${(r + c) % 2 ? '#e9edf3' : '#cfd6e0'}"/>`).join('')).join('');
  const dot = (x, y, c = '#ff4d5e') => `<circle cx="${x}" cy="${y}" r="7" fill="${c}" stroke="#fff" stroke-width="1.6"/>`;
  const arrow = (d) => `<path d="${d}" fill="none" stroke="#ff8a00" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="1 5"/>`;
  const die = '<rect x="150" y="34" width="36" height="36" rx="8" fill="#fff" stroke="#26241f"/><g fill="#26241f"><circle cx="160" cy="43" r="3"/><circle cx="160" cy="52" r="3"/><circle cx="160" cy="61" r="3"/><circle cx="176" cy="43" r="3"/><circle cx="176" cy="52" r="3"/><circle cx="176" cy="61" r="3"/></g>';
  const ladder = '<g stroke="#a8641b" stroke-width="3.4" stroke-linecap="round"><path d="M66 82 106 20M78 88 118 26"/><path d="M71 76l12 7M81 60l12 7M91 45l12 7M101 30l12 7"/></g>';
  const snake = '<path d="M130 24C104 34 150 48 122 58S96 76 88 84" fill="none" stroke="#2e9e5b" stroke-width="8" stroke-linecap="round"/><circle cx="131" cy="23" r="6.5" fill="#2e9e5b"/><circle cx="129" cy="21" r="1.4" fill="#fff"/><circle cx="134" cy="22" r="1.4" fill="#fff"/>';
  const art = {
    goal: `${board}${dot(30, 82)}<path d="M30 74C30 20 90 60 160 24" fill="none" stroke="#ff8a00" stroke-width="2.6" stroke-dasharray="1 5" stroke-linecap="round"/><path d="M168 34V12l14 5-14 5" fill="#ffc83d" stroke="#26241f"/>`,
    roll: `${board}${dot(50, 82)}${arrow('M52 72C62 54 96 54 108 72')}${dot(110, 82)}${die}`,
    ladder: `${board}${ladder}${dot(70, 84)}`,
    snake: `${board}${snake}${dot(146, 24)}`,
    finish: `${board}<text x="30" y="27" font-size="9" font-weight="700" text-anchor="middle" fill="#26241f">100</text>${dot(90, 22)}${arrow('M82 14C70 4 40 4 32 14')}`,
  };
  const pages = (t) => () => ['goal', 'roll', 'ladder', 'snake', 'finish'].map((key) => ({ art: art[key], title: t[key][0], text: t[key][1](options()) }));
  return {
    en: { title: 'How to play Snakes & Ladders', steps: pages({
      goal: ['The goal', () => 'Be the first to travel from the start to square 100.'],
      roll: ['Your turn', (o) => `Tap the dice. Your piece moves that many squares, following the numbers.${o.six ? ' Roll a 6 and you go again.' : ''}`],
      ladder: ['Ladders lift you', () => 'Stop at the bottom of a ladder and you climb straight to the top.'],
      snake: ['Snakes drop you', () => "Stop on a snake's head and you slide down to its tail. Passing over it is safe."],
      finish: ['Reaching 100', (o) => (o.exact ? 'You need the exact number to land on 100. Roll too high and you bounce back.' : 'Reach or pass 100 and you win.')],
    }) },
    hi: { title: 'साँप-सीढ़ी कैसे खेलें', steps: pages({
      goal: ['लक्ष्य', () => 'शुरुआत से चलकर सबसे पहले 100 नंबर के खाने तक पहुँचें।'],
      roll: ['आपकी बारी', (o) => `पासे पर टैप करें। आपकी गोटी नंबरों के क्रम में उतने ही खाने चलती है।${o.six ? ' 6 आने पर फिर से बारी मिलती है।' : ''}`],
      ladder: ['सीढ़ी ऊपर ले जाती है', () => 'सीढ़ी के निचले सिरे पर रुकें, तो सीधे ऊपर पहुँच जाते हैं।'],
      snake: ['साँप नीचे ले जाता है', () => 'साँप के मुँह पर रुकें, तो उसकी पूँछ तक फिसल जाते हैं। ऊपर से निकल जाने पर कुछ नहीं होता।'],
      finish: ['100 तक पहुँचना', (o) => (o.exact ? '100 पर पहुँचने के लिए ठीक उतना ही अंक चाहिए। ज़्यादा आने पर गोटी वापस लौटती है।' : '100 तक पहुँचते ही या पार करते ही आप जीत जाते हैं।')],
    }) },
  };
};
