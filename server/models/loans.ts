import {
  store,
  Loan,
  RepaymentScheduleRow,
  InterestMethod,
  RatePeriod,
  RepaymentFrequency,
  nextId,
  nowIso,
  todayIso,
} from '../store.js';
import { roundCents, fmtCents } from '../money.js';
import * as accounting from './accounting.js';

export function generateLoanNo(isRollover = false): string {
  const prefix = isRollover ? 'RN' : 'LN';
  let maxNum = 0;
  for (const l of store.loans) {
    if (l.loan_no.startsWith(`${prefix}-`)) {
      const n = parseInt(l.loan_no.slice(3), 10);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    }
  }
  return `${prefix}-${String(maxNum + 1).padStart(5, '0')}`;
}

export function isNewClient(clientId: number): boolean {
  return !store.loans.some((l) => l.client_id === clientId);
}

function addMonths(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const totalMonthIndex = m - 1 + months;
  const year = y + Math.floor(totalMonthIndex / 12);
  const month = (totalMonthIndex % 12) + 1;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(d, maxDay);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addPeriod(dateStr: string, frequency: RepaymentFrequency, n = 1): string {
  if (frequency === 'weekly') return addDays(dateStr, 7 * n);
  if (frequency === 'biweekly') return addDays(dateStr, 14 * n);
  return addMonths(dateStr, n);
}

export function nextDueDate(disbursementDate: string, frequency: RepaymentFrequency): string {
  return addPeriod(disbursementDate, frequency, 1);
}

function monthlyRate(interestRate: number, ratePeriod: RatePeriod): number {
  const r = interestRate / 100.0;
  if (ratePeriod === 'year') return r / 12.0;
  return r; // 'month' or 'loan_term'
}

export interface ScheduleQuoteRow {
  installment_no: number;
  due_date: string;
  principal_due: number;
  interest_due: number;
  total_due: number;
  phase?: number;
}

export function buildSchedule(opts: {
  principal: number;
  interest_rate: number;
  interest_method: InterestMethod;
  rate_period: RatePeriod;
  term_months: number;
  first_due_date: string;
  frequency?: RepaymentFrequency;
  phase2_term_months?: number | null;
  phase2_frequency?: RepaymentFrequency | null;
}): ScheduleQuoteRow[] {
  const principal = roundCents(opts.principal);
  const rate = Number(opts.interest_rate);
  const method = opts.interest_method;
  const ratePeriod = opts.rate_period || 'month';
  const term = Math.max(1, Math.trunc(opts.term_months));
  const freq: RepaymentFrequency = opts.frequency || 'monthly';
  const start = opts.first_due_date;

  const schedule: ScheduleQuoteRow[] = [];

  if (method === 'flat') {
    let totalInterest = 0;
    if (ratePeriod === 'loan_term') {
      totalInterest = principal * (rate / 100.0);
    } else if (ratePeriod === 'year') {
      totalInterest = principal * (rate / 100.0) * (term / 12.0);
    } else {
      totalInterest = principal * (rate / 100.0) * term;
    }
    const pPerPeriod = roundCents(principal / term);
    const iPerPeriod = roundCents(totalInterest / term);
    let runningP = 0;
    let runningI = 0;
    for (let i = 1; i <= term; i++) {
      const dueDate = addPeriod(start, freq, i - 1);
      let p = pPerPeriod;
      let it = iPerPeriod;
      if (i === term) {
        p = roundCents(principal - runningP);
        it = roundCents(totalInterest - runningI);
      }
      runningP += p;
      runningI += it;
      schedule.push({
        installment_no: i,
        due_date: dueDate,
        principal_due: p,
        interest_due: it,
        total_due: roundCents(p + it),
      });
    }
  } else if (method === 'interest_only_balloon') {
    const monthlyR = rate / 100.0;
    const balance = principal;
    for (let i = 1; i <= term; i++) {
      const dueDate = addPeriod(start, freq, i - 1);
      const interestThis = roundCents(balance * monthlyR);
      const principalThis = i === term ? balance : 0;
      schedule.push({
        installment_no: i,
        due_date: dueDate,
        principal_due: roundCents(principalThis),
        interest_due: interestThis,
        total_due: roundCents(principalThis + interestThis),
      });
    }
  } else if (method === 'interest_only_then_flat') {
    const p2Term = opts.phase2_term_months;
    if (!p2Term || p2Term <= 0) {
      throw new Error('phase2_term_months is required for interest_only_then_flat loans');
    }
    const p2Freq: RepaymentFrequency = opts.phase2_frequency || freq;

    const p1TotalInterest = roundCents(principal * (rate / 100.0));
    const p1PerPeriod = roundCents(p1TotalInterest / term);
    let runningI1 = 0;
    for (let i = 1; i <= term; i++) {
      const dueDate = addPeriod(start, freq, i - 1);
      let it = p1PerPeriod;
      if (i === term) it = roundCents(p1TotalInterest - runningI1);
      runningI1 += it;
      schedule.push({
        installment_no: i,
        due_date: dueDate,
        principal_due: 0,
        interest_due: it,
        total_due: roundCents(it),
        phase: 1,
      });
    }

    const p2TotalInterest = roundCents(principal * (rate / 100.0));
    const p2PPerPeriod = roundCents(principal / p2Term);
    const p2IPerPeriod = roundCents(p2TotalInterest / p2Term);
    const p2Start = schedule[schedule.length - 1].due_date;
    let runningP2 = 0;
    let runningI2 = 0;
    for (let i = 1; i <= p2Term; i++) {
      const dueDate = addPeriod(p2Start, p2Freq, i);
      let p = p2PPerPeriod;
      let it = p2IPerPeriod;
      if (i === p2Term) {
        p = roundCents(principal - runningP2);
        it = roundCents(p2TotalInterest - runningI2);
      }
      runningP2 += p;
      runningI2 += it;
      schedule.push({
        installment_no: term + i,
        due_date: dueDate,
        principal_due: p,
        interest_due: it,
        total_due: roundCents(p + it),
        phase: 2,
      });
    }
  } else {
    // reducing_balance
    const r = monthlyRate(rate, ratePeriod);
    let emi = 0;
    if (r === 0) {
      emi = roundCents(principal / term);
    } else {
      const pow = Math.pow(1 + r, term);
      emi = (principal * r * pow) / (pow - 1);
    }
    let balance = principal;
    let runningP = 0;
    for (let i = 1; i <= term; i++) {
      const dueDate = addPeriod(start, freq, i - 1);
      const interestComp = roundCents(balance * r);
      let principalComp = roundCents(emi - interestComp);
      if (i === term) {
        principalComp = roundCents(principal - runningP);
      }
      balance = roundCents(balance - principalComp);
      runningP += principalComp;
      schedule.push({
        installment_no: i,
        due_date: dueDate,
        principal_due: principalComp,
        interest_due: interestComp,
        total_due: roundCents(principalComp + interestComp),
      });
    }
  }
  return schedule;
}

export function createLoan(data: Partial<Loan> & { client_id: number }, userId: number | null = null): number {
  const client = store.clients.find((c) => c.id === data.client_id);
  if (!client) throw new Error('Client not found.');
  const isRollover = Boolean(data.parent_loan_id);
  const loanNo = generateLoanNo(isRollover);
  const id = nextId('loans');

  store.loans.push({
    id,
    loan_no: loanNo,
    client_id: data.client_id,
    product_id: data.product_id ?? null,
    officer_id: data.officer_id ?? null,
    principal: roundCents(data.principal ?? 0),
    interest_rate: Number(data.interest_rate ?? 0),
    interest_method: data.interest_method || 'flat',
    rate_period: data.rate_period || 'month',
    term_months: Math.max(1, Math.trunc(Number(data.term_months ?? 1))),
    repayment_frequency: data.repayment_frequency || 'monthly',
    phase2_term_months: data.phase2_term_months ?? null,
    phase2_frequency: data.phase2_frequency ?? null,
    application_date: data.application_date || todayIso(),
    disbursement_date: data.disbursement_date ?? null,
    first_due_date: null,
    maturity_date: null,
    admin_fee: roundCents(data.admin_fee ?? 0),
    capitalized_interest: null,
    status: 'Pending',
    approval_status: 'Pending',
    approved_by: null,
    approved_at: null,
    parent_loan_id: data.parent_loan_id ?? null,
    purpose: data.purpose ?? null,
    collateral: data.collateral ?? null,
    created_by: userId,
    created_at: nowIso(),
  });
  return id;
}

export function setApprovalStatus(loanId: number, newStatus: 'Approved' | 'Declined', approvedBy: number | null = null) {
  const loan = store.loans.find((l) => l.id === loanId);
  if (!loan) throw new Error('Loan not found.');
  if (loan.approval_status !== 'Pending') {
    throw new Error(`Loan ${loan.loan_no} has already been ${loan.approval_status.toLowerCase()}.`);
  }
  loan.approval_status = newStatus;
  loan.approved_by = approvedBy;
  loan.approved_at = nowIso();
  if (newStatus === 'Declined') {
    loan.status = 'Rejected';
  }
}

export function updatePendingLoan(loanId: number, data: Partial<Loan>) {
  const loan = store.loans.find((l) => l.id === loanId);
  if (!loan) throw new Error('Loan not found.');
  if (loan.status !== 'Pending' || loan.approval_status !== 'Pending') {
    throw new Error('Only a loan that is still Pending approval can be edited.');
  }
  if (data.principal !== undefined) loan.principal = roundCents(data.principal);
  if (data.interest_rate !== undefined) loan.interest_rate = Number(data.interest_rate);
  if (data.interest_method !== undefined) loan.interest_method = data.interest_method;
  if (data.rate_period !== undefined) loan.rate_period = data.rate_period;
  if (data.term_months !== undefined) loan.term_months = Math.max(1, Math.trunc(Number(data.term_months)));
  if (data.repayment_frequency !== undefined) loan.repayment_frequency = data.repayment_frequency;
  if (data.admin_fee !== undefined) loan.admin_fee = roundCents(data.admin_fee);
  if (data.purpose !== undefined) loan.purpose = data.purpose;
  if (data.collateral !== undefined) loan.collateral = data.collateral;
  if (data.phase2_term_months !== undefined) loan.phase2_term_months = data.phase2_term_months;
  if (data.phase2_frequency !== undefined) loan.phase2_frequency = data.phase2_frequency;
}

export function deleteLoan(loanId: number) {
  const loan = store.loans.find((l) => l.id === loanId);
  if (!loan) throw new Error('Loan not found.');
  if (loan.status !== 'Pending') {
    throw new Error(
      `Cannot delete loan ${loan.loan_no} - it has already been disbursed/actioned (status=${loan.status}).`
    );
  }
  const rolloverRow = store.rollovers.find((r) => r.new_loan_id === loanId);
  if (rolloverRow) {
    if (rolloverRow.status === 'Pending') {
      throw new Error(
        `Cannot delete loan ${loan.loan_no} - it's a pending rollover request. Decline it from the Approvals tab instead.`
      );
    }
    throw new Error(
      `Cannot delete loan ${loan.loan_no} - it was created by a rollover. Use 'Reverse Rollover' instead.`
    );
  }
  store.repayment_schedule = store.repayment_schedule.filter((rs) => rs.loan_id !== loanId);
  store.fees = store.fees.filter((f) => f.loan_id !== loanId);
  store.loans = store.loans.filter((l) => l.id !== loanId);
}

export function getLoan(loanId: number) {
  const l = store.loans.find((x) => x.id === loanId);
  if (!l) return undefined;
  const c = store.clients.find((x) => x.id === l.client_id);
  const appFee = store.fees.find((f) => f.loan_id === l.id && f.fee_type === 'Application');
  return {
    ...l,
    first_name: c?.first_name || '',
    last_name: c?.last_name || '',
    client_no: c?.client_no || '',
    location: c?.location || '',
    phone: c?.phone || '',
    application_fee: appFee?.amount || 0,
  };
}

export function getLoanByNo(loanNo: string) {
  const s = loanNo.trim();
  const l = store.loans.find((x) => x.loan_no === s);
  return l ? getLoan(l.id) : undefined;
}

export function outstandingBalance(loanId: number) {
  let principal = 0;
  let interest = 0;
  let penalty = 0;
  for (const r of store.repayment_schedule) {
    if (r.loan_id !== loanId) continue;
    principal += (r.principal_due || 0) - (r.principal_paid || 0);
    interest += (r.interest_due || 0) - (r.interest_paid || 0);
    penalty += (r.penalty_charged || 0) - (r.penalty_paid || 0);
  }
  const p = roundCents(principal);
  const i = roundCents(interest);
  const pen = roundCents(penalty);
  return {
    principal: p,
    interest: i,
    penalty: pen,
    total: roundCents(p + i + pen),
  };
}

export function computeMaturityProfile(
  disbursementDate?: string | null,
  maturityDate?: string | null,
  status?: string,
  asOfDate = todayIso()
): { days_to_maturity: number | null; maturity_bucket: string } {
  if (!disbursementDate || !maturityDate) {
    return { days_to_maturity: null, maturity_bucket: 'Pending Disbursement' };
  }
  const toUtcMs = (iso: string) => {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return Date.UTC(y || 1970, (m || 1) - 1, d || 1);
  };
  const days = Math.round((toUtcMs(maturityDate) - toUtcMs(asOfDate)) / 86400000);
  if (status === 'Closed') return { days_to_maturity: days, maturity_bucket: 'Settled' };
  if (status === 'Written Off') return { days_to_maturity: days, maturity_bucket: 'Written Off' };
  if (days < 0) return { days_to_maturity: days, maturity_bucket: 'Past Maturity' };
  if (days <= 30) return { days_to_maturity: days, maturity_bucket: '0-30 Days' };
  if (days <= 60) return { days_to_maturity: days, maturity_bucket: '31-60 Days' };
  if (days <= 90) return { days_to_maturity: days, maturity_bucket: '61-90 Days' };
  if (days <= 180) return { days_to_maturity: days, maturity_bucket: '91-180 Days' };
  return { days_to_maturity: days, maturity_bucket: '180+ Days' };
}

export function listLoans(opts?: { status?: string; approval_status?: string; only_with_balance?: boolean }) {
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  return store.loans
    .filter((l) => {
      if (opts?.status && l.status !== opts.status) return false;
      if (opts?.approval_status && l.approval_status !== opts.approval_status) return false;
      if (opts?.only_with_balance && outstandingBalance(l.id).total <= 0) return false;
      return true;
    })
    .sort((a, b) => b.id - a.id)
    .map((l) => {
      const c = clientMap.get(l.client_id);
      const isDisbursed = Boolean(l.disbursement_date);
      const bal = isDisbursed ? outstandingBalance(l.id) : { principal: 0, interest: 0, penalty: 0, total: 0 };
      const appFee = store.fees.find((f) => f.loan_id === l.id && f.fee_type === 'Application');
      const sched = store.repayment_schedule.filter((rs) => rs.loan_id === l.id);
      const interestCharged = roundCents(sched.reduce((s, r) => s + (r.interest_due || 0), 0));
      const penaltiesCharged = roundCents(sched.reduce((s, r) => s + (r.penalty_charged || 0), 0));
      const repPaid = roundCents(
        store.repayments
          .filter((r) => r.loan_id === l.id)
          .reduce((s, r) => s + r.amount, 0)
      );
      const mat = computeMaturityProfile(l.disbursement_date, l.maturity_date, l.status);
      return {
        ...l,
        first_name: c?.first_name || '',
        last_name: c?.last_name || '',
        client_no: c?.client_no || '',
        location: c?.location || '',
        phone: c?.phone || '',
        disbursed_principal: isDisbursed ? l.principal : 0,
        interest_charged: interestCharged,
        fees_charged: penaltiesCharged,
        total_paid: repPaid,
        outstanding_balance: bal.total,
        application_fee: appFee?.amount || 0,
        days_to_maturity: mat.days_to_maturity,
        maturity_bucket: mat.maturity_bucket,
      };
    });
}

export function getSchedule(loanId: number): RepaymentScheduleRow[] {
  return store.repayment_schedule
    .filter((rs) => rs.loan_id === loanId)
    .sort((a, b) => a.installment_no - b.installment_no);
}

export function generateAmortisationSchedule(loanId: number) {
  const loan = store.loans.find((l) => l.id === loanId);
  if (!loan) throw new Error('Loan not found');
  if (!loan.disbursement_date) throw new Error('Loan not disbursed');

  store.repayment_schedule = store.repayment_schedule.filter((rs) => rs.loan_id !== loanId);
  const firstDue = nextDueDate(loan.disbursement_date, loan.repayment_frequency);
  loan.first_due_date = firstDue;

  const sched = buildSchedule({
    principal: loan.principal,
    interest_rate: loan.interest_rate,
    interest_method: loan.interest_method,
    rate_period: loan.rate_period || 'month',
    term_months: loan.term_months,
    first_due_date: firstDue,
    frequency: loan.repayment_frequency,
    phase2_term_months: loan.phase2_term_months,
    phase2_frequency: loan.phase2_frequency,
  });

  for (const row of sched) {
    store.repayment_schedule.push({
      id: nextId('repayment_schedule'),
      loan_id: loanId,
      installment_no: row.installment_no,
      due_date: row.due_date,
      principal_due: row.principal_due,
      interest_due: row.interest_due,
      total_due: row.total_due,
      principal_paid: 0,
      interest_paid: 0,
      penalty_charged: 0,
      penalty_paid: 0,
      status: 'Pending',
    });
  }

  if (sched.length > 0) {
    loan.maturity_date = sched[sched.length - 1].due_date;
  }
}

export function getAmortisationSchedule(loanId: number) {
  const sched = getSchedule(loanId);
  if (sched.length === 0) return [];
  const loan = store.loans.find((l) => l.id === loanId);
  if (!loan) return [];

  const totalP = sched.reduce((s, r) => s + r.principal_due, 0);
  const totalI = sched.reduce((s, r) => s + r.interest_due, 0);
  const totalPen = sched.reduce((s, r) => s + r.penalty_charged, 0);
  let opening = roundCents(totalP + totalI + totalPen);

  return sched.map((r) => {
    const received = roundCents(r.principal_paid + r.interest_paid + r.penalty_paid);
    const running = roundCents(opening - received);
    const item = {
      id: r.id,
      installment_no: r.installment_no,
      due_date: r.due_date,
      opening_balance: opening,
      principal_due: r.principal_due,
      interest_due: r.interest_due,
      total_due: r.total_due,
      principal_paid: r.principal_paid,
      interest_paid: r.interest_paid,
      penalty_charged: r.penalty_charged,
      penalty_paid: r.penalty_paid,
      received,
      running_balance: running,
      status: r.status,
    };
    opening = running;
    return item;
  });
}

export function recalculateInterestOnlyBalloonSchedule(loanId: number) {
  const loan = store.loans.find((l) => l.id === loanId);
  if (!loan || loan.interest_method !== 'interest_only_balloon') return;
  const rows = getSchedule(loanId);
  if (rows.length === 0) return;

  const monthlyR = loan.interest_rate / 100.0;
  const lastNo = rows[rows.length - 1].installment_no;
  let balance = loan.principal;

  for (const row of rows) {
    const isLast = row.installment_no === lastNo;
    if (row.status === 'Paid') {
      if (!isLast && roundCents(row.principal_paid) !== roundCents(row.principal_due)) {
        row.principal_due = roundCents(row.principal_paid);
        row.total_due = roundCents(row.principal_due + row.interest_due);
      }
      balance -= row.principal_paid;
      continue;
    }

    const principalDue = isLast ? roundCents(balance) : roundCents(row.principal_paid);
    let interestDue = roundCents((balance - row.principal_paid) * monthlyR);
    interestDue = Math.max(interestDue, row.interest_paid);
    const totalDue = roundCents(principalDue + interestDue);

    row.principal_due = principalDue;
    row.interest_due = interestDue;
    row.total_due = totalDue;
    if (totalDue <= 0 && row.interest_paid >= interestDue) {
      row.status = 'Paid';
    }
    balance -= row.principal_paid;
  }
}

export function closeLoanIfSettled(loanId: number): boolean {
  const bal = outstandingBalance(loanId);
  const loan = store.loans.find((l) => l.id === loanId);
  if (loan && bal.total <= 0 && loan.status === 'Active') {
    loan.status = 'Closed';
    return true;
  }
  return false;
}

export function chargeFee(opts: {
  loan_id: number;
  fee_type: 'Admin' | 'Penalty' | 'Application' | 'Rollover' | 'Other';
  amount: number;
  description?: string | null;
  date_charged?: string;
  mark_paid?: boolean;
  user_id?: number | null;
}): number {
  const id = nextId('fees');
  const fee = {
    id,
    loan_id: opts.loan_id,
    fee_type: opts.fee_type,
    amount: roundCents(opts.amount),
    date_charged: opts.date_charged || todayIso(),
    description: opts.description ?? null,
    status: opts.mark_paid ? ('Paid' as const) : ('Unpaid' as const),
    created_at: nowIso(),
  };
  store.fees.push(fee);
  if (opts.mark_paid) {
    accounting.postFeePaid(fee, opts.user_id ?? null);
  }
  return id;
}

export function updateApplicationFeeAndJournal(
  loanId: number,
  newAmount: number,
  dateCharged?: string,
  userId: number | null = null
) {
  const fee = store.fees.find((f) => f.loan_id === loanId && f.fee_type === 'Application');
  const amt = roundCents(newAmount);
  if (!fee) {
    if (amt > 0) {
      chargeFee({
        loan_id: loanId,
        fee_type: 'Application',
        amount: amt,
        description: 'Application fee (added during loan edit)',
        date_charged: dateCharged || todayIso(),
        mark_paid: true,
        user_id: userId,
      });
    }
    return;
  }
  const changed = fee.amount !== amt || (dateCharged && fee.date_charged !== dateCharged);
  if (!changed) return;
  fee.amount = amt;
  if (dateCharged) fee.date_charged = dateCharged;
  accounting.reverseJournalEntriesBySource('fee', fee.id, userId);
  if (amt > 0) {
    accounting.postFeePaid(fee, userId);
  }
}

export function disburseLoan(opts: {
  loan_id: number;
  amount: number;
  disbursement_date: string;
  method: 'Cash' | 'Bank Transfer' | 'Mobile Money' | 'Cheque' | 'Rollover';
  user_id?: number | null;
  reference?: string | null;
  notes?: string | null;
  is_rollover?: boolean;
}): number {
  const loan = store.loans.find((l) => l.id === opts.loan_id);
  if (!loan) throw new Error('Loan not found');
  if (loan.status !== 'Pending') throw new Error('Only pending loans can be disbursed');
  if (loan.approval_status !== 'Approved') throw new Error('Loan must be approved before disbursement');

  const method = opts.is_rollover ? 'Rollover' : opts.method;
  const disbId = nextId('disbursements');
  const disb = {
    id: disbId,
    loan_id: opts.loan_id,
    amount: roundCents(opts.amount),
    disbursement_date: opts.disbursement_date,
    method,
    reference: opts.reference || `DISB-${String(opts.loan_id).padStart(6, '0')}`,
    disbursed_by: opts.user_id ?? null,
    notes: opts.notes ?? null,
    created_at: nowIso(),
  };
  store.disbursements.push(disb);

  if (!opts.is_rollover) {
    accounting.postDisbursement(disb, opts.user_id ?? null);
  }

  loan.disbursement_date = opts.disbursement_date;
  generateAmortisationSchedule(opts.loan_id);

  const sched = getAmortisationSchedule(opts.loan_id);
  loan.capitalized_interest = roundCents(sched.reduce((s, r) => s + r.interest_due, 0));

  if ((loan.admin_fee || 0) > 0) {
    chargeFee({
      loan_id: opts.loan_id,
      fee_type: 'Admin',
      amount: loan.admin_fee,
      description: 'Admin fee',
      date_charged: opts.disbursement_date,
      mark_paid: true,
      user_id: opts.user_id ?? null,
    });
  }

  loan.status = 'Active';
  return disbId;
}

export function listDisbursements(opts?: { date_from?: string; date_to?: string; search?: string }) {
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  const s = (opts?.search || '').trim().toLowerCase();

  return store.disbursements
    .filter((d) => {
      if (opts?.date_from && d.disbursement_date < opts.date_from) return false;
      if (opts?.date_to && d.disbursement_date > opts.date_to) return false;
      const loan = loanMap.get(d.loan_id);
      const client = loan ? clientMap.get(loan.client_id) : undefined;
      if (s) {
        const hay = `${loan?.loan_no || ''} ${client?.first_name || ''} ${client?.last_name || ''}`.toLowerCase();
        if (!hay.includes(s)) return false;
      }
      return true;
    })
    .sort((a, b) => (b.disbursement_date !== a.disbursement_date ? b.disbursement_date.localeCompare(a.disbursement_date) : b.id - a.id))
    .map((d) => {
      const loan = loanMap.get(d.loan_id);
      const client = loan ? clientMap.get(loan.client_id) : undefined;
      return {
        ...d,
        loan_no: loan?.loan_no || '',
        first_name: client?.first_name || '',
        last_name: client?.last_name || '',
        client_no: client?.client_no || '',
        location: client?.location || '',
      };
    });
}

// ---------------------------------------------------------------------
// Repayments Waterfall & Schedule Replay
// ---------------------------------------------------------------------

function allocateStandard(loanId: number, amount: number) {
  let remaining = roundCents(amount);
  let principalPaid = 0;
  let interestPaid = 0;
  let penaltyPaid = 0;

  const installments = store.repayment_schedule
    .filter((rs) => rs.loan_id === loanId && rs.status !== 'Paid')
    .sort((a, b) => (a.due_date !== b.due_date ? a.due_date.localeCompare(b.due_date) : a.installment_no - b.installment_no));

  for (const inst of installments) {
    if (remaining <= 0) break;
    const penOwed = roundCents(inst.penalty_charged - inst.penalty_paid);
    const intOwed = roundCents(inst.interest_due - inst.interest_paid);
    const prinOwed = roundCents(inst.principal_due - inst.principal_paid);

    const payPen = Math.min(remaining, Math.max(0, penOwed));
    remaining = roundCents(remaining - payPen);
    const payInt = remaining > 0 ? Math.min(remaining, Math.max(0, intOwed)) : 0;
    remaining = roundCents(remaining - payInt);
    const payPrin = remaining > 0 ? Math.min(remaining, Math.max(0, prinOwed)) : 0;
    remaining = roundCents(remaining - payPrin);

    inst.penalty_paid = roundCents(inst.penalty_paid + payPen);
    inst.interest_paid = roundCents(inst.interest_paid + payInt);
    inst.principal_paid = roundCents(inst.principal_paid + payPrin);

    const fullyPaid =
      inst.principal_paid >= inst.principal_due &&
      inst.interest_paid >= inst.interest_due &&
      inst.penalty_paid >= inst.penalty_charged;
    if (fullyPaid) {
      inst.status = 'Paid';
    } else if (payPen + payInt + payPrin > 0) {
      inst.status = 'PartiallyPaid';
    }

    principalPaid += payPrin;
    interestPaid += payInt;
    penaltyPaid += payPen;
  }

  return { principalPaid, interestPaid, penaltyPaid, remaining };
}

function allocateInterestOnlyBalloon(loanId: number, amount: number, paymentDate?: string) {
  const pDate = paymentDate || todayIso();
  let remaining = roundCents(amount);
  let principalPaid = 0;
  let interestPaid = 0;
  let penaltyPaid = 0;

  const installments = store.repayment_schedule
    .filter((rs) => rs.loan_id === loanId && rs.status !== 'Paid')
    .sort((a, b) => a.installment_no - b.installment_no);
  if (installments.length === 0) return { principalPaid, interestPaid, penaltyPaid, remaining };
  const lastNo = installments[installments.length - 1].installment_no;

  const applyRow = (inst: RepaymentScheduleRow, payPen: number, payInt: number, payPrin: number) => {
    inst.penalty_paid = roundCents(inst.penalty_paid + payPen);
    inst.interest_paid = roundCents(inst.interest_paid + payInt);
    inst.principal_paid = roundCents(inst.principal_paid + payPrin);
    const fullyPaid =
      inst.principal_paid >= inst.principal_due &&
      inst.interest_paid >= inst.interest_due &&
      inst.penalty_paid >= inst.penalty_charged;
    if (fullyPaid) inst.status = 'Paid';
    else if (payPen + payInt + payPrin > 0) inst.status = 'PartiallyPaid';
    principalPaid += payPrin;
    interestPaid += payInt;
    penaltyPaid += payPen;
  };

  for (let idx = 0; idx < installments.length; idx++) {
    if (remaining <= 0) break;
    const inst = installments[idx];
    const isLast = inst.installment_no === lastNo;
    const isDue =
      idx === 0 ||
      inst.status === 'Overdue' ||
      inst.status === 'PartiallyPaid' ||
      inst.due_date <= pDate;
    if (!isDue) break;

    const penOwed = roundCents(inst.penalty_charged - inst.penalty_paid);
    const intOwed = roundCents(inst.interest_due - inst.interest_paid);

    const payPen = Math.min(remaining, Math.max(0, penOwed));
    remaining = roundCents(remaining - payPen);
    const payInt = remaining > 0 ? Math.min(remaining, Math.max(0, intOwed)) : 0;
    remaining = roundCents(remaining - payInt);

    let payPrin = 0;
    if (isLast && remaining > 0) {
      const prinOwed = roundCents(inst.principal_due - inst.principal_paid);
      payPrin = Math.min(remaining, Math.max(0, prinOwed));
      remaining = roundCents(remaining - payPrin);
    }

    applyRow(inst, payPen, payInt, payPrin);
  }

  if (remaining > 0) {
    const inst = store.repayment_schedule
      .filter((rs) => rs.loan_id === loanId && rs.status !== 'Paid')
      .sort((a, b) => a.installment_no - b.installment_no)[0];
    if (inst) {
      const isLast = inst.installment_no === lastNo;
      let payPrin = 0;
      if (isLast) {
        const prinOwed = roundCents(inst.principal_due - inst.principal_paid);
        payPrin = Math.min(remaining, Math.max(0, prinOwed));
      } else {
        const outPrin = outstandingBalance(loanId).principal;
        payPrin = Math.min(remaining, Math.max(0, outPrin));
      }
      remaining = roundCents(remaining - payPrin);
      applyRow(inst, 0, 0, payPrin);
    }
  }

  return { principalPaid, interestPaid, penaltyPaid, remaining };
}

export function allocatePayment(
  loanId: number,
  amount: number,
  interestMethod: InterestMethod,
  paymentDate?: string
) {
  if (interestMethod === 'interest_only_balloon') {
    return allocateInterestOnlyBalloon(loanId, amount, paymentDate);
  }
  return allocateStandard(loanId, amount);
}

export function recomputeLoanRepayments(loanId: number, userId: number | null = null) {
  const loan = store.loans.find((l) => l.id === loanId);
  if (!loan) return;

  if (loan.interest_method === 'interest_only_balloon') {
    generateAmortisationSchedule(loanId);
  } else {
    const today = todayIso();
    for (const rs of store.repayment_schedule) {
      if (rs.loan_id === loanId) {
        rs.principal_paid = 0;
        rs.interest_paid = 0;
        rs.penalty_paid = 0;
        rs.status = rs.due_date < today ? 'Overdue' : 'Pending';
      }
    }
  }

  const reps = store.repayments
    .filter((r) => r.loan_id === loanId)
    .sort((a, b) => (a.payment_date !== b.payment_date ? a.payment_date.localeCompare(b.payment_date) : a.id - b.id));

  for (const rep of reps) {
    accounting.reverseJournalEntriesBySource('repayment', rep.id, userId);
    const alloc = allocatePayment(loanId, rep.amount, loan.interest_method, rep.payment_date);
    if (loan.interest_method === 'interest_only_balloon') {
      recalculateInterestOnlyBalloonSchedule(loanId);
    }
    rep.principal_paid = roundCents(alloc.principalPaid);
    rep.interest_paid = roundCents(alloc.interestPaid);
    rep.penalty_paid = roundCents(alloc.penaltyPaid);
    accounting.postRepayment(rep, userId);
  }

  const bal = outstandingBalance(loanId);
  if (bal.total <= 0 && loan.status === 'Active') {
    loan.status = 'Closed';
  } else if (bal.total > 0 && loan.status === 'Closed') {
    loan.status = 'Active';
  }
}

export function rebuildScheduleAndReapplyRepayments(
  loanId: number,
  newData: Partial<Loan> & { application_fee?: number },
  userId: number | null = null
) {
  const loan = store.loans.find((l) => l.id === loanId);
  if (!loan) throw new Error('Loan not found');

  const hadPrincipalOrDateChange =
    (newData.principal !== undefined && roundCents(newData.principal) !== loan.principal) ||
    (newData.disbursement_date !== undefined && newData.disbursement_date !== loan.disbursement_date);

  if (newData.principal !== undefined) loan.principal = roundCents(newData.principal);
  if (newData.interest_rate !== undefined) loan.interest_rate = Number(newData.interest_rate);
  if (newData.interest_method !== undefined) loan.interest_method = newData.interest_method;
  if (newData.rate_period !== undefined) loan.rate_period = newData.rate_period;
  if (newData.term_months !== undefined) loan.term_months = Math.max(1, Math.trunc(Number(newData.term_months)));
  if (newData.repayment_frequency !== undefined) loan.repayment_frequency = newData.repayment_frequency;
  if (newData.admin_fee !== undefined) loan.admin_fee = roundCents(newData.admin_fee);
  if (newData.disbursement_date !== undefined) loan.disbursement_date = newData.disbursement_date;
  if (newData.phase2_term_months !== undefined) loan.phase2_term_months = newData.phase2_term_months;
  if (newData.phase2_frequency !== undefined) loan.phase2_frequency = newData.phase2_frequency;
  if (newData.purpose !== undefined) loan.purpose = newData.purpose;
  if (newData.collateral !== undefined) loan.collateral = newData.collateral;

  if (hadPrincipalOrDateChange) {
    const disb = store.disbursements.find((d) => d.loan_id === loanId);
    if (disb) {
      disb.amount = loan.principal;
      disb.disbursement_date = loan.disbursement_date || disb.disbursement_date;
      accounting.reverseJournalEntriesBySource('disbursement', disb.id, userId);
      if (disb.method !== 'Rollover' && !loan.parent_loan_id) {
        accounting.postDisbursement(disb, userId);
      }
    }
  }

  if (newData.application_fee !== undefined) {
    updateApplicationFeeAndJournal(loanId, newData.application_fee, loan.disbursement_date || undefined, userId);
  }

  // Also sync admin fee journal if admin_fee was updated
  if (newData.admin_fee !== undefined) {
    const adminFeeRow = store.fees.find((f) => f.loan_id === loanId && f.fee_type === 'Admin');
    if (adminFeeRow && adminFeeRow.amount !== loan.admin_fee) {
      adminFeeRow.amount = loan.admin_fee;
      accounting.reverseJournalEntriesBySource('fee', adminFeeRow.id, userId);
      if (loan.admin_fee > 0) accounting.postFeePaid(adminFeeRow, userId);
    }
  }

  recomputeLoanRepayments(loanId, userId);
  const fresh = getAmortisationSchedule(loanId);
  loan.capitalized_interest = roundCents(fresh.reduce((s, r) => s + r.interest_due, 0));
}

export function recordRepayment(opts: {
  loan_id: number;
  amount: number;
  payment_date?: string;
  method?: 'Cash' | 'Bank Transfer' | 'Mobile Money' | 'Cheque';
  reference?: string | null;
  notes?: string | null;
  user_id?: number | null;
}): number {
  const loan = store.loans.find((l) => l.id === opts.loan_id);
  if (!loan) throw new Error('Loan not found.');
  const amount = roundCents(opts.amount);
  if (amount <= 0) throw new Error('Amount must be positive.');
  const paymentDate = opts.payment_date || todayIso();

  const alloc = allocatePayment(opts.loan_id, amount, loan.interest_method, paymentDate);
  let remaining = alloc.remaining;

  if (loan.interest_method === 'interest_only_balloon') {
    recalculateInterestOnlyBalloonSchedule(opts.loan_id);
  }

  let adminFeePaid = 0;
  let rolloverFeePaid = 0;
  if (remaining > 0) {
    const unpaidFees = store.fees
      .filter(
        (f) =>
          f.loan_id === opts.loan_id &&
          (f.fee_type === 'Admin' || f.fee_type === 'Rollover') &&
          f.status === 'Unpaid'
      )
      .sort((a, b) => (a.date_charged !== b.date_charged ? a.date_charged.localeCompare(b.date_charged) : a.id - b.id));

    for (const fee of unpaidFees) {
      if (remaining <= 0) break;
      const pay = Math.min(remaining, fee.amount);
      fee.status = 'Paid';
      if (fee.fee_type === 'Admin') adminFeePaid += pay;
      else rolloverFeePaid += pay;
      remaining = roundCents(remaining - pay);
    }
  }

  const finalNotes =
    remaining <= 0
      ? opts.notes ?? null
      : `${opts.notes || ''} (Unapplied overpayment: ${fmtCents(remaining)})`.trim();

  const id = nextId('repayments');
  const rep = {
    id,
    loan_id: opts.loan_id,
    payment_date: paymentDate,
    amount,
    principal_paid: roundCents(alloc.principalPaid),
    interest_paid: roundCents(alloc.interestPaid),
    penalty_paid: roundCents(alloc.penaltyPaid),
    admin_fee_paid: roundCents(adminFeePaid),
    rollover_fee_paid: roundCents(rolloverFeePaid),
    method: opts.method || 'Cash',
    reference: opts.reference ?? null,
    received_by: opts.user_id ?? null,
    notes: finalNotes,
    created_at: nowIso(),
  };
  store.repayments.push(rep);
  accounting.postRepayment(rep, opts.user_id ?? null);
  closeLoanIfSettled(opts.loan_id);
  return id;
}

export function updateRepayment(
  repaymentId: number,
  updates: {
    amount?: number;
    payment_date?: string;
    method?: 'Cash' | 'Bank Transfer' | 'Mobile Money' | 'Cheque';
    reference?: string | null;
    notes?: string | null;
  },
  userId: number | null = null
) {
  const rep = store.repayments.find((r) => r.id === repaymentId);
  if (!rep) throw new Error('Repayment not found.');
  if (updates.amount !== undefined) {
    const a = roundCents(updates.amount);
    if (a <= 0) throw new Error('Amount must be positive.');
    rep.amount = a;
  }
  if (updates.payment_date !== undefined) rep.payment_date = updates.payment_date;
  if (updates.method !== undefined) rep.method = updates.method;
  if (updates.reference !== undefined) rep.reference = updates.reference;
  if (updates.notes !== undefined) rep.notes = updates.notes;

  recomputeLoanRepayments(rep.loan_id, userId);
}

export function deleteRepayment(repaymentId: number, userId: number | null = null) {
  const rep = store.repayments.find((r) => r.id === repaymentId);
  if (!rep) throw new Error('Repayment not found.');
  const loanId = rep.loan_id;
  accounting.reverseJournalEntriesBySource('repayment', repaymentId, userId);
  store.repayments = store.repayments.filter((r) => r.id !== repaymentId);
  recomputeLoanRepayments(loanId, userId);
}

export function listRepayments(opts?: { loan_id?: number; date_from?: string; date_to?: string }) {
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  return store.repayments
    .filter((r) => {
      if (opts?.loan_id && r.loan_id !== opts.loan_id) return false;
      if (opts?.date_from && r.payment_date < opts.date_from) return false;
      if (opts?.date_to && r.payment_date > opts.date_to) return false;
      return true;
    })
    .sort((a, b) => (b.payment_date !== a.payment_date ? b.payment_date.localeCompare(a.payment_date) : b.id - a.id))
    .map((r) => {
      const loan = loanMap.get(r.loan_id);
      const client = loan ? clientMap.get(loan.client_id) : undefined;
      return {
        ...r,
        loan_no: loan?.loan_no || '',
        first_name: client?.first_name || '',
        last_name: client?.last_name || '',
        client_no: client?.client_no || '',
      };
    });
}

export function listFees(opts?: { loan_id?: number; fee_type?: string; status?: string }) {
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  return store.fees
    .filter((f) => {
      if (opts?.loan_id && f.loan_id !== opts.loan_id) return false;
      if (opts?.fee_type && f.fee_type !== opts.fee_type) return false;
      if (opts?.status && f.status !== opts.status) return false;
      return true;
    })
    .sort((a, b) => b.date_charged.localeCompare(a.date_charged))
    .map((f) => {
      const loan = loanMap.get(f.loan_id);
      const client = loan ? clientMap.get(loan.client_id) : undefined;
      return {
        ...f,
        loan_no: loan?.loan_no || '',
        first_name: client?.first_name || '',
        last_name: client?.last_name || '',
      };
    });
}

export function chargeManualPenalty(
  loanId: number,
  amount: number,
  installmentNo?: number | null
): number {
  const amt = roundCents(amount);
  if (amt <= 0) throw new Error('Penalty amount must be positive.');
  let inst: RepaymentScheduleRow | undefined;
  if (installmentNo != null) {
    inst = store.repayment_schedule.find(
      (rs) => rs.loan_id === loanId && rs.installment_no === installmentNo
    );
  } else {
    inst = store.repayment_schedule
      .filter((rs) => rs.loan_id === loanId && rs.status !== 'Paid')
      .sort((a, b) => (a.due_date !== b.due_date ? a.due_date.localeCompare(b.due_date) : a.installment_no - b.installment_no))[0];
  }
  if (!inst) throw new Error('No open installment found on this loan to charge a penalty against.');
  inst.penalty_charged = roundCents(inst.penalty_charged + amt);
  if (inst.status !== 'Paid') inst.status = 'Overdue';
  return inst.id;
}

export function editPenalty(installmentId: number, newAmount: number) {
  const amt = roundCents(newAmount);
  if (amt < 0) throw new Error("Penalty amount can't be negative.");
  const inst = store.repayment_schedule.find((rs) => rs.id === installmentId);
  if (!inst) throw new Error('Installment not found.');
  if (amt < inst.penalty_paid) {
    throw new Error(
      `Can't set the penalty below ${fmtCents(inst.penalty_paid)} - that much has already been paid against it.`
    );
  }
  inst.penalty_charged = amt;
  if (
    inst.principal_paid >= inst.principal_due &&
    inst.interest_paid >= inst.interest_due &&
    inst.penalty_paid >= amt
  ) {
    inst.status = 'Paid';
  } else if (inst.principal_paid || inst.interest_paid || inst.penalty_paid) {
    inst.status = 'PartiallyPaid';
  } else {
    inst.status = todayIso() > inst.due_date ? 'Overdue' : 'Pending';
  }
}

export function listPenalizedInstallments(loanId: number) {
  return store.repayment_schedule
    .filter((rs) => rs.loan_id === loanId && rs.penalty_charged > 0)
    .sort((a, b) => (a.due_date !== b.due_date ? a.due_date.localeCompare(b.due_date) : a.installment_no - b.installment_no));
}

export function loanStatementLedger(loanId: number) {
  const loan = getLoan(loanId);
  if (!loan) return { loan: null, rows: [] };
  const schedule = getSchedule(loanId);
  const payments = listRepayments({ loan_id: loanId });

  interface Ev {
    sortDate: string;
    sortOrder: number;
    sortSeq: number;
    date: string;
    description: string;
    charge: number;
    payment: number;
  }
  const events: Ev[] = [];
  if (loan.disbursement_date) {
    events.push({
      sortDate: loan.disbursement_date,
      sortOrder: 0,
      sortSeq: 0,
      date: loan.disbursement_date,
      description: 'Loan Disbursed (Opening Balance)',
      charge: loan.principal,
      payment: 0,
    });
  }
  for (const s of schedule) {
    if (s.interest_due) {
      events.push({
        sortDate: s.due_date,
        sortOrder: 1,
        sortSeq: s.installment_no,
        date: s.due_date,
        description: `Installment ${s.installment_no} Interest Due`,
        charge: s.interest_due,
        payment: 0,
      });
    }
    if (s.penalty_charged) {
      events.push({
        sortDate: s.due_date,
        sortOrder: 2,
        sortSeq: s.installment_no,
        date: s.due_date,
        description: `Installment ${s.installment_no} Penalty Charged`,
        charge: s.penalty_charged,
        payment: 0,
      });
    }
  }
  for (const p of payments) {
    events.push({
      sortDate: p.payment_date,
      sortOrder: 3,
      sortSeq: p.id,
      date: p.payment_date,
      description: `Payment Received (${p.method})`,
      charge: 0,
      payment: p.amount,
    });
  }

  events.sort((a, b) => {
    if (a.sortDate !== b.sortDate) return a.sortDate.localeCompare(b.sortDate);
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.sortSeq - b.sortSeq;
  });

  let balance = 0;
  const rows = events.map((e) => {
    balance = roundCents(balance + e.charge - e.payment);
    return {
      date: e.date,
      description: e.description,
      charge: roundCents(e.charge),
      payment: roundCents(e.payment),
      balance,
    };
  });
  return { loan, rows };
}

export function earlyPayoffQuote(loanId: number, asOfDate?: string) {
  const loan = store.loans.find((l) => l.id === loanId);
  if (!loan) throw new Error('Loan not found.');
  const asOf = asOfDate || todayIso();
  const bal = outstandingBalance(loanId);
  const sched = store.repayment_schedule
    .filter((s) => s.loan_id === loanId)
    .sort((a, b) => a.installment_no - b.installment_no);

  let accruedInterestRemaining = 0;
  let futureInterestRemaining = 0;
  for (const row of sched) {
    const intRem = Math.max(0, roundCents((row.interest_due || 0) - (row.interest_paid || 0)));
    if (intRem <= 0) continue;
    if (row.due_date <= asOf) {
      accruedInterestRemaining += intRem;
    } else {
      futureInterestRemaining += intRem;
    }
  }

  // Standard microfinance early settlement waives 50% of unearned future installments' interest
  const interestRebate = roundCents(futureInterestRemaining * 0.5);
  const netInterestDue = roundCents(accruedInterestRemaining + (futureInterestRemaining - interestRebate));
  const settlementAmount = roundCents(bal.principal + netInterestDue + bal.penalty);

  return {
    loan_id: loan.id,
    loan_no: loan.loan_no,
    as_of_date: asOf,
    principal_remaining: bal.principal,
    total_scheduled_interest_remaining: bal.interest,
    accrued_interest_due: accruedInterestRemaining,
    unearned_interest_rebate: interestRebate,
    net_interest_due: netInterestDue,
    penalty_remaining: bal.penalty,
    standard_payoff_total: bal.total,
    early_settlement_total: settlementAmount,
    savings_amount: roundCents(bal.total - settlementAmount),
  };
}

