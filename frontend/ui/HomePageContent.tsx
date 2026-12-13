'use client';

import { useEffect, useState } from 'react';

import {
  readHomeTab,
  readRequestedHomeTab,
  writeHomeTab,
} from '@/frontend/shared/home-services-local';
import { replaceSearch } from '@/frontend/shared/replace-search';
import { SITE_NAME, siteTitle } from '@/frontend/shared/metadata';
import { useHomeServices } from '@/frontend/state/home-services-provider';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { SERVICES_BY_ROUTE } from '@/frontend/ui/navbar/services-link';
import { homeTabHref, type HomeServiceKey } from '@/shared/contracts/home-services-catalog';

import { HomeAppSurface } from './home/HomeAppSurface';
import { HomeEmptyState } from './home/HomeEmptyState';
import { HomeTabStrip } from './home/HomeTabStrip';
import { homeWarmth } from './home/home-warmth';
import { warmSelectedStore } from './home/home-store-warmth';
import { ShellUpdateBridgeBanner } from './home/shell-update-bridge-banner';

/**
 * The door's address as the query `replaceSearch` writes: `?tab=/quran`.
 *
 * `homeTabHref` is the one spelling of the address (ADR-0156); the native
 * History API keeps the path the member is already on and takes only the query.
 */
function tabQuery(key: HomeServiceKey): string {
  return homeTabHref(key).slice(1);
}

/**
 * The homepage door (ADR-0146): the member's apps as a strip, or the empty
 * state that adds the first one.
 *
 * A tab is a selection, and its address is `/?tab=/<app>` (ADR-0156): the
 * selected app is drawn under the strip, `/` stays the page, and the query is
 * what a bookmark, a shared link, a push notification and a retired app route
 * hand to the door. A selection rewrites the query through the native History
 * API (`replaceSearch`) rather than a router navigation: the document is the
 * same one, and routing to it would fetch it again and remount the surface the
 * member is looking at (ADR-0156, amended). The write keeps the entry the
 * member is on, so Back leaves the door instead of walking the tabs, and the
 * address always names the tab on screen. The choice is also remembered on the
 * device, which is what a plain `/` paints; an app removed from the strip falls
 * back to the first one left.
 *
 * An address that names an app the strip does not hold still draws that app,
 * without adding a tab for it: the shortener is a public tool, and a guest with
 * no apps who follows a LinkSnap link must land on the shortener rather than on
 * the "add your first app" screen.
 *
 * The read settles in the browser — an account set, a guest's device list, or
 * the union of both — so the server document stays identical for every visitor
 * and the page keeps its shared cache (ADR-0031). The skeleton is what stops the
 * empty state flashing for a member who already has apps.
 */
export function HomePageContent() {
  const { order, status, reorder } = useHomeServices();
  const { identity } = useLocalIdentity();
  const [chosen, setChosen] = useState<HomeServiceKey | null>(null);
  const [mounted, setMounted] = useState<readonly HomeServiceKey[]>([]);

  const requested = readRequestedHomeTab();
  const remembered = readHomeTab();
  // A tab the member just picked wins over the address until the next render;
  // the address wins over the remembered preference.
  const addressed =
    requested ?? (remembered && order.includes(remembered) ? remembered : (order[0] ?? null));
  const selected = chosen ?? addressed;
  const selectedLabel = selected ? SERVICES_BY_ROUTE.get(selected)?.label : undefined;

  // The door is one shared document (ADR-0031, #1932): the server's title is the
  // site name, so the tab the browser settles on names the document itself, from
  // the same entry its pill is drawn from. `/` with no apps, and the empty state,
  // keep the site's name. A route that renders its own metadata has already
  // replaced the title when the cleanup runs, so only a title still ours is put
  // back — the door never overwrites the page it left for.
  useEffect(() => {
    const title = selectedLabel ? siteTitle(selectedLabel) : SITE_NAME;
    document.title = title;
    return () => {
      if (document.title === title) document.title = SITE_NAME;
    };
  }, [selectedLabel]);

  // The address is the stronger statement, and a reload after the redirect that
  // brought the member here has to keep landing on that tab. An address naming
  // an app this build does not have is corrected to the tab actually drawn.
  //
  // `replaceSearch` writes the query with the native History API: the tab is a
  // view of the door, and routing to it would fetch the same document again and
  // remount the surface the member is looking at (ADR-0156, amended).
  useEffect(() => {
    if (chosen || !selected) return;

    const raw = new URLSearchParams(window.location.search).get('tab');
    if (raw && requested !== selected) {
      replaceSearch(tabQuery(selected));
      return;
    }
    if (requested === selected) writeHomeTab(selected);
  }, [chosen, selected, requested]);

  // A bare `/` is about to draw the remembered tab. Its chunk starts here,
  // before the strip's read answers, because the account read is a round trip
  // the surface would otherwise sit behind (ADR-0251).
  useEffect(() => {
    const last = readHomeTab();
    if (last) homeWarmth.warmTab(last);
  }, []);

  // The selected tab's Local Store opens while its chunk is still arriving: the
  // store's open is two thirds of the wait between the document's first frame
  // and the rows, and the door knows which tab it will draw before the surface
  // mounts (#1639, ADR-0275).
  useEffect(() => {
    if (status === 'loading' || !selected) return;
    warmSelectedStore(selected, identity);
  }, [identity, selected, status]);

  // The chunks the strip is most likely to need next: the tabs beside the one
  // on screen, then the idle budget belongs to the assistant. `warmTabs` is
  // serial and deduplicated, so tapping through the strip converges on a warm
  // door one neighbour at a time instead of warming all nine up front.
  useEffect(() => {
    if (status === 'loading') return;
    if (!selected) {
      homeWarmth.warmTabs([]);
      return;
    }

    const at = order.indexOf(selected);
    const nearby =
      at < 0
        ? []
        : [order[at - 1], order[at + 1]].filter((key): key is HomeServiceKey => key !== undefined);
    homeWarmth.warmTabs(nearby);
  }, [order, selected, status]);

  // Every tab the member has drawn stays mounted for the life of the door. The
  // app's own state (a note being read, a search, a day's dashboard) is what a
  // returning tab is worth, and a chunk that already parsed should never be
  // paid for twice (ADR-0251). Hidden tabs are `inert` and `hidden`, so they
  // leave the accessibility tree and the tab order while they wait.
  useEffect(() => {
    if (!selected) return;
    setMounted((current) => (current.includes(selected) ? current : [...current, selected]));
  }, [selected]);

  const live: readonly HomeServiceKey[] =
    selected && !mounted.includes(selected) ? [...mounted, selected] : mounted;

  const select = (key: HomeServiceKey) => {
    setChosen(key);
    writeHomeTab(key);
    replaceSearch(tabQuery(key));
    // The surface under the strip starts at its top: a reader who was deep in
    // the previous app should not land in the middle of the next one.
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <main id="main-content">
      <ShellUpdateBridgeBanner />
      {status === 'loading' ? (
        <HomeSkeleton />
      ) : selected ? (
        <>
          <HomeTabStrip selected={selected} onSelect={select} onReorder={reorder} />
          {live.map((key) => (
            <div
              key={key}
              data-home-surface={key}
              hidden={key !== selected}
              inert={key !== selected}
            >
              <HomeAppSurface tab={key} />
            </div>
          ))}
        </>
      ) : (
        <HomeEmptyState />
      )}
    </main>
  );
}

function HomeSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="جاري تحميل تطبيقاتك"
      className="mx-auto w-full max-w-7xl px-4 pt-6 sm:px-6 lg:px-8"
    >
      <div className="flex gap-2.5 py-2">
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            className="h-11 w-32 animate-pulse rounded-full border border-border bg-muted/70"
          />
        ))}
      </div>
    </div>
  );
}
