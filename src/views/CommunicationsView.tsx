import React, { useEffect, useState } from 'react';
import { MessageCircle, Send, Users, RefreshCw } from 'lucide-react';
import { apiFetch, fmtMoney, todayStr } from '../lib/api';
import { DataTable, StatusBadge, inputCls, labelCls } from '../components/ui/Common';

interface Communication {
  id: number;
  channel: 'SMS' | 'WhatsApp';
  recipient_phone: string;
  client_id: number | null;
  loan_id: number | null;
  client_name: string;
  loan_no: string;
  template_key: string;
  body: string;
  status: 'Queued' | 'Sent' | 'Failed';
  provider_message_id: string | null;
  error: string | null;
  created_at: string;
  sent_at: string | null;
}

export function CommunicationsView({
  onToast,
}: {
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}) {
  const [messages, setMessages] = useState<Communication[]>([]);
  const [status, setStatus] = useState<any>(null);
  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [recipient, setRecipient] = useState('');
  const [body, setBody] = useState('');
  const [channel, setChannel] = useState<'WhatsApp' | 'SMS'>('WhatsApp');
  const [templateKey, setTemplateKey] = useState('custom');
  const [waRecipient, setWaRecipient] = useState('');
  const [waPhoneNumberId, setWaPhoneNumberId] = useState('');
  const [waAccessToken, setWaAccessToken] = useState('');
  const [waApiVersion, setWaApiVersion] = useState('v22.0');
  const [waMode, setWaMode] = useState<'text' | 'template'>('text');
  const [waTestPhone, setWaTestPhone] = useState('');
  const [waBusy, setWaBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [communications, clientList] = await Promise.all([
        apiFetch<{ messages: Communication[]; whatsapp_status: any }>('/api/communications'),
        apiFetch<any[]>('/api/clients'),
      ]);
      setMessages(communications.messages || []);
      setStatus(communications.whatsapp_status || null);
      setWaRecipient(communications.whatsapp_status?.recipient_phone || '');
      setWaPhoneNumberId(communications.whatsapp_status?.phone_number_id_override || '');
      setWaApiVersion(communications.whatsapp_status?.api_version || 'v22.0');
      setWaMode(communications.whatsapp_status?.message_mode === 'template' ? 'template' : 'text');
      setClients(clientList || []);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load communications.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const selectTemplate = (key: string) => {
    setTemplateKey(key);
    if (key === 'payment_reminder') {
      setBody(`Dear client, this is a reminder that a loan payment is due soon. Please contact us or use the official payment channel.`);
    } else if (key === 'arrears') {
      setBody(`Dear client, your loan account is overdue. Please contact us to arrange payment and avoid further penalties.`);
    } else if (key === 'payment_confirmation') {
      setBody(`Your repayment has been received. Thank you for keeping your account up to date.`);
    } else {
      setBody('');
    }
  };

  const saveWhatsAppConfig = async (event: React.FormEvent) => {
    event.preventDefault();
    setWaBusy(true);
    try {
      await apiFetch('/api/communications/whatsapp/config', {
        method: 'PUT',
        json: {
          recipient_phone: waRecipient,
          phone_number_id_override: waPhoneNumberId,
          access_token_override: waAccessToken || '••••••••',
          api_version: waApiVersion,
          message_mode: waMode,
        },
      });
      setWaAccessToken('');
      onToast('success', 'WhatsApp configuration saved.');
      await load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save WhatsApp configuration.');
    } finally {
      setWaBusy(false);
    }
  };

  const testWhatsApp = async () => {
    if (!waTestPhone.trim()) {
      onToast('error', 'Enter a WhatsApp test recipient first.');
      return;
    }
    setWaBusy(true);
    try {
      await apiFetch('/api/communications/whatsapp/test', {
        method: 'POST',
        json: { recipient_phone: waTestPhone },
      });
      onToast('success', 'WhatsApp test message sent.');
      await load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'WhatsApp test failed.');
    } finally {
      setWaBusy(false);
    }
  };

  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiFetch('/api/communications/send', {
        method: 'POST',
        json: {
          channel,
          recipient_phone: recipient,
          template_key: templateKey,
          body,
        },
      });
      onToast('success', `${channel} message sent successfully.`);
      setRecipient('');
      setBody('');
      setTemplateKey('custom');
      await load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Message failed.');
    }
  };

  const dueToday = Number(status?.due_today_count || 0);
  const overdue = Number(status?.overdue_count || 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <MessageCircle className="w-5 h-5 text-emerald-600" /> Communications
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Send client reminders and track WhatsApp/SMS delivery.
          </p>
        </div>
        <button onClick={load} className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500">Due today</div>
          <div className="mt-1 text-xl font-bold text-amber-600">{dueToday} clients</div>
          <div className="text-xs text-slate-500">{fmtMoney(status?.due_today_total)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500">Overdue accounts</div>
          <div className="mt-1 text-xl font-bold text-rose-600">{overdue} loans</div>
          <div className="text-xs text-slate-500">{fmtMoney(status?.overdue_total)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500">WhatsApp provider</div>
          <div className="mt-1 text-sm font-bold">
            {status?.credentials_ready ? 'Credentials ready' : 'Not configured'}
          </div>
          <div className="text-xs text-slate-500">{status?.credentials_source || 'missing'} · {status?.today_date || todayStr()}</div>
          {status?.credential_error && (
            <div className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">{status.credential_error}</div>
          )}
        </div>
      </div>

      <form onSubmit={saveWhatsAppConfig} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold">WhatsApp Cloud API setup</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Use a real Meta System User token and the Phone Number ID from your WhatsApp Business app.
            </p>
          </div>
          {status?.last_status && (
            <span className="text-[11px] font-mono text-slate-500">
              Last result: {status.last_status}
              {status.last_error ? ` - ${status.last_error}` : ''}
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          <div>
            <label className={labelCls}>Phone Number ID</label>
            <input value={waPhoneNumberId} onChange={(e) => setWaPhoneNumberId(e.target.value)} placeholder="Digits only" className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Access token</label>
            <input type="password" value={waAccessToken} onChange={(e) => setWaAccessToken(e.target.value)} placeholder={status?.access_token_override ? 'Saved token (leave unchanged)' : 'Paste Meta access token'} className={inputCls} autoComplete="off" />
          </div>
          <div>
            <label className={labelCls}>Default recipient</label>
            <input value={waRecipient} onChange={(e) => setWaRecipient(e.target.value)} placeholder="263771234567" className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Graph API version</label>
            <input value={waApiVersion} onChange={(e) => setWaApiVersion(e.target.value)} placeholder="v22.0" className={inputCls} />
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className={labelCls}>Message mode</label>
            <select value={waMode} onChange={(e) => setWaMode(e.target.value as 'text' | 'template')} className={`${inputCls} w-44`}>
              <option value="text">Plain text</option>
              <option value="template">Approved template</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Test recipient</label>
            <input value={waTestPhone} onChange={(e) => setWaTestPhone(e.target.value)} placeholder="263771234567" className={`${inputCls} w-48`} />
          </div>
          <button type="submit" disabled={waBusy} className="px-3 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white disabled:opacity-50">
            Save configuration
          </button>
          <button type="button" disabled={waBusy} onClick={testWhatsApp} className="px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white disabled:opacity-50">
            Send test
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <form onSubmit={handleSend} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <h2 className="text-sm font-bold">Send a message</h2>
          <div>
            <label className={labelCls}>Channel</label>
            <select value={channel} onChange={(e) => setChannel(e.target.value as 'WhatsApp' | 'SMS')} className={inputCls}>
              <option>WhatsApp</option>
              <option>SMS</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Template</label>
            <select value={templateKey} onChange={(e) => selectTemplate(e.target.value)} className={inputCls}>
              <option value="custom">Custom message</option>
              <option value="payment_reminder">Payment reminder</option>
              <option value="arrears">Arrears notice</option>
              <option value="payment_confirmation">Payment confirmation</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Recipient phone</label>
            <input value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="0771234567" className={inputCls} required />
            <div className="mt-2 flex flex-wrap gap-1">
              {clients.slice(0, 5).map((client) => client.phone ? (
                <button key={client.id} type="button" onClick={() => setRecipient(client.phone)} className="px-2 py-1 text-[11px] rounded bg-slate-100 dark:bg-slate-800">
                  {client.first_name} {client.last_name}
                </button>
              ) : null)}
            </div>
          </div>
          <div>
            <label className={labelCls}>Message</label>
            <textarea value={body} onChange={(e) => setBody(e.target.value)} className={`${inputCls} min-h-28`} required />
          </div>
          <button type="submit" className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white">
            <Send className="w-3.5 h-3.5" /> Send message
          </button>
        </form>

        <div className="xl:col-span-2">
          <DataTable<Communication>
            rows={messages}
            rowKey={(row) => row.id}
            searchPlaceholder="Search communication history..."
            exportName="communication_history"
            columns={[
              { key: 'created_at', label: 'Created', render: (row) => row.created_at.slice(0, 16).replace('T', ' ') },
              { key: 'channel', label: 'Channel' },
              { key: 'client_name', label: 'Client' },
              { key: 'loan_no', label: 'Loan #' },
              { key: 'recipient_phone', label: 'Phone' },
              { key: 'template_key', label: 'Template' },
              { key: 'status', label: 'Status', render: (row) => <StatusBadge status={row.status} /> },
              { key: 'body', label: 'Message' },
            ]}
          />
        </div>
      </div>
    </div>
  );
}
