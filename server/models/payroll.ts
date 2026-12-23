import {
  store,
  Employee,
  PayrollPeriod,
  nextId,
  nextSequenceNumber,
  todayIso,
  nowIso,
} from '../store.js';
import { roundCents, toCents, round2 } from '../money.js';
import * as accounting from './accounting.js';

export const ACC_SALARIES_EXPENSE = '5100';
export const ACC_NSSA_EXPENSE = '5110';
export const ACC_ZIMDEF_EXPENSE = '5120';
export const ACC_PAYE_PAYABLE = '2100';
export const ACC_AIDS_LEVY_PAYABLE = '2160';
export const ACC_NSSA_PAYABLE = '2150';
export const ACC_ZIMDEF_PAYABLE = '2170';
export const ACC_NET_SALARIES_PAYABLE = '2180';
export const ACC_CASH = '1000';

// ---------------------------------------------------------------------
// Settings & Tax Bands
// ---------------------------------------------------------------------

export function getSetting(key: string): number {
  const val = store.payroll_settings[key];
  if (val === undefined) throw new Error(`Payroll setting '${key}' is not configured.`);
  return Number(val);
}

export function setSetting(key: string, value: string | number) {
  store.payroll_settings[key] = String(value);
}

export function listSettings() {
  return Object.entries(store.payroll_settings)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => ({ key, value }));
}

export function getTaxBands(currency = 'USD') {
  return store.payroll_tax_bands
    .filter((b) => b.currency === currency)
    .sort((a, b) => a.lower_bound - b.lower_bound);
}

export function replaceTaxBands(
  currency: string,
  bands: Array<{ lower_bound: number; upper_bound: number | null; rate: number; deduct: number }>
) {
  store.payroll_tax_bands = store.payroll_tax_bands.filter((b) => b.currency !== currency);
  for (const b of bands) {
    store.payroll_tax_bands.push({
      id: nextId('payroll_tax_bands'),
      currency,
      lower_bound: roundCents(b.lower_bound),
      upper_bound: b.upper_bound != null ? roundCents(b.upper_bound) : null,
      rate: Number(b.rate),
      deduct: roundCents(b.deduct),
    });
  }
}

export function updateTaxBand(
  bandId: number,
  updates: { lower_bound?: number; upper_bound?: number | null; rate?: number; deduct?: number }
) {
  const band = store.payroll_tax_bands.find((b) => b.id === bandId);
  if (!band) throw new Error('Tax band not found.');
  if (updates.lower_bound !== undefined) band.lower_bound = roundCents(updates.lower_bound);
  if (updates.upper_bound !== undefined) {
    band.upper_bound = updates.upper_bound != null ? roundCents(updates.upper_bound) : null;
  }
  if (updates.rate !== undefined) band.rate = Number(updates.rate);
  if (updates.deduct !== undefined) band.deduct = roundCents(updates.deduct);
}

// ---------------------------------------------------------------------
// Statutory Calculations (ZIMRA / NSSA / ZIMDEF)
// ---------------------------------------------------------------------

export function computePaye(
  taxableMonthlyIncome: number,
  currency = 'USD',
  elderlyOrDisabled = false
): number {
  if (taxableMonthlyIncome <= 0) return 0;
  const bands = getTaxBands(currency);
  let tax = 0;
  for (const b of bands) {
    if (taxableMonthlyIncome >= b.lower_bound && (b.upper_bound === null || taxableMonthlyIncome <= b.upper_bound)) {
      tax = taxableMonthlyIncome * b.rate - b.deduct;
      break;
    }
  }
  tax = Math.max(tax, 0);
  if (elderlyOrDisabled) {
    const monthlyCredit = getSetting('elderly_disabled_credit_annual') / 12;
    tax = Math.max(tax - monthlyCredit, 0);
  }
  return roundCents(tax);
}

export function computeAidsLevy(payeAfterCredits: number): number {
  return roundCents(payeAfterCredits * getSetting('aids_levy_rate'));
}

export function computeNssa(insurableEarnings: number, exempt = false): [number, number] {
  if (exempt || insurableEarnings <= 0) return [0, 0];
  const ceiling = getSetting('nssa_ceiling');
  const base = Math.min(insurableEarnings, ceiling);
  const emp = roundCents(base * getSetting('nssa_employee_rate'));
  const er = roundCents(base * getSetting('nssa_employer_rate'));
  return [emp, er];
}

export function computeZimdef(grossWage: number): number {
  return roundCents(grossWage * getSetting('zimdef_rate'));
}

// ---------------------------------------------------------------------
// Employees & Recurring/One-off Items
// ---------------------------------------------------------------------

export function listEmployees(activeOnly = false): Employee[] {
  return store.employees
    .filter((e) => !activeOnly || e.active === 1)
    .sort((a, b) => a.employee_no.localeCompare(b.employee_no));
}

export function getEmployee(employeeId: number): Employee | undefined {
  return store.employees.find((e) => e.id === employeeId);
}

export function createEmployee(data: Partial<Employee> & { user_id?: number | null }): number {
  const first = (data.first_name || '').trim();
  const last = (data.last_name || '').trim();
  if (!first || !last) throw new Error('First name and last name are required.');
  if (data.basic_salary === undefined || roundCents(data.basic_salary) < 0) {
    throw new Error('Basic salary must be a non-negative number.');
  }
  const empNo = data.employee_no?.trim() || nextSequenceNumber(store.employees, 'employee_no', 'EMP');
  const id = nextId('employees');
  store.employees.push({
    id,
    employee_no: empNo,
    first_name: first,
    last_name: last,
    national_id: data.national_id || null,
    date_of_birth: data.date_of_birth || null,
    gender: data.gender || null,
    job_title: data.job_title || null,
    department: data.department || null,
    hire_date: data.hire_date || todayIso(),
    employment_type: data.employment_type || 'Permanent',
    pay_currency: data.pay_currency || 'USD',
    pay_frequency: data.pay_frequency || 'monthly',
    basic_salary: roundCents(data.basic_salary),
    bank_name: data.bank_name || null,
    bank_account_no: data.bank_account_no || null,
    nssa_number: data.nssa_number || null,
    tax_number: data.tax_number || null,
    is_nssa_exempt: data.is_nssa_exempt ? 1 : 0,
    is_elderly_or_disabled: data.is_elderly_or_disabled ? 1 : 0,
    notes: data.notes || null,
    created_by: data.user_id ?? null,
    active: 1,
    termination_date: null,
  });
  return id;
}

export function updateEmployee(employeeId: number, updates: Partial<Employee>) {
  const emp = getEmployee(employeeId);
  if (!emp) throw new Error('Employee not found.');
  if (updates.first_name !== undefined) emp.first_name = updates.first_name.trim();
  if (updates.last_name !== undefined) emp.last_name = updates.last_name.trim();
  if (updates.national_id !== undefined) emp.national_id = updates.national_id;
  if (updates.date_of_birth !== undefined) emp.date_of_birth = updates.date_of_birth;
  if (updates.gender !== undefined) emp.gender = updates.gender;
  if (updates.job_title !== undefined) emp.job_title = updates.job_title;
  if (updates.department !== undefined) emp.department = updates.department;
  if (updates.employment_type !== undefined) emp.employment_type = updates.employment_type;
  if (updates.pay_currency !== undefined) emp.pay_currency = updates.pay_currency;
  if (updates.pay_frequency !== undefined) emp.pay_frequency = updates.pay_frequency;
  if (updates.basic_salary !== undefined) emp.basic_salary = roundCents(updates.basic_salary);
  if (updates.bank_name !== undefined) emp.bank_name = updates.bank_name;
  if (updates.bank_account_no !== undefined) emp.bank_account_no = updates.bank_account_no;
  if (updates.nssa_number !== undefined) emp.nssa_number = updates.nssa_number;
  if (updates.tax_number !== undefined) emp.tax_number = updates.tax_number;
  if (updates.is_nssa_exempt !== undefined) emp.is_nssa_exempt = updates.is_nssa_exempt ? 1 : 0;
  if (updates.is_elderly_or_disabled !== undefined) emp.is_elderly_or_disabled = updates.is_elderly_or_disabled ? 1 : 0;
  if (updates.active !== undefined) emp.active = updates.active ? 1 : 0;
  if (updates.notes !== undefined) emp.notes = updates.notes;
  if (updates.termination_date !== undefined) emp.termination_date = updates.termination_date;
}

export function terminateEmployee(employeeId: number, terminationDate?: string) {
  updateEmployee(employeeId, {
    active: 0,
    termination_date: terminationDate || todayIso(),
  });
}

export function addEarning(
  employeeId: number,
  label: string,
  amount: number,
  taxable = true,
  nssaApplicable = false
): number {
  const id = nextId('employee_earnings');
  store.employee_earnings.push({
    id,
    employee_id: employeeId,
    label: label.trim(),
    amount: roundCents(amount),
    taxable: taxable ? 1 : 0,
    nssa_applicable: nssaApplicable ? 1 : 0,
    active: 1,
  });
  return id;
}

export function addDeduction(
  employeeId: number,
  label: string,
  amount: number,
  preTax = false
): number {
  const id = nextId('employee_deductions');
  store.employee_deductions.push({
    id,
    employee_id: employeeId,
    label: label.trim(),
    amount: roundCents(amount),
    pre_tax: preTax ? 1 : 0,
    active: 1,
  });
  return id;
}

export function listEarnings(employeeId: number, activeOnly = true) {
  return store.employee_earnings.filter(
    (e) => e.employee_id === employeeId && (!activeOnly || e.active === 1)
  );
}

export function listDeductions(employeeId: number, activeOnly = true) {
  return store.employee_deductions.filter(
    (d) => d.employee_id === employeeId && (!activeOnly || d.active === 1)
  );
}

export function removeEarning(earningId: number) {
  const row = store.employee_earnings.find((e) => e.id === earningId);
  if (row) row.active = 0;
}

export function removeDeduction(deductionId: number) {
  const row = store.employee_deductions.find((d) => d.id === deductionId);
  if (row) row.active = 0;
}

export function addOneOffEarning(
  employeeId: number,
  payrollPeriodId: number,
  label: string,
  amount: number,
  taxable = true,
  nssaApplicable = false
): number {
  const id = nextId('one_off_earnings');
  store.one_off_earnings.push({
    id,
    employee_id: employeeId,
    payroll_period_id: payrollPeriodId,
    label: label.trim(),
    amount: roundCents(amount),
    taxable: taxable ? 1 : 0,
    nssa_applicable: nssaApplicable ? 1 : 0,
  });
  return id;
}

export function addOneOffDeduction(
  employeeId: number,
  payrollPeriodId: number,
  label: string,
  amount: number,
  preTax = false
): number {
  const id = nextId('one_off_deductions');
  store.one_off_deductions.push({
    id,
    employee_id: employeeId,
    payroll_period_id: payrollPeriodId,
    label: label.trim(),
    amount: roundCents(amount),
    pre_tax: preTax ? 1 : 0,
  });
  return id;
}

export function listOneOffEarnings(employeeId: number, payrollPeriodId: number) {
  return store.one_off_earnings.filter(
    (e) => e.employee_id === employeeId && e.payroll_period_id === payrollPeriodId
  );
}

export function listOneOffDeductions(employeeId: number, payrollPeriodId: number) {
  return store.one_off_deductions.filter(
    (d) => d.employee_id === employeeId && d.payroll_period_id === payrollPeriodId
  );
}

// ---------------------------------------------------------------------
// Leave Management
// ---------------------------------------------------------------------

export function listLeaveTypes(activeOnly = false) {
  return store.leave_types
    .filter((lt) => !activeOnly || lt.active === 1)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function createLeaveType(name: string, accrualDaysPerMonth = 0): number {
  const n = (name || '').trim();
  if (!n) throw new Error('Leave type name is required.');
  if (store.leave_types.some((lt) => lt.name.toLowerCase() === n.toLowerCase())) {
    throw new Error(`Leave type '${n}' already exists.`);
  }
  const id = nextId('leave_types');
  store.leave_types.push({
    id,
    name: n,
    accrual_days_per_month: Number(accrualDaysPerMonth || 0),
    active: 1,
  });
  return id;
}

export function updateLeaveType(
  leaveTypeId: number,
  updates: { name?: string; accrual_days_per_month?: number; active?: boolean }
) {
  const lt = store.leave_types.find((x) => x.id === leaveTypeId);
  if (!lt) throw new Error('Leave type not found.');
  if (updates.name !== undefined) lt.name = updates.name.trim();
  if (updates.accrual_days_per_month !== undefined) {
    lt.accrual_days_per_month = Number(updates.accrual_days_per_month);
  }
  if (updates.active !== undefined) lt.active = updates.active ? 1 : 0;
}

export function setOpeningBalance(
  employeeId: number,
  leaveTypeId: number,
  openingBalance: number,
  asOfDate: string
) {
  const existing = store.employee_leave_opening_balances.find(
    (x) => x.employee_id === employeeId && x.leave_type_id === leaveTypeId
  );
  if (existing) {
    existing.opening_balance = Number(openingBalance);
    existing.as_of_date = asOfDate;
  } else {
    store.employee_leave_opening_balances.push({
      id: nextId('employee_leave_opening_balances'),
      employee_id: employeeId,
      leave_type_id: leaveTypeId,
      opening_balance: Number(openingBalance),
      as_of_date: asOfDate,
    });
  }
}

export function getOpeningBalance(employeeId: number, leaveTypeId: number): { opening_balance: number; as_of_date: string | null } {
  const row = store.employee_leave_opening_balances.find(
    (x) => x.employee_id === employeeId && x.leave_type_id === leaveTypeId
  );
  return row
    ? { opening_balance: row.opening_balance, as_of_date: row.as_of_date }
    : { opening_balance: 0, as_of_date: null };
}

export function recordLeaveTaken(opts: {
  employee_id: number;
  leave_type_id: number;
  date_from: string;
  date_to: string;
  days: number;
  payroll_period_id?: number | null;
  notes?: string | null;
  user_id?: number | null;
}): number {
  if (!opts.days || Number(opts.days) <= 0) {
    throw new Error('Days taken must be a positive number.');
  }
  const id = nextId('leave_days_taken');
  store.leave_days_taken.push({
    id,
    employee_id: opts.employee_id,
    leave_type_id: opts.leave_type_id,
    payroll_period_id: opts.payroll_period_id ?? null,
    date_from: opts.date_from,
    date_to: opts.date_to,
    days: Number(opts.days),
    notes: opts.notes ?? null,
    created_by: opts.user_id ?? null,
    created_at: nowIso(),
  });
  return id;
}

export function listLeaveTaken(employeeId?: number, leaveTypeId?: number) {
  const ltMap = new Map(store.leave_types.map((lt) => [lt.id, lt.name]));
  const empMap = new Map(store.employees.map((e) => [e.id, e]));
  return store.leave_days_taken
    .filter((l) => {
      if (employeeId && l.employee_id !== employeeId) return false;
      if (leaveTypeId && l.leave_type_id !== leaveTypeId) return false;
      return true;
    })
    .sort((a, b) => b.date_from.localeCompare(a.date_from))
    .map((l) => {
      const emp = empMap.get(l.employee_id);
      return {
        ...l,
        leave_type_name: ltMap.get(l.leave_type_id) || 'Unknown',
        employee_no: emp?.employee_no || '',
        employee_name: emp ? `${emp.first_name} ${emp.last_name}` : '',
      };
    });
}

export function deleteLeaveTaken(id: number) {
  store.leave_days_taken = store.leave_days_taken.filter((l) => l.id !== id);
}

export function accrueLeaveForPeriod(payrollPeriodId: number, employees?: Employee[]) {
  const period = getPayrollPeriod(payrollPeriodId);
  if (!period) throw new Error('Payroll period not found.');
  const leaveTypes = listLeaveTypes(true).filter((lt) => lt.accrual_days_per_month > 0);
  if (leaveTypes.length === 0) return;
  const emps = employees || listEmployees(true);

  for (const emp of emps) {
    for (const lty of leaveTypes) {
      const exists = store.leave_accruals.some(
        (la) =>
          la.employee_id === emp.id &&
          la.leave_type_id === lty.id &&
          la.payroll_period_id === payrollPeriodId
      );
      if (!exists) {
        store.leave_accruals.push({
          id: nextId('leave_accruals'),
          employee_id: emp.id,
          leave_type_id: lty.id,
          payroll_period_id: payrollPeriodId,
          accrual_date: period.period_end,
          amount: lty.accrual_days_per_month,
        });
      }
    }
  }
}

export function leaveBreakdownAsOf(employeeId: number, leaveTypeId: number, asOfDate: string) {
  const { opening_balance, as_of_date } = getOpeningBalance(employeeId, leaveTypeId);
  const anchor = as_of_date || '0000-01-01';

  const accrued = round2(
    store.leave_accruals
      .filter(
        (la) =>
          la.employee_id === employeeId &&
          la.leave_type_id === leaveTypeId &&
          la.accrual_date > anchor &&
          la.accrual_date <= asOfDate
      )
      .reduce((s, x) => s + x.amount, 0)
  );

  const taken = round2(
    store.leave_days_taken
      .filter(
        (lt) =>
          lt.employee_id === employeeId &&
          lt.leave_type_id === leaveTypeId &&
          lt.date_from > anchor &&
          lt.date_to <= asOfDate
      )
      .reduce((s, x) => s + x.days, 0)
  );

  return {
    opening_balance: round2(opening_balance),
    as_of_date,
    accrued_days: accrued,
    taken_days: taken,
    current_balance: round2(opening_balance + accrued - taken),
  };
}

export function leaveBalanceAsOf(employeeId: number, leaveTypeId: number, asOfDate: string): number {
  return leaveBreakdownAsOf(employeeId, leaveTypeId, asOfDate).current_balance;
}

function addDaysIso(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function leaveSummaryForEmployeePeriod(employeeId: number, payrollPeriodId: number) {
  const period = getPayrollPeriod(payrollPeriodId);
  if (!period) throw new Error('Payroll period not found.');
  const dayBefore = addDaysIso(period.period_start, -1);

  return listLeaveTypes(true).map((lty) => {
    const opening = leaveBalanceAsOf(employeeId, lty.id, dayBefore);
    const accrued = store.leave_accruals
      .filter(
        (la) =>
          la.employee_id === employeeId &&
          la.leave_type_id === lty.id &&
          la.payroll_period_id === payrollPeriodId
      )
      .reduce((s, x) => s + x.amount, 0);
    const taken = store.leave_days_taken
      .filter(
        (lt) =>
          lt.employee_id === employeeId &&
          lt.leave_type_id === lty.id &&
          lt.date_from >= period.period_start &&
          lt.date_to <= period.period_end
      )
      .reduce((s, x) => s + x.days, 0);
    const closing = round2(opening + accrued - taken);
    return {
      leave_type_id: lty.id,
      leave_type: lty.name,
      opening_balance: opening,
      accrued: round2(accrued),
      taken: round2(taken),
      closing_balance: closing,
    };
  });
}

export function leaveSummaryForPeriod(payrollPeriodId: number) {
  const rows: Array<{
    employee_id: number;
    employee_no: string;
    employee_name: string;
    leave_type_id: number;
    leave_type: string;
    opening_balance: number;
    accrued: number;
    taken: number;
    closing_balance: number;
  }> = [];
  for (const emp of listEmployees(true)) {
    for (const s of leaveSummaryForEmployeePeriod(emp.id, payrollPeriodId)) {
      rows.push({
        employee_id: emp.id,
        employee_no: emp.employee_no,
        employee_name: `${emp.first_name} ${emp.last_name}`,
        ...s,
      });
    }
  }
  return rows;
}

export function savePayslipLeaveSummary(payslipId: number, employeeId: number, payrollPeriodId: number) {
  const summary = leaveSummaryForEmployeePeriod(employeeId, payrollPeriodId);
  store.payslip_leave_summary = store.payslip_leave_summary.filter((x) => x.payslip_id !== payslipId);
  for (const s of summary) {
    store.payslip_leave_summary.push({
      id: nextId('payslip_leave_summary'),
      payslip_id: payslipId,
      leave_type_id: s.leave_type_id,
      opening_balance: s.opening_balance,
      accrued: s.accrued,
      taken: s.taken,
      closing_balance: s.closing_balance,
    });
  }
  return summary;
}

export function getPayslipLeaveSummary(payslipId: number) {
  const ltMap = new Map(store.leave_types.map((lt) => [lt.id, lt.name]));
  return store.payslip_leave_summary
    .filter((x) => x.payslip_id === payslipId)
    .map((x) => ({
      ...x,
      leave_type_name: ltMap.get(x.leave_type_id) || 'Unknown',
    }))
    .sort((a, b) => a.leave_type_name.localeCompare(b.leave_type_name));
}

// ---------------------------------------------------------------------
// Payroll Periods & Payslips
// ---------------------------------------------------------------------

export function createPayrollPeriod(
  periodLabel: string,
  periodStart: string,
  periodEnd: string,
  payDate: string,
  userId: number | null = null
): number {
  const id = nextId('payroll_periods');
  store.payroll_periods.push({
    id,
    period_label: periodLabel.trim(),
    period_start: periodStart,
    period_end: periodEnd,
    pay_date: payDate,
    status: 'Draft',
    journal_entry_id: null,
    created_by: userId,
  });
  return id;
}

export function listPayrollPeriods(): PayrollPeriod[] {
  return [...store.payroll_periods].sort((a, b) => b.period_start.localeCompare(a.period_start));
}

export function getPayrollPeriod(id: number): PayrollPeriod | undefined {
  return store.payroll_periods.find((p) => p.id === id);
}

function computePayslipData(employee: Employee, payrollPeriodId?: number) {
  const earnings: Array<{ label: string; amount: number; taxable: number; nssa_applicable: number }> = [
    ...listEarnings(employee.id),
    ...(payrollPeriodId ? listOneOffEarnings(employee.id, payrollPeriodId) : []),
  ];
  const deductions: Array<{ label: string; amount: number; pre_tax: number }> = [
    ...listDeductions(employee.id),
    ...(payrollPeriodId ? listOneOffDeductions(employee.id, payrollPeriodId) : []),
  ];

  const lines: Array<{ line_type: 'Earning' | 'Deduction'; label: string; amount: number }> = [
    { line_type: 'Earning', label: 'Basic Salary', amount: employee.basic_salary },
  ];

  let grossPay = employee.basic_salary;
  let taxableEarnings = employee.basic_salary;
  let nssaInsurable = employee.basic_salary;

  for (const e of earnings) {
    lines.push({ line_type: 'Earning', label: e.label, amount: e.amount });
    grossPay += e.amount;
    if (e.taxable) taxableEarnings += e.amount;
    if (e.nssa_applicable) nssaInsurable += e.amount;
  }

  const [nssaEmployee, nssaEmployer] = computeNssa(nssaInsurable, Boolean(employee.is_nssa_exempt));

  let preTaxTotal = 0;
  let otherDeductionsTotal = 0;
  for (const d of deductions) {
    lines.push({ line_type: 'Deduction', label: d.label, amount: d.amount });
    if (d.pre_tax) preTaxTotal += d.amount;
    else otherDeductionsTotal += d.amount;
  }

  const taxableIncome = Math.max(taxableEarnings - nssaEmployee - preTaxTotal, 0);
  const paye = computePaye(taxableIncome, employee.pay_currency, Boolean(employee.is_elderly_or_disabled));
  const aidsLevy = computeAidsLevy(paye);
  const zimdefEmployer = computeZimdef(grossPay);

  if (nssaEmployee) lines.push({ line_type: 'Deduction', label: 'NSSA (Employee)', amount: nssaEmployee });
  if (paye) lines.push({ line_type: 'Deduction', label: 'PAYE', amount: paye });
  if (aidsLevy) lines.push({ line_type: 'Deduction', label: 'AIDS Levy', amount: aidsLevy });

  const netPay = roundCents(grossPay - paye - aidsLevy - nssaEmployee - preTaxTotal - otherDeductionsTotal);

  return {
    employee_id: employee.id,
    basic_salary: roundCents(employee.basic_salary),
    gross_pay: roundCents(grossPay),
    taxable_income: roundCents(taxableIncome),
    nssa_insurable: roundCents(Math.min(nssaInsurable, getSetting('nssa_ceiling'))),
    paye,
    aids_levy: aidsLevy,
    nssa_employee: nssaEmployee,
    nssa_employer: nssaEmployer,
    zimdef_employer: zimdefEmployer,
    other_deductions: roundCents(preTaxTotal + otherDeductionsTotal),
    net_pay: netPay,
    lines,
  };
}

export function generatePayslips(payrollPeriodId: number) {
  const period = getPayrollPeriod(payrollPeriodId);
  if (!period) throw new Error('Payroll period not found.');
  if (period.status === 'Posted' || period.status === 'Paid') {
    throw new Error(`This period is already ${period.status} - it can't be regenerated.`);
  }
  const employees = listEmployees(true);
  if (employees.length === 0) throw new Error('No active employees to run payroll for.');

  accrueLeaveForPeriod(payrollPeriodId, employees);

  for (const emp of employees) {
    const existing = store.payslips.find(
      (p) => p.payroll_period_id === payrollPeriodId && p.employee_id === emp.id
    );
    if (existing) {
      store.payslip_lines = store.payslip_lines.filter((pl) => pl.payslip_id !== existing.id);
      store.payslip_leave_summary = store.payslip_leave_summary.filter((ls) => ls.payslip_id !== existing.id);
      store.payslips = store.payslips.filter((p) => p.id !== existing.id);
    }

    const res = computePayslipData(emp, payrollPeriodId);
    const payslipId = nextId('payslips');
    store.payslips.push({
      id: payslipId,
      payroll_period_id: payrollPeriodId,
      employee_id: res.employee_id,
      basic_salary: res.basic_salary,
      gross_pay: res.gross_pay,
      taxable_income: res.taxable_income,
      nssa_insurable: res.nssa_insurable,
      paye: res.paye,
      aids_levy: res.aids_levy,
      nssa_employee: res.nssa_employee,
      nssa_employer: res.nssa_employer,
      zimdef_employer: res.zimdef_employer,
      other_deductions: res.other_deductions,
      net_pay: res.net_pay,
    });
    for (const line of res.lines) {
      store.payslip_lines.push({
        id: nextId('payslip_lines'),
        payslip_id: payslipId,
        line_type: line.line_type,
        label: line.label,
        amount: line.amount,
      });
    }
    savePayslipLeaveSummary(payslipId, emp.id, payrollPeriodId);
  }

  period.status = 'Processed';
  return payrollSummary(payrollPeriodId);
}

export function listPayslips(payrollPeriodId: number) {
  const empMap = new Map(store.employees.map((e) => [e.id, e]));
  return store.payslips
    .filter((p) => p.payroll_period_id === payrollPeriodId)
    .map((p) => {
      const emp = empMap.get(p.employee_id);
      return {
        ...p,
        employee_no: emp?.employee_no || '',
        first_name: emp?.first_name || '',
        last_name: emp?.last_name || '',
        department: emp?.department || '',
        job_title: emp?.job_title || '',
        bank_name: emp?.bank_name || '',
        bank_account_no: emp?.bank_account_no || '',
        nssa_number: emp?.nssa_number || '',
        tax_number: emp?.tax_number || '',
      };
    })
    .sort((a, b) => a.employee_no.localeCompare(b.employee_no));
}

export function getPayslipDetail(payslipId: number) {
  const p = store.payslips.find((x) => x.id === payslipId);
  if (!p) throw new Error('Payslip not found.');
  const emp = getEmployee(p.employee_id);
  const period = getPayrollPeriod(p.payroll_period_id);
  const lines = store.payslip_lines.filter((l) => l.payslip_id === payslipId).sort((a, b) => a.id - b.id);
  const leaveSummary = getPayslipLeaveSummary(payslipId);
  return {
    payslip: p,
    employee: emp,
    period,
    lines,
    leave_summary: leaveSummary,
  };
}

export function payrollSummary(payrollPeriodId: number) {
  const list = store.payslips.filter((p) => p.payroll_period_id === payrollPeriodId);
  return {
    headcount: list.length,
    gross_pay: list.reduce((s, p) => s + p.gross_pay, 0),
    paye: list.reduce((s, p) => s + p.paye, 0),
    aids_levy: list.reduce((s, p) => s + p.aids_levy, 0),
    nssa_employee: list.reduce((s, p) => s + p.nssa_employee, 0),
    nssa_employer: list.reduce((s, p) => s + p.nssa_employer, 0),
    zimdef_employer: list.reduce((s, p) => s + p.zimdef_employer, 0),
    other_deductions: list.reduce((s, p) => s + p.other_deductions, 0),
    net_pay: list.reduce((s, p) => s + p.net_pay, 0),
  };
}

export function postPayrollToGl(payrollPeriodId: number, userId: number | null = null): number {
  const period = getPayrollPeriod(payrollPeriodId);
  if (!period) throw new Error('Payroll period not found.');
  if (period.status !== 'Processed') {
    throw new Error('Generate payslips for this period before posting to the ledger.');
  }
  const summary = payrollSummary(payrollPeriodId);
  if (summary.headcount === 0) throw new Error('No payslips found for this period.');

  const lines: accounting.JournalLineInput[] = [
    { account: ACC_SALARIES_EXPENSE, debit: summary.gross_pay, credit: 0 },
  ];
  if (summary.nssa_employer) lines.push({ account: ACC_NSSA_EXPENSE, debit: summary.nssa_employer, credit: 0 });
  if (summary.zimdef_employer) lines.push({ account: ACC_ZIMDEF_EXPENSE, debit: summary.zimdef_employer, credit: 0 });
  if (summary.paye) lines.push({ account: ACC_PAYE_PAYABLE, debit: 0, credit: summary.paye });
  if (summary.aids_levy) lines.push({ account: ACC_AIDS_LEVY_PAYABLE, debit: 0, credit: summary.aids_levy });
  const nssaTotal = summary.nssa_employee + summary.nssa_employer;
  if (nssaTotal) lines.push({ account: ACC_NSSA_PAYABLE, debit: 0, credit: nssaTotal });
  if (summary.zimdef_employer) lines.push({ account: ACC_ZIMDEF_PAYABLE, debit: 0, credit: summary.zimdef_employer });
  lines.push({ account: ACC_NET_SALARIES_PAYABLE, debit: 0, credit: summary.net_pay });

  const journalId = accounting.postJournal({
    entry_date: period.pay_date,
    description: `Payroll - ${period.period_label} (${summary.headcount} employees)`,
    lines,
    source_type: 'payroll',
    source_id: payrollPeriodId,
    reference: `PAY-${String(payrollPeriodId).padStart(6, '0')}`,
    created_by: userId,
  });
  period.status = 'Posted';
  period.journal_entry_id = journalId;
  return journalId;
}

export function payNetSalaries(
  payrollPeriodId: number,
  paymentDate?: string,
  reference?: string,
  userId: number | null = null
): number {
  const period = getPayrollPeriod(payrollPeriodId);
  if (!period) throw new Error('Payroll period not found.');
  if (period.status !== 'Posted') {
    throw new Error('Post this period to the ledger before recording payment.');
  }
  const summary = payrollSummary(payrollPeriodId);
  const journalId = accounting.postJournal({
    entry_date: paymentDate || todayIso(),
    description: `Net salaries paid - ${period.period_label}`,
    lines: [
      { account: ACC_NET_SALARIES_PAYABLE, debit: summary.net_pay, credit: 0 },
      { account: ACC_CASH, debit: 0, credit: summary.net_pay },
    ],
    source_type: 'payroll_payment',
    source_id: payrollPeriodId,
    reference: reference || `PAYPMT-${String(payrollPeriodId).padStart(6, '0')}`,
    created_by: userId,
  });
  period.status = 'Paid';
  return journalId;
}

export function remitStatutory(
  liabilityAccountCode: string,
  amount: number,
  remitDate?: string,
  description?: string,
  reference?: string,
  userId: number | null = null
): number {
  const amt = roundCents(amount);
  if (amt <= 0) throw new Error('Amount must be positive.');
  return accounting.postJournal({
    entry_date: remitDate || todayIso(),
    description: description || 'Statutory payroll remittance',
    lines: [
      { account: liabilityAccountCode, debit: amt, credit: 0 },
      { account: ACC_CASH, debit: 0, credit: amt },
    ],
    source_type: 'payroll_remittance',
    reference: reference || null,
    created_by: userId,
  });
}

export function payeRemittanceSchedule(payrollPeriodId: number) {
  const empMap = new Map(store.employees.map((e) => [e.id, e]));
  return store.payslips
    .filter((p) => p.payroll_period_id === payrollPeriodId)
    .map((p) => {
      const emp = empMap.get(p.employee_id);
      return {
        employee_no: emp?.employee_no || '',
        first_name: emp?.first_name || '',
        last_name: emp?.last_name || '',
        tax_number: emp?.tax_number || '',
        taxable_income: p.taxable_income,
        paye: p.paye,
        aids_levy: p.aids_levy,
      };
    })
    .sort((a, b) => a.employee_no.localeCompare(b.employee_no));
}

export function nssaP4Schedule(payrollPeriodId: number) {
  const empMap = new Map(store.employees.map((e) => [e.id, e]));
  return store.payslips
    .filter((p) => p.payroll_period_id === payrollPeriodId)
    .map((p) => {
      const emp = empMap.get(p.employee_id);
      return {
        employee_no: emp?.employee_no || '',
        first_name: emp?.first_name || '',
        last_name: emp?.last_name || '',
        nssa_number: emp?.nssa_number || '',
        nssa_insurable: p.nssa_insurable,
        nssa_employee: p.nssa_employee,
        nssa_employer: p.nssa_employer,
        nssa_total: p.nssa_employee + p.nssa_employer,
      };
    })
    .sort((a, b) => a.employee_no.localeCompare(b.employee_no));
}
