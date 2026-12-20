import { timingSafeEqual } from 'crypto';
import type { RateLimitPolicy } from '@/backend/config/rate-limiter';
import {
  createFcmPushService,
  createPushDeviceService,
  createPushSubscriptionService,
  createPushWebhookService,
  runAfter,
} from '@/backend/config/push';
import { env } from '@/backend/config/env';
import {
  PushDeviceTokenSchema,
  PushDeviceUnregisterSchema,
  PushSubscriptionSchema,
  PushUnsubscribeSchema,
  PushWakeSchema,
  PushWebhookSchema,
} from '@/shared/contracts/push';
import type { BearerIdentity, SessionIdentity } from '@/backend/transport/authenticated-handler';
import { isSameOrigin } from '@/backend/transport/http';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { forbidden } from '@/backend/transport/refusal';

const SUBSCRIBE_RATE_LIMIT = 20;
const SUBSCRIBE_RATE_WINDOW_MS = 3600_000;
const DEVICE_RATE_LIMIT = 20;
const DEVICE_RATE_WINDOW_MS = 3600_000;
const WAKE_RATE_LIMIT = 60;
const WAKE_RATE_WINDOW_MS = 3600_000;

/** The push ceilings installed by the route descriptors (#2470). */
export function pushSubscribeRateLimitPolicy(userId: string): RateLimitPolicy {
  return {
    key: `push:subscribe:${userId}`,
    limit: SUBSCRIBE_RATE_LIMIT,
    windowMs: SUBSCRIBE_RATE_WINDOW_MS,
    message: 'تم تجاوز حد الاشتراك في الإشعارات',
    failClosed: true,
    retryAfter: true,
  };
}

export function pushDeviceRateLimitPolicy(userId: string): RateLimitPolicy {
  return {
    key: `push:device:${userId}`,
    limit: DEVICE_RATE_LIMIT,
    windowMs: DEVICE_RATE_WINDOW_MS,
    message: 'تم تجاوز حد تسجيل الأجهزة',
    failClosed: true,
  };
}

export function pushWakeRateLimitPolicy(userId: string): RateLimitPolicy {
  return {
    key: `push:wake:${userId}`,
    limit: WAKE_RATE_LIMIT,
    windowMs: WAKE_RATE_WINDOW_MS,
    message: 'تم تجاوز حد التنبيه',
    failClosed: true,
  };
}

/**
 * The push-webhook bearer credential, moved out of the handler so the route
 * descriptor owns the ordering and the 401 (#2470).
 */
export async function authenticatePushWebhook(request: Request): Promise<BearerIdentity | null> {
  const expected = env.pushWebhookToken;
  const supplied = request.headers.get('authorization') ?? '';
  const token = supplied.startsWith('Bearer ') ? supplied.slice('Bearer '.length) : '';
  if (
    !expected ||
    token.length === 0 ||
    token.length !== expected.length ||
    !timingSafeEqual(Buffer.from(token), Buffer.from(expected))
  ) {
    return null;
  }
  return { userId: 'push-webhook', userEmail: '' };
}

/**
 * Registers (or refreshes) this browser's Web Push subscription.
 *
 * The write runs with the admin client on purpose, mirroring `registerDeviceToken`:
 * an endpoint is unique per browser install, so when one user signs out and
 * another signs in on the same browser the row has to change owner — a hand-over
 * that "own rows only" RLS cannot express. The owner is still taken from the
 * session, never from the body.
 */
export async function subscribePush(
  identity: SessionIdentity,
  body: unknown,
  headers: Headers
): Promise<HttpResult> {
  try {
    if (!isSameOrigin(headers)) {
      return forbidden();
    }

    const parsed = PushSubscriptionSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResult(400, { success: false, error: 'بيانات الاشتراك غير صحيحة' });
    }

    // user_id always comes from the session, never from the client body.
    await createPushSubscriptionService().subscribe(identity.userId, {
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      userAgent: headers.get('user-agent'),
    });

    return jsonResult(200, { success: true });
  } catch {
    return jsonResult(500, { success: false, error: 'فشل حفظ الاشتراك' });
  }
}

export async function unsubscribePush(
  identity: SessionIdentity,
  body: unknown,
  headers: Headers
): Promise<HttpResult> {
  try {
    if (!isSameOrigin(headers)) {
      return forbidden();
    }

    const parsed = PushUnsubscribeSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResult(400, { success: false, error: 'بيانات إلغاء الاشتراك غير صحيحة' });
    }

    await createPushSubscriptionService(identity.supabase).unsubscribe(
      identity.userId,
      parsed.data.endpoint
    );

    return jsonResult(200, { success: true });
  } catch {
    return jsonResult(500, { success: false, error: 'فشل إلغاء الاشتراك' });
  }
}

/**
 * Registers (or refreshes) the calling device's FCM token.
 *
 * The write runs with the admin client on purpose: a token is unique per
 * install, so when one user signs out and another signs in on the same phone the
 * row has to change owner — a hand-over that "own rows only" RLS cannot express.
 * The owner is still taken from the session, never from the body.
 */
export async function registerDeviceToken(
  identity: SessionIdentity,
  body: unknown,
  headers: Headers
): Promise<HttpResult> {
  try {
    if (!isSameOrigin(headers)) {
      return forbidden();
    }

    const parsed = PushDeviceTokenSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResult(400, { success: false, error: 'بيانات الجهاز غير صحيحة' });
    }

    await createPushDeviceService().register(identity.userId, {
      token: parsed.data.token,
      platform: parsed.data.platform,
      userAgent: headers.get('user-agent'),
    });

    return jsonResult(200, { success: true });
  } catch {
    return jsonResult(500, { success: false, error: 'فشل تسجيل الجهاز' });
  }
}

/**
 * Drops a token when the user signs out, so the next person to use the device
 * does not inherit their notifications. Caller-scoped: RLS is the guarantee that
 * this can only ever delete the caller's own row.
 */
export async function unregisterDeviceToken(
  identity: SessionIdentity,
  body: unknown,
  headers: Headers
): Promise<HttpResult> {
  try {
    if (!isSameOrigin(headers)) {
      return forbidden();
    }

    const parsed = PushDeviceUnregisterSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResult(400, { success: false, error: 'بيانات الجهاز غير صحيحة' });
    }

    await createPushDeviceService(identity.supabase).unregister(identity.userId, parsed.data.token);

    return jsonResult(200, { success: true });
  } catch {
    return jsonResult(500, { success: false, error: 'فشل إلغاء تسجيل الجهاز' });
  }
}

/**
 * Wakes the account's *other* devices so they pull (ADR-0059, ADR-0060).
 *
 * A device calls this at the one moment it knows the account moved: right after
 * its own drain delivered a write. The wake carries no state and can only cause
 * the receiver to pull, so the worst a caller can do with this endpoint is spend
 * their own devices' battery — which is why the guard is a per-user rate limit
 * rather than a role, and why it never fans out to anyone but the caller.
 */
export async function wakeDevices(
  identity: SessionIdentity,
  body: unknown,
  headers: Headers
): Promise<HttpResult> {
  try {
    if (!isSameOrigin(headers)) {
      return forbidden();
    }

    const parsed = PushWakeSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return jsonResult(400, { success: false, error: 'بيانات غير صحيحة' });
    }

    runAfter(() => {
      void createFcmPushService().sendWakeToUser(identity.userId, {
        excludeToken: parsed.data.token,
      });
    });

    return jsonResult(202, { success: true });
  } catch {
    return jsonResult(500, { success: false, error: 'فشل إرسال التنبيه' });
  }
}

/**
 * Webhook for DB-side producers (pg_net → habit reminders). The DB POSTs the
 * ids of the bell rows it just wrote; the route descriptor verifies the shared
 * bearer token and hands them to one service that dedupes per user per day and
 * fans out the push.
 *
 * The day is Damascus, the one the reminder selection fires on: on the UTC day
 * the key would flip at 03:00 local, handing a user a second reminder in one day
 * — or collapsing two days into one.
 */
export async function webhookPush(body: unknown): Promise<HttpResult> {
  try {
    const parsed = PushWebhookSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResult(400, { success: false, error: 'بيانات غير صحيحة' });
    }

    const { notified } = await createPushWebhookService().handle(parsed.data.notification_ids);

    return jsonResult(202, { success: true, notified });
  } catch {
    return jsonResult(500, { success: false, error: 'فشل معالجة طلب الإشعارات' });
  }
}
