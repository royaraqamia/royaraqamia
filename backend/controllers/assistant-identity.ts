import { createSupabaseAssistantIdentityService } from '@/backend/config/chat';
import { AppError } from '@/backend/shared/errors';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { mapHandlerError, type SessionIdentity } from '@/backend/transport/authenticated-handler';
import { isSameOrigin } from '@/backend/transport/http';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { forbidden } from '@/backend/transport/refusal';
import {
  isKnownAssistantKey,
  UNKNOWN_ASSISTANT_KEY,
} from '@/backend/services/chat/assistant-identity-key';
import { AvatarValidationError } from '@/backend/services/users/avatar-file';
import {
  ASSISTANT_KEY_DEFAULT,
  type AssistantIdentity,
  type AssistantIdentityResult,
} from '@/shared/contracts/assistant-identity';

/**
 * The member's own assistant identity (ADR-0224, ADR-0228).
 *
 * Three handlers over a row — read it, replace it, reset it — and two over its
 * face. Each names the row by its assistant key: `default` for the general
 * assistant, a catalogue key for a specialist. The rules — the name's alphabet
 * and length, the voice's closed set, the tone's closed set, the reservation on
 * the site's names — are the contract's and are re-run here, so a request written
 * by hand is refused exactly as the form's would be. The answer is never cached:
 * a name is the member's, and a shared cache would hand it to the next reader.
 */

const FAILED = 'تعذّر إتمام الطلب. الرجاء المحاولة مرة أخرى.';

function identityFailure(fallback: string) {
  return (error: unknown): HttpResult => {
    if (error instanceof AppError) {
      return jsonResult(error.statusCode, { success: false, error: error.message });
    }
    return jsonResult(500, { success: false, error: fallback });
  };
}

/** One read for the hub, Chats list and thread headers: no request per specialist. */
export async function listAssistantIdentities(identity: SessionIdentity): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () => {
      const identities: Record<string, AssistantIdentity> =
        await createSupabaseAssistantIdentityService(supabase).list(userId);
      return jsonResult(200, { success: true, identities }, { headers: NO_STORE });
    },
    { mapError: identityFailure(FAILED) }
  );
}

/** A key that is neither the general assistant nor a catalogue entry is refused. */
function unknownKey(assistantKey: string): HttpResult | null {
  return isKnownAssistantKey(assistantKey)
    ? null
    : jsonResult(400, { success: false, error: UNKNOWN_ASSISTANT_KEY });
}

export async function readAssistantIdentity(
  identity: SessionIdentity,
  assistantKey: string = ASSISTANT_KEY_DEFAULT
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () => {
      const refused = unknownKey(assistantKey);
      if (refused) return refused;
      const assistant = await createSupabaseAssistantIdentityService(supabase).read(
        userId,
        assistantKey
      );
      const body: AssistantIdentityResult = { success: true, identity: assistant };
      return jsonResult(200, body, { headers: NO_STORE });
    },
    { mapError: identityFailure(FAILED) }
  );
}

export async function saveAssistantIdentity(
  identity: SessionIdentity,
  body: Record<string, unknown>,
  headers: Headers,
  assistantKey: string = ASSISTANT_KEY_DEFAULT
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () => {
      if (!isSameOrigin(headers)) {
        return forbidden({ code: 'cross_origin' });
      }
      const refused = unknownKey(assistantKey);
      if (refused) return refused;

      const assistant = await createSupabaseAssistantIdentityService(supabase).save(
        userId,
        body,
        assistantKey
      );
      const answer: AssistantIdentityResult = { success: true, identity: assistant };
      return jsonResult(200, answer, { headers: NO_STORE });
    },
    { mapError: identityFailure(FAILED) }
  );
}

export async function resetAssistantIdentity(
  identity: SessionIdentity,
  headers: Headers,
  assistantKey: string = ASSISTANT_KEY_DEFAULT
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () => {
      if (!isSameOrigin(headers)) {
        return forbidden({ code: 'cross_origin' });
      }
      const refused = unknownKey(assistantKey);
      if (refused) return refused;

      const assistant = await createSupabaseAssistantIdentityService(supabase).reset(
        userId,
        assistantKey
      );
      const answer: AssistantIdentityResult = { success: true, identity: assistant };
      return jsonResult(200, answer, { headers: NO_STORE });
    },
    { mapError: identityFailure(FAILED) }
  );
}

/**
 * `POST /api/account/assistant/avatars/[key]`: store this key's face and answer
 * the whole identity, so the dialog needs no second read (ADR-0228). The bucket
 * and the size limits are the member avatar's, not a second policy. The
 * descriptor's subject ceiling runs before this handler.
 */
export async function uploadAssistantAvatar(
  identity: SessionIdentity,
  formData: FormData,
  headers: Headers,
  assistantKey: string = ASSISTANT_KEY_DEFAULT
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () => {
      if (!isSameOrigin(headers)) {
        return forbidden({ code: 'cross_origin' });
      }
      const refused = unknownKey(assistantKey);
      if (refused) return refused;

      const file = formData.get('file');
      if (!(file instanceof File)) {
        return jsonResult(400, { success: false, error: 'لم يتم توفير صورة' });
      }

      try {
        const assistant = await createSupabaseAssistantIdentityService(supabase).updateAvatar(
          userId,
          file,
          assistantKey
        );
        const answer: AssistantIdentityResult = { success: true, identity: assistant };
        return jsonResult(200, answer, { headers: NO_STORE });
      } catch (error) {
        if (error instanceof AvatarValidationError) {
          return jsonResult(400, { success: false, error: error.message }, { headers: NO_STORE });
        }
        throw error;
      }
    },
    { mapError: identityFailure(FAILED) }
  );
}

/** `DELETE /api/account/assistant/avatars/[key]`: this key's face back to the orb. */
export async function removeAssistantAvatar(
  identity: SessionIdentity,
  headers: Headers,
  assistantKey: string = ASSISTANT_KEY_DEFAULT
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(
    async () => {
      if (!isSameOrigin(headers)) {
        return forbidden({ code: 'cross_origin' });
      }
      const refused = unknownKey(assistantKey);
      if (refused) return refused;

      const assistant = await createSupabaseAssistantIdentityService(supabase).removeAvatar(
        userId,
        assistantKey
      );
      const answer: AssistantIdentityResult = { success: true, identity: assistant };
      return jsonResult(200, answer, { headers: NO_STORE });
    },
    { mapError: identityFailure(FAILED) }
  );
}
