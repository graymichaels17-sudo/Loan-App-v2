import React, { useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, PhoneCall, Search, Users } from 'lucide-react';
import { apiFetch, fmtMoney, NavIntent, PermissionMatrix, todayStr, User } from '../lib/api';
import { DataTable, inputCls, labelCls, StatusBadge } from '../components/ui/Common';

interface ArrearsRow {
  loan_id: number;
  loan_no: string;
  client_no: string;
  client_name: string;
  phone: string;
  location: string;
  max_days_overdue: number;
  amount_overdue: number;
  aging_bucket: string;
}

interface DueRow {
  loan_no: string;
  client: string;
  location: string;
  contact: string;
  oldest_due_date: string;
  installments_due: number;
  amount: number;
  loan_id?: number;
}

interface CollectionActivity {
  id: number;
  username: string;
  action: string;
  entity_ref: string;
  summary: string;
  created_at: string;
}

export function CollectionsView({
  user,
  perms,
  onToast,
  onNavigate,
}: {
  user: User;
  perms: PermissionMatrix;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
  onNavigate: (target: string | NavIntent) => void;
}) {
  const [asOf, setAsOf] = useState(todayStr());
  const [arrears, setArrears] = useState<ArrearsRow[]>([]);
  const [due, setDue] = useState<DueRow[]>([]);
  const [activities, setActivities] = useState<CollectionActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [selectedLoanId, setSelectedLoanId] = useState<number | null>(null);
  const [activity, setActivity] = useState('Call');
  const [promiseDate, setPromiseDate] = useState(todayStr());
  const [note, setNote] = useState('');

  const load = async (date = asOf) => {
    setLoading(true);
    try {
      const res = await apiFetch<{ arrears: ArrearsRow[]; due: DueRow[]; activities: CollectionActivity[] }>(
        `/api/collections?as_of=${encodeURIComponent(date)}`
      );
      setArrears(res.arrears || []);
      setDue(res.due || []);
      setActivities(res.activities || []);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load collections.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(asOf);
  }, []);

  const q = query.trim().toLowerCase();
  const filteredArrears = arrears.filter((row) =>
    !q ||
    `${row.loan_no} ${row.client_name} ${row.phone} ${row.location}`.toLowerCase().includes(q)
  );
  const overdueTotal = filteredArrears.reduce((sum, row) => sum + row.amount_overdue, 0);
  const dueTotal = due.reduce((sum, row) => sum + row.amount, 0);

  const recordActivity = async () => {
    if (!selectedLoanId) return;
    try {
      await apiFetch(`/api/collections/${selectedLoanId}/activity`, {
        method: 'POST',
        json: {
          activity,
          promise_date: activity === 'Promise to Pay' ? promiseDate : undefined,
          note,
        },
      });
      onToast('success', `${activity} recorded against the loan.`);
      setNote('');
      setSelectedLoanId(null);
      await load(asOf);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to record collection activity.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Collections Cockpit</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Prioritize overdue accounts, due collections, calls, visits, promises, and follow-up.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-slate-500 dark:text-slate-400">As of</label>
          <input
            type="date"
            value={asOf}
            onChange={(e) => {
              setAsOf(e.target.value);
              load(e.target.value);
            }}
            className={`${inputCls} w-36`}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-slate-900 p-4">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Users className="w-4 h-4 text-rose-500" /> Overdue accounts
          </div>
          <div className="mt-1 text-xl font-bold font-mono text-rose-600 dark:text-rose-400">
            {filteredArrears.length}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">{fmtMoney(overdueTotal)} overdue</div>
        </div>
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-white dark:bg-slate-900 p-4">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <CalendarClock className="w-4 h-4 text-amber-500" /> Current portfolio due
          </div>
          <div className="mt-1 text-xl font-bold font-mono text-amber-600 dark:text-amber-400">
            {due.length}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">{fmtMoney(dueTotal)} expected</div>
        </div>
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900 p-4">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <CheckCircle2 className="w-4 h-4 text-emerald-500" /> Logged follow-ups
          </div>
          <div className="mt-1 text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
            {activities.length}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Calls, visits, promises, and notes</div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 space-y-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search loan, client, phone, or location..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg"
              />
            </div>
          </div>

          <DataTable<ArrearsRow>
            rowKey={(row) => row.loan_id}
            rows={filteredArrears}
            exportName="collections_arrears"
            onRowClick={(row) => onNavigate({ page: 'loans', tab: 'statement', entityId: row.loan_id })}
            columns={[
              { key: 'loan_no', label: 'Loan #' },
              { key: 'client_name', label: 'Client' },
              { key: 'phone', label: 'Phone' },
              { key: 'location', label: 'Location' },
              { key: 'max_days_overdue', label: 'Days', align: 'right' },
              {
                key: 'aging_bucket',
                label: 'Risk',
                render: (row) => <StatusBadge status={row.aging_bucket} />,
              },
              {
                key: 'amount_overdue',
                label: 'Overdue',
                align: 'right',
                render: (row) => (
                  <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                    {fmtMoney(row.amount_overdue)}
                  </span>
                ),
              },
            ]}
          />
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="flex items-center gap-2 mb-3">
              <PhoneCall className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Log follow-up</h3>
            </div>
            <div className="space-y-3">
              <div>
                <label className={labelCls}>Loan / account</label>
                <select
                  value={selectedLoanId ?? ''}
                  onChange={(e) => setSelectedLoanId(e.target.value ? Number(e.target.value) : null)}
                  className={inputCls}
                >
                  <option value="">Select overdue account</option>
                  {filteredArrears.map((row) => (
                    <option key={row.loan_id} value={row.loan_id}>
                      {row.loan_no} — {row.client_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Activity</label>
                <select value={activity} onChange={(e) => setActivity(e.target.value)} className={inputCls}>
                  <option>Call</option>
                  <option>SMS</option>
                  <option>Visit</option>
                  <option>Promise to Pay</option>
                  <option>Note</option>
                </select>
              </div>
              {activity === 'Promise to Pay' && (
                <div>
                  <label className={labelCls}>Promise date</label>
                  <input type="date" value={promiseDate} onChange={(e) => setPromiseDate(e.target.value)} className={inputCls} />
                </div>
              )}
              <div>
                <label className={labelCls}>Notes</label>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className={`${inputCls} min-h-20`}
                  placeholder="Contact outcome, concern, or next step..."
                />
              </div>
              <button
                type="button"
                onClick={recordActivity}
                disabled={!selectedLoanId}
                className="w-full px-3 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
              >
                Record activity
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Recent follow-ups</h3>
            {activities.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">No collection activities recorded.</div>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {activities.slice(0, 12).map((item) => (
                  <div key={item.id} className="border-l-2 border-blue-500 pl-3 py-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {item.action.replace(/_/g, ' ')} · {item.entity_ref}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.summary}</div>
                    <div className="text-[10px] text-slate-400 dark:text-slate-500">
                      {item.username} · {item.created_at.replace('T', ' ').slice(0, 16)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
