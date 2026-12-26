/*
 * What an app may ask of its project: open a cited file, put a quote in the document beside it, list and
 * file sources from the inbox, and offer text to the agent. Every path is checked against the project's
 * folders here, so an app can only name files of the project it is open in.
 */
import { isWithinPath, normalizePath } from './fs.js';
import { nextAvailableName } from './files-ops.js';

const fail = (code, message) => Object.assign(new Error(message), { code });
const PDF = /\.pdf$/i;

/** Where a cited or listed path may be: as written, then inside each folder of the project. */
export function pathCandidates(workspace, raw) {
  const text = String(raw ?? '').trim();
  if (!text || text.split('/').includes('..')) return [];
  const all = [`/${text.replace(/^\/+/, '')}`, ...workspace.roots.map((root) => `${root.replace(/\/$/, '')}/${text.replace(/^\/+/, '')}`)];
  return [...new Set(all.map((path) => normalizePath(path)))]
    .filter((path) => workspace.roots.some((root) => path !== root && isWithinPath(path, root)));
}

/** The fields a saved clip has in its front matter (see clips.js), or {} for any other file. */
export function clipFields(markdown) {
  const front = /^---\n([\s\S]*?)\n---/.exec(markdown)?.[1] ?? '';
  const fields = {};
  for (const line of front.split('\n')) {
    const [, key, value] = /^(title|url|captured_at): (.*)$/.exec(line) ?? [];
    if (!key) continue;
    try { fields[key] = String(JSON.parse(value)); } catch { /* Not one of ours. */ }
  }
  return fields;
}

export function createAppRequests({ fs, workspaces, openDocument, insertText, addAgentContext }) {
  async function find(workspace, raw) {
    for (const path of pathCandidates(workspace, raw)) {
      const record = await fs.stat(path).catch(() => null);
      if (record && record.type !== 'folder') return record;
    }
    throw fail('not_found', `"${raw}" is not in this project.`);
  }

  const relative = (workspace, path) => {
    const root = workspace.roots.find((dir) => isWithinPath(path, dir)) ?? '/';
    return path.slice(root === '/' ? 1 : root.length + 1);
  };

  const requests = {
    async 'os.openDocument'(workspace, data) {
      const { path } = await find(workspace, data.path);
      return openDocument({
        workspaceId: workspace.id,
        path,
        appId: typeof data.appId === 'string' && data.appId ? data.appId : undefined,
        page: Number.isInteger(data.page) && data.page > 0 ? data.page : undefined,
        line: Number.isInteger(data.line) && data.line > 0 ? data.line : undefined,
        mode: data.mode === 'readwrite' ? 'readwrite' : 'read',
        placement: ['tab', 'split', 'window'].includes(data.placement) ? data.placement : 'tab',
      });
    },
    async 'os.insertText'(workspace, data) {
      const text = String(data.text ?? '').slice(0, 20_000);
      if (!text) throw fail('invalid_args', 'There is no text to insert.');
      if (!insertText(workspace.id, text)) throw fail('unavailable', 'Open a document in this project first.');
      return { ok: true };
    },
    async 'os.agentContext'(workspace, data) {
      const { item } = data;
      if (!item || !['file', 'excerpt'].includes(item.kind)) throw fail('invalid_args', 'Agent context must be a file or an excerpt.');
      const { path } = await find(workspace, item.path);
      return addAgentContext({
        kind: item.kind,
        workspaceId: workspace.id,
        path,
        revision: item.revision ?? null,
        page: item.page,
        range: item.range,
        text: typeof item.text === 'string' ? item.text.slice(0, 100_000) : undefined,
        label: String(item.label || path).slice(0, 200),
      });
    },
    async 'os.sources'(workspace) {
      const items = [];
      for (const root of workspace.roots) {
        for (const entry of await fs.list(`${root.replace(/\/$/, '')}/Inbox`).catch(() => [])) {
          if (entry.type === 'folder' || !(PDF.test(entry.name) || /\.md$/i.test(entry.name))) continue;
          const fields = PDF.test(entry.name) ? {} : clipFields(await (await fs.readFile(entry.path, { as: 'blob' })).content.text());
          items.push({
            kind: PDF.test(entry.name) ? 'pdf' : 'clip',
            title: fields.title || entry.name,
            url: fields.url || '',
            capturedAt: fields.captured_at || null,
            path: relative(workspace, entry.path),
          });
        }
      }
      return items;
    },
    async 'os.fileSource'(workspace, data) {
      const { path, name } = await find(workspace, data.from);
      const root = workspace.roots.find((dir) => isWithinPath(path, dir));
      const folder = pathCandidates({ roots: [root] }, `${root}/${String(data.to ?? '').split('/').slice(0, -1).join('/') || 'Sources'}`)[0];
      if (!folder) throw fail('invalid_args', 'Choose a folder in this project.');
      await fs.mkdir(folder, { recursive: true });
      const taken = (await fs.list(folder)).map((entry) => entry.name);
      const moved = await fs.move(path, `${folder}/${nextAvailableName(name, taken)}`);
      return { path: relative(workspace, moved?.path ?? `${folder}/${name}`) };
    },
  };

  /** Answer one request from an app that is open in `workspaceId`. */
  return async (type, data, workspaceId) => {
    const workspace = workspaceId ? workspaces.get(workspaceId) : workspaces.getActive();
    if (!workspace) throw fail('unavailable', 'Open a project first.');
    if (!Object.hasOwn(requests, type)) throw fail('unavailable', 'That is not available here.');
    return requests[type](workspace, data);
  };
}
