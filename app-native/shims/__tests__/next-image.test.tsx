import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import Image from '../next-image';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('next/image on the app target', () => {
  it('sends a loader result to the live origin from the bundle', () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    const loader = vi.fn(
      ({ src, width, quality }: { src: string; width: number; quality?: number }) =>
        `/_next/image?url=${encodeURIComponent(src)}&w=${width}&q=${quality ?? 75}`
    );

    render(
      <Image
        src="https://lh3.googleusercontent.com/avatar=s96-c"
        alt="عضو"
        width={96}
        height={96}
        quality={80}
        loader={loader}
      />
    );

    expect(loader).toHaveBeenCalledWith({
      src: 'https://lh3.googleusercontent.com/avatar=s96-c',
      width: 96,
      quality: 80,
    });
    expect(screen.getByRole('img', { name: 'عضو' }).getAttribute('src')).toBe(
      'https://royaraqamia.com/_next/image?url=https%3A%2F%2Flh3.googleusercontent.com%2Favatar%3Ds96-c&w=96&q=80'
    );
  });

  it('keeps an absolute loader result outside the site rewrite', () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    render(
      <Image
        src="photo.png"
        alt="صورة"
        width={64}
        height={64}
        loader={() => 'https://cdn.example.test/photo.png'}
      />
    );

    expect(screen.getByRole('img', { name: 'صورة' }).getAttribute('src')).toBe(
      'https://cdn.example.test/photo.png'
    );
  });

  it('leaves unoptimized and loader-less images raw', () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    const loader = vi.fn(() => '/should-not-run');
    const { rerender } = render(
      <Image
        src="https://cdn.example.test/avatar.png"
        alt="صورة"
        width={48}
        height={48}
        unoptimized
        loader={loader}
      />
    );
    expect(loader).not.toHaveBeenCalled();
    expect(screen.getByRole('img', { name: 'صورة' }).getAttribute('src')).toBe(
      'https://cdn.example.test/avatar.png'
    );

    rerender(<Image src="https://cdn.example.test/avatar.png" alt="صورة" width={48} height={48} />);
    expect(screen.getByRole('img', { name: 'صورة' }).getAttribute('src')).toBe(
      'https://cdn.example.test/avatar.png'
    );

    rerender(<Image src="/logo.webp" alt="شعار" width={48} height={48} />);
    expect(screen.getByRole('img', { name: 'شعار' }).getAttribute('src')).toBe('/logo.webp');
  });
});
