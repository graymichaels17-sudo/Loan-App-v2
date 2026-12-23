import React, { useEffect, useState } from 'react';
import { Plus, Upload, Download, FileDown, History, Activity, Edit2, Trash2, FileText, Printer } from 'lucide-react';
import {
  apiFetch,
  canPerm,
  centsToInput,
  downloadCsv,
  fmtMoney,
  getActiveCurrency,
  NavIntent,
  parseCsvText,
  PermissionMatrix,
  printWithTitle,
  User,
} from '../lib/api';
import { exportToPdf } from '../lib/pdfExport';
import {
  ConfirmModal,
  DataTable,
  inputCls,
  labelCls,
  Modal,
  MoneyInput,
  SearchableSelect,
  StatusBadge,
  TabBar,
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
  const [historyLoans, setHistoryLoans] = useState<any[]>([]);
  const [behaviorClient, setBehaviorClient] = useState<ClientRow | null>(null);
  const [behaviorData, setBehaviorData] = useState<any>(null);

  const [tab, setTab] = useState<'directory' | 'statement'>('directory');
  const [stmtClientId, setStmtClientId] = useState('');
  const [stmtStatus, setStmtStatus] = useState<'all' | 'Active' | 'Closed' | 'RolledOver' | 'BadDebt'>('all');
  const [stmtData, setStmtData] = useState<any>(null);
  const [stmtLoading, setStmtLoading] = useState(false);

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
    try {
      const rows = await apiFetch<any[]>(`/api/clients/${c.id}/history`);
      setHistoryLoans(rows);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load loan history.');
    }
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

  const loadClientStatement = async (clientId: string, status = stmtStatus) => {
    setStmtClientId(clientId);
    if (!clientId) {
      setStmtData(null);
      return;
    }
    setStmtLoading(true);
    try {
      const res = await apiFetch(`/api/clients/${clientId}/statement?status=${encodeURIComponent(status)}`);
      setStmtData(res);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load client statement.');
    } finally {
      setStmtLoading(false);
    }
  };

  const openStatementForClient = (c: ClientRow) => {
    setTab('statement');
    loadClientStatement(String(c.id), stmtStatus);
  };

  const handleCsvTemplate = () => {
    downloadCsv(
      'clients_template.csv',
      [
        'first_name',
        'last_name',
        'national_id',
        'gender',
        'location',
        'phone',
        'address',
        'occupation',
        'average_income',
        'guarantor',
        'guarantor_phone',
        'notes',
      ],
      [['Tendai', 'Moyo', '63-123456A42', 'Male', locations[0] || 'Harare', '0772123456', '12 Samora Machel Ave', 'Trader', '450.00', 'Rudo Moyo', '0773000111', 'Sample client']]
    );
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
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Clients &amp; Statements</h1>
          <p className="text-xs text-slate-500 dark:text-[#8DA6C4]">Borrower registration, KYC profile, loan history &amp; client statements</p>
        </div>
        {tab === 'directory' && (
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
          <button
            type="button"
            onClick={handleCsvTemplate}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]"
          >
            <Download className="w-3.5 h-3.5" /> Template CSV
          </button>
          {canEdit && (
            <label className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F] cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Bulk CSV
              <input type="file" accept=".csv" onChange={handleCsvUpload} className="hidden" />
            </label>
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
        )}
      </div>

      <TabBar
        active={tab}
        onChange={(id) => setTab(id as 'directory' | 'statement')}
        tabs={[
          { id: 'directory', label: 'Clients Directory', badge: clients.length },
          { id: 'statement', label: 'Client Statement' },
        ]}
      />

      {tab === 'directory' && (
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
              onClick={() => openStatementForClient(r)}
              title="Client Statement"
              className="p-1.5 rounded bg-indigo-50 dark:bg-[#14263D] text-indigo-600 dark:text-[#818CF8] hover:bg-indigo-100 dark:hover:bg-[#1E3A5F]"
            >
              <FileText className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => openHistory(r)}
              title="Loan History"
              className="p-1.5 rounded bg-blue-50 dark:bg-[#14263D] text-blue-600 dark:text-[#60A5FA] hover:bg-blue-100 dark:hover:bg-[#1E3A5F]"
            >
              <History className="w-3.5 h-3.5" />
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
      )}

      {tab === 'statement' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 flex flex-wrap items-end justify-between gap-3 no-print">
            <div className="flex-1 min-w-[240px] max-w-md">
              <label className={labelCls}>Select Client</label>
              <SearchableSelect
                value={stmtClientId}
                onChange={(val) => loadClientStatement(val, stmtStatus)}
                placeholder="Search client by #, name, phone, ID..."
                options={clients.map((c) => ({
                  value: c.id,
                  label: `${c.client_no} — ${c.first_name} ${c.last_name}`,
                  sub: `${c.location || 'No location'} | ${c.phone || 'No phone'}`,
                }))}
              />
            </div>

            <div className="min-w-[180px]">
              <label className={labelCls}>Loan Filter</label>
              <select
                value={stmtStatus}
                onChange={(e) => {
                  const val = e.target.value as 'all' | 'Active' | 'Closed' | 'RolledOver' | 'BadDebt';
                  setStmtStatus(val);
                  if (stmtClientId) loadClientStatement(stmtClientId, val);
                }}
                className={inputCls}
              >
                <option value="all">All Loans</option>
                <option value="Active">Active Loans</option>
                <option value="Closed">Closed Loans</option>
                <option value="RolledOver">Rolled Over Loans</option>
                <option value="BadDebt">Bad Debt Loans</option>
              </select>
            </div>

            {stmtData && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      `Client_Statement_${stmtData.client.first_name}_${stmtData.client.last_name}_${stmtData.client.client_no}_${stmtData.filter}.csv`,
                      ['Date', 'Loan #', 'Status', 'Description', 'Principal', 'Interest', 'Fees/Penalties', 'Payment', 'Balance'],
                      stmtData.rows.map((r: any) => [
                        r.date,
                        r.loan_no,
                        r.loan_status,
                        r.description,
                        r.principal_charge !== null ? (r.principal_charge / 100).toFixed(2) : '',
                        r.interest_charge !== null ? (r.interest_charge / 100).toFixed(2) : '',
                        r.fee_charge !== null ? (r.fee_charge / 100).toFixed(2) : '',
                        r.payment !== null ? (r.payment / 100).toFixed(2) : '',
                        r.balance !== null ? (r.balance / 100).toFixed(2) : '',
                      ])
                    )
                  }
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]"
                >
                  <Download className="w-3.5 h-3.5" /> Export CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const cName = `${stmtData.client.first_name} ${stmtData.client.last_name}`.trim();
                    const statusLbl = stmtStatus === 'all' ? 'All Loans' : stmtStatus;
                    const rawRows: any[] = stmtData.rows || [];
                    const normRows = rawRows.map((r: any) => {
                      const desc = String(r.description || '').toLowerCase();
                      const charge = typeof r.charge === 'number' && r.charge > 0 ? r.charge : null;
                      const principalCharge =
                        r.principal_charge != null
                          ? r.principal_charge
                          : charge != null && desc.includes('disburs')
                            ? charge
                            : null;
                      const interestCharge =
                        r.interest_charge != null
                          ? r.interest_charge
                          : charge != null && desc.includes('interest') && !desc.includes('penalty')
                            ? charge
                            : null;
                      const feeCharge =
                        r.fee_charge != null
                          ? r.fee_charge
                          : charge != null && (desc.includes('penalty') || desc.includes('fee'))
                            ? charge
                            : null;
                      const paymentVal = r.payment != null && r.payment !== 0 ? r.payment : null;
                      return {
                        ...r,
                        principal_charge: principalCharge,
                        interest_charge: interestCharge,
                        fee_charge: feeCharge,
                        payment: paymentVal,
                      };
                    });

                    const loansList = (stmtData.loans || []).map((l: any) => {
                      const lRows = normRows.filter((r: any) => r.loan_no === l.loan_no);
                      const dInt = lRows.reduce((s: number, r: any) => s + (r.interest_charge || 0), 0);
                      const dFees = lRows.reduce((s: number, r: any) => s + (r.fee_charge || 0), 0);
                      const dPaid = lRows.reduce((s: number, r: any) => s + (r.payment || 0), 0);
                      return {
                        ...l,
                        principal: l.principal ?? 0,
                        interest_charged: l.interest_charged ?? dInt,
                        fees_charged: l.fees_charged ?? dFees,
                        total_paid: l.total_paid ?? dPaid,
                        outstanding_balance: l.outstanding_balance ?? 0,
                      };
                    });

                    const sumPrincipal = loansList.reduce((s: number, l: any) => s + (l.principal || 0), 0);
                    const sumInterest = loansList.reduce((s: number, l: any) => s + (l.interest_charged || 0), 0);
                    const sumFees = loansList.reduce((s: number, l: any) => s + (l.fees_charged || 0), 0);
                    const sumPaid = loansList.reduce((s: number, l: any) => s + (l.total_paid || 0), 0);
                    const sumBal = loansList.reduce((s: number, l: any) => s + (l.outstanding_balance || 0), 0);
                    const loanCount = stmtData.summary?.loan_count ?? loansList.length;
                    const totalClientLoans = stmtData.summary?.total_loans_for_client ?? loansList.length;

                    const loansRows = loansList.map((l: any) => ({
                      loan_no: l.loan_no,
                      status: l.status,
                      disbursement_date: l.disbursement_date || '-',
                      maturity_date: l.maturity_date || '-',
                      principal: fmtMoney(l.principal),
                      interest: fmtMoney(l.interest_charged),
                      fees: fmtMoney(l.fees_charged),
                      paid: fmtMoney(l.total_paid),
                      balance: fmtMoney(l.outstanding_balance),
                    }));

                    const ledgerRows = normRows.map((r: any) => ({
                      _sectionHeader: Boolean(r.is_section_header),
                      date: r.date || '',
                      loan_no: r.loan_no || '',
                      description: r.description || '',
                      principal: r.principal_charge != null ? fmtMoney(r.principal_charge) : '',
                      interest: r.interest_charge != null ? fmtMoney(r.interest_charge) : '',
                      fees: r.fee_charge != null ? fmtMoney(r.fee_charge) : '',
                      payment: r.payment != null ? fmtMoney(r.payment) : '',
                      balance: r.balance != null ? fmtMoney(r.balance) : '',
                    }));

                    exportToPdf({
                      title: `Client Statement - ${cName} (${statusLbl})`,
                      subtitle: `Client #: ${stmtData.client.client_no || '-'}${stmtData.client.phone ? ` | Phone: ${stmtData.client.phone}` : ''} | Filter: ${statusLbl}`,
                      filename: `Client_Statement_${cName}_${statusLbl}`,
                      orientation: 'portrait',
                      kpis: [
                        {
                          label: 'Loans Shown',
                          value: `${loanCount} / ${totalClientLoans}`,
                          subtext: `Filter: ${statusLbl}`,
                        },
                        {
                          label: 'Total Disbursed',
                          value: fmtMoney(sumPrincipal),
                          subtext: `Int: ${fmtMoney(sumInterest)} | Fees: ${fmtMoney(sumFees)}`,
                        },
                        {
                          label: 'Total Paid',
                          value: fmtMoney(sumPaid),
                        },
                        {
                          label: 'Outstanding Balance',
                          value: fmtMoney(sumBal),
                        },
                      ],
                      sections: [
                        {
                          heading: `Loans Summary (${statusLbl})`,
                          columns: [
                            { key: 'loan_no', label: 'Loan #', weight: 10 },
                            { key: 'status', label: 'Status', align: 'center', weight: 8 },
                            { key: 'disbursement_date', label: 'Disbursed', weight: 11 },
                            { key: 'maturity_date', label: 'Maturity', weight: 11 },
                            { key: 'principal', label: 'Principal', align: 'right', weight: 10 },
                            { key: 'interest', label: 'Interest', align: 'right', weight: 9 },
                            { key: 'fees', label: 'Fees', align: 'right', weight: 8 },
                            { key: 'paid', label: 'Paid', align: 'right', weight: 9 },
                            { key: 'balance', label: 'Balance', align: 'right', weight: 11 },
                          ],
                          rows: loansRows,
                          totalsRow: {
                            loan_no: `Total (${loansList.length})`,
                            principal: fmtMoney(sumPrincipal),
                            interest: fmtMoney(sumInterest),
                            fees: fmtMoney(sumFees),
                            paid: fmtMoney(sumPaid),
                            balance: fmtMoney(sumBal),
                          },
                        },
                        {
                          heading: 'Transaction Ledger',
                          columns: [
                            { key: 'date', label: 'Date', weight: 11 },
                            { key: 'loan_no', label: 'Loan #', weight: 10 },
                            { key: 'description', label: 'Description', weight: 22 },
                            { key: 'principal', label: 'Principal', align: 'right', weight: 10 },
                            { key: 'interest', label: 'Interest', align: 'right', weight: 9 },
                            { key: 'fees', label: 'Fees/Pen.', align: 'right', weight: 9 },
                            { key: 'payment', label: 'Payment', align: 'right', weight: 9 },
                            { key: 'balance', label: 'Balance', align: 'right', weight: 11 },
                          ],
                          rows: ledgerRows,
                        },
                      ],
                    });
                  }}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
                >
                  <FileDown className="w-3.5 h-3.5" /> Export PDF
                </button>
                <button
                  type="button"
                  onClick={() => printWithTitle(`Client Statement - ${stmtData.client.first_name} ${stmtData.client.last_name} - ${stmtStatus === 'all' ? 'All Loans' : stmtStatus}`)}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]"
                >
                  <Printer className="w-3.5 h-3.5" /> Print Statement
                </button>
              </div>
            )}
          </div>

          {stmtLoading && (
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-6 text-center text-sm text-slate-500 dark:text-[#8DA6C4]">
              Loading client statement...
            </div>
          )}

          {!stmtLoading && !stmtData && (
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-8 text-center text-sm text-slate-500 dark:text-[#8DA6C4]">
              Select a client above to view their consolidated statement by Active, Closed, Rolled Over, or All loans.
            </div>
          )}

          {!stmtLoading && stmtData && (() => {
            const rawRows: any[] = stmtData.rows || [];
            const normalizedRows = rawRows.map((r: any) => {
              const desc = String(r.description || '').toLowerCase();
              const charge = typeof r.charge === 'number' && r.charge > 0 ? r.charge : null;
              const principalCharge =
                r.principal_charge != null
                  ? r.principal_charge
                  : charge != null && desc.includes('disburs')
                    ? charge
                    : null;
              const interestCharge =
                r.interest_charge != null
                  ? r.interest_charge
                  : charge != null && desc.includes('interest') && !desc.includes('penalty')
                    ? charge
                    : null;
              const feeCharge =
                r.fee_charge != null
                  ? r.fee_charge
                  : charge != null && (desc.includes('penalty') || desc.includes('fee'))
                    ? charge
                    : null;
              const paymentVal = r.payment != null && r.payment !== 0 ? r.payment : null;
              return {
                ...r,
                principal_charge: principalCharge,
                interest_charge: interestCharge,
                fee_charge: feeCharge,
                payment: paymentVal,
              };
            });

            const loansList = (stmtData.loans || []).map((l: any) => {
              const loanRows = normalizedRows.filter((r: any) => r.loan_no === l.loan_no);
              const derivedInterest = loanRows.reduce((s: number, r: any) => s + (r.interest_charge || 0), 0);
              const derivedFees = loanRows.reduce((s: number, r: any) => s + (r.fee_charge || 0), 0);
              const derivedPaid = loanRows.reduce((s: number, r: any) => s + (r.payment || 0), 0);
              return {
                ...l,
                principal: l.principal ?? 0,
                interest_charged: l.interest_charged ?? derivedInterest,
                fees_charged: l.fees_charged ?? derivedFees,
                total_paid: l.total_paid ?? derivedPaid,
                outstanding_balance: l.outstanding_balance ?? 0,
              };
            });

            const totalPrincipal = loansList.reduce((s: number, l: any) => s + (l.principal || 0), 0);
            const totalInterest = loansList.reduce((s: number, l: any) => s + (l.interest_charged || 0), 0);
            const totalFees = loansList.reduce((s: number, l: any) => s + (l.fees_charged || 0), 0);
            const totalPaid = loansList.reduce((s: number, l: any) => s + (l.total_paid || 0), 0);
            const totalOutstanding = loansList.reduce((s: number, l: any) => s + (l.outstanding_balance || 0), 0);
            const loanCount = stmtData.summary?.loan_count ?? loansList.length;
            const totalLoansForClient = stmtData.summary?.total_loans_for_client ?? loansList.length;
            const activeFilter = stmtData.filter || stmtStatus;

            return (
            <div className="space-y-4">
              <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="col-span-2 sm:col-span-1">
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Client Statement</div>
                  <div className="text-base font-bold text-slate-900 dark:text-white">
                    {stmtData.client.first_name} {stmtData.client.last_name}
                  </div>
                  <div className="text-xs text-blue-600 dark:text-[#60A5FA]">
                    {stmtData.client.client_no} {stmtData.client.phone ? `· ${stmtData.client.phone}` : ''}
                  </div>
                  {(stmtData.client.location || stmtData.client.national_id) && (
                    <div className="text-[11px] text-slate-500 dark:text-[#8DA6C4] mt-0.5">
                      {[stmtData.client.location, stmtData.client.national_id].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Loans Shown</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {loanCount} / {totalLoansForClient}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#8DA6C4]">
                    Filter: {activeFilter === 'all' ? 'All Loans' : activeFilter}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Total Disbursed</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {fmtMoney(totalPrincipal)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Total Paid</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-[#4ADE80]">
                    {fmtMoney(totalPaid)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Total Outstanding</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-blue-600 dark:text-[#60A5FA]">
                    {fmtMoney(totalOutstanding)}
                  </div>
                </div>
              </div>

              {loansList.length > 0 && (
                <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl overflow-x-auto">
                  <div className="px-3 py-2 border-b border-slate-200 dark:border-[#1E3552] text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-[#8DA6C4]">
                    Loan Statements Summary
                  </div>
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-[#14263D] text-slate-600 dark:text-[#8DA6C4] uppercase">
                      <tr>
                        <th className="px-3 py-2 text-left">Loan #</th>
                        <th className="px-3 py-2 text-left">Status</th>
                        <th className="px-3 py-2 text-left">Disbursed</th>
                        <th className="px-3 py-2 text-left">Maturity</th>
                        <th className="px-3 py-2 text-right">Principal</th>
                        <th className="px-3 py-2 text-right">Interest</th>
                        <th className="px-3 py-2 text-right">Penalties</th>
                        <th className="px-3 py-2 text-right">Total Paid</th>
                        <th className="px-3 py-2 text-right">Balance Outstanding</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#172C47]">
                      {loansList.map((l: any) => (
                        <tr key={l.loan_id || l.loan_no}>
                          <td className="px-3 py-2 font-semibold">{l.loan_no}</td>
                          <td className="px-3 py-2"><StatusBadge status={l.status} /></td>
                          <td className="px-3 py-2">{l.disbursement_date || l.application_date}</td>
                          <td className="px-3 py-2">{l.maturity_date || '-'}</td>
                          <td className="px-3 py-2 text-right font-mono">{fmtMoney(l.principal)}</td>
                          <td className="px-3 py-2 text-right font-mono">{fmtMoney(l.interest_charged)}</td>
                          <td className="px-3 py-2 text-right font-mono">{fmtMoney(l.fees_charged)}</td>
                          <td className="px-3 py-2 text-right font-mono text-emerald-600 dark:text-[#4ADE80]">{fmtMoney(l.total_paid)}</td>
                          <td className="px-3 py-2 text-right font-mono font-semibold text-blue-600 dark:text-[#60A5FA]">{fmtMoney(l.outstanding_balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-100 dark:bg-[#14263D] font-bold border-t-2 border-slate-300 dark:border-[#1E3552]">
                      <tr>
                        <td colSpan={4} className="px-3 py-2 text-left">
                          Overall Total ({loanCount} {loanCount === 1 ? 'loan' : 'loans'})
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{fmtMoney(totalPrincipal)}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmtMoney(totalInterest)}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmtMoney(totalFees)}</td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-600 dark:text-[#4ADE80]">{fmtMoney(totalPaid)}</td>
                        <td className="px-3 py-2 text-right font-mono text-blue-600 dark:text-[#60A5FA]">{fmtMoney(totalOutstanding)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}

              <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl overflow-x-auto overflow-y-auto max-h-[55vh] print:max-h-none print:overflow-visible">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 z-10 print:static bg-slate-50 dark:bg-[#14263D] text-slate-600 dark:text-[#8DA6C4] text-xs uppercase">
                    <tr>
                      <th className="px-3 py-2.5 text-left">Date</th>
                      <th className="px-3 py-2.5 text-left">Loan #</th>
                      <th className="px-3 py-2.5 text-left">Description</th>
                      <th className="px-3 py-2.5 text-right">Principal</th>
                      <th className="px-3 py-2.5 text-right">Interest</th>
                      <th className="px-3 py-2.5 text-right">Fees / Penalties</th>
                      <th className="px-3 py-2.5 text-right">Payment</th>
                      <th className="px-3 py-2.5 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#172C47]">
                    {normalizedRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-[#8DA6C4]">
                          No loans match the selected filter ({activeFilter}).
                        </td>
                      </tr>
                    ) : (
                      normalizedRows.map((r: any, i: number) => (
                        <tr key={i} className={r.is_section_header ? 'bg-slate-100 dark:bg-[#14263D] font-bold text-blue-600 dark:text-[#60A5FA]' : ''}>
                          <td className="px-3 py-2">{r.date}</td>
                          <td className="px-3 py-2 font-mono text-xs">{r.loan_no}</td>
                          <td className="px-3 py-2">{r.description}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs">{r.principal_charge != null ? fmtMoney(r.principal_charge) : ''}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs">{r.interest_charge != null ? fmtMoney(r.interest_charge) : ''}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs">{r.fee_charge != null ? fmtMoney(r.fee_charge) : ''}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs text-emerald-600 dark:text-[#4ADE80]">{r.payment != null ? fmtMoney(r.payment) : ''}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs font-semibold">{r.balance != null ? fmtMoney(r.balance) : ''}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            );
          })()}
        </div>
      )}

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
            <label className={labelCls}>Average Monthly Income ({getActiveCurrency().code})</label>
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

      {/* Loan History Modal */}
      <Modal
        open={Boolean(historyClient)}
        title={`Loan History — ${historyClient?.first_name} ${historyClient?.last_name} (${historyClient?.client_no})`}
        onClose={() => setHistoryClient(null)}
        widthClass="max-w-3xl"
      >
        <DataTable
          rowKey={(r) => r.id}
          rows={historyLoans}
          columns={[
            { key: 'loan_no', label: 'Loan #' },
            { key: 'application_date', label: 'Applied' },
            { key: 'disbursement_date', label: 'Disbursed' },
            {
              key: 'principal',
              label: 'Principal',
              align: 'right',
              render: (r) => fmtMoney(r.principal),
            },
            { key: 'interest_rate', label: 'Rate %', align: 'right', render: (r) => `${r.interest_rate}%` },
            { key: 'term_months', label: 'Term', align: 'right' },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          ]}
        />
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
