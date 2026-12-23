import { store, ExchangeRate, nextId, nowIso } from '../store.js';

export const RBZ_EXCHANGE_RATE_URL = 'https://www.rbz.co.zw/index.php/research/markets/exchange-rates';

function parseIsoDate(value: string): string | null {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const dmy = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (!dmy) return null;
  return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
}

function isValidIsoDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

function cellText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCurrencyAlias(raw: string): string {
  const upper = raw.trim().toUpperCase();
  if (upper === 'ZIG' || upper === 'ZWG' || upper === 'ZIMBABWE GOLD') return 'ZWG';
  return upper;
}

function parseRbzTable(
  html: string,
  rateDate: string,
  baseCurrency: string,
  transactionCurrency: string
): number | null {
  const baseAliases = baseCurrency === 'ZWG' ? ['ZWG', 'ZIG'] : [baseCurrency];
  const txnAliases = transactionCurrency === 'ZWG' ? ['ZWG', 'ZIG'] : [transactionCurrency];
  const matchesAlias = (text: string, aliases: string[]) =>
    aliases.some((alias) => new RegExp(`\\b${alias}\\b`, 'i').test(text));

  // Try to detect a page-level effective date when RBZ publishes a single-day table without a Date column
  const pageText = cellText(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' '));
  const pageDateMatch = pageText.match(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4})\b/);
  const pageDate = pageDateMatch ? parseIsoDate(pageDateMatch[1]) : null;

  const tables = html.match(/<table\b[\s\S]*?<\/table>/gi) || [];
  for (const table of tables) {
    const rows = table.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
    if (rows.length < 2) continue;
    const values = rows.map((row) =>
      (row.match(/<t[hd]\b[\s\S]*?<\/t[hd]>/gi) || []).map(cellText)
    );
    const header = values[0].map((value) => value.toLowerCase());
    const dateColumn = header.findIndex((value) => value.includes('date'));
    const currencyColumn = header.findIndex((value) =>
      value.includes('currency') || value.includes('pair') || value.includes('code')
    );
    const rateColumn = header.findIndex((value) =>
      value.includes('mid') || value.includes('average') || value.includes('rate')
    );
    if (currencyColumn < 0 || rateColumn < 0) continue;

    const orientation = header[rateColumn].match(/\b([A-Z]{3})\s*(?:\/|per)\s*([A-Z]{3})\b/i);
    let headerDirection: 'direct' | 'inverse' | null = null;
    if (orientation) {
      const numerator = normalizeCurrencyAlias(orientation[1]);
      const denominator = normalizeCurrencyAlias(orientation[2]);
      if (numerator === transactionCurrency && denominator === baseCurrency) {
        headerDirection = 'direct';
      } else if (numerator === baseCurrency && denominator === transactionCurrency) {
        headerDirection = 'inverse';
      } else {
        continue;
      }
    }

    for (const cells of values.slice(1)) {
      const rowDate = dateColumn >= 0 ? parseIsoDate(cells[dateColumn] || '') : pageDate;
      if (rowDate !== rateDate) continue;
      const pairRaw = (cells[currencyColumn] || '').toUpperCase();
      const numericRate = Number(String(cells[rateColumn] || '').replace(/[^\d.,-]/g, '').replace(/,/g, ''));
      if (!Number.isFinite(numericRate) || numericRate <= 0) continue;
      if (!matchesAlias(pairRaw, baseAliases) || !matchesAlias(pairRaw, txnAliases)) continue;

      let invert = headerDirection === 'inverse';
      if (!headerDirection) {
        const pairSlash = pairRaw.match(/\b([A-Z]{3})\s*(?:\/|PER)\s*([A-Z]{3})\b/i);
        if (pairSlash) {
          const left = normalizeCurrencyAlias(pairSlash[1]);
          const right = normalizeCurrencyAlias(pairSlash[2]);
          if (left === baseCurrency && right === transactionCurrency) invert = true;
        }
      }
      const rate = invert ? 1 / numericRate : numericRate;
      if (Number.isFinite(rate) && rate > 0) return Number(rate.toFixed(8));
    }
  }
  return null;
}

export function listExchangeRates(filters?: {
  rate_date?: string;
  base_currency?: string;
  transaction_currency?: string;
}): ExchangeRate[] {
  return store.exchange_rates
    .filter((item) => {
      if (filters?.rate_date && item.rate_date !== filters.rate_date) return false;
      if (filters?.base_currency && item.base_currency !== filters.base_currency.toUpperCase()) return false;
      if (filters?.transaction_currency && item.transaction_currency !== filters.transaction_currency.toUpperCase()) return false;
      return true;
    })
    .slice()
    .sort((a, b) =>
      b.rate_date.localeCompare(a.rate_date) ||
      a.transaction_currency.localeCompare(b.transaction_currency) ||
      b.id - a.id
    );
}

export function getStoredRate(
  rateDate: string,
  baseCurrency: string,
  transactionCurrency: string
): ExchangeRate | null {
  const normalizedBase = String(baseCurrency || '').trim().toUpperCase();
  const normalizedTxn = String(transactionCurrency || '').trim().toUpperCase();
  return store.exchange_rates
    .filter((item) =>
      item.rate_date === rateDate &&
      item.base_currency === normalizedBase &&
      item.transaction_currency === normalizedTxn
    )
    .sort((a, b) => b.id - a.id)[0] || null;
}

export function getNearestStoredRate(
  rateDate: string,
  baseCurrency: string,
  transactionCurrency: string
): ExchangeRate | null {
  const normalizedBase = String(baseCurrency || '').trim().toUpperCase();
  const normalizedTxn = String(transactionCurrency || '').trim().toUpperCase();
  const matching = store.exchange_rates.filter((item) =>
    item.base_currency === normalizedBase &&
    item.transaction_currency === normalizedTxn
  );
  if (matching.length === 0) return null;
  const prior = matching
    .filter((item) => item.rate_date <= rateDate)
    .sort((a, b) => b.rate_date.localeCompare(a.rate_date) || b.id - a.id);
  if (prior.length > 0) return prior[0];
  return matching.sort((a, b) => a.rate_date.localeCompare(b.rate_date) || b.id - a.id)[0];
}

export function saveRbzRate(input: {
  rate_date: string;
  base_currency: string;
  transaction_currency: string;
  rate: number;
  source: 'RBZ' | 'RBZ manual';
  recorded_by: number | null;
}): ExchangeRate {
  const rateDate = parseIsoDate(input.rate_date);
  const baseCurrency = String(input.base_currency || '').trim().toUpperCase();
  const transactionCurrency = String(input.transaction_currency || '').trim().toUpperCase();
  const rate = Number(input.rate);
  if (!rateDate || !isValidIsoDate(rateDate)) {
    throw new Error('Enter a valid exchange-rate date.');
  }
  if (!/^[A-Z]{3}$/.test(baseCurrency) || !/^[A-Z]{3}$/.test(transactionCurrency)) {
    throw new Error('Currencies must be three-letter ISO codes.');
  }
  if (baseCurrency === transactionCurrency) {
    throw new Error('A base currency does not need a separate exchange rate.');
  }
  if (!Number.isFinite(rate) || rate <= 0 || rate > 1e12) {
    throw new Error('Exchange rate must be a positive number.');
  }
  const existing = store.exchange_rates.find((item) =>
    item.rate_date === rateDate &&
    item.base_currency === baseCurrency &&
    item.transaction_currency === transactionCurrency &&
    item.rate === rate
  );
  if (existing) return existing;

  const record: ExchangeRate = {
    id: nextId('exchange_rates'),
    rate_date: rateDate,
    base_currency: baseCurrency,
    transaction_currency: transactionCurrency,
    rate,
    source: input.source,
    source_url: RBZ_EXCHANGE_RATE_URL,
    recorded_by: input.recorded_by,
    recorded_at: nowIso(),
  };
  store.exchange_rates.push(record);
  return record;
}

export function deleteExchangeRate(id: number): ExchangeRate {
  const index = store.exchange_rates.findIndex((item) => item.id === id);
  if (index < 0) throw new Error('Exchange rate record not found.');
  const target = store.exchange_rates[index];
  const usedInPostedJournal = store.journal_entries.some((entry) =>
    entry.entry_date === target.rate_date &&
    entry.base_currency === target.base_currency &&
    entry.transaction_currency === target.transaction_currency &&
    Number(entry.exchange_rate) === Number(target.rate)
  );
  if (usedInPostedJournal) {
    throw new Error('Cannot delete a rate already referenced by posted journal entries.');
  }
  store.exchange_rates.splice(index, 1);
  return target;
}

export type RbzLookupResult =
  | {
      found: true;
      rate: number;
      source: string;
      cached: boolean;
      blocked?: false;
      source_url: string | null;
      id?: number;
      rate_date?: string;
      base_currency?: string;
      transaction_currency?: string;
      recorded_at?: string;
    }
  | {
      found: false;
      blocked: boolean;
      message: string;
      source_url: string;
      nearest_rate: ExchangeRate | null;
      cached: false;
    };

export async function lookupRbzRate(rateDate: string, baseCurrency: string, transactionCurrency: string) {
  const normalizedDate = parseIsoDate(rateDate);
  const normalizedBase = String(baseCurrency || '').trim().toUpperCase();
  const normalizedTransaction = String(transactionCurrency || '').trim().toUpperCase();
  if (!normalizedDate || !isValidIsoDate(normalizedDate)) {
    throw new Error('Enter a valid exchange-rate date.');
  }
  if (!/^[A-Z]{3}$/.test(normalizedBase) || !/^[A-Z]{3}$/.test(normalizedTransaction)) {
    throw new Error('Currencies must be three-letter ISO codes.');
  }
  rateDate = normalizedDate;
  baseCurrency = normalizedBase;
  transactionCurrency = normalizedTransaction;
  if (baseCurrency === transactionCurrency) {
    return {
      found: true as const,
      rate: 1,
      source: 'Base currency',
      cached: true,
      source_url: null,
      rate_date: rateDate,
      base_currency: baseCurrency,
      transaction_currency: transactionCurrency,
    };
  }
  const cached = getStoredRate(rateDate, baseCurrency, transactionCurrency);
  if (cached) return { ...cached, found: true as const, cached: true };

  let response: Response;
  try {
    response = await fetch(RBZ_EXCHANGE_RATE_URL, {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent': 'MicrofinanceManager/1.0 (ExchangeRateSync)',
      },
      signal: AbortSignal.timeout(8000),
    });
  } catch (error) {
    const err = new Error(`RBZ rate lookup failed: ${error instanceof Error ? error.message : String(error)}`) as Error & {
      blocked?: boolean;
      nearest_rate?: ExchangeRate | null;
    };
    err.blocked = false;
    err.nearest_rate = getNearestStoredRate(rateDate, baseCurrency, transactionCurrency);
    throw err;
  }
  if (!response.ok) {
    const err = new Error(`RBZ rate lookup returned HTTP ${response.status}.`) as Error & {
      blocked?: boolean;
      nearest_rate?: ExchangeRate | null;
    };
    err.blocked = false;
    err.nearest_rate = getNearestStoredRate(rateDate, baseCurrency, transactionCurrency);
    throw err;
  }
  const html = await response.text();
  if (/captcha|radware|validate\.perfdrive|stormcaster|__uzdbm_|<center>rdwr<\/center>/i.test(html)) {
    const err = new Error(
      'RBZ portal requires browser verification (automated fetch is blocked). Open the RBZ portal, verify the official rate for this date, and record it once into Treasury — it will automatically apply to matching journal lines.'
    ) as Error & {
      blocked?: boolean;
      nearest_rate?: ExchangeRate | null;
    };
    err.blocked = true;
    err.nearest_rate = getNearestStoredRate(rateDate, baseCurrency, transactionCurrency);
    throw err;
  }
  const rate = parseRbzTable(html, rateDate, baseCurrency, transactionCurrency);
  if (rate === null) {
    const err = new Error(
      `RBZ returned no machine-readable rate for ${baseCurrency}/${transactionCurrency} on ${rateDate}. Open the RBZ portal and record the published rate into Treasury (quote direction: ${baseCurrency} per 1 ${transactionCurrency}).`
    ) as Error & {
      blocked?: boolean;
      nearest_rate?: ExchangeRate | null;
    };
    err.blocked = false;
    err.nearest_rate = getNearestStoredRate(rateDate, baseCurrency, transactionCurrency);
    throw err;
  }
  const record = saveRbzRate({
    rate_date: rateDate,
    base_currency: baseCurrency,
    transaction_currency: transactionCurrency,
    rate,
    source: 'RBZ',
    recorded_by: null,
  });
  return { ...record, found: true as const, cached: false };
}
