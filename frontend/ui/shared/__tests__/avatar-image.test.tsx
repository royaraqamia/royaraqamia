import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  readCachedAvatar: vi.fn(),
  rememberAvatar: vi.fn(),
}));

vi.mock('@/frontend/shared/avatar-cache', () => mocks);

vi.mock('@/frontend/ui/shared/bounded-image', () => ({
  BoundedImage: ({
    src,
    alt,
    className,
    onLoad,
    onError,
  }: {
    src: string;
    alt: string;
    className?: string;
    onLoad?: (event: React.SyntheticEvent<HTMLImageElement>) => void;
    onError?: () => void;
  }) => (
    <img
      src={src}
      alt={alt}
      className={className}
      onLoad={(event) => onLoad?.(event)}
      onError={() => onError?.()}
    />
  ),
}));

import { AvatarImage } from '@/frontend/ui/shared/avatar-image';

describe('AvatarImage', () => {
  let createObjectURL: ReturnType<typeof vi.fn>;
  let revokeObjectURL: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mocks.readCachedAvatar.mockReset();
    mocks.rememberAvatar.mockReset();
    mocks.rememberAvatar.mockResolvedValue(undefined);
    createObjectURL = vi.fn(() => 'blob:cached-avatar');
    revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('draws the fallback when there is no avatar URL', () => {
    render(<AvatarImage src={null} alt="سارة" fallback={<span>س</span>} />);

    expect(screen.getByText('س')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('keeps the bytes of a loaded image for the next offline visit', async () => {
    render(
      <AvatarImage src="https://example.test/avatar.png" alt="سارة" fallback={<span>س</span>} />
    );

    fireEvent.load(screen.getByRole('img', { name: 'سارة' }));

    await waitFor(() =>
      expect(mocks.rememberAvatar).toHaveBeenCalledWith(
        'https://example.test/avatar.png',
        expect.stringContaining('avatar.png')
      )
    );
  });

  it('swaps a failed image for the cached copy', async () => {
    mocks.readCachedAvatar.mockResolvedValue(new Blob(['bytes'], { type: 'image/png' }));
    render(
      <AvatarImage src="https://example.test/avatar.png" alt="سارة" fallback={<span>س</span>} />
    );

    fireEvent.error(screen.getByRole('img', { name: 'سارة' }));

    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'سارة' })).toHaveAttribute('src', 'blob:cached-avatar')
    );
    expect(screen.getByText('س')).toBeInTheDocument();
  });

  it('shows only the initial when the image fails without a cached copy', async () => {
    mocks.readCachedAvatar.mockResolvedValue(null);
    render(
      <AvatarImage src="https://example.test/avatar.png" alt="سارة" fallback={<span>س</span>} />
    );

    fireEvent.error(screen.getByRole('img', { name: 'سارة' }));

    await waitFor(() => expect(screen.queryByRole('img')).not.toBeInTheDocument());
    expect(screen.getByText('س')).toBeInTheDocument();
  });
});
