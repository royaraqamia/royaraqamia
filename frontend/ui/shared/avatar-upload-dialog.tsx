'use client';

import { useRef, useState, type ReactNode } from 'react';
import Image from 'next/image';
import { Loader2, Trash2, User } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import { Button } from '@/frontend/ui/primitives/button';
import { Dialog, DialogContent, DialogTitle } from '@/frontend/ui/primitives/dialog';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import { DialogActions } from '@/frontend/ui/shared/dialog-actions';
import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';
import { AVATAR_ALLOWED_MIME_TYPES } from '@/shared/contracts/users-constants';

const dialogClassName =
  'sm:max-w-md w-[calc(100%-2rem)] mx-auto p-6 sm:p-8 rounded-2xl sm:rounded-3xl border border-border/80 bg-background shadow-2xl';

/**
 * One avatar dialog for the account card and the assistant cards.
 *
 * The design, the file input and the remove confirmation live here; the caller
 * owns the write (a different endpoint for a profile and for each assistant
 * key) and the labels (one generated copy module per product). This keeps the
 * account and assistant dialogs identical without sharing a mutation.
 */
export interface AvatarUploadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  avatarUrl: string | null;
  uploading: boolean;
  removing: boolean;
  onUpload: (file: File) => void;
  onRemove: () => void;
  /** A read failure shown inside the dialog; the write buttons still work. */
  error?: string | null;
  /** A screen-reader hint naming the add/edit state of the face. */
  hint?: string;
  /** The glyph behind the picture; the account uses its initial, an assistant its mark. */
  fallback?: ReactNode;
  labels: {
    title: string;
    limit: string;
    remove: string;
    uploading: string;
    removing: string;
    change: string;
    upload: string;
    removeMessage: string;
    confirm: string;
    cancel: string;
  };
}

export function AvatarUploadDialog({
  open,
  onOpenChange,
  name,
  avatarUrl,
  uploading,
  removing,
  onUpload,
  onRemove,
  error,
  hint,
  fallback,
  labels,
}: AvatarUploadDialogProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const showAvatar = Boolean(avatarUrl);

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setConfirmRemove(false);
          onOpenChange(next);
        }}
      >
        <DialogContent
          hideClose
          aria-describedby={undefined}
          className={cn(dialogClassName, 'gap-0')}
        >
          <DialogTitle className="sr-only">{labels.title}</DialogTitle>

          {error && (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          )}

          <div className="flex flex-col items-center gap-3 py-2">
            <span className="relative flex size-28 items-center justify-center overflow-hidden rounded-full border border-primary/20 bg-primary/10 text-3xl font-bold text-primary">
              {fallback ?? (name ? name.charAt(0).toUpperCase() : <User size={44} />)}
              {showAvatar && (
                <Image
                  src={avatarUrl!}
                  alt=""
                  width={112}
                  height={112}
                  unoptimized
                  className="absolute inset-0 size-full object-cover"
                />
              )}
              {uploading && (
                <span className="absolute inset-0 flex items-center justify-center bg-background/70">
                  <Loader2 className="size-6 animate-spin text-primary" aria-hidden="true" />
                </span>
              )}
            </span>
            <p className="text-xs text-muted-foreground">{labels.limit}</p>
            {hint && <p className="sr-only">{hint}</p>}
          </div>

          <DialogActions
            onCancel={() => onOpenChange(false)}
            cancelLabel={labels.cancel}
            secondary={
              showAvatar ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setConfirmRemove(true)}
                  disabled={removing || uploading}
                  className="h-13 w-full rounded-xl px-5 text-[14px] font-medium text-destructive hover:bg-destructive/10 hover:text-destructive transition-safe duration-300 sm:h-14 sm:w-auto"
                >
                  {removing ? (
                    <>
                      <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin" />
                      <span aria-live="polite">{labels.removing}</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="size-4" aria-hidden="true" />
                      <span>{labels.remove}</span>
                    </>
                  )}
                </Button>
              ) : undefined
            }
          >
            <HeroCtaButton
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading || removing}
              className="w-full sm:w-auto"
            >
              {uploading ? (
                <>
                  <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                  <span aria-live="polite">{labels.uploading}</span>
                </>
              ) : showAvatar ? (
                labels.change
              ) : (
                labels.upload
              )}
            </HeroCtaButton>
          </DialogActions>
        </DialogContent>
      </Dialog>

      <input
        ref={fileInputRef}
        type="file"
        accept={AVATAR_ALLOWED_MIME_TYPES.join(',')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) onUpload(file);
        }}
        className="hidden"
        aria-label={labels.title}
      />

      <ConfirmDialog
        open={confirmRemove}
        title={labels.remove}
        message={labels.removeMessage}
        confirmLabel={labels.confirm}
        cancelLabel={labels.cancel}
        variant="danger"
        isConfirming={removing}
        onConfirm={() => {
          setConfirmRemove(false);
          onRemove();
        }}
        onCancel={() => setConfirmRemove(false)}
      />
    </>
  );
}
