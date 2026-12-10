import { arabicCountForm, type ArabicCountForm } from '@/shared/text/arabic-count';

/**
 * The follow surface's own words, outside the button.
 *
 * The control itself (`follow-button.tsx`) reads the generated
 * `follow-button-copy.ts`: the app draws the same button, so those strings are
 * one source for both clients (`shared/copy/follow-button.json`). What stays
 * here is what only the site draws today - the two private lists and their
 * counts - because the copy pipeline names one component per surface, and a
 * row whose strings no single component renders is copy that goes stale. When
 * the app draws the lists, these move the same way the button's already did.
 */
export const FOLLOW_COPY = {
  followers: 'المتابِعون',
  following: 'المتابَعون',
  followersListTitle: 'المتابِعون',
  followingListTitle: 'المتابَعون',
  followersEmpty: 'لا يوجد متابِعون بعد.',
  followingEmpty: 'لا يوجد متابَعون بعد.',
  listLoadFailed: 'تعذَّر تحميل القائمة. أعد المحاولة.',
  listPrivate: 'هذه القائمة خاصة بصاحب الحساب.',
  /**
   * The profile's «يتابعك» line (ADR-0201): the member follows the viewer, and
   * when both edges exist the sentence says the relationship rather than one
   * direction of it. Same rule as the counts above - this module is the site's
   * words until the app draws the same badge, and then they move to
   * `shared/copy/` the way the button's already did.
   */
  followsYou: 'يتابعك',
  mutual: 'تتابعان بعضكما',
} as const;

export type CountKind = 'follower' | 'following';

const COUNT_WORDS: Record<CountKind, Record<ArabicCountForm, string>> = {
  follower: {
    one: 'متابِع',
    two: 'متابِعان',
    few: '{count} متابعين',
    many: '{count} متابِعًا',
    other: '{count} متابِع',
  },
  following: {
    one: 'متابَع',
    two: 'متابَعان',
    few: '{count} متابَعين',
    many: '{count} متابَعًا',
    other: '{count} متابَع',
  },
};

/**
 * A count in words: «متابِع واحد»، «متابِعان»، «3 متابعين»، «11 متابِعًا».
 *
 * The number is substituted as ASCII digits through `formatCount`, and the
 * one/two forms drop it entirely - Arabic counts one and two without a numeral
 * - which is why they read as «متابِع واحد» and «متابِعان» rather than "1 متابِع".
 */
export function followCountLabel(count: number, kind: CountKind): string {
  const form = arabicCountForm(count);
  const words = COUNT_WORDS[kind][form];

  if (form === 'one') return kind === 'follower' ? 'متابِع واحد' : 'متابَع واحد';
  if (form === 'two') return words;
  return words.replace('{count}', count.toLocaleString('en-US'));
}
