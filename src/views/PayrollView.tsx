import React, { useEffect, useState } from 'react';
import { Plus, Play, Send, DollarSign, Printer, Download, Trash2, Edit2, FileText } from 'lucide-react';
import { apiFetch, centsToInput, downloadCsv, fmtMoney, printPdfReport, todayStr } from '../lib/api';
import {
  DataTable,
  inputCls,
  labelCls,
  Modal,
  MoneyInput,
  StatusBadge,
  TabBar,
} from '../components/ui/Common';

function payslipExportRows(detail: any): string[][] {
  const employee = detail.employee || {};
  const period = detail.period || {};
  const rows: string[][] = [
    ['Employee', `${employee.first_name || ''} ${employee.last_name || ''} (${employee.employee_no || ''})`.trim(), ''],
    ['Department', employee.department || '-', ''],
    ['Pay Period', period.period_label || '', ''],
    ['Pay Date', period.pay_date || '', ''],
  ];
  for (const line of detail.lines.filter((item: any) => item.line_type === 'Earning')) {
    rows.push(['Earning', line.label, fmtMoney(line.amount)]);
  }
  rows.push(['Gross Pay', '', fmtMoney(detail.payslip.gross_pay)]);
  for (const line of detail.lines.filter((item: any) => item.line_type === 'Deduction')) {
    rows.push(['Deduction', line.label, fmtMoney(line.amount)]);
  }
  rows.push(['Net Pay', '', fmtMoney(detail.payslip.net_pay)]);
  for (const leave of detail.leave_summary || []) {
    rows.push([
      'Leave Balance',
      `${leave.leave_type_name}: opening ${leave.opening_balance}, accrued ${leave.accrued}, taken ${leave.taken}`,
      String(leave.closing_balance),
    ]);
  }
  return rows;
}

function payslipExportDetails(detail: any): Array<[string, unknown]> {
  const employee = detail.employee || {};
  const period = detail.period || {};
  return [
    ['Employee', `${employee.first_name || ''} ${employee.last_name || ''}`.trim()],
    ['Employee number', employee.employee_no],
    ['Department', employee.department || '—'],
    ['Pay period', period.period_label],
    ['Pay date', period.pay_date],
    ['National ID / TIN', [employee.national_id, employee.tin].filter(Boolean).join(' / ') || '—'],
  ];
}

export function PayrollView({
  company,
  onToast,
}: {
  company: Record<string, string>;
  onToast: (t: 'success' | 'error' | 'info', m: string) => void;
}) {
  const today = todayStr();
  const [tab, setTab] = useState('employees');

  const [employees, setEmployees] = useState<any[]>([]);
  const [periods, setPeriods] = useState<any[]>([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState('');
  const [payslipsData, setPayslipsData] = useState<any | null>(null);
  const [payslipDetail, setPayslipDetail] = useState<any | null>(null);

  // Employee modal
  const [empModal, setEmpModal] = useState(false);
  const [editEmp, setEditEmp] = useState<any | null>(null);
  const [empForm, setEmpForm] = useState({
    first_name: '',
    last_name: '',
    national_id: '',
    nssa_number: '',
    tax_number: '',
    department: '',
    job_title: '',
    hire_date: today,
    basic_salary: '',
    pay_currency: 'USD',
    bank_name: '',
    bank_account_no: '',
    is_nssa_exempt: false,
    is_elderly_or_disabled: false,
  });

  // Employee recurring / one-off items modal
  const [itemsEmp, setItemsEmp] = useState<any | null>(null);
  const [empItems, setEmpItems] = useState<any | null>(null);
  const [newEarn, setNewEarn] = useState({ label: '', amount: '', taxable: true, nssa_applicable: false, one_off: false });
  const [newDed, setNewDed] = useState({ label: '', amount: '', pre_tax: false, one_off: false });

  // New period modal
  const [periodModal, setPeriodModal] = useState(false);
  const [pLabel, setPLabel] = useState(`${today.slice(0, 7)} Monthly Payroll`);
  const [pStart, setPStart] = useState(`${today.slice(0, 7)}-01`);
  const [pEnd, setPEnd] = useState(today);
  const [pPay, setPPay] = useState(today);

  // Remittance modal
  const [remitModal, setRemitModal] = useState(false);
  const [remitAcc, setRemitAcc] = useState('2100');
  const [remitAmt, setRemitAmt] = useState('');
  const [remitDate, setRemitDate] = useState(today);
  const [remitRef, setRemitRef] = useState('');

  // Leave state
  const [leaveTypes, setLeaveTypes] = useState<any[]>([]);
  const [leaveTaken, setLeaveTaken] = useState<any[]>([]);
  const [leaveSummary, setLeaveSummary] = useState<any[]>([]);
  const [leaveForm, setLeaveForm] = useState({
    employee_id: '',
    leave_type_id: '',
    date_from: today,
    date_to: today,
    days: '1',
    notes: '',
  });
  const [obForm, setObForm] = useState({ employee_id: '', leave_type_id: '', opening_balance: '0', as_of_date: today });

  // Reports
  const [payeSched, setPayeSched] = useState<any[]>([]);
  const [nssaSched, setNssaSched] = useState<any[]>([]);

  // Settings & Tax bands
  const [paySettings, setPaySettings] = useState<Record<string, string>>({});
  const [taxBands, setTaxBands] = useState<Array<{ lower_bound: string; upper_bound: string; rate: string; deduct: string }>>([]);

  const loadBase = async () => {
    try {
      const [emps, pds, lTypes, setRes] = await Promise.all([
        apiFetch<any[]>('/api/payroll/employees'),
        apiFetch<any[]>('/api/payroll/periods'),
        apiFetch<any[]>('/api/payroll/leave/types'),
        apiFetch<{ settings: Array<{ key: string; value: string }>; tax_bands: any[] }>('/api/payroll/settings'),
      ]);
      setEmployees(emps);
      setPeriods(pds);
      if (!selectedPeriodId && pds.length > 0) setSelectedPeriodId(String(pds[0].id));
      setLeaveTypes(lTypes);
      if (!leaveForm.leave_type_id && lTypes.length > 0) {
        setLeaveForm((f) => ({ ...f, leave_type_id: String(lTypes[0].id) }));
        setObForm((f) => ({ ...f, leave_type_id: String(lTypes[0].id) }));
      }
      const sObj: Record<string, string> = {};
      for (const s of setRes.settings) {
        if (s.key === 'nssa_ceiling' || s.key === 'elderly_disabled_credit_annual') {
          sObj[s.key] = (Number(s.value || 0) / 100).toFixed(2);
        } else {
          sObj[s.key] = s.value;
        }
      }
      setPaySettings(sObj);
      setTaxBands(
        setRes.tax_bands.map((b: any) => ({
          lower_bound: (b.lower_bound / 100).toFixed(2),
          upper_bound: b.upper_bound !== null ? (b.upper_bound / 100).toFixed(2) : '',
          rate: String(b.rate),
          deduct: (b.deduct / 100).toFixed(2),
        }))
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load payroll.');
    }
  };

  useEffect(() => {
    loadBase();
  }, []);

  const loadPeriodPayslips = async (pid = selectedPeriodId) => {
    if (!pid) return setPayslipsData(null);
    const res = await apiFetch(`/api/payroll/periods/${pid}/payslips`);
    setPayslipsData(res);
  };

  const loadLeaveData = async () => {
    const [taken, sum] = await Promise.all([
      apiFetch<any[]>('/api/payroll/leave/taken'),
      apiFetch<any[]>(`/api/payroll/leave/summary?as_of=${today}`),
    ]);
    setLeaveTaken(taken);
    setLeaveSummary(sum);
  };

  const loadReports = async (pid = selectedPeriodId) => {
    if (!pid) return;
    const [p, n] = await Promise.all([
      apiFetch<any[]>(`/api/payroll/periods/${pid}/paye-schedule`),
      apiFetch<any[]>(`/api/payroll/periods/${pid}/nssa-p4`),
    ]);
    setPayeSched(p);
    setNssaSched(n);
  };

  useEffect(() => {
    if (tab === 'run') loadPeriodPayslips();
    if (tab === 'leave') loadLeaveData();
    if (tab === 'reports') loadReports();
  }, [tab, selectedPeriodId]);

  const openEmpModal = (emp?: any) => {
    if (emp) {
      setEditEmp(emp);
      setEmpForm({
        first_name: emp.first_name,
        last_name: emp.last_name,
        national_id: emp.national_id || '',
        nssa_number: emp.nssa_number || '',
        tax_number: emp.tax_number || '',
        department: emp.department || '',
        job_title: emp.job_title || '',
        hire_date: emp.hire_date || today,
        basic_salary: centsToInput(emp.basic_salary),
        pay_currency: emp.pay_currency || 'USD',
        bank_name: emp.bank_name || '',
        bank_account_no: emp.bank_account_no || '',
        is_nssa_exempt: Boolean(emp.is_nssa_exempt),
        is_elderly_or_disabled: Boolean(emp.is_elderly_or_disabled),
      });
    } else {
      setEditEmp(null);
      setEmpForm({
        first_name: '',
        last_name: '',
        national_id: '',
        nssa_number: '',
        tax_number: '',
        department: '',
        job_title: '',
        hire_date: today,
        basic_salary: '',
        pay_currency: 'USD',
        bank_name: '',
        bank_account_no: '',
        is_nssa_exempt: false,
        is_elderly_or_disabled: false,
      });
    }
    setEmpModal(true);
  };

  const saveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editEmp) {
        await apiFetch(`/api/payroll/employees/${editEmp.id}`, { method: 'PUT', json: empForm });
        onToast('success', 'Employee updated.');
      } else {
        await apiFetch('/api/payroll/employees', { method: 'POST', json: empForm });
        onToast('success', 'Employee created.');
      }
      setEmpModal(false);
      loadBase();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Save failed.');
    }
  };

  const openEmpItems = async (emp: any) => {
    setItemsEmp(emp);
    const res = await apiFetch(
      `/api/payroll/employees/${emp.id}/items${selectedPeriodId ? `?period_id=${selectedPeriodId}` : ''}`
    );
    setEmpItems(res);
  };

  const addEmpEarning = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemsEmp) return;
    try {
      await apiFetch(`/api/payroll/employees/${itemsEmp.id}/earnings`, {
        method: 'POST',
        json: {
          label: newEarn.label,
          amount: newEarn.amount,
          taxable: newEarn.taxable,
          nssa_applicable: newEarn.nssa_applicable,
          payroll_period_id: newEarn.one_off && selectedPeriodId ? Number(selectedPeriodId) : undefined,
        },
      });
      setNewEarn({ label: '', amount: '', taxable: true, nssa_applicable: false, one_off: false });
      openEmpItems(itemsEmp);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed.');
    }
  };

  const addEmpDeduction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemsEmp) return;
    try {
      await apiFetch(`/api/payroll/employees/${itemsEmp.id}/deductions`, {
        method: 'POST',
        json: {
          label: newDed.label,
          amount: newDed.amount,
          pre_tax: newDed.pre_tax,
          payroll_period_id: newDed.one_off && selectedPeriodId ? Number(selectedPeriodId) : undefined,
        },
      });
      setNewDed({ label: '', amount: '', pre_tax: false, one_off: false });
      openEmpItems(itemsEmp);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed.');
    }
  };

  const createPeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const p = await apiFetch<any>('/api/payroll/periods', {
        method: 'POST',
        json: { period_label: pLabel, period_start: pStart, period_end: pEnd, pay_date: pPay },
      });
      setPeriodModal(false);
      await loadBase();
      setSelectedPeriodId(String(p.id));
      onToast('success', 'Payroll period created.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed.');
    }
  };

  const runGenerate = async () => {
    if (!selectedPeriodId) return;
    try {
      await apiFetch(`/api/payroll/periods/${selectedPeriodId}/generate`, { method: 'POST' });
      onToast('success', 'Payslips generated & monthly leave accrued.');
      loadBase();
      loadPeriodPayslips();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Generation failed.');
    }
  };

  const postToGl = async () => {
    try {
      await apiFetch(`/api/payroll/periods/${selectedPeriodId}/post-gl`, { method: 'POST' });
      onToast('success', 'Payroll accrued and posted to General Ledger.');
      loadBase();
      loadPeriodPayslips();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Post to GL failed.');
    }
  };

  const paySalaries = async () => {
    try {
      await apiFetch(`/api/payroll/periods/${selectedPeriodId}/pay-salaries`, {
        method: 'POST',
        json: { payment_date: today },
      });
      onToast('success', 'Net salaries paid (Dr 2180 / Cr 1000).');
      loadBase();
      loadPeriodPayslips();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Payment failed.');
    }
  };

  const submitRemittance = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/payroll/remit', {
        method: 'POST',
        json: {
          liability_account_code: remitAcc,
          amount: remitAmt,
          remit_date: remitDate,
          reference: remitRef,
        },
      });
      onToast('success', 'Statutory liability remitted.');
      setRemitModal(false);
      setRemitAmt('');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Remittance failed.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="no-print">
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">Zimbabwe Payroll &amp; Leave</h2>
        <p className="text-xs text-slate-500 dark:text-[#8DA6C4]">ZIMRA PAYE, 3% AIDS Levy, NSSA (4.5% capped), 1% ZIMDEF, Leave accruals &amp; GL posting</p>
      </div>

      <TabBar
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'employees', label: 'Employees' },
          { id: 'run', label: 'Payroll Run' },
          { id: 'leave', label: 'Leave Management' },
          { id: 'reports', label: 'PAYE & NSSA P4 Reports' },
          { id: 'rates', label: 'Statutory Rates' },
          { id: 'bands', label: 'PAYE Tax Bands' },
        ]}
      />

      {/* EMPLOYEES */}
      {tab === 'employees' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button onClick={() => openEmpModal()} className="flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">
              <Plus className="w-4 h-4" /> New Employee
            </button>
          </div>
          <DataTable<any>
            rowKey={(r) => r.id}
            rows={employees}
            exportName="employees"
            searchPlaceholder="Search employees..."
            columns={[
              { key: 'employee_no', label: 'Emp #' },
              { key: 'name', label: 'Full Name', render: (r) => <span className="font-semibold text-slate-900 dark:text-white">{r.first_name} {r.last_name}</span>, csvValue: (r) => `${r.first_name} ${r.last_name}` },
              { key: 'department', label: 'Department' },
              { key: 'job_title', label: 'Job Title' },
              { key: 'basic_salary', label: 'Basic Salary', align: 'right', render: (r) => fmtMoney(r.basic_salary), csvValue: (r) => (r.basic_salary / 100).toFixed(2) },
              { key: 'nssa_number', label: 'NSSA #' },
              { key: 'tax_number', label: 'TIN' },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            ]}
            renderActions={(e) => (
              <div className="inline-flex gap-1.5">
                <button onClick={() => openEmpItems(e)} className="px-2.5 py-1 text-xs font-medium rounded bg-blue-50 dark:bg-[#14263D] text-blue-600 dark:text-[#60A5FA] hover:bg-blue-100 dark:hover:bg-[#1E3A5F]">
                  Allowances / Ded.
                </button>
                <button onClick={() => openEmpModal(e)} className="p-1.5 rounded bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]">
                  <Edit2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          />
        </div>
      )}

      {/* PAYROLL RUN */}
      {tab === 'run' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 flex flex-wrap items-end justify-between gap-3 no-print">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className={labelCls}>Payroll Period</label>
                <select value={selectedPeriodId} onChange={(e) => setSelectedPeriodId(e.target.value)} className={inputCls}>
                  <option value="">-- Select Period --</option>
                  {periods.map((p) => (
                    <option key={p.id} value={p.id}>{p.period_label} ({p.status})</option>
                  ))}
                </select>
              </div>
              <button onClick={() => setPeriodModal(true)} className="px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]">
                + New Period
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={runGenerate} disabled={!selectedPeriodId} className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40">
                <Play className="w-3.5 h-3.5" /> Generate Payslips
              </button>
              <button onClick={postToGl} disabled={payslipsData?.period?.status !== 'Processed'} className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 disabled:opacity-40">
                <Send className="w-3.5 h-3.5" /> Post to GL
              </button>
              <button onClick={paySalaries} disabled={payslipsData?.period?.status !== 'Posted'} className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-40">
                <DollarSign className="w-3.5 h-3.5" /> Pay Net Salaries
              </button>
              <button onClick={() => setRemitModal(true)} className="px-3 py-2 text-xs font-semibold rounded-lg bg-blue-50 dark:bg-[#14263D] text-blue-600 dark:text-[#60A5FA] hover:bg-blue-100 dark:hover:bg-[#1E3A5F]">
                Remit Statutory
              </button>
            </div>
          </div>

          {payslipsData?.summary && (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
              {[
                ['Headcount', String(payslipsData.summary.headcount)],
                ['Gross Pay', fmtMoney(payslipsData.summary.gross_pay)],
                ['PAYE + AIDS Levy', fmtMoney(payslipsData.summary.paye + payslipsData.summary.aids_levy)],
                ['NSSA Total (Emp+Er)', fmtMoney(payslipsData.summary.nssa_employee + payslipsData.summary.nssa_employer)],
                ['ZIMDEF (1%)', fmtMoney(payslipsData.summary.zimdef_employer)],
                ['Net Pay', fmtMoney(payslipsData.summary.net_pay)],
              ].map(([lbl, val]) => (
                <div key={lbl} className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-3">
                  <div className="text-[11px] text-slate-500 dark:text-[#8DA6C4]">{lbl}</div>
                  <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">{val}</div>
                </div>
              ))}
            </div>
          )}

          <DataTable<any>
            rowKey={(r) => r.id}
            rows={payslipsData?.payslips || []}
            exportName="payslips"
            columns={[
              { key: 'employee_no', label: 'Emp #' },
              { key: 'name', label: 'Employee', render: (r) => `${r.first_name} ${r.last_name}`, csvValue: (r) => `${r.first_name} ${r.last_name}` },
              { key: 'gross_pay', label: 'Gross', align: 'right', render: (r) => fmtMoney(r.gross_pay) },
              { key: 'nssa_employee', label: 'NSSA Emp', align: 'right', render: (r) => fmtMoney(r.nssa_employee) },
              { key: 'paye', label: 'PAYE', align: 'right', render: (r) => fmtMoney(r.paye) },
              { key: 'aids_levy', label: 'AIDS Levy', align: 'right', render: (r) => fmtMoney(r.aids_levy) },
              { key: 'other_deductions', label: 'Other Ded.', align: 'right', render: (r) => fmtMoney(r.other_deductions) },
              { key: 'net_pay', label: 'Net Pay', align: 'right', render: (r) => <span className="font-bold text-emerald-600 dark:text-[#4ADE80]">{fmtMoney(r.net_pay)}</span> },
            ]}
            renderActions={(p) => (
              <button
                onClick={async () => setPayslipDetail(await apiFetch(`/api/payroll/payslips/${p.id}`))}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-blue-50 dark:bg-[#14263D] text-blue-600 dark:text-[#60A5FA] hover:bg-blue-100 dark:hover:bg-[#1E3A5F]"
              >
                <FileText className="w-3.5 h-3.5" /> View Payslip
              </button>
            )}
          />
        </div>
      )}

      {/* LEAVE MANAGEMENT */}
      {tab === 'leave' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiFetch('/api/payroll/leave/taken', { method: 'POST', json: leaveForm });
                  onToast('success', 'Leave recorded.');
                  loadLeaveData();
                } catch (err) {
                  onToast('error', err instanceof Error ? err.message : 'Failed.');
                }
              }}
              className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-3"
            >
              <h3 className="text-sm font-bold text-blue-600 dark:text-[#60A5FA]">Record Leave Taken</h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Employee</label>
                  <select required value={leaveForm.employee_id} onChange={(e) => setLeaveForm({ ...leaveForm, employee_id: e.target.value })} className={inputCls}>
                    <option value="">-- Select --</option>
                    {employees.filter((e) => e.status === 'Active').map((e) => (
                      <option key={e.id} value={e.id}>{e.employee_no} - {e.first_name} {e.last_name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Leave Type</label>
                  <select value={leaveForm.leave_type_id} onChange={(e) => setLeaveForm({ ...leaveForm, leave_type_id: e.target.value })} className={inputCls}>
                    {leaveTypes.map((lt) => (
                      <option key={lt.id} value={lt.id}>{lt.name} ({lt.accrual_days_per_month}/mo)</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>From</label>
                  <input type="date" value={leaveForm.date_from} onChange={(e) => setLeaveForm({ ...leaveForm, date_from: e.target.value })} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>To</label>
                  <input type="date" value={leaveForm.date_to} onChange={(e) => setLeaveForm({ ...leaveForm, date_to: e.target.value })} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Working Days</label>
                  <input type="number" step="0.5" min="0.5" value={leaveForm.days} onChange={(e) => setLeaveForm({ ...leaveForm, days: e.target.value })} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Notes</label>
                  <input value={leaveForm.notes} onChange={(e) => setLeaveForm({ ...leaveForm, notes: e.target.value })} className={inputCls} />
                </div>
              </div>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">Record Leave</button>
            </form>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiFetch('/api/payroll/leave/opening-balance', { method: 'POST', json: obForm });
                  onToast('success', 'Opening balance set.');
                  loadLeaveData();
                } catch (err) {
                  onToast('error', err instanceof Error ? err.message : 'Failed.');
                }
              }}
              className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-3"
            >
              <h3 className="text-sm font-bold text-amber-600 dark:text-[#FBBF24]">Set Employee Opening Leave Balance</h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Employee</label>
                  <select required value={obForm.employee_id} onChange={(e) => setObForm({ ...obForm, employee_id: e.target.value })} className={inputCls}>
                    <option value="">-- Select --</option>
                    {employees.filter((e) => e.status === 'Active').map((e) => (
                      <option key={e.id} value={e.id}>{e.employee_no} - {e.first_name} {e.last_name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Leave Type</label>
                  <select value={obForm.leave_type_id} onChange={(e) => setObForm({ ...obForm, leave_type_id: e.target.value })} className={inputCls}>
                    {leaveTypes.map((lt) => (
                      <option key={lt.id} value={lt.id}>{lt.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Opening Days</label>
                  <input type="number" step="0.25" value={obForm.opening_balance} onChange={(e) => setObForm({ ...obForm, opening_balance: e.target.value })} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>As Of Date</label>
                  <input type="date" value={obForm.as_of_date} onChange={(e) => setObForm({ ...obForm, as_of_date: e.target.value })} className={inputCls} />
                </div>
              </div>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white">Save Opening Balance</button>
            </form>
          </div>

          <DataTable<any>
            rowKey={(r) => `${r.employee_id}-${r.leave_type_id}`}
            rows={leaveSummary}
            exportName="leave_balances"
            columns={[
              { key: 'employee_no', label: 'Emp #' },
              { key: 'employee_name', label: 'Employee' },
              { key: 'leave_type', label: 'Leave Type' },
              { key: 'opening_balance', label: 'Opening', align: 'right' },
              { key: 'as_of_date', label: 'Anchor Date' },
              { key: 'current_balance', label: 'Current Balance (days)', align: 'right', render: (r) => <span className="font-bold text-blue-600 dark:text-[#60A5FA]">{r.current_balance}</span> },
            ]}
          />

          <DataTable<any>
            rowKey={(r) => r.id}
            rows={leaveTaken}
            columns={[
              { key: 'employee_no', label: 'Emp #' },
              { key: 'employee_name', label: 'Employee' },
              { key: 'leave_type_name', label: 'Leave Type' },
              { key: 'date_from', label: 'From' },
              { key: 'date_to', label: 'To' },
              { key: 'days', label: 'Days', align: 'right' },
              { key: 'notes', label: 'Notes' },
            ]}
            renderActions={(r) => (
              <button
                onClick={async () => {
                  await apiFetch(`/api/payroll/leave/taken/${r.id}`, { method: 'DELETE' });
                  loadLeaveData();
                }}
                className="p-1.5 rounded bg-rose-50 dark:bg-[#3E181E] text-rose-600 dark:text-[#F87171] hover:bg-rose-100 dark:hover:bg-[#55222B]"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          />
        </div>
      )}

      {/* REPORTS */}
      {tab === 'reports' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 flex items-end gap-3">
            <div>
              <label className={labelCls}>Payroll Period</label>
              <select value={selectedPeriodId} onChange={(e) => setSelectedPeriodId(e.target.value)} className={inputCls}>
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>{p.period_label}</option>
                ))}
              </select>
            </div>
            <button onClick={() => loadReports()} className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">
              Refresh Schedules
            </button>
          </div>
          <h3 className="text-sm font-bold text-blue-600 dark:text-[#93C5FD]">ZIMRA PAYE &amp; 3% AIDS Levy Remittance Schedule</h3>
          <DataTable<any>
            rowKey={(r) => r.employee_no}
            rows={payeSched}
            exportName="paye_remittance_schedule"
            enablePrint
            columns={[
              { key: 'employee_no', label: 'Emp #' },
              { key: 'name', label: 'Employee', render: (r) => `${r.first_name} ${r.last_name}`, csvValue: (r) => `${r.first_name} ${r.last_name}` },
              { key: 'tax_number', label: 'TIN' },
              { key: 'taxable_income', label: 'Taxable Income', align: 'right', render: (r) => fmtMoney(r.taxable_income) },
              { key: 'paye', label: 'PAYE', align: 'right', render: (r) => fmtMoney(r.paye) },
              { key: 'aids_levy', label: 'AIDS Levy', align: 'right', render: (r) => fmtMoney(r.aids_levy) },
            ]}
          />
          <h3 className="text-sm font-bold text-blue-600 dark:text-[#93C5FD]">NSSA P4 Schedule</h3>
          <DataTable<any>
            rowKey={(r) => r.employee_no}
            rows={nssaSched}
            exportName="nssa_p4_schedule"
            enablePrint
            columns={[
              { key: 'employee_no', label: 'Emp #' },
              { key: 'name', label: 'Employee', render: (r) => `${r.first_name} ${r.last_name}`, csvValue: (r) => `${r.first_name} ${r.last_name}` },
              { key: 'nssa_number', label: 'NSSA #' },
              { key: 'nssa_insurable', label: 'Insurable Earnings', align: 'right', render: (r) => fmtMoney(r.nssa_insurable) },
              { key: 'nssa_employee', label: 'Employee (4.5%)', align: 'right', render: (r) => fmtMoney(r.nssa_employee) },
              { key: 'nssa_employer', label: 'Employer (4.5%)', align: 'right', render: (r) => fmtMoney(r.nssa_employer) },
              { key: 'nssa_total', label: 'Total NSSA', align: 'right', render: (r) => fmtMoney(r.nssa_total) },
            ]}
          />
        </div>
      )}

      {/* STATUTORY RATES */}
      {tab === 'rates' && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiFetch('/api/payroll/settings', { method: 'PUT', json: paySettings });
              onToast('success', 'Statutory rates updated.');
            } catch (err) {
              onToast('error', err instanceof Error ? err.message : 'Save failed.');
            }
          }}
          className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-5 grid grid-cols-1 sm:grid-cols-3 gap-4"
        >
          {[
            ['nssa_employee_rate', 'NSSA Employee Rate (e.g. 0.045 = 4.5%)'],
            ['nssa_employer_rate', 'NSSA Employer Rate (e.g. 0.045 = 4.5%)'],
            ['nssa_ceiling', 'NSSA Insurable Monthly Ceiling ($)'],
            ['zimdef_rate', 'ZIMDEF Rate (e.g. 0.01 = 1%)'],
            ['aids_levy_rate', 'AIDS Levy Rate on PAYE (e.g. 0.03 = 3%)'],
            ['elderly_disabled_credit_annual', 'Elderly / Disabled Annual Tax Credit ($)'],
          ].map(([k, lbl]) => (
            <div key={k}>
              <label className={labelCls}>{lbl}</label>
              <input
                value={paySettings[k] || ''}
                onChange={(e) => setPaySettings({ ...paySettings, [k]: e.target.value })}
                className={inputCls}
              />
            </div>
          ))}
          <div className="sm:col-span-3 flex justify-end">
            <button type="submit" className="px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white">
              Save Statutory Rates
            </button>
          </div>
        </form>
      )}

      {/* PAYE TAX BANDS */}
      {tab === 'bands' && (
        <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-3">
          <div className="text-sm font-bold text-blue-600 dark:text-[#93C5FD]">ZIMRA Monthly USD PAYE Progressive Tax Bands</div>
          <table className="w-full text-sm tabular-nums">
            <thead className="bg-slate-50 dark:bg-[#12243A] text-slate-600 dark:text-[#93C5FD] text-xs uppercase border-b border-slate-200 dark:border-[#1E3552]">
              <tr>
                <th className="p-2 text-left">Lower Bound ($)</th>
                <th className="p-2 text-left">Upper Bound ($; blank = max)</th>
                <th className="p-2 text-left">Rate (decimal e.g. 0.20)</th>
                <th className="p-2 text-left">Deduct Constant ($)</th>
                <th className="p-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#17304D]">
              {taxBands.map((b, i) => (
                <tr key={i}>
                  <td className="p-1.5"><input value={b.lower_bound} onChange={(e) => { const n = [...taxBands]; n[i].lower_bound = e.target.value; setTaxBands(n); }} className={inputCls} /></td>
                  <td className="p-1.5"><input value={b.upper_bound} onChange={(e) => { const n = [...taxBands]; n[i].upper_bound = e.target.value; setTaxBands(n); }} className={inputCls} /></td>
                  <td className="p-1.5"><input value={b.rate} onChange={(e) => { const n = [...taxBands]; n[i].rate = e.target.value; setTaxBands(n); }} className={inputCls} /></td>
                  <td className="p-1.5"><input value={b.deduct} onChange={(e) => { const n = [...taxBands]; n[i].deduct = e.target.value; setTaxBands(n); }} className={inputCls} /></td>
                  <td className="p-1.5">
                    <button onClick={() => setTaxBands(taxBands.filter((_, idx) => idx !== i))} className="p-1.5 rounded bg-rose-50 dark:bg-[#3E181E] text-rose-600 dark:text-[#F87171] hover:bg-rose-100 dark:hover:bg-[#55222B]"><Trash2 className="w-3.5 h-3.5" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-between pt-2">
            <button onClick={() => setTaxBands([...taxBands, { lower_bound: '0', upper_bound: '', rate: '0', deduct: '0' }])} className="px-3 py-1.5 text-xs font-semibold rounded bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200 dark:hover:bg-[#1E3A5F]">+ Add Band</button>
            <button
              onClick={async () => {
                try {
                  await apiFetch('/api/payroll/tax-bands', { method: 'PUT', json: { currency: 'USD', bands: taxBands } });
                  onToast('success', 'PAYE tax bands updated.');
                } catch (err) {
                  onToast('error', err instanceof Error ? err.message : 'Failed.');
                }
              }}
              className="px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              Save PAYE Tax Bands
            </button>
          </div>
        </div>
      )}

      {/* Employee Modal */}
      <Modal open={empModal} title={editEmp ? 'Edit Employee' : 'New Employee'} onClose={() => setEmpModal(false)} widthClass="max-w-2xl">
        <form onSubmit={saveEmployee} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div><label className={labelCls}>First Name *</label><input required value={empForm.first_name} onChange={(e) => setEmpForm({ ...empForm, first_name: e.target.value })} className={inputCls} /></div>
          <div><label className={labelCls}>Last Name *</label><input required value={empForm.last_name} onChange={(e) => setEmpForm({ ...empForm, last_name: e.target.value })} className={inputCls} /></div>
          <div><label className={labelCls}>Basic Monthly Salary ($) *</label><MoneyInput value={empForm.basic_salary} onChange={(v) => setEmpForm({ ...empForm, basic_salary: v })} /></div>
          <div><label className={labelCls}>Hire Date</label><input type="date" value={empForm.hire_date} onChange={(e) => setEmpForm({ ...empForm, hire_date: e.target.value })} className={inputCls} /></div>
          <div><label className={labelCls}>Department</label><input value={empForm.department} onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })} className={inputCls} /></div>
          <div><label className={labelCls}>Job Title</label><input value={empForm.job_title} onChange={(e) => setEmpForm({ ...empForm, job_title: e.target.value })} className={inputCls} /></div>
          <div><label className={labelCls}>National ID</label><input value={empForm.national_id} onChange={(e) => setEmpForm({ ...empForm, national_id: e.target.value })} className={inputCls} /></div>
          <div><label className={labelCls}>NSSA Number</label><input value={empForm.nssa_number} onChange={(e) => setEmpForm({ ...empForm, nssa_number: e.target.value })} className={inputCls} /></div>
          <div><label className={labelCls}>ZIMRA TIN</label><input value={empForm.tax_number} onChange={(e) => setEmpForm({ ...empForm, tax_number: e.target.value })} className={inputCls} /></div>
          <div><label className={labelCls}>Bank &amp; Account</label><input value={empForm.bank_account_no} onChange={(e) => setEmpForm({ ...empForm, bank_account_no: e.target.value })} className={inputCls} /></div>
          <div className="sm:col-span-2 flex gap-5 pt-1">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-[#CBD5E1]"><input type="checkbox" checked={empForm.is_nssa_exempt} onChange={(e) => setEmpForm({ ...empForm, is_nssa_exempt: e.target.checked })} /> NSSA Exempt</label>
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-[#CBD5E1]"><input type="checkbox" checked={empForm.is_elderly_or_disabled} onChange={(e) => setEmpForm({ ...empForm, is_elderly_or_disabled: e.target.checked })} /> Elderly / Disabled Tax Credit</label>
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEmpModal(false)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]">Cancel</button>
            <button type="submit" className="px-5 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">Save Employee</button>
          </div>
        </form>
      </Modal>

      {/* Allowances / Deductions Modal */}
      <Modal open={Boolean(itemsEmp)} title={`Allowances & Deductions — ${itemsEmp?.first_name} ${itemsEmp?.last_name}`} onClose={() => setItemsEmp(null)} widthClass="max-w-2xl">
        {empItems && (
          <div className="space-y-5">
            <form onSubmit={addEmpEarning} className="space-y-2 border-b border-slate-200 dark:border-[#1E3552] pb-4">
              <div className="text-xs font-bold text-emerald-600 dark:text-[#4ADE80] uppercase">Earnings / Allowances</div>
              <div className="grid grid-cols-3 gap-2">
                <input required placeholder="Label (e.g. Housing)" value={newEarn.label} onChange={(e) => setNewEarn({ ...newEarn, label: e.target.value })} className={inputCls} />
                <MoneyInput value={newEarn.amount} onChange={(v) => setNewEarn({ ...newEarn, amount: v })} />
                <button type="submit" className="px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white">+ Add Earning</button>
              </div>
              <div className="flex gap-4 text-xs text-slate-700 dark:text-[#CBD5E1]">
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={newEarn.taxable} onChange={(e) => setNewEarn({ ...newEarn, taxable: e.target.checked })} /> Taxable</label>
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={newEarn.nssa_applicable} onChange={(e) => setNewEarn({ ...newEarn, nssa_applicable: e.target.checked })} /> NSSA Applicable</label>
              </div>
              {empItems.earnings.map((e: any) => (
                <div key={e.id} className="flex justify-between items-center text-xs bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552] px-3 py-1.5 rounded">
                  <span>{e.label} ({fmtMoney(e.amount)})</span>
                  <button type="button" onClick={async () => { await apiFetch(`/api/payroll/earnings/${e.id}`, { method: 'DELETE' }); openEmpItems(itemsEmp); }} className="text-rose-600 dark:text-[#F87171]">Remove</button>
                </div>
              ))}
            </form>

            <form onSubmit={addEmpDeduction} className="space-y-2">
              <div className="text-xs font-bold text-rose-600 dark:text-[#F87171] uppercase">Deductions</div>
              <div className="grid grid-cols-3 gap-2">
                <input required placeholder="Label (e.g. Medical Aid)" value={newDed.label} onChange={(e) => setNewDed({ ...newDed, label: e.target.value })} className={inputCls} />
                <MoneyInput value={newDed.amount} onChange={(v) => setNewDed({ ...newDed, amount: v })} />
                <button type="submit" className="px-3 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">+ Add Deduction</button>
              </div>
              <label className="inline-flex items-center gap-1 text-xs text-slate-700 dark:text-[#CBD5E1]"><input type="checkbox" checked={newDed.pre_tax} onChange={(e) => setNewDed({ ...newDed, pre_tax: e.target.checked })} /> Pre-Tax (e.g. Pension / Medical)</label>
              {empItems.deductions.map((d: any) => (
                <div key={d.id} className="flex justify-between items-center text-xs bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552] px-3 py-1.5 rounded">
                  <span>{d.label} ({fmtMoney(d.amount)})</span>
                  <button type="button" onClick={async () => { await apiFetch(`/api/payroll/deductions/${d.id}`, { method: 'DELETE' }); openEmpItems(itemsEmp); }} className="text-rose-600 dark:text-[#F87171]">Remove</button>
                </div>
              ))}
            </form>
          </div>
        )}
      </Modal>

      {/* New Period Modal */}
      <Modal open={periodModal} title="Create Payroll Period" onClose={() => setPeriodModal(false)} widthClass="max-w-md">
        <form onSubmit={createPeriod} className="space-y-3">
          <div><label className={labelCls}>Period Label</label><input required value={pLabel} onChange={(e) => setPLabel(e.target.value)} className={inputCls} /></div>
          <div><label className={labelCls}>Start Date</label><input type="date" required value={pStart} onChange={(e) => setPStart(e.target.value)} className={inputCls} /></div>
          <div><label className={labelCls}>End Date</label><input type="date" required value={pEnd} onChange={(e) => setPEnd(e.target.value)} className={inputCls} /></div>
          <div><label className={labelCls}>Pay Date</label><input type="date" required value={pPay} onChange={(e) => setPPay(e.target.value)} className={inputCls} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPeriodModal(false)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]">Cancel</button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white">Create Period</button>
          </div>
        </form>
      </Modal>

      {/* Remittance Modal */}
      <Modal open={remitModal} title="Remit Statutory Payroll Liability" onClose={() => setRemitModal(false)} widthClass="max-w-md">
        <form onSubmit={submitRemittance} className="space-y-3">
          <div>
            <label className={labelCls}>Liability Account</label>
            <select value={remitAcc} onChange={(e) => setRemitAcc(e.target.value)} className={inputCls}>
              <option value="2100">2100 - PAYE Payable (ZIMRA)</option>
              <option value="2160">2160 - AIDS Levy Payable (ZIMRA)</option>
              <option value="2150">2150 - NSSA Payable</option>
              <option value="2170">2170 - ZIMDEF Payable</option>
            </select>
          </div>
          <div><label className={labelCls}>Amount ($)</label><MoneyInput value={remitAmt} onChange={setRemitAmt} /></div>
          <div><label className={labelCls}>Remittance Date</label><input type="date" value={remitDate} onChange={(e) => setRemitDate(e.target.value)} className={inputCls} /></div>
          <div><label className={labelCls}>Reference</label><input value={remitRef} onChange={(e) => setRemitRef(e.target.value)} className={inputCls} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setRemitModal(false)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]">Cancel</button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white">Post Remittance</button>
          </div>
        </form>
      </Modal>

      {/* Printable Official Payslip Modal */}
      <Modal open={Boolean(payslipDetail)} title="Official Employee Payslip" onClose={() => setPayslipDetail(null)} widthClass="max-w-2xl">
        {payslipDetail && (
          <div className="space-y-4">
            <div className="flex justify-between items-start border-b border-slate-200 dark:border-[#1E3552] pb-3">
              <div>
                <div className="text-lg font-bold text-slate-900 dark:text-white">{company.company_name || 'Microfinance Manager'}</div>
                <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">{company.address}</div>
                <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Period: {payslipDetail.period?.period_label} | Pay Date: {payslipDetail.period?.pay_date}</div>
              </div>
              <div className="flex items-center gap-2 no-print">
                <button
                  onClick={() => void downloadCsv(
                    `payslip_${payslipDetail.employee?.employee_no || payslipDetail.payslip.id}.csv`,
                    ['Type', 'Description', 'Amount / Balance'],
                    payslipExportRows(payslipDetail),
                    { details: payslipExportDetails(payslipDetail) }
                  )}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]"
                >
                  <Download className="w-3.5 h-3.5" /> CSV
                </button>
                <button
                  onClick={() => void printPdfReport(
                    `Official Payslip — ${payslipDetail.employee?.employee_no || ''}`,
                    ['Type', 'Description', 'Amount / Balance'],
                    payslipExportRows(payslipDetail),
                    { details: payslipExportDetails(payslipDetail) }
                  )}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
                >
                  <Printer className="w-3.5 h-3.5" /> PDF
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 dark:bg-[#09131F] p-3 rounded-lg border border-slate-200 dark:border-[#1E3552]">
              <div>Employee: <strong>{payslipDetail.employee?.first_name} {payslipDetail.employee?.last_name} ({payslipDetail.employee?.employee_no})</strong></div>
              <div>Department: <strong>{payslipDetail.employee?.department || '-'}</strong></div>
              <div>NSSA #: <strong>{payslipDetail.employee?.nssa_number || '-'}</strong></div>
              <div>Tax TIN: <strong>{payslipDetail.employee?.tax_number || '-'}</strong></div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm tabular-nums">
              <div className="border border-slate-200 dark:border-[#1E3552] rounded-lg p-3 space-y-1.5">
                <div className="font-bold text-emerald-600 dark:text-[#4ADE80] text-xs uppercase">Earnings</div>
                {payslipDetail.lines.filter((l: any) => l.line_type === 'Earning').map((l: any) => (
                  <div key={l.id} className="flex justify-between"><span>{l.label}</span><span className="font-mono">{fmtMoney(l.amount)}</span></div>
                ))}
                <div className="flex justify-between font-bold border-t border-slate-200 dark:border-[#1E3552] pt-1.5">
                  <span>Gross Pay</span><span className="font-mono">{fmtMoney(payslipDetail.payslip.gross_pay)}</span>
                </div>
              </div>
              <div className="border border-slate-200 dark:border-[#1E3552] rounded-lg p-3 space-y-1.5">
                <div className="font-bold text-rose-600 dark:text-[#F87171] text-xs uppercase">Deductions</div>
                {payslipDetail.lines.filter((l: any) => l.line_type === 'Deduction').map((l: any) => (
                  <div key={l.id} className="flex justify-between"><span>{l.label}</span><span className="font-mono">{fmtMoney(l.amount)}</span></div>
                ))}
                <div className="flex justify-between font-bold text-blue-600 dark:text-[#60A5FA] border-t border-slate-200 dark:border-[#1E3552] pt-1.5">
                  <span>Net Pay</span><span className="font-mono">{fmtMoney(payslipDetail.payslip.net_pay)}</span>
                </div>
              </div>
            </div>
            {payslipDetail.leave_summary?.length > 0 && (
              <div className="border border-slate-200 dark:border-[#1E3552] rounded-lg p-3 tabular-nums">
                <div className="text-xs font-bold text-blue-600 dark:text-[#93C5FD] uppercase mb-2">Leave Summary</div>
                <div className="grid grid-cols-5 text-xs text-slate-500 dark:text-[#8DA6C4] font-semibold pb-1">
                  <span>Type</span><span className="text-right">Opening</span><span className="text-right">Accrued</span><span className="text-right">Taken</span><span className="text-right">Closing</span>
                </div>
                {payslipDetail.leave_summary.map((ls: any) => (
                  <div key={ls.id} className="grid grid-cols-5 text-xs py-0.5">
                    <span>{ls.leave_type_name}</span>
                    <span className="text-right font-mono">{ls.opening_balance}</span>
                    <span className="text-right font-mono">{ls.accrued}</span>
                    <span className="text-right font-mono">{ls.taken}</span>
                    <span className="text-right font-mono font-bold text-slate-900 dark:text-white">{ls.closing_balance}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
