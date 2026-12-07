import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OpenLink } from '@/frontend/ui/shared/open-link';

const EXTERNAL = 'https://example.com/article';
const EXTERNAL_LABEL = 'فتح في المتصفح الخارجي';

function setBridge(bridge: unknown) {
  (globalThis as typeof globalThis & { Capacitor?: unknown }).Capacitor = bridge;
}

function nativeBridge(open: (...args: unknown[]) => unknown = async () => undefined) {
  setBridge({
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    Plugins: { Browser: { open } },
  });
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'Capacitor');
  vi.restoreAllMocks();
});

/**
 * An external address leaves the document through the platform browser, never
 * through the WebView that holds the app's cookies (issue #2230).
 */
describe('OpenLink', () => {
  it('hands an external address to the Capacitor browser, not to a navigation', async () => {
    const open = vi.fn(async () => undefined);
    nativeBridge(open);
    render(<OpenLink href={EXTERNAL}>المقال</OpenLink>);

    const link = screen.getByRole('link', { name: 'المقال' });
    expect(link).toHaveAttribute('href', EXTERNAL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('rel')).toContain('noreferrer');

    fireEvent.click(link);
    await waitFor(() => expect(open).toHaveBeenCalledWith({ url: EXTERNAL }));
    expect(window.location.href).not.toBe(EXTERNAL);
  });

  it('offers an explicit system-browser action beside the in-app browser link', () => {
    const open = vi.fn(async () => undefined);
    const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null);
    nativeBridge(open);
    render(<OpenLink href={EXTERNAL}>المقال</OpenLink>);

    fireEvent.click(screen.getByRole('button', { name: EXTERNAL_LABEL }));
    expect(windowOpen).toHaveBeenCalledWith(EXTERNAL, '_blank', 'noopener,noreferrer');
    expect(open).not.toHaveBeenCalled();
    expect(window.location.href).not.toBe(EXTERNAL);
  });

  it('stays a noopener new tab when the bridge is absent', () => {
    render(<OpenLink href={EXTERNAL}>المقال</OpenLink>);

    const link = screen.getByRole('link', { name: 'المقال' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('rel')).toContain('noreferrer');
    expect(screen.queryByRole('button', { name: EXTERNAL_LABEL })).toBeNull();

    // Nothing prevents the browser from opening that new tab itself.
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('keeps a same-origin address in this tab even inside the shell', async () => {
    const open = vi.fn(async () => undefined);
    nativeBridge(open);
    render(<OpenLink href={`${window.location.origin}/chats`}>المحادثات</OpenLink>);

    const link = screen.getByRole('link', { name: 'المحادثات' });
    await waitFor(() => expect(link).not.toHaveAttribute('target'));
    expect(link).not.toHaveAttribute('rel');
    expect(screen.queryByRole('button', { name: EXTERNAL_LABEL })).toBeNull();
  });

  it('renders a scheme nobody can answer as text, never as an href', () => {
    render(<OpenLink href="javascript:alert(1)">خطر</OpenLink>);

    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('خطر')).toBeInTheDocument();
  });
});
