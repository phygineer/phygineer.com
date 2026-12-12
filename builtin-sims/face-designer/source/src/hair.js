// Strand hair: scalp hair styles, brows, beards and lashes as tapered ribbons, shaded with a
// Kajiya-Kay model. Everything is seeded so the same parameters always give the same hair.
import * as THREE from 'three';
import { mulberry32 } from './params.js';

const v3 = () => new THREE.Vector3();

/* ---------------- material ---------------- */

export function hairMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uLightDir: { value: [v3(), v3(), v3()] },
      uLightCol: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] },
      uSky: { value: new THREE.Color(0.3, 0.32, 0.36) },
      uGround: { value: new THREE.Color(0.12, 0.1, 0.09) },
      uSpec: { value: 0.35 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aTangent;
      attribute vec3 aColor;
      attribute vec2 aStrand; // x: 0 root .. 1 tip, y: per-strand random
      varying vec3 vT; varying vec3 vN; varying vec3 vColor; varying vec2 vStrand; varying vec3 vView;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vT = normalize(normalMatrix * aTangent);
        vN = normalize(normalMatrix * normal);
        vColor = aColor; vStrand = aStrand; vView = -mv.xyz;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uLightDir[3]; uniform vec3 uLightCol[3]; uniform vec3 uSky; uniform vec3 uGround; uniform float uSpec;
      varying vec3 vT; varying vec3 vN; varying vec3 vColor; varying vec2 vStrand; varying vec3 vView;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        vec3 T = normalize(vT);
        vec3 V = normalize(vView);
        vec3 N = normalize(vN);
        float occl = mix(0.35, 1.0, smoothstep(0.0, 0.45, vStrand.x)) * mix(0.85, 1.05, vStrand.y);
        vec3 base = vColor;
        vec3 col = base * mix(uGround, uSky, 0.5 + 0.5 * N.y) * 1.4 * occl;
        for (int i = 0; i < 3; i++) {
          vec3 L = normalize(uLightDir[i]);
          float TL = dot(T, L);
          float diff = sqrt(max(0.0, 1.0 - TL * TL));
          float wrap = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
          vec3 H = normalize(L + V);
          vec3 T1 = normalize(T + N * (0.08 + 0.05 * vStrand.y));
          vec3 T2 = normalize(T - N * 0.12);
          float s1 = pow(sqrt(max(0.0, 1.0 - pow(dot(T1, H), 2.0))), 120.0);
          float s2 = pow(sqrt(max(0.0, 1.0 - pow(dot(T2, H), 2.0))), 28.0);
          vec3 spec = (vec3(s1) * 0.55 + base * s2 * 1.4) * uSpec * wrap;
          col += uLightCol[i] * (base * diff * mix(0.25, 1.0, wrap) * 0.9 + spec) * occl;
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/* ---------------- ribbon geometry ---------------- */

/** strands: array of { pts: Vector3[], width, color: [r,g,b] (linear), rand } */
export function buildRibbons(strands, geometry, flatNormalFn) {
  let nPts = 0;
  for (const s of strands) nPts += s.pts.length;
  const pos = new Float32Array(nPts * 2 * 3);
  const nor = new Float32Array(nPts * 2 * 3);
  const tan = new Float32Array(nPts * 2 * 3);
  const col = new Float32Array(nPts * 2 * 3);
  const str = new Float32Array(nPts * 2 * 2);
  const idx = new Uint32Array((nPts - strands.length) * 6);
  let p = 0;
  let t = 0;
  const T = v3();
  const N = v3();
  const B = v3();
  for (const s of strands) {
    const n = s.pts.length;
    const start = p;
    for (let k = 0; k < n; k += 1) {
      const a = s.pts[Math.max(0, k - 1)];
      const b = s.pts[Math.min(n - 1, k + 1)];
      T.subVectors(b, a).normalize();
      flatNormalFn(s.pts[k], s, N);
      B.crossVectors(T, N).normalize();
      N.crossVectors(B, T).normalize();
      const u = k / (n - 1);
      const w = s.width * (1 - u * u * 0.92) * 0.5;
      for (let side = -1; side <= 1; side += 2) {
        const o = p * 3;
        pos[o] = s.pts[k].x + B.x * w * side;
        pos[o + 1] = s.pts[k].y + B.y * w * side;
        pos[o + 2] = s.pts[k].z + B.z * w * side;
        nor[o] = N.x;
        nor[o + 1] = N.y;
        nor[o + 2] = N.z;
        tan[o] = T.x;
        tan[o + 1] = T.y;
        tan[o + 2] = T.z;
        col[o] = s.color[0];
        col[o + 1] = s.color[1];
        col[o + 2] = s.color[2];
        str[p * 2] = u;
        str[p * 2 + 1] = s.rand;
        p += 1;
      }
    }
    for (let k = 0; k < n - 1; k += 1) {
      const a = start + k * 2;
      idx[t++] = a;
      idx[t++] = a + 1;
      idx[t++] = a + 2;
      idx[t++] = a + 1;
      idx[t++] = a + 3;
      idx[t++] = a + 2;
    }
  }
  const g = geometry || new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('aTangent', new THREE.BufferAttribute(tan, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aStrand', new THREE.BufferAttribute(str, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

/* ---------------- colour helpers ---------------- */

const lin = (hex) => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
function strandColor(rng, baseHex, gray, highlights, tipLighten = 0) {
  let c = lin(baseHex);
  const v = 0.82 + rng() * 0.36;
  c = c.map((x) => x * v);
  if (rng() < gray) c = lin(rng() < 0.5 ? '#d9d6cf' : '#a9a7a3').map((x) => x * (0.85 + rng() * 0.2));
  else if (rng() < highlights * 0.6) c = c.map((x) => Math.min(1, x * 1.9 + 0.08));
  if (tipLighten) c = c.map((x) => Math.min(1, x * (1 + tipLighten)));
  return c;
}

/* ---------------- head frame & collision ---------------- */

/** Head ellipsoid + landmarks from the morphed skin. */
export function headFrame(pos, skinVerts, eyeL, eyeR) {
  const eyeMid = v3().addVectors(eyeL, eyeR).multiplyScalar(0.5);
  let minX = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const i of skinVerts) {
    const y = pos[3 * i + 1];
    if (y < eyeMid.y - 0.25) continue;
    const x = pos[3 * i];
    const z = pos[3 * i + 2];
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const center = new THREE.Vector3((minX + maxX) / 2, eyeMid.y - 0.05, (minZ + maxZ) / 2 - 0.05);
  const radii = new THREE.Vector3((maxX - minX) / 2 + 0.02, maxY - center.y + 0.01, (maxZ - minZ) / 2 + 0.02);
  return { center, radii, eyeMid, top: maxY, crown: new THREE.Vector3(center.x, maxY - 0.08, center.z - radii.z * 0.35) };
}

/** Push p outside the head ellipsoid (scaled by `pad`), and above the shoulders. */
function collide(p, F, pad) {
  const d = v3().subVectors(p, F.center);
  const ex = d.x / (F.radii.x * pad);
  const ey = d.y / (F.radii.y * pad);
  const ez = d.z / (F.radii.z * pad);
  const k = Math.sqrt(ex * ex + ey * ey + ez * ez);
  if (k < 1 && p.y > F.center.y - F.radii.y * 0.9) {
    p.copy(F.center).addScaledVector(d, 1 / Math.max(k, 1e-3));
  }
  // neck / shoulders: keep long hair outside a vertical cylinder around the neck and above the shoulder slope
  const neckR = F.radii.x * 0.62;
  const rx = p.x - F.center.x;
  const rz = p.z - (F.center.z - 0.05);
  const rr = Math.hypot(rx, rz);
  if (p.y < F.center.y - F.radii.y * 0.55 && rr < neckR) {
    const s = neckR / Math.max(rr, 1e-3);
    p.x = F.center.x + rx * s;
    p.z = F.center.z - 0.05 + rz * s;
  }
  const shoulderY = F.center.y - 2.0 + Math.min(1, (Math.abs(rx) / 1.6)) * -0.45;
  if (p.y < shoulderY + 0.06 && Math.abs(rx) < 1.7) {
    p.y = shoulderY + 0.06;
  }
}

/* ---------------- styles ---------------- */

// length in mesh units (1 unit = 10 cm): top, side, back; lift: initial outward; grav: gravity; fringe: forward bangs
const STYLES = {
  crew: { top: 0.22, side: 0.07, back: 0.07, lift: 0.45, grav: 0.1, comb: 'up_forward', count: 16000, seg: 4, width: 0.016 },
  short: { top: 0.45, side: 0.16, back: 0.14, lift: 0.25, grav: 0.35, comb: 'part', count: 16000, seg: 6, width: 0.016 },
  side_part: { top: 0.6, side: 0.18, back: 0.16, lift: 0.22, grav: 0.35, comb: 'part', count: 16000, seg: 7, width: 0.016 },
  slick_back: { top: 0.75, side: 0.25, back: 0.25, lift: 0.18, grav: 0.2, comb: 'back', count: 16000, seg: 8, width: 0.015 },
  quiff: { top: 0.75, side: 0.12, back: 0.12, lift: 0.85, grav: 0.15, comb: 'quiff', count: 16000, seg: 8, width: 0.016 },
  textured_crop: { top: 0.38, side: 0.1, back: 0.1, lift: 0.3, grav: 0.4, comb: 'fringe', count: 16000, seg: 6, width: 0.017, messy: 0.5 },
  medium: { top: 1.1, side: 0.9, back: 0.9, lift: 0.3, grav: 0.7, comb: 'part', count: 17000, seg: 11, width: 0.015 },
  shoulder: { top: 1.9, side: 1.7, back: 1.9, lift: 0.25, grav: 0.85, comb: 'part', count: 18000, seg: 14, width: 0.015 },
  bob: { top: 1.3, side: 1.2, back: 1.0, lift: 0.25, grav: 0.85, comb: 'fringe_part', count: 18000, seg: 12, width: 0.016, cutY: -0.95 },
  long: { top: 3.0, side: 2.8, back: 3.1, lift: 0.22, grav: 0.9, comb: 'part', count: 19000, seg: 18, width: 0.015 },
  long_wavy: { top: 3.0, side: 2.8, back: 3.1, lift: 0.3, grav: 0.85, comb: 'part', count: 19000, seg: 20, width: 0.015, wave: 1 },
  curly: { top: 1.0, side: 0.9, back: 1.0, lift: 0.6, grav: 0.4, comb: 'radial', count: 17000, seg: 14, width: 0.016, curlMin: 0.65 },
  afro: { top: 1.0, side: 0.95, back: 0.95, lift: 1.0, grav: 0.05, comb: 'radial', count: 22000, seg: 10, width: 0.02, curlMin: 0.85, puff: 1 },
  ponytail: { top: 1.0, side: 1.0, back: 1.0, lift: 0.12, grav: 0.1, comb: 'gather', count: 16000, seg: 16, width: 0.015, gather: 'tail' },
  bun: { top: 1.0, side: 1.0, back: 1.0, lift: 0.12, grav: 0.1, comb: 'gather', count: 16000, seg: 16, width: 0.015, gather: 'bun' },
  mohawk: { top: 0.9, side: 0.0, back: 0.5, lift: 1.0, grav: 0.05, comb: 'up', count: 7000, seg: 8, width: 0.018, strip: 0.2 },
  undercut: { top: 0.85, side: 0.0, back: 0.0, lift: 0.35, grav: 0.25, comb: 'part', count: 12000, seg: 9, width: 0.016, strip: 0.55 },
};
export const SHADER_ONLY_STYLES = ['bald', 'buzz'];

/**
 * Generate scalp strands.
 * roots: [{p, n, cov, side (-1/1 by x), up (0..1 height on head), front (-1 back .. 1 front)}]
 */
export function scalpStrands(styleName, prm, roots, F) {
  const S = STYLES[styleName];
  if (!S) return [];
  const rng = mulberry32(9000 + HAIR_SEEDS[styleName]);
  const lenScale = 0.55 + prm.hair_length * 1.1;
  const curl = Math.max(prm.hair_curl, S.curlMin || 0);
  const volume = 0.6 + prm.hair_volume * 0.8;
  const partX = prm.hair_part === 'left' ? 0.32 : prm.hair_part === 'right' ? -0.32 : 0;
  const count = Math.round(S.count * (0.85 + prm.hair_volume * 0.3));
  const out = [];
  const tmp = v3();
  const dir = v3();
  const down = new THREE.Vector3(0, -1, 0);
  const crownToRoot = v3();
  if (!roots.length) return out;
  // cumulative weights for sampling
  const cdf = new Float32Array(roots.length);
  let acc = 0;
  roots.forEach((r, i) => {
    acc += r.area * r.cov * (S.strip ? Math.max(0, 1 - Math.abs(r.p.x - F.center.x) / (F.radii.x * S.strip)) ** 0.5 : 1);
    cdf[i] = acc;
  });
  const sample = () => {
    const x = rng() * acc;
    let lo = 0;
    let hi = cdf.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    return roots[lo];
  };
  const tailBase = new THREE.Vector3(F.center.x, F.center.y + F.radii.y * 0.15, F.center.z - F.radii.z * 1.02);
  const bunC = new THREE.Vector3(F.center.x, F.center.y + F.radii.y * 0.78, F.center.z - F.radii.z * 0.85);
  for (let s = 0; s < count; s += 1) {
    const r = sample();
    const p0 = r.p.clone().addScaledVector(r.n, 0.004);
    // jitter root within its triangle neighbourhood
    p0.x += (rng() - 0.5) * r.size;
    p0.y += (rng() - 0.5) * r.size;
    p0.z += (rng() - 0.5) * r.size;
    const front = r.front;
    const sideness = Math.abs(r.p.x - F.center.x) / F.radii.x;
    const height = r.up;
    let L = (S.top * height + (front < -0.3 ? S.back : S.side) * (1 - height)) * lenScale * (0.85 + rng() * 0.3);
    if (S.strip && Math.abs(r.p.x - F.center.x) > F.radii.x * S.strip) L = 0.03;
    if (S.gather) L = Math.max(L, p0.distanceTo(S.gather === 'bun' ? bunC : tailBase) * 1.25 + (S.gather === 'tail' ? 0.9 * lenScale : 0.35));
    if (L < 0.02) continue;
    // flow direction in tangent plane
    crownToRoot.subVectors(r.p, F.crown);
    switch (S.comb) {
      case 'back':
        dir.set(0, 0.15, -1);
        break;
      case 'up':
        dir.set(0, 1, 0);
        break;
      case 'up_forward':
        dir.set(0, 0.6, 0.5).add(crownToRoot.clone().multiplyScalar(0.6));
        break;
      case 'quiff':
        dir.set(0, 1, front > 0.3 ? 0.15 : -0.6);
        break;
      case 'radial':
        dir.copy(r.n);
        break;
      case 'gather':
        dir.subVectors(S.gather === 'bun' ? bunC : tailBase, r.p);
        break;
      case 'fringe':
        dir.copy(crownToRoot).setY(crownToRoot.y * 0.3);
        if (front > 0.2) dir.add(new THREE.Vector3(0, -0.4, 1));
        break;
      case 'fringe_part':
      case 'part':
      default: {
        const sgn = Math.sign(r.p.x - F.center.x - partX * F.radii.x * 0.5) || 1;
        dir.set(sgn * 0.9, -0.15, -0.25).add(crownToRoot.clone().multiplyScalar(0.5));
        if (S.comb === 'fringe_part' && front > 0.55 && height > 0.55) dir.set(sgn * 0.3, -1, 0.6);
      }
    }
    // project to tangent plane, then add lift
    dir.addScaledVector(r.n, -dir.dot(r.n)).normalize();
    if (!Number.isFinite(dir.x)) dir.copy(r.n);
    const lift = Math.min(1, S.lift * volume);
    const d = v3().copy(dir).multiplyScalar(1 - lift).addScaledVector(r.n, lift).normalize();
    if (S.messy) d.add(new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).multiplyScalar(S.messy)).normalize();
    const segs = S.seg;
    const step = L / segs;
    const pts = [p0.clone()];
    const p = p0.clone();
    const pad = 1.015 + (S.puff ? 0.04 : 0.02) * volume;
    let gathered = false;
    for (let k = 1; k <= segs; k += 1) {
      const u = k / segs;
      if (S.gather && !gathered) {
        const target = S.gather === 'bun' ? bunC : tailBase;
        tmp.subVectors(target, p);
        if (tmp.length() < step * 1.5) gathered = true;
        d.lerp(tmp.normalize(), 0.55).normalize();
      } else if (S.gather === 'tail') {
        d.lerp(down, 0.4).normalize();
        d.z -= 0.05;
      } else if (S.gather === 'bun') {
        tmp.subVectors(p, bunC);
        const ang = 0.9;
        d.copy(new THREE.Vector3(-tmp.y, tmp.x, tmp.z * 0.2)).normalize().lerp(tmp.clone().normalize().negate(), 0.25);
        if (tmp.length() > 0.35) d.addScaledVector(tmp.normalize(), -0.6);
        d.normalize().multiplyScalar(ang);
      } else {
        d.lerp(down, S.grav * u * 0.6).normalize();
      }
      // wrap around the skull: near the head, strip the outward part of the direction
      if (!S.gather && S.comb !== 'radial' && S.comb !== 'up') {
        const rel = v3().subVectors(p, F.center);
        const en = new THREE.Vector3(rel.x / (F.radii.x * F.radii.x), rel.y / (F.radii.y * F.radii.y), rel.z / (F.radii.z * F.radii.z)).normalize();
        const kk = Math.hypot(rel.x / F.radii.x, rel.y / F.radii.y, rel.z / F.radii.z);
        const out = d.dot(en);
        if (kk < pad + 0.12 && out > 0 && p.y > F.center.y - F.radii.y * 0.2) d.addScaledVector(en, -out * (1 - lift * (k === 1 ? 1 : 0.35))).normalize();
      }
      p.addScaledVector(d, S.gather === 'tail' && gathered ? step * 1.6 : S.gather === 'bun' && gathered ? step * 0.5 : step);
      if (!(S.gather === 'bun' && gathered)) collide(p, F, pad + (S.gather ? 0 : u * 0.02 * volume));
      if (S.cutY != null && p.y < F.center.y + F.radii.y * S.cutY) break;
      // never hang in front of the eyes and face
      if (p.z > F.center.z + F.radii.z * 0.3 && p.y < F.eyeMid.y + 0.2 && Math.abs(p.x - F.center.x) < F.radii.x * 0.78) break;
      if (S.gather && !gathered && u > 0.85) break;
      pts.push(p.clone());
    }
    if (pts.length < 2) continue;
    // curls / waves as a helix around the flow
    if (curl > 0.05 || S.wave) {
      const freq = S.wave && curl < 0.3 ? 3 + rng() : 6 + curl * 22;
      const amp = (S.wave && curl < 0.3 ? 0.06 : 0.015 + curl * 0.06) * (S.puff ? 1.4 : 1);
      const ph = rng() * Math.PI * 2;
      const len = pts.length;
      for (let k = 1; k < len; k += 1) {
        const u = k / (len - 1);
        const tdir = v3().subVectors(pts[Math.min(len - 1, k + 1)], pts[k - 1]).normalize();
        const b1 = v3().crossVectors(tdir, Math.abs(tdir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
        const b2 = v3().crossVectors(tdir, b1);
        const a = ph + u * freq * (L / 1.0);
        const env = Math.min(1, u * 3);
        pts[k].addScaledVector(b1, Math.cos(a) * amp * env).addScaledVector(b2, Math.sin(a) * amp * env);
      }
    }
    out.push({
      pts,
      width: S.width * (0.75 + rng() * 0.5),
      color: strandColor(rng, prm.hairHex, prm.hair_gray, prm.hair_highlights),
      rand: rng(),
      n: r.n,
    });
  }
  return out;
}
const HAIR_SEEDS = Object.fromEntries(Object.keys(STYLES).map((k, i) => [k, i * 101]));

/* ---------------- brows ---------------- */

export function browStrands(prm, roots, F) {
  const rng = mulberry32(4242);
  const out = [];
  const thr = 0.4 - prm.brow_thickness * 0.3;
  const cand = roots.filter((r) => r.brow > thr);
  if (!cand.length) return out;
  // area-weighted sampling, so hairs spread evenly instead of clumping per triangle
  const cum = [];
  let tot = 0;
  for (const r of cand) {
    const w = Math.min(1, r.brow);
    tot += r.area * w * w * w;
    cum.push(tot);
  }
  const pick = () => {
    const x = rng() * tot;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (cum[m] < x) lo = m + 1;
      else hi = m;
    }
    return cand[lo];
  };
  const count = Math.round((800 + prm.brow_density * 1900) * (0.6 + prm.brow_thickness * 0.8));
  const tmp = new THREE.Vector3();
  for (let s = 0; s < count; s += 1) {
    const r = pick();
    // random point inside the triangle
    let u = rng(), v = rng();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const [a, b, c] = r.tri;
    const p0 = a.clone().multiplyScalar(1 - u - v).addScaledVector(b, u).addScaledVector(c, v).addScaledVector(r.n, 0.0012);
    const side = Math.sign(p0.x - F.center.x) || 1;
    const along = Math.min(1, Math.abs(p0.x - F.center.x) / (F.radii.x * 0.75)); // 0 inner .. 1 tail
    // inner hairs point up and out, the body sweeps outward, the tail slopes down
    const ang = (1.25 - along * 1.55) + (rng() - 0.5) * 0.45;
    const dir = new THREE.Vector3(side * Math.cos(Math.max(-0.6, ang) ), Math.sin(ang), 0);
    dir.addScaledVector(r.n, -dir.dot(r.n)).normalize();
    const L = (0.03 + rng() * 0.03) * (0.75 + prm.brow_thickness * 0.5) * (1 - along * 0.3);
    const pts = [p0];
    const p = p0.clone();
    const bend = (rng() - 0.5) * 0.5;
    for (let k = 1; k <= 4; k += 1) {
      tmp.copy(dir).applyAxisAngle(r.n, bend * k * 0.25);
      p.addScaledVector(tmp, L / 4).addScaledVector(r.n, k === 1 ? 0.0012 : -0.0009);
      pts.push(p.clone());
    }
    out.push({ pts, width: 0.0014 * (0.75 + rng() * 0.5), color: strandColor(rng, prm.browHex, prm.hair_gray * 0.6, 0), rand: rng(), n: r.n, root: r.i, rest: r.p.clone() });
  }
  return out;
}

/* ---------------- beard ---------------- */

const BEARD = {
  stubble: null,
  mustache: { len: 0.1, regions: ['mustache'] },
  goatee: { len: 0.14, regions: ['mustache', 'goatee'] },
  chin_strap: { len: 0.06, regions: ['jaw'] },
  short_beard: { len: 0.07, regions: ['mustache', 'goatee', 'full', 'neck'] },
  full_beard: { len: 0.15, regions: ['mustache', 'goatee', 'full', 'neck'] },
  long_beard: { len: 0.42, regions: ['mustache', 'goatee', 'full', 'neck'] },
  sideburns: { len: 0.08, regions: ['sideburn'] },
};

export function beardStrands(prm, roots, F) {
  const st = BEARD[prm.facial_hair];
  if (!st) return [];
  const rng = mulberry32(777);
  const out = [];
  const cand = roots.filter((r) => st.regions.some((g) => r.beard[g] > 0.5));
  if (!cand.length) return out;
  const count = Math.round(cand.length * (2 + prm.beard_density * 3.5) * (prm.facial_hair === 'mustache' ? 2.5 : 1));
  const down = new THREE.Vector3(0, -1, 0);
  const L0 = st.len * (0.5 + prm.beard_length * 1.2);
  for (let s = 0; s < count; s += 1) {
    const r = cand[Math.floor(rng() * cand.length)];
    if (rng() > 0.35 + prm.beard_density * 0.65) continue;
    const p0 = r.p.clone().addScaledVector(r.n, 0.003);
    p0.x += (rng() - 0.5) * r.size;
    p0.y += (rng() - 0.5) * r.size;
    p0.z += (rng() - 0.5) * r.size;
    const isStache = r.beard.mustache > 0.5;
    const side = Math.sign(r.p.x - F.center.x) || 1;
    const dir = isStache ? new THREE.Vector3(side * 0.6, -1, 0.15) : down.clone().add(new THREE.Vector3(side * 0.12, 0, 0.2));
    dir.addScaledVector(r.n, -dir.dot(r.n)).normalize();
    const L = (isStache ? Math.min(L0, 0.1) : L0) * (0.6 + rng() * 0.6);
    const seg = L > 0.3 ? 8 : L > 0.12 ? 5 : 3;
    const pts = [p0];
    const p = p0.clone();
    const d = dir.clone().addScaledVector(r.n, 0.22 + rng() * 0.12).normalize();
    const kink = 0.45 + prm.hair_curl * 0.6;
    for (let k = 1; k <= seg; k += 1) {
      // hug the face near the root, hang under gravity further out
      const u = k / seg;
      d.lerp(down, 0.1 + u * 0.12);
      if (L < 0.3 || u < 0.4) d.addScaledVector(r.n, -0.08);
      d.add(new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).multiplyScalar(kink)).normalize();
      p.addScaledVector(d, L / seg);
      pts.push(p.clone());
    }
    out.push({ pts, width: 0.0085, color: strandColor(rng, prm.beardHex, Math.min(1, prm.hair_gray * 1.15), 0), rand: rng(), n: r.n, root: r.i, rest: r.p.clone() });
  }
  return out;
}

/* ---------------- lashes ---------------- */

export function lashStrands(prm, lidRoots, eye, upper, color) {
  const rng = mulberry32(upper ? 31 : 37);
  const out = [];
  const n = Math.round((upper ? 75 : 26) * (0.5 + prm.lash_density));
  const L = (upper ? 0.085 : 0.035) * (0.6 + prm.lash_length * 0.9) * (prm.mascara ? 1.15 : 1);
  if (lidRoots.length < 2) return out;
  for (let s = 0; s < n; s += 1) {
    const t = (s + rng() * 0.6) / n;
    const fi = t * (lidRoots.length - 1);
    const i0 = Math.floor(fi);
    const p0 = lidRoots[i0].clone().lerp(lidRoots[Math.min(lidRoots.length - 1, i0 + 1)], fi - i0);
    const out1 = v3().subVectors(p0, eye.c).normalize();
    const d = out1.clone().add(new THREE.Vector3(0, upper ? 0.6 : -0.5, 0.5)).normalize();
    const edge = Math.sin(Math.PI * t);
    const len = L * (0.45 + 0.55 * edge) * (0.85 + rng() * 0.3);
    const pts = [p0.clone()];
    const p = p0.clone();
    for (let k = 1; k <= 4; k += 1) {
      d.y += upper ? 0.25 : -0.12;
      d.normalize();
      p.addScaledVector(d, len / 4);
      pts.push(p.clone());
    }
    out.push({ pts, width: 0.0026 * (prm.mascara ? 1.5 : 1), color, rand: rng(), n: out1 });
  }
  return out;
}
