import React, { useEffect, useState } from 'react';
import { AlertTriangle, DollarSign } from 'lucide-react';
import { apiFetch, canPerm, fmtMoney, getActiveCurrency, PermissionMatrix, todayStr, User } from '../lib/api';
import {
  DataTable,
  inputCls,
  labelCls,
  Modal,
  MoneyInput,
  SearchableSelect,
  StatusBadge,
} from '../components/ui/Common';

export function BadDebtsView({
  user,
  perms,
  onToast,
}: {
  user: User;
  perms: PermissionMatrix;
  onToast: (t: 'success' | 'error', m: string) => void;
}) {
  const canEdit = canPerm(perms, user.role, 'Bad Debts', 'edit');

  const [badDebts, setBadDebts] = useState<any[]>([]);
  const [recoveries, setRecoveries] = useState<any[]>([]);
  const [activeLoans, setActiveLoans] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('');

  // Write-off form
  const [loanId, setLoanId] = useState('');
  const [woDate, setWoDate] = useState(todayStr());
  const [reason, setReason] = useState('');

  // Recovery modal
  const [recTarget, setRecTarget] = useState<any | null>(null);
  const [recAmount, setRecAmount] = useState('');
  const [recDate, setRecDate] = useState(todayStr());
  const [recMethod, setRecMethod] = useState<'Cash' | 'Bank Transfer' | 'Mobile Money' | 'Cheque'>('Cash');
  const [recRef, setRecRef] = useState('');

  const load = async () => {
    try {
      const [bdRes, loanRes] = await Promise.all([
        apiFetch<{ bad_debts: any[]; recoveries: any[] }>(
          `/api/bad-debts${statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : ''}`
        ),
        apiFetch<any[]>('/api/loans?status=Active'),
      ]);
      setBadDebts(bdRes.bad_debts);
      setRecoveries(bdRes.recoveries);
      setActiveLoans(loanRes);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load bad debts.');
    }
  };

  useEffect(() => {
    load();
  }, [statusFilter]);

  const handleWriteOff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loanId) return;
    try {
      await apiFetch('/api/bad-debts', {
        method: 'POST',
        json: { loan_id: Number(loanId), date_written_off: woDate, reason },
      });
      onToast('success', 'Loan written off to Bad Debts (Dr 5000 / Cr 1100).');
      setLoanId('');
      setReason('');
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Write-off failed.');
    }
  };

  const handleRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recTarget) return;
    try {
      await apiFetch(`/api/bad-debts/${recTarget.id}/recoveries`, {
        method: 'POST',
        json: {
          amount: recAmount,
          recovery_date: recDate,
          method: recMethod,
          reference: recRef,
        },
      });
      onToast('success', 'Bad debt recovery recorded (Dr 1000 / Cr 4300).');
      setRecTarget(null);
      setRecAmount('');
      setRecRef('');
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Recovery failed.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Bad Debts &amp; Recoveries</h1>
          <p className="text-xs text-slate-500 dark:text-[#8DA6C4]">Loan write-offs (5000) and subsequent recoveries (4300)</p>
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-1.5 text-sm bg-white dark:bg-[#0E1C2E] border border-slate-300 dark:border-[#1E3552] rounded-lg text-slate-900 dark:text-white"
        >
          <option value="">All Write-off Statuses</option>
          <option value="WrittenOff">WrittenOff</option>
          <option value="PartiallyRecovered">PartiallyRecovered</option>
          <option value="Recovered">Recovered</option>
        </select>
      </div>

      {canEdit && (
        <form
          onSubmit={handleWriteOff}
          className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-3"
        >
          <h3 className="text-sm font-bold text-rose-600 dark:text-[#F87171] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" /> Write Off Active Loan
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div className="md:col-span-2">
              <label className={labelCls}>Active Loan *</label>
              <SearchableSelect
                value={loanId}
                onChange={setLoanId}
                placeholder="Select active loan to write off..."
                options={activeLoans.map((l) => ({
                  value: l.id,
                  label: `${l.loan_no} — ${l.first_name} ${l.last_name}`,
                  sub: `Outstanding: ${fmtMoney(l.outstanding_balance)}`,
                }))}
              />
            </div>
            <div>
              <label className={labelCls}>Write-Off Date</label>
              <input
                type="date"
                value={woDate}
                onChange={(e) => setWoDate(e.target.value)}
                className={inputCls}
                required
              />
            </div>
            <div>
              <label className={labelCls}>Reason</label>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason for write-off"
                className={inputCls}
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={!loanId}
              className="px-4 py-2 text-sm font-semibold rounded-lg bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50"
            >
              Write Off Loan
            </button>
          </div>
        </form>
      )}

      <div>
        <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">Written-Off Loans</h3>
        <DataTable<any>
          rowKey={(r) => r.id}
          rows={badDebts}
          exportName="bad_debts"
          searchPlaceholder="Search written-off loans..."
          columns={[
            { key: 'date_written_off', label: 'Date Written Off' },
            { key: 'loan_no', label: 'Loan #' },
            {
              key: 'client',
              label: 'Client',
              csvValue: (r) => `${r.first_name} ${r.last_name}`,
              render: (r) => `${r.first_name} ${r.last_name}`,
            },
            { key: 'location', label: 'Location' },
            {
              key: 'amount_written_off',
              label: 'Written Off',
              align: 'right',
              render: (r) => fmtMoney(r.amount_written_off),
              csvValue: (r) => (r.amount_written_off / 100).toFixed(2),
            },
            {
              key: 'recovered',
              label: 'Recovered',
              align: 'right',
              render: (r) => <span className="text-emerald-600 dark:text-[#4ADE80]">{fmtMoney(r.recovered)}</span>,
              csvValue: (r) => (r.recovered / 100).toFixed(2),
            },
            {
              key: 'net_loss',
              label: 'Net Unrecovered',
              align: 'right',
              render: (r) => fmtMoney(r.amount_written_off - r.recovered),
              csvValue: (r) => ((r.amount_written_off - r.recovered) / 100).toFixed(2),
            },
            { key: 'reason', label: 'Reason' },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          ]}
          renderActions={
            canEdit
              ? (r) =>
                  r.status !== 'Recovered' ? (
                    <button
                      onClick={() => {
                        setRecTarget(r);
                        setRecAmount(((r.amount_written_off - r.recovered) / 100).toFixed(2));
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-emerald-50 dark:bg-[#113825] text-emerald-700 dark:text-[#4ADE80] hover:bg-emerald-100 dark:hover:bg-[#164A31]"
                    >
                      <DollarSign className="w-3 h-3" /> Recover
                    </button>
                  ) : null
              : undefined
          }
        />
      </div>

      <div>
        <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">Recovery Receipts</h3>
        <DataTable<any>
          rowKey={(r) => r.id}
          rows={recoveries}
          exportName="bad_debt_recoveries"
          columns={[
            { key: 'recovery_date', label: 'Date' },
            { key: 'loan_no', label: 'Loan #' },
            {
              key: 'client',
              label: 'Client',
              csvValue: (r) => `${r.first_name} ${r.last_name}`,
              render: (r) => `${r.first_name} ${r.last_name}`,
            },
            {
              key: 'amount',
              label: 'Amount',
              align: 'right',
              render: (r) => <span className="text-emerald-600 dark:text-[#4ADE80]">{fmtMoney(r.amount)}</span>,
              csvValue: (r) => (r.amount / 100).toFixed(2),
            },
            { key: 'method', label: 'Method' },
            { key: 'reference', label: 'Reference' },
          ]}
        />
      </div>

      <Modal
        open={Boolean(recTarget)}
        title={`Record Recovery — ${recTarget?.loan_no} (${recTarget?.first_name} ${recTarget?.last_name})`}
        onClose={() => setRecTarget(null)}
        widthClass="max-w-md"
      >
        <form onSubmit={handleRecovery} className="space-y-3">
          <div>
            <label className={labelCls}>Amount ({getActiveCurrency().code}) *</label>
            <MoneyInput value={recAmount} onChange={setRecAmount} />
          </div>
          <div>
            <label className={labelCls}>Recovery Date *</label>
            <input
              type="date"
              value={recDate}
              onChange={(e) => setRecDate(e.target.value)}
              className={inputCls}
              required
            />
          </div>
          <div>
            <label className={labelCls}>Method</label>
            <select
              value={recMethod}
              onChange={(e) => setRecMethod(e.target.value as any)}
              className={inputCls}
            >
              <option value="Cash">Cash</option>
              <option value="Bank Transfer">Bank Transfer</option>
              <option value="Mobile Money">Mobile Money</option>
              <option value="Cheque">Cheque</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Reference</label>
            <input
              value={recRef}
              onChange={(e) => setRecRef(e.target.value)}
              className={inputCls}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRecTarget(null)}
              className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 text-white"
            >
              Record Recovery
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
