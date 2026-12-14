'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { FilePlus2 } from 'lucide-react';
import { toast } from 'sonner';

import type { Note } from '@/shared/contracts/notes';
import { noteName, noteSearchText, normalizeForSearch } from '@/frontend/shared/notes/text';
import { useNotes } from '@/frontend/state/notes/use-notes';
import { useScreenScope } from '@/frontend/state/use-screen-scope';
import { notesEditorScope, notesScreenScope } from './notes-screen-scope';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { SyncStatusPill } from '@/frontend/ui/shared/sync-status-pill';
import { tolerateChunkFailure } from '@/frontend/ui/shared/lazy-chunk';
import { showActionError } from '@/frontend/ui/plans/show-plan-error';
import { FabButton } from '@/frontend/ui/shared/fab-button';
import { NotesList } from './notes-list';

/**
 * Both dialogs carry the rich-text editor (Tiptap), and a visitor can read the
 * list without ever opening a note, so they arrive as their own chunk. A chunk
 * that cannot be fetched renders nothing rather than taking the page down with
 * it.
 */
const NoteComposerDialog = dynamic(
  tolerateChunkFailure('note composer', () =>
    import('./note-composer-dialog').then((module) => ({ default: module.NoteComposerDialog }))
  ),
  { ssr: false }
);

const NoteEditorDialog = dynamic(
  tolerateChunkFailure('note editor', () =>
    import('./note-editor-dialog').then((module) => ({ default: module.NoteEditorDialog }))
  ),
  { ssr: false }
);

function NotesSkeleton() {
  return (
    <div
      className="h-96 animate-pulse rounded-3xl border border-border/40 bg-muted/30"
      data-local-store-skeleton="true"
      aria-busy="true"
      aria-label="جاري فتح التَّخزين المحلِّي"
    />
  );
}

export function NotesPageClient({ embedded = false }: { embedded?: boolean } = {}) {
  return (
    <>
      <header className="mb-8 text-center">
        <SectionTitle as="h1" dataVisual="notes-title">
          <SectionTitleHighlight>الملاحظات</SectionTitleHighlight>
        </SectionTitle>
      </header>

      <Suspense fallback={<NotesSkeleton />}>
        <NotesContent embedded={embedded} />
      </Suspense>
    </>
  );
}

function NotesContent({ embedded }: { embedded: boolean }) {
  const {
    ready,
    painted,
    online,
    store,
    notes,
    syncing,
    pending,
    failed,
    lastError,
    lastFailedType,
    retry,
    refreshError,
    retryRefresh,
  } = useNotes();
  const searchParams = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const initialised = useRef(false);
  // The composer is opened by state, not by a Radix trigger. Its dialog returns
  // focus to this button on close (WCAG 2.4.3, #1647).
  const composerOpenerRef = useRef<HTMLButtonElement>(null);

  // The open note is view state in the URL, read once on arrival: a shared link
  // or a reload opens the same note without making the shell dynamic.
  useEffect(() => {
    if (initialised.current) return;
    initialised.current = true;
    setSelectedId(searchParams.get('note'));
  }, [searchParams]);

  const select = useCallback(
    (id: string | null) => {
      setSelectedId(id);
      if (typeof window === 'undefined') return;
      // The open note is view state in the address (ADR-0110), so a reload, a
      // shared link and a back step all reopen the same note. The homepage host
      // keeps the address on the door and names the note beside the tab
      // (ADR-0168): `/?tab=/notes&note=<id>`, never a visit to `/notes`, which is
      // a redirect now.
      const note = id ? `note=${encodeURIComponent(id)}` : '';
      const url = embedded
        ? `/?tab=/notes${note ? `&${note}` : ''}`
        : `/notes${note ? `?${note}` : ''}`;
      // `replaceState` rather than the router: the document is a static shell, so a
      // navigation would ask the network for a page it already has — and fail
      // offline, which is the one state this surface is built for.
      window.history.replaceState(window.history.state, '', url);
    },
    [embedded]
  );

  const handleCreate = useCallback(
    async (input: { body: string }) => {
      if (!store) return;
      try {
        const note = await store.createNote(input);
        setQuery('');
        select(note.id);
      } catch (error) {
        // The composer keeps the draft open; the plan refusal (or any other
        // failure) is named here rather than swallowed.
        showActionError(error, 'تعذّر إنشاء الملاحظة');
        throw error;
      }
    },
    [select, store]
  );

  const handleDeleted = useCallback(
    (note: Note) => {
      if (!store) return;
      const deletedName = noteName(note.body) || 'ملاحظة بلا نصّ';
      select(null);
      toast(`حُذفت «${deletedName}»`, {
        duration: 8000,
        action: {
          label: 'تراجع',
          onClick: () => {
            void store.restoreNote(note.id).then((restored) => {
              if (restored) select(note.id);
            });
          },
        },
      });
    },
    [select, store]
  );

  const filtered = useMemo(() => {
    const needle = normalizeForSearch(query.trim());
    if (needle === '') return notes;
    return notes.filter((note) => noteSearchText(note).includes(needle));
  }, [notes, query]);

  const selected = useMemo(
    () => (selectedId ? (notes.find((note) => note.id === selectedId) ?? null) : null),
    [notes, selectedId]
  );

  // The list registers itself, and the open editor registers the note it has in
  // hand. Its body is handed over as a candidate and the surface's allowlist
  // refuses it: an unsent draft is invisible by decision (ADR-0181, #1420).
  useScreenScope(notesScreenScope());
  useScreenScope(notesEditorScope(selected));

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4" data-notes-ready={ready ? 'true' : 'false'}>
      <div className="flex items-center justify-end">
        <SyncStatusPill
          status={{
            syncing,
            pending,
            failed,
            online,
            retry,
            lastError,
            lastFailedType,
            refreshError,
            retryRefresh,
          }}
        />
      </div>

      {!painted ? (
        <NotesSkeleton />
      ) : (
        <NotesList
          notes={filtered}
          selectedId={selectedId}
          query={query}
          onSelect={select}
          onQueryChange={setQuery}
          hideEmpty={refreshError !== null && notes.length === 0}
        />
      )}

      {ready && store && (
        <FabButton
          ref={composerOpenerRef}
          id="btn-new-note"
          label="ملاحظة جديدة"
          onClick={() => setComposerOpen(true)}
        >
          <FilePlus2 className="size-6 transition-transform duration-200 ease-out group-hover:scale-110 group-hover:-rotate-6" />
        </FabButton>
      )}

      <NoteComposerDialog
        open={composerOpen}
        onOpenChange={setComposerOpen}
        onCreate={handleCreate}
        returnFocusTo={composerOpenerRef}
      />

      <NoteEditorDialog
        note={selected}
        store={store}
        onClose={() => select(null)}
        onDeleted={handleDeleted}
      />
    </div>
  );
}
