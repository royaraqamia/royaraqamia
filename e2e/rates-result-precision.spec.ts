import { expect, test, type Page } from '@playwright/test';
import { RATES_CONVERTER_COPY } from '@/frontend/ui/rates/rates-converter-copy';
import type { RatesBoard } from '@/shared/contracts/rates';

/**
 * The converter's answer is a money amount, not a count (#2392).
 *
 * The audit's capture at this viewport read «ر.س 4» for 1 USD and «$ 0» for 1
 * SAR, because the result was rounded to whole units. The board is live data, so
 * the expected figure is computed from the board the page converts from: the
 * assertion is the precision rule — two decimals for an amount at or above one
 * unit — not today's provider number.
 */
test.use({ viewport: { width: 393, height: 852 }, colorScheme: 'dark', locale: 'ar' });

/** The product's money precision, restated here so the spec does not read it
 * back from the implementation under test. */
const money = (amount: number): string =>
  new Intl.NumberFormat('ar-SA-u-nu-latn', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);

/** The board is USD-based: a currency's rate is units per dollar. */
function rateOf(board: RatesBoard, code: string): number {
  const currency = board.currencies.find((entry) => entry.code === code);
  if (!currency) throw new Error(`the board carries no ${code}`);
  return currency.rate;
}

async function openPair(page: Page, from: string, to: string): Promise<void> {
  await page.goto(`/rates?from=${from}&to=${to}&basis=official`);
  // The replacement pair is applied after mount (the document is prerendered),
  // so the answer only means what it says once the selects name it.
  await expect(page.locator('#rates-from')).toContainText(from);
  await expect(page.locator('#rates-to')).toContainText(to);
}

let board: RatesBoard;

test.beforeAll(async ({ request }) => {
  const response = await request.get('/api/rates/board');
  expect(response.ok()).toBe(true);
  board = (await response.json()) as RatesBoard;
  expect(board.base).toBe('USD');
});

test('1 USD in SAR paints the board rate, not a whole unit', async ({ page }) => {
  await openPair(page, 'USD', 'SAR');

  await expect(page.locator('[data-visual="result"]')).toContainText(money(rateOf(board, 'SAR')));
});

test('1 SAR in USD paints a fraction of a dollar, never zero', async ({ page }) => {
  await openPair(page, 'SAR', 'USD');

  const answer = money(1 / rateOf(board, 'SAR'));
  const result = page.locator('[data-visual="result"]');
  await expect(result).toContainText(answer);
  await expect(result).not.toContainText('0.00');
});

test('1 EUR in USD keeps its fraction', async ({ page }) => {
  await openPair(page, 'EUR', 'USD');

  await expect(page.locator('[data-visual="result"]')).toContainText(
    money(1 / rateOf(board, 'EUR'))
  );
});

test('a cleared amount draws the dash and a typed zero draws a zero', async ({ page }) => {
  await openPair(page, 'USD', 'SAR');

  const amount = page.locator('#rates-amount');
  const result = page.locator('[data-visual="result"]');
  await expect(result).toContainText(money(rateOf(board, 'SAR')));

  await amount.fill('');
  await expect(result).toContainText(RATES_CONVERTER_COPY.emptyResult);
  await expect(result).not.toContainText(RATES_CONVERTER_COPY.noConversion);

  await amount.fill('0');
  await expect(result).toContainText('0.00');
});
