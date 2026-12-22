'use client';

import { usePathname, useRouter } from 'next/navigation';
import { Pause, Play, X } from 'lucide-react';
import type { Ref } from 'react';

import { cn } from '@/frontend/shared/cn';
import { useAssistantPanelOpen } from '@/frontend/state/assistant-panel-presence';
import { useAudioFocusOwner } from '@/frontend/state/audio-focus';
import {
  CHAT_AUDIO_SPEEDS,
  useChatAudio,
  type ChatAudioTrack,
} from '@/frontend/state/chats/chat-audio-context';
import { focusChatMessage } from '@/frontend/state/chats/chat-audio-focus';
import { useQuranPlayer } from '@/frontend/state/quran/player-context';
import { isPrimaryRoute } from '@/frontend/ui/navbar/route-kind';
import { usePlayerLift } from '@/frontend/ui/quran/player-lift';
import { AudioScrubber } from './audio-scrubber';
import { CHAT_FILE_PREVIEWS_COPY } from '../chats/chat-file-previews-copy';
import { VOICE_COPY } from '../chats/voice-copy';

/**
 * The clip that outlived the page it started on.
 *
 * It is the recitation bar's shape because it does the same job: a full-width
 * card at the bottom that names what is playing, carries the one control the
 * member needs, and gets out of the way when the page already shows the clip.
 * The difference is where it goes: a chat clip sits above the thread's composer
 * on a chat surface, and above the tab bar everywhere else.
 */
export function ChatAudioBar({
  rootRef,
  onJump,
}: {
  rootRef?: Ref<HTMLDivElement>;
  onJump?: (track: ChatAudioTrack) => void;
}) {
  const { track, status, positionMs, durationMs, speed, peaks, toggle, seek, setSpeed, stop } =
    useChatAudio();

  if (!track) return null;

  const playing = status === 'playing';
  const clipLabel = track.kind === 'voice' ? VOICE_COPY.voiceNote : track.attachment.fileName;
  const playLabel = track.kind === 'voice' ? VOICE_COPY.play : CHAT_FILE_PREVIEWS_COPY.playAudio;
  const pauseLabel = track.kind === 'voice' ? VOICE_COPY.pause : CHAT_FILE_PREVIEWS_COPY.pauseAudio;
  const canJump = Boolean(onJump && track.conversationId && track.messageId);
  const title = track.threadTitle || clipLabel;

  return (
    <div
      ref={rootRef}
      data-chat-audio-bar
      className="flex items-center gap-2 rounded-2xl border border-border/70 bg-card p-2 shadow-2xl shadow-foreground/20"
    >
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? pauseLabel : playLabel}
        aria-pressed={playing}
        className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/15 text-primary transition-colors hover:bg-primary/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {playing ? <Pause size={15} /> : <Play size={15} className="translate-x-0.5" />}
      </button>

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <button
          type="button"
          onClick={() => onJump?.(track)}
          disabled={!canJump}
          aria-label={canJump ? `${VOICE_COPY.returnToMessage}: ${title}` : undefined}
          className={cn(
            'block min-w-0 truncate text-start text-[11px] leading-4',
            canJump ? 'hover:underline' : 'cursor-default'
          )}
        >
          <span className="font-bold">{title}</span>
          {track.threadTitle ? <span className="opacity-70"> · {clipLabel}</span> : null}
        </button>
        <AudioScrubber
          peaks={peaks}
          positionMs={positionMs}
          durationMs={durationMs}
          onSeek={seek}
          label={clipLabel}
          bars={36}
          height="h-5"
          className="min-w-0"
        />
      </div>

      <button
        type="button"
        onClick={() => setSpeed(nextSpeed(speed))}
        aria-label={VOICE_COPY.speed}
        className="font-digits shrink-0 rounded-full bg-foreground/10 px-2 py-1 text-[10px] tabular-nums transition-colors hover:bg-foreground/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {speed}x
      </button>

      <button
        type="button"
        onClick={stop}
        aria-label={VOICE_COPY.closePlayer}
        className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <X size={15} />
      </button>
    </div>
  );
}

/**
 * The page-level float. It is absent when the clip's own bubble is on screen
 * (the inline player is enough there) and when the assistant's sheet is open
 * (the sheet renders its own copy above its composer).
 */
export function ChatAudioFloat() {
  const { track, status, bubbleVisible } = useChatAudio();
  const panelOpen = useAssistantPanelOpen();
  const owner = useAudioFocusOwner();
  const { state: recitation } = useQuranPlayer();

  // One sound, one bar. The recitation's surfaces own the floor while it holds
  // the sound; a chat clip owns it when it claimed the sound or when there is no
  // claim yet (a restored page). A recitation still starting counts as playing,
  // before its claim lands. A failed clip stays in its bubble for retry.
  if (owner === 'recitation') return null;
  if (recitation.status === 'playing' || recitation.status === 'loading') return null;
  if (!track || status === 'error' || bubbleVisible || panelOpen) return null;
  return <FixedChatAudioFloat track={track} />;
}

/**
 * The sheet's copy, inside its own flex column rather than fixed over the page.
 * It steps aside for the same on-screen bubble; the sheet's composer is the
 * line below it.
 */
export function ChatAudioInline({ onJump }: { onJump: (track: ChatAudioTrack) => void }) {
  const { track, status, bubbleVisible } = useChatAudio();
  const owner = useAudioFocusOwner();
  const { state: recitation } = useQuranPlayer();
  if (owner === 'recitation') return null;
  if (recitation.status === 'playing' || recitation.status === 'loading') return null;
  if (!track || status === 'error' || bubbleVisible) return null;

  return (
    <div className="shrink-0 border-t border-border/40 px-3 py-2">
      <ChatAudioBar onJump={onJump} />
    </div>
  );
}

function FixedChatAudioFloat({ track }: { track: ChatAudioTrack }) {
  const liftRef = usePlayerLift<HTMLDivElement>('bar');
  const router = useRouter();
  const pathname = usePathname();

  // A drill-down thread owns its composer; the list and the new-chat draft do
  // not. The composer publishes how far its top is from the viewport's bottom,
  // so the bar sits on the composer instead of over it and follows the keyboard.
  const chatSurface = pathname !== '/chats' && pathname.startsWith('/chats/');
  const primary = isPrimaryRoute(pathname);

  function jump(): void {
    if (!track.conversationId || !track.messageId) return;
    // The event lands if this thread is already mounted; the address lands when
    // it is the destination of a new navigation.
    focusChatMessage(track.messageId);
    router.push(`/chats/${track.conversationId}?message=${encodeURIComponent(track.messageId)}`);
  }

  return (
    <section
      data-chat-audio-float
      aria-label={VOICE_COPY.player}
      className={cn(
        'fixed inset-x-0 z-40 px-3 print:hidden',
        chatSurface
          ? 'bottom-[var(--roy-chat-composer-lift)]'
          : primary
            ? 'bottom-[calc(3.5rem+var(--roy-safe-bottom)+0.5rem)] lg:bottom-[calc(5.75rem+var(--roy-safe-bottom))]'
            : 'bottom-[calc(1rem+var(--roy-safe-bottom))]'
      )}
    >
      <div className="mx-auto max-w-2xl">
        <ChatAudioBar rootRef={liftRef} onJump={jump} />
      </div>
    </section>
  );
}

function nextSpeed(current: number): number {
  const index = CHAT_AUDIO_SPEEDS.indexOf(current as (typeof CHAT_AUDIO_SPEEDS)[number]);
  return CHAT_AUDIO_SPEEDS[(index + 1) % CHAT_AUDIO_SPEEDS.length] ?? 1;
}
