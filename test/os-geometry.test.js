import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CASCADE_OFFSET_X,
  CASCADE_OFFSET_Y,
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  SNAP_ZONES,
  applySnap,
  cascadeRect,
  centeredRect,
  clampRect,
  createWorkArea,
  getSnapRect,
  getSnapZone,
  isSnapZone,
  normalizeWindowPlacement,
  resizeRect,
  serializeWindowPlacement,
  unsnap,
  unsnapForDrag,
} from '../public/os/geometry.js';
import { buildShareUrl } from '../public/os/wm.js';

const SCREEN_SIZES = [
  { name: 'small (640x480)', bounds: { x: 0, y: 0, width: 640, height: 480 } },
  { name: 'narrow (390x844)', bounds: { x: 0, y: 0, width: 390, height: 844 } },
  { name: 'laptop (1280x720)', bounds: { x: 0, y: 0, width: 1280, height: 720 } },
  { name: 'desktop (1920x1080)', bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
  { name: 'ultrawide (2560x1440)', bounds: { x: 0, y: 0, width: 2560, height: 1440 } },
  { name: 'odd (1365x767)', bounds: { x: 0, y: 0, width: 1365, height: 767 } },
  { name: 'offset work area', bounds: { x: 24, y: 16, width: 1200, height: 640 } },
];

test('createWorkArea subtracts insets and clamps to non-negative sizes', () => {
  assert.deepEqual(
    createWorkArea({ width: 1280, height: 720 }, { bottom: 88 }),
    { x: 0, y: 0, width: 1280, height: 632 },
  );
  assert.deepEqual(
    createWorkArea({ width: 1000, height: 600 }, { top: 20, right: 30, bottom: 40, left: 10 }),
    { x: 10, y: 20, width: 960, height: 540 },
  );
  assert.deepEqual(
    createWorkArea({ width: 100, height: 80 }, { left: 80, right: 80, top: 60, bottom: 60 }),
    { x: 80, y: 60, width: 0, height: 0 },
  );
  assert.deepEqual(createWorkArea(null), { x: 0, y: 0, width: 0, height: 0 });
});

test('isSnapZone accepts only the seven documented zones', () => {
  for (const zone of SNAP_ZONES) {
    assert.equal(isSnapZone(zone), true);
  }
  assert.equal(SNAP_ZONES.length, 7);
  for (const invalid of [null, undefined, '', 'center', 'bottom', 'top', 42]) {
    assert.equal(isSnapZone(invalid), false);
  }
});

test('clampRect enforces min size, bounds, and small-viewport fitting', () => {
  const bounds = { x: 0, y: 0, width: 1280, height: 720 };

  assert.deepEqual(clampRect({ x: -50, y: -30, width: 500, height: 400 }, bounds), {
    x: 0,
    y: 0,
    width: 500,
    height: 400,
  });

  assert.deepEqual(clampRect({ x: 1100, y: 600, width: 500, height: 400 }, bounds), {
    x: 780,
    y: 320,
    width: 500,
    height: 400,
  });

  // Below minimum size clamps up to minimums.
  assert.deepEqual(clampRect({ x: 100, y: 100, width: 120, height: 90 }, bounds), {
    x: 100,
    y: 100,
    width: MIN_WINDOW_WIDTH,
    height: MIN_WINDOW_HEIGHT,
  });

  // Oversized window shrinks to fit bounds.
  assert.deepEqual(clampRect({ x: 40, y: 40, width: 2000, height: 1200 }, bounds), {
    x: 0,
    y: 0,
    width: 1280,
    height: 720,
  });

  // Viewport smaller than minimum window size shrinks to fit viewport.
  const tiny = { x: 10, y: 10, width: 240, height: 180 };
  assert.deepEqual(clampRect({ x: 50, y: 50, width: 500, height: 400 }, tiny), {
    x: 10,
    y: 10,
    width: 240,
    height: 180,
  });

  // Missing or non-finite values fall back safely.
  assert.deepEqual(clampRect({ x: NaN, y: Infinity }, bounds), {
    x: 0,
    y: 0,
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
  });
});

test('new windows center in the usable area after size constraints', () => {
  const bounds = { x: 10, y: 20, width: 1200, height: 800 };
  assert.deepEqual(centeredRect(bounds), { x: 230, y: 160, width: 760, height: 520 });
  assert.deepEqual(centeredRect(bounds, { width: 1500, height: 400 }),
    { x: 10, y: 220, width: 1200, height: 400 });
});

test('cascadeRect steps predictably, wraps cleanly, and stays within bounds', () => {
  const bounds = { x: 0, y: 0, width: 1280, height: 720 };
  const w0 = cascadeRect(0, bounds);
  const w1 = cascadeRect(1, bounds);
  const w2 = cascadeRect(2, bounds);

  assert.equal(w1.x - w0.x, CASCADE_OFFSET_X);
  assert.equal(w1.y - w0.y, CASCADE_OFFSET_Y);
  assert.equal(w2.x - w1.x, CASCADE_OFFSET_X);
  assert.equal(w2.y - w1.y, CASCADE_OFFSET_Y);

  // Many windows never leave bounds and eventually wrap back to the origin slot.
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const rect = cascadeRect(i, bounds);
    assert.ok(rect.x >= bounds.x && rect.x + rect.width <= bounds.x + bounds.width);
    assert.ok(rect.y >= bounds.y && rect.y + rect.height <= bounds.y + bounds.height);
    seen.add(`${rect.x},${rect.y}`);
  }
  assert.ok(seen.size > 1 && seen.size < 40);
  assert.deepEqual(cascadeRect(-3, bounds), w0);

  // On a compact viewport the window still fits completely.
  const small = { x: 0, y: 0, width: 420, height: 320 };
  const smallRect = cascadeRect(3, small);
  assert.ok(smallRect.x >= 0 && smallRect.x + smallRect.width <= small.width);
  assert.ok(smallRect.y >= 0 && smallRect.y + smallRect.height <= small.height);
});

test('resizeRect supports all 8 edges and anchors opposite edges at min/max limits', () => {
  const bounds = { x: 20, y: 10, width: 1000, height: 700 };
  const start = { x: 200, y: 150, width: 420, height: 300 };

  assert.deepEqual(resizeRect(start, 'e', 80, 0, bounds), {
    x: 200,
    y: 150,
    width: 500,
    height: 300,
  });
  assert.deepEqual(resizeRect(start, 's', 0, 50, bounds), {
    x: 200,
    y: 150,
    width: 420,
    height: 350,
  });
  assert.deepEqual(resizeRect(start, 'w', -50, 0, bounds), {
    x: 150,
    y: 150,
    width: 470,
    height: 300,
  });
  assert.deepEqual(resizeRect(start, 'n', 0, -40, bounds), {
    x: 200,
    y: 110,
    width: 420,
    height: 340,
  });
  assert.deepEqual(resizeRect(start, 'se', 100, 60, bounds), {
    x: 200,
    y: 150,
    width: 520,
    height: 360,
  });
  assert.deepEqual(resizeRect(start, 'nw', -30, -20, bounds), {
    x: 170,
    y: 130,
    width: 450,
    height: 320,
  });
  assert.deepEqual(resizeRect(start, 'ne', 40, -20, bounds), {
    x: 200,
    y: 130,
    width: 460,
    height: 320,
  });
  assert.deepEqual(resizeRect(start, 'sw', -40, 30, bounds), {
    x: 160,
    y: 150,
    width: 460,
    height: 330,
  });

  // Shrinking from west/north past minimum keeps right/bottom edges anchored.
  const shrunkW = resizeRect(start, 'w', 500, 0, bounds);
  assert.equal(shrunkW.width, MIN_WINDOW_WIDTH);
  assert.equal(shrunkW.x + shrunkW.width, start.x + start.width);

  const shrunkN = resizeRect(start, 'n', 0, 500, bounds);
  assert.equal(shrunkN.height, MIN_WINDOW_HEIGHT);
  assert.equal(shrunkN.y + shrunkN.height, start.y + start.height);

  // Expanding past bounds clamps to work-area edges.
  const expanded = resizeRect(start, 'nw', -500, -500, bounds);
  assert.equal(expanded.x, bounds.x);
  assert.equal(expanded.y, bounds.y);
  assert.equal(expanded.x + expanded.width, start.x + start.width);
  assert.equal(expanded.y + expanded.height, start.y + start.height);

  const expandedSE = resizeRect(start, 'se', 1500, 1500, bounds);
  assert.equal(expandedSE.x + expandedSE.width, bounds.x + bounds.width);
  assert.equal(expandedSE.y + expandedSE.height, bounds.y + bounds.height);
});

for (const { name, bounds } of SCREEN_SIZES) {
  test(`getSnapZone hits every zone cleanly at ${name}`, () => {
    const left = bounds.x + 6;
    const right = bounds.x + bounds.width - 6;
    const top = bounds.y + 6;
    const bottom = bounds.y + bounds.height - 6;
    const midX = bounds.x + bounds.width / 2;
    const midY = bounds.y + bounds.height / 2;

    assert.equal(getSnapZone(midX, top, bounds), 'maximize');
    assert.equal(getSnapZone(left, midY, bounds), 'left');
    assert.equal(getSnapZone(right, midY, bounds), 'right');
    assert.equal(getSnapZone(left, top, bounds), 'top-left');
    assert.equal(getSnapZone(right, top, bounds), 'top-right');
    assert.equal(getSnapZone(left, bottom, bounds), 'bottom-left');
    assert.equal(getSnapZone(right, bottom, bounds), 'bottom-right');

    // Dragging slightly past the outer edge still snaps forgivingly.
    assert.equal(getSnapZone(bounds.x - 4, midY, bounds), 'left');
    assert.equal(getSnapZone(midX, bounds.y - 4, bounds), 'maximize');

    // Center of the screen and center-bottom (dock area) do not snap.
    assert.equal(getSnapZone(midX, midY, bounds), null);
    assert.equal(getSnapZone(midX, bottom, bounds), null);

    // Top-edge corner approach hits quarter zones.
    assert.equal(getSnapZone(bounds.x + 28, top, bounds), 'top-left');
    assert.equal(getSnapZone(bounds.x + bounds.width - 28, top, bounds), 'top-right');
    // Bottom-edge corner approach hits bottom quarter zones.
    assert.equal(getSnapZone(bounds.x + 28, bottom, bounds), 'bottom-left');
    assert.equal(getSnapZone(bounds.x + bounds.width - 28, bottom, bounds), 'bottom-right');
  });
}

test('getSnapZone handles empty bounds and non-finite coordinates', () => {
  assert.equal(getSnapZone(0, 0, { x: 0, y: 0, width: 0, height: 0 }), null);
  assert.equal(getSnapZone(NaN, 10, { x: 0, y: 0, width: 1000, height: 600 }), null);
  assert.equal(getSnapZone(10, Infinity, { x: 0, y: 0, width: 1000, height: 600 }), null);
});

test('getSnapRect partitions bounds accurately for halves, quarters, and maximize', () => {
  const odd = { x: 10, y: 20, width: 1365, height: 767 };

  assert.deepEqual(getSnapRect('maximize', odd), odd);

  const left = getSnapRect('left', odd);
  const right = getSnapRect('right', odd);
  assert.equal(left.x, odd.x);
  assert.equal(left.width + right.width, odd.width);
  assert.equal(left.x + left.width, right.x);
  assert.equal(right.x + right.width, odd.x + odd.width);
  assert.equal(left.height, odd.height);
  assert.equal(right.height, odd.height);

  const tl = getSnapRect('top-left', odd);
  const tr = getSnapRect('top-right', odd);
  const bl = getSnapRect('bottom-left', odd);
  const br = getSnapRect('bottom-right', odd);
  assert.equal(tl.width + tr.width, odd.width);
  assert.equal(bl.width + br.width, odd.width);
  assert.equal(tl.height + bl.height, odd.height);
  assert.equal(tr.height + br.height, odd.height);
  assert.equal(br.x + br.width, odd.x + odd.width);
  assert.equal(br.y + br.height, odd.y + odd.height);

  // With a uniform gap, margins and inner gutter match the gap.
  const bounds = { x: 0, y: 0, width: 1000, height: 600 };
  const gLeft = getSnapRect('left', bounds, { gap: 8 });
  const gRight = getSnapRect('right', bounds, { gap: 8 });
  assert.equal(gLeft.x, 8);
  assert.equal(gLeft.y, 8);
  assert.equal(gRight.x - (gLeft.x + gLeft.width), 8);
  assert.equal(gRight.x + gRight.width, 992);
  assert.equal(gLeft.y + gLeft.height, 592);

  assert.equal(getSnapRect('unknown', bounds), null);
});

test('applySnap and unsnap preserve the original floating rect across re-snaps', () => {
  const bounds = { x: 0, y: 0, width: 1280, height: 720 };
  const floating = { x: 140, y: 90, width: 620, height: 440 };

  const left = applySnap({ rect: floating, snap: null, restoreRect: null }, 'left', bounds);
  assert.equal(left.snap, 'left');
  assert.deepEqual(left.rect, { x: 0, y: 0, width: 640, height: 720 });
  assert.deepEqual(left.restoreRect, floating);

  const right = applySnap(left, 'right', bounds);
  assert.equal(right.snap, 'right');
  assert.deepEqual(right.rect, { x: 640, y: 0, width: 640, height: 720 });
  assert.deepEqual(right.restoreRect, floating);

  const max = applySnap(right, 'maximize', bounds);
  assert.equal(max.snap, 'maximize');
  assert.deepEqual(max.rect, bounds);
  assert.deepEqual(max.restoreRect, floating);

  const restored = unsnap(max, bounds);
  assert.equal(restored.snap, null);
  assert.equal(restored.restoreRect, null);
  assert.deepEqual(restored.rect, floating);

  // Unsnapping on a smaller screen clamps the restored rect to fit.
  const smaller = { x: 0, y: 0, width: 500, height: 400 };
  const clampedRestore = unsnap(max, smaller);
  assert.deepEqual(clampedRestore.rect, { x: 0, y: 0, width: 500, height: 400 });
});

test('unsnapForDrag keeps pointer proportionally anchored on the restored title bar', () => {
  const bounds = { x: 0, y: 0, width: 1280, height: 720 };
  const snapped = {
    rect: { x: 0, y: 0, width: 1280, height: 720 },
    snap: 'maximize',
    restoreRect: { x: 200, y: 100, width: 600, height: 400 },
  };

  // Dragging from the horizontal midpoint keeps the cursor at half of the restored width.
  const result = unsnapForDrag(snapped, 640, 24, 16, bounds);
  assert.equal(result.snap, null);
  assert.equal(result.restoreRect, null);
  assert.equal(result.rect.width, 600);
  assert.equal(result.rect.height, 400);
  assert.equal(result.grabOffsetX, 300);
  assert.equal(result.rect.x, 340);
  assert.equal(result.rect.y, 8);
});

test('normalizeWindowPlacement and serializeWindowPlacement round-trip safely', () => {
  const bounds = { x: 0, y: 0, width: 1280, height: 720 };

  const floating = {
    rect: { x: 100, y: 80, width: 640, height: 420 },
    snap: null,
    restoreRect: null,
    minimized: false,
  };
  const savedFloating = serializeWindowPlacement(floating);
  assert.deepEqual(normalizeWindowPlacement(savedFloating, bounds), floating);

  const snapped = {
    rect: { x: 0, y: 0, width: 640, height: 720 },
    snap: 'left',
    restoreRect: { x: 120, y: 60, width: 600, height: 440 },
    minimized: true,
  };
  const savedSnapped = serializeWindowPlacement(snapped);
  assert.deepEqual(normalizeWindowPlacement(savedSnapped, bounds), snapped);

  // Off-screen floating placement gets clamped back inside bounds.
  const offscreen = normalizeWindowPlacement(
    { x: 5000, y: 5000, width: 600, height: 400, snap: null, restoreRect: null, minimized: false },
    bounds,
  );
  assert.deepEqual(offscreen.rect, { x: 680, y: 320, width: 600, height: 400 });

  // Invalid snap zone degrades to floating.
  const badSnap = normalizeWindowPlacement(
    { x: 50, y: 50, width: 500, height: 400, snap: 'bogus', restoreRect: null },
    bounds,
  );
  assert.equal(badSnap.snap, null);
  assert.equal(badSnap.restoreRect, null);

  // Corrupt or missing entries return null.
  assert.equal(normalizeWindowPlacement(null, bounds), null);
  assert.equal(normalizeWindowPlacement({ x: 'nope' }, bounds), null);
});

test('buildShareUrl produces the canonical phygineer.com/apps/<slug> link', () => {
  assert.equal(buildShareUrl('learning-reels'), 'https://phygineer.com/apps/learning-reels');
  assert.equal(buildShareUrl('my app/1'), 'https://phygineer.com/apps/my%20app%2F1');
});
