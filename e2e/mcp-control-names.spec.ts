import { test, expect, type Locator } from '@playwright/test';

import { signIn } from './sign-in';
import { MCP_STORE_COPY } from '../frontend/ui/apps/store-copy';
import { MCP_CONNECTION_COPY } from '../frontend/ui/mcp/connection-copy';
import { SERVICES_SHEET_COPY } from '../frontend/ui/navbar/services-sheet-copy';

/**
 * #2453: a row's control is the product's action on that row, and its accessible
 * name is the only thing that says which row. The store's connect button
 * answered to «ربط» on all 119 rows, and every tool switch to «مُفعَّلَة» or
 * «مُتوقِّفَة» — the state `aria-checked` already exposes. Both reads are stubbed
 * at the network layer, the same way `mcp-detail-branches.spec.ts` reaches the
 * states a signed-in live capture cannot.
 */

test.use({ viewport: { width: 393, height: 852 } });

const LIST_READ = '**/api/me/mcp/connections';
const CATALOGUE_READ = '**/api/mcp/marketplace/servers*';
const DETAIL_ROUTE = '/mcp/apps/e2e-control-names';
const DETAIL_READ = '**/api/me/mcp/connections/e2e-control-names';

const SPIRAL = {
  registryName: 'io.spiral/ads',
  title: 'Spiral',
  description: 'ابحث في إعلانات المنافسين، واكتشف الاتجاهات الإبداعية، وأنشئ إعلانات لتطبيقك.',
  nameAr: 'سبيرال',
  iconUrl: null,
  verified: true,
  featuredRank: null,
  connectable: true,
  connectableReason: null,
  authMode: 'oauth',
  probeAuthMode: 'oauth',
  publishedAt: null,
  requestedScopes: [],
};

test('the store names each connect button after its row (#2453)', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL!);
  await page.route(LIST_READ, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"success":true,"data":[]}',
    })
  );
  await page.route(CATALOGUE_READ, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { servers: [SPIRAL], nextCursor: null } }),
    })
  );

  await page.goto('/mcp/apps');

  const named = MCP_STORE_COPY.connectAria.replace('{name}', SPIRAL.title);
  await expect(page.getByRole('button', { name: named })).toHaveCount(1);
  // The verb alone is not a name: no button in the catalogue answers to «ربط».
  await expect(page.getByRole('button', { name: MCP_STORE_COPY.connect, exact: true })).toHaveCount(
    0
  );
});

test('a tool switch is named by its tool, never by its state (#2453)', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL!);
  await page.route(DETAIL_READ, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          id: 'e2e-control-names',
          registryName: 'io.spiral/ads',
          displayName: 'Spiral',
          enabled: true,
          permissionLevel: 'ask',
          authMode: 'oauth',
          status: 'active',
          toolCount: 3,
          connectedAt: '2026-12-01T00:00:00.000Z',
          lastUsedAt: null,
          lastError: null,
          scopes: ['ads:read'],
          tools: [
            {
              name: 'search_ads',
              description: 'Read competitor adverts',
              readOnly: true,
              enabled: true,
              stale: false,
            },
            {
              name: 'create_advert',
              description: null,
              readOnly: false,
              enabled: false,
              stale: false,
            },
            {
              name: 'list_campaigns',
              description: 'List campaigns',
              readOnly: true,
              enabled: true,
              stale: false,
            },
          ],
        },
      }),
    })
  );

  await page.goto(DETAIL_ROUTE);

  await expect(page.getByRole('switch', { name: 'search_ads' })).toHaveCount(1);
  await expect(page.getByRole('switch', { name: 'create_advert' })).toHaveCount(1);
  await expect(page.getByRole('switch', { name: 'list_campaigns' })).toHaveCount(1);
  // The connection's own switch names the connection too.
  await expect(page.getByRole('switch', { name: 'Spiral' })).toHaveCount(1);

  // State lives in `aria-checked`; no switch is left named by it alone.
  await expect(
    page.getByRole('switch', { name: MCP_CONNECTION_COPY.toolEnabled, exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole('switch', { name: MCP_CONNECTION_COPY.toolDisabled, exact: true })
  ).toHaveCount(0);
});

/**
 * #2753: the internal-app picker's row toggles are named by their app and
 * current verb, not just «إضافة» — otherwise every one of the 11 rows answers
 * to the same bare action. Both hosts (the page and the sheet) draw the same
 * component, so both are checked.
 */
async function expectNamedServicesRows(scope: Locator) {
  const rows = scope.locator('[data-visual="services-row"]');
  const actions = scope.locator('[data-visual="services-row-action"]');
  await expect(rows).toHaveCount(11);
  await expect(actions).toHaveCount(11);

  for (const row of await rows.all()) {
    const label = await row.locator('span.truncate').innerText();
    const action = row.locator('[data-visual="services-row-action"]');
    const pressed = await action.getAttribute('aria-pressed');
    const template =
      pressed === 'true' ? SERVICES_SHEET_COPY.removeAria : SERVICES_SHEET_COPY.addAria;
    await expect(action).toHaveAccessibleName(template.replace('{name}', label));
    await expect(action).toHaveAttribute('aria-pressed', pressed ?? 'false');
  }

  // No row is left named by the bare verb alone.
  await expect(
    scope.getByRole('button', { name: SERVICES_SHEET_COPY.add, exact: true })
  ).toHaveCount(0);
  await expect(
    scope.getByRole('button', { name: SERVICES_SHEET_COPY.remove, exact: true })
  ).toHaveCount(0);

  const snapshot = await scope.ariaSnapshot();
  expect(snapshot).not.toMatch(/^\s*- button "إضافة"\s*$/m);
  expect(snapshot).not.toMatch(/^\s*- button "إزالة"\s*$/m);

  // The added state changes the name with the verb while the visible text and
  // aria-pressed stay in step.
  const first = actions.first();
  const firstRow = rows.first();
  const firstLabel = await firstRow.locator('span.truncate').innerText();
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(first).toHaveAccessibleName(
    SERVICES_SHEET_COPY.removeAria.replace('{name}', firstLabel)
  );
  await expect(first).toHaveText(SERVICES_SHEET_COPY.remove);
}

test('the internal-app picker names each row toggle by its app (#2753)', async ({ page }) => {
  await page.goto('/mcp/apps?tab=internal');
  await expectNamedServicesRows(page.locator('main'));
});

test('the apps sheet names each internal row toggle by its app (#2753)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'التَّطبيقات', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expectNamedServicesRows(dialog);
});
