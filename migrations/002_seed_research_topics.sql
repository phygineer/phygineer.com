INSERT IGNORE INTO categories (slug, name, title, description, icon, accent, sort_order) VALUES
  ('physics', 'Physics', 'Mechanics, Waves & Fields', 'Classical mechanics, oscillations, optics, and dynamical simulations.', 'atom', '#22c55e', 1),
  ('chemistry', 'Chemistry', 'Reactions, Kinetics & Structure', 'Thermodynamics, chemical kinetics, equilibrium, and molecular models.', 'flask', '#38bdf8', 2),
  ('biology', 'Biology', 'Systems, Genetics & Biophysics', 'Population dynamics, neural excitability, and cellular networks.', 'dna', '#a855f7', 3),
  ('mathematics', 'Mathematics', 'Calculus, Topology & Signals', 'Harmonic analysis, complex dynamics, and numerical geometry.', 'sigma', '#f59e0b', 4);

INSERT IGNORE INTO experiments (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order)
SELECT id, 'damped-harmonic-oscillator', 'EXP-01', 'Damped Harmonic Oscillator',
  'Interactive wave envelope and frequency-damping simulation from second-order ODEs.',
  'wave', 'active', 'foundational', 'x(t) = A·e^(-ζωt)·cos(ω_d·t)', 1
FROM categories WHERE slug = 'physics';

INSERT IGNORE INTO experiments (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order)
SELECT id, 'double-pendulum-chaos', 'EXP-02', 'Double Pendulum Phase Space',
  'Sensitive dependence on initial conditions and energy conservation tracking.',
  'orbit', 'active', 'advanced', 'd²θ/dt² = f(θ₁, θ₂, ω₁, ω₂)', 2
FROM categories WHERE slug = 'physics';

INSERT IGNORE INTO experiments (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order)
SELECT id, 'wave-interference-grid', 'EXP-03', 'Two-Source Wave Interference',
  'Constructive and destructive nodal patterns across coherent point emitters.',
  'wave', 'active', 'intermediate', 'ψ(r,t) = A₁sin(kr₁-ωt) + A₂sin(kr₂-ωt)', 3
FROM categories WHERE slug = 'physics';

INSERT IGNORE INTO experiments (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order)
SELECT id, 'kepler-orbital-integrator', 'EXP-04', 'Symplectic Orbital Integrator',
  'Velocity-Verlet integration for two-body central-force trajectories.',
  'orbit', 'draft', 'intermediate', 'r̈ = -μ·r / |r|³', 4
FROM categories WHERE slug = 'physics';

INSERT IGNORE INTO experiments (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order)
SELECT id, 'brownian-random-walk', 'EXP-05', '2D Brownian Motion & Diffusion',
  'Stochastic particle trajectories and mean-squared displacement scaling.',
  'atom', 'active', 'foundational', '⟨x²⟩ = 2Dt', 5
FROM categories WHERE slug = 'physics';

INSERT IGNORE INTO experiments (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order)
SELECT id, 'maxwell-boltzmann-gas', 'EXP-06', 'Ideal Gas Velocity Distribution',
  'Statistical speed distributions across thermal equilibrium states.',
  'atom', 'draft', 'intermediate', 'f(v) ∝ v²·exp(-mv² / 2kT)', 6
FROM categories WHERE slug = 'physics';

INSERT IGNORE INTO experiments (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order)
SELECT id, 'first-order-kinetics', 'CHM-01', 'Reaction Rate & Arrhenius Solver',
  'Temperature-dependent rate constants and exponential reactant decay.',
  'flask', 'active', 'foundational', 'k = A·exp(-E_a / RT)', 1
FROM categories WHERE slug = 'chemistry';

INSERT IGNORE INTO experiments (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order)
SELECT id, 'acid-base-titration', 'CHM-02', 'Buffer & Titration Curve',
  'Henderson-Hasselbalch pH response across equivalence points.',
  'flask', 'draft', 'intermediate', 'pH = pKa + log([A⁻]/[HA])', 2
FROM categories WHERE slug = 'chemistry';

INSERT IGNORE INTO experiments (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order)
SELECT id, 'lotka-volterra-dynamics', 'BIO-01', 'Predator-Prey Population Cycle',
  'Coupled nonlinear differential equations modeling ecological oscillations.',
  'dna', 'active', 'intermediate', 'dx/dt = αx - βxy', 1
FROM categories WHERE slug = 'biology';

INSERT IGNORE INTO experiments (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order)
SELECT id, 'hodgkin-huxley-spike', 'BIO-02', 'Action Potential Membrane Model',
  'Voltage-gated ion channel conductance and neural spike propagation.',
  'dna', 'draft', 'advanced', 'C_m(dV/dt) = I - Σg_i(V - E_i)', 2
FROM categories WHERE slug = 'biology';

INSERT IGNORE INTO experiments (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order)
SELECT id, 'fourier-epicycles', 'MTH-01', 'Fourier Series Harmonic Synthesis',
  'Decomposing periodic waveforms and closed contours into rotating phasors.',
  'sigma', 'active', 'intermediate', 'f(t) = Σ c_n·e^(inωt)', 1
FROM categories WHERE slug = 'mathematics';

INSERT IGNORE INTO experiments (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order)
SELECT id, 'mandelbrot-escape-field', 'MTH-02', 'Complex Quadratic Escape Map',
  'Iterative complex plane stability and boundary fractal geometry.',
  'sigma', 'active', 'foundational', 'z_{n+1} = z_n² + c', 2
FROM categories WHERE slug = 'mathematics';
