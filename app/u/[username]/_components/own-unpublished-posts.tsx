'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/frontend/ui/primitives/button';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import { showActionError } from '@/frontend/ui/plans/show-plan-error';
import { useComposerDrafts } from '@/frontend/state/blogpress/use-composer-drafts';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { formatHijriDate } from '@/frontend/shared/format';
import type { ComposerDraftHandle } from '@/frontend/ui/community/post-composer-dialog';
import { PostComposerDialog } from '@/frontend/ui/community/post-composer-dialog-lazy';
import { postExcerpt } from '@/shared/reading-time';
import type { Post } from '@/shared/contracts/blogpress';
import { OWN_POSTS_COPY } from '../own-posts-copy';

interface EditingDraft extends ComposerDraftHandle {
  scheduleOpen: boolean;
}

/**
 * The owner's own draft and scheduled rows, drawn in the same list as their
 * published posts but only for them. Web-only by request: the native profile
 * is an enabled port and this owner-only affordance has no app counterpart
 * (see the reason in `docs/mobile/parity.json`).
 */
export function OwnUnpublishedPosts({ posts }: { posts: Post[] }) {
  const router = useRouter();
  const { identity } = useLocalIdentity();
  const [editing, setEditing] = useState<EditingDraft | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);

  // The panel's store closes while a composer owns the same draft, so only one
  // sync engine replays the identity's outbox at a time.
  const drafts = useComposerDrafts(identity, !editing);

  const openEditor = async (post: Post, scheduleOpen: boolean) => {
    const local = await drafts.getDraft(post.id);
    const localIsNewer =
      local !== null && Date.parse(local.updatedAt) > Date.parse(post.updated_at);

    setEditing({
      id: post.id,
      slug: post.slug,
      content: localIsNewer ? local.content : (post.content ?? ''),
      coverImage: localIsNewer ? local.coverImage : (post.cover_image ?? ''),
      metaTitle: localIsNewer ? local.metaTitle : (post.meta_title ?? ''),
      status: post.status,
      publishAt: localIsNewer ? local.publishAt : post.publish_at,
      scheduleOpen,
    });
  };

  const publishNow = async (post: Post) => {
    if (!drafts.ready) return;
    setWorking(post.id);
    try {
      // The composer's publish path flushes first, so an offline edit that is
      // still in the outbox lands before the server flips the row to published.
      await drafts.publishDraft(post.id);
      toast.success(OWN_POSTS_COPY.published);
      router.refresh();
    } catch (error) {
      showActionError(error, OWN_POSTS_COPY.publishFailed);
    } finally {
      setWorking(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleting || !drafts.ready) return;
    const id = deleting;
    setWorking(id);
    try {
      await drafts.deleteDraft(id);
      await drafts.flush();
      setDeleting(null);
      router.refresh();
    } catch (error) {
      showActionError(error, OWN_POSTS_COPY.deleteFailed);
    } finally {
      setWorking(null);
    }
  };

  return (
    <>
      {posts.map((post) => {
        const scheduled = post.status === 'scheduled';
        const badge = scheduled
          ? OWN_POSTS_COPY.scheduledBadge.replace(
              '{date}',
              formatHijriDate(post.publish_at ?? post.updated_at, {
                hour: '2-digit',
                minute: '2-digit',
              })
            )
          : OWN_POSTS_COPY.draftBadge;
        return (
          <article
            key={post.id}
            data-visual="profile-own-draft"
            className="rounded-2xl border border-border/70 bg-card p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-bold text-muted-foreground">
                {badge}
              </span>
              <span className="text-xs text-muted-foreground">
                {OWN_POSTS_COPY.editedAt.replace('{date}', formatHijriDate(post.updated_at))}
              </span>
            </div>
            <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-foreground/90">
              {postExcerpt(post.content ?? '')}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void openEditor(post, false)}
              >
                {OWN_POSTS_COPY.edit}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={working === post.id}
                onClick={() => void publishNow(post)}
              >
                {OWN_POSTS_COPY.publishNow}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void openEditor(post, true)}
              >
                {scheduled ? OWN_POSTS_COPY.reschedule : OWN_POSTS_COPY.schedule}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setDeleting(post.id)}>
                {OWN_POSTS_COPY.delete}
              </Button>
            </div>
          </article>
        );
      })}

      <ConfirmDialog
        open={deleting !== null}
        variant="danger"
        title={OWN_POSTS_COPY.deleteTitle}
        message={OWN_POSTS_COPY.deleteMessage}
        confirmLabel={OWN_POSTS_COPY.deleteConfirm}
        cancelLabel={OWN_POSTS_COPY.deleteCancel}
        isConfirming={working === deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!working) setDeleting(null);
        }}
      />

      {editing ? (
        <PostComposerDialog
          open
          onOpenChange={(next) => {
            if (!next) setEditing(null);
          }}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
          onDraftSaved={(draft) => {
            setEditing(null);
            toast.success(
              draft.status === 'scheduled' ? OWN_POSTS_COPY.scheduled : OWN_POSTS_COPY.draftSaved
            );
            router.refresh();
          }}
          mode="edit"
          postId={editing.id}
          slug={editing.slug ?? undefined}
          initialBody={editing.content}
          coverImage={editing.coverImage}
          metaTitle={editing.metaTitle}
          initialStatus={editing.status}
          initialPublishAt={editing.publishAt}
          initialScheduleOpen={editing.scheduleOpen}
        />
      ) : null}
    </>
  );
}
