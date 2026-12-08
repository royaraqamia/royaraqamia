'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/frontend/ui/primitives/select';
import type { MemberGender } from '@/shared/contracts/users';
import { PROFILE_CARD_COPY } from './profile-card-copy';

/**
 * The gender wording picker, in the site's own dropdown.
 *
 * It lives in its own module so the name dialog can pull it with `next/dynamic`:
 * the control is only drawn once the dialog opens, and Radix Select is a vendor
 * chunk the rest of the app does not need to prefetch on top of the account tab.
 */
export function GenderSelect({
  value,
  disabled,
  onChange,
}: {
  value: MemberGender | null;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value ?? 'unset'} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id="profile-gender" aria-label={PROFILE_CARD_COPY.genderLabel}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="unset">{PROFILE_CARD_COPY.genderUnset}</SelectItem>
        <SelectItem value="feminine">{PROFILE_CARD_COPY.genderFeminine}</SelectItem>
        <SelectItem value="masculine">{PROFILE_CARD_COPY.genderMasculine}</SelectItem>
      </SelectContent>
    </Select>
  );
}
