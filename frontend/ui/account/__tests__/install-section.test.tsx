import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

import type { ShellManifest, ShellUpdateSnapshot } from '@/frontend/shared/shell-update';

const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36';
const SHELL_UA = `${ANDROID_UA} RoyaraqamiaShell/1.10.0+21000`;
const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const IOS_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const IOS_CHROME_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1';
/** iPadOS reports the Macintosh agent; only the touch points tell it apart. */
const MAC_SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const FIREFOX_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0';

const APK_URL = 'https://example.test/royaraqamia-1.0.4.apk';

const manifest: ShellManifest = {
  versionCode: 21100,
  versionName: '1.11.0',
  apkUrl: APK_URL,
  minSupportedVersionCode: 20000,
  rollout: 100,
  notes: 'تحسين: تحسينات عامة في الأداء والاستقرار',
  sizeBytes: 17_476_444,
  releasedAt: '2026-12-13',
};

const snapshotOf = (over: Partial<ShellUpdateSnapshot> = {}): ShellUpdateSnapshot => ({
  status: 'current',
  installedCode: 21000,
  installedName: '1.10.0',
  latest: manifest,
  checkedAt: Date.now(),
  failure: null,
  updatePending: false,
  ...over,
});

const mocks = vi.hoisted(() => ({
  pwa: {
    canInstall: true,
    isInstalled: false,
    promptInstall: vi.fn(async () => true),
  },
  manifest: null as unknown,
  snapshot: null as unknown,
  check: vi.fn(),
  revalidate: vi.fn(),
  offer: vi.fn(),
  subscribe: () => () => {},
}));

vi.mock('@/frontend/ui/PWAProvider', () => ({
  usePWAContext: () => mocks.pwa,
}));

/* Keep the real decision logic; only the store's inputs are faked. */
vi.mock('@/frontend/shared/shell-update', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/frontend/shared/shell-update')>();
  return {
    ...actual,
    fetchShellManifest: vi.fn(async () => mocks.manifest),
    getShellUpdateState: () => mocks.snapshot,
    subscribeShellUpdate: mocks.subscribe,
    checkShellUpdate: (options?: { force?: boolean }) =>
      options?.force ? mocks.check() : mocks.revalidate(),
  };
});

import { InstallSection } from '../install-section';

function setDevice(userAgent: string, maxTouchPoints = 0) {
  Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true });
  Object.defineProperty(navigator, 'maxTouchPoints', {
    value: maxTouchPoints,
    configurable: true,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pwa.canInstall = true;
  mocks.pwa.isInstalled = false;
  mocks.manifest = manifest;
  mocks.snapshot = snapshotOf();
  mocks.check.mockImplementation(async () => mocks.snapshot as ShellUpdateSnapshot);
  mocks.revalidate.mockImplementation(async () => mocks.snapshot as ShellUpdateSnapshot);
  setDevice(ANDROID_UA);
});

afterEach(cleanup);

describe('InstallSection on Android', () => {
  it('offers the APK alone, as the row itself', async () => {
    render(<InstallSection />);

    const apk = await screen.findByRole('link', { name: /تنزيل تطبيق الأندرويد/ });
    expect(apk).toHaveAttribute('href', APK_URL);
    expect(apk).toHaveAttribute('download');
    expect(apk).toHaveTextContent('1.11.0');

    // The PWA is not a second channel here: no prompt and no browser row.
    expect(screen.queryByText('تثبيت التَّطبيق')).not.toBeInTheDocument();
    expect(screen.queryByText(/تطبيق الويب/)).not.toBeInTheDocument();
  });

  it('offers no install prompt even when the browser can install the PWA', async () => {
    render(<InstallSection />);

    await screen.findByRole('link', { name: /تنزيل تطبيق الأندرويد/ });
    expect(mocks.pwa.promptInstall).not.toHaveBeenCalled();
  });

  it('renders nothing when the manifest cannot be read', async () => {
    mocks.manifest = null;
    render(<InstallSection />);

    await Promise.resolve();
    await Promise.resolve();
    expect(screen.queryByText(/تنزيل تطبيق الأندرويد/)).not.toBeInTheDocument();
    expect(screen.queryByText('تثبيت التَّطبيق')).not.toBeInTheDocument();
  });
});

describe('InstallSection on a desktop', () => {
  beforeEach(() => {
    setDevice(DESKTOP_CHROME_UA);
  });

  it('offers one row that asks the browser to install the PWA', async () => {
    render(<InstallSection />);

    const row = await screen.findByRole('button', { name: /تثبيت التَّطبيق/ });
    expect(screen.queryByText(/تنزيل تطبيق الأندرويد/)).not.toBeInTheDocument();

    fireEvent.click(row);
    expect(mocks.pwa.promptInstall).toHaveBeenCalledTimes(1);
  });

  it('drops the row when the browser has no prompt to offer', async () => {
    mocks.pwa.canInstall = false;
    render(<InstallSection />);

    await Promise.resolve();
    expect(screen.queryByText('تثبيت التَّطبيق')).not.toBeInTheDocument();
  });

  it('drops the row once the app is installed', async () => {
    mocks.pwa.isInstalled = true;
    render(<InstallSection />);

    await Promise.resolve();
    expect(screen.queryByText('تثبيت التَّطبيق')).not.toBeInTheDocument();
  });

  it('writes Safari’s own steps instead of a button it cannot press', async () => {
    setDevice(MAC_SAFARI_UA);
    render(<InstallSection />);

    expect(await screen.findByText(/من قائمة ملف ← إضافة إلى Dock/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('renders nothing on Firefox, which has no install path at all', async () => {
    setDevice(FIREFOX_UA);
    render(<InstallSection />);

    await Promise.resolve();
    expect(screen.queryByText('تثبيت التَّطبيق')).not.toBeInTheDocument();
  });
});

describe('InstallSection on iOS', () => {
  it('writes the Share steps for Safari', async () => {
    setDevice(IOS_SAFARI_UA, 5);
    render(<InstallSection />);

    expect(
      await screen.findByText(/من زر المشاركة ← إضافة إلى الشَّاشة الرَّئيسيَّة/)
    ).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('treats an iPad, which reports a Mac agent, as iOS rather than desktop', async () => {
    setDevice(MAC_SAFARI_UA, 5);
    render(<InstallSection />);

    expect(
      await screen.findByText(/من زر المشاركة ← إضافة إلى الشَّاشة الرَّئيسيَّة/)
    ).toBeInTheDocument();
  });

  it('renders nothing in Chrome on iOS, which cannot add to the home screen', async () => {
    setDevice(IOS_CHROME_UA, 5);
    render(<InstallSection />);

    await Promise.resolve();
    expect(screen.queryByText('تثبيت التَّطبيق')).not.toBeInTheDocument();
  });
});

describe('InstallSection inside the Android shell', () => {
  beforeEach(() => {
    setDevice(SHELL_UA);
    Object.defineProperty(globalThis, 'RoyShellUpdate', {
      value: { offer: mocks.offer },
      configurable: true,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'RoyShellUpdate');
  });

  it('names the installed version under the check', async () => {
    mocks.snapshot = snapshotOf({ installedName: '1.0.7' });
    render(<InstallSection />);

    const check = await screen.findByRole('button', { name: /التَّحقُّق من وجود تحديث/ });
    expect(check).toHaveTextContent('الإصدار 1.0.7');
  });

  it('keeps the version-line marker the diagnostics gesture taps', async () => {
    render(<InstallSection />);

    const check = await screen.findByRole('button', { name: /التَّحقُّق من وجود تحديث/ });
    const marked = check.querySelector('[data-instrument-secret]');
    expect(marked).not.toBeNull();
    expect(marked).toHaveTextContent('الإصدار 1.10.0');
  });

  it('offers a check instead of an install', async () => {
    render(<InstallSection />);

    await screen.findByRole('button', { name: /التَّحقُّق من وجود تحديث/ });
    expect(screen.queryByText('تثبيت التَّطبيق')).not.toBeInTheDocument();
    expect(screen.queryByText(/تنزيل تطبيق الأندرويد/)).not.toBeInTheDocument();
  });

  it('reports a current shell with when it last checked, inside the row', async () => {
    render(<InstallSection />);

    const row = await screen.findByRole('button', { name: /التَّحقُّق من وجود تحديث/ });
    expect(row).toHaveTextContent('الإصدار 1.10.0 · أنت على أحدث إصدار');
    expect(row).toHaveTextContent('آخر تحقّق');
    expect(screen.queryByRole('status')).toBeInTheDocument();
  });

  it('says nothing is available on a staged rollout', async () => {
    mocks.snapshot = snapshotOf({ status: 'waiting', updatePending: false });
    render(<InstallSection />);

    const row = await screen.findByRole('button', { name: /التَّحقُّق من وجود تحديث/ });
    expect(row).toHaveTextContent('الإصدار 1.10.0 · لا تحديث متاح الآن');
    expect(screen.getByText('تحقّق')).toBeInTheDocument();
  });

  it('offers the newer release with its size and note, and asks for the card', async () => {
    mocks.snapshot = snapshotOf({ status: 'available', updatePending: true });
    render(<InstallSection />);

    const row = await screen.findByRole('button', { name: /التَّحقُّق من وجود تحديث/ });
    expect(row).toHaveTextContent('الإصدار 1.10.0 ← 1.11.0 · 16.7 م.ب');
    expect(row).toHaveTextContent('تحسين: تحسينات عامة في الأداء والاستقرار');
    expect(screen.getByText('تحديث')).toBeInTheDocument();

    fireEvent.click(row);
    expect(mocks.offer).toHaveBeenCalledTimes(1);
  });

  it('keeps the reopen notice when the shell cannot show the card', async () => {
    Object.defineProperty(globalThis, 'RoyShellUpdate', { value: {}, configurable: true });
    mocks.snapshot = snapshotOf({ status: 'available', updatePending: true });
    render(<InstallSection />);

    fireEvent.click(await screen.findByRole('button', { name: /التَّحقُّق من وجود تحديث/ }));

    expect(screen.getByText('سيُعرَض عليك التَّحديث عند إعادة فتح التَّطبيق')).toBeInTheDocument();
    expect(mocks.offer).not.toHaveBeenCalled();
  });

  it('distinguishes an offline check and offers a retry', async () => {
    mocks.snapshot = snapshotOf({
      status: 'failed',
      failure: 'offline',
      checkedAt: null,
      updatePending: false,
    });
    render(<InstallSection />);

    const row = await screen.findByRole('button', { name: /التَّحقُّق من وجود تحديث/ });
    expect(row).toHaveTextContent('تعذّر التَّحقُّق — لا يوجد اتصال بالإنترنت');
    expect(screen.getByText('إعادة المحاولة')).toBeInTheDocument();

    fireEvent.click(row);
    expect(mocks.check).toHaveBeenCalledTimes(1);
    expect(mocks.offer).not.toHaveBeenCalled();
  });

  it('reports a failed check in one sentence', async () => {
    mocks.snapshot = snapshotOf({
      status: 'failed',
      failure: 'http',
      checkedAt: null,
      updatePending: false,
    });
    render(<InstallSection />);

    const row = await screen.findByRole('button', { name: /التَّحقُّق من وجود تحديث/ });
    expect(row).toHaveTextContent('الإصدار 1.10.0 · تعذّر التَّحقُّق من التَّحديث');
  });

  it('stands the row pending while a check runs', async () => {
    mocks.snapshot = snapshotOf({ status: 'checking', checkedAt: null });
    render(<InstallSection />);

    const row = await screen.findByRole('button', { name: /التَّحقُّق من وجود تحديث/ });
    expect(row).toBeDisabled();
    expect(row).toHaveAttribute('aria-busy', 'true');
    expect(row).toHaveTextContent('جاري التَّحقُّق…');
  });

  it('checks when it appears and again when the document returns', async () => {
    render(<InstallSection />);
    await screen.findByRole('button', { name: /التَّحقُّق من وجود تحديث/ });
    expect(mocks.revalidate).toHaveBeenCalledTimes(1);

    fireEvent(document, new Event('visibilitychange'));
    expect(mocks.revalidate).toHaveBeenCalledTimes(2);

    fireEvent(window, new Event('online'));
    expect(mocks.revalidate).toHaveBeenCalledTimes(3);
  });

  it('never asks for the card by itself', async () => {
    mocks.snapshot = snapshotOf({ status: 'available', updatePending: true });
    render(<InstallSection />);

    await screen.findByRole('button', { name: /التَّحقُّق من وجود تحديث/ });
    expect(mocks.offer).not.toHaveBeenCalled();
  });
});
