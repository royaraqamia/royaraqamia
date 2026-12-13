import { prepareBoundedImage } from '@/backend/services/images/bounded-image';
import { ACCOUNT_PROFILE_SERVER_COPY } from '@/backend/services/users/profile-copy';
import {
  AVATAR_MAX_EDGE_PX,
  IMAGE_MAX_PIXELS,
  IMAGE_PIXEL_REFUSAL,
} from '@/shared/contracts/images';
import { AVATAR_ALLOWED_MIME_TYPES, AVATAR_MAX_BYTES } from '@/shared/contracts/users';

/**
 * One definition of "an acceptable avatar file" for both faces the member owns:
 * the account's and the assistant's (ADR-0228). The two endpoints share these
 * rules rather than three hundred words each, so a format or size the account
 * accepts is never refused by the assistant editor.
 */

/** The uploaded image is not an accepted avatar, or is too large. */
export class AvatarValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AvatarValidationError';
  }
}

export async function prepareAvatarFile(file: File): Promise<File> {
  if (!(AVATAR_ALLOWED_MIME_TYPES as readonly string[]).includes(file.type)) {
    throw new AvatarValidationError(ACCOUNT_PROFILE_SERVER_COPY.invalidImage);
  }
  if (file.size > AVATAR_MAX_BYTES) {
    throw new AvatarValidationError(ACCOUNT_PROFILE_SERVER_COPY.imageTooLarge);
  }

  const prepared = await prepareBoundedImage(file, IMAGE_MAX_PIXELS, AVATAR_MAX_EDGE_PX);
  if (!prepared.accepted) {
    throw new AvatarValidationError(
      prepared.reason === 'pixels' ? IMAGE_PIXEL_REFUSAL : ACCOUNT_PROFILE_SERVER_COPY.invalidImage
    );
  }
  return prepared.file;
}
