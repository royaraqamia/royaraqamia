import { Loader2 } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';

/**
 * The saving spinner, drawn with the site's `Loader2` glyph.
 *
 * It is one component so the glyph, the spin and the default size travel
 * together. It also keeps a web-only dialog out of its host surface's lucide
 * import list: a ported surface is measured by the glyphs its reference
 * imports (ADR-0100, ADR-0103), and the chat thread's native twin draws no
 * spinner for a dialog it does not have.
 */
export function Spinner({ className }: { className?: string }) {
  return <Loader2 aria-hidden="true" className={cn('size-4 animate-spin shrink-0', className)} />;
}
