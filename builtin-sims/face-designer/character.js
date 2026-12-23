/*
 * A toy-style character made of simple solid pieces, with the face and clothes drawn on.
 *   const c = new Character(); scene.add(c.root); c.set(params); c.face(units, gaze); c.dispose();
 * The head is about two units wide, centred on the origin and facing +z.
 */
(function () {
  'use strict';
  const { PALETTE, clamp, UNITS } = Face;
  const lerp = (a, b, t) => a + (b - a) * t, smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const FACE_PX = 768, SPAN = 1.35; // The face picture covers -SPAN to SPAN.
  const SHAPES = { soft_block: [4.2, 1, 1, 0.93, 0.1, 0.02], round: [2.35, 1.04, 1, 0.98, 0.06, 0], block: [9, 0.98, 0.98, 0.9, 0.02, 0], tall: [4, 0.9, 1.14, 0.9, 0.1, 0.02], wide: [3.8, 1.14, 0.92, 0.95, 0.08, 0.04], egg: [2.7, 0.98, 1.1, 0.96, 0.24, 0], heart: [3.2, 1.05, 1.03, 0.93, 0.4, -0.05] };
  const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);
  const css = (c) => `#${new THREE.Color(c).getHexString()}`;
  const shade = (c, t) => css(t < 0 ? mix(c, '#000', -t) : mix(c, '#fff', t));
  function skinOf(p) { const s = PALETTE.skin, x = p.skin_tone * (s.length - 1), i = Math.min(s.length - 2, Math.floor(x)), c = mix(s[i], s[i + 1], x - i); return css(c.lerp(new THREE.Color(p.skin_undertone > 0 ? '#eaa53c' : '#e87a94'), Math.abs(p.skin_undertone) * 0.14)); }

  /** The head as a function of direction, so hair, hats and beards can follow it exactly. */
  function headOf(p) {
    const [n, a, b, c, jaw, top] = SHAPES[p.head_shape], A = a * lerp(0.86, 1.14, p.head_width), B = b * lerp(0.88, 1.12, p.head_height), C = c * lerp(0.93, 1.07, p.head_width), narrow = clamp(jaw + (0.5 - p.jaw) * 0.42, -0.12, 0.6);
    const point = (x, y, z, out = 0, target = new THREE.Vector3()) => {
      const r = 1 / (Math.abs(x / A) ** n + Math.abs(y / B) ** n + Math.abs(z / C) ** n) ** (1 / n);
      target.set(x * r, y * r, z * r);
      const h = target.y / B, k = h < 0 ? 1 - narrow * h * h : 1 - top * h * h;
      target.x *= k; target.z *= h < 0 ? 1 - narrow * 0.45 * h * h : k;
      if (out) { const l = Math.hypot(x, y, z); target.x += (x / l) * out; target.y += (y / l) * out; target.z += (z / l) * out; }
      return target;
    };
    /** The outline at height h (-1 to 1) in direction az, moved out by `out`. */
    const at = (az, h, out = 0, target = new THREE.Vector3()) => { const x = Math.sin(az), z = Math.cos(az), r = 1 / (Math.abs(x / A) ** n + Math.abs(z / C) ** n) ** (1 / n), k = Math.max(0, 1 - Math.abs(h) ** n) ** (1 / n), w = h < 0 ? 1 - narrow * h * h : 1 - top * h * h; return target.set(x * (r * k * w + out * Math.min(1, k * 1.6)), h * B, z * (r * k * (h < 0 ? 1 - narrow * 0.45 * h * h : w) + out * Math.min(1, k * 1.6))); };
    return { A, B, C, point, at, front: (x, y) => { let z = 1; const v = new THREE.Vector3(); for (let i = 0; i < 6; i++) { point(x, y, z, 0, v); if (v.z < 0.05) return 0.05; const f = z / v.z; z = Math.max(0.05, z / f); if (Math.abs(f - 1) < 0.01) break; } const hit = (zz) => { point(x, y, zz, 0, v); return Math.hypot(x, y, zz) - v.length(); }; let lo = 0, hi = 2; for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (hit(m) > 0) hi = m; else lo = m; } return lo; } };
  }

  /** A closed shell around the head. place(dir, vertex) puts each point. */
  function shell(place, cols = 56, rows = 34) {
    const pos = [], idx = [], v = new THREE.Vector3();
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) { const th = (j / rows) * Math.PI, ph = (i / cols) * 2 * Math.PI; place(Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph), v); pos.push(v.x, v.y, v.z); }
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const a = j * (cols + 1) + i, b = a + cols + 1; if (j) idx.push(a, b, a + 1); if (j < rows - 1) idx.push(a + 1, b, b + 1); }
    let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    g = THREE.mergeVertices(g, 1e-4); g.computeVertexNormals(); return g;
  }
  /** Two groups: triangles facing the front take the picture, the rest a plain colour. */
  function splitFront(g, spanX, spanY, cy = 0, cut = 0) {
    const p = g.attributes.position, uv = new Float32Array(p.count * 2), front = [], back = [], ix = g.index.array;
    for (let i = 0; i < p.count; i++) { uv[i * 2] = 0.5 + p.getX(i) / (2 * spanX); uv[i * 2 + 1] = 0.5 + (p.getY(i) - cy) / (2 * spanY); }
    for (let i = 0; i < ix.length; i += 3) (p.getZ(ix[i]) + p.getZ(ix[i + 1]) + p.getZ(ix[i + 2]) > cut * 3 ? front : back).push(ix[i], ix[i + 1], ix[i + 2]);
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex([...front, ...back]); g.clearGroups(); g.addGroup(0, front.length, 0); g.addGroup(front.length, back.length, 1); return g;
  }
  /** A rounded box as a superellipsoid, with an optional change of width by height. */
  function blob(a, b, c, n = 4, taper = () => 1, cols = 36, rows = 24) {
    return shell((x, y, z, v) => { const r = 1 / (Math.abs(x / a) ** n + Math.abs(y / b) ** n + Math.abs(z / c) ** n) ** (1 / n); v.set(x * r, y * r, z * r); const k = taper(v.y / b); v.x *= k; v.z *= lerp(1, k, 0.5); }, cols, rows);
  }
  /** A closed surface through rings; ring(j) gives a function from angle to point. */
  function loft(rings, cols = 48, closed = false) {
    const pos = [], idx = [], v = new THREE.Vector3(), W = cols + 1;
    rings.forEach((f) => { for (let i = 0; i <= cols; i++) { f((i / cols) * 2 * Math.PI - Math.PI, v); pos.push(v.x, v.y, v.z); } });
    const n = closed ? rings.length : rings.length - 1; for (let j = 0; j < n; j++) for (let i = 0; i < cols; i++) { const a = j * W + i, b = ((j + 1) % rings.length) * W + i; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g = THREE.mergeVertices(g, 1e-4); g.computeVertexNormals(); return g;
  }
  const canvas = (w, h = w) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  // ---------- Hair ----------
  // t: thickness, up: extra height on top, line: hairline height at the front, temple, side and back.
  const HAIR = {
    buzz: { t: 0.045, line: [0.52, 0.45, 0.02, -0.5] }, crew: { t: 0.09, up: 0.1, line: [0.55, 0.45, 0.05, -0.42] }, short: { t: 0.15, up: 0.1, line: [0.42, 0.36, -0.02, -0.5], fringe: 0.1 },
    side_part: { t: 0.16, up: 0.12, line: [0.5, 0.4, 0, -0.48], part: 1 }, slick_back: { t: 0.14, up: 0.1, line: [0.6, 0.48, 0.02, -0.6], comb: 1 }, quiff: { t: 0.12, up: 0.12, line: [0.52, 0.42, 0.08, -0.45], extra: 'quiff' },
    textured_crop: { t: 0.13, up: 0.12, line: [0.36, 0.36, 0.12, -0.4], fringe: 0.12, extra: 'tufts' }, spiky: { t: 0.12, up: 0.05, line: [0.45, 0.38, 0.05, -0.45], extra: 'spikes' }, medium: { t: 0.2, up: 0.1, line: [0.36, 0.2, -0.45, -0.85], fringe: 0.12, open: 1 },
    bob: { t: 0.17, up: 0.08, line: [0.3, 0.25, -0.1, -0.5], fringe: 0.05, hang: 0.25, front: 1.02 }, shoulder: { t: 0.15, up: 0.08, line: [0.45, 0.3, -0.05, -0.5], part: 1, hang: 0.7, front: 1.12 }, long: { t: 0.14, up: 0.08, line: [0.46, 0.3, -0.05, -0.5], part: 1, hang: 1.5, front: 1.18 },
    long_wavy: { t: 0.19, up: 0.12, line: [0.46, 0.3, -0.05, -0.5], part: 1, hang: 1.4, front: 1.1, wave: 0.09 }, curly: { t: 0.1, up: 0.06, line: [0.45, 0.36, -0.05, -0.55], curls: 0.21 }, afro: { t: 0.32, up: 0.1, line: [0.48, 0.42, 0, -0.6], curls: 0.27, far: 0.3 },
    ponytail: { t: 0.1, up: 0.06, line: [0.55, 0.42, 0, -0.55], comb: 1, extra: 'ponytail' }, pigtails: { t: 0.12, up: 0.06, line: [0.4, 0.34, -0.02, -0.55], fringe: 0.08, extra: 'pigtails' }, bun: { t: 0.1, up: 0.05, line: [0.55, 0.42, 0, -0.55], comb: 1, extra: 'bun' },
    braids: { t: 0.11, up: 0.06, line: [0.5, 0.38, -0.02, -0.55], part: 1, extra: 'braids' }, mohawk: { t: 0.02, line: [0.55, 0.45, 0.02, -0.5], fin: 1 }, undercut: { t: 0.17, up: 0.2, line: [0.46, 0.4, 0.36, 0.2], fringe: 0.06, side: 1 },
  };
  const HAT_HIDES = { cap: 0.48, backwards_cap: 0.46, beanie: 0.42, bucket: 0.5, top_hat: 0.55, cowboy: 0.52, hard_hat: 0.5, beret: 0.52 };
  function lineAt(line, az) { const at = [0, 0.75, 1.45, Math.PI]; for (let i = 0; i < 3; i++) if (az <= at[i + 1]) return lerp(line[i], line[i + 1], smooth(at[i], at[i + 1], az)); return line[3]; }

  function hairPieces(p, head) {
    const s = HAIR[p.hair_style]; if (!s) return [];
    const vol = lerp(0.6, 1.5, p.hair_volume), len = lerp(0.55, 1.45, p.hair_length), side = { left: 1, center: 0, right: -1 }[p.hair_part], hide = HAT_HIDES[p.hat], out = [], T = s.t * vol, up = (s.up || 0) * vol * (0.6 + len * 0.4);
    const cap = (x, y, z, v) => {
      head.point(x, y, z, 0, v); const h = v.y / head.B, az = Math.abs(Math.atan2(x, z)), k = Math.atan2(x, z);
      let line = lineAt(s.line, az);
      if (s.fringe && az < 1.1) line += s.fringe * (Math.abs(((k * 3.2 + 10.35) % 1) - 0.5) * 2 - 0.5) - (len - 1) * 0.18;
      if (s.part && az < 1) line += 0.22 * Math.max(0, 1 - Math.abs(k - side * 0.32) * 3.4) - 0.1 * smooth(0.2, 0.9, Math.abs(k - side * 0.32));
      if (s.open && az < 1.25 && az > 0.7) line = Math.max(line, -0.5);
      let t = T * smooth(line - 0.02, line + 0.13, h) + up * smooth(0.45, 1, h);
      if (s.comb) t *= 1 + 0.16 * Math.sin(k * 22) * smooth(0.95, 0.5, h);
      if (s.part) t *= 1 - 0.55 * Math.max(0, 1 - Math.abs(x - side * 0.32) * 9) * smooth(-0.3, 0.2, z) * smooth(0.5, 0.8, h);
      if (s.fin) t += hide === undefined ? 0.5 * len * vol * smooth(0.2, 0.1, Math.abs(v.x)) * smooth(line, line + 0.4, z > 0 ? h : h + 0.3) : 0;
      if (hide !== undefined) t = lerp(t, Math.min(t, 0.03), smooth(hide - 0.16, hide - 0.02, h));
      head.point(x, y, z, t + 0.02 - 0.09 * smooth(line + 0.03, line - 0.05, h), v);
    };
    out.push({ g: shell(cap, s.fin ? 90 : 66, s.fin ? 30 : 36) });
    const ball = (r, x, y, z, sx = 1, sy = 1, sz = 1, detail = 2) => { const g = new THREE.IcosahedronGeometry(r, detail); g.scale(sx, sy, sz); g.translate(x, y, z); out.push({ g }); return g; };
    if (s.side) { const low = { ...p, hair_style: 'buzz', hair_volume: 0.3 }; out.push(...hairPieces(low, head).map((o) => ({ ...o, dark: true }))); }
    if (s.curls) {
      const n = s.far ? 120 : 150, v = new THREE.Vector3(), r = s.curls * lerp(0.75, 1.2, p.hair_volume), parts = [];
      for (let i = 0; i < n; i++) {
        const y = 1 - (i / (n - 1)) * 2, a = i * 2.399963, q = Math.sqrt(1 - y * y), x = q * Math.sin(a), z = q * Math.cos(a); head.point(x, y, z, 0, v); const h = v.y / head.B, az = Math.abs(Math.atan2(x, z));
        if (h < lineAt(s.line, az) + 0.1 || (hide !== undefined && h > hide - (s.far ? 0.42 : 0.24))) continue;
        head.point(x, y, z, (s.far || 0.09) * vol * lerp(0.6, 1, len), v); const g = new THREE.IcosahedronGeometry(r * (0.88 + 0.26 * ((i * 0.618) % 1)), 2); g.translate(v.x, v.y, v.z); parts.push(g);
      }
      if (parts.length) { const g = THREE.mergeVertices(THREE.mergeGeometries(parts.map((q) => { q.deleteAttribute('uv'); q.deleteAttribute('normal'); return q; })), 1e-4); g.computeVertexNormals(); out.push({ g }); }
    }
    if (s.hang) {
      // A curtain of hair around the back, ending in points.
      const cols = 60, rows = 16, a0 = s.front, L = s.hang * len, th = 0.16 * vol, pos = [], idx = [], v = new THREE.Vector3();
      for (let layer = 0; layer < 2; layer++) for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
        const f = i / cols, az = lerp(a0, 2 * Math.PI - a0, f), t = j / rows, edge = Math.min(1, Math.min(f, 1 - f) * 9), zig = Math.abs(((f * 13) % 1) - 0.5) * 0.24 * (layer ? 0.6 : 1);
        head.point(Math.sin(az), 0.15, Math.cos(az), 0, v); const bottom = -0.55 * head.B - L * lerp(0.72, 1, edge) + zig, y = lerp(0.42 * head.B, bottom, t), wave = (s.wave || 0) * Math.sin(y * 7 + f * 9) * smooth(0.15, 0.5, t), tuck = 1 - 0.13 * smooth(0.25, 0.8, t) * smooth(0.5, 1.2, L);
        const o = (layer ? -0.05 : T * 0.9 + th * edge * 0.6 * smooth(0, 0.75, t) * (1 - 0.35 * smooth(0.8, 1, t))) + wave;
        pos.push((v.x + Math.sin(az) * o) * tuck, y, (v.z + Math.cos(az) * o) * tuck - 0.04);
      }
      const W = cols + 1, N = W * (rows + 1), quad = (a, b, c, d) => idx.push(a, b, c, c, b, d);
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const a = j * W + i; quad(a, a + W, a + 1, a + W + 1); quad(N + a, N + a + 1, N + a + W, N + a + W + 1); }
      for (let i = 0; i < cols; i++) { const a = rows * W + i; quad(a, N + a, a + 1, N + a + 1); quad(i, i + 1, N + i, N + i + 1); }
      for (let j = 0; j < rows; j++) { const a = j * W; quad(a, N + a, a + W, N + a + W); const b = a + cols; quad(b, b + W, N + b, N + b + W); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); out.push({ g });
    }
    const cone = (r, h, x, y, z, dx, dy, dz) => { const g = new THREE.ConeGeometry(r, h, 7); g.translate(0, h / 2 - 0.05, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx, dy, dz).normalize())); g.translate(x, y, z); out.push({ g }); };
    const topOpen = hide === undefined, v = new THREE.Vector3(), { A, B, C } = head;
    if (s.extra === 'quiff' && topOpen) { const g = blob(A * 0.86, 0.2 + 0.16 * len * vol, 0.42, 2.8, undefined, 30, 18), q = g.attributes.position; for (let i = 0; i < q.count; i++) { const x = q.getX(i) / A; q.setY(i, q.getY(i) + 0.14 * side * x + 0.05 * Math.cos(x * 9) * (q.getY(i) > 0)); q.setZ(i, q.getZ(i) + 0.03 * Math.cos(x * 9)); } g.rotateX(-0.3); g.translate(0, B + 0.03 + 0.1 * len * vol, C * 0.62); g.computeVertexNormals(); out.push({ g }); }
    if (s.extra === 'tufts' && topOpen) for (let i = 0; i < 16; i++) { const a = i * 2.4, q = Math.sqrt((i + 0.5) / 16) * 0.75; head.point(q * Math.sin(a), 0.95, q * Math.cos(a), T, v); cone(0.22, 0.46 * len * vol, v.x, v.y, v.z, Math.sin(a) * 0.7, 0.75, Math.cos(a) * 0.7 + 0.5); }
    if (s.extra === 'spikes' && topOpen) for (let i = 0; i < 26; i++) { const a = i * 2.4, q = Math.sqrt((i + 0.5) / 26) * 1.15; if (Math.cos(a) * q > 0.85) continue; head.point(q * Math.sin(a), 0.9, q * Math.cos(a), T * 0.6, v); cone(0.21, 0.62 * len * vol, v.x, v.y, v.z, v.x, v.y * 0.95, v.z); }
    const tail = (x, y, z, sx, dir, down) => { for (let i = 0; i < 6; i++) { const t = i / 5; ball(lerp(0.27, 0.12, t) * vol, x + dir * Math.sin(t * 2) * 0.32, y - down * len * t, z + sx * Math.sin(t * 1.9) * 0.4, 1, 1.35, 1); } };
    const tie = (x, y, z, r, rx = 0, ry = 0) => { const g = new THREE.TorusGeometry(r, 0.06, 8, 18); g.rotateX(rx); g.rotateY(ry); g.translate(x, y, z); out.push({ g, tie: true }); };
    if (s.extra === 'ponytail') { tie(0, B * 0.5, -C * 1.12, 0.17, 0.3); tail(0, B * 0.48, -C * 1.28, -1, 0, 1.35); }
    if (s.extra === 'pigtails') for (const d of [1, -1]) { tie(d * A * 1.12, B * 0.25, -0.15, 0.17, 0, Math.PI / 2); tail(d * (A * 1.12 + 0.18), B * 0.2, -0.15, 0, d * 0.6, 1.1); }
    if (s.extra === 'bun') { if (topOpen) { ball(0.4 * vol, 0, B * 1.08 + 0.2, -C * 0.35, 1, 0.85, 1, 3); tie(0, B * 1.0 + 0.06, -C * 0.33, 0.27, Math.PI / 2 - 0.25); } else ball(0.32 * vol, 0, -B * 0.25, -C * 1.12, 1, 0.9, 1, 3); }
    if (s.extra === 'braids') for (const d of [1, -1]) { const n = Math.round(5 + 4 * len); for (let i = 0; i < n; i++) ball(0.17 * lerp(1.05, 0.75, i / n) * vol, d * (A * 1.03 + (i % 2 ? 0.05 : -0.03)), -B * 0.3 - i * 0.21, 0.15 + i * 0.03, 1, 0.8, 1); tie(d * (A * 1.03), -B * 0.3 - n * 0.21 + 0.06, 0.15 + n * 0.03, 0.09, Math.PI / 2); }
    return out;
  }

  // ---------- Beards ----------
  function beardPieces(p, head, m) {
    const f = p.facial_hair, out = [], L = lerp(0.6, 1.6, p.beard_length); if (f === 'none' || f === 'stubble') return out;
    const spec = { short_beard: [0.1, -0.3, 0], full_beard: [0.15, -0.26, 0.1], long_beard: [0.22, -0.22, 0.75], goatee: [0.14, -0.55, 0.12], chin_strap: [0.09, -0.62, 0], sideburns: [0.09, -0.3, 0] }[f];
    if (spec) out.push({ g: shell((x, y, z, v) => {
      head.point(x, y, z, 0, v); const h = v.y / head.B, az = Math.abs(Math.atan2(x, z)); let top = lerp(spec[1], 0.12, smooth(0.62, 1.25, az)), on = az < 1.62 ? 1 : 0;
      if (f === 'goatee') { on = z > 0 ? smooth(1.12, 0.85, Math.hypot(v.x / (m.w * 1.25), (v.y - m.y + 0.36) / 0.4)) : 0; top = m.y / head.B - 0.08; } else if (f === 'sideburns') { if (az < 0.95 || h < -0.45) on = 0; top = 0.15; } else if (f === 'chin_strap') top = lerp(-0.7, 0.12, smooth(0.7, 1.3, az)); else if (z > 0) on *= smooth(0.95, 1.35, Math.hypot(v.x / (m.w * 1.2), (v.y - m.y - 0.02) / 0.15));
      const t = on * smooth(top + 0.05, top - 0.14, h);
      head.point(x, y, z, spec[0] * L * t + 0.012 - 0.07 * (1 - smooth(0, 0.12, t)), v); if (spec[2] && t > 0.05) { const d = smooth(-0.45, -1, h) * smooth(1.1, 0.2, az); v.y -= spec[2] * L * d * (1 - 0.35 * Math.abs(v.x)); v.z += 0.12 * d; v.x *= 1 - 0.25 * d * spec[2]; }
    }, 76, 44) });
    if (['mustache', 'handlebar', 'full_beard', 'long_beard', 'short_beard', 'goatee'].includes(f)) for (const d of [1, -1]) {
      const w = m.w * (f === 'handlebar' ? 1.25 : 1.05), curve = new THREE.CatmullRomCurve3([0, 0.35, 0.7, 1].map((t) => { const x = d * w * t, y = m.y + 0.2 - (f === 'handlebar' ? 0.1 * Math.sin(t * 3.1) - 0.13 * t ** 3 : 0.13 * t * t); return new THREE.Vector3(x, y, head.front(x, y) + 0.03); })), r = (f === 'short_beard' ? 0.05 : 0.085) * lerp(0.8, 1.3, p.beard_length), g = new THREE.TubeGeometry(curve, 12, r, 8);
      const q = g.attributes.position, c = new THREE.Vector3(); for (let i = 0; i <= 12; i++) { curve.getPoint(i / 12, c); const k = Math.max(0.12, Math.sin(Math.PI * lerp(0.28, 1, i / 12)) ** 0.7); for (let j = 0; j <= 8; j++) { const n = i * 9 + j; q.setXYZ(n, c.x + (q.getX(n) - c.x) * k, c.y + (q.getY(n) - c.y) * k, c.z + (q.getZ(n) - c.z) * k); } } g.computeVertexNormals(); out.push({ g });
    }
    return out;
  }

  // ---------- Drawing the face ----------
  function layout(p, head) {
    const er = lerp(0.12, 0.215, p.eye_size) * ({ dot: 0.62, oval: 0.85, big: 1.22, sparkle: 1.15 }[p.eye_style] || 1);
    return { eye: { x: Math.min(lerp(0.27, 0.5, p.eye_spacing), head.A - er - 0.12), y: lerp(-0.14, 0.2, p.eye_height), r: er }, mouth: { w: lerp(0.15, 0.36, p.mouth_size) * ({ small: 0.6, full_lips: 0.95 }[p.mouth_style] || 1), y: lerp(-0.62, -0.42, p.mouth_height) * head.B }, nose: { y: lerp(-0.2, -0.1, p.eye_height) } };
  }
  function drawFace(ctx, p, lay, u, gaze, skin, time) {
    const S = FACE_PX / (2 * SPAN), ell = (x, y, a, b, r = 0) => { ctx.beginPath(); ctx.ellipse(x, y, Math.max(0, a), Math.max(0, b), r, 0, 7); }, hairCol = PALETTE.hair_color[p.hair_color];
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = skin; ctx.fillRect(0, 0, FACE_PX, FACE_PX); ctx.setTransform(S, 0, 0, -S, FACE_PX / 2, FACE_PX / 2); ctx.lineCap = ctx.lineJoin = 'round';
    const deep = p.skin_tone > 0.6, line = shade(skin, deep ? -0.62 : -0.6), { eye, mouth } = lay, rose = deep ? '#c2473f' : '#ff6f7d';
    const blush = clamp(p.blush * 0.55 + u.blush * 0.5);
    if (blush > 0.02) for (const d of [1, -1]) { const x = d * (eye.x + 0.17), y = eye.y - eye.r - 0.13, g = ctx.createRadialGradient(x, y, 0, x, y, 0.19); g.addColorStop(0, rose); g.addColorStop(1, `${rose}00`); ctx.globalAlpha = blush * 0.75; ctx.fillStyle = g; ell(x, y, 0.19, 0.13); ctx.fill(); ctx.globalAlpha = 1; }
    if (p.freckles > 0.02) { const r = Face.rng(11); ctx.fillStyle = shade(skin, -0.38); ctx.globalAlpha = 0.65; for (let i = 0; i < Math.round(p.freckles * 34); i++) { const x = (r() * 2 - 1) * (eye.x + 0.24); ell(x, eye.y - eye.r - 0.07 - r() * 0.2 - Math.abs(x) * 0.05, 0.013 + r() * 0.01, 0.013 + r() * 0.01); ctx.fill(); } ctx.globalAlpha = 1; }
    const old = clamp((p.age - 42) / 40);
    if (old > 0.02) { ctx.strokeStyle = shade(skin, -0.32); ctx.globalAlpha = 0.25 + old * 0.55; ctx.lineWidth = 0.018; for (const d of [1, -1]) { ctx.beginPath(); ctx.moveTo(d * (mouth.w * 0.75 + 0.06), mouth.y + 0.28); ctx.quadraticCurveTo(d * (mouth.w + 0.16), mouth.y + 0.16, d * (mouth.w + 0.11), mouth.y - 0.02); ctx.stroke(); for (let i = 0; i < 1 + old * 2; i++) { ctx.beginPath(); ctx.moveTo(d * (eye.x + eye.r + 0.07), eye.y + 0.05 - i * 0.05); ctx.lineTo(d * (eye.x + eye.r + 0.15), eye.y + 0.08 - i * 0.08); ctx.stroke(); } } for (let i = 0; i < old * 3; i++) { ctx.beginPath(); ctx.moveTo(-0.28, 0.62 + i * 0.07); ctx.quadraticCurveTo(0, 0.65 + i * 0.07, 0.28, 0.62 + i * 0.07); ctx.stroke(); } ctx.globalAlpha = 1; }
    if (p.facial_hair === 'stubble') { ctx.fillStyle = p.beard_color === 'match_hair' ? hairCol : PALETTE.hair_color[p.beard_color]; ctx.globalAlpha = 0.24; ctx.beginPath(); ctx.moveTo(-1.3, -0.15); ctx.quadraticCurveTo(-0.6, -0.38, -mouth.w - 0.05, mouth.y + 0.24); ctx.quadraticCurveTo(0, mouth.y + 0.3, mouth.w + 0.05, mouth.y + 0.24); ctx.quadraticCurveTo(0.6, -0.38, 1.3, -0.15); ctx.lineTo(1.3, -1.35); ctx.lineTo(-1.3, -1.35); ctx.fill(); ctx.globalAlpha = 1; }
    mark(ctx, p, eye);
    // Eyes. "Left" is the character's own left, on the right of the picture.
    for (const d of [1, -1]) {
      const left = d > 0, x = d * eye.x, y = eye.y, blink = clamp(Math.max(u[left ? 'blink_left' : 'blink_right'], p.eye_style === 'sleepy' ? 0.36 : 0)), open = clamp((1 - blink) * (1 + u.eyes_wide * 0.16) * (1 - u.squint * 0.42), 0, 1.2), wide = p.eye_style === 'almond' ? 1.22 : p.eye_style === 'oval' ? 0.72 : 1, a = eye.r * wide, b = eye.r * (p.eye_style === 'almond' ? 0.78 : p.eye_style === 'oval' ? 1.25 : 1.06) * open;
      let iris = PALETTE.iris_color[p.iris_color]; if (p.heterochromia === 'left_blue' && left) iris = PALETTE.iris_color.light_blue; if (p.heterochromia === 'right_green' && !left) iris = PALETTE.iris_color.green;
      const shadow = PALETTE.eyeshadow[p.eyeshadow]; if (shadow) { ctx.fillStyle = shadow; ctx.globalAlpha = 0.75; ell(x, y + 0.045, a * 1.22, eye.r * 1.2, 0); ctx.fill(); ctx.globalAlpha = 1; }
      const gx = gaze[0] * eye.r * 0.36, gy = gaze[1] * eye.r * 0.3;
      if (open < 0.14) { ctx.strokeStyle = line; ctx.lineWidth = 0.045; ctx.beginPath(); const c = u.smile > 0.45 ? 1 : -1; ctx.moveTo(x - a, y - c * 0.035); ctx.quadraticCurveTo(x, y + c * eye.r * 0.75, x + a, y - c * 0.035); ctx.stroke(); } else if (p.eye_style === 'dot' || p.eye_style === 'oval') {
        ctx.fillStyle = '#1d1a20'; ell(x + gx * 0.6, y + gy * 0.6, a, b); ctx.fill(); ctx.save(); ctx.clip(); ctx.fillStyle = iris; ctx.globalAlpha = 0.85; ell(x + gx * 0.6, y - b * 0.75 + gy * 0.6, a * 0.85, b * 0.6); ctx.fill(); ctx.restore(); ctx.globalAlpha = 1; ctx.fillStyle = '#fff'; ell(x + gx * 0.6 - a * 0.28, y + gy * 0.6 + b * 0.42, a * 0.3, b * 0.24); ctx.fill();
      } else {
        const outline = () => { if (p.eye_style === 'almond') { ctx.beginPath(); ctx.moveTo(x - d * a, y - b * 0.25); ctx.quadraticCurveTo(x - d * a * 0.2, y + b * 1.65, x + d * a, y + b * 0.3); ctx.quadraticCurveTo(x + d * a * 0.1, y - b * 1.6, x - d * a, y - b * 0.25); } else ell(x, y, a, b); };
        outline(); ctx.fillStyle = '#fff'; ctx.fill(); ctx.save(); outline(); ctx.clip(); const sp = p.eye_style === 'sparkle', ir = eye.r * (sp ? 0.86 : 0.68), px = x + gx, py = y + gy - (sp ? 0.01 : 0);
        ctx.fillStyle = iris; ell(px, py, ir, ir * (sp ? 1.12 : 1)); ctx.fill(); ctx.fillStyle = shade(iris, -0.45); ell(px, py + ir * 0.35, ir, ir * 0.7); ctx.globalAlpha = 0.4; ctx.fill(); ctx.globalAlpha = 1; ctx.fillStyle = '#17141a'; ell(px, py, ir * 0.52, ir * (sp ? 0.62 : 0.52)); ctx.fill(); ctx.fillStyle = '#fff'; ell(px - ir * 0.34, py + ir * 0.4, ir * 0.25, ir * 0.25); ctx.fill(); if (sp) { ell(px + ir * 0.36, py - ir * 0.42, ir * 0.15, ir * 0.15); ctx.fill(); ell(px + ir * 0.4, py + ir * 0.36, ir * 0.09, ir * 0.09); ctx.fill(); }
        if (p.eye_style === 'sleepy' || blink > 0.25) { ctx.fillStyle = shade(skin, -0.1); ctx.fillRect(x - a * 1.3, y + b * (1 - 1.1 * (p.eye_style === 'sleepy' ? 0.62 : blink * 0.6)), a * 2.6, b * 2); }
        ctx.restore(); ctx.strokeStyle = line; ctx.lineWidth = 0.032; ctx.save(); ctx.beginPath(); ctx.rect(x - a * 1.5, y + b * 0.05, a * 3, b * 3); ctx.clip(); outline(); ctx.stroke(); ctx.restore();
      }
      if (p.lashes !== 'none' && open >= 0.14) { ctx.strokeStyle = '#1d1a20'; ctx.lineWidth = 0.03; const n = p.lashes === 'short' ? 2 : 3, len = p.lashes === 'long' ? 0.12 : 0.07; for (let i = 0; i < n; i++) { const an = 0.25 + i * 0.36, ex = x + d * Math.cos(an) * a, ey = y + Math.sin(an) * b; ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex + d * Math.cos(an) * len, ey + Math.sin(an) * len + 0.02); ctx.stroke(); } if (p.lashes === 'winged') { ctx.fillStyle = '#1d1a20'; ctx.beginPath(); ctx.moveTo(x + d * a * 0.5, y + b * 0.85); ctx.quadraticCurveTo(x + d * a, y + b * 0.6, x + d * (a + 0.15), y + b * 0.55 + 0.08); ctx.quadraticCurveTo(x + d * a, y + b * 0.1, x + d * a * 0.94, y + b * 0.25); ctx.fill(); } }
      if (p.brow_style !== 'none') {
        const raise = u.brow_raise * 0.13 + (left ? u.brow_raise_left * 0.15 : -u.brow_raise_left * 0.02) - u.brow_down * 0.07, by = y + eye.r * 1.12 + 0.12 + raise, w = Math.max(0.17, eye.r * 1.15), tilt = u.brow_inner_up * 0.12 - u.brow_down * 0.13 + ({ angled: -0.08, worried: 0.08 }[p.brow_style] || 0), arch = { straight: 0, arched: 0.07, round: 0.11, angled: 0.03, worried: 0.03 }[p.brow_style];
        ctx.strokeStyle = p.brow_color === 'match_hair' ? (p.hair_style === 'bald' ? shade(hairCol, -0.1) : shade(hairCol, p.skin_tone > 0.7 && new THREE.Color(hairCol).getHSL({}).l > 0.5 ? -0.1 : -0.28)) : PALETTE.hair_color[p.brow_color]; ctx.lineWidth = lerp(0.035, 0.115, p.brow_thickness); ctx.beginPath(); ctx.moveTo(x - d * w, by + tilt); ctx.quadraticCurveTo(x + d * w * 0.1, by + arch * 2 + tilt * 0.3, x + d * w, by - tilt * 0.35 - (arch ? 0.015 : 0)); ctx.stroke();
      }
    }
    // Mouth
    const lips = PALETTE.lip_color[p.lipstick], w = mouth.w * (1 + u.smile * 0.28 - u.mouth_round * 0.52), wob = u.wobble * Math.sin(time * 26) * 0.012, curve = (u.smile - u.frown) * 0.17, my = mouth.y - curve * 0.35, open = clamp(u.mouth_open) * 0.34, lx = -w, rx = w, ly = my + curve + (u.smirk ? -0.02 : 0), ry = my + curve + u.smirk * 0.12, full = p.mouth_style === 'full_lips' ? 1.5 : p.mouth_style === 'lips' ? 1 : 0, lipCol = lips || (full ? mix(skin, deep ? '#a8443f' : '#d9596a', 0.45) : null);
    const cu = my - curve * 0.72 + open * 0.42 * u.mouth_round, cd = my - curve * 0.95 - open * 2.1;
    if (open > 0.02 || u.mouth_round > 0.5) {
      const shape = () => { ctx.beginPath(); if (u.mouth_round > 0.5) ctx.ellipse(0, my - open * 0.35, w * 0.8, Math.max(0.045, open * 0.75), 0, 0, 7); else { ctx.moveTo(lx, ly); ctx.quadraticCurveTo(wob, cu, rx, ry); ctx.quadraticCurveTo(rx * 0.7, cd, 0, cd * 0.5 + (my - open) * 0.5 - 0.02); ctx.quadraticCurveTo(lx * 0.7, cd, lx, ly); } ctx.closePath(); };
      shape(); ctx.fillStyle = '#5b1f2b'; ctx.fill(); ctx.save(); shape(); ctx.clip(); if (u.tongue > 0.05 || open > 0.12) { ctx.fillStyle = '#f0727c'; ell(0, my - open * 1.15 - 0.03 - curve * 0.6, w * 0.62, open * 0.62 + 0.02); ctx.fill(); }
      if (u.teeth > 0.05 || p.mouth_style === 'fangs' || p.mouth_style === 'gap') { ctx.fillStyle = '#fff'; const th = Math.max(0.055, open * 0.42); ctx.beginPath(); ctx.moveTo(lx, ly + 0.2); ctx.lineTo(lx, ly); ctx.quadraticCurveTo(0, cu - th * 1.6, rx, ry); ctx.lineTo(rx, ry + 0.2); ctx.fill(); if (p.mouth_style === 'gap') { ctx.fillStyle = '#5b1f2b'; ctx.fillRect(-0.025, my - 0.4, 0.05, 0.6); } if (p.mouth_style === 'fangs') { ctx.fillStyle = '#fff'; for (const d of [1, -1]) { ctx.beginPath(); ctx.moveTo(d * w * 0.7, my + 0.03); ctx.lineTo(d * w * 0.38, my + 0.01); ctx.lineTo(d * w * 0.54, my - 0.15); ctx.fill(); } } }
      ctx.restore(); shape(); ctx.strokeStyle = lipCol ? css(lipCol) : line; ctx.lineWidth = lipCol ? 0.05 + full * 0.018 : 0.034; ctx.stroke();
    } else {
      if (full || lips) { const f = 0.052 * (full || 0.8); ctx.fillStyle = css(lipCol); ctx.beginPath(); ctx.moveTo(lx, ly); ctx.quadraticCurveTo(-w * 0.42, my + f * 2.4 - curve * 0.2, 0, my + f * 0.95 - curve * 0.4); ctx.quadraticCurveTo(w * 0.42, my + f * 2.4 - curve * 0.2, rx, ry); ctx.quadraticCurveTo(0, my - f * 4 - curve * 0.95, lx, ly); ctx.fill(); }
      ctx.strokeStyle = full || lips ? shade(css(lipCol), -0.45) : line; ctx.lineWidth = full || lips ? 0.022 : 0.042; ctx.beginPath(); ctx.moveTo(lx, ly);
      if (p.mouth_style === 'cat') { ctx.quadraticCurveTo(-w * 0.55, my - 0.13 - curve * 0.4, 0, my + 0.03); ctx.quadraticCurveTo(w * 0.55, my - 0.13 - curve * 0.4, rx, ry); } else ctx.quadraticCurveTo(wob, my - curve * 0.95, rx, ry);
      ctx.stroke(); if (p.mouth_style === 'fangs') { ctx.fillStyle = '#fff'; ctx.strokeStyle = line; ctx.lineWidth = 0.012; for (const d of [1, -1]) { const y = my - curve * 0.32 - 0.012; ctx.beginPath(); ctx.moveTo(d * w * 0.66, y + 0.02); ctx.lineTo(d * w * 0.4, y); ctx.lineTo(d * w * 0.53, y - 0.1); ctx.closePath(); ctx.fill(); ctx.stroke(); } }
    }
    if (u.tongue > 0.6 && open < 0.2 && !u.smile) { ctx.fillStyle = '#f0727c'; ctx.beginPath(); ctx.roundRect(-0.07, my - 0.2, 0.14, 0.17, 0.07); ctx.fill(); }
  }
  function star(ctx, x, y, r, n = 5, k = 0.45) { ctx.beginPath(); for (let i = 0; i < n * 2; i++) { const a = (i * Math.PI) / n + Math.PI / 2, q = i % 2 ? r * k : r; ctx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } ctx.closePath(); }
  function heart(ctx, x, y, r) { ctx.beginPath(); ctx.moveTo(x, y - r); ctx.bezierCurveTo(x - r * 1.7, y + r * 0.15, x - r * 0.8, y + r * 1.25, x, y + r * 0.45); ctx.bezierCurveTo(x + r * 0.8, y + r * 1.25, x + r * 1.7, y + r * 0.15, x, y - r); ctx.closePath(); }
  function mark(ctx, p, eye) {
    const x = -(eye.x + 0.16), y = eye.y - eye.r - 0.17;
    if (p.face_mark === 'mole') { ctx.fillStyle = '#3a2119'; ctx.beginPath(); ctx.arc(-x - 0.08, y - 0.08, 0.024, 0, 7); ctx.fill(); }
    if (p.face_mark === 'star') { ctx.fillStyle = '#ffc93c'; star(ctx, x, y, 0.13); ctx.fill(); }
    if (p.face_mark === 'heart') { ctx.fillStyle = '#ef476f'; heart(ctx, x, y, 0.09); ctx.fill(); }
    if (p.face_mark === 'stripes') { ctx.strokeStyle = '#3a78e8'; ctx.lineWidth = 0.045; for (const d of [1, -1]) for (const k of [0, 0.09]) { ctx.beginPath(); ctx.moveTo(d * (eye.x - 0.05), y + 0.02 - k); ctx.lineTo(d * (eye.x + 0.22), y + 0.05 - k); ctx.stroke(); } }
    if (p.face_mark === 'scar') { ctx.strokeStyle = 'rgba(150,50,50,.7)'; ctx.lineWidth = 0.024; ctx.beginPath(); ctx.moveTo(x - 0.06, y + 0.13); ctx.lineTo(x + 0.06, y - 0.13); ctx.stroke(); for (const k of [-0.07, 0, 0.07]) { ctx.beginPath(); ctx.moveTo(x - k * 0.5 - 0.045, y + k - 0.02); ctx.lineTo(x - k * 0.5 + 0.045, y + k + 0.02); ctx.stroke(); } }
    if (p.face_mark === 'plaster') { ctx.save(); ctx.translate(x, y); ctx.rotate(0.45); ctx.fillStyle = '#e9b98c'; ctx.beginPath(); ctx.roundRect(-0.17, -0.055, 0.34, 0.11, 0.05); ctx.fill(); ctx.fillStyle = '#f7ddc1'; ctx.fillRect(-0.055, -0.055, 0.11, 0.11); ctx.restore(); }
  }

  // ---------- Clothes, drawn on the front ----------
  const BODY_PX = 512, BODY = { y: -2.42, h: 1.12, d: 0.55, span: 1.4 };
  function drawBody(ctx, p, skin, W) {
    const S = BODY_PX / (2 * BODY.span), main = PALETTE.cloth[p.outfit_color], accent = PALETTE.cloth[p.accent_color], dark = shade(main, -0.28), H = BODY.h, poly = (...pts) => { ctx.beginPath(); for (let i = 0; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.closePath(); };
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = main; ctx.fillRect(0, 0, BODY_PX, BODY_PX); ctx.setTransform(S, 0, 0, -S, BODY_PX / 2, BODY_PX / 2); ctx.lineCap = ctx.lineJoin = 'round';
    const print = (y = 0.05, r = 0.3) => {
      ctx.fillStyle = ctx.strokeStyle = accent;
      if (p.print === 'stripes') for (let i = -1; i < 6; i++) ctx.fillRect(-2, 0.75 - i * 0.36, 4, 0.16);
      if (p.print === 'dots') for (let i = 0; i < 60; i++) { ctx.beginPath(); ctx.arc(((i % 8) - 3.5) * 0.34 + (Math.floor(i / 8) % 2) * 0.17, 1 - Math.floor(i / 8) * 0.3, 0.06, 0, 7); ctx.fill(); }
      if (p.print === 'star') { star(ctx, 0, y, r); ctx.fill(); } if (p.print === 'heart') { heart(ctx, 0, y, r * 0.8); ctx.fill(); }
      if (p.print === 'bolt') { poly(0.08, y + 0.38, -0.22, y - 0.05, -0.03, y - 0.05, -0.1, y - 0.4, 0.22, y + 0.08, 0.02, y + 0.08); ctx.fill(); }
      if (p.print === 'number') { ctx.save(); ctx.scale(1, -1); ctx.font = '800 .72px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('7', 0, -y + 0.27); ctx.restore(); }
    };
    const trim = (c = dark, w = 0.05) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.stroke(); }, buttons = (y0, n, c) => { ctx.fillStyle = c; for (let i = 0; i < n; i++) { ctx.beginPath(); ctx.arc(0, y0 - i * 0.32, 0.035, 0, 7); ctx.fill(); } };
    const o = p.outfit, neck = (path) => { ctx.fillStyle = skin; path(); ctx.fill(); path(); trim(); };
    if (o === 'overalls') { ctx.fillStyle = accent; ctx.fillRect(-2, -2, 4, 4); if (p.print === 'stripes') { ctx.fillStyle = shade(accent, -0.18); for (let i = -1; i < 6; i++) ctx.fillRect(-2, 0.75 - i * 0.36, 4, 0.16); } ctx.fillStyle = main; ctx.beginPath(); ctx.roundRect(-0.52, -2, 1.04, 2.38, 0.08); ctx.fill(); ctx.fillRect(-2, -2, 4, 1.45); ctx.lineWidth = 0.17; ctx.strokeStyle = main; for (const d of [1, -1]) { ctx.beginPath(); ctx.moveTo(d * 0.42, 0.3); ctx.lineTo(d * 0.55, 1.2); ctx.stroke(); ctx.fillStyle = PALETTE.metal[p.metal]; ctx.beginPath(); ctx.arc(d * 0.42, 0.26, 0.06, 0, 7); ctx.fill(); } ctx.strokeStyle = dark; ctx.lineWidth = 0.03; ctx.beginPath(); ctx.roundRect(-0.27, -0.32, 0.54, 0.42, 0.06); ctx.stroke(); return; }
    if (o === 'suit' || o === 'jacket') {
      if (o === 'jacket' && p.print !== 'none') { ctx.fillStyle = shade(accent, 0); ctx.fillRect(-0.4, -2, 0.8, 4); } ctx.fillStyle = accent; poly(-0.42, 1.2, 0.42, 1.2, o === 'suit' ? 0.03 : 0.3, o === 'suit' ? -0.42 : -1.2, o === 'suit' ? -0.03 : -0.3, o === 'suit' ? -0.42 : -1.2); ctx.fill();
      if (o === 'suit') { const tie = p.accent_color === 'white' || p.accent_color === 'cream' ? '#c8323c' : shade(accent, -0.45); ctx.fillStyle = tie; poly(-0.1, 1.06, 0.1, 1.06, 0.06, 0.9, 0.12, 0.05, 0, -0.14, -0.12, 0.05, -0.06, 0.9); ctx.fill(); }
      ctx.fillStyle = dark; for (const d of [1, -1]) { if (o === 'suit') { poly(d * 0.38, 1.2, d * 0.72, 0.85, d * 0.52, 0.62, d * 0.62, 0.52, d * 0.03, -0.44); ctx.fill(); } else { ctx.strokeStyle = dark; ctx.lineWidth = 0.1; ctx.beginPath(); ctx.moveTo(d * 0.42, 1.2); ctx.lineTo(d * 0.3, -1.2); ctx.stroke(); ctx.lineWidth = 0.035; ctx.beginPath(); ctx.moveTo(d * 0.55, -0.55); ctx.lineTo(d * 0.85, -0.42); ctx.stroke(); } } if (o === 'suit') buttons(-0.55, 2, '#17181c'); else neckline(ctx, skin, 0.3); return;
    }
    if (o === 'bare_shoulders') { print(-0.2); ctx.fillStyle = skin; ctx.fillRect(-2, 0.55, 4, 2); ctx.beginPath(); ctx.moveTo(-1.4, 0.55); ctx.lineTo(1.4, 0.55); trim(); return; }
    print(o === 'v_neck' ? -0.12 : 0);
    if (o === 'v_neck') neck(() => poly(-0.42, 1.25, 0.42, 1.25, 0, 0.42)); if (o === 'crew_neck' || o === 'sporty') neck(() => { ctx.beginPath(); ctx.ellipse(0, H, 0.42, 0.2, 0, 0, 7); }); if (o === 'scoop_neck' || o === 'dress') neck(() => { ctx.beginPath(); ctx.ellipse(0, H, 0.5, 0.42, 0, 0, 7); });
    if (o === 'collared') { ctx.strokeStyle = dark; ctx.lineWidth = 0.025; ctx.beginPath(); ctx.moveTo(0, 1.2); ctx.lineTo(0, -1.2); ctx.stroke(); buttons(0.65, 6, accent); }
    if (o === 'hoodie') { ctx.strokeStyle = dark; ctx.lineWidth = 0.035; ctx.beginPath(); ctx.moveTo(-0.32, -0.38); ctx.lineTo(0.32, -0.38); ctx.lineTo(0.55, -0.78); ctx.lineTo(0.55, -1.0); ctx.lineTo(-0.55, -1.0); ctx.lineTo(-0.55, -0.78); ctx.closePath(); ctx.stroke(); ctx.strokeStyle = accent; ctx.lineWidth = 0.05; for (const d of [1, -1]) { ctx.beginPath(); ctx.moveTo(d * 0.17, 0.92); ctx.lineTo(d * 0.2, 0.42); ctx.stroke(); } }
    if (o === 'sporty') { ctx.fillStyle = accent; for (const d of [1, -1]) { ctx.fillRect(d * (W - 0.2) - 0.06, -2, 0.12, 4); } }
    if (o === 'dress') { ctx.fillStyle = accent; ctx.fillRect(-2, -0.62, 4, 0.16); }
  }
  function neckline(ctx, skin, r) { ctx.fillStyle = skin; ctx.beginPath(); ctx.ellipse(0, 1.14, r, 0.16, 0, 0, 7); ctx.fill(); }

  const DEPENDS = {
    head: ['head_shape', 'head_width', 'head_height', 'jaw', 'ear_size', 'nose', 'nose_size', 'eye_height'],
    hair: ['head_shape', 'head_width', 'head_height', 'jaw', 'hair_style', 'hair_length', 'hair_volume', 'hair_part', 'hat', 'facial_hair', 'beard_length', 'mouth_size', 'mouth_height', 'mouth_style'],
    extras: ['head_shape', 'head_width', 'head_height', 'jaw', 'glasses', 'hat', 'headphones', 'earrings', 'ear_size', 'eye_size', 'eye_spacing', 'eye_height', 'eye_style', 'hair_style', 'hair_volume', 'lens_tint', 'outfit'],
    body: ['build', 'outfit', 'necklace', 'head_height', 'print', 'accent_color', 'outfit_color', 'skin_tone', 'skin_undertone', 'metal'],
  };
  const SLEEVE = { crew_neck: 'short', v_neck: 'short', scoop_neck: 'none', dress: 'short', sporty: 'none', bare_shoulders: 'none', overalls: 'short' };

  class Character {
    constructor() {
      this.root = new THREE.Group(); this.parts = {}; this.p = null; this.time = 0; this.units = Object.fromEntries(UNITS.map((k) => [k, 0])); this.gaze = [0, 0];
      this.faceCanvas = canvas(FACE_PX); this.faceCtx = this.faceCanvas.getContext('2d'); this.bodyCanvas = canvas(BODY_PX); this.bodyCtx = this.bodyCanvas.getContext('2d');
      const tex = (c) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
      this.faceMap = tex(this.faceCanvas); this.bodyMap = tex(this.bodyCanvas);
      const std = (o = {}) => new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0, ...o });
      this.mat = { face: std({ map: this.faceMap }), skin: std(), hair: std({ roughness: 0.48 }), hairDark: std(), beard: std({ roughness: 0.6 }), tie: std(), cloth: std({ roughness: 0.82 }), front: std({ map: this.bodyMap, roughness: 0.82 }), accent: std({ roughness: 0.8 }), hat: std({ roughness: 0.7 }), hatDark: std({ roughness: 0.7 }), metal: std({ metalness: 0.75, roughness: 0.28 }), lens: std({ transparent: true, roughness: 0.08, side: THREE.DoubleSide }), black: std({ color: '#23252b', roughness: 0.5 }), pearl: std({ color: '#fbf6ec', roughness: 0.2 }), glow: std({ color: '#7ee8ff', emissive: '#2ec4ff', emissiveIntensity: 0.9 }) };
    }
    add(part, name, geometry, material, tag) { const m = new THREE.Mesh(geometry, material); m.castShadow = m.receiveShadow = true; m.userData.part = tag; this.parts[part].add(m); m.name = name; return m; }
    clear(part) { const g = this.parts[part]; if (g) { g.traverse((o) => o.geometry?.dispose()); this.root.remove(g); } this.parts[part] = new THREE.Group(); this.root.add(this.parts[part]); }
    set(p) {
      const old = this.p; this.p = { ...p }; const changed = (part) => !old || DEPENDS[part].some((k) => old[k] !== p[k]);
      const head = (this.head = headOf(p)), lay = (this.lay = layout(p, head)), M = this.mat, hairCol = PALETTE.hair_color[p.hair_color];
      this.skin = skinOf(p); M.skin.color.set(this.skin); M.hair.color.set(hairCol); M.hairDark.color.set(shade(hairCol, -0.35)); M.beard.color.set(p.beard_color === 'match_hair' ? hairCol : PALETTE.hair_color[p.beard_color]); M.tie.color.set(PALETTE.cloth[p.outfit_color]); M.cloth.color.set(p.outfit === 'overalls' ? PALETTE.cloth[p.accent_color] : PALETTE.cloth[p.outfit_color]); M.accent.color.set(PALETTE.cloth[p.accent_color]); M.hat.color.set(PALETTE.cloth[p.hat_color]); M.hatDark.color.set(shade(PALETTE.cloth[p.hat_color], -0.3)); M.metal.color.set(PALETTE.metal[p.metal]); M.lens.color.set(mix('#dff1ff', '#15181f', p.lens_tint)); M.lens.opacity = lerp(0.16, 0.94, p.lens_tint);
      if (changed('head')) this.buildHead(p, head, lay); if (changed('hair')) this.buildHair(p, head, lay); if (!old || old.hair_highlights !== p.hair_highlights || old.hair_color !== p.hair_color || changed('hair')) this.streaks(p, hairCol); if (changed('extras')) this.buildExtras(p, head, lay); if (changed('body')) this.buildBody(p, head);
      this.draw();
    }
    buildHead(p, head) {
      this.clear('head'); this.add('head', 'head', splitFront(shell((x, y, z, v) => head.point(x, y, z, 0, v), 48, 34), SPAN, SPAN), [this.mat.face, this.mat.skin], 'face');
      const e = lerp(0.6, 1.5, p.ear_size), n = lerp(0.65, 1.5, p.nose_size);
      for (const d of [1, -1]) { const g = blob(0.13, 0.22, 0.16, 2.6, undefined, 18, 12); g.scale(e, e, e); g.translate(d * (head.A * 0.985 + 0.045 * e), -0.03, -0.02); this.add('head', 'ear', g, this.mat.skin, 'face'); }
      const y = this.lay.nose.y; let g = null;
      if (p.nose === 'button') g = blob(0.1 * n, 0.085 * n, 0.1 * n, 2, undefined, 20, 14); if (p.nose === 'round') g = blob(0.15 * n, 0.14 * n, 0.17 * n, 2, undefined, 24, 16); if (p.nose === 'wide') g = blob(0.21 * n, 0.09 * n, 0.12 * n, 2.4, undefined, 24, 14); if (p.nose === 'triangle') g = blob(0.13 * n, 0.17 * n, 0.15 * n, 2.8, (h) => 0.62 - h * 0.45, 20, 16); if (p.nose === 'long') g = blob(0.09 * n, 0.24 * n, 0.15 * n, 3, (h) => 0.85 - h * 0.28, 20, 16);
      if (g) { g.translate(0, y, head.front(0, y) + 0.035); this.add('head', 'nose', g, this.mat.skin, 'nose'); }
      const neck = new THREE.CylinderGeometry(0.34, 0.38, 0.8, 24); neck.translate(0, -head.B - 0.12, -0.04); this.add('head', 'neck', neck, this.mat.skin, 'outfit');
    }
    buildHair(p, head, lay) {
      this.clear('hair'); for (const o of hairPieces(p, head)) this.add('hair', 'hair', o.g, o.tie ? this.mat.tie : o.dark ? this.mat.hairDark : this.mat.hair, 'hair');
      for (const o of beardPieces(p, head, lay.mouth)) this.add('hair', 'beard', o.g, this.mat.beard, 'beard');
    }
    /** Lighter streaks as vertex colours. */
    streaks(p, base) {
      const on = p.hair_highlights > 0.02; if (this.mat.hair.vertexColors !== on) { this.mat.hair.vertexColors = on; this.mat.hair.needsUpdate = true; } if (!on) return; this.mat.hair.color.set('#fff'); const a = new THREE.Color(base), b = mix(base, '#ffe9b8', 0.35 + 0.45 * p.hair_highlights), c = new THREE.Color();
      this.parts.hair.traverse((o) => { if (o.material !== this.mat.hair) return; const q = o.geometry.attributes.position, col = new Float32Array(q.count * 3); for (let i = 0; i < q.count; i++) { const an = Math.atan2(q.getX(i), q.getZ(i)), k = Math.sin(an * 7 + 1) * 0.5 + Math.sin(an * 17) * 0.25 + 0.4; c.copy(a).lerp(b, 0.85 * smooth(0.95 - 0.8 * p.hair_highlights, 1.35 - 0.6 * p.hair_highlights, k)); col.set([c.r, c.g, c.b], i * 3); } o.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3)); });
    }
    buildExtras(p, head, lay) {
      this.clear('extras'); const M = this.mat, { A, B, C } = head, add = (g, m, tag, name = tag) => this.add('extras', name, g, m, tag), hv = HAIR[p.hair_style] ? (HAIR[p.hair_style].t + (HAIR[p.hair_style].curls || 0) * 0.5 + (HAIR[p.hair_style].far || 0)) * lerp(0.6, 1.5, p.hair_volume) : 0;
      if (p.glasses !== 'none') {
        const e = lay.eye, r = Math.max(0.23, e.r * 1.32), x = Math.max(e.x, r + 0.04), z = Math.max(head.front(x, e.y), head.front(0, e.y)) + 0.1, sh = new THREE.Shape(), k = p.glasses, shapeOf = () => { if (k === 'rectangular' || k === 'browline' || k === 'rimless') { const w = r * 1.16, h = r * 0.84, q = 0.09; sh.moveTo(-w + q, -h); sh.lineTo(w - q, -h); sh.quadraticCurveTo(w, -h, w, -h + q); sh.lineTo(w, h - q); sh.quadraticCurveTo(w, h, w - q, h); sh.lineTo(-w + q, h); sh.quadraticCurveTo(-w, h, -w, h - q); sh.lineTo(-w, -h + q); sh.quadraticCurveTo(-w, -h, -w + q, -h); } else if (k === 'aviator') { sh.moveTo(-r * 0.95, r * 0.75); sh.quadraticCurveTo(0, r * 1.02, r * 1.15, r * 0.75); sh.quadraticCurveTo(r * 1.25, -r * 0.7, r * 0.2, -r * 1.08); sh.quadraticCurveTo(-r * 0.95, -r * 0.9, -r * 0.95, r * 0.75); } else if (k === 'cat_eye') { sh.moveTo(-r, r * 0.45); sh.quadraticCurveTo(0, r * 0.7, r * 1.38, r * 1.12); sh.quadraticCurveTo(r * 1.15, -r * 0.8, 0, -r * 0.85); sh.quadraticCurveTo(-r, -r * 0.8, -r, r * 0.45); } else if (k === 'star') { for (let i = 0; i <= 10; i++) { const a = (i * Math.PI) / 5 + Math.PI / 2, q = i % 2 ? r * 0.72 : r * 1.4; sh[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q); } } else sh.absarc(0, 0, r, 0, Math.PI * 2); };
        if (k === 'visor') { const g = shell((dx, dy, dz, v) => { head.point(dx, dy, dz, 0, v); const on = dz > -0.05 && Math.abs(v.y - e.y) < r * 0.85; head.point(dx, dy, dz, on ? 0.12 : -0.1, v); if (on) v.y = clamp(v.y, e.y - r * 0.8, e.y + r * 0.8); }, 60, 60); add(g, M.lens.opacity > 0.5 ? M.lens : M.glow, 'glasses'); } else {
          shapeOf(); const pts = sh.getSpacedPoints(48), th = k === 'rimless' ? 0.008 : k === 'round' || k === 'aviator' ? 0.026 : 0.04;
          for (const d of [1, -1]) { const path = new THREE.CatmullRomCurve3(pts.slice(0, -1).map((q) => new THREE.Vector3(d * (x + q.x), e.y + q.y, z)), true, 'catmullrom', 0.1), g = new THREE.TubeGeometry(path, 64, th, 6, true); add(g, k === 'rectangular' || k === 'cat_eye' || k === 'star' ? (p.metal === 'black' ? M.black : M.metal) : M.metal, 'glasses'); const lens = new THREE.ShapeGeometry(sh, 24); lens.scale(d, 1, 1); lens.translate(d * x, e.y, z - 0.005); const lm = add(lens, M.lens, 'glasses'); lm.castShadow = false; if (k === 'browline') { const bar = new THREE.CapsuleGeometry(0.055, r * 2, 4, 10); bar.rotateZ(Math.PI / 2); bar.translate(d * x, e.y + r * 0.84, z); add(bar, M.black, 'glasses'); }
            const side = x + r * (k === 'cat_eye' ? 1.2 : 1.1), arm = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(d * side, e.y + r * 0.4, z), new THREE.Vector3(d * (Math.max(A, side) + 0.05), e.y + r * 0.35, z - 0.16), new THREE.Vector3(d * (A + 0.07), e.y + r * 0.2, 0)]), 16, Math.max(0.022, th * 0.8), 6); add(arm, M.metal, 'glasses'); }
          const gap = x - r * 0.95, br = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(-gap, e.y + r * 0.25, z), new THREE.Vector3(0, e.y + r * 0.55, z + 0.03), new THREE.Vector3(gap, e.y + r * 0.25, z)), 10, Math.max(0.018, th * 0.8), 6); add(br, M.metal, 'glasses');
        }
      }
      const covers = HAT_HIDES[p.hat], off = Math.min(0.1, hv * 0.4) + 0.05, L = covers === undefined ? 0 : covers * B, hs = HAIR[p.hair_style], top = hs ? (hs.t + (hs.up || 0) * lerp(0.82, 1.18, p.hair_length) + (hs.far || (hs.curls ? 0.09 : 0)) + (hs.curls || 0) * 0.7) * lerp(0.6, 1.5, p.hair_volume) : 0, side = (h, out, drop = 0) => (a, v) => { head.at(a, h, out, v); v.y += drop; };
      // A cap that follows the head from height `line` up; up adds height, flat cuts it off.
      const dome = (line, t, up = 0, dent) => { const rings = [side(line, -0.02), side(line, t + off)]; for (let i = 1; i <= 12; i++) { const h = lerp(line, 1, Math.sin((i / 12) * Math.PI / 2) ** 0.8), rise = (t + off) * smooth(line, 1, h) + up * smooth(line, 0.95, h); rings.push((a, v) => { head.at(a, Math.min(1, h), t + off, v); v.y += rise; dent?.(v, h); }); } return loft(rings); };
      // A flat ring around the head at a height, from scale r1 to r2 of the outline.
      const brim = (r2, y, bend = () => 0, r1 = 0.9) => { const row = (t, under) => (a, v) => { head.at(a, 0, 0, v); const k = lerp(r1, typeof r2 === 'function' ? r2(a) : r2, t); v.x *= k; v.z *= k; v.y = y + bend(a, t) - (under ? 0.055 : 0); }, up = [], down = []; for (let j = 0; j <= 4; j++) { up.push(row(j / 4, false)); down.push(row(j / 4, true)); } return loft([...down, ...up.reverse()], 64, true); };
      const band = (h0, h1, out) => loft([side(h0, -0.03), side(h0, out), side(h1, out), side(h1, -0.03)], 64);
      const tube = (levels, m) => add(loft(levels.map(([y, k, o]) => (a, v) => { head.at(a, 0, o, v); v.x *= k; v.z *= k; v.y = y; }), 56), m, 'hat');
      if (p.hat === 'cap' || p.hat === 'backwards_cap') { add(dome(covers, 0.05, 0.05), M.hat, 'hat'); const g = brim((a) => 1.0 + off + 0.74 * Math.max(0, Math.cos(a)) ** 0.55 * smooth(1.35, 0.75, Math.abs(a)), L + 0.05, (a, t) => -0.13 * t * t - 0.12 * t * Math.sin(a) ** 2); if (p.hat !== 'cap') g.rotateY(Math.PI); add(g, M.hatDark, 'hat'); const b = new THREE.SphereGeometry(0.08, 14, 10); b.translate(0, B + off + 0.12, 0); add(b, M.hatDark, 'hat'); }
      if (p.hat === 'beanie') { add(dome(covers + 0.05, 0.07, 0.16), M.hat, 'hat'); add(band(covers - 0.06, covers + 0.24, 0.13 + off), M.hatDark, 'hat'); const g = new THREE.IcosahedronGeometry(0.2, 2); g.translate(0, B + off + 0.36, 0); add(g, M.accent, 'hat'); }
      if (p.hat === 'bucket') { add(dome(covers, 0.08, 0.02), M.hat, 'hat'); add(brim(1.42 + off, L + 0.03, (a, t) => -0.2 * t), M.hat, 'hat'); }
      if (p.hat === 'top_hat') { const t = 0.04 + off; tube([[L, 0.98, t], [L + 1.2, 1.0, t], [L + 1.24, 0.97, t], [L + 1.24, 0, 0]], M.hat); add(loft([[L + 0.05, t + 0.02], [L + 0.27, t + 0.02]].map(([y, o]) => (a, v) => { head.at(a, 0, o, v); v.x *= 0.985; v.z *= 0.985; v.y = y; }), 56), M.accent, 'hat'); add(brim(1.42, L + 0.02, (a, t2) => 0.12 * t2 * t2 * Math.sin(a) ** 2), M.hat, 'hat'); }
      if (p.hat === 'cowboy') { add(dome(covers, 0.05, 0.42, (v, h) => { v.y -= 0.24 * Math.exp(-((v.x / 0.3) ** 2)) * smooth(0.75, 1, h); v.x *= 1 - 0.14 * smooth(0.5, 1, h); }), M.hat, 'hat'); add(band(covers + 0.02, covers + 0.17, 0.07 + off), M.hatDark, 'hat'); add(brim(1.62, L, (a, t) => 0.3 * t * t * Math.sin(a) ** 2 - 0.08 * t * Math.cos(a) ** 2), M.hat, 'hat'); }
      if (p.hat === 'beret') { const g = blob(A * 1.24, 0.34, C * 1.22, 2.6); g.rotateZ(-0.16); g.translate(0.12, B * 0.92 + off, 0); add(g, M.hat, 'hat'); add(band(0.62, 0.8, 0.05 + off), M.hatDark, 'hat'); const s = new THREE.CapsuleGeometry(0.03, 0.12, 4, 8); s.translate(0.18, B * 0.92 + off + 0.36, 0); add(s, M.hatDark, 'hat'); }
      if (p.hat === 'crown') { const y0 = B * 0.72 + top * 0.8, k = 0.86, o = Math.min(0.2, hv * 0.7), spike = (a) => 0.24 + 0.34 * Math.abs((((a / (2 * Math.PI)) * 7 + 10.5) % 1) - 0.5) * 2, ring = (kk, y) => (a, v) => { head.at(a, 0, o, v); v.x *= kk; v.z *= kk; v.y = y0 + y(a); }; add(loft([ring(k, () => 0), ring(k * 1.04, () => 0.12), ring(k * 1.08, spike), ring(k * 1.03, spike), ring(k * 0.95, () => 0)], 84, true), M.metal, 'hat'); for (let i = 0; i < 7; i++) { const a = ((i + 0.5) / 7) * 2 * Math.PI, v = head.at(a, 0, o), b = new THREE.OctahedronGeometry(0.075); b.translate(v.x * k * 1.05, y0 + 0.14, v.z * k * 1.05); add(b, M.hat, 'hat'); } }
      if (p.hat === 'party') { const g = new THREE.ConeGeometry(0.48, 1.15, 32); g.rotateZ(-0.14); g.translate(0.12, B + 0.46 + top, 0); add(g, M.hat, 'hat'); const b = new THREE.IcosahedronGeometry(0.15, 1); b.translate(0.2, B + 1.04 + top, 0); add(b, M.accent, 'hat'); }
      if (p.hat === 'headband') add(band(0.5, 0.7, 0.045 + (hs ? hs.t * lerp(0.6, 1.5, p.hair_volume) : 0) + (hs?.curls || 0) * 0.35), M.hat, 'hat');
      if (p.hat === 'hard_hat') { add(dome(covers, 0.09, 0.12, (v) => { v.y += 0.07 * smooth(0.2, 0.1, Math.abs(v.x)); }), M.hat, 'hat'); add(brim((a) => 1.16 + off + 0.26 * Math.max(0, Math.cos(a)) ** 2, L + 0.04, (a, t) => -0.06 * t), M.hat, 'hat'); }
      if (p.hat === 'cat_ears') for (const d of [1, -1]) for (const [k, m] of [[1, M.hat], [0.6, M.accent]]) { const g = new THREE.ConeGeometry(0.33 * k, 0.6 * k, 4); g.rotateY(Math.PI / 4); g.scale(1, 1, 0.45); g.rotateZ(-d * 0.3); g.translate(d * A * 0.58, B * 0.93 + 0.18 + top, k < 1 ? 0.075 : 0); add(g, m, 'hat'); }
      if (p.hat === 'bow') { const x = A * 0.55, y = B * 0.86 + top, z = C * 0.55; for (const d of [1, -1]) { const g = new THREE.ConeGeometry(0.25, 0.42, 20); g.scale(1, 1, 0.5); g.rotateZ(d * (Math.PI / 2)); g.translate(d * 0.2, 0, 0); g.rotateZ(-0.45); g.translate(x, y, z); add(g, M.hat, 'hat'); } const b = new THREE.SphereGeometry(0.1, 14, 10); b.translate(x, y, z); add(b, M.hatDark, 'hat'); }
      if (p.headphones === 'over_ear' || p.headphones === 'gaming') { const w = A + 0.12 + Math.min(0.12, hv * 0.4), top = B + 0.16 + (covers !== undefined ? 0.25 : Math.min(0.5, hv + 0.06)), band = new THREE.TorusGeometry(1, 0.065, 10, 40, Math.PI); band.scale(w + 0.04, top, 1.3); add(band, M.black, 'headphones'); for (const d of [1, -1]) { const g = new THREE.CylinderGeometry(0.33, 0.33, 0.22, 28); g.rotateZ(Math.PI / 2); g.translate(d * (w + 0.05), -0.03, 0); add(g, M.black, 'headphones'); const c = new THREE.CylinderGeometry(0.2, 0.24, 0.05, 28); c.rotateZ(Math.PI / 2); c.scale(d, 1, 1); c.translate(d * (w + 0.18), -0.03, 0); add(c, p.headphones === 'gaming' ? M.glow : M.metal, 'headphones'); } if (p.headphones === 'gaming') { const m = lay.mouth, g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(w + 0.05, -0.25, 0.1), new THREE.Vector3(w * 0.95, m.y, C * 0.75), new THREE.Vector3(m.w + 0.18, m.y - 0.06, C + 0.2)]), 20, 0.03, 8); add(g, M.black, 'headphones'); const b = new THREE.SphereGeometry(0.075, 14, 10); b.translate(m.w + 0.16, m.y - 0.06, C + 0.2); add(b, M.black, 'headphones'); } }
      if (p.headphones === 'earbuds') for (const d of [1, -1]) { const b = new THREE.SphereGeometry(0.08, 14, 10); b.translate(d * (A + 0.1), -0.05, 0.12); add(b, M.pearl, 'headphones'); const s = new THREE.CapsuleGeometry(0.035, 0.18, 4, 8); s.translate(d * (A + 0.11), -0.17, 0.13); add(s, M.pearl, 'headphones'); }
      if (p.earrings !== 'none') { const e = lerp(0.6, 1.5, p.ear_size), x = A + 0.07 * e, y = -0.03 - 0.2 * e; for (const d of [1, -1]) { let g; if (p.earrings === 'studs' || p.earrings === 'pearls') { const r = p.earrings === 'studs' ? 0.045 : 0.07; g = new THREE.SphereGeometry(r, 14, 10); g.translate(d * x, y, 0.06); } else { const r = p.earrings === 'small_hoops' ? 0.1 : 0.2; g = new THREE.TorusGeometry(r, 0.022, 8, 28); g.rotateY(Math.PI / 2 - d * 0.5); g.translate(d * x, y - r, 0.05); } add(g, p.earrings === 'pearls' ? M.pearl : M.metal, 'earrings'); } }
      this.parts.extras.position.y = 0;
    }
    buildBody(p, head) {
      this.clear('body'); const M = this.mat, G = this.parts.body, add = (g, m, tag = 'outfit') => this.add('body', tag, g, m, tag), W = lerp(0.82, 1.18, p.build), o = p.outfit, dy = -(head.B - 1); G.position.y = dy;
      drawBody(this.bodyCtx, p, this.skin, W); this.bodyMap.needsUpdate = true; M.front.map = this.bodyMap;
      const torso = blob(W, BODY.h, BODY.d + p.build * 0.12, 4.2, (h) => 1 - Math.max(0, h) ** 3 * 0.24 - (o === 'dress' ? 0.12 * Math.exp(-((h + 0.45) ** 2) * 14) : 0), 36, 24); splitFront(torso, BODY.span, BODY.span); torso.translate(0, BODY.y, 0); add(torso, [M.front, o === 'bare_shoulders' ? M.front : M.cloth]);
      if (o === 'dress') { const g = new THREE.CylinderGeometry(W * 0.95, W * 1.5, 1.1, 40); g.scale(1, 1, 0.75); g.translate(0, BODY.y - 1.25, 0); add(g, M.cloth); }
      const sleeve = SLEEVE[o] || 'long', cap = (r, h, m, d, y, z = 0) => { const g = new THREE.CapsuleGeometry(r, h, 6, 18); g.translate(0, y, z); g.rotateZ(d * 0.16); g.translate(d * (W + 0.13), BODY.y + 0.72, 0); return add(g, m); }, sm = o === 'suit' || o === 'jacket' || o === 'overalls' ? M.cloth : M.cloth;
      for (const d of [1, -1]) { if (sleeve === 'long') cap(0.27, 1.25, sm, d, -0.6); else { cap(0.225, 1.25, M.skin, d, -0.62); if (sleeve === 'short') cap(0.285, 0.3, sm, d, -0.13); } const hand = blob(0.24, 0.26, 0.2, 2.8, undefined, 18, 12); hand.translate(0, -1.62, 0.02); hand.rotateZ(d * 0.16); hand.translate(d * (W + 0.13), BODY.y + 0.72, 0); add(hand, M.skin); if (sleeve === 'long') { const cuff = new THREE.CylinderGeometry(0.285, 0.285, 0.14, 24); cuff.translate(0, -1.36, 0); cuff.rotateZ(d * 0.16); cuff.translate(d * (W + 0.13), BODY.y + 0.72, 0); add(cuff, o === 'suit' ? M.accent : M.cloth); } }
      const ring = (r, t, y, m, sz = 1, tilt = 0.12, tag) => { const g = new THREE.TorusGeometry(r, t, 12, 36); g.rotateX(Math.PI / 2 + tilt); g.scale(1, 1, sz); g.translate(0, y, 0); return add(g, m, tag); }, neckY = BODY.y + BODY.h;
      if (o === 'turtleneck') { const g = new THREE.CylinderGeometry(0.42, 0.45, 0.42, 28); g.translate(0, neckY + 0.06, -0.03); add(g, M.cloth); ring(0.41, 0.05, neckY + 0.27, M.cloth, 1, 0); }
      if (o === 'hoodie') { ring(0.52, 0.17, neckY - 0.02, M.cloth, 1, 0.22); const g = blob(0.62, 0.42, 0.3, 2.6); g.translate(0, neckY - 0.18, -0.62); add(g, M.cloth); }
      if (o === 'collared' || o === 'suit') for (const d of [1, -1]) { const sh = new THREE.Shape(); sh.moveTo(0.03, 0.02); sh.lineTo(0.44, 0.24); sh.lineTo(0.52, 0); sh.lineTo(0.27, -0.27); const g = new THREE.ExtrudeGeometry(sh, { depth: 0.045, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2 }); g.rotateX(-0.42); g.scale(d, 1, 1); if (d < 0) { const ix = g.index; if (ix) { const a = ix.array; for (let i = 0; i < a.length; i += 3) [a[i], a[i + 1]] = [a[i + 1], a[i]]; } else { const q = g.attributes.position.array; for (let i = 0; i < q.length; i += 9) for (let k = 0; k < 3; k++) [q[i + k], q[i + 3 + k]] = [q[i + 3 + k], q[i + k]]; } g.computeVertexNormals(); } g.translate(0, neckY - 0.06, 0.4); add(g, o === 'suit' ? M.accent : M.cloth); }
      const z = BODY.d + p.build * 0.12;
      if (p.necklace === 'chain' || p.necklace === 'pendant') { const t = new THREE.CatmullRomCurve3([-1, -0.6, 0, 0.6, 1].map((k) => new THREE.Vector3(k * 0.42, neckY - 0.03 - (1 - k * k) * 0.5, z * 0.72 + (1 - k * k) * z * 0.34)), false); add(new THREE.TubeGeometry(t, 40, p.necklace === 'chain' ? 0.04 : 0.02, 8), M.metal, 'necklace'); if (p.necklace === 'pendant') { const g = new THREE.OctahedronGeometry(0.12); g.scale(1, 1.25, 0.5); g.translate(0, neckY - 0.62, z * 1.08); add(g, M.accent, 'necklace'); } }
      if (p.necklace === 'pearls') for (let i = 0; i <= 16; i++) { const k = i / 8 - 1, g = new THREE.SphereGeometry(0.055, 10, 8); g.translate(k * 0.44, neckY + 0.02 - (1 - k * k) * 0.24, z * 0.62 + (1 - k * k) * z * 0.38); add(g, M.pearl, 'necklace'); }
      if (p.necklace === 'scarf') { ring(0.5, 0.18, neckY + 0.05, M.accent, 1, 0.1, 'necklace'); const g = blob(0.18, 0.55, 0.08, 4); g.rotateZ(0.08); g.translate(0.28, neckY - 0.5, z * 1.08); add(g, M.accent, 'necklace'); }
      if (p.necklace === 'bow_tie') { for (const d of [1, -1]) { const g = new THREE.ConeGeometry(0.17, 0.3, 4); g.scale(1, 1, 0.5); g.rotateZ(d * (Math.PI / 2)); g.translate(d * 0.15, neckY - 0.08, z * 0.98); add(g, M.accent, 'necklace'); } const b = new THREE.SphereGeometry(0.07, 12, 8); b.translate(0, neckY - 0.08, z * 1.02); add(b, M.accent, 'necklace'); }
    }
    draw() { drawFace(this.faceCtx, this.p, this.lay, this.units, this.gaze, this.skin, this.time); this.faceMap.needsUpdate = true; }
    /** Shows an expression: amounts by unit name, and where the eyes look. */
    face(units, gaze, time = 0) { for (const k of UNITS) this.units[k] = units[k] || 0; this.gaze = gaze; this.time = time; this.draw(); }
    /** Which part of the face a point on the head belongs to. */
    partAt(point) { const { eye, mouth } = this.lay; if (point.z > 0.2) { if (Math.abs(Math.abs(point.x) - eye.x) < eye.r * 1.5 && point.y > eye.y - eye.r * 1.4 && point.y < eye.y + eye.r * 1.2 + 0.28) return 'eyes'; if (Math.abs(point.x) < mouth.w * 1.5 && Math.abs(point.y - mouth.y) < 0.2) return 'mouth'; } return 'face'; }
    triangles() { let n = 0; this.root.traverse((o) => { if (o.geometry) n += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; }); return Math.round(n); }
    dispose() { for (const k of Object.keys(this.parts)) this.clear(k); for (const m of Object.values(this.mat)) m.dispose(); this.faceMap.dispose(); this.bodyMap.dispose(); }
  }
  globalThis.Character = Character;
})();
