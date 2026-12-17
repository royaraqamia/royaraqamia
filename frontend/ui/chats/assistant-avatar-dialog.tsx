'use client';

import { AVATAR_MAX_BYTES, AVATAR_ALLOWED_MIME_TYPES } from '@/shared/contracts/users-constants';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

import {
  getAssistantIdentity,
  removeAssistantAvatar,
  uploadAssistantAvatar,
} from '@/frontend/api/assistant-identity';
import { AvatarUploadDialog } from '@/frontend/ui/shared/avatar-upload-dialog';
import { AssistantOrb } from '@/frontend/ui/assistant/assistant-orb';

import { CHAT_THREAD_COPY } from './chat-thread-copy';

/**
 * The assistant's face dialog, drawn from the same component as the account's
 * face. Name, voice, tone and note live in `SpecialistIdentityDialog`; this
 * dialog only writes the object for one assistant key (ADR-0234).
 */
export function AssistantAvatarDialog({
  open,
  onOpenChange,
  assistantKey,
  displayName,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  assistantKey: string;
  displayName: string;
  onSaved?: (avatarUrl: string | null) => void;
}) {
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoadFailed(false);
    void getAssistantIdentity(assistantKey)
      .then((result) => {
        if (!alive) return;
        if (!result.success || !result.identity) {
          setLoadFailed(true);
          return;
        }
        setAvatarUrl(result.identity.avatarUrl ?? null);
      })
      .catch(() => {
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [open, assistantKey]);

  const apply = useCallback(
    (next: string | null) => {
      setAvatarUrl(next);
      onSaved?.(next);
    },
    [onSaved]
  );

  async function upload(file: File) {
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
      apply(result.identity.avatarUrl ?? null);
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
      apply(null);
      toast.success(CHAT_THREAD_COPY.avatarRemoved);
    } catch {
      toast.error(CHAT_THREAD_COPY.avatarRemoveFailed);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <AvatarUploadDialog
      open={open}
      onOpenChange={onOpenChange}
      name={displayName}
      avatarUrl={avatarUrl}
      uploading={uploading}
      removing={removing}
      error={loadFailed ? CHAT_THREAD_COPY.loadFailed : null}
      hint={avatarUrl ? CHAT_THREAD_COPY.avatarEdit : CHAT_THREAD_COPY.avatarAdd}
      onUpload={(file) => void upload(file)}
      onRemove={() => void remove()}
      fallback={<AssistantOrb className="size-16" />}
      labels={{
        title: CHAT_THREAD_COPY.avatarTitle,
        limit: CHAT_THREAD_COPY.avatarLimit,
        remove: CHAT_THREAD_COPY.avatarRemove,
        uploading: CHAT_THREAD_COPY.avatarUploading,
        removing: CHAT_THREAD_COPY.avatarRemoving,
        change: CHAT_THREAD_COPY.avatarChange,
        upload: CHAT_THREAD_COPY.avatarUpload,
        removeMessage: CHAT_THREAD_COPY.avatarRemoveMessage,
        confirm: CHAT_THREAD_COPY.avatarRemoveConfirm,
        cancel: CHAT_THREAD_COPY.cancel,
      }}
    />
  );
}
