import assert from 'node:assert/strict';
import test from 'node:test';
import { renderIcon } from '../public/ui.js';

test('renders the gamepad icon as an SVG', () => {
  const icon = renderIcon('gamepad');
  assert.match(icon, /^<svg viewBox="0 0 48 48"/);
  assert.doesNotMatch(icon, /icon-glyph/);
});

test('every built-in icon is a well-formed, decorative 48x48 SVG in the theme colour', async () => {
  const { ICON_SVGS, ICON_NAMES } = await import('../public/icons.js');
  assert.ok(ICON_NAMES.length >= 60, `expected a broad icon set, got ${ICON_NAMES.length}`);
  for (const name of ICON_NAMES) {
    assert.match(name, /^[a-z][a-z0-9-]*$/, `icon name "${name}" should be lowercase`);
    const svg = ICON_SVGS[name];
    assert.match(svg, /^<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">/, name);
    assert.match(svg, /<\/svg>$/, name);
    assert.equal((svg.match(/<svg/g) ?? []).length, 1, `${name} has one <svg>`);
    assert.equal((svg.match(/<g[ >]/g) ?? []).length, (svg.match(/<\/g>/g) ?? []).length, `${name} groups are balanced`);
    assert.doesNotMatch(svg, /#[0-9a-f]{3,6}\b/i, `${name} should use currentColor, not fixed colours`);
    assert.equal(renderIcon(name), svg);
  }
});

test('has a fitting icon for each kind of category on the site', async () => {
  const { ICON_NAMES } = await import('../public/icons.js');
  for (const name of ['wrench', 'circuit', 'sliders', 'scales', 'lock', 'network', 'brain', 'database']) {
    assert.ok(ICON_NAMES.includes(name), `missing ${name}`);
  }
});

test('falls back to an image for URLs and to text for unknown names', () => {
  assert.match(renderIcon('/img/x.png'), /^<img src="\/img\/x.png"/);
  assert.equal(renderIcon('<b>'), '<span class="icon-glyph">&lt;b&gt;</span>');
});
