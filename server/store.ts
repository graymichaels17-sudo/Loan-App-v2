import crypto from 'crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { toCents } from './money.js';

export type UserRole = 'admin' | 'manager' | 'loan_officer' | 'teller' | 'viewer';
export type InterestMethod = 'flat' | 'reducing_balance' | 'interest_only_balloon' | 'interest_only_then_flat';
export type RatePeriod = 'month' | 'year' | 'loan_term';
export type RepaymentFrequency = 'weekly' | 'biweekly' | 'monthly';
export type AccountType = 'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense';
export type BalanceSheetClassification = 'Current' | 'Non-current' | null;

export interface User {
  id: number;
  username: string;
  password_hash: string;
  salt: string;
  full_name: string;
  role: UserRole;
  active: number;
  security_question: string | null;
  security_answer_hash: string | null;
  security_answer_salt: string | null;
  created_at: string;
  last_login: string | null;
}

export interface Permission {
  id: number;
  user_id: number;
  module: string;
  action: string;
  allowed: number;
}

export interface LocationRow {
  id: number;
  name: string;
  active: number;
}

export interface InterestRatePreset {
  id: number;
  label: string;
  rate: number;
  active: number;
}

export interface Client {
  id: number;
  client_no: string;
  first_name: string;
  last_name: string;
  national_id: string | null;
  gender: 'Male' | 'Female' | 'Other' | null;
  location: string | null;
  phone: string | null;
  address: string | null;
  occupation: string | null;
  average_income: number | null;
  guarantor: string | null;
  guarantor_phone: string | null;
  date_registered: string;
  status: 'Active' | 'Inactive' | 'Blacklisted';
  notes: string | null;
  created_by: number | null;
  created_at: string;
}

export interface LoanProduct {
  id: number;
  name: string;
  interest_method: InterestMethod;
  interest_rate: number;
  rate_period: RatePeriod;
  admin_fee_pct: number;
  application_fee_pct: number;
  penalty_pct: number;
  grace_period_days: number;
  repayment_frequency: RepaymentFrequency;
  term_unit_label: string;
  phase2_term_months: number | null;
  phase2_frequency: RepaymentFrequency | null;
  active: number;
}

export interface Loan {
  id: number;
  loan_no: string;
  client_id: number;
  product_id: number | null;
  officer_id: number | null;
  principal: number;
  interest_rate: number;
  interest_method: InterestMethod;
  rate_period: RatePeriod;
  term_months: number;
  repayment_frequency: RepaymentFrequency;
  phase2_term_months: number | null;
  phase2_frequency: RepaymentFrequency | null;
  application_date: string;
  disbursement_date: string | null;
  first_due_date: string | null;
  maturity_date: string | null;
  admin_fee: number;
  capitalized_interest: number | null;
  status: 'Pending' | 'Active' | 'Closed' | 'RolledOver' | 'BadDebt' | 'Rejected';
  approval_status: 'Pending' | 'Approved' | 'Declined';
  approved_by: number | null;
  approved_at: string | null;
  parent_loan_id: number | null;
  purpose: string | null;
  collateral: string | null;
  created_by: number | null;
  created_at: string;
}

export interface RepaymentScheduleRow {
  id: number;
  loan_id: number;
  installment_no: number;
  due_date: string;
  principal_due: number;
  interest_due: number;
  total_due: number;
  principal_paid: number;
  interest_paid: number;
  penalty_charged: number;
  penalty_paid: number;
  status: 'Pending' | 'PartiallyPaid' | 'Paid' | 'Overdue';
}

export interface Disbursement {
  id: number;
  loan_id: number;
  amount: number;
  disbursement_date: string;
  method: 'Cash' | 'Bank Transfer' | 'Mobile Money' | 'Cheque' | 'Rollover';
  reference: string | null;
  disbursed_by: number | null;
  notes: string | null;
  created_at: string;
}

export interface Rollover {
  id: number;
  original_loan_id: number;
  new_loan_id: number;
  rollover_date: string;
  outstanding_balance: number;
  reason: string | null;
  status: 'Pending' | 'Completed' | 'Rejected';
  rollover_fee: number;
  approved_by: number | null;
  created_at: string;
}

export interface Repayment {
  id: number;
  loan_id: number;
  payment_date: string;
  amount: number;
  principal_paid: number;
  interest_paid: number;
  penalty_paid: number;
  admin_fee_paid: number;
  rollover_fee_paid: number;
  method: 'Cash' | 'Bank Transfer' | 'Mobile Money' | 'Cheque';
  reference: string | null;
  received_by: number | null;
  notes: string | null;
  created_at: string;
}

export interface Fee {
  id: number;
  loan_id: number;
  fee_type: 'Admin' | 'Penalty' | 'Application' | 'Rollover' | 'Other';
  amount: number;
  date_charged: string;
  description: string | null;
  status: 'Unpaid' | 'Paid' | 'Waived';
  created_at: string;
}

export interface BadDebt {
  id: number;
  loan_id: number;
  date_written_off: string;
  principal_written_off: number;
  interest_written_off: number;
  amount_written_off: number;
  reason: string | null;
  approved_by: number | null;
  status: 'WrittenOff' | 'PartiallyRecovered' | 'FullyRecovered';
  created_at: string;
}

export interface BadDebtRecovery {
  id: number;
  bad_debt_id: number;
  recovery_date: string;
  amount: number;
  method: string;
  reference: string | null;
  received_by: number | null;
  created_at: string;
}

export interface ExpenseCategory {
  id: number;
  name: string;
  description: string | null;
}

export interface Expense {
  id: number;
  category_id: number;
  expense_date: string;
  amount: number;
  paid_to: string | null;
  description: string | null;
  reference: string | null;
  recorded_by: number | null;
  created_at: string;
}

export interface Account {
  id: number;
  code: string;
  name: string;
  type: AccountType;
  balance_sheet_classification?: BalanceSheetClassification;
  parent_id: number | null;
  is_control: number;
}

export interface JournalEntry {
  id: number;
  entry_date: string;
  batch_name?: string | null;
  reference: string | null;
  source_type: string | null;
  source_id: number | null;
  description: string | null;
  location: string | null;
  created_by: number | null;
  created_at: string;
}

export interface JournalLine {
  id: number;
  journal_entry_id: number;
  account_id: number;
  debit: number;
  credit: number;
  memo: string | null;
}

export interface Budget {
  id: number;
  name: string;
  year: number;
  notes: string | null;
  created_by: number | null;
  created_at: string;
}

export interface BudgetLineItem {
  id: number;
  budget_id: number;
  section: string | null;
  label: string;
  account_id: number | null;
  sort_order: number;
}

export interface BudgetMonthlyAmount {
  id: number;
  line_item_id: number;
  month: number;
  amount: number;
}

export interface BudgetLineItemExtra {
  line_item_id: number;
  field_name: string;
  field_value: string;
}

export interface PayrollTaxBand {
  id: number;
  currency: string;
  lower_bound: number;
  upper_bound: number | null;
  rate: number;
  deduct: number;
}

export interface Employee {
  id: number;
  employee_no: string;
  first_name: string;
  last_name: string;
  national_id: string | null;
  date_of_birth: string | null;
  gender: string | null;
  job_title: string | null;
  department: string | null;
  hire_date: string | null;
  employment_type: string;
  pay_currency: string;
  pay_frequency: string;
  basic_salary: number;
  bank_name: string | null;
  bank_account_no: string | null;
  nssa_number: string | null;
  tax_number: string | null;
  is_nssa_exempt: number;
  is_elderly_or_disabled: number;
  notes: string | null;
  created_by: number | null;
  active: number;
  termination_date: string | null;
}

export interface EmployeeEarning {
  id: number;
  employee_id: number;
  label: string;
  amount: number;
  taxable: number;
  nssa_applicable: number;
  active: number;
}

export interface EmployeeDeduction {
  id: number;
  employee_id: number;
  label: string;
  amount: number;
  pre_tax: number;
  active: number;
}

export interface PayrollPeriod {
  id: number;
  period_label: string;
  period_start: string;
  period_end: string;
  pay_date: string;
  status: 'Draft' | 'Processed' | 'Posted' | 'Paid';
  journal_entry_id: number | null;
  created_by: number | null;
}

export interface Payslip {
  id: number;
  payroll_period_id: number;
  employee_id: number;
  basic_salary: number;
  gross_pay: number;
  taxable_income: number;
  nssa_insurable: number;
  paye: number;
  aids_levy: number;
  nssa_employee: number;
  nssa_employer: number;
  zimdef_employer: number;
  other_deductions: number;
  net_pay: number;
}

export interface PayslipLine {
  id: number;
  payslip_id: number;
  line_type: 'Earning' | 'Deduction';
  label: string;
  amount: number;
}

export interface OneOffEarning {
  id: number;
  employee_id: number;
  payroll_period_id: number;
  label: string;
  amount: number;
  taxable: number;
  nssa_applicable: number;
}

export interface OneOffDeduction {
  id: number;
  employee_id: number;
  payroll_period_id: number;
  label: string;
  amount: number;
  pre_tax: number;
}

export interface LeaveType {
  id: number;
  name: string;
  accrual_days_per_month: number;
  active: number;
}

export interface EmployeeLeaveOpeningBalance {
  id: number;
  employee_id: number;
  leave_type_id: number;
  opening_balance: number;
  as_of_date: string;
}

export interface LeaveAccrual {
  id: number;
  employee_id: number;
  leave_type_id: number;
  payroll_period_id: number | null;
  accrual_date: string;
  amount: number;
}

export interface LeaveDayTaken {
  id: number;
  employee_id: number;
  leave_type_id: number;
  payroll_period_id: number | null;
  date_from: string;
  date_to: string;
  days: number;
  notes: string | null;
  created_by: number | null;
  created_at: string;
}

export interface PayslipLeaveSummary {
  id: number;
  payslip_id: number;
  leave_type_id: number;
  opening_balance: number;
  accrued: number;
  taken: number;
  closing_balance: number;
}

export interface SavingsProduct {
  id: number;
  code: string;
  name: string;
  annual_interest_rate: number;
  min_balance: number;
  withdrawal_fee_pct: number;
  active: number;
}

export interface SavingsAccount {
  id: number;
  account_no: string;
  client_id: number;
  product_id: number;
  balance: number;
  accrued_interest: number;
  opened_date: string;
  last_interest_date: string | null;
  status: 'Active' | 'Frozen' | 'Closed';
  notes: string | null;
  created_by: number | null;
  created_at: string;
}

export interface SavingsTransaction {
  id: number;
  account_id: number;
  tx_type: 'Deposit' | 'Withdrawal' | 'Interest' | 'Fee';
  amount: number;
  balance_after: number;
  tx_date: string;
  method: string;
  reference: string | null;
  notes: string | null;
  created_by: number | null;
  created_at: string;
}

export interface FixedAsset {
  id: number;
  asset_no: string;
  name: string;
  category: 'IT Equipment' | 'Vehicles' | 'Office Furniture' | 'Buildings' | 'Machinery' | 'Other';
  purchase_date: string;
  purchase_cost: number;
  salvage_value: number;
  useful_life_months: number;
  depreciation_method: 'straight_line' | 'declining_balance';
  accumulated_depreciation: number;
  location: string | null;
  serial_no: string | null;
  status: 'Active' | 'Disposed' | 'FullyDepreciated';
  disposal_date: string | null;
  disposal_proceeds: number | null;
  notes: string | null;
  created_by: number | null;
  created_at: string;
}

export interface AssetDepreciationRun {
  id: number;
  period_ym: string;
  run_date: string;
  asset_count: number;
  total_amount: number;
  journal_entry_id: number;
  created_by: number | null;
  created_at: string;
}

export interface BankStatementLine {
  id: number;
  account_code: string;
  tx_date: string;
  description: string;
  reference: string | null;
  amount: number;
  direction: 'inflow' | 'outflow';
  reconciled: number;
  matched_journal_entry_id: number | null;
  matched_at: string | null;
  created_by: number | null;
  created_at: string;
}

export interface FundingFacility {
  id: number;
  facility_no: string;
  lender_name: string;
  facility_type: 'Term Loan' | 'Credit Line' | 'Grant' | 'Equity Injection';
  committed_amount: number;
  drawn_amount: number;
  repaid_principal: number;
  interest_rate: number;
  start_date: string;
  maturity_date: string | null;
  target_account_code: string;
  status: 'Active' | 'Repaid' | 'Closed';
  notes: string | null;
  created_by: number | null;
  created_at: string;
}

export interface FundingTransaction {
  id: number;
  facility_id: number;
  tx_type: 'Drawdown' | 'Repayment' | 'EquityInjection';
  principal_amount: number;
  interest_amount: number;
  tx_date: string;
  account_code: string;
  reference: string | null;
  notes: string | null;
  created_by: number | null;
  created_at: string;
}

export interface Collateral {
  id: number;
  collateral_no: string;
  client_id: number;
  loan_id: number | null;
  collateral_type:
    | 'Real Estate'
    | 'Vehicle'
    | 'Equipment'
    | 'Inventory'
    | 'Cash Deposit'
    | 'Personal Guarantee'
    | 'Other';
  description: string;
  appraised_value: number;
  valuation_date: string;
  custodian: string | null;
  serial_or_title_no: string | null;
  status: 'Held' | 'Released' | 'Repossessed' | 'Liquidated';
  notes: string | null;
  created_by: number | null;
  created_at: string;
}

export interface AuditLog {
  id: number;
  user_id: number | null;
  username: string;
  module: string;
  action: string;
  entity_ref: string | null;
  summary: string;
  created_at: string;
}

export interface SessionRecord {
  userId: number;
  createdAt: number;
  expiresAt: number;
  lastSeenAt: number;
  ip?: string;
  userAgent?: string;
}

export interface LoginAttemptState {
  count: number;
  firstAttemptAt: number;
  lockedUntil?: number;
}

export interface DataStore {
  users: User[];
  permissions: Permission[];
  locations: LocationRow[];
  interest_rate_presets: InterestRatePreset[];
  clients: Client[];
  loan_products: LoanProduct[];
  loans: Loan[];
  repayment_schedule: RepaymentScheduleRow[];
  disbursements: Disbursement[];
  rollovers: Rollover[];
  repayments: Repayment[];
  fees: Fee[];
  bad_debts: BadDebt[];
  bad_debt_recoveries: BadDebtRecovery[];
  expense_categories: ExpenseCategory[];
  expenses: Expense[];
  accounts: Account[];
  journal_entries: JournalEntry[];
  journal_lines: JournalLine[];
  budgets: Budget[];
  budget_line_items: BudgetLineItem[];
  budget_monthly_amounts: BudgetMonthlyAmount[];
  budget_line_item_extras: BudgetLineItemExtra[];
  accounting_settings: Record<string, string>;
  payroll_settings: Record<string, string>;
  payroll_tax_bands: PayrollTaxBand[];
  employees: Employee[];
  employee_earnings: EmployeeEarning[];
  employee_deductions: EmployeeDeduction[];
  payroll_periods: PayrollPeriod[];
  payslips: Payslip[];
  payslip_lines: PayslipLine[];
  one_off_earnings: OneOffEarning[];
  one_off_deductions: OneOffDeduction[];
  leave_types: LeaveType[];
  employee_leave_opening_balances: EmployeeLeaveOpeningBalance[];
  leave_accruals: LeaveAccrual[];
  leave_days_taken: LeaveDayTaken[];
  payslip_leave_summary: PayslipLeaveSummary[];
  savings_products: SavingsProduct[];
  savings_accounts: SavingsAccount[];
  savings_transactions: SavingsTransaction[];
  fixed_assets: FixedAsset[];
  asset_depreciation_runs: AssetDepreciationRun[];
  bank_statement_lines: BankStatementLine[];
  funding_facilities: FundingFacility[];
  funding_transactions: FundingTransaction[];
  collaterals: Collateral[];
  audit_logs: AuditLog[];
  company_details: Record<string, string>;
  sessions: Map<string, SessionRecord>;
  login_attempts: Map<string, LoginAttemptState>;
  counters: Record<string, number>;
}

const PBKDF2_ITERATIONS = 200_000;

export function hashSecret(secret: string, saltHex?: string): { hash: string; salt: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const saltBytes = Buffer.from(salt, 'hex');
  const dk = crypto.pbkdf2Sync(secret, saltBytes, PBKDF2_ITERATIONS, 32, 'sha256');
  return { hash: dk.toString('hex'), salt };
}

export function verifySecret(secret: string, expectedHash: string, saltHex: string): boolean {
  const { hash } = hashSecret(secret, saltHex);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function nowIso(): string {
  return new Date().toISOString().slice(0, 19);
}

export function nextId(table: string): number {
  store.counters[table] = (store.counters[table] || 0) + 1;
  return store.counters[table];
}

export function nextSequenceNumber<T extends Record<string, any>>(
  rows: T[],
  column: keyof T,
  prefix: string,
  pad = 6
): string {
  let n = rows.length + 1;
  const existing = new Set(rows.map((r) => String(r[column])));
  let candidate = `${prefix}-${String(n).padStart(pad, '0')}`;
  while (existing.has(candidate)) {
    n += 1;
    candidate = `${prefix}-${String(n).padStart(pad, '0')}`;
  }
  return candidate;
}

function createInitialStore(): DataStore {
  return {
    users: [],
    permissions: [],
    locations: [],
    interest_rate_presets: [],
    clients: [],
    loan_products: [],
    loans: [],
    repayment_schedule: [],
    disbursements: [],
    rollovers: [],
    repayments: [],
    fees: [],
    bad_debts: [],
    bad_debt_recoveries: [],
    expense_categories: [],
    expenses: [],
    accounts: [],
    journal_entries: [],
    journal_lines: [],
    budgets: [],
    budget_line_items: [],
    budget_monthly_amounts: [],
    budget_line_item_extras: [],
    accounting_settings: {},
    payroll_settings: {},
    payroll_tax_bands: [],
    employees: [],
    employee_earnings: [],
    employee_deductions: [],
    payroll_periods: [],
    payslips: [],
    payslip_lines: [],
    one_off_earnings: [],
    one_off_deductions: [],
    leave_types: [],
    employee_leave_opening_balances: [],
    leave_accruals: [],
    leave_days_taken: [],
    payslip_leave_summary: [],
    savings_products: [],
    savings_accounts: [],
    savings_transactions: [],
    fixed_assets: [],
    asset_depreciation_runs: [],
    bank_statement_lines: [],
    funding_facilities: [],
    funding_transactions: [],
    collaterals: [],
    audit_logs: [],
    company_details: {},
    sessions: new Map<string, SessionRecord>(),
    login_attempts: new Map<string, LoginAttemptState>(),
    counters: {},
  };
}

export const store: DataStore = createInitialStore();

const GL_TYPE_PREFIX: Record<AccountType, string> = {
  Asset: '1',
  Liability: '2',
  Equity: '3',
  Income: '4',
  Expense: '5',
};

export function nextGLCode(type: AccountType): string {
  const prefix = GL_TYPE_PREFIX[type];
  if (!prefix) throw new Error('Choose a valid GL account category before generating a code.');
  const start = Number(`${prefix}000`);
  const end = Number(`${prefix}999`);
  const used = new Set(store.accounts.map((account) => account.code));
  let candidate = Math.max(
    start,
    ...store.accounts
      .filter((account) => /^\d{4}$/.test(account.code) && account.code.startsWith(prefix))
      .map((account) => Number(account.code) + 1)
  );
  while (candidate <= end && used.has(String(candidate).padStart(4, '0'))) candidate += 1;
  if (candidate > end) throw new Error(`No four-digit GL codes remain for ${type} accounts.`);
  return String(candidate).padStart(4, '0');
}

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const databasePath = path.resolve(projectDir, process.env.DATABASE_PATH || 'data/microfinance.db');
const dataDir = path.dirname(databasePath);
let database: DatabaseSync | undefined;
const recordTables = Object.keys(store).filter((key) => Array.isArray(store[key as keyof DataStore]));
const keyValueTables = ['company_details', 'accounting_settings', 'payroll_settings'] as const;

function quoteIdentifier(identifier: string) {
  if (!/^[a-z][a-z0-9_]*$/i.test(identifier)) throw new Error(`Invalid SQLite identifier: ${identifier}`);
  return `"${identifier}"`;
}

function inferSqlType(value: unknown): string {
  if (value === null || value === undefined) return 'BLOB';
  if (typeof value === 'number') return Number.isInteger(value) ? 'INTEGER' : 'REAL';
  if (typeof value === 'bigint' || typeof value === 'boolean') return 'INTEGER';
  if (Buffer.isBuffer(value)) return 'BLOB';
  return 'TEXT';
}

function openDatabase() {
  if (database) return database;
  fs.mkdirSync(dataDir, { recursive: true });
  database = new DatabaseSync(databasePath);
  database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  for (const table of recordTables) {
    if (table === 'budget_line_item_extras') {
      database.exec(`CREATE TABLE IF NOT EXISTS ${quoteIdentifier(table)} (line_item_id INTEGER NOT NULL, field_name TEXT NOT NULL, field_value TEXT, PRIMARY KEY (line_item_id, field_name))`);
    } else {
      database.exec(`CREATE TABLE IF NOT EXISTS ${quoteIdentifier(table)} (id INTEGER PRIMARY KEY)`);
    }
  }
  for (const table of keyValueTables) {
    database.exec(`CREATE TABLE IF NOT EXISTS ${quoteIdentifier(table)} (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  }
  database.exec('CREATE TABLE IF NOT EXISTS sequences (name TEXT PRIMARY KEY, value INTEGER NOT NULL)');
  return database;
}

export function closeStore() {
  database?.close();
  database = undefined;
}

function loadStore(): boolean {
  const db = openDatabase();
  const total = recordTables.reduce((sum, table) => {
    return sum + Number((db.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}`).get() as { count: number }).count);
  }, 0);

  if (total === 0) {
    const hasLegacyTable = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'app_state'").get()
    );
    const legacy = hasLegacyTable
      ? db.prepare('SELECT payload FROM app_state WHERE id = 1').get() as { payload: string } | undefined
      : undefined;
    if (legacy) {
      const saved = JSON.parse(legacy.payload) as Partial<DataStore>;
      Object.assign(store, saved);
      store.sessions = new Map();
      store.login_attempts = new Map();
      persistStore();
      db.exec('DROP TABLE app_state');
      return true;
    }
  }

  for (const table of recordTables) {
    const rows = db.prepare(`SELECT * FROM ${quoteIdentifier(table)}`).all();
    (store as any)[table] = rows;
  }
  for (const table of keyValueTables) {
    const rows = db.prepare(`SELECT key, value FROM ${quoteIdentifier(table)}`).all() as Array<{ key: string; value: string }>;
    (store as any)[table] = Object.fromEntries(rows.map(({ key, value }) => [key, value]));
  }
  store.counters = Object.fromEntries(
    (db.prepare('SELECT name, value FROM sequences').all() as Array<{ name: string; value: number }>).map(({ name, value }) => [name, value])
  );
  // Session tokens are intentionally not restored from disk after a restart.
  store.sessions = new Map();
  store.login_attempts = new Map();
  return total > 0;
}

export function persistStore() {
  const db = openDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const table of recordTables) {
      const rows = (store as any)[table] as Array<Record<string, unknown>>;
      const quotedTable = quoteIdentifier(table);
      const existing = db.prepare(`PRAGMA table_info(${quotedTable})`).all() as Array<{ name: string }>;
      const columns = new Set(existing.map((column) => column.name));
      for (const row of rows) {
        for (const [key, value] of Object.entries(row)) {
          if (!columns.has(key)) {
            db.exec(`ALTER TABLE ${quotedTable} ADD COLUMN ${quoteIdentifier(key)} ${inferSqlType(value)}`);
            columns.add(key);
          }
        }
      }
      for (const column of columns) {
        if (column !== 'id' && column.endsWith('_id')) {
          const indexName = quoteIdentifier(`idx_${table}_${column}`);
          db.exec(`CREATE INDEX IF NOT EXISTS ${indexName} ON ${quotedTable} (${quoteIdentifier(column)})`);
        }
      }
      const keys = Array.from(columns).filter((key) => key !== 'id' || table !== 'budget_line_item_extras');
      const keyColumns = table === 'budget_line_item_extras' ? ['line_item_id', 'field_name'] : ['id'];
      const updateColumns = keys.filter((key) => !keyColumns.includes(key));
      const conflict = `(${keyColumns.map(quoteIdentifier).join(', ')})`;
      const upsertSql = `INSERT INTO ${quotedTable} (${keys.map(quoteIdentifier).join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) ON CONFLICT ${conflict} ${updateColumns.length ? `DO UPDATE SET ${updateColumns.map((key) => `${quoteIdentifier(key)} = excluded.${quoteIdentifier(key)}`).join(', ')}` : 'DO NOTHING'}`;
      const upsert = db.prepare(upsertSql);
      for (const row of rows) upsert.run(...keys.map((key) => (row as any)[key] ?? null));

      if (table === 'budget_line_item_extras') {
        const keep = new Set(rows.map((row) => `${row.line_item_id}\u0000${row.field_name}`));
        const existingRows = db.prepare(`SELECT line_item_id, field_name FROM ${quotedTable}`).all() as Array<{ line_item_id: number; field_name: string }>;
        const remove = db.prepare(`DELETE FROM ${quotedTable} WHERE line_item_id = ? AND field_name = ?`);
        for (const row of existingRows) if (!keep.has(`${row.line_item_id}\u0000${row.field_name}`)) remove.run(row.line_item_id, row.field_name);
      } else {
        const keep = new Set(rows.map((row) => Number(row.id)));
        const existingRows = db.prepare(`SELECT id FROM ${quotedTable}`).all() as Array<{ id: number }>;
        const remove = db.prepare(`DELETE FROM ${quotedTable} WHERE id = ?`);
        for (const row of existingRows) if (!keep.has(Number(row.id))) remove.run(row.id);
      }
    }

    for (const table of keyValueTables) {
      const quotedTable = quoteIdentifier(table);
      const values = (store as any)[table] as Record<string, string>;
      const upsert = db.prepare(`INSERT INTO ${quotedTable} (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
      for (const [key, value] of Object.entries(values)) upsert.run(key, value);
      const existingKeys = db.prepare(`SELECT key FROM ${quotedTable}`).all() as Array<{ key: string }>;
      const remove = db.prepare(`DELETE FROM ${quotedTable} WHERE key = ?`);
      const keys = new Set(Object.keys(values));
      for (const { key } of existingKeys) if (!keys.has(key)) remove.run(key);
    }

    const upsertSequence = db.prepare('INSERT INTO sequences (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value');
    for (const [name, value] of Object.entries(store.counters)) upsertSequence.run(name, value);
    const existingSequences = db.prepare('SELECT name FROM sequences').all() as Array<{ name: string }>;
    const removeSequence = db.prepare('DELETE FROM sequences WHERE name = ?');
    const sequenceNames = new Set(Object.keys(store.counters));
    for (const { name } of existingSequences) if (!sequenceNames.has(name)) removeSequence.run(name);
    db.exec('DROP TABLE IF EXISTS app_state');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function initStore() {
  const hasPersistedData = loadStore();
  if (hasPersistedData) {
    if (store.accounts.length > 0) {
      let migrated = false;
      for (const account of store.accounts) {
        const expectedPrefix = GL_TYPE_PREFIX[account.type];
        if (!/^\d{4}$/.test(account.code) || !account.code.startsWith(expectedPrefix)) {
          account.code = nextGLCode(account.type);
          migrated = true;
        }
        if ((account.type === 'Asset' || account.type === 'Liability') && !account.balance_sheet_classification) {
          account.balance_sheet_classification = ['1500', '1590'].includes(account.code) ? 'Non-current' : 'Current';
          migrated = true;
        }
      }
      if (migrated) persistStore();
    }
    return;
  }

  // 1. Seed Chart of Accounts
  const accounts: Array<[string, string, AccountType, number]> = [
    ['1000', 'Cash and Bank', 'Asset', 1],
    ['1010', 'Operating Bank Account', 'Asset', 1],
    ['1020', 'Mobile Money Float', 'Asset', 1],
    ['1030', 'Reserve Cash Vault', 'Asset', 1],
    ['1100', 'Loans Receivable - Principal', 'Asset', 1],
    ['1150', 'Interest Receivable', 'Asset', 1],
    ['1500', 'Property, Plant & Equipment', 'Asset', 1],
    ['1590', 'Accumulated Depreciation', 'Asset', 1],
    ['2000', 'Accounts Payable', 'Liability', 0],
    ['2050', 'Client Credit Balances / Unapplied Payments', 'Liability', 1],
    ['2060', 'Client Savings Deposits', 'Liability', 1],
    ['2200', 'Borrowings & Credit Lines', 'Liability', 1],
    ['3000', "Owner's Capital", 'Equity', 0],
    ['3100', 'Retained Earnings', 'Equity', 0],
    ['4000', 'Interest Income', 'Income', 1],
    ['4100', 'Admin Fee Income', 'Income', 1],
    ['4200', 'Penalty Fee Income', 'Income', 1],
    ['4300', 'Bad Debt Recovery Income', 'Income', 1],
    ['4400', 'Application Fee Income', 'Income', 1],
    ['4500', 'Rollover Fee Income', 'Income', 1],
    ['5000', 'Bad Debts Written Off', 'Expense', 1],
    ['5200', 'Savings Interest Expense', 'Expense', 1],
    ['5210', 'Finance & Borrowing Costs', 'Expense', 1],
    ['5300', 'Depreciation Expense', 'Expense', 1],
    ['5900', 'General Operating Expenses', 'Expense', 0],
    ['2100', 'PAYE Payable', 'Liability', 1],
    ['2150', 'NSSA Payable', 'Liability', 1],
    ['2160', 'AIDS Levy Payable', 'Liability', 1],
    ['2170', 'ZIMDEF Payable', 'Liability', 1],
    ['2180', 'Net Salaries Payable', 'Liability', 1],
    ['5100', 'Salaries and Wages Expense', 'Expense', 1],
    ['5110', 'Employer NSSA Contributions', 'Expense', 1],
    ['5120', 'ZIMDEF Training Levy Expense', 'Expense', 1],
  ];
  for (const [code, name, type, is_control] of accounts) {
    store.accounts.push({
      id: nextId('accounts'),
      code,
      name,
      type,
      balance_sheet_classification:
        type === 'Asset' || type === 'Liability'
          ? ['1500', '1590'].includes(code) ? 'Non-current' : 'Current'
          : null,
      parent_id: null,
      is_control,
    });
  }

  // 2. Seed Expense Categories
  const categories = [
    'Rent',
    'Salaries and Wages',
    'Utilities',
    'Office Supplies',
    'Transport',
    'Communication',
    'Loan Loss Provision',
    'Marketing',
    'Bank Charges',
    'Depreciation',
    'Miscellaneous',
  ];
  for (const name of categories) {
    store.expense_categories.push({
      id: nextId('expense_categories'),
      name,
      description: null,
    });
  }

  // 3. Seed Admin User (admin / admin123)
  const { hash, salt } = hashSecret('admin123');
  store.users.push({
    id: nextId('users'),
    username: 'admin',
    password_hash: hash,
    salt,
    full_name: 'System Administrator',
    role: 'admin',
    active: 1,
    security_question: null,
    security_answer_hash: null,
    security_answer_salt: null,
    created_at: nowIso(),
    last_login: null,
  });

  // 4. Seed Default Loan Products
  const products: Array<Omit<LoanProduct, 'id'>> = [
    {
      name: 'Standard Monthly Loan',
      interest_method: 'flat',
      interest_rate: 10.0,
      rate_period: 'month',
      admin_fee_pct: 2.0,
      application_fee_pct: 0.0,
      penalty_pct: 5.0,
      grace_period_days: 3,
      repayment_frequency: 'monthly',
      term_unit_label: 'months',
      phase2_term_months: null,
      phase2_frequency: null,
      active: 1,
    },
    {
      name: 'Non-Standard Weekly Loan (Flat)',
      interest_method: 'flat',
      interest_rate: 15.0,
      rate_period: 'loan_term',
      admin_fee_pct: 2.0,
      application_fee_pct: 0.0,
      penalty_pct: 5.0,
      grace_period_days: 2,
      repayment_frequency: 'weekly',
      term_unit_label: 'weeks',
      phase2_term_months: null,
      phase2_frequency: null,
      active: 1,
    },
    {
      name: 'Weekly Loan (Interest Over Tenure)',
      interest_method: 'flat',
      interest_rate: 20.0,
      rate_period: 'loan_term',
      admin_fee_pct: 2.0,
      application_fee_pct: 0.0,
      penalty_pct: 5.0,
      grace_period_days: 2,
      repayment_frequency: 'weekly',
      term_unit_label: 'weeks',
      phase2_term_months: null,
      phase2_frequency: null,
      active: 1,
    },
    {
      name: 'Interest-Only Balloon Loan',
      interest_method: 'interest_only_balloon',
      interest_rate: 20.0,
      rate_period: 'month',
      admin_fee_pct: 2.0,
      application_fee_pct: 0.0,
      penalty_pct: 5.0,
      grace_period_days: 3,
      repayment_frequency: 'monthly',
      term_unit_label: 'months',
      phase2_term_months: null,
      phase2_frequency: null,
      active: 1,
    },
  ];
  for (const prod of products) {
    store.loan_products.push({ id: nextId('loan_products'), ...prod });
  }

  // 5. Seed Zimbabwe Payroll Settings & USD PAYE Tax Bands
  store.payroll_settings = {
    nssa_employee_rate: '0.045',
    nssa_employer_rate: '0.045',
    nssa_ceiling: '70000',
    zimdef_rate: '0.01',
    aids_levy_rate: '0.03',
    elderly_disabled_credit_annual: '90000',
  };

  const defaultBands: Array<[number, number | null, number, number]> = [
    [0.0, 100.0, 0.0, 0.0],
    [100.01, 300.0, 0.2, 20.0],
    [300.01, 1000.0, 0.25, 35.0],
    [1000.01, 2000.0, 0.3, 85.0],
    [2000.01, 3000.0, 0.35, 185.0],
    [3000.01, null, 0.4, 335.0],
  ];
  for (const [lo, hi, rate, deduct] of defaultBands) {
    store.payroll_tax_bands.push({
      id: nextId('payroll_tax_bands'),
      currency: 'USD',
      lower_bound: toCents(lo),
      upper_bound: hi !== null ? toCents(hi) : null,
      rate,
      deduct: toCents(deduct),
    });
  }

  // 6. Seed Default Leave Types
  const leaveDefaults: Array<[string, number]> = [
    ['Annual Leave', 1.75],
    ['Sick Leave', 0.0],
    ['Compassionate Leave', 0.0],
  ];
  for (const [name, rate] of leaveDefaults) {
    store.leave_types.push({
      id: nextId('leave_types'),
      name,
      accrual_days_per_month: rate,
      active: 1,
    });
  }

  // 7. Seed Default Savings Products
  const savingsDefaults: Array<Omit<SavingsProduct, 'id'>> = [
    {
      code: 'SAV-REG',
      name: 'Regular Voluntary Savings',
      annual_interest_rate: 4.5,
      min_balance: toCents(10),
      withdrawal_fee_pct: 0.0,
      active: 1,
    },
    {
      code: 'SAV-TRM',
      name: 'Fixed Term Deposit (90-Day)',
      annual_interest_rate: 9.0,
      min_balance: toCents(250),
      withdrawal_fee_pct: 1.5,
      active: 1,
    },
    {
      code: 'SAV-SEC',
      name: 'Compulsory Loan Security',
      annual_interest_rate: 2.0,
      min_balance: toCents(50),
      withdrawal_fee_pct: 0.0,
      active: 1,
    },
  ];
  for (const sp of savingsDefaults) {
    store.savings_products.push({ id: nextId('savings_products'), ...sp });
  }

  // 8. Seed Default Locations & Interest Rate Presets
  for (const loc of ['Harare CBD', 'Bulawayo', 'Mutare']) {
    store.locations.push({ id: nextId('locations'), name: loc, active: 1 });
  }
  const presets: Array<[string, number]> = [
    ['5% Monthly Standard', 5],
    ['10% Monthly Micro', 10],
    ['15% Flat Term', 15],
    ['20% Balloon', 20],
  ];
  for (const [label, rate] of presets) {
    store.interest_rate_presets.push({ id: nextId('interest_rate_presets'), label, rate, active: 1 });
  }

  // 9. Seed Default Company Details
  store.company_details = {
    company_name: 'Microfinance Manager',
    tagline: 'Institutional Lending, Treasury & Accounting Platform',
    address: '',
    phone: '',
    email: '',
    currency_symbol: '$',
  };
  persistStore();
}
