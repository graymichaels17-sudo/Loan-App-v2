import test from 'node:test';
import assert from 'node:assert/strict';
import { store } from '../server/store.js';
import { postJournal, trialBalance } from '../server/models/accounting.js';
import { balanceSheet, closeYearToRetainedEarnings, incomeStatement } from '../server/models/financials.js';

test('year-end close clears income and expense balances into retained earnings and locks the year', () => {
  const original = {
    accounts: store.accounts,
    entries: store.journal_entries,
    lines: store.journal_lines,
    counters: store.counters,
  };
  const year = new Date().getFullYear() - 1;
  store.accounts = [
    { id: 1, code: '1000', name: 'Cash', type: 'Asset', balance_sheet_classification: 'Current', parent_id: null, is_control: 1 },
    { id: 2, code: '3100', name: 'Retained Earnings', type: 'Equity', balance_sheet_classification: null, parent_id: null, is_control: 0 },
    { id: 3, code: '3200', name: 'Profit and Loss Account', type: 'Equity', balance_sheet_classification: null, parent_id: null, is_control: 0 },
    { id: 4, code: '4000', name: 'Interest Income', type: 'Income', balance_sheet_classification: null, parent_id: null, is_control: 0 },
    { id: 5, code: '5000', name: 'Operating Expense', type: 'Expense', balance_sheet_classification: null, parent_id: null, is_control: 0 },
  ];
  store.journal_entries = [];
  store.journal_lines = [];
  store.counters = {};

  try {
    postJournal({ entry_date: `${year}-06-01`, description: 'Income', lines: [
      { account: '1000', debit: 100_000 }, { account: '4000', credit: 100_000 },
    ] });
    postJournal({ entry_date: `${year}-07-01`, description: 'Expense', lines: [
      { account: '5000', debit: 30_000 }, { account: '1000', credit: 30_000 },
    ] });
    postJournal({ entry_date: `${year}-08-01`, description: 'Legacy interim close', source_type: 'period_close', lines: [
      { account: '4000', debit: 50_000 }, { account: '3200', credit: 50_000 },
    ] });

    assert.equal(balanceSheet(`${year}-08-01`).profit_loss_current, 70_000);

    const result = closeYearToRetainedEarnings(year);
    assert.equal(result.net_income, 70_000);
    assert.equal(store.journal_entries.at(-1)?.source_type, 'year_end_close');
    assert.equal(store.journal_entries.at(-1)?.source_id, year);
    assert.equal(incomeStatement(`${year}-01-01`, `${year}-12-31`).net_income, 70_000);

    const balance = trialBalance(`${year}-12-31`);
    assert.equal(balance.find((row) => row.code === '4000')?.credit || 0, 0);
    assert.equal(balance.find((row) => row.code === '5000')?.debit || 0, 0);
    assert.equal(balance.find((row) => row.code === '3200')?.credit || 0, 0);
    assert.equal(balance.find((row) => row.code === '3100')?.credit, 70_000);
    assert.equal(balanceSheet(`${year}-12-31`).profit_loss_current, 0);
    assert.equal(balanceSheet(`${year + 1}-01-01`).profit_loss_current, 0);
    assert.throws(() => closeYearToRetainedEarnings(year), /already been closed/i);
    assert.throws(() => postJournal({ entry_date: `${year}-12-31`, description: 'Backdated entry', lines: [
      { account: '1000', debit: 100 }, { account: '4000', credit: 100 },
    ] }), /financial year .* is closed/i);
  } finally {
    store.accounts = original.accounts;
    store.journal_entries = original.entries;
    store.journal_lines = original.lines;
    store.counters = original.counters;
  }
});
