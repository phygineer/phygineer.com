/*
 * A scripted stand-in for a model. It follows the provider contract, always does the same thing,
 * and needs no key, download or connection. Used by the tests and offered as a demo.
 *
 * With files picked it reads them, then proposes a brief, a checklist and, for the first text file
 * among them, a short addition to that file. It copies text; it does not understand it.
 */
import { abortError, throwIfAborted } from './providers/shared.js';

const MAX_SOURCES = 3;
const baseName = (path) => path.split('/').pop().replace(/\.[^.]+$/, '');
const folder = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '');
const link = (path, page) => `[${path.split('/').pop()}](phy-doc:${path.split('/').map(encodeURIComponent).join('/')}${page ? `#page=${page}` : ''})`;

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(abortError()); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
  });
}

/** The first lines of what was read, without the page markers. */
const excerpt = (text) => String(text ?? '').replace(/^\[Page \d+\]$/gm, '').split('\n')
  .map((line) => line.trim()).filter(Boolean).slice(0, 6).join('\n').slice(0, 800);

function script(messages) {
  const user = messages.findLast((message) => message.role === 'user');
  const sources = (user?.contextPaths ?? []).slice(0, MAX_SOURCES);
  const results = messages.filter((message) => message.role === 'tool');
  const task = String(user?.content ?? '').split('\n')[0];
  const plan = (reading, writing) => ({
    name: 'plan.update',
    args: { steps: [{ text: 'Read the picked files', status: reading }, { text: 'Prepare a brief and a checklist', status: writing }] },
  });

  if (!sources.length) return { text: 'This demo works on files you pick. Add a file and run it again.' };
  if (!results.length) {
    return {
      text: `Reading ${sources.length === 1 ? sources[0] : `${sources.length} files`}.`,
      note: true,
      calls: [plan('active', 'pending'), ...sources.map((path) => (/\.pdf$/i.test(path)
        ? { name: 'workspace.read_pdf', args: { path, fromPage: 1, toPage: 3 } }
        : { name: 'workspace.read_file', args: { path } }))],
    };
  }
  const reads = results.filter(({ name }) => name === 'workspace.read_pdf' || name === 'workspace.read_file');
  const good = reads.map((result, i) => ({ path: sources[i], ...result })).filter(({ ok }) => ok);
  if (!good.length) return { text: `Could not read ${sources[0]}: ${reads[0]?.error?.message ?? 'no answer'}` };

  const writes = results.filter(({ name }) => /write_file|edit_file/.test(name));
  if (!writes.length) {
    const [first] = good;
    const at = folder(first.path);
    const brief = `# Research Brief: ${baseName(first.path)}\n\nTask: ${task}\n\n${good.map(({ path, result }) =>
      `## ${path}\n\n${excerpt(result.text) || '(No text was found.)'}\n`).join('\n')}`;
    const note = good.find(({ path, result }) => !/\.pdf$/i.test(path) && !result.nextStart);
    return {
      text: 'Preparing the changes.',
      note: true,
      calls: [
        plan('done', 'active'),
        { name: 'workspace.write_file', args: { path: `${at}${baseName(first.path)}-brief.md`, content: brief } },
        { name: 'workspace.write_file', args: { path: `${at}${baseName(first.path)}-checklist.md`, content: `# Checklist\n\n${good.map(({ path }) => `- [ ] Check the brief against ${path}`).join('\n')}\n` } },
        ...(note ? [{ name: 'workspace.write_file', args: { path: note.path, content: `${note.result.text.trimEnd()}\n\nSee also: ${baseName(first.path)}-brief.md\n` } }] : []),
      ],
    };
  }
  const refused = writes.filter(({ ok }) => !ok);
  const page = /\.pdf$/i.test(good[0].path) ? 1 : null;
  return {
    text: `I propose ${writes.length - refused.length} changes, based on ${link(good[0].path, page)}. ${refused.length
      ? `One could not be prepared: ${refused[0].error?.message}` : 'Review each one before it is saved.'}`,
    calls: [plan('done', 'done')],
  };
}

export function createFixtureProvider({ stepDelayMs = 0 } = {}) {
  return {
    describe: () => ({
      id: 'demo',
      label: 'Scripted demo (not a model)',
      kind: 'local',
      destination: 'this device',
      models: [{ id: 'scripted', label: 'Scripted demo' }],
      capabilities: { tools: true, streaming: true, plan: true },
    }),
    status: async () => ({ state: 'ready' }),

    async *stream({ messages = [], signal } = {}) {
      throwIfAborted(signal);
      const turn = messages.filter((message) => message.role === 'assistant').length;
      // The closing words came with a plan update, so the turn after it has nothing to add.
      if (messages.at(-1)?.role === 'tool' && messages.at(-1).name === 'plan.update') {
        yield { type: 'usage', input: 0, output: 0 };
        yield { type: 'done' };
        return;
      }
      const { text, note, calls = [] } = script(messages);
      for (const word of text.match(/\S+\s*/g) ?? []) {
        if (stepDelayMs) await pause(stepDelayMs / 10, signal);
        throwIfAborted(signal);
        yield { type: 'text', text: word, ...(note ? { note: true } : {}) };
      }
      if (stepDelayMs) await pause(stepDelayMs, signal);
      throwIfAborted(signal);
      yield { type: 'usage', input: 100 * (turn + 1), output: 50 };
      for (const [i, call] of calls.entries()) yield { type: 'tool_call', id: `call_${turn}_${i}`, ...call };
      yield { type: 'done' };
    },
  };
}
