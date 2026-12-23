import React, { useEffect, useState } from 'react';
import { ClipboardList, CheckCircle2, RefreshCw } from 'lucide-react';
import { apiFetch, fmtMoney } from '../lib/api';
import { DataTable, Modal, StatusBadge, inputCls, labelCls } from '../components/ui/Common';

export function ApplicationsView({
  onToast,
}: {
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [applications, setApplications] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<any | null>(null);
  const [status, setStatus] = useState('Under Review');
  const [notes, setNotes] = useState('');
  const [creditAnalysis, setCreditAnalysis] = useState<any | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setApplications(await apiFetch<any[]>('/api/loan-applications'));
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load applications.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openApplication = (application: any) => {
    setSelected(application);
    setStatus(application.status);
    setNotes(application.review_notes || '');
    setCreditAnalysis(null);
    apiFetch<any>(`/api/loan-applications/${application.id}/credit`)
      .then(setCreditAnalysis)
      .catch(() => setCreditAnalysis(null));
  };

  const updateStatus = async () => {
    if (!selected) return;
    try {
      await apiFetch(`/api/loan-applications/${selected.id}/status`, {
        method: 'PUT',
        json: { status, review_notes: notes },
      });
      onToast('success', 'Application status updated.');
      setSelected(null);
      await load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update application.');
    }
  };

  const convertApplication = async () => {
    if (!selected) return;
    try {
      const result = await apiFetch<{ loan_no: string }>(`/api/loan-applications/${selected.id}/convert`, {
        method: 'POST',
      });
      onToast('success', `Converted to pending loan ${result.loan_no}.`);
      setSelected(null);
      await load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to convert application.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-blue-600" /> Loan Applications
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Review borrower submissions and convert approved applications into pending loans.
          </p>
        </div>
        <button onClick={load} className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <DataTable<any>
        rows={applications}
        rowKey={(row) => row.id}
        searchPlaceholder="Search applications..."
        exportName="loan_applications"
        onRowClick={openApplication}
        columns={[
          { key: 'application_no', label: 'Application #' },
          { key: 'first_name', label: 'First name' },
          { key: 'last_name', label: 'Surname' },
          { key: 'phone', label: 'Phone' },
          {
            key: 'requested_amount',
            label: 'Requested',
            align: 'right',
            render: (row) => fmtMoney(row.requested_amount),
          },
          { key: 'term_months', label: 'Term', align: 'right' },
          {
            key: 'status',
            label: 'Status',
            render: (row) => <StatusBadge status={row.status} />,
          },
          { key: 'created_at', label: 'Submitted', render: (row) => row.created_at.slice(0, 16).replace('T', ' ') },
        ]}
      />

      <Modal open={Boolean(selected)} title={selected ? `Application ${selected.application_no}` : 'Application'} onClose={() => setSelected(null)} widthClass="max-w-3xl">
        {selected && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div><div className="text-[11px] text-slate-500">Applicant</div><div className="text-sm font-bold">{selected.first_name} {selected.last_name}</div></div>
              <div><div className="text-[11px] text-slate-500">National ID</div><div className="text-sm">{selected.national_id}</div></div>
              <div><div className="text-[11px] text-slate-500">Phone</div><div className="text-sm">{selected.phone}</div></div>
              <div><div className="text-[11px] text-slate-500">Requested amount</div><div className="text-sm font-mono font-bold">{fmtMoney(selected.requested_amount)}</div></div>
              <div><div className="text-[11px] text-slate-500">Term</div><div className="text-sm">{selected.term_months} months · {selected.repayment_frequency}</div></div>
              <div><div className="text-[11px] text-slate-500">Income</div><div className="text-sm font-mono">{fmtMoney(selected.average_income)}</div></div>
              <div className="md:col-span-2"><div className="text-[11px] text-slate-500">Purpose</div><div className="text-sm">{selected.purpose || '-'}</div></div>
              <div><div className="text-[11px] text-slate-500">Location</div><div className="text-sm">{selected.location || '-'}</div></div>
            </div>

            {creditAnalysis && (
              <div className={`rounded-xl border p-4 ${
                creditAnalysis.grade === 'Low Risk'
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20'
                  : creditAnalysis.grade === 'Moderate Risk'
                    ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20'
                    : 'border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/20'
              }`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Explainable credit assessment</div>
                    <div className="mt-1 text-lg font-bold">{creditAnalysis.grade} · {creditAnalysis.score}/100</div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 mt-1">{creditAnalysis.recommendation}</div>
                  </div>
                  <div className="grid grid-cols-2 gap-4 text-right">
                    <div>
                      <div className="text-[11px] text-slate-500">Est. monthly payment</div>
                      <div className="text-sm font-mono font-bold">{fmtMoney(creditAnalysis.estimated_monthly_payment)}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Debt-to-income</div>
                      <div className="text-sm font-mono font-bold">{creditAnalysis.debt_to_income_pct.toFixed(1)}%</div>
                    </div>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2">
                  {creditAnalysis.factors.map((factor: any, index: number) => (
                    <div key={`${factor.label}-${index}`} className="rounded-lg bg-white/70 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-semibold">{factor.label}</div>
                        <div className={`text-xs font-mono font-bold ${factor.impact >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {factor.impact >= 0 ? '+' : ''}{factor.impact}
                        </div>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{factor.detail}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 border-t border-slate-200 dark:border-slate-800 pt-4">
              <div><div className="text-[11px] text-slate-500">Guarantor</div><div className="text-sm">{selected.guarantor_name || '-'}</div></div>
              <div><div className="text-[11px] text-slate-500">Guarantor phone</div><div className="text-sm">{selected.guarantor_phone || '-'}</div></div>
              <div><div className="text-[11px] text-slate-500">Guarantor ID</div><div className="text-sm">{selected.guarantor_national_id || '-'}</div></div>
              <div className="md:col-span-3"><div className="text-[11px] text-slate-500">Collateral / supporting notes</div><div className="text-sm">{selected.collateral || '-'}</div></div>
              <div className="md:col-span-3"><div className="text-[11px] text-slate-500">Document references</div><div className="text-sm">{selected.document_refs?.length ? selected.document_refs.join(', ') : '-'}</div></div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-slate-200 dark:border-slate-800 pt-4">
              <div>
                <label className={labelCls}>Review status</label>
                <select value={status} onChange={(e) => setStatus(e.target.value)} className={inputCls}>
                  <option>Submitted</option>
                  <option>Under Review</option>
                  <option>Needs Information</option>
                  <option>Approved</option>
                  <option>Declined</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Review notes</label>
                <input value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} />
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button onClick={() => setSelected(null)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-slate-800">Close</button>
              <button onClick={updateStatus} className="px-4 py-2 text-sm rounded-lg bg-slate-700 text-white">Save review</button>
              {!selected.converted_loan_id && selected.status !== 'Declined' && (
                <button onClick={convertApplication} className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white">
                  <CheckCircle2 className="w-4 h-4" /> Convert to Loan
                </button>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
