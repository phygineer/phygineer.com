/* Catan guide: pages for the shared guide (/kit/game-help.js), following the house rules in play. */
(function () {
'use strict';

const HEX = { forest: '#2f7d4a', pasture: '#8bc34a', field: '#e4c04a', hill: '#c45c32', mountain: '#8a93a3', desert: '#e2c98a' };

// The guide's picture frame is dark, so each drawing sits on its own sheet of paper.
const sheet = (body, box = '0 0 200 100') => `<rect width="200" height="104" fill="#f3ebd8"/><svg x="6" y="4" width="188" height="96" viewBox="${box}" color="#203932">${body}</svg>`;
const art = (kind) => sheet(drawing(kind));

function drawing(kind) {
  const hex = (x, y, c) => {
    const s = 16;
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 180 * (60 * i - 30);
      pts.push(`${x + s * Math.cos(a)},${y + s * Math.sin(a)}`);
    }
    return `<polygon points="${pts.join(' ')}" fill="${c}" stroke="#20393255" stroke-width="1"/>`;
  };
  const house = (x, y, c) => `<path d="M${x - 8} ${y} L${x} ${y - 10} L${x + 8} ${y} V${y + 8} H${x - 8}Z" fill="${c}" stroke="#fff" stroke-width="1.2"/>`;
  const road = (x1, y1, x2, y2, c) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="6" stroke-linecap="round"/>`;
  const die = (x, y, n) => `<rect x="${x}" y="${y}" width="28" height="28" rx="6" fill="#fff"/><text x="${x + 14}" y="${y + 19}" text-anchor="middle" font-size="14" font-weight="700" fill="#203932">${n}</text>`;
  if (kind === 'island') {
    return `${hex(70, 42, HEX.forest)}${hex(102, 42, HEX.field)}${hex(86, 68, HEX.hill)}${hex(54, 68, HEX.pasture)}${hex(118, 68, HEX.mountain)}${house(86, 54, '#c44536')}${house(102, 42, '#2b6cb0')}`;
  }
  if (kind === 'setup') {
    return `${hex(90, 55, HEX.field)}${house(90, 40, '#c44536')}${road(90, 40, 118, 55, '#c44536')}${house(70, 72, '#d69e2e')}`;
  }
  if (kind === 'roll') {
    return `${die(40, 36, 3)}${die(78, 36, 4)}${hex(140, 52, HEX.forest)}<circle cx="140" cy="52" r="8" fill="#fff"/><text x="140" y="56" text-anchor="middle" font-size="11" font-weight="700">6</text>`;
  }
  if (kind === 'seven') {
    return `${die(36, 34, 4)}${die(72, 34, 3)}<circle cx="130" cy="52" r="14" fill="#2a2a2a"/><circle cx="126" cy="48" r="4" fill="#666"/>${house(158, 56, '#2b6cb0')}`;
  }
  if (kind === 'build') {
    return `${road(40, 70, 90, 40, '#c44536')}${house(90, 40, '#c44536')}<path d="M120 30 h24 v22 h-8 v-10 h-8 v10 h-8z" fill="#c44536"/>`;
  }
  if (kind === 'trade') {
    return `<rect x="30" y="32" width="46" height="36" rx="8" fill="#2f7d4a"/><rect x="124" y="32" width="46" height="36" rx="8" fill="#e4c04a"/><path d="M86 50 h28 m-6-8 l8 8-8 8" fill="none" stroke="#195c47" stroke-width="3"/>`;
  }
  if (kind === 'dev') {
    return `<rect x="40" y="24" width="40" height="56" rx="6" fill="#195c47"/><rect x="90" y="24" width="40" height="56" rx="6" fill="#fffdf7" stroke="#195c47"/><path d="M102 42 l8 14 14-22" fill="none" stroke="#c44536" stroke-width="3"/>`;
  }
  if (kind === 'win') {
    return `${house(60, 50, '#c44536')}${house(90, 50, '#c44536')}<path d="M120 30 h28 v24 h-10 v-12 h-8 v12 h-10z" fill="#c44536"/><text x="100" y="88" text-anchor="middle" font-size="13" font-weight="700" fill="#195c47">10</text>`;
  }
  return '';
}

function pages(house, lang) {
  const v = house.victory || 10;
  const board = house.board === 'random' ? (lang === 'hi' ? 'टाइलें हर खेल में फैलती हैं' : 'tiles are shuffled every game') : (lang === 'hi' ? 'एक संतुलित शुरुआती द्वीप बिछाया जाता है' : 'a balanced beginner island is laid out');
  const rob = house.friendlyRobber
    ? (lang === 'hi' ? 'दो या उससे कम दिखने वाले अंक वाले पड़ोसी पर डाकू नहीं रखा जा सकता, जब तक कोई और जगह न बचे।' : 'the robber cannot sit on a hex that only touches players with two visible points or fewer, unless no other hex is legal.')
    : (lang === 'hi' ? 'डाकू किसी भी दूसरे टाइल पर जा सकता है।' : 'the robber may move to any other hex.');
  if (lang === 'hi') {
    return [
      { art: art('island'), title: 'लक्ष्य', text: `तीन या चार खिलाड़ी द्वीप बसाते हैं। बस्तियाँ, शहर, सबसे लंबी सड़क और सबसे बड़ी सेना अंक देती हैं। अपने मोड़ पर ${v} अंक पहुँचने वाला जीतता है।` },
      { art: art('setup'), title: 'शुरुआत', text: `साँप क्रम में हर कोई एक बस्ती और उससे लगी सड़क रखता है, फिर उल्टे क्रम में दूसरी। दूसरी बस्ती के पड़ोसी टाइलों से शुरुआती संसाधन मिलते हैं। इस खेल में ${board}।` },
      { art: art('roll'), title: 'पासा और पैदावार', text: 'अपनी बारी में पासा फेंकें। जितने अंक आएँ, उस संख्या वाली टाइलें पड़ोसी बस्तियों को एक और शहरों को दो कार्ड देती हैं। डाकू वाली टाइल कुछ नहीं देती। बैंक सबको न चुका सके तो, एक ही दावेदार होने पर बाकी कार्ड मिलते हैं, वरना कोई नहीं।' },
      { art: art('seven'), title: 'सात और डाकू', text: `सात आने पर आठ या अधिक कार्ड वाले आधे (नीचे की ओर) फेंकते हैं। फेंकने वाला डाकू को दूसरी टाइल पर रखता है और पड़ोसी से एक कार्ड चुराता है। ${rob}` },
      { art: art('build'), title: 'निर्माण', text: 'सड़क: लकड़ी+ईंट। बस्ती: वे चारों। शहर: दो अनाज+तीन अयस्क। बस्ती सड़क से जुड़ी हो और किसी इमारत से एक कोना दूर। शहर पुरानी बस्ती को आपूर्ति में लौटाता है। विरोधी बस्ती सड़क रोकती है।' },
      { art: art('trade'), title: 'व्यापार', text: 'बैंक 4:1, सामान्य बंदरगाह 3:1, विशेष 2:1। मेज पर दोनों पक्ष कुछ दें और वही कार्ड पकड़े हों। स्वीकार, अस्वीकार या उलटी पेशकश हो सकती है।' },
      { art: art('dev'), title: 'विकास कार्ड', text: 'ऊन, अनाज, अयस्क से एक कार्ड। खरीदे गए मोड़ पर नहीं चलता (विजय बिंदु तुरंत गिने जाते हैं)। एक मोड़ में एक कार्ड। शूरवीर डाकू हिलाते हैं; सड़क निर्माण दो सड़कें; प्रचुर वर्ष दो संसाधन; एकाधिकार एक प्रकार सब ले लेता है।' },
      { art: art('win'), title: 'पुरस्कार और जीत', text: `सबसे लंबी सड़क कम से कम पाँच खंड, शाखाओं और छल्लों के साथ; विरोधी बस्ती तोड़ती है। बराबरी पर धारक रखता है, छूटने और बराबरी पर कार्ड किनारे। सबसे बड़ी सेना तीन शूरवीर। अपने मोड़ पर ${v} अंक।` },
    ];
  }
  return [
    { art: art('island'), title: 'The island', text: `Three or four settlers raise towns on a shared hex island. Settlements, cities, Longest Road and Largest Army score points. The first player to reach ${v} points on their own turn wins.` },
    { art: art('setup'), title: 'Founding', text: `In snake order each player places a settlement and a touching road, then again in reverse. The second settlement gathers a starting resource from each neighbouring hex. In this game ${board}.` },
    { art: art('roll'), title: 'Dice and harvest', text: 'Roll on your turn. Hexes showing that number pay one card to each adjacent settlement and two to each city. A hex under the robber pays nothing. If the bank cannot pay every claimant of a resource, nobody receives it — unless only one player is owed, who takes what remains.' },
    { art: art('seven'), title: 'Sevens and the robber', text: `On a 7, anyone with more than seven cards discards half, rounded down. The roller moves the robber to a different hex and steals a random card from an adjacent opponent. ${rob}` },
    { art: art('build'), title: 'Building', text: 'A road costs lumber and brick; a settlement those plus wool and grain; a city two grain and three ore. Settlements need a road link and a one-vertex gap from any building. Upgrading a city returns the settlement to your supply. A rival settlement blocks a road from continuing through that corner.' },
    { art: art('trade'), title: 'Trading', text: 'The bank trades 4:1, a generic harbour 3:1, a matching harbour 2:1. Table deals must move cards both ways, and both players must hold what they offer. Accept, decline, or counter.' },
    { art: art('dev'), title: 'Development cards', text: 'Wool, grain and ore buy one card. You cannot play a card on the turn you bought it (victory-point cards count as soon as you hold them). At most one card per turn. Knights move the robber; Road Building places two roads; Year of Plenty takes two bank resources; Monopoly claims one type from every rival.' },
    { art: art('win'), title: 'Awards and winning', text: `Longest Road needs at least five segments and follows loops and branches; a rival building breaks it. The holder keeps a tie, and the card is set aside if they lose it and others tie. Largest Army needs three knights and a strict lead. First to ${v} on your own turn wins.` },
  ];
}

window.CatanHelp = (getHouse) => ({
  en: { title: 'How to play Catan', steps: () => pages(getHouse(), 'en') },
  hi: { title: 'कैटन कैसे खेलें', steps: () => pages(getHouse(), 'hi') },
});
})();
