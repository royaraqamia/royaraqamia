'use client';

import { useCallback, useReducer } from 'react';

import { getBlockedChatMembers, unblockChatUser } from '@/frontend/api/chats';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useSession } from '@/frontend/state/session-provider';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { MemberAvatar } from '@/frontend/ui/shared/member-avatar';
import { LoadingList } from '@/frontend/ui/shared/loading-skeletons';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { SignInCta } from '@/frontend/ui/shared/sign-in-cta';
import type { ChatPeer } from '@/shared/contracts/chat';

import { BLOCKED_MEMBERS_COPY } from './blocked-members-copy';
import { blockedMembersInitialState, blockedMembersReducer } from './blocked-members-view.reducer';

/** `/account/blocked`: the members the account has blocked, and the action that lifts it. */
const BLOCKED_ROUTE = '/account/blocked';

/** The name a row shows: the member's own, or their handle when they have none. */
function memberName(member: ChatPeer): string {
  return member.name ?? member.username;
}

/**
 * The members the account has blocked, and the one action that lifts it.
 *
 * Blocking lives in the thread's menu, where the member is; this page is the
 * place it can be undone without finding that thread again — a blocked member
 * may not appear anywhere else in the product.
 *
 * The list is a member read, so it goes through `useCachedRead` (ADR-0268): a
 * revisit paints the rows the device already has and revalidates behind them,
 * and the skeleton is reserved for a device with no copy at all. It is
 * `sensitive` — the rows name people one member chose to block — so the
 * snapshot tier stays out of it and only the identity's IndexedDB partition
 * carries the copy across boots.
 *
 * The page is a data-free shell like the rest of `/account` (#448): the guard
 * and the read live here, and a guest is pointed at sign-in.
 */
export function BlockedMembersView() {
  const { user, isLoading: isSessionLoading } = useSession();
  const { identity } = useLocalIdentity();
  const read = useCallback(() => getBlockedChatMembers(), []);
  const blocked = useCachedRead<ChatPeer[]>({
    identity,
    key: 'account:blocked-members',
    read,
    enabled: Boolean(user) && !isSessionLoading,
    sensitive: true,
  });
  const [{ actionError, lifting }, dispatch] = useReducer(
    blockedMembersReducer,
    undefined,
    blockedMembersInitialState
  );
  const members = blocked.data ?? [];

  async function unblock(peer: ChatPeer) {
    dispatch({ type: 'unblockStarted', id: peer.id });
    try {
      await unblockChatUser(peer.id);
      dispatch({ type: 'unblockSucceeded' });
      blocked.setData((current) => current.filter((member) => member.id !== peer.id));
    } catch (cause) {
      dispatch({
        type: 'unblockFailed',
        error:
          cause instanceof Error && cause.message
            ? cause.message
            : BLOCKED_MEMBERS_COPY.unblockFailed,
      });
    }
  }

  return (
    <div className="space-y-6">
      <div
        className="text-center flex flex-col items-center mb-8 sm:mb-10 lg:mb-12"
        data-visual="blocked-title"
      >
        <SectionTitle as="h1">
          <SectionTitleHighlight>{BLOCKED_MEMBERS_COPY.pageTitle}</SectionTitleHighlight>
        </SectionTitle>
      </div>

      {isSessionLoading ? (
        <LoadingList
          data-visual="blocked-loading"
          label={BLOCKED_MEMBERS_COPY.loadingLabel}
          rows={3}
          showTrailing={false}
        />
      ) : !user ? (
        <div
          data-visual="blocked-signed-out"
          className="flex flex-col items-center justify-center rounded-2xl border border-border/70 bg-card/60 px-4 py-14 text-center shadow-xs"
        >
          <p className="text-sm font-bold text-foreground">{BLOCKED_MEMBERS_COPY.signedOutTitle}</p>
          <SignInCta
            href={`/auth/login?redirect=${encodeURIComponent(BLOCKED_ROUTE)}`}
            className="mt-4"
          >
            {BLOCKED_MEMBERS_COPY.signIn}
          </SignInCta>
        </div>
      ) : blocked.isLoading ? (
        <LoadingList
          data-visual="blocked-loading"
          label={BLOCKED_MEMBERS_COPY.loadingLabel}
          rows={3}
          showTrailing={false}
        />
      ) : blocked.failed ? (
        <p
          role="alert"
          data-visual="blocked-error"
          className="rounded-2xl bg-destructive/10 px-4 py-3 text-xs font-medium text-destructive"
        >
          {blocked.error?.message || BLOCKED_MEMBERS_COPY.loadFailed}
        </p>
      ) : (
        <>
          {actionError ? (
            <p
              role="alert"
              data-visual="blocked-error"
              className="rounded-2xl bg-destructive/10 px-4 py-3 text-xs font-medium text-destructive"
            >
              {actionError}
            </p>
          ) : null}
          {members.length === 0 ? (
            <p
              data-visual="blocked-empty"
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="rounded-2xl border border-border/70 bg-card/60 px-4 py-5 text-center text-xs text-muted-foreground/80"
            >
              {BLOCKED_MEMBERS_COPY.empty}
            </p>
          ) : (
            <ul
              data-visual="blocked-list"
              className="divide-y divide-border/40 overflow-hidden rounded-2xl border border-border/70 bg-card/60"
            >
              {members.map((member, index) => {
                const name = memberName(member);
                return (
                  <li
                    key={member.id}
                    data-visual={`blocked-row-${index}`}
                    className="flex items-center gap-3 px-4 py-3"
                  >
                    <MemberAvatar name={name} avatarUrl={member.avatarUrl} size="sm" ring={false} />
                    <div className="min-w-0 flex-1">
                      <p
                        data-visual={`blocked-name-${index}`}
                        className="truncate text-sm font-bold text-foreground"
                      >
                        {name}
                      </p>
                      <p
                        data-visual={`blocked-handle-${index}`}
                        className="truncate text-xs text-muted-foreground/70 text-end"
                        dir="ltr"
                      >
                        @{member.username}
                      </p>
                    </div>
                    <button
                      type="button"
                      data-visual={`blocked-unblock-${index}`}
                      onClick={() => void unblock(member)}
                      disabled={lifting === member.id}
                      aria-label={BLOCKED_MEMBERS_COPY.unblockAria.replace('{name}', name)}
                      className="shrink-0 rounded-lg border border-border/70 px-3 py-1.5 text-xs font-bold text-foreground transition-safe hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-50"
                    >
                      {BLOCKED_MEMBERS_COPY.unblock}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
