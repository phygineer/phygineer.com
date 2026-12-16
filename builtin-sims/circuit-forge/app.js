(function () {
  'use strict';

  const OPEN_RESISTANCE = 1e12;
  const WIRE_RESISTANCE = 1e-6;
  const POWER_RATING = 0.5;

  // Every level uses the same readable topology: source -> optional input -> a bank
  // of one to three parallel branches -> lamp -> ground. MNA handles every combination.
  const LEVELS = [
    {
      name: 'First Light',
      subtitle: 'One resistor. One correct current.',
      description: 'Choose R₁ so the lamp carries exactly 25 mA.',
      voltage: 12,
      input: null,
      branches: [{ id: 'r1', label: 'R₁', kind: 'slot' }],
      output: { id: 'lamp', label: 'Lamp', kind: 'lamp', value: 180 },
      inventory: { 100: 1, 220: 1, 300: 1, 330: 1, 470: 1 },
      checks: [{ branch: 'lamp', label: 'Lamp current', target: 0.025, tolerance: 0.00025 }],
      hint: 'The components are in series. Use Rₜₒₜₐₗ = V/I, then subtract the lamp’s 180 Ω resistance.',
    },
    {
      name: 'Double Drop',
      subtitle: 'Two slots share one voltage drop.',
      description: 'Fill both series slots to produce 30 mA through the lamp.',
      voltage: 18,
      input: { id: 'r1', label: 'R₁', kind: 'slot' },
      branches: [{ id: 'r2', label: 'R₂', kind: 'slot' }],
      output: { id: 'lamp', label: 'Lamp', kind: 'lamp', value: 200 },
      inventory: { 100: 1, 150: 1, 180: 1, 220: 1, 270: 1, 330: 1 },
      checks: [{ branch: 'lamp', label: 'Lamp current', target: 0.03, tolerance: 0.00025 }],
      hint: 'At 30 mA, the whole circuit needs 600 Ω. The lamp supplies 200 Ω; R₁ + R₂ must supply the rest.',
    },
    {
      name: 'Split Decision',
      subtitle: 'Current takes every available path.',
      description: 'Complete both parallel branches and set the total lamp current to 60 mA.',
      voltage: 12,
      input: null,
      branches: [
        { id: 'r1', label: 'R₁', kind: 'slot' },
        { id: 'r2', label: 'R₂', kind: 'slot' },
      ],
      output: { id: 'lamp', label: 'Lamp', kind: 'lamp', value: 40 },
      inventory: { 120: 1, 180: 1, 240: 1, 330: 1, 480: 1, 680: 1 },
      checks: [{ branch: 'lamp', label: 'Lamp current', target: 0.06, tolerance: 0.00025 }],
      hint: 'The bank needs 160 Ω because 12 V / 60 mA = 200 Ω and the lamp uses 40 Ω. Solve 1/160 = 1/R₁ + 1/R₂.',
    },
    {
      name: 'Current Limiter',
      subtitle: 'A series resistor tames a parallel bank.',
      description: 'Choose R₁ and R₃ for a 50 mA supply. R₂ is fixed at 330 Ω.',
      voltage: 20,
      input: { id: 'r1', label: 'R₁', kind: 'slot' },
      branches: [
        { id: 'r2', label: 'R₂', kind: 'fixed', value: 330 },
        { id: 'r3', label: 'R₃', kind: 'slot' },
      ],
      output: { id: 'lamp', label: 'Lamp', kind: 'lamp', value: 40 },
      inventory: { 47: 1, 100: 1, 120: 1, 220: 1, 470: 1, 680: 1, 880: 1 },
      checks: [{ branch: 'lamp', label: 'Lamp current', target: 0.05, tolerance: 0.00025 }],
      hint: 'The target requires 400 Ω total. After the lamp, R₁ and the bank must add to 360 Ω. Try R₁ = 120 Ω and calculate the bank.',
    },
    {
      name: 'Gate Control',
      subtitle: 'A switch decides which paths exist.',
      description: 'Close S₁, then meet both current targets. R₂ remains connected even with S₁ open.',
      voltage: 24,
      input: { id: 'rin', label: 'Rᵢₙ', kind: 'fixed', value: 100 },
      branches: [
        { id: 'r1', label: 'R₁', kind: 'slot', switch: 's1' },
        { id: 'r2', label: 'R₂', kind: 'fixed', value: 470 },
      ],
      output: { id: 'lamp', label: 'Lamp', kind: 'lamp', value: 80 },
      inventory: { 220: 1, 330: 1, 390: 1, 430: 1, 680: 1, 1000: 1 },
      checks: [
        { branch: 'lamp', label: 'Lamp current', target: 0.06, tolerance: 0.0008 },
        { branch: 'r1', label: 'R₁ branch current', target: 0.031, tolerance: 0.001 },
      ],
      hint: 'With S₁ closed, use Kirchhoff’s current law: the two branch currents add to the lamp current. The parallel bank must be close to 220 Ω.',
    },
    {
      name: 'Balanced Load',
      subtitle: 'Three branches. Two simultaneous targets.',
      description: 'Set the lamp to 50 mA while R₂ carries 13.5 mA. R₃ and R₄ are fixed.',
      voltage: 24,
      input: { id: 'r1', label: 'R₁', kind: 'slot' },
      branches: [
        { id: 'r2', label: 'R₂', kind: 'slot' },
        { id: 'r3', label: 'R₃', kind: 'fixed', value: 470 },
        { id: 'r4', label: 'R₄', kind: 'fixed', value: 680 },
      ],
      output: { id: 'lamp', label: 'Lamp', kind: 'lamp', value: 100 },
      inventory: { 120: 1, 180: 1, 220: 1, 240: 1, 680: 1, 750: 1 },
      checks: [
        { branch: 'lamp', label: 'Lamp current', target: 0.05, tolerance: 0.0006 },
        { branch: 'r2', label: 'R₂ branch current', target: 0.0135, tolerance: 0.0004 },
      ],
      hint: 'At 50 mA, use the required total resistance to explore R₁. Then apply KCL: the R₂ current is the lamp current minus the two fixed-branch currents.',
    },
    {
      name: 'Heat Budget',
      subtitle: 'Right current, wrong temperature?',
      description: 'Drive the lamp at 200 mA with two parallel resistors, without any part going over its 0.5 W rating.',
      voltage: 6,
      input: null,
      branches: [
        { id: 'r1', label: 'R₁', kind: 'slot' },
        { id: 'r2', label: 'R₂', kind: 'slot' },
      ],
      output: { id: 'lamp', label: 'Lamp', kind: 'lamp', value: 10 },
      inventory: { 22: 1, 30: 1, 33: 1, 39: 1, 47: 1, 51: 1, 60: 1, 100: 1 },
      checks: [{ branch: 'lamp', label: 'Lamp current', target: 0.2, tolerance: 0.001 }],
      hint: 'The bank must be 20 Ω, and it drops 4 V. Each resistor dissipates P = V²/R, so the smaller one of a pair runs hottest: it must be at least 4²/0.5 = 32 Ω.',
    },
  ];

  const $ = (id) => document.getElementById(id);
  const ui = Object.fromEntries(
    ['run-progress', 'reset-level', 'board-title', 'board-subtitle', 'schematic', 'result',
      'result-title', 'result-copy', 'result-equation', 'next-level', 'new-run', 'level-buttons',
      'level-description', 'objective-list', 'safety', 'resistor-tray', 'clear-slots', 'show-hint',
      'source-current', 'total-resistance', 'source-power', 'hottest', 'message', 'hint'].map((id) => [id, $(id)]),
  );

  const compact = window.matchMedia('(max-width: 760px)');
  let levelIndex = 0;
  let placements = {};
  let switches = {};
  let inventory = {};
  let selectedValue = null;
  let selectedSlot = null;
  let solved = LEVELS.map(() => false);
  let unlocked = 0;
  let wasComplete = false;
  let latestResult = null;

  function formatResistance(value) {
    if (!Number.isFinite(value) || value > 1e9) return 'Open';
    if (value >= 1000) return `${(value / 1000).toFixed(value >= 10000 ? 1 : 2)} kΩ`;
    return `${value.toFixed(value < 100 ? 1 : 0)} Ω`;
  }

  function formatCurrent(value, digits = 2) {
    const milliamps = Math.abs(value) * 1000;
    return `${milliamps.toFixed(digits)} mA`;
  }

  function formatPower(value) {
    return value >= 0.1 ? `${value.toFixed(2)} W` : `${(value * 1000).toFixed(1)} mW`;
  }

  function solveLinear(matrix, vector) {
    const n = vector.length;
    const a = matrix.map((row, index) => [...row, vector[index]]);
    for (let column = 0; column < n; column += 1) {
      let pivot = column;
      for (let row = column + 1; row < n; row += 1) {
        if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
      }
      [a[column], a[pivot]] = [a[pivot], a[column]];
      if (Math.abs(a[column][column]) < 1e-18) return null;
      for (let row = column + 1; row < n; row += 1) {
        const factor = a[row][column] / a[column][column];
        for (let k = column; k <= n; k += 1) a[row][k] -= factor * a[column][k];
      }
    }
    const solution = Array(n).fill(0);
    for (let row = n - 1; row >= 0; row -= 1) {
      let sum = a[row][n];
      for (let k = row + 1; k < n; k += 1) sum -= a[row][k] * solution[k];
      solution[row] = sum / a[row][row];
    }
    return solution;
  }

  function branchResistance(branch) {
    if (!branch) return WIRE_RESISTANCE;
    if (branch.switch && !switches[branch.switch]) return OPEN_RESISTANCE;
    if (branch.kind === 'slot') {
      const value = placements[branch.id];
      return value ? Number(value) : OPEN_RESISTANCE;
    }
    return branch.value;
  }

  function evaluateCircuit() {
    const level = LEVELS[levelIndex];
    const branchRecords = [
      { ...(level.input || { id: 'input-wire' }), from: 's', to: 'a', definition: level.input },
      ...level.branches.map((branch) => ({ ...branch, from: 'a', to: 'b', definition: branch })),
      { ...(level.output || { id: 'output-wire' }), from: 'b', to: '0', definition: level.output },
    ];
    const nodes = ['s', 'a', 'b'];
    const nodeIndex = new Map(nodes.map((node, index) => [node, index]));
    const sourceIndex = nodes.length;
    const size = nodes.length + 1;
    const matrix = Array.from({ length: size }, () => Array(size).fill(0));
    const vector = Array(size).fill(0);

    function stampConductance(from, to, resistance) {
      const conductance = 1 / resistance;
      const i = from === '0' ? null : nodeIndex.get(from);
      const j = to === '0' ? null : nodeIndex.get(to);
      if (i !== null) matrix[i][i] += conductance;
      if (j !== null) matrix[j][j] += conductance;
      if (i !== null && j !== null) {
        matrix[i][j] -= conductance;
        matrix[j][i] -= conductance;
      }
    }

    for (const branch of branchRecords) stampConductance(branch.from, branch.to, branchResistance(branch.definition));
    const positive = nodeIndex.get('s');
    matrix[positive][sourceIndex] += 1;
    matrix[sourceIndex][positive] += 1;
    vector[sourceIndex] = level.voltage;

    const solution = solveLinear(matrix, vector);
    if (!solution) throw new Error('Circuit matrix is singular');
    const voltage = (node) => node === '0' ? 0 : solution[nodeIndex.get(node)];
    const currents = {};
    const powers = {};
    const overloads = [];
    for (const branch of branchRecords) {
      const resistance = branchResistance(branch.definition);
      const current = resistance >= OPEN_RESISTANCE / 2 ? 0 : (voltage(branch.from) - voltage(branch.to)) / resistance;
      currents[branch.id] = current;
      powers[branch.id] = current * current * resistance;
      if (branch.definition && powers[branch.id] > POWER_RATING + 1e-9) overloads.push(branch.id);
    }
    const sourceCurrent = Math.abs(solution[sourceIndex]);
    let hottest = null;
    for (const branch of branchRecords) {
      if (!branch.definition) continue;
      if (!hottest || powers[branch.id] > hottest.power) hottest = { label: branch.definition.label, power: powers[branch.id] };
    }
    return {
      nodeV: { a: voltage('a'), b: voltage('b') },
      hottest,
      currents,
      powers,
      overloads,
      sourceCurrent,
      totalResistance: sourceCurrent > 1e-9 ? level.voltage / sourceCurrent : Infinity,
      sourcePower: level.voltage * sourceCurrent,
    };
  }

  function setMessage(text, tone = 'info') {
    ui.message.textContent = text;
    ui.message.dataset.tone = tone;
  }

  function resistorPath(x, y, vertical) {
    const points = [[-45, 0], [-34, 0], [-27, -12], [-15, 12], [-3, -12], [9, 12], [21, -12], [30, 0], [45, 0]];
    return points.map(([px, py], index) => {
      const x1 = vertical ? x + py : x + px;
      const y1 = vertical ? y + px : y + py;
      return `${index ? 'L' : 'M'}${x1} ${y1}`;
    }).join(' ');
  }

  function componentSvg(branch, x, y, vertical, result) {
    const slot = branch.kind === 'slot';
    const value = slot ? placements[branch.id] : branch.value;
    const overloaded = result.overloads.includes(branch.id);
    const classes = `component ${slot ? 'slot' : ''} ${slot && selectedSlot === branch.id ? 'armed' : ''} ${overloaded ? 'overloaded' : ''}`;
    const attributes = slot
      ? `data-slot="${branch.id}" tabindex="0" role="button" aria-label="${branch.label} slot, ${value ? `${formatResistance(value)} placed` : 'empty'}"`
      : '';
    const meta = vertical
      ? (value ? formatResistance(value) : 'Open')
      : `${branch.label} · ${value ? formatResistance(value) : 'Open'} · ${formatCurrent(result.currents[branch.id] || 0, 1)}`;
    // On phones, vertical branches carry their text above and below the part so that bigger type fits.
    const stacked = vertical && compact.matches && !branch.switch;
    const labelX = stacked ? x : vertical ? x + 60 : x;
    const labelY = stacked ? y - 72 : vertical ? y - 10 : y - 42;
    const metaX = stacked ? x : vertical ? x + 60 : x;
    const metaY = stacked ? y + 92 : vertical ? y + 10 : y + 51;
    const anchor = stacked || !vertical ? 'middle' : 'start';
    let body = '';
    if (branch.kind === 'lamp') {
      const target = LEVELS[levelIndex].checks.find((check) => check.branch === branch.id)?.target || 0.05;
      const glow = Math.min(1, Math.abs((result.currents[branch.id] || 0) / target));
      body = `<circle class="lamp-glow" cx="${x}" cy="${y}" r="48" fill="url(#lampGlow)" opacity="${glow.toFixed(2)}" />
        <circle class="lamp-ring" cx="${x}" cy="${y}" r="31" />
        <path class="lamp-filament" d="M${x - 18} ${y - 18}L${x + 18} ${y + 18}M${x + 18} ${y - 18}L${x - 18} ${y + 18}" />`;
    } else if (value) {
      body = `<path class="resistor" d="${resistorPath(x, y, vertical)}" />`;
    } else {
      body = `<text class="empty-label" x="${x}" y="${y + 4}" text-anchor="middle">R?</text>`;
    }
    return `<g class="${classes}" ${attributes}>
      ${slot ? `<rect class="slot-hit" x="${vertical ? x - 44 : x - 70}" y="${vertical ? y - 70 : y - 40}" width="${vertical ? 88 : 140}" height="${vertical ? 140 : 80}" />` : ''}
      ${slot ? `<rect class="slot-outline" x="${vertical ? x - 28 : x - 59}" y="${vertical ? y - 59 : y - 28}" width="${vertical ? 56 : 118}" height="${vertical ? 118 : 56}" rx="5" />` : ''}
      ${body}
      <text class="component-label halo" x="${labelX}" y="${labelY}" text-anchor="${anchor}">${branch.label}</text>
      <text class="component-meta halo" x="${metaX}" y="${metaY}" text-anchor="${anchor}">${meta}</text>
      ${vertical ? `<text class="component-meta halo" x="${stacked ? x : x + 60}" y="${stacked ? y + 120 : y + 30}" text-anchor="${anchor}">${formatCurrent(result.currents[branch.id] || 0, 1)}</text>` : ''}
      ${overloaded ? `<text class="overload-note halo" x="${stacked ? x : vertical ? x + 60 : x}" y="${stacked ? y - 100 : vertical ? y + 50 : y + 74}" text-anchor="${anchor}">OVER ${formatPower(result.powers[branch.id])}</text>` : ''}
    </g>`;
  }

  function renderSchematic(result) {
    const level = LEVELS[levelIndex];
    const branchXs = level.branches.length === 1 ? [440] : level.branches.length === 2 ? [350, 550] : [260, 430, 600];
    const maxX = Math.max(...branchXs);
    const wires = [];
    const nodes = [];
    const components = [];

    function wire(x1, y1, x2, y2, current, branchId) {
      const overloaded = branchId && result.overloads.includes(branchId);
      const live = Math.abs(current || 0) > 1e-6;
      wires.push(`<path class="wire ${live ? 'live' : ''} ${overloaded ? 'overloaded' : ''}" d="M${x1} ${y1}L${x2} ${y2}" />`);
    }

    // Supply and rails.
    wire(80, 90, 80, 198, result.sourceCurrent);
    wire(80, 242, 80, 360, result.sourceCurrent);
    components.push(`<path d="M53 198H107M65 218H95" stroke="#f0b76d" stroke-width="4" stroke-linecap="round" />
      <path d="M80 218V242" class="wire" />
      <text class="source-label" x="122" y="208">+</text><text class="source-label" x="122" y="232">−</text>
      <text class="source-label" x="34" y="178">${level.voltage} V</text>`);

    if (level.input) {
      wire(80, 90, 125, 90, result.currents[level.input.id], level.input.id);
      wire(235, 90, maxX, 90, result.currents[level.input.id], level.input.id);
      components.push(componentSvg(level.input, 180, 90, false, result));
    } else {
      wire(80, 90, maxX, 90, result.sourceCurrent);
    }

    if (level.output) {
      wire(80, 360, 125, 360, result.currents[level.output.id], level.output.id);
      wire(235, 360, maxX, 360, result.currents[level.output.id], level.output.id);
      components.push(componentSvg(level.output, 180, 360, false, result));
    } else {
      wire(80, 360, maxX, 360, result.sourceCurrent);
    }

    level.branches.forEach((branch, index) => {
      const x = branchXs[index];
      const current = result.currents[branch.id];
      wire(x, 90, x, 151, current, branch.id);
      wire(x, 269, x, branch.switch ? 288 : 360, current, branch.id);
      if (branch.switch) {
        const closed = switches[branch.switch];
        wire(x, 324, x, 360, current, branch.id);
        components.push(`<g class="switch" data-switch="${branch.switch}" tabindex="0" role="button" aria-label="Switch S₁, ${closed ? 'closed' : 'open'}" aria-pressed="${closed}">
          <rect class="switch-hit" x="${x - 35}" y="275" width="90" height="65" />
          <circle cx="${x}" cy="288" r="4" fill="#e8f1ef" /><circle cx="${x}" cy="324" r="4" fill="#e8f1ef" />
          <path class="switch-line" d="M${x} 324L${closed ? x : x + 32} ${closed ? 288 : 294}" />
          <text class="component-label" x="${x + 43}" y="310">S₁ ${closed ? 'closed' : 'open'}</text>
        </g>`);
      }
      components.push(componentSvg(branch, x, 210, true, result));
      if (level.branches.length > 1) {
        nodes.push(`<circle class="node" cx="${x}" cy="90" r="4" /><circle class="node" cx="${x}" cy="360" r="4" />`);
      }
    });

    // Node voltages (relative to the battery's negative terminal) show where the volts are dropped.
    const vx = maxX + (level.branches.length === 3 ? 34 : 70);
    components.push(`<text class="node-volt" x="${vx}" y="${level.input ? 70 : 76}" text-anchor="start">${result.nodeV.a.toFixed(2)} V</text>
      <text class="node-volt" x="${vx}" y="384" text-anchor="start">${result.nodeV.b.toFixed(2)} V</text>`);

    ui.schematic.innerHTML = `<title id="schematic-title">${level.name} circuit</title>
      <desc id="schematic-desc">${level.description} Dashed resistor slots and switches can be activated with pointer or keyboard.</desc>
      <defs><radialGradient id="lampGlow"><stop offset="0" stop-color="#f0b76d" stop-opacity="0.42" /><stop offset="1" stop-color="#f0b76d" stop-opacity="0" /></radialGradient></defs>
      ${wires.join('')}${nodes.join('')}${components.join('')}`;
  }

  function renderObjectives(result) {
    ui['objective-list'].innerHTML = LEVELS[levelIndex].checks.map((check) => {
      const actual = Math.abs(result.currents[check.branch] || 0);
      const met = Math.abs(actual - check.target) <= check.tolerance;
      return `<div class="objective-row ${met ? 'met' : ''}">
        <span>${check.label}</span><span class="target">Target ${formatCurrent(check.target, check.target < 0.04 ? 1 : 0)}</span>
        <span class="actual">${met ? '✓' : '○'} ${formatCurrent(actual)} · tolerance ±${(check.tolerance * 1000).toFixed(2)} mA</span>
      </div>`;
    }).join('');
    const safe = result.overloads.length === 0;
    ui.safety.classList.toggle('bad', !safe);
    ui.safety.textContent = safe ? '✓ Component power within 0.5 W ratings' : `⚠ Over 0.5 W: ${result.overloads.map((id) => labelOf(id)).join(', ')}`;
  }

  function labelOf(id) {
    const level = LEVELS[levelIndex];
    const all = [level.input, ...level.branches, level.output].filter(Boolean);
    return (all.find((b) => b.id === id) || { label: id }).label;
  }

  function renderTray() {
    const values = Object.keys(inventory).map(Number).sort((a, b) => a - b);
    ui['resistor-tray'].innerHTML = values.map((value) => `<button type="button" class="resistor-choice ${selectedValue === value ? 'selected' : ''}" data-value="${value}" ${inventory[value] <= 0 ? 'disabled' : ''} aria-pressed="${selectedValue === value}">
      <span class="count">×${inventory[value]}</span>${formatResistance(value)}
    </button>`).join('');
  }

  function renderLevels() {
    ui['level-buttons'].innerHTML = LEVELS.map((level, index) => `<button type="button" class="level-button ${index === levelIndex ? 'active' : ''} ${solved[index] ? 'solved' : ''}" data-level="${index}" ${index > unlocked ? 'disabled' : ''} aria-label="Circuit ${index + 1}: ${level.name}${solved[index] ? ', solved' : ''}" aria-current="${index === levelIndex}">${solved[index] && index !== levelIndex ? '✓' : index + 1}</button>`).join('');
    ui['run-progress'].textContent = `${solved.filter(Boolean).length} / ${LEVELS.length} circuits stable`;
  }

  function evaluateAndRender() {
    latestResult = evaluateCircuit();
    renderSchematic(latestResult);
    renderObjectives(latestResult);
    renderTray();
    renderLevels();
    ui['source-current'].textContent = formatCurrent(latestResult.sourceCurrent);
    ui['total-resistance'].textContent = formatResistance(latestResult.totalResistance);
    ui['source-power'].textContent = formatPower(latestResult.sourcePower);
    const hot = latestResult.hottest;
    ui['hottest'].textContent = hot && hot.power > 0 ? `${hot.label} ${formatPower(hot.power)} / 0.5 W` : '—';
    ui['hottest'].classList.toggle('bad', !!hot && hot.power > POWER_RATING);

    const level = LEVELS[levelIndex];
    const complete = latestResult.overloads.length === 0 && level.checks.every((check) => {
      const actual = Math.abs(latestResult.currents[check.branch] || 0);
      return Math.abs(actual - check.target) <= check.tolerance;
    });
    if (complete && !wasComplete) {
      solved[levelIndex] = true;
      unlocked = Math.max(unlocked, Math.min(LEVELS.length - 1, levelIndex + 1));
      const final = levelIndex === LEVELS.length - 1;
      ui['result-title'].textContent = final ? 'All circuits stable' : 'Circuit stable';
      ui['result-copy'].textContent = final
        ? 'You balanced every network using Ohm’s law and Kirchhoff’s current law.'
        : `${level.name} meets every current target without exceeding a power rating.`;
      ui['result-equation'].textContent = `${formatCurrent(latestResult.sourceCurrent)} · ${formatResistance(latestResult.totalResistance)} · ${formatPower(latestResult.sourcePower)}`;
      ui['next-level'].textContent = final ? 'Start a new run' : 'Next circuit';
      ui.result.hidden = false;
      renderLevels();
      setMessage('Every target is met. Circuit stable.', 'good');
    } else if (!complete) {
      ui.result.hidden = true;
    }
    wasComplete = complete;
  }

  function loadLevel(index) {
    const level = LEVELS[index];
    levelIndex = index;
    placements = {};
    switches = {};
    for (const branch of level.branches) if (branch.switch) switches[branch.switch] = false;
    inventory = { ...level.inventory };
    selectedValue = null;
    selectedSlot = null;
    wasComplete = false;
    latestResult = null;
    ui.result.hidden = true;
    ui.hint.hidden = true;
    ui['show-hint'].textContent = 'Show hint';
    ui['show-hint'].setAttribute('aria-expanded', 'false');
    ui['board-title'].textContent = level.name;
    ui['board-subtitle'].textContent = level.subtitle;
    ui['level-description'].textContent = level.description;
    ui.hint.textContent = level.hint;
    setMessage('Select a resistor from the tray to begin.');
    evaluateAndRender();
  }

  function placeInSlot(slotId) {
    const level = LEVELS[levelIndex];
    const slots = [level.input, ...level.branches].filter((branch) => branch?.kind === 'slot');
    if (!slots.some((branch) => branch.id === slotId)) return;
    const existing = placements[slotId];
    if (selectedValue === null) {
      if (!existing) {
        selectedSlot = selectedSlot === slotId ? null : slotId;
        setMessage(selectedSlot ? `${slotId.toUpperCase()} is ready. Now tap a value in the tray.` : 'Slot deselected.');
        evaluateAndRender();
        return;
      }
      if (existing) {
        delete placements[slotId];
        inventory[existing] += 1;
        selectedValue = existing;
        setMessage(`Picked up ${formatResistance(existing)}. Choose another slot or value.`);
      } else {
        setMessage('Select a resistor value from the tray first.');
      }
    } else {
      const value = selectedValue;
      if (inventory[value] <= 0) return;
      if (existing) inventory[existing] += 1;
      placements[slotId] = value;
      inventory[value] -= 1;
      selectedSlot = null;
      if (inventory[value] <= 0) selectedValue = null;
      setMessage(`${formatResistance(value)} placed in ${slotId.toUpperCase()}.`);
    }
    evaluateAndRender();
  }

  function clearSlots() {
    for (const [slot, value] of Object.entries(placements)) inventory[value] += 1;
    placements = {};
    selectedValue = null;
    selectedSlot = null;
    setMessage('All slotted resistors returned to the tray.');
    evaluateAndRender();
  }

  ui['resistor-tray'].addEventListener('click', (event) => {
    const button = event.target.closest('[data-value]');
    if (!button || button.disabled) return;
    const value = Number(button.dataset.value);
    if (selectedSlot) {
      selectedValue = value;
      placeInSlot(selectedSlot);
      selectedValue = null;
      evaluateAndRender();
      return;
    }
    selectedValue = selectedValue === value ? null : value;
    setMessage(selectedValue === null ? 'Selection cleared.' : `${formatResistance(value)} selected. Tap a dashed slot to place it.`);
    evaluateAndRender();
  });

  ui.schematic.addEventListener('click', (event) => {
    const slot = event.target.closest('[data-slot]');
    const switchElement = event.target.closest('[data-switch]');
    if (slot) placeInSlot(slot.dataset.slot);
    if (switchElement) {
      const id = switchElement.dataset.switch;
      switches[id] = !switches[id];
      setMessage(`Switch S₁ ${switches[id] ? 'closed' : 'opened'}.`);
      evaluateAndRender();
    }
  });

  ui.schematic.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const slot = event.target.closest('[data-slot]');
    const switchElement = event.target.closest('[data-switch]');
    if (!slot && !switchElement) return;
    event.preventDefault();
    if (slot) placeInSlot(slot.dataset.slot);
    if (switchElement) {
      const id = switchElement.dataset.switch;
      switches[id] = !switches[id];
      setMessage(`Switch S₁ ${switches[id] ? 'closed' : 'opened'}.`);
      evaluateAndRender();
    }
  });

  ui['level-buttons'].addEventListener('click', (event) => {
    const button = event.target.closest('[data-level]');
    if (!button || button.disabled) return;
    loadLevel(Number(button.dataset.level));
  });
  ui['clear-slots'].addEventListener('click', clearSlots);
  ui['reset-level'].addEventListener('click', () => loadLevel(levelIndex));
  ui['new-run'].addEventListener('click', () => {
    solved = LEVELS.map(() => false);
    unlocked = 0;
    loadLevel(0);
  });
  ui['show-hint'].addEventListener('click', () => {
    ui.hint.hidden = !ui.hint.hidden;
    ui['show-hint'].textContent = ui.hint.hidden ? 'Show hint' : 'Hide hint';
    ui['show-hint'].setAttribute('aria-expanded', String(!ui.hint.hidden));
  });
  ui['next-level'].addEventListener('click', () => {
    if (levelIndex === LEVELS.length - 1) {
      solved = LEVELS.map(() => false);
      unlocked = 0;
      loadLevel(0);
    } else {
      loadLevel(levelIndex + 1);
    }
  });

  compact.addEventListener('change', () => { if (latestResult) renderSchematic(latestResult); });
  loadLevel(0);
})();
