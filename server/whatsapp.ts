import fs from 'fs';
import path from 'path';
import { store, nowIso, persistStore } from './store.js';
import * as reports from './models/reports.js';

export interface WhatsAppConfig {
  enabled: boolean;
  recipient_phone: string;
  send_time: string; // HH:MM in Africa/Harare (24h)
  message_mode: 'template' | 'text';
  template_name: string;
  template_lang: string;
  include_overdue: boolean;
  access_token_override?: string;
  phone_number_id_override?: string;
  api_version: string;
  last_sent_date: string;
  last_sent_at: string;
  last_status: string;
  last_error: string;
}

/**
 * Load key=value pairs from .env in project root without overwriting existing process.env vars.
 */
export function loadDotEnv(): void {
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (!fs.existsSync(envPath)) return;
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore .env read errors
  }
}

export function harareDateAndTime(): { date: string; time: string } {
  const now = new Date();
  const dateFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Harare',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const timeFmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Harare',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return {
    date: dateFmt.format(now), // YYYY-MM-DD
    time: timeFmt.format(now), // HH:MM
  };
}

export function normalizePhoneForWhatsApp(raw: string): string {
  // Meta Cloud API expects digits only with country code, e.g. 263771234567
  let digits = String(raw || '').replace(/[^\d]/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  // Convenience for Zimbabwe local 07... numbers
  if (digits.startsWith('0') && digits.length === 10) {
    digits = `263${digits.slice(1)}`;
  }
  return digits;
}

export function getWhatsAppConfig(): WhatsAppConfig {
  const cd = store.company_details || {};
  return {
    enabled: cd.whatsapp_enabled === 'true',
    recipient_phone: cd.whatsapp_recipient_phone || '',
    send_time: cd.whatsapp_send_time || '08:00',
    message_mode: cd.whatsapp_message_mode === 'text' ? 'text' : 'template',
    template_name: cd.whatsapp_template_name || 'due_clients_report',
    template_lang: cd.whatsapp_template_lang || 'en_US',
    include_overdue: cd.whatsapp_include_overdue !== 'false',
    access_token_override: cd.whatsapp_access_token ? '••••••••' : '',
    phone_number_id_override: cd.whatsapp_phone_number_id || '',
    api_version: process.env.WHATSAPP_API_VERSION || cd.whatsapp_api_version || 'v22.0',
    last_sent_date: cd.whatsapp_last_sent_date || '',
    last_sent_at: cd.whatsapp_last_sent_at || '',
    last_status: cd.whatsapp_last_status || '',
    last_error: cd.whatsapp_last_error || '',
  };
}

export function updateWhatsAppConfig(patch: Partial<WhatsAppConfig>): WhatsAppConfig {
  const cd = store.company_details;
  if (patch.enabled !== undefined) cd.whatsapp_enabled = patch.enabled ? 'true' : 'false';
  if (patch.recipient_phone !== undefined) cd.whatsapp_recipient_phone = String(patch.recipient_phone).trim();
  if (patch.send_time !== undefined) {
    const clean = String(patch.send_time).trim();
    cd.whatsapp_send_time = /^\d{2}:\d{2}$/.test(clean) ? clean : '08:00';
  }
  if (patch.message_mode !== undefined) {
    cd.whatsapp_message_mode = patch.message_mode === 'text' ? 'text' : 'template';
  }
  if (patch.template_name !== undefined) {
    cd.whatsapp_template_name = String(patch.template_name).trim() || 'due_clients_report';
  }
  if (patch.template_lang !== undefined) {
    cd.whatsapp_template_lang = String(patch.template_lang).trim() || 'en_US';
  }
  if (patch.include_overdue !== undefined) {
    cd.whatsapp_include_overdue = patch.include_overdue ? 'true' : 'false';
  }
  if (patch.access_token_override !== undefined && patch.access_token_override !== '••••••••') {
    cd.whatsapp_access_token = String(patch.access_token_override).trim();
  }
  if (patch.phone_number_id_override !== undefined) {
    cd.whatsapp_phone_number_id = String(patch.phone_number_id_override).trim();
  }
  if (patch.api_version !== undefined) {
    cd.whatsapp_api_version = String(patch.api_version).trim() || 'v22.0';
  }
  if (patch.phone_number_id_override !== undefined || patch.access_token_override !== undefined) {
    const nextToken = patch.access_token_override && patch.access_token_override !== '••••••••'
      ? String(patch.access_token_override)
      : cd.whatsapp_access_token || '';
    const nextPhoneId = patch.phone_number_id_override !== undefined
      ? String(patch.phone_number_id_override)
      : cd.whatsapp_phone_number_id || '';
    if (nextToken || nextPhoneId) {
      validateWhatsAppCredentials(nextToken, nextPhoneId);
    }
  }
  persistStore();
  return getWhatsAppConfig();
}

function cleanToken(raw: string): string {
  return String(raw || '').trim().replace(/^Bearer\s+/i, '').replace(/\s+/g, '');
}

function metaWhatsAppError(parsed: any, status: number): string {
  const code = Number(parsed?.error?.code || 0);
  const message = String(parsed?.error?.message || '');
  if (code === 190 || /OAuth|access token|parse access token/i.test(message)) {
    return 'Invalid or expired Meta OAuth access token. Generate a valid WhatsApp Cloud API token, then save it again.';
  }
  if (/phone.*number.*id|Unsupported post request/i.test(message)) {
    return 'Invalid WhatsApp Phone Number ID or the app token is not authorized for this number.';
  }
  return message || `Meta API error (${status})`;
}

export function validateWhatsAppCredentials(accessToken: string, phoneNumberId: string): void {
  const token = cleanToken(accessToken);
  const phoneId = String(phoneNumberId || '').trim();
  if (!token) throw new Error('WhatsApp access token is required.');
  if (/^(your_|replace_|test_|dummy_|example|••)/i.test(token) || token.toLowerCase().includes('access_token')) {
    throw new Error('The WhatsApp access token is a placeholder, not a valid Meta OAuth token.');
  }
  if (!/^[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error('The WhatsApp access token contains invalid characters or whitespace.');
  }
  if (!/^\d+$/.test(phoneId)) {
    throw new Error('WhatsApp Phone Number ID must contain digits only.');
  }
}

function resolveCredentials(): { accessToken: string; phoneNumberId: string; apiVersion: string; source: 'env' | 'settings' | 'missing' } {
  if (!process.env.WHATSAPP_ACCESS_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID) {
    loadDotEnv();
  }
  const envToken = cleanToken(process.env.WHATSAPP_ACCESS_TOKEN || '');
  const envPhoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const cd = store.company_details || {};
  const setToken = cleanToken(cd.whatsapp_access_token || '');
  const setPhoneId = (cd.whatsapp_phone_number_id || '').trim();
  const apiVersion = (process.env.WHATSAPP_API_VERSION || cd.whatsapp_api_version || 'v22.0').trim();

  const accessToken = envToken || setToken;
  const phoneNumberId = envPhoneId || setPhoneId;
  const source = envToken && envPhoneId ? 'env' : accessToken && phoneNumberId ? 'settings' : 'missing';
  return { accessToken, phoneNumberId, apiVersion, source };
}

export function getWhatsAppStatusSummary() {
  const { date } = harareDateAndTime();
  const cfg = getWhatsAppConfig();
  const creds = resolveCredentials();
  const due = reports.clientsDuePerDayReport(date);
  const arrears = reports.arrearsReport(date);
  const arrearsTotal = arrears.reduce((s, r) => s + r.amount_overdue, 0);
  let credentialError = '';
  if (creds.source !== 'missing') {
    try {
      validateWhatsAppCredentials(creds.accessToken, creds.phoneNumberId);
    } catch (err) {
      credentialError = err instanceof Error ? err.message : String(err);
    }
  }
  return {
    ...cfg,
    env_configured: Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
    credentials_ready: creds.source !== 'missing' && !credentialError,
    credential_error: credentialError,
    credentials_source: creds.source,
    today_date: date,
    due_today_count: due.count,
    due_today_total: due.total,
    overdue_count: arrears.length,
    overdue_total: arrearsTotal,
    preview_text: buildDueReportPayload(date, cfg.include_overdue).textBody,
  };
}

function fmtMoneyVal(cents: number, sym: string): string {
  const val = (Number(cents || 0) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sym}${val}`;
}

export function buildDueReportPayload(asOfDate?: string, includeOverdue = true) {
  const date = asOfDate || harareDateAndTime().date;
  const cd = store.company_details || {};
  const sym = cd.currency_symbol || '$';
  const companyName = cd.trading_name || cd.company_name || 'Microfinance Manager';

  const dueToday = reports.clientsDuePerDayReport(date);
  const arrears = includeOverdue ? reports.arrearsReport(date) : [];
  const arrearsTotal = arrears.reduce((s, r) => s + r.amount_overdue, 0);

  const lines: string[] = [
    `*${companyName} — Daily Due Clients Report (${date})*`,
    `Due Today: *${dueToday.count}* client(s) | Total: *${fmtMoneyVal(dueToday.total, sym)}*`,
  ];

  if (dueToday.rows.length > 0) {
    lines.push('');
    lines.push('*Due Today:*');
    const maxRows = 15;
    dueToday.rows.slice(0, maxRows).forEach((r, idx) => {
      lines.push(`${idx + 1}. ${r.client} (${r.loan_no}) — ${fmtMoneyVal(r.amount, sym)} | Tel: ${r.contact}`);
    });
    if (dueToday.rows.length > maxRows) {
      lines.push(`...and ${dueToday.rows.length - maxRows} more due today.`);
    }
  }

  if (includeOverdue && arrears.length > 0) {
    lines.push('');
    lines.push(`*Overdue / Arrears:* *${arrears.length}* loan(s) | Total: *${fmtMoneyVal(arrearsTotal, sym)}*`);
    const maxArr = 10;
    arrears.slice(0, maxArr).forEach((a, idx) => {
      lines.push(`${idx + 1}. ${a.client_name} (${a.loan_no}) — ${fmtMoneyVal(a.amount_overdue, sym)} (${a.max_days_overdue}d) | Tel: ${a.phone || '-'}`);
    });
    if (arrears.length > maxArr) {
      lines.push(`...and ${arrears.length - maxArr} more overdue.`);
    }
  }

  const hasAnyDue = dueToday.count > 0 || (includeOverdue && arrears.length > 0);
  if (!hasAnyDue) {
    lines.push('No clients due today or overdue.');
  }

  const textBody = lines.join('\n').slice(0, 4000);
  // Compact single-line/short summary suitable for Meta template {{2}} parameter (<= 1000 chars, no newlines/tabs)
  const dueNames = dueToday.rows
    .slice(0, 8)
    .map((r) => `${r.client} (${r.loan_no}: ${fmtMoneyVal(r.amount, sym)})`)
    .join('; ');
  const templateSummary = [
    `Due today: ${dueToday.count} (${fmtMoneyVal(dueToday.total, sym)})`,
    includeOverdue ? `Overdue: ${arrears.length} (${fmtMoneyVal(arrearsTotal, sym)})` : '',
    dueNames ? `Clients: ${dueNames}` : 'No installments due today.',
  ]
    .filter(Boolean)
    .join(' | ')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 950);

  return {
    date,
    hasAnyDue,
    dueCount: dueToday.count,
    dueTotal: dueToday.total,
    overdueCount: arrears.length,
    overdueTotal: arrearsTotal,
    textBody,
    templateSummary,
  };
}

export async function sendWhatsAppDueReport(options: { force?: boolean } = {}): Promise<{
  sent: boolean;
  skipped?: string;
  messageId?: string;
  error?: string;
}> {
  const cfg = getWhatsAppConfig();
  const creds = resolveCredentials();
  const to = normalizePhoneForWhatsApp(cfg.recipient_phone);

  if (!to) {
    const err = 'Recipient WhatsApp phone number is not configured.';
    if (options.force) throw new Error(err);
    return { sent: false, skipped: err };
  }
  if (!creds.accessToken || !creds.phoneNumberId) {
    const err = 'Meta WhatsApp credentials missing (set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in .env or Settings).';
    if (options.force) throw new Error(err);
    return { sent: false, skipped: err };
  }

  const { date } = harareDateAndTime();
  const report = buildDueReportPayload(date, cfg.include_overdue);

  if (!options.force && !report.hasAnyDue) {
    return { sent: false, skipped: 'No due or overdue clients today.' };
  }

  const endpoint = `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneNumberId}/messages`;
  let payload: Record<string, any>;

  if (cfg.message_mode === 'text') {
    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: {
        preview_url: false,
        body: report.textBody,
      },
    };
  } else if (cfg.template_name === 'hello_world') {
    payload = {
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: {
        name: 'hello_world',
        language: { code: cfg.template_lang || 'en_US' },
      },
    };
  } else {
    payload = {
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: {
        name: cfg.template_name || 'due_clients_report',
        language: { code: cfg.template_lang || 'en_US' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: report.date },
              { type: 'text', text: report.templateSummary },
            ],
          },
        ],
      },
    };
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const rawText = await res.text();
  let parsed: any = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsed = { raw: rawText };
  }

  const cd = store.company_details;
  if (!res.ok) {
    const msg = metaWhatsAppError(parsed, res.status);
    cd.whatsapp_last_status = 'error';
    cd.whatsapp_last_error = msg;
    persistStore();
    if (options.force) throw new Error(msg);
    return { sent: false, error: msg };
  }

  const messageId = parsed?.messages?.[0]?.id || '';
  cd.whatsapp_last_sent_date = date;
  cd.whatsapp_last_sent_at = nowIso();
  cd.whatsapp_last_status = 'sent';
  cd.whatsapp_last_error = '';
  persistStore();

  return { sent: true, messageId };
}

export async function sendWhatsAppText(toRaw: string, body: string): Promise<{ messageId: string }> {
  const creds = resolveCredentials();
  if (!creds.accessToken || !creds.phoneNumberId) {
    throw new Error('Meta WhatsApp credentials missing (set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in .env or Settings).');
  }
  validateWhatsAppCredentials(creds.accessToken, creds.phoneNumberId);
  const to = normalizePhoneForWhatsApp(toRaw);
  if (!to) throw new Error('A valid recipient phone number is required.');
  const cleanBody = String(body || '').trim();
  if (!cleanBody) throw new Error('Message body is required.');

  const endpoint = `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneNumberId}/messages`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: { preview_url: false, body: cleanBody.slice(0, 4000) },
    }),
  });
  const rawText = await res.text();
  let parsed: any = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsed = { raw: rawText };
  }
  if (!res.ok) {
    throw new Error(metaWhatsAppError(parsed, res.status));
  }
  return { messageId: parsed?.messages?.[0]?.id || '' };
}

export async function runDailyWhatsAppDueReportIfDue(): Promise<boolean> {
  const cfg = getWhatsAppConfig();
  if (!cfg.enabled) return false;

  const { date, time } = harareDateAndTime();
  if (cfg.last_sent_date === date) return false;
  if (time < (cfg.send_time || '08:00')) return false;

  const res = await sendWhatsAppDueReport({ force: false });
  if (res.sent) {
    console.log(`[whatsapp] Sent daily due clients report for ${date} (id: ${res.messageId})`);
    return true;
  }
  if (res.error) {
    console.warn(`[whatsapp] Failed sending daily report for ${date}: ${res.error}`);
  }
  return false;
}
