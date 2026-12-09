import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';

// `.env.local` first: it is the file the app and the dev server read, and the
// suite's credentials live with every other local value rather than in a shell
// export (which is both easy to leak into a history file and easy to forget).
dotenv.config({ path: ['.env.local', '.env'] });

const isCI = Boolean(process.env.CI);

const VIEWPORTS = {
  mobileSmall: { width: 320, height: 568 },
  mobileMedium: { width: 375, height: 812 },
  mobileLarge: { width: 428, height: 926 },
  tablet: { width: 768, height: 1024 },
};

export default defineConfig({
  testDir: './e2e',
  outputDir: 'node_modules/.playwright/test-results',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  retries: 1,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'node_modules/.playwright/report' }],
  ],
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    navigationTimeout: 60_000,
  },
  projects: [
    // The responsive projects are a width matrix, not a browser matrix. The
    // Apple descriptors carry `defaultBrowserType: 'webkit'`, which selected
    // WebKit for three of them while the E2E workflow installs Chromium only —
    // so those projects could not launch at all and listed tests nobody ran.
    // Pinning Chromium keeps the device's DPR/touch profile and the width, which
    // is what these specs are about.
    {
      name: 'responsive-mobile-small',
      use: {
        ...devices['Pixel 5'],
        browserName: 'chromium',
        viewport: VIEWPORTS.mobileSmall,
      },
      testMatch: /responsive/,
    },
    {
      name: 'responsive-mobile-medium',
      use: {
        ...devices['iPhone 13'],
        browserName: 'chromium',
        viewport: VIEWPORTS.mobileMedium,
      },
      testMatch: /responsive/,
    },
    {
      name: 'responsive-mobile-large',
      use: {
        ...devices['iPhone 14 Pro Max'],
        browserName: 'chromium',
        viewport: VIEWPORTS.mobileLarge,
      },
      testMatch: /responsive/,
    },
    {
      name: 'responsive-tablet',
      use: {
        ...devices['iPad Pro 11'],
        browserName: 'chromium',
        viewport: VIEWPORTS.tablet,
      },
      testMatch: /responsive/,
    },
    {
      name: 'existing-tests',
      use: {
        viewport: { width: 1280, height: 720 },
      },
      testIgnore: [/responsive/, /visual-contract/],
    },
    // The visual gate (#874, ADR-0118): one project, because the measurement *is*
    // the viewport, the DPR and the colour scheme. A second project at another
    // width would record a different page and the app would be measured against
    // the wrong one.
    {
      name: 'visual-gate',
      use: {
        ...devices['Pixel 7'],
        browserName: 'chromium',
        viewport: { width: 393, height: 852 },
        deviceScaleFactor: 2.75,
        isMobile: true,
        hasTouch: true,
        colorScheme: 'dark',
        locale: 'ar',
        timezoneId: 'Asia/Riyadh',
      },
      testMatch: /visual-contract/,
    },
  ],
  webServer: {
    command: isCI ? 'npm run build && npm run start' : 'npm run dev',
    port: 3000,
    reuseExistingServer: false,
    timeout: isCI ? 600_000 : 180_000,
    // A production build reads the public origin while prerendering and refuses
    // to guess (ADR-0178). The e2e server's own address is the honest value: it
    // is what the specs navigate to, and it keeps every absolute URL the build
    // writes inside the test run instead of pointing at production.
    env: {
      PUBLIC_ORIGIN: 'http://localhost:3000',
      NEXT_PUBLIC_SITE_URL: 'http://localhost:3000',
    },
  },
});
