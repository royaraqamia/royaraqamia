-- ============================================================
-- The one-minute voice note is enforced at the object, not the request
--
-- `ChatAttachmentInputSchema` refuses a WAV over the recorder's bound from the
-- client's `byteSize`, but that number arrives in the request body: a crafted
-- client can declare a small one for a long object. The quota trigger already
-- replaces `byte_size` with `storage.objects.metadata->>'size'`; this trigger
-- applies the same rule to the recorder's container. An MP3, M4A or OGG is an
-- audio message and keeps its own (much larger) attachment ceiling.
--
-- 1,952,044 bytes = 44-byte WAV header + 61 seconds at 16 kHz mono 16-bit. The
-- extra second is the encoder's tolerance: the recorder stops on a 100 ms tick
-- and `toWav` rounds the frame count up, so a sixty-second note can weigh a few
-- milliseconds more than the exact one-minute bound. It is not a second minute
-- of speech.
--
-- Rollback:
--   drop trigger if exists trg_chat_attachment_voice_note_ceiling on public.chat_attachments;
--   drop function if exists private.enforce_chat_voice_note_ceiling();
-- ============================================================

create or replace function private.enforce_chat_voice_note_ceiling()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_stored bigint;
begin
  -- The recorder's container, in the spellings the browsers and the app use.
  -- Keep the list in step with `chatAttachmentIsVoiceNote` in the chat contract.
  if new.mime_type not in ('audio/wav', 'audio/x-wav', 'audio/wave') then
    return new;
  end if;

  select case
           when o.metadata->>'size' ~ '^[0-9]{1,18}$'
             then (o.metadata->>'size')::bigint
         end
    into v_stored
    from storage.objects o
   where o.bucket_id = 'chat-attachments'
     and o.name = new.storage_path;

  -- A missing object is the quota trigger's refusal, not this one: it names the
  -- size that Storage never recorded.
  if v_stored is not null and v_stored > 1952044 then
    raise exception 'chat voice note is too long' using errcode = '53400';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_chat_voice_note_ceiling()
  from public, anon, authenticated;

drop trigger if exists trg_chat_attachment_voice_note_ceiling on public.chat_attachments;
create trigger trg_chat_attachment_voice_note_ceiling
  before insert on public.chat_attachments
  for each row execute function private.enforce_chat_voice_note_ceiling();
