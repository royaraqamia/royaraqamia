'use client';

import dynamic from 'next/dynamic';
import type { ComponentType, ReactNode } from 'react';

import { cn } from '@/frontend/shared/cn';
import { markSurfaceChunk } from '@/frontend/shared/perf-marks';
import { HomeMotionRoot } from '@/frontend/ui/home/HomeMotionRoot';
import type { HomeServiceKey } from '@/shared/contracts/home-services-catalog';

import { HOME_COPY } from './home-copy';
import { HOME_SURFACE_CHUNKS } from './home-surface-chunks';

/**
 * The app the strip selected, drawn under it (ADR-0151).
 *
 * Each surface is the same component its route renders, imported lazily so the
 * door ships the picker's weight and not eleven apps' code; the tab is a
 * selection, never a navigation, and `/` stays the address bar's answer. The
 * imports live in `home-surface-chunks.ts` so the boundary and the idle warm-up
 * (ADR-0251) cannot ask for different bytes.
 *
 * The three frames are the ones the routes already draw: the public tools own
 * their `max-w`, the local-first apps sit in the AppShell's band, and Quran and
 * Athkar bring their own container. The surface is content; the frame is here so
 * a route and its tab cannot drift apart by a padding class.
 */

const block = 'animate-pulse rounded-xl border border-border/40 bg-muted/20';

/** Rows of a shape a tab actually draws, instead of one fixed-height box. */
function SkeletonRows({ rows, height }: { rows: number; height: string }) {
  return (
    <div className="flex flex-col gap-3">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={block} style={{ height }} />
      ))}
    </div>
  );
}

/** The first screen of each tab, so its frame does not jump when the chunk lands. */
const SKELETON_SHAPES: Record<HomeServiceKey, ReactNode> = {
  '/news': (
    <>
      <div className={`${block} h-11 w-2/3`} />
      <SkeletonRows rows={3} height="10rem" />
    </>
  ),
  '/rates': <SkeletonRows rows={7} height="3.5rem" />,
  '/scan': (
    <>
      <div className={`${block} aspect-video w-full`} />
      <SkeletonRows rows={3} height="3.5rem" />
    </>
  ),
  '/quran': (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: 12 }, (_, index) => (
        <div key={index} className={`${block} h-20`} />
      ))}
    </div>
  ),
  '/athkar': <SkeletonRows rows={8} height="3.5rem" />,
  '/notes': <SkeletonRows rows={5} height="4rem" />,
  '/cards': (
    <>
      <div className={`${block} h-11 w-1/2`} />
      <SkeletonRows rows={4} height="5rem" />
    </>
  ),
  '/habitflow': (
    <>
      <div className={`${block} mb-4 h-12`} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className={`${block} h-28`} />
        ))}
      </div>
    </>
  ),
  '/spendtrack': (
    <>
      <div className={`${block} mb-4 h-12`} />
      <div className="grid grid-cols-2 gap-3">
        <div className={`${block} h-44`} />
        <div className={`${block} h-44`} />
      </div>
    </>
  ),
  '/linksnap': (
    <>
      <div className={`${block} h-48`} />
      <SkeletonRows rows={4} height="4rem" />
    </>
  ),
  '/calculator': (
    <>
      <div className={`${block} h-28 w-full`} />
      <div className="grid grid-cols-4 gap-2">
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} className={`${block} h-12`} />
        ))}
      </div>
    </>
  ),
};

function SurfaceSkeleton({ tab }: { tab: HomeServiceKey }) {
  return (
    <div
      aria-busy="true"
      aria-label={HOME_COPY.surfaceLoading}
      className="mx-auto flex w-full flex-col gap-3 px-4 pt-6"
    >
      {SKELETON_SHAPES[tab]}
    </div>
  );
}

const loadingFor = (tab: HomeServiceKey) => () => <SurfaceSkeleton tab={tab} />;

const NewsSurface = dynamic(
  () =>
    HOME_SURFACE_CHUNKS['/news']().then((module) => {
      markSurfaceChunk();
      return { default: module.NewsSurface };
    }),
  { loading: loadingFor('/news'), ssr: false }
);
const RatesSurface = dynamic(
  () =>
    HOME_SURFACE_CHUNKS['/rates']().then((module) => {
      markSurfaceChunk();
      return { default: module.RatesSurface };
    }),
  { loading: loadingFor('/rates'), ssr: false }
);
const ScanSurface = dynamic(
  () =>
    HOME_SURFACE_CHUNKS['/scan']().then((module) => {
      markSurfaceChunk();
      return { default: module.ScanSurface };
    }),
  { loading: loadingFor('/scan'), ssr: false }
);
const QuranSurface = dynamic(
  () =>
    HOME_SURFACE_CHUNKS['/quran']().then((module) => {
      markSurfaceChunk();
      return { default: module.QuranSurface };
    }),
  { loading: loadingFor('/quran'), ssr: false }
);
const AthkarSurface = dynamic(
  () =>
    HOME_SURFACE_CHUNKS['/athkar']().then((module) => {
      markSurfaceChunk();
      return { default: module.AthkarSurface };
    }),
  { loading: loadingFor('/athkar'), ssr: false }
);
const NotesSurface = dynamic(
  () =>
    HOME_SURFACE_CHUNKS['/notes']().then((module) => {
      markSurfaceChunk();
      return { default: module.NotesSurface };
    }),
  { loading: loadingFor('/notes'), ssr: false }
);
const FlashcardsSurface = dynamic(
  () =>
    HOME_SURFACE_CHUNKS['/cards']().then((module) => {
      markSurfaceChunk();
      return { default: module.FlashcardsSurface };
    }),
  { loading: loadingFor('/cards'), ssr: false }
);
const HabitflowSurface = dynamic(
  () =>
    HOME_SURFACE_CHUNKS['/habitflow']().then((module) => {
      markSurfaceChunk();
      return { default: module.HabitflowSurface };
    }),
  { loading: loadingFor('/habitflow'), ssr: false }
);
const SpendtrackSurface = dynamic(
  () =>
    HOME_SURFACE_CHUNKS['/spendtrack']().then((module) => {
      markSurfaceChunk();
      return { default: module.SpendtrackSurface };
    }),
  { loading: loadingFor('/spendtrack'), ssr: false }
);
const LinkSnapSurface = dynamic(
  () =>
    HOME_SURFACE_CHUNKS['/linksnap']().then((module) => {
      markSurfaceChunk();
      return { default: module.LinkSnapSurface };
    }),
  { loading: loadingFor('/linksnap'), ssr: false }
);
const CalculatorSurface = dynamic(
  () =>
    HOME_SURFACE_CHUNKS['/calculator']().then((module) => {
      markSurfaceChunk();
      return { default: module.CalculatorSurface };
    }),
  { loading: loadingFor('/calculator'), ssr: false }
);

function NotesTab() {
  return <NotesSurface embedded />;
}

function FlashcardsTab() {
  return <FlashcardsSurface />;
}

function CalculatorTab() {
  return <CalculatorSurface />;
}

const SURFACES: Record<HomeServiceKey, ComponentType> = {
  '/news': NewsSurface,
  '/rates': RatesSurface,
  '/scan': ScanSurface,
  '/quran': QuranSurface,
  '/athkar': AthkarSurface,
  '/linksnap': LinkSnapSurface,
  '/habitflow': HabitflowSurface,
  '/spendtrack': SpendtrackSurface,
  '/notes': NotesTab,
  '/cards': FlashcardsTab,
  '/calculator': CalculatorTab,
};

/** The frame the route draws around a surface, repeated for the tab. */
const FRAMES: Record<HomeServiceKey, string> = {
  '/news': 'mx-auto w-full max-w-4xl px-4 pt-10',
  '/rates': 'pt-6',
  '/scan': '',
  '/quran': '',
  '/athkar': '',
  '/notes': 'mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 pt-6',
  '/cards': 'mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 pt-6',
  '/habitflow': 'mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 pt-6',
  '/spendtrack': 'mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 pt-6',
  '/linksnap': 'mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 pt-6',
  '/calculator': 'mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 pt-6',
};

/** The two surfaces whose animation primitives need `MotionRoot` on the route. */
const MOTION_ROUTES = new Set<HomeServiceKey>(['/habitflow', '/linksnap']);

export function HomeAppSurface({ tab }: { tab: HomeServiceKey | null }) {
  if (!tab) return null;

  const Surface = SURFACES[tab];
  const content = <Surface />;

  return (
    <div className={cn('pb-28', FRAMES[tab])}>
      {MOTION_ROUTES.has(tab) ? <HomeMotionRoot>{content}</HomeMotionRoot> : content}
    </div>
  );
}
