import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ExternalLink,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Unlock,
} from 'lucide-react';
import { apiFetch, todayStr } from '../lib/api';
import { getCurrencySymbol, SUPPORTED_CURRENCIES } from '../lib/currencies';
import { DataTable, inputCls, labelCls, StatusBadge } from './ui/Common';
import { RBZ_PORTAL_URL, StoredExchangeRate } from './GlPostingWorkbench';

export interface AccountingSettingsState {
  base_currency_code: string;
  currency_symbol: string;
  fx_rate_display_mode: 'direct' | 'inverse';
  require_treasury_rate: boolean;
  journal_count: number;
  currency_locked: boolean;
  exchange_rate_count: number;
  open_period_count: number;
  closed_period_count: number;
}

interface AccountingSettingsPanelProps {
  isAdmin: boolean;
  canEdit: boolean;
  canDelete: boolean;
  settings: AccountingSettingsState;
  exchangeRates: StoredExchangeRate[];
  accountingPeriods: any[];
  onRefresh: () => Promise<void>;
  onToast: (t: 'success' | 'error' | 'info', m: string) => void;
}

export function AccountingSettingsPanel({
  isAdmin,
  canEdit,
  canDelete,
  settings,
  exchangeRates,
  accountingPeriods,
  onRefresh,
  onToast,
}: AccountingSettingsPanelProps) {
  const [form, setForm] = useState({
    base_currency_code: settings.base_currency_code,
    currency_symbol: settings.currency_symbol,
    fx_rate_display_mode: settings.fx_rate_display_mode,
    require_treasury_rate: settings.require_treasury_rate,
  });
  const [saving, setSaving] = useState(false);

  // Daily RBZ rate entry form
  const [rateDate, setRateDate] = useState(todayStr());
  const [rateCurrency, setRateCurrency] = useState(() =>
    settings.base_currency_code === 'USD' ? 'ZWG' : 'USD'
  );
  const [rateDirection, setRateDirection] = useState<'direct' | 'inverse'>(settings.fx_rate_display_mode);
  const [rateValue, setRateValue] = useState('');
  const [rateBusy, setRateBusy] = useState(false);
  const [rateStatus, setRateStatus] = useState('');

  // Quick period creation
  const [periodName, setPeriodName] = useState('');
  const [periodStart, setPeriodStart] = useState(`${todayStr().slice(0, 7)}-01`);
  const [periodEnd, setPeriodEnd] = useState(todayStr());
  const [periodBusy, setPeriodBusy] = useState(false);

  useEffect(() => {
    setForm({
      base_currency_code: settings.base_currency_code,
      currency_symbol: settings.currency_symbol,
      fx_rate_display_mode: settings.fx_rate_display_mode,
      require_treasury_rate: settings.require_treasury_rate,
    });
    setRateDirection(settings.fx_rate_display_mode);
    setRateCurrency((cur) =>
      cur === settings.base_currency_code
        ? SUPPORTED_CURRENCIES.find((c) => c.code !== settings.base_currency_code)?.code || 'ZWG'
        : cur
    );
  }, [settings]);

  const handleCurrencyChange = (code: string) => {
    setForm((cur) => ({
      ...cur,
      base_currency_code: code,
      currency_symbol: getCurrencySymbol(code),
    }));
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/accounting/settings', {
        method: 'PUT',
        json: form,
      });
      await onRefresh();
      onToast('success', `Accounting settings saved. Reporting currency is now ${form.base_currency_code} (${form.currency_symbol}).`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save accounting settings.');
    } finally {
      setSaving(false);
    }
  };

  const fetchRbz = async () => {
    setRateBusy(true);
    setRateStatus('');
    try {
      const res = await fetch('/api/accounting/exchange-rates/lookup', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ rate_date: rateDate, transaction_currency: rateCurrency }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRateStatus(data?.error || 'RBZ lookup unavailable — enter the published rate manually.');
        return;
      }
      setRateValue(
        rateDirection === 'direct'
          ? String(data.rate)
          : String(Number((1 / Number(data.rate)).toFixed(6)))
      );
      setRateStatus(
        `${data.cached ? 'Stored in Treasury' : 'Fetched from RBZ & stored in Treasury'}: 1 ${rateCurrency} = ${Number(data.rate).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${settings.base_currency_code}`
      );
      await onRefresh();
    } catch (err) {
      setRateStatus(err instanceof Error ? err.message : 'RBZ lookup failed.');
    } finally {
      setRateBusy(false);
    }
  };

  const saveDailyRate = async (e: React.FormEvent) => {
    e.preventDefault();
    const entered = Number(rateValue);
    if (!Number.isFinite(entered) || entered <= 0) {
      setRateStatus('Enter a valid positive exchange rate.');
      return;
    }
    const directRate = rateDirection === 'direct' ? entered : Number((1 / entered).toFixed(8));
    setRateBusy(true);
    try {
      await apiFetch('/api/accounting/exchange-rates', {
        method: 'POST',
        json: {
          rate_date: rateDate,
          transaction_currency: rateCurrency,
          rate: directRate,
          source: 'RBZ manual',
        },
      });
      setRateValue('');
      setRateStatus(`Saved ${rateDate} rate into Treasury: 1 ${rateCurrency} = ${directRate.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${settings.base_currency_code}.`);
      await onRefresh();
      onToast('success', 'Daily RBZ exchange rate saved to Treasury.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save exchange rate.');
    } finally {
      setRateBusy(false);
    }
  };

  const deleteRate = async (id: number) => {
    try {
      await apiFetch(`/api/accounting/exchange-rates/${id}`, { method: 'DELETE' });
      await onRefresh();
      onToast('success', 'Unused exchange rate removed from Treasury.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to delete rate.');
    }
  };

  const createPeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    setPeriodBusy(true);
    try {
      await apiFetch('/api/accounting/periods', {
        method: 'POST',
        json: { name: periodName, start_date: periodStart, end_date: periodEnd },
      });
      setPeriodName('');
      await onRefresh();
      onToast('success', 'Accounting period created.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to create accounting period.');
    } finally {
      setPeriodBusy(false);
    }
  };

  const togglePeriod = async (id: number, currentStatus: string) => {
    try {
      const action = currentStatus === 'Closed' ? 'reopen' : 'close';
      await apiFetch(`/api/accounting/periods/${id}/${action}`, { method: 'POST' });
      await onRefresh();
      onToast('success', `Accounting period ${action === 'close' ? 'closed' : 'reopened'}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update period status.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Reporting / Functional Currency Card */}
      <form
        onSubmit={saveSettings}
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#1E3552] dark:bg-[#0E1C2E]"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-[#172C47]">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Reporting Currency &amp; Multi-Currency Posting Controls
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-[#8DA6C4]">
              All daily RBZ exchange rates stored in Treasury and all financial statements relate directly to this functional / reporting currency.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold ${
              settings.currency_locked
                ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
            }`}
          >
            {settings.currency_locked ? (
              <>
                <Lock className="h-3.5 w-3.5" /> Locked ({settings.journal_count} journal{settings.journal_count === 1 ? '' : 's'} posted)
              </>
            ) : (
              <>
                <Unlock className="h-3.5 w-3.5" /> Unlocked (0 journals posted)
              </>
            )}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label className={labelCls}>Functional / Reporting Currency *</label>
            <select
              value={form.base_currency_code}
              onChange={(e) => handleCurrencyChange(e.target.value)}
              disabled={!isAdmin || settings.currency_locked}
              className={`${inputCls} disabled:opacity-60`}
              required
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} — {c.name} ({c.symbol})
                </option>
              ))}
            </select>
            {settings.currency_locked && (
              <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                To protect audit comparability, reporting currency cannot change after journals have been posted.
              </p>
            )}
          </div>

          <div>
            <label className={labelCls}>Currency Display Symbol</label>
            <input
              value={form.currency_symbol}
              onChange={(e) => setForm((cur) => ({ ...cur, currency_symbol: e.target.value }))}
              disabled={!isAdmin}
              maxLength={8}
              className={`${inputCls} font-mono disabled:opacity-60`}
              placeholder="$"
            />
          </div>

          <div>
            <label className={labelCls}>FX Quote Display Convention</label>
            <select
              value={form.fx_rate_display_mode}
              onChange={(e) =>
                setForm((cur) => ({
                  ...cur,
                  fx_rate_display_mode: e.target.value === 'inverse' ? 'inverse' : 'direct',
                }))
              }
              disabled={!isAdmin}
              className={`${inputCls} disabled:opacity-60`}
            >
              <option value="direct">Direct: 1 Foreign CCY = X {form.base_currency_code}</option>
              <option value="inverse">Inverse: 1 {form.base_currency_code} = X Foreign CCY</option>
            </select>
          </div>
        </div>

        <label className="mt-4 flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200">
          <input
            type="checkbox"
            checked={form.require_treasury_rate}
            onChange={(e) => setForm((cur) => ({ ...cur, require_treasury_rate: e.target.checked }))}
            disabled={!isAdmin}
          />
          <span>
            <strong>Require Treasury Daily Rate on Foreign-Currency Posting</strong> — every foreign-currency GL journal must match a verified daily RBZ rate archived in Treasury for its posting date.
          </span>
        </label>

        {isAdmin && (
          <div className="mt-4 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" /> {saving ? 'Saving…' : 'Save Accounting Settings'}
            </button>
          </div>
        )}
      </form>

      {/* Daily RBZ Rates Manager (Synced with Treasury) */}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#1E3552] dark:bg-[#0E1C2E]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ArrowLeftRight className="h-4 w-4 text-blue-600 dark:text-[#60A5FA]" />
              Daily RBZ Exchange Rates (Shared with Treasury)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              All rates stored here relate to <strong className="font-mono">{settings.base_currency_code}</strong> and are automatically picked when posting multi-date GL journals.
            </p>
          </div>
          <a
            href={RBZ_PORTAL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 dark:border-[#1E3552] dark:text-[#60A5FA]"
          >
            Open RBZ Exchange Rates Portal <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>

        <form onSubmit={saveDailyRate} className="grid grid-cols-1 items-end gap-3 rounded-lg border border-slate-100 bg-slate-50/70 p-3 dark:border-[#172C47] dark:bg-[#09131F]/60 md:grid-cols-12">
          <div className="md:col-span-2">
            <label className={labelCls}>Date</label>
            <input type="date" required value={rateDate} onChange={(e) => setRateDate(e.target.value)} className={inputCls} />
          </div>
          <div className="md:col-span-3">
            <label className={labelCls}>Currency</label>
            <select required value={rateCurrency} onChange={(e) => setRateCurrency(e.target.value)} className={inputCls}>
              {SUPPORTED_CURRENCIES.filter((c) => c.code !== settings.base_currency_code).map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className={labelCls}>Quote Format</label>
            <select
              value={rateDirection}
              onChange={(e) => setRateDirection(e.target.value === 'inverse' ? 'inverse' : 'direct')}
              className={inputCls}
            >
              <option value="direct">1 {rateCurrency} = ? {settings.base_currency_code}</option>
              <option value="inverse">1 {settings.base_currency_code} = ? {rateCurrency}</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <label className={labelCls}>Rate Value</label>
            <input
              type="number"
              required
              min="0.00000001"
              step="any"
              value={rateValue}
              onChange={(e) => setRateValue(e.target.value)}
              className={`${inputCls} font-mono`}
              placeholder="0.0000"
            />
          </div>
          <div className="flex gap-2 md:col-span-3">
            <button
              type="button"
              onClick={fetchRbz}
              disabled={rateBusy}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-[#1E3552] dark:bg-[#0E1C2E] dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${rateBusy ? 'animate-spin' : ''}`} /> Fetch RBZ
            </button>
            {canEdit && (
              <button
                type="submit"
                disabled={rateBusy || !rateValue}
                className="flex-1 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                Save Rate
              </button>
            )}
          </div>
          {rateStatus && <p className="md:col-span-12 text-xs text-slate-600 dark:text-slate-300">{rateStatus}</p>}
        </form>

        <DataTable<StoredExchangeRate>
          rowKey={(r) => r.id}
          rows={exchangeRates}
          searchPlaceholder="Filter by date or currency..."
          exportName="daily_rbz_exchange_rates"
          columns={[
            { key: 'rate_date', label: 'Rate Date' },
            { key: 'base_currency', label: 'Reporting CCY', render: (r) => <span className="font-mono font-semibold">{r.base_currency}</span> },
            { key: 'transaction_currency', label: 'Txn CCY', render: (r) => <span className="font-mono font-semibold">{r.transaction_currency}</span> },
            {
              key: 'rate',
              label: `Direct (1 Txn → ${settings.base_currency_code})`,
              align: 'right',
              render: (r) => <span className="font-mono">{Number(r.rate).toLocaleString(undefined, { maximumFractionDigits: 8 })}</span>,
            },
            {
              key: 'inverse',
              label: `Inverse (1 ${settings.base_currency_code} → Txn)`,
              align: 'right',
              render: (r) => (
                <span className="font-mono text-slate-500">
                  {(1 / Number(r.rate)).toLocaleString(undefined, { maximumFractionDigits: 6 })}
                </span>
              ),
            },
            { key: 'source', label: 'Source', render: (r) => <StatusBadge status={r.source} /> },
            { key: 'recorded_at', label: 'Stored At', render: (r) => String(r.recorded_at || '').replace('T', ' ').slice(0, 16) },
          ]}
          renderActions={
            canDelete
              ? (r) => (
                  <button
                    type="button"
                    onClick={() => deleteRate(r.id)}
                    className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    title="Delete unused rate"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )
              : undefined
          }
          emptyText="No daily RBZ rates stored yet. Record rates above or directly from the GL Posting Workbench."
        />
      </div>

      {/* Accounting Periods Control */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#1E3552] dark:bg-[#0E1C2E]">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Accounting Periods &amp; Posting Locks</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Close completed periods to prevent backdated GL postings. Closed periods block both Single Voucher and Multi-Date Batch journals.
          </p>
        </div>

        {isAdmin && (
          <form onSubmit={createPeriod} className="grid grid-cols-1 items-end gap-3 md:grid-cols-4">
            <div>
              <label className={labelCls}>Period Name *</label>
              <input
                required
                value={periodName}
                onChange={(e) => setPeriodName(e.target.value)}
                className={inputCls}
                placeholder="e.g. Jan 2027"
              />
            </div>
            <div>
              <label className={labelCls}>Start Date *</label>
              <input type="date" required value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>End Date *</label>
              <input type="date" required value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} className={inputCls} />
            </div>
            <button
              type="submit"
              disabled={periodBusy}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" /> Create Period
            </button>
          </form>
        )}

        <DataTable<any>
          rowKey={(p) => p.id}
          rows={accountingPeriods}
          columns={[
            { key: 'name', label: 'Period' },
            { key: 'start_date', label: 'From' },
            { key: 'end_date', label: 'To' },
            { key: 'status', label: 'Status', render: (p) => <StatusBadge status={p.status} /> },
          ]}
          renderActions={
            isAdmin
              ? (p) => (
                  <button
                    type="button"
                    onClick={() => togglePeriod(p.id, p.status)}
                    className={`rounded px-2.5 py-1 text-xs font-semibold ${
                      p.status === 'Closed'
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                    }`}
                  >
                    {p.status === 'Closed' ? 'Reopen' : 'Close'}
                  </button>
                )
              : undefined
          }
          emptyText="No accounting periods configured yet."
        />
      </div>
    </div>
  );
}
