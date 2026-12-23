import React, { useEffect, useState } from 'react';
import { Lock, ShieldQuestion, User as UserIcon, Sun, Moon, AlertTriangle, Monitor, LogOut, Eye, EyeOff, CheckCircle2 } from 'lucide-react';
import { apiFetch, PermissionMatrix, setAuthToken, User } from '../lib/api';
import { inputCls, labelCls, Modal } from './ui/Common';

export function LoginView({
  companyName,
  theme,
  initialNotice,
  onToggleTheme,
  onSuccess,
}: {
  companyName: string;
  theme?: 'light' | 'dark';
  initialNotice?: string;
  onToggleTheme?: () => void;
  onSuccess: (
    user: User,
    perms: PermissionMatrix,
    meta?: { using_default_password?: boolean; active_sessions_count?: number }
  ) => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(initialNotice || '');
  useEffect(() => {
    if (initialNotice) setNotice(initialNotice);
  }, [initialNotice]);
  const [busy, setBusy] = useState(false);

  // Forgot password modal
  const [forgotOpen, setForgotOpen] = useState(false);
  const [fpUser, setFpUser] = useState('');
  const [fpQuestion, setFpQuestion] = useState<string | null>(null);
  const [fpAnswer, setFpAnswer] = useState('');
  const [showFpAnswer, setShowFpAnswer] = useState(false);
  const [fpNewPass, setFpNewPass] = useState('');
  const [fpConfirmPass, setFpConfirmPass] = useState('');
  const [fpMsg, setFpMsg] = useState('');
  const [fpBusy, setFpBusy] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const data = await apiFetch<{
        user: User;
        permissions: PermissionMatrix;
        token: string;
        using_default_password?: boolean;
        active_sessions_count?: number;
      }>('/api/auth/login', { method: 'POST', json: { username, password } });
      setAuthToken(data.token);
      onSuccess(data.user, data.permissions, {
        using_default_password: data.using_default_password,
        active_sessions_count: data.active_sessions_count,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setBusy(false);
    }
  };

  const fetchSecurityQuestion = async () => {
    setFpMsg('');
    setFpBusy(true);
    try {
      const data = await apiFetch<{ question: string }>('/api/auth/forgot-password/question', {
        method: 'POST',
        json: { username: fpUser.trim() },
      });
      setFpQuestion(data.question);
    } catch (err) {
      setFpMsg(err instanceof Error ? err.message : 'Unable to look up recovery question.');
    } finally {
      setFpBusy(false);
    }
  };

  const submitForgotReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setFpMsg('');
    if (fpNewPass !== fpConfirmPass) {
      setFpMsg('New passwords do not match.');
      return;
    }
    setFpBusy(true);
    try {
      await apiFetch('/api/auth/forgot-password/reset', {
        method: 'POST',
        json: { username: fpUser.trim(), answer: fpAnswer, new_password: fpNewPass },
      });
      setForgotOpen(false);
      setFpQuestion(null);
      setFpAnswer('');
      setFpNewPass('');
      setFpConfirmPass('');
      setShowFpAnswer(false);
      setUsername(fpUser.trim());
      setPassword('');
      setError('');
      setNotice('Password reset successfully. Sign in with your new password.');
    } catch (err) {
      setFpMsg(err instanceof Error ? err.message : 'Reset failed.');
    } finally {
      setFpBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 relative">
      {onToggleTheme && (
        <button
          type="button"
          onClick={onToggleTheme}
          title="Toggle light/dark mode"
          className="absolute top-4 right-4 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      )}
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg overflow-hidden">
        <div className="bg-slate-50 dark:bg-slate-900/60 px-6 py-6 border-b border-slate-200 dark:border-slate-800 text-center">
          <div className="w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center mx-auto mb-3 shadow-sm">
            <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 20h18M5 20V10m4 10V6m5 14V11m5 9V4" strokeLinecap="round" />
            </svg>
          </div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            {companyName || 'Microfinance Manager'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Institutional Lending, Treasury &amp; Accounting Suite
          </p>
        </div>

        <form onSubmit={handleLogin} className="p-6 space-y-4">
          {notice && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-300 text-xs text-emerald-800 dark:bg-emerald-950/60 dark:border-emerald-800 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-300 text-xs text-rose-800 dark:bg-rose-950/60 dark:border-rose-800 dark:text-rose-200">
              {error}
            </div>
          )}
          <div>
            <label className={labelCls}>Username</label>
            <div className="relative">
              <UserIcon className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                autoFocus
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter username"
                className={`${inputCls} pl-9`}
                required
              />
            </div>
          </div>
          <div>
            <label className={labelCls}>Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className={`${inputCls} pl-9 pr-9`}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm transition-colors disabled:opacity-60"
          >
            {busy ? 'Signing in...' : 'Sign In'}
          </button>
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-1">
            <button
              type="button"
              onClick={() => {
                window.location.hash = '#portal';
              }}
              className="text-emerald-600 dark:text-emerald-400 hover:underline"
            >
              Borrower portal
            </button>
            <button
              type="button"
              onClick={() => {
                setFpUser(username);
                setFpQuestion(null);
                setFpAnswer('');
                setFpNewPass('');
                setFpConfirmPass('');
                setShowFpAnswer(false);
                setFpMsg('');
                setForgotOpen(true);
              }}
              className="text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
            >
              <ShieldQuestion className="w-3.5 h-3.5" /> Forgot password?
            </button>
          </div>
        </form>
      </div>

      <Modal
        open={forgotOpen}
        title="Reset Password via Security Question"
        onClose={() => setForgotOpen(false)}
        widthClass="max-w-md"
      >
        <div className="space-y-4">
          {fpMsg && (
            <div className="p-2.5 rounded bg-rose-50 border border-rose-300 text-xs text-rose-800 dark:bg-rose-950/60 dark:border-rose-800 dark:text-rose-200">
              {fpMsg}
            </div>
          )}
          {!fpQuestion ? (
            <>
              <div>
                <label className={labelCls}>Username</label>
                <input
                  type="text"
                  value={fpUser}
                  onChange={(e) => setFpUser(e.target.value)}
                  className={inputCls}
                  placeholder="Enter your username"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setForgotOpen(false)}
                  className="px-4 py-2 text-sm rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={fetchSecurityQuestion}
                  disabled={fpBusy || !fpUser.trim()}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white disabled:opacity-60"
                >
                  {fpBusy ? 'Checking...' : 'Look Up Question'}
                </button>
              </div>
            </>
          ) : (
            <form onSubmit={submitForgotReset} className="space-y-3">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-xs text-slate-500 dark:text-slate-400">Security Question</div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">{fpQuestion}</div>
              </div>
              <div>
                <label className={labelCls}>Your Answer</label>
                <div className="relative">
                  <input
                    type={showFpAnswer ? 'text' : 'password'}
                    autoComplete="off"
                    value={fpAnswer}
                    onChange={(e) => setFpAnswer(e.target.value)}
                    className={`${inputCls} pr-9`}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowFpAnswer((v) => !v)}
                    aria-label={showFpAnswer ? 'Hide answer' : 'Show answer'}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    {showFpAnswer ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className={labelCls}>New Password (min 8 chars, upper/lower/number)</label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={fpNewPass}
                  onChange={(e) => setFpNewPass(e.target.value)}
                  className={inputCls}
                  minLength={8}
                  required
                />
              </div>
              <div>
                <label className={labelCls}>Confirm New Password</label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={fpConfirmPass}
                  onChange={(e) => setFpConfirmPass(e.target.value)}
                  className={inputCls}
                  minLength={8}
                  required
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFpQuestion(null)}
                  className="px-4 py-2 text-sm rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={fpBusy}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 text-white disabled:opacity-60"
                >
                  {fpBusy ? 'Resetting...' : 'Reset Password'}
                </button>
              </div>
            </form>
          )}
        </div>
      </Modal>
    </div>
  );
}

interface SessionItem {
  current: boolean;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  ip: string | null;
  user_agent: string | null;
}

export function AccountSecurityModal({
  open,
  onClose,
  onToast,
  usingDefaultPassword,
  onPasswordUpdated,
  onSessionsChanged,
}: {
  open: boolean;
  onClose: () => void;
  onToast: (type: 'success' | 'error', msg: string) => void;
  usingDefaultPassword?: boolean;
  onPasswordUpdated?: () => void;
  onSessionsChanged?: (count: number) => void;
}) {
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);

  const loadSessions = async () => {
    setLoadingSessions(true);
    try {
      const res = await apiFetch<{ sessions: SessionItem[] }>('/api/auth/sessions');
      setSessions(res.sessions || []);
      onSessionsChanged?.(res.sessions?.length || 1);
    } catch {
      // ignore session load errors
    } finally {
      setLoadingSessions(false);
    }
  };

  useEffect(() => {
    if (open) {
      loadSessions();
    }
  }, [open]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        json: { current_password: curPass, new_password: newPass },
      });
      setCurPass('');
      setNewPass('');
      onPasswordUpdated?.();
      loadSessions();
      onToast('success', 'Password updated and other sessions signed out.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to change password.');
    }
  };

  const handleSecurityQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/security-question', {
        method: 'POST',
        json: { question, answer },
      });
      setQuestion('');
      setAnswer('');
      onToast('success', 'Security question saved.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save security question.');
    }
  };

  const handleRevokeOthers = async () => {
    try {
      const res = await apiFetch<{ revoked_count: number; active_sessions_count: number }>(
        '/api/auth/revoke-sessions',
        { method: 'POST' }
      );
      await loadSessions();
      onSessionsChanged?.(res.active_sessions_count);
      onToast(
        'success',
        res.revoked_count > 0
          ? `Signed out ${res.revoked_count} other active session(s).`
          : 'No other active sessions found.'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to revoke sessions.');
    }
  };

  const otherCount = sessions.filter((s) => !s.current).length;

  return (
    <Modal open={open} title="Account Security & Active Sessions" onClose={onClose} widthClass="max-w-lg">
      <div className="space-y-6">
        {usingDefaultPassword && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 dark:bg-amber-950/50 dark:border-amber-800 dark:text-amber-200 flex items-start gap-2.5 text-xs">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div>
              <div className="font-semibold">Default administrator password is active</div>
              <div className="mt-0.5 opacity-90">
                Please replace the bootstrap password with a strong password (at least 8 characters with uppercase, lowercase, and a number).
              </div>
            </div>
          </div>
        )}

        <form onSubmit={handleChangePassword} className="space-y-3 border-b border-slate-200 dark:border-slate-800 pb-5">
          <h4 className="text-sm font-bold text-slate-900 dark:text-white">Change Password</h4>
          <div>
            <label className={labelCls}>Current Password</label>
            <input
              type="password"
              value={curPass}
              onChange={(e) => setCurPass(e.target.value)}
              className={inputCls}
              required
            />
          </div>
          <div>
            <label className={labelCls}>New Password (min 8 chars, upper/lower/number)</label>
            <input
              type="password"
              value={newPass}
              onChange={(e) => setNewPass(e.target.value)}
              className={inputCls}
              minLength={8}
              required
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
          >
            Update Password
          </button>
        </form>

        <form onSubmit={handleSecurityQuestion} className="space-y-3 border-b border-slate-200 dark:border-slate-800 pb-5">
          <h4 className="text-sm font-bold text-slate-900 dark:text-white">Recovery Security Question</h4>
          <div>
            <label className={labelCls}>Security Question</label>
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="e.g. What was the name of your first school?"
              className={inputCls}
              required
            />
          </div>
          <div>
            <label className={labelCls}>Answer (case-insensitive)</label>
            <input
              type="text"
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              className={inputCls}
              required
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
          >
            Save Security Question
          </button>
        </form>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Active Sessions ({sessions.length})
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                12-hour sliding browser sessions signed into your account
              </p>
            </div>
            {otherCount > 0 && (
              <button
                type="button"
                onClick={handleRevokeOthers}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800 dark:hover:bg-rose-900/60"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign Out Other Devices
              </button>
            )}
          </div>
          <div className="space-y-2 max-h-40 overflow-y-auto">
            {loadingSessions ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 py-2">Loading active sessions...</div>
            ) : sessions.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 py-2">No active sessions recorded.</div>
            ) : (
              sessions.map((s, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Monitor className="w-4 h-4 text-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {s.ip || 'Local session'} {s.user_agent ? `· ${s.user_agent.slice(0, 42)}` : ''}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        Last active: {s.last_seen_at.replace('T', ' ')}
                      </div>
                    </div>
                  </div>
                  {s.current && (
                    <span className="shrink-0 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10px] font-semibold">
                      Current
                    </span>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
