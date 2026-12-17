import * as webpush from 'web-push';
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '@/backend/config/env';
import { getAdminSupabase } from '@/backend/config/supabase';
import { failClosedRateLimitCheck } from '@/backend/config/rate-limiter';
import type { Database } from '@/backend/models/database.types';
import { createPushSubscriptionsRepository } from '@/backend/repositories/push/supabase-repository';
import { createDevicePushTokensRepository } from '@/backend/repositories/push/supabase-device-tokens-repository';
import { createSupabaseNotificationRepository } from '@/backend/repositories/notifications/supabase-repository';
import type { PushSubscriptionRepository } from '@/backend/repositories/push/push-subscriptions-repository';
import type { DevicePushTokenRepository } from '@/backend/repositories/push/device-push-tokens-repository';
import { PushService, type WebPushAdapter } from '@/backend/services/push/push-service';
import { PushSubscriptionService } from '@/backend/services/push/subscription-service';
import { PushDeviceService } from '@/backend/services/push/device-service';
import { PushWebhookService } from '@/backend/services/push/webhook-service';
import { FcmPushService } from '@/backend/services/push/fcm-push-service';
import { createFcmAdapter } from '@/backend/services/push/fcm-client';
import { PushFanout } from '@/backend/services/push/push-fanout';
import { damascusDateKey } from '@/shared/time';
import { runAfter } from '@/backend/config/after';

export { runAfter } from '@/backend/config/after';

function createRealWebPushAdapter(): WebPushAdapter {
  return {
    setVapidDetails(subject, publicKey, privateKey) {
      webpush.setVapidDetails(subject, publicKey, privateKey);
    },
    sendNotification(subscription, payload, options) {
      return webpush.sendNotification(subscription, payload, {
        TTL: options?.TTL,
        urgency: options?.urgency,
      });
    },
  };
}

const NO_SUBSCRIPTIONS: PushSubscriptionRepository = {
  upsert: async () => undefined,
  touch: async () => undefined,
  findByUserId: async () => [],
  findForUsers: async () => [],
  removeByEndpoint: async () => undefined,
  removeEndpoint: async () => undefined,
};

const NO_DEVICE_TOKENS: DevicePushTokenRepository = {
  upsert: async () => undefined,
  findByUserId: async () => [],
  findForUsers: async () => [],
  removeByToken: async () => undefined,
  removeToken: async () => undefined,
};

/**
 * Browser push. When the VAPID keys are absent (dev/local/tests) the service is
 * a graceful no-op, so the rest of the pipeline keeps working.
 */
function createWebPushService(): PushService {
  const vapid = {
    publicKey: env.vapidPublicKey,
    privateKey: env.vapidPrivateKey,
    subject: env.vapidSubject,
  };
  const enabled = Boolean(vapid.publicKey && vapid.privateKey && vapid.subject);

  return new PushService({
    repository: enabled ? createPushSubscriptionsRepository(getAdminSupabase()) : NO_SUBSCRIPTIONS,
    enabled,
    vapid,
    allowlist: env.pushEndpointAllowlist,
    adapter: createRealWebPushAdapter(),
  });
}

/**
 * Native push for the Android shell. Disabled — and therefore silent — until the
 * Firebase service account is configured, which keeps every environment that
 * does not run the app (tests, previews without the secrets) a no-op.
 */
export function createFcmPushService(): FcmPushService {
  const projectId = env.fcmProjectId;
  const clientEmail = env.fcmClientEmail;
  const privateKey = env.fcmPrivateKey;

  if (!projectId || !clientEmail || !privateKey) {
    return new FcmPushService({ repository: NO_DEVICE_TOKENS, enabled: false });
  }

  return new FcmPushService({
    repository: createDevicePushTokensRepository(getAdminSupabase()),
    enabled: true,
    adapter: createFcmAdapter({ projectId, clientEmail, privateKey }),
  });
}

/**
 * The one notifier every producer uses. It fans a payload out to both
 * transports, because a user can be reachable on a desktop browser and on the
 * Android shell at once and neither channel can see the other's subscriptions.
 * Dispatch and prune run with the admin client so RLS never blocks fan-out.
 */
export function createPushNotifier(): PushFanout {
  return new PushFanout([createWebPushService(), createFcmPushService()]);
}

/**
 * The subscribe side: one endpoint stored, the member's list kept to a device
 * list. Admin client, because an endpoint belongs to a browser rather than a
 * user and moves with whoever signs in on it next.
 */
export function createPushSubscriptionService(
  supabase: SupabaseClient<Database> = getAdminSupabase()
): PushSubscriptionService {
  return new PushSubscriptionService({
    repository: createPushSubscriptionsRepository(supabase),
  });
}

/**
 * The two device-token writes. Register uses the admin client because a token
 * moves with whoever signs in on the phone next; unregister is given the
 * caller's client so RLS is the owner guarantee.
 */
export function createPushDeviceService(
  supabase: SupabaseClient<Database> = getAdminSupabase()
): PushDeviceService {
  return new PushDeviceService({
    repository: createDevicePushTokensRepository(supabase),
  });
}

/** The DB-side reminder webhook: dedupe and payload both live behind this seam. */
export function createPushWebhookService(): PushWebhookService {
  return new PushWebhookService({
    notifications: createSupabaseNotificationRepository(getAdminSupabase()),
    notifier: createPushNotifier(),
    checkRateLimit: failClosedRateLimitCheck,
    schedule: runAfter,
    dateKey: damascusDateKey,
  });
}
