import { ASSISTANT_KEY_DEFAULT } from '@/shared/contracts/assistant-identity-constants';
import type {
  AssistantIdentity,
  AssistantIdentityInput,
  AssistantIdentityResult,
} from '@/shared/contracts/assistant-identity';
import { request } from '@/frontend/transport/http';

/**
 * The member's own assistant identity (ADR-0224, ADR-0228).
 *
 * A failed read is thrown, like every settings getter: "still نور" and "we could
 * not tell you what you named it" must not look the same on a page whose job is
 * to show the member their own name. A save or a reset answers the server's
 * sentence, which the page draws.
 *
 * The face has its own two calls for the reason the account page has two: a file
 * is not JSON, and one identity write must not carry bytes it never read.
 *
 * Every call names the assistant key. The default is the general assistant; a
 * specialist's key writes the row all of that type's threads share (ADR-0234).
 */

const identitiesPath = (assistantKey: string) =>
  `/api/account/assistant/identities/${encodeURIComponent(assistantKey)}`;

/** Every chosen name and face, in one read: no request per card or chat row. */
export async function listAssistantIdentities(): Promise<Record<string, AssistantIdentity>> {
  const result = await request<{
    success: boolean;
    identities?: Record<string, AssistantIdentity>;
  }>('/api/account/assistant/identities', { cache: 'no-store' });
  return result.identities ?? {};
}
const avatarsPath = (assistantKey: string) =>
  `/api/account/assistant/avatars/${encodeURIComponent(assistantKey)}`;

export async function getAssistantIdentity(
  assistantKey: string = ASSISTANT_KEY_DEFAULT
): Promise<AssistantIdentityResult> {
  return request<AssistantIdentityResult>(identitiesPath(assistantKey), {
    cache: 'no-store',
  });
}

export async function saveAssistantIdentity(
  input: AssistantIdentityInput,
  assistantKey: string = ASSISTANT_KEY_DEFAULT
): Promise<AssistantIdentityResult> {
  return write({ method: 'PUT', body: JSON.stringify(input), path: identitiesPath(assistantKey) });
}

export async function resetAssistantIdentity(
  assistantKey: string = ASSISTANT_KEY_DEFAULT
): Promise<AssistantIdentityResult> {
  return write({ method: 'DELETE', path: identitiesPath(assistantKey) });
}

export async function uploadAssistantAvatar(
  file: File,
  assistantKey: string = ASSISTANT_KEY_DEFAULT
): Promise<AssistantIdentityResult> {
  const formData = new FormData();
  formData.append('file', file);
  return write({ method: 'POST', body: formData, path: avatarsPath(assistantKey) });
}

export async function removeAssistantAvatar(
  assistantKey: string = ASSISTANT_KEY_DEFAULT
): Promise<AssistantIdentityResult> {
  return write({ method: 'DELETE', path: avatarsPath(assistantKey) });
}

async function write(options: {
  method: 'PUT' | 'POST' | 'DELETE';
  body?: string | FormData;
  path: string;
}): Promise<AssistantIdentityResult> {
  try {
    return await request<AssistantIdentityResult>(options.path, {
      method: options.method,
      ...(options.body ? { body: options.body } : {}),
    });
  } catch (error) {
    return error instanceof Error ? { success: false, error: error.message } : { success: false };
  }
}
