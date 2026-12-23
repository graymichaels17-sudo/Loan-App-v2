import { store, Collateral, nextId, nextSequenceNumber, nowIso, todayIso } from '../store.js';
import { roundCents, round2 } from '../money.js';
import * as loanModel from './loans.js';

export function listCollaterals(opts?: { status?: string; client_id?: number; loan_id?: number; search?: string }) {
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const s = (opts?.search || '').trim().toLowerCase();

  return store.collaterals
    .filter((col) => {
      if (opts?.status && col.status !== opts.status) return false;
      if (opts?.client_id && col.client_id !== opts.client_id) return false;
      if (opts?.loan_id && col.loan_id !== opts.loan_id) return false;
      if (s) {
        const c = clientMap.get(col.client_id);
        const l = col.loan_id ? loanMap.get(col.loan_id) : undefined;
        const hay = `${col.collateral_no} ${col.description} ${col.serial_or_title_no || ''} ${c ? `${c.first_name} ${c.last_name}` : ''} ${l?.loan_no || ''}`.toLowerCase();
        if (!hay.includes(s)) return false;
      }
      return true;
    })
    .sort((a, b) => b.id - a.id)
    .map((col) => {
      const c = clientMap.get(col.client_id);
      const l = col.loan_id ? loanMap.get(col.loan_id) : undefined;
      const loanOutstanding = l ? loanModel.outstandingBalance(l.id).principal : 0;
      const ltv =
        col.appraised_value > 0 && loanOutstanding > 0
          ? round2((loanOutstanding / col.appraised_value) * 100)
          : 0;
      return {
        ...col,
        client_name: c ? `${c.first_name} ${c.last_name}` : 'Unknown',
        loan_no: l?.loan_no || null,
        loan_principal_outstanding: loanOutstanding,
        ltv_pct: ltv,
      };
    });
}

export function createCollateral(
  data: {
    client_id: number;
    loan_id?: number | null;
    collateral_type: Collateral['collateral_type'];
    description: string;
    appraised_value: number;
    valuation_date?: string;
    custodian?: string | null;
    serial_or_title_no?: string | null;
    notes?: string | null;
  },
  userId: number | null = null
) {
  const client = store.clients.find((c) => c.id === data.client_id);
  if (!client) throw new Error('Client not found.');
  const val = roundCents(data.appraised_value);
  if (val <= 0) throw new Error('Appraised value must be positive.');
  const desc = (data.description || '').trim();
  if (!desc) throw new Error('Collateral description is required.');

  const colNo = nextSequenceNumber(store.collaterals, 'collateral_no', 'COL', 5);
  const col: Collateral = {
    id: nextId('collaterals'),
    collateral_no: colNo,
    client_id: client.id,
    loan_id: data.loan_id ?? null,
    collateral_type: data.collateral_type || 'Other',
    description: desc,
    appraised_value: val,
    valuation_date: data.valuation_date || todayIso(),
    custodian: data.custodian ?? 'Head Office Vault',
    serial_or_title_no: data.serial_or_title_no ?? null,
    status: 'Held',
    notes: data.notes ?? null,
    created_by: userId,
    created_at: nowIso(),
  };
  store.collaterals.push(col);
  return listCollaterals().find((x) => x.id === col.id)!;
}

export function updateCollateralStatus(
  id: number,
  updates: { status?: Collateral['status']; appraised_value?: number; loan_id?: number | null; notes?: string }
) {
  const col = store.collaterals.find((x) => x.id === id);
  if (!col) throw new Error('Collateral record not found.');
  if (updates.status !== undefined) col.status = updates.status;
  if (updates.appraised_value !== undefined) col.appraised_value = roundCents(updates.appraised_value);
  if (updates.loan_id !== undefined) col.loan_id = updates.loan_id;
  if (updates.notes !== undefined) col.notes = updates.notes;
  return listCollaterals().find((x) => x.id === id)!;
}

export function collateralSummary() {
  const held = store.collaterals.filter((c) => c.status === 'Held');
  const totalHeldValue = held.reduce((s, c) => s + c.appraised_value, 0);
  const pledgedLoanIds = new Set(held.flatMap((collateral) => collateral.loan_id ? [collateral.loan_id] : []));
  const totalPledgedExposure = [...pledgedLoanIds].reduce((total, loanId) => {
    if (!store.loans.some((loan) => loan.id === loanId)) return total;
    return total + loanModel.outstandingBalance(loanId).principal;
  }, 0);
  const repossessed = store.collaterals.filter((c) => c.status === 'Repossessed');
  return {
    total_items: store.collaterals.length,
    held_count: held.length,
    total_held_value: totalHeldValue,
    total_pledged_exposure: totalPledgedExposure,
    repossessed_count: repossessed.length,
  };
}
