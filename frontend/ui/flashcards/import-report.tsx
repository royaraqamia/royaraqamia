'use client';

import { CheckCircle2, X } from 'lucide-react';

import type { FlashcardImportReport } from '@/shared/contracts/flashcards';
import { FLASHCARDS_COPY as C } from './flashcards-copy';

/**
 * The report belongs to the deck the import created, and the import opens that
 * deck; one tab's session storage is enough to carry it the one navigation.
 */
const IMPORT_REPORT_KEY = 'royaraqamia:flashcards:import-report';

export function rememberImportReport(report: FlashcardImportReport): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(
      IMPORT_REPORT_KEY,
      JSON.stringify({ deckId: report.deckId, report })
    );
  } catch {
    // A browser that refuses storage still lands on the deck; only the note goes.
  }
}

/** The report for this deck, if an import just opened it. */
export function takeImportReport(deckId: string): FlashcardImportReport | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(IMPORT_REPORT_KEY);
    if (!raw) return null;
    const held = JSON.parse(raw) as { deckId?: unknown; report?: FlashcardImportReport };
    if (held.deckId !== deckId || !held.report) return null;
    window.sessionStorage.removeItem(IMPORT_REPORT_KEY);
    return held.report;
  } catch {
    return null;
  }
}

/**
 * What one import wrote, in the words of the person who dropped the file
 * (ADR-0259).
 *
 * The report is the whole answer, including the two things the product dropped
 * rather than refused: media, and the fields of a note type past the first two.
 * A replay says so instead of counting a second set of cards it never wrote.
 */
export function ImportReport({
  report,
  onDismiss,
}: {
  report: FlashcardImportReport;
  onDismiss: () => void;
}) {
  const title = report.replayed
    ? C.importReplayedTitle.replace('{title}', report.deckTitle)
    : C.importDoneTitle.replace('{title}', report.deckTitle);

  const lines = [
    report.replayed
      ? C.importReplayedCards.replace('{count}', String(report.cards))
      : C.importCards.replace('{count}', String(report.cards)),
    report.droppedMedia > 0
      ? C.importDroppedMedia.replace('{count}', String(report.droppedMedia))
      : null,
    report.extraFields > 0
      ? C.importExtraFields.replace('{count}', String(report.extraFields))
      : null,
    report.skipped > 0 ? C.importSkipped.replace('{count}', String(report.skipped)) : null,
  ].filter((line): line is string => line !== null);

  return (
    <section
      data-visual="flashcards-import-report"
      aria-live="polite"
      className="rounded-3xl border border-primary/25 bg-primary/5 p-4"
    >
      <div className="flex items-start gap-3">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-bold text-foreground">{title}</p>
          <ul role="list" className="space-y-0.5 text-xs leading-relaxed text-muted-foreground">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={C.importDismiss}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-safe hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
