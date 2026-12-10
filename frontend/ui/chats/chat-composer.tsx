'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Check, Loader2, Lock, Mic, Pause, Play, Square, X } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import { CHAT_BODY_MAX } from '@/shared/contracts/chat';
import { Button } from '@/frontend/ui/primitives/button';
import { holdUnrequestedReload } from '@/frontend/shared/sw-update';
import {
  useVoiceRecorder,
  VOICE_NOTE_MAX_MS,
  type VoiceCaptureEnd,
} from '@/frontend/state/chats/use-voice-recorder';
import { formatVoiceDuration, VOICE_COPY } from './voice-copy';
import { ChatAttachButton, ChatStagedFiles } from './chat-attach-control';
import { ChatField, type ChatFieldHandle, type ChatFieldLabels } from './chat-field';
import { EmojiTray } from './emoji-tray';
import { ToolsTray } from './tools-tray';

/** How far a pressed pointer travels left before the release counts as a cancel. */
const CANCEL_DISTANCE_PX = 64;
/** How far up a held press must travel to lock the recording hands-free. */
const LOCK_DISTANCE_PX = 56;
/** The bars the recording meter draws before the first reading arrives. */
const IDLE_LEVELS = 16;
/** The last stretch of the allowance, when the timer turns urgent. */
const COUNTDOWN_MS = 10_000;

/** A short pattern where the device has one; iOS ignores it. */
function buzz(pattern: number | number[]): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  navigator.vibrate(pattern);
}
/**
 * The composer's input row, shared by the member's thread and the assistant's
 * (ADR-0127).
 *
 * One field, and two controls: the paperclip sits *inside* the field at its end
 * edge, and the far end of the row is one slot — a microphone while the field
 * is empty, a send button the moment there is something to send, and a stop
 * button while an assistant answer is streaming into an empty field. That is
 * the row WhatsApp and Telegram trained everyone to expect, with the slot
 * Claude, ChatGPT and Gemini give a running answer.
 *
 * Return adds a line and nothing on the keyboard sends: the send button is the
 * only way to send, and the field grows with the draft until it scrolls.
 * The parent supplies the words and the staged files; this file owns the
 * recording gesture, so the two threads cannot behave differently.
 *
 * Press and hold the microphone: a bar replaces the input, the timer and the
 * live waveform run, and the release sends. Slide left (or press the X) to
 * throw it away; slide up (or press the lock) to keep recording hands-free,
 * and a locked clip can pause and resume. A minute is the ceiling and a hold
 * under a second is a tap rather than a note — both from `shared/contracts/chat`.
 */
/**
 * The row has two jobs: write a new line, or change one that already settled.
 * An edit takes over the same field: the end slot saves, the paperclip and the
 * microphone step aside, and a cancel button gives back the words that were in
 * the field before the pencil was pressed.
 */
export type ChatComposerMode =
  | { kind: 'compose' }
  | {
      kind: 'edit';
      saveLabel: string;
      cancelLabel: string;
      saving: boolean;
      onSave: () => void;
      onCancel: () => void;
    };

export function ChatComposer({
  value,
  onValueChange,
  onTyping,
  onDraftEmpty,
  onSend,
  files,
  onAddFiles,
  onRemoveFile,
  onRecorded,
  onRecovered,
  onRecordingChange,
  maxDurationMs = VOICE_NOTE_MAX_MS,
  disabled,
  placeholder,
  ariaLabel,
  sendLabel,
  sendIcon,
  recordLabel = VOICE_COPY.record,
  stopLabel = VOICE_COPY.stopAndSend,
  cancelLabel = VOICE_COPY.cancelRecording,
  /** The assistant's answer is still arriving: the end slot is a stop, not a mic. */
  streaming = false,
  onStop,
  stopAnswerLabel,
  fieldLabels,
  mode = { kind: 'compose' },
}: {
  value: string;
  onValueChange: (value: string) => void;
  /** A keystroke, for the member thread's typing channel. */
  onTyping?: () => void;
  /** The draft became empty: the member stopped rather than pausing. */
  onDraftEmpty?: () => void;
  onSend: () => void;
  files: File[];
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (index: number) => void;
  /** A finished clip, already a WAV; the parent stages and sends it. */
  onRecorded: (file: File) => void;
  /**
   * A clip the microphone finished by itself after an interruption. The bytes
   * are a recording the member never asked to send, so the parent stages it
   * unsent rather than sending a half sentence. The composer falls back to
   * `onRecorded` when a surface has no staging row.
   */
  onRecovered?: (file: File) => void;
  /** The microphone opened or closed, so the thread can announce it. */
  onRecordingChange?: (recording: boolean) => void;
  /**
   * The longest note this member's allowance can carry, so the recorder stops
   * and sends before the composer would refuse the file.
   */
  maxDurationMs?: number;
  disabled: boolean;
  placeholder: string;
  ariaLabel: string;
  /** The send button's own name, which each thread words for itself. */
  sendLabel: string;
  /** The send glyph, named by the thread that draws the row (ADR-0100). */
  sendIcon: ReactNode;
  /** The microphone, the bar's cancel and its stop-and-send, named by the thread. */
  recordLabel?: string;
  stopLabel?: string;
  cancelLabel?: string;
  /** While streaming the field stays editable and the end slot becomes a stop. */
  streaming?: boolean;
  /** Stop the answer in flight. */
  onStop?: () => void;
  stopAnswerLabel?: string;
  /** The field's six marks, worded by the surface that draws the row (ADR-0193). */
  fieldLabels: ChatFieldLabels;
  /** Which job the row is doing; a pencil switches it from compose to edit. */
  mode?: ChatComposerMode;
}) {
  const [locked, setLocked] = useState(false);
  // The release reads the lock from a ref: the listeners outlive the render that
  // opened the press, and the bar's lock is a state.
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  /** The slide has gone far enough left that the release will throw it away. */
  const [willCancel, setWillCancel] = useState(false);

  /**
   * The hook can end a capture without this row's stop press: the shell finishes
   * from its notification, or the microphone disappears. The props are read
   * through refs because the callback is registered once and outlives a render.
   */
  const onRecordedRef = useRef(onRecorded);
  onRecordedRef.current = onRecorded;
  const onRecoveredRef = useRef(onRecovered);
  onRecoveredRef.current = onRecovered;

  const handleCaptured = useCallback((file: File, reason: VoiceCaptureEnd) => {
    lockedRef.current = false;
    setLocked(false);
    setWillCancel(false);
    if (reason === 'ready') {
      onRecordedRef.current(file);
      return;
    }
    // The stream died, but the bytes did not. Stage them; a toast says why they
    // are sitting there instead of in the thread.
    toast.info(VOICE_COPY.interruptedKept, { id: 'chat-composer-recovered' });
    if (onRecoveredRef.current) onRecoveredRef.current(file);
    else onRecordedRef.current(file);
  }, []);

  const recorder = useVoiceRecorder({ onFinished: handleCaptured });
  const fieldRef = useRef<ChatFieldHandle>(null);
  /**
   * The emoji tray, drawn under the row (and over the thread on a desktop): the
   * field is the only thing that knows the caret, so it writes through its
   * handle.
   */
  const [emojiOpen, setEmojiOpen] = useState(false);
  const closeEmoji = useCallback((focusField: boolean) => {
    setEmojiOpen(false);
    if (focusField) fieldRef.current?.focus();
  }, []);
  // The marks are docked here, as the emoji tray is; the field only reports the
  // selection that asks for them (ADR-0238).
  const [toolsOpen, setToolsOpen] = useState(false);
  const closeTools = useCallback((focusField: boolean) => {
    fieldRef.current?.dismissTools();
    setToolsOpen(false);
    if (focusField) fieldRef.current?.focus();
  }, []);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const cancelling = useRef(false);
  /** What a release asked for while the microphone was still opening. */
  const pendingRelease = useRef<'send' | 'cancel' | 'recover' | null>(null);
  /** The listeners a running press owns, so an unmount or a second press ends them. */
  const endTracking = useRef<(() => void) | null>(null);
  /** The microphone actually opened; the permission promise may still be pending. */
  const micOpen = useRef(false);
  const editing = mode.kind === 'edit';
  const canSend =
    !editing && !disabled && !recorder.isPreparing && (value.trim().length > 0 || files.length > 0);
  const canSave = mode.kind === 'edit' && !mode.saving && value.trim().length > 0;
  /** The slot at the row's end: send once there is something to send, else the microphone. */
  const showSend = value.trim().length > 0 || files.length > 0;
  /** The last stretch of a capture, as a colour rather than a second sentence. */
  const urgent = recorder.isRecording && maxDurationMs - recorder.elapsedMs <= COUNTDOWN_MS;
  /** The shell's notification words; a browser ignores them. */
  const recorderLabels = {
    title: VOICE_COPY.notificationTitle,
    stop: stopLabel,
    cancel: cancelLabel,
    maxDurationMs,
  };

  // A pencil loads a body into this field, so the caret belongs there the
  // moment the row becomes an edit.
  useEffect(() => {
    if (mode.kind === 'edit') fieldRef.current?.focus();
  }, [mode.kind]);

  /**
   * The row's own work is the work an unrequested reload would destroy
   * (ADR-0170): the words not sent yet, the clip staged behind them, and the
   * capture itself — the last one being exactly what a long note lost when a
   * swap replaced the page at its own stop (#1320). The hold lives as
   * long as one of them does, and its release is what lets a held reload land.
   *
   * It is one boolean rather than the draft itself so a keystroke is not a
   * release-and-re-take: a gap between the two is a gap a swap could land in.
   */
  const holdsReload =
    value.trim().length > 0 || files.length > 0 || recorder.isRecording || recorder.isPreparing;
  useEffect(() => {
    if (!holdsReload) return;
    return holdUnrequestedReload();
  }, [holdsReload]);

  // A refusal is a toast, not a sentence parked under the field. WhatsApp and
  // Telegram keep the row itself clean: a tap that was too short, a refused
  // microphone and a spent allowance all say their piece once and leave, and
  // nothing accumulates under the input while the member is typing. One `id`
  // per subject, so a repeated failure replaces the last toast instead of
  // stacking a column of the same sentence.
  useEffect(() => {
    if (recorder.error) toast.error(recorder.error, { id: 'chat-composer-error' });
  }, [recorder.error]);

  /**
   * The peer hears the microphone, not the intention: this mirrors the
   * recorder's own state once per change, and ends the line when the composer
   * goes away. A hands-free recording is kept alive by the presence hook's
   * heartbeat, so one announcement is all this side sends.
   */
  const announcedRecording = useRef(false);
  useEffect(() => {
    if (!onRecordingChange) return;
    // A paused capture is not a live microphone: the peer stops seeing it.
    const announcing = recorder.isRecording && !recorder.isPaused;

    if (announcedRecording.current !== announcing) {
      announcedRecording.current = announcing;
      onRecordingChange(announcing);
    }

    return () => {
      if (!announcedRecording.current) return;
      announcedRecording.current = false;
      onRecordingChange(false);
    };
  }, [onRecordingChange, recorder.isPaused, recorder.isRecording]);

  // A press that is interrupted by the composer going away must not leave its
  // window listeners behind.
  useEffect(() => () => endTracking.current?.(), []);

  // A row that cannot take a glyph closes the tray: a send in flight, or the
  // recorder having replaced the field, is not a place to keep picking.
  useEffect(() => {
    if (!disabled && !recorder.isRecording) return;
    setEmojiOpen(false);
  }, [disabled, recorder.isRecording]);

  // The cap ends the capture by itself, and the note is still sent: someone who
  // kept talking past the allowance gets their words, not a discarded clip. A
  // paused capture is not running, and a stop already in flight is not asked
  // for a second time.
  useEffect(() => {
    if (!recorder.isRecording || recorder.isPaused || recorder.isPreparing) return;
    if (recorder.elapsedMs < maxDurationMs) return;
    toast.info(VOICE_COPY.limitReached.replace('{duration}', formatVoiceDuration(maxDurationMs)), {
      id: 'chat-composer-limit',
    });
    void finish();
    // `finish` reads the recorder's current capture; the guards above are what
    // keep this from re-running on every tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    maxDurationMs,
    recorder.elapsedMs,
    recorder.isPaused,
    recorder.isPreparing,
    recorder.isRecording,
  ]);

  /**
   * Ends the capture. A normal stop sends; `recover` keeps the bytes and stages
   * them instead, for the paths where the browser took the pointer away from a
   * member who never released it.
   */
  async function finish(recover = false) {
    const clip = await recorder.stop();
    lockedRef.current = false;
    setLocked(false);
    setWillCancel(false);
    if (!clip) return;
    if (!recover) {
      onRecorded(clip);
      return;
    }
    toast.info(VOICE_COPY.interruptedKept, { id: 'chat-composer-recovered' });
    if (onRecovered) onRecovered(clip);
    else onRecorded(clip);
  }

  function cancel() {
    recorder.cancel();
    lockedRef.current = false;
    setLocked(false);
    setWillCancel(false);
  }

  function toggleLock() {
    const next = !lockedRef.current;
    lockedRef.current = next;
    setLocked(next);
  }

  /**
   * A keyboard or assistive press cannot hold, so it opens the capture locked
   * and leaves the stop button (or the same key again) to finish it. That is
   * the path a pointer-only control never had.
   */
  async function startHandsFree() {
    if (disabled || recorder.isPreparing || recorder.isRecording) return;
    lockedRef.current = true;
    setLocked(true);
    const opened = await recorder.start(recorderLabels);
    if (!opened) {
      lockedRef.current = false;
      setLocked(false);
      return;
    }
    buzz(12);
  }

  /**
   * The press is tracked on `window`, not on the microphone.
   *
   * The recorder replaces the whole row with its bar the moment it opens, so the
   * button that received the press is unmounted mid-gesture — and an unmounted
   * element loses its pointer capture and stops receiving the slide and the
   * release. Window listeners outlive the element; the geometry is the press
   * origin's, so the gesture is the one the hint describes.
   */
  function onPointerDown(event: React.PointerEvent<HTMLButtonElement>) {
    if (disabled || recorder.isPreparing) return;
    event.preventDefault();
    cancelling.current = false;
    micOpen.current = false;
    setWillCancel(false);
    pendingRelease.current = null;
    origin.current = { x: event.clientX, y: event.clientY };

    const end = () => {
      window.removeEventListener('pointermove', track, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', abort, true);
      endTracking.current = null;
    };

    const track = (moveEvent: PointerEvent) => {
      if (!origin.current || lockedRef.current) return;
      const dx = moveEvent.clientX - origin.current.x;
      const dy = moveEvent.clientY - origin.current.y;

      // Up locks first: a diagonal drag that is mostly upward is a lock, not a
      // cancel, which is the gesture WhatsApp and Telegram teach.
      if (dy < -LOCK_DISTANCE_PX && Math.abs(dy) > Math.abs(dx)) {
        lockedRef.current = true;
        cancelling.current = false;
        setWillCancel(false);
        setLocked(true);
        buzz([8, 24, 8]);
        return;
      }

      // Cancel is horizontal and leftward. A small upward drift used to throw
      // the note away; now it is either nothing or a lock.
      const left = dx < -CANCEL_DISTANCE_PX && Math.abs(dx) > Math.abs(dy);
      if (left !== cancelling.current) {
        cancelling.current = left;
        setWillCancel(left);
        if (left) buzz(10);
      }
    };

    function release(upEvent: PointerEvent) {
      if (!origin.current) return;
      // The release point counts too: a jump with no move event still cancels.
      track(upEvent);
      upEvent.preventDefault();
      end();
      origin.current = null;
      if (lockedRef.current) return;
      if (cancelling.current) {
        pendingRelease.current = 'cancel';
        cancel();
        buzz(20);
        return;
      }
      pendingRelease.current = 'send';
      void finish();
    }

    /**
     * The browser took the pointer away — a system gesture, an alt-tab. That is
     * not the member cancelling: finish what was captured and stage it unsent,
     * so an interruption never throws their words away.
     */
    function abort() {
      if (!origin.current) return;
      end();
      origin.current = null;
      if (lockedRef.current) return;
      if (micOpen.current) void finish(true);
      else pendingRelease.current = 'recover';
      buzz(12);
    }

    endTracking.current?.();
    endTracking.current = end;
    window.addEventListener('pointermove', track, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', abort, true);

    // The permission prompt can outlast the press. What the release asked for is
    // remembered and carried out the moment the microphone is actually open.
    void recorder.start(recorderLabels).then((opened) => {
      if (!opened) return;
      micOpen.current = true;
      buzz(12);
      const intent = pendingRelease.current;
      pendingRelease.current = null;
      if (intent === 'cancel') cancel();
      else if (intent === 'send') void finish();
      else if (intent === 'recover') void finish(true);
    });
  }

  const hint = willCancel
    ? VOICE_COPY.releaseToCancel
    : recorder.isPaused
      ? VOICE_COPY.paused
      : locked
        ? VOICE_COPY.locked
        : VOICE_COPY.gestureHint;

  return (
    <>
      {!editing && <ChatStagedFiles files={files} onRemoveFile={onRemoveFile} />}

      <div className="relative">
        <div className="flex items-end gap-2">
          {recorder.isPreparing ? (
            <div
              role="status"
              className="flex min-h-11 flex-1 items-center gap-2 rounded-xl border border-border/70 bg-muted/40 px-3 text-xs text-muted-foreground"
            >
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              {VOICE_COPY.preparing}
            </div>
          ) : recorder.isRecording ? (
            <>
              <div className="min-w-0 flex-1">
                <div
                  className={cn(
                    // `touch-none` is what makes the slide a gesture rather than a
                    // scroll: without it the browser takes a vertical drag, fires
                    // `pointercancel`, and the clip is thrown away (the bar's
                    // buttons keep their own taps).
                    'flex min-h-11 w-full touch-none items-center gap-1 rounded-xl border px-2 py-1.5 text-[11px] text-foreground',
                    recorder.isPaused
                      ? 'border-border/70 bg-muted/50'
                      : 'border-destructive/40 bg-destructive/10'
                  )}
                >
                  <span
                    className={cn(
                      'h-2 w-2 shrink-0 rounded-full',
                      recorder.isPaused ? 'bg-muted-foreground' : 'animate-pulse bg-destructive'
                    )}
                  />
                  <span
                    className={cn(
                      'font-digits shrink-0 tabular-nums',
                      urgent && !recorder.isPaused && 'font-bold text-destructive'
                    )}
                    dir="ltr"
                  >
                    {formatVoiceDuration(recorder.elapsedMs)}
                  </span>
                  <span aria-hidden className="flex h-5 flex-1 items-end gap-0.5 overflow-hidden">
                    {(recorder.levels.length > 0
                      ? recorder.levels
                      : new Array(IDLE_LEVELS).fill(0)
                    ).map((level, index) => (
                      <span
                        key={index}
                        className={cn(
                          'w-1 shrink-0 rounded-full',
                          recorder.isPaused ? 'bg-muted-foreground/40' : 'bg-destructive/70',
                          level > 0.66 ? 'h-5' : level > 0.4 ? 'h-4' : level > 0.15 ? 'h-3' : 'h-1'
                        )}
                      />
                    ))}
                  </span>
                  <span className="hidden shrink-0 text-muted-foreground sm:inline">{hint}</span>
                  {(locked || recorder.isPaused) && (
                    <button
                      type="button"
                      onClick={() => (recorder.isPaused ? recorder.resume() : recorder.pause())}
                      aria-label={
                        recorder.isPaused ? VOICE_COPY.resumeRecording : VOICE_COPY.pauseRecording
                      }
                      aria-pressed={recorder.isPaused}
                      className="grid size-8 shrink-0 place-items-center rounded hover:text-foreground"
                    >
                      {recorder.isPaused ? <Play size={14} /> : <Pause size={14} />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={cancel}
                    aria-label={cancelLabel}
                    className="grid size-8 shrink-0 place-items-center rounded hover:text-destructive"
                  >
                    <X size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={toggleLock}
                    aria-label={locked ? VOICE_COPY.unlockRecording : VOICE_COPY.lockRecording}
                    aria-pressed={locked}
                    className={cn(
                      'grid size-8 shrink-0 place-items-center rounded',
                      locked ? 'text-primary' : 'hover:text-foreground'
                    )}
                  >
                    <Lock size={14} />
                  </button>
                </div>
                {/* The hint phones otherwise never saw: the inline copy is `sm` and
                    up, and a phone is the only place the gesture matters. */}
                <p
                  className="mt-1 px-1 text-[10px] leading-4 text-muted-foreground sm:hidden"
                  aria-live="polite"
                >
                  {hint}
                </p>
              </div>

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={stopLabel}
                onClick={() => void finish()}
                className="size-11 text-destructive"
              >
                <Square size={14} />
              </Button>
            </>
          ) : (
            <>
              <div className="relative flex min-h-11 min-w-0 flex-1 items-end">
                {/* The field is the editor (ADR-0193). Its padding is physical for
                  the reason the clip is: the clip is pinned to the box while the
                  text's direction follows the draft.

                  One line is 44px by arithmetic — 2px of border, 8+8 of padding
                  and a 26px line box — and 44px is the button at the row's end,
                  so the paperclip and that button share the field's centre at
                  every viewport. It used to be 40px assumed and 46.8px drawn,
                  which put both of them 3.4px low (#1583). Change one of these
                  numbers and the row stops being square. */}
                <ChatField
                  ref={fieldRef}
                  value={value}
                  onChange={onValueChange}
                  onTyping={editing ? undefined : onTyping}
                  onDraftEmpty={editing ? undefined : onDraftEmpty}
                  ariaLabel={ariaLabel}
                  placeholder={placeholder}
                  disabled={disabled || (mode.kind === 'edit' && mode.saving)}
                  labels={fieldLabels}
                  maxLength={CHAT_BODY_MAX}
                  emojiOpen={emojiOpen}
                  onEmojiOpenChange={setEmojiOpen}
                  onToolsOpenChange={setToolsOpen}
                  className="w-full min-h-11 resize-none rounded-xl border border-border/70 bg-background py-2 pl-10 pr-3 text-base leading-[26px] text-foreground focus-visible:ring-2 focus-visible:ring-primary/40"
                />
                {!editing && (
                  <ChatAttachButton
                    onAddFiles={onAddFiles}
                    disabled={disabled}
                    className="absolute bottom-1.5 left-1 inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition-safe hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
                  />
                )}
              </div>

              {mode.kind === 'edit' ? (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={mode.cancelLabel}
                    disabled={mode.saving}
                    className="size-11"
                    onClick={mode.onCancel}
                  >
                    <X size={16} />
                  </Button>
                  <Button
                    type="submit"
                    variant="hero"
                    size="icon-sm"
                    aria-label={mode.saveLabel}
                    disabled={!canSave}
                    className="size-11"
                    onClick={(event) => {
                      event.preventDefault();
                      mode.onSave();
                    }}
                  >
                    <Check size={16} />
                  </Button>
                </>
              ) : showSend ? (
                <Button
                  type="submit"
                  variant="hero"
                  size="icon-sm"
                  aria-label={sendLabel}
                  disabled={!canSend}
                  className="size-11"
                  onClick={(event) => {
                    event.preventDefault();
                    onSend();
                  }}
                >
                  {sendIcon}
                </Button>
              ) : streaming ? (
                <Button
                  type="button"
                  variant="hero"
                  size="icon-sm"
                  aria-label={stopAnswerLabel ?? VOICE_COPY.stopAndSend}
                  className="size-11"
                  onClick={onStop}
                >
                  <Square size={14} />
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={recordLabel}
                  aria-pressed={false}
                  disabled={disabled || recorder.isPreparing}
                  // The drag is the gesture; the browser must not read it as a
                  // scroll before the first `pointermove`.
                  className="size-11 touch-none"
                  onPointerDown={onPointerDown}
                  // A keyboard or screen-reader press has no hold: open the
                  // capture locked and let the stop button finish it.
                  onClick={(event) => {
                    if (event.detail === 0) void startHandsFree();
                  }}
                >
                  <Mic size={16} />
                </Button>
              )}
            </>
          )}
        </div>

        <ToolsTray
          open={toolsOpen && !disabled}
          labels={fieldLabels}
          field={fieldRef}
          onClose={closeTools}
        />

        {fieldLabels.emoji ? (
          <EmojiTray
            open={emojiOpen}
            labels={fieldLabels.emoji}
            onPick={(glyph) => fieldRef.current?.insertEmoji(glyph)}
            onClose={closeEmoji}
          />
        ) : null}
      </div>
    </>
  );
}
