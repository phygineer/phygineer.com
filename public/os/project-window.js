import { showPromptDialog } from './files.js';

export function openProjects({ wm, workspaces, fs, activate, openWorkbench, pair, showFiles, note }) {
  const id = 'projects';
  const existing = wm.getWindow(id);
  if (existing) { existing.focus(); return existing; }

  const content = document.createElement('section');
  content.className = 'os-projects';
  const button = (title, action) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'os-btn os-btn-secondary';
    el.textContent = title;
    el.onclick = () => Promise.resolve().then(action).catch((error) => note(error.message));
    return el;
  };
  const render = () => {
    const active = workspaces.getActive();
    const create = button('New project', async () => {
      const name = await showPromptDialog({ title: 'New project', label: 'Project name', confirmLabel: 'Continue' });
      if (!name) return;
      const fallback = '/Projects/' + name.replace(/[\\/]/g, ' ').replace(/^\.+$/, 'Project');
      const root = await showPromptDialog({ title: 'Project folder', label: 'Folder path', initialValue: fallback, confirmLabel: 'Create project' });
      if (!root) return;
      const meta = await fs.mkdir(root, { recursive: true });
      const project = await workspaces.create({ name, roots: [meta.path] });
      await activate(project);
    });
    content.replaceChildren(create);
    for (const project of workspaces.list()) {
      const row = document.createElement('div');
      row.className = 'os-project-row';
      const label = document.createElement('span');
      label.textContent = project.roots.join(', ');
      row.append(button(project.name, () => activate(project)), label);
      if (active?.id === project.id) {
        row.append(
          button('Open folder', () => showFiles()?.reveal(project.roots[0])),
          button('Workbench demo', () => openWorkbench(project)),
          button('Pair workspace agent', () => pair(project)),
        );
      }
      content.append(row);
    }
  };
  render();
  const unsubscribe = workspaces.subscribe(render);
  return wm.open({ id, title: 'Projects', icon: 'database', content, width: 660, height: 420, showShare: false, onClose: unsubscribe });
}

export function openPackages({ wm, registry, onChange, note }) {
  const id = 'app-packages';
  const existing = wm.getWindow(id);
  if (existing) { existing.focus(); return existing; }
  const content = document.createElement('section');
  content.className = 'os-projects';
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.zip,.phyapp';
  input.setAttribute('aria-label', 'Install or update an app package');
  const list = document.createElement('div');
  const run = async (operation) => {
    try {
      await operation();
      onChange();
      render();
    } catch (error) {
      note(error.message);
    }
  };
  const render = () => {
    list.replaceChildren();
    for (const record of registry.list().filter((item) => item.activeManifest)) {
      const row = document.createElement('div');
      row.className = 'os-project-row';
      row.textContent = record.activeManifest.title + ' ' + record.activeVersion;
      const rollback = document.createElement('button');
      rollback.className = 'os-btn os-btn-secondary';
      rollback.textContent = 'Roll back';
      rollback.onclick = () => void run(() => registry.rollback(record.id));
      row.append(rollback);
      list.append(row);
    }
  };
  input.onchange = async () => {
    const file = input.files?.[0];
    if (file) await run(async () => registry.install(await file.arrayBuffer()));
    input.value = '';
  };
  const label = document.createElement('label');
  label.textContent = 'Install or update a package ';
  label.append(input);
  content.append(label, list);
  render();
  return wm.open({ id, title: 'App packages', icon: 'puzzle', content, width: 540, height: 400, showShare: false });
}
