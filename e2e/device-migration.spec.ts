import { test, expect, type Page } from '@playwright/test';

/**
 * `/migrate` is the one page the installed app opens at the old origin after
 * the update (#2514, ADR-0283). It must carry the guest rows the old origin
 * still holds and answer the app without a session; this spec seeds a Local
 * Store database the way the site would have, opens the page, and proves the
 * upload is one request with the rows in it.
 */

/** Writes one guest database with one row, as the site's own store would. */
async function seedGuestStore(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('habitflow__guest', 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('habits', { keyPath: 'id' });
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction('habits', 'readwrite');
          transaction.objectStore('habits').put({ id: 'h1', name: 'قراءة', updatedAt: 1 });
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      })
  );
}

test('the migration page uploads the guest rows and says what it left behind', async ({ page }) => {
  const uploads: Array<Record<string, unknown>> = [];
  await page.route('**/api/device/migration', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    uploads.push(body);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        migrationId: body.migrationId,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      }),
    });
  });

  await page.goto('/migrate');
  await seedGuestStore(page);
  await page.reload();

  const status = page.getByTestId('migrate-status');
  await expect(status).toContainText('جاهز لنقل 1 سجل');

  await page.getByTestId('migrate-start').click();
  await expect(status).toContainText('تم.');
  await expect(page.getByTestId('migrate-start')).toHaveCount(0);

  expect(uploads).toHaveLength(1);
  const payload = uploads[0] as { identity: string; databases: Array<{ name: string }> };
  expect(payload.identity).toBe('guest');
  expect(payload.databases.map((database) => database.name)).toContain('habitflow__guest');
});

test('a fresh install has nothing to send and never calls the endpoint', async ({ page }) => {
  let called = false;
  await page.route('**/api/device/migration', async (route) => {
    called = true;
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  await page.goto('/migrate');

  await expect(page.getByTestId('migrate-status')).toContainText('تم.');
  await expect(page.getByTestId('migrate-start')).toHaveCount(0);
  expect(called).toBe(false);
});
