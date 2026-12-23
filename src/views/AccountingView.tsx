import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Lock, CheckCircle, AlertCircle, Upload } from 'lucide-react';
import {
  apiFetch,
  canPerm,
  fmtMoney,
  NavIntent,
  parseCsvText,
  PermissionMatrix,
  todayStr,
  User,
} from '../lib/api';
import { SUPPORTED_CURRENCIES } from '../lib/currencies';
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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type JournalLineDraft = {
  account: string;
  debit: string;
  credit: string;
  memo: string;
  location: string;
  cost_center_id: string;
  tax_code_id: string;
  dimensions: Record<string, string>;
};

type JournalDraft = {
  entry_date: string;
  description: string;
  reference: string;
  currency_code: string;
  exchange_rate: number;
  auto_reverse_date: string | null;
  lines: JournalLineDraft[];
  preview?: any;
};

const emptyJournalLine = (): JournalLineDraft => ({
  account: '', debit: '', credit: '', memo: '', location: '', cost_center_id: '', tax_code_id: '', dimensions: {},
});

const createJournalReference = () => `GJ-${Date.now().toString(36).toUpperCase()}`;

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

  const [tab, setTab] = useState('journal');
  const [journalSubtab, setJournalSubtab] = useState('batch');
  const [accountingPeriods, setAccountingPeriods] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [locations, setLocations] = useState<string[]>([]);
  const [expCategories, setExpCategories] = useState<any[]>([]);
  const [dimensions, setDimensions] = useState<Array<{ code: string; name: string; active: number }>>([]);
  const [taxCodes, setTaxCodes] = useState<Array<{ id: number; code: string; name: string; rate_percent: number; direction: 'input' | 'output'; tax_account_code: string; active: number }>>([]);
  const [exchangeRates, setExchangeRates] = useState<Array<{ id: number; rate_date: string; base_currency: string; transaction_currency: string; rate: number; source: string }>>([]);
  const [baseCurrency, setBaseCurrency] = useState('USD');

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

  // Journal Entry
  const [jeDate, setJeDate] = useState(today);
  const [jeDesc, setJeDesc] = useState('');
  const [jeRef, setJeRef] = useState(createJournalReference);
  const [jeLines, setJeLines] = useState<JournalLineDraft[]>([emptyJournalLine(), emptyJournalLine()]);
  const [jeCurrency, setJeCurrency] = useState('USD');
  const [jeRate, setJeRate] = useState('1');
  const [jeRateStatus, setJeRateStatus] = useState('');
  const [jeAutoReverseDate, setJeAutoReverseDate] = useState('');
  const [importedJournals, setImportedJournals] = useState<JournalDraft[]>([]);
  const [importBusy, setImportBusy] = useState(false);
  const [fxAsOfDate, setFxAsOfDate] = useState(today);
  const [fxPnlAccount, setFxPnlAccount] = useState('');
  const [fxFctrAccount, setFxFctrAccount] = useState('');
  const [fxPreview, setFxPreview] = useState<any | null>(null);
  const [fxPreviewBusy, setFxPreviewBusy] = useState(false);
  const [costCenters, setCostCenters] = useState<Array<{ id: number; name: string; active: number }>>([]);
  const [journalPreview, setJournalPreview] = useState<any | null>(null);
  const [journalPreviewLoading, setJournalPreviewLoading] = useState(false);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [journalEvidence, setJournalEvidence] = useState<Array<{ id: number; filename: string; size_bytes: number }>>([]);
  const [journalBusy, setJournalBusy] = useState(false);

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
      const [accRes, locRes, catRes, budRes, centerRes, dimensionRes, company, periodRes, rateRes, taxCodeRows] = await Promise.all([
        apiFetch<any[]>('/api/accounting/accounts'),
        apiFetch<any[]>('/api/settings/locations?active_only=true'),
        apiFetch<any[]>('/api/accounting/expense-categories'),
        apiFetch<{ budgets: any[]; recon_sources: Record<string, { description: string }> }>('/api/budgets'),
        apiFetch<Array<{ id: number; name: string; active: number }>>('/api/accounting/cost-centers?active_only=true'),
        apiFetch<Array<{ code: string; name: string; active: number }>>('/api/accounting/dimensions?active_only=true'),
        apiFetch<Record<string, string>>('/api/company'),
        apiFetch<any[]>('/api/accounting/periods'),
        apiFetch<Array<{ id: number; rate_date: string; base_currency: string; transaction_currency: string; rate: number; source: string }>>('/api/accounting/exchange-rates'),
        apiFetch<Array<{ id: number; code: string; name: string; rate_percent: number; direction: 'input' | 'output'; tax_account_code: string; active: number }>>('/api/accounting/tax-codes'),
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
      const base = (company.base_currency_code || 'USD').toUpperCase();
      setBaseCurrency(base);
      setJeCurrency((current) => current === 'USD' && base !== 'USD' ? base : current);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load accounting data.');
    }
  };

  useEffect(() => {
    loadBase();
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(`mf_gl_journal_draft_${user.id}`);
      if (!saved) return;
      const draft = JSON.parse(saved);
      const validLines = Array.isArray(draft?.lines) && draft.lines.length > 0 && draft.lines.every((line: any) =>
        line && typeof line === 'object' &&
        ['account', 'debit', 'credit', 'memo', 'location', 'cost_center_id'].every((key) => typeof line[key] === 'string') &&
        line.dimensions && typeof line.dimensions === 'object' && !Array.isArray(line.dimensions)
      );
      if (draft && validLines) {
        setJeDate(typeof draft.entry_date === 'string' ? draft.entry_date : today);
        setJeDesc(typeof draft.description === 'string' ? draft.description : '');
        setJeRef(typeof draft.reference === 'string' ? draft.reference : '');
        setJeCurrency(typeof draft.currency_code === 'string' ? draft.currency_code : 'USD');
        setJeRate(typeof draft.exchange_rate === 'number' || typeof draft.exchange_rate === 'string' ? String(draft.exchange_rate) : '1');
        setJeAutoReverseDate(typeof draft.auto_reverse_date === 'string' ? draft.auto_reverse_date : '');
        setJeLines(draft.lines);
      } else {
        onToast('error', 'Saved journal draft has an invalid format and was not restored.');
      }
    } catch (error) {
      onToast('error', error instanceof Error ? `Saved journal draft could not be restored: ${error.message}` : 'Saved journal draft could not be restored.');
    }
  }, []);

  useEffect(() => {
    if (!jeDate || !jeCurrency) return;
    if (jeCurrency === baseCurrency) {
      setJeRate('1');
      setJeRateStatus(`Base currency (${baseCurrency}); exchange rate is 1.000000.`);
      return;
    }
    let active = true;
    setJeRate('');
    setJeRateStatus('Looking up the RBZ rate for the selected posting date…');
    apiFetch<any>('/api/accounting/exchange-rates/lookup', {
      method: 'POST',
      json: { rate_date: jeDate, transaction_currency: jeCurrency },
    }).then((rate) => {
      if (!active) return;
      setJeRate(String(rate.rate));
      setJeRateStatus(`${rate.cached ? 'Saved' : 'RBZ'} rate · ${rate.rate} ${baseCurrency} per 1 ${jeCurrency}`);
      if (rate.id) {
        setExchangeRates((current) => current.some((item) => item.id === rate.id) ? current : [rate, ...current]);
      }
    }).catch((error) => {
      if (!active) return;
      setJeRate('');
      setJeRateStatus(error instanceof Error ? `${error.message} Maintain a verified rate in Treasury.` : 'RBZ lookup failed. Maintain a verified rate in Treasury.');
    });
    return () => { active = false; };
  }, [jeDate, jeCurrency, baseCurrency]);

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

  const jeDr = jeLines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const jeCr = jeLines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const parsedRate = Number(jeRate);
  const visibleDimensions = dimensions.filter((dimension) =>
    !['department', 'project', 'product'].includes(dimension.code.toLowerCase()) &&
    !['department', 'project', 'product'].includes(dimension.name.toLowerCase())
  );
  const jeRateOptions = exchangeRates
    .filter((rate) => rate.rate_date === jeDate && rate.base_currency === baseCurrency && rate.transaction_currency === jeCurrency)
    .sort((a, b) => b.id - a.id);
  const jeTaxTotal = jeLines.reduce((sum, line) => {
    const taxCode = taxCodes.find((item) => item.id === Number(line.tax_code_id));
    if (!taxCode) return sum;
    const grossCents = Math.round(Math.max(Number(line.debit) || 0, Number(line.credit) || 0) * 100);
    return sum + Math.round(grossCents * taxCode.rate_percent / (100 + taxCode.rate_percent));
  }, 0);
  const jeBaseDr = jeLines.reduce((sum, line) => sum + Math.round((Number(line.debit) || 0) * 100 * (Number.isFinite(parsedRate) ? parsedRate : 0)), 0);
  const jeBaseCr = jeLines.reduce((sum, line) => sum + Math.round((Number(line.credit) || 0) * 100 * (Number.isFinite(parsedRate) ? parsedRate : 0)), 0);
  const jeBalanced = Math.round(jeDr * 100) === Math.round(jeCr * 100) &&
    Math.round(jeDr * 100) > 0 && jeBaseDr === jeBaseCr && parsedRate > 0;

  const journalRequestBody = () => ({
    entry_date: jeDate,
    description: jeDesc,
    reference: jeRef,
    currency_code: jeCurrency,
    exchange_rate: Number(jeRate),
    auto_reverse_date: jeAutoReverseDate || null,
    lines: jeLines.filter((line) => line.account || line.debit || line.credit || line.memo),
  });

  const normalizeAccount = (value: string) => {
    const account = accounts.find((item) =>
      item.code.toLowerCase() === value.trim().toLowerCase() ||
      item.name.toLowerCase() === value.trim().toLowerCase()
    );
    if (!account) throw new Error(`Unknown GL account '${value}'.`);
    return account.code;
  };

  const parseImportAmount = (value: string, field: string) => {
    const normalized = value.trim().replace(/[$,\s]/g, '');
    if (!normalized) return 0;
    const amount = Number(normalized);
    if (!Number.isFinite(amount) || amount < 0) throw new Error(`${field} must be a non-negative number.`);
    return amount;
  };

  const parseJournalImport = async (rows: Array<Record<string, string>>): Promise<JournalDraft[]> => {
    if (rows.length === 0) throw new Error('No journal rows found in the import file.');
    const groups = new Map<string, { header: Omit<JournalDraft, 'lines' | 'exchange_rate'> & { exchange_rate?: number }; lines: JournalLineDraft[] }>();
    for (const [index, row] of rows.entries()) {
      const date = row.entry_date || row.date || '';
      const description = row.description || row.narration || '';
      const reference = row.reference || '';
      const key = row.journal_key || row.transaction_id || `${date}|${reference}|${description}`;
      if (!date || !description || !key) throw new Error(`Import row ${index + 2}: journal key, date, and description are required.`);
      const currency = (row.currency_code || baseCurrency).trim().toUpperCase();
      const rawRate = row.exchange_rate?.trim();
      const exchangeRate = rawRate ? Number(rawRate) : undefined;
      if (exchangeRate !== undefined && (!Number.isFinite(exchangeRate) || exchangeRate <= 0)) {
        throw new Error(`Import row ${index + 2}: exchange rate must be positive.`);
      }
      const header = {
        entry_date: date,
        description,
        reference,
        currency_code: currency,
        auto_reverse_date: row.auto_reverse_date || null,
        exchange_rate: exchangeRate,
      };
      let group = groups.get(key);
      if (!group) {
        group = { header, lines: [] };
        groups.set(key, group);
      } else if (
        group.header.entry_date !== header.entry_date ||
        group.header.description !== header.description ||
        group.header.reference !== header.reference ||
        group.header.currency_code !== header.currency_code ||
        (group.header.exchange_rate && exchangeRate && group.header.exchange_rate !== exchangeRate) ||
        group.header.auto_reverse_date !== header.auto_reverse_date
      ) {
        throw new Error(`Import row ${index + 2}: rows sharing journal key '${key}' must have identical header values and exchange rate.`);
      } else if (!group.header.exchange_rate && exchangeRate) {
        group.header.exchange_rate = exchangeRate;
      }

      const locationText = row.location || row.branch || '';
      const location = locationText
        ? locations.find((item) => item.toLowerCase() === locationText.trim().toLowerCase())
        : '';
      if (locationText && !location) throw new Error(`Import row ${index + 2}: unknown branch/location '${locationText}'.`);
      const centerText = row.cost_center || row.cost_center_id || '';
      const center = centerText
        ? costCenters.find((item) => String(item.id) === centerText.trim() || item.name.toLowerCase() === centerText.trim().toLowerCase())
        : undefined;
      if (centerText && !center) throw new Error(`Import row ${index + 2}: unknown cost center '${centerText}'.`);
      const taxText = (row.tax_code || row.tax_code_id || '').trim();
      const taxCode = taxText
        ? taxCodes.find((item) => String(item.id) === taxText || item.code.toLowerCase() === taxText.toLowerCase())
        : undefined;
      if (taxText && !taxCode) throw new Error(`Import row ${index + 2}: unknown tax code '${taxText}'.`);
      const dimensionValues: Record<string, string> = {};
      for (const dimension of dimensions) {
        const value = row[dimension.code] || row[dimension.name.toLowerCase().replace(/\s+/g, '_')] || '';
        if (value) dimensionValues[dimension.code] = value;
      }
      group.lines.push({
        account: normalizeAccount(row.account || row.account_code || ''),
        debit: String(parseImportAmount(row.debit || '', `Import row ${index + 2} debit`)),
        credit: String(parseImportAmount(row.credit || '', `Import row ${index + 2} credit`)),
        memo: row.memo || row.line_description || '',
        location: location || '',
        cost_center_id: center ? String(center.id) : '',
        tax_code_id: taxCode ? String(taxCode.id) : '',
        dimensions: dimensionValues,
      });
    }

    const result: JournalDraft[] = [];
    for (const group of groups.values()) {
      let rate = group.header.exchange_rate;
      if (group.header.currency_code === baseCurrency) {
        rate = 1;
      } else if (!rate) {
        const lookup = await apiFetch<any>('/api/accounting/exchange-rates/lookup', {
          method: 'POST',
          json: { rate_date: group.header.entry_date, transaction_currency: group.header.currency_code },
        });
        rate = Number(lookup.rate);
      }
      const journal: JournalDraft = { ...group.header, exchange_rate: Number(rate), lines: group.lines };
      journal.preview = await apiFetch<any>('/api/accounting/journal-entry/preview', {
        method: 'POST',
        json: journal,
      });
      result.push(journal);
    }
    return result;
  };

  const importJournalCsv = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setImportBusy(true);
    try {
      const rows = parseCsvText(await file.text());
      const parsed = await parseJournalImport(rows);
      setImportedJournals(parsed);
      onToast('success', `Loaded ${parsed.length} journal(s) from CSV. Review the batch before submitting.`);
    } catch (error) {
      onToast('error', error instanceof Error ? error.message : 'Journal CSV import failed.');
    } finally {
      setImportBusy(false);
    }
  };

  const submitImportedJournals = async () => {
    setImportBusy(true);
    try {
      await apiFetch('/api/accounting/journal-batch', {
        method: 'POST',
        json: { entries: importedJournals.map(({ preview: _preview, ...entry }) => entry) },
      });
      onToast('success', `${importedJournals.length} imported journal(s) submitted for independent approval.`);
      setImportedJournals([]);
    } catch (error) {
      onToast('error', error instanceof Error ? error.message : 'Unable to submit imported journals.');
    } finally {
      setImportBusy(false);
    }
  };

  const downloadJournalTemplate = () => {
    const template = [
      'journal_key,entry_date,reference,description,currency_code,exchange_rate,auto_reverse_date,account,debit,credit,location,cost_center,tax_code',
    ].join('\r\n');
    const blob = new Blob([template], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'journal-import-template.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleJournalGridPaste = (event: React.ClipboardEvent<HTMLTableElement>) => {
    const text = event.clipboardData.getData('text/plain');
    const target = event.target as HTMLElement;
    const cell = target.closest('td');
    if (!text.includes('\t') || !cell || cell.dataset.col !== '2') return;
    event.preventDefault();
    const firstLine = text.split(/\r?\n/, 1)[0].toLowerCase();
    const columns = 'account\tlocation\tcost_center\tdebit\tcredit\tmemo';
    const rows = parseCsvText(firstLine.includes('account') ? text : `${columns}\n${text}`, '\t');
    const start = Number(target.closest('tr')?.dataset.row || 0);
    let pastedLines: JournalLineDraft[];
    try {
      pastedLines = rows.map((row) => {
        const centerText = row.cost_center || row.cost_center_id || '';
        const center = costCenters.find((item) => String(item.id) === centerText.trim() || item.name.toLowerCase() === centerText.trim().toLowerCase());
        return {
          ...emptyJournalLine(),
          account: row.account ? normalizeAccount(row.account) : '',
          location: row.location || '',
          cost_center_id: center ? String(center.id) : '',
          debit: row.debit || '',
          credit: row.credit || '',
          memo: row.memo || '',
        };
      });
    } catch (error) {
      onToast('error', error instanceof Error ? error.message : 'Unable to paste journal rows.');
      return;
    }
    setJeLines((current) => {
      const next = [...current];
      pastedLines.forEach((line, offset) => { next[start + offset] = line; });
      while (next.length < start + pastedLines.length) next.push(emptyJournalLine());
      return next;
    });
  };

  const handleJournalGridKeyDown = (event: React.KeyboardEvent<HTMLTableElement>) => {
    const target = event.target as HTMLElement;
    const row = Number(target.closest('tr')?.dataset.row);
    const col = Number(target.closest('td')?.dataset.col);
    if (!Number.isInteger(row) || !Number.isInteger(col)) return;
    if (event.ctrlKey && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      setJeLines((current) => [...current.slice(0, row + 1), { ...current[row], dimensions: { ...current[row].dimensions } }, ...current.slice(row + 1)]);
      return;
    }
    if (!['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    if (target.tagName === 'SELECT') return;
    event.preventDefault();
    const movingUp = event.key === 'ArrowUp' || (event.key === 'Enter' && event.shiftKey);
    const nextRow = row + (movingUp ? -1 : 1);
    if (nextRow >= jeLines.length) {
      setJeLines((current) => [...current, emptyJournalLine()]);
      window.setTimeout(() => {
        const table = target.closest('table');
        table?.querySelector<HTMLElement>(`tr[data-row="${nextRow}"] td[data-col="${col}"] input, tr[data-row="${nextRow}"] td[data-col="${col}"] select`)?.focus();
      });
      return;
    }
    const clampedNextRow = Math.max(0, nextRow);
    window.setTimeout(() => {
      const table = target.closest('table');
      table?.querySelector<HTMLElement>(`tr[data-row="${clampedNextRow}"] td[data-col="${col}"] input, tr[data-row="${clampedNextRow}"] td[data-col="${col}"] select`)?.focus();
    });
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

  const previewJournal = async (showModal = true) => {
    try {
      const preview = await apiFetch<any>('/api/accounting/journal-entry/preview', {
        method: 'POST',
        json: journalRequestBody(),
      });
      setJournalPreview(preview);
      if (showModal) setPreviewModalOpen(true);
      return preview;
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Journal preview failed.');
      return null;
    }
  };

  useEffect(() => {
    if (tab !== 'journal' || journalSubtab !== 'batch') {
      setJournalPreviewLoading(false);
      return;
    }
    const hasInput = Boolean(
      jeDesc.trim() ||
      jeRef.trim() ||
      jeLines.some((line) => line.account || line.debit || line.credit || line.memo || line.location || line.cost_center_id || Object.values(line.dimensions).some(Boolean))
    );
    if (!hasInput) {
      setJournalPreview(null);
      setJournalPreviewLoading(false);
      return;
    }

    let active = true;
    setJournalPreviewLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const preview = await apiFetch<any>('/api/accounting/journal-entry/preview', {
          method: 'POST',
          json: journalRequestBody(),
        });
        if (active) setJournalPreview(preview);
      } catch (err) {
        if (active) {
          setJournalPreview({
            valid: false,
            debit_total: 0,
            credit_total: 0,
            errors: [err instanceof Error ? err.message : 'Journal pre-flight failed.'],
          });
        }
      } finally {
        if (active) setJournalPreviewLoading(false);
      }
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [tab, journalSubtab, jeDate, jeDesc, jeRef, jeLines, jeCurrency, jeRate, jeAutoReverseDate]);

  const uploadJournalEvidenceFiles = async (files: File[]) => {
    setJournalBusy(true);
    try {
      for (const file of files) {
        if (file.size > 5 * 1024 * 1024) throw new Error(`${file.name} exceeds the 5 MB evidence limit.`);
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error(`Unable to read ${file.name}.`));
          reader.onload = () => {
            const result = String(reader.result || '');
            const encoded = result.slice(result.indexOf(',') + 1);
            if (!encoded) reject(new Error(`Unable to read ${file.name}.`));
            else resolve(encoded);
          };
          reader.readAsDataURL(file);
        });
        const uploaded = await apiFetch<{ id: number; filename: string; size_bytes: number }>('/api/accounting/evidence', {
          method: 'POST',
          json: { filename: file.name, base64 },
        });
        setJournalEvidence((current) => [...current, uploaded]);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Evidence upload failed.');
    } finally {
      setJournalBusy(false);
    }
  };

  const handleEvidenceFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = '';
    await uploadJournalEvidenceFiles(files);
  };

  const handleEvidenceDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (journalBusy) return;
    void uploadJournalEvidenceFiles(Array.from(event.dataTransfer.files || []));
  };

  const removeJournalEvidence = async (id: number) => {
    try {
      await apiFetch(`/api/accounting/evidence/${id}`, { method: 'DELETE' });
      setJournalEvidence((current) => current.filter((evidence) => evidence.id !== id));
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to remove evidence.');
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

  const submitJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setJournalBusy(true);
      const preview = await previewJournal(false);
      if (!preview?.valid) return;
      await apiFetch('/api/accounting/journal-entry', {
        method: 'POST',
        json: { ...journalRequestBody(), evidence_ids: journalEvidence.map((item) => item.id) },
      });
      onToast('success', 'Journal submitted for independent approval.');
      setJeDesc('');
      setJeRef(createJournalReference());
      setJeDate(today);
      setJeCurrency(baseCurrency);
      setJeRate('1');
      setJeAutoReverseDate('');
      setJournalEvidence([]);
      setJournalPreview(null);
      setJeLines([emptyJournalLine(), emptyJournalLine()]);
      localStorage.removeItem(`mf_gl_journal_draft_${user.id}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Journal entry failed.');
    } finally {
      setJournalBusy(false);
    }
  };

  const saveJournalDraftLocally = () => {
    try {
      localStorage.setItem(`mf_gl_journal_draft_${user.id}`, JSON.stringify({
        entry_date: jeDate,
        description: jeDesc,
        reference: jeRef,
        currency_code: jeCurrency,
        exchange_rate: jeRate,
        auto_reverse_date: jeAutoReverseDate,
        lines: jeLines,
      }));
      onToast('success', 'Draft saved in this browser. It has not been submitted for approval.');
    } catch (error) {
      onToast('error', error instanceof Error ? `Unable to save draft: ${error.message}` : 'Unable to save the journal draft.');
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
      onToast('success', `Period closed to 3200 P&L Account (Net Income: ${fmtMoney(res.net_income)}).`);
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
  ];
  const importedBatchValid = importedJournals.length > 0 && importedJournals.every((journal) => journal.preview?.valid);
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
                <label className={labelCls}>Amount ($) *</label>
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
              { key: 'debit', label: 'Debits', align: 'right', render: (row) => fmtMoney(row.debit) },
              { key: 'credit', label: 'Credits', align: 'right', render: (row) => fmtMoney(row.credit) },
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
              { key: 'debit', label: 'Total Debit Impact', align: 'right', render: (row) => fmtMoney(row.debit) },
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
            {isAdmin && <span className="text-xs text-slate-500">Create / reopen periods in Institution Settings → Accounting Periods</span>}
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
        <form onSubmit={submitJournal} className="space-y-3">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#1E3552] dark:bg-[#0E1C2E]">
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              <div className="lg:col-span-3">
                <label className={labelCls}>Reference for this transaction</label>
                <input required value={jeRef} onChange={(event) => setJeRef(event.target.value)} className={`${inputCls} !py-2`} maxLength={80} />
              </div>
              <div className="lg:col-span-6">
                <label className={labelCls}>Narration / Description for this transaction</label>
                <input value={jeDesc} onChange={(event) => setJeDesc(event.target.value)} className={`${inputCls} !py-2`} placeholder="e.g. Month-end operating accruals" required />
              </div>
              <div className="lg:col-span-3">
                <label className="mb-1 flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <input type="checkbox" checked={Boolean(jeAutoReverseDate)} onChange={(event) => setJeAutoReverseDate(event.target.checked ? jeDate : '')} />
                  Auto-reverse on
                </label>
                <input type="date" min={jeDate} value={jeAutoReverseDate} onChange={(event) => setJeAutoReverseDate(event.target.value)} disabled={!jeAutoReverseDate} className={`${inputCls} !py-2 disabled:opacity-50`} />
              </div>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 text-xs dark:border-slate-800 sm:grid-cols-3">
              <div>
                <label className={labelCls}>Posting Date for this transaction</label>
                <input type="date" value={jeDate} onChange={(event) => setJeDate(event.target.value)} className={`${inputCls} !py-1.5`} required />
              </div>
              <div>
                <label className={labelCls}>Transaction Currency</label>
                <select value={jeCurrency} onChange={(event) => setJeCurrency(event.target.value)} className={`${inputCls} !py-1.5`} required>
                  {SUPPORTED_CURRENCIES.filter((currency) => currency.code !== baseCurrency).map((currency) => (
                    <option key={currency.code} value={currency.code}>{currency.code} — {currency.name}</option>
                  ))}
                  <option value={baseCurrency}>{baseCurrency} — Functional / reporting currency</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Exchange Rate ({baseCurrency} per 1 {jeCurrency || 'FCY'})</label>
                <select value={jeCurrency === baseCurrency ? '1' : jeRate} onChange={(event) => {
                  setJeRate(event.target.value);
                  const selectedRate = jeRateOptions.find((rate) => String(rate.rate) === event.target.value);
                  if (selectedRate) setJeRateStatus(`${selectedRate.source} stored rate · ${selectedRate.rate} ${baseCurrency} per 1 ${jeCurrency}`);
                }} className={`${inputCls} !py-1.5`} disabled={jeCurrency === baseCurrency} required>
                  {jeCurrency === baseCurrency ? (
                    <option value="1">1.000000 (functional currency)</option>
                  ) : (
                    <>
                      <option value="">Select stored RBZ rate</option>
                      {jeRateOptions.map((rate) => (
                        <option key={rate.id} value={String(rate.rate)}>
                          {Number(rate.rate).toLocaleString(undefined, { maximumFractionDigits: 8 })} · {rate.source}
                        </option>
                      ))}
                    </>
                  )}
                </select>
                {jeCurrency !== baseCurrency && <p className="mt-1 truncate text-[10px] text-slate-500">{jeRateStatus}</p>}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
              <span>{new Date(`${jeDate}T00:00:00`).toLocaleDateString('en-GB')}</span>
              <span>·</span>
              <span className={accountingPeriods.find((period) => period.start_date <= jeDate && period.end_date >= jeDate)?.status === 'Closed' ? 'font-semibold text-rose-600' : 'text-amber-700'}>
                {accountingPeriods.find((period) => period.start_date <= jeDate && period.end_date >= jeDate)?.status === 'Closed'
                  ? 'Period closed'
                  : accountingPeriods.find((period) => period.start_date <= jeDate && period.end_date >= jeDate)?.name || 'Period unconfigured'}
              </span>
              <span className="ml-auto">Reporting currency: {baseCurrency} · Rate is looked up for this transaction date</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setJeLines((current) => [...current, emptyJournalLine()])} className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#0E1C2E] dark:text-slate-200">
                <Plus className="h-3.5 w-3.5" /> Add Row
              </button>
              <button type="button" onClick={() => document.querySelector<HTMLElement>('[data-col="2"] input')?.focus()} className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#0E1C2E] dark:text-slate-200">
                Paste Excel / CSV
              </button>
              <label className="cursor-pointer rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#0E1C2E] dark:text-slate-200">
                <Upload className="mr-1 inline h-3.5 w-3.5" /> {importBusy ? 'Processing…' : 'Import CSV'}
                <input type="file" accept=".csv,text/csv" className="hidden" onChange={importJournalCsv} disabled={!canEdit || importBusy} />
              </label>
              <button type="button" onClick={downloadJournalTemplate} className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#0E1C2E] dark:text-slate-200">
                Download Template
              </button>
            </div>
            <span className="text-[10px] font-mono text-slate-400">Tab / Enter / Arrows · Ctrl+D Copy Down · Paste to GL Account</span>
          </div>

          <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200">
            Manual journals require independent approval. Control accounts are locked to automated posting groups. Each transaction uses the same reference and narration across its lines.
          </div>
          {importedJournals.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs dark:border-amber-900 dark:bg-amber-950/20">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <strong>{importedJournals.length} imported journal(s) ready for review</strong>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setImportedJournals([])} className="rounded px-2 py-1 text-slate-600 hover:bg-white/50">Clear</button>
                  {canEdit && <button type="button" onClick={submitImportedJournals} disabled={importBusy || !importedBatchValid} className="rounded bg-blue-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50">Submit batch for approval</button>}
                </div>
              </div>
              <div className="max-h-40 space-y-1 overflow-y-auto">
                {importedJournals.map((journal, index) => (
                  <div key={`${journal.entry_date}-${journal.reference}-${index}`} className="flex flex-wrap gap-x-3">
                    <span>{journal.entry_date}</span><span>{journal.reference || 'No reference'}</span><span>{journal.description}</span>
                    <span>{journal.lines.length} lines</span><span>{journal.currency_code} @ {journal.exchange_rate}</span>
                    <span className={journal.preview?.valid ? 'text-emerald-700' : 'text-rose-700'}>{journal.preview?.valid ? 'Pre-flight passed' : 'Pre-flight failed'}</span>
                    <span>Dr {fmtMoney(journal.preview?.debit_total || 0)} / Cr {fmtMoney(journal.preview?.credit_total || 0)}</span>
                    {journal.preview?.errors?.map((error: string, errorIndex: number) => <span key={errorIndex} className="basis-full text-rose-700">{error}</span>)}
                    {journal.preview?.warnings?.map((warning: string, warningIndex: number) => <span key={`warning-${warningIndex}`} className="basis-full text-amber-700">{warning}</span>)}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-[#1E3552]">
            <table className="min-w-[1700px] w-full text-[11px]" onPaste={handleJournalGridPaste} onKeyDown={handleJournalGridKeyDown}>
              <thead className="bg-slate-50 dark:bg-[#14263D] text-slate-600 dark:text-[#8DA6C4] text-xs uppercase">
                <tr>
                  <th className="w-8 px-2 py-1.5 text-right">#</th>
                  <th className="px-2 py-1.5 text-left">Posting Date</th>
                  <th className="px-2 py-1.5 text-left">Reference</th>
                  <th className="px-2 py-1.5 text-left">GL Account</th>
                  <th className="px-2 py-1.5 text-left">Description / Narration</th>
                  <th className="px-2 py-1.5 text-center">CCY</th>
                  <th className="px-2 py-1.5 text-right">FX Rate</th>
                  <th className="px-2 py-1.5 text-right">Dr ({jeCurrency})</th>
                  <th className="px-2 py-1.5 text-right">Cr ({jeCurrency})</th>
                  <th className="px-2 py-1.5 text-right">Dr ({baseCurrency})</th>
                  <th className="px-2 py-1.5 text-right">Cr ({baseCurrency})</th>
                  <th className="px-2 py-1.5 text-center">Tax</th>
                  <th className="px-2 py-1.5 text-left">Branch</th>
                  <th className="px-2 py-1.5 text-left">Cost Center</th>
                  {visibleDimensions.map((dimension) => <th key={dimension.code} className="px-2 py-1.5 text-left">{dimension.name}</th>)}
                  <th className="px-2 py-1.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#172C47]">
                {jeLines.map((line, i) => (
                  <tr key={i} data-row={i}>
                    <td className="px-2 py-1 text-right font-mono text-slate-400">{i + 1}</td>
                    <td className="px-2 py-1 whitespace-nowrap text-slate-600 dark:text-slate-300">{new Date(`${jeDate}T00:00:00`).toLocaleDateString('en-GB')}</td>
                    <td className="px-2 py-1 whitespace-nowrap font-mono text-slate-600 dark:text-slate-300">{jeRef || '—'}</td>
                    <td className="p-1" data-col="2">
                      <input
                        list={`gl-account-options-${i}`}
                        value={line.account}
                        onChange={(e) => setJeLines((current) => current.map((item, index) => index === i ? { ...item, account: e.target.value } : item))}
                        className={`${inputCls} min-w-40 !rounded-md !px-2 !py-1 text-xs`}
                        placeholder="Code or account"
                      />
                      <datalist id={`gl-account-options-${i}`}>
                        {accounts.filter((account) => !account.is_control).map((account) => (
                          <option key={account.id} value={account.code}>{account.name}</option>
                        ))}
                      </datalist>
                    </td>
                    <td className="px-2 py-1 text-slate-600 dark:text-slate-300">{jeDesc || '—'}</td>
                    <td className="px-2 py-1 text-center font-mono">{jeCurrency}</td>
                    <td className="px-2 py-1 text-right font-mono">{Number(jeRate) > 0 ? Number(jeRate).toLocaleString(undefined, { maximumFractionDigits: 6 }) : '—'}</td>
                    <td className="w-28 p-1" data-col="6">
                      <MoneyInput value={line.debit} onChange={(value) => setJeLines((current) => current.map((item, index) => index === i ? { ...item, debit: value } : item))} className="!rounded-md !px-2 !py-1 text-right text-xs" />
                    </td>
                    <td className="w-28 p-1" data-col="7">
                      <MoneyInput value={line.credit} onChange={(value) => setJeLines((current) => current.map((item, index) => index === i ? { ...item, credit: value } : item))} className="!rounded-md !px-2 !py-1 text-right text-xs" />
                    </td>
                    <td className="px-2 py-1 text-right font-mono text-slate-500">{line.debit && Number(jeRate) > 0 ? fmtMoney(Math.round(Number(line.debit) * 100 * Number(jeRate)), '') : '—'}</td>
                    <td className="px-2 py-1 text-right font-mono text-slate-500">{line.credit && Number(jeRate) > 0 ? fmtMoney(Math.round(Number(line.credit) * 100 * Number(jeRate)), '') : '—'}</td>
                    <td className="p-1">
                      <select
                        value={line.tax_code_id || ''}
                        onChange={(event) => setJeLines((current) => current.map((item, index) => index === i ? { ...item, tax_code_id: event.target.value } : item))}
                        className={`${inputCls} min-w-28 !rounded-md !px-2 !py-1 text-xs`}
                        aria-label={`Tax code for line ${i + 1}`}
                      >
                        <option value="">No tax</option>
                        {taxCodes.map((taxCode) => (
                          <option key={taxCode.id} value={taxCode.id}>{taxCode.code} · {taxCode.rate_percent}%</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-1" data-col="11">
                      <select
                        value={line.location}
                        onChange={(e) => setJeLines((current) => current.map((item, index) => index === i ? { ...item, location: e.target.value } : item))}
                        className={`${inputCls} min-w-32 !rounded-md !px-2 !py-1 text-xs`}
                      >
                        <option value="">Unallocated</option>
                        {locations.map((location) => <option key={location} value={location}>{location}</option>)}
                      </select>
                    </td>
                    <td className="p-1" data-col="12">
                      <select
                        value={line.cost_center_id}
                        onChange={(e) => setJeLines((current) => current.map((item, index) => index === i ? { ...item, cost_center_id: e.target.value } : item))}
                        className={`${inputCls} min-w-32 !rounded-md !px-2 !py-1 text-xs`}
                      >
                        <option value="">Unallocated</option>
                        {costCenters.map((center) => <option key={center.id} value={center.id}>{center.name}</option>)}
                      </select>
                    </td>
                    {visibleDimensions.map((dimension, dimensionIndex) => (
                      <td className="p-1" data-col={dimensionIndex + 13} key={dimension.code}>
                        <input
                          value={line.dimensions[dimension.code] || ''}
                          onChange={(event) => setJeLines((current) => current.map((item, index) => index === i ? {
                            ...item,
                            dimensions: { ...item.dimensions, [dimension.code]: event.target.value },
                          } : item))}
                          className={`${inputCls} min-w-28 !rounded-md !px-2 !py-1 text-xs`}
                          maxLength={100}
                          aria-label={`${dimension.name} for line ${i + 1}`}
                        />
                      </td>
                    ))}
                    <td className="p-1 text-center" data-col={13 + visibleDimensions.length}>
                      {jeLines.length > 2 && (
                        <button
                          type="button"
                          onClick={() => setJeLines((current) => current.filter((_, index) => index !== i))}
                          className="p-1.5 rounded bg-rose-50 dark:bg-[#3E181E] text-rose-600 dark:text-[#F87171]"
                          aria-label={`Remove journal line ${i + 1}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(300px,0.8fr)_minmax(420px,1.6fr)]">
            <div
              onDragOver={(event) => event.preventDefault()}
              onDrop={handleEvidenceDrop}
              className="rounded-lg border border-dashed border-slate-300 bg-white p-3 dark:border-slate-600 dark:bg-[#0E1C2E]"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Supporting Evidence</span>
                <label className="cursor-pointer rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold dark:border-slate-600">
                  Browse files
                  <input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.txt,.csv" onChange={handleEvidenceFiles} disabled={journalBusy} className="hidden" />
                </label>
              </div>
              <p className="text-[11px] text-slate-500">Drag and drop invoices or schedules here · PDF, PNG, JPEG, CSV, TXT · 5 MB max</p>
              {journalEvidence.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {journalEvidence.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate">{item.filename} ({(item.size_bytes / 1024).toFixed(0)} KB)</span>
                      <button type="button" onClick={() => removeJournalEvidence(item.id)} disabled={journalBusy} className="text-rose-600 hover:underline">Remove</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className={`rounded-lg border p-3 ${journalPreview?.valid ? 'border-emerald-200 bg-white dark:border-emerald-900 dark:bg-[#0E1C2E]' : 'border-slate-200 bg-white dark:border-[#1E3552] dark:bg-[#0E1C2E]'}`}>
              <div className="flex items-center justify-between gap-2">
                <strong className="text-xs uppercase tracking-wide text-slate-500">Transaction Balance &amp; Pre-Flight Checks</strong>
                <span className={`text-xs font-semibold ${journalPreview?.errors?.length ? 'text-rose-600' : 'text-emerald-600'}`}>
                  {journalPreviewLoading ? 'Checking…' : `${journalPreview?.errors?.length || 0} issue(s) blocking close`}
                </span>
              </div>
              {journalPreview?.errors?.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-rose-700">{journalPreview.errors.map((error: string, index: number) => <li key={index}>{error}</li>)}</ul>}
              {journalPreview?.warnings?.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-amber-700">{journalPreview.warnings.map((warning: string, index: number) => <li key={index}>{warning}</li>)}</ul>}
              <p className="mt-2 text-[11px] text-slate-500">Closed-period, control-account, duplicate-reference and balancing checks run before submission.</p>
            </div>
          </div>

          <p className="text-[10px] text-slate-500">Tab moves between cells · Enter / arrow keys navigate rows · Ctrl+D copies the selected line down · paste at GL Account</p>
          <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur dark:border-[#1E3552] dark:bg-[#0E1C2E]/95">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
              <span>Total Debits <strong className="font-mono text-slate-900 dark:text-white">{jeCurrency} {jeDr.toFixed(2)}</strong></span>
              <span>Total Credits <strong className="font-mono text-slate-900 dark:text-white">{jeCurrency} {jeCr.toFixed(2)}</strong></span>
              <span>Tax included <strong className="font-mono text-slate-900 dark:text-white">{jeCurrency} {(jeTaxTotal / 100).toFixed(2)}</strong></span>
              <strong className={`rounded px-2 py-1 font-mono ${jeBalanced ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'}`}>
                Out of Balance: {jeCurrency} {Math.abs(jeDr - jeCr).toFixed(2)}
              </strong>
              <span>Base out of balance: {baseCurrency} {fmtMoney(Math.abs(jeBaseDr - jeBaseCr), '')}</span>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={saveJournalDraftLocally} className="rounded border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 dark:border-slate-600 dark:text-slate-200">Save Draft</button>
              <button type="button" onClick={() => previewJournal(true)} disabled={journalBusy} className="rounded border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 dark:border-slate-600 dark:text-slate-200 disabled:opacity-50">Preview Posting</button>
              {canEdit && <button type="submit" disabled={!jeBalanced || !journalPreview?.valid || journalPreviewLoading || journalBusy} className="rounded bg-blue-600 px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">{journalBusy ? 'Working…' : 'Post Journal'}</button>}
            </div>
          </div>
        </form>
      )}

      <Modal open={previewModalOpen} title="Preview Posting" onClose={() => setPreviewModalOpen(false)} widthClass="max-w-6xl">
        {journalPreview && (
          <div className="space-y-4">
            <div className={`rounded-lg border p-3 text-xs ${journalPreview.valid ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200' : 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200'}`}>
              <strong>{journalPreview.valid ? 'Ready for approval' : 'Posting blocked by pre-flight checks'}</strong>
              <span className="ml-3">Date {jeDate} · {jeRef || 'No reference'} · {jeDesc}</span>
              {journalPreview.errors?.length > 0 && <ul className="mt-2 list-disc pl-5">{journalPreview.errors.map((error: string, index: number) => <li key={index}>{error}</li>)}</ul>}
              {journalPreview.warnings?.length > 0 && <ul className="mt-2 list-disc pl-5">{journalPreview.warnings.map((warning: string, index: number) => <li key={index}>{warning}</li>)}</ul>}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="rounded border border-slate-200 p-3 text-xs dark:border-slate-700">
                <strong>Totals ({jeCurrency})</strong><p className="mt-1">Dr {fmtMoney(journalPreview.debit_total, '')} · Cr {fmtMoney(journalPreview.credit_total, '')}</p>
              </div>
              <div className="rounded border border-slate-200 p-3 text-xs dark:border-slate-700">
                <strong>Functional / reporting currency ({baseCurrency})</strong><p className="mt-1">Rate {jeRate || 'unavailable'} · Dr {fmtMoney(journalPreview.base_debit_total, '')} · Cr {fmtMoney(journalPreview.base_credit_total, '')}</p>
              </div>
              <div className="rounded border border-slate-200 p-3 text-xs dark:border-slate-700">
                <strong>Tax / subledger impact</strong>
                <p className="mt-1">Tax-inclusive gross amounts are split using selected tax codes. Direct subledger control-account postings are blocked.</p>
                <p className="mt-1">Tax included: {jeCurrency} {fmtMoney(journalPreview.tax_total || 0, '')}</p>
                {journalPreview.tax_breakdown?.map((tax: any) => (
                  <p key={tax.tax_code_id}>{tax.code}: {jeCurrency} {fmtMoney(tax.amount, '')}</p>
                ))}
              </div>
            </div>
            <div className="max-h-[55vh] overflow-auto rounded-lg border border-slate-200 dark:border-[#1E3552]">
              <table className="w-full min-w-[760px] text-xs">
                <thead className="sticky top-0 bg-slate-50 text-slate-600 dark:bg-[#14263D] dark:text-[#8DA6C4]">
                  <tr><th className="px-3 py-2 text-left">Account / Description</th><th className="px-3 py-2 text-left">Dimensions</th><th className="px-3 py-2 text-right">Txn Dr</th><th className="px-3 py-2 text-right">Txn Cr</th><th className="px-3 py-2 text-right">Base Dr</th><th className="px-3 py-2 text-right">Base Cr</th></tr>
                </thead>
                <tbody>
                  {(journalPreview.lines || []).map((line: any, index: number) => (
                    <tr key={`${line.account}-${index}`} className="border-t border-slate-100 dark:border-[#172C47]">
                      <td className="px-3 py-2">{line.account} - {line.account_name}{line.memo ? <span className="block text-slate-500">{line.memo}</span> : null}</td>
                      <td className="px-3 py-2 text-slate-500">
                        {[line.location, line.cost_center_id ? costCenters.find((center) => center.id === line.cost_center_id)?.name : '', ...Object.entries(line.dimensions || {}).map(([key, value]) => `${dimensions.find((dimension) => dimension.code === key)?.name || key}: ${value}`)].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{fmtMoney(line.debit, '')}</td>
                      <td className="px-3 py-2 text-right font-mono">{fmtMoney(line.credit, '')}</td>
                      <td className="px-3 py-2 text-right font-mono">{fmtMoney(line.base_debit, '')}</td>
                      <td className="px-3 py-2 text-right font-mono">{fmtMoney(line.base_credit, '')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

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
                    <span>Dr {fmtMoney(entry.debit_total)} · Cr {fmtMoney(entry.credit_total)}</span>
                  </div>
                  <table className="w-full text-xs">
                    <thead><tr className="text-left text-slate-500"><th className="px-3 py-1">Account</th><th className="px-3 py-1 text-right">Debit</th><th className="px-3 py-1 text-right">Credit</th></tr></thead>
                    <tbody>
                      {entry.lines.map((line: any, index: number) => {
                        const account = accounts.find((item) => item.code === line.account);
                        return <tr key={`${line.account}-${index}`} className="border-t border-slate-100 dark:border-[#172C47]">
                          <td className="px-3 py-1">{line.account} - {account?.name || 'Unknown account'}</td>
                          <td className="px-3 py-1 text-right font-mono">{line.debit ? fmtMoney(line.debit) : '—'}</td>
                          <td className="px-3 py-1 text-right font-mono">{line.credit ? fmtMoney(line.credit) : '—'}</td>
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
                      <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtMoney(a.debit - a.credit)}</span>
                    </button>
                  ))}
                  <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2">
                    <span>Total Assets</span>
                    <span className="font-mono tabular-nums">{fmtMoney(finData.total_assets)}</span>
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
                      <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtMoney(a.credit - a.debit)}</span>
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
                      <span className="font-mono tabular-nums text-slate-900 dark:text-white">{fmtMoney(a.credit - a.debit)}</span>
                    </button>
                  ))}
                  <div className="flex justify-between text-sm py-1.5 border-b border-slate-100 dark:border-[#172C47] text-emerald-600 dark:text-[#4ADE80]">
                    <span>Current Unclosed Net Income</span>
                    <span className="font-mono tabular-nums">{fmtMoney(finData.profit_loss_current)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2">
                    <span>Total Liabilities &amp; Equity</span>
                    <span className="font-mono tabular-nums">{fmtMoney(finData.total_liabilities_and_equity)}</span>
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
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Opening Cash</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">{fmtMoney(finData.opening_cash)}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Net Change in Cash</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-blue-600 dark:text-[#60A5FA]">{fmtMoney(finData.net_change_in_cash)}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Closing Cash</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-[#4ADE80]">{fmtMoney(finData.closing_cash)}</div>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4">
                <div>
                  <h4 className="text-sm font-bold text-emerald-600 dark:text-[#4ADE80] mb-2">Cash Inflows</h4>
                  {(finData.inflows || []).map((l: any) => (
                    <div key={l.description} className="flex justify-between text-sm py-1.5 border-b border-slate-100 dark:border-[#172C47]">
                      <span>{l.description}</span>
                      <span className="font-mono tabular-nums">{fmtMoney(l.amount)}</span>
                    </div>
                  ))}
                </div>
                <div>
                  <h4 className="text-sm font-bold text-rose-600 dark:text-[#F87171] mb-2">Cash Outflows</h4>
                  {(finData.outflows || []).map((l: any) => (
                    <div key={l.description} className="flex justify-between text-sm py-1.5 border-b border-slate-100 dark:border-[#172C47]">
                      <span>{l.description}</span>
                      <span className="font-mono tabular-nums">{fmtMoney(l.amount)}</span>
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
              { key: 'debit_total', label: 'Total', align: 'right', render: (entry) => fmtMoney((entry.lines || []).reduce((sum: number, line: any) => sum + line.debit, 0)) },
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
              { key: 'reference', label: 'Reference', render: (r) => <span className="font-mono text-xs">{r.reference || `JE-${r.journal_id}`}</span> },
              { key: 'source_type', label: 'Source', render: (r) => <span className="capitalize">{(r.source_type || 'manual').replace(/_/g, ' ')}</span> },
              { key: 'description', label: 'Description', render: (r) => r.memo ? `${r.description} (${r.memo})` : r.description },
              { key: 'location', label: 'Location' },
              { key: 'cost_center', label: 'Cost Center' },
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
