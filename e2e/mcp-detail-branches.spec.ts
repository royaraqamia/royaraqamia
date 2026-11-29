import { test, expect, type Page } from '@playwright/test';

import { signIn } from './sign-in';
import { MCP_CONNECTION_COPY } from '../frontend/ui/mcp/connection-copy';

/**
 * #2030: the detail route's heading used to live inside the successful read,
 * so a guest, a failed read, a pending read and an id that no longer resolves
 * each drew a headingless page — and the not-found card had no way back.
 * The heading now belongs to the page, and every branch keeps it.
 */
const ROUTE = '/mcp/apps/e2e-detail-branch';
const DETAIL_READ = '**/api/me/mcp/connections/e2e-detail-branch';

test.use({ viewport: { width: 393, height: 852 } });

async function expectPageIdentity(page: Page): Promise<void> {
  await expect(page.locator('#main-content h1')).toHaveCount(1);
}

test('an unresolvable id keeps the heading and links back to the apps', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL!);
  await page.route(DETAIL_READ, (route) =>
    route.fulfill({ status: 404, contentType: 'application/json', body: '{"success":false}' })
  );

  await page.goto(ROUTE);

  await expectPageIdentity(page);
  await expect(page.locator('#main-content a[href="/mcp/apps"]')).toHaveCount(1);
  await expect(page.locator('#main-content')).toContainText(MCP_CONNECTION_COPY.detailNotFound);
});

test('a guest keeps the heading alongside its sign-in action', async ({ page }) => {
  await page.goto(ROUTE);

  await expectPageIdentity(page);
  await expect(page.locator('#main-content a[href^="/auth/login"]')).toBeVisible();
});

test('a failed read keeps the heading alongside its retry', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL!);
  await page.route(DETAIL_READ, (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"success":false}' })
  );

  await page.goto(ROUTE);

  await expectPageIdentity(page);
  await expect(page.locator('#main-content').getByRole('button')).toBeVisible();
});

test('a pending read keeps the heading above its skeleton', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL!);
  await page.route(DETAIL_READ, () => {
    // Leave the read open: the view stays in its loading branch.
    return new Promise<void>(() => {});
  });

  await page.goto(ROUTE);

  await expect(page.locator('#main-content [aria-busy="true"]')).toBeVisible();
  await expectPageIdentity(page);
});
