/*
 * Make builtin-sims/docs/content.js: the guide pages in content/docs, and a reference of every MCP tool,
 * taken from the definitions the server and the desktop use. `npm run docs` writes it; test/docs.test.js
 * fails when it is out of date.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OS_TOOLS } from '../public/os/agent-tools.js';
import { CONFIRMATION_TOGGLES } from '../public/os/settings.js';
import { SHORTCUTS, searchKeys, shortcutKeys } from '../public/os/shortcuts.js';
import { ALL_WORKSPACE_TOOLS, REVIEWED_WORKSPACE_TOOLS } from '../public/os/workspace-tools.js';
import { createBuiltinSims } from '../src/builtin-sims.js';
import { loadCatalog } from '../src/catalog.js';
import { scopePath } from '../src/mcp-scopes.js';
import { CONNECTION_TOOLS } from '../src/os-mcp.js';

const root = fileURLToPath(new URL('../', import.meta.url));
export const DOCS_FILE = path.join(root, 'builtin-sims/docs/content.js');

const GUIDE = [
  ['Start', ['welcome', 'desktop', 'apps', 'files', 'shortcuts', 'privacy']],
  ['MCP and agents', ['connect', 'access', 'using-tools', 'workspace']],
  ['Build', ['make-apps', 'app-packages', 'app-tools']],
];

const GROUPS = {
  connection: ['Connection', 'Pair, check the connection, and reach the tools of open apps.'],
  desktop: ['Desktop', 'Icons and folders on the desktop.'],
  windows: ['Windows', 'Open, arrange and close windows, and switch desktops.'],
  apps: ['Apps', 'Find and open apps, and make new ones.'],
  files: ['Files', 'Read, write and organize files, and use Trash.'],
  dock: ['Dock', 'Pinned apps.'],
  widgets: ['Widgets', 'Cards on the desktop.'],
  store: ['Store', 'Browse, add and remove apps.'],
  settings: ['Settings', 'Theme and appearance.'],
  notifications: ['Notifications', 'Read, send and clear notifications.'],
  backup: ['Backup', 'Export and restore the whole desktop.'],
  workspace: ['Workspace', 'For an agent limited to one project. Changes are reviewed by the person.'],
};

const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/\s+/g, ' ');

function appsPage(experiments, categories, sims) {
  const sections = categories.map((category) => {
    const rows = experiments.filter((app) => app.category === category.slug).map((app) => {
      const tools = sims.mcp(app.slug)?.tools.length;
      return `| **${cell(app.title)}** | ${cell(app.summary)} | ${tools ? `[${tools} tools](#tools/app/${app.slug})` : '–'} |`;
    });
    return `## ${category.name}\n\n| App | What it does | For agents |\n|---|---|---|\n${rows.join('\n')}`;
  });
  return `# Apps\nEvery app that comes with the desktop.\n\nApps marked with tools can be used by a [connected agent](#connect) while their window is open.\n\n${sections.join('\n\n')}\n`;
}

/** The smaller MCP addresses: one for a category, one for each app with tools. */
function addressTable(experiments, categories, sims) {
  const rows = categories.flatMap((category) => {
    const apps = experiments.filter((app) => app.category === category.slug && sims.mcp(app.slug));
    if (!apps.length) return [];
    return [`| **All ${cell(category.name)}** | \`${scopePath(category.slug)}\` |`, ...apps.map((app) => `| ${cell(app.title)} | \`${scopePath(`${category.slug}/${app.slug}`)}\` |`)];
  });
  return `| Apps | Address |\n|---|---|\n${rows.join('\n')}`;
}

function shortcutsPage() {
  const keys = (list) => list.map((key) => `\`${key}\``).join(' ');
  const rows = [['Search everything', searchKeys(true), searchKeys(false)],
    ...SHORTCUTS.map((item) => [item.label, shortcutKeys(item.id, true), shortcutKeys(item.id, false)])];
  return `# Keyboard shortcuts\nWork without the mouse.\n\n| Action | Mac | Windows and Linux |\n|---|---|---|\n${rows.map(([label, mac, other]) => `| ${cell(label)} | ${keys(mac)} | ${keys(other)} |`).join('\n')}\n`;
}

function splitPage(id, group, source) {
  const [, title, summary, markdown] = /^# (.+)\n+([^\n]+)\n([\s\S]*)$/.exec(source.replace(/\r\n/g, '\n'));
  return { id, group, title, summary, markdown: markdown.trim() };
}

export function buildDocs() {
  const { categories, experiments } = loadCatalog();
  const sims = createBuiltinSims();
  const order = [...experiments].sort((a, b) => a.sort_order - b.sort_order || a.title.localeCompare(b.title, 'en'));
  const confirmations = `| Setting | What it covers |\n|---|---|\n${CONFIRMATION_TOGGLES.map((item) => `| ${cell(item.label)} | ${cell(item.description)} |`).join('\n')}`;
  const addresses = addressTable(order, categories, sims);
  const special = {
    apps: () => appsPage(order, categories, sims),
    shortcuts: shortcutsPage,
    'app-packages': () => {
      const [title, ...rest] = readFileSync(path.join(root, 'docs/webos/app-packages.md'), 'utf8').split('\n');
      // Links into the repository do not work inside the app.
      const body = rest.join('\n').replace(/\]\((\.\.\/\.\.\/)([^)]+)\)/g, '](https://github.com/phygineer/phygineer.com/blob/main/$2)');
      return `${title}\nMake an app others can install, with permissions and commands.\n${body}`;
    },
  };
  const pages = GUIDE.flatMap(([group, ids]) => ids.map((id) => splitPage(id, group,
    (special[id]?.() ?? readFileSync(path.join(root, 'content/docs', `${id}.md`), 'utf8')).replace('{{confirmations}}', () => confirmations).replace('{{addresses}}', () => addresses))));

  const confirmLabel = new Map(CONFIRMATION_TOGGLES.map((item) => [item.key, item.label]));
  const entry = (tool, section, extra = {}) => ({
    name: tool.name, section, title: tool.title || tool.name, description: tool.description,
    access: tool.minAccess ?? null, readOnly: Boolean(tool.readOnly ?? tool.annotations?.readOnlyHint),
    asks: null, schema: tool.inputSchema ?? { type: 'object', properties: {} }, ...extra,
  });
  const apps = order.filter((app) => sims.mcp(app.slug));
  const tools = [
    ...CONNECTION_TOOLS.map((tool) => entry(tool, 'connection', { access: tool.name.startsWith('apps.') ? 'use_apps' : null })),
    ...OS_TOOLS.map((tool) => entry(tool, tool.group, { asks: tool.confirmation ? confirmLabel.get(tool.confirmation) ?? tool.confirmation : null })),
    ...ALL_WORKSPACE_TOOLS.map((tool) => entry(tool, 'workspace', {
      asks: REVIEWED_WORKSPACE_TOOLS.includes(tool.name) || tool.name === 'workspace.propose_changes' ? 'Review of changes' : null,
    })),
    ...apps.flatMap((app) => sims.mcp(app.slug).tools.map((tool) => entry(tool, `app/${app.slug}`, { app: app.slug, access: 'use_apps' }))),
  ];
  const used = new Set(tools.map((tool) => tool.section));
  const missing = [...used].filter((id) => !id.startsWith('app/') && !GROUPS[id]);
  if (missing.length) throw new Error(`Describe these tool groups in scripts/docs-content.mjs: ${missing.join(', ')}`);
  const sections = [
    ...Object.entries(GROUPS).map(([id, [title, summary]]) => ({ id, title, summary, kind: id === 'workspace' ? 'workspace' : 'desktop' })),
    ...apps.map((app) => ({ id: `app/${app.slug}`, title: app.title, summary: app.summary, kind: 'app', app: app.slug, instructions: sims.mcp(app.slug).instructions })),
  ];
  return { pages, sections, tools };
}

export const renderDocs = () => `// Made by scripts/docs-content.mjs. Do not edit: run \`npm run docs\`.\nglobalThis.DOCS = ${JSON.stringify(buildDocs(), null, 1)};\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(DOCS_FILE, renderDocs());
  const { pages, tools } = buildDocs();
  console.log(`Docs: ${pages.length} pages, ${tools.length} tools`);
}
