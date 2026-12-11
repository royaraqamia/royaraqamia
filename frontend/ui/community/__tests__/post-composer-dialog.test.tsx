import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  createPost: vi.fn(),
  saveAndPublishPost: vi.fn(),
  updatePost: vi.fn(),
  saveDraft: vi.fn(),
  publishDraft: vi.fn(),
  scheduleDraft: vi.fn(),
  deleteDraft: vi.fn(),
  flush: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/frontend/api/blogpress', () => ({
  createPost: mocks.createPost,
  saveAndPublishPost: mocks.saveAndPublishPost,
  updatePost: mocks.updatePost,
}));

vi.mock('@/frontend/state/use-local-identity', () => ({
  useLocalIdentity: () => ({ identity: 'guest', sessionUserId: null }),
}));

vi.mock('@/frontend/state/blogpress/use-composer-drafts', () => ({
  useComposerDrafts: () => ({
    ready: true,
    online: true,
    saveDraft: mocks.saveDraft,
    publishDraft: mocks.publishDraft,
    scheduleDraft: mocks.scheduleDraft,
    deleteDraft: mocks.deleteDraft,
    flush: mocks.flush,
  }),
}));

vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));

// The real editor is Tiptap; the dialog's job is what it does with the Markdown
// the editor hands back, so the surface is a plain field here.
vi.mock('@/frontend/ui/notes/note-body-editor', () => ({
  NoteBodyEditor: ({
    initialMarkdown,
    onChange,
  }: {
    initialMarkdown: string;
    onChange: (markdown: string) => void;
  }) => (
    <textarea
      id="composer-body"
      aria-label="نص المنشور"
      defaultValue={initialMarkdown}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

import { PostComposerDialog } from '../post-composer-dialog';

beforeEach(() => {
  vi.clearAllMocks();
  // The composer's own device draft lives in IndexedDB; a fresh factory per
  // case keeps one test's unsent body out of the next.
  Object.defineProperty(globalThis, 'indexedDB', {
    value: new IDBFactory(),
    configurable: true,
    writable: true,
  });
});

afterEach(cleanup);

describe('PostComposerDialog', () => {
  it('keeps an unsent new post on the device when the composer closes', async () => {
    const first = render(<PostComposerDialog open onOpenChange={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText(/النَّص/), {
      target: { value: 'مسودّة لم تُنشر' },
    });
    await waitFor(() =>
      expect(screen.getByText('مسودّة محفوظة على هذا الجهاز.')).toBeInTheDocument()
    );
    first.unmount();

    render(<PostComposerDialog open onOpenChange={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByLabelText(/النَّص/)).toHaveValue('مسودّة لم تُنشر');
  });

  it('edits an existing post, keeping its slug and recomputing the description', async () => {
    mocks.updatePost.mockResolvedValue({ message: 'تمَّ حفظ المنشور' });
    const onSaved = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <PostComposerDialog
        open
        onOpenChange={onOpenChange}
        onSaved={onSaved}
        mode="edit"
        postId="p1"
        slug="test-post"
        initialBody="النص الأصلي للمنشور."
      />
    );

    expect(screen.getByText('تعديل المنشور')).toBeInTheDocument();

    const body = await screen.findByLabelText(/النَّص/);
    fireEvent.change(body, { target: { value: 'نص محدَّث طويل بما يكفي.' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التعديلات' }));

    await waitFor(() => expect(mocks.updatePost).toHaveBeenCalledTimes(1));
    expect(mocks.updatePost).toHaveBeenCalledWith('p1', {
      slug: 'test-post',
      content: 'نص محدَّث طويل بما يكفي.',
      cover_image: '',
      meta_title: '',
      meta_desc: 'نص محدَّث طويل بما يكفي.',
    });
    expect(onSaved).toHaveBeenCalledWith('test-post');
    expect(mocks.createPost).not.toHaveBeenCalled();
  });

  it('creates and publishes a new post in one request', async () => {
    mocks.createPost.mockResolvedValue({ id: 'p9', slug: 'post-abc12345' });
    const onSaved = vi.fn();

    render(<PostComposerDialog open onOpenChange={vi.fn()} onSaved={onSaved} />);

    fireEvent.change(await screen.findByLabelText(/النَّص/), {
      target: { value: 'محتوى المنشور.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'نشر' }));

    await waitFor(() => expect(mocks.createPost).toHaveBeenCalledTimes(1));
    expect(mocks.createPost).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'محتوى المنشور.',
        slug: expect.stringMatching(/^post-/),
        status: 'published',
      })
    );
    expect(mocks.saveAndPublishPost).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith(expect.stringMatching(/^post-/));
    expect(mocks.updatePost).not.toHaveBeenCalled();
  });

  it('rejects an empty body without calling the API', () => {
    render(<PostComposerDialog open onOpenChange={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'نشر' }));

    expect(mocks.toastError).toHaveBeenCalledWith('اكتب نص المنشور أولاً');
    expect(mocks.createPost).not.toHaveBeenCalled();
  });

  it('saves a new post as a local draft', async () => {
    mocks.saveDraft.mockResolvedValue({ id: 'd1', slug: 'post-draft1' });
    const onDraftSaved = vi.fn();

    render(
      <PostComposerDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onDraftSaved={onDraftSaved}
      />
    );

    fireEvent.change(await screen.findByLabelText(/النَّص/), {
      target: { value: 'مسودَّة غير منشورة.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /حفظ كمسود/ }));

    await waitFor(() => expect(mocks.saveDraft).toHaveBeenCalledTimes(1));
    expect(mocks.saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'مسودَّة غير منشورة.', status: 'draft' })
    );
    expect(onDraftSaved).toHaveBeenCalled();
    expect(mocks.createPost).not.toHaveBeenCalled();
  });
});
