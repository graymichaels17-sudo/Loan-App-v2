import React, { useEffect, useState } from 'react';
import {
  RefreshCw,
  Database,
  ArrowUpRight,
  PiggyBank,
  Building2,
  ShieldCheck,
  Landmark,
  BookOpen,
} from 'lucide-react';
import { apiFetch, fmtMoney, getActiveCurrency, NavIntent, todayStr } from '../lib/api';
import { DataTable, StatusBadge } from '../components/ui/Common';
import { TrendChart, TrendPoint } from '../components/ui/TrendChart';

interface DashboardData {
  summary: {
    active_loans: number;
    active_clients: number;
    gross_outstanding_principal: number;
    portfolio_at_risk: number;
    par_ratio_pct: number;
    bad_debts_written_off: number;
    bad_debts_recovered: number;
    pending_approval: number;
  };
  cash_balance: number;
  borrowings_balance: number;
  savings_summary?: {
    total_accounts: number;
    active_accounts: number;
    total_deposits: number;
    total_interest_paid: number;
  };
  assets_summary?: {
    total_assets: number;
    active_assets: number;
    total_cost: number;
    total_accumulated_depreciation: number;
    total_net_book_value: number;
  };
  collateral_summary?: {
    total_items: number;
    held_items: number;
    total_held_value: number;
    total_pledged_exposure: number;
  };
  financial_ratios?: {
    capital_to_assets_pct: number | null;
    loan_to_deposit_pct: number | null;
    operating_expense_ratio_pct: number | null;
    net_margin_pct: number | null;
    collateral_coverage_pct: number | null;
  };
  treasury_accounts?: Array<{
    code: string;
    name: string;
    balance: number;
  }>;
  is_empty_dataset?: boolean;
  locations: Array<{
    location: string;
    active_clients: number;
    active_loans: number;
    outstanding_principal: number;
    par_amount: number;
    par_ratio: number;
  }>;
  aging: Array<{ bucket: string; count: number; amount: number }>;
  top_arrears: Array<{
    loan_id: number;
    loan_no: string;
    client_no: string;
    client_name: string;
    phone: string;
    location: string;
    max_days_overdue: number;
    amount_overdue: number;
    outstanding_balance: number;
    aging_bucket: string;
  }>;
  trends: TrendPoint[];
}

export function DashboardView({
  company,
  onToast,
  onNavigate,
}: {
  company?: Record<string, string>;
  onToast: (t: 'success' | 'error' | 'info', m: string) => void;
  onNavigate?: (target: string | NavIntent) => void;
}) {
  const activeCurrency = getActiveCurrency();
  const baseCurrency = (company?.base_currency_code || activeCurrency.code || 'USD').toUpperCase();
  const currencySymbol = company?.currency_symbol || activeCurrency.symbol || '$';
  const fmtBase = (cents: number | null | undefined) => fmtMoney(cents, currencySymbol);

  const [asOf, setAsOf] = useState(todayStr());
  const [data, setData] = useState<DashboardData | null>(null);
  const [fxSummary, setFxSummary] = useState<{ count: number; latestDate: string | null; currencies: string[] }>({
    count: 0,
    latestDate: null,
    currencies: [],
  });
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);

  const load = async (dt = asOf) => {
    setLoading(true);
    try {
      const [res, fxRes] = await Promise.all([
        apiFetch<DashboardData>(`/api/dashboard?as_of=${encodeURIComponent(dt)}`),
        apiFetch<{ rates?: Array<{ rate_date: string; transaction_currency: string }> }>('/api/treasury/exchange-rates').catch(() => null),
      ]);
      setData(res);
      if (fxRes?.rates) {
        const sortedDates = fxRes.rates.map((r) => r.rate_date).filter(Boolean).sort().reverse();
        const currencies = Array.from(new Set<string>(fxRes.rates.map((r) => String(r.transaction_currency || '')).filter(Boolean)));
        setFxSummary({
          count: fxRes.rates.length,
          latestDate: sortedDates[0] || null,
          currencies,
        });
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(asOf);
  }, []);

  const handleSeedDemo = async () => {
    setSeeding(true);
    try {
      const res = await apiFetch<{ seeded?: boolean; message: string }>('/api/system/seed-demo', {
        method: 'POST',
      });
      onToast('success', res.message || 'Sample dataset loaded across all financial modules.');
      await load(asOf);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load sample dataset.');
    } finally {
      setSeeding(false);
    }
  };

  const s = data?.summary;
  const sav = data?.savings_summary;
  const ast = data?.assets_summary;
  const col = data?.collateral_summary;
  const ratios = data?.financial_ratios;

  const kpis: Array<{
    label: string;
    value: string;
    sub: string;
    valCls: string;
    target?: string | NavIntent;
  }> = [
    {
      label: 'Active Loans',
      value: s ? String(s.active_loans) : '0',
      sub: `${s?.pending_approval ?? 0} pending approval`,
      valCls: 'text-slate-900 dark:text-white',
      target: s?.pending_approval ? { page: 'loans', tab: 'approvals' } : 'loans',
    },
    {
      label: 'Active Clients',
      value: s ? String(s.active_clients) : '0',
      sub: `${data?.locations?.length ?? 0} active branches`,
      valCls: 'text-slate-900 dark:text-white',
      target: 'clients',
    },
    {
      label: 'Gross Principal',
      value: fmtBase(s?.gross_outstanding_principal),
      sub: 'Loan receivable book',
      valCls: 'text-blue-600 dark:text-blue-400',
      target: 'loans',
    },
    {
      label: 'Portfolio At Risk',
      value: fmtBase(s?.portfolio_at_risk),
      sub: `${(s?.par_ratio_pct ?? 0).toFixed(2)}% PAR ratio`,
      valCls: (s?.par_ratio_pct ?? 0) > 5 ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400',
      target: 'reports',
    },
    {
      label: 'Total Liquidity',
      value: fmtBase(data?.cash_balance),
      sub: `${data?.treasury_accounts?.length ?? 0} cash & bank accounts`,
      valCls: 'text-emerald-600 dark:text-emerald-400',
      target: 'treasury',
    },
    {
      label: 'Bad Debt Recovery',
      value: fmtBase(s?.bad_debts_recovered),
      sub: `Written off: ${fmtBase(s?.bad_debts_written_off)}`,
      valCls: 'text-slate-900 dark:text-white',
      target: 'bad_debts',
    },
  ];

  const moduleCards = [
    {
      title: 'Client Savings Deposits',
      metric: fmtBase(sav?.total_deposits),
      meta: `${sav?.active_accounts ?? 0} active deposit accounts`,
      nav: 'savings',
      icon: PiggyBank,
      accent: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      title: 'Fixed Assets (NBV)',
      metric: fmtBase(ast?.total_net_book_value),
      meta: `${ast?.active_assets ?? 0} active assets · Cost ${fmtBase(ast?.total_cost)}`,
      nav: 'assets',
      icon: Building2,
      accent: 'text-blue-600 dark:text-blue-400',
    },
    {
      title: 'Collateral Coverage',
      metric: fmtBase(col?.total_held_value),
      meta: `${col?.held_items ?? 0} pledged items · Exposure ${fmtBase(col?.total_pledged_exposure)}`,
      nav: 'collateral',
      icon: ShieldCheck,
      accent: 'text-amber-600 dark:text-amber-400',
    },
    {
      title: 'Wholesale Funding',
      metric: fmtBase(data?.borrowings_balance),
      meta: 'External debt & credit facilities',
      nav: 'treasury',
      icon: Landmark,
      accent: 'text-slate-900 dark:text-white',
    },
  ];

  const ratioItems = [
    {
      label: 'Capital-to-Assets',
      val: ratios?.capital_to_assets_pct,
      hint: 'Equity / Total Assets',
      statusCls:
        ratios?.capital_to_assets_pct != null && ratios.capital_to_assets_pct >= 12
          ? 'text-emerald-600 dark:text-emerald-400'
          : 'text-slate-900 dark:text-white',
    },
    {
      label: 'Loan-to-Deposit',
      val: ratios?.loan_to_deposit_pct,
      hint: 'Gross Loans / Member Savings',
      statusCls: 'text-blue-600 dark:text-blue-400',
    },
    {
      label: 'Operating Expense Ratio',
      val: ratios?.operating_expense_ratio_pct,
      hint: 'OpEx / Gross Portfolio',
      statusCls: 'text-slate-900 dark:text-white',
    },
    {
      label: 'Net Profit Margin',
      val: ratios?.net_margin_pct,
      hint: 'YTD Net Income / Income',
      statusCls:
        ratios?.net_margin_pct != null && ratios.net_margin_pct < 0
          ? 'text-rose-600 dark:text-rose-400'
          : 'text-emerald-600 dark:text-emerald-400',
    },
    {
      label: 'Collateral Coverage Ratio',
      val: ratios?.collateral_coverage_pct,
      hint: 'Appraised Security / Exposure',
      statusCls: 'text-amber-600 dark:text-amber-400',
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Executive Dashboard
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Portfolio health, financial ratios, liquidity, deposits &amp; branch performance in {baseCurrency}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-medium text-slate-600 dark:text-slate-400">As of:</label>
          <input
            type="date"
            value={asOf}
            onChange={(e) => {
              setAsOf(e.target.value);
              load(e.target.value);
            }}
            className="px-3 py-1.5 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white"
          />
          <button
            onClick={() => load(asOf)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Reporting Currency & Treasury FX Summary Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
          <span>
            Reporting currency:{' '}
            <strong className="font-mono text-slate-900 dark:text-white">{baseCurrency}</strong>
            <span className="ml-1 text-slate-400">({currencySymbol.trim()})</span>
          </span>
          <span className="hidden sm:inline text-slate-300 dark:text-slate-700">|</span>
          <span>
            Treasury FX rates:{' '}
            <strong className="font-mono text-slate-900 dark:text-white">{fxSummary.count}</strong>
            {fxSummary.latestDate ? (
              <span className="ml-1 text-slate-400">
                (latest {fxSummary.latestDate}{fxSummary.currencies.length ? ` · ${fxSummary.currencies.slice(0, 4).join(', ')}` : ''})
              </span>
            ) : (
              <span className="ml-1 text-amber-600 dark:text-amber-400">(none recorded yet)</span>
            )}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate?.({ page: 'accounting', tab: 'journal' })}
            className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400 hover:underline"
          >
            <BookOpen className="w-3.5 h-3.5" /> GL Workbench
          </button>
          <button
            type="button"
            onClick={() => onNavigate?.({ page: 'accounting', tab: 'settings' })}
            className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 hover:underline"
          >
            Accounting Settings <ArrowUpRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Empty Dataset Quick-Seed Banner */}
      {data?.is_empty_dataset && (
        <div className="bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800/60 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Database className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                Workspace is currently empty
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Load a balanced institutional sample dataset (clients, loans, savings accounts, treasury banks, fixed assets, collateral &amp; GL postings) to explore every module immediately.
              </p>
            </div>
          </div>
          <button
            onClick={handleSeedDemo}
            disabled={seeding}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {seeding ? 'Seeding Dataset...' : 'Load Sample Dataset'}
          </button>
        </div>
      )}

      {/* Primary Portfolio KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {kpis.map((k) => (
          <button
            key={k.label}
            type="button"
            onClick={() => k.target && onNavigate?.(k.target)}
            className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-500/60 rounded-xl p-4 transition-colors"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              {k.label}
            </div>
            <div className={`text-xl font-bold font-mono tabular-nums mt-1 ${k.valCls}`}>
              {k.value}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">
              {k.sub}
            </div>
          </button>
        ))}
      </div>

      {/* Institutional Balance & Treasury Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {moduleCards.map((c) => {
          const Icon = c.icon;
          return (
            <button
              key={c.title}
              type="button"
              onClick={() => onNavigate?.(c.nav)}
              className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-500/60 rounded-xl p-4 transition-colors group"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Icon className="w-3.5 h-3.5" />
                  {c.title}
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-500 transition-colors" />
              </div>
              <div className={`text-lg font-bold font-mono tabular-nums mt-1.5 ${c.accent}`}>
                {c.metric}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">
                {c.meta}
              </div>
            </button>
          );
        })}
      </div>

      {/* Institutional Health Ratios */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Institutional Health &amp; Prudential Ratios
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Live balance-sheet, liquidity, efficiency, and coverage ratios as of {asOf}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate?.({ page: 'accounting', tab: 'financials' })}
            className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
          >
            Financial Statements <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {ratioItems.map((r) => (
            <div
              key={r.label}
              className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800"
            >
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {r.label}
              </div>
              <div className={`text-lg font-bold font-mono tabular-nums mt-1 ${r.statusCls}`}>
                {r.val !== null && r.val !== undefined ? `${r.val.toFixed(1)}%` : 'N/A'}
              </div>
              <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 truncate">
                {r.hint}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Trend Chart + Aging Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <TrendChart data={data?.trends || []} currencySymbol={currencySymbol} />
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Overdue Aging Breakdown
            </h3>
            <button
              type="button"
              onClick={() => onNavigate?.('collections')}
              className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
            >
              Collections →
            </button>
          </div>
          <div className="flex-1">
            <DataTable<any>
              rowKey={(r) => r.bucket}
              rows={data?.aging || []}
              columns={[
                { key: 'bucket', label: 'Bucket' },
                { key: 'count', label: 'Loans', align: 'right' },
                {
                  key: 'amount',
                  label: `Overdue (${baseCurrency})`,
                  align: 'right',
                  render: (r) => fmtBase(r.amount),
                },
              ]}
            />
          </div>
        </div>
      </div>

      {/* Location Performance + Top Arrears */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Location / Branch Performance
            </h3>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {baseCurrency} principal &amp; PAR ratio
            </span>
          </div>
          {(data?.locations || []).length > 0 && (() => {
            const maxBranch = Math.max(
              1,
              ...(data?.locations || []).map((l) => Number(l.outstanding_principal || 0))
            );
            return (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2.5">
                {(data?.locations || []).slice(0, 6).map((loc) => {
                  const pct = Math.max(2, Math.round(((loc.outstanding_principal || 0) / maxBranch) * 100));
                  const highRisk = (loc.par_ratio || 0) > 5;
                  return (
                    <div key={loc.location} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {loc.location}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0 ml-2">
                          {fmtBase(loc.outstanding_principal)} ·{' '}
                          <span className={highRisk ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-emerald-600 dark:text-emerald-400'}>
                            {loc.par_ratio.toFixed(1)}% PAR
                          </span>
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${highRisk ? 'bg-rose-500' : 'bg-blue-600 dark:bg-blue-500'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
          <DataTable<any>
            rowKey={(r) => r.location}
            rows={data?.locations || []}
            exportName="location_performance"
            columns={[
              { key: 'location', label: 'Location' },
              { key: 'active_clients', label: 'Clients', align: 'right' },
              { key: 'active_loans', label: 'Loans', align: 'right' },
              {
                key: 'outstanding_principal',
                label: 'Outstanding',
                align: 'right',
                render: (r) => fmtBase(r.outstanding_principal),
                csvValue: (r) => (r.outstanding_principal / 100).toFixed(2),
              },
              {
                key: 'par_amount',
                label: `PAR (${baseCurrency})`,
                align: 'right',
                render: (r) => fmtBase(r.par_amount),
                csvValue: (r) => (r.par_amount / 100).toFixed(2),
              },
              {
                key: 'par_ratio',
                label: 'PAR %',
                align: 'right',
                render: (r) => `${r.par_ratio.toFixed(1)}%`,
              },
            ]}
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Top Arrears Accounts
            </h3>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Click row to open loan statement
            </span>
          </div>
          <DataTable<any>
            rowKey={(r) => r.loan_id}
            rows={data?.top_arrears || []}
            exportName="top_arrears"
            onRowClick={(r) =>
              onNavigate?.({ page: 'loans', tab: 'statement', entityId: r.loan_id })
            }
            columns={[
              { key: 'loan_no', label: 'Loan #' },
              { key: 'client_name', label: 'Client' },
              { key: 'location', label: 'Location' },
              { key: 'max_days_overdue', label: 'Days', align: 'right' },
              {
                key: 'aging_bucket',
                label: 'Bucket',
                render: (r) => <StatusBadge status={r.aging_bucket} />,
              },
              {
                key: 'amount_overdue',
                label: 'Overdue',
                align: 'right',
                render: (r) => (
                  <span className="text-rose-600 dark:text-rose-400">
                    {fmtBase(r.amount_overdue)}
                  </span>
                ),
                csvValue: (r) => (r.amount_overdue / 100).toFixed(2),
              },
            ]}
          />
        </div>
      </div>
    </div>
  );
}
