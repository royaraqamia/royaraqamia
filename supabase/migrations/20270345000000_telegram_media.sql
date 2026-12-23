-- Phase 3 of the member Telegram door (ADR 0301): inbound voice/photo and
-- outbound generated media.
--
-- Inbound: the webhook stores the Telegram file id and kind; the worker
-- downloads the file, puts it in the private chat-attachments bucket and opens
-- the turn with the same attachment input the site uses.
-- Outbound: an outbox row may carry media descriptors whose bytes the sender
-- reads from the same bucket and uploads to Telegram.

alter table public.telegram_updates
  add column if not exists media_kind text,
  add column if not exists file_id text,
  add column if not exists media_mime text,
  add column if not exists media_duration integer;

alter table public.telegram_outbox
  add column if not exists media jsonb;
