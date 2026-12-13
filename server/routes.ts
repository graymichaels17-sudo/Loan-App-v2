import { Router } from 'express';
import {
  store,
  hashSecret,
  nowIso,
  nextId,
  nextGLCode,
} from './store.js';
import { toCents, roundCents } from './money.js';
import {
  AuthedRequest,
  MODULES,
  ACTIONS,
  ROLES,
  SESSION_TTL_MS,
  MIN_PASSWORD_LENGTH,
  AuthError,
  sanitizeUser,
  getPermissions,
  setPermissions,
  hasPermission,
  loginUser,
  getTokenFromRequest,
  logoutToken,
  revokeUserSessions,
  countUserSessions,
  listUserSessions,
  getUserFromRequest,
  setSecurityQuestion,
  getSecurityQuestion,
  resetPasswordWithSecurityAnswer,
  changePassword,
  isUsingDefaultBootstrapPassword,
  requireAuth,
  requireAdmin,
  requirePermission,
} from './auth.js';
import * as clients from './models/clients.js';
import * as loans from './models/loans.js';
import * as rollovers from './models/rollovers.js';
import * as badDebts from './models/badDebts.js';
import * as accounting from './models/accounting.js';
import * as financials from './models/financials.js';
import * as ecl from './models/ecl.js';
import * as budgets from './models/budgets.js';
import * as payroll from './models/payroll.js';
import * as reports from './models/reports.js';
import * as settings from './models/settings.js';
import * as savings from './models/savings.js';
import * as assets from './models/assets.js';
import * as treasury from './models/treasury.js';
import * as collateral from './models/collateral.js';
import * as audit from './models/audit.js';
import { seedDemoFinancialData } from './models/demoSeed.js';

export const apiRouter = Router();

function handleError(res: any, err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  const status = err instanceof AuthError ? err.status : 400;
  res.status(status).json({ error: msg });
}

function isSecureRequest(req: any): boolean {
  return Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https');
}

function setSessionCookie(req: any, res: any, token: string) {
  const isSecure = isSecureRequest(req);
  const parts = [
    `mf_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    isSecure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isSecure) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: any, res: any) {
  const isSecure = isSecureRequest(req);
  const parts = [
    'mf_session=',
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    isSecure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isSecure) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

// ---------------------------------------------------------------------
// Auth & Security Question
// ---------------------------------------------------------------------

apiRouter.post('/auth/login', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 120);
  try {
    const { token, user } = loginUser(username, password, { ip, userAgent });
    setSessionCookie(req, res, token);
    audit.logAudit({
      user_id: user.id,
      module: 'Auth',
      action: 'LOGIN',
      entity_ref: user.username,
      summary: `Signed in from ${ip}`,
    });
    res.json({
      user: sanitizeUser(user),
      permissions: getPermissions(user.id),
      token,
      active_sessions_count: countUserSessions(user.id),
      using_default_password: isUsingDefaultBootstrapPassword(user),
    });
  } catch (err) {
    audit.logAudit({
      user_id: null,
      module: 'Auth',
      action: 'LOGIN_FAILED',
      entity_ref: username || 'unknown',
      summary: `Failed sign-in attempt for '${username || 'blank'}' from ${ip}`,
    });
    handleError(res, err);
  }
});

apiRouter.post('/auth/logout', (req, res) => {
  const user = getUserFromRequest(req);
  const token = getTokenFromRequest(req);
  logoutToken(token);
  clearSessionCookie(req, res);
  if (user) {
    audit.logAudit({
      user_id: user.id,
      module: 'Auth',
      action: 'LOGOUT',
      entity_ref: user.username,
      summary: `Signed out`,
    });
  }
  res.json({ ok: true });
});

apiRouter.get('/auth/me', (req, res) => {
  const user = getUserFromRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Not authenticated.' });
    return;
  }
  res.json({
    user: sanitizeUser(user),
    permissions: getPermissions(user.id),
    active_sessions_count: countUserSessions(user.id),
    using_default_password: isUsingDefaultBootstrapPassword(user),
  });
});

apiRouter.get('/auth/sessions', requireAuth, (req: AuthedRequest, res) => {
  const token = getTokenFromRequest(req);
  res.json({ sessions: listUserSessions(req.user!.id, token) });
});

apiRouter.post('/auth/revoke-sessions', requireAuth, (req: AuthedRequest, res) => {
  const token = getTokenFromRequest(req);
  const revoked = revokeUserSessions(req.user!.id, token);
  audit.logAudit({
    user_id: req.user!.id,
    module: 'Auth',
    action: 'REVOKE_SESSIONS',
    entity_ref: req.user!.username,
    summary: `Revoked ${revoked} other active session(s)`,
  });
  res.json({ revoked_count: revoked, active_sessions_count: countUserSessions(req.user!.id) });
});

apiRouter.post('/auth/forgot-password/question', (req, res) => {
  const { username } = req.body || {};
  const q = getSecurityQuestion(String(username || '').trim());
  if (!q) {
    res.status(404).json({
      error: 'No security question found for this active username. Ask an administrator to reset your password.',
    });
    return;
  }
  res.json({ question: q });
});

apiRouter.post('/auth/forgot-password/reset', (req, res) => {
  try {
    const { username, answer, new_password } = req.body || {};
    const uname = String(username || '').trim();
    resetPasswordWithSecurityAnswer(uname, String(answer || ''), String(new_password || ''));
    audit.logAudit({
      user_id: null,
      module: 'Auth',
      action: 'PASSWORD_RESET',
      entity_ref: uname,
      summary: `Password reset via security question for '${uname}'`,
    });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
  try {
    const { current_password, new_password } = req.body || {};
    const token = getTokenFromRequest(req);
    changePassword(req.user!.id, String(current_password || ''), String(new_password || ''), token);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Auth',
      action: 'PASSWORD_CHANGE',
      entity_ref: req.user!.username,
      summary: `Updated account password and signed out other sessions`,
    });
    res.json({ ok: true, using_default_password: isUsingDefaultBootstrapPassword(req.user!) });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/auth/security-question', requireAuth, (req: AuthedRequest, res) => {
  try {
    const { question, answer } = req.body || {};
    setSecurityQuestion(req.user!.id, String(question || ''), String(answer || ''));
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Auth',
      action: 'SECURITY_QUESTION_SET',
      entity_ref: req.user!.username,
      summary: `Configured recovery security question`,
    });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Public / Company Info
// ---------------------------------------------------------------------

apiRouter.get('/company', (_req, res) => {
  res.json(settings.getCompanyDetails());
});

apiRouter.put('/company', requireAuth, requireAdmin, (req, res) => {
  try {
    settings.saveCompanyDetails(req.body || {});
    res.json(settings.getCompanyDetails());
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------

apiRouter.get('/dashboard', requireAuth, (req, res) => {
  try {
    const asOf = req.query.as_of ? String(req.query.as_of) : undefined;
    const summary = reports.portfolioSummary(asOf);
    const locations = reports.locationPerformance(asOf);
    const arrears = reports.arrearsReport(asOf);
    const trends = reports.dashboardTrends();
    const cashBalance = accounting.CASH_AND_BANK_CODES.reduce(
      (s, code) => s + accounting.accountBalance(code, asOf),
      0
    );
    const savSummary = savings.savingsSummary();
    const astSummary = assets.assetsSummary();
    const colSummary = collateral.collateralSummary();
    const borrowingsBalance = accounting.accountBalance('2200', asOf);
    const treasuryAccounts = treasury.listTreasuryAccounts();

    const agingTotals: Record<string, { count: number; amount: number }> = {
      '1-30 days': { count: 0, amount: 0 },
      '31-60 days': { count: 0, amount: 0 },
      '61-90 days': { count: 0, amount: 0 },
      'Over 90 days': { count: 0, amount: 0 },
    };
    for (const a of arrears) {
      const b = agingTotals[a.aging_bucket];
      if (b) {
        b.count += 1;
        b.amount += a.amount_overdue;
      }
    }

    const bs = financials.balanceSheet(asOf);
    const inc = financials.incomeStatement(undefined, asOf);
    const totalAssets = bs.total_assets || 0;
    const totalEquity = bs.total_equity || 0;
    const totalIncome = inc.total_income || 0;
    const totalExpenses = inc.total_expenses || 0;

    const financialRatios = {
      capital_to_assets_pct:
        totalAssets > 0 ? Math.round((totalEquity / totalAssets) * 1000) / 10 : null,
      loan_to_deposit_pct:
        savSummary.total_deposits > 0
          ? Math.round((summary.gross_outstanding_principal / savSummary.total_deposits) * 1000) / 10
          : null,
      operating_expense_ratio_pct:
        totalIncome > 0 ? Math.round((totalExpenses / totalIncome) * 1000) / 10 : null,
      net_margin_pct:
        totalIncome > 0
          ? Math.round(((totalIncome - totalExpenses) / totalIncome) * 1000) / 10
          : null,
      collateral_coverage_pct:
        colSummary.total_pledged_exposure > 0
          ? Math.round((colSummary.total_held_value / colSummary.total_pledged_exposure) * 1000) / 10
          : null,
    };

    res.json({
      summary,
      cash_balance: cashBalance,
      borrowings_balance: borrowingsBalance,
      savings_summary: savSummary,
      assets_summary: astSummary,
      collateral_summary: colSummary,
      treasury_accounts: treasuryAccounts,
      financial_ratios: financialRatios,
      is_empty_dataset: store.clients.length === 0 && store.loans.length === 0,
      locations,
      aging: Object.entries(agingTotals).map(([bucket, data]) => ({ bucket, ...data })),
      top_arrears: arrears.slice(0, 15),
      trends,
    });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Global Search & Demo Seed
// ---------------------------------------------------------------------

apiRouter.get('/search', requireAuth, (req: AuthedRequest, res) => {
  const q = String(req.query.q || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (!q) return res.json({ items: [] });
  const terms = q.split(/\s+/).filter(Boolean);
  const matches = (value: string) => {
    const hay = value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return terms.every((term) => hay.includes(term));
  };

  const items: Array<{ type: string; id: number; title: string; subtitle: string; nav: string }> = [];
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));

  if (hasPermission(req.user, 'Clients', 'view')) {
    for (const c of store.clients) {
      const hay = `${c.client_no} ${c.first_name} ${c.last_name} ${c.national_id || ''} ${c.phone || ''} ${c.location || ''} ${c.status}`;
      if (matches(hay)) {
        items.push({
          type: 'Client',
          id: c.id,
          title: `${c.first_name} ${c.last_name} (${c.client_no})`,
          subtitle: [c.location, c.phone, c.status].filter(Boolean).join(' · '),
          nav: 'clients',
        });
      }
    }
  }

  if (hasPermission(req.user, 'Loans', 'view')) {
    for (const l of store.loans) {
      const c = clientMap.get(l.client_id);
      const hay = `${l.loan_no} ${c ? `${c.first_name} ${c.last_name} ${c.location || ''}` : ''} ${l.purpose || ''} ${l.status} ${l.interest_method}`;
      if (matches(hay)) {
        items.push({
          type: 'Loan',
          id: l.id,
          title: `${l.loan_no} — ${c ? `${c.first_name} ${c.last_name}` : ''}`,
          subtitle: `Status: ${l.status} · Method: ${l.interest_method}`,
          nav: 'loans',
        });
      }
    }
  }

  if (hasPermission(req.user, 'Savings', 'view')) {
    for (const s of store.savings_accounts) {
      const c = clientMap.get(s.client_id);
      const hay = `${s.account_no} ${c ? `${c.first_name} ${c.last_name} ${c.location || ''}` : ''} ${s.status}`;
      if (matches(hay)) {
        items.push({
          type: 'Savings',
          id: s.id,
          title: `${s.account_no} — ${c ? `${c.first_name} ${c.last_name}` : ''}`,
          subtitle: `Status: ${s.status}`,
          nav: 'savings',
        });
      }
    }
  }

  if (hasPermission(req.user, 'Fixed Assets', 'view')) {
    for (const a of store.fixed_assets) {
      const hay = `${a.asset_no} ${a.name} ${a.category} ${a.serial_no || ''} ${a.location || ''} ${a.status}`;
      if (matches(hay)) {
        items.push({
          type: 'Asset',
          id: a.id,
          title: `${a.asset_no} — ${a.name}`,
          subtitle: `${a.category} · ${a.status}`,
          nav: 'assets',
        });
      }
    }
  }

  if (hasPermission(req.user, 'Payroll', 'view')) {
    for (const e of store.employees) {
      const hay = `${e.employee_no} ${e.first_name} ${e.last_name} ${e.job_title || ''} ${e.department || ''} ${e.employment_type} ${e.active ? 'Active' : 'Inactive'}`;
      if (matches(hay)) {
        items.push({
          type: 'Employee',
          id: e.id,
          title: `${e.first_name} ${e.last_name} (${e.employee_no})`,
          subtitle: [e.job_title, e.department].filter(Boolean).join(' · '),
          nav: 'payroll',
        });
      }
    }
  }

  res.json({ items: items.slice(0, 20) });
});

apiRouter.post('/system/seed-demo', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const result = seedDemoFinancialData(req.user!.id);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'System',
      action: 'SEED_DEMO',
      entity_ref: 'DEMO',
      summary: 'Loaded institutional sample dataset across lending, savings, treasury, assets & GL',
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------

apiRouter.get('/clients', requireAuth, requirePermission('Clients', 'view'), (req, res) => {
  const search = req.query.search ? String(req.query.search) : '';
  const status = req.query.status ? String(req.query.status) : undefined;
  res.json(clients.listClients(search, status));
});

apiRouter.post('/clients', requireAuth, requirePermission('Clients', 'edit'), (req: AuthedRequest, res) => {
  try {
    const body = { ...req.body };
    if (body.average_income !== undefined && body.average_income !== null && body.average_income !== '') {
      body.average_income = typeof body.average_income === 'number' && req.body._in_cents
        ? body.average_income
        : toCents(body.average_income);
    } else {
      body.average_income = null;
    }
    const id = clients.createClient(body, req.user!.id);
    const created = clients.getClient(id);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Clients',
      action: 'CREATE',
      entity_ref: created?.client_no || String(id),
      summary: `Created client ${created?.first_name} ${created?.last_name}`,
    });
    res.json(created);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/clients/bulk', requireAuth, requirePermission('Clients', 'edit'), (req: AuthedRequest, res) => {
  try {
    const rows: Array<Record<string, any>> = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const created: number[] = [];
    const errors: Array<{ row: number; error: string }> = [];
    rows.forEach((r, idx) => {
      try {
        const id = clients.createClient(
          {
            first_name: r.first_name,
            last_name: r.last_name,
            national_id: r.national_id || null,
            gender: r.gender || null,
            location: r.location || null,
            status: ['Active', 'Inactive', 'Blacklisted'].includes(r.status) ? r.status : 'Active',
            phone: r.phone || null,
            address: r.address || null,
            occupation: r.occupation || null,
            average_income: r.average_income ? toCents(r.average_income) : null,
            guarantor: r.guarantor || null,
            guarantor_phone: r.guarantor_phone || null,
            notes: r.notes || null,
          },
          req.user!.id
        );
        created.push(id);
      } catch (e) {
        errors.push({ row: idx + 1, error: e instanceof Error ? e.message : String(e) });
      }
    });
    res.json({ created_count: created.length, errors });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/clients/:id', requireAuth, requirePermission('Clients', 'edit'), (req, res) => {
  try {
    const body = { ...req.body };
    if (body.average_income !== undefined && body.average_income !== null && body.average_income !== '') {
      body.average_income = req.body._in_cents ? roundCents(body.average_income) : toCents(body.average_income);
    } else if (body.average_income === '') {
      body.average_income = null;
    }
    clients.updateClient(Number(req.params.id), body);
    res.json(clients.getClient(Number(req.params.id)));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/clients/:id', requireAuth, requirePermission('Clients', 'delete'), (req, res) => {
  try {
    clients.deleteClient(Number(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/clients/:id/history', requireAuth, requirePermission('Clients', 'view'), (req, res) => {
  res.json(clients.clientLoanHistory(Number(req.params.id)));
});

apiRouter.get('/clients/:id/statement', requireAuth, requirePermission('Clients', 'view'), (req, res) => {
  try {
    res.json(clients.clientLoanStatement(Number(req.params.id), String(req.query.status || 'all')));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/clients/:id/behavior', requireAuth, requirePermission('Clients', 'view'), (req, res) => {
  res.json(clients.clientPaymentBehavior(Number(req.params.id)));
});

// ---------------------------------------------------------------------
// Loans, Schedules, Disbursements, Repayments, Penalties
// ---------------------------------------------------------------------

apiRouter.get('/loans', requireAuth, requirePermission('Loans', 'view'), (req, res) => {
  const status = req.query.status ? String(req.query.status) : undefined;
  const approval_status = req.query.approval_status ? String(req.query.approval_status) : undefined;
  const only_with_balance = req.query.only_with_balance === 'true';
  res.json(loans.listLoans({ status, approval_status, only_with_balance }));
});

apiRouter.get('/loans/client-check/:clientId', requireAuth, requirePermission('Loans', 'view'), (req, res) => {
  res.json({ is_new_client: loans.isNewClient(Number(req.params.clientId)) });
});

apiRouter.post('/loans/quote', requireAuth, (req, res) => {
  try {
    const b = req.body || {};
    const principal = b._in_cents ? roundCents(b.principal) : toCents(b.principal);
    const schedule = loans.buildSchedule({
      principal,
      interest_rate: Number(b.interest_rate || 0),
      interest_method: b.interest_method || 'flat',
      rate_period: b.rate_period || 'month',
      term_months: Number(b.term_months || 1),
      first_due_date: b.first_due_date || new Date().toISOString().slice(0, 10),
      frequency: b.repayment_frequency || 'monthly',
      phase2_term_months: b.phase2_term_months ? Number(b.phase2_term_months) : null,
      phase2_frequency: b.phase2_frequency || null,
    });
    res.json({
      schedule,
      total_principal: schedule.reduce((s, r) => s + r.principal_due, 0),
      total_interest: schedule.reduce((s, r) => s + r.interest_due, 0),
      total_repayable: schedule.reduce((s, r) => s + r.total_due, 0),
    });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/loans', requireAuth, requirePermission('Loans', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const principal = b._in_cents ? roundCents(b.principal) : toCents(b.principal);
    const adminFee = b._in_cents ? roundCents(b.admin_fee || 0) : toCents(b.admin_fee || 0);
    const appFee = b._in_cents ? roundCents(b.application_fee || 0) : toCents(b.application_fee || 0);

    const loanId = loans.createLoan(
      {
        client_id: Number(b.client_id),
        product_id: b.product_id ? Number(b.product_id) : null,
        principal,
        interest_rate: Number(b.interest_rate),
        interest_method: b.interest_method || 'flat',
        rate_period: b.interest_method === 'interest_only_then_flat' ? 'loan_term' : b.rate_period || 'month',
        term_months: Number(b.term_months),
        repayment_frequency: b.repayment_frequency || 'monthly',
        phase2_term_months: b.phase2_term_months ? Number(b.phase2_term_months) : null,
        phase2_frequency: b.phase2_frequency || null,
        admin_fee: adminFee,
        purpose: b.purpose || null,
        collateral: b.collateral || null,
      },
      req.user!.id
    );

    if (appFee > 0) {
      loans.chargeFee({
        loan_id: loanId,
        fee_type: 'Application',
        amount: appFee,
        description: 'Application fee',
        date_charged: b.application_date,
        mark_paid: true,
        user_id: req.user!.id,
      });
    }

    res.json(loans.getLoan(loanId));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/loans/bulk', requireAuth, requirePermission('Loans', 'edit'), (req: AuthedRequest, res) => {
  try {
    const rows: Array<Record<string, any>> = Array.isArray(req.body?.rows) ? req.body.rows : [];
    let created = 0;
    const errors: Array<{ row: number; error: string }> = [];
    rows.forEach((r, idx) => {
      try {
        const client = clients.getClientByNo(String(r.client_no || ''));
        if (!client) throw new Error(`Client '${r.client_no}' not found`);
        const principal = toCents(r.principal);
        const adminFee = toCents(r.admin_fee || 0);
        const appFee = toCents(r.application_fee || 0);
        const loanId = loans.createLoan(
          {
            client_id: client.id,
            principal,
            interest_rate: Number(r.interest_rate),
            interest_method: r.interest_method || 'flat',
            rate_period: r.rate_period || 'month',
            term_months: Number(r.term_months || 1),
            repayment_frequency: r.repayment_frequency || 'monthly',
            admin_fee: adminFee,
            purpose: r.purpose || null,
            collateral: r.collateral || null,
          },
          req.user!.id
        );
        if (appFee > 0) {
          loans.chargeFee({
            loan_id: loanId,
            fee_type: 'Application',
            amount: appFee,
            description: 'Application fee (bulk CSV)',
            mark_paid: true,
            user_id: req.user!.id,
          });
        }
        created += 1;
      } catch (e) {
        errors.push({ row: idx + 1, error: e instanceof Error ? e.message : String(e) });
      }
    });
    res.json({ created_count: created, errors });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/loans/:id', requireAuth, requirePermission('Loans', 'edit'), (req: AuthedRequest, res) => {
  try {
    const loanId = Number(req.params.id);
    const loan = loans.getLoan(loanId);
    if (!loan) throw new Error('Loan not found.');
    const b = req.body || {};
    const data: Record<string, any> = {};
    if (b.principal !== undefined) data.principal = b._in_cents ? roundCents(b.principal) : toCents(b.principal);
    if (b.admin_fee !== undefined) data.admin_fee = b._in_cents ? roundCents(b.admin_fee) : toCents(b.admin_fee);
    if (b.application_fee !== undefined) {
      data.application_fee = b._in_cents ? roundCents(b.application_fee) : toCents(b.application_fee);
    }
    if (b.interest_rate !== undefined) data.interest_rate = Number(b.interest_rate);
    if (b.interest_method !== undefined) data.interest_method = b.interest_method;
    if (b.rate_period !== undefined) data.rate_period = b.rate_period;
    if (b.term_months !== undefined) data.term_months = Number(b.term_months);
    if (b.repayment_frequency !== undefined) data.repayment_frequency = b.repayment_frequency;
    if (b.disbursement_date !== undefined) data.disbursement_date = b.disbursement_date;
    if (b.phase2_term_months !== undefined) data.phase2_term_months = b.phase2_term_months;
    if (b.phase2_frequency !== undefined) data.phase2_frequency = b.phase2_frequency;
    if (b.purpose !== undefined) data.purpose = b.purpose;
    if (b.collateral !== undefined) data.collateral = b.collateral;

    if (loan.status === 'Pending' && loan.approval_status === 'Pending') {
      loans.updatePendingLoan(loanId, data);
      if (data.application_fee !== undefined) {
        loans.updateApplicationFeeAndJournal(loanId, data.application_fee, undefined, req.user!.id);
      }
    } else {
      loans.rebuildScheduleAndReapplyRepayments(loanId, data, req.user!.id);
    }
    res.json(loans.getLoan(loanId));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/loans/:id', requireAuth, requirePermission('Loans', 'delete'), (req, res) => {
  try {
    loans.deleteLoan(Number(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/loans/:id/approve', requireAuth, requirePermission('Loans', 'approve'), (req: AuthedRequest, res) => {
  try {
    const loanId = Number(req.params.id);
    const { action, disbursement_date, method, reference } = req.body || {};
    if (action !== 'Approved' && action !== 'Declined') {
      throw new Error("action must be 'Approved' or 'Declined'");
    }
    loans.setApprovalStatus(loanId, action, req.user!.id);
    if (action === 'Approved' && disbursement_date) {
      const loan = loans.getLoan(loanId)!;
      loans.disburseLoan({
        loan_id: loanId,
        amount: loan.principal,
        disbursement_date,
        method: method || 'Cash',
        reference,
        user_id: req.user!.id,
      });
    }
    const updatedLoan = loans.getLoan(loanId);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Loans',
      action: action === 'Approved' ? 'APPROVE' : 'DECLINE',
      entity_ref: updatedLoan?.loan_no || String(loanId),
      summary: `${action} loan ${updatedLoan?.loan_no || loanId}${disbursement_date ? ' & disbursed' : ''}`,
    });
    res.json(updatedLoan);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/loans/batch-approve', requireAuth, requirePermission('Loans', 'approve'), (req: AuthedRequest, res) => {
  try {
    const { loan_ids, action, disbursement_date, method } = req.body || {};
    if (!Array.isArray(loan_ids)) throw new Error('loan_ids array required.');
    const results: number[] = [];
    for (const id of loan_ids) {
      const loanId = Number(id);
      loans.setApprovalStatus(loanId, action, req.user!.id);
      if (action === 'Approved' && disbursement_date) {
        const l = loans.getLoan(loanId)!;
        loans.disburseLoan({
          loan_id: loanId,
          amount: l.principal,
          disbursement_date,
          method: method || 'Cash',
          user_id: req.user!.id,
        });
      }
      results.push(loanId);
    }
    res.json({ processed: results.length });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/loans/:id/disburse', requireAuth, requirePermission('Loans', 'edit'), (req: AuthedRequest, res) => {
  try {
    const loanId = Number(req.params.id);
    const loan = loans.getLoan(loanId);
    if (!loan) throw new Error('Loan not found.');
    const b = req.body || {};
    const amt = b.amount !== undefined ? (b._in_cents ? roundCents(b.amount) : toCents(b.amount)) : loan.principal;
    const disbId = loans.disburseLoan({
      loan_id: loanId,
      amount: amt,
      disbursement_date: b.disbursement_date || new Date().toISOString().slice(0, 10),
      method: b.method || 'Cash',
      reference: b.reference || null,
      notes: b.notes || null,
      user_id: req.user!.id,
    });
    const updated = loans.getLoan(loanId);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Loans',
      action: 'DISBURSE',
      entity_ref: updated?.loan_no || String(loanId),
      summary: `Disbursed ${(amt / 100).toFixed(2)} on ${updated?.loan_no || loanId}`,
    });
    res.json({ disbursement_id: disbId, loan: updated });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/disbursements', requireAuth, requirePermission('Loans', 'view'), (req, res) => {
  res.json(
    loans.listDisbursements({
      date_from: req.query.date_from ? String(req.query.date_from) : undefined,
      date_to: req.query.date_to ? String(req.query.date_to) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
    })
  );
});

apiRouter.get('/loans/:id/schedule', requireAuth, requirePermission('Loans', 'view'), (req, res) => {
  const loanId = Number(req.params.id);
  const loan = loans.getLoan(loanId);
  if (!loan) {
    res.status(404).json({ error: 'Loan not found.' });
    return;
  }
  res.json({
    loan,
    balance: loans.outstandingBalance(loanId),
    schedule: loans.getAmortisationSchedule(loanId),
    penalized: loans.listPenalizedInstallments(loanId),
  });
});

apiRouter.get('/loans/:id/statement', requireAuth, requirePermission('Loans', 'view'), (req, res) => {
  try {
    res.json(reports.consolidatedLoanStatement(Number(req.params.id)));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/loans/:id/payoff', requireAuth, requirePermission('Loans', 'view'), (req, res) => {
  try {
    const asOf = req.query.as_of ? String(req.query.as_of) : undefined;
    res.json(loans.earlyPayoffQuote(Number(req.params.id), asOf));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/loans/:id/penalty', requireAuth, requirePermission('Loans', 'edit'), (req, res) => {
  try {
    const loanId = Number(req.params.id);
    const b = req.body || {};
    const amt = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    const instId = loans.chargeManualPenalty(
      loanId,
      amt,
      b.installment_no ? Number(b.installment_no) : null
    );
    res.json({ installment_id: instId });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/installments/:id/penalty', requireAuth, requirePermission('Loans', 'edit'), (req, res) => {
  try {
    const b = req.body || {};
    const amt = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    loans.editPenalty(Number(req.params.id), amt);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Repayments
// ---------------------------------------------------------------------

apiRouter.get('/repayments', requireAuth, requirePermission('Loans', 'view'), (req, res) => {
  res.json(
    loans.listRepayments({
      loan_id: req.query.loan_id ? Number(req.query.loan_id) : undefined,
      date_from: req.query.date_from ? String(req.query.date_from) : undefined,
      date_to: req.query.date_to ? String(req.query.date_to) : undefined,
    })
  );
});

apiRouter.post('/repayments', requireAuth, requirePermission('Loans', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const amount = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    const id = loans.recordRepayment({
      loan_id: Number(b.loan_id),
      amount,
      payment_date: b.payment_date,
      method: b.method || 'Cash',
      reference: b.reference || null,
      notes: b.notes || null,
      user_id: req.user!.id,
    });
    const loanObj = loans.getLoan(Number(b.loan_id));
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Loans',
      action: 'REPAYMENT',
      entity_ref: loanObj?.loan_no || String(b.loan_id),
      summary: `Recorded repayment of ${(amount / 100).toFixed(2)} on ${loanObj?.loan_no || b.loan_id}`,
    });
    res.json({ id, balance: loans.outstandingBalance(Number(b.loan_id)) });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/repayments/bulk', requireAuth, requirePermission('Loans', 'edit'), (req: AuthedRequest, res) => {
  try {
    const rows: Array<Record<string, any>> = Array.isArray(req.body?.rows) ? req.body.rows : [];
    let created = 0;
    const errors: Array<{ row: number; error: string }> = [];
    rows.forEach((r, idx) => {
      try {
        const loan = loans.getLoanByNo(String(r.loan_no || ''));
        if (!loan) throw new Error(`Loan '${r.loan_no}' not found`);
        loans.recordRepayment({
          loan_id: loan.id,
          amount: toCents(r.amount),
          payment_date: r.payment_date || undefined,
          method: r.method || 'Cash',
          reference: r.reference || null,
          notes: r.notes || null,
          user_id: req.user!.id,
        });
        created += 1;
      } catch (e) {
        errors.push({ row: idx + 1, error: e instanceof Error ? e.message : String(e) });
      }
    });
    res.json({ created_count: created, errors });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/repayments/:id', requireAuth, requirePermission('Loans', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const updates: Record<string, any> = {};
    if (b.amount !== undefined) updates.amount = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    if (b.payment_date !== undefined) updates.payment_date = b.payment_date;
    if (b.method !== undefined) updates.method = b.method;
    if (b.reference !== undefined) updates.reference = b.reference;
    if (b.notes !== undefined) updates.notes = b.notes;
    loans.updateRepayment(Number(req.params.id), updates, req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/repayments/:id', requireAuth, requirePermission('Loans', 'delete'), (req: AuthedRequest, res) => {
  try {
    loans.deleteRepayment(Number(req.params.id), req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Rollovers
// ---------------------------------------------------------------------

apiRouter.get('/rollovers', requireAuth, requirePermission('Rollovers', 'view'), (_req, res) => {
  res.json({
    completed: rollovers.listRollovers(),
    pending: rollovers.listPendingRollovers(),
  });
});

apiRouter.get('/rollovers/pending', requireAuth, requirePermission('Loans', 'view'), (_req, res) => {
  res.json(rollovers.listPendingRollovers());
});

apiRouter.post('/rollovers', requireAuth, requirePermission('Rollovers', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const fee = b._in_cents ? roundCents(b.rollover_fee || 0) : toCents(b.rollover_fee || 0);
    const result = rollovers.requestRollover({
      original_loan_id: Number(b.original_loan_id),
      interest_rate: Number(b.interest_rate || 0),
      term_months: Number(b.term_months || 1),
      repayment_frequency: b.repayment_frequency || 'monthly',
      reason: b.reason || null,
      rollover_fee: fee,
      requested_by: req.user!.id,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/rollovers/:id/approve', requireAuth, requirePermission('Loans', 'approve'), (req: AuthedRequest, res) => {
  try {
    const result = rollovers.approveRollover(
      Number(req.params.id),
      req.user!.id,
      req.body?.approval_date
    );
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/rollovers/:id/reject', requireAuth, requirePermission('Loans', 'approve'), (req: AuthedRequest, res) => {
  try {
    rollovers.rejectRollover(Number(req.params.id), req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/rollovers/:id/reverse', requireAuth, requirePermission('Rollovers', 'delete'), (req: AuthedRequest, res) => {
  try {
    res.json(rollovers.reverseRollover(Number(req.params.id), req.user!.id));
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Bad Debts & Recoveries
// ---------------------------------------------------------------------

apiRouter.get('/bad-debts', requireAuth, requirePermission('Bad Debts', 'view'), (req, res) => {
  const status = req.query.status ? String(req.query.status) : undefined;
  res.json({
    bad_debts: badDebts.listBadDebts(status),
    recoveries: badDebts.listRecoveries(),
  });
});

apiRouter.post('/bad-debts', requireAuth, requirePermission('Bad Debts', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const id = badDebts.writeOffLoan(
      Number(b.loan_id),
      b.reason || null,
      b.date_written_off || undefined,
      req.user!.id,
      loans.outstandingBalance
    );
    res.json({ id });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/bad-debts/:id/recoveries', requireAuth, requirePermission('Bad Debts', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const amt = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    const id = badDebts.recordRecovery(
      Number(req.params.id),
      amt,
      b.recovery_date || undefined,
      b.method || 'Cash',
      b.reference || null,
      req.user!.id
    );
    res.json({ id });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Portfolio Reports (All 17 Reports)
// ---------------------------------------------------------------------

apiRouter.get('/reports/:type', requireAuth, requirePermission('Reports', 'view'), (req, res) => {
  try {
    const type = String(req.params.type);
    const dateFrom = req.query.date_from ? String(req.query.date_from) : undefined;
    const dateTo = req.query.date_to ? String(req.query.date_to) : undefined;
    const asOf = req.query.as_of ? String(req.query.as_of) : undefined;
    const status = req.query.status ? String(req.query.status) : undefined;
    const period = req.query.period ? String(req.query.period) : 'monthly';

    switch (type) {
      case 'fund_position':
        return res.json(reports.fundPositionReport(asOf));
      case 'arrears':
        return res.json(reports.arrearsReport(asOf));
      case 'past_maturity':
        return res.json(reports.pastMaturityReport(asOf));
      case 'interest_received':
        return res.json(reports.interestReceivedReport(dateFrom, dateTo));
      case 'interest_due':
        return res.json(reports.interestDueReport());
      case 'admin_fees':
        return res.json(reports.adminFeesReport(dateFrom, dateTo));
      case 'application_fees':
        return res.json(reports.applicationFeesReport(dateFrom, dateTo));
      case 'clients_due_per_day':
        return res.json(reports.clientsDuePerDayReport(asOf || new Date().toISOString().slice(0, 10)));
      case 'expected_collections':
        return res.json(reports.expectedCollectionsReport(asOf));
      case 'bad_debts':
        return res.json(reports.badDebtsReport(status));
      case 'bad_debts_recovery':
        return res.json(reports.badDebtsRecoveryReport(dateFrom, dateTo));
      case 'disbursement':
        return res.json(reports.disbursementReport(dateFrom, dateTo));
      case 'repayment':
        return res.json(reports.repaymentReport(dateFrom, dateTo));
      case 'loan_statements':
        return res.json(reports.loanStatementsReport(status));
      case 'rollover':
        return res.json(reports.rolloverReport());
      case 'rollover_fee':
        return res.json(reports.rolloverFeeReport(dateFrom, dateTo));
      case 'location_summary':
        return res.json(reports.locationActivitySummary(period, dateFrom, dateTo));
      default:
        return res.status(404).json({ error: `Unknown report type: ${type}` });
    }
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Accounting, Chart of Accounts, Journal Entries, Financials, Budgets
// ---------------------------------------------------------------------

apiRouter.get('/accounting/accounts', requireAuth, (_req, res) => {
  res.json(accounting.listAccounts());
});

apiRouter.get('/accounting/accounts/:code/ledger', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  try {
    const df = req.query.date_from ? String(req.query.date_from) : undefined;
    const dt = req.query.date_to ? String(req.query.date_to) : undefined;
    res.json(accounting.accountLedger(String(req.params.code), df, dt));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/accounting/accounts', requireAuth, requireAdmin, (req, res) => {
  try {
    const b = req.body || {};
    const id = accounting.createAccount(
      nextGLCode(b.type),
      b.name,
      b.type,
      Boolean(b.is_control),
      null,
      b.balance_sheet_classification
    );
    res.json(accounting.getAccount(id));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/accounting/accounts/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    accounting.updateAccount(Number(req.params.id), req.body || {});
    res.json(accounting.getAccount(Number(req.params.id)));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/accounting/accounts/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    accounting.deleteAccount(Number(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/accounting/quick-posting', requireAuth, requirePermission('Accounting', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const amount = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    const id = accounting.postManualEntry({
      entry_date: b.entry_date,
      description: b.description,
      account: b.account,
      amount,
      direction: b.direction,
      offset_account: b.offset_account || '1000',
      reference: b.reference || null,
      user_id: req.user!.id,
      location: b.location || null,
    });
    res.json({ journal_id: id });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/accounting/journal-entry', requireAuth, requirePermission('Accounting', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    if (Array.isArray(b.entries)) {
      const entries = b.entries.map((entry: any) => ({
        entry_date: String(entry.entry_date || ''),
        description: String(entry.description || ''),
        reference: entry.reference ? String(entry.reference) : null,
        location: entry.location ? String(entry.location) : null,
        lines: (Array.isArray(entry.lines) ? entry.lines : []).map((line: any) => ({
          account: line.account,
          debit: b._in_cents ? roundCents(line.debit || 0) : toCents(line.debit || 0),
          credit: b._in_cents ? roundCents(line.credit || 0) : toCents(line.credit || 0),
          memo: line.memo || null,
        })),
      }));
      const batchName = String(b.batch_name || '').trim();
      const ids = accounting.postManualJournalBatch({ entries, batch_name: batchName, user_id: req.user!.id });
      ids.forEach((id: number, index: number) => audit.logAudit({
        user_id: req.user!.id,
        module: 'Accounting',
        action: 'MANUAL_JOURNAL',
        entity_ref: `JE-${id}`,
        summary: `Posted manual journal entry in batch "${batchName}": ${entries[index].description}`,
      }));
      res.json({ journal_ids: ids, count: ids.length });
      return;
    }
    const lines = (Array.isArray(b.lines) ? b.lines : []).map((l: any) => ({
      account: l.account,
      debit: b._in_cents ? roundCents(l.debit || 0) : toCents(l.debit || 0),
      credit: b._in_cents ? roundCents(l.credit || 0) : toCents(l.credit || 0),
      memo: l.memo || null,
    }));
    const id = accounting.postManualJournal({
      entry_date: b.entry_date,
      description: b.description,
      batch_name: b.batch_name ? String(b.batch_name) : null,
      lines,
      reference: b.reference || null,
      user_id: req.user!.id,
      location: b.location || null,
    });
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'MANUAL_JOURNAL',
      entity_ref: `JE-${id}`,
      summary: `Posted manual journal entry: ${b.description}`,
    });
    res.json({ journal_id: id });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/accounting/postings', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  const dateFrom = req.query.date_from ? String(req.query.date_from) : undefined;
  const dateTo = req.query.date_to ? String(req.query.date_to) : undefined;
  res.json({
    manual: accounting.listManualEntries(dateFrom, dateTo),
    all_entries: accounting.listAllJournalEntries(dateFrom, dateTo),
  });
});

apiRouter.get('/accounting/expense-categories', requireAuth, (_req, res) => {
  res.json(accounting.listExpenseCategories());
});

apiRouter.post('/accounting/expenses', requireAuth, requirePermission('Accounting', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const amount = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    const id = accounting.recordExpense({
      category_id: Number(b.category_id),
      amount,
      expense_date: b.expense_date,
      paid_to: b.paid_to || null,
      description: b.description || null,
      reference: b.reference || null,
      user_id: req.user!.id,
    });
    res.json({ id });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/accounting/expenses', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  res.json(
    accounting.listExpenses({
      date_from: req.query.date_from ? String(req.query.date_from) : undefined,
      date_to: req.query.date_to ? String(req.query.date_to) : undefined,
    })
  );
});

apiRouter.get('/financials/income-statement', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  res.json(
    financials.incomeStatement(
      req.query.date_from ? String(req.query.date_from) : undefined,
      req.query.date_to ? String(req.query.date_to) : undefined
    )
  );
});

apiRouter.get('/financials/income-statement-location', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  res.json(
    financials.incomeStatementLocationTable(
      req.query.date_from ? String(req.query.date_from) : undefined,
      req.query.date_to ? String(req.query.date_to) : undefined
    )
  );
});

apiRouter.get('/financials/balance-sheet', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  res.json(financials.balanceSheet(req.query.as_of ? String(req.query.as_of) : undefined));
});

apiRouter.get('/financials/trial-balance', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  res.json(financials.fullTrialBalance(req.query.as_of ? String(req.query.as_of) : undefined));
});

apiRouter.get('/financials/cash-flow', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  res.json(
    financials.cashFlowStatement(
      req.query.date_from ? String(req.query.date_from) : undefined,
      req.query.date_to ? String(req.query.date_to) : undefined
    )
  );
});

apiRouter.get('/financials/ifrs9-ecl', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  res.json(ecl.ifrs9ECL(req.query.as_of ? String(req.query.as_of) : undefined));
});

apiRouter.put('/financials/ifrs9-ecl/policy', requireAuth, requireAdmin, (req, res) => {
  try {
    const policy = ecl.saveECLPolicy(req.body || {});
    audit.logAudit({
      user_id: (req as AuthedRequest).user!.id,
      module: 'Accounting',
      action: 'UPDATE_IFRS9_ECL_POLICY',
      entity_ref: 'IFRS9-ECL',
      summary: `Updated ECL stage thresholds, PD/LGD assumptions, and ${policy.scenarios.length} forecast scenario(s).`,
    });
    res.json(policy);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/financials/year-end-close', requireAuth, requirePermission('Accounting', 'approve'), (req: AuthedRequest, res) => {
  try {
    const year = Number(req.body?.year);
    const result = financials.closeYearToRetainedEarnings(year, req.user!.id);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'YEAR_END_CLOSE',
      entity_ref: `YEAR-${year}`,
      summary: `Closed financial year ${year} to Retained Earnings (net income ${result.net_income}).`,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------

apiRouter.get('/budgets', requireAuth, requirePermission('Accounting', 'view'), (_req, res) => {
  res.json({ budgets: budgets.listBudgets(), recon_sources: budgets.RECON_SOURCES });
});

apiRouter.get('/budgets/:id', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  const b = budgets.getBudget(Number(req.params.id));
  if (!b) return res.status(404).json({ error: 'Budget not found.' });
  res.json(b);
});

apiRouter.post('/budgets', requireAuth, requirePermission('Accounting', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const sections = (Array.isArray(b.sections) ? b.sections : []).map((s: any) => ({
      section: s.section || 'General',
      label: s.label || '',
      account_id: s.account_id ? Number(s.account_id) : null,
      monthly: (s.monthly || []).map((v: any) => (b._in_cents ? roundCents(v) : toCents(v))),
      extra: s.extra || undefined,
    }));
    const id = budgets.createBudget(b.name, Number(b.year), sections, b.notes || null, req.user!.id);
    res.json(budgets.getBudget(id));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/budgets/:id', requireAuth, requirePermission('Accounting', 'edit'), (req, res) => {
  try {
    const b = req.body || {};
    const sections = (Array.isArray(b.sections) ? b.sections : []).map((s: any) => ({
      section: s.section || 'General',
      label: s.label || '',
      account_id: s.account_id ? Number(s.account_id) : null,
      monthly: (s.monthly || []).map((v: any) => (b._in_cents ? roundCents(v) : toCents(v))),
      extra: s.extra || undefined,
    }));
    budgets.updateBudget(Number(req.params.id), b.name, Number(b.year), sections, b.notes || null);
    res.json(budgets.getBudget(Number(req.params.id)));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/budgets/:id', requireAuth, requirePermission('Accounting', 'delete'), (req, res) => {
  budgets.deleteBudget(Number(req.params.id));
  res.json({ ok: true });
});

apiRouter.get('/budgets/:id/reconciliation', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  try {
    const periodType = req.query.period_type ? String(req.query.period_type) : 'ytd';
    const periodValue = req.query.period_value ? Number(req.query.period_value) : 12;
    res.json(budgets.budgetVsActual(Number(req.params.id), periodType, periodValue));
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Payroll & Leave
// ---------------------------------------------------------------------

apiRouter.get('/payroll/employees', requireAuth, requirePermission('Payroll', 'view'), (req, res) => {
  const activeOnly = req.query.active_only === 'true';
  res.json(payroll.listEmployees(activeOnly));
});

apiRouter.post('/payroll/employees', requireAuth, requirePermission('Payroll', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const basicSalary = b._in_cents ? roundCents(b.basic_salary) : toCents(b.basic_salary);
    const id = payroll.createEmployee({ ...b, basic_salary: basicSalary, user_id: req.user!.id });
    const emp = payroll.getEmployee(id);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Payroll',
      action: 'CREATE_EMPLOYEE',
      entity_ref: emp?.employee_no || String(id),
      summary: `Created employee ${emp?.first_name} ${emp?.last_name}`,
    });
    res.json(emp);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/payroll/employees/:id', requireAuth, requirePermission('Payroll', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = { ...req.body };
    if (b.basic_salary !== undefined) {
      b.basic_salary = b._in_cents ? roundCents(b.basic_salary) : toCents(b.basic_salary);
    }
    payroll.updateEmployee(Number(req.params.id), b);
    const emp = payroll.getEmployee(Number(req.params.id));
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Payroll',
      action: 'UPDATE_EMPLOYEE',
      entity_ref: emp?.employee_no || String(req.params.id),
      summary: `Updated employee record ${emp?.first_name} ${emp?.last_name}`,
    });
    res.json(emp);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/payroll/employees/:id/terminate', requireAuth, requirePermission('Payroll', 'approve'), (req: AuthedRequest, res) => {
  try {
    payroll.terminateEmployee(Number(req.params.id), req.body?.termination_date);
    const emp = payroll.getEmployee(Number(req.params.id));
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Payroll',
      action: 'TERMINATE_EMPLOYEE',
      entity_ref: emp?.employee_no || String(req.params.id),
      summary: `Terminated employee ${emp?.first_name} ${emp?.last_name}`,
    });
    res.json(emp);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/payroll/employees/:id/items', requireAuth, requirePermission('Payroll', 'view'), (req, res) => {
  const empId = Number(req.params.id);
  const periodId = req.query.period_id ? Number(req.query.period_id) : undefined;
  res.json({
    earnings: payroll.listEarnings(empId),
    deductions: payroll.listDeductions(empId),
    one_off_earnings: periodId ? payroll.listOneOffEarnings(empId, periodId) : [],
    one_off_deductions: periodId ? payroll.listOneOffDeductions(empId, periodId) : [],
  });
});

apiRouter.post('/payroll/employees/:id/earnings', requireAuth, requirePermission('Payroll', 'edit'), (req, res) => {
  try {
    const b = req.body || {};
    const amt = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    if (b.payroll_period_id) {
      const id = payroll.addOneOffEarning(
        Number(req.params.id),
        Number(b.payroll_period_id),
        b.label,
        amt,
        Boolean(b.taxable ?? true),
        Boolean(b.nssa_applicable)
      );
      return res.json({ id });
    }
    const id = payroll.addEarning(
      Number(req.params.id),
      b.label,
      amt,
      Boolean(b.taxable ?? true),
      Boolean(b.nssa_applicable)
    );
    res.json({ id });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/payroll/earnings/:id', requireAuth, requirePermission('Payroll', 'delete'), (req, res) => {
  payroll.removeEarning(Number(req.params.id));
  res.json({ ok: true });
});

apiRouter.post('/payroll/employees/:id/deductions', requireAuth, requirePermission('Payroll', 'edit'), (req, res) => {
  try {
    const b = req.body || {};
    const amt = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    if (b.payroll_period_id) {
      const id = payroll.addOneOffDeduction(
        Number(req.params.id),
        Number(b.payroll_period_id),
        b.label,
        amt,
        Boolean(b.pre_tax)
      );
      return res.json({ id });
    }
    const id = payroll.addDeduction(Number(req.params.id), b.label, amt, Boolean(b.pre_tax));
    res.json({ id });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/payroll/deductions/:id', requireAuth, requirePermission('Payroll', 'delete'), (req, res) => {
  payroll.removeDeduction(Number(req.params.id));
  res.json({ ok: true });
});

apiRouter.get('/payroll/periods', requireAuth, requirePermission('Payroll', 'view'), (_req, res) => {
  res.json(payroll.listPayrollPeriods());
});

apiRouter.post('/payroll/periods', requireAuth, requirePermission('Payroll', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const id = payroll.createPayrollPeriod(
      b.period_label,
      b.period_start,
      b.period_end,
      b.pay_date,
      req.user!.id
    );
    res.json(payroll.getPayrollPeriod(id));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/payroll/periods/:id/generate', requireAuth, requirePermission('Payroll', 'edit'), (req: AuthedRequest, res) => {
  try {
    const summary = payroll.generatePayslips(Number(req.params.id));
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Payroll',
      action: 'GENERATE_PAYSLIPS',
      entity_ref: String(req.params.id),
      summary: `Generated payslips for payroll period #${req.params.id}`,
    });
    res.json({ summary, payslips: payroll.listPayslips(Number(req.params.id)) });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/payroll/periods/:id/payslips', requireAuth, requirePermission('Payroll', 'view'), (req, res) => {
  const id = Number(req.params.id);
  res.json({
    period: payroll.getPayrollPeriod(id),
    summary: payroll.payrollSummary(id),
    payslips: payroll.listPayslips(id),
  });
});

apiRouter.get('/payroll/payslips/:id', requireAuth, requirePermission('Payroll', 'view'), (req, res) => {
  try {
    res.json(payroll.getPayslipDetail(Number(req.params.id)));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/payroll/periods/:id/post-gl', requireAuth, requirePermission('Payroll', 'approve'), (req: AuthedRequest, res) => {
  try {
    const journalId = payroll.postPayrollToGl(Number(req.params.id), req.user!.id);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Payroll',
      action: 'POST_GL',
      entity_ref: `JE-${journalId}`,
      summary: `Posted payroll period #${req.params.id} to General Ledger`,
    });
    res.json({ journal_id: journalId, period: payroll.getPayrollPeriod(Number(req.params.id)) });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/payroll/periods/:id/pay-salaries', requireAuth, requirePermission('Payroll', 'approve'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const journalId = payroll.payNetSalaries(
      Number(req.params.id),
      b.payment_date,
      b.reference,
      req.user!.id
    );
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Payroll',
      action: 'PAY_SALARIES',
      entity_ref: `JE-${journalId}`,
      summary: `Disbursed net salaries for period #${req.params.id}`,
    });
    res.json({ journal_id: journalId, period: payroll.getPayrollPeriod(Number(req.params.id)) });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/payroll/remit', requireAuth, requirePermission('Payroll', 'approve'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const amt = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    const journalId = payroll.remitStatutory(
      b.liability_account_code,
      amt,
      b.remit_date,
      b.description,
      b.reference,
      req.user!.id
    );
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Payroll',
      action: 'REMIT_STATUTORY',
      entity_ref: b.liability_account_code,
      summary: `Remitted ${(amt / 100).toFixed(2)} for statutory account ${b.liability_account_code}`,
    });
    res.json({ journal_id: journalId });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/payroll/periods/:id/paye-schedule', requireAuth, requirePermission('Payroll', 'view'), (req, res) => {
  res.json(payroll.payeRemittanceSchedule(Number(req.params.id)));
});

apiRouter.get('/payroll/periods/:id/nssa-p4', requireAuth, requirePermission('Payroll', 'view'), (req, res) => {
  res.json(payroll.nssaP4Schedule(Number(req.params.id)));
});

apiRouter.get('/payroll/settings', requireAuth, requirePermission('Payroll', 'view'), (_req, res) => {
  res.json({
    settings: payroll.listSettings(),
    tax_bands: payroll.getTaxBands('USD'),
  });
});

apiRouter.put('/payroll/settings', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    for (const [k, v] of Object.entries(b)) {
      if (k === 'nssa_ceiling' || k === 'elderly_disabled_credit_annual') {
        payroll.setSetting(k, b._in_cents ? roundCents(v as any) : toCents(v));
      } else if (k !== '_in_cents') {
        payroll.setSetting(k, String(v));
      }
    }
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Payroll',
      action: 'UPDATE_RATES',
      entity_ref: 'STATUTORY',
      summary: 'Updated statutory payroll rates',
    });
    res.json({ settings: payroll.listSettings() });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/payroll/tax-bands', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const bands = (Array.isArray(b.bands) ? b.bands : []).map((row: any) => ({
      lower_bound: b._in_cents ? roundCents(row.lower_bound) : toCents(row.lower_bound),
      upper_bound:
        row.upper_bound === null || row.upper_bound === '' || row.upper_bound === undefined
          ? null
          : b._in_cents
          ? roundCents(row.upper_bound)
          : toCents(row.upper_bound),
      rate: Number(row.rate),
      deduct: b._in_cents ? roundCents(row.deduct) : toCents(row.deduct),
    }));
    payroll.replaceTaxBands(b.currency || 'USD', bands);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Payroll',
      action: 'UPDATE_TAX_BANDS',
      entity_ref: b.currency || 'USD',
      summary: `Updated ${bands.length} PAYE tax bands`,
    });
    res.json(payroll.getTaxBands(b.currency || 'USD'));
  } catch (err) {
    handleError(res, err);
  }
});

// Leave routes
apiRouter.get('/payroll/leave/types', requireAuth, requirePermission('Payroll', 'view'), (_req, res) => {
  res.json(payroll.listLeaveTypes());
});

apiRouter.post('/payroll/leave/types', requireAuth, requireAdmin, (req, res) => {
  try {
    const b = req.body || {};
    const id = payroll.createLeaveType(b.name, Number(b.accrual_days_per_month || 0));
    res.json({ id, leave_types: payroll.listLeaveTypes() });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/payroll/leave/types/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    payroll.updateLeaveType(Number(req.params.id), req.body || {});
    res.json(payroll.listLeaveTypes());
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/payroll/leave/opening-balance', requireAuth, requirePermission('Payroll', 'edit'), (req, res) => {
  try {
    const b = req.body || {};
    payroll.setOpeningBalance(
      Number(b.employee_id),
      Number(b.leave_type_id),
      Number(b.opening_balance),
      b.as_of_date
    );
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/payroll/leave/taken', requireAuth, requirePermission('Payroll', 'view'), (req, res) => {
  const empId = req.query.employee_id ? Number(req.query.employee_id) : undefined;
  res.json(payroll.listLeaveTaken(empId));
});

apiRouter.post('/payroll/leave/taken', requireAuth, requirePermission('Payroll', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const id = payroll.recordLeaveTaken({
      employee_id: Number(b.employee_id),
      leave_type_id: Number(b.leave_type_id),
      date_from: b.date_from,
      date_to: b.date_to,
      days: Number(b.days),
      payroll_period_id: b.payroll_period_id ? Number(b.payroll_period_id) : null,
      notes: b.notes || null,
      user_id: req.user!.id,
    });
    res.json({ id });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/payroll/leave/taken/:id', requireAuth, requirePermission('Payroll', 'delete'), (req, res) => {
  payroll.deleteLeaveTaken(Number(req.params.id));
  res.json({ ok: true });
});

apiRouter.get('/payroll/leave/summary', requireAuth, requirePermission('Payroll', 'view'), (req, res) => {
  try {
    if (req.query.period_id) {
      return res.json(payroll.leaveSummaryForPeriod(Number(req.query.period_id)));
    }
    const asOf = req.query.as_of ? String(req.query.as_of) : new Date().toISOString().slice(0, 10);
    const leaveTypes = payroll.listLeaveTypes(true);
    const rows = payroll.listEmployees(true).flatMap((emp) =>
      leaveTypes.map((lt) => {
        const ob = payroll.getOpeningBalance(emp.id, lt.id);
        return {
          employee_id: emp.id,
          employee_no: emp.employee_no,
          employee_name: `${emp.first_name} ${emp.last_name}`,
          leave_type_id: lt.id,
          leave_type: lt.name,
          opening_balance: ob.opening_balance,
          as_of_date: ob.as_of_date,
          current_balance: payroll.leaveBalanceAsOf(emp.id, lt.id, asOf),
        };
      })
    );
    res.json(rows);
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Users & Permissions (Admin only)
// ---------------------------------------------------------------------

apiRouter.get('/users', requireAuth, requireAdmin, (_req, res) => {
  res.json({
    users: store.users.map((u) => ({
      ...sanitizeUser(u),
      permissions: getPermissions(u.id),
    })),
    modules: MODULES,
    actions: ACTIONS,
    roles: ROLES,
  });
});

apiRouter.post('/users', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const username = String(b.username || '').trim();
    const fullName = String(b.full_name || '').trim();
    const password = String(b.password || '');
    const role = String(b.role || 'viewer');
    if (!ROLES.includes(role as any)) {
      throw new Error(`Invalid role. Must be one of: ${ROLES.join(', ')}`);
    }
    if (!username || !fullName || password.length < MIN_PASSWORD_LENGTH) {
      throw new Error(`Username, full name, and password (min ${MIN_PASSWORD_LENGTH} chars) are required.`);
    }
    if (store.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      throw new Error(`Username '${username}' already exists.`);
    }
    const { hash, salt } = hashSecret(password);
    const id = nextId('users');
    const newUser = {
      id,
      username,
      password_hash: hash,
      salt,
      full_name: fullName,
      role: role as any,
      active: 1,
      security_question: null,
      security_answer_hash: null,
      security_answer_salt: null,
      created_at: nowIso(),
      last_login: null,
    };
    store.users.push(newUser);
    if (b.permissions) setPermissions(id, b.permissions);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Users',
      action: 'USER_CREATE',
      entity_ref: username,
      summary: `Created user '${username}' with role '${role}'`,
    });
    res.json({ ...sanitizeUser(newUser), permissions: getPermissions(id) });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/users/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const user = store.users.find((u) => u.id === id);
    if (!user) throw new Error('User not found.');
    const b = req.body || {};
    if (b.full_name !== undefined) user.full_name = String(b.full_name).trim();
    if (b.role !== undefined) {
      if (!ROLES.includes(b.role)) {
        throw new Error(`Invalid role. Must be one of: ${ROLES.join(', ')}`);
      }
      if (id === req.user!.id && b.role !== 'admin') {
        throw new Error('Cannot demote your own administrator account.');
      }
      user.role = b.role;
    }
    if (b.active !== undefined) {
      if (id === req.user!.id && !b.active) {
        throw new Error('Cannot deactivate your own admin account.');
      }
      user.active = b.active ? 1 : 0;
      if (!user.active) {
        revokeUserSessions(user.id);
      }
    }
    if (b.password) {
      if (String(b.password).length < MIN_PASSWORD_LENGTH) {
        throw new Error(`Password reset must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      }
      const { hash, salt } = hashSecret(String(b.password));
      user.password_hash = hash;
      user.salt = salt;
      revokeUserSessions(user.id);
    }
    if (b.permissions) {
      setPermissions(id, b.permissions);
    }
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Users',
      action: 'USER_UPDATE',
      entity_ref: user.username,
      summary: `Updated user '${user.username}' (${user.role}, ${user.active ? 'Active' : 'Inactive'})`,
    });
    res.json({ ...sanitizeUser(user), permissions: getPermissions(id) });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Settings: Locations, Loan Products, Interest Rate Presets
// ---------------------------------------------------------------------

apiRouter.get('/settings/locations', requireAuth, (req, res) => {
  res.json(settings.listLocations(req.query.active_only === 'true'));
});

apiRouter.post('/settings/locations', requireAuth, requireAdmin, (req, res) => {
  try {
    const id = settings.createLocation(req.body?.name);
    res.json({ id, locations: settings.listLocations() });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/settings/locations/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    settings.updateLocation(Number(req.params.id), req.body || {});
    res.json(settings.listLocations());
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/settings/locations/:id', requireAuth, requireAdmin, (req, res) => {
  settings.deleteLocation(Number(req.params.id));
  res.json({ ok: true });
});

apiRouter.get('/settings/products', requireAuth, (req, res) => {
  res.json(settings.listLoanProducts(req.query.active_only === 'true'));
});

apiRouter.post('/settings/products', requireAuth, requireAdmin, (req, res) => {
  try {
    const id = settings.createLoanProduct(req.body || {});
    res.json(settings.getLoanProduct(id));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/settings/products/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    settings.updateLoanProduct(Number(req.params.id), req.body || {});
    res.json(settings.getLoanProduct(Number(req.params.id)));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/settings/rate-presets', requireAuth, (req, res) => {
  res.json(settings.listRatePresets(req.query.active_only === 'true'));
});

apiRouter.post('/settings/rate-presets', requireAuth, requireAdmin, (req, res) => {
  try {
    const id = settings.createRatePreset(req.body?.label, req.body?.rate);
    res.json({ id, presets: settings.listRatePresets() });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/settings/rate-presets/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    settings.updateRatePreset(Number(req.params.id), req.body || {});
    res.json(settings.listRatePresets());
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/settings/rate-presets/:id', requireAuth, requireAdmin, (req, res) => {
  settings.deleteRatePreset(Number(req.params.id));
  res.json({ ok: true });
});

// ---------------------------------------------------------------------
// Savings & Client Deposits
// ---------------------------------------------------------------------

apiRouter.get('/savings/products', requireAuth, (req, res) => {
  res.json(savings.listSavingsProducts(req.query.active_only === 'true'));
});

apiRouter.post('/savings/products', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const prod = savings.createSavingsProduct({
      code: b.code,
      name: b.name,
      annual_interest_rate: Number(b.annual_interest_rate || 0),
      min_balance: b._in_cents ? roundCents(b.min_balance || 0) : toCents(b.min_balance || 0),
      withdrawal_fee_pct: Number(b.withdrawal_fee_pct || 0),
    });
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Savings',
      action: 'CREATE_PRODUCT',
      entity_ref: prod.code,
      summary: `Created savings product ${prod.name}`,
    });
    res.json(prod);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/savings/products/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    const b = { ...req.body };
    if (b.min_balance !== undefined) {
      b.min_balance = b._in_cents ? roundCents(b.min_balance) : toCents(b.min_balance);
    }
    res.json(savings.updateSavingsProduct(Number(req.params.id), b));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/savings/accounts', requireAuth, requirePermission('Savings', 'view'), (req, res) => {
  res.json({
    summary: savings.savingsSummary(),
    accounts: savings.listSavingsAccounts({
      status: req.query.status ? String(req.query.status) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      client_id: req.query.client_id ? Number(req.query.client_id) : undefined,
    }),
  });
});

apiRouter.post('/savings/accounts', requireAuth, requirePermission('Savings', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const opening = b.opening_deposit ? (b._in_cents ? roundCents(b.opening_deposit) : toCents(b.opening_deposit)) : 0;
    const acc = savings.openSavingsAccount(
      {
        client_id: Number(b.client_id),
        product_id: Number(b.product_id),
        opening_deposit: opening,
        opened_date: b.opened_date,
        method: b.method,
        reference: b.reference,
        notes: b.notes,
      },
      req.user!.id
    );
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Savings',
      action: 'OPEN_ACCOUNT',
      entity_ref: acc.account_no,
      summary: `Opened savings account ${acc.account_no} for ${acc.client_name}`,
    });
    res.json(acc);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/savings/accounts/:id/deposit', requireAuth, requirePermission('Savings', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const amount = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    const result = savings.depositSavings({
      account_id: Number(req.params.id),
      amount,
      tx_date: b.tx_date,
      method: b.method,
      reference: b.reference,
      notes: b.notes,
      user_id: req.user!.id,
    });
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Savings',
      action: 'DEPOSIT',
      entity_ref: result.account.account_no,
      summary: `Savings deposit of ${(amount / 100).toFixed(2)} into ${result.account.account_no}`,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/savings/accounts/:id/withdraw', requireAuth, requirePermission('Savings', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const amount = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    const result = savings.withdrawSavings({
      account_id: Number(req.params.id),
      amount,
      tx_date: b.tx_date,
      method: b.method,
      reference: b.reference,
      notes: b.notes,
      user_id: req.user!.id,
    });
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Savings',
      action: 'WITHDRAWAL',
      entity_ref: result.account.account_no,
      summary: `Savings withdrawal of ${(amount / 100).toFixed(2)} from ${result.account.account_no}`,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/savings/accounts/:id/status', requireAuth, requirePermission('Savings', 'approve'), (req: AuthedRequest, res) => {
  try {
    const acc = savings.setSavingsStatus(Number(req.params.id), req.body?.status);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Savings',
      action: 'STATUS_CHANGE',
      entity_ref: acc.account_no,
      summary: `Changed savings account ${acc.account_no} status to ${acc.status}`,
    });
    res.json(acc);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/savings/post-interest', requireAuth, requirePermission('Savings', 'approve'), (req: AuthedRequest, res) => {
  try {
    const result = savings.postMonthlyInterestAll(req.body?.posting_date, req.user!.id);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Savings',
      action: 'POST_INTEREST',
      entity_ref: result.posting_date,
      summary: `Posted monthly interest across ${result.accounts_credited} savings accounts`,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/savings/transactions', requireAuth, requirePermission('Savings', 'view'), (req, res) => {
  const accountId = req.query.account_id ? Number(req.query.account_id) : undefined;
  res.json(savings.listSavingsTransactions(accountId));
});

// ---------------------------------------------------------------------
// Fixed Assets & Depreciation
// ---------------------------------------------------------------------

apiRouter.get('/assets', requireAuth, requirePermission('Fixed Assets', 'view'), (req, res) => {
  res.json({
    summary: assets.assetsSummary(),
    assets: assets.listAssets({
      status: req.query.status ? String(req.query.status) : undefined,
      category: req.query.category ? String(req.query.category) : undefined,
    }),
    runs: assets.listDepreciationRuns(),
  });
});

apiRouter.post('/assets', requireAuth, requirePermission('Fixed Assets', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const cost = b._in_cents ? roundCents(b.purchase_cost) : toCents(b.purchase_cost);
    const salvage = b.salvage_value ? (b._in_cents ? roundCents(b.salvage_value) : toCents(b.salvage_value)) : 0;
    const asset = assets.registerAsset(
      {
        name: b.name,
        category: b.category,
        purchase_date: b.purchase_date,
        purchase_cost: cost,
        salvage_value: salvage,
        useful_life_months: Number(b.useful_life_months || 36),
        depreciation_method: b.depreciation_method || 'straight_line',
        funding_account: b.funding_account || '1000',
        location: b.location || null,
        serial_no: b.serial_no || null,
        notes: b.notes || null,
      },
      req.user!.id
    );
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Fixed Assets',
      action: 'REGISTER',
      entity_ref: asset.asset_no,
      summary: `Registered asset ${asset.asset_no} (${asset.name})`,
    });
    res.json(asset);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/assets/depreciate', requireAuth, requirePermission('Fixed Assets', 'approve'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const run = assets.runMonthlyDepreciation(b.period_ym, b.run_date, req.user!.id);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Fixed Assets',
      action: 'DEPRECIATION_RUN',
      entity_ref: run.period_ym,
      summary: `Posted depreciation for ${run.period_ym} across ${run.asset_count} assets`,
    });
    res.json(run);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/assets/:id/dispose', requireAuth, requirePermission('Fixed Assets', 'approve'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const proceeds = b._in_cents ? roundCents(b.proceeds || 0) : toCents(b.proceeds || 0);
    const result = assets.disposeAsset(
      Number(req.params.id),
      {
        disposal_date: b.disposal_date,
        proceeds,
        target_account: b.target_account || '1000',
        notes: b.notes,
      },
      req.user!.id
    );
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Fixed Assets',
      action: 'DISPOSE',
      entity_ref: result.asset.asset_no,
      summary: `Disposed asset ${result.asset.asset_no} (${result.asset.name})`,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Treasury, Multi-Bank Transfers, Bank Reconciliation & Funding Facilities
// ---------------------------------------------------------------------

apiRouter.get('/treasury/overview', requireAuth, requirePermission('Treasury', 'view'), (req, res) => {
  const accCode = req.query.account_code ? String(req.query.account_code) : undefined;
  res.json({
    accounts: treasury.listTreasuryAccounts(),
    statements: treasury.listBankStatements(accCode),
    facilities: treasury.listFundingFacilities(),
    funding_transactions: [...store.funding_transactions].sort((a, b) => b.id - a.id),
  });
});

apiRouter.post('/treasury/transfer', requireAuth, requirePermission('Treasury', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const amt = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    const result = treasury.transferFunds(
      {
        from_account: b.from_account,
        to_account: b.to_account,
        amount: amt,
        transfer_date: b.transfer_date,
        reference: b.reference,
        description: b.description,
      },
      req.user!.id
    );
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Treasury',
      action: 'TRANSFER',
      entity_ref: `${b.from_account}->${b.to_account}`,
      summary: `Transferred ${(amt / 100).toFixed(2)} from ${b.from_account} to ${b.to_account}`,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/treasury/statements', requireAuth, requirePermission('Treasury', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    if (Array.isArray(b.rows)) {
      const created = b.rows.map((r: any) =>
        treasury.addBankStatementLine(
          {
            account_code: r.account_code || b.account_code || '1010',
            tx_date: r.tx_date,
            description: r.description,
            reference: r.reference,
            amount: b._in_cents ? roundCents(r.amount) : toCents(r.amount),
            direction: r.direction === 'outflow' ? 'outflow' : 'inflow',
          },
          req.user!.id
        )
      );
      return res.json({ created_count: created.length });
    }
    const amt = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    const line = treasury.addBankStatementLine(
      {
        account_code: b.account_code || '1010',
        tx_date: b.tx_date,
        description: b.description,
        reference: b.reference,
        amount: amt,
        direction: b.direction === 'outflow' ? 'outflow' : 'inflow',
      },
      req.user!.id
    );
    res.json(line);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/treasury/statements/auto-reconcile', requireAuth, requirePermission('Treasury', 'edit'), (req: AuthedRequest, res) => {
  try {
    const result = treasury.autoReconcile(req.body?.account_code);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Treasury',
      action: 'AUTO_RECONCILE',
      entity_ref: req.body?.account_code || 'ALL',
      summary: `Auto-reconciled ${result.matched_count} bank statement items`,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/treasury/statements/:id/match', requireAuth, requirePermission('Treasury', 'edit'), (req, res) => {
  try {
    const jeId = req.body?.journal_entry_id ? Number(req.body.journal_entry_id) : null;
    res.json(treasury.manualMatchStatementLine(Number(req.params.id), jeId));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/treasury/facilities', requireAuth, requirePermission('Treasury', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const committed = b._in_cents ? roundCents(b.committed_amount) : toCents(b.committed_amount);
    const initialDraw = b.initial_drawdown
      ? b._in_cents
        ? roundCents(b.initial_drawdown)
        : toCents(b.initial_drawdown)
      : 0;
    const fac = treasury.createFundingFacility(
      {
        lender_name: b.lender_name,
        facility_type: b.facility_type,
        committed_amount: committed,
        initial_drawdown: initialDraw,
        interest_rate: Number(b.interest_rate || 0),
        start_date: b.start_date,
        maturity_date: b.maturity_date || null,
        target_account_code: b.target_account_code || '1010',
        notes: b.notes || null,
      },
      req.user!.id
    );
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Treasury',
      action: 'CREATE_FACILITY',
      entity_ref: fac.facility_no,
      summary: `Created ${fac.facility_type} facility ${fac.facility_no} with ${fac.lender_name}`,
    });
    res.json(fac);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/treasury/facilities/:id/drawdown', requireAuth, requirePermission('Treasury', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const amount = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    const fac = treasury.drawdownFacility(
      Number(req.params.id),
      {
        amount,
        tx_date: b.tx_date,
        account_code: b.account_code,
        reference: b.reference,
        notes: b.notes,
      },
      req.user!.id
    );
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Treasury',
      action: 'FACILITY_DRAWDOWN',
      entity_ref: fac.facility_no,
      summary: `Drew down ${(amount / 100).toFixed(2)} on facility ${fac.facility_no}`,
    });
    res.json(fac);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/treasury/facilities/:id/repay', requireAuth, requirePermission('Treasury', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const prin = b._in_cents ? roundCents(b.principal_amount || 0) : toCents(b.principal_amount || 0);
    const intr = b._in_cents ? roundCents(b.interest_amount || 0) : toCents(b.interest_amount || 0);
    const fac = treasury.repayFacility(
      Number(req.params.id),
      {
        principal_amount: prin,
        interest_amount: intr,
        tx_date: b.tx_date,
        account_code: b.account_code,
        reference: b.reference,
        notes: b.notes,
      },
      req.user!.id
    );
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Treasury',
      action: 'FACILITY_REPAY',
      entity_ref: fac.facility_no,
      summary: `Serviced facility ${fac.facility_no} (Principal ${(prin / 100).toFixed(2)}, Interest ${(intr / 100).toFixed(2)})`,
    });
    res.json(fac);
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Collateral & Guarantees Registry
// ---------------------------------------------------------------------

apiRouter.get('/collateral', requireAuth, requirePermission('Collateral', 'view'), (req, res) => {
  res.json({
    summary: collateral.collateralSummary(),
    items: collateral.listCollaterals({
      status: req.query.status ? String(req.query.status) : undefined,
      client_id: req.query.client_id ? Number(req.query.client_id) : undefined,
      loan_id: req.query.loan_id ? Number(req.query.loan_id) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
    }),
  });
});

apiRouter.post('/collateral', requireAuth, requirePermission('Collateral', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const val = b._in_cents ? roundCents(b.appraised_value) : toCents(b.appraised_value);
    const item = collateral.createCollateral(
      {
        client_id: Number(b.client_id),
        loan_id: b.loan_id ? Number(b.loan_id) : null,
        collateral_type: b.collateral_type,
        description: b.description,
        appraised_value: val,
        valuation_date: b.valuation_date,
        custodian: b.custodian || null,
        serial_or_title_no: b.serial_or_title_no || null,
        notes: b.notes || null,
      },
      req.user!.id
    );
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Collateral',
      action: 'REGISTER',
      entity_ref: item.collateral_no,
      summary: `Registered collateral ${item.collateral_no} (${item.collateral_type})`,
    });
    res.json(item);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/collateral/:id', requireAuth, requirePermission('Collateral', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = { ...req.body };
    if (b.appraised_value !== undefined) {
      b.appraised_value = b._in_cents ? roundCents(b.appraised_value) : toCents(b.appraised_value);
    }
    const item = collateral.updateCollateralStatus(Number(req.params.id), b);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Collateral',
      action: 'UPDATE',
      entity_ref: item.collateral_no,
      summary: `Updated collateral ${item.collateral_no} status to ${item.status}`,
    });
    res.json(item);
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Audit Trail
// ---------------------------------------------------------------------

apiRouter.get('/audit', requireAuth, requirePermission('Audit', 'view'), (req, res) => {
  res.json({
    summary: audit.auditSummary(),
    logs: audit.listAuditLogs({
      module: req.query.module ? String(req.query.module) : undefined,
      action: req.query.action ? String(req.query.action) : undefined,
      username: req.query.username ? String(req.query.username) : undefined,
      date_from: req.query.date_from ? String(req.query.date_from) : undefined,
      date_to: req.query.date_to ? String(req.query.date_to) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
    }),
  });
});
