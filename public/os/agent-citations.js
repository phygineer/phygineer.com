/* Citations of project files in a model's answer: [label](phy-doc:folder/paper.pdf#page=3). Pure module. */

/** Where a citation points: { path, page }, or null. */
export function parseCitation(href) {
  const found = /^phy-doc:([^#]*)(?:#(.*))?$/.exec(href);
  if (!found) return null;
  let path = found[1];
  try { path = decodeURIComponent(path); } catch { /* Not encoded: use it as it is. */ }
  path = path.trim();
  const page = Number(/(?:^|&)page=(\d{1,6})(?:&|$)/.exec(found[2] ?? '')?.[1] ?? 0);
  return path && !/[\0-\x1f]/.test(path) ? { path, page: page || null } : null;
}

/** The Markdown link that cites a file, given its path relative to the project folder. */
export function citation(path, page = null) {
  const address = path.split('/').map((part) => encodeURIComponent(part).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)).join('/');
  return `[${path.split('/').pop().replace(/[[\]]/g, '')}${page ? `, page ${page}` : ''}](phy-doc:${address}${page ? `#page=${page}` : ''})`;
}
