// Atomic Clock Simulator engine: data with sources, and the formulas. No page code here.
// Every number that comes from outside carries a source id (see SOURCES).

export const SOURCES = {
  cipm2021: { label: 'CIPM recommended frequencies, 2021 update (Margolis et al.)', url: 'https://arxiv.org/abs/2401.14537' },
  si: { label: 'SI definition of the second (cesium-133, exact)', url: 'https://www.bipm.org/en/si-base-units/second' },
  hmaser: { label: 'Hydrogen hyperfine measurement and proton structure (arXiv:0910.4747)', url: 'https://arxiv.org/abs/0910.4747' },
  bbr: { label: 'Safronova et al., blackbody shifts at 300 K, Table I (IEEE 2011)', url: 'https://mariannasafronova.com/wp-content/uploads/2022/12/IEEE2011-paper.pdf' },
  csbbr: { label: 'Angstmann, Dzuba, Flambaum: Cs blackbody shift theory (physics/0606249)', url: 'https://arxiv.org/abs/physics/0606249' },
  csbbrMeas: { label: 'Levi et al.: Cs blackbody shift measured in a fountain (physics/0310051)', url: 'https://arxiv.org/abs/physics/0310051' },
  ptbfountain: { label: 'PTB cesium fountains CSF1 and CSF2 (arXiv:1809.03362)', url: 'https://arxiv.org/abs/1809.03362' },
  ptbsr: { label: 'PTB strontium lattice clock budget (arXiv:2005.10857)', url: 'https://arxiv.org/abs/2005.10857' },
  jila: { label: 'JILA: clock with 8 × 10^-19 systematic uncertainty (2024)', url: 'https://jila.colorado.edu/bibcite/reference/13464' },
  manybody: { label: 'Safronova, Johnson, Derevianko: alkali many-body calculations (physics/9906044)', url: 'https://arxiv.org/abs/physics/9906044' },
  nistcs: { label: 'NIST Handbook of Basic Atomic Spectroscopic Data: cesium', url: 'https://physics.nist.gov/PhysRefData/Handbook/Tables/cesiumtable1_a.htm' },
  nistrb: { label: 'NIST Handbook of Basic Atomic Spectroscopic Data: rubidium', url: 'https://pml.nist.gov/PhysRefData/Handbook/Tables/rubidiumtable1_a.htm' },
  iaeacs: { label: 'IAEA nuclear moments table: cesium-133', url: 'https://www-nds.iaea.org/nuclearmoments/isotope_measurement_results.php?A=133&Z=55' },
  codata: { label: 'CODATA 2018 recommended values of the fundamental constants', url: 'https://physics.nist.gov/cuu/Constants/' },
  example: { label: 'Example setting chosen for this simulator, not a particular lab', url: '' },
  computed: { label: 'Computed by this simulator from the formula shown', url: '' },
};

// Fundamental constants (CODATA 2018).
export const C = 299792458;            // m/s, exact
export const G0 = 9.80665;             // m/s², standard gravity
export const KB = 1.380649e-23;        // J/K, exact
export const AMU = 1.66053906660e-27;  // kg
export const ALPHA = 7.2973525693e-3;
export const RYD_HZ = 3.2898419602508e15; // R∞·c in Hz
export const RYD_CM = 109737.31568160;    // R∞ in 1/cm
export const ME_MP = 5.44617021487e-4;
export const MU_P = 2.79284734463;        // proton moment in nuclear magnetons
export const A_E = 1.15965218128e-3;      // electron anomalous moment

// Example operating settings by kind: gap T (s), atoms N, cycle Tc (s), extra oscillator noise at 1 s.
export const KIND_DEFAULTS = {
  maser: { T: 0.5, N: 1e6, Tc: 1.2, lo: 0 },
  fountain: { T: 0.5, N: 1e6, Tc: 1.2, lo: 0 },
  lattice: { T: 0.5, N: 3000, Tc: 1.5, lo: 1e-16 },
  ion: { T: 0.15, N: 1, Tc: 0.3, lo: 0 },
};

// nu: tick rate in Hz (string keeps every digit for display), u: relative uncertainty of that value,
// bbr: fractional blackbody shift at 300 K (null when not in the source), mass: mass number.
export const ATOMS = [
  { id: 'h', name: 'Hydrogen', sym: '¹H', kind: 'maser', band: 'microwave', nu: '1420405751.7667', u: 6.3e-13, src: 'hmaser', bbr: null, mass: 1,
    line: 'Ground-state hyperfine flip (the 21 cm line)', note: 'Hydrogen masers are the steadiest clocks over hours to days, but drift over longer times. The maser is an oscillator rather than an atom-counting clock, so the stability numbers here are an approximation.' },
  { id: 'rb87', name: 'Rubidium-87', sym: '⁸⁷Rb', kind: 'fountain', band: 'microwave', nu: '6834682610.9043126', u: 3.4e-16, src: 'cipm2021', bbr: -1.25e-14, mass: 87,
    line: 'Ground-state hyperfine flip, F=1 to F=2', note: 'A secondary representation of the second. Rubidium cells are the cheap clocks inside phone towers and GPS satellites; rubidium fountains are lab grade.' },
  { id: 'cs133', name: 'Cesium-133', sym: '¹³³Cs', kind: 'fountain', band: 'microwave', nu: '9192631770', u: 0, src: 'si', bbr: -1.70e-14, bbrEps: 0.014, bbrSrc: 'csbbr', mass: 133,
    line: 'Ground-state hyperfine flip, F=3 to F=4', note: 'Defines the second: exactly 9 192 631 770 ticks. A fountain tosses laser-cooled atoms up and lets them fall back through one microwave cavity, which gives about half a second between the two probes.' },
  { id: 'ca40p', name: 'Calcium-40 ion', sym: '⁴⁰Ca⁺', kind: 'ion', band: 'optical', nu: '411042129776400.4', u: 1.8e-15, src: 'cipm2021', bbr: 9.2e-16, mass: 40,
    line: '4s to 3d₅/₂ quadrupole line', note: 'One trapped ion, probed by a laser. Ion clocks hold a single atom almost perfectly still in empty space.' },
  { id: 'sr87', name: 'Strontium-87', sym: '⁸⁷Sr', kind: 'lattice', band: 'optical', nu: '429228004229872.99', u: 1.9e-16, src: 'cipm2021', bbr: -5.5e-15, mass: 87,
    line: '¹S₀ to ³P₀ doubly forbidden line', note: 'Thousands of atoms held in a lattice of laser light tuned so the trap does not shift the tick (the magic wavelength). JILA has reached 8 × 10⁻¹⁹ systematic uncertainty with strontium.' },
  { id: 'sr88', name: 'Strontium-88', sym: '⁸⁸Sr', kind: 'lattice', band: 'optical', nu: '429228066418007.01', u: 2.0e-16, src: 'cipm2021', bbr: -5.5e-15, mass: 88,
    line: '¹S₀ to ³P₀ (opened with a magnetic field)', note: 'The bosonic isotope. Its clock line is strictly forbidden, so a magnetic field is applied to open it a little.' },
  { id: 'sr88p', name: 'Strontium-88 ion', sym: '⁸⁸Sr⁺', kind: 'ion', band: 'optical', nu: '444779044095486.3', u: 1.3e-15, src: 'cipm2021', bbr: 5.6e-16, mass: 88,
    line: '5s to 4d₅/₂ quadrupole line', note: 'A single-ion clock run at NPL and NRC.' },
  { id: 'yb171', name: 'Ytterbium-171', sym: '¹⁷¹Yb', kind: 'lattice', band: 'optical', nu: '518295836590863.63', u: 1.9e-16, src: 'cipm2021', bbr: -2.6e-15, mass: 171,
    line: '¹S₀ to ³P₀ doubly forbidden line', note: 'A lattice clock like strontium, run at NIST, RIKEN, INRIM and KRISS.' },
  { id: 'yb171pE3', name: 'Ytterbium-171 ion (octupole)', sym: '¹⁷¹Yb⁺ E3', kind: 'ion', band: 'optical', nu: '642121496772645.12', u: 1.9e-16, src: 'cipm2021', bbr: -2.5e-16, mass: 171,
    line: '6s to 4f¹³6s² ²F₇/₂ octupole line', note: 'The upper level lives for years, so the line is extremely narrow. PTB runs this clock.' },
  { id: 'yb171pE2', name: 'Ytterbium-171 ion (quadrupole)', sym: '¹⁷¹Yb⁺ E2', kind: 'ion', band: 'optical', nu: '688358979309308.24', u: 2.0e-16, src: 'cipm2021', bbr: -5.1e-16, mass: 171,
    line: '6s to 5d ²D₃/₂ quadrupole line', note: 'The same ion as the octupole clock, on a different line.' },
  { id: 'hg199p', name: 'Mercury-199 ion', sym: '¹⁹⁹Hg⁺', kind: 'ion', band: 'optical', nu: '1064721609899146.96', u: 2.2e-16, src: 'cipm2021', bbr: null, mass: 199,
    line: '5d¹⁰6s to 5d⁹6s² ²D₅/₂ quadrupole line', note: 'One of the first optical clocks to beat cesium (NIST).' },
  { id: 'al27p', name: 'Aluminum-27 ion', sym: '²⁷Al⁺', kind: 'ion', band: 'optical', nu: '1121015393207859.16', u: 1.9e-16, src: 'cipm2021', bbr: -3.8e-18, mass: 27,
    line: '¹S₀ to ³P₀ line', note: 'Barely feels heat: its blackbody shift is the smallest in this list. It is read out through a partner ion (quantum logic).' },
  { id: 'hg199', name: 'Mercury-199', sym: '¹⁹⁹Hg', kind: 'lattice', band: 'optical', nu: '1128575290808154.32', u: 2.4e-16, src: 'cipm2021', bbr: -1.6e-16, mass: 199,
    line: '¹S₀ to ³P₀ doubly forbidden line', note: 'A lattice clock with a small blackbody shift, run at SYRTE and Tokyo.' },
  { id: 'in115p', name: 'Indium-115 ion', sym: '¹¹⁵In⁺', kind: 'ion', band: 'optical', nu: '1267402452901041.3', u: 4.3e-15, src: 'cipm2021', bbr: -1.36e-17, mass: 115,
    line: '¹S₀ to ³P₀ line', note: 'Highest tick rate in this list.' },
];

export function nu0(atom) { return Number(atom.nu); }

/** Ramsey fringe: chance an atom ends up flipped, for detuning d (Hz) and gap T (s). Ideal short pulses. */
export function ramsey(d, T) { return 0.5 * (1 + Math.cos(2 * Math.PI * d * T)); }

/** Atom-counting (quantum projection noise) limit: σ(τ) ≈ 1/(2π ν0 T) · √(Tc/(N τ)). */
export function sigmaQPN(nu, T, N, Tc, tau) { return (1 / (2 * Math.PI * nu * T)) * Math.sqrt(Tc / (N * tau)); }

/** Total white-noise stability: atom counting plus the oscillator's own noise, both falling as 1/√τ. */
export function sigmaTotal(nu, p, tau) {
  const q = sigmaQPN(nu, p.T, p.N, p.Tc, 1);
  return Math.sqrt(q * q + p.lo * p.lo) / Math.sqrt(tau);
}

/** Gravitational shift relative to the geoid: g·h/c². */
export function shiftGravity(h) { return (G0 * h) / (C * C); }

/** Mean-square speed of atoms at temperature Tk (K) and mass number A. */
export function v2(Tk, A) { return (3 * KB * Tk) / (A * AMU); }

/** Time dilation from motion: −⟨v²⟩/(2c²). */
export function shiftMotion(Tk, A) { return -v2(Tk, A) / (2 * C * C); }

/** Blackbody shift: β(T/300)⁴[1 + ε(T/300)²]. Returns null when β is unknown. */
export function shiftBBR(atom, Troom) {
  if (atom.bbr == null) return null;
  const x = Troom / 300;
  return atom.bbr * x ** 4 * (1 + (atom.bbrEps || 0) * x * x);
}

export function shifts(atom, env) {
  const g = shiftGravity(env.h), m = shiftMotion(env.Tatom, atom.mass), b = shiftBBR(atom, env.Troom);
  return { gravity: g, motion: m, bbr: b, total: g + m + (b || 0) };
}

/** Hydrogen hyperfine in steps: Fermi energy (with reduced mass), then with the electron's anomalous moment. Hz. */
export function hydrogenTheory() {
  const fermi = (16 / 3) * ALPHA ** 2 * RYD_HZ * MU_P * ME_MP * (1 + ME_MP) ** -3;
  return { fermi, withAe: fermi * (1 + A_E) };
}

/** Casimir relativistic factor for an s₁/₂ electron. */
export function relFactor(Z) {
  const g = Math.sqrt(1 - (ALPHA * Z) ** 2);
  return 1 / (g * (4 * g * g - 1)) * 3;
}

/** Fermi–Segrè estimate of an alkali ground-state hyperfine splitting (Hz).
 *  A = (8/3) α² R∞c · (μI/I) · (me/mp) · Z·Za²/n*³ · F_rel ; splitting = A(I + ½); n* from the ionization energy. */
export function fermiSegre({ Z, ionCm, muI, I }) {
  const nstar = Math.sqrt(RYD_CM / ionCm);
  const A = (8 / 3) * ALPHA ** 2 * RYD_HZ * (muI / I) * ME_MP * Z / nstar ** 3 * relFactor(Z);
  return { nstar, rel: relFactor(Z), A, split: A * (I + 0.5) };
}

export const ALKALI = {
  rb87: { Z: 37, ionCm: 33690.81, muI: 2.7512, I: 1.5, src: ['nistrb'] },
  cs133: { Z: 55, ionCm: 31406.46769, muI: 2.5778, I: 3.5, src: ['nistcs', 'iaeacs'] },
};

/** Clock lock loop. state: { lo (Hz offset of the oscillator from the atom), rng }.
 *  One step = two half-cycles probing at ±1/(4T); returns the measured error and the new offset. */
export function lockStep(state, p, nu, rand) {
  const dm = 1 / (4 * p.T);
  const meas = (d) => {
    const P = ramsey(d, p.T);
    if (p.N >= 50) return Math.min(1, Math.max(0, P + gauss(rand) * Math.sqrt(P * (1 - P) / p.N)));
    let k = 0; for (let i = 0; i < p.N; i++) if (rand() < P) k++;
    return k / p.N;
  };
  // the oscillator wanders (random walk) and carries its own white noise
  state.lo += gauss(rand) * p.wander * nu;
  const white = gauss(rand) * p.lo * nu * Math.SQRT1_2 / Math.sqrt(p.Tc);
  const d = state.lo + white;
  const pPlus = meas(d + dm), pMinus = meas(d - dm);
  const err = (pMinus - pPlus) / (2 * Math.PI * p.T); // ≈ d in Hz near lock
  state.lo -= p.gain * err;
  return { pPlus, pMinus, err, y: (state.lo + white) / nu };
}

export function gauss(rand) {
  let u = 0; while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

export function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Overlapping Allan deviation of fractional-frequency samples y taken every tau0 seconds. */
export function allan(y, tau0) {
  const out = [];
  for (let m = 1; m <= Math.floor(y.length / 3); m *= 2) {
    const cum = [0]; for (const v of y) cum.push(cum[cum.length - 1] + v);
    let s = 0, n = 0;
    for (let i = 0; i + 2 * m <= y.length; i++) {
      const a = (cum[i + m] - cum[i]) / m, b = (cum[i + 2 * m] - cum[i + m]) / m;
      s += (b - a) ** 2; n++;
    }
    if (n > 0) out.push({ tau: m * tau0, sigma: Math.sqrt(s / (2 * n)) });
  }
  return out;
}

/** Seconds until two clocks with a fractional rate difference dy are 1 s apart. */
export function timeToOneSecond(dy) { return dy === 0 ? Infinity : 1 / Math.abs(dy); }

/** Seconds until random noise alone builds up 1 s of error, for white noise σ1 at 1 s: σ1·√t = 1. */
export function randomTimeToOneSecond(sigma1) { return sigma1 > 0 ? 1 / (sigma1 * sigma1) : Infinity; }

export const LIMITS = [
  { label: 'Fermi–Segrè formula, cesium', value: 4.5e-2, kind: 'theory', src: 'computed' },
  { label: 'Fermi formula, hydrogen', value: 1.1e-3, kind: 'theory', src: 'hmaser' },
  { label: 'Large many-body calculation, cesium hyperfine constant', value: 8.6e-3, kind: 'theory', src: 'manybody' },
  { label: 'Best hydrogen theory (QED, recoil, proton size)', value: 4e-6, kind: 'theory', src: 'hmaser' },
  { label: 'PTB cesium fountain CSF2, systematic', value: 1.71e-16, kind: 'clock', src: 'ptbfountain' },
  { label: 'PTB strontium lattice clock, systematic', value: 1.0e-17, kind: 'clock', src: 'ptbsr' },
  { label: 'JILA strontium clock, systematic', value: 8e-19, kind: 'clock', src: 'jila' },
];

// ---------- fountain physics for the hands-on lab ----------
export const HBAR = 1.054571817e-34; // J·s

/** Natural linewidths of the cooling transitions (D2 lines), Γ/2π in Hz, and the fountain geometry. */
export const FOUNTAIN = {
  cs133: { gamma: 5.234e6, src: 'nistcs' },
  rb87: { gamma: 6.065e6, src: 'nistrb' },
  cavity: 0.3,   // m above the trap, example setting
  top: 1.15,     // m, top of the flight tube
  aperture: 0.01, // m, radius of the detection beam
  cloud: 0.002,  // m, initial cloud radius
  pulse: 0.01,   // s, transit time through the cavity (one π/2 pulse)
  prep: 0.4,     // s, load and cool before each toss
};

/** Doppler cooling limit ħΓ/(2kB) in kelvin, for Γ/2π in Hz. */
export function dopplerLimit(gammaHz) { return (HBAR * 2 * Math.PI * gammaHz) / (2 * KB); }

/** Ramsey's formula with finite pulses: two π/2 pulses of length tau, free time T, detuning d (Hz).
 *  The fringes sit under a Rabi pedestal about 1/tau wide, so only the central one reaches 1. */
export function ramseyPulse(d, T, tau) {
  const W = Math.PI / (2 * tau); // Rabi frequency (rad/s) for a π/2 pulse
  const D = 2 * Math.PI * d;
  const Wr = Math.sqrt(W * W + D * D);
  const a = (Wr * tau) / 2;
  const amp = Math.cos(a) * Math.cos((D * T) / 2) - (D / Wr) * Math.sin(a) * Math.sin((D * T) / 2);
  return 4 * (W * W) / (Wr * Wr) * Math.sin(a) ** 2 * amp * amp;
}

/** A toss: launch speed v0 (m/s) from the trap. Returns apex, Ramsey time T between the two cavity passes,
 *  total flight time, and the fraction of atoms (temperature Tk, mass number A) that fall back through the
 *  detection aperture (a 2D Gaussian spread of the thermal cloud). */
export function toss(v0, Tk, A, geo = FOUNTAIN) {
  const apex = (v0 * v0) / (2 * G0);
  const above = apex - geo.cavity;
  const T = above > 0 ? 2 * Math.sqrt((2 * above) / G0) : 0;
  const flight = (2 * v0) / G0;
  const sv = Math.sqrt((KB * Tk) / (A * AMU)); // 1D rms speed
  const r = Math.sqrt(geo.cloud ** 2 + (sv * flight) ** 2);
  const kept = apex > geo.top ? 0 : 1 - Math.exp(-(geo.aperture ** 2) / (2 * r * r));
  return { apex, T, flight, kept, hitsTop: apex > geo.top, cycle: flight + geo.prep };
}
