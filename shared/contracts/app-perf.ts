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
