'use client';

import { useState, type RefObject } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { noteDraftKey } from '@/frontend/api/drafts/local-store';
import { useComposerDraft } from '@/frontend/state/use-composer-draft';
import { Label } from '@/frontend/ui/primitives/label';
import { ComposerSheet } from '@/frontend/ui/shared/composer-sheet';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import { DraftActionsMenu } from '@/frontend/ui/shared/draft-actions-menu';
import { NOTES_EDITOR_COPY } from './notes-editor-copy';
import { RichTextEditor } from './rich-editor';

interface NoteComposerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Creates the note from what the composer collected. */
  onCreate: (input: { body: string }) => Promise<unknown>;
  /** The button that opened the composer; focus returns here on close. */
  returnFocusTo?: RefObject<HTMLButtonElement | null>;
}

/**
 * The notes FAB's surface: the same Facebook-style composer the community FAB
 * opens, with the rich-text body as the only field. A note has no title — its
 * body is the whole record and its first line is what the list calls it
 * (ADR-0110), so there is nothing on this surface that is not the text.
 *
 * The unsent body is a device draft (ADR-0264): closing the composer keeps it,
 * reopening restores it, and only «تجاهل المسودّة» throws it away.
 */
export function NoteComposerDialog({
  open,
  onOpenChange,
  onCreate,
  returnFocusTo,
}: NoteComposerDialogProps) {
  const draft = useComposerDraft(noteDraftKey());
  const [pending, setPending] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const hasDraft = draft.ready && draft.value.trim() !== '';

  const handleSubmit = () => {
    if (draft.value.trim() === '') {
      toast.error('اكتب نصًّا للملاحظة');
      return;
    }

    setPending(true);
    void onCreate({ body: draft.value })
      .then(async () => {
        await draft.clear();
        onOpenChange(false);
      })
      .catch(() => {
        // The caller names the failure; the draft stays here so it is not lost.
      })
      .finally(() => setPending(false));
  };

  const discard = async () => {
    await draft.clear();
    setConfirmDiscard(false);
    onOpenChange(false);
  };

  return (
    <>
      <ComposerSheet
        open={open}
        onClose={() => onOpenChange(false)}
        busy={pending}
        title={NOTES_EDITOR_COPY.newNote}
        returnFocusTo={returnFocusTo}
        dataVisual="notes-composer"
        headerAction={
          hasDraft ? (
            <DraftActionsMenu
              label="خيارات الملاحظة"
              itemLabel="تجاهل المسودّة"
              onDiscard={() => setConfirmDiscard(true)}
            />
          ) : undefined
        }
        status={
          hasDraft ? (
            <p data-slot="composer-status" className="text-end text-[11px] text-muted-foreground">
              مسودّة محفوظة على هذا الجهاز.
            </p>
          ) : undefined
        }
        primary={{ label: 'إنشاء الملاحظة', onClick: handleSubmit, isLoading: pending }}
      >
        <div className="flex min-w-0 flex-col gap-1.5 max-sm:min-h-0 max-sm:flex-1">
          <Label htmlFor="composer-note-body">{NOTES_EDITOR_COPY.editorLabel}</Label>
          {draft.ready ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-input/80 bg-background/80">
              <RichTextEditor
                initialMarkdown={draft.value}
                onChange={draft.setValue}
                id="composer-note-body"
                placeholder={NOTES_EDITOR_COPY.newNoteHint}
                surfaceClassName="min-h-40 max-sm:min-h-0"
              />
            </div>
          ) : (
            <div className="min-h-40 animate-pulse rounded-xl bg-muted/20" aria-hidden="true" />
          )}
        </div>
      </ComposerSheet>

      <ConfirmDialog
        open={confirmDiscard}
        title="تجاهل المسودّة؟"
        message="ستُحذف الكلمات التي كتبتها في هذه المسودّة، ولا يمكن التراجع."
        confirmLabel="تجاهل المسودّة"
        cancelLabel="إلغاء"
        icon={Trash2}
        onConfirm={() => void discard()}
        onCancel={() => setConfirmDiscard(false)}
      />
    </>
  );
}
