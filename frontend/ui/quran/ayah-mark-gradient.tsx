/**
 * One hero gradient, defined once per reader.
 *
 * A saved Ayah's mark is filled with it, and every mark on the page points at
 * this definition by id. It lives in its own file because both reading views
 * (the sura's cards and the printed page) draw marks.
 */
export function AyahMarkGradient() {
  return (
    <svg aria-hidden="true" focusable="false" className="absolute size-0">
      <defs>
        <linearGradient id="ayah-mark-gradient" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#9333ea" />
          <stop offset="50%" stopColor="#7c3aed" />
          <stop offset="100%" stopColor="#4f46e5" />
        </linearGradient>
      </defs>
    </svg>
  );
}
