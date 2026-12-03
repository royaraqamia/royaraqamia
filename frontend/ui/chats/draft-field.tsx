'use client';

import { Send } from 'lucide-react';

import { CHAT_BODY_MAX } from '@/shared/contracts/chat';
import { Button } from '@/frontend/ui/primitives/button';
import { ASSISTANT_PANEL_COPY } from '@/frontend/ui/assistant/assistant-panel-copy';

/**
 * The first message has no conversation to upload into, so the draft's field
 * stays text-only: attachments, voice and the tools tray join the thread once
 * the first POST creates it (ADR 0242, #2156). The row itself is the thread's
 * row — same field shape, same end slot — so the draft reads as the same screen
 * instead of a smaller cousin of it.
 */
export function DraftField({
  draft,
  onDraft,
  onAsk,
  busy,
  disabled,
}: {
  draft: string;
  onDraft: (value: string) => void;
  onAsk: (body: string) => void;
  busy: boolean;
  disabled: boolean;
}) {
  function submit() {
    const body = draft.trim();
    if (!body || busy || disabled) return;
    onAsk(body);
  }

  return (
    <form
      className="flex shrink-0 items-end gap-2 border-t border-border/40 bg-card p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <textarea
        aria-label={ASSISTANT_PANEL_COPY.placeholder}
        value={draft}
        onChange={(event) => onDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            submit();
          }
        }}
        placeholder={ASSISTANT_PANEL_COPY.placeholder}
        rows={1}
        maxLength={CHAT_BODY_MAX}
        className="min-h-11 w-full flex-1 resize-none rounded-xl border border-border/70 bg-background px-3 py-2 text-base leading-[26px] text-foreground outline-none placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-primary/40"
      />
      <Button
        type="submit"
        variant="hero"
        size="icon-sm"
        aria-label={ASSISTANT_PANEL_COPY.send}
        disabled={busy || disabled || draft.trim().length === 0}
        className="size-11 shrink-0"
      >
        <Send size={16} aria-hidden="true" />
      </Button>
    </form>
  );
}
