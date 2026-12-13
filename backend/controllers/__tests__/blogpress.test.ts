import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetAuthUser = vi.fn();
const planMocks = vi.hoisted(() => ({
  cap: vi.fn(),
  count: vi.fn(),
  claim: vi.fn(),
}));
const mockPosts = {
  publishPost: vi.fn(),
  saveAndPublishPost: vi.fn(),
  createAndPublishPost: vi.fn(),
  bulkActionPosts: vi.fn(),
  restorePost: vi.fn(),
};
const mockMedia = {
  uploadImage: vi.fn(),
  deleteOrphanedImages: vi.fn(),
};
const mockRepository = {
  createPost: vi.fn(),
  getPostByClientId: vi.fn(),
  getPostForUser: vi.fn(),
  updatePost: vi.fn(),
  deletePost: vi.fn(),
  unpublishPost: vi.fn(),
  countPostsInStatus: vi.fn(),
  bulkSetPostCategories: vi.fn(),
  resolveBulkPublishTargets: vi.fn(),
  listTagsByAuthor: vi.fn(),
};

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/config/identity', async () => {
  const { identityDouble } = await import('@/backend/identity/__tests__/test-double');
  return identityDouble({
    session: async () => {
      const { user, supabase } = await mockGetAuthUser();
      return { user, client: supabase };
    },
  });
});

vi.mock('@/backend/config/blogpress', () => ({
  createBlogpressPostsModule: () => ({ posts: mockPosts, repository: mockRepository }),
  createBlogpressMediaService: () => mockMedia,
}));

vi.mock('@/backend/config/plans', () => ({
  createPlanGate: () => ({
    count: planMocks.count,
    claim: planMocks.claim,
    release: async () => {},
    cap: planMocks.cap,
    caps: async () => ({ plan: 'free', unlimited: false, caps: {} }),
    report: async () => ({ recorded: 0, alreadyRecorded: 0, refused: 0 }),
  }),
}));

import {
  bulkPostsAction,
  createPost,
  deletePost,
  publishPost,
  restorePost,
  saveAndPublishPost,
  unpublishPost,
  updatePost,
  uploadMedia,
} from '@/backend/controllers/blogpress';
import { AppError } from '@/backend/shared/errors';
import { OwnedItemCapReachedError } from '@/backend/services/plans/usage-service';
import { forbidden } from '@/backend/transport/refusal';
import { OWNED_ITEMS } from '@/shared/contracts/plans';
import type { SessionIdentity } from '@/backend/transport/authenticated-handler';

const IDENTITY = {
  userId: 'u-1',
  userEmail: 'author@b.com',
  supabase: {},
} as unknown as SessionIdentity;

const CLIENT_ID = '11111111-1111-7111-8111-111111111111';

describe('blogpress controller', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAuthUser.mockResolvedValue({
      user: { id: 'u-1', email: 'author@b.com' },
      supabase: {},
    });
    mockRepository.createPost.mockResolvedValue({ id: 'p-1' });
    mockRepository.getPostByClientId.mockResolvedValue(null);
    mockRepository.updatePost.mockResolvedValue(undefined);
    mockRepository.deletePost.mockResolvedValue({
      slug: 'hello',
      updatedAt: '2026-10-18T09:00:00.000Z',
    });
    mockRepository.getPostForUser.mockResolvedValue(null);
    mockMedia.deleteOrphanedImages.mockResolvedValue(undefined);
    mockRepository.unpublishPost.mockResolvedValue({ slug: 'hello' });
    mockRepository.countPostsInStatus.mockResolvedValue(0);
    mockPosts.publishPost.mockResolvedValue({ slug: 'hello' });
    mockPosts.saveAndPublishPost.mockResolvedValue({ slug: 'hello' });
    mockPosts.createAndPublishPost.mockResolvedValue({ id: 'p-9', slug: 'post-abc12345' });
    mockPosts.bulkActionPosts.mockResolvedValue({ affected: 0, slugs: [] });
    mockRepository.resolveBulkPublishTargets.mockResolvedValue({
      transitionIds: [],
      alreadyPublishedIds: [],
    });
    mockRepository.bulkSetPostCategories.mockResolvedValue(undefined);
    mockPosts.restorePost.mockResolvedValue({ slug: 'hello' });
    planMocks.cap.mockResolvedValue(undefined);
  });

  it('creates a draft through the draft cap, not the publish gate', async () => {
    const result = await createPost(IDENTITY, { slug: 'draft-post', content: 'مسوَّدة' });

    expect(mockRepository.createPost).toHaveBeenCalledWith(
      'u-1',
      expect.objectContaining({ slug: 'draft-post', content: 'مسوَّدة' })
    );
    expect(planMocks.cap).toHaveBeenCalledWith('u-1', 'community_drafts');
    expect(result).toMatchObject({ status: 200, body: { id: 'p-1' } });
  });

  it('lets a replayed draft through at the cap', async () => {
    mockRepository.getPostByClientId.mockResolvedValue({
      id: 'p-1',
      client_id: CLIENT_ID,
      deleted_at: null,
    });
    planMocks.cap.mockRejectedValue(
      new OwnedItemCapReachedError(OWNED_ITEMS.communityDrafts, 5, 5)
    );

    const result = await createPost(IDENTITY, {
      slug: 'draft-post',
      content: 'مسوَّدة',
      clientId: CLIENT_ID,
      updatedAt: '2026-10-05T00:00:00.000Z',
    });

    expect(result).toMatchObject({ status: 200, body: { id: 'p-1' } });
    expect(mockRepository.getPostByClientId).toHaveBeenCalledWith('u-1', CLIENT_ID);
    expect(planMocks.cap).not.toHaveBeenCalled();
    expect(mockRepository.createPost).toHaveBeenCalled();
  });

  it('refuses a draft with a new client id at the cap', async () => {
    planMocks.cap.mockRejectedValue(
      new OwnedItemCapReachedError(OWNED_ITEMS.communityDrafts, 5, 5)
    );

    const result = await createPost(IDENTITY, {
      slug: 'draft-post',
      content: 'مسوَّدة',
      clientId: CLIENT_ID,
    });

    expect(result).toMatchObject({ status: 402, body: { code: 'owned_item_cap' } });
    expect(mockRepository.createPost).not.toHaveBeenCalled();
  });

  it('creates and publishes a new post in one request', async () => {
    const result = await createPost(IDENTITY, {
      slug: 'post-abc12345',
      content: 'منشور جديد',
      status: 'published',
    });

    expect(planMocks.cap).toHaveBeenCalledWith('u-1', 'community_published');
    expect(mockPosts.createAndPublishPost).toHaveBeenCalledWith(
      'u-1',
      expect.objectContaining({ slug: 'post-abc12345', content: 'منشور جديد', status: 'published' })
    );
    expect(mockRepository.createPost).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 200,
      body: { id: 'p-9', slug: 'post-abc12345' },
      revalidate: expect.arrayContaining([{ path: '/community/post-abc12345' }]),
    });
  });

  it('writes nothing when the published cap refuses the new post', async () => {
    planMocks.cap.mockRejectedValue(new Error('cap reached'));

    const result = await createPost(IDENTITY, {
      slug: 'post-abc12345',
      content: 'منشور جديد',
      status: 'published',
    });

    expect(result).toEqual(expect.objectContaining({ status: 500 }));
    expect(mockPosts.createAndPublishPost).not.toHaveBeenCalled();
    expect(mockRepository.createPost).not.toHaveBeenCalled();
  });

  it('passes the session identity into publish', async () => {
    const result = await publishPost(IDENTITY, 'p-1');

    expect(result).toMatchObject({ status: 200 });
    expect(mockPosts.publishPost).toHaveBeenCalledWith('p-1', 'u-1');
  });

  it('maps a post failure to 500 with the message under the "error" key', async () => {
    mockRepository.updatePost.mockRejectedValue(new Error('فشل حفظ المنشور'));

    const result = await updatePost(IDENTITY, 'p-1', { title: 'عنوان', slug: 'hello' });

    expect(result).toEqual(
      expect.objectContaining({ status: 500, body: { error: 'فشل حفظ المنشور' } })
    );
  });

  it('returns field errors at 200 without calling the module', async () => {
    const result = await updatePost(IDENTITY, 'p-1', { slug: 123 });

    expect(result).toEqual(
      expect.objectContaining({
        status: 200,
        body: expect.objectContaining({ errors: expect.any(Object) }),
      })
    );
    expect(mockRepository.updatePost).not.toHaveBeenCalled();
  });

  it('threads the Outbox write time into the delete so the tombstone keeps order', async () => {
    const result = await deletePost(IDENTITY, 'p-1', { updatedAt: '2026-10-18T09:00:00.000Z' });

    expect(mockRepository.deletePost).toHaveBeenCalledWith(
      'p-1',
      'u-1',
      '2026-10-18T09:00:00.000Z'
    );
    expect(result).toMatchObject({
      status: 200,
      body: { success: true, updatedAt: '2026-10-18T09:00:00.000Z' },
      revalidate: [{ path: '/community/hello' }, { path: '/community' }],
    });
  });

  it('replays an already-gone delete as success without a revalidation target', async () => {
    mockRepository.deletePost.mockResolvedValue({ slug: null, updatedAt: null });

    const result = await deletePost(IDENTITY, 'p-1', { updatedAt: '2026-10-18T09:00:00.000Z' });

    expect(result).toMatchObject({
      status: 200,
      body: { success: true, updatedAt: null },
      revalidate: [],
    });
  });

  it('maps a delete failure to 500', async () => {
    mockRepository.deletePost.mockRejectedValue(new Error('فشل حذف المنشور'));

    const result = await deletePost(IDENTITY, 'p-1', null);

    expect(result).toEqual(
      expect.objectContaining({ status: 500, body: { error: 'فشل حذف المنشور' } })
    );
  });

  it('restores with the tombstone handle and its stamp, dropping forged values', async () => {
    const result = await restorePost(IDENTITY, {
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'hello',
      updatedAt: '2026-10-18T09:00:00.000Z',
      content: 'body',
      cover_image: null,
      meta_title: null,
      meta_desc: null,
      status: 'published',
      published_at: '2026-10-01T09:00:00.000Z',
      view_count: 999,
      featured: true,
      community_visible: true,
      reading_time_minutes: 99,
    });

    expect(mockPosts.restorePost).toHaveBeenCalledWith('u-1', {
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'hello',
      updatedAt: '2026-10-18T09:00:00.000Z',
    });
    expect(result).toMatchObject({
      status: 200,
      body: { success: true, slug: 'hello' },
      revalidate: [{ path: '/community/hello' }, { path: '/community' }],
    });
  });

  it('maps a restore with no owned tombstone to 404', async () => {
    mockPosts.restorePost.mockRejectedValue(new AppError('المنشور المحذوف غير موجود', 404));

    const result = await restorePost(IDENTITY, { slug: 'hello' });

    expect(result).toEqual(
      expect.objectContaining({
        status: 404,
        body: { error: 'المنشور المحذوف غير موجود' },
      })
    );
  });

  it('passes a tombstone that moved on through as 412, not a server fault', async () => {
    mockPosts.restorePost.mockRejectedValue(
      new AppError(
        'تغيَّر المنشور بعد الحذف، فأعِد تحميل الصَّفحة لتستعيد أحدث نُسخة.',
        412,
        'POST_CHANGED'
      )
    );

    const result = await restorePost(IDENTITY, {
      id: '11111111-1111-4111-8111-111111111111',
      updatedAt: '2026-10-18T09:00:00.000Z',
    });

    expect(result).toEqual(
      expect.objectContaining({
        status: 412,
        body: {
          error: 'تغيَّر المنشور بعد الحذف، فأعِد تحميل الصَّفحة لتستعيد أحدث نُسخة.',
          code: 'POST_CHANGED',
        },
      })
    );
  });

  it('removes the images a deleted post orphaned', async () => {
    mockRepository.getPostForUser.mockResolvedValue({
      content: '![cover](https://cdn/storage/v1/object/public/post-images/u-1/old.png)',
      cover_image: 'https://cdn/storage/v1/object/public/post-images/u-1/cover.png',
    });

    const result = await deletePost(IDENTITY, 'p-1');

    expect(result).toMatchObject({ status: 200 });
    expect(mockMedia.deleteOrphanedImages).toHaveBeenCalledWith(
      {
        content: '![cover](https://cdn/storage/v1/object/public/post-images/u-1/old.png)',
        coverImage: 'https://cdn/storage/v1/object/public/post-images/u-1/cover.png',
      },
      null,
      'u-1'
    );
  });

  it('answers 403 for a media upload that is not same-origin', async () => {
    mockMedia.uploadImage.mockResolvedValue({ url: 'https://cdn' });

    const result = await uploadMedia(IDENTITY, new FormData(), {
      get: (name: string) => (name === 'origin' ? 'https://evil.example' : null),
    } as Headers);

    expect(result).toEqual(expect.objectContaining({ status: 403, body: forbidden().body }));
    expect(mockMedia.uploadImage).not.toHaveBeenCalled();
  });

  it('uploads a same-origin media request', async () => {
    mockMedia.uploadImage.mockResolvedValue({ url: 'https://cdn' });

    const result = await uploadMedia(IDENTITY, new FormData(), {
      get: (name: string) => (name === 'sec-fetch-site' ? 'same-origin' : null),
    } as Headers);

    expect(result).toMatchObject({ status: 200, body: { url: 'https://cdn' } });
    expect(mockMedia.uploadImage).toHaveBeenCalledWith(expect.any(FormData), 'u-1');
  });
});

describe('blogpress unpublish', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAuthUser.mockResolvedValue({
      user: { id: 'u-1', email: 'author@b.com' },
      supabase: {},
    });
    planMocks.cap.mockResolvedValue(undefined);
    mockRepository.unpublishPost.mockResolvedValue({ slug: 'hello' });
    mockRepository.countPostsInStatus.mockResolvedValue(0);
  });

  it('charges a drafts slot for a post that is published right now', async () => {
    mockRepository.countPostsInStatus.mockResolvedValue(1);

    const result = await unpublishPost(IDENTITY, 'p-1');

    expect(mockRepository.countPostsInStatus).toHaveBeenCalledWith(['p-1'], 'u-1', 'published');
    expect(planMocks.cap).toHaveBeenCalledWith('u-1', 'community_drafts', 1);
    expect(mockRepository.unpublishPost).toHaveBeenCalledWith('p-1', 'u-1');
    expect(result).toMatchObject({ status: 200, body: { success: true } });
  });

  it('takes no slot for a post that is already a draft', async () => {
    const result = await unpublishPost(IDENTITY, 'p-1');

    expect(planMocks.cap).not.toHaveBeenCalled();
    expect(mockRepository.unpublishPost).toHaveBeenCalledWith('p-1', 'u-1');
    expect(result).toMatchObject({ status: 200, body: { success: true } });
  });

  it('answers a full drafts bucket with 402 and writes nothing', async () => {
    mockRepository.countPostsInStatus.mockResolvedValue(1);
    planMocks.cap.mockRejectedValue(
      new OwnedItemCapReachedError(OWNED_ITEMS.communityDrafts, 5, 5)
    );

    const result = await unpublishPost(IDENTITY, 'p-1');

    expect(result).toMatchObject({ status: 402, body: { code: 'owned_item_cap' } });
    expect(mockRepository.unpublishPost).not.toHaveBeenCalled();
  });
});

describe('blogpress bulk publish', () => {
  const P1 = '00000000-0000-4000-8000-000000000001';
  const P2 = '00000000-0000-4000-8000-000000000002';
  const P3 = '00000000-0000-4000-8000-000000000003';
  const P4 = '00000000-0000-4000-8000-000000000004';
  const P5 = '00000000-0000-4000-8000-000000000005';
  const P6 = '00000000-0000-4000-8000-000000000006';
  const requested = [P1, P2, P3, P4, P5];

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAuthUser.mockResolvedValue({
      user: { id: 'u-1', email: 'author@b.com' },
      supabase: {},
    });
    planMocks.cap.mockResolvedValue(undefined);
    mockRepository.countPostsInStatus.mockResolvedValue(0);
  });

  it('charges a bulk unpublish the rows that leave published, not the selection', async () => {
    mockRepository.countPostsInStatus.mockResolvedValue(1);
    mockPosts.bulkActionPosts.mockResolvedValue({ affected: 1, slugs: ['a'] });

    const result = await bulkPostsAction(IDENTITY, { action: 'unpublish', postIds: requested });

    expect(mockRepository.countPostsInStatus).toHaveBeenCalledWith(requested, 'u-1', 'published');
    expect(planMocks.cap).toHaveBeenCalledWith('u-1', 'community_drafts', 1);
    expect(mockPosts.bulkActionPosts).toHaveBeenCalledWith(requested, 'u-1', 'unpublish');
    expect(result).toMatchObject({ status: 200, body: { success: true, affected: 1 } });
  });

  it('answers a bulk unpublish into a full drafts bucket with 402', async () => {
    mockRepository.countPostsInStatus.mockResolvedValue(2);
    planMocks.cap.mockRejectedValue(
      new OwnedItemCapReachedError(OWNED_ITEMS.communityDrafts, 5, 5)
    );

    const result = await bulkPostsAction(IDENTITY, { action: 'unpublish', postIds: requested });

    expect(result).toMatchObject({ status: 402, body: { code: 'owned_item_cap' } });
    expect(mockPosts.bulkActionPosts).not.toHaveBeenCalled();
  });

  it('caps only the posts that will transition', async () => {
    mockRepository.resolveBulkPublishTargets.mockResolvedValue({
      transitionIds: [P1, P2, P3],
      alreadyPublishedIds: [P4, P5],
    });
    mockPosts.bulkActionPosts.mockResolvedValue({
      affected: 3,
      slugs: ['a', 'b', 'c'],
    });

    const result = await bulkPostsAction(IDENTITY, { action: 'publish', postIds: requested });

    expect(mockRepository.resolveBulkPublishTargets).toHaveBeenCalledWith(requested, 'u-1');
    expect(planMocks.cap).toHaveBeenCalledWith('u-1', 'community_published', 3);
    expect(mockPosts.bulkActionPosts).toHaveBeenCalledWith([P1, P2, P3], 'u-1', 'publish');
    expect(result).toMatchObject({ status: 200, body: { success: true, affected: 3 } });
  });

  it('counts duplicate ids once', async () => {
    mockRepository.resolveBulkPublishTargets.mockResolvedValue({
      transitionIds: [P1, P2],
      alreadyPublishedIds: [],
    });
    mockPosts.bulkActionPosts.mockResolvedValue({ affected: 2, slugs: ['a', 'b'] });

    const result = await bulkPostsAction(IDENTITY, {
      action: 'publish',
      postIds: [P1, P1, P2, P2],
    });

    expect(mockRepository.resolveBulkPublishTargets).toHaveBeenCalledWith([P1, P2], 'u-1');
    expect(planMocks.cap).toHaveBeenCalledWith('u-1', 'community_published', 2);
    expect(mockPosts.bulkActionPosts).toHaveBeenCalledWith([P1, P2], 'u-1', 'publish');
    expect(result).toMatchObject({ status: 200, body: { success: true, affected: 2 } });
  });

  it('caps nothing for ids the caller does not own', async () => {
    mockRepository.resolveBulkPublishTargets.mockResolvedValue({
      transitionIds: [P1],
      alreadyPublishedIds: [],
    });
    mockPosts.bulkActionPosts.mockResolvedValue({ affected: 1, slugs: ['a'] });

    const result = await bulkPostsAction(IDENTITY, {
      action: 'publish',
      postIds: [P1, P6],
    });

    expect(planMocks.cap).toHaveBeenCalledWith('u-1', 'community_published', 1);
    expect(mockPosts.bulkActionPosts).toHaveBeenCalledWith([P1], 'u-1', 'publish');
    expect(result).toMatchObject({ status: 200, body: { success: true, affected: 1 } });
  });

  it('does nothing when every selected post is already published', async () => {
    mockRepository.resolveBulkPublishTargets.mockResolvedValue({
      transitionIds: [],
      alreadyPublishedIds: [P4, P5],
    });

    const result = await bulkPostsAction(IDENTITY, {
      action: 'publish',
      postIds: [P4, P5],
    });

    expect(planMocks.cap).not.toHaveBeenCalled();
    expect(mockPosts.bulkActionPosts).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 200, body: { success: true, affected: 0 } });
  });

  it('rejects a selection above the bound before touching the module', async () => {
    const tooMany = Array.from(
      { length: 101 },
      (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
    );

    const result = await bulkPostsAction(IDENTITY, { action: 'publish', postIds: tooMany });

    expect(result).toEqual(expect.objectContaining({ status: 400 }));
    expect(mockRepository.resolveBulkPublishTargets).not.toHaveBeenCalled();
    expect(mockPosts.bulkActionPosts).not.toHaveBeenCalled();
  });
});

describe('blogpress publish at the published cap', () => {
  const body = { slug: 'hello', content: 'محتوى' };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAuthUser.mockResolvedValue({
      user: { id: 'u-1', email: 'author@b.com' },
      supabase: {},
    });
    planMocks.cap.mockResolvedValue(undefined);
    mockRepository.countPostsInStatus.mockResolvedValue(0);
    mockPosts.publishPost.mockResolvedValue({ slug: 'hello' });
    mockPosts.saveAndPublishPost.mockResolvedValue({ slug: 'hello' });
  });

  it('re-publishes an already-published post without taking a new slot', async () => {
    mockRepository.countPostsInStatus.mockResolvedValue(1);
    planMocks.cap.mockRejectedValue(
      new OwnedItemCapReachedError(OWNED_ITEMS.communityPublished, 10, 10)
    );

    const result = await publishPost(IDENTITY, 'p-1');

    expect(mockRepository.countPostsInStatus).toHaveBeenCalledWith(['p-1'], 'u-1', 'published');
    expect(planMocks.cap).not.toHaveBeenCalled();
    expect(mockPosts.publishPost).toHaveBeenCalledWith('p-1', 'u-1');
    expect(result).toMatchObject({ status: 200, body: { success: true } });
  });

  it('still refuses a draft at the published cap and publishes nothing', async () => {
    planMocks.cap.mockRejectedValue(
      new OwnedItemCapReachedError(OWNED_ITEMS.communityPublished, 10, 10)
    );

    const result = await publishPost(IDENTITY, 'p-1');

    expect(planMocks.cap).toHaveBeenCalledWith('u-1', 'community_published');
    expect(result).toMatchObject({ status: 402, body: { code: 'owned_item_cap' } });
    expect(mockPosts.publishPost).not.toHaveBeenCalled();
  });

  it('save-and-publishes an already-published post without taking a new slot', async () => {
    mockRepository.countPostsInStatus.mockResolvedValue(1);
    planMocks.cap.mockRejectedValue(
      new OwnedItemCapReachedError(OWNED_ITEMS.communityPublished, 10, 10)
    );

    const result = await saveAndPublishPost(IDENTITY, 'p-1', body);

    expect(mockRepository.countPostsInStatus).toHaveBeenCalledWith(['p-1'], 'u-1', 'published');
    expect(planMocks.cap).not.toHaveBeenCalled();
    expect(mockPosts.saveAndPublishPost).toHaveBeenCalledWith(
      'p-1',
      'u-1',
      expect.objectContaining({ slug: 'hello' })
    );
    expect(result).toMatchObject({ status: 200, body: { success: true, slug: 'hello' } });
  });

  it('still refuses save-and-publish of a draft at the cap and writes nothing', async () => {
    planMocks.cap.mockRejectedValue(
      new OwnedItemCapReachedError(OWNED_ITEMS.communityPublished, 10, 10)
    );

    const result = await saveAndPublishPost(IDENTITY, 'p-1', body);

    expect(planMocks.cap).toHaveBeenCalledWith('u-1', 'community_published');
    expect(result).toMatchObject({ status: 402, body: { code: 'owned_item_cap' } });
    expect(mockPosts.saveAndPublishPost).not.toHaveBeenCalled();
  });
});
