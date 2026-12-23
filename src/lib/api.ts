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
let onUnauthorizedHandler: ((message?: string) => void) | null = null;
let activeCurrencyCode = 'USD';
let activeCurrencySymbol = '$';

export function setActiveCurrency(code?: string | null, symbol?: string | null) {
  if (code && code.trim()) activeCurrencyCode = code.trim().toUpperCase();
  if (symbol !== undefined && symbol !== null && symbol.trim()) activeCurrencySymbol = symbol;
}

export function getActiveCurrency(): { code: string; symbol: string } {
  return { code: activeCurrencyCode, symbol: activeCurrencySymbol };
}

export function setUnauthorizedHandler(fn: ((message?: string) => void) | null) {
  onUnauthorizedHandler = fn;
}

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
    if (res.status === 401 && !url.startsWith('/api/auth/login') && !url.startsWith('/api/auth/me') && !url.startsWith('/api/auth/forgot-password')) {
      onUnauthorizedHandler?.('Your session was locked due to inactivity. Please sign in again.');
    }
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function fmtMoney(cents: number | null | undefined, symbol?: string): string {
  const resolved = symbol !== undefined ? symbol : activeCurrencySymbol;
  const val = Number(cents || 0) / 100;
  const abs = Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return val < 0 ? `-${resolved}${abs}` : `${resolved}${abs}`;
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

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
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
  const csv = [
    headers.map(esc).join(','),
    ...rows.map((r) => r.map(esc).join(',')),
  ].join('\r\n');
  const cleanBase = filename.replace(/\.csv$/i, '').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_');
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  const finalName = `${cleanBase}_${stamp}.csv`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = finalName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function parseCsvText(csvText: string, delimiter = ','): Array<Record<string, string>> {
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
    } else if (ch === delimiter) {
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

export function nowTimestampStr(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

export function printWithTitle(title: string) {
  const prevTitle = document.title;
  const clean = (title || 'Report').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
  const stamp = nowTimestampStr();
  document.title = `${clean} - ${stamp}`;
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    document.title = prevTitle;
    window.removeEventListener('afterprint', restore);
  };
  window.addEventListener('afterprint', restore);
  window.print();
  setTimeout(restore, 60000);
}
