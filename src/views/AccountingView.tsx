import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Lock, CheckCircle, AlertCircle, Upload } from 'lucide-react';
import {
  apiFetch,
  canPerm,
  fmtMoney,
  NavIntent,
  parseCsvText,
  PermissionMatrix,
  setActiveCurrency,
  todayStr,
  User,
} from '../lib/api';
import {
  ConfirmModal,
  DataTable,
  inputCls,
  labelCls,
  Modal,
  MoneyInput,
  StatusBadge,
  TabBar,
} from '../components/ui/Common';
import { GlPostingWorkbench, StoredExchangeRate } from '../components/GlPostingWorkbench';
import { AccountingSettingsPanel, AccountingSettingsState } from '../components/AccountingSettingsPanel';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const DEFAULT_ACCOUNTING_SETTINGS: AccountingSettingsState = {
  base_currency_code: 'USD',
  currency_symbol: '$',
  fx_rate_display_mode: 'direct',
  require_treasury_rate: true,
  journal_count: 0,
  currency_locked: false,
  exchange_rate_count: 0,
  open_period_count: 0,
  closed_period_count: 0,
};

export function AccountingView({
  user,
  perms,
  onToast,
  navIntent,
  onCompanyUpdated,
}: {
  user: User;
  perms: PermissionMatrix;
  onToast: (t: 'success' | 'error' | 'info', m: string) => void;
  navIntent?: NavIntent | null;
  onCompanyUpdated?: () => void | Promise<void>;
}) {
  const canEdit = canPerm(perms, user.role, 'Accounting', 'edit');
  const canDelete = canPerm(perms, user.role, 'Accounting', 'delete');
  const canApprove = canPerm(perms, user.role, 'Accounting', 'approve');
  const isAdmin = user.role === 'admin';

  const today = todayStr();
  const yearStart = `${today.slice(0, 4)}-01-01`;

  const [tab, setTab] = useState('journal');
  const [journalSubtab, setJournalSubtab] = useState('batch');
  const [accountingPeriods, setAccountingPeriods] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [locations, setLocations] = useState<string[]>([]);
  const [expCategories, setExpCategories] = useState<any[]>([]);
  const [dimensions, setDimensions] = useState<Array<{ code: string; name: string; active: number }>>([]);
  const [taxCodes, setTaxCodes] = useState<Array<{ id: number; code: string; name: string; rate_percent: number; direction: 'input' | 'output'; tax_account_code: string; active: number }>>([]);
  const [exchangeRates, setExchangeRates] = useState<StoredExchangeRate[]>([]);
  const [acctSettings, setAcctSettings] = useState<AccountingSettingsState>(DEFAULT_ACCOUNTING_SETTINGS);
  const baseCurrency = acctSettings.base_currency_code || 'USD';
  const currencySymbol = acctSettings.currency_symbol || '$';
  const fxDisplayMode = acctSettings.fx_rate_display_mode || 'direct';
  const requireTreasuryRate = acctSettings.require_treasury_rate !== false;
  const fmtBase = (cents: number | null | undefined) => fmtMoney(cents, currencySymbol);

  // Quick posting
  const [qpDate, setQpDate] = useState(today);
  const [qpAccount, setQpAccount] = useState('');
  const [qpDir, setQpDir] = useState<'increase' | 'decrease'>('increase');
  const [qpAmount, setQpAmount] = useState('');
  const [qpOffset, setQpOffset] = useState('');
  const [qpLocation, setQpLocation] = useState('');
  const [qpDesc, setQpDesc] = useState('');
  const [qpRef, setQpRef] = useState('');

  // Quick expense
  const [expCatId, setExpCatId] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(today);
  const [expPaidTo, setExpPaidTo] = useState('');
  const [expDesc, setExpDesc] = useState('');

  // FX Revaluation & Cost Centers
  const [fxAsOfDate, setFxAsOfDate] = useState(today);
  const [fxPnlAccount, setFxPnlAccount] = useState('');
  const [fxFctrAccount, setFxFctrAccount] = useState('');
  const [fxPreview, setFxPreview] = useState<any | null>(null);
  const [fxPreviewBusy, setFxPreviewBusy] = useState(false);
  const [costCenters, setCostCenters] = useState<Array<{ id: number; name: string; active: number }>>([]);

  // Budgets
  const [budgets, setBudgets] = useState<any[]>([]);
  const [reconSources, setReconSources] = useState<Record<string, { description: string }>>({});
  const [budgetModal, setBudgetModal] = useState(false);
  const [editBudgetId, setEditBudgetId] = useState<number | null>(null);
  const [bName, setBName] = useState('');
  const [bYear, setBYear] = useState(today.slice(0, 4));
  const [bNotes, setBNotes] = useState('');
  const [bRows, setBRows] = useState<Array<{ section: string; label: string; account_id: string; recon_source: string; monthly: string[] }>>([]);
  const [reconBudgetId, setReconBudgetId] = useState<string>('');
  const [reconPeriodType, setReconPeriodType] = useState<'monthly' | 'quarterly' | 'ytd'>('ytd');
  const [reconPeriodVal, setReconPeriodVal] = useState('12');
  const [reconData, setReconData] = useState<any | null>(null);

  // Financials
  const [finTab, setFinTab] = useState<'income' | 'income_loc' | 'balance' | 'trial' | 'cashflow'>('income');
  const [finFrom, setFinFrom] = useState(yearStart);
  const [finTo, setFinTo] = useState(today);
  const [finData, setFinData] = useState<any | null>(null);
  const [closeOpen, setCloseOpen] = useState(false);

  // Chart of accounts modal
  const [coaModal, setCoaModal] = useState(false);
  const [coaEdit, setCoaEdit] = useState<any | null>(null);
  const [coaForm, setCoaForm] = useState<{
    code: string;
    name: string;
    type: string;
    is_control: boolean;
    fx_revaluation_treatment: 'pnl' | 'fctr' | 'exclude';
  }>({ code: '', name: '', type: 'Expense', is_control: false, fx_revaluation_treatment: 'exclude' });

  // Postings
  const [postFrom, setPostFrom] = useState(yearStart);
  const [postTo, setPostTo] = useState(today);
  const [postings, setPostings] = useState<{ manual: any[]; all_entries: any[] }>({ manual: [], all_entries: [] });
  const [reversalEntry, setReversalEntry] = useState<any | null>(null);
  const [reversalDate, setReversalDate] = useState(today);
  const [reversalReason, setReversalReason] = useState('');
  const [reversalBusy, setReversalBusy] = useState(false);

  // Account Ledger Drilldown
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerCode, setLedgerCode] = useState('');
  const [ledgerFrom, setLedgerFrom] = useState(yearStart);
  const [ledgerTo, setLedgerTo] = useState(today);
  const [ledgerData, setLedgerData] = useState<any | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  const openAccountLedger = async (code: string, from = finFrom || yearStart, to = finTo || today) => {
    setLedgerCode(code);
    setLedgerFrom(from);
    setLedgerTo(to);
    setLedgerOpen(true);
    setLedgerLoading(true);
    try {
      const res = await apiFetch(
        `/api/accounting/accounts/${encodeURIComponent(code)}/ledger?date_from=${encodeURIComponent(from)}&date_to=${encodeURIComponent(to)}`
      );
      setLedgerData(res);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load account ledger.');
    } finally {
      setLedgerLoading(false);
    }
  };

  const loadBase = async () => {
    try {
      const [accRes, locRes, catRes, budRes, centerRes, dimensionRes, company, periodRes, rateRes, taxCodeRows, settingsRes] = await Promise.all([
        apiFetch<any[]>('/api/accounting/accounts'),
        apiFetch<any[]>('/api/settings/locations?active_only=true'),
        apiFetch<any[]>('/api/accounting/expense-categories'),
        apiFetch<{ budgets: any[]; recon_sources: Record<string, { description: string }> }>('/api/budgets'),
        apiFetch<Array<{ id: number; name: string; active: number }>>('/api/accounting/cost-centers?active_only=true'),
        apiFetch<Array<{ code: string; name: string; active: number }>>('/api/accounting/dimensions?active_only=true'),
        apiFetch<Record<string, string>>('/api/company'),
        apiFetch<any[]>('/api/accounting/periods'),
        apiFetch<StoredExchangeRate[]>('/api/accounting/exchange-rates'),
        apiFetch<Array<{ id: number; code: string; name: string; rate_percent: number; direction: 'input' | 'output'; tax_account_code: string; active: number }>>('/api/accounting/tax-codes'),
        apiFetch<AccountingSettingsState>('/api/accounting/settings').catch(() => null),
      ]);
      setAccounts(accRes);
      setFxPnlAccount((current) => current || accRes.find((account) => !account.is_control && ['Income', 'Expense'].includes(account.type))?.code || '');
      setFxFctrAccount((current) => current || accRes.find((account) => !account.is_control && account.type === 'Equity')?.code || '');
      setQpOffset((current) =>
        accRes.some((account) => !account.is_control && account.code === current)
          ? current
          : accRes.find((account) => !account.is_control)?.code || ''
      );
      setLocations(locRes.map((l) => l.name));
      setExpCategories(catRes);
      if (!expCatId && catRes.length > 0) setExpCatId(String(catRes[0].id));
      setBudgets(budRes.budgets);
      setReconSources(budRes.recon_sources);
      setCostCenters(centerRes);
      setDimensions(dimensionRes);
      setAccountingPeriods(periodRes);
      setExchangeRates(rateRes);
      setTaxCodes(taxCodeRows);
      if (settingsRes) {
        setAcctSettings(settingsRes);
        setActiveCurrency(settingsRes.base_currency_code, settingsRes.currency_symbol);
      } else {
        const nextCode = (company.base_currency_code || 'USD').toUpperCase();
        const nextSymbol = company.currency_symbol || '$';
        setAcctSettings((prev) => ({
          ...prev,
          base_currency_code: nextCode,
          currency_symbol: nextSymbol,
        }));
        setActiveCurrency(nextCode, nextSymbol);
      }
      await onCompanyUpdated?.();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load accounting data.');
    }
  };

  useEffect(() => {
    loadBase();
  }, []);

  useEffect(() => {
    if (!navIntent || navIntent.page !== 'accounting') return;
    if (navIntent.tab) setTab(navIntent.tab);
  }, [navIntent]);

  const loadFinancials = async (ft = finTab) => {
    try {
      let url = '';
      if (ft === 'income') url = `/api/financials/income-statement?date_from=${finFrom}&date_to=${finTo}`;
      else if (ft === 'income_loc') url = `/api/financials/income-statement-location?date_from=${finFrom}&date_to=${finTo}`;
      else if (ft === 'balance') url = `/api/financials/balance-sheet?as_of=${finTo}`;
      else if (ft === 'trial') url = `/api/financials/trial-balance?as_of=${finTo}`;
      else url = `/api/financials/cash-flow?date_from=${finFrom}&date_to=${finTo}`;
      setFinData(await apiFetch(url));
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load statement.');
    }
  };

  useEffect(() => {
    if (tab === 'financials') loadFinancials(finTab);
    if (tab === 'postings' || (tab === 'journal' && ['register', 'dimensional', 'posting-groups'].includes(journalSubtab))) {
      apiFetch<any>(`/api/accounting/postings?date_from=${postFrom}&date_to=${postTo}`)
        .then(setPostings)
        .catch((error) => onToast('error', error instanceof Error ? error.message : 'Failed to load journal register.'));
    }
    if (tab === 'journal' && journalSubtab === 'periods') {
      apiFetch<any[]>('/api/accounting/periods')
        .then(setAccountingPeriods)
        .catch((error) => onToast('error', error instanceof Error ? error.message : 'Failed to load accounting periods.'));
    }
  }, [tab, finTab, journalSubtab]);

  const submitQuickPosting = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/accounting/quick-posting', {
        method: 'POST',
        json: {
          entry_date: qpDate,
          account: qpAccount,
          direction: qpDir,
          amount: qpAmount,
          offset_account: qpOffset,
          location: qpLocation || null,
          description: qpDesc,
          reference: qpRef,
        },
      });
      onToast('success', 'Quick entry submitted for independent approval.');
      setQpAmount('');
      setQpDesc('');
      setQpRef('');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Quick posting failed.');
    }
  };

  const submitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/accounting/expenses', {
        method: 'POST',
        json: {
          category_id: Number(expCatId),
          amount: expAmount,
          expense_date: expDate,
          paid_to: expPaidTo,
          description: expDesc,
        },
      });
      onToast('success', 'Expense recorded and posted to GL.');
      setExpAmount('');
      setExpPaidTo('');
      setExpDesc('');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Expense failed.');
    }
  };



  const previewFxRevaluation = async () => {
    setFxPreviewBusy(true);
    try {
      const preview = await apiFetch<any>('/api/accounting/fx-revaluation/preview', {
        method: 'POST',
        json: {
          as_of_date: fxAsOfDate,
          pnl_offset_account: fxPnlAccount,
          fctr_offset_account: fxFctrAccount,
        },
      });
      setFxPreview(preview);
      if (preview.errors?.length) onToast('error', preview.errors.join(' '));
    } catch (error) {
      setFxPreview(null);
      onToast('error', error instanceof Error ? error.message : 'FX revaluation preview failed.');
    } finally {
      setFxPreviewBusy(false);
    }
  };

  const submitFxRevaluation = async () => {
    setFxPreviewBusy(true);
    try {
      const response = await apiFetch<any>('/api/accounting/fx-revaluation', {
        method: 'POST',
        json: {
          as_of_date: fxAsOfDate,
          pnl_offset_account: fxPnlAccount,
          fctr_offset_account: fxFctrAccount,
        },
      });
      onToast('success', `${response.count} FX revaluation journal(s) submitted for independent approval.`);
      setFxPreview(null);
    } catch (error) {
      onToast('error', error instanceof Error ? error.message : 'FX revaluation could not be submitted.');
    } finally {
      setFxPreviewBusy(false);
    }
  };



  const requestJournalReversal = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!reversalEntry) return;
    setReversalBusy(true);
    try {
      await apiFetch(`/api/accounting/journal-entries/${reversalEntry.id}/reverse`, {
        method: 'POST',
        json: { entry_date: reversalDate, reason: reversalReason },
      });
      onToast('success', 'Reversal submitted for independent approval.');
      setReversalEntry(null);
      setReversalReason('');
      const refreshed = await apiFetch<any>(`/api/accounting/postings?date_from=${postFrom}&date_to=${postTo}`);
      setPostings(refreshed);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to submit reversal.');
    } finally {
      setReversalBusy(false);
    }
  };



  const openBudgetEditor = async (b?: any) => {
    if (b) {
      const detail = await apiFetch<any>(`/api/budgets/${b.id}`);
      setEditBudgetId(b.id);
      setBName(detail.budget.name);
      setBYear(String(detail.budget.year));
      setBNotes(detail.budget.notes || '');
      setBRows(
        detail.items.map((it: any) => ({
          section: it.section || 'Revenue',
          label: it.label,
          account_id: it.account_id ? String(it.account_id) : '',
          recon_source: it.extra?.['Recon Source'] || '',
          monthly: it.monthly.map((c: number) => (c / 100).toFixed(2)),
        }))
      );
    } else {
      setEditBudgetId(null);
      setBName(`${today.slice(0, 4)} Operating Budget`);
      setBYear(today.slice(0, 4));
      setBNotes('');
      setBRows([
        { section: 'Revenue', label: 'Loan Interest Income', account_id: '', recon_source: '', monthly: new Array(12).fill('0.00') },
        { section: 'Expenditure', label: 'Salaries & Wages', account_id: '', recon_source: '', monthly: new Array(12).fill('0.00') },
      ]);
    }
    setBudgetModal(true);
  };

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name: bName,
        year: Number(bYear),
        notes: bNotes,
        sections: bRows.map((r) => ({
          section: r.section,
          label: r.label,
          account_id: r.account_id ? Number(r.account_id) : null,
          monthly: r.monthly.map((v) => Number(v || 0)),
          extra: r.recon_source ? { 'Recon Source': r.recon_source } : undefined,
        })),
      };
      if (editBudgetId) {
        await apiFetch(`/api/budgets/${editBudgetId}`, { method: 'PUT', json: payload });
      } else {
        await apiFetch('/api/budgets', { method: 'POST', json: payload });
      }
      onToast('success', 'Budget saved.');
      setBudgetModal(false);
      loadBase();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save budget.');
    }
  };

  const handleImportBudgetCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const parsed = parseCsvText(await file.text());
    if (parsed.length === 0) return onToast('error', 'No rows found in budget CSV.');
    setBRows(
      parsed.map((r) => ({
        section: r.section || 'General',
        label: r.label || r.account || '',
        account_id: '',
        recon_source: r.recon_source || '',
        monthly: MONTHS.map((m) => r[m.toLowerCase()] || '0.00'),
      }))
    );
    onToast('info', `Loaded ${parsed.length} rows from CSV.`);
  };

  const runRecon = async (bId = reconBudgetId) => {
    if (!bId) return;
    try {
      const res = await apiFetch(
        `/api/budgets/${bId}/reconciliation?period_type=${reconPeriodType}&period_value=${reconPeriodVal}`
      );
      setReconData(res);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Reconciliation failed.');
    }
  };

  const handleClosePeriod = async () => {
    try {
      const res = await apiFetch<any>('/api/financials/close-period', {
        method: 'POST',
        json: { date_from: finFrom, date_to: finTo },
      });
      onToast('success', `Period closed to 3200 P&L Account (Net Income: ${fmtBase(res.net_income)}).`);
      setCloseOpen(false);
      loadFinancials(finTab);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Period close failed.');
    }
  };

  const saveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (coaEdit) {
        await apiFetch(`/api/accounting/accounts/${coaEdit.id}`, { method: 'PUT', json: coaForm });
      } else {
        await apiFetch('/api/accounting/accounts', {
          method: 'POST',
          json: {
            name: coaForm.name,
            type: coaForm.type,
            is_control: coaForm.is_control,
            fx_revaluation_treatment: coaForm.fx_revaluation_treatment,
          },
        });
      }
      onToast('success', 'Chart of accounts updated.');
      setCoaModal(false);
      loadBase();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed.');
    }
  };

  useEffect(() => {
    if (!coaModal || coaEdit) return;
    let active = true;
    apiFetch<{ code: string }>(`/api/accounting/accounts/next-code?type=${encodeURIComponent(coaForm.type)}`)
      .then(({ code }) => {
        if (active) setCoaForm((form) => ({ ...form, code }));
      })
      .catch((err) => {
        if (active) onToast('error', err instanceof Error ? err.message : 'Failed to generate account code.');
      });
    return () => {
      active = false;
    };
  }, [coaModal, coaEdit, coaForm.type]);

  const coaTabs = [
    { id: 'journal', label: 'GL Posting Workbench' },
    { id: 'quick', label: 'Quick Posting & Expenses' },
    { id: 'budgets', label: 'Budgets & Reconciliation' },
    { id: 'financials', label: 'Financial Statements' },
    ...(isAdmin ? [{ id: 'coa', label: 'Chart of Accounts' }] : []),
    { id: 'postings', label: 'Recent Postings' },
    { id: 'settings', label: 'Accounting Settings' },
  ];
  const dimensionSummary = dimensions.flatMap((dimension) => {
    const values = new Map<string, { dimension: string; value: string; debit: number; credit: number; lines: number }>();
    for (const entry of postings.all_entries || []) {
      for (const line of entry.lines || []) {
        const value = String(line.dimensions?.[dimension.code] || '').trim();
        if (!value) continue;
        const key = `${dimension.code}:${value}`;
        const row = values.get(key) || { dimension: dimension.name, value, debit: 0, credit: 0, lines: 0 };
        row.debit += Number(line.debit || 0);
        row.credit += Number(line.credit || 0);
        row.lines += 1;
        values.set(key, row);
      }
    }
    return [...values.values()];
  });
  const postingGroupSummary = (postings.all_entries || []).reduce((summary: Record<string, { count: number; debit: number }>, entry: any) => {
    const group = entry.posting_group || entry.source_type || 'system';
    const row = summary[group] || { count: 0, debit: 0 };
    row.count += 1;
    row.debit += (entry.lines || []).reduce((total: number, line: any) => total + Number(line.debit || 0), 0);
    summary[group] = row;
    return summary;
  }, {});

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">Accounting &amp; General Ledger</h1>
        <p className="text-xs text-slate-500 dark:text-[#8DA6C4]">Double-entry ledger, operating expenses, budgeting &amp; audited financial statements</p>
      </div>

      <TabBar active={tab} onChange={setTab} tabs={coaTabs} />

      {/* QUICK POSTING & EXPENSES */}
      {tab === 'quick' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form onSubmit={submitQuickPosting} className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-bold text-blue-600 dark:text-[#60A5FA]">Quick Ledger Entry</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>Date</label>
                <input type="date" value={qpDate} onChange={(e) => setQpDate(e.target.value)} className={inputCls} required />
              </div>
              <div>
                <label className={labelCls}>Direction</label>
                <select value={qpDir} onChange={(e) => setQpDir(e.target.value as any)} className={inputCls}>
                  <option value="increase">Increase Account</option>
                  <option value="decrease">Decrease Account</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Target Account *</label>
                <select value={qpAccount} onChange={(e) => setQpAccount(e.target.value)} className={inputCls} required>
                  <option value="">-- Select Account --</option>
                  {accounts.filter((a) => !a.is_control).map((a) => (
                    <option key={a.id} value={a.code}>{a.code} - {a.name} ({a.type})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Offset Account</label>
                <select value={qpOffset} onChange={(e) => setQpOffset(e.target.value)} className={inputCls}>
                  {accounts.filter((a) => !a.is_control).map((a) => (
                    <option key={a.id} value={a.code}>{a.code} - {a.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Amount ({baseCurrency}) *</label>
                <MoneyInput value={qpAmount} onChange={setQpAmount} />
              </div>
              <div>
                <label className={labelCls}>Branch / Location</label>
                <select value={qpLocation} onChange={(e) => setQpLocation(e.target.value)} className={inputCls}>
                  <option value="">(Unallocated)</option>
                  {locations.map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              </div>
              <div className="col-span-2">
                <label className={labelCls}>Description *</label>
                <input required value={qpDesc} onChange={(e) => setQpDesc(e.target.value)} className={inputCls} />
              </div>
              <div className="col-span-2">
                <label className={labelCls}>Reference</label>
                <input value={qpRef} onChange={(e) => setQpRef(e.target.value)} className={inputCls} />
              </div>
            </div>
            {qpAccount && qpAccount === qpOffset && (
              <p className="text-xs text-rose-600 dark:text-rose-400">Choose different target and offset accounts.</p>
            )}
            {canEdit && (
              <div className="flex justify-end">
                <button type="submit" disabled={qpAccount === qpOffset} className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40">
                  Submit for Approval
                </button>
              </div>
            )}
          </form>

          <form onSubmit={submitExpense} className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-bold text-amber-600 dark:text-[#FBBF24]">Record Operating Expense</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>Category *</label>
                <select value={expCatId} onChange={(e) => setExpCatId(e.target.value)} className={inputCls} required>
                  {expCategories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Amount ({baseCurrency}) *</label>
                <MoneyInput value={expAmount} onChange={setExpAmount} />
              </div>
              <div>
                <label className={labelCls}>Expense Date</label>
                <input type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} className={inputCls} required />
              </div>
              <div>
                <label className={labelCls}>Paid To</label>
                <input value={expPaidTo} onChange={(e) => setExpPaidTo(e.target.value)} className={inputCls} />
              </div>
              <div className="col-span-2">
                <label className={labelCls}>Description</label>
                <input value={expDesc} onChange={(e) => setExpDesc(e.target.value)} className={inputCls} />
              </div>
            </div>
            {canEdit && (
              <div className="flex justify-end">
                <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white">
                  Record Expense
                </button>
              </div>
            )}
          </form>
        </div>
      )}

      {/* JOURNAL ENTRY */}
      {tab === 'journal' && (
        <div className="-mt-2 overflow-x-auto border-b border-slate-200 dark:border-[#1E3552]">
          <div className="flex min-w-max gap-5">
            {[
              ['batch', 'Batch Entry'],
              ['register', 'Journal Register'],
              ['fx', 'RBZ FX & FCTR Close'],
              ['dimensional', 'Dimensional Summary'],
              ['dimensions', 'Dimensions'],
              ['posting-groups', 'Posting Groups'],
              ['periods', 'Periods & Controls'],
            ].map(([id, label]) => (
              <button
                type="button"
                key={id}
                onClick={() => setJournalSubtab(id)}
                className={`border-b-2 px-1 pb-2.5 text-xs font-medium whitespace-nowrap ${
                  journalSubtab === id
                    ? 'border-blue-600 text-blue-700 dark:text-[#60A5FA]'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {tab === 'journal' && journalSubtab === 'dimensional' && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Dimensional Summary</h3>
            <p className="text-xs text-slate-500">Posted activity grouped by the dimensions assigned to journal lines in the selected reporting period.</p>
          </div>
          <DataTable<any>
            rowKey={(row) => `${row.dimension}:${row.value}`}
            rows={dimensionSummary}
            columns={[
              { key: 'dimension', label: 'Dimension' },
              { key: 'value', label: 'Value' },
              { key: 'lines', label: 'Lines', align: 'right' },
              { key: 'debit', label: 'Debits', align: 'right', render: (row) => fmtBase(row.debit) },
              { key: 'credit', label: 'Credits', align: 'right', render: (row) => fmtBase(row.credit) },
            ]}
            emptyText="No dimensional activity in the current register range. Configure dimensions and assign values on journal lines."
          />
        </div>
      )}

      {tab === 'journal' && journalSubtab === 'dimensions' && (
        <div className="space-y-3">
          <DataTable<any>
            rowKey={(dimension) => dimension.code}
            rows={dimensions}
            columns={[
              { key: 'name', label: 'Dimension' },
              { key: 'code', label: 'Code', render: (dimension) => <span className="font-mono">{dimension.code}</span> },
              { key: 'active', label: 'Status', render: (dimension) => dimension.active ? 'Active' : 'Inactive' },
              { key: 'usage', label: 'Use' , render: (dimension) => dimension.code === 'department' || dimension.code === 'project' || dimension.code === 'product' ? 'Line-level tag' : 'Configured line-level tag' },
            ]}
            emptyText="No dimensions configured."
          />
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200">
            Branch/location and cost center are also available on every journal line. Manage cost-center values in Institution Settings.
          </div>
        </div>
      )}

      {tab === 'journal' && journalSubtab === 'posting-groups' && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Automated Posting Groups</h3>
            <p className="text-xs text-slate-500">Operational modules post through their configured GL mappings. Manual journals cannot post directly to control accounts.</p>
          </div>
          <DataTable<any>
            rowKey={(row) => row.group}
            rows={Object.keys(postingGroupSummary).map((group) => ({ group, ...postingGroupSummary[group] }))}
            columns={[
              { key: 'group', label: 'Posting Group' },
              { key: 'count', label: 'Posted Journals', align: 'right' },
              { key: 'debit', label: 'Total Debit Impact', align: 'right', render: (row) => fmtBase(row.debit) },
            ]}
            emptyText="Posting groups will appear after operational transactions have been posted."
          />
        </div>
      )}

      {tab === 'journal' && journalSubtab === 'periods' && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Periods &amp; Controls</h3>
              <p className="text-xs text-slate-500">Posting is blocked for dates inside closed accounting periods.</p>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setTab('settings')}
                className="text-xs font-semibold text-blue-600 hover:underline dark:text-[#60A5FA]"
              >
                Manage periods in Accounting Settings →
              </button>
            )}
          </div>
          <DataTable<any>
            rowKey={(period) => period.id}
            rows={accountingPeriods}
            columns={[
              { key: 'name', label: 'Accounting Period' },
              { key: 'start_date', label: 'From' },
              { key: 'end_date', label: 'To' },
              { key: 'status', label: 'Status', render: (period) => <StatusBadge status={period.status} /> },
            ]}
            emptyText="No accounting periods configured. Posting remains open until a period is closed."
          />
        </div>
      )}

      {tab === 'journal' && journalSubtab === 'batch' && (
        <GlPostingWorkbench
          userId={user.id}
          canEdit={canEdit}
          baseCurrency={baseCurrency}
          currencySymbol={currencySymbol}
          fxDisplayMode={fxDisplayMode}
          requireTreasuryRate={requireTreasuryRate}
          accounts={accounts}
          locations={locations}
          costCenters={costCenters}
          dimensions={dimensions}
          taxCodes={taxCodes}
          accountingPeriods={accountingPeriods}
          exchangeRates={exchangeRates}
          onExchangeRatesChange={setExchangeRates}
          onOpenSettings={() => setTab('settings')}
          onToast={onToast}
          onSubmitted={() => {
            void loadBase();
            apiFetch<any>(`/api/accounting/postings?date_from=${postFrom}&date_to=${postTo}`)
              .then(setPostings)
              .catch(() => {});
          }}
        />
      )}

      {(tab === 'fx-revaluation' || (tab === 'journal' && journalSubtab === 'fx')) && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Foreign Currency Month-End Revaluation</h3>
            <p className="mt-1 text-xs text-slate-500">
              Revalues explicitly classified foreign-currency account balances using the RBZ rate for the selected date.
              P&amp;L adjustments use the selected gain/loss account; foreign-operation balances marked FCTR use the OCI account.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <div>
              <label className={labelCls}>As at Date</label>
              <input type="date" value={fxAsOfDate} onChange={(event) => { setFxAsOfDate(event.target.value); setFxPreview(null); }} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>FX Gain / Loss Account</label>
              <select value={fxPnlAccount} onChange={(event) => { setFxPnlAccount(event.target.value); setFxPreview(null); }} className={inputCls}>
                <option value="">Select P&amp;L account</option>
                {accounts.filter((account) => !account.is_control && ['Income', 'Expense'].includes(account.type)).map((account) => (
                  <option key={account.id} value={account.code}>{account.code} - {account.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>FCTR / OCI Account</label>
              <select value={fxFctrAccount} onChange={(event) => { setFxFctrAccount(event.target.value); setFxPreview(null); }} className={inputCls}>
                <option value="">Select Equity account</option>
                {accounts.filter((account) => !account.is_control && account.type === 'Equity').map((account) => (
                  <option key={account.id} value={account.code}>{account.code} - {account.name}</option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <button type="button" onClick={previewFxRevaluation} disabled={!canEdit || fxPreviewBusy} className="w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {fxPreviewBusy ? 'Calculating…' : 'Preview Revaluation'}
              </button>
            </div>
          </div>
          <div className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-200">
            Set each relevant chart account’s FX treatment in Chart of Accounts. FCTR/OCI is only appropriate for qualifying foreign operations;
            this account-balance revaluation does not replace a complete IAS 21 foreign-operation translation.
            Any resulting journals still require independent approval.
          </div>
          {fxPreview && (
            <div className="space-y-3">
              {fxPreview.errors?.length > 0 && (
                <ul className="list-disc rounded border border-rose-300 bg-rose-50 p-3 pl-7 text-xs text-rose-900 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
                  {fxPreview.errors.map((error: string, index: number) => <li key={index}>{error}</li>)}
                </ul>
              )}
              {fxPreview.entries?.length === 0 && !fxPreview.errors?.length && (
                <p className="rounded border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
                  No FX adjustment is required for the selected date.
                </p>
              )}
              {fxPreview.entries?.map((entry: any) => (
                <div key={entry.currency} className="overflow-x-auto rounded-lg border border-slate-200 dark:border-[#1E3552]">
                  <div className="flex flex-wrap justify-between gap-2 bg-slate-50 px-3 py-2 text-xs dark:bg-[#14263D]">
                    <strong>{entry.currency} → {fxPreview.base_currency} @ {entry.exchange_rate}</strong>
                    <span>Dr {fmtBase(entry.debit_total)} · Cr {fmtBase(entry.credit_total)}</span>
                  </div>
                  <table className="w-full text-xs">
                    <thead><tr className="text-left text-slate-500"><th className="px-3 py-1">Account</th><th className="px-3 py-1 text-right">Debit</th><th className="px-3 py-1 text-right">Credit</th></tr></thead>
                    <tbody>
                      {entry.lines.map((line: any, index: number) => {
                        const account = accounts.find((item) => item.code === line.account);
                        return <tr key={`${line.account}-${index}`} className="border-t border-slate-100 dark:border-[#172C47]">
                          <td className="px-3 py-1">{line.account} - {account?.name || 'Unknown account'}</td>
                          <td className="px-3 py-1 text-right font-mono">{line.debit ? fmtBase(line.debit) : '—'}</td>
                          <td className="px-3 py-1 text-right font-mono">{line.credit ? fmtBase(line.credit) : '—'}</td>
                        </tr>;
                      })}
                    </tbody>
                  </table>
                </div>
              ))}
              {canEdit && fxPreview.entries?.length > 0 && !fxPreview.errors?.length && (
                <div className="flex justify-end">
                  <button type="button" onClick={submitFxRevaluation} disabled={fxPreviewBusy} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                    Submit Revaluation Journals for Approval
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* BUDGETS */}
      {tab === 'budgets' && (
        <div className="space-y-5">
          <div className="flex justify-between items-center">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Annual Operating Budgets</h3>
            {canEdit && (
              <button
                onClick={() => openBudgetEditor()}
                className="flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
              >
                <Plus className="w-4 h-4" /> Create Budget
              </button>
            )}
          </div>

          <DataTable<any>
            rowKey={(r) => r.id}
            rows={budgets}
            columns={[
              { key: 'year', label: 'Year' },
              { key: 'name', label: 'Budget Name', render: (r) => <span className="font-semibold text-slate-900 dark:text-white">{r.name}</span> },
              { key: 'total_income_budget', label: 'Income Budget', align: 'right', render: (r) => fmtBase(r.total_income_budget) },
              { key: 'total_expense_budget', label: 'Expense Budget', align: 'right', render: (r) => fmtBase(r.total_expense_budget) },
              { key: 'notes', label: 'Notes' },
            ]}
            renderActions={(b) => (
              <div className="inline-flex gap-1.5">
                <button
                  onClick={() => {
                    setReconBudgetId(String(b.id));
                    runRecon(String(b.id));
                  }}
                  className="px-2.5 py-1 text-xs rounded bg-emerald-50 dark:bg-[#113825] text-emerald-700 dark:text-[#4ADE80]"
                >
                  Vs Actual
                </button>
                {canEdit && (
                  <button
                    onClick={() => openBudgetEditor(b)}
                    className="px-2.5 py-1 text-xs rounded bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]"
                  >
                    Edit
                  </button>
                )}
                {canDelete && (
                  <button
                    onClick={async () => {
                      await apiFetch(`/api/budgets/${b.id}`, { method: 'DELETE' });
                      loadBase();
                    }}
                    className="p-1.5 rounded bg-rose-50 dark:bg-[#3E181E] text-rose-600 dark:text-[#F87171]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          />

          <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className={labelCls}>Budget to Reconcile</label>
                <select value={reconBudgetId} onChange={(e) => setReconBudgetId(e.target.value)} className={inputCls}>
                  <option value="">-- Select Budget --</option>
                  {budgets.map((b) => (
                    <option key={b.id} value={b.id}>{b.year} — {b.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Period Type</label>
                <select value={reconPeriodType} onChange={(e) => setReconPeriodType(e.target.value as any)} className={inputCls}>
                  <option value="ytd">YTD</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Period # (Month 1-12 or Q 1-4)</label>
                <input type="number" min="1" max="12" value={reconPeriodVal} onChange={(e) => setReconPeriodVal(e.target.value)} className={inputCls} />
              </div>
              <button onClick={() => runRecon()} className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">
                Reconcile
              </button>
            </div>

            {reconData && (
              <div className="space-y-3">
                <div className="text-xs font-semibold text-blue-600 dark:text-[#60A5FA]">
                  {reconData.period_label} ({reconData.date_from} to {reconData.date_to}) — Net Budget: {fmtBase(reconData.net_budgeted)} | Net Actual: {fmtBase(reconData.net_actual)}
                </div>
                <DataTable<any>
                  rowKey={(_r, i) => i}
                  rows={reconData.items || []}
                  exportName="budget_vs_actual"
                  columns={[
                    { key: 'section', label: 'Section' },
                    { key: 'label', label: 'Line Item' },
                    { key: 'budgeted_full_year', label: 'Full Year', align: 'right', render: (r) => fmtBase(r.budgeted_full_year) },
                    { key: 'budgeted_to_date', label: 'Budgeted', align: 'right', render: (r) => fmtBase(r.budgeted_to_date) },
                    { key: 'actual_to_date', label: 'Actual', align: 'right', render: (r) => r.actual_to_date !== null ? fmtBase(r.actual_to_date) : '-' },
                    {
                      key: 'variance',
                      label: 'Variance',
                      align: 'right',
                      render: (r) =>
                        r.variance !== null ? (
                          <span className={r.variance >= 0 ? 'text-emerald-600 dark:text-[#4ADE80]' : 'text-rose-600 dark:text-[#F87171]'}>
                            {fmtBase(r.variance)}
                          </span>
                        ) : (
                          '-'
                        ),
                    },
                  ]}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* FINANCIAL STATEMENTS */}
      {tab === 'financials' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {[
                ['income', 'Income Statement'],
                ['income_loc', 'By Location Matrix'],
                ['balance', 'Balance Sheet'],
                ['trial', 'Trial Balance'],
                ['cashflow', 'Cash Flow'],
              ].map(([id, lbl]) => (
                <button
                  key={id}
                  onClick={() => setFinTab(id as any)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    finTab === id
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1A314E]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-2">
              {finTab !== 'balance' && finTab !== 'trial' && (
                <div>
                  <label className={labelCls}>From</label>
                  <input type="date" value={finFrom} onChange={(e) => setFinFrom(e.target.value)} className={inputCls} />
                </div>
              )}
              <div>
                <label className={labelCls}>{finTab === 'balance' || finTab === 'trial' ? 'As Of' : 'To'}</label>
                <input type="date" value={finTo} onChange={(e) => setFinTo(e.target.value)} className={inputCls} />
              </div>
              <button onClick={() => loadFinancials(finTab)} className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">
                Generate
              </button>
              {canApprove && (
                <button
                  onClick={() => setCloseOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-2 text-sm font-semibold rounded-lg bg-amber-50 dark:bg-[#3D2812] text-amber-700 dark:text-[#FBBF24] border border-amber-300 dark:border-[#F2994A]/50"
                >
                  <Lock className="w-3.5 h-3.5" /> Close Period to 3200
                </button>
              )}
            </div>
          </div>

          {finData && finTab === 'income' && (
            <div className="grid grid-cols-1 gap-4">
              <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-emerald-600 dark:text-[#4ADE80]">Income</h4>
                  <span className="text-[11px] text-slate-400">Click row for ledger</span>
                </div>
                {(finData.income || []).map((l: any) => (
                  <button
                    type="button"
                    key={l.code}
                    onClick={() => openAccountLedger(l.code, finFrom, finTo)}
                    className="w-full flex justify-between text-sm py-1.5 px-1.5 -mx-1.5 rounded hover:bg-slate-50 dark:hover:bg-[#14263D] border-b border-slate-100 dark:border-[#172C47] text-left"
                  >
                    <span className="text-slate-800 dark:text-[#E6EEF8]">{l.code} - {l.name}</span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtBase(l.amount)}</span>
                  </button>
                ))}
                <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2">
                  <span>Total Income</span>
                  <span className="font-mono tabular-nums">{fmtBase(finData.total_income)}</span>
                </div>
              </div>
              <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-rose-600 dark:text-[#F87171]">Expenses</h4>
                  <span className="text-[11px] text-slate-400">Click row for ledger</span>
                </div>
                {(finData.expenses || []).map((l: any) => (
                  <button
                    type="button"
                    key={l.code}
                    onClick={() => openAccountLedger(l.code, finFrom, finTo)}
                    className="w-full flex justify-between text-sm py-1.5 px-1.5 -mx-1.5 rounded hover:bg-slate-50 dark:hover:bg-[#14263D] border-b border-slate-100 dark:border-[#172C47] text-left"
                  >
                    <span className="text-slate-800 dark:text-[#E6EEF8]">{l.code} - {l.name}</span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtBase(l.amount)}</span>
                  </button>
                ))}
                <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2">
                  <span>Total Expenses</span>
                  <span className="font-mono tabular-nums">{fmtBase(finData.total_expenses)}</span>
                </div>
                <div className="flex justify-between text-base font-bold text-blue-600 dark:text-[#60A5FA] pt-3 border-t border-slate-200 dark:border-[#2D9CDB]">
                  <span>Net Income</span>
                  <span className="font-mono tabular-nums">{fmtBase(finData.net_income)}</span>
                </div>
              </div>
            </div>
          )}

          {finData && finTab === 'income_loc' && (
            <div className="space-y-3">
              {finData.reconciliation && (
                <div className="flex items-center gap-2 px-4 py-2 rounded-lg bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] text-xs">
                  {finData.reconciliation.matches ? (
                    <CheckCircle className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-500" />
                  )}
                  <span>
                    Reconciliation with General Ledger: {finData.reconciliation.matches ? 'Exact Match' : 'Variance Detected'}
                  </span>
                </div>
              )}
              <DataTable<any>
                rowKey={(_r, i) => i}
                rows={finData.rows || []}
                exportName="income_statement_by_location"
                columns={(finData.columns || []).map(([k, lbl]: [string, string]) => ({
                  key: k,
                  label: lbl,
                  align: k === 'metric' ? 'left' : 'right',
                  render: (r: any) => (k === 'metric' ? r[k] : r[k] !== undefined ? fmtBase(r[k]) : ''),
                  csvValue: (r: any) => (k === 'metric' ? r[k] : r[k] !== undefined ? (r[k] / 100).toFixed(2) : ''),
                }))}
              />
            </div>
          )}

          {finData && finTab === 'balance' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 px-4 py-2.5 rounded-lg bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] text-xs font-semibold">
                <div className="flex items-center gap-2">
                  {finData.balanced ? <CheckCircle className="w-4 h-4 text-emerald-500" /> : <AlertCircle className="w-4 h-4 text-rose-500" />}
                  <span>
                    Assets: {fmtBase(finData.total_assets)} | Liabilities + Equity: {fmtBase(finData.total_liabilities_and_equity)} (
                    {finData.balanced ? 'BALANCED' : 'OUT OF BALANCE'})
                  </span>
                </div>
                <span className="text-slate-400 font-normal">Click any account row for full GL ledger</span>
              </div>
              <div className="grid grid-cols-1 gap-4">
                <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-2">
                  <h4 className="text-sm font-bold text-blue-600 dark:text-[#60A5FA]">Assets</h4>
                  {(finData.assets || []).map((a: any) => (
                    <button
                      type="button"
                      key={a.code}
                      onClick={() => openAccountLedger(a.code, yearStart, finTo)}
                      className="w-full flex justify-between text-sm py-1.5 px-1.5 -mx-1.5 rounded hover:bg-slate-50 dark:hover:bg-[#14263D] border-b border-slate-100 dark:border-[#172C47] text-left"
                    >
                      <span className="text-slate-800 dark:text-[#E6EEF8]">{a.code} - {a.name}</span>
                      <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtBase(a.debit - a.credit)}</span>
                    </button>
                  ))}
                  <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2">
                    <span>Total Assets</span>
                    <span className="font-mono tabular-nums">{fmtBase(finData.total_assets)}</span>
                  </div>
                </div>
                <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-2">
                  <h4 className="text-sm font-bold text-amber-600 dark:text-[#FBBF24]">Liabilities &amp; Equity</h4>
                  {(finData.liabilities || []).map((a: any) => (
                    <button
                      type="button"
                      key={a.code}
                      onClick={() => openAccountLedger(a.code, yearStart, finTo)}
                      className="w-full flex justify-between text-sm py-1.5 px-1.5 -mx-1.5 rounded hover:bg-slate-50 dark:hover:bg-[#14263D] border-b border-slate-100 dark:border-[#172C47] text-left"
                    >
                      <span className="text-slate-800 dark:text-[#E6EEF8]">{a.code} - {a.name}</span>
                      <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtBase(a.credit - a.debit)}</span>
                    </button>
                  ))}
                  {(finData.equity || []).map((a: any) => (
                    <button
                      type="button"
                      key={a.code}
                      onClick={() => openAccountLedger(a.code, yearStart, finTo)}
                      className="w-full flex justify-between text-sm py-1.5 px-1.5 -mx-1.5 rounded hover:bg-slate-50 dark:hover:bg-[#14263D] border-b border-slate-100 dark:border-[#172C47] text-left"
                    >
                      <span className="text-slate-800 dark:text-[#E6EEF8]">{a.code} - {a.name}</span>
                      <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtBase(a.credit - a.debit)}</span>
                    </button>
                  ))}
                  <div className="flex justify-between text-sm py-1.5 border-b border-slate-100 dark:border-[#172C47] text-emerald-600 dark:text-[#4ADE80]">
                    <span>Current Unclosed Net Income</span>
                    <span className="font-mono tabular-nums">{fmtBase(finData.profit_loss_current)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2">
                    <span>Total Liabilities &amp; Equity</span>
                    <span className="font-mono tabular-nums">{fmtBase(finData.total_liabilities_and_equity)}</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {finData && finTab === 'trial' && (
            <DataTable<any>
              rowKey={(r) => r.code}
              rows={finData.rows || []}
              exportName="trial_balance"
              enablePrint
              columns={[
                {
                  key: 'code',
                  label: 'Code',
                  render: (r) => (
                    <button
                      type="button"
                      onClick={() => openAccountLedger(r.code, yearStart, finTo)}
                      className="font-mono font-semibold text-blue-600 dark:text-[#60A5FA] hover:underline"
                    >
                      {r.code}
                    </button>
                  ),
                },
                { key: 'name', label: 'Account Name' },
                { key: 'type', label: 'Type' },
                { key: 'debit', label: 'Debit', align: 'right', render: (r) => fmtBase(r.debit), csvValue: (r) => (r.debit / 100).toFixed(2) },
                { key: 'credit', label: 'Credit', align: 'right', render: (r) => fmtBase(r.credit), csvValue: (r) => (r.credit / 100).toFixed(2) },
              ]}
              renderActions={(r) => (
                <button
                  type="button"
                  onClick={() => openAccountLedger(r.code, yearStart, finTo)}
                  className="px-2.5 py-1 text-xs font-medium rounded bg-slate-100 dark:bg-[#14263D] text-blue-600 dark:text-[#60A5FA]"
                >
                  Ledger
                </button>
              )}
              totalsRow={{
                code: 'TOTAL',
                debit: fmtBase(finData.total_debit),
                credit: fmtBase(finData.total_credit),
              }}
            />
          )}

          {finData && finTab === 'cashflow' && (
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Opening Cash</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">{fmtBase(finData.opening_cash)}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Net Change in Cash</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-blue-600 dark:text-[#60A5FA]">{fmtBase(finData.net_change_in_cash)}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Closing Cash</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-[#4ADE80]">{fmtBase(finData.closing_cash)}</div>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4">
                <div>
                  <h4 className="text-sm font-bold text-emerald-600 dark:text-[#4ADE80] mb-2">Cash Inflows</h4>
                  {(finData.inflows || []).map((l: any) => (
                    <div key={l.description} className="flex justify-between text-sm py-1.5 border-b border-slate-100 dark:border-[#172C47]">
                      <span>{l.description}</span>
                      <span className="font-mono tabular-nums">{fmtBase(l.amount)}</span>
                    </div>
                  ))}
                </div>
                <div>
                  <h4 className="text-sm font-bold text-rose-600 dark:text-[#F87171] mb-2">Cash Outflows</h4>
                  {(finData.outflows || []).map((l: any) => (
                    <div key={l.description} className="flex justify-between text-sm py-1.5 border-b border-slate-100 dark:border-[#172C47]">
                      <span>{l.description}</span>
                      <span className="font-mono tabular-nums">{fmtBase(l.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* CHART OF ACCOUNTS */}
      {tab === 'coa' && isAdmin && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              onClick={() => {
                setCoaEdit(null);
                setCoaForm({ code: '', name: '', type: 'Expense', is_control: false, fx_revaluation_treatment: 'exclude' });
                setCoaModal(true);
              }}
              className="flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
            >
              <Plus className="w-4 h-4" /> New Account
            </button>
          </div>
          <DataTable<any>
            rowKey={(r) => r.id}
            rows={accounts}
            exportName="chart_of_accounts"
            columns={[
              {
                key: 'code',
                label: 'Code',
                render: (r) => (
                  <button
                    type="button"
                    onClick={() => openAccountLedger(r.code, yearStart, today)}
                    className="font-mono font-bold text-blue-600 dark:text-[#60A5FA] hover:underline"
                  >
                    {r.code}
                  </button>
                ),
              },
              { key: 'name', label: 'Account Name' },
              { key: 'type', label: 'Type' },
              { key: 'is_control', label: 'Control', render: (r) => (r.is_control ? 'Yes' : 'No') },
              { key: 'fx_revaluation_treatment', label: 'FX Treatment', render: (r) => r.fx_revaluation_treatment === 'pnl' ? 'P&L' : r.fx_revaluation_treatment === 'fctr' ? 'FCTR/OCI' : 'Excluded' },
            ]}
            renderActions={(a) => (
              <div className="inline-flex gap-1.5">
                <button
                  onClick={() => openAccountLedger(a.code, yearStart, today)}
                  className="px-2.5 py-1 text-xs rounded bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-[#60A5FA]"
                >
                  Ledger
                </button>
                <button
                  onClick={() => {
                    setCoaEdit(a);
                    setCoaForm({
                      code: a.code,
                      name: a.name,
                      type: a.type,
                      is_control: Boolean(a.is_control),
                      fx_revaluation_treatment: a.fx_revaluation_treatment || 'exclude',
                    });
                    setCoaModal(true);
                  }}
                  className="px-2.5 py-1 text-xs rounded bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]"
                >
                  Edit
                </button>
                <button
                  onClick={async () => {
                    try {
                      await apiFetch(`/api/accounting/accounts/${a.id}`, { method: 'DELETE' });
                      onToast('success', 'Account deleted.');
                      loadBase();
                    } catch (err) {
                      onToast('error', err instanceof Error ? err.message : 'Cannot delete account.');
                    }
                  }}
                  className="p-1.5 rounded bg-rose-50 dark:bg-[#3E181E] text-rose-600 dark:text-[#F87171]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          />
        </div>
      )}

      {/* RECENT POSTINGS */}
      {(tab === 'postings' || (tab === 'journal' && journalSubtab === 'register')) && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-2 bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-3">
            <div>
              <label className={labelCls}>From</label>
              <input type="date" value={postFrom} onChange={(e) => setPostFrom(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>To</label>
              <input type="date" value={postTo} onChange={(e) => setPostTo(e.target.value)} className={inputCls} />
            </div>
            <button
              onClick={() =>
                apiFetch<any>(`/api/accounting/postings?date_from=${postFrom}&date_to=${postTo}`).then(setPostings)
              }
              className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
            >
              Filter
            </button>
          </div>
          <DataTable<any>
            rowKey={(entry) => entry.id}
            rows={postings.all_entries || []}
            exportName="journal_register"
            searchPlaceholder="Search journal register..."
            emptyText="No journal entries in this date range."
            columns={[
              { key: 'entry_date', label: 'Date' },
              { key: 'id', label: 'Journal', render: (entry) => `JE-${entry.id}` },
              { key: 'posting_group', label: 'Posting Group', render: (entry) => entry.posting_group || entry.source_type || 'system' },
              { key: 'description', label: 'Description' },
              { key: 'reference', label: 'Reference' },
              { key: 'lines', label: 'Lines', render: (entry) => entry.lines?.length || 0 },
              { key: 'locations', label: 'Locations', render: (entry) => [...new Set((entry.lines || []).map((line: any) => line.location).filter(Boolean))].join(', ') || '—' },
              { key: 'cost_centers', label: 'Cost Centers', render: (entry) => [...new Set((entry.lines || []).map((line: any) => line.cost_center).filter(Boolean))].join(', ') || '—' },
              { key: 'debit_total', label: 'Total', align: 'right', render: (entry) => fmtBase((entry.lines || []).reduce((sum: number, line: any) => sum + line.debit, 0)) },
              { key: 'status', label: 'Ledger Status', render: (entry) => entry.reversal_of_id ? `Reversal of JE-${entry.reversal_of_id}` : entry.already_reversed ? 'Reversed' : 'Posted' },
            ]}
            actionsHeader="Correction"
            renderActions={(entry) => canEdit && !entry.already_reversed ? (
              <button
                type="button"
                onClick={() => {
                  setReversalEntry(entry);
                  setReversalReason('');
                  setReversalDate(today);
                }}
                className="px-2.5 py-1 text-xs font-semibold rounded bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
              >
                Request reversal
              </button>
            ) : null}
          />
        </div>
      )}

      {/* ACCOUNTING SETTINGS */}
      {tab === 'settings' && (
        <AccountingSettingsPanel
          isAdmin={isAdmin}
          canEdit={canEdit}
          canDelete={canDelete}
          settings={acctSettings}
          exchangeRates={exchangeRates}
          accountingPeriods={accountingPeriods}
          onRefresh={loadBase}
          onToast={onToast}
        />
      )}

      <Modal
        open={Boolean(reversalEntry)}
        title={reversalEntry ? `Request reversal of JE-${reversalEntry.id}` : 'Request journal reversal'}
        onClose={() => !reversalBusy && setReversalEntry(null)}
        widthClass="max-w-lg"
      >
        <form onSubmit={requestJournalReversal} className="space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            A balanced reversing entry will be created only after an independent approver reviews this request. The posted journal will remain unchanged.
          </p>
          <div>
            <label className={labelCls}>Reversal date *</label>
            <input required type="date" value={reversalDate} onChange={(event) => setReversalDate(event.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Reason *</label>
            <textarea required maxLength={250} value={reversalReason} onChange={(event) => setReversalReason(event.target.value)} className={inputCls} rows={3} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" disabled={reversalBusy} onClick={() => setReversalEntry(null)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D]">Cancel</button>
            <button type="submit" disabled={reversalBusy || !reversalReason.trim()} className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white disabled:opacity-50">
              {reversalBusy ? 'Submitting…' : 'Submit reversal request'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Budget Modal */}
      <Modal
        open={budgetModal}
        title={editBudgetId ? 'Edit Annual Budget' : 'Create Annual Budget'}
        onClose={() => setBudgetModal(false)}
        widthClass="max-w-5xl"
      >
        <form onSubmit={handleSaveBudget} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div className="sm:col-span-2">
              <label className={labelCls}>Budget Name *</label>
              <input required value={bName} onChange={(e) => setBName(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Year *</label>
              <input required type="number" value={bYear} onChange={(e) => setBYear(e.target.value)} className={inputCls} />
            </div>
            <label className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Import CSV
              <input type="file" accept=".csv" onChange={handleImportBudgetCsv} className="hidden" />
            </label>
          </div>

          <div className="overflow-x-auto border border-slate-200 dark:border-[#1E3552] rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-[#14263D] text-slate-600 dark:text-[#8DA6C4]">
                <tr>
                  <th className="p-2 text-left">Section</th>
                  <th className="p-2 text-left">Label</th>
                  <th className="p-2 text-left">Account / Recon</th>
                  {MONTHS.map((m) => (
                    <th key={m} className="p-2 text-right">{m}</th>
                  ))}
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-[#172C47]">
                {bRows.map((row, idx) => (
                  <tr key={idx}>
                    <td className="p-1.5 min-w-[100px]">
                      <select
                        value={row.section}
                        onChange={(e) => {
                          const next = [...bRows];
                          next[idx].section = e.target.value;
                          setBRows(next);
                        }}
                        className={inputCls}
                      >
                        <option value="Revenue">Revenue</option>
                        <option value="Expenditure">Expenditure</option>
                        <option value="Operations">Operations</option>
                      </select>
                    </td>
                    <td className="p-1.5 min-w-[150px]">
                      <input
                        value={row.label}
                        onChange={(e) => {
                          const next = [...bRows];
                          next[idx].label = e.target.value;
                          setBRows(next);
                        }}
                        className={inputCls}
                      />
                    </td>
                    <td className="p-1.5 min-w-[150px]">
                      <select
                        value={row.recon_source ? `recon:${row.recon_source}` : row.account_id}
                        onChange={(e) => {
                          const val = e.target.value;
                          const next = [...bRows];
                          if (val.startsWith('recon:')) {
                            next[idx].account_id = '';
                            next[idx].recon_source = val.slice(6);
                          } else {
                            next[idx].account_id = val;
                            next[idx].recon_source = '';
                          }
                          setBRows(next);
                        }}
                        className={inputCls}
                      >
                        <option value="">(Auto)</option>
                        {Object.keys(reconSources).map((k) => (
                          <option key={k} value={`recon:${k}`}>Recon: {k}</option>
                        ))}
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>{a.code} - {a.name}</option>
                        ))}
                      </select>
                    </td>
                    {MONTHS.map((_, mi) => (
                      <td key={mi} className="p-1 min-w-[72px]">
                        <input
                          type="number"
                          step="0.01"
                          value={row.monthly[mi]}
                          onChange={(e) => {
                            const next = [...bRows];
                            next[idx].monthly[mi] = e.target.value;
                            setBRows(next);
                          }}
                          className="w-full px-1.5 py-1 text-right bg-white dark:bg-[#09131F] border border-slate-300 dark:border-[#1E3552] rounded text-slate-900 dark:text-white font-mono"
                        />
                      </td>
                    ))}
                    <td className="p-1">
                      <button
                        type="button"
                        onClick={() => setBRows(bRows.filter((_, i) => i !== idx))}
                        className="p-1 rounded bg-rose-50 dark:bg-[#3E181E] text-rose-600 dark:text-[#F87171]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-between">
            <button
              type="button"
              onClick={() =>
                setBRows([
                  ...bRows,
                  { section: 'Expenditure', label: '', account_id: '', recon_source: '', monthly: new Array(12).fill('0.00') },
                ])
              }
              className="px-3 py-1.5 text-xs font-semibold rounded bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]"
            >
              + Add Row
            </button>
            <div className="flex gap-2">
              <button type="button" onClick={() => setBudgetModal(false)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]">
                Cancel
              </button>
              <button type="submit" className="px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white">
                Save Budget
              </button>
            </div>
          </div>
        </form>
      </Modal>

      <Modal open={coaModal} title={coaEdit ? 'Edit Account' : 'Create GL Account'} onClose={() => setCoaModal(false)} widthClass="max-w-md">
        <form onSubmit={saveAccount} className="space-y-3">
          <div>
            <label className={labelCls}>{coaEdit ? 'Code *' : 'GL account code (auto-assigned)'}</label>
            <input
              required={Boolean(coaEdit)}
              readOnly={!coaEdit}
              value={coaForm.code}
              onChange={(e) => setCoaForm({ ...coaForm, code: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Name *</label>
            <input required value={coaForm.name} onChange={(e) => setCoaForm({ ...coaForm, name: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Type</label>
            <select value={coaForm.type} onChange={(e) => setCoaForm({ ...coaForm, type: e.target.value })} className={inputCls}>
              <option value="Asset">Asset</option>
              <option value="Liability">Liability</option>
              <option value="Equity">Equity</option>
              <option value="Income">Income</option>
              <option value="Expense">Expense</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Foreign Currency Revaluation</label>
            <select
              value={coaForm.fx_revaluation_treatment}
              onChange={(event) => setCoaForm({ ...coaForm, fx_revaluation_treatment: event.target.value as 'pnl' | 'fctr' | 'exclude' })}
              className={inputCls}
            >
              <option value="exclude">Exclude (default)</option>
              <option value="pnl">Monetary item — P&amp;L</option>
              <option value="fctr">Foreign operation — FCTR / OCI</option>
            </select>
            <p className="mt-1 text-xs text-slate-500">Use FCTR/OCI only for qualifying foreign-operation translation balances.</p>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCoaModal(false)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]">Cancel</button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">Save Account</button>
          </div>
        </form>
      </Modal>

      {/* Account Ledger Drilldown Modal */}
      <Modal
        open={ledgerOpen}
        title={
          ledgerData?.account
            ? `GL Account Ledger — ${ledgerData.account.code} ${ledgerData.account.name} (${ledgerData.account.type})`
            : `GL Account Ledger — ${ledgerCode}`
        }
        onClose={() => setLedgerOpen(false)}
        widthClass="max-w-5xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className={labelCls}>From</label>
                <input type="date" value={ledgerFrom} onChange={(e) => setLedgerFrom(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>To</label>
                <input type="date" value={ledgerTo} onChange={(e) => setLedgerTo(e.target.value)} className={inputCls} />
              </div>
              <button
                type="button"
                onClick={() => openAccountLedger(ledgerCode, ledgerFrom, ledgerTo)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
              >
                {ledgerLoading ? 'Loading...' : 'Refresh Ledger'}
              </button>
            </div>
            {ledgerData && (
              <div className="flex flex-wrap gap-4 text-xs">
                <div>
                  <span className="text-slate-500 dark:text-[#8DA6C4]">Opening: </span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {fmtBase(ledgerData.opening_balance)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-[#8DA6C4]">Total Dr: </span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {fmtBase(ledgerData.total_debit)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-[#8DA6C4]">Total Cr: </span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {fmtBase(ledgerData.total_credit)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-[#8DA6C4]">Closing: </span>
                  <span className="font-mono font-bold text-blue-600 dark:text-[#60A5FA]">
                    {fmtBase(ledgerData.closing_balance)}
                  </span>
                </div>
              </div>
            )}
          </div>

          <DataTable<any>
            rowKey={(r, i) => `${r.journal_id}-${i}`}
            rows={ledgerData?.rows || []}
            exportName={`ledger_${ledgerCode}`}
            enablePrint
            emptyText="No journal movements recorded in this date range."
            columns={[
              { key: 'entry_date', label: 'Date' },
              { key: 'reference', label: 'Reference', render: (r) => <span className="font-mono text-xs">{r.reference || `JE-${r.journal_id}`}</span> },
              { key: 'source_type', label: 'Source', render: (r) => <span className="capitalize">{(r.source_type || 'manual').replace(/_/g, ' ')}</span> },
              { key: 'description', label: 'Description', render: (r) => r.memo ? `${r.description} (${r.memo})` : r.description },
              { key: 'location', label: 'Location' },
              { key: 'cost_center', label: 'Cost Center' },
              { key: 'debit', label: 'Debit', align: 'right', render: (r) => (r.debit ? fmtBase(r.debit) : '-'), csvValue: (r) => (r.debit / 100).toFixed(2) },
              { key: 'credit', label: 'Credit', align: 'right', render: (r) => (r.credit ? fmtBase(r.credit) : '-'), csvValue: (r) => (r.credit / 100).toFixed(2) },
              {
                key: 'running_balance',
                label: 'Running Bal',
                align: 'right',
                render: (r) => <span className="font-semibold">{fmtBase(r.running_balance)}</span>,
                csvValue: (r) => (r.running_balance / 100).toFixed(2),
              },
            ]}
          />
        </div>
      </Modal>

      <ConfirmModal
        open={closeOpen}
        title="Close Period to Profit & Loss Account (3200)"
        message={`Post a closing journal entry on ${finTo} transferring all Income & Expense balances from ${finFrom} to ${finTo} into Equity Account 3200?`}
        confirmLabel="Close Period"
        onConfirm={handleClosePeriod}
        onCancel={() => setCloseOpen(false)}
      />
    </div>
  );
}
