import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { store, User, hashSecret, verifySecret, nowIso, nextId, UserRole } from './store.js';

export const MODULES = [
  'Clients',
  'Loans',
  'Rollovers',
  'Bad Debts',
  'Savings',
  'Fixed Assets',
  'Treasury',
  'Collateral',
  'Payroll',
  'Reports',
  'Accounting',
  'Audit',
] as const;
export const ACTIONS = ['view', 'edit', 'delete', 'approve'] as const;
export const ROLES: UserRole[] = ['admin', 'manager', 'loan_officer', 'teller', 'viewer'];

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const INACTIVITY_TIMEOUT_MS = 150 * 1000; // 2.5 minutes server grace (client locks at 2m)

export function pruneExpiredSessions(now = Date.now()) {
  for (const [tok, sess] of store.sessions.entries()) {
    if (sess.expiresAt <= now || now - sess.lastSeenAt > INACTIVITY_TIMEOUT_MS) {
      store.sessions.delete(tok);
    }
  }
}
const MAX_LOGIN_ATTEMPTS = 5;
const MAX_IP_LOGIN_ATTEMPTS = 15;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOCKOUT_MS = 10 * 60 * 1000; // 10 minutes
const MAX_RECOVERY_ATTEMPTS = 5;
const MAX_RECOVERY_LOOKUPS = 10;
const RECOVERY_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes
export const MIN_PASSWORD_LENGTH = 8;

const WEAK_PASSWORDS = new Set([
  'admin123',
  'password',
  'password1',
  'password123',
  '12345678',
  'qwerty123',
  'letmein1',
  'welcome1',
]);

export function validatePasswordStrength(password: string, fieldLabel = 'Password') {
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    throw new AuthError(`${fieldLabel} must be at least ${MIN_PASSWORD_LENGTH} characters.`, 400);
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    throw new AuthError(
      `${fieldLabel} must include at least one uppercase letter, one lowercase letter, and one number.`,
      400
    );
  }
  if (WEAK_PASSWORDS.has(password.toLowerCase())) {
    throw new AuthError(`${fieldLabel} is too common or insecure. Please choose a stronger password.`, 400);
  }
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

export function sanitizeUser(user: User) {
  return {
    id: user.id,
    username: user.username,
    full_name: user.full_name,
    role: user.role,
    active: user.active,
    security_question: user.security_question,
    has_security_question: Boolean(user.security_question),
    created_at: user.created_at,
    last_login: user.last_login,
  };
}

export function getPermissions(userId: number): Record<string, Record<string, boolean>> {
  const user = store.users.find((u) => u.id === userId);
  const result: Record<string, Record<string, boolean>> = {};
  for (const m of MODULES) {
    result[m] = {};
    for (const a of ACTIONS) {
      if (user?.role === 'admin') {
        result[m][a] = true;
        continue;
      }
      const row = store.permissions.find(
        (p) => p.user_id === userId && p.module === m && p.action === a
      );
      if (row) {
        result[m][a] = Boolean(row.allowed);
      } else if (m === 'Payroll' && user?.role === 'manager') {
        result[m][a] = a !== 'delete';
      } else {
        result[m][a] = false;
      }
    }
  }
  return result;
}

export function setPermissions(
  userId: number,
  data: Record<string, Record<string, boolean>>
) {
  for (const m of MODULES) {
    const flags = data[m] || {};
    for (const a of ACTIONS) {
      const allowed = flags[a] ? 1 : 0;
      const existing = store.permissions.find(
        (p) => p.user_id === userId && p.module === m && p.action === a
      );
      if (existing) {
        existing.allowed = allowed;
      } else {
        store.permissions.push({
          id: nextId('permissions'),
          user_id: userId,
          module: m,
          action: a,
          allowed,
        });
      }
    }
  }
}

export function hasPermission(user: User | null | undefined, module: string, action = 'view'): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const row = store.permissions.find(
    (p) => p.user_id === user.id && p.module === module && p.action === action
  );
  if (row) return Boolean(row.allowed);
  if (module === 'Payroll' && user.role === 'manager' && action !== 'delete') return true;
  return false;
}

function attemptKey(username: string, ip?: string): string {
  return `${username.trim().toLowerCase()}::${ip || 'unknown'}`;
}

function ipAttemptKey(ip?: string): string {
  return `ip::${ip || 'unknown'}`;
}

function checkAttemptBucket(
  map: Map<string, { count: number; firstAttemptAt: number; lockedUntil?: number }>,
  key: string,
  windowMs: number,
  messagePrefix: string
) {
  const entry = map.get(key);
  if (!entry) return;
  const now = Date.now();
  if (entry.lockedUntil && entry.lockedUntil > now) {
    const secs = Math.ceil((entry.lockedUntil - now) / 1000);
    throw new AuthError(`${messagePrefix} Please wait ${secs} seconds before trying again.`, 429);
  }
  if (now - entry.firstAttemptAt > windowMs) {
    map.delete(key);
  }
}

function recordAttemptBucket(
  map: Map<string, { count: number; firstAttemptAt: number; lockedUntil?: number }>,
  key: string,
  maxAttempts: number,
  windowMs: number,
  lockoutMs: number
) {
  const now = Date.now();
  const prev = map.get(key);
  if (!prev || now - prev.firstAttemptAt > windowMs) {
    map.set(key, { count: 1, firstAttemptAt: now });
    return;
  }
  const nextCount = prev.count + 1;
  prev.count = nextCount;
  if (nextCount >= maxAttempts) {
    prev.lockedUntil = now + lockoutMs;
  }
}

export function checkLoginRateLimit(username: string, ip?: string) {
  checkAttemptBucket(
    store.login_attempts,
    ipAttemptKey(ip),
    ATTEMPT_WINDOW_MS,
    'Too many failed sign-in attempts from this network.'
  );
  checkAttemptBucket(
    store.login_attempts,
    attemptKey(username, ip),
    ATTEMPT_WINDOW_MS,
    'Too many failed sign-in attempts.'
  );
}

export function recordFailedLogin(username: string, ip?: string) {
  recordAttemptBucket(
    store.login_attempts,
    attemptKey(username, ip),
    MAX_LOGIN_ATTEMPTS,
    ATTEMPT_WINDOW_MS,
    LOCKOUT_MS
  );
  recordAttemptBucket(
    store.login_attempts,
    ipAttemptKey(ip),
    MAX_IP_LOGIN_ATTEMPTS,
    ATTEMPT_WINDOW_MS,
    RECOVERY_LOCKOUT_MS
  );
}

export function clearLoginAttempts(username: string, ip?: string) {
  store.login_attempts.delete(attemptKey(username, ip));
}

export function checkRecoveryLookupRateLimit(ip?: string) {
  const key = `lookup::${ip || 'unknown'}`;
  checkAttemptBucket(
    store.recovery_attempts,
    key,
    ATTEMPT_WINDOW_MS,
    'Too many recovery lookups from this network.'
  );
  recordAttemptBucket(
    store.recovery_attempts,
    key,
    MAX_RECOVERY_LOOKUPS,
    ATTEMPT_WINDOW_MS,
    RECOVERY_LOCKOUT_MS
  );
}

export function loginUser(
  username: string,
  password: string,
  meta?: { ip?: string; userAgent?: string }
): { token: string; user: User } {
  checkLoginRateLimit(username, meta?.ip);
  const user = store.users.find(
    (u) => u.username.toLowerCase() === username.toLowerCase() && u.active === 1
  );
  if (!user || !verifySecret(password, user.password_hash, user.salt)) {
    recordFailedLogin(username, meta?.ip);
    throw new AuthError('Invalid username or password.', 401);
  }
  clearLoginAttempts(username, meta?.ip);
  const now = Date.now();
  pruneExpiredSessions(now);
  for (const [tok, sess] of store.sessions.entries()) {
    if (sess.userId !== user.id) {
      const activeUser = store.users.find((u) => u.id === sess.userId);
      throw new AuthError(
        `Another user (${activeUser?.username || 'another account'}) is currently signed in. Only one user can use the system at a time until they sign out or become inactive.`,
        409
      );
    }
    store.sessions.delete(tok);
  }
  user.last_login = nowIso();
  const token = crypto.randomBytes(32).toString('hex');
  store.sessions.set(token, {
    userId: user.id,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: now + SESSION_TTL_MS,
    ip: meta?.ip,
    userAgent: meta?.userAgent,
  });
  return { token, user };
}

export function getTokenFromRequest(req: Request): string | undefined {
  const headerAuth = req.headers.authorization;
  const bearerToken = headerAuth?.startsWith('Bearer ') ? headerAuth.slice(7).trim() : undefined;
  const cookieToken = req.cookies?.mf_session as string | undefined;
  return bearerToken || cookieToken;
}

export function logoutToken(token: string | undefined) {
  if (token) store.sessions.delete(token);
}

export function revokeUserSessions(userId: number, exceptToken?: string): number {
  let count = 0;
  for (const [tok, sess] of store.sessions.entries()) {
    if (sess.userId === userId && tok !== exceptToken) {
      store.sessions.delete(tok);
      count++;
    }
  }
  return count;
}

export function countUserSessions(userId: number): number {
  const now = Date.now();
  let count = 0;
  for (const [tok, sess] of store.sessions.entries()) {
    if (sess.expiresAt <= now) {
      store.sessions.delete(tok);
    } else if (sess.userId === userId) {
      count++;
    }
  }
  return count;
}

export function listUserSessions(userId: number, currentToken?: string) {
  const now = Date.now();
  const items: Array<{
    current: boolean;
    created_at: string;
    last_seen_at: string;
    expires_at: string;
    ip: string | null;
    user_agent: string | null;
  }> = [];
  for (const [tok, sess] of store.sessions.entries()) {
    if (sess.expiresAt <= now) {
      store.sessions.delete(tok);
      continue;
    }
    if (sess.userId === userId) {
      items.push({
        current: tok === currentToken,
        created_at: new Date(sess.createdAt).toISOString().slice(0, 19),
        last_seen_at: new Date(sess.lastSeenAt).toISOString().slice(0, 19),
        expires_at: new Date(sess.expiresAt).toISOString().slice(0, 19),
        ip: sess.ip || null,
        user_agent: sess.userAgent || null,
      });
    }
  }
  return items;
}

export function getUserFromRequest(req: Request): User | null {
  const token = getTokenFromRequest(req);
  if (!token) return null;
  const session = store.sessions.get(token);
  if (!session) return null;
  const now = Date.now();
  if (session.expiresAt <= now || now - session.lastSeenAt > INACTIVITY_TIMEOUT_MS) {
    store.sessions.delete(token);
    return null;
  }
  const user = store.users.find((u) => u.id === session.userId && u.active === 1);
  if (!user) {
    store.sessions.delete(token);
    return null;
  }
  // Sliding expiration window
  session.lastSeenAt = now;
  session.expiresAt = now + SESSION_TTL_MS;
  return user;
}

export function setSecurityQuestion(userId: number, question: string, answer: string) {
  if (!question || question.trim().length < 5) {
    throw new AuthError('Security question must be at least 5 characters.', 400);
  }
  if (!answer || answer.trim().length < 2) {
    throw new AuthError('Security answer must be at least 2 characters.', 400);
  }
  const user = store.users.find((u) => u.id === userId);
  if (!user) throw new AuthError('User not found.', 404);
  const { hash, salt } = hashSecret(answer.trim().toLowerCase());
  user.security_question = question.trim();
  user.security_answer_hash = hash;
  user.security_answer_salt = salt;
}

export function getSecurityQuestion(username: string): string | null {
  const user = store.users.find(
    (u) => u.username.toLowerCase() === username.toLowerCase() && u.active === 1
  );
  if (!user || !user.security_question) return null;
  return user.security_question;
}

export function resetPasswordWithSecurityAnswer(
  username: string,
  answer: string,
  newPassword: string,
  ip?: string
) {
  const userKey = `reset::${attemptKey(username, ip)}`;
  const ipKey = `reset_ip::${ip || 'unknown'}`;
  checkAttemptBucket(
    store.recovery_attempts,
    ipKey,
    ATTEMPT_WINDOW_MS,
    'Too many password recovery attempts from this network.'
  );
  checkAttemptBucket(
    store.recovery_attempts,
    userKey,
    ATTEMPT_WINDOW_MS,
    'Too many failed security question attempts.'
  );

  validatePasswordStrength(newPassword, 'New password');

  const user = store.users.find(
    (u) => u.username.toLowerCase() === username.trim().toLowerCase() && u.active === 1
  );
  if (!user || !user.security_answer_hash || !user.security_answer_salt) {
    recordAttemptBucket(
      store.recovery_attempts,
      userKey,
      MAX_RECOVERY_ATTEMPTS,
      ATTEMPT_WINDOW_MS,
      RECOVERY_LOCKOUT_MS
    );
    recordAttemptBucket(
      store.recovery_attempts,
      ipKey,
      MAX_RECOVERY_LOOKUPS,
      ATTEMPT_WINDOW_MS,
      RECOVERY_LOCKOUT_MS
    );
    throw new AuthError(
      'Unable to verify recovery details for this account. Ask an administrator to reset your password.',
      400
    );
  }
  if (!verifySecret((answer || '').trim().toLowerCase(), user.security_answer_hash, user.security_answer_salt)) {
    recordAttemptBucket(
      store.recovery_attempts,
      userKey,
      MAX_RECOVERY_ATTEMPTS,
      ATTEMPT_WINDOW_MS,
      RECOVERY_LOCKOUT_MS
    );
    recordAttemptBucket(
      store.recovery_attempts,
      ipKey,
      MAX_RECOVERY_LOOKUPS,
      ATTEMPT_WINDOW_MS,
      RECOVERY_LOCKOUT_MS
    );
    throw new AuthError("That answer doesn't match our records.", 401);
  }
  if (verifySecret(newPassword, user.password_hash, user.salt)) {
    throw new AuthError('New password must differ from your current password.', 400);
  }
  store.recovery_attempts.delete(userKey);
  clearLoginAttempts(user.username, ip);
  const { hash, salt } = hashSecret(newPassword);
  user.password_hash = hash;
  user.salt = salt;
  revokeUserSessions(user.id);
}

export function changePassword(
  userId: number,
  currentPassword: string,
  newPassword: string,
  currentToken?: string
) {
  const user = store.users.find((u) => u.id === userId && u.active === 1);
  if (!user) throw new AuthError('User not found.', 404);
  if (!verifySecret(currentPassword, user.password_hash, user.salt)) {
    throw new AuthError('Current password is incorrect.', 401);
  }
  validatePasswordStrength(newPassword, 'New password');
  if (newPassword === currentPassword) {
    throw new AuthError('New password must differ from your current password.', 400);
  }
  const { hash, salt } = hashSecret(newPassword);
  user.password_hash = hash;
  user.salt = salt;
  revokeUserSessions(user.id, currentToken);
}

export function isUsingDefaultBootstrapPassword(user: User): boolean {
  return user.username === 'admin' && verifySecret('admin123', user.password_hash, user.salt);
}

export interface AuthedRequest extends Request {
  user?: User;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const user = getUserFromRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Not authenticated.' });
    return;
  }
  req.user = user;
  next();
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user || req.user.role !== 'admin') {
    res.status(403).json({ error: 'Administrator access required.' });
    return;
  }
  next();
}

export function requirePermission(module: string, action = 'view') {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!hasPermission(req.user, module, action)) {
      res.status(403).json({ error: `Permission denied: ${module}.${action}` });
      return;
    }
    next();
  };
}
