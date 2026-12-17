import { NextRequest } from 'next/server';

import {
  removeAssistantAvatar,
  uploadAssistantAvatar,
} from '@/backend/controllers/assistant-identity';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult, toNextResponse } from '@/backend/transport/http-result';
import { MultipartTooLargeError, readMultipartWithin } from '@/backend/transport/multipart';
import { AVATAR_MAX_BYTES } from '@/shared/contracts/users-constants';

/**
 * `POST|DELETE /api/account/assistant/avatars/[key]`: this key's face, in the
 * same bucket and under the same size ceiling as the member's own avatar. The
 * multipart guard is identical to the legacy route; only the row differs.
 */
type Context = { params: Promise<{ key: string }> };

export async function POST(req: NextRequest, { params }: Context) {
  const { key } = await params;
  try {
    const formData = await readMultipartWithin(req, AVATAR_MAX_BYTES);
    return toNextResponse(await uploadAssistantAvatar(formData, req.headers, key));
  } catch (error) {
    if (error instanceof MultipartTooLargeError) {
      return toNextResponse(
        jsonResult(
          413,
          { success: false, error: 'يجب أن تكون الصورة أقل من 5 ميغابايت' },
          { headers: NO_STORE }
        )
      );
    }
    throw error;
  }
}

export async function DELETE(req: NextRequest, { params }: Context) {
  const { key } = await params;
  return toNextResponse(await removeAssistantAvatar(req.headers, key));
}
