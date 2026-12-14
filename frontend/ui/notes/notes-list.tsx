'use client';

import { Search, X } from 'lucide-react';

import type { Note } from '@/shared/contracts/notes';
import { formatHijriDate, timeAgoParts } from '@/frontend/shared/format';
import { noteName, notePreview } from '@/frontend/shared/notes/text';
import { cn } from '@/frontend/shared/cn';
import { LinkifiedText } from '@/frontend/ui/shared/linkified-text';
import { SearchField } from '@/frontend/ui/shared/search-field';
import { NOTES_LIST_COPY } from './notes-list-copy';

interface NotesListProps {
  notes: Note[];
  selectedId: string | null;
  query: string;
  onSelect: (id: string) => void;
  onQueryChange: (query: string) => void;
  /**
   * The device has no rows and the last pull failed, so the account may not be
   * empty at all (#2523). The refresh notice is the honest sentence; the empty
   * invitation would claim an absence this screen cannot prove.
   */
  hideEmpty?: boolean;
}

/**
 * What a past instant is, in the notes list's own words (ADR-0104).
 *
 * The thresholds are the shared formatter's, and the sentences are this
 * surface's generated copy rather than a formatter-owned word list — the app
 * draws the same five keys with the same arithmetic, so a row cannot word
 * "three days ago" differently on the two clients. A month out is the Hijri day.
 */
function listTimeAgo(iso: string): string {
  const parts = timeAgoParts(iso);
  switch (parts.unit) {
    case 'now':
      return NOTES_LIST_COPY.agoNow;
    case 'minutes':
      return NOTES_LIST_COPY.agoMinutes.replace('{count}', String(parts.count));
    case 'hours':
      return NOTES_LIST_COPY.agoHours.replace('{count}', String(parts.count));
    case 'days':
      return NOTES_LIST_COPY.agoDays.replace('{count}', String(parts.count));
    case 'weeks':
      return NOTES_LIST_COPY.agoWeeks.replace('{count}', String(parts.count));
    case 'date':
      return formatHijriDate(iso);
  }
}

/**
 * The list half of the master-detail surface: search and one row per live note,
 * newest edit first. A row is the whole selection target; create lives on the
 * page's FAB and delete lives in the editor, so a thumb cannot miss either.
 *
 * The search field is the community/news one, down to the class names. Those
 * ask a server, so they commit on Enter; this list is already in memory, so the
 * filter runs on every keystroke — the same field, minus a round trip.
 */
export function NotesList({
  notes,
  selectedId,
  query,
  onSelect,
  onQueryChange,
  hideEmpty = false,
}: NotesListProps) {
  return (
    <section
      aria-label="قائمة الملاحظات"
      data-visual="notes-list"
      className="flex flex-col rounded-3xl border border-border/60 bg-card/60"
    >
      <div className="border-b border-border/50 p-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute inset-s-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground/40"
            aria-hidden="true"
          />
          <SearchField
            data-visual="notes-search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onQueryChange('');
            }}
            placeholder={NOTES_LIST_COPY.searchPlaceholder}
            aria-label={NOTES_LIST_COPY.searchLabel}
          />
          {query !== '' && (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              className="absolute inset-e-3 top-1/2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-muted-foreground/20 text-muted-foreground transition-colors hover:bg-muted-foreground/30"
              aria-label={NOTES_LIST_COPY.clearSearch}
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </div>

      {notes.length === 0 && hideEmpty ? null : notes.length === 0 ? (
        <div
          data-visual="notes-empty"
          className="flex min-h-[40vh] flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
        >
          <p data-visual="notes-empty-title" className="text-sm font-bold text-foreground">
            {query === '' ? NOTES_LIST_COPY.emptyTitle : NOTES_LIST_COPY.noResultsTitle}
          </p>
          <p
            data-visual="notes-empty-body"
            className="max-w-[24ch] text-xs leading-relaxed text-muted-foreground"
          >
            {query === '' ? NOTES_LIST_COPY.emptyBody : NOTES_LIST_COPY.noResultsBody}
          </p>
        </div>
      ) : (
        <ul role="list" className="min-h-0 flex-1 overflow-y-auto p-2">
          {notes.map((note) => {
            const selected = note.id === selectedId;
            // A note is its body (ADR-0110): the row is named by the first line
            // the writer typed, and the preview is the rest of the text.
            const name = noteName(note.body) || NOTES_LIST_COPY.untitled;
            const preview = notePreview(note.body, 90);

            return (
              <li
                key={note.id}
                className={cn(
                  'relative rounded-2xl transition-safe',
                  selected && 'bg-primary/10 ring-1 ring-primary/25'
                )}
              >
                {/* The row is one target and the preview may hold a pressable
                    handle, so the target is an overlay and the handle stacks
                    above it (ADR-0192). A link inside a button is not HTML. */}
                <button
                  type="button"
                  onClick={() => onSelect(note.id)}
                  aria-current={selected ? 'true' : undefined}
                  aria-label={name}
                  className="absolute inset-0 z-10 rounded-2xl hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                />
                <div className="pointer-events-none relative px-3 py-2.5">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-bold">{name}</span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {listTimeAgo(note.updatedAt)}
                    </span>
                  </span>
                  {preview !== '' && (
                    <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-muted-foreground">
                      <LinkifiedText
                        text={preview}
                        truncated
                        linkClassName="pointer-events-auto relative z-20"
                      />
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
