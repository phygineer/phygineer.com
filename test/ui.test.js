import assert from 'node:assert/strict';
import test from 'node:test';
import { ICON_NAMES, ICON_SVGS } from '../public/icons.js';
import { DEFAULT_APP_ICON, getIconSvg, resolveIconName } from '../public/os/catalog.js';

test('renders the gamepad icon as an SVG via Web OS catalog helpers', () => {
  assert.equal(resolveIconName('gamepad'), 'gamepad');
  const icon = getIconSvg('gamepad');
  assert.match(icon, /^<svg viewBox="0 0 48 48"/);
  assert.equal(icon, ICON_SVGS.gamepad);
});

test('every built-in icon is a well-formed, decorative 48x48 SVG in the theme colour', () => {
  assert.ok(ICON_NAMES.length >= 60, `expected a broad icon set, got ${ICON_NAMES.length}`);
  for (const name of ICON_NAMES) {
    assert.match(name, /^[a-z][a-z0-9-]*$/, `icon name "${name}" should be lowercase`);
    const svg = ICON_SVGS[name];
    assert.match(svg, /^<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http:\/\/www.w3.org\/2000\/svg">/, name);
    assert.match(svg, /<\/svg>$/, name);
    assert.equal((svg.match(/<svg/g) ?? []).length, 1, `${name} has one <svg>`);
    assert.equal((svg.match(/<g[ >]/g) ?? []).length, (svg.match(/<\/g>/g) ?? []).length, `${name} groups are balanced`);
    assert.doesNotMatch(svg, /#[0-9a-f]{3,6}\b/i, `${name} should use currentColor, not fixed colours`);
    assert.equal(getIconSvg(name), svg);
  }
});

test('has a fitting icon for each kind of category on the site', () => {
  for (const name of ['wrench', 'circuit', 'sliders', 'scales', 'lock', 'network', 'brain', 'database']) {
    assert.ok(ICON_NAMES.includes(name), `missing ${name}`);
  }
});

test('falls back safely to the default icon for unknown names, URLs, and HTML strings', () => {
  for (const bad of ['/img/x.png', '<b>', 'toString', '__proto__', '']) {
    assert.equal(resolveIconName(bad), DEFAULT_APP_ICON, bad);
    assert.equal(getIconSvg(bad), ICON_SVGS[DEFAULT_APP_ICON], bad);
  }
  assert.equal(resolveIconName('missing', 'atom'), 'atom');
  assert.equal(getIconSvg('missing', 'atom'), ICON_SVGS.atom);
});
