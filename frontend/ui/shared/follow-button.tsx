'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { followMember, unblockMember, unfollowMember } from '@/frontend/api/follows';
import { publishFollowCounts } from '@/frontend/shared/follow-live';
import { cn } from '@/frontend/shared/cn';
import { Button } from '@/frontend/ui/primitives/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/frontend/ui/primitives/dialog';
import { useSignInPrompt } from '@/frontend/ui/shared/use-sign-in-prompt';
import type { FollowState } from '@/shared/contracts/follows';
import { FOLLOW_BUTTON_COPY } from './follow-button-copy';

interface FollowButtonProps {
  username: string;
  /** The name the button and unfollow dialogue say out loud; the handle when there is none. */
  name?: string | null;
  /** The member's id, so a blocked profile can lift the block by id. */
  memberId?: string | null;
  /**
   * The viewer's standing.
   *
   * A list's row still gets it from the render that read the list. A profile
   * gets it from `ProfileFollowButton`, which reads `GET .../follow` and passes
   * the server's answer here - never a guess, and never a cached paint.
   */
  initialState: FollowState;
  /** A guest gets the same button; pressing it goes to sign in. */
  signedIn: boolean;
  /**
   * The page the sign-in prompt returns to, when that is not the member's page.
   *
   * A profile's own button already sits on `/u/<name>`, so the default is what
   * that visitor would have asked for anyway. A roster row is the other case:
   * the member is not the page they are on, and sending them to the profile
   * after signing in leaves the roster they were reading.
   */
  signInReturnTo?: string;
  /**
   * `md` is the profile header's button, one step taller than a row's.
   *
   * The control is the hero gradient everywhere because it is one action: a
   * flat follow in a list and a gradient follow on a profile would read as two
   * different things. What changes with the surface is only the height.
   */
  size?: 'sm' | 'md';
  className?: string;
}

function displayName(name: string | null | undefined, username: string): string {
  return name?.trim() || `@${username}`;
}

/** The write in flight, so the label that replaces the button names that action. */
type PendingAction = 'follow' | 'unfollow' | 'unblock';

/**
 * The one control the follow graph puts in a visitor's hands.
 *
 * Five faces, all known before the first paint:
 *
 * - `self`: the «أنت» pill, no button (a member cannot follow themselves);
 * - `blocked`: an unblock button and nothing else, because the only way back to
 *   a blocked member is to lift the block;
 * - `following`: unfollow, behind a confirmation dialogue - the one action here
 *   that loses something, so it is the one that asks twice;
 * - `not_following`: follow;
 * - a guest: follow, opening the site's sign-in prompt rather than answering 401
 *   later or sending them off the profile.
 *
 * After a press the state is whatever the write answered, and the numbers above
 * the header are updated from the same answer. While a write is in flight the
 * label names the action it is performing: unfollow and unblock are not a
 * follow, and a button that says one is doing what it is not is a lie the press
 * can see.
 */
export function FollowButton({
  username,
  name,
  memberId,
  initialState,
  signedIn,
  signInReturnTo,
  size = 'sm',
  className,
}: FollowButtonProps) {
  const [state, setState] = useState<FollowState>(initialState);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { requireSignIn, dialog: signInPrompt } = useSignInPrompt();
  const router = useRouter();

  // The hero variant carries the colour and the shadow; the size stays this
  // control's own, so a list row does not grow a landing-page call to action.
  const buttonClass = cn('rounded-full font-bold', size === 'md' && 'h-11 px-6');
  // A roster repeats this control once per member, so the visible action alone
  // would announce identically in every row (#2614). Each face's accessible
  // label keeps the visible words and adds whose button it is.
  const memberName = displayName(name, username);
  const withName = (template: string) => template.replace('{name}', memberName);

  /**
   * Replaces the render this route already cached with the one the write made
   * true.
   *
   * The button's own state is correct at once, but the page behind it is not:
   * Next keeps a dynamic route in the client cache (`staleTimes.dynamic`), and
   * a write through a route handler invalidates no cache. `router.refresh()`
   * clears this route's entry and re-reads the server answer, which also
   * repairs the copy Next keeps for back/forward navigation - that copy is
   * restored without checking its stale time, so a press without this refresh
   * would come back as the pre-write header (ADR-0255).
   */
  function refreshView() {
    router.refresh();
  }

  async function run(action: PendingAction) {
    setPending(action);
    setError(null);

    try {
      if (action === 'unblock') {
        // Blocking is the site's own row (`blocks`, one table for chat and the
        // feed), so lifting it goes through the route that already owns that write.
        if (memberId) await unblockMember(memberId);
        setState('not_following');
        refreshView();
        return;
      }

      const body =
        action === 'follow' ? await followMember(username) : await unfollowMember(username);

      // A refusal is not a state change. The controller answers a failed write
      // with `not_following` whichever way the button was pressed, so applying
      // it blindly turned a rejected unfollow into a "follow" button while the
      // edge was still there. `blocked` is the one refusal that *is* a state.
      if (!body.success) {
        setError(body.error ?? FOLLOW_BUTTON_COPY.followFailed);
        if (body.state === 'blocked') setState('blocked');
        return;
      }

      setState(body.state);
      if (body.counts) publishFollowCounts(username, body.counts);
      refreshView();
    } catch (error) {
      setError(
        error instanceof Error && error.message
          ? error.message
          : action === 'follow'
            ? FOLLOW_BUTTON_COPY.followFailed
            : action === 'unfollow'
              ? FOLLOW_BUTTON_COPY.unfollowFailed
              : FOLLOW_BUTTON_COPY.unblockFailed
      );
    } finally {
      setPending(null);
    }
  }

  if (state === 'self') {
    return (
      <span
        className={`inline-flex shrink-0 items-center rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 text-[11px] font-bold leading-4 text-primary ${className ?? ''}`}
      >
        {FOLLOW_BUTTON_COPY.you}
      </span>
    );
  }

  if (!signedIn) {
    return (
      <>
        <Button
          variant="hero"
          size="sm"
          className={cn(buttonClass, className)}
          aria-label={withName(FOLLOW_BUTTON_COPY.followAria)}
          onClick={() => requireSignIn(signInReturnTo ?? `/u/${username}`)}
        >
          {FOLLOW_BUTTON_COPY.follow}
        </Button>
        {signInPrompt}
      </>
    );
  }

  return (
    <div className={`flex flex-col items-center gap-1.5 ${className ?? ''}`}>
      {state === 'blocked' ? (
        <Button
          size="sm"
          variant="outline"
          className={buttonClass}
          aria-label={
            pending === 'unblock'
              ? withName(FOLLOW_BUTTON_COPY.busyUnblockAria)
              : withName(FOLLOW_BUTTON_COPY.unblockAria)
          }
          disabled={pending !== null}
          onClick={() => void run('unblock')}
        >
          {pending === 'unblock' ? FOLLOW_BUTTON_COPY.busyUnblock : FOLLOW_BUTTON_COPY.unblock}
        </Button>
      ) : state === 'following' ? (
        <Button
          size="sm"
          variant="outline"
          className={buttonClass}
          aria-label={
            pending === 'unfollow'
              ? withName(FOLLOW_BUTTON_COPY.busyUnfollowAria)
              : withName(FOLLOW_BUTTON_COPY.unfollowAria)
          }
          disabled={pending !== null}
          onClick={() => setConfirming(true)}
        >
          {pending === 'unfollow' ? FOLLOW_BUTTON_COPY.busyUnfollow : FOLLOW_BUTTON_COPY.unfollow}
        </Button>
      ) : (
        <Button
          size="sm"
          variant="hero"
          className={buttonClass}
          aria-label={
            pending === 'follow'
              ? withName(FOLLOW_BUTTON_COPY.busyFollowAria)
              : withName(FOLLOW_BUTTON_COPY.followAria)
          }
          disabled={pending !== null}
          onClick={() => void run('follow')}
        >
          {pending === 'follow' ? FOLLOW_BUTTON_COPY.busyFollow : FOLLOW_BUTTON_COPY.follow}
        </Button>
      )}

      {error && (
        <p role="alert" className="max-w-48 text-center text-[11px] text-destructive">
          {error}
        </p>
      )}

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="max-w-sm">
          <DialogTitle>{FOLLOW_BUTTON_COPY.unfollowTitle}</DialogTitle>
          <DialogDescription>{withName(FOLLOW_BUTTON_COPY.unfollowBody)}</DialogDescription>
          <DialogFooter>
            <Button variant="ghost" className="rounded-full" onClick={() => setConfirming(false)}>
              {FOLLOW_BUTTON_COPY.cancel}
            </Button>
            <Button
              variant="destructive"
              className="rounded-full"
              disabled={pending !== null}
              onClick={() => {
                setConfirming(false);
                void run('unfollow');
              }}
            >
              {FOLLOW_BUTTON_COPY.confirmUnfollow}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
