import React, { useEffect, useState } from 'react';
import { Vault, ArrowLeftRight, CheckCheck, Plus, Landmark, DollarSign, RefreshCw, ExternalLink, Trash2 } from 'lucide-react';
import { apiFetch, canPerm, fmtMoney, PermissionMatrix, todayStr, User } from '../lib/api';
import { SUPPORTED_CURRENCIES } from '../lib/currencies';

const RBZ_PORTAL_URL = 'https://www.rbz.co.zw/index.php/research/markets/exchange-rates';
import {
  DataTable,
  Modal,
  MoneyInput,
  SkeletonRows,
  StatusBadge,
  TabBar,
  inputCls,
  labelCls,
} from '../components/ui/Common';

export function TreasuryView({
  user,
  perms,
  onToast,
}: {
  user: User;
  perms: PermissionMatrix;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const canEdit = canPerm(perms, user.role, 'Treasury', 'edit');
  const canDelete = canPerm(perms, user.role, 'Treasury', 'delete');
  const canManagePaymentLinks = canPerm(perms, user.role, 'Loans', 'edit');

  const [tab, setTab] = useState('accounts');
  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [statements, setStatements] = useState<any[]>([]);
  const [facilities, setFacilities] = useState<any[]>([]);
  const [fundingTxs, setFundingTxs] = useState<any[]>([]);
  const [exchangeRates, setExchangeRates] = useState<any[]>([]);
  const [baseCurrency, setBaseCurrency] = useState('USD');
  const [rateDate, setRateDate] = useState(todayStr());
  const [rateCurrency, setRateCurrency] = useState('ZAR');
  const [rateValue, setRateValue] = useState('');
  const [rateQuoteMode, setRateQuoteMode] = useState<'direct' | 'inverse'>('direct');
  const [rateStatus, setRateStatus] = useState('');
  const [rateBusy, setRateBusy] = useState(false);
  const [paymentLinks, setPaymentLinks] = useState<any[]>([]);
  const [activeLoans, setActiveLoans] = useState<any[]>([]);
  const [linkModal, setLinkModal] = useState(false);
  const [linkForm, setLinkForm] = useState({
    loan_id: '',
    amount: '',
    expires_at: todayStr(),
  });

  const [transferModal, setTransferModal] = useState(false);
  const [transferForm, setTransferForm] = useState({
    from_account: '1010',
    to_account: '1000',
    amount: '',
    transfer_date: todayStr(),
    reference: '',
    description: '',
  });

  const [stmtModal, setStmtModal] = useState(false);
  const [stmtForm, setStmtForm] = useState({
    account_code: '1010',
    tx_date: todayStr(),
    description: '',
    reference: '',
    amount: '',
    direction: 'inflow',
  });

  const [facModal, setFacModal] = useState(false);
  const [facForm, setFacForm] = useState({
    lender_name: '',
    facility_type: 'Credit Line',
    committed_amount: '',
    initial_drawdown: '0.00',
    interest_rate: '8.5',
    start_date: todayStr(),
    maturity_date: '',
    target_account_code: '1010',
    notes: '',
  });

  const [drawTarget, setDrawTarget] = useState<any>(null);
  const [drawAmt, setDrawAmt] = useState('');
  const [repayTarget, setRepayTarget] = useState<any>(null);
  const [repayForm, setRepayForm] = useState({
    principal_amount: '',
    interest_amount: '0.00',
    tx_date: todayStr(),
    reference: '',
  });

  const loadAll = async () => {
    setLoading(true);
    try {
      const [res, rateRes, loanRes] = await Promise.all([
        apiFetch<{
          accounts: any[];
          statements: any[];
          facilities: any[];
          funding_transactions: any[];
          payment_links?: any[];
        }>('/api/treasury/overview'),
        apiFetch<{ base_currency: string; rates: any[] }>('/api/treasury/exchange-rates'),
        apiFetch<any[]>('/api/loans?status=Active'),
      ]);
      setAccounts(res.accounts || []);
      setStatements(res.statements || []);
      setFacilities(res.facilities || []);
      setFundingTxs(res.funding_transactions || []);
      setPaymentLinks(res.payment_links || []);
      setBaseCurrency(rateRes.base_currency || 'USD');
      setRateCurrency((current) => current === rateRes.base_currency
        ? SUPPORTED_CURRENCIES.find((currency) => currency.code !== rateRes.base_currency)?.code || ''
        : current);
      setExchangeRates(rateRes.rates || []);
      setActiveLoans(loanRes || []);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load treasury module');
    } finally {
      setLoading(false);
    }
  };

  const fetchRbzRate = async () => {
    setRateBusy(true);
    setRateStatus('');
    try {
      const rate = await apiFetch<any>('/api/treasury/exchange-rates/lookup', {
        method: 'POST',
        json: { rate_date: rateDate, transaction_currency: rateCurrency },
      });
      setRateValue(String(rate.rate));
      setRateStatus(`${rate.cached ? 'Saved' : 'RBZ'} rate: ${rate.rate} ${baseCurrency} per 1 ${rateCurrency}.`);
      const result = await apiFetch<{ rates: any[] }>('/api/treasury/exchange-rates');
      setExchangeRates(result.rates || []);
    } catch (error) {
      setRateStatus(error instanceof Error ? error.message : 'RBZ rate lookup failed.');
    } finally {
      setRateBusy(false);
    }
  };

  const recordManualRate = async (event: React.FormEvent) => {
    event.preventDefault();
    const numeric = Number(rateValue);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      onToast('error', 'Enter a valid positive exchange rate.');
      return;
    }
    const storedDirectRate = rateQuoteMode === 'inverse' ? 1 / numeric : numeric;
    setRateBusy(true);
    try {
      const rate = await apiFetch<any>('/api/treasury/exchange-rates', {
        method: 'POST',
        json: {
          rate_date: rateDate,
          transaction_currency: rateCurrency,
          rate: Number(storedDirectRate.toFixed(8)),
          source: 'RBZ manual',
        },
      });
      setRateValue(rateQuoteMode === 'inverse' ? String(Number((1 / rate.rate).toFixed(6))) : String(rate.rate));
      setRateStatus(`Recorded verified rate: ${rate.rate} ${baseCurrency} per 1 ${rateCurrency} (1 ${baseCurrency} = ${(1 / rate.rate).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${rateCurrency}).`);
      const result = await apiFetch<{ rates: any[] }>('/api/treasury/exchange-rates');
      setExchangeRates(result.rates || []);
      onToast('success', 'Exchange rate saved for Treasury and GL journal posting.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to record the exchange rate.';
      setRateStatus(message);
      onToast('error', message);
    } finally {
      setRateBusy(false);
    }
  };

  const handleDeleteRate = async (rate: any) => {
    try {
      await apiFetch(`/api/treasury/exchange-rates/${rate.id}`, { method: 'DELETE' });
      setExchangeRates((current) => current.filter((item) => item.id !== rate.id));
      onToast('success', `Deleted rate for ${rate.transaction_currency} on ${rate.rate_date}.`);
    } catch (error) {
      onToast('error', error instanceof Error ? error.message : 'Unable to delete exchange rate.');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/treasury/transfer', { method: 'POST', json: transferForm });
      setTransferModal(false);
      setTransferForm({
        from_account: '1010',
        to_account: '1000',
        amount: '',
        transfer_date: todayStr(),
        reference: '',
        description: '',
      });
      onToast('success', 'Internal treasury transfer posted to general ledger.');
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Transfer failed');
    }
  };

  const handleAddStatement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/treasury/statements', { method: 'POST', json: stmtForm });
      setStmtModal(false);
      setStmtForm({
        account_code: '1010',
        tx_date: todayStr(),
        description: '',
        reference: '',
        amount: '',
        direction: 'inflow',
      });
      onToast('success', 'Bank statement line added.');
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add statement line');
    }
  };

  const handleAutoReconcile = async () => {
    try {
      const res = await apiFetch<{ matched_count: number }>('/api/treasury/statements/auto-reconcile', {
        method: 'POST',
        json: {},
      });
      onToast('success', `Matched ${res.matched_count} statement lines against GL entries.`);
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Auto-reconciliation failed');
    }
  };

  const handleCreatePaymentLink = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const link = await apiFetch<any>('/api/payment-links', {
        method: 'POST',
        json: { ...linkForm, loan_id: Number(linkForm.loan_id) },
      });
      setLinkModal(false);
      setLinkForm({ loan_id: '', amount: '', expires_at: todayStr() });
      onToast('success', `Payment link ${link.reference} created.`);
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to create payment link');
    }
  };

  const handleCancelPaymentLink = async (id: number) => {
    try {
      await apiFetch(`/api/payment-links/${id}/cancel`, { method: 'POST' });
      onToast('success', 'Payment link cancelled.');
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to cancel payment link');
    }
  };

  const handleCreateFacility = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/treasury/facilities', { method: 'POST', json: facForm });
      setFacModal(false);
      setFacForm({
        lender_name: '',
        facility_type: 'Credit Line',
        committed_amount: '',
        initial_drawdown: '0.00',
        interest_rate: '8.5',
        start_date: todayStr(),
        maturity_date: '',
        target_account_code: '1010',
        notes: '',
      });
      onToast('success', 'Funding facility created.');
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to create facility');
    }
  };

  const handleDrawdown = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!drawTarget) return;
    try {
      await apiFetch(`/api/treasury/facilities/${drawTarget.id}/drawdown`, {
        method: 'POST',
        json: { amount: drawAmt },
      });
      setDrawTarget(null);
      setDrawAmt('');
      onToast('success', 'Drawdown posted to treasury account.');
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Drawdown failed');
    }
  };

  const handleRepayFacility = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayTarget) return;
    try {
      await apiFetch(`/api/treasury/facilities/${repayTarget.id}/repay`, {
        method: 'POST',
        json: repayForm,
      });
      setRepayTarget(null);
      onToast('success', 'Debt service payment posted.');
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Repayment failed');
    }
  };

  const totalLiquidity = accounts.reduce((s, a) => s + a.balance, 0);
  const totalDebt = facilities
    .filter((f) => f.facility_type !== 'Equity Injection')
    .reduce((s, f) => s + f.outstanding_principal, 0);
  const unreconciledCount = statements.filter((s) => !s.reconciled).length;
  const formatTreasuryMoney = (cents: number) => fmtMoney(cents, `${baseCurrency} `);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Vault className="w-5 h-5 text-blue-600 dark:text-[#38BDF8]" /> Treasury, Bank Reconciliation &amp; Funding
          </h1>
          <p className="text-xs text-slate-500 dark:text-[#8DA6C4] mt-0.5">
            Multi-account liquidity management, inter-account transfers, bank statement matching, and wholesale funding lines
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {canManagePaymentLinks && (
              <button
                onClick={() => setLinkModal(true)}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" /> Create Payment Link
              </button>
            )}
            <button
              onClick={() => setTransferModal(true)}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-white dark:bg-[#0E1C2E] border border-slate-300 dark:border-[#1E3552] text-slate-700 dark:text-[#E6EEF8] hover:bg-slate-50 dark:hover:bg-[#14263D] whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-blue-500" /> Internal Transfer
            </button>
            <button
              onClick={() => setFacModal(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> New Funding / Capital
            </button>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-[#8DA6C4]">Total Cash &amp; Bank Liquidity</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
            {formatTreasuryMoney(totalLiquidity)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-[#8DA6C4] mt-0.5">Across {accounts.length} treasury accounts</div>
        </div>
        <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-[#8DA6C4]">Wholesale Debt Outstanding (GL 2200)</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {formatTreasuryMoney(totalDebt)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-[#8DA6C4] mt-0.5">Active credit lines &amp; term loans</div>
        </div>
        <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-[#8DA6C4]">Unreconciled Bank Items</div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-1">
            {unreconciledCount}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-[#8DA6C4] mt-0.5">Pending GL match</div>
        </div>
      </div>

      <TabBar
        tabs={[
          { id: 'accounts', label: 'Cash & Bank Accounts' },
          { id: 'reconciliation', label: 'Bank Reconciliation', badge: unreconciledCount },
          { id: 'payment_links', label: 'Payment Links', badge: paymentLinks.filter((link) => link.status === 'Active').length },
          { id: 'facilities', label: 'Funding & Capital Facilities', badge: facilities.length },
          { id: 'exchange_rates', label: 'FX Rates' },
        ]}
        active={tab}
        onChange={setTab}
      />

      {loading ? (
        <SkeletonRows rows={4} />
      ) : (
        <>
          {tab === 'accounts' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {accounts.map((acc) => (
                <div
                  key={acc.code}
                  className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono font-bold text-blue-600 dark:text-[#38BDF8]">
                        GL {acc.code}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-[#8DA6C4] tabular-nums">
                        {acc.tx_count} entries
                      </span>
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white mt-1">{acc.name}</div>
                    <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-3">
                      {formatTreasuryMoney(acc.balance)}
                    </div>
                  </div>
                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-[#17304D] flex items-center justify-between text-xs text-slate-500 dark:text-[#8DA6C4]">
                    <span>Unreconciled: {acc.unreconciled_lines}</span>
                    {canEdit && (
                      <button
                        onClick={() => {
                          setTransferForm({ ...transferForm, from_account: acc.code });
                          setTransferModal(true);
                        }}
                        className="text-blue-600 dark:text-[#38BDF8] font-semibold hover:underline"
                      >
                        Transfer
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'reconciliation' && (
            <div className="space-y-3">
              {canEdit && (
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    onClick={() => setStmtModal(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-[#0E1C2E] border border-slate-300 dark:border-[#1E3552] text-slate-700 dark:text-[#E6EEF8]"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Statement Line
                  </button>
                  <button
                    onClick={handleAutoReconcile}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    <CheckCheck className="w-3.5 h-3.5" /> Auto-Match to GL
                  </button>
                </div>
              )}
              <DataTable<any>
                rows={statements}
                rowKey={(r) => r.id}
                searchPlaceholder="Search statement lines..."
                exportName="bank_reconciliation"
                columns={[
                  { key: 'tx_date', label: 'Bank Date' },
                  { key: 'account_code', label: 'GL Account' },
                  { key: 'description', label: 'Statement Description' },
                  { key: 'reference', label: 'Reference' },
                  { key: 'direction', label: 'Flow', render: (r) => <StatusBadge status={r.direction === 'inflow' ? 'Inflow' : 'Outflow'} /> },
                  {
                    key: 'amount',
                    label: 'Amount',
                    align: 'right',
                    render: (r) => formatTreasuryMoney(r.amount),
                    csvValue: (r) => (r.amount / 100).toFixed(2),
                  },
                  {
                    key: 'reconciled',
                    label: 'Status',
                    render: (r) => <StatusBadge status={r.reconciled ? 'Reconciled' : 'Unreconciled'} />,
                  },
                  {
                    key: 'matched_journal_entry_id',
                    label: 'Matched GL Entry',
                    render: (r) =>
                      r.matched_journal_entry_id
                        ? `JE-${r.matched_journal_entry_id} (${r.matched_reference || ''})`
                        : '-',
                  },
                ]}
              />
            </div>
          )}

          {tab === 'payment_links' && (
            <DataTable<any>
              rows={paymentLinks}
              rowKey={(row) => row.id}
              searchPlaceholder="Search payment links..."
              exportName="payment_links"
              columns={[
                { key: 'reference', label: 'Reference' },
                { key: 'loan_no', label: 'Loan #' },
                { key: 'client_name', label: 'Client' },
                {
                  key: 'amount',
                  label: 'Amount',
                  align: 'right',
                  render: (row) => formatTreasuryMoney(row.amount),
                  csvValue: (row) => (row.amount / 100).toFixed(2),
                },
                { key: 'expires_at', label: 'Expires' },
                {
                  key: 'status',
                  label: 'Status',
                  render: (row) => <StatusBadge status={row.status} />,
                },
                {
                  key: 'paid_at',
                  label: 'Paid',
                  render: (row) => row.paid_at ? row.paid_at.replace('T', ' ').slice(0, 16) : '-',
                },
              ]}
              actionsHeader="Action"
              renderActions={(row) =>
                row.status === 'Active' && canManagePaymentLinks ? (
                  <button
                    type="button"
                    onClick={() => handleCancelPaymentLink(row.id)}
                    className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline"
                  >
                    Cancel
                  </button>
                ) : null
              }
            />
          )}

          {tab === 'exchange_rates' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-200">
                Daily rates stored here are shared directly with the <strong>GL Posting Workbench</strong> and <strong>Month-End FX Revaluation</strong>.
                Current reporting currency: <strong>{baseCurrency}</strong> (change in Accounting → Accounting Settings when no journals are posted).
              </div>
              <form onSubmit={recordManualRate} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#1E3552] dark:bg-[#0E1C2E]">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Daily RBZ exchange rates</h3>
                    <p className="mt-1 text-xs text-slate-500">
                      Fetch the published rate for a date and currency, or record the verified RBZ quote directly into Treasury.
                    </p>
                  </div>
                  <a
                    href={RBZ_PORTAL_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-blue-600 hover:bg-slate-50 dark:border-slate-600 dark:text-sky-400 dark:hover:bg-[#14263D]"
                  >
                    Open RBZ Portal <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-12">
                  <div className="md:col-span-2">
                    <label className={labelCls}>Rate date</label>
                    <input type="date" required value={rateDate} onChange={(event) => {
                      setRateDate(event.target.value);
                      setRateValue('');
                      setRateStatus('');
                    }} className={inputCls} />
                  </div>
                  <div className="md:col-span-3">
                    <label className={labelCls}>Currency</label>
                    <select required value={rateCurrency} onChange={(event) => {
                      setRateCurrency(event.target.value);
                      setRateValue('');
                      setRateStatus('');
                    }} className={inputCls}>
                      {SUPPORTED_CURRENCIES.filter((currency) => currency.code !== baseCurrency).map((currency) => (
                        <option key={currency.code} value={currency.code}>{currency.code} — {currency.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <label className={labelCls}>Quote format</label>
                    <select
                      value={rateQuoteMode}
                      onChange={(event) => setRateQuoteMode(event.target.value as 'direct' | 'inverse')}
                      className={inputCls}
                    >
                      <option value="direct">{baseCurrency} per 1 {rateCurrency}</option>
                      <option value="inverse">{rateCurrency} per 1 {baseCurrency}</option>
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <label className={labelCls}>
                      Rate ({rateQuoteMode === 'direct' ? `${baseCurrency}/1 ${rateCurrency}` : `${rateCurrency}/1 ${baseCurrency}`})
                    </label>
                    <input required type="number" min="0.00000001" step="any" value={rateValue} onChange={(event) => setRateValue(event.target.value)} className={inputCls} />
                  </div>
                  <div className="flex gap-2 md:col-span-3">
                    <button type="button" onClick={fetchRbzRate} disabled={rateBusy} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50 dark:border-slate-600 dark:text-slate-200">
                      <RefreshCw className={`h-3.5 w-3.5 ${rateBusy ? 'animate-spin' : ''}`} /> Fetch RBZ
                    </button>
                    {canEdit && <button type="submit" disabled={rateBusy || !rateValue} className="flex-1 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Save rate</button>}
                  </div>
                </div>
                {rateValue && Number(rateValue) > 0 && (
                  <p className="mt-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Stored equivalent: 1 {rateCurrency} = {(rateQuoteMode === 'inverse' ? 1 / Number(rateValue) : Number(rateValue)).toLocaleString(undefined, { maximumFractionDigits: 8 })} {baseCurrency}
                    {' · '}
                    1 {baseCurrency} = {(rateQuoteMode === 'inverse' ? Number(rateValue) : 1 / Number(rateValue)).toLocaleString(undefined, { maximumFractionDigits: 6 })} {rateCurrency}
                  </p>
                )}
                {rateStatus && <p role="status" className="mt-2 text-xs text-slate-600 dark:text-slate-300">{rateStatus}</p>}
              </form>

              <DataTable<any>
                rowKey={(rate) => rate.id}
                rows={exchangeRates}
                searchPlaceholder="Search exchange rates..."
                exportName="treasury_exchange_rates"
                columns={[
                  { key: 'rate_date', label: 'Rate Date' },
                  { key: 'base_currency', label: 'Reporting Currency' },
                  { key: 'transaction_currency', label: 'Transaction Currency' },
                  {
                    key: 'rate',
                    label: `Rate (${baseCurrency} per 1 Txn)`,
                    align: 'right',
                    render: (rate) => Number(rate.rate).toLocaleString(undefined, { maximumFractionDigits: 8 }),
                  },
                  {
                    key: 'inverse_rate',
                    label: `Inverse (Txn per 1 ${baseCurrency})`,
                    align: 'right',
                    render: (rate) => Number(rate.rate) > 0 ? (1 / Number(rate.rate)).toLocaleString(undefined, { maximumFractionDigits: 6 }) : '—',
                  },
                  { key: 'source', label: 'Source' },
                  { key: 'recorded_at', label: 'Recorded At', render: (rate) => String(rate.recorded_at || '').replace('T', ' ').slice(0, 16) },
                  {
                    key: 'source_url',
                    label: 'RBZ Source',
                    render: (rate) => (
                      <a href={rate.source_url || RBZ_PORTAL_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-600 hover:underline dark:text-sky-400">
                        Open portal <ExternalLink className="h-3 w-3" />
                      </a>
                    ),
                  },
                ]}
                actionsHeader={canDelete ? 'Action' : undefined}
                renderActions={
                  canDelete
                    ? (rate) => (
                        <button
                          type="button"
                          onClick={() => handleDeleteRate(rate)}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/30"
                          title="Delete unused exchange rate"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Delete
                        </button>
                      )
                    : undefined
                }
                emptyText="No exchange rates have been stored. Fetch an RBZ rate or record a verified rate for the transaction date."
              />
            </div>
          )}

          {tab === 'facilities' && (
            <div className="space-y-4">
              <DataTable<any>
                rows={facilities}
                rowKey={(r) => r.id}
                searchPlaceholder="Search lenders or facility #..."
                exportName="funding_facilities"
                columns={[
                  { key: 'facility_no', label: 'Facility #' },
                  { key: 'lender_name', label: 'Lender / Investor' },
                  { key: 'facility_type', label: 'Type' },
                  {
                    key: 'committed_amount',
                    label: 'Committed',
                    align: 'right',
                    render: (r) => formatTreasuryMoney(r.committed_amount),
                  },
                  {
                    key: 'drawn_amount',
                    label: 'Drawn',
                    align: 'right',
                    render: (r) => formatTreasuryMoney(r.drawn_amount),
                  },
                  {
                    key: 'outstanding_principal',
                    label: 'Outstanding',
                    align: 'right',
                    render: (r) => formatTreasuryMoney(r.outstanding_principal),
                  },
                  {
                    key: 'interest_rate',
                    label: 'Rate',
                    align: 'right',
                    render: (r) => `${r.interest_rate}%`,
                  },
                  {
                    key: 'status',
                    label: 'Status',
                    render: (r) => <StatusBadge status={r.status} />,
                  },
                ]}
                renderActions={
                  canEdit
                    ? (r) => (
                        <div className="inline-flex items-center gap-1.5">
                          {r.available_to_draw > 0 && (
                            <button
                              onClick={() => {
                                setDrawAmt('');
                                setDrawTarget(r);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-600/20"
                            >
                              <DollarSign className="w-3 h-3" /> Draw
                            </button>
                          )}
                          {r.facility_type !== 'Equity Injection' && r.outstanding_principal > 0 && (
                            <button
                              onClick={() => {
                                setRepayForm({
                                  principal_amount: '',
                                  interest_amount: '0.00',
                                  tx_date: todayStr(),
                                  reference: '',
                                });
                                setRepayTarget(r);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded bg-blue-600/10 text-blue-700 dark:text-[#38BDF8] hover:bg-blue-600/20"
                            >
                              <Landmark className="w-3 h-3" /> Repay
                            </button>
                          )}
                        </div>
                      )
                    : undefined
                }
              />

              {fundingTxs.length > 0 && (
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">
                    Funding &amp; Capital Movement History
                  </h3>
                  <DataTable<any>
                    rows={fundingTxs}
                    rowKey={(r) => r.id}
                    columns={[
                      { key: 'tx_date', label: 'Date' },
                      { key: 'tx_type', label: 'Type' },
                      { key: 'account_code', label: 'Treasury GL' },
                      {
                        key: 'principal_amount',
                        label: 'Principal',
                        align: 'right',
                        render: (r) => formatTreasuryMoney(r.principal_amount),
                      },
                      {
                        key: 'interest_amount',
                        label: 'Finance Cost',
                        align: 'right',
                        render: (r) => formatTreasuryMoney(r.interest_amount),
                      },
                      { key: 'reference', label: 'Reference' },
                      { key: 'notes', label: 'Notes' },
                    ]}
                  />
                </div>
              )}
            </div>
          )}
        </>
      )}

      <Modal
        open={linkModal}
        title="Create Loan Payment Link"
        onClose={() => setLinkModal(false)}
        widthClass="max-w-md"
      >
        <form onSubmit={handleCreatePaymentLink} className="space-y-4">
          <div>
            <label className={labelCls}>Active Loan *</label>
            <select
              value={linkForm.loan_id}
              onChange={(e) => setLinkForm({ ...linkForm, loan_id: e.target.value })}
              className={inputCls}
              required
            >
              <option value="">Select a loan</option>
              {activeLoans.map((loan) => (
                <option key={loan.id} value={loan.id}>
                  {loan.loan_no} — {loan.client_name || loan.client_no || 'Client'}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Amount *</label>
              <MoneyInput
                value={linkForm.amount}
                onChange={(value) => setLinkForm({ ...linkForm, amount: value })}
              />
            </div>
            <div>
              <label className={labelCls}>Expiry Date *</label>
              <input
                type="date"
                value={linkForm.expires_at}
                onChange={(e) => setLinkForm({ ...linkForm, expires_at: e.target.value })}
                className={inputCls}
                required
              />
            </div>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            The generated reference can be included in a mobile-money or bank narration. Auto-reconciliation records and posts the matching repayment.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setLinkModal(false)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 text-white">
              Create Link
            </button>
          </div>
        </form>
      </Modal>

      {/* Internal Transfer Modal */}
      <Modal
        open={transferModal}
        title="Internal Treasury Transfer"
        onClose={() => setTransferModal(false)}
        widthClass="max-w-md"
      >
        <form onSubmit={handleTransfer} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>From Account</label>
              <select
                value={transferForm.from_account}
                onChange={(e) => setTransferForm({ ...transferForm, from_account: e.target.value })}
                className={inputCls}
              >
                {accounts.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} - {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>To Account</label>
              <select
                value={transferForm.to_account}
                onChange={(e) => setTransferForm({ ...transferForm, to_account: e.target.value })}
                className={inputCls}
              >
                {accounts.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} - {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Amount *</label>
              <MoneyInput
                value={transferForm.amount}
                onChange={(v) => setTransferForm({ ...transferForm, amount: v })}
              />
            </div>
            <div>
              <label className={labelCls}>Transfer Date</label>
              <input
                type="date"
                value={transferForm.transfer_date}
                onChange={(e) => setTransferForm({ ...transferForm, transfer_date: e.target.value })}
                className={inputCls}
              />
            </div>
          </div>
          <div>
            <label className={labelCls}>Reference</label>
            <input
              type="text"
              value={transferForm.reference}
              onChange={(e) => setTransferForm({ ...transferForm, reference: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Description</label>
            <input
              type="text"
              value={transferForm.description}
              onChange={(e) => setTransferForm({ ...transferForm, description: e.target.value })}
              className={inputCls}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setTransferModal(false)}
              className="px-4 py-2 text-sm rounded-lg bg-slate-100 text-slate-700 dark:bg-[#14263D] dark:text-[#CBD5E1]"
            >
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white">
              Post Transfer
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Bank Statement Line Modal */}
      <Modal
        open={stmtModal}
        title="Record Bank Statement Line"
        onClose={() => setStmtModal(false)}
        widthClass="max-w-md"
      >
        <form onSubmit={handleAddStatement} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Account</label>
              <select
                value={stmtForm.account_code}
                onChange={(e) => setStmtForm({ ...stmtForm, account_code: e.target.value })}
                className={inputCls}
              >
                {accounts.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} - {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Flow</label>
              <select
                value={stmtForm.direction}
                onChange={(e) => setStmtForm({ ...stmtForm, direction: e.target.value })}
                className={inputCls}
              >
                <option value="inflow">Credit / Inflow</option>
                <option value="outflow">Debit / Outflow</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Date</label>
              <input
                type="date"
                value={stmtForm.tx_date}
                onChange={(e) => setStmtForm({ ...stmtForm, tx_date: e.target.value })}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Amount *</label>
              <MoneyInput
                value={stmtForm.amount}
                onChange={(v) => setStmtForm({ ...stmtForm, amount: v })}
              />
            </div>
          </div>
          <div>
            <label className={labelCls}>Bank Description *</label>
            <input
              type="text"
              value={stmtForm.description}
              onChange={(e) => setStmtForm({ ...stmtForm, description: e.target.value })}
              className={inputCls}
              required
            />
          </div>
          <div>
            <label className={labelCls}>Reference</label>
            <input
              type="text"
              value={stmtForm.reference}
              onChange={(e) => setStmtForm({ ...stmtForm, reference: e.target.value })}
              className={inputCls}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setStmtModal(false)}
              className="px-4 py-2 text-sm rounded-lg bg-slate-100 text-slate-700 dark:bg-[#14263D] dark:text-[#CBD5E1]"
            >
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white">
              Add Line
            </button>
          </div>
        </form>
      </Modal>

      {/* New Funding Facility Modal */}
      <Modal
        open={facModal}
        title="New Funding Facility or Capital Injection"
        onClose={() => setFacModal(false)}
      >
        <form onSubmit={handleCreateFacility} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Lender / Investor Name *</label>
              <input
                type="text"
                value={facForm.lender_name}
                onChange={(e) => setFacForm({ ...facForm, lender_name: e.target.value })}
                className={inputCls}
                required
              />
            </div>
            <div>
              <label className={labelCls}>Facility Type</label>
              <select
                value={facForm.facility_type}
                onChange={(e) => setFacForm({ ...facForm, facility_type: e.target.value })}
                className={inputCls}
              >
                <option value="Credit Line">Wholesale Credit Line (2200)</option>
                <option value="Term Loan">Term Loan (2200)</option>
                <option value="Equity Injection">Equity Injection (3000)</option>
                <option value="Grant">Grant Facility (2200)</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Committed Limit *</label>
              <MoneyInput
                value={facForm.committed_amount}
                onChange={(v) => setFacForm({ ...facForm, committed_amount: v })}
              />
            </div>
            <div>
              <label className={labelCls}>Initial Drawdown</label>
              <MoneyInput
                value={facForm.initial_drawdown}
                onChange={(v) => setFacForm({ ...facForm, initial_drawdown: v })}
              />
            </div>
            <div>
              <label className={labelCls}>Annual Rate (%)</label>
              <input
                type="number"
                step="0.1"
                value={facForm.interest_rate}
                onChange={(e) => setFacForm({ ...facForm, interest_rate: e.target.value })}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Receive Funds Into</label>
              <select
                value={facForm.target_account_code}
                onChange={(e) => setFacForm({ ...facForm, target_account_code: e.target.value })}
                className={inputCls}
              >
                {accounts.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} - {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Start Date</label>
              <input
                type="date"
                value={facForm.start_date}
                onChange={(e) => setFacForm({ ...facForm, start_date: e.target.value })}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Maturity Date</label>
              <input
                type="date"
                value={facForm.maturity_date}
                onChange={(e) => setFacForm({ ...facForm, maturity_date: e.target.value })}
                className={inputCls}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFacModal(false)}
              className="px-4 py-2 text-sm rounded-lg bg-slate-100 text-slate-700 dark:bg-[#14263D] dark:text-[#CBD5E1]"
            >
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white">
              Create Facility
            </button>
          </div>
        </form>
      </Modal>

      {/* Drawdown Modal */}
      <Modal
        open={Boolean(drawTarget)}
        title={drawTarget ? `Drawdown ${drawTarget.facility_no}` : ''}
        onClose={() => setDrawTarget(null)}
        widthClass="max-w-sm"
      >
        {drawTarget && (
          <form onSubmit={handleDrawdown} className="space-y-4">
            <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">
              Available limit: <span className="font-mono font-bold">{formatTreasuryMoney(drawTarget.available_to_draw)}</span>
            </div>
            <div>
              <label className={labelCls}>Drawdown Amount *</label>
              <MoneyInput value={drawAmt} onChange={setDrawAmt} />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDrawTarget(null)}
                className="px-4 py-2 text-sm rounded-lg bg-slate-100 text-slate-700 dark:bg-[#14263D] dark:text-[#CBD5E1]"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 text-white">
                Execute Drawdown
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Repay Facility Modal */}
      <Modal
        open={Boolean(repayTarget)}
        title={repayTarget ? `Repay ${repayTarget.facility_no}` : ''}
        onClose={() => setRepayTarget(null)}
        widthClass="max-w-md"
      >
        {repayTarget && (
          <form onSubmit={handleRepayFacility} className="space-y-4">
            <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">
              Outstanding principal:{' '}
              <span className="font-mono font-bold">{formatTreasuryMoney(repayTarget.outstanding_principal)}</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>Principal Repaid</label>
                <MoneyInput
                  value={repayForm.principal_amount}
                  onChange={(v) => setRepayForm({ ...repayForm, principal_amount: v })}
                />
              </div>
              <div>
                <label className={labelCls}>Interest Expense (5210)</label>
                <MoneyInput
                  value={repayForm.interest_amount}
                  onChange={(v) => setRepayForm({ ...repayForm, interest_amount: v })}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>Payment Date</label>
                <input
                  type="date"
                  value={repayForm.tx_date}
                  onChange={(e) => setRepayForm({ ...repayForm, tx_date: e.target.value })}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Reference</label>
                <input
                  type="text"
                  value={repayForm.reference}
                  onChange={(e) => setRepayForm({ ...repayForm, reference: e.target.value })}
                  className={inputCls}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRepayTarget(null)}
                className="px-4 py-2 text-sm rounded-lg bg-slate-100 text-slate-700 dark:bg-[#14263D] dark:text-[#CBD5E1]"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white">
                Post Debt Repayment
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
