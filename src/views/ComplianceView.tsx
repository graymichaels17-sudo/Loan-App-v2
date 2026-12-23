import React, { useEffect, useState } from 'react';
import { ShieldCheck, RefreshCw, CheckCircle2, XCircle } from 'lucide-react';
import { apiFetch, fmtMoney } from '../lib/api';
import { DataTable, StatusBadge, inputCls, labelCls } from '../components/ui/Common';

export function ComplianceView({
  onToast,
}: {
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [alerts, setAlerts] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [policy, setPolicy] = useState({ enabled: false, threshold_cents: 500000 });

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
    </div>
  );
}
