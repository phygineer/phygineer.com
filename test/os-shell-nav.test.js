import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createShellNav, DEFAULT_SHELL_PANE, SHELL_PANE_IDS } from '../public/os/shell-nav.js';

test('shell-nav: registers panes and navigates by frozen ids', () => {
  const nav = createShellNav();
  const mounted = [];
  const unmounted = [];
  for (const id of SHELL_PANE_IDS) {
    nav.registerPane({
      id,
      title: id,
      icon: 'app',
      mount() {
        mounted.push(id);
        return () => unmounted.push(id);
      },
    });
  }
  assert.equal(nav.getPane(), DEFAULT_SHELL_PANE);
  assert.deepEqual(nav.listPanes().map((pane) => pane.id), [...SHELL_PANE_IDS]);
  const dest = nav.navigate('project', { workspaceId: 'ws_a' });
  assert.equal(dest.paneId, 'project');
  assert.equal(dest.params.workspaceId, 'ws_a');
  nav.navigate('agent');
  assert.equal(nav.getPane(), 'agent');
  assert.throws(() => nav.navigate('unknown'), /Unknown shell pane/);
  assert.throws(() => nav.registerPane({ id: 'nope', mount() {} }), /Unknown shell pane/);
});

test('shell-nav: subscribe fires on navigate', () => {
  const nav = createShellNav();
  nav.registerPane({ id: 'home', title: 'Home', icon: 'home', mount: () => () => {} });
  nav.registerPane({ id: 'desktop', title: 'Desktop', icon: 'desktop', mount: () => () => {} });
  const seen = [];
  const stop = nav.subscribe((event) => seen.push(event.paneId));
  nav.navigate('desktop');
  nav.navigate('home');
  stop();
  nav.navigate('desktop');
  assert.deepEqual(seen, ['desktop', 'home']);
});
