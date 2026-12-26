/**
 * Bounded PDF text extraction for search, Notes briefs, and agent fixtures.
 * Pages are 1-based and inclusive. The caller's bytes are copied and never detached.
 *
 * extractPdfText(bytes, { fromPage, toPage, signal, onProgress, maxChars })
 *   -> { text, pages, truncated, pageTexts: [{ page, text }] }
 *
 * extractPdfPages(bytes, opts) -> [{ page, text }]
 */

const cancelled = (cause) => {
  const err = Object.assign(new Error('cancelled'), { code: 'cancelled' });
  if (cause) err.cause = cause;
  return err;
};

const throwIfAborted = (signal) => {
  if (signal?.aborted) throw cancelled(signal.reason);
};

const asBytes = (input) => {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw Object.assign(new Error('PDF bytes are required'), { code: 'EINVAL' });
};

const pageText = async (page) => {
  const content = await page.getTextContent();
  const parts = [];
  for (const item of content.items || []) {
    if (item && 'str' in item) parts.push(item.str + (item.hasEOL ? '\n' : ''));
  }
  return parts.join('').replace(/[ \t]+\n/g, '\n').trim();
};

let pdfjsPromise;

async function loadPdfjs() {
  if (globalThis.pdfjsLib?.getDocument) return globalThis.pdfjsLib;
  if (pdfjsPromise) return pdfjsPromise;
  pdfjsPromise = (async () => {
    if (typeof document !== 'undefined') {
      const root = '/experiments/pdf-studio/sim/';
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = root + 'vendor/pdfjs.js';
        script.onload = resolve;
        script.onerror = () => { script.remove(); reject(new Error('PDF reader assets are unavailable')); };
        document.head.append(script);
      });
      const pdfjs = globalThis.pdfjsLib;
      if (!pdfjs?.getDocument) throw new Error('PDF reader could not start');
      pdfjs.GlobalWorkerOptions.workerSrc = root + 'assets/pdf.worker.js';
      return pdfjs;
    }
    const candidates = [
      'pdfjs-dist/legacy/build/pdf.mjs',
      'pdfjs-dist/build/pdf.mjs',
      'pdfjs-dist',
    ];
    let last;
    for (const spec of candidates) {
      try {
        const pdfjs = await import(spec);
        if (typeof pdfjs.getDocument !== 'function') continue;
        if (pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc && !pdfjs.GlobalWorkerOptions.workerPort) {
          try {
            const workerSpec = spec.includes('legacy')
              ? 'pdfjs-dist/legacy/build/pdf.worker.mjs'
              : 'pdfjs-dist/build/pdf.worker.mjs';
            if (typeof import.meta.resolve === 'function') {
              pdfjs.GlobalWorkerOptions.workerSrc = import.meta.resolve(workerSpec);
            }
          } catch {
            /* Node may still run with the default fake worker. */
          }
        }
        return pdfjs;
      } catch (err) {
        last = err;
      }
    }
    throw last || new Error('pdf.js is not available');
  })();
  return pdfjsPromise;
}

/**
 * @param {Uint8Array|ArrayBuffer|ArrayBufferView} bytes
 * @param {{ fromPage?: number, toPage?: number, signal?: AbortSignal, onProgress?: Function, maxChars?: number, getDocument?: Function }} [opts]
 */
export async function extractPdfText(bytes, opts = {}) {
  const src = asBytes(bytes);
  const length = src.byteLength;
  throwIfAborted(opts.signal);
  const data = src.slice();
  const pdfjs = opts.getDocument ? { getDocument: opts.getDocument } : await loadPdfjs();
  throwIfAborted(opts.signal);

  const loadingTask = pdfjs.getDocument({
    data,
    isEvalSupported: false,
    disableAutoFetch: true,
    disableStream: true,
    stopAtErrors: false,
  });
  const onAbort = () => {
    try { loadingTask.destroy(); } catch { /* already gone */ }
  };
  opts.signal?.addEventListener('abort', onAbort, { once: true });

  const closePdf = async (pdf) => {
    if (!pdf) return;
    try {
      if (typeof pdf.destroy === 'function') await pdf.destroy();
      else if (typeof pdf.cleanup === 'function') await pdf.cleanup();
    } catch {
      /* worker already torn down */
    }
  };

  let pdf;
  try {
    pdf = await loadingTask.promise;
  } catch (err) {
    opts.signal?.removeEventListener('abort', onAbort);
    if (opts.signal?.aborted) throw cancelled(opts.signal.reason);
    throw err;
  }

  if (src.byteLength !== length) {
    await closePdf(pdf);
    throw new Error('PDF extraction must not consume the caller bytes');
  }

  const pages = pdf.numPages;
  const fromPage = opts.fromPage == null ? 1 : Number(opts.fromPage);
  const toPage = opts.toPage == null ? pages : Number(opts.toPage);
  if (!Number.isInteger(fromPage) || !Number.isInteger(toPage) || fromPage < 1 || toPage < fromPage) {
    await closePdf(pdf);
    throw Object.assign(new Error('fromPage and toPage must be 1-based inclusive integers'), { code: 'EINVAL' });
  }
  if (fromPage > pages) {
    await closePdf(pdf);
    return { text: '', pages, truncated: false, pageTexts: [] };
  }

  const last = Math.min(toPage, pages);
  const maxChars = opts.maxChars == null ? Infinity : Math.max(0, Number(opts.maxChars) || 0);
  const chunks = [];
  const pageTexts = [];
  let used = 0;
  let truncated = false;

  try {
    for (let n = fromPage; n <= last; n++) {
      throwIfAborted(opts.signal);
      if (used >= maxChars) {
        truncated = true;
        opts.onProgress?.({ page: n, pages, chars: used });
        break;
      }
      const page = await pdf.getPage(n);
      let next = await pageText(page);
      if (typeof page.cleanup === 'function') page.cleanup();
      let stored = next;
      if (used && next) next = '\n\n' + next;
      if (used + next.length > maxChars) {
        const keep = next.slice(0, Math.max(0, maxChars - used));
        chunks.push(keep);
        const storedKeep = used ? keep.replace(/^\n\n/, '') : keep;
        pageTexts.push({ page: n, text: storedKeep });
        used = maxChars;
        truncated = true;
        opts.onProgress?.({ page: n, pages, chars: used });
        break;
      }
      chunks.push(next);
      pageTexts.push({ page: n, text: stored });
      used += next.length;
      opts.onProgress?.({ page: n, pages, chars: used });
    }
    throwIfAborted(opts.signal);
    return { text: chunks.join(''), pages, truncated, pageTexts };
  } catch (err) {
    if (opts.signal?.aborted || err?.code === 'cancelled') throw cancelled(opts.signal?.reason);
    throw err;
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
    await closePdf(pdf);
  }
}

/** Page-range extraction as `{ page, text }[]` for citations and the search index. */
export async function extractPdfPages(bytes, opts = {}) {
  const result = await extractPdfText(bytes, opts);
  return Array.isArray(result?.pageTexts) ? result.pageTexts : [];
}

export function formatPdfBrief({
  title = 'Brief',
  sourceName = 'document.pdf',
  fromPage,
  toPage,
  pages,
  text = '',
  truncated = false,
} = {}) {
  const range = fromPage === toPage || toPage == null
    ? `page ${fromPage ?? 1}`
    : `pages ${fromPage}–${toPage}`;
  const of = pages != null ? ` of ${pages}` : '';
  const head = `# ${title}\n\nSource: ${sourceName} (${range}${of}).\n\n`;
  const note = truncated ? '> Extracted text was cut to the character limit.\n\n' : '';
  const body = String(text).trim() ? String(text).trim() + '\n' : '_No extractable text on these pages._\n';
  return head + note + body;
}
