/* A project with real storage, files, grants and dispatcher, and a model that follows a script. */
import { createDispatcher, createGrants } from '../public/os/dispatch.js';
import { createDocStore } from '../public/os/doc-store.js';
import { createFs, watchFs } from '../public/os/fs.js';
import { createMemoryBlobStore } from '../public/os/opfs-blobs.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { createAgentController } from '../public/os/workbench-core.js';
import { registerWorkspaceTools } from '../public/os/workspace-tools.js';

// Set to try the agent with another reviewed-changes store, such as the finished one.
const { createProposalStore } = await import(process.env.PROPOSALS_MODULE ?? '../public/os/workbench-proposals-fixture.js');

export const WORKSPACE = Object.freeze({ id: 'ws1', name: 'Research', roots: ['/Research'] });

/** Each turn is a list of events, or a function of the request that returns or generates them. */
export function scriptedProvider(turns, info = {}) {
  const requests = [];
  return {
    requests,
    describe: () => ({
      id: 'test', label: 'Test model', kind: 'local', destination: 'this device', models: [{ id: 'm1', label: 'M1', maxOutput: 1000 }],
      capabilities: { tools: true, streaming: true, plan: true }, ...info,
    }),
    async *stream(request) {
      requests.push(request);
      const turn = turns[requests.length - 1] ?? [];
      for await (const event of typeof turn === 'function' ? turn(request) : turn) yield event;
      yield { type: 'done' };
    },
  };
}

let calls = 0;
export const say = (text) => ({ type: 'text', text });
export const use = (name, args) => ({ type: 'tool_call', id: `c${++calls}`, name: name.includes('.') ? name : `workspace.${name}`, args });

export async function project({ files = {}, turns = [], info, store = createStore(createMemoryBackend()), locks = null, now, extractPdfText } = {}) {
  const fs = watchFs(createFs(store, { blobs: createMemoryBlobStore() }), () => {});
  for (const [path, content] of Object.entries(files)) await fs.writeFile(path, content, { createParents: true });
  const docStore = createDocStore(fs, { store });
  const grants = createGrants();
  const real = createDispatcher({ grants });
  const seen = [];
  const dispatcher = { dispatch: (request) => { seen.push(request); return real.dispatch(request); } };
  const workspaces = { get: (id) => (id === WORKSPACE.id ? WORKSPACE : null), list: () => [WORKSPACE] };
  registerWorkspaceTools(real, {
    docStore, workspaces, getGrantedRoots: () => WORKSPACE.roots,
    extractPdfText: extractPdfText ?? (async (_bytes, { fromPage }) => ({ text: `Text of page ${fromPage}`, pages: 3, truncated: false })),
    searchIndex: { query: async () => ({ items: [{ path: '/Research/a.md', snippet: 'found', score: 1 }], nextCursor: null }) },
  });
  const proposals = createProposalStore({ storage: store, docStore, fs, grants, workspaces });
  const provider = scriptedProvider(turns, info);
  const access = {
    grant: (callerId, level) => WORKSPACE.roots.forEach((root) => grants.grant({ callerId, workspaceId: WORKSPACE.id, root, access: level })),
    revoke: (callerId) => grants.revoke({ callerId }),
  };
  const make = (extra = {}) => createAgentController({
    storage: store, dispatcher, proposals, workspace: WORKSPACE, access, locks, ...(now ? { now } : {}),
    providers: { list: () => [provider], get: (id) => (id === provider.describe().id ? provider : null) }, ...extra,
  });
  const agent = make();
  await agent.ready;
  const read = async (path) => { try { return new TextDecoder().decode((await docStore.read(path)).bytes); } catch { return null; } };
  const run = async (options) => {
    const started = await agent.start({ task: 'Do it', ...options });
    return started.finished;
  };
  return { store, fs, docStore, grants, proposals, provider, agent, make, seen, read, run, access };
}
