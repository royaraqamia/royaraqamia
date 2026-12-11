'use client';

import type { ReactNode, RefObject } from 'react';

import { cn } from '@/frontend/shared/cn';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/frontend/ui/primitives/dialog';
import { DialogActions } from '@/frontend/ui/shared/dialog-actions';
import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';

/** The one action a composer promises: the same button, in the same place, every time. */
export interface ComposerPrimaryAction {
  label: string;
  onClick: () => void;
  isLoading?: boolean;
  disabled?: boolean;
}

interface ComposerSheetProps {
  open: boolean;
  /** Closing is the page's state; the sheet never owns it. */
  onClose: () => void;
  title: ReactNode;
  /** True while a save is in flight: the ways out wait for it. */
  busy?: boolean;
  /** The form's fields. It owns the scroll on a phone, not the sheet. */
  children: ReactNode;
  /** The line under the fields — a counter, a save state, a draft note. */
  status?: ReactNode;
  /** Actions between the primary and the cancel (publish now, import, revoke). */
  secondary?: ReactNode;
  cancelLabel?: string;
  /** The note editor saves itself and only offers "تمّ". */
  hideCancel?: boolean;
  primary: ComposerPrimaryAction;
  /** An action pinned opposite the close control (a record's own menu). */
  headerAction?: ReactNode;
  /** The button that opened the sheet, for focus restoration after the guard drop. */
  returnFocusTo?: RefObject<HTMLButtonElement | null>;
  /** An accessible name when the sheet's own title is not the whole story. */
  ariaLabel?: string;
  bodyClassName?: string;
  dataVisual?: string;
}

/**
 * The composer shell every create/edit dialogue wears (ADR-0265).
 *
 * The post composer, the notes composer and editor, the deck and card
 * composers and the share sheet share this one frame: a centered title, the
 * fields, the status line and one footer whose primary, secondary and cancel
 * actions keep the same order and the same placement on every width.
 *
 * Wiring the close here is the second half of why it exists. A controlled
 * dialog answers Radix's close request by calling `onOpenChange`, and a sheet
 * that returns the new value instead of moving the page's state leaves its X,
 * Escape and the Android back press doing nothing — which is exactly how the
 * card, deck and share dialogues broke. No composer can repeat that now.
 */
export function ComposerSheet({
  open,
  onClose,
  title,
  busy = false,
  children,
  status,
  secondary,
  cancelLabel = 'إلغاء',
  hideCancel = false,
  primary,
  headerAction,
  returnFocusTo,
  ariaLabel,
  bodyClassName,
  dataVisual,
}: ComposerSheetProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent
        phone="sheet"
        returnFocusTo={returnFocusTo}
        aria-describedby={undefined}
        aria-label={ariaLabel}
      >
        <DialogHeader>
          <DialogTitle className="text-center">{title}</DialogTitle>
        </DialogHeader>

        {headerAction}

        <div
          data-visual={dataVisual}
          className={cn(
            'min-w-0 space-y-4 max-sm:flex max-sm:min-h-0 max-sm:flex-1 max-sm:flex-col',
            bodyClassName
          )}
        >
          {children}
        </div>

        {status}

        <DialogActions
          onCancel={onClose}
          cancelLabel={cancelLabel}
          hideCancel={hideCancel}
          secondary={secondary}
        >
          <HeroCtaButton
            type="button"
            isLoading={primary.isLoading}
            disabled={primary.disabled}
            onClick={primary.onClick}
            className="max-sm:w-full sm:w-auto"
          >
            {primary.label}
          </HeroCtaButton>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
