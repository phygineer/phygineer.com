/*
 * Reads the text a Qwen 3.5 model writes: plain words, and tool calls such as
 *   <tool_call><function=name><parameter=path>notes.md</parameter></function></tool_call>
 * Tags can be split anywhere between pieces. Pure module.
 */
import { INVALID_JSON } from './shared.js';

const OPEN = '<tool_call>';
const CLOSE = '</tool_call>';
const THINK = '<think>';
const THINK_END = '</think>';

/** How many characters at the end of `text` could be the start of `tag`. */
function partial(text, tag) {
  for (let n = Math.min(tag.length - 1, text.length); n > 0; n--) if (text.endsWith(tag.slice(0, n))) return n;
  return 0;
}

function convert(value, schema) {
  const types = [schema?.type ?? 'string'].flat();
  if (types.includes('string')) return value === 'null' && types.includes('null') ? null : value;
  try {
    return JSON.parse(value);
  } catch {
    return value; // Left as text; checking the arguments will say what is wrong.
  }
}

export function parseCall(body, schemaFor = () => null) {
  const broken = (name) => ({ name, args: { [INVALID_JSON]: body.trim() } });
  const head = /<function=([^>\s]+)>/.exec(body);
  if (!head) {
    try {
      const { name, arguments: args } = JSON.parse(body);
      if (typeof name === 'string' && args && typeof args === 'object' && !Array.isArray(args)) return { name, args };
    } catch { /* Not JSON either. */ }
    return broken('');
  }
  const [, name] = head;
  const rest = body.slice(head.index + head[0].length);
  if (!rest.includes('</function>')) return broken(name);
  const args = {};
  // A value ends at the last closing tag before the next parameter, so it may contain tags itself.
  const value = /<parameter=([^>\s]+)>\n?([\s\S]*?)\n?<\/parameter>\s*(?=<parameter=|<\/function>)/g;
  for (const [, key, text] of rest.matchAll(value)) args[key] = convert(text, schemaFor(name)?.properties?.[key]);
  return !Object.keys(args).length && rest.includes('<parameter') ? broken(name) : { name, args };
}

/**
 * push(text) and end() return [{ type: 'text' | 'think', text } | { type: 'call', name, args }].
 * `thinking` says the prompt already opened a thinking passage, so the text starts inside one.
 */
export function createQwenReader(schemaFor, { thinking = false } = {}) {
  let rest = '';
  let inside = thinking ? THINK_END : null; // The closing tag being waited for.

  function drain(final) {
    const out = [];
    for (;;) {
      if (inside) {
        const at = rest.indexOf(inside);
        if (at < 0) {
          if (!final) return out;
          if (inside === CLOSE) out.push({ type: 'call', ...parseCall(rest, schemaFor) });
          else if (rest) out.push({ type: 'think', text: rest });
          rest = '';
          return out;
        }
        if (inside === CLOSE) out.push({ type: 'call', ...parseCall(rest.slice(0, at), schemaFor) });
        else out.push({ type: 'think', text: rest.slice(0, at) });
        rest = rest.slice(at + inside.length);
        inside = null;
        continue;
      }
      const next = [[OPEN, CLOSE], [THINK, THINK_END]]
        .map(([tag, close]) => ({ tag, close, at: rest.indexOf(tag) }))
        .filter((found) => found.at >= 0).sort((a, b) => a.at - b.at)[0];
      const keep = next || final ? 0 : Math.max(partial(rest, OPEN), partial(rest, THINK));
      const text = rest.slice(0, next ? next.at : rest.length - keep);
      if (text) out.push({ type: 'text', text });
      rest = next ? rest.slice(next.at + next.tag.length) : rest.slice(rest.length - keep);
      if (!next) return out;
      inside = next.close;
    }
  }

  return {
    push(text) { rest += text; return drain(false); },
    end: () => drain(true),
  };
}
