'use client';

import { AppProviders } from '../../app-providers';
import { AssistantHomeView } from '@/frontend/ui/assistant/assistant-home-view';

/** `/assistant`: the member's assistant home (#2507). */
export function AssistantDocument() {
  return (
    <AppProviders>
      <div className="flex min-h-[var(--roy-page-height)] flex-col bg-background text-foreground">
        <main id="main-content" className="flex-1 pt-6">
          <div className="mx-auto w-full max-w-4xl px-4 pb-16">
            <AssistantHomeView />
          </div>
        </main>
      </div>
    </AppProviders>
  );
}
