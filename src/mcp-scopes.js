/**
 * Smaller MCP endpoints: /<category>/mcp serves the tools of a category's apps, and
 * /<category>/<app>/mcp those of one app. They come from the catalog and the apps' mcp.json files,
 * so an app that gets tools gets its address too. /mcp stays the whole desktop.
 */

const SCOPE_ID = /^[a-z0-9][a-z0-9-]{0,99}(?:\/[a-z0-9][a-z0-9-]{0,99})?$/;

export const isScopeId = (value) => typeof value === 'string' && SCOPE_ID.test(value);
export const scopePath = (id) => (id ? `/${id}/mcp` : '/mcp');

/** The scope id a resource URL (…/tools/notes/mcp) stands for; null for /mcp and anything else. */
export function scopeOfResource(resource) {
  let pathname = '';
  try {
    pathname = new URL(resource).pathname.replace(/\/$/, '');
  } catch {
    return null;
  }
  const id = pathname.endsWith('/mcp') ? pathname.slice(1, -'/mcp'.length) : '';
  return isScopeId(id) ? id : null;
}

/** resolve(id) gives { id, title, apps: [{ slug, title, manifest }] }, or null when no app there has tools. */
export function createMcpScopes({ repo, builtinSims }) {
  const withTools = (apps) => apps
    .map((app) => ({ slug: app.slug, title: app.title, manifest: builtinSims.mcp(app.slug) }))
    .filter((app) => app.manifest);

  async function appsIn(category) {
    const out = [];
    for (let page = 1; ; page++) {
      const { items, pagination } = await repo.listExperiments({ category, page, limit: 50 });
      out.push(...items);
      if (page >= pagination.totalPages) return out;
    }
  }

  async function resolve(id) {
    if (!isScopeId(id)) return null;
    const [category, slug] = id.split('/');
    if (slug) {
      const app = await repo.getExperiment(slug);
      if (!app || app.category_slug !== category) return null;
      const apps = withTools([app]);
      return apps.length ? { id, title: app.title, apps } : null;
    }
    const info = await repo.getCategory(category);
    const apps = info ? withTools(await appsIn(category)) : [];
    return apps.length ? { id, title: `the ${info.name} apps`, apps } : null;
  }

  return { resolve };
}
