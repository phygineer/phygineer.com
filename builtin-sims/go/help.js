/* Go: pages for the shared guide (/kit/game-help.js), following the board size, handicap, komi and scoring in play. */
(function () {
  'use strict';
  const fmt = (x) => (Number.isInteger(x) ? String(x) : Number(x).toFixed(1));

  // ---------- drawings ----------
  const S = 22; // grid spacing
  const defs = `<defs>
    <radialGradient id="gh-b" cx=".36" cy=".3" r=".75"><stop offset="0" stop-color="#80868f"/><stop offset=".35" stop-color="#2c2f34"/><stop offset="1" stop-color="#050607"/></radialGradient>
    <radialGradient id="gh-w" cx=".36" cy=".3" r=".8"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#f3efe5"/><stop offset="1" stop-color="#c4bcaa"/></radialGradient>
    <linearGradient id="gh-wood" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ecc47e"/><stop offset="1" stop-color="#cf9a4f"/></linearGradient></defs>`;
  /** A piece of board: cols x rows points, optional closed edges (top/left) so corners and sides can be shown. */
  function board(cols, rows, { top = false, left = false, right = false, bottom = false } = {}) {
    const w = (cols - 1) * S;
    const h = (rows - 1) * S;
    let g = `<rect x="-16" y="-16" width="${w + 32}" height="${h + 32}" rx="8" fill="url(#gh-wood)"/>`;
    for (let i = 0; i < rows; i++) g += `<line x1="${left ? 0 : -14}" y1="${i * S}" x2="${right ? w : w + 14}" y2="${i * S}" stroke="#2d1e0e" stroke-opacity=".8" stroke-width="1.3"/>`;
    for (let i = 0; i < cols; i++) g += `<line x1="${i * S}" y1="${top ? 0 : -14}" x2="${i * S}" y2="${bottom ? h : h + 14}" stroke="#2d1e0e" stroke-opacity=".8" stroke-width="1.3"/>`;
    return g;
  }
  const st = (x, y, c, extra = '') => `<g transform="translate(${x * S} ${y * S})" ${extra}><circle cx="1.5" cy="2" r="9.6" fill="#000" opacity=".25"/><circle r="9.8" fill="url(#gh-${c})"/></g>`;
  const lib = (x, y) => `<circle cx="${x * S}" cy="${y * S}" r="4" fill="#1f9d74" stroke="#fff" stroke-width="1.2"/>`;
  const cross = (x, y) => `<path d="M${x * S - 6} ${y * S - 6}l12 12m0-12l-12 12" stroke="#d9452b" stroke-width="3" stroke-linecap="round"/>`;
  const ring = (x, y, color = '#d9452b') => `<circle cx="${x * S}" cy="${y * S}" r="12" fill="none" stroke="${color}" stroke-width="2.4" stroke-dasharray="4 3"/>`;
  const sq = (x, y) => `<rect x="${x * S - 4.5}" y="${y * S - 4.5}" width="9" height="9" rx="1" fill="#17191c" stroke="#fff" stroke-width=".8"/>`;
  const dia = (x, y) => `<path d="M${x * S} ${y * S - 6}l6 6-6 6-6-6z" fill="#fbf8f0" stroke="#2a2016" stroke-width="1"/>`;
  const arrow = (d) => `<path d="${d}" fill="none" stroke="#195c47" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="1 6"/>`;
  const svg = (body, vb = '-20 -20 240 112') => `<rect width="200" height="104" fill="#eeeae0"/><svg width="200" height="104" viewBox="${vb}" color="#203932">${defs}${body}</svg>`;

  const ART = {
    goal: () => svg(`${board(10, 5)}${[[3, 0], [3, 1], [2, 2], [3, 3], [3, 4]].map(([x, y]) => st(x, y, 'b')).join('')}${[[6, 0], [6, 1], [7, 2], [6, 3], [6, 4]].map(([x, y]) => st(x, y, 'w')).join('')}${[[0, 1], [1, 3], [0, 4], [1, 0]].map(([x, y]) => sq(x, y)).join('')}${[[8, 1], [9, 3], [8, 4], [9, 0]].map(([x, y]) => dia(x, y)).join('')}`),
    liberties: () => svg(`${board(10, 5, { top: true, left: true })}${st(0, 0, 'b')}${lib(1, 0)}${lib(0, 1)}${st(4, 0, 'b')}${lib(3, 0)}${lib(5, 0)}${lib(4, 1)}${st(7, 2, 'w')}${st(8, 2, 'w')}${lib(6, 2)}${lib(9, 2)}${lib(7, 1)}${lib(8, 1)}${lib(7, 3)}${lib(8, 3)}`),
    capture: () => svg(`${board(10, 5)}${st(1, 1, 'b')}${st(3, 1, 'b')}${st(2, 2, 'b')}${st(2, 1, 'w')}${ring(2, 0)}${arrow('M78 10 C96 -6 120 -6 136 10')}${st(7, 1, 'b')}${st(6, 1, 'b')}${st(8, 1, 'b')}${st(7, 2, 'b')}${st(7, 0, 'b')}${cross(7, 1)}`),
    suicide: () => svg(`${board(10, 5, { top: true, left: true })}${st(1, 0, 'w')}${st(0, 1, 'w')}${cross(0, 0)}${st(5, 0, 'b')}${st(6, 1, 'b')}${st(4, 1, 'w')}${st(5, 2, 'w')}${st(7, 1, 'w')}${st(6, 0, 'w')}${st(6, 2, 'w')}${ring(5, 1, '#1f9d74')}`),
    ko: () => svg(`${board(10, 4)}${st(1, 0, 'b')}${st(0, 1, 'b')}${st(1, 2, 'b')}${st(2, 1, 'w')}${st(2, 0, 'w')}${st(3, 1, 'w')}${st(2, 2, 'w')}${ring(1, 1)}${arrow('M84 22 H120')}${st(6, 0, 'b')}${st(5, 1, 'b')}${st(6, 2, 'b')}${st(6, 1, 'w', 'opacity=".95"')}${st(7, 0, 'w')}${st(8, 1, 'w')}${st(7, 2, 'w')}${cross(7, 1)}`, '-20 -20 240 90'),
    end: () => svg(`${board(10, 5)}${[[4, 0], [4, 1], [4, 2], [4, 3], [4, 4]].map(([x, y]) => st(x, y, 'b')).join('')}${[[5, 0], [5, 1], [5, 2], [5, 3], [5, 4]].map(([x, y]) => st(x, y, 'w')).join('')}${st(8, 2, 'b', 'opacity=".42"')}${dia(8, 2)}${st(1, 2, 'w', 'opacity=".42"')}${sq(1, 2)}<g font-family="system-ui,sans-serif" font-weight="700" font-size="13" fill="#203932"><rect x="54" y="-15" width="44" height="18" rx="9" fill="#fffdf7"/><text x="76" y="-2" text-anchor="middle">Pass</text><rect x="122" y="-15" width="44" height="18" rx="9" fill="#fffdf7"/><text x="144" y="-2" text-anchor="middle">Pass</text></g>`),
    score: (r) => svg(`${board(10, 5)}${[[3, 0], [3, 1], [3, 2], [3, 3], [3, 4]].map(([x, y]) => st(x, y, 'b')).join('')}${[[5, 0], [5, 1], [5, 2], [5, 3], [5, 4]].map(([x, y]) => st(x, y, 'w')).join('')}${[0, 1, 2].flatMap((x) => [0, 1, 2, 3, 4].map((y) => sq(x, y))).join('')}${[6, 7, 8, 9].flatMap((x) => [0, 1, 2, 3, 4].map((y) => dia(x, y))).join('')}${[0, 1, 2, 3, 4].map((y) => `<path d="M${4 * S - 4} ${y * S - 4}l8 8m0-8l-8 8" stroke="#6d4a1c" stroke-width="2" stroke-linecap="round"/>`).join('')}<g font-family="system-ui,sans-serif" font-size="12" font-weight="700"><rect x="${5 * S - 34}" y="${4 * S + 22}" width="68" height="20" rx="10" fill="#fffdf7" stroke="#20393245"/><text x="${5 * S}" y="${4 * S + 36}" text-anchor="middle" fill="#203932">komi +${fmt(r.komi)}</text></g>`, '-20 -20 240 154'),
    handicap: (r) => {
      const n = Math.max(2, Math.min(r.handicap || 4, 5));
      const pts = [[6, 2], [2, 6], [6, 6], [2, 2], [4, 4]].slice(0, n);
      return svg(`${board(9, 9, { top: true, left: true, right: true, bottom: true })}${[[2, 2], [6, 2], [2, 6], [6, 6], [4, 4]].map(([x, y]) => `<circle cx="${x * S}" cy="${y * S}" r="2.6" fill="#2d1e0e"/>`).join('')}${pts.map(([x, y]) => st(x, y, 'b')).join('')}${st(5, 3, 'w')}${ring(5, 3, '#1f9d74')}`, '-24 -24 224 224');
    },
    controls: () => svg(`${board(10, 5)}${st(3, 2, 'b', 'opacity=".55"')}${ring(3, 2)}<g transform="translate(120 2)"><rect width="88" height="66" rx="12" fill="#fffdf7" stroke="#20393245"/>${[['←', 6, 36], ['↑', 30, 8], ['↓', 30, 36], ['→', 54, 36]].map(([a, x, y]) => `<rect x="${x}" y="${y}" width="22" height="22" rx="5" fill="#eeeae0"/><text x="${x + 11}" y="${y + 16}" text-anchor="middle" font-size="14" fill="#203932" font-family="system-ui,sans-serif">${a}</text>`).join('')}</g><rect x="-2" y="86" width="118" height="22" rx="8" fill="#195c47"/><text x="57" y="101" text-anchor="middle" font-family="system-ui,sans-serif" font-size="12" font-weight="700" fill="#fff">Place D5 ✓</text>`, '-20 -20 240 132'),
  };

  // ---------- words ----------
  function pages(r, lang) {
    const k = fmt(r.komi);
    const area = r.scoring !== 'territory';
    const maxH = r.size === 9 ? 5 : 9;
    const two = r.size >= 13;
    const EN = [
      ['goal', 'The aim', 'Two players take turns placing a stone on an empty point where the lines cross. Black uses black stones and White uses white. Stones never move once placed. Whoever surrounds more of the board wins.'],
      ['liberties', 'Liberties', 'The empty points right next to a stone, along the lines, are its liberties. A stone in the corner has 2, on the edge 3, and in the middle 4. Stones of one colour that touch along the lines form a group and share their liberties.'],
      ['capture', 'Capturing', 'Fill the last liberty of a group and it is captured: the stones come off the board and become prisoners. A group with only one liberty left is in “atari”, so save it or let it go.'],
      ['suicide', 'No suicide', 'You may not place a stone where it, or its group, would have no liberties at all. But captures are taken off first, so a move that captures is always allowed, even into a tight spot.'],
      ['ko', 'Ko', 'No move may bring back a whole-board position that has already happened (this is called positional superko). In the usual “ko” shape, this means you cannot take back at once: play somewhere else first, and then you may retake if the board has changed.'],
      ['end', 'Ending the game', `When nothing useful is left, pass. Two passes in a row start the count. The computer suggests which stones are dead; tap any group to switch it between dead and alive, and the count updates as you go. ${'If either player disagrees, choose Resume play and settle it on the board.'} You can also resign at any time.`],
      ['score', area ? 'Counting (area)' : 'Counting (territory)', area
        ? `Your score is your living stones on the board plus the empty points that only your stones surround. Dead stones are removed and their points count for the side around them. Points touching both colours are neutral and count for nobody. White adds komi of ${k}.`
        : `Your score is the empty points only you surround, plus your prisoners: stones you captured during play and the dead stones removed at the end. Neutral points count for nobody. White adds komi of ${k}. This is a simplified territory count: points inside a seki are counted like any other surrounded points, and there are no special end-of-game rulings.`],
      ['handicap', 'Handicap and komi', r.handicap
        ? `In this game Black starts with ${r.handicap} handicap stones on the star points, so White plays first. Komi is ${k}. A board this size allows up to ${maxH} handicap stones.`
        : `In an even game Black plays first and White gets ${k} points of komi to make up for it. To give a weaker player a start, choose 2 to ${maxH} handicap stones: they go on the star points, White plays first and komi is usually 0.5.`],
      ['controls', 'Playing here', `Tap an empty point to play. ${two ? 'On this board, phones use two steps: tap to preview, nudge with the arrows if needed, then press Place.' : 'On 13×13 and 19×19 boards, phones use two steps: tap to preview, nudge, then press Place.'} With a keyboard, the arrow keys move the cursor and Enter plays; P passes, U undoes and H asks for a hint. Tap any move in the list to look back at that position, and copy the game as SGF when it ends.`],
    ];
    const HI = [
      ['goal', 'लक्ष्य', 'दो खिलाड़ी बारी-बारी से रेखाओं के किसी खाली कटान-बिंदु पर एक पत्थर रखते हैं। काला खिलाड़ी काले पत्थर और सफ़ेद खिलाड़ी सफ़ेद पत्थर रखता है। रखा हुआ पत्थर कभी नहीं हिलता। जो बोर्ड का ज़्यादा हिस्सा घेर ले, वही जीतता है।'],
      ['liberties', 'साँसें (लिबर्टी)', 'रेखाओं के साथ किसी पत्थर के ठीक बगल वाले खाली बिंदु उसकी साँसें हैं। कोने के पत्थर की 2, किनारे के पत्थर की 3 और बीच के पत्थर की 4 साँसें होती हैं। रेखाओं के साथ आपस में जुड़े एक ही रंग के पत्थर एक समूह बनाते हैं और साँसें साझा करते हैं।'],
      ['capture', 'पत्थर पकड़ना', 'किसी समूह की आख़िरी साँस भर दें, तो वह पकड़ा जाता है: उसके पत्थर बोर्ड से उठा लिए जाते हैं और क़ैदी बन जाते हैं। जिस समूह की केवल एक साँस बची हो, वह “अतारी” में है: उसे बचाएँ या छोड़ दें।'],
      ['suicide', 'आत्मघात मना है', 'ऐसी जगह पत्थर नहीं रख सकते जहाँ उसकी या उसके समूह की एक भी साँस न बचे। लेकिन पकड़े गए पत्थर पहले हटाए जाते हैं, इसलिए जो चाल कुछ पकड़ती है वह हमेशा सही है, भले ही जगह तंग हो।'],
      ['ko', 'को', 'कोई भी चाल बोर्ड की ऐसी पूरी स्थिति वापस नहीं ला सकती जो पहले हो चुकी है (इसे पोज़िशनल सुपरको कहते हैं)। आम “को” आकार में इसका मतलब है कि आप तुरंत वापस नहीं पकड़ सकते: पहले कहीं और चाल चलें, फिर बोर्ड बदल जाने पर वापस पकड़ सकते हैं।'],
      ['end', 'खेल का अंत', 'जब कुछ उपयोगी न बचे, तो पास करें। लगातार दो पास होने पर गिनती शुरू होती है। कंप्यूटर बताता है कि कौन से पत्थर मरे हुए हैं; किसी भी समूह पर टैप करके उसे मरा या ज़िंदा करें, गिनती साथ-साथ बदलती है। अगर कोई खिलाड़ी असहमत हो, तो “खेल फिर शुरू करें” चुनें और बोर्ड पर फ़ैसला करें। आप कभी भी हार मान सकते हैं।'],
      ['score', area ? 'गिनती (क्षेत्र)' : 'गिनती (इलाक़ा)', area
        ? `आपका स्कोर है बोर्ड पर आपके ज़िंदा पत्थर और वे खाली बिंदु जिन्हें केवल आपके पत्थर घेरते हैं। मरे हुए पत्थर हटा दिए जाते हैं और उनके बिंदु घेरने वाले पक्ष को मिलते हैं। जो बिंदु दोनों रंगों को छूते हैं वे तटस्थ हैं और किसी को नहीं मिलते। सफ़ेद को ${k} अंक कोमी मिलती है।`
        : `आपका स्कोर है वे खाली बिंदु जिन्हें केवल आप घेरते हैं, और आपके क़ैदी: खेल के दौरान पकड़े गए पत्थर और अंत में हटाए गए मरे पत्थर। तटस्थ बिंदु किसी को नहीं मिलते। सफ़ेद को ${k} अंक कोमी मिलती है। यह इलाक़े की सरल गिनती है: सेकी के अंदर के बिंदु भी आम घिरे बिंदुओं की तरह गिने जाते हैं, और अंत के कोई ख़ास नियम नहीं हैं।`],
      ['handicap', 'हैंडीकैप और कोमी', r.handicap
        ? `इस खेल में काला ${r.handicap} हैंडीकैप पत्थरों के साथ सितारा-बिंदुओं पर शुरू करता है, इसलिए पहली चाल सफ़ेद की है। कोमी ${k} है। इस आकार के बोर्ड पर ज़्यादा से ज़्यादा ${maxH} हैंडीकैप पत्थर रखे जा सकते हैं।`
        : `बराबरी के खेल में पहली चाल काले की होती है और बदले में सफ़ेद को ${k} अंक कोमी मिलती है। कमज़ोर खिलाड़ी को बढ़त देने के लिए 2 से ${maxH} हैंडीकैप पत्थर चुनें: वे सितारा-बिंदुओं पर रखे जाते हैं, पहली चाल सफ़ेद की होती है और कोमी आम तौर पर 0.5 होती है।`],
      ['controls', 'यहाँ कैसे खेलें', `चाल चलने के लिए किसी खाली बिंदु पर टैप करें। ${two ? 'इस बोर्ड पर फ़ोन में दो क़दम होते हैं: टैप करके पत्थर देखें, ज़रूरत हो तो तीरों से खिसकाएँ, फिर “रखें” दबाएँ।' : '13×13 और 19×19 बोर्ड पर फ़ोन में दो क़दम होते हैं: टैप करके देखें, खिसकाएँ, फिर “रखें” दबाएँ।'} कीबोर्ड पर तीर वाली कुंजियाँ कर्सर चलाती हैं और Enter चाल चलता है; P से पास, U से वापस और H से सुझाव मिलता है। चालों की सूची में किसी चाल पर टैप करके वह स्थिति फिर देखें, और खेल ख़त्म होने पर उसे SGF के रूप में कॉपी करें।`],
    ];
    return (lang === 'hi' ? HI : EN).map(([art, title, text]) => ({ art: ART[art](r), title, text }));
  }

  window.GoHelp = (getRules) => ({
    en: { title: 'How to play Go', steps: () => pages(getRules(), 'en') },
    hi: { title: 'गो कैसे खेलें', steps: () => pages(getRules(), 'hi') },
  });
})();
