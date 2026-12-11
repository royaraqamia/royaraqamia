'use client';

import type { ReactNode } from 'react';
import { Camera, MapPin, Paperclip } from 'lucide-react';

import { Sheet, SheetContent, SheetTitle } from '@/frontend/ui/primitives/sheet';
import { cn } from '@/frontend/shared/cn';

/**
 * The paperclip's menu (ADR-0267): the three doors WhatsApp and Telegram put
 * behind the attachment button — the camera, the phone's own picker, and the
 * member's location. It is a bottom sheet on a phone and the same list on a
 * desktop, because the sheet primitive already is both.
 *
 * The words arrive as props: the composer's copy source is the one place a
 * string lives, and the reference component that owns that source renders it.
 */
export interface ChatAttachSheetLabels {
  title: string;
  camera: string;
  files: string;
  location: string;
}

const ROW =
  'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start text-sm font-medium text-foreground transition-safe hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary/40';

function RowIcon({ children }: { children: ReactNode }) {
  return (
    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
      {children}
    </span>
  );
}

export function ChatAttachSheet({
  open,
  onOpenChange,
  labels,
  onCamera,
  onFiles,
  onLocation,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  labels: ChatAttachSheetLabels;
  onCamera: () => void;
  onFiles: () => void;
  /** Absent on a surface with no thread to send a point to (the assistant). */
  onLocation?: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        hideClose
        className="pb-[calc(0.5rem+env(safe-area-inset-bottom))]"
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-border" aria-hidden />
        {/* The grabber is the sheet's visible header: a "إرفاق" title above three
            rows that say the same thing was one line of chrome too many. The
            title stays for the screen reader, which has no grabber to read. */}
        <SheetTitle className="sr-only">{labels.title}</SheetTitle>
        <div className="flex flex-col gap-1 px-2 pb-2">
          <button type="button" onClick={onCamera} className={cn(ROW)}>
            <RowIcon>
              <Camera size={18} aria-hidden />
            </RowIcon>
            {labels.camera}
          </button>
          <button type="button" onClick={onFiles} className={cn(ROW)}>
            <RowIcon>
              <Paperclip size={18} aria-hidden />
            </RowIcon>
            {labels.files}
          </button>
          {onLocation ? (
            <button type="button" onClick={onLocation} className={cn(ROW)}>
              <RowIcon>
                <MapPin size={18} aria-hidden />
              </RowIcon>
              {labels.location}
            </button>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
