/*
 * Chroma Construct: the rule language.
 * A rule is a small integer expression that says what a pixel channel should be, from its position and the pixels
 * already unfolded. The encoder uses rules as a function group (a span of pixels a rule draws exactly costs only a
 * token) and as one more predictor; the construct stores the rule text, so the decoder runs the same rule.
 * The parser is hand-written (no eval) and every operation is 32-bit integer maths, so a rule gives the same
 * answer in every browser, which an exact construct needs.
 */
(function (root) {
  'use strict';

  const MAX_LEN = 2000;
  const MAX_RULES = 6;
  // sin/cos: input in 1/1024 of a turn, output -1024 … 1024, from a fixed integer table (no float drift).
  const QS = new Int16Array(257);
  for (let i = 0; i <= 256; i++) QS[i] = Math.round(1024 * Math.sin((Math.PI / 2) * (i / 256)));
  function isin(t) {
    t &= 1023;
    const q = t >> 8, r = t & 255;
    if (q === 0) return QS[r];
    if (q === 1) return QS[256 - r];
    if (q === 2) return -QS[r];
    return -QS[256 - r];
  }
  function isqrt(v) {
    if (v <= 0) return 0;
    let x = Math.floor(Math.sqrt(v));
    while (x * x > v) x--;
    while ((x + 1) * (x + 1) <= v) x++;
    return x | 0;
  }
  function ihash(a, b) {
    let h = Math.imul(a ^ 0x2c1b3c6d, 0x297a2d39) ^ Math.imul(b ^ 0x165667b1, 0x85ebca6b);
    h ^= h >>> 15; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 13;
    return (h >>> 24) & 255;
  }

  const FUNCS = {
    get: [2, 3], abs: [1, 1], min: [2, 2], max: [2, 2], clamp: [3, 3], sin: [1, 1], cos: [1, 1],
    sqrt: [1, 1], sign: [1, 1], hash: [2, 2], lum: [2, 2],
  };
  const VARS = ['x', 'y', 'c', 'w', 'h', 'i'];

  function tokenize(src) {
    const toks = [];
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (ch === '#' || (ch === '/' && src[i + 1] === '/')) { while (i < src.length && src[i] !== '\n') i++; continue; }
      if (/\s/.test(ch)) { i++; continue; }
      if (/[0-9]/.test(ch)) {
        let j = i;
        if (ch === '0' && /[xX]/.test(src[i + 1])) { j += 2; while (/[0-9a-fA-F]/.test(src[j] || '')) j++; }
        else while (/[0-9]/.test(src[j] || '')) j++;
        const v = Number(src.slice(i, j));
        if (!Number.isFinite(v) || v > 0x7fffffff) throw at(i, 'number too large');
        toks.push({ t: 'num', v: v | 0, p: i });
        i = j; continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        let j = i;
        while (/[A-Za-z0-9_]/.test(src[j] || '')) j++;
        toks.push({ t: 'id', v: src.slice(i, j), p: i });
        i = j; continue;
      }
      const two = src.slice(i, i + 2);
      if (['<<', '>>', '<=', '>=', '==', '!=', '&&', '||'].includes(two)) { toks.push({ t: 'op', v: two, p: i }); i += 2; continue; }
      if ('+-*/%&|^~!<>?:(),;='.includes(ch)) { toks.push({ t: 'op', v: ch, p: i }); i++; continue; }
      throw at(i, `unexpected "${ch}"`);
    }
    toks.push({ t: 'end', v: '', p: src.length });
    return toks;
  }
  function at(p, m) { const e = new Error(`${m} (at character ${p + 1})`); e.pos = p; return e; }

  const BIN = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];

  /** Parse to a tree: {k:'n',v} | {k:'v',name} | {k:'u',op,a} | {k:'b',op,a,b} | {k:'q',c,a,b} | {k:'f',name,args} */
  function parse(src) {
    const toks = tokenize(src);
    let p = 0;
    const peek = () => toks[p];
    const isOp = (v) => toks[p].t === 'op' && toks[p].v === v;
    const expect = (v) => { if (!isOp(v)) throw at(toks[p].p, `expected "${v}"`); p++; };
    const locals = [];
    function expr() {
      const c = bin(0);
      if (isOp('?')) { p++; const a = expr(); expect(':'); const b = expr(); return { k: 'q', c, a, b }; }
      return c;
    }
    function bin(level) {
      if (level >= BIN.length) return unary();
      let a = bin(level + 1);
      while (toks[p].t === 'op' && BIN[level].includes(toks[p].v)) { const op = toks[p++].v; a = { k: 'b', op, a, b: bin(level + 1) }; }
      return a;
    }
    function unary() {
      if (isOp('-') || isOp('!') || isOp('~') || isOp('+')) { const op = toks[p++].v; return { k: 'u', op, a: unary() }; }
      return primary();
    }
    function primary() {
      const tk = peek();
      if (tk.t === 'num') { p++; return { k: 'n', v: tk.v }; }
      if (isOp('(')) { p++; const e = expr(); expect(')'); return e; }
      if (tk.t === 'id') {
        p++;
        if (isOp('(')) {
          const f = FUNCS[tk.v];
          if (!f) throw at(tk.p, `unknown function "${tk.v}"`);
          p++;
          const args = [];
          if (!isOp(')')) { args.push(expr()); while (isOp(',')) { p++; args.push(expr()); } }
          expect(')');
          if (args.length < f[0] || args.length > f[1]) throw at(tk.p, `${tk.v}() takes ${f[0] === f[1] ? f[0] : `${f[0]} or ${f[1]}`} arguments`);
          return { k: 'f', name: tk.v, args };
        }
        if (VARS.includes(tk.v) || locals.includes(tk.v)) return { k: 'v', name: tk.v };
        throw at(tk.p, `unknown name "${tk.v}"`);
      }
      throw at(tk.p, tk.t === 'end' ? 'the rule ends too early' : `unexpected "${tk.v}"`);
    }
    // statements: name = expr; … then the final expression
    const lets = [];
    while (toks[p].t === 'id' && toks[p + 1].t === 'op' && toks[p + 1].v === '=') {
      const name = toks[p].v;
      if (VARS.includes(name) || FUNCS[name]) throw at(toks[p].p, `"${name}" is a built-in name`);
      p += 2;
      const e = expr();
      lets.push({ name, e });
      if (!locals.includes(name)) locals.push(name);
      expect(';');
    }
    const body = expr();
    if (isOp(';')) p++;
    if (peek().t !== 'end') throw at(peek().p, `unexpected "${peek().v}"`);
    return { lets, body, locals };
  }

  /**
   * Compile rule text to fn(env): env = { x, y, c, w, h, i, get(x, y, c), L: Int32Array of locals }.
   * Returns an integer; a negative result means "no opinion here".
   */
  function compile(src) {
    src = String(src || '');
    if (src.length > MAX_LEN) throw new Error(`A rule can be at most ${MAX_LEN} characters.`);
    const tree = parse(src);
    const slot = (n) => tree.locals.indexOf(n);
    function gen(n) {
      switch (n.k) {
        case 'n': { const v = n.v; return () => v; }
        case 'v': {
          if (VARS.includes(n.name)) { const k = n.name; return (E) => E[k]; }
          const s = slot(n.name);
          return (E) => E.L[s];
        }
        case 'u': {
          const a = gen(n.a);
          if (n.op === '-') return (E) => (-a(E)) | 0;
          if (n.op === '!') return (E) => (a(E) ? 0 : 1);
          if (n.op === '~') return (E) => ~a(E);
          return a;
        }
        case 'q': { const c = gen(n.c), a = gen(n.a), b = gen(n.b); return (E) => (c(E) ? a(E) : b(E)); }
        case 'b': {
          const a = gen(n.a), b = gen(n.b);
          switch (n.op) {
            case '+': return (E) => (a(E) + b(E)) | 0;
            case '-': return (E) => (a(E) - b(E)) | 0;
            case '*': return (E) => Math.imul(a(E), b(E));
            case '/': return (E) => { const d = b(E); return d === 0 ? 0 : (a(E) / d) | 0; };
            case '%': return (E) => { const d = b(E); if (d === 0) return 0; const r = a(E) % d; return (r < 0 ? r + Math.abs(d) : r) | 0; };
            case '&': return (E) => a(E) & b(E);
            case '|': return (E) => a(E) | b(E);
            case '^': return (E) => a(E) ^ b(E);
            case '<<': return (E) => a(E) << (b(E) & 31);
            case '>>': return (E) => a(E) >> (b(E) & 31);
            case '<': return (E) => (a(E) < b(E) ? 1 : 0);
            case '>': return (E) => (a(E) > b(E) ? 1 : 0);
            case '<=': return (E) => (a(E) <= b(E) ? 1 : 0);
            case '>=': return (E) => (a(E) >= b(E) ? 1 : 0);
            case '==': return (E) => (a(E) === b(E) ? 1 : 0);
            case '!=': return (E) => (a(E) !== b(E) ? 1 : 0);
            case '&&': return (E) => (a(E) && b(E) ? 1 : 0);
            case '||': return (E) => (a(E) || b(E) ? 1 : 0);
          }
          break;
        }
        case 'f': {
          const A = n.args.map(gen);
          const [a, b, c] = A;
          switch (n.name) {
            case 'get': return c ? (E) => E.get(a(E), b(E), c(E)) : (E) => E.get(a(E), b(E), E.c);
            case 'lum': return (E) => { const x = a(E), y = b(E), r = E.get(x, y, 0); if (r < 0) return -1; return (r + 2 * E.get(x, y, 1) + E.get(x, y, 2)) >> 2; };
            case 'abs': return (E) => Math.abs(a(E)) | 0;
            case 'min': return (E) => Math.min(a(E), b(E));
            case 'max': return (E) => Math.max(a(E), b(E));
            case 'clamp': return (E) => { const v = a(E), lo = b(E), hi = c(E); return v < lo ? lo : v > hi ? hi : v; };
            case 'sin': return (E) => isin(a(E));
            case 'cos': return (E) => isin(a(E) + 256);
            case 'sqrt': return (E) => isqrt(a(E));
            case 'sign': return (E) => { const v = a(E); return v > 0 ? 1 : v < 0 ? -1 : 0; };
            case 'hash': return (E) => ihash(a(E), b(E));
          }
        }
      }
      throw new Error('internal: cannot compile');
    }
    const lets = tree.lets.map((l) => ({ s: slot(l.name), f: gen(l.e) }));
    const body = gen(tree.body);
    const nL = tree.locals.length;
    const fn = lets.length
      ? (E) => { for (let k = 0; k < lets.length; k++) E.L[lets[k].s] = lets[k].f(E); return body(E); }
      : body;
    return { src, fn, nLocals: nL };
  }

  /** Compile a list of rule texts; blank ones are dropped. Throws with the rule number on the first error. */
  function compileAll(texts) {
    const list = (texts || []).map((t) => String(t || '').trim()).filter(Boolean);
    if (list.length > MAX_RULES) throw new Error(`At most ${MAX_RULES} rules.`);
    return list.map((t, k) => {
      try { return compile(t); } catch (e) { const err = new Error(`Rule ${k + 1}: ${e.message}`); err.rule = k; err.pos = e.pos; throw err; }
    });
  }

  /**
   * An evaluator over a w×h RGBA buffer that only lets a rule read pixels before `cur` in raster order
   * (the ones the decoder already has). Returns { at(p, c) } giving the rule value for pixel p, channel c:
   * 0 … 255, or -1 for no opinion (negative, or anything above 255 wraps to 0 … 255).
   */
  function evaluator(rule, px, w, h) {
    const E = { x: 0, y: 0, c: 0, w, h, i: 0, L: new Int32Array(Math.max(1, rule.nLocals)), get: null, cur: 0, lastX: -1, lastY: -1 };
    E.get = (gx, gy, gc) => {
      if (gx < 0 || gy < 0 || gx >= w || gy >= h || gc < 0 || gc > 3) return -1;
      const q = gy * w + gx;
      if (q >= E.cur) return -1;
      E.lastX = gx; E.lastY = gy;
      return px[q * 4 + gc];
    };
    const fn = rule.fn;
    return {
      E,
      at(p, c) {
        E.cur = p; E.i = p; E.x = p % w; E.y = (p / w) | 0; E.c = c;
        const v = fn(E);
        return v < 0 ? -1 : v & 255;
      },
    };
  }

  const PRESETS = [
    { name: 'Mirror: right half = left half flipped', rule: 'x >= w/2 ? get(w-1-x, y) : -1' },
    { name: 'Flip: bottom half = top half upside down', rule: 'y >= h/2 ? get(x, h-1-y) : -1' },
    { name: 'Rotate 180°: bottom half = top half turned', rule: 'y >= h/2 ? get(w-1-x, h-1-y) : -1' },
    { name: 'Image within image: half-size copy in a corner', rule: 'x >= w/2 && y >= h/2 ? get(2*(x-w/2), 2*(y-h/2)) : -1' },
    { name: 'Channel swap: copy with colours rotated', rule: 'y >= h/2 ? get(x, h-1-y, (c+2)%3) : -1' },
    { name: 'Tile: repeat every 64 pixels', rule: 'x >= 64 ? get(x-64, y) : -1' },
    { name: 'Kaleidoscope: fold both ways', rule: 'get(min(x, w-1-x), min(y, h-1-y))' },
    { name: 'Pure maths: plasma waves', rule: 'v = sin(x*6) + cos(y*9) + sin((x+y)*4);\nclamp(128 + v/24 + c*40, 0, 255)' },
  ];

  const REFERENCE = [
    'A rule is one integer expression giving the value (0-255) of channel c of pixel (x, y). Negative = no opinion.',
    'Names: x, y (position), c (channel: 0 red, 1 green, 2 blue, 3 alpha), w, h (image size), i (= y*w + x).',
    'get(x, y) or get(x, y, c): a pixel already unfolded (earlier in reading order: rows top to bottom, left to right); -1 if outside the image or not yet unfolded.',
    'lum(x, y): brightness of an unfolded pixel. abs, min, max, clamp(v, lo, hi), sign, sqrt (integer), hash(a, b) (0-255),',
    'sin(t), cos(t): t in 1/1024 of a turn, result -1024 … 1024.',
    'Operators: + - * / % (integer; / and % by 0 give 0; % is never negative), & | ^ ~ << >>, < > <= >= == !=, && || !, cond ? a : b.',
    'Helpers: name = expression; lines before the final expression. Comments start with # or //.',
  ].join('\n');

  /**
   * "Hall of mirrors": a puzzle image with hidden laws. The top-left quarter is a noisy painting; the other three
   * quarters are made from what came before by rules a person (or a model) can discover. Pure integer maths, so the
   * page and the tests build the same pixels. Returns { w, h, rgba, C: 3 }.
   */
  function hallOfMirrors(w = 512, h = 384) {
    const px = new Uint8Array(w * h * 4);
    const hw = w >> 1, hh = h >> 1;
    let s = 20261217;
    const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) | 0; return (s >>> 16) & 32767; };
    const blobs = [];
    for (let k = 0; k < 9; k++) blobs.push({ x: rnd() % hw, y: rnd() % hh, r: 30 + (rnd() % 60), col: [rnd() & 255, rnd() & 255, rnd() & 255] });
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        px[o + 3] = 255;
        if (x < hw && y < hh) {
          // the painting: a sky-to-ground ramp, soft blobs, ripples and grain
          let r = 20 + ((y * 120) / hh) | 0, g = 30 + ((x * 60) / hw) | 0, b = 90 + ((y * 40) / hh) | 0;
          for (const bl of blobs) {
            const d2 = (x - bl.x) ** 2 + (y - bl.y) ** 2, rr = bl.r * bl.r;
            if (d2 < rr) { const t = 256 - ((d2 * 256) / rr | 0); r += (bl.col[0] * t) >> 9; g += (bl.col[1] * t) >> 9; b += (bl.col[2] * t) >> 9; }
          }
          const wave = isin(x * 5 + isin(y * 3) / 8) >> 6;
          const n = (rnd() % 9) - 4;
          px[o] = Math.max(0, Math.min(255, r + wave + n));
          px[o + 1] = Math.max(0, Math.min(255, g + (wave >> 1) + n));
          px[o + 2] = Math.max(0, Math.min(255, b - wave + n));
        } else if (y < hh) {
          // law 1: the top-right quarter is the painting seen in a mirror
          const q = (y * w + (w - 1 - x)) * 4;
          for (let c = 0; c < 3; c++) px[o + c] = px[q + c];
        } else if (x < hw) {
          // law 2: the bottom-left quarter hangs upside down, with its colours rotated (red <- blue <- green <- red)
          const q = ((h - 1 - y) * w + x) * 4;
          for (let c = 0; c < 3; c++) px[o + c] = px[q + ((c + 2) % 3)];
        } else {
          // law 3: the bottom-right quarter is the whole picture at half size: an image within the image, forever
          const q = ((2 * (y - hh)) * w + 2 * (x - hw)) * 4;
          for (let c = 0; c < 3; c++) px[o + c] = px[q + c];
        }
      }
    }
    return { w, h, rgba: px, C: 3 };
  }
  const PUZZLE_ANSWERS = [
    'y < h/2 && x >= w/2 ? get(w-1-x, y) : -1',
    'y >= h/2 && x < w/2 ? get(x, h-1-y, (c+2)%3) : -1',
    'x >= w/2 && y >= h/2 ? get(2*(x-w/2), 2*(y-h/2)) : -1',
  ];

  root.ChromaRules = { compile, compileAll, evaluator, PRESETS, REFERENCE, MAX_RULES, MAX_LEN, isin, hallOfMirrors, PUZZLE_ANSWERS };
})(typeof window !== 'undefined' ? window : globalThis);
