'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';

import {
  createAssistantChat,
  getChatAssistant,
  getTeamSpecialists,
  startChatAgentTurn,
  startSpecialistThread,
} from '@/frontend/api/chats';
import { getAssistantIdentity } from '@/frontend/api/assistant-identity';
import { uploadChatAttachment } from '@/frontend/transport/supabase/chat-attachments';
import { useSession } from '@/frontend/state/session-provider';
import { useComposerDraft } from '@/frontend/state/use-composer-draft';
import { assistantDraftKey } from '@/frontend/api/drafts/local-store';
import { CHAT_DRAFT_REMOTE } from '@/frontend/api/chats/drafts';
import { useBackAction } from '@/frontend/ui/navbar/use-back';
import { LockedCard } from '@/frontend/ui/shared/locked-card';
import { ChatFrame } from '@/frontend/ui/chats/chat-frame';
import { AssistantComposer } from '@/frontend/ui/chats/chat-assistant-composer';
import { FIRST_SCREEN_QUOTA } from '@/frontend/ui/chats/first-screen-quota';
import { LastSeenLine } from '@/frontend/ui/chats/last-seen';
import { assistantOnlineLabels } from '@/frontend/ui/chats/last-seen-labels';
import { AssistantMark } from '@/frontend/ui/chats/assistant-mark';
import { SpecialistMark } from '@/frontend/ui/chats/specialist-mark';
import { CHAT_THREAD_COPY } from '@/frontend/ui/chats/chat-thread-copy';
import type { ChatAgentAllowance } from '@/shared/contracts/chat';
import {
  ASSISTANT_DEFAULT_VOICE,
  type AssistantIdentity,
} from '@/shared/contracts/assistant-identity';

import { AssistantFirstScreen } from './assistant-first-screen';
import { AssistantOrb } from './assistant-orb';
import { ASSISTANT_HOME_COPY } from './assistant-home-copy';
import { assistantNameIn } from './assistant-name';
import { ASSISTANT_PANEL_COPY } from './assistant-panel-copy';

/**
 * The empty chat a «محادثة جديدة» button opens. Nothing is written until the
 * first message: the first send mints the conversation, uploads whatever the
 * composer staged, starts the turn, and hands over to the full thread (ADR-0113's
 * amendment, ADR-0242's amendment).
 *
 * The frame, header and composer row are the thread's own, so the draft reads as
 * the same screen one state earlier instead of a smaller cousin of it. The
 * composer takes files and voice before the conversation exists — the thread's
 * bucket policy reads the conversation id from the upload path, so the row is
 * minted first and stays invisible to both lists until its first message lands.
 */
export function AssistantDraftView({ specialistKey }: { specialistKey: string | null }) {
  const router = useRouter();
  const { user, isLoading: sessionLoading, assistantName, assistantVoice } = useSession();
  const goBack = useBackAction('/chats');
  /** The first message survives a reload; the first send clears it. */
  const composerDraft = useComposerDraft(assistantDraftKey(specialistKey), {
    remote: CHAT_DRAFT_REMOTE,
  });
  const draft = composerDraft.value;
  const setDraft = composerDraft.setValue;
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [available, setAvailable] = useState(true);
  const [allowance, setAllowance] = useState<ChatAgentAllowance | null>(null);
  const [specialistIdentity, setSpecialistIdentity] = useState<AssistantIdentity | null>(null);
  const [catalogueName, setCatalogueName] = useState<string | null>(null);

  /** The guest's way back must carry the specialist they picked with it. */
  const draftHref = specialistKey
    ? `/chats/new?specialist=${encodeURIComponent(specialistKey)}`
    : '/chats/new';

  useEffect(() => {
    if (!user) return;
    let alive = true;
    void getChatAssistant({ opening: true })
      .then((state) => {
        if (!alive) return;
        setAvailable(state.available);
        setAllowance(state.allowance);
      })
      .catch(() => {
        if (alive) setFailure(ASSISTANT_PANEL_COPY.failed);
      });
    return () => {
      alive = false;
    };
  }, [user]);

  // The draft's name and voice are that specialist's own: its saved row when
  // there is one, and the catalogue name or the deployment default for its
  // voice when there is not. It never falls back to the general assistant's
  // «نور», which the identity read answers for a key with no row (ADR-0229's
  // 2026-12-10 amendment).
  useEffect(() => {
    if (!user || !specialistKey) return;
    let alive = true;
    void Promise.all([
      getAssistantIdentity(specialistKey).catch(() => null),
      getTeamSpecialists().catch(() => null),
    ]).then(([identityResult, catalogue]) => {
      if (!alive) return;
      if (identityResult?.success && identityResult.identity) {
        setSpecialistIdentity(identityResult.identity);
      }
      const entry = catalogue?.find((item) => item.key === specialistKey);
      if (entry) setCatalogueName(entry.nameAr);
    });
    return () => {
      alive = false;
    };
  }, [user, specialistKey]);

  async function ask(body: string, files: File[]) {
    if (sending) return;
    const question = body.trim();
    if (!question && files.length === 0) return;
    setSending(true);
    setFailure(null);
    void composerDraft.clear();
    try {
      const started = specialistKey
        ? await startSpecialistThread(specialistKey)
        : await createAssistantChat();
      const conversationId = started.conversationId ?? null;
      if (!conversationId) {
        setFailure(started.error ?? ASSISTANT_PANEL_COPY.failed);
        return;
      }

      // The upload path carries the thread id, so the row is minted first. It
      // stays invisible to both list reads until this turn's question lands.
      const uploaded = await Promise.all(
        files.map((file) => uploadChatAttachment(conversationId, file))
      );
      await startChatAgentTurn(conversationId, question, uploaded);
      router.replace(`/chats/${conversationId}`);
    } catch (error) {
      setFailure(
        error instanceof Error && error.message ? error.message : ASSISTANT_PANEL_COPY.failed
      );
    } finally {
      setSending(false);
    }
  }

  if (sessionLoading) {
    return <div className="p-6 text-sm text-muted-foreground">{ASSISTANT_HOME_COPY.loading}</div>;
  }

  if (!user) {
    return (
      <LockedCard
        title={ASSISTANT_HOME_COPY.guestTitle}
        body={ASSISTANT_HOME_COPY.guestBody}
        href={`/auth/login?redirect=${encodeURIComponent(draftHref)}`}
        ctaLabel={ASSISTANT_HOME_COPY.signIn}
      />
    );
  }

  // A specialist draft is named by that specialist, not by the general
  // assistant: its saved name, then the catalogue's, and only a failed read
  // leaves the key.
  const label = specialistKey
    ? (specialistIdentity?.customName ?? catalogueName ?? specialistKey)
    : assistantName;
  // The line follows the assistant whose draft this is (ADR-0228 decision 5):
  // a specialist with no saved row speaks in the deployment default.
  const voice = specialistKey
    ? (specialistIdentity?.voice ?? ASSISTANT_DEFAULT_VOICE)
    : assistantVoice;
  /** The same door the accepted thread's header draws (ADR-0224). */
  const headingHref = specialistKey
    ? `/assistant?specialist=${encodeURIComponent(specialistKey)}`
    : '/assistant';

  return (
    <ChatFrame
      header={
        <header className="flex shrink-0 items-center gap-3 border-b border-border/40 bg-card px-3 py-3">
          <button
            type="button"
            onClick={goBack}
            aria-label={CHAT_THREAD_COPY.backToChats}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-ring"
          >
            <ArrowRight className="size-5" aria-hidden="true" />
          </button>

          <Link
            href={headingHref}
            aria-label={assistantNameIn(
              specialistKey ? ASSISTANT_HOME_COPY.openSpecialist : ASSISTANT_HOME_COPY.openPage,
              label
            )}
            className="-mx-1 flex min-w-0 flex-1 items-center gap-3 rounded-xl px-1 py-1 transition-safe hover:bg-muted/40 focus-ring"
          >
            {specialistKey ? (
              <SpecialistMark variant={1} name={label} className="size-9" online />
            ) : (
              <AssistantOrb className="size-9" online />
            )}
            <div className="min-w-0 flex-1 text-start">
              <p className="truncate text-sm font-bold text-foreground">{label}</p>
              {/* One slot, two lines: the avatar fixes the height, as in the
                  accepted thread's header (ADR-0212, ADR-0242). */}
              <LastSeenLine
                labels={assistantOnlineLabels(voice)}
                alwaysOnline
                className="text-xs"
              />
            </div>
          </Link>
        </header>
      }
      footer={
        <AssistantComposer
          assistant={{
            available,
            allowance,
            error: null,
            isStreaming: false,
            stop: () => undefined,
          }}
          quota={FIRST_SCREEN_QUOTA}
          draft={draft}
          onDraft={setDraft}
          onAsk={(body, files) => void ask(body, files)}
          placeholder={ASSISTANT_PANEL_COPY.placeholder}
          sendLabel={ASSISTANT_PANEL_COPY.send}
          stopLabel={ASSISTANT_PANEL_COPY.stop}
        />
      }
    >
      <div className="dialog-scrollbar-touch-none flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        {failure && (
          <p
            role="alert"
            className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {failure}
          </p>
        )}
        <AssistantFirstScreen
          title={label}
          mark={
            specialistKey ? (
              <SpecialistMark variant={1} name={label} className="size-12" />
            ) : (
              <AssistantMark className="size-12" glyphClassName="size-[52%]" />
            )
          }
        />
        {!available ? (
          <p role="status" className="text-center text-xs text-muted-foreground">
            {ASSISTANT_PANEL_COPY.unavailable}
          </p>
        ) : null}
      </div>
    </ChatFrame>
  );
}
