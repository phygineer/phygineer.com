(function () {
  'use strict';

  const WORLD = { width: 1100, height: 720 };
  const MAX_IMAGE_SIZE = 1600;
  const MAX_FILE_SIZE = 20 * 1024 * 1024;
  const SPRITE_SCALE = 2;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SHAPE_COPY = {
    square: 'Clean straight edges make color and pattern the main clues.',
    classic: 'Traditional curved tabs and matching blanks on every inside edge.',
    hybrid: 'A varied cut with curved tabs, angular locks, and straight inside edges.',
  };
  const SHAPE_NAMES = { square: 'Square', classic: 'Interlocking', hybrid: 'Hybrid' };
  const GRIDS = { 6: [3, 2], 12: [4, 3], 24: [6, 4], 48: [8, 6] };
  const TOUCH_SLOP_PX = 12;

  const canvas = document.getElementById('board');
  const view = Lab.canvas(canvas, () => resizeWorld());
  const ctx = view.ctx;
  const hitCtx = document.createElement('canvas').getContext('2d');
  const ids = [
    'image-label', 'shuffle', 'upload', 'file-input', 'worktable', 'table-title', 'table-detail',
    'selected-detail', 'drop-note', 'result', 'result-copy', 'result-score', 'play-again',
    'result-upload', 'message', 'time', 'moves', 'joins', 'shape-description', 'difficulty',
    'preview', 'guide', 'thumbnail', 'source-name',
  ];
  const ui = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
  const shapeButtons = Array.from(document.querySelectorAll('[data-shape]'));

  let source;
  let sourceName = 'Aurora Lake';
  let shape = 'classic';
  let pieceCount = 12;
  let puzzle = null;
  let pieces = [];
  let groups = [];
  let selected = null;
  let drag = null;
  let nearbyJoin = null;
  let zCounter = 0;
  let moves = 0;
  let elapsedBeforeStart = 0;
  let timerStarted = 0;
  let timerRunning = false;
  let lastTimeText = '';
  let previewVisible = false;
  let guideVisible = false;
  let won = false;
  let wonAt = 0;
  let generation = 0;
  let uploadGeneration = 0;
  let dropDepth = 0;
  let nudgeRun = null;

  // The table takes the shape of the screen: wide on a laptop, tall on a phone held upright,
  // so pieces are drawn as large as the space allows instead of being letterboxed.
  function worldFor(width, height) {
    const aspect = Math.max(0.2, width / Math.max(1, height));
    let w;
    let h;
    if (aspect >= 660 / 720) {
      h = 720;
      w = Math.min(1300, Math.max(660, 720 * aspect));
    } else {
      w = 660;
      h = Math.min(1400, 660 / aspect);
    }
    if (puzzle) {
      w = Math.max(w, puzzle.width + 60);
      h = Math.max(h, puzzle.height + 120);
    }
    return { width: Math.round(w), height: Math.round(h) };
  }

  function chooseGrid(count, width, height) {
    // Pick the columns × rows split of the piece count that gives the most nearly square pieces.
    const score = (cols, rows) => Math.abs(Math.log((width / cols) / (height / rows)));
    const fallback = GRIDS[count];
    let best = fallback ? { cols: fallback[0], rows: fallback[1], score: score(fallback[0], fallback[1]) } : null;
    for (let cols = 2; cols <= count / 2; cols += 1) {
      if (count % cols) continue;
      const rows = count / cols;
      const value = score(cols, rows);
      if (!best || value < best.score - 1e-9) best = { cols, rows, score: value };
    }
    return best ? [best.cols, best.rows] : GRIDS[count];
  }

  function setMessage(text, tone = 'info') {
    ui.message.textContent = text;
    ui.message.dataset.tone = tone;
  }

  function formatTime(milliseconds) {
    const seconds = Math.floor(milliseconds / 1000);
    const minutes = Math.floor(seconds / 60);
    return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }

  function elapsedTime() {
    return elapsedBeforeStart + (timerRunning ? performance.now() - timerStarted : 0);
  }

  function startTimer() {
    if (timerRunning || won) return;
    timerStarted = performance.now();
    timerRunning = true;
  }

  function stopTimer() {
    if (!timerRunning) return;
    elapsedBeforeStart += performance.now() - timerStarted;
    timerRunning = false;
  }

  function updateStats() {
    ui.moves.textContent = String(moves);
    ui.joins.textContent = `${pieces.length - groups.length} / ${Math.max(0, pieces.length - 1)}`;
    const timeText = formatTime(elapsedTime());
    if (timeText !== lastTimeText) {
      ui.time.textContent = timeText;
      lastTimeText = timeText;
    }
  }

  function seededRandom(seed) {
    return function () {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeDefaultImage() {
    const image = document.createElement('canvas');
    image.width = 1200;
    image.height = 800;
    const g = image.getContext('2d');
    const random = seededRandom(417);

    const sky = g.createLinearGradient(0, 0, 0, 520);
    sky.addColorStop(0, '#11182f');
    sky.addColorStop(0.52, '#31435d');
    sky.addColorStop(1, '#d28b78');
    g.fillStyle = sky;
    g.fillRect(0, 0, 1200, 800);

    g.save();
    g.globalCompositeOperation = 'screen';
    g.lineCap = 'round';
    for (let band = 0; band < 5; band += 1) {
      const aurora = g.createLinearGradient(100, 0, 1050, 0);
      aurora.addColorStop(0, 'rgba(78, 231, 190, 0)');
      aurora.addColorStop(0.35, `rgba(78, 231, 190, ${0.12 + band * 0.018})`);
      aurora.addColorStop(0.72, `rgba(142, 129, 235, ${0.1 + band * 0.015})`);
      aurora.addColorStop(1, 'rgba(142, 129, 235, 0)');
      g.strokeStyle = aurora;
      g.lineWidth = 45 - band * 6;
      g.beginPath();
      g.moveTo(-80, 220 + band * 21);
      g.bezierCurveTo(240, 30 + band * 15, 530, 320 - band * 22, 1280, 90 + band * 25);
      g.stroke();
    }
    g.restore();

    for (let i = 0; i < 145; i += 1) {
      const x = random() * 1200;
      const y = random() * 400;
      const radius = 0.5 + random() * 1.45;
      g.fillStyle = `rgba(238, 244, 255, ${0.28 + random() * 0.65})`;
      g.beginPath();
      g.arc(x, y, radius, 0, Math.PI * 2);
      g.fill();
    }

    const moonGlow = g.createRadialGradient(910, 160, 25, 910, 160, 120);
    moonGlow.addColorStop(0, 'rgba(255, 235, 190, 0.28)');
    moonGlow.addColorStop(1, 'rgba(255, 235, 190, 0)');
    g.fillStyle = moonGlow;
    g.fillRect(780, 30, 260, 260);
    g.fillStyle = '#ffe6b5';
    g.beginPath();
    g.arc(910, 160, 61, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(183, 146, 124, 0.16)';
    g.beginPath(); g.arc(887, 139, 13, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(931, 177, 18, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(922, 124, 8, 0, Math.PI * 2); g.fill();

    const ranges = [
      { color: '#596478', points: [[0, 460], [130, 325], [230, 420], [390, 260], [530, 430], [700, 300], [850, 440], [1040, 280], [1200, 420]] },
      { color: '#35495a', points: [[0, 500], [180, 385], [320, 490], [510, 350], [680, 475], [830, 365], [1010, 490], [1130, 390], [1200, 455]] },
      { color: '#1d3540', points: [[0, 530], [160, 455], [340, 520], [560, 430], [770, 520], [970, 430], [1200, 515]] },
    ];
    for (const range of ranges) {
      g.fillStyle = range.color;
      g.beginPath();
      g.moveTo(0, 560);
      for (const point of range.points) g.lineTo(point[0], point[1]);
      g.lineTo(1200, 570);
      g.closePath();
      g.fill();
    }

    g.fillStyle = '#d8d6cf';
    g.beginPath();
    g.moveTo(330, 345); g.lineTo(390, 260); g.lineTo(446, 326); g.lineTo(410, 309); g.lineTo(390, 329); g.lineTo(370, 301); g.closePath(); g.fill();
    g.beginPath();
    g.moveTo(974, 350); g.lineTo(1040, 280); g.lineTo(1100, 342); g.lineTo(1055, 319); g.lineTo(1038, 337); g.lineTo(1020, 309); g.closePath(); g.fill();

    const water = g.createLinearGradient(0, 490, 0, 800);
    water.addColorStop(0, '#294b59');
    water.addColorStop(0.5, '#142f3c');
    water.addColorStop(1, '#091c28');
    g.fillStyle = water;
    g.fillRect(0, 500, 1200, 300);

    g.save();
    g.globalAlpha = 0.18;
    g.translate(0, 980);
    g.scale(1, -0.75);
    g.fillStyle = '#efb29a';
    g.beginPath(); g.arc(910, 160, 61, 0, Math.PI * 2); g.fill();
    g.restore();

    for (let i = 0; i < 95; i += 1) {
      const y = 520 + random() * 270;
      const x = random() * 1200;
      const width = 12 + random() * 110;
      g.strokeStyle = `rgba(${random() > 0.7 ? '229, 176, 143' : '122, 181, 183'}, ${0.05 + random() * 0.17})`;
      g.lineWidth = 1 + random() * 2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(Math.min(1200, x + width), y); g.stroke();
    }

    function pine(x, y, height, color) {
      g.fillStyle = color;
      g.fillRect(x - 3, y - height * 0.15, 6, height * 0.2);
      for (let tier = 0; tier < 4; tier += 1) {
        const top = y - height + tier * height * 0.19;
        const half = height * (0.12 + tier * 0.045);
        g.beginPath();
        g.moveTo(x, top);
        g.lineTo(x - half, top + height * 0.43);
        g.lineTo(x + half, top + height * 0.43);
        g.closePath();
        g.fill();
      }
    }
    for (let i = 0; i < 22; i += 1) {
      const left = i < 11;
      const x = left ? random() * 280 : 930 + random() * 270;
      const y = 670 + random() * 145;
      pine(x, y, 90 + random() * 190, left ? '#07141c' : '#0a1820');
    }

    g.fillStyle = 'rgba(240, 230, 205, 0.72)';
    g.font = '500 18px "Avenir Next", sans-serif';
    g.letterSpacing = '5px';
    g.fillText('AURORA LAKE', 48, 60);
    g.font = '13px ui-monospace, monospace';
    g.fillStyle = 'rgba(240, 230, 205, 0.48)';
    g.fillText('67°51′ N   ·   20°13′ E', 49, 85);
    return image;
  }

  function normalizeImage(image) {
    const width = image.width || image.naturalWidth;
    const height = image.height || image.naturalHeight;
    if (!width || !height) throw new Error('The image has no readable dimensions.');
    const scale = Math.min(1, MAX_IMAGE_SIZE / Math.max(width, height));
    const normalized = document.createElement('canvas');
    normalized.width = Math.max(1, Math.round(width * scale));
    normalized.height = Math.max(1, Math.round(height * scale));
    normalized.getContext('2d').drawImage(image, 0, 0, normalized.width, normalized.height);
    return normalized;
  }

  function updateThumbnail() {
    const thumb = document.createElement('canvas');
    thumb.width = 128;
    thumb.height = 88;
    const g = thumb.getContext('2d');
    g.fillStyle = '#090e14';
    g.fillRect(0, 0, thumb.width, thumb.height);
    const scale = Math.max(thumb.width / source.width, thumb.height / source.height);
    const width = source.width * scale;
    const height = source.height * scale;
    g.drawImage(source, (thumb.width - width) / 2, (thumb.height - height) / 2, width, height);
    ui.thumbnail.src = thumb.toDataURL('image/jpeg', 0.86);
  }

  function randomEdge() {
    if (shape === 'square') return { sign: 0, kind: 0 };
    let kind = 1;
    if (shape === 'hybrid') {
      const choice = Math.random();
      kind = choice < 0.24 ? 0 : choice < 0.74 ? 1 : 2;
    }
    return kind === 0 ? { sign: 0, kind: 0 } : { sign: Math.random() < 0.5 ? -1 : 1, kind };
  }

  function addEdge(path, start, end, outward, edge, depth) {
    if (!edge || edge.kind === 0) {
      path.lineTo(end.x, end.y);
      return;
    }
    const along = { x: end.x - start.x, y: end.y - start.y };
    const amount = depth * edge.sign;
    const point = (t, d = 0) => ({
      x: start.x + along.x * t + outward.x * d,
      y: start.y + along.y * t + outward.y * d,
    });
    const line = (t, d = 0) => {
      const p = point(t, d);
      path.lineTo(p.x, p.y);
    };
    const curve = (a, b, c, d, e, f) => {
      const p1 = point(a, b);
      const p2 = point(c, d);
      const p3 = point(e, f);
      path.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
    };

    line(0.3);
    if (edge.kind === 2) {
      line(0.4, amount * 0.08);
      line(0.35, amount * 0.25);
      line(0.5, amount * 0.34);
      line(0.65, amount * 0.25);
      line(0.6, amount * 0.08);
      line(0.7);
    } else {
      curve(0.36, 0, 0.34, amount * 0.08, 0.4, amount * 0.12);
      curve(0.32, amount * 0.22, 0.38, amount * 0.34, 0.5, amount * 0.34);
      curve(0.62, amount * 0.34, 0.68, amount * 0.22, 0.6, amount * 0.12);
      curve(0.66, amount * 0.08, 0.64, 0, 0.7, 0);
    }
    path.lineTo(end.x, end.y);
  }

  function makePiecePath(piece) {
    const { width: w, height: h, edges } = piece;
    const depth = Math.min(w, h) * 0.25;
    const path = new Path2D();
    path.moveTo(0, 0);
    addEdge(path, { x: 0, y: 0 }, { x: w, y: 0 }, { x: 0, y: -1 }, edges.top, depth);
    addEdge(path, { x: w, y: 0 }, { x: w, y: h }, { x: 1, y: 0 }, edges.right, depth);
    addEdge(path, { x: w, y: h }, { x: 0, y: h }, { x: 0, y: 1 }, edges.bottom, depth);
    addEdge(path, { x: 0, y: h }, { x: 0, y: 0 }, { x: -1, y: 0 }, edges.left, depth);
    path.closePath();
    return path;
  }

  function makePieceSprite(piece) {
    const margin = Math.ceil(Math.min(piece.width, piece.height) * 0.38 + 12);
    const sprite = document.createElement('canvas');
    sprite.width = Math.ceil((piece.width + margin * 2) * SPRITE_SCALE);
    sprite.height = Math.ceil((piece.height + margin * 2) * SPRITE_SCALE);
    const g = sprite.getContext('2d');
    g.scale(SPRITE_SCALE, SPRITE_SCALE);
    g.translate(margin, margin);

    g.save();
    g.fillStyle = '#ffffff';
    g.shadowColor = 'rgba(0, 0, 0, 0.48)';
    g.shadowBlur = 9;
    g.shadowOffsetY = 5;
    g.fill(piece.path);
    g.restore();

    g.save();
    g.clip(piece.path);
    g.drawImage(source, -piece.col * piece.width, -piece.row * piece.height, puzzle.width, puzzle.height);
    const sheen = g.createLinearGradient(0, 0, piece.width, piece.height);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.07)');
    sheen.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(1, 'rgba(0, 0, 0, 0.1)');
    g.fillStyle = sheen;
    g.fillRect(-margin, -margin, piece.width + margin * 2, piece.height + margin * 2);
    g.restore();

    g.strokeStyle = 'rgba(240, 245, 248, 0.34)';
    g.lineWidth = 0.8;
    g.stroke(piece.path);
    piece.margin = margin;
    piece.sprite = sprite;
  }

  function shuffleArray(items) {
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  function scatterPieces() {
    const columns = Math.ceil(Math.sqrt(pieces.length * (WORLD.width / WORLD.height)));
    const rows = Math.ceil(pieces.length / columns);
    const slots = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < columns; col += 1) slots.push({ row, col });
    }
    shuffleArray(slots);
    const cellWidth = WORLD.width / columns;
    const cellHeight = WORLD.height / rows;
    const margin = 24;

    pieces.forEach((piece, index) => {
      const slot = slots[index];
      const jitterX = (Math.random() - 0.5) * Math.max(0, cellWidth - piece.width - margin * 2) * 0.65;
      const jitterY = (Math.random() - 0.5) * Math.max(0, cellHeight - piece.height - margin * 2) * 0.65;
      const edge = Math.max(margin, piece.margin + 12);
      piece.x = Math.max(edge, Math.min(WORLD.width - piece.width - edge,
        (slot.col + 0.5) * cellWidth - piece.width / 2 + jitterX));
      piece.y = Math.max(edge, Math.min(WORLD.height - piece.height - edge,
        (slot.row + 0.5) * cellHeight - piece.height / 2 + jitterY));
    });
  }

  function updateTableCopy() {
    if (previewVisible) {
      ui['table-title'].textContent = 'Original picture';
      ui['table-detail'].textContent = 'Study the details, then return to the worktable.';
    } else {
      ui['table-title'].textContent = 'The worktable';
      ui['table-detail'].textContent = puzzle ? `${puzzle.cols} × ${puzzle.rows} grid · ${SHAPE_NAMES[shape]} cut` : '';
    }
  }

  function updateSelectedUI() {
    if (!selected) {
      ui['selected-detail'].textContent = 'no group selected';
      return;
    }
    const count = selected.pieces.length;
    ui['selected-detail'].textContent = `${count} ${count === 1 ? 'piece' : 'pieces'} selected`;
  }

  function updateShapeUI() {
    for (const button of shapeButtons) {
      const active = button.dataset.shape === shape;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    ui['shape-description'].textContent = SHAPE_COPY[shape];
  }

  function createPuzzle() {
    generation += 1;
    stopTimer();
    elapsedBeforeStart = 0;
    moves = 0;
    lastTimeText = '';
    won = false;
    drag = null;
    nearbyJoin = null;
    selected = null;
    nudgeRun = null;
    previewVisible = false;
    ui.preview.setAttribute('aria-pressed', 'false');
    ui.preview.textContent = 'Show preview';
    ui.result.hidden = true;
    canvas.classList.remove('dragging');

    puzzle = null;
    Object.assign(WORLD, worldFor(view.width, view.height));
    const [cols, rows] = chooseGrid(pieceCount, source.width, source.height);
    const boxWidth = Math.min(600, WORLD.width - 60);
    const boxHeight = Math.min(560, Math.max(420, Math.round(WORLD.height * 0.58)));
    const scale = Math.min(boxWidth / source.width, boxHeight / source.height);
    puzzle = {
      cols,
      rows,
      width: source.width * scale,
      height: source.height * scale,
    };
    puzzle.pieceWidth = puzzle.width / cols;
    puzzle.pieceHeight = puzzle.height / rows;
    puzzle.homeX = (WORLD.width - puzzle.width) / 2;
    puzzle.homeY = (WORLD.height - puzzle.height) / 2;

    pieces = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        pieces.push({
          id: row * cols + col,
          row,
          col,
          width: puzzle.pieceWidth,
          height: puzzle.pieceHeight,
          edges: { top: { sign: 0, kind: 0 }, right: { sign: 0, kind: 0 }, bottom: { sign: 0, kind: 0 }, left: { sign: 0, kind: 0 } },
          neighbors: [],
          x: 0,
          y: 0,
        });
      }
    }

    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const piece = pieces[row * cols + col];
        if (col < cols - 1) {
          const right = pieces[row * cols + col + 1];
          const edge = randomEdge();
          piece.edges.right = edge;
          right.edges.left = { sign: -edge.sign, kind: edge.kind };
          piece.neighbors.push(right.id);
          right.neighbors.push(piece.id);
        }
        if (row < rows - 1) {
          const below = pieces[(row + 1) * cols + col];
          const edge = randomEdge();
          piece.edges.bottom = edge;
          below.edges.top = { sign: -edge.sign, kind: edge.kind };
          piece.neighbors.push(below.id);
          below.neighbors.push(piece.id);
        }
      }
    }

    for (const piece of pieces) {
      piece.path = makePiecePath(piece);
      makePieceSprite(piece);
    }
    scatterPieces();
    groups = pieces.map((piece, index) => {
      const group = { id: index, pieces: [piece], z: index };
      piece.group = group;
      return group;
    });
    zCounter = groups.length;

    ui['image-label'].textContent = `${sourceName} · ${pieces.length} pieces`;
    ui['source-name'].textContent = sourceName;
    ui['source-name'].title = sourceName;
    updateTableCopy();
    updateSelectedUI();
    updateShapeUI();
    updateStats();
    setMessage('Drag any piece to begin. Correct neighbors lock together automatically.');
  }

  function setSource(image, name) {
    source = image;
    sourceName = name;
    updateThumbnail();
    createPuzzle();
  }

  function resizeWorld() {
    if (!puzzle) return;
    const next = worldFor(view.width, view.height);
    if (next.width === WORLD.width && next.height === WORLD.height) return;
    const old = { width: WORLD.width, height: WORLD.height };
    WORLD.width = next.width;
    WORLD.height = next.height;
    puzzle.homeX = (WORLD.width - puzzle.width) / 2;
    puzzle.homeY = (WORLD.height - puzzle.height) / 2;
    if (won) {
      for (const piece of pieces) {
        piece.x = puzzle.homeX + piece.col * puzzle.pieceWidth;
        piece.y = puzzle.homeY + piece.row * puzzle.pieceHeight;
      }
      return;
    }
    // Before the first move, simply deal the pieces out again across the new table shape.
    if (moves === 0 && !drag) {
      scatterPieces();
      return;
    }
    // Once play has started, keep every group in the same relative place on the reshaped table.
    for (const group of groups) {
      let cx = 0;
      let cy = 0;
      for (const piece of group.pieces) {
        cx += piece.x + piece.width / 2;
        cy += piece.y + piece.height / 2;
      }
      cx /= group.pieces.length;
      cy /= group.pieces.length;
      const dx = cx * (WORLD.width / old.width) - cx;
      const dy = cy * (WORLD.height / old.height) - cy;
      for (const piece of group.pieces) {
        piece.x += dx;
        piece.y += dy;
      }
      moveGroup(group, 0, 0);
    }
    if (drag) drag.last = null;
  }

  function viewTransform() {
    const scale = Math.min(view.width / WORLD.width, view.height / WORLD.height);
    return { scale, x: (view.width - WORLD.width * scale) / 2, y: (view.height - WORLD.height * scale) / 2 };
  }

  function pointerPosition(event) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return { x: -1e6, y: -1e6 };
    const transform = viewTransform();
    return {
      x: (event.clientX - rect.left - transform.x) / transform.scale,
      y: (event.clientY - rect.top - transform.y) / transform.scale,
    };
  }

  function findPiece(point) {
    const ordered = groups.slice().sort((a, b) => b.z - a.z);
    for (const group of ordered) {
      for (let index = group.pieces.length - 1; index >= 0; index -= 1) {
        const piece = group.pieces[index];
        const localX = point.x - piece.x;
        const localY = point.y - piece.y;
        if (localX < -piece.margin || localY < -piece.margin || localX > piece.width + piece.margin || localY > piece.height + piece.margin) continue;
        if (hitCtx.isPointInPath(piece.path, localX, localY)) return piece;
      }
    }
    // Nothing under the exact point: accept the top piece whose outline box is within a
    // finger's width, so small pieces stay easy to pick up on a phone.
    const slop = TOUCH_SLOP_PX / viewTransform().scale;
    for (const group of ordered) {
      for (let index = group.pieces.length - 1; index >= 0; index -= 1) {
        const piece = group.pieces[index];
        const localX = point.x - piece.x;
        const localY = point.y - piece.y;
        if (localX >= -slop && localY >= -slop && localX <= piece.width + slop && localY <= piece.height + slop) return piece;
      }
    }
    return null;
  }

  function moveGroup(group, dx, dy) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const piece of group.pieces) {
      minX = Math.min(minX, piece.x - piece.margin);
      minY = Math.min(minY, piece.y - piece.margin);
      maxX = Math.max(maxX, piece.x + piece.width + piece.margin);
      maxY = Math.max(maxY, piece.y + piece.height + piece.margin);
    }
    const boundedX = Math.max(10 - minX, Math.min(WORLD.width - 10 - maxX, dx));
    const boundedY = Math.max(10 - minY, Math.min(WORLD.height - 10 - maxY, dy));
    for (const piece of group.pieces) {
      piece.x += boundedX;
      piece.y += boundedY;
    }
    return Math.abs(boundedX) > 0.01 || Math.abs(boundedY) > 0.01;
  }

  function nearestConnection(group) {
    let best = null;
    for (const piece of group.pieces) {
      for (const neighborId of piece.neighbors) {
        const other = pieces[neighborId];
        if (other.group === group) continue;
        const expectedX = piece.x + (other.col - piece.col) * puzzle.pieceWidth;
        const expectedY = piece.y + (other.row - piece.row) * puzzle.pieceHeight;
        const dx = other.x - expectedX;
        const dy = other.y - expectedY;
        const distance = Math.hypot(dx, dy);
        if (!best || distance < best.distance) best = { piece, other, otherGroup: other.group, dx, dy, distance };
      }
    }
    return best;
  }

  function snapTolerance() {
    const screenFloor = 14 / viewTransform().scale;
    return Math.max(18, screenFloor, Math.min(puzzle.pieceWidth, puzzle.pieceHeight) * 0.28);
  }

  function mergeGroups(target, incoming) {
    for (const piece of incoming.pieces) {
      piece.group = target;
      target.pieces.push(piece);
    }
    groups = groups.filter((group) => group !== incoming);
    target.z = ++zCounter;
  }

  function snapGroup(group) {
    let joins = 0;
    let candidate = nearestConnection(group);
    while (candidate && candidate.distance <= snapTolerance()) {
      for (const piece of group.pieces) {
        piece.x += candidate.dx;
        piece.y += candidate.dy;
      }
      mergeGroups(group, candidate.otherGroup);
      joins += 1;
      candidate = nearestConnection(group);
    }
    // A group dropped close to its place inside the frame settles into it.
    const anchor = group.pieces[0];
    const homeDx = puzzle.homeX + anchor.col * puzzle.pieceWidth - anchor.x;
    const homeDy = puzzle.homeY + anchor.row * puzzle.pieceHeight - anchor.y;
    const settled = groups.length > 1 && Math.hypot(homeDx, homeDy) <= snapTolerance()
      && (Math.abs(homeDx) > 0.01 || Math.abs(homeDy) > 0.01);
    if (settled) {
      for (const piece of group.pieces) {
        piece.x += homeDx;
        piece.y += homeDy;
      }
    }
    nearbyJoin = null;
    updateSelectedUI();
    updateStats();
    if (settled && joins === 0) setMessage('Placed in the frame.', 'info');
    if (joins > 0 && groups.length > 1) {
      setMessage(`${joins === 1 ? 'Pieces joined' : `${joins} joins made`} · ${pieces.length - groups.length} of ${pieces.length - 1} connections complete.`, 'success');
    }
    if (groups.length === 1) completePuzzle();
    return joins;
  }

  function completePuzzle() {
    if (won) return;
    won = true;
    wonAt = performance.now();
    stopTimer();
    drag = null;
    selected = null;
    canvas.classList.remove('dragging');
    for (const piece of pieces) {
      piece.x = puzzle.homeX + piece.col * puzzle.pieceWidth;
      piece.y = puzzle.homeY + piece.row * puzzle.pieceHeight;
    }
    updateSelectedUI();
    updateStats();
    setMessage('Every piece is connected. Picture complete.', 'success');
    ui['result-copy'].textContent = `${sourceName} is whole again · ${SHAPE_NAMES[shape]} · ${pieces.length} pieces.`;
    ui['result-score'].textContent = `${formatTime(elapsedTime())} · ${moves} ${moves === 1 ? 'move' : 'moves'}`;
    const completedGeneration = generation;
    window.setTimeout(() => {
      if (!won || generation !== completedGeneration) return;
      ui.result.hidden = false;
      ui['play-again'].focus();
    }, reducedMotion ? 0 : 700);
  }

  function cycleSelection(direction) {
    if (!groups.length || won || previewVisible) return;
    const ordered = groups.slice().sort((a, b) => a.z - b.z);
    const index = selected ? ordered.indexOf(selected) : -1;
    selected = ordered[(index + direction + ordered.length) % ordered.length];
    nudgeRun = null;
    selected.z = ++zCounter;
    updateSelectedUI();
  }

  function nudgeSelected(dx, dy) {
    if (!selected || won || previewVisible) return;
    if (!moveGroup(selected, dx, dy)) return;
    startTimer();
    if (nudgeRun !== selected) moves += 1;
    snapGroup(selected);
    nudgeRun = selected;
    updateStats();
  }

  function drawTable() {
    ctx.fillStyle = '#090e14';
    ctx.fillRect(0, 0, WORLD.width, WORLD.height);
    ctx.fillStyle = 'rgba(145, 160, 173, 0.055)';
    for (let x = 20; x < WORLD.width; x += 40) {
      for (let y = 20; y < WORLD.height; y += 40) {
        ctx.beginPath();
        ctx.arc(x, y, 0.75, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.strokeStyle = 'rgba(145, 160, 173, 0.12)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, WORLD.width - 1, WORLD.height - 1);
  }

  function drawHomeMarks() {
    if (!puzzle) return;
    const x = puzzle.homeX;
    const y = puzzle.homeY;
    const right = x + puzzle.width;
    const bottom = y + puzzle.height;
    const length = 18;
    ctx.save();
    ctx.strokeStyle = 'rgba(131, 221, 178, 0.2)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - 8, y + length); ctx.lineTo(x - 8, y - 8); ctx.lineTo(x + length, y - 8);
    ctx.moveTo(right - length, y - 8); ctx.lineTo(right + 8, y - 8); ctx.lineTo(right + 8, y + length);
    ctx.moveTo(right + 8, bottom - length); ctx.lineTo(right + 8, bottom + 8); ctx.lineTo(right - length, bottom + 8);
    ctx.moveTo(x + length, bottom + 8); ctx.lineTo(x - 8, bottom + 8); ctx.lineTo(x - 8, bottom - length);
    ctx.stroke();
    ctx.restore();
  }

  function drawGuide() {
    if (!guideVisible || won) return;
    ctx.save();
    ctx.globalAlpha = 0.1;
    ctx.drawImage(source, puzzle.homeX, puzzle.homeY, puzzle.width, puzzle.height);
    ctx.globalAlpha = 0.22;
    ctx.strokeStyle = '#83ddb2';
    ctx.setLineDash([4, 6]);
    ctx.lineWidth = 1;
    ctx.strokeRect(puzzle.homeX, puzzle.homeY, puzzle.width, puzzle.height);
    for (let col = 1; col < puzzle.cols; col += 1) {
      const x = puzzle.homeX + col * puzzle.pieceWidth;
      ctx.beginPath(); ctx.moveTo(x, puzzle.homeY); ctx.lineTo(x, puzzle.homeY + puzzle.height); ctx.stroke();
    }
    for (let row = 1; row < puzzle.rows; row += 1) {
      const y = puzzle.homeY + row * puzzle.pieceHeight;
      ctx.beginPath(); ctx.moveTo(puzzle.homeX, y); ctx.lineTo(puzzle.homeX + puzzle.width, y); ctx.stroke();
    }
    ctx.restore();
  }

  function drawPreview() {
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.fillRect(puzzle.homeX - 10, puzzle.homeY - 10, puzzle.width + 20, puzzle.height + 20);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 25;
    ctx.drawImage(source, puzzle.homeX, puzzle.homeY, puzzle.width, puzzle.height);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#f0c783';
    ctx.lineWidth = 1;
    ctx.strokeRect(puzzle.homeX - 0.5, puzzle.homeY - 0.5, puzzle.width + 1, puzzle.height + 1);
    ctx.restore();
  }

  function drawPiece(piece) {
    ctx.drawImage(
      piece.sprite,
      piece.x - piece.margin,
      piece.y - piece.margin,
      piece.width + piece.margin * 2,
      piece.height + piece.margin * 2,
    );
    if (selected && piece.group === selected && !won) {
      ctx.save();
      ctx.translate(piece.x, piece.y);
      ctx.strokeStyle = 'rgba(131, 221, 178, 0.85)';
      ctx.lineWidth = 1.7;
      ctx.stroke(piece.path);
      ctx.restore();
    }
  }

  function drawNearbyJoin() {
    if (!nearbyJoin || !drag) return;
    ctx.save();
    ctx.strokeStyle = '#f0c783';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([5, 5]);
    for (const piece of [nearbyJoin.piece, nearbyJoin.other]) {
      ctx.save();
      ctx.translate(piece.x, piece.y);
      ctx.stroke(piece.path);
      ctx.restore();
    }
    ctx.restore();
  }

  function draw() {
    ctx.clearRect(0, 0, view.width, view.height);
    ctx.fillStyle = '#090e14';
    ctx.fillRect(0, 0, view.width, view.height);
    if (!puzzle) return;
    const transform = viewTransform();
    ctx.save();
    ctx.translate(transform.x, transform.y);
    ctx.scale(transform.scale, transform.scale);
    ctx.beginPath();
    ctx.rect(0, 0, WORLD.width, WORLD.height);
    ctx.clip();
    drawTable();
    if (previewVisible) {
      drawPreview();
    } else {
      drawHomeMarks();
      drawGuide();
      const ordered = groups.slice().sort((a, b) => a.z - b.z);
      for (const group of ordered) for (const piece of group.pieces) drawPiece(piece);
      drawNearbyJoin();
      if (won && performance.now() - wonAt > 350) {
        ctx.drawImage(source, puzzle.homeX, puzzle.homeY, puzzle.width, puzzle.height);
      }
    }
    ctx.restore();
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (won || previewVisible || event.button !== 0 || drag) return;
    const point = pointerPosition(event);
    const piece = findPiece(point);
    if (!piece) {
      selected = null;
      updateSelectedUI();
      return;
    }
    event.preventDefault();
    selected = piece.group;
    selected.z = ++zCounter;
    drag = {
      pointerId: event.pointerId,
      group: selected,
      last: point,
      moved: false,
      startPositions: selected.pieces.map((item) => ({ piece: item, x: item.x, y: item.y })),
    };
    nudgeRun = null;
    try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* capture is optional */ }
    canvas.classList.add('dragging');
    updateSelectedUI();
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const point = pointerPosition(event);
    if (!drag.last) drag.last = point;
    const changed = moveGroup(drag.group, point.x - drag.last.x, point.y - drag.last.y);
    drag.last = point;
    drag.moved = drag.moved || changed;
    const candidate = nearestConnection(drag.group);
    nearbyJoin = candidate && candidate.distance <= snapTolerance() * 1.5 ? candidate : null;
  });

  function finishDrag(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const group = drag.group;
    const moved = drag.moved;
    drag = null;
    nearbyJoin = null;
    canvas.classList.remove('dragging');
    try {
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    } catch (error) { /* already released */ }
    if (moved) {
      startTimer();
      moves += 1;
      snapGroup(group);
    }
    updateStats();
  }

  canvas.addEventListener('touchstart', (event) => {
    if (won || previewVisible || event.touches.length !== 1) return;
    const touch = event.touches[0];
    if (findPiece(pointerPosition(touch))) event.preventDefault();
  }, { passive: false });

  canvas.addEventListener('pointerup', finishDrag);
  canvas.addEventListener('pointercancel', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    for (const saved of drag.startPositions) {
      saved.piece.x = saved.x;
      saved.piece.y = saved.y;
    }
    drag = null;
    nearbyJoin = null;
    canvas.classList.remove('dragging');
  });

  canvas.addEventListener('keydown', (event) => {
    if (won || previewVisible) return;
    if (event.key === '[' || event.key === ']') {
      event.preventDefault();
      cycleSelection(event.key === '[' ? -1 : 1);
      return;
    }
    const distance = event.shiftKey ? 32 : 8;
    const directions = {
      ArrowLeft: [-distance, 0],
      ArrowRight: [distance, 0],
      ArrowUp: [0, -distance],
      ArrowDown: [0, distance],
    };
    if (directions[event.key]) {
      event.preventDefault();
      nudgeSelected(...directions[event.key]);
    }
  });

  ui.shuffle.addEventListener('click', () => createPuzzle());
  ui['play-again'].addEventListener('click', () => {
    createPuzzle();
    canvas.focus();
  });

  function chooseImage() {
    ui['file-input'].value = '';
    ui['file-input'].click();
  }
  ui.upload.addEventListener('click', chooseImage);
  ui['result-upload'].addEventListener('click', chooseImage);

  async function decodeImage(file) {
    if ('createImageBitmap' in window) {
      try {
        return await createImageBitmap(file);
      } catch (error) {
        // Some browsers reject otherwise usable formats here; the image element is a useful fallback.
      }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('This image could not be opened. Try a PNG, JPEG, or WebP file.'));
      };
      image.src = url;
    });
  }

  async function loadImageFile(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setMessage('Choose an image file such as PNG, JPEG, WebP, or GIF.', 'error');
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setMessage('That image is over 20 MB. Choose a smaller file for a smoother puzzle.', 'error');
      return;
    }
    const request = ++uploadGeneration;
    setMessage('Preparing your picture…');
    try {
      const decoded = await decodeImage(file);
      const normalized = normalizeImage(decoded);
      if (decoded.close) decoded.close();
      if (request !== uploadGeneration) return;
      setSource(normalized, file.name);
      setMessage(`New picture ready · ${pieces.length} ${SHAPE_NAMES[shape].toLowerCase()} pieces.`);
    } catch (error) {
      if (request !== uploadGeneration) return;
      setMessage(error.message || 'This image could not be opened. Try a different file.', 'error');
    }
  }

  ui['file-input'].addEventListener('change', () => loadImageFile(ui['file-input'].files[0]));

  ui.worktable.addEventListener('dragenter', (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dropDepth += 1;
    ui['drop-note'].hidden = false;
  });
  ui.worktable.addEventListener('dragover', (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  ui.worktable.addEventListener('dragleave', () => {
    dropDepth = Math.max(0, dropDepth - 1);
    if (dropDepth === 0) ui['drop-note'].hidden = true;
  });
  ui.worktable.addEventListener('drop', (event) => {
    event.preventDefault();
    dropDepth = 0;
    ui['drop-note'].hidden = true;
    loadImageFile(event.dataTransfer.files[0]);
  });

  for (const button of shapeButtons) {
    button.addEventListener('click', () => {
      if (shape === button.dataset.shape) return;
      shape = button.dataset.shape;
      createPuzzle();
    });
  }

  ui.difficulty.addEventListener('change', () => {
    pieceCount = Number(ui.difficulty.value);
    createPuzzle();
  });

  ui.preview.addEventListener('click', () => {
    if (won) return;
    previewVisible = !previewVisible;
    drag = null;
    nearbyJoin = null;
    canvas.classList.remove('dragging');
    ui.preview.setAttribute('aria-pressed', String(previewVisible));
    ui.preview.textContent = previewVisible ? 'Hide preview' : 'Show preview';
    updateTableCopy();
  });

  ui.guide.addEventListener('click', () => {
    guideVisible = !guideVisible;
    ui.guide.setAttribute('aria-pressed', String(guideVisible));
    ui.guide.textContent = guideVisible ? 'Hide guide' : 'Show guide';
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && timerRunning) {
      stopTimer();
    } else if (!document.hidden && moves > 0 && !won && !timerRunning) {
      startTimer();
    }
  });

  function frame() {
    updateStats();
    draw();
    requestAnimationFrame(frame);
  }

  setSource(makeDefaultImage(), 'Aurora Lake');
  requestAnimationFrame(frame);
})();
