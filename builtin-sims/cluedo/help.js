/* Cluedo guide: pages for the shared guide (/kit/game-help.js), following the house rules in play. */
(function () {
  'use strict';

  // The guide's picture frame is dark, so each drawing sits on its own sheet of paper.
  const sheet = (body, box = '0 0 200 100') => `<rect width="200" height="104" fill="#f3ebd8"/><svg x="6" y="4" width="188" height="96" viewBox="${box}" color="#203932">${body}</svg>`;

  function getGuideContent(r) {
    const arts = {
      mystery: sheet(`
        <rect x="28" y="18" width="44" height="64" rx="7" fill="#d63348" stroke="#fff" stroke-width="2"/>
        <circle cx="50" cy="44" r="11" fill="#fff3"/>
        <text x="50" y="68" text-anchor="middle" fill="#fff" font-size="10" font-weight="bold">?</text>
        <rect x="78" y="12" width="44" height="64" rx="7" fill="#195c47" stroke="#ffca80" stroke-width="2"/>
        <path d="M90 36h20M90 46h20M90 56h12" stroke="#ffca80" stroke-width="2.5" stroke-linecap="round"/>
        <text x="100" y="28" text-anchor="middle" fill="#ffca80" font-size="9" font-weight="bold">CASE</text>
        <rect x="128" y="18" width="44" height="64" rx="7" fill="#2a6fdb" stroke="#fff" stroke-width="2"/>
        <circle cx="150" cy="44" r="11" fill="#fff3"/>
        <text x="150" y="68" text-anchor="middle" fill="#fff" font-size="10" font-weight="bold">?</text>
      `),
      move: sheet(`
        <rect x="18" y="16" width="54" height="68" rx="8" fill="#58676233" stroke="currentColor" stroke-width="1.5"/>
        <rect x="72" y="42" width="22" height="22" rx="4" fill="#195c4733" stroke="#195c47" stroke-width="1.5"/>
        <rect x="96" y="42" width="22" height="22" rx="4" fill="#195c4733" stroke="#195c47" stroke-width="1.5"/>
        <rect x="120" y="42" width="22" height="22" rx="4" fill="#195c4733" stroke="#195c47" stroke-width="1.5"/>
        <rect x="144" y="16" width="42" height="68" rx="8" fill="#d49b1a33" stroke="#d49b1a" stroke-width="2"/>
        <circle cx="45" cy="53" r="10" fill="#d63348" stroke="#fff" stroke-width="2"/>
        <path d="M58 53h78" stroke="#d49b1a" stroke-width="2.5" stroke-dasharray="3 4" stroke-linecap="round"/>
        <circle cx="165" cy="53" r="10" fill="#d63348" stroke="#fff" stroke-width="2" opacity=".5"/>
      `),
      suggest: sheet(`
        <circle cx="42" cy="50" r="16" fill="#d63348"/>
        <text x="42" y="54" text-anchor="middle" fill="#fff" font-size="11" font-weight="bold">S</text>
        <path d="M64 50h22" stroke="currentColor" stroke-width="2" stroke-dasharray="2 3"/>
        <circle cx="102" cy="50" r="15" fill="#58676244" stroke="currentColor" stroke-width="1.5"/>
        <text x="102" y="54" text-anchor="middle" fill="currentColor" font-size="10">Pass</text>
        <path d="M122 50h22" stroke="currentColor" stroke-width="2" stroke-dasharray="2 3"/>
        <rect x="148" y="26" width="34" height="48" rx="6" fill="#1d8f5a" stroke="#fff" stroke-width="2"/>
        <text x="165" y="54" text-anchor="middle" fill="#fff" font-size="10" font-weight="bold">Show</text>
      `),
      notebook: sheet(`
        <rect x="35" y="12" width="130" height="76" rx="8" fill="none" stroke="currentColor" stroke-width="1.8"/>
        <path d="M35 32h130M35 50h130M35 68h130M85 12v76M125 12v76" stroke="currentColor" stroke-opacity=".3"/>
        <text x="105" y="45" text-anchor="middle" fill="#d63348" font-size="13" font-weight="bold">✕</text>
        <text x="145" y="45" text-anchor="middle" fill="#1d8f5a" font-size="13" font-weight="bold">✓</text>
        <text x="105" y="63" text-anchor="middle" fill="#d49b1a" font-size="13" font-weight="bold">?</text>
      `),
      accuse: sheet(`
        <rect x="55" y="14" width="90" height="72" rx="10" fill="#195c47" stroke="#ffca80" stroke-width="2.5"/>
        <circle cx="100" cy="44" r="14" fill="#ffca80"/>
        <path d="M94 44l4 4 8-8" fill="none" stroke="#195c47" stroke-width="2.5" stroke-linecap="round"/>
        <text x="100" y="74" text-anchor="middle" fill="#fff" font-size="10" font-weight="bold">SOLVED</text>
      `),
    };

    const en = {
      title: 'How to play Cluedo',
      steps: [
        {
          art: arts.mystery,
          title: 'The Secret Case File',
          text: 'One Suspect, one Weapon, and one Room are sealed in the Case File. The other 18 cards are dealt evenly to the players. Deduce which three cards are in the envelope!',
        },
        {
          art: arts.move,
          title: 'Exploring the Mansion',
          text: r.quickMove
            ? 'Quick Mode is on: you move up to 8 squares per turn through corridors and doors. Entering a room ends movement. Corner rooms also have secret passages!'
            : 'Roll two dice and move orthogonally through corridors without crossing walls or occupied squares. Entering a room through a door ends movement. Corner rooms have secret passages you can use instead of rolling.',
        },
        {
          art: arts.suggest,
          title: 'Making a Suggestion',
          text: 'Inside a room, suggest a Suspect, a Weapon, and that Room. Both are summoned there. Clockwise from you, the first player holding a matching card must privately show you one.',
        },
        {
          art: arts.notebook,
          title: 'Detective Notebook',
          text: `Mark cards as Yes (✓), No (✕), or Maybe (?) in your notebook.${r.autoNotes ? ' Auto-notes are enabled to fill in cards you have seen.' : ' Auto-notes are off, so record every clue yourself!'}`,
        },
        {
          art: arts.accuse,
          title: 'Accusations & Winning',
          text: `On your turn, from anywhere, make a final Accusation. If right, you win! If wrong, you are eliminated (you still show cards when asked).${r.cpuAccuseCertain ? ' Computer opponents accuse only when 100% certain.' : ''}`,
        },
      ],
    };

    const hi = {
      title: 'क्लूडो कैसे खेलें',
      steps: [
        {
          art: arts.mystery,
          title: 'गुप्त केस फ़ाइल',
          text: 'एक संदिग्ध, एक हथियार और एक कमरा केस फ़ाइल में बंद हैं। बाकी 18 कार्ड खिलाड़ियों में बराबर बाँटे जाते हैं। पता लगाएँ कि लिफ़ाफ़े में कौन-से तीन कार्ड हैं!',
        },
        {
          art: arts.move,
          title: 'हवेली में चलना',
          text: r.quickMove
            ? 'क्विक मोड चालू है: आप हर बारी में 8 खाने तक चल सकते हैं। दरवाज़े से कमरे में जाने पर चाल रुक जाती है। कोने के कमरों में गुप्त रास्ते भी हैं!'
            : 'दो पासे फेंकें और दीवारों या भरे हुए खानों से बचे बिना गलियारे में चलें। दरवाज़े से कमरे में प्रवेश करने पर चाल समाप्त होती है। कोने के कमरों में गुप्त रास्ते हैं।',
        },
        {
          art: arts.suggest,
          title: 'सुझाव देना',
          text: 'कमरे के अंदर किसी संदिग्ध, हथियार और उसी कमरे का सुझाव दें। घड़ी की दिशा में अगला खिलाड़ी जिसके पास इनमें से कोई कार्ड है, वह आपको गुप्त रूप से एक कार्ड दिखाएगा।',
        },
        {
          art: arts.notebook,
          title: 'जासूसी नोटबुक',
          text: `नोटबुक में कार्ड को हाँ (✓), नहीं (✕), या शायद (?) चिह्नित करें।${r.autoNotes ? ' ऑटो-नोट्स चालू हैं जो देखे गए कार्ड अपने आप भरते हैं।' : ' ऑटो-नोट्स बंद हैं, इसलिए सुराग खुद दर्ज करें!'}`,
        },
        {
          art: arts.accuse,
          title: 'आरोप और जीत',
          text: `अपनी बारी में कहीं से भी अंतिम आरोप लगाएँ। सही होने पर आप जीतते हैं! गलत होने पर आप बाहर हो जाते हैं (लेकिन पूछे जाने पर कार्ड दिखाते रहेंगे)।${r.cpuAccuseCertain ? ' कंप्यूटर केवल पूरी तरह निश्चित होने पर ही आरोप लगाता है।' : ''}`,
        },
      ],
    };

    return { en, hi };
  }

  window.CluedoHelp = (getRules) => {
    const pack = (lang) => ({ title: getGuideContent(getRules())[lang].title, steps: () => getGuideContent(getRules())[lang].steps });
    return { en: pack('en'), hi: pack('hi') };
  };
})();
