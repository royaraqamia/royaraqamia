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

/** Seeds a guest database and returns a helper that says whether it is there. */
async function seedGuestDatabase(page: Page, name = 'habitflow__guest'): Promise<void> {
  await page.evaluate(
    (database) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(database, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('habits', { keyPath: 'id' });
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction('habits', 'readwrite');
          transaction.objectStore('habits').put({ id: 'h1', updatedAt: 1 });
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      }),
    name
  );
}

async function databaseNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => (await indexedDB.databases()).map((row) => row.name ?? ''));
}

test('?done= keeps the old copy until the bundle has pulled', async ({ page }) => {
  await page.route('**/api/device/migration/confirm', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, consumed: false, identity: 'guest' }),
    })
  );

  await page.goto('/migrate');
  await seedGuestDatabase(page);
  await page.goto('/migrate?done=3f0c5c1e-9a5e-4c3e-8b0b-2f6f2b0c9a11');

  await expect(page.getByTestId('migrate-status')).toContainText('لم يكتمل نقل البيانات');
  expect(await databaseNames(page)).toContain('habitflow__guest');
});

test('handoff mode uploads automatically and hands the ids to the shell', async ({ page }) => {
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
  await page.route('https://localhost/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>localhost</title>',
    })
  );

  await page.goto('/migrate');
  await seedGuestStore(page);
  await page.addInitScript(() => {
    (window as unknown as { RoyShellMigration: Record<string, unknown> }).RoyShellMigration = {
      handoff(json: string) {
        window.name = `handoff:${json}`;
      },
      noData() {
        window.name = 'nodata';
      },
      pending: () => '[]',
      status: () => '{}',
      restoreResult() {},
      cleaned() {},
    };
  });

  await page.goto('/migrate?handoff=1');
  await expect(page).toHaveURL('https://localhost/');
  const handed = await page.evaluate(() => window.name);
  expect(handed.startsWith('handoff:')).toBe(true);
  const entries = JSON.parse(handed.slice('handoff:'.length)) as Array<Record<string, unknown>>;
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ identity: 'guest', records: 1 });
  expect(uploads).toHaveLength(1);
});

test('handoff cleanup calls cleaned and returns to the bundle', async ({ page }) => {
  await page.route('**/api/device/migration/confirm', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, consumed: true, identity: 'guest' }),
    })
  );
  await page.route('https://localhost/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>localhost</title>',
    })
  );

  await page.goto('/migrate');
  await seedGuestDatabase(page);
  await page.addInitScript(() => {
    (window as unknown as { RoyShellMigration: Record<string, unknown> }).RoyShellMigration = {
      cleaned(json: string) {
        window.name = `cleaned:${json}`;
      },
    };
  });

  const id = '3f0c5c1e-9a5e-4c3e-8b0b-2f6f2b0c9a11';
  await page.goto(`/migrate?done=${id}&handoff=1`);
  await expect(page).toHaveURL('https://localhost/');
  expect(await page.evaluate(() => window.name)).toBe(`cleaned:["${id}"]`);
});

test('?done= deletes the old origin copy only after the server confirms', async ({ page }) => {
  const confirmations: Array<Record<string, unknown>> = [];
  await page.route('**/api/device/migration/confirm', async (route) => {
    confirmations.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, consumed: true, identity: 'guest' }),
    });
  });

  await page.goto('/migrate');
  await seedGuestDatabase(page);
  await seedGuestDatabase(page, 'notes__guest');
  await page.goto('/migrate?done=3f0c5c1e-9a5e-4c3e-8b0b-2f6f2b0c9a11');

  await expect(page.getByTestId('migrate-status')).toContainText('تم حذف نسخة هذا الأصل');
  expect(await databaseNames(page)).not.toContain('habitflow__guest');
  expect(await databaseNames(page)).not.toContain('notes__guest');
  expect(confirmations[0]).toMatchObject({
    version: 1,
    migrationId: '3f0c5c1e-9a5e-4c3e-8b0b-2f6f2b0c9a11',
  });
});
