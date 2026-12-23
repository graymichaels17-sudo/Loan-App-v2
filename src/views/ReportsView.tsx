import React, { useEffect, useState } from 'react';
import { FileDown, Printer, RefreshCw } from 'lucide-react';
import { apiFetch, fmtMoney, printWithTitle, todayStr } from '../lib/api';
import { exportToPdf } from '../lib/pdfExport';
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
  { id: 'ifrs9_ecl', title: '18. IFRS 9 ECL & Stage Report', filter: 'as_of' },
  { id: 'maturity_profile', title: '19. Loan Maturity Profile', filter: 'as_of' },
];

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
  const [eclCfg, setEclCfg] = useState({ stage1_pd_pct: '2', past_due_pd_pct: '10', stage2_pd_pct: '25', stage3_pd_pct: '100', lgd_pct: '60', auto_post_monthly: false });
  const [eclMonth, setEclMonth] = useState(today.slice(0, 7));
  const [postingEcl, setPostingEcl] = useState(false);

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
      if (id === 'ifrs9_ecl' && res?.config) {
        setEclCfg({
          stage1_pd_pct: String(res.config.stage1_pd_pct),
          past_due_pd_pct: String(res.config.past_due_pd_pct ?? 10),
          stage2_pd_pct: String(res.config.stage2_pd_pct),
          stage3_pd_pct: String(res.config.stage3_pd_pct),
          lgd_pct: String(res.config.lgd_pct),
          auto_post_monthly: Boolean(res.config.auto_post_monthly),
        });
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to run report.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setStatusFilter('');
    load(selectedId);
  }, [selectedId]);

  const handleExportPdf = () => {
    if (!data) return;
    const base = activeDef.title.replace(/^\d+\.\s*/, '');
    const suffix =
      activeDef.filter === 'as_of' || activeDef.filter === 'due_date'
        ? `As of ${asOf}`
        : activeDef.filter === 'date_range' || activeDef.filter === 'location_summary'
          ? `${dateFrom} to ${dateTo}`
          : activeDef.filter === 'status' && statusFilter
            ? `Status: ${statusFilter}`
            : '';

    if (selectedId === 'fund_position') {
      const items = [
        { item: 'As Of Date', amount: String(data.as_of_date || asOf) },
        { item: 'Cash & Bank Balance (1000-1030)', amount: fmtMoney(data.cash_balance) },
        { item: 'Active Loan Portfolio Balance (1100)', amount: fmtMoney(data.loan_balance) },
        { item: 'Current Fund Capital (Cash + Loans)', amount: fmtMoney(data.current_fund_capital) },
        { item: 'Unearned / Interest Receivable', amount: fmtMoney(data.interest_receivable) },
        { item: 'Projected Fund Value', amount: fmtMoney(data.projected_fund_value) },
        { item: 'Pending Approved Pipeline Disbursements', amount: fmtMoney(data.pending_disbursements) },
        { item: 'Available Liquidity After Pipeline', amount: fmtMoney(data.liquidity_after_pipeline) },
      ];
      exportToPdf({
        title: base,
        subtitle: suffix,
        filename: base,
        orientation: 'portrait',
        sections: [
          {
            columns: [
              { key: 'item', label: 'Line Item', weight: 28 },
              { key: 'amount', label: 'Amount', align: 'right' },
            ],
            rows: items,
          },
        ],
      });
      return;
    }

    if (selectedId === 'location_summary') {
      const toSec = (heading: string, pivot: any) => {
        if (!pivot?.columns) return null;
        const cols = pivot.columns.map(([k, l]: [string, string]) => ({
          key: k,
          label: l,
          align: k === 'location' ? ('left' as const) : ('right' as const),
        }));
        const rows = (pivot.rows || []).map((r: any) => {
          const out: Record<string, unknown> = {};
          for (const [k] of pivot.columns) out[k] = k === 'location' ? r[k] : fmtMoney(r[k]);
          return out;
        });
        let totalsRow: Record<string, unknown> | undefined;
        if (pivot.totals_row) {
          totalsRow = {};
          for (const [k] of pivot.columns) totalsRow[k] = k === 'location' ? 'TOTAL' : fmtMoney(pivot.totals_row[k]);
        }
        return { heading, columns: cols, rows, totalsRow };
      };
      const secs = [
        toSec('Cash Disbursements (LN Only)', data.disbursements),
        toSec('Loan Collections (LN vs RN)', data.loan_collections),
        toSec('Bad Debt Recoveries (LN vs RN)', data.bad_debt_recovery),
      ].filter(Boolean) as any[];
      exportToPdf({ title: base, subtitle: suffix, filename: base, sections: secs });
      return;
    }

    if (selectedId === 'maturity_profile' && data.bucket_summary) {
      const totals = data.totals || {};
      exportToPdf({
        title: base,
        subtitle: suffix,
        filename: base,
        kpis: [
          { label: 'Active Loans', value: String(totals.loan_count || 0) },
          { label: 'Disbursed Principal', value: fmtMoney(totals.disbursed_principal || 0) },
          { label: 'Total Outstanding', value: fmtMoney(totals.total_balance || 0) },
          { label: 'Past Maturity', value: fmtMoney(totals.past_maturity_balance || 0) },
          { label: 'Maturing 0-30 Days', value: fmtMoney(totals.maturing_30_balance || 0) },
        ],
        sections: [
          {
            heading: 'Maturity Bucket Summary',
            columns: [
              { key: 'bucket', label: 'Bucket' },
              { key: 'loan_count', label: 'Loans', align: 'right' },
              { key: 'disbursed_principal', label: 'Disbursed Principal', align: 'right' },
              { key: 'outstanding_principal', label: 'Out. Principal', align: 'right' },
              { key: 'outstanding_interest', label: 'Out. Interest', align: 'right' },
              { key: 'total_balance', label: 'Total Balance', align: 'right' },
              { key: 'share_pct', label: '% Portfolio', align: 'right' },
            ],
            rows: (data.bucket_summary || []).map((b: any) => ({
              bucket: b.bucket,
              loan_count: b.loan_count,
              disbursed_principal: fmtMoney(b.disbursed_principal),
              outstanding_principal: fmtMoney(b.outstanding_principal),
              outstanding_interest: fmtMoney(b.outstanding_interest),
              total_balance: fmtMoney(b.total_balance),
              share_pct: `${b.share_pct}%`,
            })),
          },
          {
            heading: 'Loan-Level Maturity Profile',
            columns: [
              { key: 'loan_no', label: 'Loan #' },
              { key: 'client_name', label: 'Client' },
              { key: 'disbursement_date', label: 'Disbursed' },
              { key: 'term_months', label: 'Term', align: 'right' },
              { key: 'maturity_date', label: 'Maturity' },
              { key: 'days', label: 'Days', align: 'right' },
              { key: 'maturity_bucket', label: 'Bucket' },
              { key: 'principal', label: 'Principal', align: 'right' },
              { key: 'total_balance', label: 'Balance', align: 'right' },
            ],
            rows: (data.rows || []).map((r: any) => ({
              loan_no: r.loan_no,
              client_name: r.client_name,
              disbursement_date: r.disbursement_date,
              term_months: r.term_months,
              maturity_date: r.maturity_date,
              days: r.days_to_maturity == null ? '-' : r.days_to_maturity < 0 ? `${Math.abs(r.days_to_maturity)}d past` : `${r.days_to_maturity}d left`,
              maturity_bucket: r.maturity_bucket,
              principal: fmtMoney(r.principal),
              total_balance: fmtMoney(r.total_balance),
            })),
          },
        ],
      });
      return;
    }

    if (selectedId === 'ifrs9_ecl' && data.stage_summary) {
      exportToPdf({
        title: base,
        subtitle: suffix,
        filename: base,
        kpis: [
          { label: 'Amortised Cost EAD', value: fmtMoney(data.totals?.gross_ead || 0) },
          { label: 'Accrued Interest (1150)', value: fmtMoney(data.accrued_interest || 0) },
          { label: 'Required ECL Allowance', value: fmtMoney(data.totals?.ecl_allowance || 0) },
          { label: 'Net Carrying Amount', value: fmtMoney(data.totals?.net_carrying_amount || 0) },
        ],
        sections: [
          {
            heading: 'IFRS 9 Stage Summary',
            columns: [
              { key: 'stage', label: 'Stage' },
              { key: 'description', label: 'Description', weight: 22 },
              { key: 'loan_count', label: 'Loans', align: 'right' },
              { key: 'gross_ead', label: 'Gross EAD', align: 'right' },
              { key: 'ecl_allowance', label: 'ECL Allowance', align: 'right' },
              { key: 'net_carrying_amount', label: 'Net Carrying', align: 'right' },
              { key: 'coverage_pct', label: 'Coverage %', align: 'right' },
            ],
            rows: (data.stage_summary || []).map((s: any) => ({
              stage: s.stage,
              description: s.description,
              loan_count: s.loan_count,
              gross_ead: fmtMoney(s.gross_ead),
              ecl_allowance: fmtMoney(s.ecl_allowance),
              net_carrying_amount: fmtMoney(s.net_carrying_amount),
              coverage_pct: `${s.coverage_pct}%`,
            })),
          },
          {
            heading: 'Loan-Level ECL Schedule',
            columns: [
              { key: 'loan_no', label: 'Loan #' },
              { key: 'client_name', label: 'Client' },
              { key: 'disbursement_date', label: 'Disbursed' },
              { key: 'maturity_date', label: 'Maturity' },
              { key: 'stage_label', label: 'Stage' },
              { key: 'ead_total', label: 'Gross EAD', align: 'right' },
              { key: 'ecl_amount', label: 'ECL', align: 'right' },
              { key: 'net_carrying_amount', label: 'Net Carrying', align: 'right' },
            ],
            rows: (data.rows || []).map((r: any) => ({
              loan_no: r.loan_no,
              client_name: r.client_name,
              disbursement_date: r.disbursement_date || '-',
              maturity_date: r.maturity_date || '-',
              stage_label: r.stage_label || r.stage,
              ead_total: fmtMoney(r.ead_total),
              ecl_amount: fmtMoney(r.ecl_amount),
              net_carrying_amount: fmtMoney(r.net_carrying_amount),
            })),
          },
        ],
      });
      return;
    }

    const rawRows: any[] = Array.isArray(data) ? data : Array.isArray(data?.rows) ? data.rows : [];
    const moneyKeys = new Set([
      'amount', 'amount_overdue', 'outstanding_balance', 'balance', 'principal', 'interest',
      'amount_received', 'amount_written_off', 'recovered', 'amount_recovered',
    ]);
    const sample = rawRows[0] || {};
    const keys = Object.keys(sample).filter((k) => k !== 'loan_id' && k !== 'id');
    const cols = keys.map((k) => ({
      key: k,
      label: k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      align: moneyKeys.has(k) || typeof sample[k] === 'number' ? ('right' as const) : ('left' as const),
    }));
    const fmtRows = rawRows.map((r) => {
      const out: Record<string, unknown> = {};
      for (const k of keys) {
        if (moneyKeys.has(k)) out[k] = fmtMoney(r[k]);
        else if (k === 'client' && r.first_name) out[k] = `${r.first_name} ${r.last_name}`;
        else out[k] = r[k];
      }
      return out;
    });
    exportToPdf({
      title: base,
      subtitle: suffix,
      filename: base,
      sections: [{ columns: cols, rows: fmtRows }],
    });
  };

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

    if (selectedId === 'maturity_profile' && data.bucket_summary) {
      const matRows: any[] = Array.isArray(data.rows) ? data.rows : [];
      const bucketRows: any[] = Array.isArray(data.bucket_summary) ? data.bucket_summary : [];
      const totals = data.totals || {};
      const matCols: ColumnDef<any>[] = [
        { key: 'loan_no', label: 'Loan #' },
        { key: 'client_name', label: 'Client' },
        { key: 'location', label: 'Location' },
        { key: 'disbursement_date', label: 'Disbursed' },
        { key: 'term_months', label: 'Term', align: 'right' },
        { key: 'maturity_date', label: 'Maturity Date' },
        {
          key: 'days_to_maturity',
          label: 'Days Left / Past',
          align: 'right',
          render: (r) =>
            r.days_to_maturity === null || r.days_to_maturity === undefined
              ? '-'
              : r.days_to_maturity < 0
                ? <span className="text-rose-600 dark:text-rose-400 font-semibold">{Math.abs(r.days_to_maturity)}d past</span>
                : `${r.days_to_maturity}d left`,
          csvValue: (r) => (r.days_to_maturity ?? ''),
        },
        { key: 'maturity_bucket', label: 'Bucket', render: (r) => <StatusBadge status={r.maturity_bucket} /> },
        { key: 'principal', label: 'Principal', align: 'right', render: (r) => fmtMoney(r.principal), csvValue: (r) => (Number(r.principal || 0) / 100).toFixed(2) },
        { key: 'outstanding_principal', label: 'Out. Principal', align: 'right', render: (r) => fmtMoney(r.outstanding_principal), csvValue: (r) => (Number(r.outstanding_principal || 0) / 100).toFixed(2) },
        { key: 'outstanding_interest', label: 'Out. Interest', align: 'right', render: (r) => fmtMoney(r.outstanding_interest), csvValue: (r) => (Number(r.outstanding_interest || 0) / 100).toFixed(2) },
        { key: 'total_balance', label: 'Total Balance', align: 'right', render: (r) => fmtMoney(r.total_balance), csvValue: (r) => (Number(r.total_balance || 0) / 100).toFixed(2) },
      ];
      return (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Active Loans</div>
              <div className="text-lg font-bold font-mono text-slate-900 dark:text-white">{totals.loan_count || 0}</div>
            </div>
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Disbursed Principal</div>
              <div className="text-lg font-bold font-mono text-slate-900 dark:text-white">{fmtMoney(totals.disbursed_principal || 0)}</div>
            </div>
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Total Outstanding</div>
              <div className="text-lg font-bold font-mono text-blue-600 dark:text-[#60A5FA]">{fmtMoney(totals.total_balance || 0)}</div>
            </div>
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Past Maturity</div>
              <div className="text-lg font-bold font-mono text-rose-600 dark:text-[#F87171]">{fmtMoney(totals.past_maturity_balance || 0)}</div>
            </div>
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Maturing in 0–30 Days</div>
              <div className="text-lg font-bold font-mono text-amber-600 dark:text-[#FBBF24]">{fmtMoney(totals.maturing_30_balance || 0)}</div>
            </div>
          </div>

          <DataTable<any>
            rowKey={(r) => r.bucket}
            rows={bucketRows}
            columns={[
              { key: 'bucket', label: 'Maturity Bucket', render: (r) => <StatusBadge status={r.bucket} /> },
              { key: 'loan_count', label: 'Loans', align: 'right' },
              { key: 'disbursed_principal', label: 'Disbursed Principal', align: 'right', render: (r) => fmtMoney(r.disbursed_principal), csvValue: (r) => (Number(r.disbursed_principal || 0) / 100).toFixed(2) },
              { key: 'outstanding_principal', label: 'Out. Principal', align: 'right', render: (r) => fmtMoney(r.outstanding_principal), csvValue: (r) => (Number(r.outstanding_principal || 0) / 100).toFixed(2) },
              { key: 'outstanding_interest', label: 'Out. Interest', align: 'right', render: (r) => fmtMoney(r.outstanding_interest), csvValue: (r) => (Number(r.outstanding_interest || 0) / 100).toFixed(2) },
              { key: 'total_balance', label: 'Total Balance', align: 'right', render: (r) => fmtMoney(r.total_balance), csvValue: (r) => (Number(r.total_balance || 0) / 100).toFixed(2) },
              { key: 'share_pct', label: '% Portfolio', align: 'right', render: (r) => `${r.share_pct}%` },
            ]}
            totalsRow={{
              bucket: 'TOTAL',
              loan_count: totals.loan_count || 0,
              disbursed_principal: fmtMoney(totals.disbursed_principal || 0),
              outstanding_principal: fmtMoney(totals.outstanding_principal || 0),
              outstanding_interest: fmtMoney(totals.outstanding_interest || 0),
              total_balance: fmtMoney(totals.total_balance || 0),
              share_pct: '100%',
            }}
            exportName="Loan_Maturity_Bucket_Summary"
          />

          <DataTable<any>
            rowKey={(r) => String(r.loan_id)}
            rows={matRows}
            columns={matCols}
            searchPlaceholder="Filter loans by client, loan #, or bucket..."
            totalsRow={{
              loan_no: 'TOTAL',
              principal: fmtMoney(totals.disbursed_principal || 0),
              outstanding_principal: fmtMoney(totals.outstanding_principal || 0),
              outstanding_interest: fmtMoney(totals.outstanding_interest || 0),
              total_balance: fmtMoney(totals.total_balance || 0),
            }}
            exportName="Loan_Maturity_Profile"
            enablePrint
          />
        </div>
      );
    }

    if (selectedId === 'ifrs9_ecl' && data.stage_summary) {
      const saveEclConfig = async () => {
        try {
          await apiFetch('/api/reports/ifrs9_ecl/config', {
            method: 'PUT',
            json: {
              stage1_pd_pct: Number(eclCfg.stage1_pd_pct),
              past_due_pd_pct: Number(eclCfg.past_due_pd_pct),
              stage2_pd_pct: Number(eclCfg.stage2_pd_pct),
              stage3_pd_pct: Number(eclCfg.stage3_pd_pct),
              lgd_pct: Number(eclCfg.lgd_pct),
              auto_post_monthly: eclCfg.auto_post_monthly,
            },
          });
          await load('ifrs9_ecl');
        } catch (err) {
          onToast('error', err instanceof Error ? err.message : 'Failed to save IFRS 9 parameters.');
        }
      };

      const postEclToGl = async () => {
        setPostingEcl(true);
        try {
          const res = await apiFetch('/api/reports/ifrs9_ecl/post-provision', {
            method: 'POST',
            json: { as_of: asOf, month: eclMonth },
          });
          if (res?.report) setData(res.report);
        } catch (err) {
          onToast('error', err instanceof Error ? err.message : 'Failed to post ECL provision to GL.');
        } finally {
          setPostingEcl(false);
        }
      };

      const stageCols: ColumnDef<any>[] = [
        { key: 'stage', label: 'IFRS 9 Stage', render: (r) => <span className="font-semibold">{r.stage}</span> },
        { key: 'description', label: 'Criteria' },
        { key: 'loan_count', label: 'Loans', align: 'right' },
        { key: 'pd_pct', label: 'PD %', align: 'right', render: (r) => `${r.pd_pct}%` },
        { key: 'lgd_pct', label: 'LGD %', align: 'right', render: (r) => `${r.lgd_pct}%` },
        { key: 'gross_ead', label: 'Gross EAD', align: 'right', render: (r) => fmtMoney(r.gross_ead), csvValue: (r) => (Number(r.gross_ead || 0) / 100).toFixed(2) },
        { key: 'ecl_allowance', label: 'ECL Allowance', align: 'right', render: (r) => fmtMoney(r.ecl_allowance), csvValue: (r) => (Number(r.ecl_allowance || 0) / 100).toFixed(2) },
        { key: 'net_carrying_amount', label: 'Net Carrying Amt', align: 'right', render: (r) => fmtMoney(r.net_carrying_amount), csvValue: (r) => (Number(r.net_carrying_amount || 0) / 100).toFixed(2) },
        { key: 'coverage_pct', label: 'Coverage %', align: 'right', render: (r) => `${r.coverage_pct}%` },
      ];

      const loanCols: ColumnDef<any>[] = [
        { key: 'loan_no', label: 'Loan #' },
        { key: 'client_name', label: 'Client' },
        { key: 'disbursement_date', label: 'Disbursed' },
        { key: 'maturity_date', label: 'Maturity' },
        { key: 'location', label: 'Location' },
        { key: 'max_days_overdue', label: 'DPD', align: 'right' },
        {
          key: 'stage_label',
          label: 'Stage',
          render: (r) => {
            const label = r.stage_label || r.stage;
            const cls =
              r.stage === 'Stage 3'
                ? 'bg-rose-50 dark:bg-[#3E181E] text-rose-600 dark:text-[#F87171]'
                : r.stage === 'Stage 2' || (r.max_days_overdue || 0) > 0
                  ? 'bg-amber-50 dark:bg-[#3D2812] text-amber-700 dark:text-[#FBBF24]'
                  : 'bg-emerald-50 dark:bg-[#123829] text-emerald-700 dark:text-[#4ADE80]';
            return <span className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${cls}`}>{label}</span>;
          },
        },
        { key: 'ead_total', label: 'Gross EAD', align: 'right', render: (r) => fmtMoney(r.ead_total), csvValue: (r) => (Number(r.ead_total || 0) / 100).toFixed(2) },
        { key: 'pd_pct', label: 'PD %', align: 'right', render: (r) => `${r.pd_pct}%` },
        { key: 'ecl_amount', label: 'ECL Provision', align: 'right', render: (r) => fmtMoney(r.ecl_amount), csvValue: (r) => (Number(r.ecl_amount || 0) / 100).toFixed(2) },
        { key: 'net_carrying_amount', label: 'Net Carrying', align: 'right', render: (r) => fmtMoney(r.net_carrying_amount), csvValue: (r) => (Number(r.net_carrying_amount || 0) / 100).toFixed(2) },
      ];

      return (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Amortised Cost EAD</div>
              <div className="text-lg font-bold font-mono text-slate-900 dark:text-white">{fmtMoney(data.totals?.gross_ead || 0)}</div>
              <div className="text-[11px] text-slate-500 dark:text-[#8DA6C4]">Excludes {fmtMoney(data.unearned_interest_excluded || 0)} unearned int.</div>
            </div>
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Accrued Interest (1150)</div>
              <div className="text-lg font-bold font-mono text-blue-600 dark:text-[#60A5FA]">{fmtMoney(data.accrued_interest || 0)}</div>
              <div className="text-[11px] text-slate-500 dark:text-[#8DA6C4]">GL: {fmtMoney(data.posted_accrued_interest || 0)} | Var: {fmtMoney(data.accrued_interest_variance || 0)}</div>
            </div>
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Required ECL Allowance</div>
              <div className="text-lg font-bold font-mono text-rose-600 dark:text-[#F87171]">{fmtMoney(data.totals?.ecl_allowance || 0)}</div>
            </div>
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Net Carrying Amount</div>
              <div className="text-lg font-bold font-mono text-emerald-600 dark:text-[#4ADE80]">{fmtMoney(data.totals?.net_carrying_amount || 0)}</div>
            </div>
            <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">GL Allowance (1190) / Variance</div>
              <div className="text-sm font-bold font-mono text-blue-600 dark:text-[#60A5FA]">
                {fmtMoney(data.posted_allowance || 0)} / {fmtMoney(data.provision_variance || 0)}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 flex flex-wrap items-end justify-between gap-3 no-print">
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className={labelCls}>Current PD %</label>
                <input type="number" step="0.1" value={eclCfg.stage1_pd_pct} onChange={(e) => setEclCfg({ ...eclCfg, stage1_pd_pct: e.target.value })} className={`${inputCls} w-24`} />
              </div>
              <div>
                <label className={labelCls}>Past Due (1-29d) PD %</label>
                <input type="number" step="0.1" value={eclCfg.past_due_pd_pct} onChange={(e) => setEclCfg({ ...eclCfg, past_due_pd_pct: e.target.value })} className={`${inputCls} w-28`} />
              </div>
              <div>
                <label className={labelCls}>Stage 2 PD %</label>
                <input type="number" step="0.1" value={eclCfg.stage2_pd_pct} onChange={(e) => setEclCfg({ ...eclCfg, stage2_pd_pct: e.target.value })} className={`${inputCls} w-24`} />
              </div>
              <div>
                <label className={labelCls}>Stage 3 PD %</label>
                <input type="number" step="0.1" value={eclCfg.stage3_pd_pct} onChange={(e) => setEclCfg({ ...eclCfg, stage3_pd_pct: e.target.value })} className={`${inputCls} w-24`} />
              </div>
              <div>
                <label className={labelCls}>LGD %</label>
                <input type="number" step="0.1" value={eclCfg.lgd_pct} onChange={(e) => setEclCfg({ ...eclCfg, lgd_pct: e.target.value })} className={`${inputCls} w-24`} />
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-[#CBD5E1] px-2 py-2">
                <input
                  type="checkbox"
                  checked={eclCfg.auto_post_monthly}
                  onChange={(e) => setEclCfg({ ...eclCfg, auto_post_monthly: e.target.checked })}
                  className="rounded border-slate-300 dark:border-slate-600"
                />
                Auto-Post Monthly
              </label>
              <button type="button" onClick={saveEclConfig} className="px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]">
                Save Settings
              </button>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className={labelCls}>Posting Month</label>
                <input type="month" value={eclMonth} onChange={(e) => setEclMonth(e.target.value)} className={inputCls} />
              </div>
              <button
                type="button"
                disabled={postingEcl || ((data.provision_variance || 0) === 0 && (data.accrued_interest_variance || 0) === 0)}
                onClick={postEclToGl}
                className="px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
              >
                {postingEcl ? 'Posting...' : `Post Monthly Accrual & ECL (${eclMonth})`}
              </button>
            </div>
          </div>

          <DataTable<any>
            rowKey={(r) => r.stage}
            rows={data.stage_summary || []}
            columns={stageCols}
            totalsRow={{
              stage: 'TOTAL',
              loan_count: data.totals?.loan_count ?? 0,
              gross_ead: fmtMoney(data.totals?.gross_ead || 0),
              ecl_allowance: fmtMoney(data.totals?.ecl_allowance || 0),
              net_carrying_amount: fmtMoney(data.totals?.net_carrying_amount || 0),
              coverage_pct: `${data.totals?.coverage_pct ?? 0}%`,
            }}
            exportName="IFRS9_ECL_Stage_Summary"
          />

          <DataTable<any>
            rowKey={(r) => String(r.loan_id)}
            rows={data.rows || []}
            columns={loanCols}
            totalsRow={{
              loan_no: 'TOTAL',
              ead_total: fmtMoney(data.totals?.gross_ead || 0),
              ecl_amount: fmtMoney(data.totals?.ecl_allowance || 0),
              net_carrying_amount: fmtMoney(data.totals?.net_carrying_amount || 0),
            }}
            exportName="IFRS9_ECL_Loan_Schedule"
            enablePrint
          />

          {Array.isArray(data.posting_history) && data.posting_history.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[#8DA6C4]">
                Monthly ECL GL Posting History (1190 / 5050)
              </h4>
              <DataTable<any>
                rowKey={(r) => String(r.id)}
                rows={data.posting_history}
                columns={[
                  { key: 'entry_date', label: 'Posting Date' },
                  { key: 'reference', label: 'Reference' },
                  { key: 'description', label: 'Description' },
                  {
                    key: 'adjustment',
                    label: 'Net Charge / (Release)',
                    align: 'right',
                    render: (r) => (
                      <span className={r.adjustment < 0 ? 'text-emerald-600 dark:text-[#4ADE80] font-mono' : 'text-rose-600 dark:text-[#F87171] font-mono'}>
                        {fmtMoney(r.adjustment)}
                      </span>
                    ),
                  },
                ]}
              />
            </div>
          )}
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
          { key: 'disbursement_date', label: 'Disbursed' },
          { key: 'maturity_date', label: 'Maturity' },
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
          { key: 'disbursement_date', label: 'Disbursed' },
          { key: 'term_months', label: 'Term', align: 'right' },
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
          { key: 'disbursement_date', label: 'Disbursed' },
          { key: 'maturity_date', label: 'Maturity' },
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
          { key: 'disbursement_date', label: 'Disbursed' },
          { key: 'term_months', label: 'Term', align: 'right' },
          { key: 'maturity_date', label: 'Maturity' },
          { key: 'maturity_bucket', label: 'Maturity Bucket', render: (r) => <StatusBadge status={r.maturity_bucket || 'Pending'} /> },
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
          <div className="px-4 py-2.5 rounded-lg bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] text-sm font-semibold text-blue-600 dark:text-[#60A5FA]">
            {summaryLine}
          </div>
        )}
        <DataTable<any>
          rowKey={(_r, idx) => idx}
          rows={rows}
          columns={cols}
          searchPlaceholder="Filter report rows..."
          exportName={activeDef.title.replace(/^\d+\.\s*/, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '')}
          enablePrint
        />
      </div>
    );
  };

  return (
    <div className="space-y-4 print:block">
      <div className="space-y-4 print:w-full">
        <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-[260px] flex-1 max-w-md">
            <h1 className="text-lg font-bold text-slate-900 dark:text-white">{activeDef.title}</h1>
            <p className="text-xs text-slate-500 dark:text-[#8DA6C4] mb-2">Dynamic portfolio analytics &amp; CSV/print export</p>
            <div className="no-print">
              <label className={labelCls}>Portfolio Report (18)</label>
              <select
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                className={inputCls}
              >
                {REPORTS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2 no-print">
            {(activeDef.filter === 'as_of' || activeDef.filter === 'due_date') && (
              <div>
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
                <div>
                  <label className={labelCls}>From</label>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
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
              <div>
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
              <div>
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
              onClick={() => load(selectedId)}
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Run Report
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={!data}
              className="flex items-center gap-1.5 px-3 py-2 text-sm font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
            >
              <FileDown className="w-4 h-4" /> Export PDF
            </button>
            <button
              onClick={() => {
                const base = activeDef.title.replace(/^\d+\.\s*/, '');
                const suffix =
                  activeDef.filter === 'as_of' || activeDef.filter === 'due_date'
                    ? ` (As of ${asOf})`
                    : activeDef.filter === 'date_range' || activeDef.filter === 'location_summary'
                      ? ` (${dateFrom} to ${dateTo})`
                      : activeDef.filter === 'status' && statusFilter
                        ? ` (${statusFilter})`
                        : '';
                printWithTitle(`${base}${suffix}`);
              }}
              className="flex items-center gap-1.5 px-3 py-2 text-sm font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]"
            >
              <Printer className="w-4 h-4" /> Print
            </button>
          </div>
        </div>

        {renderBody()}
      </div>
    </div>
  );
}
