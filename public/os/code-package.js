/*
 * Author an installable phygineer-package@1 from a static Code Studio project.
 * Maps the Code Studio command shape {id,title,params,effect} onto the package
 * manifest commands {name,description,inputSchema}. Pure module.
 */
import { PACKAGE_FORMAT, parseSemver, validateManifest } from './packages.js';

const COMMAND_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const EFFECTS = new Set(['read', 'write']);

export const DEFAULT_CODE_PACKAGE_COMMAND = Object.freeze({
  id: 'openPreview',
  title: 'Open preview',
  params: { type: 'object', properties: { path: { type: 'string', description: 'HTML file to preview' } } },
  effect: 'read',
});

export const DEFAULT_CODE_FILE_HANDLER = Object.freeze({
  mime: 'text/html',
  extensions: ['.html', '.htm'],
  command: 'openPreview',
});

export function bumpSemver(version, part = 'patch') {
  const parsed = parseSemver(version);
  if (part === 'major') return `${parsed.major + 1}.0.0`;
  if (part === 'minor') return `${parsed.major}.${parsed.minor + 1}.0`;
  return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
}

export function validateCommandDecl(raw, index = 0) {
  const errors = {};
  if (!raw || typeof raw !== 'object') {
    return { errors: { command: 'Command is required.' }, value: null };
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!COMMAND_ID_RE.test(id)) errors.id = 'Use a short command id such as openPreview.';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!title) errors.title = 'Give the command a title.';
  const effect = raw.effect === 'write' ? 'write' : raw.effect === 'read' ? 'read' : '';
  if (!EFFECTS.has(effect)) errors.effect = 'Effect must be read or write.';
  let params = raw.params;
  if (params === undefined || params === null) params = { type: 'object', properties: {} };
  if (!params || typeof params !== 'object' || Array.isArray(params) || params.type !== 'object') {
    errors.params = 'Params must be a JSON Schema object.';
  }
  if (Object.keys(errors).length) return { errors, value: null, index };
  return {
    errors: {},
    value: { id, title, params, effect },
  };
}

export function commandToManifest(command) {
  const checked = validateCommandDecl(command);
  if (!checked.value) throw new Error(Object.values(checked.errors)[0]);
  return {
    name: checked.value.id,
    description: checked.value.title,
    inputSchema: checked.value.params,
  };
}

export function validatePackageDraft(draft = {}) {
  const fieldErrors = {};
  const id = typeof draft.id === 'string' ? draft.id.trim() : '';
  const version = typeof draft.version === 'string' ? draft.version.trim() : '';
  const title = typeof draft.title === 'string' ? draft.title.trim() : '';
  const summary = typeof draft.summary === 'string' ? draft.summary.trim() : '';
  const icon = typeof draft.icon === 'string' && draft.icon.trim() ? draft.icon.trim() : 'code';
  const entry = typeof draft.entry === 'string' && draft.entry.trim() ? draft.entry.trim() : 'index.html';

  let manifestCommands = [];
  try {
    manifestCommands = (Array.isArray(draft.commands) ? draft.commands : [])
      .map((cmd) => {
        const checked = validateCommandDecl(cmd);
        return checked.value ? commandToManifest(checked.value) : null;
      })
      .filter(Boolean);
  } catch (err) {
    fieldErrors.commands = err.message;
  }

  if (id && version && title) {
    try {
      validateManifest({
        format: PACKAGE_FORMAT,
        id,
        version,
        title,
        summary,
        icon,
        entry,
        assets: Array.isArray(draft.assets) ? draft.assets : [],
        fileHandlers: draft.fileHandlers,
        commands: manifestCommands,
        permissions: draft.permissions,
      });
    } catch (err) {
      const message = err?.message || 'Invalid package.';
      if (/package id/i.test(message)) fieldErrors.id = message;
      else if (/version/i.test(message)) fieldErrors.version = message;
      else if (/title/i.test(message)) fieldErrors.title = message;
      else if (/summary/i.test(message)) fieldErrors.summary = message;
      else if (/entry/i.test(message)) fieldErrors.entry = message;
      else if (/fileHandler/i.test(message) || /mime/i.test(message) || /extension/i.test(message)) {
        fieldErrors.fileHandlers = message;
      } else if (/command/i.test(message)) fieldErrors.commands = message;
      else fieldErrors.form = message;
    }
  }

  if (!id) fieldErrors.id = 'Package id is required (for example org.example.site).';
  if (!version) fieldErrors.version = 'Version is required (for example 1.0.0).';
  else {
    try {
      parseSemver(version);
    } catch {
      fieldErrors.version = 'Version must be semantic (1.0.0).';
    }
  }
  if (!title) fieldErrors.title = 'Name is required.';
  if (!entry.toLowerCase().endsWith('.html') && !entry.toLowerCase().endsWith('.htm')) {
    fieldErrors.entry = 'Entry must be an HTML file.';
  }

  const commands = Array.isArray(draft.commands) ? draft.commands : [DEFAULT_CODE_PACKAGE_COMMAND];
  commands.forEach((cmd, i) => {
    const checked = validateCommandDecl(cmd, i);
    for (const [key, message] of Object.entries(checked.errors)) {
      fieldErrors[`commands.${i}.${key}`] = message;
    }
  });

  return { ok: Object.keys(fieldErrors).length === 0, fieldErrors };
}

export function buildCodePackageManifest(draft = {}) {
  const commands = Array.isArray(draft.commands) && draft.commands.length
    ? draft.commands
    : [DEFAULT_CODE_PACKAGE_COMMAND];
  const fileHandlers = Array.isArray(draft.fileHandlers) && draft.fileHandlers.length
    ? draft.fileHandlers
    : [{ ...DEFAULT_CODE_FILE_HANDLER, command: commands[0].id }];
  const raw = {
    format: PACKAGE_FORMAT,
    id: String(draft.id || '').trim(),
    version: String(draft.version || '').trim(),
    title: String(draft.title || '').trim(),
    summary: String(draft.summary || '').trim(),
    icon: String(draft.icon || 'code').trim() || 'code',
    entry: String(draft.entry || 'index.html').trim(),
    assets: Array.isArray(draft.assets) ? draft.assets : [],
    fileHandlers,
    commands: commands.map(commandToManifest),
    permissions: Array.isArray(draft.permissions) ? draft.permissions : [],
    dataVersion: 1,
  };
  return validateManifest(raw);
}

export function collectPackageAssets(projectFiles, entry) {
  const names = projectFiles instanceof Map ? [...projectFiles.keys()] : Object.keys(projectFiles || {});
  const assets = [];
  for (const name of names) {
    const path = String(name).replace(/^\/+/, '');
    if (!path || path === 'manifest.json' || path === entry) continue;
    assets.push(path);
  }
  return assets.sort();
}

export function buildPackageFileMap(projectFiles, manifest) {
  const files = {};
  const source = projectFiles instanceof Map ? Object.fromEntries(projectFiles) : projectFiles || {};
  files['manifest.json'] = JSON.stringify(manifest, null, 2);
  const entryContent = source[manifest.entry];
  if (entryContent == null) {
    throw new Error(`Entry file "${manifest.entry}" is missing from the project.`);
  }
  files[manifest.entry] = typeof entryContent === 'string' ? entryContent : entryContent.content ?? entryContent.text;
  for (const asset of manifest.assets) {
    const content = source[asset];
    if (content == null) throw new Error(`Asset "${asset}" is missing from the project.`);
    files[asset] = typeof content === 'string' ? content : content.content ?? content.text ?? content.bytes;
  }
  return files;
}
