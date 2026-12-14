'use client';

import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

import { AppProviders } from '../../app-providers';
import { McpMarketplaceView } from '@/frontend/ui/mcp/marketplace-view';
import { appsTab } from '@/shared/contracts/mcp-marketplace';

/**
 * `/mcp/apps` (#2507): the marketplace page. The tab, the connect outcome and
 * the old callback's redirect are read from the address the way the server
 * page reads them; the guards and reads live in the view.
 */
export function McpAppsDocument() {
  return (
    <AppProviders>
      <div className="relative flex min-h-[var(--roy-page-height)] flex-col bg-background font-sans text-foreground antialiased selection:bg-primary/20 selection:text-primary">
        <main id="main-content" dir="rtl" className="flex-1 pt-6 pb-28 md:pb-32">
          <McpAppsMarketplace />
        </main>
      </div>
    </AppProviders>
  );
}

function McpAppsMarketplace() {
  const search = useSearchParams();
  const router = useRouter();
  const connect = search.get('connect') ?? null;
  const id = search.get('id');
  const redirecting = connect === 'done' && Boolean(id);

  useEffect(() => {
    if (redirecting && id) {
      router.replace(`/mcp/apps/${encodeURIComponent(id)}?connect=done`);
    }
  }, [redirecting, id, router]);

  if (redirecting) return null;

  return <McpMarketplaceView tab={appsTab(search.get('tab'))} connect={connect} />;
}
