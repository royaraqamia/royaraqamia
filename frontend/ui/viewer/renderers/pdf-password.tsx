'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';

import { FILE_VIEWER_COPY } from '../file-viewer-copy';

/**
 * The password gate for an encrypted PDF. It replaces the generic failure
 * overlay so a reader knows the document is simply locked and can try again;
 * the password lives only in this component's memory for the load attempt.
 */
export function ViewerPdfPassword({
  reason,
  onSubmit,
  onCancel,
}: {
  reason: 'needed' | 'incorrect';
  onSubmit: (password: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState('');
  const [shown, setShown] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const hintId = useId();

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (value.length === 0) return;
    onSubmit(value);
  }

  return (
    <div className="flex h-full w-full items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-border/60 bg-card/90 p-5 shadow-sm"
      >
        <div className="flex items-center gap-2">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
            <Lock size={17} aria-hidden="true" />
          </span>
          <h2 className="text-sm font-bold text-foreground">{FILE_VIEWER_COPY.passwordTitle}</h2>
        </div>
        <p
          id={hintId}
          className={`text-xs ${reason === 'incorrect' ? 'text-destructive' : 'text-muted-foreground'}`}
          role={reason === 'incorrect' ? 'alert' : undefined}
        >
          {reason === 'incorrect'
            ? FILE_VIEWER_COPY.passwordIncorrect
            : FILE_VIEWER_COPY.passwordPrompt}
        </p>

        <label htmlFor={inputId} className="text-xs font-medium text-foreground">
          {FILE_VIEWER_COPY.passwordLabel}
        </label>
        <div className="relative">
          <input
            ref={inputRef}
            id={inputId}
            name="pdf-password"
            type={shown ? 'text' : 'password'}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            autoComplete="off"
            dir="auto"
            aria-invalid={reason === 'incorrect'}
            aria-describedby={hintId}
            className="h-10 w-full rounded-xl border border-border/70 bg-background px-3 pe-10 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          />
          <button
            type="button"
            onClick={() => setShown((current) => !current)}
            aria-label={shown ? FILE_VIEWER_COPY.passwordHide : FILE_VIEWER_COPY.passwordShow}
            aria-pressed={shown}
            className="absolute inset-y-0 end-1 my-auto grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {shown ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
          </button>
        </div>

        <div className="mt-1 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-full px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {FILE_VIEWER_COPY.passwordCancel}
          </button>
          <button
            type="submit"
            disabled={value.length === 0}
            className="rounded-full bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {FILE_VIEWER_COPY.passwordSubmit}
          </button>
        </div>
      </form>
    </div>
  );
}
