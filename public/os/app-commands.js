/*
 * Commands that installed apps offer: parameter checks against JSON Schema, and the file changes a
 * write command proposes. An app never writes through a command. It returns the changes it wants,
 * a person reviews them, and the desktop writes them through the dispatcher at the revision the
 * command saw. Pure module: no DOM.
 */
export const PROPOSAL_CHANGES_MAX = 50;
export const PROPOSAL_BYTES_MAX = 4 * 1024 * 1024;

const TYPES = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object', 'null']);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const failed = (code, message, details) => Object.assign(new Error(message), { code, ...(details ? { details } : {}) });
const sizeOf = (text) => new TextEncoder().encode(text).byteLength;

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}
function hasType(value, type) {
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  return typeOf(value) === type;
}

/**
 * The first problem with a value, or ''. Covers what command forms need: type, enum, const,
 * required, properties, additionalProperties, items, and the length and range limits.
 */
export function schemaProblem(value, schema, name = 'params', depth = 0) {
  if (!isObject(schema) || depth > 12) return '';
  const types = (Array.isArray(schema.type) ? schema.type : [schema.type]).filter((type) => TYPES.has(type));
  if (types.length && !types.some((type) => hasType(value, type))) return `${name} must be ${types.join(' or ')}.`;
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => JSON.stringify(item) === JSON.stringify(value))) {
    return `${name} must be one of: ${schema.enum.map(String).join(', ')}.`;
  }
  if ('const' in schema && JSON.stringify(schema.const) !== JSON.stringify(value)) return `${name} must be ${JSON.stringify(schema.const)}.`;
  if (typeof value === 'string') {
    if (value.length < (schema.minLength ?? 0)) return `${name} must have at least ${schema.minLength} characters.`;
    if (value.length > (schema.maxLength ?? Infinity)) return `${name} can have at most ${schema.maxLength} characters.`;
  }
  if (typeof value === 'number') {
    if (value < (schema.minimum ?? -Infinity)) return `${name} must be at least ${schema.minimum}.`;
    if (value > (schema.maximum ?? Infinity)) return `${name} can be at most ${schema.maximum}.`;
  }
  if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0)) return `${name} needs at least ${schema.minItems} items.`;
    if (value.length > (schema.maxItems ?? Infinity)) return `${name} can have at most ${schema.maxItems} items.`;
    for (let i = 0; i < value.length; i++) {
      const problem = schemaProblem(value[i], schema.items, `${name}[${i}]`, depth + 1);
      if (problem) return problem;
    }
  }
  if (isObject(value)) {
    const properties = isObject(schema.properties) ? schema.properties : {};
    for (const key of Array.isArray(schema.required) ? schema.required : []) {
      if (!Object.hasOwn(value, key)) return `${name}.${key} is required.`;
    }
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) {
        const problem = schemaProblem(item, properties[key], `${name}.${key}`, depth + 1);
        if (problem) return problem;
      } else if (schema.additionalProperties === false) return `${name}.${key} is not a parameter of this command.`;
    }
  }
  return '';
}

/** Files a call names: `path`, `paths`, and any text parameter whose schema says "format": "path". */
export function commandPaths(params, schema) {
  const paths = [];
  if (typeof params?.path === 'string') paths.push(params.path);
  if (Array.isArray(params?.paths)) paths.push(...params.paths.filter((item) => typeof item === 'string'));
  for (const [key, property] of Object.entries(isObject(schema?.properties) ? schema.properties : {})) {
    if (property?.format === 'path' && typeof params?.[key] === 'string') paths.push(params[key]);
  }
  return [...new Set(paths)];
}

/** Clean what a write command returned. Nothing in it is trusted. */
export function normalizeChanges(result) {
  if (!isObject(result) || !Array.isArray(result.changes)) {
    throw failed('invalid_args', 'A command that changes files must return { changes: [{ path, content }] }.');
  }
  if (result.changes.length > PROPOSAL_CHANGES_MAX) throw failed('too_large', `A command can propose at most ${PROPOSAL_CHANGES_MAX} file changes.`);
  const seen = new Set();
  let total = 0;
  const changes = result.changes.map((change, i) => {
    if (typeof change?.path !== 'string' || !change.path.startsWith('/')) throw failed('invalid_args', `changes[${i}].path must be a full file path.`);
    if (typeof change.content !== 'string') throw failed('invalid_args', `changes[${i}].content must be text.`);
    if (seen.has(change.path)) throw failed('invalid_args', `${change.path} is changed twice.`);
    seen.add(change.path);
    total += sizeOf(change.content);
    if (total > PROPOSAL_BYTES_MAX) throw failed('too_large', 'The proposed changes are too large.');
    return { path: change.path, content: change.content };
  });
  return { summary: typeof result.summary === 'string' ? result.summary.slice(0, 500) : '', changes };
}

/**
 * Proposals waiting for a person. The agent panel has its own review queue; this one holds only
 * what app commands returned, and applies through the same dispatcher tool.
 */
export function createProposals({ dispatch, authorize = async () => {}, now = () => Date.now(), makeId = () => globalThis.crypto.randomUUID() } = {}) {
  const proposals = new Map();
  const listeners = new Set();
  const emit = (proposal) => { for (const fn of listeners) fn(structuredClone(proposal)); };
  function require(id) {
    const proposal = proposals.get(id);
    if (!proposal) throw failed('not_found', 'That proposal is no longer waiting.');
    return proposal;
  }
  return {
    add({ appId, appTitle, commandId, workspaceId, summary, changes }) {
      const proposal = {
        id: makeId(), status: 'pending', appId, appTitle, commandId, workspaceId, summary, createdAt: now(),
        changes: changes.map((change) => ({ ...change, status: 'pending', error: '' })),
      };
      proposals.set(proposal.id, proposal);
      emit(proposal);
      return structuredClone(proposal);
    },
    get: (id) => (proposals.has(id) ? structuredClone(proposals.get(id)) : null),
    list: ({ workspaceId = null } = {}) => [...proposals.values()].filter((p) => !workspaceId || p.workspaceId === workspaceId).map((p) => structuredClone(p)),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Write the chosen changes. Grants and revisions are checked again, now. */
    async apply(id, { paths = null, signal = null } = {}) {
      const proposal = require(id);
      if (proposal.status !== 'pending') throw failed('conflict', 'That proposal was already answered.');
      proposal.status = 'applying'; // A second click must not write twice.
      await authorize(proposal);
      for (const change of proposal.changes) {
        if (paths && !paths.includes(change.path)) { change.status = 'declined'; continue; }
        const answer = await dispatch.dispatch({
          tool: 'workspace.write_file',
          args: { path: change.path, content: change.content, expectedRev: change.baseRev },
          // The person just approved exactly this content, so it does not wait for a second review.
          caller: { id: proposal.appId, kind: 'ui', workspaceId: proposal.workspaceId },
          signal,
        });
        change.status = answer.ok ? 'applied' : answer.error.code === 'conflict' ? 'conflict' : 'failed';
        change.error = answer.ok ? '' : answer.error.message;
      }
      const chosen = proposal.changes.filter((change) => change.status !== 'declined');
      const applied = chosen.filter((change) => change.status === 'applied').length;
      proposal.status = applied === chosen.length ? 'applied' : applied ? 'partial' : chosen.some((change) => change.status === 'conflict') ? 'conflict' : 'failed';
      emit(proposal);
      return structuredClone(proposal);
    },
    discard(id) {
      const proposal = require(id);
      if (proposal.status === 'applying') throw failed('conflict', 'Those changes are being written.');
      proposals.delete(id);
      emit({ ...proposal, status: 'discarded' });
    },
    /** An uninstalled app leaves nothing to approve. */
    forgetApp(appId) {
      for (const proposal of [...proposals.values()]) if (proposal.appId === appId && proposal.status === 'pending') this.discard(proposal.id);
    },
  };
}
