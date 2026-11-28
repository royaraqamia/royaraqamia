import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ available: true, enabled: false }));

vi.mock('@/frontend/shared/keyboard', () => ({
  keyboardBridgeAvailable: () => mocks.available,
  keyboardEnabled: () => mocks.enabled,
}));

vi.mock('next/link', () => ({
  default: (props: { href: string; children: React.ReactNode }) => <a {...props} />,
}));

import { KeyboardDiscoveryCard } from '../keyboard-discovery-card';

const DISMISS_KEY = 'royaraqamia.keyboard-discovery.dismissed';
const TITLE = /لوحة مفاتيح عربية/;

beforeEach(() => {
  mocks.available = true;
  mocks.enabled = false;
  window.localStorage.clear();
});

afterEach(cleanup);

describe('KeyboardDiscoveryCard', () => {
  it('stays out of a browser, which has no IME to point at', async () => {
    mocks.available = false;
    render(<KeyboardDiscoveryCard />);

    await Promise.resolve();
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });

  it('offers the account row to the shell that has the IME off', async () => {
    render(<KeyboardDiscoveryCard />);

    expect(await screen.findByText(TITLE)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /الذهاب إلى الحساب/ })).toHaveAttribute(
      'href',
      '/account'
    );
  });

  it('goes quiet once Android reports the keyboard enabled', async () => {
    mocks.enabled = true;
    render(<KeyboardDiscoveryCard />);

    await Promise.resolve();
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });

  it('stays dismissed for the next launch', async () => {
    window.localStorage.setItem(DISMISS_KEY, '1');
    render(<KeyboardDiscoveryCard />);

    await Promise.resolve();
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });

  it('writes the dismissal when the member hides it', async () => {
    render(<KeyboardDiscoveryCard />);
    await screen.findByText(TITLE);

    fireEvent.click(screen.getByRole('button', { name: 'إخفاء بطاقة لوحة المفاتيح' }));

    expect(window.localStorage.getItem(DISMISS_KEY)).toBe('1');
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });
});
