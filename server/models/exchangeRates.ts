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

function parseRbzTable(
  html: string,
  rateDate: string,
  baseCurrency: string,
  transactionCurrency: string
): number | null {
  const tables = html.match(/<table\b[\s\S]*?<\/table>/gi) || [];
  for (const table of tables) {
    const rows = table.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
    if (rows.length < 2) continue;
    const values = rows.map((row) =>
      (row.match(/<t[hd]\b[\s\S]*?<\/t[hd]>/gi) || []).map(cellText)
    );
    const header = values[0].map((value) => value.toLowerCase());
    const dateColumn = header.findIndex((value) => value.includes('date'));
    const currencyColumn = header.findIndex((value) => value.includes('currency') || value.includes('pair'));
    const rateColumn = header.findIndex((value) => value.includes('rate'));
    if (dateColumn < 0 || currencyColumn < 0 || rateColumn < 0) continue;

    const orientation = header[rateColumn].match(/\b([A-Z]{3})\s*(?:\/|per)\s*([A-Z]{3})\b/i);
    if (!orientation) continue;
    const numerator = orientation[1].toUpperCase();
    const denominator = orientation[2].toUpperCase();
    let multiplier = 1;
    if (numerator === transactionCurrency && denominator === baseCurrency) {
      multiplier = 1;
    } else if (numerator === baseCurrency && denominator === transactionCurrency) {
      multiplier = -1;
    } else {
      continue;
    }

    for (const cells of values.slice(1)) {
      const rowDate = parseIsoDate(cells[dateColumn] || '');
      const pair = (cells[currencyColumn] || '').toUpperCase();
      const numericRate = Number(String(cells[rateColumn] || '').replace(/,/g, ''));
      if (rowDate !== rateDate || !Number.isFinite(numericRate) || numericRate <= 0) continue;
      if (!pair.includes(baseCurrency) || !pair.includes(transactionCurrency)) continue;
      const rate = multiplier === -1 ? 1 / numericRate : numericRate;
      if (Number.isFinite(rate) && rate > 0) return rate;
    }
  }
  return null;
}

export function listExchangeRates(): ExchangeRate[] {
  return store.exchange_rates.slice().sort((a, b) =>
    b.rate_date.localeCompare(a.rate_date) ||
    a.transaction_currency.localeCompare(b.transaction_currency) ||
    b.id - a.id
  );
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
    return { rate: 1, source: 'Base currency', cached: true, source_url: null };
  }
  const cached = store.exchange_rates
    .filter((item) =>
      item.rate_date === rateDate &&
      item.base_currency === baseCurrency &&
      item.transaction_currency === transactionCurrency
    )
    .sort((a, b) => b.id - a.id)[0];
  if (cached) return { ...cached, cached: true };

  let response: Response;
  try {
    response = await fetch(RBZ_EXCHANGE_RATE_URL, {
      headers: { Accept: 'text/html' },
      signal: AbortSignal.timeout(8000),
    });
  } catch (error) {
    throw new Error(`RBZ rate lookup failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) throw new Error(`RBZ rate lookup returned HTTP ${response.status}.`);
  const html = await response.text();
  if (/captcha|radware|validate\.perfdrive/i.test(html)) {
    throw new Error('RBZ rate lookup is blocked by the portal security challenge. Enter the published RBZ rate manually and retain the portal link.');
  }
  const rate = parseRbzTable(html, rateDate, baseCurrency, transactionCurrency);
  if (rate === null) {
    throw new Error('RBZ returned no machine-readable rate for that date and currency pair. Enter the rate manually; the rate direction must be base-currency units per one transaction-currency unit.');
  }
  const record = saveRbzRate({
    rate_date: rateDate,
    base_currency: baseCurrency,
    transaction_currency: transactionCurrency,
    rate,
    source: 'RBZ',
    recorded_by: null,
  });
  return { ...record, cached: false };
}
