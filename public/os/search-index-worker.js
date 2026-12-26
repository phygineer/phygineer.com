/*
 * Runs the search engine off the UI thread. The host extracts text; this worker
 * only tokenizes, ranks, and pages results.
 */
import { createSearchEngine } from './search-core.js';

const engine = createSearchEngine();

self.onmessage = (event) => {
  const message = event.data || {};
  const { id, op } = message;
  try {
    let result = null;
    if (op === 'reset') engine.reset(message.docs);
    else if (op === 'upsert') engine.upsert(message.doc);
    else if (op === 'remove') engine.remove(message.path);
    else if (op === 'query') result = engine.query(message.text, message.options || {});
    else if (op === 'export') result = engine.exportDocs();
    else if (op === 'size') result = engine.size();
    else throw new Error(`Unknown search worker op: ${op}`);
    self.postMessage({ id, ok: true, result });
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message || String(error) });
  }
};
