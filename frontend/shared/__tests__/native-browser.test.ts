import { afterEach, describe, expect, it, vi } from 'vitest';

import { canOpenInAppBrowser, openInAppBrowser } from '@/frontend/shared/native-browser';

const URL = 'https://example.com/article';

function setBridge(bridge: unknown) {
  (globalThis as typeof globalThis & { Capacitor?: unknown }).Capacitor = bridge;
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'Capacitor');
  vi.restoreAllMocks();
});

/** A link may not import the OAuth shell module's weight into every route. */
describe('native-browser', () => {
  it('is false without a bridge or without the plugin', () => {
    expect(canOpenInAppBrowser()).toBe(false);
    setBridge({ isNativePlatform: () => true, Plugins: {} });
    expect(canOpenInAppBrowser()).toBe(false);
  });

  it('is false on a web page that happens to carry a plugin-shaped object', () => {
    setBridge({ isNativePlatform: () => false, Plugins: { Browser: { open: vi.fn() } } });
    expect(canOpenInAppBrowser()).toBe(false);
  });

  it('hands the address to the Browser plugin inside the shell', async () => {
    const open = vi.fn(async () => undefined);
    setBridge({ isNativePlatform: () => true, Plugins: { Browser: { open } } });

    expect(canOpenInAppBrowser()).toBe(true);
    await expect(openInAppBrowser(URL)).resolves.toBe(true);
    expect(open).toHaveBeenCalledWith({ url: URL });
  });

  it('reports failure so the link can fall back to a new tab', async () => {
    setBridge({
      isNativePlatform: () => true,
      Plugins: {
        Browser: {
          open: async () => {
            throw new Error('no browser');
          },
        },
      },
    });

    await expect(openInAppBrowser(URL)).resolves.toBe(false);
  });
});
