import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'builtin-sims');
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const METHOD = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** Tool names the session MCP adds itself; a manifest cannot use them. */
export const RESERVED_TOOLS = new Set(['session_status']);

/**
 * Validate a builtin-sims/<slug>/mcp.json manifest (format phygineer-session-mcp@1).
 * Returns the normalized manifest, or throws with a message naming the problem.
 */
export function parseMcpManifest(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || typeof data !== 'object') throw new Error('manifest must be an object');
  if (data.format !== 'phygineer-session-mcp@1') throw new Error('format must be "phygineer-session-mcp@1"');
  if (!Array.isArray(data.tools) || data.tools.length === 0) throw new Error('tools must be a non-empty array');
  const seen = new Set();
  const tools = data.tools.map((tool, i) => {
    const where = `tools[${i}]`;
    if (!tool || typeof tool !== 'object') throw new Error(`${where} must be an object`);
    if (!TOOL_NAME.test(String(tool.name))) throw new Error(`${where}.name must match ${TOOL_NAME}`);
    if (RESERVED_TOOLS.has(tool.name)) throw new Error(`${where}.name "${tool.name}" is reserved`);
    if (seen.has(tool.name)) throw new Error(`${where}.name "${tool.name}" is repeated`);
    seen.add(tool.name);
    if (!METHOD.test(String(tool.method))) throw new Error(`${where}.method must be a function name`);
    const args = tool.args ?? [];
    if (!Array.isArray(args) || !args.every((a) => typeof a === 'string' && a.length > 0)) {
      throw new Error(`${where}.args must be an array of input property names (or "$" for the whole input)`);
    }
    const inputSchema = tool.inputSchema ?? { type: 'object', properties: {} };
    if (!inputSchema || typeof inputSchema !== 'object' || inputSchema.type !== 'object') {
      throw new Error(`${where}.inputSchema must be a JSON Schema with type "object"`);
    }
    if (typeof tool.description !== 'string' || !tool.description.trim()) {
      throw new Error(`${where}.description is required`);
    }
    return {
      name: tool.name,
      title: typeof tool.title === 'string' ? tool.title : undefined,
      description: tool.description,
      method: tool.method,
      args,
      inputSchema,
      readOnly: tool.readOnly === true,
    };
  });
  return {
    enabled: data.enabled === true,
    instructions: typeof data.instructions === 'string' ? data.instructions : '',
    tools,
  };
}

/**
 * Simulations that ship with the site in builtin-sims/<slug>/index.html.
 * They are served exactly like uploaded bundles (same sandbox headers), and an upload for the
 * same experiment takes precedence, so a built-in simulation can be overridden without a deploy.
 */
export function createBuiltinSims({ rootDir = defaultRoot } = {}) {
  const root = path.resolve(rootDir);

  function has(slug) {
    if (!SLUG.test(String(slug))) return false;
    const entry = path.join(root, slug, 'index.html');
    return existsSync(entry) && statSync(entry).isFile();
  }

  /** Absolute path of a file inside the slug's folder, or null if it escapes or does not exist. */
  function resolve(slug, relPath) {
    if (!has(slug)) return null;
    const dir = path.join(root, slug);
    const file = path.resolve(dir, relPath);
    if (file !== dir && !file.startsWith(dir + path.sep)) return null;
    if (!existsSync(file) || !statSync(file).isFile()) return null;
    return file;
  }

  const manifests = new Map();

  /**
   * The session MCP manifest of a built-in simulation, or null when it has none or it is not
   * enabled. Manifests ship with the code, so each is read once; a broken one is logged and
   * treated as absent so it cannot take the page down.
   */
  function mcp(slug) {
    if (!has(slug)) return null;
    if (!manifests.has(slug)) {
      let manifest = null;
      const file = path.join(root, slug, 'mcp.json');
      if (existsSync(file)) {
        try {
          manifest = parseMcpManifest(readFileSync(file, 'utf8'));
        } catch (err) {
          console.error(`Ignoring builtin-sims/${slug}/mcp.json: ${err.message}`);
        }
      }
      manifests.set(slug, manifest?.enabled ? manifest : null);
    }
    return manifests.get(slug);
  }

  /** Slugs of every built-in simulation. */
  function list() {
    if (!existsSync(root)) return [];
    return readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && has(d.name))
      .map((d) => d.name)
      .sort();
  }

  return { has, resolve, mcp, list };
}
