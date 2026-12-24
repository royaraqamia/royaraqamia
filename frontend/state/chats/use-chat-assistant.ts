'use client';

import { useCallback, useEffect, useReducer, useRef } from 'react';

import * as chatApi from '@/frontend/api/chats';
import { getChatAssistant, streamChatAgentTurn } from '@/frontend/api/chats';
import {
  removeChatAttachmentObjects,
  uploadChatAttachment,
} from '@/frontend/transport/supabase/chat-attachments';
import type {
  ChatAgentAllowance,
  ChatAgentEvent,
  ChatAgentPhase,
  ChatAttachment,
  ChatAttachmentInput,
  ChatLocationInput,
  ChatMessage,
} from '@/shared/contracts/chat';
import type { WebSource } from '@/shared/contracts/web-search';
import type { ChatMedia } from '@/shared/contracts/chat-media';
import { publishedScreen } from '@/frontend/state/screen-context';
import {
  beginAssistantTurn,
  clearAssistantTurn,
  endAssistantTurn,
  setAssistantPhase,
} from './assistant-turn';
import { createPendingTurn, type PendingTurn } from './pending-turn';
import {
  chatAssistantInitialState,
  chatAssistantReducer,
  type ChatAssistantAction,
} from './use-chat-assistant.reducer';

/**
 * What every turn-stream frame writes into the composer, in one place (#2743).
 *
 * A new turn and a rejoined turn read the same `ChatAgentEvent` stream, so
 * they must go through the same switch: a frame type added to the union is a
 * compile error here until both paths handle it.
 */
interface AssistantFrameSink {
  conversationId: string;
  dispatch: (action: ChatAssistantAction) => void;
  /** True once the server handed back the stored question row. */
  questionStored: boolean;
  /** The terminal failure, from an error frame or a thrown stream. */
  failure: string | null;
}

function applyAssistantFrame(sink: AssistantFrameSink, event: ChatAgentEvent): void {
  switch (event.type) {
    case 'phase': {
      // The server asserts only genuine model states: thinking or typing. An
      // older buffered frame may still carry the retired queue tokens; waiting
      // draws nothing, and running degrades to thinking across a deploy.
      const wire = String(event.phase);
      if (wire === 'waiting') return;
      const phase: ChatAgentPhase = { kind: wire === 'typing' ? 'typing' : 'thinking' };
      sink.dispatch({ type: 'phaseSeen', phase });
      setAssistantPhase(sink.conversationId, phase);
      return;
    }
    case 'question':
      sink.questionStored = true;
      sink.dispatch({ type: 'questionStored', message: event.message });
      return;
    case 'delta':
      // The web client never renders streamed fragments: the stored answer is
      // revealed once the turn settles, the way member messages arrive whole.
      return;
    case 'sources':
      sink.dispatch({ type: 'sourcesSeen', sources: event.sources });
      return;
    case 'media':
      sink.dispatch({ type: 'mediaSeen', media: event.media });
      return;
    case 'tool_start': {
      // An older buffered frame carries one (feminine) string; mirror it for
      // both voices so a deploy never renders an undefined activity.
      const raw = event.activity as unknown;
      const activity =
        typeof raw === 'string'
          ? { feminine: raw, masculine: raw }
          : (raw as { feminine: string; masculine: string });
      sink.dispatch({
        type: 'toolStarted',
        name: event.name,
        activity,
      });
      setAssistantPhase(sink.conversationId, {
        kind: 'tool',
        name: event.name,
        activity,
      });
      return;
    }
    case 'tool':
      sink.dispatch({ type: 'toolFinished' });
      setAssistantPhase(sink.conversationId, { kind: 'thinking' });
      // The row's provenance is what the answer used; a failed read produced
      // nothing to cite.
      if (event.ok) sink.dispatch({ type: 'toolUsed', label: event.label });
      return;
    case 'proposal':
      sink.dispatch({ type: 'proposalSeen' });
      setAssistantPhase(sink.conversationId, { kind: 'proposal' });
      return;
    case 'error':
      sink.failure = event.error;
      return;
    case 'done':
      return;
    case 'visual':
      // The page draws the stored visual from the thread read; the composer
      // holds no visual state.
      return;
    default: {
      const exhaustive: never = event;
      return exhaustive;
    }
  }
}

export interface ChatAssistantState {
  /** False when the deployment has no provider key: the thread reads, nothing sends. */
  available: boolean;
  /** The two meters, or `null` until the first read answers. */
  allowance: ChatAgentAllowance | null;
  /** True while the answer runs, which is when the composer is a stop button. */
  isStreaming: boolean;
  /** What the assistant is genuinely doing now, or null when none is asserted. */
  phase: ChatAgentPhase | null;
  /**
   * What this turn read, in the member's words: provenance under the answer,
   * folded away. A proposal is its own card, not a read (#818, ADR-0173).
   */
  toolsUsed: string[];
  /** What the web search read for this answer (ADR-0206). */
  sources: WebSource[];
  /** Generated files this turn produced so far (ADR-0216, extended). */
  media: ChatMedia[];
  /**
   * The question this turn is carrying, painted the moment it is sent (#1541).
   * It is the thread's own row once the server names it, and stays on screen
   * until the thread's read carries that row.
   */
  pending: PendingTurn | null;
  /** The bytes a staged file's preview reads, while the bubble is still local. */
  pendingUrl: (attachment: ChatAttachment) => Promise<string | null>;
  /** Stop the answer in flight; its question and any text already written stay. */
  stop: () => void;
  /** Send the failed question again, files included. */
  retryPending: () => void;
  /** The thread drew the stored row: the local copy has done its job. */
  dismissPending: () => void;
  error: string | null;
  /**
   * Ask a question. Files are uploaded before the turn starts.
   *
   * `conversationId` is overridden by the floating panel's first message: that
   * screen has no thread yet, and the thread is created by the same press.
   * `attachments` are the files the draft already uploaded (#2421): they travel
   * as they are, so a pick made on another device is not uploaded twice.
   */
  ask: (
    body: string,
    files: File[],
    options?: {
      conversationId?: string;
      attachments?: ChatAttachmentInput[];
      location?: ChatLocationInput | null;
      /** The local row, right after it is painted, so the list can echo it. */
      onPending?: (message: ChatMessage) => void;
    }
  ) => Promise<boolean>;
  refresh: () => Promise<void>;
}

/**
 * The assistant's composer (ADR-0113, #817).
 *
 * The allowance is read before the first turn and again after each one, so the
 * sentence a spent day shows is the server's own number rather than a count the
 * browser kept. The answer is drawn from the stream and then replaced by the
 * stored row, which is what makes a reload show exactly what was read.
 *
 * The question is the one thing this hook paints before the server answers it
 * (#1541): the composer has the words and the files at the press, so the line
 * is drawn then, and the turn's first frame replaces the local row with the
 * stored one. A turn that never reached the thread keeps the local row and can
 * be sent again; one the server wrote becomes the thread's own line.
 */
export function useChatAssistant(
  conversationId: string,
  enabled: boolean,
  onAnswered: () => void
): ChatAssistantState {
  const [state, dispatch] = useReducer(chatAssistantReducer, undefined, chatAssistantInitialState);
  const { available, allowance, isStreaming, phase, toolsUsed, sources, media, pending, error } =
    state;

  /**
   * What a retry needs, and what the local bubble's previews read from.
   *
   * Object URLs are not React state: they are browser handles that must be
   * revoked exactly once, so they live beside the files rather than in a render.
   */
  const stagedRef = useRef<{
    body: string;
    files: File[];
    /** The draft's stored files the retry sends again, never re-uploads (#2421). */
    attachments: ChatAttachmentInput[];
    previews: Record<string, string>;
    /** Pending attachment id -> the stored draft file it came from. */
    storedSources: Record<string, ChatAttachmentInput>;
    location?: ChatLocationInput | null;
  } | null>(null);
  /** The request in flight, so a stop reaches the fetch and a follow-up can interrupt it. */
  const abortRef = useRef<AbortController | null>(null);
  /** The newest turn wins: a stopped turn's cleanup never clears its successor. */
  const turnSeqRef = useRef(0);

  const onAnsweredRef = useRef(onAnswered);
  onAnsweredRef.current = onAnswered;

  const stop = useCallback(() => {
    abortRef.current?.abort();
    // Closing the tab is not a stop; pressing the stop button is. The worker
    // owns the turn, so only this action ends it (ADR-0233 decision 3).
    const stored =
      typeof chatApi.pendingTurnFor === 'function' ? chatApi.pendingTurnFor(conversationId) : null;
    if (stored && typeof chatApi.stopChatAgentTurn === 'function') {
      void chatApi.stopChatAgentTurn(conversationId, stored.turnId);
    }
  }, [conversationId]);

  const releasePreviews = useCallback(() => {
    const staged = stagedRef.current;
    if (!staged) return;
    if (typeof URL.revokeObjectURL === 'function') {
      for (const url of Object.values(staged.previews)) URL.revokeObjectURL(url);
    }
    stagedRef.current = null;
  }, []);

  useEffect(() => releasePreviews, [releasePreviews]);

  const refresh = useCallback(async () => {
    try {
      const next = await getChatAssistant();
      dispatch({ type: 'assistantLoaded', available: next.available, allowance: next.allowance });
    } catch {
      // A read that fails leaves the composer as it was: the next turn answers
      // the refusal instead, which is more useful than a broken header.
    }
  }, []);

  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);

  // Losing connectivity makes the last painted phase stale: the turn continues
  // on the server, and the buffered replay or the projected row repaints the
  // truth when the connection returns.
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const onOffline = () => {
      dispatch({ type: 'phaseCleared' });
      clearAssistantTurn(conversationId);
    };
    window.addEventListener('offline', onOffline);
    return () => window.removeEventListener('offline', onOffline);
  }, [enabled, conversationId]);

  // A reopened thread rejoins the turn it was reading. The browser's bookmark
  // names the turn and the cursor; the buffer replays what it missed. No second
  // question is sent, so a reload can never spend a second answer.
  useEffect(() => {
    if (!enabled || !conversationId) return;
    if (typeof chatApi.resumePendingChatAgentTurn !== 'function') return;
    if (typeof chatApi.pendingTurnFor !== 'function' || !chatApi.pendingTurnFor(conversationId)) {
      return;
    }

    const controller = new AbortController();
    const sink: AssistantFrameSink = {
      conversationId,
      dispatch,
      questionStored: false,
      failure: null,
    };
    dispatch({ type: 'turnResumed' });
    beginAssistantTurn(conversationId);
    void (async () => {
      try {
        const resumed = await chatApi.resumePendingChatAgentTurn(
          conversationId,
          (event) => applyAssistantFrame(sink, event),
          controller.signal
        );
        if (controller.signal.aborted) return;
        dispatch({ type: 'turnSettled', failure: sink.failure });
        endAssistantTurn(conversationId);
        if (resumed) {
          await refresh();
          onAnsweredRef.current();
        }
      } catch {
        // The thread's own read still shows the stored answer; the bookmark
        // stays cleared by the API when a terminal frame arrives.
        if (controller.signal.aborted) return;
        dispatch({ type: 'turnSettled', failure: sink.failure });
        endAssistantTurn(conversationId);
      }
    })();

    return () => controller.abort();
  }, [enabled, conversationId, refresh]);

  const ask = useCallback(
    async (
      body: string,
      files: File[],
      options: {
        conversationId?: string;
        attachments?: ChatAttachmentInput[];
        location?: ChatLocationInput | null;
        onPending?: (message: ChatMessage) => void;
      } = {}
    ) => {
      const question = body.trim();
      const held = options.attachments ?? [];
      const location = options.location ?? null;
      if (!question && files.length === 0 && held.length === 0 && !location) return false;
      const target = options.conversationId ?? conversationId;

      // A follow-up sent while an answer is running stops that answer first —
      // the way ChatGPT, Claude and Gemini behave — then starts its own turn.
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const turn = ++turnSeqRef.current;

      // A retry replaces the failed bubble, so its bytes go with it.
      releasePreviews();

      const pending = createPendingTurn(target, question, files, held, location);
      const previews: Record<string, string> = {};
      if (typeof URL.createObjectURL === 'function') {
        pending.message.attachments.forEach((attachment, index) => {
          // The bubble draws the stored files first, then this device's pick.
          const file = files[index - held.length];
          if (file) previews[attachment.id] = URL.createObjectURL(file);
        });
      }
      const storedSources: Record<string, ChatAttachmentInput> = {};
      held.forEach((input, index) => {
        const attachment = pending.message.attachments[index];
        if (attachment) storedSources[attachment.id] = input;
      });
      stagedRef.current = {
        body: question,
        files,
        attachments: held,
        previews,
        storedSources,
        location,
      };

      const sink: AssistantFrameSink = {
        conversationId: target,
        dispatch,
        questionStored: false,
        failure: null,
      };
      dispatch({ type: 'turnStarted', pending });
      beginAssistantTurn(target);
      options.onPending?.(pending.message);

      let stopped = false;
      let uploaded: ChatAttachmentInput[] = [];

      try {
        // Files go up before the turn so the thread can show them and the server
        // can read their bytes back — a recording to transcribe, an image or a
        // text file to hand the model (ADR-0126, ADR-0127). A pick the draft
        // already uploaded on this or another device travels as it is (#2421).
        uploaded = await Promise.all(files.map((file) => uploadChatAttachment(target, file)));

        await streamChatAgentTurn(
          target,
          question,
          (event: ChatAgentEvent) => applyAssistantFrame(sink, event),
          [...held, ...uploaded],
          // Read at send time rather than at render time: the page may have
          // settled after the composer was drawn (ADR-0181).
          publishedScreen(),
          controller.signal,
          ...(location ? [location] : [])
        );
      } catch (caught) {
        if (controller.signal.aborted) {
          stopped = true;
        } else {
          sink.failure =
            caught instanceof Error && caught.message ? caught.message : 'تعذّر إرسال السؤال';
        }
      } finally {
        // Only a question the server never stored owns these objects. A network
        // drop after the question event must not delete files its row names.
        if (sink.failure && !sink.questionStored && uploaded.length > 0) {
          await removeChatAttachmentObjects(uploaded.map((file) => file.storagePath));
        }
        if (turnSeqRef.current === turn) {
          if (abortRef.current === controller) abortRef.current = null;
          dispatch({ type: 'turnSettled', failure: sink.failure, stopped });
          endAssistantTurn(target);
        }
      }

      // A stopped turn is a successor's business now; do not re-read on its behalf.
      if (turnSeqRef.current !== turn) return false;

      // Both outcomes spend or return allowance, so the meter is re-read either
      // way — and the stored reply is the thread's own read, not a local guess.
      await refresh();
      onAnswered();

      return sink.failure === null && !stopped;
    },
    [conversationId, onAnswered, refresh, releasePreviews]
  );

  const pendingUrl = useCallback(async (attachment: ChatAttachment) => {
    const staged = stagedRef.current;
    if (!staged) return null;
    const preview = staged.previews[attachment.id];
    if (preview) return preview;
    const stored = staged.storedSources[attachment.id];
    if (!stored) return null;
    try {
      return await chatApi.getChatStoredFileUrl(stored.storagePath, stored.fileName);
    } catch {
      return null;
    }
  }, []);

  const retryPending = useCallback(() => {
    const staged = stagedRef.current;
    if (!staged || isStreaming) return;
    void ask(staged.body, staged.files, {
      attachments: staged.attachments,
      ...(staged.location ? { location: staged.location } : {}),
    });
  }, [ask, isStreaming]);

  const dismissPending = useCallback(() => {
    releasePreviews();
    dispatch({ type: 'pendingDismissed' });
  }, [releasePreviews]);

  return {
    available,
    allowance,
    isStreaming,
    phase,
    toolsUsed,
    sources,
    media,
    pending,
    pendingUrl,
    stop,
    retryPending,
    dismissPending,
    error,
    ask,
    refresh,
  };
}
