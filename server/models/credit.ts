import { store } from '../store.js';
import { roundCents } from '../money.js';
import { clientPaymentBehavior } from './clients.js';
import { outstandingBalance } from './loans.js';

export interface CreditAnalysisInput {
  client_id?: number | null;
  national_id?: string;
  phone?: string;
  average_income?: number;
  requested_amount: number;
  term_months: number;
  interest_rate?: number;
  repayment_frequency?: 'weekly' | 'biweekly' | 'monthly';
}

export function analyzeCredit(input: CreditAnalysisInput) {
  const identityId = String(input.national_id || '').trim();
  const phone = String(input.phone || '').trim();
  const income = roundCents(input.average_income || 0);
  const principal = roundCents(input.requested_amount || 0);
  const term = Math.max(1, Math.trunc(input.term_months || 1));
  const frequency = input.repayment_frequency || 'monthly';
  const periodsPerMonth = frequency === 'weekly' ? 52 / 12 : frequency === 'biweekly' ? 26 / 12 : 1;
  const annualRate = Number(input.interest_rate || 0);
  const monthlyRate = annualRate / 100 / 12;
  const monthlyPrincipal = principal / term;
  const monthlyInterest = principal * monthlyRate;
  let estimatedMonthlyPayment = monthlyPrincipal + monthlyInterest;
  if (frequency === 'weekly') estimatedMonthlyPayment = (monthlyPrincipal + monthlyInterest) / periodsPerMonth;
  if (frequency === 'biweekly') estimatedMonthlyPayment = (monthlyPrincipal + monthlyInterest) / periodsPerMonth;

  const debtToIncomePct = income > 0
    ? Math.round((estimatedMonthlyPayment / income) * 100 * 10) / 10
    : 0;

  let score = 50;
  const factors: Array<{ label: string; impact: number; detail: string }> = [];

  if (income <= 0) {
    score -= 20;
    factors.push({ label: 'Income not verified', impact: -20, detail: 'Monthly income is missing or zero.' });
  } else if (debtToIncomePct <= 35) {
    score += 20;
    factors.push({ label: 'Affordability', impact: 20, detail: `Estimated repayment uses ${debtToIncomePct}% of monthly income.` });
  } else if (debtToIncomePct <= 50) {
    score -= 5;
    factors.push({ label: 'Affordability', impact: -5, detail: `Estimated repayment uses ${debtToIncomePct}% of monthly income.` });
  } else {
    score -= 25;
    factors.push({ label: 'Affordability risk', impact: -25, detail: `Estimated repayment uses ${debtToIncomePct}% of monthly income.` });
  }

  let behavior = null;
  let clientId = input.client_id || null;
  if (!clientId && identityId) {
    clientId = store.clients.find((client) => client.national_id === identityId || (phone && client.phone === phone))?.id || null;
  }
  if (clientId) {
    behavior = clientPaymentBehavior(clientId);
    const onTimeRate = behavior.summary.on_time_rate;
    if (onTimeRate !== null && onTimeRate >= 90) {
      score += 20;
      factors.push({ label: 'Strong repayment history', impact: 20, detail: `${onTimeRate}% of settled installments were paid on time.` });
    } else if (onTimeRate !== null && onTimeRate >= 70) {
      score += 5;
      factors.push({ label: 'Mixed repayment history', impact: 5, detail: `${onTimeRate}% of settled installments were paid on time.` });
    } else if (onTimeRate !== null) {
      score -= 20;
      factors.push({ label: 'Weak repayment history', impact: -20, detail: `${onTimeRate}% of settled installments were paid on time.` });
    }

    const overdue = store.loans
      .filter((loan) => loan.client_id === clientId)
      .reduce((sum, loan) => sum + outstandingBalance(loan.id).penalty, 0);
    if (overdue > 0) {
      score -= 15;
      factors.push({ label: 'Penalty exposure', impact: -15, detail: 'Existing penalties or overdue charges remain.' });
    }
  } else {
    factors.push({ label: 'New borrower', impact: 0, detail: 'No historical repayment record is available.' });
  }

  const duplicateMatches = store.clients.filter((client) =>
    (identityId && client.national_id === identityId) ||
    (phone && client.phone === phone)
  );
  if (duplicateMatches.length > 1) {
    score -= 10;
    factors.push({ label: 'Duplicate identity indicators', impact: -10, detail: 'National ID or phone matches more than one borrower.' });
  }

  score = Math.max(0, Math.min(100, score));
  const grade = score >= 75 ? 'Low Risk' : score >= 55 ? 'Moderate Risk' : 'High Risk';
  const recommendation = score >= 75
    ? 'Approve subject to normal verification'
    : score >= 55
      ? 'Manual review recommended'
      : 'Decline or require additional verification';

  return {
    score,
    grade,
    recommendation,
    estimated_monthly_payment: roundCents(estimatedMonthlyPayment),
    debt_to_income_pct: debtToIncomePct,
    factors,
    behavior: behavior?.summary || null,
    matched_client_ids: duplicateMatches.map((client) => client.id),
  };
}
