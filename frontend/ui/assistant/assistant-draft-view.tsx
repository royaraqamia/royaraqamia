'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';

import { getChatAssistant, startAssistantDraft } from '@/frontend/api/chats';
import { getAssistantIdentity } from '@/frontend/api/assistant-identity';
import { useSession } from '@/frontend/state/session-provider';
import { useBackAction } from '@/frontend/ui/navbar/use-back';
import { LockedCard } from '@/frontend/ui/shared/locked-card';
import { ChatFrame } from '@/frontend/ui/chats/chat-frame';
import { DraftField } from '@/frontend/ui/chats/draft-field';
import { AssistantMark } from '@/frontend/ui/chats/assistant-mark';
import { SpecialistMark } from '@/frontend/ui/chats/specialist-mark';
import { CHAT_THREAD_COPY } from '@/frontend/ui/chats/chat-thread-copy';

import { AssistantFirstScreen } from './assistant-first-screen';
import { AssistantOrb } from './assistant-orb';
import { ASSISTANT_HOME_COPY } from './assistant-home-copy';
import { ASSISTANT_PANEL_COPY } from './assistant-panel-copy';

/**
 * The empty chat a «محادثة جديدة» button opens. Nothing is written until the
 * first message: the POST creates the conversation and its turn together, then
 * this screen hands over to the full thread (ADR-0113's amendment).
 *
 * The frame, header, first screen and composer row are the same ones an empty
 * thread draws; only the field stays text-only because there is no conversation
 * to upload into yet (#2156).
 */
export function AssistantDraftView({ specialistKey }: { specialistKey: string | null }) {
  const router = useRouter();
  const { user, isLoading: sessionLoading, assistantName } = useSession();
  const goBack = useBackAction('/notifications?tab=chats');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [available, setAvailable] = useState(true);
  const [name, setName] = useState<string | null>(null);

  /** The guest's way back must carry the specialist they picked with it. */
  const draftHref = specialistKey
    ? `/chats/new?specialist=${encodeURIComponent(specialistKey)}`
    : '/chats/new';

  useEffect(() => {
    if (!user) return;
    let alive = true;
    void getChatAssistant({ opening: true })
      .then((state) => {
        if (alive) setAvailable(state.available);
      })
      .catch(() => {
        if (alive) setFailure(ASSISTANT_PANEL_COPY.failed);
      });
    return () => {
      alive = false;
    };
  }, [user]);

  useEffect(() => {
    if (!user || !specialistKey) return;
    let alive = true;
    void getAssistantIdentity(specialistKey)
      .then((result) => {
        if (alive && result.success && result.identity) {
          setName(result.identity.customName ?? result.identity.name);
        }
      })
      .catch(() => {
        // The draft still works; the thread header carries the catalogue name.
      });
    return () => {
      alive = false;
    };
  }, [user, specialistKey]);

  async function send(body: string) {
    if (sending) return;
    setSending(true);
    setFailure(null);
    setDraft('');
    try {
      const result = await startAssistantDraft({
        ...(specialistKey ? { specialistKey } : {}),
        body,
        clientId: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
      });
      if (!result.conversationId) {
        setFailure(result.error ?? ASSISTANT_PANEL_COPY.failed);
        return;
      }
      router.replace(`/chats/${result.conversationId}`);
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
  // assistant; the failed read falls back to the key rather than to نور.
  const label = specialistKey ? (name ?? specialistKey) : assistantName;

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
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {specialistKey ? (
              <SpecialistMark variant={1} name={label} className="size-9" />
            ) : (
              <AssistantOrb className="size-9" />
            )}
            <p className="truncate text-sm font-bold text-foreground">{label}</p>
          </div>
        </header>
      }
      footer={
        <DraftField
          draft={draft}
          onDraft={setDraft}
          onAsk={(body) => void send(body)}
          busy={sending}
          disabled={!available}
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
          suggestions={[]}
          note={ASSISTANT_HOME_COPY.draftAttachmentsNote}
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
