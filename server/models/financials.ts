import { store, AccountType, todayIso } from '../store.js';
import * as accounting from './accounting.js';

function periodMovement(accountType: AccountType, dateFrom: string, dateTo: string) {
  const jeMap = new Map(store.journal_entries.map((j) => [j.id, j]));
  const totals = new Map<number, { debit: number; credit: number }>();

  for (const jl of store.journal_lines) {
    const je = jeMap.get(jl.journal_entry_id);
    if (!je) continue;
    if (je.entry_date < dateFrom || je.entry_date > dateTo) continue;
    if (je.source_type === 'period_close' || je.source_type === 'year_end_close') continue;
    const t = totals.get(jl.account_id) || { debit: 0, credit: 0 };
    t.debit += jl.debit;
    t.credit += jl.credit;
    totals.set(jl.account_id, t);
  }

  const result: Array<{ code: string; name: string; amount: number }> = [];
  for (const acc of accounting.listAccounts()) {
    if (acc.type !== accountType) continue;
    const t = totals.get(acc.id) || { debit: 0, credit: 0 };
    const amount = accountType === 'Income' ? t.credit - t.debit : t.debit - t.credit;
    if (amount !== 0) {
      result.push({ code: acc.code, name: acc.name, amount });
    }
  }
  return result;
}

function closingBalances(accountType: AccountType, dateFrom: string, dateTo: string) {
  const jeMap = new Map(store.journal_entries.map((entry) => [entry.id, entry]));
  const totals = new Map<number, { debit: number; credit: number }>();
  for (const line of store.journal_lines) {
    const entry = jeMap.get(line.journal_entry_id);
    if (!entry || entry.source_type === 'year_end_close') continue;
    if (entry.entry_date < dateFrom || entry.entry_date > dateTo) continue;
    const account = store.accounts.find((row) => row.id === line.account_id);
    if (!account || account.type !== accountType) continue;
    const total = totals.get(account.id) || { debit: 0, credit: 0 };
    total.debit += line.debit;
    total.credit += line.credit;
    totals.set(account.id, total);
  }

  return store.accounts
    .filter((account) => account.type === accountType)
    .map((account) => {
      const total = totals.get(account.id) || { debit: 0, credit: 0 };
      const amount = accountType === 'Income' ? total.credit - total.debit : total.debit - total.credit;
      return { code: account.code, name: account.name, amount };
    })
    .filter((row) => row.amount !== 0);
}

export function incomeStatement(dateFrom?: string, dateTo?: string) {
  const df = dateFrom || '0000-01-01';
  const dt = dateTo || todayIso();
  const incomeLines = periodMovement('Income', df, dt);
  const expenseLines = periodMovement('Expense', df, dt);
  const totalIncome = incomeLines.reduce((s, l) => s + l.amount, 0);
  const totalExpenses = expenseLines.reduce((s, l) => s + l.amount, 0);
  return {
    period: { from: df, to: dt },
    income: incomeLines,
    expenses: expenseLines,
    total_income: totalIncome,
    total_expenses: totalExpenses,
    net_income: totalIncome - totalExpenses,
  };
}

export function closeYearToRetainedEarnings(year: number, userId: number | null = null) {
  if (!Number.isInteger(year) || year < 1900 || year > 9999) throw new Error('Enter a valid financial year.');
  const dateFrom = `${year}-01-01`;
  const dateTo = `${year}-12-31`;
  if (dateTo > todayIso()) throw new Error('A financial year cannot be closed before 31 December has been reached.');
  if (store.journal_entries.some((entry) => entry.source_type === 'year_end_close' && entry.source_id === year)) {
    throw new Error(`The financial year ${year} has already been closed.`);
  }
  const laterClose = store.journal_entries.find((entry) => entry.source_type === 'year_end_close' && Number(entry.source_id) > year);
  if (laterClose) throw new Error(`Close financial years in order. Year ${Number(laterClose.source_id)} is already closed.`);

  // Include any legacy intra-year period closes so already-closed balances
  // are not closed a second time. The old 3200 P&L balance is also swept to RE.
  const incomeLines = closingBalances('Income', dateFrom, dateTo);
  const expenseLines = closingBalances('Expense', dateFrom, dateTo);
  const profitAndLossAccount = store.accounts.find((account) => account.code === accounting.PROFIT_AND_LOSS_CODE);
  const profitAndLossBalance = profitAndLossAccount
    ? store.journal_lines.reduce((balance, line) => {
        if (line.account_id !== profitAndLossAccount.id) return balance;
        const entry = store.journal_entries.find((row) => row.id === line.journal_entry_id);
        if (!entry || entry.entry_date > dateTo) return balance;
        return balance + line.credit - line.debit;
      }, 0)
    : 0;
  if (incomeLines.length === 0 && expenseLines.length === 0 && profitAndLossBalance === 0) {
    throw new Error(`No income or expense activity was recorded in ${year} to close.`);
  }

  const lines: accounting.JournalLineInput[] = [];
  let totalIncome = 0;
  let totalExpense = 0;

  for (const l of incomeLines) {
    const amt = l.amount;
    lines.push({
      account: l.code,
      debit: amt >= 0 ? amt : 0,
      credit: amt < 0 ? -amt : 0,
    });
    totalIncome += amt;
  }
  for (const l of expenseLines) {
    const amt = l.amount;
    lines.push({
      account: l.code,
      debit: amt < 0 ? -amt : 0,
      credit: amt >= 0 ? amt : 0,
    });
    totalExpense += amt;
  }

  if (profitAndLossBalance !== 0) {
    lines.push({
      account: accounting.PROFIT_AND_LOSS_CODE,
      debit: profitAndLossBalance > 0 ? profitAndLossBalance : 0,
      credit: profitAndLossBalance < 0 ? -profitAndLossBalance : 0,
    });
  }

  const netIncome = totalIncome - totalExpense + profitAndLossBalance;
  if (netIncome >= 0) {
    lines.push({ account: '3100', debit: 0, credit: netIncome });
  } else {
    lines.push({ account: '3100', debit: -netIncome, credit: 0 });
  }

  const journalId = accounting.postJournal({
    entry_date: dateTo,
    description: `Year-end close - Income & Expenses to Retained Earnings (${year})`,
    lines,
    source_type: 'year_end_close',
    source_id: year,
    reference: `YE-CLOSE-${year}`,
    created_by: userId,
  });

  return {
    journal_id: journalId,
    year,
    period: { from: dateFrom, to: dateTo },
    total_income_closed: totalIncome,
    total_expense_closed: totalExpense,
    net_income: netIncome,
  };
}

function accountNameByCode(code: string): string {
  return store.accounts.find((a) => a.code === code)?.name || code;
}

export function incomeStatementByLocation(dateFrom?: string, dateTo?: string) {
  const df = dateFrom || '0000-01-01';
  const dt = dateTo || todayIso();

  const buckets = new Map<string, { income: Record<string, number>; expense: Record<string, number> }>();
  const attributed = { income: {} as Record<string, number>, expense: {} as Record<string, number> };

  const add = (
    name: string,
    section: 'income' | 'expense',
    code: string,
    amount: number,
    track = true
  ) => {
    if (!amount) return;
    let b = buckets.get(name);
    if (!b) {
      b = { income: {}, expense: {} };
      buckets.set(name, b);
    }
    b[section][code] = (b[section][code] || 0) + amount;
    if (track) {
      attributed[section][code] = (attributed[section][code] || 0) + amount;
    }
  };

  const loanMap = new Map(store.loans.map((l) => [l.id, l]));
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));
  const bdMap = new Map(store.bad_debts.map((b) => [b.id, b]));
  const accMap = new Map(store.accounts.map((a) => [a.id, a]));

  const locForLoan = (loanId: number): string => {
    const loan = loanMap.get(loanId);
    const client = loan ? clientMap.get(loan.client_id) : undefined;
    return client?.location || 'Unknown';
  };

  // Repayments matched to their journal entry
  for (const je of store.journal_entries) {
    if (je.entry_date < df || je.entry_date > dt) continue;
    if (je.source_type === 'repayment' && je.source_id != null) {
      const r = store.repayments.find((x) => x.id === je.source_id);
      if (r) {
        const loc = locForLoan(r.loan_id);
        add(loc, 'income', '4000', r.interest_paid);
        add(loc, 'income', '4200', r.penalty_paid);
        add(loc, 'income', '4100', r.admin_fee_paid);
        add(loc, 'income', '4500', r.rollover_fee_paid);
      }
    } else if (je.source_type === 'fee' && je.source_id != null) {
      const f = store.fees.find((x) => x.id === je.source_id && x.status === 'Paid');
      if (f) {
        const code =
          f.fee_type === 'Admin'
            ? '4100'
            : f.fee_type === 'Application'
            ? '4400'
            : f.fee_type === 'Rollover'
            ? '4500'
            : '4200';
        add(locForLoan(f.loan_id), 'income', code, f.amount);
      }
    } else if (je.source_type === 'bad_debt_recovery' && je.source_id != null) {
      const bdr = store.bad_debt_recoveries.find((x) => x.id === je.source_id);
      const bd = bdr ? bdMap.get(bdr.bad_debt_id) : undefined;
      if (bdr && bd) add(locForLoan(bd.loan_id), 'income', '4300', bdr.amount);
    } else if (je.source_type === 'bad_debt' && je.source_id != null) {
      const bd = store.bad_debts.find((x) => x.id === je.source_id);
      if (bd) add(locForLoan(bd.loan_id), 'expense', '5000', bd.amount_written_off);
    } else if (je.source_type === 'manual' || je.source_type === 'manual_journal') {
      const loc = je.location || 'Unallocated';
      for (const jl of store.journal_lines) {
        if (jl.journal_entry_id !== je.id) continue;
        const acc = accMap.get(jl.account_id);
        if (!acc) continue;
        if (acc.type === 'Income') add(loc, 'income', acc.code, jl.credit - jl.debit);
        else if (acc.type === 'Expense') add(loc, 'expense', acc.code, jl.debit - jl.credit);
      }
    }
  }

  for (const l of periodMovement('Income', df, dt)) {
    const rem = l.amount - (attributed.income[l.code] || 0);
    add('Unallocated', 'income', l.code, rem, false);
  }
  for (const l of periodMovement('Expense', df, dt)) {
    const rem = l.amount - (attributed.expense[l.code] || 0);
    add('Unallocated', 'expense', l.code, rem, false);
  }

  const finalize = (dict: Record<string, number>) =>
    Object.entries(dict)
      .filter(([, amt]) => amt !== 0)
      .map(([code, amt]) => ({ code, name: accountNameByCode(code), amount: amt }))
      .sort((a, b) => a.code.localeCompare(b.code));

  const byLocation: Record<
    string,
    {
      location: string;
      income: Array<{ code: string; name: string; amount: number }>;
      expenses: Array<{ code: string; name: string; amount: number }>;
      total_income: number;
      total_expenses: number;
      net_income: number;
    }
  > = {};
  const consIncome: Record<string, number> = {};
  const consExpense: Record<string, number> = {};

  for (const [name, data] of Array.from(buckets.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const incomeLines = finalize(data.income);
    const expenseLines = finalize(data.expense);
    const ti = incomeLines.reduce((s, l) => s + l.amount, 0);
    const te = expenseLines.reduce((s, l) => s + l.amount, 0);
    byLocation[name] = {
      location: name,
      income: incomeLines,
      expenses: expenseLines,
      total_income: ti,
      total_expenses: te,
      net_income: ti - te,
    };
    for (const [code, amt] of Object.entries(data.income)) consIncome[code] = (consIncome[code] || 0) + amt;
    for (const [code, amt] of Object.entries(data.expense)) consExpense[code] = (consExpense[code] || 0) + amt;
  }

  const consIncLines = finalize(consIncome);
  const consExpLines = finalize(consExpense);
  const totalIncome = consIncLines.reduce((s, l) => s + l.amount, 0);
  const totalExpenses = consExpLines.reduce((s, l) => s + l.amount, 0);
  const netIncome = totalIncome - totalExpenses;

  const ledger = incomeStatement(df, dt);
  const incomeDiff = ledger.total_income - totalIncome;
  const expenseDiff = ledger.total_expenses - totalExpenses;

  return {
    period: { from: df, to: dt },
    by_location: byLocation,
    consolidated: {
      income: consIncLines,
      expenses: consExpLines,
      total_income: totalIncome,
      total_expenses: totalExpenses,
      net_income: netIncome,
    },
    reconciliation: {
      ledger_total_income: ledger.total_income,
      ledger_total_expenses: ledger.total_expenses,
      ledger_net_income: ledger.net_income,
      location_total_income: totalIncome,
      location_total_expenses: totalExpenses,
      location_net_income: netIncome,
      income_diff: incomeDiff,
      expense_diff: expenseDiff,
      matches: incomeDiff === 0 && expenseDiff === 0,
    },
  };
}

export function incomeStatementLocationTable(dateFrom?: string, dateTo?: string) {
  const data = incomeStatementByLocation(dateFrom, dateTo);
  const byLocation = data.by_location;
  const consolidated = data.consolidated;

  const locationNames = Object.keys(byLocation).filter((n) => n !== 'Unallocated');
  if (byLocation['Unallocated']) locationNames.push('Unallocated');

  const columns: Array<[string, string]> = [
    ['metric', 'Account'],
    ...locationNames.map((n): [string, string] => [n, n]),
    ['consolidated', 'Consolidated'],
  ];

  const rowsFor = (section: 'income' | 'expenses', lines: Array<{ code: string; name: string; amount: number }>) =>
    lines.map((line) => {
      const row: Record<string, string | number> = { metric: line.name };
      for (const name of locationNames) {
        const found = byLocation[name][section].find((x) => x.code === line.code);
        row[name] = found ? found.amount : 0;
      }
      row.consolidated = line.amount;
      return row;
    });

  const totalIncomeRow: Record<string, string | number> = { metric: 'TOTAL INCOME', consolidated: consolidated.total_income };
  const totalExpenseRow: Record<string, string | number> = { metric: 'TOTAL EXPENSES', consolidated: consolidated.total_expenses };
  const netIncomeRow: Record<string, string | number> = { metric: 'NET INCOME', consolidated: consolidated.net_income };
  for (const name of locationNames) {
    totalIncomeRow[name] = byLocation[name].total_income;
    totalExpenseRow[name] = byLocation[name].total_expenses;
    netIncomeRow[name] = byLocation[name].net_income;
  }

  const rows = [
    { metric: 'INCOME' },
    ...rowsFor('income', consolidated.income),
    totalIncomeRow,
    { metric: '' },
    { metric: 'EXPENSES' },
    ...rowsFor('expenses', consolidated.expenses),
    totalExpenseRow,
    { metric: '' },
    netIncomeRow,
  ];

  return {
    period: data.period,
    columns,
    rows,
    reconciliation: data.reconciliation,
  };
}

export function balanceSheet(asOfDate?: string) {
  const asOf = asOfDate || todayIso();
  const tb = accounting.trialBalance(asOf);

  const assets = tb.filter((r) => r.type === 'Asset');
  const liabilities = tb.filter((r) => r.type === 'Liability');
  const equity = tb.filter((r) => r.type === 'Equity');
  const currentAssets = assets.filter((r) => r.balance_sheet_classification !== 'Non-current');
  const nonCurrentAssets = assets.filter((r) => r.balance_sheet_classification === 'Non-current');
  const currentLiabilities = liabilities.filter((r) => r.balance_sheet_classification !== 'Non-current');
  const nonCurrentLiabilities = liabilities.filter((r) => r.balance_sheet_classification === 'Non-current');

  const totalAssets = assets.reduce((s, r) => s + (r.debit - r.credit), 0);
  const totalCurrentAssets = currentAssets.reduce((s, r) => s + (r.debit - r.credit), 0);
  const totalNonCurrentAssets = nonCurrentAssets.reduce((s, r) => s + (r.debit - r.credit), 0);
  const totalLiabilities = liabilities.reduce((s, r) => s + (r.credit - r.debit), 0);
  const totalCurrentLiabilities = currentLiabilities.reduce((s, r) => s + (r.credit - r.debit), 0);
  const totalNonCurrentLiabilities = nonCurrentLiabilities.reduce((s, r) => s + (r.credit - r.debit), 0);
  const yearStart = `${asOf.slice(0, 4)}-01-01`;
  const reportingYear = Number(asOf.slice(0, 4));
  const yearClosed = store.journal_entries.some(
    (entry) => entry.source_type === 'year_end_close' && Number(entry.source_id) === reportingYear && entry.entry_date <= asOf
  );
  const profitAndLossId = store.accounts.find((account) => account.code === accounting.PROFIT_AND_LOSS_CODE)?.id;
  const currentYearProfitAndLossMovement = !yearClosed && profitAndLossId
    ? store.journal_lines.reduce((movement, line) => {
        if (line.account_id !== profitAndLossId) return movement;
        const entry = store.journal_entries.find((row) => row.id === line.journal_entry_id);
        if (!entry || entry.entry_date < yearStart || entry.entry_date > asOf) return movement;
        return movement + line.credit - line.debit;
      }, 0)
    : 0;
  const profitAndLossRow = equity.find((row) => row.code === accounting.PROFIT_AND_LOSS_CODE);
  const adjustedProfitAndLossBalance = (profitAndLossRow ? profitAndLossRow.credit - profitAndLossRow.debit : 0) - currentYearProfitAndLossMovement;
  const equityForDisplay = equity.filter((row) => row.code !== accounting.PROFIT_AND_LOSS_CODE);
  if (profitAndLossId && adjustedProfitAndLossBalance !== 0) {
    const account = store.accounts.find((row) => row.id === profitAndLossId)!;
    equityForDisplay.push({
      code: account.code,
      name: account.name,
      type: account.type,
      balance_sheet_classification: account.balance_sheet_classification,
      debit: adjustedProfitAndLossBalance < 0 ? -adjustedProfitAndLossBalance : 0,
      credit: adjustedProfitAndLossBalance > 0 ? adjustedProfitAndLossBalance : 0,
    });
  }
  const equityRecorded = equityForDisplay.reduce((s, r) => s + (r.credit - r.debit), 0);
  const incomeForYear = yearClosed ? 0 : incomeStatement(yearStart, asOf).net_income;
  const netIncomeToDate = incomeForYear;
  const totalEquity = equityRecorded + netIncomeToDate;

  return {
    as_of: asOf,
    assets,
    current_assets: currentAssets,
    non_current_assets: nonCurrentAssets,
    total_current_assets: totalCurrentAssets,
    total_non_current_assets: totalNonCurrentAssets,
    total_assets: totalAssets,
    liabilities,
    current_liabilities: currentLiabilities,
    non_current_liabilities: nonCurrentLiabilities,
    total_current_liabilities: totalCurrentLiabilities,
    total_non_current_liabilities: totalNonCurrentLiabilities,
    total_liabilities: totalLiabilities,
    equity: equityForDisplay,
    profit_loss_current: netIncomeToDate,
    total_equity: totalEquity,
    total_liabilities_and_equity: totalLiabilities + totalEquity,
    balanced: totalAssets === totalLiabilities + totalEquity,
  };
}

export function fullTrialBalance(asOfDate?: string) {
  const asOf = asOfDate || todayIso();
  const rows = accounting.trialBalance(asOf);
  const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
  const totalCredit = rows.reduce((s, r) => s + r.credit, 0);
  return { as_of: asOf, rows, total_debit: totalDebit, total_credit: totalCredit };
}

function cashBalancesAsOf(cashAccountIds: Set<number>, asOfDate: string, before = false): number {
  const jeMap = new Map(store.journal_entries.map((j) => [j.id, j]));
  let bal = 0;
  for (const jl of store.journal_lines) {
    if (!cashAccountIds.has(jl.account_id)) continue;
    const je = jeMap.get(jl.journal_entry_id);
    if (!je) continue;
    if (before ? je.entry_date < asOfDate : je.entry_date <= asOfDate) {
      bal += jl.debit - jl.credit;
    }
  }
  return bal;
}

export function cashFlowStatement(dateFrom?: string, dateTo?: string) {
  const df = dateFrom || '0000-01-01';
  const dt = dateTo || todayIso();
  const cashCodeSet = new Set<string>(accounting.CASH_AND_BANK_CODES);
  const cashAccounts = store.accounts.filter((a) => cashCodeSet.has(a.code));
  if (cashAccounts.length === 0) {
    return {
      period: { from: df, to: dt },
      inflows: [],
      outflows: [],
      total_inflows: 0,
      total_outflows: 0,
      net_change_in_cash: 0,
      opening_cash: 0,
      closing_cash: 0,
    };
  }

  const cashIds = new Set(cashAccounts.map((a) => a.id));
  const accMap = new Map(store.accounts.map((a) => [a.id, a]));
  const jeMap = new Map(store.journal_entries.map((j) => [j.id, j]));

  const cashEntryIds = new Set<number>();
  for (const jl of store.journal_lines) {
    if (cashIds.has(jl.account_id) && jl.debit !== jl.credit) {
      const je = jeMap.get(jl.journal_entry_id);
      if (je && je.entry_date >= df && je.entry_date <= dt) {
        cashEntryIds.add(je.id);
      }
    }
  }

  const inflowsDict: Record<string, number> = {
    Repayments: 0,
    'Client Savings Deposits': 0,
    'Bad debts recovery': 0,
    'Admin fees': 0,
    'Rollover fees': 0,
    'Application fee': 0,
    'Capital & Funding Drawdowns': 0,
    'Other Inflows': 0,
  };
  const outflowsDict: Record<string, number> = {
    Disbursements: 0,
    'Client Savings Withdrawals': 0,
    'Fixed Asset Acquisitions': 0,
    'Debt & Facility Repayments': 0,
    'Expenses and other outflows': 0,
  };

  for (const jl of store.journal_lines) {
    if (!cashEntryIds.has(jl.journal_entry_id) || cashIds.has(jl.account_id)) continue;
    const acc = accMap.get(jl.account_id);
    if (!acc) continue;
    const code = acc.code;
    if (jl.credit > 0) {
      if (code === '1100' || code === '4000' || code === '4200') inflowsDict['Repayments'] += jl.credit;
      else if (code === '2060') inflowsDict['Client Savings Deposits'] += jl.credit;
      else if (code === '4300') inflowsDict['Bad debts recovery'] += jl.credit;
      else if (code === '4100') inflowsDict['Admin fees'] += jl.credit;
      else if (code === '4500') inflowsDict['Rollover fees'] += jl.credit;
      else if (code === '4400') inflowsDict['Application fee'] += jl.credit;
      else if (code === '2200' || code === '3000') inflowsDict['Capital & Funding Drawdowns'] += jl.credit;
      else inflowsDict['Other Inflows'] += jl.credit;
    }
    if (jl.debit > 0) {
      if (code === '1100') outflowsDict['Disbursements'] += jl.debit;
      else if (code === '2060') outflowsDict['Client Savings Withdrawals'] += jl.debit;
      else if (code === '1500') outflowsDict['Fixed Asset Acquisitions'] += jl.debit;
      else if (code === '2200') outflowsDict['Debt & Facility Repayments'] += jl.debit;
      else outflowsDict['Expenses and other outflows'] += jl.debit;
    }
  }

  const inflows = Object.entries(inflowsDict)
    .filter(([, amt]) => amt !== 0)
    .map(([description, amount]) => ({ description, amount }));
  const outflows = Object.entries(outflowsDict)
    .filter(([, amt]) => amt !== 0)
    .map(([description, amount]) => ({ description, amount }));

  const totalInflows = inflows.reduce((s, l) => s + l.amount, 0);
  const totalOutflows = outflows.reduce((s, l) => s + l.amount, 0);
  const netChange = totalInflows - totalOutflows;
  const openingCash = cashBalancesAsOf(cashIds, df, true);
  const closingCash = openingCash + netChange;

  return {
    period: { from: df, to: dt },
    inflows,
    outflows,
    total_inflows: totalInflows,
    total_outflows: totalOutflows,
    net_change_in_cash: netChange,
    opening_cash: openingCash,
    closing_cash: closingCash,
  };
}
