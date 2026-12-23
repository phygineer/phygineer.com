/* The Jigsaw guide. */
(() => {
  const piece = (x, y, fill, tab = true) => `<path transform="translate(${x} ${y})" d="M0 0h34v11${tab ? 'c10-7 14 1 14 6s-4 13-14 6' : ''}v11H0z" fill="${fill}" stroke="#fff" stroke-width="1.4"/>`;
  const slot = (x, y, fill) => `<path transform="translate(${x} ${y})" d="M0 0h36v34H0V23c10 7 14-1 14-6S10 4 0 11z" fill="${fill}" stroke="#fff" stroke-width="1.4"/>`;
  const arrow = (d) => `<path d="${d}" fill="none" stroke="#ffd65c" stroke-width="2.600" stroke-linecap="round" stroke-dasharray="1 5"/>`;
  const picture = '<rect x="52" y="14" width="96" height="76" rx="4" fill="#5aa7d6"/><path d="M52 66l28-26 20 18 16-12 32 26v18H52z" fill="#2f7a5b"/><circle cx="128" cy="32" r="8" fill="#ffd65c"/>';
  const art = {
    picture: picture,
    join: `${piece(26, 34, '#5aa7d6')}${slot(118, 34, '#2f7a5b')}${arrow('M80 51H112')}`,
    group: `${piece(50, 34, '#5aa7d6')}${slot(84, 34, '#2f7a5b')}${arrow('M100 26C120 6 150 8 162 28')}`,
    finish: `${picture}<g stroke="#ffffff90" fill="none"><path d="M84 14v76M116 14v76M52 40h96M52 65h96"/></g>`,
  };
  const pages = (t) => ['picture', 'join', 'group', 'finish'].map((key) => ({ art: art[key], title: t[key][0], text: t[key][1] }));
  GameHelp.init({
    en: { title: 'How to play Jigsaw Studio', steps: pages({
      picture: ['Choose a picture', 'Start with the built-in landscape or upload your own. Pick the piece shape and difficulty in the side panel.'],
      join: ['Join the pieces', 'Drag a piece next to its true neighbour. When they are close enough, they snap together.'],
      group: ['Move groups', 'Joined pieces move as one. Drop a group near its place in the frame and it settles in.'],
      finish: ['Finish the picture', 'Connect every piece to win. Stuck? Turn on the preview or the guide under Table tools.'],
    }) },
    hi: { title: 'जिगसॉ स्टूडियो कैसे खेलें', steps: pages({
      picture: ['तस्वीर चुनें', 'पहले से दी गई तस्वीर से शुरू करें या अपनी तस्वीर डालें। टुकड़ों का आकार और कठिनाई साइड पैनल में चुनें।'],
      join: ['टुकड़े जोड़ें', 'किसी टुकड़े को उसके सही पड़ोसी के पास खींचें। पास आते ही दोनों आपस में जुड़ जाते हैं।'],
      group: ['समूह को हिलाएँ', 'जुड़े हुए टुकड़े एक साथ चलते हैं। समूह को फ़्रेम में उसकी जगह के पास छोड़ें, तो वह वहीं बैठ जाता है।'],
      finish: ['तस्वीर पूरी करें', 'सारे टुकड़े जोड़ते ही आप जीत जाते हैं। अटक गए? Table tools में preview या guide चालू करें।'],
    }) },
  });
})();
