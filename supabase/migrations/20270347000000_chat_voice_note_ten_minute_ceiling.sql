-- ============================================================
-- The ten-minute voice note is enforced at the object, not the request
--
-- `ChatAttachmentInputSchema` and the recorder now carry a ten-minute
-- safety ceiling, and the turn transcribes longer clips in one-minute chunks.
-- The previous object trigger refused any WAV over 1,952,044 bytes (one
-- minute), so the stored object would still reject a longer note before the
-- worker could read it.
--
-- 19,232,044 bytes = 44-byte WAV header + 601 seconds at 16 kHz mono 16-bit.
-- The extra second is the recorder's tolerance: the recorder stops on a 100 ms
-- tick and `toWav` rounds the frame count up. It is not an eleventh minute.
-- The member's own per-file allowance still bounds what Storage accepts.
--
-- Rollback:
--   recreate private.enforce_chat_voice_note_ceiling() from
--   20270303000000_chat_voice_note_ceiling.sql (1952044 ceiling).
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
  if v_stored is not null and v_stored > 19232044 then
    raise exception 'chat voice note is too long' using errcode = '53400';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_chat_voice_note_ceiling()
  from public, anon, authenticated;
