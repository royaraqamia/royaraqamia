import * as Sentry from '@sentry/nextjs';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/backend/models/database.types';
import { getAdminSupabase } from '@/backend/config/supabase';
import { failClosedRateLimitCheck } from '@/backend/config/rate-limiter';
import { createNotificationFanout, type NotificationFanout } from '@/backend/config/notifications';
import { createTrainingApplicationsRepository } from '@/backend/repositories/training';
import { createTrainingCohortsRepository } from '@/backend/repositories/training/cohorts';
import type { TrainingCohortsRepository } from '@/backend/repositories/training/training-cohorts-repository';
import {
  createTrainingApplicationService,
  generateTrainingReferenceCode,
  type TrainingApplicationNotifier,
  type TrainingApplicationService,
} from '@/backend/services/training/training-application-service';
import { TRAINING_COURSE } from '@/shared/contracts/training';

/**
 * Applications are written and read exclusively through the service role: the
 * `training_applications` table has no anon/authenticated access at all, because
 * a submission is anonymous and the admin list sits behind an admin-guarded route.
 */
export function createDefaultTrainingApplicationService(
  supabase?: SupabaseClient<Database>
): TrainingApplicationService {
  return createTrainingApplicationService({
    repository: createTrainingApplicationsRepository(supabase ?? getAdminSupabase()),
    checkRateLimit: failClosedRateLimitCheck,
    generateReferenceCode: generateTrainingReferenceCode,
    isApplicationOpen: () => TRAINING_COURSE.isOpen,
    notifyAdmins: createTrainingApplicationNotifier(),
    captureException: (error, options) => Sentry.captureException(error, options),
  });
}

/** Cohorts hold the seats; the same service-role-only posture as applications. */
export function createDefaultTrainingCohortsRepository(
  supabase?: SupabaseClient<Database>
): TrainingCohortsRepository {
  return createTrainingCohortsRepository(supabase ?? getAdminSupabase());
}

/**
 * Fire-and-forget: tells the Admin audience that a student applied. There is no
 * operator roster beyond `is_admin`, so admins are the audience. Never throws —
 * the application is already committed by the time this runs.
 *
 * The shared fan-out owns the Admin audience (and its cache), the single
 * batched insert and the single push fan-out, so a burst of applications does
 * not multiply work per admin.
 */
export function createTrainingApplicationNotifier(
  fanOut: NotificationFanout = createNotificationFanout()
): TrainingApplicationNotifier {
  return (application, event) => {
    const isEdit = event === 'edited';
    void fanOut({
      type: 'training_application',
      title: isEdit ? 'تعديل طلب التحاق بالدورة' : 'طلب التحاق جديد بالدورة',
      body: isEdit
        ? `عدَّل ${application.full_name} طلبه (${application.reference_code})`
        : `${application.full_name} — ${TRAINING_COURSE.title} (${application.reference_code})`,
      metadata: {
        applicationId: application.id,
        referenceCode: application.reference_code,
        courseSlug: application.course_slug,
        event,
      },
    });
  };
}
