import { describe, it, expect, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
  }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

const localIdentity = vi.hoisted(() => ({
  value: {
    identity: 'user:u-1',
    sessionUserId: 'u-1' as string | null,
    hasSession: true,
    isLoading: false,
    isUnconfirmed: false,
  },
}));

vi.mock('@/frontend/state/use-local-identity', () => ({
  useLocalIdentity: () => localIdentity.value,
}));

import { MemberChatCta } from '../member-chat-cta';

type LocalIdentity = typeof localIdentity.value;

function asViewer(overrides: Partial<LocalIdentity> = {}) {
  localIdentity.value = {
    identity: 'user:u-1',
    sessionUserId: 'u-1',
    hasSession: true,
    isLoading: false,
    isUnconfirmed: false,
    ...overrides,
  };
}

/* Radix Dialog measures content with ResizeObserver; jsdom does not ship it. */
beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

beforeEach(() => {
  asViewer();
});

afterEach(cleanup);

/**
 * A profile is public, but «راسلني» on your own is a conversation with
 * yourself. The document can no longer answer who is reading it, so the answer
 * comes from the session this device already holds, and the door stays pending
 * while that check runs instead of appearing and vanishing (#1375).
 */
describe('MemberChatCta', () => {
  it('draws the chat action for another member', () => {
    render(<MemberChatCta username="royaraqamia" memberId="u-2" />);

    expect(screen.getByRole('link', { name: /راسلني/ })).toHaveAttribute(
      'href',
      '/chats/new?to=royaraqamia'
    );
  });

  it('draws nothing on the member’s own profile', () => {
    render(<MemberChatCta username="royaraqamia" memberId="u-1" />);

    expect(screen.queryByRole('link', { name: /راسلني/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /راسلني/ })).not.toBeInTheDocument();
  });

  it('encodes a handle that needs it, so the thread opens on the member', () => {
    render(<MemberChatCta username="رؤية" memberId="u-2" />);

    expect(screen.getByRole('link', { name: /راسلني/ })).toHaveAttribute(
      'href',
      `/chats/new?to=${encodeURIComponent('رؤية')}`
    );
  });

  it('asks a guest to sign in where they are, returning them to the chat', () => {
    asViewer({ sessionUserId: null, hasSession: false });
    render(<MemberChatCta username="royaraqamia" memberId="u-2" />);

    const cta = screen.getByRole('button', { name: /راسلني/ });
    expect(screen.queryByRole('link', { name: /راسلني/ })).not.toBeInTheDocument();

    fireEvent.click(cta);

    expect(screen.getByText('سجِّل الدُّخول للمتابعة')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'تسجيل الدُّخول' })).toHaveAttribute(
      'href',
      `/auth/login?redirect=${encodeURIComponent('/chats/new?to=royaraqamia')}`
    );
  });

  it('draws neither door while the session check is still running', () => {
    asViewer({ sessionUserId: null, hasSession: false, isLoading: true });
    render(<MemberChatCta username="royaraqamia" memberId="u-2" />);

    expect(screen.queryByRole('link', { name: /راسلني/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /راسلني/ })).not.toBeInTheDocument();
  });
});
