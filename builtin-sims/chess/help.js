/* The chess guide: pages for the shared guide (/kit/game-help.js), following the house rules and clock in play. */
(function () {
  'use strict';
  // ---------- drawings (200 x 104) ----------
  const L = '#efdfbf', D = '#b98c62';
  function grid(x0, y0, cols, rows, size, offset = 0) {
    let s = '';
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) s += `<rect x="${x0 + c * size}" y="${y0 + r * size}" width="${size}" height="${size}" fill="${(r + c + offset) % 2 ? D : L}"/>`;
    return s;
  }
  const pc = (code, x, y, size = 20) => `<use href="#pc-${code}" x="${x}" y="${y}" width="${size}" height="${size}"/>`;
  const at = (c, r, size = 16, x0 = 36, y0 = 4) => [x0 + c * size, y0 + r * size];
  const P = (code, c, r, size = 16, x0, y0) => { const [x, y] = at(c, r, size, x0, y0); return pc(code, x, y, size); };
  const dot = (c, r, size = 16, x0 = 36, y0 = 4) => { const [x, y] = at(c, r, size, x0, y0); return `<circle cx="${x + size / 2}" cy="${y + size / 2}" r="${size * 0.17}" fill="#14261f" fill-opacity=".45"/>`; };
  const ring = (c, r, size = 16, x0 = 36, y0 = 4) => { const [x, y] = at(c, r, size, x0, y0); return `<circle cx="${x + size / 2}" cy="${y + size / 2}" r="${size * 0.44}" fill="none" stroke="#14261f" stroke-opacity=".5" stroke-width="2"/>`; };
  const arrow = (d, color = '#2f7de1') => `<path d="${d}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-dasharray="1 5"/>`;
  const mark = (c, r, color, size = 16, x0 = 36, y0 = 4) => { const [x, y] = at(c, r, size, x0, y0); return `<rect x="${x}" y="${y}" width="${size}" height="${size}" fill="${color}" fill-opacity=".55"/>`; };
  const label = (x, y, t, color = '#fff6df') => `<text x="${x}" y="${y}" font-size="11" font-family="Georgia,serif" font-weight="700" fill="${color}" text-anchor="middle">${t}</text>`;

  const ART = {
    goal: () => grid(36, 4, 8, 6, 16) + mark(7, 0, '#e02020') + P('bk', 7, 0) + P('wq', 6, 1) + P('wk', 5, 2) + label(170, 100, '#'),
    moves1: () => grid(4, 4, 6, 6, 16, 0) + P('wr', 1, 4, 16, 4, 4) + [0, 2, 3, 4, 5].map((c) => dot(c, 4, 16, 4, 4)).join('') + [0, 1, 2, 3, 5].map((r) => dot(1, r, 16, 4, 4)).join('')
      + grid(108, 4, 6, 6, 16, 0) + P('wb', 2, 3, 16, 108, 4) + [[0, 1], [1, 2], [3, 4], [4, 5], [3, 2], [4, 1], [5, 0], [1, 4], [0, 5]].map(([c, r]) => dot(c, r, 16, 108, 4)).join(''),
    moves2: () => grid(4, 4, 6, 6, 16) + P('wn', 2, 3, 16, 4, 4) + [[0, 2], [0, 4], [1, 1], [1, 5], [3, 1], [3, 5], [4, 2], [4, 4]].map(([c, r]) => dot(c, r, 16, 4, 4)).join('')
      + grid(108, 4, 6, 6, 16) + P('wp', 1, 4, 16, 108, 4) + dot(1, 3, 16, 108, 4) + dot(1, 2, 16, 108, 4) + P('bn', 2, 3, 16, 108, 4) + ring(2, 3, 16, 108, 4) + P('wp', 4, 2, 16, 108, 4) + dot(4, 1, 16, 108, 4),
    king: () => grid(52, 4, 6, 6, 16) + P('wq', 0, 1, 16, 52, 4) + P('wk', 3, 3, 16, 52, 4) + [[2, 2], [3, 2], [4, 2], [2, 4], [3, 4], [4, 4], [2, 3], [4, 3]].map(([c, r]) => dot(c, r, 16, 52, 4)).join(''),
    castle: () => grid(4, 30, 8, 2, 24, 1) + pc('wk', 100, 54, 24) + pc('wr', 172, 54, 24) + arrow('M112 50 C124 34 148 34 160 50') + arrow('M184 84 C176 98 146 98 136 84', '#e0a020') + label(100, 22, 'O-O', '#fff6df'),
    ep: () => grid(36, 4, 8, 6, 16) + P('wp', 4, 2) + P('bp', 5, 2) + `<g opacity=".35">${P('bp', 5, 0)}</g>` + arrow('M124 14 C130 22 130 30 124 38', '#e0a020') + ring(5, 1) + arrow('M108 36 C112 26 118 24 124 24'),
    promo: (q) => grid(36, 24, 8, 4, 16) + P('wp', 3, 1, 16, 36, 24) + arrow('M92 40 C92 32 92 28 92 24') + (q ? pc('wq', 84, 2, 18) : ['q', 'r', 'b', 'n'].map((t, i) => pc(`w${t}`, 52 + i * 24, 2, 20)).join('')),
    stalemate: () => grid(36, 4, 8, 6, 16) + P('bk', 7, 0) + P('wq', 5, 1) + P('wk', 5, 3) + label(170, 100, '½'),
    draws: () => [0, 1, 2].map((i) => `<rect x="${18 + i * 58}" y="18" width="48" height="48" rx="6" fill="${L}"/>` + pc('wn', 22 + i * 58, 22, 40)).join('') + label(42, 86, '1') + label(100, 86, '2') + label(158, 86, '3'),
    clock: () => `<rect x="40" y="22" width="120" height="62" rx="12" fill="#2c211a" stroke="#6b4a2e" stroke-width="3"/><rect x="50" y="34" width="46" height="34" rx="6" fill="#195c47"/><rect x="104" y="34" width="46" height="34" rx="6" fill="#efe5cf"/>` + label(73, 56, '5:00') + label(127, 56, '4:12', '#203932') + `<rect x="60" y="14" width="26" height="8" rx="3" fill="#c58a12"/>`,
    here: () => grid(36, 4, 8, 6, 16) + P('wn', 1, 5) + mark(1, 5, '#195c47') + dot(0, 3) + dot(2, 3) + dot(3, 4) + arrow('M60 92 C64 74 64 60 68 56') + `<path d="M150 54 l10 18 l4 -8 l9 -1 z" fill="#fff" stroke="#203932" stroke-width="2"/>`,
  };

  const TEXT = {
    en: {
      title: 'How to play chess',
      goal: ['The goal', () => 'White and Black take turns, one move each, White first. You win by checkmate: the enemy king is attacked and has no way to escape.'],
      moves1: ['Rook and bishop', () => 'A rook slides any distance along a rank or file. A bishop slides diagonally and always stays on its own colour. The queen moves like both together. None of them can jump over pieces.'],
      moves2: ['Knight and pawn', () => 'A knight jumps in an L shape and is the only piece that can hop over others. A pawn steps straight ahead (two squares on its first move) but captures one square diagonally forward.'],
      king: ['The king', () => 'The king moves one square any way, but never onto a square the opponent attacks. You capture by moving onto an enemy piece; the king itself is never taken.'],
      castle: ['Castling', () => 'Once per game the king may move two squares towards a rook, and the rook jumps over to its other side. Only if neither has moved, the squares between are empty, and the king is not in check, does not pass through an attacked square, and does not land in check. Drag the king two squares to castle.'],
      ep: ['En passant', () => 'If an enemy pawn steps two squares and lands right beside your pawn, your pawn may capture it as if it had moved only one. This must be done on the very next move or the chance is gone.'],
      promo: ['Promotion', (r) => (r.autoQueen ? 'A pawn that reaches the far side turns into a new piece. With this house rule it always becomes a queen.' : 'A pawn that reaches the far side turns into a queen, rook, bishop or knight: you choose. Most players pick a queen, but a knight sometimes gives a surprise check.')],
      stalemate: ['Check, mate and stalemate', () => 'Check means your king is attacked: you must answer it by moving the king, blocking, or capturing the attacker. If there is no answer, it is checkmate. If the player to move is not in check but has no legal move at all, it is stalemate, a draw.'],
      draws: ['Other draws', () => 'A draw can be agreed. The player to move may claim one when the same position appears three times, or after fifty moves each with no capture or pawn move; a Claim button appears. At five repetitions or seventy-five moves the game ends by itself. It is also drawn when nobody has enough pieces left to mate.'],
      clock: ['The clock', (r, c) => (c === 'none' ? 'This game has no clock, so take as long as you like. Choose 3+2, 5+0, 10+0 or 15+10 on the setup screen for a timed game.' : `Each player has ${c.split('+')[0]} minutes${c.split('+')[1] !== '0' ? `, plus ${c.split('+')[1]} seconds added after every move` : ''}. The clocks start after White's first move. If your time runs out you lose, unless your opponent could never checkmate: then it is a draw.`)],
      here: ['Playing here', (r) => `Drag a piece, or tap it and then tap a square. Dots show legal moves${r.showMoves ? '' : ' (switched off in this game)'}, rings show captures. With the keyboard, use the arrow keys and Enter on the board.${r.takebacks ? ' Undo (U) takes a move back.' : ''}${r.hints ? ' Hint (H) shows a good move.' : ''} Flip (F) turns the board, and the move list (← →) replays the game. You can copy the position as FEN or the whole game as PGN.`],
    },
    hi: {
      title: 'शतरंज कैसे खेलें',
      goal: ['लक्ष्य', () => 'सफ़ेद और काला बारी-बारी से एक-एक चाल चलते हैं, पहले सफ़ेद। जीत शह-मात से होती है: विरोधी राजा पर हमला हो और उसके बचने का कोई रास्ता न हो।'],
      moves1: ['हाथी और ऊँट', () => 'हाथी (रूक) सीधी पंक्ति या स्तंभ में कितने भी खाने चल सकता है। ऊँट (बिशप) तिरछा चलता है और हमेशा अपने रंग के खानों पर रहता है। वज़ीर दोनों की तरह चलता है। इनमें से कोई भी दूसरी गोटियों के ऊपर से नहीं कूद सकता।'],
      moves2: ['घोड़ा और प्यादा', () => 'घोड़ा L आकार में कूदता है और अकेला ऐसा मोहरा है जो दूसरों के ऊपर से जा सकता है। प्यादा सीधा आगे एक खाना चलता है (पहली चाल में दो), पर तिरछा आगे एक खाने पर मारता है।'],
      king: ['राजा', () => 'राजा किसी भी दिशा में एक खाना चलता है, पर ऐसे खाने पर नहीं जा सकता जिस पर विरोधी का हमला हो। किसी विरोधी मोहरे के खाने पर जाकर आप उसे मारते हैं; राजा को कभी मारा नहीं जाता।'],
      castle: ['कैसलिंग (किलाबंदी)', () => 'पूरे खेल में एक बार राजा हाथी की ओर दो खाने चल सकता है और हाथी उसके दूसरी ओर आ जाता है। शर्तें: दोनों में से कोई पहले न चला हो, बीच के खाने खाली हों, राजा पर शह न हो, और राजा न तो हमले वाले खाने से गुज़रे न उस पर रुके। कैसलिंग के लिए राजा को दो खाने खींचें।'],
      ep: ['एन पासां', () => 'अगर विरोधी प्यादा दो खाने चलकर ठीक आपके प्यादे के बगल में आ जाए, तो आपका प्यादा उसे ऐसे मार सकता है जैसे वह एक ही खाना चला हो। यह ठीक अगली चाल में ही करना होता है।'],
      promo: ['प्यादे की तरक्की', (r) => (r.autoQueen ? 'जो प्यादा आख़िरी पंक्ति तक पहुँचे, वह नया मोहरा बन जाता है। इस घरेलू नियम में वह हमेशा वज़ीर बनता है।' : 'जो प्यादा आख़िरी पंक्ति तक पहुँचे, वह वज़ीर, हाथी, ऊँट या घोड़ा बन जाता है: आप चुनते हैं। ज़्यादातर लोग वज़ीर चुनते हैं, पर कभी-कभी घोड़ा अचानक शह दे देता है।')],
      stalemate: ['शह, मात और गतिरोध', () => 'शह का मतलब है आपके राजा पर हमला है: राजा हटाकर, बीच में मोहरा रखकर या हमलावर को मारकर उसका जवाब देना ज़रूरी है। जवाब न हो तो शह-मात। अगर चलने वाले पर शह नहीं है पर कोई भी वैध चाल नहीं बची, तो गतिरोध (स्टेलमेट) है, यानी बराबरी।'],
      draws: ['बराबरी के और तरीके', () => 'दोनों खिलाड़ी बराबरी पर सहमत हो सकते हैं। एक ही स्थिति तीन बार आए, या पचास चालों तक न कोई मोहरा मरे न प्यादा चले, तो चलने वाला खिलाड़ी बराबरी माँग सकता है; तब “Claim” बटन दिखता है। पाँच बार दोहराव या पचहत्तर चालों पर खेल अपने आप ख़त्म होता है। अगर किसी के पास मात देने लायक मोहरे न बचें, तब भी बराबरी है।'],
      clock: ['घड़ी', (r, c) => (c === 'none' ? 'इस खेल में घड़ी नहीं है, आराम से सोचिए। समय वाला खेल चाहिए तो शुरुआती स्क्रीन पर 3+2, 5+0, 10+0 या 15+10 चुनें।' : `हर खिलाड़ी के पास ${c.split('+')[0]} मिनट हैं${c.split('+')[1] !== '0' ? `, और हर चाल के बाद ${c.split('+')[1]} सेकंड जुड़ते हैं` : ''}। घड़ियाँ सफ़ेद की पहली चाल के बाद चलती हैं। समय ख़त्म होने पर आप हारते हैं, बशर्ते विरोधी कभी मात दे सकता हो; वरना बराबरी।`)],
      here: ['यहाँ कैसे खेलें', (r) => `मोहरे को खींचें, या उस पर टैप करके फिर खाने पर टैप करें। बिंदु वैध चालें दिखाते हैं${r.showMoves ? '' : ' (इस खेल में बंद हैं)'}, घेरे मारने वाली चालें। कीबोर्ड से बोर्ड पर तीर वाली कुंजियाँ और Enter दबाएँ।${r.takebacks ? ' Undo (U) चाल वापस लेता है।' : ''}${r.hints ? ' Hint (H) एक अच्छी चाल दिखाता है।' : ''} Flip (F) बोर्ड घुमाता है और चालों की सूची (← →) खेल दोबारा दिखाती है। स्थिति को FEN या पूरे खेल को PGN के रूप में कॉपी कर सकते हैं।`],
    },
  };
  const ORDER = ['goal', 'moves1', 'moves2', 'king', 'castle', 'ep', 'promo', 'stalemate', 'draws', 'clock', 'here'];

  window.ChessHelp = (context) => {
    const steps = (t) => () => {
      const { rules, clock } = context();
      return ORDER.map((key) => ({ art: ART[key](rules.autoQueen), title: t[key][0], text: t[key][1](rules, clock) }));
    };
    return { en: { title: TEXT.en.title, steps: steps(TEXT.en) }, hi: { title: TEXT.hi.title, steps: steps(TEXT.hi) } };
  };
})();
