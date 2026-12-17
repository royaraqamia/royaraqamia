import { AvatarImage } from '@/frontend/ui/shared/avatar-image';
import { cn } from '@/frontend/shared/cn';
import { PresenceDot } from '@/frontend/ui/shared/presence-dot';

/**
 * A specialist's deterministic face (ADR-0232, ADR-0234 decision 5).
 *
 * The catalogue's `markVariant` is 1-12; it selects one of twelve fixed tint
 * pairs, so the same specialist is the same colour on every device without an
 * upload. The glyph is the first letter of the Arabic name — the app's initial
 * avatar, not a second illustration language — and the name is always adjacent,
 * so the mark itself is decorative.
 *
 * A member's uploaded face wins where one exists; this is the fallback the list
 * and the hub draw for a type with none. A specialist is always available, so
 * its mark carries the one presence dot (ADR 0262) with the wording the
 * member's assistant voice chose.
 */
const MARK_TONES = [
  'from-rose-500/90 to-orange-500/90',
  'from-amber-500/90 to-lime-500/90',
  'from-emerald-500/90 to-teal-500/90',
  'from-cyan-500/90 to-sky-500/90',
  'from-blue-500/90 to-indigo-500/90',
  'from-violet-500/90 to-purple-500/90',
  'from-fuchsia-500/90 to-pink-500/90',
  'from-pink-500/90 to-rose-500/90',
  'from-slate-500/90 to-zinc-600/90',
  'from-teal-500/90 to-emerald-600/90',
  'from-orange-500/90 to-amber-600/90',
  'from-indigo-500/90 to-blue-600/90',
] as const;

export function SpecialistMark({
  variant,
  name,
  className,
  glyphClassName,
  avatarUrl,
  online = false,
  onlineLabel,
  presenceSide,
}: {
  /** The catalogue's 1-12 mark; out-of-range falls back to the first tint. */
  variant: number;
  /** The Arabic name the glyph is taken from; never rendered as text. */
  name: string;
  className?: string;
  glyphClassName?: string;
  /** The member's uploaded face; the deterministic glyph is the fallback. */
  avatarUrl?: string | null;
  /** Always on for a specialist (ADR 0262); the state in words for a screen reader. */
  online?: boolean;
  onlineLabel?: string;
  /** The editable cards move the dot away from their camera badge. */
  presenceSide?: 'start' | 'end';
}) {
  const tone = MARK_TONES[Math.min(Math.max(Math.trunc(variant), 1), 12) - 1] ?? MARK_TONES[0];
  const glyph = name.trim().charAt(0);

  return (
    <span className={cn('relative inline-flex shrink-0 size-9', className)}>
      <span
        aria-hidden="true"
        className={cn(
          'relative inline-flex size-full items-center justify-center overflow-hidden rounded-full bg-linear-to-br text-sm font-bold text-white shadow-sm',
          tone
        )}
      >
        <span className={glyphClassName}>{glyph}</span>
        <AvatarImage
          src={avatarUrl}
          alt=""
          width={36}
          height={36}
          sizes="36px"
          unoptimized
          className="rounded-full object-cover"
          fallback={null}
        />
      </span>
      {online ? <PresenceDot label={onlineLabel} side={presenceSide} /> : null}
    </span>
  );
}
