import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import dynamic from '../next-dynamic';

function Loading() {
  return <p>جاري</p>;
}

/** A loader that never answers: the frame the boundary paints meanwhile. */
function pendingLoader() {
  return new Promise<{ default: () => ReactElement }>(() => {});
}

describe('dynamic', () => {
  it('paints the loading component while the module is on its way', () => {
    const Lazy = dynamic(pendingLoader, { loading: Loading });

    render(<Lazy />);

    expect(screen.getByText('جاري')).toBeInTheDocument();
  });

  it('paints the module the loader answers', async () => {
    const Lazy = dynamic(async () => ({ default: () => <p>الملاحظات</p> }), {
      loading: Loading,
    });

    render(<Lazy />);

    expect(await screen.findByText('الملاحظات')).toBeInTheDocument();
  });

  it('passes props through to the loaded component', async () => {
    const Lazy = dynamic(
      async () => ({ default: ({ label }: { label: string }) => <p>{label}</p> }),
      { loading: Loading }
    );

    render(<Lazy label="بطاقات" />);

    expect(await screen.findByText('بطاقات')).toBeInTheDocument();
  });

  it('loads the module once, however many times it renders', async () => {
    const load = vi.fn(async () => ({ default: () => <p>مرة</p> }));
    const Lazy = dynamic(load, { loading: Loading });

    const { rerender } = render(<Lazy />);
    await screen.findByText('مرة');
    rerender(<Lazy />);

    expect(load).toHaveBeenCalledTimes(1);
  });
});
