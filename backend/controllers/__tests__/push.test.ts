import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSubscribe = vi.fn();
const mockUnsubscribe = vi.fn();
const mockCreatePushSubscriptionService = vi.fn();
const mockDeviceRegister = vi.fn();
const mockDeviceUnregister = vi.fn();
const mockCreatePushDeviceService = vi.fn();
const mockWebhookHandle = vi.fn();
const mockSendWake = vi.fn();
const { mockEnv } = vi.hoisted(() => ({
  mockEnv: { origin: 'https://royaraqamia.com', pushWebhookToken: 'webhook-secret' } as {
    origin: string;
    pushWebhookToken?: string;
  },
}));

vi.mock('@/backend/config/env', () => ({
  env: mockEnv,
}));

vi.mock('@/backend/config/push', () => ({
  createFcmPushService: () => ({ sendWakeToUser: mockSendWake }),
  createPushSubscriptionService: (client?: unknown) => {
    mockCreatePushSubscriptionService(client);
    return { subscribe: mockSubscribe, unsubscribe: mockUnsubscribe };
  },
  createPushDeviceService: (client?: unknown) => {
    mockCreatePushDeviceService(client);
    return { register: mockDeviceRegister, unregister: mockDeviceUnregister };
  },
  createPushWebhookService: () => ({ handle: mockWebhookHandle }),
  runAfter: (fn: () => void) => void fn(),
}));

import {
  authenticatePushWebhook,
  pushDeviceRateLimitPolicy,
  pushSubscribeRateLimitPolicy,
  pushWakeRateLimitPolicy,
  registerDeviceToken,
  subscribePush,
  unregisterDeviceToken,
  unsubscribePush,
  wakeDevices,
  webhookPush,
} from '@/backend/controllers/push';

const IDENTITY = { userId: 'u-1', userEmail: 'u@example.com', supabase: {} } as never;

const validBody = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  expirationTime: null,
  keys: { p256dh: 'p256', auth: 'auth' },
};

function sameOriginHeaders(): Headers {
  return new Headers({ 'sec-fetch-site': 'same-origin', 'user-agent': 'Chrome/128' });
}

function crossOriginHeaders(): Headers {
  return new Headers({ 'sec-fetch-site': 'cross-site' });
}

describe('push rate-limit policies', () => {
  it('keys the subscribe policy with Retry-After support', () => {
    expect(pushSubscribeRateLimitPolicy('u-1')).toMatchObject({
      key: 'push:subscribe:u-1',
      limit: 20,
      windowMs: 3600_000,
      failClosed: true,
      retryAfter: true,
    });
  });

  it('keys the device and wake policies per member', () => {
    expect(pushDeviceRateLimitPolicy('u-1')).toMatchObject({
      key: 'push:device:u-1',
      limit: 20,
      windowMs: 3600_000,
      failClosed: true,
    });
    expect(pushWakeRateLimitPolicy('u-1')).toMatchObject({
      key: 'push:wake:u-1',
      limit: 60,
      windowMs: 3600_000,
      failClosed: true,
    });
  });
});

describe('authenticatePushWebhook', () => {
  beforeEach(() => {
    mockEnv.pushWebhookToken = 'webhook-secret';
  });

  it('accepts the configured bearer token', async () => {
    const identity = await authenticatePushWebhook(
      new Request('http://localhost/api/push/webhook', {
        headers: { authorization: 'Bearer webhook-secret' },
      })
    );
    expect(identity).toEqual({ userId: 'push-webhook', userEmail: '' });
  });

  it('refuses missing, wrong, non-Bearer and unconfigured credentials', async () => {
    const make = (authorization?: string) =>
      new Request('http://localhost/api/push/webhook', {
        headers: authorization === undefined ? {} : { authorization },
      });

    expect(await authenticatePushWebhook(make())).toBeNull();
    expect(await authenticatePushWebhook(make('Bearer wrong-secret'))).toBeNull();
    expect(await authenticatePushWebhook(make('webhook-secret'))).toBeNull();

    mockEnv.pushWebhookToken = undefined;
    expect(await authenticatePushWebhook(make('Bearer anything'))).toBeNull();
    mockEnv.pushWebhookToken = 'webhook-secret';
  });
});

describe('push controller', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubscribe.mockResolvedValue(undefined);
    mockUnsubscribe.mockResolvedValue(undefined);
    mockDeviceRegister.mockResolvedValue(undefined);
    mockDeviceUnregister.mockResolvedValue(undefined);
    mockWebhookHandle.mockResolvedValue({ notified: 1 });
    mockSendWake.mockResolvedValue(undefined);
  });

  describe('subscribePush', () => {
    it('rejects cross-site requests with 403', async () => {
      const result = await subscribePush(IDENTITY, validBody, crossOriginHeaders());

      expect(result.status).toBe(403);
      expect(mockSubscribe).not.toHaveBeenCalled();
    });

    it('accepts requests whose Origin matches the site URL', async () => {
      const result = await subscribePush(
        IDENTITY,
        validBody,
        new Headers({ origin: 'https://royaraqamia.com' })
      );

      expect(result.status).toBe(200);
    });

    it('returns 400 for an invalid subscription body', async () => {
      const result = await subscribePush(
        IDENTITY,
        { endpoint: 'not-a-url', keys: {} },
        sameOriginHeaders()
      );

      expect(result.status).toBe(400);
      expect(mockSubscribe).not.toHaveBeenCalled();
    });

    it('uses the identity user id (never a client-supplied id)', async () => {
      const result = await subscribePush(
        IDENTITY,
        { ...validBody, user_id: 'attacker-id' },
        sameOriginHeaders()
      );

      expect(result.status).toBe(200);
      expect(mockSubscribe).toHaveBeenCalledWith(
        'u-1',
        expect.objectContaining({
          endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
          p256dh: 'p256',
          auth: 'auth',
        })
      );
      expect(mockSubscribe.mock.calls[0]?.[0]).toBe('u-1');
    });

    it('passes the request user-agent through', async () => {
      await subscribePush(IDENTITY, validBody, sameOriginHeaders());

      expect(mockSubscribe).toHaveBeenCalledWith(
        'u-1',
        expect.objectContaining({ userAgent: 'Chrome/128' })
      );
    });

    it('returns 500 when the repository upsert fails', async () => {
      mockSubscribe.mockRejectedValue(new Error('db down'));

      const result = await subscribePush(IDENTITY, validBody, sameOriginHeaders());

      expect(result.status).toBe(500);
    });
  });

  describe('unsubscribePush', () => {
    it('rejects cross-site requests with 403', async () => {
      const result = await unsubscribePush(
        IDENTITY,
        { endpoint: validBody.endpoint },
        crossOriginHeaders()
      );

      expect(result.status).toBe(403);
      expect(mockUnsubscribe).not.toHaveBeenCalled();
    });

    it('returns 400 for an invalid endpoint', async () => {
      const result = await unsubscribePush(IDENTITY, { endpoint: 'garbage' }, sameOriginHeaders());

      expect(result.status).toBe(400);
      expect(mockUnsubscribe).not.toHaveBeenCalled();
    });

    it('deletes scoped to the identity user and keeps the caller-scoped client', async () => {
      const result = await unsubscribePush(
        IDENTITY,
        { endpoint: validBody.endpoint },
        sameOriginHeaders()
      );

      expect(result.status).toBe(200);
      expect(mockUnsubscribe).toHaveBeenCalledWith('u-1', validBody.endpoint);
      expect(mockCreatePushSubscriptionService).toHaveBeenCalledWith({});
    });
  });

  describe('wakeDevices', () => {
    it('rejects cross-site requests with 403', async () => {
      const result = await wakeDevices(IDENTITY, {}, crossOriginHeaders());

      expect(result.status).toBe(403);
      expect(mockSendWake).not.toHaveBeenCalled();
    });

    it('wakes the caller’s own account, leaving the writer out', async () => {
      const result = await wakeDevices(IDENTITY, { token: 'device-a' }, sameOriginHeaders());

      expect(result.status).toBe(202);
      expect(mockSendWake).toHaveBeenCalledWith('u-1', { excludeToken: 'device-a' });
    });

    it('accepts a body with no token, which is how a browser tab wakes the account', async () => {
      const result = await wakeDevices(IDENTITY, {}, sameOriginHeaders());

      expect(result.status).toBe(202);
      expect(mockSendWake).toHaveBeenCalledWith('u-1', { excludeToken: undefined });
    });

    it('returns 400 for a malformed token', async () => {
      expect((await wakeDevices(IDENTITY, { token: '' }, sameOriginHeaders())).status).toBe(400);
      expect((await wakeDevices(IDENTITY, { token: 42 }, sameOriginHeaders())).status).toBe(400);
      expect(mockSendWake).not.toHaveBeenCalled();
    });
  });

  describe('registerDeviceToken', () => {
    const deviceBody = { token: 'test-token' };

    it('rejects cross-site requests with 403', async () => {
      const result = await registerDeviceToken(IDENTITY, deviceBody, crossOriginHeaders());

      expect(result.status).toBe(403);
      expect(mockDeviceRegister).not.toHaveBeenCalled();
    });

    it('returns 400 for an invalid token', async () => {
      expect((await registerDeviceToken(IDENTITY, { token: '' }, sameOriginHeaders())).status).toBe(
        400
      );
      expect((await registerDeviceToken(IDENTITY, {}, sameOriginHeaders())).status).toBe(400);
      expect(
        (
          await registerDeviceToken(
            IDENTITY,
            { token: 'x', platform: 'windows' },
            sameOriginHeaders()
          )
        ).status
      ).toBe(400);
      expect(mockDeviceRegister).not.toHaveBeenCalled();
    });

    it('registers the token against the identity user with the default platform', async () => {
      const result = await registerDeviceToken(IDENTITY, deviceBody, sameOriginHeaders());

      expect(result.status).toBe(200);
      expect(mockDeviceRegister).toHaveBeenCalledWith('u-1', {
        token: deviceBody.token,
        platform: 'android',
        userAgent: 'Chrome/128',
      });
    });

    it('uses the identity user id even when the body names another owner', async () => {
      await registerDeviceToken(
        IDENTITY,
        { ...deviceBody, user_id: 'attacker-id' },
        sameOriginHeaders()
      );

      expect(mockDeviceRegister.mock.calls[0]?.[0]).toBe('u-1');
    });

    it('accepts an explicit platform', async () => {
      await registerDeviceToken(IDENTITY, { ...deviceBody, platform: 'ios' }, sameOriginHeaders());

      expect(mockDeviceRegister).toHaveBeenCalledWith(
        'u-1',
        expect.objectContaining({ platform: 'ios' })
      );
    });

    it('returns 500 when the repository write fails', async () => {
      mockDeviceRegister.mockRejectedValue(new Error('db down'));

      expect((await registerDeviceToken(IDENTITY, deviceBody, sameOriginHeaders())).status).toBe(
        500
      );
    });
  });

  describe('unregisterDeviceToken', () => {
    const deviceBody = { token: 'test-token' };

    it('rejects cross-site requests with 403', async () => {
      const result = await unregisterDeviceToken(IDENTITY, deviceBody, crossOriginHeaders());

      expect(result.status).toBe(403);
      expect(mockDeviceUnregister).not.toHaveBeenCalled();
    });

    it('returns 400 for an invalid body', async () => {
      expect((await unregisterDeviceToken(IDENTITY, {}, sameOriginHeaders())).status).toBe(400);
      expect(mockDeviceUnregister).not.toHaveBeenCalled();
    });

    it('deletes scoped to the identity user', async () => {
      const result = await unregisterDeviceToken(IDENTITY, deviceBody, sameOriginHeaders());

      expect(result.status).toBe(200);
      expect(mockDeviceUnregister).toHaveBeenCalledWith('u-1', deviceBody.token);
    });

    it('returns 500 when the delete fails', async () => {
      mockDeviceUnregister.mockRejectedValue(new Error('db down'));

      expect((await unregisterDeviceToken(IDENTITY, deviceBody, sameOriginHeaders())).status).toBe(
        500
      );
    });
  });

  describe('webhookPush', () => {
    const n1 = '9f0d8b3e-6b2a-4d4c-9f1e-2c3d4e5f6a7b';
    const n2 = 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e';

    it('returns 400 for an invalid body', async () => {
      const result = await webhookPush({ notification_ids: ['not-a-uuid'] });

      expect(result.status).toBe(400);
      expect(mockWebhookHandle).not.toHaveBeenCalled();
    });

    it('passes the notification ids to one service call and reports its count', async () => {
      mockWebhookHandle.mockResolvedValue({ notified: 2 });

      const result = await webhookPush({ notification_ids: [n1, n1, n2] });

      expect(result).toEqual({ status: 202, body: { success: true, notified: 2 } });
      expect(mockWebhookHandle).toHaveBeenCalledTimes(1);
      expect(mockWebhookHandle).toHaveBeenCalledWith([n1, n1, n2]);
    });

    it('returns 202 with zero notifications when nobody was notified', async () => {
      mockWebhookHandle.mockResolvedValue({ notified: 0 });

      await expect(webhookPush({ notification_ids: [n1] })).resolves.toEqual(
        expect.objectContaining({ status: 202, body: { success: true, notified: 0 } })
      );
    });

    it('returns 500 when the service fails', async () => {
      mockWebhookHandle.mockRejectedValue(new Error('redis down'));

      const result = await webhookPush({ notification_ids: [n1] });

      expect(result.status).toBe(500);
    });
  });
});
