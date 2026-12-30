// Geometry engine: 20 2D & 3D shapes with formulas, exact/numeric results, and draw specs.
import { MathError, roundNum, fmtNum } from './utils.js';

const PI = Math.PI;

function needPos(dims, ...names) {
  return names.map((n) => {
    if (dims == null || dims[n] == null || dims[n] === '') {
      throw new MathError(`Missing dimension '${n}'.`);
    }
    const v = Number(dims[n]);
    if (!Number.isFinite(v)) throw new MathError(`Dimension '${n}' must be a finite number.`);
    if (v <= 0) throw new MathError(`Dimension '${n}' must be positive.`);
    return v;
  });
}

function m(label, formula_latex, value, unit, result_latex) {
  const val = roundNum(value, 6);
  return {
    label,
    formula_latex,
    result_latex: result_latex || fmtNum(val, 4),
    value: val,
    unit,
  };
}

function piLatex(coeff) {
  const r = roundNum(coeff, 4);
  if (r === 1) return '\\pi';
  if (r === -1) return '-\\pi';
  return `${r}\\pi`;
}

export const SHAPES = {
  rectangle: {
    name: 'Rectangle', dim: '2D',
    params: [{ name: 'width', label: 'Width (w)', def: 6 }, { name: 'height', label: 'Height (h)', def: 4 }],
    fn(d) {
      const [w, h] = needPos(d, 'width', 'height');
      return {
        measurements: [
          m('Area', 'A = w \\times h', w * h, 'unit²'),
          m('Perimeter', 'P = 2(w + h)', 2 * (w + h), 'unit'),
          m('Diagonal', 'd = \\sqrt{w^{2} + h^{2}}', Math.hypot(w, h), 'unit'),
        ],
        draw: { kind: 'rectangle', width: w, height: h },
      };
    },
  },
  square: {
    name: 'Square', dim: '2D',
    params: [{ name: 'side', label: 'Side (s)', def: 5 }],
    fn(d) {
      const [s] = needPos(d, 'side');
      return {
        measurements: [
          m('Area', 'A = s^{2}', s * s, 'unit²'),
          m('Perimeter', 'P = 4s', 4 * s, 'unit'),
          m('Diagonal', 'd = s\\sqrt{2}', s * Math.SQRT2, 'unit', `${fmtNum(s)}\\sqrt{2}`),
        ],
        draw: { kind: 'rectangle', width: s, height: s },
      };
    },
  },
  triangle: {
    name: 'Triangle', dim: '2D',
    params: [{ name: 'base', label: 'Base (b)', def: 8 }, { name: 'height', label: 'Height (h)', def: 5 }],
    fn(d) {
      const [b, h] = needPos(d, 'base', 'height');
      return {
        measurements: [
          m('Area', 'A = \\tfrac{1}{2}\\, b \\times h', 0.5 * b * h, 'unit²'),
        ],
        draw: { kind: 'triangle', base: b, height: h },
      };
    },
  },
  circle: {
    name: 'Circle', dim: '2D',
    params: [{ name: 'radius', label: 'Radius (r)', def: 5 }],
    fn(d) {
      const [r] = needPos(d, 'radius');
      return {
        measurements: [
          m('Area', 'A = \\pi r^{2}', PI * r * r, 'unit²', piLatex(r * r)),
          m('Circumference', 'C = 2\\pi r', 2 * PI * r, 'unit', piLatex(2 * r)),
          m('Diameter', 'D = 2r', 2 * r, 'unit'),
        ],
        draw: { kind: 'circle', radius: r },
      };
    },
  },
  parallelogram: {
    name: 'Parallelogram', dim: '2D',
    params: [{ name: 'base', label: 'Base (b)', def: 7 }, { name: 'height', label: 'Height (h)', def: 4 }],
    fn(d) {
      const [b, h] = needPos(d, 'base', 'height');
      return {
        measurements: [m('Area', 'A = b \\times h', b * h, 'unit²')],
        draw: { kind: 'parallelogram', base: b, height: h },
      };
    },
  },
  trapezoid: {
    name: 'Trapezoid', dim: '2D',
    params: [
      { name: 'a', label: 'Top side (a)', def: 4 },
      { name: 'b', label: 'Bottom side (b)', def: 8 },
      { name: 'height', label: 'Height (h)', def: 5 },
    ],
    fn(d) {
      const [a, b, h] = needPos(d, 'a', 'b', 'height');
      return {
        measurements: [m('Area', 'A = \\tfrac{1}{2}(a + b)h', 0.5 * (a + b) * h, 'unit²')],
        draw: { kind: 'trapezoid', a, b, height: h },
      };
    },
  },
  regular_polygon: {
    name: 'Regular polygon', dim: '2D',
    params: [{ name: 'n', label: 'Number of sides (n)', def: 6 }, { name: 'side', label: 'Side (s)', def: 4 }],
    fn(d) {
      const [nRaw, s] = needPos(d, 'n', 'side');
      const n = Math.round(nRaw);
      if (n < 3 || n > 100) throw new MathError('Number of sides (n) must be an integer between 3 and 100.');
      const area = (n * s * s) / (4 * Math.tan(PI / n));
      const interior = ((n - 2) * 180) / n;
      return {
        measurements: [
          m('Area', 'A = \\dfrac{n s^{2}}{4\\tan(\\pi/n)}', area, 'unit²'),
          m('Perimeter', 'P = n s', n * s, 'unit'),
          m('Interior angle', '\\theta = \\dfrac{(n-2)\\cdot 180^\\circ}{n}', interior, '°'),
        ],
        draw: { kind: 'regular_polygon', n, side: s },
      };
    },
  },
  rhombus: {
    name: 'Rhombus', dim: '2D',
    params: [{ name: 'p', label: 'Diagonal 1 (p)', def: 8 }, { name: 'q', label: 'Diagonal 2 (q)', def: 6 }],
    fn(d) {
      const [p, q] = needPos(d, 'p', 'q');
      const side = Math.hypot(p / 2, q / 2);
      return {
        measurements: [
          m('Area', 'A = \\tfrac{1}{2} p q', 0.5 * p * q, 'unit²'),
          m('Side', 's = \\tfrac{1}{2}\\sqrt{p^{2} + q^{2}}', side, 'unit'),
          m('Perimeter', 'P = 4s', 4 * side, 'unit'),
        ],
        draw: { kind: 'rhombus', p, q },
      };
    },
  },
  ellipse: {
    name: 'Ellipse', dim: '2D',
    params: [{ name: 'a', label: 'Semi-major axis (a)', def: 6 }, { name: 'b', label: 'Semi-minor axis (b)', def: 4 }],
    fn(d) {
      const [a, b] = needPos(d, 'a', 'b');
      // Ramanujan approximation for perimeter
      const h = ((a - b) ** 2) / ((a + b) ** 2);
      const perim = PI * (a + b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
      const ecc = Math.sqrt(1 - (Math.min(a, b) ** 2) / (Math.max(a, b) ** 2));
      return {
        measurements: [
          m('Area', 'A = \\pi a b', PI * a * b, 'unit²', piLatex(a * b)),
          m('Perimeter (approx)', 'P \\approx \\pi(a+b)\\left(1 + \\tfrac{3h}{10+\\sqrt{4-3h}}\\right)', perim, 'unit'),
          m('Eccentricity', 'e = \\sqrt{1 - b^{2}/a^{2}}', ecc, ''),
        ],
        draw: { kind: 'ellipse', a, b },
      };
    },
  },
  sector: {
    name: 'Circular sector', dim: '2D',
    params: [{ name: 'radius', label: 'Radius (r)', def: 5 }, { name: 'angle_deg', label: 'Angle (°)', def: 60 }],
    fn(d) {
      const [r, deg] = needPos(d, 'radius', 'angle_deg');
      if (deg > 360) throw new MathError('Angle must be at most 360°.');
      const rad = (deg * PI) / 180;
      return {
        measurements: [
          m('Area', 'A = \\tfrac{1}{2} r^{2} \\theta', 0.5 * r * r * rad, 'unit²'),
          m('Arc length', 'L = r \\theta', r * rad, 'unit'),
          m('Perimeter', 'P = 2r + L', 2 * r + r * rad, 'unit'),
        ],
        draw: { kind: 'sector', radius: r, angle_deg: deg },
      };
    },
  },
  annulus: {
    name: 'Annulus (ring)', dim: '2D',
    params: [{ name: 'outer_radius', label: 'Outer radius (R)', def: 6 }, { name: 'inner_radius', label: 'Inner radius (r)', def: 3 }],
    fn(d) {
      const [R, r] = needPos(d, 'outer_radius', 'inner_radius');
      if (r >= R) throw new MathError('Outer radius (R) must be greater than inner radius (r).');
      return {
        measurements: [
          m('Area', 'A = \\pi(R^{2} - r^{2})', PI * (R * R - r * r), 'unit²', piLatex(R * R - r * r)),
          m('Width', 'w = R - r', R - r, 'unit'),
          m('Outer circumference', 'C_R = 2\\pi R', 2 * PI * R, 'unit', piLatex(2 * R)),
        ],
        draw: { kind: 'annulus', outer_radius: R, inner_radius: r },
      };
    },
  },
  cube: {
    name: 'Cube', dim: '3D',
    params: [{ name: 'side', label: 'Side (s)', def: 4 }],
    fn(d) {
      const [s] = needPos(d, 'side');
      return {
        measurements: [
          m('Volume', 'V = s^{3}', s ** 3, 'unit³'),
          m('Surface area', 'S = 6s^{2}', 6 * s * s, 'unit²'),
          m('Space diagonal', 'd = s\\sqrt{3}', s * Math.sqrt(3), 'unit', `${fmtNum(s)}\\sqrt{3}`),
        ],
        draw: { kind: 'cuboid', length: s, width: s, height: s },
      };
    },
  },
  cuboid: {
    name: 'Cuboid', dim: '3D',
    params: [
      { name: 'length', label: 'Length (l)', def: 5 },
      { name: 'width', label: 'Width (w)', def: 3 },
      { name: 'height', label: 'Height (h)', def: 2 },
    ],
    fn(d) {
      const [l, w, h] = needPos(d, 'length', 'width', 'height');
      return {
        measurements: [
          m('Volume', 'V = l \\times w \\times h', l * w * h, 'unit³'),
          m('Surface area', 'S = 2(lw + lh + wh)', 2 * (l * w + l * h + w * h), 'unit²'),
          m('Space diagonal', 'd = \\sqrt{l^{2} + w^{2} + h^{2}}', Math.hypot(l, w, h), 'unit'),
        ],
        draw: { kind: 'cuboid', length: l, width: w, height: h },
      };
    },
  },
  sphere: {
    name: 'Sphere', dim: '3D',
    params: [{ name: 'radius', label: 'Radius (r)', def: 4 }],
    fn(d) {
      const [r] = needPos(d, 'radius');
      return {
        measurements: [
          m('Volume', 'V = \\tfrac{4}{3}\\pi r^{3}', (4 / 3) * PI * r ** 3, 'unit³', piLatex((4 / 3) * r ** 3)),
          m('Surface area', 'S = 4\\pi r^{2}', 4 * PI * r * r, 'unit²', piLatex(4 * r * r)),
        ],
        draw: { kind: 'sphere', radius: r },
      };
    },
  },
  cylinder: {
    name: 'Cylinder', dim: '3D',
    params: [{ name: 'radius', label: 'Radius (r)', def: 3 }, { name: 'height', label: 'Height (h)', def: 6 }],
    fn(d) {
      const [r, h] = needPos(d, 'radius', 'height');
      return {
        measurements: [
          m('Volume', 'V = \\pi r^{2} h', PI * r * r * h, 'unit³', piLatex(r * r * h)),
          m('Surface area', 'S = 2\\pi r(r + h)', 2 * PI * r * (r + h), 'unit²', piLatex(2 * r * (r + h))),
          m('Lateral area', 'L = 2\\pi r h', 2 * PI * r * h, 'unit²', piLatex(2 * r * h)),
        ],
        draw: { kind: 'cylinder', radius: r, height: h },
      };
    },
  },
  cone: {
    name: 'Cone', dim: '3D',
    params: [{ name: 'radius', label: 'Radius (r)', def: 3 }, { name: 'height', label: 'Height (h)', def: 5 }],
    fn(d) {
      const [r, h] = needPos(d, 'radius', 'height');
      const slant = Math.hypot(r, h);
      return {
        measurements: [
          m('Volume', 'V = \\tfrac{1}{3}\\pi r^{2} h', (1 / 3) * PI * r * r * h, 'unit³', piLatex((1 / 3) * r * r * h)),
          m('Slant height', 'l = \\sqrt{r^{2} + h^{2}}', slant, 'unit'),
          m('Surface area', 'S = \\pi r(r + l)', PI * r * (r + slant), 'unit²'),
        ],
        draw: { kind: 'cone', radius: r, height: h },
      };
    },
  },
  pyramid: {
    name: 'Square pyramid', dim: '3D',
    params: [{ name: 'base_side', label: 'Base side (b)', def: 4 }, { name: 'height', label: 'Height (h)', def: 5 }],
    fn(d) {
      const [b, h] = needPos(d, 'base_side', 'height');
      const slant = Math.hypot(b / 2, h);
      return {
        measurements: [
          m('Volume', 'V = \\tfrac{1}{3} b^{2} h', (1 / 3) * b * b * h, 'unit³'),
          m('Slant height', 'l = \\sqrt{(b/2)^{2} + h^{2}}', slant, 'unit'),
          m('Surface area', 'S = b^{2} + 2 b l', b * b + 2 * b * slant, 'unit²'),
        ],
        draw: { kind: 'pyramid', base_side: b, height: h },
      };
    },
  },
  triangular_prism: {
    name: 'Triangular prism', dim: '3D',
    params: [
      { name: 'base', label: 'Base (b)', def: 4 },
      { name: 'height_tri', label: 'Triangle height (h)', def: 3 },
      { name: 'length', label: 'Length (ℓ)', def: 7 },
    ],
    fn(d) {
      const [b, ht, len] = needPos(d, 'base', 'height_tri', 'length');
      const side = Math.hypot(b / 2, ht);
      const area = 0.5 * b * ht;
      return {
        measurements: [
          m('Volume', 'V = \\tfrac{1}{2} b h \\ell', area * len, 'unit³'),
          m('Surface area (isosceles)', 'S = bh + (b + 2\\sqrt{(b/2)^{2}+h^{2}})\\ell', 2 * area + (b + 2 * side) * len, 'unit²'),
        ],
        draw: { kind: 'triangular_prism', base: b, height_tri: ht, length: len },
      };
    },
  },
  hemisphere: {
    name: 'Hemisphere', dim: '3D',
    params: [{ name: 'radius', label: 'Radius (r)', def: 4 }],
    fn(d) {
      const [r] = needPos(d, 'radius');
      return {
        measurements: [
          m('Volume', 'V = \\tfrac{2}{3}\\pi r^{3}', (2 / 3) * PI * r ** 3, 'unit³', piLatex((2 / 3) * r ** 3)),
          m('Surface area', 'S = 3\\pi r^{2}', 3 * PI * r * r, 'unit²', piLatex(3 * r * r)),
        ],
        draw: { kind: 'hemisphere', radius: r },
      };
    },
  },
  tetrahedron: {
    name: 'Tetrahedron', dim: '3D',
    params: [{ name: 'edge', label: 'Edge (e)', def: 4 }],
    fn(d) {
      const [e] = needPos(d, 'edge');
      return {
        measurements: [
          m('Volume', 'V = \\dfrac{e^{3}}{6\\sqrt{2}}', (e ** 3) / (6 * Math.SQRT2), 'unit³'),
          m('Surface area', 'S = \\sqrt{3}\\, e^{2}', Math.sqrt(3) * e * e, 'unit²', `${fmtNum(e * e)}\\sqrt{3}`),
        ],
        draw: { kind: 'tetrahedron', edge: e },
      };
    },
  },
};

export function listShapes() {
  return Object.entries(SHAPES).map(([key, meta]) => ({
    key, name: meta.name, dim: meta.dim, params: meta.params,
  }));
}

export function computeGeometry(shape, dimensions) {
  const key = String(shape || '').trim().toLowerCase();
  const meta = SHAPES[key];
  if (!meta) throw new MathError(`Unknown shape '${shape}'.`);
  const { measurements, draw } = meta.fn(dimensions || {});
  return { shape: key, name: meta.name, dim: meta.dim, measurements, draw };
}

const api = { SHAPES, listShapes, computeGeometry };
globalThis.MathGeometry = api;
export default api;
