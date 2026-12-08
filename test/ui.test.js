import assert from 'node:assert/strict';
import test from 'node:test';
import { renderIcon } from '../public/ui.js';

test('renders the gamepad icon as an SVG', () => {
  const icon = renderIcon('gamepad');
  assert.match(icon, /^<svg viewBox="0 0 48 48"/);
  assert.doesNotMatch(icon, /icon-glyph/);
});
