'use client';

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { XIcon } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import {
  useOverlayBack,
  useOverlayFocusReturn,
  whenGuardDropped,
} from '@/frontend/ui/primitives/overlay-back';
import { useKeyboardInset } from '@/frontend/ui/shared/keyboard-inset';

function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  // Android's back button closes the dialogue, the same way the close button
  // does — see `overlay-back.ts` for why the press needs a history entry to
  // land on.
  const [resolvedOpen, setOpen] = useOverlayBack({ open, defaultOpen, onOpenChange });
  // Every dialog inherits the focus contract: record the opener on the way in,
  // return to it once the close's history traversal is done (#1881).
  useOverlayFocusReturn(resolvedOpen);

  return (
    <DialogPrimitive.Root
      data-slot="dialog"
      {...props}
      open={resolvedOpen}
      onOpenChange={setOpen}
    />
  );
}

function DialogTrigger(props: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal(props: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose(props: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    data-slot="dialog-overlay"
    className={cn(
      'fixed inset-0 z-10000 bg-black/70 transition-opacity duration-300 ease-out',
      'data-[state=open]:animate-in data-[state=open]:fade-in-0',
      'data-[state=closed]:animate-out data-[state=closed]:fade-out-0',
      'will-change-[opacity] contain-strict',
      className
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    hideClose?: boolean;
    /**
     * The phone shape (ADR-0132).
     *
     * `card` — the default — floats above the page with a margin. `sheet` is the
     * whole screen, for a composer whose field *is* the screen (the community and
     * notes editors).
     *
     * It is a prop rather than a `className` the caller passes because the sheet
     * replaces properties this component already sets (`grid` → flex column,
     * `max-h-[calc(100dvh-3rem)]` → none, `rounded-3xl` → none, the width). Two
     * builds meet on a caller's className and document order decides between them,
     * which cannot be right for every element; compiled here, the sheet and the
     * defaults are one class list in one sheet, and the variants win by
     * Tailwind's own sort whatever the surface does with its own.
     */
    phone?: 'card' | 'sheet';
    /**
     * The element that opened a dialog when it is not `document.activeElement`
     * at open time (a state-driven dialog whose button never took focus). The
     * shared `Dialog` already records and restores the opener after the guard
     * drop (#1881); this is the explicit override for those callers, and it
     * waits for the same drop rather than racing the history traversal.
     */
    returnFocusTo?: React.RefObject<HTMLElement | null>;
  }
>(({ className, children, hideClose = false, phone = 'card', returnFocusTo, ...props }, ref) => {
  // The on-screen keyboard shortens a phone dialog; `app/global.css` reads what
  // this publishes. Measured from the surface rather than from the app root on
  // purpose: the baseline is the height the dialog opened at, before a field
  // took the focus and raised the keyboard.
  useKeyboardInset();

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={ref}
        role="dialog"
        aria-modal="true"
        data-slot="dialog-content"
        className={cn(
          'fixed z-10000 max-sm:grid sm:grid gap-5 p-6 text-foreground duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]',
          'border border-border/60 bg-background',
          'max-sm:rounded-3xl sm:rounded-2xl',
          'max-sm:max-h-[calc(100dvh_-_3rem)] sm:max-h-[calc(100dvh_-_3rem)] overflow-y-auto dialog-scrollbar',
          // Mobile-first positioning: Floating card on mobile -> Perfectly centered dialog on desktop
          // Centred with insets + auto margins, not `translate`: a surface stylesheet
          // that ships a base `translate-y-*` (the landing chunk does, via Navbar)
          // loads after this one and would win the `--tw-translate-y` cascade,
          // pinning the dialog's top edge to the middle of the screen.
          'max-sm:inset-x-0 max-sm:bottom-4 max-sm:w-[calc(100%-2rem)] sm:inset-x-0 sm:inset-y-0 sm:my-auto sm:h-fit sm:w-full sm:max-w-lg mx-auto',
          // Entrance & Exit Motion Animations
          'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
          'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
          'max-sm:data-[state=open]:slide-in-from-bottom-6 max-sm:data-[state=closed]:slide-out-to-bottom-6',
          'sm:data-[state=open]:slide-in-from-top-[48%]',
          'sm:data-[state=closed]:slide-out-to-top-[48%]',
          'will-change-[transform,opacity] contain-layout contain-style',
          phone === 'sheet' &&
            'dialog-phone-full dialog-scrollbar-touch-none max-sm:inset-0 max-sm:bottom-0 max-sm:flex max-sm:h-dvh max-sm:w-full max-sm:max-w-none max-sm:max-h-none max-sm:flex-col max-sm:overflow-hidden max-sm:rounded-none sm:max-w-xl sm:max-h-[calc(100dvh_-_2rem)]',
          className
        )}
        {...props}
        onCloseAutoFocus={(event) => {
          props.onCloseAutoFocus?.(event);
          if (event.defaultPrevented) return;
          const opener = returnFocusTo?.current;
          if (!opener) return;
          // Radix's own handler preventDefaults and focuses a trigger that does
          // not exist here. Preventing first keeps it from overriding ours.
          event.preventDefault();
          // The close leaves a guard entry behind; its traversal is what blurs
          // a focus restored here. Wait for the drop, the same seam a link that
          // dismisses and navigates uses, so this focus move is the last one.
          void whenGuardDropped().then(() => opener.focus());
        }}
      >
        {children}
        {!hideClose && (
          <DialogPrimitive.Close
            className="absolute top-4 end-4 rounded-full p-2 text-muted-foreground/80 opacity-80 ring-offset-background transition-[color,background-color,opacity,transform] duration-200 hover:bg-accent/80 hover:text-foreground hover:opacity-100 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
            aria-label="إغلاق"
          >
            <XIcon className="size-4" />
            <span className="sr-only">إغلاق</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
});
DialogContent.displayName = DialogPrimitive.Content.displayName;

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex flex-col space-y-1.5 max-sm:text-center sm:text-left pe-8', className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        'flex flex-col-reverse max-sm:gap-2 sm:flex-row sm:justify-end sm:gap-3 pt-2',
        className
      )}
      {...props}
    />
  );
}

/**
 * Scrollable body for dialogs with tall content.
 *
 * `DialogContent` is a CSS grid, and grid rows default to `min-height: auto` —
 * a long child then grows the row past the dialog's `max-h` instead of
 * scrolling. This element is a single shrinkable grid child (`min-h-0`) that
 * owns the scroll, so content caps at the dialog height. Place all dialog body
 * children inside it (including `sr-only` title/description, so they don't
 * create extra grid rows).
 */
function DialogScrollArea({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-scroll-area"
      className={cn('min-h-0 overflow-y-auto dialog-scrollbar', className)}
      {...props}
    />
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('text-xl font-bold leading-none tracking-tight text-foreground', className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-sm leading-relaxed text-muted-foreground', className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogTrigger,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogClose,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  DialogScrollArea,
};
