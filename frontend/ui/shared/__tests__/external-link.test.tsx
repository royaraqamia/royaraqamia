import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { externalLinkProps, LinkifiedText } from '@/frontend/ui/shared/linkified-text';

const api = vi.hoisted(() => ({ resolveMentionHandles: vi.fn() }));

vi.mock('@/frontend/api/usernames', () => api);

const EXTERNAL = 'https://example.com/article';

function setBridge(bridge: unknown) {
  (globalThis as typeof globalThis & { Capacitor?: unknown }).Capacitor = bridge;
}

function nativeBridge(open: (...args: unknown[]) => unknown = async () => undefined) {
  setBridge({
    isNativePlatform: () => true,
    Plugins: { Browser: { open } },
  });
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'Capacitor');
  vi.restoreAllMocks();
});

/**
 * A written address leaves the document through the platform browser, never
 * through the WebView that holds the app's cookies (issue #2230).
 */
describe('external links', () => {
  it('hands an address from written text to the Capacitor browser', async () => {
    const open = vi.fn(async () => undefined);
    nativeBridge(open);
    render(<LinkifiedText text={EXTERNAL} />);

    const link = screen.getByRole('link', { name: EXTERNAL });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('rel')).toContain('noreferrer');

    fireEvent.click(link);
    await waitFor(() => expect(open).toHaveBeenCalledWith({ url: EXTERNAL }));
    expect(window.location.href).not.toBe(EXTERNAL);
  });

  it('falls back to a new tab when the plugin cannot open the browser', async () => {
    const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null);
    nativeBridge(async () => {
      throw new Error('no browser');
    });
    render(<LinkifiedText text={EXTERNAL} />);

    fireEvent.click(screen.getByRole('link', { name: EXTERNAL }));
    await waitFor(() =>
      expect(windowOpen).toHaveBeenCalledWith(EXTERNAL, '_blank', 'noopener,noreferrer')
    );
  });

  it('stays a noopener new tab when the bridge is absent', () => {
    render(<LinkifiedText text={EXTERNAL} />);

    const link = screen.getByRole('link', { name: EXTERNAL });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('rel')).toContain('noreferrer');

    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('keeps a same-origin address in this tab', () => {
    const open = vi.fn(async () => undefined);
    nativeBridge(open);
    const sameOrigin = `${window.location.origin}/chats`;
    expect(externalLinkProps(sameOrigin)).toEqual({});
    render(<LinkifiedText text={sameOrigin} />);

    const link = screen.getByRole('link', { name: sameOrigin });
    expect(link).not.toHaveAttribute('target');
    expect(link).not.toHaveAttribute('rel');
    expect(open).not.toHaveBeenCalled();
  });

  it('refuses a scheme nobody can answer', () => {
    expect(externalLinkProps('javascript:alert(1)')).toBeNull();
    expect(externalLinkProps('data:text/html,<script>alert(1)</script>')).toBeNull();
  });

  it('keeps our own site in the app WebView when the bundled document runs on localhost', () => {
    nativeBridge();
    expect(externalLinkProps('https://royaraqamia.com/community')).toEqual({});
    expect(externalLinkProps('https://www.royaraqamia.com/community')).toEqual({});
    expect(externalLinkProps('https://example.com/community')).toMatchObject({ external: true });
  });
});
