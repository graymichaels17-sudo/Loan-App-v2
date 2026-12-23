import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Landmark, PiggyBank, ReceiptText, LogOut, Sun, Moon } from 'lucide-react';
import { apiFetch, fmtMoney } from '../lib/api';
import { StatusBadge, inputCls, labelCls } from '../components/ui/Common';

interface PortalLoan {
  id: number;
  loan_no: string;
  status: string;
  principal: number;
  outstanding: number;
  disbursement_date: string | null;
  maturity_date: string | null;
  next_due_date: string | null;
  next_due_amount: number;
  repayments: any[];
  schedule: any[];
}

interface PortalData {
  client: { client_no: string; name: string; phone: string | null; location: string | null };
  loans: PortalLoan[];
  savings: Array<{
    account_no: string;
    product_name: string;
    balance: number;
    status: string;
    transactions: any[];
  }>;
  statement: any;
}

export function BorrowerPortalView({
  theme,
  onToggleTheme,
}: {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}) {
  const [mode, setMode] = useState<'login' | 'activate'>('login');
  const [clientNo, setClientNo] = useState('');
  const [identity, setIdentity] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [data, setData] = useState<PortalData | null>(null);

  const loadOverview = async () => {
    const overview = await apiFetch<PortalData>('/api/portal/overview');
    setData(overview);
  };

  useEffect(() => {
    loadOverview().catch(() => setData(null));
  }, []);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (mode === 'activate') {
        await apiFetch('/api/portal/activate', {
          method: 'POST',
          json: { client_no: clientNo, identity, password },
        });
        setMode('login');
        setNotice('Portal account activated. Sign in with your password.');
        setIdentity('');
      } else {
        const result = await apiFetch<{ token: string }>('/api/portal/login', {
          method: 'POST',
          json: { client_no: clientNo, password },
        });
        if (result.token) await loadOverview();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to access the borrower portal.');
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    await apiFetch('/api/portal/logout', { method: 'POST' }).catch(() => undefined);
    setData(null);
    setPassword('');
  };

  if (data) {
    const totalOutstanding = data.loans.reduce((sum, loan) => sum + loan.outstanding, 0);
    const nextLoan = data.loans
      .filter((loan) => loan.next_due_date)
      .sort((a, b) => String(a.next_due_date).localeCompare(String(b.next_due_date)))[0];
    const savingsBalance = data.savings.reduce((sum, account) => sum + account.balance, 0);

    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
        <header className="h-16 px-4 md:px-8 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between">
          <div>
            <div className="font-display text-base font-bold">Borrower Portal</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">{data.client.name} · {data.client.client_no}</div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={onToggleTheme} className="p-2 rounded-lg border border-slate-200 dark:border-slate-800">
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button onClick={logout} className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40">
              <LogOut className="w-4 h-4" /> Sign out
            </button>
          </div>
        </header>

        <main className="max-w-6xl mx-auto p-4 md:p-8 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2"><Landmark className="w-4 h-4" /> Total outstanding</div>
              <div className="mt-2 text-2xl font-bold font-mono text-blue-600 dark:text-blue-400">{fmtMoney(totalOutstanding)}</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2"><PiggyBank className="w-4 h-4" /> Savings balance</div>
              <div className="mt-2 text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400">{fmtMoney(savingsBalance)}</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2"><ReceiptText className="w-4 h-4" /> Next payment</div>
              <div className="mt-2 text-lg font-bold">{nextLoan ? fmtMoney(nextLoan.next_due_amount) : 'No payment due'}</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">{nextLoan?.next_due_date || 'All schedules settled'}</div>
            </div>
          </div>

          <section className="space-y-3">
            <h2 className="font-display text-lg font-bold">My loans</h2>
            {data.loans.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">No loans are linked to this account.</div>
            ) : data.loans.map((loan) => (
              <div key={loan.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <div className="text-sm font-bold">{loan.loan_no}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Disbursed {loan.disbursement_date || '-'} · Matures {loan.maturity_date || '-'}
                    </div>
                  </div>
                  <StatusBadge status={loan.status} />
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4">
                  <div><div className="text-[11px] text-slate-500">Principal</div><div className="font-mono font-bold">{fmtMoney(loan.principal)}</div></div>
                  <div><div className="text-[11px] text-slate-500">Outstanding</div><div className="font-mono font-bold text-blue-600">{fmtMoney(loan.outstanding)}</div></div>
                  <div><div className="text-[11px] text-slate-500">Next due</div><div className="font-semibold">{loan.next_due_date || '-'}</div></div>
                  <div><div className="text-[11px] text-slate-500">Amount due</div><div className="font-mono font-bold">{fmtMoney(loan.next_due_amount)}</div></div>
                </div>
              </div>
            ))}
          </section>

          {data.savings.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-bold">My savings</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {data.savings.map((account) => (
                  <div key={account.account_no} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                    <div className="flex justify-between">
                      <div><div className="text-sm font-bold">{account.account_no}</div><div className="text-xs text-slate-500">{account.product_name}</div></div>
                      <StatusBadge status={account.status} />
                    </div>
                    <div className="mt-3 text-xl font-mono font-bold text-emerald-600">{fmtMoney(account.balance)}</div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
      <button onClick={onToggleTheme} className="absolute top-4 right-4 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
      </button>
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg overflow-hidden">
        <div className="p-6 text-center border-b border-slate-200 dark:border-slate-800">
          <div className="w-12 h-12 mx-auto rounded-xl bg-blue-600 text-white flex items-center justify-center mb-3"><Landmark className="w-6 h-6" /></div>
          <h1 className="font-display text-xl font-bold">Borrower Portal</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">View loans, balances, schedules, and savings</p>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setMode('login')} className={`px-3 py-2 text-xs font-semibold rounded-lg ${mode === 'login' ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>Sign in</button>
            <button type="button" onClick={() => setMode('activate')} className={`px-3 py-2 text-xs font-semibold rounded-lg ${mode === 'activate' ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>Activate account</button>
          </div>
          {error && <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">{error}</div>}
          {notice && <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">{notice}</div>}
          <div>
            <label className={labelCls}>Client number</label>
            <input value={clientNo} onChange={(e) => setClientNo(e.target.value)} placeholder="e.g. CLI-000001" className={inputCls} required />
          </div>
          {mode === 'activate' && (
            <div>
              <label className={labelCls}>National ID or registered phone</label>
              <input value={identity} onChange={(e) => setIdentity(e.target.value)} className={inputCls} required />
            </div>
          )}
          <div>
            <label className={labelCls}>Password</label>
            <div className="relative">
              <input type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} className={`${inputCls} pr-9`} minLength={mode === 'activate' ? 8 : 1} required />
              <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute right-2.5 top-2.5 text-slate-400">
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <button type="submit" disabled={busy} className="w-full px-4 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50">
            {busy ? 'Please wait...' : mode === 'activate' ? 'Activate portal' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}
