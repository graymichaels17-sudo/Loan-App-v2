import React, { useEffect, useState } from 'react';
import { RefreshCw, BarChart3 } from 'lucide-react';
import { apiFetch, fmtMoney, todayStr } from '../lib/api';
import { ColumnDef, DataTable, inputCls, labelCls, StatusBadge } from '../components/ui/Common';

type ReportFilterMode = 'none' | 'as_of' | 'date_range' | 'due_date' | 'status' | 'location_summary';

interface ReportDef {
  id: string;
  title: string;
  filter: ReportFilterMode;
}

const REPORTS: ReportDef[] = [
  { id: 'fund_position', title: '1. Fund Position Statement', filter: 'as_of' },
  { id: 'arrears', title: '2. Arrears & Aging Report', filter: 'as_of' },
  { id: 'past_maturity', title: '3. Past Maturity Report', filter: 'as_of' },
  { id: 'interest_received', title: '4. Interest Received Report', filter: 'date_range' },
  { id: 'interest_due', title: '5. Interest Due Report', filter: 'none' },
  { id: 'admin_fees', title: '6. Admin Fees Report', filter: 'date_range' },
  { id: 'application_fees', title: '7. Application Fees Report', filter: 'date_range' },
  { id: 'clients_due_per_day', title: '8. Clients Due Per Day', filter: 'due_date' },
  { id: 'expected_collections', title: '9. Expected Collections', filter: 'as_of' },
  { id: 'bad_debts', title: '10. Bad Debts Report', filter: 'status' },
  { id: 'bad_debts_recovery', title: '11. Bad Debts Recovery', filter: 'date_range' },
  { id: 'disbursement', title: '12. Disbursement Report', filter: 'date_range' },
  { id: 'repayment', title: '13. Repayment Report', filter: 'date_range' },
  { id: 'loan_statements', title: '14. Loan Statements Summary', filter: 'status' },
  { id: 'rollover', title: '15. Rollover Report', filter: 'none' },
  { id: 'rollover_fee', title: '16. Rollover Fee Report', filter: 'date_range' },
  { id: 'location_summary', title: '17. Location Activity Summary', filter: 'location_summary' },
];

const REPORT_GROUPS = [
  { label: 'Portfolio Position', ids: ['fund_position'] },
  { label: 'Collections & Arrears', ids: ['arrears', 'past_maturity', 'clients_due_per_day', 'expected_collections'] },
  { label: 'Interest & Fees', ids: ['interest_received', 'interest_due', 'admin_fees', 'application_fees', 'rollover_fee'] },
  { label: 'Loan Activity', ids: ['disbursement', 'repayment', 'loan_statements', 'rollover'] },
  { label: 'Risk & Recovery', ids: ['bad_debts', 'bad_debts_recovery'] },
  { label: 'Location Analysis', ids: ['location_summary'] },
];

const reportLabel = (title: string) => title.replace(/^\d+\.\s*/, '');

export function ReportsView({ onToast }: { onToast: (t: 'error', m: string) => void }) {
  const today = todayStr();
  const monthStart = `${today.slice(0, 7)}-01`;

  const [selectedId, setSelectedId] = useState('fund_position');
  const [asOf, setAsOf] = useState(today);
  const [dateFrom, setDateFrom] = useState(monthStart);
  const [dateTo, setDateTo] = useState(today);
  const [statusFilter, setStatusFilter] = useState('');
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('monthly');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const activeDef = REPORTS.find((r) => r.id === selectedId) || REPORTS[0];

  const load = async (id = selectedId) => {
    setLoading(true);
    try {
      const def = REPORTS.find((r) => r.id === id) || REPORTS[0];
      const params = new URLSearchParams();
      if (def.filter === 'as_of' || def.filter === 'due_date') params.set('as_of', asOf);
      if (def.filter === 'date_range' || def.filter === 'location_summary') {
        if (dateFrom) params.set('date_from', dateFrom);
        if (dateTo) params.set('date_to', dateTo);
      }
      if (def.filter === 'status' && statusFilter) params.set('status', statusFilter);
      if (def.filter === 'location_summary') params.set('period', period);
      const res = await apiFetch(`/api/reports/${id}?${params.toString()}`);
      setData(res);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to run report.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setStatusFilter('');
    setData(null);
    load(selectedId);
  }, [selectedId]);

  const renderPivotTable = (title: string, pivot: any) => {
    if (!pivot || !pivot.columns) return null;
    const cols: ColumnDef<any>[] = pivot.columns.map(([key, label]: [string, string]) => ({
      key,
      label,
      align: key === 'location' ? 'left' : 'right',
      render: (r: any) => (key === 'location' ? r[key] : fmtMoney(r[key])),
      csvValue: (r: any) => (key === 'location' ? r[key] : (Number(r[key] || 0) / 100).toFixed(2)),
    }));
    const totals: Record<string, React.ReactNode> = {};
    if (pivot.totals_row) {
      for (const [key] of pivot.columns) {
        totals[key] = key === 'location' ? 'TOTAL' : fmtMoney(pivot.totals_row[key]);
      }
    }
    return (
      <div className="space-y-2">
        <h4 className="text-sm font-bold text-blue-600 dark:text-[#60A5FA]">{title}</h4>
        <DataTable<any>
          rowKey={(r) => String(r.location)}
          rows={pivot.rows || []}
          columns={cols}
          totalsRow={totals}
          exportName={`${selectedId}_${title.toLowerCase().replace(/\s+/g, '_')}`}
        />
      </div>
    );
  };

  const renderBody = () => {
    if (!data) return null;

    if (selectedId === 'fund_position') {
      const items = [
        { label: 'As Of Date', value: data.as_of_date, isText: true },
        { label: 'Cash & Bank Balance (1000-1030)', value: data.cash_balance },
        { label: 'Active Loan Portfolio Balance (1100)', value: data.loan_balance },
        { label: 'Current Fund Capital (Cash + Loans)', value: data.current_fund_capital, highlight: true },
        { label: 'Unearned / Interest Receivable', value: data.interest_receivable },
        { label: 'Projected Fund Value', value: data.projected_fund_value, highlight: true },
        { label: 'Pending Approved Pipeline Disbursements', value: data.pending_disbursements },
        { label: 'Available Liquidity After Pipeline', value: data.liquidity_after_pipeline },
      ];
      return (
        <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl overflow-hidden">
          <div className="divide-y divide-slate-200 dark:divide-[#172C47]">
            {items.map((it) => (
              <div
                key={it.label}
                className={`flex items-center justify-between px-5 py-3 ${
                  it.highlight ? 'bg-slate-50 dark:bg-[#14263D] font-bold text-slate-900 dark:text-white' : ''
                }`}
              >
                <span className="text-sm text-slate-700 dark:text-[#CBD5E1]">{it.label}</span>
                <span className="font-mono tabular-nums text-sm text-blue-600 dark:text-[#60A5FA]">
                  {it.isText ? String(it.value) : fmtMoney(it.value)}
                </span>
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (selectedId === 'location_summary') {
      return (
        <div className="space-y-5">
          {renderPivotTable('Cash Disbursements (LN Only)', data.disbursements)}
          {renderPivotTable('Loan Collections (LN vs RN)', data.loan_collections)}
          {renderPivotTable('Bad Debt Recoveries (LN vs RN)', data.bad_debt_recovery)}
        </div>
      );
    }

    // Determine array rows and summary metrics for table reports
    const rows: any[] = Array.isArray(data) ? data : data.rows || [];

    const moneyCol = (key: string, label: string): ColumnDef<any> => ({
      key,
      label,
      align: 'right',
      render: (r) => fmtMoney(r[key]),
      csvValue: (r) => (Number(r[key] || 0) / 100).toFixed(2),
    });

    let cols: ColumnDef<any>[] = [];
    let summaryLine = '';

    switch (selectedId) {
      case 'arrears':
        cols = [
          { key: 'loan_no', label: 'Loan #' },
          { key: 'client_no', label: 'Client #' },
          { key: 'client_name', label: 'Client' },
          { key: 'location', label: 'Location' },
          { key: 'phone', label: 'Phone' },
          { key: 'max_days_overdue', label: 'Days Late', align: 'right' },
          { key: 'aging_bucket', label: 'Bucket', render: (r) => <StatusBadge status={r.aging_bucket} /> },
          moneyCol('amount_overdue', 'Amount Overdue'),
          moneyCol('outstanding_balance', 'Total Balance'),
        ];
        summaryLine = `Total Overdue: ${fmtMoney(rows.reduce((s, r) => s + r.amount_overdue, 0))} across ${rows.length} loans`;
        break;
      case 'past_maturity':
        cols = [
          { key: 'loan_no', label: 'Loan #' },
          { key: 'client', label: 'Client' },
          { key: 'location', label: 'Location' },
          { key: 'contact', label: 'Phone' },
          { key: 'maturity_date', label: 'Maturity Date' },
          { key: 'ageing_days', label: 'Days Past', align: 'right' },
          moneyCol('balance', 'Balance'),
        ];
        summaryLine = `Total Past Maturity: ${fmtMoney(rows.reduce((s, r) => s + r.balance, 0))} (${rows.length} loans)`;
        break;
      case 'interest_received':
        cols = [
          { key: 'date', label: 'Date' },
          { key: 'loan_no', label: 'Loan #' },
          { key: 'client', label: 'Client' },
          { key: 'location', label: 'Location' },
          moneyCol('amount', 'Interest Received'),
        ];
        summaryLine = `Total Interest Received: ${fmtMoney(data.total)} (${data.count} receipts)`;
        break;
      case 'interest_due':
        cols = [
          { key: 'loan_no', label: 'Loan #' },
          { key: 'client', label: 'Client' },
          { key: 'location', label: 'Location' },
          moneyCol('amount', 'Interest Due'),
        ];
        summaryLine = `Total Interest Receivable: ${fmtMoney(data.total)} (${data.count} active loans)`;
        break;
      case 'admin_fees':
        cols = [
          { key: 'date', label: 'Date' },
          { key: 'loan_no', label: 'Loan #' },
          { key: 'client', label: 'Client' },
          { key: 'location', label: 'Location' },
          moneyCol('amount', 'Admin Fee'),
        ];
        summaryLine = `Total Admin Fees: ${fmtMoney(data.total)} (${data.count} loans)`;
        break;
      case 'application_fees':
        cols = [
          { key: 'date', label: 'Date' },
          { key: 'loan_no', label: 'Loan #' },
          { key: 'client', label: 'Client' },
          { key: 'location', label: 'Location' },
          moneyCol('amount', 'Application Fee'),
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ];
        summaryLine = `Total Application Fees: ${fmtMoney(data.total)} (${data.count} loans)`;
        break;
      case 'clients_due_per_day':
        cols = [
          { key: 'date', label: 'Due Date' },
          { key: 'loan_no', label: 'Loan #' },
          { key: 'client', label: 'Client' },
          { key: 'location', label: 'Location' },
          { key: 'installment_no', label: 'Inst #', align: 'right' },
          { key: 'contact', label: 'Phone' },
          moneyCol('amount', 'Installment Due'),
        ];
        summaryLine = `Total Expected on ${asOf}: ${fmtMoney(data.total)} (${data.count} installments)`;
        break;
      case 'expected_collections':
        cols = [
          { key: 'loan_no', label: 'Loan #' },
          { key: 'client', label: 'Client' },
          { key: 'location', label: 'Location' },
          { key: 'contact', label: 'Phone' },
          { key: 'oldest_due_date', label: 'Oldest Due' },
          { key: 'installments_due', label: 'Inst. Due', align: 'right' },
          moneyCol('amount', 'Expected Amount'),
        ];
        summaryLine = `Total Expected Through ${asOf}: ${fmtMoney(data.total)} (${data.count} loans)`;
        break;
      case 'bad_debts':
        cols = [
          { key: 'date_written_off', label: 'Written Off' },
          { key: 'loan_no', label: 'Loan #' },
          {
            key: 'client',
            label: 'Client',
            csvValue: (r) => `${r.first_name} ${r.last_name}`,
            render: (r) => `${r.first_name} ${r.last_name}`,
          },
          { key: 'location', label: 'Location' },
          moneyCol('amount_written_off', 'Amount Written Off'),
          moneyCol('recovered', 'Recovered'),
          { key: 'reason', label: 'Reason' },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ];
        summaryLine = `Written Off: ${fmtMoney(rows.reduce((s, r) => s + r.amount_written_off, 0))} | Recovered: ${fmtMoney(
          rows.reduce((s, r) => s + r.recovered, 0)
        )}`;
        break;
      case 'bad_debts_recovery':
        cols = [
          { key: 'recovery_date', label: 'Recovery Date' },
          { key: 'loan_no', label: 'Loan #' },
          { key: 'client', label: 'Client' },
          { key: 'location', label: 'Location' },
          { key: 'date_written_off', label: 'Write-Off Date' },
          moneyCol('amount_written_off', 'Written Off'),
          moneyCol('amount_recovered', 'Recovered'),
          { key: 'reference', label: 'Reference' },
        ];
        summaryLine = `Total Recovered: ${fmtMoney(data.total)} (${data.count} receipts)`;
        break;
      case 'disbursement':
        cols = [
          { key: 'disbursement_date', label: 'Date' },
          { key: 'loan_no', label: 'Loan #' },
          { key: 'client_name', label: 'Client' },
          { key: 'location', label: 'Location' },
          moneyCol('amount', 'Amount'),
          { key: 'method', label: 'Method' },
          { key: 'interest_method', label: 'Interest Type' },
          { key: 'term_months', label: 'Term', align: 'right' },
          { key: 'maturity_date', label: 'Maturity' },
          { key: 'reference', label: 'Ref' },
        ];
        summaryLine = `Cash Disbursed: ${fmtMoney(data.total_disbursed)} (${data.count} loans) | Rollovers: ${fmtMoney(
          data.rollover_total
        )} (${data.rollover_count})`;
        break;
      case 'repayment':
        cols = [
          { key: 'date', label: 'Date' },
          { key: 'loan_no', label: 'Loan #' },
          { key: 'client', label: 'Client' },
          { key: 'location', label: 'Location' },
          moneyCol('amount', 'Amount'),
          { key: 'reference', label: 'Reference' },
        ];
        summaryLine = `Total Repayments: ${fmtMoney(data.total)} (${data.count} payments)`;
        break;
      case 'loan_statements':
        cols = [
          { key: 'loan_no', label: 'Loan #' },
          { key: 'client_name', label: 'Client' },
          { key: 'location', label: 'Location' },
          moneyCol('principal', 'Principal'),
          moneyCol('interest', 'Interest'),
          moneyCol('amount_received', 'Received'),
          moneyCol('outstanding_balance', 'Balance'),
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ];
        summaryLine = `Loans: ${rows.length} | Total Balance: ${fmtMoney(
          rows.reduce((s, r) => s + r.outstanding_balance, 0)
        )}`;
        break;
      case 'rollover':
        cols = [
          { key: 'rollover_date', label: 'Date' },
          { key: 'original_loan_no', label: 'Original #' },
          { key: 'new_loan_no', label: 'New RN #' },
          { key: 'client_name', label: 'Client' },
          { key: 'location', label: 'Location' },
          moneyCol('principal', 'Orig. Principal'),
          moneyCol('interest', 'Orig. Interest'),
          moneyCol('amount_received', 'Orig. Paid'),
          moneyCol('outstanding_balance', 'Rolled Balance'),
        ];
        summaryLine = `Total Completed Rollovers: ${rows.length}`;
        break;
      case 'rollover_fee':
        cols = [
          { key: 'date', label: 'Date' },
          { key: 'loan_no', label: 'Loan #' },
          { key: 'client', label: 'Client' },
          { key: 'location', label: 'Location' },
          moneyCol('amount', 'Rollover Fee'),
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'description', label: 'Description' },
        ];
        summaryLine = `Total Rollover Fees: ${fmtMoney(data.total)} (${data.count})`;
        break;
    }

    return (
      <div className="space-y-3">
        {summaryLine && (
          <div className="flex items-start gap-3 px-4 py-3 rounded-xl bg-blue-50/70 dark:bg-blue-500/10 border border-blue-100 dark:border-blue-400/20">
            <div className="mt-0.5 rounded-lg bg-white dark:bg-[#14263D] p-2 text-blue-600 dark:text-[#60A5FA]"><BarChart3 className="w-4 h-4" /></div>
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300">Report Summary</div>
              <div className="mt-0.5 text-sm font-semibold text-slate-800 dark:text-slate-100">{summaryLine}</div>
            </div>
          </div>
        )}
        <DataTable<any>
          rowKey={(_r, idx) => idx}
          rows={rows}
          columns={cols}
          searchPlaceholder="Filter report rows..."
          exportName={`report_${selectedId}`}
          enablePrint
        />
      </div>
    );
  };

  const activeGroup = REPORT_GROUPS.find((group) => group.ids.includes(selectedId))?.label || 'Portfolio Reports';

  return (
    <div className="min-w-0 space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#1E3552] dark:bg-[#0E1C2E] sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-blue-50 p-2.5 text-blue-600 dark:bg-blue-500/10 dark:text-[#60A5FA]"><BarChart3 className="h-5 w-5" /></div>
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">Portfolio Reports</h1>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-[#8DA6C4]">Choose a report to review portfolio performance and activity.</p>
            </div>
          </div>
          <div className="w-full sm:w-[min(100%,420px)] no-print">
            <label className={labelCls}>Select report · {REPORTS.length} available</label>
            <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)} className={inputCls} aria-label="Select portfolio report">
              {REPORT_GROUPS.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.ids.map((id) => {
                    const report = REPORTS.find((r) => r.id === id)!;
                    return <option key={report.id} value={report.id}>{reportLabel(report.title)}</option>;
                  })}
                </optgroup>
              ))}
            </select>
          </div>
        </div>
      </section>

      <div className="min-w-0 space-y-4">
        <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-[#60A5FA]">{activeGroup}</div>
              <h2 className="mt-0.5 text-base font-bold text-slate-900 dark:text-white">{reportLabel(activeDef.title)}</h2>
            </div>

          <div className="flex flex-wrap items-end gap-2.5 no-print">
            {(activeDef.filter === 'as_of' || activeDef.filter === 'due_date') && (
              <div className="min-w-[145px]">
                <label className={labelCls}>
                  {activeDef.filter === 'due_date' ? 'Due Date' : 'As Of Date'}
                </label>
                <input
                  type="date"
                  value={asOf}
                  onChange={(e) => setAsOf(e.target.value)}
                  className={inputCls}
                />
              </div>
            )}

            {(activeDef.filter === 'date_range' || activeDef.filter === 'location_summary') && (
              <>
                <div className="min-w-[145px]">
                  <label className={labelCls}>From</label>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div className="min-w-[145px]">
                  <label className={labelCls}>To</label>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className={inputCls}
                  />
                </div>
              </>
            )}

            {activeDef.filter === 'location_summary' && (
              <div className="min-w-[145px]">
                <label className={labelCls}>Grouping</label>
                <select
                  value={period}
                  onChange={(e) => setPeriod(e.target.value as any)}
                  className={inputCls}
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
            )}

            {activeDef.filter === 'status' && (
              <div className="min-w-[145px]">
                <label className={labelCls}>Status</label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className={inputCls}
                >
                  <option value="">All</option>
                  {selectedId === 'bad_debts' ? (
                    <>
                      <option value="WrittenOff">WrittenOff</option>
                      <option value="PartiallyRecovered">PartiallyRecovered</option>
                      <option value="Recovered">Recovered</option>
                    </>
                  ) : (
                    <>
                      <option value="Active">Active</option>
                      <option value="Pending">Pending</option>
                      <option value="Closed">Closed</option>
                      <option value="RolledOver">RolledOver</option>
                      <option value="WrittenOff">WrittenOff</option>
                    </>
                  )}
                </select>
              </div>
            )}

            <button
              onClick={() => load(selectedId)} disabled={loading}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> {loading ? 'Running…' : 'Run Report'}
            </button>
          </div>
          </div>
        </div>

        {loading && !data ? (
          <div className="rounded-xl border border-slate-200 dark:border-[#1E3552] bg-white dark:bg-[#0E1C2E] px-5 py-12 text-center text-sm text-slate-500 dark:text-[#8DA6C4]">Preparing report…</div>
        ) : renderBody()}
      </div>
    </div>
  );
}
