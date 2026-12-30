import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseMinor, minorToDecimal, createEmptyState, computeAccountBalances,
  createAccount, updateAccount, createTransaction, deleteTransaction,
  listTransactions, setBudget, advanceDate, createRecurring, recordRecurring,
  settleSplit, undoSettlement, getOverview, findInsights, mergeTransfer,
  previewCsvImport, commitCsvImport, exportCsv,
} from './ledger.js';

describe('Money — minor units & accounting', () => {
  it('parses and formats minor units without floating-point drift', () => {
    assert.equal(parseMinor('19.99', 'USD'), 1999);
    assert.equal(parseMinor('500', 'JPY'), 500);
    assert.equal(parseMinor('1.250', 'KWD'), 1250);
    assert.equal(minorToDecimal(-1999, 'USD'), '-19.99');
    assert.throws(() => parseMinor('1.5', 'JPY'));
  });

  it('tracks balances across income, expenses, and same-currency transfers', () => {
    const s = createEmptyState();
    const bank = createAccount(s, { name: 'Bank', currency: 'USD', kind: 'bank', opening_balance_minor: 100000 });
    const sav = createAccount(s, { name: 'Savings', currency: 'USD', kind: 'savings', opening_balance_minor: 0 });
    const inr = createAccount(s, { name: 'INR Bank', currency: 'INR', kind: 'bank' });

    createTransaction(s, { account_id: bank.id, kind: 'income', amount_minor: 50000, date: '2026-05-01', description: 'Paycheck', category: 'Salary' });
    createTransaction(s, { account_id: bank.id, kind: 'expense', amount_minor: 20000, date: '2026-05-02', description: 'Rent', category: 'Housing' });
    createTransaction(s, { account_id: bank.id, to_account_id: sav.id, kind: 'transfer', amount_minor: 30000, date: '2026-05-03', description: 'Move to savings' });

    assert.throws(() => createTransaction(s, { account_id: bank.id, to_account_id: inr.id, kind: 'transfer', amount_minor: 100, date: '2026-05-03', description: 'Bad' }));

    const bals = Object.fromEntries(computeAccountBalances(s).map((a) => [a.id, a.balance_minor]));
    assert.equal(bals[bank.id], 100000);
    assert.equal(bals[sav.id], 30000);

    const ov = getOverview(s, '2026-05', 'USD');
    assert.equal(ov.income_minor, 50000);
    assert.equal(ov.expense_minor, 20000);
    assert.equal(ov.net_minor, 30000);
    assert.equal(ov.balance_minor, 130000);
  });

  it('handles splits, repayments, undo, and guards against deleting settled expenses', () => {
    const s = createEmptyState();
    const acc = createAccount(s, { name: 'Card', currency: 'USD', kind: 'credit' });
    const tx = createTransaction(s, {
      account_id: acc.id, kind: 'expense', amount_minor: 10000, date: '2026-05-05',
      description: 'Dinner', category: 'Dining',
      splits: [{ person: 'Sam', amount_minor: 5000 }],
    });
    const sp = s.splits[0];
    settleSplit(s, sp.id, acc.id, '2026-05-06');
    assert.equal(sp.settled, true);
    assert.throws(() => deleteTransaction(s, tx.id));

    const ov = getOverview(s, '2026-05', 'USD');
    assert.equal(ov.income_minor, 0); // repayment excluded from income
    assert.equal(ov.reimbursement_minor, 5000);
    assert.equal(ov.net_minor, -5000);

    undoSettlement(s, sp.id);
    assert.equal(sp.settled, false);
    deleteTransaction(s, tx.id);
    assert.equal(s.transactions.length, 0);
  });

  it('preserves month-end anchor dates on recurring schedules and computes budgets', () => {
    assert.equal(advanceDate('2026-01-31', 'monthly', 31), '2026-02-28');
    assert.equal(advanceDate('2026-02-28', 'monthly', 31), '2026-03-31');

    const s = createEmptyState();
    const acc = createAccount(s, { name: 'Bank', currency: 'USD', kind: 'bank' });
    setBudget(s, { month: '2026-05', currency: 'USD', category: 'Bills', amount_minor: 10000 });
    const rec = createRecurring(s, { account_id: acc.id, description: 'Fiber', category: 'Bills', kind: 'expense', amount_minor: 6000, frequency: 'monthly', next_date: '2026-05-31' });
    recordRecurring(s, rec.id);
    assert.equal(rec.next_date, '2026-06-30');
    const ov = getOverview(s, '2026-05', 'USD');
    assert.equal(ov.budgets[0].spent_minor, 6000);
  });

  it('detects insights, merges transfer pairs, imports CSV with dedupe, and exports formula-safe CSV', () => {
    const s = createEmptyState();
    const a1 = createAccount(s, { name: 'Checking', currency: 'USD', kind: 'bank' });
    const a2 = createAccount(s, { name: 'Savings', currency: 'USD', kind: 'savings' });

    const exp = createTransaction(s, { account_id: a1.id, kind: 'expense', amount_minor: 25000, date: '2026-05-10', description: 'Transfer out' });
    const inc = createTransaction(s, { account_id: a2.id, kind: 'income', amount_minor: 25000, date: '2026-05-11', description: 'Transfer in' });
    const ins = findInsights(s);
    assert.equal(ins.transfer_matches.length, 1);
    mergeTransfer(s, exp.id, inc.id);
    assert.equal(s.transactions.length, 1);
    assert.equal(s.transactions[0].kind, 'transfer');

    const csv = 'Date,Description,Amount,Category\n2026-05-12,=SUM(A1),-15.50,Dining\n2026-05-13,Coffee,-4.50,Dining';
    const prev = previewCsvImport(s, { account_id: a1.id, csv_text: csv });
    assert.equal(prev.ready, 2);
    commitCsvImport(s, { account_id: a1.id, rows: prev.rows });
    const prev2 = previewCsvImport(s, { account_id: a1.id, csv_text: csv });
    assert.equal(prev2.duplicates, 2);

    const exported = exportCsv(s);
    assert.ok(exported.includes("'=SUM(A1)")); // formula injection neutralized
    assert.equal(listTransactions(s, { search: 'coffee' }).total, 1);
    assert.equal(updateAccount(s, a1.id, { archived: true }).archived, true);
  });
});
