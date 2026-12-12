import { afterEach, describe, expect, it, vi } from 'vitest';

/** Load the module after setting the build-inlined origin, as a build would. */
async function load(siteUrl: string) {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', siteUrl);
  return import('../get-base-url');
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('getBaseUrl', () => {
  it('names the configured origin, not the host the member is reading', async () => {
    const { getBaseUrl } = await load('https://royaraqamia.com');

    expect(window.location.origin).not.toBe('https://royaraqamia.com');
    expect(getBaseUrl()).toBe('https://royaraqamia.com');
  });

  it('normalizes the configured value to a bare scheme and host', async () => {
    const { getBaseUrl, getBaseHost } = await load('https://www.example.test/some/path');

    expect(getBaseUrl()).toBe('https://www.example.test');
    expect(getBaseHost()).toBe('www.example.test');
  });

  it('reads the configured value once, at module load, not on every call', async () => {
    const { getBaseUrl } = await load('https://one.example.test');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://two.example.test');

    expect(getBaseUrl()).toBe('https://one.example.test');
  });
});
