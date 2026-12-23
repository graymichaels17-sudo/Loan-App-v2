import {
  store,
  Account,
  AccountType,
  Disbursement,
  Repayment,
  Fee,
  BadDebt,
  BadDebtRecovery,
  Expense,
  nextId,
  nextGLCode,
  nowIso,
  todayIso,
} from '../store.js';
import { roundCents } from '../money.js';

export class UnbalancedEntryError extends Error {}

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
  parentId: number | null = null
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
  });
  return id;
}

export function updateAccount(
  accountId: number,
  updates: { code?: string; name?: string; type?: AccountType; is_control?: boolean }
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
    row.is_control = updates.is_control ? 1 : 0;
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
}): number {
  const totalDebit = roundCents(opts.lines.reduce((s, l) => s + roundCents(l.debit ?? 0), 0));
  const totalCredit = roundCents(opts.lines.reduce((s, l) => s + roundCents(l.credit ?? 0), 0));
  if (totalDebit !== totalCredit) {
    throw new UnbalancedEntryError(
      `Journal entry does not balance: debit=${totalDebit} credit=${totalCredit} (cents)`
    );
  }
  const resolved = opts.lines.map((l) => ({
    accountId: resolveAccount(l.account).id,
    debit: roundCents(l.debit ?? 0),
    credit: roundCents(l.credit ?? 0),
    memo: l.memo ?? null,
  }));

  const journalId = nextId('journal_entries');
  store.journal_entries.push({
    id: journalId,
    entry_date: opts.entry_date,
    reference: opts.reference ?? null,
    source_type: opts.source_type ?? null,
    source_id: opts.source_id ?? null,
    description: opts.description,
    location: opts.location ?? null,
    created_by: opts.created_by ?? null,
    created_at: nowIso(),
  });

  for (const r of resolved) {
    store.journal_lines.push({
      id: nextId('journal_lines'),
      journal_entry_id: journalId,
      account_id: r.accountId,
      debit: r.debit,
      credit: r.credit,
      memo: r.memo,
    });
  }
  return journalId;
}

export function deleteJournalEntriesBySource(sourceType: string, sourceId: number) {
  const ids = new Set(
    store.journal_entries
      .filter((je) => je.source_type === sourceType && je.source_id === sourceId)
      .map((je) => je.id)
  );
  if (ids.size === 0) return;
  store.journal_lines = store.journal_lines.filter((jl) => !ids.has(jl.journal_entry_id));
  store.journal_entries = store.journal_entries.filter((je) => !ids.has(je.id));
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

export function postManualEntry(opts: {
  entry_date: string;
  description: string;
  account: string;
  amount: number;
  direction: 'increase' | 'decrease';
  offset_account?: string;
  reference?: string | null;
  user_id?: number | null;
  location?: string | null;
}): number {
  if (opts.amount <= 0) throw new Error('Amount must be positive.');
  if (opts.direction !== 'increase' && opts.direction !== 'decrease') {
    throw new Error("direction must be 'increase' or 'decrease'.");
  }
  const acc = resolveAccount(opts.account);
  const offset = opts.offset_account || '1000';
  const debitNatural = acc.type === 'Asset' || acc.type === 'Expense';
  const accountIsDebit = opts.direction === 'increase' ? debitNatural : !debitNatural;

  return postJournal({
    entry_date: opts.entry_date,
    description: opts.description,
    lines: [
      {
        account: acc.code,
        debit: accountIsDebit ? opts.amount : 0,
        credit: accountIsDebit ? 0 : opts.amount,
      },
      {
        account: offset,
        debit: accountIsDebit ? 0 : opts.amount,
        credit: accountIsDebit ? opts.amount : 0,
      },
    ],
    source_type: 'manual',
    reference: opts.reference ?? null,
    created_by: opts.user_id ?? null,
    location: opts.location || null,
  });
}

export function postManualJournal(opts: {
  entry_date: string;
  description: string;
  lines: JournalLineInput[];
  reference?: string | null;
  user_id?: number | null;
  location?: string | null;
}): number {
  return postJournal({
    entry_date: opts.entry_date,
    description: opts.description,
    lines: opts.lines,
    source_type: 'manual_journal',
    reference: opts.reference ?? null,
    created_by: opts.user_id ?? null,
    location: opts.location || null,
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
        location: je.location || '',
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
      lines: store.journal_lines
        .filter((jl) => jl.journal_entry_id === je.id)
        .map((jl) => {
          const a = accMap.get(jl.account_id);
          return {
            ...jl,
            account_code: a?.code || '',
            account_name: a?.name || '',
          };
        }),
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
    debit: number;
    credit: number;
    running_balance: number;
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
      debit: jl.debit,
      credit: jl.credit,
      running_balance: running,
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
