'use strict';
/* Monopoly guide: pages for the shared guide (/kit/game-help.js), following the house rules in play. */
(function () {
// The guide's picture frame is dark, so each drawing sits on its own sheet of paper.
const sheet = (body, box = '0 0 200 200') => `<rect width="200" height="104" fill="#f3ebd8"/><svg x="6" y="4" width="188" height="96" viewBox="${box}" color="#203932">${body}</svg>`;

function art(kind) {
  const board = `<rect x="8" y="8" width="184" height="184" rx="10" fill="#c45c26" stroke="#5c2a10" stroke-width="3"/>
    <rect x="28" y="28" width="144" height="144" rx="6" fill="#fffdf7"/>
    <rect x="28" y="148" width="28" height="24" fill="#8a4a28"/>
    <rect x="56" y="148" width="20" height="24" fill="#5ba3d9"/>
    <rect x="76" y="148" width="20" height="24" fill="#fffdf7" stroke="#20393240"/>
    <rect x="96" y="148" width="20" height="24" fill="#d45b8c"/>
    <rect x="148" y="148" width="24" height="24" fill="#2e7d4f"/>
    <text x="100" y="108" text-anchor="middle" font-size="13" fill="#195c47" font-family="Georgia,serif">Monopoly</text>`;
  const dice = `<rect x="30" y="70" width="44" height="44" rx="8" fill="#fff" stroke="#20393255"/>
    <circle cx="42" cy="82" r="4" fill="#203932"/><circle cx="62" cy="102" r="4" fill="#203932"/>
    <rect x="90" y="70" width="44" height="44" rx="8" fill="#fff" stroke="#20393255"/>
    <circle cx="112" cy="92" r="5" fill="#c62828"/>`;
  const houseSvg = `<rect x="40" y="110" width="70" height="40" fill="#5ba3d9"/>
    <rect x="48" y="88" width="14" height="18" fill="#fffdf7" stroke="#195c47"/>
    <rect x="66" y="80" width="14" height="26" fill="#fffdf7" stroke="#195c47"/>
    <rect x="84" y="70" width="18" height="36" fill="#c62828" stroke="#5c1010"/>
    <circle cx="150" cy="100" r="18" fill="#c45c26" stroke="#fff" stroke-width="2"/>`;
  const jail = `<rect x="50" y="50" width="100" height="90" rx="8" fill="#3a4a46"/>
    <rect x="62" y="62" width="12" height="66" fill="#fff9ea55"/>
    <rect x="84" y="62" width="12" height="66" fill="#fff9ea55"/>
    <rect x="106" y="62" width="12" height="66" fill="#fff9ea55"/>
    <rect x="128" y="62" width="12" height="66" fill="#fff9ea55"/>`;
  const trade = `<rect x="24" y="70" width="70" height="50" rx="8" fill="#d45b8c"/>
    <rect x="106" y="70" width="70" height="50" rx="8" fill="#2e7d4f"/>
    <path d="M96 80h8M96 96h8M90 88l14 0" stroke="#195c47" stroke-width="3"/>
    <text x="59" y="100" text-anchor="middle" font-size="11" fill="#fff">Title</text>
    <text x="141" y="100" text-anchor="middle" font-size="11" fill="#fff">Cash</text>`;
  const map = { board, dice, house: houseSvg, jail, trade };
  return sheet(map[kind], kind === 'board' ? '0 0 200 200' : '0 40 200 120');
}

function pages(r, lang) {
  const auc = r.auctions !== false;
  const jack = !!r.freeParkingJackpot;
  const dgo = !!r.doubleGo;
  const nrj = !!r.noRentInJail;
  const lim = r.roundLimit || 0;
  if (lang === 'hi') {
    return [
      { art: art('board'), title: 'लक्ष्य', text: 'दुनिया-शहरों वाले बोर्ड पर सड़कें, रेल और वर्क्स खरीदें। किराया लीजिए, घर बनाइए, सौदे कीजिए। आखिरी साहूकार बनकर जीतें।' },
      { art: art('dice'), title: 'पासा और वेतन', text: 'दो पासे फेंकें और इतने खाने चलें। ओपन व्हार्फ पार करने पर $200 मिलते हैं।' + (dgo ? ' ठीक व्हार्फ पर रुकने पर दोगुना वेतन मिलता है।' : '') + ' जोड़ी आने पर फिर फेंकें; लगातार तीसरी जोड़ी पर लॉकअप।' },
      { art: art('house'), title: 'संपत्ति', text: 'खाली जगह पर खरीदें' + (auc ? ' या नीलामी दें।' : ' (इस मेज़ पर नीलामी बंद है)।') + ' पूरा रंग समूह होने पर बिना घर के किराया दोगुना। घर बराबर-बराबर बनें; बैंक में 32 घर और 12 होटल हैं।' },
      { art: art('jail'), title: 'लॉकअप', text: 'जोड़ी, $50 या क्षमा-पत्र से निकलें। तीसरी असफल कोशिश के बाद $50 अनिवार्य है।' + (nrj ? ' जेल में बैठे मालिक को किराया नहीं मिलता।' : '') + (jack ? ' कर और जुर्माना प्लाज़ा के खजाने में जाता है।' : '') },
      { art: art('trade'), title: 'कर्ज़ और सौदे', text: 'नकद कम हो तो घर बेचें या गिरवी रखें (उठाते समय 10% ब्याज)। दिवालिया होने पर संपत्ति लेनदार के पास जाती है, बैंक को देनी हो तो नीलामी होती है। इमारतों वाले रंग समूह की सड़कें नहीं बेची जा सकतीं।' + (lim ? ` ${lim} राउंड के बाद सबसे अमीर जीतता है।` : '') },
    ];
  }
  return [
    { art: art('board'), title: 'The aim', text: 'Buy streets, lines and works on a world-city board. Collect rent, raise houses, trade titles, and be the last solvent merchant.' },
    { art: art('dice'), title: 'Dice and salary', text: 'Roll two dice and walk that many spaces. Passing Open Wharf pays $200.' + (dgo ? ' Landing exactly on Open Wharf pays double salary.' : '') + ' Doubles let you roll again; a third double in a row sends you to Lockup.' },
    { art: art('house'), title: 'Property', text: 'Buy an unowned title' + (auc ? ' or send it to auction.' : ' (auctions are off at this table).') + ' A complete unimproved colour group doubles base rent. Build and sell evenly. The bank holds 32 houses and 12 hotels.' },
    { art: art('jail'), title: 'Lockup', text: 'Leave by doubles, $50, or a magistrate’s pardon. After three failed rolls you must pay $50 and move.' + (nrj ? ' No rent is collected while a landlord sits in Lockup.' : '') + (jack ? ' Taxes and fines feed the Plaza jackpot.' : '') },
    { art: art('trade'), title: 'Debt and trades', text: 'If you owe more than your cash, sell buildings and mortgage titles (10% interest to lift). Bankruptcy hands assets to the creditor, or to auction when the bank is owed. Titles cannot be traded while their colour group has buildings.' + (lim ? ` After ${lim} rounds the richest merchant wins.` : '') },
  ];
}

window.MonopolyHelp = (getRules) => ({
  en: { title: 'How to play Monopoly', steps: () => pages(getRules(), 'en') },
  hi: { title: 'मोनोपॉली कैसे खेलें', steps: () => pages(getRules(), 'hi') },
});
})();
