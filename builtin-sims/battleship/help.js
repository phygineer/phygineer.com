'use strict';
/* Battleship guide: pages for the shared guide (/kit/game-help.js), following the house rules in play. */
(() => {
  // The guide's picture frame is dark, so each drawing sits on its own sheet of paper.
  const sheet = (body, box = '0 0 220 110') => `<rect width="200" height="104" fill="#f3ebd8"/><svg x="6" y="4" width="188" height="96" viewBox="${box}" color="#203932">${body}</svg>`;

  const shipSvg = (x, y, cells, horiz = true, color = '#4f6d7a') => {
    const w = horiz ? cells * 22 - 4 : 18;
    const h = horiz ? 18 : cells * 22 - 4;
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7" fill="${color}" stroke="#ffffff99" stroke-width="1.5"/>`
      + (horiz
        ? `<rect x="${x + 6}" y="${y + 4}" width="${Math.max(8, w - 16)}" height="10" rx="3" fill="#ffffff35"/>`
        : `<rect x="${x + 4}" y="${y + 6}" width="10" height="${Math.max(8, h - 16)}" rx="3" fill="#ffffff35"/>`);
  };

  const gridBg = (ox, oy, cols = 6, rows = 4) => {
    let s = '';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        s += `<rect x="${ox + c * 22}" y="${oy + r * 22}" width="20" height="20" rx="3" fill="#20393218" stroke="#20393230" stroke-width="1"/>`;
      }
    }
    return s;
  };

  const hitMark = (cx, cy) =>
    `<circle cx="${cx}" cy="${cy}" r="8" fill="#e04f3e"/><path d="M${cx - 4} ${cy - 4}L${cx + 4} ${cy + 4}M${cx + 4} ${cy - 4}L${cx - 4} ${cy + 4}" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`;

  const missMark = (cx, cy) =>
    `<circle cx="${cx}" cy="${cy}" r="7" fill="none" stroke="#4f86a8" stroke-width="2"/><circle cx="${cx}" cy="${cy}" r="2.5" fill="#4f86a8"/>`;

  const art = {
    fleet: sheet(`${gridBg(44, 11, 6, 4)}${shipSvg(45, 12, 5, true, '#195c47')}${shipSvg(67, 56, 3, true, '#3a6b8c')}${shipSvg(155, 34, 2, false, '#6c5b7b')}`),
    radar: sheet(`${gridBg(44, 11, 6, 4)}${missMark(76, 43)}${hitMark(98, 43)}${hitMark(120, 43)}<circle cx="142" cy="43" r="9" fill="none" stroke="#e04f3e" stroke-width="1.8" stroke-dasharray="3 2"/><path d="M142 31v24M130 43h24" stroke="#e04f3e" stroke-width="1.2"/>`),
    sunk: sheet(`${gridBg(44, 11, 6, 4)}${shipSvg(67, 34, 3, true, '#8b3a3a')}${hitMark(76, 43)}${hitMark(98, 43)}${hitMark(120, 43)}`),
    turns: sheet(`${gridBg(44, 11, 6, 4)}${hitMark(76, 43)}${hitMark(120, 65)}${missMark(98, 21)}<text x="155" y="92" font-size="11" font-weight="bold" fill="#195c47">SALVO</text>`),
    win: sheet(`<circle cx="110" cy="52" r="32" fill="#ffca80" opacity="0.35"/><path d="M92 36h36v14c0 11-8 19-18 19s-18-8-18-19V36z" fill="#e5a93c"/><rect x="105" y="69" width="10" height="12" fill="#c48a24"/><rect x="94" y="81" width="32" height="6" rx="3" fill="#c48a24"/>`),
  };

  const COPY = {
    en: {
      title: 'How to play Battleship',
      steps: (r) => [
        {
          art: art.fleet,
          title: 'Place your fleet',
          text: `Each commander hides 5 ships (lengths 5, 4, 3, 3, and 2) on a 10×10 ocean grid. ${
            r.shipsMayTouch
              ? 'Ships may be placed adjacent to each other, horizontally or vertically.'
              : 'House rule: ships cannot touch each other, even diagonally.'
          }`,
        },
        {
          art: art.radar,
          title: 'Hunt on the radar',
          text: 'Take turns firing at coordinates (rows A–J, columns 1–10) on the radar grid. A splash circle marks a miss; an explosion X marks a hit. Use the Hint button anytime for a live probability heatmap.',
        },
        {
          art: art.sunk,
          title: 'Sinking ships',
          text: r.announceSunk
            ? 'When every square of an enemy ship is hit, that ship is sunk and its name is announced.'
            : 'House rule: sunk ships are NOT announced — you must deduce when a ship is finished from your hits.',
        },
        {
          art: art.turns,
          title: 'Turn order',
          text: r.salvoMode
            ? 'Salvo mode is ON: fire one shot per surviving ship in your fleet each turn. Mark all targets, then press Fire Salvo.'
            : r.shootAgainOnHit
              ? 'House rule: scoring a hit grants you an immediate bonus shot!'
              : 'Players alternate one shot per turn.',
        },
        {
          art: art.win,
          title: 'Victory',
          text: 'Sink all 5 ships in your opponent’s fleet before they sink yours. In 2-human games, a privacy cover protects each fleet between turns.',
        },
      ],
    },
    hi: {
      title: 'बैटलशिप कैसे खेलें',
      steps: (r) => [
        {
          art: art.fleet,
          title: 'अपना बेड़ा सजाएँ',
          text: `प्रत्येक खिलाड़ी 10×10 ग्रिड पर 5 जहाज़ (लंबाई 5, 4, 3, 3, 2) छिपाता है। ${
            r.shipsMayTouch
              ? 'जहाज़ एक-दूसरे से सटकर (क्षैतिज या लंबवत) रखे जा सकते हैं।'
              : 'हाउस रूल: जहाज़ एक-दूसरे को छू नहीं सकते, तिरछे भी नहीं।'
          }`,
        },
        {
          art: art.radar,
          title: 'रडार पर निशाना लगाएँ',
          text: 'रडार ग्रिड (पंक्ति A–J, कॉलम 1–10) पर बारी-बारी से गोले दागें। नीला घेरा चूक (Miss) और लाल क्रॉस सटीक वार (Hit) दिखाता है। संभावित स्थान देखने के लिए Hint बटन का उपयोग करें।',
        },
        {
          art: art.sunk,
          title: 'जहाज़ डुबोना',
          text: r.announceSunk
            ? 'जब किसी दुश्मन जहाज़ के सभी हिस्से हिट हो जाते हैं, तो वह डूब जाता है और उसका नाम बताया जाता है।'
            : 'हाउस रूल: डूबे हुए जहाज़ों की घोषणा नहीं की जाती — आपको अपने हिट्स से अंदाज़ा लगाना होगा।',
        },
        {
          art: art.turns,
          title: 'बारी का नियम',
          text: r.salvoMode
            ? 'साल्वो मोड चालू है: हर बारी में अपने बचे हुए प्रत्येक जहाज़ के लिए एक निशाना चुनें, फिर Fire Salvo दबाएँ।'
            : r.shootAgainOnHit
              ? 'हाउस रूल: सटीक निशाना लगने पर आपको तुरंत एक और शॉट मिलता है!'
              : 'दोनों खिलाड़ी बारी-बारी से एक-एक शॉट दागते हैं।',
        },
        {
          art: art.win,
          title: 'जीत',
          text: 'अपने प्रतिद्वंद्वी के सभी 5 जहाज़ सबसे पहले डुबोने वाला जीतता है। दो खिलाड़ियों के खेल में बारी बदलने पर स्क्रीन ढक दी जाती है।',
        },
      ],
    },
  };

  window.BattleshipHelp = (getRules) => ({
    en: { title: COPY.en.title, steps: () => COPY.en.steps(getRules()) },
    hi: { title: COPY.hi.title, steps: () => COPY.hi.steps(getRules()) },
  });
})();
