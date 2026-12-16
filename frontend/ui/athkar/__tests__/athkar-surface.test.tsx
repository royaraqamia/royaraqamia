import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import { AthkarSurface } from '../athkar-surface';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AthkarSurface', () => {
  it('paints the vendored sittings offline without a network read', () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('offline')));
    vi.stubGlobal('fetch', fetchSpy);

    render(<AthkarSurface />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/أذكار/);
    expect(screen.getByRole('tab', { name: 'أذكار الصَّباح' })).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('tab', { name: 'أذكار المساء' }));

    expect(screen.getByRole('tab', { name: 'أذكار المساء' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
