/** The rates contract's values, apart from its schemas. */

export const RATE_BASE_CURRENCY = 'USD';

export const TROY_OUNCE_GRAMS = 31.1034768;

export const GOLD_KARATS = [24, 22, 21, 18] as const;
export type GoldKarat = (typeof GOLD_KARATS)[number];

export const METALS = [
  { code: 'XAU', name: 'الذَّهب', nameEn: 'Gold' },
  { code: 'XAG', name: 'الفِضَّة', nameEn: 'Silver' },
] as const;

export type MetalCode = (typeof METALS)[number]['code'];

export const GOLD_CODE: MetalCode = 'XAU';
export const METAL_CODES: readonly MetalCode[] = METALS.map((metal) => metal.code);

export const PRECIOUS_METAL_CODES = ['XAU', 'XAG', 'XPT', 'XPD'] as const;

export const DISPLAY_CURRENCY_CODES: readonly string[] = [
  'USD',
  'EUR',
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
  'YER',
  'LBP',
  'LYD',
  'TND',
  'DZD',
  'MAD',
  'MRU',
];

export const DISPLAY_CURRENCY_SET = new Set<string>(DISPLAY_CURRENCY_CODES);

/**
 * Currencies whose Parallel Rate splits across more than one market, and the
 * markets (in display order). YER has two: Sanaa (old notes) and Aden (new
 * notes), roughly a 3x gap — they are shown separately and never blended.
 */
export const PARALLEL_MARKETS: Record<string, readonly { key: string; name: string }[]> = {
  YER: [
    { key: 'sanaa', name: 'صنعاء' },
    { key: 'aden', name: 'عدن' },
  ],
};

export const RATE_RANGES = ['1W', '1M', '1Y'] as const;
export type RateRange = (typeof RATE_RANGES)[number];

/**
 * Which price a dual-rate Currency is quoted on. `official` is the central-bank
 * rate (or the reference feed when no central-bank source exists); `parallel`
 * is the informal market rate. Metals ignore the basis.
 */
export const RATE_BASES = ['official', 'parallel'] as const;
export type RateBasis = (typeof RATE_BASES)[number];
