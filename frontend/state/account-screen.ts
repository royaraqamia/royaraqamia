/**
 * The one first-paint order for an account-scoped list (#2139).
 *
 * A list that belongs to a member has five things it can say, and they are not
 * interchangeable: *the session has not answered yet*, *nobody is signed in*,
 * *the read is still out*, *it failed*, and *it answered*. Each surface used to
 * derive that order in its own component, so every one of them could — and one
 * did — paint "sign in" at a member whose check was still running, and "nothing
 * here" before the read that could have filled the list had answered.
 *
 * Two steps, because a surface has two different questions:
 *
 * - {@link accountGate} asks who is asking. A signed-out answer is `guest` only
 *   after the check has resolved; before that it is a wait, never a guest.
 * - {@link accountScreen} asks what the list can say, from the gate:
 *   - **A copy is a paint, not a claim** (ADR-0031). Rows the device holds, or
 *     the empty answer a read already gave, outrank the session's own wait, so a
 *     reopen shows what it knew instead of a skeleton.
 *   - **Nothing to paint, and the read failed** is the failure face, not the
 *     empty sentence.
 *   - **Everything else is the wait**, and it is never `guest` and never
 *     `empty`.
 *
 * `empty` is reachable only from a completed answer (or a device copy of one),
 * which is what makes "no rows yet" unrepresentable as "no rows at all".
 */
export type AccountGate = 'loading' | 'guest' | 'member';

export type AccountScreen = 'loading' | 'guest' | 'failed' | 'empty' | 'rows';

export interface AccountSession {
  /** The session check has not answered yet. */
  isLoading: boolean;
  /** The account the check resolved to, or null for a visitor. */
  userId: string | null;
}

export interface AccountScreenInput {
  session: AccountSession;
  read: {
    /** A completed answer, or the device's copy of one; null until either exists. */
    data: readonly unknown[] | null;
    /**
     * Whether the read itself answered (even with zero rows). Omitted means
     * "whenever `data` is present": a cached list's array is already a copy of
     * an answer. A store-backed reader whose initial value is an empty array
     * passes `false` until its own read settles, so an empty store stays the
     * wait rather than the empty sentence (ADR-0280 decision 5).
     */
    answered?: boolean;
    /** The last read failed and there is no copy left to paint. */
    failed: boolean;
  };
}

/** Who is asking: a wait, a visitor, or a member. */
export function accountGate(session: AccountSession): AccountGate {
  if (session.isLoading) return 'loading';
  return session.userId === null ? 'guest' : 'member';
}

/** Where an account-scoped list stands, in the one order every surface draws. */
export function accountScreen({ session, read }: AccountScreenInput): AccountScreen {
  const gate = accountGate(session);
  // A resolved visitor is a visitor: a copy the device still holds belongs to
  // the account that last used it, and it is not painted for nobody.
  if (gate === 'guest') return 'guest';
  // Rows are a paint whether they came from the network or the device copy.
  if (read.data !== null && read.data.length > 0) return 'rows';
  // An empty array is the empty sentence only once a read answered (or a copy
  // of one exists); a store's initial empty value is still the wait.
  if (read.data !== null && read.answered !== false) return 'empty';
  if (read.failed) return 'failed';
  return 'loading';
}
