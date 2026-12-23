import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Save, Edit2, Database, Download } from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import { SUPPORTED_CURRENCIES } from '../lib/currencies';
import { DataTable, inputCls, labelCls, Modal, StatusBadge, TabBar } from '../components/ui/Common';

export function SettingsView({
  onToast,
  onCompanyUpdated,
}: {
  onToast: (t: 'success' | 'error', m: string) => void;
  onCompanyUpdated: () => void;
}) {
  const [tab, setTab] = useState('locations');

  // Locations
  const [locations, setLocations] = useState<Array<{ id: number; name: string; active: number }>>([]);
  const [newLoc, setNewLoc] = useState('');
  const [costCenters, setCostCenters] = useState<Array<{ id: number; name: string; active: number }>>([]);
  const [newCostCenter, setNewCostCenter] = useState('');
  const [periods, setPeriods] = useState<Array<{ id: number; name: string; start_date: string; end_date: string; status: 'Open' | 'Closed' }>>([]);
  const [newPeriod, setNewPeriod] = useState({ name: '', start_date: '', end_date: '' });

  // Company profile
  const [company, setCompany] = useState<Record<string, string>>({});
  const [accounts, setAccounts] = useState<any[]>([]);
  const [taxCodes, setTaxCodes] = useState<any[]>([]);
  const [taxForm, setTaxForm] = useState({
    code: '',
    name: '',
    rate_percent: '',
    direction: 'input',
    tax_account_code: '',
  });

  // Database backups
  const [dbInfo, setDbInfo] = useState<{ engine: string; path: string; backup_dir: string; backups: Array<{ filename: string; size_bytes: number; modified_at: string }> } | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [restoringFile, setRestoringFile] = useState('');
  const [dbErr, setDbErr] = useState('');

  const downloadBackupFile = async (url: string, filename: string) => {
    try {
      const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
      const tok = getAuthToken();
      if (tok) headers['Authorization'] = `Bearer ${tok}`;
      const res = await fetch(url, { credentials: 'include', headers });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(txt || `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Backup download failed.');
    }
  };

  // Products
  const [products, setProducts] = useState<any[]>([]);
  const [prodModal, setProdModal] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);
  const [productError, setProductError] = useState('');
  const [editProd, setEditProd] = useState<any | null>(null);
  const [prodForm, setProdForm] = useState({
    name: '',
    interest_method: 'flat',
    interest_rate: '10',
    rate_period: 'month',
    admin_fee_pct: '0',
    application_fee_pct: '0',
    penalty_pct: '5',
    grace_period_days: '3',
    repayment_frequency: 'monthly',
    term_unit_label: 'months',
    phase2_term_months: '',
    phase2_frequency: 'monthly',
    active: true,
  });

  const loadAll = async () => {
    try {
      const [locs, centers, comp, prods, accountingPeriods, coa, taxCodeRows] = await Promise.all([
        apiFetch('/api/settings/locations'),
        apiFetch('/api/accounting/cost-centers'),
        apiFetch<Record<string, string>>('/api/company'),
        apiFetch('/api/settings/products'),
        apiFetch<Array<{ id: number; name: string; start_date: string; end_date: string; status: 'Open' | 'Closed' }>>('/api/accounting/periods'),
        apiFetch<any[]>('/api/accounting/accounts'),
        apiFetch<any[]>('/api/accounting/tax-codes?include_inactive=true'),
      ]);
      setLocations(locs);
      setCostCenters(centers);
      setCompany(comp);
      setProducts(prods);
      setPeriods(accountingPeriods);
      setAccounts(coa);
      setTaxCodes(taxCodeRows);
      apiFetch<any>('/api/system/backups')
        .then((res) => {
          setDbInfo(res);
          setDbErr('');
        })
        .catch((err) => {
          setDbErr(err instanceof Error ? err.message : 'Unable to load backup status (Admin required).');
        });
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load settings.');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const addLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/settings/locations', { method: 'POST', json: { name: newLoc } });
      setNewLoc('');
      onToast('success', 'Location added.');
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed.');
    }
  };

  const toggleLoc = async (loc: { id: number; active: number }) => {
    await apiFetch(`/api/settings/locations/${loc.id}`, {
      method: 'PUT',
      json: { active: !loc.active },
    });
    loadAll();
  };

  const deleteLoc = async (id: number) => {
    await apiFetch(`/api/settings/locations/${id}`, { method: 'DELETE' });
    loadAll();
  };

  const addCostCenter = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiFetch('/api/accounting/cost-centers', { method: 'POST', json: { name: newCostCenter } });
      setNewCostCenter('');
      onToast('success', 'Cost center added.');
      await loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add cost center.');
    }
  };

  const toggleCostCenter = async (center: { id: number; active: number }) => {
    try {
      await apiFetch(`/api/accounting/cost-centers/${center.id}`, {
        method: 'PUT',
        json: { active: !center.active },
      });
      await loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update cost center.');
    }
  };

  const deleteCostCenter = async (id: number) => {
    try {
      await apiFetch(`/api/accounting/cost-centers/${id}`, { method: 'DELETE' });
      onToast('success', 'Cost center deleted.');
      await loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to delete cost center.');
    }
  };

  const savePeriod = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiFetch('/api/accounting/periods', { method: 'POST', json: newPeriod });
      setNewPeriod({ name: '', start_date: '', end_date: '' });
      onToast('success', 'Accounting period created.');
      await loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to create accounting period.');
    }
  };

  const setPeriodStatus = async (period: { id: number; status: 'Open' | 'Closed' }) => {
    try {
      const action = period.status === 'Open' ? 'close' : 'reopen';
      await apiFetch(`/api/accounting/periods/${period.id}/${action}`, { method: 'POST' });
      onToast('success', `Accounting period ${action === 'close' ? 'closed' : 'reopened'}.`);
      await loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update accounting period.');
    }
  };

  const saveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/company', { method: 'PUT', json: company });
      onToast('success', 'Company profile saved.');
      onCompanyUpdated();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Save failed.');
    }
  };

  const createTaxCode = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiFetch('/api/accounting/tax-codes', {
        method: 'POST',
        json: { ...taxForm, rate_percent: Number(taxForm.rate_percent) },
      });
      setTaxForm({ code: '', name: '', rate_percent: '', direction: 'input', tax_account_code: '' });
      onToast('success', 'Tax code created.');
      await loadAll();
    } catch (error) {
      onToast('error', error instanceof Error ? error.message : 'Failed to create tax code.');
    }
  };

  const setTaxCodeActive = async (taxCode: any) => {
    try {
      await apiFetch(`/api/accounting/tax-codes/${taxCode.id}`, {
        method: 'PUT',
        json: { active: !taxCode.active },
      });
      await loadAll();
    } catch (error) {
      onToast('error', error instanceof Error ? error.message : 'Failed to update tax code.');
    }
  };

  const openProdModal = (p?: any) => {
    setProductError('');
    if (p) {
      setEditProd(p);
      setProdForm({
        name: p.name,
        interest_method: p.interest_method,
        interest_rate: String(p.interest_rate),
        rate_period: p.rate_period || 'month',
        admin_fee_pct: String(p.admin_fee_pct || 0),
        application_fee_pct: String(p.application_fee_pct || 0),
        penalty_pct: String(p.penalty_pct || 0),
        grace_period_days: String(p.grace_period_days || 0),
        repayment_frequency: p.repayment_frequency || 'monthly',
        term_unit_label: p.term_unit_label || 'months',
        phase2_term_months: p.phase2_term_months ? String(p.phase2_term_months) : '',
        phase2_frequency: p.phase2_frequency || 'monthly',
        active: Boolean(p.active),
      });
    } else {
      setEditProd(null);
      setProdForm({
        name: '',
        interest_method: 'flat',
        interest_rate: '10',
        rate_period: 'month',
        admin_fee_pct: '0',
        application_fee_pct: '0',
        penalty_pct: '5',
        grace_period_days: '3',
        repayment_frequency: 'monthly',
        term_unit_label: 'months',
        phase2_term_months: '',
        phase2_frequency: 'monthly',
        active: true,
      });
    }
    setProdModal(true);
  };

  const saveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setProductError('');
    if (!prodForm.name.trim()) {
      setProductError('Enter a product name.');
      return;
    }
    const numericFields = [
      ['Interest rate', prodForm.interest_rate],
      ['Admin fee', prodForm.admin_fee_pct],
      ['Application fee', prodForm.application_fee_pct],
      ['Penalty', prodForm.penalty_pct],
      ['Grace period', prodForm.grace_period_days],
    ] as const;
    for (const [label, value] of numericFields) {
      if (value === '' || !Number.isFinite(Number(value))) {
        setProductError(`${label} must be a valid number.`);
        return;
      }
    }
    setSavingProduct(true);
    try {
      const payload = {
        ...prodForm,
        interest_rate: Number(prodForm.interest_rate),
        admin_fee_pct: Number(prodForm.admin_fee_pct),
        application_fee_pct: Number(prodForm.application_fee_pct),
        penalty_pct: Number(prodForm.penalty_pct),
        grace_period_days: Number(prodForm.grace_period_days),
        phase2_term_months:
          prodForm.interest_method === 'interest_only_then_flat' && prodForm.phase2_term_months
            ? Number(prodForm.phase2_term_months)
            : null,
        phase2_frequency:
          prodForm.interest_method === 'interest_only_then_flat' ? prodForm.phase2_frequency : null,
      };
      if (editProd) {
        await apiFetch(`/api/settings/products/${editProd.id}`, { method: 'PUT', json: payload });
        onToast('success', 'Loan product updated.');
      } else {
        await apiFetch('/api/settings/products', { method: 'POST', json: payload });
        onToast('success', 'Loan product created.');
      }
      setProdModal(false);
      await loadAll();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save product.';
      setProductError(message);
      onToast('error', message);
    } finally {
      setSavingProduct(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">System Settings</h2>
        <p className="text-xs text-slate-500 dark:text-[#8DA6C4]">Branches, reporting currency, tax codes, accounting periods &amp; institution setup</p>
      </div>

      <TabBar
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'locations', label: 'Locations' },
          { id: 'cost-centers', label: 'Cost Centers' },
          { id: 'periods', label: 'Accounting Periods' },
          { id: 'company', label: 'Company Profile' },
          { id: 'taxes', label: 'Tax Codes' },
          { id: 'products', label: 'Loan Products' },
          { id: 'backups', label: 'Database Backups' },
        ]}
      />

      {tab === 'locations' && (
        <div className="space-y-4">
          <form onSubmit={addLocation} className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 flex gap-3 items-end">
            <div className="flex-1 max-w-sm">
              <label className={labelCls}>New Branch / Location Name</label>
              <input
                required
                value={newLoc}
                onChange={(e) => setNewLoc(e.target.value)}
                placeholder="e.g. Harare CBD"
                className={inputCls}
              />
            </div>
            <button
              type="submit"
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
            >
              <Plus className="w-4 h-4" /> Add Location
            </button>
          </form>

          <DataTable<any>
            rowKey={(r) => r.id}
            rows={locations}
            columns={[
              { key: 'name', label: 'Location Name' },
              {
                key: 'active',
                label: 'Status',
                render: (r) => <StatusBadge status={r.active ? 'Active' : 'Inactive'} />,
              },
            ]}
            renderActions={(r) => (
              <div className="inline-flex gap-2">
                <button
                  onClick={() => toggleLoc(r)}
                  className="px-2.5 py-1 text-xs rounded bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]"
                >
                  {r.active ? 'Deactivate' : 'Activate'}
                </button>
                <button
                  onClick={() => deleteLoc(r.id)}
                  className="p-1.5 rounded bg-rose-50 dark:bg-[#3E181E] text-rose-600 dark:text-[#F87171] hover:bg-rose-100 dark:hover:bg-[#55222B]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          />
        </div>
      )}

      {tab === 'cost-centers' && (
        <div className="space-y-4">
          <form onSubmit={addCostCenter} className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 flex gap-3 items-end">
            <div className="flex-1 max-w-sm">
              <label className={labelCls}>New Cost Center</label>
              <input
                required
                maxLength={80}
                value={newCostCenter}
                onChange={(event) => setNewCostCenter(event.target.value)}
                placeholder="e.g. Client Operations"
                className={inputCls}
              />
            </div>
            <button type="submit" className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">
              <Plus className="w-4 h-4" /> Add Cost Center
            </button>
          </form>

          <DataTable<any>
            rowKey={(row) => row.id}
            rows={costCenters}
            columns={[
              { key: 'name', label: 'Cost Center' },
              { key: 'active', label: 'Status', render: (row) => <StatusBadge status={row.active ? 'Active' : 'Inactive'} /> },
            ]}
            emptyText="No cost centers configured."
            renderActions={(row) => (
              <div className="inline-flex gap-2">
                <button
                  type="button"
                  onClick={() => toggleCostCenter(row)}
                  className="px-2.5 py-1 text-xs rounded bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]"
                >
                  {row.active ? 'Deactivate' : 'Activate'}
                </button>
                <button
                  type="button"
                  onClick={() => deleteCostCenter(row.id)}
                  className="p-1.5 rounded bg-rose-50 dark:bg-[#3E181E] text-rose-600 dark:text-[#F87171]"
                  title="Delete unused cost center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          />
        </div>
      )}

      {tab === 'periods' && (
        <div className="space-y-4">
          <form onSubmit={savePeriod} className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className={labelCls}>Period Name</label>
              <input required value={newPeriod.name} onChange={(event) => setNewPeriod({ ...newPeriod, name: event.target.value })} className={inputCls} placeholder="e.g. January 2026" />
            </div>
            <div>
              <label className={labelCls}>Start Date</label>
              <input required type="date" value={newPeriod.start_date} onChange={(event) => setNewPeriod({ ...newPeriod, start_date: event.target.value })} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>End Date</label>
              <input required type="date" value={newPeriod.end_date} onChange={(event) => setNewPeriod({ ...newPeriod, end_date: event.target.value })} className={inputCls} />
            </div>
            <button type="submit" className="flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">
              <Plus className="w-4 h-4" /> Add Period
            </button>
          </form>

          <DataTable<any>
            rowKey={(row) => row.id}
            rows={periods}
            columns={[
              { key: 'name', label: 'Period' },
              { key: 'start_date', label: 'From' },
              { key: 'end_date', label: 'To' },
              { key: 'status', label: 'Status', render: (row) => <StatusBadge status={row.status} /> },
            ]}
            emptyText="No accounting periods configured. Postings are only blocked when a period is explicitly closed."
            renderActions={(period) => (
              <button
                type="button"
                onClick={() => setPeriodStatus(period)}
                className={`px-2.5 py-1 text-xs rounded ${period.status === 'Open' ? 'bg-rose-50 text-rose-600 dark:bg-[#3E181E] dark:text-[#F87171]' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'}`}
              >
                {period.status === 'Open' ? 'Close period' : 'Reopen period'}
              </button>
            )}
          />
        </div>
      )}

      {tab === 'company' && (
        <form onSubmit={saveCompany} className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
          {[
            ['company_name', 'Company Name'],
            ['trading_name', 'Trading / Brand Name'],
            ['reg_no', 'Registration No'],
            ['tax_no', 'Tax / BP No'],
            ['nssa_employer_no', 'NSSA Employer No'],
            ['currency_symbol', 'Currency Symbol'],
            ['base_currency_code', 'Functional / Reporting Currency'],
            ['phone', 'Phone'],
            ['email', 'Email'],
            ['website', 'Website'],
            ['address', 'Address'],
            ['bank_name', 'Bank Name'],
            ['bank_account', 'Bank Account'],
          ].map(([key, label]) => (
            <div key={key}>
              <label className={labelCls}>{label}</label>
              {key === 'base_currency_code' ? (
                <select
                  required
                  value={company[key] || ''}
                  onChange={(event) => setCompany({ ...company, [key]: event.target.value })}
                  className={inputCls}
                >
                  <option value="">Select reporting currency</option>
                  {!SUPPORTED_CURRENCIES.some((currency) => currency.code === company[key]) && company[key] && (
                    <option value={company[key]}>{company[key]} (current)</option>
                  )}
                  {SUPPORTED_CURRENCIES.map((currency) => (
                    <option key={currency.code} value={currency.code}>{currency.code} — {currency.name}</option>
                  ))}
                </select>
              ) : (
                <input
                  onChange={(e) => setCompany({ ...company, [key]: e.target.value })}
                  value={company[key] || ''}
                  className={inputCls}
                />
              )}
            </div>
          ))}
          <p className="md:col-span-2 text-xs text-slate-500">
            Set this before the first GL posting. It is the ledger's functional and reporting currency and is locked once journals exist.
          </p>
          <div className="md:col-span-2 flex justify-end">
            <button
              type="submit"
              className="flex items-center gap-1.5 px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              <Save className="w-4 h-4" /> Save Company Profile
            </button>
          </div>
        </form>
      )}

      {tab === 'taxes' && (
        <div className="space-y-4">
          <form onSubmit={createTaxCode} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#1E3552] dark:bg-[#0E1C2E] md:grid-cols-5">
            <div>
              <label className={labelCls}>Tax Code</label>
              <input required maxLength={20} value={taxForm.code} onChange={(event) => setTaxForm({ ...taxForm, code: event.target.value.toUpperCase() })} className={inputCls} placeholder="VAT15" />
            </div>
            <div>
              <label className={labelCls}>Name</label>
              <input required maxLength={100} value={taxForm.name} onChange={(event) => setTaxForm({ ...taxForm, name: event.target.value })} className={inputCls} placeholder="Standard VAT" />
            </div>
            <div>
              <label className={labelCls}>Rate (%)</label>
              <input required type="number" min="0" max="100" step="0.01" value={taxForm.rate_percent} onChange={(event) => setTaxForm({ ...taxForm, rate_percent: event.target.value })} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Tax Direction</label>
              <select value={taxForm.direction} onChange={(event) => setTaxForm({ ...taxForm, direction: event.target.value, tax_account_code: '' })} className={inputCls}>
                <option value="input">Input / Recoverable</option>
                <option value="output">Output / Payable</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Tax GL Account</label>
              <select required value={taxForm.tax_account_code} onChange={(event) => setTaxForm({ ...taxForm, tax_account_code: event.target.value })} className={inputCls}>
                <option value="">Select account</option>
                {accounts.filter((account) => !account.is_control && account.type === (taxForm.direction === 'input' ? 'Asset' : 'Liability')).map((account) => (
                  <option key={account.id} value={account.code}>{account.code} — {account.name}</option>
                ))}
              </select>
            </div>
            <p className="md:col-span-5 text-xs text-slate-500">
              Journal line amounts are tax-inclusive. The system splits the entered gross amount into net and tax; tax posts to this non-control GL account. Configure only rates approved for your institution.
            </p>
            <div className="md:col-span-5 flex justify-end">
              <button type="submit" className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white">
                <Plus className="h-4 w-4" /> Add Tax Code
              </button>
            </div>
          </form>

          <DataTable<any>
            rowKey={(taxCode) => taxCode.id}
            rows={taxCodes}
            columns={[
              { key: 'code', label: 'Code' },
              { key: 'name', label: 'Tax Name' },
              { key: 'rate_percent', label: 'Rate', align: 'right', render: (taxCode) => `${taxCode.rate_percent}%` },
              { key: 'direction', label: 'Direction', render: (taxCode) => taxCode.direction === 'input' ? 'Input / Recoverable' : 'Output / Payable' },
              { key: 'tax_account_code', label: 'Tax GL Account' },
              { key: 'active', label: 'Status', render: (taxCode) => <StatusBadge status={taxCode.active ? 'Active' : 'Inactive'} /> },
            ]}
            emptyText="No tax codes configured. Add a code with its rate, direction, and tax GL account before selecting tax on journal lines."
            renderActions={(taxCode) => (
              <button type="button" onClick={() => setTaxCodeActive(taxCode)} className="rounded bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:bg-[#14263D] dark:text-slate-200">
                {taxCode.active ? 'Deactivate' : 'Activate'}
              </button>
            )}
          />
        </div>
      )}

      {tab === 'products' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              onClick={() => openProdModal()}
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
            >
              <Plus className="w-4 h-4" /> New Loan Product
            </button>
          </div>

          <DataTable<any>
            rowKey={(r) => r.id}
            rows={products}
            columns={[
              { key: 'name', label: 'Product Name', render: (r) => <span className="font-semibold text-slate-900 dark:text-white">{r.name}</span> },
              { key: 'interest_method', label: 'Method' },
              {
                key: 'interest_rate',
                label: 'Rate',
                align: 'right',
                render: (r) => `${r.interest_rate}% / ${r.rate_period}`,
              },
              { key: 'repayment_frequency', label: 'Frequency' },
              { key: 'admin_fee_pct', label: 'Admin %', align: 'right', render: (r) => `${r.admin_fee_pct}%` },
              { key: 'application_fee_pct', label: 'App Fee %', align: 'right', render: (r) => `${r.application_fee_pct}%` },
              { key: 'active', label: 'Status', render: (r) => <StatusBadge status={r.active ? 'Active' : 'Inactive'} /> },
            ]}
            renderActions={(p) => (
              <button
                onClick={() => openProdModal(p)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]"
              >
                <Edit2 className="w-3.5 h-3.5" /> Edit
              </button>
            )}
          />
        </div>
      )}

      {tab === 'backups' && (
        <div className="space-y-4">
          {dbErr && (
            <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-4 py-3 text-xs text-rose-700 dark:text-rose-200">
              {dbErr}
            </div>
          )}
          <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Database className="w-4 h-4 text-blue-600 dark:text-[#60A5FA]" />
                Automatic Daily SQLite Backups
              </div>
              <p className="text-xs text-slate-500 dark:text-[#8DA6C4] mt-1">
                Engine: <span className="font-mono font-semibold">{dbInfo?.engine || (dbErr ? 'unavailable' : 'loading...')}</span> | Live DB:{' '}
                <span className="font-mono">{dbInfo?.path || 'data/microfinance.db'}</span>
              </p>
              <p className="text-xs text-slate-500 dark:text-[#8DA6C4]">
                Daily backups are created automatically once per day in <span className="font-mono">data/backups/</span> (retaining the latest 30 files).
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={backingUp}
                onClick={async () => {
                  setBackingUp(true);
                  try {
                    const res = await apiFetch<any>('/api/system/backups', { method: 'POST' });
                    setDbInfo(res);
                    setDbErr('');
                    onToast('success', 'Database backup created.');
                  } catch (err) {
                    const msg = err instanceof Error ? err.message : 'Backup failed.';
                    setDbErr(msg);
                    onToast('error', msg);
                  } finally {
                    setBackingUp(false);
                  }
                }}
                className="px-3 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
              >
                {backingUp ? 'Backing up...' : 'Create Backup Now'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const dt = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
                  downloadBackupFile('/api/system/db-backup', `microfinance-${dt}.db`);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]"
              >
                <Download className="w-3.5 h-3.5" /> Download .db
              </button>
            </div>
          </div>

          <DataTable<any>
            rowKey={(r) => r.filename}
            rows={dbInfo?.backups || []}
            columns={[
              { key: 'filename', label: 'Backup File' },
              {
                key: 'size_bytes',
                label: 'Size',
                align: 'right',
                render: (r) => `${(Number(r.size_bytes || 0) / 1024).toFixed(1)} KB`,
              },
              { key: 'modified_at', label: 'Created / Updated' },
            ]}
            renderActions={(r) => (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    downloadBackupFile(`/api/system/backups/${encodeURIComponent(r.filename)}/download`, r.filename)
                  }
                  className="px-2 py-1 text-xs rounded bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]"
                >
                  Download
                </button>
                <button
                  type="button"
                  disabled={restoringFile === r.filename}
                  onClick={async () => {
                    if (!window.confirm(`Restore database from ${r.filename}? Current data will be backed up first.`)) return;
                    setRestoringFile(r.filename);
                    try {
                      const res = await apiFetch<any>(`/api/system/backups/${encodeURIComponent(r.filename)}/restore`, {
                        method: 'POST',
                      });
                      setDbInfo(res);
                      onToast('success', `Restored from ${r.filename}. Refreshing...`);
                      setTimeout(() => window.location.reload(), 800);
                    } catch (err) {
                      onToast('error', err instanceof Error ? err.message : 'Restore failed.');
                    } finally {
                      setRestoringFile('');
                    }
                  }}
                  className="px-2 py-1 text-xs rounded bg-amber-50 dark:bg-[#3D2812] text-amber-700 dark:text-[#FBBF24] hover:opacity-90 disabled:opacity-50"
                >
                  {restoringFile === r.filename ? 'Restoring...' : 'Restore'}
                </button>
              </div>
            )}
          />
        </div>
      )}

      <Modal
        open={prodModal}
        title={editProd ? `Edit Product: ${editProd.name}` : 'New Loan Product'}
        onClose={() => setProdModal(false)}
        widthClass="max-w-2xl"
      >
        <form onSubmit={saveProduct} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {productError && (
            <div className="sm:col-span-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
              {productError}
            </div>
          )}
          <div className="sm:col-span-2">
            <label className={labelCls}>Product Name *</label>
            <input
              required
              maxLength={80}
              placeholder="e.g. 12-Month Personal Loan"
              value={prodForm.name}
              onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Interest Method</label>
            <select
              value={prodForm.interest_method}
              onChange={(e) => setProdForm({ ...prodForm, interest_method: e.target.value })}
              className={inputCls}
            >
              <option value="flat">Flat interest</option>
              <option value="reducing_balance">Reducing balance</option>
              <option value="interest_only_balloon">Interest only with balloon</option>
              <option value="interest_only_then_flat">Interest only then flat</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Rate (%)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              max="100"
              value={prodForm.interest_rate}
              onChange={(e) => setProdForm({ ...prodForm, interest_rate: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Rate Period</label>
            <select
              value={prodForm.rate_period}
              onChange={(e) => setProdForm({ ...prodForm, rate_period: e.target.value })}
              className={inputCls}
            >
              <option value="month">month</option>
              <option value="loan_term">loan_term</option>
              <option value="year">year</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Repayment Frequency</label>
            <select
              value={prodForm.repayment_frequency}
              onChange={(e) => setProdForm({ ...prodForm, repayment_frequency: e.target.value })}
              className={inputCls}
            >
              <option value="monthly">monthly</option>
              <option value="biweekly">biweekly</option>
              <option value="weekly">weekly</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Admin Fee (%)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              max="100"
              value={prodForm.admin_fee_pct}
              onChange={(e) => setProdForm({ ...prodForm, admin_fee_pct: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>New-Client Application Fee (%)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              max="100"
              value={prodForm.application_fee_pct}
              onChange={(e) => setProdForm({ ...prodForm, application_fee_pct: e.target.value })}
              className={inputCls}
            />
          </div>
          {prodForm.interest_method === 'interest_only_then_flat' && (
            <>
              <div>
                <label className={labelCls}>Phase 2 Term (Installments)</label>
                <input
                  type="number"
                  min="1"
                  value={prodForm.phase2_term_months}
                  onChange={(e) => setProdForm({ ...prodForm, phase2_term_months: e.target.value })}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Phase 2 Frequency</label>
                <select
                  value={prodForm.phase2_frequency}
                  onChange={(e) => setProdForm({ ...prodForm, phase2_frequency: e.target.value })}
                  className={inputCls}
                >
                  <option value="monthly">monthly</option>
                  <option value="biweekly">biweekly</option>
                  <option value="weekly">weekly</option>
                </select>
              </div>
            </>
          )}
          <div>
            <label className={labelCls}>Penalty (%)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              max="100"
              value={prodForm.penalty_pct}
              onChange={(e) => setProdForm({ ...prodForm, penalty_pct: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Grace Period (days)</label>
            <input
              type="number"
              min="0"
              max="365"
              value={prodForm.grace_period_days}
              onChange={(e) => setProdForm({ ...prodForm, grace_period_days: e.target.value })}
              className={inputCls}
            />
          </div>
          <div className="sm:col-span-2 flex items-center justify-between pt-2">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={prodForm.active}
                onChange={(e) => setProdForm({ ...prodForm, active: e.target.checked })}
              />
              Active Product
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setProdModal(false)}
                className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingProduct}
                className="px-5 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {savingProduct ? 'Saving...' : 'Save Product'}
              </button>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
