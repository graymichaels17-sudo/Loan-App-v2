import { store, Client, nextId, nextSequenceNumber, nowIso, todayIso } from '../store.js';
import { roundCents, round2 } from '../money.js';

export function createClient(data: Partial<Client>, userId: number | null = null): number {
  const first = (data.first_name || '').trim();
  const last = (data.last_name || '').trim();
  if (!first || !last) throw new Error('First name and last name are required.');
  const natId = data.national_id ? data.national_id.trim() : null;
  if (natId && store.clients.some((c) => c.national_id === natId)) {
    throw new Error(`A client with National ID '${natId}' already exists.`);
  }
  const client_no = nextSequenceNumber(store.clients, 'client_no', 'CLI');
  const id = nextId('clients');
  store.clients.push({
    id,
    client_no,
    first_name: first,
    last_name: last,
    national_id: natId,
    gender: data.gender || null,
    location: data.location || null,
    phone: data.phone || null,
    address: data.address || null,
    occupation: data.occupation || null,
    average_income: data.average_income != null ? roundCents(data.average_income) : null,
    guarantor: data.guarantor || null,
    guarantor_phone: data.guarantor_phone || null,
    date_registered: data.date_registered || todayIso(),
    status: data.status || 'Active',
    notes: data.notes || null,
    created_by: userId,
    created_at: nowIso(),
  });
  return id;
}

export function updateClient(clientId: number, data: Partial<Client>) {
  const client = store.clients.find((c) => c.id === clientId);
  if (!client) throw new Error('Client not found.');
  if (data.national_id !== undefined) {
    const natId = data.national_id ? data.national_id.trim() : null;
    if (natId && store.clients.some((c) => c.national_id === natId && c.id !== clientId)) {
      throw new Error(`A client with National ID '${natId}' already exists.`);
    }
    client.national_id = natId;
  }
  if (data.first_name !== undefined) client.first_name = data.first_name.trim();
  if (data.last_name !== undefined) client.last_name = data.last_name.trim();
  if (data.gender !== undefined) client.gender = data.gender;
  if (data.location !== undefined) client.location = data.location;
  if (data.phone !== undefined) client.phone = data.phone;
  if (data.address !== undefined) client.address = data.address;
  if (data.occupation !== undefined) client.occupation = data.occupation;
  if (data.average_income !== undefined) {
    client.average_income = data.average_income != null ? roundCents(data.average_income) : null;
  }
  if (data.guarantor !== undefined) client.guarantor = data.guarantor;
  if (data.guarantor_phone !== undefined) client.guarantor_phone = data.guarantor_phone;
  if (data.status !== undefined) client.status = data.status;
  if (data.notes !== undefined) client.notes = data.notes;
}

export function getClient(clientId: number): Client | undefined {
  return store.clients.find((c) => c.id === clientId);
}

export function getClientByNo(clientNo: string): Client | undefined {
  const s = clientNo.trim();
  return store.clients.find((c) => c.client_no === s);
}

export function listClients(search = '', status?: string): Client[] {
  const s = search.trim().toLowerCase();
  return store.clients
    .filter((c) => {
      if (status && c.status !== status) return false;
      if (s) {
        const hay = [
          c.first_name,
          c.last_name,
          c.client_no,
          c.national_id || '',
          c.phone || '',
          c.location || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(s)) return false;
      }
      return true;
    })
    .sort((a, b) => b.id - a.id);
}

export function deleteClient(clientId: number) {
  const active = store.loans.some(
    (l) => l.client_id === clientId && (l.status === 'Active' || l.status === 'Pending')
  );
  if (active) throw new Error('Cannot delete a client with active or pending loans.');
  store.clients = store.clients.filter((c) => c.id !== clientId);
}

export function clientLoanHistory(clientId: number) {
  return store.loans.filter((l) => l.client_id === clientId).sort((a, b) => b.id - a.id);
}

function diffDays(dateA: string, dateB: string): number {
  const a = new Date(`${dateA}T00:00:00Z`).getTime();
  const b = new Date(`${dateB}T00:00:00Z`).getTime();
  return Math.round((a - b) / 86400000);
}

export function clientPaymentBehavior(clientId: number) {
  const loans = clientLoanHistory(clientId);
  const allInstallments: Array<{
    loan_id: number;
    loan_no: string;
    installment_no: number;
    due_date: string;
    amount_due: number;
    amount_paid: number;
    paid_date: string | null;
    days_late: number | null;
    status: string;
  }> = [];
  const paymentAmounts: number[] = [];

  for (const loan of loans) {
    const schedule = store.repayment_schedule
      .filter((rs) => rs.loan_id === loan.id)
      .sort((a, b) => (a.due_date !== b.due_date ? a.due_date.localeCompare(b.due_date) : a.installment_no - b.installment_no));
    const repayments = store.repayments
      .filter((r) => r.loan_id === loan.id)
      .sort((a, b) => (a.payment_date !== b.payment_date ? a.payment_date.localeCompare(b.payment_date) : a.id - b.id));

    for (const r of repayments) paymentAmounts.push(r.amount);

    const cumPaidByDate: Array<[number, string]> = [];
    let running = 0;
    for (const r of repayments) {
      running += r.amount;
      cumPaidByDate.push([running, r.payment_date]);
    }

    let cumDue = 0;
    for (const inst of schedule) {
      const totalDue = inst.principal_due + inst.interest_due + inst.penalty_charged;
      const amountPaid = inst.principal_paid + inst.interest_paid + inst.penalty_paid;
      cumDue += totalDue;

      let paidDate: string | null = null;
      if (inst.status === 'Paid') {
        for (const [cumPaid, pDate] of cumPaidByDate) {
          if (cumPaid >= cumDue) {
            paidDate = pDate;
            break;
          }
        }
      } else if (inst.status === 'PartiallyPaid' && repayments.length > 0) {
        paidDate = repayments[repayments.length - 1].payment_date;
      }

      const daysLate = paidDate ? diffDays(paidDate, inst.due_date) : null;
      allInstallments.push({
        loan_id: loan.id,
        loan_no: loan.loan_no,
        installment_no: inst.installment_no,
        due_date: inst.due_date,
        amount_due: roundCents(totalDue),
        amount_paid: roundCents(amountPaid),
        paid_date: paidDate,
        days_late: daysLate,
        status: inst.status,
      });
    }
  }

  const settled = allInstallments.filter((i) => i.status === 'Paid' && i.days_late !== null);
  const onTimeCount = settled.filter((i) => (i.days_late ?? 0) <= 0).length;
  const lateCount = settled.filter((i) => (i.days_late ?? 0) > 0).length;
  const lateDays = settled.filter((i) => (i.days_late ?? 0) > 0).map((i) => i.days_late as number);

  return {
    installments: allInstallments,
    summary: {
      total_settled: settled.length,
      on_time_count: onTimeCount,
      late_count: lateCount,
      on_time_rate: settled.length ? round2((100 * onTimeCount) / settled.length) : null,
      avg_days_late: lateDays.length ? round2(lateDays.reduce((a, b) => a + b, 0) / lateDays.length) : 0,
      avg_payment_amount: paymentAmounts.length
        ? roundCents(paymentAmounts.reduce((a, b) => a + b, 0) / paymentAmounts.length)
        : 0,
      largest_payment: paymentAmounts.length ? Math.max(...paymentAmounts) : 0,
      smallest_payment: paymentAmounts.length ? Math.min(...paymentAmounts) : 0,
      total_payments: paymentAmounts.length,
    },
  };
}
