import { store, nextId, nowIso, todayIso } from '../store.js';
import { roundCents } from '../money.js';
import * as accounting from './accounting.js';
import * as loanModel from './loans.js';

export function requestRollover(opts: {
  original_loan_id: number;
  interest_rate: number;
  term_months: number;
  repayment_frequency: 'weekly' | 'biweekly' | 'monthly';
  reason?: string | null;
  requested_by?: number | null;
  rollover_fee?: number;
}) {
  const original = store.loans.find((l) => l.id === opts.original_loan_id);
  if (!original) throw new Error('Original loan not found.');
  if (original.status !== 'Active') throw new Error('Only an Active loan can be rolled over.');

  const alreadyPending = store.rollovers.find(
    (r) => r.original_loan_id === opts.original_loan_id && r.status === 'Pending'
  );
  if (alreadyPending) throw new Error('This loan already has a rollover request awaiting approval.');

  const bal = loanModel.outstandingBalance(opts.original_loan_id);
  const outstandingPrincipal = bal.principal;
  const outstandingTotal = bal.total;
  const rolloverRate = Number(opts.interest_rate || 0);
  const term = Math.max(1, Math.trunc(opts.term_months || 1));

  const newAddedInterest = roundCents(outstandingTotal * (rolloverRate / 100.0));
  const oldArrears = outstandingTotal - outstandingPrincipal;
  const totalNewLoanInterest = oldArrears + newAddedInterest;
  const effectiveRate =
    outstandingPrincipal > 0 ? (totalNewLoanInterest / outstandingPrincipal) * 100.0 : rolloverRate;

  const newLoanId = loanModel.createLoan(
    {
      client_id: original.client_id,
      parent_loan_id: opts.original_loan_id,
      principal: outstandingPrincipal,
      interest_rate: effectiveRate,
      interest_method: 'flat',
      rate_period: 'loan_term',
      term_months: term,
      repayment_frequency: opts.repayment_frequency || original.repayment_frequency,
      purpose: opts.reason || `Rollover of ${original.loan_no}`,
    },
    opts.requested_by ?? null
  );

  const feeCents = roundCents(opts.rollover_fee || 0);
  const rolloverId = nextId('rollovers');
  store.rollovers.push({
    id: rolloverId,
    original_loan_id: opts.original_loan_id,
    new_loan_id: newLoanId,
    rollover_date: todayIso(),
    outstanding_balance: outstandingTotal,
    reason: opts.reason ?? null,
    status: 'Pending',
    rollover_fee: feeCents,
    approved_by: null,
    created_at: nowIso(),
  });

  return {
    rollover_id: rolloverId,
    new_loan_id: newLoanId,
    rolled_balance: outstandingTotal,
    rolled_principal: outstandingPrincipal,
    rolled_interest: totalNewLoanInterest,
    rollover_fee_amount: feeCents,
  };
}

export function approveRollover(
  rolloverId: number,
  approvedBy: number | null = null,
  approvalDate?: string
) {
  const rollover = store.rollovers.find((r) => r.id === rolloverId);
  if (!rollover) throw new Error('Rollover request not found.');
  if (rollover.status !== 'Pending') {
    throw new Error(`This rollover request has already been ${rollover.status.toLowerCase()}.`);
  }

  const original = store.loans.find((l) => l.id === rollover.original_loan_id);
  if (!original) throw new Error('Original loan not found.');
  if (original.status !== 'Active') {
    throw new Error(
      `Original loan ${original.loan_no} is no longer Active (status=${original.status}).`
    );
  }

  const newLoan = store.loans.find((l) => l.id === rollover.new_loan_id);
  if (!newLoan) throw new Error('New loan not found.');

  const appDate = approvalDate || todayIso();
  newLoan.approval_status = 'Approved';
  newLoan.approved_by = approvedBy;
  newLoan.approved_at = nowIso();

  loanModel.disburseLoan({
    loan_id: rollover.new_loan_id,
    amount: newLoan.principal,
    disbursement_date: appDate,
    method: 'Rollover',
    user_id: approvedBy,
    is_rollover: true,
  });

  // Close original loan schedule & mark RolledOver
  for (const rs of store.repayment_schedule) {
    if (rs.loan_id === rollover.original_loan_id) {
      rs.principal_paid = rs.principal_due;
      rs.interest_paid = rs.interest_due;
      rs.penalty_paid = rs.penalty_charged;
      rs.status = 'Paid';
    }
  }
  original.status = 'RolledOver';

  rollover.status = 'Completed';
  rollover.rollover_date = appDate;
  rollover.approved_by = approvedBy;

  let feeId: number | null = null;
  if (rollover.rollover_fee > 0) {
    feeId = loanModel.chargeFee({
      loan_id: rollover.new_loan_id,
      fee_type: 'Rollover',
      amount: rollover.rollover_fee,
      date_charged: appDate,
      description: `Rollover fee - Loan #${original.loan_no} rolled into new loan`,
      mark_paid: true,
      user_id: approvedBy,
    });
  }

  return {
    rollover_id: rolloverId,
    new_loan_id: rollover.new_loan_id,
    rollover_fee_id: feeId,
    rollover_fee_amount: rollover.rollover_fee,
    rolled_balance: rollover.outstanding_balance,
    rollover_date: appDate,
  };
}

export function rejectRollover(rolloverId: number, rejectedBy: number | null = null) {
  const rollover = store.rollovers.find((r) => r.id === rolloverId);
  if (!rollover) throw new Error('Rollover request not found.');
  if (rollover.status !== 'Pending') {
    throw new Error(`This rollover request has already been ${rollover.status.toLowerCase()}.`);
  }
  const newLoan = store.loans.find((l) => l.id === rollover.new_loan_id);
  if (newLoan) {
    newLoan.approval_status = 'Declined';
    newLoan.status = 'Rejected';
    newLoan.approved_by = rejectedBy;
    newLoan.approved_at = nowIso();
  }
  rollover.status = 'Rejected';
  rollover.approved_by = rejectedBy;
}

export function listPendingRollovers() {
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  return store.rollovers
    .filter((r) => r.status === 'Pending')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((r) => {
      const lo = loanMap.get(r.original_loan_id);
      const ln = loanMap.get(r.new_loan_id);
      const c = lo ? clientMap.get(lo.client_id) : undefined;
      return {
        ...r,
        original_loan_no: lo?.loan_no || '',
        new_loan_no: ln?.loan_no || '',
        first_name: c?.first_name || '',
        last_name: c?.last_name || '',
        client_no: c?.client_no || '',
        location: c?.location || '',
      };
    });
}

export function listRollovers() {
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  return store.rollovers
    .filter((r) => r.status === 'Completed')
    .sort((a, b) => b.rollover_date.localeCompare(a.rollover_date))
    .map((r) => {
      const lo = loanMap.get(r.original_loan_id);
      const ln = loanMap.get(r.new_loan_id);
      const c = lo ? clientMap.get(lo.client_id) : undefined;
      return {
        ...r,
        original_loan_no: lo?.loan_no || '',
        new_loan_no: ln?.loan_no || '',
        first_name: c?.first_name || '',
        last_name: c?.last_name || '',
        client_no: c?.client_no || '',
      };
    });
}

export function getRolloverChain(loanId: number): number[] {
  const row = store.loans.find((l) => l.id === loanId);
  if (!row) throw new Error('Loan not found.');

  let rootId = row.id;
  const seen = new Set([rootId]);
  while (true) {
    const parentRow = store.loans.find((l) => l.id === rootId);
    const parentId = parentRow?.parent_loan_id;
    if (!parentId || seen.has(parentId)) break;
    rootId = parentId;
    seen.add(rootId);
  }

  const chain = [rootId];
  let currentId = rootId;
  const seenForward = new Set([rootId]);
  while (true) {
    const ro = store.rollovers
      .filter((r) => r.original_loan_id === currentId && r.status === 'Completed')
      .sort((a, b) => (a.rollover_date !== b.rollover_date ? a.rollover_date.localeCompare(b.rollover_date) : a.id - b.id))[0];
    if (!ro || seenForward.has(ro.new_loan_id)) break;
    chain.push(ro.new_loan_id);
    seenForward.add(ro.new_loan_id);
    currentId = ro.new_loan_id;
  }
  return chain;
}

export function reverseRollover(rolloverId: number, userId: number | null = null) {
  const rollover = store.rollovers.find((r) => r.id === rolloverId);
  if (!rollover) throw new Error('Rollover record not found.');
  if (rollover.status !== 'Completed') {
    throw new Error(`This rollover is ${rollover.status}, not Completed - nothing to reverse.`);
  }

  const originalLoanId = rollover.original_loan_id;
  const newLoanId = rollover.new_loan_id;
  const rolloverDate = rollover.rollover_date;

  const extraRepayments = store.repayments.filter(
    (r) => r.loan_id === newLoanId && r.payment_date !== rolloverDate
  );
  if (extraRepayments.length > 0) {
    throw new Error(
      'Cannot reverse: the new loan has repayments after the rollover. Delete them first.'
    );
  }

  // 1. Delete rollover record
  store.rollovers = store.rollovers.filter((r) => r.id !== rolloverId);

  // 2. Reverse fees and preserve the original journal entries.
  const newFees = store.fees.filter((f) => f.loan_id === newLoanId);
  for (const fee of newFees) {
    accounting.reverseJournalEntriesBySource('fee', fee.id, userId);
  }
  store.fees = store.fees.filter((f) => f.loan_id !== newLoanId);

  // 3. Reverse the disbursement and preserve its original journal entry.
  const disbs = store.disbursements.filter((d) => d.loan_id === newLoanId);
  for (const d of disbs) {
    accounting.reverseJournalEntriesBySource('disbursement', d.id, userId);
  }
  store.disbursements = store.disbursements.filter((d) => d.loan_id !== newLoanId);

  // 4. Delete schedule & new loan
  store.repayment_schedule = store.repayment_schedule.filter((rs) => rs.loan_id !== newLoanId);
  store.loans = store.loans.filter((l) => l.id !== newLoanId);

  // 5. Restore original loan to Active and recompute its repayments
  const original = store.loans.find((l) => l.id === originalLoanId);
  if (!original) throw new Error('Original loan not found.');
  original.status = 'Active';
  loanModel.generateAmortisationSchedule(originalLoanId);
  loanModel.recomputeLoanRepayments(originalLoanId, userId);

  return { success: true, message: 'Rollover reversed successfully.' };
}
