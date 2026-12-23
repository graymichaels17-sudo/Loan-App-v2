import test from 'node:test';
import assert from 'node:assert/strict';
import { store } from '../server/store.js';
import { collateralSummary } from '../server/models/collateral.js';

test('collateral summary counts linked loan exposure once per loan', () => {
  const original = {
    collaterals: store.collaterals,
    loans: store.loans,
    repayment_schedule: store.repayment_schedule,
  };
  store.collaterals = [
    { id: 1, collateral_no: 'COL-1', client_id: 1, loan_id: 1, collateral_type: 'Vehicle', description: 'Vehicle A', appraised_value: 700, valuation_date: '2026-01-01', custodian: null, serial_or_title_no: null, status: 'Held', notes: null, created_by: null, created_at: '2026-01-01T00:00:00' },
    { id: 2, collateral_no: 'COL-2', client_id: 1, loan_id: 1, collateral_type: 'Equipment', description: 'Equipment B', appraised_value: 500, valuation_date: '2026-01-01', custodian: null, serial_or_title_no: null, status: 'Held', notes: null, created_by: null, created_at: '2026-01-01T00:00:00' },
  ];
  store.loans = [{
    id: 1, loan_no: 'LN-1', client_id: 1, product_id: null, officer_id: null, principal: 1_000,
    interest_rate: 0, interest_method: 'flat', rate_period: 'month', term_months: 1,
    repayment_frequency: 'monthly', phase2_term_months: null, phase2_frequency: null,
    application_date: '2026-01-01', disbursement_date: null, first_due_date: null, maturity_date: null,
    admin_fee: 0, capitalized_interest: null, status: 'Active', approval_status: 'Approved',
    approved_by: null, approved_at: null, parent_loan_id: null, purpose: null, collateral: null,
    created_by: null, created_at: '2026-01-01T00:00:00',
  }];
  store.repayment_schedule = [{
    id: 1, loan_id: 1, installment_no: 1, due_date: '2026-02-01', principal_due: 1_000,
    interest_due: 0, total_due: 1_000, principal_paid: 100, interest_paid: 0,
    penalty_charged: 0, penalty_paid: 0, status: 'PartiallyPaid',
  }];

  try {
    const summary = collateralSummary();
    assert.equal(summary.total_held_value, 1_200);
    assert.equal(summary.total_pledged_exposure, 900);
  } finally {
    store.collaterals = original.collaterals;
    store.loans = original.loans;
    store.repayment_schedule = original.repayment_schedule;
  }
});
