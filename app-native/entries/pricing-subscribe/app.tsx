'use client';

import { AppProviders } from '../../app-providers';
import { PLAN_CATALOG_KEY, readPlanCatalog } from '../../plan-catalog';
import { getMySubscriptionRequests } from '@/frontend/api/subscriptions';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useSession } from '@/frontend/state/session-provider';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { GUEST_IDENTITY } from '@/frontend/shared/local-store/identity';
import { GeoCountryProvider } from '@/frontend/ui/shared/geo-country';
import { ReadFailureNotice, toReadFailure } from '@/frontend/ui/shared/read-failure';
import { READ_FAILURE_COPY } from '@/frontend/ui/shared/read-failure-copy';
import { SubscribeFlow } from '@/frontend/ui/subscriptions/subscribe-flow';
import {
  SubscribeGuestPanel,
  SubscribeOpenRequestPanel,
} from '@/frontend/ui/subscriptions/subscribe-panels';
import { SubscribePlanSummary } from '@/frontend/ui/subscriptions/subscribe-plan-summary';
import { planPriceLabel } from '@/frontend/ui/plans/pricing-view';
import type { PlanCatalog } from '@/shared/contracts/plans';
import type { SubscriptionRequest } from '@/shared/contracts/subscriptions';

/** `/pricing/subscribe`: the paid-plan request form in its three states (#2507). */
export function PricingSubscribeDocument() {
  return (
    <AppProviders>
      <GeoCountryProvider value={null}>
        <main id="main-content" dir="rtl" className="mx-auto max-w-2xl px-4 pt-6 pb-16 md:pb-24">
          <SubscribeScreen />
        </main>
      </GeoCountryProvider>
    </AppProviders>
  );
}

function isOpenRequest(request: SubscriptionRequest): boolean {
  return request.status === 'new' || request.status === 'contacted';
}

function SubscribeScreen() {
  const { user, isLoading: sessionLoading } = useSession();
  const { identity } = useLocalIdentity();
  const enabled = Boolean(user) && !sessionLoading;
  const requests = useCachedRead<SubscriptionRequest[]>({
    identity,
    key: 'account:subscription-requests',
    read: () => getMySubscriptionRequests(),
    enabled,
    sensitive: true,
    revalidateOn: ['mount', 'focus'],
  });
  const catalog = useCachedRead<PlanCatalog>({
    // The catalogue is public: share it across accounts instead of losing it
    // behind a newly signed-in partition offline.
    identity: GUEST_IDENTITY,
    key: PLAN_CATALOG_KEY,
    read: readPlanCatalog,
    enabled,
    revalidateOn: ['mount', 'focus'],
  });

  if (sessionLoading) return <SubscribeLoading />;
  if (!user) return <SubscribeGuestPanel />;

  const requestsVerified = requests.isFresh && !requests.isRefreshing;
  const catalogVerified = catalog.isFresh && !catalog.isRefreshing;

  // A cached open request is a read-only reference and paints what the device
  // knows; the form that submits a new paid-plan request waits for fresh
  // request and price answers (ADR-0268, #2409).
  const open = requests.data?.find(isOpenRequest);
  if (open) return <SubscribeOpenRequestPanel referenceCode={open.reference_code} />;

  if (requests.error && !requestsVerified) {
    return (
      <ReadFailureNotice
        failure={toReadFailure(requests.error, READ_FAILURE_COPY.title)}
        onRetry={() => void requests.refresh()}
      />
    );
  }
  if (!requestsVerified || requests.isLoading || requests.data === null) {
    return <SubscribeLoading />;
  }

  if (catalog.error && !catalogVerified) {
    return (
      <ReadFailureNotice
        failure={toReadFailure(catalog.error, READ_FAILURE_COPY.title)}
        onRetry={() => void catalog.refresh()}
      />
    );
  }
  if (!catalogVerified || catalog.isLoading || catalog.data === null) {
    return <SubscribeLoading />;
  }

  const price = planPriceLabel(catalog.data.settings.priceCents, catalog.data.settings.currency);

  return (
    <SubscribeFlow
      defaultName=""
      accountId={user.id}
      summary={<SubscribePlanSummary price={price} />}
    />
  );
}

function SubscribeLoading() {
  return (
    <div aria-busy="true" className="space-y-8">
      <div className="h-56 rounded-3xl border border-border/60 bg-muted/20 animate-pulse" />
      <div className="h-64 rounded-3xl border border-border/60 bg-muted/20 animate-pulse" />
    </div>
  );
}
