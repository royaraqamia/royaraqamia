import { createProfileService } from '@/backend/config/users';
import {
  avatarUploadRateLimitPolicy,
  usernameAvailabilityRateLimitPolicy,
} from '@/backend/config/rate-limiter';
import { checkRateLimitApi } from '@/backend/middleware/http';
import { isSameOrigin } from '@/backend/transport/http';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { AvatarValidationError } from '@/backend/services/users/avatar-file';
import { UsernameTakenError } from '@/backend/services/users/profile-service';
import {
  UpdateBioSchema,
  UpdateGenderSchema,
  UpdateNameSchema,
  UpdateUsernameSchema,
  UsernameSchema,
} from '@/shared/contracts/users';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { messageError } from '@/backend/transport/authenticated-handler';
import { withAuthenticatedUser } from '@/backend/transport/session-handler';
import { COMMUNITY_TAGS } from '@/backend/shared/community-cache-tags';

/**
 * Live availability probe for the handle-editor. A 200 with `available: false`
 * (never a 4xx) so the client can distinguish "taken" from a transport failure;
 * the message is the same taken/invalid copy the PATCH path returns.
 */
export async function checkUsernameAvailability(username: string | null): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId }) => {
      const rateLimitResult = await checkRateLimitApi(usernameAvailabilityRateLimitPolicy(userId));
      if (rateLimitResult) return rateLimitResult;

      if (typeof username !== 'string') {
        return jsonResult(200, { success: true, available: false, error: 'معرِّف غير صالح' });
      }

      const parsed = UsernameSchema.safeParse(username);
      if (!parsed.success) {
        return jsonResult(200, {
          success: true,
          available: false,
          error: parsed.error.issues[0]?.message ?? 'معرِّف غير صالح',
        });
      }

      const { available } = await createProfileService().checkUsername(userId, parsed.data);
      return jsonResult(200, {
        success: true,
        available,
        error: available ? undefined : 'المعرِّف مستخدم بالفعل',
      });
    },
    {
      mapError: () => jsonResult(500, { success: false, error: 'تعذَّر التحقق من المعرِّف' }),
    }
  );
}

/** Change the caller's public handle. Unique-violation maps to 409, not 500. */
export async function updateUsername(body: Record<string, unknown>): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId }) => {
      const parsed = UpdateUsernameSchema.safeParse(body);
      if (!parsed.success) {
        const { fieldErrors, formErrors } = parsed.error.flatten();
        return jsonResult(400, {
          success: false,
          error: formErrors[0] ?? 'معرِّف غير صالح',
          errors: fieldErrors,
        });
      }

      try {
        const { username } = await createProfileService().updateUsername(
          userId,
          parsed.data.username
        );
        return jsonResult(
          200,
          { success: true, username },
          { tags: [COMMUNITY_TAGS.members, COMMUNITY_TAGS.memberByUsername] }
        );
      } catch (error) {
        if (error instanceof UsernameTakenError) {
          return jsonResult(409, {
            success: false,
            error: error.message,
            errors: { username: [error.message] },
          });
        }
        throw error;
      }
    },
    {
      mapError: () => jsonResult(500, { success: false, error: 'تعذَّر تحديث المعرِّف' }),
    }
  );
}

/** Change the caller's display name. */
export async function updateName(
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      if (!isSameOrigin(headers)) {
        return jsonResult(403, { success: false, error: 'طلب غير مسموح' });
      }

      const parsed = UpdateNameSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          error: parsed.error.issues[0]?.message ?? 'اسم غير صالح',
        });
      }

      const { name } = await createProfileService(supabase).updateName(userId, parsed.data.name);
      return jsonResult(
        200,
        { success: true, name },
        { tags: [COMMUNITY_TAGS.members, COMMUNITY_TAGS.memberByUsername] }
      );
    },
    { mapError: messageError(500, 'تعذَّر تحديث الاسم') }
  );
}

/** Change the caller's public-profile bio. */
export async function updateBio(
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      if (!isSameOrigin(headers)) {
        return jsonResult(403, { success: false, error: 'طلب غير مسموح' });
      }

      const parsed = UpdateBioSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          error: parsed.error.issues[0]?.message ?? 'نبذة غير صالحة',
        });
      }

      const { bio } = await createProfileService(supabase).updateBio(userId, parsed.data.bio);
      return jsonResult(
        200,
        { success: true, bio },
        { tags: [COMMUNITY_TAGS.members, COMMUNITY_TAGS.memberByUsername] }
      );
    },
    { mapError: messageError(500, 'تعذَّر تحديث النبذة') }
  );
}

/** Choose the caller's own gendered presence wording (ADR 0249). */
export async function updateGender(
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      if (!isSameOrigin(headers)) {
        return jsonResult(403, { success: false, error: 'طلب غير مسموح' });
      }

      const parsed = UpdateGenderSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          error: parsed.error.issues[0]?.message ?? 'اختيار غير صالح',
        });
      }

      const { gender } = await createProfileService(supabase).updateGender(
        userId,
        parsed.data.gender
      );
      return jsonResult(
        200,
        { success: true, gender },
        { tags: [COMMUNITY_TAGS.members, COMMUNITY_TAGS.memberByUsername] }
      );
    },
    { mapError: messageError(500, 'تعذَّر تحديث صيغة الخطاب') }
  );
}

/**
 * Stamp the caller's last seen (ADR 0212). A foreground heartbeat, not a
 * profile edit: no tags to invalidate and nothing for the caller to read back.
 */
export async function touchLastSeen(headers: Headers): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      if (!isSameOrigin(headers)) {
        return jsonResult(403, { success: false, error: 'طلب غير مسموح' });
      }
      await createProfileService(supabase).touchLastSeen(userId);
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { mapError: messageError(500, 'تعذَّر تحديث حالة الظهور') }
  );
}

/** Upload and set the caller's avatar. */
export async function uploadAvatar(formData: FormData, headers: Headers): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      if (!isSameOrigin(headers)) {
        return jsonResult(403, { success: false, error: 'طلب غير مسموح' });
      }

      const rateLimitResult = await checkRateLimitApi(avatarUploadRateLimitPolicy(userId));
      if (rateLimitResult) return rateLimitResult;

      const file = formData.get('file');
      if (!(file instanceof File)) {
        return jsonResult(400, { success: false, error: 'لم يتم توفير صورة' });
      }

      try {
        const { avatarUrl } = await createProfileService(supabase).updateAvatar(userId, file);
        return jsonResult(
          200,
          { success: true, avatarUrl },
          { tags: [COMMUNITY_TAGS.members, COMMUNITY_TAGS.memberByUsername] }
        );
      } catch (error) {
        if (error instanceof AvatarValidationError) {
          return jsonResult(400, { success: false, error: error.message });
        }
        throw error;
      }
    },
    { mapError: messageError(500, 'تعذَّر رفع الصُّورة') }
  );
}

/** Remove the caller's avatar and delete the stored object. */
export async function removeAvatar(headers: Headers): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      if (!isSameOrigin(headers)) {
        return jsonResult(403, { success: false, error: 'طلب غير مسموح' });
      }

      await createProfileService(supabase).removeAvatar(userId);
      return jsonResult(
        200,
        { success: true, avatarUrl: null },
        { tags: [COMMUNITY_TAGS.members, COMMUNITY_TAGS.memberByUsername] }
      );
    },
    { mapError: messageError(500, 'تعذَّر حذف الصُّورة') }
  );
}
