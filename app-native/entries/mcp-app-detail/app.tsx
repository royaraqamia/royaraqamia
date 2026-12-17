'use client';
import '@/app/mcp/app.css';

import { useSearchParams } from 'next/navigation';

import { McpConnectionView } from '@/frontend/ui/mcp/connection-view';

function decodeId(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** `/mcp/apps/[id]`: one connection's permissions, tools and disconnect (#2507). */
export function McpConnectionDocument({ connectionId }: { connectionId: string }) {
  return (
    <div className="relative flex min-h-[var(--roy-page-height)] flex-col bg-background font-sans text-foreground antialiased selection:bg-primary/20 selection:text-primary">
      <main id="main-content" dir="rtl" className="flex-1 pt-6 pb-28 md:pb-32">
        <div className="cv-auto mx-auto max-w-3xl px-4">
          <McpConnectionScreen connectionId={decodeId(connectionId)} />
        </div>
      </main>
    </div>
  );
}

function McpConnectionScreen({ connectionId }: { connectionId: string }) {
  const search = useSearchParams();
  return (
    <McpConnectionView connectionId={connectionId} connected={search.get('connect') === 'done'} />
  );
}
