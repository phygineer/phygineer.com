var WallpaperCanvas = (() => {
  var __create = Object.create;
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __getProtoOf = Object.getPrototypeOf;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
    // If the importer is in node compatibility mode or this is not an ESM
    // file that has been converted to a CommonJS file using a Babel-
    // compatible transform (i.e. "__esModule" has not been set), then set
    // "default" to the CommonJS "module.exports" for node compatibility.
    isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
    mod
  ));
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
  var wallpaperCanvas_exports = {};
  __export(wallpaperCanvas_exports, {
    ensureImagesLoaded: () => ensureImagesLoaded,
    exportGif: () => exportGif,
    exportWallpaper: () => exportWallpaper,
    exportWebM: () => exportWebM,
    hitTestLayer: () => hitTestLayer,
    renderWallpaper: () => renderWallpaper
  });
  function seededRandom(seed) {
    let s = seed >>> 0;
    return () => {
      s = Math.imul(s, 1664525) + 1013904223 >>> 0;
      return s / 4294967295;
    };
  }
  function wave(timeSec, duration, delay) {
    const t = Math.max(0, timeSec - delay);
    const cycleT = t % duration / duration;
    return Math.sin(cycleT * Math.PI * 2);
  }
  function ramp(timeSec, duration, delay) {
    const t = Math.max(0, timeSec - delay);
    return t % duration / duration;
  }
  function mixHex(a, b, k) {
    const pa = Number.parseInt(a.slice(1, 7), 16), pb = Number.parseInt(b.slice(1, 7), 16);
    const ch = (sh) => Math.round((pa >> sh & 255) * (1 - k) + (pb >> sh & 255) * k);
    return `#${(ch(16) << 16 | ch(8) << 8 | ch(0)).toString(16).padStart(6, "0")}`;
  }
  function layerBlurFilter(blur, w, h) {
    return blur ? `blur(${blur * Math.min(w, h) / 1080}px)` : "";
  }
  function hexRgb(a) {
    const p = Number.parseInt(a.slice(1, 7), 16);
    return [p >> 16 & 255, p >> 8 & 255, p & 255];
  }
  function noiseHash(x, y, seed) {
    let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
    n = Math.imul(n ^ n >>> 13, 1274126177);
    return ((n ^ n >>> 16) >>> 0) / 4294967295;
  }
  function valueNoise(x, y, seed) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = noiseHash(xi, yi, seed), b = noiseHash(xi + 1, yi, seed);
    const c = noiseHash(xi, yi + 1, seed), d = noiseHash(xi + 1, yi + 1, seed);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  }
  function fbm(x, y, seed, octaves = 4) {
    let sum = 0, amp = 0.5, freq = 1;
    for (let i = 0; i < octaves; i++) {
      sum += valueNoise(x * freq, y * freq, seed + i * 101) * amp;
      amp *= 0.5;
      freq *= 2;
    }
    return sum;
  }
  function drawField(ctx, w, h, maxDim, fn) {
    const sc = Math.min(1, maxDim / Math.max(w, h));
    const fw = Math.max(2, Math.round(w * sc)), fh = Math.max(2, Math.round(h * sc));
    const oc = document.createElement("canvas");
    oc.width = fw;
    oc.height = fh;
    const octx = oc.getContext("2d");
    if (!octx) return;
    const img = octx.createImageData(fw, fh);
    const d = img.data;
    const ar = h / w;
    for (let py = 0; py < fh; py++) {
      for (let px = 0; px < fw; px++) {
        const [r, g, b, a] = fn(px / fw, py / fh * ar);
        const i = (py * fw + px) * 4;
        d[i] = r;
        d[i + 1] = g;
        d[i + 2] = b;
        d[i + 3] = a ?? 255;
      }
    }
    octx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(oc, 0, 0, w, h);
  }
  const _imgCache = /* @__PURE__ */ new Map();
  function getCachedImage(src) {
    if (!src) return null;
    if (_imgCache.has(src)) {
      const img2 = _imgCache.get(src);
      return img2.complete && img2.naturalWidth > 0 ? img2 : null;
    }
    const img = new Image();
    img.src = src;
    _imgCache.set(src, img);
    if (img.complete && img.naturalWidth > 0) return img;
    return null;
  }
  async function ensureImagesLoaded(project) {
    const srcs = Array.from(new Set(
      project.layers.filter((l) => l.kind === "image" && !!l.src).map((l) => l.src)
    ));
    if (!srcs.length) return;
    await Promise.allSettled(srcs.map((src) => {
      let img = _imgCache.get(src);
      if (!img) {
        img = new Image();
        img.src = src;
        _imgCache.set(src, img);
      }
      return img.complete && img.naturalWidth > 0 ? Promise.resolve() : img.decode();
    }));
  }
  function drawBackground(ctx, bg, w, h, timeSec) {
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    const stops = bg.colors.filter((s) => s.color);
    if (!stops.length) {
      ctx.fillStyle = "#1a1a2e";
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      return;
    }
    let angle = bg.angle;
    let cx = bg.centerX, cy = bg.centerY;
    const ba = bg.bgAnim;
    if (ba?.enabled && ba.type !== "none") {
      if (ba.type === "anglerotate") angle += ramp(timeSec, ba.duration, 0) * 360 * ba.amplitude;
      if (ba.type === "wave") angle += wave(timeSec, ba.duration, 0) * 30 * ba.amplitude;
      if (ba.type === "zoom") {
        cx += wave(timeSec, ba.duration, 0) * 0.15 * ba.amplitude;
        cy += wave(timeSec, ba.duration, 0) * 0.1 * ba.amplitude;
      }
      if (ba.type === "colorshift") ctx.filter = `hue-rotate(${wave(timeSec, ba.duration, 0) * 180 * ba.amplitude}deg)`;
      if (ba.type === "hueshift") ctx.filter = `hue-rotate(${ramp(timeSec, ba.duration, 0) * 360 * ba.amplitude}deg)`;
      if (ba.type === "breathe") {
        const scl = 1 + wave(timeSec, ba.duration, 0) * 0.12 * ba.amplitude;
        ctx.translate(w / 2, h / 2);
        ctx.scale(scl, scl);
        ctx.translate(-w / 2, -h / 2);
      }
    }
    if (bg.type === "solid") {
      ctx.fillStyle = stops[0].color;
      ctx.fillRect(0, 0, w, h);
    } else if (bg.type === "linear") {
      const a = (angle - 90) * Math.PI / 180;
      const len = Math.sqrt(w * w + h * h) / 2;
      const grad = ctx.createLinearGradient(w / 2 - Math.cos(a) * len, h / 2 - Math.sin(a) * len, w / 2 + Math.cos(a) * len, h / 2 + Math.sin(a) * len);
      stops.forEach((s) => grad.addColorStop(Math.min(1, Math.max(0, s.position)), s.color));
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    } else if (bg.type === "radial") {
      const r = Math.sqrt(w * w + h * h) * 0.75;
      const grad = ctx.createRadialGradient(cx * w, cy * h, 0, cx * w, cy * h, r);
      stops.forEach((s) => grad.addColorStop(Math.min(1, Math.max(0, s.position)), s.color));
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    } else if (bg.type === "conic") {
      try {
        const grad = ctx.createConicGradient(angle * Math.PI / 180, cx * w, cy * h);
        stops.forEach((s) => grad.addColorStop(Math.min(1, Math.max(0, s.position)), s.color));
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      } catch {
        const grad = ctx.createLinearGradient(0, 0, w, h);
        stops.forEach((s) => grad.addColorStop(Math.min(1, Math.max(0, s.position)), s.color));
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }
    } else if (bg.type === "mesh") {
      const c = stops.slice(0, 4);
      while (c.length < 4) c.push(c.at(-1) ?? { color: "#000", position: 0, id: "" });
      const corners = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: 0, y: h }, { x: w, y: h }];
      ctx.fillStyle = c[0].color;
      ctx.fillRect(0, 0, w, h);
      for (let i = 1; i < 4; i++) {
        const r2 = Math.sqrt(w * w + h * h) * 0.85;
        const grad = ctx.createRadialGradient(corners[i].x, corners[i].y, 0, corners[i].x, corners[i].y, r2);
        grad.addColorStop(0, c[i].color + "ee");
        grad.addColorStop(0.5, c[i].color + "99");
        grad.addColorStop(1, c[i].color + "00");
        ctx.globalCompositeOperation = "screen";
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    }
    ctx.filter = "none";
    ctx.restore();
  }
  function buildPatternTile(layer, ps) {
    const s = 40 * ps * layer.scale;
    const oc = document.createElement("canvas");
    const c = layer.color;
    const g = () => oc.getContext("2d");
    switch (layer.pattern) {
      case "dots": {
        oc.width = oc.height = s;
        const ctx2 = g();
        ctx2.fillStyle = c;
        ctx2.beginPath();
        ctx2.arc(s / 2, s / 2, s * 0.13, 0, Math.PI * 2);
        ctx2.fill();
        break;
      }
      case "lines": {
        const ls = s * 0.55;
        oc.width = ls;
        oc.height = ls;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(1, ps * layer.scale * 0.7);
        ctx2.beginPath();
        ctx2.moveTo(0, 0);
        ctx2.lineTo(ls, 0);
        ctx2.stroke();
        break;
      }
      case "crosshatch": {
        const cs = s * 0.6;
        oc.width = oc.height = cs;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(0.5, ps * 0.5);
        ctx2.beginPath();
        ctx2.moveTo(0, cs / 2);
        ctx2.lineTo(cs, cs / 2);
        ctx2.stroke();
        ctx2.beginPath();
        ctx2.moveTo(cs / 2, 0);
        ctx2.lineTo(cs / 2, cs);
        ctx2.stroke();
        break;
      }
      case "waves": {
        oc.width = s;
        oc.height = s / 2;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(1, ps * layer.scale * 0.8);
        ctx2.beginPath();
        for (let x = 0; x <= s; x++) {
          const y = oc.height / 2 + Math.sin(x / s * Math.PI * 2) * (oc.height * 0.35);
          x === 0 ? ctx2.moveTo(x, y) : ctx2.lineTo(x, y);
        }
        ctx2.stroke();
        break;
      }
      case "chevrons": {
        oc.width = s;
        oc.height = s / 2;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(1, ps * layer.scale * 0.8);
        ctx2.lineJoin = "miter";
        ctx2.beginPath();
        ctx2.moveTo(0, oc.height * 0.8);
        ctx2.lineTo(s / 2, oc.height * 0.1);
        ctx2.lineTo(s, oc.height * 0.8);
        ctx2.stroke();
        break;
      }
      case "circles": {
        oc.width = oc.height = s;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(1, ps * layer.scale * 0.8);
        ctx2.beginPath();
        ctx2.arc(s / 2, s / 2, s * 0.35, 0, Math.PI * 2);
        ctx2.stroke();
        break;
      }
      case "stars": {
        const sz = s * 1.4;
        oc.width = oc.height = sz;
        const ctx2 = g();
        ctx2.fillStyle = c;
        const cx2 = sz / 2, cy2 = sz / 2, or = sz * 0.28, ir = sz * 0.12;
        ctx2.beginPath();
        for (let i = 0; i < 10; i++) {
          const a = i * Math.PI / 5 - Math.PI / 2;
          const r2 = i % 2 === 0 ? or : ir;
          i === 0 ? ctx2.moveTo(cx2 + Math.cos(a) * r2, cy2 + Math.sin(a) * r2) : ctx2.lineTo(cx2 + Math.cos(a) * r2, cy2 + Math.sin(a) * r2);
        }
        ctx2.closePath();
        ctx2.fill();
        break;
      }
      case "hexagons": {
        const r = s * 0.4, hw = Math.sqrt(3) * r, hh = r * 2;
        oc.width = hw;
        oc.height = hh * 0.75 * 2;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(0.5, ps * 0.5);
        const dh = (x, y) => {
          ctx2.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = i * 60 * Math.PI / 180;
            i === 0 ? ctx2.moveTo(x + r * Math.cos(a), y + r * Math.sin(a)) : ctx2.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
          }
          ctx2.closePath();
          ctx2.stroke();
        };
        dh(0, 0);
        dh(hw, 0);
        dh(hw / 2, hh * 0.75);
        break;
      }
      case "triangles": {
        oc.width = s;
        oc.height = s * Math.sqrt(3) / 2;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(0.5, ps * 0.5);
        ctx2.beginPath();
        ctx2.moveTo(0, oc.height);
        ctx2.lineTo(s / 2, 0);
        ctx2.lineTo(s, oc.height);
        ctx2.closePath();
        ctx2.stroke();
        ctx2.beginPath();
        ctx2.moveTo(0, 0);
        ctx2.lineTo(s / 2, oc.height);
        ctx2.stroke();
        ctx2.beginPath();
        ctx2.moveTo(s, 0);
        ctx2.lineTo(s / 2, oc.height);
        ctx2.stroke();
        break;
      }
      case "noise": {
        oc.width = oc.height = 300;
        const ctx2 = g();
        const rng = seededRandom(42);
        for (let i = 0; i < 1200 * layer.scale; i++) {
          ctx2.fillStyle = c;
          ctx2.globalAlpha = rng() * 0.7;
          ctx2.beginPath();
          ctx2.arc(rng() * 300, rng() * 300, rng() * 2, 0, Math.PI * 2);
          ctx2.fill();
        }
        ctx2.globalAlpha = 1;
        break;
      }
      case "grid": {
        oc.width = oc.height = s;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(0.5, ps * 0.4);
        ctx2.strokeRect(0, 0, s, s);
        break;
      }
      case "diamonds": {
        const ds = s * 0.9;
        oc.width = oc.height = ds;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(0.5, ps * 0.5);
        const h2 = ds / 2;
        ctx2.beginPath();
        ctx2.moveTo(h2, 0);
        ctx2.lineTo(ds, h2);
        ctx2.lineTo(h2, ds);
        ctx2.lineTo(0, h2);
        ctx2.closePath();
        ctx2.stroke();
        break;
      }
      case "scales": {
        const sc = s;
        oc.width = sc;
        oc.height = sc * 0.55;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(0.5, ps * 0.5);
        const r2 = sc / 2;
        ctx2.beginPath();
        ctx2.arc(0, 0, r2, 0, Math.PI);
        ctx2.stroke();
        ctx2.beginPath();
        ctx2.arc(sc, 0, r2, 0, Math.PI);
        ctx2.stroke();
        ctx2.beginPath();
        ctx2.arc(sc / 2, oc.height, r2, 0, Math.PI);
        ctx2.stroke();
        break;
      }
      case "bricks": {
        const bw = s * 1.8, bh = s * 0.7;
        oc.width = bw;
        oc.height = bh * 2;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(0.5, ps * 0.5);
        ctx2.strokeRect(0, 0, bw, bh);
        ctx2.beginPath();
        ctx2.moveTo(bw / 2, 0);
        ctx2.lineTo(bw / 2, bh);
        ctx2.stroke();
        ctx2.strokeRect(0, bh, bw, bh);
        ctx2.beginPath();
        ctx2.moveTo(bw * 0.25, bh);
        ctx2.lineTo(bw * 0.25, bh * 2);
        ctx2.stroke();
        ctx2.beginPath();
        ctx2.moveTo(bw * 0.75, bh);
        ctx2.lineTo(bw * 0.75, bh * 2);
        ctx2.stroke();
        break;
      }
      case "plus": {
        oc.width = oc.height = s * 1.2;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(1, ps * layer.scale * 0.9);
        ctx2.lineCap = "round";
        const cx3 = oc.width / 2, arm = s * 0.3;
        ctx2.beginPath();
        ctx2.moveTo(cx3 - arm, cx3);
        ctx2.lineTo(cx3 + arm, cx3);
        ctx2.stroke();
        ctx2.beginPath();
        ctx2.moveTo(cx3, cx3 - arm);
        ctx2.lineTo(cx3, cx3 + arm);
        ctx2.stroke();
        break;
      }
      case "arrows": {
        oc.width = s * 1.4;
        oc.height = s * 0.8;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(1, ps * layer.scale * 0.8);
        ctx2.lineCap = "round";
        ctx2.lineJoin = "round";
        const w2 = oc.width, h2 = oc.height;
        ctx2.beginPath();
        ctx2.moveTo(0, h2 / 2);
        ctx2.lineTo(w2 * 0.7, h2 / 2);
        ctx2.stroke();
        ctx2.beginPath();
        ctx2.moveTo(w2 * 0.4, h2 * 0.1);
        ctx2.lineTo(w2 * 0.7, h2 / 2);
        ctx2.lineTo(w2 * 0.4, h2 * 0.9);
        ctx2.stroke();
        break;
      }
      case "confetti": {
        oc.width = oc.height = 200;
        const ctx2 = g();
        const rng = seededRandom(77);
        for (let i = 0; i < 60 * layer.scale; i++) {
          ctx2.fillStyle = c;
          ctx2.globalAlpha = 0.5 + rng() * 0.5;
          ctx2.save();
          ctx2.translate(rng() * 200, rng() * 200);
          ctx2.rotate(rng() * Math.PI * 2);
          const w3 = 4 + rng() * 8, h3 = 2 + rng() * 5;
          ctx2.fillRect(-w3 / 2, -h3 / 2, w3, h3);
          ctx2.restore();
        }
        ctx2.globalAlpha = 1;
        break;
      }
      case "spirals": {
        oc.width = oc.height = s * 2;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(0.5, ps * 0.6);
        const cx4 = oc.width / 2, cy4 = oc.height / 2;
        ctx2.beginPath();
        for (let a = 0; a < Math.PI * 6; a += 0.05) {
          const r3 = a / (Math.PI * 6) * (s * 0.85);
          const x = cx4 + Math.cos(a) * r3, y = cy4 + Math.sin(a) * r3;
          a === 0 ? ctx2.moveTo(x, y) : ctx2.lineTo(x, y);
        }
        ctx2.stroke();
        break;
      }
      case "polka": {
        oc.width = oc.height = s * 1.5;
        const ctx2 = g();
        const r4 = s * 0.35;
        const grad = ctx2.createRadialGradient(oc.width / 2, oc.height / 2, 0, oc.width / 2, oc.height / 2, r4);
        grad.addColorStop(0, c);
        grad.addColorStop(0.7, c);
        grad.addColorStop(1, c + "00");
        ctx2.fillStyle = grad;
        ctx2.beginPath();
        ctx2.arc(oc.width / 2, oc.height / 2, r4, 0, Math.PI * 2);
        ctx2.fill();
        break;
      }
      case "leaf": {
        oc.width = oc.height = s * 1.2;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(0.5, ps * 0.5);
        const cx5 = oc.width / 2, cy5 = oc.height / 2, r5 = s * 0.4;
        ctx2.beginPath();
        ctx2.arc(cx5 - r5 * 0.3, cy5, r5, -Math.PI / 3, Math.PI / 3);
        ctx2.arc(cx5 + r5 * 0.3, cy5, r5, Math.PI - Math.PI / 3, Math.PI + Math.PI / 3);
        ctx2.closePath();
        ctx2.stroke();
        ctx2.beginPath();
        ctx2.moveTo(cx5 - r5 * 0.25, cy5 - r5 * 0.5);
        ctx2.lineTo(cx5 + r5 * 0.25, cy5 + r5 * 0.5);
        ctx2.stroke();
        break;
      }
      case "checker": {
        oc.width = oc.height = s * 2;
        const ctx2 = g();
        ctx2.fillStyle = c;
        ctx2.fillRect(0, 0, s, s);
        ctx2.fillRect(s, s, s, s);
        break;
      }
      case "zigzag": {
        oc.width = s;
        oc.height = s * 0.5;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(1, ps * layer.scale * 0.8);
        ctx2.lineJoin = "miter";
        const zh = oc.height;
        ctx2.beginPath();
        ctx2.moveTo(0, zh * 0.75);
        ctx2.lineTo(s * 0.25, zh * 0.25);
        ctx2.lineTo(s * 0.5, zh * 0.75);
        ctx2.lineTo(s * 0.75, zh * 0.25);
        ctx2.lineTo(s, zh * 0.75);
        ctx2.stroke();
        break;
      }
      case "cubes": {
        const r6 = s * 0.45, hw6 = Math.sqrt(3) * r6;
        oc.width = hw6;
        oc.height = r6 * 3;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(0.5, ps * 0.5);
        ctx2.lineJoin = "round";
        const cube = (x, y) => {
          ctx2.beginPath();
          for (let k = 0; k < 6; k++) {
            const a2 = (k * 60 - 90) * Math.PI / 180;
            const vx = x + r6 * Math.cos(a2), vy = y + r6 * Math.sin(a2);
            k === 0 ? ctx2.moveTo(vx, vy) : ctx2.lineTo(vx, vy);
          }
          ctx2.closePath();
          ctx2.stroke();
          for (const deg of [-150, -30, 90]) {
            const a2 = deg * Math.PI / 180;
            ctx2.beginPath();
            ctx2.moveTo(x, y);
            ctx2.lineTo(x + r6 * Math.cos(a2), y + r6 * Math.sin(a2));
            ctx2.stroke();
          }
        };
        cube(0, 0);
        cube(hw6, 0);
        cube(hw6 / 2, r6 * 1.5);
        cube(0, r6 * 3);
        cube(hw6, r6 * 3);
        break;
      }
      case "circuit": {
        const cs2 = s * 3;
        oc.width = oc.height = cs2;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.fillStyle = c;
        ctx2.lineWidth = Math.max(0.6, ps * layer.scale * 0.5);
        ctx2.lineCap = "round";
        const rng = seededRandom(99);
        const grid2 = cs2 / 6;
        for (let n = 0; n < 8; n++) {
          let x = Math.round(rng() * 6) * grid2, y = Math.round(rng() * 6) * grid2;
          ctx2.beginPath();
          ctx2.moveTo(x, y);
          const steps = 2 + Math.floor(rng() * 3);
          for (let st = 0; st < steps; st++) {
            const dist = (1 + Math.floor(rng() * 2)) * grid2 * (rng() > 0.5 ? 1 : -1);
            if (rng() > 0.5) x += dist;
            else y += dist;
            ctx2.lineTo(x, y);
          }
          ctx2.stroke();
          ctx2.beginPath();
          ctx2.arc(x, y, ctx2.lineWidth * 2, 0, Math.PI * 2);
          ctx2.fill();
        }
        break;
      }
      case "topo": {
        const ts2 = s * 4;
        oc.width = oc.height = ts2;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(0.5, ps * 0.5);
        const cx6 = ts2 / 2, cy6 = ts2 / 2;
        for (let ring = 1; ring <= 6; ring++) {
          const base = ring / 6 * ts2 * 0.48;
          ctx2.beginPath();
          for (let a4 = 0; a4 <= Math.PI * 2 + 0.05; a4 += 0.08) {
            const wob = Math.sin(a4 * 3 + ring * 1.7) * base * 0.12 + Math.sin(a4 * 5 + ring) * base * 0.06;
            const rr = base + wob;
            const x = cx6 + Math.cos(a4) * rr, y = cy6 + Math.sin(a4) * rr;
            a4 === 0 ? ctx2.moveTo(x, y) : ctx2.lineTo(x, y);
          }
          ctx2.closePath();
          ctx2.stroke();
        }
        break;
      }
      case "crosses": {
        oc.width = oc.height = s * 1.3;
        const ctx2 = g();
        ctx2.strokeStyle = c;
        ctx2.lineWidth = Math.max(1, ps * layer.scale * 0.8);
        ctx2.lineCap = "round";
        const m = oc.width / 2, arm2 = s * 0.22;
        ctx2.beginPath();
        ctx2.moveTo(m - arm2, m - arm2);
        ctx2.lineTo(m + arm2, m + arm2);
        ctx2.moveTo(m + arm2, m - arm2);
        ctx2.lineTo(m - arm2, m + arm2);
        ctx2.stroke();
        break;
      }
      default:
        oc.width = oc.height = 1;
    }
    return oc;
  }
  function drawPatternLayer(ctx, layer, w, h, ps, timeSec) {
    if (!layer.visible || layer.pattern === "none") return;
    ctx.save();
    const a = layer.anim;
    let opacity = layer.opacity;
    let rotation = layer.rotation;
    let scale = 1;
    if (a?.enabled) {
      const wv = wave(timeSec, a.duration, a.delay);
      const rv = ramp(timeSec, a.duration, a.delay);
      if (a.type === "spin") rotation += rv * 360 * a.amplitude;
      if (a.type === "pulse") scale = 1 + wv * 0.4 * a.amplitude;
      if (a.type === "fade") opacity = Math.max(0, opacity * (0.5 + 0.5 * wv) * (a.amplitude * 1.5 + (1 - a.amplitude)));
      if (a.type === "shimmer") opacity = opacity * (0.3 + 0.7 * Math.abs(wv) * a.amplitude + (1 - a.amplitude));
      if (a.type === "zoom") scale = 1 + wv * 0.6 * a.amplitude;
      if (a.type === "glitch") {
        const gs = seededRandom(Math.floor(timeSec * 15) * 100);
        if (gs() < a.amplitude * 0.7) {
          rotation += (gs() - 0.5) * 8 * a.amplitude;
          opacity *= gs() > 0.2 ? 1 : 0.2;
        }
      }
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
    ctx.globalCompositeOperation = layer.blendMode ?? "source-over";
    const bf = layerBlurFilter(layer.blur, w, h);
    if (bf) ctx.filter = bf;
    const tile = buildPatternTile(layer, ps * scale);
    const pat = ctx.createPattern(tile, "repeat");
    if (!pat) {
      ctx.restore();
      return;
    }
    if (rotation !== 0) {
      ctx.translate(w / 2, h / 2);
      ctx.rotate(rotation * Math.PI / 180);
      ctx.translate(-w, -h);
      ctx.fillStyle = pat;
      ctx.fillRect(-w, -h, w * 3, h * 3);
    } else {
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  }
  function drawTextLayer(ctx, layer, w, h, timeSec) {
    if (!layer.visible || !layer.text.trim()) return;
    ctx.save();
    const a = layer.anim;
    let opacity = layer.opacity;
    let x = layer.x, y = layer.y;
    let rotation = layer.rotation;
    let scale = 1;
    let shearX = 0;
    if (a?.enabled) {
      const wv = wave(timeSec, a.duration, a.delay);
      const rv = ramp(timeSec, a.duration, a.delay);
      const amp = a.amplitude;
      if (a.type === "spin") rotation += rv * 360 * amp;
      if (a.type === "float") y += wv * 0.06 * amp;
      if (a.type === "bounce") y -= Math.abs(wv) * 0.08 * amp;
      if (a.type === "drift") x = (layer.x + rv * 0.3 * amp) % 1;
      if (a.type === "pulse") scale = 1 + wv * 0.35 * amp;
      if (a.type === "zoom") scale = 1 + wv * 0.6 * amp;
      if (a.type === "fade") opacity = Math.max(0, opacity * (0.5 + 0.5 * wv) * (amp * 1.5 + (1 - amp)));
      if (a.type === "swing") rotation += wv * 20 * amp;
      if (a.type === "shimmer") opacity = opacity * (0.4 + 0.6 * Math.abs(Math.sin(timeSec * 8 * amp)));
      if (a.type === "wave") shearX = Math.sin(timeSec * (Math.PI * 2 / a.duration) + a.delay) * 0.25 * amp;
      if (a.type === "glitch") {
        const gs = seededRandom(Math.floor(timeSec * 20) * 1337);
        if (gs() < amp * 0.8) {
          x += (gs() - 0.5) * 0.04 * amp;
          y += (gs() - 0.5) * 0.015 * amp;
          opacity *= gs() > 0.15 ? 1 : 0.05;
        }
      }
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
    ctx.globalCompositeOperation = layer.blendMode ?? "source-over";
    const bf = layerBlurFilter(layer.blur, w, h);
    if (bf) ctx.filter = bf;
    const fs = Math.round(layer.fontSize / 100 * h) * scale;
    ctx.font = `${layer.italic ? "italic " : ""}${layer.bold ? "bold " : ""}${fs}px "${layer.fontFamily}", sans-serif`;
    ctx.textAlign = layer.align;
    ctx.textBaseline = "middle";
    ctx.translate(x * w, y * h);
    ctx.rotate(rotation * Math.PI / 180);
    if (shearX !== 0) ctx.transform(1, 0, shearX, 1, 0, 0);
    let textStr = layer.text;
    if (textStr.includes("{")) {
      const now = /* @__PURE__ */ new Date();
      textStr = textStr.replace(/\{time\}/g, now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })).replace(/\{date\}/g, now.toLocaleDateString()).replace(/\{day\}/g, now.toLocaleDateString(void 0, { weekday: "long" })).replace(/\{year\}/g, String(now.getFullYear()));
    }
    const curve = layer.curve ?? 0;
    const ls = (layer.letterSpacing ?? 0) / 100 * fs;
    if (!curve && ls) ctx.letterSpacing = `${ls}px`;
    const lines = textStr.split("\n");
    const lh = fs * 1.25;
    const totalH = lines.length * lh;
    const drawLine = (line, ly, mode) => {
      if (!curve) {
        if (mode === "fill") ctx.fillText(line, 0, ly);
        else ctx.strokeText(line, 0, ly);
        return;
      }
      const chars = [...line];
      if (!chars.length) return;
      const widths = chars.map((c) => ctx.measureText(c).width);
      const total = widths.reduce((s, v) => s + v, 0) + ls * (chars.length - 1);
      const span = Math.abs(curve) / 100 * Math.PI;
      const R = Math.max(total / Math.max(span, 0.01), fs);
      const prevAlign = ctx.textAlign;
      ctx.textAlign = "center";
      let acc = -total / 2;
      for (let ci = 0; ci < chars.length; ci++) {
        const ang = (acc + widths[ci] / 2) / R;
        ctx.save();
        if (curve > 0) {
          ctx.translate(Math.sin(ang) * R, ly + R - Math.cos(ang) * R);
          ctx.rotate(ang);
        } else {
          ctx.translate(Math.sin(ang) * R, ly - R + Math.cos(ang) * R);
          ctx.rotate(-ang);
        }
        if (mode === "fill") ctx.fillText(chars[ci], 0, 0);
        else ctx.strokeText(chars[ci], 0, 0);
        ctx.restore();
        acc += widths[ci] + ls;
      }
      ctx.textAlign = prevAlign;
    };
    let fillStyle = layer.color;
    if (layer.colorMode === "gradient" && layer.textGradient && layer.textGradient.colors.length >= 2) {
      const tg = layer.textGradient;
      const angleRad = (tg.angle - 90) * Math.PI / 180;
      const maxWidth = Math.max(1, ...lines.map((l) => ctx.measureText(l).width));
      const len = Math.max(maxWidth, totalH);
      const grad = ctx.createLinearGradient(
        -Math.cos(angleRad) * len / 2,
        -Math.sin(angleRad) * len / 2,
        Math.cos(angleRad) * len / 2,
        Math.sin(angleRad) * len / 2
      );
      tg.colors.forEach((c, i) => grad.addColorStop(i / (tg.colors.length - 1), c));
      fillStyle = grad;
    }
    if (layer.shadowBlur > 0) {
      ctx.shadowColor = layer.shadowColor;
      ctx.shadowBlur = layer.shadowBlur * (h / 1080);
    }
    if ((layer.glow ?? 0) > 0) {
      ctx.save();
      ctx.shadowColor = layer.glowColor ?? layer.color;
      ctx.shadowBlur = (layer.glow ?? 0) * (h / 1080);
      ctx.fillStyle = fillStyle;
      for (let pass = 0; pass < 2; pass++) {
        lines.forEach((line, i) => drawLine(line, i * lh - totalH / 2 + lh / 2, "fill"));
      }
      ctx.restore();
    }
    if (a?.enabled && a.type === "glitch") {
      const gs2 = seededRandom(Math.floor(timeSec * 20) * 999);
      if (gs2() < a.amplitude * 0.6) {
        const off = gs2() * 12 * a.amplitude;
        ctx.save();
        ctx.globalAlpha *= 0.5;
        ctx.globalCompositeOperation = "screen";
        ctx.fillStyle = "#ff0033";
        ctx.translate(-off, 0);
        lines.forEach((line, i) => drawLine(line, i * lh - totalH / 2 + lh / 2, "fill"));
        ctx.fillStyle = "#0033ff";
        ctx.translate(off * 2, 0);
        lines.forEach((line, i) => drawLine(line, i * lh - totalH / 2 + lh / 2, "fill"));
        ctx.restore();
      }
    }
    lines.forEach((line, i) => {
      const ly = i * lh - totalH / 2 + lh / 2;
      if (layer.outline) {
        ctx.strokeStyle = layer.outlineColor;
        ctx.lineWidth = fs * 0.05;
        ctx.lineJoin = "round";
        drawLine(line, ly, "stroke");
      }
      ctx.fillStyle = fillStyle;
      drawLine(line, ly, "fill");
    });
    ctx.restore();
  }
  function drawEmojiLayer(ctx, layer, w, h, timeSec) {
    if (!layer.visible || !layer.emoji) return;
    ctx.save();
    const a = layer.anim;
    let opacity = layer.opacity;
    let x = layer.x, y = layer.y;
    let rotation = layer.rotation;
    let scale = 1;
    if (a?.enabled) {
      const wv = wave(timeSec, a.duration, a.delay);
      const rv = ramp(timeSec, a.duration, a.delay);
      const amp = a.amplitude;
      if (a.type === "spin") rotation += rv * 360 * amp;
      if (a.type === "float") y += wv * 0.06 * amp;
      if (a.type === "bounce") y -= Math.abs(wv) * 0.08 * amp;
      if (a.type === "drift") x = (layer.x + rv * 0.4 * amp) % 1;
      if (a.type === "pulse") scale = 1 + wv * 0.5 * amp;
      if (a.type === "zoom") scale = 1 + wv * 0.8 * amp;
      if (a.type === "fade") opacity = Math.max(0, opacity * (0.5 + 0.5 * wv) * (amp * 1.5 + (1 - amp)));
      if (a.type === "swing") rotation += wv * 25 * amp;
      if (a.type === "shimmer") opacity = opacity * (0.4 + 0.6 * Math.abs(Math.sin(timeSec * 6 * amp)));
      if (a.type === "wave") scale = 1 + Math.sin(timeSec * (Math.PI * 2 / a.duration)) * 0.25 * amp;
      if (a.type === "glitch") {
        const gs = seededRandom(Math.floor(timeSec * 18) * 2023);
        if (gs() < amp * 0.75) {
          x += (gs() - 0.5) * 0.05 * amp;
          y += (gs() - 0.5) * 0.02 * amp;
          opacity *= gs() > 0.2 ? 1 : 0.1;
        }
      }
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
    ctx.globalCompositeOperation = layer.blendMode ?? "source-over";
    const ebf = layerBlurFilter(layer.blur, w, h);
    if (ebf) ctx.filter = ebf;
    const sz = Math.round(layer.size / 100 * h) * scale;
    ctx.font = `${sz}px serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if ((layer.glow ?? 0) > 0) {
      ctx.shadowColor = layer.glowColor ?? "#ffffff";
      ctx.shadowBlur = (layer.glow ?? 0) * (h / 1080);
    }
    if (layer.layout === "single") {
      ctx.translate(x * w, y * h);
      ctx.rotate(rotation * Math.PI / 180);
      ctx.fillText(layer.emoji, 0, 0);
    } else if (layer.layout === "scatter") {
      const rng = seededRandom(layer.seed);
      for (let i = 0; i < layer.count; i++) {
        const bx = rng() * w, by = rng() * h;
        const rot = rng() * Math.PI * 2;
        let px = bx, py = by;
        if (a?.enabled) {
          const wv = wave(timeSec + i * 0.2, a.duration, a.delay);
          const rv = ramp(timeSec + i * 0.1, a.duration, a.delay);
          if (a.type === "float") py += wv * 0.05 * h * a.amplitude;
          if (a.type === "bounce") py -= Math.abs(wv) * 0.06 * h * a.amplitude;
          if (a.type === "drift") px = (bx + rv * 0.5 * w * a.amplitude) % (w + sz) - sz / 2;
        }
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(a?.type === "spin" ? rot + ramp(timeSec, a.duration, a.delay) * Math.PI * 2 * a.amplitude : rot);
        ctx.fillText(layer.emoji, 0, 0);
        ctx.restore();
      }
    } else if (layer.layout === "grid") {
      const sp = layer.spacing * (h / 1080);
      for (let row = 0; row * sp < h + sz; row++) {
        for (let col = 0; col * sp < w + sz; col++) {
          ctx.fillText(layer.emoji, col * sp, row * sp);
        }
      }
    }
    ctx.restore();
  }
  function drawGenLayer(ctx, layer, w, h, timeSec) {
    if (!layer.visible) return;
    ctx.save();
    const bf = layerBlurFilter(layer.blur, w, h);
    if (bf) ctx.filter = bf;
    ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
    ctx.globalCompositeOperation = layer.blendMode ?? "source-over";
    const rng = seededRandom(layer.seed);
    const t = timeSec * layer.speed;
    const lw = Math.max(0.3, layer.lineWidth * (Math.min(w, h) / 1080));
    const so = layer.seed % 100 * 0.137;
    if (layer.preset === "flow") {
      const stepLen = Math.min(w, h) * 0.01 * layer.scale;
      const f = 2 / Math.max(0.2, layer.scale);
      for (let i = 0; i < layer.density; i++) {
        let x = rng() * w, y = rng() * h;
        ctx.strokeStyle = mixHex(layer.color, layer.color2, rng());
        ctx.lineWidth = lw * (0.4 + rng());
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let s = 0; s < 60; s++) {
          const a = (fbm(x / w * f + so, y / h * f + t * 0.1, layer.seed, 3) - 0.47) * Math.PI * 4;
          x += Math.cos(a) * stepLen;
          y += Math.sin(a) * stepLen;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    } else if (layer.preset === "waves") {
      const lineCount = Math.max(4, Math.round(layer.density / 4));
      const segs = 200;
      for (let li = 0; li < lineCount; li++) {
        const baseY = (li + 0.5) / lineCount * h;
        ctx.strokeStyle = mixHex(layer.color, layer.color2, li / Math.max(1, lineCount - 1));
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (let s = 0; s <= segs; s++) {
          const nx = s / segs;
          const amp = h * 0.05 * layer.scale * Math.sin(nx * Math.PI);
          const y = baseY + Math.sin(nx * Math.PI * 6 + li * 0.7 + so + t) * amp + Math.sin(nx * 13 - li + so * 2 + t * 1.7) * amp * 0.3;
          s === 0 ? ctx.moveTo(nx * w, y) : ctx.lineTo(nx * w, y);
        }
        ctx.stroke();
      }
    } else if (layer.preset === "rings") {
      const cx = (0.3 + rng() * 0.4) * w, cy = (0.3 + rng() * 0.4) * h;
      const ringCount = Math.max(3, Math.round(layer.density / 10));
      for (let i = 0; i < ringCount; i++) {
        const radius = (i + 1) / ringCount * Math.min(w, h) * 0.45 * layer.scale;
        const k = i / Math.max(1, ringCount - 1);
        const spin = rng() * Math.PI * 2 + t * 0.3 * (i % 2 === 0 ? 1 : -1);
        ctx.strokeStyle = mixHex(layer.color, layer.color2, k);
        ctx.lineWidth = lw;
        const dash = 4 + rng() * 40;
        ctx.setLineDash(rng() > 0.4 ? [dash * lw, (0.4 + rng()) * dash * lw] : []);
        ctx.lineDashOffset = spin * radius;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        const dotA = spin * 2 + i;
        ctx.fillStyle = mixHex(layer.color, layer.color2, 1 - k);
        ctx.beginPath();
        ctx.arc(cx + Math.cos(dotA) * radius, cy + Math.sin(dotA) * radius, lw * 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (layer.preset === "poly") {
      const cols = Math.min(24, Math.max(3, Math.round(Math.sqrt(layer.density))));
      const rows = Math.max(2, Math.round(cols * (h / w)));
      const pts = [];
      for (let r = 0; r <= rows; r++) {
        pts[r] = [];
        for (let c = 0; c <= cols; c++) {
          const edgeX = c === 0 || c === cols, edgeY = r === 0 || r === rows;
          pts[r][c] = {
            x: c / cols * w + (edgeX ? 0 : (rng() - 0.5) * (w / cols) * 0.8),
            y: r / rows * h + (edgeY ? 0 : (rng() - 0.5) * (h / rows) * 0.8)
          };
        }
      }
      const tri = (a, b, c2) => {
        const k = Math.max(0, Math.min(1, ((a.x + b.x + c2.x) / 3 / w + (a.y + b.y + c2.y) / 3 / h) / 2 + (rng() - 0.5) * 0.25));
        ctx.fillStyle = mixHex(layer.color, layer.color2, k);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineTo(c2.x, c2.y);
        ctx.closePath();
        ctx.fill();
      };
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          tri(pts[r][c], pts[r][c + 1], pts[r + 1][c]);
          tri(pts[r][c + 1], pts[r + 1][c + 1], pts[r + 1][c]);
        }
      }
    } else if (layer.preset === "ribbons") {
      const bands = Math.max(2, Math.round(layer.density / 25));
      const segs = 120;
      for (let b = 0; b < bands; b++) {
        const yc = (b + 0.5) / bands * h;
        const thickness = h * (0.08 + rng() * 0.12) * layer.scale;
        const phase = rng() * Math.PI * 2;
        const grad = ctx.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, mixHex(layer.color, layer.color2, rng() * 0.4));
        grad.addColorStop(1, mixHex(layer.color, layer.color2, 0.6 + rng() * 0.4));
        ctx.fillStyle = grad;
        ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity)) * 0.55;
        const topY = (nx) => yc + Math.sin(nx * Math.PI * 3 + phase + t) * h * 0.08 * layer.scale + Math.sin(nx * 7 - phase + t * 0.6) * h * 0.03 * layer.scale;
        ctx.beginPath();
        for (let s = 0; s <= segs; s++) {
          const nx = s / segs;
          s === 0 ? ctx.moveTo(nx * w, topY(nx)) : ctx.lineTo(nx * w, topY(nx));
        }
        for (let s = segs; s >= 0; s--) {
          const nx = s / segs;
          ctx.lineTo(nx * w, topY(nx) + thickness);
        }
        ctx.closePath();
        ctx.fill();
      }
    } else if (layer.preset === "voronoi") {
      const cells = Math.max(4, Math.round(layer.density * 0.5));
      const pts = Array.from({ length: cells }, () => ({
        x: rng(),
        y: rng() * (h / w),
        k: rng(),
        ph: rng() * Math.PI * 2,
        dx: (rng() - 0.5) * 0.05,
        dy: (rng() - 0.5) * 0.05
      }));
      const [r1, g1, b1] = hexRgb(layer.color), [r2, g2, b2] = hexRgb(layer.color2);
      drawField(ctx, w, h, 240, (x, y) => {
        let best = 1e9, second = 1e9, bk = 0;
        for (const p of pts) {
          const px = p.x + Math.sin(t * 0.5 + p.ph) * p.dx;
          const py = p.y + Math.cos(t * 0.4 + p.ph) * p.dy;
          const dx = x - px, dy = y - py;
          const d2 = dx * dx + dy * dy;
          if (d2 < best) {
            second = best;
            best = d2;
            bk = p.k;
          } else if (d2 < second) second = d2;
        }
        const edge = Math.sqrt(second) - Math.sqrt(best);
        const shade = Math.min(1, edge * 40 / Math.max(0.2, layer.scale));
        const k = bk;
        return [
          (r1 + (r2 - r1) * k) * shade,
          (g1 + (g2 - g1) * k) * shade,
          (b1 + (b2 - b1) * k) * shade
        ];
      });
    } else if (layer.preset === "metaballs") {
      const n = Math.max(3, Math.round(layer.density / 8));
      const balls = Array.from({ length: n }, () => ({
        x: rng(),
        y: rng() * (h / w),
        r: (0.03 + rng() * 0.08) * layer.scale,
        sx: (rng() - 0.5) * 2,
        sy: (rng() - 0.5) * 2,
        ph: rng() * Math.PI * 2
      }));
      const [r1, g1, b1] = hexRgb(layer.color), [r2, g2, b2] = hexRgb(layer.color2);
      drawField(ctx, w, h, 260, (x, y) => {
        let f = 0;
        for (const b of balls) {
          const bx = b.x + Math.sin(t * 0.5 * b.sx + b.ph) * 0.12;
          const by = b.y + Math.cos(t * 0.5 * b.sy + b.ph) * 0.12;
          const dx = x - bx, dy = y - by;
          f += b.r * b.r / (dx * dx + dy * dy + 1e-6);
        }
        if (f < 1) return [0, 0, 0, 0];
        const k = Math.min(1, (f - 1) * 0.5);
        return [r1 + (r2 - r1) * k, g1 + (g2 - g1) * k, b1 + (b2 - b1) * k, 255];
      });
    } else if (layer.preset === "plasma") {
      const [r1, g1, b1] = hexRgb(layer.color), [r2, g2, b2] = hexRgb(layer.color2);
      const f = 3 / Math.max(0.2, layer.scale);
      drawField(ctx, w, h, 300, (x, y) => {
        const v = fbm(x * f + so, y * f + t * 0.15, layer.seed, 4) + 0.25 * Math.sin((x * f * 1.7 + y * f * 1.3 + t * 0.5) * Math.PI);
        const k = Math.max(0, Math.min(1, v));
        return [r1 + (r2 - r1) * k, g1 + (g2 - g1) * k, b1 + (b2 - b1) * k, 255];
      });
    } else if (layer.preset === "nebula") {
      const [r1, g1, b1] = hexRgb(layer.color), [r2, g2, b2] = hexRgb(layer.color2);
      const f = 2.2 / Math.max(0.2, layer.scale);
      drawField(ctx, w, h, 280, (x, y) => {
        const v = fbm(x * f + so, y * f + t * 0.05, layer.seed, 5);
        const dens = Math.max(0, Math.min(1, (v - 0.35) * 2.4));
        const k = Math.max(0, Math.min(1, fbm(x * f * 1.8 - so, y * f * 1.8, layer.seed + 7, 3) * 1.6));
        return [r1 + (r2 - r1) * k, g1 + (g2 - g1) * k, b1 + (b2 - b1) * k, Math.round(dens * 255)];
      });
      const alpha = Math.max(0, Math.min(1, layer.opacity));
      const stars = Math.round(layer.density * 1.5);
      for (let i = 0; i < stars; i++) {
        const sx = rng() * w, sy = rng() * h, ph = rng() * Math.PI * 2;
        const sz = lw * (0.3 + rng() * 0.9);
        ctx.globalAlpha = alpha * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 2 + ph)));
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(sx, sy, sz, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = alpha;
    } else if (layer.preset === "aurora") {
      const curtains = Math.max(2, Math.round(layer.density / 12));
      const segs = 80;
      for (let i = 0; i < curtains; i++) {
        const baseX = rng() * w;
        const thickness = w * (0.03 + rng() * 0.09) * layer.scale;
        const ph = rng() * Math.PI * 2;
        const col = mixHex(layer.color, layer.color2, rng());
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, col + "00");
        grad.addColorStop(0.4, col + "cc");
        grad.addColorStop(1, col + "00");
        ctx.fillStyle = grad;
        const edgeX = (ny) => baseX + Math.sin(ny * 3 + ph + t * 0.7) * w * 0.05 * layer.scale + (fbm(ny * 2 + so, i * 3.1, layer.seed + i, 3) - 0.47) * w * 0.12 * layer.scale;
        ctx.beginPath();
        for (let s = 0; s <= segs; s++) {
          const ny = s / segs;
          const x = edgeX(ny);
          s === 0 ? ctx.moveTo(x, ny * h) : ctx.lineTo(x, ny * h);
        }
        for (let s = segs; s >= 0; s--) {
          const ny = s / segs;
          ctx.lineTo(edgeX(ny) + thickness, ny * h);
        }
        ctx.closePath();
        ctx.fill();
      }
    } else if (layer.preset === "truchet") {
      const cols = Math.max(2, Math.round(14 / Math.max(0.2, layer.scale)));
      const cell = w / cols;
      const rows = Math.ceil(h / cell);
      ctx.lineCap = "round";
      ctx.lineWidth = lw * 2;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const flip = rng() > 0.5;
          ctx.strokeStyle = mixHex(layer.color, layer.color2, rng());
          const x0 = c * cell, y0 = r * cell;
          ctx.save();
          ctx.translate(x0 + cell / 2, y0 + cell / 2);
          ctx.rotate(Math.sin(t + r * 0.6 + c * 0.4) * 0.12);
          ctx.translate(-cell / 2, -cell / 2);
          ctx.beginPath();
          if (flip) {
            ctx.arc(0, 0, cell / 2, 0, Math.PI / 2);
            ctx.moveTo(cell, cell / 2);
            ctx.arc(cell, cell, cell / 2, Math.PI, Math.PI * 1.5);
          } else {
            ctx.arc(cell, 0, cell / 2, Math.PI / 2, Math.PI);
            ctx.moveTo(cell / 2, cell);
            ctx.arc(0, cell, cell / 2, Math.PI * 1.5, Math.PI * 2);
          }
          ctx.stroke();
          ctx.restore();
        }
      }
    } else if (layer.preset === "spirograph") {
      const curves = Math.max(1, Math.round(layer.density / 30));
      const cx = w / 2, cy = h / 2;
      const R = Math.min(w, h) * 0.42 * layer.scale;
      const steps = 720;
      for (let i = 0; i < curves; i++) {
        const rr = R * (0.15 + rng() * 0.5);
        const d = R * (0.1 + rng() * 0.6);
        const spin = rng() * Math.PI * 2 + t * 0.2;
        ctx.strokeStyle = mixHex(layer.color, layer.color2, i / Math.max(1, curves - 1));
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (let s = 0; s <= steps; s++) {
          const a = s / steps * Math.PI * 2 * 8 + spin;
          const q = (R - rr) / rr * a;
          const x = cx + (R - rr) * Math.cos(a) + d * Math.cos(q);
          const y = cy + (R - rr) * Math.sin(a) - d * Math.sin(q);
          s === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    } else if (layer.preset === "moire") {
      const span = Math.hypot(w, h);
      const rings = Math.max(20, Math.round(layer.density * 1.2));
      const gap = span / rings * Math.max(0.2, layer.scale);
      const ruling = (cx, cy, col) => {
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (let r = gap; r <= span; r += gap) {
          ctx.moveTo(cx + r, cy);
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
        }
        ctx.stroke();
      };
      const sep = w * 0.06 * (1 + Math.sin(t * 0.4) * 0.5);
      ruling(w / 2 - sep, h / 2, layer.color);
      ruling(w / 2 + sep, h / 2 + Math.sin(t * 0.3) * h * 0.02, layer.color2);
    } else if (layer.preset === "contours") {
      const levels = Math.max(3, Math.round(layer.density / 8));
      const gx = 90, gy = Math.max(2, Math.round(90 * (h / w)));
      const f = 2.5 / Math.max(0.2, layer.scale);
      const field = [];
      for (let j = 0; j <= gy; j++) {
        field[j] = [];
        for (let i = 0; i <= gx; i++) field[j][i] = fbm(i / gx * f + so, j / gy * f * (h / w) + t * 0.06, layer.seed, 4);
      }
      const cw = w / gx, chh = h / gy;
      for (let L = 1; L <= levels; L++) {
        const iso = 0.15 + L / (levels + 1) * 0.7;
        ctx.strokeStyle = mixHex(layer.color, layer.color2, L / levels);
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (let j = 0; j < gy; j++) {
          for (let i = 0; i < gx; i++) {
            const a = field[j][i], b = field[j][i + 1], c2 = field[j + 1][i + 1], d2 = field[j + 1][i];
            let idx = 0;
            if (a > iso) idx |= 8;
            if (b > iso) idx |= 4;
            if (c2 > iso) idx |= 2;
            if (d2 > iso) idx |= 1;
            if (idx === 0 || idx === 15) continue;
            const px = i * cw, py = j * chh;
            const ip = (v1, v2) => (iso - v1) / (v2 - v1 || 1e-6);
            const top = { x: px + ip(a, b) * cw, y: py };
            const right = { x: px + cw, y: py + ip(b, c2) * chh };
            const bottom = { x: px + ip(d2, c2) * cw, y: py + chh };
            const left = { x: px, y: py + ip(a, d2) * chh };
            const seg = (p, q) => {
              ctx.moveTo(p.x, p.y);
              ctx.lineTo(q.x, q.y);
            };
            switch (idx) {
              case 1:
              case 14:
                seg(left, bottom);
                break;
              case 2:
              case 13:
                seg(bottom, right);
                break;
              case 3:
              case 12:
                seg(left, right);
                break;
              case 4:
              case 11:
                seg(top, right);
                break;
              case 5:
                seg(left, top);
                seg(bottom, right);
                break;
              case 6:
              case 9:
                seg(top, bottom);
                break;
              case 7:
              case 8:
                seg(left, top);
                break;
              case 10:
                seg(left, bottom);
                seg(top, right);
                break;
            }
          }
        }
        ctx.stroke();
      }
    } else if (layer.preset === "mandala") {
      const spokes = Math.max(6, Math.round(layer.density / 4));
      const cx = w / 2, cy = h / 2;
      const R = Math.min(w, h) * 0.45 * layer.scale;
      const bands = Math.max(3, Math.round(2 + layer.scale * 3));
      const motif = Array.from({ length: bands }, (_, i) => ({
        r: 0.25 + i / bands * 0.75,
        size: 0.06 + rng() * 0.1,
        kind: rng(),
        k: rng(),
        petal: rng() > 0.4
      }));
      ctx.lineWidth = lw;
      for (const m of motif) {
        ctx.strokeStyle = mixHex(layer.color, layer.color2, m.k);
        ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity)) * 0.25;
        ctx.beginPath();
        ctx.arc(cx, cy, m.r * R, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
      for (let s = 0; s < spokes; s++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(s / spokes * Math.PI * 2 + t * 0.1);
        for (const m of motif) {
          const rr = m.r * R, sz = m.size * R;
          ctx.strokeStyle = mixHex(layer.color, layer.color2, m.k);
          ctx.beginPath();
          if (m.kind < 0.35) {
            ctx.arc(0, -rr, sz, 0, Math.PI * 2);
          } else if (m.kind < 0.6) {
            ctx.moveTo(-sz, -rr);
            ctx.lineTo(0, -rr - sz * 1.6);
            ctx.lineTo(sz, -rr);
            ctx.closePath();
          } else if (m.kind < 0.8) {
            ctx.moveTo(0, -rr + sz);
            ctx.quadraticCurveTo(-sz, -rr, 0, -rr - sz * 1.5);
            ctx.quadraticCurveTo(sz, -rr, 0, -rr + sz);
          } else {
            ctx.rect(-sz * 0.6, -rr - sz * 0.6, sz * 1.2, sz * 1.2);
          }
          ctx.stroke();
          if (m.petal) {
            ctx.beginPath();
            ctx.moveTo(0, -rr + sz);
            ctx.lineTo(0, -rr + sz * 2.4);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }
    ctx.restore();
  }
  function drawParticleLayer(ctx, layer, w, h, timeSec) {
    if (!layer.visible) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
    ctx.globalCompositeOperation = layer.blendMode ?? "source-over";
    const pbf = layerBlurFilter(layer.blur, w, h);
    if (pbf) ctx.filter = pbf;
    const rng = seededRandom(layer.seed);
    const count = layer.count;
    const spd = layer.speed;
    const sz = layer.size * (Math.min(w, h) / 1080);
    const col = layer.color;
    for (let i = 0; i < count; i++) {
      const bx = rng();
      const by = rng();
      const phase = rng();
      const spdMul = 0.6 + rng() * 0.8;
      const sizeMul = 0.4 + rng() * 1.2;
      const drift = (rng() - 0.5) * 2;
      const t = timeSec * spd * spdMul * 0.1;
      if (layer.preset === "snow") {
        const progress = (by + t + phase) % 1;
        const px = (bx + Math.sin(timeSec * 0.8 + i * 0.5) * 0.015 * drift) * w;
        const py = progress * h;
        const r = sz * sizeMul * 1.5;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(0.5, r), 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
      } else if (layer.preset === "rain") {
        const progress = (by + t * 2.5 + phase) % 1;
        const angle = -70 * Math.PI / 180;
        const px = (bx + progress * Math.cos(angle) * 0.3 * drift) * w;
        const py = progress * h;
        const len = sz * 4 * spdMul;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.sin(angle) * len, py + Math.cos(angle) * len);
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(0.5, sz * 0.4 * sizeMul);
        ctx.globalAlpha *= 0.6;
        ctx.stroke();
        ctx.globalAlpha = layer.opacity;
      } else if (layer.preset === "fireflies") {
        const freqX = 0.3 + rng() * 0.7;
        const freqY = 0.2 + rng() * 0.6;
        const wander = 0.05 + rng() * 0.08;
        const px = (bx + Math.sin(timeSec * freqX * spd * 0.5 + phase * Math.PI * 2) * wander) * w;
        const py = (by + Math.cos(timeSec * freqY * spd * 0.5 + phase * Math.PI * 2) * wander * 0.6) * h;
        const twinkle = 0.3 + 0.7 * Math.abs(Math.sin(timeSec * (1 + rng()) * 2 + phase * 10));
        const r = sz * sizeMul * 1.8;
        ctx.save();
        ctx.globalAlpha = layer.opacity * twinkle;
        ctx.shadowColor = col;
        ctx.shadowBlur = r * 4;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(0.5, r), 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.restore();
        ctx.globalAlpha = layer.opacity;
      } else if (layer.preset === "sparkles") {
        const lifespan = 0.8 + rng() * 0.4;
        const spawnInterval = lifespan * 1.2;
        const localT = (timeSec * spd * 0.15 + phase * spawnInterval) % spawnInterval;
        if (localT > lifespan) continue;
        const progress = localT / lifespan;
        const sparkOpacity = progress < 0.3 ? progress / 0.3 : 1 - (progress - 0.3) / 0.7;
        const px = bx * w;
        const py = by * h;
        const r = sz * sizeMul * 2 * (0.5 + 0.5 * sparkOpacity);
        ctx.save();
        ctx.globalAlpha = layer.opacity * sparkOpacity;
        ctx.translate(px, py);
        ctx.rotate(progress * Math.PI);
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(0.5, r * 0.3);
        ctx.lineCap = "round";
        for (let k = 0; k < 4; k++) {
          ctx.save();
          ctx.rotate(k * Math.PI / 4);
          ctx.beginPath();
          ctx.moveTo(0, -r);
          ctx.lineTo(0, r);
          ctx.stroke();
          ctx.restore();
        }
        ctx.restore();
        ctx.globalAlpha = layer.opacity;
      } else if (layer.preset === "confetti") {
        const progress = (by + t * 1.2 + phase) % 1;
        const px = (bx + Math.sin(timeSec * 1.5 + i) * 0.025 * drift) * w;
        const py = progress * h;
        const rot = rng() * Math.PI * 2 + timeSec * 2 * spdMul * drift;
        const cw = sz * (3 + sizeMul * 4), ch = sz * (1.5 + sizeMul * 2);
        const hueShift = i * 137.5 % 360;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(rot);
        ctx.fillStyle = col;
        ctx.filter = `${pbf} hue-rotate(${hueShift}deg)`.trim();
        ctx.fillRect(-cw / 2, -ch / 2, cw, ch);
        ctx.restore();
      } else if (layer.preset === "bubbles") {
        const progress = 1 - (by + t * 0.7 + phase) % 1;
        const px = (bx + Math.sin(timeSec * 0.6 + i * 0.8) * 0.02 * drift) * w;
        const py = progress * h;
        const r = sz * sizeMul * 3;
        ctx.save();
        ctx.globalAlpha = layer.opacity * 0.4;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(1, r), 0, Math.PI * 2);
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(0.5, r * 0.15);
        ctx.stroke();
        ctx.globalAlpha = layer.opacity * 0.6;
        ctx.beginPath();
        ctx.arc(px - r * 0.25, py - r * 0.25, r * 0.2, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.restore();
        ctx.globalAlpha = layer.opacity;
      } else if (layer.preset === "stars") {
        const px = bx * w, py = by * h;
        const twinkle = 0.25 + 0.75 * Math.abs(Math.sin(timeSec * spd * (0.6 + rng() * 1.4) + phase * Math.PI * 2));
        const r = sz * sizeMul * 1.4;
        ctx.save();
        ctx.globalAlpha = layer.opacity * twinkle;
        ctx.shadowColor = col;
        ctx.shadowBlur = r * 5;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(0.4, r), 0, Math.PI * 2);
        ctx.fill();
        if (i % 6 === 0) {
          ctx.strokeStyle = col;
          ctx.lineWidth = Math.max(0.4, r * 0.25);
          ctx.globalAlpha = layer.opacity * twinkle * 0.8;
          ctx.beginPath();
          ctx.moveTo(px - r * 4, py);
          ctx.lineTo(px + r * 4, py);
          ctx.moveTo(px, py - r * 4);
          ctx.lineTo(px, py + r * 4);
          ctx.stroke();
        }
        ctx.restore();
      } else if (layer.preset === "embers") {
        const pr = (by + t * 1.6 + phase) % 1;
        const px = (bx + Math.sin(timeSec * 1.2 + i * 0.7) * 0.02 * drift) * w;
        const py = (1 - pr) * h;
        const life = Math.sin(pr * Math.PI);
        const flicker = 0.7 + 0.3 * Math.sin(timeSec * 8 + i * 2.1);
        const r = sz * sizeMul * 1.3;
        ctx.save();
        ctx.globalAlpha = layer.opacity * life * flicker;
        ctx.shadowColor = col;
        ctx.shadowBlur = r * 6;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(0.4, r), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (layer.preset === "orbs") {
        const px = (bx + Math.sin(timeSec * 0.15 * spd + phase * Math.PI * 2) * 0.08) * w;
        const py = (by + Math.cos(timeSec * 0.12 * spd + phase * Math.PI * 2) * 0.06) * h;
        const r = Math.max(1, sz * sizeMul * 30);
        const grad = ctx.createRadialGradient(px, py, 0, px, py, r);
        grad.addColorStop(0, col);
        grad.addColorStop(1, col + "00");
        ctx.save();
        ctx.globalAlpha = layer.opacity * 0.35;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (layer.preset === "meteors") {
        const period = 2 + rng() * 4;
        const lt = (timeSec * spd + phase * period * 10) % period / period;
        if (lt > 0.3) continue;
        const pr = lt / 0.3;
        const dirX = 0.7 + drift * 0.2, dirY = 0.55;
        const px = (bx - 0.2 + pr * dirX) * w;
        const py = (by - 0.3 + pr * dirY) * h;
        const len = sz * 30 * (0.5 + sizeMul);
        const tailX = px - len * dirX, tailY = py - len * dirY;
        const grad = ctx.createLinearGradient(px, py, tailX, tailY);
        grad.addColorStop(0, col);
        grad.addColorStop(1, col + "00");
        ctx.save();
        ctx.globalAlpha = layer.opacity * Math.sin(pr * Math.PI);
        ctx.strokeStyle = grad;
        ctx.lineWidth = Math.max(0.6, sz * sizeMul);
        ctx.lineCap = "round";
        ctx.shadowColor = col;
        ctx.shadowBlur = sz * 4;
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(px, py);
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }
  function drawImageLayer(ctx, layer, w, h, timeSec) {
    if (!layer.visible || !layer.src) return;
    const img = getCachedImage(layer.src);
    if (!img) return;
    ctx.save();
    const a = layer.anim;
    let opacity = layer.opacity;
    let x = layer.x, y = layer.y;
    let rotation = layer.rotation;
    let scale = 1;
    if (a?.enabled) {
      const wv = wave(timeSec, a.duration, a.delay);
      const rv = ramp(timeSec, a.duration, a.delay);
      const amp = a.amplitude;
      if (a.type === "spin") rotation += rv * 360 * amp;
      if (a.type === "float") y += wv * 0.05 * amp;
      if (a.type === "bounce") y -= Math.abs(wv) * 0.07 * amp;
      if (a.type === "drift") x = (layer.x + rv * 0.25 * amp) % 1;
      if (a.type === "pulse") scale = 1 + wv * 0.3 * amp;
      if (a.type === "zoom") scale = 1 + wv * 0.5 * amp;
      if (a.type === "fade") opacity = Math.max(0, opacity * (0.5 + 0.5 * wv) * (amp * 1.5 + (1 - amp)));
      if (a.type === "swing") rotation += wv * 15 * amp;
      if (a.type === "shimmer") opacity = opacity * (0.4 + 0.6 * Math.abs(Math.sin(timeSec * 5 * amp)));
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
    ctx.globalCompositeOperation = layer.blendMode ?? "source-over";
    let drawW, drawH;
    if (layer.fit === "fill") {
      drawW = layer.imgWidth * w;
      drawH = layer.imgHeight * h;
    } else if (layer.fit === "contain") {
      const aspect = img.naturalWidth / img.naturalHeight;
      const boxW = layer.imgWidth * w, boxH = layer.imgHeight * h;
      if (boxW / boxH > aspect) {
        drawH = boxH;
        drawW = boxH * aspect;
      } else {
        drawW = boxW;
        drawH = boxW / aspect;
      }
    } else {
      drawW = img.naturalWidth * scale;
      drawH = img.naturalHeight * scale;
    }
    drawW *= scale;
    drawH *= scale;
    ctx.translate(x * w, y * h);
    ctx.rotate(rotation * Math.PI / 180);
    const fParts = [];
    const bf = layerBlurFilter(layer.blur, w, h);
    if (bf) fParts.push(bf);
    if (layer.brightness != null && layer.brightness !== 1) fParts.push(`brightness(${layer.brightness})`);
    if (layer.saturation != null && layer.saturation !== 1) fParts.push(`saturate(${layer.saturation})`);
    if (layer.hueRotate) fParts.push(`hue-rotate(${layer.hueRotate}deg)`);
    if (fParts.length) ctx.filter = fParts.join(" ");
    const source = layer.duotone ? getDuotoneImage(img, layer.src, layer.duoDark ?? "#1a1a2e", layer.duoLight ?? "#f5af19") : img;
    if (layer.mask && layer.mask !== "none") {
      const rw = drawW / 2, rh = drawH / 2;
      ctx.beginPath();
      if (layer.mask === "circle") ctx.ellipse(0, 0, rw, rh, 0, 0, Math.PI * 2);
      else if (layer.mask === "rounded") ctx.roundRect(-rw, -rh, drawW, drawH, Math.min(rw, rh) * 0.25);
      else if (layer.mask === "squircle") ctx.roundRect(-rw, -rh, drawW, drawH, Math.min(rw, rh) * 0.6);
      else if (layer.mask === "hexagon") {
        for (let k = 0; k < 6; k++) {
          const ang = (k * 60 - 90) * Math.PI / 180;
          const px = Math.cos(ang) * rw, py = Math.sin(ang) * rh;
          k === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
        }
        ctx.closePath();
      }
      ctx.clip();
    }
    ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
  }
  const _duoCache = /* @__PURE__ */ new Map();
  function getDuotoneImage(img, src, dark, light) {
    const key = `${src.length}:${src.slice(-40)}:${dark}:${light}`;
    const cached = _duoCache.get(key);
    if (cached) return cached;
    const oc = document.createElement("canvas");
    oc.width = img.naturalWidth;
    oc.height = img.naturalHeight;
    const octx = oc.getContext("2d");
    octx.filter = "grayscale(1)";
    octx.drawImage(img, 0, 0);
    octx.filter = "none";
    octx.globalCompositeOperation = "multiply";
    octx.fillStyle = light;
    octx.fillRect(0, 0, oc.width, oc.height);
    octx.globalCompositeOperation = "lighten";
    octx.fillStyle = dark;
    octx.fillRect(0, 0, oc.width, oc.height);
    octx.globalCompositeOperation = "destination-in";
    octx.drawImage(img, 0, 0);
    if (_duoCache.size > 20) _duoCache.clear();
    _duoCache.set(key, oc);
    return oc;
  }
  function drawShapeLayer(ctx, layer, w, h, timeSec) {
    if (!layer.visible) return;
    ctx.save();
    const a = layer.anim;
    let opacity = layer.opacity;
    let x = layer.x, y = layer.y;
    let rotation = layer.rotation;
    let scale = 1;
    if (a?.enabled) {
      const wv = wave(timeSec, a.duration, a.delay);
      const rv = ramp(timeSec, a.duration, a.delay);
      const amp = a.amplitude;
      if (a.type === "spin") rotation += rv * 360 * amp;
      if (a.type === "float") y += wv * 0.05 * amp;
      if (a.type === "bounce") y -= Math.abs(wv) * 0.07 * amp;
      if (a.type === "pulse") scale = 1 + wv * 0.4 * amp;
      if (a.type === "zoom") scale = 1 + wv * 0.7 * amp;
      if (a.type === "fade") opacity = Math.max(0, opacity * (0.5 + 0.5 * wv) * (amp * 1.5 + (1 - amp)));
      if (a.type === "swing") rotation += wv * 20 * amp;
      if (a.type === "shimmer") opacity = opacity * (0.3 + 0.7 * Math.abs(Math.sin(timeSec * 7 * amp)));
      if (a.type === "wave") scale = 1 + Math.sin(timeSec * Math.PI * 2 / a.duration + a.delay) * 0.3 * amp;
      if (a.type === "drift") x = (layer.x + rv * 0.3 * amp) % 1;
      if (a.type === "glitch") {
        const gs = seededRandom(Math.floor(timeSec * 16) * 555);
        if (gs() < amp * 0.7) {
          x += (gs() - 0.5) * 0.04 * amp;
          y += (gs() - 0.5) * 0.02 * amp;
          opacity *= gs() > 0.2 ? 1 : 0.1;
        }
      }
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
    ctx.globalCompositeOperation = layer.blendMode ?? "source-over";
    const sbf = layerBlurFilter(layer.blur, w, h);
    if (sbf) ctx.filter = sbf;
    ctx.translate(x * w, y * h);
    ctx.rotate(rotation * Math.PI / 180);
    const r = layer.size * Math.min(w, h) * 0.5 * scale;
    ctx.beginPath();
    switch (layer.shape) {
      case "circle":
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        break;
      case "ring":
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.closePath();
        ctx.arc(0, 0, r * 0.6, 0, Math.PI * 2, true);
        break;
      case "rect":
        ctx.rect(-r, -r * 0.6, r * 2, r * 1.2);
        break;
      case "triangle": {
        const h3 = r * Math.sqrt(3) / 2;
        ctx.moveTo(0, -h3 * 2 / 3 * (4 / 3));
        ctx.lineTo(r, h3 * (2 / 3));
        ctx.lineTo(-r, h3 * (2 / 3));
        ctx.closePath();
        break;
      }
      case "diamond":
        ctx.moveTo(0, -r);
        ctx.lineTo(r * 0.6, 0);
        ctx.lineTo(0, r);
        ctx.lineTo(-r * 0.6, 0);
        ctx.closePath();
        break;
      case "star": {
        const or = r, ir = r * 0.4;
        for (let k = 0; k < 10; k++) {
          const ang = k * Math.PI / 5 - Math.PI / 2;
          const kr = k % 2 === 0 ? or : ir;
          k === 0 ? ctx.moveTo(Math.cos(ang) * kr, Math.sin(ang) * kr) : ctx.lineTo(Math.cos(ang) * kr, Math.sin(ang) * kr);
        }
        ctx.closePath();
        break;
      }
      case "hexagon":
        for (let k = 0; k < 6; k++) {
          const ang = k * 60 * Math.PI / 180 - Math.PI / 6;
          k === 0 ? ctx.moveTo(Math.cos(ang) * r, Math.sin(ang) * r) : ctx.lineTo(Math.cos(ang) * r, Math.sin(ang) * r);
        }
        ctx.closePath();
        break;
      case "pentagon":
        for (let k = 0; k < 5; k++) {
          const ang = k * 72 * Math.PI / 180 - Math.PI / 2;
          k === 0 ? ctx.moveTo(Math.cos(ang) * r, Math.sin(ang) * r) : ctx.lineTo(Math.cos(ang) * r, Math.sin(ang) * r);
        }
        ctx.closePath();
        break;
      case "ellipse":
        ctx.ellipse(0, 0, r, r * 0.55, 0, 0, Math.PI * 2);
        break;
    }
    if ((layer.glow ?? 0) > 0) {
      ctx.save();
      ctx.shadowColor = layer.glowColor ?? layer.color;
      ctx.shadowBlur = (layer.glow ?? 0) * (Math.min(w, h) / 1080);
      for (let pass = 0; pass < 2; pass++) {
        if (layer.filled) {
          ctx.fillStyle = layer.color;
          ctx.fill();
        } else {
          ctx.strokeStyle = layer.strokeColor;
          ctx.lineWidth = Math.max(1, layer.strokeWidth * Math.min(w, h) / 1080);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    if (layer.filled) {
      ctx.fillStyle = layer.color;
      ctx.fill();
    }
    if (layer.strokeWidth > 0) {
      ctx.strokeStyle = layer.strokeColor;
      ctx.lineWidth = layer.strokeWidth * Math.min(w, h) / 1080;
      ctx.stroke();
    }
    ctx.restore();
  }
  let _grainTile = null;
  function getGrainTile() {
    if (_grainTile) return _grainTile;
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const ctx = c.getContext("2d");
    const id = ctx.createImageData(256, 256);
    const rng = seededRandom(7);
    for (let i = 0; i < id.data.length; i += 4) {
      const v = Math.floor(rng() * 255);
      id.data[i] = id.data[i + 1] = id.data[i + 2] = v;
      id.data[i + 3] = 255;
    }
    ctx.putImageData(id, 0, 0);
    _grainTile = c;
    return c;
  }
  function applyFinish(ctx, bg, w, h) {
    const vig = bg.vignette ?? 0;
    if (vig > 0) {
      const r = Math.sqrt(w * w + h * h) / 2;
      const grad = ctx.createRadialGradient(w / 2, h / 2, r * 0.45, w / 2, h / 2, r);
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(1, `rgba(0,0,0,${Math.min(1, vig)})`);
      ctx.save();
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
    const grain = bg.grain ?? 0;
    if (grain > 0) {
      const pat = ctx.createPattern(getGrainTile(), "repeat");
      if (pat) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, grain * 0.5);
        ctx.globalCompositeOperation = "overlay";
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
    }
  }
  const PARALLAX_TRAVEL = 0.05;
  function renderWallpaper(canvas, project, timeSec = 0, parallax) {
    canvas.width = project.width;
    canvas.height = project.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const ps = Math.min(project.width, project.height) / 1080;
    ctx.clearRect(0, 0, project.width, project.height);
    drawBackground(ctx, project.background, project.width, project.height, timeSec);
    for (const layer of project.layers) {
      if (!layer.visible) continue;
      const depth = parallax ? layer.depth ?? 0 : 0;
      const ox = parallax ? parallax.x * depth * project.width * PARALLAX_TRAVEL : 0;
      const oy = parallax ? parallax.y * depth * project.height * PARALLAX_TRAVEL : 0;
      const shifted = ox !== 0 || oy !== 0;
      if (shifted) {
        ctx.save();
        ctx.translate(ox, oy);
      }
      if (layer.kind === "pattern") drawPatternLayer(ctx, layer, project.width, project.height, ps, timeSec);
      else if (layer.kind === "text") drawTextLayer(ctx, layer, project.width, project.height, timeSec);
      else if (layer.kind === "emoji") drawEmojiLayer(ctx, layer, project.width, project.height, timeSec);
      else if (layer.kind === "particle") drawParticleLayer(ctx, layer, project.width, project.height, timeSec);
      else if (layer.kind === "image") drawImageLayer(ctx, layer, project.width, project.height, timeSec);
      else if (layer.kind === "shape") drawShapeLayer(ctx, layer, project.width, project.height, timeSec);
      else if (layer.kind === "gen") drawGenLayer(ctx, layer, project.width, project.height, timeSec);
      if (shifted) ctx.restore();
    }
    applyFinish(ctx, project.background, project.width, project.height);
  }
  let _measureCtx = null;
  function hitTestLayer(project, fx, fy) {
    const w = project.width, h = project.height;
    for (let i = project.layers.length - 1; i >= 0; i--) {
      const l = project.layers[i];
      if (!l.visible) continue;
      if (l.kind === "text") {
        if (!_measureCtx) _measureCtx = document.createElement("canvas").getContext("2d");
        if (!_measureCtx) continue;
        const fs = l.fontSize / 100 * h;
        _measureCtx.font = `${l.bold ? "bold " : ""}${fs}px "${l.fontFamily}", sans-serif`;
        const lines = l.text.split("\n");
        const tw = Math.max(fs, ...lines.map((s) => _measureCtx.measureText(s).width));
        const th = lines.length * fs * 1.25;
        if (Math.abs(fx - l.x) * w <= tw / 2 + 10 && Math.abs(fy - l.y) * h <= th / 2 + 10) return l;
      } else if (l.kind === "emoji" && l.layout === "single") {
        const s = l.size / 100 * h;
        if (Math.abs(fx - l.x) * w <= s * 0.6 && Math.abs(fy - l.y) * h <= s * 0.6) return l;
      } else if (l.kind === "shape") {
        const r = l.size * Math.min(w, h) * 0.5;
        if (Math.abs(fx - l.x) * w <= r && Math.abs(fy - l.y) * h <= r) return l;
      } else if (l.kind === "image" && l.src) {
        if (Math.abs(fx - l.x) * w <= l.imgWidth * w / 2 && Math.abs(fy - l.y) * h <= l.imgHeight * h / 2) return l;
      }
    }
    return null;
  }
  function exportWallpaper(project, format, quality = 0.95, timeSec = 0) {
    return new Promise((resolve, reject) => {
      const canvas = document.createElement("canvas");
      document.fonts.ready.then(() => {
        renderWallpaper(canvas, project, timeSec);
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Export failed")), `image/${format}`, quality);
      });
    });
  }
  async function exportGif(project, opts) {
    const { GIFEncoder, quantize, applyPalette } = await import("gifenc");
    const { fps, duration, scale, onProgress } = opts;
    const W = Math.round(project.width * scale);
    const H = Math.round(project.height * scale);
    const totalFrames = Math.round(fps * duration);
    const delay = Math.round(1e3 / fps);
    const fullCanvas = document.createElement("canvas");
    const thumbCanvas = document.createElement("canvas");
    thumbCanvas.width = W;
    thumbCanvas.height = H;
    const thumbCtx = thumbCanvas.getContext("2d");
    await document.fonts.ready;
    const gif = GIFEncoder();
    for (let i = 0; i < totalFrames; i++) {
      const timeSec = i / totalFrames * duration;
      renderWallpaper(fullCanvas, project, timeSec);
      thumbCtx.clearRect(0, 0, W, H);
      thumbCtx.drawImage(fullCanvas, 0, 0, W, H);
      const imageData = thumbCtx.getImageData(0, 0, W, H);
      const palette = quantize(imageData.data, 256);
      const index = applyPalette(imageData.data, palette);
      gif.writeFrame(index, W, H, { palette, delay });
      onProgress?.(Math.round((i + 1) / totalFrames * 100));
      if (i % 5 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    gif.finish();
    return new Blob([gif.bytes()], { type: "image/gif" });
  }
  function exportWebM(project, duration, fps, onProgress) {
    return new Promise((resolve, reject) => {
      const canvas = document.createElement("canvas");
      canvas.width = project.width;
      canvas.height = project.height;
      const stream = canvas.captureStream(fps);
      const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp9", videoBitsPerSecond: 8e6 });
      const chunks = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
      recorder.onerror = reject;
      const totalFrames = Math.round(fps * duration);
      let frame = 0;
      const tick = async () => {
        if (frame >= totalFrames) {
          recorder.stop();
          return;
        }
        const timeSec = frame / totalFrames * duration;
        renderWallpaper(canvas, project, timeSec);
        onProgress?.(Math.round((frame + 1) / totalFrames * 100));
        frame++;
        setTimeout(tick, 1e3 / fps);
      };
      recorder.start();
      document.fonts.ready.then(tick);
    });
  }
  return __toCommonJS(wallpaperCanvas_exports);
})();
