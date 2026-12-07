'use client';

import { useEffect, useReducer, useRef } from 'react';
import { Download, Maximize2, Pause, Play } from 'lucide-react';

import { getChatAttachmentUrl } from '@/frontend/api/chats';
import type { ChatAudioPlayer } from '@/frontend/shared/chat-audio/player';
import { cn } from '@/frontend/shared/cn';
import { FILE_VIEWER_INLINE_COPY } from '@/frontend/ui/viewer/file-viewer-inline-copy';
import { peaksOf } from '@/frontend/state/chats/use-voice-recorder';
import { CHAT_VOICE_NOTE_SAMPLE_RATE, type ChatAttachment } from '@/shared/contracts/chat';
import { formatVoiceDuration, VOICE_COPY } from './voice-copy';
import { voiceNotePlayerInitialState, voiceNotePlayerReducer } from './voice-note-player.reducer';
import { revokePreviewUrl } from './video-first-frame';

/** The bars the shape is drawn with. */
const BARS = 40;
/** The speeds the player cycles through, in the order a member expects. */
const SPEEDS = [1, 1.5, 2] as const;

/**
 * A clip's shape, kept for the life of the page: the player decodes the file
 * once to draw it, and scrolling the thread must not decode it again.
 */
const peakCache = new Map<string, number[]>();

/**
 * A received voice note (ADR-0127): play, seek, speed and the clip's own shape.
 *
 * The signed URL is asked for on the first press rather than on render — a
 * thread of twenty notes must not mint twenty URLs to draw itself — and the
 * peaks come from the same clip, decoded once and cached. A note that cannot be
 * read falls back to the download it always was.
 */
export function VoiceNotePlayer({
  conversationId,
  attachment,
  mine,
  onDownload,
  onOpen,
  resolveUrl,
}: {
  conversationId: string;
  attachment: ChatAttachment;
  mine: boolean;
  onDownload: (attachment: ChatAttachment) => void;
  /** The shared viewer's full-screen transport, alongside this inline one. */
  onOpen?: (attachment: ChatAttachment) => void;
  /**
   * Where this note's bytes come from (#1033): a queued note is still on the
   * device, so the thread hands its blob URL here instead of asking the server.
   */
  resolveUrl?: (attachment: ChatAttachment) => Promise<string | null>;
}) {
  /** A holder the unmount cleanup can read without chasing a React ref. */
  const player = useRef<{ element: HTMLAudioElement | null }>({ element: null });
  const resolved = useRef<string | null>(null);
  const native = useRef<ChatAudioPlayer | null>(null);
  const unsubscribe = useRef<(() => void) | null>(null);
  const [state, dispatch] = useReducer(
    voiceNotePlayerReducer,
    { durationMs: estimatedDurationMs(attachment), peaks: peakCache.get(attachment.id) ?? [] },
    voiceNotePlayerInitialState
  );
  const { url, playing, progress, durationMs, peaks, speed, failed } = state;

  /**
   * The shell's engine, taken only when the native plugin is present. The
   * browser keeps the `HTMLAudioElement` path below unchanged.
   */
  async function nativeHandle(): Promise<ChatAudioPlayer | null> {
    if (native.current) return native.current;
    const { chatAudioPlayer } = await import('@/frontend/shared/chat-audio/player');
    const controller = await chatAudioPlayer();
    if (!controller) return null;
    native.current = controller;
    unsubscribe.current = controller.subscribe(() => {
      const current = controller.getState();
      // One service can be playing another clip opened from the viewer; this
      // bubble must not claim it is the one playing.
      if (current.id && current.id !== attachment.id) {
        dispatch({ type: 'paused' });
        return;
      }
      dispatch({ type: current.status === 'playing' ? 'played' : 'paused' });
      if (current.duration > 0) {
        dispatch({ type: 'durationKnown', durationMs: current.duration * 1_000 });
        dispatch({ type: 'progressed', progress: current.position / current.duration });
      }
      const index = SPEEDS.indexOf(current.speed as (typeof SPEEDS)[number]);
      if (index >= 0) dispatch({ type: 'speedAdvanced', speed: index });
      if (current.status === 'error') dispatch({ type: 'failed' });
    });
    return controller;
  }

  // A blob URL made for this row belongs to this row; the viewer mints its own.
  useEffect(() => {
    const holder = player.current;
    return () => {
      if (holder.element && !holder.element.paused) holder.element.pause();
      revokePreviewUrl(resolved.current);
      resolved.current = null;
      // A native clip is deliberately not stopped here: the point of the
      // service is that it outlives this row and its WebView.
      unsubscribe.current?.();
    };
  }, []);

  /** The clip's bytes, read once: the URL to play, and the shape to draw. */
  async function open(): Promise<string | null> {
    if (url) return url;

    const source = resolveUrl
      ? await resolveUrl(attachment)
      : ((await getChatAttachmentUrl(conversationId, attachment.id))?.url ?? null);
    if (!source) {
      dispatch({ type: 'failed' });
      return null;
    }
    resolved.current = source;
    dispatch({ type: 'opened', url: source });
    void drawShape(source);
    return source;
  }

  async function drawShape(source: string) {
    if (peaks.length > 0) return;
    try {
      const response = await fetch(source);
      if (!response.ok) return;
      const bytes = await response.arrayBuffer();
      const context = new AudioContext();
      try {
        const decoded = await context.decodeAudioData(bytes);
        const shape = peaksOf(decoded.getChannelData(0), BARS);
        peakCache.set(attachment.id, shape);
        dispatch({ type: 'shapeDecoded', peaks: shape, durationMs: decoded.duration * 1_000 });
      } finally {
        await context.close();
      }
    } catch {
      // A shape is decoration: a clip that will not decode still plays, with
      // flat bars and the duration its size implies.
    }
  }

  async function toggle() {
    const controller = await nativeHandle();
    if (controller) {
      if (playing) {
        controller.pause();
        return;
      }
      // A service in another process cannot read the thread's IndexedDB blob:
      // ask the server for a fresh HTTPS signed URL instead (ADR-0246).
      const signed = await getChatAttachmentUrl(conversationId, attachment.id);
      if (!signed) {
        dispatch({ type: 'failed' });
        return;
      }
      dispatch({ type: 'opened', url: signed.url });
      void drawShape(signed.url);
      const refreshUrl = async () =>
        (await getChatAttachmentUrl(conversationId, attachment.id))?.url ?? null;
      const loaded = await controller.load(
        [{ id: attachment.id, url: signed.url, title: attachment.fileName }],
        refreshUrl
      );
      if (!loaded) {
        dispatch({ type: 'failed' });
        return;
      }
      try {
        await controller.play();
      } catch {
        dispatch({ type: 'failed' });
      }
      return;
    }

    if (playing) {
      player.current.element?.pause();
      return;
    }

    const source = await open();
    if (!source) return;

    if (!player.current.element) {
      const element = new Audio(source);
      element.playbackRate = SPEEDS[speed] ?? 1;
      element.addEventListener('timeupdate', () => {
        const total = element.duration;
        dispatch({
          type: 'progressed',
          progress: Number.isFinite(total) && total > 0 ? element.currentTime / total : 0,
        });
      });
      element.addEventListener('loadedmetadata', () => {
        if (Number.isFinite(element.duration)) {
          dispatch({ type: 'durationKnown', durationMs: element.duration * 1_000 });
        }
      });
      element.addEventListener('play', () => dispatch({ type: 'played' }));
      element.addEventListener('pause', () => dispatch({ type: 'paused' }));
      element.addEventListener('ended', () => {
        dispatch({ type: 'ended' });
        element.currentTime = 0;
      });
      player.current.element = element;
    }

    try {
      await player.current.element.play();
    } catch {
      dispatch({ type: 'failed' });
    }
  }

  function seek(event: React.MouseEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
    if (native.current) {
      if (durationMs <= 0) return;
      native.current.seek((ratio * durationMs) / 1_000);
      dispatch({ type: 'progressed', progress: ratio });
      return;
    }
    const element = player.current.element;
    if (!element || !Number.isFinite(element.duration) || element.duration <= 0) return;
    element.currentTime = ratio * element.duration;
    dispatch({ type: 'progressed', progress: ratio });
  }

  function cycleSpeed() {
    const next = (speed + 1) % SPEEDS.length;
    dispatch({ type: 'speedAdvanced', speed: next });
    if (native.current) native.current.setSpeed(SPEEDS[next] ?? 1);
    else if (player.current.element) player.current.element.playbackRate = SPEEDS[next] ?? 1;
  }

  if (failed) {
    return (
      <button
        type="button"
        onClick={() => onDownload(attachment)}
        className="flex w-full items-center gap-1.5 rounded-lg bg-background/20 px-2 py-1 text-right text-[11px] hover:bg-background/30"
      >
        <Download size={12} className="shrink-0" />
        <span className="truncate">{VOICE_COPY.loadFailed}</span>
      </button>
    );
  }

  const bars = peaks.length > 0 ? peaks : new Array(BARS).fill(0.15);

  return (
    <div className="flex min-w-52 items-center gap-2">
      <button
        type="button"
        onClick={() => void toggle()}
        aria-label={playing ? VOICE_COPY.pause : VOICE_COPY.play}
        aria-pressed={playing}
        className={cn(
          'grid h-8 w-8 shrink-0 place-items-center rounded-full',
          mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
        )}
      >
        {playing ? <Pause size={14} /> : <Play size={14} className="translate-x-0.5" />}
      </button>

      <div className="flex flex-1 flex-col gap-1">
        <div
          role="slider"
          aria-label={VOICE_COPY.play}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          tabIndex={0}
          onClick={seek}
          className="flex h-6 cursor-pointer items-end gap-0.5"
        >
          {bars.map((peak, index) => (
            <span
              key={index}
              className={cn(
                'w-0.5 shrink-0 rounded-full',
                index / bars.length <= progress ? 'opacity-100' : 'opacity-40',
                peak > 0.75 ? 'h-6' : peak > 0.5 ? 'h-5' : peak > 0.25 ? 'h-3' : 'h-1.5',
                mine ? 'bg-primary-foreground' : 'bg-foreground'
              )}
            />
          ))}
        </div>
        <span className="font-digits text-[10px] tabular-nums opacity-70" dir="ltr">
          {formatVoiceDuration(durationMs)}
        </span>
      </div>

      <button
        type="button"
        onClick={cycleSpeed}
        aria-label={VOICE_COPY.speed}
        className={cn(
          'font-digits shrink-0 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums',
          mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
        )}
      >
        {SPEEDS[speed]}x
      </button>

      {onOpen && (
        <button
          type="button"
          onClick={() => onOpen(attachment)}
          aria-label={`${FILE_VIEWER_INLINE_COPY.open} ${attachment.fileName}`}
          className={cn(
            'grid h-8 w-8 shrink-0 place-items-center rounded-full',
            mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
          )}
        >
          <Maximize2 size={14} />
        </button>
      )}
    </div>
  );
}

/** A WAV's length from its size, before anything has decoded it. */
function estimatedDurationMs(attachment: ChatAttachment): number {
  if (!attachment.mimeType.toLowerCase().includes('wav')) return 0;
  return (attachment.byteSize / (CHAT_VOICE_NOTE_SAMPLE_RATE * 2)) * 1_000;
}
