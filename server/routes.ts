import crypto from 'crypto';
import { Router } from 'express';
import {
  store,
  hashSecret,
  verifySecret,
  nowIso,
  todayIso,
  nextId,
  nextGLCode,
  nextSequenceNumber,
  persistStore,
} from './store.js';
import { toCents, roundCents } from './money.js';
import {
  getDbEngine,
  DB_PATH,
  BACKUP_DIR,
  createBackupNow,
  listBackups,
  resolveBackupPath,
  restoreBackupFile,
} from './db.js';
import {
  AuthedRequest,
  MODULES,
  ACTIONS,
  ROLES,
  SESSION_TTL_MS,
  MIN_PASSWORD_LENGTH,
  validatePasswordStrength,
  checkRecoveryLookupRateLimit,
  AuthError,
  sanitizeUser,
  getPermissions,
  hasPermission,
  setPermissions,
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
import * as exchangeRates from './models/exchangeRates.js';
import * as taxCodes from './models/taxCodes.js';
import * as financials from './models/financials.js';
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
import * as whatsapp from './whatsapp.js';
import * as credit from './models/credit.js';
import * as compliance from './models/compliance.js';
import * as journalEvidence from './models/journalEvidence.js';

export const apiRouter = Router();

function handleError(res: any, err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  const status = err instanceof AuthError ? err.status : 400;
  res.status(status).json({ error: msg });
}

function submitManualJournalRequest(
  input: accounting.JournalInput,
  userId: number,
  evidenceIds: number[] = []
) {
  const preview = accounting.preflightJournal(input);
  if (!preview.valid) throw new Error(preview.errors.join('\n'));

  const uniqueEvidenceIds = [...new Set(evidenceIds)];
  const evidence = uniqueEvidenceIds.map((id) => {
    const item = store.journal_evidence.find((row) => row.id === id);
    if (!item || item.uploaded_by !== userId || item.journal_entry_id !== null || item.approval_request_id !== null) {
      throw new Error('Each evidence file must be uploaded by you and not already attached.');
    }
    return item;
  });

  const draftId = nextId('journal_drafts');
  const request = compliance.createApprovalRequest({
    action: 'journal_entry',
    entity_type: 'Journal Entry',
    entity_id: draftId,
    entity_ref: `GJ-${String(draftId).padStart(6, '0')}`,
    amount: preview.base_debit_total,
    summary: input.description.trim(),
    requested_by: userId,
    payload: {
      kind: 'manual_journal',
      entry_date: input.entry_date,
      description: input.description.trim(),
      reference: input.reference || null,
      currency_code: input.currency_code || accounting.getBaseCurrencyCode(),
      exchange_rate: input.exchange_rate ?? 1,
      auto_reverse_date: input.auto_reverse_date || null,
      fx_revaluation_currency: input.fx_revaluation_currency || null,
      lines: input.lines.map((line) => ({
        account: line.account,
        debit: line.debit ?? 0,
        credit: line.credit ?? 0,
        memo: line.memo ?? null,
        location: line.location ?? null,
        cost_center_id: line.cost_center_id ?? null,
        tax_code_id: line.tax_code_id ?? null,
        dimensions: line.dimensions || {},
      })),
      evidence_ids: uniqueEvidenceIds,
    },
  });
  for (const item of evidence) item.approval_request_id = request.id;
  audit.logAudit({
    user_id: userId,
    module: 'Accounting',
    action: 'JOURNAL_SUBMITTED',
    entity_ref: request.entity_ref,
    summary: `Submitted manual journal for approval: ${input.description.trim()}`,
  });
  return request;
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

const PORTAL_SESSION_TTL_MS = 8 * 60 * 60 * 1000;

function setPortalCookie(req: any, res: any, token: string) {
  const secure = Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https');
  const parts = [
    `mf_portal_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(PORTAL_SESSION_TTL_MS / 1000)}`,
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) parts.push('Secure', 'Partitioned');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function getPortalClient(req: any): typeof store.clients[number] | null {
  const token = String(req.cookies?.mf_portal_session || req.headers.authorization?.replace(/^Bearer\s+/i, '') || '');
  const session = store.borrower_sessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    if (token) store.borrower_sessions.delete(token);
    return null;
  }
  return store.clients.find((client) => client.id === session.clientId && client.status !== 'Blacklisted') || null;
}

apiRouter.post('/portal/activate', (req, res) => {
  try {
    const clientNo = String(req.body?.client_no || '').trim();
    const identity = String(req.body?.identity || '').trim();
    const password = String(req.body?.password || '');
    if (!clientNo || !identity || password.length < 8) {
      res.status(400).json({ error: 'Client number, identity, and a password of at least 8 characters are required.' });
      return;
    }
    const client = store.clients.find((item) =>
      item.client_no.toLowerCase() === clientNo.toLowerCase() &&
      (item.national_id === identity || item.phone === identity)
    );
    if (!client) {
      res.status(401).json({ error: 'The client number and identity do not match.' });
      return;
    }
    if (store.borrower_accounts.some((account) => account.client_id === client.id)) {
      res.status(409).json({ error: 'This portal account is already activated. Sign in instead.' });
      return;
    }
    const { hash, salt } = hashSecret(password);
    store.borrower_accounts.push({
      id: nextId('borrower_accounts'),
      client_id: client.id,
      username: client.client_no,
      password_hash: hash,
      salt,
      active: 1,
      created_at: nowIso(),
      last_login: null,
    });
    persistStore();
    res.json({ ok: true, client_name: `${client.first_name} ${client.last_name}` });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/portal/login', (req, res) => {
  try {
    const username = String(req.body?.client_no || '').trim();
    const password = String(req.body?.password || '');
    const account = store.borrower_accounts.find((item) => item.active === 1 && item.username.toLowerCase() === username.toLowerCase());
    if (!account || !verifySecret(password, account.password_hash, account.salt)) {
      res.status(401).json({ error: 'Invalid client number or password.' });
      return;
    }
    const client = store.clients.find((item) => item.id === account.client_id);
    if (!client) {
      res.status(401).json({ error: 'Borrower record not found.' });
      return;
    }
    account.last_login = nowIso();
    const token = crypto.randomBytes(32).toString('hex');
    store.borrower_sessions.set(token, { clientId: client.id, expiresAt: Date.now() + PORTAL_SESSION_TTL_MS });
    setPortalCookie(req, res, token);
    res.json({
      token,
      client: {
        id: client.id,
        client_no: client.client_no,
        name: `${client.first_name} ${client.last_name}`,
        phone: client.phone,
      },
    });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/public/loan-options', (_req, res) => {
  res.json({
    products: settings.listLoanProducts(true),
    locations: settings.listLocations(true),
  });
});

apiRouter.post('/loan-applications/submit', (req, res) => {
  try {
    const body = req.body || {};
    const firstName = String(body.first_name || '').trim();
    const lastName = String(body.last_name || '').trim();
    const nationalId = String(body.national_id || '').trim();
    const phone = String(body.phone || '').trim();
    if (!firstName || !lastName || !nationalId || !phone) {
      res.status(400).json({ error: 'First name, surname, National ID, and phone number are required.' });
      return;
    }
    const requestedAmount = body._in_cents ? roundCents(body.requested_amount) : toCents(body.requested_amount);
    if (requestedAmount <= 0) throw new Error('Requested amount must be positive.');
    const termMonths = Math.max(1, Math.trunc(Number(body.term_months || 1)));
    const existingClient = store.clients.find((client) =>
      client.national_id === nationalId || (phone && client.phone === phone)
    );
    const applicationNo = nextSequenceNumber(store.loan_applications, 'application_no', 'APP', 6);
    const application = {
      id: nextId('loan_applications'),
      application_no: applicationNo,
      status: 'Submitted' as const,
      client_id: existingClient?.id || null,
      first_name: firstName,
      last_name: lastName,
      national_id: nationalId,
      gender: (['Male', 'Female', 'Other'].includes(String(body.gender)) ? body.gender : '') as 'Male' | 'Female' | 'Other' | '',
      phone,
      address: String(body.address || '').trim(),
      location: String(body.location || '').trim(),
      occupation: String(body.occupation || '').trim(),
      average_income: body._in_cents ? roundCents(body.average_income || 0) : toCents(body.average_income || 0),
      product_id: body.product_id ? Number(body.product_id) : null,
      requested_amount: requestedAmount,
      term_months: termMonths,
      repayment_frequency: ['weekly', 'biweekly', 'monthly'].includes(body.repayment_frequency) ? body.repayment_frequency : 'monthly',
      purpose: String(body.purpose || '').trim(),
      guarantor_name: String(body.guarantor_name || '').trim(),
      guarantor_phone: String(body.guarantor_phone || '').trim(),
      guarantor_national_id: String(body.guarantor_national_id || '').trim(),
      collateral: String(body.collateral || '').trim(),
      document_refs: Array.isArray(body.document_refs) ? body.document_refs.map((item: unknown) => String(item).trim()).filter(Boolean) : [],
      review_notes: '',
      reviewer_id: null,
      converted_loan_id: null,
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    store.loan_applications.push(application);
    persistStore();
    res.status(201).json({
      application_no: application.application_no,
      status: application.status,
      created_at: application.created_at,
    });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/loan-applications/lookup', (req, res) => {
  const applicationNo = String(req.query.application_no || '').trim();
  const phone = String(req.query.phone || '').trim();
  if (!applicationNo || !phone) {
    res.status(400).json({ error: 'Application number and phone number are required.' });
    return;
  }
  const application = store.loan_applications.find((item) =>
    item.application_no.toLowerCase() === applicationNo.toLowerCase() && item.phone === phone
  );
  if (!application) {
    res.status(404).json({ error: 'Application not found.' });
    return;
  }
  res.json({
    application_no: application.application_no,
    status: application.status,
    requested_amount: application.requested_amount,
    first_name: application.first_name,
    last_name: application.last_name,
    created_at: application.created_at,
    updated_at: application.updated_at,
  });
});

apiRouter.get('/loan-applications', requireAuth, requirePermission('Loans', 'view'), (_req, res) => {
  res.json(store.loan_applications.slice().sort((a, b) => b.id - a.id));
});

apiRouter.get('/loan-applications/:id/credit', requireAuth, requirePermission('Loans', 'view'), (req, res) => {
  try {
    const application = store.loan_applications.find((item) => item.id === Number(req.params.id));
    if (!application) throw new Error('Loan application not found.');
    const product = application.product_id
      ? store.loan_products.find((item) => item.id === application.product_id)
      : null;
    res.json(credit.analyzeCredit({
      client_id: application.client_id,
      national_id: application.national_id,
      phone: application.phone,
      average_income: application.average_income,
      requested_amount: application.requested_amount,
      term_months: application.term_months,
      interest_rate: product?.interest_rate || 0,
      repayment_frequency: application.repayment_frequency,
    }));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/loan-applications/:id/status', requireAuth, requirePermission('Loans', 'approve'), (req: AuthedRequest, res) => {
  try {
    const application = store.loan_applications.find((item) => item.id === Number(req.params.id));
    if (!application) throw new Error('Loan application not found.');
    const allowed = ['Submitted', 'Under Review', 'Needs Information', 'Approved', 'Declined'];
    const status = String(req.body?.status || '');
    if (!allowed.includes(status)) throw new Error('Invalid application status.');
    if (application.converted_loan_id) throw new Error('Converted applications cannot be changed.');
    application.status = status as typeof application.status;
    application.review_notes = String(req.body?.review_notes || application.review_notes).trim();
    application.reviewer_id = req.user!.id;
    application.updated_at = nowIso();
    persistStore();
    res.json(application);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/loan-applications/:id/convert', requireAuth, requirePermission('Loans', 'edit'), (req: AuthedRequest, res) => {
  try {
    const application = store.loan_applications.find((item) => item.id === Number(req.params.id));
    if (!application) throw new Error('Loan application not found.');
    if (application.converted_loan_id) throw new Error('Application has already been converted.');
    if (application.status === 'Declined') throw new Error('Declined applications cannot be converted.');

    let clientId = application.client_id;
    if (!clientId) {
      clientId = clients.createClient({
        first_name: application.first_name,
        last_name: application.last_name,
        national_id: application.national_id,
        gender: application.gender || null,
        phone: application.phone,
        address: application.address,
        location: application.location,
        occupation: application.occupation,
        average_income: application.average_income,
        guarantor: application.guarantor_name,
        guarantor_phone: application.guarantor_phone,
      }, req.user!.id);
      application.client_id = clientId;
    }
    const product = application.product_id ? store.loan_products.find((item) => item.id === application.product_id) : null;
    const loanId = loans.createLoan({
      client_id: clientId,
      product_id: product?.id ?? null,
      principal: application.requested_amount,
      interest_rate: product?.interest_rate ?? 0,
      interest_method: product?.interest_method ?? 'flat',
      rate_period: product?.rate_period ?? 'month',
      term_months: application.term_months,
      repayment_frequency: application.repayment_frequency,
      admin_fee: product?.admin_fee_pct ? Math.round(application.requested_amount * product.admin_fee_pct / 100) : 0,
      purpose: application.purpose,
      collateral: application.collateral,
    }, req.user!.id);
    application.converted_loan_id = loanId;
    application.status = 'Approved';
    application.reviewer_id = req.user!.id;
    application.updated_at = nowIso();
    persistStore();
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Loans',
      action: 'APPLICATION_CONVERTED',
      entity_ref: application.application_no,
      summary: `Converted application ${application.application_no} to pending loan ${loans.getLoan(loanId)?.loan_no || loanId}.`,
    });
    res.json({ application, loan_id: loanId, loan_no: loans.getLoan(loanId)?.loan_no || '' });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/portal/logout', (req, res) => {
  const token = String(req.cookies?.mf_portal_session || '');
  if (token) store.borrower_sessions.delete(token);
  const secure = isSecureRequest(req);
  const parts = [
    'mf_portal_session=',
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) parts.push('Secure', 'Partitioned');
  res.setHeader('Set-Cookie', parts.join('; '));
  res.json({ ok: true });
});

apiRouter.get('/portal/overview', (req, res) => {
  const client = getPortalClient(req);
  if (!client) {
    res.status(401).json({ error: 'Portal session expired. Please sign in again.' });
    return;
  }

  const clientLoans = store.loans
    .filter((loan) => loan.client_id === client.id)
    .sort((a, b) => b.id - a.id)
    .map((loan) => {
      const balance = loans.outstandingBalance(loan.id);
      const ledger = loans.loanStatementLedger(loan.id);
      const nextInstallment = store.repayment_schedule
        .filter((row) => row.loan_id === loan.id && row.status !== 'Paid')
        .sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
      return {
        id: loan.id,
        loan_no: loan.loan_no,
        status: loan.status,
        principal: loan.principal,
        outstanding: balance.total,
        disbursement_date: loan.disbursement_date,
        maturity_date: loan.maturity_date,
        next_due_date: nextInstallment?.due_date || null,
        next_due_amount: nextInstallment
          ? roundCents(nextInstallment.principal_due - nextInstallment.principal_paid +
              nextInstallment.interest_due - nextInstallment.interest_paid +
              nextInstallment.penalty_charged - nextInstallment.penalty_paid)
          : 0,
        repayments: loans.listRepayments({ loan_id: loan.id }).slice(0, 20),
        schedule: ledger.rows,
      };
    });

  const portalSavings = savings.listSavingsAccounts({ client_id: client.id }).map((account) => ({
    account_no: account.account_no,
    product_name: account.product_name,
    balance: account.balance,
    status: account.status,
    transactions: savings.listSavingsTransactions(account.id).slice(0, 20),
  }));
  const statement = reports.clientStatement(client.id, 'all');

  res.json({
    client: {
      client_no: client.client_no,
      name: `${client.first_name} ${client.last_name}`,
      phone: client.phone,
      location: client.location,
    },
    loans: clientLoans,
    savings: portalSavings,
    statement,
  });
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
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  try {
    checkRecoveryLookupRateLimit(ip);
    const { username } = req.body || {};
    const uname = String(username || '').trim();
    const q = uname ? getSecurityQuestion(uname) : null;
    if (!q) {
      res.status(404).json({
        error: 'Unable to look up a recovery question for this account. Verify the username or contact an administrator.',
      });
      return;
    }
    res.json({ question: q });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/auth/forgot-password/reset', (req, res) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const { username, answer, new_password } = req.body || {};
  const uname = String(username || '').trim();
  try {
    resetPasswordWithSecurityAnswer(uname, String(answer || ''), String(new_password || ''), ip);
    audit.logAudit({
      user_id: null,
      module: 'Auth',
      action: 'PASSWORD_RESET',
      entity_ref: uname || 'unknown',
      summary: `Password reset via security question for '${uname}' from ${ip}`,
    });
    res.json({ ok: true });
  } catch (err) {
    audit.logAudit({
      user_id: null,
      module: 'Auth',
      action: 'PASSWORD_RESET_FAILED',
      entity_ref: uname || 'unknown',
      summary: `Failed password recovery attempt for '${uname || 'blank'}' from ${ip}`,
    });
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

apiRouter.get('/communications/whatsapp/status', requireAuth, requireAdmin, (_req, res) => {
  res.json(whatsapp.getWhatsAppStatusSummary());
});

apiRouter.put('/communications/whatsapp/config', requireAuth, requireAdmin, (req, res) => {
  try {
    res.json(whatsapp.updateWhatsAppConfig(req.body || {}));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/communications/whatsapp/test', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  try {
    const phone = String(req.body?.recipient_phone || '').trim();
    if (!phone) throw new Error('Recipient phone number is required.');
    const result = await whatsapp.sendWhatsAppText(phone, 'Test message from Microfinance Manager. Your WhatsApp integration is working.');
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/company', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const details = req.body || {};
    const previousBaseCurrency = accounting.getBaseCurrencyCode();
    const baseCurrency = String(details.base_currency_code || accounting.getBaseCurrencyCode()).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(baseCurrency)) throw new Error('Functional currency must be a three-letter ISO code.');
    if (baseCurrency !== accounting.getBaseCurrencyCode() && store.journal_entries.length > 0) {
      throw new Error('Functional currency cannot be changed after GL journals exist; historical balances would no longer be comparable.');
    }
    settings.saveCompanyDetails({ ...details, base_currency_code: baseCurrency });
    if (baseCurrency !== previousBaseCurrency) {
      audit.logAudit({
        user_id: req.user!.id,
        module: 'Accounting',
        action: 'FUNCTIONAL_CURRENCY_CHANGED',
        entity_ref: baseCurrency,
        summary: `Changed functional currency from ${previousBaseCurrency} to ${baseCurrency}.`,
      });
    }
    persistStore();
    res.json(settings.getCompanyDetails());
  } catch (err) {
    handleError(res, err);
  }
});

// ---------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------

apiRouter.get('/compliance/policy', requireAuth, requireAdmin, (_req, res) => {
  res.json({
    enabled: store.company_details.maker_checker_enabled === 'true',
    threshold_cents: Number(store.company_details.maker_checker_threshold_cents || 500000),
  });
});

apiRouter.put('/compliance/policy', requireAuth, requireAdmin, (req, res) => {
  try {
    store.company_details.maker_checker_enabled = req.body?.enabled ? 'true' : 'false';
    const threshold = req.body?._in_cents
      ? roundCents(req.body.threshold_cents)
      : toCents(req.body.threshold_cents);
    store.company_details.maker_checker_threshold_cents = String(Math.max(0, threshold));
    persistStore();
    res.json({
      enabled: store.company_details.maker_checker_enabled === 'true',
      threshold_cents: Number(store.company_details.maker_checker_threshold_cents),
    });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/compliance/overview', requireAuth, requirePermission('Audit', 'view'), (_req, res) => {
  const alerts = compliance.scanComplianceAlerts();
  res.json({
    alerts,
    approval_requests: store.approval_requests
      .slice()
      .sort((a, b) => b.id - a.id)
      .map((request) => {
        const linkedJournal = store.journal_entries.find((entry) => entry.approval_request_id === request.id);
        const reversalTarget = request.action === 'journal_reversal'
          ? store.journal_entries.find((entry) => entry.id === Number(request.payload.entry_id))
          : undefined;
        const evidenceIds = Array.isArray(request.payload.evidence_ids) ? request.payload.evidence_ids : [];
        const evidence = evidenceIds
          .map(Number)
          .map((id) => store.journal_evidence.find((item) =>
            item.id === id && (
              item.approval_request_id === request.id ||
              (linkedJournal && item.journal_entry_id === linkedJournal.id)
            )
          ))
          .filter((item): item is NonNullable<typeof item> => Boolean(item))
          .map((item) => ({
            id: item.id,
            filename: item.filename,
            mime_type: item.mime_type,
            size_bytes: item.size_bytes,
          }));
        const originalEntry = reversalTarget ? {
          id: reversalTarget.id,
          entry_date: reversalTarget.entry_date,
          description: reversalTarget.description,
          reference: reversalTarget.reference,
          posting_group: reversalTarget.posting_group,
          lines: store.journal_lines
            .filter((line) => line.journal_entry_id === reversalTarget.id)
            .map((line) => {
              const account = store.accounts.find((item) => item.id === line.account_id);
              const center = store.cost_centers.find((item) => item.id === line.cost_center_id);
              return {
                account: account ? `${account.code} - ${account.name}` : String(line.account_id),
                location: line.location || reversalTarget.location || null,
                cost_center_name: center?.name || null,
                debit: line.debit,
                credit: line.credit,
                memo: line.memo,
              };
            }),
          evidence: store.journal_evidence
            .filter((item) => item.journal_entry_id === reversalTarget.id)
            .map((item) => ({
              id: item.id,
              filename: item.filename,
              mime_type: item.mime_type,
              size_bytes: item.size_bytes,
            })),
        } : null;
        const lines = Array.isArray(request.payload.lines)
          ? request.payload.lines.map((line) => {
              const account = store.accounts.find((item) => item.code === line.account);
              const center = store.cost_centers.find((item) => item.id === Number(line.cost_center_id));
              return {
                ...line,
                account_label: account ? `${account.code} - ${account.name}` : line.account,
                cost_center_name: center?.name || null,
              };
            })
          : request.payload.lines;
        return {
          ...request,
          requested_by_name: store.users.find((user) => user.id === request.requested_by)?.username || `User ${request.requested_by}`,
          payload: { ...request.payload, lines, original_entry: originalEntry },
          evidence,
        };
      }),
    open_alert_count: alerts.filter((alert) => alert.status === 'Open').length,
    pending_approval_count: store.approval_requests.filter((request) => request.status === 'Pending').length,
  });
});

apiRouter.post('/compliance/approval-requests', requireAuth, (req: AuthedRequest, res) => {
  try {
    const body = req.body || {};
    const allowed = ['loan_approval', 'loan_disbursement', 'bad_debt_writeoff', 'journal_entry', 'journal_reversal', 'application_conversion'];
    if (!allowed.includes(String(body.action))) throw new Error('Invalid approval action.');
    const request = compliance.createApprovalRequest({
      action: body.action,
      entity_type: String(body.entity_type || 'Record'),
      entity_id: Number(body.entity_id),
      entity_ref: String(body.entity_ref || ''),
      amount: body._in_cents ? roundCents(body.amount) : toCents(body.amount),
      summary: String(body.summary || ''),
      requested_by: req.user!.id,
      payload: body.payload || {},
    });
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Compliance',
      action: 'APPROVAL_REQUESTED',
      entity_ref: request.entity_ref,
      summary: `Requested maker-checker approval for ${request.action}.`,
    });
    persistStore();
    res.status(201).json(request);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/compliance/approval-requests/:id/decide', requireAuth, requirePermission('Audit', 'approve'), (req: AuthedRequest, res) => {
  try {
    const decision = req.body?.decision === 'Rejected' ? 'Rejected' : req.body?.decision === 'Approved' ? 'Approved' : null;
    if (!decision) throw new Error("Decision must be 'Approved' or 'Rejected'.");
    const pendingRequest = store.approval_requests.find((item) => item.id === Number(req.params.id));
    if (!pendingRequest) throw new Error('Approval request not found.');
    if (pendingRequest.status !== 'Pending') throw new Error('Approval request has already been decided.');

    if (decision === 'Approved' && pendingRequest.action === 'journal_entry') {
      if (pendingRequest.requested_by === req.user!.id) {
        throw new Error('Maker-checker rule: the requester cannot approve their own action.');
      }
      const payload = pendingRequest.payload;
      if (payload.kind !== 'manual_journal' || !Array.isArray(payload.lines)) {
        throw new Error('Journal approval payload is invalid.');
      }
      const lines = payload.lines as accounting.JournalLineInput[];
      const input: accounting.JournalInput = {
        entry_date: String(payload.entry_date || ''),
        description: String(payload.description || ''),
        reference: payload.reference ? String(payload.reference) : null,
        lines,
        currency_code: payload.currency_code ? String(payload.currency_code) : accounting.getBaseCurrencyCode(),
        exchange_rate: Number(payload.exchange_rate || 1),
        auto_reverse_date: payload.auto_reverse_date ? String(payload.auto_reverse_date) : null,
        fx_revaluation_currency: payload.fx_revaluation_currency ? String(payload.fx_revaluation_currency) : null,
      };
      const validation = accounting.preflightJournal(input);
      if (!validation.valid) throw new Error(`Journal failed approval preflight: ${validation.errors.join('\n')}`);
      const priorPosting = store.journal_entries.find((entry) => entry.approval_request_id === pendingRequest.id);
      if (!priorPosting) {
        const evidenceIds = Array.isArray(payload.evidence_ids) ? payload.evidence_ids.map(Number) : [];
        const attachedEvidence = evidenceIds.map((id) => {
          const item = store.journal_evidence.find((evidence) =>
            evidence.id === id && evidence.approval_request_id === pendingRequest.id
          );
          if (!item) throw new Error('An attached journal evidence file is missing.');
          return item;
        });
        const journalId = accounting.postApprovedManualJournal({
          ...input,
          created_by: pendingRequest.requested_by,
          approved_by: req.user!.id,
          approval_request_id: pendingRequest.id,
        });
        for (const item of attachedEvidence) {
          item.journal_entry_id = journalId;
          item.approval_request_id = null;
        }
      }
    } else if (decision === 'Approved' && pendingRequest.action === 'journal_reversal') {
      if (pendingRequest.requested_by === req.user!.id) {
        throw new Error('Maker-checker rule: the requester cannot approve their own action.');
      }
      const payload = pendingRequest.payload;
      const priorPosting = store.journal_entries.find((entry) => entry.approval_request_id === pendingRequest.id);
      if (!priorPosting) {
        accounting.reverseJournalEntry(Number(payload.entry_id), {
          entry_date: String(payload.entry_date || todayIso()),
          reason: String(payload.reason || ''),
          created_by: pendingRequest.requested_by,
          approved_by: req.user!.id,
          approval_request_id: pendingRequest.id,
        });
      }
    }

    const request = compliance.decideApprovalRequest(
      pendingRequest.id,
      decision,
      req.user!.id,
      String(req.body?.notes || '')
    );
    if (decision === 'Approved' && request.action === 'loan_approval') {
      loans.setApprovalStatus(request.entity_id, 'Approved', req.user!.id);
      const payload = request.payload || {};
      if (payload.disbursement_date) {
        const loan = loans.getLoan(request.entity_id);
        if (loan) {
          loans.disburseLoan({
            loan_id: request.entity_id,
            amount: loan.principal,
            disbursement_date: String(payload.disbursement_date),
            method: payload.method === 'Mobile Money' || payload.method === 'Cheque' || payload.method === 'Bank Transfer'
              ? payload.method
              : 'Cash',
            reference: payload.reference ? String(payload.reference) : null,
            user_id: req.user!.id,
          });
        }
      }
    }
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Compliance',
      action: decision === 'Approved' ? 'APPROVAL_GRANTED' : 'APPROVAL_REJECTED',
      entity_ref: request.entity_ref,
      summary: `${decision} maker-checker request ${request.id} for ${request.action}.`,
    });
    persistStore();
    res.json(request);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/compliance/alerts/:id/review', requireAuth, requirePermission('Audit', 'edit'), (req: AuthedRequest, res) => {
  try {
    const alert = store.compliance_alerts.find((item) => item.id === Number(req.params.id));
    if (!alert) throw new Error('Compliance alert not found.');
    const status = req.body?.status;
    if (!['Reviewed', 'Cleared'].includes(status)) throw new Error("Status must be 'Reviewed' or 'Cleared'.");
    alert.status = status;
    alert.reviewed_by = req.user!.id;
    alert.reviewed_at = nowIso();
    alert.review_notes = String(req.body?.notes || '').trim() || null;
    persistStore();
    res.json(alert);
  } catch (err) {
    handleError(res, err);
  }
});
apiRouter.get('/communications', requireAuth, requirePermission('Loans', 'view'), (_req, res) => {
  const messages = store.communication_messages
    .slice()
    .sort((a, b) => b.id - a.id)
    .map((message) => {
      const client = message.client_id ? store.clients.find((item) => item.id === message.client_id) : null;
      const loan = message.loan_id ? store.loans.find((item) => item.id === message.loan_id) : null;
      return {
        ...message,
        client_name: client ? `${client.first_name} ${client.last_name}` : '',
        loan_no: loan?.loan_no || '',
      };
    });
  res.json({
    messages,
    whatsapp_status: whatsapp.getWhatsAppStatusSummary(),
  });
});

apiRouter.post('/communications/send', requireAuth, requirePermission('Loans', 'edit'), async (req: AuthedRequest, res) => {
  try {
    const body = req.body || {};
    const channel = body.channel === 'SMS' ? 'SMS' : 'WhatsApp';
    const clientId = body.client_id ? Number(body.client_id) : null;
    const loanId = body.loan_id ? Number(body.loan_id) : null;
    const client = clientId ? store.clients.find((item) => item.id === clientId) : null;
    const loan = loanId ? store.loans.find((item) => item.id === loanId) : null;
    const phone = String(body.recipient_phone || client?.phone || '').trim();
    if (!phone) throw new Error('A recipient phone number is required.');
    const bodyText = String(body.body || '').trim();
    if (!bodyText) throw new Error('Message body is required.');

    const message = {
      id: nextId('communication_messages'),
      channel: channel as 'SMS' | 'WhatsApp',
      recipient_phone: phone,
      client_id: client?.id || null,
      loan_id: loan?.id || null,
      template_key: String(body.template_key || 'custom'),
      body: bodyText,
      status: 'Queued' as 'Queued' | 'Sent' | 'Failed',
      provider_message_id: null as string | null,
      error: null as string | null,
      created_by: req.user!.id,
      created_at: nowIso(),
      sent_at: null as string | null,
    };
    store.communication_messages.push(message);

    if (channel === 'WhatsApp') {
      try {
        const result = await whatsapp.sendWhatsAppText(phone, bodyText);
        message.status = 'Sent';
        message.provider_message_id = result.messageId || null;
        message.sent_at = nowIso();
      } catch (err) {
        message.status = 'Failed';
        message.error = err instanceof Error ? err.message : String(err);
      }
    } else {
      message.status = 'Failed';
      message.error = 'SMS provider is not configured. Use WhatsApp or configure an SMS provider.';
    }
    persistStore();
    if (message.status === 'Failed') {
      res.status(502).json({ ...message, error: message.error });
      return;
    }
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Communications',
      action: 'MESSAGE_SENT',
      entity_ref: client?.client_no || phone,
      summary: `Sent ${channel} message to ${phone}.`,
    });
    res.json(message);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
  try {
    const today = req.query.as_of ? String(req.query.as_of) : todayIso();
    const pendingApprovals = store.loans.filter((loan) => loan.approval_status === 'Pending').length;
    const arrears = reports.arrearsReport(today);
    const dueToday = reports.expectedCollectionsReport(today).rows.filter((item) => item.oldest_due_date === today);
    const items: Array<{
      id: string;
      severity: 'critical' | 'warning' | 'info';
      title: string;
      detail: string;
      page: string;
      tab?: string;
    }> = [];

    if (pendingApprovals > 0) {
      items.push({
        id: 'pending-approvals',
        severity: 'warning',
        title: `${pendingApprovals} loan${pendingApprovals === 1 ? '' : 's'} awaiting approval`,
        detail: 'Review applications before disbursement.',
        page: 'loans',
        tab: 'approvals',
      });
    }
    if (arrears.length > 0) {
      const overdueTotal = arrears.reduce((sum, item) => sum + item.amount_overdue, 0);
      items.push({
        id: 'arrears',
        severity: 'critical',
        title: `${arrears.length} overdue account${arrears.length === 1 ? '' : 's'}`,
        detail: `${fmtCents(overdueTotal)} outstanding in arrears.`,
        page: 'collections',
      });
    }
    if (dueToday.length > 0) {
      const dueTotal = dueToday.reduce((sum, item) => sum + item.amount, 0);
      items.push({
        id: 'due-today',
        severity: 'info',
        title: `${dueToday.length} collection${dueToday.length === 1 ? '' : 's'} due today`,
        detail: `${fmtCents(dueTotal)} expected from scheduled installments.`,
        page: 'collections',
      });
    }

    res.json({ items, unread: items.length });
  } catch (err) {
    handleError(res, err);
  }
});

function fmtCents(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

apiRouter.get('/collections', requireAuth, (req, res) => {
  try {
    const asOf = req.query.as_of ? String(req.query.as_of) : undefined;
    const arrears = reports.arrearsReport(asOf);
    const dueReport = reports.expectedCollectionsReport(asOf);
    const due = dueReport.rows;
    res.json({
      as_of: asOf || todayIso(),
      arrears,
      due,
      activities: store.audit_logs
        .filter((entry) => entry.module === 'Collections')
        .slice()
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 100),
    });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/collections/:loanId/activity', requireAuth, requirePermission('Loans', 'edit'), (req: AuthedRequest, res) => {
  try {
    const loanId = Number(req.params.loanId);
    const loan = store.loans.find((item) => item.id === loanId);
    if (!loan) throw new Error('Loan not found.');

    const activity = String(req.body?.activity || '').trim();
    const allowed = ['Call', 'SMS', 'Visit', 'Promise to Pay', 'Note'];
    if (!allowed.includes(activity)) throw new Error('Invalid collection activity.');
    const note = String(req.body?.note || '').trim();
    const promiseDate = String(req.body?.promise_date || '').trim();
    if (activity === 'Promise to Pay' && !promiseDate) {
      throw new Error('Promise date is required.');
    }

    const client = store.clients.find((item) => item.id === loan.client_id);
    const summary = [
      `${activity} for ${loan.loan_no}`,
      client ? `(${client.first_name} ${client.last_name})` : '',
      activity === 'Promise to Pay' ? `- promise date ${promiseDate}` : '',
      note ? `- ${note}` : '',
    ].filter(Boolean).join(' ');

    audit.logAudit({
      user_id: req.user!.id,
      module: 'Collections',
      action: activity.toUpperCase().replace(/\s+/g, '_'),
      entity_ref: loan.loan_no,
      summary,
    });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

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
  const q = String(req.query.q || '').trim().toLowerCase();
  if (!q) return res.json({ items: [] });

  const items: Array<{ type: string; id: number; title: string; subtitle: string; nav: string }> = [];
  const clientMap = new Map(store.clients.map((c) => [c.id, c]));

  if (hasPermission(req.user, 'Clients', 'view')) {
    for (const c of store.clients) {
      const hay = `${c.client_no} ${c.first_name} ${c.last_name} ${c.national_id || ''} ${c.phone || ''}`.toLowerCase();
      if (hay.includes(q)) {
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
      const hay = `${l.loan_no} ${c ? `${c.first_name} ${c.last_name}` : ''} ${l.purpose || ''}`.toLowerCase();
      if (hay.includes(q)) {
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
      const hay = `${s.account_no} ${c ? `${c.first_name} ${c.last_name}` : ''}`.toLowerCase();
      if (hay.includes(q)) {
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
      const hay = `${a.asset_no} ${a.name} ${a.category} ${a.serial_no || ''}`.toLowerCase();
      if (hay.includes(q)) {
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
      const hay = `${e.employee_no} ${e.first_name} ${e.last_name} ${e.job_title || ''} ${e.department || ''}`.toLowerCase();
      if (hay.includes(q)) {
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

apiRouter.get('/clients/:id/behavior', requireAuth, requirePermission('Clients', 'view'), (req, res) => {
  res.json(clients.clientPaymentBehavior(Number(req.params.id)));
});

apiRouter.get('/clients/:id/credit', requireAuth, requirePermission('Clients', 'view'), (req, res) => {
  try {
    const client = clients.getClient(Number(req.params.id));
    if (!client) throw new Error('Client not found.');
    res.json(credit.analyzeCredit({
      client_id: client.id,
      national_id: client.national_id || '',
      phone: client.phone || '',
      average_income: client.average_income || 0,
      requested_amount: 0,
      term_months: 1,
    }));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/clients/:id/statement', requireAuth, requirePermission('Clients', 'view'), (req, res) => {
  try {
    const status = req.query.status ? String(req.query.status) : 'all';
    res.json(reports.clientStatement(Number(req.params.id), status));
  } catch (err) {
    handleError(res, err);
  }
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
    const loanForGate = loans.getLoan(loanId);
    if (action === 'Approved' && loanForGate && compliance.isHighValueAction('loan_approval', loanForGate.principal)) {
      const request = compliance.createApprovalRequest({
        action: 'loan_approval',
        entity_type: 'Loan',
        entity_id: loanId,
        entity_ref: loanForGate.loan_no,
        amount: loanForGate.principal,
        summary: `Approve loan ${loanForGate.loan_no} for ${(loanForGate.principal / 100).toFixed(2)}.`,
        requested_by: req.user!.id,
        payload: { disbursement_date: disbursement_date || null, method: method || 'Cash', reference: reference || null },
      });
      persistStore();
      res.status(202).json({ pending_approval: true, approval_request: request });
      return;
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
    const exact = req.query.exact === '1' || req.query.exact === 'true';
    const loanIds = req.query.ids
      ? String(req.query.ids)
          .split(',')
          .map((x) => Number(x.trim()))
          .filter((n) => Number.isFinite(n) && n > 0)
      : undefined;
    res.json(reports.consolidatedLoanStatement(Number(req.params.id), { exact, loanIds }));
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

apiRouter.get('/payment-links', requireAuth, requirePermission('Loans', 'view'), (_req, res) => {
  const links = store.payment_links
    .slice()
    .sort((a, b) => b.id - a.id)
    .map((link) => {
      const loan = loans.getLoan(link.loan_id);
      const client = loan ? store.clients.find((item) => item.id === loan.client_id) : null;
      return {
        ...link,
        loan_no: loan?.loan_no || '',
        client_name: client ? `${client.first_name} ${client.last_name}` : '',
      };
    });
  res.json(links);
});

apiRouter.post('/payment-links', requireAuth, requirePermission('Loans', 'edit'), (req: AuthedRequest, res) => {
  try {
    const body = req.body || {};
    const loan = loans.getLoan(Number(body.loan_id));
    if (!loan) throw new Error('Loan not found.');
    const amount = body._in_cents ? roundCents(body.amount) : toCents(body.amount);
    if (amount <= 0) throw new Error('Amount must be positive.');
    const expiresAt = String(body.expires_at || '').trim();
    if (!expiresAt) throw new Error('Payment link expiry date is required.');

    const reference = nextSequenceNumber(store.payment_links, 'reference', 'PAY');
    const link = {
      id: nextId('payment_links'),
      loan_id: loan.id,
      amount,
      reference,
      status: 'Active' as const,
      expires_at: expiresAt,
      created_by: req.user!.id,
      created_at: nowIso(),
      paid_at: null,
      statement_line_id: null,
    };
    store.payment_links.push(link);
    persistStore();
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Loans',
      action: 'PAYMENT_LINK_CREATED',
      entity_ref: loan.loan_no,
      summary: `Created payment link ${reference} for ${(amount / 100).toFixed(2)}.`,
    });
    res.json({ ...link, loan_no: loan.loan_no, payment_url: `/pay/${encodeURIComponent(reference)}` });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/payment-links/:id/cancel', requireAuth, requirePermission('Loans', 'edit'), (req: AuthedRequest, res) => {
  try {
    const link = store.payment_links.find((item) => item.id === Number(req.params.id));
    if (!link) throw new Error('Payment link not found.');
    if (link.status !== 'Active') throw new Error(`Payment link is already ${link.status.toLowerCase()}.`);
    link.status = 'Cancelled';
    persistStore();
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Loans',
      action: 'PAYMENT_LINK_CANCELLED',
      entity_ref: link.reference,
      summary: `Cancelled payment link ${link.reference}.`,
    });
    res.json(link);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/pay/:reference', (req, res) => {
  const reference = String(req.params.reference || '').trim();
  const link = store.payment_links.find((item) => item.reference === reference);
  if (!link) {
    res.status(404).json({ error: 'Payment link not found.' });
    return;
  }
  if (link.status === 'Active' && link.expires_at < todayIso()) {
    link.status = 'Expired';
  }
  const loan = loans.getLoan(link.loan_id);
  const client = loan ? store.clients.find((item) => item.id === loan.client_id) : null;
  res.json({
    reference: link.reference,
    status: link.status,
    amount: link.amount,
    expires_at: link.expires_at,
    loan_no: loan?.loan_no || '',
    client_name: client ? `${client.first_name} ${client.last_name}` : '',
  });
});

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


apiRouter.put('/reports/ifrs9_ecl/config', requireAuth, requirePermission('Accounting', 'edit'), (req: AuthedRequest, res) => {
  try {
    const updated = reports.updateIfrs9Config(req.body || {});
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'IFRS9_CONFIG_UPDATE',
      entity_ref: 'IFRS9',
      summary: 'Updated IFRS 9 ECL PD/LGD thresholds',
    });
    res.json(updated);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/reports/ifrs9_ecl/post-provision', requireAuth, requirePermission('Accounting', 'edit'), (req: AuthedRequest, res) => {
  try {
    const monthKey = req.body?.month ? String(req.body.month) : undefined;
    const today = new Date().toISOString().slice(0, 10);
    let asOf = req.body?.as_of ? String(req.body.as_of) : today;
    if (monthKey) {
      const mEnd = reports.monthEndIso(monthKey);
      asOf = mEnd > today ? today : mEnd;
    }
    const report = reports.ifrs9EclReport(asOf);
    const intResult = accounting.postMonthlyInterestAccrual(asOf, report.accrued_interest, req.user!.id, monthKey);
    const result = accounting.postIfrs9ProvisionAdjustment(asOf, report.totals.ecl_allowance, req.user!.id, monthKey);
    if (intResult.posted || result.posted) {
      audit.logAudit({
        user_id: req.user!.id,
        module: 'Accounting',
        action: 'IFRS9_ECL_POST',
        entity_ref: `IFRS9-${monthKey || asOf}`,
        summary: `Posted IFRS 9 monthly accrual (${intResult.new_accrued}) & ECL allowance (${result.new_allowance}) as of ${asOf}`,
      });
    }
    res.json({ ...result, interest_accrual: intResult, report: reports.ifrs9EclReport(asOf) });
  } catch (err) {
    handleError(res, err);
  }
});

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
      case 'ifrs9_ecl':
        return res.json(reports.ifrs9EclReport(asOf));
      case 'maturity_profile':
        return res.json(reports.maturityProfileReport(asOf));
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

apiRouter.get('/accounting/cost-centers', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  res.json(accounting.listCostCenters(req.query.active_only === 'true'));
});

apiRouter.get('/accounting/dimensions', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  res.json(store.dimensions
    .filter((dimension) => req.query.active_only !== 'true' || dimension.active === 1)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name)));
});

apiRouter.get('/accounting/periods', requireAuth, requirePermission('Accounting', 'view'), (_req, res) => {
  res.json(accounting.listAccountingPeriods());
});

apiRouter.post('/accounting/periods', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const period = accounting.createAccountingPeriod({
      name: String(req.body?.name || ''),
      start_date: String(req.body?.start_date || ''),
      end_date: String(req.body?.end_date || ''),
    });
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'ACCOUNTING_PERIOD_CREATED',
      entity_ref: period.name,
      summary: `Created accounting period ${period.name} (${period.start_date} to ${period.end_date}).`,
    });
    persistStore();
    res.status(201).json(period);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/accounting/periods/:id/close', requireAuth, requirePermission('Accounting', 'approve'), (req: AuthedRequest, res) => {
  try {
    const period = accounting.setAccountingPeriodStatus(Number(req.params.id), 'Closed', req.user!.id);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'ACCOUNTING_PERIOD_CLOSED',
      entity_ref: period.name,
      summary: `Closed accounting period ${period.name}.`,
    });
    persistStore();
    res.json(period);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/accounting/periods/:id/reopen', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const period = accounting.setAccountingPeriodStatus(Number(req.params.id), 'Open', req.user!.id);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'ACCOUNTING_PERIOD_REOPENED',
      entity_ref: period.name,
      summary: `Reopened accounting period ${period.name}.`,
    });
    persistStore();
    res.json(period);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/accounting/settings', requireAuth, requirePermission('Accounting', 'view'), (_req, res) => {
  res.json(accounting.getAccountingSettings());
});

apiRouter.put('/accounting/settings', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const { previous_base_currency, settings: updated } = accounting.updateAccountingSettings({
      base_currency_code: b.base_currency_code,
      currency_symbol: b.currency_symbol,
      fx_rate_display_mode: b.fx_rate_display_mode,
      require_treasury_rate: b.require_treasury_rate,
    });
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: updated.base_currency_code !== previous_base_currency ? 'REPORTING_CURRENCY_CHANGED' : 'ACCOUNTING_SETTINGS_UPDATED',
      entity_ref: updated.base_currency_code,
      summary: updated.base_currency_code !== previous_base_currency
        ? `Changed reporting currency from ${previous_base_currency} to ${updated.base_currency_code} (symbol: ${updated.currency_symbol}).`
        : `Updated accounting settings (currency: ${updated.base_currency_code}, FX mode: ${updated.fx_rate_display_mode}, require Treasury rate: ${updated.require_treasury_rate}).`,
    });
    persistStore();
    res.json(updated);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/accounting/exchange-rates', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  res.json(exchangeRates.listExchangeRates({
    rate_date: req.query.rate_date ? String(req.query.rate_date) : undefined,
    base_currency: req.query.base_currency ? String(req.query.base_currency) : undefined,
    transaction_currency: req.query.transaction_currency ? String(req.query.transaction_currency) : undefined,
  }));
});

apiRouter.post('/accounting/exchange-rates/lookup', requireAuth, requirePermission('Accounting', 'view'), async (req, res) => {
  try {
    const rate = await exchangeRates.lookupRbzRate(
      String(req.body?.rate_date || ''),
      accounting.getBaseCurrencyCode(),
      String(req.body?.transaction_currency || '').trim().toUpperCase()
    );
    if (!rate.cached || rate.source !== 'Base currency') persistStore();
    res.json(rate);
  } catch (err: any) {
    res.status(503).json({
      error: err instanceof Error ? err.message : String(err),
      blocked: Boolean(err?.blocked),
      source_url: exchangeRates.RBZ_EXCHANGE_RATE_URL,
      nearest_rate: err?.nearest_rate || null,
    });
  }
});

apiRouter.post('/accounting/exchange-rates', requireAuth, requirePermission('Accounting', 'edit'), (req: AuthedRequest, res) => {
  try {
    const rate = exchangeRates.saveRbzRate({
      rate_date: String(req.body?.rate_date || ''),
      base_currency: accounting.getBaseCurrencyCode(),
      transaction_currency: String(req.body?.transaction_currency || ''),
      rate: Number(req.body?.rate),
      source: req.body?.source === 'RBZ' ? 'RBZ' : 'RBZ manual',
      recorded_by: req.user!.id,
    });
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'RBZ_RATE_RECORDED',
      entity_ref: `${rate.rate_date}-${rate.transaction_currency}`,
      summary: `Recorded RBZ rate ${rate.rate} ${rate.base_currency}/${rate.transaction_currency} into Treasury.`,
    });
    persistStore();
    res.status(201).json(rate);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/accounting/exchange-rates/:id', requireAuth, requirePermission('Accounting', 'delete'), (req: AuthedRequest, res) => {
  try {
    const deleted = exchangeRates.deleteExchangeRate(Number(req.params.id));
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'RBZ_RATE_DELETED',
      entity_ref: `${deleted.rate_date}-${deleted.transaction_currency}`,
      summary: `Deleted unused exchange rate ${deleted.rate} ${deleted.base_currency}/${deleted.transaction_currency}.`,
    });
    persistStore();
    res.json({ ok: true, deleted });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/treasury/exchange-rates', requireAuth, requirePermission('Treasury', 'view'), (req, res) => {
  res.json({
    base_currency: accounting.getBaseCurrencyCode(),
    rates: exchangeRates.listExchangeRates({
      rate_date: req.query.rate_date ? String(req.query.rate_date) : undefined,
      transaction_currency: req.query.transaction_currency ? String(req.query.transaction_currency) : undefined,
    }),
  });
});

apiRouter.post('/treasury/exchange-rates/lookup', requireAuth, requirePermission('Treasury', 'view'), async (req, res) => {
  try {
    const rate = await exchangeRates.lookupRbzRate(
      String(req.body?.rate_date || ''),
      accounting.getBaseCurrencyCode(),
      String(req.body?.transaction_currency || '').trim().toUpperCase()
    );
    if (!rate.cached || rate.source !== 'Base currency') persistStore();
    res.json(rate);
  } catch (err: any) {
    res.status(503).json({
      error: err instanceof Error ? err.message : String(err),
      blocked: Boolean(err?.blocked),
      source_url: exchangeRates.RBZ_EXCHANGE_RATE_URL,
      nearest_rate: err?.nearest_rate || null,
    });
  }
});

apiRouter.post('/treasury/exchange-rates', requireAuth, requirePermission('Treasury', 'edit'), (req: AuthedRequest, res) => {
  try {
    const rate = exchangeRates.saveRbzRate({
      rate_date: String(req.body?.rate_date || ''),
      base_currency: accounting.getBaseCurrencyCode(),
      transaction_currency: String(req.body?.transaction_currency || ''),
      rate: Number(req.body?.rate),
      source: req.body?.source === 'RBZ' ? 'RBZ' : 'RBZ manual',
      recorded_by: req.user!.id,
    });
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Treasury',
      action: 'RBZ_RATE_RECORDED',
      entity_ref: `${rate.rate_date}-${rate.transaction_currency}`,
      summary: `Recorded RBZ rate ${rate.rate} ${rate.base_currency}/${rate.transaction_currency}.`,
    });
    persistStore();
    res.status(201).json(rate);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/treasury/exchange-rates/:id', requireAuth, requirePermission('Treasury', 'delete'), (req: AuthedRequest, res) => {
  try {
    const deleted = exchangeRates.deleteExchangeRate(Number(req.params.id));
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Treasury',
      action: 'RBZ_RATE_DELETED',
      entity_ref: `${deleted.rate_date}-${deleted.transaction_currency}`,
      summary: `Deleted unused exchange rate ${deleted.rate} ${deleted.base_currency}/${deleted.transaction_currency}.`,
    });
    persistStore();
    res.json({ ok: true, deleted });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/accounting/tax-codes', requireAuth, requirePermission('Accounting', 'view'), (req, res) => {
  res.json(taxCodes.listTaxCodes(req.query.include_inactive === 'true'));
});

apiRouter.post('/accounting/tax-codes', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const taxCode = taxCodes.createTaxCode({
      code: String(req.body?.code || ''),
      name: String(req.body?.name || ''),
      rate_percent: Number(req.body?.rate_percent),
      direction: String(req.body?.direction || ''),
      tax_account_code: String(req.body?.tax_account_code || ''),
    });
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'TAX_CODE_CREATED',
      entity_ref: taxCode.code,
      summary: `Created ${taxCode.direction} tax code ${taxCode.code} at ${taxCode.rate_percent}%.`,
    });
    persistStore();
    res.status(201).json(taxCode);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/accounting/tax-codes/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const taxCode = taxCodes.setTaxCodeStatus(Number(req.params.id), Boolean(req.body?.active));
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: taxCode.active ? 'TAX_CODE_ACTIVATED' : 'TAX_CODE_DEACTIVATED',
      entity_ref: taxCode.code,
      summary: `${taxCode.active ? 'Activated' : 'Deactivated'} tax code ${taxCode.code}.`,
    });
    persistStore();
    res.json(taxCode);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/accounting/cost-centers', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const center = accounting.createCostCenter(String(req.body?.name || ''));
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'COST_CENTER_CREATED',
      entity_ref: String(center.id),
      summary: `Created cost center ${center.name}.`,
    });
    persistStore();
    res.status(201).json(center);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/accounting/cost-centers/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const updates: { name?: string; active?: boolean } = {};
    if (req.body?.name !== undefined) updates.name = String(req.body.name);
    if (req.body?.active !== undefined) updates.active = Boolean(req.body.active);
    const center = accounting.updateCostCenter(Number(req.params.id), updates);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'COST_CENTER_UPDATED',
      entity_ref: String(center.id),
      summary: `Updated cost center ${center.name}.`,
    });
    persistStore();
    res.json(center);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/accounting/cost-centers/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const center = store.cost_centers.find((item) => item.id === Number(req.params.id));
    if (!center) throw new Error('Cost center not found.');
    accounting.deleteCostCenter(center.id);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'COST_CENTER_DELETED',
      entity_ref: String(center.id),
      summary: `Deleted cost center ${center.name}.`,
    });
    persistStore();
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/accounting/accounts/next-code', requireAuth, (req, res) => {
  try {
    const type = accounting.ACCOUNT_TYPES.find((candidate) => candidate === String(req.query.type));
    if (!type) throw new Error(`Type must be one of: ${accounting.ACCOUNT_TYPES.join(', ')}.`);
    res.json({ code: nextGLCode(type) });
  } catch (err) {
    handleError(res, err);
  }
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

apiRouter.post('/accounting/accounts', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const id = accounting.createAccount(
      b.code,
      b.name,
      b.type,
      Boolean(b.is_control),
      null,
      b.fx_revaluation_treatment || 'exclude'
    );
    const account = accounting.getAccount(id);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'GL_ACCOUNT_CREATED',
      entity_ref: account?.code || String(id),
      summary: `Created GL account ${account?.code || id} - ${account?.name || ''}.`,
    });
    persistStore();
    res.status(201).json(account);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/accounting/accounts/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    accounting.updateAccount(Number(req.params.id), req.body || {});
    const account = accounting.getAccount(Number(req.params.id));
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'GL_ACCOUNT_UPDATED',
      entity_ref: account?.code || String(req.params.id),
      summary: `Updated GL account ${account?.code || String(req.params.id)}; FX treatment is ${account?.fx_revaluation_treatment || 'excluded'}.`,
    });
    persistStore();
    res.json(account);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/accounting/accounts/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  try {
    const account = accounting.getAccount(Number(req.params.id));
    accounting.deleteAccount(Number(req.params.id));
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'GL_ACCOUNT_DELETED',
      entity_ref: account?.code || String(req.params.id),
      summary: `Deleted GL account ${account?.code || String(req.params.id)}.`,
    });
    persistStore();
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/accounting/evidence', requireAuth, requirePermission('Accounting', 'edit'), (req: AuthedRequest, res) => {
  try {
    const evidence = journalEvidence.uploadJournalEvidence({
      filename: String(req.body?.filename || ''),
      base64: String(req.body?.base64 || ''),
      uploadedBy: req.user!.id,
    });
    persistStore();
    res.status(201).json(evidence);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/accounting/evidence/:id', requireAuth, requirePermission('Accounting', 'edit'), (req: AuthedRequest, res) => {
  try {
    journalEvidence.deleteUnlinkedJournalEvidence(Number(req.params.id), req.user!.id);
    persistStore();
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/accounting/evidence/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    const { evidence, path: filePath } = journalEvidence.getJournalEvidenceFile(Number(req.params.id));
    const request = evidence.approval_request_id === null
      ? undefined
      : store.approval_requests.find((item) => item.id === evidence.approval_request_id);
    const canView = hasPermission(req.user, 'Accounting', 'view') ||
      hasPermission(req.user, 'Audit', 'view') ||
      hasPermission(req.user, 'Audit', 'approve');
    const canViewPending = request?.requested_by === req.user!.id || canView;
    if ((!evidence.journal_entry_id && !canViewPending && evidence.uploaded_by !== req.user!.id) ||
      (evidence.journal_entry_id !== null && !canView)) {
      res.status(403).json({ error: 'Permission denied: journal evidence.' });
      return;
    }
    res.setHeader('Content-Type', evidence.mime_type);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(evidence.filename)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(filePath);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/accounting/quick-posting', requireAuth, requirePermission('Accounting', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const amount = b._in_cents ? roundCents(b.amount) : toCents(b.amount);
    const lines = accounting.buildQuickJournalLines({
      account: b.account,
      amount,
      direction: b.direction,
      offset_account: b.offset_account || '1000',
      location: b.location || null,
    });
    const request = submitManualJournalRequest({
      entry_date: String(b.entry_date || ''),
      description: String(b.description || ''),
      reference: b.reference ? String(b.reference) : `QP-${Date.now().toString(36).toUpperCase()}`,
      lines,
    }, req.user!.id);
    persistStore();
    res.status(202).json({ pending_approval: true, approval_request: request });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/accounting/journal-entry/preview', requireAuth, requirePermission('Accounting', 'edit'), (req, res) => {
  try {
    const b = req.body || {};
    const lines = (Array.isArray(b.lines) ? b.lines : []).map((line: any) => ({
      account: line.account,
      debit: b._in_cents ? roundCents(line.debit || 0) : toCents(line.debit || 0),
      credit: b._in_cents ? roundCents(line.credit || 0) : toCents(line.credit || 0),
      memo: line.memo || null,
      location: line.location || null,
      cost_center_id: line.cost_center_id ? Number(line.cost_center_id) : null,
      tax_code_id: line.tax_code_id ? Number(line.tax_code_id) : null,
      dimensions: line.dimensions && typeof line.dimensions === 'object' ? line.dimensions : {},
    }));
    res.json(accounting.preflightJournal({
      entry_date: String(b.entry_date || ''),
      description: String(b.description || ''),
      reference: b.reference ? String(b.reference) : null,
      lines,
      currency_code: b.currency_code ? String(b.currency_code) : accounting.getBaseCurrencyCode(),
      exchange_rate: b.exchange_rate == null ? 1 : Number(b.exchange_rate),
      auto_reverse_date: b.auto_reverse_date ? String(b.auto_reverse_date) : null,
    }));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/accounting/journal-entry', requireAuth, requirePermission('Accounting', 'edit'), (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const lines = (Array.isArray(b.lines) ? b.lines : []).map((l: any) => ({
      account: l.account,
      debit: b._in_cents ? roundCents(l.debit || 0) : toCents(l.debit || 0),
      credit: b._in_cents ? roundCents(l.credit || 0) : toCents(l.credit || 0),
      memo: l.memo || null,
      location: l.location || null,
      cost_center_id: l.cost_center_id ? Number(l.cost_center_id) : null,
      tax_code_id: l.tax_code_id ? Number(l.tax_code_id) : null,
      dimensions: l.dimensions && typeof l.dimensions === 'object' ? l.dimensions : {},
    }));
    const currencyCode = b.currency_code ? String(b.currency_code).trim().toUpperCase() : accounting.getBaseCurrencyCode();
    const baseCurrency = accounting.getBaseCurrencyCode();
    const exchangeRate = b.exchange_rate == null ? 1 : Number(b.exchange_rate);
    if (currencyCode !== baseCurrency && accounting.getAccountingSettings().require_treasury_rate) {
      const stored = store.exchange_rates.some((rate) =>
        rate.rate_date === String(b.entry_date || '') &&
        rate.base_currency === baseCurrency &&
        rate.transaction_currency === currencyCode &&
        Math.abs(Number(rate.rate) - exchangeRate) <= 1e-8
      );
      if (!stored) {
        throw new Error(`Daily RBZ rate for ${baseCurrency}/${currencyCode} on ${String(b.entry_date || '')} must be stored in Treasury before posting. Click "+ Record Rate" in the GL Workbench to store it.`);
      }
    }
    const request = submitManualJournalRequest({
      entry_date: b.entry_date,
      description: b.description,
      lines,
      reference: b.reference || null,
      currency_code: currencyCode,
      exchange_rate: exchangeRate,
      auto_reverse_date: b.auto_reverse_date ? String(b.auto_reverse_date) : null,
    }, req.user!.id, Array.isArray(b.evidence_ids) ? b.evidence_ids.map(Number) : []);
    persistStore();
    res.status(202).json({ pending_approval: true, approval_request: request });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/accounting/journal-batch', requireAuth, requirePermission('Accounting', 'edit'), (req: AuthedRequest, res) => {
  const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
  const evidenceIds = Array.isArray(req.body?.evidence_ids) ? req.body.evidence_ids.map(Number) : [];
  if (entries.length < 1 || entries.length > 100) {
    res.status(400).json({ error: 'Batch must contain between 1 and 100 journals.' });
    return;
  }
  try {
    const baseCurrency = accounting.getBaseCurrencyCode();
    const requireTreasuryRate = accounting.getAccountingSettings().require_treasury_rate;
    const prepared = entries.map((entry: any, index: number) => {
      const lines = (Array.isArray(entry.lines) ? entry.lines : []).map((line: any) => ({
        account: line.account,
        debit: entry._in_cents ? roundCents(line.debit || 0) : toCents(line.debit || 0),
        credit: entry._in_cents ? roundCents(line.credit || 0) : toCents(line.credit || 0),
        memo: line.memo || null,
        location: line.location || null,
        cost_center_id: line.cost_center_id ? Number(line.cost_center_id) : null,
        tax_code_id: line.tax_code_id ? Number(line.tax_code_id) : null,
        dimensions: line.dimensions && typeof line.dimensions === 'object' ? line.dimensions : {},
      }));
      const currencyCode = entry.currency_code ? String(entry.currency_code).trim().toUpperCase() : baseCurrency;
      const exchangeRate = entry.exchange_rate == null ? 1 : Number(entry.exchange_rate);
      const journal: accounting.JournalInput = {
        entry_date: String(entry.entry_date || ''),
        description: String(entry.description || ''),
        reference: entry.reference ? String(entry.reference) : null,
        lines,
        currency_code: currencyCode,
        exchange_rate: exchangeRate,
        auto_reverse_date: entry.auto_reverse_date ? String(entry.auto_reverse_date) : null,
      };
      if (currencyCode !== baseCurrency && requireTreasuryRate) {
        const stored = store.exchange_rates.some((rate) =>
          rate.rate_date === journal.entry_date &&
          rate.base_currency === baseCurrency &&
          rate.transaction_currency === currencyCode &&
          Math.abs(Number(rate.rate) - exchangeRate) <= 1e-8
        );
        if (!stored) {
          throw new Error(`Journal ${index + 1} (${journal.reference || journal.entry_date}): daily RBZ rate for ${baseCurrency}/${currencyCode} on ${journal.entry_date} must be stored in Treasury before posting.`);
        }
      }
      const preview = accounting.preflightJournal(journal);
      if (!preview.valid) {
        throw new Error(`Journal ${index + 1} (${journal.reference || journal.entry_date}): ${preview.errors.join(' ')}`);
      }
      return journal;
    });

    const requestSnapshot = store.approval_requests.slice();
    const evidenceSnapshot = store.journal_evidence.map((item) => ({ ...item }));
    const auditSnapshot = store.audit_logs.slice();
    const countersSnapshot = { ...store.counters };
    try {
      const requests = prepared.map((journal, idx) =>
        submitManualJournalRequest(journal, req.user!.id, idx === 0 ? evidenceIds : [])
      );
      persistStore();
      res.status(202).json({ pending_approval: true, count: requests.length, approval_requests: requests });
    } catch (error) {
      store.approval_requests.splice(0, store.approval_requests.length, ...requestSnapshot);
      store.journal_evidence.splice(0, store.journal_evidence.length, ...evidenceSnapshot);
      store.audit_logs.splice(0, store.audit_logs.length, ...auditSnapshot);
      store.counters = countersSnapshot;
      throw error;
    }
  } catch (err) {
    handleError(res, err);
  }
});

async function ensureFxRevaluationRates(asOfDate: string) {
  const currencies = accounting.listForeignCurrencyExposureCurrencies(asOfDate);
  let fetched = false;
  for (const currency of currencies) {
    const rate = await exchangeRates.lookupRbzRate(asOfDate, accounting.getBaseCurrencyCode(), currency);
    if (!rate.cached) fetched = true;
  }
  if (fetched) persistStore();
}

apiRouter.post('/accounting/fx-revaluation/preview', requireAuth, requirePermission('Accounting', 'edit'), async (req, res) => {
  try {
    const asOfDate = String(req.body?.as_of_date || '');
    try {
      await ensureFxRevaluationRates(asOfDate);
    } catch (error) {
      res.status(503).json({ error: error instanceof Error ? error.message : String(error) });
      return;
    }
    res.json(accounting.previewFxRevaluation({
      as_of_date: asOfDate,
      pnl_offset_account: String(req.body?.pnl_offset_account || ''),
      fctr_offset_account: String(req.body?.fctr_offset_account || ''),
    }));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/accounting/fx-revaluation', requireAuth, requirePermission('Accounting', 'edit'), async (req: AuthedRequest, res) => {
  const asOfDate = String(req.body?.as_of_date || '');
  try {
    try {
      await ensureFxRevaluationRates(asOfDate);
    } catch (error) {
      res.status(503).json({ error: error instanceof Error ? error.message : String(error) });
      return;
    }
    const preview = accounting.previewFxRevaluation({
      as_of_date: asOfDate,
      pnl_offset_account: String(req.body?.pnl_offset_account || ''),
      fctr_offset_account: String(req.body?.fctr_offset_account || ''),
    });
    if (preview.errors.length) throw new Error(preview.errors.join('\n'));
    if (preview.entries.length === 0) throw new Error('No FX revaluation adjustments are required.');
    for (const item of preview.entries) {
      if (store.approval_requests.some((request) =>
        request.action === 'journal_entry' &&
        request.status === 'Pending' &&
        request.payload.kind === 'manual_journal' &&
        request.payload.entry_date === asOfDate &&
        request.payload.fx_revaluation_currency === item.currency
      )) {
        throw new Error(`An FX revaluation for ${item.currency} on ${asOfDate} is already pending approval.`);
      }
    }

    const requestSnapshot = store.approval_requests.slice();
    const auditSnapshot = store.audit_logs.slice();
    const countersSnapshot = { ...store.counters };
    try {
      const requests = preview.entries.map((item) => submitManualJournalRequest({
        entry_date: asOfDate,
        description: `Month-end FX revaluation - ${item.currency} as at ${asOfDate}`,
        reference: `FXREVAL-${item.currency}-${asOfDate}`,
        currency_code: preview.base_currency,
        exchange_rate: 1,
        fx_revaluation_currency: item.currency,
        lines: item.lines,
      }, req.user!.id));
      persistStore();
      res.status(202).json({ pending_approval: true, count: requests.length, approval_requests: requests });
    } catch (error) {
      store.approval_requests.splice(0, store.approval_requests.length, ...requestSnapshot);
      store.audit_logs.splice(0, store.audit_logs.length, ...auditSnapshot);
      store.counters = countersSnapshot;
      throw error;
    }
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/accounting/journal-entries/:id/reverse', requireAuth, requirePermission('Accounting', 'edit'), (req: AuthedRequest, res) => {
  try {
    const entryId = Number(req.params.id);
    const entry = store.journal_entries.find((item) => item.id === entryId);
    if (!entry) throw new Error('Journal entry not found.');
    if (store.journal_entries.some((item) => item.reversal_of_id === entryId)) {
      throw new Error('This journal entry has already been reversed.');
    }
    if (store.approval_requests.some((item) =>
      item.action === 'journal_reversal' &&
      item.entity_id === entryId &&
      item.status === 'Pending'
    )) {
      throw new Error('A reversal request for this journal entry is already pending approval.');
    }
    const reason = String(req.body?.reason || '').trim();
    if (!reason) throw new Error('Reversal reason is required.');
    const request = compliance.createApprovalRequest({
      action: 'journal_reversal',
      entity_type: 'Journal Reversal',
      entity_id: entryId,
      entity_ref: `JE-${entryId}`,
      amount: store.journal_lines
        .filter((line) => line.journal_entry_id === entryId)
        .reduce((sum, line) => sum + line.debit, 0),
      summary: `Reverse JE-${entryId}: ${reason}`,
      requested_by: req.user!.id,
      payload: {
        kind: 'journal_reversal',
        entry_id: entryId,
        entry_date: String(req.body?.entry_date || todayIso()),
        reason,
      },
    });
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Accounting',
      action: 'REVERSAL_SUBMITTED',
      entity_ref: `JE-${entryId}`,
      summary: `Requested approval to reverse JE-${entryId}: ${reason}`,
    });
    persistStore();
    res.status(202).json({ pending_approval: true, approval_request: request });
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

apiRouter.post('/financials/close-period', requireAuth, requirePermission('Accounting', 'approve'), (req: AuthedRequest, res) => {
  try {
    const { date_from, date_to } = req.body || {};
    if (!date_from || !date_to) throw new Error('date_from and date_to are required.');
    res.json(financials.closePeriodToProfitAndLoss(date_from, date_to, req.user!.id));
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
        const brk = payroll.leaveBreakdownAsOf(emp.id, lt.id, asOf);
        return {
          employee_id: emp.id,
          employee_no: emp.employee_no,
          employee_name: `${emp.first_name} ${emp.last_name}`,
          leave_type_id: lt.id,
          leave_type: lt.name,
          accrual_rate: lt.accrual_days_per_month,
          opening_balance: brk.opening_balance,
          as_of_date: brk.as_of_date,
          accrued_days: brk.accrued_days,
          taken_days: brk.taken_days,
          current_balance: brk.current_balance,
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
    if (!username || !fullName) {
      throw new Error('Username and full name are required.');
    }
    validatePasswordStrength(password, 'Password');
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
      validatePasswordStrength(String(b.password), 'Password reset');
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
    persistStore();
    res.json(settings.getLoanProduct(id));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.put('/settings/products/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    settings.updateLoanProduct(Number(req.params.id), req.body || {});
    persistStore();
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
  const paymentLinks = store.payment_links
    .slice()
    .sort((a, b) => b.id - a.id)
    .map((link) => {
      const loan = loans.getLoan(link.loan_id);
      const client = loan ? store.clients.find((item) => item.id === loan.client_id) : null;
      return {
        ...link,
        loan_no: loan?.loan_no || '',
        client_name: client ? `${client.first_name} ${client.last_name}` : '',
      };
    });
  res.json({
    accounts: treasury.listTreasuryAccounts(),
    statements: treasury.listBankStatements(accCode),
    facilities: treasury.listFundingFacilities(),
    funding_transactions: [...store.funding_transactions].sort((a, b) => b.id - a.id),
    payment_links: paymentLinks,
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
    let paymentMatchedCount = 0;
    for (const line of store.bank_statement_lines) {
      if (line.reconciled || line.direction !== 'inflow') continue;
      if (req.body?.account_code && line.account_code !== String(req.body.account_code)) continue;
      const searchText = `${line.reference || ''} ${line.description || ''}`.toUpperCase();
      for (const link of store.payment_links) {
        if (link.status !== 'Active') continue;
        if (link.expires_at < todayIso()) {
          link.status = 'Expired';
          continue;
        }
        if (line.amount !== link.amount || !searchText.includes(link.reference.toUpperCase())) continue;
        const repaymentId = loans.recordRepayment({
          loan_id: link.loan_id,
          amount: link.amount,
          payment_date: line.tx_date,
          method: 'Mobile Money',
          reference: link.reference,
          notes: `Reconciled from treasury statement line ${line.id}: ${line.description}`,
          user_id: req.user!.id,
        });
        link.status = 'Paid';
        link.paid_at = nowIso();
        link.statement_line_id = line.id;
        line.reconciled = 1;
        line.matched_at = nowIso();
        paymentMatchedCount += 1;
        audit.logAudit({
          user_id: req.user!.id,
          module: 'Treasury',
          action: 'PAYMENT_LINK_RECONCILED',
          entity_ref: link.reference,
          summary: `Matched statement line ${line.id} to payment link ${link.reference}; repayment ${repaymentId} posted.`,
        });
        break;
      }
    }
    persistStore();
    const matchedCount = result.matched_count + paymentMatchedCount;
    audit.logAudit({
      user_id: req.user!.id,
      module: 'Treasury',
      action: 'AUTO_RECONCILE',
      entity_ref: req.body?.account_code || 'ALL',
      summary: `Auto-reconciled ${matchedCount} bank statement items`,
    });
    res.json({ matched_count: matchedCount, payment_links_matched: paymentMatchedCount });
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


apiRouter.get('/system/db-status', requireAuth, requireAdmin, (_req, res) => {
  res.json({ engine: getDbEngine(), path: DB_PATH });
});

apiRouter.get('/system/db-backup', requireAuth, requireAdmin, (_req, res) => {
  try {
    persistStore();
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    res.download(DB_PATH, `microfinance-${stamp}.db`);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/system/backups', requireAuth, requireAdmin, (_req, res) => {
  try {
    res.json({
      engine: getDbEngine(),
      path: DB_PATH,
      backup_dir: BACKUP_DIR,
      backups: listBackups(),
    });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/system/backups', requireAuth, requireAdmin, (_req, res) => {
  try {
    persistStore();
    const created = createBackupNow(30);
    if (!created) {
      return res.status(500).json({ error: 'Live database file could not be written for backup.' });
    }
    res.json({
      engine: getDbEngine(),
      path: DB_PATH,
      backup_dir: BACKUP_DIR,
      backups: listBackups(),
    });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/system/backups/:filename/download', requireAuth, requireAdmin, (req, res) => {
  try {
    const filePath = resolveBackupPath(String(req.params.filename));
    res.download(filePath, String(req.params.filename));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/system/backups/:filename/restore', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  try {
    const fname = String(req.params.filename);
    await restoreBackupFile(fname, store);
    audit.logAudit({
      user_id: req.user!.id,
      module: 'System',
      action: 'DB_RESTORE',
      entity_ref: fname,
      summary: `Restored SQLite database from backup ${fname}`,
    });
    persistStore();
    res.json({
      ok: true,
      engine: getDbEngine(),
      path: DB_PATH,
      backup_dir: BACKUP_DIR,
      backups: listBackups(),
    });
  } catch (err) {
    handleError(res, err);
  }
});
