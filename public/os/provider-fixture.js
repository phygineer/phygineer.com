/*
 * Deterministic provider fixture for the Phygineer Agent Workbench (A08).
 * Implements provider.stream({ messages, tools, signal }) -> async iterable of:
 *   { type: 'text', text }
 *   { type: 'tool_call', id, name, args }
 *   { type: 'done' }
 *
 * Providers never execute tools; they only emit tool_call requests and consume
 * tool results passed back in messages.
 */

function createAbortError() {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

async function yieldTick(signal, delayMs = 0) {
  throwIfAborted(signal);
  if (delayMs > 0) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener?.('abort', onAbort);
        resolve();
      }, delayMs);
      function onAbort() {
        clearTimeout(timer);
        reject(createAbortError());
      }
      signal?.addEventListener?.('abort', onAbort, { once: true });
    });
  } else {
    await Promise.resolve();
    throwIfAborted(signal);
  }
}

function extractContextPaths(messages) {
  const paths = [];
  for (const msg of messages) {
    if (msg.role === 'user' && Array.isArray(msg.contextPaths)) {
      for (const p of msg.contextPaths) {
        if (typeof p === 'string' && p.trim() && !paths.includes(p.trim())) {
          paths.push(p.trim());
        }
      }
    }
  }
  return paths;
}

function deriveBriefPath(sourcePath) {
  if (!sourcePath) return 'brief.md';
  const clean = sourcePath.replace(/\.[^./]+$/, '');
  const base = clean.split('/').pop() || 'research';
  const dir = clean.includes('/') ? clean.slice(0, clean.lastIndexOf('/') + 1) : '';
  return `${dir}${base}-brief.md`;
}

function buildBriefMarkdown({ sourcePath, excerpt, task, pages }) {
  const lines = [
    `# Research Brief: ${sourcePath || 'Workspace Notes'}`,
    '',
    `> Task: ${task || 'Summarize selected source'}`,
    '',
  ];
  if (pages) {
    lines.push(`- Source: \`${sourcePath}\` (pages ${pages})`, '');
  } else if (sourcePath) {
    lines.push(`- Source: \`${sourcePath}\``, '');
  }
  lines.push('## Key Excerpt', '');
  const trimmed = String(excerpt || '').trim();
  if (trimmed) {
    for (const line of trimmed.split(/\r?\n/)) {
      lines.push(line);
    }
  } else {
    lines.push('_No excerpt content was returned._');
  }
  lines.push('', '## Next Steps', '', '- Review the extracted findings above.', '- Confirm accuracy against the source document.');
  return lines.join('\n') + '\n';
}

/**
 * Create a deterministic provider fixture.
 *
 * Scenarios:
 * - If a PDF is in contextPaths (or mentioned in the task), reads its excerpt
 *   via `workspace.read_pdf` and proposes a Markdown brief via `workspace.write_file`.
 * - If a non-PDF file is in contextPaths, reads it via `workspace.read_file`
 *   and proposes a Markdown brief via `workspace.write_file`.
 * - If no context file is provided, lists workspace files via `workspace.list_files`
 *   and proposes `brief.md`.
 */
export function createFixtureProvider({ stepDelayMs = 0, targetPath = null, expectedRev = null } = {}) {
  return {
    id: 'fixture-deterministic',
    name: 'Deterministic Fixture Provider',

    async *stream({ messages = [], signal } = {}) {
      throwIfAborted(signal);

      const userMsg = [...messages].reverse().find((m) => m.role === 'user');
      const task = typeof userMsg?.content === 'string' ? userMsg.content : '';
      const contextPaths = extractContextPaths(messages);
      const toolResults = messages.filter((m) => m.role === 'tool');

      const pdfPath = contextPaths.find((p) => p.toLowerCase().endsWith('.pdf')) || null;
      const textPath = contextPaths.find((p) => !p.toLowerCase().endsWith('.pdf')) || null;
      const primaryPath = pdfPath || textPath;

      // Turn 0: No tool results yet -> request read
      if (toolResults.length === 0) {
        if (pdfPath) {
          yield { type: 'text', text: `Inspecting PDF "${pdfPath}" to extract an excerpt...\n` };
          await yieldTick(signal, stepDelayMs);
          yield {
            type: 'tool_call',
            id: 'call_read_1',
            name: 'workspace.read_pdf',
            args: { path: pdfPath, fromPage: 1, toPage: 3 },
          };
          yield { type: 'done' };
          return;
        }

        if (textPath) {
          yield { type: 'text', text: `Reading "${textPath}"...\n` };
          await yieldTick(signal, stepDelayMs);
          yield {
            type: 'tool_call',
            id: 'call_read_1',
            name: 'workspace.read_file',
            args: { path: textPath, start: 0, end: 4000 },
          };
          yield { type: 'done' };
          return;
        }

        yield { type: 'text', text: 'Listing workspace files to locate context...\n' };
        await yieldTick(signal, stepDelayMs);
        yield {
          type: 'tool_call',
          id: 'call_list_1',
          name: 'workspace.list_files',
          args: { path: '', limit: 20 },
        };
        yield { type: 'done' };
        return;
      }

      // Turn 1: Have read/list result, haven't staged write yet
      const writeResult = toolResults.find((r) => r.name === 'workspace.write_file');
      if (!writeResult) {
        const readResult = toolResults.find(
          (r) => r.name === 'workspace.read_pdf' || r.name === 'workspace.read_file',
        );
        const listResult = toolResults.find((r) => r.name === 'workspace.list_files');

        if (readResult && readResult.ok === false) {
          const errMsg = readResult.error?.message || 'Access failed';
          yield {
            type: 'text',
            text: `Could not read "${primaryPath}": ${errMsg} (${readResult.error?.code || 'error'}).\n`,
          };
          yield { type: 'done' };
          return;
        }

        if (listResult && listResult.ok === false) {
          const errMsg = listResult.error?.message || 'Access failed';
          yield {
            type: 'text',
            text: `Could not list files: ${errMsg} (${listResult.error?.code || 'error'}).\n`,
          };
          yield { type: 'done' };
          return;
        }

        const excerpt = readResult?.result?.text || '';
        const pages = readResult?.result?.pages
          ? (Array.isArray(readResult.result.pages)
            ? readResult.result.pages.join(', ')
            : String(readResult.result.pages))
          : null;
        const outPath = targetPath || deriveBriefPath(primaryPath);
        const content = buildBriefMarkdown({
          sourcePath: primaryPath || 'workspace',
          excerpt,
          task,
          pages,
        });

        yield {
          type: 'text',
          text: `Prepared a Markdown brief for "${outPath}". Staging proposal for review...\n`,
        };
        await yieldTick(signal, stepDelayMs);
        yield {
          type: 'tool_call',
          id: 'call_write_1',
          name: 'workspace.write_file',
          args: {
            path: outPath,
            content,
            expectedRev,
            summary: `Propose Markdown brief at ${outPath}`,
          },
        };
        yield { type: 'done' };
        return;
      }

      // Turn 2: Write was staged -> summarize and finish
      yield {
        type: 'text',
        text: 'Proposal staged. Review the diff and approve to apply changes.',
      };
      yield { type: 'done' };
    },
  };
}
