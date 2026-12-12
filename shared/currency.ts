export type CurrencyPosition = 'prefix' | 'suffix';

export type CurrencyInfo = {
  code: string;
  symbol: string;
  name: string;
  position: CurrencyPosition;
};

export const CURRENCIES: Record<string, CurrencyInfo> = {
  USD: { code: 'USD', symbol: '$', name: 'الدولار الأمريكي', position: 'prefix' },
  EUR: { code: 'EUR', symbol: '€', name: 'اليورو', position: 'prefix' },
  GBP: { code: 'GBP', symbol: '£', name: 'الجنيه الإسترليني', position: 'prefix' },
  SAR: { code: 'SAR', symbol: 'ر.س', name: 'الريال السعودي', position: 'suffix' },
  AED: { code: 'AED', symbol: 'د.إ', name: 'الدرهم الإماراتي', position: 'suffix' },
  EGP: { code: 'EGP', symbol: 'ج.م', name: 'الجنيه المصري', position: 'suffix' },
  JOD: { code: 'JOD', symbol: 'د.أ', name: 'الدينار الأردني', position: 'suffix' },
  IQD: { code: 'IQD', symbol: 'د.ع', name: 'الدينار العراقي', position: 'suffix' },
  SYP: { code: 'SYP', symbol: 'ل.س', name: 'الليرة السورية', position: 'suffix' },
  KWD: { code: 'KWD', symbol: 'د.ك', name: 'الدينار الكويتي', position: 'suffix' },
  QAR: { code: 'QAR', symbol: 'ر.ق', name: 'الريال القطري', position: 'suffix' },
  BHD: { code: 'BHD', symbol: 'د.ب', name: 'الدينار البحريني', position: 'suffix' },
  OMR: { code: 'OMR', symbol: 'ر.ع', name: 'الريال العُماني', position: 'suffix' },
  YER: { code: 'YER', symbol: 'ر.ي', name: 'الريال اليمني', position: 'suffix' },
  LBP: { code: 'LBP', symbol: 'ل.ل', name: 'الليرة اللبنانية', position: 'suffix' },
  LYD: { code: 'LYD', symbol: 'د.ل', name: 'الدينار الليبي', position: 'suffix' },
  TND: { code: 'TND', symbol: 'د.ت', name: 'الدينار التونسي', position: 'suffix' },
  DZD: { code: 'DZD', symbol: 'د.ج', name: 'الدينار الجزائري', position: 'suffix' },
  MAD: { code: 'MAD', symbol: 'د.م', name: 'الدرهم المغربي', position: 'suffix' },
  SDG: { code: 'SDG', symbol: 'ج.س', name: 'الجنيه السوداني', position: 'suffix' },
  MRU: { code: 'MRU', symbol: 'أ.م', name: 'الأوقية الموريتانية', position: 'suffix' },
  SOS: { code: 'SOS', symbol: 'ش.ص', name: 'الشلن الصومالي', position: 'suffix' },
  DJF: { code: 'DJF', symbol: 'ف.ج', name: 'الفرنك الجيبوتي', position: 'suffix' },
  KMF: { code: 'KMF', symbol: 'ف.ق', name: 'الفرنك القمري', position: 'suffix' },
} as const;

export type CurrencyCode = keyof typeof CURRENCIES;

export const DEFAULT_CURRENCY: CurrencyCode = 'USD';

/** The 2025 redenomination dropped two zeros: 100 old SYP = 1 new SYP. */
export const OLD_SYP_PER_NEW_SYP = 100;

export const SUPPORTED_CURRENCIES: CurrencyInfo[] = Object.values(CURRENCIES);

export function isSupportedCurrency(code: string): code is CurrencyCode {
  return code in CURRENCIES;
}

const EXPENSE_CURRENCY_CODES = [
  'USD',
  'EUR',
  'GBP',
  'SAR',
  'AED',
  'EGP',
  'JOD',
  'IQD',
  'SYP',
  'KWD',
  'QAR',
  'BHD',
  'OMR',
] as const;

export const EXPENSE_CURRENCIES: CurrencyInfo[] = EXPENSE_CURRENCY_CODES.map(
  (code) => CURRENCIES[code] as CurrencyInfo
);

export function isExpenseCurrency(code: string): code is CurrencyCode {
  return EXPENSE_CURRENCIES.some((currency) => currency.code === code);
}

export function getCurrencyInfo(code: string | null | undefined): CurrencyInfo {
  if (code && code in CURRENCIES) return CURRENCIES[code as CurrencyCode] as CurrencyInfo;
  return CURRENCIES[DEFAULT_CURRENCY] as CurrencyInfo;
}

export function getCurrencySymbol(code: string | null | undefined): string {
  return getCurrencyInfo(code).symbol;
}

export function getCurrencyName(code: string | null | undefined): string {
  return getCurrencyInfo(code).name;
}

/** Every money figure in the product is written in this one locale. */
const MONEY_LOCALE = 'ar-SA-u-nu-latn';

/** The product's money precision: two fraction digits. */
const MONEY_FRACTION_DIGITS = 2;

/** The most fraction digits a sub-cent figure may take before the rule stops
 * adding zeros: past this a number is too small to be money anyone holds. */
const MAX_MONEY_FRACTION_DIGITS = 20;

/**
 * How many fraction digits an amount needs to be painted as itself. Two is the
 * product's money precision, but a sub-cent amount has no honest two-digit form
 * — it reads as «0» or as a whole cent it is not (1 SYP in USD is 0.0065) — so
 * an amount below one cent keeps one digit more than its leading zero run.
 */
function moneyFractionDigits(amount: number): number {
  const abs = Math.abs(amount);
  if (!Number.isFinite(abs) || abs === 0 || abs >= 10 ** -MONEY_FRACTION_DIGITS) {
    return MONEY_FRACTION_DIGITS;
  }
  return Math.min(MAX_MONEY_FRACTION_DIGITS, Math.ceil(-Math.log10(abs)) + 1);
}

/**
 * The digits of a money amount, without its symbol. `formatMoney` is the whole
 * figure; this half exists for callers that draw the symbol themselves (the
 * rates converter scales it into its own span), so both read one precision rule
 * instead of keeping two formatters that drift (#2392).
 */
export function formatMoneyValue(
  amount: number,
  maximumFractionDigits: number = moneyFractionDigits(amount)
): string {
  return new Intl.NumberFormat(MONEY_LOCALE, {
    minimumFractionDigits: Math.min(MONEY_FRACTION_DIGITS, maximumFractionDigits),
    maximumFractionDigits,
  }).format(amount);
}

export function formatMoney(amount: number, code: string | null | undefined): string {
  const info = getCurrencyInfo(code);
  const value = formatMoneyValue(amount, MONEY_FRACTION_DIGITS);
  return info.position === 'prefix' ? `${info.symbol}${value}` : `${value} ${info.symbol}`;
}

function getCurated(code: string): CurrencyInfo | undefined {
  return Object.prototype.hasOwnProperty.call(CURRENCIES, code) ? CURRENCIES[code] : undefined;
}

export function getCurrencyDisplayName(code: string): string {
  const curated = getCurated(code);
  if (curated) return curated.name;
  try {
    return new Intl.DisplayNames(['ar'], { type: 'currency' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function getCurrencyDisplaySymbol(code: string): string {
  const curated = getCurated(code);
  if (curated) return curated.symbol;
  try {
    const parts = new Intl.NumberFormat('ar-u-nu-latn', {
      style: 'currency',
      currency: code,
      currencyDisplay: 'narrowSymbol',
    }).formatToParts(1);
    return parts.find((part) => part.type === 'currency')?.value ?? code;
  } catch {
    return code;
  }
}
