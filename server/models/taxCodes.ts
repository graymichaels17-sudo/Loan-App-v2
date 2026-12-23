import { store, TaxCode, nextId } from '../store.js';
import { resolveAccount } from './accounting.js';

export function listTaxCodes(includeInactive = false): TaxCode[] {
  return store.tax_codes
    .filter((taxCode) => includeInactive || taxCode.active === 1)
    .slice()
    .sort((a, b) => a.code.localeCompare(b.code));
}

export function createTaxCode(input: {
  code: string;
  name: string;
  rate_percent: number;
  direction: string;
  tax_account_code: string;
}): TaxCode {
  const code = String(input.code || '').trim().toUpperCase();
  const name = String(input.name || '').trim();
  const rate = Number(input.rate_percent);
  const direction = input.direction;
  const account = resolveAccount(String(input.tax_account_code || '').trim());

  if (!/^[A-Z0-9_-]{2,20}$/.test(code)) {
    throw new Error('Tax code must be 2-20 letters, numbers, dashes, or underscores.');
  }
  if (!name || name.length > 100) throw new Error('Tax name must be between 1 and 100 characters.');
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error('Tax rate must be between 0 and 100 percent.');
  if (direction !== 'input' && direction !== 'output') throw new Error('Tax direction must be input or output.');
  if (account.is_control) throw new Error('Tax posting account cannot be a control account.');
  if (direction === 'input' && account.type !== 'Asset') {
    throw new Error('Input tax must post to an Asset account.');
  }
  if (direction === 'output' && account.type !== 'Liability') {
    throw new Error('Output tax must post to a Liability account.');
  }
  if (store.tax_codes.some((taxCode) => taxCode.code.toUpperCase() === code)) {
    throw new Error(`Tax code '${code}' already exists.`);
  }

  const taxCode: TaxCode = {
    id: nextId('tax_codes'),
    code,
    name,
    rate_percent: rate,
    direction,
    tax_account_code: account.code,
    active: 1,
  };
  store.tax_codes.push(taxCode);
  return taxCode;
}

export function setTaxCodeStatus(id: number, active: boolean): TaxCode {
  const taxCode = store.tax_codes.find((item) => item.id === id);
  if (!taxCode) throw new Error('Tax code not found.');
  if (!active && store.approval_requests.some((request) =>
    request.status === 'Pending' &&
    request.action === 'journal_entry' &&
    Array.isArray(request.payload.lines) &&
    request.payload.lines.some((line: any) => Number(line.tax_code_id) === taxCode.id)
  )) {
    throw new Error('Resolve pending journal approvals using this tax code before deactivating it.');
  }
  taxCode.active = active ? 1 : 0;
  return taxCode;
}
