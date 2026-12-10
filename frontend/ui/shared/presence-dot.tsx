import { cn } from '@/frontend/shared/cn';

/**
 * The app's one "here now" dot (ADR 0212, ADR 0262).
 *
 * The parent places it — it is always the bottom corner of a `relative` box, so
 * the member avatar, the specialist's mark and the assistant's orb draw the
 * same pixels. `label` is the state in words for assistive technology: a dot is
 * colour alone, which says nothing to a screen reader (WCAG 1.4.1). A surface
 * that already prints the state beside the mark may omit it.
 *
 * `side` exists for the editable cards: their camera badge owns the bottom-end
 * corner, so the dot moves to the other one rather than hiding under it.
 */
export function PresenceDot({
  label,
  side = 'end',
  className,
}: {
  label?: string;
  side?: 'start' | 'end';
  className?: string;
}) {
  return (
    <>
      <span
        aria-hidden="true"
        className={cn(
          'absolute bottom-0 size-2.5 rounded-full bg-emerald-500 ring-2 ring-background',
          side === 'start' ? 'start-0' : 'end-0',
          className
        )}
      />
      {label ? <span className="sr-only">{label}</span> : null}
    </>
  );
}
