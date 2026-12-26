/* Scrabble guide: pages for the shared guide (/kit/game-help.js), following the house rules in play. */
(function () {
  'use strict';

  // The guide's picture frame is dark, so each drawing sits on its own sheet of paper.
  const sheet = (body, box = '0 0 200 96') => `<rect width="200" height="104" fill="#f3ebd8"/><svg x="6" y="4" width="188" height="96" viewBox="${box}" color="#203932">${body}</svg>`;

  var svgCell = function (x, y, fill, label, textCol) {
    return '<rect x="' + x + '" y="' + y + '" width="24" height="24" rx="4" fill="' + fill + '" stroke="#20393230" stroke-width="1"/>' +
      (label ? '<text x="' + (x + 12) + '" y="' + (y + 16) + '" text-anchor="middle" font-size="10" font-weight="700" fill="' + (textCol || '#203932') + '">' + label + '</text>' : '');
  };

  var svgTile = function (x, y, letter, val, blank) {
    return '<rect x="' + x + '" y="' + y + '" width="24" height="24" rx="4" fill="#f6e3ba" stroke="#b99352" stroke-width="1.2"/>' +
      '<text x="' + (x + 11) + '" y="' + (y + 17) + '" text-anchor="middle" font-size="13" font-weight="800" fill="' + (blank ? '#195c47' : '#261b0c') + '">' + letter + '</text>' +
      (val !== undefined ? '<text x="' + (x + 20.5) + '" y="' + (y + 21) + '" text-anchor="end" font-size="7" font-weight="700" fill="#5c4420">' + val + '</text>' : '');
  };

  var ART = {
    goal:
      '<g>' +
      svgCell(30, 38, '#f0d8dc', '★', '#a32b3e') +
      svgTile(56, 38, 'W', 4) + svgTile(82, 38, 'O', 1) + svgTile(108, 38, 'R', 1) + svgTile(134, 38, 'D', 2) +
      svgTile(82, 12, 'G', 2) + svgTile(82, 64, 'N', 1) +
      '</g>',
    first:
      '<g>' +
      svgCell(40, 38, '#e8e2d2') + svgCell(66, 38, '#e8e2d2') +
      svgCell(92, 38, '#f0d8dc', '★', '#a32b3e') +
      svgCell(118, 38, '#e8e2d2') +
      svgTile(66, 38, 'P', 3) + svgTile(92, 38, 'L', 1) + svgTile(118, 38, 'A', 1) + svgTile(144, 38, 'Y', 4) +
      '</g>',
    premium:
      '<g>' +
      svgCell(22, 38, '#d9e8f5', 'DL', '#1c5385') +
      svgCell(52, 38, '#b8d7f0', 'TL', '#10406b') +
      svgCell(102, 38, '#f7d9d4', 'DW', '#9c2b21') +
      svgCell(132, 38, '#eebbb2', 'TW', '#7c1810') +
      '<text x="49" y="80" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.75">Letter ×2 / ×3</text>' +
      '<text x="129" y="80" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.75">Word ×2 / ×3</text>' +
      '</g>',
    blank:
      '<g>' +
      svgTile(32, 36, 'C', 3) + svgTile(58, 36, 'A', 1) + svgTile(84, 36, 'R', 1) + svgTile(110, 36, 'D', 2) +
      svgTile(136, 36, 'S', 1, true) +
      '<text x="148" y="24" text-anchor="middle" font-size="10" font-weight="700" fill="#195c47">Blank = 0</text>' +
      '<text x="100" y="82" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.75">Use all 7 tiles for +50 bonus</text>' +
      '</g>',
    controls:
      '<g>' +
      svgTile(26, 20, 'T', 1) + svgTile(52, 20, 'I', 1) + svgTile(78, 20, 'L', 1) + svgTile(104, 20, 'E', 1) +
      '<path d="M134 32 L162 32 M154 25 L162 32 L154 39" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round"/>' +
      '<rect x="36" y="56" width="128" height="24" rx="7" fill="none" stroke="currentColor" stroke-opacity="0.35" stroke-width="1.4"/>' +
      '<text x="100" y="72" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">Drag, tap, or type</text>' +
      '</g>',
    rules:
      '<g>' +
      '<rect x="34" y="22" width="132" height="56" rx="10" fill="none" stroke="currentColor" stroke-opacity="0.3" stroke-width="1.5"/>' +
      '<circle cx="62" cy="50" r="14" fill="#195c47" opacity="0.18"/>' +
      '<path d="M55 50 L60 55 L70 44" stroke="#195c47" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<text x="118" y="47" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor">Word Check</text>' +
      '<text x="118" y="61" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.7">&amp; Turn Timer</text>' +
      '</g>'
  };

  function getSteps(lang, rules) {
    var r = rules;
    var timerTextEn = r.turnTimer > 0
      ? ' Each turn has a ' + r.turnTimer + '-second timer; running out of time passes your turn.'
      : ' There is no turn timer in this game.';
    var timerTextHi = r.turnTimer > 0
      ? ' हर बारी के लिए ' + r.turnTimer + ' सेकंड का टाइमर है; समय समाप्त होने पर बारी पास हो जाती है।'
      : ' इस खेल में कोई टाइमर नहीं है।';

    if (lang === 'hi') {
      return {
        title: 'स्क्रैबल कैसे खेलें',
        steps: [
          {
            art: sheet(ART.goal),
            title: 'लक्ष्य',
            text: 'अपने 7 टाइल्स के रैक से 15×15 बोर्ड पर क्रॉसवर्ड की तरह शब्द बनाएं। जब सभी टाइल्स खत्म हो जाएं या लगातार 6 स्कोर-रहित बारियां हों, तब सबसे अधिक अंक वाला खिलाड़ी जीतता है।'
          },
          {
            art: sheet(ART.first),
            title: 'पहला शब्द और जोड़ना',
            text: 'पहला शब्द कम से कम 2 अक्षरों का होना चाहिए और बीच के तारे (★) को ढकना चाहिए। बाद के सभी शब्द एक सीधी पंक्ति या स्तंभ में बिना किसी खाली जगह के मौजूदा टाइल्स से जुड़े होने चाहिए।'
          },
          {
            art: sheet(ART.premium),
            title: 'बोनस खाने',
            text: 'DL (×2) और TL (×3) केवल नए रखे गए टाइल का मान बढ़ाते हैं। DW (×2) और TW (×3) पूरे शब्द का स्कोर दोगुना या तिगुना करते हैं। अक्षर बोनस शब्द बोनस से पहले लागू होते हैं।'
          },
          {
            art: sheet(ART.blank),
            title: 'ब्लैंक टाइल और 50 बोनस',
            text: 'ब्लैंक टाइल किसी भी अक्षर की जगह ले सकता है, लेकिन उसके 0 अंक होते हैं (हालांकि वह शब्द बोनस को सक्रिय करता है)। एक ही चाल में सभी 7 टाइल्स लगाने पर +50 बोनस अंक मिलते हैं!'
          },
          {
            art: sheet(ART.controls),
            title: 'टाइल रखने के तरीके',
            text: 'टाइल को खींचकर बोर्ड पर रखें, रैक के टाइल पर टैप करके खाने पर टैप करें, या किसी खाने पर क्लिक करके कीबोर्ड से टाइप करें (दिशा बदलने के लिए फिर से क्लिक करें या Tab दबाएं)। थैले में कम से कम 7 टाइल्स होने पर आप टाइल्स बदल भी सकते हैं।'
          },
          {
            art: sheet(ART.rules),
            title: 'नियम और चुनौती',
            text: (r.autoCheck
              ? 'इस खेल में शब्द अपने आप शब्दकोश से जांचे जाते हैं—अमान्य शब्द नहीं रखे जा सकते।'
              : 'चुनौती मोड चालू है: कोई भी शब्द रखा जा सकता है, और अगला खिलाड़ी बारी चलने से पहले उसे चुनौती दे सकता है। गलत शब्द वापस होता है; सही शब्द को चुनौती देने पर बारी जाती है।') + timerTextHi
          }
        ]
      };
    }

    return {
      title: 'How to play Scrabble',
      steps: [
        {
          art: sheet(ART.goal),
          title: 'The goal',
          text: 'Form interlocking words on the 15×15 board using your 7-tile rack. Highest score wins when a player goes out (with an empty bag) or after 6 consecutive scoreless turns.'
        },
        {
          art: sheet(ART.first),
          title: 'First word & connecting',
          text: 'The first word must cover the centre star (★) and use at least two tiles. Every later play must lie in one straight row or column, with no gaps, and connect to existing tiles.'
        },
        {
          art: sheet(ART.premium),
          title: 'Premium squares',
          text: 'DL (×2) and TL (×3) multiply the tile placed on them. DW (×2) and TW (×3) multiply the whole word. Premiums apply only to newly placed tiles, with letter bonuses counted before word bonuses.'
        },
        {
          art: sheet(ART.blank),
          title: 'Blanks & 7-tile bonus',
          text: 'A blank tile can stand for any letter A–Z. It scores 0 points, though it still activates word multipliers. Playing all 7 tiles from your rack in one turn earns a +50 point bonus!'
        },
        {
          art: sheet(ART.controls),
          title: 'Placing tiles',
          text: 'Drag tiles onto the board, tap a rack tile then a square, or click a square and type with your keyboard (click again or press Space/Tab to toggle direction). You can also exchange tiles when 7+ remain in the bag.'
        },
        {
          art: sheet(ART.rules),
          title: 'House rules',
          text: (r.autoCheck
            ? 'Automatic word checking is on: every formed main and cross word must be in the dictionary before submitting.'
            : 'Challenge mode is on: any word may be played, and the next player can challenge before taking their turn. Upheld challenges undo the play; failed challenges lose a turn.') + timerTextEn
        }
      ]
    };
  }

  window.ScrabbleHelp = (getRules) => {
    const pack = (lang) => ({ title: getSteps(lang, getRules()).title, steps: () => getSteps(lang, getRules()).steps });
    return { en: pack('en'), hi: pack('hi') };
  };
})();
