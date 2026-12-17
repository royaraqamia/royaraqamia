import { afterEach, describe, expect, it, vi } from 'vitest';

import { createRateLimiter, type RateLimitCheck } from '@/backend/clients/rate-limiter';
import {
  ConsultationRateLimitError,
  ConsultationService,
} from '@/backend/services/consultation/consultation-service';
import {
  ProjectRequestRateLimitError,
  ProjectRequestService,
} from '@/backend/services/project-requests/project-requests-service';
import { PushWebhookService } from '@/backend/services/push/webhook-service';
import {
  RetainerRateLimitError,
  RetainerService,
} from '@/backend/services/retainers/retainers-service';
import {
  SubscriptionRequestRateLimitError,
  SubscriptionRequestService,
} from '@/backend/services/subscriptions/subscriptions-service';
import {
  TrainingApplicationRateLimitError,
  TrainingApplicationService,
} from '@/backend/services/training/training-application-service';

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * The composition-root shape for these services: a three-argument checker that
 * omits `failClosed`. The limiter must refuse on its own when the store errors.
 */
function failingStoreCheck(): RateLimitCheck {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('store unreachable')));
  const limiter = createRateLimiter({
    redisUrl: 'https://test.upstash.io',
    redisToken: 'test-token',
  });
  return (key, limit, windowMs) => limiter.checkRateLimit(key, limit, windowMs);
}

const SUBSCRIPTION_INPUT = {
  full_name: 'أحمد الحسن',
  phone_whatsapp: '+963 968 478 904',
};

const CONSULTATION_INPUT = {
  package_id: 'pkg-1',
  slot_ids: ['slot-1'],
  full_name: 'أحمد محمد',
  phone_whatsapp: '+963968478904',
  topic_description: 'أرغب باستشارة حول بناء تطبيق ويب كامل',
};

const PROJECT_REQUEST_INPUT = {
  full_name: 'أحمد العلي',
  phone_whatsapp: '+963 968 478 904',
  email: 'ahmad@example.com',
  project_type: 'website' as const,
  description: 'أريد متجرًا إلكترونيًّا يعرض المنتجات ويتيح الطَّلب عبر واتساب.',
  budget_range: '300-600' as const,
  timeline: 'flexible' as const,
  existing_url: 'https://example.com',
};

const TRAINING_INPUT = {
  course_slug: 'build-digital-products' as const,
  full_name: 'أحمد العلي',
  phone_whatsapp: '+963 968 478 904',
  goal: 'أريد بناء متجر إلكتروني.',
  cohort_id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
};

const RETAINER_INPUT = {
  full_name: 'أحمد العلي',
  phone_whatsapp: '+963 968 478 904',
  email: 'ahmad@example.com',
  company: 'شركة النُّور للتجارة',
  current_projects: 'متجر إلكترونيّ على ووردبريس، وموقع تعريفيّ لشركة صغيرة.',
  needs: 'صيانة دوريَّة، إصلاح الأعطال، وإضافة ميزات جديدة كلَّ شهر.',
  preferred_start: '2026-11-01',
};

describe('service rate limits on a limiter store outage', () => {
  it('refuses subscription submissions and edits before writing or notifying', async () => {
    const repository = {
      create: vi.fn(),
      getByClientId: vi.fn().mockResolvedValue(null),
      getById: vi.fn(),
      update: vi.fn(),
    };
    const notifyAdmins = vi.fn();
    const service = new SubscriptionRequestService({
      repository: repository as never,
      checkRateLimit: failingStoreCheck(),
      generateReferenceCode: () => 'SUB-2026-A7K2M9QX',
      notifyAdmins,
    });

    await expect(service.submit(SUBSCRIPTION_INPUT, { userId: 'user-1' })).rejects.toBeInstanceOf(
      SubscriptionRequestRateLimitError
    );
    await expect(service.update('sub-1', { status: 'activated' })).rejects.toBeInstanceOf(
      SubscriptionRequestRateLimitError
    );

    expect(repository.create).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
    expect(notifyAdmins).not.toHaveBeenCalled();
  });

  it('refuses consultation bookings and own edits before writing or notifying', async () => {
    const bookings = {
      create: vi.fn(),
      listByUser: vi.fn(),
      updateContactOwned: vi.fn(),
      cancelOwned: vi.fn(),
    };
    const notifyAdmins = vi.fn();
    const service = new ConsultationService({ bookings } as never, {
      nowIso: () => '2026-08-25T10:00:00.000Z',
      checkRateLimit: failingStoreCheck(),
      generateReferenceCode: () => 'CONS-2026-ABCDEFGH',
      notifyAdmins,
    });

    await expect(
      service.createBooking(CONSULTATION_INPUT, { ip: '1.2.3.4', userId: null })
    ).rejects.toBeInstanceOf(ConsultationRateLimitError);
    await expect(
      service.updateMyBooking('user-1', 'booking-1', CONSULTATION_INPUT)
    ).rejects.toBeInstanceOf(ConsultationRateLimitError);
    await expect(
      service.cancelMyBooking('user-1', 'booking-1', 'CONS-2026-ABCDEFGH')
    ).rejects.toBeInstanceOf(ConsultationRateLimitError);

    expect(bookings.create).not.toHaveBeenCalled();
    expect(bookings.listByUser).not.toHaveBeenCalled();
    expect(bookings.updateContactOwned).not.toHaveBeenCalled();
    expect(bookings.cancelOwned).not.toHaveBeenCalled();
    expect(notifyAdmins).not.toHaveBeenCalled();
  });

  it('refuses project requests and visitor edits before writing or notifying', async () => {
    const repository = {
      create: vi.fn(),
      getByClientId: vi.fn().mockResolvedValue(null),
      updateOwned: vi.fn(),
    };
    const notifyAdmins = vi.fn();
    const service = new ProjectRequestService({
      repository: repository as never,
      checkRateLimit: failingStoreCheck(),
      generateReferenceCode: () => 'PRJ-2026-A7K2M9QX',
      notifyAdmins,
    });

    await expect(service.submit(PROJECT_REQUEST_INPUT, { ip: '1.1.1.1' })).rejects.toBeInstanceOf(
      ProjectRequestRateLimitError
    );
    await expect(
      service.updateOwned('user-9', 'req-1', PROJECT_REQUEST_INPUT)
    ).rejects.toBeInstanceOf(ProjectRequestRateLimitError);

    expect(repository.create).not.toHaveBeenCalled();
    expect(repository.updateOwned).not.toHaveBeenCalled();
    expect(notifyAdmins).not.toHaveBeenCalled();
  });

  it('refuses training applications and applicant edits before writing or notifying', async () => {
    const repository = {
      create: vi.fn(),
      getByClientId: vi.fn().mockResolvedValue(null),
      getById: vi.fn(),
      updateOwned: vi.fn(),
    };
    const notifyAdmins = vi.fn();
    const service = new TrainingApplicationService({
      repository: repository as never,
      checkRateLimit: failingStoreCheck(),
      generateReferenceCode: () => 'TRN-2026-A7K2M9QX',
      isApplicationOpen: () => true,
      notifyAdmins,
    });

    await expect(service.submit(TRAINING_INPUT, { ip: '1.1.1.1' })).rejects.toBeInstanceOf(
      TrainingApplicationRateLimitError
    );
    await expect(service.updateOwned('user-9', 'app-1', TRAINING_INPUT)).rejects.toBeInstanceOf(
      TrainingApplicationRateLimitError
    );

    expect(repository.create).not.toHaveBeenCalled();
    expect(repository.updateOwned).not.toHaveBeenCalled();
    expect(notifyAdmins).not.toHaveBeenCalled();
  });

  it('refuses retainer requests and visitor edits before writing or notifying', async () => {
    const repository = {
      create: vi.fn(),
      getByClientId: vi.fn().mockResolvedValue(null),
      updateOwned: vi.fn(),
    };
    const notifyAdmins = vi.fn();
    const service = new RetainerService({
      repository: repository as never,
      checkRateLimit: failingStoreCheck(),
      generateReferenceCode: () => 'RET-2026-A7K2M9QX',
      notifyAdmins,
    });

    await expect(service.submit(RETAINER_INPUT, { ip: '1.1.1.1' })).rejects.toBeInstanceOf(
      RetainerRateLimitError
    );
    await expect(service.updateOwned('user-9', 'ret-1', RETAINER_INPUT)).rejects.toBeInstanceOf(
      RetainerRateLimitError
    );

    expect(repository.create).not.toHaveBeenCalled();
    expect(repository.updateOwned).not.toHaveBeenCalled();
    expect(notifyAdmins).not.toHaveBeenCalled();
  });

  it('refuses the reminder webhook without scheduling a push', async () => {
    const row = {
      id: '9f0d8b3e-6b2a-4d4c-9f1e-2c3d4e5f6a7b',
      user_id: 'u-1',
      type: 'habit_reminder',
      title: 'تذكير بعادتك اليومية',
      body: 'لا تنسَ إنجاز عادتك اليوم: المشي',
      metadata: { habit_id: 'h-1', habit_name: 'المشي' },
      is_read: false,
      created_at: '2026-10-30T21:30:00.000Z',
      read_at: null,
    };
    const notifier = {
      sendToUser: vi.fn(),
      sendToUsers: vi.fn(),
    };
    const schedule = vi.fn();
    const service = new PushWebhookService({
      notifications: { findByIds: vi.fn().mockResolvedValue([row]) },
      notifier,
      checkRateLimit: failingStoreCheck(),
      schedule,
      dateKey: () => '2026-10-31',
    });

    const result = await service.handle([row.id]);

    expect(result).toEqual({ notified: 0 });
    expect(schedule).not.toHaveBeenCalled();
    expect(notifier.sendToUsers).not.toHaveBeenCalled();
  });
});
