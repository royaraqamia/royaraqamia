'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type RefObject,
} from 'react';
import { usePathname } from 'next/navigation';

import { assistantWasOpened } from './assistant-hint';
import { warmUpIsAffordable } from './assistant-warm-up';
import { doorIdleBudget } from '@/frontend/shared/idle-budget';
import { useSession } from '@/frontend/state/session-provider';
import { assistantNameIn } from './assistant-name';
import { ASSISTANT_LAUNCHER_COPY } from './assistant-launcher-copy';
import { AssistantOrb } from './assistant-orb';

/**
 * The conversation is its own chunk: a reader who never asks نور anything should
 * not download the composer, the streaming reader or the message list on every
 * page. The import happens on intent — not in a `next/dynamic` declaration,
 * because the loader runtime would ride along in the shell's chunk for every
 * page — and a chunk that cannot be fetched simply opens nothing, so a missing
 * panel can never take the page down with it (`docs/specs/offline-first.md`,
 * #332).
 */
type PanelComponent = ComponentType<{
  open: boolean;
  onDismiss: () => void;
  launcherRef?: RefObject<HTMLButtonElement | null>;
}>;

/**
 * Where the door is not drawn.
 *
 * `/chats` already is the conversation — the floating panel over it would be a
 * second composer for the same thread — and `/auth` is a flow whose whole job is
 * to leave the page it started on, so a control that opens a member-only
 * conversation there is a door into a wall.
 */
const HIDDEN_PREFIXES = ['/auth', '/chats'] as const;

function isHidden(pathname: string): boolean {
  return HIDDEN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * The assistant's door on every screen (ADR-0143).
 *
 * It sits in the inline-start corner — the physical right on this RTL site —
 * opposite the page-level FABs (`compose-fab-btn`), so a screen that already has
 * a primary action does not grow a second one on top of it. The corner rises
 * with the rest of the floats when the Recitation plays (ADR-0087), because it
 * is one of them.
 *
 * Rendered once by the root layout rather than by each page: a control that is
 * the product's most valuable way in cannot depend on every future screen
 * remembering to mount it.
 *
 * The panel itself stays mounted after its first open (ADR-0150): unmounting it
 * threw away the thread, the draft and the scroll position, so every reopen
 * asked the server for the same conversation it had just shown. The chunk and
 * the conversation are both warm now; only the data is revalidated.
 */
export function AssistantLauncher() {
  const pathname = usePathname();
  const { assistantName } = useSession();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [Panel, setPanel] = useState<PanelComponent | null>(null);
  // The panel's Radix dialog has no trigger to restore focus to, so the launcher
  // hands it its own element. Every dismissal path then lands back here (#1647).
  const launcherRef = useRef<HTMLButtonElement>(null);

  /**
   * Fetch the conversation once. Hover, focus and a pointer down all start it,
   * so the download overlaps the gesture that was going to open it anyway.
   * Answers whether the chunk is usable, so a failed fetch opens nothing.
   */
  const loadPanel = useCallback(async (): Promise<boolean> => {
    if (Panel) return true;
    try {
      const module = await import('./assistant-panel');
      setPanel(() => module.AssistantPanel);
      return true;
    } catch {
      return false;
    }
  }, [Panel]);

  // A returning reader's chunk warms while the page is idle: the cost lands
  // where nothing is being read, and the first tap opens a conversation that is
  // already parsed. A first visit pays nothing for a door it may never open —
  // the reason the chunk is not in the shell (ADR-0143). A metered or very slow
  // connection is not a first visit and not a fast one, so the same chunk waits
  // for the tap there instead of being downloaded on the member's behalf
  // (ADR-0230).
  //
  // On the homepage door the panel goes second (ADR-0251): the door warms the
  // chunk of the tab the member is about to open, and a 211 KB panel started in
  // the same idle period is the download that delays it. The door marks
  // `doorIdleBudget` when its own chunks are in; the timeout in `whenSettled`
  // covers a door that never marks.
  //
  // Where the door is not drawn, neither is the warm-up (#2079): `/chats` is
  // already the conversation and `/auth` is a flow to leave, so the panel's
  // chunk there is downloaded for a control that can never open. The visible
  // guard below cannot cover this, because effects run after a `null` render.
  useEffect(() => {
    if (Panel || !assistantWasOpened() || !warmUpIsAffordable() || isHidden(pathname ?? '')) {
      return;
    }

    let cancelled = false;
    let cancelIdle: (() => void) | null = null;

    const schedule = () => {
      const run = () => {
        if (!cancelled) void loadPanel();
      };

      if (typeof window.requestIdleCallback === 'function') {
        const handle = window.requestIdleCallback(run, { timeout: 3000 });
        cancelIdle = () => window.cancelIdleCallback?.(handle);
        return;
      }

      const timer = window.setTimeout(run, 1500);
      cancelIdle = () => window.clearTimeout(timer);
    };

    if (pathname === '/') {
      void doorIdleBudget.whenSettled().then(() => {
        if (!cancelled) schedule();
      });
    } else {
      schedule();
    }

    return () => {
      cancelled = true;
      cancelIdle?.();
    };
  }, [Panel, loadPanel, pathname]);

  if (isHidden(pathname ?? '')) return null;

  function openPanel() {
    if (Panel) {
      setOpen(true);
      return;
    }

    // The click is a promise: leave the button in its busy state until the
    // chunk is parsed, then open. A chunk that never arrives opens nothing.
    setLoading(true);
    void loadPanel().then((loaded) => {
      setLoading(false);
      if (loaded) setOpen(true);
    });
  }

  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        data-assistant-launcher
        data-visual="assistant-launcher"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-busy={loading}
        aria-label={assistantNameIn(ASSISTANT_LAUNCHER_COPY.navLabel, assistantName)}
        onClick={openPanel}
        onPointerEnter={() => void loadPanel()}
        onPointerDown={() => void loadPanel()}
        onFocus={() => void loadPanel()}
        className="group fixed bottom-[var(--roy-assistant-bottom)] z-50 inline-flex items-center justify-center gap-2.5 rounded-full border border-border bg-card font-sans text-foreground transition-[transform,box-shadow,border-color] duration-300 hover:-translate-y-0.5 hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95 max-sm:start-4 max-sm:p-0 sm:start-5 sm:h-14 sm:ps-1.5 sm:pe-5 print:hidden"
      >
        <AssistantOrb className="shrink-0 max-sm:size-14 sm:size-11" />
        <span className="max-sm:hidden pe-1 text-[13px] font-bold leading-none sm:inline">
          {assistantNameIn(ASSISTANT_LAUNCHER_COPY.label, assistantName)}
        </span>
      </button>

      {Panel ? (
        <Panel open={open} onDismiss={() => setOpen(false)} launcherRef={launcherRef} />
      ) : null}
    </>
  );
}
