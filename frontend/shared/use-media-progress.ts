'use client';

import { useEffect, useState } from 'react';

import { readMediaProgress, subscribeMediaProgress, type MediaProgress } from './media-progress';

/** One clip's saved position/completed flag, kept live across players. */
export function useMediaProgress(id: string): MediaProgress | null {
  const [progress, setProgress] = useState<MediaProgress | null>(() =>
    typeof window === 'undefined' ? null : readMediaProgress(id)
  );

  useEffect(() => {
    const update = () => setProgress(readMediaProgress(id));
    update();
    return subscribeMediaProgress(update);
  }, [id]);

  return progress;
}
