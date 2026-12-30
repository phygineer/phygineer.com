// Trigonometry: unit circle & general triangle solver (SSS, SAS, ASA/AAS, SSA).
import { MathError, roundNum } from './utils.js';

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const clamp = (v) => Math.max(-1, Math.min(1, v));

const EXACT_ANGLES = {
  0: ['1', '0', '0'],
  30: ['\\frac{\\sqrt{3}}{2}', '\\frac{1}{2}', '\\frac{\\sqrt{3}}{3}'],
  45: ['\\frac{\\sqrt{2}}{2}', '\\frac{\\sqrt{2}}{2}', '1'],
  60: ['\\frac{1}{2}', '\\frac{\\sqrt{3}}{2}', '\\sqrt{3}'],
  90: ['0', '1', '\\text{undefined}'],
  120: ['-\\frac{1}{2}', '\\frac{\\sqrt{3}}{2}', '-\\sqrt{3}'],
  135: ['-\\frac{\\sqrt{2}}{2}', '\\frac{\\sqrt{2}}{2}', '-1'],
  150: ['-\\frac{\\sqrt{3}}{2}', '\\frac{1}{2}', '-\\frac{\\sqrt{3}}{3}'],
  180: ['-1', '0', '0'],
  210: ['-\\frac{\\sqrt{3}}{2}', '-\\frac{1}{2}', '\\frac{\\sqrt{3}}{3}'],
  225: ['-\\frac{\\sqrt{2}}{2}', '-\\frac{\\sqrt{2}}{2}', '1'],
  240: ['-\\frac{1}{2}', '-\\frac{\\sqrt{3}}{2}', '\\sqrt{3}'],
  270: ['0', '-1', '\\text{undefined}'],
  300: ['\\frac{1}{2}', '-\\frac{\\sqrt{3}}{2}', '-\\sqrt{3}'],
  315: ['\\frac{\\sqrt{2}}{2}', '-\\frac{\\sqrt{2}}{2}', '-1'],
  330: ['\\frac{\\sqrt{3}}{2}', '-\\frac{1}{2}', '-\\frac{\\sqrt{3}}{3}'],
};

export function unitCircle(angleDeg) {
  const deg = Number(angleDeg);
  if (!Number.isFinite(deg)) throw new MathError('Angle must be a finite number.');
  const norm = ((deg % 360) + 360) % 360;
  const rad = norm * DEG;
  const x = Math.cos(rad);
  const y = Math.sin(rad);
  const tanVal = Math.abs(x) > 1e-9 ? Math.tan(rad) : null;
  const exact = EXACT_ANGLES[Math.round(norm)] && Math.abs(norm - Math.round(norm)) < 1e-9
    ? EXACT_ANGLES[Math.round(norm)] : null;
  const pointLatex = exact
    ? `(\\cos ${roundNum(norm, 2)}^\\circ,\\ \\sin ${roundNum(norm, 2)}^\\circ) = \\left(${exact[0]},\\ ${exact[1]}\\right)`
    : `(\\cos ${roundNum(norm, 2)}^\\circ,\\ \\sin ${roundNum(norm, 2)}^\\circ) = (${x.toFixed(4)},\\ ${y.toFixed(4)})`;

  return {
    angle_deg: roundNum(norm, 4),
    angle_rad: roundNum(rad, 6),
    cos: roundNum(x, 6),
    sin: roundNum(y, 6),
    tan: tanVal !== null ? roundNum(tanVal, 6) : null,
    exact: exact ? { cos: exact[0], sin: exact[1], tan: exact[2] } : null,
    point_latex: pointLatex,
    draw: { kind: 'unit_circle', angle_deg: norm },
  };
}

export function solveTriangle({ a, b, c, A, B, C } = {}) {
  const sideKeys = ['a', 'b', 'c'];
  const angleKeys = ['A', 'B', 'C'];
  const sides = {};
  const angles = {};
  for (const [k, v] of [['a', a], ['b', b], ['c', c]]) {
    if (v != null && v !== '') sides[k] = Number(v);
  }
  for (const [k, v] of [['A', A], ['B', B], ['C', C]]) {
    if (v != null && v !== '') angles[k] = Number(v);
  }

  const sCount = Object.keys(sides).length;
  const aCount = Object.keys(angles).length;
  if (sCount + aCount !== 3) {
    throw new MathError('Provide exactly 3 known values (sides and/or angles) to solve a triangle.');
  }
  if (sCount === 0) {
    throw new MathError("At least one side length is required — angles alone don't fix a triangle's size.");
  }
  for (const [k, v] of [...Object.entries(sides), ...Object.entries(angles)]) {
    if (!Number.isFinite(v) || v <= 0) throw new MathError(`'${k}' must be a positive finite number.`);
  }
  for (const v of Object.values(angles)) {
    if (v >= 180) throw new MathError('Angles must be less than 180°.');
  }

  const warnings = [];

  if (sCount === 3) {
    const { a: sa, b: sb, c: sc } = sides;
    if (sa + sb <= sc || sa + sc <= sb || sb + sc <= sa) {
      throw new MathError("These three side lengths don't form a valid triangle (triangle inequality).");
    }
    angles.A = Math.acos(clamp((sb * sb + sc * sc - sa * sa) / (2 * sb * sc))) * RAD;
    angles.B = Math.acos(clamp((sa * sa + sc * sc - sb * sb) / (2 * sa * sc))) * RAD;
    angles.C = 180 - angles.A - angles.B;
  } else if (aCount === 2) {
    const missing = angleKeys.find((k) => angles[k] == null);
    const sum = Object.values(angles).reduce((p, v) => p + v, 0);
    if (sum >= 180) throw new MathError('The two given angles sum to 180° or more.');
    angles[missing] = 180 - sum;
    const sk = Object.keys(sides)[0];
    const ratio = sides[sk] / Math.sin(angles[sk.toUpperCase()] * DEG);
    for (const k of sideKeys) {
      if (sides[k] == null) sides[k] = ratio * Math.sin(angles[k.toUpperCase()] * DEG);
    }
  } else {
    // 2 sides + 1 angle
    const ak = Object.keys(angles)[0];
    const av = angles[ak];
    const oppKey = ak.toLowerCase();
    const otherSides = sideKeys.filter((k) => k !== oppKey);
    if (sides[otherSides[0]] != null && sides[otherSides[1]] != null) {
      // SAS
      const s1 = sides[otherSides[0]], s2 = sides[otherSides[1]];
      const third = Math.sqrt(s1 * s1 + s2 * s2 - 2 * s1 * s2 * Math.cos(av * DEG));
      sides[oppKey] = third;
      for (const k of angleKeys) {
        if (k === ak) continue;
        const o = sideKeys.filter((x) => x !== k.toLowerCase());
        const oa = sides[o[0]], ob = sides[o[1]], oc = sides[k.toLowerCase()];
        angles[k] = Math.acos(clamp((oa * oa + ob * ob - oc * oc) / (2 * oa * ob))) * RAD;
      }
    } else {
      // SSA (ambiguous case)
      const oppSide = sides[oppKey];
      const adjKey = Object.keys(sides).find((k) => k !== oppKey);
      const adjSide = sides[adjKey];
      const sinAdj = (adjSide * Math.sin(av * DEG)) / oppSide;
      if (sinAdj > 1 + 1e-9) throw new MathError('No triangle exists with these SSA measurements.');
      const adjAngle = Math.asin(clamp(sinAdj)) * RAD;
      const adjAngleKey = adjKey.toUpperCase();
      const remAngleKey = angleKeys.find((k) => k !== ak && k !== adjAngleKey);
      if (av + adjAngle >= 180) throw new MathError('No valid triangle exists with these SSA measurements.');
      if (oppSide < adjSide && sinAdj < 1 - 1e-6 && av < 90) {
        const altAdj = 180 - adjAngle;
        if (av + altAdj < 180) {
          warnings.push(`Ambiguous SSA case: a second obtuse triangle exists with ${adjAngleKey} = ${roundNum(altAdj, 2)}°. Showing the acute solution.`);
        }
      }
      angles[adjAngleKey] = adjAngle;
      angles[remAngleKey] = 180 - av - adjAngle;
      const remSideKey = remAngleKey.toLowerCase();
      sides[remSideKey] = (oppSide * Math.sin(angles[remAngleKey] * DEG)) / Math.sin(av * DEG);
    }
  }

  const perimeter = sides.a + sides.b + sides.c;
  const s = perimeter / 2;
  const area = Math.sqrt(Math.max(0, s * (s - sides.a) * (s - sides.b) * (s - sides.c)));

  const rSides = { a: roundNum(sides.a, 4), b: roundNum(sides.b, 4), c: roundNum(sides.c, 4) };
  const rAngles = { A: roundNum(angles.A, 4), B: roundNum(angles.B, 4), C: roundNum(angles.C, 4) };

  return {
    sides: rSides,
    angles: rAngles,
    perimeter: roundNum(perimeter, 4),
    area: roundNum(area, 4),
    warnings,
    draw: { kind: 'triangle_solved', sides: rSides, angles: rAngles },
  };
}

const api = { unitCircle, solveTriangle };
globalThis.MathTrig = api;
export default api;
