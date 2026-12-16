export const PARAMETERS = Object.freeze({
  growth: 0.16,
  grazing: 0.12,
  grazingHalf: 25,
  grazerEfficiency: 0.55,
  grazerLoss: 0.028,
  predation: 0.09,
  predationHalf: 15,
  predatorEfficiency: 0.25,
  predatorLoss: 0.014,
});

export const SEASON_NAMES = ['Spring', 'Summer', 'Autumn', 'Winter'];

export const LEVELS = [
  {
    name: 'The First Meadow',
    detail: 'A young meadow needs a food web, not just more animals.',
    briefing: 'Grazers alone will multiply until the vegetation falls. Establish predators early and protect enough plant growth to finish winter in balance.',
    duration: 48,
    climate: [1.05, 1.2, 0.9, 0.65],
    initial: { R: 55, K: 100, H: 18, P: 0 },
    care: 8,
    targets: { R: 28, H: 12, P: 1.5 },
  },
  {
    name: 'The Hungry Summer',
    detail: 'Abundant grazers are turning a bloom into a bust.',
    briefing: 'The summer growth surge hides heavy grazing pressure. Use predators and habitat strategically; removing every grazer is not a victory.',
    duration: 60,
    climate: [1.1, 1.3, 0.75, 0.55],
    initial: { R: 75, K: 105, H: 38, P: 4.5 },
    care: 9,
    targets: { R: 32, H: 14, P: 2 },
  },
  {
    name: 'The Long Winter',
    detail: 'Growth is fading while every mouth still needs food.',
    briefing: 'Winter suppresses plant regrowth and predators are hungry. Carry enough vegetation into the cold months without letting grazers or predators disappear.',
    duration: 72,
    climate: [0.9, 1.05, 0.65, 0.35],
    initial: { R: 48, K: 90, H: 24, P: 5.5 },
    care: 10,
    targets: { R: 35, H: 10, P: 2.5 },
  },
];

export const ACTIONS = {
  sow: {
    name: 'Sow native plants',
    effect: '+18 vegetation',
    cost: 2,
    apply: (s) => ({ ...s, R: Math.min(s.K, s.R + 18) }),
  },
  habitat: {
    name: 'Restore habitat',
    effect: '+12 capacity, +5 plants',
    cost: 3,
    apply: (s) => {
      const K = Math.min(150, s.K + 12);
      return { ...s, K, R: Math.min(K, s.R + 5) };
    },
  },
  addGrazers: {
    name: 'Reintroduce grazers',
    effect: '+6 grazers',
    cost: 3,
    apply: (s) => ({ ...s, H: s.H + 6 }),
  },
  removeGrazers: {
    name: 'Relocate grazers',
    effect: '−20% grazers',
    cost: 2,
    apply: (s) => ({ ...s, H: s.H * 0.8 }),
  },
  addPredators: {
    name: 'Reintroduce predators',
    effect: '+2.5 predators',
    cost: 4,
    apply: (s) => ({ ...s, P: s.P + 2.5 }),
  },
  removePredators: {
    name: 'Relocate predators',
    effect: '−25% predators',
    cost: 2,
    apply: (s) => ({ ...s, P: s.P * 0.75 }),
  },
};

export function seasonAt(level, day) {
  const index = Math.min(3, Math.floor((Math.min(day, level.duration) / level.duration) * 4));
  return { index, name: SEASON_NAMES[index], growth: level.climate[index] };
}

export function derivatives(state, level, day) {
  const p = PARAMETERS;
  const climate = seasonAt(level, day).growth;
  const grazing = (p.grazing * state.R * state.H) / (state.R + p.grazingHalf);
  const predation = (p.predation * state.H * state.P) / (state.H + p.predationHalf);
  return {
    R: p.growth * climate * state.R * (1 - state.R / state.K) - grazing,
    H: p.grazerEfficiency * grazing - p.grazerLoss * state.H - predation,
    P: p.predatorEfficiency * predation - p.predatorLoss * state.P,
    K: 0,
  };
}

function plus(state, derivative, scale) {
  return {
    R: state.R + derivative.R * scale,
    K: state.K,
    H: state.H + derivative.H * scale,
    P: state.P + derivative.P * scale,
  };
}

function finitePopulation(value) {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

// Fourth-order Runge–Kutta keeps the displayed strategy independent of frame rate.
export function step(state, level, day, dt) {
  const k1 = derivatives(state, level, day);
  const k2 = derivatives(plus(state, k1, dt / 2), level, day + dt / 2);
  const k3 = derivatives(plus(state, k2, dt / 2), level, day + dt / 2);
  const k4 = derivatives(plus(state, k3, dt), level, day + dt);
  return {
    R: finitePopulation(state.R + (dt / 6) * (k1.R + 2 * k2.R + 2 * k3.R + k4.R)),
    K: state.K,
    H: finitePopulation(state.H + (dt / 6) * (k1.H + 2 * k2.H + 2 * k3.H + k4.H)),
    P: finitePopulation(state.P + (dt / 6) * (k1.P + 2 * k2.P + 2 * k3.P + k4.P)),
  };
}

export function targetsMet(state, targets) {
  return state.R >= targets.R && state.H >= targets.H && state.P >= targets.P;
}
