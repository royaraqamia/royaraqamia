'use client';

import dynamic from 'next/dynamic';
import { useEffect, useReducer, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight } from 'lucide-react';

import { getChatPreview, startDirectChat } from '@/frontend/api/chats';
import { useSession } from '@/frontend/state/session-provider';
import { useBackAction } from '@/frontend/ui/navbar/use-back';
import { MemberAvatar } from '@/frontend/ui/shared/member-avatar';
import { LoadingThread } from '@/frontend/ui/shared/loading-skeletons';
import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';
import { whenGuardDropped } from '@/frontend/ui/primitives/overlay-back';
import { ACCOUNT_ROWS_COPY } from '@/frontend/ui/account/account-rows-copy';
import { CHAT_THREAD_COPY } from './chat-thread-copy';
import { LastSeenLine } from './last-seen';
import { LAST_SEEN_LABELS } from './last-seen-labels';
import {
  isAssistantDraftRequest,
  newChatInitialState,
  newChatReducer,
} from './new-chat-view.reducer';
import type { ChatPreview } from '@/shared/contracts/chat';

/**
 * The sign-in prompt is the guest's only state on this screen; it is not part of
 * the member's first screen, so it loads as its own chunk (#2133).
 */
const SignInPromptDialog = dynamic(
  () => import('@/frontend/ui/shared/sign-in-prompt-dialog').then((mod) => mod.SignInPromptDialog),
  { ssr: false }
);

/**
 * The assistant door's draft draws the chats surface's full composer, and the
 * composer is the Tiptap editor — 122 KB gzip of it. The request door (every
 * profile's «راسلني») has no editor at all, so the draft loads as its own chunk
 * when the assistant door mounts instead of riding in the document that every
 * «راسلني» link prefetches (#2279, the seam #2135 gave the notes editor).
 */
const AssistantDraftView = dynamic(
  () =>
    import('@/frontend/ui/assistant/assistant-draft-view').then((mod) => mod.AssistantDraftView),
  { ssr: false, loading: () => <LoadingThread label="جاري التَّحميل..." /> }
);

/**
 * `/chats/new?to=<handle>`: the empty chat screen a profile's «راسلني» opens.
 *
 * It creates nothing. The member is read from the directory, the thread this
 * pair already has (if any) is resolved and entered, and the request itself is
 * the one button on the screen — so opening a profile never sends a request on
 * the member's behalf.
 *
 * Drawn in the accepted thread's own frame — the same full-height surface, back
 * control, header and pinned footer (`chat-thread-view.tsx`) — so the request is
 * the same screen as the conversation it becomes, one state earlier rather than
 * a card on a scrolling page.
 */
export function NewChatView() {
  const router = useRouter();
  const params = useSearchParams();
  const assistantSpecialist = params.get('specialist');
  const handle = params.get('to') ?? '';
  /** The origin of the start, carried to the `chats.dm.started` ledger (#1860). */
  const origin = params.get('origin') === 'picker' ? 'picker' : 'profile';
  const { user, isLoading: isSessionLoading } = useSession();
  const [state, dispatch] = useReducer(newChatReducer, undefined, newChatInitialState);
  const { preview, error, isLoading, isRequesting } = state;
  /** The guest prompt's own close: leaving the page only once its entry is gone. */
  const [isPromptClosed, setIsPromptClosed] = useState(false);
  /** The guest's way out of the prompt: the page they opened this one from. */
  const goBack = useBackAction('/account');

  useEffect(() => {
    if (!handle || !user) {
      dispatch({ type: 'readSkipped' });
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const next = await getChatPreview(handle);
        if (cancelled) return;
        if (next.conversationId) {
          router.replace(`/chats/${next.conversationId}`);
          return;
        }
        dispatch({ type: 'previewRead', preview: next });
      } catch (cause) {
        if (!cancelled) {
          dispatch({
            type: 'readFailed',
            message: cause instanceof Error && cause.message ? cause.message : 'العضو غير موجود',
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [handle, user, router]);

  async function request() {
    if (!preview || isRequesting) return;
    dispatch({ type: 'requestStarted' });
    try {
      const result = await startDirectChat(preview.peer.id, origin);
      if (result.conversationId) {
        router.push(`/chats/${result.conversationId}`);
        return;
      }
      dispatch({ type: 'requestFailed', message: result.error ?? 'تعذّر إرسال الطلب' });
    } catch (cause) {
      dispatch({
        type: 'requestFailed',
        message: cause instanceof Error && cause.message ? cause.message : 'تعذّر إرسال الطلب',
      });
    } finally {
      dispatch({ type: 'requestFinished' });
    }
  }

  // Every hook above has run; the two doors are the same empty screen, one for
  // an assistant draft and one for a member request.
  if (
    isAssistantDraftRequest({
      specialist: assistantSpecialist,
      hasAssistant: params.has('assistant'),
      handle,
    })
  ) {
    return <AssistantDraftView specialistKey={assistantSpecialist} />;
  }

  if (isSessionLoading || isLoading) {
    return <LoadingThread label="جاري التَّحميل..." />;
  }

  if (!user) {
    // Not a page of its own: the same prompt the account rows open, over the empty
    // surface, so a guest is asked once and the sign-in page brings them back to
    // the chat they picked. Any close other than the sign-in link leaves the page
    // they arrived from — after the prompt's history entry is off, so the back
    // control is not one press away from the empty surface.
    return (
      <SignInPromptDialog
        open={!isPromptClosed}
        onDismiss={() => {
          setIsPromptClosed(true);
          void whenGuardDropped().then(goBack);
        }}
        onClose={() => setIsPromptClosed(true)}
        redirectTo={handle ? `/chats/new?to=${handle}` : '/account'}
        title={ACCOUNT_ROWS_COPY.signInPrompt}
        signInLabel={ACCOUNT_ROWS_COPY.signIn}
        cancelLabel={ACCOUNT_ROWS_COPY.cancel}
      />
    );
  }

  if (error || !preview) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-border/70 bg-card/60 px-4 py-14 text-center shadow-xs">
        <p className="text-sm font-bold text-foreground">{error ?? 'العضو غير موجود'}</p>
        <Link href="/chats" className="mt-3 text-xs font-bold text-primary hover:underline">
          العودة إلى المحادثات
        </Link>
      </div>
    );
  }

  return (
    <NewChatFrame
      peer={preview.peer}
      onRequest={() => void request()}
      isRequesting={isRequesting}
    />
  );
}

/**
 * The frame the accepted thread draws: one full-height surface, a header with the
 * back control and the counterpart, an empty middle that names who this is, and a
 * footer pinned to the bottom edge.
 */
function NewChatFrame({
  peer,
  onRequest,
  isRequesting,
}: {
  peer: ChatPreview['peer'];
  onRequest: () => void;
  isRequesting: boolean;
}) {
  const goBack = useBackAction('/chats');
  const name = peer.name ?? peer.username;
  const profileHref = peer.verified ? `/u/${encodeURIComponent(peer.username)}` : null;

  const heading = (
    <>
      <MemberAvatar name={name} avatarUrl={peer.avatarUrl} size="sm" ring={false} />
      <div className="min-w-0 flex-1 text-start">
        <p className="truncate text-sm font-bold text-foreground">{name}</p>
        {/*
          The same slot the accepted thread's header draws (ADR-0212). The
          preview carries one honest stamp; the line ages locally from it, and a
          pending request joins no presence topic (ADR-0167), so it never claims
          more than the last seen it was given. A member never seen keeps the
          handle rather than an invented timestamp.
        */}
        {peer.lastSeenAt ? (
          <LastSeenLine
            labels={LAST_SEEN_LABELS}
            lastSeenAt={peer.lastSeenAt}
            gender={peer.gender ?? null}
            className="text-xs"
          />
        ) : (
          <p className="truncate text-xs text-muted-foreground/70 text-end" dir="ltr">
            @{peer.username}
          </p>
        )}
      </div>
    </>
  );

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col overflow-x-clip bg-card/60 sm:overflow-hidden sm:rounded-2xl sm:border sm:border-border/70 sm:shadow-xs">
      <div className="flex shrink-0 items-center gap-3 border-b border-border/40 bg-card px-3 py-3">
        <button
          type="button"
          onClick={goBack}
          aria-label={CHAT_THREAD_COPY.backToChats}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-ring"
        >
          <ArrowRight className="size-5" aria-hidden="true" />
        </button>

        {profileHref ? (
          <Link
            href={profileHref}
            className="-mx-1 flex min-w-0 flex-1 items-center gap-3 rounded-xl px-1 py-1 transition-safe hover:bg-muted/40 focus-ring"
          >
            {heading}
          </Link>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3">{heading}</div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 py-4 dialog-scrollbar dialog-scrollbar-touch-none">
        <div className="m-auto flex max-w-sm flex-col items-center gap-3 px-4 text-center">
          <MemberAvatar name={name} avatarUrl={peer.avatarUrl} size="lg" ring={false} />
          <p className="text-sm font-bold text-foreground">{name}</p>
          <p className="text-xs leading-relaxed text-muted-foreground/80">
            لا رسائل بعد. أرسل طلب محادثة، وسيتمكّن كل منكما من الكتابة بعد أن يقبله.
          </p>
        </div>
      </div>

      <div className="shrink-0 space-y-2 border-t border-border/40 bg-card p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="flex justify-center">
          <HeroCtaButton
            type="button"
            onClick={onRequest}
            isLoading={isRequesting}
            className="h-11 px-6 text-sm"
          >
            طلب محادثة
          </HeroCtaButton>
        </div>
      </div>
    </div>
  );
}
