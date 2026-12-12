import { z } from 'zod';
import {
  APP_PERF_LAUNCH_MAX_MS,
  APP_PERF_PLATFORMS,
  APP_PERF_TAP_MAX_MS,
  type AppPerfPlatform,
} from '@/shared/contracts/app-perf-limits';

export type { AppPerfPlatform };

export const AppPerfPlatformSchema = z.enum(APP_PERF_PLATFORMS);

/**
 * The shell's own half of a launch (#1639).
 *
 * The page's durations run from its own `timeOrigin`; these put the shell's
 * process and the document's callbacks on that same clock, which is what a slow
 * launch has to be divided by:
 *
 * - `bootMs`: the process fork -> the document's `timeOrigin`, so the shell's own
 *   cost before any page code runs.
 * - `commitMs`: the document's `timeOrigin` -> its first committed frame.
 * - `loadMs`: -> `load`. Absent when the rows painted before the document
 *   finished, which is the good case.
 *
 * Only the installed shell can report them; the web and the PWA leave the object
 * out and send the record they always did.
 */
export const AppPerfLaunchPhasesSchema = z.object({
  bootMs: z.number().int().nonnegative().max(APP_PERF_LAUNCH_MAX_MS),
  commitMs: z.number().int().nonnegative().max(APP_PERF_LAUNCH_MAX_MS),
  loadMs: z.number().int().nonnegative().max(APP_PERF_LAUNCH_MAX_MS).optional(),
});

export type AppPerfLaunchPhases = z.infer<typeof AppPerfLaunchPhasesSchema>;

/**
 * The launch and tap beacon (#487) — the field measurement the instant-feel
 * program is judged against. It carries three durations and nothing that could
 * name a person, a page or a session:
 *
 * - `shellMs`: `boot` → `shell`, the chrome committed.
 * - `contentMs`: `boot` → `content`, owned rows painted from the Local Store.
 * - `cold`: whether the document came over the network (cold) or from a cache
 *   (warm). The decision gate in #486 splits its budget on exactly this axis.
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
