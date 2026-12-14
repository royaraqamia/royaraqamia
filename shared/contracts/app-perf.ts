import { z } from 'zod';
import {
  APP_PERF_CACHE_MAX_AGE_MS,
  APP_PERF_CACHE_MAX_BYTES,
  APP_PERF_CACHE_MAX_ENTRIES,
  APP_PERF_LAUNCH_MAX_MS,
  APP_PERF_PLATFORMS,
  APP_PERF_TAP_MAX_MS,
  type AppPerfPlatform,
} from '@/shared/contracts/app-perf-limits';

export type { AppPerfPlatform };

export const AppPerfPlatformSchema = z.enum(APP_PERF_PLATFORMS);

/**
 * A launch's phases, all measured from the document's `timeOrigin` except
 * `bootMs` (#1639).
 *
 * The shell's half, from its own process and the document's callbacks:
 *
 * - `bootMs`: the process fork -> the document's `timeOrigin`, so the shell's own
 *   cost before any page code runs.
 * - `commitMs`: -> the first committed frame.
 * - `loadMs`: -> `load`. Absent when the rows painted before the document
 *   finished, which is the good case.
 *
 * The page's own sub-marks inside `commitMs → rows` (ADR-0275's after-commit
 * span), reported by every platform:
 *
 * - `chunkMs`: -> the selected app's surface chunk resolved.
 * - `storeMs`: -> the Local Store finished opening.
 *
 * And the shell's one interior mark, which divides `bootMs`:
 *
 * - `webViewMs`: the process fork -> the WebView began loading the document. The
 *   rest of `bootMs` is the request and first byte, so the gap is measured in
 *   field data instead of assumed to be Android start-up.
 *
 * Every field is optional so a web launch can carry the two it has, and the
 * object is only sent when at least one is known.
 */
export const AppPerfLaunchPhasesSchema = z
  .object({
    bootMs: z.number().int().nonnegative().max(APP_PERF_LAUNCH_MAX_MS).optional(),
    commitMs: z.number().int().nonnegative().max(APP_PERF_LAUNCH_MAX_MS).optional(),
    loadMs: z.number().int().nonnegative().max(APP_PERF_LAUNCH_MAX_MS).optional(),
    chunkMs: z.number().int().nonnegative().max(APP_PERF_LAUNCH_MAX_MS).optional(),
    storeMs: z.number().int().nonnegative().max(APP_PERF_LAUNCH_MAX_MS).optional(),
    webViewMs: z.number().int().nonnegative().max(APP_PERF_LAUNCH_MAX_MS).optional(),
  })
  .refine((phases) => Object.keys(phases).length > 0, {
    message: 'a launch that reports phases reports at least one',
  });

export type AppPerfLaunchPhases = z.infer<typeof AppPerfLaunchPhasesSchema>;

/**
 * The read cache's own account of the launch (#2406, #2407): which tier painted
 * the first copy, how old that copy was, and what the durable tier holds.
 *
 * It is aggregate by design. The store's key names a screen and the tier names a
 * cache, so the payload carries neither — `hit` is the decision, `ageMs` is the
 * measurement, and the durable numbers are the store's own usage row. A launch
 * with no cached read at all omits the object rather than reporting a zero it
 * did not observe.
 */
export const AppPerfLaunchCacheSchema = z.object({
  /** The first paint came from a device tier instead of the network. */
  hit: z.boolean(),
  /** How old the painted copy was, in milliseconds. */
  ageMs: z.number().int().nonnegative().max(APP_PERF_CACHE_MAX_AGE_MS),
  /** The durable tier's entry count, when the launch could read it. */
  entries: z.number().int().nonnegative().max(APP_PERF_CACHE_MAX_ENTRIES).optional(),
  /** The durable tier's bytes, when the launch could read them. */
  bytes: z.number().int().nonnegative().max(APP_PERF_CACHE_MAX_BYTES).optional(),
});

export type AppPerfLaunchCache = z.infer<typeof AppPerfLaunchCacheSchema>;

/**
 * The launch and tap beacon (#487) — the field measurement the instant-feel
 * program is judged against. It carries three durations and nothing that could
 * name a person, a page or a session:
 *
 * - `shellMs`: `boot` → `shell`, the chrome committed.
 * - `contentMs`: `boot` → `content`, owned rows painted from the Local Store.
 * - `cold`: whether the document came over the network (cold) or from a cache
 *   (warm). The decision gate in #486 splits its budget on exactly this axis.
 * - `workerStart`: the navigation entry's own worker start, `0` meaning no
 *   worker answered (ADR-0284). It is what tells a crossing whether the site's
 *   worker served it, without naming the origin.
 * - `localOrigin`: the document came from the bundle's own origin, not the site
 *   (ADR-0284). A boolean, not a hostname.
 * - `cache`: the read cache's hit, the painted copy's age and the durable
 *   store's count and bytes, when the launch observed them (#2406, #2407).
 *
 * Both durations are measured from `performance.timeOrigin`, so "cold open →
 * content" includes the document request, not just the hydration.
 */
export const AppPerfLaunchReportSchema = z.object({
  version: z.literal(1),
  kind: z.literal('launch'),
  platform: AppPerfPlatformSchema,
  cold: z.boolean(),
  shellMs: z.number().int().nonnegative().max(APP_PERF_LAUNCH_MAX_MS),
  contentMs: z.number().int().nonnegative().max(APP_PERF_LAUNCH_MAX_MS),
  /** Present only when the installed shell reported its own clock (#1639). */
  phases: AppPerfLaunchPhasesSchema.optional(),
  /**
   * The navigation entry's `workerStart` (ADR-0284). `0` is the honest answer
   * for a launch no worker served; absent when the browser has no entry.
   */
  workerStart: z.number().int().nonnegative().max(APP_PERF_LAUNCH_MAX_MS).optional(),
  /** The document came from `https://localhost`, the bundle's own origin (ADR-0284). */
  localOrigin: z.boolean().optional(),
  /** The read cache's first paint and its durable usage (#2406, #2407). */
  cache: AppPerfLaunchCacheSchema.optional(),
});

export type AppPerfLaunchReport = z.infer<typeof AppPerfLaunchReportSchema>;

/**
 * One local mutation's tap → paint. There is no mutation name, no page and no
 * product: a per-mutation breakdown is exactly the browsing record this
 * endpoint is built not to keep.
 */
export const AppPerfTapReportSchema = z.object({
  version: z.literal(1),
  kind: z.literal('tap'),
  platform: AppPerfPlatformSchema,
  paintMs: z.number().int().nonnegative().max(APP_PERF_TAP_MAX_MS),
});

export type AppPerfTapReport = z.infer<typeof AppPerfTapReportSchema>;

/**
 * Field Core Web Vitals (#1498 follow-up): one record per page life, sent when
 * the document is hidden. No URL, path, user, session or device id — the same
 * boundary as the launch and tap records, so a log line stays greppable and
 * safe to keep. A page with no interaction reports `inpMs: 0`.
 */
export const AppPerfVitalsReportSchema = z.object({
  version: z.literal(1),
  kind: z.literal('vitals'),
  platform: AppPerfPlatformSchema,
  lcpMs: z.number().int().nonnegative().max(60_000),
  cls: z.number().nonnegative().max(10),
  inpMs: z.number().int().nonnegative().max(60_000),
  ttfbMs: z.number().int().nonnegative().max(60_000),
});

export type AppPerfVitalsReport = z.infer<typeof AppPerfVitalsReportSchema>;

export const AppPerfReportSchema = z.discriminatedUnion('kind', [
  AppPerfLaunchReportSchema,
  AppPerfTapReportSchema,
  AppPerfVitalsReportSchema,
]);

export type AppPerfReport = z.infer<typeof AppPerfReportSchema>;
