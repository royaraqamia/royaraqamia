'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { QURAN_PAGE_COUNT } from '@/shared/contracts/quran-pages';
import { QURAN_INDEX_COPY } from './quran-index-copy';
import { toLatinDigits } from '@/shared/contracts/text';

/**
 * «انتقل إلى صفحة»: a printed page number, answered with the page itself (P5).
 *
 * A page number is a thing a reader already knows, and since ADR-0266 it opens
 * the printed page it names rather than jumping to that page's first Ayah inside
 * the sura. The page's own URL is the one that shows the whole page, including
 * the tail of the previous sura and the head of the next.
 *
 * The field is `type="text"` on purpose: an `<input type="number">` discards the
 * Arabic-Indic digits an Arabic-locale keyboard produces, so the reader would type a
 * page and be told it is out of range. `inputMode="numeric"` still asks a phone for
 * the number pad, and the range is checked here instead of by the browser.
 */
export function PageJump({
  label = QURAN_INDEX_COPY.pageJumpLabel,
  placeholder = QURAN_INDEX_COPY.pageJumpPlaceholder,
  submit: submitLabel = QURAN_INDEX_COPY.pageJumpSubmit,
  error = QURAN_INDEX_COPY.pageJumpError,
}: {
  /** The four strings, from `shared/copy/quran-index.json`. */
  label?: string;
  placeholder?: string;
  submit?: string;
  error?: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const page = Number(toLatinDigits(value).trim());
    if (!Number.isInteger(page) || page < 1 || page > QURAN_PAGE_COUNT) {
      setInvalid(true);
      return;
    }

    setInvalid(false);
    router.push(`/quran/page/${page}`);
  };

  return (
    <form
      onSubmit={submit}
      className="page-jump"
      data-visual="quran-page-jump"
      aria-label={label}
      // The field's own message is Arabic and says the range; the browser's bubble
      // would speak the page's language and stop at the first control.
      noValidate
    >
      <label htmlFor="quran-page" className="page-jump-label">
        {label}
      </label>
      <div className="page-jump-row">
        <input
          id="quran-page"
          name="page"
          type="text"
          inputMode="numeric"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setInvalid(false);
          }}
          data-visual="quran-page-jump-field"
          placeholder={placeholder.replace('{max}', String(QURAN_PAGE_COUNT))}
          aria-invalid={invalid}
          aria-describedby={invalid ? 'quran-page-error' : undefined}
          className="page-jump-field"
        />
        <button type="submit" data-visual="quran-page-jump-submit" className="page-jump-submit">
          {submitLabel}
        </button>
      </div>
      {invalid ? (
        <p id="quran-page-error" className="page-jump-error" role="alert">
          {error.replace('{max}', String(QURAN_PAGE_COUNT))}
        </p>
      ) : null}
    </form>
  );
}
