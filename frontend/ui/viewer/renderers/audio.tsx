'use client';

import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

import { getChatAttachmentUrl } from '@/frontend/api/chats';
import type { ChatAudioPlayer, ChatAudioState } from '@/frontend/shared/chat-audio/player';
import { FILE_VIEWER_COPY } from '../file-viewer-copy';

const SPEEDS = [1, 1.5, 2] as const;

/**
 * Audio in the viewer keeps the browser's own transport (seek, scrubbing,
 * lock-screen controls where the OS provides them) and adds only the speed
 * choices the chat voice note already offers. Nothing is cached on disk.
 *
 * In the Android shell the WebView is paused as soon as the member navigates
 * away, so the browser's transport cannot finish the clip (issue #2231). When
 * the native plugin is present the same surface becomes a thin controller over
 * the media service; its speed buttons read the service's state instead of a
 * local copy, so they cannot drift from the notification's controls.
 */
export function ViewerAudio({
  id,
  conversationId,
  url,
  name,
}: {
  id: string;
  conversationId?: string;
  url: string;
  name: string;
}) {
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [nativeState, setNativeState] = useState<ChatAudioState | null>(null);
  const native = useRef<ChatAudioPlayer | null>(null);
  const audio = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (audio.current) audio.current.playbackRate = speed;
  }, [speed]);

  useEffect(() => {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: name });
    return () => {
      navigator.mediaSession.metadata = null;
    };
  }, [name]);

  useEffect(() => {
    if (!conversationId) return;
    let live = true;
    let unsubscribe: (() => void) | null = null;
    let loaded: ChatAudioPlayer | null = null;

    void (async () => {
      try {
        const { chatAudioPlayer } = await import('@/frontend/shared/chat-audio/player');
        const player = await chatAudioPlayer();
        if (!live || !player) return;
        loaded = player;
        native.current = player;
        // An idle service is not a player: keep the browser transport until a
        // queue exists, whether this viewer loaded it or a voice note did.
        const show = () => {
          if (live) setNativeState(player.getState().loaded ? player.getState() : null);
        };
        unsubscribe = player.subscribe(show);
        show();
        const refreshUrl = async () =>
          (await getChatAttachmentUrl(conversationId, id))?.url ?? null;
        const signed = await getChatAttachmentUrl(conversationId, id);
        if (signed && live) await player.load([{ id, url: signed.url, title: name }], refreshUrl);
        show();
      } catch {
        // The viewer's own unreadable face stays; a failed native load simply
        // leaves the browser transport below in charge.
      }
    })();

    return () => {
      live = false;
      unsubscribe?.();
      loaded?.stop();
      native.current = null;
      setNativeState(null);
    };
  }, [id, conversationId, name]);

  function speedButtons(current: number, choose: (value: (typeof SPEEDS)[number]) => void) {
    return (
      <div
        className="flex items-center gap-2 text-xs"
        role="group"
        aria-label={FILE_VIEWER_COPY.speed}
      >
        <span className="opacity-70">{FILE_VIEWER_COPY.speed}</span>
        {SPEEDS.map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => choose(value)}
            aria-pressed={current === value}
            className={`rounded-full border px-3 py-1 transition-colors ${
              current === value
                ? 'border-primary bg-primary/15 text-foreground'
                : 'border-border/60 text-muted-foreground hover:text-foreground'
            }`}
          >
            {value}x
          </button>
        ))}
      </div>
    );
  }

  if (nativeState) {
    const playing = nativeState.status === 'playing';
    return (
      <div className="flex w-full max-w-2xl flex-col items-center gap-4 p-6">
        <div className="flex w-full items-center gap-3" dir="ltr">
          <button
            type="button"
            aria-label={playing ? FILE_VIEWER_COPY.pause : FILE_VIEWER_COPY.play}
            aria-pressed={playing}
            onClick={() => (playing ? native.current?.pause() : void native.current?.play())}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary/15"
          >
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <input
            type="range"
            min={0}
            max={nativeState.duration || 0}
            step={0.1}
            value={Math.min(nativeState.position, nativeState.duration || 0)}
            onChange={(event) => native.current?.seek(Number(event.target.value))}
            aria-label={name}
            className="w-full"
          />
          <span className="font-digits shrink-0 text-xs tabular-nums opacity-70">
            {clock(nativeState.position)} / {clock(nativeState.duration)}
          </span>
        </div>
        {speedButtons(nativeState.speed, (value) => native.current?.setSpeed(value))}
      </div>
    );
  }

  return (
    <div className="flex w-full max-w-2xl flex-col items-center gap-4 p-6">
      <audio
        ref={audio}
        src={url}
        controls
        preload="metadata"
        className="w-full"
        aria-label={name}
      />
      {speedButtons(speed, setSpeed)}
    </div>
  );
}

/** Seconds to `m:ss`, with ASCII digits and no locale-dependent separators. */
function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
