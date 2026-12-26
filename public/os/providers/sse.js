/* Server-sent events, from text that arrives in pieces of any size. Pure module. */

/** push(text) returns the events completed by it: [{ event, data }]. */
export function createSseParser() {
  let rest = '';
  let event = '';
  let data = [];

  function line(text, out) {
    if (text === '') {
      if (data.length) out.push({ event: event || 'message', data: data.join('\n') });
      event = '';
      data = [];
      return;
    }
    if (text.startsWith(':')) return;
    const colon = text.indexOf(':');
    const field = colon < 0 ? text : text.slice(0, colon);
    const value = colon < 0 ? '' : text.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  }

  return {
    push(text) {
      rest += text;
      const out = [];
      for (;;) {
        const at = rest.search(/[\r\n]/);
        // A carriage return at the very end may be half of a CRLF: wait for the next piece.
        if (at < 0 || (rest[at] === '\r' && at === rest.length - 1)) return out;
        const width = rest[at] === '\r' && rest[at + 1] === '\n' ? 2 : 1;
        line(rest.slice(0, at), out);
        rest = rest.slice(at + width);
      }
    },
  };
}
