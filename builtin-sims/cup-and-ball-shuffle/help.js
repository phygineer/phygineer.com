/* The Cups & Ball guide. */
window.CupsHelp = () => {
  const cup = (x, y = 34) => `<path d="M${x - 15} ${y + 40}l5-36a4 4 0 0 1 4-3h12a4 4 0 0 1 4 3l5 36z" fill="#d9703a" stroke="#fff" stroke-opacity=".35"/><rect x="${x - 17}" y="${y + 37}" width="34" height="5" rx="2.5" fill="#b4541f"/>`;
  const ball = (x, y = 72) => `<circle cx="${x}" cy="${y}" r="7" fill="#ffc83d" stroke="#fff"/>`;
  const arrow = (d) => `<path d="${d}" fill="none" stroke="#ffd65c" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="1 5"/>`;
  const heart = (x, on) => `<path transform="translate(${x} 48)" d="M0 14C-18 0-12-14-4-12c3 .6 4 4 4 4s1-3.400 4-4c8-2 14 12-4 26z" fill="${on ? '#ff4d5e' : '#ffffff30'}"/>`;
  const art = {
    watch: `${cup(50)}${cup(100, 14)}${ball(100)}${cup(150)}`,
    follow: `${cup(50)}${cup(100)}${cup(150)}${arrow('M52 28C68 6 84 6 98 28')}${arrow('M102 84C118 100 134 100 148 84')}`,
    guess: `${cup(50)}${cup(100)}${cup(150, 14)}${ball(150)}<path d="M154 92l-5-14 14 5-5.500 3z" fill="#fff" stroke="#26241f"/>`,
    lives: `${heart(62, true)}${heart(100, true)}${heart(138, false)}`,
    levels: `${[24, 62, 100, 138, 176].map((x) => cup(x)).join('')}`,
  };
  const pages = (t) => ['watch', 'follow', 'guess', 'lives', 'levels'].map((key) => ({ art: art[key], title: t[key][0], text: t[key][1] }));
  return {
    en: { title: 'How to play Cups & Ball', steps: pages({
      watch: ['Watch the ball', 'A cup lifts to show the ball, then covers it. Remember which cup it is.'],
      follow: ['Follow the shuffle', 'The cups swap places. Keep your eyes on the cup hiding the ball.'],
      guess: ['Make your guess', 'When they stop, tap the cup you think hides the ball. Right guesses in a row build your streak.'],
      lives: ['Three lives', 'A wrong guess costs one life. The game ends when all three are gone.'],
      levels: ['It gets harder', 'Each level is faster and adds swaps, and later levels use up to five cups. From level 5, a cup may lift just to distract you.'],
    }) },
    hi: { title: 'कप और गेंद कैसे खेलें', steps: pages({
      watch: ['गेंद को देखें', 'एक कप उठकर गेंद दिखाता है और फिर उसे ढक लेता है। याद रखें कि वह कौन-सा कप है।'],
      follow: ['कप पर नज़र रखें', 'कप अपनी जगह बदलते हैं। जिस कप में गेंद है, उस पर नज़र बनाए रखें।'],
      guess: ['अंदाज़ा लगाएँ', 'कप रुकने पर उस कप पर टैप करें जिसके नीचे आपको गेंद लगती है। लगातार सही जवाब से आपकी स्ट्रीक बढ़ती है।'],
      lives: ['तीन जीवन', 'गलत जवाब पर एक जीवन कम होता है। तीनों खत्म होने पर खेल समाप्त हो जाता है।'],
      levels: ['कठिनाई बढ़ती है', 'हर लेवल में रफ़्तार और अदला-बदली बढ़ती है, और आगे पाँच कप तक हो जाते हैं। लेवल 5 से कोई कप सिर्फ़ ध्यान भटकाने के लिए भी उठ सकता है।'],
    }) },
  };
};
