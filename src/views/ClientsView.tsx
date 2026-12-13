import React, { useEffect, useState } from 'react';
import { Plus, FileText, Activity, Edit2, Trash2 } from 'lucide-react';
import {
  apiFetch,
  canPerm,
  centsToInput,
  fmtMoney,
  NavIntent,
  parseCsvText,
  PermissionMatrix,
  User,
} from '../lib/api';
import {
  ConfirmModal,
  CsvImportMenu,
  DataTable,
  inputCls,
  labelCls,
  Modal,
  MoneyInput,
  StatusBadge,
} from '../components/ui/Common';

interface ClientRow {
  id: number;
  client_no: string;
  first_name: string;
  last_name: string;
  national_id: string | null;
  gender: string | null;
  location: string | null;
  phone: string | null;
  address: string | null;
  occupation: string | null;
  average_income: number | null;
  guarantor: string | null;
  guarantor_phone: string | null;
  date_registered: string;
  status: string;
  notes: string | null;
}

const emptyForm = {
  first_name: '',
  last_name: '',
  national_id: '',
  gender: '',
  location: '',
  phone: '',
  address: '',
  occupation: '',
  average_income: '',
  guarantor: '',
  guarantor_phone: '',
  status: 'Active',
  notes: '',
};

export function ClientsView({
  user,
  perms,
  onToast,
  navIntent,
}: {
  user: User;
  perms: PermissionMatrix;
  onToast: (t: 'success' | 'error' | 'info', m: string) => void;
  navIntent?: NavIntent | null;
}) {
  const canEdit = canPerm(perms, user.role, 'Clients', 'edit');
  const canDelete = canPerm(perms, user.role, 'Clients', 'delete');

  const [clients, setClients] = useState<ClientRow[]>([]);
  const [locations, setLocations] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyForm);

  const [deleteTarget, setDeleteTarget] = useState<ClientRow | null>(null);
  const [historyClient, setHistoryClient] = useState<ClientRow | null>(null);
  const [historyStatus, setHistoryStatus] = useState('all');
  const [historyStatement, setHistoryStatement] = useState<any | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [behaviorClient, setBehaviorClient] = useState<ClientRow | null>(null);
  const [behaviorData, setBehaviorData] = useState<any>(null);

  const load = async () => {
    try {
      const [cRes, locRes] = await Promise.all([
        apiFetch<ClientRow[]>(`/api/clients${statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : ''}`),
        apiFetch<Array<{ id: number; name: string }>>('/api/settings/locations?active_only=true'),
      ]);
      setClients(cRes);
      setLocations(locRes.map((l) => l.name));
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load clients.');
    }
  };

  useEffect(() => {
    load();
  }, [statusFilter]);

  useEffect(() => {
    if (!historyClient) return;
    let cancelled = false;
    setHistoryLoading(true);
    apiFetch<any>(`/api/clients/${historyClient.id}/statement?status=${encodeURIComponent(historyStatus)}`)
      .then((statement) => {
        if (!cancelled) setHistoryStatement(statement);
      })
      .catch((err) => {
        if (!cancelled) onToast('error', err instanceof Error ? err.message : 'Failed to load client statement.');
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [historyClient?.id, historyStatus]);

  useEffect(() => {
    if (!navIntent || navIntent.page !== 'clients') return;
    if (navIntent.action === 'new' && canEdit) {
      openNew();
    } else if (navIntent.entityId && clients.length > 0) {
      const target = clients.find((c) => c.id === navIntent.entityId);
      if (target) openHistory(target);
    }
  }, [navIntent, clients]);

  const openNew = () => {
    setEditingId(null);
    setForm({ ...emptyForm, location: locations[0] || '' });
    setFormOpen(true);
  };

  const openEdit = (c: ClientRow) => {
    setEditingId(c.id);
    setForm({
      first_name: c.first_name || '',
      last_name: c.last_name || '',
      national_id: c.national_id || '',
      gender: c.gender || '',
      location: c.location || '',
      phone: c.phone || '',
      address: c.address || '',
      occupation: c.occupation || '',
      average_income: c.average_income !== null ? centsToInput(c.average_income) : '',
      guarantor: c.guarantor || '',
      guarantor_phone: c.guarantor_phone || '',
      status: c.status || 'Active',
      notes: c.notes || '',
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingId) {
        await apiFetch(`/api/clients/${editingId}`, { method: 'PUT', json: form });
        onToast('success', 'Client updated.');
      } else {
        await apiFetch('/api/clients', { method: 'POST', json: form });
        onToast('success', 'Client registered.');
      }
      setFormOpen(false);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save client.');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/clients/${deleteTarget.id}`, { method: 'DELETE' });
      onToast('success', `Client ${deleteTarget.client_no} deleted.`);
      setDeleteTarget(null);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const openHistory = async (c: ClientRow) => {
    setHistoryClient(c);
    setHistoryStatus('all');
    setHistoryStatement(null);
  };

  const openBehavior = async (c: ClientRow) => {
    setBehaviorClient(c);
    try {
      const res = await apiFetch(`/api/clients/${c.id}/behavior`);
      setBehaviorData(res);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load payment behavior.');
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const text = await file.text();
      const rows = parseCsvText(text);
      if (rows.length === 0) throw new Error('No data rows found in CSV.');
      const res = await apiFetch<{ created_count: number; errors: Array<{ row: number; error: string }> }>(
        '/api/clients/bulk',
        { method: 'POST', json: { rows } }
      );
      onToast(
        res.errors.length ? 'info' : 'success',
        `Imported ${res.created_count} clients.${res.errors.length ? ` ${res.errors.length} row errors.` : ''}`
      );
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Bulk CSV import failed.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Clients Directory</h1>
          <p className="text-xs text-slate-500 dark:text-[#8DA6C4]">Borrower registration, KYC profile, loan history &amp; payment behavior</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-sm bg-white dark:bg-[#0E1C2E] border border-slate-300 dark:border-[#1E3552] rounded-lg text-slate-900 dark:text-white"
          >
            <option value="">All Statuses</option>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
            <option value="Blacklisted">Blacklisted</option>
          </select>
          {canEdit && (
            <CsvImportMenu
              label="Bulk CSV"
              templateName="clients_template.csv"
              templateHeaders={['first_name', 'last_name', 'national_id', 'gender', 'location', 'phone', 'address', 'occupation', 'average_income', 'guarantor', 'guarantor_phone', 'notes']}
              onImport={handleCsvUpload}
            />
          )}
          {canEdit && (
            <button
              onClick={openNew}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
            >
              <Plus className="w-4 h-4" /> New Client
            </button>
          )}
        </div>
      </div>

      <DataTable<any>
        rowKey={(r) => r.id}
        rows={clients}
        searchPlaceholder="Search by client #, name, ID, phone, location..."
        exportName="clients"
        columns={[
          { key: 'client_no', label: 'Client #' },
          {
            key: 'name',
            label: 'Full Name',
            sortValue: (r) => `${r.first_name} ${r.last_name}`,
            csvValue: (r) => `${r.first_name} ${r.last_name}`,
            render: (r) => (
              <span className="font-semibold text-slate-900 dark:text-white">
                {r.first_name} {r.last_name}
              </span>
            ),
          },
          { key: 'national_id', label: 'National ID' },
          { key: 'location', label: 'Location' },
          { key: 'phone', label: 'Phone' },
          { key: 'occupation', label: 'Occupation' },
          {
            key: 'average_income',
            label: 'Avg Income',
            align: 'right',
            render: (r) => (r.average_income !== null ? fmtMoney(r.average_income) : '-'),
            csvValue: (r) => (r.average_income !== null ? (r.average_income / 100).toFixed(2) : ''),
          },
          {
            key: 'status',
            label: 'Status',
            render: (r) => <StatusBadge status={r.status} />,
          },
          { key: 'date_registered', label: 'Registered' },
        ]}
        renderActions={(r) => (
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => openHistory(r)}
              title="Client Statement"
              aria-label={`Client statement for ${r.first_name} ${r.last_name}`}
              className="p-1.5 rounded bg-blue-50 dark:bg-[#14263D] text-blue-600 dark:text-[#60A5FA] hover:bg-blue-100 dark:hover:bg-[#1E3A5F]"
            >
              <FileText className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => openBehavior(r)}
              title="Payment Behavior"
              className="p-1.5 rounded bg-emerald-50 dark:bg-[#14263D] text-emerald-600 dark:text-[#4ADE80] hover:bg-emerald-100 dark:hover:bg-[#1E3A5F]"
            >
              <Activity className="w-3.5 h-3.5" />
            </button>
            {canEdit && (
              <button
                onClick={() => openEdit(r)}
                title="Edit Client"
                className="p-1.5 rounded bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]"
              >
                <Edit2 className="w-3.5 h-3.5" />
              </button>
            )}
            {canDelete && (
              <button
                onClick={() => setDeleteTarget(r)}
                title="Delete Client"
                className="p-1.5 rounded bg-rose-50 dark:bg-[#3E181E] text-rose-600 dark:text-[#F87171] hover:bg-rose-100 dark:hover:bg-[#55222B]"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      />

      {/* New / Edit Client Modal */}
      <Modal
        open={formOpen}
        title={editingId ? 'Edit Client' : 'Register New Client'}
        onClose={() => setFormOpen(false)}
        widthClass="max-w-2xl"
      >
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>First Name *</label>
            <input
              required
              value={form.first_name}
              onChange={(e) => setForm({ ...form, first_name: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Last Name *</label>
            <input
              required
              value={form.last_name}
              onChange={(e) => setForm({ ...form, last_name: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>National ID</label>
            <input
              value={form.national_id}
              onChange={(e) => setForm({ ...form, national_id: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Gender</label>
            <select
              value={form.gender}
              onChange={(e) => setForm({ ...form, gender: e.target.value })}
              className={inputCls}
            >
              <option value="">-- Select --</option>
              <option value="Male">Male</option>
              <option value="Female">Female</option>
              <option value="Other">Other</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Branch / Location</label>
            <select
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })}
              className={inputCls}
            >
              <option value="">-- Select Location --</option>
              {locations.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Phone</label>
            <input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className={inputCls}
            />
          </div>
          <div className="sm:col-span-2">
            <label className={labelCls}>Address</label>
            <input
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Occupation</label>
            <input
              value={form.occupation}
              onChange={(e) => setForm({ ...form, occupation: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Average Monthly Income ($)</label>
            <MoneyInput
              value={form.average_income}
              onChange={(v) => setForm({ ...form, average_income: v })}
            />
          </div>
          <div>
            <label className={labelCls}>Guarantor Name</label>
            <input
              value={form.guarantor}
              onChange={(e) => setForm({ ...form, guarantor: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Guarantor Phone</label>
            <input
              value={form.guarantor_phone}
              onChange={(e) => setForm({ ...form, guarantor_phone: e.target.value })}
              className={inputCls}
            />
          </div>
          {editingId && (
            <div>
              <label className={labelCls}>Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className={inputCls}
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
                <option value="Blacklisted">Blacklisted</option>
              </select>
            </div>
          )}
          <div className="sm:col-span-2">
            <label className={labelCls}>Notes</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className={inputCls}
            />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
            >
              {editingId ? 'Save Changes' : 'Create Client'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Client"
        danger
        message={`Delete client ${deleteTarget?.client_no} (${deleteTarget?.first_name} ${deleteTarget?.last_name})?`}
        confirmLabel="Delete"
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Client Statement Modal */}
      <Modal
        open={Boolean(historyClient)}
        title={`Client Statement — ${historyClient?.first_name} ${historyClient?.last_name} (${historyClient?.client_no})`}
        onClose={() => setHistoryClient(null)}
        widthClass="max-w-6xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-[#1E3552] dark:bg-[#09131F]">
            <div className="text-sm text-slate-600 dark:text-[#CBD5E1]">
              <div className="font-semibold text-slate-900 dark:text-white">
                {historyClient?.client_no} · {historyClient?.first_name} {historyClient?.last_name}
              </div>
              <div className="text-xs">{historyClient?.phone || 'No phone'}{historyClient?.location ? ` · ${historyClient.location}` : ''}</div>
            </div>
            <label className="text-xs font-semibold text-slate-600 dark:text-[#CBD5E1]">
              Include loans
              <select
                value={historyStatus}
                onChange={(event) => setHistoryStatus(event.target.value)}
                className="ml-2 min-w-40 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-[#1E3552] dark:bg-[#0E1C2E] dark:text-white"
              >
                <option value="all">All Loans</option>
                <option value="Active">Active Loans</option>
                <option value="Closed">Closed Loans</option>
                <option value="RolledOver">Rolled Over Loans</option>
              </select>
            </label>
          </div>

          {historyLoading ? (
            <div className="py-8 text-center text-sm text-slate-500 dark:text-[#8DA6C4]">Preparing client statement…</div>
          ) : historyStatement ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Loans Included</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white">{historyStatement.summary.loan_count}</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Total Payments</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white">{fmtMoney(historyStatement.summary.amount_paid)}</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Outstanding Balance</div>
                  <div className="mt-1 text-lg font-bold text-blue-700 dark:text-[#60A5FA]">{fmtMoney(historyStatement.summary.outstanding_balance)}</div>
                </div>
              </div>
              <DataTable<any>
                rowKey={(row) => row.sequence}
                rows={historyStatement.rows}
                exportName={`client_statement_${historyClient?.client_no || 'client'}`}
                exportDetails={[
                  ['Client', `${historyClient?.first_name || ''} ${historyClient?.last_name || ''}`.trim()],
                  ['Client number', historyClient?.client_no || ''],
                  ['National ID', historyClient?.national_id || ''],
                  ['Phone', historyClient?.phone || ''],
                  ['Branch', historyClient?.location || ''],
                  ['Loan filter', historyStatus === 'all' ? 'All Loans' : `${historyStatus} Loans`],
                  ['Loans included', historyStatement.summary.loan_count],
                  ['Total payments', fmtMoney(historyStatement.summary.amount_paid)],
                  ['Outstanding balance', fmtMoney(historyStatement.summary.outstanding_balance)],
                ]}
                emptyText="There are no loans for this client in the selected status."
                columns={[
                  { key: 'date', label: 'Date' },
                  { key: 'loan_no', label: 'Loan #' },
                  { key: 'loan_status', label: 'Loan Status', render: (row) => <StatusBadge status={row.loan_status} /> },
                  { key: 'description', label: 'Transaction' },
                  { key: 'charge', label: 'Charge', align: 'right', render: (row) => fmtMoney(row.charge), csvValue: (row) => (row.charge / 100).toFixed(2) },
                  { key: 'payment', label: 'Payment', align: 'right', render: (row) => fmtMoney(row.payment), csvValue: (row) => (row.payment / 100).toFixed(2) },
                  { key: 'balance', label: 'Loan Balance', align: 'right', render: (row) => fmtMoney(row.balance), csvValue: (row) => (row.balance / 100).toFixed(2) },
                ]}
              />
            </>
          ) : null}
        </div>
      </Modal>

      {/* Payment Behavior Modal */}
      <Modal
        open={Boolean(behaviorClient)}
        title={`Payment Behavior — ${behaviorClient?.first_name} ${behaviorClient?.last_name}`}
        onClose={() => setBehaviorClient(null)}
        widthClass="max-w-4xl"
      >
        {behaviorData && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">On-Time Rate</div>
                <div className="text-lg font-bold font-mono text-emerald-600 dark:text-[#4ADE80]">
                  {behaviorData.summary.on_time_rate !== null
                    ? `${behaviorData.summary.on_time_rate}%`
                    : 'N/A'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Avg Days Late</div>
                <div className="text-lg font-bold font-mono text-amber-600 dark:text-[#FBBF24]">
                  {behaviorData.summary.avg_days_late} days
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Avg Payment</div>
                <div className="text-lg font-bold font-mono text-slate-900 dark:text-white">
                  {fmtMoney(behaviorData.summary.avg_payment_amount)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Largest / Smallest</div>
                <div className="text-sm font-bold font-mono text-blue-600 dark:text-[#60A5FA]">
                  {fmtMoney(behaviorData.summary.largest_payment)} /{' '}
                  {fmtMoney(behaviorData.summary.smallest_payment)}
                </div>
              </div>
            </div>
            <DataTable<any>
              rowKey={(r) => `${r.loan_id}-${r.installment_no}`}
              rows={behaviorData.installments || []}
              columns={[
                { key: 'loan_no', label: 'Loan #' },
                { key: 'installment_no', label: 'Inst #', align: 'right' },
                { key: 'due_date', label: 'Due Date' },
                {
                  key: 'amount_due',
                  label: 'Due',
                  align: 'right',
                  render: (r) => fmtMoney(r.amount_due),
                },
                {
                  key: 'amount_paid',
                  label: 'Paid',
                  align: 'right',
                  render: (r) => fmtMoney(r.amount_paid),
                },
                { key: 'paid_date', label: 'Paid Date', render: (r) => r.paid_date || '-' },
                {
                  key: 'days_late',
                  label: 'Days Late',
                  align: 'right',
                  render: (r) => (r.days_late !== null ? r.days_late : '-'),
                },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              ]}
            />
          </div>
        )}
      </Modal>
    </div>
  );
}
