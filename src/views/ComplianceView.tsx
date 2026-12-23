import React, { useEffect, useState } from 'react';
import { ShieldCheck, RefreshCw, CheckCircle2, XCircle } from 'lucide-react';
import { apiFetch, fmtMoney } from '../lib/api';
import { DataTable, Modal, StatusBadge, inputCls, labelCls } from '../components/ui/Common';

export function ComplianceView({
  onToast,
}: {
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [alerts, setAlerts] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [policy, setPolicy] = useState({ enabled: false, threshold_cents: 500000 });
  const [reviewRequest, setReviewRequest] = useState<any | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<any>('/api/compliance/overview');
      setAlerts(res.alerts || []);
      setRequests(res.approval_requests || []);
      try {
        setPolicy(await apiFetch<any>('/api/compliance/policy'));
      } catch {
        // Non-admin users do not receive policy configuration.
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load compliance controls.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const decide = async (requestId: number, decision: 'Approved' | 'Rejected') => {
    try {
      await apiFetch(`/api/compliance/approval-requests/${requestId}/decide`, {
        method: 'POST',
        json: { decision },
      });
      onToast('success', `Approval request ${decision.toLowerCase()}.`);
      await load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to decide approval request.');
    }
  };

  const reviewAlert = async (alertId: number, status: 'Reviewed' | 'Cleared') => {
    try {
      await apiFetch(`/api/compliance/alerts/${alertId}/review`, {
        method: 'POST',
        json: { status, notes: 'Reviewed in Compliance control centre.' },
      });
      onToast('success', `Alert marked ${status.toLowerCase()}.`);
      await load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update alert.');
    }
  };

  const savePolicy = async () => {
    try {
      const saved = await apiFetch<any>('/api/compliance/policy', {
        method: 'PUT',
        json: {
          enabled: policy.enabled,
          threshold_cents: policy.threshold_cents,
          _in_cents: true,
        },
      });
      setPolicy(saved);
      onToast('success', 'Maker-checker policy updated.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update maker-checker policy.');
    }
  };

  const reviewJournal = reviewRequest?.action === 'journal_reversal'
    ? reviewRequest.payload?.original_entry
    : reviewRequest?.payload;
  const reviewLines = Array.isArray(reviewJournal?.lines) ? reviewJournal.lines : [];
  const reviewEvidence = reviewRequest?.action === 'journal_reversal'
    ? reviewJournal?.evidence || []
    : reviewRequest?.evidence || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-blue-600" /> Compliance &amp; Approvals
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Maker-checker requests, duplicate identities, affordability alerts, and control reviews.
          </p>
        </div>
        <button onClick={load} className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
          <input
            type="checkbox"
            checked={policy.enabled}
            onChange={(event) => setPolicy((current) => ({ ...current, enabled: event.target.checked }))}
            className="rounded"
          />
          Enforce maker-checker for high-value actions
        </label>
        <div>
          <label className={labelCls}>Threshold</label>
          <input
            type="number"
            min="0"
            step="1"
            value={policy.threshold_cents}
            onChange={(event) => setPolicy((current) => ({
              ...current,
              threshold_cents: Number(event.target.value || 0),
            }))}
            className={`${inputCls} w-40`}
            title="Threshold stored in cents"
          />
        </div>
        <button onClick={savePolicy} className="px-3 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white">
          Save policy
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <h2 className="text-sm font-bold mb-2">Pending maker-checker approvals</h2>
          <DataTable<any>
            rows={requests.filter((request) => request.status === 'Pending')}
            rowKey={(request) => request.id}
            searchPlaceholder="Search approval requests..."
            exportName="maker_checker_requests"
            emptyText="No pending approval requests."
            columns={[
              { key: 'action', label: 'Action' },
              { key: 'entity_ref', label: 'Entity' },
              { key: 'summary', label: 'Summary' },
              {
                key: 'amount',
                label: 'Amount',
                align: 'right',
                render: (request) => fmtMoney(request.amount),
              },
              { key: 'requested_at', label: 'Requested', render: (request) => request.requested_at.slice(0, 16).replace('T', ' ') },
            ]}
            actionsHeader="Decision"
            renderActions={(request) => (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setReviewRequest(request)}
                  className="px-2 py-1 text-xs rounded bg-slate-100 dark:bg-slate-800"
                >
                  Review
                </button>
                <button
                  type="button"
                  onClick={() => decide(request.id, 'Approved')}
                  title="Approve"
                  className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                >
                  <CheckCircle2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => decide(request.id, 'Rejected')}
                  title="Reject"
                  className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <XCircle className="w-4 h-4" />
                </button>
              </div>
            )}
          />
        </div>

        <div>
          <h2 className="text-sm font-bold mb-2">Compliance alerts</h2>
          <DataTable<any>
            rows={alerts}
            rowKey={(alert) => alert.id}
            searchPlaceholder="Search compliance alerts..."
            exportName="compliance_alerts"
            emptyText="No compliance alerts."
            columns={[
              { key: 'severity', label: 'Severity', render: (alert) => <StatusBadge status={alert.severity} /> },
              { key: 'category', label: 'Category' },
              { key: 'entity_ref', label: 'Entity' },
              { key: 'title', label: 'Alert' },
              { key: 'detail', label: 'Details', className: 'whitespace-normal max-w-sm' },
              { key: 'status', label: 'Status', render: (alert) => <StatusBadge status={alert.status} /> },
            ]}
            actionsHeader="Review"
            renderActions={(alert) =>
              alert.status === 'Open' ? (
                <div className="flex gap-2">
                  <button type="button" onClick={() => reviewAlert(alert.id, 'Reviewed')} className="text-xs text-blue-600 dark:text-blue-400 hover:underline">
                    Review
                  </button>
                  <button type="button" onClick={() => reviewAlert(alert.id, 'Cleared')} className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline">
                    Clear
                  </button>
                </div>
              ) : null
            }
          />
        </div>
      </div>

      <Modal
        open={Boolean(reviewRequest)}
        title={reviewRequest ? `Review ${reviewRequest.entity_ref}` : 'Review approval'}
        onClose={() => setReviewRequest(null)}
        widthClass="max-w-4xl"
      >
        {reviewRequest && (
          <div className="space-y-4">
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <div><span className="text-slate-500">Action:</span> {reviewRequest.action}</div>
              <div><span className="text-slate-500">Maker:</span> {reviewRequest.requested_by_name}</div>
              <div className="sm:col-span-2"><span className="text-slate-500">Summary:</span> {reviewRequest.summary}</div>
            </div>
            {(reviewRequest.action === 'journal_entry' || reviewRequest.action === 'journal_reversal') && reviewJournal && (
              <>
                {reviewRequest.action === 'journal_reversal' && (
                  <p className="text-sm font-semibold">
                    Original JE-{reviewJournal.id} · {reviewJournal.entry_date} · {reviewJournal.posting_group || 'system'}
                    {reviewJournal.description ? ` · ${reviewJournal.description}` : ''}
                  </p>
                )}
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                  <table className="min-w-full text-xs">
                    <thead className="bg-slate-50 text-left uppercase text-slate-500 dark:bg-slate-800">
                      <tr>
                        <th className="px-3 py-2">Account</th>
                        <th className="px-3 py-2">Location</th>
                        <th className="px-3 py-2">Cost Center</th>
                        <th className="px-3 py-2 text-right">Debit</th>
                        <th className="px-3 py-2 text-right">Credit</th>
                        <th className="px-3 py-2">Memo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                      {reviewLines.map((line: any, index: number) => (
                        <tr key={index}>
                          <td className="px-3 py-2">{line.account_label || line.account}</td>
                          <td className="px-3 py-2">{line.location || '—'}</td>
                          <td className="px-3 py-2">{line.cost_center_name || '—'}</td>
                          <td className="px-3 py-2 text-right">{fmtMoney(line.debit)}</td>
                          <td className="px-3 py-2 text-right">{fmtMoney(line.credit)}</td>
                          <td className="px-3 py-2">{line.memo || ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div>
                  <h3 className="mb-2 text-sm font-semibold">Supporting evidence</h3>
                  {reviewEvidence.length === 0 ? (
                    <p className="text-xs text-slate-500">No evidence attached.</p>
                  ) : (
                    <ul className="space-y-1">
                      {reviewEvidence.map((item: any) => (
                        <li key={item.id}>
                          <a
                            href={`/api/accounting/evidence/${item.id}`}
                            className="text-sm text-blue-600 hover:underline dark:text-blue-400"
                          >
                            {item.filename}
                          </a>
                          <span className="ml-2 text-xs text-slate-500">({(item.size_bytes / 1024).toFixed(0)} KB)</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
