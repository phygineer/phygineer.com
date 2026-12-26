/**
 * Spreadsheet formula parser and evaluator. Never uses eval or Function.
 * Arithmetic, comparison, ranges, absolute and cross-sheet refs, bounded cost.
 */

export const ERR = Object.freeze({
  DIV0: '#DIV/0!',
  VALUE: '#VALUE!',
  REF: '#REF!',
  NAME: '#NAME?',
  NA: '#N/A',
  NUM: '#NUM!',
  CYCLE: '#CIRCLE!',
});

export class FormulaError {
  constructor(code) {
    this.code = code;
    this.error = true;
  }
  toString() {
    return this.code;
  }
  valueOf() {
    return NaN;
  }
}

export function isError(value) {
  if (value instanceof FormulaError) return true;
  return Boolean(value && value.error && typeof value.code === 'string');
}

export function colToLetters(index) {
  let n = Number(index);
  if (!Number.isInteger(n) || n < 0) return '';
  let out = '';
  n += 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function lettersToCol(letters) {
  const s = String(letters || '').toUpperCase();
  if (!/^[A-Z]+$/.test(s) || s.length > 4) return -1;
  let n = 0;
  for (let i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
  return n - 1;
}

export function formatA1(col, row, absCol = false, absRow = false) {
  return `${absCol ? '$' : ''}${colToLetters(col)}${absRow ? '$' : ''}${row + 1}`;
}

export function parseA1(token) {
  const m = /^(\$?)([A-Za-z]{1,4})(\$?)([0-9]{1,7})$/.exec(String(token || ''));
  if (!m) return null;
  const col = lettersToCol(m[2]);
  const row = Number(m[4]) - 1;
  if (col < 0 || row < 0) return null;
  return { col, row, absCol: m[1] === '$', absRow: m[3] === '$' };
}

const FUNCS = new Set([
  'SUM',
  'AVERAGE',
  'MIN',
  'MAX',
  'COUNT',
  'COUNTA',
  'IF',
  'ROUND',
  'AND',
  'OR',
  'NOT',
  'CONCAT',
  'CONCATENATE',
]);

function isIdentStart(ch) {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_';
}

function isIdent(ch) {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9');
}

export function tokenize(input) {
  const s = String(input || '');
  const tokens = [];
  let i = 0;
  const push = (type, value, extra = {}) => tokens.push({ type, value, ...extra });
  while (i < s.length) {
    const ch = s[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      let name = '';
      while (j < s.length) {
        if (s[j] === "'" && s[j + 1] === "'") {
          name += "'";
          j += 2;
          continue;
        }
        if (s[j] === "'") break;
        name += s[j];
        j += 1;
      }
      if (s[j] !== "'") throw new FormulaError(ERR.NAME);
      i = j + 1;
      if (s[i] === '!') i += 1;
      push('sheet', name);
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      let str = '';
      while (j < s.length) {
        if (s[j] === '"' && s[j + 1] === '"') {
          str += '"';
          j += 2;
          continue;
        }
        if (s[j] === '"') break;
        str += s[j];
        j += 1;
      }
      if (s[j] !== '"') throw new FormulaError(ERR.VALUE);
      push('string', str);
      i = j + 1;
      continue;
    }
    if (ch >= '0' && ch <= '9' || (ch === '.' && s[i + 1] >= '0' && s[i + 1] <= '9')) {
      let j = i;
      while (j < s.length && ((s[j] >= '0' && s[j] <= '9') || s[j] === '.')) j += 1;
      if (s[j] === 'e' || s[j] === 'E') {
        j += 1;
        if (s[j] === '+' || s[j] === '-') j += 1;
        while (j < s.length && s[j] >= '0' && s[j] <= '9') j += 1;
      }
      const num = Number(s.slice(i, j));
      if (!Number.isFinite(num)) throw new FormulaError(ERR.NUM);
      push('number', num);
      i = j;
      continue;
    }
    if (ch === '$' || isIdentStart(ch)) {
      if (ch !== '$' && /^TRUE\b/i.test(s.slice(i))) {
        push('bool', true);
        i += 4;
        continue;
      }
      if (ch !== '$' && /^FALSE\b/i.test(s.slice(i))) {
        push('bool', false);
        i += 5;
        continue;
      }
      let sheet = null;
      let j = i;
      if (ch !== '$' && isIdentStart(ch)) {
        while (j < s.length && isIdent(s[j])) j += 1;
        if (s[j] === '!') {
          sheet = s.slice(i, j);
          i = j + 1;
          j = i;
        } else {
          j = i;
        }
      }
      const refMatch = /^(\$?[A-Za-z]{1,4}\$?[0-9]{1,7})/.exec(s.slice(i));
      if (refMatch) {
        const raw = refMatch[1];
        const a1 = parseA1(raw);
        if (!a1) throw new FormulaError(ERR.REF);
        push('ref', raw, { ...a1, sheet });
        i += raw.length;
        continue;
      }
      if (sheet) throw new FormulaError(ERR.REF);
      while (j < s.length && isIdent(s[j])) j += 1;
      const ident = s.slice(i, j);
      if (!ident) throw new FormulaError(ERR.NAME);
      push('ident', ident.toUpperCase());
      i = j;
      continue;
    }
    const two = s.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '<>') {
      push('op', two);
      i += 2;
      continue;
    }
    if ('+-*/^&=<>%:,()!'.includes(ch)) {
      if (ch === '!') throw new FormulaError(ERR.NAME);
      push(ch === '(' || ch === ')' || ch === ',' || ch === ':' ? ch : 'op', ch);
      i += 1;
      continue;
    }
    throw new FormulaError(ERR.NAME);
  }
  return tokens;
}

function parseTokens(tokens) {
  let i = 0;
  const peek = () => tokens[i] || { type: 'eof' };
  const take = (type) => {
    const t = peek();
    if (type && t.type !== type && t.value !== type) return null;
    i += 1;
    return t;
  };

  function comparison() {
    let left = concat();
    while (peek().type === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(peek().value)) {
      const op = take().value;
      left = { type: 'binary', op, left, right: concat() };
    }
    return left;
  }
  function concat() {
    let left = add();
    while (peek().type === 'op' && peek().value === '&') {
      take();
      left = { type: 'binary', op: '&', left, right: add() };
    }
    return left;
  }
  function add() {
    let left = mul();
    while (peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = take().value;
      left = { type: 'binary', op, left, right: mul() };
    }
    return left;
  }
  function mul() {
    let left = pow();
    while (peek().type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = take().value;
      left = { type: 'binary', op, left, right: pow() };
    }
    return left;
  }
  function pow() {
    const left = percent();
    if (peek().type === 'op' && peek().value === '^') {
      take();
      return { type: 'binary', op: '^', left, right: pow() };
    }
    return left;
  }
  function percent() {
    const inner = unary();
    if (peek().type === 'op' && peek().value === '%') {
      take();
      return { type: 'percent', expr: inner };
    }
    return inner;
  }
  function unary() {
    if (peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = take().value;
      return { type: 'unary', op, expr: unary() };
    }
    return primary();
  }
  function primary() {
    const t = peek();
    if (t.type === 'number' || t.type === 'string' || t.type === 'bool') {
      take();
      return { type: t.type, value: t.value };
    }
    if (t.type === 'sheet' || t.type === 'ref') return refOrRange();
    if (t.type === 'ident') {
      const name = take().value;
      if (peek().type === '(') {
        take();
        const args = [];
        if (peek().type !== ')') {
          args.push(comparison());
          while (peek().type === ',') {
            take();
            args.push(comparison());
          }
        }
        if (peek().type !== ')') throw new FormulaError(ERR.VALUE);
        take();
        return { type: 'func', name, args };
      }
      return { type: 'name', name };
    }
    if (t.type === '(') {
      take();
      const expr = comparison();
      if (peek().type !== ')') throw new FormulaError(ERR.VALUE);
      take();
      return expr;
    }
    throw new FormulaError(ERR.VALUE);
  }
  function refOrRange() {
    let sheet = null;
    if (peek().type === 'sheet') sheet = take().value;
    if (peek().type !== 'ref') throw new FormulaError(ERR.REF);
    const a = take();
    sheet = sheet || a.sheet || null;
    const left = { type: 'ref', col: a.col, row: a.row, absCol: a.absCol, absRow: a.absRow, sheet };
    if (peek().type === ':') {
      take();
      if (peek().type === 'sheet') take();
      if (peek().type !== 'ref') throw new FormulaError(ERR.REF);
      const b = take();
      return {
        type: 'range',
        sheet: sheet || b.sheet || null,
        left: { col: a.col, row: a.row, absCol: a.absCol, absRow: a.absRow },
        right: { col: b.col, row: b.row, absCol: b.absCol, absRow: b.absRow },
      };
    }
    return left;
  }

  const ast = comparison();
  if (peek().type !== 'eof') throw new FormulaError(ERR.VALUE);
  return ast;
}

export function parseFormula(text) {
  const raw = String(text || '').trim();
  const body = raw.startsWith('=') ? raw.slice(1) : raw;
  if (!body) throw new FormulaError(ERR.VALUE);
  return parseTokens(tokenize(body));
}

export function collectRefs(ast, into = []) {
  if (!ast) return into;
  if (ast.type === 'ref') {
    into.push({ sheet: ast.sheet, col: ast.col, row: ast.row });
  } else if (ast.type === 'range') {
    const c0 = Math.min(ast.left.col, ast.right.col);
    const c1 = Math.max(ast.left.col, ast.right.col);
    const r0 = Math.min(ast.left.row, ast.right.row);
    const r1 = Math.max(ast.left.row, ast.right.row);
    into.push({ sheet: ast.sheet, col: c0, row: r0, col1: c1, row1: r1, range: true });
  } else if (ast.type === 'binary') {
    collectRefs(ast.left, into);
    collectRefs(ast.right, into);
  } else if (ast.type === 'unary' || ast.type === 'percent') {
    collectRefs(ast.expr, into);
  } else if (ast.type === 'func') {
    for (const arg of ast.args) collectRefs(arg, into);
  }
  return into;
}

function toNumber(value) {
  if (isError(value)) throw value;
  if (value == null || value === '') return 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new FormulaError(ERR.NUM);
    return value;
  }
  const n = Number(String(value).trim());
  if (!Number.isFinite(n)) throw new FormulaError(ERR.VALUE);
  return n;
}

function toText(value) {
  if (isError(value)) throw value;
  if (value == null) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return String(value);
}

function toBool(value) {
  if (isError(value)) throw value;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (value == null || value === '') return false;
  const s = String(value).toUpperCase();
  if (s === 'TRUE') return true;
  if (s === 'FALSE') return false;
  throw new FormulaError(ERR.VALUE);
}

function flatten(value, out, budget) {
  if (Array.isArray(value)) {
    for (const item of value) flatten(item, out, budget);
    return out;
  }
  out.push(value);
  budget.ops += 1;
  if (budget.ops > budget.maxOps) throw new FormulaError(ERR.NUM);
  return out;
}

function compare(a, b) {
  if (isError(a)) throw a;
  if (isError(b)) throw b;
  if (typeof a === 'number' && typeof b === 'number') return a === b ? 0 : a < b ? -1 : 1;
  return toText(a).localeCompare(toText(b), undefined, { numeric: true, sensitivity: 'base' });
}

function evalAst(ast, ctx) {
  ctx.ops += 1;
  if (ctx.ops > ctx.maxOps) throw new FormulaError(ERR.NUM);
  switch (ast.type) {
    case 'number':
    case 'string':
    case 'bool':
      return ast.value;
    case 'ref': {
      const got = ctx.getCell(ast.sheet, ast.col, ast.row);
      if (got && got.missing) throw new FormulaError(ERR.REF);
      const value = got?.value;
      if (isError(value)) throw value;
      return value;
    }
    case 'range': {
      const cells = ctx.getRange(ast.sheet, ast.left.col, ast.left.row, ast.right.col, ast.right.row);
      return cells;
    }
    case 'unary': {
      const v = toNumber(evalAst(ast.expr, ctx));
      return ast.op === '-' ? -v : v;
    }
    case 'percent':
      return toNumber(evalAst(ast.expr, ctx)) / 100;
    case 'binary': {
      if (ast.op === '&') return toText(evalAst(ast.left, ctx)) + toText(evalAst(ast.right, ctx));
      if (['=', '<>', '<', '>', '<=', '>='].includes(ast.op)) {
        const cmp = compare(evalAst(ast.left, ctx), evalAst(ast.right, ctx));
        if (ast.op === '=') return cmp === 0;
        if (ast.op === '<>') return cmp !== 0;
        if (ast.op === '<') return cmp < 0;
        if (ast.op === '>') return cmp > 0;
        if (ast.op === '<=') return cmp <= 0;
        return cmp >= 0;
      }
      const a = toNumber(evalAst(ast.left, ctx));
      const b = toNumber(evalAst(ast.right, ctx));
      if (ast.op === '+') return a + b;
      if (ast.op === '-') return a - b;
      if (ast.op === '*') return a * b;
      if (ast.op === '/') {
        if (b === 0) throw new FormulaError(ERR.DIV0);
        return a / b;
      }
      if (ast.op === '^') return a ** b;
      throw new FormulaError(ERR.NAME);
    }
    case 'name':
      throw new FormulaError(ERR.NAME);
    case 'func':
      return evalFunc(ast.name, ast.args, ctx);
    default:
      throw new FormulaError(ERR.VALUE);
  }
}

function numbersOf(args, ctx) {
  const out = [];
  for (const arg of args) {
    const value = evalAst(arg, ctx);
    const flat = flatten(value, [], ctx);
    for (const item of flat) {
      if (item == null || item === '') continue;
      if (isError(item)) throw item;
      if (typeof item === 'number' && Number.isFinite(item)) out.push(item);
      else if (typeof item === 'boolean') out.push(item ? 1 : 0);
      else if (typeof item === 'string' && item && looksNumber(item)) out.push(Number(item));
    }
  }
  return out;
}

function looksNumber(s) {
  return /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(String(s).trim());
}

function evalFunc(name, args, ctx) {
  const n = name.toUpperCase();
  if (!FUNCS.has(n)) throw new FormulaError(ERR.NAME);
  if (n === 'IF') {
    if (args.length < 2 || args.length > 3) throw new FormulaError(ERR.VALUE);
    const cond = toBool(evalAst(args[0], ctx));
    if (cond) return evalAst(args[1], ctx);
    return args[2] ? evalAst(args[2], ctx) : false;
  }
  if (n === 'NOT') {
    if (args.length !== 1) throw new FormulaError(ERR.VALUE);
    return !toBool(evalAst(args[0], ctx));
  }
  if (n === 'AND' || n === 'OR') {
    let acc = n === 'AND';
    for (const arg of args) {
      const flat = flatten(evalAst(arg, ctx), [], ctx);
      for (const item of flat) {
        if (item == null || item === '') continue;
        const b = toBool(item);
        if (n === 'AND') {
          acc = acc && b;
          if (!acc) return false;
        } else {
          acc = acc || b;
          if (acc) return true;
        }
      }
    }
    return acc;
  }
  if (n === 'CONCAT' || n === 'CONCATENATE') {
    let s = '';
    for (const arg of args) {
      const flat = flatten(evalAst(arg, ctx), [], ctx);
      for (const item of flat) {
        if (item == null) continue;
        s += toText(item);
      }
    }
    return s;
  }
  if (n === 'ROUND') {
    if (args.length < 1 || args.length > 2) throw new FormulaError(ERR.VALUE);
    const value = toNumber(evalAst(args[0], ctx));
    const digits = args[1] ? Math.trunc(toNumber(evalAst(args[1], ctx))) : 0;
    const f = 10 ** digits;
    return Math.round((value + Number.EPSILON) * f) / f;
  }
  if (n === 'COUNTA') {
    let count = 0;
    for (const arg of args) {
      const flat = flatten(evalAst(arg, ctx), [], ctx);
      for (const item of flat) {
        if (item == null || item === '') continue;
        if (isError(item)) throw item;
        count += 1;
      }
    }
    return count;
  }
  if (n === 'COUNT') return numbersOf(args, ctx).length;
  const nums = numbersOf(args, ctx);
  if (n === 'SUM') return nums.reduce((a, b) => a + b, 0);
  if (n === 'AVERAGE') {
    if (!nums.length) throw new FormulaError(ERR.DIV0);
    return nums.reduce((a, b) => a + b, 0) / nums.length;
  }
  if (n === 'MIN') {
    if (!nums.length) throw new FormulaError(ERR.VALUE);
    return Math.min(...nums);
  }
  if (n === 'MAX') {
    if (!nums.length) throw new FormulaError(ERR.VALUE);
    return Math.max(...nums);
  }
  throw new FormulaError(ERR.NAME);
}

export function evaluateFormula(text, ctx) {
  const budget = {
    getCell: ctx.getCell,
    getRange: ctx.getRange,
    ops: 0,
    maxOps: ctx.maxOps || 250_000,
  };
  try {
    const ast = typeof text === 'object' && text?.type ? text : parseFormula(text);
    const value = evalAst(ast, budget);
    if (Array.isArray(value)) {
      const first = value.find((item) => item != null && item !== '');
      return first === undefined ? 0 : first;
    }
    return value;
  } catch (err) {
    if (isError(err)) return err;
    return new FormulaError(ERR.VALUE);
  }
}

function shiftIndex(index, at, count, abs) {
  if (abs) {
    if (count < 0 && index >= at && index < at - count) return null;
    if (index >= at) return index + count;
    return index;
  }
  if (count < 0 && index >= at && index < at - count) return null;
  if (index >= at) return index + count;
  return index;
}

function shiftPoint(pt, change) {
  const next = { ...pt };
  if (change.kind === 'rows') {
    const row = shiftIndex(pt.row, change.at, change.count, pt.absRow);
    if (row == null) return null;
    next.row = row;
  } else if (change.kind === 'cols') {
    const col = shiftIndex(pt.col, change.at, change.count, pt.absCol);
    if (col == null) return null;
    next.col = col;
  }
  return next;
}

function printRef(pt, sheet) {
  const a1 = formatA1(pt.col, pt.row, pt.absCol, pt.absRow);
  if (!sheet) return a1;
  const q = /[^A-Za-z0-9_]/.test(sheet) ? `'${sheet.replaceAll("'", "''")}'` : sheet;
  return `${q}!${a1}`;
}

export function adjustAst(ast, change) {
  if (!ast) return ast;
  const sameSheet = !ast.sheet || ast.sheet === change.sheetName;
  if (ast.type === 'ref') {
    if (!sameSheet) return ast;
    const next = shiftPoint(ast, change);
    if (!next) return { type: 'error', code: ERR.REF };
    return { ...ast, ...next };
  }
  if (ast.type === 'range') {
    if (!sameSheet) return ast;
    const left = shiftPoint({ ...ast.left }, change);
    const right = shiftPoint({ ...ast.right }, change);
    if (!left || !right) return { type: 'error', code: ERR.REF };
    return { ...ast, left, right };
  }
  if (ast.type === 'binary') return { ...ast, left: adjustAst(ast.left, change), right: adjustAst(ast.right, change) };
  if (ast.type === 'unary' || ast.type === 'percent') return { ...ast, expr: adjustAst(ast.expr, change) };
  if (ast.type === 'func') return { ...ast, args: ast.args.map((arg) => adjustAst(arg, change)) };
  return ast;
}

export function printAst(ast) {
  if (!ast) return '';
  if (ast.type === 'error') return ast.code;
  if (ast.type === 'number') return String(ast.value);
  if (ast.type === 'string') return `"${String(ast.value).replaceAll('"', '""')}"`;
  if (ast.type === 'bool') return ast.value ? 'TRUE' : 'FALSE';
  if (ast.type === 'ref') return printRef(ast, ast.sheet);
  if (ast.type === 'range') {
    const sheet = ast.sheet ? printRef({ ...ast.left, col: ast.left.col, row: ast.left.row }, ast.sheet).split('!')[0] + '!' : '';
    return `${sheet}${formatA1(ast.left.col, ast.left.row, ast.left.absCol, ast.left.absRow)}:${formatA1(
      ast.right.col,
      ast.right.row,
      ast.right.absCol,
      ast.right.absRow,
    )}`;
  }
  if (ast.type === 'unary') return `${ast.op}${printAst(ast.expr)}`;
  if (ast.type === 'percent') return `${printAst(ast.expr)}%`;
  if (ast.type === 'binary') {
    const wrap = (node) =>
      node.type === 'binary' ? `(${printAst(node)})` : printAst(node);
    return `${wrap(ast.left)}${ast.op}${wrap(ast.right)}`;
  }
  if (ast.type === 'func') return `${ast.name}(${ast.args.map(printAst).join(',')})`;
  if (ast.type === 'name') return ast.name;
  return '';
}

export function adjustFormula(text, change) {
  const raw = String(text || '');
  const prefix = raw.trimStart().startsWith('=') ? '=' : '';
  try {
    const ast = parseFormula(raw);
    const next = adjustAst(ast, change);
    if (next.type === 'error') return prefix + next.code;
    return prefix + printAst(next);
  } catch {
    return raw;
  }
}

const api = {
  ERR,
  FormulaError,
  isError,
  colToLetters,
  lettersToCol,
  formatA1,
  parseA1,
  tokenize,
  parseFormula,
  collectRefs,
  evaluateFormula,
  adjustFormula,
  adjustAst,
  printAst,
};
globalThis.SheetsFormula = api;
export default api;
