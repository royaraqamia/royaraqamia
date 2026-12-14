'use client';

import { AppProviders } from '../../app-providers';
import { PLAN_CATALOG_KEY, readPlanCatalog } from '../../plan-catalog';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { ReadFailureNotice, toReadFailure } from '@/frontend/ui/shared/read-failure';
import { READ_FAILURE_COPY } from '@/frontend/ui/shared/read-failure-copy';
import { PricingView } from '@/frontend/ui/plans/pricing-view';
import type { PlanCatalog } from '@/shared/contracts/plans';

/** `/pricing`: the public plan cards, from the device's copy of the catalogue (#2507). */
export function PricingDocument() {
  return (
    <AppProviders>
      <main id="main-content" dir="rtl" className="mx-auto max-w-4xl px-4 pt-6 pb-16 md:pb-24">
        <PricingScreen />
      </main>
    </AppProviders>
  );
}

function PricingScreen() {
  const { identity } = useLocalIdentity();
  const catalog = useCachedRead<PlanCatalog>({
    identity,
    key: PLAN_CATALOG_KEY,
    read: readPlanCatalog,
    revalidateOn: ['mount', 'focus'],
  });

  if (catalog.data) return <PricingView catalog={catalog.data} />;
  if (catalog.failed) {
    return (
      <div className="py-10">
        <ReadFailureNotice
          failure={toReadFailure(catalog.error, READ_FAILURE_COPY.title)}
          onRetry={() => void catalog.refresh()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-10 pb-6 sm:space-y-12" aria-busy="true">
      <div className="mx-auto h-9 w-40 rounded-lg bg-muted/60 animate-pulse" />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="h-64 rounded-3xl border border-border/60 bg-muted/20 animate-pulse" />
        <div className="h-64 rounded-3xl border border-border/60 bg-muted/20 animate-pulse" />
      </div>
    </div>
  );
}
