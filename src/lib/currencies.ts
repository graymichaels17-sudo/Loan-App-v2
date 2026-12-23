export const SUPPORTED_CURRENCIES = [
  { code: 'AUD', name: 'Australian Dollar', symbol: 'A$' },
  { code: 'BWP', name: 'Botswana Pula', symbol: 'P' },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'C$' },
  { code: 'CHF', name: 'Swiss Franc', symbol: 'CHF' },
  { code: 'CNY', name: 'Chinese Yuan', symbol: '¥' },
  { code: 'EUR', name: 'Euro', symbol: '€' },
  { code: 'GBP', name: 'Pound Sterling', symbol: '£' },
  { code: 'INR', name: 'Indian Rupee', symbol: '₹' },
  { code: 'JPY', name: 'Japanese Yen', symbol: '¥' },
  { code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh' },
  { code: 'MWK', name: 'Malawian Kwacha', symbol: 'MK' },
  { code: 'NAD', name: 'Namibian Dollar', symbol: 'N$' },
  { code: 'NZD', name: 'New Zealand Dollar', symbol: 'NZ$' },
  { code: 'TZS', name: 'Tanzanian Shilling', symbol: 'TSh' },
  { code: 'USD', name: 'US Dollar', symbol: '$' },
  { code: 'ZAR', name: 'South African Rand', symbol: 'R' },
  { code: 'ZMW', name: 'Zambian Kwacha', symbol: 'ZK' },
  { code: 'ZWG', name: 'Zimbabwe Gold', symbol: 'ZiG' },
  { code: 'ZWL', name: 'Zimbabwe Dollar', symbol: 'ZWL$' },
] as const;

export function getCurrencySymbol(code: string | null | undefined): string {
  const normalized = String(code || 'USD').trim().toUpperCase();
  return SUPPORTED_CURRENCIES.find((c) => c.code === normalized)?.symbol || normalized;
}

export function getCurrencyName(code: string | null | undefined): string {
  const normalized = String(code || 'USD').trim().toUpperCase();
  return SUPPORTED_CURRENCIES.find((c) => c.code === normalized)?.name || normalized;
}
