/* Checkers guide: pages for the shared guide (/kit/game-help.js), following the house rules in play. */
(function () {
  'use strict';

  const R = window.Rules;
  const GOLD = '#d7a648';
  const ACCENT = '#195c47';
  const DANGER = '#b34a34';

  // The guide's picture frame is dark, so each drawing sits on its own sheet of paper.
  const sheet = (body, box = '0 0 360 152') => `<rect width="200" height="104" fill="#f3ebd8"/><svg x="6" y="4" width="188" height="96" viewBox="${box}" color="#203932">${body}</svg>`;

  // ---------- tiny svg drawings ----------
  function at(n, bx, by, cell) {
    return {
      x: bx + R.colOf(n) * cell + cell / 2,
      y: by + R.rowOf(n) * cell + cell / 2,
      r: R.rowOf(n),
      c: R.colOf(n),
    };
  }

  function board(bx, by, cell) {
    let out = `<rect x="${bx - 6}" y="${by - 6}" width="${cell * 8 + 12}" height="${cell * 8 + 12}" rx="8" fill="#5a3a22"/>
      <rect x="${bx - 2}" y="${by - 2}" width="${cell * 8 + 4}" height="${cell * 8 + 4}" rx="3" fill="#2f1b0c"/>`;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const dark = ((r + c) & 1) === 1;
        out += `<rect x="${bx + c * cell + 0.6}" y="${by + r * cell + 0.6}" width="${cell - 1.2}" height="${cell - 1.2}" fill="${dark ? '#7b4b2b' : '#e9d7b3'}"/>`;
      }
    }
    return out;
  }

  function discAt(n, bx, by, cell, side, options = {}) {
    const p = at(n, bx, by, cell);
    return disc(p.x, p.y, cell * 0.38, side, options);
  }

  function crown(cx, cy, size, fill = GOLD, stroke = '#73501c') {
    const k = size / 24;
    return `<g transform="translate(${cx} ${cy}) scale(${k})">
      <path d="M-12 7 L-12 -5 L-6 1 L0 -9 L6 1 L12 -5 L12 7 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>
      <circle cx="-12" cy="-7" r="2" fill="${fill}" stroke="${stroke}" stroke-width="1"/>
      <circle cx="0" cy="-11" r="2" fill="${fill}" stroke="${stroke}" stroke-width="1"/>
      <circle cx="12" cy="-7" r="2" fill="${fill}" stroke="${stroke}" stroke-width="1"/>
      <rect x="-11" y="8.5" width="22" height="2.6" rx="1.2" fill="${fill}" stroke="${stroke}" stroke-width=".8"/>
    </g>`;
  }

  function disc(cx, cy, r, side, options = {}) {
    const dark = side === 'dark';
    const base = dark ? '#3a2313' : '#f2e2be';
    const rim = dark ? '#6f4e35' : '#c5a367';
    const top = dark ? '#241408' : '#e7d1a5';
    const mark = dark ? '#ebc98d' : '#8a6330';
    const ghost = options.ghost ? ' opacity=".45"' : '';
    let out = '';
    if (!options.ghost) out += `<ellipse cx="${cx}" cy="${cy + r * 0.22}" rx="${r * 0.94}" ry="${r * 0.34}" fill="#0000002e"/>`;
    out += `<g${ghost}>
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="${base}" stroke="#00000038" stroke-width="1"/>
      <circle cx="${cx}" cy="${cy}" r="${r * 0.86}" fill="${rim}"/>
      <circle cx="${cx}" cy="${cy - r * 0.04}" r="${r * 0.78}" fill="${top}"/>
      <circle cx="${cx}" cy="${cy}" r="${r * 0.62}" fill="none" stroke="${dark ? '#00000055' : '#a07c45'}" stroke-width="${Math.max(1, r * 0.055)}"/>`;
    if (options.king) {
      out += `<circle cx="${cx}" cy="${cy}" r="${r * 0.72}" fill="none" stroke="${GOLD}" stroke-width="${Math.max(1, r * 0.07)}" opacity=".85"/>`;
      out += crown(cx, cy - r * 0.03, r * 0.78, dark ? '#f0cb7b' : '#d7a648');
    } else if (dark) {
      out += `<path d="M${cx} ${cy - r * 0.33} L${cx + r * 0.28} ${cy} L${cx} ${cy + r * 0.33} L${cx - r * 0.28} ${cy} Z" fill="${mark}"/>`;
    } else {
      out += `<circle cx="${cx}" cy="${cy}" r="${r * 0.25}" fill="none" stroke="${mark}" stroke-width="${Math.max(1, r * 0.09)}"/>
        <circle cx="${cx}" cy="${cy}" r="${r * 0.07}" fill="${mark}"/>`;
    }
    out += '</g>';
    return out;
  }

  function arrow(x1, y1, x2, y2, color, bend = 0) {
    const mx = (x1 + x2) / 2 + bend;
    const my = (y1 + y2) / 2;
    const angle = Math.atan2(y2 - my, x2 - mx);
    const a = 8;
    const p1x = x2 - Math.cos(angle - 0.46) * a;
    const p1y = y2 - Math.sin(angle - 0.46) * a;
    const p2x = x2 - Math.cos(angle + 0.46) * a;
    const p2y = y2 - Math.sin(angle + 0.46) * a;
    return `<path d="M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}" fill="none" stroke="${color}" stroke-width="3.4" stroke-linecap="round" stroke-dasharray="1 7"/>
      <polygon points="${x2},${y2} ${p1x},${p1y} ${p2x},${p2y}" fill="${color}"/>`;
  }

  function cross(x, y, color = DANGER, s = 7) {
    return `<g stroke="${color}" stroke-width="3" stroke-linecap="round">
      <line x1="${x - s}" y1="${y - s}" x2="${x + s}" y2="${y + s}"/>
      <line x1="${x + s}" y1="${y - s}" x2="${x - s}" y2="${y + s}"/>
    </g>`;
  }

  function target(x, y, color = GOLD) {
    return `<circle cx="${x}" cy="${y}" r="9" fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="3 3"/>`;
  }

  function startPosition(bx, by, cell) {
    let out = '';
    for (let n = 1; n <= 12; n++) out += discAt(n, bx, by, cell, 'dark');
    for (let n = 21; n <= 32; n++) out += discAt(n, bx, by, cell, 'light');
    return out;
  }

  function artGoal() {
    return sheet(`
      ${board(24, 12, 16)}
      ${startPosition(24, 12, 16)}
      <g>
        ${disc(268, 48, 25, 'dark')}
        ${disc(318, 48, 25, 'light')}
        ${disc(293, 111, 25, 'dark', { king: true })}
        <circle cx="268" cy="48" r="26" fill="none" stroke="${GOLD}" stroke-width="2" opacity=".7"/>
        <circle cx="318" cy="48" r="26" fill="none" stroke="${GOLD}" stroke-width="2" opacity=".7"/>
      </g>
      <g font-family="Georgia, serif" fill="currentColor" opacity=".65" font-size="10">
        <text x="252" y="140">◆</text>
        <text x="306" y="140">○</text>
      </g>
    `);
  }

  function artMoving(lang) {
    const labels = lang === 'hi'
      ? { dark: 'गहरा नीचे', light: 'हल्का ऊपर' }
      : { dark: 'Dark moves down', light: 'Light moves up' };
    const cell = 12;
    const bx1 = 44;
    const by1 = 27;
    const bx2 = 208;
    const by2 = 27;
    const d11 = at(11, bx1, by1, cell);
    const d15 = at(15, bx1, by1, cell);
    const d16 = at(16, bx1, by1, cell);
    const d7 = at(7, bx1, by1, cell);
    const l24 = at(24, bx2, by2, cell);
    const l19 = at(19, bx2, by2, cell);
    const l20 = at(20, bx2, by2, cell);
    const l28 = at(28, bx2, by2, cell);
    return sheet(`
      ${board(bx1, by1, cell)}
      ${board(bx2, by2, cell)}
      ${discAt(11, bx1, by1, cell, 'dark')}
      ${arrow(d11.x, d11.y + 6, d15.x, d15.y - 7, GOLD, -6)}
      ${arrow(d11.x, d11.y + 6, d16.x, d16.y - 7, GOLD, 6)}
      ${cross(d7.x, d7.y)}
      ${discAt(24, bx2, by2, cell, 'light')}
      ${arrow(l24.x, l24.y - 6, l19.x, l19.y + 7, '#8b6b32', -6)}
      ${arrow(l24.x, l24.y - 6, l20.x, l20.y + 7, '#8b6b32', 6)}
      ${cross(l28.x, l28.y)}
      <g font-family="ui-sans-serif, system-ui" font-size="11" fill="currentColor" opacity=".75" text-anchor="middle">
        <text x="${bx1 + cell * 4}" y="145">${labels.dark}</text>
        <text x="${bx2 + cell * 4}" y="145">${labels.light}</text>
      </g>
    `);
  }

  function artCapture(lang) {
    const labels = lang === 'hi'
      ? { top: 'कूद पूरी करें', bottom: 'एक पूरी चाल' }
      : { top: 'The jump must finish', bottom: 'one complete move' };
    const cell = 16;
    const bx = 24;
    const by = 8;
    const p11 = at(11, bx, by, cell);
    const p19 = at(19, bx, by, cell);
    const p27 = at(27, bx, by, cell);
    const p15 = at(15, bx, by, cell);
    const p23 = at(23, bx, by, cell);
    return sheet(`
      ${board(bx, by, cell)}
      <circle cx="${p11.x}" cy="${p11.y}" r="${cell * 0.46}" fill="none" stroke="${GOLD}" stroke-width="2" opacity=".9"/>
      ${discAt(11, bx, by, cell, 'dark')}
      ${discAt(15, bx, by, cell, 'light', { ghost: true })}
      ${discAt(23, bx, by, cell, 'light', { ghost: true })}
      ${cross(p15.x, p15.y, DANGER, 6)}
      ${cross(p23.x, p23.y, DANGER, 6)}
      ${arrow(p11.x + 4, p11.y + 7, p19.x - 4, p19.y - 7, GOLD, -20)}
      ${arrow(p19.x + 4, p19.y + 7, p27.x - 4, p27.y - 7, GOLD, 20)}
      ${target(p19.x, p19.y)}
      <circle cx="${p19.x}" cy="${p19.y}" r="3.4" fill="${GOLD}"/>
      <g font-family="Georgia, serif" font-size="12" fill="currentColor" text-anchor="middle">
        <text x="272" y="56">${labels.top}</text>
        <text x="272" y="73">11×19×27</text>
        <text x="272" y="99" font-family="ui-monospace, monospace" font-size="11" fill="currentColor" opacity=".7">${labels.bottom}</text>
      </g>
    `);
  }

  function artKing(lang) {
    const label = lang === 'hi' ? 'हर दिशा में एक खाना — उड़ान नहीं' : 'One step each way — no flying';
    const cell = 16;
    const bx = 112;
    const by = 8;
    const p18 = at(18, bx, by, cell);
    const p14 = at(14, bx, by, cell);
    const p15 = at(15, bx, by, cell);
    const p22 = at(22, bx, by, cell);
    const p23 = at(23, bx, by, cell);
    const p10 = at(10, bx, by, cell);
    return sheet(`
      ${board(bx, by, cell)}
      <circle cx="${p18.x}" cy="${p18.y}" r="${cell * 0.46}" fill="none" stroke="${GOLD}" stroke-width="2" opacity=".9"/>
      ${discAt(18, bx, by, cell, 'dark', { king: true })}
      ${arrow(p18.x - 5, p18.y - 5, p14.x + 3, p14.y + 4, GOLD, -8)}
      ${arrow(p18.x + 5, p18.y - 5, p15.x - 3, p15.y + 4, GOLD, 8)}
      ${arrow(p18.x - 5, p18.y + 5, p22.x + 3, p22.y - 4, GOLD, 8)}
      ${arrow(p18.x + 5, p18.y + 5, p23.x - 3, p23.y - 4, GOLD, -8)}
      ${discAt(10, bx, by, cell, 'dark', { king: true, ghost: true })}
      ${cross(p10.x, p10.y, DANGER, 7)}
      <g font-family="ui-sans-serif, system-ui" font-size="11" fill="currentColor" opacity=".75" text-anchor="middle">
        <text x="${bx + cell * 4}" y="145">${label}</text>
      </g>
    `);
  }

  function artEnding() {
    return sheet(`
      <rect x="14" y="18" width="100" height="116" rx="14" fill="#f2e8d2"/>
      <rect x="130" y="18" width="100" height="116" rx="14" fill="#f2e8d2"/>
      <rect x="246" y="18" width="100" height="116" rx="14" fill="#f2e8d2"/>
      ${crown(64, 58, 34)}
      <circle cx="64" cy="92" r="13" fill="none" stroke="${DANGER}" stroke-width="2.6" stroke-dasharray="4 3"/>
      ${cross(64, 92, DANGER, 6)}
      <g fill="none" stroke="${ACCENT}" stroke-width="3" stroke-linecap="round">
        <path d="M164 56a16 16 0 1 1 5 26"/>
        <path d="M164 56l-7-2m7 2l-1 7"/>
        <path d="M196 56a16 16 0 1 0-5 26"/>
        <path d="M196 56l7-2m-7 2l1 7"/>
      </g>
      <text x="180" y="110" text-anchor="middle" font-family="Georgia, serif" font-size="20" fill="currentColor">3×</text>
      <text x="296" y="68" text-anchor="middle" font-family="Georgia, serif" font-size="30" fill="currentColor">40</text>
      <g fill="none" stroke="${GOLD}" stroke-width="3" stroke-linecap="round">
        <path d="M272 96h48"/>
        <path d="M312 88l-8 8 8 8"/>
        <path d="M280 116h48"/>
        <path d="M288 108l-8 8 8 8"/>
      </g>
    `);
  }

  function artControls(lang) {
    const drag = lang === 'hi' ? 'खींचें' : 'drag';
    return sheet(`
      <rect x="14" y="18" width="100" height="116" rx="14" fill="#f2e8d2"/>
      <rect x="130" y="18" width="100" height="116" rx="14" fill="#f2e8d2"/>
      <rect x="246" y="18" width="100" height="116" rx="14" fill="#f2e8d2"/>
      ${disc(64, 58, 23, 'dark')}
      <circle cx="64" cy="58" r="31" fill="none" stroke="${GOLD}" stroke-width="2.4" stroke-dasharray="5 4"/>
      <circle cx="64" cy="58" r="7" fill="none" stroke="${GOLD}" stroke-width="3"/>
      <rect x="46" y="94" width="36" height="26" rx="6" fill="none" stroke="currentColor" opacity=".7" stroke-width="2.4"/>
      <text x="64" y="112" text-anchor="middle" font-family="ui-sans-serif, system-ui" font-size="10" fill="currentColor" opacity=".7">${drag}</text>
      <g fill="none" stroke="currentColor" opacity=".75" stroke-width="2" font-family="ui-monospace, monospace" font-size="11">
        <rect x="148" y="38" width="22" height="22" rx="4"/>
        <rect x="172" y="38" width="22" height="22" rx="4"/>
        <rect x="196" y="38" width="22" height="22" rx="4"/>
        <rect x="172" y="62" width="22" height="22" rx="4"/>
        <rect x="148" y="86" width="70" height="22" rx="4"/>
      </g>
      <g fill="currentColor" opacity=".75" font-family="ui-sans-serif, system-ui" font-size="11" text-anchor="middle">
        <text x="159" y="54">↑</text>
        <text x="183" y="54">←</text>
        <text x="207" y="54">→</text>
        <text x="183" y="78">↓</text>
        <text x="183" y="101">Enter</text>
      </g>
      <g fill="none" stroke="${ACCENT}" stroke-width="3" stroke-linecap="round">
        <path d="M282 74a24 24 0 1 1-5-15"/>
        <path d="M280 48l-3 14-14-2"/>
      </g>
      <text x="296" y="112" text-anchor="middle" font-family="ui-monospace, monospace" font-size="12" fill="currentColor" opacity=".7">U</text>
    `);
  }

  // ---------- words ----------
  function englishPages(rules) {
    const optional = !!rules.capturesOptional;
    const lightFirst = !!rules.lightFirst;
    return [
      {
        title: 'The board and the discs',
        text: `Checkers is played on the 32 dark squares of an 8 × 8 board. Each side begins with twelve discs on its three nearest rows. ${lightFirst ? 'Light moves first in this game.' : 'Dark moves first.'} The dark squares are numbered 1–32, which is how moves are written: 11-15, or 22×15×8 for a jump.`,
        art: artGoal(),
      },
      {
        title: 'Moving a man',
        text: 'A man slides one square diagonally forward — never straight ahead and never backward. Dark moves down the board; Light moves up. A man that is blocked simply stays where it is.',
        art: artMoving('en'),
      },
      {
        title: 'Jumping to capture',
        text: `Jump an adjacent enemy disc into the empty square directly beyond, and that disc is removed. ${optional ? 'In this friendly game captures are optional, but a jump you start must still be finished.' : 'Captures are mandatory: wherever a jump exists, you must take it.'} If another jump is available from the landing square, the move continues until no jump remains. You may choose any complete sequence, not necessarily the longest one.`,
        art: artCapture('en'),
      },
      {
        title: 'Crowning a king',
        text: 'A man that finishes on the far row is crowned a king, and the turn ends there at once. Kings move and capture one square diagonally in all four directions. They do not fly along an open diagonal.',
        art: artKing('en'),
      },
      {
        title: 'Winning and draws',
        text: 'You win when your opponent has no discs left, or has discs but no legal move. A draw can be agreed at any time. The same position three times, or 40 moves by each side with no capture and no man advancing, also ends in a draw.',
        art: artEnding(),
      },
      {
        title: 'Controls and house rules',
        text: `Tap a glowing disc, then a marked landing square; or drag the disc. A dashed ring means that disc must capture. Arrow keys move between the numbered squares, Enter selects, Esc cancels, H hints, U undoes and F flips the board. In play: ${optional ? 'captures optional' : 'captures mandatory'} and ${lightFirst ? 'Light' : 'Dark'} moves first.`,
        art: artControls('en'),
      },
    ];
  }

  function hindiPages(rules) {
    const optional = !!rules.capturesOptional;
    const lightFirst = !!rules.lightFirst;
    return [
      {
        title: 'बोर्ड और गोटियाँ',
        text: `चेकर्स 8 × 8 बोर्ड के 32 गहरे खानों पर खेला जाता है। हर पक्ष के पास अपनी ओर की तीन पंक्तियों में बारह गोटियाँ होती हैं। ${lightFirst ? 'इस खेल में हल्का पक्ष पहले चलता है।' : 'गहरा पक्ष पहले चलता है।'} गहरे खानों पर 1–32 तक नंबर होते हैं, और चालें इसी तरह लिखी जाती हैं: 11-15, या कूद के लिए 22×15×8।`,
        art: artGoal(),
      },
      {
        title: 'सिपाही चलाना',
        text: 'सिपाही तिरछा एक ही खाना आगे बढ़ता है — सीधा नहीं और पीछे नहीं। गहरा पक्ष बोर्ड पर नीचे की ओर चलता है और हल्का पक्ष ऊपर की ओर। रास्ता बंद हो तो सिपाही अपनी जगह पर रहता है।',
        art: artMoving('hi'),
      },
      {
        title: 'कूदकर काटना',
        text: `पास की विरोधी गोटी के ऊपर से कूदकर उसके ठीक पार वाले खाली खाने में उतरें; वह गोटी हट जाती है। ${optional ? 'इस मैत्रीपूर्ण खेल में काटना वैकल्पिक है, लेकिन जो कूद शुरू की है उसे पूरा करना होगा।' : 'काटना अनिवार्य है: जहाँ कूद संभव हो, वहाँ कूदना ही होगा।'} उतरने के बाद और कूद बची हो तो चाल तब तक चलती रहेगी जब तक कोई कूद न बचे। आप कोई भी पूरी कड़ी चुन सकते हैं, सबसे लंबी ही नहीं।`,
        art: artCapture('hi'),
      },
      {
        title: 'राजा बनना',
        text: 'दूर की पंक्ति पर रुकने वाला सिपाही तुरंत राजा बन जाता है और उसकी बारी वहीं समाप्त होती है। राजा चारों तिरछी दिशाओं में एक-एक खाना चल और काट सकता है। वह खुली तिरछी रेखा पर उड़ता नहीं।',
        art: artKing('hi'),
      },
      {
        title: 'जीत और बराबरी',
        text: 'जब विरोधी के पास कोई गोटी न बचे, या गोटियाँ हों पर कोई वैध चाल न हो, तो आप जीतते हैं। किसी भी समय आपसी सहमति से बराबरी हो सकती है। वही स्थिति तीन बार आने पर, या हर पक्ष की 40 चालों तक कोई कटाई और सिपाही की बढ़त न होने पर भी खेल बराबर होता है।',
        art: artEnding(),
      },
      {
        title: 'नियंत्रण और घर के नियम',
        text: `चमकती गोटी पर टैप करें, फिर चिह्नित खाने पर; या गोटी को खींचें। टूटे घेरे का अर्थ है कि उस गोटी को काटना ही होगा। तीर कुंजियाँ नंबर वाले खानों पर ले जाती हैं, Enter चुनता है, Esc रद्द करता है, H संकेत देता है, U पूर्ववत करता है और F बोर्ड पलटता है। इस खेल में: ${optional ? 'काटना वैकल्पिक' : 'काटना अनिवार्य'} और ${lightFirst ? 'हल्का' : 'गहरा'} पक्ष पहले।`,
        art: artControls('hi'),
      },
    ];
  }

  window.CheckersHelp = (getRules) => ({
    en: { title: 'How to play Checkers', steps: () => englishPages(getRules()) },
    hi: { title: 'चेकर्स कैसे खेलें', steps: () => hindiPages(getRules()) },
  });
})();
