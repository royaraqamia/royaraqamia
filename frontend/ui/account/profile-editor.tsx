'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { Camera, Loader2, Pencil, User } from 'lucide-react';
import { toast } from 'sonner';

import { cn } from '@/frontend/shared/cn';
import { Input } from '@/frontend/ui/primitives/input';
import { Textarea } from '@/frontend/ui/primitives/textarea';
import { Dialog, DialogContent, DialogTitle } from '@/frontend/ui/primitives/dialog';
import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';
import { DialogActions } from '@/frontend/ui/shared/dialog-actions';
import { AvatarUploadDialog } from '@/frontend/ui/shared/avatar-upload-dialog';
import { useSession } from '@/frontend/state/session-provider';
import { removeAvatar, updateBio, updateGender, updateName, uploadAvatar } from '@/frontend/api/me';
import { PROFILE_CARD_COPY } from './profile-card-copy';
import {
  AVATAR_ALLOWED_MIME_TYPES,
  AVATAR_MAX_BYTES,
  ProfileBioSchema,
  ProfileNameSchema,
  type MemberGender,
} from '@/shared/contracts/users';

interface ProfileEditorProps {
  userName: string | null;
  userEmail: string | null;
  avatarUrl: string | null;
  bio: string | null;
  gender: MemberGender | null;
}

const iconButtonClasses =
  'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-card/60 text-foreground transition-safe duration-150 ease-out hover:bg-primary/10 hover:text-primary hover:border-primary/30 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-50 disabled:pointer-events-none';

const dialogClassName =
  'sm:max-w-md w-[calc(100%-2rem)] mx-auto p-6 sm:p-8 rounded-2xl sm:rounded-3xl border border-border/80 bg-background shadow-2xl';

/**
 * The signed-in member's profile card. The name, the public bio and the avatar
 * (upload / replace / remove) each have their own dialog, triggered from the
 * card. The profile row is the source of truth; after every successful write we
 * ask the session to re-read it so the header and community surfaces pick it up.
 *
 * The words come from `shared/copy/account-profile.json` through
 * [PROFILE_CARD_COPY] (#946), so the app's card is the same card rather than a
 * second set of Arabic that renders alike and compares unequal (ADR-0098).
 */
export function ProfileEditor({ userName, userEmail, avatarUrl, bio, gender }: ProfileEditorProps) {
  const { refreshProfile } = useSession();

  const [nameDialogOpen, setNameDialogOpen] = useState(false);
  const [nameValue, setNameValue] = useState(userName ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);

  const [bioDialogOpen, setBioDialogOpen] = useState(false);
  const [bioValue, setBioValue] = useState(bio ?? '');
  const [bioError, setBioError] = useState<string | null>(null);
  const [savingBio, setSavingBio] = useState(false);

  const [savingGender, setSavingGender] = useState(false);

  const [avatarDialogOpen, setAvatarDialogOpen] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [removingAvatar, setRemovingAvatar] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  useEffect(() => {
    setBioValue(bio ?? '');
  }, [bio]);

  const showAvatar = Boolean(avatarUrl) && !imageFailed;

  const openNameDialog = () => {
    setNameValue(userName ?? '');
    setNameError(null);
    setNameDialogOpen(true);
  };

  const closeNameDialog = () => {
    setNameDialogOpen(false);
    setNameError(null);
  };

  const openBioDialog = () => {
    setBioValue(bio ?? '');
    setBioError(null);
    setBioDialogOpen(true);
  };

  const closeBioDialog = () => {
    setBioDialogOpen(false);
    setBioError(null);
  };

  const saveBio = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const parsed = ProfileBioSchema.safeParse(bioValue);
    if (!parsed.success) {
      setBioError(PROFILE_CARD_COPY.bioTooLong);
      return;
    }

    setBioError(null);
    setSavingBio(true);
    try {
      const result = await updateBio(parsed.data);
      if (!result.success) {
        setBioError(result.error ?? PROFILE_CARD_COPY.bioFailed);
        return;
      }
      await refreshProfile();
      setBioDialogOpen(false);
      toast.success(PROFILE_CARD_COPY.bioSaved);
    } catch (error) {
      setBioError(error instanceof Error ? error.message : PROFILE_CARD_COPY.bioFailed);
    } finally {
      setSavingBio(false);
    }
  };

  const chooseGender = async (value: string) => {
    const next: MemberGender | null = value === 'feminine' || value === 'masculine' ? value : null;
    if (next === gender || savingGender) return;

    setSavingGender(true);
    try {
      const result = await updateGender(next);
      if (!result.success) {
        toast.error(result.error ?? PROFILE_CARD_COPY.genderFailed);
        return;
      }
      await refreshProfile();
      toast.success(PROFILE_CARD_COPY.genderSaved);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : PROFILE_CARD_COPY.genderFailed);
    } finally {
      setSavingGender(false);
    }
  };

  const saveName = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const parsed = ProfileNameSchema.safeParse(nameValue);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setNameError(
        issue?.code === 'too_small'
          ? PROFILE_CARD_COPY.nameRequired
          : issue?.code === 'too_big'
            ? PROFILE_CARD_COPY.nameTooLong
            : PROFILE_CARD_COPY.invalidName
      );
      return;
    }

    setNameError(null);
    setSavingName(true);
    try {
      const result = await updateName(parsed.data);
      if (!result.success) {
        setNameError(result.error ?? PROFILE_CARD_COPY.nameFailed);
        return;
      }
      await refreshProfile();
      setNameDialogOpen(false);
      toast.success(PROFILE_CARD_COPY.nameSaved);
    } catch (error) {
      setNameError(error instanceof Error ? error.message : PROFILE_CARD_COPY.nameFailed);
    } finally {
      setSavingName(false);
    }
  };

  const handleFileSelect = async (file: File) => {
    if (!(AVATAR_ALLOWED_MIME_TYPES as readonly string[]).includes(file.type)) {
      toast.error(PROFILE_CARD_COPY.invalidImage);
      return;
    }
    if (file.size > AVATAR_MAX_BYTES) {
      toast.error(PROFILE_CARD_COPY.imageTooLarge);
      return;
    }

    setUploadingAvatar(true);
    try {
      const result = await uploadAvatar(file);
      if (!result.success) {
        toast.error(result.error ?? PROFILE_CARD_COPY.avatarFailed);
        return;
      }
      await refreshProfile();
      setAvatarDialogOpen(false);
      toast.success(PROFILE_CARD_COPY.avatarSaved);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : PROFILE_CARD_COPY.avatarFailed);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setRemovingAvatar(true);
    try {
      const result = await removeAvatar();
      if (!result.success) {
        toast.error(result.error ?? PROFILE_CARD_COPY.avatarRemoveFailed);
        return;
      }
      await refreshProfile();
      setAvatarDialogOpen(false);
      toast.success(PROFILE_CARD_COPY.avatarRemoved);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : PROFILE_CARD_COPY.avatarRemoveFailed);
    } finally {
      setRemovingAvatar(false);
    }
  };

  return (
    <section
      data-visual="account-profile-card"
      className="flex items-center gap-4 rounded-2xl border border-border/50 bg-card/60 p-4 sm:p-5"
    >
      <button
        type="button"
        data-visual="account-profile-avatar"
        onClick={() => setAvatarDialogOpen(true)}
        aria-label={showAvatar ? PROFILE_CARD_COPY.editAvatar : PROFILE_CARD_COPY.addAvatar}
        className="group relative h-14 w-14 shrink-0 rounded-full transition-transform duration-200 hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <span className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-full border border-primary/20 bg-primary/10 text-lg font-bold text-primary">
          {userName ? userName.charAt(0).toUpperCase() : <User size={24} />}
          {showAvatar && (
            <Image
              src={avatarUrl!}
              alt=""
              width={56}
              height={56}
              unoptimized
              onError={() => setImageFailed(true)}
              className="absolute inset-0 h-full w-full object-cover"
            />
          )}
          {uploadingAvatar && (
            <span className="absolute inset-0 flex items-center justify-center bg-background/70">
              <Loader2 className="size-5 animate-spin text-primary" aria-hidden="true" />
            </span>
          )}
        </span>
        <span className="absolute -bottom-0.5 -inset-e-0.5 flex size-5 items-center justify-center rounded-full border border-selected/20 bg-selected text-selected-foreground shadow-sm transition-transform duration-200 group-hover:scale-110">
          <Camera className="size-3" aria-hidden="true" />
        </span>
      </button>

      <div className="min-w-0 flex-1 text-start">
        <div className="flex items-center gap-1.5">
          <p
            data-visual="account-profile-name"
            className="truncate text-base sm:text-lg font-bold text-foreground"
          >
            {userName || userEmail || PROFILE_CARD_COPY.defaultName}
          </p>
          <button
            type="button"
            onClick={openNameDialog}
            aria-label={PROFILE_CARD_COPY.editName}
            className={cn(iconButtonClasses, 'h-7 w-7 rounded-lg')}
          >
            <Pencil className="size-3.5" aria-hidden="true" />
          </button>
        </div>
        <p
          data-visual="account-profile-email"
          className="truncate text-xs sm:text-sm text-muted-foreground"
        >
          {userEmail || PROFILE_CARD_COPY.activeAccount}
        </p>
        <div className="mt-1 flex items-start gap-1.5">
          <p
            className={cn(
              'line-clamp-2 min-w-0 flex-1 text-xs sm:text-sm',
              bio?.trim() ? 'text-foreground/80' : 'text-muted-foreground'
            )}
          >
            {bio?.trim() || PROFILE_CARD_COPY.noBio}
          </p>
          <button
            type="button"
            onClick={openBioDialog}
            aria-label={bio?.trim() ? PROFILE_CARD_COPY.editBio : PROFILE_CARD_COPY.addBio}
            className={cn(iconButtonClasses, 'h-6 w-6 rounded-lg')}
          >
            <Pencil className="size-3" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
          <label htmlFor="profile-gender" className="text-xs font-medium text-foreground/80">
            {PROFILE_CARD_COPY.genderLabel}
          </label>
          <select
            id="profile-gender"
            value={gender ?? ''}
            disabled={savingGender}
            onChange={(event) => void chooseGender(event.target.value)}
            aria-label={PROFILE_CARD_COPY.genderLabel}
            className="rounded-md border border-border/60 bg-background px-1.5 py-0.5 text-xs"
          >
            <option value="">{PROFILE_CARD_COPY.genderUnset}</option>
            <option value="feminine">{PROFILE_CARD_COPY.genderFeminine}</option>
            <option value="masculine">{PROFILE_CARD_COPY.genderMasculine}</option>
          </select>
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">{PROFILE_CARD_COPY.genderHint}</p>
      </div>

      <Dialog
        open={nameDialogOpen}
        onOpenChange={(open) => {
          if (!open) closeNameDialog();
        }}
      >
        <DialogContent
          hideClose
          aria-describedby={undefined}
          className={cn(dialogClassName, 'gap-0')}
        >
          <DialogTitle className="sr-only">{PROFILE_CARD_COPY.editName}</DialogTitle>

          <form onSubmit={saveName} className="space-y-4">
            <div className="space-y-2.5">
              <label
                htmlFor="profile-name"
                className="block text-[13px] font-medium text-foreground/80"
              >
                {PROFILE_CARD_COPY.nameLabel}
              </label>
              <Input
                id="profile-name"
                autoFocus
                value={nameValue}
                onChange={(event) => {
                  setNameValue(event.target.value);
                  if (nameError) setNameError(null);
                }}
                maxLength={80}
                autoComplete="name"
                error={Boolean(nameError)}
                aria-label={PROFILE_CARD_COPY.nameLabel}
              />
            </div>
            {nameError && (
              <p className="text-xs font-medium text-destructive" role="alert">
                {nameError}
              </p>
            )}
            <DialogActions onCancel={closeNameDialog}>
              <HeroCtaButton type="submit" disabled={savingName} className="w-full sm:w-auto">
                {savingName ? (
                  <>
                    <Loader2 className="size-4 animate-spin shrink-0" aria-hidden="true" />
                    <span aria-live="polite">{PROFILE_CARD_COPY.saving}</span>
                  </>
                ) : (
                  PROFILE_CARD_COPY.save
                )}
              </HeroCtaButton>
            </DialogActions>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={bioDialogOpen}
        onOpenChange={(open) => {
          if (!open) closeBioDialog();
        }}
      >
        <DialogContent
          hideClose
          aria-describedby={undefined}
          className={cn(dialogClassName, 'gap-0')}
        >
          <DialogTitle className="sr-only">
            {bio?.trim() ? PROFILE_CARD_COPY.editBio : PROFILE_CARD_COPY.addBio}
          </DialogTitle>

          <form onSubmit={saveBio} className="space-y-4">
            <div className="space-y-2.5">
              <label
                htmlFor="profile-bio"
                className="block text-[13px] font-medium text-foreground/80"
              >
                {PROFILE_CARD_COPY.bioLabel}
              </label>
              <Textarea
                id="profile-bio"
                autoFocus
                value={bioValue}
                onChange={(event) => {
                  setBioValue(event.target.value);
                  if (bioError) setBioError(null);
                }}
                maxLength={500}
                showCount
                placeholder={PROFILE_CARD_COPY.bioPlaceholder}
                error={Boolean(bioError)}
                aria-label={PROFILE_CARD_COPY.bioLabel}
              />
              <p className="text-xs text-muted-foreground">{PROFILE_CARD_COPY.bioLimit}</p>
            </div>
            {bioError && (
              <p className="text-xs font-medium text-destructive" role="alert">
                {bioError}
              </p>
            )}
            <DialogActions onCancel={closeBioDialog}>
              <HeroCtaButton type="submit" disabled={savingBio} className="w-full sm:w-auto">
                {savingBio ? (
                  <>
                    <Loader2 className="size-4 animate-spin shrink-0" aria-hidden="true" />
                    <span aria-live="polite">{PROFILE_CARD_COPY.saving}</span>
                  </>
                ) : (
                  PROFILE_CARD_COPY.save
                )}
              </HeroCtaButton>
            </DialogActions>
          </form>
        </DialogContent>
      </Dialog>

      <AvatarUploadDialog
        open={avatarDialogOpen}
        onOpenChange={setAvatarDialogOpen}
        name={userName ?? ''}
        avatarUrl={showAvatar ? avatarUrl : null}
        uploading={uploadingAvatar}
        removing={removingAvatar}
        onUpload={(file) => void handleFileSelect(file)}
        onRemove={() => void handleRemoveAvatar()}
        labels={{
          title: PROFILE_CARD_COPY.avatarTitle,
          limit: PROFILE_CARD_COPY.imageLimit,
          remove: PROFILE_CARD_COPY.removeAvatar,
          uploading: PROFILE_CARD_COPY.uploading,
          removing: PROFILE_CARD_COPY.removing,
          change: PROFILE_CARD_COPY.changeAvatar,
          upload: PROFILE_CARD_COPY.uploadAvatar,
          removeMessage: PROFILE_CARD_COPY.removeMessage,
          confirm: PROFILE_CARD_COPY.confirmDelete,
          cancel: PROFILE_CARD_COPY.cancel,
        }}
      />
    </section>
  );
}
