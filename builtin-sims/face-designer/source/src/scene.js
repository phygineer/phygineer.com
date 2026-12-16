// Scene: skin, eyes, mouth, hair, accessories, clothing, lights and camera for one Face Designer head.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { yearsToAgeValue } from './head.js';
import { PALETTE } from './params.js';
import { hairMaterial, buildRibbons, headFrame, scalpStrands, browStrands, beardStrands, lashStrands, SHADER_ONLY_STYLES } from './hair.js';

const v3 = () => new THREE.Vector3();
const linColor = (hex) => new THREE.Color(hex);

/* ---------------- skin tone ---------------- */

const TONES = ['#f3dccb', '#eac4a8', '#d9a887', '#c48d68', '#a6714d', '#82543a', '#5e3a26', '#3f261a'];
function skinColor(tone, undertone) {
  const f = Math.max(0, Math.min(0.9999, tone)) * (TONES.length - 1);
  const i = Math.floor(f);
  const c = new THREE.Color(TONES[i]).lerp(new THREE.Color(TONES[i + 1]), f - i); // sRGB space lerp
  const warm = new THREE.Color('#e4a25a');
  const cool = new THREE.Color('#d98a98');
  if (undertone > 0) c.lerp(warm, undertone * 0.12);
  else c.lerp(cool, -undertone * 0.12);
  return c;
}

/* ---------------- shaders ---------------- */

const NOISE = /* glsl */ `
  float fdHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float fdNoise(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
    return mix(mix(mix(fdHash(i+vec3(0,0,0)), fdHash(i+vec3(1,0,0)), f.x), mix(fdHash(i+vec3(0,1,0)), fdHash(i+vec3(1,1,0)), f.x), f.y),
               mix(mix(fdHash(i+vec3(0,0,1)), fdHash(i+vec3(1,0,1)), f.x), mix(fdHash(i+vec3(0,1,1)), fdHash(i+vec3(1,1,1)), f.x), f.y), f.z); }
  float fdFbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * fdNoise(p); p *= 2.03; a *= 0.5; } return s; }
`;

function skinMaterial() {
  const uniforms = {
    uSSS: { value: 1 },
    uPore: { value: 0.5 },
    uWrinkle: { value: 0 },
    uFreckle: { value: 0 },
    uFreckleCol: { value: new THREE.Color() },
    uStubble: { value: 0 },
    uHairCol: { value: new THREE.Color() },
    uBrowCol: { value: new THREE.Color() },
    uBrowAmt: { value: 0.5 },
    uScalpBuzz: { value: 0 },
    uLipGloss: { value: 0.3 },
    uShine: { value: 0.35 },
    uClothCol: { value: new THREE.Color() },
    uBgA: { value: new THREE.Vector3(0.3, 0.32, 0.35) },
    uBgB: { value: new THREE.Vector3(0.14, 0.15, 0.17) },
    uRes: { value: new THREE.Vector2(1, 1) },
    uOutfit: { value: 0 },
    uNeckY: { value: 5.66 },
    uMoles: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0)) },
  };
  const m = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.5,
    sheen: 0.18,
    sheenRoughness: 0.7,
    sheenColor: new THREE.Color('#ffc4b4'),
    clearcoat: 0.06,
    clearcoatRoughness: 0.45,
    specularIntensity: 0.55,
  });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aM; attribute vec4 aM2; attribute vec3 aRest; attribute float aEdge; varying vec4 vM; varying vec4 vM2; varying vec3 vObj; varying float vEdge;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vM = aM; vM2 = aM2; vObj = aRest; vEdge = aEdge;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uSSS, uPore, uWrinkle, uFreckle, uStubble, uBrowAmt, uScalpBuzz, uLipGloss, uShine;
        uniform vec3 uFreckleCol, uHairCol, uBrowCol, uClothCol; uniform vec4 uMoles[8];
        uniform int uOutfit; uniform float uNeckY;
        varying vec4 vM; varying vec4 vM2; varying vec3 vObj; varying float vEdge;
        float gCloth = 0.0; float gFade = 1.0; uniform vec3 uBgA, uBgB; uniform vec2 uRes;
        float sst(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
        float clothAt(vec3 P) {
          if (uOutfit < 0) return 0.0;
          float ax = abs(P.x); float y = P.y; float z = P.z;
          float sh = max(0.0, ax - 0.42) * 2.2;
          float back = z < 0.1 ? 1.0 : sst(0.6, 0.1, z);
          float n = uNeckY; float line;
          if (uOutfit == 1) line = n - 0.02 + back * 0.08 - (1.0 - back) * max(0.0, 0.4 - ax) * 1.5 + sh;
          else if (uOutfit == 2) line = n + 0.42 + sh;
          else if (uOutfit == 3) line = n - 0.08 + back * 0.08 - (1.0 - back) * pow(max(0.0, 0.5 - ax), 2.0) * 2.2 + sh * 0.6;
          else if (uOutfit == 4) line = n + 0.12 + back * 0.12 - (1.0 - back) * max(0.0, 0.28 - ax) * 1.1 + sh;
          else if (uOutfit == 5) line = n - 0.75 + min(ax, 1.4) * 0.05;
          else line = n + back * 0.12 - (1.0 - back) * max(0.0, 0.42 - ax) * 0.32 + sh;
          float e = max(0.003, fwidth(y - line));
          return sst(line + e, line - e, y);
        }
        ${NOISE}`)
      // wrapped, colour-shifted diffuse: light bleeds further into red than blue (subsurface look)
      .replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment.replace(
        'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );', `{
          float nl = dot( geometryNormal, directLight.direction );
          vec3 wrapW = uSSS * vec3( 0.42, 0.2, 0.13 ) * ( 1.0 - gCloth );
          vec3 wrapNL = clamp( ( vec3( nl ) + wrapW ) / ( 1.0 + wrapW ), 0.0, 1.0 );
          reflectedLight.directDiffuse += wrapNL * directLight.color * diffuseBRDF * ( 1.0 - F );
        }`))
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 P = vObj;
          gCloth = clothAt(vObj);
          float lips = vM.x, brow = vM.y, scalp = vM.z, cloth = gCloth;
          float beard = vM2.x, frReg = vM2.z;
          // freckles
          float fr = smoothstep(0.74, 0.8, fdNoise(P * 95.0)) * smoothstep(0.55, 0.75, fdNoise(P * 13.0 + 3.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, uFreckleCol, fr * uFreckle * frReg * (1.0 - cloth) * 0.75);
          // moles
          for (int i = 0; i < 8; i++) { vec4 mo = uMoles[i]; if (mo.w > 0.0) {
            float d = length(P - mo.xyz); diffuseColor.rgb = mix(diffuseColor.rgb, uFreckleCol * 0.45, smoothstep(mo.w, mo.w * 0.4, d) * 0.85); } }
          // painted brow base (strands sit on top)
          float bstroke = fdNoise(vec3(P.x * 260.0, P.y * 70.0, P.z * 260.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, uBrowCol * 0.8, smoothstep(0.05, 0.6, brow) * uBrowAmt * (0.7 + 0.3 * bstroke));
          // stubble / beard shadow
          float st = smoothstep(0.55, 0.75, fdNoise(P * 330.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, uHairCol, beard * uStubble * (0.25 + 0.6 * st));
          // scalp under hair (and buzz cuts)
          float sc = scalp * (0.55 + 0.45 * smoothstep(0.3, 0.7, fdNoise(P * 280.0)));
          diffuseColor.rgb = mix(diffuseColor.rgb, uHairCol, clamp(sc * mix(0.85, 0.95, uScalpBuzz), 0.0, 1.0));
          // the bust is sliced at y = 4.75 and |x| = 1.9 (rest pose): melt those edges into the background
          gFade = sst(0.0, 0.3, vEdge) * sst(4.85, 5.5, P.y);
          // cloth: colour, weave, a soft shadow just inside the neckline
          float weave = 0.86 + 0.14 * fdNoise(P * 160.0) * (0.7 + 0.3 * sin(P.x * 900.0) * sin(P.y * 900.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, uClothCol * weave, cloth);
          diffuseColor.rgb *= 1.0 - 0.25 * (1.0 - cloth) * clothAt(vObj - vec3(0.0, 0.025, 0.0));
        }`)
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n { vec2 q = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y); vec2 e = (q - vec2(0.5, 0.35) * uRes) / (vec2(1.2, 0.9) * uRes); gl_FragColor.rgb = mix(mix(uBgA, uBgB, clamp(length(e), 0.0, 1.0)), gl_FragColor.rgb, gFade); }')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        {
          float tzone = vM2.y;
          roughnessFactor = mix(0.62 - uShine * 0.25, 0.42 - uShine * 0.22, tzone);
          roughnessFactor = mix(roughnessFactor, 0.48 - uLipGloss * 0.4, smoothstep(0.25, 0.7, vM.x));
          roughnessFactor = mix(roughnessFactor, 0.85, gCloth);
          roughnessFactor = mix(roughnessFactor, 0.75, vM.z);
        }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 P = vObj;
          float detail = (1.0 - gCloth) * (1.0 - vM.z * 0.8);
          float h = (fdNoise(P * 180.0) * 0.6 + fdNoise(P * 70.0) * 0.4) * uPore * 0.0016 * detail;
          // wrinkles: forehead lines, crow's feet, nasolabial area (vM2.w region)
          float fw = sin(P.y * 160.0 + fdNoise(P * 6.0) * 6.0) * 0.5 + 0.5;
          h += pow(fw, 6.0) * vM2.w * uWrinkle * 0.0038;
          h += fdFbm(P * 22.0) * 0.003 * (1.0 - gCloth) * (0.4 + uWrinkle);
          h += fdNoise(P * 90.0) * 0.004 * gCloth; // fabric
          vec3 dpx = dFdx(-vViewPosition); vec3 dpy = dFdy(-vViewPosition);
          vec3 r1 = cross(dpy, normal); vec3 r2 = cross(normal, dpx);
          float det = dot(dpx, r1);
          vec2 dh = vec2(dFdx(h), dFdy(h));
          vec3 grad = sign(det) * (dh.x * r1 + dh.y * r2);
          normal = normalize(abs(det) * normal - grad);
        }`);
  };
  m.userData.u = uniforms;
  return m;
}

function eyeMaterial() {
  const u = {
    uIris1: { value: new THREE.Color() },
    uIris2: { value: new THREE.Color() },
    uPupil: { value: 0.18 },
    uSeed: { value: 0 },
    uSector: { value: 0 },
    uSectorCol: { value: new THREE.Color() },
    uUp: { value: new THREE.Vector3(0, 1, 0) },
  };
  const m = new THREE.MeshPhysicalMaterial({ roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.03 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLoc; varying vec3 vWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLoc = normalize(position); vWN = normalize(mat3(modelMatrix) * normal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uIris1, uIris2, uSectorCol, uUp; uniform float uPupil, uSeed, uSector; varying vec3 vLoc; varying vec3 vWN;
        ${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float ang = acos(clamp(vLoc.z, -1.0, 1.0));
          float th = atan(vLoc.y, vLoc.x);
          float irisR = 0.5;
          vec3 sclera = vec3(0.86, 0.83, 0.8);
          float vein = smoothstep(0.62, 0.9, fdNoise(vec3(th * 9.0, ang * 14.0, uSeed))) * smoothstep(0.7, 1.4, ang);
          sclera = mix(sclera, vec3(0.75, 0.35, 0.33), vein * 0.35);
          sclera *= mix(1.0, 0.82, smoothstep(0.8, 1.5, ang));
          float r = ang / irisR;
          float fib = fdNoise(vec3(cos(th) * 3.0 + uSeed, sin(th) * 3.0, r * 1.5) * 4.0) * 0.6 + fdNoise(vec3(th * 30.0, r * 3.0, uSeed)) * 0.4;
          vec3 ic = mix(uIris2, uIris1, smoothstep(0.25, 0.85, r));
          if (uSector > 0.0) ic = mix(ic, uSectorCol, smoothstep(0.1, 0.3, sin(th * 1.0 + 1.3)) * uSector);
          ic *= 0.65 + 0.7 * fib;
          ic = mix(ic, ic * 0.35, smoothstep(0.82, 1.0, r)); // limbal ring
          ic = mix(ic * 1.25, ic, smoothstep(0.32, 0.45, r)); // collarette
          vec3 col = mix(ic, sclera, smoothstep(0.97, 1.05, r));
          col = mix(vec3(0.015), col, smoothstep(uPupil, uPupil + 0.04, r));
          // upper-lid shadow in world space
          col *= mix(1.0, 0.45, smoothstep(0.05, 0.75, dot(normalize(vWN), uUp)));
          diffuseColor.rgb = col;
        }`);
  };
  m.userData.u = u;
  return m;
}

/* ---------------- lighting presets ---------------- */

const LIGHTS = {
  studio: { key: [[0.55, 0.45, 0.75], '#fff2e2', 2.6], fill: [[-0.8, 0.1, 0.55], '#dbe6ff', 0.75], rim: [[-0.45, 0.55, -0.75], '#ffffff', 1.8], env: 0.35, sky: '#c8d0dc', ground: '#4a3e36' },
  soft: { key: [[0.4, 0.35, 0.85], '#fff6ec', 1.7], fill: [[-0.7, 0.15, 0.7], '#eef2ff', 1.2], rim: [[0, 0.6, -0.8], '#ffffff', 0.7], env: 0.6, sky: '#dfe4ea', ground: '#6a5f57' },
  dramatic: { key: [[0.95, 0.3, 0.15], '#ffe8d0', 3.4], fill: [[-0.8, 0.0, 0.5], '#8899bb', 0.12], rim: [[-0.6, 0.5, -0.65], '#ffffff', 1.4], env: 0.12, sky: '#56606e', ground: '#221c18' },
  rim: { key: [[0.2, 0.25, 0.95], '#ffffff', 0.9], fill: [[0.9, 0.2, -0.45], '#7fd4ff', 2.6], rim: [[-0.9, 0.25, -0.45], '#ffb070', 2.6], env: 0.2, sky: '#4a5566', ground: '#201a16' },
  golden_hour: { key: [[0.85, 0.18, 0.55], '#ffb36b', 3.0], fill: [[-0.7, 0.4, 0.5], '#7fa2d6', 0.6], rim: [[-0.5, 0.3, -0.8], '#ffcf8a', 1.8], env: 0.3, sky: '#e0b48a', ground: '#4a3020' },
  cool: { key: [[0.5, 0.5, 0.75], '#e6f0ff', 2.3], fill: [[-0.8, 0.1, 0.55], '#9fd0ff', 0.8], rim: [[-0.4, 0.6, -0.7], '#c0e0ff', 1.6], env: 0.4, sky: '#b0c8e0', ground: '#303844' },
  noir: { key: [[0.6, 0.75, 0.3], '#ffffff', 3.2], fill: [[-0.8, 0.0, 0.5], '#ffffff', 0.05], rim: [[-0.6, 0.4, -0.7], '#ffffff', 0.9], env: 0.06, sky: '#3a3a3a', ground: '#111111' },
};

const CAMERAS = {
  portrait: { yaw: 0, pitch: 0.05, dist: 12.5, dy: -0.62 },
  closeup: { yaw: 0, pitch: 0.02, dist: 8.2, dy: -0.32 },
  three_quarter_left: { yaw: -0.62, pitch: 0.05, dist: 12, dy: -0.58 },
  three_quarter_right: { yaw: 0.62, pitch: 0.05, dist: 12, dy: -0.58 },
  profile_left: { yaw: -1.5, pitch: 0.03, dist: 12, dy: -0.55 },
  profile_right: { yaw: 1.5, pitch: 0.03, dist: 12, dy: -0.55 },
  low_angle: { yaw: 0.15, pitch: -0.3, dist: 12, dy: -0.5 },
  high_angle: { yaw: -0.1, pitch: 0.4, dist: 12, dy: -0.62 },
};

/* ---------------- expressions ---------------- */

export const EXPR_UNITS = {
  neutral: {},
  smile: { 'mouth-corner-puller': 0.75, 'eye-left-slit': 0.25, 'eye-right-slit': 0.25, 'mouth-upward-retraction': 0.15 },
  grin: { 'mouth-corner-puller': 1, 'mouth-parling': 0.6, 'mouth-part-later': 0.4, 'eye-left-slit': 0.4, 'eye-right-slit': 0.4, 'mouth-upward-retraction': 0.3 },
  laugh: { 'mouth-corner-puller': 1, 'mouth-open': 0.55, 'mouth-parling': 0.5, 'eye-left-slit': 0.6, 'eye-right-slit': 0.6, 'mouth-upward-retraction': 0.5, 'eyebrows-left-inner-up': 0.2, 'eyebrows-right-inner-up': 0.2 },
  sad: { 'eyebrows-left-inner-up': 0.9, 'eyebrows-right-inner-up': 0.9, 'mouth-depression': 0.65, 'mouth-depression-retraction': 0.3, 'eye-left-slit': 0.15, 'eye-right-slit': 0.15 },
  angry: { 'eyebrows-left-down': 1, 'eyebrows-right-down': 1, 'nose-compression': 0.4, 'mouth-compression': 0.6, 'eye-left-slit': 0.25, 'eye-right-slit': 0.25, 'nose-left-dilatation': 0.4, 'nose-right-dilatation': 0.4 },
  surprised: { 'eyebrows-left-up': 1, 'eyebrows-right-up': 1, 'eye-left-opened-up': 0.8, 'eye-right-opened-up': 0.8, 'mouth-open': 0.5 },
  fear: { 'eyebrows-left-inner-up': 0.8, 'eyebrows-right-inner-up': 0.8, 'eyebrows-left-up': 0.5, 'eyebrows-right-up': 0.5, 'eye-left-opened-up': 0.7, 'eye-right-opened-up': 0.7, 'mouth-retraction': 0.6, 'mouth-open': 0.2, 'neck-platysma': 0.5 },
  disgust: { 'nose-left-elevation': 0.8, 'nose-right-elevation': 0.8, 'nose-compression': 0.4, 'mouth-upward-retraction': 0.6, 'eyebrows-left-down': 0.45, 'eyebrows-right-down': 0.45, 'mouth-depression': 0.3, 'eye-left-slit': 0.3, 'eye-right-slit': 0.3 },
  smirk: { 'mouth-corner-puller': 0.35, 'mouth-compression': 0.2, 'eyebrows-left-up': 0.35, 'eye-right-slit': 0.25 },
  thinking: { 'eyebrows-left-down': 0.35, 'eyebrows-right-up': 0.35, 'mouth-pursing': 0.25, 'mouth-compression': 0.2 },
  wink: { 'eye-left-closure': 1, 'mouth-corner-puller': 0.55, 'eye-right-slit': 0.2 },
  skeptical: { 'eyebrows-right-up': 0.85, 'eyebrows-left-down': 0.5, 'mouth-compression': 0.35, 'eye-left-slit': 0.3 },
  sleepy: { 'eye-left-closure': 0.55, 'eye-right-closure': 0.55, 'eyebrows-left-inner-up': 0.2, 'eyebrows-right-inner-up': 0.2, 'mouth-parling': 0.15 },
  kiss: { 'mouth-pursing': 1, 'mouth-protusion': 0.8, 'eye-left-slit': 0.3, 'eye-right-slit': 0.3 },
  determined: { 'eyebrows-left-down': 0.5, 'eyebrows-right-down': 0.5, 'mouth-compression': 0.5, 'eye-left-slit': 0.2, 'eye-right-slit': 0.2 },
  shy: { 'mouth-corner-puller': 0.4, 'eyebrows-left-inner-up': 0.35, 'eyebrows-right-inner-up': 0.35, 'eye-left-slit': 0.3, 'eye-right-slit': 0.3, 'mouth-compression': 0.15 },
};
const GAZE = { thinking: [-0.45, 0.45], shy: [0.25, -0.45], sleepy: [0, -0.2], skeptical: [0.15, 0] };

const VISEMES = {
  a: { 'mouth-open': 0.5, 'mouth-parling': 0.4 }, e: { 'mouth-retraction': 0.45, 'mouth-open': 0.22, 'mouth-parling': 0.3 },
  i: { 'mouth-retraction': 0.6, 'mouth-open': 0.12, 'mouth-parling': 0.3 }, o: { 'mouth-open': 0.4, 'mouth-pursing': 0.55 },
  u: { 'mouth-pursing': 0.85, 'mouth-protusion': 0.4 }, m: { 'mouth-compression': 0.6 }, f: { 'mouth-eversion': 0.4, 'mouth-parling': 0.2 },
  c: { 'mouth-open': 0.18, 'mouth-parling': 0.35 }, ' ': {},
};
const visemeOf = (ch) => {
  ch = ch.toLowerCase();
  if ('a'.includes(ch)) return 'a';
  if ('e'.includes(ch)) return 'e';
  if ('iy'.includes(ch)) return 'i';
  if ('o'.includes(ch)) return 'o';
  if ('uwq'.includes(ch)) return 'u';
  if ('mbp'.includes(ch)) return 'm';
  if ('fv'.includes(ch)) return 'f';
  if (/[a-z]/.test(ch)) return 'c';
  return ' ';
};

/* ================================================================== */

export class FaceScene {
  constructor(canvas, head) {
    this.head = head;
    this.canvas = canvas;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true }));
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.toneMapping = THREE.AgXToneMapping;
    r.toneMappingExposure = 0.92;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.camera = new THREE.PerspectiveCamera(20, 1, 0.1, 200);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.minDistance = 3.5;
    this.controls.maxDistance = 18;
    this.controls.addEventListener('change', () => (this.needsRender = true));

    // lights
    this.lights = ['key', 'fill', 'rim'].map((name) => {
      const l = new THREE.DirectionalLight('#ffffff', 1);
      l.name = name;
      this.scene.add(l, l.target);
      return l;
    });
    const key = this.lights[0];
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    Object.assign(key.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, near: 0.5, far: 30 });
    this.hemi = new THREE.HemisphereLight('#ffffff', '#444444', 0.4);
    this.scene.add(this.hemi);

    // skin
    const N = head.sub.count;
    this.skinGeo = new THREE.BufferGeometry();
    this.subPos = new Float32Array(N * 3);
    this.skinGeo.setAttribute('position', new THREE.BufferAttribute(this.subPos, 3));
    this.skinGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    this.skinGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    this.skinGeo.setAttribute('aM', new THREE.BufferAttribute(new Float32Array(N * 4), 4));
    this.skinGeo.setAttribute('aM2', new THREE.BufferAttribute(new Float32Array(N * 4), 4));
    this.skinGeo.setAttribute('aRest', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    this.skinGeo.setAttribute('aEdge', new THREE.BufferAttribute(new Float32Array(N).fill(9), 1));
    this.skinGeo.setIndex(new THREE.BufferAttribute(head.sub.tris, 1));
    this.skin = new THREE.Mesh(this.skinGeo, skinMaterial());
    this.skin.castShadow = true;
    this.skin.receiveShadow = true;
    this.skin.frustumCulled = false;
    this.scene.add(this.skin);

    // helper parts (teeth, tongue) share the raw morphed positions
    this.rawGeo = new THREE.BufferGeometry();
    this.rawPos = new Float32Array(head.N * 3);
    this.rawGeo.setAttribute('position', new THREE.BufferAttribute(this.rawPos, 3));
    const partIdx = (names) => {
      const idx = [];
      for (const n of names) {
        const q = head.partQuads(n);
        for (let i = 0; i < q.length; i += 4) idx.push(q[i], q[i + 1], q[i + 2], q[i], q[i + 2], q[i + 3]);
      }
      return idx;
    };
    const shared = () => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', this.rawGeo.attributes.position);
      return g;
    };
    const teethGeo = shared();
    teethGeo.setIndex(partIdx(['teethUp', 'teethLow']));
    const teethMat = new THREE.MeshPhysicalMaterial({ color: '#ece3d0', roughness: 0.3, clearcoat: 0.5, side: THREE.DoubleSide });
    this.teethCenter = { value: new THREE.Vector3() };
    teethMat.onBeforeCompile = (sh) => {
      sh.uniforms.uTC = this.teethCenter;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvTP = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uTC; varying vec3 vTP;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          {
            vec3 d = vTP - uTC;
            float a = atan(d.x, d.z);
            // tooth boundaries get wider apart towards the back of the arch
            float k = a * 9.0 + sign(a) * a * a * 4.0;
            float gap = smoothstep(0.86, 0.99, abs(cos(k * 1.5708)));
            float depth = smoothstep(-0.05, 0.3, d.z);
            diffuseColor.rgb *= mix(0.32, 1.0, depth) * (1.0 - 0.55 * gap);
          }`);
    };
    this.teeth = new THREE.Mesh(teethGeo, teethMat);
    const tongueGeo = shared();
    tongueGeo.setIndex(partIdx(['tongue']));
    this.tongue = new THREE.Mesh(tongueGeo, new THREE.MeshPhysicalMaterial({ color: '#a8545a', roughness: 0.45, sheen: 0.5, sheenColor: '#ff8080', side: THREE.DoubleSide }));
    this.mouthBag = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshStandardMaterial({ color: '#3a1215', roughness: 0.9 }));
    this.scene.add(this.teeth, this.tongue, this.mouthBag);
    [this.teeth, this.tongue].forEach((m) => {
      m.frustumCulled = false;
      m.position.z = -0.035; // the subdivided lips shrink inward; keep teeth behind them
    });

    // eyes
    this.eyeVerts = { L: head.partVertices('eyeL'), R: head.partVertices('eyeR') };
    this.lashVerts = head.partVertices('lashes');
    this.eyes = {};
    for (const s of ['L', 'R']) {
      const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), eyeMaterial());
      const cornea = new THREE.Mesh(
        new THREE.SphereGeometry(1, 48, 32, 0, Math.PI * 2, 0, 0.75),
        new THREE.MeshPhysicalMaterial({ color: '#000000', roughness: 0.02, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, envMapIntensity: 1.6 }),
      );
      cornea.rotation.x = Math.PI / 2;
      const g = new THREE.Group();
      g.add(ball);
      const cg = new THREE.Group();
      cg.add(cornea);
      cg.scale.setScalar(1.035);
      cg.position.z = 0.04;
      g.add(cg);
      this.scene.add(g);
      this.eyes[s] = { group: g, ball, c: v3(), r: 0.12 };
    }

    // hair layers
    this.hairMat = hairMaterial();
    // brows, beard and lashes: same lights, much less shine
    this.faceHairMat = hairMaterial();
    for (const k of ['uLightDir', 'uLightCol', 'uSky', 'uGround']) this.faceHairMat.uniforms[k] = this.hairMat.uniforms[k];
    this.faceHairMat.uniforms.uSpec.value = 0.12;
    this.layers = {};
    for (const name of ['scalp', 'brows', 'beard', 'lashes']) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), name === 'scalp' ? this.hairMat : this.faceHairMat);
      mesh.frustumCulled = false;
      mesh.castShadow = name === 'scalp' || name === 'beard';
      this.scene.add(mesh);
      this.layers[name] = { mesh, strands: [] };
    }

    // backdrop: the portrait gradient, drawn in the same pass so faded edges match it exactly
    this.bgMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: { uBgA: this.skin.material.userData.u.uBgA, uBgB: this.skin.material.userData.u.uBgB, uRes: this.skin.material.userData.u.uRes },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }',
      fragmentShader: `uniform vec3 uBgA, uBgB; uniform vec2 uRes;
        void main() {
          vec2 q = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
          vec2 e = (q - vec2(0.5, 0.35) * uRes) / (vec2(1.2, 0.9) * uRes);
          gl_FragColor = vec4(mix(uBgA, uBgB, clamp(length(e), 0.0, 1.0)), 1.0);
        }`,
    });
    this.backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.bgMat);
    this.backdrop.frustumCulled = false;
    this.backdrop.renderOrder = -1000;
    this.scene.add(this.backdrop);

    // accessories
    this.glasses = new THREE.Group();
    this.earrings = new THREE.Group();
    this.scene.add(this.glasses, this.earrings);

    this.exprCurrent = new Float32Array(head.m.expressions.length);
    this.exprTarget = new Float32Array(head.m.expressions.length);
    this.unitIndex = Object.fromEntries(head.m.expressions.map((e, i) => [e.unit, i]));
    this.gaze = { x: 0, y: 0, tx: 0, ty: 0 };
    this.blink = 0;
    this.idle = true;
    this.nextBlink = 2;
    this.saccade = { x: 0, y: 0, t: 1 };
    this.speech = null;
    this.camPreset = null;
    this.needsRender = true;
    this.dirty = { shape: true, colors: true, hair: true, accessories: true };
    this.clock = { elapsedTime: 0 };
    this.precomputeRest();
  }

  /* ---------------- static per-vertex region data (rest pose) ---------------- */

  // distance (rest units) from each vertex to the open bust cut, used to fade the cut into the backdrop
  computeEdgeDistance(rest) {
    const tris = this.head.sub.tris;
    const N = this.head.sub.count;
    const edges = new Map();
    for (let t = 0; t < tris.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const a = tris[t + k], b = tris[t + ((k + 1) % 3)];
        const key = a < b ? a * N + b : b * N + a;
        edges.set(key, (edges.get(key) || 0) + 1);
      }
    }
    const bset = new Set();
    for (const [key, n] of edges) {
      if (n !== 1) continue;
      const a = Math.floor(key / N), b = key % N;
      if (rest[3 * a + 1] < 5.9) bset.add(a);
      if (rest[3 * b + 1] < 5.9) bset.add(b);
    }
    const bv = [...bset];
    const d = this.skinGeo.attributes.aEdge.array;
    for (let i = 0; i < N; i++) {
      const x = rest[3 * i], y = rest[3 * i + 1], z = rest[3 * i + 2];
      if (y > 6.6) { d[i] = 9; continue; }
      let m = 81;
      for (const j of bv) {
        const dx = rest[3 * j] - x, dy = rest[3 * j + 1] - y, dz = rest[3 * j + 2] - z;
        const q = dx * dx + dy * dy + dz * dz;
        if (q < m) m = q;
      }
      d[i] = Math.sqrt(m);
    }
    this.skinGeo.attributes.aEdge.needsUpdate = true;
  }

  precomputeRest() {
    const h = this.head;
    const rest = h.subdivide(h.base, new Float32Array(h.sub.count * 3));
    this.rest = rest;
    this.skinGeo.attributes.aRest.array.set(rest);
    this.skinGeo.attributes.aRest.needsUpdate = true;
    this.computeEdgeDistance(rest);
    const N = h.sub.count;
    const M = h.subMasks;
    // rest landmarks from the base mesh
    const eyeC = (verts) => {
      const c = v3();
      verts.forEach((i) => c.add(new THREE.Vector3(h.base[3 * i], h.base[3 * i + 1], h.base[3 * i + 2])));
      return c.multiplyScalar(1 / verts.length);
    };
    const eL = eyeC(this.eyeVerts.L);
    const eR = eyeC(this.eyeVerts.R);
    this.restEye = { L: eL, R: eR, mid: v3().addVectors(eL, eR).multiplyScalar(0.5) };
    const mid = this.restEye.mid;
    // regions
    this.region = {
      beard: { mustache: new Float32Array(N), goatee: new Float32Array(N), jaw: new Float32Array(N), cheek: new Float32Array(N), neck: new Float32Array(N), sideburn: new Float32Array(N), full: new Float32Array(N) },
      tzone: new Float32Array(N),
      brow: new Float32Array(N),
      freckle: new Float32Array(N),
      wrinkle: new Float32Array(N),
      angle: new Float32Array(N),
      up: new Float32Array(N),
      front: new Float32Array(N),
    };
    const R = this.region;
    const ss = (a, b, x) => {
      const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const cz = mid.z - 1.05; // approximate head centre depth
    // landmarks measured from the region masks (rest pose)
    const band = (m, thr = 0.5) => {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < N; i += 1) if (m[i] > thr) {
        lo = Math.min(lo, rest[3 * i + 1]);
        hi = Math.max(hi, rest[3 * i + 1]);
      }
      return [lo, hi];
    };
    const [lipLo, lipHi] = band(M.lips);
    const [chinLo] = band(M.chin);
    const [noseLo] = band(M.nose);
    const lidHi = band(M.eyelids)[1];
    this.landmarks = { lipLo, lipHi, chinLo, noseLo, lidHi, eyeY: mid.y, earTop: band(M.ears)[1] };
    // Earlobe: the lowest point of the part of the ear that sticks out sideways. (The ear region
    // mask also spreads over the jaw and neck, so "lowest ear vertex" alone lands on the neck.)
    this.earlobe = {};
    for (const [key, sgn] of [['L', 1], ['R', -1]]) {
      let maxX = 0;
      for (let i = 0; i < N; i += 1) if (M.ears[i] > 0.5 && rest[3 * i] * sgn > maxX) maxX = rest[3 * i] * sgn;
      let best = -1;
      for (let i = 0; i < N; i += 1) {
        if (M.ears[i] < 0.5 || rest[3 * i] * sgn < maxX - 0.14) continue;
        if (best < 0 || rest[3 * i + 1] < rest[3 * best + 1]) best = i;
      }
      // the lobe hangs at the front of the ear's lowest band
      const lowY = best >= 0 ? rest[3 * best + 1] : 0;
      for (let i = 0; i < N; i += 1) {
        if (M.ears[i] < 0.5 || rest[3 * i] * sgn < maxX - 0.14 || rest[3 * i + 1] > lowY + 0.05) continue;
        if (rest[3 * i + 2] > rest[3 * best + 2]) best = i;
      }
      this.earlobe[key] = best;
    }
    for (let i = 0; i < N; i += 1) {
      const x = rest[3 * i];
      const y = rest[3 * i + 1];
      const z = rest[3 * i + 2];
      const dy = y - mid.y;
      const ax = Math.abs(x);
      const ang = Math.atan2(ax, z - cz); // 0 front, pi back
      R.angle[i] = ang;
      R.front[i] = Math.cos(ang);
      R.up[i] = ss(-0.2, 1.1, dy);
      const lips = ss(0.15, 0.45, M.lips[i]);
      const ear = ss(0.2, 0.5, M.ears[i]);
      const faceFront = ss(1.25, 0.85, ang);
      const mouthY = (lipLo + lipHi) / 2;
      // beard: everything below a line from the sideburn to the mouth corner, down onto the upper neck
      const cheekLine = mouthY + 0.05 + ss(0.2, 0.62, ax) * 0.3;
      const below = ss(cheekLine + 0.03, cheekLine - 0.03, y);
      const neckLimit = ss(chinLo - 0.34, chinLo - 0.24, y);
      const full = below * neckLimit * ss(1.75, 1.5, ang) * (1 - ear) * (1 - lips);
      R.beard.mustache[i] = ss(noseLo - 0.005, noseLo - 0.035, y) * ss(lipHi - 0.01, lipHi + 0.015, y) * ss(0.3, 0.22, ax) * faceFront * (1 - lips);
      R.beard.goatee[i] = ss(lipLo + 0.01, lipLo - 0.02, y) * ss(chinLo - 0.12, chinLo - 0.04, y) * ss(0.26, 0.18, ax) * faceFront * (1 - lips);
      R.beard.full[i] = full;
      R.beard.jaw[i] = full * Math.max(ss(0.75, 0.95, ang), ss(chinLo + 0.1, chinLo, y));
      R.beard.cheek[i] = full * ss(mouthY - 0.05, mouthY + 0.05, y) * ss(0.22, 0.3, ax);
      R.beard.neck[i] = ss(chinLo + 0.02, chinLo - 0.04, y) * neckLimit * ss(1.35, 1.1, ang);
      R.beard.sideburn[i] = ss(1.0, 1.12, ang) * ss(1.5, 1.4, ang) * ss(cheekLine - 0.05, cheekLine + 0.02, y) * ss(mid.y + 0.25, mid.y + 0.12, y) * (1 - ear);
      R.tzone[i] = Math.max(ss(0.3, 0.9, dy) * ss(0.4, 0.2, ax) * faceFront, M.nose[i]);
      R.freckle[i] = Math.max(M.nose[i], M.cheeks[i]) * faceFront;
      R.wrinkle[i] = Math.max(ss(0.45, 0.6, dy) * ss(0.95, 0.85, dy) * ss(0.45, 0.3, ax), M.eyelids[i] * 0.6) * faceFront;
      // eyebrow band: arched line above the upper lid, thick at the head, thin at the tail
      const u = (ax - 0.07) / 0.5; // 0 inner .. 1 tail
      const inBand = ss(-0.05, 0.02, u) * ss(1.08, 0.98, u);
      const centerY = lidHi + 0.07 + Math.sin(Math.min(1, Math.max(0, u)) * Math.PI * 0.8) * 0.045 - Math.max(0, u - 0.7) * 0.12;
      const half = 0.027 - Math.max(0, u) * 0.013;
      R.brow[i] = inBand * ss(half + 0.012, half - 0.006, Math.abs(y - centerY)) * faceFront * (z > mid.z - 0.35 ? 1 : 0);
    }
    // cloth weights computed per outfit in updateColors
  }

  /** Per-vertex hair coverage for the scalp from rest coordinates. */
  scalpCoverage(i, hairline, style) {
    const R = this.region;
    const rest = this.rest;
    const y = rest[3 * i + 1];
    const dy = y - this.restEye.mid.y;
    const ang = R.angle[i];
    const ear = this.head.subMasks.ears[i];
    // hairline height (relative to eye line) by angle around the head
    const front = 0.64 + hairline * 0.45;
    const temple = 0.5 + hairline * 0.5;
    const side = 0.12;
    const back = -0.95;
    const a = ang / Math.PI;
    let H;
    if (a < 0.18) H = front + (temple - front) * (a / 0.18);
    else if (a < 0.38) H = temple + (side - temple) * ((a - 0.18) / 0.2);
    else if (a < 0.62) H = side + (side - 0.35 - side) * ((a - 0.38) / 0.24);
    else H = side - 0.35 + (back - (side - 0.35)) * Math.min(1, (a - 0.62) / 0.3);
    let c = Math.max(0, Math.min(1, (dy - H) / 0.1 + 0.5));
    if (y < this.landmarks.earTop + 0.03) c *= 1 - Math.min(1, Math.max(0, (ear - 0.72) / 0.18));
    if (style === 'mohawk') c *= Math.max(0, 1 - Math.abs(rest[3 * i]) / 0.25);
    return c;
  }

  /* ---------------- parameter application ---------------- */

  setParams(p, changed) {
    const prev = this.p;
    this.p = p;
    const all = !prev;
    const ch = (...names) => all || names.some((n) => changed.has(n));
    const anyShape = all || [...changed].some((n) => this.isShape(n));
    if (anyShape || ch('sex', 'age', 'ancestry_african', 'ancestry_east_asian', 'ancestry_european', 'body_weight', 'muscle')) {
      this.dirty.shape = true;
      this.dirty.hair = true;
    }
    if (ch('skin_tone', 'skin_undertone', 'freckles', 'blush', 'lipstick', 'eyeshadow', 'eyeliner', 'outfit', 'outfit_color', 'hair_style', 'hair_color', 'hairline', 'facial_hair', 'beard_color', 'brow_color', 'age', 'wrinkles', 'moles', 'skin_shine', 'skin_texture', 'lipstick_gloss', 'brow_density', 'brow_thickness', 'beard_density', 'hair_gray')) this.dirty.colors = true;
    if (ch('hair_style', 'hair_color', 'hair_length', 'hair_volume', 'hair_curl', 'hair_gray', 'hairline', 'hair_part', 'hair_highlights', 'facial_hair', 'beard_length', 'beard_density', 'beard_color', 'brow_thickness', 'brow_density', 'brow_color', 'lash_length', 'lash_density', 'eyeliner')) this.dirty.hair = true;
    if (ch('glasses', 'lens_tint', 'earrings', 'metal')) this.dirty.accessories = true;
    if (ch('iris_color', 'heterochromia', 'pupil_size', 'eye_wetness')) this.updateEyeLooks();
    if (ch('lighting')) this.applyLighting();
    if (ch('camera')) this.applyCamera(!all);
    if (ch('expression', 'expression_intensity')) this.setExpressionTarget();
    if (ch('gaze_x', 'gaze_y', 'expression')) {
      const g = GAZE[p.expression] || [0, 0];
      this.gaze.tx = Math.max(-1, Math.min(1, p.gaze_x + g[0]));
      this.gaze.ty = Math.max(-1, Math.min(1, p.gaze_y + g[1]));
    }
    this.needsRender = true;
  }

  isShape(n) {
    return this.shapeKeys?.has(n);
  }

  setShapeMap(shapeMods) {
    this.shapeMods = shapeMods;
    this.shapeKeys = new Set(shapeMods.map((s) => s.key));
  }

  setExpressionTarget(units) {
    this.exprTarget.fill(0);
    const set = units || EXPR_UNITS[this.p.expression] || {};
    const k = units ? 1 : this.p.expression_intensity;
    for (const [u, w] of Object.entries(set)) if (u in this.unitIndex) this.exprTarget[this.unitIndex[u]] = Math.max(0, Math.min(1, w * k));
    this.customUnits = units || null;
  }

  /* ---------------- per-frame ---------------- */

  update(dt, { settle = false } = {}) {
    const p = this.p;
    const h = this.head;
    let moved = false;
    this.clock.elapsedTime += dt;
    if (this.dirty.shape) {
      const mods = this.shapeMods.flatMap((s) => s.mods.map((m) => ({ targets: m.targets, value: p[s.key] })));
      h.setShape(
        {
          gender: p.sex,
          age: yearsToAgeValue(p.age),
          african: p.ancestry_african,
          asian: p.ancestry_east_asian,
          caucasian: p.ancestry_european,
          muscle: p.muscle,
          weight: p.body_weight,
        },
        mods,
      );
      this.dirty.shape = false;
      this.shapeChanged = true;
      moved = true;
    }
    // expression easing, blinking, speech
    const ease = settle ? 1 : 1 - Math.exp(-dt * 9);
    const blinkIdx = [this.unitIndex['eye-left-closure'], this.unitIndex['eye-right-closure']];
    const target = this.exprTarget.slice();
    if (this.speech) {
      const t = this.clock.elapsedTime - this.speech.t0;
      const i = Math.floor(t / this.speech.rate);
      if (i >= this.speech.text.length || settle) this.speech = null;
      else {
        const vis = VISEMES[visemeOf(this.speech.text[i])];
        for (const [u, w] of Object.entries(vis)) if (u in this.unitIndex) target[this.unitIndex[u]] = Math.max(target[this.unitIndex[u]] * 0.4, w);
      }
    }
    if (this.idle && !settle) {
      this.nextBlink -= dt;
      if (this.nextBlink < 0) {
        this.blink = 1;
        this.nextBlink = 2.5 + Math.random() * 4;
      }
      this.blink = Math.max(0, this.blink - dt * 7);
      const bw = Math.sin(Math.min(1, this.blink) * Math.PI);
      blinkIdx.forEach((bi) => (target[bi] = Math.max(target[bi], bw)));
      this.saccade.t -= dt;
      if (this.saccade.t < 0) {
        this.saccade = { x: (Math.random() - 0.5) * 0.08, y: (Math.random() - 0.5) * 0.06, t: 0.6 + Math.random() * 2.2 };
      }
    } else if (settle) {
      this.saccade = { x: 0, y: 0, t: 1 };
    }
    let exprMoving = false;
    for (let i = 0; i < target.length; i += 1) {
      const d = target[i] - this.exprCurrent[i];
      if (Math.abs(d) > 1e-4) {
        this.exprCurrent[i] += d * (blinkIdx.includes(i) ? Math.min(1, ease * 2.2) : ease);
        exprMoving = true;
      } else this.exprCurrent[i] = target[i];
    }
    const gx = this.gaze.tx + this.saccade.x;
    const gy = this.gaze.ty + this.saccade.y;
    const gm = Math.abs(gx - this.gaze.x) + Math.abs(gy - this.gaze.y) > 1e-4;
    this.gaze.x += (gx - this.gaze.x) * (settle ? 1 : Math.min(1, dt * 14));
    this.gaze.y += (gy - this.gaze.y) * (settle ? 1 : Math.min(1, dt * 14));

    if (moved || exprMoving || this.dirty.colors || this.dirty.hair || this.dirty.accessories) {
      const pos = h.applyExpressions(this.exprCurrent);
      this.rawPos.set(pos);
      for (const g of [this.teeth.geometry, this.tongue.geometry]) {
        g.attributes.position.needsUpdate = true;
        g.computeVertexNormals();
      }
      h.subdivide(pos, this.subPos);
      if (this.dirty.colors) this.clothW = this.clothWeights();
      this.applyClothOffset();
      this.skinGeo.attributes.position.needsUpdate = true;
      this.skinGeo.computeVertexNormals();
      this.skinGeo.computeBoundingSphere();
      this.fitEyes(pos);
      if (this.shapeChanged) this.followHead();
      this.placeMouthBag(pos);
      if (this.dirty.colors) this.updateColors();
      if (this.dirty.hair) this.rebuildHair();
      else this.followFaceHair();
      this.rebuildLashes(pos);
      if (this.dirty.accessories) this.rebuildAccessories();
      else if (moved) this.rebuildAccessories();
      this.needsRender = true;
    }
    if (gm || this.needsRender) this.aimEyes();
    if (this.camAnim) this.stepCamera(settle ? 1 : dt);
    this.controls.update();
    return this.needsRender || gm || exprMoving;
  }

  render() {
    this.renderer.getDrawingBufferSize(this.skin.material.userData.u.uRes.value);
    this.renderer.render(this.scene, this.camera);
    this.needsRender = false;
  }

  /**
   * The page background (CSS radial-gradient(120% 90% at 50% 35%, a, b)), so the sliced bust edges
   * can fade into exactly the colour behind each pixel.
   */
  setFadeGradient(a, b) {
    const srgb = (hex) => {
      const c = new THREE.Color();
      c.setStyle(hex, THREE.SRGBColorSpace).convertLinearToSRGB();
      return [c.r, c.g, c.b];
    };
    const u = this.skin.material.userData.u;
    u.uBgA.value.set(...srgb(a));
    u.uBgB.value.set(...srgb(b));
    this.needsRender = true;
  }

  resize(w, h) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.needsRender = true;
  }

  /* ---------------- pieces ---------------- */

  applyClothOffset() {
    if (!this.clothW) return;
    const n = this.skinGeo.attributes.normal.array;
    // first pass normals for offset direction
    this.skinGeo.computeVertexNormals();
    const P = this.subPos;
    const w = this.clothW;
    const t = this.p.outfit === 'turtleneck' ? 0.045 : 0.03;
    for (let i = 0; i < w.length; i += 1) {
      if (!w[i]) continue;
      P[3 * i] += n[3 * i] * t * w[i];
      P[3 * i + 1] += n[3 * i + 1] * t * w[i];
      P[3 * i + 2] += n[3 * i + 2] * t * w[i];
    }
  }

  clothWeights() {
    const N = this.head.sub.count;
    const w = new Float32Array(N);
    const rest = this.rest;
    const o = this.p.outfit;
    if (o === 'none') return w;
    const ss = (a, b, x) => {
      const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const neckY = this.restEye.mid.y - 1.62;
    for (let i = 0; i < N; i += 1) {
      const x = rest[3 * i];
      const y = rest[3 * i + 1];
      const z = rest[3 * i + 2];
      const ax = Math.abs(x);
      const front = z > 0.25 ? 1 : 0;
      // neckline height at this vertex; shoulders (ax beyond the neck) are always covered except bare_shoulders
      const sh = Math.max(0, ax - 0.42) * 2.2;
      const back = z < 0.1 ? 1 : ss(0.6, 0.1, z);
      let line;
      switch (o) {
        case 'v_neck':
          line = neckY - 0.02 + back * 0.08 - (1 - back) * Math.max(0, 0.4 - ax) * 1.5 + sh;
          break;
        case 'turtleneck':
          line = neckY + 0.42 + sh;
          break;
        case 'scoop_neck':
          line = neckY - 0.08 + back * 0.08 - (1 - back) * Math.max(0, 0.5 - ax) ** 2 * 2.2 + sh * 0.6;
          break;
        case 'bare_shoulders':
          line = neckY - 0.75 + Math.min(ax, 1.4) * 0.05;
          break;
        case 'collared':
          line = neckY + 0.12 + back * 0.12 - (1 - back) * Math.max(0, 0.28 - ax) * 1.1 + sh;
          break;
        default:
          line = neckY + back * 0.12 - (1 - back) * Math.max(0, 0.42 - ax) * 0.32 + sh;
      }
      w[i] = ss(line + 0.03, line - 0.03, y);
    }
    return w;
  }

  updateColors() {
    const p = this.p;
    const h = this.head;
    const N = h.sub.count;
    const M = h.subMasks;
    const R = this.region;
    const col = this.skinGeo.attributes.color.array;
    const aM = this.skinGeo.attributes.aM.array;
    const aM2 = this.skinGeo.attributes.aM2.array;
    const base = skinColor(p.skin_tone, p.skin_undertone);
    const lipNat = base.clone().lerp(new THREE.Color('#a04048'), 0.4 + (1 - p.skin_tone) * 0.15).multiplyScalar(0.85);
    const lipHex = PALETTE.lip_color[p.lipstick];
    const lip = lipHex ? linColor(lipHex) : null;
    const red = new THREE.Color('#c0404a');
    const shadowHex = PALETTE.eyeshadow[p.eyeshadow];
    const shadow = shadowHex ? linColor(shadowHex) : null;
    const outfit = linColor(PALETTE.outfit_color[p.outfit_color]);
    const darkLid = base.clone().multiplyScalar(0.8).lerp(new THREE.Color('#5a3a4a'), 0.15);
    this.clothW = this.clothWeights();
    const cw = this.clothW;
    const style = p.hair_style;
    const scalpOn = style !== 'bald';
    const ageF = Math.max(0, (p.age - 35) / 50);
    const c = new THREE.Color();
    for (let i = 0; i < N; i += 1) {
      c.copy(base);
      const lips = M.lips[i];
      const lw = Math.min(1, lips * 1.6) ** 1.4;
      c.lerp(lipNat, lw);
      if (lip) c.lerp(lip, lw * 0.92);
      c.lerp(red, (M.cheeks[i] * 0.5 + M.nose[i] * 0.35 + M.ears[i] * 0.4) * p.blush * 0.35);
      const lid = M.eyelids[i];
      c.lerp(darkLid, lid * (0.25 + ageF * 0.25));
      const upperLid = lid > 0 && this.rest[3 * i + 1] > this.restEye.mid.y + 0.02 ? lid : 0;
      if (shadow) c.lerp(shadow, Math.min(1, upperLid * 1.4) * 0.6);
      if (p.eyeliner > 0) c.lerp(new THREE.Color(0.01, 0.01, 0.012), Math.max(0, upperLid - 0.6) * 2.2 * p.eyeliner);
      col[3 * i] = c.r;
      col[3 * i + 1] = c.g;
      col[3 * i + 2] = c.b;
      const scalp = scalpOn ? this.scalpCoverage(i, p.hairline, style) : 0;
      this.scalpCov = this.scalpCov || new Float32Array(N);
      this.scalpCov[i] = scalp;
      aM[4 * i] = lips;
      aM[4 * i + 1] = R.brow[i];
      aM[4 * i + 2] = scalp * (1 - cw[i]);
      aM[4 * i + 3] = 0;
      const B = R.beard;
      let beard = 0;
      if (p.facial_hair !== 'none') {
        const regs = { stubble: ['mustache', 'goatee', 'full', 'neck'], mustache: ['mustache'], goatee: ['mustache', 'goatee'], chin_strap: ['jaw'], short_beard: ['mustache', 'goatee', 'full', 'neck'], full_beard: ['mustache', 'goatee', 'full', 'neck'], long_beard: ['mustache', 'goatee', 'full', 'neck'], sideburns: ['sideburn'] }[p.facial_hair];
        for (const g of regs) beard = Math.max(beard, B[g][i]);
      } else if (p.sex > 0.6) {
        beard = Math.max(B.mustache[i], B.goatee[i], B.jaw[i], B.cheek[i] * 0.8) * 0.25 * (p.sex - 0.6) * 2.5;
      }
      aM2[4 * i] = beard * (1 - cw[i]);
      aM2[4 * i + 1] = R.tzone[i];
      aM2[4 * i + 2] = R.freckle[i];
      aM2[4 * i + 3] = R.wrinkle[i];
    }
    for (const n of ['color', 'aM', 'aM2']) this.skinGeo.attributes[n].needsUpdate = true;
    const u = this.skin.material.userData.u;
    u.uPore.value = 0.25 + p.skin_texture * 0.9 + ageF * 0.3;
    u.uWrinkle.value = Math.min(1.5, ageF * 1.1 + p.wrinkles * 0.8);
    u.uFreckle.value = p.freckles;
    u.uFreckleCol.value.copy(base).multiplyScalar(0.55).lerp(new THREE.Color('#5a2e18'), 0.3);
    const hairHex = PALETTE.hair_color[p.hair_color];
    const beardHex = p.beard_color === 'match_hair' ? hairHex : PALETTE.hair_color[p.beard_color];
    const browHex = p.brow_color === 'match_hair' ? (['platinum', 'white', 'silver', 'pastel_pink', 'light_blonde'].includes(p.hair_color) ? '#6e5a48' : hairHex) : PALETTE.hair_color[p.brow_color];
    this.hex = { hair: hairHex, beard: beardHex, brow: browHex };
    u.uHairCol.value.set(p.facial_hair !== 'none' ? beardHex : '#2a221d');
    u.uStubble.value = p.facial_hair === 'stubble' ? 0.65 + p.beard_density * 0.35 : p.facial_hair !== 'none' ? 0.55 : 0.5;
    u.uBrowCol.value.set(browHex);
    u.uBrowAmt.value = 0.55 + p.brow_density * 0.4;
    u.uScalpBuzz.value = style === 'buzz' ? 1 : 0;
    u.uLipGloss.value = p.lipstick_gloss;
    u.uShine.value = p.skin_shine;
    u.uClothCol.value.copy(outfit);
    u.uOutfit.value = ['crew_neck', 'v_neck', 'turtleneck', 'scoop_neck', 'collared', 'bare_shoulders'].indexOf(p.outfit);
    u.uNeckY.value = this.restEye.mid.y - 1.62;
    // scalp colour is the hair colour; skin shader uses uHairCol for beard, so scalp uses a second pass via aM.z * hair
    this.skin.material.userData.scalpHex = hairHex;
    // moles: seeded positions on the face
    const rng = mulberryLocal(1337);
    const cand = [];
    for (let i = 0; i < N; i += 37) if (this.region.front[i] > 0.45 && this.scalpCoverage(i, 0.3, 'short') < 0.1 && cw[i] < 0.1 && M.lips[i] < 0.1 && M.eyelids[i] < 0.2) cand.push(i);
    const nMoles = Math.round(p.moles * 8);
    u.uMoles.value.forEach((m, k) => {
      if (k < nMoles && cand.length) {
        const i = cand[Math.floor(rng() * cand.length)];
        m.set(this.rest[3 * i], this.rest[3 * i + 1], this.rest[3 * i + 2], 0.012 + rng() * 0.012);
      } else m.set(0, 0, 0, 0);
    });
    // The skin shader tints scalp with uHairCol; give scalp its own colour by blending the vertex colour too.
    const hairLin = linColor(hairHex);
    for (let i = 0; i < N; i += 1) {
      const s = aM[4 * i + 2];
      if (s > 0) {
        col[3 * i] = col[3 * i] * (1 - s) + hairLin.r * 0.55 * s;
        col[3 * i + 1] = col[3 * i + 1] * (1 - s) + hairLin.g * 0.55 * s;
        col[3 * i + 2] = col[3 * i + 2] * (1 - s) + hairLin.b * 0.55 * s;
        aM[4 * i + 2] = 0; // already applied
      }
    }
    // keep buzz texture: re-enable scalp mask for noise only on buzz cuts
    if (style === 'buzz') for (let i = 0; i < N; i += 1) aM[4 * i + 2] = this.scalpCov[i] * (1 - cw[i]) * 0.6;
    this.dirty.colors = false;
  }

  updateEyeLooks() {
    const p = this.p;
    const pal = PALETTE.iris_color[p.iris_color];
    for (const s of ['L', 'R']) {
      const u = this.eyes[s].ball.material.userData.u;
      let [a, b] = pal;
      if (p.heterochromia === 'left_blue' && s === 'L') [a, b] = PALETTE.iris_color.blue;
      if (p.heterochromia === 'right_green' && s === 'R') [a, b] = PALETTE.iris_color.green;
      u.uIris1.value.set(a);
      u.uIris2.value.set(b);
      u.uPupil.value = 0.12 + p.pupil_size * 0.22;
      u.uSeed.value = s === 'L' ? 3.1 : 7.7;
      u.uSector.value = p.heterochromia === 'sectoral' && s === 'L' ? 1 : 0;
      u.uSectorCol.value.set(PALETTE.iris_color.amber[1]);
      this.eyes[s].ball.material.clearcoatRoughness = 0.15 - p.eye_wetness * 0.14;
    }
    this.needsRender = true;
  }

  fitEyes(pos) {
    for (const s of ['L', 'R']) {
      const verts = this.eyeVerts[s];
      // least-squares sphere fit
      let A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
      let bv = [0, 0, 0, 0];
      for (const i of verts) {
        const x = pos[3 * i];
        const y = pos[3 * i + 1];
        const z = pos[3 * i + 2];
        const row = [2 * x, 2 * y, 2 * z, 1];
        const rhs = x * x + y * y + z * z;
        for (let a = 0; a < 4; a += 1) {
          bv[a] += row[a] * rhs;
          for (let b = 0; b < 4; b += 1) A[a][b] += row[a] * row[b];
        }
      }
      const sol = solve4(A, bv);
      const c = new THREE.Vector3(sol[0], sol[1], sol[2]);
      let r = Math.sqrt(Math.max(1e-6, sol[3] + c.lengthSq()));
      if (!Number.isFinite(r) || r > 0.3 || r < 0.05) {
        c.set(0, 0, 0);
        verts.forEach((i) => c.add(new THREE.Vector3(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2])));
        c.multiplyScalar(1 / verts.length);
        r = 0.12;
        c.z -= r * 0.75;
      }
      const e = this.eyes[s];
      e.c.copy(c);
      e.r = r * 0.985;
      e.group.position.copy(c);
      e.group.scale.setScalar(e.r);
    }
    const up = new THREE.Vector3(0, 1, 0);
    this.eyes.L.ball.material.userData.u.uUp.value.copy(up);
    this.eyes.R.ball.material.userData.u.uUp.value.copy(up);
  }

  aimEyes() {
    const yaw = this.gaze.x * 0.42;
    const pitch = this.gaze.y * 0.3;
    for (const s of ['L', 'R']) {
      const e = this.eyes[s];
      const conv = s === 'L' ? -0.04 : 0.04;
      e.group.rotation.set(-pitch, yaw + conv, 0, 'YXZ');
    }
  }

  placeMouthBag(pos) {
    const verts = this.head.partVertices('teethUp');
    const c = v3();
    verts.forEach((i) => c.add(new THREE.Vector3(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2])));
    c.multiplyScalar(1 / verts.length);
    this.teethCenter.value.copy(c);
    this.mouthBag.position.set(c.x, c.y - 0.1, c.z - 0.28);
    this.mouthBag.scale.set(0.28, 0.2, 0.25);
  }

  /** Root samples over the subdivided skin. */
  rootSamples() {
    const P = this.subPos;
    const n = this.skinGeo.attributes.normal.array;
    const tris = this.head.sub.tris;
    const R = this.region;
    const M = this.head.subMasks;
    const scalp = [];
    const face = [];
    const B = R.beard;
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t];
      const b = tris[t + 1];
      const c = tris[t + 2];
      const cov = (this.scalpCov[a] + this.scalpCov[b] + this.scalpCov[c]) / 3;
      const pa = new THREE.Vector3(P[3 * a], P[3 * a + 1], P[3 * a + 2]);
      const pb = new THREE.Vector3(P[3 * b], P[3 * b + 1], P[3 * b + 2]);
      const pc = new THREE.Vector3(P[3 * c], P[3 * c + 1], P[3 * c + 2]);
      const area = v3().crossVectors(v3().subVectors(pb, pa), v3().subVectors(pc, pa)).length() * 0.5;
      const pcen = pa.clone().add(pb).add(pc).multiplyScalar(1 / 3);
      const nn = new THREE.Vector3(n[3 * a] + n[3 * b] + n[3 * c], n[3 * a + 1] + n[3 * b + 1] + n[3 * c + 1], n[3 * a + 2] + n[3 * b + 2] + n[3 * c + 2]).normalize();
      const size = Math.sqrt(area) * 0.9;
      if (cov > 0.35 && this.clothW[a] < 0.5) scalp.push({ p: pcen, n: nn, cov, area, size, up: R.up[a], front: R.front[a] });
      const brow = R.brow[a];
      const beard = { mustache: B.mustache[a], goatee: B.goatee[a], jaw: B.jaw[a], cheek: B.cheek[a], neck: B.neck[a], sideburn: B.sideburn[a], full: B.full[a] };
      if (brow > 0.15 || Object.values(beard).some((v) => v > 0.5)) face.push({ p: pcen, n: nn, area, size, brow, beard, i: a, tri: [pa, pb, pc] });
    }
    return { scalp, face };
  }

  rebuildHair() {
    const p = this.p;
    const P = this.subPos;
    const skinVerts = [];
    const ears = this.head.subMasks.ears;
    for (let i = 0; i < this.head.sub.count; i += 3) if (ears[i] < 0.05 && this.clothW[i] < 0.5) skinVerts.push(i);
    this.frame = headFrame(P, skinVerts, this.eyes.L.c, this.eyes.R.c);
    const { scalp, face } = this.rootSamples();
    const prm = { ...p, hairHex: this.hex.hair, browHex: this.hex.brow, beardHex: this.hex.beard };
    const L = this.layers;
    L.scalp.strands = SHADER_ONLY_STYLES.includes(p.hair_style) ? [] : scalpStrands(p.hair_style, prm, scalp, this.frame);
    L.brows.strands = browStrands(prm, face, this.frame);
    L.beard.strands = beardStrands(prm, face, this.frame);
    for (const name of ['scalp', 'brows', 'beard']) this.uploadLayer(name);
    this.dirty.hair = false;
  }

  /** Brows and beards follow expressions by translating with their root vertex. */
  followFaceHair() {
    const P = this.subPos;
    for (const name of ['brows', 'beard']) {
      const L = this.layers[name];
      if (!L.strands.length) continue;
      const pos = L.mesh.geometry.attributes.position.array;
      let o = 0;
      for (const s of L.strands) {
        const dx = P[3 * s.root] - s.restRoot.x;
        const dy = P[3 * s.root + 1] - s.restRoot.y;
        const dz = P[3 * s.root + 2] - s.restRoot.z;
        const n = s.pts.length * 2;
        for (let k = 0; k < n; k += 1) {
          pos[o] = s.base[3 * k] + dx;
          pos[o + 1] = s.base[3 * k + 1] + dy;
          pos[o + 2] = s.base[3 * k + 2] + dz;
          o += 3;
        }
      }
      L.mesh.geometry.attributes.position.needsUpdate = true;
    }
  }

  uploadLayer(name) {
    const L = this.layers[name];
    const flat = (pt, s, out) => out.copy(s.n);
    L.mesh.geometry.dispose();
    L.mesh.geometry = L.strands.length ? buildRibbons(L.strands, null, flat) : new THREE.BufferGeometry();
    if ((name === 'brows' || name === 'beard') && L.strands.length) {
      const pos = L.mesh.geometry.attributes.position.array;
      let o = 0;
      for (const s of L.strands) {
        const n = s.pts.length * 2 * 3;
        s.base = pos.slice(o, o + n);
        s.restRoot = new THREE.Vector3(this.subPos[3 * s.root], this.subPos[3 * s.root + 1], this.subPos[3 * s.root + 2]);
        o += n;
      }
    }
  }

  rebuildLashes(pos) {
    const p = this.p;
    const strands = [];
    const color = (p.eyeliner > 0.3 ? [0.005, 0.005, 0.006] : new THREE.Color(this.hex?.brow || '#2a1d14').multiplyScalar(0.35).toArray());
    for (const s of ['L', 'R']) {
      const e = this.eyes[s];
      const sideVerts = this.lashVerts.filter((i) => Math.sign(pos[3 * i]) === (s === 'L' ? 1 : -1));
      for (const upper of [true, false]) {
        const vs = sideVerts.filter((i) => (pos[3 * i + 1] > e.c.y + e.r * 0.05) === upper);
        // inner edge of the lash helper: closest ring to the eye centre, ordered left to right
        const withD = vs.map((i) => ({ i, d: new THREE.Vector3(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]).distanceTo(e.c) }));
        withD.sort((a, b) => a.d - b.d);
        const ring = withD.slice(0, Math.max(4, Math.floor(withD.length * 0.35))).map(({ i }) => new THREE.Vector3(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]));
        ring.sort((a, b) => a.x - b.x);
        // pull roots to the eyeball surface so lashes sit on the lid edge
        ring.forEach((pt) => {
          const d = v3().subVectors(pt, e.c);
          pt.copy(e.c).addScaledVector(d.normalize(), e.r * 1.06);
        });
        strands.push(...lashStrands({ ...p, mascara: p.eyeliner > 0.3 }, ring, e, upper, color));
      }
    }
    this.layers.lashes.strands = strands;
    this.uploadLayer('lashes');
  }

  /* ---------------- accessories ---------------- */

  rebuildAccessories() {
    const p = this.p;
    const metal = { gold: '#d6ab52', silver: '#d2d5da', rose_gold: '#d69a86', black: '#1c1c1e' }[p.metal];
    const metalMat = new THREE.MeshPhysicalMaterial({ color: metal, metalness: p.metal === 'black' ? 0.2 : 1, roughness: p.metal === 'black' ? 0.35 : 0.22, clearcoat: p.metal === 'black' ? 0.8 : 0 });
    this.glasses.clear();
    this.earrings.clear();
    const eL = this.eyes.L;
    const eR = this.eyes.R;
    if (p.glasses !== 'none') {
      const r = (eL.r + eR.r) / 2;
      const w = r * 1.75;
      const hgt = r * (p.glasses === 'aviator' ? 1.55 : p.glasses === 'cat_eye' ? 1.15 : 1.3);
      const z = Math.max(eL.c.z, eR.c.z) + r * 1.75;
      const frameMat = p.glasses === 'browline' || p.glasses === 'cat_eye' || p.glasses === 'rectangular' ? new THREE.MeshPhysicalMaterial({ color: p.metal === 'black' ? '#111' : '#2a1f1a', roughness: 0.3, clearcoat: 1 }) : metalMat;
      const outline = (cx, cy, side) => {
        const pts = [];
        for (let k = 0; k < 48; k += 1) {
          const a = (k / 48) * Math.PI * 2;
          let x = Math.cos(a);
          let y = Math.sin(a);
          switch (p.glasses) {
            case 'rectangular':
            case 'browline':
            case 'rimless': {
              const e = 4;
              x = Math.sign(x) * Math.abs(x) ** (2 / e);
              y = Math.sign(y) * Math.abs(y) ** (2 / e);
              break;
            }
            case 'aviator':
              y = y < 0 ? y * 1.05 : y * 0.75;
              x *= y < 0 ? 1 - Math.abs(y) * 0.25 : 1;
              x += y < 0 && x * side > 0 ? 0 : 0;
              break;
            case 'cat_eye':
              y += Math.max(0, x * side) ** 2 * 0.45 * Math.max(0, y);
              x *= 1.05;
              break;
            default:
          }
          pts.push(new THREE.Vector3(cx + x * w, cy + y * hgt * 0.5 * (p.glasses === 'round' ? w / (hgt * 0.5) : 1), z - Math.abs(x) * r * 0.25));
        }
        return pts;
      };
      const tubeR = p.glasses === 'rimless' ? 0 : p.glasses === 'round' || p.glasses === 'aviator' ? r * 0.06 : r * 0.1;
      const lensMat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#2a3138').lerp(new THREE.Color('#9bb0c0'), 1 - p.lens_tint), transparent: true, opacity: 0.08 + p.lens_tint * 0.8, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0, depthWrite: false });
      for (const [e, side] of [[eL, 1], [eR, -1]]) {
        const pts = outline(e.c.x + side * r * 0.12, e.c.y - r * 0.15, side);
        if (tubeR > 0) {
          const curve = new THREE.CatmullRomCurve3(pts, true);
          this.glasses.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 96, tubeR, 10, true), frameMat));
          if (p.glasses === 'browline') {
            const top = new THREE.CatmullRomCurve3(pts.filter((q) => q.y > e.c.y - r * 0.15 + hgt * 0.15));
            this.glasses.add(new THREE.Mesh(new THREE.TubeGeometry(top, 40, tubeR * 2.2, 10, false), new THREE.MeshPhysicalMaterial({ color: '#141414', roughness: 0.3, clearcoat: 1 })));
          }
        }
        const shape = new THREE.Shape(pts.map((q) => new THREE.Vector2(q.x, q.y)));
        const lens = new THREE.Mesh(new THREE.ShapeGeometry(shape, 24), lensMat);
        lens.position.z = z - r * 0.05;
        this.glasses.add(lens);
      }
      // bridge
      const bL = new THREE.Vector3(eL.c.x - w * 0.62 + r * 0.12, eL.c.y + r * 0.05, z + r * 0.05);
      const bR = new THREE.Vector3(eR.c.x + w * 0.62 - r * 0.12, eR.c.y + r * 0.05, z + r * 0.05);
      const bridge = new THREE.QuadraticBezierCurve3(bL, new THREE.Vector3(0, eL.c.y + r * 0.35, z + r * 0.2), bR);
      this.glasses.add(new THREE.Mesh(new THREE.TubeGeometry(bridge, 20, Math.max(tubeR, r * 0.05), 8, false), frameMat));
      // temples to the ears
      const F = this.frame || headFrame(this.subPos, [...Array(200).keys()].map((k) => k * 50), eL.c, eR.c);
      for (const [e, side] of [[eL, 1], [eR, -1]]) {
        const a = new THREE.Vector3(e.c.x + side * (w + r * 0.12), e.c.y + r * 0.1, z - r * 0.3);
        const earX = F.center.x + side * (F.radii.x + 0.02);
        const b = new THREE.Vector3(earX, e.c.y + r * 0.05, F.center.z + F.radii.z * 0.1);
        const c = new THREE.Vector3(earX - side * 0.05, e.c.y - r * 0.6, F.center.z - F.radii.z * 0.25);
        const temple = new THREE.CatmullRomCurve3([a, new THREE.Vector3((a.x + b.x) / 2 + side * 0.04, a.y, (a.z + b.z) / 2), b, c]);
        this.glasses.add(new THREE.Mesh(new THREE.TubeGeometry(temple, 30, Math.max(tubeR * 0.8, r * 0.045), 8, false), frameMat));
      }
    }
    if (p.earrings !== 'none') {
      for (const side of [1, -1]) {
        const best = this.earlobe[side > 0 ? 'L' : 'R'];
        if (best < 0) continue;
        const at = new THREE.Vector3(this.subPos[3 * best], this.subPos[3 * best + 1] + 0.03, this.subPos[3 * best + 2]);
        let mesh;
        if (p.earrings === 'studs') mesh = new THREE.Mesh(new THREE.SphereGeometry(0.022, 16, 12), new THREE.MeshPhysicalMaterial({ color: '#ffffff', metalness: 0, roughness: 0, transmission: 0.6, ior: 2.4, thickness: 0.02, clearcoat: 1 }));
        else if (p.earrings === 'pearls') mesh = new THREE.Mesh(new THREE.SphereGeometry(0.032, 20, 16), new THREE.MeshPhysicalMaterial({ color: '#f4efe6', roughness: 0.15, sheen: 1, sheenColor: '#ffe0f0', iridescence: 0.6, clearcoat: 1 }));
        else {
          const R = p.earrings === 'large_hoops' ? 0.14 : 0.06;
          mesh = new THREE.Mesh(new THREE.TorusGeometry(R, R * 0.09, 12, 48), metalMat);
          mesh.rotation.y = Math.PI / 2;
          at.y -= R * 0.9;
        }
        mesh.position.copy(at).add(new THREE.Vector3(side * 0.012, 0, 0));
        mesh.castShadow = true;
        this.earrings.add(mesh);
      }
    }
    this.dirty.accessories = false;
  }

  /* ---------------- lighting & camera ---------------- */

  applyLighting() {
    const L = LIGHTS[this.p.lighting];
    const target = new THREE.Vector3(0, 7.2, 0.3);
    ['key', 'fill', 'rim'].forEach((k, i) => {
      const [dir, color, intensity] = L[k];
      const l = this.lights[i];
      l.color.set(color);
      l.intensity = intensity;
      l.position.copy(target).add(new THREE.Vector3(...dir).normalize().multiplyScalar(8));
      l.target.position.copy(target);
    });
    this.scene.environmentIntensity = L.env;
    this.hemi.color.set(L.sky);
    this.hemi.groundColor.set(L.ground);
    this.hemi.intensity = 0.25 + L.env * 0.6;
    const u = this.hairMat.uniforms;
    u.uSky.value.set(L.sky).multiplyScalar(0.5 + L.env);
    u.uGround.value.set(L.ground).multiplyScalar(0.5 + L.env);
    this.needsRender = true;
  }

  syncHairLights() {
    this.camera.updateMatrixWorld();
    const u = this.hairMat.uniforms;
    const view = this.camera.matrixWorldInverse;
    this.lights.forEach((l, i) => {
      const d = new THREE.Vector3().subVectors(l.position, l.target.position).normalize();
      d.transformDirection(view);
      u.uLightDir.value[i].copy(d);
      u.uLightCol.value[i].copy(l.color).multiplyScalar(l.intensity * 0.55);
    });
  }

  headCenter() {
    const c = v3();
    if (this.eyes.L.c.lengthSq()) c.addVectors(this.eyes.L.c, this.eyes.R.c).multiplyScalar(0.5);
    else c.set(0, 7.28, 1.2);
    c.z -= 0.9;
    return c;
  }

  /**
   * Age, sex and head shape move the head (a child's eyes sit far lower than a tall adult's).
   * Keep it centre stage: shift the camera and its target by however far the head moved,
   * so the person's own orbit and zoom are kept.
   */
  followHead() {
    this.shapeChanged = false;
    const hc = this.headCenter();
    const prev = this.lastHead;
    this.lastHead = hc.clone();
    if (!prev) return;
    const d = hc.clone().sub(prev);
    if (d.lengthSq() < 1e-8) return;
    this.camera.position.add(d);
    this.controls.target.add(d);
    if (this.camAnim) {
      for (const k of ['fromP', 'fromT', 'toP', 'toT']) this.camAnim[k].add(d);
    }
    this.needsRender = true;
  }

  applyCamera(animate) {
    const C = CAMERAS[this.p.camera];
    const hc = this.headCenter();
    this.lastHead = hc.clone();
    const target = new THREE.Vector3(hc.x, hc.y + C.dy, hc.z);
    const pos = new THREE.Vector3(Math.sin(C.yaw) * Math.cos(C.pitch), Math.sin(C.pitch), Math.cos(C.yaw) * Math.cos(C.pitch)).multiplyScalar(C.dist).add(target);
    if (!animate) {
      this.settleControls();
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.camAnim = null;
    } else {
      this.startCamAnim(pos, target);
    }
    this.needsRender = true;
  }

  /** Drop any drag inertia so scripted camera moves land exactly where they should. */
  settleControls() {
    const damping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = damping;
  }

  /** Ease the camera and its target to a new pose. */
  startCamAnim(toP, toT) {
    this.settleControls();
    this.camAnim = { fromP: this.camera.position.clone(), fromT: this.controls.target.clone(), toP: toP.clone(), toT: toT.clone(), t: 0, start: performance.now() };
    this.controls.enableDamping = false;
    this.needsRender = true;
  }

  stepCamera(dt) {
    const a = this.camAnim;
    // wall-clock timing, so slow frames don't stretch the move
    a.t = dt >= 1 ? 1 : Math.min(1, (performance.now() - a.start) / 550);
    const k = a.t * a.t * (3 - 2 * a.t);
    this.camera.position.lerpVectors(a.fromP, a.toP, k);
    this.controls.target.lerpVectors(a.fromT, a.toT, k);
    if (a.t >= 1) {
      this.camAnim = null;
      this.controls.enableDamping = true;
    }
    this.needsRender = true;
  }

  speak(text) {
    const rate = 0.075;
    this.speech = { text: String(text).slice(0, 2000), t0: this.clock.elapsedTime, rate };
    return Math.round(this.speech.text.length * rate * 1000);
  }

  tick(dtOverride) {
    const dt = dtOverride ?? 0.016;
    const changed = this.update(dt);
    if (changed || this.needsRender) {
      this.syncHairLights();
      this.render();
    }
  }
}

function solve4(A, b) {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 4; c += 1) {
    let piv = c;
    for (let r = c + 1; r < 4; r += 1) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c] || 1e-12;
    for (let k = c; k < 5; k += 1) M[c][k] /= d;
    for (let r = 0; r < 4; r += 1) {
      if (r === c) continue;
      const f = M[r][c];
      for (let k = c; k < 5; k += 1) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r) => r[4]);
}

function mulberryLocal(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
