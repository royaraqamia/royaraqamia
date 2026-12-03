'use client';

import { ASSISTANT_PANEL_COPY } from '@/frontend/ui/assistant/assistant-panel-copy';

/**
 * The first message has no conversation to upload into, so the draft needs a
 * field, not the thread's composer: attachments, emoji, formatting, voice and
 * the tools tray all belong to the thread that the first POST creates. Drawing
 * them here made `/chats/new` pay for the whole composer's chunk on an empty
 * screen (ADR 0242, #2156).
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
      className="flex flex-col gap-2 rounded-2xl border border-border/70 bg-card p-3"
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
        rows={3}
        className="w-full resize-none rounded-xl bg-muted/40 px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground/70 focus-ring"
      />
      <div className="flex justify-end">
        <button
          type="submit"
          disabled={busy || disabled || draft.trim().length === 0}
          className="rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground transition-safe disabled:cursor-not-allowed disabled:opacity-60 focus-ring"
        >
          {ASSISTANT_PANEL_COPY.send}
        </button>
      </div>
    </form>
  );
}
