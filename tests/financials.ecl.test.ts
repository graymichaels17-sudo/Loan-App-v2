import test from 'node:test';
import assert from 'node:assert/strict';
import { store } from '../server/store.js';
import { ifrs9ECL, saveECLPolicy } from '../server/models/ecl.js';

test('IFRS 9 ECL worksheet applies editable stage backstops and probability-weighted PD', () => {
  const original = {
    loans: store.loans,
    repayment_schedule: store.repayment_schedule,
    clients: store.clients,
    accounting_settings: store.accounting_settings,
  };
  store.loans = [1, 2, 3].map((id) => ({
    id, loan_no: `LN-${id}`, client_id: id, product_id: null, officer_id: null,
    principal: 10_000, interest_rate: 10, interest_method: 'flat', rate_period: 'month',
    term_months: 2, repayment_frequency: 'monthly', phase2_term_months: null,
    phase2_frequency: null, application_date: '2026-01-01', disbursement_date: '2026-01-01',
    first_due_date: '2026-02-01', maturity_date: '2026-03-01', admin_fee: 0,
    capitalized_interest: null, status: 'Active', approval_status: 'Approved', approved_by: null,
    approved_at: null, parent_loan_id: null, purpose: null, collateral: null, created_by: null,
    created_at: '2026-01-01T00:00:00',
  } as any));
  store.clients = [1, 2, 3].map((id) => ({ id, first_name: 'Test', last_name: `Client ${id}`, location: 'Test' } as any));
  store.repayment_schedule = [
    { id: 1, loan_id: 1, installment_no: 1, due_date: '2027-01-15', principal_due: 10_000, principal_paid: 0, interest_due: 0, interest_paid: 0, penalty_charged: 0, penalty_paid: 0, status: 'Pending' },
    { id: 2, loan_id: 2, installment_no: 1, due_date: '2026-11-20', principal_due: 10_000, principal_paid: 0, interest_due: 0, interest_paid: 0, penalty_charged: 0, penalty_paid: 0, status: 'Overdue' },
    { id: 3, loan_id: 3, installment_no: 1, due_date: '2026-09-20', principal_due: 10_000, principal_paid: 0, interest_due: 0, interest_paid: 0, penalty_charged: 0, penalty_paid: 0, status: 'Overdue' },
  ] as any;
  store.accounting_settings = {};

  try {
    saveECLPolicy({
      stage_2_days_past_due: 30,
      stage_3_days_past_due: 90,
      stage_1_pd_12m: 5,
      stage_2_pd_lifetime: 20,
      lgd: 50,
      scenarios: [
        { name: 'Base', weight_pct: 50, pd_multiplier: 1 },
        { name: 'Downside', weight_pct: 50, pd_multiplier: 2 },
      ],
    });

    const result = ifrs9ECL('2026-12-31');
    assert.deepEqual(result.rows.map((row) => row.stage), [3, 2, 1]);
    assert.equal(result.rows[0].ecl, 5_000);
    assert.equal(result.rows[1].ecl, 1_500);
    assert.equal(result.rows[2].ecl, 375);
    assert.equal(result.total_ecl, 6_875);
    assert.throws(() => saveECLPolicy({ scenarios: [{ name: 'Base', weight_pct: 80, pd_multiplier: 1 }] }), /weights must total 100%/i);
  } finally {
    store.loans = original.loans;
    store.repayment_schedule = original.repayment_schedule;
    store.clients = original.clients;
    store.accounting_settings = original.accounting_settings;
  }
});
