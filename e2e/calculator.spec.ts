import { expect, test, type Page } from '@playwright/test';

/**
 * `/calculator`: the product's promise is arithmetic that matches what was
 * typed, a keypad that behaves like the phone calculators members already use,
 * and a history that survives a reload without an account or a network.
 */

const LABELS = {
  input: 'كتابة الحساب',
  result: 'النَّتيجة',
  clear: 'مسح',
  backspace: 'حذف',
  percent: 'في المئة',
  divide: 'قسمة',
  multiply: 'ضرب',
  subtract: 'طرح',
  add: 'جمع',
  equals: 'يساوي',
  decimal: 'فاصلة عشرية',
  sign: 'تغيير الإشارة',
  scientific: 'علمي',
  standard: 'عادي',
  sin: 'الجيب',
  factorial: 'عاملي',
  memoryPresent: 'توجد قيمة في الذاكرة',
  ms: 'تخزين في الذاكرة',
  historyReuse: 'إعادة استخدام العمليَّة',
  clearHistory: 'مسح السِّجل',
} as const;

async function press(page: Page, ...names: string[]) {
  for (const name of names) {
    await page.getByRole('button', { name, exact: true }).click();
  }
}

test('computes exact decimals, chained answers and the expression preview', async ({ page }) => {
  await page.goto('/calculator');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('الحاسبة');

  const input = page.getByLabel(LABELS.input, { exact: true });
  const result = page.getByRole('status', { name: LABELS.result, exact: true });

  await press(page, '0', LABELS.decimal, '1');
  await press(page, LABELS.add);
  await press(page, '0', LABELS.decimal, '2');
  await expect(input).toHaveValue('0.1+0.2');
  await expect(result).toHaveText('0.3');

  await press(page, LABELS.equals);
  await expect(result).toHaveText('0.3');

  // A third of one stays exact internally: Ans × 3 comes back as 1, not 0.999…
  await press(page, LABELS.clear);
  await press(page, '1', LABELS.divide, '3', LABELS.equals);
  await expect(result).toHaveText('0.333333333333');
  await press(page, LABELS.multiply, '3', LABELS.equals);
  await expect(result).toHaveText('1');
  await expect(input).toHaveValue('Ans×3');

  // History keeps the resolved expression, not the Ans token.
  const rows = page.getByRole('button', { name: new RegExp(LABELS.historyReuse) });
  await expect(rows.first()).toContainText('(1/3)×3');
  await expect(page.getByRole('button', { name: /1÷3 = 0\.333333333333/ })).toBeVisible();
});

test('smart percent matches big-brand calculators', async ({ page }) => {
  await page.goto('/calculator');
  const result = page.getByRole('status', { name: LABELS.result, exact: true });

  await press(page, '2', '0', '0', LABELS.add, '1', '0', LABELS.percent);
  await expect(result).toHaveText('220');
  await press(page, LABELS.equals);
  await expect(result).toHaveText('220');

  await press(page, LABELS.clear, '2', '0', '0', LABELS.multiply, '1', '0', LABELS.percent);
  await expect(result).toHaveText('20');

  await press(page, LABELS.clear, '2', '0', '0', LABELS.subtract, '1', '0', LABELS.percent);
  await expect(result).toHaveText('180');
});

test('scientific mode wraps operands, evaluates trig and keeps angle state', async ({ page }) => {
  await page.goto('/calculator');
  const input = page.getByLabel(LABELS.input, { exact: true });
  const result = page.getByRole('status', { name: LABELS.result, exact: true });

  await page.getByRole('tab', { name: LABELS.scientific, exact: true }).click();
  await press(page, '3', '0', LABELS.sin);
  await expect(input).toHaveValue('sin(30)');
  await expect(result).toHaveText('0.5');

  await press(page, LABELS.clear, '5', LABELS.factorial);
  await expect(result).toHaveText('120');

  await press(page, LABELS.clear, '3', LABELS.sign);
  await expect(input).toHaveValue('−3');
  await press(page, LABELS.clear);

  const angleButton = page.getByRole('button', { name: /وحدة الزَّوايا/ });
  await expect(angleButton).toContainText('DEG');
  await angleButton.click();
  await expect(angleButton).toContainText('RAD');

  await press(page, '9', '0', LABELS.sin);
  // sin(90 rad) is not 1; the unit really changed.
  await expect(result).not.toHaveText('1');
});

test('keyboard entry and keypad support desktop editing', async ({ page }) => {
  await page.goto('/calculator');
  const input = page.getByLabel(LABELS.input, { exact: true });
  const result = page.getByRole('status', { name: LABELS.result, exact: true });

  await input.click();
  await input.pressSequentially('7*8');
  await expect(input).toHaveValue('7×8');
  await expect(result).toHaveText('56');
  await input.press('Enter');
  await expect(result).toHaveText('56');

  await press(page, LABELS.clear);
  await page.getByRole('heading', { level: 1 }).click();
  await page.keyboard.press('4');
  await page.keyboard.press('+');
  await page.keyboard.press('5');
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('4+5');
  await expect(result).toHaveText('9');
});

test('history and memory persist on the device across a reload', async ({ page }) => {
  await page.goto('/calculator');
  const result = page.getByRole('status', { name: LABELS.result, exact: true });
  const input = page.getByLabel(LABELS.input, { exact: true });

  await press(page, '2', LABELS.add, '3', LABELS.equals);
  await expect(result).toHaveText('5');

  await page.getByRole('tab', { name: LABELS.scientific, exact: true }).click();
  await press(page, LABELS.ms);
  await expect(page.getByLabel(LABELS.memoryPresent, { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByLabel(LABELS.memoryPresent, { exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: LABELS.scientific, exact: true })).toHaveAttribute(
    'aria-selected',
    'true'
  );

  const row = page.getByRole('button', { name: /2\+3 = 5/ });
  await expect(row).toBeVisible();
  await row.click();
  await expect(input).toHaveValue('2+3');
  await expect(result).toHaveText('5');

  await press(page, LABELS.clearHistory);
  await expect(page.getByText('لا عمليَّات محفوظة بعد.')).toBeVisible();
});

test('keyboard digit layouts work and focused links keep Enter', async ({ page }) => {
  await page.goto('/calculator');
  const input = page.getByLabel(LABELS.input, { exact: true });
  const result = page.getByRole('status', { name: LABELS.result, exact: true });

  await page.getByRole('heading', { level: 1 }).click();
  await page.evaluate(() => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: '\u0663', bubbles: true, cancelable: true })
    );
  });
  await expect(input).toHaveValue('3');
  await expect(result).toHaveText('3');

  await page.evaluate(() => {
    const link = document.createElement('a');
    link.id = 'calculator-keyboard-link';
    link.href = '#calculator-keyboard-link';
    link.textContent = 'link';
    document.body.append(link);
    link.focus();
  });
  await page.keyboard.press('Enter');
  await expect.poll(() => new URL(page.url()).hash).toBe('#calculator-keyboard-link');
});

test('the apps sheet adds the calculator to the homepage door', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'التَّطبيقات', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('listitem')
    .filter({ hasText: 'الحاسبة' })
    .getByRole('button', { name: 'إضافة الحاسبة' })
    .click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.getByRole('tab', { name: 'الحاسبة' }).click();
  await expect(page).toHaveURL(/\/\?tab=\/calculator$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('الحاسبة');
  await expect(page.getByLabel(LABELS.input, { exact: true })).toBeVisible();

  // The homepage chunk carries the calculator's own stylesheet: its scientific
  // memory keys sit in one five-column row without visiting /calculator first.
  await page.getByRole('tab', { name: LABELS.scientific, exact: true }).click();
  const memory = page.getByRole('group', { name: 'الذاكرة' });
  await expect(memory.locator('button')).toHaveCount(5);
  const memoryTops = await memory
    .locator('button')
    .evaluateAll((buttons) =>
      buttons.map((button) => Math.round(button.getBoundingClientRect().top))
    );
  expect(new Set(memoryTops).size).toBe(1);
});

test('fits a 393 × 852 phone without horizontal scroll and keeps 44px keys', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/calculator');

  const seven = page.getByRole('button', { name: '7', exact: true });
  await expect(seven).toBeVisible();
  const box = await seven.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);

  await press(page, '7', LABELS.multiply, '8', LABELS.equals);
  await expect(page.getByRole('status', { name: LABELS.result, exact: true })).toHaveText('56');

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
