import test from 'node:test';
import assert from 'node:assert/strict';
import { store, nextGLCode } from '../server/store.js';
import { postJournal, UnbalancedEntryError, DuplicateJournalSourceError } from '../server/models/accounting.js';
import { outstandingBalance } from '../server/models/loans.js';
import { createLoanProduct, updateLoanProduct } from '../server/models/settings.js';

test('GL codes remain four digits and use the account type range', () => {
  const original = store.accounts;
  store.accounts = [
    { id: 1, code: '1000', name: 'Cash', type: 'Asset', balance_sheet_classification: 'Current', parent_id: null, is_control: 1 },
    { id: 2, code: '5000', name: 'Expense', type: 'Expense', balance_sheet_classification: null, parent_id: null, is_control: 0 },
  ];
  try {
    assert.equal(nextGLCode('Asset'), '1001');
    assert.equal(nextGLCode('Liability'), '2000');
    assert.equal(nextGLCode('Expense'), '5001');
  } finally {
    store.accounts = original;
  }
});

test('journal posting rejects an unbalanced entry without changing the ledger', () => {
  const originalAccounts = store.accounts;
  const originalEntries = store.journal_entries;
  const originalLines = store.journal_lines;
  const originalCounters = store.counters;
  store.accounts = [
    { id: 1, code: '1000', name: 'Cash', type: 'Asset', balance_sheet_classification: 'Current', parent_id: null, is_control: 1 },
  ];
  store.journal_entries = [];
  store.journal_lines = [];
  store.counters = {};
  try {
    assert.throws(() => postJournal({
      entry_date: '2026-01-01', description: 'Unbalanced test', lines: [{ account: '1000', debit: 10 }],
    }), UnbalancedEntryError);
    assert.equal(store.journal_entries.length, 0);
    assert.equal(store.journal_lines.length, 0);
  } finally {
    store.accounts = originalAccounts;
    store.journal_entries = originalEntries;
    store.journal_lines = originalLines;
    store.counters = originalCounters;
  }
});

test('journal posting stores balanced debit and credit lines', () => {
  const originalAccounts = store.accounts;
  const originalEntries = store.journal_entries;
  const originalLines = store.journal_lines;
  const originalCounters = store.counters;
  store.accounts = [
    { id: 1, code: '1000', name: 'Cash', type: 'Asset', balance_sheet_classification: 'Current', parent_id: null, is_control: 1 },
    { id: 2, code: '4000', name: 'Income', type: 'Income', balance_sheet_classification: null, parent_id: null, is_control: 1 },
  ];
  store.journal_entries = [];
  store.journal_lines = [];
  store.counters = {};
  try {
    const id = postJournal({ entry_date: '2026-01-01', description: 'Balanced test', lines: [
      { account: '1000', debit: 25 }, { account: '4000', credit: 25 },
    ] });
    assert.equal(store.journal_entries[0].id, id);
    assert.equal(store.journal_lines.reduce((total, line) => total + line.debit, 0), 25);
    assert.equal(store.journal_lines.reduce((total, line) => total + line.credit, 0), 25);
  } finally {
    store.accounts = originalAccounts;
    store.journal_entries = originalEntries;
    store.journal_lines = originalLines;
    store.counters = originalCounters;
  }
});

test('journal posting blocks a duplicate source event', () => {
  const originalAccounts = store.accounts;
  const originalEntries = store.journal_entries;
  const originalLines = store.journal_lines;
  const originalCounters = store.counters;
  store.accounts = [
    { id: 1, code: '1000', name: 'Cash', type: 'Asset', balance_sheet_classification: 'Current', parent_id: null, is_control: 1 },
    { id: 2, code: '4000', name: 'Income', type: 'Income', balance_sheet_classification: null, parent_id: null, is_control: 1 },
  ];
  store.journal_entries = [];
  store.journal_lines = [];
  store.counters = {};
  const event = { entry_date: '2026-01-01', description: 'Source event', source_type: 'test_event', source_id: 5, lines: [
    { account: '1000', debit: 10 }, { account: '4000', credit: 10 },
  ] };
  try {
    postJournal(event);
    assert.throws(() => postJournal(event), DuplicateJournalSourceError);
    assert.equal(store.journal_entries.length, 1);
  } finally {
    store.accounts = originalAccounts;
    store.journal_entries = originalEntries;
    store.journal_lines = originalLines;
    store.counters = originalCounters;
  }
});

test('outstanding balance includes only the selected loan schedules', () => {
  const original = store.repayment_schedule;
  store.repayment_schedule = [
    { id: 1, loan_id: 10, installment_no: 1, due_date: '2026-01-01', principal_due: 100, interest_due: 20, total_due: 120, principal_paid: 40, interest_paid: 5, penalty_charged: 4, penalty_paid: 1 },
    { id: 2, loan_id: 11, installment_no: 1, due_date: '2026-01-01', principal_due: 999, interest_due: 0, total_due: 999, principal_paid: 0, interest_paid: 0, penalty_charged: 0, penalty_paid: 0 },
  ];
  try {
    assert.deepEqual(outstandingBalance(10), { principal: 60, interest: 15, penalty: 3, total: 78 });
  } finally {
    store.repayment_schedule = original;
  }
});

test('loan products are validated and persisted in application state', () => {
  const originalProducts = store.loan_products;
  const originalCounters = store.counters;
  store.loan_products = [];
  store.counters = {};
  try {
    const id = createLoanProduct({
      name: 'Weekly Business Loan',
      interest_method: 'flat',
      interest_rate: 12,
      rate_period: 'month',
      admin_fee_pct: 2,
      application_fee_pct: 1,
      penalty_pct: 5,
      grace_period_days: 3,
      repayment_frequency: 'weekly',
      term_unit_label: 'weeks',
      active: 1,
    });

    assert.equal(store.loan_products.length, 1);
    assert.equal(store.loan_products[0].name, 'Weekly Business Loan');
    assert.equal(store.loan_products[0].active, 1);

    updateLoanProduct(id, { active: false, interest_rate: 15 });
    assert.equal(store.loan_products[0].active, 0);
    assert.equal(store.loan_products[0].interest_rate, 15);

    assert.throws(() => createLoanProduct({ name: 'Invalid Rate', interest_rate: 101 }), /between 0% and 100%/);
  } finally {
    store.loan_products = originalProducts;
    store.counters = originalCounters;
  }
});
