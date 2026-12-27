// Docs: finding pages and tools, and describing a tool's input. No DOM, so node can test it.
(() => {
  'use strict';
  const typeOf = (schema = {}) => {
    if (schema.enum) return 'choice';
    if (schema.const !== undefined) return JSON.stringify(schema.const);
    if (Array.isArray(schema.type)) return schema.type.join(' or ');
    if (schema.type === 'array') return schema.items ? `list of ${typeOf(schema.items)}` : 'list';
    if (schema.type) return schema.type;
    const any = schema.oneOf || schema.anyOf;
    return any ? [...new Set(any.map(typeOf))].join(' or ') : 'any';
  };

  function limits(schema) {
    const out = [];
    const range = (low, high, unit) => {
      if (low !== undefined && high !== undefined) out.push(`${low} to ${high}${unit}`);
      else if (low !== undefined) out.push(`at least ${low}${unit}`);
      else if (high !== undefined) out.push(`at most ${high}${unit}`);
    };
    range(schema.minimum, schema.maximum, '');
    range(schema.minLength, schema.maxLength, ' characters');
    range(schema.minItems, schema.maxItems, ' items');
    if (schema.default !== undefined) out.push(`default ${JSON.stringify(schema.default)}`);
    return out;
  }

  /** One row for each input, with inner ones as crop.width or ops[].path. */
  function params(schema, prefix = '', depth = 0) {
    const required = new Set(schema?.required || []);
    return Object.entries(schema?.properties || {}).flatMap(([key, value]) => {
      const name = prefix + key;
      const inner = value.type === 'array' ? value.items : value;
      const row = {
        name, type: typeOf(value), required: required.has(key), description: value.description || '',
        values: value.enum || value.items?.enum || [], limits: limits(value),
      };
      return [row, ...(inner?.properties && depth < 3 ? params(inner, name + (value.type === 'array' ? '[].' : '.'), depth + 1) : [])];
    });
  }

  function sample(schema, name) {
    if (schema.const !== undefined) return schema.const;
    if (schema.default !== undefined) return schema.default;
    if (schema.enum) return schema.enum[0];
    const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
    if (type === 'object') return sampleInput(schema);
    if (type === 'array') return schema.items ? [sample(schema.items, name)] : [];
    if (type === 'number' || type === 'integer') return schema.minimum ?? 1;
    if (type === 'boolean') return true;
    return `<${name}>`;
  }
  /** The required inputs, filled with placeholders. */
  function sampleInput(schema) {
    return Object.fromEntries((schema?.required || []).filter((key) => schema.properties?.[key]).map((key) => [key, sample(schema.properties[key], key)]));
  }
  function example(tool) {
    const input = sampleInput(tool.schema);
    return tool.app ? { name: 'apps.call', arguments: { slug: tool.app, tool: tool.name, arguments: input } } : { name: tool.name, arguments: input };
  }

  const fold = (text) => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const plain = (markdown) => String(markdown).replace(/```\w*|[*`>#|]/g, ' ').replace(/\]\([^)]*\)/g, ' ').replace(/\[/g, '').replace(/[\s-]{2,}/g, ' ').trim();

  function snippet(text, words) {
    const hits = words.map((word) => fold(text).indexOf(word)).filter((at) => at >= 0);
    const start = Math.max(0, (hits.length ? Math.min(...hits) : 0) - 50);
    return (start ? '…' : '') + text.slice(start, start + 170) + (start + 170 < text.length ? '…' : '');
  }

  /** Pages and tools that have every word, best first. */
  function search(query, { pages, tools }, limit = 20) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const score = (fields) => {
      let total = 0;
      for (const word of words) {
        const best = Math.max(...fields.map(([text, weight]) => {
          const at = fold(text).indexOf(word);
          return at < 0 ? 0 : weight + (at === 0 ? weight / 2 : 0) + (fold(text) === word ? weight : 0);
        }));
        if (!best) return 0;
        total += best;
      }
      return total;
    };
    const found = [];
    for (const page of pages) {
      const body = plain(page.markdown);
      const rank = score([[page.title, 12], [page.summary, 5], [body, 2]]);
      if (rank) found.push({ kind: 'page', id: page.id, title: page.title, text: snippet(body || page.summary || '', words), rank });
    }
    for (const tool of tools) {
      const rank = score([[tool.name, 10], [tool.name.split('.').pop(), 10], [tool.title, 7], [tool.app || '', 4], [tool.description, 3], [params(tool.schema).map((row) => row.name).join(' '), 1]]);
      if (rank) found.push({ kind: 'tool', id: `tools/${tool.section}`, name: tool.name, app: tool.app, title: tool.title, text: tool.description, rank });
    }
    return found.sort((a, b) => b.rank - a.rank).slice(0, limit).map(({ rank, ...hit }) => hit);
  }

  // ---------- Pages of the person: one Markdown file each, with the title as its first heading ----------
  const cleanTitle = (title) => {
    const text = String(title ?? '').replace(/\s+/g, ' ').trim();
    if (!text) throw new Error('Give the page a title');
    if (text.length > 100) throw new Error('A title can have at most 100 characters');
    return text;
  };
  const fileName = (title) => cleanTitle(title).toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'page';
  const toFile = (title, markdown) => `# ${cleanTitle(title)}\n\n${String(markdown ?? '').trim()}\n`;
  function fromFile(name, text) {
    const source = String(text ?? '').replace(/\r\n/g, '\n');
    const heading = /^\s*# +(.+?)\s*(?:\n|$)/.exec(source);
    const markdown = (heading ? source.slice(heading[0].length) : source).trim();
    return { id: `my/${name.replace(/\.md$/i, '')}`, group: 'Your pages', title: heading?.[1] || name.replace(/\.md$/i, ''), summary: '', markdown, own: true };
  }

  globalThis.DocsCore = { params, example, search, fileName, toFile, fromFile, cleanTitle, typeOf };
})();
