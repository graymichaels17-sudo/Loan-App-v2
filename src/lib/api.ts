export type UserRole = 'admin' | 'manager' | 'loan_officer' | 'teller' | 'viewer';

export interface User {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  active: number;
  has_security_question?: boolean;
  last_login?: string | null;
}

export type PermissionMatrix = Record<string, Record<string, boolean>>;

export interface NavIntent {
  page: string;
  tab?: string;
  action?: string;
  search?: string;
  entityId?: number;
  nonce?: number;
}

// Memory-only bearer token (persistent browser sessions rely on HttpOnly cookie)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export async function apiFetch<T = any>(
  url: string,
  options: RequestInit & { json?: unknown } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    ...(options.headers as Record<string, string> | undefined),
  };
  const token = getAuthToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  let body = options.body;
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.json);
  }
  const res = await fetch(url, {
    ...options,
    headers,
    body,
    credentials: 'include',
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function fmtMoney(cents: number | null | undefined, symbol = '$'): string {
  const val = Number(cents || 0) / 100;
  const abs = Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return val < 0 ? `-${symbol}${abs}` : `${symbol}${abs}`;
}

export function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  return (cents / 100).toFixed(2);
}

export function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Safe deterministic recursive-descent arithmetic evaluator matching the quick-math
 * input helper (e.g. "1250+375-40", "100*1.15", "(500+250)/2").
 */
export function evalMathInput(raw: string): number | null {
  const cleaned = String(raw || '').replace(/[$,\s]/g, '');
  if (!cleaned || cleaned.length > 120) return null;
  if (!/^[0-9+\-*/().]+$/.test(cleaned)) return null;

  let pos = 0;

  const parseExpr = (): number | null => {
    let val = parseTerm();
    if (val === null) return null;
    while (pos < cleaned.length && (cleaned[pos] === '+' || cleaned[pos] === '-')) {
      const op = cleaned[pos++];
      const rhs = parseTerm();
      if (rhs === null) return null;
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  };

  const parseTerm = (): number | null => {
    let val = parseFactor();
    if (val === null) return null;
    while (pos < cleaned.length && (cleaned[pos] === '*' || cleaned[pos] === '/')) {
      const op = cleaned[pos++];
      const rhs = parseFactor();
      if (rhs === null) return null;
      if (op === '/' && rhs === 0) return null;
      val = op === '*' ? val * rhs : val / rhs;
    }
    return val;
  };

  const parseFactor = (): number | null => {
    if (pos >= cleaned.length) return null;
    if (cleaned[pos] === '+') {
      pos++;
      return parseFactor();
    }
    if (cleaned[pos] === '-') {
      pos++;
      const inner = parseFactor();
      return inner === null ? null : -inner;
    }
    if (cleaned[pos] === '(') {
      pos++;
      const inner = parseExpr();
      if (inner === null || cleaned[pos] !== ')') return null;
      pos++;
      return inner;
    }
    const start = pos;
    let dots = 0;
    while (pos < cleaned.length && (/[0-9]/.test(cleaned[pos]) || cleaned[pos] === '.')) {
      if (cleaned[pos] === '.') {
        dots++;
        if (dots > 1) return null;
      }
      pos++;
    }
    if (pos === start) return null;
    const numStr = cleaned.slice(start, pos);
    if (numStr === '.') return null;
    const num = Number(numStr);
    return Number.isFinite(num) ? num : null;
  };

  const result = parseExpr();
  if (result === null || pos !== cleaned.length || !Number.isFinite(result)) {
    return null;
  }
  return Math.round(result * 100) / 100;
}

export type ExportOptions = { details?: Array<[string, unknown]>; template?: boolean };

export async function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
  options: ExportOptions = {}
) {
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    // Guard spreadsheet cells against formula execution while keeping pure negative numbers intact
    if (/^[=+\-@\t\r]/.test(s) && !/^-\d+(\.\d+)?$/.test(s)) {
      s = `'${s}`;
    }
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  if (options.template) {
    const csv = headers.map(esc).join(',');
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }

  const company = await apiFetch<Record<string, string>>('/api/company').catch(() => ({} as Record<string, string>));
  const companyDetails: Array<[string, string]> = [
    ['Legal company name', company.company_name || 'Microfinance Manager'],
    ['Trading / brand name', company.trading_name || ''],
    ['Registration number', company.reg_no || ''],
    ['Tax / BP number', company.tax_no || ''],
    ['NSSA employer number', company.nssa_employer_no || ''],
    ['Currency', company.currency_symbol || ''],
    ['Business address', company.address || ''],
    ['Telephone', company.phone || ''],
    ['Email', company.email || ''],
    ['Website', company.website || ''],
    ['Bank', company.bank_name || ''],
    ['Bank account', company.bank_account || ''],
  ];
  const reportDetails: Array<[string, unknown]> = [
    ['Report', filename.replace(/\.csv$/i, '').replace(/[_-]+/g, ' ')],
    ['Generated', new Date().toLocaleString()],
    ['Records', rows.length],
    ...(options.details || []),
  ];
  const csv = [
    ['COMPANY PROFILE', ''].map(esc).join(','),
    ['Company detail', 'Information'].map(esc).join(','),
    ...companyDetails.filter(([, value]) => value).map((r) => r.map(esc).join(',')),
    '',
    ['REPORT SUMMARY', ''].map(esc).join(','),
    ['Report detail', 'Information'].map(esc).join(','),
    ...reportDetails.filter(([, value]) => value !== null && value !== undefined && value !== '').map((r) => r.map(esc).join(',')),
    '',
    ['TRANSACTION / REPORT DATA', ''].map(esc).join(','),
    headers.map(esc).join(','),
    ...rows.map((r) => r.map(esc).join(',')),
  ].join('\r\n');
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function printPdfReport(
  title: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
  options: ExportOptions = {}
) {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    window.alert('Allow pop-ups for this page to export a PDF.');
    return;
  }
  const company = await apiFetch<Record<string, string>>('/api/company').catch(() => ({} as Record<string, string>));
  const companyName = company.company_name || 'Microfinance Manager';
  const companyInfo: Array<[string, string]> = [
    ['Trading / brand name', company.trading_name || ''],
    ['Registration number', company.reg_no || ''],
    ['Tax / BP number', company.tax_no || ''],
    ['NSSA employer number', company.nssa_employer_no || ''],
    ['Currency', company.currency_symbol || ''],
    ['Business address', company.address || ''],
    ['Telephone', company.phone || ''],
    ['Email', company.email || ''],
    ['Website', company.website || ''],
    ['Bank', company.bank_name || ''],
    ['Bank account', company.bank_account || ''],
  ].filter(([, value]) => Boolean(value)) as Array<[string, string]>;
  const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char] || char);
  const renderRows = (values: Array<Array<unknown>>) => values.map((row) =>
    `<tr>${row.map((value, index) => `<td class="${index > 0 && /amount|balance|debit|credit|total|payment|principal|interest|fee|salary|gross|net/i.test(headers[index] || '') ? 'numeric' : ''}">${esc(value)}</td>`).join('')}</tr>`
  ).join('');
  const details = (options.details || []).filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([label, value]) => `<div class="detail"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('');
  const orientation = headers.length > 5 ? 'landscape' : 'portrait';

  printWindow.document.open();
  printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8">
    <title>${esc(title)}</title><style>
      @page { size: ${orientation}; margin: 13mm; } * { box-sizing: border-box; }
      body { margin: 0; color: #172b35; font: 11px/1.45 Arial, Helvetica, sans-serif; }
      header { padding: 0 0 12px; margin-bottom: 12px; border-bottom: 3px solid #087f78; }
      .brandline { display: flex; justify-content: center; align-items: flex-start; gap: 14px; text-align: center; }
      h1 { margin: 0 0 3px; font-size: 26px; line-height: 1.2; letter-spacing: -.35px; color: #12333b; text-align: center; }
      .legal-label { color: #718187; font-size: 8px; text-transform: uppercase; letter-spacing: .09em; text-align: center; }
      .company-info { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px 13px; margin-top: 10px; }
      .company-item { min-width: 0; }
      .company-item span { display: block; color: #718187; font-size: 7px; text-transform: uppercase; letter-spacing: .06em; }
      .company-item strong { display: block; color: #344b53; font-size: 9px; font-weight: 500; overflow-wrap: anywhere; }
      h2 { margin: 13px 0 2px; font-size: 16px; }
      .report-meta { display: flex; gap: 16px; color: #596b72; font-size: 9px; }
      .details { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; margin: 12px 0 14px; }
      .detail { border: 1px solid #dce5e6; border-radius: 4px; padding: 6px 8px; min-width: 0; }
      .detail span { display: block; color: #65777d; font-size: 8px; text-transform: uppercase; letter-spacing: .04em; }
      .detail strong { display: block; margin-top: 2px; overflow-wrap: anywhere; font-size: 10px; }
      table { width: 100%; border-collapse: collapse; font-size: 9px; }
      thead { display: table-header-group; } tr { break-inside: avoid; }
      th { background: #eaf3f2; color: #23413f; text-align: left; font-size: 8px; text-transform: uppercase; letter-spacing: .05em; }
      th, td { border-bottom: 1px solid #dce5e6; padding: 6px 7px; vertical-align: top; }
      tbody tr:nth-child(even) { background: #f7faf9; } td.numeric { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
      tbody tr:last-child td { font-weight: 600; }
      footer { margin-top: 12px; padding-top: 6px; border-top: 1px solid #dce5e6; color: #718187; font-size: 8px; }
      @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
    </style></head><body><header><div class="brandline"><div><div class="legal-label">Company report</div><h1>${esc(companyName)}</h1></div></div>
      ${companyInfo.length ? `<div class="company-info">${companyInfo.map(([label, value]) => `<div class="company-item"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('')}</div>` : ''}
      <h2>${esc(title)}</h2><div class="report-meta"><span>Generated ${esc(new Date().toLocaleString())}</span><span>${rows.length} records</span></div>
    </header>${details ? `<section class="details">${details}</section>` : ''}<table><thead><tr>${headers.map((header) => `<th>${esc(header)}</th>`).join('')}</tr></thead>
      <tbody>${rows.length ? renderRows(rows) : `<tr><td colspan="${Math.max(1, headers.length)}">No records to display</td></tr>`}</tbody></table><footer>${esc(companyName)} · Confidential</footer>
      <script>window.onload = () => { window.focus(); window.print(); };</script>
      </body></html>`);
  printWindow.document.close();
}

export function parseCsvText(csvText: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  return rows.slice(1).map((cols) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? '';
    });
    return obj;
  });
}

export function canPerm(
  perms: PermissionMatrix | undefined,
  role: string | undefined,
  moduleName: string,
  action: 'view' | 'edit' | 'delete' | 'approve'
): boolean {
  if (role === 'admin') return true;
  if (!perms) return false;
  return Boolean(perms[moduleName]?.[action]);
}
