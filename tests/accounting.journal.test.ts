import test from 'node:test';
import assert from 'node:assert/strict';
import { store } from '../server/store.js';
import { createTaxCode } from '../server/models/taxCodes.js';
import {
  accountLedger,
  buildQuickJournalLines,
  createAccountingPeriod,
  postJournal,
  postApprovedManualJournal,
  preflightJournal,
  previewFxRevaluation,
  reverseJournalEntry,
  setAccountingPeriodStatus,
  updateAccount,
} from '../server/models/accounting.js';

function withIsolatedLedger(run: () => void) {
  const original = {
    accounts: store.accounts,
    locations: store.locations,
    cost_centers: store.cost_centers,
    dimensions: store.dimensions,
    journal_entries: store.journal_entries,
    journal_lines: store.journal_lines,
    approval_requests: store.approval_requests,
    accounting_periods: store.accounting_periods,
    exchange_rates: store.exchange_rates,
    tax_codes: store.tax_codes,
    company_details: store.company_details,
    counters: store.counters,
  };
  store.accounts = [
    { id: 1, code: '1000', name: 'Cash Control', type: 'Asset', parent_id: null, is_control: 1 },
    { id: 2, code: '5000', name: 'Office Expense', type: 'Expense', parent_id: null, is_control: 0 },
    { id: 3, code: '4000', name: 'Service Income', type: 'Income', parent_id: null, is_control: 0 },
    { id: 4, code: '3000', name: 'FCTR Reserve', type: 'Equity', parent_id: null, is_control: 0 },
    { id: 5, code: '1500', name: 'Input Tax Recoverable', type: 'Asset', parent_id: null, is_control: 0 },
    { id: 6, code: '2100', name: 'Output Tax Payable', type: 'Liability', parent_id: null, is_control: 0 },
  ];
  store.locations = [{ id: 1, name: 'Harare', active: 1 }];
  store.cost_centers = [{ id: 1, name: 'Operations', active: 1 }];
  store.dimensions = [
    { id: 1, code: 'department', name: 'Department', active: 1 },
    { id: 2, code: 'project', name: 'Project', active: 1 },
    { id: 3, code: 'product', name: 'Product', active: 1 },
  ];
  store.journal_entries = [];
  store.journal_lines = [];
  store.approval_requests = [];
  store.accounting_periods = [];
  store.exchange_rates = [];
  store.tax_codes = [];
  store.company_details = { ...store.company_details, base_currency_code: 'USD' };
  store.counters = {};
  try {
    run();
  } finally {
    store.accounts = original.accounts;
    store.locations = original.locations;
    store.cost_centers = original.cost_centers;
    store.dimensions = original.dimensions;
    store.journal_entries = original.journal_entries;
    store.journal_lines = original.journal_lines;
    store.approval_requests = original.approval_requests;
    store.accounting_periods = original.accounting_periods;
    store.exchange_rates = original.exchange_rates;
    store.tax_codes = original.tax_codes;
    store.company_details = original.company_details;
    store.counters = original.counters;
  }
}

test('journal preflight validates balance, control accounts, and active dimensions', () => {
  withIsolatedLedger(() => {
    assert.throws(() => updateAccount(1, { is_control: false }), /protected control account/i);
    const valid = preflightJournal({
      entry_date: '2025-03-01',
      description: 'Office expense',
      reference: 'TEST-001',
      lines: [
        { account: '5000', debit: 12500, location: 'Harare', cost_center_id: 1 },
        { account: '4000', credit: 12500, location: 'Harare', cost_center_id: 1 },
      ],
    });
    assert.equal(valid.valid, true);
    assert.equal(valid.lines[0].cost_center_id, 1);
    assert.equal(valid.debit_total, 12500);
    assert.throws(
      () => buildQuickJournalLines({ account: '5000', amount: 12500, direction: 'increase', offset_account: '5000' }),
      /must be different/i,
    );

    const controlAccount = preflightJournal({
      entry_date: '2025-03-01',
      description: 'Manual cash posting',
      lines: [
        { account: '1000', debit: 12500 },
        { account: '4000', credit: 12500 },
      ],
    });
    assert.equal(controlAccount.valid, false);
    assert.match(controlAccount.errors.join(' '), /control account 1000/i);

    store.cost_centers[0].active = 0;
    const inactiveDimension = preflightJournal({
      entry_date: '2025-03-01',
      description: 'Inactive cost center',
      lines: [
        { account: '5000', debit: 12500, cost_center_id: 1 },
        { account: '4000', credit: 12500 },
      ],
    });
    assert.equal(inactiveDimension.valid, false);
    assert.match(inactiveDimension.errors.join(' '), /active cost center/i);
  });
});

test('tax-inclusive journal lines split tax to the configured GL account', () => {
  withIsolatedLedger(() => {
    const taxCode = createTaxCode({
      code: 'VAT15',
      name: 'Input VAT',
      rate_percent: 15,
      direction: 'input',
      tax_account_code: '1500',
    });
    assert.throws(() => createTaxCode({
      code: 'BADVAT',
      name: 'Incorrect Output Tax',
      rate_percent: 15,
      direction: 'output',
      tax_account_code: '1500',
    }), /Output tax must post to a Liability account/);
    const journal = {
      entry_date: '2025-03-15',
      description: 'Tax-inclusive purchase',
      reference: 'TAX-001',
      currency_code: 'ZAR',
      exchange_rate: 2.5,
      lines: [
        { account: '5000', debit: 11500, tax_code_id: taxCode.id },
        { account: '2100', credit: 11500 },
      ],
    };
    const preview = preflightJournal(journal);
    assert.equal(preview.valid, true);
    assert.equal(preview.tax_total, 1500);
    assert.equal(preview.base_debit_total, 28750);
    assert.equal(preview.base_credit_total, 28750);
    assert.deepEqual(preview.lines.map((line) => [line.account, line.debit, line.credit]), [
      ['5000', 10000, 0],
      ['1500', 1500, 0],
      ['2100', 0, 11500],
    ]);

    const entryId = postApprovedManualJournal({
      ...journal,
      created_by: 7,
      approved_by: 8,
      approval_request_id: 1,
    });
    const posted = store.journal_lines.filter((line) => line.journal_entry_id === entryId);
    assert.equal(posted.reduce((sum, line) => sum + line.debit, 0), 28750);
    assert.equal(posted.reduce((sum, line) => sum + line.credit, 0), 28750);
    assert.equal(posted.find((line) => line.account_id === 5)?.debit, 3750);
    assert.equal(posted.find((line) => line.account_id === 5)?.tax_code_id, taxCode.id);
  });
});

test('foreign-currency preflight applies the date rate and blocks closed periods', () => {
  withIsolatedLedger(() => {
    const period = createAccountingPeriod({
      name: 'March 2025',
      start_date: '2025-03-01',
      end_date: '2025-03-31',
    });
    const foreign = preflightJournal({
      entry_date: '2025-03-15',
      description: 'Foreign currency purchase',
      reference: 'FX-001',
      currency_code: 'ZAR',
      exchange_rate: 2.5,
      lines: [
        { account: '5000', debit: 10000 },
        { account: '4000', credit: 10000 },
      ],
    });
    assert.equal(foreign.valid, true);
    assert.equal(foreign.base_debit_total, 25000);
    assert.equal(foreign.base_credit_total, 25000);

    setAccountingPeriodStatus(period.id, 'Closed', 1);
    const closed = preflightJournal({
      entry_date: '2025-03-15',
      description: 'Closed period attempt',
      currency_code: 'ZAR',
      exchange_rate: 2.5,
      lines: [
        { account: '5000', debit: 10000 },
        { account: '4000', credit: 10000 },
      ],
    });
    assert.equal(closed.valid, false);
    assert.match(closed.errors.join(' '), /period.*closed/i);
  });
});

test('FX revaluation previews P&L adjustments from stored closing rates', () => {
  withIsolatedLedger(() => {
    store.accounts[1].fx_revaluation_treatment = 'pnl';
    const journalId = postJournal({
      entry_date: '2025-03-01',
      description: 'Foreign currency posting',
      transaction_currency: 'ZAR',
      exchange_rate: 2,
      lines: [
        { account: '5000', debit: 20000, transaction_debit: 10000 },
        { account: '4000', credit: 20000, transaction_credit: 10000 },
      ],
    });
    assert.ok(journalId > 0);
    store.exchange_rates.push({
      id: 1,
      rate_date: '2025-03-31',
      base_currency: 'USD',
      transaction_currency: 'ZAR',
      rate: 2.5,
      source: 'RBZ manual',
      source_url: 'https://www.rbz.co.zw/index.php/research/markets/exchange-rates',
      recorded_by: 1,
      recorded_at: '2025-03-31T12:00:00',
    });

    const preview = previewFxRevaluation({
      as_of_date: '2025-03-31',
      pnl_offset_account: '4000',
      fctr_offset_account: '3000',
    });
    assert.deepEqual(preview.errors, []);
    assert.equal(preview.entries.length, 1);
    assert.equal(preview.entries[0].currency, 'ZAR');
    assert.equal(preview.entries[0].debit_total, 5000);
    assert.equal(preview.entries[0].credit_total, 5000);
    assert.deepEqual(preview.entries[0].lines, [
      { account: '5000', debit: 5000, credit: 0 },
      { account: '4000', debit: 0, credit: 5000 },
    ]);

    store.accounts[1].fx_revaluation_treatment = 'fctr';
    const fctrPreview = previewFxRevaluation({
      as_of_date: '2025-03-31',
      pnl_offset_account: '4000',
      fctr_offset_account: '3000',
    });
    assert.deepEqual(fctrPreview.entries[0].lines, [
      { account: '5000', debit: 5000, credit: 0 },
      { account: '3000', debit: 0, credit: 5000 },
    ]);
  });
});

test('manual journals require a separate approver and reversals append once without changing the original', () => {
  withIsolatedLedger(() => {
    const journal = {
      entry_date: '2025-03-01',
      description: 'Approved journal',
      source_type: 'manual_journal',
      lines: [
        { account: '5000', debit: 12500, location: 'Harare', cost_center_id: 1 },
        { account: '4000', credit: 12500, location: 'Harare', cost_center_id: 1 },
      ],
    };
    assert.throws(() => postJournal(journal), /must be approved/i);
    assert.throws(
      () => postJournal({ ...journal, created_by: 7, approved_by: 7, approval_request_id: 1 }),
      /cannot approve their own/i,
    );

    const entryId = postJournal({
      ...journal,
      created_by: 7,
      approved_by: 8,
      approval_request_id: 1,
    });
    assert.throws(
      () => reverseJournalEntry(entryId, { entry_date: 'not-a-date', reason: 'Correcting entry' }),
      /valid reversal date/i,
    );
    const originalDebit = store.journal_lines.find((line) => line.journal_entry_id === entryId && line.debit > 0);
    const ledgerRow = accountLedger('5000').rows[0];
    assert.equal(ledgerRow.location, 'Harare');
    assert.equal(ledgerRow.cost_center, 'Operations');
    const reversalId = reverseJournalEntry(entryId, {
      entry_date: '2025-03-02',
      reason: 'Correcting entry',
      created_by: 9,
      approved_by: 10,
      approval_request_id: 2,
    });
    const reversedExpenseLine = store.journal_lines.find((line) =>
      line.journal_entry_id === reversalId && line.account_id === 2
    );

    assert.equal(store.journal_entries.length, 2);
    assert.equal(store.journal_entries.find((entry) => entry.id === reversalId)?.reversal_of_id, entryId);
    assert.equal(originalDebit?.debit, 12500);
    assert.equal(reversedExpenseLine?.debit, 0);
    assert.equal(reversedExpenseLine?.credit, 12500);
    assert.throws(
      () => reverseJournalEntry(entryId, { reason: 'Duplicate reversal' }),
      /already been reversed/i,
    );
  });
});
