import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { MemberHandle } from '../member-handle';

describe('MemberHandle', () => {
  it('renders the @handle as an isolated left-to-right run whose label keeps the @', () => {
    render(<MemberHandle username="royaraqamia" />);

    const handle = screen.getByText('@royaraqamia');
    expect(handle.tagName).toBe('SPAN');
    expect(handle).toHaveAttribute('dir', 'ltr');
    expect(handle).toHaveStyle({ unicodeBidi: 'isolate' });
    expect(handle.className).toContain('truncate');
    expect(handle.className).toContain('text-end');
  });

  it('lets a row pick its element and typography without losing the isolation', () => {
    render(<MemberHandle as="p" username="salh-bn-mhmd-alaydrws" className="text-sm" />);

    const handle = screen.getByText('@salh-bn-mhmd-alaydrws');
    expect(handle.tagName).toBe('P');
    expect(handle).toHaveAttribute('dir', 'ltr');
    expect(handle).toHaveStyle({ unicodeBidi: 'isolate' });
    expect(handle.className).toContain('text-sm');
    expect(handle.className).not.toContain('text-xs');
  });

  it('lets a centered header override the default end alignment', () => {
    render(<MemberHandle as="p" username="ahmed-muhammed" className="text-center" />);

    const handle = screen.getByText('@ahmed-muhammed');
    expect(handle.className).toContain('text-center');
    expect(handle.className).not.toContain('text-end');
  });
});
