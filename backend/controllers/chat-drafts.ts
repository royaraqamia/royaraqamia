import * as Sentry from '@sentry/nextjs';

import { createSupabaseChatDraftService } from '@/backend/config/chat';
import { planRefusalResult } from '@/backend/middleware/http';
import { ChatError } from '@/backend/services/chat/chat-service';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { isSameOrigin } from '@/backend/transport/http';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { forbidden } from '@/backend/transport/refusal';
import { mapHandlerError, type SessionIdentity } from '@/backend/transport/authenticated-handler';
import { ChatDraftSaveSchema } from '@/shared/contracts/chat';

/** A draft refusal is a sentence the composer shows, not a thrown error. */
function draftFailure(fallback: string) {
  return (error: unknown): HttpResult => {
    if (error instanceof ChatError) {
      return jsonResult(
        error.status,
        { success: false, error: error.message },
        { headers: NO_STORE }
      );
    }
    const refusal = planRefusalResult(error);
    if (refusal) return { ...refusal, headers: NO_STORE };

    Sentry.captureException(error);
    return jsonResult(500, { success: false, error: fallback }, { headers: NO_STORE });
  };
}

/** One scope's draft, or null when the member has not started a sentence. */
export async function getChatDraft(
  identity: SessionIdentity,
  scope: string | null
): Promise<HttpResult> {
  if (!scope) {
    return jsonResult(400, { success: false, error: 'مسودة غير صالحة' }, { headers: NO_STORE });
  }

  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      const draft = await createSupabaseChatDraftService(supabase).read(userId, scope);
      return jsonResult(200, { success: true, draft }, { headers: NO_STORE });
    },
    { mapError: draftFailure('تعذّر تحميل المسودة') }
  );
}

/** Save the words as they stand; an empty body removes the row. */
export async function saveChatDraft(
  identity: SessionIdentity,
  body: Record<string, unknown>,
  headers: Headers
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) return forbidden();

      const parsed = ChatDraftSaveSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(
          400,
          { success: false, error: parsed.error.issues[0]?.message ?? 'مسودة غير صالحة' },
          { headers: NO_STORE }
        );
      }

      const draft = await createSupabaseChatDraftService(supabase).save(userId, parsed.data);
      return jsonResult(200, { success: true, draft }, { headers: NO_STORE });
    },
    { mapError: draftFailure('تعذّر حفظ المسودة') }
  );
}

/** The words were sent (or wiped): forget them on this device and the server. */
export async function deleteChatDraft(
  identity: SessionIdentity,
  scope: string | null,
  headers: Headers
): Promise<HttpResult> {
  if (!scope) {
    return jsonResult(400, { success: false, error: 'مسودة غير صالحة' }, { headers: NO_STORE });
  }

  return mapHandlerError(
    async () => {
      const { userId, supabase } = identity;
      if (!isSameOrigin(headers)) return forbidden();

      await createSupabaseChatDraftService(supabase).clear(userId, scope);
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { mapError: draftFailure('تعذّر حذف المسودة') }
  );
}
