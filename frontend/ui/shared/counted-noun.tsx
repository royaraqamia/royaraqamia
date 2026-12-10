import { arabicCountForm, type ArabicCountForms } from '@/shared/text/arabic-count';

/**
 * A counted noun with its numeral drawn in the digits font.
 *
 * The copy declares the five forms, and only the ones that print a numeral carry
 * `{count}` (ADR-0104: the words belong to the copy file, the form to the rule).
 * Splitting on the placeholder keeps the number its own element — Aref Ruqaa
 * through `font-heading`, as every other read-only figure on the page — instead
 * of turning it into part of a string.
 */
export function CountedNoun({
  count,
  forms,
  numeralClassName = 'font-heading',
}: {
  count: number;
  forms: ArabicCountForms;
  numeralClassName?: string;
}) {
  const text = forms[arabicCountForm(count)];
  const at = text.indexOf('{count}');

  if (at === -1) return <>{text}</>;

  return (
    <>
      {text.slice(0, at)}
      <span className={numeralClassName}>{count.toLocaleString('en-US')}</span>
      {text.slice(at + '{count}'.length)}
    </>
  );
}
