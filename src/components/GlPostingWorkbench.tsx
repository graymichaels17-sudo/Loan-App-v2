import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Calendar,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Layers,
  Plus,
  RefreshCw,
  Scale,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch, fmtMoney, parseCsvText, todayStr } from '../lib/api';
import { SUPPORTED_CURRENCIES } from '../lib/currencies';
import { inputCls, labelCls, Modal, MoneyInput } from './ui/Common';

export const RBZ_PORTAL_URL = 'https://www.rbz.co.zw/index.php/research/markets/exchange-rates';

export interface StoredExchangeRate {
  id: number;
  rate_date: string;
  base_currency: string;
  transaction_currency: string;
  rate: number;
  source: string;
  source_url?: string;
  recorded_at?: string;
}

export interface GlWorkbenchLine {
  id: string;
  entry_date: string;
  reference: string;
  account: string;
  memo: string;
  currency_code: string;
  exchange_rate: string;
  debit: string;
  credit: string;
  location: string;
  cost_center_id: string;
  tax_code_id: string;
  auto_reverse_date: string;
  dimensions: Record<string, string>;
}

interface TransactionGroup {
  key: string;
  entry_date: string;
  reference: string;
  currency_code: string;
  exchange_rate: string;
  rate_num: number;
  rate_source: 'base' | 'treasury' | 'missing';
  stored_rate?: StoredExchangeRate;
  description: string;
  auto_reverse_date: string;
  lineIndices: number[];
  txn_debit_cents: number;
  txn_credit_cents: number;
  base_debit_cents: number;
  base_credit_cents: number;
  tax_cents: number;
  balanced: boolean;
  period_status: 'Open' | 'Closed' | 'Unconfigured';
  period_name: string;
}

interface GroupPreviewResult {
  key: string;
  valid: boolean;
  errors: string[];
  warnings: string[];
  debit_total: number;
  credit_total: number;
  base_debit_total: number;
  base_credit_total: number;
  tax_total: number;
  tax_breakdown?: Array<{ tax_code_id: number; code: string; amount: number }>;
  lines: any[];
}

interface GlPostingWorkbenchProps {
  userId: number;
  canEdit: boolean;
  baseCurrency: string;
  currencySymbol: string;
  fxDisplayMode: 'direct' | 'inverse';
  requireTreasuryRate: boolean;
  accounts: any[];
  locations: string[];
  costCenters: Array<{ id: number; name: string; active: number }>;
  dimensions: Array<{ code: string; name: string; active: number }>;
  taxCodes: Array<{ id: number; code: string; name: string; rate_percent: number; direction: 'input' | 'output'; tax_account_code: string; active: number }>;
  accountingPeriods: any[];
  exchangeRates: StoredExchangeRate[];
  onExchangeRatesChange: React.Dispatch<React.SetStateAction<StoredExchangeRate[]>>;
  onOpenSettings: () => void;
  onToast: (t: 'success' | 'error' | 'info', m: string) => void;
  onSubmitted: () => void;
}

const makeLineId = () => `ln_${Math.random().toString(36).slice(2, 9)}`;
const makeDocRef = (seq = 1) => {
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `GJ-${stamp}-${String(seq).padStart(2, '0')}`;
};

const GROUP_COLORS = [
  'border-l-blue-500',
  'border-l-emerald-500',
  'border-l-amber-500',
  'border-l-violet-500',
  'border-l-cyan-500',
  'border-l-rose-500',
];

function createEmptyLine(defaults: {
  entry_date: string;
  reference: string;
  currency_code: string;
  exchange_rate: string;
  memo?: string;
  auto_reverse_date?: string;
}): GlWorkbenchLine {
  return {
    id: makeLineId(),
    entry_date: defaults.entry_date,
    reference: defaults.reference,
    account: '',
    memo: defaults.memo || '',
    currency_code: defaults.currency_code,
    exchange_rate: defaults.exchange_rate,
    debit: '',
    credit: '',
    location: '',
    cost_center_id: '',
    tax_code_id: '',
    auto_reverse_date: defaults.auto_reverse_date || '',
    dimensions: {},
  };
}

function toCentsSafe(raw: string): number {
  const num = Number(String(raw || '').replace(/,/g, ''));
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) : 0;
}

function findStoredRate(
  rates: StoredExchangeRate[],
  rateDate: string,
  baseCurrency: string,
  txnCurrency: string
): StoredExchangeRate | undefined {
  return rates
    .filter(
      (r) =>
        r.rate_date === rateDate &&
        r.base_currency === baseCurrency &&
        r.transaction_currency === txnCurrency
    )
    .sort((a, b) => b.id - a.id)[0];
}

function findNearestRate(
  rates: StoredExchangeRate[],
  rateDate: string,
  baseCurrency: string,
  txnCurrency: string
): StoredExchangeRate | undefined {
  const matching = rates.filter(
    (r) => r.base_currency === baseCurrency && r.transaction_currency === txnCurrency
  );
  if (matching.length === 0) return undefined;
  const prior = matching
    .filter((r) => r.rate_date <= rateDate)
    .sort((a, b) => b.rate_date.localeCompare(a.rate_date) || b.id - a.id);
  return prior[0] || matching.sort((a, b) => a.rate_date.localeCompare(b.rate_date) || b.id - a.id)[0];
}

function formatRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return '—';
  return rate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}

export function GlPostingWorkbench({
  userId,
  canEdit,
  baseCurrency,
  currencySymbol,
  fxDisplayMode,
  requireTreasuryRate,
  accounts,
  locations,
  costCenters,
  dimensions,
  taxCodes,
  accountingPeriods,
  exchangeRates,
  onExchangeRatesChange,
  onOpenSettings,
  onToast,
  onSubmitted,
}: GlPostingWorkbenchProps) {
  const today = todayStr();
  const initialRef = useRef(makeDocRef(1));
  const [entryMode, setEntryMode] = useState<'batch' | 'single'>('batch');
  const [headerDate, setHeaderDate] = useState(today);
  const [headerRef, setHeaderRef] = useState(initialRef.current);
  const [headerDesc, setHeaderDesc] = useState('');
  const [headerCurrency, setHeaderCurrency] = useState(baseCurrency);
  const [headerAutoReverse, setHeaderAutoReverse] = useState('');
  const [showDimensions, setShowDimensions] = useState(false);

  const [lines, setLines] = useState<GlWorkbenchLine[]>(() => [
    createEmptyLine({ entry_date: today, reference: initialRef.current, currency_code: baseCurrency, exchange_rate: '1' }),
    createEmptyLine({ entry_date: today, reference: initialRef.current, currency_code: baseCurrency, exchange_rate: '1' }),
  ]);

  const [groupPreviews, setGroupPreviews] = useState<Record<string, GroupPreviewResult>>({});
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [journalEvidence, setJournalEvidence] = useState<Array<{ id: number; filename: string; size_bytes: number }>>([]);
  const [fetchingPairKeys, setFetchingPairKeys] = useState<Record<string, boolean>>({});
  const [draftRestored, setDraftRestored] = useState(false);

  // Inline Record Daily RBZ Rate modal state
  const [rateModal, setRateModal] = useState<{
    open: boolean;
    rateDate: string;
    currency: string;
    direction: 'direct' | 'inverse';
    rawInput: string;
    status: string;
    blocked: boolean;
    nearestRate: StoredExchangeRate | null;
    busy: boolean;
  }>({
    open: false,
    rateDate: today,
    currency: baseCurrency === 'USD' ? 'ZWG' : 'USD',
    direction: fxDisplayMode,
    rawInput: '',
    status: '',
    blocked: false,
    nearestRate: null,
    busy: false,
  });

  const nonControlAccounts = useMemo(() => accounts.filter((a) => !a.is_control), [accounts]);

  // Keep headerCurrency aligned if reporting currency changes on empty grid
  useEffect(() => {
    if (!draftRestored && lines.every((l) => !l.account && !l.debit && !l.credit)) {
      setHeaderCurrency(baseCurrency);
      setLines((cur) =>
        cur.map((l) => ({
          ...l,
          currency_code: baseCurrency,
          exchange_rate: '1',
        }))
      );
    }
  }, [baseCurrency]);

  // Restore saved browser draft once
  useEffect(() => {
    try {
      const saved = localStorage.getItem(`mf_gl_workbench_draft_${userId}`);
      if (saved) {
        const draft = JSON.parse(saved);
        if (Array.isArray(draft?.lines) && draft.lines.length >= 2) {
          setEntryMode(draft.entryMode === 'single' ? 'single' : 'batch');
          setHeaderDate(draft.headerDate || today);
          setHeaderRef(draft.headerRef || initialRef.current);
          setHeaderDesc(draft.headerDesc || '');
          setHeaderCurrency(draft.headerCurrency || baseCurrency);
          setHeaderAutoReverse(draft.headerAutoReverse || '');
          setLines(
            draft.lines.map((l: any) => ({
              id: typeof l.id === 'string' ? l.id : makeLineId(),
              entry_date: String(l.entry_date || draft.headerDate || today),
              reference: String(l.reference || draft.headerRef || initialRef.current),
              account: String(l.account || ''),
              memo: String(l.memo || ''),
              currency_code: String(l.currency_code || baseCurrency).toUpperCase(),
              exchange_rate: String(l.exchange_rate || (l.currency_code === baseCurrency ? '1' : '')),
              debit: String(l.debit || ''),
              credit: String(l.credit || ''),
              location: String(l.location || ''),
              cost_center_id: String(l.cost_center_id || ''),
              tax_code_id: String(l.tax_code_id || ''),
              auto_reverse_date: String(l.auto_reverse_date || ''),
              dimensions: l.dimensions && typeof l.dimensions === 'object' ? l.dimensions : {},
            }))
          );
          setDraftRestored(true);
        }
      }
    } catch {
      // ignore corrupted draft
    }
  }, [userId]);

  // Whenever Treasury exchangeRates change, auto-hydrate missing rates on matching lines
  useEffect(() => {
    setLines((current) => {
      let changed = false;
      const next = current.map((line) => {
        if (line.currency_code === baseCurrency) {
          if (line.exchange_rate !== '1') {
            changed = true;
            return { ...line, exchange_rate: '1' };
          }
          return line;
        }
        const stored = findStoredRate(exchangeRates, line.entry_date, baseCurrency, line.currency_code);
        if (stored && line.exchange_rate !== String(stored.rate)) {
          changed = true;
          return { ...line, exchange_rate: String(stored.rate) };
        }
        return line;
      });
      return changed ? next : current;
    });
  }, [exchangeRates, baseCurrency]);

  // Compute transaction groups from active lines
  const activeLineEntries = useMemo(
    () =>
      lines
        .map((line, index) => ({ line, index }))
        .filter(({ line }) =>
          Boolean(
            line.account.trim() ||
              toCentsSafe(line.debit) > 0 ||
              toCentsSafe(line.credit) > 0 ||
              line.memo.trim()
          )
        ),
    [lines]
  );

  const groups: TransactionGroup[] = useMemo(() => {
    const map = new Map<string, TransactionGroup>();
    const entries = activeLineEntries.length > 0 ? activeLineEntries : lines.map((line, index) => ({ line, index }));
    for (const { line, index } of entries) {
      const dt = entryMode === 'single' ? headerDate : line.entry_date || headerDate;
      const ref = entryMode === 'single' ? headerRef : line.reference || headerRef;
      const ccy = (entryMode === 'single' ? headerCurrency : line.currency_code || baseCurrency).toUpperCase();
      const key = `${dt}|${ref.trim()}|${ccy}`;
      let group = map.get(key);
      if (!group) {
        const stored = ccy === baseCurrency ? undefined : findStoredRate(exchangeRates, dt, baseCurrency, ccy);
        const rateStr = ccy === baseCurrency ? '1' : stored ? String(stored.rate) : line.exchange_rate;
        const rateNum = ccy === baseCurrency ? 1 : Number(rateStr) || 0;
        const period = accountingPeriods.find((p) => p.start_date <= dt && p.end_date >= dt);
        group = {
          key,
          entry_date: dt,
          reference: ref.trim(),
          currency_code: ccy,
          exchange_rate: rateStr,
          rate_num: rateNum,
          rate_source: ccy === baseCurrency ? 'base' : stored ? 'treasury' : 'missing',
          stored_rate: stored,
          description: line.memo.trim() || headerDesc.trim(),
          auto_reverse_date: line.auto_reverse_date || headerAutoReverse || '',
          lineIndices: [],
          txn_debit_cents: 0,
          txn_credit_cents: 0,
          base_debit_cents: 0,
          base_credit_cents: 0,
          tax_cents: 0,
          balanced: false,
          period_status: period ? (period.status === 'Closed' ? 'Closed' : 'Open') : 'Unconfigured',
          period_name: period?.name || 'Unconfigured',
        };
        map.set(key, group);
      }
      group.lineIndices.push(index);
      if (!group.description && line.memo.trim()) group.description = line.memo.trim();
      const dr = toCentsSafe(line.debit);
      const cr = toCentsSafe(line.credit);
      const effRate = group.rate_num > 0 ? group.rate_num : 0;
      group.txn_debit_cents += dr;
      group.txn_credit_cents += cr;
      group.base_debit_cents += Math.round(dr * effRate);
      group.base_credit_cents += Math.round(cr * effRate);
      const taxCode = taxCodes.find((t) => t.id === Number(line.tax_code_id));
      if (taxCode) {
        const gross = Math.max(dr, cr);
        group.tax_cents += Math.round((gross * taxCode.rate_percent) / (100 + taxCode.rate_percent));
      }
    }
    for (const group of map.values()) {
      group.balanced =
        group.txn_debit_cents > 0 &&
        group.txn_debit_cents === group.txn_credit_cents &&
        group.base_debit_cents === group.base_credit_cents &&
        group.rate_num > 0;
    }
    return [...map.values()];
  }, [activeLineEntries, lines, entryMode, headerDate, headerRef, headerDesc, headerCurrency, headerAutoReverse, baseCurrency, exchangeRates, accountingPeriods, taxCodes]);

  const groupIndexByLine = useMemo(() => {
    const out = new Map<number, number>();
    groups.forEach((g, gi) => {
      g.lineIndices.forEach((li) => out.set(li, gi));
    });
    return out;
  }, [groups]);

  // Debounced server-side preflight for every transaction group
  useEffect(() => {
    if (activeLineEntries.length === 0) {
      setGroupPreviews({});
      setPreviewLoading(false);
      return;
    }
    let alive = true;
    setPreviewLoading(true);
    const timer = window.setTimeout(async () => {
      const next: Record<string, GroupPreviewResult> = {};
      await Promise.all(
        groups.map(async (group) => {
          const payloadLines = group.lineIndices
            .map((idx) => lines[idx])
            .filter((l) => l && (l.account.trim() || toCentsSafe(l.debit) > 0 || toCentsSafe(l.credit) > 0 || l.memo.trim()));
          if (payloadLines.length === 0) return;
          try {
            const res = await apiFetch<any>('/api/accounting/journal-entry/preview', {
              method: 'POST',
              json: {
                entry_date: group.entry_date,
                description: group.description || headerDesc.trim(),
                reference: group.reference,
                currency_code: group.currency_code,
                exchange_rate: group.currency_code === baseCurrency ? 1 : Number(group.exchange_rate || 0),
                auto_reverse_date: group.auto_reverse_date || null,
                lines: payloadLines.map((l) => ({
                  account: l.account,
                  debit: l.debit || 0,
                  credit: l.credit || 0,
                  memo: l.memo || null,
                  location: l.location || null,
                  cost_center_id: l.cost_center_id ? Number(l.cost_center_id) : null,
                  tax_code_id: l.tax_code_id ? Number(l.tax_code_id) : null,
                  dimensions: l.dimensions,
                })),
              },
            });
            next[group.key] = { key: group.key, ...res };
          } catch (err) {
            next[group.key] = {
              key: group.key,
              valid: false,
              errors: [err instanceof Error ? err.message : 'Validation failed.'],
              warnings: [],
              debit_total: 0,
              credit_total: 0,
              base_debit_total: 0,
              base_credit_total: 0,
              tax_total: 0,
              lines: [],
            };
          }
        })
      );
      if (alive) {
        setGroupPreviews(next);
        setPreviewLoading(false);
      }
    }, 320);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [groups, lines, activeLineEntries.length, headerDesc, baseCurrency]);

  const totalBaseDebit = groups.reduce((s, g) => s + g.base_debit_cents, 0);
  const totalBaseCredit = groups.reduce((s, g) => s + g.base_credit_cents, 0);
  const totalBaseDiff = Math.abs(totalBaseDebit - totalBaseCredit);
  const missingRateGroups = groups.filter((g) => g.currency_code !== baseCurrency && g.rate_source === 'missing');
  const populatedGroups = groups.filter((g) =>
    g.lineIndices.some((idx) => {
      const l = lines[idx];
      return l && (l.account.trim() || toCentsSafe(l.debit) > 0 || toCentsSafe(l.credit) > 0);
    })
  );
  const allGroupsValid =
    populatedGroups.length > 0 &&
    populatedGroups.every((g) => {
      const p = groupPreviews[g.key];
      const rateOk = g.currency_code === baseCurrency || !requireTreasuryRate || g.rate_source === 'treasury';
      return g.balanced && p?.valid && rateOk;
    });

  const openRateModalFor = (rateDate: string, currency: string, opts?: { blocked?: boolean; status?: string; nearestRate?: StoredExchangeRate | null }) => {
    const safeCcy = currency === baseCurrency
      ? SUPPORTED_CURRENCIES.find((c) => c.code !== baseCurrency)?.code || 'USD'
      : currency;
    const stored = findStoredRate(exchangeRates, rateDate, baseCurrency, safeCcy);
    const nearest = opts?.nearestRate ?? findNearestRate(exchangeRates, rateDate, baseCurrency, safeCcy) ?? null;
    const defaultVal = stored
      ? fxDisplayMode === 'direct'
        ? String(stored.rate)
        : String(Number((1 / stored.rate).toFixed(6)))
      : '';
    setRateModal({
      open: true,
      rateDate,
      currency: safeCcy,
      direction: fxDisplayMode,
      rawInput: defaultVal,
      status: opts?.status || (stored ? `Currently stored in Treasury: 1 ${safeCcy} = ${formatRate(stored.rate)} ${baseCurrency} (${stored.source})` : ''),
      blocked: Boolean(opts?.blocked),
      nearestRate: nearest,
      busy: false,
    });
  };

  const fetchRbzForDateCurrency = async (rateDate: string, currency: string, openModalOnFail = true) => {
    if (!rateDate || !currency || currency === baseCurrency) return null;
    const pairKey = `${rateDate}|${currency}`;
    setFetchingPairKeys((cur) => ({ ...cur, [pairKey]: true }));
    try {
      const res = await fetch('/api/accounting/exchange-rates/lookup', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ rate_date: rateDate, transaction_currency: currency }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (openModalOnFail) {
          openRateModalFor(rateDate, currency, {
            blocked: Boolean(data?.blocked),
            status: data?.error || 'Could not retrieve rate from RBZ portal.',
            nearestRate: data?.nearest_rate || null,
          });
        } else {
          onToast('info', `${currency} on ${rateDate}: ${data?.error || 'Rate not available — record manually.'}`);
        }
        return null;
      }
      if (data?.id) {
        onExchangeRatesChange((cur) => (cur.some((r) => r.id === data.id) ? cur : [data, ...cur]));
      }
      setLines((cur) =>
        cur.map((line) =>
          line.entry_date === rateDate && line.currency_code === currency
            ? { ...line, exchange_rate: String(data.rate) }
            : line
        )
      );
      onToast('success', `${data.cached ? 'Loaded from Treasury' : 'Fetched from RBZ & stored in Treasury'}: 1 ${currency} = ${formatRate(Number(data.rate))} ${baseCurrency} (${rateDate})`);
      return data;
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'RBZ lookup failed.');
      return null;
    } finally {
      setFetchingPairKeys((cur) => {
        const copy = { ...cur };
        delete copy[pairKey];
        return copy;
      });
    }
  };

  const fetchAllMissingRbzRates = async () => {
    const pairs = [...new Set(missingRateGroups.map((g) => `${g.entry_date}|${g.currency_code}`))];
    if (pairs.length === 0) {
      onToast('info', 'All foreign-currency rows already have a daily rate stored in Treasury.');
      return;
    }
    for (const pair of pairs) {
      const [dt, ccy] = pair.split('|');
      await fetchRbzForDateCurrency(dt, ccy, pairs.length === 1);
    }
  };

  const saveRateFromModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const entered = Number(rateModal.rawInput);
    if (!Number.isFinite(entered) || entered <= 0) {
      setRateModal((m) => ({ ...m, status: 'Enter a valid positive exchange rate.' }));
      return;
    }
    const directRate = rateModal.direction === 'direct' ? entered : Number((1 / entered).toFixed(8));
    setRateModal((m) => ({ ...m, busy: true }));
    try {
      const saved = await apiFetch<StoredExchangeRate>('/api/accounting/exchange-rates', {
        method: 'POST',
        json: {
          rate_date: rateModal.rateDate,
          transaction_currency: rateModal.currency,
          rate: directRate,
          source: 'RBZ manual',
        },
      });
      onExchangeRatesChange((cur) => [saved, ...cur.filter((r) => r.id !== saved.id)]);
      setLines((cur) =>
        cur.map((l) =>
          l.entry_date === saved.rate_date && l.currency_code === saved.transaction_currency
            ? { ...l, exchange_rate: String(saved.rate) }
            : l
        )
      );
      onToast('success', `Saved daily RBZ rate to Treasury & applied to ${saved.rate_date} (${saved.transaction_currency}).`);
      setRateModal((m) => ({ ...m, open: false, busy: false }));
    } catch (err) {
      setRateModal((m) => ({
        ...m,
        busy: false,
        status: err instanceof Error ? err.message : 'Failed to save rate to Treasury.',
      }));
    }
  };

  const updateLine = (index: number, patch: Partial<GlWorkbenchLine>) => {
    setLines((cur) =>
      cur.map((item, idx) => {
        if (idx !== index) return item;
        const next = { ...item, ...patch };
        if (patch.entry_date !== undefined || patch.currency_code !== undefined) {
          if (next.currency_code === baseCurrency) {
            next.exchange_rate = '1';
          } else {
            const stored = findStoredRate(exchangeRates, next.entry_date, baseCurrency, next.currency_code);
            next.exchange_rate = stored ? String(stored.rate) : '';
          }
        }
        return next;
      })
    );
  };

  const addTransactionPair = () => {
    const nextRef = makeDocRef(groups.length + 1);
    const defaultRate =
      headerCurrency === baseCurrency
        ? '1'
        : String(findStoredRate(exchangeRates, headerDate, baseCurrency, headerCurrency)?.rate || '');
    setLines((cur) => [
      ...cur,
      createEmptyLine({ entry_date: headerDate, reference: nextRef, currency_code: headerCurrency, exchange_rate: defaultRate, auto_reverse_date: headerAutoReverse }),
      createEmptyLine({ entry_date: headerDate, reference: nextRef, currency_code: headerCurrency, exchange_rate: defaultRate, auto_reverse_date: headerAutoReverse }),
    ]);
  };

  const addSingleRow = () => {
    const last = lines[lines.length - 1];
    const dt = entryMode === 'single' ? headerDate : last?.entry_date || headerDate;
    const ref = entryMode === 'single' ? headerRef : last?.reference || headerRef;
    const ccy = entryMode === 'single' ? headerCurrency : last?.currency_code || headerCurrency;
    const rate =
      ccy === baseCurrency ? '1' : String(findStoredRate(exchangeRates, dt, baseCurrency, ccy)?.rate || last?.exchange_rate || '');
    setLines((cur) => [
      ...cur,
      createEmptyLine({ entry_date: dt, reference: ref, currency_code: ccy, exchange_rate: rate, auto_reverse_date: headerAutoReverse }),
    ]);
  };

  const balanceGroupOnRow = (group: TransactionGroup, targetRowIdx?: number) => {
    const diffCents = group.txn_debit_cents - group.txn_credit_cents;
    if (diffCents === 0) {
      onToast('info', `${group.reference} is already balanced.`);
      return;
    }
    const needDebit = diffCents < 0;
    const amountStr = (Math.abs(diffCents) / 100).toFixed(2);
    setLines((cur) => {
      const next = [...cur];
      let idx = targetRowIdx;
      if (idx === undefined) {
        idx = group.lineIndices.find((li) => toCentsSafe(next[li].debit) === 0 && toCentsSafe(next[li].credit) === 0);
      }
      if (idx !== undefined) {
        next[idx] = {
          ...next[idx],
          debit: needDebit ? amountStr : '',
          credit: needDebit ? '' : amountStr,
        };
      } else {
        const newLine = createEmptyLine({
          entry_date: group.entry_date,
          reference: group.reference,
          currency_code: group.currency_code,
          exchange_rate: group.exchange_rate,
          memo: group.description,
          auto_reverse_date: group.auto_reverse_date,
        });
        newLine.debit = needDebit ? amountStr : '';
        newLine.credit = needDebit ? '' : amountStr;
        const insertAt = group.lineIndices[group.lineIndices.length - 1] + 1;
        next.splice(insertAt, 0, newLine);
      }
      return next;
    });
  };

  const handleGridPaste = (event: React.ClipboardEvent<HTMLTableElement>) => {
    const text = event.clipboardData.getData('text/plain');
    const target = event.target as HTMLElement;
    const cell = target.closest('td');
    if (!text.includes('\t') || !cell || cell.dataset.col !== 'account') return;
    event.preventDefault();
    const firstLine = text.split(/\r?\n/, 1)[0].toLowerCase();
    const defaultCols = 'account\tmemo\tdebit\tcredit\tlocation\tcost_center';
    const rows = parseCsvText(firstLine.includes('account') ? text : `${defaultCols}\n${text}`, '\t');
    const start = Number(target.closest('tr')?.dataset.row || 0);
    setLines((cur) => {
      const next = [...cur];
      rows.forEach((row, offset) => {
        const baseLine = next[start + offset] || createEmptyLine({
          entry_date: headerDate,
          reference: headerRef,
          currency_code: headerCurrency,
          exchange_rate: headerCurrency === baseCurrency ? '1' : '',
        });
        const acctMatch = accounts.find(
          (a) =>
            a.code.toLowerCase() === (row.account || '').trim().toLowerCase() ||
            a.name.toLowerCase() === (row.account || '').trim().toLowerCase()
        );
        const centerMatch = costCenters.find(
          (c) =>
            String(c.id) === (row.cost_center || '').trim() ||
            c.name.toLowerCase() === (row.cost_center || '').trim().toLowerCase()
        );
        const dateVal = row.entry_date || row.date || baseLine.entry_date;
        const ccyVal = (row.currency_code || row.currency || baseLine.currency_code).toUpperCase();
        const storedRate = ccyVal === baseCurrency ? undefined : findStoredRate(exchangeRates, dateVal, baseCurrency, ccyVal);
        next[start + offset] = {
          ...baseLine,
          entry_date: dateVal,
          reference: row.reference || baseLine.reference,
          currency_code: ccyVal,
          exchange_rate: ccyVal === baseCurrency ? '1' : storedRate ? String(storedRate.rate) : row.exchange_rate || '',
          account: acctMatch ? acctMatch.code : row.account || '',
          memo: row.memo || row.description || '',
          debit: row.debit || '',
          credit: row.credit || '',
          location: row.location || row.branch || '',
          cost_center_id: centerMatch ? String(centerMatch.id) : '',
        };
      });
      return next;
    });
    onToast('success', `Pasted ${rows.length} row(s) into GL grid.`);
  };

  const handleGridKeyDown = (event: React.KeyboardEvent<HTMLTableElement>) => {
    const target = event.target as HTMLElement;
    const row = Number(target.closest('tr')?.dataset.row);
    if (!Number.isInteger(row)) return;
    if (event.ctrlKey && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      setLines((cur) => [
        ...cur.slice(0, row + 1),
        { ...cur[row], id: makeLineId(), dimensions: { ...cur[row].dimensions } },
        ...cur.slice(row + 1),
      ]);
      return;
    }
    if (event.key === 'Enter' && target.tagName !== 'BUTTON' && target.tagName !== 'SELECT') {
      event.preventDefault();
      const nextRow = row + (event.shiftKey ? -1 : 1);
      if (nextRow >= lines.length) {
        addSingleRow();
      }
      const colName = target.closest('td')?.dataset.col;
      if (colName) {
        window.setTimeout(() => {
          target
            .closest('table')
            ?.querySelector<HTMLElement>(`tr[data-row="${Math.max(0, nextRow)}"] td[data-col="${colName}"] input, tr[data-row="${Math.max(0, nextRow)}"] td[data-col="${colName}"] select`)
            ?.focus();
        }, 20);
      }
    }
  };

  const importCsvIntoGrid = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setImportBusy(true);
    try {
      const rows = parseCsvText(await file.text());
      if (rows.length === 0) throw new Error('No rows found in CSV.');
      const parsed: GlWorkbenchLine[] = rows.map((row) => {
        const dt = row.entry_date || row.date || headerDate;
        const ccy = (row.currency_code || row.currency || headerCurrency).trim().toUpperCase();
        const acct = accounts.find(
          (a) =>
            a.code.toLowerCase() === (row.account || row.account_code || '').trim().toLowerCase() ||
            a.name.toLowerCase() === (row.account || row.account_code || '').trim().toLowerCase()
        );
        const loc = locations.find((l) => l.toLowerCase() === (row.location || row.branch || '').trim().toLowerCase()) || '';
        const center = costCenters.find(
          (c) =>
            String(c.id) === (row.cost_center || '').trim() ||
            c.name.toLowerCase() === (row.cost_center || '').trim().toLowerCase()
        );
        const tax = taxCodes.find(
          (t) =>
            String(t.id) === (row.tax_code || '').trim() ||
            t.code.toLowerCase() === (row.tax_code || '').trim().toLowerCase()
        );
        const stored = ccy === baseCurrency ? undefined : findStoredRate(exchangeRates, dt, baseCurrency, ccy);
        const dimVals: Record<string, string> = {};
        for (const dim of dimensions) {
          const val = row[dim.code] || row[dim.name.toLowerCase().replace(/\s+/g, '_')] || '';
          if (val) dimVals[dim.code] = val;
        }
        return {
          id: makeLineId(),
          entry_date: dt,
          reference: row.reference || row.journal_key || headerRef,
          account: acct ? acct.code : (row.account || '').trim(),
          memo: row.memo || row.description || row.narration || '',
          currency_code: ccy,
          exchange_rate: ccy === baseCurrency ? '1' : stored ? String(stored.rate) : row.exchange_rate || '',
          debit: row.debit || '',
          credit: row.credit || '',
          location: loc,
          cost_center_id: center ? String(center.id) : '',
          tax_code_id: tax ? String(tax.id) : '',
          auto_reverse_date: row.auto_reverse_date || '',
          dimensions: dimVals,
        };
      });
      setEntryMode('batch');
      setLines(parsed);
      onToast('success', `Loaded ${parsed.length} row(s) into the batch grid. Check daily Treasury rates before posting.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'CSV import failed.');
    } finally {
      setImportBusy(false);
    }
  };

  const downloadTemplate = () => {
    const dimCols = dimensions.map((d) => d.code).join(',');
    const header = `entry_date,reference,currency_code,exchange_rate,account,description,debit,credit,tax_code,location,cost_center${dimCols ? `,${dimCols}` : ''}`;
    const sample1 = `${today},GJ-SAMPLE-01,${baseCurrency},1,5900,Office rent expense,500.00,0.00,,,,`;
    const sample2 = `${today},GJ-SAMPLE-01,${baseCurrency},1,2000,Accrued rent payable,0.00,500.00,,,,`;
    const blob = new Blob([[header, sample1, sample2].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gl-multi-date-journal-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const uploadEvidence = async (files: File[]) => {
    setBusy(true);
    try {
      for (const file of files) {
        if (file.size > 5 * 1024 * 1024) throw new Error(`${file.name} exceeds 5 MB limit.`);
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error(`Unable to read ${file.name}.`));
          reader.onload = () => {
            const raw = String(reader.result || '');
            resolve(raw.slice(raw.indexOf(',') + 1));
          };
          reader.readAsDataURL(file);
        });
        const uploaded = await apiFetch<{ id: number; filename: string; size_bytes: number }>('/api/accounting/evidence', {
          method: 'POST',
          json: { filename: file.name, base64 },
        });
        setJournalEvidence((cur) => [...cur, uploaded]);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Evidence upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const removeEvidence = async (id: number) => {
    try {
      await apiFetch(`/api/accounting/evidence/${id}`, { method: 'DELETE' });
      setJournalEvidence((cur) => cur.filter((item) => item.id !== id));
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to remove evidence.');
    }
  };

  const saveDraftLocally = () => {
    try {
      localStorage.setItem(
        `mf_gl_workbench_draft_${userId}`,
        JSON.stringify({
          entryMode,
          headerDate,
          headerRef,
          headerDesc,
          headerCurrency,
          headerAutoReverse,
          lines,
        })
      );
      onToast('success', 'Draft saved locally in this browser.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save draft.');
    }
  };

  const resetGrid = () => {
    const ref = makeDocRef(1);
    setHeaderDate(today);
    setHeaderRef(ref);
    setHeaderDesc('');
    setHeaderCurrency(baseCurrency);
    setHeaderAutoReverse('');
    setJournalEvidence([]);
    setGroupPreviews({});
    setLines([
      createEmptyLine({ entry_date: today, reference: ref, currency_code: baseCurrency, exchange_rate: '1' }),
      createEmptyLine({ entry_date: today, reference: ref, currency_code: baseCurrency, exchange_rate: '1' }),
    ]);
    localStorage.removeItem(`mf_gl_workbench_draft_${userId}`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allGroupsValid) {
      onToast('error', 'Resolve all balancing, period, or missing Treasury rate issues before posting.');
      return;
    }
    setBusy(true);
    try {
      const entries = populatedGroups.map((group) => ({
        entry_date: group.entry_date,
        description: group.description || headerDesc.trim() || `Manual Journal ${group.reference}`,
        reference: group.reference,
        currency_code: group.currency_code,
        exchange_rate: group.currency_code === baseCurrency ? 1 : Number(group.exchange_rate),
        auto_reverse_date: group.auto_reverse_date || null,
        lines: group.lineIndices
          .map((idx) => lines[idx])
          .filter((l) => l && (l.account.trim() || toCentsSafe(l.debit) > 0 || toCentsSafe(l.credit) > 0))
          .map((l) => ({
            account: l.account,
            debit: l.debit || 0,
            credit: l.credit || 0,
            memo: l.memo || null,
            location: l.location || null,
            cost_center_id: l.cost_center_id ? Number(l.cost_center_id) : null,
            tax_code_id: l.tax_code_id ? Number(l.tax_code_id) : null,
            dimensions: l.dimensions,
          })),
      }));

      if (entries.length === 1) {
        await apiFetch('/api/accounting/journal-entry', {
          method: 'POST',
          json: { ...entries[0], evidence_ids: journalEvidence.map((item) => item.id) },
        });
        onToast('success', `Journal ${entries[0].reference} submitted for independent approval.`);
      } else {
        await apiFetch('/api/accounting/journal-batch', {
          method: 'POST',
          json: { entries, evidence_ids: journalEvidence.map((item) => item.id) },
        });
        onToast('success', `Batch of ${entries.length} multi-date journal(s) submitted for independent approval.`);
      }
      resetGrid();
      onSubmitted();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Journal submission failed.');
    } finally {
      setBusy(false);
    }
  };

  const formatBase = (cents: number) => fmtMoney(cents, `${currencySymbol}`);
  const headerPeriod = accountingPeriods.find((p) => p.start_date <= headerDate && p.end_date >= headerDate);
  const allErrors = populatedGroups.flatMap((g) => (groupPreviews[g.key]?.errors || []).map((err) => `${g.reference} (${g.entry_date}): ${err}`));
  const allWarnings = populatedGroups.flatMap((g) => (groupPreviews[g.key]?.warnings || []).map((w) => `${g.reference} (${g.entry_date}): ${w}`));

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {/* ERP Control Header (SAP / Business Central / QuickBooks synthesis) */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#1E3552] dark:bg-[#0E1C2E]">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-[#172C47]">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-[#09131F]">
              <button
                type="button"
                onClick={() => setEntryMode('batch')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  entryMode === 'batch'
                    ? 'bg-white text-blue-700 shadow-xs dark:bg-[#14263D] dark:text-[#60A5FA]'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <Layers className="mr-1 inline h-3.5 w-3.5" /> Multi-Date Batch (Pastel / BC)
              </button>
              <button
                type="button"
                onClick={() => setEntryMode('single')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  entryMode === 'single'
                    ? 'bg-white text-blue-700 shadow-xs dark:bg-[#14263D] dark:text-[#60A5FA]'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <Calendar className="mr-1 inline h-3.5 w-3.5" /> Single Voucher (SAP / QBO)
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700 dark:border-[#1E3552] dark:bg-[#14263D] dark:text-slate-200"
              title="Change reporting currency & FX settings"
            >
              Reporting CCY: <span className="font-mono text-blue-600 dark:text-[#60A5FA]">{baseCurrency} ({currencySymbol})</span>
            </button>
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold ${
                missingRateGroups.length === 0
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
              }`}
            >
              {missingRateGroups.length === 0 ? 'Treasury FX: Ready' : `${missingRateGroups.length} Missing RBZ Rate(s)`}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold ${
                headerPeriod?.status === 'Closed'
                  ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                  : headerPeriod
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {headerPeriod ? `${headerPeriod.name} (${headerPeriod.status})` : 'Open (No Period Lock)'}
            </span>
          </div>
        </div>

        {/* Defaults / Single Voucher Header */}
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
          <div className="lg:col-span-2">
            <label className={labelCls}>{entryMode === 'single' ? 'Posting Date *' : 'Default Date'}</label>
            <input
              type="date"
              value={headerDate}
              onChange={(e) => setHeaderDate(e.target.value)}
              className={`${inputCls} !py-1.5`}
              required={entryMode === 'single'}
            />
          </div>
          <div className="lg:col-span-2">
            <label className={labelCls}>{entryMode === 'single' ? 'Document Ref *' : 'Default Ref'}</label>
            <div className="flex gap-1">
              <input
                value={headerRef}
                onChange={(e) => setHeaderRef(e.target.value)}
                className={`${inputCls} !py-1.5 font-mono`}
                maxLength={80}
                required={entryMode === 'single'}
              />
              <button
                type="button"
                onClick={() => setHeaderRef(makeDocRef(groups.length + 1))}
                className="rounded-lg border border-slate-300 px-2 text-xs text-slate-600 hover:bg-slate-50 dark:border-[#1E3552] dark:text-slate-300"
                title="Generate new document reference"
              >
                #
              </button>
            </div>
          </div>
          <div className="lg:col-span-4">
            <label className={labelCls}>{entryMode === 'single' ? 'Narration / Description *' : 'Default Narration'}</label>
            <input
              value={headerDesc}
              onChange={(e) => setHeaderDesc(e.target.value)}
              className={`${inputCls} !py-1.5`}
              placeholder="e.g. Multi-currency accruals, bank charges & FX settlements"
            />
          </div>
          <div className="lg:col-span-2">
            <label className={labelCls}>{entryMode === 'single' ? 'Currency *' : 'Default Currency'}</label>
            <select
              value={headerCurrency}
              onChange={(e) => setHeaderCurrency(e.target.value)}
              className={`${inputCls} !py-1.5 font-mono`}
            >
              <option value={baseCurrency}>{baseCurrency} — Reporting</option>
              {SUPPORTED_CURRENCIES.filter((c) => c.code !== baseCurrency).map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="lg:col-span-2">
            <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={Boolean(headerAutoReverse)}
                onChange={(e) => setHeaderAutoReverse(e.target.checked ? headerDate : '')}
              />
              Auto-Reverse
            </label>
            <input
              type="date"
              min={headerDate}
              value={headerAutoReverse}
              disabled={!headerAutoReverse}
              onChange={(e) => setHeaderAutoReverse(e.target.value)}
              className={`${inputCls} !py-1.5 disabled:opacity-40`}
            />
          </div>
        </div>
      </div>

      {/* Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={addTransactionPair}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" /> Add Txn Pair
          </button>
          <button
            type="button"
            onClick={addSingleRow}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1E3552] dark:bg-[#0E1C2E] dark:text-slate-200"
          >
            <Plus className="h-3.5 w-3.5" /> Add Line
          </button>
          <button
            type="button"
            onClick={fetchAllMissingRbzRates}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1E3552] dark:bg-[#0E1C2E] dark:text-slate-200"
          >
            <RefreshCw className="h-3.5 w-3.5 text-blue-500" /> Fetch RBZ Rates
          </button>
          <button
            type="button"
            onClick={() => openRateModalFor(headerDate, headerCurrency === baseCurrency ? (SUPPORTED_CURRENCIES.find((c) => c.code !== baseCurrency)?.code || 'ZWG') : headerCurrency)}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" /> Record RBZ Rate
          </button>
          <button
            type="button"
            onClick={() => setShowDimensions((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
              showDimensions
                ? 'border-blue-400 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-[#60A5FA]'
                : 'border-slate-300 bg-white text-slate-700 dark:border-[#1E3552] dark:bg-[#0E1C2E] dark:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" /> Dimensions ({dimensions.length})
          </button>
          <label className="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1E3552] dark:bg-[#0E1C2E] dark:text-slate-200">
            <Upload className="h-3.5 w-3.5" /> {importBusy ? 'Importing…' : 'Import CSV'}
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={importCsvIntoGrid} disabled={!canEdit || importBusy} />
          </label>
          <button
            type="button"
            onClick={downloadTemplate}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1E3552] dark:bg-[#0E1C2E] dark:text-slate-200"
          >
            <Download className="h-3.5 w-3.5" /> Template
          </button>
          <button
            type="button"
            onClick={resetGrid}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:border-[#1E3552] dark:text-slate-400"
          >
            Clear
          </button>
        </div>
        <span className="hidden xl:inline text-[10px] font-mono text-slate-400">
          Tab / Enter · Ctrl+D Duplicate · Paste Excel TSV at GL Account
        </span>
      </div>

      {/* Multi-Date Batch Spreadsheet Grid */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm dark:border-[#1E3552] dark:bg-[#0E1C2E]">
        <table className="w-full min-w-[1480px] text-[11px]" onPaste={handleGridPaste} onKeyDown={handleGridKeyDown}>
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-600 dark:bg-[#14263D] dark:text-[#8DA6C4]">
            <tr>
              <th className="w-9 px-2 py-2 text-right">#</th>
              <th className="px-1.5 py-2 text-left">Posting Date</th>
              <th className="px-1.5 py-2 text-left">Ref / Doc #</th>
              <th className="px-1.5 py-2 text-left">GL Account</th>
              <th className="px-1.5 py-2 text-left">Line Narration / Memo</th>
              <th className="px-1.5 py-2 text-left">Currency</th>
              <th className="px-1.5 py-2 text-right">RBZ / Treasury Rate</th>
              <th className="px-1.5 py-2 text-right">Txn Debit</th>
              <th className="px-1.5 py-2 text-right">Txn Credit</th>
              <th className="px-1.5 py-2 text-right">Base Dr ({baseCurrency})</th>
              <th className="px-1.5 py-2 text-right">Base Cr ({baseCurrency})</th>
              <th className="px-1.5 py-2 text-left">Tax</th>
              <th className="px-1.5 py-2 text-left">Branch</th>
              <th className="px-1.5 py-2 text-left">Cost Center</th>
              {showDimensions && dimensions.map((dim) => (
                <th key={dim.code} className="px-1.5 py-2 text-left">{dim.name}</th>
              ))}
              <th className="w-24 px-1.5 py-2 text-center">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-[#172C47]">
            {lines.map((line, i) => {
              const effDate = entryMode === 'single' ? headerDate : line.entry_date;
              const effRef = entryMode === 'single' ? headerRef : line.reference;
              const effCcy = (entryMode === 'single' ? headerCurrency : line.currency_code).toUpperCase();
              const isBase = effCcy === baseCurrency;
              const storedRate = isBase ? undefined : findStoredRate(exchangeRates, effDate, baseCurrency, effCcy);
              const effRate = isBase ? 1 : storedRate ? storedRate.rate : Number(line.exchange_rate) || 0;
              const pairKey = `${effDate}|${effCcy}`;
              const isFetching = Boolean(fetchingPairKeys[pairKey]);
              const drCents = toCentsSafe(line.debit);
              const crCents = toCentsSafe(line.credit);
              const baseDr = drCents > 0 && effRate > 0 ? Math.round(drCents * effRate) : 0;
              const baseCr = crCents > 0 && effRate > 0 ? Math.round(crCents * effRate) : 0;
              const groupIdx = groupIndexByLine.get(i) ?? 0;
              const groupColor = GROUP_COLORS[groupIdx % GROUP_COLORS.length];
              const group = groups[groupIdx];
              const acctObj = accounts.find((a) => a.code === line.account.trim());
              const isControlErr = Boolean(acctObj?.is_control);

              return (
                <tr key={line.id} data-row={i} className={`group border-l-4 ${groupColor} hover:bg-slate-50/70 dark:hover:bg-[#14263D]/40`}>
                  <td className="px-2 py-1 text-right font-mono text-slate-400">{i + 1}</td>

                  <td className="p-1" data-col="date">
                    <input
                      type="date"
                      value={effDate}
                      disabled={entryMode === 'single'}
                      onChange={(e) => updateLine(i, { entry_date: e.target.value })}
                      className={`${inputCls} min-w-[126px] !rounded-md !px-1.5 !py-1 text-[11px] disabled:opacity-60`}
                    />
                  </td>

                  <td className="p-1" data-col="ref">
                    <input
                      value={effRef}
                      disabled={entryMode === 'single'}
                      onChange={(e) => updateLine(i, { reference: e.target.value })}
                      className={`${inputCls} min-w-[104px] !rounded-md !px-1.5 !py-1 font-mono text-[11px] disabled:opacity-60`}
                      maxLength={80}
                      placeholder="GJ-..."
                    />
                  </td>

                  <td className="p-1" data-col="account">
                    <input
                      list={`gl-acct-list-${i}`}
                      value={line.account}
                      onChange={(e) => updateLine(i, { account: e.target.value })}
                      className={`${inputCls} min-w-[148px] !rounded-md !px-1.5 !py-1 text-[11px] ${isControlErr ? '!border-rose-500' : ''}`}
                      placeholder="Code or name"
                    />
                    <datalist id={`gl-acct-list-${i}`}>
                      {nonControlAccounts.map((acct) => (
                        <option key={acct.id} value={acct.code}>
                          {acct.code} — {acct.name} ({acct.type})
                        </option>
                      ))}
                    </datalist>
                    {acctObj && (
                      <div className={`mt-0.5 truncate max-w-[160px] text-[10px] ${isControlErr ? 'text-rose-600 font-semibold' : 'text-slate-400'}`}>
                        {isControlErr ? `Control locked` : `${acctObj.name} · ${acctObj.type}`}
                      </div>
                    )}
                  </td>

                  <td className="p-1" data-col="memo">
                    <input
                      value={line.memo}
                      onChange={(e) => updateLine(i, { memo: e.target.value })}
                      className={`${inputCls} min-w-[160px] !rounded-md !px-1.5 !py-1 text-[11px]`}
                      placeholder={headerDesc || 'Line narration'}
                      maxLength={250}
                    />
                  </td>

                  <td className="p-1" data-col="currency">
                    <select
                      value={effCcy}
                      disabled={entryMode === 'single'}
                      onChange={(e) => updateLine(i, { currency_code: e.target.value })}
                      className={`${inputCls} min-w-[82px] !rounded-md !px-1.5 !py-1 font-mono text-[11px] disabled:opacity-60`}
                      aria-label={`Currency for line ${i + 1}`}
                    >
                      <option value={baseCurrency}>{baseCurrency}</option>
                      {SUPPORTED_CURRENCIES.filter((c) => c.code !== baseCurrency).map((c) => (
                        <option key={c.code} value={c.code}>{c.code}</option>
                      ))}
                    </select>
                  </td>

                  <td className="p-1 text-right whitespace-nowrap">
                    {isBase ? (
                      <span className="inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        1.0000 BASE
                      </span>
                    ) : (
                      <div className="flex flex-col items-end gap-0.5">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openRateModalFor(effDate, effCcy)}
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold transition ${
                              storedRate
                                ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300'
                                : 'bg-amber-50 text-amber-800 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300'
                            }`}
                            title={storedRate ? `Stored ${storedRate.source} rate. Click to view/add.` : 'Missing Treasury rate. Click to record official RBZ rate.'}
                          >
                            {effRate > 0 ? formatRate(fxDisplayMode === 'inverse' ? 1 / effRate : effRate) : 'Set Rate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => fetchRbzForDateCurrency(effDate, effCcy, true)}
                            disabled={isFetching}
                            className="rounded p-0.5 text-blue-600 hover:bg-blue-50 dark:text-[#60A5FA] dark:hover:bg-blue-950/40"
                            title={`Fetch RBZ portal rate for ${effCcy} on ${effDate}`}
                          >
                            <RefreshCw className={`h-3 w-3 ${isFetching ? 'animate-spin' : ''}`} />
                          </button>
                        </div>
                        <span className="text-[9px] text-slate-400">
                          {storedRate ? storedRate.source : 'Not in Treasury'}
                        </span>
                      </div>
                    )}
                  </td>

                  <td className="w-[104px] p-1" data-col="debit">
                    <MoneyInput
                      value={line.debit}
                      onChange={(value) => updateLine(i, { debit: value })}
                      className="!rounded-md !px-1.5 !py-1 text-right text-[11px]"
                    />
                  </td>

                  <td className="w-[104px] p-1" data-col="credit">
                    <MoneyInput
                      value={line.credit}
                      onChange={(value) => updateLine(i, { credit: value })}
                      className="!rounded-md !px-1.5 !py-1 text-right text-[11px]"
                    />
                  </td>

                  <td className="px-2 py-1 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {baseDr > 0 ? fmtMoney(baseDr, '') : '—'}
                  </td>

                  <td className="px-2 py-1 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {baseCr > 0 ? fmtMoney(baseCr, '') : '—'}
                  </td>

                  <td className="p-1" data-col="tax">
                    <select
                      value={line.tax_code_id}
                      onChange={(e) => updateLine(i, { tax_code_id: e.target.value })}
                      className={`${inputCls} min-w-[92px] !rounded-md !px-1.5 !py-1 text-[11px]`}
                    >
                      <option value="">No tax</option>
                      {taxCodes.map((tc) => (
                        <option key={tc.id} value={tc.id}>{tc.code} {tc.rate_percent}%</option>
                      ))}
                    </select>
                  </td>

                  <td className="p-1" data-col="location">
                    <select
                      value={line.location}
                      onChange={(e) => updateLine(i, { location: e.target.value })}
                      className={`${inputCls} min-w-[108px] !rounded-md !px-1.5 !py-1 text-[11px]`}
                    >
                      <option value="">Unallocated</option>
                      {locations.map((loc) => (
                        <option key={loc} value={loc}>{loc}</option>
                      ))}
                    </select>
                  </td>

                  <td className="p-1" data-col="cost_center">
                    <select
                      value={line.cost_center_id}
                      onChange={(e) => updateLine(i, { cost_center_id: e.target.value })}
                      className={`${inputCls} min-w-[108px] !rounded-md !px-1.5 !py-1 text-[11px]`}
                    >
                      <option value="">Unallocated</option>
                      {costCenters.map((cc) => (
                        <option key={cc.id} value={cc.id}>{cc.name}</option>
                      ))}
                    </select>
                  </td>

                  {showDimensions && dimensions.map((dim) => (
                    <td key={dim.code} className="p-1" data-col={`dim_${dim.code}`}>
                      <input
                        value={line.dimensions[dim.code] || ''}
                        onChange={(e) =>
                          updateLine(i, { dimensions: { ...line.dimensions, [dim.code]: e.target.value } })
                        }
                        className={`${inputCls} min-w-[96px] !rounded-md !px-1.5 !py-1 text-[11px]`}
                        maxLength={100}
                        placeholder={dim.name}
                      />
                    </td>
                  ))}

                  <td className="p-1 text-center whitespace-nowrap">
                    <div className="inline-flex items-center gap-0.5">
                      {group && !group.balanced && (
                        <button
                          type="button"
                          onClick={() => balanceGroupOnRow(group, i)}
                          className="rounded p-1 text-blue-600 hover:bg-blue-50 dark:text-[#60A5FA] dark:hover:bg-blue-950/40"
                          title={`Auto-balance ${group.reference} on this row`}
                        >
                          <Scale className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setLines((cur) => [
                            ...cur.slice(0, i + 1),
                            { ...line, id: makeLineId(), dimensions: { ...line.dimensions } },
                            ...cur.slice(i + 1),
                          ])
                        }
                        className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800"
                        title="Duplicate row (Ctrl+D)"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      {lines.length > 2 && (
                        <button
                          type="button"
                          onClick={() => setLines((cur) => cur.filter((_, idx) => idx !== i))}
                          className="rounded p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title="Delete row"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Per-Transaction Balance Summary Cards (multi-date visibility) */}
      {groups.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
          <div className="mb-2 flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-[#8DA6C4]">
            <span>Batch Transaction Groups ({groups.length})</span>
            <span className="font-normal normal-case">Lines sharing Posting Date + Ref + Currency post as one balanced journal</span>
          </div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
            {groups.map((group, gi) => {
              const color = GROUP_COLORS[gi % GROUP_COLORS.length];
              const diff = Math.abs(group.txn_debit_cents - group.txn_credit_cents);
              const needsRate = group.currency_code !== baseCurrency && group.rate_source === 'missing';
              const preview = groupPreviews[group.key];
              const hasIssue = Boolean(preview?.errors?.length) || needsRate || group.period_status === 'Closed' || !group.balanced;
              return (
                <div
                  key={group.key}
                  className={`flex items-center justify-between gap-2 rounded-lg border border-slate-200 border-l-4 ${color} bg-slate-50/70 px-3 py-2 text-xs dark:border-[#1E3552] dark:bg-[#09131F]/60`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-slate-900 dark:text-white">{group.reference || 'No Ref'}</span>
                      <span className="text-slate-500">· {group.entry_date}</span>
                      <span className="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        {group.currency_code}
                      </span>
                      {group.period_status === 'Closed' && (
                        <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                          Closed
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums">
                      Dr {fmtMoney(group.txn_debit_cents, `${group.currency_code} `)} / Cr {fmtMoney(group.txn_credit_cents, `${group.currency_code} `)}
                      {group.currency_code !== baseCurrency && (
                        <>
                          {' '}· Rate:{' '}
                          <span className={needsRate ? 'font-semibold text-amber-700 dark:text-amber-300' : ''}>
                            {group.rate_num > 0 ? formatRate(group.rate_num) : 'Missing'}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {needsRate && (
                      <button
                        type="button"
                        onClick={() => openRateModalFor(group.entry_date, group.currency_code)}
                        className="rounded bg-amber-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-amber-700"
                      >
                        Set Rate
                      </button>
                    )}
                    {!group.balanced && group.txn_debit_cents !== group.txn_credit_cents && (
                      <button
                        type="button"
                        onClick={() => balanceGroupOnRow(group)}
                        className="rounded bg-blue-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-blue-700"
                      >
                        Balance ({fmtMoney(diff, '')})
                      </button>
                    )}
                    {group.balanced && !hasIssue ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <AlertCircle className="h-4 w-4 text-amber-500" />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Evidence + Pre-Flight Validation Panel */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(280px,0.85fr)_minmax(400px,1.55fr)]">
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (!busy) void uploadEvidence(Array.from(e.dataTransfer.files || []));
          }}
          className="rounded-xl border border-dashed border-slate-300 bg-white p-3 dark:border-[#1E3552] dark:bg-[#0E1C2E]"
        >
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Supporting Evidence</span>
            <label className="cursor-pointer rounded border border-slate-300 px-2 py-1 text-[11px] font-semibold hover:bg-slate-50 dark:border-[#1E3552] dark:text-slate-200">
              Attach file
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.txt,.csv"
                onChange={(e) => {
                  const files = Array.from(e.currentTarget.files || []);
                  e.currentTarget.value = '';
                  void uploadEvidence(files);
                }}
                disabled={busy}
                className="hidden"
              />
            </label>
          </div>
          <p className="text-[11px] text-slate-500">PDF, PNG, JPG, CSV, TXT · 5 MB max · Attached to maker-checker approval record.</p>
          {journalEvidence.length > 0 && (
            <ul className="mt-2 space-y-1">
              {journalEvidence.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate">{item.filename} ({(item.size_bytes / 1024).toFixed(0)} KB)</span>
                  <button type="button" onClick={() => removeEvidence(item.id)} className="text-rose-600 hover:underline">
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
          <div className="flex items-center justify-between gap-2">
            <strong className="text-xs uppercase tracking-wide text-slate-500 dark:text-[#8DA6C4]">
              Pre-Flight Controls &amp; Audit Checks
            </strong>
            <span className={`text-xs font-semibold ${allErrors.length > 0 ? 'text-rose-600' : missingRateGroups.length > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
              {previewLoading
                ? 'Checking…'
                : allErrors.length > 0
                ? `${allErrors.length} blocking issue(s)`
                : missingRateGroups.length > 0
                ? `${missingRateGroups.length} missing Treasury rate(s)`
                : populatedGroups.length > 0
                ? 'All checks passed'
                : 'Ready for entry'}
            </span>
          </div>
          {allErrors.length > 0 && (
            <ul className="mt-2 max-h-24 list-disc overflow-y-auto pl-5 text-xs text-rose-700 dark:text-rose-300">
              {allErrors.map((err, idx) => <li key={idx}>{err}</li>)}
            </ul>
          )}
          {allWarnings.length > 0 && (
            <ul className="mt-2 max-h-20 list-disc overflow-y-auto pl-5 text-xs text-amber-700 dark:text-amber-300">
              {allWarnings.map((warn, idx) => <li key={idx}>{warn}</li>)}
            </ul>
          )}
          <p className="mt-2 text-[11px] text-slate-500">
            Independent maker-checker approval · Closed-period blocking · Control-account protection · Tax-inclusive splitting · Daily Treasury RBZ rates.
          </p>
        </div>
      </div>

      {/* Sticky Footer Totals & Actions */}
      <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur dark:border-[#1E3552] dark:bg-[#0E1C2E]/95">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
          <span>Base Dr <strong className="font-mono text-slate-900 dark:text-white">{formatBase(totalBaseDebit)}</strong></span>
          <span>Base Cr <strong className="font-mono text-slate-900 dark:text-white">{formatBase(totalBaseCredit)}</strong></span>
          <strong
            className={`rounded px-2 py-0.5 font-mono ${
              totalBaseDiff === 0 && totalBaseDebit > 0
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
            }`}
          >
            {totalBaseDiff === 0 && totalBaseDebit > 0 ? 'Balanced' : `Diff: ${formatBase(totalBaseDiff)}`}
          </strong>
          <span className="text-[11px] text-slate-500">
            {populatedGroups.length} journal{populatedGroups.length === 1 ? '' : 's'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={saveDraftLocally}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1E3552] dark:text-slate-200"
          >
            Save Draft
          </button>
          <button
            type="button"
            onClick={() => setPreviewModalOpen(true)}
            disabled={populatedGroups.length === 0}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-[#1E3552] dark:text-slate-200"
          >
            Simulate / Preview
          </button>
          {canEdit && (
            <button
              type="submit"
              disabled={!allGroupsValid || previewLoading || busy}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? 'Submitting…' : populatedGroups.length > 1 ? `Submit Batch (${populatedGroups.length})` : 'Submit Journal'}
            </button>
          )}
        </div>
      </div>

      {/* Inline Record Daily RBZ Rate to Treasury Modal */}
      <Modal
        open={rateModal.open}
        title={`Daily RBZ Rate → Treasury (${baseCurrency})`}
        onClose={() => !rateModal.busy && setRateModal((m) => ({ ...m, open: false }))}
        widthClass="max-w-lg"
      >
        <form onSubmit={saveRateFromModal} className="space-y-4">
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>Rates saved here are stored permanently in <strong>Treasury → FX Rates</strong> and applied to every matching journal row.</span>
              <a
                href={RBZ_PORTAL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-blue-700 underline dark:text-sky-300"
              >
                Open RBZ Portal <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Rate Date *</label>
              <input
                type="date"
                required
                value={rateModal.rateDate}
                onChange={(e) => setRateModal((m) => ({ ...m, rateDate: e.target.value, status: '' }))}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Transaction Currency *</label>
              <select
                required
                value={rateModal.currency}
                onChange={(e) => setRateModal((m) => ({ ...m, currency: e.target.value, status: '' }))}
                className={inputCls}
              >
                {SUPPORTED_CURRENCIES.filter((c) => c.code !== baseCurrency).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className={labelCls}>Enter Rate Using RBZ Quote Format</label>
            <div className="mb-2 inline-flex rounded-lg bg-slate-100 p-0.5 text-xs dark:bg-[#09131F]">
              <button
                type="button"
                onClick={() => setRateModal((m) => ({ ...m, direction: 'direct' }))}
                className={`rounded-md px-2.5 py-1 font-semibold ${rateModal.direction === 'direct' ? 'bg-white text-blue-700 shadow-xs dark:bg-[#14263D] dark:text-[#60A5FA]' : 'text-slate-600 dark:text-slate-400'}`}
              >
                1 {rateModal.currency} = ? {baseCurrency}
              </button>
              <button
                type="button"
                onClick={() => setRateModal((m) => ({ ...m, direction: 'inverse' }))}
                className={`rounded-md px-2.5 py-1 font-semibold ${rateModal.direction === 'inverse' ? 'bg-white text-blue-700 shadow-xs dark:bg-[#14263D] dark:text-[#60A5FA]' : 'text-slate-600 dark:text-slate-400'}`}
              >
                1 {baseCurrency} = ? {rateModal.currency}
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="number"
                required
                min="0.00000001"
                step="any"
                value={rateModal.rawInput}
                onChange={(e) => setRateModal((m) => ({ ...m, rawInput: e.target.value }))}
                className={`${inputCls} font-mono`}
                placeholder={rateModal.direction === 'direct' ? `e.g. ${baseCurrency} per 1 ${rateModal.currency}` : `e.g. ${rateModal.currency} per 1 ${baseCurrency}`}
              />
              <button
                type="button"
                onClick={() => fetchRbzForDateCurrency(rateModal.rateDate, rateModal.currency, true)}
                disabled={rateModal.busy}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1E3552] dark:text-slate-200"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Try RBZ
              </button>
            </div>
            {Number(rateModal.rawInput) > 0 && (
              <p className="mt-1.5 font-mono text-[11px] text-slate-500">
                Equivalent: 1 {rateModal.currency} ={' '}
                {formatRate(rateModal.direction === 'direct' ? Number(rateModal.rawInput) : 1 / Number(rateModal.rawInput))}{' '}
                {baseCurrency} · 1 {baseCurrency} ={' '}
                {formatRate(rateModal.direction === 'direct' ? 1 / Number(rateModal.rawInput) : Number(rateModal.rawInput))}{' '}
                {rateModal.currency}
              </p>
            )}
          </div>

          {rateModal.nearestRate && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              <span>
                Latest stored Treasury rate ({rateModal.nearestRate.rate_date}):{' '}
                <strong className="font-mono">
                  1 {rateModal.currency} = {formatRate(rateModal.nearestRate.rate)} {baseCurrency}
                </strong>
              </span>
              <button
                type="button"
                onClick={() =>
                  setRateModal((m) => ({
                    ...m,
                    rawInput: m.direction === 'direct'
                      ? String(m.nearestRate!.rate)
                      : String(Number((1 / m.nearestRate!.rate).toFixed(6))),
                  }))
                }
                className="rounded border border-amber-400 px-2 py-0.5 text-[11px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40"
              >
                Copy value
              </button>
            </div>
          )}

          {rateModal.status && (
            <p className="text-xs text-slate-600 dark:text-slate-300">{rateModal.status}</p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRateModal((m) => ({ ...m, open: false }))}
              className="rounded-lg bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700 dark:bg-[#14263D] dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={rateModal.busy || !rateModal.rawInput}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {rateModal.busy ? 'Saving…' : 'Save to Treasury & Apply'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Simulate / Preview Posting Modal */}
      <Modal
        open={previewModalOpen}
        title={`Simulate GL Posting Impact (${populatedGroups.length} journal${populatedGroups.length === 1 ? '' : 's'})`}
        onClose={() => setPreviewModalOpen(false)}
        widthClass="max-w-5xl"
      >
        <div className="space-y-4 max-h-[70vh] overflow-y-auto">
          {populatedGroups.map((group) => {
            const p = groupPreviews[group.key];
            return (
              <div key={group.key} className="overflow-hidden rounded-lg border border-slate-200 dark:border-[#1E3552]">
                <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs ${p?.valid ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200' : 'bg-rose-50 text-rose-900 dark:bg-rose-950/30 dark:text-rose-200'}`}>
                  <span className="font-semibold">
                    {group.reference} · {group.entry_date} · {group.currency_code}
                    {group.currency_code !== baseCurrency ? ` @ ${formatRate(group.rate_num)}` : ''}
                  </span>
                  <span className="font-mono">
                    Base Dr {formatBase(p?.base_debit_total || group.base_debit_cents)} · Base Cr {formatBase(p?.base_credit_total || group.base_credit_cents)}
                  </span>
                </div>
                {p?.errors?.length ? (
                  <ul className="list-disc bg-rose-50/50 px-7 py-2 text-xs text-rose-700 dark:text-rose-300">
                    {p.errors.map((err, i) => <li key={i}>{err}</li>)}
                  </ul>
                ) : null}
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 dark:bg-[#14263D]">
                    <tr>
                      <th className="px-3 py-1.5 text-left">GL Account</th>
                      <th className="px-3 py-1.5 text-left">Dimensions</th>
                      <th className="px-3 py-1.5 text-right">Txn Dr</th>
                      <th className="px-3 py-1.5 text-right">Txn Cr</th>
                      <th className="px-3 py-1.5 text-right">Base Dr ({baseCurrency})</th>
                      <th className="px-3 py-1.5 text-right">Base Cr ({baseCurrency})</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(p?.lines || []).map((ln: any, idx: number) => (
                      <tr key={idx} className="border-t border-slate-100 dark:border-[#172C47]">
                        <td className="px-3 py-1.5">
                          <span className="font-mono font-semibold">{ln.account}</span> — {ln.account_name}
                          {ln.memo && <span className="block text-[10px] text-slate-500">{ln.memo}</span>}
                        </td>
                        <td className="px-3 py-1.5 text-[10px] text-slate-500">
                          {[
                            ln.location,
                            ln.cost_center_id ? costCenters.find((c) => c.id === ln.cost_center_id)?.name : '',
                            ...Object.entries(ln.dimensions || {}).map(([k, v]) => `${k}: ${v}`),
                          ].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono">{ln.debit ? fmtMoney(ln.debit, '') : '—'}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{ln.credit ? fmtMoney(ln.credit, '') : '—'}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{ln.base_debit ? fmtMoney(ln.base_debit, '') : '—'}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{ln.base_credit ? fmtMoney(ln.base_credit, '') : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      </Modal>
    </form>
  );
}
