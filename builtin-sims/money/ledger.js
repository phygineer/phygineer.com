// Money pure-JS personal-finance ledger engine.
// Exact integer minor-unit arithmetic; supports multi-currency accounts,
// cross-currency transfers, and user-editable offline exchange rates.

export const CURRENCIES = {
  USD: 2, EUR: 2, GBP: 2, INR: 2, JPY: 0, AUD: 2, CAD: 2, CHF: 2,
  CNY: 2, SGD: 2, AED: 2, HKD: 2, NZD: 2, KRW: 0, MXN: 2, BRL: 2,
  SEK: 2, NOK: 2, DKK: 2, PLN: 2, ZAR: 2, SAR: 2, THB: 2, MYR: 2,
  IDR: 2, PHP: 2, TRY: 2, KWD: 3, BHD: 3,
};

// Default offline baseline rates expressed as units of currency per 1 USD.
export const DEFAULT_RATES_USD = {
  USD: 1, EUR: 0.92, GBP: 0.79, INR: 84.5, JPY: 152, AUD: 1.54, CAD: 1.39, CHF: 0.88,
  CNY: 7.25, SGD: 1.34, AED: 3.6725, HKD: 7.78, NZD: 1.68, KRW: 1380, MXN: 20.1, BRL: 5.8,
  SEK: 10.7, NOK: 11.0, DKK: 6.86, PLN: 4.02, ZAR: 18.1, SAR: 3.75, THB: 34.2, MYR: 4.42,
  IDR: 15800, PHP: 58.2, TRY: 34.5, KWD: 0.307, BHD: 0.376,
};

export const ACCOUNT_KINDS = ['bank', 'cash', 'savings', 'credit'];

export const CATEGORIES = [
  'Food & groceries', 'Dining', 'Transport', 'Housing', 'Bills', 'Health',
  'Shopping', 'Entertainment', 'Education', 'Travel', 'Gifts',
  'Salary', 'Freelance', 'Reimbursement', 'Other',
];

export const FREQUENCIES = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'];

export class MoneyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MoneyError';
  }
}

let _seq = 1;
function uid(prefix = 'm') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
  return `${prefix}_${Date.now().toString(36)}_${(_seq++).toString(36)}`;
}

export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function currentMonth() {
  return todayIso().slice(0, 7);
}

/** Format integer minor units as localized currency string. */
export function formatMoney(amountMinor, currency = 'USD') {
  const digits = CURRENCIES[currency] ?? 2;
  const val = amountMinor / (10 ** digits);
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency', currency,
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(val);
  } catch {
    return `${currency} ${val.toFixed(digits)}`;
  }
}

/** Parse decimal string into exact integer minor units without floating-point rounding. */
export function parseMinor(text, currency = 'USD', { signed = false, allowZero = false } = {}) {
  const digits = CURRENCIES[currency];
  if (digits === undefined) throw new MoneyError(`Unsupported currency '${currency}'.`);
  const s = String(text ?? '').trim();
  const re = new RegExp(`^${signed ? '-?' : ''}\\d+(?:\\.\\d{1,${Math.max(1, digits)}})?$`);
  if (!re.test(s) || (digits === 0 && s.includes('.'))) {
    throw new MoneyError(`Enter a valid ${currency} amount with up to ${digits} decimal places.`);
  }
  const neg = s.startsWith('-');
  const [whole, frac = ''] = s.replace('-', '').split('.');
  const value = Number(whole + frac.padEnd(digits, '0')) * (neg ? -1 : 1);
  if (!Number.isSafeInteger(value) || Math.abs(value) > 9_000_000_000_000) {
    throw new MoneyError('Amount is out of supported range.');
  }
  if (!signed && !allowZero && value <= 0) throw new MoneyError('Amount must be greater than zero.');
  return value;
}

export function minorToDecimal(amountMinor, currency = 'USD') {
  const digits = CURRENCIES[currency] ?? 2;
  const abs = String(Math.abs(amountMinor)).padStart(digits + 1, '0');
  return `${amountMinor < 0 ? '-' : ''}${digits ? `${abs.slice(0, -digits)}.${abs.slice(-digits)}` : abs}`;
}

export function createEmptyState(baseCurrency = 'USD') {
  return {
    version: 3,
    baseCurrency: CURRENCIES[baseCurrency] !== undefined ? baseCurrency : 'USD',
    exchangeRates: {},
    accounts: [],
    transactions: [],
    budgets: [],
    recurring: [],
    splits: [],
    savedViews: [],
  };
}

// ── Exchange Rates & Conversion ──────────────────────────────────────────────

export function getRatePerUsd(state, currency) {
  if (CURRENCIES[currency] === undefined) throw new MoneyError(`Unsupported currency '${currency}'.`);
  const custom = state?.exchangeRates?.[currency];
  if (typeof custom === 'number' && Number.isFinite(custom) && custom > 0) return custom;
  return DEFAULT_RATES_USD[currency] ?? 1;
}

/** Return conversion multiplier: 1 `fromCurrency` = rate * `toCurrency`. */
export function getExchangeRate(state, fromCurrency, toCurrency) {
  if (fromCurrency === toCurrency) return 1;
  return getRatePerUsd(state, toCurrency) / getRatePerUsd(state, fromCurrency);
}

/** Set custom exchange rate for `currency` as units per 1 USD (or relative to `base`). */
export function setExchangeRate(state, currency, rate, base = 'USD') {
  if (CURRENCIES[currency] === undefined) throw new MoneyError(`Unsupported currency '${currency}'.`);
  if (CURRENCIES[base] === undefined) throw new MoneyError(`Unsupported base currency '${base}'.`);
  const num = Number(rate);
  if (!Number.isFinite(num) || num <= 0) throw new MoneyError('Exchange rate must be a positive number.');
  if (!state.exchangeRates || typeof state.exchangeRates !== 'object') state.exchangeRates = {};
  if (currency === base) return 1;
  const perUsd = base === 'USD' ? num : num * getRatePerUsd(state, base);
  state.exchangeRates[currency] = perUsd;
  return perUsd;
}

export function resetExchangeRates(state) {
  state.exchangeRates = {};
  return getExchangeRates(state);
}

export function getExchangeRates(state, base = null) {
  const b = base || state?.baseCurrency || 'USD';
  const basePerUsd = getRatePerUsd(state, b);
  const rates = {};
  for (const cur of Object.keys(CURRENCIES)) {
    rates[cur] = cur === b ? 1 : getRatePerUsd(state, cur) / basePerUsd;
  }
  return { base: b, rates, custom: { ...(state?.exchangeRates || {}) } };
}

export function setBaseCurrency(state, currency) {
  if (CURRENCIES[currency] === undefined) throw new MoneyError(`Unsupported currency '${currency}'.`);
  state.baseCurrency = currency;
  return currency;
}

/** Convert integer minor units from `fromCurrency` to integer minor units of `toCurrency`. */
export function convertMinor(state, amountMinor, fromCurrency, toCurrency) {
  if (fromCurrency === toCurrency || amountMinor === 0) return Math.trunc(amountMinor);
  const fromDigits = CURRENCIES[fromCurrency];
  const toDigits = CURRENCIES[toCurrency];
  if (fromDigits === undefined || toDigits === undefined) {
    throw new MoneyError(`Unsupported currency conversion '${fromCurrency}' -> '${toCurrency}'.`);
  }
  const rate = getExchangeRate(state, fromCurrency, toCurrency);
  const major = amountMinor / (10 ** fromDigits);
  return Math.round(major * rate * (10 ** toDigits));
}

export function createStarterState(currency = 'USD') {
  const s = createEmptyState(currency);
  const m = currentMonth();
  const checking = createAccount(s, { name: 'Main Checking', currency, kind: 'bank', opening_balance_minor: parseMinor('2500', currency) });
  const card = createAccount(s, { name: 'Credit Card', currency, kind: 'credit', opening_balance_minor: parseMinor('-120', currency, { signed: true }) });
  createTransaction(s, {
    account_id: checking.id, kind: 'income', amount_minor: parseMinor('4200', currency),
    date: `${m}-01`, description: 'Monthly Salary', merchant: 'Employer', category: 'Salary',
  });
  createTransaction(s, {
    account_id: checking.id, kind: 'expense', amount_minor: parseMinor('1350', currency),
    date: `${m}-02`, description: 'Apartment Rent', merchant: 'Landlord', category: 'Housing',
  });
  createTransaction(s, {
    account_id: card.id, kind: 'expense', amount_minor: parseMinor('86.50', currency),
    date: `${m}-05`, description: 'Weekly Groceries', merchant: 'Fresh Market', category: 'Food & groceries',
  });
  createTransaction(s, {
    account_id: card.id, kind: 'expense', amount_minor: parseMinor('64', currency),
    date: `${m}-08`, description: 'Team Dinner', merchant: 'Bistro', category: 'Dining',
    splits: [{ person: 'Alex', amount_minor: parseMinor('32', currency) }],
  });
  setBudget(s, { month: m, currency, category: 'Food & groceries', amount_minor: parseMinor('400', currency) });
  setBudget(s, { month: m, currency, category: 'Dining', amount_minor: parseMinor('200', currency) });
  createRecurring(s, {
    account_id: checking.id, description: 'Internet Bill', category: 'Bills',
    kind: 'expense', amount_minor: parseMinor('60', currency), frequency: 'monthly', next_date: `${m}-15`,
  });
  return s;
}

// ── Accounts ─────────────────────────────────────────────────────────────────

export function computeAccountBalances(state) {
  const map = new Map();
  for (const a of state.accounts) map.set(a.id, a.opening_balance_minor || 0);
  for (const tx of state.transactions) {
    if (tx.kind === 'income') {
      map.set(tx.account_id, (map.get(tx.account_id) || 0) + tx.amount_minor);
    } else if (tx.kind === 'expense') {
      map.set(tx.account_id, (map.get(tx.account_id) || 0) - tx.amount_minor);
    } else if (tx.kind === 'transfer') {
      map.set(tx.account_id, (map.get(tx.account_id) || 0) - tx.amount_minor);
      if (tx.to_account_id) {
        map.set(tx.to_account_id, (map.get(tx.to_account_id) || 0) + (tx.to_amount_minor ?? tx.amount_minor));
      }
    }
  }
  return state.accounts.map((a) => ({ ...a, balance_minor: map.get(a.id) ?? 0 }));
}

export function createAccount(state, { name, currency = 'USD', kind = 'bank', opening_balance_minor = 0 }) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new MoneyError('Account name is required.');
  if (CURRENCIES[currency] === undefined) throw new MoneyError(`Unsupported currency '${currency}'.`);
  if (!ACCOUNT_KINDS.includes(kind)) throw new MoneyError(`Invalid account kind '${kind}'.`);
  const acc = {
    id: uid('acc'),
    name: cleanName,
    currency,
    kind,
    opening_balance_minor: Math.trunc(Number(opening_balance_minor) || 0),
    archived: false,
  };
  state.accounts.push(acc);
  return { ...acc, balance_minor: acc.opening_balance_minor };
}

export function updateAccount(state, id, patch = {}) {
  const acc = state.accounts.find((a) => a.id === id);
  if (!acc) throw new MoneyError('Account not found.');
  if (patch.name !== undefined) {
    const clean = String(patch.name).trim();
    if (!clean) throw new MoneyError('Account name cannot be empty.');
    acc.name = clean;
  }
  if (patch.opening_balance_minor !== undefined) {
    acc.opening_balance_minor = Math.trunc(Number(patch.opening_balance_minor) || 0);
  }
  if (patch.archived !== undefined) acc.archived = Boolean(patch.archived);
  return computeAccountBalances(state).find((a) => a.id === id);
}

// ── Transactions ─────────────────────────────────────────────────────────────

function validateDate(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d || ''))) throw new MoneyError('Date must be YYYY-MM-DD.');
  return String(d);
}

function hasSettledRepayment(state, txId) {
  return state.splits.some((sp) => sp.transaction_id === txId && sp.settled);
}

export function createTransaction(state, input) {
  const acc = state.accounts.find((a) => a.id === input.account_id);
  if (!acc) throw new MoneyError('Select a valid account.');
  if (acc.archived) throw new MoneyError('Unarchive this account before adding transactions.');

  const kind = input.kind || 'expense';
  if (!['expense', 'income', 'transfer'].includes(kind)) throw new MoneyError(`Invalid kind '${kind}'.`);

  const amount = Math.trunc(Number(input.amount_minor));
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new MoneyError('Amount must be a positive integer in minor units.');

  let toAccId = null;
  let toAmountMinor = null;
  let toCurrency = null;
  if (kind === 'transfer') {
    const toAcc = state.accounts.find((a) => a.id === input.to_account_id);
    if (!toAcc) throw new MoneyError('Transfers require a destination account.');
    if (toAcc.id === acc.id) throw new MoneyError('Source and destination accounts must differ.');
    if (toAcc.archived) throw new MoneyError('Destination account is archived.');
    if (toAcc.currency !== acc.currency) {
      if (input.to_amount_minor == null) {
        throw new MoneyError('Cross-currency transfers require a destination amount (to_amount_minor).');
      }
      const dstAmt = Math.trunc(Number(input.to_amount_minor));
      if (!Number.isSafeInteger(dstAmt) || dstAmt <= 0) {
        throw new MoneyError('Destination amount must be a positive integer in minor units.');
      }
      toAmountMinor = dstAmt;
      toCurrency = toAcc.currency;
    } else {
      toAmountMinor = amount;
      toCurrency = acc.currency;
    }
    toAccId = toAcc.id;
  }

  const desc = String(input.description || '').trim();
  if (!desc) throw new MoneyError('Description is required.');
  const date = validateDate(input.date || todayIso());

  const splitsInput = Array.isArray(input.splits) ? input.splits : [];
  if (splitsInput.length && kind !== 'expense') throw new MoneyError('Only expenses can be split.');
  const splitSum = splitsInput.reduce((sum, sp) => sum + Math.trunc(Number(sp.amount_minor) || 0), 0);
  if (splitSum > amount) throw new MoneyError('Split shares cannot exceed the total expense amount.');

  const tx = {
    id: uid('tx'),
    account_id: acc.id,
    to_account_id: toAccId,
    currency: acc.currency,
    to_currency: toCurrency,
    kind,
    amount_minor: amount,
    to_amount_minor: toAmountMinor,
    date,
    time: input.time ? String(input.time).slice(0, 5) : null,
    description: desc,
    merchant: String(input.merchant || '').trim(),
    category: kind === 'transfer' ? 'Transfer' : (String(input.category || '').trim() || 'Other'),
    notes: String(input.notes || '').trim(),
    tags: Array.isArray(input.tags) ? [...new Set(input.tags.map((t) => String(t).trim()).filter(Boolean))] : [],
    repayment_split_id: input.repayment_split_id || null,
    version: 1,
  };
  state.transactions.push(tx);

  for (const sp of splitsInput) {
    const person = String(sp.person || '').trim();
    const spAmt = Math.trunc(Number(sp.amount_minor));
    if (!person || spAmt <= 0) throw new MoneyError('Each split needs a person and positive amount.');
    state.splits.push({
      id: uid('sp'),
      transaction_id: tx.id,
      person,
      amount_minor: spAmt,
      settled: false,
      repayment_tx_id: null,
      description: tx.description,
      currency: acc.currency,
    });
  }
  return tx;
}

export function updateTransaction(state, id, patch = {}) {
  const tx = state.transactions.find((t) => t.id === id);
  if (!tx) throw new MoneyError('Transaction not found.');
  if (tx.repayment_split_id) throw new MoneyError('Undo the linked split repayment instead of editing this entry.');
  if (hasSettledRepayment(state, id)) throw new MoneyError('This expense has settled repayments; undo them before editing.');

  if (patch.account_id && patch.account_id !== tx.account_id) {
    const acc = state.accounts.find((a) => a.id === patch.account_id);
    if (!acc || acc.archived) throw new MoneyError('Target account is invalid or archived.');
    if (acc.currency !== tx.currency) throw new MoneyError('Cannot move transaction to an account with a different currency.');
    tx.account_id = acc.id;
  }
  if (patch.date !== undefined) tx.date = validateDate(patch.date);
  if (patch.time !== undefined) tx.time = patch.time ? String(patch.time).slice(0, 5) : null;
  if (patch.description !== undefined) {
    const d = String(patch.description).trim();
    if (!d) throw new MoneyError('Description cannot be empty.');
    tx.description = d;
  }
  if (patch.merchant !== undefined) tx.merchant = String(patch.merchant).trim();
  if (patch.category !== undefined) tx.category = String(patch.category).trim() || 'Other';
  if (patch.notes !== undefined) tx.notes = String(patch.notes).trim();
  if (patch.tags !== undefined) {
    tx.tags = [...new Set((patch.tags || []).map((t) => String(t).trim()).filter(Boolean))];
  }
  if (patch.amount_minor !== undefined) {
    const amt = Math.trunc(Number(patch.amount_minor));
    if (!Number.isSafeInteger(amt) || amt <= 0) throw new MoneyError('Amount must be positive.');
    tx.amount_minor = amt;
  }
  tx.version = (tx.version || 1) + 1;
  return tx;
}

export function deleteTransaction(state, id) {
  const idx = state.transactions.findIndex((t) => t.id === id);
  if (idx === -1) throw new MoneyError('Transaction not found.');
  const tx = state.transactions[idx];
  if (tx.repayment_split_id) throw new MoneyError('Undo the repayment from Shared Expenses instead of deleting directly.');
  if (hasSettledRepayment(state, id)) throw new MoneyError('Cannot delete an expense with settled repayments. Undo them first.');
  state.transactions.splice(idx, 1);
  state.splits = state.splits.filter((sp) => sp.transaction_id !== id);
  return { deleted: id };
}

export function bulkUpdateTransactions(state, ids, patch = {}) {
  let changed = 0;
  const skipped = [];
  for (const id of ids) {
    try {
      if (patch.delete) deleteTransaction(state, id);
      else updateTransaction(state, id, patch);
      changed++;
    } catch {
      skipped.push(id);
    }
  }
  return { changed, skipped };
}

export function listTransactions(state, filters = {}) {
  const q = String(filters.search || '').trim().toLowerCase();
  let items = state.transactions.filter((tx) => {
    if (filters.account_id && tx.account_id !== filters.account_id && tx.to_account_id !== filters.account_id) return false;
    if (filters.currency && filters.currency !== 'ALL' && tx.currency !== filters.currency && tx.to_currency !== filters.currency) return false;
    if (filters.kind && tx.kind !== filters.kind) return false;
    if (filters.category && tx.category !== filters.category) return false;
    if (filters.uncategorized && tx.category && tx.category !== 'Other') return false;
    if (filters.tag && !(tx.tags || []).includes(filters.tag)) return false;
    if (filters.from && tx.date < filters.from) return false;
    if (filters.to && tx.date > filters.to) return false;
    if (filters.month && !tx.date.startsWith(filters.month)) return false;
    if (filters.min_minor != null && tx.amount_minor < filters.min_minor) return false;
    if (filters.max_minor != null && tx.amount_minor > filters.max_minor) return false;
    if (q) {
      const hay = `${tx.description} ${tx.merchant} ${tx.category} ${tx.notes} ${(tx.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const sort = filters.sort || 'date_desc';
  items = [...items].sort((a, b) => {
    if (sort === 'date_asc') return `${a.date} ${a.time || ''}`.localeCompare(`${b.date} ${b.time || ''}`);
    if (sort === 'amount_desc') return b.amount_minor - a.amount_minor;
    if (sort === 'amount_asc') return a.amount_minor - b.amount_minor;
    if (sort === 'category') return a.category.localeCompare(b.category);
    return `${b.date} ${b.time || ''}`.localeCompare(`${a.date} ${a.time || ''}`);
  });

  // Totals per currency
  const byCur = new Map();
  for (const tx of items) {
    let row = byCur.get(tx.currency);
    if (!row) { row = { currency: tx.currency, income_minor: 0, expense_minor: 0, transfer_minor: 0, count: 0 }; byCur.set(tx.currency, row); }
    row.count++;
    if (tx.kind === 'income' && !tx.repayment_split_id) row.income_minor += tx.amount_minor;
    else if (tx.kind === 'expense') row.expense_minor += tx.amount_minor;
    else if (tx.kind === 'transfer') row.transfer_minor += tx.amount_minor;
  }

  return { items, total: items.length, totals: [...byCur.values()] };
}

// ── Budgets, Recurring, Splits ───────────────────────────────────────────────

export function setBudget(state, { month, currency, category, amount_minor }) {
  const amt = Math.trunc(Number(amount_minor));
  if (!Number.isSafeInteger(amt) || amt <= 0) throw new MoneyError('Budget amount must be positive.');
  const cat = String(category || '').trim();
  if (!cat) throw new MoneyError('Category is required.');
  const existing = state.budgets.find((b) => b.month === month && b.currency === currency && b.category === cat);
  if (existing) {
    existing.amount_minor = amt;
    return existing;
  }
  const b = { id: uid('bud'), month, currency, category: cat, amount_minor: amt };
  state.budgets.push(b);
  return b;
}

export function deleteBudget(state, id) {
  state.budgets = state.budgets.filter((b) => b.id !== id);
}

/** Advance YYYY-MM-DD by frequency while preserving original day-of-month anchor (e.g. Jan 31 -> Feb 28 -> Mar 31). */
export function advanceDate(isoDate, frequency, anchorDay = null) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const targetDay = anchorDay || d;
  if (frequency === 'weekly' || frequency === 'biweekly') {
    const dt = new Date(Date.UTC(y, m - 1, d + (frequency === 'weekly' ? 7 : 14)));
    return dt.toISOString().slice(0, 10);
  }
  const addMonths = frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : 12;
  const totalMonths = (y * 12 + (m - 1)) + addMonths;
  const ny = Math.floor(totalMonths / 12);
  const nm = (totalMonths % 12) + 1;
  const maxDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const nd = Math.min(targetDay, maxDay);
  return `${ny}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

export function createRecurring(state, { account_id, description, category = 'Bills', kind = 'expense', amount_minor, frequency = 'monthly', next_date }) {
  const acc = state.accounts.find((a) => a.id === account_id);
  if (!acc) throw new MoneyError('Select a valid account.');
  if (!FREQUENCIES.includes(frequency)) throw new MoneyError(`Frequency must be one of: ${FREQUENCIES.join(', ')}.`);
  const amt = Math.trunc(Number(amount_minor));
  if (amt <= 0) throw new MoneyError('Amount must be positive.');
  const date = validateDate(next_date || todayIso());
  const rec = {
    id: uid('rec'),
    account_id,
    currency: acc.currency,
    description: String(description || '').trim() || 'Recurring entry',
    category: String(category || 'Bills').trim(),
    kind: kind === 'income' ? 'income' : 'expense',
    amount_minor: amt,
    frequency,
    next_date: date,
    anchor_day: Number(date.split('-')[2]),
    active: true,
  };
  state.recurring.push(rec);
  return rec;
}

export function recordRecurring(state, id, dateOverride = null) {
  const rec = state.recurring.find((r) => r.id === id);
  if (!rec) throw new MoneyError('Recurring schedule not found.');
  const tx = createTransaction(state, {
    account_id: rec.account_id,
    kind: rec.kind,
    amount_minor: rec.amount_minor,
    date: dateOverride || rec.next_date,
    description: rec.description,
    category: rec.category,
  });
  rec.next_date = advanceDate(rec.next_date, rec.frequency, rec.anchor_day);
  return { transaction: tx, recurring: rec };
}

export function deleteRecurring(state, id) {
  state.recurring = state.recurring.filter((r) => r.id !== id);
}

export function settleSplit(state, splitId, accountId, date = todayIso()) {
  const sp = state.splits.find((s) => s.id === splitId);
  if (!sp) throw new MoneyError('Split not found.');
  if (sp.settled) throw new MoneyError('Split is already settled.');
  const acc = state.accounts.find((a) => a.id === accountId);
  if (!acc || acc.archived) throw new MoneyError('Select an active account.');
  if (acc.currency !== sp.currency) throw new MoneyError('Repayment account must match the split currency.');
  const tx = createTransaction(state, {
    account_id: acc.id,
    kind: 'income',
    amount_minor: sp.amount_minor,
    date,
    description: `Repayment from ${sp.person} (${sp.description})`,
    category: 'Reimbursement',
    repayment_split_id: sp.id,
  });
  sp.settled = true;
  sp.repayment_tx_id = tx.id;
  return { split: sp, transaction: tx };
}

export function undoSettlement(state, splitId) {
  const sp = state.splits.find((s) => s.id === splitId);
  if (!sp || !sp.settled) throw new MoneyError('Split is not settled.');
  if (sp.repayment_tx_id) {
    state.transactions = state.transactions.filter((t) => t.id !== sp.repayment_tx_id);
  }
  sp.settled = false;
  sp.repayment_tx_id = null;
  return sp;
}

// ── Overview & Deterministic Insights ────────────────────────────────────────

export function getOverview(state, month = currentMonth(), currency = null) {
  const accounts = computeAccountBalances(state);
  const baseCur = state.baseCurrency || accounts[0]?.currency || 'USD';

  // Aggregate across ALL currencies, converting to baseCurrency using exchange rates,
  // while preserving exact native per-currency totals in `by_currency`.
  if (currency === 'ALL') {
    const usedCurrencies = [...new Set([
      ...accounts.map((a) => a.currency),
      ...state.transactions.map((t) => t.currency),
    ])];
    const byCurMap = new Map();
    const ensureCur = (c) => {
      if (!byCurMap.has(c)) {
        byCurMap.set(c, { currency: c, balance_minor: 0, income_minor: 0, expense_minor: 0, reimbursement_minor: 0, net_minor: 0 });
      }
      return byCurMap.get(c);
    };
    for (const c of usedCurrencies) ensureCur(c);
    for (const a of accounts) {
      if (!a.archived) ensureCur(a.currency).balance_minor += a.balance_minor;
    }

    let income_minor = 0, expense_minor = 0, reimbursement_minor = 0;
    const catMap = new Map();

    for (const tx of state.transactions) {
      if (!tx.date.startsWith(month)) continue;
      const row = ensureCur(tx.currency);
      const conv = convertMinor(state, tx.amount_minor, tx.currency, baseCur);
      if (tx.kind === 'income') {
        if (tx.repayment_split_id) {
          row.reimbursement_minor += tx.amount_minor;
          reimbursement_minor += conv;
        } else {
          row.income_minor += tx.amount_minor;
          income_minor += conv;
        }
      } else if (tx.kind === 'expense') {
        row.expense_minor += tx.amount_minor;
        expense_minor += conv;
        catMap.set(tx.category, (catMap.get(tx.category) || 0) + conv);
      }
    }

    let balance_minor = 0;
    const by_currency = [...byCurMap.values()].map((r) => {
      r.net_minor = r.income_minor + r.reimbursement_minor - r.expense_minor;
      balance_minor += convertMinor(state, r.balance_minor, r.currency, baseCur);
      return r;
    });

    const budgets = state.budgets
      .filter((b) => b.month === month)
      .map((b) => {
        let spent = 0;
        for (const tx of state.transactions) {
          if (tx.kind === 'expense' && tx.currency === b.currency && tx.category === b.category && tx.date.startsWith(month)) {
            spent += tx.amount_minor;
          }
        }
        return { ...b, spent_minor: spent };
      });

    const categories = [...catMap.entries()]
      .map(([category, amount_minor]) => ({ category, amount_minor }))
      .sort((a, b) => b.amount_minor - a.amount_minor);

    const [y, m] = month.split('-').map(Number);
    const trend = [];
    for (let i = 5; i >= 0; i--) {
      const dt = new Date(Date.UTC(y, m - 1 - i, 1));
      const ym = dt.toISOString().slice(0, 7);
      let inc = 0, exp = 0;
      for (const tx of state.transactions) {
        if (!tx.date.startsWith(ym)) continue;
        if (tx.kind === 'income' && !tx.repayment_split_id) inc += convertMinor(state, tx.amount_minor, tx.currency, baseCur);
        else if (tx.kind === 'expense') exp += convertMinor(state, tx.amount_minor, tx.currency, baseCur);
      }
      trend.push({ month: ym, income_minor: inc, expense_minor: exp });
    }

    return {
      month, currency: 'ALL', display_currency: baseCur, converted: true,
      income_minor, expense_minor, reimbursement_minor,
      net_minor: income_minor + reimbursement_minor - expense_minor,
      balance_minor,
      by_currency,
      accounts: accounts.filter((a) => !a.archived),
      all_accounts: accounts,
      budgets,
      recurring: state.recurring,
      splits: state.splits,
      categories,
      trend,
    };
  }

  const cur = currency || baseCur;
  const curAccounts = accounts.filter((a) => a.currency === cur);
  const balance_minor = curAccounts.reduce((s, a) => s + a.balance_minor, 0);

  let income_minor = 0, expense_minor = 0, reimbursement_minor = 0;
  const catMap = new Map();

  for (const tx of state.transactions) {
    if (tx.currency !== cur || !tx.date.startsWith(month)) continue;
    if (tx.kind === 'income') {
      if (tx.repayment_split_id) reimbursement_minor += tx.amount_minor;
      else income_minor += tx.amount_minor;
    } else if (tx.kind === 'expense') {
      expense_minor += tx.amount_minor;
      catMap.set(tx.category, (catMap.get(tx.category) || 0) + tx.amount_minor);
    }
  }

  const budgets = state.budgets
    .filter((b) => b.month === month && b.currency === cur)
    .map((b) => ({ ...b, spent_minor: catMap.get(b.category) || 0 }));

  const categories = [...catMap.entries()]
    .map(([category, amount_minor]) => ({ category, amount_minor }))
    .sort((a, b) => b.amount_minor - a.amount_minor);

  // 6-month trend ending at `month`
  const [y, m] = month.split('-').map(Number);
  const trend = [];
  for (let i = 5; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, m - 1 - i, 1));
    const ym = dt.toISOString().slice(0, 7);
    let inc = 0, exp = 0;
    for (const tx of state.transactions) {
      if (tx.currency !== cur || !tx.date.startsWith(ym)) continue;
      if (tx.kind === 'income' && !tx.repayment_split_id) inc += tx.amount_minor;
      else if (tx.kind === 'expense') exp += tx.amount_minor;
    }
    trend.push({ month: ym, income_minor: inc, expense_minor: exp });
  }

  return {
    month, currency: cur, display_currency: cur, converted: false,
    income_minor, expense_minor, reimbursement_minor,
    net_minor: income_minor + reimbursement_minor - expense_minor,
    balance_minor,
    accounts: curAccounts,
    all_accounts: accounts,
    budgets,
    recurring: state.recurring.filter((r) => r.currency === cur),
    splits: state.splits.filter((s) => s.currency === cur),
    categories,
    trend,
  };
}

export function findInsights(state) {
  // 1. Likely duplicates: same account, date, amount, and case-insensitive description
  const dupGroups = new Map();
  for (const tx of state.transactions) {
    const key = `${tx.account_id}|${tx.date}|${tx.kind}|${tx.amount_minor}|${tx.description.toLowerCase()}`;
    if (!dupGroups.has(key)) dupGroups.set(key, []);
    dupGroups.get(key).push(tx);
  }
  const duplicates = [...dupGroups.values()]
    .filter((g) => g.length > 1)
    .map((g) => ({
      ids: g.map((t) => t.id),
      date: g[0].date,
      description: g[0].description,
      amount_minor: g[0].amount_minor,
      currency: g[0].currency,
    }));

  // 2. Subscriptions: same normalized description appearing in >= 2 distinct months
  const subGroups = new Map();
  for (const tx of state.transactions) {
    if (tx.kind !== 'expense') continue;
    const key = `${tx.currency}|${tx.description.toLowerCase()}`;
    if (!subGroups.has(key)) subGroups.set(key, []);
    subGroups.get(key).push(tx);
  }
  const subscriptions = [];
  for (const list of subGroups.values()) {
    const months = new Set(list.map((t) => t.date.slice(0, 7)));
    if (months.size >= 2) {
      const avg = Math.round(list.reduce((s, t) => s + t.amount_minor, 0) / list.length);
      const last = list.map((t) => t.date).sort().at(-1);
      subscriptions.push({
        description: list[0].description,
        category: list[0].category,
        currency: list[0].currency,
        months: months.size,
        average_minor: avg,
        last_date: last,
      });
    }
  }

  // 3. Transfer matches: expense in account A & income in account B with same currency, same amount, within 3 days
  const transfer_matches = [];
  const expenses = state.transactions.filter((t) => t.kind === 'expense');
  const incomes = state.transactions.filter((t) => t.kind === 'income' && !t.repayment_split_id);
  const usedIncome = new Set();
  for (const exp of expenses) {
    const expMs = Date.parse(`${exp.date}T00:00:00Z`);
    const match = incomes.find((inc) =>
      !usedIncome.has(inc.id)
      && inc.currency === exp.currency
      && inc.account_id !== exp.account_id
      && inc.amount_minor === exp.amount_minor
      && Math.abs(Date.parse(`${inc.date}T00:00:00Z`) - expMs) <= 3 * 86400_000,
    );
    if (match) {
      usedIncome.add(match.id);
      transfer_matches.push({
        expense_id: exp.id, income_id: match.id,
        amount_minor: exp.amount_minor, currency: exp.currency,
        expense_date: exp.date, income_date: match.date,
        from_account: exp.account_id, to_account: match.account_id,
      });
    }
  }

  return { duplicates, subscriptions, transfer_matches };
}

export function mergeTransfer(state, expenseId, incomeId) {
  const exp = state.transactions.find((t) => t.id === expenseId && t.kind === 'expense');
  const inc = state.transactions.find((t) => t.id === incomeId && t.kind === 'income');
  if (!exp || !inc) throw new MoneyError('Provide a valid expense and income transaction to merge.');
  if (exp.currency !== inc.currency || exp.amount_minor !== inc.amount_minor) {
    throw new MoneyError('Matched entries must have the same currency and amount.');
  }
  if (exp.account_id === inc.account_id) throw new MoneyError('Entries must belong to different accounts.');
  deleteTransaction(state, exp.id);
  deleteTransaction(state, inc.id);
  return createTransaction(state, {
    account_id: exp.account_id,
    to_account_id: inc.account_id,
    kind: 'transfer',
    amount_minor: exp.amount_minor,
    date: exp.date,
    description: exp.description || 'Transfer',
    notes: 'Merged from matching expense & income entries',
  });
}

// ── CSV Import & Formula-Safe Export ─────────────────────────────────────────

function splitCsvRow(row, delim) {
  if (delim === '\t') return row.split('\t').map((c) => c.trim());
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < row.length; i++) {
    const ch = row[i];
    if (ch === '"' && q && row[i + 1] === '"') { cur += '"'; i++; }
    else if (ch === '"') q = !q;
    else if (ch === delim && !q) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function parseFlexibleDate(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m1 = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (m1) {
    const [, a, b, y] = m1;
    const p1 = Number(a), p2 = Number(b);
    // If first part > 12 it's DD/MM/YYYY, else default MM/DD/YYYY unless p2 > 12
    const [month, day] = p1 > 12 ? [p2, p1] : (p2 > 12 ? [p1, p2] : [p1, p2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return null;
}

function cleanAmountString(raw, decimalSep = '.') {
  let s = String(raw || '').trim().replace(/[₹$€£¥,\s]/g, '');
  if (decimalSep === ',') {
    s = String(raw || '').trim().replace(/[₹$€£¥.\s]/g, '').replace(',', '.');
  }
  if (/^\(.*\)$/.test(s)) s = '-' + s.slice(1, -1);
  return s;
}

export function previewCsvImport(state, { account_id, csv_text, decimal_separator = '.' }) {
  const acc = state.accounts.find((a) => a.id === account_id);
  if (!acc) throw new MoneyError('Select a valid account for import.');
  const lines = String(csv_text || '').trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) throw new MoneyError('CSV needs a header row and at least one data row.');
  const header = lines[0];
  const delim = ['\t', ';', ','].sort((a, b) => header.split(b).length - header.split(a).length)[0];
  const cols = splitCsvRow(header, delim);
  const lc = cols.map((c) => c.toLowerCase());
  const findCol = (pats) => lc.findIndex((c) => pats.some((p) => c.includes(p)));
  const dateIdx = findCol(['date', 'txn date', 'posted']);
  const descIdx = findCol(['desc', 'narration', 'merchant', 'memo', 'particular', 'name']);
  const amtIdx = findCol(['amount', 'value']);
  const debIdx = findCol(['debit', 'withdrawal', 'dr']);
  const credIdx = findCol(['credit', 'deposit', 'cr']);
  const catIdx = findCol(['category', 'cat']);
  if (dateIdx < 0 || descIdx < 0 || (amtIdx < 0 && debIdx < 0 && credIdx < 0)) {
    throw new MoneyError('Could not detect Date, Description, and Amount (or Debit/Credit) columns.');
  }

  // Build existing-entry counts for exact deduplication
  const existingCounts = new Map();
  for (const tx of state.transactions) {
    if (tx.account_id !== acc.id) continue;
    const signed = tx.kind === 'expense' ? -tx.amount_minor : tx.amount_minor;
    const k = `${tx.date}|${signed}|${tx.description.toLowerCase()}`;
    existingCounts.set(k, (existingCounts.get(k) || 0) + 1);
  }

  const rows = [];
  let ready = 0, duplicates = 0, errors = 0;
  for (let i = 1; i < Math.min(lines.length, 2001); i++) {
    const cells = splitCsvRow(lines[i], delim);
    const date = parseFlexibleDate(cells[dateIdx]);
    const description = (cells[descIdx] || '').trim();
    const category = catIdx >= 0 && cells[catIdx] ? cells[catIdx].trim() : 'Other';
    let kind = 'expense';
    let amount_minor = 0;
    let error = null;

    if (!date) error = 'Invalid date';
    else if (!description) error = 'Missing description';
    else {
      try {
        if (amtIdx >= 0 && cells[amtIdx]) {
          const val = parseMinor(cleanAmountString(cells[amtIdx], decimal_separator), acc.currency, { signed: true, allowZero: true });
          if (val === 0) { continue; }
          kind = val < 0 ? 'expense' : 'income';
          amount_minor = Math.abs(val);
        } else {
          const dVal = debIdx >= 0 && cells[debIdx] ? parseMinor(cleanAmountString(cells[debIdx], decimal_separator), acc.currency, { signed: true, allowZero: true }) : 0;
          const cVal = credIdx >= 0 && cells[credIdx] ? parseMinor(cleanAmountString(cells[credIdx], decimal_separator), acc.currency, { signed: true, allowZero: true }) : 0;
          if (dVal === 0 && cVal === 0) continue;
          if (dVal !== 0) { kind = 'expense'; amount_minor = Math.abs(dVal); }
          else { kind = 'income'; amount_minor = Math.abs(cVal); }
        }
      } catch (e) {
        error = e.message;
      }
    }

    let duplicate = false;
    if (!error) {
      const signed = kind === 'expense' ? -amount_minor : amount_minor;
      const k = `${date}|${signed}|${description.toLowerCase()}`;
      const rem = existingCounts.get(k) || 0;
      if (rem > 0) { duplicate = true; existingCounts.set(k, rem - 1); duplicates++; }
      else ready++;
    } else {
      errors++;
    }
    rows.push({ row: i, date, description, category, kind, amount_minor, duplicate, error });
  }
  return { rows, ready, duplicates, errors };
}

export function commitCsvImport(state, { account_id, rows }) {
  let imported = 0;
  for (const r of rows) {
    if (r.error || r.duplicate || r.skipped) continue;
    createTransaction(state, {
      account_id, kind: r.kind, amount_minor: r.amount_minor,
      date: r.date, description: r.description, category: r.category || 'Other',
    });
    imported++;
  }
  return { imported };
}

function csvSafeCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function exportCsv(state, filters = {}) {
  const { items } = listTransactions(state, filters);
  const accMap = new Map(state.accounts.map((a) => [a.id, a.name]));
  const header = ['id', 'date', 'time', 'description', 'merchant', 'kind', 'amount', 'currency', 'account', 'to_account', 'to_amount', 'to_currency', 'category', 'tags', 'notes'];
  const lines = [header.join(',')];
  for (const tx of items) {
    const signed = tx.kind === 'expense' ? -tx.amount_minor : tx.amount_minor;
    lines.push([
      tx.id, tx.date, tx.time || '', tx.description, tx.merchant || '', tx.kind,
      minorToDecimal(signed, tx.currency), tx.currency,
      accMap.get(tx.account_id) || '', tx.to_account_id ? (accMap.get(tx.to_account_id) || '') : '',
      tx.to_amount_minor != null && tx.to_currency ? minorToDecimal(tx.to_amount_minor, tx.to_currency) : '',
      tx.to_currency || '',
      tx.category, (tx.tags || []).join('; '), tx.notes || '',
    ].map(csvSafeCell).join(','));
  }
  return lines.join('\n');
}

const api = {
  CURRENCIES, DEFAULT_RATES_USD, ACCOUNT_KINDS, CATEGORIES, FREQUENCIES, MoneyError,
  todayIso, currentMonth, formatMoney, parseMinor, minorToDecimal,
  createEmptyState, createStarterState,
  getRatePerUsd, getExchangeRate, setExchangeRate, resetExchangeRates, getExchangeRates,
  setBaseCurrency, convertMinor,
  computeAccountBalances,
  createAccount, updateAccount, createTransaction, updateTransaction,
  deleteTransaction, bulkUpdateTransactions, listTransactions,
  setBudget, deleteBudget, advanceDate, createRecurring, recordRecurring,
  deleteRecurring, settleSplit, undoSettlement, getOverview, findInsights,
  mergeTransfer, previewCsvImport, commitCsvImport, exportCsv,
};
globalThis.MoneyRuntime = api;
export default api;
