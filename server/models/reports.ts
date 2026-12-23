import { store, todayIso } from '../store.js';
import { roundCents, round2 } from '../money.js';
import { listBadDebts } from './badDebts.js';
import * as loanModel from './loans.js';
import * as rolloverModel from './rollovers.js';
import * as budgetModel from './budgets.js';
import * as accounting from './accounting.js';

function agingBucket(daysOverdue: number): string {
  if (daysOverdue <= 30) return '1-30 days';
  if (daysOverdue <= 60) return '31-60 days';
  if (daysOverdue <= 90) return '61-90 days';
  return 'Over 90 days';
}

function diffDays(dateA: string, dateB: string): number {
  const a = new Date(`${dateA}T00:00:00Z`).getTime();
  const b = new Date(`${dateB}T00:00:00Z`).getTime();
  return Math.round((a - b) / 86400000);
}

export function pastMaturityReport(asOfDate?: string) {
  const asOf = asOfDate || todayIso();
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));

  return store.loans
    .filter((l) => l.status === 'Active' && l.maturity_date && l.maturity_date < asOf)
    .sort((a, b) => (a.maturity_date || '').localeCompare(b.maturity_date || ''))
    .map((l) => {
      const c = clientMap.get(l.client_id);
      const daysPast = diffDays(asOf, l.maturity_date!);
      const bal = loanModel.outstandingBalance(l.id).total;
      return {
        loan_id: l.id,
        loan_no: l.loan_no,
        client: c ? `${c.first_name} ${c.last_name}` : '',
        disbursement_date: l.disbursement_date || '-',
        term_months: l.term_months,
        maturity_date: l.maturity_date!,
        ageing_days: daysPast,
        location: c?.location || '-',
        principal: l.principal,
        balance: bal,
        contact: c?.phone || '-',
      };
    });
}

export function arrearsReport(asOfDate?: string) {
  const asOf = asOfDate || todayIso();
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));

  const byLoan = new Map<
    number,
    {
      loan_id: number;
      loan_no: string;
      client_no: string;
      client_name: string;
      phone: string;
      location: string;
      disbursement_date: string;
      maturity_date: string;
      max_days_overdue: number;
      amount_overdue: number;
    }
  >();

  for (const rs of store.repayment_schedule) {
    if (rs.status === 'Paid' || rs.due_date >= asOf) continue;
    const loan = loanMap.get(rs.loan_id);
    if (!loan || loan.status !== 'Active') continue;
    const outstanding =
      (rs.principal_due - rs.principal_paid) +
      (rs.interest_due - rs.interest_paid) +
      (rs.penalty_charged - rs.penalty_paid);
    if (outstanding <= 0) continue;

    const c = clientMap.get(loan.client_id);
    const daysOverdue = diffDays(asOf, rs.due_date);
    let agg = byLoan.get(loan.id);
    if (!agg) {
      agg = {
        loan_id: loan.id,
        loan_no: loan.loan_no,
        client_no: c?.client_no || '',
        client_name: c ? `${c.first_name} ${c.last_name}` : '',
        phone: c?.phone || '',
        location: c?.location || '',
        disbursement_date: loan.disbursement_date || '-',
        maturity_date: loan.maturity_date || '-',
        max_days_overdue: 0,
        amount_overdue: 0,
      };
      byLoan.set(loan.id, agg);
    }
    agg.max_days_overdue = Math.max(agg.max_days_overdue, daysOverdue);
    agg.amount_overdue += outstanding;
  }

  return Array.from(byLoan.values())
    .map((agg) => ({
      ...agg,
      amount_overdue: roundCents(agg.amount_overdue),
      outstanding_balance: loanModel.outstandingBalance(agg.loan_id).total,
      aging_bucket: agingBucket(agg.max_days_overdue),
    }))
    .sort((a, b) => b.max_days_overdue - a.max_days_overdue);
}

export function badDebtsReport(status?: string) {
  return listBadDebts(status);
}

export function disbursementReport(dateFrom?: string, dateTo?: string) {
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));

  const rows: Array<{
    disbursement_date: string;
    loan_no: string;
    client_name: string;
    location: string;
    amount: number;
    method: string;
    is_rollover: boolean;
    reference: string;
    maturity_date: string;
    repayment_frequency: string;
    interest_method: string;
    term_months: number | string;
  }> = [];

  let cashTotal = 0;
  let rolloverTotal = 0;
  let cashCount = 0;

  const disbs = store.disbursements
    .filter((d) => {
      if (dateFrom && d.disbursement_date < dateFrom) return false;
      if (dateTo && d.disbursement_date > dateTo) return false;
      return true;
    })
    .sort((a, b) => b.disbursement_date.localeCompare(a.disbursement_date));

  for (const d of disbs) {
    const loan = loanMap.get(d.loan_id);
    if (!loan) continue;
    const c = clientMap.get(loan.client_id);
    const isRollover = loan.parent_loan_id !== null;
    const displayMethod = isRollover ? 'Rollover' : d.method;
    if (isRollover) rolloverTotal += d.amount;
    else {
      cashTotal += d.amount;
      cashCount += 1;
    }
    rows.push({
      disbursement_date: d.disbursement_date,
      loan_no: loan.loan_no,
      client_name: c ? `${c.first_name} ${c.last_name}` : '',
      location: c?.location || '',
      amount: d.amount,
      method: displayMethod,
      is_rollover: isRollover,
      reference: d.reference || '',
      maturity_date: loan.maturity_date || '-',
      repayment_frequency: loan.repayment_frequency || '-',
      interest_method: loan.interest_method || '-',
      term_months: loan.term_months || '-',
    });
  }

  return {
    rows,
    total_disbursed: roundCents(cashTotal),
    count: cashCount,
    rollover_total: roundCents(rolloverTotal),
    rollover_count: rows.length - cashCount,
  };
}

export function repaymentReport(dateFrom?: string, dateTo?: string) {
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));

  const rows = store.repayments
    .filter((r) => {
      if (dateFrom && r.payment_date < dateFrom) return false;
      if (dateTo && r.payment_date > dateTo) return false;
      return true;
    })
    .sort((a, b) => (b.payment_date !== a.payment_date ? b.payment_date.localeCompare(a.payment_date) : b.id - a.id))
    .map((r) => {
      const loan = loanMap.get(r.loan_id);
      const c = loan ? clientMap.get(loan.client_id) : undefined;
      return {
        date: r.payment_date,
        loan_no: loan?.loan_no || '',
        client: c ? `${c.first_name} ${c.last_name}` : '',
        location: c?.location || '',
        amount: r.amount,
        reference: r.reference || '',
      };
    });

  const total = rows.reduce((s, r) => s + r.amount, 0);
  return { rows, total: roundCents(total), count: rows.length };
}

export function loanStatementsReport(status?: string) {
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  return store.loans
    .filter((l) => !status || l.status === status)
    .sort((a, b) => b.id - a.id)
    .map((l) => {
      const c = clientMap.get(l.client_id);
      const sched = store.repayment_schedule.filter((rs) => rs.loan_id === l.id);
      const interest = sched.reduce((s, r) => s + r.interest_due, 0);
      const received = sched.reduce((s, r) => s + r.principal_paid + r.interest_paid + r.penalty_paid, 0);
      const outstanding = loanModel.outstandingBalance(l.id).total;
      const mat = loanModel.computeMaturityProfile(l.disbursement_date, l.maturity_date, l.status);
      return {
        loan_id: l.id,
        loan_no: l.loan_no,
        client_name: c ? `${c.first_name} ${c.last_name}` : '',
        location: c?.location || '',
        phone: c?.phone || '',
        disbursement_date: l.disbursement_date || '-',
        term_months: l.term_months,
        maturity_date: l.maturity_date || '-',
        days_to_maturity: mat.days_to_maturity,
        maturity_bucket: mat.maturity_bucket,
        principal: l.principal,
        interest: roundCents(interest),
        amount_received: roundCents(received),
        outstanding_balance: outstanding,
        status: l.status,
      };
    });
}

export function rolloverReport() {
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));

  return [...store.rollovers]
    .filter((r) => r.status === 'Completed')
    .sort((a, b) => b.rollover_date.localeCompare(a.rollover_date))
    .map((r) => {
      const lo = loanMap.get(r.original_loan_id);
      const ln = loanMap.get(r.new_loan_id);
      const c = lo ? clientMap.get(lo.client_id) : undefined;
      const sched = lo ? store.repayment_schedule.filter((rs) => rs.loan_id === lo.id) : [];
      const interest = sched.reduce((s, srow) => s + srow.interest_due, 0);
      const received = sched.reduce(
        (s, srow) => s + srow.principal_paid + srow.interest_paid + srow.penalty_paid,
        0
      );
      return {
        client_name: c ? `${c.first_name} ${c.last_name}` : '',
        location: c?.location || '',
        phone: c?.phone || '',
        original_loan_no: lo?.loan_no || '',
        new_loan_no: ln?.loan_no || '',
        principal: lo?.principal || 0,
        interest: roundCents(interest),
        amount_received: roundCents(received),
        outstanding_balance: roundCents(r.outstanding_balance),
        rollover_date: r.rollover_date,
      };
    });
}

export function interestReceivedReport(dateFrom?: string, dateTo?: string) {
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  const rows = store.repayments
    .filter((r) => {
      if (r.interest_paid <= 0) return false;
      if (dateFrom && r.payment_date < dateFrom) return false;
      if (dateTo && r.payment_date > dateTo) return false;
      return true;
    })
    .sort((a, b) => b.payment_date.localeCompare(a.payment_date))
    .map((r) => {
      const l = loanMap.get(r.loan_id);
      const c = l ? clientMap.get(l.client_id) : undefined;
      return {
        date: r.payment_date,
        loan_no: l?.loan_no || '',
        client: c ? `${c.first_name} ${c.last_name}` : '',
        location: c?.location || '-',
        amount: r.interest_paid,
      };
    });
  return {
    rows,
    total: roundCents(rows.reduce((s, r) => s + r.amount, 0)),
    count: rows.length,
  };
}

export function interestDueReport() {
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  const rows: Array<{ loan_no: string; client: string; location: string; amount: number }> = [];
  for (const l of store.loans) {
    if (l.status !== 'Active') continue;
    const due = store.repayment_schedule
      .filter((rs) => rs.loan_id === l.id)
      .reduce((s, r) => s + (r.interest_due - r.interest_paid), 0);
    if (due > 0) {
      const c = clientMap.get(l.client_id);
      rows.push({
        loan_no: l.loan_no,
        client: c ? `${c.first_name} ${c.last_name}` : '',
        location: c?.location || '-',
        amount: roundCents(due),
      });
    }
  }
  rows.sort((a, b) => b.amount - a.amount);
  return {
    rows,
    total: roundCents(rows.reduce((s, r) => s + r.amount, 0)),
    count: rows.length,
  };
}

export function applicationFeesReport(dateFrom?: string, dateTo?: string) {
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  const rows = store.fees
    .filter((f) => {
      if (f.fee_type !== 'Application') return false;
      if (dateFrom && f.date_charged < dateFrom) return false;
      if (dateTo && f.date_charged > dateTo) return false;
      return true;
    })
    .sort((a, b) => b.date_charged.localeCompare(a.date_charged))
    .map((f) => {
      const l = loanMap.get(f.loan_id);
      const c = l ? clientMap.get(l.client_id) : undefined;
      return {
        date: f.date_charged,
        loan_no: l?.loan_no || '',
        client: c ? `${c.first_name} ${c.last_name}` : '',
        location: c?.location || '-',
        amount: roundCents(f.amount),
        status: f.status,
      };
    });
  return {
    rows,
    total: roundCents(rows.reduce((s, r) => s + r.amount, 0)),
    count: rows.length,
  };
}

export function adminFeesReport(dateFrom?: string, dateTo?: string) {
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  const rows = store.loans
    .filter((l) => {
      if (l.admin_fee <= 0) return false;
      const dt = l.disbursement_date || l.application_date;
      if (dateFrom && dt < dateFrom) return false;
      if (dateTo && dt > dateTo) return false;
      return true;
    })
    .sort((a, b) => {
      const da = a.disbursement_date || a.application_date;
      const db = b.disbursement_date || b.application_date;
      return db.localeCompare(da);
    })
    .map((l) => {
      const c = clientMap.get(l.client_id);
      return {
        date: l.disbursement_date || l.application_date,
        loan_no: l.loan_no,
        client: c ? `${c.first_name} ${c.last_name}` : '',
        location: c?.location || '-',
        amount: roundCents(l.admin_fee),
      };
    });
  return {
    rows,
    total: roundCents(rows.reduce((s, r) => s + r.amount, 0)),
    count: rows.length,
  };
}

export function clientsDuePerDayReport(dueDate: string) {
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  const rows = store.repayment_schedule
    .filter((rs) => {
      if (rs.due_date !== dueDate || rs.status === 'Paid') return false;
      const loan = loanMap.get(rs.loan_id);
      return Boolean(loan && loan.status === 'Active');
    })
    .map((rs) => {
      const loan = loanMap.get(rs.loan_id)!;
      const c = clientMap.get(loan.client_id);
      return {
        date: rs.due_date,
        loan_no: loan.loan_no,
        client: c ? `${c.first_name} ${c.last_name}` : '',
        last_name: c?.last_name || '',
        location: c?.location || '-',
        amount: roundCents(rs.principal_due + rs.interest_due + rs.penalty_charged),
        installment_no: rs.installment_no,
        contact: c?.phone || '-',
      };
    })
    .sort((a, b) => a.last_name.localeCompare(b.last_name));

  return {
    rows,
    total: roundCents(rows.reduce((s, r) => s + r.amount, 0)),
    count: rows.length,
  };
}

export function expectedCollectionsReport(asOfDate?: string) {
  const asOf = asOfDate || todayIso();
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));

  const byLoan = new Map<
    number,
    {
      loan_no: string;
      client: string;
      location: string;
      contact: string;
      disbursement_date: string;
      maturity_date: string;
      oldest_due_date: string;
      installments_due: number;
      amount: number;
    }
  >();

  for (const rs of store.repayment_schedule) {
    if (rs.due_date > asOf || rs.status === 'Paid') continue;
    const loan = loanMap.get(rs.loan_id);
    if (!loan || loan.status !== 'Active') continue;
    const rem = roundCents(
      (rs.principal_due - rs.principal_paid) +
        (rs.interest_due - rs.interest_paid) +
        (rs.penalty_charged - rs.penalty_paid)
    );
    if (rem <= 0) continue;
    const c = clientMap.get(loan.client_id);
    let entry = byLoan.get(loan.id);
    if (!entry) {
      entry = {
        loan_no: loan.loan_no,
        client: c ? `${c.first_name} ${c.last_name}` : '',
        location: c?.location || '-',
        contact: c?.phone || '-',
        disbursement_date: loan.disbursement_date || '-',
        maturity_date: loan.maturity_date || '-',
        oldest_due_date: rs.due_date,
        installments_due: 0,
        amount: 0,
      };
      byLoan.set(loan.id, entry);
    }
    entry.installments_due += 1;
    entry.amount = roundCents(entry.amount + rem);
    if (rs.due_date < entry.oldest_due_date) entry.oldest_due_date = rs.due_date;
  }

  const rows = Array.from(byLoan.values()).sort((a, b) => a.client.localeCompare(b.client));
  return {
    rows,
    total: roundCents(rows.reduce((s, r) => s + r.amount, 0)),
    count: rows.length,
  };
}

export function rolloverFeeReport(dateFrom?: string, dateTo?: string) {
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  const rows = store.fees
    .filter((f) => {
      if (f.fee_type !== 'Rollover') return false;
      if (dateFrom && f.date_charged < dateFrom) return false;
      if (dateTo && f.date_charged > dateTo) return false;
      return true;
    })
    .sort((a, b) => b.date_charged.localeCompare(a.date_charged))
    .map((f) => {
      const l = loanMap.get(f.loan_id);
      const c = l ? clientMap.get(l.client_id) : undefined;
      return {
        date: f.date_charged,
        loan_no: l?.loan_no || '',
        client: c ? `${c.first_name} ${c.last_name}` : '',
        location: c?.location || '-',
        amount: roundCents(f.amount),
        status: f.status,
        description: f.description || '',
      };
    });
  return {
    rows,
    total: roundCents(rows.reduce((s, r) => s + r.amount, 0)),
    count: rows.length,
  };
}

export function badDebtsRecoveryReport(dateFrom?: string, dateTo?: string) {
  const bdMap = new Map(store.bad_debts.map((b) => [b.id, b]));
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  const rows = store.bad_debt_recoveries
    .filter((bdr) => {
      if (dateFrom && bdr.recovery_date < dateFrom) return false;
      if (dateTo && bdr.recovery_date > dateTo) return false;
      return true;
    })
    .sort((a, b) => b.recovery_date.localeCompare(a.recovery_date))
    .map((bdr) => {
      const bd = bdMap.get(bdr.bad_debt_id);
      const l = bd ? loanMap.get(bd.loan_id) : undefined;
      const c = l ? clientMap.get(l.client_id) : undefined;
      return {
        recovery_date: bdr.recovery_date,
        loan_no: l?.loan_no || '',
        client: c ? `${c.first_name} ${c.last_name}` : '',
        location: c?.location || '-',
        amount_recovered: roundCents(bdr.amount),
        reference: bdr.reference || '-',
        date_written_off: bd?.date_written_off || '',
        amount_written_off: roundCents(bd?.amount_written_off || 0),
      };
    });
  return {
    rows,
    total: roundCents(rows.reduce((s, r) => s + r.amount_recovered, 0)),
    count: rows.length,
  };
}

export function fundPositionReport(asOfDate?: string) {
  const asOf = asOfDate || todayIso();
  const cashIds = new Set(
    store.accounts
      .filter((a) => ['1000', '1010', '1020', '1030'].includes(a.code))
      .map((a) => a.id)
  );
  const loanAcc = store.accounts.find((a) => a.code === '1100');
  const jeMap = new Map(store.journal_entries.map((j) => [j.id, j]));

  let cashBalance = 0;
  let loanBalance = 0;
  for (const jl of store.journal_lines) {
    const je = jeMap.get(jl.journal_entry_id);
    if (!je || je.entry_date > asOf) continue;
    if (cashIds.has(jl.account_id)) cashBalance += jl.debit - jl.credit;
    if (loanAcc && jl.account_id === loanAcc.id) loanBalance += jl.debit - jl.credit;
  }

  let interestReceivable = 0;
  for (const l of store.loans) {
    if (l.status !== 'Active') continue;
    for (const rs of store.repayment_schedule) {
      if (rs.loan_id === l.id) interestReceivable += rs.interest_due - rs.interest_paid;
    }
  }

  const pendingDisbursements = store.loans
    .filter((l) => l.status === 'Pending' && l.approval_status !== 'Declined')
    .reduce((s, l) => s + l.principal, 0);

  const currentFundCapital = cashBalance + loanBalance;
  const projectedFundValue = currentFundCapital + interestReceivable;

  return {
    as_of_date: asOf,
    cash_balance: cashBalance,
    loan_balance: loanBalance,
    interest_receivable: roundCents(interestReceivable),
    current_fund_capital: currentFundCapital,
    projected_fund_value: roundCents(projectedFundValue),
    pending_disbursements: pendingDisbursements,
    available_liquidity: cashBalance,
    liquidity_after_pipeline: cashBalance - pendingDisbursements,
  };
}

export function portfolioSummary(asOfDate?: string) {
  const asOf = asOfDate || todayIso();
  let activeLoans = 0;
  let grossOutstandingPrincipal = 0;

  for (const l of store.loans) {
    if (l.status !== 'Active') continue;
    const bal = loanModel.outstandingBalance(l.id);
    if (bal.total > 1) activeLoans += 1;
    grossOutstandingPrincipal += bal.principal;
  }

  const activeClients = store.clients.filter((c) => c.status === 'Active').length;
  const arrears = arrearsReport(asOf);
  const parAmount = arrears.reduce((s, a) => s + a.amount_overdue, 0);
  const badDebtsTotal = store.bad_debts.reduce((s, b) => s + b.amount_written_off, 0);
  const recoveriesTotal = store.bad_debt_recoveries.reduce((s, r) => s + r.amount, 0);
  const pendingApproval = store.loans.filter((l) => l.approval_status === 'Pending').length;

  return {
    active_loans: activeLoans,
    active_clients: activeClients,
    gross_outstanding_principal: roundCents(grossOutstandingPrincipal),
    portfolio_at_risk: roundCents(parAmount),
    par_ratio_pct: grossOutstandingPrincipal > 0 ? round2((parAmount / grossOutstandingPrincipal) * 100) : 0,
    bad_debts_written_off: roundCents(badDebtsTotal),
    bad_debts_recovered: roundCents(recoveriesTotal),
    pending_approval: pendingApproval,
  };
}

export function locationPerformance(asOfDate?: string) {
  const asOf = asOfDate || todayIso();
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  const arrears = arrearsReport(asOf);
  const overdueByLoan = new Map(arrears.map((a) => [a.loan_no, a.amount_overdue]));

  const locStats = new Map<
    string,
    { clientIds: Set<number>; activeLoans: number; outstanding: number; par: number }
  >();

  for (const l of store.loans) {
    if (l.status !== 'Active') continue;
    const bal = loanModel.outstandingBalance(l.id);
    if (bal.total <= 1) continue;
    const c = clientMap.get(l.client_id);
    const loc = c?.location || 'Unknown';
    let s = locStats.get(loc);
    if (!s) {
      s = { clientIds: new Set(), activeLoans: 0, outstanding: 0, par: 0 };
      locStats.set(loc, s);
    }
    s.clientIds.add(l.client_id);
    s.activeLoans += 1;
    s.outstanding += bal.total;
    s.par += overdueByLoan.get(l.loan_no) || 0;
  }

  return Array.from(locStats.entries())
    .map(([location, s]) => ({
      location,
      active_clients: s.clientIds.size,
      active_loans: s.activeLoans,
      outstanding_principal: roundCents(s.outstanding),
      par_amount: roundCents(s.par),
      par_ratio: s.outstanding > 0 ? round2((s.par / s.outstanding) * 100) : 0,
    }))
    .sort((a, b) => b.outstanding_principal - a.outstanding_principal);
}

// ---------------------------------------------------------------------
// Location x Period Pivot Reports
// ---------------------------------------------------------------------

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function periodBucket(dateStr: string, period: string): [string, string] {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (period === 'daily') {
    return [dateStr, `${String(d).padStart(2, '0')} ${MONTHS_SHORT[m - 1]} ${y}`];
  }
  if (period === 'weekly') {
    const dt = new Date(`${dateStr}T00:00:00Z`);
    const day = dt.getUTCDay();
    const diffToMon = (day + 6) % 7;
    dt.setUTCDate(dt.getUTCDate() - diffToMon);
    const iso = dt.toISOString().slice(0, 10);
    const [wy, wm, wd] = iso.split('-').map(Number);
    return [iso, `Wk of ${String(wd).padStart(2, '0')} ${MONTHS_SHORT[wm - 1]} ${wy}`];
  }
  return [`${y}-${String(m).padStart(2, '0')}`, `${MONTHS_SHORT[m - 1]}-${String(y).slice(-2)}`];
}

function pivotByLocation(entries: Array<[string | null, string, number]>, period: string) {
  const bucketLabels = new Map<string, string>();
  const byLocation = new Map<string, Map<string, number>>();

  for (const [location, dateStr, amount] of entries) {
    if (!dateStr) continue;
    const loc = location || 'Unknown';
    const [key, label] = periodBucket(dateStr, period);
    bucketLabels.set(key, label);
    let m = byLocation.get(loc);
    if (!m) {
      m = new Map();
      byLocation.set(loc, m);
    }
    m.set(key, roundCents((m.get(key) || 0) + amount));
  }

  const sortedKeys = Array.from(bucketLabels.keys()).sort();
  const columns: Array<[string, string]> = [
    ['location', 'Location'],
    ...sortedKeys.map((k): [string, string] => [k, bucketLabels.get(k)!]),
    ['total', 'Total'],
  ];

  const totalsRow: Record<string, string | number> = { location: 'TOTAL', total: 0 };
  for (const k of sortedKeys) totalsRow[k] = 0;

  const rows: Array<Record<string, string | number>> = [];
  for (const loc of Array.from(byLocation.keys()).sort()) {
    const row: Record<string, string | number> = { location: loc };
    let rowTotal = 0;
    const m = byLocation.get(loc)!;
    for (const k of sortedKeys) {
      const v = roundCents(m.get(k) || 0);
      row[k] = v;
      rowTotal += v;
      totalsRow[k] = Number(totalsRow[k]) + v;
    }
    row.total = roundCents(rowTotal);
    totalsRow.total = Number(totalsRow.total) + rowTotal;
    rows.push(row);
  }

  return { columns, rows, totals_row: totalsRow };
}

function pivotByLocationSplit(
  entries: Array<[string | null, string, number, 'LN' | 'RN']>,
  period: string
) {
  const bucketLabels = new Map<string, string>();
  const byLocation = new Map<string, Map<string, number>>();

  for (const [location, dateStr, amount, category] of entries) {
    if (!dateStr) continue;
    const loc = location || 'Unknown';
    const [key, label] = periodBucket(dateStr, period);
    bucketLabels.set(key, label);
    let m = byLocation.get(loc);
    if (!m) {
      m = new Map();
      byLocation.set(loc, m);
    }
    const cellKey = `${key}__${category}`;
    m.set(cellKey, roundCents((m.get(cellKey) || 0) + amount));
  }

  const sortedKeys = Array.from(bucketLabels.keys()).sort();
  const columns: Array<[string, string]> = [['location', 'Location']];
  for (const k of sortedKeys) {
    columns.push([`${k}__LN`, `${bucketLabels.get(k)} (LN)`]);
    columns.push([`${k}__RN`, `${bucketLabels.get(k)} (RN)`]);
  }
  columns.push(['total_ln', 'Total (LN)'], ['total_rn', 'Total (RN)'], ['total', 'Total']);

  const totalsRow: Record<string, string | number> = {
    location: 'TOTAL',
    total_ln: 0,
    total_rn: 0,
    total: 0,
  };
  for (const k of sortedKeys) {
    totalsRow[`${k}__LN`] = 0;
    totalsRow[`${k}__RN`] = 0;
  }

  const rows: Array<Record<string, string | number>> = [];
  for (const loc of Array.from(byLocation.keys()).sort()) {
    const row: Record<string, string | number> = { location: loc };
    let rowTotalLn = 0;
    let rowTotalRn = 0;
    const m = byLocation.get(loc)!;
    for (const k of sortedKeys) {
      const vLn = roundCents(m.get(`${k}__LN`) || 0);
      const vRn = roundCents(m.get(`${k}__RN`) || 0);
      row[`${k}__LN`] = vLn;
      row[`${k}__RN`] = vRn;
      rowTotalLn += vLn;
      rowTotalRn += vRn;
      totalsRow[`${k}__LN`] = Number(totalsRow[`${k}__LN`]) + vLn;
      totalsRow[`${k}__RN`] = Number(totalsRow[`${k}__RN`]) + vRn;
    }
    row.total_ln = roundCents(rowTotalLn);
    row.total_rn = roundCents(rowTotalRn);
    row.total = roundCents(rowTotalLn + rowTotalRn);
    totalsRow.total_ln = Number(totalsRow.total_ln) + row.total_ln;
    totalsRow.total_rn = Number(totalsRow.total_rn) + row.total_rn;
    totalsRow.total = Number(totalsRow.total) + row.total;
    rows.push(row);
  }

  return { columns, rows, totals_row: totalsRow };
}

export function locationActivitySummary(period = 'monthly', dateFrom?: string, dateTo?: string) {
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  const bdMap = new Map(store.bad_debts.map((b) => [b.id, b]));

  const disbEntries: Array<[string | null, string, number]> = [];
  for (const d of store.disbursements) {
    if (dateFrom && d.disbursement_date < dateFrom) continue;
    if (dateTo && d.disbursement_date > dateTo) continue;
    const l = loanMap.get(d.loan_id);
    if (!l || l.parent_loan_id !== null) continue;
    const c = clientMap.get(l.client_id);
    disbEntries.push([c?.location || null, d.disbursement_date, d.amount]);
  }

  const collEntries: Array<[string | null, string, number, 'LN' | 'RN']> = [];
  for (const r of store.repayments) {
    if (dateFrom && r.payment_date < dateFrom) continue;
    if (dateTo && r.payment_date > dateTo) continue;
    const l = loanMap.get(r.loan_id);
    const c = l ? clientMap.get(l.client_id) : undefined;
    const cat = l && l.parent_loan_id !== null ? 'RN' : 'LN';
    collEntries.push([c?.location || null, r.payment_date, r.amount, cat]);
  }

  const recEntries: Array<[string | null, string, number, 'LN' | 'RN']> = [];
  for (const bdr of store.bad_debt_recoveries) {
    if (dateFrom && bdr.recovery_date < dateFrom) continue;
    if (dateTo && bdr.recovery_date > dateTo) continue;
    const bd = bdMap.get(bdr.bad_debt_id);
    const l = bd ? loanMap.get(bd.loan_id) : undefined;
    const c = l ? clientMap.get(l.client_id) : undefined;
    const cat = l && l.parent_loan_id !== null ? 'RN' : 'LN';
    recEntries.push([c?.location || null, bdr.recovery_date, bdr.amount, cat]);
  }

  return {
    disbursements: pivotByLocation(disbEntries, period),
    loan_collections: pivotByLocationSplit(collEntries, period),
    bad_debt_recovery: pivotByLocationSplit(recEntries, period),
  };
}

export function dashboardTrends() {
  const now = new Date();
  const months: Array<{ year: number; month: number; ym: string; label: string }> = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    months.push({
      year: y,
      month: m,
      ym: `${y}-${String(m).padStart(2, '0')}`,
      label: `${MONTHS_SHORT[m - 1]} ${String(y).slice(-2)}`,
    });
  }

  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const budgetByYear = new Map<number, { disbursements: number[]; collections: number[] }>();

  return months.map((mo) => {
    let b = budgetByYear.get(mo.year);
    if (!b) {
      b = budgetModel.monthlyDisbursementsAndCollectionsBudget(mo.year);
      budgetByYear.set(mo.year, b);
    }
    const disbActual = store.disbursements
      .filter((d) => {
        if (!d.disbursement_date.startsWith(mo.ym)) return false;
        const l = loanMap.get(d.loan_id);
        return Boolean(l && l.parent_loan_id === null);
      })
      .reduce((s, d) => s + d.amount, 0);
    const collActual = store.repayments
      .filter((r) => r.payment_date.startsWith(mo.ym))
      .reduce((s, r) => s + r.amount, 0);

    return {
      label: mo.label,
      ym: mo.ym,
      disbursed: disbActual,
      collected: collActual,
      disbursed_budget: b.disbursements[mo.month - 1] || 0,
      collected_budget: b.collections[mo.month - 1] || 0,
    };
  });
}

export function consolidatedLoanStatement(
  searchLoanId: number,
  opts?: { exact?: boolean; loanIds?: number[] }
) {
  const requestedIds = Array.from(
    new Set((opts?.loanIds || []).filter((n) => Number.isFinite(n) && n > 0))
  ).sort((a, b) => {
    const la = loanModel.getLoan(a);
    const lb = loanModel.getLoan(b);
    const da = la ? (la.disbursement_date || la.application_date || '') : '';
    const db = lb ? (lb.disbursement_date || lb.application_date || '') : '';
    return da.localeCompare(db) || a - b;
  });
  const chain =
    requestedIds.length > 0
      ? requestedIds
      : opts?.exact
        ? [searchLoanId]
        : rolloverModel.getRolloverChain(searchLoanId);
  const currentLoanId = chain.includes(searchLoanId) ? searchLoanId : chain[chain.length - 1];
  const loan = loanModel.getLoan(currentLoanId);
  if (!loan) throw new Error('Loan not found.');

  const todayStr = todayIso();
  const instAmtDue = (s: ReturnType<typeof loanModel.getAmortisationSchedule>[number]) =>
    roundCents(
      (s.principal_due - s.principal_paid) +
        (s.interest_due - s.interest_paid) +
        (s.penalty_charged - s.penalty_paid)
    );

  let bal = { principal: 0, interest: 0, penalty: 0, total: 0 };
  let overdueInst: Array<{ installment_no: number; due_date: string; amount_due: number }> = [];
  let arrearsAmt = 0;
  let nextInst: { installment_no: number; due_date: string; amount_due: number } | null = null;

  const summaryIds = requestedIds.length > 0 ? chain : [currentLoanId];
  for (const lid of summaryIds) {
    const b = loanModel.outstandingBalance(lid);
    bal.principal = roundCents(bal.principal + b.principal);
    bal.interest = roundCents(bal.interest + b.interest);
    bal.penalty = roundCents(bal.penalty + b.penalty);
    bal.total = roundCents(bal.total + b.total);

    const sched = loanModel.getAmortisationSchedule(lid);
    for (const s of sched) {
      if (s.status !== 'Paid') {
        const amt = instAmtDue(s);
        if (!nextInst || s.due_date < nextInst.due_date) {
          nextInst = { installment_no: s.installment_no, due_date: s.due_date, amount_due: amt };
        }
        if (s.due_date < todayStr) {
          overdueInst.push({ installment_no: s.installment_no, due_date: s.due_date, amount_due: amt });
          arrearsAmt = roundCents(arrearsAmt + amt);
        }
      }
    }
  }
  const schedule = loanModel.getAmortisationSchedule(currentLoanId);

  const rows: Array<{
    date: string;
    description: string;
    principal_charge: number | null;
    interest_charge: number | null;
    fee_charge: number | null;
    payment: number | null;
    balance: number | null;
    is_section_header?: boolean;
  }> = [];

  for (let idx = 0; idx < chain.length; idx++) {
    const lid = chain[idx];
    const secLoan = lid === currentLoanId ? loan : loanModel.getLoan(lid);
    if (!secLoan) continue;
    const secSchedule = lid === currentLoanId ? schedule : loanModel.getAmortisationSchedule(lid);
    const secData = loanModel.loanStatementLedger(lid);

    let runningBalance = 0;
    const disbDate = secLoan.disbursement_date || todayStr;

    if (chain.length > 1) {
      rows.push({
        date: disbDate,
        description: `=== Loan ${secLoan.loan_no} ===`,
        principal_charge: null,
        interest_charge: null,
        fee_charge: null,
        payment: null,
        balance: null,
        is_section_header: true,
      });
    }

    runningBalance += secLoan.principal;
    rows.push({
      date: disbDate,
      description: 'Loan Disbursement',
      principal_charge: secLoan.principal,
      interest_charge: null,
      fee_charge: null,
      payment: null,
      balance: runningBalance,
    });

    const totalInterest = secSchedule.reduce((s, r) => s + r.interest_due, 0);
    runningBalance += totalInterest;
    rows.push({
      date: disbDate,
      description: 'Total Interest Capitalized',
      principal_charge: null,
      interest_charge: totalInterest,
      fee_charge: null,
      payment: null,
      balance: runningBalance,
    });

    for (const r of secData.rows) {
      const descLower = r.description.toLowerCase();
      if (descLower.includes('disbursement') || (descLower.includes('interest') && !descLower.includes('penalty'))) {
        continue;
      }
      let fCharge: number | null = null;
      let paymentVal: number | null = null;
      let include = false;

      if (r.charge && (descLower.includes('penalty') || descLower.includes('fee'))) {
        fCharge = r.charge;
        runningBalance += r.charge;
        include = true;
      }
      if (r.payment) {
        paymentVal = r.payment;
        runningBalance -= r.payment;
        include = true;
      }
      if (include) {
        rows.push({
          date: r.date,
          description: r.description,
          principal_charge: null,
          interest_charge: null,
          fee_charge: fCharge,
          payment: paymentVal,
          balance: runningBalance,
        });
      }
    }

    if (idx < chain.length - 1) {
      const nextLid = chain[idx + 1];
      const ro = store.rollovers.find(
        (x) => x.original_loan_id === lid && x.new_loan_id === nextLid
      );
      const nextLoan = loanModel.getLoan(nextLid);
      if (ro && nextLoan) {
        rows.push({
          date: ro.rollover_date,
          description: `--- Rolled over into ${nextLoan.loan_no} - balance carried forward ---`,
          principal_charge: null,
          interest_charge: null,
          fee_charge: ro.outstanding_balance,
          payment: null,
          balance: null,
          is_section_header: true,
        });
      }
    }
  }

  const selectedLoansMeta = chain
    .map((lid) => loanModel.getLoan(lid))
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .map((x) => ({ id: x.id, loan_no: x.loan_no, status: x.status }));

  return {
    loan,
    chain_length: chain.length,
    is_multi_selection: requestedIds.length > 1,
    selected_loans: selectedLoansMeta,
    balance: bal,
    arrears_amount: arrearsAmt,
    overdue_installments: overdueInst,
    next_installment: nextInst,
    rows,
  };
}

export function clientStatement(clientId: number, statusFilter = 'all') {
  const client = store.clients.find((c) => c.id === clientId);
  if (!client) throw new Error('Client not found.');

  const normalizedFilter = (statusFilter || 'all').trim();
  const filterLower = normalizedFilter.toLowerCase();

  const allClientLoans = store.loans
    .filter((l) => l.client_id === clientId)
    .sort((a, b) => (a.disbursement_date || a.application_date).localeCompare(b.disbursement_date || b.application_date) || a.id - b.id);

  const selectedLoans =
    !filterLower || filterLower === 'all'
      ? allClientLoans
      : allClientLoans.filter((l) => l.status.toLowerCase() === filterLower);

  const todayStr = todayIso();
  const loanSummaries: Array<{
    loan_id: number;
    loan_no: string;
    status: string;
    application_date: string;
    disbursement_date: string | null;
    maturity_date: string | null;
    principal: number;
    interest_charged: number;
    fees_charged: number;
    total_paid: number;
    outstanding_balance: number;
  }> = [];

  const rows: Array<{
    date: string;
    loan_no: string;
    loan_status: string;
    description: string;
    principal_charge: number | null;
    interest_charge: number | null;
    fee_charge: number | null;
    payment: number | null;
    balance: number | null;
    is_section_header?: boolean;
  }> = [];

  let totalPrincipal = 0;
  let totalInterest = 0;
  let totalFees = 0;
  let totalPaidAll = 0;
  let totalOutstanding = 0;

  for (const l of selectedLoans) {
    const isDisbursed = Boolean(l.disbursement_date);
    const schedule = loanModel.getAmortisationSchedule(l.id);
    const interestCharged = roundCents(schedule.reduce((s, r) => s + (r.interest_due || 0), 0));
    const penaltiesCharged = roundCents(schedule.reduce((s, r) => s + (r.penalty_charged || 0), 0));
    const bal = isDisbursed ? loanModel.outstandingBalance(l.id) : { principal: 0, interest: 0, penalty: 0, total: 0 };

    const repTotal = roundCents(
      store.repayments
        .filter((r) => r.loan_id === l.id)
        .reduce((s, r) => s + r.amount, 0)
    );
    const disbursedPrincipal = isDisbursed ? l.principal : 0;

    loanSummaries.push({
      loan_id: l.id,
      loan_no: l.loan_no,
      status: l.status,
      application_date: l.application_date,
      disbursement_date: l.disbursement_date,
      maturity_date: l.maturity_date,
      principal: disbursedPrincipal,
      interest_charged: interestCharged,
      fees_charged: penaltiesCharged,
      total_paid: repTotal,
      outstanding_balance: bal.total,
    });

    totalPrincipal += disbursedPrincipal;
    totalInterest += interestCharged;
    totalFees += penaltiesCharged;
    totalPaidAll += repTotal;
    totalOutstanding += bal.total;

    const headerDate = l.disbursement_date || l.application_date;
    rows.push({
      date: headerDate,
      loan_no: l.loan_no,
      loan_status: l.status,
      description: `Loan ${l.loan_no} (${l.status})`,
      principal_charge: null,
      interest_charge: null,
      fee_charge: null,
      payment: null,
      balance: null,
      is_section_header: true,
    });

    if (!l.disbursement_date) {
      rows.push({
        date: l.application_date,
        loan_no: l.loan_no,
        loan_status: l.status,
        description: `Loan Application (${l.approval_status}) — Not yet disbursed`,
        principal_charge: null,
        interest_charge: null,
        fee_charge: null,
        payment: null,
        balance: 0,
      });
      continue;
    }

    let runningBalance = l.principal;
    rows.push({
      date: l.disbursement_date,
      loan_no: l.loan_no,
      loan_status: l.status,
      description: 'Loan Disbursement',
      principal_charge: l.principal,
      interest_charge: null,
      fee_charge: null,
      payment: null,
      balance: runningBalance,
    });

    if (interestCharged > 0) {
      runningBalance += interestCharged;
      rows.push({
        date: l.disbursement_date,
        loan_no: l.loan_no,
        loan_status: l.status,
        description: 'Total Interest Capitalized',
        principal_charge: null,
        interest_charge: interestCharged,
        fee_charge: null,
        payment: null,
        balance: runningBalance,
      });
    }

    const secData = loanModel.loanStatementLedger(l.id);
    for (const r of secData.rows) {
      const descLower = r.description.toLowerCase();
      if (descLower.includes('disbursement') || (descLower.includes('interest') && !descLower.includes('penalty'))) {
        continue;
      }
      let fCharge: number | null = null;
      let paymentVal: number | null = null;
      let include = false;

      if (r.charge && (descLower.includes('penalty') || descLower.includes('fee'))) {
        fCharge = r.charge;
        runningBalance += r.charge;
        include = true;
      }
      if (r.payment) {
        paymentVal = r.payment;
        runningBalance -= r.payment;
        include = true;
      }
      if (include) {
        rows.push({
          date: r.date,
          loan_no: l.loan_no,
          loan_status: l.status,
          description: r.description,
          principal_charge: null,
          interest_charge: null,
          fee_charge: fCharge,
          payment: paymentVal,
          balance: runningBalance,
        });
      }
    }

    if (l.status === 'RolledOver') {
      const ro = store.rollovers.find((x) => x.original_loan_id === l.id);
      const nextLoan = ro ? loanModel.getLoan(ro.new_loan_id) : null;
      if (ro && nextLoan) {
        rows.push({
          date: ro.rollover_date,
          loan_no: l.loan_no,
          loan_status: l.status,
          description: `Rolled over into ${nextLoan.loan_no} (balance carried forward)`,
          principal_charge: null,
          interest_charge: null,
          fee_charge: ro.outstanding_balance,
          payment: null,
          balance: 0,
        });
      }
    }
  }

  return {
    client,
    filter: normalizedFilter || 'all',
    as_of_date: todayStr,
    summary: {
      loan_count: loanSummaries.length,
      total_loans_for_client: allClientLoans.length,
      total_principal: roundCents(totalPrincipal),
      total_interest: roundCents(totalInterest),
      total_fees: roundCents(totalFees),
      total_paid: roundCents(totalPaidAll),
      total_outstanding: roundCents(totalOutstanding),
    },
    loans: loanSummaries,
    rows,
  };
}


export interface Ifrs9Config {
  stage1_pd_pct: number;
  past_due_pd_pct: number;
  stage2_pd_pct: number;
  stage3_pd_pct: number;
  lgd_pct: number;
  stage2_dpd: number;
  stage3_dpd: number;
  auto_post_monthly: boolean;
}

export function getIfrs9Config(): Ifrs9Config {
  const cp = store.company_details || {};
  const num = (k: string, def: number) => {
    const v = Number(cp[k]);
    return Number.isFinite(v) && v >= 0 ? v : def;
  };
  return {
    stage1_pd_pct: num('ifrs9_stage1_pd_pct', 2),
    past_due_pd_pct: num('ifrs9_past_due_pd_pct', 10),
    stage2_pd_pct: num('ifrs9_stage2_pd_pct', 25),
    stage3_pd_pct: num('ifrs9_stage3_pd_pct', 100),
    lgd_pct: num('ifrs9_lgd_pct', 60),
    stage2_dpd: Math.max(1, Math.round(num('ifrs9_stage2_dpd', 30))),
    stage3_dpd: Math.max(2, Math.round(num('ifrs9_stage3_dpd', 90))),
    auto_post_monthly: cp.ifrs9_auto_post_monthly === 'true',
  };
}

export function updateIfrs9Config(patch: Partial<Ifrs9Config>): Ifrs9Config {
  const cur = getIfrs9Config();
  const next: Ifrs9Config = {
    stage1_pd_pct: patch.stage1_pd_pct != null ? Math.max(0, Math.min(100, Number(patch.stage1_pd_pct))) : cur.stage1_pd_pct,
    past_due_pd_pct: patch.past_due_pd_pct != null ? Math.max(0, Math.min(100, Number(patch.past_due_pd_pct))) : cur.past_due_pd_pct,
    stage2_pd_pct: patch.stage2_pd_pct != null ? Math.max(0, Math.min(100, Number(patch.stage2_pd_pct))) : cur.stage2_pd_pct,
    stage3_pd_pct: patch.stage3_pd_pct != null ? Math.max(0, Math.min(100, Number(patch.stage3_pd_pct))) : cur.stage3_pd_pct,
    lgd_pct: patch.lgd_pct != null ? Math.max(0, Math.min(100, Number(patch.lgd_pct))) : cur.lgd_pct,
    stage2_dpd: patch.stage2_dpd != null ? Math.max(1, Math.round(Number(patch.stage2_dpd))) : cur.stage2_dpd,
    stage3_dpd: patch.stage3_dpd != null ? Math.max(2, Math.round(Number(patch.stage3_dpd))) : cur.stage3_dpd,
    auto_post_monthly: patch.auto_post_monthly != null ? Boolean(patch.auto_post_monthly) : cur.auto_post_monthly,
  };
  if (!store.company_details) store.company_details = {};
  store.company_details.ifrs9_stage1_pd_pct = String(next.stage1_pd_pct);
  store.company_details.ifrs9_past_due_pd_pct = String(next.past_due_pd_pct);
  store.company_details.ifrs9_stage2_pd_pct = String(next.stage2_pd_pct);
  store.company_details.ifrs9_stage3_pd_pct = String(next.stage3_pd_pct);
  store.company_details.ifrs9_lgd_pct = String(next.lgd_pct);
  store.company_details.ifrs9_stage2_dpd = String(next.stage2_dpd);
  store.company_details.ifrs9_stage3_dpd = String(next.stage3_dpd);
  store.company_details.ifrs9_auto_post_monthly = String(next.auto_post_monthly);
  return next;
}

export function ifrs9EclReport(asOfDate?: string) {
  const asOf = asOfDate || todayIso();
  const cfg = getIfrs9Config();
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));

  const rows: Array<{
    loan_id: number;
    loan_no: string;
    client_no: string;
    client_name: string;
    disbursement_date: string;
    maturity_date: string;
    location: string;
    max_days_overdue: number;
    stage: 'Stage 1' | 'Stage 2' | 'Stage 3';
    stage_label: string;
    ead_principal: number;
    ead_interest: number;
    ead_penalty: number;
    ead_total: number;
    pd_pct: number;
    lgd_pct: number;
    ecl_amount: number;
    net_carrying_amount: number;
  }> = [];

  const stageAgg: Record<'Stage 1' | 'Stage 2' | 'Stage 3', { loan_count: number; gross_ead: number; ecl_allowance: number }> = {
    'Stage 1': { loan_count: 0, gross_ead: 0, ecl_allowance: 0 },
    'Stage 2': { loan_count: 0, gross_ead: 0, ecl_allowance: 0 },
    'Stage 3': { loan_count: 0, gross_ead: 0, ecl_allowance: 0 },
  };

  let totalUnearnedInterest = 0;
  let totalAccruedInterest = 0;

  for (const l of store.loans) {
    // 1. Must be disbursed on or before asOf
    const disbRecords = store.disbursements.filter((d) => d.loan_id === l.id && d.disbursement_date <= asOf);
    const disbDate = disbRecords.length > 0
      ? disbRecords.map((d) => d.disbursement_date).sort()[0]
      : l.disbursement_date;
    if (!disbDate || disbDate > asOf) continue;

    // 2. Skip if rolled over or written off on or before asOf
    const rolledOverByAsOf = store.rollovers.some(
      (ro) => ro.original_loan_id === l.id && ro.rollover_date <= asOf
    );
    if (rolledOverByAsOf) continue;

    const writtenOffByAsOf = store.bad_debts.some(
      (bd) => bd.loan_id === l.id && bd.date_written_off <= asOf
    );
    if (writtenOffByAsOf) continue;

    // 3. Reconstruct point-in-time principal, interest, and penalty paid on or before asOf
    const prinDisbursed = disbRecords.length > 0
      ? roundCents(disbRecords.reduce((s, d) => s + d.amount, 0))
      : l.principal;

    const repsAsOf = store.repayments.filter((r) => r.loan_id === l.id && r.payment_date <= asOf);
    const prinPaidAsOf = roundCents(repsAsOf.reduce((s, r) => s + (r.principal_paid || 0), 0));
    const intPaidAsOf = roundCents(repsAsOf.reduce((s, r) => s + (r.interest_paid || 0), 0));
    const penPaidAsOf = roundCents(repsAsOf.reduce((s, r) => s + (r.penalty_paid || 0), 0));

    const sched = loanModel.getAmortisationSchedule(l.id);
    const totalSchedInt = roundCents(sched.reduce((s, rs) => s + (rs.interest_due || 0), 0));
    const totalSchedPenAsOf = roundCents(
      sched.reduce((s, rs) => s + (rs.due_date <= asOf ? (rs.penalty_charged || 0) : 0), 0)
    );

    const prinBal = roundCents(Math.max(0, prinDisbursed - prinPaidAsOf));
    const schedIntRemaining = roundCents(Math.max(0, totalSchedInt - intPaidAsOf));
    const penBal = roundCents(Math.max(0, totalSchedPenAsOf - penPaidAsOf));

    if (prinBal <= 0 && schedIntRemaining <= 0 && penBal <= 0) continue;

    // 4. Allocate repayments FIFO across schedule to compute exact point-in-time DPD & accrued interest
    let pRem = prinPaidAsOf;
    let iRem = intPaidAsOf;
    let penRem = penPaidAsOf;
    let maxDpd = 0;
    let earnedInterestUnpaid = 0;
    let prevDue = disbDate;

    for (const rs of sched) {
      const pPaidInst = Math.min(rs.principal_due || 0, pRem);
      pRem = Math.max(0, pRem - pPaidInst);
      const iPaidInst = Math.min(rs.interest_due || 0, iRem);
      iRem = Math.max(0, iRem - iPaidInst);
      const penChgInst = rs.due_date <= asOf ? (rs.penalty_charged || 0) : 0;
      const penPaidInst = Math.min(penChgInst, penRem);
      penRem = Math.max(0, penRem - penPaidInst);

      const unpaidIntInst = Math.max(0, (rs.interest_due || 0) - iPaidInst);
      if (rs.due_date <= asOf) {
        earnedInterestUnpaid += unpaidIntInst;
      } else if (prevDue < asOf && asOf < rs.due_date && (rs.interest_due || 0) > 0) {
        const periodDays = Math.max(1, diffDays(rs.due_date, prevDue));
        const elapsedDays = Math.max(0, diffDays(asOf, prevDue));
        const accruedGross = Math.round((rs.interest_due || 0) * (elapsedDays / periodDays));
        earnedInterestUnpaid += Math.max(0, accruedGross - iPaidInst);
      }
      prevDue = rs.due_date;

      if (rs.due_date < asOf) {
        const unpaidInst =
          Math.max(0, (rs.principal_due || 0) - pPaidInst) +
          unpaidIntInst +
          Math.max(0, penChgInst - penPaidInst);
        if (unpaidInst > 0) {
          maxDpd = Math.max(maxDpd, diffDays(asOf, rs.due_date));
        }
      }
    }
    if (l.maturity_date && l.maturity_date < asOf && (prinBal > 0 || schedIntRemaining > 0 || penBal > 0)) {
      maxDpd = Math.max(maxDpd, diffDays(asOf, l.maturity_date));
    }

    const accruedInt = roundCents(Math.min(schedIntRemaining, earnedInterestUnpaid));
    const unearnedInt = roundCents(Math.max(0, schedIntRemaining - accruedInt));
    totalAccruedInterest = roundCents(totalAccruedInterest + accruedInt);
    totalUnearnedInterest = roundCents(totalUnearnedInterest + unearnedInt);

    // IFRS 9 Amortised Cost EAD excludes unearned future interest
    const eadTotal = roundCents(prinBal + accruedInt + penBal);
    if (eadTotal <= 0) continue;

    let stage: 'Stage 1' | 'Stage 2' | 'Stage 3' = 'Stage 1';
    let stageLabel = 'Stage 1 (Current)';
    let pdPct = cfg.stage1_pd_pct;
    if (maxDpd >= cfg.stage3_dpd) {
      stage = 'Stage 3';
      stageLabel = 'Stage 3 (Credit-Impaired)';
      pdPct = cfg.stage3_pd_pct;
    } else if (maxDpd >= cfg.stage2_dpd) {
      stage = 'Stage 2';
      stageLabel = 'Stage 2 (SICR)';
      pdPct = cfg.stage2_pd_pct;
    } else if (maxDpd > 0) {
      stage = 'Stage 1';
      stageLabel = 'Stage 1 (Past Due)';
      pdPct = cfg.past_due_pd_pct;
    }

    const eclAmount = roundCents(eadTotal * (pdPct / 100) * (cfg.lgd_pct / 100));
    const netCarrying = roundCents(eadTotal - eclAmount);
    const c = clientMap.get(l.client_id);

    stageAgg[stage].loan_count += 1;
    stageAgg[stage].gross_ead = roundCents(stageAgg[stage].gross_ead + eadTotal);
    stageAgg[stage].ecl_allowance = roundCents(stageAgg[stage].ecl_allowance + eclAmount);

    rows.push({
      loan_id: l.id,
      loan_no: l.loan_no,
      client_no: c?.client_no || '',
      client_name: c ? `${c.first_name} ${c.last_name}` : '',
      disbursement_date: l.disbursement_date || '-',
      maturity_date: l.maturity_date || '-',
      location: c?.location || '',
      max_days_overdue: maxDpd,
      stage,
      stage_label: stageLabel,
      ead_principal: prinBal,
      ead_interest: accruedInt,
      ead_penalty: penBal,
      ead_total: eadTotal,
      pd_pct: pdPct,
      lgd_pct: cfg.lgd_pct,
      ecl_amount: eclAmount,
      net_carrying_amount: netCarrying,
    });
  }

  rows.sort((a, b) => b.max_days_overdue - a.max_days_overdue || b.ead_total - a.ead_total);

  const stageSummary = (['Stage 1', 'Stage 2', 'Stage 3'] as const).map((s) => {
    const a = stageAgg[s];
    return {
      stage: s,
      description:
        s === 'Stage 1'
          ? `12-Month ECL (0–${cfg.stage2_dpd - 1} DPD)`
          : s === 'Stage 2'
            ? `Lifetime ECL — SICR (${cfg.stage2_dpd}–${cfg.stage3_dpd - 1} DPD)`
            : `Lifetime ECL — Credit-Impaired (${cfg.stage3_dpd}+ DPD)`,
      pd_pct: s === 'Stage 1' ? cfg.stage1_pd_pct : s === 'Stage 2' ? cfg.stage2_pd_pct : cfg.stage3_pd_pct,
      lgd_pct: cfg.lgd_pct,
      loan_count: a.loan_count,
      gross_ead: a.gross_ead,
      ecl_allowance: a.ecl_allowance,
      net_carrying_amount: roundCents(a.gross_ead - a.ecl_allowance),
      coverage_pct: a.gross_ead > 0 ? Number(((a.ecl_allowance / a.gross_ead) * 100).toFixed(2)) : 0,
    };
  });

  const totalEad = roundCents(stageSummary.reduce((s, r) => s + r.gross_ead, 0));
  const totalEcl = roundCents(stageSummary.reduce((s, r) => s + r.ecl_allowance, 0));
  const totalNet = roundCents(totalEad - totalEcl);
  const postedAllowance = accounting.getAllowanceBalanceAsOf(asOf);
  const postedAccruedInterest = accounting.getInterestReceivableBalanceAsOf(asOf);

  return {
    as_of_date: asOf,
    config: cfg,
    posted_allowance: postedAllowance,
    provision_variance: roundCents(totalEcl - postedAllowance),
    accrued_interest: totalAccruedInterest,
    posted_accrued_interest: postedAccruedInterest,
    accrued_interest_variance: roundCents(totalAccruedInterest - postedAccruedInterest),
    unearned_interest_excluded: totalUnearnedInterest,
    posting_history: accounting.listIfrs9JournalHistory(),
    stage_summary: stageSummary,
    totals: {
      loan_count: rows.length,
      gross_ead: totalEad,
      ecl_allowance: totalEcl,
      net_carrying_amount: totalNet,
      coverage_pct: totalEad > 0 ? Number(((totalEcl / totalEad) * 100).toFixed(2)) : 0,
    },
    rows,
  };
}

export function monthEndIso(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return todayIso();
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}

export function runMonthlyEclAutoPostIfDue(): boolean {
  const cfg = getIfrs9Config();
  if (!cfg.auto_post_monthly) return false;
  const now = new Date();
  const prevMonthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  const prevMonthEndIso = prevMonthEnd.toISOString().slice(0, 10);
  const prevMonthKey = prevMonthEndIso.slice(0, 7);
  const ref = `IFRS9-ECL-${prevMonthKey}`;
  const alreadyPosted = store.journal_entries.some(
    (je) => je.source_type === 'ifrs9_ecl' && je.reference === ref
  );
  if (alreadyPosted) return false;
  const rep = ifrs9EclReport(prevMonthEndIso);
  const resInt = accounting.postMonthlyInterestAccrual(
    prevMonthEndIso,
    rep.accrued_interest,
    null,
    prevMonthKey
  );
  const resEcl = accounting.postIfrs9ProvisionAdjustment(
    prevMonthEndIso,
    rep.totals.ecl_allowance,
    null,
    prevMonthKey
  );
  return resInt.posted || resEcl.posted;
}


export function maturityProfileReport(asOfDate?: string) {
  const asOf = asOfDate || todayIso();
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  const bucketOrder = [
    'Past Maturity',
    '0-30 Days',
    '31-60 Days',
    '61-90 Days',
    '91-180 Days',
    '180+ Days',
  ];
  const bucketAgg = new Map<
    string,
    {
      bucket: string;
      loan_count: number;
      disbursed_principal: number;
      outstanding_principal: number;
      outstanding_interest: number;
      total_balance: number;
    }
  >();
  for (const b of bucketOrder) {
    bucketAgg.set(b, {
      bucket: b,
      loan_count: 0,
      disbursed_principal: 0,
      outstanding_principal: 0,
      outstanding_interest: 0,
      total_balance: 0,
    });
  }

  const rows: Array<{
    loan_id: number;
    loan_no: string;
    client_no: string;
    client_name: string;
    location: string;
    phone: string;
    disbursement_date: string;
    term_months: number;
    interest_rate: number;
    maturity_date: string;
    days_to_maturity: number | null;
    maturity_bucket: string;
    principal: number;
    outstanding_principal: number;
    outstanding_interest: number;
    outstanding_penalty: number;
    total_balance: number;
    status: string;
  }> = [];

  for (const l of store.loans) {
    if (!l.disbursement_date || l.disbursement_date > asOf) continue;
    if (l.status !== 'Active') continue;
    const bal = loanModel.outstandingBalance(l.id);
    if (bal.total <= 0) continue;
    const c = clientMap.get(l.client_id);
    const mat = loanModel.computeMaturityProfile(l.disbursement_date, l.maturity_date, l.status, asOf);
    const bKey = bucketAgg.has(mat.maturity_bucket) ? mat.maturity_bucket : '180+ Days';
    const agg = bucketAgg.get(bKey)!;
    agg.loan_count += 1;
    agg.disbursed_principal = roundCents(agg.disbursed_principal + l.principal);
    agg.outstanding_principal = roundCents(agg.outstanding_principal + bal.principal);
    agg.outstanding_interest = roundCents(agg.outstanding_interest + bal.interest);
    agg.total_balance = roundCents(agg.total_balance + bal.total);

    rows.push({
      loan_id: l.id,
      loan_no: l.loan_no,
      client_no: c?.client_no || '',
      client_name: c ? `${c.first_name} ${c.last_name}` : '',
      location: c?.location || '-',
      phone: c?.phone || '-',
      disbursement_date: l.disbursement_date,
      term_months: l.term_months,
      interest_rate: l.interest_rate,
      maturity_date: l.maturity_date || '-',
      days_to_maturity: mat.days_to_maturity,
      maturity_bucket: mat.maturity_bucket,
      principal: l.principal,
      outstanding_principal: bal.principal,
      outstanding_interest: bal.interest,
      outstanding_penalty: bal.penalty,
      total_balance: bal.total,
      status: l.status,
    });
  }

  rows.sort((a, b) => (a.maturity_date || '').localeCompare(b.maturity_date || ''));

  const totalBalance = roundCents(rows.reduce((s, r) => s + r.total_balance, 0));
  const totalPrincipal = roundCents(rows.reduce((s, r) => s + r.principal, 0));
  const totalOutPrincipal = roundCents(rows.reduce((s, r) => s + r.outstanding_principal, 0));
  const totalOutInterest = roundCents(rows.reduce((s, r) => s + r.outstanding_interest, 0));

  const bucket_summary = bucketOrder.map((b) => {
    const a = bucketAgg.get(b)!;
    return {
      ...a,
      share_pct: totalBalance > 0 ? Number(((a.total_balance / totalBalance) * 100).toFixed(1)) : 0,
    };
  });

  return {
    as_of_date: asOf,
    bucket_summary,
    rows,
    totals: {
      loan_count: rows.length,
      disbursed_principal: totalPrincipal,
      outstanding_principal: totalOutPrincipal,
      outstanding_interest: totalOutInterest,
      total_balance: totalBalance,
      past_maturity_balance: bucketAgg.get('Past Maturity')!.total_balance,
      maturing_30_balance: bucketAgg.get('0-30 Days')!.total_balance,
    },
  };
}
