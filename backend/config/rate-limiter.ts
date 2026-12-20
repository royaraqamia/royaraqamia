import {
  createRateLimiter,
  type RateLimiter,
  type RateLimiterOptions,
  type RateLimitCheck,
  type RateLimitDecision,
} from '@/backend/clients/rate-limiter';
import { env } from '@/backend/config/env';
import { logger } from '@/backend/shared/logger';

let defaultRateLimiter: RateLimiter | null = null;
let warnedMissingRedis = false;

/**
 * A limiter of this process's own, with no shared store behind it.
 *
 * The composition root is the one place that names the implementation, so a
 * caller that needs a limiter the default does not share — a test proving a
 * burst against a real counter, a one-off sweep — asks here instead of reaching
 * into `backend/clients` itself.
 */
export function createInMemoryRateLimiter(): RateLimiter {
  return createRateLimiter();
}

export function getDefaultRateLimiter(): RateLimiter {
  if (!defaultRateLimiter) {
    const redisUrl = env.upstashRedisUrl;
    const redisToken = env.upstashRedisToken;

    if ((!redisUrl || !redisToken) && !warnedMissingRedis) {
      warnedMissingRedis = true;
      logger.warn(
        '[rate-limiter] UPSTASH_REDIS_REST_URL/TOKEN not configured — using per-instance in-memory limits, which are NOT shared across serverless instances (a global limit cannot be enforced).'
      );
    }

    defaultRateLimiter = createRateLimiter({ redisUrl, redisToken });
  }
  return defaultRateLimiter;
}

const FAIL_CLOSED: RateLimiterOptions = { failClosed: true };

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  options: RateLimiterOptions = FAIL_CLOSED
): Promise<boolean> {
  return getDefaultRateLimiter().checkRateLimit(key, limit, windowMs, options);
}

export function getRateLimitRemaining(
  key: string,
  limit: number,
  windowMs: number,
  options: RateLimiterOptions = FAIL_CLOSED
): Promise<number> {
  return getDefaultRateLimiter().getRateLimitRemaining(key, limit, windowMs, options);
}

export function getRateLimitDecision(
  key: string,
  limit: number,
  windowMs: number,
  options: RateLimiterOptions = FAIL_CLOSED
): Promise<RateLimitDecision> {
  return getDefaultRateLimiter().getRateLimitDecision(key, limit, windowMs, options);
}

/**
 * The checker a service seam receives. It always names `failClosed: true` at
 * the composition root, so a service only depends on the whether-it-fits
 * contract and cannot drop the option from its call site.
 */
export const failClosedRateLimitCheck: RateLimitCheck = (key, limit, windowMs) =>
  checkRateLimit(key, limit, windowMs, FAIL_CLOSED);

export interface RateLimitPolicy {
  key: string;
  limit: number;
  windowMs: number;
  message: string;
  /**
   * Deny the request when the counter cannot be read. Required on every policy
   * so a new throttle cannot silently fail open by omission (issue #1666).
   * For a brute-force or auth path this is always true: a limiter outage must
   * refuse, not remove the ceiling.
   */
  failClosed: boolean;
  /**
   * When the ceiling refuses, answer with `Retry-After` seconds derived from
   * the limiter's own decision (the push subscribe window): a client that
   * retries on its own schedule stays refused instead of waiting out the window.
   */
  retryAfter?: boolean;
}

const SHORTEN_WINDOW_MS = 10 * 60 * 1000;

export function shortenRateLimitPolicy(userId: string | null, ip: string): RateLimitPolicy {
  const isAuthed = userId !== null;
  return {
    key: `shorten:${userId ?? ip}`,
    failClosed: true,
    limit: isAuthed ? 50 : 5,
    windowMs: SHORTEN_WINDOW_MS,
    message: isAuthed
      ? 'تم تجاوز حد الطلب: الحسابات الموثقة محدودة بـ 50 رابطًا كل 10 دقائق لمنع إساءة استخدام النظام.'
      : 'تم تجاوز حد الطلب: إنشاء الروابط للمستخدمين المجهولين محدود بـ 5 روابط كل 10 دقائق. يرجى تسجيل الدُّخول أو إنشاء حساب للحدود الأعلى.',
  };
}

export function slugAvailabilityRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `slug-availability:${ip}`,
    failClosed: true,
    limit: 60,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حد الطلب: التحقق من توفر الرموز محدود بـ 60 استعلامًا في الدقيقة.',
  };
}

/**
 * Shared by the public search suggestions and feed routes: both are anonymous
 * and run a database query per request. A visitor types for a moment and then
 * reads the feed, so one bucket at 60 requests/minute is ample while still
 * capping a script.
 */
export function communitySearchRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `community-search:${ip}`,
    failClosed: true,
    limit: 60,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: البحث في المجتمع محدود بـ 60 طلبًا في الدقيقة.',
  };
}

/**
 * The engagement reads (#1573): the batched numbers a feed page asks once and
 * the thread a post page pages through. Anonymous, and each is a handful of
 * database round trips, so they share one bucket shaped like the search's.
 */
export function communityEngagementRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `community-engagement:${ip}`,
    failClosed: true,
    limit: 120,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: متابعة التفاعل محدودة بـ 120 طلبًا في الدقيقة.',
  };
}

/**
 * The `/news` search combobox: anonymous and one database query per keystroke
 * burst, so it shares the community search's single 60/minute bucket shape.
 */
export function newsSearchRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `news-search:${ip}`,
    failClosed: true,
    limit: 60,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: البحث في الأخبار محدود بـ 60 طلبًا في الدقيقة.',
  };
}

/**
 * The `/news` board read (#555): one request per filter change, so it gets its
 * own bucket rather than sharing the search's — a reader typing a query while a
 * day loads must not spend the board's allowance.
 */
export function newsBoardRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `news-board:${ip}`,
    failClosed: true,
    limit: 60,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: فتح الملخّص محدود بـ 60 طلبًا في الدقيقة.',
  };
}

export function usernameAvailabilityRateLimitPolicy(userId: string): RateLimitPolicy {
  return {
    key: `username-availability:${userId}`,
    failClosed: true,
    limit: 30,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: التحقق من توفّر المعرِّف محدود بـ 30 استعلامًا في الدقيقة.',
  };
}

/** Avatar writes move a file through storage, so they are bounded separately. */
export function avatarUploadRateLimitPolicy(userId: string): RateLimitPolicy {
  return {
    key: `avatar-upload:${userId}`,
    failClosed: true,
    limit: 10,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: تحديث الصُّورة الشَّخصيَّة محدود بـ 10 مرّات في الدقيقة.',
  };
}

/**
 * The app sheet saves the whole ordered set on every add or remove, so a member
 * who builds a strip of eleven spends eleven writes — bounded per account,
 * generously enough for that sheet and not for a loop that calls it instead.
 */
export function homeServicesRateLimitPolicy(userId: string): RateLimitPolicy {
  return {
    key: `home-services:${userId}`,
    failClosed: true,
    limit: 30,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: تعديل تطبيقاتك محدود بـ 30 مرّة في الدقيقة.',
  };
}

/**
 * A scan is one code at a time, and a member at a shop counter may read a handful
 * in a minute. The bound is for a loop that calls the route instead of the
 * camera, not for a person: the table keeps at most 200 rows either way.
 */
export function scanHistoryRateLimitPolicy(userId: string): RateLimitPolicy {
  return {
    key: `scan-history:${userId}`,
    failClosed: true,
    limit: 60,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: حفظ سجل المسح محدود بـ 60 مسحاً في الدقيقة.',
  };
}

export function unlockRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `link-unlock:${ip}`,
    failClosed: true,
    limit: 15,
    windowMs: 10 * 60 * 1000,
    message: 'تم تجاوز حد الطلب: محاولات فتح الروابط محدودة بـ 15 محاولة كل 10 دقائق.',
  };
}

/**
 * Filing a news source is an outbound fetch to a host the reader chose, so it is
 * bounded per account rather than per request. One open request at a time is the
 * product rule; this is the cheaper guard against a loop that never gets that far.
 */
export function newsSourceRequestRateLimitPolicy(userId: string): RateLimitPolicy {
  return {
    key: `news-source-request:${userId}`,
    failClosed: true,
    limit: 3,
    windowMs: 24 * 60 * 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: إضافة مصدر محدودة بـ 3 محاولات في اليوم.',
  };
}

export function adminEmailBroadcastRateLimitPolicy(adminEmail: string): RateLimitPolicy {
  return {
    key: `admin-email-broadcast:${adminEmail}`,
    failClosed: true,
    limit: 5,
    windowMs: 60 * 60 * 1000,
    message: 'تم تجاوز حد الإرسال: يُسمح بإرسال البريد الجماعي 5 مرات في الساعة.',
  };
}

/**
 * The public deck preview (`/cards/shared/[token]`): one snapshot behind an
 * unguessable token, read without a session. Adding it hands the whole deck to
 * the page either way, so the cap is on requests per address rather than on the
 * content — a person opening a link a few times stays well inside it, a loop
 * that walks tokens does not.
 */
export function deckSharePreviewRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `deck-share-preview:${ip}`,
    failClosed: true,
    limit: 60,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حد الطلب: فتح رابط مشاركة مجموعة محدود بـ 60 طلبًا في الدقيقة.',
  };
}

export function mcpDataPlaneRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `mcp-data:${ip}`,
    failClosed: true,
    limit: 100,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: استدعاءات MCP محدودة بـ 100 طلب في الدقيقة لكل عنوان IP.',
  };
}

export function mcpRegisterRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `mcp-register:${ip}`,
    failClosed: true,
    limit: 10,
    windowMs: 10 * 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: تسجيل عملاء MCP محدود بـ 10 طلبات كل 10 دقائق.',
  };
}

export function mcpTokenRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `mcp-token:${ip}`,
    failClosed: true,
    limit: 30,
    windowMs: 10 * 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: تبادل رموز MCP محدود بـ 30 طلبًا كل 10 دقائق.',
  };
}

/**
 * The authorization endpoint does a client lookup on every request before the
 * browser is even signed in, so an anonymous loop with a made-up client id
 * costs a database round trip each time. Its own bucket, at the token-exchange
 * order: the browser flow's own redirects stay well inside it.
 */
export function mcpAuthorizeRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `mcp-authorize:${ip}`,
    failClosed: true,
    limit: 30,
    windowMs: 10 * 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: طلبات تفويض MCP محدودة بـ 30 طلبًا كل 10 دقائق.',
  };
}

/**
 * RFC 7009 allows revocation without authentication, so the endpoint hashes
 * whatever it is handed and looks the row up. Its own bucket keeps that work
 * from being driven by a script at the cost of the tokens it is meant to kill.
 */
export function mcpRevokeRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `mcp-revoke:${ip}`,
    failClosed: true,
    limit: 30,
    windowMs: 10 * 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: إلغاء رموز MCP محدود بـ 30 طلبًا كل 10 دقائق.',
  };
}

export function mcpConsentRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `mcp-consent:${ip}`,
    failClosed: true,
    limit: 20,
    windowMs: 10 * 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: الموافقة على ربط MCP محدودة بـ 20 طلبًا كل 10 دقائق.',
  };
}

/**
 * Starting an outbound connection is the one marketplace call that leaves this
 * deployment: it reads a stranger's discovery document, may register a client
 * and then writes a handshake row. A member taps it a handful of times; a script
 * looping it is what the bucket is for.
 */
export function mcpMarketplaceStartRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `mcp-marketplace-start:${ip}`,
    failClosed: true,
    limit: 15,
    windowMs: 10 * 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: يمكنك بدء ربط تطبيق 15 مرة كل 10 دقائق.',
  };
}

/**
 * Searching the marketplace is a trigram read over a mirrored catalogue of tens
 * of thousands of rows, so it is cheaper than a connection start and more
 * expensive than a page. Typing a word is several requests: the bucket is sized
 * for a person, not a crawler.
 */
export function mcpMarketplaceSearchRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `mcp-marketplace-search:${ip}`,
    failClosed: true,
    limit: 60,
    windowMs: 10 * 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: البحث في المتجر محدود بـ 60 طلبًا كل 10 دقائق.',
  };
}

/**
 * The store's brand marks, served by us rather than hotlinked (ADR-0162).
 *
 * A page of twenty rows asks for twenty images, so this bucket is deliberately
 * larger than the search's and still bounded: it is a cached proxy, not a way to
 * make us fetch the same mark a thousand times.
 */
export function mcpMarketplaceIconRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `mcp-marketplace-icon:${ip}`,
    failClosed: true,
    limit: 300,
    windowMs: 10 * 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: شعارات المتجر محدودة بـ 300 طلب كل 10 دقائق.',
  };
}

/**
 * The offline-serve beacon (ADR-0074) is sent by the service worker, so a
 * browser that is repeatedly cut off can ring it several times a minute while a
 * visitor navigates. The bucket is per IP and the endpoint is fail-closed: losing
 * a signal during a limiter outage is preferable to an unbounded write path.
 */
export function offlineServeRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `offline-serve:${ip}`,
    failClosed: true,
    limit: 30,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: تسجيل الصفحة دون اتصال محدود بـ 30 طلبًا في الدقيقة.',
  };
}

/**
 * The launch and tap beacon (#487) is one request per launch and one per local
 * mutation, so an ordinary minute is a handful. Sixty leaves room for a rapid
 * check-in spree while still bounding a script. Per IP and fail-closed for the
 * same reason as the offline beacon: a limiter outage drops a sample, it does
 * not open a write path.
 */
export function appPerfRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `app-perf:${ip}`,
    failClosed: true,
    limit: 60,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: قياس الأداء محدود بـ 60 طلبًا في الدقيقة.',
  };
}

/**
 * The app's failure report (#667) is one request per crash, per ANR and per drain
 * that ended owing work — normally none, and a boot loop is the case the bucket
 * bounds. Thirty leaves room for a queue draining after a bad night while still
 * refusing a loop that would fill the issue stream. Per IP and fail-closed, for
 * the reason the two beacons above are: losing a report during a limiter outage
 * is the cheaper failure, and the app keeps what it could not send.
 */
export function appFailureRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `app-failure:${ip}`,
    failClosed: true,
    limit: 30,
    windowMs: 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: تقارير الأعطال محدودة بـ 30 طلبًا في الدقيقة.',
  };
}

/** An unauthenticated pairing code is a guessing target: ten tries per ten minutes. */
export function codingPairClaimRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `coding-pair-claim:${ip}`,
    failClosed: true,
    limit: 10,
    windowMs: 10 * 60 * 1000,
    message: 'محاولات ربط كثيرة من هذا العنوان. انتظر عشر دقائق ثم أعد المحاولة.',
  };
}

/**
 * The device migration upload (#2514, ADR-0283): one request per device per
 * update, retried on a bad connection, so six an hour is room for every retry a
 * member could make and still caps a script at six data sets from one address.
 * Fail-closed for the reason the beacons above are: the old origin keeps its
 * copy, so a refused upload costs a retry, never the rows.
 */
export function deviceMigrationRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `device-migration:${ip}`,
    failClosed: true,
    limit: 6,
    windowMs: 60 * 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: نقل بيانات الجهاز محدود بستّ محاولات في الساعة.',
  };
}

/**
 * The pull and the confirmation (#2514): a bundle on a bad connection retries
 * the pull until the restore lands, and the page asks once per row. Sixty an
 * hour covers a retry loop and still bounds an id-guessing script; the id is
 * 128 random bits, so the ceiling is a floor under the capability, not a
 * substitute for it.
 */
export function deviceMigrationReadRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `device-migration-read:${ip}`,
    failClosed: true,
    limit: 60,
    windowMs: 60 * 60 * 1000,
    message: 'تم تجاوز حدّ الطلب: قراءة نسخة الجهاز محدودة بستّين محاولة في الساعة.',
  };
}
