/*
 * Research, Data, and Code project templates plus a seeded sample research
 * project. Demo records are flagged `demo: true` so reset never touches
 * user projects. Pure helpers; fs/workspaces are injected.
 */

export const DEMO_ID_RESEARCH = 'ws_demo_research';
export const DEMO_ID_DATA = 'ws_demo_data';
export const DEMO_ID_CODE = 'ws_demo_code';

export const TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'research',
    title: 'Research',
    description: 'PDF sources, notes, and a citations inbox.',
    root: '/Projects/Research',
    icon: 'book',
  }),
  Object.freeze({
    id: 'data',
    title: 'Data',
    description: 'Spreadsheets and CSV workbooks.',
    root: '/Projects/Data',
    icon: 'table',
  }),
  Object.freeze({
    id: 'code',
    title: 'Code',
    description: 'A static site you can edit and preview.',
    root: '/Projects/Code',
    icon: 'code',
  }),
]);

const SAMPLE_BRIEF = `# Sample research brief

This seeded project is safe to reset. Open the PDF beside this note, pin a
passage to Agent context, and draft a cited summary.

## Sources

- [[sources/sample.pdf]] — synthetic one-page brief (page 1)
`;

const SAMPLE_PDF = `%PDF-1.1
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 143>>stream
BT /F1 18 Tf 72 720 Td (Phygineer sample research) Tj /F1 12 Tf 0 -28 Td (Synthetic PDF page 1. The east well is the deepest at 20.25 m.) Tj ET
endstream
endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF
`;

const SALES_CSV = `region,quarter,revenue
North,Q1,1200
North,Q2,1350
South,Q1,980
South,Q2,1105
`;

const COSTS_CSV = `region,quarter,cost
North,Q1,800
North,Q2,820
South,Q1,640
South,Q2,700
`;

const CODE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Sample site</title>
    <link rel="stylesheet" href="styles.css">
  </head>
  <body>
    <h1>Sample Code project</h1>
    <p id="status">Ready.</p>
    <script src="app.js"></script>
  </body>
</html>
`;

const CODE_CSS = `body { font-family: system-ui, sans-serif; margin: 2rem; }
h1 { color: #1d4ed8; }
`;

const CODE_JS = `console.log('Sample Code project loaded');
const status = document.getElementById('status');
if (status) status.textContent = 'Preview is running in the sandbox.';
`;

function encoder() {
  return new TextEncoder();
}

export function templateRoot(kind) {
  const row = TEMPLATES.find((item) => item.id === kind);
  return row ? row.root : null;
}

export function isDemoWorkspace(workspace) {
  return Boolean(workspace?.demo);
}

async function writeText(fs, path, text) {
  await fs.writeFile(path, encoder().encode(text));
}

async function ensureDir(fs, path) {
  await fs.mkdir(path, { recursive: true });
}

export async function seedTemplateFiles(fs, kind) {
  if (kind === 'research') {
    await ensureDir(fs, '/Projects/Research/sources');
    await ensureDir(fs, '/Projects/Research/Inbox');
    await writeText(fs, '/Projects/Research/brief.md', SAMPLE_BRIEF);
    await writeText(fs, '/Projects/Research/sources/sample.pdf', SAMPLE_PDF);
    return ['/Projects/Research/brief.md', '/Projects/Research/sources/sample.pdf'];
  }
  if (kind === 'data') {
    await ensureDir(fs, '/Projects/Data');
    await writeText(fs, '/Projects/Data/sales.csv', SALES_CSV);
    await writeText(fs, '/Projects/Data/costs.csv', COSTS_CSV);
    return ['/Projects/Data/sales.csv', '/Projects/Data/costs.csv'];
  }
  if (kind === 'code') {
    await ensureDir(fs, '/Projects/Code');
    await writeText(fs, '/Projects/Code/index.html', CODE_HTML);
    await writeText(fs, '/Projects/Code/styles.css', CODE_CSS);
    await writeText(fs, '/Projects/Code/app.js', CODE_JS);
    return ['/Projects/Code/index.html', '/Projects/Code/styles.css', '/Projects/Code/app.js'];
  }
  throw new Error(`Unknown template: ${kind}`);
}

function demoSpec(kind) {
  if (kind === 'research') {
    return {
      id: DEMO_ID_RESEARCH,
      name: 'Sample Research',
      roots: ['/Projects/Research'],
      template: 'research',
      demo: true,
      recent: [
        { path: '/Projects/Research/brief.md', appId: 'notes' },
        { path: '/Projects/Research/sources/sample.pdf', appId: 'pdf-studio' },
      ],
      tabs: [
        {
          id: 'tab-demo-brief',
          workspaceId: DEMO_ID_RESEARCH,
          path: '/Projects/Research/brief.md',
          appId: 'notes',
          placement: 'tab',
          pinned: true,
          view: null,
        },
        {
          id: 'tab-demo-pdf',
          workspaceId: DEMO_ID_RESEARCH,
          path: '/Projects/Research/sources/sample.pdf',
          appId: 'pdf-studio',
          placement: 'split',
          pinned: false,
          view: { page: 1 },
        },
      ],
      activeTabId: 'tab-demo-brief',
      split: { primaryId: 'tab-demo-brief', secondaryId: 'tab-demo-pdf', ratio: 0.5 },
      detailPane: 'preview',
    };
  }
  if (kind === 'data') {
    return {
      id: DEMO_ID_DATA,
      name: 'Sample Data',
      roots: ['/Projects/Data'],
      template: 'data',
      demo: true,
      recent: [{ path: '/Projects/Data/sales.csv', appId: 'sheets' }],
      tabs: [
        {
          id: 'tab-demo-sales',
          workspaceId: DEMO_ID_DATA,
          path: '/Projects/Data/sales.csv',
          appId: 'sheets',
          placement: 'tab',
          pinned: false,
          view: null,
        },
      ],
      activeTabId: 'tab-demo-sales',
    };
  }
  if (kind === 'code') {
    return {
      id: DEMO_ID_CODE,
      name: 'Sample Code',
      roots: ['/Projects/Code'],
      template: 'code',
      demo: true,
      recent: [{ path: '/Projects/Code/index.html', appId: 'code-studio' }],
      tabs: [
        {
          id: 'tab-demo-html',
          workspaceId: DEMO_ID_CODE,
          path: '/Projects/Code/index.html',
          appId: 'code-studio',
          placement: 'tab',
          pinned: false,
          view: null,
        },
      ],
      activeTabId: 'tab-demo-html',
    };
  }
  return null;
}

async function upsertDemo(workspaces, spec) {
  const existing = workspaces.get(spec.id);
  if (existing) {
    return workspaces.update(spec.id, spec);
  }
  return workspaces.create(spec);
}

export async function seedSampleResearch(fs, workspaces) {
  await seedTemplateFiles(fs, 'research');
  return upsertDemo(workspaces, demoSpec('research'));
}

export async function seedDemoProject(fs, workspaces, kind) {
  await seedTemplateFiles(fs, kind);
  const spec = demoSpec(kind);
  if (!spec) throw new Error(`Unknown template: ${kind}`);
  return upsertDemo(workspaces, spec);
}

/**
 * Recreate demo project files and workspace records. User projects (demo
 * flag unset) are left untouched, including their files.
 */
export async function resetDemoProjects(fs, workspaces) {
  const kept = [];
  for (const project of workspaces.list()) {
    if (isDemoWorkspace(project)) {
      await workspaces.remove(project.id);
      for (const root of project.roots) {
        await fs.remove(root).catch(() => {});
      }
    } else {
      kept.push(project.id);
    }
  }
  const research = await seedSampleResearch(fs, workspaces);
  return { research, keptUserIds: kept };
}

export async function createUserProjectFromTemplate(fs, workspaces, kind, name) {
  const template = TEMPLATES.find((item) => item.id === kind);
  if (!template) throw new Error(`Unknown template: ${kind}`);
  const stamp = Date.now().toString(36);
  const folder = `/Projects/${String(name || template.title).replace(/[\\/]/g, ' ')}-${stamp}`;
  await fs.mkdir(folder, { recursive: true });
  if (kind === 'research') {
    await fs.mkdir(`${folder}/sources`, { recursive: true });
    await fs.mkdir(`${folder}/Inbox`, { recursive: true });
    await writeText(fs, `${folder}/brief.md`, '# New research note\n');
  } else if (kind === 'data') {
    await writeText(fs, `${folder}/workbook.csv`, 'col,value\nA,1\n');
  } else if (kind === 'code') {
    await writeText(fs, `${folder}/index.html`, CODE_HTML);
    await writeText(fs, `${folder}/styles.css`, CODE_CSS);
    await writeText(fs, `${folder}/app.js`, CODE_JS);
  }
  return workspaces.create({
    name: name || template.title,
    roots: [folder],
    template: kind,
    demo: false,
  });
}

export async function countInboxItems(fs, workspaces) {
  let total = 0;
  for (const project of workspaces.list()) {
    for (const root of project.roots) {
      const entries = await fs.list(`${root}/Inbox`).catch(() => []);
      total += entries.length;
    }
  }
  return total;
}
