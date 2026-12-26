/*
 * Shows a model's Markdown as page elements. Text only ever becomes text nodes: no HTML from the
 * model is used, pictures are never loaded, and links go to https pages or to project files.
 */
import { parseCitation } from './agent-citations.js';

const FENCE = /^\s*(```|~~~)/;
const LIST = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_LINE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
// Code, a link to a project file (its name may hold spaces and brackets), a web link, bold, italic.
const INLINE = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\[([^\]\n]+)\]\((phy-doc:(?:[^()\n]|\([^()\n]*\))+)\)|\[([^\]\n]+)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\)|\*\*(\S(?:[\s\S]*?\S)?)\*\*|(?<![\w*])\*(\S(?:[^*\n]*\S)?)\*(?![\w*])|(?<!\w)_(\S(?:[^_\n]*\S)?)_(?!\w)/g;

export function parseInline(text) {
  const out = [];
  let at = 0;
  const words = (value) => { if (value) out.push({ type: 'text', text: value }); };
  for (const found of text.matchAll(INLINE)) {
    const [whole, , code, docLabel, doc, webLabel, web, strong, em, em2] = found;
    const cite = doc ? parseCitation(doc) : null;
    if (doc && !cite) continue;
    words(text.slice(at, found.index));
    if (code !== undefined) out.push({ type: 'code', text: code.trim() || code });
    else if (cite) out.push({ type: 'cite', text: docLabel, ...cite });
    else if (web) out.push({ type: 'link', text: webLabel, href: web });
    else if (strong !== undefined) out.push({ type: 'strong', children: parseInline(strong) });
    else out.push({ type: 'em', children: parseInline(em ?? em2) });
    at = found.index + whole.length;
  }
  words(text.slice(at));
  return out;
}

const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => parseInline(cell.trim()));

export function parseMarkdown(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let words = [];
  const flush = () => {
    if (words.length) blocks.push({ type: 'p', children: parseInline(words.join('\n')) });
    words = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const body = [];
      while (++i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i]);
      blocks.push({ type: 'pre', text: body.join('\n') });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    const item = LIST.exec(line);
    if (!line.trim()) flush();
    else if (heading) {
      flush();
      blocks.push({ type: 'heading', level: heading[1].length, children: parseInline(heading[2]) });
    } else if (RULE.test(line)) {
      flush();
      blocks.push({ type: 'hr' });
    } else if (line.includes('|') && TABLE_LINE.test(lines[i + 1] ?? '') && lines[i + 1].includes('-')) {
      flush();
      const rows = [];
      const head = cells(line);
      i++;
      while (lines[i + 1]?.includes('|') && lines[i + 1].trim()) rows.push(cells(lines[++i]));
      blocks.push({ type: 'table', head, rows });
    } else if (item) {
      flush();
      const ordered = /\d/.test(item[2]);
      const last = blocks.at(-1);
      const entry = { depth: Math.min(3, Math.floor(item[1].length / 2)), children: parseInline(item[3]) };
      if (last?.type === 'list' && last.ordered === ordered) last.items.push(entry);
      else blocks.push({ type: 'list', ordered, start: ordered ? Number.parseInt(item[2], 10) : 1, items: [entry] });
    } else if (/^\s*>/.test(line)) {
      flush();
      blocks.push({ type: 'quote', children: parseInline(line.replace(/^\s*>\s?/, '')) });
    } else words.push(line);
  }
  flush();
  return blocks;
}

/** Build the elements. `onCite({ path, page })` opens a cited project file. */
export function renderMarkdown(source, { onCite } = {}) {
  const make = (tag, children = [], className) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
  };
  const inline = (parts) => parts.map((part) => {
    if (part.type === 'text') return document.createTextNode(part.text);
    if (part.type === 'code') return make('code', [part.text]);
    if (part.type === 'cite') {
      const node = make('button', [part.text], 'wb-cite');
      node.type = 'button';
      node.title = `Open ${part.path}${part.page ? `, page ${part.page}` : ''}`;
      node.onclick = () => onCite?.({ path: part.path, page: part.page });
      return node;
    }
    if (part.type === 'link') {
      const node = make('a', [part.text]);
      node.href = part.href;
      node.title = part.href;
      node.target = '_blank';
      node.rel = 'noopener noreferrer nofollow';
      return node;
    }
    return make(part.type, inline(part.children));
  });
  return make('div', parseMarkdown(source).map((block) => {
    if (block.type === 'pre') return make('pre', [make('code', [block.text])]);
    if (block.type === 'hr') return make('hr');
    if (block.type === 'heading') return make(`h${Math.min(6, block.level + 2)}`, inline(block.children));
    if (block.type === 'quote') return make('blockquote', inline(block.children));
    if (block.type === 'table') {
      const row = (tag, list) => make('tr', list.map((cell) => make(tag, inline(cell))));
      const table = make('table', [make('thead', [row('th', block.head)]), make('tbody', block.rows.map((cellsOf) => row('td', cellsOf)))]);
      return make('div', [table], 'wb-table');
    }
    if (block.type === 'list') {
      const list = make(block.ordered ? 'ol' : 'ul', block.items.map(({ depth, children }) => {
        const node = make('li', inline(children));
        if (depth) node.style.marginInlineStart = `${depth * 1.25}em`;
        return node;
      }));
      if (block.ordered && block.start !== 1) list.start = block.start;
      return list;
    }
    return make('p', inline(block.children));
  }), 'wb-md');
}
