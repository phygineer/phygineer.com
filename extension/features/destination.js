/*
 * Which project a clip goes to. The extension never guesses: it preselects a project only when the
 * person chose it before and that choice still fits, or when just one project is open. Pure.
 *   desktops: open Phygineer tabs, [{ tabId, desktopId, workspaceId, projects: [{ id, name }], title }].
 *             `projects` is null for a desktop too old to say what it has.
 *   known:    projects seen before, { [desktopId]: [{ id, name }] }, for when no desktop is open
 *   remembered: { desktopId, workspaceId, open: [ids] }, the last choice and what was open then
 */
export const PROJECTS_MAX = 200;

const text = (value, max) => (typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, max) : '');

/** What a desktop says about itself. It is a web page, so nothing in it is trusted. */
export function cleanDesktop(params) {
  const desktopId = text(params?.desktopId, 64) || null;
  if (!Array.isArray(params?.projects)) return { desktopId, label: text(params?.label, 120), workspaceId: null, projects: null };
  const projects = [];
  for (const item of params.projects.slice(0, PROJECTS_MAX)) {
    const id = text(item?.id, 128);
    if (id && !projects.some((project) => project.id === id)) projects.push({ id, name: text(item?.name, 120) || 'Untitled project' });
  }
  const workspaceId = projects.some((project) => project.id === params.workspaceId) ? params.workspaceId : null;
  return { desktopId, label: text(params?.label, 120), workspaceId, projects };
}

export const keyOf = (option) => (option.kind === 'tab' ? `tab:${option.tabId}` : `project:${option.desktopId}:${option.workspaceId}`);

/**
 * { options, selected, reason }. `selected` is a key, or null when the person has to choose.
 * reason: 'remembered', 'only-open', 'ambiguous', 'gone', 'choose' (nothing is open) or 'none'.
 */
export function resolveDestination({ desktops = [], known = {}, remembered = null } = {}) {
  const options = [];
  const add = (desktopId, project) => {
    let option = options.find((item) => item.kind === 'project' && item.desktopId === desktopId && item.workspaceId === project.id);
    if (!option) {
      option = { kind: 'project', desktopId, workspaceId: project.id, name: project.name, tabIds: [] };
      options.push(option);
    }
    return option;
  };
  const live = new Set();
  for (const desktop of desktops) {
    if (!desktop.projects) {
      options.push({ kind: 'tab', tabId: desktop.tabId, desktopId: desktop.desktopId ?? null, name: desktop.title || 'Phygineer', tabIds: [desktop.tabId] });
      continue;
    }
    live.add(desktop.desktopId);
    for (const project of desktop.projects) {
      const option = add(desktop.desktopId, project);
      if (project.id === desktop.workspaceId) option.tabIds.push(desktop.tabId);
    }
  }
  // An open desktop knows its projects best. The remembered list is for the ones that are closed.
  for (const [desktopId, projects] of Object.entries(known)) if (!live.has(desktopId)) for (const project of projects) add(desktopId, project);
  options.sort((a, b) => (b.tabIds.length > 0) - (a.tabIds.length > 0) || a.name.localeCompare(b.name));
  for (const option of options) option.key = keyOf(option);

  const answer = (selected, reason) => ({ options, selected: selected?.key ?? null, reason });
  if (!options.length) return answer(null, 'none');
  const open = options.filter((option) => option.tabIds.length);
  if (remembered?.workspaceId) {
    const old = options.find((option) => option.workspaceId === remembered.workspaceId && option.desktopId === remembered.desktopId);
    if (!old) return answer(null, 'gone');
    const sameTabs = JSON.stringify([...(remembered.open ?? [])].sort()) === JSON.stringify(openProjects(options));
    if (!open.length || old.tabIds.length || sameTabs) return answer(old, 'remembered');
    return answer(null, 'ambiguous'); // Other projects are open now: the old choice may not be what is meant.
  }
  if (open.length === 1) return answer(open[0], 'only-open');
  return answer(null, open.length ? 'ambiguous' : 'choose');
}

export const openProjects = (options) => options.filter((option) => option.tabIds.length).map((option) => option.key).sort();
