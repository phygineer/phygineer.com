// Quick formula checks against the numbers in the plan. Run: node check.mjs
import * as E from './engine.js';
const ok = (name, cond, got) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}: ${got}`); if (!cond) process.exitCode = 1; };
const h = E.hydrogenTheory();
ok('hydrogen Fermi ≈ 1418.840 MHz', Math.abs(h.fermi / 1e6 - 1418.840) < 0.002, (h.fermi / 1e6).toFixed(4));
const cs = E.ATOMS.find((a) => a.id === 'cs133');
const s = E.sigmaQPN(E.nu0(cs), 0.5, 1e6, 1, 1);
ok('cesium fountain QPN ≈ 3.5e-14 at 1 s', Math.abs(s - 3.46e-14) < 0.1e-14, s.toExponential(3));
const fs = E.fermiSegre(E.ALKALI.cs133).split / 1e6;
ok('cesium Fermi–Segrè about 4.5% low', Math.abs(fs / 9192.63177 - 0.955) < 0.005, fs.toFixed(0));
const rb = E.fermiSegre(E.ALKALI.rb87).split / 1e6;
ok('rubidium Fermi–Segrè about 1% low', Math.abs(rb / 6834.6826 - 0.989) < 0.005, rb.toFixed(0));
ok('gravity 1.09e-16 per metre', Math.abs(E.shiftGravity(1) - 1.091e-16) < 0.002e-16, E.shiftGravity(1).toExponential(4));
ok('14 atoms', E.ATOMS.length === 14, E.ATOMS.length);
// lock loop: simulated Allan deviation near the formula
const p = { T: 0.5, N: 1e6, Tc: 1.2, lo: 0, gain: 0.5, wander: 0 }, nu = E.nu0(cs), st = { lo: 0 }, rnd = E.mulberry(3), ys = [];
for (let i = 0; i < 4000; i++) ys.push(E.lockStep(st, p, nu, rnd).y);
const ad = E.allan(ys, 2 * p.Tc).find((x) => x.tau >= 100);
const f = E.sigmaQPN(nu, p.T, p.N, p.Tc, ad.tau);
ok('simulated Allan within a factor 2 of the formula', ad.sigma / f > 0.5 && ad.sigma / f < 2, `${ad.sigma.toExponential(2)} vs ${f.toExponential(2)} at τ=${ad.tau}s`);
