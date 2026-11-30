-- A reported comment can finally be removed from the Admin Console (ADR-0217).
--
-- Decision 4 promises "the only staff action is a removal carrying the report id
-- and the reason". The queue shipped with `reviewed` and `dismissed` only, and
-- the audit columns written by 20261230000000 had no staff reason to carry.
-- This closes that loop on the existing seam: one removal function, one
-- tombstone, three reasons (writer, post author, staff) and the report that
-- authorised a staff removal.
--
-- The authorisation is intentionally in the database, not only in the admin
-- route: the actor must be on the email allowlist (ADR-0003, not the derived
-- `users.is_admin` mirror) and the report must be open on that exact comment.
-- Removing the comment also reviews the report in the same transaction, so the
-- queue cannot show an open report for a line already gone.

alter table public.post_comments
  add column if not exists deleted_report_id uuid
    references public.post_comment_reports (id) on delete set null;

comment on column public.post_comments.deleted_report_id is
  'The open report a staff member removed the comment for; null otherwise (ADR-0217).';

comment on column public.post_comments.deleted_reason is
  'post_author when the host removed a reply, staff when an admin removed it via a report, null when its writer deleted it.';

-- The same allowlist `private.is_admin()` reads, but for an actor id rather than
-- the caller's JWT: service-role RPCs pass the admin who clicked, not a session.
create or replace function private.comment_removal_actor_is_admin(p_actor_id uuid)
returns boolean
language sql
stable
security definer
set search_path = 'public'
as $function$
  select exists (
    select 1
      from public.app_settings s
      join public.users u on u.id = p_actor_id
      cross join unnest(s.admin_emails) as allowed
     where s.id = true
       and u.email is not null
       and lower(allowed) = lower(u.email)
  )
$function$;

revoke all on function private.comment_removal_actor_is_admin(uuid) from public, anon, authenticated;

-- A third argument cannot be added by CREATE OR REPLACE, so drop the old shape.
drop function if exists public.post_comment_delete(uuid, uuid);

create or replace function public.post_comment_delete(
  p_comment_id uuid,
  p_actor_id uuid,
  p_report_id uuid default null
)
returns table (post_id uuid, comment_count bigint)
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_post_id uuid;
begin
  update public.post_comments c
     set deleted_at = now(),
         deleted_by = p_actor_id,
         deleted_report_id = p_report_id,
         deleted_reason = case
           when c.author_id = p_actor_id then null
           when exists (
             select 1 from public.posts p
              where p.id = c.post_id and p.author_id = p_actor_id and p.deleted_at is null
           ) then 'post_author'
           else 'staff'
         end
   where c.id = p_comment_id
     and c.deleted_at is null
     and (
       c.author_id = p_actor_id
       or exists (
         select 1 from public.posts p
          where p.id = c.post_id and p.author_id = p_actor_id and p.deleted_at is null
       )
       or (
         p_report_id is not null
         and private.comment_removal_actor_is_admin(p_actor_id)
         and exists (
           select 1 from public.post_comment_reports r
            where r.id = p_report_id and r.comment_id = c.id and r.status = 'open'
         )
       )
     )
  returning c.post_id into v_post_id;

  if v_post_id is null then
    return;
  end if;

  if p_report_id is not null then
    update public.post_comment_reports r
       set status = 'reviewed'
     where r.id = p_report_id and r.status = 'open';
  end if;

  return query
    select v_post_id,
           (select count(*) from public.post_comments c
             where c.post_id = v_post_id and c.deleted_at is null);
end;
$$;

revoke all on function public.post_comment_delete(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.post_comment_delete(uuid, uuid, uuid) to service_role;

comment on function public.post_comment_delete(uuid, uuid, uuid) is
  'Tombstone one live comment by its writer, the post author, or an admin acting on an open report (ADR-0217). Service-role only.';
