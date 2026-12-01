import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  toastSuccess: vi.fn(),
  composerProps: {} as Record<string, unknown>,
  getDraft: vi.fn(),
  deleteDraft: vi.fn(),
  flush: vi.fn(),
  publishDraft: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn() },
}));

vi.mock('@/frontend/state/use-local-identity', () => ({
  useLocalIdentity: () => ({ identity: 'user-1' }),
}));

vi.mock('@/frontend/state/blogpress/use-composer-drafts', () => ({
  useComposerDrafts: () => ({
    ready: true,
    getDraft: mocks.getDraft,
    deleteDraft: mocks.deleteDraft,
    flush: mocks.flush,
    publishDraft: mocks.publishDraft,
    saveDraft: vi.fn(),
    scheduleDraft: vi.fn(),
    online: true,
  }),
}));

vi.mock('@/frontend/ui/plans/show-plan-error', () => ({
  showActionError: vi.fn(),
}));

vi.mock('@/frontend/ui/community/post-composer-dialog', () => ({
  PostComposerDialog: ({ open, ...props }: { open: boolean }) => {
    mocks.composerProps = props;
    return open ? <div>composer open</div> : null;
  },
}));

vi.mock('@/frontend/ui/shared/confirm-dialog', () => ({
  ConfirmDialog: ({
    open,
    title,
    confirmLabel,
    onConfirm,
  }: {
    open: boolean;
    title: string;
    confirmLabel: string;
    onConfirm: () => void;
  }) =>
    open ? (
      <div>
        <span>{title}</span>
        <button type="button" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    ) : null,
}));

import { OwnUnpublishedPosts } from '../own-unpublished-posts';
import type { Post } from '@/shared/contracts/blogpress';

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

function post(overrides: Partial<Post> = {}): Post {
  return {
    id: 'draft-1',
    author_id: 'u-1',
    slug: 'post-draft-1',
    content: 'body',
    status: 'draft',
    cover_image: null,
    meta_title: null,
    meta_desc: null,
    published_at: null,
    publish_at: null,
    view_count: 0,
    featured: false,
    community_visible: false,
    reading_time_minutes: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-02T00:00:00.000Z',
    ...overrides,
  };
}

describe('OwnUnpublishedPosts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getDraft.mockResolvedValue(null);
    mocks.deleteDraft.mockResolvedValue(undefined);
    mocks.flush.mockResolvedValue(undefined);
    mocks.publishDraft.mockResolvedValue(undefined);
  });

  it('badges a draft and opens the composer with the server body', async () => {
    render(<OwnUnpublishedPosts posts={[post()]} />);
    expect(screen.getByText('مسودة')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'تعديل' }));
    await waitFor(() => expect(screen.getByText('composer open')).toBeTruthy());
    expect(mocks.composerProps).toMatchObject({
      postId: 'draft-1',
      initialBody: 'body',
      initialStatus: 'draft',
    });
  });

  it('prefers a newer local edit over the server body', async () => {
    mocks.getDraft.mockResolvedValue({
      id: 'draft-1',
      content: 'local body',
      coverImage: '',
      metaTitle: '',
      publishAt: null,
      updatedAt: '2026-01-03T00:00:00.000Z',
    });
    render(<OwnUnpublishedPosts posts={[post()]} />);
    fireEvent.click(screen.getByRole('button', { name: 'تعديل' }));
    await waitFor(() => expect(screen.getByText('composer open')).toBeTruthy());
    expect(mocks.composerProps).toMatchObject({ initialBody: 'local body' });
  });

  it('opens the schedule picker for a reschedule action', async () => {
    render(
      <OwnUnpublishedPosts
        posts={[
          post({
            id: 'scheduled-1',
            status: 'scheduled',
            publish_at: '2030-01-01T12:00:00.000Z',
          }),
        ]}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'إعادة الجدولة' }));
    await waitFor(() => expect(screen.getByText('composer open')).toBeTruthy());
    expect(mocks.composerProps).toMatchObject({
      initialStatus: 'scheduled',
      initialScheduleOpen: true,
    });
  });

  it('deletes after confirmation and refreshes the profile', async () => {
    render(<OwnUnpublishedPosts posts={[post()]} />);
    fireEvent.click(screen.getByRole('button', { name: 'حذف' }));
    const deleteButtons = screen.getAllByRole('button', { name: 'حذف' });
    fireEvent.click(deleteButtons[deleteButtons.length - 1]!);
    await waitFor(() => expect(mocks.deleteDraft).toHaveBeenCalledWith('draft-1'));
    expect(mocks.flush).toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it('publishes immediately and refreshes the profile', async () => {
    render(<OwnUnpublishedPosts posts={[post()]} />);
    fireEvent.click(screen.getByRole('button', { name: 'نشر الآن' }));
    await waitFor(() => expect(mocks.publishDraft).toHaveBeenCalledWith('draft-1'));
    expect(mocks.refresh).toHaveBeenCalled();
  });

  afterEach(cleanup);
});
