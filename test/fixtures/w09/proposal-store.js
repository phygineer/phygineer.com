/*
 * A small stand-in for Worker 7's createProposalStore(deps): the contract is create({runId,
 * workspaceId, ops}) with ops {id, kind, path, toPath?, baseRevision, content?}. It keeps proposals
 * and never touches a file.
 */
export function createProposalStore() {
  const items = [];
  return {
    async create({ runId, workspaceId, ops }) {
      const item = { id: `proposal-${items.length + 1}`, runId, workspaceId, ops: structuredClone(ops) };
      items.push(item);
      return structuredClone(item);
    },
    list: () => structuredClone(items),
  };
}
