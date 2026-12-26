/*
 * The browser companion as the desktop sees it: the extension's state, clips and tab sets. Everything
 * except loading pages has a way that works without the extension. No DOM; companion-panel.js shows it.
 */
import { createClipInbox } from './clips.js';
import { extension as defaultExtension } from './extension.js';

/**
 * The project open in this tab. The workspace record holds one active project for the whole browser, so
 * another tab that opens a project changes it. Clips have to follow what this tab shows.
 */
export function createTabProject(workspaces) {
  let id = workspaces.getActive()?.id ?? null;
  const stop = workspaces.subscribe(({ reason, activeId }) => {
    if (reason === 'setActive' || (reason === 'create' && !id)) id = activeId;
  });
  return { get: () => (id ? workspaces.get(id) : null), set: (next) => { id = next ?? null; }, stop };
}

/** onEvent(event) hears about imported and waiting clips, with `text` to show. */
export function createCompanion({ docStore, workspaces, project = createTabProject(workspaces), desktopId = null, extension = defaultExtension, storage = globalThis.localStorage, onEvent = () => {} }) {
  const inbox = createClipInbox({
    docStore, workspaces, desktopId, extension, storage,
    desktopLabel: 'Phygineer desktop',
    currentProject: project.get,
    notify(event) {
      const name = event.title || 'a clip';
      onEvent({ ...event, text: event.type === 'clip.imported' ? `Saved “${name}” to ${event.workspaceName}.`
        : event.reason === 'error' ? `“${name}” could not be saved: ${event.message}`
          : event.reason === 'gone' ? `The project for “${name}” is not there any more. Choose another one in App Library, under Browser companion.`
            : `Choose a project for “${name}” in App Library, under Browser companion.` });
    },
  });
  return {
    inbox,
    project,
    status: () => extension.status(),
    projects: () => workspaces.list().filter((item) => item.roots.length),
    onProjects: (fn) => workspaces.subscribe(({ reason }) => { if (reason !== 'update') fn(); }),
    openTabs: async (tabs) => (await extension.call('tabs.restore', { v: 1, tabs })).opened,
    start: () => inbox.start(),
    stop: () => inbox.stop(),
  };
}

/** Addresses typed or pasted one per line, as the tabs of a tab set. */
export function parseTabList(text) {
  return String(text).split('\n').map((line) => /https?:\/\/\S+/i.exec(line)).filter(Boolean)
    .map((match) => ({ url: match[0], title: match.input.replace(match[0], '').replace(/^[\s\-*\t|:]+|[\s\-*\t|:]+$/g, '') || match[0] }));
}
