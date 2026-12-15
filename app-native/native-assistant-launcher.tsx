'use client';

import { usePathname, useRouter } from 'next/navigation';

import { useSession } from '@/frontend/state/session-provider';
import { ASSISTANT_LAUNCHER_COPY } from '@/frontend/ui/assistant/assistant-launcher-copy';
import { assistantNameIn } from '@/frontend/ui/assistant/assistant-name';
import { AssistantOrb } from '@/frontend/ui/assistant/assistant-orb';

/**
 * The assistant's door in the app target.
 *
 * It is the same control as the site's `AssistantLauncher` (#2504, ADR-0143),
 * but opening it is the full-screen bundled `/chats/new` document instead of
 * the web's lazily imported floating panel. Pulling the panel's dynamic chunk
 * into every document would duplicate its ~600 KB JS and 68 KB CSS 44 times
 * across the bundle; the document already exists and draws the same
 * conversation from the same contracts.
 */
const HIDDEN_PREFIXES = ['/auth', '/chats'] as const;

function isHidden(pathname: string): boolean {
  return HIDDEN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function NativeAssistantLauncher() {
  const pathname = usePathname();
  const router = useRouter();
  const { assistantName } = useSession();

  if (isHidden(pathname)) return null;

  return (
    <button
      type="button"
      data-assistant-launcher
      data-visual="assistant-launcher"
      aria-label={assistantNameIn(ASSISTANT_LAUNCHER_COPY.navLabel, assistantName)}
      onClick={() => router.push('/chats/new')}
      className="group fixed bottom-[var(--roy-assistant-bottom)] z-50 inline-flex items-center justify-center gap-2.5 rounded-full border border-border bg-card font-sans text-foreground transition-[transform,box-shadow,border-color] duration-300 hover:-translate-y-0.5 hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95 max-sm:start-4 max-sm:p-0 sm:start-5 sm:h-14 sm:ps-1.5 sm:pe-5 print:hidden"
    >
      <AssistantOrb className="shrink-0 max-sm:size-14 sm:size-11" />
      <span className="max-sm:hidden pe-1 text-[13px] font-bold leading-none sm:inline">
        {assistantNameIn(ASSISTANT_LAUNCHER_COPY.label, assistantName)}
      </span>
    </button>
  );
}
