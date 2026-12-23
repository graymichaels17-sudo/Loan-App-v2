import React, { useEffect, useState } from 'react';
import { ClipboardCheck, Search, Sun, Moon } from 'lucide-react';
import { apiFetch, fmtMoney } from '../lib/api';
import { StatusBadge, inputCls, labelCls } from '../components/ui/Common';

export function LoanApplicationView({
  theme,
  onToggleTheme,
}: {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}) {
  const [tab, setTab] = useState<'apply' | 'track'>('apply');
  const [products, setProducts] = useState<any[]>([]);
  const [locations, setLocations] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [applicationNo, setApplicationNo] = useState('');
  const [phone, setPhone] = useState('');
  const [tracked, setTracked] = useState<any | null>(null);
  const [form, setForm] = useState({
    first_name: '',
    last_name: '',
    national_id: '',
    gender: '',
    phone: '',
    address: '',
    location: '',
    occupation: '',
    average_income: '',
    product_id: '',
    requested_amount: '',
    term_months: '3',
    repayment_frequency: 'monthly',
    purpose: '',
    guarantor_name: '',
    guarantor_phone: '',
    guarantor_national_id: '',
    collateral: '',
  });

  useEffect(() => {
    apiFetch<{ products: any[]; locations: any[] }>('/api/public/loan-options').then((options) => {
      setProducts(options.products || []);
      setLocations(options.locations || []);
    });
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const result = await apiFetch<{ application_no: string; status: string }>('/api/loan-applications/submit', {
        method: 'POST',
        json: { ...form, product_id: form.product_id ? Number(form.product_id) : null },
      });
      setSuccess(`Application submitted successfully. Your reference is ${result.application_no}.`);
      setApplicationNo(result.application_no);
      setPhone(form.phone);
      setForm({
        first_name: '',
        last_name: '',
        national_id: '',
        gender: '',
        phone: '',
        address: '',
        location: '',
        occupation: '',
        average_income: '',
        product_id: '',
        requested_amount: '',
        term_months: '3',
        repayment_frequency: 'monthly',
        purpose: '',
        guarantor_name: '',
        guarantor_phone: '',
        guarantor_national_id: '',
        collateral: '',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit application.');
    } finally {
      setBusy(false);
    }
  };

  const track = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setTracked(null);
    try {
      setTracked(await apiFetch(`/api/loan-applications/lookup?application_no=${encodeURIComponent(applicationNo)}&phone=${encodeURIComponent(phone)}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Application not found.');
    } finally {
      setBusy(false);
    }
  };

  const setField = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 md:p-8">
      <button onClick={onToggleTheme} className="fixed top-4 right-4 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 z-10">
        {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
      </button>
      <div className="max-w-4xl mx-auto">
        <div className="mb-5 text-center">
          <div className="w-12 h-12 mx-auto rounded-xl bg-blue-600 text-white flex items-center justify-center mb-3"><ClipboardCheck className="w-6 h-6" /></div>
          <h1 className="font-display text-2xl font-bold">Loan Application</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Apply online and track your application status.</p>
        </div>

        <div className="grid grid-cols-2 max-w-sm mx-auto mb-5 gap-2">
          <button onClick={() => setTab('apply')} className={`px-3 py-2 text-sm font-semibold rounded-lg ${tab === 'apply' ? 'bg-blue-600 text-white' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800'}`}>New application</button>
          <button onClick={() => setTab('track')} className={`px-3 py-2 text-sm font-semibold rounded-lg ${tab === 'track' ? 'bg-blue-600 text-white' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800'}`}>Track status</button>
        </div>

        {error && <div className="mb-4 rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/50 px-4 py-3 text-sm text-rose-700">{error}</div>}
        {success && <div className="mb-4 rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-sm text-emerald-700">{success}</div>}

        {tab === 'apply' ? (
          <form onSubmit={submit} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 md:p-6 space-y-5">
            <h2 className="text-sm font-bold">Personal information</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div><label className={labelCls}>First name *</label><input value={form.first_name} onChange={(e) => setField('first_name', e.target.value)} className={inputCls} required /></div>
              <div><label className={labelCls}>Surname *</label><input value={form.last_name} onChange={(e) => setField('last_name', e.target.value)} className={inputCls} required /></div>
              <div><label className={labelCls}>National ID *</label><input value={form.national_id} onChange={(e) => setField('national_id', e.target.value)} className={inputCls} required /></div>
              <div><label className={labelCls}>Gender</label><select value={form.gender} onChange={(e) => setField('gender', e.target.value)} className={inputCls}><option value="">Select</option><option>Male</option><option>Female</option><option>Other</option></select></div>
              <div><label className={labelCls}>Phone *</label><input value={form.phone} onChange={(e) => setField('phone', e.target.value)} placeholder="0771234567" className={inputCls} required /></div>
              <div><label className={labelCls}>Location</label><select value={form.location} onChange={(e) => setField('location', e.target.value)} className={inputCls}><option value="">Select location</option>{locations.map((location) => <option key={location.id} value={location.name}>{location.name}</option>)}</select></div>
              <div className="md:col-span-2"><label className={labelCls}>Address</label><input value={form.address} onChange={(e) => setField('address', e.target.value)} className={inputCls} /></div>
              <div><label className={labelCls}>Occupation</label><input value={form.occupation} onChange={(e) => setField('occupation', e.target.value)} className={inputCls} /></div>
              <div><label className={labelCls}>Average monthly income</label><input type="number" min="0" step="0.01" value={form.average_income} onChange={(e) => setField('average_income', e.target.value)} className={inputCls} /></div>
            </div>

            <h2 className="text-sm font-bold border-t border-slate-200 dark:border-slate-800 pt-5">Loan request</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div><label className={labelCls}>Loan product</label><select value={form.product_id} onChange={(e) => setField('product_id', e.target.value)} className={inputCls}><option value="">Select product</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></div>
              <div><label className={labelCls}>Requested amount *</label><input type="number" min="0.01" step="0.01" value={form.requested_amount} onChange={(e) => setField('requested_amount', e.target.value)} className={inputCls} required /></div>
              <div><label className={labelCls}>Term (months) *</label><input type="number" min="1" value={form.term_months} onChange={(e) => setField('term_months', e.target.value)} className={inputCls} required /></div>
              <div><label className={labelCls}>Repayment frequency</label><select value={form.repayment_frequency} onChange={(e) => setField('repayment_frequency', e.target.value)} className={inputCls}><option value="weekly">Weekly</option><option value="biweekly">Biweekly</option><option value="monthly">Monthly</option></select></div>
              <div className="md:col-span-2"><label className={labelCls}>Purpose of loan</label><textarea value={form.purpose} onChange={(e) => setField('purpose', e.target.value)} className={`${inputCls} min-h-20`} /></div>
            </div>

            <h2 className="text-sm font-bold border-t border-slate-200 dark:border-slate-800 pt-5">Guarantor and collateral</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div><label className={labelCls}>Guarantor name</label><input value={form.guarantor_name} onChange={(e) => setField('guarantor_name', e.target.value)} className={inputCls} /></div>
              <div><label className={labelCls}>Guarantor phone</label><input value={form.guarantor_phone} onChange={(e) => setField('guarantor_phone', e.target.value)} className={inputCls} /></div>
              <div><label className={labelCls}>Guarantor National ID</label><input value={form.guarantor_national_id} onChange={(e) => setField('guarantor_national_id', e.target.value)} className={inputCls} /></div>
              <div className="md:col-span-3"><label className={labelCls}>Collateral description</label><textarea value={form.collateral} onChange={(e) => setField('collateral', e.target.value)} className={`${inputCls} min-h-20`} /></div>
            </div>

            <button type="submit" disabled={busy} className="w-full md:w-auto px-5 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50">{busy ? 'Submitting...' : 'Submit application'}</button>
          </form>
        ) : (
          <div className="max-w-lg mx-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <form onSubmit={track} className="space-y-3">
              <h2 className="text-sm font-bold">Track application</h2>
              <div><label className={labelCls}>Application number</label><input value={applicationNo} onChange={(e) => setApplicationNo(e.target.value)} placeholder="APP-000001" className={inputCls} required /></div>
              <div><label className={labelCls}>Phone number</label><input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0771234567" className={inputCls} required /></div>
              <button type="submit" disabled={busy} className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 text-white"><Search className="w-4 h-4" /> Check status</button>
            </form>
            {tracked && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                <div className="flex items-center justify-between"><span className="text-sm font-bold">{tracked.application_no}</span><StatusBadge status={tracked.status} /></div>
                <div className="text-xs text-slate-500">{tracked.first_name} {tracked.last_name}</div>
                <div className="text-sm font-mono font-bold">{fmtMoney(tracked.requested_amount)}</div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
