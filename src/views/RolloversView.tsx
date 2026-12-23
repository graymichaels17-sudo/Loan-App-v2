import React, { useEffect, useState } from 'react';
import { RefreshCw, RotateCcw } from 'lucide-react';
import { apiFetch, canPerm, fmtMoney, getActiveCurrency, PermissionMatrix, User } from '../lib/api';
import {
  ConfirmModal,
  DataTable,
  inputCls,
  labelCls,
  MoneyInput,
  SearchableSelect,
  StatusBadge,
} from '../components/ui/Common';

export function RolloversView({
  user,
  perms,
  onToast,
}: {
  user: User;
  perms: PermissionMatrix;
  onToast: (t: 'success' | 'error', m: string) => void;
}) {
  const canEdit = canPerm(perms, user.role, 'Rollovers', 'edit');
  const canDelete = canPerm(perms, user.role, 'Rollovers', 'delete');

  const [activeLoans, setActiveLoans] = useState<any[]>([]);
  const [completed, setCompleted] = useState<any[]>([]);
  const [pending, setPending] = useState<any[]>([]);

  const [loanId, setLoanId] = useState('');
  const [rate, setRate] = useState('10');
  const [term, setTerm] = useState('1');
  const [freq, setFreq] = useState<'weekly' | 'biweekly' | 'monthly'>('monthly');
  const [fee, setFee] = useState('0.00');
  const [reason, setReason] = useState('');
  const [reverseTarget, setReverseTarget] = useState<any | null>(null);

  const load = async () => {
    try {
      const [roRes, loanRes] = await Promise.all([
        apiFetch<{ completed: any[]; pending: any[] }>('/api/rollovers'),
        apiFetch<any[]>('/api/loans?status=Active'),
      ]);
      setCompleted(roRes.completed);
      setPending(roRes.pending);
      setActiveLoans(loanRes);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load rollovers.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const selectedLoan = activeLoans.find((l) => String(l.id) === String(loanId));

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loanId) return;
    try {
      const res = await apiFetch<any>('/api/rollovers', {
        method: 'POST',
        json: {
          original_loan_id: Number(loanId),
          interest_rate: Number(rate),
          term_months: Number(term),
          repayment_frequency: freq,
          rollover_fee: fee,
          reason,
        },
      });
      onToast(
        'success',
        `Rollover request submitted (${fmtMoney(res.rolled_balance)} rolled). Awaiting approval on Loans > Approvals.`
      );
      setLoanId('');
      setReason('');
      setFee('0.00');
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Rollover request failed.');
    }
  };

  const handleReverse = async () => {
    if (!reverseTarget) return;
    try {
      await apiFetch(`/api/rollovers/${reverseTarget.id}/reverse`, { method: 'POST' });
      onToast('success', 'Rollover reversed and original loan restored to Active.');
      setReverseTarget(null);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Reverse rollover failed.');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">Loan Rollovers</h1>
        <p className="text-xs text-slate-500 dark:text-[#8DA6C4]">
          Carry unpaid balances forward into a consolidated RN-series loan (approved in Loans &rarr; Approvals)
        </p>
      </div>

      {canEdit && (
        <form
          onSubmit={handleRequest}
          className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-4"
        >
          <h3 className="text-sm font-bold text-blue-600 dark:text-[#60A5FA]">Request Loan Rollover</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className={labelCls}>Active Loan to Roll Over *</label>
              <SearchableSelect
                value={loanId}
                onChange={setLoanId}
                placeholder="Search active loan by number or client..."
                options={activeLoans.map((l) => ({
                  value: l.id,
                  label: `${l.loan_no} — ${l.first_name} ${l.last_name}`,
                  sub: `Outstanding: ${fmtMoney(l.outstanding_balance)} | Principal: ${fmtMoney(l.principal)}`,
                }))}
              />
            </div>
            <div className="bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552] rounded-lg p-3 flex flex-col justify-center">
              <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Current Outstanding Balance</div>
              <div className="text-lg font-bold font-mono text-blue-600 dark:text-[#60A5FA]">
                {selectedLoan ? fmtMoney(selectedLoan.outstanding_balance) : '$0.00'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div>
              <label className={labelCls}>Rollover Rate (%)</label>
              <input
                type="number"
                step="0.01"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                className={inputCls}
                required
              />
            </div>
            <div>
              <label className={labelCls}>New Term</label>
              <input
                type="number"
                min="1"
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                className={inputCls}
                required
              />
            </div>
            <div>
              <label className={labelCls}>Frequency</label>
              <select
                value={freq}
                onChange={(e) => setFreq(e.target.value as any)}
                className={inputCls}
              >
                <option value="monthly">Monthly</option>
                <option value="biweekly">Bi-weekly</option>
                <option value="weekly">Weekly</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Rollover Fee ({getActiveCurrency().code})</label>
              <MoneyInput value={fee} onChange={setFee} />
            </div>
            <div>
              <label className={labelCls}>Reason</label>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Extension reason"
                className={inputCls}
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={!loanId}
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
            >
              <RefreshCw className="w-4 h-4" /> Submit Rollover Request
            </button>
          </div>
        </form>
      )}

      {pending.length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-amber-600 dark:text-[#FBBF24] mb-2">Pending Rollover Requests</h3>
          <DataTable<any>
            rowKey={(r) => r.id}
            rows={pending}
            columns={[
              { key: 'original_loan_no', label: 'Original Loan' },
              { key: 'new_loan_no', label: 'New RN Loan' },
              {
                key: 'client',
                label: 'Client',
                render: (r) => `${r.first_name} ${r.last_name}`,
              },
              {
                key: 'outstanding_balance',
                label: 'Rolled Balance',
                align: 'right',
                render: (r) => fmtMoney(r.outstanding_balance),
              },
              {
                key: 'rollover_fee',
                label: 'Fee',
                align: 'right',
                render: (r) => fmtMoney(r.rollover_fee),
              },
              { key: 'reason', label: 'Reason' },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            ]}
          />
        </div>
      )}

      <div>
        <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">Completed Rollovers</h3>
        <DataTable<any>
          rowKey={(r) => r.id}
          rows={completed}
          exportName="rollovers"
          searchPlaceholder="Search completed rollovers..."
          columns={[
            { key: 'rollover_date', label: 'Date' },
            { key: 'original_loan_no', label: 'Original Loan' },
            { key: 'new_loan_no', label: 'New Loan' },
            {
              key: 'client',
              label: 'Client',
              csvValue: (r) => `${r.first_name} ${r.last_name}`,
              render: (r) => `${r.first_name} ${r.last_name}`,
            },
            {
              key: 'outstanding_balance',
              label: 'Rolled Balance',
              align: 'right',
              render: (r) => fmtMoney(r.outstanding_balance),
              csvValue: (r) => (r.outstanding_balance / 100).toFixed(2),
            },
            {
              key: 'rollover_fee',
              label: 'Rollover Fee',
              align: 'right',
              render: (r) => fmtMoney(r.rollover_fee),
              csvValue: (r) => (r.rollover_fee / 100).toFixed(2),
            },
            { key: 'reason', label: 'Reason' },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          ]}
          renderActions={
            canDelete
              ? (r) => (
                  <button
                    onClick={() => setReverseTarget(r)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-rose-50 dark:bg-[#3E181E] text-rose-600 dark:text-[#F87171] hover:bg-rose-100 dark:hover:bg-[#55222B]"
                  >
                    <RotateCcw className="w-3 h-3" /> Reverse
                  </button>
                )
              : undefined
          }
        />
      </div>

      <ConfirmModal
        open={Boolean(reverseTarget)}
        title="Reverse Completed Rollover"
        danger
        message={`Reverse rollover ${reverseTarget?.original_loan_no} -> ${reverseTarget?.new_loan_no}? This deletes the new rollover loan and restores ${reverseTarget?.original_loan_no} to Active.`}
        confirmLabel="Reverse Rollover"
        onConfirm={handleReverse}
        onCancel={() => setReverseTarget(null)}
      />
    </div>
  );
}
