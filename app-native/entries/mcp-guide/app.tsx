'use client';

import { AppProviders } from '../../app-providers';
import { McpGuideSurface } from '@/frontend/ui/mcp/guide-surface';
import { getCanonicalOrigin } from '@/frontend/shared/constants';

/** `/mcp/guide`: the guide to connecting the site's MCP server (#2507). */
export function McpGuideDocument() {
  return (
    <AppProviders>
      <div className="relative min-h-[var(--roy-page-height)] bg-background text-foreground flex flex-col font-sans selection:bg-primary/20 selection:text-primary antialiased">
        <main id="main-content" className="flex-1 pt-6 pb-28 md:pb-32" dir="rtl">
          <McpGuideSurface serverUrl={`${getCanonicalOrigin()}/mcp`} />
        </main>
      </div>
    </AppProviders>
  );
}
