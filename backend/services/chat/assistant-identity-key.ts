import { specialistByKey } from '@/backend/services/chat/specialist-catalogue';
import { ASSISTANT_KEY_DEFAULT } from '@/shared/contracts/assistant-identity';

/**
 * Which identity rows an API request may name (ADR-0234 decision 5).
 *
 * `default` is the general assistant, written by the page the member already
 * uses. Anything else is a specialist key and must exist in the code catalogue:
 * a hand-written request cannot create an identity for a type the deployment
 * does not ship. The catalogue is code, so this is a lookup and not a read.
 */
export function isKnownAssistantKey(key: string): boolean {
  return key === ASSISTANT_KEY_DEFAULT || specialistByKey(key) !== null;
}

/** The API's sentence for a key it will not write. */
export const UNKNOWN_ASSISTANT_KEY = 'مفتاح المختص غير صالح.';
