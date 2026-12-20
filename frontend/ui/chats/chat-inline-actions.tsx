'use client';

import {
  CircleAlert,
  Download,
  Forward,
  ImageOff,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  RefreshCw,
} from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/frontend/ui/primitives/dropdown-menu';

/** Words the inline attachment/generated-media cards share (no native port yet). */
export const CHAT_INLINE_COPY = {
  moreActions: 'إجراءات الملف',
  save: 'حفظ',
  forward: 'إرسال إلى محادثة',
  jump: 'الانتقال إلى الرسالة',
  uploading: 'جاري الإرسال',
  uploadFailed: 'تعذّر الإرسال',
  downloadFailed: 'تعذّر تجهيز الملف',
  loading: 'جاري التحميل',
  imageFailed: 'تعذّر تحميل الصورة',
  videoFailed: 'تعذّر تحميل الفيديو',
  retry: 'إعادة المحاولة',
} as const;

export type InlineTransferState = 'uploading' | 'failed';

/**
 * The one context menu every inline card carries: forward, save and
 * jump-to-message, with the same labels and ordering on images, video, audio,
 * files and generated media alike.
 */
export function ChatInlineMenu({
  onSave,
  onForward,
  onJump,
  tone = 'default',
  label,
  className,
}: {
  onSave?: () => void;
  onForward?: () => void;
  onJump?: () => void;
  tone?: 'default' | 'overlay';
  /** The file's name, so the trigger's accessible name identifies the card. */
  label?: string;
  className?: string;
}) {
  if (!onSave && !onForward && !onJump) return null;
  const triggerLabel = [CHAT_INLINE_COPY.moreActions, label?.trim()].filter(Boolean).join(' ');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          aria-label={triggerLabel}
          title={triggerLabel}
          className={cn(
            'grid size-7 place-items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
            tone === 'overlay'
              ? 'bg-black/65 text-white hover:bg-black/80'
              : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            className
          )}
        >
          <MoreHorizontal size={15} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {onForward ? (
          <DropdownMenuItem onSelect={() => onForward()}>
            <Forward aria-hidden="true" />
            {CHAT_INLINE_COPY.forward}
          </DropdownMenuItem>
        ) : null}
        {onSave ? (
          <DropdownMenuItem onSelect={() => onSave()}>
            <Download aria-hidden="true" />
            {CHAT_INLINE_COPY.save}
          </DropdownMenuItem>
        ) : null}
        {onJump ? (
          <DropdownMenuItem onSelect={() => onJump()}>
            <MessageSquare aria-hidden="true" />
            {CHAT_INLINE_COPY.jump}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A row's own transfer state: the queued line's upload spinner, or the failed
 * row's inline retry. It sits over image/video tiles and inside audio/file
 * cards so a member never has to look at the message footer to learn a file
 * is still on its way.
 */
export function MediaTransferOverlay({
  state,
  onRetry,
  className,
}: {
  state?: InlineTransferState;
  onRetry?: () => void;
  className?: string;
}) {
  if (!state) return null;
  if (state === 'uploading') {
    return (
      <span
        role="status"
        className={cn(
          'pointer-events-none inline-flex items-center gap-1 rounded-full border border-border/60 bg-background/90 px-2 py-0.5 text-[10px] text-foreground shadow-sm',
          className
        )}
      >
        <Loader2 size={11} className="animate-spin" aria-hidden="true" />
        {CHAT_INLINE_COPY.uploading}
      </span>
    );
  }
  return (
    <span
      role="alert"
      className={cn(
        'inline-flex items-center gap-1 rounded-full border border-destructive/40 bg-background/95 px-2 py-0.5 text-[10px] text-destructive shadow-sm',
        className
      )}
    >
      <CircleAlert size={11} aria-hidden="true" />
      {CHAT_INLINE_COPY.uploadFailed}
      {onRetry ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onRetry();
          }}
          aria-label={CHAT_INLINE_COPY.retry}
          className="rounded font-bold underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {CHAT_INLINE_COPY.retry}
        </button>
      ) : null}
    </span>
  );
}

/** The same failed-image face every inline picture falls back to. */
export function MediaImageFallback({
  onRetry,
  label = CHAT_INLINE_COPY.imageFailed,
  className,
}: {
  onRetry?: () => void;
  label?: string;
  className?: string;
}) {
  return (
    <span
      role="status"
      className={cn(
        'flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-lg border border-border/50 bg-muted/40 p-3 text-center text-[11px] text-muted-foreground',
        className
      )}
    >
      <ImageOff size={18} aria-hidden="true" />
      <span>{label}</span>
      {onRetry ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onRetry();
          }}
          className="inline-flex items-center gap-1 rounded-full border border-border/60 px-2.5 py-1 text-[10px] text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <RefreshCw size={11} aria-hidden="true" />
          {CHAT_INLINE_COPY.retry}
        </button>
      ) : null}
    </span>
  );
}

/** A small loading pill an inline media card shows while bytes resolve. */
export function MediaLoadingPill({
  label = CHAT_INLINE_COPY.loading,
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <span
      role="status"
      className={cn(
        'pointer-events-none inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-1 text-[10px] text-white',
        className
      )}
    >
      <Loader2 size={11} className="animate-spin" aria-hidden="true" />
      {label}
    </span>
  );
}
