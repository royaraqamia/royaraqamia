import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { ViewerImageLink } from '@/frontend/ui/viewer/viewer-launcher';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const sources = [
  { url: '/media/cover.webp', alt: 'غلاف المنشور' },
  { url: '/media/two.png', alt: 'الصورة الثانية' },
];

describe('a post picture gallery', () => {
  it('opens the tapped picture and pages through this post only', async () => {
    render(
      <>
        <ViewerImageLink sources={sources} index={0}>
          <img src={sources[0]!.url} alt={sources[0]!.alt} />
        </ViewerImageLink>
        <ViewerImageLink sources={sources} index={1}>
          <img src={sources[1]!.url} alt={sources[1]!.alt} />
        </ViewerImageLink>
      </>
    );

    fireEvent.click(screen.getByAltText('الصورة الثانية'));

    const viewer = await screen.findByRole('dialog', { name: 'two.png' });
    expect(within(viewer).getByText('2 من 2')).toBeInTheDocument();

    fireEvent.click(within(viewer).getByRole('button', { name: 'السابق' }));

    expect(await screen.findByRole('dialog', { name: 'cover.webp' })).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByText('1 من 2')).toBeInTheDocument();
  });
});
