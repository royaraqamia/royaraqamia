import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';

/**
 * A member edits their own comment from the post page (#2074).
 *
 * Gated behind BLOGPRESS_OFFLINE_E2E=1: it creates a published post and a
 * comment on the live project, then removes the post in `finally`. The edit has
 * no time window — only a per-member write budget — so this spec checks that
 * the author's control exists and that the edited stamp survives a reload.
 */

const ENABLED = process.env.BLOGPRESS_OFFLINE_E2E === '1';

test.skip(!ENABLED, 'requires BLOGPRESS_OFFLINE_E2E=1 (live Supabase + auth)');

test('the author can edit a comment and the edited stamp survives a reload', async ({
  context,
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  await signIn(context, baseURL!);

  const slug = `e2e-comment-edit-${Date.now()}`;
  const created = await context.request.post(`${baseURL}/api/community/posts`, {
    data: { slug, content: 'منشور لاختبار تعديل التعليق', status: 'published' },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const post = await created.json();

  try {
    const original = `تعليق اختبار ${Date.now()}`;
    const edited = `${original} بعد التعديل`;
    const commented = await context.request.post(`${baseURL}/api/community/${slug}/comments`, {
      data: { body: original },
    });
    expect(commented.ok(), await commented.text()).toBe(true);

    await page.goto(`${baseURL}/community/${slug}`, { waitUntil: 'domcontentloaded' });
    const comment = page.locator('[data-comment-id]').filter({ hasText: original });
    await expect(comment).toBeVisible();
    await expect(comment.getByRole('button', { name: 'حذف' })).toBeVisible();

    const dock = page.locator('[data-visual="community-comment-dock"]');
    const field = dock.locator('[role="textbox"]');
    await comment.getByRole('button', { name: 'تعديل' }).click();
    await expect(field).toContainText(original);
    await expect(dock.getByRole('button', { name: 'حفظ' })).toBeVisible();
    await expect(dock.getByRole('button', { name: 'إلغاء' })).toBeVisible();

    await field.fill(edited);
    await dock.locator('[data-visual="community-comment-send"]').click();

    const changed = page.locator('[data-comment-id]').filter({ hasText: edited });
    await expect(changed).toContainText('عُدّل');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-comment-id]').filter({ hasText: edited })).toContainText(
      'عُدّل'
    );
  } finally {
    await context.request.delete(`${baseURL}/api/community/posts/${post.id}`);
  }
});
