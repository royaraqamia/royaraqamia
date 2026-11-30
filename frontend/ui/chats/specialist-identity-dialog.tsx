'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import {
  getAssistantIdentity,
  removeAssistantAvatar,
  saveAssistantIdentity,
  uploadAssistantAvatar,
} from '@/frontend/api/assistant-identity';
import { cn } from '@/frontend/shared/cn';
import { Button } from '@/frontend/ui/primitives/button';
import { Dialog, DialogContent, DialogTitle } from '@/frontend/ui/primitives/dialog';
import { Input } from '@/frontend/ui/primitives/input';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import { DialogActions } from '@/frontend/ui/shared/dialog-actions';
import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';
import {
  ASSISTANT_DEFAULT_VOICE,
  ASSISTANT_KEY_DEFAULT,
  ASSISTANT_NAME_MAX,
  ASSISTANT_NOTE_MAX,
  ASSISTANT_VOICES,
  AssistantNameSchema,
  type AssistantIdentity,
  type AssistantTone,
  type AssistantVoice,
} from '@/shared/contracts/assistant-identity';
import { AVATAR_ALLOWED_MIME_TYPES, AVATAR_MAX_BYTES } from '@/shared/contracts/users';

import { CHAT_THREAD_COPY } from './chat-thread-copy';

const VOICE_LABELS: Record<AssistantVoice, string> = {
  feminine: CHAT_THREAD_COPY.voiceFeminine,
  masculine: CHAT_THREAD_COPY.voiceMasculine,
};

const TONE_LABELS: Record<AssistantTone, string> = {
  default: CHAT_THREAD_COPY.toneDefault,
  concise: CHAT_THREAD_COPY.toneConcise,
  warm: CHAT_THREAD_COPY.toneWarm,
  formal: CHAT_THREAD_COPY.toneFormal,
};

const TONES: readonly AssistantTone[] = ['default', 'concise', 'warm', 'formal'];

const dialogClassName =
  'sm:max-w-md w-[calc(100%-2rem)] mx-auto p-6 sm:p-8 rounded-2xl sm:rounded-3xl border border-border/80 bg-background shadow-2xl';

/**
 * The chat header's identity editor (ADR-0234 decision 5, team spec surface 2).
 *
 * One component serves the general assistant and every specialist; the only
 * difference is the key in the request. The dialog is the temporary thread
 * action until the team hub lands, and it writes the whole identity in one PUT,
 * so a failed save leaves no half-written row. The face is a separate request
 * for the same key: replacing it deletes only that key's previous object.
 */
export function SpecialistIdentityDialog({
  open,
  onOpenChange,
  assistantKey,
  displayName,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  assistantKey: string;
  /** The name to put in the scope sentence before the member renames it. */
  displayName: string;
  onSaved?: (identity: AssistantIdentity) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [identity, setIdentity] = useState<AssistantIdentity | null>(null);
  const [nameValue, setNameValue] = useState('');
  const [voiceValue, setVoiceValue] = useState<AssistantVoice>(ASSISTANT_DEFAULT_VOICE);
  const [toneValue, setToneValue] = useState<AssistantTone>('default');
  const [noteValue, setNoteValue] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const seed = useCallback((next: AssistantIdentity) => {
    setIdentity(next);
    setNameValue(next.customName ?? '');
    setVoiceValue(next.voice);
    setToneValue(next.tone);
    setNoteValue(next.note ?? '');
    setNameError(null);
  }, []);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoadError(null);
    void getAssistantIdentity(assistantKey)
      .then((result) => {
        if (!alive) return;
        if (!result.success || !result.identity) {
          setLoadError(result.error ?? CHAT_THREAD_COPY.loadFailed);
          return;
        }
        seed(result.identity);
      })
      .catch(() => {
        if (alive) setLoadError(CHAT_THREAD_COPY.loadFailed);
      });
    return () => {
      alive = false;
    };
  }, [open, assistantKey, seed]);

  const isGeneral = assistantKey === ASSISTANT_KEY_DEFAULT;
  const scope = isGeneral
    ? CHAT_THREAD_COPY.identityEverywhereGeneral.replace('{name}', displayName)
    : CHAT_THREAD_COPY.identityEverywhere.replace('{name}', displayName);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!identity || saving) return;

    const trimmed = nameValue.trim();
    if (trimmed !== '') {
      const parsed = AssistantNameSchema.safeParse(nameValue);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        setNameError(
          issue?.code === 'too_big'
            ? CHAT_THREAD_COPY.identityNameTooLong
            : issue?.code === 'too_small'
              ? CHAT_THREAD_COPY.identityNameRequired
              : issue?.message === 'هذا الاسم محجوز'
                ? CHAT_THREAD_COPY.identityReserved
                : (issue?.message ?? CHAT_THREAD_COPY.identityInvalidName)
        );
        return;
      }
    }

    setNameError(null);
    setSaving(true);
    try {
      const result = await saveAssistantIdentity(
        {
          name: trimmed === '' ? null : trimmed,
          avatarVariant: identity.avatarVariant,
          voice: voiceValue,
          tone: toneValue,
          note: noteValue.trim() === '' ? null : noteValue.trim(),
        },
        assistantKey
      );
      if (!result.success || !result.identity) {
        setNameError(result.error ?? CHAT_THREAD_COPY.identitySaveFailed);
        return;
      }
      seed(result.identity);
      onSaved?.(result.identity);
      onOpenChange(false);
      toast.success(CHAT_THREAD_COPY.identitySaved);
    } catch {
      setNameError(CHAT_THREAD_COPY.identitySaveFailed);
    } finally {
      setSaving(false);
    }
  }

  async function upload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!(AVATAR_ALLOWED_MIME_TYPES as readonly string[]).includes(file.type)) {
      toast.error(CHAT_THREAD_COPY.avatarInvalid);
      return;
    }
    if (file.size > AVATAR_MAX_BYTES) {
      toast.error(CHAT_THREAD_COPY.avatarTooLarge);
      return;
    }
    setUploading(true);
    try {
      const result = await uploadAssistantAvatar(file, assistantKey);
      if (!result.success || !result.identity) {
        toast.error(result.error ?? CHAT_THREAD_COPY.avatarFailed);
        return;
      }
      seed(result.identity);
      onSaved?.(result.identity);
      toast.success(CHAT_THREAD_COPY.avatarSaved);
    } catch {
      toast.error(CHAT_THREAD_COPY.avatarFailed);
    } finally {
      setUploading(false);
    }
  }

  async function remove() {
    setRemoving(true);
    try {
      const result = await removeAssistantAvatar(assistantKey);
      if (!result.success || !result.identity) {
        toast.error(result.error ?? CHAT_THREAD_COPY.avatarRemoveFailed);
        return;
      }
      seed(result.identity);
      onSaved?.(result.identity);
      toast.success(CHAT_THREAD_COPY.avatarRemoved);
    } catch {
      toast.error(CHAT_THREAD_COPY.avatarRemoveFailed);
    } finally {
      setRemoving(false);
      setConfirmRemove(false);
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setNameError(null);
          onOpenChange(next);
        }}
      >
        <DialogContent
          hideClose
          aria-describedby={undefined}
          className={cn(dialogClassName, 'gap-0')}
        >
          <DialogTitle className="sr-only">
            {isGeneral ? CHAT_THREAD_COPY.identityEdit : CHAT_THREAD_COPY.specialistEdit}
          </DialogTitle>

          {loadError ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {loadError}
            </p>
          ) : (
            <form onSubmit={save} className="space-y-4">
              <div className="space-y-2.5">
                <label
                  htmlFor={`assistant-name-${assistantKey}`}
                  className="block text-[13px] font-medium text-foreground/80"
                >
                  {CHAT_THREAD_COPY.identityNameLabel}
                </label>
                <Input
                  id={`assistant-name-${assistantKey}`}
                  autoFocus
                  value={nameValue}
                  onChange={(event) => {
                    setNameValue(event.target.value);
                    if (nameError) setNameError(null);
                  }}
                  maxLength={ASSISTANT_NAME_MAX}
                  autoComplete="off"
                  placeholder={identity?.name ?? ''}
                  error={Boolean(nameError)}
                  aria-label={CHAT_THREAD_COPY.identityNameLabel}
                />
                <p className="text-xs text-muted-foreground">{CHAT_THREAD_COPY.identityNameHint}</p>
                <p className="text-xs text-muted-foreground">{scope}</p>
              </div>

              <fieldset className="space-y-2.5 border-t border-border/50 pt-4">
                <legend className="block text-[13px] font-medium text-foreground/80">
                  {CHAT_THREAD_COPY.voiceLabel}
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  {ASSISTANT_VOICES.map((voice) => (
                    <label
                      key={voice}
                      className={cn(
                        'flex h-11 cursor-pointer items-center justify-center rounded-xl border text-sm font-bold transition-safe duration-200 ease-out',
                        'focus-within:ring-2 focus-within:ring-primary/30',
                        voiceValue === voice
                          ? 'border-primary/50 bg-primary/10 text-primary'
                          : 'border-border/60 bg-background text-foreground hover:border-primary/30 hover:bg-primary/5'
                      )}
                    >
                      <input
                        type="radio"
                        name={`assistant-voice-${assistantKey}`}
                        value={voice}
                        checked={voiceValue === voice}
                        onChange={() => setVoiceValue(voice)}
                        className="sr-only"
                      />
                      {VOICE_LABELS[voice]}
                    </label>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">{CHAT_THREAD_COPY.voiceHint}</p>
              </fieldset>

              <fieldset className="space-y-2.5 border-t border-border/50 pt-4">
                <legend className="block text-[13px] font-medium text-foreground/80">
                  {CHAT_THREAD_COPY.toneLabel}
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  {TONES.map((tone) => (
                    <label
                      key={tone}
                      className={cn(
                        'flex h-11 cursor-pointer items-center justify-center rounded-xl border text-sm font-bold transition-safe duration-200 ease-out',
                        'focus-within:ring-2 focus-within:ring-primary/30',
                        toneValue === tone
                          ? 'border-primary/50 bg-primary/10 text-primary'
                          : 'border-border/60 bg-background text-foreground hover:border-primary/30 hover:bg-primary/5'
                      )}
                    >
                      <input
                        type="radio"
                        name={`assistant-tone-${assistantKey}`}
                        value={tone}
                        checked={toneValue === tone}
                        onChange={() => setToneValue(tone)}
                        className="sr-only"
                      />
                      {TONE_LABELS[tone]}
                    </label>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">{CHAT_THREAD_COPY.toneHint}</p>
              </fieldset>

              <div className="space-y-2.5 border-t border-border/50 pt-4">
                <label
                  htmlFor={`assistant-note-${assistantKey}`}
                  className="block text-[13px] font-medium text-foreground/80"
                >
                  {CHAT_THREAD_COPY.noteLabel}
                </label>
                <Input
                  id={`assistant-note-${assistantKey}`}
                  value={noteValue}
                  onChange={(event) => setNoteValue(event.target.value)}
                  maxLength={ASSISTANT_NOTE_MAX}
                  autoComplete="off"
                  placeholder={CHAT_THREAD_COPY.notePlaceholder}
                  aria-label={CHAT_THREAD_COPY.noteLabel}
                />
                <p className="text-xs text-muted-foreground">{CHAT_THREAD_COPY.noteHint}</p>
              </div>

              <div className="space-y-2.5 border-t border-border/50 pt-4">
                <p className="text-[13px] font-medium text-foreground/80">
                  {CHAT_THREAD_COPY.avatarTitle}
                </p>
                <p className="text-xs text-muted-foreground">{CHAT_THREAD_COPY.avatarLimit}</p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={AVATAR_ALLOWED_MIME_TYPES.join(',')}
                  onChange={upload}
                  className="hidden"
                  aria-label={CHAT_THREAD_COPY.avatarTitle}
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading || removing}
                  >
                    {uploading
                      ? CHAT_THREAD_COPY.avatarUploading
                      : identity?.avatarUrl
                        ? CHAT_THREAD_COPY.avatarChange
                        : CHAT_THREAD_COPY.avatarUpload}
                  </Button>
                  {identity?.avatarUrl && (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setConfirmRemove(true)}
                      disabled={uploading || removing}
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      {removing ? CHAT_THREAD_COPY.avatarRemoving : CHAT_THREAD_COPY.avatarRemove}
                    </Button>
                  )}
                </div>
                <p className="sr-only">
                  {identity?.avatarUrl ? CHAT_THREAD_COPY.avatarEdit : CHAT_THREAD_COPY.avatarAdd}
                </p>
              </div>

              {nameError && (
                <p className="text-xs font-medium text-destructive" role="alert">
                  {nameError}
                </p>
              )}

              <DialogActions
                onCancel={() => onOpenChange(false)}
                cancelLabel={CHAT_THREAD_COPY.cancel}
              >
                <HeroCtaButton type="submit" disabled={saving || !identity}>
                  {saving ? CHAT_THREAD_COPY.identitySaving : CHAT_THREAD_COPY.save}
                </HeroCtaButton>
              </DialogActions>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmRemove}
        title={CHAT_THREAD_COPY.avatarRemove}
        message={CHAT_THREAD_COPY.avatarRemoveMessage}
        confirmLabel={CHAT_THREAD_COPY.avatarRemoveConfirm}
        cancelLabel={CHAT_THREAD_COPY.cancel}
        variant="danger"
        isConfirming={removing}
        onConfirm={() => void remove()}
        onCancel={() => setConfirmRemove(false)}
      />
    </>
  );
}
