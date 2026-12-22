'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';

import { tolerateChunkFailure } from '@/frontend/ui/shared/lazy-chunk';
import type { PostComposerDialogProps } from './post-composer-dialog';

/**
 * The community composer opens on intent, never on first paint: a reader who
 * only scans a feed should not download the editor, its draft store and the
 * publish transport. The first `open` fetches the dialog's chunk; after that it
 * stays mounted, so a closed draft keeps its body and state as before.
 */
const LazyPostComposerDialog = dynamic(
  tolerateChunkFailure('community composer', () =>
    import('./post-composer-dialog').then((module) => ({
      default: module.PostComposerDialog,
    }))
  ),
  { ssr: false }
);

export function PostComposerDialog(props: PostComposerDialogProps) {
  const [mounted, setMounted] = useState(props.open);

  useEffect(() => {
    if (props.open) setMounted(true);
  }, [props.open]);

  if (!mounted) return null;

  return <LazyPostComposerDialog {...props} />;
}
