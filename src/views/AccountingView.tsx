import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Lock, CheckCircle, AlertCircle, Download, Printer } from 'lucide-react';
import {
  apiFetch,
  canPerm,
  downloadCsv,
  fmtMoney,
  NavIntent,
  parseCsvText,
  PermissionMatrix,
  todayStr,
  printPdfReport,
  User,
} from '../lib/api';
import {
  DataTable,
  CsvImportMenu,
  inputCls,
  labelCls,
  Modal,
  MoneyInput,
  StatusBadge,
  TabBar,
} from '../components/ui/Common';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const GL_CODE_PREFIX: Record<string, string> = {
  Asset: '1', Liability: '2', Equity: '3', Income: '4', Expense: '5',
};

function nextGLCodePreview(accounts: any[], type: string): string {
  const prefix = GL_CODE_PREFIX[type];
  if (!prefix) return '';
  const start = Number(`${prefix}000`);
  const end = Number(`${prefix}999`);
  const next = Math.max(
    start,
    ...accounts
      .filter((account) => /^\d{4}$/.test(account.code) && account.code.startsWith(prefix))
      .map((account) => Number(account.code) + 1)
  );
  return next <= end ? String(next).padStart(4, '0') : 'No codes available';
}

type JournalLineDraft = { id: string; account: string; debit: string; credit: string; memo: string };
type JournalEntryDraft = {
  id: string;
  entry_date: string;
  description: string;
  location: string;
  lines: JournalLineDraft[];
};

function draftId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function newJournalLine(): JournalLineDraft {
  return { id: draftId(), account: '', debit: '', credit: '', memo: '' };
}

function newJournalEntry(date: string): JournalEntryDraft {
  return {
    id: draftId(),
    entry_date: date,
    description: '',
    location: '',
    lines: [newJournalLine(), newJournalLine(), newJournalLine(), newJournalLine()],
  };
}

function defaultEclPolicyForm() {
  return {
    stage_2_days_past_due: 30,
    stage_3_days_past_due: 90,
    stage_1_pd_12m: '',
    stage_2_pd_lifetime: '',
    lgd: '',
    scenarios: [
      { name: 'Base', weight_pct: 100, pd_multiplier: 1 },
      { name: 'Upside', weight_pct: 0, pd_multiplier: 0.8 },
      { name: 'Downside', weight_pct: 0, pd_multiplier: 1.2 },
    ],
  };
}

function journalEntrySummary(entry: JournalEntryDraft) {
  const lines = entry.lines.filter((line) =>
    Boolean(line.account || line.memo || Number(line.debit) || Number(line.credit))
  );
  const debit = lines.reduce((sum, line) => sum + (Number(line.debit) || 0), 0);
  const credit = lines.reduce((sum, line) => sum + (Number(line.credit) || 0), 0);
  const linesValid = lines.length >= 2 && lines.every((line) => {
    const dr = Number(line.debit) || 0;
    const cr = Number(line.credit) || 0;
    return Boolean(line.account) && dr >= 0 && cr >= 0 && ((dr > 0) !== (cr > 0));
  });
  const isEmpty = !entry.description.trim() && !entry.location && lines.length === 0;
  const balanced = Boolean(entry.entry_date && entry.description.trim()) && linesValid && debit > 0 && Math.abs(debit - credit) < 0.005;
  return { lines, debit, credit, balanced, isEmpty };
}

export function AccountingView({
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
  const canEdit = canPerm(perms, user.role, 'Accounting', 'edit');
  const canDelete = canPerm(perms, user.role, 'Accounting', 'delete');
  const canApprove = canPerm(perms, user.role, 'Accounting', 'approve');
  const isAdmin = user.role === 'admin';

  const today = todayStr();
  const yearStart = `${today.slice(0, 4)}-01-01`;

  const [tab, setTab] = useState('quick');
  const [accounts, setAccounts] = useState<any[]>([]);
  const [locations, setLocations] = useState<string[]>([]);
  const [expCategories, setExpCategories] = useState<any[]>([]);

  // Quick posting
  const [qpDate, setQpDate] = useState(today);
  const [qpAccount, setQpAccount] = useState('');
  const [qpDir, setQpDir] = useState<'increase' | 'decrease'>('increase');
  const [qpAmount, setQpAmount] = useState('');
  const [qpOffset, setQpOffset] = useState('1000');
  const [qpLocation, setQpLocation] = useState('');
  const [qpDesc, setQpDesc] = useState('');
  const [qpRef, setQpRef] = useState('');

  // Quick expense
  const [expCatId, setExpCatId] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(today);
  const [expPaidTo, setExpPaidTo] = useState('');
  const [expDesc, setExpDesc] = useState('');

  // Journal Entry
  const [jeEntries, setJeEntries] = useState<JournalEntryDraft[]>([newJournalEntry(today)]);
  const [jeBatchName, setJeBatchName] = useState('');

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
  const [finTab, setFinTab] = useState<'income' | 'income_loc' | 'balance' | 'trial' | 'cashflow' | 'ecl'>('income');
  const [finFrom, setFinFrom] = useState(yearStart);
  const [finTo, setFinTo] = useState(today);
  const [finData, setFinData] = useState<any | null>(null);
  const [eclPolicyForm, setEclPolicyForm] = useState<any>(defaultEclPolicyForm);
  const [eclPolicyBusy, setEclPolicyBusy] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeYear, setCloseYear] = useState(String(Number(today.slice(0, 4)) - 1));
  const [closeBusy, setCloseBusy] = useState(false);

  // Chart of accounts modal
  const [coaModal, setCoaModal] = useState(false);
  const [coaEdit, setCoaEdit] = useState<any | null>(null);
  const [coaForm, setCoaForm] = useState({
    code: '',
    name: '',
    type: 'Expense',
    is_control: false,
    balance_sheet_classification: 'Current',
  });

  // Postings
  const [postFrom, setPostFrom] = useState(yearStart);
  const [postTo, setPostTo] = useState(today);
  const [postings, setPostings] = useState<{ manual: any[]; all_entries: any[] }>({ manual: [], all_entries: [] });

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
      const [accRes, locRes, catRes, budRes] = await Promise.all([
        apiFetch<any[]>('/api/accounting/accounts'),
        apiFetch<any[]>('/api/settings/locations?active_only=true'),
        apiFetch<any[]>('/api/accounting/expense-categories'),
        apiFetch<{ budgets: any[]; recon_sources: Record<string, { description: string }> }>('/api/budgets'),
      ]);
      setAccounts(accRes);
      setLocations(locRes.map((l) => l.name));
      setExpCategories(catRes);
      if (!expCatId && catRes.length > 0) setExpCatId(String(catRes[0].id));
      setBudgets(budRes.budgets);
      setReconSources(budRes.recon_sources);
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
      else if (ft === 'ecl') url = `/api/financials/ifrs9-ecl?as_of=${finTo}`;
      else url = `/api/financials/cash-flow?date_from=${finFrom}&date_to=${finTo}`;
      const result = await apiFetch(url);
      setFinData(result);
      if (ft === 'ecl') {
        const policy = (result as any)?.policy;
        setEclPolicyForm(policy && Array.isArray(policy.scenarios) ? policy : defaultEclPolicyForm());
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load statement.');
    }
  };

  const saveEclPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setEclPolicyBusy(true);
    try {
      const policy = await apiFetch<any>('/api/financials/ifrs9-ecl/policy', { method: 'PUT', json: eclPolicyForm });
      setEclPolicyForm(policy && Array.isArray(policy.scenarios) ? policy : eclPolicyForm);
      onToast('success', 'IFRS 9 ECL assumptions saved.');
      await loadFinancials('ecl');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not save ECL assumptions.');
    } finally {
      setEclPolicyBusy(false);
    }
  };

  const financialExport = () => {
    const rows: Array<Array<string>> = [];
    let title = 'Financial Statement';
    let headers = ['Category', 'GL Code', 'Account', 'Amount'];

    if (finTab === 'balance') {
      title = `Balance Sheet as of ${finTo}`;
      const addAccounts = (section: string, entries: any[], amount: (entry: any) => number) => {
        rows.push([section, '', '', '']);
        for (const entry of entries) rows.push([section, entry.code, entry.name, fmtMoney(amount(entry))]);
      };
      addAccounts('Current Assets', finData.current_assets || [], (a) => a.debit - a.credit);
      rows.push(['Total Current Assets', '', '', fmtMoney(finData.total_current_assets)]);
      addAccounts('Non-current Assets', finData.non_current_assets || [], (a) => a.debit - a.credit);
      rows.push(['Total Non-current Assets', '', '', fmtMoney(finData.total_non_current_assets)]);
      rows.push(['Total Assets', '', '', fmtMoney(finData.total_assets)]);
      addAccounts('Current Liabilities', finData.current_liabilities || [], (a) => a.credit - a.debit);
      rows.push(['Total Current Liabilities', '', '', fmtMoney(finData.total_current_liabilities)]);
      addAccounts('Non-current Liabilities', finData.non_current_liabilities || [], (a) => a.credit - a.debit);
      rows.push(['Total Non-current Liabilities', '', '', fmtMoney(finData.total_non_current_liabilities)]);
      rows.push(['Total Liabilities', '', '', fmtMoney(finData.total_liabilities)]);
      addAccounts('Equity', finData.equity || [], (a) => a.credit - a.debit);
      rows.push(['Profit or Loss for the Year', '', '', fmtMoney(finData.profit_loss_current)]);
      rows.push(['Total Equity', '', '', fmtMoney(finData.total_equity)]);
      rows.push(['Total Liabilities & Equity', '', '', fmtMoney(finData.total_liabilities_and_equity)]);
    } else if (finTab === 'income') {
      title = `Income Statement ${finFrom} to ${finTo}`;
      for (const entry of finData.income || []) rows.push(['Income', entry.code, entry.name, fmtMoney(entry.amount)]);
      rows.push(['Total Income', '', '', fmtMoney(finData.total_income)]);
      for (const entry of finData.expenses || []) rows.push(['Expense', entry.code, entry.name, fmtMoney(entry.amount)]);
      rows.push(['Total Expenses', '', '', fmtMoney(finData.total_expenses)]);
      rows.push(['Net Income', '', '', fmtMoney(finData.net_income)]);
    } else if (finTab === 'ecl') {
      title = `IFRS 9 Expected Credit Loss as of ${finTo}`;
      headers = ['Stage', 'Loan #', 'Client', 'Location', 'Days Past Due', 'Exposure', 'PD', 'LGD', 'ECL Estimate'];
      for (const row of finData.rows || []) rows.push([
        `Stage ${row.stage}`, row.loan_no, row.client, row.location, String(row.days_past_due),
        fmtMoney(row.exposure), row.weighted_pd_pct === null ? '' : `${row.weighted_pd_pct.toFixed(2)}%`,
        row.lgd_pct === null ? '' : `${row.lgd_pct.toFixed(2)}%`, row.ecl === null ? '' : fmtMoney(row.ecl),
      ]);
      if (finData.total_ecl !== null) rows.push(['TOTAL', '', '', '', '', fmtMoney(finData.total_exposure), '', '', fmtMoney(finData.total_ecl)]);
    } else if (finTab === 'cashflow') {
      title = `Cash Flow ${finFrom} to ${finTo}`;
      headers = ['Category', 'Description', 'Amount'];
      rows.push(['Opening Cash', '', fmtMoney(finData.opening_cash)]);
      for (const entry of finData.inflows || []) rows.push(['Cash Inflow', entry.description, fmtMoney(entry.amount)]);
      rows.push(['Net Change in Cash', '', fmtMoney(finData.net_change_in_cash)]);
      for (const entry of finData.outflows || []) rows.push(['Cash Outflow', entry.description, fmtMoney(entry.amount)]);
      rows.push(['Closing Cash', '', fmtMoney(finData.closing_cash)]);
    }
    return { title, headers, rows };
  };

  const exportFinancialCsv = () => {
    const report = financialExport();
    void downloadCsv(`${report.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.csv`, report.headers, report.rows);
  };

  const exportFinancialPdf = () => {
    const report = financialExport();
    void printPdfReport(report.title, report.headers, report.rows);
  };

  useEffect(() => {
    if (tab === 'financials') loadFinancials(finTab);
    if (tab === 'postings') {
      apiFetch<any>(`/api/accounting/postings?date_from=${postFrom}&date_to=${postTo}`)
        .then(setPostings)
        .catch(() => {});
    }
  }, [tab, finTab]);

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
      onToast('success', 'Quick entry posted to General Ledger.');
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

  const jeSummaries = jeEntries.map(journalEntrySummary);
  const jeEnteredCount = jeSummaries.filter((entry) => !entry.isEmpty).length;
  const jeDr = jeSummaries.reduce((sum, entry) => sum + entry.debit, 0);
  const jeCr = jeSummaries.reduce((sum, entry) => sum + entry.credit, 0);
  const jeBalanced = Boolean(jeBatchName.trim()) && jeSummaries.some((entry) => entry.balanced) && jeSummaries.every((entry) => entry.balanced || entry.isEmpty);
  const canStartNextTransaction = Boolean(jeBatchName.trim()) && jeSummaries.length > 0 && jeSummaries.every((entry) => entry.balanced);

  const updateJournalEntry = (entryId: string, update: (entry: JournalEntryDraft) => JournalEntryDraft) => {
    setJeEntries((entries) => entries.map((entry) => entry.id === entryId ? update(entry) : entry));
  };

  const startNextTransaction = () => {
    if (!canStartNextTransaction) return;
    setJeEntries((entries) => [...entries, newJournalEntry(today)]);
  };

  const submitJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const response = await apiFetch<{ count: number }>('/api/accounting/journal-entry', {
        method: 'POST',
        json: {
          batch_name: jeBatchName.trim(),
          entries: jeEntries.filter((_entry, index) => jeSummaries[index].balanced).map((entry) => ({
            entry_date: entry.entry_date,
            description: entry.description.trim(),
            location: entry.location || null,
            lines: journalEntrySummary(entry).lines.map((line) => ({
              account: line.account,
              debit: Number(line.debit) || 0,
              credit: Number(line.credit) || 0,
              memo: line.memo.trim() || null,
            })),
          })),
        },
      });
      onToast('success', `${response.count} journal ${response.count === 1 ? 'entry' : 'entries'} posted.`);
      setJeEntries([newJournalEntry(today)]);
      setJeBatchName('');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Journal entry failed.');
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

  const handleYearEndClose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!closeYearValid || closeBusy) return;
    setCloseBusy(true);
    try {
      const res = await apiFetch<any>('/api/financials/year-end-close', {
        method: 'POST',
        json: { year: Number(closeYear) },
      });
      const resultLabel = res.net_income >= 0
        ? `Net profit ${fmtMoney(res.net_income)} transferred to Retained Earnings.`
        : `Net loss ${fmtMoney(Math.abs(res.net_income))} transferred to Retained Earnings.`;
      onToast('success', `Financial year ${res.year} closed. ${resultLabel}`);
      setCloseOpen(false);
      loadFinancials(finTab);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Year-end close failed.');
    } finally {
      setCloseBusy(false);
    }
  };

  const saveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const accountPayload = {
        ...coaForm,
        balance_sheet_classification:
          coaForm.type === 'Asset' || coaForm.type === 'Liability'
            ? coaForm.balance_sheet_classification
            : null,
      };
      if (coaEdit) {
        await apiFetch(`/api/accounting/accounts/${coaEdit.id}`, { method: 'PUT', json: accountPayload });
      } else {
        await apiFetch('/api/accounting/accounts', { method: 'POST', json: accountPayload });
      }
      onToast('success', 'Chart of accounts updated.');
      setCoaModal(false);
      loadBase();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed.');
    }
  };

  const coaTabs = [
    { id: 'quick', label: 'Quick Posting & Expenses' },
    { id: 'journal', label: 'Journal Entry' },
    { id: 'budgets', label: 'Budgets & Reconciliation' },
    { id: 'financials', label: 'Financial Statements' },
    ...(isAdmin ? [{ id: 'coa', label: 'Chart of Accounts' }] : []),
    { id: 'postings', label: 'Recent Postings' },
  ];

  const qpTargetAccount = accounts.find((account) => account.code === qpAccount);
  const qpOffsetAccount = accounts.find((account) => account.code === qpOffset);
  const qpTargetIsDebit = qpTargetAccount
    ? (qpTargetAccount.type === 'Asset' || qpTargetAccount.type === 'Expense')
      ? qpDir === 'increase'
      : qpDir === 'decrease'
    : false;
  const qpAmountValue = Number(qpAmount) || 0;
  const cashFlowTotalInflows = (finData?.inflows || []).reduce((sum: number, row: any) => sum + (Number(row.amount) || 0), 0);
  const cashFlowTotalOutflows = (finData?.outflows || []).reduce((sum: number, row: any) => sum + (Number(row.amount) || 0), 0);
  const closeYearDate = `${closeYear}-12-31`;
  const closeYearValid = /^\d{4}$/.test(closeYear) && Number(closeYear) >= 1900 && closeYearDate <= today;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">Accounting &amp; General Ledger</h1>
        <p className="text-xs text-slate-500 dark:text-[#8DA6C4]">Double-entry ledger, operating expenses, budgeting &amp; audited financial statements</p>
      </div>

      <TabBar active={tab} onChange={setTab} tabs={coaTabs} />

      {/* QUICK POSTING & EXPENSES */}
      {tab === 'quick' && (
        <div className="space-y-4">
          <form onSubmit={submitQuickPosting} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-[#1E3552] dark:bg-[#0E1C2E]">
            <div className="border-b border-slate-200 bg-slate-50/80 px-5 py-4 dark:border-[#1E3552] dark:bg-[#14263D]/70">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Quick Ledger Entry</h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-[#8DA6C4]">Complete the three columns from left to right: details, accounts, then posting review.</p>
            </div>

            <div className="grid grid-cols-1 gap-0 divide-y divide-slate-200 dark:divide-[#1E3552] xl:grid-cols-3 xl:divide-x xl:divide-y-0">
              <section className="space-y-3 p-5">
                <div className="mb-1">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-[#8DA6C4]">01 · Transaction details</h4>
                  <p className="mt-1 text-[11px] text-slate-400">What happened and when?</p>
                </div>
                <div>
                  <label className={labelCls}>Posting date *</label>
                  <input type="date" value={qpDate} onChange={(e) => setQpDate(e.target.value)} className={inputCls} required />
                </div>
                <div>
                  <label className={labelCls}>Adjustment</label>
                  <select value={qpDir} onChange={(e) => setQpDir(e.target.value as 'increase' | 'decrease')} className={inputCls}>
                    <option value="increase">Increase target balance</option>
                    <option value="decrease">Decrease target balance</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Amount *</label>
                  <MoneyInput value={qpAmount} onChange={setQpAmount} />
                </div>
                <div>
                  <label className={labelCls}>Description *</label>
                  <input required value={qpDesc} onChange={(e) => setQpDesc(e.target.value)} className={inputCls} placeholder="Why is this adjustment being made?" />
                </div>
                <div>
                  <label className={labelCls}>Reference <span className="font-normal text-slate-400">(optional)</span></label>
                  <input value={qpRef} onChange={(e) => setQpRef(e.target.value)} className={inputCls} placeholder="Invoice or document number" />
                </div>
              </section>

              <section className="space-y-3 p-5">
                <div className="mb-1">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-[#8DA6C4]">02 · Accounts</h4>
                  <p className="mt-1 text-[11px] text-slate-400">Choose the account to change and its balancing account.</p>
                </div>
                <div>
                  <label className={labelCls}>Target account *</label>
                  <select value={qpAccount} onChange={(e) => setQpAccount(e.target.value)} className={inputCls} required>
                    <option value="">Choose account to adjust</option>
                    {accounts.map((a) => <option key={a.id} value={a.code}>{a.code} — {a.name} ({a.type})</option>)}
                  </select>
                  <p className="mt-1 text-[11px] text-slate-400">This is the account the adjustment increases or decreases.</p>
                </div>
                <div>
                  <label className={labelCls}>Offset account *</label>
                  <select value={qpOffset} onChange={(e) => setQpOffset(e.target.value)} className={inputCls} required>
                    {accounts.map((a) => <option key={a.id} value={a.code}>{a.code} — {a.name}</option>)}
                  </select>
                  <p className="mt-1 text-[11px] text-slate-400">The other side of the balanced journal entry.</p>
                </div>
                <div>
                  <label className={labelCls}>Branch / location</label>
                  <select value={qpLocation} onChange={(e) => setQpLocation(e.target.value)} className={inputCls}>
                    <option value="">Unallocated</option>
                    {locations.map((l) => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                {qpAccount && qpAccount === qpOffset && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">Choose a different offset account so this entry changes the ledger balance.</p>}
              </section>

              <section className="space-y-3 p-5">
                <div className="mb-1">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-[#8DA6C4]">03 · Posting review</h4>
                  <p className="mt-1 text-[11px] text-slate-400">The system calculates the debit and credit side.</p>
                </div>
                {qpTargetAccount ? (
                  <div className="space-y-2">
                    {[
                      { title: qpTargetIsDebit ? 'Debit' : 'Credit', account: qpTargetAccount },
                      { title: qpTargetIsDebit ? 'Credit' : 'Debit', account: qpOffsetAccount },
                    ].map((line, index) => (
                      <div key={index} className="rounded-xl border border-slate-200 bg-white p-3 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`rounded-md px-2 py-1 text-[10px] font-bold uppercase tracking-wide ${line.title === 'Debit' ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300' : 'bg-violet-50 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300'}`}>{line.title}</span>
                          <strong className="font-mono text-sm tabular-nums text-slate-900 dark:text-white">{fmtMoney(Math.round(qpAmountValue * 100))}</strong>
                        </div>
                        <div className="mt-2 truncate text-xs font-semibold text-slate-800 dark:text-slate-100">{line.account ? `${line.account.code} — ${line.account.name}` : 'Select an offset account'}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-slate-300 px-3 py-3 text-center text-xs text-slate-500 dark:border-[#29415C] dark:text-[#8DA6C4]">Select a target account to preview the debit and credit.</p>
                )}
              </section>
            </div>

            {canEdit && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-5 py-3 dark:border-[#1E3552] dark:bg-[#14263D]/50">
              <span className="text-xs text-slate-500 dark:text-[#8DA6C4]">Both sides will post for {fmtMoney(Math.round(qpAmountValue * 100))}.</span>
              <button type="submit" disabled={!qpAccount || !qpOffset || qpAccount === qpOffset || !qpDesc.trim() || qpAmountValue <= 0} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40">Post Ledger Entry</button>
            </div>}
          </form>

          <form onSubmit={submitExpense} className="max-w-5xl bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-3">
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
                <label className={labelCls}>Amount ($) *</label>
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
        <form onSubmit={submitJournal} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-[#1E3552] bg-white dark:bg-[#0E1C2E] p-4">
            <div className="flex min-w-0 flex-1 flex-wrap items-end justify-between gap-3">
              <div className="max-w-2xl">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Journal batch</h3>
                <p className="text-xs text-slate-500 dark:text-[#8DA6C4]">Each transaction starts with four lines and can have more. Date and description stay shared across its lines. When balanced, choose Next Transaction to continue.</p>
              </div>
              <div className="w-full max-w-sm">
                <label className={labelCls}>Journal Batch Name *</label>
                <input value={jeBatchName} onChange={(e) => setJeBatchName(e.target.value)} className={inputCls} placeholder="e.g. December payroll adjustments" required />
              </div>
            </div>
            {canEdit && <button type="button" onClick={startNextTransaction} disabled={!canStartNextTransaction} className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"><Plus className="h-4 w-4" /> Next Transaction</button>}
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-[#1E3552] bg-white dark:bg-[#0E1C2E]">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1320px] text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-600 dark:bg-[#14263D] dark:text-[#8DA6C4]">
                  <tr>
                    <th className="w-24 px-2 py-2 text-left">Entry</th>
                    <th className="w-40 px-2 py-2 text-left">Date *</th>
                    <th className="min-w-[220px] px-2 py-2 text-left">Description *</th>
                    <th className="min-w-[260px] px-2 py-2 text-left">GL Account</th>
                    <th className="w-36 px-2 py-2 text-right">Debit</th>
                    <th className="w-36 px-2 py-2 text-right">Credit</th>
                    <th className="min-w-[180px] px-2 py-2 text-left">Location</th>
                    <th className="w-20 px-2 py-2 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {jeEntries.flatMap((entry, entryIndex) => {
                    const summary = jeSummaries[entryIndex];
                    return entry.lines.map((line, lineIndex) => {
                      const isLastLine = lineIndex === entry.lines.length - 1;
                      return (
                        <tr key={line.id} className="border-t border-slate-100 dark:border-[#172C47]">
                          <td className="px-2 py-2">
                            <div className="font-semibold text-slate-700 dark:text-slate-200">{String(entryIndex + 1).padStart(3, '0')}</div>
                            <div className={`mt-0.5 text-[10px] font-semibold ${summary.balanced ? 'text-emerald-600 dark:text-emerald-300' : summary.isEmpty ? 'text-slate-400' : 'text-amber-600 dark:text-amber-300'}`}>
                              {summary.balanced ? 'Balanced' : summary.isEmpty ? 'Next' : 'Open'}
                            </div>
                          </td>
                          <td className="px-2 py-2"><input type="date" value={entry.entry_date} onChange={(e) => updateJournalEntry(entry.id, (row) => ({ ...row, entry_date: e.target.value }))} className={inputCls} required /></td>
                          <td className="px-2 py-2"><input autoFocus={summary.isEmpty && lineIndex === 0} aria-label={`Entry ${entryIndex + 1} description`} value={entry.description} onChange={(e) => updateJournalEntry(entry.id, (row) => ({ ...row, description: e.target.value }))} className={inputCls} placeholder="Transaction description" /></td>
                          <td className="px-2 py-2"><select value={line.account} onChange={(e) => updateJournalEntry(entry.id, (row) => ({ ...row, lines: row.lines.map((item) => item.id === line.id ? { ...item, account: e.target.value } : item) }))} className={inputCls}>
                            <option value="">Select GL account</option>
                            {accounts.map((account) => <option key={account.id} value={account.code}>{account.code} — {account.name}</option>)}
                          </select></td>
                          <td className="px-2 py-2"><MoneyInput value={line.debit} onChange={(value) => updateJournalEntry(entry.id, (row) => ({ ...row, lines: row.lines.map((item) => item.id === line.id ? { ...item, debit: value, credit: value ? '' : item.credit } : item) }))} /></td>
                          <td className="px-2 py-2"><MoneyInput value={line.credit} onChange={(value) => updateJournalEntry(entry.id, (row) => ({ ...row, lines: row.lines.map((item) => item.id === line.id ? { ...item, credit: value, debit: value ? '' : item.debit } : item) }))} /></td>
                          <td className="px-2 py-2"><select aria-label={`Entry ${entryIndex + 1} location`} value={entry.location} onChange={(e) => updateJournalEntry(entry.id, (row) => ({ ...row, location: e.target.value }))} className={inputCls}>
                            <option value="">Unallocated</option>
                            {locations.map((location) => <option key={location} value={location}>{location}</option>)}
                          </select></td>
                          <td className="px-2 py-2"><div className="flex items-center justify-center gap-1">
                            {entry.lines.length > 2 && <button type="button" aria-label={`Remove line ${lineIndex + 1}`} title="Remove line" onClick={() => updateJournalEntry(entry.id, (row) => ({ ...row, lines: row.lines.filter((item) => item.id !== line.id) }))} className="rounded p-1.5 text-rose-600 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/40"><Trash2 className="h-3.5 w-3.5" /></button>}
                            {isLastLine && <button type="button" aria-label={`Add line to entry ${entryIndex + 1}`} title="Add another line to this transaction" onClick={() => updateJournalEntry(entry.id, (row) => ({ ...row, lines: [...row.lines, newJournalLine()] }))} className="rounded p-1.5 text-blue-600 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/40"><Plus className="h-3.5 w-3.5" /></button>}
                            {isLastLine && jeEntries.length > 1 && <button type="button" aria-label={`Remove entry ${entryIndex + 1}`} title="Remove transaction" onClick={() => setJeEntries((entries) => entries.filter((row) => row.id !== entry.id))} className="rounded p-1.5 text-rose-600 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/40"><Trash2 className="h-3.5 w-3.5" /></button>}
                          </div></td>
                        </tr>
                      );
                    });
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-[#1E3552] bg-white/95 p-4 shadow-lg backdrop-blur dark:bg-[#0E1C2E]/95">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-700 dark:text-[#E6EEF8]">
              <span>{jeEnteredCount} {jeEnteredCount === 1 ? 'transaction' : 'transactions'}</span>
              <span>Total debits <strong className="font-mono">${jeDr.toFixed(2)}</strong></span>
              <span>Total credits <strong className="font-mono">${jeCr.toFixed(2)}</strong></span>
              <span className={jeBalanced ? 'font-semibold text-emerald-600 dark:text-[#4ADE80]' : 'font-semibold text-amber-600 dark:text-amber-300'}>
                {jeBalanced ? 'Ready to post' : 'Complete and balance every entry to post'}
              </span>
            </div>
            {canEdit && <button type="submit" disabled={!jeBalanced} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40">Post {jeEnteredCount > 1 ? 'All Entries' : 'Journal Entry'}</button>}
          </div>
        </form>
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
              { key: 'total_income_budget', label: 'Income Budget', align: 'right', render: (r) => fmtMoney(r.total_income_budget) },
              { key: 'total_expense_budget', label: 'Expense Budget', align: 'right', render: (r) => fmtMoney(r.total_expense_budget) },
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
                  {reconData.period_label} ({reconData.date_from} to {reconData.date_to}) — Net Budget: {fmtMoney(reconData.net_budgeted)} | Net Actual: {fmtMoney(reconData.net_actual)}
                </div>
                <DataTable<any>
                  rowKey={(_r, i) => i}
                  rows={reconData.items || []}
                  exportName="budget_vs_actual"
                  columns={[
                    { key: 'section', label: 'Section' },
                    { key: 'label', label: 'Line Item' },
                    { key: 'budgeted_full_year', label: 'Full Year', align: 'right', render: (r) => fmtMoney(r.budgeted_full_year) },
                    { key: 'budgeted_to_date', label: 'Budgeted', align: 'right', render: (r) => fmtMoney(r.budgeted_to_date) },
                    { key: 'actual_to_date', label: 'Actual', align: 'right', render: (r) => r.actual_to_date !== null ? fmtMoney(r.actual_to_date) : '-' },
                    {
                      key: 'variance',
                      label: 'Variance',
                      align: 'right',
                      render: (r) =>
                        r.variance !== null ? (
                          <span className={r.variance >= 0 ? 'text-emerald-600 dark:text-[#4ADE80]' : 'text-rose-600 dark:text-[#F87171]'}>
                            {fmtMoney(r.variance)}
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
                ['ecl', 'IFRS 9 ECL'],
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
              {finTab !== 'balance' && finTab !== 'trial' && finTab !== 'ecl' && (
                <div>
                  <label className={labelCls}>From</label>
                  <input type="date" value={finFrom} onChange={(e) => setFinFrom(e.target.value)} className={inputCls} />
                </div>
              )}
              <div>
                <label className={labelCls}>{finTab === 'balance' || finTab === 'trial' || finTab === 'ecl' ? 'As Of' : 'To'}</label>
                <input type="date" value={finTo} onChange={(e) => setFinTo(e.target.value)} className={inputCls} />
              </div>
              <button onClick={() => loadFinancials(finTab)} className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">
                Generate
              </button>
              {finData && ['income', 'balance', 'cashflow', 'ecl'].includes(finTab) && (
                <>
                  <button onClick={exportFinancialCsv} className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]">
                    <Download className="w-3.5 h-3.5" /> CSV
                  </button>
                  <button onClick={exportFinancialPdf} className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]">
                    <Printer className="w-3.5 h-3.5" /> PDF
                  </button>
                </>
              )}
              {canApprove && finTab === 'income' && (
                <button
                  onClick={() => setCloseOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-2 text-sm font-semibold rounded-lg bg-amber-50 dark:bg-[#3D2812] text-amber-700 dark:text-[#FBBF24] border border-amber-300 dark:border-[#F2994A]/50"
                >
                  <Lock className="w-3.5 h-3.5" /> Year-End Close
                </button>
              )}
            </div>
          </div>

          {finData && finTab === 'income' && (
            <div className="space-y-4">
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
                    <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtMoney(l.amount)}</span>
                  </button>
                ))}
                <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2">
                  <span>Total Income</span>
                  <span className="font-mono tabular-nums">{fmtMoney(finData.total_income)}</span>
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
                    <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtMoney(l.amount)}</span>
                  </button>
                ))}
                <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2">
                  <span>Total Expenses</span>
                  <span className="font-mono tabular-nums">{fmtMoney(finData.total_expenses)}</span>
                </div>
                <div className="flex justify-between text-base font-bold text-blue-600 dark:text-[#60A5FA] pt-3 border-t border-slate-200 dark:border-[#2D9CDB]">
                  <span>Net Income</span>
                  <span className="font-mono tabular-nums">{fmtMoney(finData.net_income)}</span>
                </div>
              </div>
            </div>
          )}

          {finData && finTab === 'ecl' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-100">
                <div className="font-bold">Draft expected credit loss estimate · review before accounting use</div>
                <div className="mt-1">This worksheet applies EAD × probability-weighted PD × LGD. Stage allocation currently uses days-past-due backstops; discounting and comparison of credit risk with initial recognition are not included. No journal is posted from this report.</div>
                {!finData.configured && <div className="mt-1 font-semibold">Enter Stage 1 PD, Stage 2 lifetime PD, and LGD assumptions to calculate estimates.</div>}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {(finData.stage_totals || []).map((stage: any) => (
                  <div key={stage.stage} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#8DA6C4]">Stage {stage.stage}</div>
                    <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white">{fmtMoney(stage.exposure)}</div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-[#8DA6C4]">{stage.loan_count} loans · {stage.ecl === null ? 'ECL needs policy inputs' : `ECL ${fmtMoney(stage.ecl)}`}</div>
                  </div>
                ))}
              </div>

              {isAdmin && (
                <form onSubmit={saveEclPolicy} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">ECL Policy Inputs</h3>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-[#8DA6C4]">Editable starting point. Use assumptions approved for your institution.</p>
                    </div>
                    <button type="submit" disabled={eclPolicyBusy} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{eclPolicyBusy ? 'Saving…' : 'Save assumptions'}</button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    {[
                      ['stage_2_days_past_due', 'Stage 2 DPD threshold'],
                      ['stage_3_days_past_due', 'Stage 3 DPD threshold'],
                      ['stage_1_pd_12m', 'Stage 1 12-month PD (%)'],
                      ['stage_2_pd_lifetime', 'Stage 2 lifetime PD (%)'],
                      ['lgd', 'Loss Given Default (%)'],
                    ].map(([key, label]) => (
                      <div key={key}>
                        <label className={labelCls}>{label}</label>
                        <input type="number" min="0" max={key.includes('days') ? '730' : '100'} step={key.includes('days') ? '1' : '0.01'} value={eclPolicyForm[key] ?? ''} required={!key.includes('days')}
                          onChange={(event) => setEclPolicyForm({ ...eclPolicyForm, [key]: event.target.value === '' ? '' : Number(event.target.value) })} className={inputCls} />
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 overflow-x-auto">
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#8DA6C4]">Forward-looking scenarios · weights must total 100%</div>
                      <button type="button" onClick={() => setEclPolicyForm({ ...eclPolicyForm, scenarios: [...eclPolicyForm.scenarios, { name: `Scenario ${eclPolicyForm.scenarios.length + 1}`, weight_pct: 0, pd_multiplier: 1 }] })} disabled={eclPolicyForm.scenarios.length >= 10} className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold text-blue-600 hover:bg-blue-50 disabled:opacity-50 dark:text-blue-300 dark:hover:bg-blue-500/10"><Plus className="h-3 w-3" /> Add scenario</button>
                    </div>
                    <table className="w-full min-w-[480px] text-xs">
                      <thead><tr className="text-left text-slate-500 dark:text-[#8DA6C4]"><th className="py-1 pr-3">Scenario</th><th className="py-1 pr-3">Weight (%)</th><th className="py-1 pr-3">PD multiplier</th><th className="py-1" /></tr></thead>
                      <tbody>{(eclPolicyForm.scenarios || []).map((scenario: any, index: number) => (
                        <tr key={scenario.name} className="border-t border-slate-100 dark:border-[#1E3552]">
                          <td className="py-1.5 pr-3"><input type="text" maxLength={40} value={scenario.name} onChange={(event) => setEclPolicyForm({ ...eclPolicyForm, scenarios: eclPolicyForm.scenarios.map((item: any, i: number) => i === index ? { ...item, name: event.target.value } : item) })} className={`${inputCls} max-w-48`} /></td>
                          <td className="py-1.5 pr-3"><input type="number" min="0" max="100" step="0.01" value={scenario.weight_pct} onChange={(event) => setEclPolicyForm({ ...eclPolicyForm, scenarios: eclPolicyForm.scenarios.map((item: any, i: number) => i === index ? { ...item, weight_pct: Number(event.target.value) } : item) })} className={`${inputCls} max-w-40`} /></td>
                          <td className="py-1.5 pr-3"><input type="number" min="0" max="10" step="0.01" value={scenario.pd_multiplier} onChange={(event) => setEclPolicyForm({ ...eclPolicyForm, scenarios: eclPolicyForm.scenarios.map((item: any, i: number) => i === index ? { ...item, pd_multiplier: Number(event.target.value) } : item) })} className={`${inputCls} max-w-40`} /></td>
                          <td className="py-1.5 text-right"><button type="button" disabled={eclPolicyForm.scenarios.length <= 1} onClick={() => setEclPolicyForm({ ...eclPolicyForm, scenarios: eclPolicyForm.scenarios.filter((_item: any, i: number) => i !== index) })} title="Remove scenario" className="rounded p-1 text-rose-600 hover:bg-rose-50 disabled:opacity-30 dark:text-rose-300 dark:hover:bg-rose-500/10"><Trash2 className="h-3.5 w-3.5" /></button></td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                </form>
              )}

              <DataTable<any>
                rowKey={(row) => row.loan_id}
                rows={finData.rows || []}
                exportName="ifrs9_ecl_estimate"
                columns={[
                  { key: 'stage', label: 'Stage', render: (row) => `Stage ${row.stage}` },
                  { key: 'loan_no', label: 'Loan #' },
                  { key: 'client', label: 'Client' },
                  { key: 'location', label: 'Location' },
                  { key: 'days_past_due', label: 'Days Past Due', align: 'right' },
                  { key: 'exposure', label: 'Exposure', align: 'right', render: (row) => fmtMoney(row.exposure), csvValue: (row) => (row.exposure / 100).toFixed(2) },
                  { key: 'weighted_pd_pct', label: 'Weighted PD', align: 'right', render: (row) => row.weighted_pd_pct === null ? '—' : `${row.weighted_pd_pct.toFixed(2)}%` },
                  { key: 'lgd_pct', label: 'LGD', align: 'right', render: (row) => row.lgd_pct === null ? '—' : `${row.lgd_pct.toFixed(2)}%` },
                  { key: 'ecl', label: 'ECL Estimate', align: 'right', render: (row) => row.ecl === null ? '—' : fmtMoney(row.ecl), csvValue: (row) => row.ecl === null ? '' : (row.ecl / 100).toFixed(2) },
                ]}
              />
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
                  render: (r: any) => (k === 'metric' ? r[k] : r[k] !== undefined ? fmtMoney(r[k]) : ''),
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
                    Assets: {fmtMoney(finData.total_assets)} | Liabilities + Equity: {fmtMoney(finData.total_liabilities_and_equity)} (
                    {finData.balanced ? 'BALANCED' : 'OUT OF BALANCE'})
                  </span>
                </div>
                <span className="text-slate-400 font-normal">Click any account row for full GL ledger</span>
              </div>
              <div className="space-y-4">
                <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-2">
                  <h4 className="text-sm font-bold text-blue-600 dark:text-[#60A5FA]">Assets</h4>
                  {[
                    { label: 'Current Assets', rows: finData.current_assets || [], total: finData.total_current_assets },
                    { label: 'Non-current Assets', rows: finData.non_current_assets || [], total: finData.total_non_current_assets },
                  ].map((group) => (
                    <div key={group.label} className="space-y-1.5">
                      <h5 className="pt-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{group.label}</h5>
                      {group.rows.map((a: any) => (
                        <button
                          type="button"
                          key={a.code}
                          onClick={() => openAccountLedger(a.code, yearStart, finTo)}
                          className="w-full flex justify-between text-sm py-1.5 px-1.5 -mx-1.5 rounded hover:bg-slate-50 dark:hover:bg-[#14263D] border-b border-slate-100 dark:border-[#172C47] text-left"
                        >
                          <span className="text-slate-800 dark:text-[#E6EEF8]">{a.code} - {a.name}</span>
                          <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtMoney(a.debit - a.credit)}</span>
                        </button>
                      ))}
                      <div className="flex justify-between text-sm font-medium text-slate-700 dark:text-slate-200 pt-1">
                        <span>Total {group.label}</span>
                        <span className="font-mono tabular-nums">{fmtMoney(group.total)}</span>
                      </div>
                    </div>
                  ))}
                  <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2">
                    <span>Total Assets</span>
                    <span className="font-mono tabular-nums">{fmtMoney(finData.total_assets)}</span>
                  </div>
                </div>

                <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-2">
                  <h4 className="text-sm font-bold text-amber-600 dark:text-[#FBBF24]">Liabilities</h4>
                  {[
                    { label: 'Current Liabilities', rows: finData.current_liabilities || [], total: finData.total_current_liabilities },
                    { label: 'Non-current Liabilities', rows: finData.non_current_liabilities || [], total: finData.total_non_current_liabilities },
                  ].map((group) => (
                    <div key={group.label} className="space-y-1.5">
                      <h5 className="pt-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{group.label}</h5>
                      {group.rows.map((a: any) => (
                        <button
                          type="button"
                          key={a.code}
                          onClick={() => openAccountLedger(a.code, yearStart, finTo)}
                          className="w-full flex justify-between text-sm py-1.5 px-1.5 -mx-1.5 rounded hover:bg-slate-50 dark:hover:bg-[#14263D] border-b border-slate-100 dark:border-[#172C47] text-left"
                        >
                          <span className="text-slate-800 dark:text-[#E6EEF8]">{a.code} - {a.name}</span>
                          <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtMoney(a.credit - a.debit)}</span>
                        </button>
                      ))}
                      <div className="flex justify-between text-sm font-medium text-slate-700 dark:text-slate-200 pt-1">
                        <span>Total {group.label}</span>
                        <span className="font-mono tabular-nums">{fmtMoney(group.total)}</span>
                      </div>
                    </div>
                  ))}
                  <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2">
                    <span>Total Liabilities</span>
                    <span className="font-mono tabular-nums">{fmtMoney(finData.total_liabilities)}</span>
                  </div>
                </div>

                <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-2">
                  <h4 className="text-sm font-bold text-emerald-600 dark:text-[#4ADE80]">Equity</h4>
                  {(finData.equity || []).map((a: any) => (
                    <button
                      type="button"
                      key={a.code}
                      onClick={() => openAccountLedger(a.code, yearStart, finTo)}
                      className="w-full flex justify-between text-sm py-1.5 px-1.5 -mx-1.5 rounded hover:bg-slate-50 dark:hover:bg-[#14263D] border-b border-slate-100 dark:border-[#172C47] text-left"
                    >
                      <span className="text-slate-800 dark:text-[#E6EEF8]">{a.code} - {a.name}</span>
                      <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtMoney(a.credit - a.debit)}</span>
                    </button>
                  ))}
                  <div className="flex justify-between text-sm py-1.5 border-b border-slate-100 dark:border-[#172C47] text-emerald-600 dark:text-[#4ADE80]">
                    <span>Profit or Loss for the Year</span>
                    <span className="font-mono tabular-nums">{fmtMoney(finData.profit_loss_current)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2">
                    <span>Total Equity</span>
                    <span className="font-mono tabular-nums">{fmtMoney(finData.total_equity)}</span>
                  </div>
                </div>

                <div className="flex justify-between rounded-xl border border-slate-200 dark:border-[#1E3552] bg-slate-50 dark:bg-[#14263D] px-4 py-3 font-bold text-slate-900 dark:text-white">
                  <span>Total Liabilities &amp; Equity</span>
                  <span className="font-mono tabular-nums">{fmtMoney(finData.total_liabilities_and_equity)}</span>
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
                { key: 'debit', label: 'Debit', align: 'right', render: (r) => fmtMoney(r.debit), csvValue: (r) => (r.debit / 100).toFixed(2) },
                { key: 'credit', label: 'Credit', align: 'right', render: (r) => fmtMoney(r.credit), csvValue: (r) => (r.credit / 100).toFixed(2) },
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
                debit: fmtMoney(finData.total_debit),
                credit: fmtMoney(finData.total_credit),
              }}
            />
          )}

          {finData && finTab === 'cashflow' && (
            <div className="max-w-5xl rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
              <div className="space-y-5">
                <div className="flex justify-between gap-4 border-b border-slate-200 pb-3 text-sm dark:border-[#1E3552]">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">Opening Cash</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">{fmtMoney(finData.opening_cash)}</span>
                </div>

                <section>
                  <h4 className="mb-2 text-sm font-bold text-emerald-600 dark:text-[#4ADE80]">Cash Inflows</h4>
                  {(finData.inflows || []).length ? (finData.inflows || []).map((line: any, index: number) => (
                    <div key={`${line.description}-${index}`} className="flex justify-between gap-4 border-b border-slate-100 py-2 text-sm dark:border-[#172C47]">
                      <span className="text-slate-700 dark:text-[#E6EEF8]">{line.description}</span>
                      <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtMoney(line.amount)}</span>
                    </div>
                  )) : <p className="py-2 text-xs text-slate-400">No cash inflows in this period.</p>}
                  <div className="flex justify-between gap-4 border-b border-slate-200 py-2 text-sm font-semibold dark:border-[#1E3552]">
                    <span>Total Cash Inflows</span>
                    <span className="font-mono tabular-nums">{fmtMoney(cashFlowTotalInflows)}</span>
                  </div>
                </section>

                <section>
                  <h4 className="mb-2 text-sm font-bold text-rose-600 dark:text-[#F87171]">Cash Outflows</h4>
                  {(finData.outflows || []).length ? (finData.outflows || []).map((line: any, index: number) => (
                    <div key={`${line.description}-${index}`} className="flex justify-between gap-4 border-b border-slate-100 py-2 text-sm dark:border-[#172C47]">
                      <span className="text-slate-700 dark:text-[#E6EEF8]">{line.description}</span>
                      <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtMoney(line.amount)}</span>
                    </div>
                  )) : <p className="py-2 text-xs text-slate-400">No cash outflows in this period.</p>}
                  <div className="flex justify-between gap-4 border-b border-slate-200 py-2 text-sm font-semibold dark:border-[#1E3552]">
                    <span>Total Cash Outflows</span>
                    <span className="font-mono tabular-nums">{fmtMoney(cashFlowTotalOutflows)}</span>
                  </div>
                </section>

                <div className="flex justify-between gap-4 rounded-lg bg-blue-50 px-3 py-2.5 text-sm font-semibold text-blue-700 dark:bg-[#14263D] dark:text-[#93C5FD]">
                  <span>Net Change in Cash</span>
                  <span className="font-mono tabular-nums">{fmtMoney(finData.net_change_in_cash)}</span>
                </div>
                <div className="flex justify-between gap-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-3 text-base font-bold text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-[#4ADE80]">
                  <span>Closing Cash</span>
                  <span className="font-mono tabular-nums">{fmtMoney(finData.closing_cash)}</span>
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
                setCoaForm({ code: nextGLCodePreview(accounts, 'Expense'), name: '', type: 'Expense', is_control: false, balance_sheet_classification: 'Current' });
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
              { key: 'balance_sheet_classification', label: 'Balance Sheet Class', render: (r) => r.balance_sheet_classification || '—' },
              { key: 'is_control', label: 'Control', render: (r) => (r.is_control ? 'Yes' : 'No') },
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
                      balance_sheet_classification: a.balance_sheet_classification || 'Current',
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
      {tab === 'postings' && (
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
            rowKey={(_r, i) => i}
            rows={postings.manual || []}
            exportName="manual_postings"
            searchPlaceholder="Search manual ledger postings..."
            columns={[
              { key: 'date', label: 'Date' },
              { key: 'batch_name', label: 'Batch Name' },
              { key: 'description', label: 'Description' },
              { key: 'account', label: 'Account' },
              { key: 'location', label: 'Location' },
              { key: 'dr', label: 'Debit', align: 'right', render: (r) => fmtMoney(r.dr) },
              { key: 'cr', label: 'Credit', align: 'right', render: (r) => fmtMoney(r.cr) },
            ]}
          />
        </div>
      )}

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
            <div className="sm:col-span-2 flex flex-wrap gap-2">
              <CsvImportMenu
                label="Import Budget CSV"
                templateName="annual_budget_template.csv"
                templateHeaders={['section', 'label', 'recon_source', ...MONTHS.map((month) => month.toLowerCase())]}
                onImport={handleImportBudgetCsv}
              />
            </div>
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
            <label className={labelCls}>GL Code (auto-generated)</label>
            <input required value={coaForm.code} readOnly className={`${inputCls} font-mono font-semibold`} />
          </div>
          <div>
            <label className={labelCls}>Name *</label>
            <input required value={coaForm.name} onChange={(e) => setCoaForm({ ...coaForm, name: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Type</label>
            <select
              value={coaForm.type}
              onChange={(e) => {
                const type = e.target.value;
                setCoaForm({
                  ...coaForm,
                  type,
                  code:
                    coaEdit && type === coaEdit.type
                      ? coaEdit.code
                      : nextGLCodePreview(accounts, type),
                });
              }}
              className={inputCls}
            >
              <option value="Asset">Asset</option>
              <option value="Liability">Liability</option>
              <option value="Equity">Equity</option>
              <option value="Income">Income</option>
              <option value="Expense">Expense</option>
            </select>
          </div>
          {(coaForm.type === 'Asset' || coaForm.type === 'Liability') && (
            <div>
              <label className={labelCls}>Balance Sheet Classification</label>
              <select
                value={coaForm.balance_sheet_classification}
                onChange={(e) => setCoaForm({ ...coaForm, balance_sheet_classification: e.target.value })}
                className={inputCls}
              >
                <option value="Current">Current</option>
                <option value="Non-current">Non-current</option>
              </select>
            </div>
          )}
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
                    {fmtMoney(ledgerData.opening_balance)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-[#8DA6C4]">Total Dr: </span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {fmtMoney(ledgerData.total_debit)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-[#8DA6C4]">Total Cr: </span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {fmtMoney(ledgerData.total_credit)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-[#8DA6C4]">Closing: </span>
                  <span className="font-mono font-bold text-blue-600 dark:text-[#60A5FA]">
                    {fmtMoney(ledgerData.closing_balance)}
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
              { key: 'batch_name', label: 'Batch Name', render: (r) => r.batch_name || '-' },
              { key: 'reference', label: 'Reference', render: (r) => <span className="font-mono text-xs">{r.reference || `JE-${r.journal_id}`}</span> },
              { key: 'source_type', label: 'Source', render: (r) => <span className="capitalize">{(r.source_type || 'manual').replace(/_/g, ' ')}</span> },
              { key: 'description', label: 'Description', render: (r) => r.memo ? `${r.description} (${r.memo})` : r.description },
              { key: 'debit', label: 'Debit', align: 'right', render: (r) => (r.debit ? fmtMoney(r.debit) : '-'), csvValue: (r) => (r.debit / 100).toFixed(2) },
              { key: 'credit', label: 'Credit', align: 'right', render: (r) => (r.credit ? fmtMoney(r.credit) : '-'), csvValue: (r) => (r.credit / 100).toFixed(2) },
              {
                key: 'running_balance',
                label: 'Running Bal',
                align: 'right',
                render: (r) => <span className="font-semibold">{fmtMoney(r.running_balance)}</span>,
                csvValue: (r) => (r.running_balance / 100).toFixed(2),
              },
            ]}
          />
        </div>
      </Modal>

      <Modal open={closeOpen} title="Year-End Close" onClose={() => setCloseOpen(false)} widthClass="max-w-lg">
        <form onSubmit={handleYearEndClose} className="space-y-4">
          <div>
            <label className={labelCls}>Financial year to close</label>
            <input type="number" min="1900" max={today.slice(0, 4)} step="1" value={closeYear} onChange={(e) => setCloseYear(e.target.value)} className={inputCls} required />
            <p className="mt-1 text-xs text-slate-500 dark:text-[#8DA6C4]">Closing date: {/^\d{4}$/.test(closeYear) ? `${closeYear}-12-31` : 'enter a 4-digit year'}</p>
          </div>
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
            This posts the year’s net profit or loss to account 3100 Retained Earnings, clears the year’s Income and Expense balances, and prevents later journal entries dated in the closed year. A financial year can only be closed after 31 December.
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => setCloseOpen(false)} className="rounded-lg bg-slate-100 px-4 py-2 text-sm font-medium text-slate-700 dark:bg-[#14263D] dark:text-[#CBD5E1]">Cancel</button>
            <button type="submit" disabled={!closeYearValid || closeBusy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40">{closeBusy ? 'Closing…' : 'Close Financial Year'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
