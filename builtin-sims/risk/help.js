'use strict';
/* Risk guide: pages for the shared guide (/kit/game-help.js), following the house rules in play. */
(function () {
  // The guide's picture frame is dark, so each drawing sits on its own sheet of paper.
  const sheet = (body, box = '0 0 200 100') => `<rect width="200" height="104" fill="#f3ebd8"/><svg x="6" y="4" width="188" height="96" viewBox="${box}" color="#203932">${body}</svg>`;
  const art = {
    goal: `<rect x="8" y="18" width="84" height="64" rx="10" fill="#c45c4a" opacity=".85"/><rect x="78" y="48" width="70" height="48" rx="10" fill="#d4a03c" opacity=".9"/><rect x="96" y="12" width="90" height="50" rx="10" fill="#6a9a4a" opacity=".85"/><circle cx="48" cy="48" r="9" fill="#c4473a"/><circle cx="130" cy="36" r="9" fill="#2f6fbf"/><circle cx="118" cy="72" r="9" fill="#d4a017"/>`,
    income: `<rect x="20" y="28" width="160" height="50" rx="12" fill="#fffdf7" stroke="#20393255"/><text x="100" y="50" text-anchor="middle" font-size="13" font-family="Georgia,serif" fill="#203932">max(3, lands÷3)</text><text x="100" y="68" text-anchor="middle" font-size="11" fill="#586762">+ continent bonus</text>`,
    battle: `<rect x="24" y="30" width="44" height="44" rx="8" fill="#fff"/><circle cx="36" cy="42" r="4" fill="#203932"/><circle cx="56" cy="62" r="4" fill="#203932"/><rect x="84" y="30" width="44" height="44" rx="8" fill="#fff"/><circle cx="106" cy="52" r="5" fill="#c4473a"/><path d="M140 52h36" stroke="#195c47" stroke-width="3" stroke-linecap="round"/><polygon points="176,52 166,46 166,58" fill="#195c47"/>`,
    cards: `<rect x="40" y="18" width="44" height="64" rx="6" fill="#fffdf7" stroke="#20393255" transform="rotate(-8 62 50)"/><rect x="78" y="16" width="44" height="64" rx="6" fill="#fffdf7" stroke="#20393255"/><rect x="116" y="20" width="44" height="64" rx="6" fill="#fffdf7" stroke="#20393255" transform="rotate(8 138 52)"/><text x="100" y="56" text-anchor="middle" font-size="12" fill="#195c47" font-weight="700">SET</text>`,
    fortify: `<circle cx="48" cy="52" r="16" fill="#2f8a5b"/><circle cx="148" cy="52" r="16" fill="#2f8a5b" opacity=".7"/><path d="M68 52 C92 28 104 28 132 52" fill="none" stroke="#ffca80" stroke-width="3" stroke-dasharray="4 6"/><text x="48" y="56" text-anchor="middle" font-size="11" fill="#fff">8</text><text x="148" y="56" text-anchor="middle" font-size="11" fill="#fff">3</text>`,
    win: `<path d="M100 16l12 24 28 4-20 18 5 28-25-14-25 14 5-28-20-18 28-4z" fill="#d4a017" stroke="#203932" stroke-width="1.5"/>`,
  };

  function pages(h, lang) {
    const sets = h.fixedSets
      ? (lang === 'hi'
        ? 'इस मेज़ पर सेट तय हैं: पैदल 4, घुड़सवार 6, तोप 8, मिला-जुला 10।'
        : 'On this table sets are fixed: infantry 4, cavalry 6, artillery 8, mixed 10.')
      : (lang === 'hi'
        ? 'सेट की क़ीमत 4, 6, 8, 10, 12, 15 से शुरू होकर हर बार 5 बढ़ती है।'
        : 'Set value climbs 4, 6, 8, 10, 12, 15, then five more each time.');
    const fort = h.adjacentFortify
      ? (lang === 'hi' ? 'आप केवल पड़ोसी भूमि पर ही सेना हटा सकते हैं।' : 'You may fortify only into a neighbouring land.')
      : (lang === 'hi' ? 'आप अपनी जुड़ी हुई ज़मीनों के जाल से होकर एक बार सेना हटा सकते हैं।' : 'You may make one fortify along any chain of your own lands.');
    const win = h.victory === 'majority'
      ? (lang === 'hi' ? 'जो 70% भूमि रखे, वही जीते।' : 'First to hold 70% of the map wins.')
      : h.victory === 'rounds'
        ? (lang === 'hi' ? `नियत ${h.roundLimit} राउंड के बाद सबसे अधिक भूमि वाला जीतता है।` : `After ${h.roundLimit} rounds, most lands wins (armies, then continents, break ties).`)
        : (lang === 'hi' ? 'पूरी दुनिया अपने नाम करने वाला जीतता है।' : 'Hold every land — or be the last living commander.');
    const place = h.placement === 'manual'
      ? (lang === 'hi' ? 'बारी-बारी भूमि चुनें, फिर बची सेना रखें।' : 'Take turns claiming empty lands, then place leftover armies.')
      : (lang === 'hi' ? 'भूमियाँ बाँट दी जाती हैं और सेना अपने आप बैठती है।' : 'Lands are dealt at random and leftover armies sit down automatically.');

    if (lang === 'hi') {
      return [
        { art: sheet(art.goal), title: 'लक्ष्य', text: win + ' दो खिलाड़ियों में एक धूसर तटस्थ सेना रक्षा करती है, चाल नहीं चलती, और जीत नहीं सकती।' },
        { art: sheet(art.income), title: 'नई सेना', text: place + ' हर बारी: भूमि÷3 (कम से कम 3) + महाद्वीप बोनस + कार्ड सेट। पाँच या अधिक कार्ड हों तो सेट अनिवार्य है।' },
        { art: sheet(art.battle), title: 'हमला', text: 'कम से कम दो सेना चाहिए। हमलावर तीन पासे तक (सेना−1 से अधिक नहीं), रक्षक दो तक। ऊँचे पासे पहले; बराबरी पर रक्षक बचता है।' },
        { art: sheet(art.cards), title: 'आपूर्ति कार्ड', text: 'एक बारी में कम से कम एक विजय पर एक कार्ड। तीन एक जैसे, तीनों प्रकार, या कोई दो + जंगली कार्ड। ' + sets + ' सेट में अपनी भूमि हो तो वहाँ +2 सेना।' },
        { art: sheet(art.fortify), title: 'मज़बूती', text: fort + ' कम से कम एक सेना पीछे छोड़ें।' },
        { art: sheet(art.win), title: 'जीत', text: win + ' रंग के साथ हर सेना का चिह्न भी है — केवल रंग पर निर्भर न रहें।' },
      ];
    }
    return [
      { art: sheet(art.goal), title: 'The aim', text: win + ' With two commanders a grey neutral army defends, never takes a turn, and cannot win.' },
      { art: sheet(art.income), title: 'Fresh armies', text: place + ' Each turn: lands ÷ 3 (at least 3) + continent bonuses + card sets. Five or more cards must be traded.' },
      { art: sheet(art.battle), title: 'Battle', text: 'Need at least two armies to attack. Attacker rolls up to 3 dice (never more than armies minus 1); defender up to 2. Highest dice first; ties go to the defender.' },
      { art: sheet(art.cards), title: 'Supply cards', text: 'One card at the end of a turn with at least one conquest. Sets are three alike, one of each, or any two plus a wild. ' + sets + ' Owning a land shown in the set grants +2 armies there.' },
      { art: sheet(art.fortify), title: 'Fortify', text: fort + ' Always leave at least one army behind.' },
      { art: sheet(art.win), title: 'Winning', text: win + ' Ownership uses colour plus a player symbol, never colour alone.' },
    ];
  }

  window.RiskHelp = (getHouse) => ({
    en: { title: 'How to play Risk', steps: () => pages(getHouse(), 'en') },
    hi: { title: 'विश्व अभियान कैसे खेलें', steps: () => pages(getHouse(), 'hi') },
  });
})();
