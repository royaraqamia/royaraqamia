-- ============================================================
-- Chat attachment view cache: server-rendered PDF pages in a private bucket
--
-- The PDF reader can fall back to libunpdf/PDF.js page pictures (served by
-- `/api/chats/.../preview`), but rendering every page on every view repeats
-- the parse and raster cost and leaves the origin's memory budget exposed to
-- a reader paging through a large document. This bucket keeps the rendered
-- PNG pages and their page-count sidecar under the attachment's own object
-- key (`{storagePath}.view-p{n}-r{deg}.png`, `{storagePath}.view.json`).
--
-- The first folder of the view object is still the conversation id, so the
-- same membership helper the attachment bucket uses decides who may read a
-- view. Only the service role writes the derived copies; no bucket quota row
-- is added because a view is a derivative of an attachment already counted
-- against its uploader and the project.
--
-- Rollback:
--   drop policy if exists "Members read chat attachment views" on storage.objects;
--   delete from storage.buckets where id = 'chat-attachment-views';
-- ============================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-attachment-views',
  'chat-attachment-views',
  false,
  10485760,
  array['image/png', 'application/json']
)
on conflict (id) do nothing;

drop policy if exists "Members read chat attachment views" on storage.objects;
create policy "Members read chat attachment views"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'chat-attachment-views'
    and private.chat_is_participant(
      private.chat_attachment_conversation(name),
      (select auth.uid())
    )
  );
