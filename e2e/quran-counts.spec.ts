import { test, expect, type Page } from '@playwright/test';

/**
 * The ayah count is a counted noun, not a fixed label (#2331).
 *
 * «آيات» is the 3-10 form; one Ayah takes «آية», two take «آيتان», and 11-99 the
 * accusative singular the corpus' own `arabicCharCountNoun` prints. The rule is
 * written out here rather than imported, so the spec fails if the renderer and
 * the rule ever drift: the expected words are Arabic, not a copy of the code.
 *
 * Counts with a remainder read the last component, as the rest of the corpus
 * does: 286 ends in 86, so it takes the accusative («286 آيةً»), and 200, which
 * ends in nothing, the plain singular.
 */
function nounFor(count: number): string {
  if (count === 1) return 'آية';
  if (count === 2) return 'آيتان';

  const lastTwo = count % 100;
  if (lastTwo >= 3 && lastTwo <= 10) return 'آيات';
  if (lastTwo >= 11 && lastTwo <= 99) return 'آيةً';
  return 'آية';
}

function meta(page: Page, surah: number) {
  return page.locator(`[data-visual="quran-row-meta-${surah - 1}"]`);
}

test('the sura index prints the noun each count takes, on all 114 rows', async ({ page }) => {
  await page.goto('/quran');

  const rows = page.locator('[data-visual^="quran-row-meta-"]');
  await expect(rows).toHaveCount(114);

  for (let index = 0; index < 114; index += 1) {
    const text = (await rows.nth(index).innerText()).trim();
    const found = text.match(/(\d[\d,]*)/);
    if (!found) throw new Error(`row ${index + 1}: no numeral in «${text}»`);

    const numeral = found[0];
    const count = Number(numeral.replaceAll(',', ''));
    expect(text, `row ${index + 1}: the numeral is not the count it prints`).toContain(
      `${numeral} ${nounFor(count)}`
    );
  }
});

test('names the count in each form the data reaches', async ({ page }) => {
  await page.goto('/quran');

  // The audit's own rows: 7 (few), 286 (many past a hundred), 200 (round
  // hundred), 43 (many) and 3 (few), one per shape the index prints.
  for (const [surah, count] of [
    [1, 7],
    [2, 286],
    [3, 200],
    [13, 43],
    [108, 3],
  ] as const) {
    await expect(meta(page, surah), `surah ${surah}`).toContainText(`${count} ${nounFor(count)}`);
  }
});

test('the search names a group, a hit and the dual without a numeral', async ({ page }) => {
  await page.goto('/quran');

  const field = page.getByRole('textbox', { name: 'ابحث في القرآن' });
  const status = page.getByRole('status');

  // One hit: «1 آية», not the fixed plural.
  await field.fill('أبابيل');
  await expect(page.getByText('سورة الفيل · 1 آية', { exact: true })).toBeVisible();
  await expect(status).toHaveText('0 سورة، و1 آية مطابقة');

  // Two: the dual is a word, and it carries no figure at all.
  await field.fill('اعتدوا');
  const dual = page.getByText('سورة البقرة · آيتان', { exact: true });
  await expect(dual).toBeVisible();
  await expect(dual).not.toContainText(/\d/);
  await expect(status).toHaveText('0 سورة، وآيتان مطابقتان');

  // Five: the plural, and the sentence still agrees with it.
  await field.fill('تفعلوا');
  await expect(page.getByText('سورة البقرة · 5 آيات', { exact: true })).toBeVisible();
  await expect(status).toHaveText('0 سورة، و8 آيات مطابقة');
});

test('the surah header states the same noun as the row that led to it', async ({ page }) => {
  await page.goto('/quran/2');

  await expect(page.locator('[data-visual="quran-surah-meta"]')).toHaveText('مدنيَّة · 286 آيةً');
});
