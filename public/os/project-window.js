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
