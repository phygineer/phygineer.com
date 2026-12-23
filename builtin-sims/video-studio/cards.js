/*
 * Cards drawn into the video: subscribe button, name strap, link with a QR code, end screen and so on.
 * They are pictures, so viewers cannot click them; the QR code is how a drawn link stays useful.
 * Sizes are fractions of the video's shorter side times `size`, so they suit wide and tall videos.
 */
(function () {
  'use strict';
  const FONT = 'Inter, "Helvetica Neue", Arial, sans-serif';
  const KINDS = {
    subscribe: { name: 'Subscribe', x: 0.5, y: 0.74, color: '#ff0033', text: 'Subscribe', sub: 'Subscribed', anim: 'up', dur: 5 },
    like: { name: 'Like, comment, share', x: 0.5, y: 0.74, color: '#ffffff', text: 'Like', sub: 'Comment', anim: 'pop', dur: 5 },
    lower: { name: 'Name strap', x: 0.06, y: 0.76, color: '#ff8a3d', text: 'Your name', sub: 'What you do', anim: 'left', dur: 5 },
    title: { name: 'Chapter title', x: 0.5, y: 0.5, color: '#101218', text: 'Chapter one', sub: 'A short line under it', anim: 'fade', dur: 3 },
    link: { name: 'Link with QR code', x: 0.84, y: 0.7, color: '#ffffff', text: 'Read more', sub: 'https://example.com', anim: 'up', dur: 6 },
    handle: { name: 'Social handle', x: 0.5, y: 0.1, color: '#4f7cff', text: '@yourname', sub: '', anim: 'up', dur: 5 },
    end: { name: 'End screen', x: 0.5, y: 0.5, color: '#14161c', text: 'Thanks for watching', sub: 'Watch next', anim: 'fade', dur: 10 },
    count: { name: 'Countdown', x: 0.5, y: 0.5, color: '#ff8a3d', text: '', sub: '', anim: 'fade', dur: 5 },
    progress: { name: 'Progress bar', x: 0.5, y: 0.99, color: '#ff0033', text: '', sub: '', anim: 'none', dur: 0 },
    frame: { name: 'Frame', x: 0.5, y: 0.5, color: '#ffffff', text: '', sub: '', anim: 'fade', dur: 0 },
  };
  const probe = document.createElement('canvas').getContext('2d');
  const font = (px, w = 700) => `${w} ${px}px ${FONT}`;
  const wide = (text, px, w) => { probe.font = font(px, w); return probe.measureText(text || '').width; };
  const ink = (hex) => (parseInt(hex.slice(1, 3), 16) * 0.3 + parseInt(hex.slice(3, 5), 16) * 0.59 + parseInt(hex.slice(5), 16) * 0.11 > 150 ? '#111318' : '#ffffff');
  const qrs = new Map();
  function qr(text) {
    if (!qrs.has(text)) {
      let rows = null;
      try { const q = QR.make(0, 'M'); q.addData(text); q.make(); const n = q.getModuleCount(); rows = Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => q.isDark(y, x))); } catch { /* too long for a code */ }
      qrs.set(text, rows);
    }
    return qrs.get(text);
  }

  /** { cx, cy, w, h, u } in pixels; u is the unit everything is measured in. */
  function box(c, W, H) {
    const u = Math.min(W, H) * 0.05 * (c.size || 1);
    let w, h;
    if (c.card === 'subscribe') { w = Math.max(wide(c.text, u), wide(c.sub, u)) + u * 2; h = u * 2; }
    else if (c.card === 'like') { w = u * 12; h = u * 2.4; }
    else if (c.card === 'lower') { w = Math.max(wide(c.text, u * 1.25), wide(c.sub, u * 0.8, 500)) + u * 1.6; h = u * (c.sub ? 3.1 : 2.1); return { cx: c.x * W + w / 2, cy: c.y * H, w, h, u }; }
    else if (c.card === 'link') { w = u * 5.4; h = u * 7.2; }
    else if (c.card === 'handle') { w = wide(c.text, u) + u * 1.6; h = u * 1.9; }
    else if (c.card === 'count') { w = h = u * 6; }
    else if (c.card === 'progress') return { cx: W / 2, cy: c.y * H, w: W, h: Math.max(2, u * 0.25), u };
    else return { cx: W / 2, cy: H / 2, w: W, h: H, u };
    return { cx: c.x * W, cy: c.y * H, w, h, u };
  }

  function draw(g, W, H, c, { t, dur, m, total = 0, now = 0 }) {
    const b = box(c, W, H), { w, h, u } = b, x = -w / 2, y = -h / 2, dark = ink(c.color);
    const round = (px, py, pw, ph, r, fill) => { g.beginPath(); g.roundRect(px, py, pw, ph, r); g.fillStyle = fill; g.fill(); };
    const say = (text, px, py, size, color, weight = 700, align = 'center', max) => { g.font = font(size, weight); g.textAlign = align; g.textBaseline = 'middle'; g.fillStyle = color; g.fillText(text || '', px, py, max); };
    g.save();
    g.globalAlpha = (c.opacity ?? 1) * m.alpha;
    g.translate(b.cx + m.dx * W, b.cy + m.dy * H);
    g.scale(m.scale, m.scale);
    const shade = () => { g.shadowColor = '#0006'; g.shadowBlur = u * 0.6; g.shadowOffsetY = u * 0.15; }, clear = () => { g.shadowColor = 'transparent'; };
    if (c.card === 'subscribe') {
      const press = Math.min(dur * 0.45, 2), done = t > press, squash = 1 - 0.08 * Math.max(0, 1 - Math.abs(t - press) / 0.15);
      g.scale(squash, squash);
      shade(); round(x, y, w, h, h / 2, done ? '#e9e9ee' : c.color); clear();
      say(done ? c.sub : c.text, 0, u * 0.04, u, done ? '#22242a' : ink(c.color));
      const go = Math.min(1, t / press), px = w * 0.3 + (1 - go) * u * 4, py = h * 0.22 + (1 - go) * u * 3;
      if (t < press + 0.9) {
        g.translate(px, py); g.scale(u / 14, u / 14);
        g.beginPath(); [[0, 0], [0, 17], [4, 13], [7, 20], [10, 18.6], [7, 12], [12.5, 12]].forEach(([a, d], i) => g[i ? 'lineTo' : 'moveTo'](a, d)); g.closePath();
        g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 1.4; g.fill(); g.stroke();
      }
    } else if (c.card === 'like') {
      const words = [c.text, c.sub, 'Share'];
      words.forEach((word, i) => {
        const k = Math.max(0, Math.min(1, (t - i * 0.18) / 0.3)), cx = x + (w / 3) * (i + 0.5), hop = Math.sin(Math.max(0, Math.min(1, (t - 1 - i * 0.2) / 0.4)) * Math.PI) * u * 0.35;
        g.save(); g.globalAlpha *= k; g.translate(cx, -hop);
        shade(); round(-w / 6 + u * 0.15, y, w / 3 - u * 0.3, h, u * 0.6, c.color); clear();
        say(word, 0, 0, u * 0.72, dark, 700, 'center', w / 3 - u * 0.6);
        g.restore();
      });
    } else if (c.card === 'lower') {
      const grow = Math.min(1, t / 0.5), e = 1 - (1 - grow) ** 3;
      shade(); g.beginPath(); g.rect(x, y, w * e, h); g.fillStyle = '#12141acc'; g.fill(); clear();
      g.save(); g.beginPath(); g.rect(x, y, w * e, h); g.clip();
      round(x, y, u * 0.28, h, 0, c.color);
      say(c.text, x + u * 0.8, c.sub ? -h * 0.17 : 0, u * 1.25, '#ffffff', 700, 'left');
      say(c.sub, x + u * 0.8, h * 0.24, u * 0.8, '#d5d8e0', 500, 'left');
      g.restore();
    } else if (c.card === 'title' || c.card === 'end') {
      round(x, y, w, h, 0, c.color);
      if (c.card === 'title') {
        say(c.text, 0, c.sub ? -u * 0.9 : 0, u * 2.4, dark, 800, 'center', w * 0.9);
        say(c.sub, 0, u * 1.4, u * 0.95, dark + 'b3', 500, 'center', w * 0.86);
      } else {
        // Two video spaces and a round one, where YouTube lets you place its own clickable items.
        const tall = H > W, vw = tall ? w * 0.7 : w * 0.34, vh = (vw * 9) / 16, r = u * 1.9;
        const spots = tall ? [[0, -h * 0.08], [0, h * 0.18]] : [[-w * 0.21, h * 0.04], [w * 0.21, h * 0.04]];
        say(c.text, 0, tall ? -h * 0.34 : -h * 0.35, u * 1.7, dark, 800, 'center', w * 0.9);
        g.lineWidth = Math.max(1, u * 0.09); g.strokeStyle = dark + '80';
        for (const [sx, sy] of spots) { g.beginPath(); g.roundRect(sx - vw / 2, sy - vh / 2, vw, vh, u * 0.35); g.fillStyle = dark + '14'; g.fill(); g.stroke(); say(c.sub, sx, sy - vh / 2 - u * 0.75, u * 0.7, dark + 'cc', 600); }
        const cy = tall ? h * 0.38 : h * 0.36; g.beginPath(); g.arc(0, cy, r, 0, 7); g.fillStyle = dark + '14'; g.fill(); g.stroke();
      }
    } else if (c.card === 'link') {
      shade(); round(x, y, w, h, u * 0.5, c.color); clear();
      const code = qr(c.sub), s = w * 0.8, left = -s / 2, top = y + w * 0.1;
      round(left - u * 0.12, top - u * 0.12, s + u * 0.24, s + u * 0.24, u * 0.2, '#ffffff');
      g.fillStyle = '#000000';
      if (code) { const q = s / code.length; code.forEach((row, i) => row.forEach((on, j) => on && g.fillRect(left + j * q, top + i * q, q + 0.4, q + 0.4))); }
      say(c.text, 0, top + s + u * 0.85, u * 0.72, dark, 800, 'center', w * 0.9);
      say(c.sub.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''), 0, top + s + u * 1.6, u * 0.46, dark + 'b3', 500, 'center', w * 0.9);
    } else if (c.card === 'handle') { shade(); round(x, y, w, h, h / 2, c.color); clear(); say(c.text, 0, u * 0.04, u, dark); }
    else if (c.card === 'count') {
      const left = Math.max(0, dur - t), r = w / 2 - u * 0.4;
      g.lineWidth = u * 0.4; g.lineCap = 'round';
      g.beginPath(); g.arc(0, 0, w / 2, 0, 7); g.fillStyle = '#000a'; g.fill();
      g.beginPath(); g.arc(0, 0, r, 0, 7); g.strokeStyle = '#fff3'; g.stroke();
      g.beginPath(); g.arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * (left / Math.max(0.01, dur))); g.strokeStyle = c.color; g.stroke();
      say(String(Math.ceil(left - 1e-6)), 0, u * 0.12, u * 2.9, '#ffffff', 800);
    } else if (c.card === 'progress') { g.fillStyle = '#fff4'; g.fillRect(x, y, w, h); g.fillStyle = c.color; g.fillRect(x, y, w * Math.min(1, total ? now / total : 0), h); }
    else if (c.card === 'frame') { const k = u * 0.6; g.lineWidth = k; g.strokeStyle = c.color; g.beginPath(); g.rect(x + k / 2, y + k / 2, w - k, h - k); g.roundRect(x + k, y + k, w - 2 * k, h - 2 * k, u * 0.8); g.fillStyle = c.color; g.beginPath(); g.rect(x, y, w, h); g.roundRect(x + k, y + k, w - 2 * k, h - 2 * k, u * 0.8); g.fill('evenodd'); }
    g.restore();
  }
  globalThis.Cards = { KINDS, box, draw };
})();
