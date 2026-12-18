/*
 * Runs a reel's code snippet and formats what it logs. Shared by the page and by the tests,
 * so the output a card promises is exactly what the reader sees.
 */
(function (root) {
  'use strict';

  const AsyncFunction = (async () => {}).constructor;

  function quote(s) {
    return "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n') + "'";
  }

  /** Format a value the way the reels show it: close to a browser console, but stable. */
  function format(value, depth, nested) {
    depth = depth || 0;
    if (typeof value === 'string') return nested ? quote(value) : value;
    if (typeof value === 'number') return Object.is(value, -0) ? '-0' : String(value);
    if (typeof value === 'bigint') return value + 'n';
    if (typeof value === 'symbol') return value.toString();
    if (value === undefined) return 'undefined';
    if (value === null) return 'null';
    if (typeof value === 'boolean') return String(value);
    if (typeof value === 'function') {
      if (/^class[\s{]/.test(Function.prototype.toString.call(value))) return '[class ' + (value.name || '(anonymous)') + ']';
      return '[Function: ' + (value.name || '(anonymous)') + ']';
    }
    if (value instanceof Error || (value && typeof value.stack === 'string' && 'message' in value && 'name' in value)) {
      return value.name + ': ' + value.message;
    }
    if (depth > 2) return Array.isArray(value) ? '[Array]' : '[Object]';
    const inner = (v) => format(v, depth + 1, true);
    if (Array.isArray(value)) {
      const parts = [];
      let holes = 0;
      for (let i = 0; i < value.length; i++) {
        if (!(i in value)) {
          holes++;
          continue;
        }
        if (holes) parts.push('<' + holes + ' empty item' + (holes > 1 ? 's' : '') + '>');
        holes = 0;
        parts.push(inner(value[i]));
      }
      if (holes) parts.push('<' + holes + ' empty item' + (holes > 1 ? 's' : '') + '>');
      return '[' + parts.join(', ') + ']';
    }
    if (value instanceof Map) {
      const parts = [...value].map(([k, v]) => inner(k) + ' => ' + inner(v));
      return 'Map(' + value.size + ') {' + (parts.length ? ' ' + parts.join(', ') + ' ' : '') + '}';
    }
    if (value instanceof Set) {
      const parts = [...value].map(inner);
      return 'Set(' + value.size + ') {' + (parts.length ? ' ' + parts.join(', ') + ' ' : '') + '}';
    }
    if (value instanceof Date) return isNaN(value) ? 'Invalid Date' : value.toISOString();
    if (value instanceof RegExp) return String(value);
    if (typeof value.then === 'function') return 'Promise { … }';
    const proto = Object.getPrototypeOf(value);
    const ctor = proto && proto.constructor && proto.constructor.name;
    const prefix = proto === null ? '[Object: null prototype] ' : ctor && ctor !== 'Object' ? ctor + ' ' : '';
    const keys = Object.keys(value);
    if (!keys.length) return prefix + '{}';
    const parts = keys.map((k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : quote(k)) + ': ' + inner(value[k]));
    return prefix + '{ ' + parts.join(', ') + ' }';
  }

  function line(args) {
    return args.map((a) => format(a)).join(' ');
  }

  /**
   * Run code. onLine(text, kind) is called for each console line ('log', 'warn', 'error').
   * Resolves once the code and anything it awaits have finished; timers it sets may still log
   * afterwards through the same onLine, until settleMs has passed.
   */
  function run(code, onLine, options) {
    const opts = options || {};
    const settleMs = opts.settleMs == null ? 1500 : opts.settleMs;
    let open = true;
    const emit = (kind) => (...args) => {
      if (open) onLine(line(args), kind);
    };
    const consoleProxy = {
      log: emit('log'),
      info: emit('log'),
      debug: emit('log'),
      warn: emit('warn'),
      error: emit('error'),
      table: emit('log'),
    };
    let fn;
    try {
      fn = new AsyncFunction('console', code);
    } catch (err) {
      onLine(format(err), 'error');
      return Promise.resolve({ ok: false });
    }
    return fn(consoleProxy)
      .then(
        () => ({ ok: true }),
        (err) => {
          onLine('Uncaught ' + format(err), 'error');
          return { ok: false };
        },
      )
      .then((result) => new Promise((resolve) => setTimeout(() => {
        open = false;
        resolve(result);
      }, settleMs)));
  }

  const api = { format, run };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReelRunner = api;
})(typeof window !== 'undefined' ? window : globalThis);
