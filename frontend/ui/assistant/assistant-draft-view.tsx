'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

import { getChatAssistant, startAssistantDraft } from '@/frontend/api/chats';
import { getAssistantIdentity } from '@/frontend/api/assistant-identity';
import { useSession } from '@/frontend/state/session-provider';
import { useBackAction } from '@/frontend/ui/navbar/use-back';
import { LockedCard } from '@/frontend/ui/shared/locked-card';
import { AssistantComposer } from '@/frontend/ui/chats/chat-assistant-composer';
import { SpecialistMark } from '@/frontend/ui/chats/specialist-mark';
import type { ChatAttachmentQuota } from '@/shared/contracts/chat';

import { AssistantOrb } from './assistant-orb';
import { ASSISTANT_HOME_COPY } from './assistant-home-copy';
import { ASSISTANT_PANEL_COPY } from './assistant-panel-copy';

/** The draft has no conversation to upload into: files join after the first send. */
const FIRST_SCREEN_QUOTA: ChatAttachmentQuota = {
  fileBytes: 0,
  today: { usedBytes: 0, limitBytes: 0 },
  total: { usedBytes: 0, limitBytes: 0 },
  project: { usedBytes: 0, limitBytes: 0 },
};

/**
 * The empty chat a «محادثة جديدة» button opens. Nothing is written until the
 * first message: the POST creates the conversation and its turn together, then
 * this screen hands over to the full thread (ADR-0113's amendment).
 */
export function AssistantDraftView({ specialistKey }: { specialistKey: string | null }) {
  const router = useRouter();
  const { user, isLoading: sessionLoading, assistantName } = useSession();
  const goBack = useBackAction('/notifications?tab=chats');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [opening, setOpening] = useState<{ available: boolean; allowance: null } | null>(null);
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    void getChatAssistant({ opening: true })
      .then((state) => {
        if (alive) setOpening({ available: state.available, allowance: null });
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
        href={`/auth/login?redirect=${encodeURIComponent('/chats/new')}`}
        ctaLabel={ASSISTANT_HOME_COPY.signIn}
      />
    );
  }

  const label = specialistKey ? (name ?? specialistKey) : (assistantName ?? '');

  return (
    <div className="flex min-h-[var(--roy-page-height)] flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b border-border/40 bg-card/40 px-3 py-3">
        <button
          type="button"
          onClick={goBack}
          aria-label="العودة إلى المحادثات"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-ring"
        >
          <span aria-hidden="true">←</span>
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {specialistKey ? (
            <SpecialistMark variant={1} name={label} className="size-9" />
          ) : (
            <AssistantOrb className="size-9" />
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-foreground">{label}</p>
            <p className="truncate text-xs text-muted-foreground">{ASSISTANT_PANEL_COPY.intro}</p>
          </div>
        </div>
      </header>

      <div className="flex flex-1 flex-col justify-end gap-3 p-4">
        {failure && (
          <p
            role="alert"
            className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {failure}
          </p>
        )}
        <p className="text-center text-sm text-muted-foreground">{ASSISTANT_PANEL_COPY.intro}</p>
        <p className="text-center text-xs text-muted-foreground">
          {ASSISTANT_HOME_COPY.draftAttachmentsNote}
        </p>
        <AssistantComposer
          assistant={{
            available: opening?.available ?? true,
            allowance: null,
            error: null,
            isStreaming: sending,
            stop: () => undefined,
          }}
          quota={FIRST_SCREEN_QUOTA}
          draft={draft}
          onDraft={setDraft}
          onAsk={(body) => void send(body)}
          placeholder={ASSISTANT_PANEL_COPY.placeholder}
          sendLabel={ASSISTANT_PANEL_COPY.send}
          stopLabel={ASSISTANT_PANEL_COPY.stop}
        />
      </div>
    </div>
  );
}
