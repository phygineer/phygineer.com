/* Pixel work with no page in it, so it can be tested. Data is RGBA bytes, as in ImageData. */
(function () {
  'use strict';
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
  const LOOKS = [
    { id: 'vivid', name: 'Vivid', adj: { contrast: 12, sat: 35 } },
    { id: 'warm', name: 'Golden', adj: { warm: 55, bright: 4, sat: 10 } },
    { id: 'cool', name: 'Cool', adj: { warm: -45, contrast: 6 } },
    { id: 'fade', name: 'Faded', adj: { contrast: -22, bright: 8, sat: -22, shadow: 25 } },
    { id: 'film', name: 'Film', adj: { contrast: 8, sat: -12, warm: 22, grain: 28, vig: 22 } },
    { id: 'drama', name: 'Drama', adj: { contrast: 32, sat: -18, high: -25, vig: 38, sharp: 25 } },
    { id: 'pastel', name: 'Pastel', adj: { bright: 14, contrast: -16, sat: -8, warm: 10 } },
    { id: 'night', name: 'Night', adj: { bright: -14, contrast: 16, warm: -60, vig: 30 } },
    { id: 'mono', name: 'Mono', adj: { gray: 1, contrast: 10 } },
    { id: 'noir', name: 'Noir', adj: { gray: 1, contrast: 42, vig: 42, grain: 18 } },
    { id: 'sepia', name: 'Sepia', adj: { sepiaK: 0.85, contrast: -4, vig: 18 } },
  ];

  /** The adjustments that CSS filters cannot do. Changes data in place. */
  function adjust(data, w, h, { high = 0, shadow = 0, sharp = 0, vig = 0, grain = 0 }) {
    if (sharp > 0) sharpen(data, w, h, sharp / 100);
    if (!(high || shadow || vig || grain)) return data;
    const cx = w / 2, cy = h / 2, far = cx * cx + cy * cy, cell = Math.max(1, Math.round(Math.max(w, h) / 1600));
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i += 4) {
        let r = data[i], g = data[i + 1], b = data[i + 2];
        if (high || shadow) {
          const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          const d = (high / 100) * 90 * l * l * l + (shadow / 100) * 90 * (1 - l) ** 3;
          r += d; g += d; b += d;
        }
        if (vig) {
          const t = ((x - cx) ** 2 + (y - cy) ** 2) / far, k = 1 - (vig / 100) * 0.85 * t * t * (1.6 - 0.6 * t);
          r *= k; g *= k; b *= k;
        }
        if (grain) {
          let n = Math.imul((x / cell) | 0, 374761393) + Math.imul((y / cell) | 0, 668265263);
          n = Math.imul(n ^ (n >>> 13), 1274126177);
          const d = (((n ^ (n >>> 16)) & 255) / 255 - 0.5) * grain * 0.9;
          r += d; g += d; b += d;
        }
        data[i] = clamp(r); data[i + 1] = clamp(g); data[i + 2] = clamp(b);
      }
    }
    return data;
  }
  function sharpen(data, w, h, k) {
    const src = new Uint8ClampedArray(data), row = w * 4;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1, i = y * row + 4; x < w - 1; x++, i += 4) {
        for (let c = i; c < i + 3; c++) data[c] = clamp(src[c] + k * (4 * src[c] - src[c - 4] - src[c + 4] - src[c - row] - src[c + row]) * 0.6);
      }
    }
  }

  /** Brightness, contrast and colour that would use the full range of tones. */
  function auto(data) {
    const hist = new Uint32Array(256);
    let n = 0, chroma = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      hist[(0.299 * r + 0.587 * g + 0.114 * b) | 0]++; n++;
      chroma += Math.max(r, g, b) - Math.min(r, g, b);
    }
    if (!n) return { bright: 0, contrast: 0, sat: 0 };
    const at = (q) => { let s = 0; for (let v = 0; v < 256; v++) if ((s += hist[v]) >= q * n) return v / 255; return 1; };
    const lo = at(0.01), hi = Math.max(at(0.99), lo + 0.15), c = 1 + (2 * lo) / (hi - lo), b = 1 / ((hi - lo) * c);
    const lim = (v, a, z) => Math.round(Math.max(a, Math.min(z, v)));
    return { bright: lim((b - 1) * 75, -30, 45), contrast: lim((c - 1) * 75, 0, 45), sat: lim(18 - chroma / n / 6, 0, 16) };
  }

  /**
   * Cover one round spot with the best matching piece from around it.
   * x, y and r are pixels in data. Returns false when there is nowhere to copy from.
   */
  function heal(data, w, h, x, y, r) {
    x = Math.round(x); y = Math.round(y); r = Math.max(2, Math.round(r));
    const ring = [];
    for (let a = 0; a < 48; a++) for (const k of [1.08, 1.3]) ring.push([Math.round(Math.cos((a * Math.PI) / 24) * r * k), Math.round(Math.sin((a * Math.PI) / 24) * r * k)]);
    const inside = (px, py) => px >= 0 && py >= 0 && px < w && py < h;
    let best = null;
    for (const dist of [2.4, 3.2, 4.2]) {
      for (let a = 0; a < 24; a++) {
        const dx = Math.round(Math.cos((a * Math.PI) / 12) * r * dist), dy = Math.round(Math.sin((a * Math.PI) / 12) * r * dist);
        if (!inside(x + dx - r, y + dy - r) || !inside(x + dx + r, y + dy + r)) continue;
        let sum = 0, n = 0;
        const mean = [0, 0, 0];
        for (const [ox, oy] of ring) {
          if (!inside(x + ox, y + oy) || !inside(x + dx + ox, y + dy + oy)) continue;
          const p = ((y + oy) * w + x + ox) * 4, q = ((y + dy + oy) * w + x + dx + ox) * 4;
          for (let c = 0; c < 3; c++) { const d = data[p + c] - data[q + c]; mean[c] += d; sum += d * d; }
          n++;
        }
        if (!n) continue;
        const cost = (sum / n) * (1 + dist * 0.02);
        if (!best || cost < best.cost) best = { dx, dy, cost, mean: mean.map((m) => m / n) };
      }
    }
    if (!best) return false;
    const src = new Uint8ClampedArray(data);
    for (let oy = -r; oy <= r; oy++) {
      for (let ox = -r; ox <= r; ox++) {
        const d = Math.hypot(ox, oy) / r;
        if (d > 1 || !inside(x + ox, y + oy)) continue;
        const k = d < 0.7 ? 1 : (1 - d) / 0.3, p = ((y + oy) * w + x + ox) * 4, q = ((y + best.dy + oy) * w + x + best.dx + ox) * 4;
        for (let c = 0; c < 3; c++) data[p + c] = clamp(src[p + c] * (1 - k) + (src[q + c] + best.mean[c]) * k);
      }
    }
    return true;
  }

  /**
   * A mask (0 to 1) that follows the edges of the picture it belongs to: a guided filter.
   * light holds the brightness of each pixel, 0 to 1.
   */
  function refine(mask, light, w, h, r = 8, eps = 1e-3) {
    const mean = (src) => {
      const mid = new Float32Array(w * h), out = new Float32Array(w * h);
      for (let y = 0; y < h; y++) { let s = 0, n = 0; for (let x = -r; x < w; x++) { if (x + r < w) { s += src[y * w + x + r]; n++; } if (x - r - 1 >= 0) { s -= src[y * w + x - r - 1]; n--; } if (x >= 0) mid[y * w + x] = s / n; } }
      for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let y = -r; y < h; y++) { if (y + r < h) { s += mid[(y + r) * w + x]; n++; } if (y - r - 1 >= 0) { s -= mid[(y - r - 1) * w + x]; n--; } if (y >= 0) out[y * w + x] = s / n; } }
      return out;
    };
    const by = (a, b) => { const o = new Float32Array(a.length); for (let i = 0; i < o.length; i++) o[i] = a[i] * b[i]; return o; };
    const mI = mean(light), mP = mean(mask), cIP = mean(by(light, mask)), cII = mean(by(light, light)), a = new Float32Array(w * h), b = new Float32Array(w * h);
    for (let i = 0; i < a.length; i++) { a[i] = (cIP[i] - mI[i] * mP[i]) / (cII[i] - mI[i] * mI[i] + eps); b[i] = mP[i] - a[i] * mI[i]; }
    const mA = mean(a), mB = mean(b), out = new Float32Array(w * h);
    for (let i = 0; i < out.length; i++) { const v = mA[i] * light[i] + mB[i]; out[i] = Math.max(0, Math.min(1, (v - 0.15) / 0.7)); }
    return out;
  }
  /** Finds a plain background: what can be reached from the edges without a clear change of colour. */
  function plain(data, w, h, tolerance = 30) {
    const mask = new Float32Array(w * h).fill(1), stack = [], edge = [[], [], []];
    for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
    for (const i of stack) for (let c = 0; c < 3; c++) edge[c].push(data[i * 4 + c]);
    const base = edge.map((v) => v.sort((p, q) => p - q)[v.length >> 1]), far = (i, r, g, b) => Math.hypot(data[i * 4] - r, data[i * 4 + 1] - g, data[i * 4 + 2] - b);
    const from = stack.filter((i) => far(i, ...base) < tolerance * 2.2);
    for (const i of from) mask[i] = 0;
    while (from.length) {
      const i = from.pop(), x = i % w, r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= mask.length || !mask[j] || far(j, r, g, b) > tolerance * 0.5 || far(j, ...base) > tolerance * 2.2) continue;
        mask[j] = 0; from.push(j);
      }
    }
    return mask;
  }

  /** Cells for n pictures, as fractions of the whole. */
  function collage(n, style = 'grid') {
    if (style === 'row') return Array.from({ length: n }, (_, i) => ({ x: i / n, y: 0, w: 1 / n, h: 1 }));
    if (style === 'column') return Array.from({ length: n }, (_, i) => ({ x: 0, y: i / n, w: 1, h: 1 / n }));
    if (style === 'feature' && n > 1) return [{ x: 0, y: 0, w: 2 / 3, h: 1 }, ...Array.from({ length: n - 1 }, (_, i) => ({ x: 2 / 3, y: i / (n - 1), w: 1 / 3, h: 1 / (n - 1) }))];
    const rows = Math.max(1, Math.round(Math.sqrt(n))), out = [];
    for (let r = 0, left = n; r < rows; r++) {
      const k = Math.ceil(left / (rows - r));
      for (let i = 0; i < k; i++) out.push({ x: i / k, y: r / rows, w: 1 / k, h: 1 / rows });
      left -= k;
    }
    return out;
  }

  /** Where the picture sits on its canvas: padding, a device frame and a chosen shape. All in picture pixels. */
  function layout(canvas, w, h) {
    const c = canvas || {}, pad = ((c.pad || 0) / 100) * Math.max(w, h);
    const edge = c.chrome === 'phone' ? w * 0.045 : 0, top = c.chrome === 'browser' ? Math.max(w * 0.045, 12) : edge;
    let W = w + 2 * edge + 2 * pad, H = h + top + edge + 2 * pad;
    if (c.ratio) W / H < c.ratio ? (W = H * c.ratio) : (H = W / c.ratio);
    return { W, H, x: (W - w) / 2, y: (H - (h + top + edge)) / 2 + top, w, h, edge, top };
  }

  globalThis.Pixels = { LOOKS, adjust, auto, heal, refine, plain, collage, layout };
})();
