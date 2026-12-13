import React, { useEffect, useState } from 'react';
import {
  Check,
  X,
  Download,
  Edit2,
  Trash2,
  Send,
  DollarSign,
  Printer,
  AlertCircle,
  Calculator,
} from 'lucide-react';
import {
  apiFetch,
  canPerm,
  centsToInput,
  downloadCsv,
  fmtMoney,
  NavIntent,
  parseCsvText,
  PermissionMatrix,
  printPdfReport,
  todayStr,
  User,
} from '../lib/api';
import {
  ConfirmModal,
  DataTable,
  CsvImportMenu,
  inputCls,
  labelCls,
  Modal,
  MoneyInput,
  SearchableSelect,
  StatusBadge,
  TabBar,
} from '../components/ui/Common';

export function LoansView({
  user,
  perms,
  onToast,
  navIntent,
}: {
  user: User;
  perms: PermissionMatrix;
  onToast: (t: 'success' | 'error' | 'info', m: string) => void;
  navIntent?: NavIntent | null;
}) {
  const canEdit = canPerm(perms, user.role, 'Loans', 'edit');
  const canDelete = canPerm(perms, user.role, 'Loans', 'delete');
  const canApprove = canPerm(perms, user.role, 'Loans', 'approve');

  const [tab, setTab] = useState('all');
  const [loans, setLoans] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [presets, setPresets] = useState<any[]>([]);
  const [pendingRollovers, setPendingRollovers] = useState<any[]>([]);
  const [disbursements, setDisbursements] = useState<any[]>([]);
  const [repayments, setRepayments] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('');

  // Approvals batch selection + optional immediate disburse
  const [selectedPending, setSelectedPending] = useState<Set<string | number>>(new Set());
  const [approveDisbModal, setApproveDisbModal] = useState<any | null>(null);
  const [approveDisbNow, setApproveDisbNow] = useState(true);
  const [approveDisbDate, setApproveDisbDate] = useState(todayStr());
  const [approveDisbMethod, setApproveDisbMethod] = useState<'Cash' | 'Bank Transfer' | 'Mobile Money' | 'Cheque'>('Cash');

  // New loan form
  const [nlClientId, setNlClientId] = useState('');
  const [isNewClient, setIsNewClient] = useState(false);
  const [nlProductId, setNlProductId] = useState('');
  const [nlPrincipal, setNlPrincipal] = useState('');
  const [nlMethod, setNlMethod] = useState('flat');
  const [nlRate, setNlRate] = useState('10');
  const [nlRatePeriod, setNlRatePeriod] = useState('month');
  const [nlTerm, setNlTerm] = useState('3');
  const [nlFreq, setNlFreq] = useState('monthly');
  const [nlPhase2Term, setNlPhase2Term] = useState('3');
  const [nlPhase2Freq, setNlPhase2Freq] = useState('monthly');
  const [nlAdminFee, setNlAdminFee] = useState('0.00');
  const [nlAppFee, setNlAppFee] = useState('0.00');
  const [nlAppDate, setNlAppDate] = useState(todayStr());
  const [nlPurpose, setNlPurpose] = useState('');
  const [nlCollateral, setNlCollateral] = useState('');
  const [quote, setQuote] = useState<any | null>(null);

  // Edit Loan modal
  const [editLoan, setEditLoan] = useState<any | null>(null);
  const [elForm, setElForm] = useState<any>({});
  const [deleteLoanTarget, setDeleteLoanTarget] = useState<any | null>(null);

  // Disburse modal
  const [disbTarget, setDisbTarget] = useState<any | null>(null);
  const [disbDate, setDisbDate] = useState(todayStr());
  const [disbAmount, setDisbAmount] = useState('');
  const [disbMethod, setDisbMethod] = useState<'Cash' | 'Bank Transfer' | 'Mobile Money' | 'Cheque'>('Cash');
  const [disbRef, setDisbRef] = useState('');
  const [disbNotes, setDisbNotes] = useState('');

  // Record repayment
  const [repLoanId, setRepLoanId] = useState('');
  const [repAmount, setRepAmount] = useState('');
  const [repDate, setRepDate] = useState(todayStr());
  const [repMethod, setRepMethod] = useState<'Cash' | 'Bank Transfer' | 'Mobile Money' | 'Cheque'>('Cash');
  const [repRef, setRepRef] = useState('');
  const [repNotes, setRepNotes] = useState('');
  const [editRep, setEditRep] = useState<any | null>(null);
  const [editRepForm, setEditRepForm] = useState<any>({});
  const [deleteRepTarget, setDeleteRepTarget] = useState<any | null>(null);

  // Statement & Schedule & Early Payoff
  const [stmtLoanId, setStmtLoanId] = useState('');
  const [stmtData, setStmtData] = useState<any | null>(null);
  const [payoffQuote, setPayoffQuote] = useState<any | null>(null);
  const [repPayoffQuote, setRepPayoffQuote] = useState<any | null>(null);
  const [schedLoanId, setSchedLoanId] = useState('');
  const [schedData, setSchedData] = useState<any | null>(null);

  // Penalty modals
  const [penModalOpen, setPenModalOpen] = useState(false);
  const [penTargetLoanId, setPenTargetLoanId] = useState<number | null>(null);
  const [penInstNo, setPenInstNo] = useState('');
  const [penAmount, setPenAmount] = useState('');
  const [editPenInst, setEditPenInst] = useState<any | null>(null);
  const [editPenAmt, setEditPenAmt] = useState('');

  const loadAll = async () => {
    try {
      const [lRes, cRes, pRes, prRes, roRes, dRes, rRes] = await Promise.all([
        apiFetch<any[]>('/api/loans'),
        apiFetch<any[]>('/api/clients'),
        apiFetch<any[]>('/api/settings/products?active_only=true'),
        apiFetch<any[]>('/api/settings/rate-presets?active_only=true'),
        apiFetch<any[]>('/api/rollovers/pending'),
        apiFetch<any[]>('/api/disbursements'),
        apiFetch<any[]>('/api/repayments'),
      ]);
      setLoans(lRes);
      setClients(cRes);
      setProducts(pRes);
      setPresets(prRes);
      setPendingRollovers(roRes);
      setDisbursements(dRes);
      setRepayments(rRes);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load loans.');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    if (!navIntent || navIntent.page !== 'loans') return;
    if (navIntent.tab) setTab(navIntent.tab);
    if (navIntent.entityId) {
      setTab('statement');
      loadStatement(String(navIntent.entityId));
    }
  }, [navIntent]);

  // Client new check for application fee auto-calculation
  useEffect(() => {
    if (!nlClientId) {
      setIsNewClient(false);
      return;
    }
    apiFetch<{ is_new_client: boolean }>(`/api/loans/client-check/${nlClientId}`)
      .then((res) => setIsNewClient(res.is_new_client))
      .catch(() => setIsNewClient(false));
  }, [nlClientId]);

  const applyProduct = (prodId: string) => {
    setNlProductId(prodId);
    const p = products.find((x) => String(x.id) === prodId);
    if (!p) return;
    setNlMethod(p.interest_method);
    setNlRate(String(p.interest_rate));
    setNlRatePeriod(p.rate_period || 'month');
    setNlFreq(p.repayment_frequency || 'monthly');
    if (p.phase2_term_months) setNlPhase2Term(String(p.phase2_term_months));
    if (p.phase2_frequency) setNlPhase2Freq(p.phase2_frequency);
    const prinNum = Number(nlPrincipal || 0);
    if (prinNum > 0) {
      setNlAdminFee(((prinNum * (p.admin_fee_pct || 0)) / 100).toFixed(2));
      if (isNewClient && p.application_fee_pct > 0) {
        setNlAppFee(((prinNum * p.application_fee_pct) / 100).toFixed(2));
      }
    }
  };

  const recalcFeesFromPrincipal = (prinStr: string) => {
    setNlPrincipal(prinStr);
    const p = products.find((x) => String(x.id) === nlProductId);
    const prinNum = Number(prinStr || 0);
    if (p && prinNum > 0) {
      if (p.admin_fee_pct > 0) setNlAdminFee(((prinNum * p.admin_fee_pct) / 100).toFixed(2));
      if (isNewClient && p.application_fee_pct > 0) {
        setNlAppFee(((prinNum * p.application_fee_pct) / 100).toFixed(2));
      }
    }
  };

  const runQuote = async () => {
    try {
      const res = await apiFetch('/api/loans/quote', {
        method: 'POST',
        json: {
          principal: nlPrincipal,
          interest_rate: Number(nlRate),
          interest_method: nlMethod,
          rate_period: nlMethod === 'interest_only_then_flat' ? 'loan_term' : nlRatePeriod,
          term_months: Number(nlTerm),
          repayment_frequency: nlFreq,
          phase2_term_months: nlMethod === 'interest_only_then_flat' ? Number(nlPhase2Term) : null,
          phase2_frequency: nlMethod === 'interest_only_then_flat' ? nlPhase2Freq : null,
        },
      });
      setQuote(res);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Quote calculation failed.');
    }
  };

  const handleCreateLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nlClientId) return onToast('error', 'Select a client.');
    try {
      const created = await apiFetch<any>('/api/loans', {
        method: 'POST',
        json: {
          client_id: Number(nlClientId),
          product_id: nlProductId ? Number(nlProductId) : null,
          principal: nlPrincipal,
          interest_rate: Number(nlRate),
          interest_method: nlMethod,
          rate_period: nlMethod === 'interest_only_then_flat' ? 'loan_term' : nlRatePeriod,
          term_months: Number(nlTerm),
          repayment_frequency: nlFreq,
          phase2_term_months: nlMethod === 'interest_only_then_flat' ? Number(nlPhase2Term) : null,
          phase2_frequency: nlMethod === 'interest_only_then_flat' ? nlPhase2Freq : null,
          admin_fee: nlAdminFee,
          application_fee: nlAppFee,
          application_date: nlAppDate,
          purpose: nlPurpose,
          collateral: nlCollateral,
        },
      });
      onToast('success', `Loan ${created.loan_no} created and queued for approval.`);
      setNlPrincipal('');
      setNlPurpose('');
      setNlCollateral('');
      setQuote(null);
      loadAll();
      setTab('approvals');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to create loan.');
    }
  };

  const openEditLoan = (l: any) => {
    setEditLoan(l);
    setElForm({
      principal: centsToInput(l.principal),
      interest_rate: String(l.interest_rate),
      interest_method: l.interest_method,
      rate_period: l.rate_period || 'month',
      term_months: String(l.term_months),
      repayment_frequency: l.repayment_frequency,
      admin_fee: centsToInput(l.admin_fee),
      application_fee: centsToInput(l.application_fee || 0),
      disbursement_date: l.disbursement_date || '',
      purpose: l.purpose || '',
      collateral: l.collateral || '',
    });
  };

  const handleSaveEditLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editLoan) return;
    try {
      await apiFetch(`/api/loans/${editLoan.id}`, {
        method: 'PUT',
        json: {
          ...elForm,
          interest_rate: Number(elForm.interest_rate),
          term_months: Number(elForm.term_months),
          disbursement_date: elForm.disbursement_date || undefined,
        },
      });
      onToast('success', `Loan ${editLoan.loan_no} updated.`);
      setEditLoan(null);
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update loan.');
    }
  };

  const handleDeleteLoan = async () => {
    if (!deleteLoanTarget) return;
    try {
      await apiFetch(`/api/loans/${deleteLoanTarget.id}`, { method: 'DELETE' });
      onToast('success', `Loan ${deleteLoanTarget.loan_no} deleted.`);
      setDeleteLoanTarget(null);
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleApproveLoan = async (loan: any, action: 'Approved' | 'Declined') => {
    if (action === 'Approved') {
      setApproveDisbModal(loan);
      setApproveDisbNow(true);
      setApproveDisbDate(todayStr());
      return;
    }
    try {
      await apiFetch(`/api/loans/${loan.id}/approve`, {
        method: 'POST',
        json: { action: 'Declined' },
      });
      onToast('info', `Loan ${loan.loan_no} declined.`);
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed.');
    }
  };

  const confirmApproveLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveDisbModal) return;
    try {
      await apiFetch(`/api/loans/${approveDisbModal.id}/approve`, {
        method: 'POST',
        json: {
          action: 'Approved',
          disbursement_date: approveDisbNow ? approveDisbDate : undefined,
          method: approveDisbMethod,
        },
      });
      onToast(
        'success',
        `Loan ${approveDisbModal.loan_no} approved${approveDisbNow ? ' & disbursed' : ''}.`
      );
      setApproveDisbModal(null);
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Approval failed.');
    }
  };

  const handleBatchApprove = async (action: 'Approved' | 'Declined') => {
    const ids = Array.from(selectedPending).map(Number);
    if (ids.length === 0) return;
    try {
      await apiFetch('/api/loans/batch-approve', {
        method: 'POST',
        json: { loan_ids: ids, action },
      });
      onToast('success', `${ids.length} loans marked ${action}.`);
      setSelectedPending(new Set());
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Batch action failed.');
    }
  };

  const handleRolloverAction = async (roId: number, approve: boolean) => {
    try {
      await apiFetch(`/api/rollovers/${roId}/${approve ? 'approve' : 'reject'}`, {
        method: 'POST',
        json: approve ? { approval_date: todayStr() } : {},
      });
      onToast('success', approve ? 'Rollover approved and disbursed.' : 'Rollover rejected.');
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Rollover action failed.');
    }
  };

  const handleDisburse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disbTarget) return;
    try {
      await apiFetch(`/api/loans/${disbTarget.id}/disburse`, {
        method: 'POST',
        json: {
          amount: disbAmount,
          disbursement_date: disbDate,
          method: disbMethod,
          reference: disbRef,
          notes: disbNotes,
        },
      });
      onToast('success', `Loan ${disbTarget.loan_no} disbursed.`);
      setDisbTarget(null);
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Disbursement failed.');
    }
  };

  const handleRecordRepayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repLoanId) return;
    try {
      await apiFetch('/api/repayments', {
        method: 'POST',
        json: {
          loan_id: Number(repLoanId),
          amount: repAmount,
          payment_date: repDate,
          method: repMethod,
          reference: repRef,
          notes: repNotes,
        },
      });
      onToast('success', 'Repayment recorded and allocated.');
      setRepAmount('');
      setRepRef('');
      setRepNotes('');
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to record repayment.');
    }
  };

  const handleUpdateRepayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRep) return;
    try {
      await apiFetch(`/api/repayments/${editRep.id}`, {
        method: 'PUT',
        json: editRepForm,
      });
      onToast('success', 'Repayment updated and loan schedule recomputed.');
      setEditRep(null);
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handleDeleteRepayment = async () => {
    if (!deleteRepTarget) return;
    try {
      await apiFetch(`/api/repayments/${deleteRepTarget.id}`, { method: 'DELETE' });
      onToast('success', 'Repayment deleted and loan schedule recomputed.');
      setDeleteRepTarget(null);
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const loadStatement = async (id: string) => {
    setStmtLoanId(id);
    if (!id) {
      setStmtData(null);
      setPayoffQuote(null);
      return;
    }
    try {
      const [res, quoteRes] = await Promise.all([
        apiFetch(`/api/loans/${id}/statement`),
        apiFetch(`/api/loans/${id}/payoff`).catch(() => null),
      ]);
      setStmtData(res);
      setPayoffQuote(quoteRes);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load statement.');
    }
  };

  const fetchRepaymentPayoff = async (id: string, dt = repDate) => {
    if (!id) {
      setRepPayoffQuote(null);
      return;
    }
    try {
      const res = await apiFetch(`/api/loans/${id}/payoff?as_of=${encodeURIComponent(dt)}`);
      setRepPayoffQuote(res);
    } catch {
      setRepPayoffQuote(null);
    }
  };

  const loadSchedule = async (id: string) => {
    setSchedLoanId(id);
    if (!id) {
      setSchedData(null);
      return;
    }
    try {
      const res = await apiFetch(`/api/loans/${id}/schedule`);
      setSchedData(res);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load schedule.');
    }
  };

  const handleChargePenalty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!penTargetLoanId) return;
    try {
      await apiFetch(`/api/loans/${penTargetLoanId}/penalty`, {
        method: 'POST',
        json: {
          amount: penAmount,
          installment_no: penInstNo ? Number(penInstNo) : null,
        },
      });
      onToast('success', 'Manual penalty charged.');
      setPenModalOpen(false);
      setPenAmount('');
      setPenInstNo('');
      if (stmtLoanId) loadStatement(stmtLoanId);
      if (schedLoanId) loadSchedule(schedLoanId);
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Penalty failed.');
    }
  };

  const handleEditPenalty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPenInst) return;
    try {
      await apiFetch(`/api/installments/${editPenInst.id}/penalty`, {
        method: 'PUT',
        json: { amount: editPenAmt },
      });
      onToast('success', 'Penalty updated.');
      setEditPenInst(null);
      if (schedLoanId) loadSchedule(schedLoanId);
      if (stmtLoanId) loadStatement(stmtLoanId);
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to edit penalty.');
    }
  };

  const handleBulkLoansCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const rows = parseCsvText(await file.text());
      const res = await apiFetch<{ created_count: number; errors: any[] }>('/api/loans/bulk', {
        method: 'POST',
        json: { rows },
      });
      onToast(res.errors.length ? 'info' : 'success', `Created ${res.created_count} loans. ${res.errors.length} errors.`);
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Bulk loans import failed.');
    }
  };

  const handleBulkRepaymentsCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const rows = parseCsvText(await file.text());
      const res = await apiFetch<{ created_count: number; errors: any[] }>('/api/repayments/bulk', {
        method: 'POST',
        json: { rows },
      });
      onToast(res.errors.length ? 'info' : 'success', `Recorded ${res.created_count} repayments. ${res.errors.length} errors.`);
      loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Bulk repayments import failed.');
    }
  };

  const pendingLoans = loans.filter((l) => l.approval_status === 'Pending' && l.parent_loan_id === null);
  const readyDisburse = loans.filter((l) => l.status === 'Pending' && l.approval_status === 'Approved');
  const activeLoans = loans.filter((l) => l.status === 'Active');
  const filteredLoans = statusFilter ? loans.filter((l) => l.status === statusFilter) : loans;
  const selectedRepLoan = loans.find((l) => String(l.id) === repLoanId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Loans Management</h1>
          <p className="text-xs text-slate-500 dark:text-[#8DA6C4]">Origination, approvals, disbursements, repayments, statements &amp; amortisation</p>
        </div>
      </div>

      <TabBar
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'all', label: 'All Loans' },
          { id: 'approvals', label: 'Approvals', badge: pendingLoans.length + pendingRollovers.length },
          { id: 'new', label: 'New Loan' },
          { id: 'disburse', label: 'Disburse Funds', badge: readyDisburse.length },
          { id: 'repayment', label: 'Record Repayment' },
          { id: 'statement', label: 'Loan Statement' },
          { id: 'schedule', label: 'Amortisation Schedule' },
        ]}
      />

      {/* TAB 1: ALL LOANS */}
      {tab === 'all' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 text-sm bg-white dark:bg-[#0E1C2E] border border-slate-300 dark:border-[#1E3552] rounded-lg text-slate-900 dark:text-white"
            >
              <option value="">All Statuses</option>
              <option value="Active">Active</option>
              <option value="Pending">Pending</option>
              <option value="Closed">Closed</option>
              <option value="RolledOver">RolledOver</option>
              <option value="WrittenOff">WrittenOff</option>
              <option value="Rejected">Rejected</option>
            </select>
            {canEdit && (
              <CsvImportMenu
                label="Bulk Loans CSV"
                templateName="loans_template.csv"
                templateHeaders={['client_no', 'principal', 'interest_rate', 'interest_method', 'rate_period', 'term_months', 'repayment_frequency', 'admin_fee', 'application_fee', 'purpose', 'collateral']}
                onImport={handleBulkLoansCsv}
              />
            )}
          </div>

          <DataTable<any>
            rowKey={(r) => r.id}
            rows={filteredLoans}
            searchPlaceholder="Search loans by loan #, client, location..."
            exportName="all_loans"
            columns={[
              { key: 'loan_no', label: 'Loan #', render: (r) => <span className="font-mono font-semibold text-blue-600 dark:text-[#60A5FA]">{r.loan_no}</span> },
              {
                key: 'client',
                label: 'Client',
                csvValue: (r) => `${r.first_name} ${r.last_name}`,
                render: (r) => `${r.first_name} ${r.last_name}`,
              },
              { key: 'location', label: 'Location' },
              {
                key: 'principal',
                label: 'Principal',
                align: 'right',
                render: (r) => fmtMoney(r.principal),
                csvValue: (r) => (r.principal / 100).toFixed(2),
              },
              { key: 'interest_rate', label: 'Rate', align: 'right', render: (r) => `${Number(r.interest_rate).toFixed(1)}%` },
              { key: 'interest_method', label: 'Method' },
              { key: 'term_months', label: 'Term', align: 'right' },
              {
                key: 'outstanding_balance',
                label: 'Balance',
                align: 'right',
                render: (r) => fmtMoney(r.outstanding_balance),
                csvValue: (r) => (r.outstanding_balance / 100).toFixed(2),
              },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              { key: 'approval_status', label: 'Approval', render: (r) => <StatusBadge status={r.approval_status} /> },
              { key: 'entered_by_name', label: 'Entered By', render: (r) => r.entered_by_name || '—' },
              { key: 'approved_by_name', label: 'Approved By', render: (r) => r.approved_by_name || '—' },
              { key: 'disbursed_by_name', label: 'Disbursed By', render: (r) => r.disbursed_by_name || '—' },
            ]}
            renderActions={(l) => (
              <div className="inline-flex items-center gap-1">
                <button
                  onClick={() => {
                    loadStatement(String(l.id));
                    setTab('statement');
                  }}
                  className="px-2 py-1 text-xs rounded bg-blue-50 dark:bg-[#14263D] text-blue-600 dark:text-[#60A5FA]"
                >
                  Stmt
                </button>
                <button
                  onClick={() => {
                    loadSchedule(String(l.id));
                    setTab('schedule');
                  }}
                  className="px-2 py-1 text-xs rounded bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]"
                >
                  Sched
                </button>
                {canEdit && (
                  <button
                    onClick={() => openEditLoan(l)}
                    title="Edit Loan"
                    className="p-1.5 rounded bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                )}
                {canDelete && l.status === 'Pending' && (
                  <button
                    onClick={() => setDeleteLoanTarget(l)}
                    title="Delete Pending Loan"
                    className="p-1.5 rounded bg-rose-50 dark:bg-[#3E181E] text-rose-600 dark:text-[#F87171]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          />
        </div>
      )}

      {/* TAB 2: APPROVALS */}
      {tab === 'approvals' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Pending Loan Applications ({pendingLoans.length})</h3>
            {canApprove && selectedPending.size > 0 && (
              <div className="flex gap-2">
                <button
                  onClick={() => handleBatchApprove('Approved')}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white"
                >
                  Batch Approve ({selectedPending.size})
                </button>
                <button
                  onClick={() => handleBatchApprove('Declined')}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 text-white"
                >
                  Batch Decline ({selectedPending.size})
                </button>
              </div>
            )}
          </div>

          <DataTable<any>
            rowKey={(r) => r.id}
            rows={pendingLoans}
            selectable={canApprove}
            selectedKeys={selectedPending}
            onToggleSelect={(k) =>
              setSelectedPending((prev) => {
                const n = new Set(prev);
                if (n.has(k)) n.delete(k);
                else n.add(k);
                return n;
              })
            }
            onToggleAll={(keys) =>
              setSelectedPending((prev) =>
                keys.every((k) => prev.has(k)) ? new Set() : new Set(keys)
              )
            }
            columns={[
              { key: 'loan_no', label: 'Loan #' },
              { key: 'application_date', label: 'Applied' },
              { key: 'entered_by_name', label: 'Entered By', render: (r) => r.entered_by_name || '—' },
              { key: 'client', label: 'Client', render: (r) => `${r.first_name} ${r.last_name}` },
              { key: 'location', label: 'Location' },
              { key: 'principal', label: 'Principal', align: 'right', render: (r) => fmtMoney(r.principal) },
              { key: 'interest_rate', label: 'Rate', align: 'right', render: (r) => `${r.interest_rate}%` },
              { key: 'interest_method', label: 'Method' },
              { key: 'term_months', label: 'Term', align: 'right' },
              { key: 'purpose', label: 'Purpose' },
            ]}
            renderActions={
              canApprove
                ? (l) => (
                    <div className="inline-flex gap-1.5">
                      <button
                        onClick={() => handleApproveLoan(l, 'Approved')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-emerald-50 dark:bg-[#113825] text-emerald-700 dark:text-[#4ADE80]"
                      >
                        <Check className="w-3.5 h-3.5" /> Approve
                      </button>
                      <button
                        onClick={() => handleApproveLoan(l, 'Declined')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-rose-50 dark:bg-[#3E181E] text-rose-700 dark:text-[#F87171]"
                      >
                        <X className="w-3.5 h-3.5" /> Decline
                      </button>
                    </div>
                  )
                : undefined
            }
          />

          <div>
            <h3 className="text-sm font-bold text-amber-600 dark:text-[#FBBF24] mb-2">
              Pending Rollover Requests ({pendingRollovers.length})
            </h3>
            <DataTable<any>
              rowKey={(r) => r.id}
              rows={pendingRollovers}
              columns={[
                { key: 'original_loan_no', label: 'Original Loan' },
                { key: 'new_loan_no', label: 'New RN Loan' },
                { key: 'client', label: 'Client', render: (r) => `${r.first_name} ${r.last_name}` },
                { key: 'outstanding_balance', label: 'Rolled Balance', align: 'right', render: (r) => fmtMoney(r.outstanding_balance) },
                { key: 'rollover_fee', label: 'Fee', align: 'right', render: (r) => fmtMoney(r.rollover_fee) },
                { key: 'reason', label: 'Reason' },
              ]}
              renderActions={
                canApprove
                  ? (ro) => (
                      <div className="inline-flex gap-1.5">
                        <button
                          onClick={() => handleRolloverAction(ro.id, true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-emerald-50 dark:bg-[#113825] text-emerald-700 dark:text-[#4ADE80]"
                        >
                          <Check className="w-3.5 h-3.5" /> Approve &amp; Execute
                        </button>
                        <button
                          onClick={() => handleRolloverAction(ro.id, false)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-rose-50 dark:bg-[#3E181E] text-rose-700 dark:text-[#F87171]"
                        >
                          <X className="w-3.5 h-3.5" /> Reject
                        </button>
                      </div>
                    )
                  : undefined
              }
            />
          </div>
        </div>
      )}

      {/* TAB 3: NEW LOAN */}
      {tab === 'new' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <form
            onSubmit={handleCreateLoan}
            className="lg:col-span-2 bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">New Loan Application</h3>
              {nlClientId && (
                <span className={`text-xs font-semibold px-2.5 py-1 rounded ${isNewClient ? 'bg-blue-50 dark:bg-[#12314A] text-blue-600 dark:text-[#60A5FA]' : 'bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]'}`}>
                  {isNewClient ? 'First-time Borrower (New Client)' : 'Repeat Borrower'}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>Client *</label>
                <SearchableSelect
                  value={nlClientId}
                  onChange={setNlClientId}
                  placeholder="Search client..."
                  options={clients.map((c) => ({
                    value: c.id,
                    label: `${c.client_no} — ${c.first_name} ${c.last_name}`,
                    sub: `${c.location || ''} ${c.phone || ''}`,
                  }))}
                />
              </div>
              <div>
                <label className={labelCls}>Loan Product Template</label>
                <select
                  value={nlProductId}
                  onChange={(e) => applyProduct(e.target.value)}
                  className={inputCls}
                >
                  <option value="">-- Custom Terms --</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.interest_rate}% {p.interest_method})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Principal ($) *</label>
                <MoneyInput value={nlPrincipal} onChange={recalcFeesFromPrincipal} />
              </div>
              <div>
                <label className={labelCls}>Interest Method</label>
                <select
                  value={nlMethod}
                  onChange={(e) => setNlMethod(e.target.value)}
                  className={inputCls}
                >
                  <option value="flat">Flat</option>
                  <option value="reducing_balance">Reducing Balance</option>
                  <option value="interest_only_balloon">Interest-Only + Balloon</option>
                  <option value="interest_only_then_flat">Interest-Only Then Flat</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Interest Rate (%)</label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="0.01"
                    value={nlRate}
                    onChange={(e) => setNlRate(e.target.value)}
                    className={inputCls}
                    required
                  />
                  {presets.length > 0 && (
                    <select
                      value=""
                      onChange={(e) => e.target.value && setNlRate(e.target.value)}
                      className="px-2 py-2 text-xs bg-white dark:bg-[#09131F] border border-slate-300 dark:border-[#1E3552] rounded-lg text-blue-600 dark:text-[#60A5FA]"
                    >
                      <option value="">Presets</option>
                      {presets.map((pr) => (
                        <option key={pr.id} value={pr.rate}>
                          {pr.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
              <div>
                <label className={labelCls}>Rate Period</label>
                <select
                  value={nlMethod === 'interest_only_then_flat' ? 'loan_term' : nlRatePeriod}
                  disabled={nlMethod === 'interest_only_then_flat'}
                  onChange={(e) => setNlRatePeriod(e.target.value)}
                  className={inputCls}
                >
                  <option value="month">Per Month</option>
                  <option value="loan_term">Per Loan Term</option>
                  <option value="year">Per Year (APR)</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>
                  {nlMethod === 'interest_only_then_flat' ? 'Phase 1 Installments (IO)' : 'Term (Installments)'}
                </label>
                <input
                  type="number"
                  min="1"
                  value={nlTerm}
                  onChange={(e) => setNlTerm(e.target.value)}
                  className={inputCls}
                  required
                />
              </div>
              <div>
                <label className={labelCls}>
                  {nlMethod === 'interest_only_then_flat' ? 'Phase 1 Frequency' : 'Repayment Frequency'}
                </label>
                <select value={nlFreq} onChange={(e) => setNlFreq(e.target.value)} className={inputCls}>
                  <option value="monthly">Monthly</option>
                  <option value="biweekly">Bi-weekly</option>
                  <option value="weekly">Weekly</option>
                </select>
              </div>

              {nlMethod === 'interest_only_then_flat' && (
                <>
                  <div>
                    <label className={labelCls}>Phase 2 Installments (Flat)</label>
                    <input
                      type="number"
                      min="1"
                      value={nlPhase2Term}
                      onChange={(e) => setNlPhase2Term(e.target.value)}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Phase 2 Frequency</label>
                    <select
                      value={nlPhase2Freq}
                      onChange={(e) => setNlPhase2Freq(e.target.value)}
                      className={inputCls}
                    >
                      <option value="monthly">Monthly</option>
                      <option value="biweekly">Bi-weekly</option>
                      <option value="weekly">Weekly</option>
                    </select>
                  </div>
                </>
              )}

              <div>
                <label className={labelCls}>Admin Fee ($)</label>
                <MoneyInput value={nlAdminFee} onChange={setNlAdminFee} />
              </div>
              <div>
                <label className={labelCls}>Application Fee ($)</label>
                <MoneyInput value={nlAppFee} onChange={setNlAppFee} />
              </div>
              <div>
                <label className={labelCls}>Application Date</label>
                <input
                  type="date"
                  value={nlAppDate}
                  onChange={(e) => setNlAppDate(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Purpose</label>
                <input
                  value={nlPurpose}
                  onChange={(e) => setNlPurpose(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls}>Collateral / Security</label>
                <input
                  value={nlCollateral}
                  onChange={(e) => setNlCollateral(e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={runQuote}
                className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-blue-600 dark:text-[#60A5FA] hover:bg-slate-200 dark:hover:bg-[#1C324F]"
              >
                <Calculator className="w-4 h-4" /> Preview Schedule
              </button>
              {canEdit && (
                <button
                  type="submit"
                  className="px-5 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
                >
                  Submit Loan Application
                </button>
              )}
            </div>
          </form>

          <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">Live Quote Preview</h4>
            {!quote ? (
              <p className="text-xs text-slate-500 dark:text-[#8DA6C4]">
                Click &ldquo;Preview Schedule&rdquo; to compute exact instalments, interest, and total repayable before creating the loan.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2 rounded bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                    <div className="text-[10px] text-slate-500 dark:text-[#8DA6C4]">Principal</div>
                    <div className="text-xs font-bold font-mono text-slate-900 dark:text-white">{fmtMoney(quote.total_principal)}</div>
                  </div>
                  <div className="p-2 rounded bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                    <div className="text-[10px] text-slate-500 dark:text-[#8DA6C4]">Interest</div>
                    <div className="text-xs font-bold font-mono text-amber-600 dark:text-[#FBBF24]">{fmtMoney(quote.total_interest)}</div>
                  </div>
                  <div className="p-2 rounded bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                    <div className="text-[10px] text-slate-500 dark:text-[#8DA6C4]">Total Due</div>
                    <div className="text-xs font-bold font-mono text-blue-600 dark:text-[#60A5FA]">{fmtMoney(quote.total_repayable)}</div>
                  </div>
                </div>
                <div className="max-h-72 overflow-y-auto border border-slate-200 dark:border-[#1E3552] rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-[#14263D] text-slate-600 dark:text-[#8DA6C4]">
                      <tr>
                        <th className="px-2 py-1.5 text-left">#</th>
                        <th className="px-2 py-1.5 text-left">Due</th>
                        <th className="px-2 py-1.5 text-right">Prin</th>
                        <th className="px-2 py-1.5 text-right">Int</th>
                        <th className="px-2 py-1.5 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#172C47]">
                      {quote.schedule.map((row: any) => (
                        <tr key={row.installment_no}>
                          <td className="px-2 py-1.5">{row.installment_no}</td>
                          <td className="px-2 py-1.5">{row.due_date}</td>
                          <td className="px-2 py-1.5 text-right font-mono">{fmtMoney(row.principal_due)}</td>
                          <td className="px-2 py-1.5 text-right font-mono">{fmtMoney(row.interest_due)}</td>
                          <td className="px-2 py-1.5 text-right font-mono font-semibold text-slate-900 dark:text-white">{fmtMoney(row.total_due)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: DISBURSE FUNDS */}
      {tab === 'disburse' && (
        <div className="space-y-5">
          <div>
            <h3 className="text-sm font-bold text-emerald-600 dark:text-[#4ADE80] mb-2">
              Approved Loans Awaiting Disbursement ({readyDisburse.length})
            </h3>
            <DataTable<any>
              rowKey={(r) => r.id}
              rows={readyDisburse}
              columns={[
                { key: 'loan_no', label: 'Loan #' },
                { key: 'client', label: 'Client', render: (r) => `${r.first_name} ${r.last_name}` },
                { key: 'location', label: 'Location' },
                { key: 'principal', label: 'Principal', align: 'right', render: (r) => fmtMoney(r.principal) },
                { key: 'admin_fee', label: 'Admin Fee', align: 'right', render: (r) => fmtMoney(r.admin_fee) },
                { key: 'interest_method', label: 'Method' },
                { key: 'term_months', label: 'Term', align: 'right' },
              ]}
              renderActions={
                canEdit
                  ? (l) => (
                      <button
                        onClick={() => {
                          setDisbTarget(l);
                          setDisbAmount(centsToInput(l.principal));
                          setDisbDate(todayStr());
                          setDisbRef('');
                          setDisbNotes('');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded bg-emerald-600 text-white"
                      >
                        <Send className="w-3.5 h-3.5" /> Disburse
                      </button>
                    )
                  : undefined
              }
            />
          </div>

          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">Recent Disbursements</h3>
            <DataTable<any>
              rowKey={(r) => r.id}
              rows={disbursements}
              exportName="disbursements"
              searchPlaceholder="Search disbursements..."
              columns={[
                { key: 'disbursement_date', label: 'Date' },
                { key: 'loan_no', label: 'Loan #' },
                { key: 'client', label: 'Client', csvValue: (r) => `${r.first_name} ${r.last_name}`, render: (r) => `${r.first_name} ${r.last_name}` },
                { key: 'location', label: 'Location' },
                { key: 'amount', label: 'Amount', align: 'right', render: (r) => fmtMoney(r.amount), csvValue: (r) => (r.amount / 100).toFixed(2) },
                { key: 'method', label: 'Method' },
                { key: 'reference', label: 'Reference' },
              ]}
            />
          </div>
        </div>
      )}

      {/* TAB 5: RECORD REPAYMENT */}
      {tab === 'repayment' && (
        <div className="space-y-5">
          {canEdit && (
            <form
              onSubmit={handleRecordRepayment}
              className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-blue-600 dark:text-[#60A5FA]">Record Loan Repayment</h3>
                <CsvImportMenu
                  label="Bulk Repayments CSV"
                  templateName="repayments_template.csv"
                  templateHeaders={['loan_no', 'amount', 'payment_date', 'method', 'reference', 'notes']}
                  onImport={handleBulkRepaymentsCsv}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                <div className="md:col-span-2">
                  <label className={labelCls}>Active Loan *</label>
                  <SearchableSelect
                    value={repLoanId}
                    onChange={(val) => {
                      setRepLoanId(val);
                      fetchRepaymentPayoff(val, repDate);
                      const found = loans.find((x) => String(x.id) === val);
                      if (found && !repAmount) setRepAmount(centsToInput(found.outstanding_balance));
                    }}
                    placeholder="Select active loan..."
                    options={activeLoans.map((l) => ({
                      value: l.id,
                      label: `${l.loan_no} — ${l.first_name} ${l.last_name}`,
                      sub: `Balance: ${fmtMoney(l.outstanding_balance)} | ${l.location || ''}`,
                    }))}
                  />
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552]">
                  <div className="text-[11px] text-slate-500 dark:text-[#8DA6C4]">Scheduled Balance</div>
                  <div className="text-base font-bold font-mono tabular-nums text-blue-600 dark:text-[#60A5FA]">
                    {selectedRepLoan ? fmtMoney(selectedRepLoan.outstanding_balance) : '$0.00'}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#09131F] border border-slate-200 dark:border-[#1E3552] flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-[#8DA6C4]">Early Settlement</div>
                    <div className="text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-[#4ADE80]">
                      {repPayoffQuote ? fmtMoney(repPayoffQuote.early_settlement_total) : '$0.00'}
                    </div>
                  </div>
                  {repPayoffQuote && (
                    <button
                      type="button"
                      onClick={() => setRepAmount(centsToInput(repPayoffQuote.early_settlement_total))}
                      className="px-2 py-1 text-[11px] font-semibold rounded bg-emerald-600 text-white whitespace-nowrap"
                    >
                      Use Quote
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div>
                  <label className={labelCls}>Amount ($) *</label>
                  <MoneyInput value={repAmount} onChange={setRepAmount} />
                </div>
                <div>
                  <label className={labelCls}>Payment Date</label>
                  <input
                    type="date"
                    value={repDate}
                    onChange={(e) => {
                      setRepDate(e.target.value);
                      if (repLoanId) fetchRepaymentPayoff(repLoanId, e.target.value);
                    }}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Method</label>
                  <select value={repMethod} onChange={(e) => setRepMethod(e.target.value as any)} className={inputCls}>
                    <option value="Cash">Cash</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Mobile Money">Mobile Money</option>
                    <option value="Cheque">Cheque</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Reference</label>
                  <input value={repRef} onChange={(e) => setRepRef(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Notes</label>
                  <input value={repNotes} onChange={(e) => setRepNotes(e.target.value)} className={inputCls} />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={!repLoanId}
                  className="flex items-center gap-1.5 px-5 py-2 text-sm font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
                >
                  <DollarSign className="w-4 h-4" /> Post Repayment
                </button>
              </div>
            </form>
          )}

          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">Repayment History</h3>
            <DataTable<any>
              rowKey={(r) => r.id}
              rows={repayments}
              exportName="repayments"
              searchPlaceholder="Search repayments by loan # or client..."
              columns={[
                { key: 'payment_date', label: 'Date' },
                { key: 'loan_no', label: 'Loan #' },
                { key: 'client', label: 'Client', csvValue: (r) => `${r.first_name} ${r.last_name}`, render: (r) => `${r.first_name} ${r.last_name}` },
                { key: 'amount', label: 'Total Paid', align: 'right', render: (r) => fmtMoney(r.amount), csvValue: (r) => (r.amount / 100).toFixed(2) },
                { key: 'principal_paid', label: 'Principal', align: 'right', render: (r) => fmtMoney(r.principal_paid), csvValue: (r) => (r.principal_paid / 100).toFixed(2) },
                { key: 'interest_paid', label: 'Interest', align: 'right', render: (r) => fmtMoney(r.interest_paid), csvValue: (r) => (r.interest_paid / 100).toFixed(2) },
                { key: 'penalty_paid', label: 'Penalty', align: 'right', render: (r) => fmtMoney(r.penalty_paid), csvValue: (r) => (r.penalty_paid / 100).toFixed(2) },
                { key: 'method', label: 'Method' },
                { key: 'reference', label: 'Ref' },
              ]}
              renderActions={
                canEdit || canDelete
                  ? (r) => (
                      <div className="inline-flex gap-1">
                        {canEdit && (
                          <button
                            onClick={() => {
                              setEditRep(r);
                              setEditRepForm({
                                amount: centsToInput(r.amount),
                                payment_date: r.payment_date,
                                method: r.method,
                                reference: r.reference || '',
                                notes: r.notes || '',
                              });
                            }}
                            className="p-1.5 rounded bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            onClick={() => setDeleteRepTarget(r)}
                            className="p-1.5 rounded bg-rose-50 dark:bg-[#3E181E] text-rose-600 dark:text-[#F87171]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )
                  : undefined
              }
            />
          </div>
        </div>
      )}

      {/* TAB 6: LOAN STATEMENT */}
      {tab === 'statement' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 flex flex-wrap items-end justify-between gap-3 no-print">
            <div className="flex-1 min-w-[260px] max-w-md">
              <label className={labelCls}>Select Loan (Consolidates full rollover chain automatically)</label>
              <SearchableSelect
                value={stmtLoanId}
                onChange={loadStatement}
                placeholder="Search loan by number or client..."
                options={loans.map((l) => ({
                  value: l.id,
                  label: `${l.loan_no} — ${l.first_name} ${l.last_name}`,
                  sub: `${l.status} | Balance: ${fmtMoney(l.outstanding_balance)}`,
                }))}
              />
            </div>
            {stmtData && (
              <div className="flex gap-2">
                {canEdit && stmtData.loan.status === 'Active' && (
                  <button
                    onClick={() => {
                      setPenTargetLoanId(stmtData.loan.id);
                      setPenModalOpen(true);
                    }}
                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#3D2812] text-[#FBBF24] border border-[#F2994A]/50"
                  >
                    <AlertCircle className="w-3.5 h-3.5" /> Charge Penalty
                  </button>
                )}
                <button
                  onClick={() => {
                    const headers = ['Date', 'Description', 'Principal', 'Interest', 'Fees / Penalties', 'Payment', 'Running Balance'];
                    const rows = stmtData.rows.map((r: any) => [
                      r.date,
                      r.description,
                      r.principal_charge !== null ? fmtMoney(r.principal_charge) : '',
                      r.interest_charge !== null ? fmtMoney(r.interest_charge) : '',
                      r.fee_charge !== null ? fmtMoney(r.fee_charge) : '',
                      r.payment !== null ? fmtMoney(r.payment) : '',
                      r.balance !== null ? fmtMoney(r.balance) : '',
                    ]);
                    void downloadCsv(`loan_statement_${stmtData.loan.loan_no}.csv`, headers, rows, {
                      details: [
                        ['Loan / chain', `${stmtData.loan.loan_no}${stmtData.chain_length > 1 ? ` (${stmtData.chain_length} loans)` : ''}`],
                        ['Client', `${stmtData.loan.first_name} ${stmtData.loan.last_name} (${stmtData.loan.client_no})`],
                        ['Current total owed', fmtMoney(stmtData.balance.total)],
                        ['Principal outstanding', fmtMoney(stmtData.balance.principal)],
                        ['Interest outstanding', fmtMoney(stmtData.balance.interest)],
                        ['Arrears', fmtMoney(stmtData.arrears_amount)],
                        ['Overdue installments', String(stmtData.overdue_installments.length)],
                        ['Next installment due', stmtData.next_installment ? `${stmtData.next_installment.due_date} (${fmtMoney(stmtData.next_installment.amount_due)})` : 'Settled'],
                      ],
                    });
                  }}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]"
                >
                  <Download className="w-3.5 h-3.5" /> CSV
                </button>
                <button
                  onClick={() => {
                    const headers = ['Date', 'Description', 'Principal', 'Interest', 'Fees / Penalties', 'Payment', 'Running Balance'];
                    const rows = stmtData.rows.map((r: any) => [
                      r.date,
                      r.description,
                      r.principal_charge !== null ? fmtMoney(r.principal_charge) : '',
                      r.interest_charge !== null ? fmtMoney(r.interest_charge) : '',
                      r.fee_charge !== null ? fmtMoney(r.fee_charge) : '',
                      r.payment !== null ? fmtMoney(r.payment) : '',
                      r.balance !== null ? fmtMoney(r.balance) : '',
                    ]);
                    void printPdfReport(`Loan Statement — ${stmtData.loan.loan_no}`, headers, rows, {
                      details: [
                        ['Loan / chain', `${stmtData.loan.loan_no}${stmtData.chain_length > 1 ? ` (${stmtData.chain_length} loans)` : ''}`],
                        ['Client', `${stmtData.loan.first_name} ${stmtData.loan.last_name} (${stmtData.loan.client_no})`],
                        ['Current total owed', fmtMoney(stmtData.balance.total)],
                        ['Principal outstanding', fmtMoney(stmtData.balance.principal)],
                        ['Interest outstanding', fmtMoney(stmtData.balance.interest)],
                        ['Arrears', fmtMoney(stmtData.arrears_amount)],
                        ['Overdue installments', String(stmtData.overdue_installments.length)],
                        ['Next installment due', stmtData.next_installment ? `${stmtData.next_installment.due_date} (${fmtMoney(stmtData.next_installment.amount_due)})` : 'Settled'],
                      ],
                    });
                  }}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white"
                >
                  <Printer className="w-3.5 h-3.5" /> PDF
                </button>
              </div>
            )}
          </div>

          {stmtData && (
            <div className="space-y-4">
              <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Loan / Chain</div>
                  <div className="text-base font-bold text-slate-900 dark:text-white">
                    {stmtData.loan.loan_no}
                    {stmtData.chain_length > 1 && ` (${stmtData.chain_length} loans in chain)`}
                  </div>
                  <div className="text-xs text-blue-600 dark:text-[#60A5FA]">
                    {stmtData.loan.first_name} {stmtData.loan.last_name} ({stmtData.loan.client_no})
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Current Total Owed</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-blue-600 dark:text-[#60A5FA]">{fmtMoney(stmtData.balance.total)}</div>
                  <div className="text-[11px] text-slate-500 dark:text-[#8DA6C4]">
                    Prin: {fmtMoney(stmtData.balance.principal)} | Int: {fmtMoney(stmtData.balance.interest)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Overdue / Arrears</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-rose-600 dark:text-[#F87171]">{fmtMoney(stmtData.arrears_amount)}</div>
                  <div className="text-[11px] text-slate-500 dark:text-[#8DA6C4]">
                    {stmtData.overdue_installments.length} overdue installments
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-[#8DA6C4]">Next Installment Due</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    {stmtData.next_installment
                      ? `${stmtData.next_installment.due_date} (${fmtMoney(stmtData.next_installment.amount_due)})`
                      : 'Settled'}
                  </div>
                </div>
              </div>

              {payoffQuote && stmtData.loan.status === 'Active' && (
                <div className="bg-white dark:bg-[#0E1C2E] border border-emerald-200 dark:border-emerald-800/60 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 no-print">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-[#4ADE80]">
                      Early Settlement / Payoff Quote (As of {payoffQuote.as_of_date})
                    </div>
                    <div className="flex flex-wrap items-center gap-4 mt-1.5 text-xs text-slate-600 dark:text-[#CBD5E1]">
                      <span>Principal Remaining: <strong className="font-mono text-slate-900 dark:text-white">{fmtMoney(payoffQuote.principal_remaining)}</strong></span>
                      <span>Accrued Int: <strong className="font-mono text-slate-900 dark:text-white">{fmtMoney(payoffQuote.accrued_interest_due)}</strong></span>
                      <span>50% Unearned Int Rebate: <strong className="font-mono text-emerald-600 dark:text-[#4ADE80]">-{fmtMoney(payoffQuote.unearned_interest_rebate)}</strong></span>
                      <span>Penalties: <strong className="font-mono text-slate-900 dark:text-white">{fmtMoney(payoffQuote.penalty_remaining)}</strong></span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <div className="text-[11px] text-slate-500 dark:text-[#8DA6C4]">Net Early Payoff</div>
                      <div className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-[#4ADE80]">
                        {fmtMoney(payoffQuote.early_settlement_total)}
                      </div>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          setRepLoanId(String(stmtData.loan.id));
                          setRepAmount(centsToInput(payoffQuote.early_settlement_total));
                          setRepPayoffQuote(payoffQuote);
                          setRepNotes(`Early settlement payoff (rebate ${fmtMoney(payoffQuote.unearned_interest_rebate)})`);
                          setTab('repayment');
                        }}
                        className="px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap"
                      >
                        Settle Early
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-[#14263D] text-slate-600 dark:text-[#8DA6C4] text-xs uppercase">
                    <tr>
                      <th className="px-3 py-2.5 text-left">Date</th>
                      <th className="px-3 py-2.5 text-left">Description</th>
                      <th className="px-3 py-2.5 text-right">Principal</th>
                      <th className="px-3 py-2.5 text-right">Interest</th>
                      <th className="px-3 py-2.5 text-right">Fees / Penalties</th>
                      <th className="px-3 py-2.5 text-right">Payment</th>
                      <th className="px-3 py-2.5 text-right">Running Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#172C47]">
                    {stmtData.rows.map((r: any, i: number) => (
                      <tr key={i} className={r.is_section_header ? 'bg-slate-100 dark:bg-[#14263D] font-bold text-blue-600 dark:text-[#60A5FA]' : ''}>
                        <td className="px-3 py-2">{r.date}</td>
                        <td className="px-3 py-2">{r.description}</td>
                        <td className="px-3 py-2 text-right font-mono text-xs">{r.principal_charge !== null ? fmtMoney(r.principal_charge) : ''}</td>
                        <td className="px-3 py-2 text-right font-mono text-xs">{r.interest_charge !== null ? fmtMoney(r.interest_charge) : ''}</td>
                        <td className="px-3 py-2 text-right font-mono text-xs">{r.fee_charge !== null ? fmtMoney(r.fee_charge) : ''}</td>
                        <td className="px-3 py-2 text-right font-mono text-xs text-emerald-600 dark:text-[#4ADE80]">{r.payment !== null ? fmtMoney(r.payment) : ''}</td>
                        <td className="px-3 py-2 text-right font-mono text-xs font-semibold">{r.balance !== null ? fmtMoney(r.balance) : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 7: AMORTISATION SCHEDULE */}
      {tab === 'schedule' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#0E1C2E] border border-slate-200 dark:border-[#1E3552] rounded-xl p-4 flex flex-wrap items-end justify-between gap-3 no-print">
            <div className="flex-1 min-w-[260px] max-w-md">
              <label className={labelCls}>Select Loan for Amortisation Schedule</label>
              <SearchableSelect
                value={schedLoanId}
                onChange={loadSchedule}
                placeholder="Search loan..."
                options={loans.map((l) => ({
                  value: l.id,
                  label: `${l.loan_no} — ${l.first_name} ${l.last_name}`,
                  sub: `${l.status} | Principal: ${fmtMoney(l.principal)}`,
                }))}
              />
            </div>
            {schedData && (
              <div className="flex gap-2">
                {canEdit && schedData.loan.status === 'Active' && (
                  <button
                    onClick={() => {
                      setPenTargetLoanId(schedData.loan.id);
                      setPenModalOpen(true);
                    }}
                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-amber-50 dark:bg-[#3D2812] text-amber-700 dark:text-[#FBBF24] border border-amber-300 dark:border-[#F2994A]/50"
                  >
                    <AlertCircle className="w-3.5 h-3.5" /> Charge Manual Penalty
                  </button>
                )}
              </div>
            )}
          </div>

          {schedData && (
            <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-[#1E3552] dark:bg-[#0E1C2E] sm:grid-cols-3">
              <div><div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#8DA6C4]">Entered By</div><div className="mt-0.5 text-sm font-medium text-slate-900 dark:text-white">{schedData.loan.entered_by_name || '—'}</div></div>
              <div><div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#8DA6C4]">Approved By</div><div className="mt-0.5 text-sm font-medium text-slate-900 dark:text-white">{schedData.loan.approved_by_name || '—'}</div></div>
              <div><div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#8DA6C4]">Disbursed By</div><div className="mt-0.5 text-sm font-medium text-slate-900 dark:text-white">{schedData.loan.disbursed_by_name || '—'}</div></div>
            </div>
          )}

          {schedData && (
            <DataTable<any>
              rowKey={(r) => r.id}
              rows={schedData.schedule || []}
              exportName={`schedule_${schedData.loan.loan_no}`}
              columns={[
                { key: 'installment_no', label: '#' },
                { key: 'due_date', label: 'Due Date' },
                { key: 'opening_balance', label: 'Opening Bal', align: 'right', render: (r) => fmtMoney(r.opening_balance), csvValue: (r) => (r.opening_balance / 100).toFixed(2) },
                { key: 'principal_due', label: 'Prin Due', align: 'right', render: (r) => fmtMoney(r.principal_due), csvValue: (r) => (r.principal_due / 100).toFixed(2) },
                { key: 'interest_due', label: 'Int Due', align: 'right', render: (r) => fmtMoney(r.interest_due), csvValue: (r) => (r.interest_due / 100).toFixed(2) },
                { key: 'total_due', label: 'Total Due', align: 'right', render: (r) => fmtMoney(r.total_due), csvValue: (r) => (r.total_due / 100).toFixed(2) },
                {
                  key: 'paid',
                  label: 'Paid',
                  align: 'right',
                  render: (r) => fmtMoney(r.principal_paid + r.interest_paid + r.penalty_paid),
                  csvValue: (r) => ((r.principal_paid + r.interest_paid + r.penalty_paid) / 100).toFixed(2),
                },
                { key: 'penalty_charged', label: 'Penalty', align: 'right', render: (r) => fmtMoney(r.penalty_charged), csvValue: (r) => (r.penalty_charged / 100).toFixed(2) },
                { key: 'running_balance', label: 'Remaining', align: 'right', render: (r) => fmtMoney(r.running_balance), csvValue: (r) => (r.running_balance / 100).toFixed(2) },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              ]}
              renderActions={
                canEdit
                  ? (inst) => (
                      <button
                        onClick={() => {
                          setEditPenInst(inst);
                          setEditPenAmt(centsToInput(inst.penalty_charged));
                        }}
                        className="px-2 py-1 text-xs rounded bg-slate-100 dark:bg-[#14263D] text-amber-600 dark:text-[#FBBF24]"
                      >
                        Edit Pen.
                      </button>
                    )
                  : undefined
              }
            />
          )}
        </div>
      )}

      {/* Modals */}
      <Modal
        open={Boolean(approveDisbModal)}
        title={`Approve Loan ${approveDisbModal?.loan_no}`}
        onClose={() => setApproveDisbModal(null)}
        widthClass="max-w-md"
      >
        <form onSubmit={confirmApproveLoan} className="space-y-4">
          <p className="text-sm text-slate-700 dark:text-[#CBD5E1]">
            Client: <strong>{approveDisbModal?.first_name} {approveDisbModal?.last_name}</strong> — Principal:{' '}
            <strong>{fmtMoney(approveDisbModal?.principal)}</strong>
          </p>
          <label className="flex items-center gap-2 text-sm text-slate-900 dark:text-white cursor-pointer">
            <input
              type="checkbox"
              checked={approveDisbNow}
              onChange={(e) => setApproveDisbNow(e.target.checked)}
            />
            Disburse funds immediately upon approval
          </label>
          {approveDisbNow && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>Disbursement Date</label>
                <input
                  type="date"
                  value={approveDisbDate}
                  onChange={(e) => setApproveDisbDate(e.target.value)}
                  className={inputCls}
                  required
                />
              </div>
              <div>
                <label className={labelCls}>Method</label>
                <select
                  value={approveDisbMethod}
                  onChange={(e) => setApproveDisbMethod(e.target.value as any)}
                  className={inputCls}
                >
                  <option value="Cash">Cash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Mobile Money">Mobile Money</option>
                  <option value="Cheque">Cheque</option>
                </select>
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setApproveDisbModal(null)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 text-white">
              Confirm Approval
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(editLoan)}
        title={`Edit Loan ${editLoan?.loan_no} (${editLoan?.status})`}
        onClose={() => setEditLoan(null)}
        widthClass="max-w-xl"
      >
        <form onSubmit={handleSaveEditLoan} className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Principal ($)</label>
            <MoneyInput value={elForm.principal || ''} onChange={(v) => setElForm({ ...elForm, principal: v })} />
          </div>
          <div>
            <label className={labelCls}>Interest Rate (%)</label>
            <input
              type="number"
              step="0.01"
              value={elForm.interest_rate || ''}
              onChange={(e) => setElForm({ ...elForm, interest_rate: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Method</label>
            <select
              value={elForm.interest_method || 'flat'}
              onChange={(e) => setElForm({ ...elForm, interest_method: e.target.value })}
              className={inputCls}
            >
              <option value="flat">flat</option>
              <option value="reducing_balance">reducing_balance</option>
              <option value="interest_only_balloon">interest_only_balloon</option>
              <option value="interest_only_then_flat">interest_only_then_flat</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Term</label>
            <input
              type="number"
              min="1"
              value={elForm.term_months || ''}
              onChange={(e) => setElForm({ ...elForm, term_months: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Frequency</label>
            <select
              value={elForm.repayment_frequency || 'monthly'}
              onChange={(e) => setElForm({ ...elForm, repayment_frequency: e.target.value })}
              className={inputCls}
            >
              <option value="monthly">monthly</option>
              <option value="biweekly">biweekly</option>
              <option value="weekly">weekly</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Disbursement Date</label>
            <input
              type="date"
              value={elForm.disbursement_date || ''}
              onChange={(e) => setElForm({ ...elForm, disbursement_date: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Admin Fee ($)</label>
            <MoneyInput value={elForm.admin_fee || '0'} onChange={(v) => setElForm({ ...elForm, admin_fee: v })} />
          </div>
          <div>
            <label className={labelCls}>Application Fee ($)</label>
            <MoneyInput value={elForm.application_fee || '0'} onChange={(v) => setElForm({ ...elForm, application_fee: v })} />
          </div>
          <div className="col-span-2 flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditLoan(null)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white">
              Save &amp; Recalculate
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(disbTarget)}
        title={`Disburse Loan ${disbTarget?.loan_no}`}
        onClose={() => setDisbTarget(null)}
        widthClass="max-w-md"
      >
        <form onSubmit={handleDisburse} className="space-y-3">
          <div>
            <label className={labelCls}>Disbursement Amount ($)</label>
            <MoneyInput value={disbAmount} onChange={setDisbAmount} />
          </div>
          <div>
            <label className={labelCls}>Disbursement Date</label>
            <input type="date" value={disbDate} onChange={(e) => setDisbDate(e.target.value)} className={inputCls} required />
          </div>
          <div>
            <label className={labelCls}>Method</label>
            <select value={disbMethod} onChange={(e) => setDisbMethod(e.target.value as any)} className={inputCls}>
              <option value="Cash">Cash</option>
              <option value="Bank Transfer">Bank Transfer</option>
              <option value="Mobile Money">Mobile Money</option>
              <option value="Cheque">Cheque</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Reference</label>
            <input value={disbRef} onChange={(e) => setDisbRef(e.target.value)} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setDisbTarget(null)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-600 text-white">
              Disburse Funds
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(editRep)}
        title="Edit Repayment (Recomputes Schedule)"
        onClose={() => setEditRep(null)}
        widthClass="max-w-md"
      >
        <form onSubmit={handleUpdateRepayment} className="space-y-3">
          <div>
            <label className={labelCls}>Amount ($)</label>
            <MoneyInput value={editRepForm.amount || ''} onChange={(v) => setEditRepForm({ ...editRepForm, amount: v })} />
          </div>
          <div>
            <label className={labelCls}>Payment Date</label>
            <input type="date" value={editRepForm.payment_date || ''} onChange={(e) => setEditRepForm({ ...editRepForm, payment_date: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Method</label>
            <select value={editRepForm.method || 'Cash'} onChange={(e) => setEditRepForm({ ...editRepForm, method: e.target.value })} className={inputCls}>
              <option value="Cash">Cash</option>
              <option value="Bank Transfer">Bank Transfer</option>
              <option value="Mobile Money">Mobile Money</option>
              <option value="Cheque">Cheque</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Reference</label>
            <input value={editRepForm.reference || ''} onChange={(e) => setEditRepForm({ ...editRepForm, reference: e.target.value })} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditRep(null)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white">
              Save Changes
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={penModalOpen} title="Charge Manual Penalty" onClose={() => setPenModalOpen(false)} widthClass="max-w-sm">
        <form onSubmit={handleChargePenalty} className="space-y-3">
          <div>
            <label className={labelCls}>Penalty Amount ($) *</label>
            <MoneyInput value={penAmount} onChange={setPenAmount} />
          </div>
          <div>
            <label className={labelCls}>Installment # (optional; blank = earliest open)</label>
            <input type="number" min="1" value={penInstNo} onChange={(e) => setPenInstNo(e.target.value)} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPenModalOpen(false)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]">Cancel</button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-amber-500 text-white">Charge Penalty</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(editPenInst)} title={`Edit Penalty — Installment #${editPenInst?.installment_no}`} onClose={() => setEditPenInst(null)} widthClass="max-w-sm">
        <form onSubmit={handleEditPenalty} className="space-y-3">
          <div>
            <label className={labelCls}>New Penalty Amount ($)</label>
            <MoneyInput value={editPenAmt} onChange={setEditPenAmt} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditPenInst(null)} className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-[#14263D] text-slate-700 dark:text-[#CBD5E1]">Cancel</button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white">Update Penalty</button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteLoanTarget)}
        title="Delete Pending Loan"
        danger
        message={`Delete pending loan ${deleteLoanTarget?.loan_no}?`}
        confirmLabel="Delete Loan"
        onConfirm={handleDeleteLoan}
        onCancel={() => setDeleteLoanTarget(null)}
      />

      <ConfirmModal
        open={Boolean(deleteRepTarget)}
        title="Delete Repayment"
        danger
        message={`Delete repayment of ${fmtMoney(deleteRepTarget?.amount)} on ${deleteRepTarget?.payment_date}? The loan schedule and GL entries will be recalculated.`}
        confirmLabel="Delete Repayment"
        onConfirm={handleDeleteRepayment}
        onCancel={() => setDeleteRepTarget(null)}
      />
    </div>
  );
}
