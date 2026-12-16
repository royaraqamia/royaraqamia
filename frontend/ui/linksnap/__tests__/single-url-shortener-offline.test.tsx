import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/frontend/state/linksnap/use-shorten', () => ({
  useShortenLink: () => ({
    shorten: vi.fn(),
    loading: false,
    error: null,
    setError: vi.fn(),
  }),
}));

vi.mock('@/frontend/state/linksnap/use-slug-availability', () => ({
  useSlugAvailability: () => ({ status: 'idle', error: undefined }),
}));

vi.mock('@/frontend/ui/shared/use-sign-in-prompt', () => ({
  useSignInPrompt: () => ({ requireSignIn: vi.fn(), dialog: null }),
}));

import { SingleUrlShortener } from '../single-url-shortener';
import { SINGLE_URL_SHORTENER_COPY } from '../single-url-shortener-copy';

/**
 * Offline, the live session token is absent while the remembered account still
 * owns this store. The member keeps the signed-in form and its queued write;
 * only a real guest sees the guest sentence.
 */
describe('SingleUrlShortener signed-in face offline', () => {
  it('draws the member form without a live token when signedIn is true', () => {
    render(<SingleUrlShortener token={null} signedIn />);

    expect(screen.getByText(SINGLE_URL_SHORTENER_COPY.customLabel)).toBeInTheDocument();
    expect(screen.queryByText(SINGLE_URL_SHORTENER_COPY.guestHint)).toBeNull();
  });

  it('keeps the guest sentence for a real guest', () => {
    render(<SingleUrlShortener token={null} signedIn={false} />);

    expect(screen.getByText(SINGLE_URL_SHORTENER_COPY.guestHint)).toBeInTheDocument();
    expect(screen.queryByText(SINGLE_URL_SHORTENER_COPY.customLabel)).toBeNull();
  });
});
