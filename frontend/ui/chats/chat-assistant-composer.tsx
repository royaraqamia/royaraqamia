'use client';

import { Send } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import type { ChatAssistantState } from '@/frontend/state/chats/use-chat-assistant';
import {
  allowanceSpentSentence,
  type ChatAgentPhase,
  type ChatAttachmentInput,
  type ChatAttachmentQuota,
  type ChatLocationInput,
} from '@/shared/contracts/chat';
import {
  ATTACHMENT_REFUSALS,
  exceedsDocumentLimit,
  exceedsImageLimit,
  stageFiles,
} from './attachment-quota';
import { ASSISTANT_COPY } from './assistant-copy';
import { ASSISTANT_PANEL_COPY } from '@/frontend/ui/assistant/assistant-panel-copy';
import { NEEDS_CONNECTION_COPY } from '@/frontend/ui/shared/needs-connection-copy';
import { CHAT_THREAD_COPY } from './chat-thread-copy';
import { ChatComposer, type ChatComposerMode } from './chat-composer';
import { FIRST_SCREEN_QUOTA } from './first-screen-quota';
import { shrinkChatImage } from './image-downscale';

/**
 * The field's six marks (ADR-0193). The assistant panel draws the same composer
 * the thread does, so it words the marks the same way — from the chats surface's
 * copy rather than a second set nobody proofread.
 */
const FIELD_LABELS = {
  toolbar: CHAT_THREAD_COPY.formatToolbar,
  bold: CHAT_THREAD_COPY.formatBold,
  italic: CHAT_THREAD_COPY.formatItalic,
  underline: CHAT_THREAD_COPY.formatUnderline,
  strike: CHAT_THREAD_COPY.formatStrike,
  code: CHAT_THREAD_COPY.formatCode,
  link: CHAT_THREAD_COPY.formatLink,
  linkPrompt: CHAT_THREAD_COPY.formatLinkPrompt,
  emoji: {
    open: CHAT_THREAD_COPY.emojiPicker,
    keyboard: CHAT_THREAD_COPY.emojiKeyboard,
    search: CHAT_THREAD_COPY.emojiSearch,
    noResults: CHAT_THREAD_COPY.emojiNoResults,
    recent: CHAT_THREAD_COPY.emojiRecent,
    categories: {
      smileys: CHAT_THREAD_COPY.emojiCategorySmileys,
      gestures: CHAT_THREAD_COPY.emojiCategoryGestures,
      hearts: CHAT_THREAD_COPY.emojiCategoryHearts,
      animals: CHAT_THREAD_COPY.emojiCategoryAnimals,
      food: CHAT_THREAD_COPY.emojiCategoryFood,
      activity: CHAT_THREAD_COPY.emojiCategoryActivity,
      travel: CHAT_THREAD_COPY.emojiCategoryTravel,
      objects: CHAT_THREAD_COPY.emojiCategoryObjects,
      symbols: CHAT_THREAD_COPY.emojiCategorySymbols,
    },
  },
};

/** The slice of the assistant's state the field reads; the pre-conversation
 * panel has no thread yet, so it supplies this shape without a full hook. */
export type AssistantComposerState = Pick<
  ChatAssistantState,
  'available' | 'allowance' | 'error' | 'isStreaming' | 'stop'
> & {
  /** Optional because the pre-conversation panel has no turn to draw. */
  phase?: ChatAgentPhase | null;
};

/**
 * When the turn count is worth a line.
 *
 * A composer is not a dashboard: "40 من 40" every time the thread opens is noise
 * a member learns to read past, while the last few turns are the ones that
 * change what they can do today. Five is the point where a count stops being
 * trivia and starts being a warning — and even then it is said once, as a toast
 * when the allowance turns thin, not as a line parked under the field the way
 * it used to be.
 */
const TURNS_WORTH_SAYING = 5;

/**
 * The assistant's composer (ADR-0113, #817; ADR-0126 for the voice note,
 * ADR-0127 for the row it now shares with the member thread).
 *
 * It keeps the three states the issue names (#1456): available, a spent day with
 * its reset time, and a provider that is unavailable. Every plan has an allowance
 * — a small free one and the paid day beside it — so there is no paid-only wall
 * to draw; the spent sentence is the server's own, from
 * `allowanceSpentSentence`. The row itself is `ChatComposer`, the same control
 * the member's thread draws — the paperclip inside the field, the
 * microphone-or-send slot at its end — so the two threads cannot drift apart.
 */
export function AssistantComposer({
  assistant,
  quota,
  onNeedQuota,
  draft,
  onDraft,
  onAsk,
  uploaded = [],
  onRemoveUploaded,
  onFileRemoved,
  onStageFiles,
  onSendLocation,
  conversationId,
  resolveConversationId,
  placeholder = ASSISTANT_COPY.placeholder,
  sendLabel = ASSISTANT_COPY.send,
  stopLabel = ASSISTANT_PANEL_COPY.stop,
  offline = false,
  mode = { kind: 'compose' },
}: {
  assistant: AssistantComposerState;
  /**
   * The composer's meters when the screen already read them (#2325). The
   * assistant panel opens a thread that stages nothing most of the time, so it
   * passes `null` and asks through `onNeedQuota` only when a file is picked.
   */
  quota: ChatAttachmentQuota | null;
  /** Ask for the meters now; `null` when the read failed. */
  onNeedQuota?: () => Promise<ChatAttachmentQuota | null>;
  draft: string;
  onDraft: (value: string) => void;
  onAsk: (body: string, files: File[]) => void;
  /** The files the draft already holds on the server (#2420), restored. */
  uploaded?: ChatAttachmentInput[];
  /** Remove one restored file from the draft and the bucket. */
  onRemoveUploaded?: (index: number) => void;
  /** A local pick left the row, so the draft can drop the object it uploaded. */
  onFileRemoved?: (file: File) => void;
  /** Upload the pick into the draft at once, so another device sees it (#2420). */
  onStageFiles?: (files: File[]) => void;
  /** A shared point; the assistant mints its hidden thread when the draft has none. */
  onSendLocation?: (location: ChatLocationInput) => Promise<boolean> | boolean;
  conversationId?: string;
  resolveConversationId?: () => Promise<string | null>;
  /** The thread says "اكتب سؤالك..."; the floating panel names نور (ADR-0143). */
  placeholder?: string;
  sendLabel?: string;
  stopLabel?: string;
  /** Offline: keep the row visible but quiet and disabled, with one note. */
  offline?: boolean;
  /** An edit of a settled answer takes over this same field (ADR-0248). */
  mode?: ChatComposerMode;
}) {
  const allowance = assistant.allowance;
  const [files, setFiles] = useState<File[]>([]);
  /**
   * The staged list as the writers see it. `files` is the render's copy, and a
   * pick that awaits a downscale would otherwise stage against a list from
   * before another pick landed.
   */
  const stagedRef = useRef<File[]>([]);
  /** True while a picked picture is being shrunk, which is not instant. */
  const [preparing, setPreparing] = useState(false);

  function setStaged(next: File[]) {
    stagedRef.current = next;
    setFiles(next);
  }

  /**
   * The meters a pick is judged by: the ones this screen already holds, else the
   * ones it asks for now (#2325), else the deployment's ceiling — a failed read
   * never blocks a pick, and the server still refuses what the real limit
   * disallows.
   */
  async function meters(): Promise<ChatAttachmentQuota> {
    return quota ?? (await onNeedQuota?.()) ?? FIRST_SCREEN_QUOTA;
  }

  const remaining = allowance
    ? Math.max(
        0,
        Math.min(
          allowance.member.cap - allowance.member.used,
          allowance.project.limit - allowance.project.used
        )
      )
    : null;

  // Restored files are spent on the server already; the next pick must count
  // them against the five-file cap and the same allowances (#2420).
  const held = {
    count: uploaded.length,
    bytes: uploaded.reduce((sum, attachment) => sum + attachment.byteSize, 0),
  };

  /** A refused attachment or a failed turn is a toast, never a line under the field. */
  useEffect(() => {
    if (assistant.error) toast.error(assistant.error, { id: 'assistant-composer-error' });
  }, [assistant.error]);

  // The last few turns are worth one toast, not a permanent line: it fires as
  // the count enters the window, and the spent state above takes over from
  // there. One `id` per subject, so each step down replaces the last instead of
  // stacking.
  useEffect(() => {
    if (remaining === null || !allowance) return;
    if (remaining > TURNS_WORTH_SAYING) return;
    toast.info(
      ASSISTANT_COPY.remaining
        .replace('{remaining}', String(remaining))
        .replace('{cap}', String(allowance.member.cap)),
      { id: 'assistant-composer-remaining' }
    );
  }, [allowance, remaining]);

  /** Sends the draft and everything staged; a recorded clip is staged first. */
  function send(staged: File[] = files) {
    if (!draft.trim() && staged.length === 0 && uploaded.length === 0) return;
    // A follow-up while the answer runs stops it; the hook owns that decision.
    onAsk(draft, staged);
    setStaged([]);
  }

  /**
   * A pick is bounded before it is uploaded (ADR-0139): at most three pictures,
   * each shrunk to a prompt the model can read, and at most one document
   * (ADR-0140). The shrink runs before `stageFiles`, so the checks that already
   * exist — the per-file ceiling, the day's allowance — judge the bytes that
   * would actually be stored.
   */
  async function addFiles(picked: File[]) {
    if (picked.length === 0) return;
    if (exceedsImageLimit(stagedRef.current, picked)) {
      toast.error(ATTACHMENT_REFUSALS.tooManyImages, { id: 'assistant-composer-attachment' });
      return;
    }
    if (exceedsDocumentLimit(stagedRef.current, picked)) {
      toast.error(ATTACHMENT_REFUSALS.tooManyDocuments, { id: 'assistant-composer-attachment' });
      return;
    }

    // Decoding and re-encoding a phone photo is not instant, and a send that
    // fires before it lands would post without the picture.
    setPreparing(true);
    try {
      const shrunken = await Promise.all(picked.map((file) => shrinkChatImage(file)));
      // The ref, not the render's copy: two picks made while a picture was
      // still being shrunk would otherwise each stage against the list they saw
      // before it, and the second would drop the first.
      const staged = stageFiles(stagedRef.current, shrunken, await meters(), held);
      if ('refusal' in staged) {
        toast.error(staged.refusal, { id: 'assistant-composer-attachment' });
        return;
      }
      setStaged(staged.files);
      // A new assistant chat's first pick mints its thread and uploads into it,
      // so the draft reaches the member's other devices (#2420).
      onStageFiles?.(shrunken);
    } finally {
      setPreparing(false);
    }
  }

  if (!assistant.available) {
    return (
      <p className="shrink-0 border-t border-border/40 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] text-center text-xs font-medium text-muted-foreground">
        {ASSISTANT_COPY.unavailable}
      </p>
    );
  }

  const spent = allowance
    ? allowance.member.used >= allowance.member.cap ||
      allowance.project.used >= allowance.project.limit
    : false;

  if (allowance && spent) {
    return (
      <p className="shrink-0 border-t border-border/40 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] text-center text-xs font-medium text-muted-foreground">
        {allowanceSpentSentence(allowance.resetsAt)}
      </p>
    );
  }

  if (offline) {
    return (
      <div className="shrink-0 space-y-1.5 border-t border-border/40 bg-card p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <p role="status" className="px-1 text-center text-xs font-medium text-muted-foreground">
          {NEEDS_CONNECTION_COPY.title}
        </p>
        <ChatComposer
          value={draft}
          onValueChange={onDraft}
          onSend={() => send()}
          files={files}
          uploaded={uploaded}
          onAddFiles={addFiles}
          onRemoveFile={(index) => {
            const removed = stagedRef.current[index];
            setStaged(stagedRef.current.filter((_, at) => at !== index));
            if (removed) onFileRemoved?.(removed);
          }}
          onRemoveUploaded={onRemoveUploaded}
          onRecorded={() => undefined}
          disabled
          streaming={false}
          placeholder={placeholder}
          ariaLabel={placeholder}
          sendLabel={sendLabel}
          fieldLabels={FIELD_LABELS}
          sendIcon={<Send size={16} />}
        />
      </div>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      className="shrink-0 space-y-2 border-t border-border/40 bg-card p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
    >
      {/* Quota meters were removed from the composer: the counts stay in the
          settings/coding surfaces that own them, and the composer only promises
          what it can do — send a question, or say the day's turns are spent. */}
      {/* The queue is not a broken spinner: the composer names the wait while
          the runner has not claimed the turn yet (#2007, ADR-0172's slot). */}
      {assistant.phase?.kind === 'waiting' ? (
        <p className="shrink-0 px-4 pb-1 text-xs text-muted-foreground" role="status">
          {ASSISTANT_PANEL_COPY.waiting}
        </p>
      ) : null}
      <ChatComposer
        value={draft}
        onValueChange={onDraft}
        onSend={() => send()}
        files={files}
        uploaded={uploaded}
        onAddFiles={addFiles}
        onRemoveFile={(index) => {
          const removed = stagedRef.current[index];
          setStaged(stagedRef.current.filter((_, at) => at !== index));
          if (removed) onFileRemoved?.(removed);
        }}
        onRemoveUploaded={onRemoveUploaded}
        onRecorded={(clip) => {
          void (async () => {
            const staged = stageFiles(stagedRef.current, [clip], await meters(), held);
            if ('refusal' in staged) {
              toast.error(staged.refusal, { id: 'assistant-composer-attachment' });
              return;
            }
            // A finished clip sends at once; `send` uploads it in the same call.
            send(staged.files);
          })();
        }}
        onRecovered={(clip) => {
          // The microphone died mid-question: keep the words, but let the member
          // decide whether the half sentence is still worth asking.
          void (async () => {
            const staged = stageFiles(stagedRef.current, [clip], await meters(), held);
            if ('refusal' in staged) {
              toast.error(staged.refusal, { id: 'assistant-composer-attachment' });
              return;
            }
            setStaged(staged.files);
            onStageFiles?.([clip]);
          })();
        }}
        disabled={preparing}
        streaming={assistant.isStreaming}
        onStop={assistant.stop}
        stopAnswerLabel={stopLabel}
        onSendLocation={onSendLocation}
        conversationId={conversationId}
        resolveConversationId={resolveConversationId}
        placeholder={placeholder}
        ariaLabel={placeholder}
        sendLabel={sendLabel}
        fieldLabels={FIELD_LABELS}
        sendIcon={<Send size={16} />}
        mode={mode}
      />
    </form>
  );
}
