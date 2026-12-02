/**
 * A plus drawn inline, not through the shared lucide set.
 *
 * The two assistant headers are ported pairs: adding a new lucide import there
 * would demand a Kotlin vector and an Android change. The mark is a plain
 * two-stroke shape, so inline SVG keeps the web-only change web-only.
 */
export function PlusIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      className={className}
    >
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </svg>
  );
}
