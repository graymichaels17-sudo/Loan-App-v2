import {
  store,
  ApprovalAction,
  ApprovalRequest,
  ComplianceAlert,
  nextId,
  nowIso,
  todayIso,
} from '../store.js';
import { roundCents } from '../money.js';

export function scanComplianceAlerts() {
  const seen = new Set(store.compliance_alerts.map((alert) =>
    `${alert.category}|${alert.entity_type}|${alert.entity_id}`
  ));
  const add = (alert: Omit<ComplianceAlert, 'id' | 'created_at' | 'reviewed_by' | 'reviewed_at' | 'review_notes'>) => {
    const key = `${alert.category}|${alert.entity_type}|${alert.entity_id}`;
    if (seen.has(key)) return;
    store.compliance_alerts.push({
      id: nextId('compliance_alerts'),
      created_at: nowIso(),
      reviewed_by: null,
      reviewed_at: null,
      review_notes: null,
      ...alert,
    });
    seen.add(key);
  };

  const identityMap = new Map<string, number[]>();
  for (const client of store.clients) {
    for (const value of [client.national_id, client.phone]) {
      if (!value) continue;
      const key = String(value).trim().toLowerCase();
      identityMap.set(key, [...(identityMap.get(key) || []), client.id]);
    }
  }
  for (const [identity, ids] of identityMap) {
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length < 2) continue;
    const client = store.clients.find((item) => item.id === uniqueIds[0]);
    add({
      severity: 'High',
      category: 'Duplicate Identity',
      entity_type: 'Client',
      entity_id: uniqueIds[0],
      entity_ref: client?.client_no || String(uniqueIds[0]),
      title: 'Duplicate borrower identity',
      detail: `National ID or phone "${identity}" matches ${uniqueIds.length} client records.`,
      status: 'Open',
    });
  }

  const guarantorMap = new Map<string, number[]>();
  for (const application of store.loan_applications) {
    const phone = application.guarantor_phone.trim();
    if (phone) {
      const key = phone.toLowerCase();
      guarantorMap.set(key, [...(guarantorMap.get(key) || []), application.id]);
    }
  }
  for (const [phone, applicationIds] of guarantorMap) {
    const uniqueIds = [...new Set(applicationIds)];
    if (uniqueIds.length < 2) continue;
    add({
      severity: 'High',
      category: 'Duplicate Guarantor',
      entity_type: 'Application',
      entity_id: uniqueIds[0],
      entity_ref: store.loan_applications.find((item) => item.id === uniqueIds[0])?.application_no || String(uniqueIds[0]),
      title: 'Guarantor appears across applications',
      detail: `Guarantor phone "${phone}" appears on ${uniqueIds.length} loan applications.`,
      status: 'Open',
    });
  }

  for (const application of store.loan_applications) {
    const recentCount = store.loan_applications.filter((item) =>
      item.national_id === application.national_id &&
      item.created_at.slice(0, 10) >= todayIso().slice(0, 7) &&
      item.status !== 'Declined'
    ).length;
    if (recentCount >= 3) {
      add({
        severity: 'Medium',
        category: 'Rapid Applications',
        entity_type: 'Application',
        entity_id: application.id,
        entity_ref: application.application_no,
        title: 'Rapid application activity',
        detail: `${recentCount} applications in the same month use National ID ${application.national_id}.`,
        status: 'Open',
      });
    }
  }

  for (const application of store.loan_applications) {
    const income = application.average_income;
    const paymentEstimate = application.requested_amount / Math.max(1, application.term_months);
    if (income > 0 && paymentEstimate / income > 0.5) {
      add({
        severity: 'Medium',
        category: 'Affordability',
        entity_type: 'Application',
        entity_id: application.id,
        entity_ref: application.application_no,
        title: 'Repayment capacity concern',
        detail: `Estimated principal payment exceeds 50% of stated monthly income.`,
        status: 'Open',
      });
    }
  }

  for (const client of store.clients) {
    const activeLoans = store.loans.filter((loan) => loan.client_id === client.id && loan.status === 'Active').length;
    if (activeLoans >= 4) {
      add({
        severity: 'Medium',
        category: 'Multiple Active Loans',
        entity_type: 'Client',
        entity_id: client.id,
        entity_ref: client.client_no,
        title: 'Multiple active loan exposures',
        detail: `Client has ${activeLoans} active loans.`,
        status: 'Open',
      });
    }
  }
  return store.compliance_alerts.slice().sort((a, b) => b.id - a.id);
}

export function createApprovalRequest(opts: {
  action: ApprovalAction;
  entity_type: string;
  entity_id: number;
  entity_ref: string;
  amount: number;
  summary: string;
  requested_by: number;
  payload?: Record<string, unknown>;
}) {
  const existing = store.approval_requests.find((request) =>
    request.status === 'Pending' &&
    request.action === opts.action &&
    request.entity_id === opts.entity_id
  );
  if (existing) return existing;
  const request: ApprovalRequest = {
    id: nextId('approval_requests'),
    action: opts.action,
    entity_type: opts.entity_type,
    entity_id: opts.entity_id,
    entity_ref: opts.entity_ref,
    amount: roundCents(opts.amount),
    summary: opts.summary,
    requested_by: opts.requested_by,
    requested_at: nowIso(),
    status: 'Pending',
    decided_by: null,
    decided_at: null,
    decision_notes: null,
    payload: opts.payload || {},
  };
  store.approval_requests.push(request);
  return request;
}

export function decideApprovalRequest(id: number, decision: 'Approved' | 'Rejected', decidedBy: number, notes?: string) {
  const request = store.approval_requests.find((item) => item.id === id);
  if (!request) throw new Error('Approval request not found.');
  if (request.status !== 'Pending') throw new Error('Approval request has already been decided.');
  if (request.requested_by === decidedBy) throw new Error('Maker-checker rule: the requester cannot approve their own action.');
  request.status = decision;
  request.decided_by = decidedBy;
  request.decided_at = nowIso();
  request.decision_notes = String(notes || '').trim() || null;
  return request;
}

export function isHighValueAction(action: ApprovalAction, amount: number) {
  if (store.company_details.maker_checker_enabled !== 'true') return false;
  const threshold = Number(store.company_details.maker_checker_threshold_cents || 500000);
  return amount >= threshold;
}
