import {
  store,
  Account,
  AccountType,
  AccountingPeriod,
  CostCenter,
  Disbursement,
  Repayment,
  Fee,
  BadDebt,
  BadDebtRecovery,
  Expense,
  JournalEntry,
  JournalLine,
  nextId,
  nextGLCode,
  nowIso,
  todayIso,
} from '../store.js';
import { roundCents } from '../money.js';

export class UnbalancedEntryError extends Error {}

export class DuplicateJournalSourceError extends Error {
  constructor(sourceType: string, sourceId: number) {
    super(`Journal source ${sourceType} ${sourceId} has already been posted.`);
    this.name = 'DuplicateJournalSourceError';
  }
}

export const ACCOUNT_TYPES: AccountType[] = ['Asset', 'Liability', 'Equity', 'Income', 'Expense'];
export const PROFIT_AND_LOSS_CODE = '3200';
export const CASH_AND_BANK_CODES = ['1000', '1010', '1020', '1030'] as const;

export const PROTECTED_CODES = new Set([
  '1000', '1010', '1020', '1030', '1100', '1150', '1190', '1500', '1590',
  '2000', '2050', '2060', '2200', '3000', '3100',
  '4000', '4100', '4200', '4300', '4400', '4500',
  '5000', '5050', '5200', '5210', '5300',
  PROFIT_AND_LOSS_CODE,
  '2100', '2150', '2160', '2170', '2180', '5100', '5110', '5120',
]);

export function resolveAccount(codeOrNameOrId: string | number): Account {
  const acc =
    typeof codeOrNameOrId === 'number'
      ? store.accounts.find((a) => a.id === codeOrNameOrId)
      : store.accounts.find((a) => a.code === codeOrNameOrId || a.name === codeOrNameOrId);
  if (!acc) {
    throw new Error(`Account '${codeOrNameOrId}' not found in chart of accounts.`);
  }
  return acc;
}

export function listAccounts(): Account[] {
  return [...store.accounts].sort((a, b) => a.code.localeCompare(b.code));
}

export function listCostCenters(activeOnly = false): CostCenter[] {
  return store.cost_centers
    .filter((center) => !activeOnly || center.active === 1)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function createCostCenter(name: string): CostCenter {
  const normalized = String(name || '').trim();
  if (!normalized || normalized.length > 80) throw new Error('Cost center name must be between 1 and 80 characters.');
  if (store.cost_centers.some((center) => center.name.toLowerCase() === normalized.toLowerCase())) {
    throw new Error('A cost center with that name already exists.');
  }
  const center: CostCenter = { id: nextId('cost_centers'), name: normalized, active: 1 };
  store.cost_centers.push(center);
  return center;
}

export function updateCostCenter(id: number, updates: { name?: string; active?: boolean }) {
  const center = store.cost_centers.find((item) => item.id === id);
  if (!center) throw new Error('Cost center not found.');
  if (updates.name !== undefined) {
    const name = String(updates.name).trim();
    if (!name || name.length > 80) throw new Error('Cost center name must be between 1 and 80 characters.');
    if (store.cost_centers.some((item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) {
      throw new Error('A cost center with that name already exists.');
    }
    center.name = name;
  }
  if (updates.active !== undefined) center.active = updates.active ? 1 : 0;
  return center;
}

export function deleteCostCenter(id: number) {
  if (!store.cost_centers.some((center) => center.id === id)) throw new Error('Cost center not found.');
  if (store.journal_lines.some((line) => line.cost_center_id === id) ||
    store.approval_requests.some((request) => request.status === 'Pending' &&
      Array.isArray(request.payload.lines) &&
      request.payload.lines.some((line) => Number((line as { cost_center_id?: unknown }).cost_center_id) === id))) {
    throw new Error('Cost center is referenced by a posted journal or pending approval. Deactivate it instead.');
  }
  store.cost_centers = store.cost_centers.filter((center) => center.id !== id);
}

export function getAccount(accountId: number): Account | undefined {
  return store.accounts.find((a) => a.id === accountId);
}

export function accountHasActivity(accountId: number): boolean {
  return store.journal_lines.some((jl) => jl.account_id === accountId);
}

export function createAccount(
  code: string | null | undefined,
  name: string,
  type: AccountType,
  isControl = false,
  parentId: number | null = null,
  fxRevaluationTreatment: Account['fx_revaluation_treatment'] = 'exclude'
): number {
  const n = (name || '').trim();
  if (!n) throw new Error('Name is required.');
  if (!ACCOUNT_TYPES.includes(type)) {
    throw new Error(`Type must be one of: ${ACCOUNT_TYPES.join(', ')}.`);
  }
  const c = (code || '').trim() || nextGLCode(type);
  if (store.accounts.some((a) => a.code === c || a.name === n)) {
    throw new Error('An account with that code or name already exists.');
  }
  const id = nextId('accounts');
  store.accounts.push({
    id,
    code: c,
    name: n,
    type,
    parent_id: parentId,
    is_control: isControl ? 1 : 0,
    fx_revaluation_treatment: fxRevaluationTreatment,
  });
  return id;
}

export function updateAccount(
  accountId: number,
  updates: {
    code?: string;
    name?: string;
    type?: AccountType;
    is_control?: boolean;
    fx_revaluation_treatment?: Account['fx_revaluation_treatment'];
  }
) {
  const row = getAccount(accountId);
  if (!row) throw new Error('Account not found.');

  if (updates.code !== undefined) {
    const newCode = updates.code.trim();
    if (PROTECTED_CODES.has(row.code) && newCode !== row.code) {
      throw new Error(
        `'${row.code} - ${row.name}' is a core system account posted to directly by the accounting engine, so its code can't be changed (you can still rename it).`
      );
    }
    if (newCode !== row.code && store.accounts.some((a) => a.code === newCode && a.id !== accountId)) {
      throw new Error(`Account code '${newCode}' already exists.`);
    }
    row.code = newCode;
  }
  if (updates.name !== undefined) {
    row.name = updates.name.trim();
  }
  if (updates.type !== undefined) {
    if (!ACCOUNT_TYPES.includes(updates.type)) {
      throw new Error(`Type must be one of: ${ACCOUNT_TYPES.join(', ')}.`);
    }
    if (PROTECTED_CODES.has(row.code) && updates.type !== row.type && accountHasActivity(accountId)) {
      throw new Error(
        `'${row.code} - ${row.name}' already has posted transactions; changing its category now would make past statements inconsistent.`
      );
    }
    row.type = updates.type;
  }
  if (updates.is_control !== undefined) {
    if (row.is_control && !updates.is_control &&
      (PROTECTED_CODES.has(row.code) || accountHasActivity(accountId))) {
      throw new Error(
        `'${row.code} - ${row.name}' is a protected control account and can't be unlocked after it is used by the accounting engine.`
      );
    }
    row.is_control = updates.is_control ? 1 : 0;
  }
  if (updates.fx_revaluation_treatment !== undefined) {
    if (!['pnl', 'fctr', 'exclude'].includes(updates.fx_revaluation_treatment)) {
      throw new Error('FX treatment must be P&L, FCTR/OCI, or excluded.');
    }
    row.fx_revaluation_treatment = updates.fx_revaluation_treatment;
  }
}

export function deleteAccount(accountId: number) {
  const row = getAccount(accountId);
  if (!row) throw new Error('Account not found.');
  if (PROTECTED_CODES.has(row.code)) {
    throw new Error(
      `'${row.code} - ${row.name}' is a core system account used directly by the accounting engine and can't be deleted.`
    );
  }
  if (accountHasActivity(accountId)) {
    throw new Error(
      `Can't delete '${row.code} - ${row.name}' - it already has posted journal entries against it.`
    );
  }
  store.accounts = store.accounts.filter((a) => a.id !== accountId);
}

export function ensureProfitAndLossAccount(): number {
  const existing = store.accounts.find((a) => a.code === PROFIT_AND_LOSS_CODE);
  if (existing) return existing.id;
  return createAccount(PROFIT_AND_LOSS_CODE, 'Profit and Loss Account', 'Equity', false);
}

export function getOrCreateExpenseAccount(categoryName: string): number {
  const code = 'EXP-' + categoryName.trim().toUpperCase().replace(/ /g, '_').slice(0, 20);
  const existing = store.accounts.find((a) => a.code === code);
  if (existing) return existing.id;
  const parent = store.accounts.find((a) => a.code === '5900');
  return createAccount(code, categoryName, 'Expense', false, parent ? parent.id : null);
}

export interface JournalLineInput {
  account: string | number;
  debit?: number;
  credit?: number;
  memo?: string | null;
  location?: string | null;
  cost_center_id?: number | null;
  transaction_debit?: number;
  transaction_credit?: number;
  dimensions?: Record<string, string>;
  tax_code_id?: number | null;
  tax_generated?: boolean;
  base_debit_override?: number;
  base_credit_override?: number;
}

export interface JournalInput {
  entry_date: string;
  description: string;
  lines: JournalLineInput[];
  reference?: string | null;
  location?: string | null;
  currency_code?: string | null;
  exchange_rate?: number;
  auto_reverse_date?: string | null;
  fx_revaluation_currency?: string | null;
}

export function getBaseCurrencyCode(): string {
  const code = String(store.company_details.base_currency_code || 'USD').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : 'USD';
}

export function getAccountingSettings() {
  const baseCurrency = getBaseCurrencyCode();
  const journalCount = store.journal_entries.length;
  const fxDisplayMode = store.company_details.fx_rate_display_mode === 'inverse' ? 'inverse' : 'direct';
  return {
    base_currency_code: baseCurrency,
    currency_symbol: store.company_details.currency_symbol || '$',
    fx_rate_display_mode: fxDisplayMode as 'direct' | 'inverse',
    require_treasury_rate: store.company_details.require_treasury_rate !== 'false',
    journal_count: journalCount,
    currency_locked: journalCount > 0,
    exchange_rate_count: store.exchange_rates.length,
    open_period_count: store.accounting_periods.filter((p) => p.status === 'Open').length,
    closed_period_count: store.accounting_periods.filter((p) => p.status === 'Closed').length,
  };
}

export function updateAccountingSettings(input: {
  base_currency_code?: string;
  currency_symbol?: string;
  fx_rate_display_mode?: 'direct' | 'inverse';
  require_treasury_rate?: boolean;
}) {
  const previousBase = getBaseCurrencyCode();
  let nextBase = previousBase;
  if (input.base_currency_code !== undefined) {
    const candidate = String(input.base_currency_code || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(candidate)) {
      throw new Error('Reporting currency must be a three-letter ISO code.');
    }
    if (candidate !== previousBase && store.journal_entries.length > 0) {
      throw new Error('Reporting currency cannot be changed after GL journals exist; historical balances would no longer be comparable.');
    }
    nextBase = candidate;
  }
  store.company_details.base_currency_code = nextBase;
  if (input.currency_symbol !== undefined) {
    const sym = String(input.currency_symbol || '').trim();
    if (sym.length > 8) throw new Error('Currency symbol must be 8 characters or fewer.');
    store.company_details.currency_symbol = sym || nextBase;
  }
  if (input.fx_rate_display_mode !== undefined) {
    store.company_details.fx_rate_display_mode = input.fx_rate_display_mode === 'inverse' ? 'inverse' : 'direct';
  }
  if (input.require_treasury_rate !== undefined) {
    store.company_details.require_treasury_rate = input.require_treasury_rate ? 'true' : 'false';
  }
  return {
    previous_base_currency: previousBase,
    settings: getAccountingSettings(),
  };
}

function isValidIsoDate(value: string): boolean {
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(timestamp) &&
    new Date(timestamp).toISOString().slice(0, 10) === value;
}

export function getAccountingPeriod(date: string): AccountingPeriod | undefined {
  return store.accounting_periods.find((period) => period.start_date <= date && period.end_date >= date);
}

export function assertAccountingPeriodOpen(date: string) {
  const period = getAccountingPeriod(date);
  if (period?.status === 'Closed') {
    throw new Error(`Accounting period '${period.name}' is closed; postings dated ${date} are blocked.`);
  }
}

export function listAccountingPeriods(): AccountingPeriod[] {
  return store.accounting_periods.slice().sort((a, b) => a.start_date.localeCompare(b.start_date));
}

export function createAccountingPeriod(input: {
  name: string;
  start_date: string;
  end_date: string;
}): AccountingPeriod {
  const name = String(input.name || '').trim();
  const start = String(input.start_date || '');
  const end = String(input.end_date || '');
  if (!name || name.length > 80) throw new Error('Period name must be between 1 and 80 characters.');
  if (!isValidIsoDate(start) || !isValidIsoDate(end) || start > end) {
    throw new Error('Enter a valid period date range.');
  }
  if (store.accounting_periods.some((period) => period.start_date <= end && period.end_date >= start)) {
    throw new Error('Accounting periods cannot overlap.');
  }
  const period: AccountingPeriod = {
    id: nextId('accounting_periods'),
    name,
    start_date: start,
    end_date: end,
    status: 'Open',
    closed_by: null,
    closed_at: null,
  };
  store.accounting_periods.push(period);
  return period;
}

export function setAccountingPeriodStatus(id: number, status: 'Open' | 'Closed', userId: number) {
  const period = store.accounting_periods.find((item) => item.id === id);
  if (!period) throw new Error('Accounting period not found.');
  if (status === 'Closed' && store.approval_requests.some((request) =>
    request.status === 'Pending' &&
    request.action === 'journal_entry' &&
    request.payload.entry_date >= period.start_date &&
    request.payload.entry_date <= period.end_date
  )) {
    throw new Error('This period contains pending journal approvals. Resolve them before closing the period.');
  }
  if (status === 'Closed' && store.journal_entries.some((entry) =>
    entry.entry_date >= period.start_date && entry.entry_date <= period.end_date &&
    entry.auto_reverse_date && entry.auto_reverse_date <= period.end_date &&
    !store.journal_entries.some((candidate) => candidate.reversal_of_id === entry.id)
  )) {
    throw new Error('This period contains an unprocessed auto-reversal. Process the reversal before closing the period.');
  }
  period.status = status;
  period.closed_by = status === 'Closed' ? userId : null;
  period.closed_at = status === 'Closed' ? nowIso() : null;
  return period;
}

export function preflightJournal(input: JournalInput) {
  const errors: string[] = [];
  const entryDate = String(input.entry_date || '');
  if (!isValidIsoDate(entryDate)) errors.push('Enter a valid journal date.');
  const period = getAccountingPeriod(entryDate);
  if (period?.status === 'Closed') errors.push(`Accounting period '${period.name}' is closed.`);
  const description = String(input.description || '').trim();
  if (!description) errors.push('Description is required.');
  if (description.length > 250) errors.push('Description must be 250 characters or fewer.');
  const reference = String(input.reference || '').trim();
  if (!reference) errors.push('Reference is required.');
  if (reference.length > 80) errors.push('Reference must be 80 characters or fewer.');

  const baseCurrency = getBaseCurrencyCode();
  const transactionCurrency = String(input.currency_code || baseCurrency).trim().toUpperCase();
  const exchangeRate = transactionCurrency === baseCurrency ? 1 : Number(input.exchange_rate);
  const calculationRate = Number.isFinite(exchangeRate) && exchangeRate > 0 ? exchangeRate : 1;
  if (!/^[A-Z]{3}$/.test(transactionCurrency)) errors.push('Transaction currency must be a three-letter ISO code.');
  if (transactionCurrency !== baseCurrency &&
    (!Number.isFinite(exchangeRate) || exchangeRate <= 0 || exchangeRate > 1e12)) {
    errors.push('A positive exchange rate is required for foreign-currency journals.');
  }
  if (input.auto_reverse_date) {
    const reverseDate = String(input.auto_reverse_date);
    if (!isValidIsoDate(reverseDate) || reverseDate < entryDate) {
      errors.push('Auto-reversal date must be valid and on or after the journal date.');
    } else if (getAccountingPeriod(reverseDate)?.status === 'Closed') {
      errors.push('Auto-reversal date falls inside a closed accounting period.');
    }
  }
  const taxBreakdown = new Map<number, number>();
  const sourceLines = Array.isArray(input.lines) ? input.lines : [];
  const effectiveLines: JournalLineInput[] = sourceLines.flatMap((rawLine, index) => {
    const taxCodeId = rawLine.tax_code_id == null ? null : Number(rawLine.tax_code_id);
    if (taxCodeId === null) return [rawLine];
    if (!Number.isInteger(taxCodeId)) {
      errors.push(`Line ${index + 1}: select a valid tax code.`);
      return [rawLine];
    }
    const taxCode = store.tax_codes.find((item) => item.id === taxCodeId && item.active === 1);
    if (!taxCode) {
      errors.push(`Line ${index + 1}: select an active tax code.`);
      return [rawLine];
    }
    let taxedAccount: Account;
    try {
      taxedAccount = resolveAccount(rawLine.account);
    } catch (error) {
      errors.push(`Line ${index + 1}: ${error instanceof Error ? error.message : 'Select a valid account.'}`);
      return [rawLine];
    }
    if (taxCode.direction === 'input' && !['Asset', 'Expense'].includes(taxedAccount.type)) {
      errors.push(`Line ${index + 1}: input tax can only be applied to an Asset or Expense account.`);
      return [rawLine];
    }
    if (taxCode.direction === 'output' && !['Income', 'Liability'].includes(taxedAccount.type)) {
      errors.push(`Line ${index + 1}: output tax can only be applied to an Income or Liability account.`);
      return [rawLine];
    }
    let taxAccount: Account;
    try {
      taxAccount = resolveAccount(taxCode.tax_account_code);
    } catch {
      errors.push(`Line ${index + 1}: tax account for ${taxCode.code} is no longer available.`);
      return [rawLine];
    }
    if (taxAccount.is_control ||
      (taxCode.direction === 'input' && taxAccount.type !== 'Asset') ||
      (taxCode.direction === 'output' && taxAccount.type !== 'Liability')) {
      errors.push(`Line ${index + 1}: tax account configuration for ${taxCode.code} is invalid.`);
      return [rawLine];
    }
    const debit = roundCents(Number(rawLine.debit || 0));
    const credit = roundCents(Number(rawLine.credit || 0));
    if ((debit > 0) === (credit > 0)) {
      errors.push(`Line ${index + 1}: tax can only be calculated for a line with an amount on exactly one side.`);
      return [rawLine];
    }
    const gross = debit || credit;
    const taxAmount = roundCents(gross * taxCode.rate_percent / (100 + taxCode.rate_percent));
    const netAmount = gross - taxAmount;
    const grossBase = roundCents(gross * calculationRate);
    const taxBase = roundCents(taxAmount * calculationRate);
    const netBase = grossBase - taxBase;
    taxBreakdown.set(taxCodeId, roundCents((taxBreakdown.get(taxCodeId) || 0) + taxAmount));
    const netLine: JournalLineInput = {
      ...rawLine,
      debit: debit > 0 ? netAmount : 0,
      credit: credit > 0 ? netAmount : 0,
      tax_code_id: taxCodeId,
      base_debit_override: debit > 0 ? netBase : 0,
      base_credit_override: credit > 0 ? netBase : 0,
    };
    if (taxAmount === 0) return [netLine];
    return [
      netLine,
      {
        account: taxAccount.code,
        debit: debit > 0 ? taxAmount : 0,
        credit: credit > 0 ? taxAmount : 0,
        memo: `${taxCode.code} tax`,
        location: rawLine.location,
        cost_center_id: rawLine.cost_center_id,
        dimensions: rawLine.dimensions,
        tax_code_id: taxCodeId,
        tax_generated: true,
        base_debit_override: debit > 0 ? taxBase : 0,
        base_credit_override: credit > 0 ? taxBase : 0,
      },
    ];
  });
  if (!Array.isArray(input.lines) || input.lines.length < 2 || effectiveLines.length > 200) {
    errors.push('Add between 2 and 200 journal lines.');
  }

  const lines: Array<JournalLineInput & {
    account: string;
    account_name: string;
    base_debit: number;
    base_credit: number;
  }> = [];
  let debitTotal = 0;
  let creditTotal = 0;
  let baseDebitTotal = 0;
  let baseCreditTotal = 0;
  for (const [index, rawLine] of effectiveLines.entries()) {
    const lineNumber = index + 1;
    let account: Account;
    try {
      account = resolveAccount(rawLine.account);
    } catch (error) {
      errors.push(`Line ${lineNumber}: ${error instanceof Error ? error.message : 'Select a valid account.'}`);
      continue;
    }

    const debit = Number(rawLine.debit ?? 0);
    const credit = Number(rawLine.credit ?? 0);
    if (!Number.isFinite(debit) || !Number.isFinite(credit) || debit < 0 || credit < 0) {
      errors.push(`Line ${lineNumber}: amounts must be valid non-negative values.`);
      continue;
    }
    const debitCents = roundCents(debit);
    const creditCents = roundCents(credit);
    if ((debitCents > 0) === (creditCents > 0)) {
      errors.push(`Line ${lineNumber}: enter an amount on exactly one side.`);
    }
    if (account.is_control) {
      errors.push(`Line ${lineNumber}: control account ${account.code} is restricted to automated posting groups.`);
    }

    const location = rawLine.location || input.location || null;
    if (location && !store.locations.some((row) => row.name === location && row.active === 1)) {
      errors.push(`Line ${lineNumber}: select an active branch/location.`);
    }
    const costCenterId = rawLine.cost_center_id == null ? null : Number(rawLine.cost_center_id);
    if (costCenterId !== null && !store.cost_centers.some((row) => row.id === costCenterId && row.active === 1)) {
      errors.push(`Line ${lineNumber}: select an active cost center.`);
    }

    const baseDebit = rawLine.base_debit_override == null
      ? roundCents(debitCents * calculationRate)
      : roundCents(rawLine.base_debit_override);
    const baseCredit = rawLine.base_credit_override == null
      ? roundCents(creditCents * calculationRate)
      : roundCents(rawLine.base_credit_override);
    debitTotal = roundCents(debitTotal + debitCents);
    creditTotal = roundCents(creditTotal + creditCents);
    baseDebitTotal = roundCents(baseDebitTotal + baseDebit);
    baseCreditTotal = roundCents(baseCreditTotal + baseCredit);
    const dimensions: Record<string, string> = {};
    for (const [code, rawValue] of Object.entries(rawLine.dimensions || {})) {
      const dimension = store.dimensions.find((item) => item.code === code && item.active === 1);
      const value = String(rawValue || '').trim();
      if (!dimension) errors.push(`Line ${lineNumber}: unknown or inactive dimension '${code}'.`);
      else if (value.length > 100) errors.push(`Line ${lineNumber}: ${dimension.name} must be 100 characters or fewer.`);
      else if (value) dimensions[code] = value;
    }
    lines.push({
      account: account.code,
      account_name: account.name,
      debit: debitCents,
      credit: creditCents,
      base_debit: baseDebit,
      base_credit: baseCredit,
      memo: String(rawLine.memo || '').trim() || null,
      location,
      cost_center_id: costCenterId,
      dimensions,
      tax_code_id: rawLine.tax_code_id == null ? null : Number(rawLine.tax_code_id),
      tax_generated: Boolean(rawLine.tax_generated),
    });
  }
  if (debitTotal <= 0 || creditTotal <= 0) errors.push('Journal must contain non-zero debits and credits.');
  if (debitTotal !== creditTotal) {
    errors.push(`Journal is out of balance by ${fmtAmount(Math.abs(debitTotal - creditTotal))}.`);
  }
  if (baseDebitTotal !== baseCreditTotal) {
    errors.push(`Base-currency journal is out of balance by ${fmtAmount(Math.abs(baseDebitTotal - baseCreditTotal))}.`);
  }
  const warnings: string[] = [];
  if (transactionCurrency !== baseCurrency && Number.isFinite(exchangeRate) && exchangeRate > 0) {
    const matchesTreasury = store.exchange_rates.some((rate) =>
      rate.rate_date === entryDate &&
      rate.base_currency === baseCurrency &&
      rate.transaction_currency === transactionCurrency &&
      Math.abs(Number(rate.rate) - exchangeRate) <= 1e-8
    );
    if (!matchesTreasury) {
      warnings.push(
        `No matching ${baseCurrency}/${transactionCurrency} daily rate for ${entryDate} is stored in Treasury. Record the verified RBZ rate in Treasury so it is archived for audit and revaluation.`
      );
    }
  }
  if (reference && store.journal_entries.some((entry) =>
    entry.entry_date === entryDate &&
    String(entry.reference || '').trim().toLowerCase() === reference.toLowerCase() &&
    entry.transaction_currency === transactionCurrency &&
    store.journal_lines
      .filter((line) => line.journal_entry_id === entry.id)
      .reduce((sum, line) => sum + line.debit, 0) === baseDebitTotal
  )) {
    warnings.push('A posted journal already has the same date, reference, currency, and amount.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    debit_total: debitTotal,
    credit_total: creditTotal,
    base_debit_total: baseDebitTotal,
    base_credit_total: baseCreditTotal,
    tax_total: [...taxBreakdown.values()].reduce((sum, amount) => roundCents(sum + amount), 0),
    tax_breakdown: [...taxBreakdown.entries()].map(([tax_code_id, amount]) => ({
      tax_code_id,
      amount,
      code: store.tax_codes.find((taxCode) => taxCode.id === tax_code_id)?.code || '',
    })),
    difference: roundCents(debitTotal - creditTotal),
    lines,
  };
}

export function listForeignCurrencyExposureCurrencies(asOfDate: string): string[] {
  const baseCurrency = getBaseCurrencyCode();
  const eligibleEntries = store.journal_entries.filter((entry) =>
    entry.entry_date <= asOfDate &&
    entry.transaction_currency &&
    entry.transaction_currency !== baseCurrency &&
    !entry.fx_revaluation_currency
  );
  const entryById = new Map(eligibleEntries.map((entry) => [entry.id, entry]));
  const balances = new Map<string, number>();
  for (const line of store.journal_lines) {
    const entry = entryById.get(line.journal_entry_id);
    if (!entry) continue;
    const account = getAccount(line.account_id);
    if (!account || (account.fx_revaluation_treatment || 'exclude') === 'exclude') continue;
    const key = `${entry.transaction_currency}:${line.account_id}`;
    balances.set(key, roundCents(
      (balances.get(key) || 0) +
      roundCents(line.transaction_debit ?? line.debit) -
      roundCents(line.transaction_credit ?? line.credit)
    ));
  }
  return [...new Set([...balances.entries()]
    .filter(([, balance]) => balance !== 0)
    .map(([key]) => key.slice(0, key.indexOf(':'))))].sort();
}

export function previewFxRevaluation(input: {
  as_of_date: string;
  pnl_offset_account: string;
  fctr_offset_account: string;
}) {
  const asOfDate = String(input.as_of_date || '');
  if (!isValidIsoDate(asOfDate)) throw new Error('Enter a valid FX revaluation date.');
  assertAccountingPeriodOpen(asOfDate);
  const pnlOffset = resolveAccount(input.pnl_offset_account);
  const fctrOffset = resolveAccount(input.fctr_offset_account);
  if (pnlOffset.is_control || !['Income', 'Expense'].includes(pnlOffset.type)) {
    throw new Error('Select a non-control Income or Expense account for FX gains/losses.');
  }
  if (fctrOffset.is_control || fctrOffset.type !== 'Equity') {
    throw new Error('Select a non-control Equity account for FCTR/OCI.');
  }
  if ((pnlOffset.fx_revaluation_treatment || 'exclude') !== 'exclude' ||
    (fctrOffset.fx_revaluation_treatment || 'exclude') !== 'exclude') {
    throw new Error('FX gain/loss and FCTR/OCI offset accounts must be excluded from revaluation.');
  }
  if (pnlOffset.id === fctrOffset.id) throw new Error('P&L and FCTR/OCI offset accounts must be different.');

  const baseCurrency = getBaseCurrencyCode();
  const exposures = new Map<string, Map<number, { transaction: number; base: number; revaluation: number }>>();
  const rates = new Map(store.exchange_rates
    .filter((rate) => rate.rate_date === asOfDate && rate.base_currency === baseCurrency)
    .map((rate) => [rate.transaction_currency, rate.rate]));
  for (const entry of store.journal_entries) {
    if (entry.entry_date > asOfDate) continue;
    const currency = entry.fx_revaluation_currency || entry.transaction_currency;
    if (!currency || currency === baseCurrency) continue;
    for (const line of store.journal_lines.filter((item) => item.journal_entry_id === entry.id)) {
      let accounts = exposures.get(currency);
      if (!accounts) {
        accounts = new Map();
        exposures.set(currency, accounts);
      }
      const current = accounts.get(line.account_id) || { transaction: 0, base: 0, revaluation: 0 };
      if (entry.fx_revaluation_currency) {
        current.revaluation = roundCents(current.revaluation + line.debit - line.credit);
      } else {
        current.transaction = roundCents(
          current.transaction +
          roundCents(line.transaction_debit ?? line.debit) -
          roundCents(line.transaction_credit ?? line.credit)
        );
        current.base = roundCents(current.base + line.debit - line.credit);
      }
      accounts.set(line.account_id, current);
    }
  }

  const errors: string[] = [];
  const entries: Array<{
    currency: string;
    exchange_rate: number;
    lines: Array<{ account: string; debit: number; credit: number }>;
    debit_total: number;
    credit_total: number;
  }> = [];
  for (const [currency, accountBalances] of exposures) {
    const exchangeRate = rates.get(currency);
    if (!exchangeRate || !Number.isFinite(exchangeRate) || exchangeRate <= 0) {
      errors.push(`No stored ${baseCurrency}/${currency} exchange rate exists for ${asOfDate}.`);
      continue;
    }
    const lines: Array<{ account: string; debit: number; credit: number }> = [];
    let pnlAdjustment = 0;
    let fctrAdjustment = 0;
    for (const [accountId, balance] of accountBalances) {
      const account = getAccount(accountId);
      if (!account || account.fx_revaluation_treatment === 'exclude' || !account.fx_revaluation_treatment) continue;
      if (balance.transaction === 0) continue;
      if (account.is_control) {
        errors.push(`Control account ${account.code} cannot be revalued through a manual FX journal.`);
        continue;
      }
      const targetBase = roundCents(balance.transaction * exchangeRate);
      const difference = roundCents(targetBase - balance.base - balance.revaluation);
      if (difference === 0) continue;
      lines.push({
        account: account.code,
        debit: Math.max(0, difference),
        credit: Math.max(0, -difference),
      });
      if (account.fx_revaluation_treatment === 'pnl') pnlAdjustment = roundCents(pnlAdjustment + difference);
      else if (account.fx_revaluation_treatment === 'fctr') fctrAdjustment = roundCents(fctrAdjustment + difference);
    }
    if (pnlAdjustment !== 0) {
      lines.push({
        account: pnlOffset.code,
        debit: Math.max(0, -pnlAdjustment),
        credit: Math.max(0, pnlAdjustment),
      });
    }
    if (fctrAdjustment !== 0) {
      lines.push({
        account: fctrOffset.code,
        debit: Math.max(0, -fctrAdjustment),
        credit: Math.max(0, fctrAdjustment),
      });
    }
    if (lines.length === 0) continue;
    const debitTotal = roundCents(lines.reduce((sum, line) => sum + line.debit, 0));
    const creditTotal = roundCents(lines.reduce((sum, line) => sum + line.credit, 0));
    if (debitTotal !== creditTotal) {
      errors.push(`${currency} revaluation does not balance; verify account treatment and offsets.`);
      continue;
    }
    entries.push({ currency, exchange_rate: exchangeRate, lines, debit_total: debitTotal, credit_total: creditTotal });
  }
  return { as_of_date: asOfDate, base_currency: baseCurrency, entries, errors };
}

function fmtAmount(cents: number): string {
  return (cents / 100).toFixed(2);
}

function postingGroupFor(sourceType: string | null | undefined): string {
  if (sourceType === 'manual' || sourceType === 'manual_journal') return 'manual';
  if (sourceType === 'journal_reversal') return 'reversal';
  if (!sourceType) return 'system';
  if (['disbursement', 'repayment', 'fee', 'bad_debt', 'bad_debt_recovery', 'rollover'].includes(sourceType)) return 'lending';
  if (['savings_deposit', 'savings_withdrawal', 'savings_interest'].includes(sourceType)) return 'savings';
  if (sourceType.startsWith('payroll')) return 'payroll';
  if (sourceType.startsWith('asset')) return 'fixed_assets';
  if (['ifrs9_ecl', 'ifrs9_interest'].includes(sourceType)) return 'ifrs9';
  if (sourceType === 'expense') return 'expenses';
  if (sourceType === 'period_close') return 'period_close';
  return 'system';
}

export function postJournal(opts: {
  entry_date: string;
  description: string;
  lines: JournalLineInput[];
  source_type?: string | null;
  source_id?: number | null;
  reference?: string | null;
  created_by?: number | null;
  location?: string | null;
  reversal_of_id?: number | null;
  approval_request_id?: number | null;
  approved_by?: number | null;
  transaction_currency?: string | null;
  exchange_rate?: number;
  auto_reverse_date?: string | null;
  fx_revaluation_currency?: string | null;
}): number {
  const entryDate = String(opts.entry_date || '');
  if (!isValidIsoDate(entryDate)) throw new Error('Enter a valid journal date.');
  assertAccountingPeriodOpen(entryDate);
  const description = String(opts.description || '').trim();
  if (!description || description.length > 250) throw new Error('Journal description must be between 1 and 250 characters.');
  const baseCurrency = getBaseCurrencyCode();
  const transactionCurrency = String(opts.transaction_currency || baseCurrency).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(transactionCurrency)) throw new Error('Transaction currency must be a three-letter ISO code.');
  const exchangeRate = transactionCurrency === baseCurrency ? 1 : Number(opts.exchange_rate);
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0 || exchangeRate > 1e12) {
    throw new Error('A positive exchange rate is required for foreign-currency journals.');
  }
  if (opts.auto_reverse_date) {
    if (!isValidIsoDate(opts.auto_reverse_date) || opts.auto_reverse_date < entryDate) {
      throw new Error('Auto-reversal date must be valid and on or after the journal date.');
    }
    assertAccountingPeriodOpen(opts.auto_reverse_date);
  }
  if (opts.source_type === 'manual' || opts.source_type === 'manual_journal') {
    if (opts.approval_request_id == null || opts.approved_by == null) {
      throw new Error('Manual journals must be approved by a second user before posting.');
    }
    if (opts.created_by === opts.approved_by) {
      throw new Error('Maker-checker rule: the journal creator cannot approve their own journal.');
    }
  }
  if (opts.source_type && opts.source_id != null) {
    const duplicate = store.journal_entries.find((entry) =>
      entry.source_type === opts.source_type &&
      entry.source_id === opts.source_id &&
      !store.journal_entries.some((candidate) => candidate.reversal_of_id === entry.id)
    );
    if (duplicate) throw new DuplicateJournalSourceError(opts.source_type, opts.source_id);
  }
  if (opts.reversal_of_id != null && store.journal_entries.some((entry) => entry.reversal_of_id === opts.reversal_of_id)) {
    throw new Error('This journal entry has already been reversed.');
  }
  const totalDebit = roundCents(opts.lines.reduce((s, l) => s + roundCents(l.debit ?? 0), 0));
  const totalCredit = roundCents(opts.lines.reduce((s, l) => s + roundCents(l.credit ?? 0), 0));
  if (totalDebit !== totalCredit) {
    throw new UnbalancedEntryError(
      `Journal entry does not balance: debit=${totalDebit} credit=${totalCredit} (cents)`
    );
  }
  const totalTransactionDebit = roundCents(opts.lines.reduce(
    (sum, line) => sum + roundCents(line.transaction_debit ?? line.debit ?? 0), 0
  ));
  const totalTransactionCredit = roundCents(opts.lines.reduce(
    (sum, line) => sum + roundCents(line.transaction_credit ?? line.credit ?? 0), 0
  ));
  if (totalTransactionDebit !== totalTransactionCredit) {
    throw new UnbalancedEntryError(
      `Journal entry does not balance in ${transactionCurrency}: debit=${totalTransactionDebit} credit=${totalTransactionCredit} (cents)`
    );
  }
  const resolved = opts.lines.map((line) => {
    const account = resolveAccount(line.account);
    if ((opts.source_type === 'manual' || opts.source_type === 'manual_journal') && account.is_control) {
      throw new Error(`Control account ${account.code} is restricted to automated posting groups.`);
    }
    const debit = roundCents(line.debit ?? 0);
    const credit = roundCents(line.credit ?? 0);
    const transactionDebit = roundCents(line.transaction_debit ?? debit);
    const transactionCredit = roundCents(line.transaction_credit ?? credit);
    const debitRoundingDifference = Math.abs(roundCents(transactionDebit * exchangeRate) - debit);
    const creditRoundingDifference = Math.abs(roundCents(transactionCredit * exchangeRate) - credit);
    const allowedRoundingDifference = line.tax_code_id == null ? 0 : 1;
    if (debitRoundingDifference > allowedRoundingDifference ||
      creditRoundingDifference > allowedRoundingDifference) {
      throw new Error(`Journal line for ${account.code} does not match the stored exchange rate.`);
    }
    return {
      accountId: account.id,
      debit,
      credit,
      transactionDebit,
      transactionCredit,
      memo: line.memo ?? null,
      location: line.location ?? opts.location ?? null,
      cost_center_id: line.cost_center_id ?? null,
      tax_code_id: line.tax_code_id ?? null,
      dimensions: Object.fromEntries(
        Object.entries(line.dimensions || {}).map(([key, value]) => [key, String(value).trim()])
      ),
    };
  });

  const journalId = nextId('journal_entries');
  store.journal_entries.push({
    id: journalId,
    entry_date: entryDate,
    reference: opts.reference ?? null,
    source_type: opts.source_type ?? null,
    source_id: opts.source_id ?? null,
    description,
    location: opts.location ?? null,
    created_by: opts.created_by ?? null,
    created_at: nowIso(),
    posting_group: postingGroupFor(opts.source_type),
    reversal_of_id: opts.reversal_of_id ?? null,
    approval_request_id: opts.approval_request_id ?? null,
    approved_by: opts.approved_by ?? null,
    approved_at: opts.approved_by == null ? null : nowIso(),
    status: 'POSTED',
    base_currency: baseCurrency,
    transaction_currency: transactionCurrency,
    exchange_rate: exchangeRate,
    auto_reverse_date: opts.auto_reverse_date ?? null,
    fx_revaluation_currency: opts.fx_revaluation_currency ?? null,
    fx_revaluation_date: opts.fx_revaluation_currency ? entryDate : null,
  });

  for (const r of resolved) {
    store.journal_lines.push({
      id: nextId('journal_lines'),
      journal_entry_id: journalId,
      account_id: r.accountId,
      debit: r.debit,
      credit: r.credit,
      transaction_debit: r.transactionDebit,
      transaction_credit: r.transactionCredit,
      memo: r.memo,
      location: r.location,
      cost_center_id: r.cost_center_id,
      tax_code_id: r.tax_code_id,
      dimensions: r.dimensions,
    });
  }
  return journalId;
}

export function reverseJournalEntry(entryId: number, opts: {
  entry_date?: string;
  reason: string;
  created_by?: number | null;
  approval_request_id?: number | null;
  approved_by?: number | null;
}): number {
  const original = store.journal_entries.find((entry) => entry.id === entryId);
  if (!original) throw new Error('Journal entry not found.');
  if (store.journal_entries.some((entry) => entry.reversal_of_id === entryId)) {
    throw new Error('This journal entry has already been reversed.');
  }
  const reason = String(opts.reason || '').trim();
  if (!reason) throw new Error('Reversal reason is required.');
  if (reason.length > 250) throw new Error('Reversal reason must be 250 characters or fewer.');
  const entryDate = String(opts.entry_date || todayIso());
  const parsedDate = Date.parse(`${entryDate}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entryDate) ||
    !Number.isFinite(parsedDate) ||
    new Date(parsedDate).toISOString().slice(0, 10) !== entryDate) {
    throw new Error('Enter a valid reversal date.');
  }
  const originalLines = store.journal_lines.filter((line) => line.journal_entry_id === entryId);
  if (originalLines.length === 0) throw new Error('Journal entry has no lines to reverse.');
  return postJournal({
    entry_date: entryDate,
    description: `Reversal of JE-${entryId}: ${reason}`,
    lines: originalLines.map((line) => ({
      account: line.account_id,
      debit: line.credit,
      credit: line.debit,
      transaction_debit: line.transaction_credit ?? line.credit,
      transaction_credit: line.transaction_debit ?? line.debit,
      memo: line.memo,
      location: line.location,
      cost_center_id: line.cost_center_id,
      tax_code_id: line.tax_code_id,
      dimensions: line.dimensions,
    })),
    source_type: 'journal_reversal',
    source_id: entryId,
    reference: `REV-JE-${entryId}`,
    created_by: opts.created_by ?? null,
    transaction_currency: original.transaction_currency || getBaseCurrencyCode(),
    exchange_rate: original.exchange_rate || 1,
    auto_reverse_date: null,
    reversal_of_id: entryId,
    approval_request_id: opts.approval_request_id ?? null,
    approved_by: opts.approved_by ?? null,
  });
}

export function reverseJournalEntriesBySource(sourceType: string, sourceId: number, userId: number | null = null) {
  const originals = store.journal_entries.filter((entry) => entry.source_type === sourceType && entry.source_id === sourceId);
  for (const original of originals) {
    if (store.journal_entries.some((entry) => entry.reversal_of_id === original.id)) continue;
    reverseJournalEntry(original.id, {
      reason: `Automated correction of ${sourceType} ${sourceId}`,
      created_by: userId,
    });
  }
}

export function runDueAutoReversals(asOfDate = todayIso()) {
  const processed: number[] = [];
  const failures: Array<{ journal_id: number; error: string }> = [];
  const dueEntries = store.journal_entries.filter((entry) =>
    entry.auto_reverse_date &&
    entry.auto_reverse_date <= asOfDate &&
    !store.journal_entries.some((candidate) => candidate.reversal_of_id === entry.id)
  );
  for (const entry of dueEntries) {
    try {
      processed.push(reverseJournalEntry(entry.id, {
        entry_date: entry.auto_reverse_date!,
        reason: 'Scheduled auto-reversal',
        created_by: entry.created_by,
      }));
    } catch (error) {
      failures.push({
        journal_id: entry.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { processed, failures };
}

export function postDisbursement(disb: Disbursement, userId: number | null = null): number {
  return postJournal({
    entry_date: disb.disbursement_date,
    description: `Loan disbursement - Loan #${disb.loan_id}`,
    lines: [
      { account: '1100', debit: disb.amount, credit: 0 },
      { account: '1000', debit: 0, credit: disb.amount },
    ],
    source_type: 'disbursement',
    source_id: disb.id,
    reference: `DISB-${String(disb.id).padStart(6, '0')}`,
    created_by: userId,
  });
}

export function postRepayment(rep: Repayment, userId: number | null = null): number {
  const lines: JournalLineInput[] = [{ account: '1000', debit: rep.amount, credit: 0 }];
  let allocated = 0;
  if (rep.principal_paid) {
    lines.push({ account: '1100', debit: 0, credit: rep.principal_paid });
    allocated += rep.principal_paid;
  }
  if (rep.interest_paid) {
    lines.push({ account: '4000', debit: 0, credit: rep.interest_paid });
    allocated += rep.interest_paid;
  }
  if (rep.penalty_paid) {
    lines.push({ account: '4200', debit: 0, credit: rep.penalty_paid });
    allocated += rep.penalty_paid;
  }
  if (rep.admin_fee_paid) {
    lines.push({ account: '4100', debit: 0, credit: rep.admin_fee_paid });
    allocated += rep.admin_fee_paid;
  }
  if (rep.rollover_fee_paid) {
    lines.push({ account: '4500', debit: 0, credit: rep.rollover_fee_paid });
    allocated += rep.rollover_fee_paid;
  }
  const unapplied = rep.amount - allocated;
  if (unapplied !== 0) {
    lines.push({ account: '2050', debit: 0, credit: unapplied });
  }
  return postJournal({
    entry_date: rep.payment_date,
    description: `Loan repayment - Loan #${rep.loan_id}`,
    lines,
    source_type: 'repayment',
    source_id: rep.id,
    reference: `RPY-${String(rep.id).padStart(6, '0')}`,
    created_by: userId,
  });
}

export function postFeePaid(fee: Fee, userId: number | null = null): number {
  let incomeAccount = '4200';
  if (fee.fee_type === 'Admin') incomeAccount = '4100';
  else if (fee.fee_type === 'Application') incomeAccount = '4400';
  else if (fee.fee_type === 'Rollover') incomeAccount = '4500';
  return postJournal({
    entry_date: fee.date_charged,
    description: `${fee.fee_type} fee collected - Loan #${fee.loan_id}`,
    lines: [
      { account: '1000', debit: fee.amount, credit: 0 },
      { account: incomeAccount, debit: 0, credit: fee.amount },
    ],
    source_type: 'fee',
    source_id: fee.id,
    reference: `FEE-${String(fee.id).padStart(6, '0')}`,
    created_by: userId,
  });
}

export function postBadDebtWriteoff(bd: BadDebt, userId: number | null = null): number {
  return postJournal({
    entry_date: bd.date_written_off,
    description: `Bad debt write-off - Loan #${bd.loan_id}`,
    lines: [
      { account: '5000', debit: bd.amount_written_off, credit: 0 },
      { account: '1100', debit: 0, credit: bd.amount_written_off },
    ],
    source_type: 'bad_debt',
    source_id: bd.id,
    reference: `WO-${String(bd.id).padStart(6, '0')}`,
    created_by: userId,
  });
}

export function postBadDebtRecovery(rec: BadDebtRecovery, userId: number | null = null): number {
  return postJournal({
    entry_date: rec.recovery_date,
    description: `Bad debt recovery - Write-off #${rec.bad_debt_id}`,
    lines: [
      { account: '1000', debit: rec.amount, credit: 0 },
      { account: '4300', debit: 0, credit: rec.amount },
    ],
    source_type: 'bad_debt_recovery',
    source_id: rec.id,
    reference: `REC-${String(rec.id).padStart(6, '0')}`,
    created_by: userId,
  });
}

export function postExpense(exp: Expense, categoryName: string, userId: number | null = null): number {
  const expenseAccId = getOrCreateExpenseAccount(categoryName);
  return postJournal({
    entry_date: exp.expense_date,
    description: `Expense - ${categoryName}: ${exp.description || ''}`,
    lines: [
      { account: expenseAccId, debit: exp.amount, credit: 0 },
      { account: '1000', debit: 0, credit: exp.amount },
    ],
    source_type: 'expense',
    source_id: exp.id,
    reference: `EXP-${String(exp.id).padStart(6, '0')}`,
    created_by: userId,
  });
}

export function accountBalance(codeOrName: string, asOfDate?: string): number {
  const acc = store.accounts.find((a) => a.code === codeOrName || a.name === codeOrName);
  if (!acc) return 0;
  const jeMap = new Map(store.journal_entries.map((j) => [j.id, j]));
  let debit = 0;
  let credit = 0;
  for (const jl of store.journal_lines) {
    if (jl.account_id !== acc.id) continue;
    const je = jeMap.get(jl.journal_entry_id);
    if (!je) continue;
    if (asOfDate && je.entry_date > asOfDate) continue;
    debit += jl.debit;
    credit += jl.credit;
  }
  return acc.type === 'Asset' || acc.type === 'Expense' ? debit - credit : credit - debit;
}

export function trialBalance(asOfDate?: string) {
  const jeMap = new Map(store.journal_entries.map((j) => [j.id, j]));
  const totals = new Map<number, { debit: number; credit: number }>();
  for (const jl of store.journal_lines) {
    const je = jeMap.get(jl.journal_entry_id);
    if (!je) continue;
    if (asOfDate && je.entry_date > asOfDate) continue;
    const t = totals.get(jl.account_id) || { debit: 0, credit: 0 };
    t.debit += jl.debit;
    t.credit += jl.credit;
    totals.set(jl.account_id, t);
  }

  const rows: Array<{ code: string; name: string; type: AccountType; debit: number; credit: number }> = [];
  for (const acc of listAccounts()) {
    const t = totals.get(acc.id) || { debit: 0, credit: 0 };
    const debitNatural = acc.type === 'Asset' || acc.type === 'Expense';
    const bal = debitNatural ? t.debit - t.credit : t.credit - t.debit;
    if (bal === 0) continue;
    const debitCol = debitNatural && bal >= 0 ? bal : !debitNatural && bal < 0 ? -bal : 0;
    const creditCol = !debitNatural && bal >= 0 ? bal : debitNatural && bal < 0 ? -bal : 0;
    rows.push({
      code: acc.code,
      name: acc.name,
      type: acc.type,
      debit: debitCol,
      credit: creditCol,
    });
  }
  return rows;
}

export function buildQuickJournalLines(opts: {
  account: string;
  amount: number;
  direction: 'increase' | 'decrease';
  offset_account?: string;
  location?: string | null;
}): JournalLineInput[] {
  if (opts.amount <= 0) throw new Error('Amount must be positive.');
  if (opts.direction !== 'increase' && opts.direction !== 'decrease') {
    throw new Error("direction must be 'increase' or 'decrease'.");
  }
  const acc = resolveAccount(opts.account);
  const offset = opts.offset_account || '1000';
  if (resolveAccount(offset).id === acc.id) {
    throw new Error('Target and offset accounts must be different.');
  }
  const debitNatural = acc.type === 'Asset' || acc.type === 'Expense';
  const accountIsDebit = opts.direction === 'increase' ? debitNatural : !debitNatural;

  return [
    { account: acc.code, debit: accountIsDebit ? opts.amount : 0, credit: accountIsDebit ? 0 : opts.amount, location: opts.location || null },
    { account: offset, debit: accountIsDebit ? 0 : opts.amount, credit: accountIsDebit ? opts.amount : 0, location: opts.location || null },
  ];
}

export function postApprovedManualJournal(opts: JournalInput & {
  created_by: number;
  approved_by: number;
  approval_request_id: number;
}): number {
  const validation = preflightJournal(opts);
  if (!validation.valid) throw new Error(validation.errors.join('\n'));
  return postJournal({
    entry_date: opts.entry_date,
    description: opts.description,
    lines: validation.lines.map((line) => ({
      account: line.account,
      debit: line.base_debit,
      credit: line.base_credit,
      transaction_debit: line.debit,
      transaction_credit: line.credit,
      memo: line.memo,
      location: line.location,
      cost_center_id: line.cost_center_id,
      tax_code_id: line.tax_code_id,
      dimensions: line.dimensions,
    })),
    source_type: 'manual_journal',
    reference: opts.reference ?? null,
    created_by: opts.created_by,
    approved_by: opts.approved_by,
    approval_request_id: opts.approval_request_id,
    location: opts.location || null,
    transaction_currency: opts.currency_code || getBaseCurrencyCode(),
    exchange_rate: opts.exchange_rate,
    auto_reverse_date: opts.auto_reverse_date || null,
    fx_revaluation_currency: opts.fx_revaluation_currency || null,
  });
}

export function listManualEntries(dateFrom?: string, dateTo?: string) {
  const accMap = new Map(store.accounts.map((a) => [a.id, a]));
  const entries = store.journal_entries
    .filter((je) => {
      if (je.source_type !== 'manual' && je.source_type !== 'manual_journal') return false;
      if (dateFrom && je.entry_date < dateFrom) return false;
      if (dateTo && je.entry_date > dateTo) return false;
      return true;
    })
    .sort((a, b) => (b.entry_date !== a.entry_date ? b.entry_date.localeCompare(a.entry_date) : b.id - a.id));

  const result: Array<{
    id: number;
    date: string;
    description: string;
    account: string;
    dr: number;
    cr: number;
    location: string;
    cost_center: string;
  }> = [];

  for (const je of entries) {
    const lines = store.journal_lines
      .filter((jl) => jl.journal_entry_id === je.id)
      .sort((a, b) => a.id - b.id);
    for (const l of lines) {
      const a = accMap.get(l.account_id);
      result.push({
        id: je.id,
        date: je.entry_date,
        description: je.description || '',
        account: a ? `${a.code} - ${a.name}` : String(l.account_id),
        dr: l.debit,
        cr: l.credit,
        location: l.location || je.location || '',
        cost_center: store.cost_centers.find((center) => center.id === l.cost_center_id)?.name || '',
      });
    }
  }
  return result;
}

export function listAllJournalEntries(dateFrom?: string, dateTo?: string) {
  const accMap = new Map(store.accounts.map((a) => [a.id, a]));
  return store.journal_entries
    .filter((je) => {
      if (dateFrom && je.entry_date < dateFrom) return false;
      if (dateTo && je.entry_date > dateTo) return false;
      return true;
    })
    .sort((a, b) => (b.entry_date !== a.entry_date ? b.entry_date.localeCompare(a.entry_date) : b.id - a.id))
    .map((je) => ({
      ...je,
      already_reversed: store.journal_entries.some((entry) => entry.reversal_of_id === je.id),
      status: store.journal_entries.some((entry) => entry.reversal_of_id === je.id) ? 'REVERSED' : je.status || 'POSTED',
      lines: store.journal_lines
        .filter((jl) => jl.journal_entry_id === je.id)
        .map((jl) => {
          const a = accMap.get(jl.account_id);
          return {
            ...jl,
            account_code: a?.code || '',
            account_name: a?.name || '',
            location: jl.location || je.location || null,
            cost_center: store.cost_centers.find((center) => center.id === jl.cost_center_id)?.name || null,
          };
        }),
      evidence: store.journal_evidence
        .filter((evidence) => evidence.journal_entry_id === je.id)
        .map(({ id, filename, mime_type, size_bytes, sha256 }) => ({ id, filename, mime_type, size_bytes, sha256 })),
    }));
}

export function accountLedger(codeOrId: string | number, dateFrom?: string, dateTo?: string) {
  const acc =
    typeof codeOrId === 'number'
      ? store.accounts.find((a) => a.id === codeOrId)
      : store.accounts.find((a) => a.code === codeOrId || String(a.id) === codeOrId);
  if (!acc) throw new Error(`Account '${codeOrId}' not found.`);

  const jeMap = new Map(store.journal_entries.map((j) => [j.id, j]));
  const debitNatural = acc.type === 'Asset' || acc.type === 'Expense';

  const matchingLines = store.journal_lines
    .filter((jl) => jl.account_id === acc.id)
    .map((jl) => ({ jl, je: jeMap.get(jl.journal_entry_id) }))
    .filter((x): x is { jl: typeof store.journal_lines[number]; je: typeof store.journal_entries[number] } =>
      Boolean(x.je)
    )
    .sort((a, b) =>
      a.je.entry_date !== b.je.entry_date
        ? a.je.entry_date.localeCompare(b.je.entry_date)
        : a.je.id !== b.je.id
        ? a.je.id - b.je.id
        : a.jl.id - b.jl.id
    );

  let openingBalance = 0;
  let running = 0;
  const rows: Array<{
    journal_id: number;
    entry_date: string;
    reference: string | null;
    source_type: string | null;
    description: string;
    memo: string | null;
    location: string | null;
    cost_center: string | null;
    debit: number;
    credit: number;
    running_balance: number;
    transaction_currency: string;
    transaction_debit: number;
    transaction_credit: number;
    exchange_rate: number;
  }> = [];

  for (const { jl, je } of matchingLines) {
    const delta = debitNatural ? jl.debit - jl.credit : jl.credit - jl.debit;
    if (dateFrom && je.entry_date < dateFrom) {
      openingBalance += delta;
      running += delta;
      continue;
    }
    if (dateTo && je.entry_date > dateTo) continue;
    running += delta;
    rows.push({
      journal_id: je.id,
      entry_date: je.entry_date,
      reference: je.reference,
      source_type: je.source_type,
      description: je.description || '',
      memo: jl.memo,
      location: jl.location || je.location || null,
      cost_center: store.cost_centers.find((center) => center.id === jl.cost_center_id)?.name || null,
      debit: jl.debit,
      credit: jl.credit,
      running_balance: running,
      transaction_currency: je.transaction_currency || getBaseCurrencyCode(),
      transaction_debit: jl.transaction_debit ?? jl.debit,
      transaction_credit: jl.transaction_credit ?? jl.credit,
      exchange_rate: je.exchange_rate || 1,
    });
  }

  return {
    account: acc,
    opening_balance: openingBalance,
    closing_balance: running,
    total_debit: rows.reduce((s, r) => s + r.debit, 0),
    total_credit: rows.reduce((s, r) => s + r.credit, 0),
    rows,
  };
}

export function listExpenseCategories() {
  return [...store.expense_categories].sort((a, b) => a.name.localeCompare(b.name));
}

export function createExpenseCategory(name: string, description?: string | null): number {
  const existing = store.expense_categories.find((c) => c.name.toLowerCase() === name.trim().toLowerCase());
  if (existing) return existing.id;
  const id = nextId('expense_categories');
  store.expense_categories.push({ id, name: name.trim(), description: description ?? null });
  return id;
}

export function recordExpense(opts: {
  category_id: number;
  amount: number;
  expense_date?: string;
  paid_to?: string | null;
  description?: string | null;
  reference?: string | null;
  user_id?: number | null;
}): number {
  const category = store.expense_categories.find((c) => c.id === opts.category_id);
  if (!category) throw new Error('Expense category not found.');
  const expDate = opts.expense_date || todayIso();
  const id = nextId('expenses');
  const exp: Expense = {
    id,
    category_id: opts.category_id,
    expense_date: expDate,
    amount: roundCents(opts.amount),
    paid_to: opts.paid_to ?? null,
    description: opts.description ?? null,
    reference: opts.reference ?? null,
    recorded_by: opts.user_id ?? null,
    created_at: nowIso(),
  };
  store.expenses.push(exp);
  postExpense(exp, category.name, opts.user_id ?? null);
  return id;
}

export function listExpenses(opts?: { category_id?: number; date_from?: string; date_to?: string }) {
  const catMap = new Map(store.expense_categories.map((c) => [c.id, c.name]));
  return store.expenses
    .filter((e) => {
      if (opts?.category_id && e.category_id !== opts.category_id) return false;
      if (opts?.date_from && e.expense_date < opts.date_from) return false;
      if (opts?.date_to && e.expense_date > opts.date_to) return false;
      return true;
    })
    .sort((a, b) => (b.expense_date !== a.expense_date ? b.expense_date.localeCompare(a.expense_date) : b.id - a.id))
    .map((e) => ({ ...e, category_name: catMap.get(e.category_id) || 'Unknown' }));
}


export function ensureIfrs9Accounts(): void {
  if (!store.accounts.some((a) => a.code === '1190')) {
    store.accounts.push({
      id: nextId('accounts'),
      code: '1190',
      name: 'Allowance for Expected Credit Losses',
      type: 'Asset',
      parent_id: null,
      is_control: 1,
    });
  }
  if (!store.accounts.some((a) => a.code === '5050')) {
    store.accounts.push({
      id: nextId('accounts'),
      code: '5050',
      name: 'ECL Impairment Provision',
      type: 'Expense',
      parent_id: null,
      is_control: 1,
    });
  }
}

export function getAllowanceBalanceAsOf(asOfDate?: string): number {
  ensureIfrs9Accounts();
  const acc = store.accounts.find((a) => a.code === '1190');
  if (!acc) return 0;
  const dt = asOfDate || todayIso();
  const jeMap = new Map(store.journal_entries.map((j) => [j.id, j]));
  let creditNet = 0;
  for (const jl of store.journal_lines) {
    if (jl.account_id !== acc.id) continue;
    const je = jeMap.get(jl.journal_entry_id);
    if (!je || je.entry_date > dt) continue;
    creditNet += jl.credit - jl.debit;
  }
  return roundCents(creditNet);
}

export function listIfrs9JournalHistory() {
  ensureIfrs9Accounts();
  const acc1190 = store.accounts.find((a) => a.code === '1190');
  if (!acc1190) return [];
  return store.journal_entries
    .filter((je) => je.source_type === 'ifrs9_ecl')
    .sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.id - a.id)
    .map((je) => {
      const line1190 = store.journal_lines.find(
        (jl) => jl.journal_entry_id === je.id && jl.account_id === acc1190.id
      );
      const netCharge = line1190 ? roundCents(line1190.credit - line1190.debit) : 0;
      return {
        id: je.id,
        entry_date: je.entry_date,
        reference: je.reference || '',
        description: je.description,
        adjustment: netCharge,
      };
    });
}

export function postIfrs9ProvisionAdjustment(
  asOfDate: string,
  targetAllowanceCents: number,
  userId: number | null = null,
  monthKey?: string
) {
  ensureIfrs9Accounts();
  const currentAllowance = getAllowanceBalanceAsOf(asOfDate);
  const delta = roundCents(targetAllowanceCents - currentAllowance);
  if (delta === 0) {
    return {
      posted: false,
      previous_allowance: currentAllowance,
      new_allowance: currentAllowance,
      adjustment: 0,
      journal_id: null,
    };
  }
  const periodLabel = monthKey || asOfDate.slice(0, 7);
  const lines: JournalLineInput[] =
    delta > 0
      ? [
          { account: '5050', debit: delta, credit: 0 },
          { account: '1190', debit: 0, credit: delta },
        ]
      : [
          { account: '1190', debit: -delta, credit: 0 },
          { account: '5050', debit: 0, credit: -delta },
        ];
  const journalId = postJournal({
    entry_date: asOfDate,
    description: `Monthly IFRS 9 ECL adjustment (${periodLabel}) — ${delta > 0 ? 'charge' : 'release'}`,
    lines,
    source_type: 'ifrs9_ecl',
    reference: `IFRS9-ECL-${periodLabel}`,
    created_by: userId,
  });
  return {
    posted: true,
    previous_allowance: currentAllowance,
    new_allowance: roundCents(currentAllowance + delta),
    adjustment: delta,
    journal_id: journalId,
  };
}


export function getInterestReceivableBalanceAsOf(asOfDate?: string): number {
  const acc = store.accounts.find((a) => a.code === '1150');
  if (!acc) return 0;
  const dt = asOfDate || todayIso();
  const jeMap = new Map(store.journal_entries.map((j) => [j.id, j]));
  let debitNet = 0;
  for (const jl of store.journal_lines) {
    if (jl.account_id !== acc.id) continue;
    const je = jeMap.get(jl.journal_entry_id);
    if (!je || je.entry_date > dt) continue;
    debitNet += jl.debit - jl.credit;
  }
  return roundCents(debitNet);
}

export function postMonthlyInterestAccrual(
  asOfDate: string,
  targetAccruedCents: number,
  userId: number | null = null,
  monthKey?: string
) {
  const current1150 = getInterestReceivableBalanceAsOf(asOfDate);
  const delta = roundCents(targetAccruedCents - current1150);
  if (delta === 0) {
    return {
      posted: false,
      previous_accrued: current1150,
      new_accrued: current1150,
      adjustment: 0,
      journal_id: null,
    };
  }
  const periodLabel = monthKey || asOfDate.slice(0, 7);
  const lines: JournalLineInput[] =
    delta > 0
      ? [
          { account: '1150', debit: delta, credit: 0 },
          { account: '4000', debit: 0, credit: delta },
        ]
      : [
          { account: '4000', debit: -delta, credit: 0 },
          { account: '1150', debit: 0, credit: -delta },
        ];
  const journalId = postJournal({
    entry_date: asOfDate,
    description: `Monthly IFRS 9 accrued interest true-up (${periodLabel}) — ${delta > 0 ? 'accrual' : 'reversal'}`,
    lines,
    source_type: 'ifrs9_interest_accrual',
    reference: `IFRS9-INT-${periodLabel}`,
    created_by: userId,
  });
  return {
    posted: true,
    previous_accrued: current1150,
    new_accrued: roundCents(current1150 + delta),
    adjustment: delta,
    journal_id: journalId,
  };
}
