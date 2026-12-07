'use client';

import Link from 'next/link';
import { MessageCircle } from 'lucide-react';
import type { MouseEventHandler } from 'react';

import { cn } from '@/frontend/shared/cn';

/**
 * The «راسلني» door shared by the public profile and the assistant's hub.
 *
 * The profile draws it beside the follow button; the assistant draws it in the
 * hero slot where the + used to be. Both use this one borderless, backgroundless
 * button and the one generated label, so the two doors cannot drift (ADR-0098).
 * The caller decides the destination: a link for a signed-in member, a click
 * handler for a guest prompt or a draft.
 */
const CTA_CLASSES =
  'inline-flex h-11 items-center justify-center gap-1.5 rounded-full px-2 text-sm font-bold text-muted-foreground transition-safe duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

export function MessageCta({
  label,
  href,
  onClick,
  className,
  specialistKey,
}: {
  /** The generated «راسلني» string, read by both callers from one source. */
  label: string;
  href?: string;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  className?: string;
  /** Lets the hub restore focus to the door that opened a draft. */
  specialistKey?: string;
}) {
  const body = (
    <>
      <MessageCircle className="size-4 shrink-0" aria-hidden="true" />
      {label}
    </>
  );

  if (href) {
    return (
      <Link href={href} className={cn(CTA_CLASSES, className)}>
        {body}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      data-specialist-key={specialistKey}
      className={cn(CTA_CLASSES, className)}
    >
      {body}
    </button>
  );
}
