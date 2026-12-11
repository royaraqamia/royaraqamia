'use client';

import dynamic from 'next/dynamic';

import { tolerateChunkFailure } from '@/frontend/ui/shared/lazy-chunk';

/**
 * The rich editor, as its own chunk.
 *
 * Tiptap, `marked` and `turndown` are a third of the surface's budget and a
 * reader who only scans a feed never needs them. Every composer — a post, a
 * note, a deck's description, a card's side — opens the same lazy boundary, so
 * the weight is paid once by the writers who use it and never by the readers
 * who do not. A chunk that cannot be fetched renders the frame rather than
 * taking the page down with it.
 */
export const RichTextEditor = dynamic(
  tolerateChunkFailure('rich text editor', () =>
    import('./note-body-editor').then((module) => ({ default: module.NoteBodyEditor }))
  ),
  {
    ssr: false,
    loading: () => (
      <div className="min-h-40 animate-pulse rounded-xl bg-muted/20" aria-hidden="true" />
    ),
  }
);
