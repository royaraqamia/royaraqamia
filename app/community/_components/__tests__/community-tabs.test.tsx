import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { CommunityTabs } from '../community-tabs';

describe('CommunityTabs', () => {
  it('names both views as addresses and marks the public one active', () => {
    render(<CommunityTabs active="all" />);

    const all = screen.getByRole('link', { name: 'الكل' });
    const following = screen.getByRole('link', { name: 'متابَعاتك' });

    expect(all).toHaveAttribute('href', '/community');
    expect(all).toHaveAttribute('aria-current', 'page');
    expect(following).toHaveAttribute('href', '/community/following');
    expect(following).not.toHaveAttribute('aria-current');
  });

  it('marks the personal view active on its own route', () => {
    render(<CommunityTabs active="following" />);

    expect(screen.getByRole('link', { name: 'متابَعاتك' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'الكل' })).not.toHaveAttribute('aria-current');
  });
});
