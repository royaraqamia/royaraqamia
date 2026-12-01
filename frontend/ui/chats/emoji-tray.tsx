'use client';

import { useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';

import { tolerateChunkFailure } from '@/frontend/ui/shared/lazy-chunk';
import type { ChatEmojiLabels } from './emoji-catalog';

/**
 * The catalog is a chunk of its own (ADR-0225): a conversation nobody decorates
 * loads the smiley and nothing else, and a failed fetch renders nothing rather
 * than taking the route down (docs/specs/offline-first.md, #332).
 */
const EmojiPickerPanel = dynamic(
  tolerateChunkFailure('emoji picker', () =>
    import('./emoji-picker').then((module) => ({ default: module.EmojiPickerPanel }))
  ),
  { ssr: false }
);

/** Fetches the catalog on the hover or focus that is about to need it. */
export function prefetchEmojiPicker(): void {
  void import('./emoji-picker').catch(() => undefined);
}

/**
 * The emoji tray a composer draws under its row, and the way it goes away.
 *
 * It is not a floating surface: below `lg` it sits in the composer's flow, so
 * the row above it stays visible and the thread shrinks by exactly the height
 * the on-screen keyboard would have taken (`100dvh` plus
 * `frontend/ui/shared/keyboard-inset.ts` already do that arithmetic). Above
 * `lg` the wrapper is positioned over the message list, where a docked tray
 * would cost the thread its room.
 *
 * The dismissal rules are the ones a keyboard-switch panel has: a press
 * anywhere outside closes it, Escape closes it and puts the caret back in the
 * field, and the smiley itself is the switch rather than an outside press — it
 * reports its own state, so closing it here would close and reopen it on the
 * same tap. A press on the field is the other switch: it closes on the press's
 * release, once the caret is back where the member tapped.
 */
export function EmojiTray({
  open,
  labels,
  onPick,
  onClose,
}: {
  open: boolean;
  labels: ChatEmojiLabels;
  /** Writes the glyph at the caret the field kept across the blur. */
  onPick: (glyph: string) => void;
  /** Closed from outside; `focusField` puts the caret back for a keyboard. */
  onClose: (focusField: boolean) => void;
}) {
  const wrapper = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    /**
     * A press on the field is the keyboard switch, not an outside press
     * (ADR-0225's 2026-11-28 amendment): the tap that means "type" has to land,
     * because the focus and the caret are placed by the press's own default
     * action. Closing on the press removes the tray and reflows the row under
     * the finger before that action runs, so the tap is spent on the dismissal
     * and the member has to tap again. The close waits for the release instead.
     */
    let closeOnRelease: (() => void) | null = null;

    const dismissOutside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (wrapper.current?.contains(target)) return;
      if (target.closest('[data-emoji-toggle]')) return;
      if (target.closest('[data-emoji-field]')) {
        closeOnRelease = () => onClose(true);
        return;
      }
      onClose(false);
    };

    const release = () => {
      const close = closeOnRelease;
      closeOnRelease = null;
      close?.();
    };

    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('pointerup', release, true);
    document.addEventListener('pointercancel', release, true);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('pointerup', release, true);
      document.removeEventListener('pointercancel', release, true);
    };
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div
      ref={wrapper}
      // The chrome reads this while the tray is open: the fixed assistant orb
      // would otherwise sit on the tray it just covered (app/global.css).
      data-emoji-tray=""
      // Escape belongs to the tray while it is open: without the stop it would
      // reach the assistant panel's dialog and close the whole conversation.
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
      }}
      className="mt-2 w-full duration-200 animate-in fade-in-0 slide-in-from-bottom-2 lg:absolute lg:inset-x-auto lg:end-0 lg:bottom-full lg:z-50 lg:mb-2 lg:mt-0 lg:w-[21rem]"
    >
      <EmojiPickerPanel labels={labels} onPick={onPick} />
    </div>
  );
}
